import type { Cliente } from '../../db.ts'

/**
 * Recuperación de registros para los agentes (RAG). En vez de entregar al Agente Analista todo el
 * historial del plan, el backend le entrega los registros que más tienen que ver con la pregunta de
 * la terapeuta, más los más recientes de cada tipo para que no pierda el contexto.
 *
 * `BuscadorRegistros` es el puerto: hoy lo implementa la búsqueda de texto completo de PostgreSQL
 * (`buscadorTextoCompleto`, migración 010_busqueda.sql); con pgvector bastará otro adaptador con la
 * misma interfaz, sin tocar el servicio ni los agentes. La búsqueda corre dentro de la transacción
 * del usuario (`comoUsuario`), así que la seguridad por filas (RLS) también la limita.
 */
export interface BuscadorRegistros {
  /** Rango de relevancia (> 0) de los registros del plan que coinciden con la pregunta. */
  rangos(c: Cliente, planId: string, pregunta: string): Promise<Map<string, number>>
}

/** Pregunta sin signos de apertura ni puntuación que el analizador pegue a las palabras. */
export function normalizarPregunta(pregunta: string): string {
  return pregunta.replace(/[¿¡?!.,;:()«»"“”]/g, ' ').replace(/\s+/g, ' ').trim()
}

export const buscadorTextoCompleto: BuscadorRegistros = {
  async rangos(c, planId, pregunta) {
    const texto = normalizarPregunta(pregunta)
    if (!texto) return new Map()
    const r = await c.query<{ id: string; rango: number }>(
      `SELECT r.id, ts_rank_cd(r.busqueda, q)::float8 AS rango
       FROM registro r, nr_consulta_amplia($2) q
       WHERE r.plan_id = $1 AND r.busqueda @@ q`,
      [planId, texto],
    )
    return new Map(r.rows.filter((f) => f.rango > 0).map((f) => [f.id, f.rango]))
  },
}

/** Sin búsqueda: todos los registros cuentan igual (lo eligen solo los recientes). */
export const sinBusqueda: BuscadorRegistros = { rangos: async () => new Map() }

export interface OpcionesSeleccion {
  /** Registros relevantes como máximo, de mayor a menor rango. */
  relevantes: number
  /** Registros más recientes de cada tipo que siempre se entregan. */
  recientesPorTipo: number
  /** Tipos que se entregan siempre completos (salud: no se indexa y es lo que más importa no omitir). */
  siempre: readonly string[]
}

export const SELECCION: OpcionesSeleccion = { relevantes: 8, recientesPorTipo: 2, siempre: ['indicacion_salud'] }

/**
 * Elige qué registros recibe el agente: los `siempre`, los `recientesPorTipo` más recientes de cada
 * tipo y los `relevantes` de mayor rango. Conserva el orden de entrada (del más reciente al más
 * antiguo). Pura, para probarla sin base de datos.
 */
export function seleccionarRegistros<T extends { id: string; tipo: string }>(
  registros: readonly T[],
  rangos: ReadonlyMap<string, number>,
  opciones: OpcionesSeleccion = SELECCION,
): T[] {
  const elegidos = new Set<string>()
  const porTipo = new Map<string, number>()
  for (const r of registros) {
    if (opciones.siempre.includes(r.tipo)) {
      elegidos.add(r.id)
      continue
    }
    const n = porTipo.get(r.tipo) ?? 0
    if (n < opciones.recientesPorTipo) elegidos.add(r.id)
    porTipo.set(r.tipo, n + 1)
  }
  const ids = new Set(registros.map((r) => r.id))
  ;[...rangos.entries()]
    .filter(([id]) => ids.has(id))
    .sort((a, b) => b[1] - a[1])
    .slice(0, opciones.relevantes)
    .forEach(([id]) => elegidos.add(id))
  return registros.filter((r) => elegidos.has(r.id))
}
