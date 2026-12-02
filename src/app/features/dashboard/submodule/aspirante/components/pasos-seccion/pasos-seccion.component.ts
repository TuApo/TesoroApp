import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

import { RUTA_ASPIRANTE } from '../../aspirante-acceso';
import { SlugSeccion } from '../../models/ficha.model';
import { SECCIONES_ASPIRANTE } from '../../secciones/secciones.registry';
import { AspiranteStore } from '../../services/aspirante-store.service';

interface Vecina {
  slug: string;
  menu: string;
}

/**
 * Botones «Anterior» / «Siguiente» al pie de una vista, en el orden del registro (antes de la
 * primera va General). Conservan ?candidato= (modo personal). No pinta nada hasta que hay ficha
 * cargada.
 *
 * 24-nov-2026 (autoguardado, sin barra de guardar): son la ÚNICA navegación del paso, como la `.nav`
 * del v2: los dos EN UNA FILA (Anterior a la izquierda, contorno; Siguiente a la derecha, verde),
 * también en el celular, donde el texto se acorta a «Anterior» / «Siguiente».
 *   (el acortado va por el ancho de la tarjeta, con @container, no por el de la pantalla).
 *   · «Anterior» siempre deja volver (es un enlace; el guard de la ruta guarda lo pendiente).
 *   · «Siguiente» pregunta antes a `antesDeSeguir` (la página: guarda y, en modo aspirante, exige que
 *     la sección esté completa); solo si dice que sí, navega.
 * El paso al que se llega se muestra desde su comienzo (`pedirLlegada`).
 *
 *   <app-aspirante-pasos-seccion slug="residencia" [antesDeSeguir]="fn" />
 */
@Component({
  selector: 'app-aspirante-pasos-seccion',
  standalone: true,
  imports: [RouterLink, MatButtonModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.respuesta()) {
      <nav class="ps" aria-label="Otras secciones de la ficha">
        @if (anterior(); as a) {
          <a mat-stroked-button class="ps__anterior" [routerLink]="[ruta, a.slug]" [queryParams]="store.queryParams()"
            (click)="alIr(a.slug)" [attr.aria-label]="'Anterior: ' + a.menu">
            <mat-icon aria-hidden="true">arrow_back</mat-icon>
            <span class="ps__largo">Anterior: {{ a.menu }}</span><span class="ps__corto" aria-hidden="true">Anterior</span>
          </a>
        } @else {
          <span class="ps__hueco"></span>
        }
        @if (siguiente(); as s) {
          <button mat-flat-button type="button" class="ps__siguiente" [disabled]="revisando()"
            (click)="alSiguiente(s.slug)" [attr.aria-label]="'Siguiente: ' + s.menu">
            <span class="ps__largo">Siguiente: {{ s.menu }}</span><span class="ps__corto" aria-hidden="true">Siguiente</span>
            <mat-icon iconPositionEnd aria-hidden="true">arrow_forward</mat-icon>
          </button>
        }
      </nav>
    }
  `,
  styles: [`
    /* Consulta de CONTENEDOR (no de pantalla): se acorta según el ancho que de verdad tiene la tarjeta. */
    :host { display: block; min-width: 0; container-type: inline-size; }
    .ps {
      display: flex; flex-wrap: nowrap; align-items: center; justify-content: space-between;
      gap: 10px; padding-top: 4px;
    }
    .ps > * { min-width: 0; max-width: 50%; }
    .ps__largo { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ps__corto { display: none; }
    .ps__siguiente { margin-left: auto; }
    :host ::ng-deep .ps .mdc-button__label { min-width: 0; overflow: hidden; }
    @container (max-width: 600px) {
      .ps > * { flex: 1 1 0; max-width: none; padding-left: 12px; padding-right: 12px; }
      .ps__hueco { display: none; }
      .ps__largo { display: none; }
      .ps__corto { display: inline; }
    }
  `],
})
export class PasosSeccionComponent {
  readonly store = inject(AspiranteStore);
  private readonly router = inject(Router);
  readonly ruta = RUTA_ASPIRANTE;

  readonly slug = input.required<SlugSeccion>();
  /**
   * Antes de ir al paso siguiente: true = se puede. Sin esto, «Siguiente» navega directo.
   * Ver PasoPage (guarda lo pendiente y, en modo aspirante, exige la sección completa).
   */
  readonly antesDeSeguir = input<(() => Promise<boolean>) | null>(null);

  /** Mientras se guarda/revisa para seguir: el botón no se puede pulsar dos veces. */
  readonly revisando = signal(false);

  private readonly indice = computed(() => SECCIONES_ASPIRANTE.findIndex((s) => s.slug === this.slug()));
  readonly anterior = computed<Vecina | null>(() => {
    const i = this.indice();
    if (i < 0) return null;
    const s = SECCIONES_ASPIRANTE[i - 1];
    return s ? { slug: s.slug, menu: s.menu } : { slug: 'general', menu: 'General' };
  });
  readonly siguiente = computed<Vecina | null>(() => {
    const i = this.indice();
    const s = i < 0 ? undefined : SECCIONES_ASPIRANTE[i + 1];
    return s ? { slug: s.slug, menu: s.menu } : null;
  });

  /** Click en Anterior (antes de que el routerLink navegue). */
  alIr(slug: string): void {
    if (this.store.modo() === 'propio') this.store.pedirLlegada(slug);
  }

  /** «Siguiente»: solo navega si la página lo permite (sección guardada y, en modo aspirante, completa). */
  async alSiguiente(slug: string): Promise<void> {
    if (this.revisando()) return;
    const antes = this.antesDeSeguir();
    if (antes) {
      this.revisando.set(true);
      try {
        if (!(await antes())) return;
      } finally {
        this.revisando.set(false);
      }
    }
    this.alIr(slug);
    await this.router.navigate([this.ruta, slug], { queryParams: this.store.queryParams() });
  }
}
