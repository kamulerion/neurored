import { describe, expect, it } from 'vitest'
import { leerConfig, urlAgentesPermitida } from '../../src/config.ts'

const base = { DATABASE_URL: 'postgres://x@localhost/x', JWT_SECRETO: 's'.repeat(32) }

describe('configuración', () => {
  it('AGENTES_URL: https siempre; http solo hacia localhost o un servicio interno sin dominio', () => {
    expect(urlAgentesPermitida('https://agentes.fundacion.cl')).toBe(true)
    expect(urlAgentesPermitida('http://127.0.0.1:8001')).toBe(true)
    expect(urlAgentesPermitida('http://localhost:8001/')).toBe(true)
    expect(urlAgentesPermitida('http://agentes:8000')).toBe(true)
    expect(urlAgentesPermitida('http://agentes.fundacion.cl')).toBe(false)
    expect(urlAgentesPermitida('http://10.0.0.5:8000')).toBe(false)
    expect(urlAgentesPermitida('http://user@agentes:8000')).toBe(false)
    expect(urlAgentesPermitida('ftp://agentes')).toBe(false)
  })

  it('la API escucha en 127.0.0.1 salvo que HOST diga otra cosa', () => {
    expect(leerConfig(base).HOST).toBe('127.0.0.1')
    expect(leerConfig({ ...base, HOST: '0.0.0.0' }).HOST).toBe('0.0.0.0')
  })
})
