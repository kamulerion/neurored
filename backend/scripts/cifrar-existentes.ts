import { fileURLToPath } from 'node:url'
import path from 'node:path'
import pg from 'pg'
import { CLAVE_DESARROLLO, crearCifrador, estaCifrado, listaClaves, type Cifrador } from '../src/modulos/cifrado/cifrado.ts'

/**
 * Cifra los datos de salud que se guardaron en texto plano antes de la migración 009 (título y
 * detalle de las indicaciones de salud y la copia de la indicación en las alertas de conflicto) y
 * después valida las restricciones de la base. Se puede repetir: lo ya cifrado no se toca.
 */
export async function cifrarExistentes(c: pg.ClientBase, cifrador: Cifrador): Promise<{ registros: number; alertas: number }> {
  await c.query('BEGIN')
  try {
    const regs = await c.query<{ id: string; titulo: string; detalle: string }>(
      "SELECT id, titulo, detalle FROM registro WHERE tipo = 'indicacion_salud' AND (titulo NOT LIKE 'nrc1:%' OR detalle NOT LIKE 'nrc1:%') FOR UPDATE",
    )
    for (const r of regs.rows) {
      await c.query('UPDATE registro SET titulo = $2, detalle = $3 WHERE id = $1', [
        r.id,
        estaCifrado(r.titulo) ? r.titulo : cifrador.cifrar(r.titulo, 'registro.titulo'),
        estaCifrado(r.detalle) ? r.detalle : cifrador.cifrar(r.detalle, 'registro.detalle'),
      ])
    }
    const alertas = await c.query<{ id: string; indicacion: string }>(
      "SELECT id, conflicto->>'indicacion' AS indicacion FROM alerta WHERE conflicto ? 'indicacion' AND conflicto->>'indicacion' NOT LIKE 'nrc1:%' FOR UPDATE",
    )
    for (const a of alertas.rows) {
      await c.query("UPDATE alerta SET conflicto = jsonb_set(conflicto, '{indicacion}', to_jsonb($2::text)) WHERE id = $1", [
        a.id,
        cifrador.cifrar(a.indicacion, 'alerta.indicacion'),
      ])
    }
    await c.query('ALTER TABLE registro VALIDATE CONSTRAINT registro_salud_cifrada')
    await c.query('ALTER TABLE alerta VALIDATE CONSTRAINT alerta_indicacion_cifrada')
    await c.query('COMMIT')
    return { registros: regs.rowCount ?? 0, alertas: alertas.rowCount ?? 0 }
  } catch (e) {
    await c.query('ROLLBACK')
    throw e
  }
}

/** La clave del entorno (y las anteriores, para leer), o la de desarrollo fuera de producción. */
export function cifradorDelEntorno(env: NodeJS.ProcessEnv = process.env): Cifrador {
  if (!env.CLAVE_CIFRADO && env.PRODUCCION === 'true') throw new Error('Falta CLAVE_CIFRADO (obligatoria en producción)')
  return crearCifrador(env.CLAVE_CIFRADO ?? CLAVE_DESARROLLO, listaClaves(env.CLAVES_CIFRADO_ANTERIORES))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  await import('dotenv/config')
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('Falta DATABASE_URL (ver .env.example)')
  const c = new pg.Client({ connectionString: url })
  await c.connect()
  try {
    const n = await cifrarExistentes(c, cifradorDelEntorno())
    console.log(`Cifrados: ${n.registros} indicaciones de salud y ${n.alertas} alertas. Restricciones validadas.`)
  } finally {
    await c.end()
  }
}
