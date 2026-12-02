import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription, forkJoin } from 'rxjs';
import Swal from 'sweetalert2';
import { FinEscrituraDirective } from '../../components/escritura/fin-escritura.directive';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { FincoreSesionRol } from '../../core/sesion-rol.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { cifra, compacto, fechaCorta, fechaHora, hoyIso, pesos, sumar } from '../../core/formato';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';
import { SelectorTercero } from '../../components/selector-tercero/selector-tercero';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';
import { normalizar } from '../balance/exportar-excel';

// ── Contrato del backend (TesoreriaService) ──────────────────────────────────

interface CuentaBanco {
  id: string;
  banco_codigo: string | null;
  banco_nombre: string | null;
  banco_party_id: string | null;
  numero: string;
  tipo: string;
  moneda: string;
  cuenta_contable: string;
  exenta_gmf: boolean;
  activa: boolean;
  creado_en: string;
  saldo_libro: number;
  pendientes_extracto: number;
  ultimo_extracto: string | null;
}

interface LineaExtracto {
  id: string;
  statement_id: string;
  fecha: string;
  descripcion: string;
  referencia: string | null;
  valor: number;
  saldo: number | null;
  concepto: string | null;
  estado: 'PENDIENTE' | 'CONCILIADA';
  match_id: string | null;
}

interface LineaLibro {
  id: string;
  entry_id: string;
  numero: string | null;
  fecha: string;
  comprobante: string | null;
  descripcion: string | null;
  documento_ref: string | null;
  debito: number;
  credito: number;
  valor: number;
}

type TipoMatch = 'EXACTA' | 'DIFUSA' | 'MANUAL' | 'AJUSTE';

interface Conciliacion {
  id: string;
  tipo: TipoMatch;
  lineas_extracto: unknown;
  lineas_libro: unknown;
  diferencia: number;
  explicacion: string | null;
  creado_por: string | null;
  creado_en: string;
}

interface EstadoConciliacion {
  corte: string;
  /** Inicio de la conciliación: por defecto el primer extracto importado de la cuenta. */
  desde: string | null;
  saldo_libro: number;
  saldo_extracto: number | null;
  extracto_sin_libro: LineaExtracto[];
  libro_sin_extracto: LineaLibro[];
  conciliaciones: Conciliacion[];
}

interface ExtractoImportado {
  id: string;
  archivo_id: string | null;
  desde: string;
  hasta: string;
  saldo_inicial: number | null;
  saldo_final: number | null;
  lineas: number;
  conciliadas: number;
  pendientes: number;
  archivo_nombre: string | null;
  archivo_sha256: string | null;
  creado_en: string;
  creado_por: string | null;
}

interface Metricas { pendientes_antes: number; exactas: number; difusas: number; sin_pareja: number; porcentaje: number }

interface ResultadoImport { extracto_id: string; nuevas: number; repetidas: number; errores: string[]; desde: string; hasta: string; conciliacion: Metricas }

interface Banco { codigo: string; nombre: string; estado: string }

interface FormCuenta {
  bancoCodigo: string;
  numero: string;
  tipo: string;
  moneda: string;
  cuentaContable: string;
  bancoPartyId: string | null;
  exentaGmf: boolean;
  editando: boolean;
}

type Vista = 'conciliar' | 'hechas' | 'extracto' | 'importados';
type Signo = '' | '+' | '-';

const FORM_VACIO: FormCuenta = { bancoCodigo: '', numero: '', tipo: 'CORRIENTE', moneda: 'COP', cuentaContable: '', bancoPartyId: null, exentaGmf: false, editando: false };

const TIPOS_MATCH: Record<TipoMatch, { nombre: string; chip: string; ayuda: string }> = {
  EXACTA: { nombre: 'Exacta', chip: 'fin-chip fin-chip--ok', ayuda: 'Mismo valor y fecha dentro de la tolerancia, un solo candidato' },
  DIFUSA: { nombre: 'Difusa · revisar', chip: 'fin-chip fin-chip--warn', ayuda: 'Varios candidatos: se eligió el de fecha más cercana. Revísela.' },
  MANUAL: { nombre: 'Manual', chip: 'fin-chip fin-chip--info', ayuda: 'Elegida por una persona; las sumas coinciden' },
  AJUSTE: { nombre: 'Con diferencia', chip: 'fin-chip fin-chip--violeta', ayuda: 'Elegida por una persona con una diferencia explicada' },
};

/**
 * Tesorería y bancos [TES-*][§9.D]: cuentas bancarias propias, importación de extractos (CSV/Excel,
 * arrastrar y soltar) con conciliación automática, y la pantalla de conciliación dividida — extracto a
 * la izquierda, libro a la derecha — para conciliar a mano 1:1, 1:N o N:M con la diferencia explicada.
 */
@Component({
  selector: 'app-fin-tesoreria',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FinEscrituraDirective, NgTemplateOutlet, RouterLink, MatIconModule, MatTooltipModule, SelectorCuenta, SelectorTercero],
  templateUrl: './tesoreria.html',
  styleUrls: ['../../styles/fin-comun.css', './tesoreria.css'],
})
export class Tesoreria {
  readonly ctx = inject(FincoreContexto);
  private readonly sesionRol = inject(FincoreSesionRol);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private destroyRef = inject(DestroyRef);

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly compacto = compacto;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly tiposMatch = TIPOS_MATCH;

  private archivoInput = viewChild<ElementRef<HTMLInputElement>>('archivoInput');
  private route = inject(ActivatedRoute);
  /** Sección de conciliación (estado + pestañas) a la que lleva `?vista=conciliacion`. */
  private seccionConciliacion = viewChild<ElementRef<HTMLElement>>('seccionConciliacion');
  private irAConciliacion = false;
  private cuentaPedida: string | null = null;

  // ── Cuentas ────────────────────────────────────────────────────────────────
  readonly cuentas = signal<CuentaBanco[]>([]);
  readonly cargandoCuentas = signal(true);
  readonly errorCuentas = signal<string | null>(null);
  readonly selId = signal<string | null>(null);
  readonly seleccionada = computed(() => this.cuentas().find(c => c.id === this.selId()) ?? null);

  readonly bancos = signal<Banco[]>([]);
  readonly formAbierto = signal(false);
  readonly form = signal<FormCuenta>({ ...FORM_VACIO });
  readonly guardando = signal(false);
  readonly etiquetaBanco = signal<string | null>(null);

  // ── Cuenta seleccionada ────────────────────────────────────────────────────
  readonly vista = signal<Vista>('conciliar');
  readonly extracto = signal<LineaExtracto[]>([]);
  readonly libro = signal<LineaLibro[]>([]);
  readonly estado = signal<EstadoConciliacion | null>(null);
  readonly cargandoCuenta = signal(false);
  readonly errorCuenta = signal<string | null>(null);

  readonly desde = signal('');
  /** Inicio de la conciliación elegido a mano ('' = el del servidor: primer extracto importado). */
  readonly conciliacionDesde = signal('');
  readonly extractos = signal<ExtractoImportado[]>([]);
  readonly hasta = signal('');
  readonly textoExt = signal('');
  readonly textoLib = signal('');
  readonly signoExt = signal<Signo>('');
  readonly signoLib = signal<Signo>('');
  readonly soloCandidatos = signal(false);
  readonly marcadosExt = signal<Set<string>>(new Set());
  readonly marcadosLib = signal<Set<string>>(new Set());
  readonly tolerancia = signal(3);
  readonly filtroTipo = signal<TipoMatch | ''>('');

  readonly trabajando = signal(false);
  readonly importando = signal(false);
  readonly arrastrando = signal(false);
  readonly resultadoImport = signal<ResultadoImport | null>(null);
  readonly resultadoAuto = signal<Metricas | null>(null);
  private peticion?: Subscription;

  // ── Derivados ──────────────────────────────────────────────────────────────
  readonly totalesCuentas = computed(() => ({
    saldo: sumar(this.cuentas().map(c => c.saldo_libro)),
    pendientes: this.cuentas().reduce((a, c) => a + Number(c.pendientes_extracto ?? 0), 0),
  }));

  private extPorId = computed(() => new Map(this.extracto().map(l => [l.id, l])));

  readonly avance = computed(() => {
    const ls = this.extracto();
    const conc = ls.filter(l => l.estado === 'CONCILIADA').length;
    return { total: ls.length, conciliadas: conc, pendientes: ls.length - conc, pct: ls.length ? (conc / ls.length) * 100 : 0 };
  });

  readonly extPendientes = computed(() => {
    const d = this.desde(), h = this.hasta(), q = normalizar(this.textoExt()), s = this.signoExt();
    return this.extracto().filter(l => l.estado === 'PENDIENTE'
      && (!d || l.fecha >= d) && (!h || l.fecha <= h)
      && (!s || (s === '+' ? l.valor > 0 : l.valor < 0))
      && (!q || normalizar(`${l.descripcion} ${l.referencia ?? ''} ${l.concepto ?? ''} ${l.valor}`).includes(q)));
  });

  /** Valores (en centavos) de lo marcado en el extracto: el libro resalta los candidatos de igual valor. */
  private valoresMarcados = computed(() => {
    const m = this.marcadosExt(), idx = this.extPorId();
    const s = new Set<number>();
    for (const id of m) { const l = idx.get(id); if (l) s.add(centavos(l.valor)); }
    const suma = centavos(sumar([...m].map(id => idx.get(id)?.valor ?? 0)));
    if (m.size > 1) s.add(suma);
    return s;
  });

  readonly libFiltrado = computed(() => {
    const q = normalizar(this.textoLib()), s = this.signoLib(), cand = this.soloCandidatos() ? this.valoresMarcados() : null;
    return this.libro().filter(l => (!s || (s === '+' ? l.valor > 0 : l.valor < 0))
      && (!q || normalizar(`${l.numero ?? ''} ${l.descripcion ?? ''} ${l.comprobante ?? ''} ${l.documento_ref ?? ''} ${l.valor}`).includes(q))
      && (!cand || cand.size === 0 || cand.has(centavos(l.valor))));
  });

  readonly seleccion = computed(() => {
    const idxE = this.extPorId();
    const idxL = new Map(this.libro().map(l => [l.id, l]));
    const ext = sumar([...this.marcadosExt()].map(id => idxE.get(id)?.valor ?? 0));
    const lib = sumar([...this.marcadosLib()].map(id => idxL.get(id)?.valor ?? 0));
    return { ext, lib, dif: sumar([ext, -lib]), nExt: this.marcadosExt().size, nLib: this.marcadosLib().size };
  });

  readonly totalesVisibles = computed(() => ({
    ext: sumar(this.extPendientes().map(l => l.valor)),
    lib: sumar(this.libFiltrado().map(l => l.valor)),
  }));

  readonly resumenEstado = computed(() => {
    const e = this.estado();
    if (!e) return null;
    const sExt = sumar(e.extracto_sin_libro.map(l => l.valor));
    const sLib = sumar(e.libro_sin_extracto.map(l => l.valor));
    const libro = Number(e.saldo_libro ?? 0);
    const banco = e.saldo_extracto === null || e.saldo_extracto === undefined ? null : Number(e.saldo_extracto);
    const sinExplicar = banco === null ? null : sumar([banco, sLib, -libro, -sExt]);
    return {
      libro, banco, dif: banco === null ? null : sumar([libro, -banco]), sExt, sLib, sinExplicar,
      nExt: e.extracto_sin_libro.length, nLib: e.libro_sin_extracto.length,
      cargos: e.extracto_sin_libro.filter(l => l.valor < 0 && (l.concepto ?? '').includes(':')).length,
    };
  });

  readonly conciliaciones = computed(() => {
    const t = this.filtroTipo();
    return (this.estado()?.conciliaciones ?? []).filter(c => !t || c.tipo === t);
  });

  readonly conteoTipos = computed(() => {
    const c: Record<TipoMatch, number> = { EXACTA: 0, DIFUSA: 0, MANUAL: 0, AJUSTE: 0 };
    for (const m of this.estado()?.conciliaciones ?? []) c[m.tipo] = (c[m.tipo] ?? 0) + 1;
    return c;
  });

  readonly extractoOrdenado = computed(() => [...this.extracto()].sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0)));

  constructor() {
    // Rango de trabajo = período del contexto (hasta hoy si es el mes en curso).
    effect(() => {
      const r = this.ctx.rangoPeriodo();
      untracked(() => {
        const hoy = hoyIso();
        this.desde.set(r.desde);
        this.hasta.set(hoy >= r.desde && hoy <= r.hasta ? hoy : r.hasta);
        if (this.selId()) this.cargarCuenta();
      });
    });

    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        if (!empresa) return;
        this.selId.set(null);
        this.resultadoImport.set(null);
        this.resultadoAuto.set(null);
        this.cargarCuentas();
      });
    });

    // ?vista=conciliacion|hechas|extracto|importados (y ?cuenta=<id>): «Mis pendientes» enlaza así.
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const v = (q.get('vista') ?? '').toLowerCase();
      const vista: Vista | null = v === 'conciliacion' || v === 'conciliar' ? 'conciliar' : v === 'hechas' || v === 'conciliaciones' ? 'hechas'
        : v === 'extracto' ? 'extracto' : v === 'importados' || v === 'extractos' ? 'importados' : null;
      const cuenta = q.get('cuenta');
      if (cuenta && this.cuentas().some(c => c.id === cuenta)) this.elegirCuenta(cuenta);
      else if (cuenta) this.cuentaPedida = cuenta;
      if (vista) { this.vista.set(vista); this.irAConciliacion = true; }
    });
    effect(() => {
      const el = this.seccionConciliacion();
      const cargando = this.cargandoCuenta();
      untracked(() => {
        if (!this.irAConciliacion || !el || cargando) return;
        this.irAConciliacion = false;
        setTimeout(() => el.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
      });
    });

    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());
  }

  // ── Carga ──────────────────────────────────────────────────────────────────

  cargarCuentas(seleccionar?: string): void {
    this.cargandoCuentas.set(true);
    this.errorCuentas.set(null);
    this.api.bancos().subscribe({
      next: cs => {
        const lista = (cs as unknown as CuentaBanco[]).map(c => ({ ...c, saldo_libro: Number(c.saldo_libro ?? 0), pendientes_extracto: Number(c.pendientes_extracto ?? 0) }));
        this.cuentas.set(lista);
        this.cargandoCuentas.set(false);
        const id = seleccionar ?? this.cuentaPedida ?? this.selId();
        this.cuentaPedida = null;
        const elegida = lista.find(c => c.id === id) ?? lista.find(c => c.activa) ?? lista[0] ?? null;
        if (elegida && elegida.id !== this.selId()) this.elegirCuenta(elegida.id);
        else if (!elegida) this.selId.set(null);
      },
      error: e => { this.errorCuentas.set(mensajeError(e, 'No se pudieron cargar las cuentas bancarias')); this.cargandoCuentas.set(false); },
    });
  }

  elegirCuenta(id: string): void {
    if (id === this.selId()) return;
    this.selId.set(id);
    this.marcadosExt.set(new Set());
    this.marcadosLib.set(new Set());
    this.resultadoImport.set(null);
    this.resultadoAuto.set(null);
    this.conciliacionDesde.set('');
    this.cargarCuenta();
  }

  /** Extracto (todo), libro pendiente en el rango y estado de la conciliación al corte. */
  cargarCuenta(): void {
    const id = this.selId();
    if (!id) return;
    this.peticion?.unsubscribe();
    this.cargandoCuenta.set(true);
    this.errorCuenta.set(null);
    const corte = this.hasta() || hoyIso();
    this.peticion = forkJoin({
      extracto: this.api.extracto(id, {}),
      libro: this.api.libroBanco(id, { desde: this.desde() || null, hasta: this.hasta() || null }),
      estado: this.api.estadoConciliacion(id, corte, this.conciliacionDesde() || undefined),
      extractos: this.api.extractosImportados(id),
    }).subscribe({
      next: r => {
        this.extracto.set((r.extracto as unknown as LineaExtracto[]).map(l => ({ ...l, valor: Number(l.valor), saldo: l.saldo === null ? null : Number(l.saldo) })));
        this.libro.set((r.libro as unknown as LineaLibro[]).map(l => ({ ...l, valor: Number(l.valor), debito: Number(l.debito), credito: Number(l.credito) })));
        this.estado.set(r.estado as unknown as EstadoConciliacion);
        this.extractos.set((r.extractos as unknown as ExtractoImportado[]).map(x => ({
          ...x, lineas: Number(x.lineas ?? 0), conciliadas: Number(x.conciliadas ?? 0), pendientes: Number(x.pendientes ?? 0),
          saldo_inicial: x.saldo_inicial === null || x.saldo_inicial === undefined ? null : Number(x.saldo_inicial),
          saldo_final: x.saldo_final === null || x.saldo_final === undefined ? null : Number(x.saldo_final),
        })));
        // Lo marcado que ya no está pendiente se desmarca.
        const ext = new Set(this.extracto().filter(l => l.estado === 'PENDIENTE').map(l => l.id));
        const lib = new Set(this.libro().map(l => l.id));
        this.marcadosExt.update(s => new Set([...s].filter(x => ext.has(x))));
        this.marcadosLib.update(s => new Set([...s].filter(x => lib.has(x))));
        this.cargandoCuenta.set(false);
      },
      error: e => { this.errorCuenta.set(mensajeError(e, 'No se pudo cargar la conciliación')); this.cargandoCuenta.set(false); },
    });
  }

  /** Tras conciliar/deshacer/importar: la cuenta y sus tarjetas (saldo y pendientes) se refrescan. */
  private refrescar(): void {
    this.cargarCuenta();
    this.api.bancos().subscribe({
      next: cs => this.cuentas.set((cs as unknown as CuentaBanco[]).map(c => ({ ...c, saldo_libro: Number(c.saldo_libro ?? 0), pendientes_extracto: Number(c.pendientes_extracto ?? 0) }))),
      error: () => {},
    });
  }

  /** Cambia el inicio de la conciliación ('' vuelve al primer extracto importado). */
  cambiarConciliacionDesde(v: string): void {
    if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
    this.conciliacionDesde.set(v);
    this.cargarCuenta();
  }

  /** Lleva la pantalla dividida al período de un extracto importado. */
  trabajarExtracto(x: ExtractoImportado): void {
    this.desde.set(x.desde);
    this.hasta.set(x.hasta);
    this.vista.set('conciliar');
    this.cargarCuenta();
  }

  descargarExtracto(x: ExtractoImportado, ev?: Event): void {
    ev?.stopPropagation();
    if (!x.archivo_id) return;
    this.api.archivoOriginal(x.archivo_id).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = x.archivo_nombre || `extracto-${x.desde}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: e => void Swal.fire({ icon: 'error', title: 'No se pudo descargar el extracto', text: mensajeError(e) }),
    });
  }

  copiar(texto: string | null | undefined, que: string, ev?: Event): void {
    ev?.stopPropagation();
    if (!texto) return;
    navigator.clipboard?.writeText(texto).then(
      () => void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', title: `${que} copiado`, timer: 1400, showConfirmButton: false }),
      () => {},
    );
  }

  corto(s: string | null | undefined, n = 10): string {
    if (!s) return '—';
    return s.length > n * 2 ? `${s.substring(0, n)}…${s.substring(s.length - 6)}` : s;
  }

  cambiarRango(campo: 'desde' | 'hasta', v: string): void {
    if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
    (campo === 'desde' ? this.desde : this.hasta).set(v);
    this.cargarCuenta();
  }

  todoElRango(): void {
    this.desde.set('');
    this.hasta.set('');
    this.cargarCuenta();
  }

  // ── Marcar ─────────────────────────────────────────────────────────────────

  alternarExt(id: string): void {
    this.marcadosExt.update(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }

  alternarLib(id: string): void {
    this.marcadosLib.update(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }

  marcarTodosExt(v: boolean): void {
    this.marcadosExt.set(v ? new Set(this.extPendientes().map(l => l.id)) : new Set());
  }

  marcarTodosLib(v: boolean): void {
    this.marcadosLib.set(v ? new Set(this.libFiltrado().map(l => l.id)) : new Set());
  }

  limpiarMarcas(): void {
    this.marcadosExt.set(new Set());
    this.marcadosLib.set(new Set());
  }

  esCandidato(l: LineaLibro): boolean {
    const v = this.valoresMarcados();
    return v.size > 0 && v.has(centavos(l.valor));
  }

  teclaFila(ev: KeyboardEvent, lado: 'ext' | 'lib', id: string): void {
    if (ev.key === ' ' || ev.key === 'Enter') { ev.preventDefault(); if (lado === 'ext') this.alternarExt(id); else this.alternarLib(id); }
  }

  // ── Conciliar ──────────────────────────────────────────────────────────────

  async conciliar(): Promise<void> {
    const c = this.seleccionada();
    const s = this.seleccion();
    if (!c || !s.nExt || !s.nLib || this.trabajando()) return;
    let explicacion: string | undefined;
    if (Math.round(s.dif * 100) !== 0) {
      const r = await Swal.fire({
        title: 'Las sumas no coinciden',
        html: `<div style="text-align:left;font-size:14px;line-height:1.6">
          Extracto (${s.nExt}): <b>${pesos(s.ext)}</b><br>Libro (${s.nLib}): <b>${pesos(s.lib)}</b><br>
          Diferencia: <b style="color:#B91C1C">${pesos(s.dif)}</b>
          <p style="margin:8px 0 0;opacity:.8;font-size:13px">Puede conciliar con la diferencia explicada (queda como «Con diferencia» en la bitácora) o volver y ajustar la selección.</p></div>`,
        input: 'textarea', inputLabel: 'Explicación de la diferencia', inputPlaceholder: 'Ej.: comisión descontada por el banco en la misma consignación',
        showCancelButton: true, confirmButtonText: 'Conciliar con diferencia', cancelButtonText: 'Ajustar selección',
        inputValidator: v => (!v?.trim() ? 'Explique la diferencia' : null),
      });
      if (!r.isConfirmed) return;
      explicacion = String(r.value).trim();
    }
    this.trabajando.set(true);
    this.api.conciliarManual(c.id, [...this.marcadosExt()], [...this.marcadosLib()], explicacion).subscribe({
      next: () => {
        this.trabajando.set(false);
        this.limpiarMarcas();
        this.ctx.avisarCambios();
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2000, showConfirmButton: false,
          title: `Conciliadas ${s.nExt} del extracto con ${s.nLib} del libro` });
        this.refrescar();
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo conciliar', text: mensajeError(e) }); },
    });
  }

  conciliarAuto(): void {
    const c = this.seleccionada();
    if (!c || this.trabajando()) return;
    const tol = Math.max(0, Math.min(30, Math.round(Number(this.tolerancia()) || 0)));
    this.trabajando.set(true);
    this.api.conciliarAuto(c.id, tol).subscribe({
      next: m => {
        this.trabajando.set(false);
        const met = m as unknown as Metricas;
        this.resultadoAuto.set(met);
        if (met.exactas + met.difusas > 0) this.ctx.avisarCambios();
        this.refrescar();
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo conciliar automáticamente', text: mensajeError(e) }); },
    });
  }

  async deshacer(m: Conciliacion): Promise<void> {
    if (this.trabajando()) return;
    const ext = this.lineasExt(m);
    const r = await Swal.fire({
      title: 'Deshacer la conciliación',
      html: `<div style="text-align:left;font-size:13.5px;line-height:1.5">${escapar(TIPOS_MATCH[m.tipo]?.nombre ?? m.tipo)} del ${escapar(fechaHora(m.creado_en))}.<br>
        ${ext.map(l => `${escapar(fechaCorta(l.fecha))} · ${escapar(l.descripcion)} · <b>${pesos(l.valor)}</b>`).join('<br>')}
        <p style="margin:8px 0 0;opacity:.8">Las líneas vuelven a quedar pendientes de ambos lados. Queda en la bitácora.</p></div>`,
      icon: 'warning', showCancelButton: true, confirmButtonText: 'Deshacer', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(true);
    this.api.deshacerConciliacion(m.id).subscribe({
      next: () => {
        this.trabajando.set(false);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', title: 'Conciliación deshecha', timer: 1800, showConfirmButton: false });
        this.refrescar();
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo deshacer', text: mensajeError(e) }); },
    });
  }

  proponerCargos(): void {
    const c = this.seleccionada();
    if (!c || this.trabajando()) return;
    this.trabajando.set(true);
    this.api.proponerCargos(c.id).subscribe({
      next: r => {
        this.trabajando.set(false);
        if (r['propuesto']) {
          this.ctx.avisarCambios();
          this.panel.abrir({ tipo: 'comprobante', id: String(r['comprobante_id']), titulo: 'Cargos bancarios (borrador)' });
          void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 3200, showConfirmButton: false,
            title: `Borrador con ${r['lineas']} cargos por ${pesos(Number(r['total'] ?? 0))}: revíselo y contabilícelo` });
        } else {
          void Swal.fire({ icon: 'info', title: 'Nada que proponer', text: String(r['mensaje'] ?? 'No hay cargos bancarios homologados sin registrar.') });
        }
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo proponer el comprobante', text: mensajeError(e) }); },
    });
  }

  // ── Importar extracto ──────────────────────────────────────────────────────

  elegirArchivo(): void {
    this.archivoInput()?.nativeElement.click();
  }

  alElegir(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (f) this.importar(f);
  }

  alArrastrar(ev: DragEvent): void {
    if (!this.seleccionada() || !ev.dataTransfer?.types?.includes('Files')) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = 'copy';
    this.arrastrando.set(true);
  }

  alSalirArrastre(ev: DragEvent): void {
    const actual = ev.currentTarget as HTMLElement, hacia = ev.relatedTarget as Node | null;
    if (!hacia || !actual.contains(hacia)) this.arrastrando.set(false);
  }

  alSoltar(ev: DragEvent): void {
    ev.preventDefault();
    this.arrastrando.set(false);
    const archivos = Array.from(ev.dataTransfer?.files ?? []);
    if (archivos.length > 1) void Swal.fire({ toast: true, position: 'bottom-end', icon: 'info', timer: 2500, showConfirmButton: false, title: 'Se importa un extracto a la vez: el primero' });
    if (archivos[0]) this.importar(archivos[0]);
  }

  private importar(archivo: File): void {
    if (this.sesionRol.soloLectura()) return; // el arrastre no pasa por el botón
    const c = this.seleccionada();
    if (!c) return;
    if (!/\.(csv|txt|xlsx|xls)$/i.test(archivo.name)) {
      void Swal.fire({ icon: 'info', title: 'Formato no soportado', text: 'El extracto debe ser CSV o Excel (.csv, .txt, .xlsx, .xls) con columnas de fecha, descripción y valor (o débito/crédito).' });
      return;
    }
    this.importando.set(true);
    this.resultadoImport.set(null);
    this.resultadoAuto.set(null);
    this.api.importarExtracto(c.id, archivo).subscribe({
      next: r => {
        this.importando.set(false);
        this.resultadoImport.set(r as unknown as ResultadoImport);
        this.ctx.avisarCambios();
        this.vista.set('conciliar');
        this.refrescar();
      },
      error: e => { this.importando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo importar el extracto', text: mensajeError(e) }); },
    });
  }

  // ── Crear / editar cuenta ──────────────────────────────────────────────────

  abrirFormulario(c?: CuentaBanco): void {
    if (!this.bancos().length) {
      this.api.catalogo('banco').subscribe({ next: bs => this.bancos.set(bs.map(b => ({ codigo: b.codigo, nombre: b.nombre, estado: b.estado }))), error: () => {} });
    }
    this.form.set(c ? {
      bancoCodigo: c.banco_codigo ?? '', numero: c.numero, tipo: c.tipo, moneda: c.moneda, cuentaContable: c.cuenta_contable,
      bancoPartyId: c.banco_party_id, exentaGmf: !!c.exenta_gmf, editando: true,
    } : { ...FORM_VACIO });
    this.etiquetaBanco.set(c?.banco_party_id ? (c.banco_nombre ?? null) : null);
    this.formAbierto.set(true);
  }

  cerrarFormulario(): void {
    this.formAbierto.set(false);
  }

  cambiarForm(cambio: Partial<FormCuenta>): void {
    this.form.update(f => ({ ...f, ...cambio }));
  }

  readonly faltantes = computed(() => {
    const f = this.form();
    const out: string[] = [];
    if (!f.bancoCodigo) out.push('banco');
    if (!f.numero.trim()) out.push('número');
    if (!f.cuentaContable) out.push('cuenta contable');
    return out;
  });

  guardarCuenta(): void {
    const f = this.form();
    if (this.faltantes().length || this.guardando()) return;
    const banco = this.bancos().find(b => b.codigo === f.bancoCodigo);
    this.guardando.set(true);
    this.api.guardarBanco({
      banco_codigo: f.bancoCodigo, banco_nombre: banco?.nombre ?? this.seleccionada()?.banco_nombre ?? f.bancoCodigo, banco_party_id: f.bancoPartyId,
      numero: f.numero.trim(), tipo: f.tipo, moneda: f.moneda, cuenta_contable: f.cuentaContable, exenta_gmf: f.exentaGmf,
    }).subscribe({
      next: r => {
        this.guardando.set(false);
        this.formAbierto.set(false);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2000, showConfirmButton: false, title: f.editando ? 'Cuenta actualizada' : 'Cuenta bancaria creada' });
        const id = String(r['id'] ?? '');
        if (id && id !== this.selId()) { this.selId.set(null); this.cargarCuentas(id); } else { this.cargarCuentas(); this.cargarCuenta(); }
      },
      error: e => { this.guardando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo guardar la cuenta', text: mensajeError(e) }); },
    });
  }

  // ── Drill-down ─────────────────────────────────────────────────────────────

  verComprobante(l: LineaLibro, ev?: Event): void {
    ev?.stopPropagation();
    this.panel.abrir({ tipo: 'comprobante', id: l.entry_id, titulo: l.numero ?? 'Comprobante' });
  }

  verCuentaContable(codigo: string | null | undefined, ev?: Event): void {
    ev?.stopPropagation();
    if (codigo) this.panel.abrir({ tipo: 'cuenta', codigo });
  }

  verBanco(c: CuentaBanco, ev?: Event): void {
    ev?.stopPropagation();
    if (c.banco_party_id) this.panel.abrir({ tipo: 'tercero', id: c.banco_party_id, titulo: c.banco_nombre ?? 'Banco' });
  }

  // ── Presentación ───────────────────────────────────────────────────────────

  /** «GMF:530595» → { etiqueta: 'GMF', cuenta: '530595' }; «CONSIGNACION» → sin cuenta; null → sin homologar. */
  concepto(c: string | null): { etiqueta: string; cuenta: string | null; tono: string } {
    if (!c) return { etiqueta: 'Sin homologar', cuenta: null, tono: 'fin-chip fin-chip--warn' };
    const [et, cuenta] = c.split(':', 2);
    // «RECAUDO_PSE» → «Recaudo PSE»; las siglas cortas (GMF, PSE, ACH) se dejan en mayúscula.
    const legible = et.split(/[_\s]+/).map((p, i) => (p.length <= 3 ? p.toUpperCase() : i === 0 ? p.charAt(0) + p.slice(1).toLowerCase() : p.toLowerCase())).join(' ');
    return cuenta ? { etiqueta: legible, cuenta, tono: 'fin-chip fin-chip--violeta' } : { etiqueta: legible, cuenta: null, tono: 'fin-chip fin-chip--info' };
  }

  lineasExt(m: Conciliacion): LineaExtracto[] {
    const idx = this.extPorId();
    return ids(m.lineas_extracto).map(id => idx.get(id)).filter((l): l is LineaExtracto => !!l);
  }

  sumaExt(ls: LineaExtracto[]): number {
    return sumar(ls.map(l => l.valor));
  }

  nLibro(m: Conciliacion): number {
    return ids(m.lineas_libro).length;
  }

  numeroCuenta(n: string): string {
    return n.length > 6 ? `•••• ${n.replace(/\D/g, '').slice(-4) || n.slice(-4)}` : n;
  }

  tipoCuenta(t: string): string {
    return t === 'AHORROS' ? 'Ahorros' : t === 'CORRIENTE' ? 'Corriente' : t;
  }

  pct(v: number): string {
    return `${(Math.round(Number(v) * 10) / 10).toString().replace('.', ',')} %`;
  }
}

function centavos(v: number): number {
  return Math.round(Number(v ?? 0) * 100);
}

/** lineas_extracto / lineas_libro llegan como texto JSON (["id", …]). */
function ids(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === 'string' && v.trim()) {
    try { const x = JSON.parse(v); return Array.isArray(x) ? x.map(String) : []; } catch { return []; }
  }
  return [];
}
