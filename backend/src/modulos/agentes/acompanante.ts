/**
 * Agente Acompañante (HU05): guía a la familia en la aplicación de la tarea para la casa que la
 * terapeuta ya aprobó. Responde dudas prácticas solo con lo que dice esa tarea; nunca agrega
 * actividades ni responde sobre medicamentos, diagnósticos o tratamientos (eso va a la terapeuta).
 * Si la pregunta describe un peligro, no consulta a ningún agente: indica pedir ayuda de inmediato.
 *
 * Recibe la tarea, los resultados de los últimos días (sin lo que escribió la familia), el perfil de
 * lectura y la pregunta; del niño o niña, solo la inicial y la edad. No guarda la conversación.
 * Las mismas reglas están en el servicio en Python (`agentes/app/acompanante.py`) y en la demo del
 * frontend (`frontend/src/api/mock/acompanante.ts`).
 */

export type Derivar = 'no' | 'terapeuta' | 'urgente'
export const MAX_PREGUNTA = 300
export const MIN_PREGUNTA = 3
export const MAX_RESPUESTA = 800

export interface EntradaAcompanante {
  nino: { inicial: string; edad: number }
  tarea: { titulo: string; momento: string; proposito: string; duracionMin: number; materiales: string[]; pasos: string[] }
  resultados: { fecha: string; resultado: 'funciono' | 'no_funciono' | 'no_pude' }[]
  perfil: { nivel: 'basico' | 'intermedio' | 'detallado'; conEjemplos: boolean; pasoAPaso: boolean }
  pregunta: string
}

export interface RespuestaAcompanante {
  respuesta: string
  derivar: Derivar
}

export interface AgenteAcompanante {
  responder(entrada: EntradaAcompanante): Promise<RespuestaAcompanante>
}

const URGENTE =
  /se (golpea|pega|muerde|lastima|corta|hace daño)|autolesi|quiere morir|suicid|convuls|no respira|se ahog|desmay|inconscien|sangr|se escap|se perdi/i
const CLINICO = /medicament|remedio|pastilla|dosis|jarabe|\bmg\b|diagn[oó]stic|neur[oó]log|psiquiatr|tratamiento|f[aá]rmaco/i

/** 'urgente', 'clinico' o null. Se revisa antes de llamar al agente. */
export function riesgo(pregunta: string): 'urgente' | 'clinico' | null {
  if (URGENTE.test(pregunta)) return 'urgente'
  if (CLINICO.test(pregunta)) return 'clinico'
  return null
}

export function respuestaFija(inicial: string, tipo: 'urgente' | 'clinico'): RespuestaAcompanante {
  return tipo === 'urgente'
    ? {
        respuesta: `Si ${inicial} está en peligro o se está haciendo daño, deténgase y cuídelo primero. Toque «Necesito ayuda ahora» para avisar a su terapeuta. Si es una emergencia, llame al 131 (SAMU).`,
        derivar: 'urgente',
      }
    : {
        respuesta:
          'Las preguntas sobre medicamentos, diagnósticos o tratamientos las responde el equipo de salud, no este asistente. Envíe su pregunta a su terapeuta para que la revise con el equipo.',
        derivar: 'terapeuta',
      }
}

/** Si el agente no responde: la duda no se pierde, se ofrece enviarla a la terapeuta. */
export const SIN_AGENTE: RespuestaAcompanante = {
  respuesta: 'Ahora no podemos responder su pregunta. Puede enviarla a su terapeuta y ella le responderá.',
  derivar: 'terapeuta',
}

/** Versión simulada (sin modelo de lenguaje): respuestas armadas solo con la tarea. */
export const acompananteSimulado: AgenteAcompanante = {
  async responder(e) {
    const tipo = riesgo(e.pregunta)
    if (tipo) return respuestaFija(e.nino.inicial, tipo)
    const { tarea: t, nino } = e
    const q = e.pregunta.toLowerCase()
    if (/no quiere|se niega|frustr|enoj|llor|aburr|rabia|pataleta/.test(q))
      return {
        respuesta: `Si a ${nino.inicial} le cuesta hoy, pruebe una versión más corta: haga solo el primer paso («${t.pasos[0]!.replace(/[.\s]+$/, '')}») y termine antes de que se frustre. También puede intentarlo en otro momento del día, cuando ambos estén tranquilos. Lo importante es que termine con una experiencia buena.`,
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
      return { respuesta: `Dura ${t.duracionMin} minutos como máximo. Si ${nino.inicial} se cansa antes, puede terminar ahí: también cuenta.`, derivar: 'no' }
    if (/cu[aá]ndo|hora|momento/.test(q))
      return { respuesta: `Se sugiere hacerla ${t.momento}. Si ese momento no le acomoda, elija otro en que ambos estén tranquilos.`, derivar: 'no' }
    const pasos = t.pasos.map((p, i) => `${i + 1}. ${p}`).join(' ')
    return {
      respuesta: `Esta tarea busca: ${t.proposito} Los pasos son: ${pasos} Si su duda es otra, envíela a su terapeuta.`.slice(0, MAX_RESPUESTA),
      derivar: 'terapeuta',
    }
  },
}
