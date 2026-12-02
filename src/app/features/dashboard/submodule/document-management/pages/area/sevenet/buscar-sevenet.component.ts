import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import { ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import { ConteoDependencia, DocumentoSevenet, FiltrosBusqueda } from './sevenet.modelos';
import { SevenetService, mensajeError } from './sevenet.service';
import { CHIP_ORIGEN, FASES, PaginadorCursor, numero, textoFase } from './sevenet.util';

const LIMITE = 50;

/** Buscador de documentos de Sevenet: cédula, tipo, dependencia, fase y fechas, paginado en el servidor. */
@Component({
  selector: 'app-buscar-sevenet',
  standalone: true,
  imports: [FormsModule, MatAutocompleteModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, TablaEstandarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="bs__filtros" (ngSubmit)="consultar()">
      <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Cédula</mat-label>
        <input matInput name="cedula" inputmode="numeric" [(ngModel)]="f.cedula" /></mat-form-field>
      <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Nombre o texto</mat-label>
        <input matInput name="q" [(ngModel)]="f.q" /></mat-form-field>
      <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Tipo documental</mat-label>
        <input matInput name="tipo" [(ngModel)]="f.tipo" (ngModelChange)="filtroTipo.set($event ?? '')" [matAutocomplete]="tiposAuto" />
        <mat-autocomplete #tiposAuto="matAutocomplete">
          @for (t of tiposFiltrados(); track t) { <mat-option [value]="t">{{ t }}</mat-option> }
        </mat-autocomplete></mat-form-field>
      <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Dependencia</mat-label>
        <mat-select name="dependencia" [(ngModel)]="f.dependencia">
          <mat-option [value]="null">Todas</mat-option>
          @for (d of dependencias(); track d.id_dependencia) {
            <mat-option [value]="d.id_dependencia">{{ d.codigo }} · {{ d.nombre }}</mat-option>
          }
        </mat-select></mat-form-field>
      <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Fase</mat-label>
        <mat-select name="fase" [(ngModel)]="f.fase">
          <mat-option [value]="null">Todas</mat-option>
          @for (x of fases; track x.valor) { <mat-option [value]="x.valor">{{ x.texto }}</mat-option> }
        </mat-select></mat-form-field>
      <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Desde</mat-label>
        <input matInput type="date" name="desde" [(ngModel)]="f.desde" /></mat-form-field>
      <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Hasta</mat-label>
        <input matInput type="date" name="hasta" [(ngModel)]="f.hasta" /></mat-form-field>
      <button mat-flat-button type="submit" [disabled]="cargando()"><mat-icon>search</mat-icon>Buscar</button>
    </form>

    @if (error(); as e) { <p class="bs__error" role="alert">{{ e }}</p> }
    @if (buscado()) {
      <p class="bs__ayuda">
        {{ numero(filas().length) }} documentos en esta página@if (haySiguiente()) {, hay más}.
        Toca un documento para ver sus metadatos y el PDF en vivo.
      </p>
      <app-tabla-estandar id="area-sevenet-buscar" titulo="Documentos en Sevenet" modulo="Gestión Documental"
        [datos]="filas()" [columnas]="columnas" [filaId]="idFila" [cargando]="cargando()" [seleccionable]="false"
        [totalServidor]="totalTabla()" [paginaServidor]="pagina()" [filasPorPagina]="limite" [opcionesPorPagina]="porPagina"
        [busqueda]="false" textoDetalle="Ver" (paginaCambio)="irA($event.pagina)" (filaClick)="elegir.emit($event)"
        vacio="Sevenet no tiene documentos con estos filtros." />
    } @else {
      <p class="bs__ayuda">Escribe una cédula, un nombre (3 letras o más) o elige filtros y pulsa «Buscar». La búsqueda corre sobre todo el archivo de Sevenet.</p>
    }`,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
    .bs__filtros { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
    .bs__filtros mat-form-field { flex: 1 1 160px; min-width: 0; }
    .bs__ayuda { margin: 0; color: var(--muted); font-size: 13px; }
    .bs__error { margin: 0; color: var(--danger-fg); }
  `],
})
export class BuscarSevenetComponent implements OnInit {
  private readonly api = inject(SevenetService);
  readonly elegir = output<DocumentoSevenet>();
  /** Cédula que llega por la URL (`?tab=buscar&cedula=`): se busca al abrir. */
  readonly cedulaInicial = input<string | null>(null);

  readonly limite = LIMITE;
  readonly porPagina = [LIMITE];
  readonly fases = FASES;
  readonly numero = numero;
  f: FiltrosBusqueda = { dependencia: null, fase: null };
  private consultados: FiltrosBusqueda = {};
  private readonly paginador = new PaginadorCursor();

  readonly dependencias = signal<ConteoDependencia[]>([]);
  readonly tipos = signal<string[]>([]);
  readonly filtroTipo = signal('');
  readonly tiposFiltrados = computed(() => {
    const t = this.filtroTipo().trim().toLowerCase();
    return (t ? this.tipos().filter(x => x.toLowerCase().includes(t)) : this.tipos()).slice(0, 50);
  });

  readonly filas = signal<DocumentoSevenet[]>([]);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly buscado = signal(false);
  readonly pagina = signal(0);
  readonly totalTabla = signal(0);
  readonly haySiguiente = signal(false);
  readonly idFila = (d: DocumentoSevenet) => d.id;

  readonly columnas: ColumnaTabla<DocumentoSevenet>[] = [
    { id: 'nombre', header: 'Documento', valor: d => d.nombre, tarjeta: 'titulo', minAncho: '240px' },
    { id: 'origen', header: 'Origen', valor: d => (d.procedencia === 'TUAPO' ? 'TuApo' : 'Sevenet'),
      badge: d => (d.procedencia === 'TUAPO' ? CHIP_ORIGEN.TUAPO : CHIP_ORIGEN.SEVENET), tarjeta: 'badge' },
    { id: 'cedula', header: 'Cédula', valor: d => d.cedula ?? '', tarjeta: 'subtitulo' },
    { id: 'persona', header: 'Persona', valor: d => d.persona_nombre ?? '', prioridad: 2, minAncho: '180px' },
    { id: 'tipo', header: 'Tipo en Sevenet', valor: d => d.tipo_sevenet ?? '' },
    { id: 'tuapo', header: 'Tipo en TuApo', valor: d => d.tipo_tuapo_nombre ?? d.tipo_tuapo ?? '', prioridad: 2 },
    { id: 'dependencia', header: 'Dependencia', valor: d => d.dependencia ?? '', prioridad: 2 },
    { id: 'fase', header: 'Fase', valor: d => textoFase(d.fase), prioridad: 2 },
    { id: 'fecha', header: 'Fecha', valor: d => d.fecha_documento ?? d.fgraba ?? '', prioridad: 3 },
    { id: 'folios', header: 'Folios', valor: d => d.folios ?? null, align: 'right', prioridad: 3 },
  ];

  ngOnInit(): void {
    this.api.catalogo().subscribe({
      next: r => {
        this.dependencias.set([...r.por_dependencia].sort((a, b) => b.n - a.n));
        this.tipos.set([...new Set(r.por_tipo.map(t => t.tipo_sevenet).filter(Boolean))].sort());
      },
      error: () => { /* los filtros quedan como texto libre */ },
    });
    const c = this.cedulaInicial();
    if (c) this.buscarCedula(c);
  }

  /** Busca desde la cédula que llega por la URL o desde otra pantalla. */
  buscarCedula(cedula: string): void { this.f = { ...this.f, cedula }; this.consultar(); }

  consultar(): void {
    const f = { ...this.f, q: this.f.q?.trim(), cedula: this.f.cedula?.trim(), tipo: this.f.tipo?.trim() };
    if (f.q && f.q.length < 3 && !/^\d+$/.test(f.q)) { this.error.set('Escribe al menos 3 letras para buscar por nombre.'); return; }
    if (!f.q && !f.cedula && !f.tipo && f.dependencia == null && !f.desde && !f.hasta) {
      this.error.set('Elige al menos un filtro: cédula, nombre, tipo, dependencia o fechas.');
      return;
    }
    this.consultados = f;
    this.paginador.reiniciar();
    this.buscado.set(true);
    this.irA(0);
  }

  irA(pagina: number): void {
    const { pagina: p, cursor } = this.paginador.pedir(pagina);
    this.cargando.set(true);
    this.error.set(null);
    this.api.buscar(this.consultados, cursor, LIMITE).subscribe({
      next: r => {
        this.paginador.registrar(p, r.items.length, r.siguiente);
        this.filas.set(r.items);
        this.pagina.set(p);
        this.totalTabla.set(this.paginador.totalAlcanzable(LIMITE));
        this.haySiguiente.set(this.paginador.haySiguiente);
        this.cargando.set(false);
      },
      error: e => {
        // 503 legible cuando la búsqueda pasa de 25 s: el mensaje del servidor dice qué acotar.
        this.error.set(mensajeError(e, 'No se pudo buscar en Sevenet.'));
        this.cargando.set(false);
      },
    });
  }
}
