import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import 'dotenv/config'
import { construirApp } from '../../src/app.ts'
import { comoUsuario, crearPool, type Pool } from '../../src/db.ts'
import { codigoTotpActual, hashClave } from '../../src/modulos/auth/credenciales.ts'
import { hoyLocal } from '../../src/modulos/auth/usuarios.ts'
import { migrar } from '../../scripts/migrar.ts'
import { sumarDias } from '../../scripts/semilla-terapeuta.ts'
import { CLAVE_DEMO, SECRETO_TOTP_DEMO, sembrar, type Semilla } from '../../scripts/semilla.ts'

/**
 * Familia (B01–B23) contra PostgreSQL, incluida la barrera de la base: la persona cuidadora no lee
 * propuestas, borradores, indicaciones de salud ni alertas del equipo, no modifica el plan y no ve
 * lo de otra familia, aunque el servicio se equivocara.
 */

const URL = process.env.TEST_DATABASE_URL
const ORIGEN = 'http://localhost:5173'
if (!URL) throw new Error('Define TEST_DATABASE_URL para las pruebas de integración (ver .env.example)')

let pool: Pool
let app: ReturnType<typeof construirApp>
let s: Semilla
let jorge: string
const tokens: Record<string, string> = {}

async function ingresar(email: string): Promise<string> {
  const r1 = await app.inject({ method: 'POST', url: '/api/auth/ingresar', payload: { email, clave: CLAVE_DEMO }, headers: { origin: ORIGEN } })
  expect(r1.statusCode, r1.body).toBe(200)
  if (!r1.json().requiere2Pasos) return r1.json().accessToken
  const pre = r1.cookies.find((c) => c.name === 'nr_2pasos')!.value
  const r2 = await app.inject({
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
  // Otra familia (la de M.), para probar que una no ve lo de la otra.
  jorge = (
    await pool.query<{ id: string }>(
      `INSERT INTO usuario (fundacion_id, rol, email, clave_hash, nombre, nombre_corto, iniciales, requiere_2_pasos)
       SELECT fundacion_id, 'cuidador', 'jorge@neurored.test', $1, 'Jorge V.', 'Jorge', 'JV', false FROM usuario LIMIT 1 RETURNING id`,
      [await hashClave(CLAVE_DEMO)],
    )
  ).rows[0]!.id
  await pool.query("INSERT INTO vinculo (usuario_id, nino_id, parentesco, es_representante) VALUES ($1, $2, 'Padre', true)", [jorge, s.ninos.n2])
  app = construirApp({ JWT_SECRETO: 'prueba-'.repeat(8), FRONTEND_ORIGEN: ORIGEN, PRODUCCION: false }, pool, { limiteAuthPorMinuto: 10_000 })
  for (const [k, email] of Object.entries({
    marcela: 'marcela@neurored.test',
    jorge: 'jorge@neurored.test',
    daniela: 'daniela@neurored.test',
    rodrigo: 'rodrigo@neurored.test',
  })) {
    tokens[k] = await ingresar(email)
  }
}, 60_000)

afterAll(async () => {
  await app?.close()
  await pool?.end()
})

const get = (quien: string, url: string) => app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${tokens[quien]}` } })
const post = (quien: string, url: string, payload?: object) =>
  app.inject({ method: 'POST', url, payload, headers: { authorization: `Bearer ${tokens[quien]}`, origin: ORIGEN } })

const F = '/api/familia'
const hoy = () => hoyLocal()

describe('inicio y tareas (B01–B09)', () => {
  it('el inicio muestra la tarea de hoy, el informe aprobado, la cápsula y la próxima sesión', async () => {
    const r = await get('marcela', `${F}/inicio`)
    expect(r.statusCode, r.body).toBe(200)
    const b = r.json()
    expect(b.nino).toMatchObject({ id: s.ninos.n1, inicial: 'T.' })
    expect(b.tareaHoy).toMatchObject({ id: s.terapeuta['t-pausa'], ninoId: s.ninos.n1, activa: true })
    expect(b.informe).toMatchObject({ id: s.familia['inf-to-1'], estado: 'aprobada', leidaPorFamilia: false })
    expect(b.terminosInforme.map((t: { id: string }) => t.id)).toEqual(['regulacion', 'motricidad-fina'])
    expect(b.capsula).toMatchObject({ id: 'cap-movimiento', recomendada: true })
    expect(b.proximaSesion).toMatchObject({ terapeuta: 'Daniela M.', disciplinaNombre: 'Terapia ocupacional' })
    expect(b.proximaSesion.inicio).toBe(`${sumarDias(hoy(), 1)}T10:00`)
    expect(b.objetivo).toMatchObject({ titulo: 'Regularse antes de las tareas de mesa' })
    expect(b.vacio).toBe(false)
  })

  it('la lista separa lo de hoy, lo de esta semana y las tareas terminadas', async () => {
    const b = (await get('marcela', `${F}/tareas`)).json()
    expect(b).toMatchObject({ limiteSemana: 3, usadasSemana: 2 })
    expect(b.hoy.map((t: { id: string }) => t.id)).toEqual([s.terapeuta['t-pausa']])
    expect(b.estaSemana.map((x: { registro: { fecha: string } }) => x.registro.fecha)).toEqual([sumarDias(hoy(), -2), sumarDias(hoy(), -4)])
    expect(b.estaSemana[0]).toMatchObject({ registro: { resultado: 'funciono', observacion: 'Se sentó tranquilo a escribir.' }, tarea: { id: s.terapeuta['t-pausa'] } })
    expect(b.anteriores).toEqual([expect.objectContaining({ tarea: expect.objectContaining({ id: s.familia['t-rutina'], activa: false }), registros: 0 })])
  })

  it('el detalle de la tarea dice quién la aprobó y explica sus palabras', async () => {
    const b = (await get('marcela', `${F}/tareas/${s.terapeuta['t-pausa']}`)).json()
    expect(b).toMatchObject({ aprobadaPor: 'T.O. Daniela M.', registroHoy: null, esDeHoy: true })
    expect(b.terminos).toEqual([expect.objectContaining({ id: 'regulacion', termino: 'Regulación' })])
  })

  it('registra el resultado de hoy, lo corrige y la terapeuta lo ve', async () => {
    const url = `${F}/tareas/${s.terapeuta['t-pausa']}/registros`
    const r = await post('marcela', url, { resultado: 'no_funciono', observacion: 'Estaba muy cansado (texto privado).' })
    expect(r.statusCode, r.body).toBe(201)
    expect(r.json()).toMatchObject({ registro: { fecha: hoy(), resultado: 'no_funciono' }, diasRegistrados: 3, diasPorSemana: 3, terapeuta: 'Daniela' })
    expect(r.json().proximaSesion).toBe(`${sumarDias(hoy(), 1)}T10:00`)
    const corregido = await post('marcela', url, { resultado: 'funciono' })
    expect(corregido.json().registro).toMatchObject({ id: r.json().registro.id, resultado: 'funciono' })
    expect(corregido.json().registro.observacion).toBeUndefined()

    // Ya registrada hoy y cumplidos los 3 días: no vuelve a aparecer como tarea de hoy.
    expect((await get('marcela', `${F}/inicio`)).json().tareaHoy).toBeNull()
    expect((await get('marcela', `${F}/tareas/${s.terapeuta['t-pausa']}`)).json().registroHoy).toMatchObject({ resultado: 'funciono' })
    // Lo que escribió la familia no queda en la auditoría.
    const aud = await pool.query("SELECT detalle::text AS d FROM auditoria WHERE accion = 'familia.registro_tarea'")
    expect(aud.rowCount).toBe(2)
    expect(aud.rows.some((x) => x.d.includes('privado'))).toBe(false)
    const pend = (await get('daniela', '/api/terapeuta/pendientes')).json()
    expect(JSON.stringify(pend)).toContain('Funcionó')
  })

  it('valida fecha, largo, tarea terminada e identificador', async () => {
    const url = `${F}/tareas/${s.terapeuta['t-pausa']}/registros`
    expect((await post('marcela', url, { resultado: 'funciono', fecha: sumarDias(hoy(), 1) })).statusCode).toBe(400)
    expect((await post('marcela', url, { resultado: 'funciono', fecha: sumarDias(hoy(), -7) })).statusCode).toBe(400)
    expect((await post('marcela', url, { resultado: 'funciono', observacion: 'x'.repeat(281) })).statusCode).toBe(400)
    expect((await post('marcela', url, { resultado: 'quizas' })).statusCode).toBe(400)
    expect((await post('marcela', `${F}/tareas/${s.familia['t-rutina']}/registros`, { resultado: 'funciono' })).statusCode).toBe(400)
    expect((await get('marcela', `${F}/tareas/no-es-uuid`)).statusCode).toBe(400)
    // Un día anterior de la semana sí se puede registrar.
    expect((await post('marcela', url, { resultado: 'no_pude', fecha: sumarDias(hoy(), -1) })).statusCode).toBe(201)
  })
})

describe('informes, glosario y cápsulas (B10–B15)', () => {
  it('el informe aprobado se lee, queda marcado y trae las palabras del texto original', async () => {
    const r = await get('marcela', `${F}/informes/${s.familia['inf-to-1']}`)
    expect(r.statusCode, r.body).toBe(200)
    expect(r.json()).toMatchObject({ aprobadaPor: 'T.O. Daniela M.', disciplinaNombre: 'Terapia ocupacional', guardados: [] })
    expect(r.json().terminos.map((t: { id: string }) => t.id)).toEqual(['regulacion', 'motricidad-fina', 'autorregulacion', 'propioceptivo', 'sedestacion'])
    const leida = await pool.query('SELECT leida_por_familia FROM traduccion WHERE id = $1', [s.familia['inf-to-1']])
    expect(leida.rows[0].leida_por_familia).toBe(true)
  })

  it('un informe sin aprobar no existe para la familia', async () => {
    const pendiente = (
      await pool.query<{ id: string }>(
        `INSERT INTO traduccion (plan_id, disciplina, periodo_desde, periodo_hasta, titulo, resumen, lo_que_vimos, lo_que_vamos_a_probar,
           como_ayudar_en_casa, texto_original)
         SELECT id, 'fonoaudiologia', current_date, current_date, 'Borrador', 'x', 'x', 'x', 'x', 'Texto técnico sin revisar'
         FROM plan_terapeutico WHERE nino_id = $1 RETURNING id`,
        [s.ninos.n1],
      )
    ).rows[0]!.id
    expect((await get('marcela', `${F}/informes/${pendiente}`)).statusCode).toBe(403)
    expect((await get('marcela', `${F}/inicio`)).json().informe.id).toBe(s.familia['inf-to-1'])
  })

  it('guarda palabras del glosario sin repetirlas', async () => {
    expect((await get('marcela', `${F}/glosario/regulacion`)).json()).toMatchObject({ termino: 'Regulación' })
    expect((await get('marcela', `${F}/glosario/no-existe`)).statusCode).toBe(404)
    expect((await get('marcela', `${F}/glosario/Mal%20Id`)).statusCode).toBe(400)
    expect((await post('marcela', `${F}/glosario/regulacion/guardar`)).statusCode).toBe(204)
    expect((await post('marcela', `${F}/glosario/regulacion/guardar`)).statusCode).toBe(204)
    expect((await post('marcela', `${F}/glosario/no-existe/guardar`)).statusCode).toBe(404)
    expect((await get('marcela', `${F}/glosario`)).json().guardados.map((t: { id: string }) => t.id)).toEqual(['regulacion'])
  })

  it('las cápsulas se marcan como vistas y guardan la opinión', async () => {
    const antes = (await get('marcela', `${F}/capsulas`)).json()
    expect(antes.recomendada.id).toBe('cap-movimiento')
    expect(antes.otras.map((k: { id: string; vista: boolean }) => [k.id, k.vista])).toEqual([['cap-anticipar', false], ['cap-rutinas', false]])
    expect(antes.terminosGuardados).toBe(1)
    const k = await get('marcela', `${F}/capsulas/cap-anticipar`)
    expect(k.json()).toMatchObject({ capsula: { id: 'cap-anticipar' }, revisadaPor: 'T.O. Daniela M.', opinion: null })
    expect((await post('marcela', `${F}/capsulas/cap-anticipar/opinion`, { opinion: 'a_medias' })).statusCode).toBe(204)
    expect((await post('marcela', `${F}/capsulas/cap-anticipar/opinion`, { opinion: 'tal vez' })).statusCode).toBe(400)
    expect((await get('marcela', `${F}/capsulas/cap-anticipar`)).json().opinion).toBe('a_medias')
    expect((await get('marcela', `${F}/capsulas`)).json().otras[0].vista).toBe(true)
    expect((await get('marcela', `${F}/capsulas/no-existe`)).statusCode).toBe(404)
  })
})

describe('ayuda y cuenta (B16–B23)', () => {
  it('"Necesito ayuda ahora" avisa una sola vez a la terapeuta', async () => {
    const r = await post('marcela', `${F}/ayuda/urgente`)
    expect(r.statusCode, r.body).toBe(200)
    expect(r.json()).toEqual({ terapeuta: 'Daniela M.' })
    await post('marcela', `${F}/ayuda/urgente`)
    const alertas = (await get('daniela', '/api/terapeuta/alertas')).json().abiertas.filter((a: { origen: string }) => a.origen === 'familia_urgencia')
    expect(alertas).toHaveLength(1)
    expect(alertas[0]).toMatchObject({ urgente: true, titulo: 'Marcela P. pidió ayuda urgente' })
  })

  it('la duda le llega a la terapeuta y queda registrada', async () => {
    expect((await post('marcela', `${F}/dudas`, { tema: 'tarea', texto: '¿Puedo hacer la pausa en el patio?' })).statusCode).toBe(204)
    expect((await post('marcela', `${F}/dudas`, { tema: 'tarea', texto: '   ' })).statusCode).toBe(400)
    expect((await post('marcela', `${F}/dudas`, { tema: 'otro', texto: 'x'.repeat(501) })).statusCode).toBe(400)
    expect((await post('marcela', `${F}/dudas`, { tema: 'chisme', texto: 'hola' })).statusCode).toBe(400)
    const alertas = (await get('daniela', '/api/terapeuta/alertas')).json().abiertas
    expect(alertas.some((a: { origen: string; titulo: string }) => a.origen === 'familia_duda' && a.titulo === 'Marcela P. escribió una duda')).toBe(true)
    expect((await pool.query("SELECT tema FROM duda WHERE texto LIKE '%patio%'")).rows).toEqual([{ tema: 'tarea' }])
  })

  it('la encuesta breve se pide una vez cada 30 días y guarda solo los puntajes', async () => {
    expect((await get('marcela', `${F}/inicio`)).json().encuestaPendiente).toBe(true)
    for (const malo of [{ comprension: 0, carga: 3 }, { comprension: 3, carga: 6 }, { comprension: 2.5, carga: 3 }, { comprension: 3 }, {}]) {
      expect((await post('marcela', `${F}/encuesta`, malo)).statusCode).toBe(400)
    }
    const r = await post('marcela', `${F}/encuesta`, { comprension: 4, carga: 2 })
    expect(r.statusCode, r.body).toBe(201)
    expect(r.json().respondidaEn).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect((await get('marcela', `${F}/inicio`)).json().encuestaPendiente).toBe(false)
    // Un segundo envío (doble toque u otra pestaña) no deja dos respuestas.
    const dos = await post('marcela', `${F}/encuesta`, { comprension: 1, carga: 5 })
    expect(dos.statusCode).toBe(409)
    expect(dos.json().error).toBe('ya_decidida')
    const filas = await pool.query(`SELECT nino_id, comprension, carga FROM encuesta_familia WHERE autor_id = (SELECT id FROM usuario WHERE email = 'marcela@neurored.test')`)
    expect(filas.rows).toEqual([{ nino_id: s.ninos.n1, comprension: 4, carga: 2 }])
    // La auditoría registra que respondió, no qué respondió.
    const aud = await pool.query(`SELECT detalle FROM auditoria WHERE accion = 'familia.encuesta' AND actor_id = (SELECT id FROM usuario WHERE email = 'marcela@neurored.test')`)
    expect(aud.rows).toHaveLength(1)
    expect(JSON.stringify(aud.rows[0].detalle ?? {})).not.toMatch(/comprension|carga/)
    // Pasados 30 días se vuelve a pedir.
    await pool.query(`UPDATE encuesta_familia SET respondida_en = now() - interval '31 days' WHERE autor_id = (SELECT id FROM usuario WHERE email = 'marcela@neurored.test')`)
    expect((await get('marcela', `${F}/inicio`)).json().encuestaPendiente).toBe(true)
    // Otros roles no responden, y una familia sin tareas ni informes no la ve.
    expect((await post('daniela', `${F}/encuesta`, { comprension: 3, carga: 3 })).statusCode).toBe(403)
    expect((await get('jorge', `${F}/inicio`)).json().encuestaPendiente).toBe(false)
  })

  it('Mi cuenta muestra el perfil de lectura y lo guarda', async () => {
    const c = (await get('marcela', `${F}/cuenta`)).json()
    expect(c).toMatchObject({
      usuario: { nombre: 'Marcela P.', rol: 'cuidador' },
      nino: { id: s.ninos.n1 },
      parentesco: 'Madre y representante legal',
      perfil: { nivel: 'basico', minutosSemana: 15 },
      permisosActivos: 2,
    })
    const perfil = { nivel: 'intermedio', conEjemplos: false, pasoAPaso: true, conImagenes: true, minutosSemana: 5 }
    expect((await post('marcela', `${F}/perfil-lectura`, perfil)).statusCode).toBe(204)
    expect((await post('marcela', `${F}/perfil-lectura`, { ...perfil, minutosSemana: 10 })).statusCode).toBe(400)
    expect((await get('marcela', `${F}/cuenta`)).json().perfil).toEqual(perfil)
  })
})

describe('quién puede', () => {
  it('otros roles no usan los servicios de la familia, y queda auditado', async () => {
    for (const quien of ['daniela', 'rodrigo']) {
      expect((await get(quien, `${F}/inicio`)).statusCode).toBe(403)
      expect((await post(quien, `${F}/ayuda/urgente`)).statusCode).toBe(403)
    }
    const aud = await pool.query("SELECT 1 FROM auditoria WHERE accion = 'acceso.denegado' AND recurso = 'familia.inicio'")
    expect(aud.rowCount).toBe(2)
  })

  it('otra familia ve lo suyo y no lo de T.', async () => {
    const b = (await get('jorge', `${F}/inicio`)).json()
    expect(b).toMatchObject({ nino: { id: s.ninos.n2 }, tareaHoy: null, informe: null, vacio: true })
    expect((await get('jorge', `${F}/tareas/${s.terapeuta['t-pausa']}`)).statusCode).toBe(403)
    expect((await post('jorge', `${F}/tareas/${s.terapeuta['t-pausa']}/registros`, { resultado: 'funciono' })).statusCode).toBe(403)
    expect((await get('jorge', `${F}/informes/${s.familia['inf-to-1']}`)).statusCode).toBe(403)
    // Sus datos personales tampoco se cruzan.
    expect((await get('jorge', `${F}/glosario`)).json().guardados).toEqual([])
    expect((await get('jorge', `${F}/cuenta`)).json().perfil).toMatchObject({ nivel: 'basico' })
  })
})

describe('barrera de la base para la familia', () => {
  const como = <T>(usuario: string, sql: string, params: unknown[] = []) =>
    comoUsuario(pool, usuario, async (c) => (await c.query<T & object>(sql, params)).rows)
  const marcela = () => s.usuarios['cuidadora-marcela']!

  it('no lee el trabajo interno del equipo', async () => {
    for (const t of ['propuesta', 'orientacion_aula', 'evento_ficha', 'documento']) {
      expect(await como(marcela(), `SELECT 1 FROM ${t}`), t).toEqual([])
    }
    // Solo los informes aprobados y los registros que el equipo marcó como visibles (nunca la medicación).
    expect(await como(marcela(), "SELECT 1 FROM traduccion WHERE estado <> 'aprobada'")).toEqual([])
    const regs = await como<{ visible_familia: boolean; tipo: string }>(marcela(), 'SELECT visible_familia, tipo FROM registro')
    expect(regs.every((r) => r.visible_familia)).toBe(true)
    expect(await como(marcela(), "SELECT 1 FROM registro WHERE contenido->>'tipoIndicacion' = 'medicacion'")).toEqual([])
    // De las alertas, solo las que nacieron de la familia: la del Orquestador no.
    const alertas = await como<{ origen: string }>(marcela(), 'SELECT origen FROM alerta')
    expect(alertas.length).toBeGreaterThan(0)
    expect(alertas.every((a) => a.origen.startsWith('familia_'))).toBe(true)
  })

  it('no modifica el plan, los informes ni las alertas', async () => {
    const cambia = async (sql: string, params: unknown[] = []) =>
      comoUsuario(pool, marcela(), async (c) => (await c.query(sql, params)).rowCount)
    expect(await cambia("UPDATE tarea_hogar SET titulo = 'x'")).toBe(0)
    expect(await cambia("UPDATE objetivo SET dias_logrados = 99")).toBe(0)
    expect(await cambia('UPDATE alerta SET revisada_en = now()')).toBe(0)
    await expect(cambia("UPDATE traduccion SET resumen = 'cambiado' WHERE estado = 'aprobada'")).rejects.toThrow(/row-level security/)
    await expect(
      cambia(
        "INSERT INTO registro (plan_id, tipo, autor_id, titulo, detalle) SELECT id, 'sesion', $1, 'x', 'x' FROM plan_terapeutico WHERE nino_id = $2",
        [marcela(), s.ninos.n1],
      ),
    ).rejects.toThrow(/row-level security/)
    await expect(
      cambia("INSERT INTO alerta (plan_id, origen, titulo, detalle) SELECT id, 'conflicto', 'x', 'x' FROM plan_terapeutico WHERE nino_id = $1", [s.ninos.n1]),
    ).rejects.toThrow(/row-level security/)
    // Marcar como leído solo sirve para un informe aprobado que puede ver.
    expect((await como<{ ok: boolean }>(jorge, 'SELECT nr_marcar_informe_leido($1) AS ok', [s.familia['inf-to-1']]))[0]!.ok).toBe(false)
  })

  it('no ve ni escribe lo de otra familia o de otra persona', async () => {
    expect(await como(jorge, 'SELECT 1 FROM registro_hogar')).toEqual([])
    expect(await como(jorge, 'SELECT 1 FROM duda')).toEqual([])
    expect(await como(jorge, 'SELECT 1 FROM glosario_guardado')).toEqual([])
    await expect(
      comoUsuario(pool, jorge, (c) =>
        c.query("INSERT INTO registro_hogar (tarea_id, autor_id, fecha, resultado) VALUES ($1, $2, current_date - 5, 'funciono')", [s.terapeuta['t-pausa'], jorge]),
      ),
    ).rejects.toThrow(/row-level security/)
    // Ni el docente lee las dudas de la familia.
    expect(await como(s.usuarios['docente-rodrigo']!, 'SELECT 1 FROM duda')).toEqual([])
  })

  it('no pisa el registro de otra persona de la misma familia', async () => {
    // Un segundo cuidador de T. (el padre) registra hoy otra tarea… y la de Marcela no la puede cambiar.
    const padre = (
      await pool.query<{ id: string }>(
        `INSERT INTO usuario (fundacion_id, rol, email, clave_hash, nombre, nombre_corto, iniciales, requiere_2_pasos)
         SELECT fundacion_id, 'cuidador', 'padre-t@neurored.test', 'x', 'Pedro P.', 'Pedro', 'PP', false FROM usuario LIMIT 1 RETURNING id`,
      )
    ).rows[0]!.id
    await pool.query("INSERT INTO vinculo (usuario_id, nino_id, parentesco) VALUES ($1, $2, 'Padre')", [padre, s.ninos.n1])
    expect(
      await comoUsuario(pool, padre, async (c) =>
        (await c.query("UPDATE registro_hogar SET resultado = 'no_pude' WHERE tarea_id = $1", [s.terapeuta['t-pausa']])).rowCount,
      ),
    ).toBe(0)
    // Sí ve lo que registró Marcela (es la misma familia).
    expect((await como(padre, 'SELECT 1 FROM registro_hogar')).length).toBeGreaterThan(0)
  })
})

describe('Agente Acompañante (HU05)', () => {
  const url = () => `${F}/tareas/${s.terapeuta['t-pausa']}/acompanante`

  it('responde una duda práctica con la tarea aprobada, sin guardar la pregunta', async () => {
    const r = await post('marcela', url(), { pregunta: '¿Qué hago si no quiere hacerla? (texto privado)' })
    expect(r.statusCode, r.body).toBe(200)
    expect(r.json()).toMatchObject({ derivar: 'no', respuesta: expect.stringContaining('primer paso') })
    const aud = await pool.query("SELECT detalle FROM auditoria WHERE accion = 'familia.acompanante' ORDER BY id DESC LIMIT 1")
    expect(aud.rows[0].detalle).toEqual({ derivar: 'no', origen: 'agente' })
    expect(JSON.stringify(aud.rows[0])).not.toContain('privado')
  })

  it('una pregunta de riesgo no llega al agente; si el agente falla, se ofrece la terapeuta', async () => {
    const entradas: unknown[] = []
    let falla = false
    const espia = construirApp({ JWT_SECRETO: 'prueba-'.repeat(8), FRONTEND_ORIGEN: ORIGEN, PRODUCCION: false }, pool, {
      limiteAuthPorMinuto: 10_000,
      acompanante: {
        async responder(e) {
          entradas.push(e)
          if (falla) throw new Error('caído')
          return { respuesta: 'Haga solo el primer paso.', derivar: 'no' }
        },
      },
    })
    const enEspia = (pregunta: string) =>
      espia.inject({ method: 'POST', url: url(), payload: { pregunta }, headers: { authorization: `Bearer ${tokens.marcela}`, origin: ORIGEN } })
    try {
      const urgente = (await enEspia('Se golpea la cabeza cuando lo intento')).json()
      expect(urgente).toMatchObject({ derivar: 'urgente', respuesta: expect.stringContaining('Necesito ayuda ahora') })
      expect((await enEspia('¿Le doy el remedio antes de la pausa?')).json().derivar).toBe('terapeuta')
      expect(entradas).toHaveLength(0)

      expect((await enEspia('¿Qué hago si se aburre?')).json()).toEqual({ respuesta: 'Haga solo el primer paso.', derivar: 'no' })
      // Al agente le llega la tarea, la inicial y los resultados; nunca lo que escribió la familia.
      const e = entradas[0] as { nino: object; resultados: object[]; tarea: { titulo: string } }
      expect(e.nino).toEqual({ inicial: 'T.', edad: expect.any(Number) })
      expect(e.tarea.titulo).toBe('Pausa de movimiento antes de las tareas')
      expect(e.resultados.length).toBeGreaterThan(0)
      expect(JSON.stringify(e)).not.toMatch(/Se sentó|Marcela|privado/)

      falla = true
      expect((await enEspia('¿Qué hago si se aburre?')).json()).toMatchObject({ derivar: 'terapeuta', respuesta: expect.stringContaining('terapeuta') })
      const aud = await pool.query("SELECT detalle FROM auditoria WHERE accion = 'familia.acompanante' ORDER BY id DESC LIMIT 1")
      expect(aud.rows[0].detalle).toEqual({ derivar: 'terapeuta', origen: 'sin_agente' })
    } finally {
      await espia.close()
    }
  })

  it('valida la pregunta y la tarea; nadie más lo usa', async () => {
    expect((await post('marcela', url(), { pregunta: 'x'.repeat(301) })).statusCode).toBe(400)
    expect((await post('marcela', url(), { pregunta: 'ab' })).statusCode).toBe(400)
    expect((await post('marcela', `${F}/tareas/${s.familia['t-rutina']}/acompanante`, { pregunta: '¿Cómo la hago?' })).statusCode).toBe(400)
    expect((await post('jorge', url(), { pregunta: '¿Cómo la hago?' })).statusCode).toBe(403)
    expect((await post('daniela', url(), { pregunta: '¿Cómo la hago?' })).statusCode).toBe(403)
  })

  it('tiene su propio límite de preguntas por minuto', async () => {
    const otra = construirApp({ JWT_SECRETO: 'prueba-'.repeat(8), FRONTEND_ORIGEN: ORIGEN, PRODUCCION: false }, pool, { limiteAuthPorMinuto: 10_000 })
    try {
      const estados: number[] = []
      for (let i = 0; i < 11; i++)
        estados.push(
          (await otra.inject({ method: 'POST', url: url(), payload: { pregunta: '¿Cuánto dura?' }, headers: { authorization: `Bearer ${tokens.marcela}`, origin: ORIGEN } }))
            .statusCode,
        )
      expect(estados.slice(0, 10).every((x) => x === 200)).toBe(true)
      expect(estados[10]).toBe(429)
    } finally {
      await otra.close()
    }
  })
})
