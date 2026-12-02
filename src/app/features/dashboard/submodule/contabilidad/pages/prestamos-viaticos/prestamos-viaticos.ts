import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Observable, of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { Cuenta, MESES } from '../../core/fincore.models';
import { cifra, compacto, fechaCorta, fechaHora, hoyIso, leerMonto, pesos, sumar } from '../../core/formato';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';
import { SelectorTercero } from '../../components/selector-tercero/selector-tercero';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';

type Vista = 'prestamos' | 'viaticos' | 'gmf' | 'cheques';
type Frecuencia = 'QUINCENAL' | 'MENSUAL';

interface Prestamo {
  id: string; numero: string; party_id: string; trabajador: string; documento: string | null; monto: number; cuotas: number; valor_cuota: number; frecuencia: Frecuencia;
  primera_cuota: string; cuenta_prestamo: string; motivo: string | null; estado: string; entry_id: string | null; creado_por: string | null; creado_en: string | null;
  aprobado_por: string | null; saldo: number; pagado: number; puedo_aprobar: boolean; motivo_anulacion: string | null;
}
interface Cuota { cuota: number; fecha: string; valor: number; pagado: number; estado: string }
interface DetallePrestamo extends Prestamo { plan: Cuota[] }
interface Novedad { fecha: string; cuota: number; tipo_documento: string; documento: string; trabajador: string; concepto: string; valor: number; prestamo: string }
interface Viatico {
  id: string; numero: string; motivo: string; destino: string | null; fecha_salida: string | null; fecha_regreso: string | null; monto: number; estado: string;
  gastado: number | null; saldo: number | null; trabajador: string; gastos_registrados: number; creado_por: string | null; creado_en: string | null;
  cc: string | null; n_gastos: number; sin_soporte: number; reintegrado: number | null; reintegro_entry_id: string | null; motivo_anulacion: string | null;
}
interface GastoViaje { id: string; fecha: string; concepto: string; cuenta_gasto: string; cc: string | null; tercero_id: string | null; tercero: string | null; valor: number; soporte_ref: string | null; archivo_id: string | null }
interface DetalleViatico extends Viatico {
  party_id: string; cuenta_anticipo: string; giro_entry_id: string | null; legalizacion_entry_id: string | null; aprobado_por: string | null;
  gastos: GastoViaje[]; total_gastos: number; diferencia: number; puedo_aprobar: boolean;
}
interface FilaGmf { cuenta_bancaria_id: string; banco: string; numero: string; exenta: boolean; salidas: number; exencion: number | null; base: number; esperado: number | null; causado: number; diferencia: number | null }
interface Gmf { anio: number; periodo: number; tarifa_pct: number | null; cuenta_gmf: string | null; cuentas: FilaGmf[]; esperado: number; causado: number; diferencia: number; hallazgos: { codigo: string; mensaje: string }[] }
interface Banco { id: string; nombre: string; numero: string | null; cuenta_contable: string }
interface Chequera { id: string; cuenta_bancaria_id: string; cuenta: string; cuenta_numero: string | null; desde: number; hasta: number; siguiente: number; disponibles: number; estado: string }
interface Cheque {
  id: string; numero: number; fecha: string; valor: number; estado: string; concepto: string | null; documento_ref: string | null; entry_id: string | null; entregado_a: string | null;
  cobrado_en: string | null; motivo_anulacion: string | null; beneficiario: string | null; cuenta: string; creado_por: string | null; aprobado_por: string | null;
}
interface Circulacion { fecha: string; total: number; dias_alerta: number; antiguos: number; cheques: { id: string; numero: number; fecha: string; valor: number; estado: string; beneficiario: string | null; cuenta: string; dias: number; antiguo: boolean }[] }
interface FormCheque { banco: string; beneficiarioId: string | null; valor: string; fecha: string; cuenta: string; cc: string; concepto: string; documento: string }
interface ValorDim { codigo: string; nombre: string }

const ESTADOS_PRESTAMO: Record<string, string> = { EN_APROBACION: 'En aprobación', APROBADO: 'Aprobado', DESEMBOLSADO: 'Desembolsado', PAGADO: 'Pagado', RECHAZADO: 'Rechazado', ANULADO: 'Anulado' };
const ESTADOS_CHEQUE: Record<string, string> = { POR_APROBAR: 'Por aprobar', GIRADO: 'Girado', ENTREGADO: 'Entregado', COBRADO: 'Cobrado', ANULADO: 'Anulado' };
const ESTADOS_VIATICO: Record<string, string> = { SOLICITADO: 'Solicitado', APROBADO: 'Aprobado', GIRADO: 'Girado', LEGALIZADO: 'Legalizado', RECHAZADO: 'Rechazado', ANULADO: 'Anulado' };
const HALLAZGOS_GMF: Record<string, { titulo: string; texto: string }> = {
  DIFERENCIA_GMF: { titulo: 'El GMF causado no coincide con el esperado', texto: 'El 4 × 1.000 sobre las salidas del mes no cuadra con lo causado en el libro. Revise traslados entre cuentas propias (no causan), exenciones y débitos del banco sin registrar (notas bancarias).' },
  TARIFA_PENDIENTE: { titulo: 'Tarifa del GMF sin validar', texto: 'La tarifa vigente (parámetro gmf.tarifa) está pendiente: sin ella no se calcula el esperado. Valídela en Parámetros.' },
  EXENCION_PENDIENTE: { titulo: 'Exención sin valor vigente', texto: 'La cuenta está marcada como exenta pero el tope de la exención (UVT del año) no está vigente: el esperado se calcula sin exención.' },
};

/**
 * Préstamos a empleados, viáticos y GMF [TES-07]: préstamos con plan de cuotas y descuentos para nómina; anticipos
 * de viaje con sus gastos y legalización (reintegro o mayor valor por pagar); y control del GMF del mes por cuenta.
 */
@Component({
  selector: 'app-fin-prestamos-viaticos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatIconModule, MatTooltipModule, SelectorCuenta, SelectorTercero],
  templateUrl: './prestamos-viaticos.html',
  styleUrls: ['../../styles/fin-comun.css', './prestamos-viaticos.css'],
})
export class PrestamosViaticos {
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
  readonly meses = MESES.slice(0, 12);
  readonly estadosPrestamo = ESTADOS_PRESTAMO;
  readonly estadosViatico = ESTADOS_VIATICO;
  readonly Math = Math;

  readonly vista = signal<Vista>('prestamos');
  readonly trabajando = signal(false);
  readonly bancos = signal<Banco[]>([]);
  readonly dims = signal<Record<string, ValorDim[]>>({});
  readonly ccs = computed<ValorDim[]>(() => this.dims()['CC'] || []);

  // ── Préstamos ────────────────────────────────────────────────────────────
  readonly prestamos = signal<Prestamo[]>([]);
  readonly cargandoPrestamos = signal(false);
  readonly errorPrestamos = signal<string | null>(null);
  readonly filtroEstado = signal('');
  readonly prestamo = signal<DetallePrestamo | null>(null);
  readonly formPrestamo = signal<{ partyId: string | null; monto: string; cuotas: string; frecuencia: Frecuencia; primera: string; motivo: string } | null>(null);
  readonly formDesembolso = signal<{ banco: string; fecha: string } | null>(null);
  readonly novDesde = signal(hoyIso());
  readonly novHasta = signal(finDeMes(hoyIso(), 1));
  readonly novedades = signal<Novedad[] | null>(null);
  readonly cargandoNov = signal(false);

  // ── Viáticos ─────────────────────────────────────────────────────────────
  readonly viaticos = signal<Viatico[]>([]);
  readonly cargandoViaticos = signal(false);
  readonly errorViaticos = signal<string | null>(null);
  readonly viatico = signal<DetalleViatico | null>(null);
  readonly formViatico = signal<{ partyId: string | null; motivo: string; destino: string; salida: string; regreso: string; monto: string; cc: string } | null>(null);
  readonly formGiro = signal<{ banco: string; fecha: string } | null>(null);
  readonly formLegalizar = signal<{ cxp: string; fecha: string } | null>(null);
  readonly formGastoV = signal<{ fecha: string; concepto: string; cuenta: string; cc: string; terceroId: string | null; valor: string; ref: string; archivo: File | null } | null>(null);
  readonly formReintegro = signal<{ banco: string; fecha: string } | null>(null);
  /** ¿La cuenta del gasto de viaje exige centro de costo? (null = sin saber). */
  readonly cuentaExigeCc = signal<boolean | null>(null);
  readonly filtroViatico = signal('');

  // ── Cheques ──────────────────────────────────────────────────────────────
  readonly estadosCheque = ESTADOS_CHEQUE;
  readonly chequeras = signal<Chequera[]>([]);
  readonly cheques = signal<Cheque[]>([]);
  readonly cargandoCheques = signal(false);
  readonly errorCheques = signal<string | null>(null);
  readonly fChCuenta = signal('');
  readonly fChEstado = signal('');
  readonly circFecha = signal(hoyIso());
  readonly circCuenta = signal('');
  readonly circulacion = signal<Circulacion | null>(null);
  readonly formChequera = signal<{ banco: string; desde: string; hasta: string } | null>(null);
  readonly formCheque = signal<FormCheque | null>(null);
  readonly montoDoble = signal<number | null>(null);
  readonly chequeraDe = (bancoId: string) => this.chequeras().find(c => c.cuenta_bancaria_id === bancoId && c.estado === 'ACTIVA') ?? null;
  readonly previaCheque = computed(() => {
    const f = this.formCheque();
    if (!f) return null;
    const valor = leerMonto(f.valor) ?? 0, b = this.nombreBanco(f.banco), cq = this.chequeraDe(f.banco);
    const faltan: string[] = [];
    if (!f.banco) faltan.push('cuenta bancaria'); else if (!cq) faltan.push('una chequera activa en esa cuenta');
    if (!f.beneficiarioId) faltan.push('beneficiario');
    if (!(valor > 0)) faltan.push('valor');
    if (!f.cuenta) faltan.push('cuenta que se paga');
    const md = this.montoDoble();
    return { valor, banco: b, chequera: cq, faltan, porAprobar: md !== null && valor >= md };
  });
  readonly totalCheques = computed(() => sumar(this.cheques().filter(c => c.estado !== 'ANULADO').map(c => c.valor)));

  // ── GMF ──────────────────────────────────────────────────────────────────
  readonly gmfAnio = signal(new Date().getFullYear());
  readonly gmfPeriodo = signal(new Date().getMonth() + 1);
  readonly anios = computed(() => { const a = new Date().getFullYear(); return [a, a - 1, a - 2]; });
  readonly gmf = signal<Gmf | null>(null);
  readonly cargandoGmf = signal(false);
  readonly errorGmf = signal<string | null>(null);

  readonly prestamosVisibles = computed(() => { const f = this.filtroEstado(); return this.prestamos().filter(p => !f || p.estado === f); });
  readonly conteoPrestamos = computed(() => {
    const c: Record<string, number> = {};
    for (const p of this.prestamos()) c[p.estado] = (c[p.estado] ?? 0) + 1;
    return c;
  });
  conteo(e: string): number { return this.conteoPrestamos()[e] || 0; }
  readonly totalesPrestamos = computed(() => {
    const ds = this.prestamos().filter(p => p.estado === 'DESEMBOLSADO');
    return { cartera: sumar(ds.map(p => p.saldo)), activos: ds.length, porAprobar: this.prestamos().filter(p => p.estado === 'EN_APROBACION').length };
  });

  /** Plan de cuotas estimado del préstamo nuevo (mismo cálculo del servidor: cuota al peso hacia arriba; la última ajusta). */
  readonly planNuevo = computed(() => {
    const f = this.formPrestamo();
    if (!f) return null;
    const monto = leerMonto(f.monto) ?? 0, n = Math.round(leerMonto(f.cuotas) ?? 0);
    const faltan: string[] = [];
    if (!f.partyId) faltan.push('trabajador');
    if (!(monto > 0)) faltan.push('monto');
    if (!(n >= 1 && n <= 120)) faltan.push('cuotas (1 a 120)');
    if (!f.primera) faltan.push('primera cuota');
    const plan: { cuota: number; fecha: string; valor: number }[] = [];
    if (monto > 0 && n >= 1 && n <= 120 && f.primera) {
      const cuota = Math.ceil(monto / n);
      let restante = monto, fecha = f.primera;
      for (let i = 1; i <= n; i++) {
        const v = i === n ? restante : Math.min(cuota, restante);
        restante = sumar([restante, -v]);
        plan.push({ cuota: i, fecha, valor: v });
        fecha = siguientePago(fecha, f.frecuencia);
      }
    }
    return { monto, n, plan, faltan, cuota: n ? Math.ceil(monto / n) : 0 };
  });

  readonly viaticosVisibles = computed(() => {
    const f = this.filtroViatico();
    if (!f) return this.viaticos();
    if (f === 'POR_REINTEGRAR') return this.viaticos().filter(v => this.porReintegrar(v));
    return this.viaticos().filter(v => v.estado === f);
  });
  readonly totalesViaticos = computed(() => {
    const vs = this.viaticos();
    const abiertos = vs.filter(v => v.estado === 'GIRADO');
    const pr = vs.filter(v => this.porReintegrar(v));
    return {
      enViaje: sumar(abiertos.map(v => v.monto)), nEnViaje: abiertos.length,
      porReintegrar: sumar(pr.map(v => v.saldo ?? 0)), nPorReintegrar: pr.length,
      porAprobar: vs.filter(v => v.estado === 'SOLICITADO').length, sinSoporte: sumar(vs.filter(v => v.estado !== 'ANULADO').map(v => v.sin_soporte)),
    };
  });

  readonly totalNovedades = computed(() => sumar((this.novedades() ?? []).map(n => n.valor)));

  /** Legalización: anticipo − gastos = saldo (+ reintegro de la empresa; − por pagar al trabajador). */
  readonly previaLegalizacion = computed(() => {
    const v = this.viatico(), f = this.formLegalizar();
    if (!v) return null;
    const total = sumar(v.gastos.map(g => g.valor)), saldo = sumar([v.monto, -total]);
    return { total, saldo, contraAnticipo: Math.min(total, v.monto), mayor: Math.max(0, sumar([total, -v.monto])), cxp: f?.cxp || '233595' };
  });

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const v = q.get('vista') as Vista | null;
      if (v && ['prestamos', 'viaticos', 'gmf', 'cheques'].includes(v) && v !== this.vista()) { this.vista.set(v); this.cerrarPrestamo(); this.cerrarViatico(); }
    });
    effect(() => {
      const a = this.ctx.anio(), p = this.ctx.periodo();
      untracked(() => { this.gmfAnio.set(a); this.gmfPeriodo.set(Math.min(Math.max(p, 1), 12)); });
    });
    effect(() => {
      const empresa = this.ctx.empresaId(), v = this.vista();
      untracked(() => {
        if (!empresa) return;
        if (v === 'prestamos' && !this.prestamos().length) this.cargarPrestamos();
        if (v === 'viaticos' && !this.viaticos().length) this.cargarViaticos();
        if (v === 'gmf') this.cargarGmf();
        if (v === 'cheques') this.cargarCheques();
      });
    });
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        if (!empresa) return;
        this.api.bancos().pipe(catchError(() => of([]))).subscribe(bs => this.bancos.set(bs.filter(b => b['activa'] !== false).map(b => ({
          id: String(b['id']), nombre: String(b['banco_nombre'] ?? 'Cuenta bancaria'), numero: (b['numero'] as string) ?? null, cuenta_contable: String(b['cuenta_contable'] ?? ''),
        }))));
        this.api.dimensiones().pipe(catchError(() => of({ dimensiones: [], valores: [] }))).subscribe(d => {
          const m: Record<string, ValorDim[]> = {};
          for (const x of d.valores.filter(y => y.activa)) (m[x.dimension.toUpperCase()] ??= []).push({ codigo: x.codigo, nombre: x.nombre });
          this.dims.set(m);
        });
      });
    });
  }

  elegirVista(v: Vista): void {
    this.vista.set(v);
    this.cerrarPrestamo();
    this.cerrarViatico();
    void this.router.navigate([], { relativeTo: this.route, queryParams: { vista: v === 'prestamos' ? null : v }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  // ── Préstamos ────────────────────────────────────────────────────────────
  cargarPrestamos(): void {
    this.cargandoPrestamos.set(true);
    this.errorPrestamos.set(null);
    this.api.prestamos().subscribe({
      next: ps => { this.prestamos.set((ps as unknown as Prestamo[]).map(normPrestamo)); this.cargandoPrestamos.set(false); },
      error: e => { this.cargandoPrestamos.set(false); this.errorPrestamos.set(mensajeError(e)); },
    });
  }

  abrirPrestamo(id: string): void {
    this.formDesembolso.set(null);
    this.api.prestamo(id).subscribe({
      next: p => this.prestamo.set(normDetallePrestamo(p)),
      error: e => void Swal.fire({ icon: 'warning', title: 'No se pudo abrir el préstamo', text: mensajeError(e) }),
    });
  }

  abrirNuevoPrestamo(): void {
    this.formPrestamo.set({ partyId: null, monto: '', cuotas: '6', frecuencia: 'QUINCENAL', primera: siguientePago(hoyIso(), 'QUINCENAL'), motivo: '' });
  }
  cambiarPrestamo(c: Partial<{ partyId: string | null; monto: string; cuotas: string; frecuencia: Frecuencia; primera: string; motivo: string }>): void {
    this.formPrestamo.update(f => (f ? { ...f, ...c } : f));
  }

  crearPrestamo(): void {
    const f = this.formPrestamo(), p = this.planNuevo();
    if (!f || !p || p.faltan.length || this.trabajando()) return;
    this.trabajando.set(true);
    this.api.prestamoSolicitar({ party_id: f.partyId!, monto: p.monto, cuotas: p.n, frecuencia: f.frecuencia, primera_cuota: f.primera, motivo: f.motivo.trim() || null }).subscribe({
      next: r => {
        this.trabajando.set(false);
        this.formPrestamo.set(null);
        this.prestamo.set(normDetallePrestamo(r));
        this.cargarPrestamos();
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2600, showConfirmButton: false, title: `${r['numero']} registrado: lo aprueba otra persona` });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo registrar', text: mensajeError(e) }); },
    });
  }

  aprobarPrestamo(p: DetallePrestamo): void {
    if (this.trabajando()) return;
    this.trabajando.set(true);
    this.api.prestamoAprobar(p.id).subscribe({
      next: r => { this.trabajando.set(false); this.prestamo.set(normDetallePrestamo(r)); this.cargarPrestamos(); this.aviso(`${p.numero} aprobado`); },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo aprobar', text: mensajeError(e) }); },
    });
  }

  async anularPrestamo(p: DetallePrestamo): Promise<void> {
    if (!['EN_APROBACION', 'APROBADO'].includes(p.estado) || this.trabajando()) return;
    const r = await Swal.fire({
      icon: 'warning', title: `${p.estado === 'EN_APROBACION' ? 'Rechazar' : 'Anular'} ${p.numero}`,
      html: `<div style="font-size:14px">${escapar(p.trabajador)} · ${pesos(p.monto)} en ${p.cuotas} cuota(s). No se desembolsa y sale de los descuentos de nómina.</div>`,
      input: 'text', inputLabel: 'Motivo', inputPlaceholder: 'Supera la capacidad de descuento, el trabajador desistió…',
      inputValidator: v => (!v?.trim() ? 'Escriba el motivo' : null), showCancelButton: true,
      confirmButtonText: p.estado === 'EN_APROBACION' ? 'Rechazar préstamo' : 'Anular préstamo', cancelButtonText: 'Cancelar', confirmButtonColor: '#DC2626',
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(true);
    this.api.prestamoAnular(p.id, String(r.value).trim()).subscribe({
      next: x => { this.trabajando.set(false); this.formDesembolso.set(null); this.prestamo.set(normDetallePrestamo(x)); this.cargarPrestamos(); this.aviso(`${p.numero} anulado`); },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo anular', text: mensajeError(e) }); },
    });
  }

  abrirDesembolso(): void { this.formDesembolso.set({ banco: this.bancos()[0]?.id ?? '', fecha: hoyIso() }); }

  desembolsar(p: DetallePrestamo): void {
    const f = this.formDesembolso();
    if (!f?.banco || this.trabajando()) return;
    this.trabajando.set(true);
    this.api.prestamoDesembolsar(p.id, f.banco, f.fecha || null).subscribe({
      next: r => {
        this.trabajando.set(false);
        this.formDesembolso.set(null);
        const d = normDetallePrestamo(r);
        this.prestamo.set(d);
        this.cargarPrestamos();
        this.ctx.avisarCambios();
        this.aviso(`${p.numero} desembolsado`);
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo desembolsar', text: mensajeError(e) }); },
    });
  }

  consultarNovedades(): void {
    if (!this.novDesde() || !this.novHasta()) return;
    this.cargandoNov.set(true);
    this.api.prestamosNovedades(this.novDesde(), this.novHasta()).subscribe({
      next: ns => { this.novedades.set((ns as unknown as Novedad[]).map(n => ({ ...n, valor: num(n.valor), cuota: num(n.cuota) }))); this.cargandoNov.set(false); },
      error: e => { this.cargandoNov.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudieron consultar', text: mensajeError(e) }); },
    });
  }

  exportarNovedades(): void {
    const ns = this.novedades() ?? [];
    if (!ns.length) return;
    const enc = ['tipo_documento', 'documento', 'trabajador', 'concepto', 'fecha', 'valor', 'prestamo', 'cuota'];
    const esc = (v: unknown) => { const s = String(v ?? ''); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const filas = ns.map(n => [n.tipo_documento, n.documento, n.trabajador, n.concepto, n.fecha, String(n.valor).replace('.', ','), n.prestamo, n.cuota].map(esc).join(';'));
    const url = URL.createObjectURL(new Blob(['﻿' + [enc.join(';'), ...filas].join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `descuentos-prestamos-${this.novDesde()}-a-${this.novHasta()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ── Viáticos ─────────────────────────────────────────────────────────────
  cargarViaticos(): void {
    this.cargandoViaticos.set(true);
    this.errorViaticos.set(null);
    this.api.viaticos().subscribe({
      next: vs => { this.viaticos.set(vs.map(normViatico)); this.cargandoViaticos.set(false); },
      error: e => { this.cargandoViaticos.set(false); this.errorViaticos.set(mensajeError(e)); },
    });
  }

  abrirViatico(id: string): void {
    this.formGiro.set(null);
    this.formLegalizar.set(null);
    this.formGastoV.set(null);
    this.formReintegro.set(null);
    this.api.viatico(id).subscribe({
      next: v => this.viatico.set(normDetalleViatico(v)),
      error: e => void Swal.fire({ icon: 'warning', title: 'No se pudo abrir el anticipo', text: mensajeError(e) }),
    });
  }

  abrirNuevoViatico(): void {
    const hoy = hoyIso();
    this.formViatico.set({ partyId: null, motivo: '', destino: '', salida: hoy, regreso: hoy, monto: '', cc: '' });
  }
  cambiarViatico(c: Partial<{ partyId: string | null; motivo: string; destino: string; salida: string; regreso: string; monto: string; cc: string }>): void {
    this.formViatico.update(f => (f ? { ...f, ...c } : f));
  }
  readonly faltanViatico = computed(() => {
    const f = this.formViatico();
    if (!f) return [];
    const e: string[] = [];
    if (!f.partyId) e.push('trabajador');
    if (!f.motivo.trim()) e.push('motivo');
    if (!((leerMonto(f.monto) ?? 0) > 0)) e.push('anticipo');
    if (f.salida && f.regreso && f.regreso < f.salida) e.push('regreso posterior a la salida');
    return e;
  });

  crearViatico(): void {
    const f = this.formViatico();
    if (!f || this.faltanViatico().length || this.trabajando()) return;
    this.trabajando.set(true);
    this.api.viaticoSolicitar({ party_id: f.partyId!, motivo: f.motivo.trim(), destino: f.destino.trim() || null, fecha_salida: f.salida || null, fecha_regreso: f.regreso || null,
      monto: leerMonto(f.monto) ?? 0, cc: f.cc || null }).subscribe({
      next: r => { this.trabajando.set(false); this.formViatico.set(null); this.viatico.set(normDetalleViatico(r)); this.cargarViaticos(); this.aviso(`${r['numero']} solicitado`); },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo solicitar', text: mensajeError(e) }); },
    });
  }

  aprobarViatico(v: DetalleViatico): void {
    if (this.trabajando()) return;
    this.trabajando.set(true);
    this.api.viaticoAprobar(v.id).subscribe({
      next: r => { this.trabajando.set(false); this.viatico.set(normDetalleViatico(r)); this.cargarViaticos(); this.aviso(`${v.numero} aprobado`); },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo aprobar', text: mensajeError(e) }); },
    });
  }

  async anularViatico(v: DetalleViatico): Promise<void> {
    if (!['SOLICITADO', 'APROBADO'].includes(v.estado) || this.trabajando()) return;
    const r = await Swal.fire({
      icon: 'warning', title: `${v.estado === 'SOLICITADO' ? 'Rechazar' : 'Anular'} ${v.numero}`,
      html: `<div style="font-size:14px">${escapar(v.trabajador)} · anticipo de ${pesos(v.monto)} a ${escapar(v.destino ?? 'sin destino')}. No se gira.</div>`,
      input: 'text', inputLabel: 'Motivo', inputPlaceholder: 'Se canceló el viaje, lo cubre otra área…',
      inputValidator: x => (!x?.trim() ? 'Escriba el motivo' : null), showCancelButton: true,
      confirmButtonText: v.estado === 'SOLICITADO' ? 'Rechazar anticipo' : 'Anular anticipo', cancelButtonText: 'Cancelar', confirmButtonColor: '#DC2626',
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(true);
    this.api.viaticoAnular(v.id, String(r.value).trim()).subscribe({
      next: x => { this.trabajando.set(false); this.formGiro.set(null); this.viatico.set(normDetalleViatico(x)); this.cargarViaticos(); this.aviso(`${v.numero} anulado`); },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo anular', text: mensajeError(e) }); },
    });
  }

  abrirReintegro(): void { this.formReintegro.set({ banco: this.bancos()[0]?.id ?? '', fecha: hoyIso() }); }

  /** RC: el trabajador devuelve el saldo a favor; entra al banco contra la cuenta del anticipo. */
  reintegrar(v: DetalleViatico): void {
    const f = this.formReintegro();
    if (!f?.banco || this.trabajando()) return;
    this.trabajando.set(true);
    this.api.viaticoReintegro(v.id, f.banco, f.fecha || null).subscribe({
      next: r => {
        this.trabajando.set(false);
        this.formReintegro.set(null);
        const d = normDetalleViatico(r);
        this.viatico.set(d);
        this.cargarViaticos();
        this.ctx.avisarCambios();
        void Swal.fire({
          icon: 'success', title: `Reintegro de ${v.numero} registrado`, html: `Entraron <b>${pesos(d.reintegrado ?? v.saldo ?? 0)}</b> al banco contra el anticipo.`,
          showCancelButton: !!d.reintegro_entry_id, confirmButtonText: d.reintegro_entry_id ? 'Ver el comprobante' : 'Listo', cancelButtonText: 'Cerrar',
        }).then(x => { if (x.isConfirmed && d.reintegro_entry_id) this.verComprobante(d.reintegro_entry_id, `Reintegro ${v.numero}`); });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo registrar el reintegro', text: mensajeError(e) }); },
    });
  }

  abrirGiro(): void { this.formGiro.set({ banco: this.bancos()[0]?.id ?? '', fecha: hoyIso() }); }

  girar(v: DetalleViatico): void {
    const f = this.formGiro();
    if (!f?.banco || this.trabajando()) return;
    this.trabajando.set(true);
    this.api.viaticoGirar(v.id, f.banco, f.fecha || null).subscribe({
      next: r => { this.trabajando.set(false); this.formGiro.set(null); this.viatico.set(normDetalleViatico(r)); this.cargarViaticos(); this.ctx.avisarCambios(); this.aviso(`${v.numero} girado`); },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo girar', text: mensajeError(e) }); },
    });
  }

  abrirGastoV(): void {
    const v = this.viatico();
    this.formGastoV.set({ fecha: v?.fecha_salida ?? hoyIso(), concepto: '', cuenta: '519595', cc: v?.cc ?? '', terceroId: null, valor: '', ref: '', archivo: null });
    this.consultarExigeCc('519595');
  }
  /** La cuenta por defecto (o la que se escriba) puede exigir centro de costo: se avisa antes de que el servidor responda 422. */
  private consultarExigeCc(codigo: string): void {
    this.cuentaExigeCc.set(null);
    if (!codigo) return;
    this.api.buscarCuentas(codigo, true, 5).pipe(catchError(() => of([] as Cuenta[]))).subscribe(cs => {
      const c = cs.find(x => x.codigo === codigo);
      if (this.formGastoV()?.cuenta === codigo) this.cuentaExigeCc.set(c ? !!c.exige_cc : null);
    });
  }
  cuentaGastoElegida(c: Cuenta | null): void { this.cuentaExigeCc.set(c ? !!c.exige_cc : null); }
  cuentaGastoCambio(codigo: string): void {
    this.cambiarGastoV({ cuenta: codigo });
    if (codigo.length >= 4) this.consultarExigeCc(codigo);
  }
  cambiarGastoV(c: Partial<{ fecha: string; concepto: string; cuenta: string; cc: string; terceroId: string | null; valor: string; ref: string; archivo: File | null }>): void {
    this.formGastoV.update(f => (f ? { ...f, ...c } : f));
  }
  readonly faltanGastoV = computed(() => {
    const f = this.formGastoV();
    if (!f) return [];
    const e: string[] = [];
    if (!f.concepto.trim()) e.push('concepto');
    if (!f.cuenta || !/^[5-7]/.test(f.cuenta)) e.push('cuenta de gasto (5, 6 o 7)');
    if (!((leerMonto(f.valor) ?? 0) > 0)) e.push('valor');
    if (!f.fecha) e.push('fecha');
    if (this.cuentaExigeCc() && !f.cc && !this.viatico()?.cc) e.push('centro de costo (la cuenta lo exige y el anticipo no tiene)');
    return e;
  });

  guardarGastoV(v: DetalleViatico): void {
    const f = this.formGastoV();
    if (!f || this.faltanGastoV().length || this.trabajando()) return;
    this.trabajando.set(true);
    const subir$: Observable<string | null> = f.archivo
      ? this.api.subirArchivos([f.archivo], 'SOPORTE').pipe(map(rs => { const x = (rs ?? [])[0] ?? {}; return ((x['archivo_id'] ?? x['archivoId'] ?? x['id']) as string) ?? null; }))
      : of(null);
    subir$.pipe(switchMap(archivo => this.api.viaticoGasto(v.id, {
      fecha: f.fecha, concepto: f.concepto.trim(), cuenta_gasto: f.cuenta, cc: f.cc || null, tercero_id: f.terceroId, valor: leerMonto(f.valor) ?? 0,
      soporte_ref: f.ref.trim() || null, archivo_id: archivo,
    }))).subscribe({
      next: r => { this.trabajando.set(false); this.formGastoV.set(null); this.viatico.set(normDetalleViatico(r)); this.cargarViaticos(); },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo registrar el gasto', text: mensajeError(e) }); },
    });
  }

  elegirArchivoV(ev: Event): void { this.cambiarGastoV({ archivo: (ev.target as HTMLInputElement).files?.[0] ?? null }); }

  abrirLegalizar(): void { this.formLegalizar.set({ cxp: '233595', fecha: hoyIso() }); }

  legalizar(v: DetalleViatico): void {
    const f = this.formLegalizar();
    if (!f || this.trabajando()) return;
    this.trabajando.set(true);
    this.api.viaticoLegalizar(v.id, f.cxp || null, f.fecha || null).subscribe({
      next: r => {
        this.trabajando.set(false);
        this.formLegalizar.set(null);
        const d = normDetalleViatico(r);
        this.viatico.set(d);
        this.cargarViaticos();
        this.ctx.avisarCambios();
        void Swal.fire({
          icon: 'success', title: `${v.numero} legalizado`,
          html: d.saldo !== null && d.saldo > 0 ? `El trabajador debe reintegrar <b>${pesos(d.saldo)}</b>.` : d.saldo !== null && d.saldo < 0 ? `Quedan <b>${pesos(-d.saldo)}</b> por pagar al trabajador.` : 'Sin diferencia.',
          showCancelButton: !!d.legalizacion_entry_id, confirmButtonText: d.legalizacion_entry_id ? 'Ver el comprobante' : 'Listo', cancelButtonText: 'Cerrar',
        }).then(x => { if (x.isConfirmed && d.legalizacion_entry_id) this.verComprobante(d.legalizacion_entry_id, `Legalización ${v.numero}`); });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo legalizar', text: mensajeError(e) }); },
    });
  }

  // ── Cheques ──────────────────────────────────────────────────────────────
  cargarCheques(): void {
    this.cargandoCheques.set(true);
    this.errorCheques.set(null);
    this.api.parametro('tesoreria.cheques').pipe(catchError(() => of(null))).subscribe(p => {
      const v = p?.efectivo && !p.efectivo.pendiente ? p.efectivo.valor as Record<string, unknown> | null : null;
      this.montoDoble.set(v && v['monto_doble_aprobacion'] !== null && v['monto_doble_aprobacion'] !== undefined ? num(v['monto_doble_aprobacion']) : null);
    });
    this.api.chequeras().pipe(catchError(() => of([]))).subscribe(cs => this.chequeras.set(cs.map(c => ({
      id: String(c['id']), cuenta_bancaria_id: String(c['cuenta_bancaria_id']), cuenta: String(c['cuenta'] ?? ''), cuenta_numero: c['cuenta_numero'] ?? null, desde: num(c['desde']),
      hasta: num(c['hasta']), siguiente: num(c['siguiente']), disponibles: num(c['disponibles']), estado: String(c['estado']),
    }))));
    this.api.cheques({ cuenta: this.fChCuenta() || undefined, estado: this.fChEstado() || undefined }).subscribe({
      next: cs => { this.cheques.set(cs.map(normCheque)); this.cargandoCheques.set(false); },
      error: e => { this.cargandoCheques.set(false); this.errorCheques.set(mensajeError(e)); },
    });
    this.cargarCirculacion();
  }
  cargarCirculacion(): void {
    this.api.chequesEnCirculacion({ cuenta: this.circCuenta() || undefined, fecha: this.circFecha() || undefined }).pipe(catchError(() => of(null))).subscribe(r => this.circulacion.set(r ? {
      fecha: String(r['fecha']), total: num(r['total']), dias_alerta: num(r['dias_alerta']), antiguos: num(r['antiguos']),
      cheques: ((r['cheques'] ?? []) as Record<string, any>[]).map(c => ({ id: String(c['id']), numero: num(c['numero']), fecha: String(c['fecha']), valor: num(c['valor']), estado: String(c['estado']),
        beneficiario: c['beneficiario'] ?? null, cuenta: String(c['cuenta'] ?? ''), dias: num(c['dias']), antiguo: !!c['antiguo'] })),
    } : null));
  }

  abrirChequera(): void { this.formChequera.set({ banco: this.bancos()[0]?.id ?? '', desde: '', hasta: '' }); }
  crearChequera(): void {
    const f = this.formChequera();
    const d = Math.round(leerMonto(f?.desde ?? '') ?? 0), h = Math.round(leerMonto(f?.hasta ?? '') ?? 0);
    if (!f?.banco || !(d > 0) || h < d || this.trabajando()) return;
    this.trabajando.set(true);
    this.api.chequeraCrear(f.banco, d, h).subscribe({
      next: () => { this.trabajando.set(false); this.formChequera.set(null); this.cargarCheques(); this.aviso(`Chequera ${d}–${h} creada`); },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo crear la chequera', text: mensajeError(e) }); },
    });
  }
  async anularNumero(c: Chequera): Promise<void> {
    const r = await Swal.fire({
      icon: 'warning', title: `Anular el cheque n.º ${c.siguiente}`,
      html: `<div style="font-size:14px">${escapar(c.cuenta)} ${escapar(c.cuenta_numero ?? '')}. Solo se anula sin girar el <b>siguiente</b> número de la chequera (dañado, mal diligenciado, extraviado). No genera asiento.</div>`,
      input: 'text', inputLabel: 'Motivo', inputPlaceholder: 'Se dañó al imprimir…', inputValidator: v => (!v?.trim() ? 'Escriba el motivo' : null),
      showCancelButton: true, confirmButtonText: 'Anular número', cancelButtonText: 'Cancelar', confirmButtonColor: '#DC2626',
    });
    if (!r.isConfirmed) return;
    this.api.chequeraAnularNumero(c.id, c.siguiente, String(r.value).trim()).subscribe({
      next: () => { this.cargarCheques(); this.aviso(`Número ${c.siguiente} anulado`); },
      error: e => void Swal.fire({ icon: 'warning', title: 'No se pudo anular el número', text: mensajeError(e) }),
    });
  }

  abrirCheque(): void {
    const b = this.chequeras().find(c => c.estado === 'ACTIVA')?.cuenta_bancaria_id ?? this.bancos()[0]?.id ?? '';
    this.formCheque.set({ banco: b, beneficiarioId: null, valor: '', fecha: hoyIso(), cuenta: '220505', cc: '', concepto: '', documento: '' });
  }
  cambiarCheque(c: Partial<FormCheque>): void { this.formCheque.update(f => (f ? { ...f, ...c } : f)); }
  girarCheque(): void {
    const f = this.formCheque(), p = this.previaCheque();
    if (!f || !p || p.faltan.length || this.trabajando()) return;
    this.trabajando.set(true);
    this.api.chequeGirar({ cuenta_bancaria_id: f.banco, beneficiario_id: f.beneficiarioId!, valor: p.valor, fecha: f.fecha || null, cuenta_debito: f.cuenta, cc: f.cc || null,
      concepto: f.concepto.trim() || null, documento_ref: f.documento.trim() || null }).subscribe({
      next: r => {
        this.trabajando.set(false);
        this.formCheque.set(null);
        const c = normCheque(r);
        if (c.entry_id) this.ctx.avisarCambios();
        this.cargarCheques();
        void Swal.fire({
          icon: 'success', title: `Cheque n.º ${c.numero} ${c.estado === 'POR_APROBAR' ? 'por aprobar' : 'girado'}`,
          html: c.estado === 'POR_APROBAR' ? `Supera el monto de la política: <b>lo aprueba otra persona</b> y entonces se contabiliza el CE.` : `${escapar(c.beneficiario ?? '')} · <b>${pesos(c.valor)}</b>`,
          showCancelButton: !!c.entry_id, confirmButtonText: c.entry_id ? 'Ver el comprobante' : 'Listo', cancelButtonText: 'Cerrar',
        }).then(x => { if (x.isConfirmed && c.entry_id) this.verComprobante(c.entry_id, `Cheque ${c.numero}`); });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo girar', text: mensajeError(e) }); },
    });
  }
  aprobarCheque(c: Cheque): void {
    this.api.chequeAprobar(c.id).subscribe({
      next: () => { this.ctx.avisarCambios(); this.cargarCheques(); this.aviso(`Cheque ${c.numero} aprobado y contabilizado`); },
      error: e => void Swal.fire({ icon: 'warning', title: 'No se pudo aprobar', text: mensajeError(e) }),
    });
  }
  async entregarCheque(c: Cheque): Promise<void> {
    const r = await Swal.fire({ icon: 'question', title: `Entregar el cheque n.º ${c.numero}`, input: 'text', inputLabel: 'Quién lo recibe', inputValue: c.beneficiario ?? '',
      inputValidator: v => (!v?.trim() ? 'Diga quién lo recibe' : null), showCancelButton: true, confirmButtonText: 'Entregar', cancelButtonText: 'Cancelar' });
    if (!r.isConfirmed) return;
    this.api.chequeEntregar(c.id, String(r.value).trim()).subscribe({
      next: () => { this.cargarCheques(); this.aviso(`Cheque ${c.numero} entregado`); },
      error: e => void Swal.fire({ icon: 'warning', title: 'No se pudo entregar', text: mensajeError(e) }),
    });
  }
  async cobrarCheque(c: Cheque): Promise<void> {
    const r = await Swal.fire({ icon: 'question', title: `Cheque n.º ${c.numero} cobrado`, input: 'date', inputLabel: 'Fecha en que el banco lo pagó', inputValue: hoyIso(),
      showCancelButton: true, confirmButtonText: 'Marcar cobrado', cancelButtonText: 'Cancelar' });
    if (!r.isConfirmed) return;
    this.api.chequeCobrar(c.id, String(r.value || '') || null).subscribe({
      next: () => { this.cargarCheques(); this.aviso(`Cheque ${c.numero} cobrado`); },
      error: e => void Swal.fire({ icon: 'warning', title: 'No se pudo marcar', text: mensajeError(e) }),
    });
  }
  async anularCheque(c: Cheque): Promise<void> {
    const r = await Swal.fire({
      icon: 'warning', title: `Anular el cheque n.º ${c.numero}`,
      html: `<div style="font-size:14px">${escapar(c.beneficiario ?? '')} · ${pesos(c.valor)}.${c.entry_id ? ' Se reversa el comprobante de egreso.' : ''}</div>`,
      input: 'text', inputLabel: 'Motivo', inputValidator: v => (!v?.trim() ? 'Escriba el motivo' : null),
      showCancelButton: true, confirmButtonText: 'Anular cheque', cancelButtonText: 'Cancelar', confirmButtonColor: '#DC2626',
    });
    if (!r.isConfirmed) return;
    this.api.chequeAnular(c.id, String(r.value).trim()).subscribe({
      next: () => { if (c.entry_id) this.ctx.avisarCambios(); this.cargarCheques(); this.aviso(`Cheque ${c.numero} anulado`); },
      error: e => void Swal.fire({ icon: 'warning', title: 'No se pudo anular', text: mensajeError(e) }),
    });
  }
  textoCheque(e: string): string { return ESTADOS_CHEQUE[e] || e; }
  claseCheque(e: string): string {
    return e === 'COBRADO' ? 'fin-chip fin-chip--ok' : e === 'POR_APROBAR' ? 'fin-chip fin-chip--warn' : e === 'ANULADO' ? 'fin-chip' : e === 'ENTREGADO' ? 'fin-chip fin-chip--violeta' : 'fin-chip fin-chip--info';
  }

  // ── GMF ──────────────────────────────────────────────────────────────────
  cargarGmf(): void {
    this.cargandoGmf.set(true);
    this.errorGmf.set(null);
    this.api.gmf(this.gmfAnio(), this.gmfPeriodo()).subscribe({
      next: g => { this.gmf.set(normGmf(g)); this.cargandoGmf.set(false); },
      error: e => { this.cargandoGmf.set(false); this.errorGmf.set(mensajeError(e)); },
    });
  }
  cambiarGmf(a: number, p: number): void { this.gmfAnio.set(a); this.gmfPeriodo.set(p); this.cargarGmf(); }
  hallazgoGmf(c: string): { titulo: string; texto: string } { return HALLAZGOS_GMF[c] ?? { titulo: c, texto: '' }; }

  // ── Presentación ─────────────────────────────────────────────────────────
  verComprobante(id: string | null, titulo = 'Comprobante'): void { if (id) this.panel.abrir({ tipo: 'comprobante', id, titulo }); }
  verTercero(id: string | null, nombre: string): void { if (id) this.panel.abrir({ tipo: 'tercero', id, titulo: nombre }); }
  private aviso(t: string): void { void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2400, showConfirmButton: false, title: t }); }
  nombreBanco(id: string): Banco | null { return this.bancos().find(b => b.id === id) ?? null; }
  claseEstado(e: string): string {
    if (e === 'ANULADO') return 'fin-chip';
    if (['DESEMBOLSADO', 'GIRADO'].includes(e)) return 'fin-chip fin-chip--info';
    if (['PAGADO', 'LEGALIZADO', 'PAGADA'].includes(e)) return 'fin-chip fin-chip--ok';
    if (['EN_APROBACION', 'SOLICITADO', 'PARCIAL'].includes(e)) return 'fin-chip fin-chip--warn';
    if (['APROBADO'].includes(e)) return 'fin-chip fin-chip--violeta';
    if (['RECHAZADO', 'VENCIDA'].includes(e)) return 'fin-chip fin-chip--danger';
    return 'fin-chip';
  }
  textoPrestamo(e: string): string { return ESTADOS_PRESTAMO[e] || e; }
  textoViatico(e: string): string { return ESTADOS_VIATICO[e] || e; }
  gastado(v: Viatico): number { return v.gastado ?? v.gastos_registrados; }
  /** Legalizado con saldo a favor de la empresa y sin reintegro registrado. */
  porReintegrar(v: Viatico): boolean { return v.estado === 'LEGALIZADO' && (v.saldo ?? 0) > 0 && !v.reintegro_entry_id; }
  saldoViatico(v: Viatico): number { return v.saldo ?? sumar([v.monto, -v.gastos_registrados]); }
  motivoNoAprobar(p: { puedo_aprobar: boolean; creado_por: string | null }): string | null {
    return p.puedo_aprobar ? null : `Usted lo registró${p.creado_por ? ` (${p.creado_por})` : ''}: lo aprueba otra persona`;
  }
  cerrarPrestamo(): void { this.prestamo.set(null); this.formDesembolso.set(null); }
  cerrarViatico(): void { this.viatico.set(null); this.formGiro.set(null); this.formLegalizar.set(null); this.formGastoV.set(null); this.formReintegro.set(null); }
  escDetalle(): void { if (!this.panel.abierto()) { this.cerrarPrestamo(); this.cerrarViatico(); } }
}

// ── Utilidades ───────────────────────────────────────────────────────────────

function num(v: unknown): number { const n = typeof v === 'number' ? v : Number(v ?? 0); return Number.isFinite(n) ? n : 0; }
function numONull(v: unknown): number | null { return v === null || v === undefined ? null : num(v); }

function iso(d: Date): string { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function ultimoDia(a: number, m: number): number { return new Date(a, m + 1, 0).getDate(); }
function finDeMes(fecha: string, masMeses = 0): string {
  const [a, m] = fecha.split('-').map(Number);
  const d = new Date(a, m - 1 + masMeses, 1);
  return iso(new Date(d.getFullYear(), d.getMonth(), ultimoDia(d.getFullYear(), d.getMonth())));
}

/** Igual que el servidor: MENSUAL → último día del mes siguiente; QUINCENAL → 15 o fin de mes. */
function siguientePago(fecha: string, frecuencia: Frecuencia): string {
  const [a, m, d] = fecha.split('-').map(Number);
  if (frecuencia === 'MENSUAL') return finDeMes(fecha, 1);
  if (d < 15) return iso(new Date(a, m - 1, 15));
  const fin = ultimoDia(a, m - 1);
  return d < fin ? iso(new Date(a, m - 1, fin)) : iso(new Date(a, m, 15));
}

function normPrestamo(p: Prestamo): Prestamo {
  return { ...p, monto: num(p.monto), cuotas: num(p.cuotas), valor_cuota: num(p.valor_cuota), saldo: num(p.saldo), pagado: num(p.pagado), puedo_aprobar: !!p.puedo_aprobar,
    motivo_anulacion: p.motivo_anulacion ?? null };
}
function normDetallePrestamo(r: Record<string, any>): DetallePrestamo {
  const p = normPrestamo(r as Prestamo) as DetallePrestamo;
  return { ...p, plan: ((r['plan'] ?? []) as Cuota[]).map(c => ({ ...c, cuota: num(c.cuota), valor: num(c.valor), pagado: num(c.pagado) })) };
}
/** En la lista `gastos` es la cantidad; en el detalle, el arreglo de gastos. */
function normViatico(r: Record<string, any>): Viatico {
  const v = r as Viatico;
  const gs = r['gastos'];
  return {
    ...v, monto: num(v.monto), gastado: numONull(v.gastado), saldo: numONull(v.saldo), gastos_registrados: num(v.gastos_registrados), cc: v.cc ?? null,
    n_gastos: Array.isArray(gs) ? gs.length : num(gs), sin_soporte: num(r['sin_soporte']), reintegrado: numONull(r['reintegrado']),
    reintegro_entry_id: (r['reintegro_entry_id'] as string) ?? null, motivo_anulacion: (r['motivo_anulacion'] as string) ?? null,
  };
}
function normDetalleViatico(r: Record<string, any>): DetalleViatico {
  const v = normViatico(r) as unknown as DetalleViatico;
  return {
    ...v, gastos: ((r['gastos'] ?? []) as GastoViaje[]).map(g => ({ ...g, valor: num(g.valor) })), total_gastos: num(r['total_gastos']), diferencia: num(r['diferencia']),
    puedo_aprobar: !!r['puedo_aprobar'], gastos_registrados: num(r['total_gastos']),
  };
}
function normCheque(r: Record<string, any>): Cheque {
  return {
    id: String(r['id']), numero: num(r['numero']), fecha: String(r['fecha'] ?? ''), valor: num(r['valor']), estado: String(r['estado']), concepto: r['concepto'] ?? null,
    documento_ref: r['documento_ref'] ?? null, entry_id: r['entry_id'] ?? null, entregado_a: r['entregado_a'] ?? null, cobrado_en: r['cobrado_en'] ?? null,
    motivo_anulacion: r['motivo_anulacion'] ?? null, beneficiario: r['beneficiario'] ?? null, cuenta: String(r['cuenta'] ?? ''), creado_por: r['creado_por'] ?? null, aprobado_por: r['aprobado_por'] ?? null,
  };
}
function normGmf(r: Record<string, any>): Gmf {
  return {
    anio: num(r['anio']), periodo: num(r['periodo']), tarifa_pct: numONull(r['tarifa_pct']), cuenta_gmf: (r['cuenta_gmf'] as string) ?? null,
    cuentas: ((r['cuentas'] ?? []) as FilaGmf[]).map(c => ({ ...c, salidas: num(c.salidas), exencion: numONull(c.exencion), base: num(c.base), esperado: numONull(c.esperado), causado: num(c.causado), diferencia: numONull(c.diferencia), exenta: !!c.exenta })),
    esperado: num(r['esperado']), causado: num(r['causado']), diferencia: num(r['diferencia']),
    hallazgos: ((r['hallazgos'] ?? []) as { codigo: string; mensaje: string }[]).map(h => ({ codigo: String(h.codigo), mensaje: String(h.mensaje ?? '') })),
  };
}
