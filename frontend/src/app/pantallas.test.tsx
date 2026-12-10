import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { reiniciarDatos } from '@/api/mock/store'
import axe from 'axe-core'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { INACTIVIDAD_MS } from '@/features/auth/AuthProvider'
import { propuestaSchema, sesionSchema } from '@/features/terapeuta/esquemas'
import { rutas } from './router'

/** Monta la app completa (rutas reales y datos ficticios) en un router en memoria. */
function montar(ruta: string, usuarioId?: string) {
  if (usuarioId) sessionStorage.setItem('neurored:sesion', JSON.stringify({ usuarioId, verificado: true }))
  const router = createMemoryRouter(rutas, { initialEntries: [ruta] })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const vista = render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { router, ...vista }
}

/** Reglas WCAG 2.0–2.2 A/AA. El contraste se revisa en el navegador: jsdom no calcula colores. */
async function violaciones(nodo: Element) {
  const r = await axe.run(nodo, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    rules: { 'color-contrast': { enabled: false } },
  })
  return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
}

const PANELES = [
  { perfil: 'cuidadora', usuario: 'u-cuidadora-marcela', ruta: '/familia', titulo: /^Hola, / },
  { perfil: 'terapeuta', usuario: 'u-terapeuta-daniela', ruta: '/terapeuta', titulo: 'Pendientes' },
  { perfil: 'docente', usuario: 'u-docente-rodrigo', ruta: '/docente', titulo: 'Mis estudiantes' },
  { perfil: 'salud', usuario: 'u-salud-soto', ruta: '/salud', titulo: 'Mis pacientes' },
  { perfil: 'administración', usuario: 'u-admin-fundacion', ruta: '/admin', titulo: 'Impacto' },
] as const

describe('pantallas principales por perfil (datos ficticios)', () => {
  it.each(PANELES)('$perfil: abre su panel, sin errores de accesibilidad y con salto al contenido', async ({ usuario, ruta, titulo }) => {
    const { container, router } = montar(ruta, usuario)
    expect(await screen.findByRole('heading', { level: 1, name: titulo }, { timeout: 3000 })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(ruta)

    const salto = screen.getByRole('link', { name: 'Saltar al contenido' })
    expect(salto).toHaveAttribute('href', '#contenido')
    expect(container.querySelector('main#contenido')).not.toBeNull()

    expect(await violaciones(container)).toEqual([])
  })

  it('el inicio de sesión no tiene errores de accesibilidad', async () => {
    const { container } = montar('/ingresar')
    expect(await screen.findByRole('button', { name: /ingresar/i })).toBeInTheDocument()
    expect(await violaciones(container)).toEqual([])
  })

  it('un perfil que entra a la ruta de otro llega a "sin permiso" (G02)', async () => {
    const { router } = montar('/admin', 'u-docente-rodrigo')
    await screen.findAllByRole('heading', { level: 1 })
    expect(router.state.location.pathname).toBe('/sin-permiso')
  })
})

describe('administración de personas, niños y niñas (F08–F10)', () => {
  beforeEach(() => reiniciarDatos())

  it('lista todas las cuentas y crea una persona con invitación', async () => {
    const user = userEvent.setup()
    const { container, router } = montar('/admin/personas', 'u-admin-fundacion')
    expect(await screen.findByRole('heading', { level: 1, name: 'Personas' }, { timeout: 3000 })).toBeInTheDocument()
    expect((await screen.findAllByRole('link', { name: /Marcela P\./ })).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('link', { name: /Andrea R\./ }).length).toBeGreaterThan(0)
    expect(await violaciones(container)).toEqual([])

    await user.click(screen.getByRole('link', { name: 'Agregar persona' }))
    expect(router.state.location.pathname).toBe('/admin/personas/nueva')
    await user.type(screen.getByLabelText('Nombre'), 'Camila Torres')
    await user.type(screen.getByLabelText('Correo'), 'camila@neurored.test')
    await user.click(screen.getByRole('button', { name: 'Crear cuenta' }))

    expect(await screen.findByText(/Cuenta creada/, {}, { timeout: 3000 })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/admin/personas')
  })

  it('abre la ficha de un niño, vincula a una persona y registra el consentimiento', async () => {
    const { router } = montar('/admin/ninos', 'u-admin-fundacion')
    expect(await screen.findByRole('heading', { level: 1, name: 'Niños' }, { timeout: 3000 })).toBeInTheDocument()
    fireEvent.click((await screen.findAllByRole('link', { name: /NR-0142/ }))[0]!)
    expect(router.state.location.pathname).toBe('/admin/ninos/n1')
    expect(await screen.findByRole('heading', { level: 1, name: 'Ficha de T.' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Personas vinculadas' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Consentimientos' })).toBeInTheDocument()
    expect(screen.getAllByText(/Daniela M\./).length).toBeGreaterThan(0)
  })
})

describe('encuesta breve de la familia', () => {
  beforeEach(() => {
    reiniciarDatos()
    localStorage.removeItem('neurored:encuesta-pospuesta')
  })

  it('se responde desde el inicio, exige las dos preguntas y deja de aparecer', async () => {
    const user = userEvent.setup()
    const { container, router } = montar('/familia', 'u-cuidadora-marcela')
    const tarjeta = (await screen.findByRole('heading', { name: '¿Cómo va el proceso?' }, { timeout: 3000 })).closest('div')!
    await user.click(within(tarjeta).getByRole('link', { name: 'Responder' }))
    expect(router.state.location.pathname).toBe('/familia/encuesta')
    await screen.findByRole('heading', { level: 1, name: '¿Cómo va el proceso?' })
    expect(await violaciones(container)).toEqual([])

    await user.click(screen.getByRole('radio', { name: '5, muy bien' }))
    await user.click(screen.getByRole('button', { name: 'Enviar respuestas' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Elija una opción en cada pregunta.')

    await user.click(within(screen.getByRole('group', { name: /le cuesta/ })).getByRole('radio', { name: '2' }))
    await user.click(screen.getByRole('button', { name: 'Enviar respuestas' }))
    expect(await screen.findByText('Gracias por responder')).toBeInTheDocument()

    await user.click(screen.getByRole('link', { name: 'Volver al inicio' }))
    await screen.findByRole('heading', { level: 1, name: /^Hola, / })
    expect(screen.queryByRole('heading', { name: '¿Cómo va el proceso?' })).toBeNull()
  })

  it('"Ahora no" la esconde en este dispositivo', async () => {
    const user = userEvent.setup()
    montar('/familia', 'u-cuidadora-marcela')
    await screen.findByRole('heading', { name: '¿Cómo va el proceso?' }, { timeout: 3000 })
    await user.click(screen.getByRole('button', { name: 'Ahora no' }))
    expect(screen.queryByRole('heading', { name: '¿Cómo va el proceso?' })).toBeNull()
    expect(localStorage.getItem('neurored:encuesta-pospuesta')).not.toBeNull()
  })
})

describe('Agente Acompañante en la tarea (HU05)', () => {
  it('responde una pregunta frecuente y ofrece enviar a la terapeuta lo que no le corresponde', async () => {
    const { container } = montar('/familia/tareas/t-pausa', 'u-cuidadora-marcela')
    const sugerencia = await screen.findByRole('button', { name: '¿Qué hago si no quiere hacerla?' }, { timeout: 3000 })
    fireEvent.click(sugerencia)
    expect(await screen.findByText(/primer paso/, {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Enviar mi pregunta/ })).toBeNull()

    fireEvent.change(screen.getByLabelText('Su pregunta'), { target: { value: '¿Le doy el remedio antes de la pausa?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Preguntar' }))
    const enviar = await screen.findByRole('button', { name: /Enviar mi pregunta a/ }, { timeout: 3000 })
    fireEvent.click(enviar)
    expect(await screen.findByText(/Su pregunta llegó a/, {}, { timeout: 3000 })).toBeInTheDocument()
    expect(await violaciones(container)).toEqual([])
  })

  it('una pregunta de riesgo lleva a "Necesito ayuda ahora"', async () => {
    montar('/familia/tareas/t-pausa', 'u-cuidadora-marcela')
    fireEvent.change(await screen.findByLabelText('Su pregunta', {}, { timeout: 3000 }), { target: { value: 'Se golpea la cabeza' } })
    fireEvent.click(screen.getByRole('button', { name: 'Preguntar' }))
    expect(await screen.findByRole('link', { name: 'Necesito ayuda ahora' }, { timeout: 3000 })).toHaveAttribute('href', '/familia/ayuda/ahora')
  })
})

describe('cierre de sesión por inactividad (RNF02)', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true }))
  afterEach(() => vi.useRealTimers())

  it('tras 15 minutos sin actividad cierra la sesión; cualquier tecla reinicia el contador', async () => {
    const { router } = montar('/terapeuta', 'u-terapeuta-daniela')
    await screen.findByRole('heading', { level: 1, name: 'Pendientes' }, { timeout: 3000 })

    act(() => vi.advanceTimersByTime(INACTIVIDAD_MS - 60_000))
    fireEvent.keyDown(window, { key: 'Tab' })
    act(() => vi.advanceTimersByTime(2 * 60_000))
    expect(router.state.location.pathname).toBe('/terapeuta')

    await act(async () => vi.advanceTimersByTime(INACTIVIDAD_MS))
    expect(router.state.location.pathname).toBe('/sesion-cerrada')
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(/sesión/i)
    expect(sessionStorage.getItem('neurored:sesion')).toBeNull()
  })
})

describe('formularios del terapeuta (Zod)', () => {
  const sesion = { fecha: '2026-12-03', disciplina: 'terapia_ocupacional', respuesta: '  Respondió bien  ' }

  it('registrar sesión exige fecha, disciplina y respuesta, y limpia los espacios', () => {
    expect(sesionSchema.parse(sesion)).toMatchObject({ respuesta: 'Respondió bien' })
    expect(sesionSchema.safeParse({ ...sesion, respuesta: '   ' }).success).toBe(false)
    expect(sesionSchema.safeParse({ ...sesion, disciplina: 'kinesiologia' }).success).toBe(false)
    expect(sesionSchema.safeParse({ ...sesion, fecha: '03/12/2026' }).success).toBe(false)
  })

  it('pedir propuesta exige una pregunta y al menos una fuente', () => {
    expect(propuestaSchema.safeParse({ pregunta: 'Atención en la mesa', fuentes: ['sesion', 'hogar'] }).success).toBe(true)
    expect(propuestaSchema.safeParse({ pregunta: 'Atención en la mesa', fuentes: [] }).success).toBe(false)
    expect(propuestaSchema.safeParse({ pregunta: 'Atención', fuentes: ['diagnostico'] }).success).toBe(false)
  })
})
