import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  api,
  type DatosConsentimiento,
  type DatosNino,
  type DatosNinoCambio,
  type DatosPersona,
  type DatosPersonaCambio,
  type DatosTerapeuta,
  type DatosVinculo,
  type PeriodoImpacto,
} from '@/api/client'
import type { Disciplina } from '@/api/types'

/** Consultas de administración. Todas cuelgan de "admin" para invalidarlas juntas. */
const k = {
  todo: ['admin'] as const,
  impacto: (p: PeriodoImpacto) => ['admin', 'impacto', p] as const,
  grupo: (id: string, p: PeriodoImpacto) => ['admin', 'grupo', id, p] as const,
  reporte: ['admin', 'reporte'] as const,
  equipo: ['admin', 'equipo'] as const,
  cuentaEquipo: (id: string) => ['admin', 'equipo', id] as const,
  personas: ['admin', 'personas'] as const,
  persona: (id: string) => ['admin', 'personas', id] as const,
  ninos: ['admin', 'ninos'] as const,
  nino: (id: string) => ['admin', 'ninos', id] as const,
  cuenta: ['admin', 'cuenta'] as const,
}

const a = api.admin

export const useImpacto = (p: PeriodoImpacto) => useQuery({ queryKey: k.impacto(p), queryFn: () => a.impacto(p), placeholderData: (prev) => prev })
export const useImpactoGrupo = (id: string, p: PeriodoImpacto) =>
  useQuery({ queryKey: k.grupo(id, p), queryFn: () => a.impactoDisciplina(id, p), placeholderData: (prev) => prev })
export const useReporte = () => useQuery({ queryKey: k.reporte, queryFn: a.reporte })
export const useEquipo = () => useQuery({ queryKey: k.equipo, queryFn: a.equipo })
export const useCuentaEquipo = (id: string) => useQuery({ queryKey: k.cuentaEquipo(id), queryFn: () => a.cuentaEquipo(id) })
export const useCuentaAdmin = () => useQuery({ queryKey: k.cuenta, queryFn: a.cuenta })
export const usePersonas = () => useQuery({ queryKey: k.personas, queryFn: a.personas })
export const usePersona = (id: string) => useQuery({ queryKey: k.persona(id), queryFn: () => a.persona(id) })
export const useNinosAdmin = () => useQuery({ queryKey: k.ninos, queryFn: a.ninos })
export const useNinoAdmin = (id: string) => useQuery({ queryKey: k.nino(id), queryFn: () => a.nino(id) })

function useCambio<A, R>(fn: (x: A) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: k.todo }) })
}

export const useCrearTerapeuta = () => useCambio((d: DatosTerapeuta) => a.crearTerapeuta(d))
export const useCambiarDisciplina = (id: string) => useCambio((d: Disciplina) => a.cambiarDisciplina(id, d))
export const useCambiarEstado = (id: string) => useCambio((activo: boolean) => a.cambiarEstado(id, activo))
export const useCrearPersona = () => useCambio((d: DatosPersona) => a.crearPersona(d))
export const useActualizarPersona = (id: string) => useCambio((d: DatosPersonaCambio) => a.actualizarPersona(id, d))
export const useCambiarEstadoPersona = (id: string) => useCambio((activo: boolean) => a.cambiarEstadoPersona(id, activo))
export const useCrearNino = () => useCambio((d: DatosNino) => a.crearNino(d))
export const useActualizarNino = (id: string) => useCambio((d: DatosNinoCambio) => a.actualizarNino(id, d))
export const useVincular = (ninoId: string) => useCambio((d: DatosVinculo) => a.vincular(ninoId, d))
export const useDesvincular = (ninoId: string) => useCambio((usuarioId: string) => a.desvincular(ninoId, usuarioId))
export const useOtorgarConsentimiento = (ninoId: string) =>
  useCambio((d: DatosConsentimiento) => a.otorgarConsentimiento(ninoId, d))
export const useRevocarConsentimiento = (ninoId: string) =>
  useCambio((id: string) => a.revocarConsentimiento(ninoId, id))
export const useAutorizarConsentimiento = (ninoId: string) =>
  useCambio((id: string) => a.autorizarConsentimiento(ninoId, id))
