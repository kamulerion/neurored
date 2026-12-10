import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Enciende, apaga o consulta la instancia local de PostgreSQL de desarrollo (`backend/.pgdata`,
 * solo en localhost:5433). Uso: `npm run db:local -- start|stop|status`.
 * La carpeta `.pgdata` y su clave (`.pgdata/.clave_local`) no se versionan.
 */
const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const DATOS = path.join(RAIZ, '.pgdata')
const BIN =
  process.env.PG_BIN ??
  (process.platform === 'win32' ? 'C:/Program Files/PostgreSQL/17/bin' : '/usr/lib/postgresql/17/bin')
const PG_CTL = path.join(BIN, process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl')

const accion = process.argv[2] ?? 'status'
if (!['start', 'stop', 'status'].includes(accion)) throw new Error('Uso: npm run db:local -- start|stop|status')
if (!existsSync(DATOS)) throw new Error(`No existe ${DATOS}. Créala con initdb (ver README).`)

const args = ['-D', DATOS]
if (accion === 'start') args.push('-l', path.join(DATOS, 'servidor.log'), '-o', '-p 5433 -c listen_addresses=localhost', '-w')
args.push(accion)

// stdio 'ignore' en start: el servidor queda corriendo sin retener la consola.
const r = spawnSync(PG_CTL, args, { stdio: accion === 'start' ? 'ignore' : 'inherit' })
if (accion === 'start') console.log(r.status === 0 ? 'PostgreSQL local encendido en localhost:5433' : 'No se pudo encender (revisa .pgdata/servidor.log)')
process.exit(r.status ?? 1)
