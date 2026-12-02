import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { saveAs } from 'file-saver';

import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import { ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import { Etiqueta, ExpedientesService, FilaBitacora, FiltrosBitacora, ResumenBitacora } from './expedientes.service';
import { fechaHora, mensajeError } from './expedientes.util';

const LIMITE = 100;

/** Quién consultó, vio o descargó a quién. Revisarla también queda anotado. */
@Component({
  selector: 'app-exp-bitacora',
  standalone: true,
  imports: [DecimalPipe, FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, TablaEstandarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './expedientes.component.css',
  template: `
    <div class="ex__panel">
      <p>Búsquedas masivas, documentos abiertos y paquetes de Expedientes. Solo la ve quien gestiona el área y revisarla también queda anotado.</p>
      <form class="ex__fila" (ngSubmit)="buscar()">
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Persona (cédula)</mat-label>
          <input matInput inputmode="numeric" maxlength="20" name="persona" [(ngModel)]="filtros.persona" /></mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Quién</mat-label>
          <mat-select name="actor" [(ngModel)]="filtros.actor">
            <mat-option [value]="undefined">Todos</mat-option>
            @for (a of resumen()?.actores ?? []; track a.actorId) { <mat-option [value]="a.actorId">{{ a.usuario || a.actorId }}</mat-option> }
          </mat-select></mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Por dónde</mat-label>
          <mat-select name="via" [(ngModel)]="filtros.via">
            <mat-option [value]="undefined">Todo</mat-option>
            @for (v of vias(); track v.code) { <mat-option [value]="v.code">{{ v.nombre }}</mat-option> }
          </mat-select></mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Qué hizo</mat-label>
          <mat-select name="accion" [(ngModel)]="filtros.accion">
            <mat-option [value]="undefined">Todo</mat-option>
            @for (a of acciones(); track a.code) { <mat-option [value]="a.code">{{ a.nombre }}</mat-option> }
          </mat-select></mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Desde</mat-label>
          <input matInput type="date" name="desde" [(ngModel)]="filtros.desde" /></mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Hasta</mat-label>
          <input matInput type="date" name="hasta" [(ngModel)]="filtros.hasta" /></mat-form-field>
        <button mat-flat-button type="submit"><mat-icon>search</mat-icon>Consultar</button>
        <button mat-stroked-button type="button" (click)="exportar()"><mat-icon>table_view</mat-icon>CSV</button>
      </form>
      @if (error(); as e) { <p class="ex__error" role="alert">{{ e }}</p> }

      @if (resumen(); as r) {
        <div class="ex__columnas">
          <div class="ex__caja"><h2>Personas más consultadas</h2>
            <ul class="ex__lista">
              @for (p of r.personas.slice(0, 8); track p.cedula) {
                <li class="ex__item"><span class="ex__item-texto">{{ p.nombre || 'CC ' + p.cedula }}<small>{{ p.consultas | number }} consulta(s) · por {{ p.quienes }} usuario(s)</small></span></li>
              } @empty { <li class="ex__nota">Nada en el periodo</li> }
            </ul></div>
          <div class="ex__caja"><h2>Quiénes más consultan</h2>
            <ul class="ex__lista">
              @for (a of r.actores.slice(0, 8); track a.actorId) {
                <li class="ex__item"><span class="ex__item-texto">{{ a.usuario || a.actorId }}<small>{{ a.consultas | number }} consulta(s) · a {{ a.personas | number }} persona(s)</small></span></li>
              } @empty { <li class="ex__nota">Nada en el periodo</li> }
            </ul></div>
        </div>
      }

      <p class="ex__nota">{{ total() | number }}{{ totalEsMinimo() ? '+' : '' }} registro(s) en el periodo.</p>
      <app-tabla-estandar id="area-expedientes-bitacora" titulo="Bitácora de consultas" modulo="Gestión Documental" [seleccionable]="false"
        [datos]="filas()" [columnas]="columnas" [filaId]="idFila" [cargando]="cargando()" vacio="No hay consultas con estos filtros." />
      @if (hayMas()) { <button mat-stroked-button type="button" [disabled]="cargando()" (click)="verMas()">Ver más antiguos</button> }
    </div>`,
})
export class BitacoraConsultasComponent implements OnInit {
  private readonly api = inject(ExpedientesService);

  filtros: FiltrosBitacora = {};
  readonly filas = signal<FilaBitacora[]>([]);
  readonly resumen = signal<ResumenBitacora | null>(null);
  readonly vias = signal<Etiqueta[]>([]);
  readonly acciones = signal<Etiqueta[]>([]);
  readonly total = signal(0);
  readonly totalEsMinimo = signal(false);
  readonly hayMas = signal(false);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly idFila = (f: FilaBitacora) => f.id;

  readonly columnas: ColumnaTabla<FilaBitacora>[] = [
    { id: 'fecha', header: 'Cuándo', valor: f => new Date(f.creadoEn), formato: f => fechaHora(f.creadoEn), tarjeta: 'subtitulo' },
    { id: 'quien', header: 'Quién', valor: f => f.actorUsuario || f.actorId, tarjeta: 'titulo', minAncho: '160px' },
    { id: 'accion', header: 'Qué hizo', valor: f => f.accionNombre, badge: f => ({ texto: f.accionNombre, tono: f.accion === 'DESCARGA' || f.accion === 'EXPORTACION' ? 'warn' : 'info' }), tarjeta: 'badge' },
    { id: 'cedula', header: 'Cédula', valor: f => f.cedula, formato: f => f.cedula ?? '—' },
    { id: 'persona', header: 'Persona', valor: f => f.personaNombre, formato: f => f.personaNombre ?? '—', prioridad: 2 },
    { id: 'via', header: 'Por dónde', valor: f => f.viaNombre, prioridad: 3 },
    { id: 'ip', header: 'IP', valor: f => f.ip, formato: f => f.ip ?? '—', prioridad: 3 },
  ];

  ngOnInit(): void { this.buscar(); }

  buscar(): void {
    this.filas.set([]);
    this.cargar(0);
    this.api.resumenBitacora(this.filtros.desde, this.filtros.hasta).subscribe({ next: r => this.resumen.set(r), error: () => this.resumen.set(null) });
  }

  verMas(): void { this.cargar(this.filas().length); }

  exportar(): void {
    this.api.csvBitacora(this.filtros).subscribe({
      next: b => saveAs(b, 'bitacora-consultas.csv'),
      error: () => this.error.set('No se pudo descargar la bitácora.'),
    });
  }

  private cargar(offset: number): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.bitacora(this.filtros, LIMITE, offset).subscribe({
      next: p => {
        this.filas.update(f => [...f, ...p.filas]);
        this.vias.set(p.vias);
        this.acciones.set(p.acciones);
        this.total.set(p.total);
        this.totalEsMinimo.set(p.totalEsMinimo);
        this.hayMas.set(p.hayMas);
        this.cargando.set(false);
      },
      error: e => { this.error.set(mensajeError(e, 'No se pudo cargar la bitácora.')); this.cargando.set(false); },
    });
  }
}
