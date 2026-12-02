import { ChangeDetectionStrategy, Component, HostListener, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { fechaCorta, fechaHora, hoyIso, pesos } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';

// ── Contrato del backend (AnomaliasIaService, frente IA) ──────────────────────
interface Anomalia {
  id: string; codigo: string; familia: string; severidad: 'ALTA' | 'MEDIA' | 'BAJA'; mensaje: string; valor: number | null; estado: string;
  tercero_id: string | null; primera_vez: string; ultima_vez: string; veces: number; resuelto_por: string | null; nota: string | null; comprobantes: string[] | null;
}
interface DetalleAnomalia extends Anomalia { evidencia: Record<string, unknown>; detector: string; resuelto_en: string | null }
interface Resumen {
  por_estado: { estado: string; severidad: string; n: number }[]; por_familia: { familia: string; n: number; abiertas: number }[];
  precision_observada: { codigo: string; confirmadas: number; descartadas: number; precision_obs: number | null }[];
  ultima_corrida: { desde: string; hasta: string; hallazgos: number; nuevos: number; ejecutado_en: string; ejecutado_por: string } | null; limitaciones: string[];
}

const FAMILIAS: Record<string, string | undefined> = {
  DUPLICADO: 'Duplicados', PROVEEDOR: 'Proveedores', CUENTA_BANCARIA: 'Cuentas bancarias', PAGO: 'Pagos', NOMINA: 'Nómina', FORENSE: 'Otras (forense)',
};

/**
 * Panel de anomalías y fraude [IA-10]: duplicados, proveedores inactivos o sin RUT archivado, cuentas bancarias cambiadas
 * antes de pagar, pagos fuera de patrón y nómina fantasma. Las anomalías señalan dónde mirar: no bloquean pagos ni
 * contabilizan. Una persona confirma o descarta cada una con nota; con eso se mide la precisión real del detector.
 */
@Component({
  selector: 'app-fin-anomalias-ia',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatIconModule, MatTooltipModule],
  templateUrl: './anomalias-ia.html',
  styleUrls: ['../../styles/fin-comun.css', '../causacion-ia/causacion-ia.css', './anomalias-ia.css'],
})
export class AnomaliasIa {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  readonly pesos = pesos;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly familias = FAMILIAS;
  readonly claves = Object.keys(FAMILIAS);

  readonly desde = signal(inicioTrimestre());
  readonly hasta = signal(hoyIso());
  readonly estado = signal('ABIERTA');
  readonly severidad = signal<string | null>(null);
  readonly familia = signal<string | null>(null);
  readonly filas = signal<Anomalia[]>([]);
  readonly resumen = signal<Resumen | null>(null);
  readonly detalle = signal<DetalleAnomalia | null>(null);
  readonly errorPanel = signal<string | null>(null);
  readonly nota = signal('');
  readonly cargando = signal(false);
  readonly detectando = signal(false);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);

  readonly porSeveridad = computed(() => {
    const c: Record<string, number> = { ALTA: 0, MEDIA: 0, BAJA: 0 };
    (this.resumen()?.por_estado ?? []).filter(x => x.estado === 'ABIERTA').forEach(x => c[x.severidad] = (c[x.severidad] ?? 0) + Number(x.n));
    return c;
  });

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId(), e = this.estado(), s = this.severidad(), f = this.familia();
      untracked(() => { if (empresa) this.cargar(e, s, f); });
    });
  }

  cargar(estado = this.estado(), severidad = this.severidad(), familia = this.familia()): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.get<Anomalia[]>('/ia/anomalias', { estado, severidad, familia }).subscribe({
      next: f => { this.filas.set(f); this.cargando.set(false); },
      error: e => { this.error.set(mensajeError(e)); this.cargando.set(false); },
    });
    this.api.get<Resumen>('/ia/anomalias/resumen').subscribe({ next: r => this.resumen.set(r), error: () => this.resumen.set(null) });
  }

  detectar(): void {
    this.detectando.set(true);
    this.api.post<{ hallazgos: number; nuevos: number; reabiertas: number }>('/ia/anomalias/detectar', {}, { desde: this.desde(), hasta: this.hasta() }).subscribe({
      next: r => {
        this.detectando.set(false);
        this.aviso.set(`${r.hallazgos} hallazgo(s) en el rango, ${r.nuevos} nuevo(s)` + (r.reabiertas ? `, ${r.reabiertas} reabierto(s) por un hecho nuevo después de la decisión.` : '.'));
        this.cargar();
      },
      error: e => { this.detectando.set(false); this.error.set(mensajeError(e)); },
    });
  }

  @HostListener('document:keydown.escape')
  cerrar(): void {
    if (!this.detalle()) return;
    this.detalle.set(null);
    this.focoPrevio?.focus();
  }

  private focoPrevio: HTMLElement | null = null;

  /** Tab no sale del panel mientras está abierto (diálogo modal). */
  atrapar(ev: KeyboardEvent): void {
    if (ev.key !== 'Tab') return;
    const panel = ev.currentTarget as HTMLElement;
    const f = Array.from(panel.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'));
    if (!f.length) { ev.preventDefault(); return; }
    const activo = document.activeElement;
    if (ev.shiftKey && (activo === f[0] || activo === panel)) { ev.preventDefault(); f[f.length - 1].focus(); }
    else if (!ev.shiftKey && activo === f[f.length - 1]) { ev.preventDefault(); f[0].focus(); }
  }

  abrir(a: Anomalia): void {
    this.nota.set('');
    this.errorPanel.set(null);
    if (!this.detalle()) this.focoPrevio = document.activeElement as HTMLElement | null;
    this.api.get<DetalleAnomalia>(`/ia/anomalias/${a.id}`).subscribe({
      next: d => { this.detalle.set(d); setTimeout(() => (document.querySelector('.ci-panel') as HTMLElement | null)?.focus()); },
      error: e => this.error.set(mensajeError(e)),
    });
  }

  resolver(estado: 'EN_REVISION' | 'CONFIRMADA' | 'DESCARTADA'): void {
    const d = this.detalle();
    if (!d) return;
    this.api.post<DetalleAnomalia>(`/ia/anomalias/${d.id}/resolver`, { estado, nota: this.nota() || null }).subscribe({
      next: () => { this.cerrar(); this.cargar(); },
      error: e => this.errorPanel.set(mensajeError(e)),
    });
  }

  evidencia(d: DetalleAnomalia): [string, string][] {
    return Object.entries(d.evidencia ?? {}).map(([k, v]) => [k.replace(/_/g, ' '), Array.isArray(v) ? v.join(', ') : typeof v === 'object' && v ? JSON.stringify(v) : String(v ?? '—')]);
  }

  etiqueta(t: string): string { return t.replaceAll('_', ' ').toLowerCase(); }

  pct(x: number | null | undefined): string {
    return x == null ? '—' : `${Math.round(Number(x) * 1000) / 10} %`;
  }
}

function inicioTrimestre(): string {
  const d = new Date();
  d.setMonth(d.getMonth() - 3, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}
