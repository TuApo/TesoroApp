import { inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';

/**
 * El «plumbing» de diálogos y avisos (`abrirDialogo`, `ok`, `error`, `aviso`) vive en
 * `compartido/ayudante-parametrizacion.ts`, común a los 17 nietos (CORRECTOR, 27-nov-2026).
 */
export { AyudanteParametrizacion, textoError } from '../../compartido/ayudante-parametrizacion';

/**
 * Pestaña activa ligada a `?pestana=<clave>` de la URL. Sustituye a los índices de pestaña
 * cableados de la vieja (`tabActivo` + `cambiarTab(n)`): la Cadena y los demás nietos enlazan por
 * ruta + clave, y al cambiar de pestaña la URL se actualiza (replaceUrl) para poder compartirla.
 */
export class PestanasPorUrl {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly indice = signal(0);

  constructor(readonly claves: readonly string[]) {
    this.aplicar(this.route.snapshot.queryParamMap.get('pestana'));
    // Un enlace al MISMO nieto con otra `?pestana=` no recrea el componente: también se sigue
    // el observable (no solo el snapshot). Se crea en un inicializador de campo (contexto de
    // inyección), así que takeUntilDestroyed() se engancha al componente.
    this.route.queryParamMap?.pipe(takeUntilDestroyed())
      .subscribe(q => this.aplicar(q.get('pestana')));
  }

  private aplicar(clave: string | null): void {
    const i = clave ? this.claves.indexOf(clave) : -1;
    if (i >= 0 && i !== this.indice()) this.indice.set(i);
  }

  /** Valor de otro query param (p. ej. `centro`) como número, o null. */
  parametroNumero(nombre: string): number | null {
    const v = this.route.snapshot.queryParamMap.get(nombre);
    const n = v == null || v === '' ? NaN : Number(v);
    return Number.isFinite(n) ? n : null;
  }

  cambiar(indice: number): void {
    this.indice.set(indice);
    const pestana = this.claves[indice];
    if (!pestana) return;
    // Sin 'merge': los demás parámetros (p. ej. `centro=`) solo sirven a la pestaña con la que se
    // llegó; al cambiar de pestaña la URL queda solo con la nueva clave.
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { pestana },
      replaceUrl: true,
    }).catch(() => undefined);
  }

  ir(clave: string): void {
    const i = this.claves.indexOf(clave);
    if (i >= 0) this.cambiar(i);
  }
}

/** Raíz del módulo, para armar los routerLink entre nietos. */
export const RAIZ_PARAMETRIZACION = '/dashboard/parametrizacion';
