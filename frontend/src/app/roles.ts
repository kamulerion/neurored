import type { LucideIcon } from 'lucide-react'
import {
  BookOpen,
  ChartNoAxesColumn,
  ClipboardList,
  FileText,
  GraduationCap,
  Home,
  Inbox,
  ListChecks,
  Stethoscope,
  TriangleAlert,
  User,
  UserRound,
  Users,
} from 'lucide-react'
import type { Rol } from '@/api/types'

export interface NavItem {
  to: string
  label: string
  icon: LucideIcon
  /** Marca activo solo con la ruta exacta (para la ruta de inicio). */
  end?: boolean
  /** Otras rutas en las que esta sección queda marcada (el informe se abre desde Inicio). */
  activoEn?: string[]
}

export interface RolConfig {
  base: string
  /** Texto de la barra lateral ("TERAPEUTA"). */
  etiqueta: string
  /** Máximo 4 secciones por perfil (arquitectura de la información, Informe 2). */
  nav: NavItem[]
  /** Acceso rojo de la barra lateral ("Necesito ayuda", B01 escritorio). */
  urgente?: { to: string; label: string }
}

export const ROLES: Record<Rol, RolConfig> = {
  cuidador: {
    base: '/familia',
    etiqueta: 'Persona cuidadora',
    nav: [
      { to: '/familia', label: 'Inicio', icon: Home, end: true, activoEn: ['/familia/informes', '/familia/ayuda'] },
      { to: '/familia/tareas', label: 'Tareas', icon: ListChecks },
      { to: '/familia/aprender', label: 'Aprender', icon: BookOpen, activoEn: ['/familia/glosario'] },
      { to: '/familia/cuenta', label: 'Mi cuenta', icon: User },
    ],
    urgente: { to: '/familia/ayuda/ahora', label: 'Necesito ayuda' },
  },
  terapeuta: {
    base: '/terapeuta',
    etiqueta: 'Terapeuta',
    nav: [
      {
        to: '/terapeuta',
        label: 'Pendientes',
        icon: Inbox,
        end: true,
        activoEn: ['/terapeuta/propuestas', '/terapeuta/traducciones', '/terapeuta/orientaciones'],
      },
      { to: '/terapeuta/ninos', label: 'Niños', icon: UserRound },
      { to: '/terapeuta/alertas', label: 'Alertas', icon: TriangleAlert },
      { to: '/terapeuta/cuenta', label: 'Mi cuenta', icon: User },
    ],
  },
  docente: {
    base: '/docente',
    etiqueta: 'Docente / PIE',
    nav: [
      { to: '/docente', label: 'Estudiantes', icon: GraduationCap, end: true, activoEn: ['/docente/estudiantes'] },
      { to: '/docente/observaciones', label: 'Observaciones', icon: FileText },
      { to: '/docente/cuenta', label: 'Mi cuenta', icon: User },
    ],
  },
  salud: {
    base: '/salud',
    etiqueta: 'Profesional de salud',
    nav: [
      { to: '/salud', label: 'Pacientes', icon: Stethoscope, end: true, activoEn: ['/salud/pacientes'] },
      { to: '/salud/indicaciones', label: 'Indicaciones', icon: ClipboardList },
      { to: '/salud/cuenta', label: 'Mi cuenta', icon: User },
    ],
  },
  admin: {
    base: '/admin',
    etiqueta: 'Administración',
    nav: [
      { to: '/admin', label: 'Impacto', icon: ChartNoAxesColumn, end: true, activoEn: ['/admin/impacto', '/admin/reporte'] },
      { to: '/admin/personas', label: 'Personas', icon: Users },
      { to: '/admin/ninos', label: 'Niños', icon: UserRound },
      { to: '/admin/cuenta', label: 'Mi cuenta', icon: User },
    ],
  },
}
