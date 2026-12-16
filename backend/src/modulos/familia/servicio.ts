import { comoUsuario, ConfirmarYLanzar, type Cliente, type Pool } from '../../db.ts'
import { ApiError } from '../../errores.ts'
import { exigirAccesoNino, registrarDenegacion, type Actor } from '../acceso/repositorio.ts'
import {
  MAX_PREGUNTA,
  MIN_PREGUNTA,
  respuestaFija,
  riesgo,
  SIN_AGENTE,
  type AgenteAcompanante,
  type EntradaAcompanante,
  type RespuestaAcompanante,
} from '../agentes/acompanante.ts'
import { auditar } from '../auditoria/auditoria.ts'
import type { NotificarAlerta } from '../alertas/notificar.ts'
import { aDto, hoyLocal, usuarioPorId, type UsuarioDto } from '../auth/usuarios.ts'
import { COLS_TRADUCCION, compacto, DISCIPLINAS, traduccionDto, ts, type FilaTraduccion } from '../terapeuta/dto.ts'
import type { NinoDto } from './permisos.ts'

/**
 * Servicios de la persona cuidadora (B01–B23). Mismos contratos que `frontend/src/api/mock/familia.ts`.
 *
 * La familia ve lo que la terapeuta ya aprobó para ella (tareas, informes en lenguaje claro, la
 * próxima sesión) y registra lo que pasa en casa. Nunca ve propuestas, borradores, indicaciones de
 * salud ni el trabajo interno del equipo: además de este servicio, la base lo hace cumplir
 * (007_familia.sql). Los permisos de escuela y salud están en `permisos.ts`.
 */

export const MAX_OBSERVACION = 280
export const MAX_DUDA = 500
export const RESULTADOS = ['funciono', 'no_funciono', 'no_pude'] as const
export const TEMAS_DUDA = ['tarea', 'informe', 'otro'] as const
export const OPINIONES = ['si', 'a_medias', 'no'] as const
export const NIVELES = ['basico', 'intermedio', 'detallado'] as const
export const MINUTOS_SEMANA = [5, 15, 30] as const
/** Un solo aviso urgente cada 10 minutos, para no duplicar alertas si se vuelve a tocar el botón. */
const VENTANA_URGENCIA_MIN = 10
/** La familia puede registrar el resultado de hoy o de los 6 días anteriores (la "semana"). */
const DIAS_ATRAS = 6
/** La encuesta breve de comprensión y carga se pide una vez cada 30 días. */
export const DIAS_ENCUESTA = 30

export type Resultado = (typeof RESULTADOS)[number]
export type TemaDuda = (typeof TEMAS_DUDA)[number]
export type Opinion = (typeof OPINIONES)[number]

export interface PerfilLectura {
  nivel: (typeof NIVELES)[number]
  conEjemplos: boolean
  pasoAPaso: boolean
  conImagenes: boolean
  minutosSemana: (typeof MINUTOS_SEMANA)[number]
}

const PERFIL_INICIAL: PerfilLectura = { nivel: 'basico', conEjemplos: true, pasoAPaso: true, conImagenes: false, minutosSemana: 15 }

const sinPermiso = () => new ConfirmarYLanzar(new ApiError('sin_permiso'))
const noEncontrado = () => new ApiError('no_encontrado')
const invalido = (motivo: string) => new ApiError('datos_invalidos', { motivo })

// ---------- Filas y DTO ----------

const COLS_TAREA = `t.id, t.estrategia_id, t.titulo, t.momento, t.proposito, t.duracion_min, t.materiales, t.pasos, t.dias_por_semana,
  t.dias_semana, t.terminos_glosario, t.icono, t.aprobada_por, t.aprobada_en, t.activa`

interface FilaTarea {
  id: string
  estrategia_id: string
  titulo: string
  momento: string
  proposito: string
  duracion_min: number
  materiales: string[]
  pasos: string[]
  dias_por_semana: number
  dias_semana: number[]
  terminos_glosario: string[]
  icono: string
  aprobada_por: string
  aprobada_en: Date
  activa: boolean
}

const tareaDto = (t: FilaTarea, ninoId: string) => ({
  id: t.id,
  ninoId,
  estrategiaId: t.estrategia_id,
  titulo: t.titulo,
  momento: t.momento,
  proposito: t.proposito,
  duracionMin: t.duracion_min,
  materiales: t.materiales,
  pasos: t.pasos,
  diasPorSemana: t.dias_por_semana,
  diasSemana: t.dias_semana,
  terminosGlosario: t.terminos_glosario,
  icono: t.icono,
  aprobadaPor: t.aprobada_por,
  aprobadaEn: ts(t.aprobada_en)!,
  activa: t.activa,
})
export type TareaDto = ReturnType<typeof tareaDto>

const COLS_REGISTRO = `rh.id, rh.tarea_id, rh.autor_id, to_char(rh.fecha, 'YYYY-MM-DD') AS fecha, rh.resultado, rh.observacion,
  rh.creado_en, rh.visto_por_terapeuta`

interface FilaRegistro {
  id: string
  tarea_id: string
  autor_id: string
  fecha: string
  resultado: Resultado
  observacion: string | null
  creado_en: Date
  visto_por_terapeuta: boolean
}

const registroDto = (r: FilaRegistro, ninoId: string) =>
  compacto({
    id: r.id,
    tareaId: r.tarea_id,
    ninoId,
    autorId: r.autor_id,
    fecha: r.fecha,
    resultado: r.resultado,
    observacion: r.observacion,
    creadoEn: ts(r.creado_en)!,
    vistoPorTerapeuta: r.visto_por_terapeuta,
  })

interface FilaTermino {
  id: string
  termino: string
  corta: string
  explicacion: string
  ejemplo: string | null
}
const terminoDto = (t: FilaTermino) => compacto({ id: t.id, termino: t.termino, corta: t.corta, explicacion: t.explicacion, ejemplo: t.ejemplo })

const COLS_CAPSULA = 'k.id, k.titulo, k.duracion_min, k.disciplina, k.parrafos, k.icono, k.revisada_por, k.recomendada'
interface FilaCapsula {
  id: string
  titulo: string
  duracion_min: number
  disciplina: string
  parrafos: string[]
  icono: string
  revisada_por: string
  recomendada: boolean
}
const capsulaDto = (k: FilaCapsula) => ({
  id: k.id,
  titulo: k.titulo,
  duracionMin: k.duracion_min,
  disciplina: k.disciplina,
  parrafos: k.parrafos,
  icono: k.icono,
  revisadaPor: k.revisada_por,
  recomendada: k.recomendada,
})

/** El informe tal como lo ve la familia: sin los datos de trabajo del equipo (propuesta de origen, ediciones). */
function informeFamilia(f: FilaTraduccion) {
  const { editadaPorTerapeuta: _e, propuestaId: _p, tareaPropuesta: _t, ...informe } = traduccionDto(f)
  return informe
}

/** Ids del glosario citados en un texto como [[texto|id]]. */
const idsEnTexto = (texto: string) => [...texto.matchAll(/\[\[[^|\]]+\|([^\]]+)\]\]/g)].map((m) => m[1]!)

/** Día de la semana (0 = domingo) de "AAAA-MM-DD". */
const diaSemana = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay()

function sumarDias(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

interface Contexto {
  nino: NinoDto
  planId: string
  parentesco: string | null
}

export function crearServicioFamilia(pool: Pool, acompanante: AgenteAcompanante, notificar?: NotificarAlerta) {
  const como = <T>(actor: Actor, fn: (c: Cliente) => Promise<T>) => comoUsuario(pool, actor.id, fn)

  /** Niño o niña de la persona cuidadora (en el MVP, uno por cuenta). Otro rol o sin vínculo: "sin permiso", auditado. */
  async function contexto(c: Cliente, actor: Actor, recurso: string): Promise<Contexto> {
    if (actor.rol !== 'cuidador') {
      await registrarDenegacion(c, actor.id, recurso, 'rol_sin_acceso', null)
      throw sinPermiso()
    }
    const r = await c.query<{ id: string; codigo: string; inicial: string; edad: number; equipo: string[]; curso: string | null; parentesco: string | null; plan_id: string }>(
      `SELECT n.id, n.codigo, n.inicial, n.edad, n.equipo::text[] AS equipo, n.curso, v.parentesco, p.id AS plan_id
       FROM vinculo v JOIN nino n ON n.id = v.nino_id JOIN plan_terapeutico p ON p.nino_id = n.id
       WHERE v.usuario_id = $1 AND v.vigente
       ORDER BY n.codigo LIMIT 1`,
      [actor.id],
    )
    const f = r.rows[0]
    if (!f) {
      await registrarDenegacion(c, actor.id, recurso, 'sin_vinculo', null)
      throw sinPermiso()
    }
    await exigirAccesoNino(c, actor, f.id, recurso)
    const nino: NinoDto = { id: f.id, codigo: f.codigo, inicial: f.inicial, edad: f.edad, equipo: f.equipo }
    if (f.curso) nino.curso = f.curso
    return { nino, planId: f.plan_id, parentesco: f.parentesco }
  }

  /** "T.O. Daniela M." */
  async function firma(c: Cliente, usuarioId: string | null): Promise<string> {
    if (!usuarioId) return 'el equipo'
    const u = await c.query<{ nombre: string; disciplina: string | null }>('SELECT nombre, disciplina FROM usuario WHERE id = $1', [usuarioId])
    const f = u.rows[0]
    if (!f) return 'el equipo'
    return f.disciplina ? `${DISCIPLINAS[f.disciplina]?.sigla ?? ''} ${f.nombre}`.trim() : f.nombre
  }

  async function terminos(c: Cliente, ids: string[]) {
    if (ids.length === 0) return []
    const r = await c.query<FilaTermino>(
      'SELECT id, termino, corta, explicacion, ejemplo FROM termino_glosario WHERE id = ANY($1) ORDER BY array_position($1, id)',
      [ids],
    )
    return r.rows.map(terminoDto)
  }

  async function proximaSesion(c: Cliente, planId: string, ninoId: string) {
    const r = await c.query<{ id: string; terapeuta_id: string; disciplina: string; inicio: Date; terapeuta: string }>(
      `SELECT s.id, s.terapeuta_id, s.disciplina, s.inicio, u.nombre AS terapeuta
       FROM sesion s JOIN usuario u ON u.id = s.terapeuta_id
       WHERE s.plan_id = $1 AND s.inicio >= now() ORDER BY s.inicio LIMIT 1`,
      [planId],
    )
    const s = r.rows[0]
    if (!s) return null
    return {
      id: s.id,
      ninoId,
      terapeutaId: s.terapeuta_id,
      disciplina: s.disciplina,
      inicio: ts(s.inicio)!,
      terapeuta: s.terapeuta,
      disciplinaNombre: DISCIPLINAS[s.disciplina]?.nombre ?? s.disciplina,
    }
  }

  async function tareasDelPlan(c: Cliente, planId: string): Promise<FilaTarea[]> {
    const r = await c.query<FilaTarea>(
      `SELECT ${COLS_TAREA} FROM tarea_hogar t JOIN estrategia e ON e.id = t.estrategia_id
       WHERE e.plan_id = $1 ORDER BY t.aprobada_en DESC`,
      [planId],
    )
    return r.rows
  }

  /** Lo registrado en casa entre `desde` y `hasta` (días incluidos), lo más reciente primero. */
  async function registrosEntre(c: Cliente, planId: string, desde: string, hasta: string): Promise<FilaRegistro[]> {
    const r = await c.query<FilaRegistro>(
      `SELECT ${COLS_REGISTRO} FROM registro_hogar rh
       JOIN tarea_hogar t ON t.id = rh.tarea_id JOIN estrategia e ON e.id = t.estrategia_id
       WHERE e.plan_id = $1 AND rh.fecha BETWEEN $2 AND $3
       ORDER BY rh.fecha DESC, rh.creado_en DESC`,
      [planId, desde, hasta],
    )
    return r.rows
  }

  /** Tareas que tocan hoy y aún no se registran, sin pasar de los días por semana que pidió la terapeuta. */
  function deHoy(tareas: FilaTarea[], semana: FilaRegistro[], hoy: string): FilaTarea[] {
    const dia = diaSemana(hoy)
    return tareas.filter((t) => {
      if (!t.activa || !t.dias_semana.includes(dia)) return false
      const propios = semana.filter((r) => r.tarea_id === t.id)
      return !propios.some((r) => r.fecha === hoy) && propios.length < t.dias_por_semana
    })
  }

  /** Tarea del plan propio. De otra familia o inexistente: el mismo "sin permiso", auditado. */
  async function tareaPropia(c: Cliente, actor: Actor, ctx: Contexto, id: string): Promise<FilaTarea> {
    const r = await c.query<FilaTarea>(
      `SELECT ${COLS_TAREA} FROM tarea_hogar t JOIN estrategia e ON e.id = t.estrategia_id WHERE t.id = $1 AND e.plan_id = $2`,
      [id, ctx.planId],
    )
    if (!r.rows[0]) {
      await registrarDenegacion(c, actor.id, `tarea_hogar:${id}`, 'tarea_ajena_o_inexistente', ctx.nino.id)
      throw sinPermiso()
    }
    return r.rows[0]
  }

  async function informesAprobados(c: Cliente, planId: string): Promise<FilaTraduccion[]> {
    const r = await c.query<FilaTraduccion>(
      `SELECT ${COLS_TRADUCCION}, p.nino_id FROM traduccion t JOIN plan_terapeutico p ON p.id = t.plan_id
       WHERE t.plan_id = $1 AND t.estado = 'aprobada' ORDER BY t.aprobada_en DESC`,
      [planId],
    )
    return r.rows
  }

  async function recomendada(c: Cliente) {
    const r = await c.query<FilaCapsula>(`SELECT ${COLS_CAPSULA} FROM capsula k WHERE k.recomendada LIMIT 1`)
    return r.rows[0] ? capsulaDto(r.rows[0]) : null
  }

  async function guardados(c: Cliente, usuarioId: string): Promise<string[]> {
    const r = await c.query<{ termino_id: string }>('SELECT termino_id FROM glosario_guardado WHERE usuario_id = $1 ORDER BY guardado_en', [usuarioId])
    return r.rows.map((x) => x.termino_id)
  }

  async function capsulaExistente(c: Cliente, id: string): Promise<FilaCapsula> {
    const r = await c.query<FilaCapsula>(`SELECT ${COLS_CAPSULA} FROM capsula k WHERE k.id = $1`, [id])
    if (!r.rows[0]) throw noEncontrado()
    return r.rows[0]
  }

  /** ¿Respondió la encuesta de este niño o niña en los últimos 30 días? */
  async function encuestaReciente(c: Cliente, autorId: string, ninoId: string): Promise<boolean> {
    const r = await c.query(
      `SELECT 1 FROM encuesta_familia WHERE autor_id = $1 AND nino_id = $2 AND respondida_en > now() - make_interval(days => $3) LIMIT 1`,
      [autorId, ninoId, DIAS_ENCUESTA],
    )
    return r.rowCount === 1
  }

  return {
    // ---------- Inicio (B01–B03) ----------

    inicio: (actor: Actor) =>
      como(actor, async (c) => {
        const ctx = await contexto(c, actor, 'familia.inicio')
        const hoy = hoyLocal()
        // Una conexión atiende una consulta a la vez: van en orden, no con Promise.all.
        const tareas = await tareasDelPlan(c, ctx.planId)
        const semana = await registrosEntre(c, ctx.planId, sumarDias(hoy, -DIAS_ATRAS), hoy)
        const informes = await informesAprobados(c, ctx.planId)
        const objetivo = await c.query<{ id: string; titulo: string; meta_dias: number; dias_logrados: number; gas: number | null; revision: string | null }>(
          `SELECT id, titulo, meta_dias, dias_logrados, gas, to_char(revision, 'YYYY-MM-DD') AS revision
           FROM objetivo WHERE plan_id = $1 ORDER BY titulo LIMIT 1`,
          [ctx.planId],
        )
        const o = objetivo.rows[0]
        const informe = informes[0] ?? null
        const tareaHoy = deHoy(tareas, semana, hoy)[0] ?? null
        const vacio = tareas.length === 0 && !informe
        return {
          nino: ctx.nino,
          tareaHoy: tareaHoy ? tareaDto(tareaHoy, ctx.nino.id) : null,
          objetivo: o
            ? compacto({ id: o.id, ninoId: ctx.nino.id, titulo: o.titulo, metaDias: o.meta_dias, diasLogrados: o.dias_logrados, gas: o.gas, revision: o.revision })
            : null,
          informe: informe ? informeFamilia(informe) : null,
          terminosInforme: informe ? await terminos(c, informe.terminos_glosario) : [],
          capsula: await recomendada(c),
          proximaSesion: await proximaSesion(c, ctx.planId, ctx.nino.id),
          // Sin nada que hacer en casa todavía, no hay sobre qué preguntar.
          encuestaPendiente: !vacio && !(await encuestaReciente(c, actor.id, ctx.nino.id)),
          vacio,
        }
      }),

    // ---------- Tareas (B04–B09) ----------

    tareas: (actor: Actor) =>
      como(actor, async (c) => {
        const ctx = await contexto(c, actor, 'familia.tareas')
        const hoy = hoyLocal()
        const tareas = await tareasDelPlan(c, ctx.planId)
        const semana = await registrosEntre(c, ctx.planId, sumarDias(hoy, -DIAS_ATRAS), hoy)
        const limite = await c.query<{ limite_tareas_semana: number }>('SELECT limite_tareas_semana FROM plan_terapeutico WHERE id = $1', [ctx.planId])
        const porId = new Map(tareas.map((t) => [t.id, t]))
        const anteriores = tareas.filter((t) => !t.activa)
        const conteo = anteriores.length
          ? await c.query<{ tarea_id: string; n: number }>(
              'SELECT tarea_id, count(*)::int AS n FROM registro_hogar WHERE tarea_id = ANY($1) GROUP BY tarea_id',
              [anteriores.map((t) => t.id)],
            )
          : { rows: [] as { tarea_id: string; n: number }[] }
        return {
          nino: ctx.nino,
          limiteSemana: limite.rows[0]!.limite_tareas_semana,
          usadasSemana: semana.length,
          hoy: deHoy(tareas, semana, hoy).map((t) => tareaDto(t, ctx.nino.id)),
          estaSemana: semana
            .filter((r) => porId.has(r.tarea_id))
            .map((r) => ({ registro: registroDto(r, ctx.nino.id), tarea: tareaDto(porId.get(r.tarea_id)!, ctx.nino.id) })),
          anteriores: anteriores.map((t) => ({
            tarea: tareaDto(t, ctx.nino.id),
            registros: conteo.rows.find((x) => x.tarea_id === t.id)?.n ?? 0,
          })),
        }
      }),

    tarea: (actor: Actor, id: string) =>
      como(actor, async (c) => {
        const ctx = await contexto(c, actor, 'familia.tarea')
        const t = await tareaPropia(c, actor, ctx, id)
        const hoy = hoyLocal()
        const registro = await c.query<FilaRegistro>(`SELECT ${COLS_REGISTRO} FROM registro_hogar rh WHERE rh.tarea_id = $1 AND rh.fecha = $2`, [id, hoy])
        return {
          nino: ctx.nino,
          tarea: tareaDto(t, ctx.nino.id),
          aprobadaPor: await firma(c, t.aprobada_por),
          terminos: await terminos(c, t.terminos_glosario),
          registroHoy: registro.rows[0] ? registroDto(registro.rows[0], ctx.nino.id) : null,
          esDeHoy: t.activa && t.dias_semana.includes(diaSemana(hoy)),
        }
      }),

    /**
     * Resultado de la tarea en un día (hoy por omisión, o uno de los 6 anteriores). Volver a
     * registrar el mismo día corrige el resultado propio; el de otra persona de la familia no se pisa.
     */
    registrarTarea: (actor: Actor, id: string, datos: { resultado: Resultado; observacion?: string; fecha?: string }) =>
      como(actor, async (c) => {
        const ctx = await contexto(c, actor, 'familia.registrar_tarea')
        const t = await tareaPropia(c, actor, ctx, id)
        const hoy = hoyLocal()
        const fecha = datos.fecha ?? hoy
        if (fecha > hoy || fecha < sumarDias(hoy, -DIAS_ATRAS)) throw invalido('fecha_fuera_de_la_semana')
        if (!t.activa) throw invalido('tarea_terminada')
        const observacion = datos.observacion?.trim() || null
        const previo = await c.query<{ autor_id: string }>('SELECT autor_id FROM registro_hogar WHERE tarea_id = $1 AND fecha = $2', [id, fecha])
        if (previo.rows[0] && previo.rows[0].autor_id !== actor.id) throw new ApiError('ya_decidida', { motivo: 'registrado_por_otra_persona' })
        const r = await c.query<FilaRegistro>(
          `INSERT INTO registro_hogar AS rh (tarea_id, autor_id, fecha, resultado, observacion)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (tarea_id, fecha) DO UPDATE
             SET resultado = EXCLUDED.resultado, observacion = EXCLUDED.observacion, creado_en = now(), visto_por_terapeuta = false
             WHERE rh.autor_id = EXCLUDED.autor_id
           RETURNING ${COLS_REGISTRO}`,
          [id, actor.id, fecha, datos.resultado, observacion],
        )
        if (!r.rows[0]) throw new ApiError('ya_decidida', { motivo: 'registrado_por_otra_persona' })
        const dias = await c.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM registro_hogar WHERE tarea_id = $1 AND fecha BETWEEN $2 AND $3',
          [id, sumarDias(fecha, -DIAS_ATRAS), fecha],
        )
        const terapeuta = await c.query<{ nombre_corto: string }>('SELECT nombre_corto FROM usuario WHERE id = $1', [t.aprobada_por])
        // En la auditoría va el resultado, nunca lo que escribió la familia.
        await auditar(c, { actorId: actor.id, accion: 'familia.registro_tarea', ninoId: ctx.nino.id, recurso: `tarea_hogar:${id}`, detalle: { resultado: datos.resultado, fecha } })
        return {
          registro: registroDto(r.rows[0], ctx.nino.id),
          diasRegistrados: dias.rows[0]!.n,
          diasPorSemana: t.dias_por_semana,
          terapeuta: (terapeuta.rows[0]?.nombre_corto ?? 'el equipo').split(' ')[0]!,
          proximaSesion: (await proximaSesion(c, ctx.planId, ctx.nino.id))?.inicio ?? null,
        }
      }),

    /**
     * Agente Acompañante (HU05): responde una duda práctica sobre una tarea activa. La pregunta y la
     * respuesta no se guardan; en la auditoría solo queda cómo terminó (derivar y origen). Si la duda
     * es de riesgo o clínica, la responde una regla fija sin consultar al agente; si el agente no
     * responde, se ofrece enviarla a la terapeuta.
     */
    preguntarAcompanante: async (actor: Actor, id: string, pregunta: string): Promise<RespuestaAcompanante> => {
      const texto = pregunta.trim()
      if (texto.length < MIN_PREGUNTA || texto.length > MAX_PREGUNTA) throw invalido('pregunta')
      const { entrada, ninoId } = await como(actor, async (c) => {
        const ctx = await contexto(c, actor, 'familia.acompanante')
        const t = await tareaPropia(c, actor, ctx, id)
        if (!t.activa) throw invalido('tarea_terminada')
        const hoy = hoyLocal()
        const res = await c.query<{ fecha: string; resultado: Resultado }>(
          `SELECT to_char(fecha, 'YYYY-MM-DD') AS fecha, resultado FROM registro_hogar
           WHERE tarea_id = $1 AND fecha BETWEEN $2 AND $3 ORDER BY fecha DESC LIMIT 14`,
          [id, sumarDias(hoy, -13), hoy],
        )
        const p = await c.query<{ nivel: PerfilLectura['nivel']; con_ejemplos: boolean; paso_a_paso: boolean }>(
          'SELECT nivel, con_ejemplos, paso_a_paso FROM perfil_lectura WHERE usuario_id = $1',
          [actor.id],
        )
        const perfil = p.rows[0]
          ? { nivel: p.rows[0].nivel, conEjemplos: p.rows[0].con_ejemplos, pasoAPaso: p.rows[0].paso_a_paso }
          : { nivel: PERFIL_INICIAL.nivel, conEjemplos: PERFIL_INICIAL.conEjemplos, pasoAPaso: PERFIL_INICIAL.pasoAPaso }
        const entrada: EntradaAcompanante = {
          nino: { inicial: ctx.nino.inicial, edad: ctx.nino.edad },
          tarea: { titulo: t.titulo, momento: t.momento, proposito: t.proposito, duracionMin: t.duracion_min, materiales: t.materiales, pasos: t.pasos },
          resultados: res.rows,
          perfil,
          pregunta: texto,
        }
        return { entrada, ninoId: ctx.nino.id }
      })

      // Fuera de la transacción: el agente puede tardar unos segundos.
      const tipo = riesgo(texto)
      let origen: 'regla' | 'agente' | 'sin_agente' = 'regla'
      let r: RespuestaAcompanante
      if (tipo) r = respuestaFija(entrada.nino.inicial, tipo)
      else {
        try {
          r = await acompanante.responder(entrada)
          origen = 'agente'
        } catch {
          r = SIN_AGENTE
          origen = 'sin_agente'
        }
      }
      await como(actor, (c) =>
        auditar(c, { actorId: actor.id, accion: 'familia.acompanante', ninoId, recurso: `tarea_hogar:${id}`, detalle: { derivar: r.derivar, origen } }),
      )
      return r
    },

    // ---------- Informes en lenguaje claro (B10–B12) ----------

    informe: (actor: Actor, id: string) =>
      como(actor, async (c) => {
        const ctx = await contexto(c, actor, 'familia.informe')
        const r = await c.query<FilaTraduccion>(
          `SELECT ${COLS_TRADUCCION}, p.nino_id FROM traduccion t JOIN plan_terapeutico p ON p.id = t.plan_id
           WHERE t.id = $1 AND t.plan_id = $2 AND t.estado = 'aprobada'`,
          [id, ctx.planId],
        )
        const inf = r.rows[0]
        if (!inf) {
          await registrarDenegacion(c, actor.id, `traduccion:${id}`, 'informe_ajeno_o_no_aprobado', ctx.nino.id)
          throw sinPermiso()
        }
        if (!inf.leida_por_familia) await c.query('SELECT nr_marcar_informe_leido($1)', [id])
        const ids = [...new Set([...inf.terminos_glosario, ...idsEnTexto(inf.texto_original)])]
        return {
          nino: ctx.nino,
          informe: informeFamilia(inf),
          aprobadaPor: await firma(c, inf.aprobada_por),
          disciplinaNombre: DISCIPLINAS[inf.disciplina]?.nombre ?? inf.disciplina,
          terminos: await terminos(c, ids),
          guardados: await guardados(c, actor.id),
        }
      }),

    // ---------- Glosario (B11, B15) ----------

    glosario: (actor: Actor) =>
      como(actor, async (c) => {
        const ctx = await contexto(c, actor, 'familia.glosario')
        return { nino: ctx.nino, guardados: await terminos(c, await guardados(c, actor.id)) }
      }),

    termino: (actor: Actor, id: string) =>
      como(actor, async (c) => {
        await contexto(c, actor, 'familia.glosario')
        const t = await terminos(c, [id])
        if (!t[0]) throw noEncontrado()
        return t[0]
      }),

    guardarTermino: (actor: Actor, id: string) =>
      como(actor, async (c) => {
        await contexto(c, actor, 'familia.glosario')
        if ((await terminos(c, [id])).length === 0) throw noEncontrado()
        await c.query('INSERT INTO glosario_guardado (usuario_id, termino_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [actor.id, id])
      }),

    // ---------- Aprender (B13–B14) ----------

    capsulas: (actor: Actor) =>
      como(actor, async (c) => {
        const ctx = await contexto(c, actor, 'familia.capsulas')
        const r = await c.query<FilaCapsula & { vista: boolean }>(
          `SELECT ${COLS_CAPSULA}, (l.usuario_id IS NOT NULL) AS vista
           FROM capsula k LEFT JOIN capsula_lectura l ON l.capsula_id = k.id AND l.usuario_id = $1
           WHERE NOT k.recomendada ORDER BY k.orden, k.titulo`,
          [actor.id],
        )
        return {
          nino: ctx.nino,
          recomendada: await recomendada(c),
          otras: r.rows.map((k) => ({ ...capsulaDto(k), vista: k.vista, disciplinaNombre: DISCIPLINAS[k.disciplina]?.nombre ?? k.disciplina })),
          terminosGuardados: (await guardados(c, actor.id)).length,
        }
      }),

    /** Abrir una cápsula la marca como vista. */
    capsula: (actor: Actor, id: string) =>
      como(actor, async (c) => {
        await contexto(c, actor, 'familia.capsulas')
        const k = await capsulaExistente(c, id)
        const l = await c.query<{ opinion: Opinion | null }>(
          `INSERT INTO capsula_lectura (usuario_id, capsula_id) VALUES ($1, $2)
           ON CONFLICT (usuario_id, capsula_id) DO UPDATE SET vista_en = capsula_lectura.vista_en
           RETURNING opinion`,
          [actor.id, id],
        )
        return { capsula: capsulaDto(k), revisadaPor: await firma(c, k.revisada_por), opinion: l.rows[0]?.opinion ?? null }
      }),

    opinarCapsula: (actor: Actor, id: string, opinion: Opinion) =>
      como(actor, async (c) => {
        await contexto(c, actor, 'familia.capsulas')
        await capsulaExistente(c, id)
        await c.query(
          `INSERT INTO capsula_lectura (usuario_id, capsula_id, opinion) VALUES ($1, $2, $3)
           ON CONFLICT (usuario_id, capsula_id) DO UPDATE SET opinion = EXCLUDED.opinion`,
          [actor.id, id, opinion],
        )
      }),

    // ---------- Ayuda (B16–B18) ----------

    /** "Necesito ayuda ahora": alerta urgente para la terapeuta (C17), una sola cada 10 minutos. */
    pedirAyudaUrgente: (actor: Actor) =>
      como(actor, async (c) => {
        const ctx = await contexto(c, actor, 'familia.ayuda_urgente')
        const yo = await c.query<{ nombre: string }>('SELECT nombre FROM usuario WHERE id = $1', [actor.id])
        const reciente = await c.query(
          `SELECT 1 FROM alerta WHERE plan_id = $1 AND origen = 'familia_urgencia' AND creada_en > now() - make_interval(mins => $2)`,
          [ctx.planId, VENTANA_URGENCIA_MIN],
        )
        if (!reciente.rowCount) {
          await c.query(
            `INSERT INTO alerta (plan_id, origen, titulo, detalle, urgente) VALUES ($1, 'familia_urgencia', $2, $3, true)`,
            [
              ctx.planId,
              `${yo.rows[0]?.nombre ?? 'La familia'} pidió ayuda urgente`,
              `La familia de ${ctx.nino.inicial} tocó "Necesito ayuda ahora". Contáctela lo antes posible.`,
            ],
          )
          notificar?.(ctx.planId)
          await auditar(c, { actorId: actor.id, accion: 'familia.ayuda_urgente', ninoId: ctx.nino.id, recurso: `plan:${ctx.planId}` })
        }
        const t = await c.query<{ nombre_corto: string }>(
          'SELECT nombre_corto FROM usuario WHERE id = nr_terapeuta_responsable($1)',
          [ctx.nino.id],
        )
        return { terapeuta: t.rows[0]?.nombre_corto ?? 'el equipo' }
      }),

    /** Duda para la terapeuta (B17): queda registrada y le llega como alerta no urgente. */
    enviarDuda: (actor: Actor, datos: { tema: TemaDuda; texto: string }) =>
      como(actor, async (c) => {
        const ctx = await contexto(c, actor, 'familia.duda')
        const texto = datos.texto.trim()
        if (!texto || texto.length > MAX_DUDA) throw invalido('texto')
        const yo = await c.query<{ nombre: string }>('SELECT nombre FROM usuario WHERE id = $1', [actor.id])
        await c.query('INSERT INTO duda (nino_id, autor_id, tema, texto) VALUES ($1, $2, $3, $4)', [ctx.nino.id, actor.id, datos.tema, texto])
        await c.query(
          `INSERT INTO alerta (plan_id, origen, titulo, detalle, urgente) VALUES ($1, 'familia_duda', $2, $3, false)`,
          [ctx.planId, `${yo.rows[0]?.nombre ?? 'La familia'} escribió una duda`, texto],
        )
        notificar?.(ctx.planId)
        await auditar(c, { actorId: actor.id, accion: 'familia.duda', ninoId: ctx.nino.id, detalle: { tema: datos.tema } })
      }),

    /**
     * Encuesta breve (1 a 5): cuánto entiende el proceso y cuánta carga le significa. Alimenta los
     * indicadores de comprensión y carga de administración, que solo ve cifras sumadas (nr_impacto).
     * Una vez cada 30 días: otra respuesta antes responde 409 ya_decidida.
     */
    responderEncuesta: (actor: Actor, datos: { comprension: number; carga: number }) =>
      como(actor, async (c) => {
        const ctx = await contexto(c, actor, 'familia.encuesta')
        for (const campo of ['comprension', 'carga'] as const) {
          const v = datos[campo]
          if (!Number.isInteger(v) || v < 1 || v > 5) throw invalido(campo)
        }
        // Dos envíos simultáneos (doble toque) no deben dejar dos respuestas.
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`encuesta:${actor.id}:${ctx.nino.id}`])
        if (await encuestaReciente(c, actor.id, ctx.nino.id)) throw new ApiError('ya_decidida')
        const r = await c.query<{ respondida_en: Date }>(
          'INSERT INTO encuesta_familia (nino_id, autor_id, comprension, carga) VALUES ($1, $2, $3, $4) RETURNING respondida_en',
          [ctx.nino.id, actor.id, datos.comprension, datos.carga],
        )
        // Las respuestas no van a la auditoría: solo que se respondió.
        await auditar(c, { actorId: actor.id, accion: 'familia.encuesta', ninoId: ctx.nino.id })
        return { respondidaEn: ts(r.rows[0]!.respondida_en)! }
      }),

    // ---------- Mi cuenta (B19–B23) ----------

    cuenta: (actor: Actor) =>
      como(actor, async (c) => {
        const ctx = await contexto(c, actor, 'familia.cuenta')
        const usuario: UsuarioDto = aDto((await usuarioPorId(c, actor.id))!)
        const p = await c.query<{ nivel: PerfilLectura['nivel']; con_ejemplos: boolean; paso_a_paso: boolean; con_imagenes: boolean; minutos_semana: PerfilLectura['minutosSemana'] }>(
          'SELECT nivel, con_ejemplos, paso_a_paso, con_imagenes, minutos_semana FROM perfil_lectura WHERE usuario_id = $1',
          [actor.id],
        )
        const f = p.rows[0]
        const permisos = await c.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM consentimiento
           WHERE nino_id = $1 AND actor <> 'terapeuta' AND otorgado_en IS NOT NULL AND revocado_en IS NULL`,
          [ctx.nino.id],
        )
        return compacto({
          usuario,
          nino: ctx.nino,
          parentesco: ctx.parentesco,
          perfil: f
            ? { nivel: f.nivel, conEjemplos: f.con_ejemplos, pasoAPaso: f.paso_a_paso, conImagenes: f.con_imagenes, minutosSemana: f.minutos_semana }
            : PERFIL_INICIAL,
          permisosActivos: permisos.rows[0]!.n,
        })
      }),

    guardarPerfilLectura: (actor: Actor, perfil: PerfilLectura) =>
      como(actor, async (c) => {
        await contexto(c, actor, 'familia.perfil_lectura')
        await c.query(
          `INSERT INTO perfil_lectura (usuario_id, nivel, con_ejemplos, paso_a_paso, con_imagenes, minutos_semana)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (usuario_id) DO UPDATE SET nivel = EXCLUDED.nivel, con_ejemplos = EXCLUDED.con_ejemplos,
             paso_a_paso = EXCLUDED.paso_a_paso, con_imagenes = EXCLUDED.con_imagenes, minutos_semana = EXCLUDED.minutos_semana,
             actualizado_en = now()`,
          [actor.id, perfil.nivel, perfil.conEjemplos, perfil.pasoAPaso, perfil.conImagenes, perfil.minutosSemana],
        )
        await auditar(c, { actorId: actor.id, accion: 'familia.perfil_lectura', detalle: { nivel: perfil.nivel } })
      }),
  }
}

export type ServicioFamilia = ReturnType<typeof crearServicioFamilia>
