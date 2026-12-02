import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription } from 'rxjs';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { MESES } from '../../core/fincore.models';
import { cifra, compacto, fechaHora, pesos, sumar } from '../../core/formato';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';
import { exportarExcel, FilaExcel } from '../balance/exportar-excel';
import { PanelGrupo } from './panel-grupo';

type Metodo = 'GLOBAL' | 'PROPORCIONAL' | 'PATRIMONIAL';
type Pestana = 'hoja' | 'intercompania' | 'estados' | 'corridas' | 'grupo';

interface Miembro { company_id: string; nombre_corto: string; razon_social: string; nit: string; dv: string; participacion: number; metodo: Metodo; es_matriz: boolean }
interface CorridaRes { id: string; anio: number; periodo: number; total_activo: number; eliminado: number; diferencias: number; creado_por: string | null; creado_en: string | null }
interface Grupo { id: string; nombre: string; descripcion: string | null; creado_por?: string | null; miembros: Miembro[]; corridas: CorridaRes[] }
interface FilaCuenta { cuenta: string; nombre: string; por_empresa: Record<string, number>; suma: number; eliminacion: number; consolidado: number }
interface Intercompania { empresa: string; contraparte: string; cuenta: string; saldo: number }
interface NoControlante { empresa: string; nombre: string; participacion: number; patrimonio_y_resultado: number; no_controlante: number }
interface Hallazgo { codigo: string; mensaje: string }
interface Consolidado {
  grupo: { id: string; nombre: string }; anio: number; periodo: number; miembros: Miembro[]; cuentas: FilaCuenta[]; por_clase: Record<string, number>;
  situacion_financiera: { activo: number; pasivo: number; patrimonio_controladora: number; interes_no_controlante: number; resultado_del_periodo: number; cuadra: boolean };
  resultados: { ingresos: number; costos: number; gastos: number; resultado: number; atribuible_no_controlante: number };
  intercompania: Intercompania[]; no_controlante: NoControlante[]; eliminado: number; diferencias: number;
  diferencias_detalle: { balance: number; resultados: number }; hallazgos: Hallazgo[];
}
interface FormGrupo {
  nuevo: boolean; nombre: string; descripcion: string;
  filas: { company_id: string; nombre: string; nit: string; incluida: boolean; participacion: string; metodo: Metodo; es_matriz: boolean }[];
}
interface Bloque { clase: string; nombre: string; filas: FilaCuenta[]; total: FilaCuenta }
interface ParIc {
  clave: string; a: string; b: string; filas: (Intercompania & { nombre: string })[];
  aBalance: number; aResultados: number; bBalance: number; bResultados: number; difBalance: number; difResultados: number;
}
interface Celda { empresa: Miembro; fila: FilaCuenta; valor: number }

const CLASES: Record<string, string> = { '1': 'Activo', '2': 'Pasivo', '3': 'Patrimonio', '4': 'Ingresos', '5': 'Gastos', '6': 'Costos de ventas', '7': 'Costos de producción' };
const METODOS: { codigo: Metodo; nombre: string; ayuda: string }[] = [
  { codigo: 'GLOBAL', nombre: 'Integración global', ayuda: 'Suma el 100 % de sus cuentas; si la participación es menor a 100 %, la parte de los otros socios va a interés no controlante.' },
  { codigo: 'PROPORCIONAL', nombre: 'Proporcional', ayuda: 'Suma solo el % de participación de cada cuenta (negocios conjuntos).' },
  { codigo: 'PATRIMONIAL', nombre: 'Método de participación', ayuda: 'No suma sus cuentas: la matriz lleva la inversión y reconoce su parte del resultado.' },
];
/** Nombres de los grupos PUC de dos dígitos para el estado de situación financiera y el de resultados. */
const GRUPOS_PUC: Record<string, string> = {
  '11': 'Efectivo y equivalentes', '12': 'Inversiones', '13': 'Deudores', '14': 'Inventarios', '15': 'Propiedades, planta y equipo', '16': 'Intangibles',
  '17': 'Diferidos', '18': 'Otros activos', '19': 'Valorizaciones', '21': 'Obligaciones financieras', '22': 'Proveedores', '23': 'Cuentas por pagar',
  '24': 'Impuestos, gravámenes y tasas', '25': 'Obligaciones laborales', '26': 'Pasivos estimados y provisiones', '27': 'Diferidos', '28': 'Otros pasivos',
  '29': 'Bonos y papeles comerciales', '31': 'Capital social', '32': 'Superávit de capital', '33': 'Reservas', '34': 'Revalorización del patrimonio',
  '36': 'Resultados del ejercicio', '37': 'Resultados de ejercicios anteriores', '38': 'Superávit por valorizaciones', '41': 'Operacionales', '42': 'No operacionales',
  '51': 'De administración', '52': 'De ventas', '53': 'No operacionales', '54': 'Impuesto de renta', '61': 'Costo de ventas', '71': 'Materia prima', '72': 'Mano de obra',
  '73': 'Costos indirectos', '74': 'Contratos de servicios', 'DI': 'Diferencias intercompañía por conciliar',
};

/**
 * Consolidación del grupo [CNS-*]: perímetro (empresas, % y método), hoja de consolidación por cuenta con una
 * columna por empresa, eliminaciones intercompañía y consolidado; conciliación intercompañía por par de empresas;
 * estados consolidados con interés no controlante y corridas guardadas. Es un libro aparte: no toca a ninguna empresa.
 */
@Component({
  selector: 'app-fin-consolidacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatIconModule, MatTooltipModule, PanelGrupo],
  templateUrl: './consolidacion.html',
  styleUrls: ['../../styles/fin-comun.css', './consolidacion.css'],
})
export class Consolidacion {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly compacto = compacto;
  readonly fechaHora = fechaHora;
  readonly meses = MESES.slice(0, 12);
  readonly metodos = METODOS;
  readonly Math = Math;

  // ── Grupos ───────────────────────────────────────────────────────────────
  readonly grupos = signal<Grupo[]>([]);
  readonly cargandoGrupos = signal(true);
  readonly sinAcceso = signal<string | null>(null);
  readonly errorGrupos = signal<string | null>(null);
  readonly grupoId = signal<string | null>(null);
  readonly grupo = computed(() => this.grupos().find(g => g.id === this.grupoId()) ?? null);

  // ── Período y consolidado ────────────────────────────────────────────────
  readonly anio = signal(new Date().getFullYear());
  readonly periodo = signal(new Date().getMonth() + 1);
  readonly anios = computed(() => { const a = new Date().getFullYear(); return [a + 1, a, a - 1, a - 2, a - 3]; });
  readonly datos = signal<Consolidado | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  /** Foto guardada que se está viendo (null = cálculo en vivo). */
  readonly foto = signal<CorridaRes | null>(null);

  readonly pestana = signal<Pestana>('hoja');
  readonly buscar = signal('');
  readonly soloEliminaciones = signal(false);
  readonly signoNatural = signal(true);
  readonly celda = signal<Celda | null>(null);
  readonly formGrupo = signal<FormGrupo | null>(null);
  readonly guardando = signal(false);
  private peticion?: Subscription;
  private grupoPedido: string | null = null;

  /** Miembros que aparecen como columna (en el orden del grupo: la matriz primero). */
  readonly columnas = computed<Miembro[]>(() => this.datos()?.miembros ?? this.grupo()?.miembros ?? []);

  readonly kpis = computed(() => {
    const d = this.datos();
    if (!d) return null;
    const s = d.situacion_financiera;
    return { ...s, eliminado: d.eliminado, diferencias: d.diferencias };
  });

  readonly hallazgosDif = computed(() => {
    const d = this.datos();
    if (!d) return { balance: null as Hallazgo | null, resultados: null as Hallazgo | null, otros: [] as Hallazgo[] };
    const hs = d.hallazgos;
    return {
      balance: hs.find(h => h.codigo === 'DIFERENCIA_INTERCOMPANIA_BALANCE') ?? null,
      resultados: hs.find(h => h.codigo === 'DIFERENCIA_INTERCOMPANIA_RESULTADOS') ?? null,
      otros: hs.filter(h => h.codigo !== 'DIFERENCIA_INTERCOMPANIA_BALANCE' && h.codigo !== 'DIFERENCIA_INTERCOMPANIA_RESULTADOS'),
    };
  });

  /** Hoja agrupada por clase con subtotales; filtro por texto y «solo con eliminaciones». */
  readonly bloques = computed<Bloque[]>(() => {
    const d = this.datos();
    if (!d) return [];
    const q = norm(this.buscar()), solo = this.soloEliminaciones();
    const m = new Map<string, FilaCuenta[]>();
    for (const f of d.cuentas) {
      if (solo && !f.eliminacion) continue;
      if (q && !norm(`${f.cuenta} ${f.nombre}`).includes(q)) continue;
      const clase = claseDe(f.cuenta);
      (m.get(clase) ?? m.set(clase, []).get(clase)!).push(f);
    }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([clase, filas]) => {
      const cols = this.columnas().map(c => c.company_id);
      const total: FilaCuenta = {
        cuenta: clase, nombre: `Total ${CLASES[clase] ?? clase}`, por_empresa: Object.fromEntries(cols.map(c => [c, sumar(filas.map(f => f.por_empresa[c] ?? 0))])),
        suma: sumar(filas.map(f => f.suma)), eliminacion: sumar(filas.map(f => f.eliminacion)), consolidado: sumar(filas.map(f => f.consolidado)),
      };
      return { clase, nombre: CLASES[clase] ?? `Clase ${clase}`, filas, total };
    });
  });
  readonly totalFilas = computed(() => this.bloques().reduce((n, b) => n + b.filas.length, 0));

  /** Intercompañía por par de empresas: lo que registró cada una con la otra y la diferencia. */
  readonly pares = computed<ParIc[]>(() => {
    const d = this.datos();
    if (!d) return [];
    const nombres = new Map(d.cuentas.map(c => [c.cuenta, c.nombre]));
    const m = new Map<string, ParIc>();
    for (const r of d.intercompania) {
      const [a, b] = [r.empresa, r.contraparte].sort((x, y) => this.orden(x) - this.orden(y));
      const k = `${a}|${b}`;
      const p = m.get(k) ?? { clave: k, a, b, filas: [], aBalance: 0, aResultados: 0, bBalance: 0, bResultados: 0, difBalance: 0, difResultados: 0 };
      p.filas.push({ ...r, nombre: nombres.get(r.cuenta) ?? '' });
      const resultado = /^[4-7]/.test(r.cuenta);
      if (r.empresa === a) { if (resultado) p.aResultados = sumar([p.aResultados, r.saldo]); else p.aBalance = sumar([p.aBalance, r.saldo]); }
      else if (resultado) p.bResultados = sumar([p.bResultados, r.saldo]); else p.bBalance = sumar([p.bBalance, r.saldo]);
      m.set(k, p);
    }
    for (const p of m.values()) {
      p.difBalance = sumar([p.aBalance, p.bBalance]);
      p.difResultados = sumar([p.aResultados, p.bResultados]);
      p.filas.sort((x, y) => this.orden(x.empresa) - this.orden(y.empresa) || x.cuenta.localeCompare(y.cuenta));
    }
    return [...m.values()];
  });

  /** Estado de situación financiera y de resultados por grupo PUC (dos dígitos), con signo de presentación. */
  readonly estado = computed(() => {
    const d = this.datos();
    if (!d) return null;
    const porGrupo = new Map<string, number>();
    for (const f of d.cuentas) {
      const g = f.cuenta.startsWith('DIF') ? 'DI' : f.cuenta.slice(0, 2);
      porGrupo.set(g, sumar([porGrupo.get(g) ?? 0, f.consolidado]));
    }
    const lineas = (clase: string, invertir: boolean) => [...porGrupo.entries()]
      .filter(([g]) => (g === 'DI' ? '2' : g[0]) === clase && Math.abs(porGrupo.get(g) ?? 0) >= 0.005)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([g, v]) => ({ grupo: g, nombre: GRUPOS_PUC[g] ?? `Grupo ${g}`, valor: invertir ? -v : v }));
    const s = d.situacion_financiera, r = d.resultados;
    return {
      activo: lineas('1', false), pasivo: lineas('2', true), patrimonio: lineas('3', true),
      ingresos: lineas('4', true), gastos: lineas('5', false), costos: [...lineas('6', false), ...lineas('7', false)],
      totalPasivoPatrimonio: sumar([s.pasivo, s.patrimonio_controladora, s.interes_no_controlante]),
      patrimonioCuentas: sumar([s.patrimonio_controladora, s.interes_no_controlante, -s.resultado_del_periodo]),
      controladora: sumar([r.resultado, -r.atribuible_no_controlante]),
    };
  });

  readonly corridas = computed(() => this.grupo()?.corridas ?? []);

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const g = q.get('grupo');
      if (g && g !== this.grupoId()) { if (this.grupos().some(x => x.id === g)) this.grupoId.set(g); else this.grupoPedido = g; }
    });

    // Período del contexto por defecto.
    effect(() => {
      const a = this.ctx.anio(), p = this.ctx.periodo();
      untracked(() => { this.anio.set(a); this.periodo.set(Math.min(Math.max(p, 1), 12)); });
    });

    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => { if (empresa) this.cargarGrupos(); });
    });

    // Grupo o período → consolidado en vivo.
    effect(() => {
      const g = this.grupoId(), a = this.anio(), p = this.periodo();
      untracked(() => { if (g) { this.foto.set(null); this.calcular(g, a, p); } else this.datos.set(null); });
    });

    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());
  }

  // ── Carga ────────────────────────────────────────────────────────────────
  cargarGrupos(seleccionar?: string): void {
    this.cargandoGrupos.set(true);
    this.errorGrupos.set(null);
    this.api.consolidacionGrupos().subscribe({
      next: gs => {
        const lista = (gs as unknown as Grupo[]).map(normalizarGrupo);
        this.grupos.set(lista);
        this.cargandoGrupos.set(false);
        this.sinAcceso.set(null);
        const pedido = seleccionar ?? this.grupoPedido ?? this.grupoId();
        this.grupoPedido = null;
        const elegido = lista.find(g => g.id === pedido) ?? lista[0] ?? null;
        if (elegido?.id !== this.grupoId()) this.grupoId.set(elegido?.id ?? null);
      },
      error: e => {
        this.cargandoGrupos.set(false);
        if ((e as { status?: number })?.status === 403) this.sinAcceso.set(mensajeError(e));
        else this.errorGrupos.set(mensajeError(e));
      },
    });
  }

  elegirGrupo(id: string): void {
    this.grupoId.set(id || null);
    this.router.navigate([], { relativeTo: this.route, queryParams: { grupo: id || null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  calcular(g = this.grupoId(), a = this.anio(), p = this.periodo()): void {
    if (!g) return;
    this.cargando.set(true);
    this.error.set(null);
    this.peticion?.unsubscribe();
    this.peticion = this.api.consolidado(g, a, p).subscribe({
      next: r => { this.datos.set(normalizarConsolidado(r)); this.cargando.set(false); },
      error: e => {
        this.cargando.set(false);
        this.datos.set(null);
        if ((e as { status?: number })?.status === 403) this.sinAcceso.set(mensajeError(e)); else this.error.set(mensajeError(e));
      },
    });
  }

  cambiarPeriodo(a: number, p: number): void {
    if (a) this.anio.set(a);
    if (p >= 1 && p <= 12) this.periodo.set(p);
  }

  // ── Corridas ─────────────────────────────────────────────────────────────
  async guardarCorrida(): Promise<void> {
    const g = this.grupo(), d = this.datos();
    if (!g || this.guardando()) return;
    const r = await Swal.fire({
      icon: 'question', title: `Guardar la corrida de ${this.meses[this.periodo() - 1].toLowerCase()} ${this.anio()}`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.55">Se guarda una foto del consolidado de <b>${escapar(g.nombre)}</b> tal como está hoy
        ${d ? `(activo ${pesos(d.situacion_financiera.activo)}, eliminado ${pesos(d.eliminado)})` : ''}, con su huella, para comparar y auditar.
        <div style="margin-top:6px;opacity:.8;font-size:12.5px">No cambia los libros de ninguna empresa.</div></div>`,
      showCancelButton: true, confirmButtonText: 'Guardar foto', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.guardando.set(true);
    this.api.consolidacionGuardarCorrida(g.id, this.anio(), this.periodo()).subscribe({
      next: () => {
        this.guardando.set(false);
        this.cargarGrupos(g.id);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2600, showConfirmButton: false, title: 'Corrida guardada' });
      },
      error: e => { this.guardando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo guardar', text: mensajeError(e) }); },
    });
  }

  abrirCorrida(c: CorridaRes): void {
    this.cargando.set(true);
    this.peticion?.unsubscribe();
    this.peticion = this.api.consolidacionCorrida(c.id).subscribe({
      next: r => {
        const res = r['resultado'] as Record<string, any> | null;
        this.cargando.set(false);
        if (!res) { void Swal.fire({ icon: 'warning', title: 'La corrida no tiene el resultado guardado' }); return; }
        this.datos.set(normalizarConsolidado(res));
        this.foto.set(c);
        this.pestana.set('hoja');
      },
      error: e => { this.cargando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo abrir la corrida', text: mensajeError(e) }); },
    });
  }

  volverAlVivo(): void {
    this.foto.set(null);
    this.calcular();
  }

  // ── Grupo (perímetro) ────────────────────────────────────────────────────
  abrirGrupo(nuevo: boolean): void {
    const g = nuevo ? null : this.grupo();
    this.formGrupo.set({
      nuevo, nombre: g?.nombre ?? '', descripcion: g?.descripcion ?? '',
      filas: this.ctx.empresas().map(e => {
        const m = g?.miembros.find(x => x.company_id === e.id);
        return {
          company_id: e.id, nombre: e.nombre_corto || e.razon_social, nit: `${e.nit}-${e.dv}`, incluida: g ? !!m : true,
          participacion: m ? String(m.participacion).replace('.', ',') : '100', metodo: m?.metodo ?? 'GLOBAL',
          es_matriz: m ? m.es_matriz : false,
        };
      }),
    });
    // Nuevo: la primera empresa real queda como matriz sugerida.
    if (!g) this.formGrupo.update(f => {
      if (!f) return f;
      const real = this.ctx.empresas().find(e => !e.sandbox && /alianza/i.test(e.razon_social + e.nombre_corto)) ?? this.ctx.empresas().find(e => !e.sandbox);
      return { ...f, filas: f.filas.map(x => ({ ...x, es_matriz: x.company_id === real?.id })) };
    });
  }

  cambiarFila(i: number, c: Partial<FormGrupo['filas'][number]>): void {
    this.formGrupo.update(f => {
      if (!f) return f;
      let filas = f.filas.map((x, j) => (j === i ? { ...x, ...c } : x));
      if (c.es_matriz) filas = filas.map((x, j) => ({ ...x, es_matriz: j === i, incluida: j === i ? true : x.incluida }));
      return { ...f, filas };
    });
  }

  cambiarForm(c: Partial<Pick<FormGrupo, 'nombre' | 'descripcion'>>): void { this.formGrupo.update(f => (f ? { ...f, ...c } : f)); }

  readonly erroresGrupo = computed(() => {
    const f = this.formGrupo();
    if (!f) return [];
    const e: string[] = [];
    if (!f.nombre.trim()) e.push('Ponga un nombre al grupo');
    const inc = f.filas.filter(x => x.incluida);
    if (inc.length < 2) e.push('Incluya al menos dos empresas');
    const matrices = inc.filter(x => x.es_matriz).length;
    if (matrices !== 1) e.push('Marque exactamente una empresa incluida como matriz');
    for (const x of inc) {
      const p = leerPct(x.participacion);
      if (p === null || p <= 0 || p > 100) e.push(`${x.nombre}: la participación va entre 0 y 100 %`);
    }
    return e;
  });

  guardarGrupo(): void {
    const f = this.formGrupo();
    if (!f || this.erroresGrupo().length || this.guardando()) return;
    this.guardando.set(true);
    this.api.consolidacionGuardarGrupo({
      nombre: f.nombre.trim(), descripcion: f.descripcion.trim() || null,
      miembros: f.filas.filter(x => x.incluida).map(x => ({ company_id: x.company_id, participacion: leerPct(x.participacion) ?? 100, metodo: x.metodo, es_matriz: x.es_matriz })),
    }).subscribe({
      next: g => {
        this.guardando.set(false);
        this.formGrupo.set(null);
        const id = String(g['id']);
        this.cargarGrupos(id);
        this.elegirGrupo(id);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2600, showConfirmButton: false, title: `Grupo «${f.nombre.trim()}» guardado` });
      },
      error: e => { this.guardando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo guardar el grupo', text: mensajeError(e) }); },
    });
  }

  // ── Hoja: celdas y exportación ───────────────────────────────────────────
  /** Signo de presentación: las cuentas de naturaleza crédito (2, 3, 4 y DIF-IC) en positivo si «naturaleza». */
  v(cuenta: string, valor: number | undefined | null): number {
    const n = valor ?? 0;
    return this.signoNatural() && /^(2|3|4|DIF)/.test(cuenta) ? -n : n;
  }

  abrirCelda(m: Miembro, f: FilaCuenta): void {
    if (f.cuenta.startsWith('DIF') || /^\d$/.test(f.cuenta)) return;
    const valor = f.por_empresa[m.company_id] ?? 0;
    if (m.company_id === this.ctx.empresaId()) {
      // Es la empresa en la que se está trabajando: sus movimientos en el panel.
      this.panel.abrir({ tipo: 'movimientos', cuenta: f.cuenta, anio: this.anio(), desde: 1, hasta: this.periodo(), titulo: `${f.cuenta} · ${m.nombre_corto}` });
      return;
    }
    this.celda.set({ empresa: m, fila: f, valor });
  }

  rangoAuxiliar(): Record<string, string> {
    const a = this.anio(), p = this.periodo();
    const fin = new Date(a, p, 0).getDate();
    return { desde: `${a}-01-01`, hasta: `${a}-${String(p).padStart(2, '0')}-${fin}` };
  }

  async exportar(): Promise<void> {
    const d = this.datos();
    if (!d) return;
    const cols = this.columnas();
    const filas: FilaExcel[] = [];
    for (const b of this.bloques()) {
      filas.push({ celdas: [b.nombre, '', ...cols.map(() => null), null, null, null], estilo: 'grupo' });
      for (const f of b.filas) filas.push({ celdas: [f.cuenta, f.nombre, ...cols.map(c => this.v(f.cuenta, f.por_empresa[c.company_id])), this.v(f.cuenta, f.suma), this.v(f.cuenta, f.eliminacion), this.v(f.cuenta, f.consolidado)], sangria: 1 });
      const t = b.total;
      filas.push({ celdas: [t.nombre, '', ...cols.map(c => this.v(b.clase, t.por_empresa[c.company_id])), this.v(b.clase, t.suma), this.v(b.clase, t.eliminacion), this.v(b.clase, t.consolidado)], estilo: 'total' });
    }
    await exportarExcel({
      archivo: `Consolidación ${d.grupo.nombre} ${d.anio}-${String(d.periodo).padStart(2, '0')}`,
      hoja: 'Hoja de consolidación',
      titulo: `Hoja de consolidación · ${d.grupo.nombre}`,
      subtitulos: [`Corte: ${this.meses[d.periodo - 1]} ${d.anio}${this.foto() ? ' · foto guardada' : ''}`, this.signoNatural() ? 'Saldos por naturaleza (pasivo, patrimonio e ingresos en positivo)' : 'Saldos débito (+) / crédito (−)'],
      columnas: [{ titulo: 'Cuenta', ancho: 12 }, { titulo: 'Nombre', ancho: 40 }, ...cols.map(c => ({ titulo: c.nombre_corto, cifra: true, ancho: 18 })),
        { titulo: 'Suma', cifra: true, ancho: 18 }, { titulo: 'Eliminaciones', cifra: true, ancho: 18 }, { titulo: 'Consolidado', cifra: true, ancho: 18 }],
      filas,
      columnaSangria: 0,
    });
  }

  // ── Presentación ─────────────────────────────────────────────────────────
  nombreEmpresa(id: string): string {
    const m = this.columnas().find(c => c.company_id === id);
    return m?.nombre_corto ?? this.ctx.empresas().find(e => e.id === id)?.nombre_corto ?? id.slice(0, 8);
  }
  orden(id: string): number { const i = this.columnas().findIndex(c => c.company_id === id); return i < 0 ? 99 : i; }
  nombreMetodo(m: string): string { return METODOS.find(x => x.codigo === m)?.nombre ?? m; }
  ayudaMetodo(m: string): string { return METODOS.find(x => x.codigo === m)?.ayuda ?? ''; }
  esDif(f: FilaCuenta): boolean { return f.cuenta.startsWith('DIF'); }
  mesTexto(a: number, p: number): string { return `${this.meses[p - 1]} ${a}`; }
  pct(v: number): string { return `${String(Math.round(v * 100) / 100).replace('.', ',')} %`; }
  /** Etiqueta de presentación del signo: «D»/«C» cuando se muestran los saldos contables. */
  lado(v: number): string { return v > 0 ? 'D' : v < 0 ? 'C' : ''; }
}

// ── Utilidades ───────────────────────────────────────────────────────────────

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function norm(t: string): string {
  return (t ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
}

function leerPct(t: string): number | null {
  const s = (t ?? '').trim().replace('%', '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

function claseDe(cuenta: string): string {
  return cuenta.startsWith('DIF') ? '2' : cuenta.charAt(0);
}

function esVerdad(v: unknown): boolean {
  return v === true || v === 1 || v === '1' || v === 'true';
}

function normalizarMiembro(m: Miembro): Miembro {
  return { ...m, participacion: num(m.participacion), es_matriz: esVerdad(m.es_matriz), metodo: (m.metodo ?? 'GLOBAL') as Metodo };
}

function normalizarGrupo(g: Grupo): Grupo {
  return {
    ...g, miembros: (g.miembros ?? []).map(normalizarMiembro),
    corridas: (g.corridas ?? []).map(c => ({ ...c, anio: num(c.anio), periodo: num(c.periodo), total_activo: num(c.total_activo), eliminado: num(c.eliminado), diferencias: num(c.diferencias) })),
  };
}

function normalizarConsolidado(r: Record<string, any>): Consolidado {
  const s = r['situacion_financiera'] ?? {}, e = r['resultados'] ?? {}, dd = r['diferencias_detalle'] ?? {};
  return {
    grupo: r['grupo'] ?? { id: '', nombre: '' }, anio: num(r['anio']), periodo: num(r['periodo']),
    miembros: ((r['miembros'] ?? []) as Miembro[]).map(normalizarMiembro),
    cuentas: ((r['cuentas'] ?? []) as FilaCuenta[]).map(f => ({
      cuenta: String(f.cuenta), nombre: f.nombre ?? String(f.cuenta), suma: num(f.suma), eliminacion: num(f.eliminacion), consolidado: num(f.consolidado),
      por_empresa: Object.fromEntries(Object.entries(f.por_empresa ?? {}).map(([k, v]) => [k, num(v)])),
    })),
    por_clase: Object.fromEntries(Object.entries(r['por_clase'] ?? {}).map(([k, v]) => [k, num(v)])),
    situacion_financiera: { activo: num(s.activo), pasivo: num(s.pasivo), patrimonio_controladora: num(s.patrimonio_controladora),
      interes_no_controlante: num(s.interes_no_controlante), resultado_del_periodo: num(s.resultado_del_periodo), cuadra: esVerdad(s.cuadra) },
    resultados: { ingresos: num(e.ingresos), costos: num(e.costos), gastos: num(e.gastos), resultado: num(e.resultado), atribuible_no_controlante: num(e.atribuible_no_controlante) },
    intercompania: ((r['intercompania'] ?? []) as Intercompania[]).map(x => ({ ...x, saldo: num(x.saldo) })),
    no_controlante: ((r['no_controlante'] ?? []) as NoControlante[]).map(x => ({ ...x, participacion: num(x.participacion), patrimonio_y_resultado: num(x.patrimonio_y_resultado), no_controlante: num(x.no_controlante) })),
    eliminado: num(r['eliminado']), diferencias: num(r['diferencias']),
    diferencias_detalle: { balance: num(dd.balance), resultados: num(dd.resultados) },
    hallazgos: ((r['hallazgos'] ?? []) as Hallazgo[]).map(h => ({ codigo: String(h.codigo), mensaje: String(h.mensaje ?? '') })),
  };
}
