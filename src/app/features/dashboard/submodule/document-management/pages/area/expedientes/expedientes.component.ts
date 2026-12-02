import { ChangeDetectionStrategy, Component, OnInit, inject, signal, viewChild } from '@angular/core';
import { MatTabsModule } from '@angular/material/tabs';

import { BitacoraConsultasComponent } from './bitacora-consultas.component';
import { BusquedaMasivaComponent } from './busqueda-masiva.component';
import { CasosBusquedaComponent } from './casos-busqueda.component';
import { Caso, ExpedientesService, Permisos } from './expedientes.service';
import { OrganizacionesDescargaComponent } from './organizaciones-descarga.component';

/** Expedientes masivos: «los documentos de estas 80 personas», casos, organizaciones de descarga y bitácora. */
@Component({
  selector: 'app-area-expedientes',
  standalone: true,
  imports: [MatTabsModule, BusquedaMasivaComponent, CasosBusquedaComponent, OrganizacionesDescargaComponent, BitacoraConsultasComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './expedientes.component.css',
  template: `
    <section class="ex">
      <header>
        <h1>Expedientes</h1>
        <p>Busca los documentos de muchas personas a la vez, atiende cada pedido como un caso y descarga el paquete organizado.</p>
      </header>
      @if (error(); as e) { <p class="ex__error" role="alert">{{ e }}</p> }
      @if (permisos(); as p) {
        <mat-tab-group [preserveContent]="true" [selectedIndex]="pestana()" (selectedIndexChange)="cambiarPestana($event)">
          <mat-tab label="Búsqueda masiva"><app-exp-busqueda [permisos]="p" [caso]="casoAbierto()" (casoCerrado)="casoAbierto.set(null)" /></mat-tab>
          <mat-tab label="Casos"><app-exp-casos (abrir)="abrirCaso($event)" /></mat-tab>
          <mat-tab label="Organizaciones"><app-exp-organizaciones /></mat-tab>
          @if (p.bitacora) { <mat-tab label="Bitácora"><app-exp-bitacora /></mat-tab> }
        </mat-tab-group>
      }
    </section>`,
})
export class ExpedientesComponent implements OnInit {
  private readonly api = inject(ExpedientesService);
  readonly permisos = signal<Permisos | null>(null);
  readonly error = signal<string | null>(null);
  readonly pestana = signal(0);
  readonly casoAbierto = signal<Caso | null>(null);

  private readonly casos = viewChild(CasosBusquedaComponent);

  /** Un caso guardado desde la búsqueda debe verse al volver a Casos: las pestañas conservan su contenido. */
  cambiarPestana(i: number): void {
    this.pestana.set(i);
    if (i === 1) this.casos()?.cargar();
  }

  ngOnInit(): void {
    this.api.permisos().subscribe({
      next: p => this.permisos.set(p),
      error: e => this.error.set(e?.status === 403 ? 'Tu rol no tiene acceso a Expedientes.' : 'No se pudo abrir Expedientes. Intenta de nuevo.'),
    });
  }

  abrirCaso(caso: Caso): void {
    this.casoAbierto.set(caso);
    this.pestana.set(0);
  }
}
