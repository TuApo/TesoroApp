/** Utilidades comunes de las pantallas del frente dian (ciclo, RADIAN, buzón, certificados). */

export type Tono = 'ok' | 'warn' | 'danger' | 'info' | 'violeta';

export const RUTAS_DIAN = [
  { ruta: 'facturacion/ciclo', icono: 'sync_alt', titulo: 'Ciclo de transmisión' },
  { ruta: 'facturacion/radian', icono: 'verified_user', titulo: 'Eventos RADIAN' },
  { ruta: 'facturacion/buzon', icono: 'move_to_inbox', titulo: 'Buzón de recepción' },
  { ruta: 'facturacion/certificados', icono: 'key', titulo: 'Certificados y habilitación' },
];

export function tonoCola(estado: string): Tono {
  return estado === 'HECHO' ? 'ok' : estado === 'FALLIDO' ? 'danger' : estado === 'PROCESANDO' ? 'info' : 'warn';
}

export function tonoResultado(r: string | null | undefined): Tono {
  switch (r) {
    case 'ACEPTADO': return 'ok';
    case 'RECHAZADO': return 'danger';
    case 'EN_PROCESO': case 'NO_ENCONTRADO': return 'info';
    case 'NO_DISPONIBLE': case 'TECNICO': return 'warn';
    default: return 'violeta';
  }
}

export const TEXTO_RESULTADO: Record<string, string> = {
  ACEPTADO: 'Aceptado', RECHAZADO: 'Rechazo de negocio', EN_PROCESO: 'En proceso', NO_ENCONTRADO: 'No encontrado',
  NO_DISPONIBLE: 'Error técnico', ERROR_CONFIG: 'Configuración', NO_SOPORTADO: 'No soportado', TECNICO: 'Error técnico', CONFIGURACION: 'Configuración',
};

export const EVENTOS_RADIAN: Record<string, string> = {
  '030': 'Acuse de recibo', '031': 'Reclamo', '032': 'Recibo del bien o servicio', '033': 'Aceptación expresa', '034': 'Aceptación tácita',
};

export function n(v: unknown): number {
  const x = typeof v === 'number' ? v : Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
}

export function fechaHora(v: unknown): string {
  if (!v) return '—';
  const d = new Date(String(v).replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
}

/** Horas que faltan (negativo si ya pasó). */
export function horasHasta(v: unknown): number | null {
  if (!v) return null;
  const d = new Date(String(v).replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? null : Math.round((d.getTime() - Date.now()) / 36e5);
}
