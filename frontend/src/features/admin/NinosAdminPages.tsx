import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { ChevronRight, UserRound } from 'lucide-react'
import {
  type DatosConsentimiento,
  type DatosNinoCambio,
  type FilaConsentimientoAdmin,
  type FilaNinoAdmin,
  type FilaVinculoAdmin,
} from '@/api/client'
import { DISCIPLINAS } from '@/api/disciplinas'
import type { ActorConsentimiento, Disciplina, Rol } from '@/api/types'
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
import { MensajeCentro, TituloSeccion } from '@/features/comun/comunes'
import { hoyISO } from '@/lib/fechas'
import {
  useActualizarNino,
  useAutorizarConsentimiento,
  useCrearNino,
  useDesvincular,
  useNinoAdmin,
  useNinosAdmin,
  useOtorgarConsentimiento,
  usePersonas,
  useRevocarConsentimiento,
  useVincular,
} from './consultas'
import { EncabezadoAdmin } from './comunes'

/** F09–F10 — Niños y niñas de la fundación: ficha administrativa, vínculos y consentimientos. */

const nombreRol = (rol: Rol) =>
  ({ cuidador: 'Cuidador/a', terapeuta: 'Terapeuta', docente: 'Docente / PIE', salud: 'Profesional de salud', admin: 'Administración' })[rol]

const ACTOR_DE: Partial<Record<Rol, ActorConsentimiento>> = { terapeuta: 'terapeuta', docente: 'escuela', salud: 'salud' }
const ACTOR_NOMBRE: Record<ActorConsentimiento, string> = { terapeuta: 'Equipo terapéutico', escuela: 'Escuela', salud: 'Salud' }
const ALCANCE: Record<ActorConsentimiento, string> = {
  terapeuta: 'Ve el plan completo, los registros de la casa y los informes del equipo.',
  escuela: 'Ve solo las estrategias para el aula. Nunca ve diagnósticos ni medicación.',
  salud: 'Ve la evolución integral y registra indicaciones.',
}

const OPCIONES_DISCIPLINA = Object.entries(DISCIPLINAS) as [Disciplina, (typeof DISCIPLINAS)[Disciplina]][]

const equipoTexto = (equipo: Disciplina[]) =>
  equipo.length ? equipo.map((d) => DISCIPLINAS[d].nombre).join(', ') : 'Sin disciplinas asignadas'

/** F09 — Lista de niños y niñas (solo datos de ficha). */
export function NinosAdminPage() {
  const { data, isPending, error, refetch } = useNinosAdmin()
  const [params] = useSearchParams()
  const q = (params.get('q') ?? '').toLowerCase()
  const [aviso, cerrarAviso] = useAvisoRuta()
  const filas = data?.filas.filter((n) => !q || n.codigo.toLowerCase().includes(q) || n.inicial.toLowerCase().includes(q))

  return (
    <div className="md:max-w-[1040px]">
      <EncabezadoAdmin eyebrow={data ? `${data.filas.length} fichas · sin datos clínicos` : ' '} title="Niños" />
      <div className="mb-4 flex flex-col gap-3 md:flex-row-reverse md:items-center md:justify-between">
        <ButtonLink to="/admin/ninos/nuevo" block className="md:w-auto">
          Agregar niño o niña
        </ButtonLink>
        <p className="text-[13px] text-muted">Administración ve la ficha, los vínculos y los permisos; nunca registros clínicos.</p>
      </div>
      {isPending ? (
        <SkeletonCards lineas={[2, 2, 2]} />
      ) : error ? (
        <ErrorCarga error={error} reintentar={refetch} />
      ) : !filas?.length ? (
        <MensajeCentro icono={<UserRound className="size-7" strokeWidth={1.8} />} titulo="Sin resultados">
          {q ? `No hay fichas que coincidan con "${q}".` : 'Aún no hay niños o niñas registrados.'}
        </MensajeCentro>
      ) : (
        <>
          <ul className="flex flex-col gap-3 md:hidden" aria-label="Niños y niñas">
            {filas.map((n) => (
              <li key={n.id}>
                <Link to={`/admin/ninos/${n.id}`} className="flex items-center gap-3 rounded-card bg-white px-[14px] py-[14px] hover:bg-white/70">
                  <span className="self-start">
                    <Avatar initials={n.inicial.replace('.', '')} size={40} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[16px] leading-snug font-bold">
                      {n.codigo} · {n.inicial}
                    </span>
                    <span className="block text-[14px] leading-snug text-muted">
                      {n.edad} años{n.curso ? ` · ${n.curso}` : ''} · {n.vinculos} {n.vinculos === 1 ? 'vínculo' : 'vínculos'}
                    </span>
                    <span className="mt-1 block truncate text-[12px] text-muted">{equipoTexto(n.equipo)}</span>
                  </span>
                  <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
          <div className="hidden rounded-card bg-white px-4 pb-1 md:block">
            <table className="w-full text-left text-[14px]">
              <caption className="sr-only">Niños y niñas de la fundación</caption>
              <thead>
                <tr className="border-b border-divider text-[11px] font-bold tracking-wide text-muted uppercase">
                  <th scope="col" className="py-4 pr-3 font-bold">Ficha</th>
                  <th scope="col" className="py-4 pr-3 font-bold">Edad y curso</th>
                  <th scope="col" className="py-4 pr-3 font-bold">Equipo</th>
                  <th scope="col" className="py-4 pr-3 font-bold">Vínculos</th>
                  <th scope="col" className="w-10 py-4">
                    <span className="sr-only">Abrir</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filas.map((n) => (
                  <tr key={n.id} className="border-b border-divider last:border-0">
                    <td className="py-3 pr-3">
                      <Link to={`/admin/ninos/${n.id}`} className="flex items-center gap-3 hover:underline">
                        <Avatar initials={n.inicial.replace('.', '')} size={32} />
                        <span>
                          <span className="block font-bold">
                            {n.codigo} · {n.inicial}
                          </span>
                          <span className="block text-[12px] text-muted">{n.vinculos === 1 ? '1 vínculo vigente' : `${n.vinculos} vínculos vigentes`}</span>
                        </span>
                      </Link>
                    </td>
                    <td className="py-3 pr-3">
                      {n.edad} años
                      {n.curso && <span className="block text-[12px] text-muted">{n.curso}</span>}
                    </td>
                    <td className="py-3 pr-3 text-[13px]">{equipoTexto(n.equipo)}</td>
                    <td className="py-3 pr-3">
                      <span className="block">{n.vinculos}</span>
                      <span className="block text-[11px] text-muted">
                        {n.cuidadores} cuid. · {n.terapeutas} ter. · {n.docentes} doc. · {n.salud} salud
                      </span>
                    </td>
                    <td className="py-3">
                      <Link
                        to={`/admin/ninos/${n.id}`}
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

function EquipoField({ valor, onCambiar }: { valor: Disciplina[]; onCambiar: (v: Disciplina[]) => void }) {
  return (
    <fieldset>
      <legend className="text-[13px] font-bold text-ink">Equipo que lo atiende</legend>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {OPCIONES_DISCIPLINA.map(([id, d]) => {
          const activo = valor.includes(id)
          return (
            <label
              key={id}
              className={`flex min-h-9 cursor-pointer items-center gap-2 rounded-full px-3.5 text-[13px] font-bold ${
                activo ? 'bg-primary text-white' : 'bg-primary-soft text-primary-strong hover:bg-primary/15'
              }`}
            >
              <input
                type="checkbox"
                checked={activo}
                onChange={() => onCambiar(activo ? valor.filter((x) => x !== id) : [...valor, id])}
                className="sr-only"
              />
              {d.nombre}
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

interface ErroresNino {
  codigo?: string
  inicial?: string
  edad?: string
  general?: string
}

/** F09 — Agregar niño o niña. */
export function NuevoNinoPage() {
  const navigate = useNavigate()
  const { data } = useNinosAdmin()
  const crear = useCrearNino()
  const [equipo, setEquipo] = useState<Disciplina[]>([])
  const [errores, setErrores] = useState<ErroresNino>({})

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const codigo = String(f.get('codigo') ?? '').trim()
    const inicial = String(f.get('inicial') ?? '').trim()
    const edad = Number(f.get('edad'))
    const curso = String(f.get('curso') ?? '').trim()
    const errs: ErroresNino = {}
    if (!/^NR-[0-9]{3,6}$/.test(codigo)) errs.codigo = 'Use el formato NR-0142.'
    if (!inicial) errs.inicial = 'Escriba la inicial del niño o niña.'
    if (!Number.isInteger(edad) || edad < 0 || edad > 18) errs.edad = 'Escriba una edad entre 0 y 18.'
    setErrores(errs)
    if (Object.keys(errs).length) return
    try {
      await crear.mutateAsync({ codigo, inicial, edad, curso: curso || undefined, equipo })
      navigate('/admin/ninos', { state: { aviso: `Ficha ${codigo} creada. Ahora puede vincular sus cuentas y registrar consentimientos.` } })
    } catch (err) {
      if (err instanceof Error && (err.message === 'codigo_en_uso' || err.message === 'datos_invalidos')) {
        setErrores({ codigo: 'Ya existe una ficha con ese código.' })
      } else {
        setErrores({ general: 'No pudimos crear la ficha. Revise su conexión e intente de nuevo.' })
      }
    }
  }

  return (
    <div className="md:max-w-[560px]">
      <EncabezadoAdmin back="/admin/ninos" title="Agregar niño o niña" />
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-[18px]">
        <TextField
          label="Código de ficha"
          name="codigo"
          defaultValue={data?.siguienteCodigo ?? ''}
          key={data?.siguienteCodigo}
          placeholder="NR-0142"
          autoComplete="off"
          required
          error={errores.codigo}
          hint="El próximo código libre de la fundación."
        />
        <TextField label="Inicial" name="inicial" placeholder="T." autoComplete="off" required error={errores.inicial} hint="En el MVP no se guarda el nombre completo." />
        <TextField label="Edad" name="edad" type="number" min={0} max={18} defaultValue={8} required error={errores.edad} />
        <TextField label="Curso (opcional)" name="curso" placeholder="3° básico" autoComplete="off" />
        <EquipoField valor={equipo} onCambiar={setEquipo} />
        <Aviso>Después de crearla podrá vincular a la familia, al equipo y a la escuela o salud, y registrar sus consentimientos.</Aviso>
        {errores.general && <Aviso tono="error">{errores.general}</Aviso>}
        <Button type="submit" block disabled={crear.isPending}>
          {crear.isPending ? 'Creando…' : 'Crear ficha'}
        </Button>
      </form>
    </div>
  )
}

function estadoConsentimiento(c: FilaConsentimientoAdmin): { texto: string; tone: 'success' | 'neutral' | 'pending' | 'danger' } {
  if (c.revocadoEn) return { texto: 'Revocado', tone: 'danger' }
  if (!c.otorgadoEn) return { texto: 'Sin autorizar', tone: 'neutral' }
  if (c.vigenteHasta && c.vigenteHasta < hoyISO()) return { texto: 'Vencido', tone: 'pending' }
  return { texto: 'Vigente', tone: 'success' }
}

/** F10 — Ficha administrativa, vínculos y consentimientos. */
export function NinoAdminPage() {
  const id = useParams().id ?? ''
  const { data, isPending, error, refetch } = useNinoAdmin(id)
  const [dialogo, setDialogo] = useState<'editar' | 'vincular' | 'consentimiento' | null>(null)
  const [quitar, setQuitar] = useState<FilaVinculoAdmin | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const desvincular = useDesvincular(id)
  const autorizar = useAutorizarConsentimiento(id)
  const revocar = useRevocarConsentimiento(id)
  const [errorAccion, setErrorAccion] = useState<string | null>(null)

  async function quitarVinculo() {
    if (!quitar) return
    setErrorAccion(null)
    try {
      await desvincular.mutateAsync(quitar.usuarioId)
      setQuitar(null)
      setAviso('Vínculo quitado. Sus consentimientos vigentes quedaron revocados.')
    } catch {
      setErrorAccion('No pudimos quitar el vínculo. Intente de nuevo.')
    }
  }

  async function accionConsentimiento(c: FilaConsentimientoAdmin) {
    setErrorAccion(null)
    try {
      if (c.otorgadoEn && !c.revocadoEn) {
        await revocar.mutateAsync(c.id)
        setAviso('Consentimiento revocado. La persona ya no puede ver la información.')
      } else {
        await autorizar.mutateAsync(c.id)
        setAviso('Consentimiento autorizado.')
      }
    } catch {
      setErrorAccion('No pudimos cambiar el consentimiento. Intente de nuevo.')
    }
  }

  const vigentes = data?.vinculos.filter((v) => v.vigente) ?? []
  const profesionales = vigentes.filter((v) => ACTOR_DE[v.rol])

  return (
    <div className="md:max-w-[1040px]">
      <EncabezadoAdmin
        back="/admin/ninos"
        eyebrow={data ? `${data.nino.codigo} · ${data.nino.edad} años${data.nino.curso ? ` · ${data.nino.curso}` : ''}` : ' '}
        title={data ? `Ficha de ${data.nino.inicial}` : ' '}
      />
      {isPending ? (
        <SkeletonCards lineas={[4, 2, 2, 2]} />
      ) : error ? (
        <ErrorCarga error={error} reintentar={refetch} />
      ) : (
        <div className="flex flex-col gap-5">
          {errorAccion && <Aviso tono="error">{errorAccion}</Aviso>}
          <div className="grid gap-4 md:grid-cols-[1.5fr_1fr] md:items-start">
            <Card>
              <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-[14px]">
                {(
                  [
                    ['Código', data.nino.codigo],
                    ['Inicial', data.nino.inicial],
                    ['Edad', `${data.nino.edad} años`],
                    ['Curso', data.nino.curso ?? 'Sin curso registrado'],
                    ['Equipo', equipoTexto(data.nino.equipo)],
                  ] as [string, string][]
                ).map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-muted">{k}</dt>
                    <dd className="font-bold break-all">{v}</dd>
                  </div>
                ))}
              </dl>
            </Card>
            <div className="flex flex-col gap-3">
              <Button variant="secondary" onClick={() => setDialogo('editar')}>
                Editar ficha
              </Button>
              <Button onClick={() => setDialogo('vincular')}>Vincular persona</Button>
            </div>
          </div>

          <section aria-labelledby="vinculos">
            <TituloSeccion id="vinculos">Personas vinculadas</TituloSeccion>
            {!data.vinculos.length ? (
              <Card>
                <p className="text-[15px] leading-[1.5] text-muted">
                  Todavía no hay vínculos. Empiece por la madre, el padre o la persona cuidadora que representa legalmente al niño o niña.
                </p>
              </Card>
            ) : (
              <ul className="flex flex-col gap-2.5">
                {data.vinculos.map((v) => (
                  <li key={v.usuarioId} className={`flex items-center gap-3 rounded-card bg-white p-4 ${v.vigente ? '' : 'opacity-60'}`}>
                    <Avatar initials={v.iniciales} size={40} />
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-bold">
                        {v.nombre} <span className="font-normal text-muted">· {nombreRol(v.rol)}</span>
                      </p>
                      <p className="text-[13px] text-muted">
                        {v.email}
                        {v.parentesco ? ` · ${v.parentesco}` : ''}
                      </p>
                      <span className="mt-1 flex flex-wrap gap-1.5">
                        {v.esRepresentante && <Chip tone="success">Representante legal</Chip>}
                        {!v.vigente && <Chip tone="neutral">Vínculo inactivo</Chip>}
                      </span>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => setQuitar(v)}>
                      Quitar
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="consentimientos">
            <div className="flex items-center justify-between gap-3">
              <TituloSeccion id="consentimientos">Consentimientos</TituloSeccion>
              <Button variant="secondary" size="sm" onClick={() => setDialogo('consentimiento')} disabled={!profesionales.length}>
                Registrar consentimiento
              </Button>
            </div>
            <p className="mb-2 text-[13px] leading-[1.5] text-muted">
              Registre el consentimiento informado que la familia firmó. Sin consentimiento vigente, el equipo, la escuela o salud no pueden ver la información.
            </p>
            {!data.consentimientos.length ? (
              <Card>
                <p className="text-[15px] text-muted">Aún no hay consentimientos registrados para esta ficha.</p>
              </Card>
            ) : (
              <ul className="flex flex-col gap-2.5">
                {data.consentimientos.map((c) => {
                  const estado = estadoConsentimiento(c)
                  return (
                    <li key={c.id} className="rounded-card bg-white p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[15px] font-bold">
                            {ACTOR_NOMBRE[c.actor]}
                            {c.usuarioNombre ? ` · ${c.usuarioNombre}` : c.especialidad ? ` · ${c.especialidad}` : ' · Sin persona asignada'}
                          </p>
                          <p className="mt-0.5 text-[13px] leading-[1.45] text-muted">{c.alcance}</p>
                          <p className="mt-1 text-[12px] text-muted">
                            {c.otorgadoEn ? `Otorgado el ${c.otorgadoEn}` : 'Pendiente de autorización'}
                            {c.vigenteHasta ? ` · Vence el ${c.vigenteHasta}` : ' · Sin vencimiento'}
                            {c.revocadoEn ? ` · Revocado el ${c.revocadoEn}` : ''}
                          </p>
                        </div>
                        <Chip tone={estado.tone}>{estado.texto}</Chip>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button variant={c.otorgadoEn && !c.revocadoEn ? 'dangerSoft' : 'secondary'} size="sm" onClick={() => void accionConsentimiento(c)} disabled={revocar.isPending || autorizar.isPending}>
                          {c.otorgadoEn && !c.revocadoEn ? (revocar.isPending ? 'Revocando…' : 'Revocar') : 'Autorizar'}
                        </Button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          <Dialog abierto={dialogo === 'editar'} onCerrar={() => setDialogo(null)} titulo={`Editar ficha de ${data.nino.inicial}`}>
            <EditarNinoForm
              nino={data.nino}
              onListo={() => {
                setDialogo(null)
                setAviso('Ficha actualizada.')
              }}
            />
          </Dialog>
          <Dialog abierto={dialogo === 'vincular'} onCerrar={() => setDialogo(null)} titulo="Vincular una persona">
            <VincularForm
              ninoId={id}
              yaVinculados={vigentes.map((v) => v.usuarioId)}
              onListo={() => {
                setDialogo(null)
                setAviso('Persona vinculada. Si es del equipo, escuela o salud, registre ahora su consentimiento.')
              }}
            />
          </Dialog>
          <Dialog abierto={dialogo === 'consentimiento'} onCerrar={() => setDialogo(null)} titulo="Registrar consentimiento">
            <ConsentimientoForm
              ninoId={id}
              profesionales={profesionales}
              consentimientos={data.consentimientos}
              onListo={() => {
                setDialogo(null)
                setAviso('Consentimiento registrado y autorizado.')
              }}
            />
          </Dialog>
          <Dialog abierto={!!quitar} onCerrar={() => setQuitar(null)} titulo={quitar ? `¿Quitar el vínculo de ${quitar.nombre}?` : 'Quitar vínculo'} variante="centrado">
            <p className="mt-2 text-[15px] leading-[1.45] text-muted">
              La persona dejará de ver la información de esta ficha y sus consentimientos vigentes quedarán revocados. Los registros clínicos se conservan.
            </p>
            <div className="mt-5 flex flex-col gap-2.5">
              <Button variant="danger" onClick={() => void quitarVinculo()} disabled={desvincular.isPending}>
                {desvincular.isPending ? 'Quitando…' : 'Quitar vínculo'}
              </Button>
              <Button variant="secondary" onClick={() => setQuitar(null)}>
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

function EditarNinoForm({ nino, onListo }: { nino: FilaNinoAdmin; onListo: () => void }) {
  const actualizar = useActualizarNino(nino.id)
  const [equipo, setEquipo] = useState<Disciplina[]>(nino.equipo)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const inicial = String(f.get('inicial') ?? '').trim()
    const edad = Number(f.get('edad'))
    const curso = String(f.get('curso') ?? '').trim()
    if (!inicial) return setError('Escriba la inicial del niño o niña.')
    if (!Number.isInteger(edad) || edad < 0 || edad > 18) return setError('Escriba una edad entre 0 y 18.')
    const datos: DatosNinoCambio = { inicial, edad, curso: curso || undefined, equipo }
    setError(null)
    try {
      await actualizar.mutateAsync(datos)
      onListo()
    } catch {
      setError('No pudimos guardar la ficha. Intente de nuevo.')
    }
  }

  return (
    <form onSubmit={onSubmit} className="mt-4 flex flex-col gap-4">
      <TextField label="Código de ficha" value={nino.codigo} readOnly disabled />
      <TextField label="Inicial" name="inicial" defaultValue={nino.inicial} required />
      <TextField label="Edad" name="edad" type="number" min={0} max={18} defaultValue={nino.edad} required />
      <TextField label="Curso" name="curso" defaultValue={nino.curso ?? ''} placeholder="3° básico" />
      <EquipoField valor={equipo} onCambiar={setEquipo} />
      {error && <Aviso tono="error">{error}</Aviso>}
      <Button type="submit" block disabled={actualizar.isPending}>
        {actualizar.isPending ? 'Guardando…' : 'Guardar ficha'}
      </Button>
    </form>
  )
}

function VincularForm({
  ninoId,
  yaVinculados,
  onListo,
}: {
  ninoId: string
  yaVinculados: string[]
  onListo: () => void
}) {
  const { data } = usePersonas()
  const vincular = useVincular(ninoId)
  const [usuarioId, setUsuarioId] = useState('')
  const [error, setError] = useState<string | null>(null)
  const personas = (data?.filas ?? []).filter((p) => p.rol !== 'admin' && p.activo)
  const elegida = personas.find((p) => p.id === usuarioId)
  const esCuidador = elegida?.rol === 'cuidador'

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!usuarioId) return setError('Elija a la persona que quiere vincular.')
    const f = new FormData(e.currentTarget)
    const parentesco = String(f.get('parentesco') ?? '').trim()
    const esRepresentante = esCuidador && f.get('representante') === 'on'
    setError(null)
    try {
      await vincular.mutateAsync({ usuarioId, parentesco: parentesco || undefined, esRepresentante })
      onListo()
    } catch {
      setError('No pudimos vincular a la persona. Intente de nuevo.')
    }
  }

  return (
    <form onSubmit={onSubmit} className="mt-4 flex flex-col gap-4">
      <SelectField label="Persona" name="usuario" value={usuarioId} onChange={(e) => setUsuarioId(e.target.value)} required>
        <option value="" disabled>
          Elegir persona
        </option>
        {personas.map((p) => (
          <option key={p.id} value={p.id}>
            {p.nombre} · {nombreRol(p.rol)}
            {yaVinculados.includes(p.id) ? ' (ya vinculada)' : ''}
          </option>
        ))}
      </SelectField>
      {esCuidador && (
        <>
          <TextField label="Parentesco" name="parentesco" placeholder="Madre, padre, abuela…" />
          <label className="flex items-start gap-2.5 text-[14px] leading-[1.45]">
            <input type="checkbox" name="representante" className="mt-0.5 size-4 accent-primary" />
            <span>Es representante legal y puede administrar los consentimientos de la familia.</span>
          </label>
        </>
      )}
      <Aviso>
        {esCuidador
          ? 'El vínculo con la persona cuidadora no requiere consentimiento: su acceso nace del vínculo vigente.'
          : 'Después de vincular a un profesional, registre el consentimiento informado para que pueda ver la información.'}
      </Aviso>
      {error && <Aviso tono="error">{error}</Aviso>}
      <Button type="submit" block disabled={vincular.isPending}>
        {vincular.isPending ? 'Vinculando…' : 'Vincular'}
      </Button>
    </form>
  )
}

function ConsentimientoForm({
  ninoId,
  profesionales,
  consentimientos,
  onListo,
}: {
  ninoId: string
  profesionales: FilaVinculoAdmin[]
  consentimientos: FilaConsentimientoAdmin[]
  onListo: () => void
}) {
  const otorgar = useOtorgarConsentimiento(ninoId)
  const [usuarioId, setUsuarioId] = useState('')
  const [error, setError] = useState<string | null>(null)
  const elegida = profesionales.find((p) => p.usuarioId === usuarioId)
  const actor = elegida ? ACTOR_DE[elegida.rol] : undefined
  const pendientes = profesionales.filter(
    (p) => !consentimientos.some((c) => c.usuarioId === p.usuarioId && c.otorgadoEn && !c.revocadoEn),
  )
  const opciones = pendientes.length ? pendientes : profesionales

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!usuarioId || !actor) return setError('Elija a la persona del equipo, escuela o salud.')
    const f = new FormData(e.currentTarget)
    const alcance = String(f.get('alcance') ?? '').trim()
    const vigenteHasta = String(f.get('vigenteHasta') ?? '').trim()
    if (alcance.length < 5) return setError('Escriba qué podrá ver la persona.')
    const datos: DatosConsentimiento = { actor, usuarioId, alcance, ...(vigenteHasta ? { vigenteHasta } : {}) }
    setError(null)
    try {
      await otorgar.mutateAsync(datos)
      onListo()
    } catch {
      setError('No pudimos registrar el consentimiento. Intente de nuevo.')
    }
  }

  return (
    <form onSubmit={onSubmit} className="mt-4 flex flex-col gap-4">
      <SelectField label="Persona" name="usuario" value={usuarioId} onChange={(e) => setUsuarioId(e.target.value)} required>
        <option value="" disabled>
          Elegir persona vinculada
        </option>
        {opciones.map((p) => (
          <option key={p.usuarioId} value={p.usuarioId}>
            {p.nombre} · {nombreRol(p.rol)}
          </option>
        ))}
      </SelectField>
      {actor && <Aviso>Registrará el permiso de «{ACTOR_NOMBRE[actor]}». {ALCANCE[actor]}</Aviso>}
      <TextField label="Qué podrá ver" name="alcance" defaultValue={actor ? ALCANCE[actor] : ''} key={actor ?? 'sin-actor'} required />
      <TextField label="Vence el (opcional)" name="vigenteHasta" type="date" hint="Sin fecha, el consentimiento no vence." />
      {error && <Aviso tono="error">{error}</Aviso>}
      <Button type="submit" block disabled={otorgar.isPending}>
        {otorgar.isPending ? 'Registrando…' : 'Registrar y autorizar'}
      </Button>
    </form>
  )
}
