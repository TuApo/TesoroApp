import { ChangeDetectionStrategy, Component, HostListener, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription } from 'rxjs';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { ParamDefinicion, ParamEfectivo, ParamFila, ParamVersion } from '../../core/fincore.models';
import { fechaCorta, fechaHora, hoyIso, valorParametro } from '../../core/formato';
import { EditorParametro } from './editor-parametro';

/** La versión trae también las referencias de quién propuso/aprobó (el modelo común no las declara). */
interface VersionExt extends ParamVersion {
  autor_ref?: string | null;
  aprobador_ref?: string | null;
  aprobador2_ref?: string | null;
  restaura_version_id?: string | null;
}

interface DetalleParametro { definicion: ParamDefinicion; efectivo: ParamEfectivo; origen: string; }

interface Grupo { modulo: string; nombre: string; filas: ParamFila[]; pendientes: number; }

type TipoBarra = 'vigente' | 'pendiente' | 'tramite' | 'reemplazada';
interface Barra { v: VersionExt; izq: number; ancho: number; tipo: TipoBarra; abiertaFin: boolean; etiqueta: string; titulo: string; }
interface FilaCarril { tipo: 'publicada' | 'tramite' | 'reemplazada'; barras: Barra[]; }
interface Carril { id: string; etiqueta: string; actual: boolean; filas: FilaCarril[]; }
interface Marca { izq: number; texto: string; }
interface LineaTiempo { carriles: Carril[]; marcas: Marca[]; hoy: number; asOf: number; }

interface Cambio { campo: string; antes: string | null; despues: string | null; }
interface Diferencia { a: { id: string; version: number; estado: string; alcance: string }; b: { id: string; version: number; estado: string; alcance: string }; cambios: Cambio[]; }

interface FormVersion {
  alcance: string;
  valid_from: string;
  valid_to: string;
  valor: string;
  valorBool: boolean;
  norma: string;
  articulo: string;
  url_norma: string;
  motivo: string;
}

interface OtroValor { id: string; valor: string; valorBool: boolean; norma: string; motivo: string; url: string; fecha: string; }

const ALCANCES = ['GLOBAL', 'GRUPO', 'EMPRESA', 'SEDE', 'CENTRO_COSTO', 'USUARIO'];
/** Alcances que se escriben desde esta pantalla (sede/CC/usuario llegan con sus módulos). */
const ALCANCES_EDITABLES = ['GLOBAL', 'GRUPO', 'EMPRESA'];
const NUMERICOS = ['DECIMAL', 'PORCENTAJE', 'MONEDA', 'ENTERO'];

const MODULOS: Record<string, string> = {
  general: 'General', impuestos: 'Impuestos', cumplimiento: 'Cumplimiento', terceros: 'Terceros', ia: 'Inteligencia artificial',
  facturacion: 'Facturación electrónica', calendario: 'Calendario', nomina: 'Nómina', contabilidad: 'Contabilidad', tesoreria: 'Tesorería',
};

const ESTADOS: Record<string, string> = {
  VIGENTE: 'Vigente', PENDIENTE_VALIDACION: 'Pendiente de validación', EN_APROBACION: 'En aprobación', BORRADOR: 'Borrador',
  REEMPLAZADO: 'Reemplazada', RECHAZADO: 'Rechazada',
};

const DIA = 86_400_000;
const MESES_C = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

function ms(iso: string): number {
  return Date.parse(`${iso.substring(0, 10)}T00:00:00Z`);
}

function isoDe(t: number): string {
  return new Date(t).toISOString().substring(0, 10);
}

function sumarDias(iso: string, n: number): string {
  return isoDe(ms(iso) + n * DIA);
}

function normalizar(s: string | null | undefined): string {
  return (s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/**
 * Número escrito por una persona: "2,5", "0.1212", "1.750.905", "52.374" (miles si es moneda).
 * A diferencia de leerMonto, NO redondea a centavos: una tarifa por mil de 0,1212 debe quedar exacta.
 */
function leerNumero(texto: string, miles: boolean): number | null {
  let t = texto.trim().replace(/[\s$%]/g, '');
  if (!t) return null;
  const neg = t.startsWith('-');
  if (neg) t = t.slice(1);
  const coma = t.lastIndexOf(','), punto = t.lastIndexOf('.');
  if (coma >= 0 && punto >= 0) t = coma > punto ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (coma >= 0) t = t.split(',').length > 2 ? t.replace(/,/g, '') : t.replace(',', '.');
  else if (punto >= 0 && (t.split('.').length > 2 || (miles && /^\d{1,3}\.\d{3}$/.test(t)))) t = t.replace(/\./g, '');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return neg ? -n : n;
}

/** Valor que se muestra en el campo al proponer una versión nueva a partir de uno existente. */
function valorEnTexto(v: unknown, tipoDato: string): string {
  if (v === null || v === undefined) return '';
  if (tipoDato === 'JSON' || typeof v === 'object') return JSON.stringify(v, null, 2);
  if (typeof v === 'number') return String(v).replace('.', ',');
  return String(v);
}

function mensaje(e: unknown, defecto = 'No se pudo completar la operación'): string {
  const x = e as { status?: number; error?: { message?: string } | string | null };
  if (x?.status === 0) return 'No hay conexión con el servicio de contabilidad';
  if (x?.error && typeof x.error === 'object' && x.error.message) return x.error.message;
  if (typeof x?.error === 'string' && x.error) return x.error;
  return defecto;
}

function escapar(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

/**
 * Parametrización universal (§4 del prompt maestro): todo valor normativo o de política con
 * vigencia, alcance, norma y aprobación. Lista por módulo con el valor efectivo a una fecha
 * (as_of), detalle con línea de tiempo de vigencias, historial, diff y rollback, formulario de
 * versión nueva y la bandeja de aprobación/validación.
 */
@Component({
  selector: 'app-fin-parametros',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, MatIconModule, MatTooltipModule, EditorParametro],
  templateUrl: './parametros.html',
  styleUrls: ['../../styles/fin-comun.css', './parametros.css'],
})
export class Parametros {
  private api = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private panel = inject(PanelLateral);

  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly hoy = hoyIso();

  private qp = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  readonly vista = computed<'catalogo' | 'bandeja'>(() => (this.qp().get('vista') === 'bandeja' ? 'bandeja' : 'catalogo'));
  readonly claveSel = computed(() => this.qp().get('clave'));

  // ── Lista ────────────────────────────────────────────────────────────────
  readonly asOf = signal(hoyIso());
  readonly filtro = signal('');
  readonly soloPendientes = signal(false);
  readonly filas = signal<ParamFila[]>([]);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);

  readonly grupos = computed<Grupo[]>(() => {
    const q = normalizar(this.filtro().trim());
    const solo = this.soloPendientes();
    const mapa = new Map<string, ParamFila[]>();
    for (const f of this.filas()) {
      const d = f.definicion, e = f.efectivo;
      if (solo && !(e.pendiente || !e.version_id)) continue;
      if (q && ![d.clave, d.nombre, d.descripcion, e.norma, MODULOS[d.modulo]].some(x => normalizar(x).includes(q))) continue;
      const g = mapa.get(d.modulo) ?? [];
      g.push(f);
      mapa.set(d.modulo, g);
    }
    return [...mapa.entries()].map(([modulo, filas]) => ({
      modulo, nombre: MODULOS[modulo] ?? modulo.charAt(0).toUpperCase() + modulo.slice(1), filas,
      pendientes: filas.filter(f => f.efectivo.pendiente || !f.efectivo.version_id).length,
    }));
  });

  readonly totalPendientes = computed(() => this.filas().filter(f => f.efectivo.pendiente || !f.efectivo.version_id).length);
  readonly totalVisibles = computed(() => this.grupos().reduce((n, g) => n + g.filas.length, 0));

  // ── Detalle ──────────────────────────────────────────────────────────────
  readonly detalle = signal<DetalleParametro | null>(null);
  readonly versiones = signal<VersionExt[]>([]);
  readonly cargandoDetalle = signal(false);
  readonly errorDetalle = signal<string | null>(null);
  readonly verReemplazadas = signal(true);
  readonly comparar = signal<string[]>([]);
  readonly diferencia = signal<Diferencia | null>(null);
  readonly errorDiff = signal<string | null>(null);
  private subDetalle: Subscription | null = null;
  private claveAnterior: string | null = null;

  /** Historial de la más reciente a la más antigua (el servidor lo agrupa por alcance). */
  readonly historial = computed(() =>
    [...this.versiones()].sort((a, b) => (b.valid_from.localeCompare(a.valid_from)) || (b.recorded_at ?? '').localeCompare(a.recorded_at ?? '')));

  readonly lineaTiempo = computed<LineaTiempo | null>(() => this.construirLinea());

  // ── Nueva versión ────────────────────────────────────────────────────────
  readonly formAbierto = signal(false);
  readonly form = signal<FormVersion>({ alcance: 'GLOBAL', valid_from: hoyIso(), valid_to: '', valor: '', valorBool: false, norma: '', articulo: '', url_norma: '', motivo: '' });
  readonly creando = signal(false);
  readonly errorForm = signal<string | null>(null);
  readonly borrador = signal<VersionExt | null>(null);
  readonly enviando = signal(false);
  /** Errores del editor guiado de JSON (bloquean crear/validar). */
  readonly erroresEditor = signal<string[]>([]);
  readonly erroresEditorOtro = signal<string[]>([]);

  readonly alcancesPermitidos = computed(() => {
    const d = this.detalle()?.definicion;
    if (!d) return [] as string[];
    const min = ALCANCES.indexOf(d.alcance_minimo || 'GLOBAL');
    const max = d.bloqueado_en ? ALCANCES.indexOf(d.bloqueado_en) : ALCANCES.length - 1;
    return ALCANCES_EDITABLES.filter(a => ALCANCES.indexOf(a) >= min && ALCANCES.indexOf(a) <= max);
  });

  readonly valorNuevo = computed(() => {
    const d = this.detalle()?.definicion;
    const f = this.form();
    return d ? this.convertir(d, f.valor, f.valorBool) : { ok: false as const, error: '' };
  });

  readonly errorValorNuevo = computed(() => { const v = this.valorNuevo(); return v.ok ? null : v.error; });
  readonly previaValorNuevo = computed(() => {
    const v = this.valorNuevo();
    return v.ok ? valorParametro(v.valor, this.detalle()?.definicion.unidad) : null;
  });

  /** Versiones publicadas del mismo alcance que la nueva recortaría al publicarse [PAR-05]. */
  readonly solapes = computed(() => {
    const f = this.form();
    if (!f.valid_from) return [] as { v: VersionExt; queda: string }[];
    const ref = f.alcance === 'EMPRESA' ? this.ctx.empresaId() ?? '' : '';
    const ini = f.valid_from, fin = f.valid_to || null;
    return this.versiones()
      .filter(v => !v.superseded_at && (v.estado === 'VIGENTE' || v.estado === 'PENDIENTE_VALIDACION') && v.alcance === f.alcance && (v.alcance_ref ?? '') === ref)
      .filter(v => v.valid_from <= (fin ?? '9999-12-31') && (v.valid_to ?? '9999-12-31') >= ini)
      .map(v => {
        const partes: string[] = [];
        if (v.valid_from < ini) partes.push(`${fechaCorta(v.valid_from)} → ${fechaCorta(sumarDias(ini, -1))}`);
        if (fin && (!v.valid_to || v.valid_to > fin)) partes.push(`${fechaCorta(sumarDias(fin, 1))} → ${v.valid_to ? fechaCorta(v.valid_to) : 'sin fin'}`);
        return { v, queda: partes.length ? `sobrevive ${partes.join(' y ')}` : 'queda reemplazada por completo' };
      });
  });

  // ── Bandeja ──────────────────────────────────────────────────────────────
  readonly bandeja = signal<VersionExt[]>([]);
  readonly cargandoBandeja = signal(false);
  readonly errorBandeja = signal<string | null>(null);
  readonly filtroBandeja = signal('');
  readonly erroresTarjeta = signal<Record<string, string>>({});
  readonly ocupado = signal<string | null>(null);
  readonly otroValor = signal<OtroValor | null>(null);

  readonly definiciones = computed(() => new Map(this.filas().map(f => [f.definicion.clave, f.definicion])));

  readonly seccionesBandeja = computed(() => {
    const q = normalizar(this.filtroBandeja().trim());
    const defs = this.definiciones();
    const coincide = (v: VersionExt) => !q || [v.clave, defs.get(v.clave)?.nombre, v.norma, v.motivo, v.autor].some(x => normalizar(x).includes(q));
    const de = (estado: string) => this.bandeja().filter(v => v.estado === estado && coincide(v));
    return [
      { estado: 'EN_APROBACION', titulo: 'Esperan aprobación', icono: 'how_to_reg', ayuda: 'Quien propone no puede aprobar. Los críticos necesitan dos aprobaciones de personas distintas.', items: de('EN_APROBACION') },
      { estado: 'PENDIENTE_VALIDACION', titulo: 'Pendientes de validación normativa', icono: 'fact_check', ayuda: 'Valores que la semilla no pudo confirmar. Mientras sigan pendientes, los cálculos que los usan se detienen y lo dicen.', items: de('PENDIENTE_VALIDACION') },
      { estado: 'BORRADOR', titulo: 'Borradores', icono: 'edit_note', ayuda: 'Versiones creadas que aún no se envían a aprobación.', items: de('BORRADOR') },
    ];
  });

  readonly totalBandeja = computed(() => this.bandeja().length);

  constructor() {
    const qp = this.route.snapshot.queryParamMap;
    if (qp.get('q')) this.filtro.set(qp.get('q') ?? '');
    if (qp.get('fecha') && /^\d{4}-\d{2}-\d{2}$/.test(qp.get('fecha') ?? '')) this.asOf.set(qp.get('fecha') ?? hoyIso());
    if (qp.get('pendientes')) this.soloPendientes.set(true);

    // Lista: cambia con la empresa y con la fecha de consulta.
    effect(() => {
      const empresa = this.ctx.empresaId(), asOf = this.asOf();
      untracked(() => { if (empresa) this.cargarLista(asOf); });
    });
    // Detalle del parámetro elegido (URL ?clave=).
    effect(() => {
      const clave = this.claveSel(), asOf = this.asOf(), empresa = this.ctx.empresaId();
      untracked(() => {
        // Cambiar de parámetro limpia el formulario y la comparación; cambiar la fecha no.
        if (clave !== this.claveAnterior) {
          this.claveAnterior = clave;
          this.formAbierto.set(false);
          this.borrador.set(null);
          this.comparar.set([]);
          this.diferencia.set(null);
        }
        if (clave && empresa) this.cargarDetalle(clave, asOf);
        else { this.detalle.set(null); this.versiones.set([]); }
      });
    });
    // Bandeja (se carga siempre: su conteo va en la pestaña).
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => { if (empresa) this.cargarBandeja(); });
    });
  }

  // ── Navegación (la URL manda: se puede compartir) ────────────────────────

  private irA(params: Record<string, string | null>): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: params, queryParamsHandling: 'merge', replaceUrl: true });
  }

  verCatalogo(): void {
    this.irA({ vista: null });
  }

  verBandeja(): void {
    this.irA({ vista: 'bandeja' });
  }

  elegir(clave: string): void {
    this.irA({ clave, vista: null });
  }

  cerrarDetalle(): void {
    this.irA({ clave: null });
  }

  cambiarAsOf(v: string): void {
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) this.asOf.set(v);
  }

  moverAsOf(meses: number): void {
    const [a, m, d] = this.asOf().split('-').map(Number);
    const f = new Date(Date.UTC(a, m - 1 + meses, 1));
    const ultimo = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() + 1, 0)).getUTCDate();
    this.asOf.set(isoDe(Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), Math.min(d, ultimo))));
  }

  // ── Carga ────────────────────────────────────────────────────────────────

  private cargarLista(asOf: string): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.parametros(undefined, asOf).subscribe({
      next: fs => { this.filas.set(fs); this.cargando.set(false); },
      error: e => { this.error.set(mensaje(e, 'No se pudieron cargar los parámetros')); this.cargando.set(false); },
    });
  }

  private cargarDetalle(clave: string, asOf: string): void {
    this.subDetalle?.unsubscribe();
    this.cargandoDetalle.set(true);
    this.errorDetalle.set(null);
    const sub = new Subscription();
    sub.add(this.api.parametro(clave, asOf).subscribe({
      next: d => {
        this.detalle.set(d);
        this.cargandoDetalle.set(false);
        // ?clave=…&nueva=1 (enlaces desde otras pantallas): abre de una vez el formulario de versión nueva.
        if (this.qp().get('nueva') === '1' && d.definicion.clave === clave) {
          this.irA({ nueva: null });
          if (!this.formAbierto()) this.abrirForm();
        }
      },
      error: e => { this.detalle.set(null); this.errorDetalle.set(mensaje(e, 'No se pudo cargar el parámetro')); this.cargandoDetalle.set(false); },
    }));
    sub.add(this.api.versiones(clave).subscribe({ next: vs => this.versiones.set(vs), error: () => this.versiones.set([]) }));
    this.subDetalle = sub;
  }

  cargarBandeja(): void {
    this.cargandoBandeja.set(true);
    this.errorBandeja.set(null);
    this.api.bandejaParametros().subscribe({
      next: b => { this.bandeja.set(b); this.cargandoBandeja.set(false); },
      error: e => { this.errorBandeja.set(mensaje(e, 'No se pudo cargar la bandeja')); this.cargandoBandeja.set(false); },
    });
  }

  /** Tras cualquier cambio de gobierno: lista, bandeja y detalle quedan al día. */
  private recargarTodo(): void {
    // El shell resume los pendientes (campana y riel): que se entere.
    this.ctx.avisarCambios();
    this.cargarLista(this.asOf());
    this.cargarBandeja();
    const c = this.claveSel();
    if (c) this.cargarDetalle(c, this.asOf());
  }

  // ── Presentación ─────────────────────────────────────────────────────────

  valor(v: unknown, unidad: string | null | undefined): string {
    return valorParametro(v, unidad);
  }

  nombreEstado(e: string): string {
    return ESTADOS[e] ?? e;
  }

  claseEstado(e: string): string {
    switch (e) {
      case 'VIGENTE': return 'fin-chip fin-chip--ok';
      case 'PENDIENTE_VALIDACION': return 'fin-chip fin-chip--warn';
      case 'EN_APROBACION': return 'fin-chip fin-chip--info';
      case 'BORRADOR': return 'fin-chip fin-chip--violeta';
      case 'RECHAZADO': return 'fin-chip fin-chip--danger';
      default: return 'fin-chip';
    }
  }

  /** "Global", "Grupo", "Empresa · Nombre corto (esta)". */
  nombreAlcance(alcance: string, ref: string | null | undefined): string {
    if (alcance === 'GLOBAL') return 'Global';
    if (alcance === 'GRUPO') return 'Grupo';
    if (alcance === 'EMPRESA') {
      const e = this.ctx.empresas().find(x => x.id === ref);
      if (!e) return 'Empresa · otra';
      return `Empresa · ${e.nombre_corto}${e.id === this.ctx.empresaId() ? ' (esta)' : ''}`;
    }
    return alcance.charAt(0) + alcance.slice(1).toLowerCase().replace('_', ' ');
  }

  /** "Definido en GLOBAL, v1" → con el nombre de la empresa cuando aplica. */
  origenLegible(f: ParamFila | DetalleParametro): string {
    const e = f.efectivo;
    if (!e.version_id) return 'Sin valor definido para esta fecha';
    const donde = this.nombreAlcance(e.alcance ?? '', e.alcance_ref);
    return `${e.pendiente ? 'Pendiente de validación' : 'Definido'} en ${donde}, v${e.version_num}`;
  }

  unidadDe(clave: string): string | null {
    return this.definiciones().get(clave)?.unidad ?? null;
  }

  nombreDe(clave: string): string {
    return this.definiciones().get(clave)?.nombre ?? clave;
  }

  esCritico(clave: string): boolean {
    return !!this.definiciones().get(clave)?.critico;
  }

  verEnPanel(clave: string): void {
    this.panel.abrir({ tipo: 'parametro', clave });
  }

  // ── Línea de tiempo ──────────────────────────────────────────────────────

  private construirLinea(): LineaTiempo | null {
    const vs = this.versiones().filter(v => v.estado !== 'RECHAZADO' && (this.verReemplazadas() || !v.superseded_at));
    if (!vs.length) return null;
    const unidad = this.detalle()?.definicion.unidad ?? null;
    const hoy = ms(this.hoy), asOf = ms(this.asOf());
    const abiertas = vs.some(v => !v.valid_to);
    let ini = Math.min(...vs.map(v => ms(v.valid_from)), asOf, hoy);
    let fin = Math.max(...vs.map(v => (v.valid_to ? ms(v.valid_to) : ms(v.valid_from)) + DIA), asOf + DIA, hoy + DIA);
    const base = Math.max(fin - ini, 60 * DIA);
    ini -= Math.max(10 * DIA, base * 0.03);
    fin += Math.max(10 * DIA, base * (abiertas ? 0.1 : 0.03));
    const span = fin - ini;
    const pos = (t: number) => Math.min(100, Math.max(0, ((t - ini) / span) * 100));

    const barra = (v: VersionExt, tipo: TipoBarra): Barra => {
      const a = pos(ms(v.valid_from));
      const b = v.valid_to ? pos(ms(v.valid_to) + DIA) : 100;
      const valor = v.valor ?? v.valor_propuesto;
      const etiqueta = v.estado === 'PENDIENTE_VALIDACION' ? `¿${valorParametro(v.valor_propuesto, unidad)}?` : valorParametro(valor, unidad);
      const titulo = `v${v.version_num} · ${this.nombreEstado(v.estado)} · ${fechaCorta(v.valid_from)} → ${v.valid_to ? fechaCorta(v.valid_to) : 'sin fin'}`
        + ` · ${v.estado === 'PENDIENTE_VALIDACION' ? 'propuesto ' + valorParametro(v.valor_propuesto, unidad) : valorParametro(valor, unidad)}`
        + (v.norma ? ` · ${v.norma}` : '');
      return { v, izq: a, ancho: Math.max(0.6, b - a), tipo, abiertaFin: !v.valid_to, etiqueta, titulo };
    };

    // Reparte barras que se solapan en filas (las reemplazadas y las en trámite sí pueden solaparse).
    const empacar = (bs: Barra[]): Barra[][] => {
      const filas: Barra[][] = [];
      for (const b of [...bs].sort((x, y) => x.izq - y.izq)) {
        const f = filas.find(r => r[r.length - 1].izq + r[r.length - 1].ancho <= b.izq + 0.01);
        if (f) f.push(b); else filas.push([b]);
      }
      return filas;
    };

    const porCarril = new Map<string, VersionExt[]>();
    for (const v of vs) {
      const k = `${v.alcance}|${v.alcance_ref ?? ''}`;
      porCarril.set(k, [...(porCarril.get(k) ?? []), v]);
    }
    const carriles: Carril[] = [...porCarril.entries()]
      .sort(([a], [b]) => ALCANCES.indexOf(a.split('|')[0]) - ALCANCES.indexOf(b.split('|')[0]))
      .map(([id, lista]) => {
        const [alcance, ref] = id.split('|');
        const publicadas = lista.filter(v => !v.superseded_at && (v.estado === 'VIGENTE' || v.estado === 'PENDIENTE_VALIDACION'))
          .map(v => barra(v, v.estado === 'VIGENTE' ? 'vigente' : 'pendiente'));
        const tramite = lista.filter(v => !v.superseded_at && (v.estado === 'BORRADOR' || v.estado === 'EN_APROBACION')).map(v => barra(v, 'tramite'));
        const viejas = lista.filter(v => !!v.superseded_at).map(v => barra(v, 'reemplazada'));
        const filas: FilaCarril[] = [];
        if (publicadas.length) filas.push({ tipo: 'publicada', barras: publicadas });
        for (const f of empacar(tramite)) filas.push({ tipo: 'tramite', barras: f });
        for (const f of empacar(viejas).slice(0, 4)) filas.push({ tipo: 'reemplazada', barras: f });
        const actual = alcance === 'GLOBAL' || alcance === 'GRUPO' || ref === this.ctx.empresaId();
        return { id, etiqueta: this.nombreAlcance(alcance, ref), actual, filas };
      });

    return { carriles, marcas: this.marcas(ini, fin, pos), hoy: pos(hoy + DIA / 2), asOf: pos(asOf + DIA / 2) };
  }

  /** Marcas del eje: años, trimestres o meses según el rango. */
  private marcas(ini: number, fin: number, pos: (t: number) => number): Marca[] {
    const dias = (fin - ini) / DIA;
    const d0 = new Date(ini);
    const out: Marca[] = [];
    if (dias > 3 * 366) {
      for (let a = d0.getUTCFullYear() + 1; Date.UTC(a, 0, 1) < fin; a++) out.push({ izq: pos(Date.UTC(a, 0, 1)), texto: String(a) });
      return out;
    }
    const paso = dias > 540 ? 3 : dias > 240 ? 2 : 1;
    let a = d0.getUTCFullYear(), m = d0.getUTCMonth() + 1;
    if (m > 11) { m = 0; a++; }
    let primero = true;
    while (Date.UTC(a, m, 1) < fin) {
      if (m % paso === 0) {
        out.push({ izq: pos(Date.UTC(a, m, 1)), texto: m === 0 || primero ? `${MESES_C[m]} ${a}` : MESES_C[m] });
        primero = false;
      }
      m++;
      if (m > 11) { m = 0; a++; }
    }
    return out;
  }

  // ── Historial, diff y rollback ───────────────────────────────────────────

  alternarComparar(id: string): void {
    this.diferencia.set(null);
    this.errorDiff.set(null);
    const actual = this.comparar();
    this.comparar.set(actual.includes(id) ? actual.filter(x => x !== id) : [...actual, id].slice(-2));
  }

  elegirBarra(b: Barra): void {
    this.alternarComparar(b.v.id);
    document.getElementById(`par-v-${b.v.id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  compararVersiones(): void {
    const ids = this.comparar();
    if (ids.length !== 2) return;
    // A = la más antigua, B = la más reciente: "antes → después".
    const vs = ids.map(id => this.versiones().find(v => v.id === id)).filter((v): v is VersionExt => !!v)
      .sort((x, y) => (x.recorded_at ?? '').localeCompare(y.recorded_at ?? '') || x.version_num - y.version_num);
    if (vs.length !== 2) return;
    this.errorDiff.set(null);
    this.api.diffVersiones(vs[0].id, vs[1].id).subscribe({
      next: d => this.diferencia.set(d as unknown as Diferencia),
      error: e => this.errorDiff.set(mensaje(e, 'No se pudo comparar')),
    });
  }

  /** Los valores del diff llegan como texto JSON: se muestran con la unidad del parámetro. */
  valorDiff(campo: string, v: string | null): string {
    if (v === null) return '—';
    if (campo === 'vigencia desde' || campo === 'vigencia hasta') return fechaCorta(v);
    if (campo === 'norma') return v;
    try {
      return valorParametro(JSON.parse(v), this.detalle()?.definicion.unidad);
    } catch {
      return v;
    }
  }

  async restaurar(v: VersionExt): Promise<void> {
    const unidad = this.detalle()?.definicion.unidad;
    const r = await Swal.fire({
      icon: 'question', title: `Restaurar la v${v.version_num}`,
      html: `Se crea un <b>borrador</b> con el valor <b>${escapar(valorParametro(v.valor, unidad))}</b> y la vigencia ${fechaCorta(v.valid_from)} → ${v.valid_to ? fechaCorta(v.valid_to) : 'sin fin'}.`
        + '<br>Pasa por aprobación como cualquier cambio. Nada se borra.',
      showCancelButton: true, confirmButtonText: 'Crear borrador', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.api.restaurarVersion(v.id).subscribe({
      next: b => { this.borrador.set(b); this.formAbierto.set(false); this.recargarTodo(); },
      error: e => void Swal.fire({ icon: 'error', title: 'No se pudo restaurar', text: mensaje(e) }),
    });
  }

  // ── Nueva versión ────────────────────────────────────────────────────────

  abrirForm(): void {
    const d = this.detalle();
    if (!d) return;
    const permitidos = this.alcancesPermitidos();
    const e = d.efectivo;
    const alcance = e.alcance && permitidos.includes(e.alcance) ? e.alcance : permitidos[permitidos.length - 1] ?? 'GLOBAL';
    // JSON: el propuesto (semilla sin validar) no se carga solo; el editor lo ofrece y el usuario confirma.
    const base = d.definicion.tipo_dato === 'JSON' ? e.valor : e.valor ?? e.valor_propuesto;
    this.erroresEditor.set([]);
    this.form.set({
      alcance, valid_from: this.asOf(), valid_to: '', valor: valorEnTexto(base, d.definicion.tipo_dato), valorBool: base === true,
      norma: e.norma ?? '', articulo: '', url_norma: '', motivo: '',
    });
    this.errorForm.set(null);
    this.borrador.set(null);
    this.formAbierto.set(true);
    setTimeout(() => document.getElementById('par-nv-valor')?.focus(), 50);
  }

  campo<K extends keyof FormVersion>(k: K, v: FormVersion[K]): void {
    this.form.update(f => ({ ...f, [k]: v }));
  }

  /** Convierte lo escrito al tipo del parámetro, como lo validará el servidor. */
  convertir(d: ParamDefinicion, textoValor: string, bool: boolean): { ok: true; valor: unknown } | { ok: false; error: string } {
    const t = textoValor.trim();
    if (NUMERICOS.includes(d.tipo_dato)) {
      if (!t) return { ok: false, error: 'Escriba el valor' };
      const n = leerNumero(t, d.tipo_dato === 'MONEDA');
      if (n === null) return { ok: false, error: 'Debe ser un número (coma o punto para decimales)' };
      if (d.tipo_dato === 'ENTERO' && !Number.isInteger(n)) return { ok: false, error: 'Debe ser un número entero' };
      return { ok: true, valor: n };
    }
    if (d.tipo_dato === 'BOOLEANO') return { ok: true, valor: bool };
    if (d.tipo_dato === 'FECHA') return /^\d{4}-\d{2}-\d{2}$/.test(t) ? { ok: true, valor: t } : { ok: false, error: 'Fecha AAAA-MM-DD' };
    if (d.tipo_dato === 'JSON') {
      if (!t) return { ok: false, error: 'Escriba el valor JSON' };
      try { return { ok: true, valor: JSON.parse(t) }; } catch (e) { return { ok: false, error: `JSON inválido: ${(e as Error).message}` }; }
    }
    return t ? { ok: true, valor: t } : { ok: false, error: 'Escriba el valor' };
  }

  crearVersion(): void {
    const d = this.detalle(), f = this.form(), v = this.valorNuevo();
    if (!d || !v.ok || !f.valid_from || this.creando()) return;
    if (d.definicion.tipo_dato === 'JSON' && this.erroresEditor().length) { this.errorForm.set(`Corrija el valor: ${this.erroresEditor()[0]}`); return; }
    if (f.valid_to && f.valid_to < f.valid_from) { this.errorForm.set('La fecha final es anterior a la inicial'); return; }
    this.creando.set(true);
    this.errorForm.set(null);
    this.api.crearVersion(d.definicion.clave, {
      alcance: f.alcance, alcance_ref: '', valid_from: f.valid_from, valid_to: f.valid_to || null, valor: v.valor,
      norma: f.norma.trim() || null, articulo: f.articulo.trim() || null, url_norma: f.url_norma.trim() || null, motivo: f.motivo.trim() || null,
    }).subscribe({
      next: b => { this.creando.set(false); this.formAbierto.set(false); this.borrador.set(b); this.recargarTodo(); },
      error: e => { this.creando.set(false); this.errorForm.set(mensaje(e, 'No se pudo crear la versión')); },
    });
  }

  enviarBorrador(): void {
    const b = this.borrador();
    if (!b || this.enviando()) return;
    this.enviando.set(true);
    this.api.enviarVersion(b.id).subscribe({
      next: r => { this.enviando.set(false); this.borrador.set(r); this.recargarTodo(); },
      error: e => { this.enviando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo enviar', text: mensaje(e) }); },
    });
  }

  // ── Gobierno: enviar, aprobar, rechazar, validar ─────────────────────────

  private fijarError(id: string, texto: string | null): void {
    this.erroresTarjeta.update(m => {
      const n = { ...m };
      if (texto) n[id] = texto; else delete n[id];
      return n;
    });
  }

  enviar(v: VersionExt): void {
    this.ocupado.set(v.id);
    this.fijarError(v.id, null);
    this.api.enviarVersion(v.id).subscribe({
      next: () => { this.ocupado.set(null); this.recargarTodo(); },
      error: e => { this.ocupado.set(null); this.fijarError(v.id, mensaje(e)); this.avisarSiHistorial(v, 'No se pudo enviar', e); },
    });
  }

  /** Simulador de impacto [PAR-10]: recalcula el histórico con el valor propuesto, sin guardar nada, antes de aprobar. */
  simularImpacto(v: VersionExt): void {
    this.ocupado.set(v.id);
    this.api.simularImpactoVersion(v.id).subscribe({
      next: r => {
        this.ocupado.set(null);
        if (!r['soportada']) {
          void Swal.fire({ icon: 'info', title: 'Sin simulador', text: String(r['mensaje'] ?? 'Esta clave no tiene simulador') });
          return;
        }
        const n = (x: unknown) => Number(x ?? 0).toLocaleString('es-CO');
        const adv = r['cobertura'] === 'PARCIAL' ? '<p style="font-size:13px;opacity:.8">Cobertura parcial: este valor también lo usan módulos que el simulador no recalcula.</p>' : '';
        const sinCalcular = ((r['no_recomputables'] as unknown[] | undefined)?.length ?? 0) + Number((r['omitidos'] as Record<string, unknown> | undefined)?.['no_recomputables'] ?? 0);
        void Swal.fire({
          icon: Number(r['afectados']) > 0 || Number(r['documentos_evaluados']) === 0 ? 'warning' : 'success',
          title: 'Impacto contra el histórico',
          html: `<p style="margin:4px 0"><b>${n(r['afectados'])}</b> de ${n(r['documentos_evaluados'])} documento(s) cambiarían.</p>
                 <p style="margin:4px 0">Diferencia total: <b>$ ${n(r['total_diferencia'])}</b></p>
                 <p style="margin:4px 0">Contra lo contabilizado: <b>$ ${n(r['total_diferencia_vs_libro'])}</b></p>
                 ${sinCalcular ? `<p style="font-size:13px">${sinCalcular} documento(s) no se pudieron recalcular.</p>` : ''}${adv}`,
        });
      },
      error: e => { this.ocupado.set(null); this.fijarError(v.id, mensaje(e, 'No se pudo simular el impacto')); },
    });
  }

  aprobar(v: VersionExt): void {
    this.ocupado.set(v.id);
    this.fijarError(v.id, null);
    this.api.aprobarVersion(v.id).subscribe({
      next: r => {
        this.ocupado.set(null);
        this.recargarTodo();
        if (r.estado === 'VIGENTE') {
          void Swal.fire({ icon: 'success', title: 'Publicada', text: `${r.clave} rige desde el ${fechaCorta(r.valid_from)}. Las versiones solapadas se recortaron (no se borran).`, timer: 3200, showConfirmButton: false });
        } else {
          void Swal.fire({ icon: 'info', title: 'Primera aprobación registrada', text: 'Por ser un parámetro crítico, falta la aprobación de otra persona (distinta de usted y de quien lo propuso).' });
        }
      },
      error: e => { this.ocupado.set(null); this.fijarError(v.id, mensaje(e, 'No se pudo aprobar')); this.avisarSiHistorial(v, 'No se pudo aprobar', e); },
    });
  }

  async rechazar(v: VersionExt): Promise<void> {
    const r = await Swal.fire({
      icon: 'warning', title: v.estado === 'BORRADOR' ? `Descartar el borrador v${v.version_num}` : `Rechazar la v${v.version_num}`,
      input: 'text', inputLabel: 'Motivo (queda en la bitácora)', inputPlaceholder: 'Ej.: la norma citada no corresponde',
      showCancelButton: true, confirmButtonText: v.estado === 'BORRADOR' ? 'Descartar' : 'Rechazar', cancelButtonText: 'Cancelar',
      inputValidator: x => (!x?.trim() ? 'Indique el motivo' : null),
    });
    if (!r.isConfirmed) return;
    this.ocupado.set(v.id);
    this.api.rechazarVersion(v.id, String(r.value).trim()).subscribe({
      next: () => { this.ocupado.set(null); this.recargarTodo(); },
      error: e => { this.ocupado.set(null); this.fijarError(v.id, mensaje(e, 'No se pudo rechazar')); this.avisarSiHistorial(v, 'No se pudo rechazar', e); },
    });
  }

  async validarPropuesto(v: VersionExt): Promise<void> {
    const unidad = this.unidadDe(v.clave);
    const r = await Swal.fire({
      icon: 'question', title: 'Validar con el valor propuesto',
      html: `<div style="text-align:left;line-height:1.55">
        <div><b>${escapar(this.nombreDe(v.clave))}</b> <code>${escapar(v.clave)}</code></div>
        <div>Vigencia: ${fechaCorta(v.valid_from)} → ${v.valid_to ? fechaCorta(v.valid_to) : 'sin fin'}</div>
        <div>Valor propuesto: <b>${escapar(valorParametro(v.valor_propuesto, unidad))}</b></div>
        <div>Norma: ${escapar(v.norma ?? 'sin norma registrada')}</div>
        <div>Fuente: ${v.url_norma ? escapar(v.url_norma) : 'sin enlace'} · ${v.fecha_consulta ? 'consultada el ' + fechaCorta(v.fecha_consulta) : 'sin fecha de consulta'}</div>
        <p style="margin:8px 0 0">Se crea una versión nueva con este valor que <b>pasa por aprobación</b>; al publicarse reemplaza a la pendiente.</p></div>`,
      input: 'text', inputLabel: 'Motivo o soporte revisado (opcional)', inputPlaceholder: 'Ej.: verificado contra la resolución publicada',
      showCancelButton: true, confirmButtonText: 'Validar y enviar a aprobación', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.ocupado.set(v.id);
    this.fijarError(v.id, null);
    this.api.validarVersion(v.id, undefined, undefined, String(r.value ?? '').trim() || undefined).subscribe({
      next: () => { this.ocupado.set(null); this.recargarTodo(); this.avisoValidado(); },
      error: e => { this.ocupado.set(null); this.fijarError(v.id, mensaje(e, 'No se pudo validar')); },
    });
  }

  abrirOtroValor(v: VersionExt): void {
    const d = this.definiciones().get(v.clave);
    this.erroresEditorOtro.set([]);
    // JSON: se parte vacío y el editor ofrece «Usar el valor propuesto» (el usuario lo confirma).
    this.otroValor.set({ id: v.id, valor: d?.tipo_dato === 'JSON' ? '' : valorEnTexto(v.valor_propuesto, d?.tipo_dato ?? ''), valorBool: v.valor_propuesto === true, norma: v.norma ?? '', motivo: '', url: '', fecha: '' });
  }

  campoOtro<K extends keyof OtroValor>(k: K, val: OtroValor[K]): void {
    this.otroValor.update(o => (o ? { ...o, [k]: val } : o));
  }

  conversionOtro(v: VersionExt): { ok: true; valor: unknown } | { ok: false; error: string } {
    const o = this.otroValor(), d = this.definiciones().get(v.clave);
    if (!o || !d) return { ok: false, error: '' };
    return this.convertir(d, o.valor, o.valorBool);
  }

  errorOtro(v: VersionExt): string | null {
    const c = this.conversionOtro(v);
    return c.ok ? null : c.error;
  }

  previaOtro(v: VersionExt): string | null {
    const c = this.conversionOtro(v);
    return c.ok ? valorParametro(c.valor, this.unidadDe(v.clave)) : null;
  }

  tipoDatoDe(clave: string): string {
    return this.definiciones().get(clave)?.tipo_dato ?? '';
  }

  validarOtro(v: VersionExt): void {
    const o = this.otroValor(), c = this.conversionOtro(v);
    if (!o || !c.ok) return;
    if (this.tipoDatoDe(v.clave) === 'JSON' && this.erroresEditorOtro().length) return;
    this.ocupado.set(v.id);
    this.fijarError(v.id, null);
    this.api.validarVersion(v.id, c.valor, o.norma.trim() || undefined, o.motivo.trim() || undefined, o.url.trim() || undefined, o.fecha || undefined).subscribe({
      next: () => { this.ocupado.set(null); this.otroValor.set(null); this.recargarTodo(); this.avisoValidado(); },
      error: e => { this.ocupado.set(null); this.fijarError(v.id, mensaje(e, 'No se pudo validar')); },
    });
  }

  private avisoValidado(): void {
    void Swal.fire({
      icon: 'success', title: 'Enviado a aprobación',
      text: 'La validación creó una versión nueva que ahora espera la aprobación de otra persona. Mientras tanto el valor sigue pendiente.',
      timer: 3600, showConfirmButton: false,
    });
  }

  /** En el historial no hay tarjeta donde mostrar el error: se avisa con el mensaje del servidor. */
  private avisarSiHistorial(v: VersionExt, titulo: string, e: unknown): void {
    if (this.vista() === 'catalogo') void Swal.fire({ icon: 'error', title: titulo, text: mensaje(e) });
    else this.fijarError(v.id, mensaje(e));
  }

  // ── Teclado ──────────────────────────────────────────────────────────────

  @HostListener('document:keydown', ['$event'])
  teclas(ev: KeyboardEvent): void {
    const t = ev.target as HTMLElement | null;
    const enCampo = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
    if (ev.key === '/' && !enCampo) {
      ev.preventDefault();
      document.getElementById(this.vista() === 'bandeja' ? 'par-filtro-bandeja' : 'par-filtro')?.focus();
    } else if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter' && this.formAbierto()) {
      ev.preventDefault();
      this.crearVersion();
    }
  }
}
