import autocannon from 'autocannon'
import { construirApp } from '../src/app.ts'
import { leerConfig } from '../src/config.ts'
import { crearPool } from '../src/db.ts'

/**
 * Prueba de carga local contra la API real y la base sembrada.
 *
 *   npm run test:carga
 *   npm run test:carga -- --connections 200 --duration 10
 *
 * Usa la cuenta de demostración de la familia (sin 2 pasos) y mide `GET /api/familia/inicio`,
 * la lectura más frecuente de la app: identidad, plan, tarea e informe en una sola transacción.
 * El límite general por IP se desactiva solo en esta instancia para medir la capacidad real
 * del código y de PostgreSQL; en producción se mantiene el límite de 120 peticiones/minuto.
 */

const arg = (nombre: string, porOmision: number) => {
  const i = process.argv.indexOf(`--${nombre}`)
  return i >= 0 && process.argv[i + 1] ? Number(process.argv[i + 1]) : porOmision
}

const conexiones = arg('connections', 200)
const duracion = arg('duration', 10)

const config = leerConfig()
const pool = crearPool(config.DATABASE_URL)
const app = construirApp(config, pool, { limiteGlobalPorMinuto: 0 })

await app.listen({ port: 0, host: '127.0.0.1' })
const direccion = app.server.address()
if (!direccion || typeof direccion === 'string') throw new Error('No se pudo abrir un puerto local')
const base = `http://127.0.0.1:${direccion.port}`

const ingreso = await fetch(`${base}/api/auth/ingresar`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'marcela@neurored.test', clave: 'neurored-demo-2026' }),
})
const sesion = (await ingreso.json()) as { accessToken?: string }
if (!ingreso.ok || !sesion.accessToken) throw new Error(`No se pudo ingresar para la prueba de carga (HTTP ${ingreso.status})`)

console.log(`Carga: ${conexiones} conexiones durante ${duracion}s contra GET /api/familia/inicio`)
const resultado = await autocannon({
  url: `${base}/api/familia/inicio`,
  connections: conexiones,
  duration: duracion,
  headers: { authorization: `Bearer ${sesion.accessToken}` },
})

const fila = {
  conexiones,
  duracionS: duracion,
  peticionesPorSegundo: Math.round(resultado.requests.average),
  totalPeticiones: resultado.requests.total,
  latenciaMediaMs: Math.round(resultado.latency.average),
  latenciaP50Ms: resultado.latency.p50,
  latenciaP975Ms: resultado.latency.p97_5,
  latenciaP99Ms: resultado.latency.p99,
  errores: resultado.errors,
  timeouts: resultado.timeouts,
  respuestasNo2xx: resultado.non2xx,
  transferenciaMB: Number((resultado.throughput.total / 1024 / 1024).toFixed(1)),
}

console.log(JSON.stringify(fila, null, 2))
if (resultado.errors || resultado.timeouts || resultado.non2xx) process.exitCode = 1

await app.close()
await pool.end()
