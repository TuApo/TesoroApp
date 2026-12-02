import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription, forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import Swal from 'sweetalert2';
import { FinEscrituraDirective } from '../../components/escritura/fin-escritura.directive';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { cifra, compacto, pesos, sumar } from '../../core/formato';
import {
  Aprendizaje, GrupoSugerencias, LineaExtractoSugerida, LineaLibroSugerida, MetricasConciliacion, NIVELES, NivelSugerencia, OpcionSugerida,
  REGLAS_PUNTAJE, ResumenSugerencias, dia, momento, num, si, tipoCuentaTexto,
} from '../../core/bancos.models';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';
import { normalizar } from '../balance/exportar-excel';

/** Cuenta propia tal como la lista /tesoreria/cuentas (con lo que falta por conciliar). */
interface CuentaBanco {
  id: string;
  banco_codigo: string | null;
  banco_nombre: string | null;
  numero: string;
  tipo: string;
  cuenta_contable: string;
  activa: boolean | number;
  pendientes_extracto: number;
  ultimo_extracto: string | null;
}

interface ReglaVista { clave: string; nombre: string; valor: number; pct: number; texto: string; tono: 'ok' | 'warn' | 'bajo' | 'neg' }

interface OpcionVista {
  id: string;
  tipo: 'UNO_A_UNO' | 'COMBINACION' | 'IA';
  rango: number;
  nivel: NivelSugerencia;
  puntaje: number;
  ambigua: boolean;
  diferencia: number;
  explicacion: string | null;
  reglas: ReglaVista[];
  base: number | null;
  libro: LineaLibroSugerida[];
  sumaLibro: number;
}

interface GrupoVista { extracto: LineaExtractoSugerida; opciones: OpcionVista[] }

interface FilaResultado { id: string; ok: boolean; motivo: string | null; extracto: LineaExtractoSugerida | null }

const POR_PAGINA = 25;

/**
 * Conciliación con sugerencias [TES · informe §6.3]: para cada línea del extracto sin pareja, el servidor propone una o
 * varias parejas del libro con su puntaje, nivel (ALTA / MEDIA / BAJA) y el porqué (desglose por regla). Nada se concilia
 * sin el clic de una persona: se confirma una por una, o varias ALTA marcadas a mano. Con diferencia, la explicación es
 * obligatoria. Lo confirmado y lo rechazado alimenta lo aprendido.
 */
@Component({
  selector: 'app-fin-conciliacion-sugerida',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FinEscrituraDirective, RouterLink, MatIconModule, MatTooltipModule],
  templateUrl: './conciliacion-sugerida.html',
  styleUrls: ['../../styles/fin-comun.css', '../../styles/bancos-comun.css', './conciliacion-sugerida.css'],
})
export class ConciliacionSugerida {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private destroyRef = inject(DestroyRef);

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly compacto = compacto;
  readonly dia = dia;
  readonly momento = momento;
  readonly niveles = NIVELES;
  readonly tipoCuenta = tipoCuentaTexto;

  // ── Cuentas ────────────────────────────────────────────────────────────────
  readonly cuentas = signal<CuentaBanco[]>([]);
  readonly cargandoCuentas = signal(true);
  readonly errorCuentas = signal<string | null>(null);
  readonly cuentaId = signal('');
  readonly cuenta = computed(() => this.cuentas().find(c => c.id === this.cuentaId()) ?? null);
  private cuentaPedida: string | null = null;

  // ── Sugerencias ────────────────────────────────────────────────────────────
  readonly grupos = signal<GrupoVista[]>([]);
  readonly metricas = signal<MetricasConciliacion | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly generando = signal(false);
  readonly resumen = signal<ResumenSugerencias | null>(null);
  readonly nivel = signal<NivelSugerencia | ''>('');
  readonly texto = signal('');
  readonly pagina = signal(0);
  readonly marcadas = signal<ReadonlySet<string>>(new Set());
  /** Id de la opción en curso, o 'varias' mientras se confirman las marcadas. */
  readonly trabajando = signal<string | null>(null);
  readonly resultadoVarias = signal<{ confirmadas: number; filas: FilaResultado[] } | null>(null);
  private peticion?: Subscription;

  // ── Lo aprendido ───────────────────────────────────────────────────────────
  readonly verAprendizaje = signal(false);
  readonly aprendizaje = signal<Aprendizaje[] | null>(null);
  readonly errorAprendizaje = signal<string | null>(null);

  // ── Derivados ──────────────────────────────────────────────────────────────
  readonly conteo = computed(() => {
    const c = { ALTA: 0, MEDIA: 0, BAJA: 0, lineas: this.grupos().length, combinaciones: 0 };
    for (const g of this.grupos()) for (const o of g.opciones) { c[o.nivel]++; if (o.tipo === 'COMBINACION') c.combinaciones++; }
    return c;
  });

  readonly filtrados = computed<GrupoVista[]>(() => {
    const n = this.nivel(), q = normalizar(this.texto());
    const out: GrupoVista[] = [];
    for (const g of this.grupos()) {
      const opciones = n ? g.opciones.filter(o => o.nivel === n) : g.opciones;
      if (!opciones.length) continue;
      if (q) {
        const heno = normalizar(`${g.extracto.descripcion ?? ''} ${g.extracto.referencia ?? ''} ${cifra(g.extracto.valor)} ${opciones.flatMap(o => o.libro.map(l => `${l.numero ?? ''} ${l.descripcion ?? ''} ${l.documento_ref ?? ''}`)).join(' ')}`);
        if (!heno.includes(q)) continue;
      }
      out.push(opciones === g.opciones ? g : { extracto: g.extracto, opciones });
    }
    return out;
  });

  readonly paginas = computed(() => Math.max(1, Math.ceil(this.filtrados().length / POR_PAGINA)));
  readonly paginaGrupos = computed(() => {
    const i = Math.min(this.pagina(), this.paginas() - 1) * POR_PAGINA;
    return this.filtrados().slice(i, i + POR_PAGINA);
  });

  /** ALTA visibles y sin ambigüedad: las que «Marcar todas las ALTA» puede marcar. */
  readonly altasMarcables = computed(() => this.filtrados().flatMap(g => g.opciones.filter(o => o.nivel === 'ALTA' && !o.ambigua && o.diferencia === 0)));

  readonly seleccion = computed(() => {
    const m = this.marcadas();
    const filas = this.grupos().flatMap(g => g.opciones.filter(o => m.has(o.id)).map(o => ({ g, o })));
    return { n: filas.length, valor: sumar(filas.map(x => x.g.extracto.valor)), ids: filas.map(x => x.o.id) };
  });

  readonly precision = computed(() => {
    const p = this.metricas()?.precision;
    return p === null || p === undefined ? null : num(p);
  });

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const c = q.get('cuenta');
      if (c && c !== this.cuentaId()) {
        if (this.cuentas().some(x => x.id === c)) this.elegirCuenta(c, false);
        else this.cuentaPedida = c;
      }
    });

    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        if (!empresa) return;
        this.cuentaId.set('');
        this.grupos.set([]);
        this.metricas.set(null);
        this.resumen.set(null);
        this.resultadoVarias.set(null);
        this.aprendizaje.set(null);
        this.cargarCuentas();
      });
    });

    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());
  }

  // ── Carga ──────────────────────────────────────────────────────────────────

  cargarCuentas(): void {
    this.cargandoCuentas.set(true);
    this.errorCuentas.set(null);
    this.api.bancos().subscribe({
      next: cs => {
        const lista = (cs as unknown as CuentaBanco[]).map(c => ({ ...c, pendientes_extracto: num(c.pendientes_extracto) }));
        this.cuentas.set(lista);
        this.cargandoCuentas.set(false);
        const pedida = this.cuentaPedida ?? this.cuentaId();
        this.cuentaPedida = null;
        const elegida = lista.find(c => c.id === pedida)
          ?? lista.filter(c => si(c.activa)).sort((a, b) => b.pendientes_extracto - a.pendientes_extracto)[0] ?? lista[0] ?? null;
        if (elegida) this.elegirCuenta(elegida.id, elegida.id !== pedida);
      },
      error: e => { this.errorCuentas.set(mensajeError(e, 'No se pudieron cargar las cuentas bancarias')); this.cargandoCuentas.set(false); },
    });
  }

  elegirCuenta(id: string, actualizarUrl = true): void {
    if (!id) return;
    const cambio = id !== this.cuentaId();
    this.cuentaId.set(id);
    if (cambio) {
      this.grupos.set([]);
      this.metricas.set(null);
      this.resumen.set(null);
      this.resultadoVarias.set(null);
      this.marcadas.set(new Set());
      this.pagina.set(0);
    }
    if (actualizarUrl) {
      void this.router.navigate([], { relativeTo: this.route, queryParams: { cuenta: id }, queryParamsHandling: 'merge', replaceUrl: true });
    }
    this.cargar();
  }

  /** Sugerencias y métricas de la cuenta. `silencioso`: sin esqueleto (después de confirmar o rechazar). */
  cargar(silencioso = false): void {
    const id = this.cuentaId();
    if (!id) return;
    this.peticion?.unsubscribe();
    if (!silencioso) this.cargando.set(true);
    this.error.set(null);
    this.peticion = forkJoin({
      gs: this.api.bancosSugerencias(id),
      m: this.api.bancosMetricasConciliacion(id).pipe(catchError(() => of(null))),
    }).subscribe({
      next: ({ gs, m }) => {
        if (id !== this.cuentaId()) return;
        const grupos = (gs ?? []).map(vistaGrupo).filter(g => g.opciones.length);
        this.grupos.set(grupos);
        this.metricas.set(m);
        // Las marcas que ya no existen (confirmadas, rechazadas o regeneradas) se quitan.
        const vivas = new Set(grupos.flatMap(g => g.opciones.map(o => o.id)));
        this.marcadas.update(s => new Set([...s].filter(x => vivas.has(x))));
        this.cargando.set(false);
      },
      error: e => { this.error.set(mensajeError(e, 'No se pudieron cargar las sugerencias')); this.cargando.set(false); },
    });
  }

  generar(): void {
    const id = this.cuentaId();
    if (!id || this.generando()) return;
    this.generando.set(true);
    this.resumen.set(null);
    this.api.bancosGenerarSugerencias(id).subscribe({
      next: r => {
        this.generando.set(false);
        this.resumen.set(normalizarResumen(r));
        this.pagina.set(0);
        this.cargar(true);
      },
      error: e => { this.generando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudieron generar las sugerencias', text: mensajeError(e) }); },
    });
  }

  /** Pide a la IA una opinión sobre lo que las reglas no pudieron sugerir. Solo agrega sugerencias de nivel bajo: confirmar sigue siendo de una persona. */
  sugerirConIa(): void {
    const id = this.cuentaId();
    if (!id || this.generando()) return;
    this.generando.set(true);
    this.api.bancosSugerirConIa(id).subscribe({
      next: r => {
        this.generando.set(false);
        void Swal.fire({ icon: 'info', title: 'Sugerencias con IA', text: r.casos ? `La IA dejó ${r.sugeridas} sugerencia(s) para revisar de ${r.casos} movimiento(s).` : 'No hay movimientos sin sugerencia con candidatos en el libro.' });
        this.cargar(true);
      },
      error: e => { this.generando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo consultar la IA', text: mensajeError(e) }); },
    });
  }

  // ── Decisiones (siempre con el clic de la persona) ─────────────────────────

  async confirmar(g: GrupoVista, o: OpcionVista): Promise<void> {
    if (this.trabajando()) return;
    const resumen = this.resumenHtml(g, o);
    let explicacion: string | null = null;
    if (o.diferencia !== 0) {
      const r = await Swal.fire({
        title: 'Confirmar con diferencia',
        html: `${resumen}<div style="margin-top:10px;color:#B45309;font-size:13px;text-align:left">El extracto y el libro difieren en <b>${pesos(o.diferencia, { decimales: true })}</b>.
          Explique por qué (comisión, GMF, redondeo…): queda en la bitácora de la conciliación.</div>`,
        input: 'textarea', inputPlaceholder: 'Ej.: el banco descontó la comisión de la transferencia',
        inputValidator: v => (!v?.trim() ? 'La explicación es obligatoria cuando hay diferencia' : null),
        icon: 'warning', showCancelButton: true, confirmButtonText: 'Confirmar conciliación', cancelButtonText: 'Cancelar',
      });
      if (!r.isConfirmed) return;
      explicacion = String(r.value).trim();
    } else {
      const r = await Swal.fire({
        title: 'Confirmar la conciliación', html: resumen, icon: 'question',
        showCancelButton: true, confirmButtonText: 'Confirmar', cancelButtonText: 'Cancelar',
      });
      if (!r.isConfirmed) return;
    }
    this.trabajando.set(o.id);
    this.api.bancosConfirmarSugerencia(o.id, explicacion).subscribe({
      next: () => {
        this.trabajando.set(null);
        this.quitarGrupo(g.extracto.id);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2200, showConfirmButton: false, title: 'Conciliación confirmada' });
        this.despuesDeDecidir();
      },
      error: e => { this.trabajando.set(null); void Swal.fire({ icon: 'warning', title: 'No se pudo confirmar', text: mensajeError(e) }); this.cargar(true); },
    });
  }

  async rechazar(g: GrupoVista, o: OpcionVista): Promise<void> {
    if (this.trabajando()) return;
    const r = await Swal.fire({
      title: 'Rechazar la sugerencia',
      html: `${this.resumenHtml(g, o)}<div style="margin-top:10px;font-size:13px;text-align:left">La línea del extracto sigue pendiente. El motivo ayuda a que el sistema no vuelva a proponer una pareja así.</div>`,
      input: 'textarea', inputPlaceholder: 'Ej.: es el pago de otra factura del mismo proveedor',
      inputValidator: v => (!v?.trim() ? 'Indique el motivo' : null),
      icon: 'question', showCancelButton: true, confirmButtonText: 'Rechazar', cancelButtonText: 'Cancelar', confirmButtonColor: '#DC2626',
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(o.id);
    this.api.bancosRechazarSugerencia(o.id, String(r.value).trim()).subscribe({
      next: () => {
        this.trabajando.set(null);
        this.grupos.update(gs => gs.map(x => x.extracto.id === g.extracto.id ? { ...x, opciones: x.opciones.filter(y => y.id !== o.id) } : x).filter(x => x.opciones.length));
        this.marcadas.update(s => { const n = new Set(s); n.delete(o.id); return n; });
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2000, showConfirmButton: false, title: 'Sugerencia rechazada' });
        this.despuesDeDecidir();
      },
      error: e => { this.trabajando.set(null); void Swal.fire({ icon: 'warning', title: 'No se pudo rechazar', text: mensajeError(e) }); },
    });
  }

  marcar(o: OpcionVista, valor: boolean): void {
    if (o.nivel !== 'ALTA') return;
    this.marcadas.update(s => { const n = new Set(s); if (valor) n.add(o.id); else n.delete(o.id); return n; });
  }

  marcarAltas(): void {
    this.marcadas.update(s => new Set([...s, ...this.altasMarcables().map(o => o.id)]));
  }

  quitarMarcas(): void {
    this.marcadas.set(new Set());
  }

  async confirmarSeleccionadas(): Promise<void> {
    const sel = this.seleccion();
    if (!sel.n || this.trabajando()) return;
    const r = await Swal.fire({
      title: `Confirmar ${sel.n} ${sel.n === 1 ? 'conciliación' : 'conciliaciones'}`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.6">
        <div><b>${sel.n}</b> línea(s) del extracto por <b>${pesos(sel.valor, { decimales: true })}</b>, todas de nivel ALTA y marcadas por usted.</div>
        <div style="margin-top:8px;opacity:.85;font-size:12.5px">Cada una se confirma por separado: si alguna ya no aplica (otra persona la concilió o cambió el libro),
        no frena las demás y verá el motivo.</div></div>`,
      icon: 'question', showCancelButton: true, confirmButtonText: 'Confirmar las marcadas', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    const porId = new Map(this.grupos().flatMap(g => g.opciones.map(o => [o.id, g.extracto] as const)));
    this.trabajando.set('varias');
    this.api.bancosConfirmarVarias(sel.ids).subscribe({
      next: res => {
        this.trabajando.set(null);
        const filas: FilaResultado[] = (res.resultados ?? []).map(x => ({ id: x.id, ok: si(x.ok), motivo: x.motivo ?? null, extracto: porId.get(x.id) ?? null }));
        this.resultadoVarias.set({ confirmadas: num(res.confirmadas), filas });
        const ok = new Set(filas.filter(f => f.ok && f.extracto).map(f => f.extracto!.id));
        this.grupos.update(gs => gs.filter(g => !ok.has(g.extracto.id)));
        this.marcadas.set(new Set());
        this.despuesDeDecidir();
        setTimeout(() => this.host.nativeElement.querySelector('.cs-resultado')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 60);
      },
      error: e => { this.trabajando.set(null); void Swal.fire({ icon: 'warning', title: 'No se pudieron confirmar', text: mensajeError(e) }); },
    });
  }

  private quitarGrupo(lineaId: string): void {
    const ids = new Set(this.grupos().find(g => g.extracto.id === lineaId)?.opciones.map(o => o.id) ?? []);
    this.grupos.update(gs => gs.filter(g => g.extracto.id !== lineaId));
    this.marcadas.update(s => new Set([...s].filter(x => !ids.has(x))));
  }

  /** Otra opción pudo usar las mismas líneas del libro: se vuelve a pedir la lista sin esqueleto. */
  private despuesDeDecidir(): void {
    this.cargar(true);
    this.ctx.avisarCambios();
    if (this.verAprendizaje()) this.cargarAprendizaje();
  }

  // ── Lo aprendido ───────────────────────────────────────────────────────────

  alternarAprendizaje(abierto: boolean): void {
    this.verAprendizaje.set(abierto);
    if (abierto && this.aprendizaje() === null) this.cargarAprendizaje();
  }

  private cargarAprendizaje(): void {
    this.errorAprendizaje.set(null);
    this.api.bancosAprendizaje(200).subscribe({
      next: a => this.aprendizaje.set((a ?? []).map(x => ({ ...x, confirmaciones: num(x.confirmaciones), rechazos: num(x.rechazos) }))),
      error: e => { this.aprendizaje.set([]); this.errorAprendizaje.set(mensajeError(e, 'No se pudo cargar lo aprendido')); },
    });
  }

  // ── Presentación ───────────────────────────────────────────────────────────

  filtrarNivel(n: NivelSugerencia): void {
    this.nivel.set(this.nivel() === n ? '' : n);
    this.pagina.set(0);
  }

  irPagina(delta: number): void {
    this.pagina.update(p => Math.max(0, Math.min(this.paginas() - 1, p + delta)));
    setTimeout(() => this.host.nativeElement.querySelector('.cs-lista')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 30);
  }

  textoCuenta(c: CuentaBanco): string {
    return `${c.banco_nombre ?? c.banco_codigo ?? 'Banco'} · ${tipoCuentaTexto(c.tipo)} ${c.numero}${c.pendientes_extracto ? ` — ${c.pendientes_extracto} por conciliar` : ''}`;
  }

  verCuentaContable(codigo: string | null | undefined): void {
    if (codigo) this.panel.abrir({ tipo: 'cuenta', codigo });
  }

  pct(v: number): string {
    return `${Math.round(v * 100)} %`;
  }

  private resumenHtml(g: GrupoVista, o: OpcionVista): string {
    const libro = o.libro.map(l => `<li><span style="font-family:var(--font-mono)">${escapar(l.numero ?? '—')}</span> · ${escapar(dia(l.fecha))} · ${escapar(l.descripcion ?? '')}
      <b style="float:right">${pesos(l.valor, { decimales: true })}</b></li>`).join('');
    return `<div style="text-align:left;font-size:13.5px;line-height:1.55">
      <div style="font-weight:700;margin-bottom:2px">Extracto · ${escapar(dia(g.extracto.fecha))}</div>
      <div>${escapar(g.extracto.descripcion ?? '')}${g.extracto.referencia ? ` · ref. ${escapar(g.extracto.referencia)}` : ''}
        <b style="float:right">${pesos(g.extracto.valor, { decimales: true })}</b></div>
      <div style="font-weight:700;margin:10px 0 2px">Libro (${o.libro.length} ${o.libro.length === 1 ? 'línea' : 'líneas'})</div>
      <ul style="margin:0;padding-left:16px">${libro}</ul>
      <div style="margin-top:8px;opacity:.8;font-size:12.5px">Nivel ${escapar(NIVELES[o.nivel]?.nombre ?? o.nivel)} · puntaje ${this.pct(o.puntaje)}${o.ambigua ? ' · ambigua: hay otras parejas parecidas' : ''}</div></div>`;
  }
}

function vistaGrupo(g: GrupoSugerencias): GrupoVista {
  const extracto = { ...g.extracto, valor: num(g.extracto?.valor) };
  return { extracto, opciones: (g.opciones ?? []).map(vistaOpcion).sort((a, b) => a.rango - b.rango) };
}

function vistaOpcion(o: OpcionSugerida): OpcionVista {
  const libro = (o.libro ?? []).map(l => ({ ...l, valor: num(l.valor) }));
  const d: Record<string, number | null> = o.desglose ?? {};
  const reglas: ReglaVista[] = [];
  for (const r of REGLAS_PUNTAJE) {
    const v = d[r.clave];
    if (v === null || v === undefined) continue;
    const valor = num(v);
    if (r.clave === 'aprendizaje') {
      reglas.push({ ...r, valor, pct: Math.min(100, Math.abs(valor) * 100), texto: `${valor > 0 ? '+' : '−'}${Math.round(Math.abs(valor) * 100)} pts`, tono: valor >= 0 ? 'ok' : 'neg' });
    } else {
      reglas.push({ ...r, valor, pct: Math.max(0, Math.min(100, valor * 100)), texto: `${Math.round(valor * 100)} %`, tono: valor >= .9 ? 'ok' : valor >= .5 ? 'warn' : 'bajo' });
    }
  }
  const nivel = (['ALTA', 'MEDIA', 'BAJA'].includes(o.nivel) ? o.nivel : 'BAJA') as NivelSugerencia;
  return {
    id: o.id, tipo: o.tipo === 'COMBINACION' ? 'COMBINACION' : o.tipo === 'IA' ? 'IA' : 'UNO_A_UNO', rango: num(o.rango), nivel, puntaje: num(o.puntaje), ambigua: si(o.ambigua),
    diferencia: num(o.diferencia), explicacion: o.explicacion ?? null, reglas, base: d['base'] === null || d['base'] === undefined ? null : num(d['base']),
    libro, sumaLibro: sumar(libro.map(l => l.valor)),
  };
}

function normalizarResumen(r: ResumenSugerencias): ResumenSugerencias {
  return { pendientes: num(r.pendientes), con_sugerencia: num(r.con_sugerencia), alta: num(r.alta), media: num(r.media), baja: num(r.baja), combinaciones: num(r.combinaciones) };
}
