# NeuroRed · API (Node.js + TypeScript). Ver compose.yaml en la raíz del repositorio.
FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
# tsx (devDependencies) ejecuta el TypeScript directamente, como `npm start`.
RUN npm ci && npm cache clean --force
COPY . .
USER node
ENV HOST=0.0.0.0 PORT=3001
EXPOSE 3001
HEALTHCHECK --interval=5s --timeout=3s --start-period=20s --retries=12 \
  CMD node -e "fetch('http://127.0.0.1:3001/api/salud').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
# Migra (y siembra los datos ficticios si SEMBRAR=true y la base está vacía) antes de levantar la API.
CMD ["sh", "-c", "node --import tsx scripts/preparar-base.ts && exec node --import tsx src/server.ts"]
