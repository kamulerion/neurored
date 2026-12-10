import { hoyISO, sumarDias } from '@/lib/fechas'
import type { Alerta, Duda, OpinionCapsula, PerfilLectura, Usuario } from '../types'
import * as fixtures from './fixtures'
import { capsulas, glosario, perfilLecturaInicial, semillaFamilia } from './fixturesFamilia'
import { semillaTerapeuta } from './fixturesTerapeuta'

/**
 * Estado en memoria del modo de datos ficticios. Se guarda en localStorage para
 * que la demo sobreviva a una recarga: si el terapeuta aprueba algo, la familia
 * lo ve al entrar con su cuenta. `reiniciarDatos()` vuelve al estado inicial.
 */

const KEY = 'neurored:mock-db:v4'

/** Último ingreso de cada cuenta del equipo (F06), relativo a hoy. */
const ULTIMO_INGRESO: Record<string, (hoy: string) => string> = {
  'u-terapeuta-daniela': (h) => `${h}T08:02`,
  'u-terapeuta-paula': (h) => `${sumarDias(h, -1)}T18:20`,
  'u-terapeuta-javier': (h) => `${sumarDias(h, -1)}T09:45`,
  'u-terapeuta-valentina': (h) => `${sumarDias(h, -2)}T15:10`,
  'u-terapeuta-tomas': (h) => `${sumarDias(h, -3)}T11:30`,
  'u-terapeuta-sofia': (h) => `${sumarDias(h, -1)}T16:05`,
  'u-terapeuta-ignacio': (h) => `${sumarDias(h, -6)}T10:00`,
  'u-terapeuta-carla': (h) => `${sumarDias(h, -48)}T12:40`,
}

function semilla() {
  const hoy = hoyISO()
  const fam = semillaFamilia(hoy)
  const ter = semillaTerapeuta(hoy)
  return {
    usuarios: structuredClone(fixtures.usuarios).map((u): Usuario => ({ ...u, ultimoIngreso: ULTIMO_INGRESO[u.id]?.(hoy) })),
    ninos: structuredClone(fixtures.ninos),
    vinculos: structuredClone(fixtures.vinculos),
    consentimientos: structuredClone(fixtures.consentimientos),
    tareas: [...fam.tareas, ...ter.tareasEquipo],
    registros: [...fam.registros, ...ter.registrosHogarEquipo],
    informes: [...fam.informes, ...ter.informesPendientes],
    objetivos: [...fam.objetivos, ...ter.objetivosEquipo],
    sesiones: fam.sesiones,
    estrategias: ter.estrategias,
    /** Sesiones registradas, observaciones del aula e indicaciones de salud. */
    registrosEquipo: ter.registrosEquipo,
    propuestas: ter.propuestas,
    orientaciones: ter.orientaciones,
    historial: ter.historial,
    limitesSemana: ter.limitesSemana,
    notificaciones: {} as Record<string, { propuestas: boolean; alertas: boolean; registros: boolean }>,
    /** Avisos de docente y salud (D08, E07). */
    preferencias: {} as Record<string, Record<string, boolean>>,
    glosario: structuredClone(glosario),
    capsulas: structuredClone(capsulas),
    /** Términos guardados por usuario (B11, B15). */
    glosarioGuardado: { 'u-cuidadora-marcela': ['regulacion', 'motricidad-fina', 'anticipacion', 'propioceptivo'] } as Record<string, string[]>,
    capsulasVistas: { 'u-cuidadora-marcela': ['cap-anticipar'] } as Record<string, string[]>,
    opinionesCapsula: {} as Record<string, Record<string, OpinionCapsula>>,
    perfilesLectura: { 'u-cuidadora-marcela': structuredClone(perfilLecturaInicial) } as Record<string, PerfilLectura>,
    alertas: ter.alertas as Alerta[],
    dudas: [] as Duda[],
    /** Encuesta breve de comprensión y carga (1 a 5) de cada persona cuidadora. */
    encuestas: [] as { autorId: string; ninoId: string; comprension: number; carga: number; respondidaEn: string }[],
    /** Intentos fallidos de inicio de sesión por email (RNF02: bloqueo tras 5). */
    intentosFallidos: {} as Record<string, number>,
    bloqueadoHasta: {} as Record<string, string>,
  }
}

export type MockDb = ReturnType<typeof semilla>

function cargar(): MockDb {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return { ...semilla(), ...(JSON.parse(raw) as Partial<MockDb>) }
  } catch {
    // datos corruptos: se parte de cero
  }
  return semilla()
}

let db: MockDb = cargar()

export function leer(): MockDb {
  return db
}

/** Aplica un cambio y lo persiste. */
export function escribir(cambio: (db: MockDb) => void): void {
  cambio(db)
  try {
    localStorage.setItem(KEY, JSON.stringify(db))
  } catch {
    // sin almacenamiento disponible: el cambio vive solo en memoria
  }
}

export function reiniciarDatos(): void {
  db = semilla()
  localStorage.removeItem(KEY)
}

/** Simula la latencia de la red para que los estados de carga se vean en la demo. */
export function latencia<T>(valor: T, ms = 350): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(structuredClone(valor)), ms))
}
