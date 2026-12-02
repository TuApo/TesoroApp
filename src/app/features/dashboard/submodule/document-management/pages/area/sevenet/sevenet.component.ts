import { ChangeDetectionStrategy, Component, ElementRef, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatTabsModule } from '@angular/material/tabs';

import { PermissionsService } from '@/app/core/services/permissions.service';
import { ArbolSevenetComponent } from './arbol-sevenet.component';
import { BuscarSevenetComponent } from './buscar-sevenet.component';
import { DoclingSevenetComponent } from './docling-sevenet.component';
import { DocumentoSevenetComponent } from './documento-sevenet.component';
import { MapeoDependenciasComponent } from './mapeo-dependencias.component';
import { MapeoTiposComponent } from './mapeo-tipos.component';
import { OrigenChipComponent } from './origen-chip.component';
import { EstadoSevenet } from './sevenet.modelos';
import { SevenetService, mensajeError } from './sevenet.service';
import { numero } from './sevenet.util';

type Pestana = 'arbol' | 'buscar' | 'mapeo' | 'docling';

/**
 * Área Documental › Sevenet. Los documentos siguen en el SGDEA Sevenet: aquí se navega el árbol
 * normalizado en TuApo, se busca, se etiqueta y se ve el PDF leído en vivo desde Sevenet.
 */
@Component({
  selector: 'app-area-sevenet',
  standalone: true,
  imports: [MatButtonModule, MatButtonToggleModule, MatIconModule, MatTabsModule, ArbolSevenetComponent, BuscarSevenetComponent, DoclingSevenetComponent,
    DocumentoSevenetComponent, MapeoDependenciasComponent, MapeoTiposComponent, OrigenChipComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './sevenet.component.html',
  styleUrl: './sevenet.component.css',
})
export class SevenetComponent implements OnInit {
  private readonly api = inject(SevenetService);
  private readonly router = inject(Router);
  private readonly ruta = inject(ActivatedRoute);
  readonly esAdmin = inject(PermissionsService).isAdmin();

  private readonly panelBusqueda = viewChild<ElementRef<HTMLElement>>('panelBusqueda');

  readonly estado = signal<EstadoSevenet | null>(null);
  readonly errorEstado = signal<string | null>(null);
  readonly pestanas = computed<Pestana[]>(() => (this.esAdmin ? ['arbol', 'buscar', 'mapeo', 'docling'] : ['arbol', 'buscar', 'docling']));
  readonly indice = signal(0);
  readonly docArbol = signal<number | null>(null);
  readonly docBusqueda = signal<number | null>(null);
  readonly vistaMapeo = signal<'tipos' | 'dependencias'>('tipos');
  readonly numero = numero;
  cedulaInicial: string | null = null;

  ngOnInit(): void {
    this.cargarEstado();
    const q = this.ruta.snapshot.queryParamMap;
    const tab = q.get('tab') as Pestana | null;
    const i = tab ? this.pestanas().indexOf(tab) : -1;
    if (i >= 0) this.indice.set(i);
    const doc = Number(q.get('doc'));
    if (Number.isFinite(doc) && doc > 0) this.docArbol.set(doc);
    const cedula = q.get('cedula');
    if (cedula) {
      this.cedulaInicial = cedula;
      this.indice.set(this.pestanas().indexOf('buscar'));
    }
  }

  cargarEstado(): void {
    this.errorEstado.set(null);
    this.api.estado().subscribe({
      next: s => this.estado.set(s),
      error: e => this.errorEstado.set(e?.status === 502 || e?.status === 503 || e?.status === 504
        ? mensajeError(e, 'El servicio de Sevenet no responde en este momento.')
        : mensajeError(e, 'No se pudo leer el estado de Sevenet.')),
    });
  }

  cambiarPestana(i: number): void {
    this.indice.set(i);
    void this.router.navigate([], { queryParams: { tab: this.pestanas()[i] }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  elegirBusqueda(id: number): void {
    this.docBusqueda.set(id);
    // En pantallas angostas el panel queda debajo de la tabla: se lleva a la vista.
    queueMicrotask(() => this.panelBusqueda()?.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  respaldo(r: string | null | undefined): string {
    if (!r || !/^\d{8}$/.test(r)) return r ?? '—';
    return `${r.slice(0, 2)}/${r.slice(2, 4)}/${r.slice(4)}`;
  }

  fecha(iso: string | null | undefined): string {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
  }
}
