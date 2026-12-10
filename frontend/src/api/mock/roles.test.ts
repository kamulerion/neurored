import { hoyISO, sumarDias } from '@/lib/fechas'
import * as admin from './admin'
import * as auth from './auth'
import * as docente from './docente'
import { CLAVE_DEMO } from './fixtures'
import * as salud from './salud'
import { leer, reiniciarDatos } from './store'
import * as terapeuta from './terapeuta'

function entrarComo(usuarioId: string) {
  sessionStorage.setItem('neurored:sesion', JSON.stringify({ usuarioId, verificado: true }))
}

describe('servicios de docente, salud y administración (datos ficticios)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    reiniciarDatos()
  })
  afterEach(() => vi.useRealTimers())

  async function esperar<T>(p: Promise<T>): Promise<T> {
    p.catch(() => {})
    await vi.runAllTimersAsync()
    return p
  }

  describe('docente', () => {
    beforeEach(() => entrarComo('u-docente-rodrigo'))

    it('ve sus estudiantes; con la autorización vencida, sin la orientación', async () => {
      const { filas } = await esperar(docente.estudiantes())
      expect(filas.map((f) => f.nino.inicial)).toEqual(['T.', 'B.', 'F.'])
      expect(filas.find((f) => f.nino.inicial === 'T.')).toMatchObject({ acceso: true, nueva: true, orientacion: { titulo: 'Pausa breve de movimiento' } })
      const f = filas.find((x) => x.nino.inicial === 'F.')!
      expect(f).toMatchObject({ acceso: false, motivo: 'vencido' })
      expect(f.orientacion).toBeUndefined()
      await expect(esperar(docente.estudiante('n5'))).resolves.toMatchObject({ acceso: false, desde: '2026-11-20' })
      await expect(esperar(docente.registrarObservacion('n5', { participacion: 'alta', apoyos: [], comoSeRegulo: 'Bien' }))).rejects.toMatchObject({
        codigo: 'sin_permiso',
      })
    })

    it('no ve a niños sin vínculo ni el detalle clínico, y abrir la orientación la marca como vista', async () => {
      await expect(esperar(docente.estudiante('n2'))).rejects.toMatchObject({ codigo: 'sin_permiso' })
      const d = await esperar(docente.estudiante('n1'))
      expect(d).toMatchObject({ acceso: true, orientacion: { aprobadaPor: 'Daniela M.', duracionMin: 1 } })
      expect(JSON.stringify(d)).not.toMatch(/somnolencia|tratamiento/i)
      const { filas } = await esperar(docente.estudiantes())
      expect(filas.find((f) => f.nino.id === 'n1')?.nueva).toBe(false)
    })

    it('la observación llega a la terapeuta responsable (D03 → C01)', async () => {
      const r = await esperar(
        docente.registrarObservacion('n1', { participacion: 'media', apoyos: ['Pausa activa', 'otra cosa'], comoSeRegulo: 'Participó en lenguaje' }),
      )
      expect(r.terapeuta).toBe('Daniela M.')
      const reg = leer().registrosEquipo.find((x) => x.id === r.id)!
      expect(reg).toMatchObject({ tipo: 'observacion_escolar', titulo: 'Participación media', apoyos: ['Pausa activa'], vistoPorTerapeuta: false })
      expect((await esperar(docente.observaciones()))[0].id).toBe(r.id)
      entrarComo('u-terapeuta-daniela')
      const p = await esperar(terapeuta.pendientes())
      expect(p.desdeHogarYEscuela.some((x) => x.id === r.id)).toBe(true)
    })

    it('cuando la terapeuta aprueba una orientación nueva, el docente la ve como "Nueva"', async () => {
      await esperar(docente.estudiante('n1'))
      entrarComo('u-terapeuta-daniela')
      await esperar(terapeuta.aprobarOrientacion('oa-1'))
      entrarComo('u-docente-rodrigo')
      const { filas } = await esperar(docente.estudiantes())
      expect(filas.find((f) => f.nino.id === 'n1')).toMatchObject({ nueva: true, orientacion: { id: 'oa-1' } })
    })
  })

  describe('salud', () => {
    beforeEach(() => entrarComo('u-salud-soto'))

    it('ve solo pacientes autorizados, con su próximo control', async () => {
      const { filas } = await esperar(salud.pacientes())
      expect(filas.map((f) => f.nino.inicial)).toEqual(['T.', 'A.'])
      expect(filas[0]).toMatchObject({ disciplinas: 3, proximoControl: sumarDias(hoyISO(), 43) })
      await expect(esperar(salud.evolucion('n2'))).rejects.toMatchObject({ codigo: 'sin_permiso' })
    })

    it('la evolución resume terapia, hogar y escuela sin los textos de la familia', async () => {
      const e = await esperar(salud.evolucion('n1'))
      expect(e.objetivo?.titulo).toBe('Sentarse a hacer tareas 10 minutos')
      expect(e.stats.observaciones).toBe(2)
      expect(e.escuela[0].titulo).toBe('Participación media')
      const familia = leer().registros.filter((r) => r.ninoId === 'n1' && r.observacion)
      for (const r of familia) expect(JSON.stringify(e)).not.toContain(r.observacion!)
    })

    it('una medicación que choca con una estrategia avisa a la terapeuta y queda en revisión (E03 → C17)', async () => {
      const r = await esperar(
        salud.registrarIndicacion('n1', { tipo: 'medicacion', detalle: 'Nuevo horario de la dosis en la mañana.', vigenteDesde: hoyISO() }),
      )
      expect(r.conflicto).toEqual({ estrategia: 'Pausa de movimiento antes de tareas de mesa', terapeuta: 'Daniela M.' })
      expect((await esperar(salud.indicaciones())).find((i) => i.id === r.id)).toMatchObject({ estado: 'en_revision', titulo: 'Nuevo horario de la dosis en la mañana' })
      entrarComo('u-terapeuta-daniela')
      const { abiertas } = await esperar(terapeuta.alertas())
      const alerta = abiertas.find((a) => a.conflicto?.registroId === r.id)!
      expect(alerta.urgente).toBe(true)
      await esperar(terapeuta.resolverAlerta(alerta.id, 'publicar'))
      entrarComo('u-salud-soto')
      expect((await esperar(salud.indicaciones())).find((i) => i.id === r.id)?.estado).toBe('vigente')
    })

    it('un control no genera conflicto y exige la fecha', async () => {
      await expect(esperar(salud.registrarIndicacion('n6', { tipo: 'control', detalle: 'Control anual', vigenteDesde: hoyISO() }))).rejects.toThrow()
      const r = await esperar(
        salud.registrarIndicacion('n6', { tipo: 'control', detalle: 'Control anual', vigenteDesde: hoyISO(), proximoControl: sumarDias(hoyISO(), 30) }),
      )
      expect(r.conflicto).toBeNull()
    })
  })

  describe('administración', () => {
    beforeEach(() => entrarComo('u-admin-fundacion'))

    it('solo ve datos agregados y suma los grupos de menos de 5 casos', async () => {
      const i = await esperar(admin.impacto('mes'))
      expect(i.kpis.familias).toBe(42)
      expect(i.serie).toHaveLength(5)
      expect(i.disciplinas.at(-1)).toEqual({ id: 'otras', nombre: 'Otras (grupos < 5)', familias: 5, avancePct: null })
      expect(i.disciplinas.every((d) => d.id === 'otras' || d.familias >= 5)).toBe(true)
      await expect(esperar(admin.impactoDisciplina('equinoterapia'))).resolves.toEqual({ tipo: 'agrupada', nombre: 'Equinoterapia', mes: i.mes })
      const otras = await esperar(admin.impactoDisciplina('otras'))
      expect(otras).toMatchObject({ tipo: 'otras', kpis: { familias: 5 } })
    })

    it('crea cuentas sin repetir correos y desactivar impide ingresar', async () => {
      await expect(esperar(admin.crearTerapeuta({ nombre: 'Otra', email: 'DANIELA@neurored.test', disciplina: 'psicologia' }))).rejects.toThrow(
        'correo_en_uso',
      )
      const { id } = await esperar(admin.crearTerapeuta({ nombre: 'Rosa  Díaz', email: 'rosa@neurored.test', disciplina: 'psicologia' }))
      expect(await esperar(admin.cuentaEquipo(id))).toMatchObject({ iniciales: 'RD', dosPasos: 'pendiente', activo: true, ninos: 0 })

      await esperar(admin.cambiarEstado('u-terapeuta-daniela', false))
      await expect(esperar(auth.iniciarSesion('daniela@neurored.test', CLAVE_DEMO))).rejects.toMatchObject({ codigo: 'credenciales_invalidas' })
      entrarComo('u-terapeuta-daniela')
      await expect(esperar(terapeuta.pendientes())).rejects.toMatchObject({ codigo: 'sin_permiso' })
    })

    it('crea cuentas de cualquier rol y exige los datos de cada uno', async () => {
      await expect(esperar(admin.crearPersona({ rol: 'terapeuta', nombre: 'Sin Disciplina', email: 'sin@neurored.test' }))).rejects.toThrow()
      await expect(esperar(admin.crearPersona({ rol: 'docente', nombre: 'Sin Cargo', email: 'docente@neurored.test' }))).rejects.toThrow()
      await expect(esperar(admin.crearPersona({ rol: 'cuidador', nombre: 'Otra', email: 'MARCELA@neurored.test' }))).rejects.toThrow('correo_en_uso')

      const { id } = await esperar(
        admin.crearPersona({ rol: 'cuidador', nombre: '  Camila   Torres ', email: 'Camila@NeuroRed.test', telefono: '+56 9 1111 2222' }),
      )
      expect(await esperar(admin.persona(id))).toMatchObject({
        nombre: 'Camila Torres', rol: 'cuidador', email: 'camila@neurored.test', requiere2Pasos: false, dosPasos: 'pendiente', activo: true, ninos: 0,
      })

      const lista = await esperar(admin.personas())
      expect(lista.filas.map((f) => f.rol)).toEqual(expect.arrayContaining(['cuidador', 'terapeuta', 'docente', 'salud', 'admin']))
      expect(lista.filas.find((f) => f.email === 'marcela@neurored.test')).toMatchObject({ ninos: 1, requiere2Pasos: false })
      expect(lista.filas.find((f) => f.email === 'rodrigo@neurored.test')).toMatchObject({ rol: 'docente', ninos: 3 })
      expect(lista.filas.find((f) => f.email === 'admin@neurored.test')?.rol).toBe('admin')

      const salud = await esperar(admin.crearPersona({ rol: 'salud', nombre: 'Nueva Médica', email: 'medica@neurored.test', cargo: 'Pediatra' }))
      expect(await esperar(admin.persona(salud.id))).toMatchObject({ requiere2Pasos: true, cargo: 'Pediatra' })

      await expect(esperar(admin.cambiarEstadoPersona('u-admin-fundacion', false))).rejects.toThrow('cuenta_propia')
      await esperar(admin.cambiarEstadoPersona(id, false))
      expect(await esperar(admin.persona(id))).toMatchObject({ activo: false })
    })

    it('crea una ficha, vincula personas y administra el consentimiento', async () => {
      const { siguienteCodigo, filas } = await esperar(admin.ninos())
      expect(siguienteCodigo).toBe('NR-0159')
      expect(filas).toHaveLength(6)
      expect(filas.find((n) => n.codigo === 'NR-0142')).toMatchObject({ inicial: 'T.', vinculos: 5, cuidadores: 1, terapeutas: 2, docentes: 1, salud: 1 })
      // Administración solo recibe datos de ficha, nunca clínicos.
      expect(JSON.stringify(filas)).not.toMatch(/somnolencia|tratamiento|diagnóstico/i)

      await expect(esperar(admin.crearNino({ codigo: 'NR-0142', inicial: 'X.', edad: 7, equipo: [] }))).rejects.toThrow('codigo_en_uso')
      const { id } = await esperar(admin.crearNino({ codigo: 'NR-0201', inicial: 'S.', edad: 7, curso: '2° básico', equipo: ['psicologia'] }))
      expect(await esperar(admin.nino(id))).toMatchObject({
        nino: { codigo: 'NR-0201', inicial: 'S.', edad: 7, curso: '2° básico', vinculos: 0 },
        vinculos: [],
        consentimientos: [],
      })

      // Una terapeuta no puede ser representante legal; una cuenta de administración no se vincula.
      await expect(esperar(admin.vincular(id, { usuarioId: 'u-terapeuta-daniela', esRepresentante: true }))).rejects.toThrow('representante_invalido')
      await expect(
        esperar(admin.vincular(id, { usuarioId: 'u-admin-fundacion', esRepresentante: false })),
      ).rejects.toThrow('datos_invalidos')

      await esperar(admin.vincular(id, { usuarioId: 'u-cuidadora-marcela', parentesco: 'Madre y representante legal', esRepresentante: true }))
      await esperar(admin.vincular(id, { usuarioId: 'u-terapeuta-daniela', esRepresentante: false }))
      expect((await esperar(admin.nino(id))).vinculos).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ usuarioId: 'u-cuidadora-marcela', esRepresentante: true, vigente: true }),
          expect.objectContaining({ usuarioId: 'u-terapeuta-daniela', vigente: true }),
        ]),
      )

      // El actor del consentimiento debe corresponder al rol.
      await expect(
        esperar(admin.otorgarConsentimiento(id, { actor: 'escuela', usuarioId: 'u-terapeuta-daniela', alcance: 'Ve las estrategias del aula.' })),
      ).rejects.toThrow('rol_incompatible')
      const { id: consentimientoId } = await esperar(
        admin.otorgarConsentimiento(id, {
          actor: 'terapeuta', usuarioId: 'u-terapeuta-daniela', alcance: 'Ve el plan completo, los registros de la casa y los informes.',
        }),
      )
      expect((await esperar(admin.nino(id))).consentimientos).toEqual([
        expect.objectContaining({ id: consentimientoId, actor: 'terapeuta', usuarioId: 'u-terapeuta-daniela', revocadoEn: null }),
      ])
      await esperar(admin.revocarConsentimiento(id, consentimientoId))
      expect((await esperar(admin.nino(id))).consentimientos[0]!.revocadoEn).toBe(hoyISO())
      await esperar(admin.autorizarConsentimiento(id, consentimientoId))
      expect((await esperar(admin.nino(id))).consentimientos[0]!.revocadoEn).toBeNull()

      const quitado = await esperar(admin.desvincular(id, 'u-terapeuta-daniela'))
      expect(quitado.vinculos).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ usuarioId: 'u-terapeuta-daniela', vigente: false }),
          expect.objectContaining({ usuarioId: 'u-cuidadora-marcela', vigente: true, esRepresentante: true }),
        ]),
      )
      expect(quitado.consentimientos[0]!.revocadoEn).toBe(hoyISO())

      const actualizado = await esperar(
        admin.actualizarNino(id, { inicial: 'S.', edad: 8, curso: '3° básico', equipo: ['psicologia', 'fonoaudiologia'] }),
      )
      expect(actualizado).toMatchObject({ edad: 8, curso: '3° básico', equipo: ['psicologia', 'fonoaudiologia'] })
    })

    it('cada perfil solo usa sus propios servicios', async () => {
      entrarComo('u-docente-rodrigo')
      await expect(esperar(admin.impacto())).rejects.toMatchObject({ codigo: 'sin_permiso' })
      await expect(esperar(admin.personas())).rejects.toMatchObject({ codigo: 'sin_permiso' })
      await expect(esperar(admin.ninos())).rejects.toMatchObject({ codigo: 'sin_permiso' })
      await expect(esperar(salud.pacientes())).rejects.toMatchObject({ codigo: 'sin_permiso' })
      entrarComo('u-salud-soto')
      await expect(esperar(docente.estudiantes())).rejects.toMatchObject({ codigo: 'sin_permiso' })
      await expect(esperar(admin.equipo())).rejects.toMatchObject({ codigo: 'sin_permiso' })
    })
  })
})
