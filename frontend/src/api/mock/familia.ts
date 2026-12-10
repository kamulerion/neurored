import { DISCIPLINAS } from '../disciplinas'
import { ApiError } from '../errors'
import type {
  Capsula,
  Consentimiento,
  Nino,
  Objetivo,
  OpinionCapsula,
  PerfilLectura,
  RegistroHogar,
  ResultadoTarea,
  TareaHogar,
  TemaDuda,
  TerminoGlosario,
  Traduccion,
  Usuario,
} from '../types'
import { ahoraISO, diaSemana, diasEntre, hoyISO } from '@/lib/fechas'
import { MAX_PREGUNTA_ACOMPANANTE, MIN_PREGUNTA_ACOMPANANTE, responderSimulado, type RespuestaAcompanante } from './acompanante'
import { exigirConexion, ninoDeFamilia, usuarioActual } from './sesion'
import { escribir, latencia, leer } from './store'

/**
 * Servicios de la persona cuidadora (B01–B23). Cada llamada revisa la sesión y
 * el vínculo con el niño o niña, como lo hará el backend.
 */

/** Máximo de tareas por semana que fija la terapeuta (RNF08). */
export const LIMITE_TAREAS_SEMANA = 3
export const MAX_OBSERVACION = 280
export const MAX_DUDA = 500
/** La encuesta breve se pide una vez cada 30 días. */
export const DIAS_ENCUESTA = 30

// ---------- utilidades internas ----------

function contexto() {
  const usuario = usuarioActual()
  if (usuario.rol !== 'cuidador') throw new ApiError('sin_permiso')
  const { nino, parentesco } = ninoDeFamilia(usuario.id)
  return { usuario, nino, parentesco }
}

function nombreUsuario(id: string): string {
  return leer().usuarios.find((u) => u.id === id)?.nombreCorto ?? 'el equipo'
}

/** "T.O. Daniela M." */
function firmaTerapeuta(id: string): string {
  const u = leer().usuarios.find((x) => x.id === id)
  if (!u) return 'el equipo'
  return u.disciplina ? `${DISCIPLINAS[u.disciplina].sigla} ${u.nombre}` : u.nombre
}

/** Registros de los últimos 7 días (la "semana" de la familia). */
function enSemana(fecha: string, hoy: string) {
  const d = diasEntre(fecha, hoy)
  return d >= 0 && d < 7
}

function terminos(ids: string[]): TerminoGlosario[] {
  const g = leer().glosario
  return ids.map((id) => g.find((t) => t.id === id)).filter((t): t is TerminoGlosario => !!t)
}

function idsEnTexto(texto: string): string[] {
  return [...texto.matchAll(/\[\[[^|\]]+\|([^\]]+)\]\]/g)].map((m) => m[1])
}

function tareaDeFamilia(id: string, ninoId: string): TareaHogar {
  const t = leer().tareas.find((x) => x.id === id)
  // Mismo error exista o no: no se revela si la tarea es de otra familia.
  if (!t || t.ninoId !== ninoId) throw new ApiError('sin_permiso')
  return t
}

function tareasDeHoy(ninoId: string, hoy: string): TareaHogar[] {
  const db = leer()
  return db.tareas.filter((t) => {
    if (t.ninoId !== ninoId || !t.activa || !t.diasSemana.includes(diaSemana(hoy))) return false
    const regs = db.registros.filter((r) => r.tareaId === t.id)
    if (regs.some((r) => r.fecha === hoy)) return false
    return regs.filter((r) => enSemana(r.fecha, hoy)).length < t.diasPorSemana
  })
}

function proximaSesion(ninoId: string) {
  const ahora = ahoraISO()
  const s = leer()
    .sesiones.filter((x) => x.ninoId === ninoId && x.inicio >= ahora)
    .sort((a, b) => a.inicio.localeCompare(b.inicio))[0]
  return s ? { ...s, terapeuta: nombreUsuario(s.terapeutaId), disciplinaNombre: DISCIPLINAS[s.disciplina].nombre } : null
}

function informesAprobados(ninoId: string): Traduccion[] {
  return leer()
    .informes.filter((i) => i.ninoId === ninoId && i.estado === 'aprobada')
    .sort((a, b) => (b.aprobadaEn ?? '').localeCompare(a.aprobadaEn ?? ''))
}

function encuestaReciente(autorId: string, ninoId: string): boolean {
  const hoy = hoyISO()
  return leer().encuestas.some((e) => e.autorId === autorId && e.ninoId === ninoId && diasEntre(e.respondidaEn.slice(0, 10), hoy) < DIAS_ENCUESTA)
}

// ---------- Inicio (B01–B03) ----------

export interface ResumenInicio {
  nino: Nino
  tareaHoy: TareaHogar | null
  objetivo: Objetivo | null
  informe: Traduccion | null
  /** Términos del glosario del informe, para las etiquetas "¿Qué es regulación?". */
  terminosInforme: TerminoGlosario[]
  capsula: Capsula | null
  proximaSesion: ReturnType<typeof proximaSesion>
  /** No respondió la encuesta breve en los últimos 30 días (y ya hay algo que hacer en casa). */
  encuestaPendiente: boolean
  /** Sin tareas ni informes aprobados todavía (B02). */
  vacio: boolean
}

export async function inicio(): Promise<ResumenInicio> {
  const { usuario, nino } = contexto()
  const db = leer()
  const hoy = hoyISO()
  const informe = informesAprobados(nino.id)[0] ?? null
  const hayTareas = db.tareas.some((t) => t.ninoId === nino.id)
  const vacio = !hayTareas && !informe
  return latencia({
    nino,
    tareaHoy: tareasDeHoy(nino.id, hoy)[0] ?? null,
    objetivo: db.objetivos.find((o) => o.ninoId === nino.id) ?? null,
    informe,
    terminosInforme: informe ? terminos(informe.terminosGlosario) : [],
    capsula: db.capsulas.find((c) => c.recomendada) ?? null,
    proximaSesion: proximaSesion(nino.id),
    encuestaPendiente: !vacio && !encuestaReciente(usuario.id, nino.id),
    vacio,
  })
}

// ---------- Tareas (B04–B09) ----------

export interface ListaTareas {
  nino: Nino
  limiteSemana: number
  usadasSemana: number
  hoy: TareaHogar[]
  estaSemana: { registro: RegistroHogar; tarea: TareaHogar }[]
  anteriores: { tarea: TareaHogar; registros: number }[]
}

export async function tareas(): Promise<ListaTareas> {
  const { nino } = contexto()
  const db = leer()
  const hoy = hoyISO()
  const propias = db.tareas.filter((t) => t.ninoId === nino.id)
  const regsSemana = db.registros
    .filter((r) => r.ninoId === nino.id && enSemana(r.fecha, hoy))
    .sort((a, b) => b.fecha.localeCompare(a.fecha))
  return latencia({
    nino,
    limiteSemana: db.limitesSemana[nino.id] ?? LIMITE_TAREAS_SEMANA,
    usadasSemana: regsSemana.length,
    hoy: tareasDeHoy(nino.id, hoy),
    estaSemana: regsSemana.map((registro) => ({ registro, tarea: propias.find((t) => t.id === registro.tareaId)! })),
    anteriores: propias
      .filter((t) => !t.activa)
      .map((tarea) => ({ tarea, registros: db.registros.filter((r) => r.tareaId === tarea.id).length })),
  })
}

export interface DetalleTarea {
  nino: Nino
  tarea: TareaHogar
  aprobadaPor: string
  terminos: TerminoGlosario[]
  registroHoy: RegistroHogar | null
  esDeHoy: boolean
}

export async function tarea(id: string): Promise<DetalleTarea> {
  const { nino } = contexto()
  const t = tareaDeFamilia(id, nino.id)
  const hoy = hoyISO()
  return latencia({
    nino,
    tarea: t,
    aprobadaPor: firmaTerapeuta(t.aprobadaPor),
    terminos: terminos(t.terminosGlosario),
    registroHoy: leer().registros.find((r) => r.tareaId === id && r.fecha === hoy) ?? null,
    esDeHoy: t.activa && t.diasSemana.includes(diaSemana(hoy)),
  })
}

export interface RegistroGuardado {
  registro: RegistroHogar
  diasRegistrados: number
  diasPorSemana: number
  terapeuta: string
  proximaSesion: string | null
}

export async function registrarTarea(
  id: string,
  datos: { resultado: ResultadoTarea; observacion?: string; fecha?: string },
): Promise<RegistroGuardado> {
  const { usuario, nino } = contexto()
  const t = tareaDeFamilia(id, nino.id)
  exigirConexion()
  const observacion = datos.observacion?.trim() || undefined
  if (observacion && observacion.length > MAX_OBSERVACION) throw new ApiError('desconocido', 'Observación demasiado larga')
  const fecha = datos.fecha ?? hoyISO()

  let registro!: RegistroHogar
  escribir((db) => {
    const previo = db.registros.find((r) => r.tareaId === id && r.fecha === fecha)
    registro = {
      id: previo?.id ?? `r-${Date.now()}`,
      tareaId: id,
      ninoId: nino.id,
      autorId: usuario.id,
      fecha,
      resultado: datos.resultado,
      observacion,
      creadoEn: ahoraISO(),
      vistoPorTerapeuta: false,
    }
    db.registros = previo ? db.registros.map((r) => (r.id === previo.id ? registro : r)) : [...db.registros, registro]
  })

  const db = leer()
  return latencia({
    registro,
    diasRegistrados: db.registros.filter((r) => r.tareaId === id && enSemana(r.fecha, fecha)).length,
    diasPorSemana: t.diasPorSemana,
    terapeuta: nombreUsuario(t.aprobadaPor).split(' ')[0],
    proximaSesion: proximaSesion(nino.id)?.inicio ?? null,
  })
}

/**
 * Agente Acompañante (HU05): duda práctica sobre una tarea activa. No se guarda la conversación.
 * En la demo responde la versión simulada (las mismas reglas que el backend).
 */
export async function preguntarAcompanante(id: string, pregunta: string): Promise<RespuestaAcompanante> {
  const { nino } = contexto()
  const t = tareaDeFamilia(id, nino.id)
  exigirConexion()
  const texto = pregunta.trim()
  if (texto.length < MIN_PREGUNTA_ACOMPANANTE || texto.length > MAX_PREGUNTA_ACOMPANANTE) throw new ApiError('desconocido', 'Pregunta inválida')
  if (!t.activa) throw new ApiError('desconocido', 'Tarea terminada')
  return latencia(responderSimulado(nino.inicial, t, texto), 900)
}

// ---------- Informes en lenguaje claro (B10–B12) ----------

export interface DetalleInforme {
  nino: Nino
  informe: Traduccion
  aprobadaPor: string
  disciplinaNombre: string
  /** Términos del informe claro y del texto original. */
  terminos: TerminoGlosario[]
  guardados: string[]
}

export async function informe(id: string): Promise<DetalleInforme> {
  const { usuario, nino } = contexto()
  const inf = leer().informes.find((i) => i.id === id)
  if (!inf || inf.ninoId !== nino.id || inf.estado !== 'aprobada') throw new ApiError('sin_permiso')
  if (!inf.leidaPorFamilia) {
    escribir((db) => {
      const x = db.informes.find((i) => i.id === id)
      if (x) x.leidaPorFamilia = true
    })
  }
  const ids = [...new Set([...inf.terminosGlosario, ...idsEnTexto(inf.textoOriginal)])]
  return latencia({
    nino,
    informe: inf,
    aprobadaPor: firmaTerapeuta(inf.aprobadaPor ?? ''),
    disciplinaNombre: DISCIPLINAS[inf.disciplina].nombre,
    terminos: terminos(ids),
    guardados: leer().glosarioGuardado[usuario.id] ?? [],
  })
}

// ---------- Glosario (B11, B15) ----------

export async function glosario(): Promise<{ nino: Nino; guardados: TerminoGlosario[] }> {
  const { usuario, nino } = contexto()
  return latencia({ nino, guardados: terminos(leer().glosarioGuardado[usuario.id] ?? []) })
}

export async function termino(id: string): Promise<TerminoGlosario> {
  contexto()
  const t = leer().glosario.find((x) => x.id === id)
  if (!t) throw new ApiError('no_encontrado')
  return latencia(t)
}

export async function guardarTermino(id: string): Promise<void> {
  const { usuario } = contexto()
  if (!leer().glosario.some((t) => t.id === id)) throw new ApiError('no_encontrado')
  escribir((db) => {
    const lista = db.glosarioGuardado[usuario.id] ?? []
    if (!lista.includes(id)) db.glosarioGuardado[usuario.id] = [...lista, id]
  })
  await latencia(null, 200)
}

// ---------- Aprender (B13–B14) ----------

export interface ListaCapsulas {
  nino: Nino
  recomendada: Capsula | null
  otras: (Capsula & { vista: boolean; disciplinaNombre: string })[]
  terminosGuardados: number
}

export async function capsulas(): Promise<ListaCapsulas> {
  const { usuario, nino } = contexto()
  const db = leer()
  const vistas = db.capsulasVistas[usuario.id] ?? []
  return latencia({
    nino,
    recomendada: db.capsulas.find((c) => c.recomendada) ?? null,
    otras: db.capsulas
      .filter((c) => !c.recomendada)
      .map((c) => ({ ...c, vista: vistas.includes(c.id), disciplinaNombre: DISCIPLINAS[c.disciplina].nombre })),
    terminosGuardados: (db.glosarioGuardado[usuario.id] ?? []).length,
  })
}

export async function capsula(id: string): Promise<{ capsula: Capsula; revisadaPor: string; opinion: OpinionCapsula | null }> {
  const { usuario } = contexto()
  const c = leer().capsulas.find((x) => x.id === id)
  if (!c) throw new ApiError('no_encontrado')
  escribir((db) => {
    const vistas = db.capsulasVistas[usuario.id] ?? []
    if (!vistas.includes(id)) db.capsulasVistas[usuario.id] = [...vistas, id]
  })
  return latencia({
    capsula: c,
    revisadaPor: firmaTerapeuta(c.revisadaPor),
    opinion: leer().opinionesCapsula[usuario.id]?.[id] ?? null,
  })
}

export async function opinarCapsula(id: string, opinion: OpinionCapsula): Promise<void> {
  const { usuario } = contexto()
  exigirConexion()
  escribir((db) => {
    db.opinionesCapsula[usuario.id] = { ...db.opinionesCapsula[usuario.id], [id]: opinion }
  })
  await latencia(null, 200)
}

// ---------- Ayuda (B16–B18) ----------

/** "Necesito ayuda ahora": avisa de inmediato a la terapeuta (alerta urgente, C17). */
export async function pedirAyudaUrgente(): Promise<{ terapeuta: string }> {
  const { usuario, nino } = contexto()
  const terapeutaId = leer().vinculos.find(
    (v) => v.ninoId === nino.id && v.vigente && leer().usuarios.find((u) => u.id === v.usuarioId)?.rol === 'terapeuta',
  )?.usuarioId
  escribir((db) => {
    // Un solo aviso cada 10 minutos para no duplicar alertas si se vuelve a abrir la pantalla.
    const reciente = db.alertas.find(
      (a) => a.ninoId === nino.id && a.origen === 'familia_urgencia' && Date.now() - new Date(a.creadaEn).getTime() < 10 * 60_000,
    )
    if (reciente) return
    db.alertas.push({
      id: `a-${Date.now()}`,
      ninoId: nino.id,
      origen: 'familia_urgencia',
      titulo: `${usuario.nombre} pidió ayuda urgente`,
      detalle: `La familia de ${nino.inicial} tocó "Necesito ayuda ahora". Contáctela lo antes posible.`,
      urgente: true,
      creadaEn: ahoraISO(),
      revisada: false,
    })
  })
  return latencia({ terapeuta: terapeutaId ? nombreUsuario(terapeutaId) : 'el equipo' })
}

export async function enviarDuda(datos: { tema: TemaDuda; texto: string }): Promise<void> {
  const { usuario, nino } = contexto()
  exigirConexion()
  const texto = datos.texto.trim()
  if (!texto || texto.length > MAX_DUDA) throw new ApiError('desconocido', 'Texto inválido')
  escribir((db) => {
    db.dudas.push({
      id: `d-${Date.now()}`,
      ninoId: nino.id,
      autorId: usuario.id,
      tema: datos.tema,
      texto,
      creadaEn: ahoraISO(),
      respondida: false,
    })
    // La duda le llega a la terapeuta como alerta (C17), sin ser urgente.
    db.alertas.push({
      id: `a-d-${Date.now()}`,
      ninoId: nino.id,
      origen: 'familia_duda',
      titulo: `${usuario.nombre} escribió una duda`,
      detalle: texto,
      urgente: false,
      creadaEn: ahoraISO(),
      revisada: false,
    })
  })
  await latencia(null, 500)
}

/** Encuesta breve: comprensión del proceso y carga del cuidado, de 1 a 5. Una vez cada 30 días. */
export async function responderEncuesta(datos: { comprension: number; carga: number }): Promise<{ respondidaEn: string }> {
  const { usuario, nino } = contexto()
  exigirConexion()
  for (const v of [datos.comprension, datos.carga]) {
    if (!Number.isInteger(v) || v < 1 || v > 5) throw new ApiError('desconocido', 'datos_invalidos', { codigo: 'datos_invalidos' })
  }
  if (encuestaReciente(usuario.id, nino.id)) throw new ApiError('desconocido', 'ya_decidida', { codigo: 'ya_decidida' })
  const respondidaEn = ahoraISO()
  escribir((db) => {
    db.encuestas.push({ autorId: usuario.id, ninoId: nino.id, comprension: datos.comprension, carga: datos.carga, respondidaEn })
  })
  return latencia({ respondidaEn })
}

// ---------- Mi cuenta (B19–B23) ----------

export interface ResumenCuenta {
  usuario: Usuario
  nino: Nino
  parentesco?: string
  perfil: PerfilLectura
  permisosActivos: number
}

export async function cuenta(): Promise<ResumenCuenta> {
  const { usuario, nino, parentesco } = contexto()
  const db = leer()
  return latencia({
    usuario,
    nino,
    parentesco,
    perfil: db.perfilesLectura[usuario.id],
    permisosActivos: db.consentimientos.filter(
      (c) => c.ninoId === nino.id && c.actor !== 'terapeuta' && c.otorgadoEn && !c.revocadoEn,
    ).length,
  })
}

export async function guardarPerfilLectura(perfil: PerfilLectura): Promise<void> {
  const { usuario } = contexto()
  exigirConexion()
  escribir((db) => {
    db.perfilesLectura[usuario.id] = perfil
  })
  await latencia(null, 400)
}

export interface Permiso {
  id: string
  /** "Escuela", "Salud". */
  ambito: string
  /** "Prof. Rodrigo A. · PIE" o "Psiquiatra (sin asignar)". */
  persona: string
  alcance: string
  vigente: boolean
  vigenteHasta?: string
  otorgadoEn: string | null
  revocadoEn: string | null
}

const AMBITO: Record<Consentimiento['actor'], string> = { terapeuta: 'Terapia', escuela: 'Escuela', salud: 'Salud' }

function aPermiso(c: Consentimiento): Permiso {
  const u = c.usuarioId ? leer().usuarios.find((x) => x.id === c.usuarioId) : undefined
  const persona = u ? [u.nombreCorto, u.cargo].filter(Boolean).join(' · ') : `${c.especialidad ?? 'Profesional'} (sin asignar)`
  return {
    id: c.id,
    ambito: AMBITO[c.actor],
    persona,
    alcance: c.alcance,
    vigente: !!c.otorgadoEn && !c.revocadoEn,
    vigenteHasta: c.vigenteHasta,
    otorgadoEn: c.otorgadoEn,
    revocadoEn: c.revocadoEn,
  }
}

/** Permisos que la familia administra (escuela y salud). El de la terapeuta tratante no se revoca desde aquí. */
export async function permisos(): Promise<{ nino: Nino; permisos: Permiso[] }> {
  const { nino } = contexto()
  return latencia({
    nino,
    permisos: leer()
      .consentimientos.filter((c) => c.ninoId === nino.id && c.actor !== 'terapeuta')
      .map(aPermiso),
  })
}

function cambiarPermiso(id: string, revocar: boolean): Permiso {
  const { usuario, nino } = contexto()
  const c = leer().consentimientos.find((x) => x.id === id)
  if (!c || c.ninoId !== nino.id || c.actor === 'terapeuta') throw new ApiError('sin_permiso')
  exigirConexion()
  const ahora = ahoraISO()
  escribir((db) => {
    const x = db.consentimientos.find((k) => k.id === id)!
    if (revocar) x.revocadoEn = ahora
    else {
      x.otorgadoEn = ahora
      x.revocadoEn = null
    }
    // La terapeuta queda informada del cambio (B23).
    const p = aPermiso(x)
    db.alertas.push({
      id: `a-${Date.now()}`,
      ninoId: nino.id,
      origen: 'familia_permiso',
      titulo: revocar ? 'La familia revocó un permiso' : 'La familia autorizó un permiso',
      detalle: `${usuario.nombre} ${revocar ? 'revocó' : 'autorizó'} el acceso de ${p.persona} a la información de ${nino.inicial}.`,
      urgente: false,
      creadaEn: ahoraISO(),
      revisada: false,
    })
  })
  return aPermiso(leer().consentimientos.find((k) => k.id === id)!)
}

export async function revocarPermiso(id: string): Promise<Permiso> {
  return latencia(cambiarPermiso(id, true), 500)
}

export async function autorizarPermiso(id: string): Promise<Permiso> {
  return latencia(cambiarPermiso(id, false), 500)
}
