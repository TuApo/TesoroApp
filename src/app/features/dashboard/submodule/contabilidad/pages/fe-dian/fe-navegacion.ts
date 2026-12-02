import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';

import { RUTAS_DIAN } from './fe-dian-comun';

/** Pestañas de la operación DIAN, comunes a sus pantallas. */
@Component({
  selector: 'app-fe-navegacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule],
  template: `
    <nav class="fe-nav" aria-label="Operación DIAN">
      <button type="button" class="fe-nav__item" (click)="ir('facturacion')"><mat-icon>receipt</mat-icon> Tablero</button>
      @for (r of rutas; track r.ruta) {
        <button type="button" class="fe-nav__item" [class.fe-nav__item--activo]="r.ruta === activa()" [attr.aria-current]="r.ruta === activa() ? 'page' : null"
                (click)="ir(r.ruta)"><mat-icon>{{ r.icono }}</mat-icon> {{ r.titulo }}</button>
      }
    </nav>`,
  styles: [`
    .fe-nav { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 12px; }
    .fe-nav__item { display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; border-radius: 8px; border: 1px solid var(--border);
      background: transparent; color: inherit; font: inherit; cursor: pointer; }
    .fe-nav__item mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .fe-nav__item--activo { background: var(--blue-soft); border-color: var(--link); color: var(--blue-soft-fg, var(--link)); font-weight: 600; }
    .fe-nav__item:focus-visible { outline: 2px solid var(--link); outline-offset: 2px; }
  `],
})
export class FeNavegacion {
  private router = inject(Router);
  readonly activa = input<string>('');
  readonly rutas = RUTAS_DIAN;

  ir(ruta: string): void {
    this.router.navigate(['/dashboard/contabilidad', ...ruta.split('/')]);
  }
}
