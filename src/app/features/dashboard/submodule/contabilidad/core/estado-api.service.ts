import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { FincoreApi } from './fincore-api.service';

/**
 * Cliente del frente «estado» de FinCore: homologación fiscal, cruce con lo que ve la DIAN, doble base y conciliación
 * fiscal, borradores 110 / 2516 / SIMPLE / ICA / ReteICA, exportes de auditoría y XBRL, tablero de cumplimiento.
 * Usa el cliente común (lleva la empresa del contexto en cada petición). El servicio habla JSON en snake_case
 * (entradas y salidas): los cuerpos que se envían usan esos nombres.
 */
type R = Record<string, any>;

@Injectable({ providedIn: 'root' })
export class EstadoApi {
  private api = inject(FincoreApi);

  // ── Tablero ──
  cumplimiento(anio: number) { return this.api.get<R>('/impuestos/cumplimiento', { anio }); }

  // ── Homologación fiscal ──
  homologaciones(f: { destino?: string; formato?: string; anio?: number; retiradas?: boolean }) { return this.api.get<R[]>('/impuestos/homologacion-fiscal', f); }
  crearHomologacion(r: R) { return this.api.post<R>('/impuestos/homologacion-fiscal', r); }
  retirarHomologacion(id: string, motivo: string, hasta_anio?: number | null) { return this.api.post<R>(`/impuestos/homologacion-fiscal/${id}/retirar`, { motivo, hasta_anio: hasta_anio ?? null }); }
  importarHomologacion(csv: string) { return this.api.post<R>('/impuestos/homologacion-fiscal/importar', csv, undefined, { 'Content-Type': 'text/plain; charset=utf-8' }); }
  homologacionCsv(destino?: string, formato?: string) { return this.api.descargar('/impuestos/homologacion-fiscal/csv', { destino, formato }); }
  cobertura(destino: string, formato: string, anio: number) { return this.api.get<R>('/impuestos/homologacion-fiscal/cobertura', { destino, formato, anio }); }
  sedes() { return this.api.get<R[]>('/impuestos/sedes-municipio'); }
  fijarSede(sede: string, municipio_dane: string | null) { return this.api.post<R[]>('/impuestos/sedes-municipio', { sede, municipio_dane }); }
  validarTerceros(anio: number, formato?: string, solo_defectos = true) { return this.api.get<R>('/impuestos/terceros-fiscales/validacion', { anio, formato, solo_defectos }); }

  // ── Cruce con lo que ve la DIAN ──
  cruceEje(clase: string, desde: string, hasta: string, limite = 500) { return this.api.get<R>('/impuestos/cruce-dian/eje', { clase, desde, hasta, limite }); }
  cruceExogena(formato: string, anio: number) { return this.api.get<R>('/impuestos/cruce-dian/exogena', { formato, anio }); }
  cruceDeclaracion(formulario: string, anio: number, periodo: number) { return this.api.get<R>('/impuestos/cruce-dian/declaracion', { formulario, anio, periodo }); }
  lotesDian(clase?: string) { return this.api.get<R[]>('/impuestos/cruce-dian/lotes', { clase }); }
  importarLoteDian(l: R) { return this.api.post<R>('/impuestos/cruce-dian/lotes', l); }
  retirarLoteDian(id: string, motivo: string) { return this.api.post<R>(`/impuestos/cruce-dian/lotes/${id}/retirar`, { motivo }); }

  // ── Exógena: archivos XML por la compuerta de plantillas ──
  exogenaCorreccion(formato: string, anio: number) { return this.api.post<R>('/impuestos/exogena/generar', { formato, anio, correccion: true }); }
  exogenaArchivos(id: string) { return this.api.get<R[]>(`/impuestos/exogena/${id}/archivos`); }
  exogenaGenerarArchivos(id: string, num_envio: number, concepto: number) { return this.api.post<R>(`/impuestos/exogena/${id}/archivos`, { num_envio, concepto }); }
  exogenaArchivo(id: string, secuencia: number) { return this.api.descargar(`/impuestos/exogena/${id}/archivos/${secuencia}`); }
  /** ¿La empresa está obligada a reportar el año gravable? (art. 1.3.1.1, con lo que se ve en el libro). */
  exogenaObligacion(anio: number) { return this.api.get<R>('/impuestos/exogena/obligacion', { anio }); }
  exogenaRevertir(id: string, motivo: string) { return this.api.post<R>(`/impuestos/exogena/${id}/revertir-presentacion`, { motivo }); }
  exogenaDescartar(id: string, motivo: string) { return this.api.post<R>(`/impuestos/exogena/${id}/descartar`, { motivo }); }
  /** XML de la versión con los datos de la empresa: siempre marcado como vista previa y auditado (quién lo vio y con qué datos). */
  exogenaVistaPreviaXml(id: string) { return this.api.post<R>(`/impuestos/exogena/${id}/vista-previa-xml`, null); }

  // ── Doble base y conciliación fiscal ──
  conciliacion(anio: number, formato: string, por_tercero = false) { return this.api.get<R>('/impuestos/conciliacion-fiscal', { anio, formato, por_tercero }); }
  conciliacionCsv(anio: number, formato: string) { return this.api.descargar('/impuestos/conciliacion-fiscal/hoja.csv', { anio, formato, por_tercero: true }); }
  ajustes(anio?: number) { return this.api.get<R[]>('/impuestos/conciliacion-fiscal/ajustes', { anio }); }
  ajuste(id: string) { return this.api.get<R>(`/impuestos/conciliacion-fiscal/ajustes/${id}`); }
  crearAjuste(a: R) { return this.api.post<R>('/impuestos/conciliacion-fiscal/ajustes', a); }
  aprobarAjuste(id: string) { return this.api.post<R>(`/impuestos/conciliacion-fiscal/ajustes/${id}/aprobar`, null); }
  anularAjuste(id: string, motivo: string) { return this.api.post<R>(`/impuestos/conciliacion-fiscal/ajustes/${id}/anular`, { motivo }); }
  icaDistribucion(desde: string, hasta: string) { return this.api.get<R>('/impuestos/conciliacion-fiscal/ica/distribucion', { desde, hasta }); }

  // ── Borradores (110, 2516/2517, 260/2593, ICA-…, RETEICA-…): mismo flujo de versiones que el 300/350 ──
  previa(formulario: string, anio: number, periodo: number) { return this.api.get<R>('/impuestos/declaraciones/previa', { formulario, anio, periodo }); }
  generar(formulario: string, anio: number, periodo: number) { return this.api.post<R>('/impuestos/declaraciones/generar', { formulario, anio, periodo, as_of: null }); }
  versiones(formulario: string, anio: number) { return this.api.get<R[]>('/impuestos/declaraciones', { formulario, anio }); }
  version(id: string) { return this.api.get<R>(`/impuestos/declaraciones/${id}`); }
  revisar(id: string) { return this.api.post<R>(`/impuestos/declaraciones/${id}/revisar`, null); }
  aprobar(id: string) { return this.api.post<R>(`/impuestos/declaraciones/${id}/aprobar`, null); }
  anular(id: string, motivo: string) { return this.api.post<R>(`/impuestos/declaraciones/${id}/anular`, { motivo }); }
  /** Reversa de un «presentado» registrado por error: vuelve a APROBADO; lo hace otra persona, con motivo. */
  revertirPresentacion(id: string, motivo: string) { return this.api.post<R>(`/impuestos/declaraciones/${id}/revertir-presentacion`, { motivo }); }
  buscarTerceros(q: string) { return this.api.terceros(q, undefined, 20); }
  presentar(id: string, numero_formulario: string, acuse: string | null) { return this.api.post<R>(`/impuestos/declaraciones/${id}/presentar`, { numero_formulario, acuse }); }
  lineas(id: string, grupo: string) { return this.api.get<R[]>(`/impuestos/declaraciones/${id}/lineas`, { grupo, limite: 500 }); }
  hojaCsv(id: string) { return this.api.descargar(`/impuestos/declaraciones/${id}/hoja.csv`); }

  // ── Exportes de auditoría y XBRL ──
  libroDiario(desde: string, hasta: string) { return this.api.descargar('/reportes/exportes/libro-diario.csv', { desde, hasta }); }
  libroMayor(anio: number, desde: number, hasta: number) { return this.api.descargar('/reportes/exportes/libro-mayor.csv', { anio, desde, hasta }); }
  saft(desde: string, hasta: string) { return this.api.descargar('/reportes/exportes/saf-t.xml', { desde, hasta }); }
  xbrl(taxonomia: string, anio: number) { return this.api.get<R>('/reportes/exportes/xbrl', { taxonomia, anio }); }
  xbrlCsv(taxonomia: string, anio: number, vista_previa: boolean) { return this.api.descargar('/reportes/exportes/xbrl.csv', { taxonomia, anio, vista_previa }); }
  registroExportes() { return this.api.get<R[]>('/reportes/exportes/registro', { limite: 100 }); }
}

/** Guarda un archivo descargado con el nombre dado. */
export function guardarArchivo(blob: Blob, nombre: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Descarga y guarda; devuelve la promesa para mostrar errores en la pantalla. */
export function descargarComo(o: Observable<Blob>, nombre: string): Promise<void> {
  return new Promise((ok, mal) => o.subscribe({
    next: b => { guardarArchivo(b, nombre); ok(); },
    error: async err => {
      // La descarga pide blob: el error del servidor también llega como blob con el JSON dentro.
      const cuerpo = (err as { error?: unknown })?.error;
      if (cuerpo instanceof Blob) {
        try { mal({ status: (err as { status?: number }).status, error: JSON.parse(await cuerpo.text()) }); return; } catch { /* sin JSON */ }
      }
      mal(err);
    },
  }));
}

/** Solo pinta la última petición de cada clase: una respuesta lenta de una consulta anterior se descarta. */
export class UltimaPeticion {
  private n = 0;
  nueva(): () => boolean { const m = ++this.n; return () => m === this.n; }
}

/**
 * CSV igual que el servidor (Csv.leer): comillas dobles, separador «;», «,» o tabulador según el encabezado y saltos de
 * línea dentro de las celdas. Lo que aquí se ve como columna es lo que el servidor va a leer.
 */
export function leerCsv(texto: string): string[][] {
  const t = texto.replace(/^\uFEFF/, '');
  if (!t.trim()) return [];
  const fin = t.indexOf('\n');
  const enc = fin < 0 ? t : t.slice(0, fin);
  const cuenta = (c: string) => enc.split(c).length - 1;
  let sep = ';';
  for (const c of [',', '\t']) if (cuenta(c) > cuenta(sep)) sep = c;
  const filas: string[][] = [];
  let fila: string[] = [], celda = '', comillas = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (comillas) {
      if (c === '"') {
        if (t[i + 1] === '"') { celda += '"'; i++; } else comillas = false;
      } else celda += c;
    } else if (c === '"' && celda.length === 0) {
      comillas = true;
    } else if (c === sep) {
      fila.push(celda); celda = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      fila.push(celda); celda = '';
      filas.push(fila); fila = [];
    } else celda += c;
  }
  if (celda.length > 0 || fila.length > 0) { fila.push(celda); filas.push(fila); }
  return filas;
}

/** Texto de un archivo: UTF-8 si lo es; si no, Windows-1252 (Excel en español guarda así los CSV). */
export async function leerTextoArchivo(f: File): Promise<string> {
  const datos = await f.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(datos); } catch { return new TextDecoder('windows-1252').decode(datos); }
}

/** Texto, color y explicación de cada causa del cruce con la DIAN. */
export const CAUSAS_CRUCE: Record<string, { texto: string; tono: 'ok' | 'warn' | 'danger' | 'info' }> = {
  FE_SIN_CONTABILIZAR: { texto: 'La DIAN la tiene y el libro no', tono: 'danger' },
  NO_EN_FINCORE: { texto: 'La DIAN la tiene y Contabilidad no la conoce', tono: 'danger' },
  NO_EN_DIAN: { texto: 'Contabilidad la da por aceptada y la DIAN no la lista', tono: 'danger' },
  VALOR_DISTINTO: { texto: 'Documento y comprobante no coinciden', tono: 'danger' },
  LIBRO_SIN_DOCUMENTO: { texto: 'En el libro sin documento electrónico', tono: 'danger' },
  REVERSADA_SIN_CAUSAR: { texto: 'Reversada y sin volver a causar', tono: 'danger' },
  TERCERO_DISTINTO: { texto: 'Tercero distinto', tono: 'warn' },
  CUENTAS_DISTINTAS: { texto: 'Cuentas distintas (revise la homologación)', tono: 'warn' },
  CONTABILIZADA_EN_OTRO_PERIODO: { texto: 'Contabilizada en otro período', tono: 'info' },
  DOCUMENTO_DE_OTRO_PERIODO: { texto: 'Documento de otro período', tono: 'info' },
  NOMINA_FECHADA_DESPUES: { texto: 'Nómina que la DIAN fecha al generarla (mes siguiente)', tono: 'info' },
  REEMPLAZADA_POR_NOTA: { texto: 'Original reemplazado o eliminado por una nota', tono: 'info' },
  DESCARTADA: { texto: 'Descartada en Contabilidad', tono: 'info' },
  RECLAMADA: { texto: 'Reclamada por RADIAN', tono: 'info' },
  NO_REQUIERE_DOCUMENTO: { texto: 'No lleva documento electrónico', tono: 'ok' },
  CUANTIA_MENOR: { texto: 'Cuantías menores', tono: 'ok' },
  REDONDEO: { texto: 'Redondeo', tono: 'ok' },
};

export function chipTono(t: string): string {
  return t === 'ok' ? 'fin-chip fin-chip--ok' : t === 'warn' ? 'fin-chip fin-chip--warn' : t === 'danger' ? 'fin-chip fin-chip--danger' : 'fin-chip fin-chip--info';
}

/** Años para los selectores: del actual hacia atrás. */
export function aniosRecientes(n = 5): number[] {
  const a = new Date().getFullYear();
  return Array.from({ length: n }, (_, i) => a - i);
}
