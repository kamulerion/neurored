import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import 'dotenv/config'
import { comoUsuario, crearPool, type Pool } from '../../src/db.ts'
import { analistaSimulado, traductorSimulado, type EntradaAnalista } from '../../src/modulos/agentes/analista.ts'
import { buscadorTextoCompleto } from '../../src/modulos/busqueda/busqueda.ts'
import { CLAVE_DESARROLLO, crearCifrador } from '../../src/modulos/cifrado/cifrado.ts'
import { crearServicioTerapeuta } from '../../src/modulos/terapeuta/servicio.ts'
import { migrar } from '../../scripts/migrar.ts'
import { sembrar, type Semilla } from '../../scripts/semilla.ts'

/**
 * Recuperación de registros para el Agente Analista con la búsqueda de texto completo
 * (010_busqueda.sql): relevancia en español sin tildes, salud fuera del índice y RLS.
 */

const URL = process.env.TEST_DATABASE_URL
if (!URL) throw new Error('Define TEST_DATABASE_URL para las pruebas de integración (ver .env.example)')

let pool: Pool
let s: Semilla
let planN1: string
let recreo: string
const relleno: string[] = []

beforeAll(async () => {
  await migrar(URL, { reset: true, silencioso: true })
  s = await sembrar(URL)
  pool = crearPool(URL)
  planN1 = (await pool.query<{ id: string }>('SELECT id FROM plan_terapeutico WHERE nino_id = $1', [s.ninos.n1])).rows[0]!.id
  const daniela = s.usuarios['terapeuta-daniela']
  const insertar = async (diasAtras: number, titulo: string, detalle: string) =>
    (await pool.query<{ id: string }>(
      `INSERT INTO registro (plan_id, tipo, autor_id, disciplina, fecha, titulo, detalle)
       VALUES ($1, 'sesion', $2, 'terapia_ocupacional', now() - make_interval(days => $3), $4, $5) RETURNING id`,
      [planN1, daniela, diasAtras, titulo, detalle],
    )).rows[0]!.id
  // Un registro antiguo que responde la pregunta y varios más recientes que no.
  recreo = await insertar(60, 'Vuelta a la sala', 'Después del recreo le cuesta volver a concentrarse; ayudó un minuto de respiración.')
  for (let i = 0; i < 4; i++) relleno.push(await insertar(30 + i, `Trazo ${i}`, 'Trabajo de motricidad fina con pinzas y plasticina.'))
}, 60_000)

afterAll(async () => {
  await pool?.end()
})

describe('búsqueda de texto completo en los registros', () => {
  it('encuentra el registro sin importar tildes ni la forma de las palabras', async () => {
    const rangos = await comoUsuario(pool, s.usuarios['terapeuta-daniela']!, (c) =>
      buscadorTextoCompleto.rangos(c, planN1, '¿Qué hacemos despues de los recreos para que se concentre?'),
    )
    expect(rangos.get(recreo)).toBeGreaterThan(0)
    for (const id of relleno) expect(rangos.has(id)).toBe(false)
  })

  it('no indexa las indicaciones de salud', async () => {
    const sal = (await pool.query<{ busqueda: string | null }>('SELECT busqueda FROM registro WHERE id = $1', [s.terapeuta['sal-1']])).rows[0]!
    expect(sal.busqueda).toBeNull()
    const rangos = await comoUsuario(pool, s.usuarios['terapeuta-daniela']!, (c) => buscadorTextoCompleto.rangos(c, planN1, 'Cambio de horario del tratamiento'))
    expect(rangos.has(s.terapeuta['sal-1']!)).toBe(false)
  })

  it('respeta la seguridad por filas: sin consentimiento no encuentra nada', async () => {
    const rangos = await comoUsuario(pool, s.usuarios['terapeuta-paula']!, (c) => buscadorTextoCompleto.rangos(c, planN1, 'recreo concentrarse'))
    expect(rangos.size).toBe(0)
  })

  it('una pregunta sin palabras útiles no falla', async () => {
    const rangos = await comoUsuario(pool, s.usuarios['terapeuta-daniela']!, (c) => buscadorTextoCompleto.rangos(c, planN1, '¿ y de la ?'))
    expect(rangos.size).toBe(0)
  })
})

describe('el Analista recibe los registros recuperados', () => {
  it('entrega el registro relevante antiguo, los recientes y solo las fuentes elegidas', async () => {
    let recibida: EntradaAnalista | undefined
    const espia = { proponer: async (e: EntradaAnalista) => ((recibida = e), analistaSimulado.proponer(e)) }
    const servicio = crearServicioTerapeuta(pool, espia, traductorSimulado, crearCifrador(CLAVE_DESARROLLO))
    const actor = { id: s.usuarios['terapeuta-daniela']!, rol: 'terapeuta' as const, activo: true }
    await servicio.pedirPropuesta(actor, s.ninos.n1!, { pregunta: '¿Cómo le va al volver del recreo?', fuentes: ['sesion', 'hogar'] })

    const ids = recibida!.registros.map((r) => r.id)
    expect(ids).toContain(recreo)
    expect(recibida!.registros.every((r) => r.tipo === 'sesion')).toBe(true)
    // Los rellenos no coinciden y no son de los dos más recientes: quedan fuera.
    expect(relleno.some((id) => ids.includes(id))).toBe(false)
    // Siguen ordenados del más reciente al más antiguo.
    const fechas = recibida!.registros.map((r) => r.fecha)
    expect([...fechas].sort().reverse()).toEqual(fechas)
  })
})
