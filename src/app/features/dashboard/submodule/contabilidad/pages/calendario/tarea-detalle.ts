import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Router } from '@angular/router';
import { Observable, Subscription } from 'rxjs';

import { FincoreApi } from '../../core/fincore-api.service';
import { fechaCorta, fechaHora, hoyIso, leerMonto, pesos } from '../../core/formato';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';
import { SelectorTercero } from '../../components/selector-tercero/selector-tercero';
import { mensajeError } from '../comprobantes/comprobante-util';
import {
  Asignable, Identidad, Instancia, Obligacion, SEMAFORO_TXT, SancionEstimada, Semaforo, Tarea, arregloSinFecha, chipEstadoInstancia, chipEstadoTarea, exigeEvidencia,
  fechaLarga, iconoEstadoTarea, pasoTarea, relativo, semaforo, textoAutoridad, textoEstadoInstancia, textoEstadoTarea, textoRol,
} from './calendario-util';

export type VistaDetalle = { tipo: 'tarea'; id: string } | { tipo: 'instancia'; id: string };

interface Evidencia {
  numero_formulario: string;
  acuse: string;
  recibo_pago: string;
  soporte: string;
  nota: string;
}

const EVIDENCIA_VACIA: Evidencia = { numero_formulario: '', acuse: '', recibo_pago: '', soporte: '', nota: '' };

/** Cuenta bancaria de la empresa (GET /tesoreria/cuentas). */
interface CuentaBanco {
  id: string;
  banco_nombre: string;
  numero: string;
  tipo?: string;
  cuenta_contable: string;
  activa: boolean;
}

/** Resumen del pago contabilizado (fc_task.pago_json). */
interface PagoHecho {
  entry_id?: string;
  numero?: string;
  valor?: number;
  fecha?: string;
  referencia?: string | null;
  pagado_por?: string;
}

/** Grupo PUC del pasivo que suele pagar cada obligación: solo una pista para el usuario, no se elige solo. */
const PISTA_PASIVO: Record<string, string> = {
  RTF_350: '2365 Retención en la fuente', IVA_300: '2408 IVA por pagar', ICA_BOGOTA: '2412 Industria y comercio',
  RETEICA_BOGOTA: '2368 Retención de ICA', RENTA_110: '2404 Renta y complementarios', PILA: '2370 Retenciones y aportes de nómina',
  INTERESES_CESANTIAS: '2515 Intereses sobre cesantías', CESANTIAS: '2510 Cesantías consolidadas', PRIMA: '2520 Prima de servicios',
  SUPERVIGILANCIA: '2335 Costos y gastos por pagar',
};

/**
 * Detalle de una tarea o de una obligación del calendario (panel propio de la pantalla):
 * qué es, cuándo vence, quién la tiene, qué la bloquea, los pasos de su obligación, los
 * comentarios y las acciones Iniciar / Completar (con evidencia cuando se exige [CAL-08]) / Asignarme.
 */
@Component({
  selector: 'app-fin-tarea-detalle',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, SelectorCuenta, SelectorTercero],
  templateUrl: './tarea-detalle.html',
  styleUrls: ['../../styles/fin-comun.css', './semaforo.css', './tarea-detalle.css'],
  host: { '(document:keydown.escape)': 'cerrar.emit()' },
})
export class TareaDetalle {
  private api = inject(FincoreApi);
  private router = inject(Router);

  readonly vista = input.required<VistaDetalle>();
  readonly instancias = input<Instancia[]>([]);
  readonly tareas = input<Tarea[]>([]);
  readonly obligaciones = input<Obligacion[]>([]);
  readonly hoy = input.required<string>();
  readonly identidad = input.required<Identidad>();
  /** Si el usuario puede cargar tablas de vencimientos (administrador); si no, el botón sale deshabilitado. */
  readonly puedeCargar = input(true);
  /** La pantalla aún está pidiendo las tareas de obligaciones sin fecha. */
  readonly cargandoTareas = input(false);

  readonly cerrar = output<void>();
  /** Algo cambió en el servidor: la pantalla recarga sus datos. */
  readonly cambio = output<void>();
  readonly abrir = output<VistaDetalle>();
  readonly cargarTabla = output<string>();
  readonly verParametro = output<string>();
  /** Abrir un comprobante en el panel lateral del módulo (la pantalla cierra este detalle antes). */
  readonly verComprobante = output<{ id: string; numero: string | null }>();

  readonly tarea = signal<Tarea | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly errorAccion = signal<string | null>(null);
  readonly ocupado = signal<string | null>(null);
  readonly conEvidencia = signal(false);
  readonly evidencia = signal<Evidencia>({ ...EVIDENCIA_VACIA });
  readonly comentario = signal('');

  // ── Reasignar y sanción estimada [CAL-06/09] ──
  readonly asignables = signal<Asignable[] | null>(null);
  readonly errorAsignables = signal<string | null>(null);
  readonly reasignarA = signal('');
  readonly sancion = signal<SancionEstimada | null>(null);
  readonly cargandoSancion = signal(false);
  readonly errorSancion = signal<string | null>(null);

  // ── Pago [CAL-08] ──
  readonly conPago = signal(false);
  readonly bancos = signal<CuentaBanco[] | null>(null);
  readonly pBanco = signal('');
  readonly pCuenta = signal('');
  readonly pTercero = signal<string | null>(null);
  readonly pValor = signal('');
  readonly pFecha = signal(hoyIso());
  readonly pReferencia = signal('');
  readonly pesos = pesos;

  readonly textoRol = textoRol;
  readonly textoAutoridad = textoAutoridad;
  readonly textoEstadoTarea = textoEstadoTarea;
  readonly chipEstadoTarea = chipEstadoTarea;
  readonly iconoEstadoTarea = iconoEstadoTarea;
  readonly textoEstadoInstancia = textoEstadoInstancia;
  readonly chipEstadoInstancia = chipEstadoInstancia;
  readonly pasoTarea = pasoTarea;
  readonly fechaCorta = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly semaforoTxt = SEMAFORO_TXT;

  readonly obligacionesPorCodigo = computed(() => new Map(this.obligaciones().map(o => [o.codigo, o])));

  /** Instancia a mostrar: la pedida, o la de la tarea abierta. */
  readonly instancia = computed<Instancia | null>(() => {
    const v = this.vista();
    const id = v.tipo === 'instancia' ? v.id : this.tarea()?.instance_id;
    return id ? this.instancias().find(i => i.id === id) ?? null : null;
  });
  readonly obligacion = computed<Obligacion | null>(() => {
    const cod = this.instancia()?.obligacion ?? this.tarea()?.obligacion;
    return cod ? this.obligacionesPorCodigo().get(cod) ?? null : null;
  });
  /** Pasos (tareas) de la instancia, en orden [CAL-04]. */
  readonly pasos = computed(() => {
    const inst = this.instancia()?.id ?? this.tarea()?.instance_id;
    if (!inst) return [];
    return this.tareas().filter(t => t.instance_id === inst).sort((a, b) => a.orden - b.orden);
  });
  readonly requisitos = computed(() => {
    try { return JSON.parse(this.tarea()?.depende_de_json ?? '[]') as string[]; } catch { return []; }
  });
  readonly dependeObligaciones = computed(() => (this.tarea()?.depende_obligaciones ?? '').split(',').map(s => s.trim()).filter(Boolean)
    .map(c => ({ codigo: c, nombre: this.obligacionesPorCodigo().get(c)?.nombre ?? c })));
  readonly dependeTexto = computed(() => this.dependeObligaciones().map(d => d.nombre).join(', '));
  /** Semáforo y bloqueo los da el servidor; el cálculo local queda solo de respaldo. */
  readonly semaforoTarea = computed<Semaforo>(() => {
    const t = this.tarea();
    return t ? t.semaforo ?? semaforo(t.vence, t.estado === 'HECHA' ? 'CUMPLIDA' : t.estado, this.hoy()) : 'GRIS';
  });
  readonly bloqueada = computed(() => {
    const t = this.tarea();
    return !!t && (t.bloqueada ?? (t.bloqueada_por.length > 0 && t.estado !== 'HECHA'));
  });
  readonly evidenciaGuardada = computed(() => leerEvidencia(this.tarea()?.evidencia_json ?? this.instancia()?.evidencia_json ?? null));
  readonly exige = computed(() => !!this.tarea() && exigeEvidencia(this.tarea()!));
  readonly esMia = computed(() => !!this.tarea()?.asignado_ref && this.tarea()?.asignado_ref === this.identidad().ref);
  readonly evidenciaValida = computed(() => {
    const e = this.evidencia();
    return !!(e.numero_formulario.trim() || e.acuse.trim() || e.recibo_pago.trim() || e.soporte.trim());
  });
  readonly arreglo = computed(() => arregloSinFecha(this.instancia()?.motivo_fecha));
  /** Personas para el selector: sin quien ya la tiene. */
  readonly opcionesAsignar = computed(() => (this.asignables() ?? []).filter(a => a.usuario_ref !== this.tarea()?.asignado_ref));
  /** Quienes suplen a la persona asignada (ven sus tareas como propias). */
  readonly suplentes = computed(() => {
    const ref = this.tarea()?.asignado_ref;
    return ref ? (this.asignables() ?? []).filter(a => a.suplente_de === ref).map(a => this.nombreDe(a)).join(', ') : '';
  });

  readonly esPagar = computed(() => this.tarea()?.codigo === 'PAGAR');
  readonly pago = computed<PagoHecho | null>(() => {
    const t = this.tarea();
    if (!t?.pago_entry_id) return null;
    try { return { entry_id: t.pago_entry_id, ...(JSON.parse(t.pago_json ?? '{}') as PagoHecho) }; } catch { return { entry_id: t.pago_entry_id }; }
  });
  readonly pistaPasivo = computed(() => PISTA_PASIVO[this.tarea()?.obligacion ?? ''] ?? null);
  /** Formulario y período de esta tarea (350 mensual o 300 bimestral) para «Preparar borrador» en Declaraciones; null si no aplica. */
  readonly declaracion350 = computed<{ formulario: '350' | '300'; anio: number; periodo: number } | null>(() => {
    const t = this.tarea();
    const ob = t ? (t.obligacion ?? this.instancia()?.obligacion) : null;
    if (!t || (ob !== 'RTF_350' && ob !== 'IVA_300')) return null;
    const formulario = ob === 'IVA_300' ? '300' : '350';
    const max = formulario === '300' ? 6 : 12;
    const i = this.instancia();
    if (i && i.periodo >= 1 && i.periodo <= max) return { formulario, anio: i.anio, periodo: i.periodo };
    // Sin la instancia a mano, el período sale de la etiqueta («Julio 2026» o «Bimestre 4 (Jul–Ago) 2026»).
    if (formulario === '300') {
      const b = /bimestre\s+(\d)\D.*?(\d{4})/iu.exec(t.etiqueta ?? '');
      return b && Number(b[1]) >= 1 && Number(b[1]) <= 6 ? { formulario, anio: Number(b[2]), periodo: Number(b[1]) } : null;
    }
    const m = /^\s*(\p{L}+)\s+(\d{4})\s*$/u.exec(t.etiqueta ?? '');
    const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    const p = m ? meses.indexOf(m[1].toLowerCase()) + 1 : 0;
    return m && p ? { formulario, anio: Number(m[2]), periodo: p } : null;
  });
  readonly valorPago = computed(() => leerMonto(this.pValor()));
  readonly puedePagar = computed(() => !!this.pBanco() && !!this.pCuenta().trim() && (this.valorPago() ?? 0) > 0 && !!this.pFecha() && !this.bloqueada()
    && !this.ocupado());

  private peticion?: Subscription;
  private peticionSancion?: Subscription;

  constructor() {
    effect(() => {
      const v = this.vista();
      untracked(() => {
        this.errorAccion.set(null);
        this.conEvidencia.set(false);
        this.evidencia.set({ ...EVIDENCIA_VACIA });
        this.comentario.set('');
        this.conPago.set(false);
        this.reasignarA.set('');
        this.peticionSancion?.unsubscribe();
        this.sancion.set(null);
        this.errorSancion.set(null);
        this.cargandoSancion.set(false);
        if (v.tipo === 'tarea') { this.cargar(v.id); this.cargarSancion(v.id); this.asegurarAsignables(); }
        else { this.peticion?.unsubscribe(); this.tarea.set(null); this.error.set(null); this.cargando.set(false); }
      });
    });
    inject(DestroyRef).onDestroy(() => { this.peticion?.unsubscribe(); this.peticionSancion?.unsubscribe(); });
  }

  private cargar(id: string): void {
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.peticion = this.api.tarea(id).subscribe({
      next: t => { this.tarea.set(t as unknown as Tarea); this.cargando.set(false); },
      error: e => { this.error.set(mensajeError(e, 'No se pudo cargar la tarea')); this.cargando.set(false); },
    });
  }

  private cargarSancion(id: string): void {
    this.peticionSancion?.unsubscribe();
    this.cargandoSancion.set(true);
    this.errorSancion.set(null);
    this.peticionSancion = this.api.sancionEstimada(id).subscribe({
      next: s => { this.sancion.set(s as unknown as SancionEstimada); this.cargandoSancion.set(false); },
      error: e => { this.sancion.set(null); this.errorSancion.set(mensajeError(e, 'No se pudo estimar la sanción')); this.cargandoSancion.set(false); },
    });
  }

  private asegurarAsignables(): void {
    if (this.asignables()) return;
    this.api.asignablesCalendario().subscribe({
      next: a => this.asignables.set(a as unknown as Asignable[]),
      error: e => this.errorAsignables.set(mensajeError(e, 'No se pudo cargar la lista de personas')),
    });
  }

  // ── Acciones ───────────────────────────────────────────────────────────────
  iniciar(): void {
    const t = this.tarea();
    if (!t) return;
    this.correr('iniciar', this.api.iniciarTarea(t.id));
  }

  completar(): void {
    const t = this.tarea();
    if (!t) return;
    if (this.exige() && !this.conEvidencia()) { this.conEvidencia.set(true); return; }
    const e = this.evidencia();
    const hay = this.conEvidencia() && (this.evidenciaValida() || e.nota.trim());
    const cuerpo = hay ? {
      numero_formulario: e.numero_formulario.trim() || null, acuse: e.acuse.trim() || null, recibo_pago: e.recibo_pago.trim() || null,
      soporte: e.soporte.trim() || null, nota: e.nota.trim() || null,
    } : undefined;
    this.correr('completar', this.api.completarTarea(t.id, cuerpo), () => this.conEvidencia.set(false));
  }

  asignarme(): void {
    const t = this.tarea();
    const yo = this.identidad();
    if (!t || !yo.ref) return;
    this.correr('asignar', this.api.asignarTarea(t.id, yo.ref, yo.nombre));
  }

  reasignar(): void {
    const t = this.tarea();
    const a = this.asignables()?.find(x => x.usuario_ref === this.reasignarA());
    if (!t || !a) return;
    this.correr('reasignar', this.api.asignarTarea(t.id, a.usuario_ref, this.nombreDe(a)), () => this.reasignarA.set(''));
  }

  comentar(): void {
    const t = this.tarea();
    const texto = this.comentario().trim();
    if (!t || !texto) return;
    this.correr('comentar', this.api.comentarTarea(t.id, texto), () => this.comentario.set(''), false);
  }

  teclaComentario(ev: KeyboardEvent): void {
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); this.comentar(); }
  }

  private correr(accion: string, obs: Observable<Record<string, any>>, despues?: () => void, avisar = true): void {
    this.ocupado.set(accion);
    this.errorAccion.set(null);
    obs.subscribe({
      next: t => {
        this.ocupado.set(null);
        // La respuesta es la tarea recién leída (con semáforo y bloqueos del servidor).
        this.tarea.set(t as unknown as Tarea);
        despues?.();
        if (avisar) { this.cambio.emit(); this.cargarSancion((t as unknown as Tarea).id); }
      },
      error: e => { this.ocupado.set(null); this.errorAccion.set(mensajeError(e, 'No se pudo completar la acción')); },
    });
  }

  // ── Pago [CAL-08] ──────────────────────────────────────────────────────────
  abrirPago(): void {
    this.conPago.set(true);
    this.conEvidencia.set(false);
    this.pFecha.set(hoyIso());
    if (this.bancos()) return;
    this.api.bancos().subscribe({
      next: bs => {
        const activas = (bs as unknown as CuentaBanco[]).filter(b => b.activa !== false);
        this.bancos.set(activas);
        if (activas.length === 1) this.pBanco.set(activas[0].id);
      },
      error: e => { this.bancos.set([]); this.errorAccion.set(mensajeError(e, 'No se pudieron cargar las cuentas bancarias')); },
    });
  }

  pagar(): void {
    const t = this.tarea();
    const valor = this.valorPago();
    if (!t || !this.puedePagar() || valor === null) return;
    this.correr('pagar', this.api.pagarTarea(t.id, {
      cuenta_bancaria_id: this.pBanco(), cuenta_debito: this.pCuenta().trim(), tercero_id: this.pTercero(), valor,
      fecha: this.pFecha() || undefined, referencia: this.pReferencia().trim() || null,
    }), () => this.conPago.set(false));
  }

  abrirComprobantePago(): void {
    const p = this.pago();
    if (p?.entry_id) this.verComprobante.emit({ id: p.entry_id, numero: p.numero ?? null });
  }

  prepararDeclaracion(): void {
    const d = this.declaracion350();
    if (d) void this.router.navigate(['/dashboard/contabilidad/declaraciones'], { queryParams: { formulario: d.formulario, anio: d.anio, periodo: d.periodo } });
  }

  irATesoreria(): void {
    void this.router.navigate(['/dashboard/contabilidad/tesoreria']);
  }

  ponerEvidencia(campo: keyof Evidencia, valor: string): void {
    this.evidencia.update(e => ({ ...e, [campo]: valor }));
  }

  // ── Navegación ─────────────────────────────────────────────────────────────
  abrirTarea(t: Tarea): void {
    this.abrir.emit({ tipo: 'tarea', id: t.id });
  }

  abrirInstancia(): void {
    const id = this.instancia()?.id ?? this.tarea()?.instance_id;
    if (id) this.abrir.emit({ tipo: 'instancia', id });
  }

  // ── Presentación ───────────────────────────────────────────────────────────
  nombreDe(a: Asignable): string { return a.usuario_nombre || a.usuario_ref; }
  textoRoles(a: Asignable): string { return (a.roles ?? '').split(',').filter(Boolean).map(r => textoRol(r)).join(', '); }
  relativo(iso: string | null): string { return relativo(iso, this.hoy()); }
  largo(iso: string | null): string { return iso ? fechaLarga(iso.substring(0, 10), true) : 'Sin fecha'; }
  semaforoInstancia(i: Instancia): Semaforo { return i.semaforo ?? semaforo(i.vencimiento, i.estado, this.hoy()); }
  esRequisito(t: Tarea): boolean { return this.requisitos().includes(t.codigo); }
  textoPeriodicidad(p: string | undefined): string {
    return ({ MENSUAL: 'Mensual', BIMESTRAL: 'Bimestral', CUATRIMESTRAL: 'Cuatrimestral', TRIMESTRAL: 'Trimestral', SEMESTRAL: 'Semestral',
      ANUAL: 'Anual', EVENTO: 'Por evento' } as Record<string, string>)[p ?? ''] ?? (p ?? '—');
  }
}

function leerEvidencia(json: string | null): { etiqueta: string; valor: string }[] {
  if (!json) return [];
  try {
    const e = JSON.parse(json) as Record<string, unknown> | null;
    if (!e) return [];
    const etiquetas: Record<string, string> = {
      numero_formulario: 'Número de formulario', numeroFormulario: 'Número de formulario', acuse: 'Acuse', recibo_pago: 'Recibo de pago',
      reciboPago: 'Recibo de pago', soporte: 'Soporte', nota: 'Nota',
    };
    return Object.entries(e).filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
      .map(([k, v]) => ({ etiqueta: etiquetas[k] ?? k, valor: String(v) }));
  } catch {
    return [];
  }
}
