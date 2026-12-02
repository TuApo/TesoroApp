import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { catchError, of } from 'rxjs';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { cifra, compacto, fechaCorta, pesos } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';

// ── Contrato del backend (AsistenteConsultasService) [IA-11] ─────────────────

interface Filtro { campo: string; op: string; valor: unknown }
interface Medida { campo: string; agg: string }
interface Orden { campo: string; dir: 'asc' | 'desc' }
interface Consulta { dataset: string; filtros: Filtro[]; agrupar: string[]; medidas: Medida[]; orden: Orden[]; limite: number; titulo?: string }
interface Respuesta {
  pregunta: string; titulo: string; dataset: string; consulta: Consulta | null; columnas: string[]; filas: Record<string, unknown>[]; total_filas: number; truncado: boolean;
  resumen: string; no_aplica: string | null; error: string | null; editada: boolean;
}
interface CampoCat { descripcion: string; tipo: string }
interface Catalogo { datasets: Record<string, { descripcion: string; campos: Record<string, CampoCat> }>; operadores: string[]; agregaciones: string[]; ejemplos: string[] }

const OPERADORES: Record<string, string> = { '=': 'es', '!=': 'no es', '>': 'mayor que', '>=': 'desde', '<': 'menor que', '<=': 'hasta', en: 'está en', contiene: 'contiene', entre: 'entre', empieza: 'empieza por' };
const AGREGACIONES: Record<string, string> = { suma: 'Suma', conteo: 'Cantidad', promedio: 'Promedio', maximo: 'Máximo', minimo: 'Mínimo' };
const DATASETS: Record<string, string> = { movimientos: 'Movimientos contables', facturas_compra: 'Facturas de compra', facturas_venta: 'Facturas de venta' };

/**
 * «Pregúntele a sus libros» [IA-11]: la IA convierte la pregunta en una consulta de solo lectura sobre una lista
 * blanca de datos; se muestra la tabla (con enlace al comprobante), un gráfico si hay agrupación y una medida, y
 * «cómo lo entendí» editable para volver a ejecutar sin gastar IA. Historial de la sesión en memoria.
 */
@Component({
  selector: 'app-fin-asistente',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatIconModule, MatTooltipModule],
  templateUrl: './asistente.html',
  styleUrls: ['../../styles/fin-comun.css', './asistente.css'],
})
export class Asistente {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);

  readonly cifra = cifra;
  readonly compacto = compacto;
  readonly pesos = pesos;
  readonly fecha = fechaCorta;
  readonly operadores = OPERADORES;
  readonly agregaciones = AGREGACIONES;
  readonly rutaComprobante = '/dashboard/contabilidad/comprobantes';

  readonly pregunta = signal('');
  readonly catalogo = signal<Catalogo | null>(null);
  readonly respuesta = signal<Respuesta | null>(null);
  readonly historial = signal<Respuesta[]>([]);
  readonly preguntando = signal(false);
  readonly ejecutando = signal(false);
  /** Consulta en edición («cómo lo entendí»). */
  readonly edicion = signal<Consulta | null>(null);
  readonly punto = signal<{ etiqueta: string; valor: number } | null>(null);

  readonly ejemplos = computed(() => this.catalogo()?.ejemplos ?? []);
  readonly camposDataset = computed(() => {
    const c = this.catalogo(), d = this.edicion()?.dataset ?? this.respuesta()?.dataset;
    return d && c?.datasets[d] ? Object.entries(c.datasets[d].campos).map(([k, v]) => ({ clave: k, ...v })) : [];
  });
  readonly editada = computed(() => {
    const e = this.edicion(), r = this.respuesta();
    return !!e && !!r?.consulta && JSON.stringify(e) !== JSON.stringify(r.consulta);
  });

  /** Gráfico de barras: con agrupación y al menos una medida numérica (primera medida, primer campo agrupado). */
  readonly grafico = computed(() => {
    const r = this.respuesta();
    const q = r?.consulta;
    if (!r || !q || !q.agrupar?.length || !q.medidas?.length || !r.filas.length) return null;
    const cat = q.agrupar[0], med = this.columnaMedida(q.medidas[0]);
    if (!r.columnas.includes(med)) return null;
    const datos = r.filas.slice(0, 16).map(f => ({ etiqueta: this.textoCelda(cat, f[cat]) || '(vacío)', valor: Number(f[med] ?? 0) || 0 }));
    const max = Math.max(...datos.map(d => Math.abs(d.valor)), 1);
    const esDinero = this.esDinero(med);
    return { medida: this.titulo(med), esDinero, max, datos: datos.map(d => ({ ...d, ancho: Math.max(0.5, (Math.abs(d.valor) / max) * 100) })), recortado: r.filas.length > 16 };
  });

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => { if (empresa) this.api.iaCatalogoConsultas().pipe(catchError(() => of(null))).subscribe(c => this.catalogo.set(c as Catalogo | null)); });
    });
  }

  preguntar(texto?: string): void {
    const p = (texto ?? this.pregunta()).trim();
    if (!p || this.preguntando()) return;
    this.pregunta.set(p);
    this.preguntando.set(true);
    this.api.iaPreguntar(p).subscribe({
      next: r => { this.preguntando.set(false); this.mostrar(normRespuesta(r, p), true); },
      error: e => { this.preguntando.set(false); this.mostrar(vacia(p, mensajeError(e)), true); },
    });
  }

  /** «Volver a ejecutar»: la consulta editada, sin llamar al modelo. */
  reejecutar(): void {
    const e = this.edicion(), r = this.respuesta();
    if (!e || !r || this.ejecutando()) return;
    this.ejecutando.set(true);
    this.api.iaEjecutarConsulta(e as unknown as Record<string, unknown>).subscribe({
      next: x => { this.ejecutando.set(false); this.mostrar({ ...normRespuesta(x, r.pregunta), editada: true }, true); },
      error: err => { this.ejecutando.set(false); this.respuesta.set({ ...r, error: mensajeError(err) }); },
    });
  }

  private mostrar(r: Respuesta, guardar: boolean): void {
    this.respuesta.set(r);
    this.edicion.set(r.consulta ? clonar(r.consulta) : null);
    this.punto.set(null);
    if (guardar) this.historial.update(h => [r, ...h].slice(0, 30));
  }
  volverA(r: Respuesta): void { this.pregunta.set(r.pregunta); this.mostrar(r, false); }

  // ── Edición de la consulta ───────────────────────────────────────────────
  quitarFiltro(i: number): void { this.edicion.update(e => (e ? { ...e, filtros: e.filtros.filter((_, j) => j !== i) } : e)); }
  cambiarFiltroValor(i: number, v: string): void {
    this.edicion.update(e => (e ? { ...e, filtros: e.filtros.map((f, j) => (j === i ? { ...f, valor: parsearValor(v, f.valor) } : f)) } : e));
  }
  cambiarLimite(v: string): void { const n = Math.max(1, Math.min(500, Math.round(Number(v) || 0))); this.edicion.update(e => (e ? { ...e, limite: n } : e)); }
  cambiarAgrupar(campo: string): void { this.edicion.update(e => (e ? { ...e, agrupar: campo ? [campo] : [], orden: campo || e.medidas.length ? e.orden : e.orden } : e)); }
  cambiarOrden(campo: string, dir: 'asc' | 'desc'): void { this.edicion.update(e => (e ? { ...e, orden: campo ? [{ campo, dir }] : [] } : e)); }
  deshacerEdicion(): void { const r = this.respuesta(); this.edicion.set(r?.consulta ? clonar(r.consulta) : null); }

  /** Columnas por las que se puede ordenar: las agrupadas, las medidas (como las nombra el servidor) y, sin agrupación, los campos. */
  columnasOrden(e: Consulta): string[] {
    if (e.agrupar.length || e.medidas.length) return [...e.agrupar, ...e.medidas.map(m => this.columnaMedida(m))];
    return this.camposDataset().map(c => c.clave);
  }
  /** El número de comprobante va primero cuando viene (lleva el enlace al detalle). */
  columnasVista(r: Respuesta): string[] { return r.columnas.includes('comprobante') ? ['comprobante', ...r.columnas.filter(c => c !== 'comprobante')] : r.columnas; }
  opTexto(op: string): string { return OPERADORES[op] || op; }
  campoOrden(e: Consulta): string { return e.orden.length ? e.orden[0].campo : ''; }
  dirOrden(e: Consulta): 'asc' | 'desc' { return e.orden.length ? e.orden[0].dir : 'desc'; }
  columnaMedida(m: Medida): string { return m.agg === 'conteo' ? 'conteo' : `${m.agg}_${m.campo}`; }

  exportar(): void {
    const r = this.respuesta();
    if (!r?.filas.length) return;
    const esc = (v: unknown) => { const s = v === null || v === undefined ? '' : typeof v === 'number' ? String(v).replace('.', ',') : String(v); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const txt = [r.columnas.join(';'), ...r.filas.map(f => r.columnas.map(c => esc(f[c])).join(';'))].join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿' + txt + '\r\n'], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(r.titulo || 'consulta').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').slice(0, 60)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ── Presentación ─────────────────────────────────────────────────────────
  titulo(col: string): string {
    const c = this.catalogo(), d = this.respuesta()?.dataset;
    const m = /^(suma|promedio|maximo|minimo)_(.+)$/.exec(col);
    if (m) return `${AGREGACIONES[m[1]]} de ${this.nombreCampo(d, m[2])}`;
    if (col === 'conteo') return 'Cantidad';
    return d && c?.datasets[d]?.campos[col] ? this.nombreCampo(d, col) : col.replace(/_/g, ' ');
  }
  nombreCampo(d: string | undefined, campo: string): string {
    const desc = d ? this.catalogo()?.datasets[d]?.campos[campo]?.descripcion : null;
    if (!desc) return campo.replace(/_/g, ' ');
    const corto = desc.split(/[(,;]/)[0].trim();
    return corto.length > 32 ? campo.replace(/_/g, ' ') : corto.charAt(0).toUpperCase() + corto.slice(1);
  }
  tipoCampo(col: string): string {
    const d = this.respuesta()?.dataset;
    if (/^(suma|promedio|maximo|minimo)_/.test(col)) return 'numero';
    if (col === 'conteo') return 'entero';
    return (d && this.catalogo()?.datasets[d]?.campos[col]?.tipo) || 'texto';
  }
  esDinero(col: string): boolean { return this.tipoCampo(col) === 'numero'; }
  esNumero(col: string): boolean { const t = this.tipoCampo(col); return t === 'numero' || t === 'entero'; }
  textoCelda(col: string, v: unknown): string {
    if (v === null || v === undefined || v === '') return '';
    const t = this.tipoCampo(col);
    if (t === 'numero') return pesos(Number(v));
    if (t === 'entero') return col === 'anio' ? String(v) : cifra(Number(v));
    if (t === 'fecha') return fechaCorta(String(v));
    return String(v);
  }
  textoFiltro(f: Filtro): string {
    const v = Array.isArray(f.valor) ? (f.valor as unknown[]).join(f.op === 'entre' ? ' y ' : ', ') : String(f.valor ?? '');
    return `${this.nombreCampo(this.edicion()?.dataset, f.campo)} ${OPERADORES[f.op] ?? f.op} ${v}`;
  }
  valorTexto(f: Filtro): string { return Array.isArray(f.valor) ? (f.valor as unknown[]).join(', ') : String(f.valor ?? ''); }
  textoDataset(d: string): string { return DATASETS[d] ?? d; }
  textoMedida(m: Medida): string { return m.agg === 'conteo' ? 'Cantidad de filas' : `${AGREGACIONES[m.agg] ?? m.agg} de ${this.nombreCampo(this.edicion()?.dataset, m.campo)}`; }
  entrada(ev: KeyboardEvent): void { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); this.preguntar(); } }
}

function clonar<T>(x: T): T { return JSON.parse(JSON.stringify(x)) as T; }
function parsearValor(v: string, antes: unknown): unknown {
  if (Array.isArray(antes)) return v.split(',').map(s => s.trim()).filter(Boolean).map(s => (/^-?\d+(\.\d+)?$/.test(s) ? Number(s) : s));
  if (typeof antes === 'number') { const n = Number(v.replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : v; }
  return v;
}
function vacia(p: string, error: string): Respuesta {
  return { pregunta: p, titulo: '', dataset: '', consulta: null, columnas: [], filas: [], total_filas: 0, truncado: false, resumen: '', no_aplica: null, error, editada: false };
}
function normRespuesta(r: Record<string, any>, p: string): Respuesta {
  const q = r['consulta'] as Consulta | undefined;
  return {
    pregunta: String(r['pregunta'] ?? p), titulo: String(r['titulo'] ?? q?.titulo ?? ''), dataset: String(r['dataset'] ?? q?.dataset ?? ''),
    consulta: q ? { dataset: q.dataset, filtros: q.filtros ?? [], agrupar: q.agrupar ?? [], medidas: q.medidas ?? [], orden: q.orden ?? [], limite: Number(q.limite ?? 50), titulo: q.titulo } : null,
    columnas: (r['columnas'] ?? []) as string[], filas: (r['filas'] ?? []) as Record<string, unknown>[], total_filas: Number(r['total_filas'] ?? 0), truncado: !!r['truncado'],
    resumen: String(r['resumen'] ?? ''), no_aplica: r['no_aplica'] ?? null, error: null, editada: false,
  };
}
