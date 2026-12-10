import nodemailer from 'nodemailer'

/**
 * Puerto de correo saliente. El enlace para crear o recuperar la contraseña solo existe en el correo
 * (en la base queda su hash), así que el adaptador es lo único que lo ve.
 *
 * - `consola` (desarrollo): escribe el correo en la salida estándar, para seguir el enlace a mano.
 * - `desactivado` (por omisión en producción si no se configura otro): no envía y avisa en el
 *   registro sin el contenido.
 * - `smtp`: envía por un servidor SMTP (el del proveedor que elija la fundación). Exige cifrado
 *   (STARTTLS o TLS directo en el puerto 465), salvo hacia un servidor en la propia máquina.
 */

export interface MensajeCorreo {
  para: string
  asunto: string
  texto: string
}

export interface Correo {
  enviar(m: MensajeCorreo): Promise<void>
}

export const correoConsola: Correo = {
  async enviar(m) {
    console.log(`\n[correo de desarrollo] Para: ${m.para}\nAsunto: ${m.asunto}\n\n${m.texto}\n`)
  },
}

export const correoDesactivado: Correo = {
  async enviar(m) {
    console.warn(`[correo] Envío desactivado (CORREO_MODO=desactivado): no se envió "${m.asunto}".`)
  },
}

/** Para pruebas: guarda lo enviado. */
export function correoEnMemoria(): Correo & { enviados: MensajeCorreo[] } {
  const enviados: MensajeCorreo[] = []
  return {
    enviados,
    async enviar(m) {
      enviados.push(m)
    },
  }
}

export interface OpcionesSmtp {
  host: string
  puerto: number
  usuario?: string
  clave?: string
  /** Remitente: "NeuroRed <no-responder@fundacion.cl>". */
  remitente: string
}

/** Un servidor en la propia máquina (un relé local o el de las pruebas) puede ir sin cifrado. */
export const esLocal = (host: string) => ['localhost', '127.0.0.1', '::1'].includes(host)

/** Opciones del transporte: cifrado obligatorio fuera de la propia máquina y esperas acotadas. */
export function opcionesTransporte(o: OpcionesSmtp) {
  return {
    host: o.host,
    port: o.puerto,
    secure: o.puerto === 465, // TLS directo; en otro puerto se exige STARTTLS
    requireTLS: !esLocal(o.host),
    ...(o.usuario ? { auth: { user: o.usuario, pass: o.clave ?? '' } } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  }
}

export function correoSmtp(o: OpcionesSmtp): Correo & { verificar(): Promise<void>; cerrar(): void } {
  const transporte = nodemailer.createTransport(opcionesTransporte(o))
  return {
    async enviar(m) {
      await transporte.sendMail({
        from: o.remitente,
        to: m.para,
        subject: m.asunto,
        text: m.texto,
        // Correo automático: que no responda un "fuera de la oficina".
        headers: { 'Auto-Submitted': 'auto-generated' },
      })
    },
    async verificar() {
      await transporte.verify()
    },
    cerrar() {
      transporte.close()
    },
  }
}
