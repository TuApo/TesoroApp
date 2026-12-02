import { Page, Route } from '@playwright/test';

/**
 * Sesión y API simuladas para probar FinCore en la app compilada sin backend.
 * E2E_URL es la salida de `ng build` servida por un estático; nada sale a la red.
 */
export const BASE = process.env['E2E_URL'] ?? 'http://127.0.0.1:4310';

const EMPRESA = {
  id: 'e1', tenant_id: 't1', codigo: 'DEMO', nit: '900000001', dv: '1', razon_social: 'Empresa de prueba SAS', nombre_corto: 'Demo', marco_niif: 'PLENAS',
  moneda_funcional: 'COP', sector: 'SERVICIOS', municipio_dane: null, direccion: null, email: null, telefono: null, responsabilidades: null, vigilada_supersociedades: false,
};

function jwt(): string {
  const b = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b({ alg: 'none' })}.${b({ sub: 'u1', nombre: 'Persona Prueba', exp: Math.floor(Date.now() / 1000) + 3600 })}.x`;
}

export type Respuestas = (ruta: string, url: URL) => unknown | undefined;

export interface Sesion { peticiones: URL[] }

export async function preparar(page: Page, respuestas: Respuestas, opciones: { oscuro?: boolean } = {}): Promise<Sesion> {
  const sesion: Sesion = { peticiones: [] };
  await page.addInitScript(([token, oscuro]) => {
    localStorage.setItem('token', token as string);
    localStorage.setItem('Authorization', token as string);
    if (oscuro) localStorage.setItem('tuapo.ui.tema', 'oscuro');
  }, [jwt(), !!opciones.oscuro] as const);

  const responder = async (route: Route) => {
    const url = new URL(route.request().url());
    sesion.peticiones.push(url);
    const ruta = url.pathname.replace(/^.*\/api\/v1\/fincore/, '');
    if (route.request().method() === 'OPTIONS') { await route.fulfill({ status: 204, headers: cors() }); return; }
    let cuerpo = url.pathname.includes('/api/v1/fincore') ? respuestas(ruta, url) : undefined;
    if (cuerpo === undefined && ruta === '/empresas') cuerpo = [EMPRESA];
    if (cuerpo === undefined && ruta === '/estado') cuerpo = { usuario: { ref: 'u1', nombre: 'Persona Prueba', roles: ['CONTADOR'], es_admin: true } };
    await route.fulfill({ status: 200, contentType: 'application/json', headers: cors(), body: JSON.stringify(cuerpo ?? []) });
  };
  await page.route(u => /\/api\//.test(u.pathname) || u.port === '4545', responder);
  return sesion;
}

function cors(): Record<string, string> {
  return { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
}

export function irA(page: Page, ruta: string): Promise<unknown> {
  return page.goto(`${BASE}/#/dashboard/contabilidad/${ruta}`);
}

/** Relación de contraste WCAG entre el texto de un elemento y su fondo efectivo (mezcla las capas semitransparentes). */
export function contrasteDe(page: Page, selector: string): Promise<{ ratio: number; texto: string; fondo: string } | null> {
  return page.evaluate(sel => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const leer = (c: string): number[] => {
      const n = c.match(/[\d.]+/g)!.map(Number);
      if (c.startsWith('color(srgb')) return [n[0] * 255, n[1] * 255, n[2] * 255, n[3] ?? 1];
      return [n[0], n[1], n[2], n[3] ?? 1];
    };
    const sobre = (a: number[], b: number[]): number[] => [0, 1, 2].map(i => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
    const capas: number[][] = [];
    for (let e: Element | null = el; e; e = e.parentElement) {
      const c = leer(getComputedStyle(e).backgroundColor);
      if (c[3] > 0) capas.push(c);
      if (c[3] === 1) break;
    }
    let fondo = [255, 255, 255, 1];
    for (const c of capas.reverse()) fondo = sobre(c, fondo);
    const texto = sobre(leer(getComputedStyle(el).color), fondo);
    const lum = (c: number[]) => {
      const f = c.slice(0, 3).map(v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2];
    };
    const [a, b] = [lum(texto), lum(fondo)].sort((x, y) => y - x);
    const css = (c: number[]) => `rgb(${c.slice(0, 3).map(Math.round).join(',')})`;
    return { ratio: Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100, texto: css(texto), fondo: css(fondo) };
  }, selector);
}
