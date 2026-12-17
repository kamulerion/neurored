# NeuroRed

[![CI](https://github.com/camisauurus/neurored/actions/workflows/ci.yml/badge.svg)](https://github.com/camisauurus/neurored/actions/workflows/ci.yml)

Plataforma web para acompañar a niños y niñas con desafíos en su desarrollo y a sus familias. Cinco perfiles —familia, terapeuta, docente/PIE, salud y administración— trabajan sobre un mismo plan vivo, con permisos por vínculo y consentimiento, y cuatro agentes de IA que proponen y traducen sin decidir por las personas.

Proyecto Integrado **TIHV43** (INACAP). Todos los datos son **ficticios**: no se usan datos reales de niños, niñas ni familias.

> **Demo en vivo:** https://neurored.bot.cd — Vultr Santiago, dominio propio, HTTPS automático y datos ficticios. La operación del servidor está en [`deploy/README.md`](deploy/README.md).

## Arquitectura

```
frontend/   React 19 + Vite 8 + TypeScript + Tailwind 4   http://localhost:5173
backend/    Fastify 5 + Zod + PostgreSQL (RLS)            http://127.0.0.1:3001
agentes/    FastAPI + Python 3.13 (4 agentes, simulado)   http://127.0.0.1:8001
            PostgreSQL 17 local                           localhost:5433
```

El frontend llama a la API en el mismo origen (`/api` proxied). La API es la única que habla con los agentes, con clave compartida y datos ya filtrados por vínculo y consentimiento. La base aplica las mismas reglas con Row Level Security.

## Puesta en marcha

Requisitos: Node.js 22+, Python 3.13+, PostgreSQL 17 (pgvector opcional) y `bash`.

```bash
# 1) Configuración (una sola vez)
cp backend/.env.example backend/.env     # DATABASE_URL, TEST_DATABASE_URL, JWT_SECRETO
cp agentes/.env.example agentes/.env     # la misma AGENTES_CLAVE (32+ caracteres) que backend/.env

# 2) Base local propia en localhost:5433 (una sola vez; ver backend/README.md)
# 3) Todo el stack, migraciones y semilla si la base está vacía
./dev.sh start
```

Si es la primera vez que se crea la base local, sigue los pasos de `backend/README.md` (§ «Base local propia»). El arranque crea el `venv` de los agentes e instala dependencias si faltan.

| Servicio | Dirección |
|---|---|
| App | http://localhost:5173 |
| API | http://127.0.0.1:3001/api/salud |
| Agentes | http://127.0.0.1:8001/salud |
| PostgreSQL | localhost:5433 |

### Cuentas demo

Clave para todas: `neurored-demo-2026`.

| Correo | Perfil | 2 pasos |
|---|---|---|
| `marcela@neurored.test` | Familia | No |
| `daniela@neurored.test` | Terapeuta | Sí |
| `rodrigo@neurored.test` | Docente / PIE | No |
| `soto@neurored.test` | Salud | Sí |
| `admin@neurored.test` | Administración | Sí |

Segundo paso: secreto TOTP `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP` o el código de respaldo `NR-RESPALDO-01`, **reutilizable sin límite** en las cuentas demo `@neurored.test`. En cuentas reales, cada código de respaldo sirve una sola vez.

Para usar Claude real en lugar del proveedor simulado (solo Haiku 5.5, por costo):

```bash
./dev.sh anthropic      # pide la API key, la guarda en agentes/.env y prueba la conexión
./dev.sh anthropic off  # vuelve a simulado
```

## Comandos

```bash
./dev.sh start | stop | restart | status | logs [agentes|backend|frontend]
```

| Comando | Qué hace |
|---|---|
| `cd backend && npm run dev` | API con recarga |
| `cd frontend && npm run dev` | App con recarga |
| `cd agentes && .venv/bin/python -m uvicorn app.main:app --port 8001` | Agentes |
| `cd backend && npm run db:reset` | Borra y recrea la base con la semilla ficticia |

### Pruebas

| Comando | Última corrida (2026-12-10) |
|---|---|
| `cd agentes && .venv/bin/python -m pytest -q` | 39 pasadas |
| `cd backend && npm run typecheck` | 0 errores |
| `cd backend && npm test` | 61 pasadas |
| `cd backend && npm run test:int` | 118 pasadas (PostgreSQL 17) |
| `cd frontend && npm run lint` | 0 avisos |
| `cd frontend && npm test` | 83 pasadas, 30 omitidas (contrato sin API) |
| `NEURORED_API_URL=http://127.0.0.1:3001 npx vitest run src/api/http/contrato.node.test.ts` | 30 pasadas contra la API real |
| `cd frontend && npm run test:e2e` | 13 flujos pasados (Playwright) |
| `cd backend && npm run test:carga -- --connections 200 --duration 10` | 105 req/s, p50 1.9 s, p99 2.1 s, 0 errores* |
| `cd backend && npm run test:carga:endpoints` | p99 con 10 conexiones: familia 140 ms, pendientes 79 ms, plan vivo 183 ms, impacto 266 ms, personas 37 ms, salud 75 ms** |

\* Medición local de `GET /api/familia/inicio` con 200 conexiones durante 10 s; varía según el equipo. No se usa en CI.
\** Medición local del 10-12-2026 con autocannon, 10 conexiones durante 5 s por endpoint y datos ficticios. No se usa en CI.

## Probar NeuroRed con Docker

Con [Docker](https://docs.docker.com/get-docker/) instalado basta un comando en la raíz del repositorio:

```bash
docker compose up --build
```

Cuando termine de arrancar, abra **http://localhost:8080** (use `localhost`, no `127.0.0.1`: la API solo acepta peticiones de ese origen). La primera vez la base se llena con los datos ficticios de la semilla:

| Perfil | Correo | 2 pasos |
|---|---|---|
| Familia | `marcela@neurored.test` | — |
| Terapeuta | `daniela@neurored.test` | código de la app autenticadora con el secreto `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP`, o el código de respaldo `NR-RESPALDO-01` |
| Docente | `rodrigo@neurored.test` | — |
| Salud | `soto@neurored.test` | igual que la terapeuta |
| Administración | `admin@neurored.test` | igual que la terapeuta |

Clave de todas las cuentas: `neurored-demo-2026`. Los correos (invitaciones, recuperación de contraseña) no se envían: aparecen con su enlace en `docker compose logs api`.

Son cuatro contenedores (`compose.yaml`): PostgreSQL 17, la API (migra y siembra al arrancar), el servicio de agentes en Python con el proveedor simulado y el frontend servido por nginx, que reenvía `/api` a la API en el mismo origen. Solo el puerto 8080 queda abierto, y únicamente en la propia máquina. `docker compose down` lo detiene conservando los datos; `docker compose down -v` los borra y la próxima vez se vuelve a sembrar.

**Solo para demostración:** las claves de `compose.yaml` son públicas, la base usa el superusuario de PostgreSQL y no hay HTTPS. Para mostrarlo a otros equipos de la red local, cambie el puerto a `"8080:80"` y defina `NEURORED_ORIGEN` con la dirección que se abrirá (por ejemplo `NEURORED_ORIGEN=http://192.168.1.20:8080 docker compose up`).

## Integración continua

En cada pull request y en cada push a `main`, GitHub Actions (`.github/workflows/ci.yml`) corre:

| Trabajo | Qué revisa |
|---|---|
| Agentes (Python) | `pytest` del servicio de agentes (proveedor simulado) |
| Backend | `typecheck`, pruebas unitarias e integración contra PostgreSQL 17 (incluye el contrato backend ↔ agentes en Python) |
| Frontend | `lint`, `build` y pruebas (incluye accesibilidad con axe) |
| E2E | Los 13 flujos de los cinco perfiles con Playwright, sobre la app en modo ficticio |
| Contrato frontend ↔ API | Levanta la API sobre una base recién sembrada y compara cada respuesta con los datos ficticios de las pantallas |
| Docker Compose | Construye y levanta los cuatro contenedores, revisa el frontend y la API por el mismo origen, repite el contrato a través del nginx y comprueba que reiniciar no duplica la semilla |

Solo usa datos ficticios y agentes simulados: no necesita secretos ni modelo de lenguaje.

## Estructura

```
neurored/
  backend/    API Fastify, migraciones (001–011), semilla y pruebas de integración
  frontend/   app React, mocks que replican la API y pruebas E2E
  agentes/    servicio FastAPI con Analista, Traductor, Orquestador y Acompañante
  dev.sh      arranque y parada local en un comando
  RUNBOOK.md  operación, diagnóstico y demo
```

## Seguridad y privacidad

- Denegar por defecto: rol + vínculo vigente + consentimiento, en el servicio **y** en la base (RLS).
- La administración nunca recibe datos clínicos individuales; solo cifras agregadas y datos de aprovisionamiento.
- 2 pasos obligatorio para terapeutas, salud y administración; Argon2id, bloqueo tras intentos fallidos, sesiones rotativas.
- Datos de salud cifrados por campo con AES-256-GCM; clave fuera de la base y rotación soportada.
- Agentes sin acceso a la base: reciben solo lo autorizado, seudonimizado y con salidas estructuradas.

## Documentación

- [Backend](backend/README.md) — API, migraciones, seguridad y pruebas.
- [Frontend](frontend/README.md) — pantallas, mocks y conexión con la API.
- [Agentes](agentes/README.md) — contrato, proveedores y OWASP LLM.
- [Runbook](RUNBOOK.md) — operación, diagnóstico y guion de demo.
- [Despliegue en VPS con Docker](deploy/README.md) — Vultr, Caddy/TLS, Compose, respaldos y actualización.
