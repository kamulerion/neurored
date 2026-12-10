import { useState, type FormEvent, type ReactNode } from 'react'
import { useParams } from 'react-router'
import { Check, Minus, X } from 'lucide-react'
import { MAX_OBSERVACION, type DetalleTarea, type RegistroGuardado } from '@/api/client'
import type { ResultadoTarea } from '@/api/types'
import { Aviso } from '@/components/ui/Aviso'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Card, Eyebrow } from '@/components/ui/Card'
import { IconoCirculo } from '@/components/ui/misc'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { SkeletonCards } from '@/components/ui/Skeleton'
import { TextArea } from '@/components/ui/TextField'
import { useUsuario } from '@/features/auth/useAuth'
import { cx } from '@/lib/cx'
import { fmtCorto, fmtDiaLargo, hoyISO } from '@/lib/fechas'
import { Acompanante } from './Acompanante'
import { EncabezadoFamilia, ErrorCarga, TerminoBoton, COLUMNA_ANGOSTA } from './comunes'
import { useRegistrarTarea, useTarea } from './consultas'
import { registroTareaSchema } from './esquemas'
import { guardarPendiente } from './pendientes'
import { minutos, RESULTADO } from './textos'

type Paso =
  | { tipo: 'elegir' }
  | { tipo: 'comentar'; resultado: ResultadoTarea }
  | { tipo: 'guardado'; datos: RegistroGuardado }
  | { tipo: 'sin_red'; resultado: ResultadoTarea; observacion?: string }
  | { tipo: 'mas_tarde' }

/**
 * B06 — Detalle de la tarea; B07 — comentario opcional; B08 — registro guardado;
 * B09 — error al guardar. Figma 4:3318, 4:3392, 4:3463, 4:3516.
 */
export function TareaPage() {
  const { id = '' } = useParams()
  const { data, isPending, error, refetch } = useTarea(id)
  const [paso, setPaso] = useState<Paso>({ tipo: 'elegir' })

  if (paso.tipo === 'guardado' && data) return <RegistroGuardadoVista datos={paso.datos} tarea={data} />

  return (
    <div className="md:max-w-[720px]">
      <EncabezadoFamilia
        back="/familia/tareas"
        eyebrow={data?.esDeHoy ? 'Tarea de hoy' : 'Tarea para la casa'}
        title={data?.tarea.titulo ?? ' '}
      />
      {isPending ? (
        <SkeletonCards lineas={[4, 3]} />
      ) : error ? (
        <ErrorCarga error={error} reintentar={refetch} />
      ) : (
        <>
          <ul className="-mt-1 mb-3 flex flex-wrap gap-2" aria-label="Resumen de la tarea">
            <Pastilla>{minutos(data.tarea.duracionMin)}</Pastilla>
            <Pastilla>
              {data.tarea.materiales.length === 0
                ? 'Sin materiales'
                : `${data.tarea.materiales.length} ${data.tarea.materiales.length === 1 ? 'material' : 'materiales'}`}
            </Pastilla>
            <Pastilla>{data.tarea.diasPorSemana} días</Pastilla>
          </ul>

          <div className="flex flex-col gap-3 md:grid md:grid-cols-2">
            <Card>
              <h2 className="text-[16px] font-bold">Qué hacer</h2>
              <ol className="text-[16px] leading-[1.45]">
                {data.tarea.pasos.map((p, i) => (
                  <li key={i}>
                    {i + 1}. {p}
                  </li>
                ))}
              </ol>
              {data.tarea.materiales.length > 0 && (
                <p className="mt-2 text-[14px] text-muted">Necesita: {data.tarea.materiales.join(', ')}.</p>
              )}
            </Card>
            <Card>
              <h2 className="text-[16px] font-bold">Por qué sirve</h2>
              <p className="text-[16px] leading-[1.45]">{data.tarea.proposito}</p>
              {data.terminos.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {data.terminos.map((t) => (
                    <TerminoBoton key={t.id} id={t.id}>
                      ¿Qué es {t.termino.toLowerCase()}?
                    </TerminoBoton>
                  ))}
                </div>
              )}
            </Card>
          </div>
          <p className="mt-4 text-[12px] text-muted">
            Aprobada por {data.aprobadaPor} el {fmtCorto(data.tarea.aprobadaEn)}.
          </p>

          {(data.esDeHoy || data.registroHoy) && (
            <Registro data={data} paso={paso} setPaso={setPaso} />
          )}

          {data.tarea.activa && paso.tipo === 'elegir' && <Acompanante tarea={data.tarea} terapeuta={data.aprobadaPor} />}
        </>
      )}
    </div>
  )
}

function Pastilla({ children }: { children: ReactNode }) {
  return (
    <li className="inline-flex h-7 items-center rounded-full bg-primary-soft px-3 text-[12px] font-bold text-primary-strong">
      {children}
    </li>
  )
}

const BOTONES: Record<ResultadoTarea, { clase: string; Icono: typeof Check; texto: string }> = {
  funciono: { clase: 'bg-linear-to-r from-[#3c8d63] to-success-strong hover:brightness-95', Icono: Check, texto: 'Funcionó' },
  no_funciono: { clase: 'bg-[#b5491f] hover:bg-[#9c3f1b]', Icono: X, texto: 'No funcionó' },
  no_pude: { clase: 'bg-neutral hover:bg-[#44505c]', Icono: Minus, texto: 'No pude hacerla' },
}

function Registro({
  data,
  paso,
  setPaso,
}: {
  data: DetalleTarea
  paso: Paso
  setPaso: (p: Paso) => void
}) {
  const registrar = useRegistrarTarea(data.tarea.id)
  const [observacion, setObservacion] = useState('')
  const [errorTexto, setErrorTexto] = useState<string | null>(null)

  async function guardar(resultado: ResultadoTarea, obs?: string) {
    const v = registroTareaSchema.safeParse({ resultado, observacion: obs })
    if (!v.success) {
      setErrorTexto(v.error.issues[0]?.message ?? 'Revise el comentario.')
      return
    }
    setErrorTexto(null)
    try {
      const datos = await registrar.mutateAsync(v.data)
      setPaso({ tipo: 'guardado', datos })
    } catch {
      // Sin red u otro problema: la respuesta no se pierde (B09).
      setPaso({ tipo: 'sin_red', resultado, observacion: v.data.observacion })
    }
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (paso.tipo === 'comentar') void guardar(paso.resultado, observacion)
  }

  if (paso.tipo === 'mas_tarde') {
    return (
      <div className="mt-5 flex flex-col gap-3">
        <Aviso tono="alerta" titulo="Guardado en este dispositivo">
          Su respuesta se enviará sola cuando vuelva la conexión.
        </Aviso>
        <ButtonLink to="/familia" block>
          Volver al inicio
        </ButtonLink>
      </div>
    )
  }

  if (paso.tipo === 'sin_red') {
    return (
      <div className="mt-5 flex flex-col gap-3">
        <Aviso tono="error" titulo="Sin conexión">
          No pudimos guardar el registro. Intente nuevamente. Su respuesta no se perdió.
        </Aviso>
        <Button block disabled={registrar.isPending} onClick={() => void guardar(paso.resultado, paso.observacion)}>
          {registrar.isPending ? 'Reintentando…' : 'Reintentar'}
        </Button>
        <Button
          block
          variant="secondary"
          onClick={() => {
            guardarPendiente({ tareaId: data.tarea.id, resultado: paso.resultado, observacion: paso.observacion, fecha: hoyISO() })
            setPaso({ tipo: 'mas_tarde' })
          }}
        >
          Guardar más tarde
        </Button>
      </div>
    )
  }

  if (paso.tipo === 'comentar') {
    const { Icono } = BOTONES[paso.resultado]
    return (
      <section aria-labelledby="como-resulto" className="mt-5">
        <h2 id="como-resulto" className="mb-3 text-[20px] font-bold">
          ¿Cómo resultó hoy?
        </h2>
        <form onSubmit={onSubmit} className="flex flex-col gap-3 rounded-card bg-primary-soft p-4" noValidate>
          <p className="flex items-center gap-2 text-[16px] font-bold" role="status">
            <span className="flex size-6 items-center justify-center rounded-full bg-primary text-white">
              <Icono className="size-4" strokeWidth={2.5} aria-hidden />
            </span>
            Marcó: {RESULTADO[paso.resultado].texto}
          </p>
          <TextArea
            label="¿Quiere contar algo más? (opcional)"
            name="observacion"
            value={observacion}
            onChange={(e) => setObservacion(e.target.value)}
            maxLength={MAX_OBSERVACION}
            hint={`${observacion.length}/${MAX_OBSERVACION}`}
            error={errorTexto ?? undefined}
            rows={3}
          />
          <div className="grid grid-cols-2 gap-2">
            <Button variant="ghost" onClick={() => setPaso({ tipo: 'elegir' })}>
              Cambiar
            </Button>
            <Button type="submit" disabled={registrar.isPending}>
              {registrar.isPending ? 'Guardando…' : 'Guardar'}
            </Button>
          </div>
        </form>
      </section>
    )
  }

  return (
    <section aria-labelledby="como-resulto" className="mt-5">
      <h2 id="como-resulto" className="mb-3 text-[20px] font-bold">
        ¿Cómo resultó hoy?
      </h2>
      {data.registroHoy && (
        <Aviso tono="exito" className="mb-3">
          Hoy marcó: <strong>{RESULTADO[data.registroHoy.resultado].texto}</strong>. Puede cambiar su respuesta.
        </Aviso>
      )}
      <div className="flex flex-col gap-2.5 md:grid md:grid-cols-3">
        {(Object.keys(BOTONES) as ResultadoTarea[]).map((r) => {
          const { clase, Icono, texto } = BOTONES[r]
          return (
            <button
              key={r}
              type="button"
              onClick={() => {
                setObservacion(data.registroHoy?.resultado === r ? (data.registroHoy.observacion ?? '') : '')
                setPaso({ tipo: 'comentar', resultado: r })
              }}
              className={cx(
                'flex min-h-14 items-center justify-center gap-3 rounded-control px-4 text-[17px] font-bold text-white transition',
                clase,
              )}
            >
              <span className="flex size-7 items-center justify-center rounded-full bg-white/25">
                <Icono className="size-4" strokeWidth={3} aria-hidden />
              </span>
              {texto}
            </button>
          )
        })}
      </div>
      <p className="mt-3 text-[12px] leading-[1.5] text-muted">
        No hay respuestas malas: su registro ayuda al equipo a ajustar la próxima sesión.
      </p>
    </section>
  )
}

/** B08 — Registro guardado. */
function RegistroGuardadoVista({ datos, tarea }: { datos: RegistroGuardado; tarea: DetalleTarea }) {
  const usuario = useUsuario()
  return (
    <div className={COLUMNA_ANGOSTA}>
      <EncabezadoFamilia back="/familia/tareas" eyebrow="Tarea de hoy" title="Registro guardado" />
      <div className="flex flex-col items-center pt-6 text-center">
        <IconoCirculo tone="success">
          <Check className="size-[26px]" strokeWidth={2} />
        </IconoCirculo>
        <p role="status" className="mt-4 text-[20px] font-bold">
          ¡Gracias, {usuario.nombreCorto}!
        </p>
        <p className="mt-0.5 text-[15px] leading-[1.45]">
          Su registro llegó al equipo. {datos.terapeuta} lo verá antes de la próxima sesión
          {datos.proximaSesion ? ` del ${fmtDiaLargo(datos.proximaSesion)}` : ''}.
        </p>
      </div>
      <Card tone="soft" className="mt-6">
        <Eyebrow className="mb-2">Esta semana</Eyebrow>
        <ProgressBar value={datos.diasRegistrados} max={datos.diasPorSemana} label="Días registrados esta semana" />
        <p className="mt-2 text-[12px] text-muted">
          {tarea.tarea.titulo}: {datos.diasRegistrados} de {datos.diasPorSemana} días registrados
        </p>
      </Card>
      <div className="mt-4 flex flex-col gap-2.5">
        <ButtonLink to="/familia" block>
          Volver al inicio
        </ButtonLink>
        <ButtonLink to="/familia/tareas" variant="secondary" block>
          Ver mis registros
        </ButtonLink>
      </div>
    </div>
  )
}
