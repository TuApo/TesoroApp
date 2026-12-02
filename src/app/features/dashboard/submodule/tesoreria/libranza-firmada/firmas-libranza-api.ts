import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, firstValueFrom, timeout } from 'rxjs';
import { environment } from '@/environments/environment';

/**
 * Libranza firmada EN MODO PRUEBA (T10 de la reunión del 20-nov; ronda 2, 24-nov). Gerencia decide cuál de las dos se
 * queda; mientras tanto las dos son opcionales y ninguna frena autorizar, ejecutar ni imprimir:
 *   - `ADJUNTO`: foto o escaneo de la libranza ya firmada en papel (JPG, PNG, WEBP o PDF).
 *   - `TRAZO`: la firma hecha con el dedo en la pantalla; sale en la libranza reimpresa junto al QR.
 *
 *   - `CONTRATACION` (R4-T7, reunión 27-nov): la firma que la persona registró en contratación, con un clic. La trae el
 *     SERVIDOR por la cédula de la autorización (`POST …/firmas/contratacion`); sale en la libranza como la de pantalla.
 *   - `HUELLA` (R4-T7): montada y APAGADA hasta que gerencia la apruebe (parámetro `FIRMA_HUELLA`).
 *
 * Servidor: `/gestion_tesoreria/v2/autorizaciones/{id}/firmas` (ms-payroll, V52_80). Una firma guardada no se borra ni
 * se cambia: si hace falta se guarda otra y la más reciente es la que se imprime.
 */
export type ClaseFirma = 'TRAZO' | 'ADJUNTO' | 'CONTRATACION' | 'HUELLA';
/** Las que van en la línea de firma de la libranza (la más reciente de las dos manda). */
export const CLASES_QUE_FIRMAN: readonly ClaseFirma[] = ['TRAZO', 'CONTRATACION'];
export type MomentoFirma = 'AUTORIZAR' | 'EJECUTAR' | 'DESPUES';

export interface FirmaGuardada {
  id: number;
  clase: ClaseFirma;
  momento: MomentoFirma;
  tipo: string;
  tamano: number;
  guardada_por: string | null;
  /** ISO UTC. */
  guardada_en: string | null;
}

export interface FirmasDeLibranza {
  transaccion_id: number;
  codigo_autorizacion: string | null;
  /** Aditiva (T-A9, 24-nov): la cédula, para traer la firma registrada en contratación. */
  numero_documento?: string | null;
  estado: string | null;
  modo_prueba: boolean;
  /** `false` mientras la base no tenga la tabla (V52_80): la sección se ve, pero no deja guardar. */
  disponible: boolean;
  /** Aditiva (R4-T7): el servidor puede traer la firma de contratación con un clic. Ausente = servidor anterior. */
  contratacion_disponible?: boolean | null;
  /** Aditiva (R4-T7): la huella en la libranza está aprobada (parámetro `FIRMA_HUELLA`). Ausente = apagada. */
  huella_habilitada?: boolean | null;
  firmas: FirmaGuardada[];
}

/** La firma lista para estampar en el PDF. */
export interface FirmaParaLibranza {
  /** `data:image/png;base64,…`; vacío si no hay firma pero sí quién recibió (R4-T8). */
  imagen: string;
  /** ISO UTC del momento en que se firmó. */
  fecha: string | null;
  /** R4-T7: de dónde salió la firma: en pantalla (`TRAZO`) o la registrada en contratación (`CONTRATACION`). */
  origen?: ClaseFirma | null;
  /** R4-T8: «Recibió: …» del registro de entrega vigente (sale en la libranza reimpresa). */
  recibio?: string | null;
  /** R4-T7 (huella, apagada por defecto): la huella tomada con el lector, PNG `data:`. */
  huella?: string | null;
}

/** `true` si el servidor todavía no tiene la libranza firmada (sin la ruta o sin la migración). */
export function servidorSinFirmas(e: unknown): boolean {
  return e instanceof HttpErrorResponse && [404, 405, 501].includes(e.status)
    && !(e.error && typeof e.error === 'object' && (e.error as { codigo?: string }).codigo === 'AUTORIZACION_NO_EXISTE');
}

@Injectable({ providedIn: 'root' })
export class FirmasLibranzaApi {

  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_tesoreria/v2/autorizaciones`;

  listar(transaccionId: number): Observable<FirmasDeLibranza> {
    return this.http.get<FirmasDeLibranza>(`${this.base}/${transaccionId}/firmas`);
  }

  archivo(transaccionId: number, firmaId: number): Observable<Blob> {
    return this.http.get(`${this.base}/${transaccionId}/firmas/${firmaId}/archivo`, { responseType: 'blob' });
  }

  /**
   * T-A9 (reunión 24-nov): la firma que la persona registró en contratación (ms-hr, biometría del programa de Iván),
   * para compararla a ojo con la de la libranza. 404 si no registró firma. Nunca se estampa en un papel.
   */
  firmaDeContratacion(cedula: string): Observable<Blob> {
    return this.http.get(`${environment.apiUrl}/gestion_contratacion/biometria/file/${encodeURIComponent(cedula)}/firma`,
      { responseType: 'blob' });
  }

  /**
   * R4-T7 (a): «Usar la firma registrada en contratación». Sin archivo: el servidor la trae de contratación por la cédula
   * de la autorización. 404 `SIN_FIRMA_EN_CONTRATACION` si no la hay; 409 `CONTRATACION_NO_RESPONDE` si no contesta.
   */
  usarFirmaDeContratacion(transaccionId: number, momento: MomentoFirma): Observable<FirmaGuardada & { repetida?: boolean }> {
    return this.http.post<FirmaGuardada & { repetida?: boolean }>(`${this.base}/${transaccionId}/firmas/contratacion`, null,
      { params: { momento } });
  }

  guardar(transaccionId: number, clase: ClaseFirma, momento: MomentoFirma, archivo: Blob, nombre: string): Observable<FirmaGuardada> {
    const datos = new FormData();
    datos.append('archivo', archivo, nombre);
    datos.append('clase', clase);
    datos.append('momento', momento);
    return this.http.post<FirmaGuardada>(`${this.base}/${transaccionId}/firmas`, datos);
  }

  /**
   * La firma más reciente de la autorización (en pantalla o la de contratación, R4-T7), lista para el PDF, con quién
   * recibió el bono (R4-T8) y la huella si está encendida; `null` si no hay nada o si el servidor no responde en 5 s.
   * Nunca falla: la libranza se imprime igual, con la línea de firma en blanco como siempre.
   */
  async firmaParaLibranza(transaccionId: number | null | undefined): Promise<FirmaParaLibranza | null> {
    if (!transaccionId) return null;
    const [firma, recibio] = await Promise.all([this.firmaEstampable(transaccionId), this.recibioDe(transaccionId)]);
    if (!firma && !recibio) return null;
    return { imagen: '', fecha: null, origen: null, huella: null, ...(firma ?? {}), recibio };
  }

  private async firmaEstampable(transaccionId: number): Promise<FirmaParaLibranza | null> {
    try {
      const lista = await firstValueFrom(this.listar(transaccionId).pipe(timeout(5000)));
      const firmas = lista.firmas ?? [];
      const firma = firmas.find(f => CLASES_QUE_FIRMAN.includes(f.clase) && f.tipo.startsWith('image/'));
      const huella = lista.huella_habilitada ? firmas.find(f => f.clase === 'HUELLA' && f.tipo.startsWith('image/')) : undefined;
      if (!firma && !huella) return null;
      const imagenDe = async (f: FirmaGuardada | undefined) => {
        if (!f) return null;
        try {
          return await comoPngDataUrl(await firstValueFrom(this.archivo(transaccionId, f.id).pipe(timeout(5000))));
        } catch {
          return null;
        }
      };
      const [imagen, imagenHuella] = await Promise.all([imagenDe(firma), imagenDe(huella)]);
      if (!imagen && !imagenHuella) return null;
      return { imagen: imagen ?? '', fecha: firma?.guardada_en ?? null, origen: firma?.clase ?? null, huella: imagenHuella };
    } catch {
      return null;
    }
  }

  /** «Recibió: …» del registro de entrega vigente; `null` si no hay, o si el servidor no lo tiene o no responde. */
  private async recibioDe(transaccionId: number): Promise<string | null> {
    try {
      const r = await firstValueFrom(this.http.get<{ vigente?: { texto?: string | null } | null }>(
        `${this.base}/${transaccionId}/entrega`).pipe(timeout(5000)));
      return r?.vigente?.texto || null;
    } catch {
      return null;
    }
  }
}

/**
 * La imagen como PNG `data:` (el PDF de la libranza estampa PNG). Un PNG va tal cual; una foto JPG o WEBP (la firma de
 * contratación podría venir así) se repinta en un lienzo. Si no se puede, se devuelve como venga.
 */
export async function comoPngDataUrl(blob: Blob): Promise<string> {
  const url = await comoDataUrl(blob);
  if (url.startsWith('data:image/png') || typeof document === 'undefined' || typeof createImageBitmap !== 'function') return url;
  try {
    const bitmap = await createImageBitmap(blob);
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.max(1, bitmap.width);
    lienzo.height = Math.max(1, bitmap.height);
    lienzo.getContext('2d')?.drawImage(bitmap, 0, 0);
    bitmap.close?.();
    return lienzo.toDataURL('image/png');
  } catch {
    return url;
  }
}

export function comoDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolver, rechazar) => {
    const lector = new FileReader();
    lector.onload = () => resolver(String(lector.result));
    lector.onerror = () => rechazar(lector.error);
    lector.readAsDataURL(blob);
  });
}

/**
 * Reduce una foto a 1600 px por el lado mayor (JPEG 0,85) para que suba rápido desde el celular. Un PDF, o una imagen
 * que el navegador no sepa abrir, se devuelve tal cual (el servidor acepta hasta 6 MB).
 */
export async function reducirFoto(archivo: File, ladoMaximo = 1600): Promise<{ blob: Blob; nombre: string }> {
  if (!archivo.type.startsWith('image/') || typeof createImageBitmap !== 'function') {
    return { blob: archivo, nombre: archivo.name || 'libranza-firmada' };
  }
  try {
    const bitmap = await createImageBitmap(archivo);
    const escala = Math.min(1, ladoMaximo / Math.max(bitmap.width, bitmap.height));
    if (escala === 1 && archivo.size < 1.5 * 1024 * 1024) {
      bitmap.close?.();
      return { blob: archivo, nombre: archivo.name || 'libranza-firmada' };
    }
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.max(1, Math.round(bitmap.width * escala));
    lienzo.height = Math.max(1, Math.round(bitmap.height * escala));
    const ctx = lienzo.getContext('2d');
    if (!ctx) return { blob: archivo, nombre: archivo.name || 'libranza-firmada' };
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, lienzo.width, lienzo.height);
    ctx.drawImage(bitmap, 0, 0, lienzo.width, lienzo.height);
    bitmap.close?.();
    const blob = await new Promise<Blob | null>(r => lienzo.toBlob(b => r(b), 'image/jpeg', 0.85));
    if (!blob) return { blob: archivo, nombre: archivo.name || 'libranza-firmada' };
    const base = (archivo.name || 'libranza-firmada').replace(/\.[^.]+$/, '');
    return { blob, nombre: `${base}.jpg` };
  } catch {
    return { blob: archivo, nombre: archivo.name || 'libranza-firmada' };
  }
}
