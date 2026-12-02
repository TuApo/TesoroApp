import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Observable, of } from 'rxjs';
import { catchError, debounceTime, distinctUntilChanged, map, switchMap } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { ArrendamientoIn, FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { Cuenta, MESES, MESES_CORTOS } from '../../core/fincore.models';
import { cifra, compacto, fechaCorta, fechaHora, hoyIso, leerMonto, pesos, sumar } from '../../core/formato';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';
import { SelectorTercero } from '../../components/selector-tercero/selector-tercero';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';

// ── Contrato del backend (ArrendamientosService) [ACT-01] ────────────────────

type Vista = 'contratos' | 'causacion';
type TipoBien = 'INMUEBLE' | 'VEHICULO' | 'EQUIPO' | 'OTRO';
type Pago = 'VENCIDO' | 'ANTICIPADO';
type Exencion = 'NINGUNA' | 'CORTO_PLAZO' | 'BAJO_VALOR';
type ClaveCuenta = 'activo' | 'depreciacion' | 'gasto_depreciacion' | 'pasivo' | 'intereses' | 'pago' | 'contrapartida_inicial';

interface Contrato {
  id: string; numero: string; descripcion: string; tipo_bien: TipoBien; fecha_inicio: string; plazo_meses: number; canon: number; pago: Pago; tasa_anual: number;
  exencion: Exencion; estado: string; pasivo_inicial: number; activo_inicial: number; pasivo_saldo: number; activo_valor: number; dep_acum: number;
  derecho_uso_neto: number; causado_hasta: string | null; cc: string | null; sede: string | null; arrendador: string | null; arrendador_documento: string | null;
}
interface MesTabla { mes: number; fecha: string; saldo_inicial: number; interes: number; pago: number; saldo_final: number; depreciacion: number; causado?: boolean }
interface Evento { id: number; tipo: string; fecha: string; valor: number | null; detalle: Record<string, unknown> | null; entry_id: string | null; por: string | null; creado_en: string | null }
interface Detalle extends Contrato {
  arrendador_id: string; arrendador_ref: { id: string; nombre: string; numero: string } | null; costos_directos: number; incentivos: number;
  cuentas: Record<ClaveCuenta, string | null>; reconocimiento_entry_id: string | null; documento_ref: string | null; archivo_id: string | null;
  creado_por: string | null; creado_por_ref: string | null; aprobado_por: string | null; pasivo_corriente: number; pasivo_no_corriente: number;
  tabla: MesTabla[]; eventos: Evento[];
}
interface Resumen {
  anio: number; derecho_uso_neto: number; pasivo_corriente: number; pasivo_no_corriente: number; gasto_intereses: number; gasto_depreciacion: number; pagos: number;
  por_tipo: { tipo_bien: string; contratos: number; derecho_uso_neto: number; pasivo_corriente: number; pasivo_no_corriente: number }[];
  exentos: { exencion: string; contratos: number; canon_mensual: number }[];
}
interface Previa {
  exencion: Exencion; plazo: number; canon: number; pago: Pago; total_pagos: number; pasivo_inicial: number; activo_inicial: number; tasa_mensual: number | null;
  total_intereses: number; depreciacion_mensual: number; tabla: MesTabla[]; explicacion: string; avisos: { codigo: string; mensaje: string }[]; cuentas: Record<string, string | null>;
}
interface LineaCausacion {
  lease_id: string; numero: string; descripcion: string; meses: number; desde_mes: number; hasta_mes: number; interes: number; pago: number; depreciacion: number;
  saldo_pasivo: number; termina: boolean;
}
interface Causacion {
  anio: number; periodo: number; contratos: number; total_interes: number; total_pago: number; total_depreciacion: number;
  hallazgos: { codigo: string; mensaje: string; contrato?: string }[]; detalle: LineaCausacion[];
}
interface Corrida {
  id: string; anio: number; periodo: number; estado: string; contratos: number; total_interes: number; total_pago: number; total_depreciacion: number;
  entry_id: string | null; creado_por: string | null; creado_en: string | null;
}
interface Remedicion {
  mes_desde: number; canon_anterior: number; canon_nuevo: number; pasivo_antes: number; pasivo_remedido: number; ajuste: number; derecho_uso_nuevo: number; tabla: MesTabla[];
  entry_id?: string | null;
}
interface ValorDim { codigo: string; nombre: string }

interface FormContrato {
  paso: 1 | 2 | 3;
  arrendadorId: string | null; descripcion: string; tipoBien: TipoBien; inicio: string; plazo: string; canon: string; pago: Pago; tasa: string;
  costos: string; incentivos: string; exencion: Exencion; cc: string; sede: string; documento: string; archivo: File | null;
  cuentas: Record<ClaveCuenta, string>; nombres: Partial<Record<ClaveCuenta, string>>;
}

const CUENTAS: { clave: ClaveCuenta; nombre: string; ayuda: string; ejemplo: string }[] = [
  { clave: 'activo', nombre: 'Derecho de uso', ayuda: 'activo por el derecho de usar el bien', ejemplo: '1598…' },
  { clave: 'depreciacion', nombre: 'Depreciación acumulada', ayuda: 'del derecho de uso (cuenta correctora)', ejemplo: '1598…' },
  { clave: 'gasto_depreciacion', nombre: 'Gasto de depreciación', ayuda: 'depreciación mensual del derecho de uso', ejemplo: '5160…' },
  { clave: 'pasivo', nombre: 'Pasivo por arrendamiento', ayuda: 'valor presente de los cánones por pagar', ejemplo: '2120…' },
  { clave: 'intereses', nombre: 'Gasto por intereses', ayuda: 'interés mensual del pasivo', ejemplo: '5305…' },
  { clave: 'pago', nombre: 'Cuenta que recibe el canon', ayuda: 'CxP del arrendador (o el gasto donde se causa su factura)', ejemplo: '2205…' },
  { clave: 'contrapartida_inicial', nombre: 'Contrapartida inicial', ayuda: 'costos directos, primer canon anticipado e incentivos', ejemplo: '2205… / 1110…' },
];
const TIPOS_BIEN: { v: TipoBien; t: string; icono: string }[] = [
  { v: 'INMUEBLE', t: 'Inmueble', icono: 'apartment' }, { v: 'VEHICULO', t: 'Vehículo', icono: 'directions_car' },
  { v: 'EQUIPO', t: 'Equipo', icono: 'devices' }, { v: 'OTRO', t: 'Otro', icono: 'category' },
];
const ESTADOS: Record<string, string> = { BORRADOR: 'Borrador', VIGENTE: 'Vigente', TERMINADO: 'Terminado', ANULADO: 'Anulado' };
const EXENCIONES: Record<Exencion, string> = { NINGUNA: 'Se reconoce', CORTO_PLAZO: 'Exento · corto plazo', BAJO_VALOR: 'Exento · bajo valor' };
const EVENTOS: Record<string, { nombre: string; icono: string }> = {
  REGISTRO: { nombre: 'Registro', icono: 'edit_note' }, RECONOCIMIENTO: { nombre: 'Reconocimiento', icono: 'verified' },
  REMEDICION: { nombre: 'Reajuste del canon', icono: 'trending_up' }, ANULACION: { nombre: 'Anulación', icono: 'block' }, TERMINACION: { nombre: 'Terminación', icono: 'event_busy' },
};
const POR_PAGINA = 12;

/**
 * Arrendamientos NIIF 16 [ACT-01]: tablero con las revelaciones (derecho de uso, pasivo corriente y no corriente, gasto
 * del año, exentos), asistente de contrato con vista previa en vivo de la tabla, detalle con la amortización causada,
 * aprobación por otra persona, reajuste del canon (remedición) y la causación mensual con su historial.
 */
@Component({
  selector: 'app-fin-arrendamientos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatIconModule, MatTooltipModule, SelectorCuenta, SelectorTercero],
  templateUrl: './arrendamientos.html',
  styleUrls: ['../../styles/fin-comun.css', './arrendamientos.css'],
})
export class Arrendamientos {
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
  readonly cuentasDef = CUENTAS;
  readonly tiposBien = TIPOS_BIEN;
  readonly estados = ESTADOS;
  readonly Math = Math;
  readonly rutaParametros = '/dashboard/contabilidad/parametros';

  readonly vista = signal<Vista>('contratos');
  readonly trabajando = signal(false);
  readonly miRef = signal<string | null>(null);
  readonly dims = signal<Record<string, ValorDim[]>>({});
  readonly ccs = computed<ValorDim[]>(() => this.dims()['CC'] || []);
  readonly sedes = computed<ValorDim[]>(() => this.dims()['SEDE'] || []);

  // ── Tablero ──────────────────────────────────────────────────────────────
  readonly anioResumen = signal(new Date().getFullYear());
  readonly resumen = signal<Resumen | null>(null);
  readonly contratos = signal<Contrato[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly filtroEstado = signal('');
  readonly anios = computed(() => { const a = new Date().getFullYear(); return [a + 1, a, a - 1, a - 2]; });

  // ── Detalle ──────────────────────────────────────────────────────────────
  readonly detalle = signal<Detalle | null>(null);
  readonly cargandoDetalle = signal(false);
  readonly paginaTabla = signal(0);
  readonly formReajuste = signal<{ desde: string; canon: string; motivo: string } | null>(null);
  readonly reajuste = signal<Remedicion | null>(null);
  readonly errorReajuste = signal<string | null>(null);
  readonly calculandoReajuste = signal(false);
  readonly paginaReajuste = signal(0);

  // ── Asistente ────────────────────────────────────────────────────────────
  readonly form = signal<FormContrato | null>(null);
  readonly politica = signal<Record<string, string> | null>(null);
  readonly sugerencia = signal<{ numero: string; cuentas: Record<ClaveCuenta, string | null> } | null>(null);
  readonly previa = signal<Previa | null>(null);
  readonly errorPrevia = signal<string | null>(null);
  readonly calculando = signal(false);
  readonly paginaPrevia = signal(0);

  // ── Causación ────────────────────────────────────────────────────────────
  readonly anioCaus = signal(new Date().getFullYear());
  readonly periodoCaus = signal(new Date().getMonth() + 1);
  readonly causacion = signal<Causacion | null>(null);
  readonly cargandoCaus = signal(false);
  readonly errorCaus = signal<string | null>(null);
  readonly corridas = signal<Corrida[]>([]);
  private mesElegido = false;

  // ── Derivados ────────────────────────────────────────────────────────────
  readonly visibles = computed(() => { const f = this.filtroEstado(); return this.contratos().filter(c => !f || c.estado === f); });
  readonly conteo = computed(() => { const m: Record<string, number> = {}; for (const c of this.contratos()) m[c.estado] = (m[c.estado] ?? 0) + 1; return m; });
  readonly porAprobar = computed(() => this.contratos().filter(c => c.estado === 'BORRADOR').length);
  readonly exentos = computed(() => {
    const es = this.resumen()?.exentos ?? [];
    return { n: es.reduce((a, e) => a + e.contratos, 0), canon: sumar(es.map(e => e.canon_mensual)) };
  });
  readonly totalesTabla = computed(() => {
    const cs = this.visibles().filter(c => c.estado === 'VIGENTE' || c.estado === 'TERMINADO');
    return { pasivo: sumar(cs.map(c => c.pasivo_saldo)), neto: sumar(cs.map(c => c.derecho_uso_neto)) };
  });

  readonly ultimaCorrida = computed(() => this.corridas().filter(c => c.estado === 'CONTABILIZADA').sort((a, b) => b.anio * 100 + b.periodo - (a.anio * 100 + a.periodo))[0] ?? null);
  readonly corridaDelMes = computed(() => this.corridas().find(c => c.estado === 'CONTABILIZADA' && c.anio === this.anioCaus() && c.periodo === this.periodoCaus()) ?? null);

  /** Canon que rige hoy: el del próximo mes sin causar (un reajuste futuro ya cambia el canon del contrato). */
  readonly canonVigente = computed(() => {
    const d = this.detalle();
    if (!d) return null;
    const prox = d.tabla.find(m => !m.causado) ?? d.tabla[d.tabla.length - 1];
    return prox ? prox.pago || d.canon : d.canon;
  });
  readonly proximoMes = computed(() => this.detalle()?.tabla.find(m => !m.causado)?.mes ?? null);
  readonly paginasTabla = computed(() => Math.max(1, Math.ceil((this.detalle()?.tabla.length ?? 0) / POR_PAGINA)));
  readonly filasTabla = computed(() => (this.detalle()?.tabla ?? []).slice(this.paginaTabla() * POR_PAGINA, (this.paginaTabla() + 1) * POR_PAGINA));
  readonly causadoTotales = computed(() => {
    const ms = (this.detalle()?.tabla ?? []).filter(m => m.causado);
    return { n: ms.length, interes: sumar(ms.map(m => m.interes)), pago: sumar(ms.map(m => m.pago)), dep: sumar(ms.map(m => m.depreciacion)) };
  });
  readonly motivoNoAprobar = computed(() => {
    const d = this.detalle();
    if (!d || d.estado !== 'BORRADOR') return null;
    return d.creado_por_ref && d.creado_por_ref === this.miRef() ? `Usted lo registró${d.creado_por ? ` (${d.creado_por})` : ''}: lo aprueba otra persona` : null;
  });
  readonly filasReajuste = computed(() => (this.reajuste()?.tabla ?? []).slice(this.paginaReajuste() * POR_PAGINA, (this.paginaReajuste() + 1) * POR_PAGINA));
  readonly paginasReajuste = computed(() => Math.max(1, Math.ceil((this.reajuste()?.tabla.length ?? 0) / POR_PAGINA)));

  /** Validación del asistente por paso. */
  readonly faltan = computed(() => {
    const f = this.form();
    if (!f) return { datos: [] as string[], cuentas: [] as string[] };
    const d: string[] = [];
    const plazo = leerMonto(f.plazo) ?? 0, canon = leerMonto(f.canon) ?? 0, tasa = leerMonto(f.tasa);
    if (!f.arrendadorId) d.push('arrendador');
    if (!f.descripcion.trim()) d.push('bien arrendado');
    if (!f.inicio) d.push('fecha de inicio');
    if (!(plazo >= 1 && plazo <= 600 && Number.isInteger(plazo))) d.push('plazo (1 a 600 meses)');
    if (!(canon > 0)) d.push('canon');
    if (f.exencion === 'NINGUNA' && (tasa === null || tasa < 0 || tasa > 200)) d.push('tasa incremental (EA %)');
    const c: string[] = [];
    if (f.exencion === 'NINGUNA') {
      for (const x of CUENTAS) if (x.clave !== 'contrapartida_inicial' && !this.cuentaEfectiva(f, x.clave)) c.push(x.nombre.toLowerCase());
      if (this.pideContrapartida(f) && !this.cuentaEfectiva(f, 'contrapartida_inicial')) c.push('contrapartida inicial');
    }
    return { datos: d, cuentas: c };
  });

  /** Entrada para la vista previa en vivo (null mientras falten datos). */
  readonly entrada = computed<ArrendamientoIn | null>(() => {
    const f = this.form();
    // Sin las cuentas el servidor no calcula (422 CUENTAS): la previa arranca cuando datos y cuentas están completos.
    if (!f || this.faltan().datos.length || this.faltan().cuentas.length) return null;
    const cuentas: Record<string, string> = {};
    for (const x of CUENTAS) { const v = f.cuentas[x.clave]?.trim(); if (v) cuentas[x.clave] = v; }
    return {
      arrendador_id: f.arrendadorId!, descripcion: f.descripcion.trim(), tipo_bien: f.tipoBien, fecha_inicio: f.inicio, plazo_meses: Math.round(leerMonto(f.plazo) ?? 0),
      canon: leerMonto(f.canon) ?? 0, pago: f.pago, tasa_anual: f.exencion === 'NINGUNA' ? leerMonto(f.tasa) : (leerMonto(f.tasa) ?? null),
      costos_directos: leerMonto(f.costos) ?? 0, incentivos: leerMonto(f.incentivos) ?? 0, exencion: f.exencion, cc: f.cc || null, sede: f.sede || null,
      documento_ref: f.documento.trim() || null, cuentas: Object.keys(cuentas).length ? cuentas : null,
    };
  });
  readonly paginasPrevia = computed(() => Math.max(1, Math.ceil((this.previa()?.tabla.length ?? 0) / POR_PAGINA)));
  readonly filasPrevia = computed(() => (this.previa()?.tabla ?? []).slice(this.paginaPrevia() * POR_PAGINA, (this.paginaPrevia() + 1) * POR_PAGINA));
  readonly asientoReconocimiento = computed(() => {
    const p = this.previa(), f = this.form();
    if (!p || !f || p.exencion !== 'NINGUNA') return null;
    const contra = sumar([p.activo_inicial, -p.pasivo_inicial]);
    return {
      activo: this.cuentaEfectiva(f, 'activo'), pasivo: this.cuentaEfectiva(f, 'pasivo'), contrapartida: this.cuentaEfectiva(f, 'contrapartida_inicial'),
      derecho: p.activo_inicial, pasivoV: p.pasivo_inicial, contra,
    };
  });

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const v = q.get('vista') as Vista | null;
      if (v && (v === 'contratos' || v === 'causacion') && v !== this.vista()) this.elegirVista(v, false);
      const c = q.get('contrato');
      if (c && c !== this.detalle()?.id) this.abrir(c);
    });
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        if (!empresa) return;
        this.cerrar();
        this.cargar();
        this.cargarCorridas();
        this.api.estado().pipe(catchError(() => of({} as Record<string, any>))).subscribe(e => this.miRef.set((e['usuario'] as { ref?: string } | undefined)?.ref ?? null));
        this.api.dimensiones().pipe(catchError(() => of({ dimensiones: [], valores: [] }))).subscribe(d => {
          const m: Record<string, ValorDim[]> = {};
          for (const x of d.valores.filter(y => y.activa)) (m[x.dimension.toUpperCase()] ??= []).push({ codigo: x.codigo, nombre: x.nombre });
          this.dims.set(m);
        });
        this.api.parametro('arrendamientos.cuentas').pipe(catchError(() => of(null))).subscribe(p => {
          const v = p?.efectivo && !p.efectivo.pendiente ? p.efectivo.valor : null;
          this.politica.set(v && typeof v === 'object' ? (v as Record<string, string>) : null);
        });
      });
    });

    // Vista previa en vivo del contrato (espera a que el usuario deje de escribir).
    toObservable(this.entrada).pipe(
      debounceTime(450),
      map(e => (e ? JSON.stringify(e) : '')),
      distinctUntilChanged(),
      switchMap(txt => {
        if (!txt) { this.previa.set(null); this.errorPrevia.set(null); return of(null); }
        this.calculando.set(true);
        return this.api.arrendamientoPrevia(JSON.parse(txt) as ArrendamientoIn).pipe(
          map(r => ({ ok: normPrevia(r) as Previa | null, error: null as string | null })),
          catchError(e => of({ ok: null, error: mensajeError(e) })),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(r => {
      this.calculando.set(false);
      if (!r) return;
      this.previa.set(r.ok);
      this.errorPrevia.set(r.error);
      if (r.ok && this.paginaPrevia() >= Math.ceil(r.ok.tabla.length / POR_PAGINA)) this.paginaPrevia.set(0);
    });

    // Vista previa del reajuste del canon.
    toObservable(computed(() => {
      const f = this.formReajuste(), d = this.detalle();
      const canon = leerMonto(f?.canon ?? '') ?? 0;
      return f && d && /^\d{4}-\d{2}$/.test(f.desde) && canon > 0 ? JSON.stringify({ id: d.id, desde: `${f.desde}-01`, canon_nuevo: canon }) : '';
    })).pipe(
      debounceTime(400),
      distinctUntilChanged(),
      switchMap(txt => {
        if (!txt) { this.reajuste.set(null); this.errorReajuste.set(null); return of(null); }
        const x = JSON.parse(txt) as { id: string; desde: string; canon_nuevo: number };
        this.calculandoReajuste.set(true);
        return this.api.arrendamientoRemedicionPrevia(x.id, { desde: x.desde, canon_nuevo: x.canon_nuevo }).pipe(
          map(r => ({ ok: normRemedicion(r) as Remedicion | null, error: null as string | null })),
          catchError(e => of({ ok: null, error: mensajeError(e) })),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(r => {
      this.calculandoReajuste.set(false);
      if (!r) return;
      this.reajuste.set(r.ok);
      this.errorReajuste.set(r.error);
      this.paginaReajuste.set(0);
    });
  }

  // ── Carga ────────────────────────────────────────────────────────────────
  cargar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.arrendamientos().subscribe({
      next: cs => { this.contratos.set(cs.map(normContrato)); this.cargando.set(false); },
      error: e => { this.cargando.set(false); this.error.set(mensajeError(e, 'No se pudieron cargar los contratos')); },
    });
    this.cargarResumen();
  }

  cargarResumen(): void {
    this.api.arrendamientosResumen(this.anioResumen()).pipe(catchError(() => of(null))).subscribe(r => this.resumen.set(r ? normResumen(r) : null));
  }
  cambiarAnioResumen(a: number): void { this.anioResumen.set(a); this.cargarResumen(); }

  elegirVista(v: Vista, navegar = true): void {
    this.vista.set(v);
    if (v === 'causacion') { if (!this.corridas().length) this.cargarCorridas(); else if (!this.causacion()) this.cargarCausacion(); }
    if (navegar) void this.router.navigate([], { relativeTo: this.route, queryParams: { vista: v === 'contratos' ? null : v }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  // ── Detalle ──────────────────────────────────────────────────────────────
  abrir(id: string): void {
    if (this.detalle()?.id !== id) { this.detalle.set(null); this.formReajuste.set(null); this.reajuste.set(null); }
    this.cargandoDetalle.set(true);
    this.api.arrendamiento(id).subscribe({
      next: d => {
        const det = normDetalle(d);
        this.detalle.set(det);
        this.cargandoDetalle.set(false);
        // Página de la tabla: la del próximo mes por causar.
        const prox = det.tabla.findIndex(m => !m.causado);
        this.paginaTabla.set(Math.max(0, Math.floor((prox < 0 ? det.tabla.length - 1 : prox) / POR_PAGINA)));
      },
      error: e => { this.cargandoDetalle.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo abrir el contrato', text: mensajeError(e) }); },
    });
    void this.router.navigate([], { relativeTo: this.route, queryParams: { contrato: id }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  cerrar(): void {
    this.detalle.set(null);
    this.formReajuste.set(null);
    this.reajuste.set(null);
    if (this.route.snapshot.queryParamMap.get('contrato')) void this.router.navigate([], { relativeTo: this.route, queryParams: { contrato: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }
  escDetalle(): void { if (!this.panel.abierto()) this.cerrar(); }

  async aprobar(d: Detalle): Promise<void> {
    if (d.estado !== 'BORRADOR' || this.motivoNoAprobar() || this.trabajando()) return;
    const exento = d.exencion !== 'NINGUNA';
    const r = await Swal.fire({
      icon: 'question', title: `Aprobar ${d.numero}`,
      html: exento
        ? `<div style="font-size:14px;line-height:1.55">Contrato exento (${escapar(EXENCIONES[d.exencion])}): queda <b>vigente</b> sin asiento; el canon se lleva al gasto con la factura del arrendador.</div>`
        : `<div style="text-align:left;font-size:14px;line-height:1.6">Se reconoce con un comprobante CC del ${fechaCorta(d.fecha_inicio)}:
          <div>Débito ${escapar(d.cuentas.activo ?? '—')} derecho de uso <b>${pesos(d.activo_inicial)}</b></div>
          <div>Crédito ${escapar(d.cuentas.pasivo ?? '—')} pasivo por arrendamiento <b>${pesos(d.pasivo_inicial)}</b></div>
          ${Math.abs(d.activo_inicial - d.pasivo_inicial) >= 0.5 ? `<div>${d.activo_inicial > d.pasivo_inicial ? 'Crédito' : 'Débito'} ${escapar(d.cuentas.contrapartida_inicial ?? '—')} costos directos / primer canon / incentivos <b>${pesos(Math.abs(d.activo_inicial - d.pasivo_inicial))}</b></div>` : ''}
          <div style="margin-top:6px;opacity:.8;font-size:12.5px">Exige el período de ${MESES[Number(d.fecha_inicio.slice(5, 7)) - 1]} ${d.fecha_inicio.slice(0, 4)} abierto (subperíodo de activos).</div></div>`,
      showCancelButton: true, confirmButtonText: 'Aprobar y reconocer', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(true);
    this.api.arrendamientoAprobar(d.id).subscribe({
      next: x => {
        this.trabajando.set(false);
        const n = normDetalle(x);
        this.detalle.set(n);
        this.cargar();
        this.ctx.avisarCambios();
        void Swal.fire({
          icon: 'success', title: `${d.numero} ${exento ? 'vigente' : 'reconocido'}`,
          html: exento ? 'Quedó vigente como exento.' : `Derecho de uso <b>${pesos(n.activo_inicial)}</b> contra el pasivo <b>${pesos(n.pasivo_inicial)}</b>.`,
          showCancelButton: !!n.reconocimiento_entry_id, confirmButtonText: n.reconocimiento_entry_id ? 'Ver el comprobante' : 'Listo', cancelButtonText: 'Cerrar',
        }).then(z => { if (z.isConfirmed && n.reconocimiento_entry_id) this.verComprobante(n.reconocimiento_entry_id, `Reconocimiento ${d.numero}`); });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo aprobar', text: mensajeError(e) }); },
    });
  }

  async anular(d: Detalle): Promise<void> {
    if (d.estado !== 'BORRADOR' || this.trabajando()) return;
    const r = await Swal.fire({
      icon: 'warning', title: `Anular ${d.numero}`, html: `<div style="font-size:14px">${escapar(d.descripcion)}. Queda anulado sin asiento (está en borrador).</div>`,
      input: 'text', inputLabel: 'Motivo', inputPlaceholder: 'Se negoció otro contrato, datos errados…',
      inputValidator: v => (!v?.trim() ? 'Escriba el motivo' : null), showCancelButton: true, confirmButtonText: 'Anular contrato', cancelButtonText: 'Cancelar', confirmButtonColor: '#DC2626',
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(true);
    this.api.arrendamientoAnular(d.id, String(r.value).trim()).subscribe({
      next: x => { this.trabajando.set(false); this.detalle.set(normDetalle(x)); this.cargar(); this.aviso(`${d.numero} anulado`); },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo anular', text: mensajeError(e) }); },
    });
  }

  // ── Reajuste del canon (remedición NIIF 16.42) ───────────────────────────
  abrirReajuste(): void {
    const d = this.detalle();
    if (!d) return;
    const prox = d.tabla.find(m => !m.causado && m.mes >= 2);
    this.formReajuste.set({ desde: prox ? prox.fecha.slice(0, 7) : '', canon: '', motivo: '' });
  }
  cambiarReajuste(c: Partial<{ desde: string; canon: string; motivo: string }>): void { this.formReajuste.update(f => (f ? { ...f, ...c } : f)); }

  async confirmarReajuste(d: Detalle): Promise<void> {
    const f = this.formReajuste(), r = this.reajuste();
    if (!f || !r || !f.motivo.trim() || this.trabajando()) return;
    const ok = await Swal.fire({
      icon: 'question', title: `Reajustar ${d.numero}`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.6">Canon ${pesos(r.canon_anterior)} → <b>${pesos(r.canon_nuevo)}</b> desde el mes ${r.mes_desde} (${escapar(this.mesTexto(f.desde))}).
        <div>Pasivo ${pesos(r.pasivo_antes)} → <b>${pesos(r.pasivo_remedido)}</b>; ajuste al derecho de uso <b>${pesos(r.ajuste, { signo: true })}</b>.</div>
        <div style="margin-top:6px;opacity:.8;font-size:12.5px">Se contabiliza un comprobante CC con fecha ${escapar(this.mesTexto(f.desde))} y se recalcula la tabla desde ese mes.</div></div>`,
      showCancelButton: true, confirmButtonText: 'Reajustar', cancelButtonText: 'Cancelar',
    });
    if (!ok.isConfirmed) return;
    this.trabajando.set(true);
    this.api.arrendamientoRemedir(d.id, { desde: `${f.desde}-01`, canon_nuevo: r.canon_nuevo, motivo: f.motivo.trim() }).subscribe({
      next: x => {
        this.trabajando.set(false);
        const entry = (x['entry_id'] as string) ?? null;
        this.formReajuste.set(null);
        this.reajuste.set(null);
        this.abrir(d.id);
        this.cargar();
        this.ctx.avisarCambios();
        void Swal.fire({
          icon: 'success', title: `${d.numero} reajustado`, html: `Canon nuevo <b>${pesos(r.canon_nuevo)}</b> desde el mes ${r.mes_desde}.`,
          showCancelButton: !!entry, confirmButtonText: entry ? 'Ver el comprobante' : 'Listo', cancelButtonText: 'Cerrar',
        }).then(z => { if (z.isConfirmed && entry) this.verComprobante(entry, `Remedición ${d.numero}`); });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo reajustar', text: mensajeError(e) }); },
    });
  }

  // ── Asistente de contrato nuevo ──────────────────────────────────────────
  abrirNuevo(): void {
    const pol = this.politica() ?? {};
    const cuentas = Object.fromEntries(CUENTAS.map(c => [c.clave, pol[c.clave] ?? ''])) as Record<ClaveCuenta, string>;
    this.form.set({
      paso: 1, arrendadorId: null, descripcion: '', tipoBien: 'INMUEBLE', inicio: primeroDelMesSiguiente(), plazo: '36', canon: '', pago: 'VENCIDO', tasa: '',
      costos: '', incentivos: '', exencion: 'NINGUNA', cc: '', sede: '', documento: '', archivo: null, cuentas, nombres: {},
    });
    this.previa.set(null);
    this.errorPrevia.set(null);
    this.paginaPrevia.set(0);
    // Sin política: se ofrecen las cuentas del contrato más reciente que las tenga.
    this.sugerencia.set(null);
    if (!this.politica()) {
      const ultimo = [...this.contratos()].filter(c => c.exencion === 'NINGUNA' && c.estado !== 'ANULADO').sort((a, b) => b.numero.localeCompare(a.numero))[0];
      if (ultimo) this.api.arrendamiento(ultimo.id).pipe(catchError(() => of(null))).subscribe(d => {
        if (d) this.sugerencia.set({ numero: ultimo.numero, cuentas: normDetalle(d).cuentas });
      });
    }
  }
  cambiar(c: Partial<FormContrato>): void { this.form.update(f => (f ? { ...f, ...c } : f)); }
  cambiarCuenta(clave: ClaveCuenta, codigo: string): void { this.form.update(f => (f ? { ...f, cuentas: { ...f.cuentas, [clave]: codigo } } : f)); }
  nombreCuenta(clave: ClaveCuenta, c: Cuenta | null): void { this.form.update(f => (f ? { ...f, nombres: { ...f.nombres, [clave]: c?.nombre ?? '' } } : f)); }
  usarSugerencia(): void {
    const s = this.sugerencia();
    if (!s) return;
    this.form.update(f => (f ? { ...f, cuentas: Object.fromEntries(CUENTAS.map(c => [c.clave, s.cuentas[c.clave] ?? f.cuentas[c.clave] ?? ''])) as Record<ClaveCuenta, string> } : f));
  }
  elegirArchivo(ev: Event): void { this.cambiar({ archivo: (ev.target as HTMLInputElement).files?.[0] ?? null }); }

  irAPaso(p: 1 | 2 | 3): void {
    const f = this.form();
    if (!f) return;
    if (p > 1 && this.faltan().datos.length) return;
    if (p === 2 && f.exencion !== 'NINGUNA') p = 3;
    if (p === 3 && this.faltan().cuentas.length) return;
    this.cambiar({ paso: p });
  }
  siguiente(): void { const f = this.form(); if (f) this.irAPaso((f.paso === 1 ? (f.exencion === 'NINGUNA' ? 2 : 3) : 3) as 2 | 3); }
  anterior(): void { const f = this.form(); if (f) this.cambiar({ paso: f.paso === 3 && f.exencion === 'NINGUNA' ? 2 : 1 }); }

  registrar(): void {
    const f = this.form(), e = this.entrada();
    if (!f || !e || this.faltan().cuentas.length || !this.previa() || this.errorPrevia() || this.trabajando()) return;
    this.trabajando.set(true);
    const subir$: Observable<string | null> = f.archivo
      ? this.api.subirArchivos([f.archivo], 'SOPORTE').pipe(map(rs => { const x = (rs ?? [])[0] ?? {}; return ((x['archivo_id'] ?? x['archivoId'] ?? x['id']) as string) ?? null; }))
      : of(null);
    subir$.pipe(switchMap(archivo => this.api.arrendamientoRegistrar({ ...e, archivo_id: archivo }))).subscribe({
      next: r => {
        this.trabajando.set(false);
        this.form.set(null);
        const d = normDetalle(r);
        this.cargar();
        this.abrir(d.id);
        this.aviso(`${d.numero} registrado en borrador: lo aprueba otra persona`);
      },
      error: x => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo registrar', text: mensajeError(x) }); },
    });
  }

  /** La cuenta que usará el contrato: la escrita o la de la política. */
  cuentaEfectiva(f: FormContrato, clave: ClaveCuenta): string { return f.cuentas[clave]?.trim() || this.politica()?.[clave] || ''; }
  pideContrapartida(f: FormContrato): boolean { return (leerMonto(f.costos) ?? 0) > 0 || (leerMonto(f.incentivos) ?? 0) > 0 || f.pago === 'ANTICIPADO'; }

  // ── Causación mensual ────────────────────────────────────────────────────
  cargarCorridas(): void {
    this.api.arrendamientosCorridas().pipe(catchError(() => of([]))).subscribe(cs => {
      this.corridas.set(cs.map(normCorrida));
      if (!this.mesElegido) {
        const u = this.ultimaCorrida();
        if (u) { const sig = u.periodo === 12 ? { a: u.anio + 1, p: 1 } : { a: u.anio, p: u.periodo + 1 }; this.anioCaus.set(sig.a); this.periodoCaus.set(sig.p); }
      }
      if (this.vista() === 'causacion') this.cargarCausacion();
    });
  }

  cambiarMesCaus(a: number, p: number): void { this.mesElegido = true; this.anioCaus.set(a); this.periodoCaus.set(p); this.cargarCausacion(); }

  cargarCausacion(): void {
    this.cargandoCaus.set(true);
    this.errorCaus.set(null);
    this.api.arrendamientosCausacionPrevia(this.anioCaus(), this.periodoCaus()).subscribe({
      next: r => { this.causacion.set(normCausacion(r)); this.cargandoCaus.set(false); },
      error: e => { this.cargandoCaus.set(false); this.causacion.set(null); this.errorCaus.set(mensajeError(e)); },
    });
  }

  async causar(): Promise<void> {
    const c = this.causacion();
    if (!c || !c.contratos || this.corridaDelMes() || this.trabajando()) return;
    const r = await Swal.fire({
      icon: 'question', title: `Causar ${MESES[c.periodo - 1]} ${c.anio}`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.6"><b>${c.contratos}</b> contrato(s): interés <b>${pesos(c.total_interes)}</b>, canon <b>${pesos(c.total_pago)}</b>, depreciación <b>${pesos(c.total_depreciacion)}</b>.
        ${c.hallazgos.some(h => h.codigo === 'PUESTA_AL_DIA') ? '<div style="color:#B45309">Hay contratos atrasados: se causan todos sus meses pendientes.</div>' : ''}
        <div style="margin-top:6px;opacity:.8;font-size:12.5px">Un comprobante CC al cierre del mes. Los meses se causan en orden y solo se reversa la última corrida.</div></div>`,
      showCancelButton: true, confirmButtonText: 'Causar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(true);
    this.api.arrendamientosCausar(c.anio, c.periodo).subscribe({
      next: x => {
        this.trabajando.set(false);
        const entry = (x['entry_id'] as string) ?? null;
        this.ctx.avisarCambios();
        this.cargarCorridas();
        this.cargar();
        void Swal.fire({
          icon: 'success', title: `${MESES[c.periodo - 1]} ${c.anio} causado`, html: `${c.contratos} contrato(s) · interés ${pesos(c.total_interes)} · depreciación ${pesos(c.total_depreciacion)}`,
          showCancelButton: !!entry, confirmButtonText: entry ? 'Ver el comprobante' : 'Listo', cancelButtonText: 'Cerrar',
        }).then(z => { if (z.isConfirmed && entry) this.verComprobante(entry, `Arrendamientos ${this.mesCorto(c.anio, c.periodo)}`); });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo causar', text: mensajeError(e) }); },
    });
  }

  esUltima(c: Corrida): boolean { return c.estado === 'CONTABILIZADA' && this.ultimaCorrida()?.id === c.id; }

  async reversar(c: Corrida): Promise<void> {
    if (!this.esUltima(c) || this.trabajando()) return;
    const r = await Swal.fire({
      icon: 'warning', title: `Reversar ${MESES[c.periodo - 1]} ${c.anio}`,
      html: `<div style="font-size:14px">Se reversa el comprobante (interés ${pesos(c.total_interes)}, depreciación ${pesos(c.total_depreciacion)}) y los ${c.contratos} contrato(s) vuelven al saldo del mes anterior.</div>`,
      input: 'text', inputLabel: 'Motivo (queda en la bitácora)', inputValidator: v => (!v?.trim() ? 'Escriba el motivo' : null),
      showCancelButton: true, confirmButtonText: 'Reversar', cancelButtonText: 'Cancelar', confirmButtonColor: '#DC2626',
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(true);
    this.api.arrendamientosReversarCorrida(c.id, String(r.value).trim()).subscribe({
      next: () => {
        this.trabajando.set(false);
        this.ctx.avisarCambios();
        this.mesElegido = true;
        this.anioCaus.set(c.anio);
        this.periodoCaus.set(c.periodo);
        this.cargarCorridas();
        this.cargar();
        this.aviso(`Causación de ${MESES[c.periodo - 1]} reversada`);
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo reversar', text: mensajeError(e) }); },
    });
  }

  // ── Presentación ─────────────────────────────────────────────────────────
  verComprobante(id: string | null | undefined, titulo = 'Comprobante'): void { if (id) this.panel.abrir({ tipo: 'comprobante', id, titulo }); }
  verTercero(id: string | null | undefined, nombre: string | null): void { if (id) this.panel.abrir({ tipo: 'tercero', id, titulo: nombre ?? 'Arrendador' }); }
  verParametro(): void { this.panel.abrir({ tipo: 'parametro', clave: 'arrendamientos.cuentas' }); }
  private aviso(t: string): void { void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2600, showConfirmButton: false, title: t }); }

  textoEstado(e: string): string { return ESTADOS[e] || e; }
  claseEstado(e: string): string {
    return e === 'VIGENTE' ? 'fin-chip fin-chip--ok' : e === 'BORRADOR' ? 'fin-chip fin-chip--warn' : e === 'TERMINADO' ? 'fin-chip fin-chip--info' : 'fin-chip';
  }
  textoExencion(e: Exencion): string { return EXENCIONES[e] ?? e; }
  textoTipo(t: string): string { return TIPOS_BIEN.find(x => x.v === t)?.t ?? t; }
  iconoTipo(t: string): string { return TIPOS_BIEN.find(x => x.v === t)?.icono ?? 'category'; }
  eventoInfo(t: string): { nombre: string; icono: string } { return EVENTOS[t] ?? { nombre: t, icono: 'history' }; }
  eventoTexto(e: Evento): string {
    const d = e.detalle ?? {};
    switch (e.tipo) {
      case 'REMEDICION':
        return `Canon ${pesos(num(d['canon_anterior']))} → ${pesos(num(d['canon_nuevo']))} desde el mes ${d['mes_desde'] ?? '—'} · pasivo ${pesos(num(d['pasivo_antes']))} → ${pesos(num(d['pasivo_remedido']))}`
          + `${d['motivo'] ? ' · ' + d['motivo'] : ''}`;
      case 'RECONOCIMIENTO': return d['exento'] ? 'Exento: queda vigente sin asiento' : 'Derecho de uso contra el pasivo';
      case 'ANULACION': return String(d['motivo'] ?? '');
      case 'REGISTRO': return 'Queda en borrador hasta que otra persona lo apruebe';
      default: return Object.entries(d).map(([k, v]) => `${k}: ${v}`).join(' · ');
    }
  }
  hallazgoTexto(c: string): string {
    return c === 'PUESTA_AL_DIA' ? 'Puesta al día' : c === 'EXENTOS' ? 'Exentos' : c === 'CORTO_PLAZO_PENDIENTE' ? 'Tope de corto plazo sin validar' : c === 'BAJO_VALOR' ? 'Bajo valor' : c;
  }
  mesTexto(ym: string): string { const [a, m] = ym.split('-').map(Number); return a && m ? `${MESES[m - 1].toLowerCase()} de ${a}` : ym; }
  mesCorto(a: number, p: number): string { return `${MESES_CORTOS[p - 1]} ${a}`; }
  etiquetaPagina(tabla: MesTabla[], i: number): string {
    const ini = tabla[i * POR_PAGINA], fin = tabla[Math.min(tabla.length, (i + 1) * POR_PAGINA) - 1];
    return ini && fin ? `${this.fechaMes(ini.fecha)} – ${this.fechaMes(fin.fecha)}` : '';
  }
  finMes(a: number, p: number): string { const d = new Date(a, p, 0); return `${a}-${String(p).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  fechaMes(iso: string): string { const [a, m] = iso.split('-').map(Number); return `${MESES_CORTOS[m - 1]} ${String(a).slice(2)}`; }
  paginas(n: number): number[] { return Array.from({ length: n }, (_, i) => i); }
  pct(v: number | null, dec = 2): string { return v === null ? '—' : `${(Math.round(v * 10 ** dec) / 10 ** dec).toString().replace('.', ',')} %`; }
  plazoTexto(n: number): string { return n % 12 === 0 ? `${n} meses (${n / 12} año${n === 12 ? '' : 's'})` : `${n} meses`; }
  nombreDim(dim: string, codigo: string | null): string { return codigo ? this.dims()[dim]?.find(v => v.codigo === codigo)?.nombre ?? codigo : '—'; }
}

// ── Utilidades ───────────────────────────────────────────────────────────────

function num(v: unknown): number { const n = typeof v === 'number' ? v : Number(v ?? 0); return Number.isFinite(n) ? n : 0; }
function numONull(v: unknown): number | null { return v === null || v === undefined ? null : num(v); }
function primeroDelMesSiguiente(): string {
  const h = new Date(), d = new Date(h.getFullYear(), h.getMonth() + 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

function normMes(m: Record<string, any>): MesTabla {
  return { mes: num(m['mes']), fecha: String(m['fecha']), saldo_inicial: num(m['saldo_inicial']), interes: num(m['interes']), pago: num(m['pago']),
    saldo_final: num(m['saldo_final']), depreciacion: num(m['depreciacion']), causado: !!m['causado'] };
}
function normContrato(r: Record<string, any>): Contrato {
  return {
    id: String(r['id']), numero: String(r['numero']), descripcion: String(r['descripcion'] ?? ''), tipo_bien: (r['tipo_bien'] ?? 'OTRO') as TipoBien,
    fecha_inicio: String(r['fecha_inicio']), plazo_meses: num(r['plazo_meses']), canon: num(r['canon']), pago: (r['pago'] ?? 'VENCIDO') as Pago, tasa_anual: num(r['tasa_anual']),
    exencion: (r['exencion'] ?? 'NINGUNA') as Exencion, estado: String(r['estado']), pasivo_inicial: num(r['pasivo_inicial']), activo_inicial: num(r['activo_inicial']),
    pasivo_saldo: num(r['pasivo_saldo']), activo_valor: num(r['activo_valor']), dep_acum: num(r['dep_acum']),
    derecho_uso_neto: r['derecho_uso_neto'] === undefined ? sumar([num(r['activo_valor']), -num(r['dep_acum'])]) : num(r['derecho_uso_neto']),
    causado_hasta: (r['causado_hasta'] as string) ?? null, cc: (r['cc'] as string) ?? null, sede: (r['sede'] as string) ?? null,
    arrendador: typeof r['arrendador'] === 'string' ? r['arrendador'] : ((r['arrendador'] as { nombre?: string } | null)?.nombre ?? null),
    arrendador_documento: (r['arrendador_documento'] as string) ?? ((r['arrendador'] as { numero?: string } | null)?.numero ?? null),
  };
}
function normDetalle(r: Record<string, any>): Detalle {
  const c = normContrato(r);
  const a = r['arrendador'] && typeof r['arrendador'] === 'object' ? r['arrendador'] as { id: string; nombre: string; numero: string } : null;
  return {
    ...c, arrendador_id: String(r['arrendador_id'] ?? ''), arrendador_ref: a, costos_directos: num(r['costos_directos']), incentivos: num(r['incentivos']),
    cuentas: {
      activo: r['cuenta_activo'] ?? null, depreciacion: r['cuenta_depreciacion'] ?? null, gasto_depreciacion: r['cuenta_gasto_depreciacion'] ?? null,
      pasivo: r['cuenta_pasivo'] ?? null, intereses: r['cuenta_intereses'] ?? null, pago: r['cuenta_pago'] ?? null, contrapartida_inicial: r['cuenta_contrapartida_inicial'] ?? null,
    },
    reconocimiento_entry_id: r['reconocimiento_entry_id'] ?? null, documento_ref: r['documento_ref'] ?? null, archivo_id: r['archivo_id'] ?? null,
    creado_por: r['creado_por'] ?? null, creado_por_ref: r['creado_por_ref'] ?? null, aprobado_por: r['aprobado_por'] ?? null,
    pasivo_corriente: num(r['pasivo_corriente']), pasivo_no_corriente: num(r['pasivo_no_corriente']),
    tabla: ((r['tabla'] ?? []) as Record<string, any>[]).map(normMes),
    eventos: ((r['eventos'] ?? []) as Record<string, any>[]).map(e => ({
      id: num(e['id']), tipo: String(e['tipo']), fecha: String(e['fecha']), valor: numONull(e['valor']), entry_id: e['entry_id'] ?? null, por: e['por'] ?? null, creado_en: e['creado_en'] ?? null,
      detalle: e['detalle'] && typeof e['detalle'] === 'object' ? e['detalle'] as Record<string, unknown> : null,
    })),
  };
}
function normResumen(r: Record<string, any>): Resumen {
  return {
    anio: num(r['anio']), derecho_uso_neto: num(r['derecho_uso_neto']), pasivo_corriente: num(r['pasivo_corriente']), pasivo_no_corriente: num(r['pasivo_no_corriente']),
    gasto_intereses: num(r['gasto_intereses']), gasto_depreciacion: num(r['gasto_depreciacion']), pagos: num(r['pagos']),
    por_tipo: ((r['por_tipo'] ?? []) as Record<string, any>[]).map(x => ({ tipo_bien: String(x['tipo_bien']), contratos: num(x['contratos']), derecho_uso_neto: num(x['derecho_uso_neto']),
      pasivo_corriente: num(x['pasivo_corriente']), pasivo_no_corriente: num(x['pasivo_no_corriente']) })),
    exentos: ((r['exentos'] ?? []) as Record<string, any>[]).map(x => ({ exencion: String(x['exencion']), contratos: num(x['contratos']), canon_mensual: num(x['canon_mensual']) })),
  };
}
function normPrevia(r: Record<string, any>): Previa {
  return {
    exencion: (r['exencion'] ?? 'NINGUNA') as Exencion, plazo: num(r['plazo']), canon: num(r['canon']), pago: (r['pago'] ?? 'VENCIDO') as Pago, total_pagos: num(r['total_pagos']),
    pasivo_inicial: num(r['pasivo_inicial']), activo_inicial: num(r['activo_inicial']), tasa_mensual: numONull(r['tasa_mensual']), total_intereses: num(r['total_intereses']),
    depreciacion_mensual: num(r['depreciacion_mensual']), tabla: ((r['tabla'] ?? []) as Record<string, any>[]).map(normMes), explicacion: String(r['explicacion'] ?? ''),
    avisos: ((r['avisos'] ?? []) as { codigo: string; mensaje: string }[]), cuentas: (r['cuentas'] ?? {}) as Record<string, string | null>,
  };
}
function normRemedicion(r: Record<string, any>): Remedicion {
  return {
    mes_desde: num(r['mes_desde']), canon_anterior: num(r['canon_anterior']), canon_nuevo: num(r['canon_nuevo']), pasivo_antes: num(r['pasivo_antes']),
    pasivo_remedido: num(r['pasivo_remedido']), ajuste: num(r['ajuste']), derecho_uso_nuevo: num(r['derecho_uso_nuevo']),
    tabla: ((r['tabla'] ?? []) as Record<string, any>[]).map(normMes), entry_id: r['entry_id'] ?? null,
  };
}
function normCausacion(r: Record<string, any>): Causacion {
  return {
    anio: num(r['anio']), periodo: num(r['periodo']), contratos: num(r['contratos']), total_interes: num(r['total_interes']), total_pago: num(r['total_pago']),
    total_depreciacion: num(r['total_depreciacion']), hallazgos: (r['hallazgos'] ?? []) as { codigo: string; mensaje: string; contrato?: string }[],
    detalle: ((r['detalle'] ?? []) as Record<string, any>[]).map(x => ({
      lease_id: String(x['lease_id']), numero: String(x['numero']), descripcion: String(x['descripcion'] ?? ''), meses: num(x['meses']), desde_mes: num(x['desde_mes']),
      hasta_mes: num(x['hasta_mes']), interes: num(x['interes']), pago: num(x['pago']), depreciacion: num(x['depreciacion']), saldo_pasivo: num(x['saldo_pasivo']), termina: !!x['termina'],
    })),
  };
}
function normCorrida(r: Record<string, any>): Corrida {
  return {
    id: String(r['id']), anio: num(r['anio']), periodo: num(r['periodo']), estado: String(r['estado']), contratos: num(r['contratos']), total_interes: num(r['total_interes']),
    total_pago: num(r['total_pago']), total_depreciacion: num(r['total_depreciacion']), entry_id: r['entry_id'] ?? null, creado_por: r['creado_por'] ?? null, creado_en: r['creado_en'] ?? null,
  };
}
