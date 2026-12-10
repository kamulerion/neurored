import { comoUsuario, ConfirmarYLanzar, type Cliente, type Pool } from '../../db.ts'
import { ApiError } from '../../errores.ts'
import { registrarDenegacion, type Actor } from '../acceso/repositorio.ts'
import { auditar } from '../auditoria/auditoria.ts'
import type { ServicioCuenta } from '../auth/cuenta.ts'
import { hashClave, tokenAleatorio } from '../auth/credenciales.ts'
import { aDto, fechaHoraLocal, hoyLocal, usuarioPorId, type UsuarioDto } from '../auth/usuarios.ts'
import { DISCIPLINAS } from '../terapeuta/dto.ts'

export type RolAdmin = 'cuidador' | 'terapeuta' | 'docente' | 'salud' | 'admin'
const ROLES: RolAdmin[] = ['cuidador', 'terapeuta', 'docente', 'salud', 'admin']
const CON_2_PASOS: RolAdmin[] = ['terapeuta', 'salud', 'admin']
const ACTORES: Record<Exclude<RolAdmin, 'cuidador' | 'admin'>, 'terapeuta' | 'escuela' | 'salud'> = {
  terapeuta: 'terapeuta',
  docente: 'escuela',
  salud: 'salud',
}

/**
 * Administración de la fundación (F01–F07): indicadores agregados del impacto y gestión de las
 * cuentas del equipo. Administración nunca recibe datos clínicos individuales: los indicadores
 * salen ya sumados de `nr_impacto` (008_admin.sql), que oculta las cifras de todo grupo de menos de
 * 5 familias, y la carga de cada terapeuta es solo una cantidad (`nr_equipo_a_cargo`).
 */

export const PERIODOS_IMPACTO = ['mes', 'trimestre', 'anio'] as const
export type PeriodoImpacto = (typeof PERIODOS_IMPACTO)[number]
export const MINIMO_GRUPO = 5
export const META_TAREAS_PCT = 50
/** Cambio promedio en la carga (escala 1 a 5) desde el que se informa que aumentó o disminuyó. */
export const UMBRAL_CARGA = 0.25

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const MESES_PERIODO: Record<PeriodoImpacto, number> = { mes: 1, trimestre: 3, anio: 12 }
const MESES_SERIE: Record<PeriodoImpacto, number> = { mes: 5, trimestre: 5, anio: 12 }

export interface Kpis {
  familias: number
  tareasPct: number
  comprension: number
  gasPct: number
  carga: 'Sin aumento' | 'Aumentó' | 'Disminuyó'
  planesCoordinadosPct: number
}

interface FilaImpacto {
  grupo: string
  disciplinas: string[]
  familias: number
  tareas_pct: number | null
  comprension: string | null
  gas_pct: number | null
  carga_delta: string | null
  planes_coordinados_pct: number | null
}

export interface FilaEquipo {
  id: string
  nombre: string
  iniciales: string
  email: string
  disciplina?: string
  ninos: number
  dosPasos: 'activa' | 'pendiente'
  activo: boolean
  ultimoIngreso?: string
}

export interface FilaPersona {
  id: string
  rol: RolAdmin
  nombre: string
  nombreCorto: string
  iniciales: string
  email: string
  telefono?: string
  disciplina?: string
  cargo?: string
  institucion?: string
  requiere2Pasos: boolean
  dosPasos: 'activa' | 'pendiente'
  activo: boolean
  ultimoIngreso?: string
  ninos: number
}

export interface FilaNinoAdmin {
  id: string
  codigo: string
  inicial: string
  edad: number
  curso?: string
  equipo: string[]
  vinculos: number
  cuidadores: number
  terapeutas: number
  docentes: number
  salud: number
}

export interface FilaVinculoAdmin {
  usuarioId: string
  nombre: string
  iniciales: string
  email: string
  rol: RolAdmin
  parentesco?: string
  esRepresentante: boolean
  vigente: boolean
}

export interface FilaConsentimientoAdmin {
  id: string
  actor: 'terapeuta' | 'escuela' | 'salud'
  usuarioId?: string
  usuarioNombre?: string
  especialidad?: string
  alcance: string
  vigenteHasta?: string
  otorgadoEn: string | null
  revocadoEn: string | null
}

export interface DatosPersona {
  rol: RolAdmin
  nombre: string
  email: string
  telefono?: string
  disciplina?: string
  cargo?: string
  institucion?: string
}

export interface DatosPersonaCambio {
  nombre?: string
  telefono?: string
  disciplina?: string
  cargo?: string
  institucion?: string
}

export interface DatosNino {
  codigo: string
  inicial: string
  edad: number
  curso?: string
  equipo: string[]
}

const sinPermiso = () => new ConfirmarYLanzar(new ApiError('sin_permiso'))
const noEncontrado = () => new ApiError('no_encontrado')
const datosInvalidos = (campos: string[]) => new ApiError('datos_invalidos', { campos })

/** Traduce las excepciones de las funciones SQL a los códigos estables de la API. */
function errorDeBase(e: unknown): never {
  const err = e as { code?: string; constraint?: string; message?: string }
  if (err.code === '23505') {
    if (err.constraint === 'usuario_email_key') throw new ApiError('correo_en_uso')
    throw new ApiError('datos_invalidos', { campos: ['codigo'], motivo: 'codigo_en_uso' })
  }
  if (err.code === 'P0002') throw noEncontrado()
  if (err.code === '22023') throw new ApiError('datos_invalidos', { motivo: err.message })
  if (err.code === '42501') throw sinPermiso()
  throw e
}

function texto(valor: string | undefined) {
  const t = valor?.trim()
  return t ? t : undefined
}

/** Primer y último día del mes `atras` meses antes del actual (1 = el último mes cerrado). */
function mes(hoy: string, atras: number): { desde: string; hasta: string; indice: number; anio: number } {
  const [a, m] = hoy.split('-').map(Number) as [number, number]
  const total = a * 12 + (m - 1) - atras
  const anio = Math.floor(total / 12)
  const indice = total % 12
  const ultimo = new Date(Date.UTC(anio, indice + 1, 0)).getUTCDate()
  const mm = String(indice + 1).padStart(2, '0')
  return { desde: `${anio}-${mm}-01`, hasta: `${anio}-${mm}-${String(ultimo).padStart(2, '0')}`, indice, anio }
}

/** Como el resto del equipo: "Lucía Ferrer" → "Lucía F." (el nombre completo solo lo ve administración). */
export function nombreCorto(nombre: string): string {
  const p = nombre.split(/\s+/).filter(Boolean)
  return p.length < 2 ? (p[0] ?? '') : `${p[0]} ${p[p.length - 1]![0]!.toUpperCase()}.`
}

function iniciales(nombre: string): string {
  return nombre
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('')
}

function aKpis(f: FilaImpacto | undefined): Kpis {
  const delta = f?.carga_delta == null ? 0 : Number(f.carga_delta)
  return {
    familias: f?.familias ?? 0,
    tareasPct: f?.tareas_pct ?? 0,
    comprension: f?.comprension == null ? 0 : Number(f.comprension),
    gasPct: f?.gas_pct ?? 0,
    carga: delta > UMBRAL_CARGA ? 'Aumentó' : delta < -UMBRAL_CARGA ? 'Disminuyó' : 'Sin aumento',
    planesCoordinadosPct: f?.planes_coordinados_pct ?? 0,
  }
}

/** Un grupo con indicadores: 5 o más familias (la función ya los omite si son menos). */
const conCifras = (f: FilaImpacto) => f.familias >= MINIMO_GRUPO && f.tareas_pct !== null

export function crearServicioAdmin(pool: Pool, cuentas: ServicioCuenta) {
  async function exigirAdmin(c: Cliente, actor: Actor, recurso: string): Promise<UsuarioDto> {
    if (actor.rol !== 'admin') {
      await registrarDenegacion(c, actor.id, recurso, 'rol_sin_acceso', null)
      throw sinPermiso()
    }
    return aDto((await usuarioPorId(c, actor.id))!)
  }

  function periodo(p: PeriodoImpacto, hoy = hoyLocal()) {
    const ultimo = mes(hoy, 1)
    return { desde: mes(hoy, MESES_PERIODO[p]).desde, hasta: ultimo.hasta, nombre: `${MESES[ultimo.indice]} ${ultimo.anio}` }
  }

  async function impactoEntre(c: Cliente, desde: string, hasta: string): Promise<FilaImpacto[]> {
    return (await c.query<FilaImpacto>('SELECT * FROM nr_impacto($1, $2)', [desde, hasta])).rows
  }

  /** Terapeuta de la fundación del admin, o "no encontrado". */
  async function terapeutaDe(c: Cliente, id: string): Promise<FilaEquipo> {
    const fila = (await equipoFilas(c)).find((f) => f.id === id)
    if (!fila) throw noEncontrado()
    return fila
  }

  async function equipoFilas(c: Cliente): Promise<FilaEquipo[]> {
    const r = await c.query<{
      id: string; nombre: string; iniciales: string; email: string; disciplina: string | null
      totp: boolean; activo: boolean; ultimo_ingreso: Date | null; ninos: number
    }>(
      `SELECT u.id, u.nombre, u.iniciales, u.email, u.disciplina::text AS disciplina, u.totp_secreto IS NOT NULL AS totp,
         u.activo, u.ultimo_ingreso, coalesce(e.ninos, 0) AS ninos
       FROM usuario u
       LEFT JOIN nr_equipo_a_cargo() e ON e.terapeuta_id = u.id
       WHERE u.rol = 'terapeuta' AND u.fundacion_id = nr_fundacion_admin()`,
    )
    return r.rows
      .map((u) => {
        const f: FilaEquipo = {
          id: u.id,
          nombre: u.nombre,
          iniciales: u.iniciales,
          email: u.email,
          ninos: u.ninos,
          dosPasos: u.totp ? 'activa' : 'pendiente',
          activo: u.activo,
        }
        if (u.disciplina) f.disciplina = u.disciplina
        if (u.ultimo_ingreso) f.ultimoIngreso = fechaHoraLocal(u.ultimo_ingreso)
        return f
      })
      .sort((a, b) => Number(b.activo) - Number(a.activo) || b.ninos - a.ninos || a.nombre.localeCompare(b.nombre, 'es'))
  }

  type FilaPersonaSql = {
    id: string; rol: RolAdmin; nombre: string; nombre_corto: string; iniciales: string; email: string
    telefono: string | null; disciplina: string | null; cargo: string | null; institucion: string | null
    requiere_2_pasos: boolean; dos_pasos_activo: boolean; activo: boolean; ultimo_ingreso: Date | null; ninos: number
  }

  function aFilaPersona(u: FilaPersonaSql): FilaPersona {
    const f: FilaPersona = {
      id: u.id,
      rol: u.rol,
      nombre: u.nombre,
      nombreCorto: u.nombre_corto,
      iniciales: u.iniciales,
      email: u.email,
      requiere2Pasos: u.requiere_2_pasos,
      dosPasos: u.dos_pasos_activo ? 'activa' : 'pendiente',
      activo: u.activo,
      ninos: u.ninos,
    }
    if (u.telefono) f.telefono = u.telefono
    if (u.disciplina) f.disciplina = u.disciplina
    if (u.cargo) f.cargo = u.cargo
    if (u.institucion) f.institucion = u.institucion
    if (u.ultimo_ingreso) f.ultimoIngreso = fechaHoraLocal(u.ultimo_ingreso)
    return f
  }

  async function personaFilas(c: Cliente): Promise<FilaPersona[]> {
    const r = await c.query<FilaPersonaSql>('SELECT * FROM nr_admin_personas()')
    return r.rows.map(aFilaPersona)
  }

  async function personaDe(c: Cliente, id: string): Promise<FilaPersona> {
    const p = (await personaFilas(c)).find((f) => f.id === id)
    if (!p) throw noEncontrado()
    return p
  }

  type FilaNinoSql = {
    id: string; codigo: string; inicial: string; edad: number; curso: string | null; equipo: string[]
    vinculos: number; cuidadores: number; terapeutas: number; docentes: number; salud: number
  }

  function aFilaNino(n: FilaNinoSql): FilaNinoAdmin {
    const f: FilaNinoAdmin = {
      id: n.id,
      codigo: n.codigo,
      inicial: n.inicial,
      edad: n.edad,
      equipo: n.equipo,
      vinculos: n.vinculos,
      cuidadores: n.cuidadores,
      terapeutas: n.terapeutas,
      docentes: n.docentes,
      salud: n.salud,
    }
    if (n.curso) f.curso = n.curso
    return f
  }

  async function ninoFilas(c: Cliente): Promise<FilaNinoAdmin[]> {
    const r = await c.query<FilaNinoSql>('SELECT * FROM nr_admin_ninos()')
    return r.rows.map(aFilaNino)
  }

  async function ninoDe(c: Cliente, id: string): Promise<FilaNinoAdmin> {
    const n = (await ninoFilas(c)).find((f) => f.id === id)
    if (!n) throw noEncontrado()
    return n
  }

  async function vinculosDe(c: Cliente, ninoId: string): Promise<FilaVinculoAdmin[]> {
    const r = await c.query<{
      usuario_id: string; nombre: string; iniciales: string; email: string; rol: RolAdmin
      parentesco: string | null; es_representante: boolean; vigente: boolean
    }>('SELECT * FROM nr_admin_vinculos($1)', [ninoId])
    return r.rows.map((v) => {
      const f: FilaVinculoAdmin = {
        usuarioId: v.usuario_id,
        nombre: v.nombre,
        iniciales: v.iniciales,
        email: v.email,
        rol: v.rol,
        esRepresentante: v.es_representante,
        vigente: v.vigente,
      }
      if (v.parentesco) f.parentesco = v.parentesco
      return f
    })
  }

  async function consentimientosDe(c: Cliente, ninoId: string): Promise<FilaConsentimientoAdmin[]> {
    const r = await c.query<{
      id: string; actor: 'terapeuta' | 'escuela' | 'salud'; usuario_id: string | null; usuario_nombre: string | null
      especialidad: string | null; alcance: string; vigente_hasta: string | null; otorgado_en: Date | null; revocado_en: Date | null
    }>('SELECT * FROM nr_admin_consentimientos($1)', [ninoId])
    return r.rows.map((x) => {
      const f: FilaConsentimientoAdmin = {
        id: x.id,
        actor: x.actor,
        alcance: x.alcance,
        otorgadoEn: x.otorgado_en ? fechaHoraLocal(x.otorgado_en).slice(0, 10) : null,
        revocadoEn: x.revocado_en ? fechaHoraLocal(x.revocado_en).slice(0, 10) : null,
      }
      if (x.usuario_id) f.usuarioId = x.usuario_id
      if (x.usuario_nombre) f.usuarioNombre = x.usuario_nombre
      if (x.especialidad) f.especialidad = x.especialidad
      if (x.vigente_hasta) f.vigenteHasta = x.vigente_hasta
      return f
    })
  }

  function datosPersona(d: DatosPersona) {
    const nombre = d.nombre.trim().replace(/\s+/g, ' ')
    const email = d.email.trim().toLowerCase()
    if (nombre.length < 3) throw datosInvalidos(['nombre'])
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw datosInvalidos(['email'])
    if (!ROLES.includes(d.rol)) throw datosInvalidos(['rol'])
    const disciplina = texto(d.disciplina)
    if (d.rol === 'terapeuta' && (!disciplina || !(disciplina in DISCIPLINAS))) throw datosInvalidos(['disciplina'])
    if (d.rol !== 'terapeuta' && disciplina) throw datosInvalidos(['disciplina'])
    const cargo = texto(d.cargo)
    if ((d.rol === 'docente' || d.rol === 'salud') && !cargo) throw datosInvalidos(['cargo'])
    return {
      rol: d.rol,
      nombre,
      email,
      telefono: texto(d.telefono) ?? null,
      disciplina: d.rol === 'terapeuta' ? disciplina! : null,
      cargo: cargo ?? null,
      institucion: texto(d.institucion) ?? null,
      requiere2Pasos: CON_2_PASOS.includes(d.rol),
    }
  }

  return {
    /** F01 — Impacto de la fundación en el periodo (último mes cerrado, trimestre o año). */
    impacto(actor: Actor, p: PeriodoImpacto) {
      return comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.impacto')
        const hoy = hoyLocal()
        const per = periodo(p, hoy)
        const filas = await impactoEntre(c, per.desde, per.hasta)
        const total = filas.find((f) => f.grupo === 'total')

        const serie: { etiqueta: string; pct: number | null }[] = []
        const n = MESES_SERIE[p]
        for (let atras = n; atras >= 1; atras--) {
          const m = mes(hoy, atras)
          const t = (await impactoEntre(c, m.desde, m.hasta)).find((f) => f.grupo === 'total')
          const nombre = MESES[m.indice]!
          serie.push({
            etiqueta: n > 6 ? nombre[0]!.toUpperCase() : `${nombre[0]!.toUpperCase()}${nombre.slice(1, 3)}`,
            // Sin tareas esperadas ese mes no hay porcentaje: no es un 0 %.
            pct: t?.tareas_pct ?? null,
          })
        }

        const disciplinas: { id: string; nombre: string; familias: number; avancePct: number | null }[] = filas
          .filter((f) => f.grupo !== 'total' && f.grupo !== 'otras')
          .sort((a, b) => b.familias - a.familias)
          .map((f) => ({ id: f.grupo, nombre: DISCIPLINAS[f.grupo]?.nombre ?? f.grupo, familias: f.familias, avancePct: f.gas_pct }))
        const otras = filas.find((f) => f.grupo === 'otras')
        if (otras) disciplinas.push({ id: 'otras', nombre: `Otras (grupos < ${MINIMO_GRUPO})`, familias: otras.familias, avancePct: null })

        await auditar(c, { actorId: actor.id, accion: 'admin.impacto', detalle: { periodo: p } })
        return { mes: per.nombre, kpis: aKpis(total), serie, meta: META_TAREAS_PCT, disciplinas }
      })
    },

    /** F01 por disciplina; F02 si el grupo tiene menos de 5 familias (sin cifras). */
    impactoDisciplina(actor: Actor, id: string, p: PeriodoImpacto) {
      return comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.impacto')
        const per = periodo(p)
        const filas = await impactoEntre(c, per.desde, per.hasta)
        const otras = filas.find((f) => f.grupo === 'otras')
        if (id === 'otras') {
          if (!otras) throw noEncontrado()
          if (!conCifras(otras)) return { tipo: 'agrupada' as const, nombre: 'Otras disciplinas', mes: per.nombre }
          return {
            tipo: 'otras' as const,
            nombre: 'Otras disciplinas',
            mes: per.nombre,
            kpis: aKpis(otras),
            incluye: otras.disciplinas.map((d) => ({ id: d, nombre: DISCIPLINAS[d]?.nombre ?? d })),
          }
        }
        const nombre = DISCIPLINAS[id]?.nombre
        if (!nombre) throw noEncontrado()
        const grupo = filas.find((f) => f.grupo === id)
        if (grupo) return { tipo: 'disciplina' as const, nombre, mes: per.nombre, kpis: aKpis(grupo) }
        if (otras?.disciplinas.includes(id)) return { tipo: 'agrupada' as const, nombre, mes: per.nombre }
        throw noEncontrado()
      })
    },

    /** F03 — Reporte del último mes cerrado. */
    reporte(actor: Actor) {
      return comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.reporte')
        const per = periodo('mes')
        const total = (await impactoEntre(c, per.desde, per.hasta)).find((f) => f.grupo === 'total')
        await auditar(c, { actorId: actor.id, accion: 'admin.reporte', detalle: { mes: per.desde.slice(0, 7) } })
        return { mes: per.nombre, kpis: aKpis(total) }
      })
    },

    /** F04 — Equipo de terapeutas. */
    equipo(actor: Actor) {
      return comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.equipo')
        const filas = await equipoFilas(c)
        return {
          filas,
          disciplinas: new Set(filas.map((f) => f.disciplina).filter(Boolean)).size,
        }
      })
    },

    /** F06 — Detalle de una cuenta del equipo. */
    cuentaEquipo(actor: Actor, id: string) {
      return comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.equipo')
        return terapeutaDe(c, id)
      })
    },

    /**
     * F05 — Crea la cuenta de una terapeuta, sin contraseña utilizable: le llega un correo con el
     * enlace para crearla y configurar la verificación en 2 pasos.
     */
    async crearTerapeuta(actor: Actor, d: { nombre: string; email: string; disciplina: string }) {
      const nombre = d.nombre.trim().replace(/\s+/g, ' ')
      const email = d.email.trim().toLowerCase()
      // Clave aleatoria que nadie conoce: hasta usar el enlace, la cuenta no puede ingresar.
      const hash = await hashClave(tokenAleatorio())
      const creada = await comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.crear_terapeuta')
        const existe = await c.query('SELECT 1 FROM usuario WHERE email = $1', [email])
        if (existe.rowCount) throw new ApiError('correo_en_uso')
        const id = (
          await c.query<{ id: string }>(
            `INSERT INTO usuario (fundacion_id, rol, email, clave_hash, nombre, nombre_corto, iniciales, disciplina, requiere_2_pasos)
             VALUES (nr_fundacion_admin(), 'terapeuta', $1, $2, $3, $6, $4, $5, true) RETURNING id`,
            [email, hash, nombre, iniciales(nombre), d.disciplina, nombreCorto(nombre)],
          )
        ).rows[0]!.id
        const token = await cuentas.crearEnlace(c, id, 'invitacion')
        await auditar(c, { actorId: actor.id, accion: 'cuenta.crear', recurso: id, detalle: { rol: 'terapeuta', disciplina: d.disciplina } })
        return { id, token }
      })
      await cuentas.enviarEnlace(email, nombre, 'invitacion', creada.token)
      return { id: creada.id }
    },

    cambiarDisciplina(actor: Actor, id: string, disciplina: string) {
      return comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.equipo')
        const antes = await terapeutaDe(c, id)
        await c.query('UPDATE usuario SET disciplina = $1 WHERE id = $2', [disciplina, id])
        await auditar(c, { actorId: actor.id, accion: 'cuenta.disciplina', recurso: id, detalle: { antes: antes.disciplina, despues: disciplina } })
      })
    },

    /** Desactivar impide ingresar y cierra sus sesiones; los planes y registros se conservan. */
    cambiarEstado(actor: Actor, id: string, activo: boolean) {
      return comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.equipo')
        await terapeutaDe(c, id)
        await c.query('UPDATE usuario SET activo = $1 WHERE id = $2', [activo, id])
        if (!activo) await c.query('UPDATE sesion_auth SET revocada_en = now() WHERE usuario_id = $1 AND revocada_en IS NULL', [id])
        await auditar(c, { actorId: actor.id, accion: activo ? 'cuenta.activar' : 'cuenta.desactivar', recurso: id })
      })
    },

    /** F08 — Todas las personas de la fundación (equipo, familias y administración). */
    personas(actor: Actor) {
      return comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.personas')
        return { filas: await personaFilas(c) }
      })
    },

    persona(actor: Actor, id: string) {
      return comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.personas')
        return personaDe(c, id)
      })
    },

    /**
     * F08 — Crea una cuenta de cualquier rol con invitación: la persona define su contraseña y,
     * si su rol lo exige, configura la verificación en 2 pasos.
     */
    async crearPersona(actor: Actor, d: DatosPersona) {
      const p = datosPersona(d)
      // Clave aleatoria que nadie conoce: hasta usar el enlace, la cuenta no puede ingresar.
      const hash = await hashClave(tokenAleatorio())
      const creada = await comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.crear_persona')
        if ((await c.query('SELECT 1 FROM usuario WHERE email = $1', [p.email])).rowCount) throw new ApiError('correo_en_uso')
        const id = (
          await c.query<{ id: string }>(
            `INSERT INTO usuario (fundacion_id, rol, email, clave_hash, nombre, nombre_corto, iniciales, telefono,
               disciplina, cargo, institucion, requiere_2_pasos)
             VALUES (nr_fundacion_admin(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
            [p.rol, p.email, hash, p.nombre, nombreCorto(p.nombre), iniciales(p.nombre), p.telefono,
              p.disciplina, p.cargo, p.institucion, p.requiere2Pasos],
          )
        ).rows[0]!.id
        const token = await cuentas.crearEnlace(c, id, 'invitacion')
        await auditar(c, { actorId: actor.id, accion: 'cuenta.crear', recurso: id, detalle: { rol: p.rol } })
        return { id, token }
      })
      await cuentas.enviarEnlace(p.email, nombreCorto(p.nombre), 'invitacion', creada.token)
      return { id: creada.id }
    },

    /** Corrige los datos de contacto y, en terapeutas, la disciplina. */
    actualizarPersona(actor: Actor, id: string, d: DatosPersonaCambio) {
      return comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.personas')
        const antes = await personaDe(c, id)
        const nombre = d.nombre === undefined ? antes.nombre : d.nombre.trim().replace(/\s+/g, ' ')
        if (nombre.length < 3) throw datosInvalidos(['nombre'])
        const disciplina = d.disciplina === undefined ? antes.disciplina : texto(d.disciplina)
        if (antes.rol === 'terapeuta' && (!disciplina || !(disciplina in DISCIPLINAS))) throw datosInvalidos(['disciplina'])
        if (antes.rol !== 'terapeuta' && disciplina) throw datosInvalidos(['disciplina'])
        const cargo = d.cargo === undefined ? antes.cargo : texto(d.cargo)
        if ((antes.rol === 'docente' || antes.rol === 'salud') && !cargo) throw datosInvalidos(['cargo'])
        await c.query(
          `UPDATE usuario SET nombre = $1, nombre_corto = $2, iniciales = $3, telefono = $4,
             disciplina = $5, cargo = $6, institucion = $7 WHERE id = $8`,
          [nombre, nombreCorto(nombre), iniciales(nombre), d.telefono === undefined ? antes.telefono ?? null : texto(d.telefono) ?? null,
            antes.rol === 'terapeuta' ? disciplina : null, cargo ?? null,
            d.institucion === undefined ? antes.institucion ?? null : texto(d.institucion) ?? null, id],
        )
        await auditar(c, { actorId: actor.id, accion: 'cuenta.actualizar', recurso: id, detalle: { rol: antes.rol } })
        return personaDe(c, id)
      })
    },

    /** Activa o desactiva cualquier cuenta; desactivar cierra sus sesiones abiertas. */
    cambiarEstadoPersona(actor: Actor, id: string, activo: boolean) {
      return comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.personas')
        if (id === actor.id) throw datosInvalidos(['cuenta_propia'])
        const p = await personaDe(c, id)
        await c.query('UPDATE usuario SET activo = $1 WHERE id = $2', [activo, id])
        if (!activo) await c.query('UPDATE sesion_auth SET revocada_en = now() WHERE usuario_id = $1 AND revocada_en IS NULL', [id])
        await auditar(c, { actorId: actor.id, accion: activo ? 'cuenta.activar' : 'cuenta.desactivar', recurso: id, detalle: { rol: p.rol } })
      })
    },

    /** F09 — Niños y niñas de la fundación (solo datos de ficha, nunca clínicos). */
    ninos(actor: Actor) {
      return comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.ninos')
        const codigo = (await c.query<{ codigo: string }>('SELECT nr_admin_siguiente_codigo() AS codigo')).rows[0]!.codigo
        return { filas: await ninoFilas(c), siguienteCodigo: codigo }
      })
    },

    /** F10 — Ficha administrativa: datos de la ficha, vínculos y estado de los permisos. */
    nino(actor: Actor, id: string) {
      return comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.ninos')
        const nino = await ninoDe(c, id)
        return { nino, vinculos: await vinculosDe(c, id), consentimientos: await consentimientosDe(c, id) }
      })
    },

    crearNino(actor: Actor, d: DatosNino) {
      return comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.ninos')
        try {
          const id = (
            await c.query<{ id: string }>('SELECT nr_admin_crear_nino($1, $2, $3, $4, $5::disciplina[]) AS id', [
              d.codigo.trim(),
              d.inicial.trim(),
              d.edad,
              texto(d.curso) ?? null,
              d.equipo,
            ])
          ).rows[0]!.id
          await auditar(c, { actorId: actor.id, accion: 'nino.crear', ninoId: id, detalle: { codigo: d.codigo.trim() } })
          return { id }
        } catch (e) {
          if ((e as { code?: string }).code === '23505' && (e as { constraint?: string }).constraint === 'nino_codigo_key') {
            throw datosInvalidos(['codigo'])
          }
          errorDeBase(e)
        }
      })
    },

    actualizarNino(actor: Actor, id: string, d: Omit<DatosNino, 'codigo'>) {
      return comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.ninos')
        try {
          await c.query('SELECT nr_admin_actualizar_nino($1, $2, $3, $4, $5::disciplina[])', [
            id,
            d.inicial.trim(),
            d.edad,
            texto(d.curso) ?? null,
            d.equipo,
          ])
          await auditar(c, { actorId: actor.id, accion: 'nino.actualizar', ninoId: id })
          return ninoDe(c, id)
        } catch (e) {
          errorDeBase(e)
        }
      })
    },

    /** Vincula una cuenta con el niño o niña; los profesionales reciben acceso al otorgar el consentimiento. */
    vincular(actor: Actor, ninoId: string, d: { usuarioId: string; parentesco?: string; esRepresentante: boolean }) {
      return comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.ninos')
        try {
          await c.query('SELECT nr_admin_vincular($1, $2, $3, $4)', [ninoId, d.usuarioId, texto(d.parentesco) ?? null, d.esRepresentante])
          await auditar(c, { actorId: actor.id, accion: 'vinculo.crear', ninoId, detalle: { usuarioId: d.usuarioId, representante: d.esRepresentante } })
          return vinculosDe(c, ninoId)
        } catch (e) {
          errorDeBase(e)
        }
      })
    },

    desvincular(actor: Actor, ninoId: string, usuarioId: string) {
      return comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.ninos')
        try {
          await c.query('SELECT nr_admin_desvincular($1, $2)', [ninoId, usuarioId])
          await auditar(c, { actorId: actor.id, accion: 'vinculo.quitar', ninoId, detalle: { usuarioId } })
          return { vinculos: await vinculosDe(c, ninoId), consentimientos: await consentimientosDe(c, ninoId) }
        } catch (e) {
          errorDeBase(e)
        }
      })
    },

    /** Registra el consentimiento informado que la familia firmó para una cuenta ya vinculada. */
    otorgarConsentimiento(actor: Actor, ninoId: string, d: { actor: 'terapeuta' | 'escuela' | 'salud'; usuarioId: string; alcance: string; vigenteHasta?: string }) {
      return comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.ninos')
        const alcance = d.alcance.trim()
        if (alcance.length < 5) throw datosInvalidos(['alcance'])
        try {
          const id = (
            await c.query<{ id: string }>('SELECT nr_admin_otorgar_consentimiento($1, $2, $3, $4, $5::date) AS id', [
              ninoId, d.actor, d.usuarioId, alcance, d.vigenteHasta ?? null,
            ])
          ).rows[0]!.id
          await auditar(c, { actorId: actor.id, accion: 'consentimiento.otorgar', ninoId, detalle: { usuarioId: d.usuarioId, actor: d.actor } })
          return { id }
        } catch (e) {
          errorDeBase(e)
        }
      })
    },

    revocarConsentimiento(actor: Actor, ninoId: string, consentimientoId: string) {
      return comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.ninos')
        try {
          await c.query('SELECT nr_admin_revocar_consentimiento($1)', [consentimientoId])
          await auditar(c, { actorId: actor.id, accion: 'consentimiento.revocar', ninoId, detalle: { consentimientoId } })
        } catch (e) {
          errorDeBase(e)
        }
      })
    },

    autorizarConsentimiento(actor: Actor, ninoId: string, consentimientoId: string) {
      return comoUsuario(pool, actor.id, async (c) => {
        await exigirAdmin(c, actor, 'admin.ninos')
        try {
          await c.query('SELECT nr_admin_autorizar_consentimiento($1)', [consentimientoId])
          await auditar(c, { actorId: actor.id, accion: 'consentimiento.autorizar', ninoId, detalle: { consentimientoId } })
        } catch (e) {
          errorDeBase(e)
        }
      })
    },

    /** F07 — Mi cuenta. */
    cuenta(actor: Actor) {
      return comoUsuario(pool, actor.id, async (c) => ({ usuario: await exigirAdmin(c, actor, 'admin.cuenta') }))
    },
  }
}

export type ServicioAdmin = ReturnType<typeof crearServicioAdmin>
