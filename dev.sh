#!/usr/bin/env bash
# NeuroRed · arranque local en un comando.
#
#   ./dev.sh start     enciende PostgreSQL, aplica migraciones y levanta agentes, API y app
#   ./dev.sh stop      detiene lo que haya iniciado este script y PostgreSQL local
#   ./dev.sh restart   stop + start
#   ./dev.sh status    muestra el estado de los cuatro servicios
#   ./dev.sh logs [servicio]   sigue los registros (agentes | backend | frontend)
#
# Solo para desarrollo, con datos ficticios. En Windows se recomienda WSL o seguir el README.
set -euo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REGISTRO="$RAIZ/.logs"
ACCION="${1:-start}"
SERVICIOS=(agentes backend frontend)

mkdir -p "$REGISTRO"

rojo() { printf '\033[31m%s\033[0m\n' "$*" >&2; }
verde() { printf '\033[32m%s\033[0m\n' "$*"; }
info() { printf '\033[36m%s\033[0m\n' "$*"; }

necesita() {
  command -v "$1" >/dev/null 2>&1 || {
    rojo "Falta '$1' en PATH."
    exit 1
  }
}

respuesta_ok() { curl -fsS --max-time 2 "$1" >/dev/null 2>&1; }

esperar() { # nombre url intentos
  local nombre="$1" url="$2" intentos="${3:-60}" i
  for ((i = 1; i <= intentos; i++)); do
    if respuesta_ok "$url"; then return 0; fi
    sleep 1
  done
  rojo "✗ $nombre no respondió en $url"
  if [[ -f "$REGISTRO/$nombre.log" ]]; then
    echo "Últimas líneas de $nombre:" >&2
    tail -n 20 "$REGISTRO/$nombre.log" >&2 || true
  fi
  return 1
}

preparar_dependencias() {
  necesita node
  necesita npm
  necesita curl
  necesita python3
  necesita setsid

  if [[ ! -f "$RAIZ/backend/.env" || ! -f "$RAIZ/agentes/.env" ]]; then
    rojo "Faltan archivos de entorno. Créalos una vez:"
    echo "  cp backend/.env.example backend/.env"
    echo "  cp agentes/.env.example agentes/.env"
    echo "Completa DATABASE_URL, TEST_DATABASE_URL y JWT_SECRETO en backend/.env;"
    echo "y usa la misma AGENTES_CLAVE (32+ caracteres) en backend/.env y agentes/.env."
    exit 1
  fi

  if [[ ! -d "$RAIZ/backend/node_modules" ]]; then
    info "→ Instalando dependencias del backend (npm ci)…"
    (cd "$RAIZ/backend" && npm ci)
  fi
  if [[ ! -d "$RAIZ/frontend/node_modules" ]]; then
    info "→ Instalando dependencias del frontend (npm ci)…"
    (cd "$RAIZ/frontend" && npm ci)
  fi
  if [[ ! -x "$RAIZ/agentes/.venv/bin/python" ]]; then
    info "→ Creando entorno de los agentes (venv + pip)…"
    (cd "$RAIZ/agentes" && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt)
  fi
}

iniciar_postgres() {
  if (cd "$RAIZ/backend" && npm run --silent db:local -- status >/dev/null 2>&1); then
    verde "✓ PostgreSQL ya estaba encendido (localhost:5433)"
    return 0
  fi
  info "→ Encendiendo PostgreSQL local (localhost:5433)…"
  (cd "$RAIZ/backend" && npm run --silent db:local -- start)
  if ! (cd "$RAIZ/backend" && npm run --silent db:local -- status >/dev/null 2>&1); then
    rojo "✗ PostgreSQL no quedó disponible. Revisa backend/.pgdata/servidor.log"
    exit 1
  fi
}

migrar_y_sembrar() {
  info "→ Aplicando migraciones pendientes…"
  (cd "$RAIZ/backend" && npm run --silent db:migrate)

  local usuarios
  usuarios="$(cd "$RAIZ/backend" && node --input-type=module -e '
    import "dotenv/config"
    import pg from "pg"
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await c.connect()
    try {
      const r = await c.query("SELECT count(*)::int AS n FROM usuario")
      console.log(r.rows[0].n)
    } catch {
      console.log(0)
    } finally {
      await c.end()
    }
  ')"

  if [[ "$usuarios" == "0" ]]; then
    info "→ Base sin datos: cargando la semilla ficticia…"
    (cd "$RAIZ/backend" && npm run --silent db:seed)
  else
    verde "✓ Base con datos ($usuarios cuentas); no se vuelve a sembrar"
  fi
}

iniciar_servicio() { # nombre dir comando url
  local nombre="$1" dir="$2" comando="$3" url="$4"
  if respuesta_ok "$url"; then
    verde "✓ $nombre ya responde ($url); se reutiliza"
    return 0
  fi
  info "→ Iniciando $nombre…"
  (
    cd "$dir"
    setsid bash -c "$comando" >"$REGISTRO/$nombre.log" 2>&1 &
    echo $! >"$REGISTRO/$nombre.pid"
  )
  esperar "$nombre" "$url" 90
  verde "✓ $nombre listo ($url)"
}

iniciar_todo() {
  preparar_dependencias
  iniciar_postgres
  migrar_y_sembrar

  iniciar_servicio agentes "$RAIZ/agentes" \
    "exec .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8001 --log-level warning" \
    "http://127.0.0.1:8001/salud"

  iniciar_servicio backend "$RAIZ/backend" \
    "exec npm start" \
    "http://127.0.0.1:3001/api/salud"

  iniciar_servicio frontend "$RAIZ/frontend" \
    "exec npm run dev -- --host 127.0.0.1 --port 5173 --strictPort" \
    "http://127.0.0.1:5173/"

  echo
  verde "NeuroRed está listo:"
  echo "  App          http://localhost:5173"
  echo "  API          http://127.0.0.1:3001/api/salud"
  echo "  Agentes      http://127.0.0.1:8001/salud (simulado)"
  echo "  PostgreSQL   localhost:5433"
  echo
  echo "Cuentas demo (clave: neurored-demo-2026):"
  echo "  marcela@neurored.test  Familia"
  echo "  daniela@neurored.test  Terapeuta (2 pasos)"
  echo "  rodrigo@neurored.test  Docente / PIE"
  echo "  soto@neurored.test     Salud (2 pasos)"
  echo "  admin@neurored.test    Administración (2 pasos)"
  echo "  2 pasos: secreto JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP o código NR-RESPALDO-01 (un uso)."
  echo
  echo "Detener: ./dev.sh stop    Estado: ./dev.sh status    Registros: ./dev.sh logs"
}

detener_servicio() { # nombre
  local nombre="$1" archivo="$REGISTRO/$nombre.pid" pid
  if [[ ! -f "$archivo" ]]; then
    return 0
  fi
  pid="$(cat "$archivo")"
  if kill -0 "$pid" 2>/dev/null; then
    # Solo matar si el proceso sigue perteneciendo a este repositorio.
    if [[ -d "/proc/$pid" ]] && [[ "$(readlink "/proc/$pid/cwd" 2>/dev/null || true)" != "$RAIZ"* ]]; then
      rojo "· $nombre: el PID $pid ya no parece ser del proyecto; no se toca"
    else
      kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
      for _ in {1..20}; do
        kill -0 "$pid" 2>/dev/null || break
        sleep 0.25
      done
      kill -KILL -- "-$pid" 2>/dev/null || true
      echo "✓ $nombre detenido"
    fi
  fi
  rm -f "$archivo"
}

detener_todo() {
  local nombre
  for nombre in "${SERVICIOS[@]}"; do
    detener_servicio "$nombre"
  done
  if (cd "$RAIZ/backend" && npm run --silent db:local -- status >/dev/null 2>&1); then
    info "→ Deteniendo PostgreSQL local…"
    (cd "$RAIZ/backend" && npm run --silent db:local -- stop) || true
  fi
}

estado() {
  local etiqueta url
  if (cd "$RAIZ/backend" && npm run --silent db:local -- status >/dev/null 2>&1); then
    verde "✓ PostgreSQL  localhost:5433"
  else
    echo "· PostgreSQL  localhost:5433 (detenido)"
  fi
  for etiqueta in agentes:8001 backend:3001 frontend:5173; do
    nombre="${etiqueta%%:*}"
    case "$nombre" in
      agentes) url="http://127.0.0.1:8001/salud" ;;
      backend) url="http://127.0.0.1:3001/api/salud" ;;
      frontend) url="http://127.0.0.1:5173/" ;;
    esac
    if respuesta_ok "$url"; then
      verde "✓ ${nombre}  $url"
    else
      echo "· ${nombre}  detenido"
    fi
  done
}

ver_logs() {
  local servicio="${1:-}"
  if [[ -n "$servicio" ]]; then
    if [[ ! -f "$REGISTRO/$servicio.log" ]]; then
      rojo "No hay registro de '$servicio'. Servicios: agentes, backend, frontend."
      exit 1
    fi
    tail -n 50 -f "$REGISTRO/$servicio.log"
  else
    tail -n 50 -f "$REGISTRO"/*.log
  fi
}

case "$ACCION" in
  start) iniciar_todo ;;
  stop) detener_todo ;;
  restart)
    detener_todo
    iniciar_todo
    ;;
  status) estado ;;
  logs) shift || true; ver_logs "${1:-}" ;;
  -h | --help | help)
    sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
    ;;
  *)
    rojo "Acción desconocida: $ACCION (usa start, stop, restart, status o logs)"
    exit 1
    ;;
esac
