import { Injectable, inject } from '@angular/core';
import { esAppInstalada } from '../../security/plataforma.util';
import { CasoLocalService } from '../caso-local.service';
import { AlmacenAssetsService, normalizarRuta } from './almacen-assets.service';

const ES_ESTATICO = /^(Docs|logos|firma|fonts|mediapipe)\//;

const responder = (b: Uint8Array, mime = 'application/octet-stream') =>
  new Response(b as BodyInit, { status: 200, headers: { 'Content-Type': mime } });

function mimePorRuta(r: string): string {
  if (/\.pdf$/i.test(r)) return 'application/pdf';
  if (/\.png$/i.test(r)) return 'image/png';
  if (/\.jpe?g$/i.test(r)) return 'image/jpeg';
  if (/\.ttf$/i.test(r)) return 'font/ttf';
  return 'application/octet-stream';
}

/**
 * El `fetch` de los generadores de PDF. Sustituye a `fetch(url, { cache: 'no-store' })`:
 *
 *  - Plantillas, logos y fuentes salen del almacén versionado; si aún no se descargó, de la
 *    URL de siempre.
 *  - Firma, huella y foto del servidor siguen sin caché HTTP (la URL es fija y el archivo
 *    cambia al recapturar), y dejan copia cifrada para cuando no haya red.
 *
 * Devuelve un `Response` para que los generadores no cambien: ya hacen `.ok` y `.blob()`.
 */
@Injectable({ providedIn: 'root' })
export class RecursosDocumentoService {
  private readonly assets = inject(AlmacenAssetsService);
  private readonly casos = inject(CasoLocalService);

  async fetch(url: string): Promise<Response> {
    if (/^(data|blob):/i.test(url)) return fetch(url);
    const ruta = normalizarRuta(url);
    if (ES_ESTATICO.test(ruta)) {
      const b = await this.assets.leerRuta(ruta).catch(() => null);
      return b ? responder(b, mimePorRuta(ruta)) : fetch(url);
    }
    return this.dinamico(url);
  }

  private async dinamico(url: string): Promise<Response> {
    const clave = `url:${url.split('?')[0]}`;
    const local = () => this.casos.leerArchivo(clave).catch(() => null);
    if (navigator.onLine === false) {
      const f = await local();
      if (f) return responder(f.bytes, f.mime);
    }
    try {
      const r = await fetch(url, { cache: 'no-store' });
      if (r.ok && esAppInstalada()) {
        const mime = r.headers.get('content-type') ?? 'application/octet-stream';
        void r.clone().arrayBuffer()
          .then((ab) => this.casos.escribirArchivo(clave, new Uint8Array(ab), mime))
          .catch((e) => console.warn('[documentos-offline] sin copia del archivo', e));
      }
      return r;
    } catch (e) {
      const f = await local();
      if (f) return responder(f.bytes, f.mime);
      throw e;
    }
  }
}
