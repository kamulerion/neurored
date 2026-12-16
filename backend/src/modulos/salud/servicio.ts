import { comoUsuario, ConfirmarYLanzar, type Cliente, type Pool } from '../../db.ts'
import { ApiError } from '../../errores.ts'
import { exigirAccesoNino, registrarDenegacion, type Actor } from '../acceso/repositorio.ts'
import type { AgenteOrquestador, ConflictoDetectado, EstrategiaActiva, TipoIndicacion } from '../agentes/orquestador.ts'
import { auditar } from '../auditoria/auditoria.ts'
import type { NotificarAlerta } from '../alertas/notificar.ts'
import type { Cifrador } from '../cifrado/cifrado.ts'
import { aDto, hoyLocal, usuarioPorId, type UsuarioDto } from '../auth/usuarios.ts'
import { DISCIPLINAS, ts } from '../terapeuta/dto.ts'

/**
 * Servicios de la profesional de salud (E01–E07). Mismos contratos que `frontend/src/api/mock/salud.ts`.
 *
 * Ve la evolución integral de sus pacientes autorizados (títulos y resúmenes; nunca los textos que
 * escribe la familia) y registra indicaciones. El Agente Orquestador revisa si una indicación choca
 * con una estrategia activa: si es así, avisa a la terapeuta y la familia no la ve hasta su revisión.
 * La base limita además lo que salud lee y escribe (006_salud.sql).
 */

export const MAX_INDICACION = 500
export const TIPOS_INDICACION = ['medicacion', 'control', 'recomendacion'] as const satisfies readonly TipoIndicacion[]
export const PERIODOS = ['30', '90', 'todo'] as const
export type PeriodoEvolucion = (typeof PERIODOS)[number]

const NOTIF_SALUD = { revision: true }
const RESULTADO = { funciono: 'Funcionó', no_funciono: 'No funcionó', no_pude: 'No pude hacerla' } as const
const TZ = `'America/Santiago'`

export interface DatosIndicacion {
  tipo: TipoIndicacion
  detalle: string
  vigenteDesde: string
  proximoControl?: string
}

export interface HitoEvolucion {
  id: string
  fecha: string
  fuente: 'terapia' | 'hogar' | 'escuela'
  etiqueta?: string
  area?: string
  titulo: string
}

const sinPermiso = () => new ConfirmarYLanzar(new ApiError('sin_permiso'))
const invalido = (motivo: string) => new ApiError('datos_invalidos', { motivo })

/** Título corto: la primera frase del detalle ("Cambio de horario del tratamiento…"). */
export function tituloIndicacion(tipo: TipoIndicacion, detalle: string): string {
  if (tipo === 'control') return 'Próximo control'
  const frase = detalle.split(/[.;:,(]/)[0]!.trim()
  return frase.length > 48 ? `${frase.slice(0, 45).trimEnd()}…` : frase
}

/** Una indicación está en revisión mientras tenga una alerta de conflicto abierta. */
const EN_REVISION = `EXISTS (SELECT 1 FROM alerta a WHERE a.registro_id = r.id AND a.origen = 'conflicto' AND a.revisada_en IS NULL)`

export function crearServicioSalud(pool: Pool, orquestador: AgenteOrquestador, cifrador: Cifrador, notificar?: NotificarAlerta) {
  const como = <T>(actor: Actor, fn: (c: Cliente) => Promise<T>) => comoUsuario(pool, actor.id, fn)

  async function exigirSalud(c: Cliente, actor: Actor, recurso: string): Promise<UsuarioDto> {
    if (actor.rol !== 'salud') {
      await registrarDenegacion(c, actor.id, recurso, 'rol_sin_acceso', null)
      throw sinPermiso()
    }
    return aDto((await usuarioPorId(c, actor.id))!)
  }

  /** Plan del paciente, con vínculo y autorización 'salud' vigentes (si no, "sin permiso" auditado). */
  async function planDe(c: Cliente, actor: Actor, ninoId: string, recurso: string) {
    await exigirAccesoNino(c, actor, ninoId, recurso)
    const r = await c.query<{ plan_id: string; inicial: string; edad: number }>(
      'SELECT p.id AS plan_id, n.inicial, n.edad FROM plan_terapeutico p JOIN nino n ON n.id = p.nino_id WHERE n.id = $1',
      [ninoId],
    )
    if (!r.rows[0]) throw sinPermiso()
    return r.rows[0]
  }

  async function estrategiasActivas(c: Cliente, planId: string): Promise<EstrategiaActiva[]> {
    const r = await c.query<EstrategiaActiva>(
      'SELECT id, disciplina::text AS disciplina, titulo, descripcion FROM estrategia WHERE plan_id = $1 AND activa ORDER BY creada_en',
      [planId],
    )
    return r.rows
  }

  return {
    /** E01 — Mis pacientes: los con autorización vigente; primero los con novedades de los últimos 3 días. */
    pacientes: (actor: Actor) =>
      como(actor, async (c) => {
        const profesional = await exigirSalud(c, actor, 'salud.pacientes')
        // La seguridad por filas solo deja ver los planes con vínculo y consentimiento 'salud' vigentes.
        const r = await c.query<{ id: string; inicial: string; edad: number; codigo: string; disciplinas: number; proximo: string | null; novedades: boolean }>(
          `SELECT n.id, n.inicial, n.edad, n.codigo, cardinality(n.equipo) AS disciplinas,
             (SELECT min(r.contenido->>'proximoControl') FROM registro r
              WHERE r.plan_id = p.id AND r.tipo = 'indicacion_salud' AND r.contenido->>'proximoControl' >= $2) AS proximo,
             EXISTS (SELECT 1 FROM registro r WHERE r.plan_id = p.id AND r.autor_id <> $1
                       AND (r.fecha AT TIME ZONE ${TZ})::date >= $2::date - 3)
             OR EXISTS (SELECT 1 FROM registro_hogar h JOIN tarea_hogar t ON t.id = h.tarea_id JOIN estrategia e ON e.id = t.estrategia_id
                        WHERE e.plan_id = p.id AND h.fecha >= $2::date - 3) AS novedades
           FROM plan_terapeutico p JOIN nino n ON n.id = p.nino_id
           JOIN vinculo v ON v.nino_id = n.id AND v.usuario_id = $1 AND v.vigente`,
          [actor.id, hoyLocal()],
        )
        const filas = r.rows
          .map((x) => ({
            nino: { id: x.id, inicial: x.inicial, edad: x.edad, codigo: x.codigo },
            ...(x.proximo ? { proximoControl: x.proximo } : {}),
            disciplinas: x.disciplinas,
            novedades: x.novedades,
          }))
          .sort((a, b) => Number(b.novedades) - Number(a.novedades) || a.nino.inicial.localeCompare(b.nino.inicial))
        return { profesional, filas }
      }),

    /** E02 — Evolución integral en el periodo: terapia, hogar y escuela, sin textos de la familia. */
    evolucion: (actor: Actor, ninoId: string, periodo: PeriodoEvolucion) =>
      como(actor, async (c) => {
        await exigirSalud(c, actor, 'salud.evolucion')
        const p = await planDe(c, actor, ninoId, `nino:${ninoId}`)
        const hoy = hoyLocal()
        // "30" = los últimos 30 días contando hoy.
        const desde = periodo === 'todo' ? null : Number(periodo) - 1

        const eq = await c.query<{ id: string; tipo: string; disciplina: string | null; fecha: Date; titulo: string }>(
          `SELECT id, tipo, disciplina::text AS disciplina, fecha, titulo FROM registro
           WHERE plan_id = $1 AND tipo IN ('sesion', 'observacion_escolar')
             AND ($3::int IS NULL OR (fecha AT TIME ZONE ${TZ})::date >= $2::date - $3::int)
           ORDER BY fecha DESC`,
          [p.plan_id, hoy, desde],
        )
        // Del hogar solo el resultado: la observación es texto de la familia y no se lee.
        const casa = await c.query<{ id: string; creado_en: Date; resultado: keyof typeof RESULTADO; tarea: string }>(
          `SELECT h.id, h.creado_en, h.resultado, t.titulo AS tarea
           FROM registro_hogar h JOIN tarea_hogar t ON t.id = h.tarea_id JOIN estrategia e ON e.id = t.estrategia_id
           WHERE e.plan_id = $1 AND ($3::int IS NULL OR h.fecha >= $2::date - $3::int)
           ORDER BY h.creado_en DESC`,
          [p.plan_id, hoy, desde],
        )
        const obj = await c.query<{ titulo: string; dias_logrados: number; meta_dias: number; gas: number | null }>(
          'SELECT titulo, dias_logrados, meta_dias, gas FROM objetivo WHERE plan_id = $1 ORDER BY revision NULLS LAST, titulo LIMIT 1',
          [p.plan_id],
        )
        const vigentes = await c.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM registro r
           WHERE r.plan_id = $1 AND r.tipo = 'indicacion_salud' AND NOT ${EN_REVISION}
             AND coalesce(r.contenido->>'vigenteDesde', '') <= $2 AND coalesce(r.contenido->>'proximoControl', $2) >= $2`,
          [p.plan_id, hoy],
        )

        const terapia: HitoEvolucion[] = eq.rows
          .filter((r) => r.tipo === 'sesion')
          .map((r) => ({
            id: r.id,
            fecha: ts(r.fecha)!,
            fuente: 'terapia' as const,
            ...(r.disciplina && DISCIPLINAS[r.disciplina] ? { etiqueta: DISCIPLINAS[r.disciplina]!.corta, area: DISCIPLINAS[r.disciplina]!.nombre } : {}),
            titulo: r.titulo,
          }))
        const escuela: HitoEvolucion[] = eq.rows
          .filter((r) => r.tipo === 'observacion_escolar')
          .map((r) => ({ id: r.id, fecha: ts(r.fecha)!, fuente: 'escuela' as const, titulo: r.titulo }))
        const hogar: HitoEvolucion[] = casa.rows.map((r) => ({
          id: r.id,
          fecha: ts(r.creado_en)!,
          fuente: 'hogar' as const,
          titulo: r.resultado === 'funciono' ? `${RESULTADO.funciono}: ${r.tarea.toLowerCase()}` : RESULTADO[r.resultado],
        }))
        const o = obj.rows[0]
        return {
          nino: { id: ninoId, inicial: p.inicial, edad: p.edad },
          objetivo: o ? { titulo: o.titulo, diasLogrados: o.dias_logrados, metaDias: o.meta_dias, ...(o.gas !== null ? { gas: o.gas } : {}) } : null,
          stats: {
            sesiones: terapia.length,
            tareasPositivasPct: casa.rows.length ? Math.round((casa.rows.filter((r) => r.resultado === 'funciono').length / casa.rows.length) * 100) : null,
            observaciones: escuela.length,
            indicacionesVigentes: vigentes.rows[0]!.n,
          },
          terapia: terapia.slice(0, 3),
          hogar: hogar.slice(0, 3),
          escuela: escuela.slice(0, 3),
          reciente: [...terapia, ...hogar, ...escuela].sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, 3),
        }
      }),

    /**
     * E03 → E04 — Registra una indicación. El Orquestador se llama fuera de la transacción (puede
     * tardar) y lo que responde se guarda solo si el acceso sigue vigente. Si no responde, la
     * indicación no se pierde: se guarda oculta para la familia y la terapeuta la revisa a mano.
     */
    async registrarIndicacion(actor: Actor, ninoId: string, d: DatosIndicacion) {
      const detalle = d.detalle.trim()
      if (d.tipo === 'control' && !d.proximoControl) throw invalido('falta_proximo_control')
      if (d.proximoControl && d.proximoControl < d.vigenteDesde) throw invalido('control_antes_de_vigencia')

      const estrategias = await como(actor, async (c) => {
        await exigirSalud(c, actor, 'salud.indicacion')
        return estrategiasActivas(c, (await planDe(c, actor, ninoId, `nino:${ninoId}`)).plan_id)
      })

      let conflicto: ConflictoDetectado | null = null
      let revisionManual = false
      if (d.tipo !== 'control' && estrategias.length) {
        try {
          conflicto = await orquestador.revisar({ indicacion: { tipo: d.tipo, detalle }, estrategias })
        } catch {
          revisionManual = true
        }
      }

      return como(actor, async (c) => {
        const yo = await exigirSalud(c, actor, 'salud.indicacion')
        const p = await planDe(c, actor, ninoId, `nino:${ninoId}`)
        // La estrategia señalada debe seguir activa en este plan.
        const e = conflicto ? (await estrategiasActivas(c, p.plan_id)).find((x) => x.id === conflicto!.estrategiaId) : undefined
        const revisar = !!e || revisionManual

        const contenido = { tipoIndicacion: d.tipo, vigenteDesde: d.vigenteDesde, ...(d.proximoControl ? { proximoControl: d.proximoControl } : {}) }
        const r = await c.query<{ id: string; fecha: Date }>(
          `INSERT INTO registro (plan_id, tipo, autor_id, titulo, detalle, contenido, visible_familia)
           VALUES ($1, 'indicacion_salud', $2, $3, $4, $5, $6) RETURNING id, fecha`,
          [
            p.plan_id, actor.id,
            // Título y detalle pueden nombrar medicación: se guardan cifrados (AES-256-GCM).
            cifrador.cifrar(tituloIndicacion(d.tipo, detalle), 'registro.titulo'),
            cifrador.cifrar(detalle, 'registro.detalle'),
            JSON.stringify(contenido), !revisar,
          ],
        )
        const id = r.rows[0]!.id

        let terapeuta: string | null = null
        if (revisar) {
          const t = await c.query<{ nombre: string }>('SELECT nombre_corto AS nombre FROM usuario WHERE id = nr_terapeuta_de($1, $2::disciplina)', [
            ninoId, e?.disciplina ?? null,
          ])
          terapeuta = t.rows[0]?.nombre ?? null
          const queHizo = d.tipo === 'medicacion' ? 'un cambio de tratamiento' : 'una recomendación'
          await c.query(
            `INSERT INTO alerta (plan_id, registro_id, origen, titulo, detalle, urgente, conflicto)
             VALUES ($1, $2, 'conflicto', $3, $4, $5, $6)`,
            [
              p.plan_id, id,
              e ? 'Indicación de salud vs. estrategia activa' : 'Indicación de salud sin revisión automática',
              e ? `${yo.nombreCorto} registró ${queHizo}` : `${yo.nombreCorto} registró ${queHizo}; el Orquestador no pudo revisarla.`,
              d.tipo === 'medicacion',
              JSON.stringify({
                registroId: id,
                fuente: `Indicación de salud · ${yo.nombreCorto}`,
                indicacion: cifrador.cifrar(detalle, 'alerta.indicacion'),
                ...(e
                  ? { estrategiaId: e.id, estrategia: `${e.titulo} (${DISCIPLINAS[e.disciplina]?.corta ?? e.disciplina}).`, sugerencia: conflicto!.sugerencia }
                  : { sugerencia: 'Revisar si la indicación choca con alguna estrategia activa antes de publicarla a la familia.' }),
                contactoId: actor.id,
              }),
            ],
          )
          notificar?.(p.plan_id)
        }
        await c.query('INSERT INTO evento_ficha (plan_id, autor, accion, detalle) VALUES ($1, $2, $3, $4)', [
          p.plan_id, yo.nombreCorto, 'Registró una indicación de salud', revisar ? 'Con posible conflicto: en revisión.' : null,
        ])
        await auditar(c, { actorId: actor.id, accion: 'salud.indicacion', ninoId, recurso: `registro:${id}`, detalle: { conflicto: !!e, revisionManual } })
        if (e) {
          await auditar(c, { actorId: null, actorTipo: 'agente', accion: 'orquestador.conflicto', ninoId, recurso: `registro:${id}`, detalle: { estrategia: e.id } })
        }
        return {
          id,
          fecha: ts(r.rows[0]!.fecha)!,
          conflicto: revisar
            ? { estrategia: e ? e.titulo : 'Revisión manual: el Orquestador no respondió', terapeuta: terapeuta ?? 'la terapeuta responsable' }
            : null,
        }
      })
    },

    /** E05 — Mis indicaciones (de pacientes con autorización vigente). */
    indicaciones: (actor: Actor) =>
      como(actor, async (c) => {
        await exigirSalud(c, actor, 'salud.indicaciones')
        const r = await c.query<{ id: string; nino_id: string; inicial: string; contenido: Record<string, string>; titulo: string; en_revision: boolean }>(
          `SELECT r.id, n.id AS nino_id, n.inicial, r.contenido, r.titulo, ${EN_REVISION} AS en_revision
           FROM registro r JOIN plan_terapeutico p ON p.id = r.plan_id JOIN nino n ON n.id = p.nino_id
           WHERE r.tipo = 'indicacion_salud' AND r.autor_id = $1 AND nr_puede_ver_nino(n.id)
           ORDER BY r.fecha DESC`,
          [actor.id],
        )
        return r.rows.map((x) => ({
          id: x.id,
          ninoId: x.nino_id,
          inicial: x.inicial,
          tipo: (TIPOS_INDICACION as readonly string[]).includes(x.contenido.tipoIndicacion ?? '') ? x.contenido.tipoIndicacion : 'recomendacion',
          titulo: cifrador.descifrar(x.titulo, 'registro.titulo'),
          ...(x.contenido.vigenteDesde ? { vigenteDesde: x.contenido.vigenteDesde } : {}),
          ...(x.contenido.proximoControl ? { proximoControl: x.contenido.proximoControl } : {}),
          estado: x.en_revision ? ('en_revision' as const) : ('vigente' as const),
        }))
      }),

    /** E07 — Mi cuenta. */
    cuenta: (actor: Actor) =>
      como(actor, async (c) => {
        const usuario = await exigirSalud(c, actor, 'salud.cuenta')
        const r = await c.query<{ datos: Record<string, unknown> }>('SELECT datos FROM preferencia_notificacion WHERE usuario_id = $1', [actor.id])
        const v = r.rows[0]?.datos.revision
        return { usuario, notificaciones: { revision: typeof v === 'boolean' ? v : NOTIF_SALUD.revision } }
      }),

    guardarNotificaciones: (actor: Actor, n: { revision: boolean }) =>
      como(actor, async (c) => {
        await exigirSalud(c, actor, 'salud.notificaciones')
        await c.query(
          `INSERT INTO preferencia_notificacion (usuario_id, datos) VALUES ($1, $2)
           ON CONFLICT (usuario_id) DO UPDATE SET datos = preferencia_notificacion.datos || EXCLUDED.datos, actualizado_en = now()`,
          [actor.id, JSON.stringify({ revision: n.revision })],
        )
        await auditar(c, { actorId: actor.id, accion: 'preferencias.guardar', detalle: { revision: n.revision } })
      }),
  }
}
