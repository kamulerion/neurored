import { createBrowserRouter, Navigate, type RouteObject } from 'react-router'
import { AppShell } from '@/components/layout/AppShell'
import {
  CuentaAdminPage,
  DatosAdminPage,
  ImpactoGrupoPage,
  ImpactoPage,
  ReportePage,
  SeguridadAdminPage,
} from '@/features/admin/AdminPages'
import { AgregarPersonaPage, PersonaPage, PersonasPage } from '@/features/admin/PersonasPages'
import { NinoAdminPage, NinosAdminPage, NuevoNinoPage } from '@/features/admin/NinosAdminPages'
import { LoginPage } from '@/features/auth/LoginPage'
import { BloqueadaPage, RecuperarPage, SesionCerradaPage } from '@/features/auth/MensajesAcceso'
import { RestablecerPage } from '@/features/auth/RestablecerPage'
import { VerificacionPage } from '@/features/auth/VerificacionPage'
import {
  AvisosDocentePage,
  AyudaDocentePage,
  CuentaDocentePage,
  DatosDocentePage,
  EstudiantePage,
  EstudiantesPage,
  ObservacionEnviadaPage,
  ObservacionesPage,
  ObservacionPage,
} from '@/features/docente/DocentePages'
import { ErrorPage, SinConexionPage, SinPermisoPage } from '@/features/estados/EstadoPages'
import { AprenderPage, CapsulaPage, GlosarioPage } from '@/features/familia/AprenderPages'
import { AyudaAhoraPage, AyudaPage, DudaPage, PreguntasPage } from '@/features/familia/AyudaPages'
import {
  ConsentimientosPage,
  CuentaPage,
  DatosContactoPage,
  PerfilLecturaPage,
} from '@/features/familia/CuentaPages'
import { EncuestaPage } from '@/features/familia/EncuestaPage'
import { FamiliaRaiz } from '@/features/familia/FamiliaRaiz'
import { InformeOriginalPage, InformePage } from '@/features/familia/InformePages'
import { InicioPage } from '@/features/familia/InicioPage'
import { TareaPage } from '@/features/familia/TareaPage'
import { TareasPage } from '@/features/familia/TareasPage'
import {
  AvisosSaludPage,
  CuentaSaludPage,
  DatosSaludPage,
  EvolucionPage,
  IndicacionesPage,
  IndicacionGuardadaPage,
  IndicacionPage,
  PacientesPage,
} from '@/features/salud/SaludPages'
import { AlertaPage, AlertasPage } from '@/features/terapeuta/AlertasPages'
import { CuentaTerapeutaPage, MisDatosPage, NotificacionesPage, SeguridadPage } from '@/features/terapeuta/CuentaPages'
import { FichaPage, HistorialPage, NinosPage, RegistrarSesionPage, RegistrosPage } from '@/features/terapeuta/NinosPages'
import { PendientesPage } from '@/features/terapeuta/PendientesPage'
import { PedirPropuestaPage, PropuestaPage } from '@/features/terapeuta/PropuestaPages'
import { OrientacionPage, PublicadaPage, TraduccionPage } from '@/features/terapeuta/TraduccionPages'
import { HomeRedirect, RequireRole } from './guards'
import { RootLayout } from './RootLayout'

/** Rutas de la app; las pruebas las montan en un router en memoria. */
export const rutas: RouteObject[] = [
  {
    element: <RootLayout />,
    errorElement: <ErrorPage />,
    children: [
      { index: true, element: <HomeRedirect /> },

      // Acceso (A01–A06)
      { path: 'ingresar', element: <LoginPage /> },
      { path: 'ingresar/verificacion', element: <VerificacionPage /> },
      { path: 'ingresar/bloqueada', element: <BloqueadaPage /> },
      { path: 'sesion-cerrada', element: <SesionCerradaPage /> },
      { path: 'recuperar', element: <RecuperarPage /> },
      { path: 'restablecer', element: <RestablecerPage /> },

      // Estados (G01–G03)
      { path: 'sin-permiso', element: <SinPermisoPage /> },
      { path: 'sin-conexion', element: <SinConexionPage /> },

      // Persona cuidadora (B01–B23)
      {
        path: 'familia',
        element: <RequireRole rol="cuidador" />,
        children: [
          {
            element: <FamiliaRaiz />,
            children: [
              {
                element: <AppShell rol="cuidador" />,
                children: [
                  { index: true, element: <InicioPage /> },
                  { path: 'tareas', element: <TareasPage /> },
                  { path: 'tareas/:id', element: <TareaPage /> },
                  { path: 'informes/:id', element: <InformePage /> },
                  { path: 'informes/:id/original', element: <InformeOriginalPage /> },
                  { path: 'aprender', element: <AprenderPage /> },
                  { path: 'aprender/:id', element: <CapsulaPage /> },
                  { path: 'glosario', element: <GlosarioPage /> },
                  { path: 'ayuda', element: <AyudaPage /> },
                  { path: 'ayuda/ahora', element: <AyudaAhoraPage /> },
                  { path: 'ayuda/duda', element: <DudaPage /> },
                  { path: 'ayuda/preguntas', element: <PreguntasPage /> },
                  { path: 'encuesta', element: <EncuestaPage /> },
                  { path: 'cuenta', element: <CuentaPage /> },
                  { path: 'cuenta/lectura', element: <PerfilLecturaPage /> },
                  { path: 'cuenta/consentimientos', element: <ConsentimientosPage /> },
                  { path: 'cuenta/contacto', element: <DatosContactoPage /> },
                ],
              },
            ],
          },
        ],
      },

      // Terapeuta (C01–C20)
      {
        path: 'terapeuta',
        element: <RequireRole rol="terapeuta" />,
        children: [
          {
            element: <AppShell rol="terapeuta" />,
            children: [
              { index: true, element: <PendientesPage /> },
              { path: 'ninos', element: <NinosPage /> },
              { path: 'ninos/:id', element: <FichaPage /> },
              { path: 'ninos/:id/registros', element: <RegistrosPage /> },
              { path: 'ninos/:id/historial', element: <HistorialPage /> },
              { path: 'ninos/:id/sesion', element: <RegistrarSesionPage /> },
              { path: 'ninos/:id/propuesta', element: <PedirPropuestaPage /> },
              { path: 'propuestas/:id', element: <PropuestaPage /> },
              { path: 'traducciones/:id', element: <TraduccionPage /> },
              { path: 'traducciones/:id/publicada', element: <PublicadaPage /> },
              { path: 'orientaciones/:id', element: <OrientacionPage /> },
              { path: 'alertas', element: <AlertasPage /> },
              { path: 'alertas/:id', element: <AlertaPage /> },
              { path: 'cuenta', element: <CuentaTerapeutaPage /> },
              { path: 'cuenta/seguridad', element: <SeguridadPage /> },
              { path: 'cuenta/notificaciones', element: <NotificacionesPage /> },
              { path: 'cuenta/datos', element: <MisDatosPage /> },
            ],
          },
        ],
      },

      // Docente (D01–D08)
      {
        path: 'docente',
        element: <RequireRole rol="docente" />,
        children: [
          {
            element: <AppShell rol="docente" />,
            children: [
              { index: true, element: <EstudiantesPage /> },
              { path: 'estudiantes/:id', element: <EstudiantePage /> },
              { path: 'estudiantes/:id/observacion', element: <ObservacionPage /> },
              { path: 'estudiantes/:id/enviada', element: <ObservacionEnviadaPage /> },
              { path: 'observaciones', element: <ObservacionesPage /> },
              { path: 'cuenta', element: <CuentaDocentePage /> },
              { path: 'cuenta/datos', element: <DatosDocentePage /> },
              { path: 'cuenta/notificaciones', element: <AvisosDocentePage /> },
              { path: 'cuenta/ayuda', element: <AyudaDocentePage /> },
            ],
          },
        ],
      },

      // Profesional de salud (E01–E07)
      {
        path: 'salud',
        element: <RequireRole rol="salud" />,
        children: [
          {
            element: <AppShell rol="salud" />,
            children: [
              { index: true, element: <PacientesPage /> },
              { path: 'pacientes/:id', element: <EvolucionPage /> },
              { path: 'pacientes/:id/indicacion', element: <IndicacionPage /> },
              { path: 'pacientes/:id/indicacion/guardada', element: <IndicacionGuardadaPage /> },
              { path: 'indicaciones', element: <IndicacionesPage /> },
              { path: 'cuenta', element: <CuentaSaludPage /> },
              { path: 'cuenta/datos', element: <DatosSaludPage /> },
              { path: 'cuenta/notificaciones', element: <AvisosSaludPage /> },
            ],
          },
        ],
      },

      // Administración (F01–F07)
      {
        path: 'admin',
        element: <RequireRole rol="admin" />,
        children: [
          {
            element: <AppShell rol="admin" />,
            children: [
              { index: true, element: <ImpactoPage /> },
              { path: 'impacto/:disciplina', element: <ImpactoGrupoPage /> },
              { path: 'reporte', element: <ReportePage /> },
              { path: 'personas', element: <PersonasPage /> },
              { path: 'personas/nueva', element: <AgregarPersonaPage /> },
              { path: 'personas/:id', element: <PersonaPage /> },
              { path: 'ninos', element: <NinosAdminPage /> },
              { path: 'ninos/nuevo', element: <NuevoNinoPage /> },
              { path: 'ninos/:id', element: <NinoAdminPage /> },
              // Enlaces antiguos del panel de equipo.
              { path: 'equipo', element: <Navigate to="/admin/personas" replace /> },
              { path: 'equipo/nueva', element: <Navigate to="/admin/personas/nueva" replace /> },
              { path: 'equipo/:id', element: <Navigate to="/admin/personas" replace /> },
              { path: 'cuenta', element: <CuentaAdminPage /> },
              { path: 'cuenta/seguridad', element: <SeguridadAdminPage /> },
              { path: 'cuenta/datos', element: <DatosAdminPage /> },
            ],
          },
        ],
      },
    ],
  },
]

export const router = createBrowserRouter(rutas)
