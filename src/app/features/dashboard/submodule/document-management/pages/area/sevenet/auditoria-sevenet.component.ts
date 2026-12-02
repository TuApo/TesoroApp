import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { AvisoDialogComponent, AvisoDialogData } from '@/app/shared/components/confirm-dialog/confirm-dialog.component';
import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import { BadgeCelda, ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import { OrigenChipComponent } from './origen-chip.component';
import { PaqueteSevenetDialog } from './paquete-sevenet.dialog';
import {
  ConteoDependencia, EstadoPaquete, FiltrosPaquetes, OpcionesGenerar, PaqueteSevenet, ResultadoGenerar, ResumenSevenet,
} from './sevenet.modelos';
import { SevenetService, mensajeError } from './sevenet.service';
import { PermissionsService } from '@/app/core/services/permissions.service';
import { FASES, PaginadorCursor, numero, textoFase } from './sevenet.util';

const LIMITE = 50;

export const ESTADO_PAQUETE: Record<EstadoPaquete, BadgeCelda> = {
  PENDIENTE: { texto: 'Pendiente', tono: 'warn' },
  EN_REVISION: { texto: 'En revisión', tono: 'info' },
  REVISADO: { texto: 'Revisado', tono: 'ok' },
  OBSERVADO: { texto: 'Observado', tono: 'danger' },
};

interface FilaConteo { clave: string; nombre: string; detalle: string; n: number; pct: number; }

function columnasConteo(nombre: string, detalle?: string): ColumnaTabla<FilaConteo>[] {
  return [
    { id: 'nombre', header: nombre, valor: f => f.nombre, tarjeta: 'titulo' },
    ...(detalle ? [{ id: 'detalle', header: detalle, valor: (f: FilaConteo) => f.detalle, tarjeta: 'subtitulo' as const }] : []),
    { id: 'n', header: 'Documentos', valor: f => f.n, formato: f => numero(f.n), align: 'right' },
    { id: 'pct', header: '% del total', valor: f => f.pct, formato: f => `${f.pct.toLocaleString('es-CO', { maximumFractionDigits: 1 })} %`,
      align: 'right', prioridad: 2 },
  ];
}

/** Mismos parámetros que se simularon: solo así «Aplicar» crea lo que se vio en la simulación. */
export function mismaGeneracion(a: OpcionesGenerar | null, b: OpcionesGenerar): boolean {
  if (!a) return false;
  const n = (o: OpcionesGenerar) => JSON.stringify([o.tipo, o.dependencia ?? null, o.fase ?? null, o.anio ?? null, o.limite ?? null]);
  return n(a) === n(b);
}

/** Pestaña «Sevenet» de Auditoría: todo lo que tiene Sevenet (inventario) y su revisión por paquetes. */
@Component({
  selector: 'app-auditoria-sevenet',
  standalone: true,
  imports: [FormsModule, MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule,
    OrigenChipComponent, TablaEstandarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="aus">
      <p class="aus__ayuda"><app-origen-chip origen="SEVENET" /> Inventario del archivo de Sevenet y su revisión por paquetes. Los documentos no se
        mueven: la revisión queda en TuApo y el PDF se lee en vivo de Sevenet.</p>

      <mat-button-toggle-group class="aus__vista" [value]="vista()" (change)="cambiarVista($event.value)" aria-label="Qué ver" hideSingleSelectionIndicator>
        <mat-button-toggle value="inventario"><mat-icon>inventory_2</mat-icon>Inventario</mat-button-toggle>
        <mat-button-toggle value="paquetes"><mat-icon>fact_check</mat-icon>Auditoría por paquetes</mat-button-toggle>
      </mat-button-toggle-group>

      @if (vista() === 'inventario') {
        <form class="aus__filtros" (ngSubmit)="cargarResumen()">
          <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Dependencia</mat-label>
            <mat-select name="iDep" [(ngModel)]="fi.dependencia">
              <mat-option [value]="null">Todas</mat-option>
              @for (d of dependencias(); track d.id_dependencia) { <mat-option [value]="d.id_dependencia">{{ d.codigo }} · {{ d.nombre }}</mat-option> }
            </mat-select></mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Fase</mat-label>
            <mat-select name="iFase" [(ngModel)]="fi.fase">
              <mat-option [value]="null">Todas</mat-option>
              @for (x of fases; track x.valor) { <mat-option [value]="x.valor">{{ x.texto }}</mat-option> }
            </mat-select></mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Año</mat-label>
            <input matInput type="number" name="iAnio" min="2000" max="2100" [(ngModel)]="fi.anio" /></mat-form-field>
          <button mat-flat-button type="submit" [disabled]="cargandoResumen()"><mat-icon>search</mat-icon>Consultar</button>
        </form>
        @if (errorResumen(); as e) { <p class="aus__error" role="alert">{{ e }}</p> }
        @if (cargandoResumen() && !resumen()) { <p class="aus__ayuda">Contando el archivo de Sevenet…</p> }
        @if (resumen(); as r) {
          <dl class="aus__kpis">
            <div><dt>Documentos en Sevenet</dt><dd>{{ numero(r.total_documentos) }}</dd></div>
            @for (f of r.por_fase; track f.fase) { <div><dt>{{ fase(f.fase) }}</dt><dd>{{ numero(f.n) }}</dd></div> }
            <div><dt>Dependencias con documentos</dt><dd>{{ numero(r.por_dependencia.length) }}</dd></div>
            <div><dt>Tipos documentales</dt><dd>{{ numero(r.por_tipo.length) }}</dd></div>
          </dl>
          <div class="aus__tablas">
            <app-tabla-estandar id="area-auditoria-sevenet-dep" titulo="Sevenet por dependencia" modulo="Gestión Documental"
              [datos]="porDependencia()" [columnas]="colDependencia" [seleccionable]="false" [filasPorPagina]="25" />
            <app-tabla-estandar id="area-auditoria-sevenet-tipo" titulo="Sevenet por tipo documental" modulo="Gestión Documental"
              [datos]="porTipo()" [columnas]="colTipo" [seleccionable]="false" [filasPorPagina]="25" />
            <app-tabla-estandar id="area-auditoria-sevenet-anio" titulo="Sevenet por año" modulo="Gestión Documental"
              [datos]="porAnio()" [columnas]="colAnio" [seleccionable]="false" [filasPorPagina]="25" />
          </div>
        }
      } @else {
        <div class="aus__barra">
          <button mat-flat-button type="button" (click)="generando.set(!generando())"><mat-icon>playlist_add</mat-icon>Generar paquetes</button>
        </div>

        @if (generando()) {
          <form class="aus__generar" (ngSubmit)="simular()" aria-label="Generar paquetes de auditoría">
            <p class="aus__ayuda">Primero se simula: se ve cuántos paquetes y documentos saldrían. Después se aplica, con confirmación.
              Un paquete por persona revisa su carpeta completa; un lote agrupa una dependencia, fase y mes.</p>
            <div class="aus__filtros">
              <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Paquete por</mat-label>
                <mat-select name="gTipo" [(ngModel)]="g.tipo" (ngModelChange)="simulacion.set(null)">
                  <mat-option value="PERSONA">Persona (cédula)</mat-option>
                  <mat-option value="LOTE">Lote (dependencia · fase · mes)</mat-option>
                </mat-select></mat-form-field>
              <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Dependencia</mat-label>
                <mat-select name="gDep" [(ngModel)]="g.dependencia" (ngModelChange)="simulacion.set(null)">
                  <mat-option [value]="null">Todas</mat-option>
                  @for (d of dependencias(); track d.id_dependencia) { <mat-option [value]="d.id_dependencia">{{ d.codigo }} · {{ d.nombre }}</mat-option> }
                </mat-select></mat-form-field>
              <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Fase</mat-label>
                <mat-select name="gFase" [(ngModel)]="g.fase" (ngModelChange)="simulacion.set(null)">
                  <mat-option [value]="null">Todas</mat-option>
                  @for (x of fases; track x.valor) { <mat-option [value]="x.valor">{{ x.texto }}</mat-option> }
                </mat-select></mat-form-field>
              <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Año</mat-label>
                <input matInput type="number" name="gAnio" min="2000" max="2100" [(ngModel)]="g.anio" (ngModelChange)="simulacion.set(null)" /></mat-form-field>
              <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Máximo de paquetes</mat-label>
                <input matInput type="number" name="gLimite" min="1" max="5000" [(ngModel)]="g.limite" (ngModelChange)="simulacion.set(null)" /></mat-form-field>
            </div>
            <div class="aus__barra">
              <button mat-stroked-button type="submit" [disabled]="ocupado()"><mat-icon>science</mat-icon>{{ ocupado() && !simulacion() ? 'Simulando…' : 'Simular' }}</button>
              <button mat-flat-button type="button" [disabled]="ocupado() || !puedeAplicar() || !esAdmin" (click)="aplicar()"><mat-icon>done_all</mat-icon>Aplicar</button>
              @if (!esAdmin) { <span class="aus__ayuda">Aplicar lo hace un ADMIN: comparte la simulación con quien lo administre.</span> }
            </div>
            @if (errorGenerar(); as e) { <p class="aus__error" role="alert">{{ e }}</p> }
            @if (simulacion(); as s) {
              <p class="aus__resultado" role="status">
                @if (s.modo === 'simular') { Simulación: } @else { Aplicado: }
                <strong>{{ numero(s.paquetes_nuevos) }}</strong> paquetes nuevos con <strong>{{ numero(s.documentos) }}</strong> documentos
                @if (s.ya_existentes) { · {{ numero(s.ya_existentes) }} ya existían y no se tocan }.
                @if (s.ejemplos.length) { <span class="aus__ejemplos">Ejemplos: {{ s.ejemplos.slice(0, 5).join(', ') }}</span> }
              </p>
            }
          </form>
        }

        <form class="aus__filtros" (ngSubmit)="consultarPaquetes()">
          <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Cédula o clave</mat-label>
            <input matInput name="pQ" [(ngModel)]="fp.q" /></mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Estado</mat-label>
            <mat-select name="pEstado" [(ngModel)]="fp.estado">
              <mat-option [value]="null">Todos</mat-option>
              @for (e of estados; track e[0]) { <mat-option [value]="e[0]">{{ e[1].texto }}</mat-option> }
            </mat-select></mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Tipo</mat-label>
            <mat-select name="pTipo" [(ngModel)]="fp.tipo">
              <mat-option [value]="null">Todos</mat-option>
              <mat-option value="PERSONA">Persona</mat-option>
              <mat-option value="LOTE">Lote</mat-option>
            </mat-select></mat-form-field>
          <button mat-flat-button type="submit" [disabled]="cargandoPaquetes()"><mat-icon>search</mat-icon>Consultar</button>
        </form>
        @if (errorPaquetes(); as e) { <p class="aus__error" role="alert">{{ e }}</p> }
        <app-tabla-estandar id="area-auditoria-sevenet-paquetes" titulo="Paquetes de auditoría Sevenet" modulo="Gestión Documental"
          [datos]="paquetes()" [columnas]="colPaquetes" [filaId]="idPaquete" [cargando]="cargandoPaquetes()" [seleccionable]="false"
          [totalServidor]="totalPaquetes()" [paginaServidor]="paginaPaquetes()" [filasPorPagina]="limite" [opcionesPorPagina]="porPagina"
          [busqueda]="false" textoDetalle="Revisar" (paginaCambio)="irPaquetes($event.pagina)" (filaClick)="abrir($event)"
          vacio="No hay paquetes con estos filtros. Usa «Generar paquetes»." />
      }
    </div>`,
  styles: [`
    :host { display: block; min-width: 0; }
    .aus { display: flex; flex-direction: column; gap: 12px; min-width: 0; color: var(--text); }
    .aus__ayuda { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.5; }
    .aus__ayuda app-origen-chip { margin-right: 4px; }
    .aus__vista { align-self: flex-start; max-width: 100%; overflow-x: auto; }
    .aus__vista mat-icon { width: 18px; height: 18px; font-size: 18px; margin-right: 6px; vertical-align: -4px; }
    .aus__filtros { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
    .aus__filtros mat-form-field { flex: 1 1 170px; min-width: 0; }
    .aus__barra { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .aus__kpis { display: flex; flex-wrap: wrap; gap: 10px 28px; margin: 0; }
    .aus__kpis dt { font-size: 12px; color: var(--muted); }
    .aus__kpis dd { margin: 0; font-size: 20px; font-weight: 800; font-variant-numeric: tabular-nums; }
    .aus__tablas { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(420px, 100%), 1fr)); gap: 16px; }
    .aus__generar { display: flex; flex-direction: column; gap: 10px; padding: 14px; border: 1px solid var(--border); border-radius: var(--r-md, 14px);
      background: var(--surface-2); }
    .aus__resultado { margin: 0; padding: 10px 12px; border-radius: 10px; background: var(--info-bg); color: var(--info-fg); font-size: 13.5px; }
    .aus__ejemplos { display: block; margin-top: 4px; font-size: 12px; overflow-wrap: anywhere; }
    .aus__error { margin: 0; color: var(--danger-fg); }
  `],
})
export class AuditoriaSevenetComponent implements OnInit {
  private readonly api = inject(SevenetService);
  private readonly dialog = inject(MatDialog);
  /** Aplicar la generación es solo de ADMIN (ms-sevenet lo exige); simular lo puede cualquiera con lectura. */
  readonly esAdmin = inject(PermissionsService).isAdmin();

  readonly vista = signal<'inventario' | 'paquetes'>('inventario');
  readonly fases = FASES;
  readonly numero = numero;
  readonly fase = textoFase;
  readonly limite = LIMITE;
  readonly porPagina = [LIMITE];
  readonly estados = Object.entries(ESTADO_PAQUETE) as [EstadoPaquete, BadgeCelda][];
  readonly dependencias = signal<ConteoDependencia[]>([]);

  // Inventario
  fi: { dependencia: number | null; fase: string | null; anio: number | null } = { dependencia: null, fase: null, anio: null };
  readonly resumen = signal<ResumenSevenet | null>(null);
  readonly cargandoResumen = signal(false);
  readonly errorResumen = signal<string | null>(null);
  readonly porDependencia = computed(() => this.conteos(this.resumen()?.por_dependencia ?? [],
    d => ({ clave: String(d.id_dependencia), nombre: d.codigo ?? String(d.id_dependencia), detalle: d.nombre ?? '', n: d.n })));
  readonly porTipo = computed(() => this.conteos(this.resumen()?.por_tipo ?? [],
    t => ({ clave: t.tipo_sevenet, nombre: t.tipo_sevenet, detalle: t.tipo_tuapo ?? 'Sin equivalente', n: t.n })));
  readonly porAnio = computed(() => this.conteos([...(this.resumen()?.por_anio ?? [])].sort((a, b) => (b.anio ?? 0) - (a.anio ?? 0)),
    a => ({ clave: String(a.anio ?? 'sin año'), nombre: a.anio == null ? 'Sin año' : String(a.anio), detalle: '', n: a.n }), false));

  readonly colDependencia = columnasConteo('Dependencia', 'Nombre');
  readonly colTipo = columnasConteo('Tipo en Sevenet', 'Tipo en TuApo');
  readonly colAnio = columnasConteo('Año');

  // Paquetes
  fp: FiltrosPaquetes = { estado: null, tipo: null };
  private consultados: FiltrosPaquetes = {};
  private readonly paginador = new PaginadorCursor();
  readonly paquetes = signal<PaqueteSevenet[]>([]);
  readonly cargandoPaquetes = signal(false);
  readonly errorPaquetes = signal<string | null>(null);
  readonly paginaPaquetes = signal(0);
  readonly totalPaquetes = signal(0);
  private paquetesPedidos = false;
  readonly idPaquete = (p: PaqueteSevenet) => p.id;
  readonly colPaquetes: ColumnaTabla<PaqueteSevenet>[] = [
    { id: 'clave', header: 'Paquete', valor: p => (p.tipo === 'PERSONA' ? (p.nombre ? `${p.nombre} · ${p.cedula}` : p.cedula ?? p.clave) : p.clave),
      tarjeta: 'titulo', minAncho: '220px' },
    { id: 'estado', header: 'Estado', valor: p => ESTADO_PAQUETE[p.estado]?.texto ?? p.estado, badge: p => ESTADO_PAQUETE[p.estado], tarjeta: 'badge' },
    { id: 'tipo', header: 'Tipo', valor: p => (p.tipo === 'PERSONA' ? 'Persona' : 'Lote'), tarjeta: 'subtitulo' },
    { id: 'avance', header: 'Revisados', valor: p => p.n_revisados, formato: p => `${numero(p.n_revisados)} de ${numero(p.n_documentos)}`, align: 'right' },
    { id: 'observados', header: 'Observados', valor: p => p.n_observados, align: 'right', prioridad: 2 },
    { id: 'dependencia', header: 'Dependencia', valor: p => p.dependencia ?? '', prioridad: 2 },
    { id: 'fase', header: 'Fase', valor: p => textoFase(p.fase), prioridad: 3 },
    { id: 'revisor', header: 'Revisó', valor: p => p.revisado_por ?? p.asignado_a ?? '', prioridad: 3 },
  ];

  // Generar
  readonly generando = signal(false);
  g: OpcionesGenerar = { tipo: 'PERSONA', dependencia: null, fase: null, anio: null, limite: 200 };
  readonly simulacion = signal<ResultadoGenerar | null>(null);
  private simulado: OpcionesGenerar | null = null;
  readonly ocupado = signal(false);
  readonly errorGenerar = signal<string | null>(null);

  ngOnInit(): void {
    // El inventario sin filtros es el mismo catálogo de los filtros: una sola petición al abrir.
    this.cargandoResumen.set(true);
    this.api.catalogo().subscribe({
      next: r => {
        this.dependencias.set([...(r.por_dependencia ?? [])].sort((a, b) => b.n - a.n));
        this.resumen.set(r);
        this.cargandoResumen.set(false);
      },
      error: () => { this.dependencias.set([]); this.cargarResumen(); },
    });
  }

  cambiarVista(v: 'inventario' | 'paquetes'): void {
    this.vista.set(v);
    if (v === 'paquetes') this.asegurarPaquetes();
  }

  cargarResumen(): void {
    this.cargandoResumen.set(true);
    this.errorResumen.set(null);
    this.api.resumen(this.fi).subscribe({
      next: r => { this.resumen.set(r); this.cargandoResumen.set(false); },
      error: e => {
        this.errorResumen.set(mensajeError(e, 'No se pudo contar el archivo de Sevenet.'));
        this.cargandoResumen.set(false);
      },
    });
  }

  consultarPaquetes(): void {
    this.consultados = { ...this.fp };
    this.paginador.reiniciar();
    this.irPaquetes(0);
  }

  irPaquetes(pagina: number): void {
    const { pagina: p, cursor } = this.paginador.pedir(pagina);
    this.paquetesPedidos = true;
    this.cargandoPaquetes.set(true);
    this.errorPaquetes.set(null);
    this.api.paquetes(this.consultados, cursor, LIMITE).subscribe({
      next: r => {
        this.paginador.registrar(p, r.items.length, r.siguiente);
        this.paquetes.set(r.items);
        this.paginaPaquetes.set(p);
        this.totalPaquetes.set(this.paginador.totalAlcanzable(LIMITE));
        this.cargandoPaquetes.set(false);
      },
      error: e => {
        this.errorPaquetes.set(mensajeError(e, 'No se pudieron traer los paquetes.'));
        this.cargandoPaquetes.set(false);
      },
    });
  }

  /** Lo llama la vista al cambiar a «Auditoría por paquetes». */
  asegurarPaquetes(): void { if (!this.paquetesPedidos) this.consultarPaquetes(); }

  puedeAplicar(): boolean {
    const s = this.simulacion();
    return !!s && s.modo === 'simular' && s.paquetes_nuevos > 0 && mismaGeneracion(this.simulado, this.g);
  }

  simular(): void {
    const o = { ...this.g };
    this.ocupado.set(true);
    this.errorGenerar.set(null);
    this.simulacion.set(null);
    this.api.generar('simular', o).subscribe({
      next: r => { this.simulado = o; this.simulacion.set({ ...r, modo: 'simular', ejemplos: r.ejemplos ?? [] }); this.ocupado.set(false); },
      error: e => { this.errorGenerar.set(mensajeError(e, 'No se pudo simular.')); this.ocupado.set(false); },
    });
  }

  aplicar(): void {
    const s = this.simulacion();
    if (!s || !this.puedeAplicar()) return;
    const data: AvisoDialogData = {
      icono: 'question',
      titulo: 'Crear paquetes de auditoría',
      html: `Se crearán <b>${numero(s.paquetes_nuevos)}</b> paquetes con <b>${numero(s.documentos)}</b> documentos de Sevenet, `
        + 'en estado «Pendiente». No se mueve ni se cambia ningún documento en Sevenet.',
      textoConfirmar: 'Crear paquetes',
      textoCancelar: 'Cancelar',
    };
    this.dialog.open(AvisoDialogComponent, { data, width: '460px', maxWidth: '94vw' }).afterClosed().subscribe(ok => {
      if (!ok) return;
      const o = { ...this.g };
      this.ocupado.set(true);
      this.errorGenerar.set(null);
      this.api.generar('aplicar', o).subscribe({
        next: r => {
          this.simulacion.set({ ...r, modo: 'aplicar', ejemplos: r.ejemplos ?? [] });
          this.simulado = null;
          this.ocupado.set(false);
          this.consultarPaquetes();
        },
        error: e => { this.errorGenerar.set(mensajeError(e, 'No se pudieron crear los paquetes.')); this.ocupado.set(false); },
      });
    });
  }

  abrir(p: PaqueteSevenet): void {
    this.dialog.open(PaqueteSevenetDialog, {
      data: { id: p.id }, width: '1400px', maxWidth: '98vw', height: '94vh', maxHeight: '94vh', autoFocus: false,
    // Se recarga siempre: el diálogo también se cierra con Esc o tocando fuera, y ahí no avisa si hubo cambios.
    }).afterClosed().subscribe(() => this.irPaquetes(this.paginaPaquetes()));
  }

  private conteos<T>(items: T[], a: (x: T) => Omit<FilaConteo, 'pct'>, ordenar = true): FilaConteo[] {
    const filas = items.map(a);
    const total = filas.reduce((s, f) => s + (f.n || 0), 0) || 1;
    const r = filas.map(f => ({ ...f, pct: Math.round((f.n * 1000) / total) / 10 }));
    return ordenar ? r.sort((x, y) => y.n - x.n) : r;
  }
}
