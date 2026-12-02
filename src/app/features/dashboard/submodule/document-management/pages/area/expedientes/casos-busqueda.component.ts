import { ChangeDetectionStrategy, Component, OnInit, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { TablaAccionesDirective } from '@/app/shared/components/tabla-estandar/tabla-plantillas.directive';
import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import { ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import { Caso, EstadoCaso, ExpedientesService } from './expedientes.service';
import { fechaCorta, mensajeError, paraCuandoCaso } from './expedientes.util';

/** Los pedidos que se atienden a la vez. Son del equipo: todos los ven y los retoman. */
@Component({
  selector: 'app-exp-casos',
  standalone: true,
  imports: [FormsModule, MatButtonModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, TablaEstandarComponent, TablaAccionesDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './expedientes.component.css',
  template: `
    <div class="ex__panel">
      <form class="ex__fila" (ngSubmit)="cargar()">
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Buscar</mat-label>
          <input matInput name="q" [ngModel]="q()" (ngModelChange)="q.set($event)" /></mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Estado</mat-label>
          <mat-select name="estado" [ngModel]="estado()" (ngModelChange)="estado.set($event); cargar()">
            <mat-option value="ABIERTO">Abiertos</mat-option><mat-option value="CERRADO">Cerrados</mat-option><mat-option value="ARCHIVADO">Archivados</mat-option>
          </mat-select></mat-form-field>
        <mat-checkbox name="mios" [ngModel]="mios()" (ngModelChange)="mios.set($event); cargar()">Solo los míos</mat-checkbox>
        <button mat-flat-button type="submit"><mat-icon>search</mat-icon>Consultar</button>
      </form>
      @if (error(); as e) { <p class="ex__error" role="alert">{{ e }}</p> }
      <app-tabla-estandar id="area-expedientes-casos" titulo="Casos de búsqueda" modulo="Gestión Documental" [seleccionable]="false"
        [datos]="filas()" [columnas]="columnas" [filaId]="idFila" [cargando]="cargando()" vacio="No hay casos con estos filtros. Guarda una búsqueda como caso para retomarla después."
        textoDetalle="Abrir" (filaClick)="abrirCaso($event)">
        <ng-template tablaAcciones let-c>
          @if (c.puedeEditar && c.estado !== 'ARCHIVADO') {
            <button mat-icon-button type="button" (click)="archivar(c)" aria-label="Archivar el caso"><mat-icon>archive</mat-icon></button>
          }
        </ng-template>
      </app-tabla-estandar>
    </div>`,
})
export class CasosBusquedaComponent implements OnInit {
  private readonly api = inject(ExpedientesService);
  readonly abrir = output<Caso>();

  readonly q = signal('');
  readonly estado = signal<EstadoCaso>('ABIERTO');
  readonly mios = signal(false);
  readonly filas = signal<Caso[]>([]);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly idFila = (c: Caso) => c.id;

  readonly columnas: ColumnaTabla<Caso>[] = [
    { id: 'nombre', header: 'Caso', valor: c => c.nombre, tarjeta: 'titulo', minAncho: '180px' },
    { id: 'solicitante', header: 'Lo pide', valor: c => c.solicitante, formato: c => c.solicitante ?? '—', tarjeta: 'subtitulo' },
    { id: 'personas', header: 'Personas', valor: c => c.personas, align: 'right' },
    { id: 'para', header: 'Para cuándo', valor: c => c.paraCuando, tarjeta: 'badge',
      badge: c => {
        const p = paraCuandoCaso(c.paraCuando);
        return p ? { texto: p.texto, tono: p.tarde && c.estado === 'ABIERTO' ? 'danger' : 'info' } : { texto: 'Sin fecha', tono: 'neutro' };
      } },
    { id: 'creador', header: 'De', valor: c => c.creadoPorNombre, formato: c => c.creadoPorNombre ?? '—', prioridad: 3 },
    { id: 'usado', header: 'Último uso', valor: c => c.usadoEn ? new Date(c.usadoEn) : null, formato: c => fechaCorta(c.usadoEn), prioridad: 3 },
  ];

  ngOnInit(): void { this.cargar(); }

  cargar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.casos(this.q(), this.estado(), this.mios()).subscribe({
      next: r => { this.filas.set(r.filas); this.cargando.set(false); },
      error: e => { this.error.set(mensajeError(e, 'No se pudieron cargar los casos.')); this.cargando.set(false); },
    });
  }

  abrirCaso(c: Caso): void {
    if (c.estado === 'ARCHIVADO') { this.abrir.emit(c); return; }
    this.api.caso(c.id).subscribe({ next: d => this.abrir.emit(d), error: e => this.error.set(mensajeError(e, 'No se pudo abrir el caso.')) });
  }

  archivar(c: Caso): void {
    if (!confirm(`¿Archivar el caso «${c.nombre}»? Se conserva y puedes verlo en Archivados.`)) return;
    this.api.archivarCaso(c.id).subscribe({ next: () => this.cargar(), error: e => this.error.set(mensajeError(e, 'No se pudo archivar el caso.')) });
  }
}
