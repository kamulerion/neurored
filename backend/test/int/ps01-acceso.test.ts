import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import 'dotenv/config'
import { construirApp } from '../../src/app.ts'
import { comoUsuario, crearPool, type Pool } from '../../src/db.ts'
import { codigoTotpActual, hashClave, normalizarCodigoRespaldo, sha256 } from '../../src/modulos/auth/credenciales.ts'
import { migrar } from '../../scripts/migrar.ts'
import { CLAVE_DEMO, CODIGO_RESPALDO_DEMO, SECRETO_TOTP_DEMO, sembrar, type Semilla } from '../../scripts/semilla.ts'

/**
 * Pruebas de integración contra PostgreSQL (TEST_DATABASE_URL, se borra y recrea).
 * Incluye la prueba crítica PS-01 del Informe 2: ningún usuario accede a datos de un niño o niña
 * sin vínculo vigente y consentimiento activo, y cada intento denegado queda en auditoría.
 */

const URL = process.env.TEST_DATABASE_URL
const ORIGEN = 'http://localhost:5173'
if (!URL) throw new Error('Define TEST_DATABASE_URL para las pruebas de integración (ver .env.example)')

let pool: Pool
let app: ReturnType<typeof construirApp>
let s: Semilla

beforeAll(async () => {
  await migrar(URL, { reset: true, silencioso: true })
  s = await sembrar(URL)
  pool = crearPool(URL)
  app = construirApp({ JWT_SECRETO: 'prueba-'.repeat(8), FRONTEND_ORIGEN: ORIGEN, PRODUCCION: false }, pool, { limiteAuthPorMinuto: 10_000 })
}, 60_000)

afterAll(async () => {
  await app?.close()
  await pool?.end()
})

function post(url: string, payload?: object, headers: Record<string, string> = {}) {
  return app.inject({ method: 'POST', url, payload, headers: { origin: ORIGEN, ...headers } })
}

function cookie(r: { cookies: { name: string; value: string }[] }, nombre: string): string | undefined {
  return r.cookies.find((c) => c.name === nombre)?.value
}

/** Inicia sesión completa (con el código TOTP si corresponde) y devuelve el token de acceso. */
async function ingresar(email: string): Promise<{ token: string; renovar: string }> {
  const r1 = await post('/api/auth/ingresar', { email, clave: CLAVE_DEMO })
  expect(r1.statusCode, r1.body).toBe(200)
  if (!r1.json().requiere2Pasos) return { token: r1.json().accessToken, renovar: cookie(r1, 'nr_renovar')! }
  const r2 = await post('/api/auth/verificar', { codigo: codigoTotpActual(SECRETO_TOTP_DEMO) }, { cookie: `nr_2pasos=${cookie(r1, 'nr_2pasos')}` })
  expect(r2.statusCode, r2.body).toBe(200)
  return { token: r2.json().accessToken, renovar: cookie(r2, 'nr_renovar')! }
}

const conToken = (token: string) => ({ authorization: `Bearer ${token}` })

/** Códigos de los niños y niñas cuyo plan terapéutico ve el usuario, consultando como él (RLS). */
async function planesVisibles(usuario: string): Promise<string[]> {
  return comoUsuario(pool, s.usuarios[usuario]!, async (c) => {
    const r = await c.query<{ codigo: string }>(
      'SELECT n.codigo FROM plan_terapeutico p JOIN nino n ON n.id = p.nino_id ORDER BY n.codigo',
    )
    return r.rows.map((x) => x.codigo)
  })
}

async function denegacionesDe(usuario: string): Promise<{ recurso: string; motivo: string }[]> {
  const r = await pool.query<{ recurso: string; detalle: { motivo: string } }>(
    "SELECT recurso, detalle FROM auditoria WHERE actor_id = $1 AND accion = 'acceso.denegado' ORDER BY id",
    [s.usuarios[usuario]],
  )
  return r.rows.map((x) => ({ recurso: x.recurso, motivo: x.detalle.motivo }))
}

async function consentimiento(nino: string, actor: string, usuario?: string): Promise<string> {
  const r = await pool.query<{ id: string }>(
    'SELECT id FROM consentimiento WHERE nino_id = $1 AND actor = $2 AND usuario_id IS NOT DISTINCT FROM $3',
    [s.ninos[nino], actor, usuario ? s.usuarios[usuario] : null],
  )
  return r.rows[0]!.id
}

describe('inicio de sesión', () => {
  it('la persona cuidadora entra solo con clave; recibe token de acceso y cookie HttpOnly de renovación', async () => {
    const r = await post('/api/auth/ingresar', { email: 'Marcela@NeuroRed.test', clave: CLAVE_DEMO })
    expect(r.statusCode).toBe(200)
    expect(r.json()).toMatchObject({ requiere2Pasos: false, usuario: { rol: 'cuidador', nombre: 'Marcela P.' } })
    const c = r.cookies.find((x) => x.name === 'nr_renovar')!
    expect(c).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/api/auth' })
    const yo = await app.inject({ method: 'GET', url: '/api/yo', headers: conToken(r.json().accessToken) })
    expect(yo.json()).toMatchObject({ email: 'marcela@neurored.test' })
    expect(JSON.stringify(yo.json())).not.toContain('argon2')
  })

  it('la terapeuta necesita el segundo paso; sin él no hay token', async () => {
    const r = await post('/api/auth/ingresar', { email: 'daniela@neurored.test', clave: CLAVE_DEMO })
    expect(r.json()).toEqual({ requiere2Pasos: true, usuario: expect.objectContaining({ rol: 'terapeuta' }) })
    expect(r.json().accessToken).toBeUndefined()
    const mal = await post('/api/auth/verificar', { codigo: '000000' }, { cookie: `nr_2pasos=${cookie(r, 'nr_2pasos')}` })
    expect(mal.json()).toMatchObject({ error: 'codigo_invalido' })
    await ingresar('daniela@neurored.test')
  })

  it('en las cuentas demo el código de respaldo se puede usar ilimitadas veces', async () => {
    for (let intento = 0; intento < 3; intento++) {
      const r = await post('/api/auth/ingresar', { email: 'paula@neurored.test', clave: CLAVE_DEMO })
      const pre = `nr_2pasos=${cookie(r, 'nr_2pasos')}`
      const v = await post('/api/auth/verificar', { codigo: CODIGO_RESPALDO_DEMO.toLowerCase() }, { cookie: pre })
      expect(v.statusCode, v.body).toBe(200)
    }
  })

  it('en una cuenta real el código de respaldo sigue sirviendo una sola vez', async () => {
    const hash = await hashClave(CLAVE_DEMO)
    const u = await pool.query<{ id: string }>(
      `INSERT INTO usuario (fundacion_id, rol, email, clave_hash, nombre, nombre_corto, iniciales, requiere_2_pasos, totp_secreto)
       SELECT fundacion_id, 'salud', 'real@example.com', $1, 'Salud Real', 'Salud Real', 'SR', true, $2
       FROM usuario WHERE email = 'soto@neurored.test' RETURNING id`,
      [hash, SECRETO_TOTP_DEMO],
    )
    await pool.query('INSERT INTO codigo_respaldo (usuario_id, codigo_hash) VALUES ($1, $2)', [
      u.rows[0]!.id,
      sha256(normalizarCodigoRespaldo(CODIGO_RESPALDO_DEMO)),
    ])
    const r1 = await post('/api/auth/ingresar', { email: 'real@example.com', clave: CLAVE_DEMO })
    const uno = await post('/api/auth/verificar', { codigo: CODIGO_RESPALDO_DEMO }, { cookie: `nr_2pasos=${cookie(r1, 'nr_2pasos')}` })
    expect(uno.statusCode, uno.body).toBe(200)
    const r2 = await post('/api/auth/ingresar', { email: 'real@example.com', clave: CLAVE_DEMO })
    const dos = await post('/api/auth/verificar', { codigo: CODIGO_RESPALDO_DEMO }, { cookie: `nr_2pasos=${cookie(r2, 'nr_2pasos')}` })
    expect(dos.statusCode).toBe(401)
    expect(dos.json()).toMatchObject({ error: 'codigo_invalido' })
  })

  it('cuenta desactivada o inexistente: mismo error que una clave incorrecta', async () => {
    const desactivada = await post('/api/auth/ingresar', { email: 'carla@neurored.test', clave: CLAVE_DEMO })
    const inexistente = await post('/api/auth/ingresar', { email: 'nadie@neurored.test', clave: CLAVE_DEMO })
    expect(desactivada.json().error).toBe('credenciales_invalidas')
    expect(inexistente.json().error).toBe('credenciales_invalidas')
  })

  it('bloquea 15 minutos tras 5 intentos fallidos, aunque después la clave sea correcta', async () => {
    const email = 'tomas@neurored.test'
    const restantes: number[] = []
    for (let i = 0; i < 4; i++) restantes.push((await post('/api/auth/ingresar', { email, clave: 'clave equivocada' })).json().detalle.restantes)
    expect(restantes).toEqual([4, 3, 2, 1])
    expect((await post('/api/auth/ingresar', { email, clave: 'clave equivocada' })).json().error).toBe('cuenta_bloqueada')
    const correcta = await post('/api/auth/ingresar', { email, clave: CLAVE_DEMO })
    expect(correcta.statusCode).toBe(423)
    expect(correcta.json().detalle.hasta).toEqual(expect.any(String))
  })

  it('la renovación rota el token; reutilizar el anterior revoca toda la sesión', async () => {
    const { renovar } = await ingresar('marcela@neurored.test')
    const r1 = await post('/api/auth/renovar', undefined, { cookie: `nr_renovar=${renovar}` })
    expect(r1.statusCode).toBe(200)
    const nuevo = cookie(r1, 'nr_renovar')!
    expect(nuevo).not.toBe(renovar)
    // Alguien reutiliza el token viejo (posible robo): se revoca la cadena completa.
    expect((await post('/api/auth/renovar', undefined, { cookie: `nr_renovar=${renovar}` })).statusCode).toBe(401)
    expect((await post('/api/auth/renovar', undefined, { cookie: `nr_renovar=${nuevo}` })).statusCode).toBe(401)
  })

  it('al salir, la renovación deja de funcionar', async () => {
    const { token, renovar } = await ingresar('marcela@neurored.test')
    expect((await post('/api/auth/salir', undefined, { ...conToken(token), cookie: `nr_renovar=${renovar}` })).statusCode).toBe(204)
    expect((await post('/api/auth/renovar', undefined, { cookie: `nr_renovar=${renovar}` })).statusCode).toBe(401)
  })
})

describe('PS-01 · control de acceso cruzado (rol + vínculo + consentimiento)', () => {
  it('la base de datos solo entrega los planes permitidos a cada usuario (Row Level Security)', async () => {
    expect(await planesVisibles('cuidadora-marcela')).toEqual(['NR-0142'])
    // Daniela (T1): vínculo y consentimiento con n1, n2 y n3.
    expect(await planesVisibles('terapeuta-daniela')).toEqual(['NR-0103', 'NR-0142', 'NR-0158'])
    // Paula tiene vínculo con n1 pero ningún consentimiento a su nombre.
    expect(await planesVisibles('terapeuta-paula')).toEqual([])
    // Rodrigo: n1 y n4 vigentes; n5 vencido el 20/11.
    expect(await planesVisibles('docente-rodrigo')).toEqual(['NR-0119', 'NR-0142'])
    expect(await planesVisibles('salud-soto')).toEqual(['NR-0127', 'NR-0142'])
    // Administración nunca ve datos clínicos individuales.
    expect(await planesVisibles('admin-fundacion')).toEqual([])
  })

  it('sin usuario en sesión, la base no entrega nada (denegar por defecto)', async () => {
    const c = await pool.connect()
    try {
      await c.query('BEGIN; SET LOCAL ROLE neurored_app')
      expect((await c.query('SELECT * FROM plan_terapeutico')).rowCount).toBe(0)
      expect((await c.query('SELECT * FROM nino')).rowCount).toBe(0)
    } finally {
      await c.query('ROLLBACK')
      c.release()
    }
  })

  it('un docente no puede usar las rutas de la familia y queda registrado', async () => {
    const { token } = await ingresar('rodrigo@neurored.test')
    const r = await app.inject({ method: 'GET', url: '/api/familia/permisos', headers: conToken(token) })
    expect(r.statusCode).toBe(403)
    expect(await denegacionesDe('docente-rodrigo')).toContainEqual({ recurso: 'familia.permisos', motivo: 'rol_sin_acceso' })
  })

  it('la familia no puede tocar el consentimiento de otro niño o niña (cambiar el id en la URL)', async () => {
    const { token } = await ingresar('marcela@neurored.test')
    const ajeno = await consentimiento('n4', 'escuela', 'docente-rodrigo')
    const r = await post(`/api/familia/permisos/${ajeno}/revocar`, undefined, conToken(token))
    expect(r.statusCode).toBe(403)
    expect(r.json()).toMatchObject({ error: 'sin_permiso' })
    // El consentimiento ajeno sigue intacto y el intento quedó auditado.
    const c = await pool.query('SELECT revocado_en FROM consentimiento WHERE id = $1', [ajeno])
    expect(c.rows[0].revocado_en).toBeNull()
    expect(await denegacionesDe('cuidadora-marcela')).toContainEqual({ recurso: `consentimiento:${ajeno}`, motivo: 'consentimiento_ajeno_o_invalido' })
  })

  it('el permiso de la terapeuta tratante no se revoca desde la vista de la familia', async () => {
    const { token } = await ingresar('marcela@neurored.test')
    const tratante = await consentimiento('n1', 'terapeuta', 'terapeuta-daniela')
    expect((await post(`/api/familia/permisos/${tratante}/revocar`, undefined, conToken(token))).statusCode).toBe(403)
    expect(await planesVisibles('terapeuta-daniela')).toContain('NR-0142')
  })

  it('un identificador mal formado responde 400, nunca 500', async () => {
    const { token } = await ingresar('marcela@neurored.test')
    const r = await post("/api/familia/permisos/1' OR '1'='1/revocar", undefined, conToken(token))
    expect([400, 404]).toContain(r.statusCode)
  })

  it('HU09: la familia lista sus permisos; revocar corta el acceso de inmediato y avisa a la terapeuta', async () => {
    const { token } = await ingresar('marcela@neurored.test')
    const lista = await app.inject({ method: 'GET', url: '/api/familia/permisos', headers: conToken(token) })
    expect(lista.statusCode).toBe(200)
    const { nino, permisos } = lista.json()
    expect(nino).toMatchObject({ codigo: 'NR-0142', inicial: 'T.' })
    expect(permisos.map((p: { ambito: string; persona: string; vigente: boolean }) => [p.ambito, p.persona, p.vigente])).toEqual([
      ['Escuela', 'Prof. Rodrigo A. · Profesor PIE', true],
      ['Salud', 'Dra. Soto · Neuróloga', true],
      ['Salud', 'Psiquiatra (sin asignar)', false],
    ])

    const escuela = await consentimiento('n1', 'escuela', 'docente-rodrigo')
    expect(await planesVisibles('docente-rodrigo')).toContain('NR-0142')
    const r = await post(`/api/familia/permisos/${escuela}/revocar`, undefined, conToken(token))
    expect(r.statusCode).toBe(200)
    expect(r.json()).toMatchObject({ vigente: false, revocadoEn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/) }) // hora de Chile, como espera el frontend
    expect(await planesVisibles('docente-rodrigo')).toEqual(['NR-0119'])

    const alerta = await pool.query("SELECT titulo FROM alerta WHERE origen = 'familia_permiso' ORDER BY creada_en DESC LIMIT 1")
    expect(alerta.rows[0].titulo).toBe('La familia revocó un permiso')
    expect(await planesVisibles('terapeuta-daniela')).toContain('NR-0142')

    // Volver a autorizar devuelve el acceso.
    expect((await post(`/api/familia/permisos/${escuela}/autorizar`, undefined, conToken(token))).json()).toMatchObject({ vigente: true })
    expect(await planesVisibles('docente-rodrigo')).toContain('NR-0142')
  })

  it('una cuenta desactivada pierde el acceso aunque su token no haya vencido', async () => {
    const { token } = await ingresar('marcela@neurored.test')
    await pool.query("UPDATE usuario SET activo = false WHERE email = 'marcela@neurored.test'")
    try {
      const r = await app.inject({ method: 'GET', url: '/api/familia/permisos', headers: conToken(token) })
      expect(r.statusCode).toBe(401)
    } finally {
      await pool.query("UPDATE usuario SET activo = true WHERE email = 'marcela@neurored.test'")
    }
  })

  it('la auditoría es de solo inserción, también para el dueño de las tablas', async () => {
    await expect(pool.query("UPDATE auditoria SET accion = 'x'")).rejects.toThrow(/solo inserción/)
    await expect(pool.query('DELETE FROM auditoria')).rejects.toThrow(/solo inserción/)
  })
})
