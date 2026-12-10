import { useState } from 'react'
import { Link } from 'react-router'
import { Inbox } from 'lucide-react'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Card, Eyebrow } from '@/components/ui/Card'
import { Chip } from '@/components/ui/Chip'
import { IconoCirculo } from '@/components/ui/misc'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { SkeletonCards } from '@/components/ui/Skeleton'
import ilustracionUrl from '@/assets/ilustracion-movimiento.svg'
import { useUsuario } from '@/features/auth/useAuth'
import { fmtCorto, fmtSesion } from '@/lib/fechas'
import { EncabezadoFamilia, ErrorCarga, TerminoBoton } from './comunes'
import { useInicio } from './consultas'
import { encuestaPospuesta, posponerEncuesta } from './encuestaPospuesta'
import { familiaDe, mayuscula } from './textos'

/** B01 — Inicio de la persona cuidadora; B02 — sin tareas ni informes; B03 — cargando. Figma 4:3092 / 10:16202. */
export function InicioPage() {
  const usuario = useUsuario()
  const { data, isPending, error, refetch } = useInicio()

  return (
    <>
      <EncabezadoFamilia eyebrow={data ? familiaDe(data.nino.inicial) : ' '} title={`Hola, ${usuario.nombreCorto}`} />
      {isPending ? (
        <SkeletonCards />
      ) : error ? (
        <ErrorCarga error={error} reintentar={refetch} />
      ) : data.vacio ? (
        <SinContenido />
      ) : (
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:gap-4">
          {/* En celular las tarjetas van en una columna (order); en escritorio, en dos columnas. */}
          <div className="contents md:flex md:min-w-0 md:flex-1 md:flex-col md:gap-4">
            <TarjetaTareaHoy tarea={data.tareaHoy} />
            {data.informe && <TarjetaInforme informe={data.informe} terminos={data.terminosInforme} />}
          </div>
          <div className="contents md:flex md:w-[300px] md:shrink-0 md:flex-col md:gap-4 lg:w-[340px]">
            {data.objetivo && (
              <Card className="order-2">
                <Eyebrow>Avance del objetivo</Eyebrow>
                <h2 className="mt-0.5 mb-2 text-[16px] font-bold">{data.objetivo.titulo}</h2>
                <ProgressBar value={data.objetivo.diasLogrados} max={data.objetivo.metaDias} label="Avance del objetivo" />
                <p className="mt-2 text-[12px] text-muted">
                  {data.objetivo.diasLogrados} de {data.objetivo.metaDias} días esta semana
                </p>
              </Card>
            )}
            {data.encuestaPendiente && <TarjetaEncuesta />}
            {data.capsula && (
              <Link
                to={`/familia/aprender/${data.capsula.id}`}
                className="order-4 block overflow-hidden rounded-card bg-primary-soft transition-colors hover:bg-[#dbe6f1]"
              >
                <img src={ilustracionUrl} alt="" width={320} height={170} className="hidden h-[150px] w-full object-cover md:block" />
                <span className="block p-4">
                  <Eyebrow>Para aprender · {data.capsula.duracionMin} min</Eyebrow>
                  <span className="mt-0.5 block text-[16px] leading-snug font-bold">{data.capsula.titulo}</span>
                </span>
              </Link>
            )}
            {data.proximaSesion && (
              <Card className="order-5 hidden md:block">
                <Eyebrow>Próxima sesión</Eyebrow>
                <p className="mt-0.5 text-[16px] font-bold">{fmtSesion(data.proximaSesion.inicio)}</p>
                <p className="text-[12px] text-muted">
                  {data.proximaSesion.disciplinaNombre} con {data.proximaSesion.terapeuta}
                </p>
              </Card>
            )}
          </div>
        </div>
      )}
    </>
  )
}

type Resumen = NonNullable<ReturnType<typeof useInicio>['data']>

function TarjetaTareaHoy({ tarea }: { tarea: Resumen['tareaHoy'] }) {
  if (!tarea) {
    return (
      <Card tone="soft" className="order-1 md:p-5">
        <Eyebrow>Tarea de hoy</Eyebrow>
        <h2 className="mt-0.5 text-[18px] font-bold md:text-[22px]">Hoy no tiene tareas pendientes</h2>
        <p className="text-[14px] text-muted">Buen trabajo. Puede revisar lo que registró esta semana.</p>
        <ButtonLink to="/familia/tareas" variant="ghost" className="mt-3 w-full md:w-auto">
          Ver todas las tareas
        </ButtonLink>
      </Card>
    )
  }
  const sinMateriales = tarea.materiales.length === 0 ? ' Sin materiales.' : ''
  return (
    <Card tone="soft" className="order-1 md:p-5">
      <Eyebrow>Tarea de hoy</Eyebrow>
      <h2 className="mt-0.5 text-[18px] font-bold md:text-[22px]">
        {tarea.titulo} · {tarea.duracionMin} min
      </h2>
      <p className="text-[14px] text-muted">
        {mayuscula(tarea.momento)}.<span className="hidden md:inline">{sinMateriales}</span>
      </p>
      <div className="mt-3 flex flex-col gap-2 md:flex-row">
        <ButtonLink to={`/familia/tareas/${tarea.id}`} className="w-full md:min-h-10 md:w-auto md:text-[14px]">
          Ver tarea de hoy
        </ButtonLink>
        <span className="hidden md:block">
          <ButtonLink to="/familia/tareas" variant="ghost" className="min-h-10 text-[14px]">
            Ver todas las tareas
          </ButtonLink>
        </span>
      </div>
    </Card>
  )
}

function TarjetaInforme({ informe, terminos }: { informe: NonNullable<Resumen['informe']>; terminos: Resumen['terminosInforme'] }) {
  return (
    <Card className="order-3 md:p-5">
      <div className="flex items-center justify-between gap-2">
        <Eyebrow>
          {informe.leidaPorFamilia ? 'Informe' : 'Nuevo'}
          <span className="hidden md:inline"> · {informe.titulo}</span>
        </Eyebrow>
        {informe.aprobadaEn && <Chip tone="success">Aprobado {fmtCorto(informe.aprobadaEn)}</Chip>}
      </div>
      <h2 className="mt-1 text-[16px] font-bold md:hidden">{informe.titulo}</h2>
      <p className="mt-0.5 text-[15px] leading-[1.45]">{informe.resumen}</p>
      {terminos.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {terminos.map((t, i) => (
            <span key={t.id} className={i > 0 ? 'hidden md:inline' : undefined}>
              <TerminoBoton id={t.id}>{i === 0 ? `¿Qué es ${t.termino.toLowerCase()}?` : t.termino}</TerminoBoton>
            </span>
          ))}
        </div>
      )}
      <ButtonLink to={`/familia/informes/${informe.id}`} variant="secondary" className="mt-3 w-full md:min-h-10 md:w-auto md:text-[14px]">
        Leer informe completo
      </ButtonLink>
    </Card>
  )
}

/** Invitación a la encuesta breve del mes; "Ahora no" la esconde 7 días en este dispositivo. */
function TarjetaEncuesta() {
  const [oculta, setOculta] = useState(encuestaPospuesta)
  if (oculta) return null
  return (
    <Card className="order-3">
      <Eyebrow>Dos preguntas · 1 min</Eyebrow>
      <h2 className="mt-0.5 text-[16px] font-bold">¿Cómo va el proceso?</h2>
      <p className="mt-0.5 text-[14px] text-muted">Su opinión ayuda a la fundación a mejorar el acompañamiento.</p>
      <div className="mt-3 flex gap-2">
        <ButtonLink to="/familia/encuesta" variant="secondary" className="min-h-10 flex-1 text-[14px]">
          Responder
        </ButtonLink>
        <Button
          variant="ghost"
          className="min-h-10 text-[14px]"
          onClick={() => {
            posponerEncuesta()
            setOculta(true)
          }}
        >
          Ahora no
        </Button>
      </div>
    </Card>
  )
}

function SinContenido() {
  return (
    <div className="flex flex-col items-center pt-14 text-center md:mx-auto md:max-w-[400px]">
      <IconoCirculo>
        <Inbox className="size-[26px]" strokeWidth={1.8} />
      </IconoCirculo>
      <h2 className="mt-4 text-[20px] font-bold">Aún no hay tareas ni informes</h2>
      <p className="mt-0.5 text-[15px] leading-[1.45] text-muted">
        Cuando su terapeuta apruebe la primera estrategia, aparecerá aquí lo que puede hacer en casa.
      </p>
      <ButtonLink to="/familia/ayuda/preguntas" variant="secondary" block className="mt-6">
        Conocer NeuroRed
      </ButtonLink>
    </div>
  )
}
