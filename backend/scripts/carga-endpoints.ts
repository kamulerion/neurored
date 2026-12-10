import autocannon from 'autocannon'
import * as OTPAuth from 'otpauth'
import { construirApp } from '../src/app.ts'
import { leerConfig } from '../src/config.ts'
import { crearPool } from '../src/db.ts'

const config = leerConfig()
const pool = crearPool(config.DATABASE_URL)
const app = construirApp(config, pool, { limiteGlobalPorMinuto: 0 })
await app.listen({ port: 3002, host: '127.0.0.1' })
const BASE = 'http://127.0.0.1:3002'

async function ingresar(email: string) {
  const r = await fetch(`${BASE}/api/auth/ingresar`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' },
    body: JSON.stringify({ email, clave: 'neurored-demo-2026' }),
  })
  const cuerpo = await r.json()
  if (!cuerpo.requiere2Pasos) return cuerpo.accessToken as string
  const cookie = r.headers.getSetCookie().find((c) => c.startsWith('nr_2pasos='))!.split(';')[0]
  const totp = new OTPAuth.TOTP({ secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP' })
  const v = await fetch(`${BASE}/api/auth/verificar`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:5173', cookie: cookie ?? '' },
    body: JSON.stringify({ codigo: totp.generate() }),
  })
  return (await v.json()).accessToken as string
}

const tokens = {
  familia: await ingresar('marcela@neurored.test'),
  terapeuta: await ingresar('daniela@neurored.test'),
  docente: await ingresar('rodrigo@neurored.test'),
  salud: await ingresar('soto@neurored.test'),
  admin: await ingresar('admin@neurored.test'),
}

const ninos = await fetch(`${BASE}/api/terapeuta/ninos`, { headers: { authorization: `Bearer ${tokens.terapeuta}` } }).then((r) => r.json())
const nino = ninos[0].nino.id as string

const casos: { nombre: string; url: string; token: string }[] = [
  { nombre: 'Inicio de la familia', url: '/api/familia/inicio', token: tokens.familia },
  { nombre: 'Pendientes de la terapeuta', url: '/api/terapeuta/pendientes', token: tokens.terapeuta },
  { nombre: 'Plan vivo con historial', url: `/api/terapeuta/ninos/${nino}/ficha`, token: tokens.terapeuta },
  { nombre: 'Impacto de la fundación', url: '/api/admin/impacto?periodo=mes', token: tokens.admin },
  { nombre: 'Personas de la fundación', url: '/api/admin/personas', token: tokens.admin },
  { nombre: 'Estudiantes del docente', url: '/api/docente/estudiantes', token: tokens.docente },
  { nombre: 'Pacientes de salud', url: '/api/salud/pacientes', token: tokens.salud },
]

const filas: unknown[] = []
for (const caso of casos) {
  const r = await autocannon({
    url: BASE + caso.url,
    connections: 10,
    duration: 5,
    headers: { authorization: `Bearer ${caso.token}` },
  })
  filas.push({
    endpoint: caso.nombre,
    rps: r.requests.average,
    p50: r.latency.p50,
    p99: r.latency.p99,
    errores: r.errors + r.non2xx,
  })
}
console.log(JSON.stringify(filas, null, 2))
await app.close()
await pool.end()
