import { useEffect, useRef, useState, type FormEvent } from 'react'
import { MessageCircleQuestion } from 'lucide-react'
import { MAX_DUDA, MAX_PREGUNTA_ACOMPANANTE, MIN_PREGUNTA_ACOMPANANTE, type RespuestaAcompanante } from '@/api/client'
import type { TareaHogar } from '@/api/types'
import { Aviso } from '@/components/ui/Aviso'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { TextArea } from '@/components/ui/TextField'
import { useEnviarDuda, usePreguntarAcompanante } from './consultas'

/**
 * Agente Acompañante (HU05) en el detalle de la tarea: la persona cuidadora pregunta cómo aplicarla
 * en casa y recibe una respuesta basada solo en la tarea aprobada. Lo clínico o lo que no sabe lo
 * deriva a la terapeuta (con un botón para enviarle la pregunta) y lo urgente, a "Necesito ayuda ahora".
 */
export function Acompanante({ tarea, terapeuta }: { tarea: TareaHogar; terapeuta: string }) {
  const preguntar = usePreguntarAcompanante(tarea.id)
  const enviarDuda = useEnviarDuda()
  const [pregunta, setPregunta] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [hecha, setHecha] = useState<{ pregunta: string; r: RespuestaAcompanante } | null>(null)
  const [enviada, setEnviada] = useState(false)
  const [errorEnvio, setErrorEnvio] = useState(false)
  const respuestaRef = useRef<HTMLDivElement>(null)

  // La respuesta aparece bajo el formulario: se trae a la vista (sin animación si la persona la evita).
  useEffect(() => {
    if (!hecha) return
    const suave = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    respuestaRef.current?.scrollIntoView?.({ block: 'nearest', behavior: suave ? 'smooth' : 'auto' })
  }, [hecha])

  const sugerencias = ['¿Qué hago si no quiere hacerla?', ...(tarea.materiales.length ? ['¿Con qué reemplazo un material?'] : []), '¿Cuánto dura?']

  async function consultar(texto: string) {
    const t = texto.trim()
    if (t.length < MIN_PREGUNTA_ACOMPANANTE) return setError('Escriba su pregunta.')
    if (t.length > MAX_PREGUNTA_ACOMPANANTE) return setError(`Escriba ${MAX_PREGUNTA_ACOMPANANTE} caracteres como máximo.`)
    setError(null)
    setEnviada(false)
    setErrorEnvio(false)
    try {
      setHecha({ pregunta: t, r: await preguntar.mutateAsync(t) })
    } catch {
      setError('No pudimos enviar su pregunta. Revise su conexión e intente de nuevo.')
    }
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    void consultar(pregunta)
  }

  async function aTerapeuta() {
    if (!hecha) return
    setErrorEnvio(false)
    try {
      await enviarDuda.mutateAsync({ tema: 'tarea', texto: `Sobre la tarea «${tarea.titulo}»: ${hecha.pregunta}`.slice(0, MAX_DUDA) })
      setEnviada(true)
    } catch {
      setErrorEnvio(true)
    }
  }

  return (
    <section aria-labelledby="acompanante" className="mt-6">
      <Card>
        <h2 id="acompanante" className="flex items-center gap-2 text-[16px] font-bold">
          <MessageCircleQuestion className="size-5 text-primary-strong" aria-hidden />
          ¿Tiene una duda sobre esta tarea?
        </h2>
        <p className="mt-1 text-[14px] leading-[1.45] text-muted">
          El Acompañante responde solo con lo que aprobó {terapeuta}
        </p>

        <ul className="mt-3 flex flex-wrap gap-2" aria-label="Preguntas frecuentes">
          {sugerencias.map((s) => (
            <li key={s}>
              <Button
                size="sm"
                variant="secondary"
                disabled={preguntar.isPending}
                onClick={() => {
                  setPregunta(s)
                  void consultar(s)
                }}
              >
                {s}
              </Button>
            </li>
          ))}
        </ul>

        <form onSubmit={onSubmit} className="mt-3 flex flex-col gap-2" noValidate>
          <TextArea
            label="Su pregunta"
            name="pregunta"
            value={pregunta}
            onChange={(e) => setPregunta(e.target.value)}
            maxLength={MAX_PREGUNTA_ACOMPANANTE}
            hint={`${pregunta.length}/${MAX_PREGUNTA_ACOMPANANTE}`}
            error={error ?? undefined}
            rows={2}
            className="min-h-20"
          />
          <Button type="submit" size="md" disabled={preguntar.isPending}>
            {preguntar.isPending ? 'Pensando…' : 'Preguntar'}
          </Button>
        </form>

        <div aria-live="polite">
          {hecha && !preguntar.isPending && (
            <div ref={respuestaRef} className="mt-4 scroll-mb-28 rounded-control bg-canvas p-3 md:scroll-mb-6">
              <p className="text-[12px] font-bold text-muted">Usted preguntó: {hecha.pregunta}</p>
              <p className="mt-1.5 text-[16px] leading-[1.45]">{hecha.r.respuesta}</p>
              <p className="mt-2 text-[12px] text-muted">Respuesta automática: no reemplaza a su terapeuta.</p>

              {hecha.r.derivar === 'urgente' && (
                <ButtonLink to="/familia/ayuda/ahora" variant="danger" block className="mt-3">
                  Necesito ayuda ahora
                </ButtonLink>
              )}
              {hecha.r.derivar === 'terapeuta' &&
                (enviada ? (
                  <Aviso tono="exito" className="mt-3">
                    Su pregunta llegó a {terapeuta}; le responderá a la brevedad.
                  </Aviso>
                ) : (
                  <>
                    <Button variant="secondary" size="md" block className="mt-3" disabled={enviarDuda.isPending} onClick={() => void aTerapeuta()}>
                      {enviarDuda.isPending ? 'Enviando…' : `Enviar mi pregunta a ${terapeuta}`}
                    </Button>
                    {errorEnvio && (
                      <p role="alert" className="mt-2 text-[13px] text-danger">
                        No pudimos enviarla. Intente de nuevo.
                      </p>
                    )}
                  </>
                ))}
            </div>
          )}
        </div>
      </Card>
    </section>
  )
}
