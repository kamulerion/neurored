import type * as M from '../mock/admin'
import type { Disciplina } from '../types'
import { get, post, seg } from './cliente'
import type { Servicios } from './servicios'

/**
 * Administración (F01–F07) sobre `/api/admin`. Mismas firmas que `../mock/admin`. Los indicadores
 * llegan ya sumados desde la API (ningún grupo de menos de 5 familias trae cifras).
 */

const A = '/api/admin'

type R<K extends keyof Servicios<typeof M>> = Awaited<ReturnType<Servicios<typeof M>[K]>>

export const admin: Servicios<typeof M> = {
  impacto: (periodo: M.PeriodoImpacto = 'mes') => get<R<'impacto'>>(`${A}/impacto?periodo=${seg(periodo)}`),
  impactoDisciplina: (id: string, periodo: M.PeriodoImpacto = 'mes') =>
    get<R<'impactoDisciplina'>>(`${A}/impacto/${seg(id)}?periodo=${seg(periodo)}`),
  reporte: () => get<R<'reporte'>>(`${A}/reporte`),
  equipo: () => get<R<'equipo'>>(`${A}/equipo`),
  cuentaEquipo: (id: string) => get<R<'cuentaEquipo'>>(`${A}/equipo/${seg(id)}`),
  crearTerapeuta: (d: M.DatosTerapeuta) => post<R<'crearTerapeuta'>>(`${A}/equipo`, d),
  cambiarDisciplina: (id: string, disciplina: Disciplina) => post(`${A}/equipo/${seg(id)}/disciplina`, { disciplina }),
  cambiarEstado: (id: string, activo: boolean) => post(`${A}/equipo/${seg(id)}/estado`, { activo }),
  personas: () => get<R<'personas'>>(`${A}/personas`),
  persona: (id: string) => get<R<'persona'>>(`${A}/personas/${seg(id)}`),
  crearPersona: (d: M.DatosPersona) => post<R<'crearPersona'>>(`${A}/personas`, d),
  actualizarPersona: (id: string, d: M.DatosPersonaCambio) => post<R<'actualizarPersona'>>(`${A}/personas/${seg(id)}/datos`, d),
  cambiarEstadoPersona: (id: string, activo: boolean) => post(`${A}/personas/${seg(id)}/estado`, { activo }),
  ninos: () => get<R<'ninos'>>(`${A}/ninos`),
  nino: (id: string) => get<R<'nino'>>(`${A}/ninos/${seg(id)}`),
  crearNino: (d: M.DatosNino) => post<R<'crearNino'>>(`${A}/ninos`, d),
  actualizarNino: (id: string, d: M.DatosNinoCambio) => post<R<'actualizarNino'>>(`${A}/ninos/${seg(id)}/datos`, d),
  vincular: (ninoId: string, d: M.DatosVinculo) => post<R<'vincular'>>(`${A}/ninos/${seg(ninoId)}/vinculos`, d),
  desvincular: (ninoId: string, usuarioId: string) => post<R<'desvincular'>>(`${A}/ninos/${seg(ninoId)}/vinculos/${seg(usuarioId)}/quitar`),
  otorgarConsentimiento: (ninoId: string, d: M.DatosConsentimiento) => post<R<'otorgarConsentimiento'>>(`${A}/ninos/${seg(ninoId)}/consentimientos`, d),
  revocarConsentimiento: (ninoId: string, id: string) => post(`${A}/ninos/${seg(ninoId)}/consentimientos/${seg(id)}/revocar`),
  autorizarConsentimiento: (ninoId: string, id: string) => post(`${A}/ninos/${seg(ninoId)}/consentimientos/${seg(id)}/autorizar`),
  cuenta: () => get<R<'cuenta'>>(`${A}/cuenta`),
}
