import { describe, expect, it } from 'vitest'
import {
  codigoTotpActual,
  esCuentaDemo,
  hashClave,
  normalizarCodigoRespaldo,
  nuevoSecretoTotp,
  verificarClave,
  verificarTotp,
} from '../../src/modulos/auth/credenciales.ts'
import { firmarAcceso, firmarPre2Pasos, verificarAcceso, verificarPre2Pasos } from '../../src/modulos/auth/tokens.ts'
import { ApiError } from '../../src/errores.ts'

const SECRETO = 'x'.repeat(40)

describe('contraseñas (Argon2id, NIST SP 800-63B)', () => {
  it('guarda un hash Argon2id con sal única y lo verifica', async () => {
    const a = await hashClave('una clave larga de prueba')
    const b = await hashClave('una clave larga de prueba')
    expect(a).toMatch(/^\$argon2id\$/)
    expect(a).not.toBe(b)
    expect(await verificarClave(a, 'una clave larga de prueba')).toBe(true)
    expect(await verificarClave(a, 'otra clave')).toBe(false)
  })

  it('exige al menos 12 caracteres', async () => {
    await expect(hashClave('corta')).rejects.toThrow()
  })

  it('un hash corrupto no lanza: simplemente no verifica', async () => {
    expect(await verificarClave('no-es-un-hash', 'x')).toBe(false)
  })
})

describe('verificación en 2 pasos (TOTP)', () => {
  it('acepta el código actual y el de 30 s antes, y rechaza uno viejo', () => {
    const s = nuevoSecretoTotp()
    const t = Date.UTC(2026, 11, 6, 12, 0, 0)
    expect(verificarTotp(s, codigoTotpActual(s, t), t)).toBe(true)
    expect(verificarTotp(s, codigoTotpActual(s, t - 30_000), t)).toBe(true)
    expect(verificarTotp(s, codigoTotpActual(s, t - 5 * 60_000), t)).toBe(false)
  })

  it('rechaza lo que no son 6 dígitos', () => {
    expect(verificarTotp(nuevoSecretoTotp(), '12345a')).toBe(false)
  })

  it('normaliza los códigos de respaldo', () => {
    expect(normalizarCodigoRespaldo(' nr-respaldo-01 ')).toBe('NR-RESPALDO-01')
  })

  it('identifica las cuentas demo por su dominio reservado', () => {
    expect(esCuentaDemo('paula@neurored.test')).toBe(true)
    expect(esCuentaDemo(' Paula@NeuroRed.Test ')).toBe(true)
    expect(esCuentaDemo('real@example.com')).toBe(false)
    expect(esCuentaDemo('alguien@otro.test')).toBe(false)
  })
})

describe('tokens', () => {
  it('el token de acceso lleva usuario y rol', async () => {
    const t = await firmarAcceso({ sub: 'u1', rol: 'terapeuta' }, SECRETO)
    expect(await verificarAcceso(t, SECRETO)).toEqual({ sub: 'u1', rol: 'terapeuta' })
  })

  it('un token firmado con otro secreto o alterado se rechaza', async () => {
    const t = await firmarAcceso({ sub: 'u1', rol: 'admin' }, SECRETO)
    await expect(verificarAcceso(t, 'y'.repeat(40))).rejects.toBeInstanceOf(ApiError)
    await expect(verificarAcceso(`${t.slice(0, -2)}xx`, SECRETO)).rejects.toBeInstanceOf(ApiError)
  })

  it('el token de "clave correcta, falta el código" no sirve como token de acceso, ni al revés', async () => {
    const pre = await firmarPre2Pasos('u1', SECRETO)
    const acceso = await firmarAcceso({ sub: 'u1', rol: 'salud' }, SECRETO)
    await expect(verificarAcceso(pre, SECRETO)).rejects.toMatchObject({ codigo: 'sesion_expirada' })
    await expect(verificarPre2Pasos(acceso, SECRETO)).rejects.toMatchObject({ codigo: 'sesion_expirada' })
    expect(await verificarPre2Pasos(pre, SECRETO)).toBe('u1')
  })
})
