import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { ChevronDown, CircleHelp, MessageSquareText, Phone, TriangleAlert } from 'lucide-react'
import { api, MAX_DUDA } from '@/api/client'
import type { TemaDuda } from '@/api/types'
import { CANALES_URGENCIA, HORARIO_FUNDACION, TELEFONO_FUNDACION } from '@/app/contacto'
import { Aviso } from '@/components/ui/Aviso'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Eyebrow } from '@/components/ui/Card'
import { ListRow } from '@/components/ui/ListRow'
import { TextArea } from '@/components/ui/TextField'
import { useMutation } from '@tanstack/react-query'
import { EncabezadoFamilia, COLUMNA_ANGOSTA } from './comunes'
import { useEnviarDuda, useInicio } from './consultas'
import { dudaSchema } from './esquemas'
import { conPunto, familiaDe } from './textos'

/** "Familia de T." mientras se usa el inicio ya cargado. */
function useEyebrow() {
  const { data } = useInicio()
  return data ? familiaDe(data.nino.inicial) : ' '
}

/** B16 — Ayuda: urgencia, hablar con el equipo y uso de NeuroRed (Figma 4:4552 / 10:17355). */
export function AyudaPage() {
  const eyebrow = useEyebrow()
  const { data } = useInicio()
  const inicial = data?.nino.inicial ?? 'su hijo o hija'
  return (
    <div className="md:max-w-[720px]">
      <EncabezadoFamilia back="/familia" eyebrow={eyebrow} title="Ayuda" />
      <section aria-labelledby="urgencia" className="rounded-card border border-danger/25 bg-danger-soft p-4">
        <h2 id="urgencia" className="text-[16px] font-bold">
          ¿Es una urgencia o una crisis?
        </h2>
        <p className="mt-0.5 text-[14px] leading-[1.45]">
          Si {inicial} o alguien de la familia corre peligro, busque ayuda de inmediato.
        </p>
        <ButtonLink to="/familia/ayuda/ahora" variant="danger" block className="mt-3" icon={<TriangleAlert className="size-5" aria-hidden />}>
          Necesito ayuda ahora
        </ButtonLink>
      </section>

      <Seccion titulo="Hablar con el equipo">
        <ListRow
          to="/familia/ayuda/duda"
          icon={<MessageSquareText className="size-5" strokeWidth={1.8} aria-hidden />}
          title="Escribir una duda a la terapeuta"
          detail="Le responde en horario de la fundación"
        />
        <ListRow
          to={`tel:${TELEFONO_FUNDACION.replace(/\s/g, '')}`}
          icon={<Phone className="size-5" strokeWidth={1.8} aria-hidden />}
          title="Llamar a la fundación"
          detail={HORARIO_FUNDACION}
        />
      </Seccion>

      <Seccion titulo="Uso de NeuroRed">
        <ListRow to="/familia/ayuda/preguntas" icon={<CircleHelp className="size-5" strokeWidth={1.8} aria-hidden />} title="Preguntas frecuentes" />
        <ListRow
          to="/familia/ayuda/preguntas#resultado"
          icon={<CircleHelp className="size-5" strokeWidth={1.8} aria-hidden />}
          title="Cómo marcar el resultado de una tarea"
        />
      </Seccion>
    </div>
  )
}

function Seccion({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="mt-5">
      <Eyebrow className="mb-2">
        <span role="heading" aria-level={2}>
          {titulo}
        </span>
      </Eyebrow>
      <div className="flex flex-col gap-3">{children}</div>
    </section>
  )
}

/** B17 — Ayuda ahora: avisa a la terapeuta y muestra los canales de emergencia (Figma 4:3891 / 10:17263). */
export function AyudaAhoraPage() {
  const eyebrow = useEyebrow()
  const { data } = useInicio()
  const aviso = useMutation({ mutationFn: api.familia.pedirAyudaUrgente })
  const { mutate } = aviso
  const enviado = useRef(false)

  useEffect(() => {
    // Una sola vez al abrir la pantalla (el modo estricto de React monta dos veces en desarrollo).
    if (enviado.current) return
    enviado.current = true
    mutate()
  }, [mutate])

  return (
    <div className="md:max-w-[720px]">
      <EncabezadoFamilia back="/familia/ayuda" eyebrow={eyebrow} title="Ayuda ahora" />
      {aviso.isError ? (
        <Aviso tono="error" titulo="No pudimos avisar a la terapeuta">
          Llame directamente a uno de los números de abajo.
        </Aviso>
      ) : aviso.isSuccess ? (
        <Aviso tono="exito">
          {conPunto(`Ya avisamos a la terapeuta de ${data?.nino.inicial ?? 'su hijo o hija'}`)} Le contactará lo antes posible.
        </Aviso>
      ) : (
        <Aviso>Avisando a la terapeuta…</Aviso>
      )}

      <p className="mt-4 text-[15px] leading-[1.45] font-bold">NeuroRed no puede atender emergencias. Use estos canales:</p>
      <ul className="mt-3 flex flex-col gap-3">
        {CANALES_URGENCIA.map((c) => (
          <li key={c.nombre} className="flex items-center gap-3 rounded-card bg-white p-4">
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] leading-snug font-bold">{c.nombre}</span>
              <span className="block text-[12px] text-muted">{c.detalle}</span>
            </span>
            <a
              href={`tel:${c.tel}`}
              aria-label={`Llamar: ${c.nombre}`}
              className="inline-flex min-h-10 shrink-0 items-center rounded-full bg-primary px-4 text-[14px] font-bold text-white hover:bg-primary-strong"
            >
              Llamar
            </a>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[12px] leading-[1.5] text-muted">
        Números de referencia: confirmar con la fundación antes del piloto.
      </p>
    </div>
  )
}

const TEMAS: { valor: TemaDuda; texto: string }[] = [
  { valor: 'tarea', texto: 'La tarea de hoy' },
  { valor: 'informe', texto: 'El informe' },
  { valor: 'otro', texto: 'Otra cosa' },
]

/** B18 — Escribir al equipo (Figma 4:3834 / 10:17466). */
export function DudaPage() {
  const eyebrow = useEyebrow()
  const enviar = useEnviarDuda()
  const [texto, setTexto] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const v = dudaSchema.safeParse({ tema: new FormData(e.currentTarget).get('tema'), texto })
    if (!v.success) {
      setError(v.error.issues[0]?.message ?? 'Revise su mensaje.')
      return
    }
    setError(null)
    try {
      await enviar.mutateAsync(v.data)
    } catch {
      setError('No pudimos enviar su duda. Revise su conexión e intente de nuevo; su texto no se borró.')
    }
  }

  if (enviar.isSuccess) {
    return (
      <div className={COLUMNA_ANGOSTA}>
        <EncabezadoFamilia back="/familia/ayuda" eyebrow={eyebrow} title="Escribir al equipo" />
        <Aviso tono="exito" titulo="Enviamos su duda">
          Le llega a la terapeuta responsable. Le responderá en horario de la fundación.
        </Aviso>
        <ButtonLink to="/familia" block className="mt-4">
          Volver al inicio
        </ButtonLink>
      </div>
    )
  }

  return (
    <div className={COLUMNA_ANGOSTA}>
      <EncabezadoFamilia back="/familia/ayuda" eyebrow={eyebrow} title="Escribir al equipo">
        Su mensaje le llega a la terapeuta responsable. No es un chat: le responderá en horario de la fundación.
      </EncabezadoFamilia>
      <form onSubmit={onSubmit} className="flex flex-col gap-[14px]" noValidate>
        <div className="flex flex-col gap-1">
          <label htmlFor="tema-duda" className="text-[13px] font-bold">
            Sobre qué es su duda
          </label>
          <div className="relative">
            <select
              id="tema-duda"
              name="tema"
              defaultValue="tarea"
              className="h-[52px] w-full appearance-none rounded-control border-[1.2px] border-field bg-white px-[14px] pr-10 text-[15px] focus:border-primary focus:ring-2 focus:ring-primary/25 focus:outline-none"
            >
              {TEMAS.map((t) => (
                <option key={t.valor} value={t.valor}>
                  {t.texto}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute top-1/2 right-4 size-5 -translate-y-1/2 text-muted" aria-hidden />
          </div>
        </div>
        <TextArea
          label="Su duda"
          name="texto"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          maxLength={MAX_DUDA}
          rows={4}
          hint={`${texto.length}/${MAX_DUDA}`}
          error={error ?? undefined}
        />
        <Button type="submit" block disabled={enviar.isPending}>
          {enviar.isPending ? 'Enviando…' : 'Enviar'}
        </Button>
      </form>
      <Aviso tono="alerta" className="mt-4">
        Si es una urgencia, no espere la respuesta: use{' '}
        <Link to="/familia/ayuda/ahora" className="font-bold underline underline-offset-2">
          "Necesito ayuda ahora"
        </Link>
        .
      </Aviso>
    </div>
  )
}

const PREGUNTAS: { id?: string; p: string; r: string }[] = [
  {
    p: '¿Qué es NeuroRed?',
    r: 'Es la plataforma de la fundación que une a la familia, la escuela y el equipo de salud en torno a un plan único para cada niño o niña. Todo lo que ve fue aprobado por su terapeuta.',
  },
  {
    p: '¿De dónde salen las tareas para la casa?',
    r: 'Las propone el equipo después de cada sesión y la terapeuta las aprueba. Nunca son más de 3 por semana ni duran más de 15 minutos.',
  },
  {
    id: 'resultado',
    p: '¿Cómo marco el resultado de una tarea?',
    r: 'Abra la tarea de hoy y, después de hacerla, toque "Funcionó", "No funcionó" o "No pude hacerla". Puede contar algo más si quiere. No hay respuestas malas: todo ayuda al equipo.',
  },
  {
    p: '¿Quién puede ver la información de mi hijo o hija?',
    r: 'Solo las personas que usted autorizó. Puede revisar y revocar los permisos en Mi cuenta, en Consentimientos.',
  },
  {
    p: '¿Qué hago si no tengo internet?',
    r: 'Si no hay conexión al guardar un registro, puede elegir "Guardar más tarde": queda en su teléfono y se envía solo cuando vuelva la conexión.',
  },
]

/** Preguntas frecuentes (sin pantalla propia en el Figma; mismo estilo que Ayuda). */
export function PreguntasPage() {
  const eyebrow = useEyebrow()
  return (
    <div className="md:max-w-[720px]">
      <EncabezadoFamilia back="/familia/ayuda" eyebrow={eyebrow} title="Preguntas frecuentes" />
      <div className="flex flex-col gap-3">
        {PREGUNTAS.map((q) => (
          <details
            key={q.p}
            id={q.id}
            open={typeof window !== 'undefined' && !!q.id && window.location.hash === `#${q.id}`}
            className="group rounded-card bg-white p-4"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-[16px] font-bold">
              {q.p}
              <ChevronDown className="size-5 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <p className="mt-2 text-[15px] leading-[1.45]">{q.r}</p>
          </details>
        ))}
      </div>
    </div>
  )
}
