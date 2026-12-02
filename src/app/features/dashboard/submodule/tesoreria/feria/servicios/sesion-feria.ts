import { Injectable, signal } from '@angular/core';

/**
 * Lo que la cajera fija una vez y vale para toda la feria: el nombre o lugar del evento y, si
 * trabaja desde una sede transversal, la oficina a la que pertenecen las ventas.
 *
 * Se recuerda mientras dure la sesión del navegador (`sessionStorage`): sobrevive a recargar la
 * página y a cambiar de pestaña dentro de la pantalla, y se olvida al cerrar. Si el almacenamiento
 * no está disponible (modo privado, render en servidor) sigue funcionando en memoria.
 */
@Injectable({ providedIn: 'root' })
export class SesionFeria {

  static readonly CLAVE = 'tuapo.tesoreria.feria';

  /** Nombre o lugar de la feria (vacío = sin indicar). */
  readonly feria = signal('');
  /** Oficina elegida para las ventas cuando la sede activa es transversal. */
  readonly oficina = signal<string | null>(null);
  /**
   * Oficina de comercializadora de cuyo inventario salen los combos (L-T-C2c): `null` = la que corresponde a la sede
   * (automático), `0` = no descontar inventario (elegido a propósito), un id = esa oficina.
   */
  readonly oficinaInventario = signal<number | null>(null);
  /**
   * Sube con cada venta o anulación hecha en esta pestaña del navegador: la cabecera lo mira para
   * refrescar el mini tablero (sin pedirlo en cada venta: ver `BonoFeria`). No se guarda.
   */
  readonly movimientos = signal(0);

  constructor() {
    const guardado = leer();
    this.feria.set(guardado.feria);
    this.oficina.set(guardado.oficina);
    this.oficinaInventario.set(guardado.oficinaInventario);
  }

  avisarMovimiento(): void {
    this.movimientos.update(n => n + 1);
  }

  fijarFeria(nombre: string): void {
    this.feria.set(String(nombre ?? '').replace(/\s+/g, ' ').trim());
    this.guardar();
  }

  fijarOficina(oficina: string | null): void {
    this.oficina.set(oficina && oficina.trim() ? oficina.trim() : null);
    this.guardar();
  }

  fijarOficinaInventario(id: number | null): void {
    this.oficinaInventario.set(id === null || id === undefined || !Number.isFinite(Number(id)) ? null : Number(id));
    this.guardar();
  }

  private guardar(): void {
    try {
      sessionStorage.setItem(SesionFeria.CLAVE, JSON.stringify({
        feria: this.feria(), oficina: this.oficina(), oficinaInventario: this.oficinaInventario(),
      }));
    } catch { /* sin almacenamiento: queda en memoria */ }
  }
}

function leer(): { feria: string; oficina: string | null; oficinaInventario: number | null } {
  try {
    const crudo = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(SesionFeria.CLAVE) : null;
    const dato = crudo ? JSON.parse(crudo) : null;
    return {
      feria: typeof dato?.feria === 'string' ? dato.feria : '',
      oficina: typeof dato?.oficina === 'string' && dato.oficina ? dato.oficina : null,
      oficinaInventario: typeof dato?.oficinaInventario === 'number' && Number.isFinite(dato.oficinaInventario) ? dato.oficinaInventario : null,
    };
  } catch {
    return { feria: '', oficina: null, oficinaInventario: null };
  }
}
