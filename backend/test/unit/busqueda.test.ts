import { describe, expect, it } from 'vitest'
import { normalizarPregunta, seleccionarRegistros } from '../../src/modulos/busqueda/busqueda.ts'

const r = (id: string, tipo: string) => ({ id, tipo })
// Del más reciente al más antiguo, como los entrega la consulta.
const REGISTROS = [r('s1', 'sesion'), r('e1', 'observacion_escolar'), r('s2', 'sesion'), r('h1', 'indicacion_salud'), r('s3', 'sesion'), r('s4', 'sesion'), r('e2', 'observacion_escolar'), r('h2', 'indicacion_salud'), r('s5', 'sesion')]
const ids = (xs: { id: string }[]) => xs.map((x) => x.id)

describe('selección de registros para el Analista', () => {
  it('sin coincidencias entrega los más recientes de cada tipo y toda la salud', () => {
    expect(ids(seleccionarRegistros(REGISTROS, new Map()))).toEqual(['s1', 'e1', 's2', 'h1', 'e2', 'h2'])
  })

  it('suma los relevantes aunque sean antiguos y conserva el orden por fecha', () => {
    expect(ids(seleccionarRegistros(REGISTROS, new Map([['s5', 0.4], ['s3', 0.1]])))).toEqual(['s1', 'e1', 's2', 'h1', 's3', 'e2', 'h2', 's5'])
  })

  it('respeta el máximo de relevantes, de mayor a menor rango', () => {
    const opciones = { relevantes: 1, recientesPorTipo: 0, siempre: [] }
    expect(ids(seleccionarRegistros(REGISTROS, new Map([['s3', 0.1], ['s5', 0.9]]), opciones))).toEqual(['s5'])
  })

  it('ignora rangos de registros que no se le entregaron (otro plan u otra fuente)', () => {
    const opciones = { relevantes: 5, recientesPorTipo: 0, siempre: [] }
    expect(ids(seleccionarRegistros(REGISTROS, new Map([['ajeno', 9], ['s4', 0.2]]), opciones))).toEqual(['s4'])
  })

  it('normaliza la pregunta para el analizador', () => {
    expect(normalizarPregunta('¿Cómo le va en el aula, después del recreo?')).toBe('Cómo le va en el aula después del recreo')
    expect(normalizarPregunta(' ¿? ')).toBe('')
  })
})
