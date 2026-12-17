import { fileURLToPath } from 'node:url'
import path from 'node:path'
import pg from 'pg'
import { hashClave, normalizarCodigoRespaldo, sha256 } from '../src/modulos/auth/credenciales.ts'
import { sembrarImpacto } from './semilla-impacto.ts'
import { sembrarFamilia } from './semilla-familia.ts'
import { sembrarTerapeuta } from './semilla-terapeuta.ts'

/**
 * Datos ficticios de desarrollo y prueba, los mismos de `frontend/src/api/mock/fixtures.ts`.
 * Ningún dato es real (restricción del proyecto). Se niega a correr en producción.
 */

export const CLAVE_DEMO = 'neurored-demo-2026'
/** Secreto TOTP de demostración (base32). Configúralo en una app autenticadora para obtener el código. */
export const SECRETO_TOTP_DEMO = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
export const CODIGO_RESPALDO_DEMO = 'NR-RESPALDO-01'

type Rol = 'cuidador' | 'terapeuta' | 'docente' | 'salud' | 'admin'
interface UsuarioSemilla {
  clave: string
  rol: Rol
  nombre: string
  nombreCorto: string
  iniciales: string
  email: string
  telefono?: string
  disciplina?: string
  cargo?: string
  institucion?: string
  activo?: boolean
  sin2Pasos?: boolean
}

const terapeuta = (clave: string, nombre: string, iniciales: string, disciplina: string, extra: Partial<UsuarioSemilla> = {}): UsuarioSemilla => ({
  clave: `terapeuta-${clave}`,
  rol: 'terapeuta',
  nombre,
  nombreCorto: nombre,
  iniciales,
  email: `${clave}@neurored.test`,
  disciplina,
  ...extra,
})

export const USUARIOS: UsuarioSemilla[] = [
  { clave: 'cuidadora-marcela', rol: 'cuidador', nombre: 'Marcela P.', nombreCorto: 'Marcela', iniciales: 'MP', email: 'marcela@neurored.test', telefono: '+56 9 0000 0000' },
  terapeuta('daniela', 'Daniela M.', 'DM', 'terapia_ocupacional'),
  terapeuta('paula', 'Paula R.', 'PR', 'fonoaudiologia'),
  { clave: 'docente-rodrigo', rol: 'docente', nombre: 'Rodrigo A.', nombreCorto: 'Prof. Rodrigo A.', iniciales: 'RA', email: 'rodrigo@neurored.test', cargo: 'Profesor PIE', institucion: 'Colegio Los Aromos' },
  { clave: 'salud-soto', rol: 'salud', nombre: 'Dra. Soto', nombreCorto: 'Dra. Soto', iniciales: 'DS', email: 'soto@neurored.test', cargo: 'Neuróloga', institucion: 'Centro de Salud Las Acacias' },
  { clave: 'admin-fundacion', rol: 'admin', nombre: 'Andrea R.', nombreCorto: 'Andrea', iniciales: 'AR', email: 'admin@neurored.test', cargo: 'Administración de la fundación' },
  terapeuta('javier', 'Javier L.', 'JL', 'psicologia'),
  terapeuta('valentina', 'Valentina C.', 'VC', 'terapia_ocupacional'),
  terapeuta('tomas', 'Tomás H.', 'TH', 'fonoaudiologia'),
  terapeuta('sofia', 'Sofía T.', 'ST', 'psicopedagogia'),
  terapeuta('ignacio', 'Ignacio P.', 'IP', 'neurociencias'),
  terapeuta('carla', 'Carla V.', 'CV', 'equinoterapia', { activo: false, sin2Pasos: true }),
]

export const NINOS = [
  { clave: 'n1', codigo: 'NR-0142', inicial: 'T.', edad: 8, equipo: ['terapia_ocupacional', 'fonoaudiologia', 'psicologia'], curso: '3° básico' },
  { clave: 'n2', codigo: 'NR-0158', inicial: 'M.', edad: 6, equipo: ['terapia_ocupacional', 'equinoterapia'] },
  { clave: 'n3', codigo: 'NR-0103', inicial: 'J.', edad: 10, equipo: ['terapia_ocupacional', 'psicopedagogia'] },
  { clave: 'n4', codigo: 'NR-0119', inicial: 'B.', edad: 9, equipo: ['psicologia'], curso: '3° básico' },
  { clave: 'n5', codigo: 'NR-0131', inicial: 'F.', edad: 10, equipo: ['psicopedagogia'], curso: '4° básico' },
  { clave: 'n6', codigo: 'NR-0127', inicial: 'A.', edad: 9, equipo: ['neurociencias', 'psicologia'] },
]

const VINCULOS: { usuario: string; nino: string; parentesco?: string; representante?: boolean }[] = [
  { usuario: 'cuidadora-marcela', nino: 'n1', parentesco: 'Madre y representante legal', representante: true },
  { usuario: 'terapeuta-daniela', nino: 'n1' },
  { usuario: 'terapeuta-daniela', nino: 'n2' },
  { usuario: 'terapeuta-daniela', nino: 'n3' },
  { usuario: 'terapeuta-paula', nino: 'n1' },
  { usuario: 'docente-rodrigo', nino: 'n1' },
  { usuario: 'salud-soto', nino: 'n1' },
  { usuario: 'docente-rodrigo', nino: 'n4' },
  { usuario: 'docente-rodrigo', nino: 'n5' },
  { usuario: 'salud-soto', nino: 'n6' },
]

const ALCANCE = {
  terapeuta: 'Ve el plan completo, los registros de la casa y los informes del equipo.',
  escuela: 'Ve solo las estrategias para el aula. Nunca ve diagnósticos ni medicación.',
  salud: 'Ve la evolución integral y registra indicaciones.',
}

const CONSENTIMIENTOS: { nino: string; actor: keyof typeof ALCANCE; usuario?: string; especialidad?: string; alcance?: string; hasta?: string; otorgado: string | null }[] = [
  { nino: 'n1', actor: 'terapeuta', usuario: 'terapeuta-daniela', otorgado: '2026-10-29' },
  { nino: 'n1', actor: 'escuela', usuario: 'docente-rodrigo', hasta: '2027-06-30', otorgado: '2026-11-05' },
  { nino: 'n1', actor: 'salud', usuario: 'salud-soto', hasta: '2027-06-30', otorgado: '2026-11-05' },
  { nino: 'n1', actor: 'salud', especialidad: 'Psiquiatra', alcance: 'Nadie de este tipo puede ver la información de T.', otorgado: null },
  { nino: 'n2', actor: 'terapeuta', usuario: 'terapeuta-daniela', otorgado: '2026-10-29' },
  { nino: 'n3', actor: 'terapeuta', usuario: 'terapeuta-daniela', otorgado: '2026-09-14' },
  { nino: 'n4', actor: 'escuela', usuario: 'docente-rodrigo', hasta: '2027-06-30', otorgado: '2026-08-12' },
  // Autorización vencida: el docente ve el nombre en su lista, pero no la información (D06).
  { nino: 'n5', actor: 'escuela', usuario: 'docente-rodrigo', hasta: '2026-11-20', otorgado: '2026-03-20' },
  { nino: 'n6', actor: 'salud', usuario: 'salud-soto', hasta: '2027-06-30', otorgado: '2026-09-02' },
]

export interface Semilla {
  usuarios: Record<string, string>
  ninos: Record<string, string>
  /** Estrategias, objetivos, registros, tareas… por su clave del frontend ("e-pausas", "sal-1"). */
  terapeuta: Record<string, string>
  /** Informe aprobado, tarea terminada… del lado de la familia ("inf-to-1", "t-rutina"). */
  familia: Record<string, string>
}

export async function sembrar(url: string): Promise<Semilla> {
  if (process.env.PRODUCCION === 'true' || process.env.NODE_ENV === 'production') {
    throw new Error('La semilla de datos ficticios no se ejecuta en producción.')
  }
  const c = new pg.Client({ connectionString: url })
  await c.connect()
  try {
    await c.query('BEGIN')
    const existe = await c.query('SELECT 1 FROM usuario LIMIT 1')
    if (existe.rowCount) throw new Error('La base ya tiene datos: usa `npm run db:reset` para empezar de cero.')

    const fundacion = (await c.query<{ id: string }>("INSERT INTO fundacion (nombre) VALUES ('Fundación de demostración') RETURNING id")).rows[0]!.id
    const claveHash = await hashClave(CLAVE_DEMO)
    const usuarios: Record<string, string> = {}
    for (const u of USUARIOS) {
      const dosPasos = u.rol === 'terapeuta' || u.rol === 'salud' || u.rol === 'admin'
      const r = await c.query<{ id: string }>(
        `INSERT INTO usuario (fundacion_id, rol, email, clave_hash, nombre, nombre_corto, iniciales, telefono, disciplina, cargo,
           institucion, requiere_2_pasos, totp_secreto, activo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
        [fundacion, u.rol, u.email, claveHash, u.nombre, u.nombreCorto, u.iniciales, u.telefono ?? null, u.disciplina ?? null,
          u.cargo ?? null, u.institucion ?? null, dosPasos, dosPasos && !u.sin2Pasos ? SECRETO_TOTP_DEMO : null, u.activo ?? true],
      )
      usuarios[u.clave] = r.rows[0]!.id
      if (dosPasos && !u.sin2Pasos) {
        await c.query('INSERT INTO codigo_respaldo (usuario_id, codigo_hash) VALUES ($1, $2)', [r.rows[0]!.id, sha256(normalizarCodigoRespaldo(CODIGO_RESPALDO_DEMO))])
      }
    }

    const ninos: Record<string, string> = {}
    for (const n of NINOS) {
      const r = await c.query<{ id: string }>(
        'INSERT INTO nino (fundacion_id, codigo, inicial, edad, equipo, curso) VALUES ($1,$2,$3,$4,$5::disciplina[],$6) RETURNING id',
        [fundacion, n.codigo, n.inicial, n.edad, n.equipo, n.curso ?? null],
      )
      ninos[n.clave] = r.rows[0]!.id
      await c.query('INSERT INTO plan_terapeutico (nino_id) VALUES ($1)', [r.rows[0]!.id])
    }

    for (const v of VINCULOS) {
      await c.query('INSERT INTO vinculo (usuario_id, nino_id, parentesco, es_representante) VALUES ($1,$2,$3,$4)', [
        usuarios[v.usuario], ninos[v.nino], v.parentesco ?? null, v.representante ?? false,
      ])
    }

    const representante = usuarios['cuidadora-marcela']
    for (const k of CONSENTIMIENTOS) {
      await c.query(
        `INSERT INTO consentimiento (nino_id, actor, usuario_id, especialidad, alcance, vigente_hasta, otorgado_en, otorgado_por)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [ninos[k.nino], k.actor, k.usuario ? usuarios[k.usuario] : null, k.especialidad ?? null, k.alcance ?? ALCANCE[k.actor],
          k.hasta ?? null, k.otorgado, k.otorgado && k.nino === 'n1' ? representante : null],
      )
    }

    const terapeuta = await sembrarTerapeuta(c, usuarios, ninos)
    const familia = await sembrarFamilia(c, usuarios, ninos, terapeuta)
    await sembrarImpacto(c, fundacion, claveHash, usuarios)

    await c.query('COMMIT')
    return { usuarios, ninos, terapeuta, familia }
  } catch (e) {
    await c.query('ROLLBACK')
    throw e
  } finally {
    await c.end()
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  await import('dotenv/config')
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('Falta DATABASE_URL (ver .env.example)')
  await sembrar(url)
  console.log(`Datos ficticios cargados. Clave de todas las cuentas: ${CLAVE_DEMO}`)
  console.log(`2 pasos: secreto TOTP ${SECRETO_TOTP_DEMO} (app autenticadora) o código de respaldo ${CODIGO_RESPALDO_DEMO} (reutilizable sin límite en cuentas demo @neurored.test).`)
}
