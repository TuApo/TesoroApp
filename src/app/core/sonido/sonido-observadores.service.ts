import { Injectable, NgZone, OnDestroy, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { NavigationEnd, Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { Subscription, filter } from 'rxjs';

import { SonidoService } from './sonido.service';
import { EventoSonido } from './sonido-catalogo';

const ICONO_SWAL: readonly (readonly [string, EventoSonido])[] = [
  ['swal2-success', 'exito'],
  ['swal2-error', 'error'],
  ['swal2-warning', 'advertencia'],
];

const CONTROL_PRIMARIO =
  'button.mat-mdc-unelevated-button, button.mat-mdc-raised-button, button[type="submit"], button.swal2-confirm';

/**
 * Enganches que no pasan por cada pantalla (ESTANDAR-SONIDO.md, §7). Hay miles de `Swal.fire` y
 * cientos de snackbars y diálogos sin un punto central: no se migran, se observan.
 */
@Injectable({ providedIn: 'root' })
export class SonidoObservadoresService implements OnDestroy {
  private readonly sonido = inject(SonidoService);
  private readonly navegador = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly zona = inject(NgZone);
  private readonly dialogo = inject(MatDialog);
  private readonly router = inject(Router);

  private iniciado = false;
  private rutaPrevia: string | null = null;
  private observadorCuerpo: MutationObserver | null = null;
  private observadorOverlay: MutationObserver | null = null;
  private readonly subs = new Subscription();

  iniciar(): void {
    if (!this.sonido.habilitado || !this.navegador || this.iniciado) return;
    this.iniciado = true;
    this.sonido.iniciar();

    this.zona.runOutsideAngular(() => {
      this.observarCuerpo();
      document.addEventListener('click', this.alClic, { capture: true, passive: true });
    });

    this.subs.add(this.dialogo.afterOpened.subscribe(() => this.sonido.tocar('abrir')));
    this.subs.add(
      this.router.events
        .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
        .subscribe((e) => this.alNavegar(e)),
    );
  }

  ngOnDestroy(): void {
    this.subs.unsubscribe();
    this.observadorCuerpo?.disconnect();
    this.observadorOverlay?.disconnect();
    if (this.iniciado) document.removeEventListener('click', this.alClic, { capture: true });
    this.iniciado = false;
  }

  private alNavegar(e: NavigationEnd): void {
    const ruta = e.urlAfterRedirects.split(/[?#]/)[0];
    if (this.rutaPrevia !== null && ruta !== this.rutaPrevia && ruta.startsWith('/dashboard')) {
      this.sonido.tocar('navegar');
    }
    this.rutaPrevia = ruta;
  }

  private readonly alClic = (e: Event): void => {
    const control = (e.target as Element | null)?.closest?.(CONTROL_PRIMARIO);
    if (control && !control.matches(':disabled, [aria-disabled="true"]')) this.sonido.tocar('tap');
  };

  /**
   * Solo los hijos directos de `<body>`: observar todo el árbol dispararía con cada cambio de la
   * app. SweetAlert2 crea un `.swal2-container` nuevo en cada `fire` y lo pinta en el mismo turno,
   * así que al llegar la mutación el ícono ya está puesto.
   */
  private observarCuerpo(): void {
    this.observadorCuerpo = new MutationObserver((mutaciones) => {
      for (const m of mutaciones) {
        m.addedNodes.forEach((n) => {
          if (!(n instanceof HTMLElement)) return;
          if (n.classList.contains('swal2-container')) this.alAbrirSwal(n);
          else if (n.classList.contains('cdk-overlay-container')) this.observarOverlay(n);
        });
      }
    });
    this.observadorCuerpo.observe(document.body, { childList: true });
    const yaCreado = document.querySelector<HTMLElement>('.cdk-overlay-container');
    if (yaCreado) this.observarOverlay(yaCreado);
  }

  private alAbrirSwal(contenedor: HTMLElement): void {
    const icono = contenedor.querySelector('.swal2-popup .swal2-icon');
    if (!icono) return;
    for (const [clase, evento] of ICONO_SWAL) {
      if (icono.classList.contains(clase)) {
        this.sonido.tocar(evento);
        return;
      }
    }
  }

  private observarOverlay(overlay: HTMLElement): void {
    this.observadorOverlay?.disconnect();
    this.observadorOverlay = new MutationObserver((mutaciones) => {
      const hay = mutaciones.some((m) =>
        Array.from(m.addedNodes).some((n) =>
          n instanceof HTMLElement
          && (n.tagName === 'MAT-SNACK-BAR-CONTAINER' || !!n.querySelector('mat-snack-bar-container'))));
      if (hay) this.sonido.tocar('confirmar');
    });
    this.observadorOverlay.observe(overlay, { childList: true, subtree: true });
    // El contenedor nace con su primer overlay: si ese fue un snackbar, ya está adentro.
    if (overlay.querySelector('mat-snack-bar-container')) this.sonido.tocar('confirmar');
  }
}
