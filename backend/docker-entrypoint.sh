#!/usr/bin/env bash
# Arranque del contenedor: espera PostgreSQL, aplica migraciones y siembra solo una base vacía.
set -euo pipefail

: "${DATABASE_URL:?Falta DATABASE_URL}"

echo "[entrypoint] esperando PostgreSQL…"
for i in $(seq 1 60); do
  if node --input-type=module -e '
    import pg from "pg";
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    await c.end();
  ' >/dev/null 2>&1; then
    echo "[entrypoint] PostgreSQL disponible"
    break
  fi
  if [[ "$i" == "60" ]]; then
    echo "[entrypoint] PostgreSQL no respondió" >&2
    exit 1
  fi
  sleep 2
done

echo "[entrypoint] aplicando migraciones…"
npm run db:migrate

USUARIOS=$(node --input-type=module -e '
  import pg from "pg";
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    const r = await c.query("SELECT count(*)::int AS n FROM usuario");
    console.log(r.rows[0].n);
  } catch {
    console.log(0);
  } finally {
    await c.end();
  }
')

if [[ "$USUARIOS" == "0" ]]; then
  if [[ "${SEMBRAR_DEMO:-true}" == "true" ]]; then
    echo "[entrypoint] base vacía: cargando semilla ficticia…"
    # La semilla se niega con NODE_ENV/PRODUCCION de producción; para la demo se fuerza el modo de desarrollo.
    PRODUCCION=false NODE_ENV=development npm run db:seed
  else
    echo "[entrypoint] base vacía y SEMBRAR_DEMO=false: no se siembra"
  fi
else
  echo "[entrypoint] base con $USUARIOS usuarios; no se vuelve a sembrar"
fi

exec npm start
