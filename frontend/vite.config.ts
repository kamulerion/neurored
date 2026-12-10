/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  // La API de Node (backend/) se sirve en el mismo origen: así la cookie de renovación
  // SameSite=Strict funciona sin CORS.
  server: {
    proxy: { '/api': 'http://127.0.0.1:3001' },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    globals: true,
    // Las pruebas de Playwright viven en e2e/ y se ejecutan aparte.
    include: ['src/**/*.{test,spec}.?(c|m)[jt]s?(x)'],
  },
})
