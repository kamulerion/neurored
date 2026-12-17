import { construirApp } from './app.ts'
import { leerConfig } from './config.ts'
import { crearPool } from './db.ts'
import { crearAgentesHttp } from './modulos/agentes/http.ts'

const config = leerConfig()
const pool = crearPool(config.DATABASE_URL)
const agentes = config.AGENTES_URL ? crearAgentesHttp({ url: config.AGENTES_URL, clave: config.AGENTES_CLAVE! }) : null
if (config.PRODUCCION && !agentes) {
  throw new Error('En producción AGENTES_URL es obligatoria: no se permiten agentes simulados.')
}
const app = construirApp(config, pool, agentes ?? {})
console.log(agentes ? `Agentes: servicio en ${config.AGENTES_URL}` : 'Agentes: simulados (define AGENTES_URL para usar el servicio en Python)')

const cerrar = async () => {
  await app.close()
  await pool.end()
  process.exit(0)
}
process.on('SIGINT', cerrar)
process.on('SIGTERM', cerrar)

await app.listen({ port: config.PORT, host: config.HOST })
console.log(`API de NeuroRed en http://${config.HOST}:${config.PORT}`)
