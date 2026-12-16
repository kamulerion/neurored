import type { Pool } from '../../db.ts'
import type { Correo } from '../correo/correo.ts'

/** Disparador opcional que recibe el plan donde se creó una alerta. */
export type NotificarAlerta = (planId: string) => void

/**
 * Aviso genérico por correo cuando se crea una alerta para el equipo tratante.
 *
 * Privacidad: el mensaje no incluye título, nombre del niño ni detalle clínico; solo indica que hay
 * una alerta pendiente en la plataforma. Se envía a las terapeutas activas vinculadas al plan que no
 * hayan desactivado la preferencia `alertas` y que tengan un correo real (se omiten los `.test`).
 * Un fallo de correo nunca debe impedir que la alerta quede guardada: esta función no lanza.
 */
export async function notificarAlertaPorCorreo(
  pool: Pool,
  correo: Correo | undefined,
  urlApp: string,
  planId: string,
): Promise<void> {
  if (!correo) return
  try {
    const r = await pool.query<{ email: string; nombre_corto: string }>(
      `SELECT DISTINCT u.email, u.nombre_corto
         FROM plan_terapeutico p
         JOIN vinculo v ON v.nino_id = p.nino_id AND v.vigente
         JOIN usuario u ON u.id = v.usuario_id
         LEFT JOIN preferencia_notificacion pn ON pn.usuario_id = u.id
        WHERE p.id = $1
          AND u.rol = 'terapeuta'
          AND u.activo
          AND COALESCE((pn.datos->>'alertas')::boolean, true)
          AND u.email NOT LIKE '%.test'`,
      [planId],
    )
    if (!r.rows.length) return
    await Promise.all(
      r.rows.map((u) =>
        correo.enviar({
          para: u.email,
          asunto: 'NeuroRed · Nueva alerta pendiente',
          texto:
            `Hola, ${u.nombre_corto}:\n\n` +
            'Tienes una nueva alerta en NeuroRed que requiere tu revisión.\n\n' +
            `Ingresa a ${urlApp} para revisarla.\n\n` +
            'Por seguridad, este correo no incluye datos clínicos ni personales.',
        }),
      ),
    )
  } catch (e) {
    console.error('[correo] No se pudo enviar el aviso de alerta:', (e as Error).message)
  }
}
