import { expect, test, type Page } from '@playwright/test'

/**
 * 13 recorridos de punta a punta de la demo, uno por flujo crítico del guion.
 * Corren contra datos ficticios (localStorage), sin backend ni base de datos.
 */

const CLAVE = 'neurored-demo-2026'
const RESPALDO = 'NR-RESPALDO-01'

async function ingresar(page: Page, email: string, dosPasos = false) {
  await page.goto('/ingresar')
  await page.getByLabel('Correo electrónico').fill(email)
  await page.getByLabel('Contraseña', { exact: true }).fill(CLAVE)
  await page.getByRole('button', { name: 'Ingresar' }).click()
  if (dosPasos) {
    await expect(page.getByRole('heading', { name: 'Verificación en 2 pasos' })).toBeVisible()
    await page.getByRole('button', { name: 'Usar un código de respaldo' }).click()
    await page.getByLabel('Código de respaldo').fill(RESPALDO)
    await page.getByRole('button', { name: 'Verificar' }).click()
  }
  // Espera a que la sesión quede guardada y la app navegue: un `goto` inmediato
  // interrumpiría el guardado y la recarga volvería a "Ingresar".
  await page.waitForURL((url) => !url.pathname.startsWith('/ingresar'))
}

test('familia: la cuidadora ingresa con correo y contraseña', async ({ page }) => {
  await ingresar(page, 'marcela@neurored.test')
  await expect(page.getByRole('heading', { level: 1, name: 'Hola, Marcela' })).toBeVisible()
  await expect(page.getByText('Tarea de hoy', { exact: true })).toBeVisible()
})

test('terapeuta: completa la verificación en 2 pasos con un código de respaldo', async ({ page }) => {
  await ingresar(page, 'daniela@neurored.test', true)
  await expect(page.getByRole('heading', { level: 1, name: 'Pendientes' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Niños' })).toBeVisible()
})

test('docente: entra a sus estudiantes y no ve diagnósticos', async ({ page }) => {
  await ingresar(page, 'rodrigo@neurored.test')
  await expect(page.getByRole('heading', { level: 1, name: 'Mis estudiantes' })).toBeVisible()
  await page.locator('a[href="/docente/estudiantes/n1"]:visible').first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Orientación para el aula' })).toBeVisible()
  await expect(page.getByText(/No ve diagnósticos ni medicación/)).toBeVisible()
})

test('salud: entra a sus pacientes y abre la evolución integral', async ({ page }) => {
  await ingresar(page, 'soto@neurored.test', true)
  await expect(page.getByRole('heading', { level: 1, name: 'Mis pacientes' })).toBeVisible()
  await page.locator('a[href="/salud/pacientes/n1"]').first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Evolución integral' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Objetivo principal' })).toBeVisible()
})

test('administración: entra al panel de impacto y ve las secciones nuevas', async ({ page }) => {
  await ingresar(page, 'admin@neurored.test', true)
  await expect(page.getByRole('heading', { level: 1, name: 'Impacto' })).toBeVisible()
  await page.getByRole('link', { name: 'Personas', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Personas' })).toBeVisible()
  await page.getByRole('link', { name: 'Niños', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Niños' })).toBeVisible()
})

test('familia: marca el resultado de la tarea de hoy', async ({ page }) => {
  await ingresar(page, 'marcela@neurored.test')
  await page.getByRole('link', { name: 'Ver tarea de hoy' }).click()
  await page.getByRole('button', { name: 'Funcionó', exact: true }).click()
  await expect(page.getByRole('heading', { name: '¿Cómo resultó hoy?' })).toBeVisible()
  await page.getByRole('button', { name: 'Guardar', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Registro guardado' })).toBeVisible()
  await expect(page.getByText('¡Gracias, Marcela!')).toBeVisible()
})

test('familia: pregunta al Agente Acompañante sobre la tarea', async ({ page }) => {
  await ingresar(page, 'marcela@neurored.test')
  await page.getByRole('link', { name: 'Ver tarea de hoy' }).click()
  await page.getByRole('button', { name: '¿Qué hago si no quiere hacerla?' }).click()
  await expect(page.getByText(/primer paso/i)).toBeVisible()
})

test('familia: pide ayuda urgente y ve los canales de emergencia', async ({ page }) => {
  await ingresar(page, 'marcela@neurored.test')
  await page.goto('/familia/ayuda')
  await expect(page.getByRole('heading', { level: 1, name: 'Ayuda' })).toBeVisible()
  await page.getByRole('link', { name: 'Necesito ayuda ahora' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Ayuda ahora' })).toBeVisible()
  await expect(page.getByText(/Ya avisamos a la terapeuta/)).toBeVisible()
  await expect(page.getByText(/131/).first()).toBeVisible()
})

test('docente: registra una observación del aula', async ({ page }) => {
  await ingresar(page, 'rodrigo@neurored.test')
  await page.locator('a[href="/docente/estudiantes/n1"]:visible').first().click()
  await page.getByRole('link', { name: 'Registrar observación de hoy' }).click()
  await page.getByText('Media', { exact: true }).click()
  await page.getByLabel('¿Cómo se reguló?').fill('Participó con apoyo visual y una pausa breve.')
  await page.getByRole('button', { name: 'Enviar al equipo' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Observación enviada' })).toBeVisible()
  await expect(page.getByText(/llegó al plan/)).toBeVisible()
})

test('administración: crea una cuenta de cuidadora con invitación', async ({ page }) => {
  await ingresar(page, 'admin@neurored.test', true)
  await page.goto('/admin/personas')
  await expect(page.getByRole('heading', { level: 1, name: 'Personas' })).toBeVisible()
  await page.getByRole('link', { name: 'Agregar persona' }).click()
  await page.getByLabel('Nombre', { exact: true }).fill('Camila Torres')
  await page.getByLabel('Correo', { exact: true }).fill('camila@neurored.test')
  await page.getByRole('button', { name: 'Crear cuenta' }).click()
  await expect(page.getByText(/Cuenta creada/)).toBeVisible()
  await expect(page.getByRole('link', { name: /Camila Torres/ }).first()).toBeVisible()
})

test('administración: crea una ficha, vincula a la familia y registra el consentimiento', async ({ page }) => {
  await ingresar(page, 'admin@neurored.test', true)
  await page.goto('/admin/ninos')
  await expect(page.getByRole('heading', { level: 1, name: 'Niños' })).toBeVisible()
  await page.getByRole('link', { name: 'Agregar niño o niña' }).click()
  await page.getByLabel('Código de ficha').fill('NR-0201')
  await page.getByLabel('Inicial').fill('S.')
  await page.getByRole('button', { name: 'Crear ficha' }).click()
  await expect(page.getByText(/Ficha NR-0201 creada/)).toBeVisible()

  await page.locator('a[href^="/admin/ninos/"]:visible').filter({ hasText: 'NR-0201' }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Ficha de S.' })).toBeVisible()
  // La ficha administrativa nunca muestra datos clínicos.
  await expect(page.getByRole('heading', { name: /Registros|Historial|Plan vivo/ })).toHaveCount(0)

  await page.getByRole('button', { name: 'Vincular persona' }).click()
  let dialogo = page.getByRole('dialog')
  await dialogo.getByLabel('Persona').selectOption({ label: 'Marcela P. · Cuidador/a' })
  await dialogo.getByLabel('Parentesco').fill('Madre y representante legal')
  await dialogo.getByRole('checkbox', { name: /representante legal/ }).check()
  await dialogo.getByRole('button', { name: 'Vincular', exact: true }).click()
  await expect(page.getByText('Madre y representante legal')).toBeVisible()

  await page.getByRole('button', { name: 'Vincular persona' }).click()
  dialogo = page.getByRole('dialog')
  await dialogo.getByLabel('Persona').selectOption({ label: 'Daniela M. · Terapeuta' })
  await dialogo.getByRole('button', { name: 'Vincular', exact: true }).click()
  await expect(page.getByText('Daniela M.')).toBeVisible()

  await page.getByRole('button', { name: 'Registrar consentimiento' }).click()
  dialogo = page.getByRole('dialog')
  await dialogo.getByLabel('Persona').selectOption({ label: 'Daniela M. · Terapeuta' })
  await dialogo.getByRole('button', { name: 'Registrar y autorizar' }).click()
  await expect(page.getByText('Consentimiento registrado')).toBeVisible()
  await expect(page.getByText('Vigente', { exact: true })).toBeVisible()
})

test('acceso: crea una contraseña nueva desde el enlace de recuperación', async ({ page }) => {
  await page.goto('/restablecer#demo-recuperacion-neurored-2026-enlace-de-un-uso')
  await expect(page.getByRole('heading', { level: 1, name: 'Cree una contraseña nueva' })).toBeVisible()
  await page.getByLabel('Contraseña nueva').fill('una clave nueva 2026')
  await page.getByLabel('Repita la contraseña').fill('una clave nueva 2026')
  await page.getByRole('button', { name: 'Guardar contraseña' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Listo: su contraseña cambió' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Ingresar' })).toBeVisible()
})

test('administración: no puede entrar a rutas de otro perfil ni ver datos clínicos', async ({ page }) => {
  await ingresar(page, 'rodrigo@neurored.test')
  await page.goto('/admin')
  await expect(page.getByRole('heading', { level: 1, name: 'No tiene acceso a esta información' })).toBeVisible()
  await expect(page).toHaveURL(/\/sin-permiso$/)

  await page.evaluate(() => sessionStorage.clear())
  await ingresar(page, 'admin@neurored.test', true)
  await page.goto('/admin/ninos/n1')
  await expect(page.getByRole('heading', { level: 1, name: 'Ficha de T.' })).toBeVisible()
  await expect(page.getByRole('heading', { name: /Registros|Historial|Plan vivo/ })).toHaveCount(0)
  await expect(page.getByText(/Diagnóstico|Medicación|Somnolencia/)).toHaveCount(0)
})
