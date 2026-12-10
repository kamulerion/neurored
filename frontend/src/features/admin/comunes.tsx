import type { ReactNode } from 'react'
import { Encabezado } from '@/features/comun/comunes'
import { usePersonas } from './consultas'

/** Encabezado de administración: la campana avisa si hay cuentas por activar. */
export function EncabezadoAdmin(props: { eyebrow?: ReactNode; title: ReactNode; back?: string; children?: ReactNode }) {
  const { data } = usePersonas()
  const pendientes = data?.filas.some((f) => f.activo && f.requiere2Pasos && f.dosPasos === 'pendiente') ?? false
  return <Encabezado rol="admin" campana={{ to: '/admin/personas', etiqueta: 'Cuentas por activar', aviso: pendientes }} {...props} />
}
