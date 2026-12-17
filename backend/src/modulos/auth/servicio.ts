import { randomUUID } from 'node:crypto'
import { comoSistema, ConfirmarYLanzar, type Cliente, type Pool } from '../../db.ts'
import { ApiError } from '../../errores.ts'
import { auditar } from '../auditoria/auditoria.ts'
import {
  esCuentaDemo,
  hashDeRelleno,
  normalizarCodigoRespaldo,
  sha256,
  tokenAleatorio,
  verificarClave,
  verificarTotp,
} from './credenciales.ts'
import { firmarAcceso, firmarPre2Pasos, verificarPre2Pasos } from './tokens.ts'
import { aDto, usuarioPorEmail, usuarioPorId, type FilaUsuario, type UsuarioDto } from './usuarios.ts'

/** RNF02: bloqueo de 15 minutos tras 5 intentos fallidos (clave o código de 2 pasos). */
export const MAX_INTENTOS = 5
export const BLOQUEO_MIN = 15
/** Cierre por 15 minutos de inactividad: la renovación se rechaza si no se usó en ese lapso. */
export const INACTIVIDAD_MIN = 15
/** Duración máxima de una sesión, aunque haya actividad. */
export const SESION_MAX_HORAS = 12

export interface SesionEmitida {
  usuario: UsuarioDto
  accessToken: string
  /** Token opaco de renovación: va solo en una cookie HttpOnly. */
  renovacion: string
}

export type ResultadoLogin =
  | { requiere2Pasos: false; sesion: SesionEmitida }
  | { requiere2Pasos: true; usuario: UsuarioDto; pre2Pasos: string }

export interface ServicioAuth {
  iniciarSesion(email: string, clave: string, ip: string | null): Promise<ResultadoLogin>
  verificarCodigo(pre2Pasos: string, codigo: string, ip: string | null): Promise<SesionEmitida>
  renovar(renovacion: string): Promise<SesionEmitida>
  cerrarSesion(renovacion: string | undefined, usuarioId: string | null): Promise<void>
  usuarioActivo(id: string): Promise<UsuarioDto>
}

export function crearServicioAuth(pool: Pool, secretoJwt: string): ServicioAuth {
  async function bloqueoVigente(c: Cliente, email: string): Promise<string | null> {
    const r = await c.query<{ creado_en: Date }>(
      `SELECT creado_en FROM intento_login
       WHERE email = $1 AND creado_en > now() - make_interval(mins => $2)
       ORDER BY creado_en DESC LIMIT $3`,
      [email, BLOQUEO_MIN, MAX_INTENTOS],
    )
    if (r.rows.length < MAX_INTENTOS) return null
    // Bloqueado hasta 15 minutos después del quinto fallo más reciente.
    const quinto = r.rows[MAX_INTENTOS - 1]!.creado_en
    return new Date(quinto.getTime() + BLOQUEO_MIN * 60_000).toISOString()
  }

  async function registrarFallo(c: Cliente, email: string, ip: string | null, usuarioId: string | null, motivo: string) {
    await c.query('INSERT INTO intento_login (email, ip) VALUES ($1, $2)', [email, ipOk(ip)])
    await auditar(c, { actorId: usuarioId, actorTipo: usuarioId ? 'usuario' : 'sistema', accion: 'auth.fallido', detalle: { motivo }, ip })
    const hasta = await bloqueoVigente(c, email)
    if (hasta) {
      await auditar(c, { actorId: usuarioId, accion: 'auth.bloqueo', detalle: { hasta }, ip })
      return { bloqueadoHasta: hasta, restantes: 0 }
    }
    const n = await c.query<{ n: string }>(
      `SELECT count(*) AS n FROM intento_login WHERE email = $1 AND creado_en > now() - make_interval(mins => $2)`,
      [email, BLOQUEO_MIN],
    )
    return { bloqueadoHasta: null, restantes: MAX_INTENTOS - Number(n.rows[0]!.n) }
  }

  async function emitirSesion(c: Cliente, u: FilaUsuario, ip: string | null, familia: string = randomUUID()): Promise<SesionEmitida> {
    const renovacion = tokenAleatorio()
    await c.query(
      `INSERT INTO sesion_auth (usuario_id, familia, token_hash, expira_en)
       VALUES ($1, $2, $3, now() + make_interval(hours => $4))`,
      [u.id, familia, sha256(renovacion), SESION_MAX_HORAS],
    )
    const accessToken = await firmarAcceso({ sub: u.id, rol: u.rol }, secretoJwt)
    return { usuario: aDto(u), accessToken, renovacion }
  }

  async function ingresoExitoso(c: Cliente, u: FilaUsuario, ip: string | null): Promise<SesionEmitida> {
    await c.query('DELETE FROM intento_login WHERE email = $1', [u.email])
    const r = await c.query<{ ultimo_ingreso: Date }>('UPDATE usuario SET ultimo_ingreso = now() WHERE id = $1 RETURNING ultimo_ingreso', [u.id])
    await auditar(c, { actorId: u.id, accion: 'auth.ingreso', ip })
    return emitirSesion(c, { ...u, ultimo_ingreso: r.rows[0]!.ultimo_ingreso }, ip)
  }

  return {
    async iniciarSesion(emailBruto, clave, ip) {
      const email = emailBruto.trim().toLowerCase()
      // Se resuelve en dos pasos: la verificación de la clave (lenta) no mantiene abierta una transacción.
      const pre = await comoSistema(pool, async (c) => ({ hasta: await bloqueoVigente(c, email), u: await usuarioPorEmail(c, email) }))
      if (pre.hasta) throw new ApiError('cuenta_bloqueada', { hasta: pre.hasta })

      const ok = await verificarClave(pre.u?.clave_hash ?? (await hashDeRelleno()), clave)
      // Cuenta inexistente o desactivada: mismo error que una clave incorrecta (no se revela su estado).
      if (!pre.u || !ok || !pre.u.activo) {
        const r = await comoSistema(pool, (c) => registrarFallo(c, email, ip, pre.u?.id ?? null, !pre.u ? 'sin_cuenta' : !ok ? 'clave' : 'inactiva'))
        if (r.bloqueadoHasta) throw new ApiError('cuenta_bloqueada', { hasta: r.bloqueadoHasta })
        throw new ApiError('credenciales_invalidas', { restantes: r.restantes })
      }

      const u = pre.u
      if (u.requiere_2_pasos) {
        await comoSistema(pool, (c) => auditar(c, { actorId: u.id, accion: 'auth.clave_correcta', ip }))
        return { requiere2Pasos: true, usuario: aDto(u), pre2Pasos: await firmarPre2Pasos(u.id, secretoJwt) }
      }
      return { requiere2Pasos: false, sesion: await comoSistema(pool, (c) => ingresoExitoso(c, u, ip)) }
    },

    async verificarCodigo(pre2Pasos, codigo, ip) {
      const usuarioId = await verificarPre2Pasos(pre2Pasos, secretoJwt)
      return comoSistema(pool, async (c) => {
        const u = await usuarioPorId(c, usuarioId)
        if (!u || !u.activo) throw new ApiError('sesion_expirada')
        const hasta = await bloqueoVigente(c, u.email)
        if (hasta) throw new ApiError('cuenta_bloqueada', { hasta })

        const limpio = codigo.trim()
        let valido = !!u.totp_secreto && verificarTotp(u.totp_secreto, limpio)
        if (!valido) {
          const codigoHash = sha256(normalizarCodigoRespaldo(limpio))
          if (esCuentaDemo(u.email)) {
            // En las cuentas de la demo (semilla @neurored.test) el código se puede reutilizar.
            const r = await c.query(
              'SELECT id FROM codigo_respaldo WHERE usuario_id = $1 AND codigo_hash = $2 LIMIT 1',
              [u.id, codigoHash],
            )
            valido = r.rowCount === 1
            if (valido) await auditar(c, { actorId: u.id, accion: 'auth.codigo_respaldo_usado', detalle: { demo: true }, ip })
          } else {
            // En cuentas reales, cada código de respaldo sirve una sola vez.
            const r = await c.query(
              `UPDATE codigo_respaldo SET usado_en = now()
               WHERE id = (SELECT id FROM codigo_respaldo WHERE usuario_id = $1 AND codigo_hash = $2 AND usado_en IS NULL LIMIT 1)
               RETURNING id`,
              [u.id, codigoHash],
            )
            valido = r.rowCount === 1
            if (valido) await auditar(c, { actorId: u.id, accion: 'auth.codigo_respaldo_usado', ip })
          }
        }
        if (!valido) {
          const f = await registrarFallo(c, u.email, ip, u.id, 'codigo_2_pasos')
          // El fallo queda guardado aunque se responda con error.
          throw new ConfirmarYLanzar(f.bloqueadoHasta ? new ApiError('cuenta_bloqueada', { hasta: f.bloqueadoHasta }) : new ApiError('codigo_invalido'))
        }
        return ingresoExitoso(c, u, ip)
      })
    },

    async renovar(renovacion) {
      return comoSistema(pool, async (c) => {
        const r = await c.query<{ id: string; usuario_id: string; familia: string; revocada_en: Date | null; vencida: boolean }>(
          `SELECT id, usuario_id, familia, revocada_en,
                  (expira_en < now() OR ultimo_uso < now() - make_interval(mins => $2)) AS vencida
           FROM sesion_auth WHERE token_hash = $1 FOR UPDATE`,
          [sha256(renovacion), INACTIVIDAD_MIN],
        )
        const s = r.rows[0]
        if (!s) throw new ApiError('sesion_expirada')
        if (s.revocada_en) {
          // Reutilización de un token ya rotado: posible robo. Se revoca toda la cadena.
          await c.query('UPDATE sesion_auth SET revocada_en = now() WHERE familia = $1 AND revocada_en IS NULL', [s.familia])
          await auditar(c, { actorId: s.usuario_id, accion: 'auth.renovacion_reutilizada' })
          throw new ConfirmarYLanzar(new ApiError('sesion_expirada'))
        }
        await c.query('UPDATE sesion_auth SET revocada_en = now(), ultimo_uso = now() WHERE id = $1', [s.id])
        const u = await usuarioPorId(c, s.usuario_id)
        if (s.vencida || !u || !u.activo) throw new ConfirmarYLanzar(new ApiError('sesion_expirada'))
        return emitirSesion(c, u, null, s.familia)
      })
    },

    async cerrarSesion(renovacion, usuarioId) {
      await comoSistema(pool, async (c) => {
        if (renovacion) {
          await c.query(
            `UPDATE sesion_auth SET revocada_en = now()
             WHERE familia = (SELECT familia FROM sesion_auth WHERE token_hash = $1) AND revocada_en IS NULL`,
            [sha256(renovacion)],
          )
        }
        if (usuarioId) await auditar(c, { actorId: usuarioId, accion: 'auth.salida' })
      })
    },

    async usuarioActivo(id) {
      const u = await comoSistema(pool, (c) => usuarioPorId(c, id))
      // Una cuenta desactivada pierde el acceso aunque su token aún no venza.
      if (!u || !u.activo) throw new ApiError('sesion_expirada')
      return aDto(u)
    },
  }
}

function ipOk(ip: string | null): string | null {
  return ip && /^[0-9a-fA-F:.]+$/.test(ip) ? ip : null
}
