import { KioscoArea, KioscoConfig, KioscoServicio, KioscoTiquete, TipoImpresora } from './kioscos.service';

/**
 * Lógica pura del kiosco: sin Angular, sin red y sin temporizadores, para poder probarla sola.
 */

/** Pasos con pregunta. El indicador «Paso 2 de 4» cuenta solo los que aplican. */
export type PasoPregunta = 'area' | 'servicio' | 'documento' | 'preferencial';

/** Área ya con sus trámites. La sintética «Otros trámites» reúne los que no tienen área. */
export interface GrupoArea {
  area: KioscoArea;
  servicios: KioscoServicio[];
}

export const AREA_OTROS_ID = '__otros__';
export const INACTIVIDAD_POR_DEFECTO_S = 30;
/** Por debajo, el aviso de 8 s taparía la pantalla casi todo el tiempo. */
const INACTIVIDAD_MINIMA_S = 10;

export const DOCUMENTO_MIN = 5;
export const DOCUMENTO_MAX = 12;

/**
 * Agrupa respetando el orden configurado. Un área sin trámites no se ofrece (llevaría a una
 * pantalla vacía) y un servicio cuya área no llegó en la configuración va a «Otros trámites»
 * para que no quede inalcanzable.
 */
export function agruparAreas(cfg: KioscoConfig): GrupoArea[] {
  const ids = new Set(cfg.areas.map(a => a.id));
  const grupos: GrupoArea[] = cfg.areas
    .map(area => ({ area, servicios: cfg.servicios.filter(s => s.area_id === area.id) }))
    .filter(g => g.servicios.length > 0);
  const sueltos = cfg.servicios.filter(s => s.area_id === null || !ids.has(s.area_id));
  if (sueltos.length) {
    grupos.push({
      area: { id: AREA_OTROS_ID, nombre: 'Otros trámites', referencia: null, color: null, icono: null },
      servicios: sueltos,
    });
  }
  return grupos;
}

/** Un `requiere_documento` del servicio manda sobre la configuración del kiosco. */
export function documentoObligatorio(cfg: KioscoConfig, servicio: KioscoServicio | null): boolean {
  return cfg.pedir_documento === 'OBLIGATORIO' || !!servicio?.requiere_documento;
}

export function aplicaDocumento(cfg: KioscoConfig, servicio: KioscoServicio | null): boolean {
  return cfg.pedir_documento !== 'NO' || !!servicio?.requiere_documento;
}

/**
 * Pasos que aplican con lo elegido hasta ahora. Lo que todavía no se sabe se cuenta si podría
 * aplicar: es mejor que el total baje («Paso 2 de 3») a que suba mientras la persona avanza.
 */
export function pasosAplicables(cfg: KioscoConfig, grupo: GrupoArea | null, servicio: KioscoServicio | null): PasoPregunta[] {
  const grupos = agruparAreas(cfg);
  const pasos: PasoPregunta[] = [];
  if (grupos.length > 1) pasos.push('area');

  const candidatos = grupo ? [grupo] : grupos;
  if (candidatos.some(g => g.servicios.length > 1)) pasos.push('servicio');

  const pideDocumento = servicio
    ? aplicaDocumento(cfg, servicio)
    : cfg.pedir_documento !== 'NO' || candidatos.some(g => g.servicios.some(s => s.requiere_documento));
  if (pideDocumento) pasos.push('documento');

  if (cfg.preferencial) pasos.push('preferencial');
  return pasos;
}

/** Si solo hay una opción, ya está elegida. */
export function grupoUnico(grupos: GrupoArea[]): GrupoArea | null {
  return grupos.length === 1 ? grupos[0] : null;
}

export function servicioUnico(grupo: GrupoArea | null): KioscoServicio | null {
  return grupo && grupo.servicios.length === 1 ? grupo.servicios[0] : null;
}

export function documentoValido(doc: string): boolean {
  return doc.length >= DOCUMENTO_MIN && doc.length <= DOCUMENTO_MAX;
}

export function segundosInactividad(valor: number | null | undefined): number {
  if (!valor || valor <= 0) return INACTIVIDAD_POR_DEFECTO_S;
  return Math.max(valor, INACTIVIDAD_MINIMA_S);
}

// ── Idempotencia ──

type CryptoParcial = { randomUUID?: () => string; getRandomValues?: <T extends ArrayBufferView>(a: T) => T };

/**
 * El nodo es HTTP en la LAN, contexto NO seguro: ahí `crypto.randomUUID` no existe y en algunos
 * WebView tampoco `getRandomValues`. El respaldo final no es criptográfico, pero una clave de
 * idempotencia solo tiene que no repetirse.
 */
export function generarClave(c: CryptoParcial | undefined = (globalThis as { crypto?: CryptoParcial }).crypto): string {
  try {
    if (typeof c?.randomUUID === 'function') return c.randomUUID();
  } catch { /* sigue con el respaldo */ }

  const b = new Uint8Array(16);
  let conCrypto = false;
  try {
    if (typeof c?.getRandomValues === 'function') { c.getRandomValues(b); conCrypto = true; }
  } catch { /* sigue con el respaldo */ }
  if (!conCrypto) for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);

  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// ── Errores ──

export type TipoFallo = 'transitorio' | 'rechazo';

/**
 * Red caída o 5xx: pudo crearse el turno, así que se reintenta con la misma clave.
 * 408 también: el servidor pudo haberlo procesado. El resto de 4xx es un no definitivo.
 */
export function clasificarFallo(e: unknown): TipoFallo {
  const status = (e as { status?: unknown } | null)?.status;
  if (typeof status === 'number' && status >= 400 && status < 500 && status !== 408) return 'rechazo';
  return 'transitorio';
}

export function mensajeRechazo(e: unknown): string {
  const m = (e as { error?: { message?: unknown } } | null)?.error?.message;
  return typeof m === 'string' && m.trim() ? m.trim() : 'No se pudo entregar este turno. Elija otro trámite o pregunte en recepción.';
}

// ── Impresión ──

export type EslabonImpresion = 'ELECTRON' | 'RED' | 'NAVEGADOR';

/**
 * Orden de intentos según la configuración y el equipo. `window.print` solo entra si hay un
 * navegador normal: en Electron abriría un diálogo y en la APK no hace nada.
 */
export function cadenaImpresion(tipo: TipoImpresora, hayElectron: boolean, navegadorNormal: boolean): EslabonImpresion[] {
  const cadena: EslabonImpresion[] = [];
  const conRespaldo = (...e: EslabonImpresion[]) => {
    for (const x of e) if (!cadena.includes(x)) cadena.push(x);
  };
  switch (tipo) {
    case 'NINGUNA': return [];
    case 'ELECTRON': conRespaldo(...(hayElectron ? ['ELECTRON', 'RED'] as const : ['RED'] as const)); break;
    case 'RED': conRespaldo('RED', ...(hayElectron ? ['ELECTRON'] as const : [])); break;
    case 'NAVEGADOR': if (hayElectron) conRespaldo('ELECTRON'); break;
  }
  if (navegadorNormal && !hayElectron) conRespaldo('NAVEGADOR');
  return cadena;
}

// ── Textos ──

export function textoDelante(n: number): string {
  if (n <= 0) return 'Usted es el siguiente';
  return n === 1 ? 'Hay 1 persona delante' : `Hay ${n} personas delante`;
}

export function textoArea(t: Pick<KioscoTiquete, 'area_nombre' | 'area_referencia'>): string {
  return [t.area_nombre, t.area_referencia].filter(Boolean).join(' · ');
}

/** Lo que recibe `kiosco:imprimir` como `{ texto }`. Solo datos del tiquete: nunca documento ni nombre. */
export function textoImpresion(t: KioscoTiquete, hora: string): string {
  return [
    t.oficina_nombre,
    t.codigo,
    textoArea(t),
    t.servicio_nombre,
    textoDelante(t.delante),
    t.prioridad === 'PREFERENCIAL' ? 'Atención preferencial' : '',
    hora,
  ].filter(Boolean).join('\n');
}

/** «A-014» se lee «A, 14»; sin esto la voz dice «a menos cero catorce». */
export function codigoParaVoz(codigo: string): string {
  const m = /^([A-Za-z]+)-?0*(\d+)$/.exec(codigo.trim());
  return m ? `${m[1].toUpperCase().split('').join(' ')}, ${m[2]}` : codigo;
}

// ── Paginación ──

export interface Reparto { columnas: number; porPagina: number; }

/** Espejo de `--tarjeta`, `--separacion` y de la altura fija de cabecera, título y botones en kiosco.css. */
export function repartoTarjetas(ancho: number, alto: number): Reparto {
  const vmin = Math.min(ancho, alto) / 100;
  const tarjeta = Math.max(156, 19 * vmin);
  const separacion = 24;
  const reservado = Math.max(430, 47 * vmin);
  const horizontal = ancho > alto;
  const columnas = horizontal ? (ancho >= 1200 ? 3 : 2) : (ancho >= 1000 ? 2 : 1);
  const filas = Math.max(1, Math.floor((alto - reservado + separacion) / (tarjeta + separacion)));
  return { columnas, porPagina: columnas * filas };
}

export function totalPaginas(items: number, porPagina: number): number {
  return Math.max(1, Math.ceil(items / Math.max(1, porPagina)));
}

export function trozoPagina<T>(items: T[], pagina: number, porPagina: number): T[] {
  const p = Math.max(1, porPagina);
  const inicio = (pagina % totalPaginas(items.length, p)) * p;
  return items.slice(inicio, inicio + p);
}
