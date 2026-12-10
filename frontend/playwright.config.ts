import { defineConfig, devices } from '@playwright/test'

/**
 * Pruebas de punta a punta sobre la app completa con datos ficticios.
 * No necesitan PostgreSQL, backend ni agentes: el navegador usa `src/api/mock`.
 * Para probar contra la API real, levante el stack y quite VITE_USE_MOCKS del webServer.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : 2,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 30_000,
  expect: { timeout: 8_000 },
  use: {
    baseURL: 'http://127.0.0.1:4173',
    locale: 'es-CL',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    // --bypass-lock: permite esta instancia aislada aunque el dev server normal (5173) esté encendido.
    command: 'npm run dev -- --host 127.0.0.1 --port 4173 --strictPort --bypass-lock',
    url: 'http://127.0.0.1:4173',
    // El .env.local del repositorio apunta a la API real; aquí se fuerza el modo ficticio.
    env: { VITE_USE_MOCKS: 'true' },
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
