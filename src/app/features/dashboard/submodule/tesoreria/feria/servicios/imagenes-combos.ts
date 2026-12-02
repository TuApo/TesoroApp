import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, inject, signal } from '@angular/core';

import { FeriaApi, ImagenCombo } from './feria-api';

/**
 * `true` cuando el servidor no tiene imágenes de combos: sin la ruta (404, o 405 porque `/combos/{id}` solo
 * acepta PUT) o con la migración pendiente (409). Entonces la pantalla se ve como siempre, sin imágenes.
 */
export function servidorSinImagenes(e: unknown): boolean {
  return e instanceof HttpErrorResponse && [404, 405, 409, 501].includes(e.status);
}

/** Una imagen ya descargada: la URL local (`blob:`) y la versión que es. */
interface ImagenLocal {
  version: number;
  url: string;
}

/** Un número de verdad, o `null` (ojo: `Number(null)` es 0, y 0 no es una versión que haya mandado el servidor). */
function numero(valor: unknown): number | null {
  if (valor === null || valor === undefined || valor === '') return null;
  const n = Number(valor);
  return Number.isFinite(n) ? n : null;
}

const puedeCrearUrls = (): boolean =>
  typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof URL.revokeObjectURL === 'function';

/**
 * Las imágenes de los combos de feria, para pintarlas en la lista de combos y en los botones de venta.
 *
 * La imagen se pide con el token (el interceptor lo pone), así que no se puede usar `<img src>` directo a la API:
 * se descarga como blob y se muestra con una URL local (`URL.createObjectURL`). Cada imagen se descarga UNA vez por
 * `combo:versión` y queda en memoria; cuando cambia la versión se descarga la nueva y se suelta la URL vieja.
 *
 * Nada de esto puede romper la pantalla: si el servidor no tiene el lote, si la lista falla o si una imagen no
 * baja, el combo se ve sin imagen y ya.
 */
@Injectable({ providedIn: 'root' })
export class ImagenesCombos {

  private readonly api = inject(FeriaApi);

  /** combo → versión de su imagen, según el servidor. */
  private readonly versiones = signal<ReadonlyMap<number, number>>(new Map());
  /** combo → imagen ya descargada. */
  private readonly locales = signal<ReadonlyMap<number, ImagenLocal>>(new Map());
  /** Descargas en curso (`combo:versión`), para no pedir dos veces la misma. */
  private readonly descargando = new Set<string>();
  /** Sube con cada lista pedida y con cada cambio hecho aquí: una respuesta vieja no pisa lo más reciente. */
  private turno = 0;

  /** `false` si el servidor no tiene imágenes de combos (sin el lote o sin la migración); `null` = aún no se sabe. */
  readonly disponible = signal<boolean | null>(null);

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      for (const local of this.locales().values()) this.soltar(local.url);
    });
  }

  /** URL local de la imagen del combo, o `null` (no tiene, o todavía no bajó). Lee señales: úsala en la plantilla. */
  url(comboId: number): string | null {
    const version = this.versiones().get(comboId);
    const local = this.locales().get(comboId);
    return version !== undefined && local?.version === version ? local.url : null;
  }

  /** Si el combo tiene imagen en el servidor (aunque todavía no haya bajado). */
  tiene(comboId: number): boolean {
    return this.versiones().has(comboId);
  }

  /** Vuelve a pedir qué combos tienen imagen y descarga solo las que cambiaron. Las pantallas lo llaman al abrir. */
  refrescar(): void {
    const turno = ++this.turno;
    this.api.imagenes().subscribe({
      next: lista => {
        if (turno !== this.turno) return;
        this.disponible.set(true);
        this.aplicar(Array.isArray(lista) ? lista : []);
      },
      error: e => {
        if (turno !== this.turno) return;
        if (servidorSinImagenes(e)) {
          this.disponible.set(false);
          this.aplicar([]);
        }
        // Otro fallo (sin red, servidor caído): se queda lo que ya se veía.
      },
    });
  }

  /**
   * La imagen recién subida desde este equipo: se muestra ya con el mismo contenido que se mandó, sin volver a
   * descargarla. Sin una versión válida no hace nada (la traerá el próximo {@link refrescar}).
   */
  recordar(comboId: number, version: number | null | undefined, contenido: Blob): void {
    const v = numero(version);
    if (v === null || !(contenido instanceof Blob)) return;
    this.turno++;
    this.versiones.update(mapa => new Map(mapa).set(comboId, v));
    this.poner(comboId, v, contenido);
  }

  /** El combo quedó sin imagen (se quitó desde este equipo). */
  olvidar(comboId: number): void {
    this.turno++;
    if (this.versiones().has(comboId)) {
      this.versiones.update(mapa => {
        const nuevo = new Map(mapa);
        nuevo.delete(comboId);
        return nuevo;
      });
    }
    this.quitarLocal(comboId);
  }

  // ── Por dentro ────────────────────────────────────────────────────────────────────────────────

  private aplicar(lista: ImagenCombo[]): void {
    const versiones = new Map<number, number>();
    for (const imagen of lista) {
      const id = numero(imagen?.combo_id);
      const version = numero(imagen?.version);
      if (id !== null && version !== null) versiones.set(id, version);
    }
    this.versiones.set(versiones);

    // Se sueltan las imágenes que ya no están o que cambiaron de versión.
    for (const [id, local] of this.locales()) {
      if (versiones.get(id) !== local.version) this.quitarLocal(id);
    }
    for (const [id, version] of versiones) {
      if (this.locales().get(id)?.version !== version) this.descargar(id, version);
    }
  }

  private descargar(comboId: number, version: number): void {
    if (!puedeCrearUrls()) return;
    const clave = `${comboId}:${version}`;
    if (this.descargando.has(clave)) return;
    this.descargando.add(clave);
    this.api.imagenCombo(comboId, version).subscribe({
      next: blob => {
        this.descargando.delete(clave);
        // Si mientras bajaba cambió la versión (o se quitó), esta ya no sirve.
        if (this.versiones().get(comboId) !== version) return;
        if (!(blob instanceof Blob) || blob.size === 0) return;
        this.poner(comboId, version, blob);
      },
      // Una imagen que no baja no rompe nada: el combo se ve sin imagen y se reintenta en el próximo refrescar.
      error: () => this.descargando.delete(clave),
    });
  }

  private poner(comboId: number, version: number, contenido: Blob): void {
    if (!puedeCrearUrls()) return;
    let url: string;
    try {
      url = URL.createObjectURL(contenido);
    } catch {
      return;
    }
    const anterior = this.locales().get(comboId);
    this.locales.update(mapa => new Map(mapa).set(comboId, { version, url }));
    if (anterior) this.soltar(anterior.url);
  }

  private quitarLocal(comboId: number): void {
    const local = this.locales().get(comboId);
    if (!local) return;
    this.locales.update(mapa => {
      const nuevo = new Map(mapa);
      nuevo.delete(comboId);
      return nuevo;
    });
    this.soltar(local.url);
  }

  private soltar(url: string): void {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* nada que soltar */
    }
  }
}
