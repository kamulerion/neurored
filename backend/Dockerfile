# API Node.js de NeuroRed. Imagen de producción con migraciones y semilla al primer arranque.
FROM node:22-bookworm-slim

WORKDIR /app

# Se instalan también las dependencias de desarrollo porque `npm start` usa tsx.
COPY package*.json ./
RUN npm ci

COPY tsconfig*.json ./
COPY src ./src
COPY db ./db
COPY scripts ./scripts
COPY docker-entrypoint.sh ./

RUN chmod +x docker-entrypoint.sh && chown -R node:node /app

ENV NODE_ENV=production
USER node

EXPOSE 3001

ENTRYPOINT ["./docker-entrypoint.sh"]
