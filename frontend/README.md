# NeuroRed · Frontend

Aplicación web de NeuroRed para los cinco perfiles: persona cuidadora, terapeuta, docente/PIE, profesional de salud y administración de la fundación. Implementa las pantallas del prototipo en Figma (A01–A06, B01–B23, C01–C20, D01–D08, E01–E07, F01–F10 y G01–G03). Funciona en celular (desde 360 px) y en escritorio (1280 px).

> Todos los datos son **ficticios**. No se usan datos reales de niños, niñas ni familias.

## Tecnologías

React 19, Vite 8, TypeScript en modo estricto, Tailwind CSS 4, React Router 7, TanStack Query 5, Zod 4 y lucide-react. Las pruebas usan Vitest, Testing Library y axe-core, y el análisis estático usa oxlint.

## Instalación y uso

Requisitos: Node.js 22 o superior y npm.

```bash
cd frontend
npm ci          # instala las dependencias exactas de package-lock.json
npm run dev     # abre la app en http://localhost:5173
```

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor de desarrollo |
| `npm test` | Pruebas automáticas (servicios, permisos, pantallas, accesibilidad con axe, inactividad y formularios) |
| `npm run lint` | Análisis estático con oxlint |
| `npm run build` | Revisión de tipos y compilación a `dist/` |
| `npm run test:e2e` | 13 flujos de punta a punta con Playwright, sobre la app en modo ficticio (levanta Vite en el puerto 4173) |
| `npm run preview` | Sirve la compilación de `dist/` |

## Usuarios de prueba

Hay un usuario ficticio por perfil: Marcela P. (cuidadora), Daniela M. (terapeuta), Prof. Rodrigo A. (docente), Dra. Soto (salud) y Andrea R. (administración). Los correos, la clave y los códigos de verificación de prueba están en `src/api/mock/fixtures.ts`.

Los datos se guardan en el navegador (`localStorage`) para que el ciclo se pueda demostrar completo. Para volver al estado inicial, ejecute en la consola del navegador:

```js
localStorage.removeItem('neurored:mock-db:v4')
```

## Estructura

```
src/
  api/          types.ts (modelo de datos), client.ts (servicios), mock/ (datos ficticios y reglas de acceso)
  app/          rutas, guardias por rol (denegar por defecto) y pantalla raíz
  components/   ui/ (botones, tarjetas, diálogos…) y layout/ (menú inferior en celular, barra lateral en escritorio)
  features/     auth, familia, terapeuta, docente, salud, admin, estados y comun
  lib/          fechas y utilidades
```

## Conexión con la API

Las pantallas solo usan el objeto `api` de `src/api/client.ts`. Hoy responde con datos ficticios (`src/api/mock`), que aplican las mismas reglas que la API:
- vínculo y consentimiento vigentes;
- denegar por defecto;
- datos agregados con grupos de 5 o más.

Para usar la API de Node.js (`backend/`):
1. Levante la API (`npm run dev` en `backend/`, puerto 3001). En desarrollo, Vite la sirve en el mismo origen con un proxy de `/api`, así la cookie de renovación `SameSite=Strict` funciona sin CORS.
2. Inicie la app con `VITE_USE_MOCKS=false` (por ejemplo, en `frontend/.env.local`) y ábrala en `http://localhost:5173`: la API solo acepta cambios desde `FRONTEND_ORIGEN`. `VITE_API_URL` es opcional, para una API en otro origen.

Los servicios HTTP están en `src/api/http/` y tienen las mismas firmas que los ficticios (el compilador lo comprueba en `client.ts`). Con la API real:
- el token de acceso se guarda solo en memoria, nunca en `localStorage` ni en `sessionStorage`; al recargar, la cookie de renovación (HttpOnly) recupera la sesión, y si ya no se puede renovar se vuelve a "Ingresar";
- los errores del backend se traducen a los códigos de `src/api/errors.ts`; los que la interfaz no distingue llegan como "desconocido" con el código original y el de seguimiento en el detalle;
- responden todos los perfiles, incluida administración (F01–F07), y la recuperación de la contraseña.

**Enlaces de contraseña (`/restablecer`).** El correo de "¿Olvidó su contraseña?" y la invitación de una cuenta nueva del equipo llevan a `/restablecer#<token>`. La página lee el token del fragmento y lo borra de la barra de direcciones; luego pide la contraseña nueva (12 caracteres o más) y, si la cuenta exige 2 pasos y aún no los tiene, muestra la clave para la app autenticadora, pide el primer código y entrega los códigos de respaldo. Con los datos ficticios sirven `/restablecer#demo-recuperacion-neurored-2026-enlace-de-un-uso` y `/restablecer#demo-invitacion-neurored-2026-enlace-de-un-uso` (código `123456`); con la API, el enlace aparece en la consola del backend (`CORREO_MODO=consola`).

**Prueba de contrato.** Con la API en marcha sobre una base recién sembrada (`npm run db:reset` en `backend/`), `NEURORED_API_URL=http://127.0.0.1:3001 npx vitest run src/api/http/contrato.node.test.ts` ingresa con cada perfil y compara campo por campo cada consulta de la API con la de los datos ficticios. Sin esa variable, la prueba se omite.

## Accesibilidad

Esta versión cumple WCAG 2.2 AA:
- **Revisión con axe-core**: 0 errores en todas las pantallas, en escritorio y en celular.
- **Navegación por teclado**: incluye el enlace "Saltar al contenido" y un foco siempre visible.
- **Áreas de toque**: miden 44 px o más.
- **Color**: nunca es la única señal; los botones de resultado llevan texto.
- **Inactividad**: la sesión se cierra tras 15 minutos sin uso.
