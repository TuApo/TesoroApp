/**
 * Fotos de combos y productos del catálogo. El endpoint exige el token, así que una etiqueta <img> no puede pedirlas
 * sola: se bajan una vez por versión con HttpClient y se muestran como URL local. La versión viene en cada combo o
 * producto (`imagen_version`): si cambia, se vuelve a bajar; si no, se reutiliza.
 */
import { DestroyRef, Injectable, inject, signal } from '@angular/core';

import { MercadosApi, TipoArticulo } from './mercados-api';

interface Local { version: number; url: string }

@Injectable()
export class ImagenesCatalogo {
  private readonly api = inject(MercadosApi);
  private readonly locales = signal<ReadonlyMap<string, Local>>(new Map());
  private readonly bajando = new Set<string>();
  /** Versiones que no se pudieron bajar: no se reintentan en cada repintado (sí al cambiar la versión). */
  private readonly fallidas = new Set<string>();

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      for (const l of this.locales().values()) this.soltar(l.url);
    });
  }

  /** URL local de la foto, o `null` (no tiene o todavía no bajó). Lee señales: úsala en la plantilla. */
  url(tipo: TipoArticulo, id: number, version: number | null | undefined): string | null {
    if (!version) return null;
    const llave = `${tipo}:${id}`;
    const local = this.locales().get(llave);
    if (local?.version === version) return local.url;
    this.bajar(llave, tipo, id, version);
    return local?.url ?? null;
  }

  /** La foto recién subida desde este equipo: se muestra ya, sin volver a bajarla. */
  recordar(tipo: TipoArticulo, id: number, version: number, contenido: Blob): void {
    this.poner(`${tipo}:${id}`, version, contenido);
  }

  olvidar(tipo: TipoArticulo, id: number): void {
    const llave = `${tipo}:${id}`;
    const l = this.locales().get(llave);
    if (!l) return;
    this.soltar(l.url);
    this.locales.update(m => { const n = new Map(m); n.delete(llave); return n; });
  }

  private bajar(llave: string, tipo: TipoArticulo, id: number, version: number): void {
    const turno = `${llave}@${version}`;
    if (this.bajando.has(turno) || this.fallidas.has(turno)) return;
    this.bajando.add(turno);
    // Fuera del ciclo de detección: url() se llama desde la plantilla.
    queueMicrotask(() => {
      this.api.imagen(tipo, id).subscribe({
        next: blob => { this.bajando.delete(turno); this.poner(llave, version, blob); },
        error: () => { this.bajando.delete(turno); this.fallidas.add(turno); },
      });
    });
  }

  private poner(llave: string, version: number, contenido: Blob): void {
    let url: string;
    try { url = URL.createObjectURL(contenido); } catch { return; }
    const anterior = this.locales().get(llave);
    this.locales.update(m => new Map(m).set(llave, { version, url }));
    if (anterior) this.soltar(anterior.url);
  }

  private soltar(url: string): void {
    try { URL.revokeObjectURL(url); } catch { /* ya estaba suelta */ }
  }
}
