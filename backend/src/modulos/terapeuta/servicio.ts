import { comoUsuario, ConfirmarYLanzar, type Cliente, type Pool } from '../../db.ts'
import { ApiError } from '../../errores.ts'
import { exigirAccesoNino, registrarDenegacion, type Actor } from '../acceso/repositorio.ts'
import {
  primeraOracion,
  traductorSimulado,
  type AgenteAnalista,
  type AgenteTraductor,
  type BorradorFamilia,
  type EntradaAnalista,
  type TipoFuente,
} from '../agentes/analista.ts'
import { auditar } from '../auditoria/auditoria.ts'
import { CLAVE_DESARROLLO, crearCifrador, type Cifrador } from '../cifrado/cifrado.ts'
import { buscadorTextoCompleto, seleccionarRegistros, type BuscadorRegistros } from '../busqueda/busqueda.ts'
import { aDto, fechaHoraLocal, hoyLocal, usuarioPorId } from '../auth/usuarios.ts'
import type { NinoDto } from '../familia/permisos.ts'
import {
  alertaDto,
  COLS_ALERTA,
  COLS_NINO,
  COLS_ORIENTACION,
  COLS_PROPUESTA,
  COLS_TRADUCCION,
  compacto,
  corta,
  DISCIPLINAS,
  ninoDto,
  orientacionDto,
  propuestaDto,
  traduccionDto,
  ts,
  type FilaAlerta,
  type FilaNino,
  type FilaOrientacion,
  type FilaPropuesta,
  type FilaTraduccion,
} from './dto.ts'

/**
 * Servicios de la terapeuta (C01–C18). Mismos contratos que `frontend/src/api/mock/terapeuta.ts`.
 *
 * Cada llamada corre dentro de `comoUsuario`: la seguridad por filas solo deja ver los planes de
 * niños y niñas con vínculo vigente y consentimiento activo para esta terapeuta. Además, cada
 * recurso pedido por id se comprueba explícitamente y la denegación queda en auditoría (PS-01).
 */

export const MAX_RESPUESTA_SESION = 600
export const MAX_PREGUNTA = 300
export const RESULTADO_TEXTO = { funciono: 'Funcionó', no_funciono: 'No funcionó', no_pude: 'No pude hacerla' } as const
export const MOTIVOS_RECHAZO = {
  no_calza: 'No calza con el objetivo',
  faltan_datos: 'Faltan datos',
  contradice: 'Contradice otra estrategia',
  otro: 'Otro motivo',
} as const
export type MotivoRechazo = keyof typeof MOTIVOS_RECHAZO
export type AccionAlerta = 'ajustar' | 'publicar' | 'revisada'
export interface Notificaciones {
  propuestas: boolean
  alertas: boolean
  registros: boolean
}
const RESOLUCION: Record<AccionAlerta, string> = {
  ajustar: 'Se pidió una propuesta para ajustar la estrategia.',
  publicar: 'No hay conflicto: la indicación se publicó a la familia.',
  revisada: 'Revisada.',
}

export interface DatosSesion {
  fecha: string
  disciplina: string
  objetivoId?: string
  estrategiaId?: string
  respuesta: string
  recomendacionCasa?: string
}

export type { BorradorFamilia }

/** Tipo de `registro` que corresponde a cada fuente que elige la terapeuta (el hogar va aparte). */
const TIPO_REGISTRO: Record<Exclude<TipoFuente, 'hogar'>, EntradaAnalista['registros'][number]['tipo']> = {
  sesion: 'sesion',
  escuela: 'observacion_escolar',
  salud: 'indicacion_salud',
}
const sinPermiso = () => new ConfirmarYLanzar(new ApiError('sin_permiso'))
const yaDecidida = () => new ApiError('ya_decidida')
const invalido = (motivo: string) => new ApiError('datos_invalidos', { motivo })

// ---------- Utilidades de acceso ----------

async function exigirTerapeuta(c: Cliente, actor: Actor, recurso: string) {
  if (actor.rol !== 'terapeuta') {
    await registrarDenegacion(c, actor.id, recurso, 'rol_sin_acceso', null)
    throw sinPermiso()
  }
  const r = await c.query<{ nombre: string; nombre_corto: string; disciplina: string | null }>(
    'SELECT nombre, nombre_corto, disciplina FROM usuario WHERE id = $1',
    [actor.id],
  )
  return r.rows[0]!
}

interface PlanNino {
  planId: string
  nino: NinoDto
  limite: number
}

async function planDe(c: Cliente, actor: Actor, ninoId: string, recurso: string): Promise<PlanNino> {
  await exigirAccesoNino(c, actor, ninoId, recurso)
  const r = await c.query<FilaNino & { plan_id: string; limite: number }>(
    `SELECT p.id AS plan_id, p.limite_tareas_semana AS limite, ${COLS_NINO}
     FROM plan_terapeutico p JOIN nino n ON n.id = p.nino_id WHERE n.id = $1`,
    [ninoId],
  )
  const f = r.rows[0]
  if (!f) throw sinPermiso()
  return { planId: f.plan_id, nino: ninoDto(f), limite: f.limite }
}

/** Busca un recurso por id; si la seguridad por filas lo oculta, responde igual que si no existiera. */
async function recursoDe(c: Cliente, actor: Actor, tabla: 'propuesta' | 'traduccion' | 'alerta' | 'orientacion_aula', id: string) {
  const r = await c.query<{ nino_id: string }>(
    `SELECT p.nino_id FROM ${tabla} x JOIN plan_terapeutico p ON p.id = x.plan_id WHERE x.id = $1`,
    [id],
  )
  const f = r.rows[0]
  if (!f) {
    await registrarDenegacion(c, actor.id, `${tabla}:${id}`, 'recurso_ajeno_o_inexistente', null)
    throw sinPermiso()
  }
  return planDe(c, actor, f.nino_id, `${tabla}:${id}`)
}

async function evento(c: Cliente, planId: string, autor: string, accion: string, detalle?: string | null) {
  await c.query('INSERT INTO evento_ficha (plan_id, autor, accion, detalle) VALUES ($1, $2, $3, $4)', [planId, autor, accion, detalle ?? null])
}

/** "Prof. Rodrigo A." ya termina en punto: no se agrega otro. */
const firmar = (texto: string, autor: string) => (autor.endsWith('.') ? `${texto} ${autor}` : `${texto} ${autor}.`)

// ---------- Línea de tiempo de la ficha ----------

export interface ItemRegistro {
  id: string
  tipo: 'sesion' | 'hogar' | 'escuela' | 'salud'
  fecha: string
  etiqueta: string
  titulo: string
  detalle: string
}

async function lineaDeTiempo(c: Cliente, planId: string, cifrador: Cifrador): Promise<ItemRegistro[]> {
  const hogar = await c.query<{ id: string; creado_en: Date; resultado: keyof typeof RESULTADO_TEXTO; observacion: string | null; tarea: string; autor: string }>(
    `SELECT rh.id, rh.creado_en, rh.resultado, rh.observacion, t.titulo AS tarea, u.nombre_corto AS autor
     FROM registro_hogar rh JOIN tarea_hogar t ON t.id = rh.tarea_id JOIN estrategia e ON e.id = t.estrategia_id
     JOIN usuario u ON u.id = rh.autor_id WHERE e.plan_id = $1`,
    [planId],
  )
  const equipo = await c.query<{ id: string; tipo: string; fecha: Date; disciplina: string | null; titulo: string; detalle: string; visible_familia: boolean; autor: string }>(
    `SELECT r.id, r.tipo, r.fecha, r.disciplina, r.titulo, r.detalle, r.visible_familia, u.nombre_corto AS autor
     FROM registro r JOIN usuario u ON u.id = r.autor_id WHERE r.plan_id = $1`,
    [planId],
  )
  const items: ItemRegistro[] = [
    ...hogar.rows.map((r) => ({
      id: r.id,
      tipo: 'hogar' as const,
      fecha: ts(r.creado_en)!,
      etiqueta: 'Hogar',
      titulo: `${RESULTADO_TEXTO[r.resultado]}: ${r.tarea.toLowerCase()}`,
      detalle: r.observacion ? `${r.autor}: “${r.observacion}”` : `${r.autor} no dejó comentario.`,
    })),
    ...equipo.rows.map((r): ItemRegistro => {
      const base = { id: r.id, fecha: ts(r.fecha)!, titulo: r.titulo }
      if (r.tipo === 'sesion') return { ...base, tipo: 'sesion', etiqueta: `Sesión ${corta(r.disciplina)}`.trim(), detalle: firmar(primeraOracion(r.detalle), r.autor) }
      if (r.tipo === 'observacion_escolar') return { ...base, tipo: 'escuela', etiqueta: 'Escuela', detalle: firmar(r.detalle, r.autor) }
      // Indicación de salud: título y detalle vienen cifrados.
      return {
        ...base,
        titulo: cifrador.descifrar(r.titulo, 'registro.titulo'),
        tipo: 'salud',
        etiqueta: 'Salud',
        detalle: r.visible_familia
          ? firmar(cifrador.descifrar(r.detalle, 'registro.detalle'), r.autor)
          : firmar('Visible solo para el equipo hasta su revisión.', r.autor),
      }
    }),
  ]
  return items.sort((a, b) => b.fecha.localeCompare(a.fecha))
}

// ---------- Servicio ----------

export function crearServicioTerapeuta(
  pool: Pool,
  analista: AgenteAnalista,
  traductor: AgenteTraductor = traductorSimulado,
  cifrador: Cifrador = crearCifrador([CLAVE_DESARROLLO]),
  buscador: BuscadorRegistros = buscadorTextoCompleto,
) {
  const como = <T>(actor: Actor, fn: (c: Cliente) => Promise<T>) => comoUsuario(pool, actor.id, fn)

  async function docenteConPermiso(c: Cliente, ninoId: string): Promise<{ id: string; nombre: string } | null> {
    const r = await c.query<{ id: string; nombre: string }>(
      `SELECT u.id, u.nombre_corto AS nombre FROM consentimiento k JOIN usuario u ON u.id = k.usuario_id
       WHERE k.nino_id = $1 AND k.actor = 'escuela' AND k.otorgado_en IS NOT NULL AND k.revocado_en IS NULL
         AND (k.vigente_hasta IS NULL OR k.vigente_hasta >= current_date) AND u.activo
       ORDER BY k.otorgado_en LIMIT 1`,
      [ninoId],
    )
    return r.rows[0] ?? null
  }

  async function cuidadoraDe(c: Cliente, ninoId: string): Promise<{ nombre: string; email: string; telefono: string | null } | null> {
    const r = await c.query<{ nombre: string; email: string; telefono: string | null }>(
      `SELECT u.nombre_corto AS nombre, u.email, u.telefono FROM vinculo v JOIN usuario u ON u.id = v.usuario_id
       WHERE v.nino_id = $1 AND v.vigente AND u.rol = 'cuidador' ORDER BY v.es_representante DESC LIMIT 1`,
      [ninoId],
    )
    return r.rows[0] ?? null
  }

  async function leerPropuesta(c: Cliente, id: string): Promise<FilaPropuesta> {
    const r = await c.query<FilaPropuesta>(
      `SELECT ${COLS_PROPUESTA}, p.nino_id FROM propuesta pr JOIN plan_terapeutico p ON p.id = pr.plan_id WHERE pr.id = $1`,
      [id],
    )
    return r.rows[0]!
  }

  async function leerTraduccion(c: Cliente, id: string): Promise<FilaTraduccion> {
    const r = await c.query<FilaTraduccion>(
      `SELECT ${COLS_TRADUCCION}, p.nino_id FROM traduccion t JOIN plan_terapeutico p ON p.id = t.plan_id WHERE t.id = $1`,
      [id],
    )
    return r.rows[0]!
  }

  return {
    // ---------- Pendientes (C01–C02) ----------
    pendientes: (actor: Actor) =>
      como(actor, async (c) => {
        const yo = await exigirTerapeuta(c, actor, 'terapeuta.pendientes')
        const alertas = await c.query<FilaAlerta & { inicial: string }>(
          `SELECT ${COLS_ALERTA}, p.nino_id, n.inicial FROM alerta a JOIN plan_terapeutico p ON p.id = a.plan_id JOIN nino n ON n.id = p.nino_id
           WHERE a.revisada_en IS NULL ORDER BY a.urgente DESC, a.creada_en DESC`,
        )
        const propuestas = await c.query<{ id: string; nino_id: string; inicial: string; titulo: string; creada_en: Date }>(
          `SELECT pr.id, p.nino_id, n.inicial, pr.titulo, pr.creada_en FROM propuesta pr JOIN plan_terapeutico p ON p.id = pr.plan_id
           JOIN nino n ON n.id = p.nino_id WHERE pr.estado = 'pendiente' ORDER BY pr.creada_en DESC`,
        )
        const traducciones = await c.query<{ id: string; nino_id: string; inicial: string; disciplina: string; periodo_hasta: string; creada_en: Date }>(
          `SELECT t.id, p.nino_id, n.inicial, t.disciplina, to_char(t.periodo_hasta, 'DD/MM') AS periodo_hasta, t.creada_en
           FROM traduccion t JOIN plan_terapeutico p ON p.id = t.plan_id JOIN nino n ON n.id = p.nino_id
           WHERE t.estado = 'pendiente' ORDER BY t.creada_en DESC`,
        )
        const orientaciones = await c.query<{ id: string; nino_id: string; inicial: string; titulo: string; creada_en: Date }>(
          `SELECT o.id, p.nino_id, n.inicial, o.titulo, o.creada_en FROM orientacion_aula o JOIN plan_terapeutico p ON p.id = o.plan_id
           JOIN nino n ON n.id = p.nino_id WHERE o.estado = 'pendiente' ORDER BY o.creada_en DESC`,
        )
        const hogar = await c.query<{ id: string; nino_id: string; inicial: string; creado_en: Date; resultado: keyof typeof RESULTADO_TEXTO; tarea: string; autor: string }>(
          `SELECT rh.id, p.nino_id, n.inicial, rh.creado_en, rh.resultado, t.titulo AS tarea, u.nombre_corto AS autor
           FROM registro_hogar rh JOIN tarea_hogar t ON t.id = rh.tarea_id JOIN estrategia e ON e.id = t.estrategia_id
           JOIN plan_terapeutico p ON p.id = e.plan_id JOIN nino n ON n.id = p.nino_id JOIN usuario u ON u.id = rh.autor_id
           WHERE NOT rh.visto_por_terapeuta`,
        )
        const escuela = await c.query<{ id: string; nino_id: string; inicial: string; fecha: Date; titulo: string; autor: string }>(
          `SELECT r.id, p.nino_id, n.inicial, r.fecha, r.titulo, u.nombre_corto AS autor
           FROM registro r JOIN plan_terapeutico p ON p.id = r.plan_id JOIN nino n ON n.id = p.nino_id JOIN usuario u ON u.id = r.autor_id
           WHERE r.tipo = 'observacion_escolar' AND NOT r.visto_por_terapeuta`,
        )

        const porRevisar = [
          ...alertas.rows.map((a) => ({
            tipo: 'alerta',
            id: a.id,
            ninoId: a.nino_id,
            inicial: a.inicial,
            titulo: a.origen === 'conflicto' ? `Alerta: ${a.conflicto ? 'indicación de salud' : a.titulo.toLowerCase()}` : a.titulo,
            detalle: a.origen === 'familia_duda' ? 'Duda de la familia' : a.detalle,
            urgente: a.urgente,
            fecha: ts(a.creada_en),
            to: `/terapeuta/alertas/${a.id}`,
          })),
          ...propuestas.rows.map((p) => ({
            tipo: 'propuesta',
            id: p.id,
            ninoId: p.nino_id,
            inicial: p.inicial,
            titulo: 'Propuesta del Analista',
            detalle: p.titulo,
            urgente: false,
            fecha: ts(p.creada_en),
            to: `/terapeuta/propuestas/${p.id}`,
          })),
          ...traducciones.rows.map((t) => ({
            tipo: 'traduccion',
            id: t.id,
            ninoId: t.nino_id,
            inicial: t.inicial,
            titulo: 'Traducción para la familia',
            detalle: `Informe ${corta(t.disciplina)} ${t.periodo_hasta}`,
            urgente: false,
            fecha: ts(t.creada_en),
            to: `/terapeuta/traducciones/${t.id}`,
          })),
          ...orientaciones.rows.map((o) => ({
            tipo: 'orientacion',
            id: o.id,
            ninoId: o.nino_id,
            inicial: o.inicial,
            titulo: 'Orientación para el aula',
            detalle: o.titulo,
            urgente: false,
            fecha: ts(o.creada_en),
            to: `/terapeuta/orientaciones/${o.id}`,
          })),
        ]

        const desdeHogarYEscuela = [
          ...hogar.rows.map((r) => ({
            id: r.id,
            ninoId: r.nino_id,
            inicial: r.inicial,
            origen: 'hogar',
            fecha: ts(r.creado_en)!,
            titulo: `${r.autor} registró: ${RESULTADO_TEXTO[r.resultado]}`,
            detalle: r.tarea,
            to: `/terapeuta/ninos/${r.nino_id}/registros`,
          })),
          ...escuela.rows.map((r) => ({
            id: r.id,
            ninoId: r.nino_id,
            inicial: r.inicial,
            origen: 'escuela',
            fecha: ts(r.fecha)!,
            titulo: r.titulo,
            detalle: r.autor,
            to: `/terapeuta/ninos/${r.nino_id}/registros`,
          })),
        ]
          .sort((a, b) => b.fecha.localeCompare(a.fecha))
          .slice(0, 6)

        return {
          terapeuta: yo.disciplina ? `${DISCIPLINAS[yo.disciplina]!.sigla} ${yo.nombre}` : yo.nombre,
          contadores: {
            propuestas: propuestas.rowCount ?? 0,
            traducciones: traducciones.rowCount ?? 0,
            alertas: alertas.rowCount ?? 0,
            registros: hogar.rowCount ?? 0,
          },
          porRevisar,
          desdeHogarYEscuela,
        }
      }),

    // ---------- Niños y niñas (C03) ----------
    ninos: (actor: Actor) =>
      como(actor, async (c) => {
        await exigirTerapeuta(c, actor, 'terapeuta.ninos')
        // La seguridad por filas deja solo los planes con vínculo y consentimiento vigentes.
        const r = await c.query<FilaNino & { pendientes: number }>(
          `SELECT ${COLS_NINO},
             ((SELECT count(*) FROM propuesta x WHERE x.plan_id = p.id AND x.estado = 'pendiente')
            + (SELECT count(*) FROM traduccion x WHERE x.plan_id = p.id AND x.estado = 'pendiente')
            + (SELECT count(*) FROM orientacion_aula x WHERE x.plan_id = p.id AND x.estado = 'pendiente')
            + (SELECT count(*) FROM alerta x WHERE x.plan_id = p.id AND x.revisada_en IS NULL))::int AS pendientes
           FROM plan_terapeutico p JOIN nino n ON n.id = p.nino_id ORDER BY n.codigo`,
        )
        return r.rows.map((f) => ({ nino: ninoDto(f), equipo: f.nino_equipo.map(corta).join(', '), pendientes: f.pendientes }))
      }),

    // ---------- Ficha y plan vivo (C04–C06) ----------
    ficha: (actor: Actor, ninoId: string) =>
      como(actor, async (c) => {
        await exigirTerapeuta(c, actor, 'terapeuta.ficha')
        const { planId, nino, limite } = await planDe(c, actor, ninoId, `ficha:${ninoId}`)
        const objetivos = (
          await c.query<{ id: string; titulo: string; meta_dias: number; dias_logrados: number; gas: number | null; revision: string | null }>(
            `SELECT id, titulo, meta_dias, dias_logrados, gas, to_char(revision, 'YYYY-MM-DD') AS revision FROM objetivo WHERE plan_id = $1 ORDER BY titulo`,
            [planId],
          )
        ).rows.map((o) => compacto({ id: o.id, ninoId, titulo: o.titulo, metaDias: o.meta_dias, diasLogrados: o.dias_logrados, gas: o.gas, revision: o.revision }))
        const estrategias = (
          await c.query<{ id: string; disciplina: string; titulo: string; descripcion: string; activa: boolean }>(
            'SELECT id, disciplina, titulo, descripcion, activa FROM estrategia WHERE plan_id = $1 AND activa ORDER BY creada_en',
            [planId],
          )
        ).rows.map((e) => ({ ...e, ninoId, disciplinaNombre: DISCIPLINAS[e.disciplina]!.nombre }))
        const hogar = await c.query<{ semana: number; resultado: string | null; fecha: string | null }>(
          `SELECT (SELECT count(*) FROM registro_hogar rh JOIN tarea_hogar t ON t.id = rh.tarea_id JOIN estrategia e ON e.id = t.estrategia_id
                   WHERE e.plan_id = $1 AND rh.fecha > $2::date - 7 AND rh.fecha <= $2::date)::int AS semana,
                  u.resultado, to_char(u.fecha, 'YYYY-MM-DD') AS fecha
           FROM (SELECT 1) x LEFT JOIN LATERAL (
             SELECT rh.resultado, rh.fecha FROM registro_hogar rh JOIN tarea_hogar t ON t.id = rh.tarea_id
             JOIN estrategia e ON e.id = t.estrategia_id WHERE e.plan_id = $1 ORDER BY rh.creado_en DESC LIMIT 1) u ON true`,
          [planId, hoyLocal()],
        )
        const actividad = await lineaDeTiempo(c, planId, cifrador)
        const ultimoEvento = await c.query<{ fecha: Date | null }>('SELECT max(fecha) AS fecha FROM evento_ficha WHERE plan_id = $1', [planId])
        const fechas = [actividad[0]?.fecha, ts(ultimoEvento.rows[0]?.fecha)].filter((f): f is string => !!f).sort()
        const h = hogar.rows[0]!
        return {
          nino,
          actualizado: fechas.at(-1) ?? null,
          objetivo: objetivos[0] ?? null,
          objetivos,
          estrategias,
          hogar: { limite, registradasSemana: h.semana, ultimo: h.resultado ? { resultado: h.resultado, fecha: h.fecha } : null },
          actividad: actividad.slice(0, 3),
        }
      }),

    /** C05. Abrir los registros los marca como vistos (dejan de contar en Pendientes). */
    registros: (actor: Actor, ninoId: string) =>
      como(actor, async (c) => {
        await exigirTerapeuta(c, actor, 'terapeuta.registros')
        const { planId, nino } = await planDe(c, actor, ninoId, `registros:${ninoId}`)
        const items = await lineaDeTiempo(c, planId, cifrador)
        await c.query(
          `UPDATE registro_hogar SET visto_por_terapeuta = true WHERE NOT visto_por_terapeuta AND tarea_id IN (
             SELECT t.id FROM tarea_hogar t JOIN estrategia e ON e.id = t.estrategia_id WHERE e.plan_id = $1)`,
          [planId],
        )
        await c.query('UPDATE registro SET visto_por_terapeuta = true WHERE plan_id = $1 AND NOT visto_por_terapeuta', [planId])
        return { nino, items }
      }),

    historial: (actor: Actor, ninoId: string) =>
      como(actor, async (c) => {
        await exigirTerapeuta(c, actor, 'terapeuta.historial')
        const { planId, nino } = await planDe(c, actor, ninoId, `historial:${ninoId}`)
        const r = await c.query<{ id: string; fecha: Date; autor: string; accion: string; detalle: string | null }>(
          'SELECT id, fecha, autor, accion, detalle FROM evento_ficha WHERE plan_id = $1 ORDER BY fecha DESC',
          [planId],
        )
        return { nino, eventos: r.rows.map((e) => compacto({ id: e.id, ninoId, fecha: ts(e.fecha), autor: e.autor, accion: e.accion, detalle: e.detalle })) }
      }),

    /** "Cambiar máximo semanal" (C04): de 1 a 3 tareas por semana (RNF08). */
    cambiarLimite: (actor: Actor, ninoId: string, limite: number) =>
      como(actor, async (c) => {
        const yo = await exigirTerapeuta(c, actor, 'terapeuta.limite')
        const { planId, limite: antes } = await planDe(c, actor, ninoId, `limite:${ninoId}`)
        if (!Number.isInteger(limite) || limite < 1 || limite > 3) throw invalido('limite_fuera_de_rango')
        await c.query('UPDATE plan_terapeutico SET limite_tareas_semana = $2 WHERE id = $1', [planId, limite])
        await evento(c, planId, yo.nombre, 'Cambió el máximo semanal de tareas', `De ${antes} a ${limite} tareas.`)
        await auditar(c, { actorId: actor.id, accion: 'plan.limite', ninoId, detalle: { antes, despues: limite } })
      }),

    // ---------- Registrar sesión (C07–C08) ----------
    registrarSesion: (actor: Actor, ninoId: string, datos: DatosSesion) =>
      como(actor, async (c) => {
        const yo = await exigirTerapeuta(c, actor, 'terapeuta.sesion')
        const { planId, nino } = await planDe(c, actor, ninoId, `sesion:${ninoId}`)
        const respuesta = datos.respuesta.trim()
        if (!respuesta || respuesta.length > MAX_RESPUESTA_SESION) throw invalido('respuesta')
        if (!nino.equipo.includes(datos.disciplina)) throw invalido('disciplina_fuera_del_equipo')
        // Objetivo y estrategia deben ser del mismo plan: si no, se ignoran (no se enlaza nada ajeno).
        const est = datos.estrategiaId
          ? (await c.query<{ id: string; titulo: string }>('SELECT id, titulo FROM estrategia WHERE id = $1 AND plan_id = $2', [datos.estrategiaId, planId])).rows[0]
          : undefined
        const obj = datos.objetivoId
          ? (await c.query<{ id: string }>('SELECT id FROM objetivo WHERE id = $1 AND plan_id = $2', [datos.objetivoId, planId])).rows[0]
          : undefined
        const hora = fechaHoraLocal(new Date()).slice(11)
        const r = await c.query<{ id: string; fecha: Date }>(
          `INSERT INTO registro (plan_id, tipo, autor_id, disciplina, fecha, titulo, detalle, objetivo_id, estrategia_id, recomendacion_casa, visto_por_terapeuta)
           VALUES ($1, 'sesion', $2, $3, ($4::timestamp AT TIME ZONE 'America/Santiago'), $5, $6, $7, $8, $9, true)
           RETURNING id, fecha`,
          [planId, actor.id, datos.disciplina, `${datos.fecha} ${hora}`, est?.titulo ?? `Sesión de ${DISCIPLINAS[datos.disciplina]!.nombre.toLowerCase()}`,
            respuesta, obj?.id ?? null, est?.id ?? null, datos.recomendacionCasa?.trim() || null],
        )
        await evento(c, planId, yo.nombre, `Registró sesión de ${corta(datos.disciplina)}`)
        await auditar(c, { actorId: actor.id, accion: 'sesion.registrar', ninoId, recurso: `registro:${r.rows[0]!.id}` })
        return compacto({
          id: r.rows[0]!.id,
          ninoId,
          tipo: 'sesion',
          autorId: actor.id,
          disciplina: datos.disciplina,
          fecha: ts(r.rows[0]!.fecha),
          titulo: est?.titulo ?? `Sesión de ${DISCIPLINAS[datos.disciplina]!.nombre.toLowerCase()}`,
          detalle: respuesta,
          objetivoId: obj?.id,
          estrategiaId: est?.id,
          recomendacionCasa: datos.recomendacionCasa?.trim() || undefined,
          vistoPorTerapeuta: true,
        })
      }),

    // ---------- Agente Analista (C09–C12) ----------
    fuentesDisponibles: (actor: Actor, ninoId: string) =>
      como(actor, async (c) => {
        await exigirTerapeuta(c, actor, 'terapeuta.fuentes')
        const { planId, nino } = await planDe(c, actor, ninoId, `fuentes:${ninoId}`)
        const r = await c.query<{ sesion: number; escuela: number; salud: number; hogar: number }>(
          `SELECT count(*) FILTER (WHERE tipo = 'sesion')::int AS sesion,
                  count(*) FILTER (WHERE tipo = 'observacion_escolar')::int AS escuela,
                  count(*) FILTER (WHERE tipo = 'indicacion_salud')::int AS salud,
                  (SELECT count(*) FROM registro_hogar rh JOIN tarea_hogar t ON t.id = rh.tarea_id JOIN estrategia e ON e.id = t.estrategia_id
                   WHERE e.plan_id = $1)::int AS hogar
           FROM registro WHERE plan_id = $1`,
          [planId],
        )
        return { nino, conteo: r.rows[0]! }
      }),

    /**
     * C10: el Analista revisa los registros autorizados y propone. La llamada al agente ocurre fuera
     * de la transacción (puede tardar segundos) y la propuesta se guarda después, volviendo a revisar
     * el acceso: si en ese lapso se revocó el consentimiento, no se guarda nada.
     */
    async pedirPropuesta(actor: Actor, ninoId: string, datos: { pregunta: string; fuentes: TipoFuente[] }) {
      const pregunta = datos.pregunta.trim()
      if (!pregunta || pregunta.length > MAX_PREGUNTA) throw invalido('pregunta')
      if (!datos.fuentes.length) throw invalido('sin_fuentes')

      const entrada = await como(actor, async (c): Promise<EntradaAnalista> => {
        const yo = await exigirTerapeuta(c, actor, 'terapeuta.propuesta')
        const { planId, nino } = await planDe(c, actor, ninoId, `propuesta:nueva:${ninoId}`)
        const estrategias = await c.query<{ id: string; disciplina: string; titulo: string; descripcion: string }>(
          'SELECT id, disciplina, titulo, descripcion FROM estrategia WHERE plan_id = $1 AND activa ORDER BY creada_en',
          [planId],
        )
        const todos = await c.query<{ id: string; tipo: EntradaAnalista['registros'][number]['tipo']; disciplina: string | null; fecha: Date; detalle: string }>(
          'SELECT id, tipo, disciplina, fecha, detalle FROM registro WHERE plan_id = $1 AND tipo = ANY($2::tipo_registro[]) ORDER BY fecha DESC',
          [planId, datos.fuentes.flatMap((f) => (f === 'hogar' ? [] : [TIPO_REGISTRO[f]]))],
        )
        // Recuperación (RAG): los registros más relacionados con la pregunta y los recientes de cada tipo.
        const registros = { rows: seleccionarRegistros(todos.rows, await buscador.rangos(c, planId, pregunta)) }
        const hogar = await c.query<{ id: string; fecha: string; resultado: EntradaAnalista['hogar'][number]['resultado'] }>(
          `SELECT rh.id, to_char(rh.fecha, 'YYYY-MM-DD') AS fecha, rh.resultado FROM registro_hogar rh
           JOIN tarea_hogar t ON t.id = rh.tarea_id JOIN estrategia e ON e.id = t.estrategia_id
           WHERE e.plan_id = $1 AND rh.fecha > $2::date - 14 ORDER BY rh.fecha DESC`,
          [planId, hoyLocal()],
        )
        return {
          // Seudonimizado: el agente solo conoce la inicial.
          nino: { inicial: nino.inicial },
          disciplinaTerapeuta: yo.disciplina,
          pregunta,
          tipos: datos.fuentes,
          estrategias: estrategias.rows,
          registros: registros.rows.map((r) => ({
            id: r.id,
            tipo: r.tipo,
            disciplinaCorta: r.disciplina ? corta(r.disciplina) : null,
            fecha: ts(r.fecha)!,
            // El Analista recibe la indicación de salud descifrada, como el resto de las fuentes autorizadas.
            detalle: r.tipo === 'indicacion_salud' ? cifrador.descifrar(r.detalle, 'registro.detalle') : r.detalle,
          })),
          hogar: hogar.rows,
          hayDocente: !!(await docenteConPermiso(c, ninoId)),
        }
      })

      const borrador = await analista.proponer(entrada)
      if (!borrador) throw invalido('sin_registros_en_las_fuentes')

      return como(actor, async (c) => {
        await exigirTerapeuta(c, actor, 'terapeuta.propuesta')
        const { planId } = await planDe(c, actor, ninoId, `propuesta:nueva:${ninoId}`)
        // El agente solo puede citar registros que se le entregaron (validación de su salida).
        const permitidos = new Set([...entrada.registros.map((r) => r.id), ...entrada.hogar.map((r) => r.id)])
        if (!borrador.fuentes.every((f) => permitidos.has(f.id)) || !entrada.estrategias.some((e) => e.id === borrador.estrategiaId)) {
          throw new ApiError('desconocido', { motivo: 'respuesta_del_agente_invalida' })
        }
        const r = await c.query<{ id: string }>(
          `INSERT INTO propuesta (plan_id, estrategia_id, disciplina, pregunta, titulo, detalle, por_que, fuentes, para_familia, tarea, aula)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
          [planId, borrador.estrategiaId, borrador.disciplina, pregunta, borrador.titulo, borrador.detalle, borrador.porQue,
            JSON.stringify(borrador.fuentes), JSON.stringify(borrador.paraFamilia), JSON.stringify(borrador.tarea), borrador.aula ? JSON.stringify(borrador.aula) : null],
        )
        await evento(c, planId, 'Agente Analista', 'Generó una propuesta', `${borrador.fuentes.length} fuentes citadas.`)
        await auditar(c, { actorId: actor.id, actorTipo: 'agente', accion: 'propuesta.generar', ninoId, recurso: `propuesta:${r.rows[0]!.id}`, detalle: { fuentes: borrador.fuentes.length } })
        return propuestaDto(await leerPropuesta(c, r.rows[0]!.id))
      })
    },

    propuesta: (actor: Actor, id: string) =>
      como(actor, async (c) => {
        await exigirTerapeuta(c, actor, 'terapeuta.propuesta')
        const { nino } = await recursoDe(c, actor, 'propuesta', id)
        return { propuesta: propuestaDto(await leerPropuesta(c, id)), nino }
      }),

    /**
     * Aprobar (C11): queda registrado quién y cuándo, y el Agente Traductor prepara la versión para
     * la familia (C13) y, si hay docente con permiso vigente, la del aula (C16). Todo en una transacción.
     */
    aprobarPropuesta: (actor: Actor, id: string) =>
      como(actor, async (c) => {
        const yo = await exigirTerapeuta(c, actor, 'terapeuta.aprobar_propuesta')
        const { planId, nino } = await recursoDe(c, actor, 'propuesta', id)
        const bloqueo = await c.query<{ estado: string }>('SELECT estado FROM propuesta WHERE id = $1 FOR UPDATE', [id])
        if (bloqueo.rows[0]!.estado !== 'pendiente') throw yaDecidida()
        await c.query("UPDATE propuesta SET estado = 'aprobada', decidida_por = $2, decidida_en = now() WHERE id = $1", [id, actor.id])
        const p = await leerPropuesta(c, id)
        const tarea = p.tarea as { terminosGlosario?: string[] } | null
        const t = await c.query<{ id: string }>(
          `INSERT INTO traduccion (plan_id, propuesta_id, disciplina, periodo_desde, periodo_hasta, titulo, resumen, lo_que_vimos,
             lo_que_vamos_a_probar, como_ayudar_en_casa, texto_original, terminos_glosario, tarea_propuesta, fuentes)
           VALUES ($1,$2,$3,$4::date - 7,$4::date,'Lo que vamos a probar',$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
          [planId, id, p.disciplina, hoyLocal(), p.para_familia.resumen, p.para_familia.loQueVimos, p.para_familia.loQueVamosAProbar,
            p.para_familia.comoAyudarEnCasa, `${p.detalle} ${p.por_que}`, tarea?.terminosGlosario ?? [], p.tarea ? JSON.stringify(p.tarea) : null,
            (p.fuentes as { titulo: string }[]).map((f) => f.titulo.replace(' · ', ' '))],
        )
        const docente = p.aula ? await docenteConPermiso(c, nino.id) : null
        if (p.aula && docente) {
          await c.query(
            `INSERT INTO orientacion_aula (plan_id, docente_id, propuesta_id, titulo, descripcion, que_observar) VALUES ($1,$2,$3,$4,$5,$6)`,
            [planId, docente.id, id, p.aula.titulo, p.aula.descripcion, p.aula.queObservar],
          )
        }
        await evento(c, planId, yo.nombre, 'Aprobó propuesta del Analista', `${p.titulo}.`)
        await evento(c, planId, 'Agente Traductor', 'Preparó la versión para la familia', 'Pendiente de aprobación.')
        await auditar(c, { actorId: actor.id, accion: 'propuesta.aprobar', ninoId: nino.id, recurso: `propuesta:${id}` })
        return { traduccionId: t.rows[0]!.id }
      }),

    /** Rechazar (C12): el motivo vuelve al Analista para mejorar la próxima propuesta. El plan no cambia. */
    rechazarPropuesta: (actor: Actor, id: string, datos: { motivo: MotivoRechazo; comentario?: string }) =>
      como(actor, async (c) => {
        const yo = await exigirTerapeuta(c, actor, 'terapeuta.rechazar_propuesta')
        const { planId, nino } = await recursoDe(c, actor, 'propuesta', id)
        const r = await c.query(
          `UPDATE propuesta SET estado = 'rechazada', decidida_por = $2, decidida_en = now(), motivo_rechazo = $3, comentario_rechazo = $4
           WHERE id = $1 AND estado = 'pendiente'`,
          [id, actor.id, datos.motivo, datos.comentario?.trim() || null],
        )
        if (r.rowCount !== 1) throw yaDecidida()
        await evento(c, planId, yo.nombre, 'Rechazó propuesta del Analista', `${MOTIVOS_RECHAZO[datos.motivo]}.`)
        await auditar(c, { actorId: actor.id, accion: 'propuesta.rechazar', ninoId: nino.id, recurso: `propuesta:${id}`, detalle: { motivo: datos.motivo } })
      }),

    // ---------- Traducción para la familia (C13–C15) ----------
    traduccion: (actor: Actor, id: string) =>
      como(actor, async (c) => {
        await exigirTerapeuta(c, actor, 'terapeuta.traduccion')
        const { nino } = await recursoDe(c, actor, 'traduccion', id)
        const t = await leerTraduccion(c, id)
        const aprobador = t.aprobada_por
          ? (await c.query<{ nombre: string }>('SELECT nombre FROM usuario WHERE id = $1', [t.aprobada_por])).rows[0]?.nombre ?? null
          : null
        return {
          traduccion: traduccionDto(t),
          nino,
          familia: (await cuidadoraDe(c, nino.id))?.nombre ?? null,
          disciplinaNombre: DISCIPLINAS[t.disciplina]!.nombre,
          aprobadaPor: aprobador,
        }
      }),

    /** Aprobar y publicar (C13 → C15): la familia lo ve recién ahora, con la tarea nueva si la hay. */
    aprobarTraduccion: (actor: Actor, id: string) =>
      como(actor, async (c) => {
        const yo = await exigirTerapeuta(c, actor, 'terapeuta.aprobar_traduccion')
        const { planId, nino } = await recursoDe(c, actor, 'traduccion', id)
        const bloqueo = await c.query<{ estado: string }>('SELECT estado FROM traduccion WHERE id = $1 FOR UPDATE', [id])
        if (bloqueo.rows[0]!.estado !== 'pendiente') throw yaDecidida()
        const t = await leerTraduccion(c, id)
        let tareaId: string | null = null
        if (t.tarea_propuesta) {
          const tp = t.tarea_propuesta as {
            estrategiaId: string; titulo: string; momento: string; proposito: string; duracionMin: number; materiales: string[]
            pasos: string[]; diasPorSemana: number; diasSemana: number[]; terminosGlosario: string[]; icono: string
          }
          // La tarea debe colgar de una estrategia de este mismo plan.
          const e = await c.query('SELECT 1 FROM estrategia WHERE id = $1 AND plan_id = $2', [tp.estrategiaId, planId])
          if (!e.rowCount) throw invalido('estrategia_de_otro_plan')
          tareaId = (
            await c.query<{ id: string }>(
              `INSERT INTO tarea_hogar (estrategia_id, titulo, momento, proposito, duracion_min, materiales, pasos, dias_por_semana,
                 dias_semana, terminos_glosario, icono, aprobada_por, aprobada_en)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now()) RETURNING id`,
              [tp.estrategiaId, tp.titulo, tp.momento, tp.proposito, tp.duracionMin, tp.materiales, tp.pasos, tp.diasPorSemana,
                tp.diasSemana, tp.terminosGlosario, tp.icono, actor.id],
            )
          ).rows[0]!.id
        }
        const r = await c.query<{ aprobada_en: Date }>(
          `UPDATE traduccion SET estado = 'aprobada', aprobada_por = $2, aprobada_en = now(), leida_por_familia = false, tarea_id = $3
           WHERE id = $1 RETURNING aprobada_en`,
          [id, actor.id, tareaId],
        )
        await evento(c, planId, yo.nombre, `Aprobó la traducción del informe ${corta(t.disciplina)}`, 'Publicada para la familia en nivel básico.')
        await auditar(c, { actorId: actor.id, accion: 'traduccion.aprobar', ninoId: nino.id, recurso: `traduccion:${id}`, detalle: { tarea: !!tareaId } })
        const orientacion = await c.query<{ id: string }>(
          "SELECT id FROM orientacion_aula WHERE plan_id = $1 AND estado = 'pendiente' ORDER BY creada_en LIMIT 1",
          [planId],
        )
        return {
          familia: (await cuidadoraDe(c, nino.id))?.nombre ?? null,
          aprobadaPor: yo.nombre,
          aprobadaEn: ts(r.rows[0]!.aprobada_en)!,
          orientacionId: orientacion.rows[0]?.id ?? null,
        }
      }),

    editarTraduccion: (actor: Actor, id: string, texto: BorradorFamilia) =>
      como(actor, async (c) => {
        await exigirTerapeuta(c, actor, 'terapeuta.editar_traduccion')
        const { nino } = await recursoDe(c, actor, 'traduccion', id)
        const r = await c.query(
          `UPDATE traduccion SET resumen = $2, lo_que_vimos = $3, lo_que_vamos_a_probar = $4, como_ayudar_en_casa = $5, editada_por_terapeuta = true
           WHERE id = $1 AND estado = 'pendiente'`,
          [id, texto.resumen.trim(), texto.loQueVimos.trim(), texto.loQueVamosAProbar.trim(), texto.comoAyudarEnCasa.trim()],
        )
        if (r.rowCount !== 1) throw yaDecidida()
        await auditar(c, { actorId: actor.id, accion: 'traduccion.editar', ninoId: nino.id, recurso: `traduccion:${id}` })
      }),

    /**
     * "Pedir otra versión": el Agente Traductor la reescribe más breve. Sigue pendiente. Como con el
     * Analista, el agente se llama fuera de la transacción y lo nuevo solo se guarda si nadie cambió
     * la traducción entretanto (misma versión, aún pendiente) y el acceso sigue vigente.
     */
    async otraVersionTraduccion(actor: Actor, id: string) {
      const t = await como(actor, async (c) => {
        await exigirTerapeuta(c, actor, 'terapeuta.otra_version')
        await recursoDe(c, actor, 'traduccion', id)
        const t = await leerTraduccion(c, id)
        if (t.estado !== 'pendiente') throw yaDecidida()
        return t
      })
      const nuevo = await traductor.otraVersion({
        disciplina: t.disciplina,
        texto: { resumen: t.resumen, loQueVimos: t.lo_que_vimos, loQueVamosAProbar: t.lo_que_vamos_a_probar, comoAyudarEnCasa: t.como_ayudar_en_casa },
      })
      await como(actor, async (c) => {
        await exigirTerapeuta(c, actor, 'terapeuta.otra_version')
        const { nino } = await recursoDe(c, actor, 'traduccion', id)
        const r = await c.query(
          `UPDATE traduccion SET resumen = $3, lo_que_vimos = $4, lo_que_vamos_a_probar = $5, como_ayudar_en_casa = $6,
             version = version + 1, editada_por_terapeuta = false
           WHERE id = $1 AND version = $2 AND estado = 'pendiente'`,
          [id, t.version, nuevo.resumen.trim(), nuevo.loQueVimos.trim(), nuevo.loQueVamosAProbar.trim(), nuevo.comoAyudarEnCasa.trim()],
        )
        if (r.rowCount !== 1) throw yaDecidida()
        await auditar(c, { actorId: actor.id, actorTipo: 'agente', accion: 'traduccion.otra_version', ninoId: nino.id, recurso: `traduccion:${id}` })
      })
    },

    // ---------- Orientación para el aula (C16) ----------
    /** La versión sin diagnósticos ni medicación que verá el docente. Solo la ve después de aprobarse. */
    orientacion: (actor: Actor, id: string) =>
      como(actor, async (c) => {
        await exigirTerapeuta(c, actor, 'terapeuta.orientacion')
        const { nino } = await recursoDe(c, actor, 'orientacion_aula', id)
        const r = await c.query<FilaOrientacion>(`SELECT ${COLS_ORIENTACION} FROM orientacion_aula o JOIN usuario d ON d.id = o.docente_id WHERE o.id = $1`, [id])
        const o = r.rows[0]!
        return { orientacion: orientacionDto(o, nino.id), nino, docente: o.docente }
      }),

    aprobarOrientacion: (actor: Actor, id: string) =>
      como(actor, async (c) => {
        const yo = await exigirTerapeuta(c, actor, 'terapeuta.aprobar_orientacion')
        const { planId, nino } = await recursoDe(c, actor, 'orientacion_aula', id)
        const r = await c.query<{ docente: string }>(
          `UPDATE orientacion_aula o SET estado = 'aprobada', aprobada_por = $2, aprobada_en = now(), vista_por_docente = false
           FROM usuario d WHERE o.id = $1 AND o.estado = 'pendiente' AND d.id = o.docente_id RETURNING d.nombre_corto AS docente`,
          [id, actor.id],
        )
        if (r.rowCount !== 1) throw yaDecidida()
        await evento(c, planId, yo.nombre, 'Aprobó la orientación para el aula', `Enviada a ${r.rows[0]!.docente}.`)
        await auditar(c, { actorId: actor.id, accion: 'orientacion.aprobar', ninoId: nino.id, recurso: `orientacion_aula:${id}` })
      }),

    editarOrientacion: (actor: Actor, id: string, texto: { titulo: string; descripcion: string; queObservar: string }) =>
      como(actor, async (c) => {
        await exigirTerapeuta(c, actor, 'terapeuta.editar_orientacion')
        const { nino } = await recursoDe(c, actor, 'orientacion_aula', id)
        const r = await c.query(
          `UPDATE orientacion_aula SET titulo = $2, descripcion = $3, que_observar = $4 WHERE id = $1 AND estado = 'pendiente'`,
          [id, texto.titulo.trim(), texto.descripcion.trim(), texto.queObservar.trim()],
        )
        if (r.rowCount !== 1) throw yaDecidida()
        await auditar(c, { actorId: actor.id, accion: 'orientacion.editar', ninoId: nino.id, recurso: `orientacion_aula:${id}` })
      }),

    /** "Pedir otra versión": más breve (la primera oración de cada parte). Sigue pendiente. */
    otraVersionOrientacion: (actor: Actor, id: string) =>
      como(actor, async (c) => {
        await exigirTerapeuta(c, actor, 'terapeuta.otra_version_orientacion')
        const { nino } = await recursoDe(c, actor, 'orientacion_aula', id)
        const o = await c.query<{ descripcion: string; que_observar: string; version: number }>(
          "SELECT descripcion, que_observar, version FROM orientacion_aula WHERE id = $1 AND estado = 'pendiente' FOR UPDATE",
          [id],
        )
        const f = o.rows[0]
        if (!f) throw yaDecidida()
        await c.query('UPDATE orientacion_aula SET descripcion = $2, que_observar = $3, version = version + 1 WHERE id = $1', [
          id, primeraOracion(f.descripcion), primeraOracion(f.que_observar),
        ])
        await auditar(c, { actorId: actor.id, accion: 'orientacion.otra_version', ninoId: nino.id, recurso: `orientacion_aula:${id}`, detalle: { version: f.version + 1 } })
      }),

    // ---------- Alertas (C17–C18) ----------
    alertas: (actor: Actor) =>
      como(actor, async (c) => {
        await exigirTerapeuta(c, actor, 'terapeuta.alertas')
        const r = await c.query<FilaAlerta & { inicial: string }>(
          `SELECT ${COLS_ALERTA}, p.nino_id, n.inicial FROM alerta a JOIN plan_terapeutico p ON p.id = a.plan_id JOIN nino n ON n.id = p.nino_id
           WHERE a.revisada_en IS NULL OR a.revisada_en > now() - interval '30 days'
           ORDER BY a.urgente DESC, a.creada_en DESC`,
        )
        const filas = r.rows.map((a) => ({ ...alertaDto(a, cifrador), inicial: a.inicial }))
        return {
          abiertas: filas.filter((a) => !a.revisada),
          revisadas: filas.filter((a) => a.revisada).sort((a, b) => (b.revisadaEn ?? '').localeCompare(a.revisadaEn ?? '')),
        }
      }),

    alerta: (actor: Actor, id: string) =>
      como(actor, async (c) => {
        await exigirTerapeuta(c, actor, 'terapeuta.alerta')
        const { nino } = await recursoDe(c, actor, 'alerta', id)
        const a = (
          await c.query<FilaAlerta>(`SELECT ${COLS_ALERTA}, p.nino_id FROM alerta a JOIN plan_terapeutico p ON p.id = a.plan_id WHERE a.id = $1`, [id])
        ).rows[0]!
        let contacto: { nombre: string; email: string; telefono?: string } | null = null
        const contactoId = (a.conflicto as { contactoId?: string } | null)?.contactoId
        if (contactoId) {
          const u = (await c.query<{ nombre: string; email: string; telefono: string | null }>('SELECT nombre_corto AS nombre, email, telefono FROM usuario WHERE id = $1', [contactoId])).rows[0]
          if (u) contacto = compacto({ nombre: u.nombre, email: u.email, telefono: u.telefono ?? undefined })
        } else if (a.origen.startsWith('familia')) {
          const u = await cuidadoraDe(c, nino.id)
          if (u) contacto = compacto({ nombre: u.nombre, email: u.email, telefono: u.telefono ?? undefined })
        }
        return { alerta: alertaDto(a, cifrador), nino, contacto }
      }),

    /** C18: "Ajustar estrategia", "No hay conflicto: publicar a la familia" o marcar como revisada. */
    resolverAlerta: (actor: Actor, id: string, accion: AccionAlerta) =>
      como(actor, async (c) => {
        const yo = await exigirTerapeuta(c, actor, 'terapeuta.resolver_alerta')
        const { planId, nino } = await recursoDe(c, actor, 'alerta', id)
        const a = (await c.query<{ conflicto: { registroId?: string } | null; registro_id: string | null }>('SELECT conflicto, registro_id FROM alerta WHERE id = $1 FOR UPDATE', [id])).rows[0]!
        if (accion === 'publicar' && !a.conflicto) throw invalido('solo_los_conflictos_se_publican')
        await c.query('UPDATE alerta SET revisada_en = now(), revisada_por = $2, resolucion = $3 WHERE id = $1', [id, actor.id, RESOLUCION[accion]])
        if (accion === 'publicar' && a.registro_id) {
          await c.query('UPDATE registro SET visible_familia = true WHERE id = $1 AND plan_id = $2', [a.registro_id, planId])
        }
        await evento(c, planId, yo.nombre, a.conflicto ? 'Revisó una alerta de conflicto' : 'Revisó una alerta', RESOLUCION[accion])
        await auditar(c, { actorId: actor.id, accion: 'alerta.resolver', ninoId: nino.id, recurso: `alerta:${id}`, detalle: { accion } })
      }),

    // ---------- Mi cuenta (C20) ----------
    cuenta: (actor: Actor) =>
      como(actor, async (c) => {
        await exigirTerapeuta(c, actor, 'terapeuta.cuenta')
        const usuario = aDto((await usuarioPorId(c, actor.id))!)
        const r = await c.query<{ datos: Record<string, unknown> }>('SELECT datos FROM preferencia_notificacion WHERE usuario_id = $1', [actor.id])
        const d = r.rows[0]?.datos ?? {}
        const valor = (k: keyof Notificaciones) => (typeof d[k] === 'boolean' ? (d[k] as boolean) : true)
        return {
          usuario,
          disciplinaNombre: usuario.disciplina ? (DISCIPLINAS[usuario.disciplina]?.nombre ?? null) : null,
          notificaciones: { propuestas: valor('propuestas'), alertas: valor('alertas'), registros: valor('registros') },
        }
      }),

    guardarNotificaciones: (actor: Actor, n: Notificaciones) =>
      como(actor, async (c) => {
        await exigirTerapeuta(c, actor, 'terapeuta.notificaciones')
        await c.query(
          `INSERT INTO preferencia_notificacion (usuario_id, datos) VALUES ($1, $2)
           ON CONFLICT (usuario_id) DO UPDATE SET datos = preferencia_notificacion.datos || EXCLUDED.datos, actualizado_en = now()`,
          [actor.id, JSON.stringify(n)],
        )
        await auditar(c, { actorId: actor.id, accion: 'preferencias.guardar', detalle: { ...n } })
      }),
  }
}

export type ServicioTerapeuta = ReturnType<typeof crearServicioTerapeuta>
