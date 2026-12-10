import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import type { OpinionCapsula, PerfilLectura, ResultadoTarea, TemaDuda } from '@/api/types'

/** Consultas de la persona cuidadora. Todas cuelgan de "familia" para invalidarlas juntas tras un cambio. */
const k = {
  todo: ['familia'] as const,
  inicio: ['familia', 'inicio'] as const,
  tareas: ['familia', 'tareas'] as const,
  tarea: (id: string) => ['familia', 'tarea', id] as const,
  informe: (id: string) => ['familia', 'informe', id] as const,
  glosario: ['familia', 'glosario'] as const,
  termino: (id: string) => ['familia', 'termino', id] as const,
  capsulas: ['familia', 'capsulas'] as const,
  capsula: (id: string) => ['familia', 'capsula', id] as const,
  cuenta: ['familia', 'cuenta'] as const,
  permisos: ['familia', 'permisos'] as const,
}

export const useInicio = () => useQuery({ queryKey: k.inicio, queryFn: api.familia.inicio })
export const useTareas = () => useQuery({ queryKey: k.tareas, queryFn: api.familia.tareas })
export const useTarea = (id: string) => useQuery({ queryKey: k.tarea(id), queryFn: () => api.familia.tarea(id) })
export const useInforme = (id: string) => useQuery({ queryKey: k.informe(id), queryFn: () => api.familia.informe(id) })
export const useGlosario = () => useQuery({ queryKey: k.glosario, queryFn: api.familia.glosario })
export const useTermino = (id: string, enabled: boolean) =>
  useQuery({ queryKey: k.termino(id), queryFn: () => api.familia.termino(id), enabled, staleTime: Infinity })
export const useCapsulas = () => useQuery({ queryKey: k.capsulas, queryFn: api.familia.capsulas })
export const useCapsula = (id: string) => useQuery({ queryKey: k.capsula(id), queryFn: () => api.familia.capsula(id) })
export const useCuenta = () => useQuery({ queryKey: k.cuenta, queryFn: api.familia.cuenta })
export const usePermisos = () => useQuery({ queryKey: k.permisos, queryFn: api.familia.permisos })

/** Mutación que, al terminar bien, refresca todo lo de la familia (inicio, listas, contadores). */
function useCambio<A, R>(fn: (a: A) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: k.todo }) })
}

export const useRegistrarTarea = (id: string) =>
  useCambio((d: { resultado: ResultadoTarea; observacion?: string }) => api.familia.registrarTarea(id, d))
/** Pregunta al Agente Acompañante (HU05). No cambia nada guardado: no refresca otras consultas. */
export const usePreguntarAcompanante = (id: string) => useMutation({ mutationFn: (pregunta: string) => api.familia.preguntarAcompanante(id, pregunta) })
export const useGuardarTermino = () => useCambio((id: string) => api.familia.guardarTermino(id))
export const useOpinarCapsula = (id: string) => useCambio((o: OpinionCapsula) => api.familia.opinarCapsula(id, o))
export const useEnviarDuda = () => useCambio((d: { tema: TemaDuda; texto: string }) => api.familia.enviarDuda(d))
export const useResponderEncuesta = () => useCambio((d: { comprension: number; carga: number }) => api.familia.responderEncuesta(d))
export const useGuardarPerfil = () => useCambio((p: PerfilLectura) => api.familia.guardarPerfilLectura(p))
export const useRevocarPermiso = () => useCambio((id: string) => api.familia.revocarPermiso(id))
export const useAutorizarPermiso = () => useCambio((id: string) => api.familia.autorizarPermiso(id))
