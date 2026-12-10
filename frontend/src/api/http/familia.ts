import type * as M from '../mock/familia'
import type { OpinionCapsula, PerfilLectura, ResultadoTarea, TemaDuda } from '../types'
import { get, post, seg } from './cliente'
import type { Servicios } from './servicios'

/** Servicios de la persona cuidadora (B01–B23) sobre `/api/familia`. Mismas firmas que `../mock/familia`. */

const F = '/api/familia'

/** Lo que devuelve el servicio del mock del mismo nombre. */
type R<K extends keyof Servicios<typeof M>> = Awaited<ReturnType<Servicios<typeof M>[K]>>

export const familia: Servicios<typeof M> = {
  inicio: () => get<R<'inicio'>>(`${F}/inicio`),
  tareas: () => get<R<'tareas'>>(`${F}/tareas`),
  tarea: (id: string) => get<R<'tarea'>>(`${F}/tareas/${seg(id)}`),
  registrarTarea: (id: string, datos: { resultado: ResultadoTarea; observacion?: string; fecha?: string }) =>
    post<R<'registrarTarea'>>(`${F}/tareas/${seg(id)}/registros`, datos),
  preguntarAcompanante: (id: string, pregunta: string) => post<R<'preguntarAcompanante'>>(`${F}/tareas/${seg(id)}/acompanante`, { pregunta }),
  informe: (id: string) => get<R<'informe'>>(`${F}/informes/${seg(id)}`),
  glosario: () => get<R<'glosario'>>(`${F}/glosario`),
  termino: (id: string) => get<R<'termino'>>(`${F}/glosario/${seg(id)}`),
  guardarTermino: (id: string) => post(`${F}/glosario/${seg(id)}/guardar`),
  capsulas: () => get<R<'capsulas'>>(`${F}/capsulas`),
  capsula: (id: string) => get<R<'capsula'>>(`${F}/capsulas/${seg(id)}`),
  opinarCapsula: (id: string, opinion: OpinionCapsula) => post(`${F}/capsulas/${seg(id)}/opinion`, { opinion }),
  pedirAyudaUrgente: () => post<R<'pedirAyudaUrgente'>>(`${F}/ayuda/urgente`),
  enviarDuda: (datos: { tema: TemaDuda; texto: string }) => post(`${F}/dudas`, datos),
  responderEncuesta: (datos: { comprension: number; carga: number }) => post<R<'responderEncuesta'>>(`${F}/encuesta`, datos),
  cuenta: () => get<R<'cuenta'>>(`${F}/cuenta`),
  guardarPerfilLectura: (perfil: PerfilLectura) => post(`${F}/perfil-lectura`, perfil),
  permisos: () => get<R<'permisos'>>(`${F}/permisos`),
  revocarPermiso: (id: string) => post<M.Permiso>(`${F}/permisos/${seg(id)}/revocar`),
  autorizarPermiso: (id: string) => post<M.Permiso>(`${F}/permisos/${seg(id)}/autorizar`),
}
