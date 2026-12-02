import { Injectable, inject } from '@angular/core';
import { AlmacenAssetsService } from '../assets/almacen-assets.service';

export interface ResultadoFotoLocal {
  /** ok: una cara. La validación IA del servidor sigue pendiente al subir (§6). */
  estado: 'ok' | 'sin-cara' | 'varias-caras' | 'sin-modelo';
  caras: number;
}

const urlDe = (b: Uint8Array, tipo: string) => URL.createObjectURL(new Blob([b as BlobPart], { type: tipo }));

/**
 * Prueba local de la foto con los modelos del almacén. Carga MediaPipe desde bytes en vez de
 * `/mediapipe/...`: esa ruta absoluta no existe bajo `file://` (Electron) y sin red no hay
 * de dónde bajarla. Sin modelo responde `sin-modelo`: nunca aprueba ni bloquea a ciegas.
 */
@Injectable({ providedIn: 'root' })
export class ValidacionFotoLocalService {
  private readonly assets = inject(AlmacenAssetsService);
  private detector: Promise<any | null> | null = null;

  private cargar(): Promise<any | null> {
    this.detector ??= (async () => {
      const [modelo, js, wasm] = await Promise.all([
        this.assets.leerRuta('mediapipe/face_landmarker.task'),
        this.assets.leerRuta('mediapipe/wasm/vision_wasm_internal.js'),
        this.assets.leerRuta('mediapipe/wasm/vision_wasm_internal.wasm'),
      ]);
      if (!modelo || !js || !wasm) { this.detector = null; return null; }
      const vision = await import('@mediapipe/tasks-vision');
      return vision.FaceLandmarker.createFromOptions(
        { wasmLoaderPath: urlDe(js, 'text/javascript'), wasmBinaryPath: urlDe(wasm, 'application/wasm') },
        { baseOptions: { modelAssetBuffer: modelo }, runningMode: 'IMAGE', numFaces: 3 },
      );
    })().catch((e) => {
      console.warn('[documentos-offline] detector de rostro no disponible', e);
      this.detector = null;
      return null;
    });
    return this.detector;
  }

  async validar(imagen: HTMLImageElement | HTMLCanvasElement): Promise<ResultadoFotoLocal> {
    const d = await this.cargar();
    if (!d) return { estado: 'sin-modelo', caras: 0 };
    const caras = d.detect(imagen).faceLandmarks?.length ?? 0;
    return { estado: caras === 0 ? 'sin-cara' : caras > 1 ? 'varias-caras' : 'ok', caras };
  }
}
