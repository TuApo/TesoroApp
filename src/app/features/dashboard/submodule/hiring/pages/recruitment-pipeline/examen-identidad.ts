import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';
import { environment } from '@/environments/environment';
import {
  FechaLeidaExamen, IngresoReferencia, TemporalEsperada, TemporalExamen, ValidacionCampo,
  fechaDeLosPdf, fechaParaVigencia, validarFecha, validarTemporal, validarVigencia,
} from './examen-validacion.rules';

/**
 * ¿El examen médico es de este trabajador? (ms-documents,
 * `/gestion_documental/identidad-examen`). El backend lee el nombre y la
 * cédula del PDF (texto → OCR → IA) y los coteja con el candidato.
 */
export type ResultadoIdentidad = 'COINCIDE' | 'NO_COINCIDE' | 'NO_VERIFICABLE';

export interface VeredictoIdentidad {
  resultado: ResultadoIdentidad;
  metodo: 'TEXTO' | 'OCR' | 'IA' | 'NINGUNO';
  por_cedula: boolean;
  cedula_leida: string | null;
  nombre_leido: string | null;
  detalle: string | null;
  // ── 2026-11-11 (faltan si responde un ms-documents anterior) ──
  /** El examen no es de la persona (número y nombre): no se carga bajo ningún concepto. */
  bloquea?: boolean;
  motivo_bloqueo?: string | null;
  /** null = no se pudo saber (escaneo, sin nombre registrado). */
  cedula_encontrada?: boolean | null;
  nombre_encontrado?: boolean | null;
  otra_cedula?: string | null;
  /** AAAA-MM-DD leída del certificado. */
  fecha_examen?: string | null;
  fecha_origen?: 'EXAMEN' | 'IMPRESION' | null;
  temporales?: TemporalExamen[];
}

/** Tipos documentales del examen (ms-documents; el soporte es null sin la V35). */
export interface ConfigExamen {
  tipo_examen: number;
  tipo_soporte_restricciones: number | null;
}

export interface ItemBandejaIdentidad {
  document_id: number;
  owner_id: string;
  title: string;
  proceso_id: number | null;
  cargado_at: string;
  resultado: ResultadoIdentidad;
  metodo: string;
  cedula_leida: string | null;
  nombre_leido: string | null;
  detalle: string | null;
  verificado_at: string;
  revision: string | null;
  justificacion: string | null;
  revisado_por: string | null;
  revisado_at: string | null;
  nombre_trabajador: string | null;
}

@Injectable({ providedIn: 'root' })
export class ExamenIdentidadApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_documental/identidad-examen`;

  config(): Observable<ConfigExamen> {
    return this.http.get<ConfigExamen>(`${this.base}/config/`);
  }

  /** Antes de subir: un PDF original (tal como se sube: sin hojas generadas). No guarda nada. */
  verificar(file: File, cedula: string): Observable<VeredictoIdentidad> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('cedula', cedula);
    return this.http.post<VeredictoIdentidad>(`${this.base}/verificar/`, fd);
  }

  /** Después de subir: deja el resultado del documento y, si la hubo, la justificación de quien cargó. */
  registrar(documentId: number, justificacion?: string | null): Observable<VeredictoIdentidad> {
    return this.http.post<VeredictoIdentidad>(`${this.base}/documentos/${documentId}/verificar/`,
      justificacion ? { justificacion } : {});
  }

  bandeja(incluirRevisados = false): Observable<{ items: ItemBandejaIdentidad[]; resumen: any[] }> {
    return this.http.get<{ items: ItemBandejaIdentidad[]; resumen: any[] }>(`${this.base}/bandeja/`, {
      params: new HttpParams().set('incluir_revisados', String(incluirRevisados)),
    });
  }

  revisar(documentId: number, decision: 'ES_DEL_TRABAJADOR' | 'ES_DE_OTRA_PERSONA', justificacion: string) {
    return this.http.post<{ ok: boolean }>(`${this.base}/documentos/${documentId}/revisar/`, { decision, justificacion });
  }
}

// ───────── Chequeo al cargar el examen (novedades de la oficina 2026-11-10 y 2026-11-11) ─────────
//
// 11-10: "una alerta MÁS FUERTE al cargar el examen médico, para que sea el correcto". SIEMPRE
// sale un diálogo que dice en grande de quién debe ser el examen y qué encontró el verificador,
// con «Cambiar archivo» como botón por defecto.
// 11-11: "validar temporal, fecha de realización del examen, nombres, número de documento … si el
// número de la persona y el nombre no coinciden no permitir cargar el examen bajo ningún concepto
// o criterio … validar la vigencia (±14 días de la fecha de ingreso)".
//
//  - BLOQUEO (el examen es de otra persona, o trae el nombre con OTRO número): no se carga. El
//    diálogo solo deja cambiar el archivo: ni casilla, ni motivo, ni ADMIN.
//  - ÁMBAR (solo nombre sin número, nombre distinto con la cédula bien, ilegible, verificador
//    caído, o una alerta de temporal / fecha / vigencia): casilla "Revisé el PDF…" + motivo
//    (≥10 caracteres), que queda como justificación del documento.
//  - VERDE: cédula y nombre de la persona y datos sin alertas: un solo confirmar.

export interface ChequeoIdentidad {
  /** false = no se sube nada (eligió cambiar el archivo, o el examen no es de la persona). */
  continuar: boolean;
  /** Motivo escrito al cargar pese a la alerta (queda como revisión del documento). */
  justificacion: string | null;
  /** Fecha del examen leída de los PDF (para llenar «Fecha realización»); null si no se leyó. */
  fechaLeida?: FechaLeidaExamen | null;
  /** El examen no se dejó cargar porque no es de la persona. */
  bloqueado?: boolean;
}

/** Qué encontró el verificador en UN archivo. */
export type HallazgoIdentidad =
  | 'POR_CEDULA'         // la cédula está en el documento (y el nombre, si se pudo comparar)
  | 'NOMBRE_NO_COINCIDE' // la cédula está, pero el nombre registrado no
  | 'SOLO_NOMBRE'        // el nombre está, pero el documento no trae ningún número de documento
  | 'ILEGIBLE'           // NO_VERIFICABLE: escaneo que no se pudo leer
  | 'SIN_VERIFICADOR'    // el servicio no respondió: nadie lo comprobó
  | 'OTRO_NUMERO'        // el nombre está, pero con OTRO número de documento: BLOQUEA
  | 'OTRA_PERSONA';      // ni la cédula ni el nombre: BLOQUEA

export type NivelIdentidad = 'VERDE' | 'AMBAR' | 'BLOQUEO';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

export function hallazgoIdentidad(v: VeredictoIdentidad | null | undefined): HallazgoIdentidad {
  if (!v) return 'SIN_VERIFICADOR';
  // Un ms-documents anterior no manda `bloquea`: un NO_COINCIDE también es de otra persona.
  if (v.bloquea === true || v.resultado === 'NO_COINCIDE') {
    return v.nombre_encontrado === true ? 'OTRO_NUMERO' : 'OTRA_PERSONA';
  }
  if (v.resultado === 'COINCIDE') {
    if (!v.por_cedula) return 'SOLO_NOMBRE';
    return v.nombre_encontrado === false ? 'NOMBRE_NO_COINCIDE' : 'POR_CEDULA';
  }
  return 'ILEGIBLE';
}

export function esBloqueo(h: HallazgoIdentidad): boolean {
  return h === 'OTRA_PERSONA' || h === 'OTRO_NUMERO';
}

/**
 * El peor de los archivos manda; una alerta de los datos (temporal, fecha, vigencia) sube el
 * verde a ámbar. Sin archivos no hay nada verificado: ámbar.
 */
export function nivelIdentidad(hallazgos: readonly HallazgoIdentidad[],
                               campos: readonly ValidacionCampo[] = []): NivelIdentidad {
  if (hallazgos.some(esBloqueo)) return 'BLOQUEO';
  if (!hallazgos.length || hallazgos.some((h) => h !== 'POR_CEDULA')) return 'AMBAR';
  return campos.some((c) => c.nivel === 'ALERTA') ? 'AMBAR' : 'VERDE';
}

/** Texto de la casilla obligatoria en ámbar. */
export function fraseRevision(nombre: string, cedula: string): string {
  return `Revisé el PDF: el examen es de ${String(nombre || '').trim().toUpperCase() || 'esta persona'}, CC ${String(cedula ?? '').trim()}`;
}

/** null si se puede cargar; si no, qué falta (para `Swal.showValidationMessage`). */
export function validarRevision(revisado: boolean, motivo: string | null | undefined): string | null {
  if (!revisado) return 'Marca la casilla: confirma que revisaste el PDF y que es de esta persona.';
  if (String(motivo ?? '').trim().length < 10) return 'Escribe el motivo (mínimo 10 caracteres).';
  return null;
}

const RESUMEN_HALLAZGO: Record<HallazgoIdentidad, string> = {
  POR_CEDULA: 'coincide por cédula',
  NOMBRE_NO_COINCIDE: 'la cédula coincide pero el nombre no',
  SOLO_NOMBRE: 'solo coincidió por el nombre',
  ILEGIBLE: 'no se pudo leer',
  SIN_VERIFICADOR: 'el verificador no respondió',
  OTRO_NUMERO: 'el número de documento no coincide',
  OTRA_PERSONA: 'es de otra persona',
};

/**
 * Justificación que se registra con el documento: lo que dijo el verificador, lo que confirmó
 * quien carga (la casilla), su motivo y, al final, las alertas de los datos. ms-documents la
 * recorta a 500 caracteres: el motivo va antes de las alertas para que nunca se pierda.
 */
export function justificacionRevision(
  hallazgos: readonly HallazgoIdentidad[], nombre: string, cedula: string, motivo: string,
  campos: readonly ValidacionCampo[] = [],
): string {
  const dijo = [...new Set(hallazgos.filter((h) => h !== 'POR_CEDULA'))].map((h) => RESUMEN_HALLAZGO[h]).join(', ');
  const alertas = campos.filter((c) => c.nivel === 'ALERTA').map((c) => `${c.etiqueta}: ${c.texto}`).join(' · ');
  return (`[Verificador: ${dijo || 'sin hallazgos'}] ${fraseRevision(nombre, cedula)}. ${String(motivo ?? '').trim()}`
    + (alertas ? ` [Alertas: ${alertas}]` : '')).trim();
}

const METODO: Record<string, string> = {
  TEXTO: 'texto del PDF', OCR: 'OCR del escaneo', IA: 'lectura con IA', NINGUNO: 'ninguno',
};

const COLOR: Record<NivelIdentidad, { texto: string; fondo: string; borde: string }> = {
  VERDE: { texto: '#15803d', fondo: '#dcfce7', borde: '#86efac' },
  AMBAR: { texto: '#b45309', fondo: '#fef3c7', borde: '#fcd34d' },
  BLOQUEO: { texto: '#b91c1c', fondo: '#fee2e2', borde: '#fca5a5' },
};

const COLOR_HALLAZGO: Record<HallazgoIdentidad, string> = {
  POR_CEDULA: COLOR.VERDE.texto, NOMBRE_NO_COINCIDE: COLOR.AMBAR.texto, SOLO_NOMBRE: COLOR.AMBAR.texto,
  ILEGIBLE: COLOR.AMBAR.texto, SIN_VERIFICADOR: COLOR.AMBAR.texto,
  OTRO_NUMERO: COLOR.BLOQUEO.texto, OTRA_PERSONA: COLOR.BLOQUEO.texto,
};

export const TITULO_IDENTIDAD: Record<NivelIdentidad, string> = {
  VERDE: 'Confirma que el examen es de esta persona',
  AMBAR: 'Revisa el examen antes de cargarlo',
  BLOQUEO: 'Este examen NO se puede cargar',
};

/** Frase de UN archivo: qué encontró el verificador (HTML escapado). */
export function htmlHallazgo(h: HallazgoIdentidad, v: VeredictoIdentidad | null | undefined, cedula: string): string {
  const cc = `CC ${esc(cedula)}`;
  const otra = v?.otra_cedula || v?.cedula_leida;
  const frase = {
    POR_CEDULA: `✔ Coincide: la ${cc}${v?.nombre_encontrado === true ? ' y el nombre aparecen' : ' aparece'} en el documento.`,
    NOMBRE_NO_COINCIDE: `⚠ La ${cc} aparece, pero el NOMBRE registrado no coincide con el del documento.`,
    SOLO_NOMBRE: `⚠ Coincide SOLO por el nombre: el documento no trae la ${cc}.`,
    ILEGIBLE: '⚠ No se pudo leer: no se comprobó ni el nombre ni la cédula.',
    SIN_VERIFICADOR: '⚠ El verificador no respondió: nadie comprobó este documento.',
    OTRO_NUMERO: `✖ El nombre coincide, pero el NÚMERO de documento no: la ${cc} no aparece`
      + (otra ? ` y el documento dice CC ${esc(otra)}.` : '.'),
    OTRA_PERSONA: `✖ No es de esta persona: ni la ${cc} ni el nombre aparecen en el documento.`,
  }[h];
  const datos = v ? [
    v.cedula_leida || v.otra_cedula ? `Cédula leída: <b>${esc(v.cedula_leida || v.otra_cedula)}</b>` : '',
    v.nombre_leido ? `Nombre leído: <b>${esc(v.nombre_leido)}</b>` : '',
    `Método: ${esc(METODO[v.metodo] ?? v.metodo ?? '—')}`,
    h === 'ILEGIBLE' && v.detalle ? esc(v.detalle) : '',
  ].filter(Boolean).join(' · ') : '';
  return `<span style="color:${COLOR_HALLAZGO[h]};font-weight:700">${frase}</span>`
    + (datos ? `<br><small style="color:#555">${datos}</small>` : '');
}

export interface ArchivoVerificado {
  nombre: string;
  file: File;
  v: VeredictoIdentidad | null;
}

const ICONO_CAMPO = { OK: '✔', INFO: 'ℹ', ALERTA: '⚠' } as const;
const COLOR_CAMPO = { OK: COLOR.VERDE.texto, INFO: '#475569', ALERTA: COLOR.AMBAR.texto } as const;

/** Tabla «Datos del examen»: temporal, fecha y vigencia (HTML escapado). */
export function htmlCampos(campos: readonly ValidacionCampo[]): string {
  if (!campos.length) return '';
  return '<div style="margin:10px 0 4px;padding:8px 10px;border:1px solid #e2e8f0;border-radius:8px;text-align:left">'
    + '<div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#444;margin-bottom:4px">Datos del examen</div>'
    + campos.map((c) => `<div style="margin:2px 0;color:${COLOR_CAMPO[c.nivel]}${c.nivel === 'ALERTA' ? ';font-weight:700' : ''}">`
      + `${ICONO_CAMPO[c.nivel]} <b>${esc(c.etiqueta)}:</b> ${esc(c.texto)}</div>`).join('')
    + '</div>';
}

/** Cuerpo del diálogo de carga (HTML). Las miniaturas se pintan después, en `didOpen`. */
export function htmlChequeoIdentidad(p: {
  nivel: NivelIdentidad;
  archivos: readonly ArchivoVerificado[];
  cedula: string;
  nombre: string;
  detalleCargaHtml?: string;
  /** Cuántas miniaturas se reservan (las primeras N); 0 = ninguna. */
  miniaturas?: number;
  /** Temporal, fecha y vigencia. */
  campos?: readonly ValidacionCampo[];
}): string {
  const c = COLOR[p.nivel];
  const nombre = String(p.nombre || '').trim().toUpperCase();
  const campos = p.campos ?? [];
  const hallazgos = p.archivos.map((a) => hallazgoIdentidad(a.v));
  const soloDatos = p.nivel === 'AMBAR' && hallazgos.length > 0 && hallazgos.every((h) => h === 'POR_CEDULA');
  const intro = {
    VERDE: 'El verificador encontró la cédula y el nombre en el documento. Mira la primera hoja y confirma.',
    AMBAR: soloDatos
      ? 'La cédula y el nombre coinciden, pero hay <b>alertas en los datos del examen</b>. Revísalas antes de cargarlo.'
      : 'No se pudo confirmar <b>por la cédula y el nombre</b> que el examen sea de esta persona. '
        + 'Ábrelo y revísalo antes de cargarlo.',
    BLOQUEO: 'El número de documento y el nombre del examen <b>no son los de esta persona</b>. '
      + 'No se puede cargar bajo ningún concepto: adjunta el examen de esta persona o pide a la IPS que lo corrija.',
  }[p.nivel];

  const caja = `<div style="padding:12px 14px;border-radius:12px;background:${c.fondo};border:2px solid ${c.borde};margin:0 0 12px">`
    + '<div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#444">El examen debe ser de</div>'
    + `<div style="font-size:24px;font-weight:800;line-height:1.2;color:#111">${esc(nombre || '—')}</div>`
    + `<div style="font-size:22px;font-weight:800;letter-spacing:.04em;color:#111">CC ${esc(p.cedula)}</div>`
    + '</div>';

  const n = Math.max(0, Math.min(p.miniaturas ?? 0, p.archivos.length));
  const minis = n ? '<div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin:0 0 10px">'
    + p.archivos.slice(0, n).map((a, i) =>
      '<figure style="margin:0;width:150px">'
      + `<div style="height:194px;border:1px solid #cbd5e1;border-radius:8px;overflow:hidden;background:#f8fafc;display:flex;align-items:center;justify-content:center">`
      + `<img data-exid-mini="${i}" alt="Primera hoja de ${esc(a.file.name)}" style="display:none;width:100%;height:100%;object-fit:cover;object-position:top center;background:#fff">`
      + `<span data-exid-mini-msg="${i}" style="font-size:12px;color:#64748b">Cargando vista previa…</span>`
      + '</div>'
      + `<figcaption style="font-size:11px;color:#475569;margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(a.nombre)}</figcaption>`
      + '</figure>').join('')
    + '</div>' : '';

  const lista = '<ul style="text-align:left;margin:0 0 6px;padding-left:18px">'
    + p.archivos.map((a) => `<li style="margin:0 0 6px"><b>${esc(a.nombre)}</b> <span style="color:#666">(${esc(a.file.name)})</span><br>`
      + `${htmlHallazgo(hallazgoIdentidad(a.v), a.v, p.cedula)}</li>`).join('')
    + '</ul>';

  // En bloqueo no hay casilla ni motivo: no hay forma de cargarlo.
  const revision = p.nivel !== 'AMBAR' ? '' :
    `<label style="display:flex;gap:8px;align-items:flex-start;text-align:left;margin:12px 0 6px;padding:8px 10px;border-radius:8px;background:${c.fondo};font-weight:700;cursor:pointer">`
    + '<input type="checkbox" id="exid-revisado" style="width:18px;height:18px;margin:2px 0 0;flex:0 0 auto">'
    + `<span>${esc(fraseRevision(p.nombre, p.cedula))}${campos.some((x) => x.nivel === 'ALERTA') ? ', y revisé las alertas de los datos' : ''}</span></label>`
    + '<div style="text-align:left;font-size:13px;margin:6px 0 2px">Motivo (queda registrado):</div>'
    + '<textarea id="exid-motivo" class="swal2-textarea" style="margin:0;width:100%;box-sizing:border-box;min-height:70px" '
    + `placeholder="${soloDatos
      ? 'Ej.: el ingreso se movió; la IPS es la de la otra temporal por convenio.'
      : 'Ej.: es un escaneo; verifiqué a ojo el nombre y la cédula en la primera hoja.'}"></textarea>`;

  const carga = p.detalleCargaHtml && p.nivel !== 'BLOQUEO'
    ? `<div style="text-align:left;font-size:13px;color:#444;margin-top:10px;padding-top:8px;border-top:1px solid #e2e8f0">${p.detalleCargaHtml}</div>`
    : '';

  return '<div style="text-align:left">'
    + caja
    + `<p style="margin:0 0 10px;color:${c.texto};font-weight:600">${intro}</p>`
    + minis + lista + (p.nivel === 'BLOQUEO' ? '' : htmlCampos(campos)) + revision + carga
    + '</div>';
}

/**
 * Temporal, fecha y vigencia de los PDF verificados. Los PDF de los que no se leyó nada no
 * cuentan para la temporal (no es que digan otra).
 */
export function camposDelExamen(
  verificados: readonly ArchivoVerificado[],
  contexto: ContextoValidacion | null | undefined,
  hoyIso: string,
): ValidacionCampo[] {
  const vs = verificados.map((a) => a.v).filter((v): v is VeredictoIdentidad => !!v);
  const temporales = vs.flatMap((v) => v.temporales ?? []);
  const fechas: FechaLeidaExamen[] = vs.flatMap((v) => v.fecha_examen && v.fecha_origen
    ? [{ fecha: v.fecha_examen, origen: v.fecha_origen }] : []);
  return [
    validarTemporal(temporales, contexto?.temporalEsperada ?? null),
    validarFecha(fechas, contexto?.fechaExamenCampo ?? null, hoyIso),
    validarVigencia(fechaParaVigencia(fechas, contexto?.fechaExamenCampo ?? null), contexto?.ingreso ?? null),
  ];
}

/** Primera hoja del PDF como imagen (pdf.js, igual que la miniatura de la cédula). null si no se puede. */
export async function primeraHojaPdf(file: Blob): Promise<string | null> {
  try {
    const pdfjs = await import('pdfjs-dist');
    if (!pdfjs.GlobalWorkerOptions.workerPort) {
      pdfjs.GlobalWorkerOptions.workerPort = new Worker(
        // Ruta relativa: el bundler de workers no resuelve especificadores de paquete.
        new URL('../../../../../../../../node_modules/pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url),
        { type: 'module' },
      );
    }
    const tarea = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    try {
      const pdf = await tarea.promise;
      const pagina = await pdf.getPage(1);
      const ancho = pagina.getViewport({ scale: 1 }).width;
      const viewport = pagina.getViewport({ scale: 360 / ancho });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await pagina.render({ canvas, viewport }).promise;
      return canvas.toDataURL('image/jpeg', 0.82);
    } finally {
      void tarea.destroy();
    }
  } catch {
    return null; // PDF que pdf.js no abre: queda el texto "Sin vista previa"
  }
}

/** Pinta las miniaturas reservadas en el diálogo abierto. Un fallo deja el texto, no rompe nada. */
function pintarMiniaturas(
  popup: HTMLElement, archivos: readonly ArchivoVerificado[], n: number,
  miniatura: (f: File) => Promise<string | null>,
): void {
  archivos.slice(0, n).forEach((a, i) => {
    void miniatura(a.file).then((src) => {
      const img = popup.querySelector<HTMLImageElement>(`img[data-exid-mini="${i}"]`);
      const msg = popup.querySelector<HTMLElement>(`[data-exid-mini-msg="${i}"]`);
      if (!img || !msg) return; // el diálogo ya se cerró
      if (src) {
        img.src = src;
        img.style.display = 'block';
        msg.style.display = 'none';
      } else {
        msg.textContent = 'Sin vista previa';
      }
    }).catch(() => undefined);
  });
}

/** Lo que se sabe del proceso para validar los datos del examen. */
export interface ContextoValidacion {
  /** La temporal del proceso: la del contrato o, sin él, la de la vacante remitida. */
  temporalEsperada?: TemporalEsperada | null;
  /** La fecha de ingreso de referencia (ms-hr, la misma del paso ARL). */
  ingreso?: IngresoReferencia | null;
  /** Lo escrito en «Fecha realización del examen» (AAAA-MM-DD). */
  fechaExamenCampo?: string | null;
}

export interface OpcionesChequeoIdentidad {
  /** Lo que va a pasar al cargar (unir PDF, reemplazo, NO APTO…), HTML ya armado. */
  detalleCargaHtml?: string;
  /** Primera hoja del PDF como imagen; por defecto pdf.js (las pruebas la reemplazan). */
  miniatura?: (file: File) => Promise<string | null>;
  /** Temporal, ingreso y fecha escrita, para validar los datos del examen. */
  contexto?: ContextoValidacion | null;
  /** Hoy (AAAA-MM-DD); por defecto el día del equipo. */
  hoyIso?: string;
  /** Qué se carga, para los textos («examen» / «soporte»). */
  queSeCarga?: string;
}

/** Máximo de miniaturas en el diálogo (una por examen adjuntado). */
const MAX_MINIATURAS = 4;

function hoyLocalIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Verifica cada PDF ORIGINAL antes de unirlos (el unido lleva nuestra portada con la cédula y
 * "coincidiría" siempre) y pide confirmar SIEMPRE, con el nivel de alerta que corresponda.
 * Un fallo del verificador no pasa en silencio: queda en ámbar y exige la revisión a ojo.
 * Si algún PDF no es de la persona, no se carga nada (sin excepción).
 */
export async function chequearIdentidadExamenes(
  api: ExamenIdentidadApi,
  archivos: { nombre: string; file: File }[],
  cedula: string,
  nombreCandidato: string,
  opciones: OpcionesChequeoIdentidad = {},
): Promise<ChequeoIdentidad> {
  const que = opciones.queSeCarga ?? 'examen';
  Swal.fire({
    title: `Verificando el ${que}…`,
    html: 'Comprobando que el documento sea de este candidato.',
    allowOutsideClick: false,
    allowEscapeKey: false,
    didOpen: () => Swal.showLoading(),
  });
  const verificados: ArchivoVerificado[] = await Promise.all(archivos.map(async (a) => {
    try {
      return { ...a, v: await firstValueFrom(api.verificar(a.file, cedula)) };
    } catch {
      return { ...a, v: null as VeredictoIdentidad | null };
    }
  }));
  Swal.close();

  const hallazgos = verificados.map((x) => hallazgoIdentidad(x.v));
  const campos = opciones.contexto === undefined ? [] : camposDelExamen(verificados, opciones.contexto, opciones.hoyIso ?? hoyLocalIso());
  const nivel = nivelIdentidad(hallazgos, campos);
  const fechas = verificados.flatMap((x) => x.v?.fecha_examen && x.v?.fecha_origen
    ? [{ fecha: x.v.fecha_examen, origen: x.v.fecha_origen }] : []);
  const fechaLeida = fechaDeLosPdf(fechas);
  const miniaturas = Math.min(verificados.length, MAX_MINIATURAS);
  const html = htmlChequeoIdentidad({
    nivel, archivos: verificados, cedula, nombre: nombreCandidato,
    detalleCargaHtml: opciones.detalleCargaHtml, miniaturas, campos,
  });
  const didOpen = (popup: HTMLElement) =>
    pintarMiniaturas(popup, verificados, miniaturas, opciones.miniatura ?? primeraHojaPdf);

  if (nivel === 'BLOQUEO') {
    // Sin «Cargar de todas formas»: el único camino es cambiar el archivo.
    await Swal.fire({
      icon: 'error',
      title: TITULO_IDENTIDAD.BLOQUEO.replace('examen', que),
      html, width: 680,
      confirmButtonText: 'Cambiar archivo',
      confirmButtonColor: '#21263C',
      allowOutsideClick: false,
      didOpen,
    });
    return { continuar: false, justificacion: null, fechaLeida, bloqueado: true };
  }

  const exigeRevision = nivel !== 'VERDE';
  const r = await Swal.fire({
    icon: nivel === 'VERDE' ? 'success' : 'warning',
    title: TITULO_IDENTIDAD[nivel].replace('examen', que),
    html,
    width: 680,
    showCancelButton: true,
    confirmButtonText: exigeRevision ? 'Cargar de todas formas' : 'Sí, es de esta persona: cargar',
    cancelButtonText: 'Cambiar archivo',
    confirmButtonColor: COLOR[nivel].texto,
    cancelButtonColor: '#21263C',
    reverseButtons: true,
    // «Cambiar archivo» es el botón por defecto: un Enter distraído no carga nada.
    focusCancel: true,
    allowOutsideClick: false,
    didOpen,
    preConfirm: exigeRevision ? () => {
      const popup = Swal.getPopup();
      const revisado = !!popup?.querySelector<HTMLInputElement>('#exid-revisado')?.checked;
      const motivo = String(popup?.querySelector<HTMLTextAreaElement>('#exid-motivo')?.value ?? '').trim();
      const falta = validarRevision(revisado, motivo);
      if (falta) {
        Swal.showValidationMessage(falta);
        return false;
      }
      return motivo;
    } : undefined,
  });
  if (!r.isConfirmed) return { continuar: false, justificacion: null, fechaLeida };
  if (!exigeRevision) return { continuar: true, justificacion: null, fechaLeida };
  const motivo = typeof r.value === 'string' ? r.value : '';
  return {
    continuar: true, fechaLeida,
    justificacion: justificacionRevision(hallazgos, nombreCandidato, cedula, motivo, campos),
  };
}
