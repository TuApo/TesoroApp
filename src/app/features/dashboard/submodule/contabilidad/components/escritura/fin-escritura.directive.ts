import { Directive, ElementRef, OnDestroy, effect, inject } from '@angular/core';
import { MatTooltip } from '@angular/material/tooltip';

import { FincoreSesionRol, MOTIVO_SOLO_LECTURA } from '../../core/sesion-rol.service';

/**
 * Marca un botón que escribe. Con un rol de solo lectura lo deja inerte y dice por qué, en vez de ofrecer algo que el
 * servidor va a rechazar con 403.
 *
 * Usa `aria-disabled` y no `disabled` a propósito: un botón nativo deshabilitado no recibe el puntero, así que no
 * mostraría la explicación ni se podría alcanzar con el teclado. El clic se corta en la fase de captura, antes del
 * `(click)` de la plantilla.
 */
@Directive({
  selector: '[finEscritura]',
  host: {
    '[attr.aria-disabled]': 'rol.soloLectura() ? "true" : null',
    '[attr.title]': 'rol.soloLectura() ? motivo : null',
    '[style.opacity]': 'rol.soloLectura() ? 0.5 : null',
    '[style.cursor]': 'rol.soloLectura() ? "not-allowed" : null',
  },
})
export class FinEscrituraDirective implements OnDestroy {
  protected readonly rol = inject(FincoreSesionRol);
  protected readonly motivo = MOTIVO_SOLO_LECTURA;
  private readonly boton: HTMLElement = inject(ElementRef).nativeElement;
  private readonly tooltip = inject(MatTooltip, { optional: true, self: true });
  private mensajeOriginal: string | null = null;

  private readonly cortar = (e: Event): void => {
    if (this.rol.soloLectura()) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  };

  constructor() {
    this.boton.addEventListener('click', this.cortar, { capture: true });
    // Si el botón ya explica otra cosa con matTooltip, la razón del bloqueo la reemplaza mientras dure.
    effect(() => {
      if (!this.tooltip) return;
      if (this.rol.soloLectura()) {
        this.mensajeOriginal ??= this.tooltip.message;
        this.tooltip.message = MOTIVO_SOLO_LECTURA;
      } else if (this.mensajeOriginal !== null) {
        this.tooltip.message = this.mensajeOriginal;
        this.mensajeOriginal = null;
      }
    });
  }

  ngOnDestroy(): void {
    this.boton.removeEventListener('click', this.cortar, { capture: true });
  }
}
