import { comoUsuario, ConfirmarYLanzar, type Cliente, type Pool } from '../../db.ts'
import { ApiError } from '../../errores.ts'
import { exigirAccesoNino, registrarDenegacion, type Actor } from '../acceso/repositorio.ts'
import { puedeGestionarConsentimientos } from '../acceso/politica.ts'
import { auditar } from '../auditoria/auditoria.ts'
import type { NotificarAlerta } from '../alertas/notificar.ts'
import { fechaHoraLocal } from '../auth/usuarios.ts'

/**
 * HU09 · Consentimientos que administra el representante legal (B20–B23).
 * Mismas respuestas que `frontend/src/api/mock/familia.ts` (permisos, revocarPermiso, autorizarPermiso).
 * El permiso de la terapeuta tratante no se administra desde aquí.
 */

export interface NinoDto {
  id: string
  codigo: string
  inicial: string
  edad: number
  equipo: string[]
  curso?: string
}

export interface PermisoDto {
  id: string
  ambito: string
  persona: string
  alcance: string
  vigente: boolean
  vigenteHasta?: string
  otorgadoEn: string | null
  revocadoEn: string | null
}

const AMBITO = { terapeuta: 'Terapia', escuela: 'Escuela', salud: 'Salud' } as const

interface FilaPermiso {
  id: string
  actor: keyof typeof AMBITO
  alcance: string
  especialidad: string | null
  vigente_hasta: string | null
  otorgado_en: Date | null
  revocado_en: Date | null
  persona_nombre: string | null
  persona_cargo: string | null
}

function aPermiso(f: FilaPermiso): PermisoDto {
  const persona = f.persona_nombre
    ? [f.persona_nombre, f.persona_cargo].filter(Boolean).join(' · ')
    : `${f.especialidad ?? 'Profesional'} (sin asignar)`
  const p: PermisoDto = {
    id: f.id,
    ambito: AMBITO[f.actor],
    persona,
    alcance: f.alcance,
    vigente: !!f.otorgado_en && !f.revocado_en,
    otorgadoEn: f.otorgado_en ? fechaHoraLocal(f.otorgado_en) : null,
    revocadoEn: f.revocado_en ? fechaHoraLocal(f.revocado_en) : null,
  }
  if (f.vigente_hasta) p.vigenteHasta = f.vigente_hasta
  return p
}

const SELECT_PERMISO = `
  SELECT c.id, c.actor, c.alcance, c.especialidad, to_char(c.vigente_hasta, 'YYYY-MM-DD') AS vigente_hasta,
         c.otorgado_en, c.revocado_en, u.nombre_corto AS persona_nombre, u.cargo AS persona_cargo
  FROM consentimiento c
  LEFT JOIN usuario u ON u.id = c.usuario_id`

/** Niño o niña del que la persona cuidadora es representante (en el MVP, uno por cuenta). */
async function ninoRepresentado(c: Cliente, actor: Actor): Promise<{ nino: NinoDto; parentesco: string | null }> {
  if (actor.rol !== 'cuidador') {
    await registrarDenegacion(c, actor.id, 'familia.permisos', 'rol_sin_acceso', null)
    throw new ConfirmarYLanzar(new ApiError('sin_permiso'))
  }
  const r = await c.query<{ id: string; codigo: string; inicial: string; edad: number; equipo: string[]; curso: string | null; parentesco: string | null; es_representante: boolean }>(
    `SELECT n.id, n.codigo, n.inicial, n.edad, n.equipo::text[] AS equipo, n.curso, v.parentesco, v.es_representante
     FROM vinculo v JOIN nino n ON n.id = v.nino_id
     WHERE v.usuario_id = $1 AND v.vigente
     ORDER BY n.codigo LIMIT 1`,
    [actor.id],
  )
  const f = r.rows[0]
  if (!f || !puedeGestionarConsentimientos({ usuario: actor, vinculo: { vigente: true, esRepresentante: f.es_representante } })) {
    await registrarDenegacion(c, actor.id, 'familia.permisos', f ? 'no_representante' : 'sin_vinculo', f?.id ?? null)
    throw new ConfirmarYLanzar(new ApiError('sin_permiso'))
  }
  await exigirAccesoNino(c, actor, f.id, 'familia.permisos')
  const nino: NinoDto = { id: f.id, codigo: f.codigo, inicial: f.inicial, edad: f.edad, equipo: f.equipo }
  if (f.curso) nino.curso = f.curso
  return { nino, parentesco: f.parentesco }
}

export function crearServicioPermisos(pool: Pool, notificar?: NotificarAlerta) {
  async function cambiar(actor: Actor, id: string, revocar: boolean): Promise<PermisoDto> {
    return comoUsuario(pool, actor.id, async (c) => {
      const { nino } = await ninoRepresentado(c, actor)
      // La condición del UPDATE valida todo a la vez: si el consentimiento no existe, es de otro
      // niño o niña o es el de la terapeuta tratante, no cambia nada y se responde lo mismo.
      const r = await c.query<{ id: string }>(
        revocar
          ? `UPDATE consentimiento SET revocado_en = now(), revocado_por = $3
             WHERE id = $1 AND nino_id = $2 AND actor <> 'terapeuta' AND otorgado_en IS NOT NULL
             RETURNING id`
          : `UPDATE consentimiento SET otorgado_en = now(), otorgado_por = $3, revocado_en = NULL, revocado_por = NULL
             WHERE id = $1 AND nino_id = $2 AND actor <> 'terapeuta'
             RETURNING id`,
        [id, nino.id, actor.id],
      )
      if (r.rowCount !== 1) {
        await registrarDenegacion(c, actor.id, `consentimiento:${id}`, 'consentimiento_ajeno_o_invalido', nino.id)
        throw new ConfirmarYLanzar(new ApiError('sin_permiso'))
      }
      const nuevo = aPermiso((await c.query<FilaPermiso>(`${SELECT_PERMISO} WHERE c.id = $1`, [id])).rows[0]!)

      // La terapeuta tratante queda informada del cambio (B23).
      const yo = await c.query<{ nombre: string }>('SELECT nombre FROM usuario WHERE id = $1', [actor.id])
      const alerta = await c.query<{ plan_id: string }>(
        `INSERT INTO alerta (plan_id, origen, titulo, detalle)
         SELECT id, 'familia_permiso', $2, $3 FROM plan_terapeutico WHERE nino_id = $1
         RETURNING plan_id`,
        [
          nino.id,
          revocar ? 'La familia revocó un permiso' : 'La familia autorizó un permiso',
          `${yo.rows[0]?.nombre ?? 'La familia'} ${revocar ? 'revocó' : 'autorizó'} el acceso de ${nuevo.persona} a la información de ${nino.inicial}.`,
        ],
      )
      if (alerta.rows[0]) notificar?.(alerta.rows[0].plan_id)
      await auditar(c, {
        actorId: actor.id,
        accion: revocar ? 'consentimiento.revocar' : 'consentimiento.otorgar',
        ninoId: nino.id,
        recurso: `consentimiento:${id}`,
        detalle: { ambito: nuevo.ambito },
      })
      return nuevo
    })
  }

  return {
    async listar(actor: Actor): Promise<{ nino: NinoDto; permisos: PermisoDto[] }> {
      return comoUsuario(pool, actor.id, async (c) => {
        const { nino } = await ninoRepresentado(c, actor)
        const r = await c.query<FilaPermiso>(`${SELECT_PERMISO} WHERE c.nino_id = $1 AND c.actor <> 'terapeuta' ORDER BY c.actor, c.otorgado_en NULLS LAST`, [nino.id])
        return { nino, permisos: r.rows.map(aPermiso) }
      })
    },
    revocar: (actor: Actor, id: string) => cambiar(actor, id, true),
    autorizar: (actor: Actor, id: string) => cambiar(actor, id, false),
  }
}

export type ServicioPermisos = ReturnType<typeof crearServicioPermisos>
