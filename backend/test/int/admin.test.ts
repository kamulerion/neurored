import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import 'dotenv/config'
import { construirApp } from '../../src/app.ts'
import { comoUsuario, crearPool, type Pool } from '../../src/db.ts'
import { codigoTotpActual } from '../../src/modulos/auth/credenciales.ts'
import { correoEnMemoria } from '../../src/modulos/correo/correo.ts'
import { migrar } from '../../scripts/migrar.ts'
import { CLAVE_DEMO, SECRETO_TOTP_DEMO, sembrar, type Semilla } from '../../scripts/semilla.ts'

/**
 * Administración (F01–F07) y enlaces de un solo uso para la contraseña (A06), contra PostgreSQL.
 * Lo central: administración solo recibe cifras sumadas (nunca de un grupo de menos de 5 familias)
 * y la base no le entrega filas clínicas aunque el servicio se equivocara.
 */

const URL = process.env.TEST_DATABASE_URL
const ORIGEN = 'http://localhost:5173'
if (!URL) throw new Error('Define TEST_DATABASE_URL para las pruebas de integración (ver .env.example)')

let pool: Pool
let app: ReturnType<typeof construirApp>
let s: Semilla
const correo = correoEnMemoria()
const tokens: Record<string, string> = {}

async function ingresar(email: string, clave = CLAVE_DEMO, secreto = SECRETO_TOTP_DEMO) {
  const r1 = await app.inject({ method: 'POST', url: '/api/auth/ingresar', payload: { email, clave }, headers: { origin: ORIGEN } })
  if (r1.statusCode !== 200) return { r: r1 }
  if (!r1.json().requiere2Pasos) return { r: r1, token: r1.json().accessToken as string, cookie: r1.cookies.find((c) => c.name === 'nr_renovar')?.value }
  const pre = r1.cookies.find((c) => c.name === 'nr_2pasos')!.value
  const r2 = await app.inject({
    method: 'POST',
    url: '/api/auth/verificar',
    payload: { codigo: codigoTotpActual(secreto) },
    headers: { origin: ORIGEN, cookie: `nr_2pasos=${pre}` },
  })
  return { r: r2, token: r2.statusCode === 200 ? (r2.json().accessToken as string) : undefined, cookie: r2.cookies.find((c) => c.name === 'nr_renovar')?.value }
}

beforeAll(async () => {
  await migrar(URL, { reset: true, silencioso: true })
  s = await sembrar(URL)
  pool = crearPool(URL)
  app = construirApp({ JWT_SECRETO: 'prueba-'.repeat(8), FRONTEND_ORIGEN: ORIGEN, PRODUCCION: false }, pool, { limiteAuthPorMinuto: 10_000, correo })
  for (const [k, email] of Object.entries({ andrea: 'admin@neurored.test', daniela: 'daniela@neurored.test', marcela: 'marcela@neurored.test' })) {
    tokens[k] = (await ingresar(email)).token!
  }
}, 60_000)

afterAll(async () => {
  await app?.close()
  await pool?.end()
})

const get = (quien: string, url: string) => app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${tokens[quien]}` } })
const post = (quien: string, url: string, payload?: object) =>
  app.inject({ method: 'POST', url, payload, headers: { authorization: `Bearer ${tokens[quien]}`, origin: ORIGEN } })
const publico = (url: string, payload: object) => app.inject({ method: 'POST', url, payload, headers: { origin: ORIGEN } })

const A = '/api/admin'
const enlaceDe = (texto: string) => /restablecer#([A-Za-z0-9_-]+)/.exec(texto)?.[1]

async function auditoria(accion: string, actor: string) {
  return (await pool.query('SELECT detalle, recurso FROM auditoria WHERE accion = $1 AND actor_id = $2 ORDER BY id DESC', [accion, actor])).rows
}

describe('impacto (F01–F03): solo cifras sumadas', () => {
  it('el impacto del mes trae los indicadores, la serie y las disciplinas, sin datos individuales', async () => {
    const r = await get('andrea', `${A}/impacto`)
    expect(r.statusCode, r.body).toBe(200)
    const b = r.json()
    expect(b.mes).toMatch(/^[a-z]+ \d{4}$/)
    expect(b.kpis.familias).toBeGreaterThanOrEqual(5)
    expect(b.kpis.tareasPct).toBeGreaterThan(0)
    expect(['Sin aumento', 'Aumentó', 'Disminuyó']).toContain(b.kpis.carga)
    expect(b.serie).toHaveLength(5)
    expect(b.meta).toBe(50)
    for (const d of b.disciplinas) {
      if (d.id === 'otras') expect(d.avancePct).toBeNull()
      else expect(d.familias).toBeGreaterThanOrEqual(5)
    }
    expect(b.disciplinas.map((d: { id: string }) => d.id)).toContain('terapia_ocupacional')
    // Ni códigos de niños ni nombres de familias.
    expect(r.body).not.toMatch(/NR-\d|Familia ficticia|@neurored/)
  })

  it('el año trae 12 meses en la serie', async () => {
    const r = await get('andrea', `${A}/impacto?periodo=anio`)
    expect(r.statusCode, r.body).toBe(200)
    expect(r.json().serie).toHaveLength(12)
  })

  it('una disciplina con 5 o más familias muestra sus cifras; una con menos queda agrupada (F02)', async () => {
    const to = await get('andrea', `${A}/impacto/terapia_ocupacional`)
    expect(to.json()).toMatchObject({ tipo: 'disciplina', nombre: 'Terapia ocupacional' })
    const chica = await get('andrea', `${A}/impacto/psicopedagogia`)
    expect(chica.statusCode, chica.body).toBe(200)
    expect(chica.json()).toEqual({ tipo: 'agrupada', nombre: 'Psicopedagogía', mes: expect.any(String) })
    const otras = (await get('andrea', `${A}/impacto/otras?periodo=anio`)).json()
    expect(['otras', 'agrupada']).toContain(otras.tipo)
    if (otras.tipo === 'otras') expect(otras.incluye.map((d: { id: string }) => d.id)).toEqual(['neurociencias', 'psicopedagogia'])
    else expect(otras.kpis).toBeUndefined()
  })

  it('una disciplina sin familias o desconocida no existe', async () => {
    expect((await get('andrea', `${A}/impacto/equinoterapia`)).statusCode).toBe(404)
    expect((await get('andrea', `${A}/impacto/astrologia`)).statusCode).toBe(400)
    expect((await get('andrea', `${A}/impacto?periodo=siglo`)).statusCode).toBe(400)
  })

  it('el reporte mensual trae el mes cerrado y sus indicadores', async () => {
    const r = await get('andrea', `${A}/reporte`)
    expect(r.statusCode, r.body).toBe(200)
    expect(r.json()).toMatchObject({ mes: expect.any(String), kpis: { familias: expect.any(Number) } })
  })

  it('otros roles no ven el impacto y queda en auditoría', async () => {
    for (const quien of ['daniela', 'marcela']) {
      expect((await get(quien, `${A}/impacto`)).statusCode).toBe(403)
      expect((await get(quien, `${A}/equipo`)).statusCode).toBe(403)
    }
    const filas = await pool.query("SELECT 1 FROM auditoria WHERE accion = 'acceso.denegado' AND recurso = 'admin.impacto' AND actor_id = $1", [s.usuarios['terapeuta-daniela']])
    expect(filas.rowCount).toBeGreaterThan(0)
  })
})

describe('barrera en la base', () => {
  it('administración no lee niños, planes ni registros', async () => {
    const r = await comoUsuario(pool, s.usuarios['admin-fundacion']!, async (c) => ({
      ninos: (await c.query('SELECT 1 FROM nino')).rowCount,
      planes: (await c.query('SELECT 1 FROM plan_terapeutico')).rowCount,
      hogar: (await c.query('SELECT 1 FROM registro_hogar')).rowCount,
      encuestas: (await c.query('SELECT 1 FROM encuesta_familia')).rowCount,
    }))
    expect(r).toEqual({ ninos: 0, planes: 0, hogar: 0, encuestas: 0 })
  })

  it('solo administración puede pedir los indicadores sumados', async () => {
    for (const quien of ['terapeuta-daniela', 'cuidadora-marcela']) {
      await expect(comoUsuario(pool, s.usuarios[quien]!, (c) => c.query("SELECT * FROM nr_impacto('2026-01-01', '2026-12-31')"))).rejects.toThrow(/solo administración/)
      await expect(comoUsuario(pool, s.usuarios[quien]!, (c) => c.query('SELECT * FROM nr_equipo_a_cargo()'))).rejects.toThrow(/solo administración/)
    }
  })
})

describe('equipo (F04–F06)', () => {
  it('lista a las terapeutas con su carga, su verificación en 2 pasos y su estado', async () => {
    const r = await get('andrea', `${A}/equipo`)
    expect(r.statusCode, r.body).toBe(200)
    const b = r.json()
    const daniela = b.filas.find((f: { email: string }) => f.email === 'daniela@neurored.test')
    expect(daniela).toMatchObject({ nombre: 'Daniela M.', disciplina: 'terapia_ocupacional', ninos: 3, dosPasos: 'activa', activo: true })
    const carla = b.filas.find((f: { email: string }) => f.email === 'carla@neurored.test')
    expect(carla).toMatchObject({ activo: false, dosPasos: 'pendiente' })
    expect(b.filas.at(-1).activo).toBe(false)
    expect(b.disciplinas).toBe(6)
  })

  it('el detalle de una cuenta incluye el último ingreso; un id ajeno no existe', async () => {
    const r = await get('andrea', `${A}/equipo/${s.usuarios['terapeuta-daniela']}`)
    expect(r.json().ultimoIngreso).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
    expect((await get('andrea', `${A}/equipo/${s.usuarios['cuidadora-marcela']}`)).statusCode).toBe(404)
  })

  it('cambia la disciplina y desactiva una cuenta: no puede ingresar y pierde sus sesiones', async () => {
    const javier = s.usuarios['terapeuta-javier']!
    const sesion = await ingresar('javier@neurored.test')
    expect(sesion.token).toBeDefined()

    expect((await post('andrea', `${A}/equipo/${javier}/disciplina`, { disciplina: 'neurociencias' })).statusCode).toBe(204)
    expect((await get('andrea', `${A}/equipo/${javier}`)).json().disciplina).toBe('neurociencias')

    expect((await post('andrea', `${A}/equipo/${javier}/estado`, { activo: false })).statusCode).toBe(204)
    expect((await ingresar('javier@neurored.test')).r.statusCode).toBe(401)
    const renovar = await app.inject({ method: 'POST', url: '/api/auth/renovar', headers: { origin: ORIGEN, cookie: `nr_renovar=${sesion.cookie}` } })
    expect(renovar.statusCode).toBe(401)
    expect(await auditoria('cuenta.desactivar', s.usuarios['admin-fundacion']!)).toEqual([expect.objectContaining({ recurso: javier })])

    expect((await post('andrea', `${A}/equipo/${javier}/estado`, { activo: true })).statusCode).toBe(204)
    expect((await ingresar('javier@neurored.test')).token).toBeDefined()
  })
})

describe('personas, niños, vínculos y consentimientos (F08–F10)', () => {
  let ninoId: string
  let cuidadoraId: string

  it('lista todas las cuentas de la fundación sin datos clínicos', async () => {
    const r = await get('andrea', `${A}/personas`)
    expect(r.statusCode, r.body).toBe(200)
    const filas = r.json().filas as { id: string; rol: string; email: string; ninos: number; requiere2Pasos: boolean }[]
    expect(filas.find((f) => f.email === 'marcela@neurored.test')).toMatchObject({ rol: 'cuidador', ninos: 1, requiere2Pasos: false })
    expect(filas.find((f) => f.email === 'rodrigo@neurored.test')).toMatchObject({ rol: 'docente', ninos: 3, requiere2Pasos: false })
    expect(filas.find((f) => f.email === 'soto@neurored.test')).toMatchObject({ rol: 'salud', ninos: 2 })
    expect(filas.find((f) => f.email === 'admin@neurored.test')?.rol).toBe('admin')
    expect(r.body).not.toMatch(/NR-\d/)
  })

  it('crea una cuenta de cuidadora con invitación y sin 2 pasos obligatorios', async () => {
    correo.enviados.length = 0
    const r = await post('andrea', `${A}/personas`, {
      rol: 'cuidador',
      nombre: '  Camila   Torres ',
      email: 'Camila@NeuroRed.test',
      telefono: '+56 9 1111 2222',
    })
    expect(r.statusCode, r.body).toBe(201)
    cuidadoraId = r.json().id
    expect(correo.enviados).toHaveLength(1)
    expect(correo.enviados[0]!.para).toBe('camila@neurored.test')
    const token = enlaceDe(correo.enviados[0]!.texto)!
    const clave = await publico('/api/auth/clave', { token, clave: 'clave de camila 2026' })
    expect(clave.statusCode, clave.body).toBe(200)
    expect(clave.json()).toEqual({ configurar2Pasos: false })
    expect((await ingresar('camila@neurored.test', 'clave de camila 2026')).token).toBeDefined()
    expect((await get('andrea', `${A}/personas/${cuidadoraId}`)).json()).toMatchObject({
      nombre: 'Camila Torres', rol: 'cuidador', email: 'camila@neurored.test', requiere2Pasos: false, ninos: 0,
    })
  })

  it('exige la disciplina a terapeutas y el cargo a docentes y salud', async () => {
    expect((await post('andrea', `${A}/personas`, { rol: 'terapeuta', nombre: 'Sin Disciplina', email: 'sin@neurored.test' })).statusCode).toBe(400)
    expect((await post('andrea', `${A}/personas`, { rol: 'docente', nombre: 'Sin Cargo', email: 'docente@neurored.test' })).statusCode).toBe(400)
    expect((await post('andrea', `${A}/personas`, { rol: 'salud', nombre: 'Sin Cargo', email: 'salud@neurored.test', cargo: 'Médica' })).statusCode).toBe(201)
  })

  it('crea un niño o niña, vincula cuentas y administra el consentimiento', async () => {
    const lista = await get('andrea', `${A}/ninos`)
    expect(lista.statusCode, lista.body).toBe(200)
    expect(lista.json().siguienteCodigo).toMatch(/^NR-\d{4}$/)
    expect(lista.json().filas.length).toBeGreaterThanOrEqual(6)
    expect(lista.json().filas.find((n: { codigo: string }) => n.codigo === 'NR-0142')).toMatchObject({ inicial: 'T.', vinculos: 5 })

    const r = await post('andrea', `${A}/ninos`, {
      codigo: 'NR-0201', inicial: 'S.', edad: 7, curso: '2° básico', equipo: ['terapia_ocupacional', 'psicologia'],
    })
    expect(r.statusCode, r.body).toBe(201)
    ninoId = r.json().id
    expect((await post('andrea', `${A}/ninos`, { codigo: 'NR-0201', inicial: 'S.', edad: 7, equipo: [] })).statusCode).toBe(400)
    const detalle = (await get('andrea', `${A}/ninos/${ninoId}`)).json()
    expect(detalle).toMatchObject({ nino: { codigo: 'NR-0201', inicial: 'S.', edad: 7, vinculos: 0 }, vinculos: [], consentimientos: [] })

    const marcelaa = s.usuarios['cuidadora-marcela']!
    expect((await post('andrea', `${A}/ninos/${ninoId}/vinculos`, {
      usuarioId: marcelaa, parentesco: 'Madre y representante legal', esRepresentante: true,
    })).statusCode).toBe(200)
    // Una terapeuta no puede quedar como representante legal.
    expect((await post('andrea', `${A}/ninos/${ninoId}/vinculos`, {
      usuarioId: s.usuarios['terapeuta-daniela'], esRepresentante: true,
    })).statusCode).toBe(400)
    expect((await post('andrea', `${A}/ninos/${ninoId}/vinculos`, {
      usuarioId: s.usuarios['terapeuta-daniela'], esRepresentante: false,
    })).statusCode).toBe(200)

    const daniela = s.usuarios['terapeuta-daniela']!
    const puede = () => comoUsuario(pool, daniela, (c) => c.query<{ ok: boolean }>('SELECT nr_puede_ver_nino($1) AS ok', [ninoId]).then((x) => x.rows[0]!.ok))
    expect(await puede()).toBe(false)
    // El actor del consentimiento debe corresponder al rol.
    expect((await post('andrea', `${A}/ninos/${ninoId}/consentimientos`, {
      actor: 'escuela', usuarioId: daniela, alcance: 'Ve solo las estrategias para el aula.',
    })).statusCode).toBe(400)

    const c = await post('andrea', `${A}/ninos/${ninoId}/consentimientos`, {
      actor: 'terapeuta', usuarioId: daniela, alcance: 'Ve el plan completo, los registros de la casa y los informes.',
    })
    expect(c.statusCode, c.body).toBe(201)
    const consentimientoId = c.json().id
    expect(await puede()).toBe(true)
    const conConsentimiento = (await get('andrea', `${A}/ninos/${ninoId}`)).json().consentimientos
    expect(conConsentimiento).toEqual([expect.objectContaining({
      actor: 'terapeuta', usuarioId: daniela, otorgadoEn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), revocadoEn: null,
    })])

    expect((await post('andrea', `${A}/ninos/${ninoId}/consentimientos/${consentimientoId}/revocar`)).statusCode).toBe(204)
    expect(await puede()).toBe(false)
    expect((await post('andrea', `${A}/ninos/${ninoId}/consentimientos/${consentimientoId}/autorizar`)).statusCode).toBe(204)
    expect(await puede()).toBe(true)

    const quitado = await post('andrea', `${A}/ninos/${ninoId}/vinculos/${daniela}/quitar`)
    expect(quitado.statusCode, quitado.body).toBe(200)
    expect(await puede()).toBe(false)
    expect(quitado.json().vinculos).toEqual(expect.arrayContaining([
      expect.objectContaining({ usuarioId: daniela, vigente: false }),
      expect.objectContaining({ usuarioId: marcelaa, vigente: true, esRepresentante: true }),
    ]))
    expect(quitado.json().consentimientos[0].revocadoEn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('actualiza la ficha, el equipo y los datos de contacto', async () => {
    const r = await post('andrea', `${A}/ninos/${ninoId}/datos`, {
      inicial: 'S.', edad: 8, curso: '3° básico', equipo: ['terapia_ocupacional', 'fonoaudiologia'],
    })
    expect(r.statusCode, r.body).toBe(200)
    expect(r.json()).toMatchObject({ edad: 8, curso: '3° básico', equipo: ['terapia_ocupacional', 'fonoaudiologia'] })

    const p = await post('andrea', `${A}/personas/${cuidadoraId}/datos`, { nombre: 'Camila Torres R.', telefono: '+56 9 3333 4444' })
    expect(p.statusCode, p.body).toBe(200)
    expect(p.json()).toMatchObject({ nombre: 'Camila Torres R.', telefono: '+56 9 3333 4444' })
  })

  it('desactiva una cuenta y no puede ingresar; administración no puede desactivarse a sí misma', async () => {
    expect((await post('andrea', `${A}/personas/${cuidadoraId}/estado`, { activo: false })).statusCode).toBe(204)
    expect((await ingresar('camila@neurored.test', 'clave de camila 2026')).r.statusCode).toBe(401)
    expect((await post('andrea', `${A}/personas/${s.usuarios['admin-fundacion']}/estado`, { activo: false })).statusCode).toBe(400)
    expect((await post('andrea', `${A}/personas/${cuidadoraId}/estado`, { activo: true })).statusCode).toBe(204)
    expect((await ingresar('camila@neurored.test', 'clave de camila 2026')).token).toBeDefined()
  })

  it('solo administración gestiona personas y niños', async () => {
    for (const url of [`${A}/personas`, `${A}/ninos`]) expect((await get('daniela', url)).statusCode).toBe(403)
    expect((await post('daniela', `${A}/personas`, { rol: 'cuidador', nombre: 'Intrusa', email: 'intrusa2@neurored.test' })).statusCode).toBe(403)
    expect((await post('daniela', `${A}/ninos`, { codigo: 'NR-0999', inicial: 'X.', edad: 8, equipo: [] })).statusCode).toBe(403)
  })
})

describe('cuenta nueva del equipo (F05): invitación, contraseña y 2 pasos', () => {
  it('crea la cuenta, envía el enlace y la persona configura su contraseña y su verificación', async () => {
    correo.enviados.length = 0
    const r = await post('andrea', `${A}/equipo`, { nombre: '  Lucía   Ferrer ', email: 'Lucia@NeuroRed.test', disciplina: 'equinoterapia' })
    expect(r.statusCode, r.body).toBe(201)
    const id = r.json().id
    expect((await get('andrea', `${A}/equipo/${id}`)).json()).toMatchObject({ nombre: 'Lucía Ferrer', iniciales: 'LF', email: 'lucia@neurored.test', dosPasos: 'pendiente', ninos: 0 })

    expect(correo.enviados).toHaveLength(1)
    expect(correo.enviados[0]!.para).toBe('lucia@neurored.test')
    const token = enlaceDe(correo.enviados[0]!.texto)!
    expect(token).toBeDefined()
    // En la base queda solo el hash.
    expect((await pool.query('SELECT 1 FROM token_cuenta WHERE token_hash = $1', [token])).rowCount).toBe(0)

    // Antes de usar el enlace no hay contraseña que sirva.
    expect((await ingresar('lucia@neurored.test')).r.statusCode).toBe(401)

    expect((await publico('/api/auth/enlace', { token })).json()).toEqual({ tipo: 'invitacion', nombreCorto: 'Lucía F.' })
    expect((await publico('/api/auth/clave', { token, clave: 'corta' })).statusCode).toBe(400)

    const clave = await publico('/api/auth/clave', { token, clave: 'una clave nueva y larga' })
    expect(clave.statusCode, clave.body).toBe(200)
    const b = clave.json()
    expect(b).toMatchObject({ configurar2Pasos: true, secreto: expect.stringMatching(/^[A-Z2-7]+$/), uri: expect.stringMatching(/^otpauth:\/\/totp\//) })

    // El enlace sirve una sola vez.
    expect((await publico('/api/auth/clave', { token, clave: 'otra clave nueva y larga' })).statusCode).toBe(410)
    // Mientras no confirme los 2 pasos, la clave correcta no basta.
    expect((await ingresar('lucia@neurored.test', 'una clave nueva y larga', b.secreto)).r.statusCode).toBe(401)

    expect((await publico('/api/auth/2pasos/activar', { enrolamiento: b.enrolamiento, codigo: '000000' })).statusCode).toBe(401)
    const activar = await publico('/api/auth/2pasos/activar', { enrolamiento: b.enrolamiento, codigo: codigoTotpActual(b.secreto) })
    expect(activar.statusCode, activar.body).toBe(200)
    expect(activar.json().codigosRespaldo).toHaveLength(8)
    // Confirmar dos veces no cambia el secreto ya activo.
    expect((await publico('/api/auth/2pasos/activar', { enrolamiento: b.enrolamiento, codigo: codigoTotpActual(b.secreto) })).statusCode).toBe(410)

    expect((await ingresar('lucia@neurored.test', 'una clave nueva y larga', b.secreto)).token).toBeDefined()
    expect((await get('andrea', `${A}/equipo/${id}`)).json().dosPasos).toBe('activa')
  })

  it('no repite un correo ya registrado', async () => {
    const r = await post('andrea', `${A}/equipo`, { nombre: 'Otra Daniela', email: 'daniela@neurored.test', disciplina: 'psicologia' })
    expect(r.statusCode).toBe(409)
    expect(r.json().error).toBe('correo_en_uso')
  })

  it('valida los datos y solo administración crea cuentas', async () => {
    expect((await post('andrea', `${A}/equipo`, { nombre: 'X', email: 'no-es-correo', disciplina: 'psicologia' })).statusCode).toBe(400)
    expect((await post('daniela', `${A}/equipo`, { nombre: 'Intrusa', email: 'intrusa@neurored.test', disciplina: 'psicologia' })).statusCode).toBe(403)
  })
})

describe('recuperar la contraseña (A06)', () => {
  it('responde igual exista o no el correo, y solo envía a una cuenta activa', async () => {
    correo.enviados.length = 0
    expect((await publico('/api/auth/recuperar', { email: 'nadie@neurored.test' })).statusCode).toBe(204)
    expect((await publico('/api/auth/recuperar', { email: 'carla@neurored.test' })).statusCode).toBe(204)
    expect(correo.enviados).toHaveLength(0)
  })

  it('el enlace cambia la clave, cierra las sesiones abiertas y no se puede reutilizar', async () => {
    correo.enviados.length = 0
    const antes = await ingresar('marcela@neurored.test')
    expect((await publico('/api/auth/recuperar', { email: 'Marcela@neurored.test' })).statusCode).toBe(204)
    expect(correo.enviados).toHaveLength(1)
    const token = enlaceDe(correo.enviados[0]!.texto)!

    expect((await publico('/api/auth/enlace', { token })).json()).toEqual({ tipo: 'recuperacion', nombreCorto: 'Marcela' })
    const r = await publico('/api/auth/clave', { token, clave: 'mi clave recuperada 2026' })
    expect(r.statusCode, r.body).toBe(200)
    expect(r.json()).toEqual({ configurar2Pasos: false })

    expect((await ingresar('marcela@neurored.test')).r.statusCode).toBe(401)
    expect((await ingresar('marcela@neurored.test', 'mi clave recuperada 2026')).token).toBeDefined()
    const renovar = await app.inject({ method: 'POST', url: '/api/auth/renovar', headers: { origin: ORIGEN, cookie: `nr_renovar=${antes.cookie}` } })
    expect(renovar.statusCode).toBe(401)
    expect((await publico('/api/auth/enlace', { token })).statusCode).toBe(410)
    expect(await auditoria('auth.clave_cambiada', s.usuarios['cuidadora-marcela']!)).toEqual([expect.objectContaining({ detalle: { via: 'recuperacion' } })])
  })

  it('un enlace nuevo anula el anterior, y un enlace vencido no sirve', async () => {
    correo.enviados.length = 0
    await publico('/api/auth/recuperar', { email: 'soto@neurored.test' })
    await publico('/api/auth/recuperar', { email: 'soto@neurored.test' })
    const [primero, segundo] = correo.enviados.map((m) => enlaceDe(m.texto)!)
    expect((await publico('/api/auth/enlace', { token: primero! })).statusCode).toBe(410)
    expect((await publico('/api/auth/enlace', { token: segundo! })).statusCode).toBe(200)
    await pool.query("UPDATE token_cuenta SET expira_en = now() - interval '1 minute' WHERE usuario_id = $1", [s.usuarios['salud-soto']])
    expect((await publico('/api/auth/enlace', { token: segundo! })).statusCode).toBe(410)
  })

  it('más de 3 solicitudes por hora no generan más correos', async () => {
    correo.enviados.length = 0
    for (let i = 0; i < 5; i++) expect((await publico('/api/auth/recuperar', { email: 'rodrigo@neurored.test' })).statusCode).toBe(204)
    expect(correo.enviados).toHaveLength(3)
  })

  it('un token mal formado es un error de datos', async () => {
    expect((await publico('/api/auth/enlace', { token: 'abc' })).statusCode).toBe(400)
  })
})

describe('mi cuenta (F07)', () => {
  it('devuelve el usuario de administración', async () => {
    const r = await get('andrea', `${A}/cuenta`)
    expect(r.json().usuario).toMatchObject({ rol: 'admin', nombre: 'Andrea R.', dosPasosActiva: true })
  })
})
