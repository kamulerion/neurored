import { leerConfig } from '../src/config.ts'
import { correoSmtp } from '../src/modulos/correo/correo.ts'

/**
 * Comprueba la configuración SMTP del .env: se conecta al servidor (con el cifrado y la
 * autenticación configurados) y envía un correo de prueba al destino indicado.
 * Uso: npm run correo:prueba -- destino@correo.cl
 */
const destino = process.argv[2]
if (!destino || !/^[^@\s]+@[^@\s]+$/.test(destino)) {
  console.error('Uso: npm run correo:prueba -- destino@correo.cl')
  process.exit(2)
}
const config = leerConfig()
if (config.CORREO_MODO !== 'smtp' || !config.SMTP_HOST || !config.CORREO_REMITENTE) {
  console.error('Defina CORREO_MODO=smtp, SMTP_HOST y CORREO_REMITENTE en el .env (ver .env.example).')
  process.exit(2)
}
const correo = correoSmtp({
  host: config.SMTP_HOST,
  puerto: config.SMTP_PUERTO,
  usuario: config.SMTP_USUARIO,
  clave: config.SMTP_CLAVE,
  remitente: config.CORREO_REMITENTE,
})
try {
  await correo.verificar()
  console.log(`Conexión correcta con ${config.SMTP_HOST}:${config.SMTP_PUERTO}.`)
  await correo.enviar({
    para: destino,
    asunto: 'NeuroRed · Correo de prueba',
    texto: 'Este es un correo de prueba de NeuroRed. Si lo recibió, la configuración del correo funciona.',
  })
  console.log('Correo de prueba enviado.')
} catch (e) {
  // Solo el mensaje: nunca la configuración (lleva la clave del servidor).
  console.error(`No se pudo enviar: ${e instanceof Error ? e.message : String(e)}`)
  process.exitCode = 1
} finally {
  correo.cerrar()
}
