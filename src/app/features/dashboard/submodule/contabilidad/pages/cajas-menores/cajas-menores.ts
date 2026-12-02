import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Observable, Subscription, forkJoin, of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { Cuenta } from '../../core/fincore.models';
import { cifra, compacto, fechaCorta, fechaHora, hoyIso, leerMonto, pesos, sumar } from '../../core/formato';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';
import { SelectorTercero } from '../../components/selector-tercero/selector-tercero';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';

type Pestana = 'gastos' | 'reembolsos' | 'arqueos';
type EstadoGasto = 'REGISTRADO' | 'INCLUIDO' | 'REEMBOLSADO' | 'RECHAZADO' | 'REINTEGRADO';
type EstadoReembolso = 'EN_APROBACION' | 'APROBADO' | 'CONTABILIZADO' | 'RECHAZADO';

interface ReembolsoCorto { id: string; numero: string; estado: EstadoReembolso; total: number }
interface Caja {
  id: string; nombre: string; fondo: number; tope_gasto: number | null; sede: string | null; cc: string | null; estado: string; cuenta_contable: string;
  custodio: string; disponible: number; usado_pct: number | null; gastos_sin_reembolso: number; sin_soporte: number; reembolso_en_curso: ReembolsoCorto | null;
  /** Gastos rechazados que el custodio aún no devuelve (bajan el disponible hasta el reintegro). */
  por_reintegrar: number; por_reintegrar_valor: number;
}
interface Gasto {
  id: string; fecha: string; tercero_id: string | null; tercero: string | null; concepto: string; cuenta_gasto: string; cc: string | null; valor: number;
  soporte_ref: string | null; archivo_id: string | null; estado: EstadoGasto; motivo: string | null; reembolso_id: string | null; registrado_por: string | null;
  reintegrado_en?: string | null; reintegro_nota?: string | null;
}
interface Reembolso {
  id: string; numero: string; estado: EstadoReembolso; total: number; gastos: number; solicitado_por: string | null; aprobado_por: string | null;
  entry_id: string | null; creado_en: string | null; caja?: string; detalle_gastos?: Gasto[]; puedo_aprobar?: boolean; solicitado_por_ref?: string | null;
  motivo?: string | null;
}
interface Arqueo { id: string; fecha: string; esperado: number; contado: number; diferencia: number; observacion: string | null; realizado_por: string | null }
interface DetalleCaja extends Caja { custodio_id: string; constitucion_entry_id: string | null; gastos: Gasto[]; reembolsos: Reembolso[]; arqueos: Arqueo[] }
interface Banco { id: string; nombre: string; cuenta_contable: string; numero: string | null }
interface ValorDim { codigo: string; nombre: string }

interface FormCaja {
  nombre: string; custodioId: string | null; cuenta: string; fondo: string; tope: string; sede: string; cc: string;
  constituir: boolean; banco: string; fecha: string;
}
interface FormGasto {
  fecha: string; valor: string; concepto: string; cuenta: string; cuentaNombre: string | null; terceroId: string | null; soporteRef: string; cc: string;
  archivo: File | null; vistaPrevia: string | null;
}

const CUENTAS_SUGERIDAS = ['519525', '519530', '519595', '513595', '513535', '513530', '513525', '515505', '515515', '514005'];

/**
 * Cajas menores de fondo fijo [TES-01]: tarjetas por caja (uso del fondo y alertas), gastos con soporte (foto o
 * PDF desde el móvil), reembolsos con aprobación de otra persona y contabilización (CE banco → gastos) y arqueos.
 */
@Component({
  selector: 'app-fin-cajas-menores',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, SelectorCuenta, SelectorTercero],
  templateUrl: './cajas-menores.html',
  styleUrls: ['../../styles/fin-comun.css', './cajas-menores.css'],
})
export class CajasMenores {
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
  readonly Math = Math;

  // ── Lista ────────────────────────────────────────────────────────────────
  readonly cajas = signal<Caja[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly selId = signal<string | null>(null);

  // ── Detalle ──────────────────────────────────────────────────────────────
  readonly detalle = signal<DetalleCaja | null>(null);
  readonly cargandoDetalle = signal(false);
  readonly pestana = signal<Pestana>('gastos');
  readonly reembolso = signal<Reembolso | null>(null);
  readonly cargandoReembolso = signal(false);
  readonly miniaturas = signal<Record<string, { url: string; imagen: boolean }>>({});
  readonly trabajando = signal(false);

  // ── Apoyo ────────────────────────────────────────────────────────────────
  readonly bancos = signal<Banco[]>([]);
  readonly dims = signal<Record<string, ValorDim[]>>({});
  readonly sugeridas = signal<{ codigo: string; nombre: string }[]>([]);
  readonly usuarioRef = signal<string | null>(null);

  // ── Diálogos ─────────────────────────────────────────────────────────────
  readonly formCaja = signal<FormCaja | null>(null);
  readonly formGasto = signal<FormGasto | null>(null);
  readonly formContab = signal<{ banco: string; fecha: string } | null>(null);
  readonly contado = signal('');
  readonly observacion = signal('');
  readonly ultimoArqueo = signal<{ esperado: number; contado: number; diferencia: number; cuadra: boolean } | null>(null);
  readonly subiendo = signal(false);

  private peticion?: Subscription;
  private pedida: string | null = null;
  private urls: string[] = [];

  readonly sedes = computed<ValorDim[]>(() => this.dims()['SEDE'] || []);
  readonly ccs = computed<ValorDim[]>(() => this.dims()['CC'] || []);
  readonly seleccionada = computed(() => this.cajas().find(c => c.id === this.selId()) ?? null);
  readonly gastosRegistrados = computed(() => (this.detalle()?.gastos ?? []).filter(g => g.estado === 'REGISTRADO'));
  readonly resumenRegistrados = computed(() => {
    const gs = this.gastosRegistrados();
    const porCuenta = new Map<string, number>();
    for (const g of gs) porCuenta.set(g.cuenta_gasto, sumar([porCuenta.get(g.cuenta_gasto) ?? 0, g.valor]));
    return { n: gs.length, total: sumar(gs.map(g => g.valor)), sinSoporte: gs.filter(g => !g.archivo_id).length, porCuenta: [...porCuenta.entries()].sort((a, b) => b[1] - a[1]) };
  });

  /** Validación en vivo del gasto: disponible y tope. */
  readonly revisionGasto = computed(() => {
    const f = this.formGasto(), c = this.detalle();
    if (!f || !c) return { valor: 0, errores: [] as string[], quedaria: 0 };
    const valor = leerMonto(f.valor) ?? 0;
    const e: string[] = [];
    if (!(valor > 0)) e.push('Escriba el valor');
    if (c.tope_gasto && valor > c.tope_gasto) e.push(`Supera el tope por gasto (${pesos(c.tope_gasto)})`);
    if (valor > c.disponible) e.push(`La caja solo tiene ${pesos(c.disponible)} disponibles: solicite el reembolso`);
    if (!f.concepto.trim()) e.push('Describa el gasto');
    if (!f.cuenta) e.push('Elija la cuenta del gasto');
    else if (!/^[5-7]/.test(f.cuenta)) e.push('La caja paga gastos o costos (cuentas 5, 6 o 7)');
    return { valor, errores: e, quedaria: sumar([c.disponible, -valor]) };
  });

  readonly previaCaja = computed(() => {
    const f = this.formCaja();
    if (!f) return null;
    const fondo = leerMonto(f.fondo) ?? 0, tope = f.tope.trim() ? leerMonto(f.tope) ?? 0 : null;
    const e: string[] = [];
    if (!f.nombre.trim()) e.push('Nombre de la caja');
    if (!f.custodioId) e.push('Custodio');
    if (!f.cuenta) e.push('Cuenta de la caja');
    if (!(fondo > 0)) e.push('Fondo mayor que cero');
    if (tope !== null && (tope <= 0 || tope > fondo)) e.push('Tope entre cero y el fondo');
    if (f.constituir && !f.banco) e.push('Cuenta bancaria de la constitución');
    const banco = this.bancos().find(b => b.id === f.banco) ?? null;
    return { fondo, tope, faltan: e, banco };
  });

  readonly previaCe = computed(() => {
    const r = this.reembolso(), f = this.formContab();
    if (!r || !f) return null;
    const gs = (r.detalle_gastos ?? []).filter(g => g.estado === 'INCLUIDO');
    return { lineas: gs, total: sumar(gs.map(g => g.valor)), banco: this.bancos().find(b => b.id === f.banco) ?? null };
  });

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const c = q.get('caja');
      if (c && c !== this.selId()) { if (this.cajas().some(x => x.id === c)) this.abrir(c); else this.pedida = c; }
    });

    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        if (!empresa) return;
        this.cargar();
        this.cargarApoyo();
      });
    });

    this.destroyRef.onDestroy(() => { this.peticion?.unsubscribe(); this.urls.forEach(u => URL.revokeObjectURL(u)); });
  }

  // ── Carga ────────────────────────────────────────────────────────────────
  cargar(seleccionar?: string): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.cajasMenores().subscribe({
      next: cs => {
        const lista = (cs as unknown as Caja[]).map(normalizarCaja);
        this.cajas.set(lista);
        this.cargando.set(false);
        const id = seleccionar ?? this.pedida ?? this.selId();
        this.pedida = null;
        const elegida = lista.find(c => c.id === id) ?? lista[0] ?? null;
        if (elegida) this.abrir(elegida.id, elegida.id === this.selId() && !seleccionar);
        else { this.selId.set(null); this.detalle.set(null); }
      },
      error: e => { this.cargando.set(false); this.error.set(mensajeError(e)); },
    });
  }

  private cargarApoyo(): void {
    this.api.bancos().pipe(catchError(() => of([]))).subscribe(bs => this.bancos.set(bs.filter(b => b['activa'] !== false).map(b => ({
      id: String(b['id']), nombre: String(b['banco_nombre'] ?? b['nombre'] ?? 'Cuenta bancaria'), cuenta_contable: String(b['cuenta_contable'] ?? ''), numero: (b['numero'] as string) ?? null,
    }))));
    this.api.dimensiones().pipe(catchError(() => of({ dimensiones: [], valores: [] }))).subscribe(d => {
      const m: Record<string, ValorDim[]> = {};
      for (const v of d.valores.filter(x => x.activa)) (m[v.dimension.toUpperCase()] ??= []).push({ codigo: v.codigo, nombre: v.nombre });
      this.dims.set(m);
    });
    this.api.estado().pipe(catchError(() => of({} as Record<string, any>))).subscribe(e => this.usuarioRef.set((e['usuario'] as { ref?: string } | undefined)?.ref ?? null));
    // Cuentas sugeridas para el custodio: las de la lista corta que existan en el plan.
    forkJoin(['5195', '5135', '5155', '5140', '5115', '5145'].map(p => this.api.buscarCuentas(p, true, 30).pipe(catchError(() => of([] as Cuenta[])))))
      .pipe(map(ls => ls.flat().filter(c => c.movimiento)))
      .subscribe(cs => {
        const pref = CUENTAS_SUGERIDAS.map(c => cs.find(x => x.codigo === c)).filter((x): x is Cuenta => !!x);
        const resto = cs.filter(c => !CUENTAS_SUGERIDAS.includes(c.codigo));
        this.sugeridas.set([...pref, ...resto].slice(0, 8).map(c => ({ codigo: c.codigo, nombre: c.nombre })));
      });
  }

  abrir(id: string, silencioso = false): void {
    if (id !== this.selId()) { this.reembolso.set(null); this.ultimoArqueo.set(null); if (this.selId()) this.pestana.set('gastos'); }
    this.selId.set(id);
    if (!silencioso) this.cargandoDetalle.set(true);
    this.peticion?.unsubscribe();
    this.peticion = this.api.cajaMenor(id).subscribe({
      next: d => {
        const det = normalizarDetalle(d);
        this.detalle.set(det);
        this.cargandoDetalle.set(false);
        this.cargarMiniaturas(det.gastos);
        // Reembolso en curso: se abre su detalle en la pestaña de reembolsos.
        const rc = det.reembolso_en_curso ?? det.reembolsos[0] ?? null;
        const actual = this.reembolso();
        if (rc && (!actual || !det.reembolsos.some(r => r.id === actual.id))) this.verReembolso(rc.id);
        else if (actual) this.verReembolso(actual.id);
      },
      error: e => { this.cargandoDetalle.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo abrir la caja', text: mensajeError(e) }); },
    });
    void this.router.navigate([], { relativeTo: this.route, queryParams: { caja: id }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  /** Miniaturas de los soportes (las primeras 40 con archivo). */
  private cargarMiniaturas(gs: Gasto[]): void {
    const ya = this.miniaturas();
    const faltan = [...new Set(gs.filter(g => g.archivo_id && !ya[g.archivo_id]).map(g => g.archivo_id!))].slice(0, 40);
    for (const id of faltan) {
      this.api.archivoOriginal(id).pipe(catchError(() => of(null))).subscribe(b => {
        if (!b) return;
        const url = URL.createObjectURL(b);
        this.urls.push(url);
        this.miniaturas.update(m => ({ ...m, [id]: { url, imagen: !/pdf/i.test(b.type) } }));
      });
    }
  }

  verSoporte(g: Gasto): void {
    const m = g.archivo_id ? this.miniaturas()[g.archivo_id] : null;
    if (m) window.open(m.url, '_blank', 'noopener');
  }

  // ── Caja nueva ───────────────────────────────────────────────────────────
  abrirNuevaCaja(): void {
    this.formCaja.set({ nombre: '', custodioId: null, cuenta: '110510', fondo: '', tope: '', sede: '', cc: '', constituir: false, banco: this.bancos()[0]?.id ?? '', fecha: hoyIso() });
  }
  cambiarCaja(c: Partial<FormCaja>): void { this.formCaja.update(f => (f ? { ...f, ...c } : f)); }

  crearCaja(): void {
    const f = this.formCaja(), p = this.previaCaja();
    if (!f || !p || p.faltan.length || this.trabajando()) return;
    this.trabajando.set(true);
    this.api.cajaMenorCrear({ nombre: f.nombre.trim(), custodio_id: f.custodioId!, cuenta_contable: f.cuenta, fondo: p.fondo, tope_gasto: p.tope, sede: f.sede || null, cc: f.cc || null },
      f.constituir ? f.banco : null, f.constituir ? f.fecha : null).subscribe({
      next: r => {
        this.trabajando.set(false);
        this.formCaja.set(null);
        this.cargar(String(r['id']));
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2800, showConfirmButton: false, title: `Caja «${f.nombre.trim()}» creada${f.constituir ? ' y constituida' : ''}` });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo crear la caja', text: mensajeError(e) }); },
    });
  }

  // ── Gastos ───────────────────────────────────────────────────────────────
  abrirGasto(): void {
    const c = this.detalle();
    if (!c) return;
    this.formGasto.set({ fecha: hoyIso(), valor: '', concepto: '', cuenta: '', cuentaNombre: null, terceroId: null, soporteRef: '', cc: c.cc ?? '', archivo: null, vistaPrevia: null });
  }
  cambiarGasto(c: Partial<FormGasto>): void { this.formGasto.update(f => (f ? { ...f, ...c } : f)); }
  elegirSugerida(s: { codigo: string; nombre: string }): void { this.cambiarGasto({ cuenta: s.codigo, cuentaNombre: s.nombre }); }
  cuentaElegida(c: Cuenta | null): void { this.cambiarGasto({ cuentaNombre: c?.nombre ?? null }); }

  elegirArchivo(ev: Event): void {
    const file = (ev.target as HTMLInputElement).files?.[0] ?? null;
    const f = this.formGasto();
    if (f?.vistaPrevia) URL.revokeObjectURL(f.vistaPrevia);
    this.cambiarGasto({ archivo: file, vistaPrevia: file && file.type.startsWith('image/') ? URL.createObjectURL(file) : null });
  }
  quitarArchivo(): void {
    const f = this.formGasto();
    if (f?.vistaPrevia) URL.revokeObjectURL(f.vistaPrevia);
    this.cambiarGasto({ archivo: null, vistaPrevia: null });
  }

  guardarGasto(): void {
    const c = this.detalle(), f = this.formGasto(), r = this.revisionGasto();
    if (!c || !f || r.errores.length || this.trabajando()) return;
    this.trabajando.set(true);
    this.subiendo.set(!!f.archivo);
    const subir$: Observable<string | null> = f.archivo
      ? this.api.subirArchivos([f.archivo], 'SOPORTE').pipe(map(rs => {
        const x = (rs ?? [])[0] ?? {};
        const id = (x['archivo_id'] ?? x['archivoId'] ?? x['id']) as string | undefined;
        if (!id) throw new Error('El soporte no se pudo subir');
        return id as string;
      }))
      : of(null);
    subir$.pipe(
      switchMap(archivoId => { this.subiendo.set(false); return this.api.cajaMenorGasto(c.id, {
        fecha: f.fecha || null, tercero_id: f.terceroId, concepto: f.concepto.trim(), cuenta_gasto: f.cuenta, cc: f.cc || null, valor: r.valor,
        soporte_ref: f.soporteRef.trim() || null, archivo_id: archivoId,
      }); }),
    ).subscribe({
      next: d => {
        this.trabajando.set(false);
        if (f.vistaPrevia) URL.revokeObjectURL(f.vistaPrevia);
        this.formGasto.set(null);
        const det = normalizarDetalle(d);
        this.detalle.set(det);
        this.cargarMiniaturas(det.gastos);
        this.actualizarTarjeta(det);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2600, showConfirmButton: false,
          title: `Gasto de ${pesos(r.valor)} registrado · quedan ${pesos(det.disponible)}` });
      },
      error: e => {
        this.trabajando.set(false);
        this.subiendo.set(false);
        void Swal.fire({ icon: 'warning', title: 'No se pudo registrar el gasto', text: e instanceof Error ? e.message : mensajeError(e) });
      },
    });
  }

  private actualizarTarjeta(d: DetalleCaja): void {
    this.cajas.update(cs => cs.map(c => (c.id === d.id ? { ...c, disponible: d.disponible, usado_pct: d.usado_pct, gastos_sin_reembolso: d.gastos_sin_reembolso,
      sin_soporte: d.sin_soporte, reembolso_en_curso: d.reembolso_en_curso, por_reintegrar: d.por_reintegrar, por_reintegrar_valor: d.por_reintegrar_valor } : c)));
  }

  /** El custodio devolvió el efectivo de un gasto rechazado: el disponible vuelve (no hay asiento, el gasto nunca se contabilizó). */
  async reintegrarGasto(g: Gasto): Promise<void> {
    const c = this.detalle();
    if (!c || g.estado !== 'RECHAZADO' || this.trabajando()) return;
    const r = await Swal.fire({
      icon: 'question', title: `Reintegro de ${pesos(g.valor)}`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.55">${escapar(g.concepto)}${g.motivo ? ` <span style="opacity:.8">(rechazado: ${escapar(g.motivo)})</span>` : ''}.
        <div style="margin-top:6px">Confirme que <b>${escapar(c.custodio)}</b> devolvió el efectivo a la caja: el disponible sube a <b>${pesos(sumar([c.disponible, g.valor]))}</b>.</div></div>`,
      input: 'text', inputLabel: 'Nota (opcional)', inputPlaceholder: 'Devuelto en efectivo; recibo interno n.º…',
      showCancelButton: true, confirmButtonText: 'Registrar reintegro', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(true);
    this.api.cajaMenorReintegrarGasto(g.id, String(r.value ?? '').trim() || null).subscribe({
      next: d => {
        this.trabajando.set(false);
        const det = normalizarDetalle(d);
        this.detalle.set(det);
        this.actualizarTarjeta(det);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2600, showConfirmButton: false, title: `Reintegro registrado · disponible ${pesos(det.disponible)}` });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo registrar el reintegro', text: mensajeError(e) }); },
    });
  }

  verPorReintegrar(): void { this.pestana.set('gastos'); }

  // ── Reembolsos ───────────────────────────────────────────────────────────
  verReembolso(id: string): void {
    this.cargandoReembolso.set(true);
    this.api.cajaMenorReembolso(id).subscribe({
      next: r => { this.reembolso.set(normalizarReembolso(r)); this.cargandoReembolso.set(false); this.cargarMiniaturas(this.reembolso()?.detalle_gastos ?? []); },
      error: () => this.cargandoReembolso.set(false),
    });
  }

  async solicitarReembolso(): Promise<void> {
    const c = this.detalle(), r = this.resumenRegistrados();
    if (!c || !r.n || this.trabajando()) return;
    const ok = await Swal.fire({
      icon: 'question', title: `Solicitar reembolso · ${escapar(c.nombre)}`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.55">${r.n} gasto(s) por <b>${pesos(r.total)}</b>${r.sinSoporte ? ` · <span style="color:#b45309">${r.sinSoporte} sin soporte</span>` : ''}.
        <div style="margin-top:6px;opacity:.85;font-size:12.5px">Lo aprueba otra persona; al contabilizarlo el banco repone el fondo.</div></div>`,
      showCancelButton: true, confirmButtonText: 'Solicitar', cancelButtonText: 'Cancelar',
    });
    if (!ok.isConfirmed) return;
    this.trabajando.set(true);
    this.api.cajaMenorSolicitarReembolso(c.id).subscribe({
      next: rr => {
        this.trabajando.set(false);
        this.reembolso.set(normalizarReembolso(rr));
        this.pestana.set('reembolsos');
        this.cargar(c.id);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2600, showConfirmButton: false, title: `Reembolso ${rr['numero']} solicitado` });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo solicitar', text: mensajeError(e) }); },
    });
  }

  async rechazarGasto(g: Gasto): Promise<void> {
    const r = await Swal.fire({
      icon: 'warning', title: `Rechazar el gasto de ${pesos(g.valor)}`,
      html: `<div style="font-size:14px">${escapar(g.concepto)}. Sale del reembolso y queda a cargo del custodio.</div>`,
      input: 'text', inputLabel: 'Motivo', inputPlaceholder: 'Sin factura, no corresponde a la caja…',
      inputValidator: v => (!v?.trim() ? 'Escriba el motivo' : null), showCancelButton: true, confirmButtonText: 'Rechazar', cancelButtonText: 'Cancelar',
      confirmButtonColor: '#DC2626',
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(true);
    this.api.cajaMenorRechazarGasto(g.id, String(r.value).trim()).subscribe({
      next: res => {
        this.trabajando.set(false);
        if (res['numero']) this.reembolso.set(normalizarReembolso(res));
        const c = this.detalle();
        if (c) this.abrir(c.id, true);
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo rechazar', text: mensajeError(e) }); },
    });
  }

  /** Rechaza el reembolso completo: sus gastos vuelven a la caja como registrados. */
  async rechazarReembolso(r: Reembolso): Promise<void> {
    if (r.estado !== 'EN_APROBACION' || this.trabajando()) return;
    const x = await Swal.fire({
      icon: 'warning', title: `Rechazar ${r.numero}`,
      html: `<div style="font-size:14px">${r.gastos} gasto(s) por <b>${pesos(r.total)}</b> vuelven a la caja como registrados; el custodio puede corregirlos y solicitar otro reembolso.</div>`,
      input: 'text', inputLabel: 'Motivo', inputPlaceholder: 'Faltan soportes, gastos de otra sede…',
      inputValidator: v => (!v?.trim() ? 'Escriba el motivo' : null), showCancelButton: true, confirmButtonText: 'Rechazar reembolso', cancelButtonText: 'Cancelar',
      confirmButtonColor: '#DC2626',
    });
    if (!x.isConfirmed) return;
    this.trabajando.set(true);
    this.api.cajaMenorRechazarReembolso(r.id, String(x.value).trim()).subscribe({
      next: res => {
        this.trabajando.set(false);
        this.reembolso.set(normalizarReembolso(res));
        const c = this.detalle();
        if (c) this.cargar(c.id);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2600, showConfirmButton: false, title: `${r.numero} rechazado: los gastos vuelven a la caja` });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo rechazar', text: mensajeError(e) }); },
    });
  }

  motivoNoAprobar(r: Reembolso): string | null {
    if (r.estado !== 'EN_APROBACION') return null;
    if (!r.gastos) return 'El reembolso quedó sin gastos';
    if (!r.puedo_aprobar) return 'Usted lo solicitó: lo aprueba otra persona (segregación de funciones)';
    return null;
  }

  aprobar(r: Reembolso): void {
    if (this.motivoNoAprobar(r) || this.trabajando()) return;
    this.trabajando.set(true);
    this.api.cajaMenorAprobarReembolso(r.id).subscribe({
      next: res => {
        this.trabajando.set(false);
        this.reembolso.set(normalizarReembolso(res));
        const c = this.detalle();
        if (c) this.cargar(c.id);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2400, showConfirmButton: false, title: `${r.numero} aprobado` });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo aprobar', text: mensajeError(e) }); },
    });
  }

  abrirContabilizar(): void { this.formContab.set({ banco: this.bancos()[0]?.id ?? '', fecha: hoyIso() }); }

  contabilizar(): void {
    const r = this.reembolso(), f = this.formContab();
    if (!r || !f?.banco || this.trabajando()) return;
    this.trabajando.set(true);
    this.api.cajaMenorContabilizarReembolso(r.id, f.banco, f.fecha || null).subscribe({
      next: res => {
        this.trabajando.set(false);
        this.formContab.set(null);
        const nr = normalizarReembolso(res);
        this.reembolso.set(nr);
        this.ctx.avisarCambios();
        const c = this.detalle();
        if (c) this.cargar(c.id);
        void Swal.fire({
          icon: 'success', title: `${nr.numero} contabilizado`, html: `El banco repuso <b>${pesos(nr.total)}</b> al fondo.`,
          showCancelButton: !!nr.entry_id, confirmButtonText: nr.entry_id ? 'Ver el comprobante' : 'Listo', cancelButtonText: 'Cerrar',
        }).then(x => { if (x.isConfirmed && nr.entry_id) this.verComprobante(nr.entry_id, nr.numero); });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo contabilizar', text: mensajeError(e) }); },
    });
  }

  verComprobante(id: string | null, titulo = 'Comprobante'): void { if (id) this.panel.abrir({ tipo: 'comprobante', id, titulo }); }
  verTercero(id: string | null, nombre: string | null): void { if (id) this.panel.abrir({ tipo: 'tercero', id, titulo: nombre ?? 'Tercero' }); }

  // ── Arqueos ──────────────────────────────────────────────────────────────
  registrarArqueo(): void {
    const c = this.detalle(), v = leerMonto(this.contado());
    if (!c || v === null || v < 0 || this.trabajando()) return;
    this.trabajando.set(true);
    this.api.cajaMenorArqueo(c.id, v, this.observacion().trim() || null).subscribe({
      next: res => {
        this.trabajando.set(false);
        const a = res['arqueo'] as Record<string, unknown> | undefined;
        if (a) this.ultimoArqueo.set({ esperado: num(a['esperado']), contado: num(a['contado']), diferencia: num(a['diferencia']), cuadra: !!a['cuadra'] });
        this.detalle.set(normalizarDetalle(res));
        this.contado.set('');
        this.observacion.set('');
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo registrar el arqueo', text: mensajeError(e) }); },
    });
  }

  // ── Presentación ─────────────────────────────────────────────────────────
  textoEstadoGasto(e: EstadoGasto): string {
    return { REGISTRADO: 'Registrado', INCLUIDO: 'En reembolso', REEMBOLSADO: 'Reembolsado', RECHAZADO: 'Rechazado', REINTEGRADO: 'Reintegrado' }[e] ?? e;
  }
  claseEstadoGasto(e: EstadoGasto): string {
    return e === 'REEMBOLSADO' ? 'fin-chip fin-chip--ok' : e === 'INCLUIDO' ? 'fin-chip fin-chip--info' : e === 'RECHAZADO' ? 'fin-chip fin-chip--danger'
      : e === 'REINTEGRADO' ? 'fin-chip fin-chip--violeta' : 'fin-chip';
  }
  textoEstadoReembolso(e: EstadoReembolso): string { return { EN_APROBACION: 'En aprobación', APROBADO: 'Aprobado', CONTABILIZADO: 'Contabilizado', RECHAZADO: 'Rechazado' }[e] ?? e; }
  claseEstadoReembolso(e: EstadoReembolso): string {
    return e === 'CONTABILIZADO' ? 'fin-chip fin-chip--ok' : e === 'APROBADO' ? 'fin-chip fin-chip--info' : e === 'EN_APROBACION' ? 'fin-chip fin-chip--warn' : 'fin-chip fin-chip--danger';
  }
  uso(c: Caja): number { return Math.max(0, Math.min(100, c.usado_pct ?? 0)); }
  nombreDim(dim: string, codigo: string | null): string { return codigo ? this.dims()[dim]?.find(v => v.codigo === codigo)?.nombre ?? codigo : ''; }
  nombreBanco(id: string): string { const b = this.bancos().find(x => x.id === id); return b ? `${b.nombre}${b.numero ? ' · ' + b.numero : ''}` : ''; }
  esGasto(c: string): boolean { return /^[5-7]/.test(c ?? ''); }
  pct(v: number | null): string { return v === null ? '—' : `${String(Math.round(v * 10) / 10).replace('.', ',')} %`; }
}

// ── Utilidades ───────────────────────────────────────────────────────────────

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function normalizarCaja(c: Caja): Caja {
  const rc = c.reembolso_en_curso as ReembolsoCorto | null;
  return {
    ...c, fondo: num(c.fondo), tope_gasto: c.tope_gasto === null || c.tope_gasto === undefined ? null : num(c.tope_gasto), disponible: num(c.disponible),
    usado_pct: c.usado_pct === null || c.usado_pct === undefined ? null : num(c.usado_pct), gastos_sin_reembolso: num(c.gastos_sin_reembolso), sin_soporte: num(c.sin_soporte),
    por_reintegrar: num(c.por_reintegrar), por_reintegrar_valor: num(c.por_reintegrar_valor),
    reembolso_en_curso: rc ? { ...rc, total: num(rc.total) } : null,
  };
}

function normalizarGasto(g: Gasto): Gasto {
  return { ...g, valor: num(g.valor), estado: (g.estado ?? 'REGISTRADO') as EstadoGasto };
}

function normalizarReembolso(r: Record<string, any>): Reembolso {
  const x = r as Reembolso;
  return { ...x, total: num(x.total), gastos: num(x.gastos), puedo_aprobar: !!x.puedo_aprobar, detalle_gastos: (x.detalle_gastos ?? []).map(normalizarGasto) };
}

function normalizarDetalle(d: Record<string, any>): DetalleCaja {
  const c = normalizarCaja(d as Caja) as DetalleCaja;
  return {
    ...c, custodio_id: String(d['custodio_id'] ?? ''), constitucion_entry_id: (d['constitucion_entry_id'] as string) ?? null,
    gastos: ((d['gastos'] ?? []) as Gasto[]).map(normalizarGasto),
    reembolsos: ((d['reembolsos'] ?? []) as Reembolso[]).map(r => ({ ...r, total: num(r.total), gastos: num(r.gastos) })),
    arqueos: ((d['arqueos'] ?? []) as Arqueo[]).map(a => ({ ...a, esperado: num(a.esperado), contado: num(a.contado), diferencia: num(a.diferencia) })),
  };
}
