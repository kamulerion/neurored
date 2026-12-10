/** La encuesta se puede posponer desde el inicio: vuelve a aparecer pasados estos días. */
export const DIAS_POSPONER = 7
const CLAVE_POSPUESTA = 'neurored:encuesta-pospuesta'

/** ¿La persona tocó "Ahora no" hace menos de 7 días? Se guarda solo en este dispositivo. */
export function encuestaPospuesta(hoy = new Date()): boolean {
  const v = localStorage.getItem(CLAVE_POSPUESTA)
  if (!v) return false
  const dias = (hoy.getTime() - new Date(v).getTime()) / 86_400_000
  return dias >= 0 && dias < DIAS_POSPONER
}

export function posponerEncuesta(hoy = new Date()) {
  localStorage.setItem(CLAVE_POSPUESTA, hoy.toISOString())
}
