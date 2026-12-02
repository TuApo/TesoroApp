import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { cifra, compacto, fechaCorta, hoyIso, pesos } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';

// ── Contrato del backend (analítica forense determinística) [IA-10] ──────────

type Vista = 'benford' | 'duplicados' | 'anomalias';
type Severidad = 'ALTA' | 'MEDIA' | 'BAJA';
interface Digito { digito: number; cantidad: number; observado: number; esperado: number; desviacion: number }
interface Benford {
  lineas: number; mad: number; chi_cuadrado: number; conformidad: string; umbrales: Record<string, number>; explicacion: string; digito_a_revisar: number | null; digitos: Digito[];
  muestra: { entry_id: string; numero: string; fecha: string; origen: string; cuenta: string; descripcion: string; valor: number }[];
}
interface Hallazgo { codigo: string; severidad: Severidad; mensaje: string; valor: number | null; comprobantes: string[] }
interface Lista { hallazgos: Hallazgo[]; por_severidad: Record<string, number>; por_codigo: Record<string, number>; umbrales: Record<string, unknown> }
interface Resumen { benford: { mad: number | null; conformidad: string; lineas: number }; duplicados: Record<string, number>; anomalias: Record<string, number>; total_hallazgos: number }

const CONFORMIDAD: Record<string, { t: string; clase: string }> = {
  CERCANA: { t: 'Conformidad cercana', clase: 'fin-chip fin-chip--ok' }, ACEPTABLE: { t: 'Conformidad aceptable', clase: 'fin-chip fin-chip--ok' },
  MARGINAL: { t: 'Conformidad marginal', clase: 'fin-chip fin-chip--warn' }, NO_CONFORME: { t: 'No conforme', clase: 'fin-chip fin-chip--danger' },
  INSUFICIENTE: { t: 'Datos insuficientes', clase: 'fin-chip' },
};
const CODIGOS: Record<string, string> = {
  AUTOAPROBADO: 'Registrado y contabilizado por la misma persona', MANUAL_FUERA_DE_HORARIO: 'Manual fuera de horario', MANUAL_DIA_NO_HABIL: 'Manual en día no hábil',
  PAGO_CUENTA_RECIENTE: 'Pago a una cuenta bancaria recién creada', MONTO_REDONDO: 'Monto redondo alto', MONTO_ALTO: 'Monto alto', TERCERO_NUEVO: 'Tercero nuevo con pagos',
  REVERSIONES: 'Muchas reversiones del mismo usuario', FACTURA_DUPLICADA: 'Factura de compra duplicada', PAGO_DUPLICADO: 'Pago duplicado', COMPROBANTE_DUPLICADO: 'Comprobante duplicado',
};
const ORIGENES = ['MANUAL', 'NOMINA', 'FACTURA', 'COMPRA', 'TESORERIA', 'ACTIVOS', 'INVENTARIO', 'MIGRACION'];
const UMBRALES: Record<string, string> = {
  monto_alto: 'Monto alto', monto_redondo: 'Monto redondo desde', horario: 'Horario laboral', ventana_dias: 'Ventana de duplicados (días)', dias_cuenta_nueva: 'Cuenta bancaria nueva (días)',
  dias_tercero_nuevo: 'Tercero nuevo (días)', reversiones_por_usuario: 'Reversiones por usuario', benford_minimo: 'Mínimo de valores para Benford', benford_mad: 'MAD de Benford',
};

/**
 * Analítica forense determinística [IA-10]: Benford del primer dígito (MAD, chi cuadrado y la muestra del dígito
 * más sobrerrepresentado), duplicados y anomalías con su severidad y los comprobantes implicados. Son señales para
 * revisar, no pruebas de fraude; los umbrales son el parámetro `analitica.forense`.
 */
@Component({
  selector: 'app-fin-analitica-forense',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatIconModule, MatTooltipModule],
  templateUrl: './analitica-forense.html',
  styleUrls: ['../../styles/fin-comun.css', './analitica-forense.css'],
})
export class AnaliticaForense {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly compacto = compacto;
  readonly fecha = fechaCorta;
  readonly origenes = ORIGENES;
  readonly Math = Math;
  readonly rutaComprobante = '/dashboard/contabilidad/comprobantes';
  readonly rutaParametros = '/dashboard/contabilidad/parametros';

  readonly vista = signal<Vista>('benford');
  readonly desde = signal(`${new Date().getFullYear()}-01-01`);
  readonly hasta = signal(hoyIso());
  readonly resumen = signal<Resumen | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);

  // Benford
  readonly bCuenta = signal('');
  readonly bOrigen = signal('');
  readonly benford = signal<Benford | null>(null);
  readonly cargandoB = signal(false);
  readonly errorB = signal<string | null>(null);
  readonly punto = signal<Digito | null>(null);

  // Duplicados y anomalías
  readonly duplicados = signal<Lista | null>(null);
  readonly anomalias = signal<Lista | null>(null);
  readonly fSeveridad = signal('');
  readonly fCodigo = signal('');
  readonly agrupar = signal(true);

  readonly lista = computed(() => (this.vista() === 'duplicados' ? this.duplicados() : this.vista() === 'anomalias' ? this.anomalias() : null));
  readonly visibles = computed(() => {
    const s = this.fSeveridad(), c = this.fCodigo();
    const orden: Record<string, number> = { ALTA: 0, MEDIA: 1, BAJA: 2 };
    return (this.lista()?.hallazgos ?? []).filter(h => (!s || h.severidad === s) && (!c || h.codigo === c))
      .sort((a, b) => (orden[a.severidad] ?? 3) - (orden[b.severidad] ?? 3) || (b.valor ?? 0) - (a.valor ?? 0));
  });
  readonly grupos = computed(() => {
    const m = new Map<string, Hallazgo[]>();
    for (const h of this.visibles()) { const g = m.get(h.codigo) ?? []; g.push(h); m.set(h.codigo, g); }
    return [...m.entries()].map(([codigo, hs]) => ({ codigo, hs, peor: hs[0].severidad })).sort((a, b) => b.hs.length - a.hs.length);
  });
  readonly codigos = computed(() => Object.entries(this.lista()?.por_codigo ?? {}).sort((a, b) => b[1] - a[1]));
  readonly umbrales = computed(() => Object.entries(this.lista()?.umbrales ?? this.duplicados()?.umbrales ?? {}).map(([k, v]) => ({ clave: k, nombre: UMBRALES[k] ?? k, valor: this.textoUmbral(k, v) })));

  /** Geometría del gráfico de Benford (SVG 640×260, eje y en %). */
  readonly grafico = computed(() => {
    const b = this.benford();
    if (!b?.digitos.length) return null;
    const W = 640, H = 260, izq = 44, der = 12, arr = 16, aba = 34;
    const max = Math.max(0.35, ...b.digitos.map(d => Math.max(d.observado, d.esperado))) * 1.08;
    const paso = (W - izq - der) / b.digitos.length, ancho = Math.min(40, paso * 0.56);
    const y = (v: number) => arr + (H - arr - aba) * (1 - v / max);
    const barras = b.digitos.map((d, i) => {
      const cx = izq + paso * i + paso / 2;
      return { d, x: cx - ancho / 2, cx, w: ancho, y: y(d.observado), h: Math.max(1, y(0) - y(d.observado)), ye: y(d.esperado), revisar: d.digito === b.digito_a_revisar };
    });
    const ticks = [0, 0.1, 0.2, 0.3].filter(t => t <= max).map(t => ({ t, y: y(t) }));
    return { W, H, izq, base: y(0), barras, ticks, linea: barras.map(p => `${p.cx},${p.ye}`).join(' '), der: W - der };
  });

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const v = q.get('vista') as Vista | null;
      if (v && ['benford', 'duplicados', 'anomalias'].includes(v) && v !== this.vista()) this.vista.set(v);
      const d = q.get('desde'), h = q.get('hasta');
      if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) this.desde.set(d);
      if (h && /^\d{4}-\d{2}-\d{2}$/.test(h)) this.hasta.set(h);
    });
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => { if (empresa) this.cargar(); });
    });
  }

  cargar(): void {
    if (!this.desde() || !this.hasta()) return;
    this.cargando.set(true);
    this.error.set(null);
    forkJoin({
      r: this.api.analiticaResumen(this.desde(), this.hasta()),
      d: this.api.analiticaDuplicados(this.desde(), this.hasta()).pipe(catchError(() => of(null))),
      a: this.api.analiticaAnomalias(this.desde(), this.hasta()).pipe(catchError(() => of(null))),
    }).subscribe({
      next: ({ r, d, a }) => {
        const b = (r['benford'] ?? {}) as Record<string, any>;
        this.resumen.set({ benford: { mad: b['mad'] === null || b['mad'] === undefined ? null : num(b['mad']), conformidad: String(b['conformidad'] ?? ''), lineas: num(b['lineas']) },
          duplicados: (r['duplicados'] ?? {}) as Record<string, number>, anomalias: (r['anomalias'] ?? {}) as Record<string, number>, total_hallazgos: num(r['total_hallazgos']) });
        this.duplicados.set(d ? normLista(d) : null);
        this.anomalias.set(a ? normLista(a) : null);
        this.cargando.set(false);
      },
      error: e => { this.cargando.set(false); this.error.set(mensajeError(e, 'No se pudo calcular la analítica')); },
    });
    this.cargarBenford();
  }

  cargarBenford(): void {
    this.cargandoB.set(true);
    this.errorB.set(null);
    this.api.analiticaBenford({ desde: this.desde(), hasta: this.hasta(), cuenta: this.bCuenta().trim() || undefined, origen: this.bOrigen() || undefined }).subscribe({
      next: r => {
        this.benford.set({
          lineas: num(r['lineas']), mad: num(r['mad']), chi_cuadrado: num(r['chi_cuadrado']), conformidad: String(r['conformidad'] ?? ''), umbrales: (r['umbrales'] ?? {}) as Record<string, number>,
          explicacion: String(r['explicacion'] ?? ''), digito_a_revisar: r['digito_a_revisar'] === null || r['digito_a_revisar'] === undefined ? null : num(r['digito_a_revisar']),
          digitos: ((r['digitos'] ?? []) as Record<string, any>[]).map(d => ({ digito: num(d['digito']), cantidad: num(d['cantidad']), observado: num(d['observado']), esperado: num(d['esperado']), desviacion: num(d['desviacion']) })),
          muestra: ((r['muestra'] ?? []) as Record<string, any>[]).map(m => ({ entry_id: String(m['entry_id']), numero: String(m['numero'] ?? ''), fecha: String(m['fecha'] ?? ''), origen: String(m['origen'] ?? ''),
            cuenta: String(m['cuenta'] ?? ''), descripcion: String(m['descripcion'] ?? ''), valor: num(m['valor']) })),
        });
        this.cargandoB.set(false);
      },
      error: e => { this.cargandoB.set(false); this.benford.set(null); this.errorB.set(mensajeError(e)); },
    });
  }

  cambiarRango(d: string, h: string): void {
    this.desde.set(d);
    this.hasta.set(h);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { desde: d, hasta: h }, queryParamsHandling: 'merge', replaceUrl: true });
    this.cargar();
  }
  rangoRapido(r: 'anio' | 'anterior' | 'doce'): void {
    const a = new Date().getFullYear();
    if (r === 'anio') this.cambiarRango(`${a}-01-01`, hoyIso());
    else if (r === 'anterior') this.cambiarRango(`${a - 1}-01-01`, `${a - 1}-12-31`);
    else { const h = new Date(); const d = new Date(h.getFullYear() - 1, h.getMonth(), h.getDate() + 1); this.cambiarRango(iso(d), hoyIso()); }
  }
  elegirVista(v: Vista): void {
    this.vista.set(v);
    this.fSeveridad.set('');
    this.fCodigo.set('');
    void this.router.navigate([], { relativeTo: this.route, queryParams: { vista: v === 'benford' ? null : v }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  exportar(): void {
    const hs = this.visibles();
    if (!hs.length) return;
    const esc = (v: unknown) => { const s = String(v ?? ''); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const filas = hs.map(h => [h.severidad, h.codigo, h.mensaje, h.valor === null ? '' : String(h.valor).replace('.', ','), h.comprobantes.join(' ')].map(esc).join(';'));
    const url = URL.createObjectURL(new Blob(['﻿' + ['severidad;codigo;mensaje;valor;comprobantes', ...filas].join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `analitica-${this.vista()}-${this.desde()}-a-${this.hasta()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ── Presentación ─────────────────────────────────────────────────────────
  conformidad(c: string): { t: string; clase: string } { return CONFORMIDAD[c] ?? { t: c || '—', clase: 'fin-chip' }; }
  textoCodigo(c: string): string { return CODIGOS[c] ?? c.replace(/_/g, ' ').toLowerCase().replace(/^\w/, x => x.toUpperCase()); }
  claseSeveridad(s: string): string { return s === 'ALTA' ? 'fin-chip fin-chip--danger' : s === 'MEDIA' ? 'fin-chip fin-chip--warn' : 'fin-chip'; }
  sev(r: Record<string, number> | undefined, s: string): number { return r?.[s] ?? 0; }
  pct(v: number, dec = 1): string { return `${(Math.round(v * 100 * 10 ** dec) / 10 ** dec).toString().replace('.', ',')} %`; }
  pp(v: number): string { const x = Math.round(v * 1000) / 10; return `${x > 0 ? '+' : ''}${String(x).replace('.', ',')} pp`; }
  dec(v: number, n = 4): string { return v.toFixed(n).replace('.', ','); }
  claseDesv(d: Digito): string { const a = Math.abs(d.desviacion); return a >= 0.03 ? (d.desviacion > 0 ? 'af-desv--sobre' : 'af-desv--bajo') : ''; }
  private textoUmbral(k: string, v: unknown): string {
    if (v && typeof v === 'object') {
      const o = v as Record<string, number>;
      if (k === 'horario') return `${o['desde']}:00 a ${o['hasta']}:00`;
      return Object.entries(o).map(([a, b]) => `${a} ${String(b).replace('.', ',')}`).join(' · ');
    }
    return typeof v === 'number' && (k.startsWith('monto')) ? pesos(v) : String(v);
  }
}

function num(v: unknown): number { const n = typeof v === 'number' ? v : Number(v ?? 0); return Number.isFinite(n) ? n : 0; }
function iso(d: Date): string { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function normLista(r: Record<string, any>): Lista {
  return {
    hallazgos: ((r['hallazgos'] ?? []) as Record<string, any>[]).map(h => ({ codigo: String(h['codigo']), severidad: (h['severidad'] ?? 'BAJA') as Severidad, mensaje: String(h['mensaje'] ?? ''),
      valor: h['valor'] === null || h['valor'] === undefined ? null : num(h['valor']), comprobantes: ((h['comprobantes'] ?? []) as unknown[]).map(String) })),
    por_severidad: (r['por_severidad'] ?? {}) as Record<string, number>, por_codigo: (r['por_codigo'] ?? {}) as Record<string, number>, umbrales: (r['umbrales'] ?? {}) as Record<string, unknown>,
  };
}
