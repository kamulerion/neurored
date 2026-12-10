import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as mockAdmin from '../mock/admin'
import * as mockDocente from '../mock/docente'
import * as mockFamilia from '../mock/familia'
import * as mockSalud from '../mock/salud'
import * as mockTerapeuta from '../mock/terapeuta'
import { leer } from '../mock/store'
import * as auth from './auth'
import { admin } from './admin'
import { fijarToken, usarFetch } from './cliente'
import * as docente from './docente'
import { familia } from './familia'
import * as salud from './salud'
import * as terapeuta from './terapeuta'

/**
 * Contrato frontend ↔ API real: con una API en marcha (datos de la semilla del backend), cada
 * consulta de cada perfil debe tener la misma forma (campos y tipos) que la de los datos ficticios
 * con que se construyeron las pantallas. Solo corre si se define NEURORED_API_URL, por ejemplo:
 *
 *   NEURORED_API_URL=http://127.0.0.1:3001 npx vitest run src/api/http/contrato.node.test.ts
 *
 * La API debe usar una base recién sembrada (`npm run db:reset` en backend/): la prueba solo lee,
 * pero abrir una ficha u orientación la marca como vista.
 */

const SALTO = String.fromCharCode(10)
const API = process.env.NEURORED_API_URL?.replace(/\/+$/, '')

// ---------- Forma de una respuesta ----------

type Forma = string | Forma[] | { [k: string]: Forma }

/** Campos y tipos; en una lista, la unión de los campos de todos sus elementos. */
function forma(v: unknown): Forma {
  if (v === null || v === undefined) return 'nulo'
  if (Array.isArray(v)) {
    if (!v.length) return []
    return [v.map(forma).reduce(unir)]
  }
  if (typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, forma(x)]))
  return typeof v
}

function unir(a: Forma, b: Forma): Forma {
  if (a === 'nulo') return b
  if (b === 'nulo' || typeof a === 'string' || typeof b === 'string') return a
  if (Array.isArray(a) && Array.isArray(b)) return a.length && b.length ? [unir(a[0]!, b[0]!)] : a.length ? a : b
  if (Array.isArray(a) || Array.isArray(b)) return a
  const r: Record<string, Forma> = { ...b }
  for (const [k, x] of Object.entries(a)) r[k] = k in b ? unir(x, b[k]!) : x
  return r
}

/** Diferencias de la API respecto de los datos ficticios. Un campo nulo o una lista vacía no se compara. */
function diferencias(ficticio: Forma, real: Forma, ruta = ''): string[] {
  if (ficticio === 'nulo' || real === 'nulo') return []
  if (Array.isArray(ficticio) || Array.isArray(real)) {
    if (!Array.isArray(ficticio) || !Array.isArray(real)) return [`${ruta}: lista ↔ ${Array.isArray(real) ? 'otro' : 'lista'}`]
    return ficticio.length && real.length ? diferencias(ficticio[0]!, real[0]!, `${ruta}[]`) : []
  }
  if (typeof ficticio === 'string' || typeof real === 'string') return ficticio === real ? [] : [`${ruta}: ${String(ficticio)} ↔ ${String(real)}`]
  const d: string[] = []
  for (const k of Object.keys(ficticio)) {
    if (k in real) d.push(...diferencias(ficticio[k]!, real[k]!, `${ruta}.${k}`))
    else d.push(`${ruta}.${k}: falta en la API`)
  }
  for (const k of Object.keys(real)) if (!(k in ficticio)) d.push(`${ruta}.${k}: sobra en la API`)
  return d
}

// ---------- Sesiones ----------

function totp(secretoBase32: string, ahora = Date.now()): string {
  const alfabeto = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const c of secretoBase32.replace(/=+$/, '')) bits += alfabeto.indexOf(c).toString(2).padStart(5, '0')
  const clave = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))
  const contador = Buffer.alloc(8)
  contador.writeBigUInt64BE(BigInt(Math.floor(ahora / 30_000)))
  const h = createHmac('sha1', clave).update(contador).digest()
  const o = h[h.length - 1]! & 0xf
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

/** Los datos de demostración son ficticios: se leen de la semilla del backend. */
function demo() {
  const semilla = readFileSync(path.resolve(process.cwd(), '../backend/scripts/semilla.ts'), 'utf8')
  const valor = (n: string) => semilla.match(new RegExp(`${n} = '([^']+)'`))![1]!
  return { clave: valor('CLAVE_DEMO'), totp: valor('SECRETO_TOTP_DEMO') }
}

/** fetch con frasco de cookies (en Node no hay navegador que las guarde). */
function fetchConCookies(): typeof fetch {
  const frasco = new Map<string, string>()
  return (async (ruta: string, init: RequestInit) => {
    const headers = { ...(init.headers as Record<string, string>), cookie: [...frasco].map(([k, v]) => `${k}=${v}`).join('; ') }
    const r = await fetch(`${API}${ruta}`, { ...init, headers })
    for (const c of r.headers.getSetCookie()) {
      const [par] = c.split(';')
      const [k, v] = par!.split('=')
      if (v) frasco.set(k!, v)
      else frasco.delete(k!)
    }
    return r
  }) as typeof fetch
}

async function ingresarApi(email: string) {
  const d = demo()
  fijarToken(null)
  usarFetch(fetchConCookies())
  const r = await auth.iniciarSesion(email, d.clave)
  if (r.requiere2Pasos) await auth.verificarCodigo(totp(d.totp))
}

function ingresarFicticio(email: string) {
  const u = leer().usuarios.find((x) => x.email === email)!
  sessionStorage.setItem('neurored:sesion', JSON.stringify({ usuarioId: u.id, verificado: true }))
}

/**
 * Campos opcionales de `Usuario` que los datos ficticios no siempre traen (y la API sí), o que solo
 * usa administración (`ninosACargo`, F04, aún sin API). Ninguna pantalla de estos perfiles depende de ellos.
 */
const OPCIONALES_USUARIO = /^\.(usuario|docente|profesional)\.(activo|dosPasosActiva|ultimoIngreso|ninosACargo): /

/** Pide lo mismo a la API (con la sesión de `email`) y a los datos ficticios, y compara. */
async function comparar<T>(email: string, real: () => Promise<T>, ficticio: () => Promise<T>) {
  await ingresarApi(email)
  const a = await real()
  ingresarFicticio(email)
  const b = await ficticio()
  return { real: a, ficticio: b, diferencias: diferencias(forma(b), forma(a)).filter((d) => !OPCIONALES_USUARIO.test(d)) }
}

const ADMIN = 'admin@neurored.test'

const porCodigo = <F extends { nino: { id: string; codigo?: string } }>(filas: F[], codigo: string) => filas.find((f) => f.nino.codigo === codigo)!.nino.id

describe.skipIf(!API)('contrato con la API real', () => {
  beforeAll(() => {
    if (typeof Headers.prototype.getSetCookie !== 'function') throw new Error('Se necesita Node 20 o superior')
  })
  afterAll(() => fijarToken(null))

  const casos: [string, string, () => Promise<{ diferencias: string[] }>][] = [
    ['terapeuta', 'pendientes', () => comparar('daniela@neurored.test', terapeuta.pendientes, mockTerapeuta.pendientes)],
    ['terapeuta', 'niños', () => comparar('daniela@neurored.test', terapeuta.ninos, mockTerapeuta.ninos)],
    ['terapeuta', 'alertas', () => comparar('daniela@neurored.test', terapeuta.alertas, mockTerapeuta.alertas)],
    ['terapeuta', 'cuenta', () => comparar('daniela@neurored.test', terapeuta.cuenta, mockTerapeuta.cuenta)],
    ['docente', 'estudiantes', () => comparar('rodrigo@neurored.test', docente.estudiantes, mockDocente.estudiantes)],
    ['docente', 'observaciones', () => comparar('rodrigo@neurored.test', docente.observaciones, mockDocente.observaciones)],
    ['docente', 'cuenta', () => comparar('rodrigo@neurored.test', docente.cuenta, mockDocente.cuenta)],
    ['salud', 'pacientes', () => comparar('soto@neurored.test', salud.pacientes, mockSalud.pacientes)],
    ['salud', 'indicaciones', () => comparar('soto@neurored.test', salud.indicaciones, mockSalud.indicaciones)],
    ['salud', 'cuenta', () => comparar('soto@neurored.test', salud.cuenta, mockSalud.cuenta)],
    ['familia', 'permisos', () => comparar('marcela@neurored.test', familia.permisos, mockFamilia.permisos)],
    ['familia', 'inicio', () => comparar('marcela@neurored.test', familia.inicio, mockFamilia.inicio)],
    ['familia', 'tareas', () => comparar('marcela@neurored.test', familia.tareas, mockFamilia.tareas)],
    ['familia', 'glosario', () => comparar('marcela@neurored.test', familia.glosario, mockFamilia.glosario)],
    ['familia', 'cápsulas', () => comparar('marcela@neurored.test', familia.capsulas, mockFamilia.capsulas)],
    ['familia', 'cuenta', () => comparar('marcela@neurored.test', familia.cuenta, mockFamilia.cuenta)],
    ['admin', 'impacto del mes', () => comparar(ADMIN, () => admin.impacto('mes'), () => mockAdmin.impacto('mes'))],
    ['admin', 'impacto del año', () => comparar(ADMIN, () => admin.impacto('anio'), () => mockAdmin.impacto('anio'))],
    ['admin', 'impacto de T.O.', () => comparar(ADMIN, () => admin.impactoDisciplina('terapia_ocupacional'), () => mockAdmin.impactoDisciplina('terapia_ocupacional'))],
    ['admin', 'reporte', () => comparar(ADMIN, admin.reporte, mockAdmin.reporte)],
    ['admin', 'equipo', () => comparar(ADMIN, admin.equipo, mockAdmin.equipo)],
    ['admin', 'personas', () => comparar(ADMIN, admin.personas, mockAdmin.personas)],
    ['admin', 'niños', () => comparar(ADMIN, admin.ninos, mockAdmin.ninos)],
    ['admin', 'cuenta', () => comparar(ADMIN, admin.cuenta, mockAdmin.cuenta)],
  ]

  it.each(casos)('%s · %s', async (_, __, caso) => {
    expect((await caso()).diferencias.join(SALTO)).toBe('')
  })

  // Las consultas de un niño o niña: el id de la API y el ficticio se buscan por su código.
  it('terapeuta · ficha, registros, historial y fuentes de T.', async () => {
    const yo = 'daniela@neurored.test'
    await ingresarApi(yo)
    const real = porCodigo(await terapeuta.ninos(), 'NR-0142')
    ingresarFicticio(yo)
    const fict = porCodigo(await mockTerapeuta.ninos(), 'NR-0142')
    const d: string[] = []
    for (const [nombre, f, m] of [
      ['ficha', terapeuta.ficha, mockTerapeuta.ficha],
      ['registros', terapeuta.registros, mockTerapeuta.registros],
      ['historial', terapeuta.historial, mockTerapeuta.historial],
      ['fuentes', terapeuta.fuentesDisponibles, mockTerapeuta.fuentesDisponibles],
    ] as [string, (id: string) => Promise<unknown>, (id: string) => Promise<unknown>][]) {
      d.push(...(await comparar(yo, () => f(real), () => m(fict))).diferencias.map((x) => `${nombre}${x}`))
    }
    expect(d.join(SALTO)).toBe('')
  })

  it('terapeuta · detalle de una propuesta y de una alerta', async () => {
    const yo = 'daniela@neurored.test'
    const ids = await comparar(yo, terapeuta.pendientes, mockTerapeuta.pendientes)
    const de = (p: typeof ids.real, tipo: string) => p.porRevisar.find((x) => x.tipo === tipo)!.id
    const d = [
      ...(await comparar(yo, () => terapeuta.propuesta(de(ids.real, 'propuesta')), () => mockTerapeuta.propuesta(de(ids.ficticio, 'propuesta')))).diferencias,
      ...(await comparar(yo, () => terapeuta.alerta(de(ids.real, 'alerta')), () => mockTerapeuta.alerta(de(ids.ficticio, 'alerta')))).diferencias,
    ]
    expect(d.join(SALTO)).toBe('')
  })

  it('docente · orientación de T. y salud · evolución de T.', async () => {
    const rodrigo = 'rodrigo@neurored.test'
    await ingresarApi(rodrigo)
    const realD = porCodigo((await docente.estudiantes()).filas, 'NR-0142')
    ingresarFicticio(rodrigo)
    const fictD = porCodigo((await mockDocente.estudiantes()).filas, 'NR-0142')
    const soto = 'soto@neurored.test'
    await ingresarApi(soto)
    const realS = porCodigo((await salud.pacientes()).filas, 'NR-0142')
    ingresarFicticio(soto)
    const fictS = porCodigo((await mockSalud.pacientes()).filas, 'NR-0142')
    const d = [
      ...(await comparar(rodrigo, () => docente.estudiante(realD), () => mockDocente.estudiante(fictD))).diferencias,
      ...(await comparar(soto, () => salud.evolucion(realS, 'todo'), () => mockSalud.evolucion(fictS, 'todo'))).diferencias,
    ]
    expect(d.join(SALTO)).toBe('')
  })

  it('admin · cuenta de una terapeuta del equipo', async () => {
    const daniela = (f: { filas: { id: string; email: string }[] }) => f.filas.find((x) => x.email === 'daniela@neurored.test')!.id
    const ids = await comparar(ADMIN, admin.equipo, mockAdmin.equipo)
    const d = (await comparar(ADMIN, () => admin.cuentaEquipo(daniela(ids.real)), () => mockAdmin.cuentaEquipo(daniela(ids.ficticio))))
      .diferencias
    expect(d.join(SALTO)).toBe('')
  })

  it('admin · ficha administrativa, vínculos y consentimientos de T.', async () => {
    const deCodigo = (f: { filas: { id: string; codigo: string }[] }) => f.filas.find((x) => x.codigo === 'NR-0142')!.id
    const ids = await comparar(ADMIN, admin.ninos, mockAdmin.ninos)
    const d = (await comparar(ADMIN, () => admin.nino(deCodigo(ids.real)), () => mockAdmin.nino(deCodigo(ids.ficticio)))).diferencias
    expect(d.join(SALTO)).toBe('')
  })

  it('familia · tarea de hoy, informe, término y cápsula', async () => {
    const yo = 'marcela@neurored.test'
    const ini = await comparar(yo, familia.inicio, mockFamilia.inicio)
    const d = [
      ...(await comparar(yo, () => familia.tarea(ini.real.tareaHoy!.id), () => mockFamilia.tarea(ini.ficticio.tareaHoy!.id))).diferencias,
      ...(await comparar(yo, () => familia.informe(ini.real.informe!.id), () => mockFamilia.informe(ini.ficticio.informe!.id))).diferencias,
      ...(await comparar(yo, () => familia.termino('regulacion'), () => mockFamilia.termino('regulacion'))).diferencias,
      ...(await comparar(yo, () => familia.capsula('cap-anticipar'), () => mockFamilia.capsula('cap-anticipar'))).diferencias,
    ]
    expect(d.join(SALTO)).toBe('')
  })
})
