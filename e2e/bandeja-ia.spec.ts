/**
 * Bandeja de lectura con IA (IA-08): resaltado de los campos por revisar, ayuda de «en el PDF» y atajo Alt+J, con la API simulada. Cubre la pantalla, no el back.
 * Requiere el front compilado servido en E2E_BASE_URL.
 */
import { expect, test } from '@playwright/test';

const BASE = process.env['E2E_BASE_URL'];

const fila = { id: 'x1', archivo_id: 'a1', archivo: 'factura.pdf', clasificacion: 'PDF', tipo_documento: 'FACTURA', estado: 'EXTRAIDA', franja: 'BANDEJA', confianza_min: 0.6, hallazgos: 0, recibido_en: '2026-11-08' };
const detalle = {
  ...fila,
  aprobado1_por: null, aprobado1_en: null, puedo_aprobar: true, finales: null, correcciones: null,
  archivo: { id: 'a1', nombre: 'factura.pdf', clasificacion: 'PDF', sha256: 'x', descarga: '/ingesta/archivos/a1/original' },
  campos: { tipo_documento: 'FACTURA', emisor_nit: '900123456', emisor_nombre: 'Proveedor Sintético', numero: 'FE-1', fecha: '2026-09-20', subtotal: '100', iva: '19', total: '119' },
  confianza: { tipo_documento: 0.99, emisor_nit: 0.98, emisor_nombre: 0.98, numero: 0.6, fecha: 0.98, subtotal: 0.98, iva: 0.98, total: 0.98 },
  campos_en_texto: { emisor_nit: true, numero: true, fecha: true, subtotal: true, iva: true, total: false },
  hallazgos: [], propuesta: null,
};

test.skip(!BASE, 'Sin E2E_BASE_URL no hay aplicación que abrir');

test('resalta lo que hay que revisar y Alt+J lleva el foco', async ({ page }) => {
  await page.route('**/api/v1/fincore/ia/extracciones**', r => r.fulfill({ json: r.request().url().includes('/x1') ? detalle : [fila] }));
  await page.route('**/api/v1/fincore/ia/metricas**', r => r.fulfill({ json: { por_estado: [], por_franja: [], precision_por_campo: [], meta_por_campo: 0.95, llamadas: { total: 0, ok: 0, ms_promedio: 0 } } }));
  await page.route('**/api/v1/fincore/ia/llamadas**', r => r.fulfill({ json: [] }));
  await page.route('**/api/v1/fincore/ingesta/archivos/**', r => r.fulfill({ body: '%PDF-1.4', contentType: 'application/pdf' }));
  await page.route('**/api/**', r => {
    const url = r.request().url();
    if (url.includes('/ia/') || url.includes('/ingesta/')) return r.fallback();
    return r.fulfill({ json: url.includes('/empresas') ? [{ id: 'e1', codigo: 'E1', razon_social: 'Empresa sintética', nit: '900000019' }] : [] });
  });
  // Sesión simulada solo en este navegador: la API está interceptada y este token no es válido en ningún servicio.
  const carga = Buffer.from(JSON.stringify({ sub: 'e2e', exp: 4102444800 })).toString('base64url');
  const token = `e30.${carga}.firma-simulada`;
  await page.addInitScript((t: string) => {
    localStorage.setItem('fincore.empresa', 'e1');
    localStorage.setItem('token', t);
    localStorage.setItem('access_token', t);
    localStorage.setItem('user', JSON.stringify({ id: 'e2e', correo: 'e2e@ejemplo.invalid', rol: 'ADMIN', sucursalde: 'E2E' }));
  }, token);
  await page.goto(`${BASE}/#/dashboard/contabilidad/bandeja-ia?id=x1`);
  await expect(page.locator('[data-campo="numero"]')).toHaveClass(/bi-campo--revisar/);
  await expect(page.locator('[data-campo="total"]')).toHaveClass(/bi-campo--revisar/);
  await expect(page.locator('[data-campo="emisor_nit"]')).not.toHaveClass(/bi-campo--revisar/);
  await expect(page.locator('[data-campo="total"]')).toContainText('no hallado');
  await page.keyboard.press('Alt+j');
  await expect(page.locator('[data-campo="numero"] input')).toBeFocused();
  await page.keyboard.press('Alt+j');
  await expect(page.locator('[data-campo="total"] input')).toBeFocused();
});
