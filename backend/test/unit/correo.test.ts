import { createServer, type Server } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { leerConfig } from '../../src/config.ts'
import { correoSmtp, esLocal, opcionesTransporte } from '../../src/modulos/correo/correo.ts'

/** Servidor SMTP mínimo en 127.0.0.1: acepta todo y guarda cada mensaje recibido (sin STARTTLS). */
function servidorPrueba() {
  const recibidos: { de: string; para: string[]; datos: string }[] = []
  let rechazar = false
  const server: Server = createServer((sock) => {
    let de = ''
    let para: string[] = []
    let enDatos = false
    let datos = ''
    let pendiente = ''
    sock.write('220 prueba ESMTP\r\n')
    sock.on('data', (chunk) => {
      pendiente += chunk.toString('utf8')
      let i: number
      while ((i = pendiente.indexOf('\r\n')) >= 0) {
        const linea = pendiente.slice(0, i)
        pendiente = pendiente.slice(i + 2)
        if (enDatos) {
          if (linea === '.') {
            enDatos = false
            recibidos.push({ de, para, datos })
            sock.write('250 OK en cola\r\n')
          } else datos += `${linea.startsWith('..') ? linea.slice(1) : linea}\n`
          continue
        }
        const cmd = linea.slice(0, 4).toUpperCase()
        if (cmd === 'EHLO') sock.write('250-prueba\r\n250 8BITMIME\r\n')
        else if (cmd === 'HELO') sock.write('250 prueba\r\n')
        else if (cmd === 'MAIL') {
          de = linea
          para = []
          sock.write('250 OK\r\n')
        } else if (cmd === 'RCPT') {
          if (rechazar) sock.write('550 Buzón inexistente\r\n')
          else {
            para.push(linea)
            sock.write('250 OK\r\n')
          }
        } else if (cmd === 'DATA') {
          enDatos = true
          datos = ''
          sock.write('354 Adelante\r\n')
        } else if (cmd === 'QUIT') sock.end('221 Adiós\r\n')
        else if (cmd === 'RSET' || cmd === 'NOOP') sock.write('250 OK\r\n')
        else sock.write('502 No implementado\r\n')
      }
    })
  })
  return { server, recibidos, rechazarDestinatarios: (v: boolean) => (rechazar = v) }
}

const prueba = servidorPrueba()
let puerto = 0

beforeAll(async () => {
  await new Promise<void>((ok) => prueba.server.listen(0, '127.0.0.1', ok))
  puerto = (prueba.server.address() as { port: number }).port
})
afterAll(() => new Promise<void>((ok) => prueba.server.close(() => ok())))

describe('correo por SMTP', () => {
  it('envía el texto al destinatario, con el remitente configurado y marcado como automático', async () => {
    const correo = correoSmtp({ host: '127.0.0.1', puerto, remitente: 'NeuroRed <no-responder@fundacion.test>' })
    await correo.enviar({
      para: 'marcela@neurored.test',
      asunto: 'NeuroRed · Crear una contraseña nueva',
      texto: 'Hola, Marcela:\n\nUse este enlace: http://localhost:5173/restablecer#abc',
    })
    correo.cerrar()
    const m = prueba.recibidos.at(-1)!
    expect(m.de).toContain('no-responder@fundacion.test')
    expect(m.para.join()).toContain('marcela@neurored.test')
    expect(m.datos).toMatch(/^Auto-Submitted: auto-generated$/m)
    expect(m.datos).toMatch(/^From: NeuroRed <no-responder@fundacion\.test>$/m)
    // El asunto con tildes va codificado (RFC 2047) y el cuerpo conserva el enlace completo.
    expect(m.datos).toMatch(/^Subject: =\?UTF-8\?/m)
    expect(m.datos.replace(/=\n/g, '')).toContain('restablecer#abc')
  })

  it('si el servidor rechaza el destinatario, el envío falla (y la cuenta lo registra sin el enlace)', async () => {
    prueba.rechazarDestinatarios(true)
    const correo = correoSmtp({ host: '127.0.0.1', puerto, remitente: 'no-responder@fundacion.test' })
    try {
      await expect(correo.enviar({ para: 'nadie@neurored.test', asunto: 'x', texto: 'secreto#token' })).rejects.toThrow()
    } finally {
      prueba.rechazarDestinatarios(false)
      correo.cerrar()
    }
  })

  it('sin servidor, falla en un tiempo acotado en vez de colgar la petición', async () => {
    const correo = correoSmtp({ host: '127.0.0.1', puerto: 1, remitente: 'no-responder@fundacion.test' })
    await expect(correo.verificar()).rejects.toThrow()
    correo.cerrar()
  })
})

describe('cifrado del canal', () => {
  it('exige STARTTLS hacia un proveedor externo y TLS directo en el puerto 465', () => {
    const base = { remitente: 'x@y.cl', usuario: 'u', clave: 'c' }
    expect(opcionesTransporte({ ...base, host: 'smtp.proveedor.cl', puerto: 587 })).toMatchObject({ secure: false, requireTLS: true, auth: { user: 'u', pass: 'c' } })
    expect(opcionesTransporte({ ...base, host: 'smtp.proveedor.cl', puerto: 465 })).toMatchObject({ secure: true, requireTLS: true })
    expect(opcionesTransporte({ host: 'localhost', puerto: 25, remitente: 'x@y.cl' })).toMatchObject({ requireTLS: false })
    expect(opcionesTransporte({ host: 'localhost', puerto: 25, remitente: 'x@y.cl' })).not.toHaveProperty('auth')
    expect(['localhost', '127.0.0.1', '::1'].every(esLocal)).toBe(true)
    expect(esLocal('127.0.0.1.nip.io')).toBe(false)
  })
})

describe('configuración', () => {
  const base = { DATABASE_URL: 'postgres://x', JWT_SECRETO: 'x'.repeat(32) }
  it('CORREO_MODO=smtp exige servidor y remitente; un usuario exige su clave', () => {
    expect(() => leerConfig({ ...base, CORREO_MODO: 'smtp' })).toThrow(/SMTP_HOST/)
    expect(() => leerConfig({ ...base, CORREO_MODO: 'smtp', SMTP_HOST: 'smtp.proveedor.cl' })).toThrow(/CORREO_REMITENTE/)
    expect(() =>
      leerConfig({ ...base, CORREO_MODO: 'smtp', SMTP_HOST: 'smtp.proveedor.cl', CORREO_REMITENTE: 'a@b.cl', SMTP_USUARIO: 'u' }),
    ).toThrow(/SMTP_CLAVE/)
    const c = leerConfig({ ...base, CORREO_MODO: 'smtp', SMTP_HOST: 'smtp.proveedor.cl', CORREO_REMITENTE: 'a@b.cl' })
    expect(c.SMTP_PUERTO).toBe(587)
  })
})
