import { Injectable, computed, signal } from '@angular/core';

/**
 * Panel lateral de VISTA PREVIA y DRILL-DOWN [REP-01/02]: cualquier cifra, fila o código de la
 * pantalla abre aquí su detalle sin sacar al usuario de lo que estaba mirando. Es una PILA:
 * balance → movimientos de la cuenta → comprobante → linaje, con migas para volver.
 */
export type VistaPanel =
  | { tipo: 'comprobante'; id: string; titulo?: string }
  | { tipo: 'linaje'; id: string; titulo?: string }
  | { tipo: 'movimientos'; cuenta: string; anio: number; desde: number; hasta: number; tercero?: string | null; cc?: string | null; sin_tercero?: boolean; sin_cc?: boolean; sin_cierre_anio?: boolean; acumulado?: boolean; sin_cierre?: boolean; titulo?: string }
  | { tipo: 'tercero'; id: string; titulo?: string }
  | { tipo: 'cuenta'; codigo: string; titulo?: string }
  | { tipo: 'parametro'; clave: string; titulo?: string };

@Injectable({ providedIn: 'root' })
export class PanelLateral {
  readonly pila = signal<VistaPanel[]>([]);
  readonly abierto = computed(() => this.pila().length > 0);
  readonly actual = computed(() => this.pila().at(-1) ?? null);
  /** Ancho preferido (el usuario lo amplía para ver comprobantes largos). */
  readonly ancho = signal<'normal' | 'amplio'>('normal');

  /** Abre una vista nueva (reemplaza la pila). */
  abrir(v: VistaPanel): void {
    this.pila.set([v]);
  }

  /** Profundiza desde la vista actual (drill-down). */
  apilar(v: VistaPanel): void {
    this.pila.update(p => [...p, v]);
  }

  volverA(indice: number): void {
    this.pila.update(p => p.slice(0, indice + 1));
  }

  volver(): void {
    this.pila.update(p => p.slice(0, -1));
  }

  cerrar(): void {
    this.pila.set([]);
  }

  alternarAncho(): void {
    this.ancho.update(a => (a === 'normal' ? 'amplio' : 'normal'));
  }

  static titulo(v: VistaPanel): string {
    if (v.titulo) return v.titulo;
    switch (v.tipo) {
      case 'comprobante': return 'Comprobante';
      case 'linaje': return 'Linaje';
      case 'movimientos': return `Movimientos ${v.cuenta}`;
      case 'tercero': return 'Tercero';
      case 'cuenta': return `Cuenta ${v.codigo}`;
      case 'parametro': return v.clave;
    }
  }
}
