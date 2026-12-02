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
import { CambioMapeo, EstadoMapeo, MapeoTipo, TipoTuapo } from './sevenet.modelos';
import { SevenetService, mensajeError } from './sevenet.service';
import { numero } from './sevenet.util';

const ESTADOS: Record<EstadoMapeo, BadgeCelda> = {
  PROPUESTO: { texto: 'Por revisar', tono: 'warn' },
  APROBADO: { texto: 'Aprobado', tono: 'ok' },
  RECHAZADO: { texto: 'Rechazado', tono: 'danger' },
  SIN_EQUIVALENTE: { texto: 'Sin equivalente', tono: 'neutro' },
};
const METODOS: Record<string, string> = { NOMBRE: 'Por nombre', MUESTRA: 'Por muestra', IA: 'IA', MANUAL: 'Manual' };

export function badgeConfianza(c: number | null): BadgeCelda | null {
  if (c == null) return null;
  const p = Math.round(c * 100);
  return { texto: `${p} %`, tono: p >= 85 ? 'ok' : p >= 60 ? 'warn' : 'danger' };
}

/** La evidencia llega como JSON libre: se aplana en pares legibles. */
export function paresEvidencia(e: unknown): { clave: string; valor: string }[] {
  if (e == null || e === '') return [];
  if (typeof e !== 'object') return [{ clave: 'Detalle', valor: String(e) }];
  if (Array.isArray(e)) return e.map((v, i) => ({ clave: `#${i + 1}`, valor: typeof v === 'object' ? JSON.stringify(v) : String(v) }));
  return Object.entries(e as Record<string, unknown>).map(([k, v]) => ({
    clave: k.replace(/_/g, ' '),
    valor: Array.isArray(v) ? v.map(x => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' · ')
      : v && typeof v === 'object' ? JSON.stringify(v) : String(v ?? ''),
  }));
}

/** Mapeo de tipos Sevenet → TuApo: el ADMIN revisa la propuesta (confianza y evidencia) y la aprueba o la corrige. */
@Component({
  selector: 'app-mapeo-tipos-sevenet',
  standalone: true,
  imports: [FormsModule, MatAutocompleteModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, TablaEstandarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p class="mt__ayuda">Cada tipo documental de Sevenet se cruza con uno de los nuestros. Lo propone la sesión de mapeo con su confianza y
      la evidencia; aquí se aprueba, se corrige o se marca sin equivalente. Mientras no esté aprobado, la Auditoría lo cuenta con la propuesta.</p>
    <div class="mt__filtros">
      <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Estado</mat-label>
        <mat-select [ngModel]="filtroEstado()" (ngModelChange)="filtroEstado.set($event)">
          <mat-option [value]="null">Todos</mat-option>
          @for (e of estados; track e[0]) { <mat-option [value]="e[0]">{{ e[1].texto }}</mat-option> }
        </mat-select></mat-form-field>
      <span class="mt__cuenta">{{ porRevisar() }} por revisar · {{ filas().length }} tipos</span>
      <button mat-stroked-button type="button" (click)="cargar()"><mat-icon>refresh</mat-icon>Recargar</button>
    </div>
    @if (error(); as e) { <p class="mt__error" role="alert">{{ e }}</p> }

    <div class="mt__cuerpo" [class.mt__cuerpo--con-editor]="!!elegido()">
      <app-tabla-estandar id="area-sevenet-mapeo" titulo="Mapeo de tipos Sevenet → TuApo" modulo="Gestión Documental"
        [datos]="visibles()" [columnas]="columnas" [filaId]="idFila" [cargando]="cargando()" [accionesMasivas]="puedeAprobar() ? masivas : null"
        textoDetalle="Revisar" (filaClick)="elegir($event)" vacio="No hay tipos con este estado." />

      @if (elegido(); as m) {
        <aside class="mt__editor" aria-label="Revisar el mapeo">
          <header>
            <h3>{{ m.tipo_sevenet }}</h3>
            <button mat-icon-button type="button" aria-label="Cerrar" (click)="elegido.set(null)"><mat-icon>close</mat-icon></button>
          </header>
          <p class="mt__sub">{{ m.empresa || 'Todas las empresas' }} · {{ numero(docs(m)) }} documentos en Sevenet@if (m.relacion) { · relación {{ m.relacion.toLowerCase() }}}</p>
          <dl class="mt__dl">
            <div><dt>Propuesta</dt><dd>{{ m.tuapo_type_nombre || '—' }}@if (m.tuapo_type_codigo) { <small>({{ m.tuapo_type_codigo }})</small> }</dd></div>
            <div><dt>Confianza</dt><dd>{{ m.confianza == null ? '—' : pct(m.confianza) }}</dd></div>
            <div><dt>Método</dt><dd>{{ metodo(m.metodo) }}</dd></div>
            <div><dt>Estado</dt><dd>{{ badge(m).texto }}</dd></div>
          </dl>
          @if (evidencia().length) {
            <h4>Evidencia</h4>
            <dl class="mt__evidencia">
              @for (p of evidencia(); track $index) { <div><dt>{{ p.clave }}</dt><dd>{{ p.valor }}</dd></div> }
            </dl>
          }
          <h4>Tipo de TuApo</h4>
          <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Buscar tipo</mat-label>
            <input matInput name="tipoTuapo" [ngModel]="textoTipo()" (ngModelChange)="textoTipo.set($event ?? '')" [matAutocomplete]="tiposAuto" />
            <mat-autocomplete #tiposAuto="matAutocomplete" (optionSelected)="ponerTipo($event.option.value)">
              @for (t of tiposFiltrados(); track t.id) { <mat-option [value]="t">@if (t.padre_nombre) {<small>{{ t.padre_nombre }} › </small>}{{ t.nombre }}@if (t.codigo) { · {{ t.codigo }}}</mat-option> }
            </mat-autocomplete></mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Nivel</mat-label>
            <mat-select [ngModel]="nivel()" (ngModelChange)="nivel.set($event)">
              <mat-option value="PERSONA">Persona</mat-option>
              <mat-option value="CONTRATO">Contrato</mat-option>
            </mat-select></mat-form-field>
          @if (errorGuardar(); as e) { <p class="mt__error" role="alert">{{ e }}</p> }
          @if (!puedeAprobar()) { <p class="mt__sub">Solo un ADMIN puede aprobar o corregir el mapeo.</p> }
          <div class="mt__acciones">
            <button mat-flat-button type="button" [disabled]="guardando() || !tipoElegido() || !puedeAprobar()" (click)="guardar('APROBADO')"><mat-icon>check</mat-icon>Aprobar</button>
            <button mat-stroked-button type="button" [disabled]="guardando() || !puedeAprobar()" (click)="guardar('SIN_EQUIVALENTE')">Sin equivalente</button>
            <button mat-stroked-button type="button" [disabled]="guardando() || !puedeAprobar()" (click)="guardar('RECHAZADO')">Rechazar</button>
          </div>
        </aside>
      }
    </div>`,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 12px; min-width: 0; color: var(--text); }
    .mt__ayuda, .mt__sub, .mt__cuenta { margin: 0; color: var(--muted); font-size: 13px; }
    .mt__filtros { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
    .mt__filtros mat-form-field { flex: 0 1 220px; min-width: 0; }
    .mt__cuerpo { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; align-items: start; }
    .mt__cuerpo--con-editor { grid-template-columns: minmax(0, 1fr) minmax(0, 360px); }
    .mt__editor { display: flex; flex-direction: column; gap: 10px; padding: 14px; border: 1px solid var(--border); border-radius: var(--r-md, 14px);
      background: var(--surface); position: sticky; top: 8px; }
    .mt__editor header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .mt__editor h3 { margin: 0; font-size: 15px; font-weight: 800; overflow-wrap: anywhere; }
    .mt__editor h4 { margin: 4px 0 0; font-size: 12.5px; font-weight: 800; color: var(--text-2); }
    .mt__dl, .mt__evidencia { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(130px, 100%), 1fr)); gap: 6px 10px; margin: 0; }
    .mt__evidencia { grid-template-columns: minmax(0, 1fr); max-height: 220px; overflow: auto; padding: 8px; border-radius: 8px; background: var(--surface-2); }
    dt { font-size: 11.5px; color: var(--muted); text-transform: capitalize; }
    dd { margin: 0; font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
    dd small { font-weight: 500; color: var(--muted); }
    .mt__acciones { display: flex; flex-wrap: wrap; gap: 8px; }
    .mt__error { margin: 0; color: var(--danger-fg); font-size: 13px; }
    @media (max-width: 1000px) {
      .mt__cuerpo--con-editor { grid-template-columns: minmax(0, 1fr); }
      .mt__editor { position: static; order: -1; }
    }
  `],
})
export class MapeoTiposComponent implements OnInit {
  private readonly api = inject(SevenetService);

  readonly estados = Object.entries(ESTADOS) as [EstadoMapeo, BadgeCelda][];
  readonly numero = numero;
  readonly filas = signal<MapeoTipo[]>([]);
  readonly puedeAprobar = signal(false);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly filtroEstado = signal<EstadoMapeo | null>('PROPUESTO');
  readonly visibles = computed(() => {
    const e = this.filtroEstado();
    return e ? this.filas().filter(m => m.estado === e) : this.filas();
  });
  readonly porRevisar = computed(() => this.filas().filter(m => m.estado === 'PROPUESTO').length);
  readonly idFila = (m: MapeoTipo) => m.id;

  readonly tipos = signal<TipoTuapo[]>([]);
  readonly elegido = signal<MapeoTipo | null>(null);
  readonly evidencia = computed(() => paresEvidencia(this.elegido()?.evidencia));
  readonly textoTipo = signal('');
  readonly tipoElegido = signal<TipoTuapo | null>(null);
  readonly nivel = signal<string | null>(null);
  readonly guardando = signal(false);
  readonly errorGuardar = signal<string | null>(null);
  readonly tiposFiltrados = computed(() => {
    const t = this.textoTipo().trim().toLowerCase();
    const todos = this.tipos().filter(x => x.activo);
    return (t ? todos.filter(x => x.nombre.toLowerCase().includes(t) || (x.codigo ?? '').toLowerCase().includes(t)
      || (x.padre_nombre ?? '').toLowerCase().includes(t)) : todos).slice(0, 60);
  });

  readonly columnas: ColumnaTabla<MapeoTipo>[] = [
    { id: 'tipo', header: 'Tipo en Sevenet', valor: m => m.tipo_sevenet, tarjeta: 'titulo', minAncho: '180px' },
    { id: 'empresa', header: 'Empresa', valor: m => m.empresa || 'Todas', prioridad: 2 },
    { id: 'tuapo', header: 'Tipo en TuApo', valor: m => m.tuapo_type_nombre ?? '', tarjeta: 'subtitulo', minAncho: '180px' },
    { id: 'confianza', header: 'Confianza', valor: m => m.confianza ?? null, formato: m => (m.confianza == null ? '' : this.pct(m.confianza)),
      badge: m => badgeConfianza(m.confianza), align: 'right' },
    { id: 'metodo', header: 'Método', valor: m => this.metodo(m.metodo), prioridad: 3 },
    { id: 'documentos', header: 'Documentos', valor: m => this.docs(m), formato: m => numero(this.docs(m)), align: 'right', prioridad: 2 },
    { id: 'estado', header: 'Estado', valor: m => this.badge(m).texto, badge: m => this.badge(m), tarjeta: 'badge' },
  ];

  readonly masivas: AccionMasiva<MapeoTipo>[] = [{
    id: 'aprobar', etiqueta: 'Aprobar la propuesta', icono: 'check', tono: 'primario',
    aplicaA: m => m.estado === 'PROPUESTO' && m.tuapo_type_id != null,
    confirmar: { icono: 'question', texto: 'Se aprueba el tipo de TuApo que ya está propuesto en cada fila. No cambia ningún documento de Sevenet.' },
    ejecutar: m => this.api.guardarMapeo(m.id, {
      estado: 'APROBADO', tuapo_type_id: m.tuapo_type_id, tuapo_type_codigo: m.tuapo_type_codigo, tuapo_type_nombre: m.tuapo_type_nombre, nivel: m.nivel,
    }),
    etiquetaFila: m => m.tipo_sevenet, verbo: 'aprobado(s)', alTerminar: () => this.cargar(),
  }];

  ngOnInit(): void {
    this.cargar();
    this.api.tuapoTipos().subscribe(t => this.tipos.set(t));
  }

  pct(c: number): string { return `${Math.round(c * 100)} %`; }
  docs(m: MapeoTipo): number | null { return m.n_documentos_inventario ?? m.n_documentos; }
  metodo(m: string | null): string { return m ? METODOS[m] ?? m : '—'; }
  badge(m: MapeoTipo): BadgeCelda { return ESTADOS[m.estado] ?? { texto: m.estado, tono: 'neutro' }; }

  cargar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.mapeoTipos().subscribe({
      next: l => { this.filas.set(l.items); this.puedeAprobar.set(l.puede_aprobar); this.cargando.set(false); },
      error: e => {
        this.error.set(mensajeError(e, 'No se pudo traer el mapeo.'));
        this.cargando.set(false);
      },
    });
  }

  elegir(m: MapeoTipo): void {
    this.elegido.set(m);
    this.errorGuardar.set(null);
    this.nivel.set(m.nivel);
    const t = this.tipos().find(x => x.id === m.tuapo_type_id) ?? null;
    this.tipoElegido.set(t ?? (m.tuapo_type_id != null
      ? { id: m.tuapo_type_id, nombre: m.tuapo_type_nombre ?? '', codigo: m.tuapo_type_codigo, padre_nombre: null, activo: true } : null));
    this.textoTipo.set(m.tuapo_type_nombre ?? '');
  }

  ponerTipo(t: TipoTuapo): void { this.tipoElegido.set(t); this.textoTipo.set(t.nombre); }

  guardar(estado: EstadoMapeo): void {
    const m = this.elegido();
    if (!m) return;
    const t = estado === 'APROBADO' ? this.tipoElegido() : null;
    const cambio: CambioMapeo = {
      estado,
      tuapo_type_id: t?.id ?? (estado === 'APROBADO' ? null : m.tuapo_type_id),
      tuapo_type_codigo: t?.codigo ?? (estado === 'APROBADO' ? null : m.tuapo_type_codigo),
      tuapo_type_nombre: t?.nombre ?? (estado === 'APROBADO' ? null : m.tuapo_type_nombre),
      nivel: this.nivel(),
    };
    this.guardando.set(true);
    this.errorGuardar.set(null);
    this.api.guardarMapeo(m.id, cambio).subscribe({
      next: r => {
        const nuevo = { ...m, ...cambio, ...(r ?? {}) } as MapeoTipo;
        this.filas.update(v => v.map(x => (x.id === m.id ? nuevo : x)));
        this.guardando.set(false);
        this.siguiente(m.id);
      },
      error: e => { this.errorGuardar.set(mensajeError(e, 'No se pudo guardar.')); this.guardando.set(false); },
    });
  }

  /** Tras guardar, salta al siguiente por revisar para no volver a la tabla. */
  private siguiente(id: number): void {
    const pendientes = this.visibles().filter(x => x.estado === 'PROPUESTO' && x.id !== id);
    if (pendientes.length) this.elegir(pendientes[0]); else this.elegido.set(null);
  }
}
