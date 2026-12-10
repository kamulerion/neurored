import { useId, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { Bell, Check, Search } from 'lucide-react'
import type { Rol } from '@/api/types'
import { ROLES } from '@/app/roles'
import { PageHeader } from '@/components/layout/PageHeader'
import { Eyebrow } from '@/components/ui/Card'
import { Avatar, IconoCirculo, IconTile } from '@/components/ui/misc'
import { useUsuario } from '@/features/auth/useAuth'
import { cx } from '@/lib/cx'

/**
 * Piezas comunes de docente, salud y administración (D, E y F): encabezado con
 * búsqueda, campana y avatar en escritorio, tarjetas de cifras, confirmaciones y
 * controles de formulario con el color de acento de cada perfil.
 */

type PerfilExterno = Extract<Rol, 'docente' | 'salud' | 'admin'>

/** A dónde lleva la búsqueda de escritorio de cada perfil. */
const BUSQUEDA: Record<PerfilExterno, { ruta: string; etiqueta: string }> = {
  docente: { ruta: '/docente', etiqueta: 'Buscar estudiante por inicial o código' },
  salud: { ruta: '/salud', etiqueta: 'Buscar paciente por código o iniciales' },
  admin: { ruta: '/admin/personas', etiqueta: 'Buscar personas por nombre o correo' },
}

function Buscar({ rol }: { rol: PerfilExterno }) {
  const navigate = useNavigate()
  const id = useId()
  const { ruta, etiqueta } = BUSQUEDA[rol]
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const q = String(new FormData(e.currentTarget).get('q') ?? '').trim()
    navigate(q ? `${ruta}?q=${encodeURIComponent(q)}` : ruta)
  }
  return (
    <form role="search" onSubmit={onSubmit} className="relative">
      <label htmlFor={id} className="sr-only">
        {etiqueta}
      </label>
      <Search className="pointer-events-none absolute top-1/2 left-4 size-[18px] -translate-y-1/2 text-muted" aria-hidden />
      <input
        id={id}
        name="q"
        type="search"
        placeholder="Buscar"
        className="h-11 w-[200px] rounded-full border-[1.2px] border-transparent bg-white pr-4 pl-11 text-[14px] placeholder:text-subtle focus:border-primary focus:outline-none lg:w-[260px]"
      />
    </form>
  )
}

export interface CampanaProps {
  to: string
  etiqueta: string
  /** Hay algo nuevo (punto rojo). */
  aviso?: boolean
}

function Campana({ to, etiqueta, aviso }: CampanaProps) {
  return (
    <Link
      to={to}
      aria-label={aviso ? `${etiqueta} (hay novedades)` : etiqueta}
      className="relative flex size-11 items-center justify-center rounded-full bg-white text-ink hover:bg-primary-soft"
    >
      <Bell className="size-5" strokeWidth={1.8} aria-hidden />
      {aviso && <span aria-hidden className="absolute top-2.5 right-3 size-2 rounded-full bg-danger" />}
    </Link>
  )
}

function AvatarCuenta({ rol }: { rol: PerfilExterno }) {
  const usuario = useUsuario()
  return (
    <Link to={`${ROLES[rol].base}/cuenta`} className="rounded-full">
      <span className="sr-only">Mi cuenta</span>
      <Avatar initials={usuario.iniciales} tone="solid" size={44} />
    </Link>
  )
}

/** Encabezado de D, E y F: logo o volver y avatar en celular; búsqueda, campana y avatar en escritorio. */
export function Encabezado({
  rol,
  eyebrow,
  title,
  back,
  campana,
  children,
}: {
  rol: PerfilExterno
  eyebrow?: ReactNode
  title: ReactNode
  back?: string
  campana: CampanaProps
  children?: ReactNode
}) {
  return (
    <PageHeader
      eyebrow={eyebrow}
      title={title}
      back={back}
      backEscritorio="circulo"
      mobileActions={<AvatarCuenta rol={rol} />}
      desktopActions={
        <>
          <Buscar rol={rol} />
          <Campana {...campana} />
          <AvatarCuenta rol={rol} />
        </>
      }
    >
      {children}
    </PageHeader>
  )
}

/** Título de sección en mayúsculas grises ("QUÉ OBSERVAR", "LO MÁS RECIENTE"). */
export function TituloSeccion({ children, className, id }: { children: ReactNode; className?: string; id?: string }) {
  return (
    <Eyebrow className={cx('mb-2', className)}>
      <span role="heading" aria-level={2} id={id}>
        {children}
      </span>
    </Eyebrow>
  )
}

/** Tarjeta de cifra con ícono (E02, F01). */
export function Cifra({ valor, etiqueta, Icono }: { valor: ReactNode; etiqueta: string; Icono: typeof Bell }) {
  return (
    <li className="flex min-h-[92px] flex-col rounded-card bg-white p-4">
      <span className="flex items-start justify-between gap-2">
        <span className="text-[28px] leading-none font-bold text-ink">{valor}</span>
        <IconTile>
          <Icono className="size-5" strokeWidth={1.8} />
        </IconTile>
      </span>
      <span className="mt-2 text-[13px] leading-snug text-muted">{etiqueta}</span>
    </li>
  )
}

/** Confirmación con ticket verde (D04, E04). */
export function Confirmacion({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div role="status" className="flex flex-col items-center px-2 pt-8 text-center md:items-start md:px-0 md:pt-2 md:text-left">
      <IconoCirculo tone="success">
        <Check className="size-7" strokeWidth={2} />
      </IconoCirculo>
      <h2 className="mt-4 text-[20px] font-bold">{titulo}</h2>
      <div className="mt-1 max-w-[320px] text-[15px] leading-[1.45] text-muted md:max-w-[480px]">{children}</div>
    </div>
  )
}

/** Opciones excluyentes con aspecto de segmentos (D03 Participación, E03 Tipo). */
export function OpcionesSegmento<T extends string>({
  etiqueta,
  nombre,
  opciones,
  valor,
  onCambiar,
}: {
  etiqueta: string
  nombre: string
  opciones: { id: T; label: string }[]
  valor: T
  onCambiar: (v: T) => void
}) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-[13px] font-bold text-ink">{etiqueta}</legend>
      <div className="flex rounded-full bg-white p-1">
        {opciones.map((o) => (
          <label
            key={o.id}
            className={cx(
              'flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-full px-2 text-center text-[14px] font-bold transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary',
              valor === o.id ? 'bg-primary text-white' : 'text-muted hover:text-ink',
            )}
          >
            <input type="radio" name={nombre} value={o.id} checked={valor === o.id} onChange={() => onCambiar(o.id)} className="sr-only" />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/** Chips de selección múltiple (D03 "Apoyos que usó"). */
export function ChipsSeleccion({
  etiqueta,
  nombre,
  opciones,
  elegidos,
  onCambiar,
}: {
  etiqueta: string
  nombre: string
  opciones: readonly string[]
  elegidos: string[]
  onCambiar: (v: string[]) => void
}) {
  return (
    <fieldset>
      <legend className="mb-2 text-[13px] font-bold text-ink">{etiqueta}</legend>
      <div className="flex flex-wrap gap-2">
        {opciones.map((o) => {
          const activo = elegidos.includes(o)
          return (
            <label
              key={o}
              className={cx(
                'inline-flex min-h-9 cursor-pointer items-center rounded-full px-3 text-[13px] font-bold transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary',
                activo ? 'bg-primary text-white' : 'bg-primary-soft text-primary-strong hover:bg-primary/15',
              )}
            >
              <input
                type="checkbox"
                name={nombre}
                value={o}
                checked={activo}
                onChange={() => onCambiar(activo ? elegidos.filter((x) => x !== o) : [...elegidos, o])}
                className="sr-only"
              />
              {o}
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

/** Filtros en chips (D05 Todos/T./B., F04 Todos/Activos/Inactivos). */
export function Filtros<T extends string>({
  etiqueta,
  opciones,
  valor,
  onCambiar,
}: {
  etiqueta: string
  opciones: { id: T; label: string }[]
  valor: T
  onCambiar: (v: T) => void
}) {
  return (
    <div role="group" aria-label={etiqueta} className="flex flex-wrap gap-2">
      {opciones.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={valor === o.id}
          onClick={() => onCambiar(o.id)}
          className={cx(
            'min-h-9 rounded-full px-3.5 text-[13px] font-bold transition-colors',
            valor === o.id ? 'bg-primary text-white' : 'bg-primary-soft text-primary-strong hover:bg-primary/15',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Mensaje centrado con ícono en círculo, sin tarjeta (D06, D07, E06, F02). */
export function MensajeCentro({ icono, titulo, children, acciones }: { icono: ReactNode; titulo: string; children?: ReactNode; acciones?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-2 pt-10 text-center md:pt-16">
      <IconoCirculo>{icono}</IconoCirculo>
      <h2 className="mt-4 max-w-[320px] text-[20px] leading-snug font-bold">{titulo}</h2>
      {children && <div className="mt-1 max-w-[320px] text-[15px] leading-[1.45] text-muted md:max-w-[420px]">{children}</div>}
      {acciones && <div className="mt-6 flex w-full max-w-[320px] flex-col gap-3">{acciones}</div>}
    </div>
  )
}

/** Segmentos que cambian un filtro de la misma pantalla (F01 "Este mes / 3 meses / Año", E02 periodos). */
export function SegmentoBotones<T extends string>({
  etiqueta,
  opciones,
  valor,
  onCambiar,
  className,
}: {
  etiqueta: string
  opciones: { id: T; label: string }[]
  valor: T
  onCambiar: (v: T) => void
  className?: string
}) {
  return (
    <div role="group" aria-label={etiqueta} className={cx('flex rounded-full bg-white p-1', className)}>
      {opciones.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={valor === o.id}
          onClick={() => onCambiar(o.id)}
          className={cx(
            'flex min-h-11 flex-1 items-center justify-center rounded-full px-4 text-[14px] font-bold whitespace-nowrap transition-colors md:min-w-[112px] md:flex-none',
            valor === o.id ? 'bg-primary text-white' : 'text-muted hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
