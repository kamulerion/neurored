import * as httpAdmin from './http/admin'
import * as httpAuth from './http/auth'
import * as httpDocente from './http/docente'
import * as httpFamilia from './http/familia'
import * as httpSalud from './http/salud'
import type { Servicios } from './http/servicios'
import * as httpTerapeuta from './http/terapeuta'
import * as mockAdmin from './mock/admin'
import * as mockAuth from './mock/auth'
import * as mockDocente from './mock/docente'
import * as mockFamilia from './mock/familia'
import * as mockSalud from './mock/salud'
import * as mockTerapeuta from './mock/terapeuta'

/**
 * Punto único de acceso a los datos. Las pantallas importan `api` y nunca saben
 * si hablan con los datos ficticios o con la API de Node.
 *
 * Con `VITE_USE_MOCKS=false` responde la API real (`./http/`, ver backend/README). Los dos lados
 * tienen las mismas firmas: el compilador lo comprueba con los tipos de abajo.
 */
export const usarMocks = import.meta.env.MODE === 'test' || import.meta.env.VITE_USE_MOCKS !== 'false'

interface Api {
  auth: Servicios<typeof mockAuth> & Pick<typeof mockAuth, 'alSesionExpirada'>
  familia: Servicios<typeof mockFamilia>
  terapeuta: Servicios<typeof mockTerapeuta>
  docente: Servicios<typeof mockDocente>
  salud: Servicios<typeof mockSalud>
  admin: Servicios<typeof mockAdmin>
}

const mocks: Api = {
  auth: mockAuth,
  familia: mockFamilia,
  terapeuta: mockTerapeuta,
  docente: mockDocente,
  salud: mockSalud,
  admin: mockAdmin,
}

const http: Api = {
  auth: httpAuth,
  familia: httpFamilia.familia,
  terapeuta: httpTerapeuta,
  docente: httpDocente,
  salud: httpSalud,
  admin: httpAdmin.admin,
}

export const api: Api = usarMocks ? mocks : http

export type * from './mock/familia'
export { LIMITE_TAREAS_SEMANA, MAX_DUDA, MAX_OBSERVACION } from './mock/familia'
export { MAX_PREGUNTA_ACOMPANANTE, MIN_PREGUNTA_ACOMPANANTE } from './mock/acompanante'
export type { DerivarAcompanante, RespuestaAcompanante } from './mock/acompanante'
export type {
  AccionAlerta,
  DatosSesion,
  DetalleAlerta,
  DetalleTraduccion,
  FilaAlerta,
  FilaNino,
  Ficha,
  ItemActividad,
  ItemPendiente,
  ItemRegistro,
  Notificaciones,
  Publicacion,
  ResumenPendientes,
  TipoFuente,
  TipoPendiente,
} from './mock/terapeuta'
export { MAX_PREGUNTA, MAX_RESPUESTA_SESION, MOTIVOS_RECHAZO } from './mock/terapeuta'
export type {
  DatosObservacion,
  DetalleEstudiante,
  EstudianteResumen,
  FilaEstudiante,
  ObservacionDocente,
  OrientacionDocente,
} from './mock/docente'
export { APOYOS_AULA, MAX_COMENTARIO_EQUIPO, MAX_OBSERVACION_AULA, PARTICIPACIONES } from './mock/docente'
export type {
  DatosIndicacion,
  Evolucion,
  FilaIndicacion,
  FilaPaciente,
  HitoEvolucion,
  PeriodoEvolucion,
  ResultadoIndicacion,
} from './mock/salud'
export { MAX_INDICACION, TIPOS_INDICACION } from './mock/salud'
export type {
  DatosConsentimiento,
  DatosNino,
  DatosNinoCambio,
  DatosPersona,
  DatosPersonaCambio,
  DatosTerapeuta,
  DatosVinculo,
  DetalleCuenta,
  DetalleNinoAdmin,
  FilaConsentimientoAdmin,
  FilaDisciplina,
  FilaEquipo,
  FilaNinoAdmin,
  FilaPersona,
  FilaVinculoAdmin,
  Impacto,
  ImpactoGrupo,
  Kpis,
  PeriodoImpacto,
} from './mock/admin'
export { META_TAREAS_PCT, MINIMO_GRUPO } from './mock/admin'

export { ApiError } from './errors'
