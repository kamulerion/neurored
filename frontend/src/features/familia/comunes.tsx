import { useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate } from 'react-router'
import { Activity, Check, CircleHelp, Clock, Eye, Search } from 'lucide-react'
import type { IconoContenido, ResultadoTarea } from '@/api/types'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Chip } from '@/components/ui/Chip'
import { Dialog } from '@/components/ui/Dialog'
import { Avatar } from '@/components/ui/misc'
import { useUsuario } from '@/features/auth/useAuth'
import { cx } from '@/lib/cx'
import { fmtDiaCorto } from '@/lib/fechas'
import { useGlosario, useGuardarTermino, useTermino } from './consultas'
import { RESULTADO } from './textos'

/** Botón blanco "Ayuda" de arriba a la derecha (B01). */
export function AyudaPill() {
  return (
    <ButtonLink to="/familia/ayuda" variant="ghost" size="sm" icon={<CircleHelp className="size-4" strokeWidth={2} aria-hidden />}>
      Ayuda
    </ButtonLink>
  )
}

export function AvatarCuenta() {
  const usuario = useUsuario()
  return (
    <Link to="/familia/cuenta" className="rounded-full">
      <span className="sr-only">Mi cuenta</span>
      <Avatar initials={usuario.iniciales} tone="solid" size={40} />
    </Link>
  )
}

/** Búsqueda de escritorio (B01): busca en el glosario de la familia. */
function BuscarGlosario() {
  const navigate = useNavigate()
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const q = String(new FormData(e.currentTarget).get('q') ?? '').trim()
    navigate(q ? `/familia/glosario?q=${encodeURIComponent(q)}` : '/familia/glosario')
  }
  return (
    <form role="search" onSubmit={onSubmit} className="relative">
      <label htmlFor="buscar-familia" className="sr-only">
        Buscar una palabra en mi glosario
      </label>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
      <input
        id="buscar-familia"
        name="q"
        type="search"
        placeholder="Buscar"
        className="h-10 w-[220px] rounded-full border-[1.2px] border-transparent bg-white pr-4 pl-9 text-[14px] placeholder:text-subtle focus:border-primary focus:outline-none lg:w-[260px]"
      />
    </form>
  )
}

/**
 * Pantallas de una columna angosta (formularios): el contenido no pasa de 560 px, pero el encabezado
 * usa todo el ancho para que el título no se corte junto a Ayuda, Buscar y la cuenta.
 */
export const COLUMNA_ANGOSTA = 'md:[&>:not(header)]:max-w-[560px]'

/** Encabezado de las pantallas de la familia: logo o volver, Ayuda (o avatar) en celular; ayuda, búsqueda y avatar en escritorio. */
export function EncabezadoFamilia({
  eyebrow,
  title,
  back,
  avatarEnCelular = false,
  children,
}: {
  eyebrow?: ReactNode
  title: ReactNode
  back?: string
  avatarEnCelular?: boolean
  children?: ReactNode
}) {
  return (
    <PageHeader
      eyebrow={eyebrow}
      title={title}
      back={back}
      mobileActions={avatarEnCelular ? <AvatarCuenta /> : <AyudaPill />}
      desktopActions={
        <>
          <AyudaPill />
          <BuscarGlosario />
          <AvatarCuenta />
        </>
      }
    >
      {children}
    </PageHeader>
  )
}

const ICONOS: Record<IconoContenido, typeof Activity> = { movimiento: Activity, imagenes: Eye, rutina: Clock }

export function IconoDe({ icono }: { icono: IconoContenido }) {
  const I = ICONOS[icono]
  return <I className="size-5" strokeWidth={1.8} aria-hidden />
}

/** "Funcionó · lun 23" (B04). */
export function ChipResultado({ resultado, fecha }: { resultado: ResultadoTarea; fecha: string }) {
  return (
    <Chip tone={RESULTADO[resultado].tono}>
      {RESULTADO[resultado].texto} · {fmtDiaCorto(fecha)}
    </Chip>
  )
}

export { ErrorCarga } from '@/components/ui/ErrorCarga'

/**
 * Palabra del glosario que abre su explicación (B11). Como etiqueta ("¿Qué es regulación?"),
 * dentro de un texto, subrayada (B12), o como fila de la lista del glosario (B15).
 */
export function TerminoBoton({
  id,
  children,
  variante = 'chip',
}: {
  id: string
  children: ReactNode
  variante?: 'chip' | 'enlinea' | 'fila'
}) {
  const [abierto, setAbierto] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        aria-haspopup="dialog"
        className={cx(
          variante === 'chip' &&
            'inline-flex min-h-7 items-center rounded-full bg-primary-soft px-3 text-[12px] font-bold text-primary-strong hover:bg-[#dbe6f1]',
          variante === 'enlinea' && 'font-semibold text-primary-strong underline decoration-[1.5px] underline-offset-2',
          variante === 'fila' && 'flex w-full items-center gap-3 rounded-card bg-white px-4 py-[14px] text-left hover:bg-white/70',
        )}
      >
        {children}
      </button>
      {/* Va en <body>: el botón puede estar dentro de un párrafo y un <dialog> no puede ir en un <p>. */}
      {createPortal(<HojaTermino id={id} abierto={abierto} onCerrar={() => setAbierto(false)} />, document.body)}
    </>
  )
}

function HojaTermino({ id, abierto, onCerrar }: { id: string; abierto: boolean; onCerrar: () => void }) {
  const { data } = useTermino(id, abierto)
  return (
    <Dialog abierto={abierto} onCerrar={onCerrar} eyebrow="Glosario" titulo={data?.termino ?? 'Glosario'}>
      {data ? <ContenidoTermino id={id} explicacion={data.explicacion} ejemplo={data.ejemplo} /> : <p className="mt-2 text-muted">Cargando…</p>}
    </Dialog>
  )
}

function ContenidoTermino({ id, explicacion, ejemplo }: { id: string; explicacion: string; ejemplo?: string }) {
  const { data: glosario } = useGlosario()
  const guardar = useGuardarTermino()
  const guardado = guardar.isSuccess || !!glosario?.guardados.some((t) => t.id === id)
  return (
    <>
      <p className="mt-1 text-[16px] leading-[1.45]">{explicacion}</p>
      {ejemplo && (
        <div className="mt-4 rounded-control bg-primary-soft p-4">
          <p className="text-[11px] font-bold tracking-wide text-muted uppercase">Ejemplo en casa</p>
          <p className="mt-1 text-[15px] leading-[1.45]">{ejemplo}</p>
        </div>
      )}
      <Button
        block
        variant="secondary"
        className="mt-4"
        disabled={guardado || guardar.isPending}
        onClick={() => guardar.mutate(id)}
        icon={guardado ? <Check className="size-5" aria-hidden /> : undefined}
      >
        {guardado ? 'Guardada en mi glosario' : 'Guardar en mi glosario'}
      </Button>
    </>
  )
}
