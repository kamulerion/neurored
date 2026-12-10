import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { ChevronRight, UserRound } from 'lucide-react'
import {
  type DatosPersona,
  type DatosPersonaCambio,
  type FilaPersona,
} from '@/api/client'
import { DISCIPLINAS } from '@/api/disciplinas'
import type { Disciplina, Rol } from '@/api/types'
import { Aviso } from '@/components/ui/Aviso'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Chip } from '@/components/ui/Chip'
import { Dialog } from '@/components/ui/Dialog'
import { ErrorCarga } from '@/components/ui/ErrorCarga'
import { Avatar } from '@/components/ui/misc'
import { SkeletonCards } from '@/components/ui/Skeleton'
import { SelectField, TextField } from '@/components/ui/TextField'
import { Toast } from '@/components/ui/Toast'
import { useAvisoRuta } from '@/components/ui/useAvisoRuta'
import { Filtros, MensajeCentro } from '@/features/comun/comunes'
import {
  useActualizarPersona,
  useCambiarEstadoPersona,
  useCrearPersona,
  usePersona,
  usePersonas,
} from './consultas'
import { EncabezadoAdmin } from './comunes'

/**
 * F08 — Personas de la fundación: cuidadoras y cuidadores, terapeutas, docentes, salud y
 * administración. Crear la cuenta envía una invitación; vincular y dar acceso a un niño o niña se
 * hace en la ficha administrativa del niño (F09–F10). Administración nunca ve datos clínicos.
 */

const ROLES: { id: Rol; label: string; plural: string }[] = [
  { id: 'cuidador', label: 'Cuidador/a', plural: 'Cuidadores' },
  { id: 'terapeuta', label: 'Terapeuta', plural: 'Terapeutas' },
  { id: 'docente', label: 'Docente / PIE', plural: 'Docentes' },
  { id: 'salud', label: 'Profesional de salud', plural: 'Salud' },
  { id: 'admin', label: 'Administración', plural: 'Administración' },
]

const nombreRol = (rol: Rol) => ROLES.find((r) => r.id === rol)?.label ?? rol
const CON_2_PASOS: Rol[] = ['terapeuta', 'salud', 'admin']
const OPCIONES_DISCIPLINA = Object.entries(DISCIPLINAS) as [Disciplina, (typeof DISCIPLINAS)[Disciplina]][]

const ChipEstado = ({ activo }: { activo: boolean }) => (activo ? <Chip tone="success">Activa</Chip> : <Chip tone="neutral">Inactiva</Chip>)

function ChipDosPasos({ f }: { f: FilaPersona }) {
  if (!f.requiere2Pasos) return <Chip tone="neutral">No requiere</Chip>
  return f.dosPasos === 'activa' ? <Chip tone="success">Activa</Chip> : <Chip tone="pending">Pendiente</Chip>
}

type FiltroPersona = 'todos' | Rol

/** F08 — Lista de todas las cuentas de la fundación. */
export function PersonasPage() {
  const { data, isPending, error, refetch } = usePersonas()
  const [filtro, setFiltro] = useState<FiltroPersona>('todos')
  const [params] = useSearchParams()
  const q = (params.get('q') ?? '').toLowerCase()
  const [aviso, cerrarAviso] = useAvisoRuta()
  const filas = data?.filas
    .filter((f) => filtro === 'todos' || f.rol === filtro)
    .filter((f) => !q || f.nombre.toLowerCase().includes(q) || f.email.includes(q))

  return (
    <div className="md:max-w-[1040px]">
      <EncabezadoAdmin
        eyebrow={data ? `${data.filas.length} personas en la fundación` : ' '}
        title="Personas"
      />
      <div className="mb-4 flex flex-col gap-3 md:flex-row-reverse md:items-center md:justify-between">
        <ButtonLink to="/admin/personas/nueva" block className="md:w-auto">
          Agregar persona
        </ButtonLink>
        <Filtros
          etiqueta="Filtrar por rol"
          opciones={[{ id: 'todos', label: 'Todos' }, ...ROLES.map((r) => ({ id: r.id, label: r.plural }))]}
          valor={filtro}
          onCambiar={setFiltro}
        />
      </div>
      {isPending ? (
        <SkeletonCards lineas={[2, 2, 2]} />
      ) : error ? (
        <ErrorCarga error={error} reintentar={refetch} />
      ) : !filas?.length ? (
        <MensajeCentro icono={<UserRound className="size-7" strokeWidth={1.8} />} titulo="Sin resultados">
          {q ? `No hay personas que coincidan con "${q}".` : 'No hay personas en este grupo.'}
        </MensajeCentro>
      ) : (
        <>
          <ul className="flex flex-col gap-3 md:hidden" aria-label="Personas">
            {filas.map((f) => (
              <li key={f.id}>
                <Link to={`/admin/personas/${f.id}`} className="flex items-center gap-3 rounded-card bg-white px-[14px] py-[14px] hover:bg-white/70">
                  <span className="self-start">
                    <Avatar initials={f.iniciales} size={40} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[16px] leading-snug font-bold">{f.nombre}</span>
                    <span className="block text-[14px] leading-snug text-muted">
                      {nombreRol(f.rol)}
                      {f.disciplina ? ` · ${DISCIPLINAS[f.disciplina].nombre}` : ''} · {f.ninos} {f.ninos === 1 ? 'niño' : 'niños'}
                    </span>
                    <span className="mt-1.5 flex flex-wrap gap-1.5">
                      <ChipEstado activo={f.activo} />
                      {f.activo && f.requiere2Pasos && f.dosPasos === 'pendiente' && <Chip tone="pending">2 pasos pendiente</Chip>}
                    </span>
                  </span>
                  <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
          <div className="hidden rounded-card bg-white px-4 pb-1 md:block">
            <table className="w-full text-left text-[14px]">
              <caption className="sr-only">Personas de la fundación</caption>
              <thead>
                <tr className="border-b border-divider text-[11px] font-bold tracking-wide text-muted uppercase">
                  <th scope="col" className="py-4 pr-3 font-bold">Nombre</th>
                  <th scope="col" className="py-4 pr-3 font-bold">Rol</th>
                  <th scope="col" className="py-4 pr-3 font-bold">Niños vinculados</th>
                  <th scope="col" className="py-4 pr-3 font-bold">2 pasos</th>
                  <th scope="col" className="py-4 pr-3 font-bold">Estado</th>
                  <th scope="col" className="w-10 py-4">
                    <span className="sr-only">Abrir</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => (
                  <tr key={f.id} className="border-b border-divider last:border-0">
                    <td className="py-3 pr-3">
                      <Link to={`/admin/personas/${f.id}`} className="flex items-center gap-3 hover:underline">
                        <Avatar initials={f.iniciales} size={32} />
                        <span>
                          <span className="block font-bold">{f.nombre}</span>
                          <span className="block text-[12px] text-muted">{f.email}</span>
                        </span>
                      </Link>
                    </td>
                    <td className="py-3 pr-3">
                      <span className="block">{nombreRol(f.rol)}</span>
                      {f.disciplina && <span className="block text-[12px] text-muted">{DISCIPLINAS[f.disciplina].nombre}</span>}
                    </td>
                    <td className="py-3 pr-3">{f.ninos}</td>
                    <td className="py-3 pr-3">
                      <ChipDosPasos f={f} />
                    </td>
                    <td className="py-3 pr-3">
                      <ChipEstado activo={f.activo} />
                    </td>
                    <td className="py-3">
                      <Link
                        to={`/admin/personas/${f.id}`}
                        tabIndex={-1}
                        aria-hidden
                        className="flex size-8 items-center justify-center rounded-full bg-canvas text-ink hover:bg-primary-soft"
                      >
                        <ChevronRight className="size-4" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <Toast mensaje={aviso} onCerrar={cerrarAviso} />
    </div>
  )
}

interface ErroresPersona {
  nombre?: string
  email?: string
  disciplina?: string
  cargo?: string
  general?: string
}

/** F08 — Agregar persona: el formulario cambia según el rol elegido. */
export function AgregarPersonaPage() {
  const navigate = useNavigate()
  const crear = useCrearPersona()
  const [rol, setRol] = useState<Rol>('cuidador')
  const [errores, setErrores] = useState<ErroresPersona>({})
  const requiere2Pasos = CON_2_PASOS.includes(rol)
  const docenteOSalud = rol === 'docente' || rol === 'salud'

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const nombre = String(f.get('nombre') ?? '').trim()
    const email = String(f.get('email') ?? '').trim()
    const telefono = String(f.get('telefono') ?? '').trim() || undefined
    const disciplina = String(f.get('disciplina') ?? '') as Disciplina | ''
    const cargo = String(f.get('cargo') ?? '').trim() || undefined
    const institucion = String(f.get('institucion') ?? '').trim() || undefined
    const errs: ErroresPersona = {}
    if (nombre.length < 3) errs.nombre = 'Escriba el nombre y apellido.'
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errs.email = 'Escriba un correo válido, por ejemplo nombre@fundacion.cl.'
    if (rol === 'terapeuta' && !disciplina) errs.disciplina = 'Elija la disciplina.'
    if (docenteOSalud && !cargo) errs.cargo = rol === 'docente' ? 'Escriba el cargo o rol en el colegio.' : 'Escriba la especialidad.'
    setErrores(errs)
    if (Object.keys(errs).length) return
    const datos: DatosPersona = { rol, nombre, email }
    if (telefono) datos.telefono = telefono
    if (rol === 'terapeuta' && disciplina) datos.disciplina = disciplina
    if (cargo) datos.cargo = cargo
    if (institucion) datos.institucion = institucion
    try {
      await crear.mutateAsync(datos)
      navigate('/admin/personas', { state: { aviso: `Cuenta creada. Le enviamos un correo a ${email.toLowerCase()} para activarla.` } })
    } catch (err) {
      if (err instanceof Error && err.message === 'correo_en_uso') setErrores({ email: 'Ya existe una cuenta con ese correo.' })
      else setErrores({ general: 'No pudimos crear la cuenta. Revise su conexión e intente de nuevo.' })
    }
  }

  return (
    <div className="md:max-w-[560px]">
      <EncabezadoAdmin back="/admin/personas" title="Agregar persona" />
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-[18px]">
        <SelectField label="Rol" name="rol" value={rol} onChange={(e) => setRol(e.target.value as Rol)}>
          {ROLES.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </SelectField>
        <TextField label="Nombre" name="nombre" placeholder="Nombre y apellido" autoComplete="off" required error={errores.nombre} />
        <TextField label="Correo" name="email" type="email" placeholder="nombre@fundacion.cl" autoComplete="off" required error={errores.email} />
        <TextField label="Teléfono (opcional)" name="telefono" type="tel" placeholder="+56 9 ..." autoComplete="off" />
        {rol === 'terapeuta' && (
          <SelectField label="Disciplina" name="disciplina" defaultValue="" required error={errores.disciplina}>
            <option value="" disabled>
              Elegir disciplina
            </option>
            {OPCIONES_DISCIPLINA.map(([id, d]) => (
              <option key={id} value={id}>
                {d.nombre}
              </option>
            ))}
          </SelectField>
        )}
        {docenteOSalud && (
          <>
            <TextField
              label={rol === 'docente' ? 'Cargo en el colegio' : 'Especialidad'}
              name="cargo"
              placeholder={rol === 'docente' ? 'Profesor PIE, educadora diferencial…' : 'Neuróloga, pediatra…'}
              autoComplete="off"
              required
              error={errores.cargo}
            />
            <TextField
              label={rol === 'docente' ? 'Colegio' : 'Centro de salud'}
              name="institucion"
              placeholder={rol === 'docente' ? 'Colegio Los Aromos' : 'Centro de Salud Las Acacias'}
              autoComplete="off"
            />
          </>
        )}
        <Aviso>
          {requiere2Pasos
            ? 'Le llegará un correo para crear su contraseña y activar la verificación en 2 pasos.'
            : 'Le llegará un correo para crear su contraseña. Su rol no exige verificación en 2 pasos.'}
        </Aviso>
        {errores.general && <Aviso tono="error">{errores.general}</Aviso>}
        <Button type="submit" block disabled={crear.isPending}>
          {crear.isPending ? 'Creando…' : 'Crear cuenta'}
        </Button>
      </form>
    </div>
  )
}

function mayuscula(s: string) {
  return `${s[0]!.toUpperCase()}${s.slice(1)}`
}

/** F08 — Detalle y edición de una cuenta. */
export function PersonaPage() {
  const id = useParams().id ?? ''
  const { data, isPending, error, refetch } = usePersona(id)
  const cambiarEstado = useCambiarEstadoPersona(id)
  const [dialogo, setDialogo] = useState<'datos' | 'desactivar' | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [errorAccion, setErrorAccion] = useState<string | null>(null)

  async function estado(activo: boolean) {
    setErrorAccion(null)
    try {
      await cambiarEstado.mutateAsync(activo)
      setDialogo(null)
      setAviso(activo ? 'Cuenta reactivada.' : 'Cuenta desactivada. Ya no puede ingresar.')
    } catch (err) {
      if (err instanceof Error && err.message === 'cuenta_propia') setErrorAccion('No puede desactivar su propia cuenta.')
      else setErrorAccion('No pudimos cambiar el estado de la cuenta. Intente de nuevo.')
    }
  }

  const disciplina = data?.disciplina ? DISCIPLINAS[data.disciplina].nombre : ''
  return (
    <div className="md:max-w-[1040px]">
      <EncabezadoAdmin
        back="/admin/personas"
        eyebrow={data ? `${nombreRol(data.rol)}${disciplina ? ` · ${disciplina}` : ''}` : ' '}
        title={data?.nombre ?? ' '}
      />
      {isPending ? (
        <SkeletonCards lineas={[5, 1, 1]} />
      ) : error ? (
        <ErrorCarga error={error} reintentar={refetch} />
      ) : (
        <div className="grid gap-4 md:grid-cols-[1.6fr_1fr] md:items-start">
          <div>
            <Card>
              <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-[14px]">
                {(
                  [
                    ['Rol', nombreRol(data.rol)],
                    ['Correo', data.email],
                    ['Teléfono', data.telefono ?? 'Sin teléfono registrado'],
                    ...(data.disciplina ? ([['Disciplina', disciplina]] as const) : []),
                    ...(data.cargo ? ([['Cargo', data.cargo]] as const) : []),
                    ...(data.institucion ? ([['Institución', data.institucion]] as const) : []),
                    ['Niños vinculados', String(data.ninos)],
                    ['Estado', data.activo ? 'Activa' : 'Inactiva'],
                    ['2 pasos', data.requiere2Pasos ? (data.dosPasos === 'activa' ? 'Activa' : 'Pendiente') : 'No requiere'],
                    ['Último ingreso', data.ultimoIngreso ? mayuscula(data.ultimoIngreso.replace('T', ' ')) : 'Aún no ingresa'],
                  ] as [string, string][]
                ).map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-muted">{k}</dt>
                    <dd className="font-bold break-all">{v}</dd>
                  </div>
                ))}
              </dl>
            </Card>
            <p className="mt-3 text-[13px] text-muted">
              Para vincularla a un niño o niña y registrar el consentimiento, abra la ficha del niño o niña en «Niños».
            </p>
            <ButtonLink to="/admin/ninos" variant="secondary" className="mt-2">
              Ir a Niños
            </ButtonLink>
          </div>
          <div className="flex flex-col gap-3">
            {errorAccion && !dialogo && <Aviso tono="error">{errorAccion}</Aviso>}
            <Button variant="secondary" onClick={() => setDialogo('datos')}>
              Editar datos
            </Button>
            {data.activo ? (
              <Button variant="dangerSoft" onClick={() => setDialogo('desactivar')}>
                Desactivar cuenta
              </Button>
            ) : (
              <Button variant="secondary" onClick={() => void estado(true)} disabled={cambiarEstado.isPending}>
                Reactivar cuenta
              </Button>
            )}
          </div>

          <Dialog abierto={dialogo === 'datos'} onCerrar={() => setDialogo(null)} titulo={`Editar datos de ${data.nombre}`}>
            <EditarPersonaForm
              persona={data}
              onListo={() => {
                setDialogo(null)
                setAviso('Datos actualizados.')
              }}
            />
          </Dialog>
          <Dialog abierto={dialogo === 'desactivar'} onCerrar={() => setDialogo(null)} titulo={`¿Desactivar la cuenta de ${data.nombre}?`} variante="centrado">
            <p className="mt-2 text-[15px] leading-[1.45] text-muted">
              No podrá ingresar a NeuroRed. Sus vínculos y los registros clínicos se conservan; puede reactivar la cuenta cuando quiera.
            </p>
            {errorAccion && <Aviso tono="error" className="mt-3">{errorAccion}</Aviso>}
            <div className="mt-5 flex flex-col gap-2.5">
              <Button variant="danger" onClick={() => void estado(false)} disabled={cambiarEstado.isPending}>
                {cambiarEstado.isPending ? 'Desactivando…' : 'Desactivar cuenta'}
              </Button>
              <Button variant="secondary" onClick={() => setDialogo(null)}>
                Cancelar
              </Button>
            </div>
          </Dialog>
        </div>
      )}
      <Toast mensaje={aviso} onCerrar={() => setAviso(null)} />
    </div>
  )
}

function EditarPersonaForm({ persona, onListo }: { persona: FilaPersona; onListo: () => void }) {
  const actualizar = useActualizarPersona(persona.id)
  const [error, setError] = useState<string | null>(null)
  const docenteOSalud = persona.rol === 'docente' || persona.rol === 'salud'

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const nombre = String(f.get('nombre') ?? '').trim()
    if (nombre.length < 3) {
      setError('Escriba el nombre y apellido.')
      return
    }
    const datos: DatosPersonaCambio = {
      nombre,
      telefono: String(f.get('telefono') ?? '').trim(),
    }
    if (persona.rol === 'terapeuta') datos.disciplina = String(f.get('disciplina') ?? '') as Disciplina
    if (docenteOSalud) {
      datos.cargo = String(f.get('cargo') ?? '').trim()
      datos.institucion = String(f.get('institucion') ?? '').trim()
    }
    setError(null)
    try {
      await actualizar.mutateAsync(datos)
      onListo()
    } catch {
      setError('No pudimos guardar los cambios. Intente de nuevo.')
    }
  }

  return (
    <form onSubmit={onSubmit} className="mt-4 flex flex-col gap-4">
      <TextField label="Nombre" name="nombre" defaultValue={persona.nombre} required />
      <TextField label="Teléfono" name="telefono" type="tel" defaultValue={persona.telefono ?? ''} />
      {persona.rol === 'terapeuta' && (
        <SelectField label="Disciplina" name="disciplina" defaultValue={persona.disciplina}>
          {OPCIONES_DISCIPLINA.map(([id, d]) => (
            <option key={id} value={id}>
              {d.nombre}
            </option>
          ))}
        </SelectField>
      )}
      {docenteOSalud && (
        <>
          <TextField label={persona.rol === 'docente' ? 'Cargo en el colegio' : 'Especialidad'} name="cargo" defaultValue={persona.cargo ?? ''} required />
          <TextField label={persona.rol === 'docente' ? 'Colegio' : 'Centro de salud'} name="institucion" defaultValue={persona.institucion ?? ''} />
        </>
      )}
      {error && <Aviso tono="error">{error}</Aviso>}
      <Button type="submit" block disabled={actualizar.isPending}>
        {actualizar.isPending ? 'Guardando…' : 'Guardar cambios'}
      </Button>
    </form>
  )
}
