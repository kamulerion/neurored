import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import 'dotenv/config'
import { construirApp } from '../../src/app.ts'
import { comoUsuario, crearPool, type Pool } from '../../src/db.ts'
import { codigoTotpActual } from '../../src/modulos/auth/credenciales.ts'
import { hoyLocal } from '../../src/modulos/auth/usuarios.ts'
import { migrar } from '../../scripts/migrar.ts'
import { cifrarExistentes } from '../../scripts/cifrar-existentes.ts'
import { rotarClave } from '../../scripts/rotar-clave.ts'
import { sumarDias } from '../../scripts/semilla-terapeuta.ts'
import { CLAVE_DESARROLLO, crearCifrador } from '../../src/modulos/cifrado/cifrado.ts'
import { CLAVE_DEMO, SECRETO_TOTP_DEMO, sembrar, type Semilla } from '../../scripts/semilla.ts'

/**
 * Salud (E01–E07) y el Agente Orquestador (HU08) contra PostgreSQL: evolución sin textos de la
 * familia, indicaciones con conflicto que esperan la revisión de la terapeuta, el Orquestador caído
 * (falla cerrado) y la barrera de la base para salud.
 */

const URL = process.env.TEST_DATABASE_URL
const ORIGEN = 'http://localhost:5173'
if (!URL) throw new Error('Define TEST_DATABASE_URL para las pruebas de integración (ver .env.example)')

let pool: Pool
let app: ReturnType<typeof construirApp>
let s: Semilla
const tokens: Record<string, string> = {}
const hoy = hoyLocal()
const config = { JWT_SECRETO: 'prueba-'.repeat(8), FRONTEND_ORIGEN: ORIGEN, PRODUCCION: false }

async function ingresar(a: ReturnType<typeof construirApp>, email: string): Promise<string> {
  const r1 = await a.inject({ method: 'POST', url: '/api/auth/ingresar', payload: { email, clave: CLAVE_DEMO }, headers: { origin: ORIGEN } })
  expect(r1.statusCode, r1.body).toBe(200)
  if (!r1.json().requiere2Pasos) return r1.json().accessToken
  const pre = r1.cookies.find((c) => c.name === 'nr_2pasos')!.value
  const r2 = await a.inject({
    method: 'POST',
    url: '/api/auth/verificar',
    payload: { codigo: codigoTotpActual(SECRETO_TOTP_DEMO) },
    headers: { origin: ORIGEN, cookie: `nr_2pasos=${pre}` },
  })
  expect(r2.statusCode, r2.body).toBe(200)
  return r2.json().accessToken
}

beforeAll(async () => {
  await migrar(URL, { reset: true, silencioso: true })
  s = await sembrar(URL)
  pool = crearPool(URL)
  app = construirApp(config, pool, { limiteAuthPorMinuto: 10_000 })
  for (const [k, email] of Object.entries({ soto: 'soto@neurored.test', daniela: 'daniela@neurored.test', rodrigo: 'rodrigo@neurored.test' })) {
    tokens[k] = await ingresar(app, email)
  }
}, 60_000)

afterAll(async () => {
  await app?.close()
  await pool?.end()
})

const get = (quien: string, url: string) => app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${tokens[quien]}` } })
const post = (quien: string, url: string, payload?: object, a = app) =>
  a.inject({ method: 'POST', url, payload, headers: { authorization: `Bearer ${tokens[quien]}`, origin: ORIGEN } })

const S = '/api/salud'
const cifrador = crearCifrador(CLAVE_DESARROLLO)
const medicacion = { tipo: 'medicacion', detalle: 'Ajuste de dosis por la mañana; puede dar cansancio la primera semana.', vigenteDesde: hoy }

describe('salud: consultas', () => {
  it('lista sus pacientes autorizados, primero los con novedades', async () => {
    const r = await get('soto', `${S}/pacientes`)
    expect(r.statusCode, r.body).toBe(200)
    expect(r.json().profesional).toMatchObject({ rol: 'salud', nombreCorto: 'Dra. Soto' })
    expect(r.json().filas).toEqual([
      { nino: { id: s.ninos.n1, inicial: 'T.', edad: 8, codigo: 'NR-0142' }, proximoControl: sumarDias(hoy, 43), disciplinas: 3, novedades: true },
      { nino: { id: s.ninos.n6, inicial: 'A.', edad: 9, codigo: 'NR-0127' }, proximoControl: sumarDias(hoy, 20), disciplinas: 2, novedades: false },
    ])
  })

  it('la evolución resume terapia, hogar y escuela sin los textos de la familia', async () => {
    const r = await get('soto', `${S}/pacientes/${s.ninos.n1}/evolucion?periodo=30`)
    expect(r.statusCode, r.body).toBe(200)
    const ev = r.json()
    expect(ev.nino).toEqual({ id: s.ninos.n1, inicial: 'T.', edad: 8 })
    expect(ev.stats.sesiones).toBeGreaterThan(0)
    expect(ev.terapia[0]).toMatchObject({ fuente: 'terapia', etiqueta: expect.any(String), area: expect.any(String) })
    expect(ev.hogar.length).toBeGreaterThan(0)
    expect(ev.reciente).toHaveLength(3)
    // sal-1 tiene una alerta de conflicto abierta y sal-2 es un control vigente: solo cuenta sal-2.
    expect(ev.stats.indicacionesVigentes).toBe(1)
    const textosFamilia = (await pool.query<{ observacion: string }>('SELECT observacion FROM registro_hogar WHERE observacion IS NOT NULL')).rows
    expect(textosFamilia.length).toBeGreaterThan(0)
    for (const t of textosFamilia) expect(r.body).not.toContain(t.observacion)

    const todo = (await get('soto', `${S}/pacientes/${s.ninos.n1}/evolucion?periodo=todo`)).json()
    expect(todo.stats.sesiones).toBeGreaterThanOrEqual(ev.stats.sesiones)
    expect((await get('soto', `${S}/pacientes/${s.ninos.n1}/evolucion?periodo=7`)).statusCode).toBe(400)
  })

  it('sin vínculo o con otro rol responde "sin permiso"', async () => {
    expect((await get('soto', `${S}/pacientes/${s.ninos.n2}/evolucion`)).statusCode).toBe(403)
    const a = await pool.query("SELECT 1 FROM auditoria WHERE actor_id = $1 AND accion = 'acceso.denegado'", [s.usuarios['salud-soto']])
    expect(a.rowCount).toBeGreaterThan(0)
    expect((await get('rodrigo', `${S}/pacientes`)).statusCode).toBe(403)
    expect((await get('soto', '/api/terapeuta/ninos')).statusCode).toBe(403)
  })
})

describe('salud: indicaciones y Agente Orquestador', () => {
  it('con posible conflicto, la familia no la ve hasta que la terapeuta la revisa y publica', async () => {
    const r = await post('soto', `${S}/pacientes/${s.ninos.n1}/indicaciones`, medicacion)
    expect(r.statusCode, r.body).toBe(201)
    expect(r.json()).toEqual({
      id: expect.any(String),
      fecha: expect.any(String),
      conflicto: { estrategia: 'Pausa de movimiento antes de tareas de mesa', terapeuta: 'Daniela M.' },
    })
    const id = r.json().id
    const fila = (await pool.query('SELECT visible_familia, titulo, detalle FROM registro WHERE id = $1', [id])).rows[0]
    expect(fila.visible_familia).toBe(false)
    // En la base, título y detalle quedan cifrados; solo la aplicación, con la clave, los lee.
    expect(fila.titulo).toMatch(/^nrc1:/)
    expect(fila.detalle).toMatch(/^nrc1:/)
    expect(`${fila.titulo}${fila.detalle}`).not.toMatch(/dosis|cansancio/)
    expect(cifrador.descifrar(fila.titulo, 'registro.titulo')).toBe('Ajuste de dosis por la mañana')
    const mias = (await get('soto', `${S}/indicaciones`)).json()
    // Se busca por id: antes de las 8:30 la indicación sembrada para hoy queda primero.
    expect(mias.find((i: { id: string }) => i.id === id)).toMatchObject({ id, ninoId: s.ninos.n1, tipo: 'medicacion', estado: 'en_revision', vigenteDesde: hoy })

    const alerta = (await get('daniela', '/api/terapeuta/alertas')).json().abiertas.find((a: { conflicto?: { registroId?: string } }) => a.conflicto?.registroId === id)
    expect(alerta).toMatchObject({
      origen: 'conflicto',
      urgente: true,
      conflicto: { estrategiaId: s.terapeuta['e-pausas'], contactoId: s.usuarios['salud-soto'], indicacion: medicacion.detalle },
    })
    const copia = (await pool.query("SELECT conflicto->>'indicacion' AS i FROM alerta WHERE id = $1", [alerta.id])).rows[0].i
    expect(copia).toMatch(/^nrc1:/)
    const audit = await pool.query("SELECT actor_tipo FROM auditoria WHERE accion = 'orquestador.conflicto' AND recurso = $1", [`registro:${id}`])
    expect(audit.rows).toEqual([{ actor_tipo: 'agente' }])

    expect((await post('daniela', `/api/terapeuta/alertas/${alerta.id}/resolver`, { accion: 'publicar' })).statusCode).toBe(204)
    expect((await pool.query('SELECT visible_familia FROM registro WHERE id = $1', [id])).rows[0]).toEqual({ visible_familia: true })
    expect((await get('soto', `${S}/indicaciones`)).json().find((i: { id: string }) => i.id === id)).toMatchObject({
      id,
      estado: 'vigente',
      titulo: 'Ajuste de dosis por la mañana',
    })
    // Publicada, la terapeuta la lee en la línea de tiempo del niño, descifrada.
    const linea = (await get('daniela', `/api/terapeuta/ninos/${s.ninos.n1}/registros`)).json()
    expect(JSON.stringify(linea)).toContain('Ajuste de dosis por la mañana; puede dar cansancio')
    expect(JSON.stringify(linea)).not.toContain('nrc1:')
  })

  it('un control no pasa por el Orquestador y queda visible', async () => {
    const r = await post('soto', `${S}/pacientes/${s.ninos.n1}/indicaciones`, { tipo: 'control', detalle: 'Control en la consulta.', vigenteDesde: hoy, proximoControl: sumarDias(hoy, 30) })
    expect(r.statusCode, r.body).toBe(201)
    expect(r.json().conflicto).toBeNull()
    const fila = (await pool.query('SELECT visible_familia, titulo FROM registro WHERE id = $1', [r.json().id])).rows[0]
    expect(fila.visible_familia).toBe(true)
    expect(cifrador.descifrar(fila.titulo, 'registro.titulo')).toBe('Próximo control')
  })

  it('la base rechaza una indicación de salud en texto plano, aunque el código se equivocara', async () => {
    const plano = pool.query(
      `INSERT INTO registro (plan_id, tipo, autor_id, titulo, detalle)
       SELECT id, 'indicacion_salud', $2, 'Dosis', 'Texto plano' FROM plan_terapeutico WHERE nino_id = $1`,
      [s.ninos.n1, s.usuarios['salud-soto']],
    )
    await expect(plano).rejects.toThrow(/registro_salud_cifrada/)
    const alerta = pool.query(
      `INSERT INTO alerta (plan_id, origen, titulo, detalle, conflicto)
       SELECT id, 'conflicto', 'x', 'x', '{"indicacion": "texto plano"}' FROM plan_terapeutico WHERE nino_id = $1`,
      [s.ninos.n1],
    )
    await expect(alerta).rejects.toThrow(/alerta_indicacion_cifrada/)
    // En toda la base no queda ninguna indicación de salud legible.
    const legibles = await pool.query("SELECT 1 FROM registro WHERE tipo = 'indicacion_salud' AND (titulo NOT LIKE 'nrc1:%' OR detalle NOT LIKE 'nrc1:%')")
    expect(legibles.rowCount).toBe(0)
  })

  it('db:cifrar cifra lo guardado antes de la migración y se puede repetir', async () => {
    const c = await pool.connect()
    try {
      // Simula una base anterior: sin las restricciones y con una indicación en texto plano.
      await c.query('ALTER TABLE registro DROP CONSTRAINT registro_salud_cifrada')
      await c.query('ALTER TABLE alerta DROP CONSTRAINT alerta_indicacion_cifrada')
      const viejo = (
        await c.query<{ id: string }>(
          `INSERT INTO registro (plan_id, tipo, autor_id, titulo, detalle)
           SELECT id, 'indicacion_salud', $2, 'Dosis antigua', 'Detalle antiguo' FROM plan_terapeutico WHERE nino_id = $1 RETURNING id`,
          [s.ninos.n1, s.usuarios['salud-soto']],
        )
      ).rows[0]!.id
      await c.query(`ALTER TABLE registro ADD CONSTRAINT registro_salud_cifrada
        CHECK (tipo <> 'indicacion_salud' OR (titulo LIKE 'nrc1:%' AND detalle LIKE 'nrc1:%')) NOT VALID`)
      await c.query(`ALTER TABLE alerta ADD CONSTRAINT alerta_indicacion_cifrada
        CHECK (conflicto IS NULL OR NOT (conflicto ? 'indicacion') OR conflicto->>'indicacion' LIKE 'nrc1:%') NOT VALID`)

      expect(await cifrarExistentes(c, cifrador)).toEqual({ registros: 1, alertas: 0 })
      const f = (await c.query('SELECT titulo, detalle FROM registro WHERE id = $1', [viejo])).rows[0]
      expect(cifrador.descifrar(f.detalle, 'registro.detalle')).toBe('Detalle antiguo')
      expect(await cifrarExistentes(c, cifrador)).toEqual({ registros: 0, alertas: 0 })
      const validas = await c.query("SELECT conname FROM pg_constraint WHERE conname IN ('registro_salud_cifrada', 'alerta_indicacion_cifrada') AND convalidated")
      expect(validas.rowCount).toBe(2)
    } finally {
      c.release()
    }
  })

  it('db:rotar-clave recifra todo con la clave nueva, sin cambiar nada si falta la anterior', async () => {
    const nueva = Buffer.alloc(32, 9).toString('base64')
    const c = await pool.connect()
    try {
      const total = {
        registros: Number((await c.query("SELECT count(*) FROM registro WHERE tipo = 'indicacion_salud'")).rows[0].count),
        alertas: Number((await c.query("SELECT count(*) FROM alerta WHERE conflicto ? 'indicacion'")).rows[0].count),
      }
      expect(total.registros).toBeGreaterThan(0)
      expect(total.alertas).toBeGreaterThan(0)
      const foto = async () => (await c.query("SELECT titulo, detalle FROM registro WHERE tipo = 'indicacion_salud' ORDER BY id")).rows

      // Sin la clave anterior no se puede leer lo guardado: falla y no cambia nada.
      const antes = await foto()
      await expect(rotarClave(c, crearCifrador(nueva))).rejects.toThrow(/ninguna clave/)
      expect(await foto()).toEqual(antes)

      // Con la anterior: revisar solo cuenta; rotar recifra todo y se puede repetir.
      const rotador = crearCifrador(nueva, [CLAVE_DESARROLLO])
      expect(await rotarClave(c, rotador, { revisar: true })).toEqual(total)
      expect(await foto()).toEqual(antes)
      expect(await rotarClave(c, rotador)).toEqual(total)
      expect(await rotarClave(c, rotador)).toEqual({ registros: 0, alertas: 0 })

      // Ya basta la clave nueva sola; la de desarrollo ya no lee nada.
      const soloNueva = crearCifrador(nueva)
      for (const f of await foto()) {
        expect(soloNueva.conClaveActual(f.titulo, 'registro.titulo') && soloNueva.conClaveActual(f.detalle, 'registro.detalle')).toBe(true)
        expect(() => cifrador.descifrar(f.detalle, 'registro.detalle')).toThrow()
      }
      const alerta = (await c.query("SELECT conflicto->>'indicacion' AS i FROM alerta WHERE conflicto ? 'indicacion' LIMIT 1")).rows[0]
      expect(soloNueva.descifrar(alerta.i, 'alerta.indicacion').length).toBeGreaterThan(0)

      // La API, con la clave nueva y la anterior en el entorno, sigue leyendo durante la rotación.
      const durante = construirApp({ ...config, CLAVE_CIFRADO: nueva, CLAVES_CIFRADO_ANTERIORES: CLAVE_DESARROLLO }, pool, { limiteAuthPorMinuto: 10_000 })
      try {
        const r = await durante.inject({ method: 'GET', url: `${S}/indicaciones`, headers: { authorization: `Bearer ${tokens.soto}` } })
        expect(r.statusCode, r.body).toBe(200)
        expect(r.body).not.toContain('nrc1:')
        expect(r.json().map((i: { titulo: string }) => i.titulo)).toContain('Ajuste de dosis por la mañana')
      } finally {
        await durante.close()
      }

      // Vuelta a la clave de desarrollo para el resto de las pruebas (rotar en sentido inverso).
      expect(await rotarClave(c, crearCifrador(CLAVE_DESARROLLO, [nueva]))).toEqual(total)
    } finally {
      c.release()
    }
  })

  it('valida la indicación', async () => {
    const url = `${S}/pacientes/${s.ninos.n1}/indicaciones`
    expect((await post('soto', url, { tipo: 'control', detalle: 'Control.', vigenteDesde: hoy })).statusCode).toBe(400)
    expect((await post('soto', url, { ...medicacion, proximoControl: sumarDias(hoy, -1) })).statusCode).toBe(400)
    expect((await post('soto', url, { ...medicacion, tipo: 'cirugia' })).statusCode).toBe(400)
    expect((await post('soto', url, { ...medicacion, detalle: 'x'.repeat(501) })).statusCode).toBe(400)
    expect((await post('soto', url, { ...medicacion, vigenteDesde: 'mañana' })).statusCode).toBe(400)
  })

  it('si el Orquestador no responde, la indicación se guarda oculta y la terapeuta la revisa a mano', async () => {
    const caido = construirApp(config, pool, { orquestador: { revisar: () => Promise.reject(new Error('sin conexión')) } })
    const r = await post('soto', `${S}/pacientes/${s.ninos.n1}/indicaciones`, { ...medicacion, detalle: 'Nuevo tratamiento.' }, caido)
    await caido.close()
    expect(r.statusCode, r.body).toBe(201)
    expect(r.json().conflicto).toEqual({ estrategia: 'Revisión manual: el Orquestador no respondió', terapeuta: 'Daniela M.' })
    expect((await pool.query('SELECT visible_familia FROM registro WHERE id = $1', [r.json().id])).rows[0]).toEqual({ visible_familia: false })
    const a = await pool.query<{ titulo: string }>('SELECT titulo FROM alerta WHERE registro_id = $1', [r.json().id])
    expect(a.rows).toEqual([{ titulo: 'Indicación de salud sin revisión automática' }])
  })

  it('preferencias de notificación', async () => {
    expect((await get('soto', `${S}/cuenta`)).json().notificaciones).toEqual({ revision: true })
    expect((await post('soto', `${S}/notificaciones`, { revision: false })).statusCode).toBe(204)
    expect((await get('soto', `${S}/cuenta`)).json().notificaciones).toEqual({ revision: false })
  })
})

describe('barrera de la base para salud', () => {
  const comoSoto = <T extends object>(sql: string, params: unknown[] = []) =>
    comoUsuario(pool, s.usuarios['salud-soto']!, async (c) => (await c.query<T>(sql, params)))

  it('no ve propuestas, traducciones, orientaciones ni el historial', async () => {
    for (const t of ['propuesta', 'traduccion', 'orientacion_aula', 'evento_ficha']) {
      expect((await comoSoto(`SELECT 1 FROM ${t}`)).rows, t).toEqual([])
    }
    // La terapeuta sí: la barrera es de salud.
    const deDaniela = await comoUsuario(pool, s.usuarios['terapeuta-daniela']!, async (c) => (await c.query('SELECT 1 FROM propuesta')).rowCount)
    expect(deDaniela).toBeGreaterThan(0)
  })

  it('de las alertas solo ve las de sus indicaciones, y no las resuelve', async () => {
    const a = (await comoSoto<{ origen: string; autor: string }>(
      'SELECT a.origen, r.autor_id AS autor FROM alerta a JOIN registro r ON r.id = a.registro_id',
    )).rows
    expect(a.length).toBeGreaterThan(0)
    expect(a.every((x) => x.origen === 'conflicto' && x.autor === s.usuarios['salud-soto'])).toBe(true)
    expect((await comoSoto("SELECT 1 FROM alerta WHERE origen <> 'conflicto'")).rows).toEqual([])
    expect((await comoSoto('UPDATE alerta SET revisada_en = now()')).rowCount).toBe(0)
  })

  it('lee el plan pero no lo modifica ni escribe sesiones', async () => {
    expect((await comoSoto('SELECT 1 FROM estrategia')).rowCount).toBeGreaterThan(0)
    expect((await comoSoto('UPDATE estrategia SET activa = false')).rowCount).toBe(0)
    expect((await comoSoto("UPDATE registro SET detalle = 'x'")).rowCount).toBe(0)
    await expect(
      comoSoto(
        "INSERT INTO registro (plan_id, tipo, autor_id, titulo, detalle) SELECT id, 'sesion', $1, 'x', 'x' FROM plan_terapeutico WHERE nino_id = $2",
        [s.usuarios['salud-soto'], s.ninos.n1],
      ),
    ).rejects.toThrow(/row-level security/)
    const cs = (await comoSoto<{ usuario_id: string }>('SELECT usuario_id FROM consentimiento')).rows
    expect(new Set(cs.map((c) => c.usuario_id))).toEqual(new Set([s.usuarios['salud-soto']]))
  })
})
