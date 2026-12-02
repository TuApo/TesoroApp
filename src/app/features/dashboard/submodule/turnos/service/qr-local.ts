import { signal } from '@angular/core';
import QRCode from 'qrcode';

/**
 * QR generado en el propio equipo, en vez de `api.qrserver.com`: el televisor sin internet lo sigue
 * pintando y la URL del curso no sale a un tercero. La generación es asíncrona; quien lee `de()`
 * desde una plantilla se repinta cuando el valor llega, porque `valores` es una señal.
 */
export class GeneradorQr {
  private readonly valores = signal<Record<string, string>>({});
  private readonly pedidos = new Set<string>();

  constructor(private readonly opciones: { width: number; margin: number }) {}

  de(texto: string | null | undefined): string | null {
    if (!texto) return null;
    const listo = this.valores()[texto];
    if (listo) return listo;
    if (!this.pedidos.has(texto)) {
      this.pedidos.add(texto);
      QRCode.toDataURL(texto, this.opciones)
        .then(uri => this.valores.update(v => ({ ...v, [texto]: uri })))
        .catch(() => this.pedidos.delete(texto));
    }
    return null;
  }
}
