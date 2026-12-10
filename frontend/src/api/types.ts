/**
 * Tipos del dominio. Los nombres siguen el diagrama de clases del Informe 2
 * (Usuario, Vinculo, Consentimiento, PlanTerapeutico, Estrategia, Propuesta,
 * Traduccion, TareaHogar, Registro, Alerta) para que el backend y el frontend
 * hablen el mismo idioma. Las fechas van en ISO 8601 ("2026-11-24" o con hora).
 */

export type Rol = 'cuidador' | 'terapeuta' | 'docente' | 'salud' | 'admin'

export type Disciplina =
  | 'terapia_ocupacional'
  | 'fonoaudiologia'
  | 'psicologia'
  | 'neurociencias'
  | 'equinoterapia'
  | 'psicopedagogia'

export interface Usuario {
  id: string
  rol: Rol
  /** Nombre visible completo, por ejemplo "Marcela P.". */
  nombre: string
  /** Nombre corto para saludos, por ejemplo "Marcela". */
  nombreCorto: string
  iniciales: string
  email: string
  telefono?: string
  /** Terapeutas, administración y salud usan verificación en 2 pasos (RF01). */
  requiere2Pasos: boolean
  disciplina?: Disciplina
  /** Cargo que acompaña al nombre ("Profesor PIE", "Neuróloga"). */
  cargo?: string
  /** Colegio o centro de salud ("Colegio Los Aromos"). */
  institucion?: string
  /** false: cuenta desactivada por administración (no puede ingresar). Por omisión, activa. */
  activo?: boolean
  /** false: aún no configura la verificación en 2 pasos (cuenta recién creada). */
  dosPasosActiva?: boolean
  /** Último ingreso, "AAAA-MM-DDTHH:mm". */
  ultimoIngreso?: string
  /** Terapeutas: niños y niñas a cargo (dato agregado que ve administración, F04). */
  ninosACargo?: number
}

/** Niño o niña. En el MVP solo se guarda un código y la inicial, nunca el nombre completo. */
export interface Nino {
  id: string
  /** Código de la ficha ("NR-0142"). */
  codigo: string
  inicial: string
  edad: number
  /** Disciplinas del equipo que lo atiende. */
  equipo: Disciplina[]
  /** Curso en el colegio ("3° básico"), para la vista docente. */
  curso?: string
}

export interface Vinculo {
  usuarioId: string
  ninoId: string
  vigente: boolean
  /** Para la familia: "Madre y representante legal". */
  parentesco?: string
  /** Solo una persona cuidadora puede ser representante legal. */
  esRepresentante?: boolean
}

export type ActorConsentimiento = 'terapeuta' | 'escuela' | 'salud'

export interface Consentimiento {
  id: string
  ninoId: string
  actor: ActorConsentimiento
  /** Persona que recibe el acceso. Sin persona: el tipo de profesional aún no está asignado. */
  usuarioId?: string
  /** Rótulo cuando no hay persona asignada ("Psiquiatra"). */
  especialidad?: string
  /** Qué puede ver, en palabras simples. */
  alcance: string
  vigenteHasta?: string
  /** null: nunca se autorizó. */
  otorgadoEn: string | null
  revocadoEn: string | null
}

export type EstadoRevision = 'pendiente' | 'aprobada' | 'rechazada'

export interface Estrategia {
  id: string
  ninoId: string
  disciplina: Disciplina
  titulo: string
  descripcion: string
  activa: boolean
}

/** Registro del equipo, la escuela o salud que el Analista puede citar. */
export interface FuenteCitada {
  tipo: 'sesion' | 'hogar' | 'escuela' | 'salud'
  /** Id del registro citado. */
  id: string
  /** "Sesión TO · 21/11". */
  titulo: string
  /** Frase citada o resumen ("Funcionó 2 de 3 días"). */
  fragmento: string
}

export type MotivoRechazo = 'no_calza' | 'faltan_datos' | 'contradice' | 'otro'

/** Lo que el Agente Traductor prepara cuando se aprueba una propuesta. */
export interface BorradorFamilia {
  resumen: string
  loQueVimos: string
  loQueVamosAProbar: string
  comoAyudarEnCasa: string
}

/** Propuesta del Agente Analista (C09–C12). Nada cambia en el plan hasta que la terapeuta la aprueba. */
export interface Propuesta {
  id: string
  ninoId: string
  /** Pregunta de la terapeuta que la originó. */
  pregunta: string
  titulo: string
  detalle: string
  /** "Por qué lo propone". */
  porQue: string
  fuentes: FuenteCitada[]
  estrategiaId?: string
  disciplina: Disciplina
  /** Versión clara y tarea que se crearán al aprobar. */
  paraFamilia: BorradorFamilia
  tarea?: TareaPropuesta
  aula?: { titulo: string; descripcion: string; queObservar: string }
  estado: EstadoRevision
  creadaEn: string
  decididaPor?: string
  decididaEn?: string
  motivoRechazo?: MotivoRechazo
  comentarioRechazo?: string
}

export type NivelLectura = 'basico' | 'intermedio' | 'detallado'

/** Informe en lenguaje claro para la familia (B10), traducido por el Agente y aprobado por la terapeuta (C13). */
export interface Traduccion {
  id: string
  ninoId: string
  disciplina: Disciplina
  periodoDesde: string
  periodoHasta: string
  /** "Lo que trabajamos esta semana". */
  titulo: string
  /** Resumen corto para la tarjeta de inicio (B01). */
  resumen: string
  loQueVimos: string
  loQueVamosAProbar: string
  comoAyudarEnCasa: string
  /** Texto técnico del equipo; las palabras del glosario van como [[texto|id]]. */
  textoOriginal: string
  terminosGlosario: string[]
  /** Tarea para la casa que nace de este informe (al aprobarlo). */
  tareaId?: string
  /** Tarea que se creará al aprobar (C13, "Tarea para el hogar que se creará"). */
  tareaPropuesta?: TareaPropuesta
  /** Pares "original → versión clara" para comparar términos (C13). */
  comparacion: { original: string; claro: string }[]
  /** Registros en que se basa ("Sesión TO 21/11"). */
  fuentes: string[]
  /** Propuesta aprobada que la originó. */
  propuestaId?: string
  /** Cuántas veces se pidió otra versión al Agente Traductor. */
  version: number
  editadaPorTerapeuta?: boolean
  nivel: NivelLectura
  estado: EstadoRevision
  creadaEn: string
  aprobadaPor?: string
  aprobadaEn?: string
  leidaPorFamilia: boolean
}

export type ResultadoTarea = 'funciono' | 'no_funciono' | 'no_pude'

export type IconoContenido = 'movimiento' | 'imagenes' | 'rutina'

/** Tarea para la casa, nacida de una estrategia aprobada (RF07). */
export interface TareaHogar {
  id: string
  ninoId: string
  estrategiaId: string
  titulo: string
  /** Cuándo hacerla: "antes de las tareas". */
  momento: string
  /** Para qué sirve, en palabras simples. */
  proposito: string
  /** Minutos; nunca más de 15 (RNF08). */
  duracionMin: number
  materiales: string[]
  pasos: string[]
  /** Días a la semana que se pide hacerla. */
  diasPorSemana: number
  /** Días de la semana (0 = domingo) en que toca. */
  diasSemana: number[]
  terminosGlosario: string[]
  icono: IconoContenido
  aprobadaPor: string
  aprobadaEn: string
  activa: boolean
}

/** Datos de una tarea antes de aprobarse (sin id ni aprobación). */
export type TareaPropuesta = Pick<
  TareaHogar,
  | 'estrategiaId'
  | 'titulo'
  | 'momento'
  | 'proposito'
  | 'duracionMin'
  | 'materiales'
  | 'pasos'
  | 'diasPorSemana'
  | 'diasSemana'
  | 'terminosGlosario'
  | 'icono'
>

/** Lo que la familia marca después de hacer (o intentar) la tarea (B06–B08). */
export interface RegistroHogar {
  id: string
  tareaId: string
  ninoId: string
  autorId: string
  /** Día al que corresponde. */
  fecha: string
  resultado: ResultadoTarea
  observacion?: string
  creadoEn: string
  vistoPorTerapeuta: boolean
}

export interface Objetivo {
  id: string
  ninoId: string
  titulo: string
  metaDias: number
  diasLogrados: number
  /** Escala de logro GAS (-2 a +2). */
  gas?: number
  /** Fecha de la próxima revisión. */
  revision?: string
}

export interface Sesion {
  id: string
  ninoId: string
  terapeutaId: string
  disciplina: Disciplina
  /** Fecha y hora local, "2026-11-26T10:00". */
  inicio: string
}

/** Registro del equipo (sesión), de la escuela (observación) o de salud (indicación). Los del hogar son RegistroHogar. */
export interface Registro {
  id: string
  ninoId: string
  tipo: 'sesion' | 'observacion_escolar' | 'indicacion_salud'
  autorId: string
  disciplina?: Disciplina
  /** "AAAA-MM-DDTHH:mm". */
  fecha: string
  /** "Pausas propioceptivas", "Observación del aula". */
  titulo: string
  detalle: string
  objetivoId?: string
  estrategiaId?: string
  /** Recomendación para la casa (C07); la familia solo la ve después de aprobarse. */
  recomendacionCasa?: string
  /** Indicaciones de salud: visibles para la familia solo después de la revisión de la terapeuta (C18). */
  visibleFamilia?: boolean
  vistoPorTerapeuta: boolean
  /** Observación del aula (D03). */
  participacion?: Participacion
  apoyos?: string[]
  /** Comentario opcional del docente para el equipo. */
  comentario?: string
  orientacionId?: string
  /** Indicación de salud (E03). */
  tipoIndicacion?: TipoIndicacion
  vigenteDesde?: string
  proximoControl?: string
}

export type Participacion = 'baja' | 'media' | 'alta'

export type TipoIndicacion = 'medicacion' | 'control' | 'recomendacion'

export type OrigenAlerta = 'familia_urgencia' | 'familia_duda' | 'familia_permiso' | 'conflicto'

/** Conflicto que detecta el Orquestador entre una indicación y una estrategia activa (C18). */
export interface Conflicto {
  registroId: string
  /** "Indicación de salud · Dra. Soto". */
  fuente: string
  indicacion: string
  estrategiaId: string
  estrategia: string
  sugerencia: string
  /** Para "Hablar con la Dra. Soto". */
  contactoId: string
}

export interface Alerta {
  id: string
  ninoId: string
  origen: OrigenAlerta
  titulo: string
  detalle: string
  urgente: boolean
  creadaEn: string
  revisada: boolean
  revisadaEn?: string
  /** Qué se decidió al revisarla. */
  resolucion?: string
  conflicto?: Conflicto
}

/** Orientación para el aula (C16): versión sin diagnósticos ni medicación para el docente. */
export interface OrientacionAula {
  id: string
  ninoId: string
  docenteId: string
  propuestaId?: string
  titulo: string
  descripcion: string
  queObservar: string
  estado: EstadoRevision
  creadaEn: string
  version: number
  aprobadaPor?: string
  aprobadaEn?: string
  /** Minutos que toma en el aula (chip "1 minuto", D02). */
  duracionMin?: number
  /** El docente ya la abrió (chip "Nueva", D01). */
  vistaPorDocente?: boolean
}

/** Auditoría de la ficha (C06): cada cambio queda con autor y fecha. */
export interface EventoHistorial {
  id: string
  ninoId: string
  fecha: string
  /** "Daniela M.", "Agente Analista". */
  autor: string
  accion: string
  detalle?: string
}

export interface TerminoGlosario {
  id: string
  termino: string
  /** Explicación corta para la lista (B15). */
  corta: string
  /** Explicación completa (B11). */
  explicacion: string
  ejemplo?: string
}

export interface Capsula {
  id: string
  titulo: string
  duracionMin: number
  disciplina: Disciplina
  parrafos: string[]
  icono: IconoContenido
  revisadaPor: string
  recomendada: boolean
}

export type OpinionCapsula = 'si' | 'a_medias' | 'no'

export interface PerfilLectura {
  nivel: NivelLectura
  conEjemplos: boolean
  pasoAPaso: boolean
  conImagenes: boolean
  minutosSemana: 5 | 15 | 30
}

export type TemaDuda = 'tarea' | 'informe' | 'otro'

export interface Duda {
  id: string
  ninoId: string
  autorId: string
  tema: TemaDuda
  texto: string
  creadaEn: string
  respondida: boolean
}
