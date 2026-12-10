import { DISCIPLINAS } from '../disciplinas'
import { ApiError } from '../errors'
import type { ActorConsentimiento, Consentimiento, Disciplina, Nino, Rol, Usuario } from '../types'
import { aFecha, hoyISO } from '@/lib/fechas'
import { exigirRol } from './comun'
import { META_TAREAS_PCT, MINIMO_GRUPO, impactoFicticio, type Kpis, type PeriodoImpacto } from './fixturesAdmin'
import { exigirConexion } from './sesion'
import { escribir, latencia, leer } from './store'

/**
 * Servicios de administración de la fundación (F01–F07). Solo datos agregados del
 * impacto y la gestión de las cuentas del equipo: administración no ve datos
 * clínicos ni registros individuales de los niños o niñas.
 */

export type { Kpis, PeriodoImpacto }
export { META_TAREAS_PCT, MINIMO_GRUPO }

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

export interface FilaDisciplina {
  id: Disciplina | 'otras'
  nombre: string
  familias: number
  /** Objetivos con avance (GAS). Los grupos sumados no lo muestran. */
  avancePct: number | null
}

export interface Impacto {
  /** Último mes cerrado: "noviembre 2026". */
  mes: string
  kpis: Kpis
  /** Por mes; `null` si ese mes no había tareas esperadas (no es un 0 %). */
  serie: { etiqueta: string; pct: number | null }[]
  meta: number
  disciplinas: FilaDisciplina[]
}

export type ImpactoGrupo =
  | { tipo: 'disciplina'; nombre: string; mes: string; kpis: Kpis }
  | { tipo: 'otras'; nombre: string; mes: string; kpis: Kpis; incluye: { id: Disciplina; nombre: string }[] }
  /** Menos de 5 casos: no se muestran sus cifras (F02). */
  | { tipo: 'agrupada'; nombre: string; mes: string }

export interface FilaEquipo {
  id: string
  nombre: string
  iniciales: string
  email: string
  disciplina?: Disciplina
  ninos: number
  dosPasos: 'activa' | 'pendiente'
  activo: boolean
}

export interface DetalleCuenta extends FilaEquipo {
  ultimoIngreso?: string
}

/** F08 — Cualquier cuenta de la fundación: equipo, familias y administración. */
export interface FilaPersona {
  id: string
  rol: Rol
  nombre: string
  nombreCorto: string
  iniciales: string
  email: string
  telefono?: string
  disciplina?: Disciplina
  cargo?: string
  institucion?: string
  requiere2Pasos: boolean
  dosPasos: 'activa' | 'pendiente'
  activo: boolean
  ultimoIngreso?: string
  /** Niños y niñas con un vínculo vigente (solo la cifra). */
  ninos: number
}

export interface DatosPersona {
  rol: Rol
  nombre: string
  email: string
  telefono?: string
  disciplina?: Disciplina
  cargo?: string
  institucion?: string
}

export interface DatosPersonaCambio {
  nombre?: string
  telefono?: string
  disciplina?: Disciplina
  cargo?: string
  institucion?: string
}

/** F09 — Ficha administrativa de un niño o niña (sin datos clínicos). */
export interface FilaNinoAdmin {
  id: string
  codigo: string
  inicial: string
  edad: number
  curso?: string
  equipo: Disciplina[]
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
  rol: Rol
  parentesco?: string
  esRepresentante: boolean
  vigente: boolean
}

export interface FilaConsentimientoAdmin {
  id: string
  actor: ActorConsentimiento
  usuarioId?: string
  usuarioNombre?: string
  especialidad?: string
  alcance: string
  vigenteHasta?: string
  otorgadoEn: string | null
  revocadoEn: string | null
}

export interface DetalleNinoAdmin {
  nino: FilaNinoAdmin
  vinculos: FilaVinculoAdmin[]
  consentimientos: FilaConsentimientoAdmin[]
}

export interface DatosNino {
  codigo: string
  inicial: string
  edad: number
  curso?: string
  equipo: Disciplina[]
}

export type DatosNinoCambio = Omit<DatosNino, 'codigo'>

export interface DatosVinculo {
  usuarioId: string
  parentesco?: string
  esRepresentante: boolean
}

export interface DatosConsentimiento {
  actor: ActorConsentimiento
  usuarioId: string
  alcance: string
  vigenteHasta?: string
}

function contexto() {
  return { yo: exigirRol('admin') }
}

/** Último mes cerrado (el reporte de diciembre se lee en enero). */
function mesCerrado(): { mes: number; anio: number } {
  const d = aFecha(hoyISO())
  d.setDate(1)
  d.setMonth(d.getMonth() - 1)
  return { mes: d.getMonth(), anio: d.getFullYear() }
}

function nombreMes(): string {
  const { mes, anio } = mesCerrado()
  return `${MESES[mes]} ${anio}`
}

function etiquetas(n: number): string[] {
  const { mes } = mesCerrado()
  return Array.from({ length: n }, (_, i) => {
    const m = MESES[(mes - (n - 1 - i) + 120) % 12]
    return n > 6 ? m[0].toUpperCase() : `${m[0].toUpperCase()}${m.slice(1, 3)}`
  })
}

function sumar(grupos: { familias: number; kpis: Kpis }[]): Kpis {
  const total = grupos.reduce((s, g) => s + g.familias, 0) || 1
  const prom = (f: (k: Kpis) => number) => grupos.reduce((s, g) => s + f(g.kpis) * g.familias, 0) / total
  return {
    familias: grupos.reduce((s, g) => s + g.familias, 0),
    tareasPct: Math.round(prom((k) => k.tareasPct)),
    comprension: Math.round(prom((k) => k.comprension) * 10) / 10,
    gasPct: Math.round(prom((k) => k.gasPct)),
    carga: 'Sin aumento',
    planesCoordinadosPct: Math.round(prom((k) => k.planesCoordinadosPct)),
  }
}

function grupos(periodo: PeriodoImpacto) {
  const datos = impactoFicticio[periodo]
  const todas = (Object.keys(datos.porDisciplina) as Disciplina[]).map((id) => ({ id, ...datos.porDisciplina[id] }))
  return {
    grandes: todas.filter((g) => g.familias >= MINIMO_GRUPO).sort((a, b) => b.familias - a.familias),
    chicas: todas.filter((g) => g.familias < MINIMO_GRUPO),
  }
}

/** F01 — Impacto de la fundación en el periodo. */
export async function impacto(periodo: PeriodoImpacto = 'mes'): Promise<Impacto> {
  contexto()
  const datos = impactoFicticio[periodo]
  const { grandes, chicas } = grupos(periodo)
  const disciplinas: FilaDisciplina[] = grandes.map((g) => ({
    id: g.id,
    nombre: DISCIPLINAS[g.id].nombre,
    familias: g.familias,
    avancePct: g.kpis.gasPct,
  }))
  if (chicas.length)
    disciplinas.push({ id: 'otras', nombre: 'Otras (grupos < 5)', familias: chicas.reduce((s, g) => s + g.familias, 0), avancePct: null })
  const et = etiquetas(datos.serie.length)
  return latencia({
    mes: nombreMes(),
    kpis: datos.kpis,
    serie: datos.serie.map((pct, i) => ({ etiqueta: et[i], pct })),
    meta: META_TAREAS_PCT,
    disciplinas,
  })
}

/** F01 por disciplina, o F02 si el grupo tiene menos de 5 casos. */
export async function impactoDisciplina(id: string, periodo: PeriodoImpacto = 'mes'): Promise<ImpactoGrupo> {
  contexto()
  const { grandes, chicas } = grupos(periodo)
  const mes = nombreMes()
  if (id === 'otras') {
    if (!chicas.length) throw new ApiError('no_encontrado')
    return latencia({
      tipo: 'otras',
      nombre: 'Otras disciplinas',
      mes,
      kpis: sumar(chicas),
      incluye: chicas.map((g) => ({ id: g.id, nombre: DISCIPLINAS[g.id].nombre })),
    })
  }
  const grande = grandes.find((g) => g.id === id)
  if (grande) return latencia({ tipo: 'disciplina', nombre: DISCIPLINAS[grande.id].nombre, mes, kpis: grande.kpis })
  const chica = chicas.find((g) => g.id === id)
  if (chica) return latencia({ tipo: 'agrupada', nombre: DISCIPLINAS[chica.id].nombre, mes })
  throw new ApiError('no_encontrado')
}

/** F03 — Reporte mensual (último mes cerrado). */
export async function reporte(): Promise<{ mes: string; kpis: Kpis }> {
  contexto()
  return latencia({ mes: nombreMes(), kpis: impactoFicticio.mes.kpis })
}

function aFila(u: Usuario): DetalleCuenta {
  return {
    id: u.id,
    nombre: u.nombre,
    iniciales: u.iniciales,
    email: u.email,
    disciplina: u.disciplina,
    ninos: u.ninosACargo ?? 0,
    dosPasos: u.dosPasosActiva === false ? 'pendiente' : 'activa',
    activo: u.activo !== false,
    ultimoIngreso: u.ultimoIngreso,
  }
}

function terapeuta(id: string): Usuario {
  const u = leer().usuarios.find((x) => x.id === id && x.rol === 'terapeuta')
  if (!u) throw new ApiError('no_encontrado')
  return u
}

/** F04 — Equipo de terapeutas. */
export async function equipo(): Promise<{ filas: FilaEquipo[]; disciplinas: number }> {
  contexto()
  const ts = leer().usuarios.filter((u) => u.rol === 'terapeuta')
  return latencia({
    filas: ts.map(aFila).sort((a, b) => Number(b.activo) - Number(a.activo) || b.ninos - a.ninos),
    disciplinas: new Set(ts.map((t) => t.disciplina).filter(Boolean)).size,
  })
}

/** F06 — Detalle de una cuenta del equipo. */
export async function cuentaEquipo(id: string): Promise<DetalleCuenta> {
  contexto()
  return latencia(aFila(terapeuta(id)))
}

export interface DatosTerapeuta {
  nombre: string
  email: string
  disciplina: Disciplina
}

function iniciales(nombre: string): string {
  return nombre
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('')
}

/** F05 — Crea la cuenta; en el backend real se envía el correo para crear la contraseña y la verificación en 2 pasos. */
export async function crearTerapeuta(d: DatosTerapeuta): Promise<{ id: string }> {
  contexto()
  const nombre = d.nombre.trim().replace(/\s+/g, ' ')
  const email = d.email.trim().toLowerCase()
  if (!nombre || !email || !(d.disciplina in DISCIPLINAS)) throw new ApiError('desconocido', 'Datos incompletos')
  if (leer().usuarios.some((u) => u.email === email)) throw new ApiError('desconocido', 'correo_en_uso')
  exigirConexion()
  const id = `u-terapeuta-${Date.now()}`
  escribir((db) => {
    db.usuarios.push({
      id,
      rol: 'terapeuta',
      nombre,
      // Como el resto del equipo y la API: "Lucía Ferrer" → "Lucía F.".
      nombreCorto: nombre.includes(' ') ? `${nombre.split(' ')[0]} ${nombre.split(' ').at(-1)![0]!.toUpperCase()}.` : nombre,
      iniciales: iniciales(nombre),
      email,
      requiere2Pasos: true,
      dosPasosActiva: false,
      disciplina: d.disciplina,
      ninosACargo: 0,
    })
  })
  await latencia(null, 500)
  return { id }
}

export async function cambiarDisciplina(id: string, disciplina: Disciplina): Promise<void> {
  contexto()
  terapeuta(id)
  if (!(disciplina in DISCIPLINAS)) throw new ApiError('desconocido', 'Disciplina no válida')
  exigirConexion()
  escribir((db) => {
    db.usuarios.find((u) => u.id === id)!.disciplina = disciplina
  })
  await latencia(null, 300)
}

/** Desactivar impide ingresar; los planes y registros de los niños y niñas se conservan. */
export async function cambiarEstado(id: string, activo: boolean): Promise<void> {
  contexto()
  terapeuta(id)
  exigirConexion()
  escribir((db) => {
    db.usuarios.find((u) => u.id === id)!.activo = activo
  })
  await latencia(null, 400)
}

// ---------- F08–F10 · Personas, niños, vínculos y consentimientos ----------

const ORDEN_ROL: Record<Rol, number> = { cuidador: 0, terapeuta: 1, docente: 2, salud: 3, admin: 4 }
const CON_2_PASOS: Rol[] = ['terapeuta', 'salud', 'admin']
const ACTOR_DE: Partial<Record<Rol, ActorConsentimiento>> = { terapeuta: 'terapeuta', docente: 'escuela', salud: 'salud' }

function aFilaPersona(u: Usuario, db = leer()): FilaPersona {
  const ninos = db.vinculos.filter((v) => v.usuarioId === u.id && v.vigente && db.ninos.some((n) => n.id === v.ninoId)).length
  const f: FilaPersona = {
    id: u.id,
    rol: u.rol,
    nombre: u.nombre,
    nombreCorto: u.nombreCorto,
    iniciales: u.iniciales,
    email: u.email,
    requiere2Pasos: u.requiere2Pasos,
    dosPasos: u.dosPasosActiva === false ? 'pendiente' : 'activa',
    activo: u.activo !== false,
    ninos,
  }
  if (u.telefono) f.telefono = u.telefono
  if (u.disciplina) f.disciplina = u.disciplina
  if (u.cargo) f.cargo = u.cargo
  if (u.institucion) f.institucion = u.institucion
  if (u.ultimoIngreso) f.ultimoIngreso = u.ultimoIngreso
  return f
}

function buscarPersona(id: string): Usuario {
  const u = leer().usuarios.find((x) => x.id === id)
  if (!u) throw new ApiError('no_encontrado')
  return u
}

/** F08 — Todas las cuentas de la fundación, sin datos clínicos. */
export async function personas(): Promise<{ filas: FilaPersona[] }> {
  contexto()
  const db = leer()
  return latencia({
    filas: db.usuarios
      .map((u) => aFilaPersona(u, db))
      .sort((a, b) => ORDEN_ROL[a.rol] - ORDEN_ROL[b.rol] || Number(b.activo) - Number(a.activo) || a.nombre.localeCompare(b.nombre, 'es')),
  })
}

export async function persona(id: string): Promise<FilaPersona> {
  contexto()
  return latencia(aFilaPersona(buscarPersona(id)))
}

function nombreCortoDe(nombre: string): string {
  const p = nombre.split(/\s+/).filter(Boolean)
  return p.length < 2 ? (p[0] ?? '') : `${p[0]} ${p[p.length - 1]![0]!.toUpperCase()}.`
}

/** F08 — Crea una cuenta con invitación. En la API real se envía el correo para definir la contraseña. */
export async function crearPersona(d: DatosPersona): Promise<{ id: string }> {
  contexto()
  const nombre = d.nombre.trim().replace(/\s+/g, ' ')
  const email = d.email.trim().toLowerCase()
  if (nombre.length < 3) throw new ApiError('desconocido', 'datos_invalidos')
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError('desconocido', 'datos_invalidos')
  if (d.rol === 'terapeuta' && (!d.disciplina || !(d.disciplina in DISCIPLINAS))) throw new ApiError('desconocido', 'datos_invalidos')
  if ((d.rol === 'docente' || d.rol === 'salud') && !d.cargo?.trim()) throw new ApiError('desconocido', 'datos_invalidos')
  if (d.rol !== 'terapeuta' && d.disciplina) throw new ApiError('desconocido', 'datos_invalidos')
  if (leer().usuarios.some((u) => u.email === email)) throw new ApiError('desconocido', 'correo_en_uso')
  exigirConexion()
  const id = `u-${d.rol}-${Date.now()}`
  escribir((db) => {
    db.usuarios.push({
      id,
      rol: d.rol,
      nombre,
      nombreCorto: nombreCortoDe(nombre),
      iniciales: iniciales(nombre),
      email,
      telefono: d.telefono?.trim() || undefined,
      requiere2Pasos: CON_2_PASOS.includes(d.rol),
      dosPasosActiva: false,
      disciplina: d.rol === 'terapeuta' ? d.disciplina : undefined,
      cargo: d.cargo?.trim() || undefined,
      institucion: d.institucion?.trim() || undefined,
      ...(d.rol === 'terapeuta' ? { ninosACargo: 0 } : {}),
    })
  })
  await latencia(null, 500)
  return { id }
}

export async function actualizarPersona(id: string, d: DatosPersonaCambio): Promise<FilaPersona> {
  contexto()
  const u = buscarPersona(id)
  const nombre = d.nombre === undefined ? u.nombre : d.nombre.trim().replace(/\s+/g, ' ')
  if (nombre.length < 3) throw new ApiError('desconocido', 'datos_invalidos')
  if (u.rol === 'terapeuta' && d.disciplina !== undefined && !(d.disciplina in DISCIPLINAS)) throw new ApiError('desconocido', 'datos_invalidos')
  if (u.rol !== 'terapeuta' && d.disciplina) throw new ApiError('desconocido', 'datos_invalidos')
  if ((u.rol === 'docente' || u.rol === 'salud') && d.cargo !== undefined && !d.cargo.trim()) throw new ApiError('desconocido', 'datos_invalidos')
  exigirConexion()
  escribir((db) => {
    const x = db.usuarios.find((y) => y.id === id)!
    x.nombre = nombre
    x.nombreCorto = nombreCortoDe(nombre)
    x.iniciales = iniciales(nombre)
    if (d.telefono !== undefined) x.telefono = d.telefono.trim() || undefined
    if (u.rol === 'terapeuta' && d.disciplina !== undefined) x.disciplina = d.disciplina
    if (d.cargo !== undefined) x.cargo = d.cargo.trim() || undefined
    if (d.institucion !== undefined) x.institucion = d.institucion.trim() || undefined
  })
  await latencia(null, 300)
  return aFilaPersona(buscarPersona(id))
}

export async function cambiarEstadoPersona(id: string, activo: boolean): Promise<void> {
  const { yo } = contexto()
  if (id === yo.id) throw new ApiError('desconocido', 'cuenta_propia')
  buscarPersona(id)
  exigirConexion()
  escribir((db) => {
    db.usuarios.find((u) => u.id === id)!.activo = activo
  })
  await latencia(null, 400)
}

function aFilaNino(n: Nino, db: ReturnType<typeof leer>): FilaNinoAdmin {
  const activos = db.vinculos.filter((v) => v.ninoId === n.id && v.vigente)
  const rolDe = (usuarioId: string) => db.usuarios.find((u) => u.id === usuarioId)?.rol
  const f: FilaNinoAdmin = {
    id: n.id,
    codigo: n.codigo,
    inicial: n.inicial,
    edad: n.edad,
    equipo: n.equipo,
    vinculos: activos.length,
    cuidadores: activos.filter((v) => rolDe(v.usuarioId) === 'cuidador').length,
    terapeutas: activos.filter((v) => rolDe(v.usuarioId) === 'terapeuta').length,
    docentes: activos.filter((v) => rolDe(v.usuarioId) === 'docente').length,
    salud: activos.filter((v) => rolDe(v.usuarioId) === 'salud').length,
  }
  if (n.curso) f.curso = n.curso
  return f
}

function siguienteCodigo(db = leer()): string {
  const max = db.ninos.reduce((m, n) => {
    const x = /^NR-(\d+)$/.exec(n.codigo)
    return x ? Math.max(m, Number(x[1])) : m
  }, 0)
  return `NR-${String(max + 1).padStart(4, '0')}`
}

function buscarNino(id: string) {
  const n = leer().ninos.find((x) => x.id === id)
  if (!n) throw new ApiError('no_encontrado')
  return n
}

function vinculosDe(ninoId: string): FilaVinculoAdmin[] {
  const db = leer()
  return db.vinculos
    .filter((v) => v.ninoId === ninoId)
    .map((v) => {
      const u = db.usuarios.find((x) => x.id === v.usuarioId)!
      const f: FilaVinculoAdmin = {
        usuarioId: u.id,
        nombre: u.nombre,
        iniciales: u.iniciales,
        email: u.email,
        rol: u.rol,
        esRepresentante: !!v.esRepresentante,
        vigente: v.vigente,
      }
      if (v.parentesco) f.parentesco = v.parentesco
      return f
    })
    .sort((a, b) => ORDEN_ROL[a.rol] - ORDEN_ROL[b.rol] || a.nombre.localeCompare(b.nombre, 'es'))
}

function consentimientosDe(ninoId: string): FilaConsentimientoAdmin[] {
  const db = leer()
  return db.consentimientos
    .filter((c) => c.ninoId === ninoId)
    .map((c) => {
      const u = c.usuarioId ? db.usuarios.find((x) => x.id === c.usuarioId) : undefined
      const f: FilaConsentimientoAdmin = {
        id: c.id,
        actor: c.actor,
        alcance: c.alcance,
        otorgadoEn: c.otorgadoEn,
        revocadoEn: c.revocadoEn,
      }
      if (c.usuarioId) f.usuarioId = c.usuarioId
      if (u) f.usuarioNombre = u.nombre
      if (c.especialidad) f.especialidad = c.especialidad
      if (c.vigenteHasta) f.vigenteHasta = c.vigenteHasta
      return f
    })
    .sort((a, b) => a.actor.localeCompare(b.actor) || (a.usuarioNombre ?? '').localeCompare(b.usuarioNombre ?? '', 'es'))
}

/** F09 — Niños y niñas de la fundación y el próximo código de ficha. */
export async function ninos(): Promise<{ filas: FilaNinoAdmin[]; siguienteCodigo: string }> {
  contexto()
  const db = leer()
  return latencia({
    filas: db.ninos.map((n) => aFilaNino(n, db)).sort((a, b) => a.codigo.localeCompare(b.codigo)),
    siguienteCodigo: siguienteCodigo(db),
  })
}

/** F10 — Ficha administrativa con vínculos y estado de los permisos. */
export async function nino(id: string): Promise<DetalleNinoAdmin> {
  contexto()
  buscarNino(id)
  const db = leer()
  return latencia({
    nino: aFilaNino(db.ninos.find((n) => n.id === id)!, db),
    vinculos: vinculosDe(id),
    consentimientos: consentimientosDe(id),
  })
}

export async function crearNino(d: DatosNino): Promise<{ id: string }> {
  contexto()
  const codigo = d.codigo.trim()
  if (!/^NR-[0-9]{3,6}$/.test(codigo)) throw new ApiError('desconocido', 'datos_invalidos')
  if (leer().ninos.some((n) => n.codigo === codigo)) throw new ApiError('desconocido', 'codigo_en_uso')
  exigirConexion()
  const id = `n-${Date.now()}`
  escribir((db) => {
    const n: (typeof db.ninos)[number] = { id, codigo, inicial: d.inicial.trim(), edad: d.edad, equipo: d.equipo }
    if (d.curso?.trim()) n.curso = d.curso.trim()
    db.ninos.push(n)
  })
  await latencia(null, 500)
  return { id }
}

export async function actualizarNino(id: string, d: DatosNinoCambio): Promise<FilaNinoAdmin> {
  contexto()
  buscarNino(id)
  exigirConexion()
  escribir((db) => {
    const n = db.ninos.find((x) => x.id === id)!
    n.inicial = d.inicial.trim()
    n.edad = d.edad
    n.equipo = d.equipo
    n.curso = d.curso?.trim() || undefined
  })
  await latencia(null, 300)
  const db = leer()
  return aFilaNino(db.ninos.find((n) => n.id === id)!, db)
}

export async function vincular(ninoId: string, d: DatosVinculo): Promise<FilaVinculoAdmin[]> {
  contexto()
  buscarNino(ninoId)
  const u = buscarPersona(d.usuarioId)
  if (u.rol === 'admin') throw new ApiError('desconocido', 'datos_invalidos')
  if (d.esRepresentante && u.rol !== 'cuidador') throw new ApiError('desconocido', 'representante_invalido')
  exigirConexion()
  escribir((db) => {
    const v = db.vinculos.find((x) => x.ninoId === ninoId && x.usuarioId === d.usuarioId)
    if (v) {
      v.vigente = true
      v.parentesco = d.parentesco?.trim() || undefined
      v.esRepresentante = d.esRepresentante
    } else {
      db.vinculos.push({
        ninoId,
        usuarioId: d.usuarioId,
        vigente: true,
        parentesco: d.parentesco?.trim() || undefined,
        esRepresentante: d.esRepresentante,
      })
    }
  })
  await latencia(null, 400)
  return vinculosDe(ninoId)
}

export async function desvincular(ninoId: string, usuarioId: string): Promise<{ vinculos: FilaVinculoAdmin[]; consentimientos: FilaConsentimientoAdmin[] }> {
  contexto()
  buscarNino(ninoId)
  const v = leer().vinculos.find((x) => x.ninoId === ninoId && x.usuarioId === usuarioId)
  if (!v) throw new ApiError('no_encontrado')
  exigirConexion()
  escribir((db) => {
    const x = db.vinculos.find((y) => y.ninoId === ninoId && y.usuarioId === usuarioId)!
    x.vigente = false
    x.esRepresentante = false
    for (const c of db.consentimientos) {
      if (c.ninoId === ninoId && c.usuarioId === usuarioId && c.otorgadoEn && !c.revocadoEn) c.revocadoEn = hoyISO()
    }
  })
  await latencia(null, 400)
  return { vinculos: vinculosDe(ninoId), consentimientos: consentimientosDe(ninoId) }
}

export async function otorgarConsentimiento(ninoId: string, d: DatosConsentimiento): Promise<{ id: string }> {
  contexto()
  buscarNino(ninoId)
  const u = buscarPersona(d.usuarioId)
  if (u.activo === false) throw new ApiError('desconocido', 'datos_invalidos')
  if (ACTOR_DE[u.rol] !== d.actor) throw new ApiError('desconocido', 'rol_incompatible')
  if (!leer().vinculos.some((v) => v.ninoId === ninoId && v.usuarioId === d.usuarioId && v.vigente)) throw new ApiError('desconocido', 'sin_vinculo')
  const alcance = d.alcance.trim()
  if (alcance.length < 5) throw new ApiError('desconocido', 'datos_invalidos')
  exigirConexion()
  let id = ''
  escribir((db) => {
    const existente = db.consentimientos.find(
      (c) => c.ninoId === ninoId && c.actor === d.actor && c.usuarioId === d.usuarioId && c.otorgadoEn && !c.revocadoEn,
    )
    if (existente) {
      existente.alcance = alcance
      existente.vigenteHasta = d.vigenteHasta || undefined
      id = existente.id
    } else {
      id = `c-${Date.now()}`
      const c: Consentimiento = {
        id,
        ninoId,
        actor: d.actor,
        usuarioId: d.usuarioId,
        alcance,
        otorgadoEn: hoyISO(),
        revocadoEn: null,
      }
      if (d.vigenteHasta) c.vigenteHasta = d.vigenteHasta
      db.consentimientos.push(c)
    }
  })
  await latencia(null, 400)
  return { id }
}

function consentimientoDe(ninoId: string, consentimientoId: string): Consentimiento {
  const c = leer().consentimientos.find((x) => x.id === consentimientoId && x.ninoId === ninoId)
  if (!c) throw new ApiError('no_encontrado')
  return c
}

export async function revocarConsentimiento(ninoId: string, consentimientoId: string): Promise<void> {
  contexto()
  consentimientoDe(ninoId, consentimientoId)
  exigirConexion()
  escribir((db) => {
    const c = db.consentimientos.find((x) => x.id === consentimientoId)!
    if (c.otorgadoEn && !c.revocadoEn) c.revocadoEn = hoyISO()
  })
  await latencia(null, 350)
}

export async function autorizarConsentimiento(ninoId: string, consentimientoId: string): Promise<void> {
  contexto()
  consentimientoDe(ninoId, consentimientoId)
  exigirConexion()
  escribir((db) => {
    const c = db.consentimientos.find((x) => x.id === consentimientoId)!
    c.otorgadoEn = c.otorgadoEn ?? hoyISO()
    c.revocadoEn = null
  })
  await latencia(null, 350)
}

/** F07 — Mi cuenta. */
export async function cuenta(): Promise<{ usuario: Usuario }> {
  const { yo } = contexto()
  return latencia({ usuario: yo })
}
