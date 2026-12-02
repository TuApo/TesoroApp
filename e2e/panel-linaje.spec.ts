import { expect, test } from '@playwright/test';

import { irA, preparar } from './fincore-simulada';

const COMPROBANTE = {
  id: 'c1', numero: 'RV-1', fecha: '2026-03-02', tipo: 'NC', estado: 'REVERSADO', periodo: 3, anio: 2026, origen: 'MANUAL', descripcion: 'Reversa de prueba',
  total_debito: 1000, total_credito: 1000, lineas: [], hash: null, hash_prev: null, reversal_of: 'c0', reversed_by: null, creado_por: 'x',
};

const fila = (i: number) => ({ entry_id: `e${i}`, numero: `CC-${i}`, fecha: '2026-02-01', tipo: 'CC', origen: 'MANUAL', comprobante: 'Prueba', linea: 1, cuenta: '1105', descripcion: `movimiento ${i}`, tercero: null, cc: null, documento_ref: null, debito: 10, credito: 0 });

test('el panel pagina por bloques, avisa y llega al linaje con soporte heredado', async ({ page }) => {
  const sesion = await preparar(page, (ruta, url) => {
    if (ruta === '/reportes/situacion-financiera') {
      return { anio: 2026, periodo: 12, secciones: { ACTIVO: [{ grupo: '11', nombre: 'Efectivo', valor: 12000 }] }, total_activo: 12000, total_pasivo: 0, patrimonio_contable: 9000, resultado_ejercicio: 2000, resultados_anteriores_sin_cerrar: 1000, total_pasivo_patrimonio: 12000, cuadra: true };
    }
    if (ruta === '/reportes/movimientos/pagina') {
      const offset = Number(url.searchParams.get('offset') ?? 0), limite = Number(url.searchParams.get('limite'));
      const hasta = Math.min(offset + limite, 1200);
      const filas = Array.from({ length: hasta - offset }, (_, k) => fila(offset + k));
      return { filas, total: 1200, truncado: hasta < 1200, totales: { debito: 12000, credito: 0 } };
    }
    if (ruta === '/comprobantes/e0') return COMPROBANTE;
    if (ruta === '/comprobantes/c1') return COMPROBANTE;
    if (ruta === '/comprobantes/e0/linaje' || ruta === '/comprobantes/c1/linaje') {
      return {
        comprobante: COMPROBANTE, origen: { origen: 'MANUAL' }, integridad_hash: null, bitacora: [], relacionados: [],
        soportes: [{ tipo: 'DOCUMENTO', titulo: 'Soporte original', detalle: {}, archivo: null, aprobaciones: null, heredado_de: 'c0' }],
      };
    }
    return undefined;
  });

  await irA(page, 'estados-financieros?vista=situacion&anio=2026&hasta=12&comparar=0');
  await expect(page.getByText('Resultados de años anteriores sin cerrar')).toBeVisible({ timeout: 30_000 });

  await page.locator('.ef-drill').first().click();
  const grilla = page.locator('app-fin-panel-lateral [role=grid]');
  await expect(grilla).toBeVisible();
  await expect(grilla).toHaveAttribute('aria-rowcount', '1202');
  await expect(page.getByText(/Cargadas 500 de 1200 líneas/)).toBeVisible();

  const pedido = sesion.peticiones.find(u => u.pathname.endsWith('/movimientos/pagina'))!;
  expect(pedido.searchParams.get('acumulado')).toBe('true');

  expect(await grilla.locator('cdk-virtual-scroll-viewport [role=row]').count()).toBeLessThan(100);

  await grilla.locator('cdk-virtual-scroll-viewport').evaluate(v => { v.scrollTop = 34 * 480; });
  await expect.poll(() => sesion.peticiones.some(u => u.pathname.endsWith('/movimientos/pagina') && u.searchParams.get('offset') === '500')).toBe(true);

  await grilla.locator('cdk-virtual-scroll-viewport').evaluate(v => { v.scrollTop = 0; });
  await grilla.locator('[aria-rowindex="2"]').click();
  await page.getByRole('button', { name: 'Linaje' }).click();
  await expect(page.getByText('Soporte heredado del comprobante original')).toBeVisible();
});
