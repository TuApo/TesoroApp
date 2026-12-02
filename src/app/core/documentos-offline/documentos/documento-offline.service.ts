import { Injectable, inject } from '@angular/core';
import { PDFDocument } from 'pdf-lib';
import { ALMACENES, borrar, guardar, leer, porIndice, sha256Hex, todos, uuid } from '../bd-local';
import { Cifrado, CifradoLocalService } from '../cifrado-local.service';
import { SYNC_DOCUMENTOS, TIPO_DOCUMENTO } from '../puerto-sync';

export type MotorDocumento = 'jspdf' | 'pdf-lib' | 'canvas-eps' | 'print-to-pdf';
export type EstadoDocumento = 'EN_EQUIPO' | 'CONFIRMADO' | 'RECHAZADO';

export interface DocumentoLocal {
  id: string;
  casoId: string;
  cedula: string;
  titulo: string;
  fileName: string;
  sha256: string;
  bytes: number;
  plantillaVersion: string;
  motor: MotorDocumento;
  marcaOffline: boolean;
  generadoEn: string;
  estado: EstadoDocumento;
  opId: string;
  /** false = el motor no lo aceptó aún: `reintentarEncolado` lo vuelve a intentar. */
  encolado: boolean;
  /** Cuándo lo confirmó el servidor: arranca la gracia de reciclaje. */
  confirmadoEn?: string;
  meta: Record<string, unknown>;
  datos: Cifrado;
}

export interface EntradaDocumento {
  casoId: string; cedula: string; titulo: string; fileName: string;
  plantillaVersion: string; motor: MotorDocumento; bytes: Uint8Array;
  /** tipo documental, contrato, proceso: lo que necesita la carga al servidor. */
  meta?: Record<string, unknown>;
}

export const MARCA_OFFLINE = 'tuapo-offline';

/** Metadatos, no tinta: el formato sigue igual y el PDF se distingue (D3). Falla → PDF original. */
export async function marcarPdfOffline(b: Uint8Array, version: string, fecha = new Date()): Promise<Uint8Array> {
  try {
    const doc = await PDFDocument.load(b, { updateMetadata: false });
    doc.setKeywords([MARCA_OFFLINE, `plantilla:${version}`, `generado:${fecha.toISOString()}`]);
    return await doc.save({ updateFieldAppearances: false });
  } catch {
    return b;
  }
}

/**
 * I5: el PDF se genera una vez. Se sella, se cifra y se encola, y lo que sube son estos bytes.
 *
 * Una segunda llamada para el mismo caso y título devuelve el documento ya guardado y no
 * encola nada: pulsar otra vez «Generar» no puede producir otra evidencia. Tras un rechazo
 * se permite una nueva versión; la rechazada no se borra.
 */
@Injectable({ providedIn: 'root' })
export class DocumentoOfflineService {
  private readonly cifrado = inject(CifradoLocalService);
  private readonly sync = inject(SYNC_DOCUMENTOS);

  private ctx = (id: string) => `documento:${id}`;

  async buscar(casoId: string, titulo: string): Promise<DocumentoLocal | null> {
    const lista = await porIndice<DocumentoLocal>(ALMACENES.documentos, 'caso', casoId);
    return lista.find((d) => d.titulo === titulo && d.estado !== 'RECHAZADO') ?? null;
  }

  listar(casoId: string): Promise<DocumentoLocal[]> {
    return porIndice<DocumentoLocal>(ALMACENES.documentos, 'caso', casoId);
  }

  async leerBytes(d: Pick<DocumentoLocal, 'id' | 'sha256'>): Promise<Uint8Array> {
    const f = await leer<DocumentoLocal>(ALMACENES.documentos, d.id);
    if (!f) throw new Error(`Documento ${d.id} no está en el equipo`);
    const b = await this.cifrado.descifrar(f.datos, this.ctx(d.id));
    if ((await sha256Hex(b)) !== f.sha256) throw new Error(`Documento ${d.id}: el hash no coincide`);
    return b;
  }

  /** Quien pulsa Generar dos veces en paralelo comparte la misma persistencia. */
  private enCurso = new Map<string, Promise<{ documento: DocumentoLocal; nuevo: boolean }>>();

  persistirUnaVez(e: EntradaDocumento): Promise<{ documento: DocumentoLocal; nuevo: boolean }> {
    const k = `${e.casoId}|${e.titulo}`;
    let p = this.enCurso.get(k);
    if (!p) {
      p = this.persistir(e).finally(() => this.enCurso.delete(k));
      this.enCurso.set(k, p);
    }
    return p;
  }

  private async persistir(e: EntradaDocumento): Promise<{ documento: DocumentoLocal; nuevo: boolean }> {
    const previo = await this.buscar(e.casoId, e.titulo);
    if (previo) return { documento: previo, nuevo: false };

    const generadoEn = new Date();
    const sellado = await marcarPdfOffline(e.bytes, e.plantillaVersion, generadoEn);
    const sha256 = await sha256Hex(sellado);
    const id = uuid();
    const opId = uuid();
    const documento: DocumentoLocal = {
      id, opId, casoId: e.casoId, cedula: e.cedula, titulo: e.titulo, fileName: e.fileName, sha256, bytes: sellado.length,
      plantillaVersion: e.plantillaVersion, motor: e.motor, marcaOffline: true, generadoEn: generadoEn.toISOString(),
      estado: 'EN_EQUIPO', encolado: false, meta: e.meta ?? {}, datos: await this.cifrado.cifrar(sellado, this.ctx(id)),
    };
    // Primero el archivo: si el motor falla, el documento sigue en el equipo y se reintenta.
    await guardar(ALMACENES.documentos, id, documento);
    return { documento: await this.encolar(documento, sellado), nuevo: true };
  }

  private async encolar(d: DocumentoLocal, bytes: Uint8Array): Promise<DocumentoLocal> {
    try {
      await this.sync.encolar({
        op_id: d.opId, tipo: TIPO_DOCUMENTO, caso_id: d.casoId, capturado_en: d.generadoEn,
        payload: {
          ...d.meta, documento_id: d.id, title: d.titulo, file_name: d.fileName, sha256: d.sha256,
          plantilla_version: d.plantillaVersion, motor: d.motor, marca_offline: d.marcaOffline,
        },
        archivos: [{ datos: bytes, tipo: 'DOCUMENTO', nombre: d.fileName, mime: typeof d.meta['mime'] === 'string' ? d.meta['mime'] : 'application/pdf' }],
      });
      const encolado = { ...d, encolado: true };
      await guardar(ALMACENES.documentos, d.id, encolado);
      return encolado;
    } catch (e) {
      console.warn('[documentos-offline] motor de sync no disponible; el documento queda en el equipo', e);
      return d;
    }
  }

  /** Al arrancar: lo que se guardó cuando el motor no estaba disponible. */
  async reintentarEncolado(): Promise<number> {
    const faltan = (await todos<DocumentoLocal>(ALMACENES.documentos)).filter((d) => !d.encolado && d.estado === 'EN_EQUIPO');
    for (const d of faltan) await this.encolar(d, await this.leerBytes(d));
    return faltan.length;
  }

  /** Plan §4: solo confirmado y pasada la gracia. Lo demás no se toca nunca (I1). */
  async reciclar(graciaMs = 7 * 24 * 3600_000, ahora = Date.now()): Promise<number> {
    const viejos = (await todos<DocumentoLocal>(ALMACENES.documentos)).filter((d) =>
      d.estado === 'CONFIRMADO' && !!d.confirmadoEn && ahora - Date.parse(d.confirmadoEn) >= graciaMs);
    for (const d of viejos) await borrar(ALMACENES.documentos, d.id);
    return viejos.length;
  }

  /** Lo llama `EnlaceSyncDocumentosService` con la respuesta del servidor. */
  async marcar(id: string, estado: EstadoDocumento): Promise<void> {
    const d = await leer<DocumentoLocal>(ALMACENES.documentos, id);
    if (d) {
      await guardar(ALMACENES.documentos, id, {
        ...d, estado, confirmadoEn: estado === 'CONFIRMADO' ? new Date().toISOString() : d.confirmadoEn,
      });
    }
  }
}
