import { Injectable, inject } from '@angular/core';
import { AlmacenAssetsService } from './assets/almacen-assets.service';
import { ALMACENES, guardar, leer } from './bd-local';
import { CapturaBiometricaService } from './captura/captura-biometrica.service';
import { DocumentoOfflineService } from './documentos/documento-offline.service';
import { SYNC_DOCUMENTOS, TIPO_BIOMETRIA, TIPO_DOCUMENTO } from './puerto-sync';
import { OperacionLocal, ResultadoOperacion } from '../sync/sync.modelos';

const K_ULTIMA = 'documentos-ultima-descarga';
const INTERVALO_MS = 12 * 3600_000;

/**
 * Lleva al estado local lo que el servidor responde. Debe correr en cada arranque: si no hay
 * manejador registrado la subida sigue funcionando, pero la captura rechazada no llegaría
 * nunca a «volver a capturar».
 */
@Injectable({ providedIn: 'root' })
export class EnlaceSyncDocumentosService {
  private readonly sync = inject(SYNC_DOCUMENTOS);
  private readonly documentos = inject(DocumentoOfflineService);
  private readonly capturas = inject(CapturaBiometricaService);
  private readonly assets = inject(AlmacenAssetsService);
  private arranque: Promise<void> | null = null;

  iniciar(): Promise<void> {
    this.arranque ??= this.arrancar().catch((e) => {
      this.arranque = null;
      console.warn('[documentos-offline] sin motor de sync aquí', e);
    });
    return this.arranque;
  }

  private async arrancar(): Promise<void> {
    await this.sync.iniciar();
    const idDoc = (op: OperacionLocal) => (op.payload as { documento_id?: string })?.documento_id ?? '';
    this.sync.registrarManejador({
      tipo: TIPO_DOCUMENTO,
      alConfirmar: (op) => this.documentos.marcar(idDoc(op), 'CONFIRMADO'),
      alFallar: (op, r) => (r.estado === 'RECHAZADA' ? this.documentos.marcar(idDoc(op), 'RECHAZADO') : undefined),
    });
    const responder = (op: OperacionLocal, r: ResultadoOperacion) =>
      this.capturas.aplicarRespuesta(op.op_id, r.estado, r.codigo, r.mensaje);
    this.sync.registrarManejador({ tipo: TIPO_BIOMETRIA, alConfirmar: responder, alFallar: (op, r) => (r.estado === 'RECHAZADA' ? responder(op, r) : undefined) });
    await this.documentos.reintentarEncolado();
    await this.capturas.reintentarEncolado();
    await this.documentos.reciclar();
    await this.capturas.reciclar();
    void this.prepararDocumentos();
  }

  /** ¿Están en el equipo los assets obligatorios y el paquete EPS? Sin eso no se generan documentos sin red. */
  async documentosListos(): Promise<boolean> {
    const [estado, eps] = await Promise.all([this.assets.estado(), this.assets.paqueteEps()]);
    return estado.total > 0 && estado.faltanObligatorios.length === 0 && !!eps;
  }

  /**
   * Baja el conjunto `documentos` si hay red y pasó el intervalo: los escaneos EPS pesan y no
   * tienen versión propia que comparar. Con `forzar` lo usa «Preparar el día». Nunca lanza:
   * sin descarga se sigue con lo que ya hay en el equipo.
   */
  async prepararDocumentos(forzar = false, ahora = Date.now()): Promise<void> {
    if (navigator.onLine === false) return;
    const ultima = (await leer<number>(ALMACENES.meta, K_ULTIMA).catch(() => undefined)) ?? 0;
    if (!forzar && ahora - ultima < INTERVALO_MS) return;
    try {
      const r = await this.assets.sincronizar();
      await this.assets.sincronizarEps();
      if (r.estado === 'actualizado' || r.estado === 'al-dia') await guardar(ALMACENES.meta, K_ULTIMA, ahora);
    } catch (e) {
      console.warn('[documentos-offline] no se pudo actualizar el conjunto documentos', e);
    }
  }
}
