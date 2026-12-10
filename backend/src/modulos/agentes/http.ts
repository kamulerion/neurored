import { ApiError } from '../../errores.ts'
import { MAX_RESPUESTA, type AgenteAcompanante, type EntradaAcompanante, type RespuestaAcompanante } from './acompanante.ts'
import type { AgenteAnalista, AgenteTraductor, BorradorPropuesta, BorradorFamilia, EntradaAnalista, EntradaTraductor } from './analista.ts'
import { MAX_SUGERENCIA, type AgenteOrquestador, type ConflictoDetectado, type EntradaOrquestador } from './orquestador.ts'

/**
 * Adaptadores HTTP hacia el servicio de agentes en Python (`agentes/`). Solo esta API lo llama,
 * con la clave compartida `AGENTES_CLAVE`, y solo le envía fragmentos ya autorizados y seudonimizados.
 * Cualquier fallo (red, tiempo, respuesta inválida) llega a la terapeuta como un error genérico:
 * la propuesta no se guarda y puede volver a pedirla.
 */

export interface OpcionesAgentesHttp {
  url: string
  clave: string
  /** Tiempo máximo por llamada (el modelo puede tardar varios segundos). */
  esperaMs?: number
  fetch?: typeof fetch
}

const noDisponible = (motivo: string) => new ApiError('desconocido', { motivo })

export function crearAgentesHttp(o: OpcionesAgentesHttp): {
  analista: AgenteAnalista
  traductor: AgenteTraductor
  orquestador: AgenteOrquestador
  acompanante: AgenteAcompanante
} {
  const base = o.url.replace(/\/+$/, '')
  const f = o.fetch ?? fetch

  async function llamar<T>(ruta: string, cuerpo: unknown, esperaMs = o.esperaMs ?? 120_000): Promise<T> {
    let r: Response
    try {
      r = await f(`${base}${ruta}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${o.clave}` },
        body: JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(Math.min(esperaMs, o.esperaMs ?? esperaMs)),
        redirect: 'error',
      })
    } catch {
      throw noDisponible('agentes_sin_conexion')
    }
    if (!r.ok) throw noDisponible(`agentes_http_${r.status}`)
    try {
      return (await r.json()) as T
    } catch {
      throw noDisponible('agentes_respuesta_invalida')
    }
  }

  return {
    analista: {
      async proponer(entrada: EntradaAnalista) {
        const r = await llamar<{ borrador: BorradorPropuesta | null }>('/analista/proponer', entrada)
        if (!r || typeof r !== 'object' || !('borrador' in r)) throw noDisponible('agentes_respuesta_invalida')
        return r.borrador
      },
    },
    traductor: {
      async otraVersion(entrada: EntradaTraductor) {
        const r = await llamar<{ texto: BorradorFamilia }>('/traductor/otra-version', entrada)
        const t = r?.texto
        const ok = t && (['resumen', 'loQueVimos', 'loQueVamosAProbar', 'comoAyudarEnCasa'] as const).every((k) => typeof t[k] === 'string' && t[k].trim())
        if (!ok) throw noDisponible('agentes_respuesta_invalida')
        return t
      },
    },
    orquestador: {
      async revisar(entrada: EntradaOrquestador) {
        const r = await llamar<{ conflicto: ConflictoDetectado | null }>('/orquestador/revisar', entrada)
        if (!r || typeof r !== 'object' || !('conflicto' in r)) throw noDisponible('agentes_respuesta_invalida')
        const k = r.conflicto
        if (k === null) return null
        // Solo puede señalar una de las estrategias que se le enviaron.
        const ok =
          k && typeof k.estrategiaId === 'string' && entrada.estrategias.some((e) => e.id === k.estrategiaId) &&
          typeof k.sugerencia === 'string' && k.sugerencia.trim() && k.sugerencia.length <= MAX_SUGERENCIA
        if (!ok) throw noDisponible('agentes_respuesta_invalida')
        return { estrategiaId: k.estrategiaId, sugerencia: k.sugerencia.trim() }
      },
    },
    acompanante: {
      async responder(entrada: EntradaAcompanante) {
        // La familia espera la respuesta en pantalla: menos tiempo que una propuesta.
        const r = await llamar<RespuestaAcompanante>('/acompanante/responder', entrada, 30_000)
        const ok =
          r && typeof r.respuesta === 'string' && r.respuesta.trim() && r.respuesta.length <= MAX_RESPUESTA &&
          ['no', 'terapeuta', 'urgente'].includes(r.derivar)
        if (!ok) throw noDisponible('agentes_respuesta_invalida')
        return { respuesta: r.respuesta.trim(), derivar: r.derivar }
      },
    },
  }
}
