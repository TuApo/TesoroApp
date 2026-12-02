import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription } from 'rxjs';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { Cuenta, FilaBalance, MESES, MESES_CORTOS } from '../../core/fincore.models';
import { cifra, pesos, sumar } from '../../core/formato';
import { exportarExcel, FilaExcel, normalizar } from './exportar-excel';

/** Parámetros con los que se pide el balance al servidor (lo demás se filtra en pantalla). */
interface Consulta { anio: number; desde: number; hasta: number; nivel: number; tercero: boolean; cc: boolean; }

interface Totales { debitos: number; creditos: number; saldo_inicial: number; saldo_final: number; cuadra: boolean; }

/** Fila pintada: hoja (lo que devuelve el servidor) o agrupación calculada aquí con sumas exactas en centavos. */
export interface FilaVista {
  clave: string;
  codigo: string;
  nombre: string;
  grupo: boolean;
  profundidad: number;
  /** Códigos de las agrupaciones que la contienen (para plegar). */
  ancestros: string[];
  terceroId: string | null;
  terceroNombre: string | null;
  cc: string | null;
  saldoInicial: number;
  debitos: number;
  creditos: number;
  saldoFinal: number;
  /** Número de hojas que suma (solo agrupaciones). */
  hojas: number;
}

export const NIVELES: { valor: number; etiqueta: string; ayuda: string }[] = [
  { valor: 1, etiqueta: 'Clase', ayuda: '1 dígito' },
  { valor: 2, etiqueta: 'Grupo', ayuda: '2 dígitos' },
  { valor: 4, etiqueta: 'Cuenta', ayuda: '4 dígitos' },
  { valor: 6, etiqueta: 'Subcuenta', ayuda: '6 dígitos' },
  { valor: 0, etiqueta: 'Movimiento', ayuda: 'Cuentas auxiliares de movimiento' },
];

/**
 * Balance de prueba [REP-*]: saldo inicial, débitos, créditos y saldo final por nivel del plan,
 * opcionalmente por tercero y centro de costo, con agrupaciones y subtotales jerárquicos.
 * Cada cifra baja a sus movimientos en el panel lateral; los controles viven en la URL para
 * compartir la vista exacta.
 */
@Component({
  selector: 'app-fin-balance',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  templateUrl: './balance.html',
  styleUrls: ['../../styles/fin-comun.css', './balance.css'],
})
export class BalancePrueba {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private destroyRef = inject(DestroyRef);

  readonly cifra = cifra;
  readonly pesos = pesos;
  readonly niveles = NIVELES;
  readonly meses = MESES_CORTOS;
  readonly periodosOpc = MESES_CORTOS.map((m, i) => ({ valor: i + 1, etiqueta: i === 12 ? 'Cierre (P13)' : MESES[i] }));

  // ── Controles (inicializados desde la URL o el contexto) ─────────────────
  private qp = this.route.snapshot.queryParamMap;
  readonly anio = signal(anioValido(entero(this.qp.get('anio'), this.ctx.anio()), this.ctx.anio()));
  readonly desde = signal(entero(this.qp.get('desde'), 1));
  readonly hasta = signal(entero(this.qp.get('hasta'), this.ctx.periodo()));
  readonly nivel = signal(entero(this.qp.get('nivel'), 4));
  readonly porTercero = signal(this.qp.get('tercero') === '1');
  readonly porCc = signal(this.qp.get('cc') === '1');
  readonly texto = signal(this.qp.get('q') ?? '');
  readonly ocultarCero = signal(this.qp.get('cero') === '1');
  readonly agrupaciones = signal(this.qp.get('grupos') !== '0');

  readonly anios = computed(() => {
    const a = new Date().getFullYear();
    const lista = [a + 1, a, a - 1, a - 2, a - 3, a - 4];
    return lista.includes(this.anio()) ? lista : [...lista, this.anio()].sort((x, y) => y - x);
  });

  readonly consulta = computed<Consulta>(() => ({
    anio: this.anio(), desde: Math.min(this.desde(), this.hasta()), hasta: this.hasta(), nivel: this.nivel(),
    tercero: this.porTercero(), cc: this.porCc(),
  }));

  // ── Datos ────────────────────────────────────────────────────────────────
  readonly hojas = signal<FilaBalance[]>([]);
  readonly totales = signal<Totales | null>(null);
  /** Consulta con la que se obtuvieron los datos pintados (las columnas dependen de ella). */
  readonly cargada = signal<Consulta | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  private readonly plan = signal<Map<string, Cuenta>>(new Map());
  private peticion?: Subscription;

  readonly plegados = signal<ReadonlySet<string>>(new Set());
  readonly seleccion = signal<string | null>(null);
  readonly exportando = signal(false);

  private filtroInput = viewChild<ElementRef<HTMLInputElement>>('filtro');

  /** Hojas que pasan el filtro de texto y el de saldos en cero. */
  readonly hojasFiltradas = computed(() => {
    const q = this.texto().trim();
    const cero = this.ocultarCero();
    const plan = this.plan();
    let hs = this.hojas();
    if (cero) hs = hs.filter(h => Number(h.saldo_final) !== 0);
    if (!q) return hs;
    if (/^[0-9]+$/.test(q)) return hs.filter(h => h.codigo.startsWith(q) || q.startsWith(h.codigo));
    const qn = normalizar(q);
    return hs.filter(h => {
      if (normalizar(`${h.codigo} ${h.nombre} ${h.tercero_nombre ?? ''} ${h.cc ?? ''}`).includes(qn)) return true;
      // También por el nombre de sus agrupaciones («disponible» trae todo el grupo 11).
      for (let l = 1; l < h.codigo.length; l++) {
        const c = plan.get(h.codigo.slice(0, l));
        if (c && normalizar(c.nombre).includes(qn)) return true;
      }
      return false;
    });
  });

  readonly filas = computed(() => {
    const c = this.cargada();
    return construirBalance(this.hojasFiltradas(), this.plan(), this.agrupaciones(), !!c && (c.tercero || c.cc));
  });

  readonly visibles = computed(() => {
    const pl = this.plegados();
    if (!pl.size) return this.filas();
    return this.filas().filter(f => !f.ancestros.some(a => pl.has(a)));
  });

  readonly filtroActivo = computed(() => !!this.texto().trim() || this.ocultarCero());

  readonly totalesVisibles = computed(() => {
    const hs = this.hojasFiltradas();
    return {
      saldoInicial: sumar(hs.map(h => h.saldo_inicial)), debitos: sumar(hs.map(h => h.debitos)),
      creditos: sumar(hs.map(h => h.creditos)), saldoFinal: sumar(hs.map(h => h.saldo_final)), n: hs.length,
    };
  });

  readonly diferencia = computed(() => {
    const t = this.totales();
    return t ? sumar([t.debitos, -t.creditos]) : 0;
  });

  readonly columnas = computed(() => 6 + (this.cargada()?.tercero ? 1 : 0) + (this.cargada()?.cc ? 1 : 0));

  readonly descripcion = computed(() => {
    const c = this.consulta();
    const rango = c.desde === c.hasta ? `${MESES[c.desde - 1]} ${c.anio}` : `${MESES[c.desde - 1]} a ${MESES[c.hasta - 1]} ${c.anio}`;
    const nivel = NIVELES.find(n => n.valor === c.nivel)?.etiqueta ?? '';
    return `${rango} · nivel ${nivel.toLowerCase()}${c.tercero ? ' · por tercero' : ''}${c.cc ? ' · por centro de costo' : ''}`;
  });

  constructor() {
    this.api.cuentas().subscribe({ next: cs => this.plan.set(new Map(cs.map(c => [c.codigo, c]))), error: () => {} });

    // Cambio de período en la barra del módulo → el balance se mueve con él (salvo la primera vez si vino por URL).
    let primera = true;
    effect(() => {
      const a = this.ctx.anio(), p = this.ctx.periodo();
      untracked(() => {
        if (primera) { primera = false; return; }
        this.anio.set(a);
        this.hasta.set(p);
        if (this.desde() > p) this.desde.set(1);
      });
    });

    // Recarga cuando cambian los parámetros del servidor o la empresa.
    effect(() => {
      const q = this.consulta();
      const empresa = this.ctx.empresaId();
      untracked(() => { if (empresa) this.cargar(q); });
    });

    // Controles → URL (compartible), con una pequeña espera para no reescribirla en cada tecla.
    let temporizador: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      const c = this.consulta(), q = this.texto().trim(), cero = this.ocultarCero(), grupos = this.agrupaciones();
      untracked(() => {
        clearTimeout(temporizador);
        temporizador = setTimeout(() => {
          void this.router.navigate([], {
            relativeTo: this.route, replaceUrl: true,
            queryParams: {
              anio: c.anio, desde: c.desde, hasta: c.hasta, nivel: c.nivel,
              tercero: c.tercero ? 1 : null, cc: c.cc ? 1 : null, q: q || null, cero: cero ? 1 : null, grupos: grupos ? null : 0,
            },
          });
        }, 350);
      });
    });
    this.destroyRef.onDestroy(() => { clearTimeout(temporizador); this.peticion?.unsubscribe(); });
  }

  cargar(q: Consulta = this.consulta()): void {
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.peticion = this.api.balancePrueba({ anio: q.anio, desde: q.desde, hasta: q.hasta, nivel: q.nivel, tercero: q.tercero, cc: q.cc }).subscribe({
      next: r => {
        const t = r.totales ?? {};
        this.hojas.set(r.filas ?? []);
        this.totales.set({
          debitos: Number(t['debitos'] ?? 0), creditos: Number(t['creditos'] ?? 0),
          saldo_inicial: Number(t['saldo_inicial'] ?? 0), saldo_final: Number(t['saldo_final'] ?? 0), cuadra: t['cuadra'] === true,
        });
        this.cargada.set(q);
        this.plegados.set(new Set());
        this.cargando.set(false);
      },
      error: e => { this.error.set(e?.error?.message ?? 'No se pudo generar el balance de prueba'); this.cargando.set(false); },
    });
  }

  // ── Controles ────────────────────────────────────────────────────────────

  cambiarDesde(v: string): void {
    const n = Number(v);
    this.desde.set(n);
    if (n > this.hasta()) this.hasta.set(n);
  }

  cambiarHasta(v: string): void {
    const n = Number(v);
    this.hasta.set(n);
    if (n < this.desde()) this.desde.set(n);
  }

  /** Atajo: todo el año hasta el período del contexto. */
  anioCorrido(): void {
    this.anio.set(this.ctx.anio());
    this.desde.set(1);
    this.hasta.set(this.ctx.periodo());
  }

  soloPeriodo(): void {
    this.anio.set(this.ctx.anio());
    this.desde.set(this.ctx.periodo());
    this.hasta.set(this.ctx.periodo());
  }

  alternar(f: FilaVista, ev?: Event): void {
    ev?.stopPropagation();
    this.plegados.update(s => {
      const n = new Set(s);
      if (n.has(f.codigo)) n.delete(f.codigo); else n.add(f.codigo);
      return n;
    });
  }

  expandirTodo(): void { this.plegados.set(new Set()); }

  /** Pliega a un nivel de profundidad: 0 deja solo las clases. */
  plegarA(profundidad: number): void {
    this.plegados.set(new Set(this.filas().filter(f => f.grupo && f.profundidad >= profundidad).map(f => f.codigo)));
  }

  plegado(f: FilaVista): boolean { return this.plegados().has(f.codigo); }

  @HostListener('document:keydown', ['$event'])
  atajos(ev: KeyboardEvent): void {
    const t = ev.target as HTMLElement | null;
    const escribiendo = !!t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    if (ev.key === '/' && !escribiendo) {
      ev.preventDefault();
      this.filtroInput()?.nativeElement.focus();
    }
  }

  // ── Drill-down ───────────────────────────────────────────────────────────

  verCuenta(f: FilaVista, ev?: Event): void {
    ev?.stopPropagation();
    this.seleccion.set(f.clave);
    this.panel.abrir({ tipo: 'cuenta', codigo: f.codigo, titulo: `${f.codigo} ${f.nombre}` });
  }

  verMovimientos(f: FilaVista, ev?: Event): void {
    ev?.stopPropagation();
    const c = this.cargada() ?? this.consulta();
    this.seleccion.set(f.clave);
    const quien = f.terceroNombre ? ` · ${f.terceroNombre}` : '';
    const cc = f.cc ? ` · CC ${f.cc}` : '';
    this.panel.abrir({
      tipo: 'movimientos', cuenta: f.codigo, anio: c.anio, desde: c.desde, hasta: c.hasta,
      tercero: f.grupo ? null : f.terceroId, cc: f.grupo ? null : f.cc,
      sin_tercero: c.tercero && !f.grupo && !f.terceroId, sin_cc: c.cc && !f.grupo && !f.cc,
      titulo: `${f.codigo} ${f.nombre}${quien}${cc} · ${this.meses[c.desde - 1]}–${this.meses[c.hasta - 1]} ${c.anio}`,
    });
  }

  /** El saldo inicial dentro del mismo año baja a los movimientos de los meses anteriores. */
  verSaldoInicial(f: FilaVista, ev?: Event): void {
    ev?.stopPropagation();
    const c = this.cargada() ?? this.consulta();
    if (c.desde <= 1) return;
    this.seleccion.set(f.clave);
    this.panel.abrir({
      tipo: 'movimientos', cuenta: f.codigo, anio: c.anio, desde: 1, hasta: c.desde - 1,
      tercero: f.grupo ? null : f.terceroId, cc: f.grupo ? null : f.cc,
      sin_tercero: c.tercero && !f.grupo && !f.terceroId, sin_cc: c.cc && !f.grupo && !f.cc,
      titulo: `${f.codigo} · saldo inicial (${this.meses[0]}–${this.meses[c.desde - 2]} ${c.anio})`,
    });
  }

  // ── Exportar ─────────────────────────────────────────────────────────────

  async exportar(): Promise<void> {
    const c = this.cargada();
    if (!c || this.exportando()) return;
    this.exportando.set(true);
    try {
      const columnas = [
        { titulo: 'Código', ancho: 14 }, { titulo: 'Nombre' },
        ...(c.tercero ? [{ titulo: 'Tercero' }] : []), ...(c.cc ? [{ titulo: 'Centro de costo', ancho: 16 }] : []),
        { titulo: 'Saldo inicial', cifra: true, ancho: 18 }, { titulo: 'Débitos', cifra: true, ancho: 18 },
        { titulo: 'Créditos', cifra: true, ancho: 18 }, { titulo: 'Saldo final', cifra: true, ancho: 18 },
      ];
      const filas: FilaExcel[] = this.filas().map(f => ({
        celdas: [f.codigo, f.nombre, ...(c.tercero ? [f.terceroNombre ?? ''] : []), ...(c.cc ? [f.cc ?? ''] : []),
          f.saldoInicial, f.debitos, f.creditos, f.saldoFinal],
        estilo: f.grupo ? 'grupo' : undefined,
        sangria: f.profundidad,
      }));
      const t = this.filtroActivo() ? this.totalesVisibles() : null;
      const tot = this.totales();
      if (t) {
        filas.push({ celdas: ['', `Totales visibles (${t.n} cuentas)`, ...(c.tercero ? [''] : []), ...(c.cc ? [''] : []), t.saldoInicial, t.debitos, t.creditos, t.saldoFinal], estilo: 'total' });
      }
      if (tot) {
        filas.push({ celdas: ['', 'Totales del balance', ...(c.tercero ? [''] : []), ...(c.cc ? [''] : []), tot.saldo_inicial, tot.debitos, tot.creditos, tot.saldo_final], estilo: 'total' });
      }
      const empresa = this.ctx.empresa();
      await exportarExcel({
        archivo: `Balance de prueba ${empresa?.nombre_corto ?? ''} ${c.anio} ${this.meses[c.desde - 1]}-${this.meses[c.hasta - 1]}`,
        hoja: 'Balance de prueba',
        titulo: `Balance de prueba · ${empresa?.razon_social ?? empresa?.nombre_corto ?? ''}`,
        subtitulos: [
          `NIT ${empresa?.nit ?? ''}${empresa?.dv ? '-' + empresa.dv : ''} · ${this.descripcion()}`,
          `${tot?.cuadra ? 'Cuadra' : 'NO cuadra'} · ${this.texto().trim() ? 'Filtro: «' + this.texto().trim() + '» · ' : ''}Generado ${new Date().toLocaleString('es-CO')}`,
        ],
        columnas,
        filas,
        columnaSangria: 0,
      });
    } catch (e: any) {
      void Swal.fire({ icon: 'error', title: 'No se pudo exportar', text: e?.message ?? '' });
    } finally {
      this.exportando.set(false);
    }
  }
}

function entero(v: string | null, porDefecto: number): number {
  const n = v === null ? NaN : Number(v);
  return Number.isFinite(n) ? n : porDefecto;
}

/**
 * Arma las filas del balance: hojas del servidor + agrupaciones calculadas por prefijo de código
 * (las que existan en el plan; sin plan, los cortes estándar del PUC 1-2-4-6-8). Las sumas van en
 * centavos enteros para que el subtotal cuadre exacto con las hojas. `dividir` = hay columnas de
 * tercero / CC: se agrega el subtotal de la cuenta sobre sus terceros.
 */
export function construirBalance(hojas: FilaBalance[], plan: Map<string, Cuenta>, agrupar: boolean, dividir: boolean): FilaVista[] {
  const centavos = (n: number) => Math.round(Number(n ?? 0) * 100);
  const ancestrosDe = (codigo: string): string[] => {
    const out: string[] = [];
    if (plan.size) {
      for (let l = 1; l < codigo.length; l++) { const p = codigo.slice(0, l); if (plan.has(p)) out.push(p); }
    } else {
      for (const l of [1, 2, 4, 6, 8]) if (l < codigo.length) out.push(codigo.slice(0, l));
    }
    return out;
  };

  interface Acum { codigo: string; nombre: string; si: number; d: number; c: number; sf: number; n: number; ancestros: string[]; }
  const grupos = new Map<string, Acum>();
  const filas: FilaVista[] = [];

  for (const h of hojas) {
    const anc = agrupar ? ancestrosDe(h.codigo) : [];
    if (agrupar && dividir) anc.push(h.codigo);
    for (let i = 0; i < anc.length; i++) {
      const g = anc[i];
      let a = grupos.get(g);
      if (!a) {
        a = { codigo: g, nombre: g === h.codigo ? h.nombre : plan.get(g)?.nombre ?? `Grupo ${g}`, si: 0, d: 0, c: 0, sf: 0, n: 0, ancestros: anc.slice(0, i) };
        grupos.set(g, a);
      }
      a.si += centavos(h.saldo_inicial);
      a.d += centavos(h.debitos);
      a.c += centavos(h.creditos);
      a.sf += centavos(h.saldo_final);
      a.n++;
    }
    filas.push({
      clave: `H|${h.codigo}|${h.tercero_id ?? ''}|${h.cc ?? ''}`, codigo: h.codigo,
      nombre: h.nombre, grupo: false, profundidad: anc.length, ancestros: anc,
      terceroId: h.tercero_id, terceroNombre: h.tercero_id ? (h.tercero_nombre ?? '(tercero sin nombre)') : null, cc: h.cc,
      saldoInicial: Number(h.saldo_inicial), debitos: Number(h.debitos), creditos: Number(h.creditos), saldoFinal: Number(h.saldo_final), hojas: 1,
    });
  }
  for (const a of grupos.values()) {
    filas.push({
      clave: `G|${a.codigo}`, codigo: a.codigo, nombre: a.nombre, grupo: true, profundidad: a.ancestros.length, ancestros: a.ancestros,
      terceroId: null, terceroNombre: null, cc: null,
      saldoInicial: a.si / 100, debitos: a.d / 100, creditos: a.c / 100, saldoFinal: a.sf / 100, hojas: a.n,
    });
  }
  return filas.sort((x, y) => {
    if (x.codigo !== y.codigo) return x.codigo < y.codigo ? -1 : 1;
    if (x.grupo !== y.grupo) return x.grupo ? -1 : 1;
    const tx = x.terceroNombre ?? '', ty = y.terceroNombre ?? '';
    if (tx !== ty) return tx.localeCompare(ty, 'es');
    return (x.cc ?? '').localeCompare(y.cc ?? '', 'es');
  });
}

/** Un año fuera de rango en la URL (vacío, 0, 20266…) vuelve al del contexto. */
function anioValido(a: number, porDefecto: number): number {
  return a >= 2000 && a <= 2100 ? a : porDefecto;
}
