import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';

interface ResumenCatalogo { catalogo: string; items: number; pendientes: number; version: string; }
interface ItemCatalogo { catalogo: string; codigo: string; nombre: string; padre: string | null; extra: unknown; estado: string; fuente: string | null; version?: string; }

/** Nombre legible e icono de cada catálogo oficial conocido. */
const CATALOGOS: Record<string, { nombre: string; icono: string; descripcion: string }> = {
  tipo_documento: { nombre: 'Tipos de documento', icono: 'badge', descripcion: 'Tabla DIAN de tipos de documento de identificación.' },
  responsabilidad_rut: { nombre: 'Responsabilidades del RUT', icono: 'assignment_ind', descripcion: 'Códigos de responsabilidad tributaria (O-13, O-15…).' },
  municipio: { nombre: 'Municipios (DIVIPOLA)', icono: 'location_city', descripcion: 'Códigos DANE de municipios.' },
  departamento: { nombre: 'Departamentos (DIVIPOLA)', icono: 'map', descripcion: 'Códigos DANE de departamentos.' },
  banco: { nombre: 'Bancos', icono: 'account_balance', descripcion: 'Entidades financieras y su código.' },
  moneda: { nombre: 'Monedas', icono: 'payments', descripcion: 'Códigos ISO 4217.' },
  concepto_impuesto: { nombre: 'Conceptos de impuesto', icono: 'calculate', descripcion: 'Qué parámetros, cuenta y condición usa cada retención o impuesto.' },
  tributo_ubl: { nombre: 'Tributos UBL 2.1', icono: 'receipt', descripcion: 'Códigos de tributo para facturación electrónica.' },
  unidad_ubl: { nombre: 'Unidades de medida UBL', icono: 'straighten', descripcion: 'Unidades para las líneas de factura electrónica.' },
  evento_radian: { nombre: 'Eventos RADIAN', icono: 'swap_horiz', descripcion: 'Eventos de la factura como título valor.' },
};

function infoCatalogo(c: string): { nombre: string; icono: string; descripcion: string } {
  return CATALOGOS[c] ?? { nombre: c.replace(/_/g, ' ').replace(/^./, x => x.toUpperCase()), icono: 'dataset', descripcion: '' };
}

function mensaje(e: unknown, defecto: string): string {
  const x = e as { status?: number; error?: { message?: string } | string | null };
  if (x?.status === 0) return 'No hay conexión con el servicio de contabilidad';
  if (x?.error && typeof x.error === 'object' && x.error.message) return x.error.message;
  return defecto;
}

/**
 * Catálogos oficiales versionados (§6.6): DIVIPOLA, tipos de documento, responsabilidades RUT,
 * UBL, bancos… Cada ítem dice si está VIGENTE o PENDIENTE_VALIDACION y de qué fuente salió.
 * Son del grupo (no dependen de la empresa).
 */
@Component({
  selector: 'app-fin-catalogos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, ...TABLA_ESTANDAR],
  templateUrl: './catalogos.html',
  styleUrls: ['../../styles/fin-comun.css', './catalogos.css'],
})
export class Catalogos {
  private api = inject(FincoreApi);
  private ctx = inject(FincoreContexto);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly info = infoCatalogo;

  private qp = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  readonly elegido = computed(() => this.qp().get('c') ?? this.resumen()[0]?.catalogo ?? null);

  readonly resumen = signal<ResumenCatalogo[]>([]);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);

  readonly items = signal<ItemCatalogo[]>([]);
  readonly cargandoItems = signal(false);
  readonly errorItems = signal<string | null>(null);
  readonly soloPendientes = signal(false);
  readonly detalle = signal<ItemCatalogo | null>(null);

  readonly totales = computed(() => ({
    catalogos: this.resumen().length,
    items: this.resumen().reduce((n, c) => n + Number(c.items), 0),
    pendientes: this.resumen().reduce((n, c) => n + Number(c.pendientes ?? 0), 0),
  }));

  readonly visibles = computed(() => (this.soloPendientes() ? this.items().filter(i => i.estado !== 'VIGENTE') : this.items()));
  readonly hayPadre = computed(() => this.items().some(i => !!i.padre));
  readonly hayExtra = computed(() => this.items().some(i => i.extra !== null && i.extra !== undefined));

  readonly columnas = computed<ColumnaTabla<ItemCatalogo>[]>(() => {
    const cols: ColumnaTabla<ItemCatalogo>[] = [
      { id: 'codigo', header: 'Código', valor: i => i.codigo, tarjeta: 'subtitulo', minAncho: '90px' },
      { id: 'nombre', header: 'Nombre', valor: i => i.nombre, tarjeta: 'titulo', minAncho: '220px' },
    ];
    if (this.hayPadre()) cols.push({ id: 'padre', header: 'Padre', valor: i => i.padre ?? '', prioridad: 2 });
    cols.push(
      {
        id: 'estado', header: 'Estado', valor: i => i.estado, align: 'center', tarjeta: 'badge',
        badge: i => (i.estado === 'VIGENTE' ? { texto: 'Vigente', tono: 'ok' } : { texto: 'Pendiente de validación', tono: 'warn', icono: 'pending' }),
      },
      { id: 'fuente', header: 'Fuente', valor: i => i.fuente ?? '', formato: i => i.fuente ?? '—', prioridad: 2, minAncho: '200px' },
    );
    if (this.hayExtra()) {
      cols.push({ id: 'extra', header: 'Datos adicionales', valor: i => (i.extra ? JSON.stringify(i.extra) : ''), prioridad: 3, minAncho: '220px' });
    }
    return cols;
  });

  readonly idFila = (i: ItemCatalogo) => `${i.catalogo}:${i.codigo}`;
  readonly claseFila = (i: ItemCatalogo) => (i.estado !== 'VIGENTE' ? 'te-fila--alerta' : '');

  constructor() {
    // Los catálogos son del grupo; se piden con la empresa actual porque el servicio la exige.
    effect(() => {
      const id = this.ctx.empresaId();
      untracked(() => { if (id) this.cargarResumen(); });
    });
    effect(() => {
      const c = this.elegido();
      untracked(() => { this.detalle.set(null); if (c) this.cargarItems(c); });
    });
  }

  private cargarResumen(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.catalogos().subscribe({
      next: r => { this.resumen.set(r.map(x => ({ ...x, items: Number(x.items), pendientes: Number(x.pendientes ?? 0) }))); this.cargando.set(false); },
      error: e => { this.error.set(mensaje(e, 'No se pudieron cargar los catálogos')); this.cargando.set(false); },
    });
  }

  private cargarItems(c: string): void {
    this.cargandoItems.set(true);
    this.errorItems.set(null);
    this.items.set([]);
    this.api.catalogo(c).subscribe({
      next: xs => { this.items.set(xs); this.cargandoItems.set(false); },
      error: e => { this.errorItems.set(mensaje(e, 'No se pudo cargar el catálogo')); this.cargandoItems.set(false); },
    });
  }

  elegir(c: string): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { c }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  verDetalle(i: ItemCatalogo): void {
    this.detalle.set(i);
    setTimeout(() => document.getElementById('cat-detalle')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
  }

  extraBonito(i: ItemCatalogo): string {
    return JSON.stringify(i.extra, null, 2);
  }

  /** Para conceptos de impuesto: el prefijo de sus parámetros, para saltar a Parámetros filtrado. */
  prefijo(i: ItemCatalogo): string | null {
    const e = i.extra as { prefijo?: string } | null;
    return e && typeof e === 'object' && typeof e.prefijo === 'string' ? e.prefijo : null;
  }

  irAParametros(prefijo: string): void {
    void this.router.navigate(['/dashboard/contabilidad/parametros'], { queryParams: { q: prefijo } });
  }
}
