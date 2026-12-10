# Runbook · NeuroRed

Operación local, diagnóstico y guion de demostración. Solo datos ficticios.

## Arranque y parada

```bash
./dev.sh start      # PostgreSQL + migraciones + agentes + API + app
./dev.sh status     # salud de los cuatro servicios
./dev.sh logs       # sigue los registros (o: ./dev.sh logs backend)
./dev.sh stop       # detiene los servicios y el PostgreSQL local
./dev.sh restart
```

El arranque aplica migraciones pendientes y siembra la base **solo si no tiene cuentas**. Los registros y PID quedan en `.logs/` (no se versiona).

### Conectar Anthropic (opcional)

```bash
./dev.sh anthropic      # pide la API key sin mostrarla, la guarda en agentes/.env,
                        # reinicia agentes y hace una llamada real de prueba
./dev.sh anthropic off  # vuelve al proveedor simulado (la key queda guardada)
```

La app sigue siendo local, pero la inferencia viaja a `api.anthropic.com`. Si el modelo por omisión (`claude-opus-5-5`) no existe en tu cuenta, define `AGENTES_MODELO` en `agentes/.env` y repite el comando. El comando desactiva la beta de respaldo por compatibilidad; si tu cuenta la soporta, pon `AGENTES_RESPALDO=true`. Si la prueba falla, el script vuelve solo a simulado y deja el detalle en `.logs/anthropic-prueba.log`.

### Primera vez en una máquina

1. Node.js 22+, Python 3.13+ y PostgreSQL 17 (pgvector opcional).
2. Crear la base local propia en `localhost:5433` siguiendo `backend/README.md` (§ «Base local propia»).
3. `cp backend/.env.example backend/.env` y `cp agentes/.env.example agentes/.env`; completar `DATABASE_URL`, `TEST_DATABASE_URL`, `JWT_SECRETO` y la misma `AGENTES_CLAVE` (32+ caracteres) en ambos.
4. `./dev.sh start`.

### Variables relevantes

| Variable | Dónde | Para qué |
|---|---|---|
| `DATABASE_URL` | `backend/.env` | Base de desarrollo (`localhost:5433/neurored`) |
| `TEST_DATABASE_URL` | `backend/.env` | Base de integración; se borra y recrea en cada corrida |
| `JWT_SECRETO` | `backend/.env` | Firma de tokens (32+ caracteres) |
| `AGENTES_URL` / `AGENTES_CLAVE` | `backend/.env` | Servicio de agentes; sin URL se usan los simulados del backend |
| `AGENTES_CLAVE` / `AGENTES_PROVEEDOR` | `agentes/.env` | Clave compartida y proveedor (`simulado` por omisión) |
| `VITE_USE_MOCKS` | `frontend/.env.local` | `false` para usar la API real; sin archivo, mocks |
| `ANTHROPIC_API_KEY` | entorno | Solo si `AGENTES_PROVEEDOR=anthropic` |

## Verificación rápida

```bash
./dev.sh status
curl -s http://127.0.0.1:3001/api/salud        # {"ok":true}
curl -s http://127.0.0.1:8001/salud            # {"ok":true,"proveedor":"simulado"}
curl -sI http://localhost:5173/ | head -1      # HTTP/1.1 200 OK
```

Pruebas (con la base local encendida):

```bash
(cd agentes && .venv/bin/python -m pytest -q)                  # 39
(cd backend && npm run typecheck && npm test)                  # 0 errores / 59
(cd backend && npm run test:int)                               # 118
(cd frontend && npm run lint && npm test && npm run build)     # limpio / 83
(cd frontend && npm run test:e2e)                              # 13
(cd frontend && NEURORED_API_URL=http://127.0.0.1:3001 \
  npx vitest run src/api/http/contrato.node.test.ts)                   # 30
(cd backend && npm run test:carga -- --connections 200 --duration 10)
(cd backend && npm run test:carga:endpoints)                # p99 por endpoint, 10 conexiones
```

La prueba de carga no forma parte de CI: mide `GET /api/familia/inicio` con 200 conexiones durante 10 s y desactiva el límite por IP solo en esa instancia.

## Diagnóstico

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| `function nr_admin_personas() does not exist` (500 en `/api/admin/personas`) | Código nuevo con base sin migrar | `cd backend && npm run db:migrate`; luego recargar |
| «No pudimos cargar esta información» en el panel | API caída o error 500 | `./dev.sh status`; `./dev.sh logs backend`; revisar `DATABASE_URL` |
| `ECONNREFUSED` en `/api/...` desde la app | API apagada o puerto 3001 ocupado | `./dev.sh stop && ./dev.sh start`; `ss -ltnp \| grep 3001` |
| Agentes responden 502 o «servicio no disponible» | `agentes` apagado o `AGENTES_CLAVE` distinta | `./dev.sh logs agentes`; comparar la clave en ambos `.env` |
| Código de 2 pasos rechazado | Reloj desincronizado o ventana vencida | Usar un código fresco (30 s) o `NR-RESPALDO-01` (un uso) |
| E2E: «Found another Vite dev process» | Otra instancia en el mismo proyecto | El config ya usa `--bypass-lock`; detener un Vite viejo en 4173/5173 |
| E2E: puerto 4173 ocupado | Proceso anterior colgado | `ss -ltnp \| grep 4173` y terminarlo |
| Base en estado inconsistente para la demo | Datos de ensayos | `cd backend && npm run db:reset` y `./dev.sh restart` |
| Migración falla por `vector` | pgvector no instalado | Es opcional: `003_vectores.sql` se omite con aviso; no bloquea |

### Reiniciar la demo desde cero

```bash
./dev.sh stop
cd backend && npm run db:reset && cd ..
./dev.sh start
```

Esto restaura la semilla, el código de respaldo `NR-RESPALDO-01` y las 39 familias ficticias del panel de impacto.

## Guion de demo (ciclo del Slide 9)

1. **Terapeuta** (`daniela@neurored.test`, 2 pasos): abrir un niño, pedir una propuesta al Agente Analista y aprobarla; revisar y aprobar la traducción para la familia.
2. **Familia** (`marcela@neurored.test`): ver la tarea publicada, registrar el resultado del día y preguntar al Agente Acompañante; responder la encuesta breve si está disponible.
3. **Docente** (`rodrigo@neurored.test`): ver la orientación aprobada y registrar una observación del aula.
4. **Salud** (`soto@neurored.test`, 2 pasos): registrar una indicación; si el Orquestador detecta un choque con una estrategia activa, la terapeuta recibe la alerta y la familia no ve la indicación hasta la revisión.
5. **Administración** (`admin@neurored.test`, 2 pasos): panel de impacto (solo cifras), Personas (altas con invitación) y Niños (ficha, vínculos y consentimientos).

Consejo: dejar `AGENTES_PROVEEDOR=simulado` para la demo reproducible; `anthropic` es opcional y requiere credenciales.

## Integración continua y entrega

`.github/workflows/ci.yml` corre en cada PR y push a `main`: agentes, backend (unitarias + integración), frontend (lint/build/pruebas), E2E y contrato frontend ↔ API. Para reproducir CI localmente, usar la lista de pruebas de arriba.

Antes de publicar:

```bash
./dev.sh stop                     # opcional: apagar servicios
git status                        # árbol limpio
(cd backend && npm run typecheck && npm test && npm run test:int)
(cd frontend && npm run lint && npm test && npm run build && npm run test:e2e)
(cd agentes && .venv/bin/python -m pytest -q)
git push origin main              # requiere credenciales de GitHub
```
