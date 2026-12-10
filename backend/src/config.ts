import 'dotenv/config'
import { z } from 'zod'
import { claveValida, listaClaves } from './modulos/cifrado/cifrado.ts'

/** http solo hacia localhost o hacia un nombre de servicio interno (sin puntos: no sale a internet). */
export function urlAgentesPermitida(u: string): boolean {
  if (u.startsWith('https://')) return true
  const m = /^http:\/\/([^/:]+)(:\d+)?(\/|$)/.exec(u)
  return !!m && (m[1] === '127.0.0.1' || m[1] === 'localhost' || /^[a-z][a-z0-9-]*$/i.test(m[1]!))
}

/** Configuración desde el entorno, validada al iniciar: una variable mal puesta detiene el arranque. */
const esquema = z.object({
  DATABASE_URL: z.string().startsWith('postgres'),
  JWT_SECRETO: z.string().min(32, 'JWT_SECRETO debe tener al menos 32 caracteres'),
  FRONTEND_ORIGEN: z.string().url().default('http://localhost:5173'),
  PORT: z.coerce.number().int().positive().default(3001),
  // Interfaz en que escucha la API: 127.0.0.1 por omisión; 0.0.0.0 dentro de un contenedor.
  HOST: z.string().min(1).default('127.0.0.1'),
  PRODUCCION: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  // Proxies cuyo X-Forwarded-For se cree (IP o CIDR separados por comas): define la IP del cliente
  // para los límites de peticiones y la auditoría. Por omisión, solo el de la propia máquina.
  PROXY_CONFIABLE: z.string().min(1).default('loopback'),
  // Dirección pública del frontend, para los enlaces de los correos (por omisión, FRONTEND_ORIGEN).
  APP_URL: z.string().url().optional(),
  // Correo saliente: 'consola' lo escribe en la salida (desarrollo); 'desactivado' no envía; 'smtp' envía.
  CORREO_MODO: z.enum(['consola', 'desactivado', 'smtp']).optional(),
  // Servidor SMTP del proveedor de correo (con CORREO_MODO=smtp). La clave, solo en el entorno.
  SMTP_HOST: z.string().min(1).optional(),
  SMTP_PUERTO: z.coerce.number().int().positive().default(587),
  SMTP_USUARIO: z.string().min(1).optional(),
  SMTP_CLAVE: z.string().min(1).optional(),
  // Remitente: "NeuroRed <no-responder@fundacion.cl>".
  CORREO_REMITENTE: z.string().min(3).optional(),
  // Servicio de agentes en Python. Sin URL se usan los agentes simulados del propio backend.
  AGENTES_URL: z
    .string()
    .url()
    // Red privada: http solo hacia la propia máquina o un servicio de la red interna de contenedores
    // (un nombre sin dominio, como `agentes` en compose.yaml); en otro caso, https.
    .refine(urlAgentesPermitida, 'AGENTES_URL debe ser https:// (http solo hacia localhost o un servicio interno sin dominio)')
    .optional(),
  AGENTES_CLAVE: z.string().min(32, 'AGENTES_CLAVE debe tener al menos 32 caracteres').optional(),
  // Clave del cifrado por campo de los datos de salud (32 bytes en base64). Obligatoria en producción;
  // en desarrollo se usa la clave fija de `cifrado.ts`, solo para datos ficticios.
  CLAVE_CIFRADO: z.string().refine(claveValida, 'CLAVE_CIFRADO debe ser de 32 bytes en base64 (openssl rand -base64 32)').optional(),
  /** Claves anteriores, separadas por comas: solo para leer lo cifrado antes de rotar. */
  CLAVES_CIFRADO_ANTERIORES: z
    .string()
    .refine((v) => listaClaves(v).every(claveValida), 'CLAVES_CIFRADO_ANTERIORES: cada clave debe ser de 32 bytes en base64')
    .optional(),
})
  .refine((c) => !c.AGENTES_URL || c.AGENTES_CLAVE, { message: 'AGENTES_URL exige AGENTES_CLAVE', path: ['AGENTES_CLAVE'] })
  .refine((c) => c.CORREO_MODO !== 'smtp' || (c.SMTP_HOST && c.CORREO_REMITENTE), {
    message: 'CORREO_MODO=smtp exige SMTP_HOST y CORREO_REMITENTE',
    path: ['SMTP_HOST'],
  })
  .refine((c) => !c.SMTP_USUARIO || c.SMTP_CLAVE, { message: 'SMTP_USUARIO exige SMTP_CLAVE', path: ['SMTP_CLAVE'] })
  .refine((c) => !c.PRODUCCION || c.CLAVE_CIFRADO, { message: 'en producción CLAVE_CIFRADO es obligatoria', path: ['CLAVE_CIFRADO'] })
  .refine((c) => !listaClaves(c.CLAVES_CIFRADO_ANTERIORES).length || c.CLAVE_CIFRADO, {
    message: 'CLAVES_CIFRADO_ANTERIORES exige CLAVE_CIFRADO (la clave nueva)',
    path: ['CLAVE_CIFRADO'],
  })

export type Config = z.infer<typeof esquema>

export function leerConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const r = esquema.safeParse(env)
  if (!r.success) {
    const campos = r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
    throw new Error(`Configuración inválida: ${campos}`)
  }
  return r.data
}
