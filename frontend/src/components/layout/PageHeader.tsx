import type { ReactNode } from 'react'
import { BackButton } from '@/components/ui/BackButton'
import { Logo } from '@/components/ui/misc'

interface PageHeaderProps {
  /** Línea superior en azul ("Familia de T.", "Tarea de hoy"). */
  eyebrow?: ReactNode
  title: ReactNode
  /** Ruta para volver. Sin ella, en celular se muestra el logo arriba a la izquierda (B01). */
  back?: string
  /** Arriba a la derecha en celular: botón "Ayuda" (B01) o avatar (B19). */
  mobileActions?: ReactNode
  /** A la derecha del título en escritorio: ayuda, búsqueda y avatar (B01 escritorio). */
  desktopActions?: ReactNode
  /** Volver en escritorio: enlace "‹ Volver" sobre el título (familia) o círculo a su izquierda (terapeuta, C04). */
  backEscritorio?: 'enlace' | 'circulo'
  /** Texto bajo el título. */
  children?: ReactNode
}

export function PageHeader({
  eyebrow,
  title,
  back,
  mobileActions,
  desktopActions,
  backEscritorio = 'enlace',
  children,
}: PageHeaderProps) {
  return (
    <header className="mb-5 md:mb-6">
      <div className="mb-[22px] flex min-h-10 items-center justify-between md:hidden">
        {back ? <BackButton to={back} /> : <Logo size={24} />}
        <div className="flex items-center gap-2">{mobileActions}</div>
      </div>
      {back && backEscritorio === 'enlace' && (
        <div className="mb-3 hidden md:block">
          <BackButton to={back} />
        </div>
      )}
      <div className="flex items-start justify-between gap-4">
        {back && backEscritorio === 'circulo' && (
          <span className="hidden shrink-0 self-center md:block">
            <BackButton to={back} desde="nunca" />
          </span>
        )}
        <div className="min-w-0 md:flex-1">
          {eyebrow && <p className="mb-1 text-[13px] font-bold text-primary-strong">{eyebrow}</p>}
          <h1 className="text-[26px] leading-tight font-bold tracking-[-0.015em] text-ink md:text-[28px]">{title}</h1>
        </div>
        {desktopActions && <div className="hidden shrink-0 items-center gap-3 md:flex">{desktopActions}</div>}
      </div>
      {children && <div className="mt-2 max-w-[720px] text-[15px] leading-[1.45] text-muted">{children}</div>}
    </header>
  )
}
