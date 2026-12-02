import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription, catchError, firstValueFrom, of } from 'rxjs';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { MESES } from '../../core/fincore.models';
import { cifra, fechaCorta, fechaHora } from '../../core/formato';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';

// ── Definición (dato que se guarda) ──────────────────────────────────────────

type TipoFila = 'CUENTAS' | 'FORMULA' | 'TITULO';
type TipoColumna = 'MES' | 'ACUMULADO' | 'SALDO' | 'PRESUPUESTO' | 'FORMULA';
type Formato = 'MONEDA' | 'PORCENTAJE';

interface FilaDef {
  codigo: string;
  etiqueta: string;
  tipo: TipoFila;
  cuentas?: string[];
  signo?: 1 | -1;
  formula?: string;
  nivel?: number;
  negrita?: boolean;
}

interface ColDef {
  codigo: string;
  etiqueta: string;
  tipo: TipoColumna;
  anio_offset?: number;
  periodo_offset?: number;
  presupuesto?: string;
  acumulado?: boolean;
  formula?: string;
  formato?: Formato;
}

type Dimension = 'cc' | 'usuaria' | 'puesto' | 'sede' | 'proyecto' | 'unidad';

interface Definicion { filas: FilaDef[]; columnas: ColDef[]; filtros?: Partial<Record<Dimension, string>> }

/** Elementos en edición: llevan una clave local para el @for y el foco (no se guarda). */
type FilaEd = FilaDef & { _uid: string };
type ColEd = ColDef & { _uid: string };

// ── Contrato del backend (DisenoReportesService, JSON snake_case) ────────────

interface ReporteLista {
  id: string;
  del_grupo: number | boolean;
  codigo: string;
  nombre: string;
  descripcion: string | null;
  version: number;
  estado: string;
  fuente: string | null;
  creado_por: string | null;
  actualizado_en: string | null;
}

interface ReporteDetalle extends ReporteLista { company_id: string | null; definicion: Definicion }

interface Drill { cuentas: string[]; desde: string; hasta: string; filtros: Record<string, string> }

interface Resultado {
  anio: number;
  periodo: number;
  filtros: Record<string, string>;
  columnas: { codigo: string; etiqueta: string; tipo: TipoColumna; formato: Formato; rango: string | null }[];
  filas: { codigo: string; etiqueta: string; tipo: TipoFila; nivel: number; negrita: boolean; valores: Record<string, number | null>; drill: Record<string, Drill> }[];
  reporte?: { id: string; nombre: string; version: number };
}

const TIPOS_FILA: { valor: TipoFila; texto: string }[] = [
  { valor: 'CUENTAS', texto: 'Cuentas' }, { valor: 'FORMULA', texto: 'Fórmula' }, { valor: 'TITULO', texto: 'Título' },
];
const TIPOS_COLUMNA: { valor: TipoColumna; texto: string; ayuda: string }[] = [
  { valor: 'MES', texto: 'Mes', ayuda: 'Movimiento del mes' },
  { valor: 'ACUMULADO', texto: 'Acumulado', ayuda: 'Enero hasta el mes' },
  { valor: 'SALDO', texto: 'Saldo', ayuda: 'Saldo a fin de mes' },
  { valor: 'PRESUPUESTO', texto: 'Presupuesto', ayuda: 'Presupuesto aprobado por nombre' },
  { valor: 'FORMULA', texto: 'Fórmula', ayuda: 'Entre columnas' },
];
const DIMENSIONES: { clave: Dimension; texto: string }[] = [
  { clave: 'cc', texto: 'Centro de costo' }, { clave: 'usuaria', texto: 'Usuaria' }, { clave: 'puesto', texto: 'Puesto' },
  { clave: 'sede', texto: 'Sede' }, { clave: 'proyecto', texto: 'Proyecto' }, { clave: 'unidad', texto: 'Unidad de negocio' },
];
const CODIGO_VALIDO = /^[A-Za-z][A-Za-z0-9_]{0,29}$/;
const DEBOUNCE_MS = 600;

let secuencia = 0;
const uid = () => `u${++secuencia}`;

/** Filas del estado de resultados por grupos del PUC (clases 4, 5, 6 y 7). */
function filasEstadoResultados(): FilaDef[] {
  return [
    { tipo: 'TITULO', codigo: 'T_ING', etiqueta: 'Ingresos' },
    { tipo: 'CUENTAS', codigo: 'ING_OP', etiqueta: 'Ingresos operacionales', cuentas: ['41'], signo: -1, nivel: 1 },
    { tipo: 'CUENTAS', codigo: 'COSTOS', etiqueta: 'Costos de ventas y de prestación de servicios', cuentas: ['6', '7'], signo: 1, nivel: 1 },
    { tipo: 'FORMULA', codigo: 'UB', etiqueta: 'Utilidad bruta', formula: 'ING_OP-COSTOS', negrita: true },
    { tipo: 'CUENTAS', codigo: 'G_ADM', etiqueta: 'Gastos de administración', cuentas: ['51'], signo: 1, nivel: 1 },
    { tipo: 'CUENTAS', codigo: 'G_VEN', etiqueta: 'Gastos de ventas', cuentas: ['52'], signo: 1, nivel: 1 },
    { tipo: 'FORMULA', codigo: 'UO', etiqueta: 'Utilidad operacional', formula: 'UB-G_ADM-G_VEN', negrita: true },
    { tipo: 'CUENTAS', codigo: 'ING_NO', etiqueta: 'Ingresos no operacionales', cuentas: ['42'], signo: -1, nivel: 1 },
    { tipo: 'CUENTAS', codigo: 'G_NO', etiqueta: 'Gastos no operacionales', cuentas: ['53'], signo: 1, nivel: 1 },
    { tipo: 'FORMULA', codigo: 'UAI', etiqueta: 'Utilidad antes de impuestos', formula: 'UO+ING_NO-G_NO', negrita: true },
    { tipo: 'CUENTAS', codigo: 'IMP', etiqueta: 'Impuesto de renta', cuentas: ['54'], signo: 1, nivel: 1 },
    { tipo: 'FORMULA', codigo: 'UN', etiqueta: 'Utilidad neta', formula: 'UAI-IMP', negrita: true },
  ];
}

function colsMesVsAnterior(): ColDef[] {
  return [
    { tipo: 'MES', codigo: 'MES', etiqueta: 'Mes' },
    { tipo: 'MES', codigo: 'MES_AA', etiqueta: 'Mismo mes año anterior', anio_offset: -1 },
    { tipo: 'FORMULA', codigo: 'VAR', etiqueta: 'Variación', formula: 'MES-MES_AA' },
    { tipo: 'FORMULA', codigo: 'VARP', etiqueta: 'Var. %', formula: '(MES-MES_AA)/MES_AA*100', formato: 'PORCENTAJE' },
  ];
}

function colsAcumuladoVsPresupuesto(presupuesto: string): ColDef[] {
  return [
    { tipo: 'ACUMULADO', codigo: 'REAL', etiqueta: 'Real acumulado' },
    { tipo: 'PRESUPUESTO', codigo: 'PPTO', etiqueta: 'Presupuesto acumulado', presupuesto, acumulado: true },
    { tipo: 'FORMULA', codigo: 'DIF', etiqueta: 'Diferencia', formula: 'REAL-PPTO' },
    { tipo: 'FORMULA', codigo: 'EJEC', etiqueta: '% de ejecución', formula: 'REAL/PPTO*100', formato: 'PORCENTAJE' },
  ];
}

/** Referencias de una fórmula (códigos). */
function referencias(f: string | undefined): string[] {
  return (f ?? '').match(/[A-Za-z][A-Za-z0-9_]*/g) ?? [];
}

/**
 * Diseñador de reportes [§13.3]: reportes financieros definidos como dato (filas de cuentas, fórmulas y títulos ×
 * columnas de mes, acumulado, saldo, presupuesto y fórmulas), de la empresa o del grupo. Lista, vista del reporte con
 * drill-down al libro y CSV, y un diseñador con vista previa en vivo contra el servidor (valida códigos, referencias,
 * ciclos y sintaxis). Guardar crea una versión nueva; los del grupo solo los guarda un administrador.
 */
@Component({
  selector: 'app-fin-reportes-disenados',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, NgTemplateOutlet, SelectorCuenta],
  templateUrl: './reportes-disenados.html',
  styleUrls: ['../../styles/fin-comun.css', './reportes-disenados.css'],
})
export class ReportesDisenados {
  private api = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  readonly meses = MESES.slice(0, 12);
  readonly tiposFila = TIPOS_FILA;
  readonly tiposColumna = TIPOS_COLUMNA;
  readonly dimensiones = DIMENSIONES;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly anios = (() => { const a = new Date().getFullYear(); return [a + 1, a, a - 1, a - 2, a - 3]; })();

  readonly modo = signal<'lista' | 'ver' | 'disenar'>('lista');
  readonly anio = signal(this.ctx.anio());
  readonly periodo = signal(Math.min(this.ctx.periodo(), 12));
  readonly esAdmin = signal(false);

  // ── Lista ─────────────────────────────────────────────────────────────────
  readonly lista = signal<ReporteLista[]>([]);
  readonly cargandoLista = signal(true);
  readonly errorLista = signal<string | null>(null);
  readonly propios = computed(() => this.lista().filter(r => !this.delGrupo(r)));
  readonly delGrupoLista = computed(() => this.lista().filter(r => this.delGrupo(r)));

  // ── Reporte abierto ───────────────────────────────────────────────────────
  readonly reporte = signal<ReporteDetalle | null>(null);
  readonly resultado = signal<Resultado | null>(null);
  readonly cargandoResultado = signal(false);
  readonly errorResultado = signal<string | null>(null);
  private pedidoResultado?: Subscription;

  // ── Diseñador ─────────────────────────────────────────────────────────────
  /** Id del reporte que se edita (null = nuevo o copia). */
  readonly edId = signal<string | null>(null);
  readonly edGrupo = signal(false);
  readonly edNombre = signal('');
  readonly edDescripcion = signal('');
  readonly edCodigo = signal('');
  readonly edDelGrupo = signal(false);
  readonly edFilas = signal<FilaEd[]>([]);
  readonly edCols = signal<ColEd[]>([]);
  readonly edFiltros = signal<Partial<Record<Dimension, string>>>({});
  readonly nuevaCuenta = signal<Record<string, string | undefined>>({});
  readonly previa = signal<Resultado | null>(null);
  readonly previaError = signal<string | null>(null);
  readonly calculando = signal(false);
  readonly guardando = signal(false);
  readonly cambios = signal(false);
  readonly verAyuda = signal(false);
  readonly presupuestos = signal<string[]>([]);
  /** Última fórmula enfocada: los chips de códigos se insertan ahí. */
  private formulaActiva: { tipo: 'fila' | 'col'; uid: string } | null = null;
  private temporizador?: ReturnType<typeof setTimeout>;
  private pedidoPrevia?: Subscription;

  /** Definición limpia (sin claves locales ni campos vacíos), la que se manda al servidor. */
  readonly definicion = computed<Definicion>(() => {
    const filas = this.edFilas().map(({ _uid, ...f }) => {
      const out: FilaDef = { tipo: f.tipo, codigo: f.codigo.trim(), etiqueta: f.etiqueta.trim() || f.codigo.trim() };
      if (f.tipo === 'CUENTAS') { out.cuentas = f.cuentas ?? []; out.signo = f.signo === -1 ? -1 : 1; }
      if (f.tipo === 'FORMULA') out.formula = (f.formula ?? '').trim();
      if (f.nivel) out.nivel = f.nivel;
      if (f.negrita !== undefined && f.negrita !== (f.tipo !== 'CUENTAS')) out.negrita = f.negrita;
      return out;
    });
    const columnas = this.edCols().map(({ _uid, ...c }) => {
      const out: ColDef = { tipo: c.tipo, codigo: c.codigo.trim(), etiqueta: c.etiqueta.trim() || c.codigo.trim() };
      if (c.tipo !== 'FORMULA') {
        if (c.anio_offset) out.anio_offset = Number(c.anio_offset);
        if (c.periodo_offset) out.periodo_offset = Number(c.periodo_offset);
      }
      if (c.tipo === 'PRESUPUESTO') { out.presupuesto = (c.presupuesto ?? '').trim(); if (c.acumulado) out.acumulado = true; }
      if (c.tipo === 'FORMULA') out.formula = (c.formula ?? '').trim();
      if (c.formato === 'PORCENTAJE') out.formato = 'PORCENTAJE';
      return out;
    });
    const filtros: Partial<Record<Dimension, string>> = {};
    for (const [k, v] of Object.entries(this.edFiltros())) if (v && v.trim()) filtros[k as Dimension] = v.trim();
    return { filas, columnas, filtros };
  });
  readonly codigosFila = computed(() => this.edFilas().map(f => f.codigo.trim()).filter(Boolean));
  readonly codigosCol = computed(() => this.edCols().map(c => c.codigo.trim()).filter(Boolean));
  /** Avisos locales (antes de preguntar al servidor): códigos inválidos o repetidos y referencias desconocidas. */
  readonly avisosLocales = computed(() => {
    const out: string[] = [];
    const repetidos = (xs: string[]) => xs.filter((x, i) => xs.indexOf(x) !== i);
    for (const f of this.edFilas()) if (f.codigo && !CODIGO_VALIDO.test(f.codigo.trim())) out.push(`Fila «${f.codigo}»: el código empieza por letra y usa letras, dígitos o _`);
    for (const c of this.edCols()) if (c.codigo && !CODIGO_VALIDO.test(c.codigo.trim())) out.push(`Columna «${c.codigo}»: el código empieza por letra y usa letras, dígitos o _`);
    for (const r of new Set(repetidos(this.codigosFila()))) out.push(`Código de fila repetido: ${r}`);
    for (const r of new Set(repetidos(this.codigosCol()))) out.push(`Código de columna repetido: ${r}`);
    const fs = new Set(this.codigosFila()), cs = new Set(this.codigosCol());
    for (const f of this.edFilas()) if (f.tipo === 'FORMULA') for (const r of referencias(f.formula)) if (!fs.has(r)) out.push(`La fórmula de ${f.codigo || 'una fila'} usa «${r}», que no es una fila`);
    for (const c of this.edCols()) if (c.tipo === 'FORMULA') for (const r of referencias(c.formula)) if (!cs.has(r)) out.push(`La fórmula de ${c.codigo || 'una columna'} usa «${r}», que no es una columna`);
    return out;
  });
  /** El reporte que se edita es del grupo y el usuario no es administrador: solo puede guardarlo como propio. */
  readonly soloComoPropio = computed(() => this.edGrupo() && !this.esAdmin());

  constructor() {
    this.api.estado().pipe(catchError(() => of(null))).subscribe(e => this.esAdmin.set(!!(e?.['usuario'] as { es_admin?: boolean } | undefined)?.es_admin));

    // ?r=<id>&modo=ver|disenar · ?nuevo=1
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(qp => {
      const r = qp.get('r'), m = qp.get('modo'), nuevo = qp.get('nuevo');
      const a = Number(qp.get('anio')), p = Number(qp.get('periodo'));
      if (a >= 2000 && a <= 2100) this.anio.set(a);
      if (p >= 1 && p <= 12) this.periodo.set(p);
      if (nuevo && this.modo() !== 'disenar') this.nuevo(false);
      else if (r && r !== this.reporte()?.id) this.abrir(r, m === 'disenar' ? 'disenar' : 'ver', false);
      else if (r && m === 'disenar' && this.modo() !== 'disenar') { this.cargarEnDisenador(this.reporte()!, false); this.modo.set('disenar'); }
      else if (r && m !== 'disenar' && this.modo() === 'disenar' && !this.cambios()) this.modo.set('ver');
      else if (!r && !nuevo && this.modo() !== 'lista') this.volverSinUrl();
    });

    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => { if (empresa) { this.cargarLista(); this.cargarPresupuestos(); } });
    });

    // Vista del reporte: se ejecuta con el año y el mes.
    effect(() => {
      const r = this.reporte(), anio = this.anio(), periodo = this.periodo(), modo = this.modo();
      untracked(() => { if (r && modo === 'ver') this.ejecutar(r.id, anio, periodo); });
    });

    // Diseñador: vista previa en vivo con espera de 600 ms desde el último cambio.
    effect(() => {
      const def = this.definicion(), anio = this.anio(), periodo = this.periodo(), modo = this.modo(), locales = this.avisosLocales();
      untracked(() => {
        if (modo !== 'disenar') return;
        clearTimeout(this.temporizador);
        if (locales.length) { this.previaError.set(locales[0]); this.calculando.set(false); return; }
        this.calculando.set(true);
        this.temporizador = setTimeout(() => this.pedirPrevia(def, anio, periodo), DEBOUNCE_MS);
      });
    });
    this.destroyRef.onDestroy(() => { clearTimeout(this.temporizador); this.pedidoPrevia?.unsubscribe(); this.pedidoResultado?.unsubscribe(); });
  }

  // ── Lista ─────────────────────────────────────────────────────────────────
  cargarLista(): void {
    this.cargandoLista.set(true);
    this.errorLista.set(null);
    this.api.reportesDisenados().subscribe({
      next: l => { this.lista.set(l as ReporteLista[]); this.cargandoLista.set(false); },
      error: e => { this.lista.set([]); this.cargandoLista.set(false); this.errorLista.set(mensajeError(e, 'No se pudo leer la lista de reportes')); },
    });
  }

  private cargarPresupuestos(): void {
    this.api.presupuestos().pipe(catchError(() => of([]))).subscribe(ps => {
      const aprobados = (ps as { nombre: string; estado: string }[]).filter(p => p.estado === 'APROBADO').map(p => p.nombre);
      this.presupuestos.set([...new Set(aprobados)]);
    });
  }

  delGrupo(r: { del_grupo?: number | boolean; company_id?: string | null } | null): boolean {
    if (!r) return false;
    return r.del_grupo !== undefined ? !!r.del_grupo : r.company_id === null;
  }

  // ── Navegación ────────────────────────────────────────────────────────────
  private url(q: Record<string, string | number | null>): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: q, replaceUrl: false });
  }

  async abrir(id: string, modo: 'ver' | 'disenar' = 'ver', escribirUrl = true): Promise<void> {
    if (!(await this.puedeSalir())) return;
    try {
      const d = (await firstValueFrom(this.api.reporteDisenado(id))) as ReporteDetalle;
      this.reporte.set(d);
      this.resultado.set(null);
      if (modo === 'disenar') this.cargarEnDisenador(d, false);
      this.modo.set(modo);
      if (escribirUrl) this.url({ r: id, modo: modo === 'disenar' ? 'disenar' : null, anio: this.anio(), periodo: this.periodo() });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo abrir el reporte', text: mensajeError(e) });
      this.modo.set('lista');
    }
  }

  async volver(): Promise<void> {
    if (!(await this.puedeSalir())) return;
    this.volverSinUrl();
    this.url({});
    this.cargarLista();
  }

  private volverSinUrl(): void {
    this.modo.set('lista');
    this.reporte.set(null);
    this.resultado.set(null);
    this.cambios.set(false);
  }

  editar(): void {
    const d = this.reporte();
    if (!d) return;
    this.cargarEnDisenador(d, false);
    this.modo.set('disenar');
    this.url({ r: d.id, modo: 'disenar', anio: this.anio(), periodo: this.periodo() });
  }

  async duplicar(r: ReporteLista | ReporteDetalle): Promise<void> {
    if (!(await this.puedeSalir())) return;
    const d = 'definicion' in r ? r : ((await firstValueFrom(this.api.reporteDisenado(r.id))) as ReporteDetalle);
    this.reporte.set(null);
    this.cargarEnDisenador({ ...d, nombre: `Copia de ${d.nombre}` }, true);
    this.modo.set('disenar');
    this.url({ nuevo: 1, anio: this.anio(), periodo: this.periodo() });
  }

  async nuevo(escribirUrl = true): Promise<void> {
    if (escribirUrl && !(await this.puedeSalir())) return;
    this.reporte.set(null);
    this.edId.set(null);
    this.edGrupo.set(false);
    this.edNombre.set('');
    this.edDescripcion.set('');
    this.edCodigo.set('');
    this.edDelGrupo.set(false);
    this.edFilas.set(filasEstadoResultados().slice(0, 4).map(f => ({ ...f, _uid: uid() })));
    this.edCols.set([{ tipo: 'MES', codigo: 'MES', etiqueta: 'Mes', _uid: uid() }, { tipo: 'ACUMULADO', codigo: 'ACUM', etiqueta: 'Acumulado', _uid: uid() }]);
    this.edFiltros.set({});
    this.previa.set(null);
    this.cambios.set(false);
    this.modo.set('disenar');
    if (escribirUrl) this.url({ nuevo: 1, anio: this.anio(), periodo: this.periodo() });
  }

  private cargarEnDisenador(d: ReporteDetalle, copia: boolean): void {
    const def = d.definicion ?? { filas: [], columnas: [] };
    this.edId.set(copia ? null : d.id);
    this.edGrupo.set(!copia && this.delGrupo(d));
    this.edNombre.set(d.nombre ?? '');
    this.edDescripcion.set(d.descripcion ?? '');
    this.edCodigo.set(copia ? '' : d.codigo ?? '');
    this.edDelGrupo.set(false);
    this.edFilas.set((def.filas ?? []).map(f => ({ ...f, cuentas: [...(f.cuentas ?? [])], _uid: uid() })));
    this.edCols.set((def.columnas ?? []).map(c => ({ ...c, _uid: uid() })));
    this.edFiltros.set({ ...(def.filtros ?? {}) });
    this.previa.set(null);
    this.previaError.set(null);
    this.cambios.set(copia);
  }

  private async puedeSalir(): Promise<boolean> {
    if (this.modo() !== 'disenar' || !this.cambios()) return true;
    const r = await Swal.fire({ icon: 'warning', title: 'Hay cambios sin guardar', text: 'Si sale ahora se pierden.', showCancelButton: true,
      confirmButtonText: 'Salir sin guardar', cancelButtonText: 'Seguir editando' });
    return r.isConfirmed;
  }

  ponerAnio(v: string): void {
    this.anio.set(Number(v));
    if (this.modo() !== 'lista') void this.router.navigate([], { relativeTo: this.route, queryParams: { anio: this.anio() }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  ponerPeriodo(v: string): void {
    this.periodo.set(Number(v));
    if (this.modo() !== 'lista') void this.router.navigate([], { relativeTo: this.route, queryParams: { periodo: this.periodo() }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  // ── Ejecución y previa ────────────────────────────────────────────────────
  ejecutar(id: string, anio: number, periodo: number): void {
    this.pedidoResultado?.unsubscribe();
    this.cargandoResultado.set(true);
    this.errorResultado.set(null);
    this.pedidoResultado = this.api.reporteEjecutar(id, anio, periodo).subscribe({
      next: r => { this.resultado.set(r as Resultado); this.cargandoResultado.set(false); },
      error: e => { this.resultado.set(null); this.cargandoResultado.set(false); this.errorResultado.set(mensajeError(e, 'No se pudo ejecutar el reporte')); },
    });
  }

  private pedirPrevia(def: Definicion, anio: number, periodo: number): void {
    this.pedidoPrevia?.unsubscribe();
    this.calculando.set(true);
    this.pedidoPrevia = this.api.reportePrevia(def, anio, periodo).subscribe({
      next: r => { this.previa.set(r as Resultado); this.previaError.set(null); this.calculando.set(false); },
      error: e => { this.previaError.set(mensajeError(e, 'No se pudo calcular la vista previa')); this.calculando.set(false); },
    });
  }

  descargarCsv(): void {
    const r = this.reporte();
    if (!r) return;
    this.api.reporteCsv(r.id, this.anio(), this.periodo()).subscribe({
      next: b => {
        const url = URL.createObjectURL(b);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${(r.codigo || 'reporte').toLowerCase()}-${this.anio()}-${String(this.periodo()).padStart(2, '0')}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: e => void Swal.fire({ icon: 'error', title: 'No se pudo descargar', text: mensajeError(e) }),
    });
  }

  /** Drill-down de una celda de cuentas: movimientos del prefijo en el rango (panel) o el auxiliar para un saldo. */
  async drill(fila: Resultado['filas'][number], col: string): Promise<void> {
    const d = fila.drill?.[col];
    if (!d?.cuentas?.length) return;
    let cuenta = d.cuentas[0];
    if (d.cuentas.length > 1) {
      const r = await Swal.fire({
        titleText: fila.etiqueta, text: '¿Qué cuenta quiere ver?', input: 'select',
        inputOptions: Object.fromEntries(d.cuentas.map(c => [c, `Cuentas que empiezan por ${c}`])), inputValue: d.cuentas[0],
        showCancelButton: true, confirmButtonText: 'Ver movimientos', cancelButtonText: 'Cancelar',
      });
      if (!r.isConfirmed) return;
      cuenta = r.value as string;
    }
    const otros = Object.keys(d.filtros ?? {}).filter(k => k !== 'cc');
    const aviso = otros.length ? ` · sin filtrar por ${otros.join(', ')}` : '';
    if (d.desde) {
      const anio = Number(d.desde.substring(0, 4)), desde = Number(d.desde.substring(5, 7)), hasta = Number(d.hasta.substring(5, 7));
      const mismoAnio = Number(d.hasta.substring(0, 4)) === anio;
      if (mismoAnio) {
        this.panel.abrir({ tipo: 'movimientos', cuenta, anio, desde, hasta, cc: d.filtros?.['cc'] ?? null,
          titulo: `${cuenta} · ${fila.etiqueta} · ${fechaCorta(d.desde)}–${fechaCorta(d.hasta)}${aviso}` });
        return;
      }
    }
    // Saldo (desde el inicio) o rango que cruza años: el auxiliar con saldo inicial y movimientos.
    void this.router.navigate(['/dashboard/contabilidad/auxiliar'], { queryParams: { cuenta, desde: d.desde || `${d.hasta.substring(0, 4)}-01-01`, hasta: d.hasta } });
  }

  tieneDrill(fila: Resultado['filas'][number], col: string): boolean {
    return !!fila.drill?.[col]?.cuentas?.length;
  }

  // ── Guardar / archivar ────────────────────────────────────────────────────
  async guardar(comoPropio = false): Promise<void> {
    if (this.guardando()) return;
    const nombre = this.edNombre().trim();
    if (!nombre) { void Swal.fire({ icon: 'info', title: 'Falta el nombre', text: 'Póngale un nombre al reporte.' }); return; }
    if (this.avisosLocales().length) { void Swal.fire({ icon: 'warning', title: 'Revise la definición', text: this.avisosLocales()[0] }); return; }
    const nuevo = comoPropio || !this.edId();
    const r = await Swal.fire({
      icon: 'question', titleText: nuevo ? (comoPropio ? 'Guardar como reporte propio' : 'Guardar el reporte') : `Guardar versión nueva de «${nombre}»`,
      html: `<p style="font-size:14px;margin:0;text-align:left">${nuevo
        ? `Se crea el reporte <b>${escapar(comoPropio && this.edNombre() === this.reporte()?.nombre ? nombre + ' (propio)' : nombre)}</b>${this.edDelGrupo() && !comoPropio ? ' <b>para todo el grupo</b>' : ' de esta empresa'}.`
        : `Queda como versión ${(this.reporte()?.version ?? 0) + 1}${this.edGrupo() ? ' y aplica a todas las empresas del grupo' : ''}.`}</p>`,
      showCancelButton: true, confirmButtonText: 'Guardar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.guardando.set(true);
    try {
      const d = (await firstValueFrom(this.api.reporteGuardar({
        id: nuevo ? null : this.edId(),
        codigo: nuevo ? (this.edCodigo().trim() || null) : undefined,
        nombre: comoPropio && this.edNombre() === this.reporte()?.nombre ? `${nombre} (propio)` : nombre,
        descripcion: this.edDescripcion().trim() || null,
        definicion: this.definicion(),
        ...(nuevo && !comoPropio && this.edDelGrupo() && this.esAdmin() ? { del_grupo: true } : {}),
      }))) as ReporteDetalle;
      this.cambios.set(false);
      this.reporte.set(d);
      this.modo.set('ver');
      this.url({ r: d.id, anio: this.anio(), periodo: this.periodo() });
      this.cargarLista();
      void Swal.fire({ icon: 'success', title: `Versión ${d.version} guardada`, timer: 1500, showConfirmButton: false });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se guardó', text: mensajeError(e) });
    } finally {
      this.guardando.set(false);
    }
  }

  async archivar(r: ReporteLista | ReporteDetalle): Promise<void> {
    if (this.delGrupo(r) && !this.esAdmin()) return;
    const c = await Swal.fire({ icon: 'warning', titleText: `Archivar «${r.nombre}»`, text: 'Deja de aparecer en la lista; su definición se conserva.',
      showCancelButton: true, confirmButtonText: 'Archivar', cancelButtonText: 'Cancelar' });
    if (!c.isConfirmed) return;
    try {
      await firstValueFrom(this.api.reporteArchivar(r.id));
      if (this.reporte()?.id === r.id) { this.volverSinUrl(); this.url({}); }
      this.cargarLista();
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se archivó', text: mensajeError(e) });
    }
  }

  // ── Edición de filas ──────────────────────────────────────────────────────
  private tocar(): void { this.cambios.set(true); }

  cambiarFila(u: string, patch: Partial<FilaDef>): void {
    this.edFilas.update(fs => fs.map(f => (f._uid === u ? { ...f, ...patch } : f)));
    this.tocar();
  }

  agregarFila(tipo: TipoFila): void {
    const n = this.edFilas().length + 1;
    const base: FilaEd = { _uid: uid(), tipo, codigo: `${tipo === 'TITULO' ? 'T' : tipo === 'FORMULA' ? 'F' : 'R'}${n}`, etiqueta: '' };
    if (tipo === 'CUENTAS') Object.assign(base, { cuentas: [], signo: 1, nivel: 1 });
    if (tipo === 'FORMULA') Object.assign(base, { formula: '', negrita: true });
    this.edFilas.update(fs => [...fs, base]);
    this.tocar();
  }

  quitarFila(u: string): void {
    this.edFilas.update(fs => fs.filter(f => f._uid !== u));
    this.tocar();
  }

  moverFila(u: string, d: -1 | 1): void {
    this.edFilas.update(fs => {
      const i = fs.findIndex(f => f._uid === u), j = i + d;
      if (i < 0 || j < 0 || j >= fs.length) return fs;
      const c = [...fs];
      [c[i], c[j]] = [c[j], c[i]];
      return c;
    });
    this.tocar();
  }

  agregarCuenta(u: string, codigo: string | null | undefined): void {
    const c = (codigo ?? '').replace(/\D/g, '');
    if (!c) return;
    this.edFilas.update(fs => fs.map(f => (f._uid === u && !(f.cuentas ?? []).includes(c) ? { ...f, cuentas: [...(f.cuentas ?? []), c] } : f)));
    this.nuevaCuenta.update(m => ({ ...m, [u]: '' }));
    this.tocar();
  }

  /** Enter o coma en la caja de prefijos: agrega lo escrito (un prefijo del PUC, p. ej. 51). */
  teclaCuenta(u: string, ev: KeyboardEvent): void {
    if (ev.key !== 'Enter' && ev.key !== ',') return;
    const v = this.nuevaCuenta()[u] ?? '';
    if (/^\d{1,12}$/.test(v.trim())) { ev.preventDefault(); this.agregarCuenta(u, v); }
  }

  ponerNuevaCuenta(u: string, v: string): void {
    this.nuevaCuenta.update(m => ({ ...m, [u]: v }));
  }

  quitarCuenta(u: string, c: string): void {
    this.edFilas.update(fs => fs.map(f => (f._uid === u ? { ...f, cuentas: (f.cuentas ?? []).filter(x => x !== c) } : f)));
    this.tocar();
  }

  // ── Edición de columnas ───────────────────────────────────────────────────
  cambiarCol(u: string, patch: Partial<ColDef>): void {
    this.edCols.update(cs => cs.map(c => (c._uid === u ? { ...c, ...patch } : c)));
    this.tocar();
  }

  agregarCol(tipo: TipoColumna): void {
    const n = this.edCols().length + 1;
    const base: ColEd = { _uid: uid(), tipo, codigo: `C${n}`, etiqueta: '' };
    if (tipo === 'PRESUPUESTO') base.presupuesto = this.presupuestos()[0] ?? '';
    if (tipo === 'FORMULA') base.formula = '';
    this.edCols.update(cs => [...cs, base]);
    this.tocar();
  }

  quitarCol(u: string): void {
    this.edCols.update(cs => cs.filter(c => c._uid !== u));
    this.tocar();
  }

  moverCol(u: string, d: -1 | 1): void {
    this.edCols.update(cs => {
      const i = cs.findIndex(c => c._uid === u), j = i + d;
      if (i < 0 || j < 0 || j >= cs.length) return cs;
      const c = [...cs];
      [c[i], c[j]] = [c[j], c[i]];
      return c;
    });
    this.tocar();
  }

  ponerFiltro(k: Dimension, v: string): void {
    this.edFiltros.update(f => ({ ...f, [k]: v }));
    this.tocar();
  }

  // ── Plantillas y ayudas ───────────────────────────────────────────────────
  private async reemplazar(que: 'filas' | 'columnas'): Promise<boolean> {
    const hay = que === 'filas' ? this.edFilas().length : this.edCols().length;
    if (!hay) return true;
    const r = await Swal.fire({ icon: 'question', title: `Reemplazar las ${que}`, text: `La plantilla reemplaza las ${hay} ${que} actuales.`,
      showCancelButton: true, confirmButtonText: 'Reemplazar', cancelButtonText: 'Cancelar' });
    return r.isConfirmed;
  }

  async plantillaFilasER(): Promise<void> {
    if (!(await this.reemplazar('filas'))) return;
    this.edFilas.set(filasEstadoResultados().map(f => ({ ...f, _uid: uid() })));
    this.tocar();
  }

  async plantillaMesVsAnterior(): Promise<void> {
    if (!(await this.reemplazar('columnas'))) return;
    this.edCols.set(colsMesVsAnterior().map(c => ({ ...c, _uid: uid() })));
    this.tocar();
  }

  async plantillaVsPresupuesto(): Promise<void> {
    if (!(await this.reemplazar('columnas'))) return;
    let nombre = this.presupuestos()[0] ?? '';
    if (this.presupuestos().length > 1) {
      const r = await Swal.fire({ title: '¿Contra qué presupuesto?', input: 'select', inputOptions: Object.fromEntries(this.presupuestos().map(p => [p, p])),
        inputValue: nombre, showCancelButton: true, confirmButtonText: 'Usar', cancelButtonText: 'Cancelar' });
      if (!r.isConfirmed) return;
      nombre = r.value as string;
    }
    if (!nombre) void Swal.fire({ icon: 'info', title: 'Sin presupuestos aprobados', text: 'Escriba el nombre del presupuesto en la columna cuando lo aprueben.' });
    this.edCols.set(colsAcumuladoVsPresupuesto(nombre).map(c => ({ ...c, _uid: uid() })));
    this.tocar();
  }

  enfocarFormula(tipo: 'fila' | 'col', u: string): void {
    this.formulaActiva = { tipo, uid: u };
  }

  /** Inserta un código en la última fórmula enfocada del mismo tipo. */
  insertar(tipo: 'fila' | 'col', codigo: string): void {
    const f = this.formulaActiva;
    if (!f || f.tipo !== tipo) {
      void Swal.fire({ icon: 'info', title: 'Elija una fórmula', text: `Haga clic en la fórmula de una ${tipo === 'fila' ? 'fila' : 'columna'} y luego en el código.`, timer: 2200, showConfirmButton: false });
      return;
    }
    if (tipo === 'fila') { const x = this.edFilas().find(y => y._uid === f.uid); if (x) this.cambiarFila(f.uid, { formula: `${x.formula ?? ''}${codigo}` }); }
    else { const x = this.edCols().find(y => y._uid === f.uid); if (x) this.cambiarCol(f.uid, { formula: `${x.formula ?? ''}${codigo}` }); }
  }

  // ── Presentación ──────────────────────────────────────────────────────────
  /** Valor de una celda: moneda con la convención del módulo (negativos entre paréntesis) o % con coma decimal. */
  valor(v: number | null | undefined, formato: Formato): string {
    if (v === null || v === undefined) return '';
    if (formato === 'PORCENTAJE') {
      const n = Math.round(Number(v) * 100) / 100;
      const t = Math.abs(n).toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      return n < 0 ? `(${t} %)` : `${t} %`;
    }
    return cifra(Number(v));
  }

  negativo(v: number | null | undefined): boolean {
    return v !== null && v !== undefined && Number(v) < 0;
  }

  nombreMes(p: number): string {
    return this.meses[p - 1] ?? String(p);
  }

  textoTipoCol(t: string): string {
    return TIPOS_COLUMNA.find(x => x.valor === t)?.texto ?? t;
  }

  valorFiltro(k: Dimension): string {
    return this.edFiltros()[k] ?? '';
  }

  hayFiltros(r: Resultado): boolean {
    return Object.keys(r.filtros ?? {}).length > 0;
  }

  textoFiltros(r: Resultado): string {
    return Object.entries(r.filtros ?? {}).map(([k, v]) => `${DIMENSIONES.find(d => d.clave === k)?.texto ?? k} = ${v}`).join(' · ');
  }

  nFiltros(): number {
    return Object.values(this.edFiltros()).filter(v => v && v.trim()).length;
  }
}
