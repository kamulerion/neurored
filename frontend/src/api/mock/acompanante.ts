import type { TareaHogar } from '../types'

/**
 * Agente Acompañante (HU05) de la demo, sin modelo de lenguaje: las mismas reglas que
 * `backend/src/modulos/agentes/acompanante.ts`. Responde dudas prácticas solo con la tarea
 * aprobada; las preguntas de riesgo o clínicas tienen una respuesta fija.
 */

export type DerivarAcompanante = 'no' | 'terapeuta' | 'urgente'

export interface RespuestaAcompanante {
  respuesta: string
  /** "terapeuta": conviene enviarle la pregunta; "urgente": pedir ayuda ahora. */
  derivar: DerivarAcompanante
}

export const MAX_PREGUNTA_ACOMPANANTE = 300
export const MIN_PREGUNTA_ACOMPANANTE = 3

const URGENTE =
  /se (golpea|pega|muerde|lastima|corta|hace daño)|autolesi|quiere morir|suicid|convuls|no respira|se ahog|desmay|inconscien|sangr|se escap|se perdi/i
const CLINICO = /medicament|remedio|pastilla|dosis|jarabe|\bmg\b|diagn[oó]stic|neur[oó]log|psiquiatr|tratamiento|f[aá]rmaco/i

export function responderSimulado(inicial: string, t: TareaHogar, pregunta: string): RespuestaAcompanante {
  if (URGENTE.test(pregunta))
    return {
      respuesta: `Si ${inicial} está en peligro o se está haciendo daño, deténgase y cuídelo primero. Toque «Necesito ayuda ahora» para avisar a su terapeuta. Si es una emergencia, llame al 131 (SAMU).`,
      derivar: 'urgente',
    }
  if (CLINICO.test(pregunta))
    return {
      respuesta:
        'Las preguntas sobre medicamentos, diagnósticos o tratamientos las responde el equipo de salud, no este asistente. Envíe su pregunta a su terapeuta para que la revise con el equipo.',
      derivar: 'terapeuta',
    }
  const q = pregunta.toLowerCase()
  if (/no quiere|se niega|frustr|enoj|llor|aburr|rabia|pataleta/.test(q))
    return {
      respuesta: `Si a ${inicial} le cuesta hoy, pruebe una versión más corta: haga solo el primer paso («${t.pasos[0]!.replace(/[.\s]+$/, '')}») y termine antes de que se frustre. También puede intentarlo en otro momento del día, cuando ambos estén tranquilos. Lo importante es que termine con una experiencia buena.`,
      derivar: 'no',
    }
  if (/material|no tengo|me falta|reemplaz/.test(q))
    return {
      respuesta: t.materiales.length
        ? `Para esta tarea se usa: ${t.materiales.join(', ')}. Si no lo tiene, use algo parecido que tenga en casa.`
        : 'Esta tarea no necesita materiales: basta con lo que indican los pasos.',
      derivar: 'no',
    }
  if (/cu[aá]nto|tiempo|minut|dura/.test(q))
    return { respuesta: `Dura ${t.duracionMin} minutos como máximo. Si ${inicial} se cansa antes, puede terminar ahí: también cuenta.`, derivar: 'no' }
  if (/cu[aá]ndo|hora|momento/.test(q))
    return { respuesta: `Se sugiere hacerla ${t.momento}. Si ese momento no le acomoda, elija otro en que ambos estén tranquilos.`, derivar: 'no' }
  const pasos = t.pasos.map((p, i) => `${i + 1}. ${p}`).join(' ')
  return {
    respuesta: `Esta tarea busca: ${t.proposito} Los pasos son: ${pasos} Si su duda es otra, envíela a su terapeuta.`.slice(0, 800),
    derivar: 'terapeuta',
  }
}
