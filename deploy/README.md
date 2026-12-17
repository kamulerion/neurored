# Despliegue de NeuroRed en una VPS

Stack de producción con Docker Compose:

```
Internet → Caddy (TLS Let's Encrypt) → web (nginx + React)
                                           └── /api → api (Fastify) → PostgreSQL
                                                          └── agentes (FastAPI) → api.anthropic.com (Haiku 5.5)
```

Solo Caddy publica `80/443`. PostgreSQL, `api` y `agentes` quedan en la red interna de Docker.
La API corre con `PRODUCCION=true`, cookies `Secure`, HSTS y confianza en el proxy (`TRUST_PROXY=true`).
El frontend se compila con `VITE_USE_MOCKS=false` para hablar con la API real.

## Instancia de demostración

- **URL:** https://neurored.bot.cd
- **Dominio:** `neurored.bot.cd`, registrado gratis en DNSHE y delegado a dynv6 (`ns1/ns2/ns3.dynv6.com`)
- **Correo:** Resend con DKIM, SPF y CNAME verificados; remitente `no-responder@neurored.bot.cd`
- **Proveedor:** Vultr Cloud Compute, Santiago de Chile
- **Sistema:** Debian 13, 1 vCPU, 1 GB de RAM, 2,3 GB de swap
- **TLS:** Let's Encrypt automático mediante Caddy
- **Datos:** semilla ficticia (51 cuentas, 45 niños y niñas)

## 1. Crear la VPS

La instalación validada usa **Vultr Cloud Compute, Santiago de Chile**, Debian 13, 1 vCPU / 1 GB de RAM / 25 GB SSD y 2 GB de swap. Para producción con más tráfico, 2 vCPU / 4 GB es más cómodo.

1. Crea una instancia **Debian 13** o **Ubuntu 24.04/22.04**.
2. Asigna una **IP pública** y una **clave SSH** (no uses contraseña).
3. En el firewall del proveedor abre TCP **22, 80 y 443**.
4. Entra por SSH:

```bash
ssh root@IP_PUBLICA
```

En Vultr, el firewall se configura en **Products → servidor → Settings → Firewall**. Si el proveedor no tiene firewall, `ufw` en el sistema es suficiente.

## 2. Instalar Docker

En Debian/Ubuntu, con el instalador oficial:

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo systemctl enable --now docker
docker --version
docker compose version
```

Si la instancia tiene `ufw` activo:

```bash
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
```

Si usa `firewalld`:

```bash
sudo firewall-cmd --permanent --add-service=http
sudo firewall-cmd --permanent --add-service=https
sudo firewall-cmd --reload
```

## 3. Clonar el repositorio

```bash
git clone https://github.com/kamulerion/neurored.git
cd neurored/deploy
```

Si usas otro fork, reemplaza la URL por la de tu repositorio.

## 4. Configurar secretos

```bash
cp .env.example .env
chmod 600 .env
nano .env
```

Genera valores distintos:

```bash
openssl rand -hex 24       # POSTGRES_PASSWORD
openssl rand -base64 48    # JWT_SECRETO
openssl rand -base64 32    # CLAVE_CIFRADO
openssl rand -base64 48    # AGENTES_CLAVE
```

`DOMAIN` debe ser un dominio que apunte a la IP pública. Si no tienes dominio, usa
`IP_PUBLICA.sslip.io` (por ejemplo `203.0.113.10.sslip.io`): Caddy obtiene el certificado
de Let's Encrypt automáticamente, siempre que 80/443 estén abiertos.

`ANTHROPIC_API_KEY` se pega en `.env`; nunca se versiona. El modelo queda fijado a
`claude-haiku-5-5` por `docker-compose.yml` y por la validación del servicio de agentes.

### Correo real para invitaciones y recuperación

El envío SMTP se configura con estas variables:

```env
CORREO_MODO=smtp
SMTP_HOST=smtp.resend.com
SMTP_PUERTO=587
SMTP_USUARIO=resend
SMTP_CLAVE=re_...
CORREO_REMITENTE="NeuroRed <no-responder@neurored.bot.cd>"
```

El dominio remitente debe estar verificado en Resend (DKIM, SPF y CNAME). El usuario SMTP de
Resend es literalmente `resend` y la contraseña es la API key. El remitente debe pertenecer al
dominio verificado.

Al crear una persona desde **Administración → Personas**, la API envía la invitación real.
El enlace de recuperación también se envía por correo. Cuando se crea una alerta para el plan
(urgencia familiar, duda, cambio de permiso o conflicto de salud), la API envía un aviso genérico
a las terapeutas activas vinculadas que tengan la preferencia `alertas` activa, sin incluir datos
clínicos ni personales en el mensaje. Las direcciones `.test` de la demo se omiten para evitar rebotes.

## 5. Levantar el stack

```bash
# El primer build puede tardar; en una VPS de 1 GB construye una imagen a la vez
# para no agotar la memoria (la instancia de referencia tiene 2 GB de swap).
docker compose pull db caddy
docker compose build agentes
docker compose build api
docker compose build web
docker compose up -d

docker compose ps
docker compose logs -f api
```

El primer arranque:

- espera a PostgreSQL;
- aplica las 11 migraciones;
- si la base está vacía y `SEMBRAR=true`, carga la semilla ficticia (51 cuentas, 45 niños y niñas);
- inicia la API, que espera a los agentes;
- Caddy solicita el certificado TLS.

Verifica:

```bash
curl -fsS https://TU_DOMINIO/api/salud
curl -fsS https://TU_DOMINIO/
# Debe indicar "proveedor":"anthropic"
docker compose exec -T agentes python -c \
  "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8000/salud').read().decode())"
```

Abre `https://TU_DOMINIO` y entra con las cuentas demo:

- `marcela@neurored.test` / `neurored-demo-2026`
- `admin@neurored.test` / `neurored-demo-2026` + 2 pasos (`NR-RESPALDO-01`, reutilizable sin límite en cuentas demo, o secreto TOTP)

## 6. Operación

```bash
docker compose ps
docker compose logs -f api
docker compose logs -f agentes
docker compose logs -f caddy
docker compose restart api
```

Actualizar una versión:

```bash
git pull
docker compose build agentes
docker compose build api
docker compose build web
docker compose up -d
```

El arranque (`scripts/preparar-base.ts`) vuelve a aplicar migraciones; no vuelve a sembrar si ya hay usuarios.

Respaldo de PostgreSQL:

```bash
docker compose exec -T db pg_dump -U neurored -d neurored | gzip > "neurored-$(date +%F).sql.gz"
```

Restauración:

```bash
gunzip -c neurored-2026-12-10.sql.gz | docker compose exec -T db psql -U neurored -d neurored
```

Programa el respaldo y guárdalo fuera de la VPS. Prueba una restauración antes de la demo.

### Respaldo automático con systemd

El repositorio incluye `deploy/backup/` para ejecutar un respaldo diario a las 03:30 UTC con retención de 7 días:

```bash
sudo install -m 700 deploy/backup/neurored-backup.sh /usr/local/sbin/neurored-backup
sudo install -m 644 deploy/backup/neurored-backup.service /etc/systemd/system/
sudo install -m 644 deploy/backup/neurored-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now neurored-backup.timer

# Ejecutar y comprobar una copia inmediata
sudo systemctl start neurored-backup.service
sudo systemctl status neurored-backup.service --no-pager
ls -lh /opt/neurored/backups
gzip -t /opt/neurored/backups/neurored-*.sql.gz
```

El script usa el directorio `/opt/neurored/deploy`; si el proyecto está en otra ruta, ajusta `NEURORED_DEPLOY_DIR` y `NEURORED_BACKUP_DIR` en el servicio.

## 7. Seguridad

- `deploy/.env` debe estar en `chmod 600`; nunca se sube al repositorio.
- No publiques `5432`, `3001` ni `8000`: solo Caddy tiene puertos públicos.
- Usa SSH con clave, no contraseña; idealmente restringe el origen del puerto 22.
- Mantén el sistema y las imágenes al día: `sudo apt update && sudo apt upgrade`, `docker compose pull`.
- La API key de Anthropic se puede revocar desde la consola; si se filtra, revócala y crea otra.
- La contraseña de aplicación SMTP es una credencial más: vive solo en `deploy/.env` y conviene revocarla al terminar la demo.
- Para producción real, configura `CORREO_MODO=smtp` y un proveedor de correo, y activa respaldos externos.
- El proyecto usa **solo Haiku 5.5**. Cualquier otro `AGENTES_MODELO` hace fallar el arranque de los agentes, para evitar costos inesperados. Para la demo local sin VPS existe además `compose.yaml` en la raíz (agentes simulados, puerto 8080).

## 8. Problemas comunes

| Síntoma | Causa probable | Acción |
|---|---|---|
| Caddy no obtiene certificado | DNS no apunta a la IP o 80/443 cerrados | Revisa el firewall del proveedor, `dig DOMAIN`, `docker compose logs caddy` |
| `api` reinicia esperando la base | Contraseña o URL de PostgreSQL incorrecta | `docker compose logs db api`; revisa `POSTGRES_PASSWORD` |
| La web muestra datos ficticios | Se compiló con `VITE_USE_MOCKS` distinto de `false` | Reconstruye: `docker compose build --no-cache web` |
| Login falla con “sin conexión” | Estás en HTTP y `PRODUCCION=true` exige cookies Secure | Usa HTTPS (dominio o `IP.sslip.io`) |
| El Analista devuelve error 502 | La API key no tiene acceso a Haiku o se agotó el saldo | Revisa `docker compose logs agentes` y la consola de Anthropic |
| La API no ve la IP real | Proxy sin cabeceras | Ya se envían `X-Forwarded-For/Proto`; `TRUST_PROXY=true` está configurado |

## 9. Actualizar el repositorio desde esta máquina

El repositorio local se empuja a GitHub y la VPS hace `git pull`. No copies `.env` ni claves
privadas al repositorio. Para el primer push, usa una **deploy key** de solo escritura o un
token fine-grained guardado fuera del repo.
