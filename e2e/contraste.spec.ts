import { expect, test } from '@playwright/test';

import { contrasteDe, irA, preparar } from './fincore-simulada';

const MINIMO = 4.5;

const AUXILIAR = {
  cuenta: '1105', saldo_inicial: 100, total_debitos: 50, total_creditos: 0, saldo_final: 150,
  movimientos: [{ entry_id: 'e1', numero: 'CC-1', fecha: '2026-02-01', tipo: 'CC', origen: 'MANUAL', comprobante: 'Prueba', linea: 1, cuenta: '1105', descripcion: 'detalle de prueba', tercero: 'Tercero de prueba', tercero_id: 't1', cc: null, documento_ref: null, debito: 50, credito: 0, saldo: 150 }],
};

test('fila elegida en oscuro cumple 4,5:1', async ({ page }) => {
  await preparar(page, ruta => (ruta === '/reportes/auxiliar' ? AUXILIAR : ruta === '/comprobantes/e1' ? { id: 'e1', numero: 'CC-1', estado: 'CONTABILIZADO', periodo: 2, anio: 2026, lineas: [], total_debito: 50, total_credito: 50, descripcion: 'x', tipo: 'CC', fecha: '2026-02-01', origen: 'MANUAL' } : undefined), { oscuro: true });
  await irA(page, 'auxiliar?cuenta=1105&desde=2026-01-01&hasta=2026-12-31');
  const fila = page.locator('[role=row][aria-rowindex="3"]');
  await expect(fila).toBeVisible({ timeout: 30_000 });
  await fila.click();
  await expect(page.locator('.gv-fila--sel')).toBeVisible();
  await page.keyboard.press('Escape');
  const r = await contrasteDe(page, '.gv-fila--sel .gv-celda');
  console.log('fila elegida', JSON.stringify(r));
  expect(r!.ratio).toBeGreaterThanOrEqual(MINIMO);
  const enlace = await contrasteDe(page, '.gv-fila--sel .fin-enlace');
  console.log('enlace en fila elegida', JSON.stringify(enlace));
  expect(enlace!.ratio).toBeGreaterThanOrEqual(MINIMO);
});

test('overlay del CDK (menú de período) en oscuro cumple 4,5:1', async ({ page }) => {
  await preparar(page, () => undefined, { oscuro: true });
  await irA(page, 'auxiliar');
  await page.locator('.fin-periodo__valor').click({ timeout: 30_000 });
  await expect(page.locator('.fin-menu-periodo__anios button').first()).toBeVisible();
  const resultados: Record<string, unknown> = {};
  for (const [nombre, sel] of [
    ['año activo', '.cdk-overlay-container .fin-menu-periodo__anios button.activo'],
    ['mes activo', '.cdk-overlay-container .fin-menu-periodo__meses .mat-mdc-menu-item.activo'],
    ['mes', '.cdk-overlay-container .fin-menu-periodo__meses .mat-mdc-menu-item:not(.activo) .mat-mdc-menu-item-text'],
    ['año', '.cdk-overlay-container .fin-menu-periodo__anios button:not(.activo)'],
  ] as const) {
    const r = await contrasteDe(page, sel);
    resultados[nombre] = r;
    if (r) expect.soft(r.ratio, nombre).toBeGreaterThanOrEqual(MINIMO);
  }
  console.log('overlay', JSON.stringify(resultados));

  await page.keyboard.press('Escape');
  await page.locator('.fin-empresa').click();
  await expect(page.locator('.fin-menu-empresas .mat-mdc-menu-item').first()).toBeVisible();
  const empresa = await contrasteDe(page, '.cdk-overlay-container .fin-menu-empresas .mat-mdc-menu-item-text');
  console.log('menú de empresas', JSON.stringify(empresa));
  expect.soft(empresa!.ratio).toBeGreaterThanOrEqual(MINIMO);
  await page.keyboard.press('Escape');

  await page.locator('[mattooltip], .fin-icono').first().hover();
  await page.locator('.fin-icono').first().hover();
  const tip = page.locator('.cdk-overlay-container .mdc-tooltip__surface');
  if (await tip.first().isVisible({ timeout: 3000 }).catch(() => false)) {
    const r = await contrasteDe(page, '.cdk-overlay-container .mdc-tooltip__surface');
    console.log('tooltip', JSON.stringify(r));
    expect.soft(r!.ratio).toBeGreaterThanOrEqual(MINIMO);
  } else {
    console.log('tooltip: no apareció');
  }
});
