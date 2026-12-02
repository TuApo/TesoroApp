import { CdkVirtualScrollViewport, ScrollingModule } from '@angular/cdk/scrolling';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { cifra, sumar } from '../../core/formato';

export interface ColumnaGrilla<T> {
  id: string;
  titulo: string;
  /** Ancho mínimo en px. */
  ancho: number;
  /** Reparte el espacio sobrante entre las columnas que lo marquen. */
  flexible?: boolean;
  cifra?: boolean;
  mono?: boolean;
  /** Dato para ordenar, filtrar y totalizar. */
  valor: (f: T) => string | number | null | undefined;
  /** Texto a pintar; por defecto el valor (las cifras con formato). */
  texto?: (f: T) => string;
  /** Totaliza la columna en el pie, con lo que quede tras filtrar. */
  total?: boolean;
  /** Convierte la celda en enlace para esa fila (si `enlace` no lo niega). */
  alClic?: (f: T) => void;
  enlace?: (f: T) => boolean;
  clase?: (f: T) => string;
}

/** Lo que se guarda de una vista: columnas, orden, filtro y lo propio de la pantalla. */
export interface ConfigVista {
  ocultas: string[];
  orden: { id: string; dir: 'asc' | 'desc' } | null;
  filtro: string;
  extra?: Record<string, unknown>;
}

interface VistaGuardada {
  id: string;
  nombre: string;
  config_json: string | ConfigVista;
}

const ALTO_FILA = 34;
/** Filas antes del final a las que ya se pide el siguiente bloque. */
const UMBRAL_BLOQUE = 40;

/**
 * Grilla virtual [REP-05]: solo pinta las filas a la vista, así que aguanta cientos de miles. Divs con
 * role=grid, porque una tabla no admite el desplazamiento virtual. El pie totaliza lo filtrado en vivo.
 * Con `pantalla` ofrece las vistas guardadas de cada persona; con `total` mayor que las filas pide más al bajar.
 */
@Component({
  selector: 'app-fin-grilla-virtual',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ScrollingModule, MatIconModule],
  templateUrl: './grilla-virtual.html',
  styleUrls: ['../../styles/fin-comun.css', './grilla-virtual.css'],
})
export class GrillaVirtual<T> {
  private api = inject(FincoreApi);
  private ctx = inject(FincoreContexto);

  readonly columnas = input.required<ColumnaGrilla<T>[]>();
  readonly filas = input.required<T[]>();
  readonly claveFila = input.required<(f: T) => string>();
  /** Filas que existen en el servidor; por defecto, las recibidas. */
  readonly total = input<number | null>(null);
  readonly etiqueta = input('Datos');
  /** Identifica la grilla en las vistas guardadas; sin ella no se ofrecen. */
  readonly pantalla = input<string | null>(null);
  readonly altura = input('440px');
  readonly filtrable = input(true);
  readonly ordenable = input(true);
  readonly seleccion = input<string | null>(null);
  readonly cargandoMas = input(false);
  readonly textoVacio = input('Sin datos.');
  readonly etiquetaTotal = input('Total');
  /** Qué filas entran a los totales (p. ej. no las de subtotal). */
  readonly sumable = input<(f: T) => boolean>(() => true);
  readonly claseFila = input<((f: T) => string) | null>(null);
  readonly filaClicable = input<(f: T) => boolean>(() => true);
  /** Estado de la pantalla que viaja con la vista guardada. */
  readonly extra = input<Record<string, unknown> | null>(null);

  readonly filaClic = output<T>();
  readonly pedirMas = output<void>();
  readonly extraAplicado = output<Record<string, unknown>>();

  readonly alto = ALTO_FILA;
  readonly filtro = signal('');
  readonly ocultas = signal<Set<string>>(new Set());
  readonly orden = signal<{ id: string; dir: 'asc' | 'desc' } | null>(null);

  readonly vistas = signal<VistaGuardada[]>([]);
  readonly vistaId = signal('');
  readonly nombreVista = signal('');
  readonly errorVistas = signal<string | null>(null);
  readonly guardandoVista = signal(false);

  private viewport = viewChild(CdkVirtualScrollViewport);
  /** Ancho de la barra vertical: cabecera y pie se corren lo mismo para seguir alineados. */
  readonly barra = signal(0);

  readonly visibles = computed(() => this.columnas().filter(c => !this.ocultas().has(c.id)));
  readonly plantilla = computed(() => this.visibles().map(c => `minmax(${c.ancho}px, ${c.flexible ? '1fr' : `${c.ancho}px`})`).join(' '));
  readonly anchoMinimo = computed(() => this.visibles().reduce((s, c) => s + c.ancho, 0));

  readonly vista = computed(() => {
    const q = normal(this.filtro());
    const cols = this.visibles();
    let lista = this.filas();
    if (q) lista = lista.filter(f => cols.some(c => normal(this.textoDe(c, f)).includes(q)));
    const o = this.orden();
    const col = o ? this.columnas().find(c => c.id === o.id) : null;
    if (o && col) {
      const signo = o.dir === 'asc' ? 1 : -1;
      lista = [...lista].sort((a, b) => signo * comparar(col.valor(a), col.valor(b)));
    }
    return lista;
  });

  readonly hayTotales = computed(() => this.visibles().some(c => c.total));
  readonly totales = computed(() => {
    const sumable = this.sumable(), filas = this.vista().filter(sumable);
    const out = new Map<string, number>();
    for (const c of this.visibles()) if (c.total) out.set(c.id, sumar(filas.map(f => Number(c.valor(f) ?? 0))));
    return out;
  });
  readonly filasPie = computed(() => this.vista().filter(this.sumable()).length);

  readonly totalFilas = computed(() => this.total() ?? this.filas().length);
  readonly hayMas = computed(() => this.filas().length < this.totalFilas());
  /** Cabecera + filas + pie. */
  readonly ariaFilas = computed(() => this.totalFilas() + 1 + (this.hayTotales() ? 1 : 0));

  readonly trackBy = (_: number, f: T): string => this.claveFila()(f);

  constructor() {
    effect(() => {
      const p = this.pantalla();
      const empresa = this.ctx.empresaId();
      untracked(() => { if (p && empresa) this.cargarVistas(p); });
    });
    // Al filtrar o llegar un bloque la lista puede quedar más corta que la ventana: también ahí se pide lo siguiente.
    effect(() => {
      this.vista();
      this.hayMas();
      this.cargandoMas();
      untracked(() => setTimeout(() => this.comprobarBloque()));
    });
  }

  // ── Presentación ───────────────────────────────────────────────────────────
  textoDe(c: ColumnaGrilla<T>, f: T): string {
    if (c.texto) return c.texto(f);
    const v = c.valor(f);
    if (v === null || v === undefined) return '';
    return c.cifra && typeof v === 'number' ? cifra(v, true) : String(v);
  }

  esEnlace(c: ColumnaGrilla<T>, f: T): boolean {
    return !!c.alClic && (c.enlace?.(f) ?? true);
  }

  cifraPie(n: number | undefined): string {
    return cifra(n ?? 0);
  }

  ariaOrden(c: ColumnaGrilla<T>): 'ascending' | 'descending' | 'none' {
    const o = this.orden();
    return o?.id === c.id ? (o.dir === 'asc' ? 'ascending' : 'descending') : 'none';
  }

  // ── Acciones ───────────────────────────────────────────────────────────────
  ordenar(c: ColumnaGrilla<T>): void {
    if (!this.ordenable()) return;
    const o = this.orden();
    this.orden.set(o?.id !== c.id ? { id: c.id, dir: 'asc' } : o.dir === 'asc' ? { id: c.id, dir: 'desc' } : null);
  }

  alternarColumna(id: string, visible: boolean): void {
    this.ocultas.update(s => { const n = new Set(s); if (visible) n.delete(id); else n.add(id); return n; });
    setTimeout(() => this.viewport()?.checkViewportSize());
  }

  clicCelda(c: ColumnaGrilla<T>, f: T, ev: Event): void {
    ev.stopPropagation();
    c.alClic?.(f);
  }

  clicFila(f: T): void {
    if (this.filaClicable()(f)) this.filaClic.emit(f);
  }

  comprobarBloque(): void {
    const vp = this.viewport();
    if (vp) this.barra.set(vp.elementRef.nativeElement.offsetWidth - vp.elementRef.nativeElement.clientWidth);
    if (!vp || !this.hayMas() || this.cargandoMas()) return;
    if (vp.getRenderedRange().end >= this.vista().length - UMBRAL_BLOQUE) this.pedirMas.emit();
  }

  // ── Vistas guardadas ───────────────────────────────────────────────────────
  private cargarVistas(pantalla: string): void {
    this.api.vistasGuardadas(pantalla).subscribe({
      next: v => { this.vistas.set(v as unknown as VistaGuardada[]); this.errorVistas.set(null); },
      error: () => this.errorVistas.set('No se pudieron cargar las vistas guardadas'),
    });
  }

  aplicarVista(id: string): void {
    this.vistaId.set(id);
    const v = this.vistas().find(x => x.id === id);
    if (!v) return;
    const c = leerConfig(v.config_json);
    if (!c) { this.errorVistas.set('Esa vista guardada no se pudo leer'); return; }
    this.errorVistas.set(null);
    this.ocultas.set(new Set(c.ocultas ?? []));
    this.orden.set(this.ordenable() ? c.orden ?? null : null);
    this.filtro.set(this.filtrable() ? c.filtro ?? '' : '');
    this.nombreVista.set(v.nombre);
    if (c.extra) this.extraAplicado.emit(c.extra);
  }

  guardarVista(): void {
    const pantalla = this.pantalla(), nombre = this.nombreVista().trim();
    if (!pantalla || !nombre) return;
    const config: ConfigVista = { ocultas: [...this.ocultas()], orden: this.orden(), filtro: this.filtro(), ...(this.extra() ? { extra: this.extra()! } : {}) };
    this.guardandoVista.set(true);
    this.api.guardarVista(pantalla, nombre, config).subscribe({
      next: v => {
        this.guardandoVista.set(false);
        const g = v as unknown as VistaGuardada;
        this.vistas.update(l => [...l.filter(x => x.id !== g.id && x.nombre !== g.nombre), g].sort((a, b) => a.nombre.localeCompare(b.nombre)));
        this.vistaId.set(g.id);
        this.errorVistas.set(null);
      },
      error: e => { this.guardandoVista.set(false); this.errorVistas.set(e?.error?.message ?? 'No se pudo guardar la vista'); },
    });
  }

  borrarVista(): void {
    const id = this.vistaId();
    if (!id) return;
    this.api.borrarVista(id).subscribe({
      next: () => { this.vistas.update(l => l.filter(x => x.id !== id)); this.vistaId.set(''); this.nombreVista.set(''); },
      error: e => this.errorVistas.set(e?.error?.message ?? 'No se pudo borrar la vista'),
    });
  }
}

function leerConfig(c: string | ConfigVista): ConfigVista | null {
  if (typeof c !== 'string') return c;
  try { return JSON.parse(c) as ConfigVista; } catch { return null; }
}

function normal(s: string): string {
  return (s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

/** Los vacíos van siempre al final del orden ascendente. */
function comparar(a: string | number | null | undefined, b: string | number | null | undefined): number {
  const vacioA = a === null || a === undefined || a === '', vacioB = b === null || b === undefined || b === '';
  if (vacioA || vacioB) return vacioA === vacioB ? 0 : vacioA ? 1 : -1;
  return typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'es', { numeric: true });
}
