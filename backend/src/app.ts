import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'
import cookie from '@fastify/cookie'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import type { Config } from './config.ts'
import type { Pool } from './db.ts'
import { ApiError } from './errores.ts'
import type { Actor } from './modulos/acceso/repositorio.ts'
import { crearServicioAuth, SESION_MAX_HORAS, type SesionEmitida } from './modulos/auth/servicio.ts'
import { crearServicioCuenta } from './modulos/auth/cuenta.ts'
import { CLAVE_MAX } from './modulos/auth/credenciales.ts'
import { crearServicioAdmin, PERIODOS_IMPACTO } from './modulos/admin/servicio.ts'
import { correoConsola, correoDesactivado, correoSmtp, type Correo } from './modulos/correo/correo.ts'
import { notificarAlertaPorCorreo } from './modulos/alertas/notificar.ts'
import { DURACION_PRE_2_PASOS_S, verificarAcceso } from './modulos/auth/tokens.ts'
import { crearServicioPermisos } from './modulos/familia/permisos.ts'
import {
  crearServicioFamilia,
  MAX_DUDA,
  MAX_OBSERVACION,
  MINUTOS_SEMANA,
  NIVELES,
  OPINIONES,
  RESULTADOS,
  TEMAS_DUDA,
} from './modulos/familia/servicio.ts'
import { analistaSimulado, traductorSimulado, type AgenteAnalista, type AgenteTraductor } from './modulos/agentes/analista.ts'
import { DISCIPLINAS } from './modulos/terapeuta/dto.ts'
import {
  APOYOS_AULA,
  crearServicioDocente,
  MAX_COMENTARIO_EQUIPO,
  MAX_OBSERVACION_AULA,
  PARTICIPACIONES,
} from './modulos/docente/servicio.ts'
import { orquestadorSimulado, type AgenteOrquestador } from './modulos/agentes/orquestador.ts'
import { CLAVE_DESARROLLO, crearCifrador, listaClaves } from './modulos/cifrado/cifrado.ts'
import { acompananteSimulado, MAX_PREGUNTA as MAX_PREGUNTA_FAMILIA, type AgenteAcompanante } from './modulos/agentes/acompanante.ts'
import { crearServicioSalud, MAX_INDICACION, PERIODOS, TIPOS_INDICACION } from './modulos/salud/servicio.ts'
import { crearServicioTerapeuta, MAX_PREGUNTA, MAX_RESPUESTA_SESION, MOTIVOS_RECHAZO, type MotivoRechazo } from './modulos/terapeuta/servicio.ts'

declare module 'fastify' {
  interface FastifyRequest {
    actor?: Actor
  }
}

const COOKIE_RENOVAR = 'nr_renovar'
const COOKIE_2_PASOS = 'nr_2pasos'
const RUTA_AUTH = '/api/auth'

const credenciales = z.object({ email: z.string().trim().email().max(254), clave: z.string().min(1).max(128) })
const codigo = z.object({ codigo: z.string().trim().min(6).max(32) })
const idUuid = z.object({ id: z.string().uuid() })

const fechaDia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const textoFamilia = z.string().trim().min(1).max(1000)
const cuerpoLimite = z.object({ limite: z.number().int().min(1).max(3) })
const cuerpoSesion = z.object({
  fecha: fechaDia,
  disciplina: z.enum(Object.keys(DISCIPLINAS) as [string, ...string[]]),
  objetivoId: z.string().uuid().optional(),
  estrategiaId: z.string().uuid().optional(),
  respuesta: z.string().trim().min(1).max(MAX_RESPUESTA_SESION),
  recomendacionCasa: z.string().trim().max(MAX_RESPUESTA_SESION).optional(),
})
const cuerpoPropuesta = z.object({
  pregunta: z.string().trim().min(1).max(MAX_PREGUNTA),
  fuentes: z.array(z.enum(['sesion', 'hogar', 'escuela', 'salud'])).min(1).max(4),
})
const cuerpoRechazo = z.object({
  motivo: z.enum(Object.keys(MOTIVOS_RECHAZO) as [MotivoRechazo, ...MotivoRechazo[]]),
  comentario: z.string().trim().max(500).optional(),
})
const cuerpoTraduccion = z.object({ resumen: textoFamilia, loQueVimos: textoFamilia, loQueVamosAProbar: textoFamilia, comoAyudarEnCasa: textoFamilia })
const cuerpoAlerta = z.object({ accion: z.enum(['ajustar', 'publicar', 'revisada']) })
const textoAula = z.string().trim().min(1).max(500)
const cuerpoOrientacion = z.object({ titulo: z.string().trim().min(1).max(120), descripcion: textoAula, queObservar: textoAula })
const cuerpoObservacion = z.object({
  participacion: z.enum(PARTICIPACIONES),
  apoyos: z.array(z.enum(APOYOS_AULA)).max(APOYOS_AULA.length).default([]),
  comoSeRegulo: z.string().trim().min(1).max(MAX_OBSERVACION_AULA),
  comentario: z.string().trim().max(MAX_COMENTARIO_EQUIPO).optional(),
})
const cuerpoNotifDocente = z.object({ orientaciones: z.boolean() })
const cuerpoIndicacion = z.object({
  tipo: z.enum(TIPOS_INDICACION),
  detalle: z.string().trim().min(1).max(MAX_INDICACION),
  vigenteDesde: fechaDia,
  proximoControl: fechaDia.optional(),
})
const consultaEvolucion = z.object({ periodo: z.enum(PERIODOS).default('30') })
const cuerpoNotifSalud = z.object({ revision: z.boolean() })
const cuerpoNotifTerapeuta = z.object({ propuestas: z.boolean(), alertas: z.boolean(), registros: z.boolean() })
// Glosario y cápsulas usan ids legibles ("regulacion", "cap-movimiento"), no uuid.
const idContenido = z.object({ id: z.string().regex(/^[a-z0-9-]{2,40}$/) })
const cuerpoRegistroTarea = z.object({
  resultado: z.enum(RESULTADOS),
  observacion: z.string().trim().max(MAX_OBSERVACION).optional(),
  fecha: fechaDia.optional(),
})
const cuerpoOpinion = z.object({ opinion: z.enum(OPINIONES) })
const cuerpoDuda = z.object({ tema: z.enum(TEMAS_DUDA), texto: z.string().trim().min(1).max(MAX_DUDA) })
const puntaje = z.number().int().min(1).max(5)
const cuerpoEncuesta = z.object({ comprension: puntaje, carga: puntaje })
const cuerpoPregunta = z.object({ pregunta: z.string().max(MAX_PREGUNTA_FAMILIA) })
const cuerpoPerfilLectura = z.object({
  nivel: z.enum(NIVELES),
  conEjemplos: z.boolean(),
  pasoAPaso: z.boolean(),
  conImagenes: z.boolean(),
  minutosSemana: z.union([z.literal(MINUTOS_SEMANA[0]), z.literal(MINUTOS_SEMANA[1]), z.literal(MINUTOS_SEMANA[2])]),
})

const disciplina = z.enum(Object.keys(DISCIPLINAS) as [string, ...string[]])
const consultaImpacto = z.object({ periodo: z.enum(PERIODOS_IMPACTO).default('mes') })
const idGrupoImpacto = z.object({ id: z.union([disciplina, z.literal('otras')]) })
const cuerpoTerapeuta = z.object({ nombre: z.string().trim().min(2).max(80), email: z.string().trim().email().max(254), disciplina })
const cuerpoDisciplina = z.object({ disciplina })
const cuerpoEstado = z.object({ activo: z.boolean() })
const rolPersona = z.enum(['cuidador', 'terapeuta', 'docente', 'salud', 'admin'])
const cuerpoPersona = z.object({
  rol: rolPersona,
  nombre: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(254),
  telefono: z.string().trim().max(30).optional(),
  disciplina: disciplina.optional(),
  cargo: z.string().trim().max(80).optional(),
  institucion: z.string().trim().max(120).optional(),
})
const cuerpoPersonaCambio = z.object({
  nombre: z.string().trim().min(2).max(80).optional(),
  telefono: z.string().trim().max(30).optional(),
  disciplina: disciplina.optional(),
  cargo: z.string().trim().max(80).optional(),
  institucion: z.string().trim().max(120).optional(),
})
const cuerpoNino = z.object({
  codigo: z.string().trim().regex(/^NR-[0-9]{3,6}$/, 'Código de ficha'),
  inicial: z.string().trim().min(1).max(4),
  edad: z.number().int().min(0).max(18),
  curso: z.string().trim().max(40).optional(),
  equipo: z.array(disciplina).max(6).default([]),
})
const cuerpoNinoCambio = cuerpoNino.omit({ codigo: true })
const cuerpoVinculo = z.object({
  usuarioId: z.string().uuid(),
  parentesco: z.string().trim().max(80).optional(),
  esRepresentante: z.boolean().default(false),
})
const actorConsentimiento = z.enum(['terapeuta', 'escuela', 'salud'])
const cuerpoConsentimiento = z.object({
  actor: actorConsentimiento,
  usuarioId: z.string().uuid(),
  alcance: z.string().trim().min(5).max(500),
  vigenteHasta: fechaDia.optional(),
})
const cuerpoRecuperar = z.object({ email: z.string().trim().email().max(254) })
const tokenEnlace = z.string().regex(/^[A-Za-z0-9_-]{40,60}$/)
const cuerpoEnlace = z.object({ token: tokenEnlace })
const cuerpoClave = z.object({ token: tokenEnlace, clave: z.string().max(CLAVE_MAX) })
const cuerpoActivar2Pasos = z.object({ enrolamiento: z.string().min(20).max(2000), codigo: z.string().trim().regex(/^\d{6}$/) })

export interface OpcionesApp {
  /** Peticiones por minuto e IP a las rutas de autenticación (10 por omisión). */
  limiteAuthPorMinuto?: number
  /** Límite general por IP y minuto. 0 lo desactiva (solo para la prueba de carga local). */
  limiteGlobalPorMinuto?: number
  /** Agente Analista; por omisión, el simulado (sin modelo de lenguaje). */
  analista?: AgenteAnalista
  /** Agente Traductor; por omisión, el simulado. */
  traductor?: AgenteTraductor
  /** Agente Orquestador; por omisión, el simulado. */
  orquestador?: AgenteOrquestador
  /** Agente Acompañante; por omisión, el simulado. */
  acompanante?: AgenteAcompanante
  /** Correo saliente; por omisión, según CORREO_MODO (consola fuera de producción). */
  correo?: Correo
}

export function construirApp(
  config: Pick<Config, 'JWT_SECRETO' | 'FRONTEND_ORIGEN' | 'PRODUCCION'> & Partial<
    Pick<
      Config,
      'APP_URL' | 'CORREO_MODO' | 'CLAVE_CIFRADO' | 'CLAVES_CIFRADO_ANTERIORES' | 'PROXY_CONFIABLE' | 'SMTP_HOST' | 'SMTP_PUERTO' | 'SMTP_USUARIO' | 'SMTP_CLAVE' | 'CORREO_REMITENTE'
    >
  >,
  pool: Pool,
  opciones: OpcionesApp = {},
): FastifyInstance {
  const app = Fastify({
    logger: { level: config.PRODUCCION ? 'info' : 'warn', redact: ['req.headers.authorization', 'req.headers.cookie'] },
    // Solo el proxy propio agrega X-Forwarded-For: el local por omisión, o la red de compose.yaml.
    trustProxy: config.PROXY_CONFIABLE ?? 'loopback',
    bodyLimit: 64 * 1024,
    genReqId: () => randomUUID(),
  })

  const auth = crearServicioAuth(pool, config.JWT_SECRETO)
  const modoCorreo = config.CORREO_MODO ?? (config.PRODUCCION ? 'desactivado' : 'consola')
  const smtp =
    !opciones.correo && modoCorreo === 'smtp'
      ? correoSmtp({
          host: config.SMTP_HOST!,
          puerto: config.SMTP_PUERTO ?? 587,
          usuario: config.SMTP_USUARIO,
          clave: config.SMTP_CLAVE,
          remitente: config.CORREO_REMITENTE!,
        })
      : null
  const correo = opciones.correo ?? smtp ?? (modoCorreo === 'consola' ? correoConsola : correoDesactivado)
  const urlApp = (config.APP_URL ?? config.FRONTEND_ORIGEN).replace(/\/$/, '')
  const notificarAlerta = (planId: string) => {
    void notificarAlertaPorCorreo(pool, correo, urlApp, planId)
  }
  const cuentas = crearServicioCuenta(pool, config.JWT_SECRETO, correo, urlApp)
  const admin = crearServicioAdmin(pool, cuentas)
  const permisos = crearServicioPermisos(pool, notificarAlerta)
  const familia = crearServicioFamilia(pool, opciones.acompanante ?? acompananteSimulado, notificarAlerta)
  const docente = crearServicioDocente(pool)
  if (config.PRODUCCION && !config.CLAVE_CIFRADO) throw new Error('En producción CLAVE_CIFRADO es obligatoria')
  const cifrador = crearCifrador(config.CLAVE_CIFRADO ?? CLAVE_DESARROLLO, listaClaves(config.CLAVES_CIFRADO_ANTERIORES))
  const salud = crearServicioSalud(pool, opciones.orquestador ?? orquestadorSimulado, cifrador, notificarAlerta)
  const terapeuta = crearServicioTerapeuta(pool, opciones.analista ?? analistaSimulado, opciones.traductor ?? traductorSimulado, cifrador)

  void app.register(helmet, {
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    hsts: config.PRODUCCION,
  })
  void app.register(cookie)
  const limiteGlobal = opciones.limiteGlobalPorMinuto ?? 120
  if (limiteGlobal > 0) void app.register(rateLimit, { max: limiteGlobal, timeWindow: '1 minute' })

  const opcionesCookie = (maxAgeS: number) => ({
    httpOnly: true,
    secure: config.PRODUCCION,
    sameSite: 'strict' as const,
    path: RUTA_AUTH,
    maxAge: maxAgeS,
  })

  // ---------- Manejo centralizado de errores: mensajes genéricos y código de seguimiento ----------

  app.setErrorHandler((error: unknown, req, reply) => {
    if (error instanceof ApiError) {
      return reply.status(error.estadoHttp).send({ error: error.codigo, detalle: error.detalle, seguimiento: req.id })
    }
    if (error instanceof z.ZodError) {
      return reply.status(400).send({
        error: 'datos_invalidos',
        detalle: { campos: error.issues.map((i) => i.path.join('.')) },
        seguimiento: req.id,
      })
    }
    const e = error as { statusCode?: number }
    if (e.statusCode === 429) return reply.status(429).send({ error: 'demasiadas_solicitudes', seguimiento: req.id })
    if (e.statusCode && e.statusCode < 500) return reply.status(e.statusCode).send({ error: 'datos_invalidos', seguimiento: req.id })
    req.log.error({ err: error }, 'error no controlado')
    return reply.status(500).send({ error: 'desconocido', seguimiento: req.id })
  })

  app.setNotFoundHandler((req, reply) => reply.status(404).send({ error: 'no_encontrado', seguimiento: req.id }))

  // ---------- Defensa CSRF: toda petición que cambia algo debe venir del frontend ----------

  app.addHook('onRequest', async (req) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return
    const origen = req.headers.origin
    const sitio = req.headers['sec-fetch-site']
    const permitido = origen ? origen === config.FRONTEND_ORIGEN : sitio === undefined || sitio === 'same-origin'
    if (!permitido) throw new ApiError('sin_permiso')
  })

  // ---------- Autenticación ----------

  async function exigirSesion(req: FastifyRequest): Promise<void> {
    const h = req.headers.authorization
    if (!h?.startsWith('Bearer ')) throw new ApiError('sesion_expirada')
    const claims = await verificarAcceso(h.slice(7), config.JWT_SECRETO)
    // Rol y estado se releen de la base: una cuenta desactivada pierde el acceso de inmediato.
    const u = await auth.usuarioActivo(claims.sub)
    req.actor = { id: u.id, rol: u.rol, activo: u.activo }
  }

  function entregarSesion(reply: FastifyReply, s: SesionEmitida) {
    reply.setCookie(COOKIE_RENOVAR, s.renovacion, opcionesCookie(SESION_MAX_HORAS * 3600))
    reply.clearCookie(COOKIE_2_PASOS, { path: RUTA_AUTH })
    return { usuario: s.usuario, requiere2Pasos: false, accessToken: s.accessToken }
  }

  const limiteAuth = { config: { rateLimit: { max: opciones.limiteAuthPorMinuto ?? 10, timeWindow: '1 minute' } } }

  app.get('/api/salud', async () => ({ ok: true }))

  app.post(`${RUTA_AUTH}/ingresar`, limiteAuth, async (req, reply) => {
    const { email, clave } = credenciales.parse(req.body)
    const r = await auth.iniciarSesion(email, clave, req.ip)
    if (r.requiere2Pasos) {
      reply.setCookie(COOKIE_2_PASOS, r.pre2Pasos, opcionesCookie(DURACION_PRE_2_PASOS_S))
      return { usuario: r.usuario, requiere2Pasos: true }
    }
    return entregarSesion(reply, r.sesion)
  })

  app.post(`${RUTA_AUTH}/verificar`, limiteAuth, async (req, reply) => {
    const pre = req.cookies[COOKIE_2_PASOS]
    if (!pre) throw new ApiError('sesion_expirada')
    const s = await auth.verificarCodigo(pre, codigo.parse(req.body).codigo, req.ip)
    return entregarSesion(reply, s)
  })

  app.post(`${RUTA_AUTH}/renovar`, limiteAuth, async (req, reply) => {
    const token = req.cookies[COOKIE_RENOVAR]
    if (!token) throw new ApiError('sesion_expirada')
    try {
      return entregarSesion(reply, await auth.renovar(token))
    } catch (e) {
      reply.clearCookie(COOKIE_RENOVAR, { path: RUTA_AUTH })
      throw e
    }
  })

  app.post(`${RUTA_AUTH}/salir`, async (req, reply) => {
    let usuarioId: string | null = null
    try {
      await exigirSesion(req)
      usuarioId = req.actor!.id
    } catch {
      // Salir siempre funciona, aunque el token de acceso ya haya vencido.
    }
    await auth.cerrarSesion(req.cookies[COOKIE_RENOVAR], usuarioId)
    reply.clearCookie(COOKIE_RENOVAR, { path: RUTA_AUTH })
    reply.clearCookie(COOKIE_2_PASOS, { path: RUTA_AUTH })
    return reply.status(204).send()
  })

  // A06 · Recuperar la contraseña y primer ingreso de una cuenta creada por administración (F05).
  app.post(`${RUTA_AUTH}/recuperar`, limiteAuth, async (req, reply) => {
    await cuentas.solicitarRecuperacion(cuerpoRecuperar.parse(req.body).email, req.ip)
    return reply.status(204).send()
  })
  app.post(`${RUTA_AUTH}/enlace`, limiteAuth, async (req) => cuentas.enlace(cuerpoEnlace.parse(req.body).token))
  app.post(`${RUTA_AUTH}/clave`, limiteAuth, async (req) => {
    const { token, clave } = cuerpoClave.parse(req.body)
    return cuentas.cambiarClave(token, clave, req.ip)
  })
  app.post(`${RUTA_AUTH}/2pasos/activar`, limiteAuth, async (req) => {
    const { enrolamiento, codigo } = cuerpoActivar2Pasos.parse(req.body)
    return cuentas.activarDosPasos(enrolamiento, codigo, req.ip)
  })

  // ---------- Rutas con sesión: cada una declara su rol; lo no declarado no existe ----------

  app.register(async (privado) => {
    privado.addHook('onRequest', exigirSesion)

    privado.get('/api/yo', async (req) => auth.usuarioActivo(req.actor!.id))

    // HU09 · Consentimientos (persona cuidadora que es representante legal).
    privado.get('/api/familia/permisos', async (req) => permisos.listar(req.actor!))
    privado.post('/api/familia/permisos/:id/revocar', async (req) => permisos.revocar(req.actor!, idUuid.parse(req.params).id))
    privado.post('/api/familia/permisos/:id/autorizar', async (req) => permisos.autorizar(req.actor!, idUuid.parse(req.params).id))

    // B01–B23 · Familia: lo aprobado por la terapeuta para la casa, el registro de tareas y la ayuda.
    const F = '/api/familia'
    const idC = (req: FastifyRequest) => idContenido.parse(req.params).id
    const idU = (req: FastifyRequest) => idUuid.parse(req.params).id
    privado.get(`${F}/inicio`, async (req) => familia.inicio(req.actor!))
    privado.get(`${F}/tareas`, async (req) => familia.tareas(req.actor!))
    privado.get(`${F}/tareas/:id`, async (req) => familia.tarea(req.actor!, idU(req)))
    privado.post(`${F}/tareas/:id/registros`, async (req, reply) =>
      reply.status(201).send(await familia.registrarTarea(req.actor!, idU(req), cuerpoRegistroTarea.parse(req.body))),
    )
    // HU05 · Agente Acompañante: cada pregunta llama a un modelo de lenguaje, así que tiene su propio límite.
    privado.post(`${F}/tareas/:id/acompanante`, { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) =>
      familia.preguntarAcompanante(req.actor!, idU(req), cuerpoPregunta.parse(req.body).pregunta),
    )
    privado.get(`${F}/informes/:id`, async (req) => familia.informe(req.actor!, idU(req)))
    privado.get(`${F}/glosario`, async (req) => familia.glosario(req.actor!))
    privado.get(`${F}/glosario/:id`, async (req) => familia.termino(req.actor!, idC(req)))
    privado.post(`${F}/glosario/:id/guardar`, async (req, reply) => {
      await familia.guardarTermino(req.actor!, idC(req))
      return reply.status(204).send()
    })
    privado.get(`${F}/capsulas`, async (req) => familia.capsulas(req.actor!))
    privado.get(`${F}/capsulas/:id`, async (req) => familia.capsula(req.actor!, idC(req)))
    privado.post(`${F}/capsulas/:id/opinion`, async (req, reply) => {
      await familia.opinarCapsula(req.actor!, idC(req), cuerpoOpinion.parse(req.body).opinion)
      return reply.status(204).send()
    })
    privado.post(`${F}/ayuda/urgente`, async (req) => familia.pedirAyudaUrgente(req.actor!))
    privado.post(`${F}/dudas`, async (req, reply) => {
      await familia.enviarDuda(req.actor!, cuerpoDuda.parse(req.body))
      return reply.status(204).send()
    })
    privado.post(`${F}/encuesta`, async (req, reply) =>
      reply.status(201).send(await familia.responderEncuesta(req.actor!, cuerpoEncuesta.parse(req.body))),
    )
    privado.get(`${F}/cuenta`, async (req) => familia.cuenta(req.actor!))
    privado.post(`${F}/perfil-lectura`, async (req, reply) => {
      await familia.guardarPerfilLectura(req.actor!, cuerpoPerfilLectura.parse(req.body))
      return reply.status(204).send()
    })

    // HU01–HU03 · Terapeuta: plan vivo, sesiones, propuestas del Analista, traducciones y alertas.
    const T = '/api/terapeuta'
    const id = (req: FastifyRequest) => idUuid.parse(req.params).id
    privado.get(`${T}/pendientes`, async (req) => terapeuta.pendientes(req.actor!))
    privado.get(`${T}/ninos`, async (req) => terapeuta.ninos(req.actor!))
    privado.get(`${T}/ninos/:id/ficha`, async (req) => terapeuta.ficha(req.actor!, id(req)))
    privado.get(`${T}/ninos/:id/registros`, async (req) => terapeuta.registros(req.actor!, id(req)))
    privado.get(`${T}/ninos/:id/historial`, async (req) => terapeuta.historial(req.actor!, id(req)))
    privado.get(`${T}/ninos/:id/fuentes`, async (req) => terapeuta.fuentesDisponibles(req.actor!, id(req)))
    privado.post(`${T}/ninos/:id/limite`, async (req, reply) => {
      await terapeuta.cambiarLimite(req.actor!, id(req), cuerpoLimite.parse(req.body).limite)
      return reply.status(204).send()
    })
    privado.post(`${T}/ninos/:id/sesiones`, async (req, reply) =>
      reply.status(201).send(await terapeuta.registrarSesion(req.actor!, id(req), cuerpoSesion.parse(req.body))),
    )
    privado.post(`${T}/ninos/:id/propuestas`, async (req, reply) =>
      reply.status(201).send(await terapeuta.pedirPropuesta(req.actor!, id(req), cuerpoPropuesta.parse(req.body))),
    )
    privado.get(`${T}/propuestas/:id`, async (req) => terapeuta.propuesta(req.actor!, id(req)))
    privado.post(`${T}/propuestas/:id/aprobar`, async (req) => terapeuta.aprobarPropuesta(req.actor!, id(req)))
    privado.post(`${T}/propuestas/:id/rechazar`, async (req, reply) => {
      await terapeuta.rechazarPropuesta(req.actor!, id(req), cuerpoRechazo.parse(req.body))
      return reply.status(204).send()
    })
    privado.get(`${T}/traducciones/:id`, async (req) => terapeuta.traduccion(req.actor!, id(req)))
    privado.post(`${T}/traducciones/:id/aprobar`, async (req) => terapeuta.aprobarTraduccion(req.actor!, id(req)))
    privado.post(`${T}/traducciones/:id/editar`, async (req, reply) => {
      await terapeuta.editarTraduccion(req.actor!, id(req), cuerpoTraduccion.parse(req.body))
      return reply.status(204).send()
    })
    privado.post(`${T}/traducciones/:id/otra-version`, async (req, reply) => {
      await terapeuta.otraVersionTraduccion(req.actor!, id(req))
      return reply.status(204).send()
    })
    privado.get(`${T}/orientaciones/:id`, async (req) => terapeuta.orientacion(req.actor!, id(req)))
    privado.post(`${T}/orientaciones/:id/aprobar`, async (req, reply) => {
      await terapeuta.aprobarOrientacion(req.actor!, id(req))
      return reply.status(204).send()
    })
    privado.post(`${T}/orientaciones/:id/editar`, async (req, reply) => {
      await terapeuta.editarOrientacion(req.actor!, id(req), cuerpoOrientacion.parse(req.body))
      return reply.status(204).send()
    })
    privado.post(`${T}/orientaciones/:id/otra-version`, async (req, reply) => {
      await terapeuta.otraVersionOrientacion(req.actor!, id(req))
      return reply.status(204).send()
    })
    privado.get(`${T}/alertas`, async (req) => terapeuta.alertas(req.actor!))
    privado.get(`${T}/alertas/:id`, async (req) => terapeuta.alerta(req.actor!, id(req)))
    privado.post(`${T}/alertas/:id/resolver`, async (req, reply) => {
      await terapeuta.resolverAlerta(req.actor!, id(req), cuerpoAlerta.parse(req.body).accion)
      return reply.status(204).send()
    })

    privado.get(`${T}/cuenta`, async (req) => terapeuta.cuenta(req.actor!))
    privado.post(`${T}/notificaciones`, async (req, reply) => {
      await terapeuta.guardarNotificaciones(req.actor!, cuerpoNotifTerapeuta.parse(req.body))
      return reply.status(204).send()
    })

    // D01–D08 · Docente: solo la orientación para el aula aprobada y sus propias observaciones.
    const D = '/api/docente'
    privado.get(`${D}/estudiantes`, async (req) => docente.estudiantes(req.actor!))
    privado.get(`${D}/estudiantes/:id`, async (req) => docente.estudiante(req.actor!, id(req)))
    privado.post(`${D}/estudiantes/:id/observaciones`, async (req, reply) =>
      reply.status(201).send(await docente.registrarObservacion(req.actor!, id(req), cuerpoObservacion.parse(req.body))),
    )
    privado.get(`${D}/observaciones`, async (req) => docente.observaciones(req.actor!))
    privado.get(`${D}/cuenta`, async (req) => docente.cuenta(req.actor!))
    privado.post(`${D}/notificaciones`, async (req, reply) => {
      await docente.guardarNotificaciones(req.actor!, cuerpoNotifDocente.parse(req.body))
      return reply.status(204).send()
    })

    // E01–E07 · Salud: evolución integral e indicaciones revisadas por el Orquestador (HU08).
    const S = '/api/salud'
    privado.get(`${S}/pacientes`, async (req) => salud.pacientes(req.actor!))
    privado.get(`${S}/pacientes/:id/evolucion`, async (req) => salud.evolucion(req.actor!, id(req), consultaEvolucion.parse(req.query).periodo))
    privado.post(`${S}/pacientes/:id/indicaciones`, async (req, reply) =>
      reply.status(201).send(await salud.registrarIndicacion(req.actor!, id(req), cuerpoIndicacion.parse(req.body))),
    )
    privado.get(`${S}/indicaciones`, async (req) => salud.indicaciones(req.actor!))
    privado.get(`${S}/cuenta`, async (req) => salud.cuenta(req.actor!))
    privado.post(`${S}/notificaciones`, async (req, reply) => {
      await salud.guardarNotificaciones(req.actor!, cuerpoNotifSalud.parse(req.body))
      return reply.status(204).send()
    })

    // F01–F07 · Administración: indicadores agregados y cuentas del equipo (nunca datos clínicos).
    const A = '/api/admin'
    privado.get(`${A}/impacto`, async (req) => admin.impacto(req.actor!, consultaImpacto.parse(req.query).periodo))
    privado.get(`${A}/impacto/:id`, async (req) =>
      admin.impactoDisciplina(req.actor!, idGrupoImpacto.parse(req.params).id, consultaImpacto.parse(req.query).periodo),
    )
    privado.get(`${A}/reporte`, async (req) => admin.reporte(req.actor!))
    privado.get(`${A}/equipo`, async (req) => admin.equipo(req.actor!))
    privado.get(`${A}/equipo/:id`, async (req) => admin.cuentaEquipo(req.actor!, id(req)))
    privado.post(`${A}/equipo`, async (req, reply) => reply.status(201).send(await admin.crearTerapeuta(req.actor!, cuerpoTerapeuta.parse(req.body))))
    privado.post(`${A}/equipo/:id/disciplina`, async (req, reply) => {
      await admin.cambiarDisciplina(req.actor!, id(req), cuerpoDisciplina.parse(req.body).disciplina)
      return reply.status(204).send()
    })
    privado.post(`${A}/equipo/:id/estado`, async (req, reply) => {
      await admin.cambiarEstado(req.actor!, id(req), cuerpoEstado.parse(req.body).activo)
      return reply.status(204).send()
    })

    // F08–F10 · Personas, niños y niñas, vínculos y consentimientos.
    privado.get(`${A}/personas`, async (req) => admin.personas(req.actor!))
    privado.post(`${A}/personas`, async (req, reply) => reply.status(201).send(await admin.crearPersona(req.actor!, cuerpoPersona.parse(req.body))))
    privado.get(`${A}/personas/:id`, async (req) => admin.persona(req.actor!, id(req)))
    privado.post(`${A}/personas/:id/datos`, async (req) => admin.actualizarPersona(req.actor!, id(req), cuerpoPersonaCambio.parse(req.body)))
    privado.post(`${A}/personas/:id/estado`, async (req, reply) => {
      await admin.cambiarEstadoPersona(req.actor!, id(req), cuerpoEstado.parse(req.body).activo)
      return reply.status(204).send()
    })

    privado.get(`${A}/ninos`, async (req) => admin.ninos(req.actor!))
    privado.post(`${A}/ninos`, async (req, reply) => reply.status(201).send(await admin.crearNino(req.actor!, cuerpoNino.parse(req.body))))
    privado.get(`${A}/ninos/:id`, async (req) => admin.nino(req.actor!, id(req)))
    privado.post(`${A}/ninos/:id/datos`, async (req) => admin.actualizarNino(req.actor!, id(req), cuerpoNinoCambio.parse(req.body)))
    privado.post(`${A}/ninos/:id/vinculos`, async (req) => admin.vincular(req.actor!, id(req), cuerpoVinculo.parse(req.body)))
    privado.post(`${A}/ninos/:id/vinculos/:usuarioId/quitar`, async (req) => {
      const { usuarioId } = z.object({ usuarioId: z.string().uuid() }).parse(req.params)
      return admin.desvincular(req.actor!, id(req), usuarioId)
    })
    privado.post(`${A}/ninos/:id/consentimientos`, async (req, reply) =>
      reply.status(201).send(await admin.otorgarConsentimiento(req.actor!, id(req), cuerpoConsentimiento.parse(req.body))),
    )
    privado.post(`${A}/ninos/:id/consentimientos/:consentimientoId/revocar`, async (req, reply) => {
      const { consentimientoId } = z.object({ consentimientoId: z.string().uuid() }).parse(req.params)
      await admin.revocarConsentimiento(req.actor!, id(req), consentimientoId)
      return reply.status(204).send()
    })
    privado.post(`${A}/ninos/:id/consentimientos/:consentimientoId/autorizar`, async (req, reply) => {
      const { consentimientoId } = z.object({ consentimientoId: z.string().uuid() }).parse(req.params)
      await admin.autorizarConsentimiento(req.actor!, id(req), consentimientoId)
      return reply.status(204).send()
    })
    privado.get(`${A}/cuenta`, async (req) => admin.cuenta(req.actor!))
  })

  // Cierra las conexiones SMTP abiertas al detener la API.
  if (smtp) app.addHook('onClose', async () => smtp.cerrar())

  return app
}
