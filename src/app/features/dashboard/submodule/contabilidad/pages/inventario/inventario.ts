import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { forkJoin, of } from 'rxjs';
import { catchError, debounceTime, distinctUntilChanged, map, switchMap } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { FincoreApi, InventarioMovimientoIn } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { Cuenta, Tercero } from '../../core/fincore.models';
import { cifra, compacto, fechaCorta, fechaHora, hoyIso, leerMonto, pesos, sumar } from '../../core/formato';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';
import { SelectorTercero } from '../../components/selector-tercero/selector-tercero';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';

// ── Contrato del backend (InventarioService) [ACT-02] ────────────────────────

type Vista = 'tablero' | 'movimientos' | 'kardex' | 'entregas' | 'catalogo';
type Tipo = 'ENTRADA' | 'SALIDA' | 'TRASLADO' | 'AJUSTE';
type Categoria = 'DOTACION' | 'SEGURIDAD' | 'INSUMO' | 'REPUESTO' | 'OTRO';

interface Item {
  id: string; codigo: string; nombre: string; unidad: string; categoria: Categoria; variante: string | null; cuenta_inventario: string; cuenta_consumo: string;
  stock_minimo: number | null; activo: boolean; existencias: number; valor: number; costo_promedio: number; bajo_minimo: boolean;
}
interface Bodega { id: string; codigo: string; nombre: string; sede: string | null; responsable: string | null; activa: boolean; valor: number; items: number }
interface Existencia {
  item_id: string; codigo: string; nombre: string; unidad: string; categoria: Categoria; variante: string | null; stock_minimo: number | null;
  bodega_id: string; bodega: string; cantidad: number; valor: number; costo_promedio: number;
}
interface Movimiento {
  id: string; numero: string; tipo: Tipo; fecha: string; total: number; estado: string; entry_id: string | null; documento_ref: string | null; motivo: string | null;
  bodega: string; bodega_destino: string | null; tercero: string | null; lineas: number; creado_por: string | null;
}
interface LineaMov {
  item_id: string; codigo: string; nombre: string; unidad?: string; bodega_id: string; bodega?: string; signo: number; cantidad: number; costo_unitario: number; valor: number;
  tercero_id: string | null; tercero?: string | null; cc: string | null; cuenta_consumo: string | null; antes_cantidad: number; antes_valor: number; antes_promedio: number;
  despues_cantidad: number; despues_valor: number; despues_promedio: number;
}
interface DetalleMov extends Omit<Movimiento, 'lineas'> {
  bodega_id: string; bodega_destino_id: string | null; tercero_id: string | null; cuenta_contrapartida: string | null; cc: string | null; reversion_entry_id: string | null;
  creado_en: string | null; lineas: LineaMov[];
}
interface Previa { tipo: Tipo; fecha: string; bodega: string; total: number; lineas: LineaMov[]; asiento: { cuenta: string; debito: number; credito: number }[]; avisos: { item?: string; mensaje: string }[] }
interface FilaKardex {
  movimiento_id: string; numero: string; tipo: Tipo; fecha: string; estado: string; entry_id: string | null; bodega: string; signo: number; cantidad: number; costo_unitario: number;
  valor: number; antes_cantidad: number; despues_cantidad: number; despues_valor: number; despues_promedio: number; tercero: string | null; cc: string | null; total?: number;
}
interface Entrega { tercero_id: string; trabajador: string; documento: string; entregas: number; unidades: number; valor: number; primera: string; ultima: string; elementos: string }
interface Conciliacion { cuadra: boolean; nota: string; cuentas: { cuenta: string; registro: number; libros: number; diferencia: number }[] }
interface ValorDim { codigo: string; nombre: string }

interface LineaForm { itemId: string; texto: string; cantidad: string; costo: string; terceroId: string | null }
interface FormMov {
  tipo: Tipo; fecha: string; bodegaId: string; destinoId: string; terceroId: string | null; documento: string; contrapartida: string; cc: string; motivo: string; lineas: LineaForm[];
}
interface FormEntrega { bodegaId: string; fecha: string; cc: string; motivo: string; trabajadores: { id: string; nombre: string }[]; kit: { itemId: string; texto: string; cantidad: string }[];
  celdas: Record<string, string>; nuevoId: string | null; paso: 1 | 2 }
interface FormItem { nuevo: boolean; codigo: string; nombre: string; unidad: string; categoria: Categoria; variante: string; cuentaInv: string; cuentaConsumo: string; minimo: string; activo: boolean }
interface FormBodega { nuevo: boolean; codigo: string; nombre: string; sede: string; responsable: string; activa: boolean }

const TIPOS: { v: Tipo; t: string; icono: string; ayuda: string }[] = [
  { v: 'ENTRADA', t: 'Entrada', icono: 'move_to_inbox', ayuda: 'Compra o devolución: suma existencias al costo de la línea y recalcula el promedio ponderado.' },
  { v: 'SALIDA', t: 'Salida', icono: 'outbox', ayuda: 'Consumo o entrega: sale al costo promedio contra la cuenta de consumo del ítem, con el centro de costo y quien recibe.' },
  { v: 'TRASLADO', t: 'Traslado', icono: 'swap_horiz', ayuda: 'Entre bodegas al costo promedio de origen. No genera asiento (misma cuenta de inventario).' },
  { v: 'AJUSTE', t: 'Ajuste por conteo', icono: 'fact_check', ayuda: 'Escriba lo CONTADO: la diferencia con el saldo sale (faltante) o entra (sobrante) contra la cuenta de la diferencia.' },
];
const CATEGORIAS: { v: Categoria; t: string }[] = [
  { v: 'DOTACION', t: 'Dotación' }, { v: 'SEGURIDAD', t: 'Seguridad' }, { v: 'INSUMO', t: 'Insumo' }, { v: 'REPUESTO', t: 'Repuesto' }, { v: 'OTRO', t: 'Otro' },
];
const ESTADOS: Record<string, string> = { CONTABILIZADO: 'Contabilizado', SIN_ASIENTO: 'Sin asiento', REVERSADO: 'Reversado' };
/** Fechas de ley de la dotación (CST art. 230). */
const FECHAS_LEY = [{ mes: 4, dia: 30, t: '30 de abril' }, { mes: 8, dia: 31, t: '31 de agosto' }, { mes: 12, dia: 20, t: '20 de diciembre' }];

/**
 * Inventario simple por promedio ponderado [ACT-02]: tablero de existencias por bodega con la conciliación contra
 * los libros, catálogo de ítems y bodegas, asistente de movimientos (entrada, salida, traslado, ajuste por conteo)
 * con previa del saldo y del asiento, entrega masiva de dotación por kit, kárdex con saldos corridos y la evidencia
 * de entregas por trabajador.
 */
@Component({
  selector: 'app-fin-inventario',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, SelectorCuenta, SelectorTercero],
  templateUrl: './inventario.html',
  styleUrls: ['../../styles/fin-comun.css', './inventario.css'],
})
export class Inventario {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly compacto = compacto;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly tipos = TIPOS;
  readonly categorias = CATEGORIAS;
  readonly fechasLey = FECHAS_LEY;
  readonly Math = Math;

  readonly vista = signal<Vista>('tablero');
  readonly trabajando = signal(false);
  readonly dims = signal<Record<string, ValorDim[]>>({});
  readonly ccs = computed<ValorDim[]>(() => this.dims()['CC'] || []);
  readonly sedes = computed<ValorDim[]>(() => this.dims()['SEDE'] || []);

  // ── Catálogo y tablero ───────────────────────────────────────────────────
  readonly items = signal<Item[]>([]);
  readonly bodegas = signal<Bodega[]>([]);
  readonly existencias = signal<Existencia[]>([]);
  readonly conciliacion = signal<Conciliacion | null>(null);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly fBodega = signal('');
  readonly fCategoria = signal('');
  readonly fBajo = signal(false);
  readonly cargandoExist = signal(false);

  // ── Movimientos ──────────────────────────────────────────────────────────
  readonly movimientos = signal<Movimiento[]>([]);
  readonly cargandoMovs = signal(false);
  readonly fTipo = signal('');
  readonly fDesde = signal(`${new Date().getFullYear()}-01-01`);
  readonly fHasta = signal(hoyIso());
  readonly detalle = signal<DetalleMov | null>(null);

  // ── Kárdex y entregas ────────────────────────────────────────────────────
  readonly kItem = signal('');
  readonly kItemTexto = signal('');
  readonly kBodega = signal('');
  readonly kardex = signal<FilaKardex[] | null>(null);
  readonly cargandoKardex = signal(false);
  readonly eDesde = signal(`${new Date().getFullYear()}-01-01`);
  readonly eHasta = signal(hoyIso());
  readonly eTercero = signal<string | null>(null);
  readonly entregas = signal<Entrega[] | null>(null);
  readonly cargandoEntregas = signal(false);

  // ── Diálogos ─────────────────────────────────────────────────────────────
  readonly formMov = signal<FormMov | null>(null);
  /** Cuenta de contrapartida elegida (para saber si exige centro de costo o tercero). */
  readonly contraInfo = signal<Cuenta | null>(null);
  readonly previa = signal<Previa | null>(null);
  readonly errorPrevia = signal<string | null>(null);
  readonly calculando = signal(false);
  readonly formEntrega = signal<FormEntrega | null>(null);
  readonly previaEntrega = signal<Previa | null>(null);
  readonly errorEntrega = signal<string | null>(null);
  readonly formItem = signal<FormItem | null>(null);
  readonly formBodega = signal<FormBodega | null>(null);

  // ── Derivados ────────────────────────────────────────────────────────────
  readonly itemsPorId = computed(() => new Map(this.items().map(i => [i.id, i])));
  readonly bodegasActivas = computed(() => this.bodegas().filter(b => b.activa));
  readonly kpis = computed(() => {
    const is = this.items();
    return {
      valor: sumar(is.map(i => i.valor)), items: is.filter(i => i.activo).length, conExistencias: is.filter(i => i.existencias > 0).length,
      bajo: is.filter(i => i.bajo_minimo).length, bodegas: this.bodegasActivas().length,
    };
  });
  readonly totalesExist = computed(() => ({ valor: sumar(this.existencias().map(e => e.valor)), n: this.existencias().length }));
  readonly bajoMinimo = computed(() => this.items().filter(i => i.bajo_minimo));
  readonly totalMovs = computed(() => sumar(this.movimientos().map(m => m.total)));
  readonly kardexInfo = computed(() => this.itemsPorId().get(this.kItem()) ?? null);
  /** Kárdex con saldo corrido total (todas las bodegas) cuando no se filtra una. */
  readonly kardexFilas = computed(() => {
    let total = 0;
    // Los movimientos reversados se muestran atenuados pero no suman.
    return (this.kardex() ?? []).map(f => { if (f.estado !== 'REVERSADO') total = sumar([total, f.signo * f.cantidad]); return { ...f, total }; });
  });
  readonly kardexTotales = computed(() => {
    const fs = (this.kardex() ?? []).filter(f => f.estado !== 'REVERSADO');
    return { entra: sumar(fs.filter(f => f.signo > 0).map(f => f.cantidad)), sale: sumar(fs.filter(f => f.signo < 0).map(f => f.cantidad)) };
  });
  readonly totalesEntregas = computed(() => { const es = this.entregas() ?? []; return { unidades: sumar(es.map(e => e.unidades)), valor: sumar(es.map(e => e.valor)) }; });

  /** Saldo actual de un ítem en una bodega (de las existencias cargadas sin filtros). */
  private saldos = signal<Map<string, { cantidad: number; promedio: number }>>(new Map());
  saldo(itemId: string, bodegaId: string): { cantidad: number; promedio: number } { return this.saldos().get(`${itemId}|${bodegaId}`) ?? { cantidad: 0, promedio: 0 }; }

  /** Validación del movimiento y entrada para la previa. */
  readonly faltanMov = computed(() => {
    const f = this.formMov();
    if (!f) return [] as string[];
    const e: string[] = [];
    if (!f.bodegaId) e.push('bodega');
    if (f.tipo === 'TRASLADO' && (!f.destinoId || f.destinoId === f.bodegaId)) e.push('bodega de destino (otra)');
    if (f.tipo === 'AJUSTE' && !f.contrapartida) e.push('cuenta de la diferencia');
    const ls = f.lineas.filter(l => l.itemId);
    if (!ls.length) e.push('al menos un ítem');
    for (const l of ls) {
      const c = leerMonto(l.cantidad);
      if (c === null || c < 0 || (f.tipo !== 'AJUSTE' && c === 0)) { e.push(`cantidad de ${this.itemsPorId().get(l.itemId)?.codigo ?? 'un ítem'}`); break; }
      if (f.tipo === 'ENTRADA' && (leerMonto(l.costo) ?? -1) < 0) { e.push(`costo de ${this.itemsPorId().get(l.itemId)?.codigo}`); break; }
    }
    if (f.lineas.some(l => !l.itemId && (l.texto.trim() || l.cantidad.trim()))) e.push('elija cada ítem de la lista');
    // Exigencias de la cuenta de la diferencia o contrapartida (la previa no las valida; el registro sí).
    const ci = this.contraInfo();
    if ((f.tipo === 'AJUSTE' || f.tipo === 'ENTRADA') && ci && ci.codigo === f.contrapartida) {
      if (ci.exige_cc && !f.cc) e.push(`centro de costo (la cuenta ${ci.codigo} lo exige)`);
      if (ci.exige_tercero && !f.terceroId) e.push(`${f.tipo === 'AJUSTE' ? 'responsable' : 'proveedor'} (la cuenta ${ci.codigo} exige tercero)`);
    }
    return e;
  });
  readonly entradaMov = computed<InventarioMovimientoIn | null>(() => {
    const f = this.formMov();
    if (!f || this.faltanMov().length) return null;
    return {
      tipo: f.tipo, fecha: f.fecha || null, bodega_id: f.bodegaId, bodega_destino_id: f.tipo === 'TRASLADO' ? f.destinoId : null, tercero_id: f.terceroId,
      documento_ref: f.documento.trim() || null, cuenta_contrapartida: f.tipo === 'ENTRADA' || f.tipo === 'AJUSTE' ? f.contrapartida || null : null,
      cc: f.cc || null, motivo: f.motivo.trim() || null,
      lineas: f.lineas.filter(l => l.itemId).map(l => ({
        item_id: l.itemId, cantidad: leerMonto(l.cantidad) ?? 0, costo_unitario: f.tipo === 'ENTRADA' || (f.tipo === 'AJUSTE' && l.costo.trim()) ? leerMonto(l.costo) : null,
        tercero_id: f.tipo === 'SALIDA' ? l.terceroId : null,
      })),
    };
  });
  readonly sumasAsiento = computed(() => { const a = this.previa()?.asiento ?? []; return { d: sumar(a.map(x => x.debito)), c: sumar(a.map(x => x.credito)) }; });

  /** Entrega masiva: una línea por trabajador e ítem con cantidad > 0. */
  readonly lineasEntrega = computed(() => {
    const f = this.formEntrega();
    if (!f) return [];
    const out: { item_id: string; cantidad: number; tercero_id: string }[] = [];
    for (const t of f.trabajadores) for (const k of f.kit) {
      if (!k.itemId) continue;
      const c = leerMonto(f.celdas[`${t.id}|${k.itemId}`] ?? k.cantidad) ?? 0;
      if (c > 0) out.push({ item_id: k.itemId, cantidad: c, tercero_id: t.id });
    }
    return out;
  });
  readonly resumenEntrega = computed(() => {
    const f = this.formEntrega();
    if (!f) return [];
    return f.kit.filter(k => k.itemId).map(k => {
      const total = sumar(this.lineasEntrega().filter(l => l.item_id === k.itemId).map(l => l.cantidad));
      const disp = this.saldo(k.itemId, f.bodegaId).cantidad;
      return { itemId: k.itemId, codigo: this.itemsPorId().get(k.itemId)?.codigo ?? '', total, disp, falta: total > disp };
    });
  });
  readonly faltanEntrega = computed(() => {
    const f = this.formEntrega();
    if (!f) return [] as string[];
    const e: string[] = [];
    if (!f.bodegaId) e.push('bodega');
    if (!f.trabajadores.length) e.push('trabajadores');
    if (!f.kit.some(k => k.itemId)) e.push('ítems del kit');
    if (!this.lineasEntrega().length) e.push('cantidades');
    const sin = this.resumenEntrega().filter(r => r.falta).map(r => r.codigo);
    if (sin.length) e.push(`existencias de ${sin.join(', ')}`);
    return e;
  });

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const v = q.get('vista') as Vista | null;
      if (v && ['tablero', 'movimientos', 'kardex', 'entregas', 'catalogo'].includes(v) && v !== this.vista()) this.elegirVista(v, false);
      const it = q.get('item');
      if (it && it !== this.kItem()) { this.kItem.set(it); if (this.items().length) this.cargarKardex(); }
      const m = q.get('movimiento');
      if (m && m !== this.detalle()?.id) this.abrirMovimiento(m);
    });
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        if (!empresa) return;
        this.cargar();
        this.api.dimensiones().pipe(catchError(() => of({ dimensiones: [], valores: [] }))).subscribe(d => {
          const m: Record<string, ValorDim[]> = {};
          for (const x of d.valores.filter(y => y.activa)) (m[x.dimension.toUpperCase()] ??= []).push({ codigo: x.codigo, nombre: x.nombre });
          this.dims.set(m);
        });
      });
    });
    // Previa en vivo del movimiento.
    toObservable(this.entradaMov).pipe(
      debounceTime(450), map(e => (e ? JSON.stringify(e) : '')), distinctUntilChanged(),
      switchMap(txt => {
        if (!txt) { this.previa.set(null); this.errorPrevia.set(null); return of(null); }
        this.calculando.set(true);
        return this.api.inventarioPrevia(JSON.parse(txt) as InventarioMovimientoIn).pipe(
          map(r => ({ ok: normPrevia(r) as Previa | null, error: null as string | null })), catchError(e => of({ ok: null, error: mensajeError(e) })));
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(r => { this.calculando.set(false); if (r) { this.previa.set(r.ok); this.errorPrevia.set(r.error); } });
  }

  // ── Carga ────────────────────────────────────────────────────────────────
  cargar(): void {
    this.cargando.set(true);
    this.error.set(null);
    forkJoin({
      is: this.api.inventarioItems(), bs: this.api.inventarioBodegas(), ex: this.api.inventarioExistencias(),
      co: this.api.inventarioConciliacion().pipe(catchError(() => of(null))),
    }).subscribe({
      next: ({ is, bs, ex, co }) => {
        this.items.set(is.map(normItem));
        this.bodegas.set(bs.map(b => ({ id: String(b['id']), codigo: String(b['codigo']), nombre: String(b['nombre']), sede: b['sede'] ?? null, responsable: b['responsable'] ?? null,
          activa: b['activa'] !== false, valor: num(b['valor']), items: num(b['items']) })));
        const todas = ex.map(normExistencia);
        this.saldos.set(new Map(todas.map(e => [`${e.item_id}|${e.bodega_id}`, { cantidad: e.cantidad, promedio: e.costo_promedio }])));
        if (!this.fBodega() && !this.fCategoria() && !this.fBajo()) this.existencias.set(todas); else this.cargarExistencias();
        this.conciliacion.set(co ? { cuadra: !!co['cuadra'], nota: String(co['nota'] ?? ''),
          cuentas: ((co['cuentas'] ?? []) as Record<string, any>[]).map(c => ({ cuenta: String(c['cuenta']), registro: num(c['registro']), libros: num(c['libros']), diferencia: num(c['diferencia']) })) } : null);
        this.cargando.set(false);
        if (this.vista() === 'movimientos') this.cargarMovimientos();
        if (this.vista() === 'kardex' && this.kItem()) this.cargarKardex();
        if (this.vista() === 'entregas' && !this.entregas()) this.cargarEntregas();
      },
      error: e => { this.cargando.set(false); this.error.set(mensajeError(e, 'No se pudo cargar el inventario')); },
    });
  }

  cargarExistencias(): void {
    this.cargandoExist.set(true);
    this.api.inventarioExistencias({ bodega: this.fBodega() || undefined, categoria: this.fCategoria() || undefined, bajoMinimo: this.fBajo() || undefined }).subscribe({
      next: ex => { this.existencias.set(ex.map(normExistencia)); this.cargandoExist.set(false); },
      error: e => { this.cargandoExist.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudieron filtrar las existencias', text: mensajeError(e) }); },
    });
  }
  filtrar(c: { bodega?: string; categoria?: string; bajo?: boolean }): void {
    if (c.bodega !== undefined) this.fBodega.set(c.bodega);
    if (c.categoria !== undefined) this.fCategoria.set(c.categoria);
    if (c.bajo !== undefined) this.fBajo.set(c.bajo);
    this.cargarExistencias();
  }

  elegirVista(v: Vista, navegar = true): void {
    this.vista.set(v);
    if (v === 'movimientos') this.cargarMovimientos();
    if (v === 'entregas' && !this.entregas()) this.cargarEntregas();
    if (v === 'kardex' && this.kItem() && !this.kardex()) this.cargarKardex();
    if (navegar) void this.router.navigate([], { relativeTo: this.route, queryParams: { vista: v === 'tablero' ? null : v }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  // ── Movimientos ──────────────────────────────────────────────────────────
  cargarMovimientos(): void {
    this.cargandoMovs.set(true);
    this.api.inventarioMovimientos({ tipo: this.fTipo() || undefined, desde: this.fDesde() || undefined, hasta: this.fHasta() || undefined }).subscribe({
      next: ms => { this.movimientos.set(ms.map(normMovimiento)); this.cargandoMovs.set(false); },
      error: e => { this.cargandoMovs.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudieron cargar los movimientos', text: mensajeError(e) }); },
    });
  }

  abrirMovimiento(id: string): void {
    this.api.inventarioMovimiento(id).subscribe({
      next: d => this.detalle.set(normDetalle(d)),
      error: e => void Swal.fire({ icon: 'warning', title: 'No se pudo abrir el movimiento', text: mensajeError(e) }),
    });
  }
  cerrarDetalle(): void { this.detalle.set(null); }
  escDetalle(): void { if (!this.panel.abierto()) this.cerrarDetalle(); }

  async reversar(d: DetalleMov): Promise<void> {
    if (d.estado === 'REVERSADO' || this.trabajando()) return;
    const r = await Swal.fire({
      icon: 'warning', title: `Reversar ${d.numero}`,
      html: `<div style="font-size:14px;line-height:1.55">${escapar(this.textoTipo(d.tipo))} de ${pesos(d.total)} en ${escapar(d.bodega)}. Los saldos vuelven a como estaban${d.entry_id ? ' y se reversa el comprobante' : ''}.
        <div style="margin-top:6px;opacity:.8;font-size:12.5px">Solo se reversa el último movimiento de cada ítem y bodega.</div></div>`,
      input: 'text', inputLabel: 'Motivo', inputValidator: v => (!v?.trim() ? 'Escriba el motivo' : null),
      showCancelButton: true, confirmButtonText: 'Reversar', cancelButtonText: 'Cancelar', confirmButtonColor: '#DC2626',
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(true);
    this.api.inventarioReversar(d.id, String(r.value).trim()).subscribe({
      next: () => { this.trabajando.set(false); this.ctx.avisarCambios(); this.abrirMovimiento(d.id); this.cargar(); this.cargarMovimientos(); this.aviso(`${d.numero} reversado`); },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo reversar', text: mensajeError(e) }); },
    });
  }

  // ── Asistente de movimiento ──────────────────────────────────────────────
  abrirMov(tipo: Tipo = 'SALIDA'): void {
    const b = this.fBodega() || this.bodegasActivas()[0]?.id || '';
    this.contraInfo.set(null);
    this.formMov.set({ tipo, fecha: hoyIso(), bodegaId: b, destinoId: '', terceroId: null, documento: '', contrapartida: '', cc: '', motivo: '', lineas: [lineaVacia()] });
    this.previa.set(null);
    this.errorPrevia.set(null);
  }
  cambiarMov(c: Partial<FormMov>): void { this.formMov.update(f => (f ? { ...f, ...c } : f)); }
  cambiarLinea(i: number, c: Partial<LineaForm>): void {
    this.formMov.update(f => (f ? { ...f, lineas: f.lineas.map((l, j) => (j === i ? { ...l, ...c } : l)) } : f));
  }
  agregarLinea(): void { this.formMov.update(f => (f ? { ...f, lineas: [...f.lineas, lineaVacia()] } : f)); }
  quitarLinea(i: number): void { this.formMov.update(f => (f ? { ...f, lineas: f.lineas.length > 1 ? f.lineas.filter((_, j) => j !== i) : [lineaVacia()] } : f)); }

  /** Buscador de ítems: el texto de la lista se convierte en el id; en entradas propone el costo promedio. */
  elegirItem(i: number, texto: string): void {
    const it = this.buscarItem(texto);
    const f = this.formMov();
    const l = f?.lineas[i];
    this.cambiarLinea(i, { texto: it ? this.etiquetaItem(it) : texto, itemId: it?.id ?? '', costo: it && f?.tipo === 'ENTRADA' && !l?.costo ? String(it.costo_promedio || '') : l?.costo ?? '' });
  }
  etiquetaItem(it: Item): string { return `${it.codigo} · ${it.nombre}${it.variante ? ' (' + it.variante + ')' : ''}`; }
  private buscarItem(texto: string): Item | null {
    const t = texto.trim().toLowerCase();
    if (!t) return null;
    return this.items().find(x => this.etiquetaItem(x).toLowerCase() === t) ?? this.items().find(x => x.codigo.toLowerCase() === t) ?? null;
  }

  registrarMov(): void {
    const e = this.entradaMov(), f = this.formMov();
    if (!e || !f || !this.previa() || this.errorPrevia() || this.trabajando()) return;
    this.trabajando.set(true);
    this.api.inventarioRegistrar(e).subscribe({
      next: r => {
        this.trabajando.set(false);
        this.formMov.set(null);
        if (r['entry_id']) this.ctx.avisarCambios();
        this.cargar();
        if (this.vista() === 'movimientos') this.cargarMovimientos();
        if (r['id']) this.abrirMovimiento(String(r['id']));
        this.aviso(`${r['numero']} registrado · ${r['estado'] === 'SIN_ASIENTO' ? 'sin asiento' : 'contabilizado'}`);
      },
      error: x => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo registrar', text: mensajeError(x) }); },
    });
  }

  // ── Entrega masiva de dotación ───────────────────────────────────────────
  abrirEntrega(): void {
    const kit = ['DOT-CAM', 'DOT-PAN', 'DOT-BOT'].map(pref => this.items().find(i => i.codigo.startsWith(pref) && i.activo)).filter((x): x is Item => !!x)
      .map(i => ({ itemId: i.id, texto: this.etiquetaItem(i), cantidad: i.codigo.startsWith('DOT-BOT') ? '1' : '2' }));
    const ley = this.proximaFechaLey();
    this.formEntrega.set({
      bodegaId: this.fBodega() || this.bodegasActivas()[0]?.id || '', fecha: hoyIso(), cc: '', motivo: `Entrega de dotación ${ley.t}`,
      trabajadores: [], kit: kit.length ? kit : [{ itemId: '', texto: '', cantidad: '1' }], celdas: {}, nuevoId: null, paso: 1,
    });
    this.previaEntrega.set(null);
    this.errorEntrega.set(null);
  }
  cambiarEntrega(c: Partial<FormEntrega>): void { this.formEntrega.update(f => (f ? { ...f, ...c } : f)); this.previaEntrega.set(null); }
  agregarTrabajador(id: string | null, nombre: string | null): void {
    const f = this.formEntrega();
    if (!f || !id || f.trabajadores.some(t => t.id === id)) { this.cambiarEntrega({ nuevoId: null }); return; }
    this.cambiarEntrega({ trabajadores: [...f.trabajadores, { id, nombre: nombre ?? 'Trabajador' }], nuevoId: null });
  }
  /** Tras elegir, el buscador se vuelve a crear vacío para agregar al siguiente. */
  readonly buscadorKey = signal(0);
  trabajadorElegido(t: Tercero | null): void { if (t) { this.agregarTrabajador(t.id, t.nombre); this.buscadorKey.update(k => k + 1); } }
  resumenDe(itemId: string): { total: number; disp: number; falta: boolean } | null { return this.resumenEntrega().find(x => x.itemId === itemId) ?? null; }
  quitarTrabajador(id: string): void { const f = this.formEntrega(); if (f) this.cambiarEntrega({ trabajadores: f.trabajadores.filter(t => t.id !== id) }); }
  cambiarKit(i: number, c: Partial<{ itemId: string; texto: string; cantidad: string }>): void {
    const f = this.formEntrega();
    if (f) this.cambiarEntrega({ kit: f.kit.map((k, j) => (j === i ? { ...k, ...c } : k)) });
  }
  elegirItemKit(i: number, texto: string): void { const it = this.buscarItem(texto); this.cambiarKit(i, { texto: it ? this.etiquetaItem(it) : texto, itemId: it?.id ?? '' }); }
  agregarKit(): void { const f = this.formEntrega(); if (f) this.cambiarEntrega({ kit: [...f.kit, { itemId: '', texto: '', cantidad: '1' }] }); }
  quitarKit(i: number): void { const f = this.formEntrega(); if (f) this.cambiarEntrega({ kit: f.kit.filter((_, j) => j !== i) }); }
  celda(f: FormEntrega, tId: string, k: { itemId: string; cantidad: string }): string { return f.celdas[`${tId}|${k.itemId}`] ?? k.cantidad; }
  cambiarCelda(tId: string, itemId: string, v: string): void {
    const f = this.formEntrega();
    if (f) this.cambiarEntrega({ celdas: { ...f.celdas, [`${tId}|${itemId}`]: v } });
  }
  usarFechaLey(x: { mes: number; dia: number; t: string }): void {
    const a = new Date().getFullYear();
    this.cambiarEntrega({ fecha: `${a}-${String(x.mes).padStart(2, '0')}-${String(x.dia).padStart(2, '0')}`, motivo: `Entrega de dotación ${x.t} de ${a}` });
  }
  proximaFechaLey(): { mes: number; dia: number; t: string } {
    const h = new Date(), m = h.getMonth() + 1, d = h.getDate();
    return FECHAS_LEY.find(x => x.mes > m || (x.mes === m && x.dia >= d)) ?? FECHAS_LEY[0];
  }

  previsualizarEntrega(): void {
    const f = this.formEntrega();
    if (!f || this.faltanEntrega().length) return;
    this.calculando.set(true);
    this.errorEntrega.set(null);
    this.api.inventarioPrevia(this.cuerpoEntrega(f)).subscribe({
      next: r => { this.calculando.set(false); this.previaEntrega.set(normPrevia(r)); this.formEntrega.update(x => (x ? { ...x, paso: 2 } : x)); },
      error: e => { this.calculando.set(false); this.errorEntrega.set(mensajeError(e)); },
    });
  }
  private cuerpoEntrega(f: FormEntrega): InventarioMovimientoIn {
    return { tipo: 'SALIDA', fecha: f.fecha || null, bodega_id: f.bodegaId, cc: f.cc || null, motivo: f.motivo.trim() || 'Entrega de dotación', lineas: this.lineasEntrega() };
  }
  registrarEntrega(): void {
    const f = this.formEntrega();
    if (!f || !this.previaEntrega() || this.trabajando()) return;
    this.trabajando.set(true);
    this.api.inventarioRegistrar(this.cuerpoEntrega(f)).subscribe({
      next: r => {
        this.trabajando.set(false);
        this.formEntrega.set(null);
        this.ctx.avisarCambios();
        this.cargar();
        this.entregas.set(null);
        if (r['id']) this.abrirMovimiento(String(r['id']));
        this.aviso(`${r['numero']}: dotación entregada a ${f.trabajadores.length} trabajador(es)`);
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo registrar la entrega', text: mensajeError(e) }); },
    });
  }

  // ── Kárdex ───────────────────────────────────────────────────────────────
  elegirItemKardex(texto: string): void {
    const it = this.buscarItem(texto);
    this.kItemTexto.set(it ? this.etiquetaItem(it) : texto);
    if (it) { this.kItem.set(it.id); this.cargarKardex(); }
  }
  verKardex(itemId: string, bodegaId = ''): void {
    const it = this.itemsPorId().get(itemId);
    this.kItem.set(itemId);
    this.kItemTexto.set(it ? this.etiquetaItem(it) : '');
    this.kBodega.set(bodegaId);
    this.kardex.set(null);
    this.elegirVista('kardex');
    this.cargarKardex();
  }
  cargarKardex(): void {
    if (!this.kItem()) return;
    if (!this.kItemTexto()) { const it = this.itemsPorId().get(this.kItem()); if (it) this.kItemTexto.set(this.etiquetaItem(it)); }
    this.cargandoKardex.set(true);
    this.api.inventarioKardex(this.kItem(), { bodega: this.kBodega() || undefined }).subscribe({
      next: r => {
        this.kardex.set(((r['movimientos'] ?? []) as Record<string, any>[]).map(m => ({
          movimiento_id: String(m['movimiento_id']), numero: String(m['numero']), tipo: m['tipo'] as Tipo, fecha: String(m['fecha']), estado: String(m['estado']),
          entry_id: m['entry_id'] ?? null, bodega: String(m['bodega'] ?? ''), signo: num(m['signo']), cantidad: num(m['cantidad']), costo_unitario: num(m['costo_unitario']),
          valor: num(m['valor']), antes_cantidad: num(m['antes_cantidad']), despues_cantidad: num(m['despues_cantidad']), despues_valor: num(m['despues_valor']),
          despues_promedio: num(m['despues_promedio']), tercero: m['tercero'] ?? null, cc: m['cc'] ?? null,
        })));
        this.cargandoKardex.set(false);
      },
      error: e => { this.cargandoKardex.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo cargar el kárdex', text: mensajeError(e) }); },
    });
  }

  // ── Entregas por trabajador ──────────────────────────────────────────────
  cargarEntregas(): void {
    this.cargandoEntregas.set(true);
    this.api.inventarioEntregas(this.eDesde(), this.eHasta(), this.eTercero()).subscribe({
      next: es => {
        this.entregas.set(es.map(x => ({ tercero_id: String(x['tercero_id']), trabajador: String(x['trabajador'] ?? ''), documento: String(x['documento'] ?? ''), entregas: num(x['entregas']),
          unidades: num(x['unidades']), valor: num(x['valor']), primera: String(x['primera'] ?? ''), ultima: String(x['ultima'] ?? ''), elementos: String(x['elementos'] ?? '') })));
        this.cargandoEntregas.set(false);
      },
      error: e => { this.cargandoEntregas.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudieron consultar las entregas', text: mensajeError(e) }); },
    });
  }
  exportarEntregas(): void {
    const es = this.entregas() ?? [];
    if (!es.length) return;
    const esc = (v: unknown) => { const s = String(v ?? ''); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const filas = es.map(e => [e.documento, e.trabajador, e.entregas, String(e.unidades).replace('.', ','), String(e.valor).replace('.', ','), e.primera, e.ultima, e.elementos].map(esc).join(';'));
    const url = URL.createObjectURL(new Blob(['﻿' + ['documento;trabajador;entregas;unidades;valor;primera;ultima;elementos', ...filas].join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `entregas-dotacion-${this.eDesde()}-a-${this.eHasta()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ── Catálogo ─────────────────────────────────────────────────────────────
  editarItem(i?: Item): void {
    this.formItem.set(i ? { nuevo: false, codigo: i.codigo, nombre: i.nombre, unidad: i.unidad, categoria: i.categoria, variante: i.variante ?? '', cuentaInv: i.cuenta_inventario,
      cuentaConsumo: i.cuenta_consumo, minimo: i.stock_minimo === null ? '' : String(i.stock_minimo), activo: i.activo }
      : { nuevo: true, codigo: '', nombre: '', unidad: 'UND', categoria: 'DOTACION', variante: '', cuentaInv: '', cuentaConsumo: '', minimo: '', activo: true });
  }
  cambiarItem(c: Partial<FormItem>): void { this.formItem.update(f => (f ? { ...f, ...c } : f)); }
  readonly faltanItem = computed(() => {
    const f = this.formItem();
    if (!f) return [] as string[];
    const e: string[] = [];
    if (!f.codigo.trim()) e.push('código');
    if (!f.nombre.trim()) e.push('nombre');
    if (!f.cuentaInv) e.push('cuenta de inventario'); else if (!f.cuentaInv.startsWith('14')) e.push('cuenta de inventario del grupo 14');
    if (!f.cuentaConsumo) e.push('cuenta de consumo'); else if (!'567'.includes(f.cuentaConsumo.charAt(0))) e.push('cuenta de consumo 5, 6 o 7');
    return e;
  });
  guardarItem(): void {
    const f = this.formItem();
    if (!f || this.faltanItem().length || this.trabajando()) return;
    this.trabajando.set(true);
    this.api.inventarioGuardarItem({ codigo: f.codigo.trim().toUpperCase(), nombre: f.nombre.trim(), unidad: f.unidad.trim() || 'UND', categoria: f.categoria, variante: f.variante.trim() || null,
      cuenta_inventario: f.cuentaInv, cuenta_consumo: f.cuentaConsumo, stock_minimo: f.minimo.trim() ? leerMonto(f.minimo) : null, activo: f.activo }).subscribe({
      next: () => { this.trabajando.set(false); this.formItem.set(null); this.cargar(); this.aviso(`Ítem ${f.codigo.toUpperCase()} guardado`); },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo guardar el ítem', text: mensajeError(e) }); },
    });
  }
  editarBodega(b?: Bodega): void {
    this.formBodega.set(b ? { nuevo: false, codigo: b.codigo, nombre: b.nombre, sede: b.sede ?? '', responsable: b.responsable ?? '', activa: b.activa }
      : { nuevo: true, codigo: '', nombre: '', sede: '', responsable: '', activa: true });
  }
  cambiarBodega(c: Partial<FormBodega>): void { this.formBodega.update(f => (f ? { ...f, ...c } : f)); }
  guardarBodega(): void {
    const f = this.formBodega();
    if (!f || !f.codigo.trim() || !f.nombre.trim() || this.trabajando()) return;
    this.trabajando.set(true);
    this.api.inventarioGuardarBodega({ codigo: f.codigo.trim().toUpperCase(), nombre: f.nombre.trim(), sede: f.sede || null, responsable: f.responsable.trim() || null, activa: f.activa }).subscribe({
      next: () => { this.trabajando.set(false); this.formBodega.set(null); this.cargar(); this.aviso(`Bodega ${f.codigo.toUpperCase()} guardada`); },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo guardar la bodega', text: mensajeError(e) }); },
    });
  }

  // ── Presentación ─────────────────────────────────────────────────────────
  verComprobante(id: string | null | undefined, titulo = 'Comprobante'): void { if (id) this.panel.abrir({ tipo: 'comprobante', id, titulo }); }
  verCuenta(codigo: string | null | undefined): void { if (codigo) this.panel.abrir({ tipo: 'cuenta', codigo }); }
  private aviso(t: string): void { void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2600, showConfirmButton: false, title: t }); }
  textoTipo(t: string): string { return TIPOS.find(x => x.v === t)?.t ?? t; }
  iconoTipo(t: string): string { return TIPOS.find(x => x.v === t)?.icono ?? 'inventory'; }
  ayudaTipo(t: string): string { return TIPOS.find(x => x.v === t)?.ayuda ?? ''; }
  claseTipo(t: string): string { return t === 'ENTRADA' ? 'fin-chip fin-chip--ok' : t === 'SALIDA' ? 'fin-chip fin-chip--info' : t === 'AJUSTE' ? 'fin-chip fin-chip--warn' : 'fin-chip fin-chip--violeta'; }
  textoEstado(e: string): string { return ESTADOS[e] ?? e; }
  claseEstado(e: string): string { return e === 'CONTABILIZADO' ? 'fin-chip fin-chip--ok' : e === 'REVERSADO' ? 'fin-chip fin-chip--danger' : 'fin-chip'; }
  textoCategoria(c: string): string { return CATEGORIAS.find(x => x.v === c)?.t ?? c; }
  nombreBodega(id: string): string { return this.bodegas().find(b => b.id === id)?.nombre ?? ''; }
  nombreDim(dim: string, codigo: string | null): string { return codigo ? this.dims()[dim]?.find(v => v.codigo === codigo)?.nombre ?? codigo : '—'; }
  cant(v: number | null | undefined): string { return v === null || v === undefined ? '—' : String(Math.round(v * 100) / 100).replace('.', ','); }
  itemBajo(itemId: string): boolean { return !!this.itemsPorId().get(itemId)?.bajo_minimo; }
  totalItem(itemId: string): number { return this.itemsPorId().get(itemId)?.existencias ?? 0; }
  diferenciaAjuste(l: LineaForm, bodegaId: string): number | null {
    if (!l.itemId || !l.cantidad.trim()) return null;
    return sumar([leerMonto(l.cantidad) ?? 0, -this.saldo(l.itemId, bodegaId).cantidad]);
  }
  contrapartidaElegida(c: Cuenta | null): void { this.contraInfo.set(c); }
}

// ── Utilidades ───────────────────────────────────────────────────────────────

function num(v: unknown): number { const n = typeof v === 'number' ? v : Number(v ?? 0); return Number.isFinite(n) ? n : 0; }
function lineaVacia(): LineaForm { return { itemId: '', texto: '', cantidad: '', costo: '', terceroId: null }; }

function normItem(r: Record<string, any>): Item {
  return {
    id: String(r['id']), codigo: String(r['codigo']), nombre: String(r['nombre']), unidad: String(r['unidad'] ?? 'UND'), categoria: (r['categoria'] ?? 'OTRO') as Categoria,
    variante: r['variante'] ?? null, cuenta_inventario: String(r['cuenta_inventario'] ?? ''), cuenta_consumo: String(r['cuenta_consumo'] ?? ''),
    stock_minimo: r['stock_minimo'] === null || r['stock_minimo'] === undefined ? null : num(r['stock_minimo']), activo: r['activo'] !== false,
    existencias: num(r['existencias']), valor: num(r['valor']), costo_promedio: num(r['costo_promedio']), bajo_minimo: !!r['bajo_minimo'] && r['bajo_minimo'] !== '0',
  };
}
function normExistencia(r: Record<string, any>): Existencia {
  return {
    item_id: String(r['item_id']), codigo: String(r['codigo']), nombre: String(r['nombre']), unidad: String(r['unidad'] ?? ''), categoria: (r['categoria'] ?? 'OTRO') as Categoria,
    variante: r['variante'] ?? null, stock_minimo: r['stock_minimo'] === null || r['stock_minimo'] === undefined ? null : num(r['stock_minimo']),
    bodega_id: String(r['bodega_id']), bodega: String(r['bodega'] ?? ''), cantidad: num(r['cantidad']), valor: num(r['valor']), costo_promedio: num(r['costo_promedio']),
  };
}
function normMovimiento(r: Record<string, any>): Movimiento {
  return {
    id: String(r['id']), numero: String(r['numero']), tipo: r['tipo'] as Tipo, fecha: String(r['fecha']), total: num(r['total']), estado: String(r['estado']),
    entry_id: r['entry_id'] ?? null, documento_ref: r['documento_ref'] ?? null, motivo: r['motivo'] ?? null, bodega: String(r['bodega'] ?? ''), bodega_destino: r['bodega_destino'] ?? null,
    tercero: r['tercero'] ?? null, lineas: num(r['lineas']), creado_por: r['creado_por'] ?? null,
  };
}
function normLinea(l: Record<string, any>): LineaMov {
  return {
    item_id: String(l['item_id']), codigo: String(l['codigo'] ?? ''), nombre: String(l['nombre'] ?? ''), unidad: l['unidad'], bodega_id: String(l['bodega_id']), bodega: l['bodega'],
    signo: num(l['signo']), cantidad: num(l['cantidad']), costo_unitario: num(l['costo_unitario']), valor: num(l['valor']), tercero_id: l['tercero_id'] ?? null, tercero: l['tercero'] ?? null,
    cc: l['cc'] ?? null, cuenta_consumo: l['cuenta_consumo'] ?? null, antes_cantidad: num(l['antes_cantidad']), antes_valor: num(l['antes_valor']), antes_promedio: num(l['antes_promedio']),
    despues_cantidad: num(l['despues_cantidad']), despues_valor: num(l['despues_valor']), despues_promedio: num(l['despues_promedio']),
  };
}
function normDetalle(r: Record<string, any>): DetalleMov {
  const m = normMovimiento({ ...r, lineas: 0 });
  return {
    ...m, bodega_id: String(r['bodega_id']), bodega_destino_id: r['bodega_destino_id'] ?? null, tercero_id: r['tercero_id'] ?? null, cuenta_contrapartida: r['cuenta_contrapartida'] ?? null,
    cc: r['cc'] ?? null, reversion_entry_id: r['reversion_entry_id'] ?? null, creado_en: r['creado_en'] ?? null,
    lineas: ((r['lineas'] ?? []) as Record<string, any>[]).map(normLinea),
  };
}
function normPrevia(r: Record<string, any>): Previa {
  return {
    tipo: r['tipo'] as Tipo, fecha: String(r['fecha'] ?? ''), bodega: String(r['bodega'] ?? ''), total: num(r['total']),
    lineas: ((r['lineas'] ?? []) as Record<string, any>[]).map(normLinea),
    asiento: ((r['asiento'] ?? []) as Record<string, any>[]).map(a => ({ cuenta: String(a['cuenta']), debito: num(a['debito']), credito: num(a['credito']) })),
    avisos: ((r['avisos'] ?? []) as { item?: string; mensaje: string }[]),
  };
}
