# NeuroRed · frontend (React + Vite) servido por nginx, que reenvía /api a la API en el mismo origen
# (así la cookie de renovación SameSite=Strict funciona sin CORS). Ver compose.yaml en la raíz.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Contra la API real, no los datos ficticios del navegador.
ENV VITE_USE_MOCKS=false
RUN npm run build

FROM nginx:1.29-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=5s --timeout=3s --retries=12 CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
