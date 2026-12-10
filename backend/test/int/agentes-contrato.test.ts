import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import 'dotenv/config'
import { construirApp } from '../../src/app.ts'
import { crearPool, type Pool } from '../../src/db.ts'
import { crearAgentesHttp } from '../../src/modulos/agentes/http.ts'
import { codigoTotpActual } from '../../src/modulos/auth/credenciales.ts'
import { migrar } from '../../scripts/migrar.ts'
import { CLAVE_DEMO, SECRETO_TOTP_DEMO, sembrar, type Semilla } from '../../scripts/semilla.ts'

/**
 * Contrato backend ↔ servicio de agentes: levanta el servicio en Python real (proveedor simulado,
 * sin modelo de lenguaje) y recorre el ciclo de la terapeuta a través de HTTP. Si cambia la forma
 * de un lado (Zod / Pydantic), esta prueba falla. Se omite si no está creado `agentes/.venv`.
 */

const URL = process.env.TEST_DATABASE_URL
const ORIGEN = 'http://localhost:5173'
if (!URL) throw new Error('Define TEST_DATABASE_URL para las pruebas de integración (ver .env.example)')

const AGENTES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../agentes')
const PYTHON = path.join(AGENTES, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python')
const PUERTO = 8790 + Math.floor(Math.random() * 100)
const CLAVE = 'contrato-'.repeat(5)

let servicio: ChildProcess | undefined
let pool: Pool
let app: ReturnType<typeof construirApp>
let s: Semilla
let token: string

async function esperarServicio() {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${PUERTO}/salud`)).ok) return
    } catch {
      // aún no escucha
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error('El servicio de agentes no arrancó')
}

describe.skipIf(!existsSync(PYTHON))('contrato con el servicio de agentes en Python', () => {
  beforeAll(async () => {
    servicio = spawn(PYTHON, ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(PUERTO), '--log-level', 'warning'], {
      cwd: AGENTES,
      env: { ...process.env, AGENTES_CLAVE: CLAVE, AGENTES_PROVEEDOR: 'simulado' },
      stdio: 'ignore',
    })
    await migrar(URL, { reset: true, silencioso: true })
    s = await sembrar(URL)
    pool = crearPool(URL)
    app = construirApp({ JWT_SECRETO: 'prueba-'.repeat(8), FRONTEND_ORIGEN: ORIGEN, PRODUCCION: false }, pool, {
      limiteAuthPorMinuto: 10_000,
      ...crearAgentesHttp({ url: `http://127.0.0.1:${PUERTO}`, clave: CLAVE }),
    })
    await esperarServicio()
    const r1 = await app.inject({ method: 'POST', url: '/api/auth/ingresar', payload: { email: 'daniela@neurored.test', clave: CLAVE_DEMO }, headers: { origin: ORIGEN } })
    const pre = r1.cookies.find((c) => c.name === 'nr_2pasos')!.value
    const r2 = await app.inject({
      method: 'POST',
      url: '/api/auth/verificar',
      payload: { codigo: codigoTotpActual(SECRETO_TOTP_DEMO) },
      headers: { origin: ORIGEN, cookie: `nr_2pasos=${pre}` },
    })
    token = r2.json().accessToken
  }, 90_000)

  afterAll(async () => {
    servicio?.kill()
    await app?.close()
    await pool?.end()
  })

  const post = (url: string, payload?: object) =>
    app.inject({ method: 'POST', url, payload, headers: { authorization: `Bearer ${token}`, origin: ORIGEN } })
  const get = (url: string) => app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } })

  it('propuesta → aprobación → otra versión → publicación, a través del servicio', async () => {
    const p = await post(`/api/terapeuta/ninos/${s.ninos.n1}/propuestas`, { pregunta: '¿Cómo llevar las pausas de movimiento a la casa?', fuentes: ['sesion', 'hogar', 'escuela'] })
    expect(p.statusCode, p.body).toBe(201)
    const propuesta = p.json()
    expect(propuesta.fuentes.map((f: { tipo: string }) => f.tipo)).toEqual(['sesion', 'hogar', 'escuela'])
    expect(propuesta.estrategiaId).toBe(s.terapeuta['e-pausas'])

    const ap = await post(`/api/terapeuta/propuestas/${propuesta.id}/aprobar`)
    const traduccionId = ap.json().traduccionId
    const antes = (await get(`/api/terapeuta/traducciones/${traduccionId}`)).json().traduccion

    expect((await post(`/api/terapeuta/traducciones/${traduccionId}/otra-version`)).statusCode).toBe(204)
    const despues = (await get(`/api/terapeuta/traducciones/${traduccionId}`)).json().traduccion
    expect(despues.version).toBe(antes.version + 1)
    // La inicial del niño no corta la oración.
    expect(despues.loQueVimos.startsWith('En las sesiones, T. responde bien')).toBe(true)

    expect((await post(`/api/terapeuta/traducciones/${traduccionId}/aprobar`)).statusCode).toBe(200)
  })

  it('el Orquestador en Python responde con una estrategia enviada', async () => {
    const { orquestador } = crearAgentesHttp({ url: `http://127.0.0.1:${PUERTO}`, clave: CLAVE })
    const estrategias = [
      { id: 'e-fono', disciplina: 'fonoaudiologia', titulo: 'Lectura', descripcion: 'Leer 5 minutos.' },
      { id: 'e-to', disciplina: 'terapia_ocupacional', titulo: 'Pausas', descripcion: 'Un minuto de saltos.' },
    ]
    expect(await orquestador.revisar({ indicacion: { tipo: 'medicacion', detalle: 'Cambio de horario a la mañana.' }, estrategias })).toMatchObject({
      estrategiaId: 'e-to',
    })
    expect(await orquestador.revisar({ indicacion: { tipo: 'control', detalle: 'Control en enero.' }, estrategias })).toBeNull()
  })

  it('el Acompañante en Python responde a la familia; si no responde, se ofrece la terapeuta', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/ingresar', payload: { email: 'marcela@neurored.test', clave: CLAVE_DEMO }, headers: { origin: ORIGEN } })
    const marcela = r.json().accessToken as string
    const preguntar = (a: typeof app, pregunta: string) =>
      a.inject({
        method: 'POST',
        url: `/api/familia/tareas/${s.terapeuta['t-pausa']}/acompanante`,
        payload: { pregunta },
        headers: { authorization: `Bearer ${marcela}`, origin: ORIGEN },
      })
    const ok = await preguntar(app, '¿Cuánto dura la pausa?')
    expect(ok.statusCode, ok.body).toBe(200)
    expect(ok.json()).toMatchObject({ derivar: 'no', respuesta: expect.stringMatching(/^Dura \d+ minutos/) })

    const mal = construirApp({ JWT_SECRETO: 'prueba-'.repeat(8), FRONTEND_ORIGEN: ORIGEN, PRODUCCION: false }, pool, {
      ...crearAgentesHttp({ url: `http://127.0.0.1:${PUERTO}`, clave: 'otra-clave-'.repeat(4) }),
    })
    try {
      expect((await preguntar(mal, '¿Cuánto dura la pausa?')).json()).toMatchObject({ derivar: 'terapeuta' })
    } finally {
      await mal.close()
    }
  })

  it('con la clave equivocada el servicio no responde y la terapeuta recibe un error genérico', async () => {
    const mal = construirApp({ JWT_SECRETO: 'prueba-'.repeat(8), FRONTEND_ORIGEN: ORIGEN, PRODUCCION: false }, pool, {
      ...crearAgentesHttp({ url: `http://127.0.0.1:${PUERTO}`, clave: 'otra-clave-'.repeat(4) }),
    })
    const r = await mal.inject({
      method: 'POST',
      url: `/api/terapeuta/ninos/${s.ninos.n1}/propuestas`,
      payload: { pregunta: '¿Algo?', fuentes: ['sesion'] },
      headers: { authorization: `Bearer ${token}`, origin: ORIGEN },
    })
    expect(r.statusCode).toBe(500)
    expect(r.json()).toMatchObject({ error: 'desconocido' })
    await mal.close()
  })
})
