import type { Cifrador } from '../cifrado/cifrado.ts'
import { fechaHoraLocal } from '../auth/usuarios.ts'
import type { NinoDto } from '../familia/permisos.ts'

/**
 * Conversión de filas a la forma que espera el frontend (`frontend/src/api/types.ts`).
 * Fechas con hora: "AAAA-MM-DDTHH:mm" en hora de Chile; fechas de día: "AAAA-MM-DD".
 */

export const DISCIPLINAS: Record<string, { nombre: string; sigla: string; corta: string }> = {
  terapia_ocupacional: { nombre: 'Terapia ocupacional', sigla: 'T.O.', corta: 'TO' },
  fonoaudiologia: { nombre: 'Fonoaudiología', sigla: 'Fono.', corta: 'Fono' },
  psicologia: { nombre: 'Psicología', sigla: 'Ps.', corta: 'Psicología' },
  neurociencias: { nombre: 'Neurociencias', sigla: 'Neuro.', corta: 'Neuro' },
  equinoterapia: { nombre: 'Equinoterapia', sigla: 'Equino.', corta: 'Equinoterapia' },
  psicopedagogia: { nombre: 'Psicopedagogía', sigla: 'Psicoped.', corta: 'Psicopedagogía' },
}

export const corta = (d: string | null | undefined) => (d ? (DISCIPLINAS[d]?.corta ?? d) : '')

export const ts = (d: Date | null | undefined): string | undefined => (d ? fechaHoraLocal(d) : undefined)

/** Columnas de `nino` para armar un NinoDto (alias `n`). */
export const COLS_NINO = `n.id AS nino_id, n.codigo AS nino_codigo, n.inicial AS nino_inicial, n.edad AS nino_edad,
  n.equipo::text[] AS nino_equipo, n.curso AS nino_curso`

export interface FilaNino {
  nino_id: string
  nino_codigo: string
  nino_inicial: string
  nino_edad: number
  nino_equipo: string[]
  nino_curso: string | null
}

export function ninoDto(f: FilaNino): NinoDto {
  const n: NinoDto = { id: f.nino_id, codigo: f.nino_codigo, inicial: f.nino_inicial, edad: f.nino_edad, equipo: f.nino_equipo }
  if (f.nino_curso) n.curso = f.nino_curso
  return n
}

/** Quita las claves con valor undefined o null (el frontend usa campos opcionales). */
export function compacto<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null)) as T
}

// ---------- Propuesta ----------

export const COLS_PROPUESTA = `pr.id, pr.pregunta, pr.titulo, pr.detalle, pr.por_que, pr.fuentes, pr.estrategia_id, pr.disciplina,
  pr.para_familia, pr.tarea, pr.aula, pr.estado, pr.creada_en, pr.decidida_por, pr.decidida_en, pr.motivo_rechazo, pr.comentario_rechazo`

export interface FilaPropuesta {
  id: string
  nino_id: string
  pregunta: string
  titulo: string
  detalle: string
  por_que: string
  fuentes: unknown[]
  estrategia_id: string | null
  disciplina: string
  para_familia: Record<string, string>
  tarea: Record<string, unknown> | null
  aula: Record<string, string> | null
  estado: string
  creada_en: Date
  decidida_por: string | null
  decidida_en: Date | null
  motivo_rechazo: string | null
  comentario_rechazo: string | null
}

export function propuestaDto(f: FilaPropuesta) {
  return compacto({
    id: f.id,
    ninoId: f.nino_id,
    pregunta: f.pregunta,
    titulo: f.titulo,
    detalle: f.detalle,
    porQue: f.por_que,
    fuentes: f.fuentes,
    estrategiaId: f.estrategia_id,
    disciplina: f.disciplina,
    paraFamilia: f.para_familia,
    tarea: f.tarea,
    aula: f.aula,
    estado: f.estado,
    creadaEn: ts(f.creada_en),
    decididaPor: f.decidida_por,
    decididaEn: ts(f.decidida_en),
    motivoRechazo: f.motivo_rechazo,
    comentarioRechazo: f.comentario_rechazo,
  })
}

// ---------- Traducción ----------

export const COLS_TRADUCCION = `t.id, t.disciplina, to_char(t.periodo_desde, 'YYYY-MM-DD') AS periodo_desde,
  to_char(t.periodo_hasta, 'YYYY-MM-DD') AS periodo_hasta, t.titulo, t.resumen, t.lo_que_vimos, t.lo_que_vamos_a_probar,
  t.como_ayudar_en_casa, t.texto_original, t.terminos_glosario, t.tarea_id, t.tarea_propuesta, t.comparacion, t.fuentes,
  t.propuesta_id, t.version, t.editada_por_terapeuta, t.nivel, t.estado, t.creada_en, t.aprobada_por, t.aprobada_en,
  t.leida_por_familia`

export interface FilaTraduccion {
  id: string
  nino_id: string
  disciplina: string
  periodo_desde: string
  periodo_hasta: string
  titulo: string
  resumen: string
  lo_que_vimos: string
  lo_que_vamos_a_probar: string
  como_ayudar_en_casa: string
  texto_original: string
  terminos_glosario: string[]
  tarea_id: string | null
  tarea_propuesta: Record<string, unknown> | null
  comparacion: unknown[]
  fuentes: string[]
  propuesta_id: string | null
  version: number
  editada_por_terapeuta: boolean
  nivel: string
  estado: string
  creada_en: Date
  aprobada_por: string | null
  aprobada_en: Date | null
  leida_por_familia: boolean
}

export function traduccionDto(f: FilaTraduccion) {
  return compacto({
    id: f.id,
    ninoId: f.nino_id,
    disciplina: f.disciplina,
    periodoDesde: f.periodo_desde,
    periodoHasta: f.periodo_hasta,
    titulo: f.titulo,
    resumen: f.resumen,
    loQueVimos: f.lo_que_vimos,
    loQueVamosAProbar: f.lo_que_vamos_a_probar,
    comoAyudarEnCasa: f.como_ayudar_en_casa,
    textoOriginal: f.texto_original,
    terminosGlosario: f.terminos_glosario,
    tareaId: f.tarea_id,
    tareaPropuesta: f.tarea_propuesta,
    comparacion: f.comparacion,
    fuentes: f.fuentes,
    propuestaId: f.propuesta_id,
    version: f.version,
    editadaPorTerapeuta: f.editada_por_terapeuta,
    nivel: f.nivel,
    estado: f.estado,
    creadaEn: ts(f.creada_en),
    aprobadaPor: f.aprobada_por,
    aprobadaEn: ts(f.aprobada_en),
    leidaPorFamilia: f.leida_por_familia,
  })
}

// ---------- Alerta ----------

export const COLS_ALERTA = `a.id, a.origen, a.titulo, a.detalle, a.urgente, a.creada_en, a.revisada_en, a.resolucion, a.conflicto`

export interface FilaAlerta {
  id: string
  nino_id: string
  origen: string
  titulo: string
  detalle: string
  urgente: boolean
  creada_en: Date
  revisada_en: Date | null
  resolucion: string | null
  conflicto: Record<string, unknown> | null
}

/** Alerta para la terapeuta. La copia de la indicación de salud que trae un conflicto viene cifrada. */
export function alertaDto(f: FilaAlerta, cifrador: Cifrador) {
  const conflicto =
    f.conflicto && typeof f.conflicto.indicacion === 'string'
      ? { ...f.conflicto, indicacion: cifrador.descifrar(f.conflicto.indicacion, 'alerta.indicacion') }
      : f.conflicto
  return compacto({
    id: f.id,
    ninoId: f.nino_id,
    origen: f.origen,
    titulo: f.titulo,
    detalle: f.detalle,
    urgente: f.urgente,
    creadaEn: ts(f.creada_en),
    revisada: !!f.revisada_en,
    revisadaEn: ts(f.revisada_en),
    resolucion: f.resolucion,
    conflicto,
  })
}

// ---------- Orientación para el aula ----------

export const COLS_ORIENTACION = `o.id, o.docente_id, o.propuesta_id, o.titulo, o.descripcion, o.que_observar, o.estado, o.creada_en, o.version,
  o.aprobada_por, o.aprobada_en, o.duracion_min, o.vista_por_docente, d.nombre_corto AS docente`

export interface FilaOrientacion {
  id: string
  docente_id: string
  propuesta_id: string | null
  titulo: string
  descripcion: string
  que_observar: string
  estado: string
  creada_en: Date
  version: number
  aprobada_por: string | null
  aprobada_en: Date | null
  duracion_min: number | null
  vista_por_docente: boolean
  docente: string
}

export function orientacionDto(f: FilaOrientacion, ninoId: string) {
  return compacto({
    id: f.id,
    ninoId,
    docenteId: f.docente_id,
    propuestaId: f.propuesta_id,
    titulo: f.titulo,
    descripcion: f.descripcion,
    queObservar: f.que_observar,
    estado: f.estado,
    creadaEn: ts(f.creada_en),
    version: f.version,
    aprobadaPor: f.aprobada_por,
    aprobadaEn: ts(f.aprobada_en),
    duracionMin: f.duracion_min,
    vistaPorDocente: f.vista_por_docente,
  })
}
