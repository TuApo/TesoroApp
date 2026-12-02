import {
  ChangeDetectionStrategy, Component, ElementRef, HostListener, Injector, afterNextRender, computed, effect, inject, signal, untracked, viewChild,
} from '@angular/core';
import { Location } from '@angular/common';
import { ActivatedRoute, NavigationEnd, NavigationSkipped, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { combineLatest, firstValueFrom, of } from 'rxjs';
import { catchError, debounceTime, filter, map, switchMap } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { Comprobante, ComprobanteIn, Cuenta, EstadoPeriodo, Hallazgo, Linea, LineaIn, MESES, Periodo, Tercero } from '../../core/fincore.models';
import { cifra, fechaCorta, hoyIso, leerMonto, nitCompleto, pesos, sumar } from '../../core/formato';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';
import { SelectorTercero } from '../../components/selector-tercero/selector-tercero';
import { TipoComprobante, escapar, mensajeError } from '../comprobantes/comprobante-util';

/** Campos editables de una línea (también el orden de las celdas en la rejilla). */
type Campo = 'cuenta' | 'tercero' | 'cc' | 'documento' | 'descripcion' | 'base' | 'debito' | 'credito';
type CampoTexto = 'cc' | 'documento' | 'descripcion';
type CampoMonto = 'base' | 'debito' | 'credito';

/**
 * Una línea en edición. Los montos guardan el TEXTO que escribe el usuario (para no reescribirle
 * el campo mientras teclea) y el número leído con `leerMonto`; al salir del campo el texto se
 * formatea. `clave` es local y estable (el servidor renumera las líneas al guardar).
 */
interface FilaEd {
  clave: number;
  cuenta: string;
  info: Cuenta | null;
  terceroId: string | null;
  terceroEtiqueta: string | null;
  cc: string;
  documento: string;
  descripcion: string;
  base: number | null;
  baseTxt: string;
  debito: number | null;
  debitoTxt: string;
  credito: number | null;
  creditoTxt: string;
}

/** Lo que se manda al servidor y, por posición, a qué fila corresponde cada línea. */
interface Entrada { cuerpo: ComprobanteIn; claves: number[] }

interface HallazgoVista {
  nivel: 'ERROR' | 'AVISO';
  codigo: string;
  clave: number | null;
  numero: number | null;
  campo: Campo | null;
  texto: string;
}

interface GrupoPrevia { codigo: string; nombre: string; debito: number; credito: number; lineas: number }

const FLECHAS: ReadonlySet<Campo> = new Set<Campo>(['documento', 'descripcion', 'base', 'debito', 'credito']);
const RUTA = '/dashboard/contabilidad/comprobantes';
const URL_NUEVO = /\/comprobantes\/nuevo$/;
const SUBLEDGER_NOMBRE: Record<string, string> = {
  GL: 'contabilidad general', CXP: 'cuentas por pagar', CXC: 'cuentas por cobrar', TES: 'tesorería', FACT: 'facturación', NOM: 'nómina', ACT: 'activos fijos',
};

function estadoSubledger(p: Periodo, sub: string): EstadoPeriodo {
  switch (sub) {
    case 'CXP': return p.estado_cxp;
    case 'CXC': return p.estado_cxc;
    case 'TES': return p.estado_tes;
    case 'FACT': return p.estado_fact;
    case 'NOM': return p.estado_nom;
    case 'ACT': return p.estado_act;
    default: return p.estado_gl;
  }
}

function enBlanco(f: FilaEd): boolean {
  return !f.cuenta.trim() && !f.terceroId && !f.cc.trim() && !f.documento.trim() && !f.descripcion.trim()
    && !f.debitoTxt.trim() && !f.creditoTxt.trim() && !f.baseTxt.trim();
}

function centavos(v: number | null | undefined): number {
  return Math.round(Number(v ?? 0) * 100);
}

/** Qué campo de la línea señala cada código de hallazgo del servidor. */
function campoDeHallazgo(codigo: string): Campo | null {
  if (codigo.startsWith('CUENTA')) return 'cuenta';
  if (codigo === 'EXIGE_TERCERO' || codigo.startsWith('TERCERO')) return 'tercero';
  if (codigo === 'EXIGE_CC' || codigo === 'CC') return 'cc';
  if (codigo === 'EXIGE_DOCUMENTO') return 'documento';
  if (codigo === 'EXIGE_BASE') return 'base';
  if (codigo === 'DOBLE' || codigo === 'VACIA' || codigo === 'NEGATIVO') return 'debito';
  return null;
}

/**
 * Editor de comprobantes: cabecera + rejilla de líneas tipo hoja de cálculo, validación en vivo
 * contra el servidor, vista previa del asiento y barra de totales siempre visible.
 *
 * Teclado: Enter/Tab avanzan · Ctrl+Enter agrega línea · Ctrl+S guarda · Ctrl+Shift+Enter
 * contabiliza · Supr en una fila vacía la quita · ↑/↓ en montos y textos cambian de fila.
 * Pegar un bloque de Excel (cuenta, NIT, CC, descripción, débito, crédito) crea las líneas.
 */
@Component({
  selector: 'app-fin-editor-comprobante',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, RouterLink, SelectorCuenta, SelectorTercero],
  templateUrl: './editor-comprobante.html',
  styleUrls: ['../../styles/fin-comun.css', './editor-comprobante.css'],
})
export class EditorComprobante {
  private api = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private location = inject(Location);
  private injector = inject(Injector);

  readonly cifra = cifra;
  readonly pesos = pesos;
  readonly fechaCorta = fechaCorta;

  private readonly rejilla = viewChild<ElementRef<HTMLElement>>('rejilla');

  // ── Estado del documento ───────────────────────────────────────────────────
  readonly id = signal<string | null>(null);
  readonly carga = signal<'cargando' | 'listo' | 'error'>('cargando');
  readonly errorCarga = signal<string | null>(null);
  /** Comprobante de origen cuando se duplica (?desde=id). */
  readonly copiaDe = signal<string | null>(null);
  readonly creadoPor = signal<string | null>(null);

  readonly tipo = signal('');
  readonly fecha = signal('');
  readonly descripcion = signal('');
  readonly nota = signal('');
  readonly verNota = signal(false);
  readonly filas = signal<FilaEd[]>([]);

  readonly sucio = signal(false);
  readonly guardando = signal(false);
  readonly contabilizando = signal(false);
  readonly guardadoEn = signal<Date | null>(null);
  readonly aviso = signal<{ tono: 'ok' | 'warn' | 'error' | 'info'; texto: string } | null>(null);
  readonly previaAbierta = signal(false);

  // ── Catálogos ──────────────────────────────────────────────────────────────
  readonly tipos = signal<TipoComprobante[]>([]);
  readonly cuentas = signal<Map<string, Cuenta>>(new Map());
  readonly cuentasCargadas = signal(false);
  readonly ccs = signal<{ codigo: string; nombre: string }[]>([]);
  private readonly periodosCache = signal<Record<number, Periodo[]>>({});

  // ── Validación en vivo ─────────────────────────────────────────────────────
  readonly validando = signal(false);
  readonly validacion = signal<{ hallazgos: Hallazgo[]; claves: number[] } | null>(null);

  private siguienteClave = 1;
  private revision = 0;
  private temporizadorAviso: ReturnType<typeof setTimeout> | null = null;

  // ── Derivados ──────────────────────────────────────────────────────────────
  readonly ocupado = computed(() => this.guardando() || this.contabilizando());
  readonly tiposActivos = computed(() => this.tipos().filter(t => t.activo !== false));
  readonly tipoActual = computed(() => this.tipos().find(t => t.codigo === this.tipo()) ?? null);
  readonly hayBase = computed(() => this.filas().some(f => f.info?.exige_base || f.baseTxt.trim() !== ''));
  readonly ccValidos = computed(() => new Set(this.ccs().map(c => c.codigo)));

  readonly entrada = computed<Entrada>(() => {
    const lineas: LineaIn[] = [];
    const claves: number[] = [];
    for (const f of this.filas()) {
      if (enBlanco(f)) continue;
      lineas.push({
        cuenta: f.cuenta.trim(),
        tercero_id: f.terceroId,
        cc: f.cc.trim().toUpperCase() || null,
        documento_ref: f.documento.trim() || null,
        descripcion: f.descripcion.trim() || null,
        debito: f.debito ?? 0,
        credito: f.credito ?? 0,
        base_impuesto: f.base,
      });
      claves.push(f.clave);
    }
    const cuerpo: ComprobanteIn = {
      tipo: this.tipo(), fecha: this.fecha(), descripcion: this.descripcion().trim(), nota: this.nota().trim() || null, lineas,
    };
    return { cuerpo, claves };
  });

  readonly numLineas = computed(() => this.entrada().claves.length);
  readonly totalDebito = computed(() => sumar(this.filas().map(f => f.debito)));
  readonly totalCredito = computed(() => sumar(this.filas().map(f => f.credito)));
  /** Diferencia en centavos ENTEROS: así se decide si cuadra (nada de comparar flotantes). */
  readonly diferenciaCent = computed(() => centavos(this.totalDebito()) - centavos(this.totalCredito()));
  readonly diferencia = computed(() => this.diferenciaCent() / 100);
  readonly semaforo = computed<'vacio' | 'ok' | 'mal'>(() => {
    if (centavos(this.totalDebito()) === 0 && centavos(this.totalCredito()) === 0) return 'vacio';
    return this.diferenciaCent() === 0 ? 'ok' : 'mal';
  });
  readonly cuadra = computed(() => this.semaforo() === 'ok');

  /** Hallazgos con el número de fila VISIBLE (el servidor numera solo las líneas no vacías). */
  readonly hallazgos = computed<HallazgoVista[]>(() => {
    const v = this.validacion();
    if (!v) return [];
    const posicion = new Map(this.filas().map((f, i) => [f.clave, i + 1]));
    const out = v.hallazgos.map<HallazgoVista>(h => {
      const clave = h.linea !== null && h.linea !== undefined ? v.claves[h.linea - 1] ?? null : null;
      return {
        nivel: h.nivel, codigo: h.codigo, clave,
        numero: clave !== null ? posicion.get(clave) ?? null : null,
        campo: campoDeHallazgo(h.codigo),
        texto: h.mensaje.replace(/^Línea \d+:\s*/, ''),
      };
    });
    return out.sort((a, b) => (a.nivel === b.nivel ? (a.numero ?? 0) - (b.numero ?? 0) : a.nivel === 'ERROR' ? -1 : 1));
  });
  readonly errores = computed(() => this.hallazgos().filter(h => h.nivel === 'ERROR').length);
  readonly avisos = computed(() => this.hallazgos().filter(h => h.nivel === 'AVISO').length);
  readonly porFila = computed(() => {
    const m = new Map<number, HallazgoVista[]>();
    for (const h of this.hallazgos()) if (h.clave !== null) m.set(h.clave, [...(m.get(h.clave) ?? []), h]);
    return m;
  });
  /** «clave:campo» con error, para marcar el control exacto. */
  readonly camposConError = computed(() => new Set(this.hallazgos().filter(h => h.clave !== null && h.campo).map(h => `${h.clave}:${h.campo}`)));

  /** Asiento agrupado por cuenta, débitos primero y créditos después (como quedará en el libro). */
  readonly previa = computed<GrupoPrevia[]>(() => {
    const mapa = this.cuentas();
    const grupos = new Map<string, { codigo: string; nombre: string; d: number; c: number; lineas: number }>();
    for (const f of this.filas()) {
      if (!f.cuenta.trim() && f.debito === null && f.credito === null) continue;
      const k = f.cuenta.trim();
      const g = grupos.get(k) ?? {
        codigo: k, nombre: f.info?.nombre ?? mapa.get(k)?.nombre ?? (k ? 'Cuenta no encontrada' : 'Sin cuenta'), d: 0, c: 0, lineas: 0,
      };
      g.d += centavos(f.debito);
      g.c += centavos(f.credito);
      g.lineas++;
      grupos.set(k, g);
    }
    const lista = [...grupos.values()].map(g => ({ codigo: g.codigo, nombre: g.nombre, debito: g.d / 100, credito: g.c / 100, lineas: g.lineas }));
    return [...lista.filter(g => g.debito >= g.credito), ...lista.filter(g => g.debito < g.credito)];
  });

  /** Período al que cae la fecha (el tipo de cierre va al 13) y su estado en GL y en el subledger del tipo. */
  readonly infoPeriodo = computed(() => {
    const f = this.fecha();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return null;
    const anio = Number(f.slice(0, 4));
    const t = this.tipoActual();
    const periodo = t?.clase === 'CIERRE' ? 13 : Number(f.slice(5, 7));
    const lista = anio === this.ctx.anio() && this.ctx.periodos().length ? this.ctx.periodos() : this.periodosCache()[anio];
    const p = lista?.find(x => x.periodo === periodo) ?? null;
    const sub = t?.subledger ?? 'GL';
    return {
      anio, periodo, etiqueta: `${MESES[periodo - 1]} ${anio}`, conocido: !!p, sub,
      gl: p?.estado_gl ?? null, estadoSub: p ? estadoSubledger(p, sub) : null,
    };
  });
  readonly avisoPeriodo = computed<string | null>(() => {
    const i = this.infoPeriodo();
    if (!i || !i.conocido) return null;
    const txt = (e: EstadoPeriodo | null) => (e === 'CERRADO' ? 'cerrado' : 'en cierre');
    if (i.gl !== 'ABIERTO') {
      return `${i.etiqueta} está ${txt(i.gl)} en contabilidad general: puede guardar el borrador, pero no contabilizarlo hasta que se reabra o cambie la fecha.`;
    }
    if (i.sub !== 'GL' && i.estadoSub !== 'ABIERTO') {
      return `${i.etiqueta} está ${txt(i.estadoSub)} en ${SUBLEDGER_NOMBRE[i.sub] ?? i.sub} (módulo del tipo ${this.tipo()}): no se podrá contabilizar con esta fecha.`;
    }
    return null;
  });

  constructor() {
    // Catálogos de la empresa.
    this.api.tiposComprobante().subscribe({
      next: t => {
        this.tipos.set(t);
        if (!this.tipo()) this.tipo.set(this.tipoPorDefecto());
      },
      error: () => this.tipos.set([]),
    });
    this.api.cuentas().subscribe({
      next: cs => { this.cuentas.set(new Map(cs.map(c => [c.codigo, c]))); this.cuentasCargadas.set(true); },
      error: () => this.cuentasCargadas.set(false),
    });
    this.api.dimensiones().subscribe({
      next: d => this.ccs.set(d.valores.filter(v => v.dimension === 'CC' && v.activa !== false).map(v => ({ codigo: v.codigo, nombre: v.nombre }))),
      error: () => this.ccs.set([]),
    });

    // Cuando llega el plan de cuentas, completa lo que exige cada cuenta ya escrita.
    effect(() => {
      const mapa = this.cuentas();
      if (!mapa.size) return;
      untracked(() => this.filas.update(fs => fs.map(f => (!f.info && f.cuenta && mapa.has(f.cuenta) ? { ...f, info: mapa.get(f.cuenta) ?? null } : f))));
    });

    // Períodos de otro año distinto al del contexto (para avisar si la fecha cae en uno cerrado).
    effect(() => {
      const f = this.fecha();
      if (!/^\d{4}-/.test(f)) return;
      const anio = Number(f.slice(0, 4));
      if (anio < 2000 || anio > 2100 || anio === this.ctx.anio()) return;
      untracked(() => {
        if (this.periodosCache()[anio]) return;
        this.api.periodos(anio).subscribe({ next: ps => this.periodosCache.update(c => ({ ...c, [anio]: ps })), error: () => {} });
      });
    });

    // Validación en vivo: 500 ms después del último cambio.
    toObservable(this.entrada).pipe(
      debounceTime(500),
      filter(() => this.carga() === 'listo'),
      switchMap(e => {
        if (e.cuerpo.lineas.length === 0 || !e.cuerpo.fecha) return of({ e, h: [] as Hallazgo[] });
        this.validando.set(true);
        return this.api.validar(e.cuerpo).pipe(map(h => ({ e, h })), catchError(() => of({ e, h: null })));
      }),
      takeUntilDestroyed(),
    ).subscribe(r => {
      this.validando.set(false);
      if (r.h) this.validacion.set({ hallazgos: r.h, claves: r.e.claves });
    });

    // Ruta: /nuevo, /nuevo?desde=<id> (duplicar) o /:id/editar.
    combineLatest([this.route.paramMap, this.route.queryParamMap]).pipe(takeUntilDestroyed()).subscribe(([p, q]) => {
      const id = p.get('id');
      if (id) this.cargar(id, false);
      else if (q.get('desde')) this.cargar(q.get('desde') as string, true);
      else this.reiniciar(false);
    });

    // Tras el primer guardado la URL pasa a /:id/editar SIN navegar (no se pierde el foco), así que
    // el estado del router puede no coincidir con la URL. Una navegación a este mismo editor puede
    // entonces (a) ignorarse por «misma URL» o (b) reutilizar el componente sin que cambien los
    // parámetros. En ambos casos se sincroniza aquí.
    this.router.events.pipe(takeUntilDestroyed()).subscribe(e => {
      if (e instanceof NavigationSkipped && URL_NUEVO.test(e.url)) {
        void this.nuevo();
      } else if (e instanceof NavigationEnd) {
        const editar = /\/comprobantes\/([^/?#]+)\/editar$/.exec(e.urlAfterRedirects);
        if (editar && editar[1] !== this.id() && this.carga() !== 'cargando') this.cargar(editar[1], false);
        else if (URL_NUEVO.test(e.urlAfterRedirects) && this.id()) void this.nuevo(true);
      }
    });
  }

  // ── Carga e inicio ─────────────────────────────────────────────────────────
  private tipoPorDefecto(): string {
    const ts = this.tiposActivos();
    return ts.find(t => t.codigo === 'CC')?.codigo ?? ts.find(t => t.clase === 'MANUAL')?.codigo ?? ts[0]?.codigo ?? 'CC';
  }

  private fechaPorDefecto(): string {
    const r = this.ctx.rangoPeriodo();
    const hoy = hoyIso();
    if (hoy >= r.desde && hoy <= r.hasta) return hoy;
    return hoy > r.hasta ? r.hasta : r.desde;
  }

  private filaNueva(parcial: Partial<FilaEd> = {}): FilaEd {
    return {
      clave: this.siguienteClave++, cuenta: '', info: null, terceroId: null, terceroEtiqueta: null, cc: '', documento: '', descripcion: '',
      base: null, baseTxt: '', debito: null, debitoTxt: '', credito: null, creditoTxt: '', ...parcial,
    };
  }

  private filaDesdeLinea(l: Linea): FilaEd {
    const d = Number(l.debito) || null;
    const c = Number(l.credito) || null;
    const b = l.base_impuesto === null || l.base_impuesto === undefined ? null : Number(l.base_impuesto);
    return this.filaNueva({
      cuenta: l.cuenta ?? '',
      info: this.cuentas().get(l.cuenta) ?? null,
      terceroId: l.tercero_id,
      terceroEtiqueta: l.tercero_id ? [l.tercero_nombre, l.tercero_documento].filter(Boolean).join(' · ') : null,
      cc: l.cc ?? '',
      documento: l.documento_ref ?? '',
      descripcion: l.descripcion ?? '',
      base: b, baseTxt: b === null ? '' : cifra(b),
      debito: d, debitoTxt: d ? cifra(d) : '',
      credito: c, creditoTxt: c ? cifra(c) : '',
    });
  }

  private cargar(id: string, copia: boolean): void {
    this.carga.set('cargando');
    this.errorCarga.set(null);
    this.validacion.set(null);
    this.api.comprobante(id).subscribe({
      next: c => this.aplicar(c, copia),
      error: e => { this.carga.set('error'); this.errorCarga.set(mensajeError(e, 'No se pudo abrir el comprobante')); },
    });
  }

  private aplicar(c: Comprobante, copia: boolean): void {
    if (!copia && c.estado !== 'BORRADOR') {
      // Ya no es borrador: no se edita, se consulta.
      this.router.navigate([RUTA, c.id], { replaceUrl: true });
      return;
    }
    const filas = c.lineas.map(l => this.filaDesdeLinea(l));
    while (filas.length < 2) filas.push(this.filaNueva());
    this.id.set(copia ? null : c.id);
    this.copiaDe.set(copia ? (c.numero ?? c.descripcion) : null);
    this.creadoPor.set(copia ? null : c.creado_por);
    this.tipo.set(copia && c.tipo === 'RV' ? this.tipoPorDefecto() : c.tipo);
    this.fecha.set(copia ? this.fechaPorDefecto() : c.fecha.substring(0, 10));
    this.descripcion.set(c.descripcion ?? '');
    this.nota.set(copia ? '' : (c.nota ?? ''));
    this.verNota.set(!copia && !!c.nota);
    this.filas.set(filas);
    this.sucio.set(copia);
    this.guardadoEn.set(null);
    this.carga.set('listo');
  }

  /** Deja el editor en blanco para un comprobante nuevo. */
  private reiniciar(actualizarUrl = true): void {
    this.id.set(null);
    this.copiaDe.set(null);
    this.creadoPor.set(null);
    this.tipo.set(this.tipos().length ? this.tipoPorDefecto() : '');
    this.fecha.set(this.fechaPorDefecto());
    this.descripcion.set('');
    this.nota.set('');
    this.verNota.set(false);
    this.filas.set([this.filaNueva(), this.filaNueva()]);
    this.validacion.set(null);
    this.sucio.set(false);
    this.guardadoEn.set(null);
    this.aviso.set(null);
    this.carga.set('listo');
    if (actualizarUrl) this.location.replaceState(`${RUTA}/nuevo`);
    afterNextRender(() => (document.getElementById('ed-descripcion') as HTMLInputElement | null)?.focus(), { injector: this.injector });
  }

  /** Empieza uno nuevo (confirma si hay cambios). `urlYaCambiada`: el router ya puso /nuevo. */
  async nuevo(urlYaCambiada = false): Promise<void> {
    if (this.sucio() && !(await this.confirmarPerder())) {
      const id = this.id();
      if (urlYaCambiada) this.location.replaceState(id ? `${RUTA}/${id}/editar` : `${RUTA}/nuevo`);
      return;
    }
    this.reiniciar();
  }

  private async confirmarPerder(): Promise<boolean> {
    const r = await Swal.fire({
      icon: 'warning', titleText: 'Hay cambios sin guardar', text: '¿Descartarlos y empezar un comprobante nuevo?',
      showCancelButton: true, confirmButtonText: 'Descartar cambios', cancelButtonText: 'Seguir editando',
    });
    return r.isConfirmed;
  }

  // ── Edición ────────────────────────────────────────────────────────────────
  private marcarSucio(): void {
    this.sucio.set(true);
    this.revision++;
  }

  private editar(clave: number, fn: (f: FilaEd) => FilaEd): void {
    this.filas.update(fs => fs.map(f => (f.clave === clave ? fn(f) : f)));
    this.marcarSucio();
  }

  ponerCabecera(campo: 'tipo' | 'fecha' | 'descripcion' | 'nota', valor: string): void {
    this[campo].set(valor);
    this.marcarSucio();
  }

  ponerCodigo(clave: number, codigo: string): void {
    const c = (codigo ?? '').trim();
    this.editar(clave, f => (f.cuenta === c ? f : { ...f, cuenta: c, info: this.cuentas().get(c) ?? null }));
  }

  elegirCuenta(clave: number, cta: Cuenta | null): void {
    if (cta) {
      if (!this.cuentas().has(cta.codigo)) this.cuentas.update(m => new Map(m).set(cta.codigo, cta));
      this.editar(clave, f => ({ ...f, cuenta: cta.codigo, info: cta }));
      return;
    }
    // Código escrito a mano: se busca exacto (puede no estar en el mapa si el plan no cargó).
    const fila = this.filas().find(f => f.clave === clave);
    if (!fila?.cuenta || fila.info) return;
    const codigo = fila.cuenta;
    this.api.buscarCuentas(codigo, false, 5).subscribe({
      next: cs => {
        const exacta = cs.find(x => x.codigo === codigo);
        if (exacta) this.filas.update(fs => fs.map(f => (f.clave === clave && f.cuenta === codigo ? { ...f, info: exacta } : f)));
      },
      error: () => {},
    });
  }

  ponerTercero(clave: number, id: string | null): void {
    this.editar(clave, f => ({ ...f, terceroId: id, terceroEtiqueta: id ? f.terceroEtiqueta : null }));
  }

  elegirTercero(clave: number, t: Tercero | null): void {
    if (t) this.editar(clave, f => ({ ...f, terceroId: t.id, terceroEtiqueta: `${t.nombre} · ${nitCompleto(t.numero, t.dv)}` }));
  }

  ponerTexto(clave: number, campo: CampoTexto, valor: string): void {
    this.editar(clave, f => ({ ...f, [campo]: valor }));
  }

  /** Escribir en débito limpia el crédito y viceversa (una línea lleva uno de los dos). */
  escribirMonto(clave: number, campo: CampoMonto, texto: string): void {
    const n = leerMonto(texto);
    this.editar(clave, f => {
      const g: FilaEd = { ...f, [campo]: n, [`${campo}Txt`]: texto };
      if (campo === 'debito' && texto.trim() && n !== 0) { g.credito = null; g.creditoTxt = ''; }
      if (campo === 'credito' && texto.trim() && n !== 0) { g.debito = null; g.debitoTxt = ''; }
      return g;
    });
  }

  /** Al salir del campo, el monto se muestra formateado (1.234.567,89). */
  salirMonto(clave: number, campo: CampoMonto): void {
    this.filas.update(fs => fs.map(f => {
      if (f.clave !== clave) return f;
      const n = f[campo];
      const txt = n === null ? f[`${campo}Txt`] : n === 0 && campo !== 'base' ? '' : cifra(n);
      return txt === f[`${campo}Txt`] ? f : { ...f, [`${campo}Txt`]: txt, [campo]: n === 0 && campo !== 'base' ? null : n };
    }));
  }

  montoMal(texto: string, n: number | null): boolean {
    return texto.trim() !== '' && n === null;
  }

  conError(clave: number, campo: Campo): boolean {
    return this.camposConError().has(`${clave}:${campo}`);
  }

  nivelFila(clave: number): 'ERROR' | 'AVISO' | null {
    const hs = this.porFila().get(clave);
    if (!hs?.length) return null;
    return hs.some(h => h.nivel === 'ERROR') ? 'ERROR' : 'AVISO';
  }

  textoHallazgosFila(clave: number): string {
    return (this.porFila().get(clave) ?? []).map(h => h.texto).join('\n');
  }

  agregarFila(): void {
    const f = this.filaNueva();
    this.filas.update(fs => [...fs, f]);
    this.enfocar(f.clave, 'cuenta');
  }

  private insertarFila(indice: number): void {
    const f = this.filaNueva();
    this.filas.update(fs => [...fs.slice(0, indice), f, ...fs.slice(indice)]);
    this.enfocar(f.clave, 'cuenta');
  }

  quitarFila(clave: number, enfocarCampo?: Campo): void {
    const fs = this.filas();
    const i = fs.findIndex(f => f.clave === clave);
    if (i < 0) return;
    const resto = fs.filter(f => f.clave !== clave);
    this.filas.set(resto.length ? resto : [this.filaNueva()]);
    this.marcarSucio();
    const vecina = this.filas()[Math.max(0, i - 1)];
    if (enfocarCampo && vecina) this.enfocar(vecina.clave, enfocarCampo);
  }

  duplicarFila(clave: number): void {
    const fs = this.filas();
    const i = fs.findIndex(f => f.clave === clave);
    if (i < 0) return;
    const copia = { ...fs[i], clave: this.siguienteClave++ };
    this.filas.set([...fs.slice(0, i + 1), copia, ...fs.slice(i + 1)]);
    this.marcarSucio();
    this.enfocar(copia.clave, 'cuenta');
  }

  /**
   * Pone la diferencia en la última línea: si esa línea aún no tiene valor la recibe; si ya lo
   * tiene, se agrega una línea nueva con la diferencia (para no pisar un valor digitado).
   */
  cuadrar(): void {
    const dif = this.diferenciaCent();
    if (dif === 0) {
      this.avisar('info', this.semaforo() === 'vacio' ? 'Escriba primero los valores de las líneas.' : 'El comprobante ya cuadra.');
      return;
    }
    const valor = Math.abs(dif) / 100;
    const ultima = this.filas().at(-1);
    const objetivo = ultima && ultima.debito === null && ultima.credito === null ? ultima : null;
    const lado: Partial<FilaEd> = dif > 0
      ? { credito: valor, creditoTxt: cifra(valor), debito: null, debitoTxt: '' }
      : { debito: valor, debitoTxt: cifra(valor), credito: null, creditoTxt: '' };
    let clave: number;
    if (objetivo) {
      clave = objetivo.clave;
      this.editar(clave, f => ({ ...f, ...lado }));
    } else {
      const f = this.filaNueva(lado);
      clave = f.clave;
      this.filas.update(fs => [...fs, f]);
      this.marcarSucio();
    }
    const fila = this.filas().find(f => f.clave === clave);
    this.enfocar(clave, fila?.cuenta ? (dif > 0 ? 'credito' : 'debito') : 'cuenta');
    this.avisar('ok', `Se puso ${pesos(valor, { decimales: dif % 100 !== 0 })} al ${dif > 0 ? 'crédito' : 'débito'} de la última línea.`);
  }

  // ── Pegar desde Excel ──────────────────────────────────────────────────────
  alPegar(ev: ClipboardEvent): void {
    const texto = ev.clipboardData?.getData('text/plain') ?? '';
    const limpio = texto.replace(/\r/g, '').replace(/\n+$/, '');
    if (!limpio.includes('\t') && !limpio.includes('\n')) return; // un solo valor: pegado normal en el campo
    ev.preventDefault();
    const celda = (ev.target as HTMLElement).closest<HTMLElement>('[data-fila]');
    void this.pegarBloque(limpio, celda ? Number(celda.dataset['fila']) : null);
  }

  async pegarDesdePortapapeles(): Promise<void> {
    try {
      const t = await navigator.clipboard.readText();
      if (!t.trim()) throw new Error('vacío');
      await this.pegarBloque(t.replace(/\r/g, '').replace(/\n+$/, ''), null);
    } catch {
      this.avisar('info', 'Copie las celdas en Excel (cuenta, NIT, CC, descripción, débito, crédito) y pulse Ctrl+V sobre la rejilla.');
    }
  }

  /** Bloque TSV: cuenta · tercero (NIT o vacío) · CC · descripción · débito · crédito. */
  private async pegarBloque(texto: string, desdeClave: number | null): Promise<void> {
    const renglones = texto.split('\n').map(l => l.split('\t').map(c => c.trim())).filter(r => r.some(c => c));
    if (!renglones.length) return;
    // Fila de títulos de Excel (Cuenta, NIT, …): se ignora.
    const primero = renglones[0];
    if (!/\d/.test(primero[0] ?? '') && leerMonto(primero[4] ?? '') === null && leerMonto(primero[5] ?? '') === null) renglones.shift();
    if (!renglones.length) return;

    const mapa = this.cuentas();
    const nitPorClave = new Map<number, string>();
    const nuevas = renglones.map(r => {
      const [cuenta = '', nit = '', cc = '', desc = '', d = '', c = ''] = r;
      const codigo = cuenta.replace(/[\s.]/g, '');
      const deb = leerMonto(d);
      const cre = leerMonto(c);
      const f = this.filaNueva({
        cuenta: codigo, info: mapa.get(codigo) ?? null, cc: cc.toUpperCase(), descripcion: desc,
        debito: deb ? deb : null, debitoTxt: deb ? cifra(deb) : '',
        credito: cre ? cre : null, creditoTxt: cre ? cifra(cre) : '',
      });
      if (nit.replace(/\D/g, '')) nitPorClave.set(f.clave, nit);
      return f;
    });

    // Se insertan donde está el cursor (reemplazando esa fila si está vacía) o al final.
    this.filas.update(fs => {
      let base = fs;
      let i = desdeClave === null ? -1 : base.findIndex(f => f.clave === desdeClave);
      if (i >= 0 && enBlanco(base[i])) base = [...base.slice(0, i), ...base.slice(i + 1)];
      else if (i >= 0) i++;
      if (i < 0) {
        while (base.length && enBlanco(base[base.length - 1])) base = base.slice(0, -1);
        i = base.length;
      }
      return [...base.slice(0, i), ...nuevas, ...base.slice(i)];
    });
    this.marcarSucio();
    this.enfocar(nuevas[0].clave, 'cuenta');

    // Terceros por NIT (con o sin dígito de verificación).
    const noEncontrados: string[] = [];
    const nits = [...new Set(nitPorClave.values())];
    const hallados = new Map<string, Tercero | null>();
    await Promise.all(nits.map(async nit => {
      const partes = nit.split('-');
      const digitos = (partes.length > 1 ? partes[0] : nit).replace(/\D/g, '');
      const lista = await firstValueFrom(this.api.terceros(digitos, undefined, 10).pipe(catchError(() => of([] as Tercero[]))));
      let t = lista.find(x => x.numero === digitos) ?? null;
      if (!t && partes.length === 1 && digitos.length > 5) {
        // «9001234567» puede traer el DV pegado al final.
        const sinDv = digitos.slice(0, -1);
        t = lista.find(x => x.numero === sinDv && (x.dv ?? '') === digitos.slice(-1)) ?? null;
      }
      hallados.set(nit, t);
      if (!t) noEncontrados.push(nit);
    }));
    this.filas.update(fs => fs.map(f => {
      const nit = nitPorClave.get(f.clave);
      if (!nit) return f;
      const t = hallados.get(nit) ?? null;
      return t
        ? { ...f, terceroId: t.id, terceroEtiqueta: `${t.nombre} · ${nitCompleto(t.numero, t.dv)}` }
        : { ...f, terceroId: null, terceroEtiqueta: `${nit} (no encontrado)` };
    }));

    const desconocidas = this.cuentasCargadas() ? [...new Set(nuevas.filter(f => f.cuenta && !mapa.has(f.cuenta)).map(f => f.cuenta))] : [];
    const partes = [`Se pegaron ${nuevas.length} línea(s).`];
    if (noEncontrados.length) partes.push(`Terceros no encontrados: ${noEncontrados.slice(0, 5).join(', ')}${noEncontrados.length > 5 ? '…' : ''}.`);
    if (desconocidas.length) partes.push(`Cuentas que no existen: ${desconocidas.slice(0, 5).join(', ')}${desconocidas.length > 5 ? '…' : ''}.`);
    this.avisar(noEncontrados.length || desconocidas.length ? 'warn' : 'ok', partes.join(' '), 9000);
  }

  // ── Teclado ────────────────────────────────────────────────────────────────
  teclaRejilla(ev: KeyboardEvent): void {
    const celda = (ev.target as HTMLElement).closest<HTMLElement>('[data-campo]');
    if (!celda) return;
    const clave = Number(celda.dataset['fila']);
    const campo = celda.dataset['campo'] as Campo;
    const fs = this.filas();
    const i = fs.findIndex(f => f.clave === clave);
    if (i < 0) return;
    const fila = fs[i];
    const mod = ev.ctrlKey || ev.metaKey;

    if (ev.key === 'Enter' && mod && !ev.shiftKey) {
      ev.preventDefault();
      this.insertarFila(i + 1);
    } else if (ev.key === 'Enter' && !mod && !ev.shiftKey && !ev.altKey) {
      ev.preventDefault();
      // Con el valor puesto, Enter salta a la cuenta de la línea siguiente (como en una hoja).
      if ((campo === 'debito' && fila.debito) || campo === 'credito') { this.irAFila(i + 1, 'cuenta'); return; }
      // Elegida la cuenta, Enter salta a lo que ella exige y falta; si no falta nada, al débito.
      const salto = this.siguienteExigido(fila, campo);
      if (salto) this.enfocar(fila.clave, salto);
      else this.siguienteCelda(celda);
    } else if (ev.key === 'Tab' && !ev.shiftKey && !mod && this.esUltimaCelda(celda)) {
      ev.preventDefault();
      this.irAFila(i + 1, 'cuenta');
    } else if (ev.key === 'Delete' && !mod && enBlanco(fila) && fs.length > 1 && !(ev.target as HTMLInputElement).value) {
      ev.preventDefault();
      this.quitarFila(clave, campo);
    } else if ((ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && !mod && FLECHAS.has(campo)) {
      ev.preventDefault();
      this.irAFila(i + (ev.key === 'ArrowDown' ? 1 : -1), campo, false);
    }
  }

  /** Siguiente campo que la cuenta exige y está vacío (después de `desde`); si no hay, el débito. */
  private siguienteExigido(f: FilaEd, desde: Campo): Campo | null {
    const orden: Campo[] = ['cuenta', 'tercero', 'cc', 'documento', 'base'];
    const pos = orden.indexOf(desde);
    if (pos < 0 || !f.info) return null;
    const falta: Record<string, boolean> = {
      tercero: f.info.exige_tercero && !f.terceroId,
      cc: f.info.exige_cc && !f.cc.trim(),
      documento: f.info.exige_documento && !f.documento.trim(),
      base: f.info.exige_base && f.base === null,
    };
    return orden.slice(pos + 1).find(c => falta[c]) ?? 'debito';
  }

  /** Enter en la cabecera baja a la primera línea. */
  bajarALineas(ev: Event): void {
    ev.preventDefault();
    const f = this.filas()[0];
    if (f) this.enfocar(f.clave, 'cuenta');
  }

  @HostListener('document:keydown', ['$event'])
  atajos(ev: KeyboardEvent): void {
    if (ev.defaultPrevented || Swal.isVisible() || this.carga() !== 'listo') return;
    const mod = ev.ctrlKey || ev.metaKey;
    if (!mod) return;
    if (!ev.shiftKey && ev.key.toLowerCase() === 's') {
      ev.preventDefault();
      void this.guardar();
    } else if (ev.shiftKey && ev.key === 'Enter') {
      ev.preventDefault();
      void this.contabilizar();
    } else if (!ev.shiftKey && ev.key === 'Enter') {
      ev.preventDefault();
      this.agregarFila();
    }
  }

  @HostListener('window:beforeunload', ['$event'])
  antesDeSalir(ev: BeforeUnloadEvent): void {
    if (this.sucio()) ev.preventDefault();
  }

  private celdas(): HTMLElement[] {
    const r = this.rejilla()?.nativeElement;
    if (!r) return [];
    return Array.from(r.querySelectorAll<HTMLElement>('[data-campo]')).filter(el => !!el.querySelector('input:not([disabled]), select:not([disabled])'));
  }

  private esUltimaCelda(celda: HTMLElement): boolean {
    return this.celdas().at(-1) === celda;
  }

  private siguienteCelda(celda: HTMLElement): void {
    const lista = this.celdas();
    const i = lista.indexOf(celda);
    const sig = lista[i + 1];
    if (sig) this.enfocarEl(sig);
    else this.irAFila(this.filas().length, 'cuenta');
  }

  /** Enfoca el campo en la fila `indice`; más allá de la última crea una fila nueva. */
  private irAFila(indice: number, campo: Campo, crear = true): void {
    const fs = this.filas();
    if (indice < 0) return;
    if (indice >= fs.length) {
      if (!crear) return;
      this.agregarFila();
      return;
    }
    const destino = campo === 'base' && !this.hayBase() ? 'debito' : campo;
    this.enfocar(fs[indice].clave, destino);
  }

  private enfocarEl(celda: HTMLElement): void {
    const control = celda.querySelector<HTMLElement>('input:not([disabled]), select:not([disabled])');
    control?.focus();
    if (control instanceof HTMLInputElement) control.select();
  }

  /** Enfoca ya si la celda existe; si la fila es nueva, después del próximo pintado. */
  private enfocar(clave: number, campo: Campo): void {
    const buscar = () => this.rejilla()?.nativeElement.querySelector<HTMLElement>(`[data-fila="${clave}"][data-campo="${campo}"]`) ?? null;
    const ya = buscar();
    if (ya) { this.enfocarEl(ya); return; }
    afterNextRender(() => { const el = buscar(); if (el) this.enfocarEl(el); }, { injector: this.injector });
  }

  irAHallazgo(h: HallazgoVista): void {
    if (h.clave === null) return;
    this.enfocar(h.clave, h.campo === 'base' && !this.hayBase() ? 'debito' : (h.campo ?? 'cuenta'));
  }

  // ── Guardar, contabilizar, descartar ───────────────────────────────────────
  /** El selector de cuenta confirma lo escrito al perder el foco (tras 120 ms): se espera. */
  private async cerrarEdicion(): Promise<void> {
    const activo = document.activeElement as HTMLElement | null;
    if (activo?.closest('app-fin-selector-cuenta, app-fin-selector-tercero')) {
      activo.blur();
      await new Promise(r => setTimeout(r, 160));
    }
  }

  private avisar(tono: 'ok' | 'warn' | 'error' | 'info', texto: string, ms = 5000): void {
    this.aviso.set({ tono, texto });
    if (this.temporizadorAviso) clearTimeout(this.temporizadorAviso);
    this.temporizadorAviso = setTimeout(() => this.aviso.set(null), ms);
  }

  /** Guarda el borrador (crea o actualiza). Devuelve el id o null si falló. */
  async guardar(silencioso = false): Promise<string | null> {
    if (this.ocupado() && !silencioso) return null;
    await this.cerrarEdicion();
    if (!this.fecha()) { this.avisar('error', 'Indique la fecha del comprobante.'); return null; }
    if (!this.tipo()) { this.avisar('error', 'Elija el tipo de comprobante.'); return null; }
    const cuerpo = this.entrada().cuerpo;
    const rev = this.revision;
    const id = this.id();
    this.guardando.set(true);
    try {
      const c = await firstValueFrom(id ? this.api.actualizarComprobante(id, cuerpo) : this.api.crearComprobante(cuerpo));
      this.id.set(c.id);
      this.creadoPor.set(c.creado_por);
      this.copiaDe.set(null);
      if (rev === this.revision) this.sucio.set(false);
      this.guardadoEn.set(new Date());
      // Sin navegar (no se pierde el foco ni lo escrito): solo cambia la URL.
      if (!id) this.location.replaceState(`${RUTA}/${c.id}/editar`);
      if (!silencioso) this.avisar('ok', 'Borrador guardado.');
      return c.id;
    } catch (e) {
      const msg = mensajeError(e, 'No se pudo guardar el borrador');
      if (silencioso) void Swal.fire({ icon: 'error', title: 'No se pudo guardar', text: msg });
      else this.avisar('error', msg, 8000);
      return null;
    } finally {
      this.guardando.set(false);
    }
  }

  async contabilizar(): Promise<void> {
    if (this.ocupado()) return;
    await this.cerrarEdicion();
    const cuerpo = this.entrada().cuerpo;
    if (cuerpo.lineas.length < 2) {
      void Swal.fire({ icon: 'info', title: 'Faltan líneas', text: 'Un comprobante necesita al menos dos líneas (partida doble).' });
      return;
    }
    if (!this.cuadra()) {
      void Swal.fire({
        icon: 'warning', title: 'No cuadra',
        text: `Débitos ${pesos(this.totalDebito(), { decimales: true })} y créditos ${pesos(this.totalCredito(), { decimales: true })}: `
          + `diferencia ${pesos(Math.abs(this.diferencia()), { decimales: true })}. Corrija los valores o use «Cuadrar».`,
      });
      return;
    }
    this.contabilizando.set(true);
    try {
      // Validación final con lo que hay ahora mismo (la de vivo puede ir 500 ms atrás).
      const hs = await firstValueFrom(this.api.validar(cuerpo).pipe(catchError(() => of(null))));
      if (hs) {
        this.validacion.set({ hallazgos: hs, claves: this.entrada().claves });
        const errores = this.hallazgos().filter(h => h.nivel === 'ERROR');
        if (errores.length) {
          const lista = errores.slice(0, 6).map(h => `<li>${h.numero ? `<b>Línea ${h.numero}:</b> ` : ''}${escapar(h.texto)}</li>`).join('');
          void Swal.fire({
            icon: 'error', title: `${errores.length} error(es) impiden contabilizar`,
            html: `<ul style="text-align:left;margin:0;padding-left:18px;font-size:14px;line-height:1.5">${lista}</ul>`
              + (errores.length > 6 ? `<p style="margin:8px 0 0">… y ${errores.length - 6} más (ver «Validación»).</p>` : ''),
          });
          return;
        }
      }
      const id = await this.guardar(true);
      if (!id) return;
      const c = await firstValueFrom(this.api.contabilizar(id));
      this.sucio.set(false);
      const r = await Swal.fire({
        icon: 'success', title: `Contabilizado ${c.numero ?? ''}`,
        text: `${c.descripcion} · ${pesos(c.total_debito, { decimales: true })} en ${c.lineas_count || c.lineas.length} líneas.`,
        showDenyButton: true, confirmButtonText: 'Nuevo comprobante', denyButtonText: 'Ver comprobante', allowOutsideClick: false,
      });
      if (r.isConfirmed) this.reiniciar();
      else this.router.navigate([RUTA, c.id], { replaceUrl: true });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo contabilizar', text: `${mensajeError(e)}${this.id() ? ' El borrador quedó guardado.' : ''}` });
    } finally {
      this.contabilizando.set(false);
    }
  }

  async descartar(): Promise<void> {
    const id = this.id();
    if (!id && !this.sucio()) { this.router.navigate([RUTA]); return; }
    const r = await Swal.fire({
      icon: 'warning',
      titleText: id ? 'Descartar este borrador' : 'Descartar lo escrito',
      text: id
        ? 'El borrador queda marcado como descartado (se registra en la bitácora) y ya no se podrá contabilizar.'
        : 'Se perderán las líneas que no ha guardado.',
      showCancelButton: true, confirmButtonText: 'Descartar', cancelButtonText: 'Seguir editando',
    });
    if (!r.isConfirmed) return;
    if (id) {
      try {
        await firstValueFrom(this.api.descartar(id));
      } catch (e) {
        void Swal.fire({ icon: 'error', title: 'No se pudo descartar', text: mensajeError(e) });
        return;
      }
    }
    this.sucio.set(false);
    this.router.navigate([RUTA]);
  }

  horaGuardado(): string {
    const d = this.guardadoEn();
    return d ? d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }) : '';
  }
}
