import { useState, type FormEvent } from 'react'
import { ApiError } from '@/api/errors'
import { Aviso } from '@/components/ui/Aviso'
import { Button, ButtonLink } from '@/components/ui/Button'
import { SkeletonCards } from '@/components/ui/Skeleton'
import { cx } from '@/lib/cx'
import { EncabezadoFamilia, COLUMNA_ANGOSTA } from './comunes'
import { useInicio, useResponderEncuesta } from './consultas'
import { familiaDe } from './textos'

type Puntaje = 1 | 2 | 3 | 4 | 5
const PUNTAJES: Puntaje[] = [1, 2, 3, 4, 5]

const PREGUNTAS = {
  comprension: {
    titulo: (inicial: string) => `¿Cuánto entiende lo que se está trabajando con ${inicial}?`,
    extremos: ['Muy poco', 'Muy bien'],
  },
  carga: {
    titulo: () => '¿Cuánto le cuesta hoy el cuidado y las tareas en casa?',
    extremos: ['Poco', 'Mucho'],
  },
} as const

type Campo = keyof typeof PREGUNTAS

const yaRespondida = (e: unknown) => e instanceof ApiError && e.detalle?.codigo === 'ya_decidida'

/**
 * Encuesta breve de la familia: dos preguntas de 1 a 5, una vez al mes. Alimenta los indicadores de
 * comprensión y carga que administración ve solo como cifras sumadas de muchas familias.
 */
export function EncuestaPage() {
  const { data, isPending } = useInicio()
  const inicial = data?.nino.inicial ?? 'su hijo o hija'
  const eyebrow = data ? familiaDe(data.nino.inicial) : ' '
  const responder = useResponderEncuesta()
  const [valores, setValores] = useState<Partial<Record<Campo, Puntaje>>>({})
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const { comprension, carga } = valores
    if (!comprension || !carga) return setError('Elija una opción en cada pregunta.')
    setError(null)
    try {
      await responder.mutateAsync({ comprension, carga })
    } catch (err) {
      if (!yaRespondida(err)) setError('No pudimos enviar sus respuestas. Revise su conexión e intente de nuevo.')
    }
  }

  if (isPending) {
    return (
      <div className={COLUMNA_ANGOSTA}>
        <EncabezadoFamilia back="/familia" eyebrow={eyebrow} title="¿Cómo va el proceso?" />
        <SkeletonCards />
      </div>
    )
  }
  // Abierta desde un enlace o el historial cuando ya no toca: se dice de entrada, sin mostrar las preguntas.
  const noToca = !responder.isSuccess && data !== undefined && !data.encuestaPendiente
  if (noToca && data.vacio) {
    return (
      <div className={COLUMNA_ANGOSTA}>
        <EncabezadoFamilia back="/familia" eyebrow={eyebrow} title="¿Cómo va el proceso?" />
        <Aviso titulo="Todavía no hay preguntas">
          Le preguntaremos cómo va cuando su terapeuta apruebe lo primero para hacer en casa.
        </Aviso>
        <ButtonLink to="/familia" block className="mt-4">
          Volver al inicio
        </ButtonLink>
      </div>
    )
  }
  const terminado = responder.isSuccess || noToca || yaRespondida(responder.error)
  if (terminado) {
    return (
      <div className={COLUMNA_ANGOSTA}>
        <EncabezadoFamilia back="/familia" eyebrow={eyebrow} title="¿Cómo va el proceso?" />
        <Aviso tono="exito" titulo={responder.isSuccess ? 'Gracias por responder' : 'Ya respondió este mes'}>
          Le volveremos a preguntar en un mes.
        </Aviso>
        <ButtonLink to="/familia" block className="mt-4">
          Volver al inicio
        </ButtonLink>
      </div>
    )
  }

  return (
    <div className={COLUMNA_ANGOSTA}>
      <EncabezadoFamilia back="/familia" eyebrow={eyebrow} title="¿Cómo va el proceso?">
        Dos preguntas, menos de un minuto. Nadie del equipo ve sus respuestas una por una: la fundación solo ve cifras
        sumadas de muchas familias, para mejorar el acompañamiento.
      </EncabezadoFamilia>
      <form onSubmit={onSubmit} className="flex flex-col gap-6" noValidate>
        {(Object.keys(PREGUNTAS) as Campo[]).map((campo) => (
          <Pregunta
            key={campo}
            campo={campo}
            titulo={PREGUNTAS[campo].titulo(inicial)}
            extremos={PREGUNTAS[campo].extremos}
            valor={valores[campo]}
            alElegir={(v) => {
              setValores((x) => ({ ...x, [campo]: v }))
              setError(null)
            }}
          />
        ))}
        {error && (
          <p role="alert" className="text-[13px] text-danger">
            {error}
          </p>
        )}
        <Button type="submit" block disabled={responder.isPending}>
          {responder.isPending ? 'Enviando…' : 'Enviar respuestas'}
        </Button>
      </form>
    </div>
  )
}

function Pregunta({
  campo,
  titulo,
  extremos,
  valor,
  alElegir,
}: {
  campo: Campo
  titulo: string
  extremos: readonly [string, string]
  valor?: Puntaje
  alElegir: (v: Puntaje) => void
}) {
  const ayuda = `ayuda-${campo}`
  return (
    <fieldset aria-describedby={ayuda}>
      <legend className="mb-1 text-[16px] font-bold">{titulo}</legend>
      <p id={ayuda} className="mb-3 text-[13px] text-muted">
        1 es {extremos[0].toLowerCase()} y 5 es {extremos[1].toLowerCase()}.
      </p>
      <div className="grid grid-cols-5 gap-2">
        {PUNTAJES.map((n) => (
          <label
            key={n}
            className={cx(
              'flex h-[52px] cursor-pointer items-center justify-center rounded-control border-[1.2px] text-[18px] font-bold transition-colors',
              'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary/40',
              valor === n ? 'border-primary bg-primary text-white' : 'border-field bg-white text-ink hover:bg-primary-soft',
            )}
          >
            <input
              type="radio"
              name={campo}
              value={n}
              checked={valor === n}
              onChange={() => alElegir(n)}
              className="sr-only"
              aria-label={n === 1 ? `1, ${extremos[0].toLowerCase()}` : n === 5 ? `5, ${extremos[1].toLowerCase()}` : String(n)}
            />
            {n}
          </label>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[12px] text-muted" aria-hidden>
        <span>{extremos[0]}</span>
        <span>{extremos[1]}</span>
      </div>
    </fieldset>
  )
}
