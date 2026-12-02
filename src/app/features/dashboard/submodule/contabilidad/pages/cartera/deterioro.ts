import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription, firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { cifra, fechaCorta, fechaHora, pesos, sumar } from '../../core/formato';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';

// ── Contrato del backend (DeterioroService, JSON snake_case) ─────────────────

type Rango = 'CORRIENTE' | '1_30' | '31_60' | '61_90' | '91_180' | '181_360' | 'MAS_360';

interface DocDet { documento: string; rango: Rango; dias_mora: number; saldo: number; pct: number; esperada: number }

interface TerceroDet {
  tercero_id: string | null;
  nombre: string;
  cartera: number;
  esperada: number;
  existente: number;
  ajuste: number;
  individual: boolean;
  documentos: DocDet[];
}

interface Previa {
  corte: string;
  cartera: number;
  esperada: number;
  existente: number;
  ajuste: number;
  porcentaje_cobertura: number | null;
  por_rango: Record<string, number>;
  matriz: Record<string, number | null>;
  cuentas: { deterioro: string; gasto: string; recuperacion: string | null };
  terceros: TerceroDet[];
  hallazgos: { codigo: string; mensaje: string }[];
  parametros?: { clave: string; version: string; alcance: string }[];
}

interface Corrida {
  id: string;
  corte: string;
  estado: 'CONTABILIZADA' | 'REVERSADA' | string;
  cartera: number;
  esperada: number;
  existente: number;
  ajuste: number;
  entry_id: string | null;
  creado_por: string | null;
  creado_en: string | null;
}

const RANGOS: { clave: Rango; nombre: string }[] = [
  { clave: 'CORRIENTE', nombre: 'Corriente' },
  { clave: '1_30', nombre: '1–30 días' },
  { clave: '31_60', nombre: '31–60 días' },
  { clave: '61_90', nombre: '61–90 días' },
  { clave: '91_180', nombre: '91–180 días' },
  { clave: '181_360', nombre: '181–360 días' },
  { clave: 'MAS_360', nombre: 'Más de 360 días' },
];
const CLAVE_MATRIZ = 'cartera.deterioro.matriz';
/** Estructura del parámetro (sin valores: cada empresa pone los suyos). */
const ESTRUCTURA = `{
  "rangos": {
    "CORRIENTE": <%>, "1_30": <%>, "31_60": <%>, "61_90": <%>,
    "91_180": <%>, "181_360": <%>, "MAS_360": <%>
  },
  "terceros": [
    { "tercero_id": "<id del tercero>", "pct": <%>, "motivo": "<por qué tiene un % propio>" }
  ],
  "cuentas": { "deterioro": "<cuenta>", "gasto": "<cuenta>", "recuperacion": "<cuenta>" }
}`;

/** Fin del mes anterior (AAAA-MM-DD). */
function finMesAnterior(): string {
  const h = new Date();
  const d = new Date(h.getFullYear(), h.getMonth(), 0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Deterioro de cartera NIIF 9 (enfoque simplificado) [CXC]: pérdida esperada por rango de edad con la matriz de la
 * empresa (parámetro cartera.deterioro.matriz, con % individuales por tercero), comparada con el deterioro ya
 * registrado; contabiliza el ajuste del corte (gasto si sube, recuperación si baja) y guarda el historial de cortes.
 */
@Component({
  selector: 'app-fin-deterioro-cartera',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  templateUrl: './deterioro.html',
  styleUrls: ['../../styles/fin-comun.css', './deterioro.css'],
})
export class DeterioroCartera {
  private api = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);
  private panel = inject(PanelLateral);
  private router = inject(Router);

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly rangos = RANGOS;
  readonly estructura = ESTRUCTURA;
  readonly claveMatriz = CLAVE_MATRIZ;

  readonly corte = signal(finMesAnterior());
  readonly previa = signal<Previa | null>(null);
  readonly cargando = signal(true);
  readonly error = signal<{ codigo: string | null; mensaje: string } | null>(null);
  readonly corridas = signal<Corrida[]>([]);
  readonly texto = signal('');
  readonly soloAjuste = signal(false);
  readonly expandidos = signal<Set<string>>(new Set());
  readonly ocupado = signal<string | null>(null);
  private pedido?: Subscription;

  readonly pendiente = computed(() => this.error()?.codigo === 'POLITICA_PENDIENTE');
  readonly sinRecuperacion = computed(() => {
    const r = this.previa()?.cuentas?.recuperacion;
    return !r || r === 'null';
  });

  /** Matriz aplicada: % del rango, cartera del rango (de los documentos) y pérdida esperada. */
  readonly filasMatriz = computed(() => {
    const p = this.previa();
    if (!p) return [];
    const cartera = new Map<string, number>();
    for (const t of p.terceros) for (const d of t.documentos ?? []) cartera.set(d.rango, (cartera.get(d.rango) ?? 0) + Number(d.saldo));
    return RANGOS.map(r => ({ ...r, pct: p.matriz?.[r.clave] ?? null, cartera: cartera.get(r.clave) ?? 0, esperada: Number(p.por_rango?.[r.clave] ?? 0) }));
  });
  readonly individuales = computed(() => (this.previa()?.terceros ?? []).filter(t => t.individual).length);

  /** Resumen por cuenta de lo que se contabilizaría. */
  readonly asiento = computed(() => {
    const ts = this.previa()?.terceros ?? [];
    const suben = ts.filter(t => Number(t.ajuste) > 0), bajan = ts.filter(t => Number(t.ajuste) < 0);
    return {
      gasto: sumar(suben.map(t => Number(t.ajuste))), nGasto: suben.length,
      recuperacion: -sumar(bajan.map(t => Number(t.ajuste))), nRecuperacion: bajan.length,
    };
  });

  readonly tercerosVisibles = computed(() => {
    const q = this.texto().trim().toLowerCase(), solo = this.soloAjuste();
    return (this.previa()?.terceros ?? []).filter(t => (!q || t.nombre.toLowerCase().includes(q) || (t.documentos ?? []).some(d => d.documento.toLowerCase().includes(q)))
      && (!solo || Math.abs(Number(t.ajuste)) >= 0.005));
  });

  /** Solo se reversa el último corte contabilizado. */
  readonly ultimaContabilizada = computed<Corrida | null>(() => this.corridas().filter(c => c.estado === 'CONTABILIZADA').sort((a, b) => (b.corte ?? '').localeCompare(a.corte ?? ''))[0] ?? null);

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId(), corte = this.corte();
      untracked(() => { if (empresa) this.cargar(corte); });
    });
  }

  // ── Carga ─────────────────────────────────────────────────────────────────
  cargar(corte = this.corte()): void {
    this.pedido?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.pedido = this.api.deterioroPrevia(corte).subscribe({
      next: p => { this.previa.set(p as Previa); this.cargando.set(false); },
      error: e => {
        this.previa.set(null);
        this.cargando.set(false);
        const cuerpo = (e as { error?: { codigo?: string } })?.error;
        this.error.set({ codigo: cuerpo?.codigo ?? null, mensaje: mensajeError(e, 'No se pudo calcular el deterioro') });
      },
    });
    this.api.deterioroCorridas().subscribe({ next: cs => this.corridas.set(cs as Corrida[]), error: () => this.corridas.set([]) });
  }

  ponerCorte(v: string): void {
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) this.corte.set(v);
  }

  corteMesAnterior(): void {
    this.corte.set(finMesAnterior());
  }

  alternar(t: TerceroDet): void {
    const k = t.tercero_id ?? '';
    this.expandidos.update(s => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  }

  abierto(t: TerceroDet): boolean {
    return this.expandidos().has(t.tercero_id ?? '');
  }

  // ── Contabilizar y reversar ───────────────────────────────────────────────
  async contabilizar(): Promise<void> {
    const p = this.previa();
    if (!p || this.ocupado()) return;
    const a = this.asiento();
    const cu = p.cuentas;
    const lineas: string[] = [];
    if (a.gasto > 0) lineas.push(`<tr><td>Débito <b>${escapar(cu.gasto)}</b> gasto · Crédito <b>${escapar(cu.deterioro)}</b> deterioro</td><td style="text-align:right">${escapar(pesos(a.gasto))}</td><td style="text-align:right">${a.nGasto} tercero(s)</td></tr>`);
    if (a.recuperacion > 0) lineas.push(`<tr><td>Débito <b>${escapar(cu.deterioro)}</b> deterioro · Crédito <b>${escapar(this.sinRecuperacion() ? '(sin cuenta)' : cu.recuperacion ?? '')}</b> recuperación</td><td style="text-align:right">${escapar(pesos(a.recuperacion))}</td><td style="text-align:right">${a.nRecuperacion} tercero(s)</td></tr>`);
    const r = await Swal.fire({
      icon: 'question', titleText: `Contabilizar el ajuste al ${fechaCorta(p.corte)}`, width: 640,
      html: `<div style="text-align:left;font-size:13.5px;line-height:1.5">
        <p style="margin:0 0 8px">Pérdida esperada <b>${escapar(pesos(Number(p.esperada)))}</b> · registrado <b>${escapar(pesos(Number(p.existente)))}</b> ·
          ajuste neto <b>${escapar(pesos(Number(p.ajuste)))}</b>. Se registra un comprobante AJ con una línea por tercero:</p>
        <table style="width:100%;border-collapse:collapse;font-size:13px">${lineas.join('')}</table>
        ${a.recuperacion > 0 && this.sinRecuperacion() ? '<p style="margin:8px 0 0;color:#b45309">La matriz no dice la cuenta de recuperación: el servidor no dejará contabilizar la recuperación.</p>' : ''}
        <p style="margin:8px 0 0;font-size:12.5px;opacity:.8">Exige el sub-período de cartera (CXC) de ${escapar(p.corte.substring(0, 7))} abierto. Solo se puede reversar el último corte.</p></div>`,
      showCancelButton: true, confirmButtonText: 'Contabilizar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.ocupado.set('contabilizar');
    try {
      const res = await firstValueFrom(this.api.deterioroContabilizar(p.corte));
      const entry = res['entry_id'] as string | null;
      this.cargar();
      this.ctx.avisarCambios();
      const fin = await Swal.fire({
        icon: 'success', title: 'Ajuste contabilizado', text: `Ajuste de ${pesos(Number(res['ajuste'] ?? p.ajuste))} al ${fechaCorta(p.corte)}.`,
        showConfirmButton: !!entry, confirmButtonText: 'Ver el comprobante', showCancelButton: true, cancelButtonText: 'Cerrar',
      });
      if (fin.isConfirmed && entry) this.comprobante(entry);
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se contabilizó', text: mensajeError(e) });
    } finally {
      this.ocupado.set(null);
    }
  }

  async reversar(c: Corrida): Promise<void> {
    if (this.ocupado()) return;
    const r = await Swal.fire({
      icon: 'warning', titleText: `Reversar el corte al ${fechaCorta(c.corte)}`,
      text: 'Se reversa su comprobante; el corte queda en el historial como reversado.',
      input: 'textarea', inputLabel: 'Motivo (obligatorio, queda en la auditoría)', inputPlaceholder: 'Ej.: la matriz tenía un % errado',
      inputValidator: v => (!v?.trim() ? 'Indique el motivo' : null),
      showCancelButton: true, confirmButtonText: 'Reversar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.ocupado.set('reversar');
    try {
      await firstValueFrom(this.api.deterioroReversar(c.id, (r.value as string).trim()));
      this.cargar();
      this.ctx.avisarCambios();
      void Swal.fire({ icon: 'success', title: 'Corte reversado', timer: 1500, showConfirmButton: false });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se reversó', text: mensajeError(e) });
    } finally {
      this.ocupado.set(null);
    }
  }

  // ── Navegación ────────────────────────────────────────────────────────────
  comprobante(id: string | null): void {
    if (id) this.panel.abrir({ tipo: 'comprobante', id, titulo: 'Deterioro de cartera' });
  }

  tercero(id: string | null): void {
    if (id) this.panel.abrir({ tipo: 'tercero', id });
  }

  cuenta(codigo: string | null | undefined): void {
    if (codigo && codigo !== 'null') this.panel.abrir({ tipo: 'cuenta', codigo });
  }

  verParametro(): void {
    this.panel.abrir({ tipo: 'parametro', clave: CLAVE_MATRIZ });
  }

  /** Parámetros abre la clave con su editor (el guiado, si ya existe para la matriz). */
  irParametros(): void {
    void this.router.navigate(['/dashboard/contabilidad/parametros'], { queryParams: { clave: CLAVE_MATRIZ, nueva: 1 } });
  }

  copiarEstructura(): void {
    void navigator.clipboard?.writeText(ESTRUCTURA).then(
      () => void Swal.fire({ icon: 'success', title: 'Estructura copiada', timer: 1200, showConfirmButton: false }),
      () => void Swal.fire({ icon: 'info', title: 'Cópiela del recuadro', text: 'El navegador no dejó copiar al portapapeles.' }));
  }

  // ── Presentación ──────────────────────────────────────────────────────────
  pct(v: number | null | undefined): string {
    return v === null || v === undefined ? '—' : `${String(Math.round(Number(v) * 100) / 100).replace('.', ',')} %`;
  }

  nombreRango(r: string): string {
    return RANGOS.find(x => x.clave === r)?.nombre ?? r;
  }

  claseAjuste(v: number): string {
    return Number(v) > 0.004 ? 'dt-sube' : Number(v) < -0.004 ? 'dt-baja' : 'fin-mute';
  }

  textoAjuste(v: number): string {
    return Number(v) > 0.004 ? 'gasto' : Number(v) < -0.004 ? 'recuperación' : 'sin ajuste';
  }
}
