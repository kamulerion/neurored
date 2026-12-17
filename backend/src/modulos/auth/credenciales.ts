import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import argon2 from 'argon2'
import * as OTPAuth from 'otpauth'

/** Contraseñas (NIST SP 800-63B): mínimo 12, sin reglas de composición forzadas, Argon2id con sal única. */
export const CLAVE_MIN = 12
export const CLAVE_MAX = 128

const OPCIONES_ARGON2 = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const

export async function hashClave(clave: string): Promise<string> {
  if (clave.length < CLAVE_MIN || clave.length > CLAVE_MAX) throw new Error(`La clave debe tener entre ${CLAVE_MIN} y ${CLAVE_MAX} caracteres`)
  return argon2.hash(clave, OPCIONES_ARGON2)
}

export async function verificarClave(hash: string, clave: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, clave)
  } catch {
    return false
  }
}

/**
 * Hash de relleno para comparar cuando el correo no existe: así una cuenta inexistente
 * tarda lo mismo que una clave incorrecta y no se revela qué correos están registrados.
 */
let hashRelleno: Promise<string> | null = null
export function hashDeRelleno(): Promise<string> {
  hashRelleno ??= argon2.hash(randomBytes(16).toString('hex'), OPCIONES_ARGON2)
  return hashRelleno
}

// ---------- Verificación en 2 pasos (TOTP, app autenticadora) ----------

export function nuevoSecretoTotp(): string {
  return new OTPAuth.Secret({ size: 20 }).base32
}

/** Código de 6 dígitos; acepta un intervalo de 30 s antes o después por desfase de reloj. */
export function verificarTotp(secretoBase32: string, codigo: string, ahora = Date.now()): boolean {
  if (!/^\d{6}$/.test(codigo)) return false
  const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secretoBase32), digits: 6, period: 30, algorithm: 'SHA1' })
  return totp.validate({ token: codigo, timestamp: ahora, window: 1 }) !== null
}

export function codigoTotpActual(secretoBase32: string, ahora = Date.now()): string {
  const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secretoBase32), digits: 6, period: 30, algorithm: 'SHA1' })
  return totp.generate({ timestamp: ahora })
}

// ---------- Tokens opacos (renovación, códigos de respaldo) ----------

export function tokenAleatorio(): string {
  return randomBytes(32).toString('base64url')
}

export function sha256(valor: string): string {
  return createHash('sha256').update(valor).digest('hex')
}

export function igualesSeguro(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** Los códigos de respaldo se comparan sin distinguir mayúsculas ni espacios. */
export function normalizarCodigoRespaldo(codigo: string): string {
  return codigo.trim().toUpperCase().replace(/\s+/g, '')
}

/**
 * Cuentas de la semilla de demostración: usan el dominio reservado `.test`.
 * En ellas el código de respaldo se puede reutilizar; en cuentas reales sirve una sola vez.
 */
export function esCuentaDemo(email: string): boolean {
  return email.trim().toLowerCase().endsWith('@neurored.test')
}
