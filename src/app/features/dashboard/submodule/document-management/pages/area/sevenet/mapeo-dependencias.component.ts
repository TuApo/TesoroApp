import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import { AccionMasiva, BadgeCelda, ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { badgeConfianza, paresEvidencia } from './mapeo-tipos.component';
import { CambioDependencia, EstadoMapeoDependencia, MapeoDependencia } from './sevenet.modelos';
import { SevenetService, mensajeError } from './sevenet.service';
import { numero } from './sevenet.util';

const ESTADOS: Record<EstadoMapeoDependencia, BadgeCelda> = {
  PROPUESTO: { texto: 'Por revisar', tono: 'warn' },
  APROBADO: { texto: 'Aprobado', tono: 'ok' },
  RECHAZADO: { texto: 'Rechazado', tono: 'danger' },
};
export const TEMPORALES: Record<string, string> = { AL: 'Apoyo Laboral', TA: 'Tu Alianza' };

/** Filtra una lista de textos por lo escrito (sin distinguir mayúsculas), con tope para el desplegable. */
export function filtrarTextos(todos: readonly string[], texto: string, tope = 40): string[] {
  const t = texto.trim().toLowerCase();
  return (t ? todos.filter(x => x.toLowerCase().includes(t)) : [...todos]).slice(0, tope);
}

/** Mapeo de dependencias Sevenet → empresa, oficina, área y temporal de TuApo: el ADMIN revisa y aprueba la propuesta. */
@Component({
  selector: 'app-mapeo-dependencias-sevenet',
  standalone: true,
  imports: [FormsModule, MatAutocompleteModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, TablaEstandarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p class="md__ayuda">Cada dependencia de Sevenet (TS04, APF1020, TACL9004…) se cruza con la empresa, oficina, área y temporal de TuApo
      donde vive ese archivo hoy. La propuesta la hizo la sesión de mapeo; aquí se aprueba o se corrige.</p>
    <div class="md__filtros">
      <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Estado</mat-label>
        <mat-select [ngModel]="filtroEstado()" (ngModelChange)="filtroEstado.set($event)">
          <mat-option [value]="null">Todos</mat-option>
          @for (e of estados; track e[0]) { <mat-option [value]="e[0]">{{ e[1].texto }}</mat-option> }
        </mat-select></mat-form-field>
      <span class="md__cuenta">{{ porRevisar() }} por revisar · {{ filas().length }} dependencias</span>
      <button mat-stroked-button type="button" (click)="cargar()"><mat-icon>refresh</mat-icon>Recargar</button>
    </div>
    @if (error(); as e) { <p class="md__error" role="alert">{{ e }}</p> }

    <div class="md__cuerpo" [class.md__cuerpo--con-editor]="!!elegida()">
      <app-tabla-estandar id="area-sevenet-mapeo-dependencias" titulo="Mapeo de dependencias Sevenet → TuApo" modulo="Gestión Documental"
        [datos]="visibles()" [columnas]="columnas" [filaId]="idFila" [cargando]="cargando()" [accionesMasivas]="puedeAprobar() ? masivas : null"
        textoDetalle="Revisar" (filaClick)="elegir($event)" vacio="No hay dependencias con este estado." />

      @if (elegida(); as d) {
        <aside class="md__editor" aria-label="Revisar el mapeo de la dependencia">
          <header>
            <h3>{{ d.codigo_sevenet || d.id_dependencia }} · {{ d.nombre_sevenet }}</h3>
            <button mat-icon-button type="button" aria-label="Cerrar" (click)="elegida.set(null)"><mat-icon>close</mat-icon></button>
          </header>
          <p class="md__sub">{{ d.empresa_sevenet || 'Sin empresa en Sevenet' }}@if (d.sede) { · {{ d.sede }}} · {{ numero(d.n_documentos) }} documentos ·
            {{ d.estado_sevenet === 'activo' ? 'activa en Sevenet' : 'inactiva en Sevenet' }}</p>
          @if (d.confianza != null) { <p class="md__sub">Confianza de la propuesta: {{ pct(d.confianza) }}</p> }
          @if (evidencia().length) {
            <dl class="md__evidencia">
              @for (p of evidencia(); track $index) { <div><dt>{{ p.clave }}</dt><dd>{{ p.valor }}</dd></div> }
            </dl>
          }
          <form class="md__form" (ngSubmit)="guardar('APROBADO')">
            <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Empresa en TuApo</mat-label>
              <input matInput name="empresa" [(ngModel)]="empresa" (ngModelChange)="filtroEmpresa.set($event ?? '')" [matAutocomplete]="autoEmpresa" />
              <mat-autocomplete #autoEmpresa="matAutocomplete">
                @for (x of empresasFiltradas(); track x) { <mat-option [value]="x">{{ x }}</mat-option> }
              </mat-autocomplete></mat-form-field>
            <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Oficina</mat-label>
              <input matInput name="oficina" [(ngModel)]="oficina" (ngModelChange)="filtroOficina.set($event ?? '')" [matAutocomplete]="autoOficina" />
              <mat-autocomplete #autoOficina="matAutocomplete">
                @for (x of oficinasFiltradas(); track x) { <mat-option [value]="x">{{ x }}</mat-option> }
              </mat-autocomplete></mat-form-field>
            <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Área</mat-label>
              <input matInput name="area" [(ngModel)]="area" (ngModelChange)="filtroArea.set($event ?? '')" [matAutocomplete]="autoArea" />
              <mat-autocomplete #autoArea="matAutocomplete">
                @for (x of areasFiltradas(); track x) { <mat-option [value]="x">{{ x }}</mat-option> }
              </mat-autocomplete></mat-form-field>
            <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Temporal</mat-label>
              <mat-select name="temporal" [(ngModel)]="temporal">
                <mat-option value="">Las dos / ninguna</mat-option>
                <mat-option value="AL">Apoyo Laboral</mat-option>
                <mat-option value="TA">Tu Alianza</mat-option>
              </mat-select></mat-form-field>
            <mat-form-field appearance="outline" subscriptSizing="dynamic" class="md__nota"><mat-label>Nota (queda en la evidencia)</mat-label>
              <input matInput name="nota" maxlength="500" [(ngModel)]="nota" /></mat-form-field>
            @if (errorGuardar(); as e) { <p class="md__error" role="alert">{{ e }}</p> }
            @if (!puedeAprobar()) { <p class="md__sub">Solo un ADMIN puede aprobar o corregir el mapeo.</p> }
            <div class="md__acciones">
              <button mat-flat-button type="submit" [disabled]="guardando() || !puedeAprobar() || !empresa.trim()"><mat-icon>check</mat-icon>Aprobar</button>
              <button mat-stroked-button type="button" [disabled]="guardando() || !puedeAprobar()" (click)="guardar('PROPUESTO')">Guardar sin aprobar</button>
              <button mat-stroked-button type="button" [disabled]="guardando() || !puedeAprobar()" (click)="guardar('RECHAZADO')">Rechazar</button>
            </div>
          </form>
        </aside>
      }
    </div>`,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 12px; min-width: 0; color: var(--text); }
    .md__ayuda, .md__sub, .md__cuenta { margin: 0; color: var(--muted); font-size: 13px; }
    .md__filtros { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
    .md__filtros mat-form-field { flex: 0 1 220px; min-width: 0; }
    .md__cuerpo { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; align-items: start; }
    .md__cuerpo--con-editor { grid-template-columns: minmax(0, 1fr) minmax(0, 380px); }
    .md__editor { display: flex; flex-direction: column; gap: 10px; padding: 14px; border: 1px solid var(--border); border-radius: var(--r-md, 14px);
      background: var(--surface); position: sticky; top: 8px; }
    .md__editor header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .md__editor h3 { margin: 0; font-size: 15px; font-weight: 800; overflow-wrap: anywhere; }
    .md__evidencia { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; margin: 0; max-height: 180px; overflow: auto; padding: 8px;
      border-radius: 8px; background: var(--surface-2); }
    dt { font-size: 11.5px; color: var(--muted); text-transform: capitalize; }
    dd { margin: 0; font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
    .md__form { display: flex; flex-direction: column; gap: 10px; }
    .md__acciones { display: flex; flex-wrap: wrap; gap: 8px; }
    .md__error { margin: 0; color: var(--danger-fg); font-size: 13px; }
    @media (max-width: 1000px) {
      .md__cuerpo--con-editor { grid-template-columns: minmax(0, 1fr); }
      .md__editor { position: static; order: -1; }
    }
  `],
})
export class MapeoDependenciasComponent implements OnInit {
  private readonly api = inject(SevenetService);
  private readonly auditoria = inject(AuditoriaService);

  readonly estados = Object.entries(ESTADOS) as [EstadoMapeoDependencia, BadgeCelda][];
  readonly numero = numero;
  readonly filas = signal<MapeoDependencia[]>([]);
  readonly puedeAprobar = signal(false);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly filtroEstado = signal<EstadoMapeoDependencia | null>('PROPUESTO');
  readonly visibles = computed(() => {
    const e = this.filtroEstado();
    return e ? this.filas().filter(d => d.estado === e) : this.filas();
  });
  readonly porRevisar = computed(() => this.filas().filter(d => d.estado === 'PROPUESTO').length);
  readonly idFila = (d: MapeoDependencia) => d.id_dependencia;

  // Opciones de los campos: empresas y oficinas de Auditoría (ms-documents) + lo que ya usan otras filas.
  private readonly empresasAuditoria = signal<string[]>([]);
  private readonly oficinasAuditoria = signal<string[]>([]);
  readonly filtroEmpresa = signal('');
  readonly filtroOficina = signal('');
  readonly filtroArea = signal('');
  readonly empresasFiltradas = computed(() => filtrarTextos(this.unir(this.empresasAuditoria(), d => d.empresa_tuapo), this.filtroEmpresa()));
  readonly oficinasFiltradas = computed(() => filtrarTextos(this.unir(this.oficinasAuditoria(), d => d.oficina_tuapo), this.filtroOficina()));
  readonly areasFiltradas = computed(() => filtrarTextos(this.unir([], d => d.area_tuapo), this.filtroArea()));

  readonly elegida = signal<MapeoDependencia | null>(null);
  readonly evidencia = computed(() => paresEvidencia(this.elegida()?.evidencia));
  readonly guardando = signal(false);
  readonly errorGuardar = signal<string | null>(null);
  empresa = '';
  oficina = '';
  area = '';
  temporal: '' | 'AL' | 'TA' = '';
  nota = '';

  readonly columnas: ColumnaTabla<MapeoDependencia>[] = [
    { id: 'codigo', header: 'Dependencia', valor: d => d.codigo_sevenet ?? String(d.id_dependencia), tarjeta: 'titulo' },
    { id: 'nombre', header: 'Nombre en Sevenet', valor: d => d.nombre_sevenet ?? '', tarjeta: 'subtitulo', minAncho: '200px' },
    { id: 'documentos', header: 'Documentos', valor: d => d.n_documentos ?? 0, formato: d => numero(d.n_documentos), align: 'right', prioridad: 2 },
    { id: 'empresa', header: 'Empresa TuApo', valor: d => d.empresa_tuapo ?? '', minAncho: '180px' },
    { id: 'oficina', header: 'Oficina', valor: d => d.oficina_tuapo ?? '', prioridad: 2 },
    { id: 'area', header: 'Área', valor: d => d.area_tuapo ?? '', prioridad: 2 },
    { id: 'temporal', header: 'Temporal', valor: d => (d.temporal_tuapo ? TEMPORALES[d.temporal_tuapo] ?? d.temporal_tuapo : ''), prioridad: 3 },
    { id: 'confianza', header: 'Confianza', valor: d => d.confianza ?? null, formato: d => (d.confianza == null ? '' : this.pct(d.confianza)),
      badge: d => badgeConfianza(d.confianza), align: 'right', prioridad: 2 },
    { id: 'estado', header: 'Estado', valor: d => ESTADOS[d.estado]?.texto ?? d.estado, badge: d => ESTADOS[d.estado] ?? null, tarjeta: 'badge' },
  ];

  readonly masivas: AccionMasiva<MapeoDependencia>[] = [{
    id: 'aprobar', etiqueta: 'Aprobar la propuesta', icono: 'check', tono: 'primario',
    aplicaA: d => d.estado === 'PROPUESTO' && !!d.empresa_tuapo,
    confirmar: { icono: 'question', texto: 'Se aprueba la empresa, oficina, área y temporal que ya están propuestas en cada fila. Ningún documento cambia.' },
    ejecutar: d => this.api.guardarDependencia(d.id_dependencia, {
      estado: 'APROBADO', empresa_tuapo: d.empresa_tuapo, oficina_tuapo: d.oficina_tuapo, area_tuapo: d.area_tuapo, temporal_tuapo: d.temporal_tuapo, nota: null,
    }),
    etiquetaFila: d => d.codigo_sevenet ?? String(d.id_dependencia), verbo: 'aprobada(s)', alTerminar: () => this.cargar(),
  }];

  ngOnInit(): void {
    this.cargar();
    this.auditoria.opciones().subscribe({
      next: o => { this.empresasAuditoria.set(o.empresas ?? []); this.oficinasAuditoria.set(o.oficinas ?? []); },
      error: () => undefined,
    });
  }

  pct(c: number): string { return `${Math.round(c * 100)} %`; }

  cargar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.mapeoDependencias().subscribe({
      next: l => { this.filas.set(l.items); this.puedeAprobar.set(l.puede_aprobar); this.cargando.set(false); },
      error: e => { this.error.set(mensajeError(e, 'No se pudo traer el mapeo de dependencias.')); this.cargando.set(false); },
    });
  }

  elegir(d: MapeoDependencia): void {
    this.elegida.set(d);
    this.errorGuardar.set(null);
    this.empresa = d.empresa_tuapo ?? '';
    this.oficina = d.oficina_tuapo ?? '';
    this.area = d.area_tuapo ?? '';
    this.temporal = d.temporal_tuapo ?? '';
    this.nota = '';
    this.filtroEmpresa.set('');
    this.filtroOficina.set('');
    this.filtroArea.set('');
  }

  guardar(estado: EstadoMapeoDependencia): void {
    const d = this.elegida();
    if (!d) return;
    const cambio: CambioDependencia = {
      estado, empresa_tuapo: this.empresa.trim() || null, oficina_tuapo: this.oficina.trim() || null, area_tuapo: this.area.trim() || null,
      // '' = las dos temporales o ninguna: el backend lo guarda como vacío.
      temporal_tuapo: this.temporal, nota: this.nota.trim() || null,
    };
    this.guardando.set(true);
    this.errorGuardar.set(null);
    this.api.guardarDependencia(d.id_dependencia, cambio).subscribe({
      next: r => {
        const nueva: MapeoDependencia = { ...d, ...(r ?? {}), estado, empresa_tuapo: cambio.empresa_tuapo, oficina_tuapo: cambio.oficina_tuapo,
          area_tuapo: cambio.area_tuapo, temporal_tuapo: cambio.temporal_tuapo || null };
        this.filas.update(v => v.map(x => (x.id_dependencia === d.id_dependencia ? nueva : x)));
        this.guardando.set(false);
        const sig = this.visibles().find(x => x.estado === 'PROPUESTO' && x.id_dependencia !== d.id_dependencia);
        if (sig) this.elegir(sig); else this.elegida.set(null);
      },
      error: e => { this.errorGuardar.set(mensajeError(e, 'No se pudo guardar.')); this.guardando.set(false); },
    });
  }

  /** Une una lista base con los valores que ya usan las filas, sin repetidos y en orden. */
  private unir(base: string[], campo: (d: MapeoDependencia) => string | null): string[] {
    const s = new Set(base.filter(Boolean));
    for (const d of this.filas()) { const v = campo(d); if (v) s.add(v); }
    return [...s].sort((a, b) => a.localeCompare(b, 'es'));
  }
}
