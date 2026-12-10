import 'dotenv/config'
import pg from 'pg'
import { migrar } from './migrar.ts'
import { CLAVE_DEMO, sembrar } from './semilla.ts'

/**
 * Arranque del contenedor de la API (compose.yaml): aplica las migraciones pendientes y, con
 * `SEMBRAR=true`, carga los datos ficticios solo si la base aún no tiene usuarios. Así se puede
 * reiniciar el contenedor sin perder ni duplicar datos. `sembrar` se niega a correr en producción.
 */
const url = process.env.DATABASE_URL
if (!url) throw new Error('Falta DATABASE_URL')

await migrar(url)

if (process.env.SEMBRAR === 'true') {
  const c = new pg.Client({ connectionString: url })
  await c.connect()
  const vacia = (await c.query('SELECT 1 FROM usuario LIMIT 1')).rowCount === 0
  await c.end()
  if (vacia) {
    // La semilla se niega a correr con NODE_ENV/PRODUCCION de producción. Es una demo con datos
    // ficticios: se ejecuta solo al crear la base y se restaura el entorno para la API.
    const produccion = process.env.PRODUCCION
    const nodeEnv = process.env.NODE_ENV
    process.env.PRODUCCION = 'false'
    process.env.NODE_ENV = 'development'
    try {
      await sembrar(url)
      console.log(`Datos ficticios cargados. Clave de todas las cuentas: ${CLAVE_DEMO}`)
    } finally {
      if (produccion === undefined) delete process.env.PRODUCCION
      else process.env.PRODUCCION = produccion
      if (nodeEnv === undefined) delete process.env.NODE_ENV
      else process.env.NODE_ENV = nodeEnv
    }
  } else {
    console.log('La base ya tiene datos: no se vuelve a sembrar.')
  }
}
