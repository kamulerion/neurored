import { registroTareaSchema } from '@/features/familia/esquemas'
import { hoyISO } from '@/lib/fechas'
import * as familia from './familia'
import { leer, reiniciarDatos } from './store'

function entrarComo(usuarioId: string) {
  sessionStorage.setItem('neurored:sesion', JSON.stringify({ usuarioId, verificado: true }))
}

describe('servicios de la familia (datos ficticios)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    reiniciarDatos()
    entrarComo('u-cuidadora-marcela')
  })
  afterEach(() => vi.useRealTimers())

  async function esperar<T>(p: Promise<T>): Promise<T> {
    p.catch(() => {})
    await vi.runAllTimersAsync()
    return p
  }

  it('el inicio trae la tarea de hoy, el informe aprobado y sus términos', async () => {
    const r = await esperar(familia.inicio())
    expect(r.tareaHoy?.id).toBe('t-pausa')
    expect(r.informe?.estado).toBe('aprobada')
    expect(r.terminosInforme.map((t) => t.termino)).toContain('Regulación')
    expect(r.vacio).toBe(false)
  })

  it('la encuesta breve se pide hasta responderla y no acepta una segunda en el mes', async () => {
    expect((await esperar(familia.inicio())).encuestaPendiente).toBe(true)
    await expect(esperar(familia.responderEncuesta({ comprension: 0, carga: 3 }))).rejects.toMatchObject({ detalle: { codigo: 'datos_invalidos' } })
    await esperar(familia.responderEncuesta({ comprension: 4, carga: 2 }))
    expect((await esperar(familia.inicio())).encuestaPendiente).toBe(false)
    await expect(esperar(familia.responderEncuesta({ comprension: 1, carga: 5 }))).rejects.toMatchObject({ detalle: { codigo: 'ya_decidida' } })
    expect(leer().encuestas).toMatchObject([{ autorId: 'u-cuidadora-marcela', comprension: 4, carga: 2 }])
  })

  it('registrar la tarea de hoy la saca de "Hoy" y suma la semana', async () => {
    const antes = await esperar(familia.tareas())
    expect(antes.hoy.map((t) => t.id)).toEqual(['t-pausa'])
    expect(antes.usadasSemana).toBe(2)

    const g = await esperar(familia.registrarTarea('t-pausa', { resultado: 'funciono', observacion: ' Saltó como canguro ' }))
    expect(g.registro.observacion).toBe('Saltó como canguro')
    expect(g.diasRegistrados).toBe(2)
    expect(g.diasPorSemana).toBe(3)

    const despues = await esperar(familia.tareas())
    expect(despues.hoy).toHaveLength(0)
    expect(despues.usadasSemana).toBe(3)
    expect(leer().registros.find((r) => r.id === g.registro.id)?.vistoPorTerapeuta).toBe(false)
  })

  it('cambiar la respuesta del mismo día reemplaza el registro, no lo duplica', async () => {
    await esperar(familia.registrarTarea('t-pausa', { resultado: 'no_pude' }))
    await esperar(familia.registrarTarea('t-pausa', { resultado: 'funciono' }))
    const deHoy = leer().registros.filter((r) => r.tareaId === 't-pausa' && r.fecha === hoyISO())
    expect(deHoy).toHaveLength(1)
    expect(deHoy[0].resultado).toBe('funciono')
  })

  it('sin conexión, registrar falla con "sin_conexion" (B09)', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await expect(esperar(familia.registrarTarea('t-pausa', { resultado: 'funciono' }))).rejects.toMatchObject({
      codigo: 'sin_conexion',
    })
    online.mockRestore()
  })

  it('otro perfil no puede leer las tareas de la familia (deny by default)', async () => {
    entrarComo('u-docente-rodrigo')
    await expect(esperar(familia.tareas())).rejects.toMatchObject({ codigo: 'sin_permiso' })
  })

  it('una tarea que no existe responde igual que una ajena: sin permiso', async () => {
    await expect(esperar(familia.tarea('t-de-otra-familia'))).rejects.toMatchObject({ codigo: 'sin_permiso' })
  })

  it('revocar un permiso lo deja sin efecto y avisa a la terapeuta', async () => {
    const p = await esperar(familia.revocarPermiso('c2'))
    expect(p.vigente).toBe(false)
    expect(p.revocadoEn).not.toBeNull()
    expect(leer().alertas.some((a) => a.titulo === 'La familia revocó un permiso')).toBe(true)

    const de_nuevo = await esperar(familia.autorizarPermiso('c2'))
    expect(de_nuevo.vigente).toBe(true)
  })

  it('el permiso de la terapeuta tratante no se revoca desde la cuenta de la familia', async () => {
    await expect(esperar(familia.revocarPermiso('c1'))).rejects.toMatchObject({ codigo: 'sin_permiso' })
  })

  it('pedir ayuda urgente crea una sola alerta aunque se abra dos veces', async () => {
    await esperar(familia.pedirAyudaUrgente())
    await esperar(familia.pedirAyudaUrgente())
    expect(leer().alertas.filter((a) => a.origen === 'familia_urgencia' && a.urgente)).toHaveLength(1)
  })
})

describe('esquema del registro de tarea', () => {
  it('acepta un resultado sin comentario y quita los espacios', () => {
    expect(registroTareaSchema.parse({ resultado: 'no_pude', observacion: '   ' })).toEqual({ resultado: 'no_pude' })
  })

  it('rechaza un resultado desconocido y un comentario de más de 280 caracteres', () => {
    expect(registroTareaSchema.safeParse({ resultado: 'quizas' }).success).toBe(false)
    expect(registroTareaSchema.safeParse({ resultado: 'funciono', observacion: 'a'.repeat(281) }).success).toBe(false)
  })
})

describe('Agente Acompañante de la demo (HU05)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    reiniciarDatos()
    entrarComo('u-cuidadora-marcela')
  })
  afterEach(() => vi.useRealTimers())

  async function esperar<T>(p: Promise<T>): Promise<T> {
    p.catch(() => {})
    await vi.runAllTimersAsync()
    return p
  }

  it('responde con la tarea, deriva lo clínico y lo urgente tiene respuesta fija', async () => {
    const r = await esperar(familia.preguntarAcompanante('t-pausa', '¿Qué hago si no quiere hacerla?'))
    expect(r.derivar).toBe('no')
    expect(r.respuesta).toContain('primer paso')
    expect((await esperar(familia.preguntarAcompanante('t-pausa', '¿Le doy el remedio antes?'))).derivar).toBe('terapeuta')
    const u = await esperar(familia.preguntarAcompanante('t-pausa', 'Se golpea cuando lo intento'))
    expect(u.derivar).toBe('urgente')
    expect(u.respuesta).toContain('131')
  })

  it('valida la pregunta y la tarea', async () => {
    await expect(esperar(familia.preguntarAcompanante('t-pausa', 'ab'))).rejects.toThrow()
    await expect(esperar(familia.preguntarAcompanante('t-pausa', 'x'.repeat(301)))).rejects.toThrow()
    await expect(esperar(familia.preguntarAcompanante('no-existe', '¿Cómo la hago?'))).rejects.toMatchObject({ message: 'sin_permiso' })
  })
})
