# NeuroRed · Backend (API)

API REST de NeuroRed en Node.js + TypeScript (monolito modular, Informe 2). Implementa el alcance del **Sprint 1**: ingreso seguro, perfiles por vínculo y consentimiento (HU09) y la prueba crítica **PS-01**.

> Todos los datos son **ficticios**. No se usan datos reales de niños, niñas ni familias.

## Tecnologías

Fastify 5, Zod 4, PostgreSQL 17 (`pg`, consultas siempre parametrizadas), Argon2id, TOTP (`otpauth`), JWT (`jose`) y Vitest.

## Puesta en marcha

Requisitos: Node.js 22+ y PostgreSQL 15+ con la extensión `unaccent` (viene con PostgreSQL; la usa la búsqueda de los agentes). pgvector es opcional por ahora.

```bash
cd backend
npm ci
cp .env.example .env        # completar DATABASE_URL, TEST_DATABASE_URL y JWT_SECRETO
npm run db:migrate          # crea las tablas, la seguridad por filas y el rol neurored_app
npm run db:seed             # carga los usuarios y casos ficticios del frontend
npm run dev                 # http://127.0.0.1:3001
```

Crear las bases (una vez), con un usuario que pueda crear roles (la migración crea `neurored_app`):

```sql
CREATE DATABASE neurored;
CREATE DATABASE neurored_test;
```

### Base local propia (opcional)

Para no tocar otro PostgreSQL del equipo, se puede usar una instancia solo para NeuroRed en `backend/.pgdata` (no se versiona), escuchando únicamente en `localhost:5433`:

```bash
# una vez: crear la carpeta de datos con el usuario neurored y una clave propia
"C:/Program Files/PostgreSQL/17/bin/initdb.exe" -D .pgdata -U neurored --auth=scram-sha-256 --pwprompt -E UTF8 --locale=C
npm run db:local -- start      # encender (también: stop, status)
```

Luego crear las dos bases y apuntar `DATABASE_URL` y `TEST_DATABASE_URL` a `postgresql://neurored:<clave>@localhost:5433/...`. Después de reiniciar el equipo, encenderla otra vez con `npm run db:local -- start`.

| Comando | Qué hace |
|---|---|
| `npm run dev` | API con recarga automática |
| `npm test` | Pruebas unitarias (sin base de datos) |
| `npm run test:int` | Pruebas de integración y PS-01 contra `TEST_DATABASE_URL` (la borra y recrea) |
| `npm run typecheck` | Revisión de tipos |
| `npm run db:migrate` / `db:seed` / `db:reset` | Migraciones, datos ficticios, reinicio completo |
| `npm run db:cifrar` | Cifra las indicaciones de salud guardadas antes de `009_cifrado.sql` y valida sus restricciones (se puede repetir) |
| `npm run db:rotar-clave [-- --revisar]` | Recifra con `CLAVE_CIFRADO` lo que sigue con una clave de `CLAVES_CIFRADO_ANTERIORES`, en una sola transacción (`--revisar` solo cuenta; se puede repetir) |
| `npm run db:local -- start\|stop\|status` | Base local propia en `localhost:5433` |
| `npm run test:carga -- --connections 200 --duration 10` | Prueba de carga con autocannon contra `GET /api/familia/inicio` (no forma parte de CI) |

## Usuarios de prueba

Los mismos del frontend (`marcela@`, `daniela@`, `rodrigo@`, `soto@`, `admin@neurored.test`…), todos con la clave `neurored-demo-2026`. Terapeutas, salud y administración piden el segundo paso: el código TOTP del secreto de demostración que imprime `npm run db:seed` (agregarlo a una app autenticadora) o el código de respaldo `NR-RESPALDO-01`, **reutilizable sin límite** en cuentas demo `@neurored.test`. En cuentas reales, cada código de respaldo sirve una sola vez.

## Rutas

| Método y ruta | Quién | Qué hace |
|---|---|---|
| `POST /api/auth/ingresar` | Todos | Correo y clave. Si el rol pide 2 pasos, deja la cookie `nr_2pasos` (5 min) y responde `requiere2Pasos: true` |
| `POST /api/auth/verificar` | Todos | Código TOTP o de respaldo. Entrega el token de acceso |
| `POST /api/auth/renovar` | Todos | Rota la cookie de renovación y entrega un token de acceso nuevo |
| `POST /api/auth/salir` | Todos | Revoca la sesión |
| `POST /api/auth/recuperar` | Público | "¿Olvidó su contraseña?": envía un enlace de 30 minutos (máximo 3 por hora y cuenta). Responde `204` exista o no la cuenta (A06) |
| `POST /api/auth/enlace` | Público | Revisa un enlace de recuperación o de invitación: para qué es y el nombre corto (`410 enlace_invalido` si venció o ya se usó) |
| `POST /api/auth/clave` | Público | Crea la contraseña con el enlace; cierra todas las sesiones de la cuenta. Si la cuenta pide 2 pasos y aún no los tiene, entrega la clave TOTP y una prueba de 15 minutos para activarlos (F05) |
| `POST /api/auth/2pasos/activar` | Público | Con esa prueba y el primer código, activa los 2 pasos y entrega 8 códigos de respaldo (se muestran una sola vez) |
| `GET /api/yo` | Con sesión | Usuario actual (misma forma que `Usuario` del frontend) |
| `GET /api/familia/inicio` | Cuidador | Tarea de hoy, informe nuevo, próxima sesión, cápsula recomendada y si toca la encuesta breve (B01) |
| `GET /api/familia/tareas` · `GET …/:id` | Cuidador | Tareas de la semana y anteriores; detalle con pasos y términos (B02, B09) |
| `POST /api/familia/tareas/:id/acompanante` | Cuidador | Agente Acompañante (HU05): `{ pregunta }` (3–300) → `{ respuesta, derivar: no \| terapeuta \| urgente }` sobre una tarea activa. Al agente le llegan la tarea, la inicial y edad, los resultados de 14 días (sin lo que escribió la familia) y el perfil de lectura. Las preguntas de riesgo o clínicas tienen respuesta fija sin consultar al agente; si el agente falla, se ofrece enviar la pregunta a la terapeuta. No se guarda la conversación: la auditoría registra solo `derivar` y el origen. Límite: 10 por minuto |
| `POST /api/familia/tareas/:id/registros` | Cuidador | Cómo le fue (hasta 6 días atrás; se corrige el propio; si ya registró otra persona ese día, `409`) (B03–B05) |
| `GET /api/familia/informes/:id` | Cuidador | Informe aprobado por la terapeuta; abrirlo lo marca como leído (B06–B08) |
| `GET /api/familia/glosario` · `GET …/:id` · `POST …/:id/guardar` | Cuidador | Glosario en palabras simples (B10–B11) |
| `GET /api/familia/capsulas` · `GET …/:id` · `POST …/:id/opinion` | Cuidador | Cápsulas educativas; abrirla la marca como vista (B12–B14) |
| `POST /api/familia/ayuda/urgente` · `POST /api/familia/dudas` | Cuidador | Avisan a la terapeuta responsable como alerta (urgencias sin repetir en 10 min) (B15–B17) |
| `POST /api/familia/encuesta` | Cuidador | Encuesta breve: comprensión del proceso y carga del cuidado, de 1 a 5; una vez cada 30 días (`409 ya_decidida` si ya respondió). Nadie del equipo la ve una por una: solo sumada en `nr_impacto` |
| `GET /api/familia/cuenta` · `POST /api/familia/perfil-lectura` | Cuidador | Cuenta, permisos y cómo prefiere leer los informes (B18–B19) |
| `GET /api/familia/permisos` | Representante legal | Permisos de escuela y salud de su hijo o hija (B20) |
| `POST /api/familia/permisos/:id/revocar` | Representante legal | Revoca y avisa a la terapeuta (B22–B23) |
| `POST /api/familia/permisos/:id/autorizar` | Representante legal | Vuelve a autorizar |
| `GET /api/terapeuta/pendientes` | Terapeuta | Alertas, propuestas, traducciones y orientaciones por revisar; registros nuevos del hogar y la escuela (C01–C02) |
| `GET /api/terapeuta/ninos` | Terapeuta | Niños y niñas con vínculo y consentimiento vigentes (C03) |
| `GET /api/terapeuta/ninos/:id/ficha` · `/registros` · `/historial` · `/fuentes` | Terapeuta | Plan vivo, línea de tiempo (abrirla la marca como vista), historial de cambios y fuentes para el Analista (C04–C06, C09) |
| `POST /api/terapeuta/ninos/:id/limite` | Terapeuta | Máximo semanal de tareas para la casa (1 a 3) |
| `POST /api/terapeuta/ninos/:id/sesiones` | Terapeuta | Registra una sesión (C07–C08) |
| `POST /api/terapeuta/ninos/:id/propuestas` | Terapeuta | El Agente Analista propone citando solo registros autorizados; queda pendiente (C10) |
| `GET /api/terapeuta/propuestas/:id` · `POST …/aprobar` · `POST …/rechazar` | Terapeuta | Aprobar crea la traducción para la familia y, si hay docente con permiso, la orientación del aula (C11–C12) |
| `GET /api/terapeuta/traducciones/:id` · `POST …/aprobar` · `…/editar` · `…/otra-version` | Terapeuta | Aprobar publica a la familia y crea la tarea para la casa (C13–C15) |
| `GET /api/terapeuta/orientaciones/:id` · `POST …/aprobar` · `…/editar` · `…/otra-version` | Terapeuta | Orientación para el aula: el docente solo la ve después de aprobarse (C16) |
| `GET /api/terapeuta/cuenta` · `POST /api/terapeuta/notificaciones` | Terapeuta | Cuenta, disciplina y avisos de propuestas, alertas y registros (C20) |
| `GET /api/terapeuta/alertas` · `GET …/:id` · `POST …/:id/resolver` | Terapeuta | Alertas y conflictos del Orquestador: ajustar, publicar o marcar revisada (C17–C18) |
| `GET /api/docente/estudiantes` | Docente | Estudiantes con vínculo; con la autorización vencida o revocada, solo el nombre (D01, D06) |
| `GET /api/docente/estudiantes/:id` | Docente | Orientación vigente para el aula; abrirla la marca como vista (D02) |
| `POST /api/docente/estudiantes/:id/observaciones` | Docente | Observación del día: llega al plan y a la terapeuta responsable (D03–D04) |
| `GET /api/docente/observaciones` | Docente | Observaciones que envió (D05) |
| `GET /api/docente/cuenta` · `POST /api/docente/notificaciones` | Docente | Cuenta y aviso de orientaciones nuevas (D08) |
| `GET /api/salud/pacientes` | Salud | Pacientes con autorización vigente, próximo control y novedades de los últimos 3 días (E01) |
| `GET /api/salud/pacientes/:id/evolucion?periodo=30\|90\|todo` | Salud | Evolución integral: sesiones, resultados del hogar y observaciones del aula, sin los textos de la familia (E02) |
| `POST /api/salud/pacientes/:id/indicaciones` | Salud | Registra una indicación; el Agente Orquestador revisa si choca con una estrategia activa y, si es así, avisa a la terapeuta y la familia no la ve hasta su revisión (E03–E04, HU08) |
| `GET /api/salud/indicaciones` | Salud | Sus indicaciones, vigentes o en revisión (E05) |
| `GET /api/salud/cuenta` · `POST /api/salud/notificaciones` | Salud | Cuenta y aviso de revisiones (E07) |
| `GET /api/admin/impacto?periodo=mes\|trimestre\|anio` | Administración | Indicadores de impacto del último periodo cerrado, serie mensual de tareas y desglose por disciplina; solo cifras sumadas (F01) |
| `GET /api/admin/impacto/:id` | Administración | Detalle de una disciplina u «otras»; un grupo de menos de 5 familias no trae cifras (F02) |
| `GET /api/admin/reporte` | Administración | Resumen del último mes para el reporte a la fundación (F03) |
| `GET /api/admin/equipo` · `GET …/:id` | Administración | Equipo terapéutico: disciplina, niños a cargo, estado de los 2 pasos y último ingreso (F04, F06) |
| `POST /api/admin/equipo` | Administración | Crea una cuenta de terapeuta y le envía la invitación por correo (72 horas); `409 correo_en_uso` si el correo ya existe (F05) |
| `POST /api/admin/equipo/:id/disciplina` · `POST …/:id/estado` | Administración | Cambia la disciplina; activa o desactiva la cuenta (desactivar cierra sus sesiones) (F06) |
| `GET /api/admin/cuenta` | Administración | Cuenta propia (F07) |
| `GET /api/admin/personas` · `GET …/:id` | Administración | Todas las personas de la fundación con rol, niños vinculados, estado de los 2 pasos y último ingreso; solo datos de aprovisionamiento (F08) |
| `POST /api/admin/personas` | Administración | Crea una cuenta de cualquier rol y envía la invitación por correo (72 horas); exige disciplina a terapeutas y cargo a docentes y salud; `409 correo_en_uso` si el correo ya existe (F08) |
| `POST /api/admin/personas/:id/datos` · `POST …/:id/estado` | Administración | Edita nombre, teléfono, disciplina, cargo o institución; activa o desactiva la cuenta (desactivar cierra sus sesiones) (F08) |
| `GET /api/admin/ninos` · `GET …/:id` | Administración | Fichas de niños y niñas con edad, curso, equipo y cantidad de vínculos por rol; nunca datos clínicos (F09) |
| `POST /api/admin/ninos` · `POST …/:id/datos` | Administración | Crea o edita la ficha administrativa: código `NR-`, inicial, edad, curso y equipo (F09) |
| `POST /api/admin/ninos/:id/vinculos` · `POST …/:id/vinculos/:usuarioId/quitar` | Administración | Vincula o desvincula una cuenta; solo una persona cuidadora puede ser representante legal (F10) |
| `POST /api/admin/ninos/:id/consentimientos` · `POST …/:id/consentimientos/:consentimientoId/revocar\|autorizar` | Administración | Otorga, revoca o vuelve a autorizar permisos de escuela y salud de un niño o niña (F10) |

Una decisión de la terapeuta es final: aprobar o rechazar dos veces responde `409 ya_decidida`, y la base lo impide también con un disparador (`004_terapeuta.sql`). Los agentes Analista, Traductor y Orquestador son puertos (`src/modulos/agentes/analista.ts` y `orquestador.ts`). Sin `AGENTES_URL` responden las versiones simuladas del propio backend; con `AGENTES_URL` y `AGENTES_CLAVE`, el servicio en Python de `agentes/` (`src/modulos/agentes/http.ts`). El agente se llama fuera de la transacción y el resultado se guarda solo si el acceso sigue vigente; cualquier fallo del servicio llega como un error genérico y no se guarda nada. La excepción es el Orquestador, que falla cerrado: si no responde, la indicación de salud se guarda igual, oculta para la familia, con una alerta para que la terapeuta la revise a mano.

**Administración sin datos clínicos.** Las cifras de impacto salen solo de funciones `SECURITY DEFINER` de la base (`008_admin.sql`: `nr_impacto`, `nr_equipo_a_cargo`, `nr_fundacion_admin`), que rechazan a cualquier rol que no sea administración y nunca devuelven filas individuales: los grupos de menos de 5 familias traen solo la cantidad y las disciplinas pequeñas se suman en «otras». Las familias se agrupan por la disciplina de su terapeuta responsable; la tarea registrada se mide contra los días esperados, el avance con la escala GAS y la comprensión y la carga con la encuesta breve a la familia (`encuesta_familia`, que la familia responde una vez al mes desde su inicio). La semilla agrega 39 familias ficticias para que el panel tenga cifras (`scripts/semilla-impacto.ts`; nunca a cargo de Daniela ni de Paula, que usan las pruebas).

**Aprovisionamiento de cuentas, fichas y permisos (F08–F10).** La migración `011_admin_cuentas.sql` agrega las funciones `SECURITY DEFINER` `nr_admin_personas`, `nr_admin_ninos`, `nr_admin_vinculos` y `nr_admin_consentimientos`, siempre acotadas a la fundación de la administración activa. Solo devuelven datos de aprovisionamiento (rol, nombres, cantidad de niños, vínculos y alcance de los permisos): nunca planes, registros, tareas, informes ni indicaciones. Crear una persona envía una invitación de un solo uso (72 horas); la administración no define contraseñas ni ve datos clínicos.

**Enlaces de un solo uso** (`src/modulos/auth/cuenta.ts`, tabla `token_cuenta`). En la base queda solo el SHA-256 del token y el enlace va después de `#` (`<APP_URL>/restablecer#<token>`), así no llega a ningún servidor ni queda en el `Referer`. Un enlace nuevo deja sin efecto los anteriores del mismo tipo; usarlo cambia la contraseña, invalida los demás enlaces de la cuenta, cierra todas sus sesiones y limpia los intentos fallidos. Se audita `auth.recuperacion_solicitada`, `auth.clave_cambiada`, `auth.2pasos_activado`, `cuenta.crear`, `cuenta.activar`/`desactivar`/`disciplina` y `admin.impacto`/`reporte`.

**Búsqueda para los agentes (RAG).** Antes de llamar al Agente Analista, el backend elige qué registros le entrega (`src/modulos/busqueda/busqueda.ts`): los que más tienen que ver con la pregunta de la terapeuta (hasta 8, por rango), los 2 más recientes de cada tipo y todas las indicaciones de salud, solo de las fuentes elegidas y siempre del más reciente al más antiguo. La relevancia la da la búsqueda de texto completo de PostgreSQL (`010_busqueda.sql`: configuración `neurored_es`, en español y sin distinguir tildes, con el título pesando más que el detalle, índice GIN y consulta amplia `nr_consulta_amplia`), que corre dentro de la transacción del usuario y por eso respeta la seguridad por filas. Las indicaciones de salud no se indexan, porque se guardan cifradas. Es un puerto (`BuscadorRegistros`): cuando el servidor tenga pgvector (`003_vectores.sql`) bastará otro adaptador con la misma interfaz, sin cambiar el servicio ni los agentes.

**Correo.** Es un puerto (`src/modulos/correo/correo.ts`): con `CORREO_MODO=consola` (por omisión fuera de producción) el correo, con su enlace, se escribe en la salida de la API para seguirlo a mano; con `desactivado` (por omisión en producción) no se envía. `APP_URL` es la dirección pública del frontend para armar el enlace (por omisión, `FRONTEND_ORIGEN`). Con `smtp` se envía por un servidor SMTP (`SMTP_HOST`, `SMTP_PUERTO` —587 por omisión, 465 = TLS directo—, `SMTP_USUARIO`/`SMTP_CLAVE` y `CORREO_REMITENTE`): fuera de la propia máquina se exige el canal cifrado (STARTTLS o TLS), las esperas están acotadas y los correos van marcados como automáticos (`Auto-Submitted`) para que no respondan los mensajes de ausencia. La clave del servidor solo va en el `.env`. `npm run correo:prueba -- destino@correo.cl` comprueba la configuración enviando un correo de prueba.

Las respuestas de error tienen un código estable igual al del frontend (`frontend/src/api/errors.ts`) y un código de seguimiento: `{ "error": "sin_permiso", "seguimiento": "<uuid>" }`.

## Seguridad implementada

- **Denegar por defecto, en dos barreras.** El servicio revisa rol + vínculo vigente + consentimiento activo (`src/modulos/acceso/politica.ts`), y la base de datos aplica la misma regla con **Row Level Security** (`db/migraciones/002_seguridad_filas.sql`): cada transacción corre como `neurored_app` con `app.usuario_id`, así que aunque el backend tenga un error no se entregan filas ajenas. Administración nunca ve datos clínicos individuales. Para el docente la base es más estrecha (`005_docente.sql`, políticas `RESTRICTIVE`): solo lee sus observaciones del aula, las orientaciones aprobadas dirigidas a él y sus propios vínculos y consentimientos; nunca sesiones, propuestas, traducciones, alertas ni el resto del plan. Salud tiene la suya (`006_salud.sql`): lee el plan y la evolución pero no los modifica, solo escribe sus propias indicaciones, de las alertas ve solo las de sus indicaciones y no ve propuestas, traducciones, orientaciones, documentos ni consentimientos ajenos. Los textos que escribe la familia en el hogar no salen del servicio de salud (la base aún no restringe esa columna). La familia (`007_familia.sql`) lee el plan sin modificarlo, solo ve informes aprobados y registros marcados como visibles para ella, escribe y corrige solo sus propios registros del hogar, crea solo sus alertas (urgencia, duda, permiso) y nunca ve propuestas, orientaciones, documentos ni alertas del Orquestador; marcar un informe como leído pasa por la función `nr_marcar_informe_leido`.
- **Identidad (NIST SP 800-63B).** Claves de 12 caracteres o más con Argon2id; 2 pasos obligatorio para terapeutas, salud y administración; bloqueo de 15 minutos tras 5 intentos fallidos (clave o código); mismo error si la cuenta no existe o está desactivada.
- **Sesiones.** Token de acceso de 15 minutos (solo en memoria del frontend) y cookie de renovación `HttpOnly`, `SameSite=Strict`, `Secure` en producción, que rota en cada uso; reutilizar una vieja revoca toda la sesión. 15 minutos sin uso cierran la sesión. Una cuenta desactivada pierde el acceso de inmediato.
- **Cifrado por campo (AES-256-GCM).** El título y el detalle de cada indicación de salud, que pueden nombrar medicación o diagnósticos, y la copia del texto en la alerta de conflicto se guardan cifrados (`src/modulos/cifrado/cifrado.ts`): `nrc1:` + iv aleatorio, etiqueta y texto cifrado, con el nombre del campo como dato asociado (un valor copiado a otro campo no se descifra). La clave (`CLAVE_CIFRADO`, 32 bytes en base64, `openssl rand -base64 32`) vive solo en el entorno del servidor: un respaldo o una copia de la base no basta para leerlos. Es obligatoria en producción; en desarrollo y pruebas se usa una clave fija, solo para datos ficticios. La base rechaza texto plano en esos campos (`009_cifrado.sql`) y `npm run db:cifrar` cifra lo guardado antes. Los agentes reciben el texto descifrado, como cualquier fuente autorizada. **Rotar la clave:** (1) se genera una nueva, se pone en `CLAVE_CIFRADO` y la actual pasa a `CLAVES_CIFRADO_ANTERIORES` (separadas por comas) y se reinicia la API: desde ahí todo lo nuevo se cifra con la nueva y lo anterior se sigue leyendo (AES-GCM autentica, así que una clave que no corresponde falla en vez de entregar basura); (2) `npm run db:rotar-clave` recifra lo anterior con la nueva en una sola transacción: si algún valor no se descifra con ninguna clave, no cambia nada e informa cuál, sin su contenido; (3) se quita la anterior del entorno y se reinicia. Ojo con los respaldos: los hechos antes de rotar solo se leen con la clave anterior, que se guarda aparte mientras se conserven.
- **Entradas.** Todo cuerpo y parámetro se valida con Zod; identificadores UUID; tope de 64 KB por petición.
- **CSRF.** Toda petición que cambia algo debe venir del origen del frontend (`FRONTEND_ORIGEN`).
- **Errores.** Mensajes genéricos con código de seguimiento; el log no guarda cabeceras de autorización ni cookies.
- **Auditoría.** Cada ingreso, fallo, bloqueo, cambio de consentimiento y acceso denegado queda en `auditoria`, que es de solo inserción (un disparador rechaza UPDATE y DELETE incluso al dueño).
- **Límite de peticiones** por IP: 120/min en general y 10/min en autenticación.

## Conexión con el frontend

El frontend llama a `/api/...` en el mismo origen: en desarrollo, el proxy de Vite reenvía `/api` a `http://127.0.0.1:3001`, así la cookie `SameSite=Strict` funciona sin CORS. Los servicios de `frontend/src/api/http/` tienen las mismas firmas que `src/api/mock/` (ver el README del frontend).

## Pendiente (siguientes sprints)

- Búsqueda semántica con vectores (pgvector, tabla `fragmento` de `003_vectores.sql`, que se omite si la extensión no está instalada) y un proveedor de embeddings: reemplazaría al adaptador de texto completo de `BuscadorRegistros`. Los documentos PDF (`documento`) aún no se suben ni se fragmentan.
