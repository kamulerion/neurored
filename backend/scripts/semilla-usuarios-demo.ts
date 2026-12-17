import type pg from 'pg'
import { hashClave, normalizarCodigoRespaldo, sha256 } from '../src/modulos/auth/credenciales.ts'
import { hoyLocal } from '../src/modulos/auth/usuarios.ts'
import { cifradorDelEntorno } from './cifrar-existentes.ts'
import { sumarDias } from './semilla-terapeuta.ts'

/**
 * Usuarios adicionales para la demo: uno por perfil, con la misma contraseña y contenido
 * suficiente para recorrer todas las vistas. Son datos ficticios y se pueden aplicar sobre
 * una base ya sembrada sin borrar nada (el script es idempotente).
 */

export const CLAVE_USUARIOS_DEMO = 'contraseña123!'

type Rol = 'cuidador' | 'terapeuta' | 'docente' | 'salud' | 'admin'

export const USUARIOS_DEMO: {
  clave: string
  rol: Rol
  email: string
  nombre: string
  nombreCorto: string
  iniciales: string
  telefono?: string
  disciplina?: string
  cargo?: string
  institucion?: string
  dosPasos: boolean
  parentesco?: string
  representante?: boolean
  consentimiento?: { actor: 'terapeuta' | 'escuela' | 'salud'; alcance: string; hasta?: string }
}[] = [
  {
    clave: 'demo-admin',
    rol: 'admin',
    email: 'juanito.admin@neurored.test',
    nombre: 'Juanito Admin',
    nombreCorto: 'Juanito',
    iniciales: 'JA',
    cargo: 'Administración de la fundación',
    dosPasos: true,
  },
  {
    clave: 'demo-familia',
    rol: 'cuidador',
    email: 'maria.familia@neurored.test',
    nombre: 'María Familia',
    nombreCorto: 'María',
    iniciales: 'MF',
    telefono: '+56 9 0000 0001',
    dosPasos: false,
    parentesco: 'Madre y representante legal',
    representante: true,
  },
  {
    clave: 'demo-terapeuta',
    rol: 'terapeuta',
    email: 'julio.terapeuta@neurored.test',
    nombre: 'Julio Terapeuta',
    nombreCorto: 'Julio',
    iniciales: 'JT',
    disciplina: 'terapia_ocupacional',
    dosPasos: true,
    consentimiento: {
      actor: 'terapeuta',
      alcance: 'Ve el plan completo, los registros de la casa y los informes del equipo.',
    },
  },
  {
    clave: 'demo-docente',
    rol: 'docente',
    email: 'pedro.docente@neurored.test',
    nombre: 'Pedro Docente',
    nombreCorto: 'Prof. Pedro',
    iniciales: 'PD',
    cargo: 'Profesor PIE',
    institucion: 'Colegio Los Aromos',
    dosPasos: false,
    consentimiento: {
      actor: 'escuela',
      alcance: 'Ve solo las estrategias para el aula. Nunca ve diagnósticos ni medicación.',
      hasta: '2027-06-30',
    },
  },
  {
    clave: 'demo-salud',
    rol: 'salud',
    email: 'ana.salud@neurored.test',
    nombre: 'Ana Salud',
    nombreCorto: 'Dra. Ana',
    iniciales: 'AS',
    cargo: 'Neuróloga',
    institucion: 'Centro de Salud Las Acacias',
    dosPasos: true,
    consentimiento: {
      actor: 'salud',
      alcance: 'Ve la evolución integral y registra indicaciones.',
      hasta: '2027-06-30',
    },
  },
]

export async function sembrarUsuariosDemo(
  c: pg.Client,
  fundacionId: string,
  ninoId: string,
  planId: string,
  hoy = hoyLocal(),
): Promise<Record<string, string>> {
  const claveHash = await hashClave(CLAVE_USUARIOS_DEMO)
  const cifrador = cifradorDelEntorno()
  const ids: Record<string, string> = {}

  const representante = (
    await c.query<{ id: string }>(
      `SELECT v.usuario_id AS id FROM vinculo v JOIN usuario u ON u.id = v.usuario_id
       WHERE v.nino_id = $1 AND v.vigente AND v.es_representante AND u.rol = 'cuidador'
       ORDER BY v.usuario_id LIMIT 1`,
      [ninoId],
    )
  ).rows[0]?.id
  const terapeutaResponsable = (
    await c.query<{ id: string }>(
      `SELECT c.usuario_id AS id FROM consentimiento c JOIN usuario u ON u.id = c.usuario_id
       WHERE c.nino_id = $1 AND c.actor = 'terapeuta' AND c.usuario_id IS NOT NULL
         AND c.otorgado_en IS NOT NULL AND c.revocado_en IS NULL AND u.activo
       ORDER BY c.otorgado_en LIMIT 1`,
      [ninoId],
    )
  ).rows[0]?.id

  for (const u of USUARIOS_DEMO) {
    const r = await c.query<{ id: string }>(
      `INSERT INTO usuario (fundacion_id, rol, email, clave_hash, nombre, nombre_corto, iniciales, telefono,
         disciplina, cargo, institucion, requiere_2_pasos, totp_secreto, activo)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,true)
       ON CONFLICT (email) DO UPDATE SET
         fundacion_id = EXCLUDED.fundacion_id, rol = EXCLUDED.rol, clave_hash = EXCLUDED.clave_hash,
         nombre = EXCLUDED.nombre, nombre_corto = EXCLUDED.nombre_corto, iniciales = EXCLUDED.iniciales,
         telefono = EXCLUDED.telefono, disciplina = EXCLUDED.disciplina, cargo = EXCLUDED.cargo,
         institucion = EXCLUDED.institucion, requiere_2_pasos = EXCLUDED.requiere_2_pasos,
         totp_secreto = EXCLUDED.totp_secreto, activo = true
       RETURNING id`,
      [
        fundacionId, u.rol, u.email, claveHash, u.nombre, u.nombreCorto, u.iniciales, u.telefono ?? null,
        u.disciplina ?? null, u.cargo ?? null, u.institucion ?? null, u.dosPasos,
        u.dosPasos ? 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP' : null,
      ],
    )
    const id = r.rows[0]!.id
    ids[u.clave] = id

    await c.query('DELETE FROM codigo_respaldo WHERE usuario_id = $1', [id])
    if (u.dosPasos) {
      await c.query('INSERT INTO codigo_respaldo (usuario_id, codigo_hash) VALUES ($1, $2)', [
        id,
        sha256(normalizarCodigoRespaldo('NR-RESPALDO-01')),
      ])
    }

    if (u.rol !== 'admin') {
      await c.query(
        `INSERT INTO vinculo (usuario_id, nino_id, parentesco, es_representante, vigente)
         VALUES ($1,$2,$3,$4,true)
         ON CONFLICT (usuario_id, nino_id) DO UPDATE SET
           vigente = true, parentesco = EXCLUDED.parentesco, es_representante = EXCLUDED.es_representante`,
        [id, ninoId, u.parentesco ?? null, u.representante ?? false],
      )
    }

    if (u.consentimiento) {
      const otorgadoPor = representante ?? (u.clave === 'demo-familia' ? id : null)
      const existente = await c.query<{ id: string }>(
        `SELECT id FROM consentimiento
         WHERE nino_id = $1 AND actor = $2 AND usuario_id = $3 AND revocado_en IS NULL
         ORDER BY otorgado_en DESC NULLS LAST LIMIT 1`,
        [ninoId, u.consentimiento.actor, id],
      )
      if (existente.rows[0]) {
        await c.query(
          `UPDATE consentimiento SET alcance = $2, vigente_hasta = $3, otorgado_en = coalesce(otorgado_en, now()),
             otorgado_por = coalesce(otorgado_por, $4), revocado_en = NULL, revocado_por = NULL WHERE id = $1`,
          [existente.rows[0].id, u.consentimiento.alcance, u.consentimiento.hasta ?? null, otorgadoPor],
        )
      } else {
        await c.query(
          `INSERT INTO consentimiento (nino_id, actor, usuario_id, alcance, vigente_hasta, otorgado_en, otorgado_por)
           VALUES ($1,$2,$3,$4,$5,now(),$6)`,
          [ninoId, u.consentimiento.actor, id, u.consentimiento.alcance, u.consentimiento.hasta ?? null, otorgadoPor],
        )
      }
    }

    if (u.rol === 'cuidador') {
      await c.query('INSERT INTO perfil_lectura (usuario_id) VALUES ($1) ON CONFLICT (usuario_id) DO NOTHING', [id])
    }
  }

  const familiaId = ids['demo-familia']!
  const docenteId = ids['demo-docente']!
  const saludId = ids['demo-salud']!
  const aprobadorId = terapeutaResponsable ?? representante ?? familiaId

  // Docente: una orientación aprobada y una observación propia para que su panel tenga contenido.
  const orientacion = await c.query<{ id: string }>(
    `SELECT id FROM orientacion_aula WHERE plan_id = $1 AND docente_id = $2 AND titulo = $3 LIMIT 1`,
    [planId, docenteId, 'Pausa breve de movimiento'],
  )
  if (!orientacion.rows[0]) {
    await c.query(
      `INSERT INTO orientacion_aula (plan_id, docente_id, titulo, descripcion, que_observar, duracion_min,
         estado, creada_en, aprobada_por, aprobada_en, vista_por_docente)
       VALUES ($1,$2,$3,$4,$5,1,'aprobada', now() - interval '1 day', $6, now() - interval '1 day', false)`,
      [
        planId, docenteId, 'Pausa breve de movimiento',
        'Antes de las tareas de mesa en la mañana, ofrecer 1 minuto de movimiento: saltar, estirarse o llevar un recado.',
        'Cuánto tiempo se mantiene en la actividad después de la pausa.', aprobadorId,
      ],
    )
  }
  const observacion = await c.query<{ id: string }>(
    `SELECT id FROM registro WHERE plan_id = $1 AND tipo = 'observacion_escolar' AND autor_id = $2 LIMIT 1`,
    [planId, docenteId],
  )
  if (!observacion.rows[0]) {
    await c.query(
      `INSERT INTO registro (plan_id, tipo, autor_id, fecha, titulo, detalle, contenido, visible_familia, visto_por_terapeuta)
       VALUES ($1,'observacion_escolar',$2, now() - interval '1 day', $3, $4, $5::jsonb, false, false)`,
      [
        planId, docenteId, 'Participación con pausa de movimiento',
        'Hoy usó la pausa antes de matemáticas y participó 15 minutos en la actividad.',
        JSON.stringify({ participacion: 'media', apoyos: ['Pausa activa'] }),
      ],
    )
  }

  // Salud: una indicación propia (sin conflicto) para que "Mis indicaciones" y la evolución tengan datos.
  const indicacion = await c.query<{ id: string }>(
    `SELECT id FROM registro WHERE plan_id = $1 AND tipo = 'indicacion_salud' AND autor_id = $2 LIMIT 1`,
    [planId, saludId],
  )
  if (!indicacion.rows[0]) {
    const titulo = cifrador.cifrar('Recomendación de sueño', 'registro.titulo')
    const detalle = cifrador.cifrar('Mantener horario estable para dormir y evitar pantallas antes de acostarse.', 'registro.detalle')
    await c.query(
      `INSERT INTO registro (plan_id, tipo, autor_id, fecha, titulo, detalle, contenido, visible_familia, visto_por_terapeuta)
       VALUES ($1,'indicacion_salud',$2, now() - interval '2 hours', $3, $4, $5::jsonb, false, false)`,
      [
        planId, saludId, titulo, detalle,
        JSON.stringify({ tipoIndicacion: 'recomendacion', vigenteDesde: hoy, proximoControl: sumarDias(hoy, 30) }),
      ],
    )
  }

  return ids
}
