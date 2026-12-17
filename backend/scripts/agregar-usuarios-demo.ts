import { fileURLToPath } from 'node:url'
import path from 'node:path'
import pg from 'pg'
import { CLAVE_USUARIOS_DEMO, sembrarUsuariosDemo } from './semilla-usuarios-demo.ts'

/**
 * Aplica los usuarios demo extra sobre una base existente (por ejemplo, producción),
 * sin borrar ni modificar los demás datos. Se puede ejecutar más de una vez.
 * Uso: DATABASE_URL=... CLAVE_CIFRADO=... node --import tsx scripts/agregar-usuarios-demo.ts
 */
async function main() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('Falta DATABASE_URL')
  const c = new pg.Client({ connectionString: url })
  await c.connect()
  try {
    await c.query('BEGIN')
    const fundacion = (await c.query<{ id: string }>('SELECT id FROM fundacion ORDER BY creada_en LIMIT 1')).rows[0]
    if (!fundacion) throw new Error('No hay fundación en la base')
    const nino = (await c.query<{ id: string }>("SELECT id FROM nino WHERE codigo = 'NR-0142'")).rows[0]
    if (!nino) throw new Error('No existe el caso NR-0142 en la base')
    const plan = (await c.query<{ id: string }>('SELECT id FROM plan_terapeutico WHERE nino_id = $1', [nino.id])).rows[0]
    if (!plan) throw new Error('NR-0142 no tiene plan terapéutico')
    const ids = await sembrarUsuariosDemo(c, fundacion.id, nino.id, plan.id)
    await c.query('COMMIT')
    console.log(`Usuarios demo listos (clave: ${CLAVE_USUARIOS_DEMO}):`)
    for (const [clave, id] of Object.entries(ids)) console.log(`- ${clave}: ${id}`)
  } catch (e) {
    await c.query('ROLLBACK')
    throw e
  } finally {
    await c.end()
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  await import('dotenv/config')
  await main()
}
