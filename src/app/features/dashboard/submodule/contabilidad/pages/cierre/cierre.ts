import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription } from 'rxjs';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { MESES } from '../../core/fincore.models';
import { fechaCorta } from '../../core/formato';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';
import { CierreAnual } from './cierre-anual';

type Sub = 'NOM' | 'ACT' | 'CXC' | 'CXP' | 'TES' | 'FACT' | 'GL';
type EstadoSub = 'ABIERTO' | 'EN_CIERRE' | 'CERRADO';
type EstadoVerif = 'OK' | 'PENDIENTE' | 'BLOQUEA' | 'INFO';

interface Verificacion {
  subledger: Sub; codigo: string; titulo: string; estado: EstadoVerif; detalle: string | null; cantidad: number; ruta: string | null; query: Record<string, unknown> | null;
}
interface EstadoSubledger { estado: EstadoSub; bloqueos: number; pendientes: number; listo: boolean }
interface CierreMes {
  anio: number; periodo: number; desde: string; hasta: string; verificaciones: Verificacion[]; subledgers: Partial<Record<Sub, EstadoSubledger>>;
  bloqueos: number; listo_para_cerrar: boolean; avance_pct: number;
}
interface Tarjeta { codigo: Sub; nombre: string; icono: string; estado: EstadoSub; bloqueos: number; pendientes: number; listo: boolean; verifs: Verificacion[] }

const SUBS: { codigo: Sub; nombre: string; icono: string }[] = [
  { codigo: 'NOM', nombre: 'Nómina', icono: 'badge' },
  { codigo: 'ACT', nombre: 'Activos fijos', icono: 'inventory_2' },
  { codigo: 'CXC', nombre: 'Cartera', icono: 'request_quote' },
  { codigo: 'CXP', nombre: 'Cuentas por pagar', icono: 'inventory' },
  { codigo: 'TES', nombre: 'Tesorería', icono: 'account_balance' },
  { codigo: 'FACT', nombre: 'Facturación', icono: 'receipt' },
  { codigo: 'GL', nombre: 'Contabilidad general', icono: 'menu_book' },
];
const ORDEN: Record<EstadoVerif, number> = { BLOQUEA: 0, PENDIENTE: 1, OK: 2, INFO: 3 };
const ESTADOS_SUB: Record<EstadoSub, string> = { ABIERTO: 'Abierto', EN_CIERRE: 'En cierre', CERRADO: 'Cerrado' };

/**
 * Cierre del mes [CON-*]: tablero del contador. Avance y bloqueos del mes, una tarjeta por sub-período con su
 * estado y la acción que sigue (en cierre → cerrado; reabrir con motivo) y la lista de verificaciones con el
 * botón que lleva a resolver cada una. Se actualiza al volver a la pestaña; sin sondeos.
 */
@Component({
  selector: 'app-fin-cierre',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, CierreAnual],
  templateUrl: './cierre.html',
  styleUrls: ['../../styles/fin-comun.css', '../estado-comun.css', './cierre.css'],
})
export class Cierre {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  readonly meses = MESES.slice(0, 12);
  readonly fecha = fechaCorta;
  readonly estadosSub = ESTADOS_SUB;

  /** `?vista=anual`: cierre del año en período 13 (el servidor también enlaza aquí con `periodo=13`). */
  readonly vista = signal<'mes' | 'anual'>('mes');
  readonly anio = signal(0);
  readonly periodo = signal(0);
  readonly anios = computed(() => { const a = new Date().getFullYear(); return [a + 1, a, a - 1, a - 2, a - 3]; });
  readonly datos = signal<CierreMes | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly trabajando = signal<Sub | null>(null);
  readonly soloPendientes = signal(false);
  private peticion?: Subscription;
  private ultimaCarga = 0;

  readonly tarjetas = computed<Tarjeta[]>(() => {
    const d = this.datos();
    if (!d) return [];
    return SUBS.map(s => {
      const e = d.subledgers[s.codigo] ?? { estado: 'ABIERTO' as EstadoSub, bloqueos: 0, pendientes: 0, listo: true };
      const verifs = d.verificaciones.filter(v => v.subledger === s.codigo).sort((a, b) => ORDEN[a.estado] - ORDEN[b.estado]);
      return { ...s, ...e, verifs };
    });
  });

  /** Checklist por sub-período (los que tienen algo que hacer primero si se filtra). */
  readonly grupos = computed(() => {
    const solo = this.soloPendientes();
    return this.tarjetas()
      .map(t => ({ ...t, verifs: solo ? t.verifs.filter(v => v.estado === 'BLOQUEA' || v.estado === 'PENDIENTE') : t.verifs }))
      .filter(t => t.verifs.length);
  });

  readonly conteo = computed(() => {
    const c: Record<EstadoVerif, number> = { OK: 0, PENDIENTE: 0, BLOQUEA: 0, INFO: 0 };
    for (const v of this.datos()?.verificaciones ?? []) c[v.estado]++;
    return c;
  });

  readonly mesCerrado = computed(() => this.datos()?.subledgers.GL?.estado === 'CERRADO');
  readonly etiquetaMes = computed(() => (this.periodo() ? `${this.meses[this.periodo() - 1]} ${this.anio()}` : ''));
  /** Anillo de avance: longitud del trazo sobre la circunferencia (r = 52). */
  readonly anillo = computed(() => {
    const c = 2 * Math.PI * 52, pct = Math.max(0, Math.min(100, this.datos()?.avance_pct ?? 0));
    return { c, lleno: (c * pct) / 100 };
  });

  constructor() {
    // Mes por defecto: el anterior al actual. ?anio&periodo manda.
    const hoy = new Date();
    const def = hoy.getMonth() === 0 ? { a: hoy.getFullYear() - 1, p: 12 } : { a: hoy.getFullYear(), p: hoy.getMonth() };
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const a = Number(q.get('anio')), p = Number(q.get('periodo'));
      const anual = q.get('vista') === 'anual' || p === 13;
      // El cierre anual que se suele operar es el del año que ya terminó.
      const va = a >= 2000 && a <= 2100 ? a : this.anio() || (anual ? hoy.getFullYear() - 1 : def.a);
      const vp = p >= 1 && p <= 12 ? p : this.periodo() || def.p;
      if (va !== this.anio()) this.anio.set(va);
      if (vp !== this.periodo()) this.periodo.set(vp);
      this.vista.set(anual ? 'anual' : 'mes');
      // El mes elegido queda en la URL (se puede compartir o volver a él).
      if (Number(q.get('anio')) !== va || Number(q.get('periodo')) !== vp || (anual && q.get('vista') !== 'anual')) {
        void this.router.navigate([], { relativeTo: this.route, queryParams: { anio: va, periodo: vp, vista: anual ? 'anual' : null }, queryParamsHandling: 'merge', replaceUrl: true });
      }
    });

    effect(() => {
      const empresa = this.ctx.empresaId(), a = this.anio(), p = this.periodo(), mes = this.vista() === 'mes';
      untracked(() => { if (empresa && a && p && mes) this.cargar(); });
    });

    // Al volver a la pestaña se actualiza (lo resuelto en otras pantallas); sin temporizadores.
    const alVolver = () => { if (this.vista() === 'mes' && document.visibilityState === 'visible' && Date.now() - this.ultimaCarga > 5000) this.cargar(true); };
    document.addEventListener('visibilitychange', alVolver);
    this.destroyRef.onDestroy(() => { document.removeEventListener('visibilitychange', alVolver); this.peticion?.unsubscribe(); });
  }

  cargar(silencioso = false): void {
    const a = this.anio(), p = this.periodo();
    if (!a || !p) return;
    if (!silencioso) this.cargando.set(true);
    this.error.set(null);
    this.peticion?.unsubscribe();
    this.ultimaCarga = Date.now();
    this.peticion = this.api.cierreMes(a, p).subscribe({
      next: r => { this.datos.set(normalizar(r)); this.cargando.set(false); },
      error: e => { this.cargando.set(false); this.error.set(mensajeError(e)); },
    });
  }

  cambiarVista(v: 'mes' | 'anual'): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { vista: v === 'anual' ? 'anual' : null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  elegirMes(a: number, p: number): void {
    if (p < 1) { a--; p = 12; }
    if (p > 12) { a++; p = 1; }
    void this.router.navigate([], { relativeTo: this.route, queryParams: { anio: a, periodo: p }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  // ── Acciones por sub-período ─────────────────────────────────────────────
  /** Siguiente paso normal del sub-período. */
  siguiente(t: Tarjeta): { estado: EstadoSub; texto: string; icono: string } | null {
    if (t.estado === 'ABIERTO') return { estado: 'EN_CIERRE', texto: 'Pasar a en cierre', icono: 'hourglass_top' };
    if (t.estado === 'EN_CIERRE') return { estado: 'CERRADO', texto: 'Cerrar', icono: 'lock' };
    return null;
  }

  motivoBloqueo(t: Tarjeta): string | null {
    if (!t.bloqueos) return null;
    const bs = t.verifs.filter(v => v.estado === 'BLOQUEA').map(v => v.titulo.toLowerCase());
    return `${t.bloqueos} bloqueo(s): ${bs.join('; ')}`;
  }

  async avanzar(t: Tarjeta, forzar = false): Promise<void> {
    const sig = this.siguiente(t);
    if (!sig || this.trabajando()) return;
    if (t.bloqueos && !forzar) return;
    const mes = this.etiquetaMes();
    const bloqueos = t.verifs.filter(v => v.estado === 'BLOQUEA');
    const lista = bloqueos.map(v => `<li><b>${escapar(v.titulo)}</b>${v.detalle ? ` — ${escapar(v.detalle)}` : ''}</li>`).join('');
    const esGl = t.codigo === 'GL' && sig.estado === 'CERRADO';
    const abiertos = this.tarjetas().filter(x => x.codigo !== 'GL' && x.estado !== 'CERRADO').map(x => x.nombre);
    const r = await Swal.fire({
      icon: forzar ? 'warning' : 'question',
      title: `${sig.estado === 'CERRADO' ? 'Cerrar' : 'Pasar a en cierre'} ${escapar(t.nombre.toLowerCase())} · ${escapar(mes)}`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.55">
        ${sig.estado === 'EN_CIERRE' ? 'En cierre el módulo ya no admite movimientos del mes, mientras se revisa.' : 'Cerrado no admite movimientos; reabrir exige un administrador y un motivo.'}
        ${esGl ? `<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(245,158,11,.14)"><b>Cerrar contabilidad general cierra todos los sub-períodos del mes</b>${abiertos.length ? ` (también ${escapar(abiertos.join(', '))})` : ''}.</div>` : ''}
        ${forzar ? `<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(220,38,38,.12)"><b>Tiene ${bloqueos.length} bloqueo(s) sin resolver:</b><ul style="margin:4px 0 0;padding-left:18px">${lista}</ul>
          <div style="margin-top:6px">Si sigue, queda así en el cierre. Confirme que es a propósito.</div></div>` : ''}</div>`,
      input: forzar ? 'checkbox' : undefined,
      inputPlaceholder: forzar ? 'Entiendo los bloqueos y quiero seguir' : undefined,
      inputValidator: forzar ? ((v: string) => (v ? null : 'Marque la casilla para confirmar')) : undefined,
      showCancelButton: true, confirmButtonText: forzar ? `Sí, ${sig.texto.toLowerCase()} igual` : sig.texto, cancelButtonText: 'Cancelar',
      confirmButtonColor: forzar ? '#DC2626' : undefined,
    });
    if (!r.isConfirmed) return;
    this.cambiar(t, sig.estado, forzar ? `Forzado con ${bloqueos.length} bloqueo(s) en el tablero de cierre` : undefined);
  }

  async volverAbierto(t: Tarjeta): Promise<void> {
    if (t.estado !== 'EN_CIERRE' || this.trabajando()) return;
    const r = await Swal.fire({ icon: 'question', title: `Volver a abierto · ${escapar(t.nombre)}`, text: 'El módulo vuelve a admitir movimientos del mes.',
      showCancelButton: true, confirmButtonText: 'Volver a abierto', cancelButtonText: 'Cancelar' });
    if (r.isConfirmed) this.cambiar(t, 'ABIERTO');
  }

  async reabrir(t: Tarjeta): Promise<void> {
    if (t.estado !== 'CERRADO' || this.trabajando()) return;
    const r = await Swal.fire({
      icon: 'warning', title: `Reabrir ${escapar(t.nombre.toLowerCase())} · ${escapar(this.etiquetaMes())}`,
      html: `<div style="text-align:left;font-size:14px">Reabrir un período cerrado exige ser administrador y queda en la bitácora con el motivo.${t.codigo === 'GL' ? ' Reabrir contabilidad general no reabre los demás módulos.' : ''}</div>`,
      input: 'text', inputLabel: 'Motivo', inputPlaceholder: 'Ajuste de la conciliación bancaria de…',
      inputValidator: v => (!v?.trim() ? 'Escriba el motivo' : null),
      showCancelButton: true, confirmButtonText: 'Reabrir', cancelButtonText: 'Cancelar',
    });
    if (r.isConfirmed) this.cambiar(t, 'ABIERTO', String(r.value).trim());
  }

  private cambiar(t: Tarjeta, estado: EstadoSub, motivo?: string): void {
    this.trabajando.set(t.codigo);
    this.api.cambiarPeriodo(this.anio(), this.periodo(), t.codigo, estado, motivo).subscribe({
      next: () => {
        this.trabajando.set(null);
        this.ctx.avisarCambios();
        if (this.anio() === this.ctx.anio()) void this.ctx.cargarPeriodos();
        this.cargar(true);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2400, showConfirmButton: false, title: `${t.nombre}: ${ESTADOS_SUB[estado].toLowerCase()}` });
      },
      error: e => { this.trabajando.set(null); void Swal.fire({ icon: 'warning', title: 'No se pudo cambiar el estado', text: mensajeError(e) }); },
    });
  }

  resolver(v: Verificacion): void {
    if (!v.ruta) return;
    const query = Object.fromEntries(Object.entries(v.query ?? {}).filter(([, x]) => x !== null && x !== undefined && x !== '').map(([k, x]) => [k, String(x)]));
    void this.router.navigate(['/dashboard/contabilidad', ...v.ruta.split('/')], { queryParams: query });
  }

  // ── Presentación ─────────────────────────────────────────────────────────
  icono(e: EstadoVerif): string { return e === 'OK' ? 'check_circle' : e === 'PENDIENTE' ? 'warning' : e === 'BLOQUEA' ? 'block' : 'info'; }
  textoVerif(e: EstadoVerif): string { return e === 'OK' ? 'Listo' : e === 'PENDIENTE' ? 'Pendiente' : e === 'BLOQUEA' ? 'Bloquea' : 'Información'; }
  iconoSub(e: EstadoSub): string { return e === 'CERRADO' ? 'lock' : e === 'EN_CIERRE' ? 'hourglass_top' : 'lock_open'; }
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function normalizar(r: Record<string, any>): CierreMes {
  const subs: Partial<Record<Sub, EstadoSubledger>> = {};
  for (const [k, v] of Object.entries(r['subledgers'] ?? {})) {
    const x = v as Record<string, unknown>;
    subs[k as Sub] = { estado: (x['estado'] ?? 'ABIERTO') as EstadoSub, bloqueos: num(x['bloqueos']), pendientes: num(x['pendientes']), listo: !!x['listo'] };
  }
  return {
    anio: num(r['anio']), periodo: num(r['periodo']), desde: String(r['desde'] ?? ''), hasta: String(r['hasta'] ?? ''),
    verificaciones: ((r['verificaciones'] ?? []) as Verificacion[]).map(v => ({
      ...v, estado: (v.estado ?? 'INFO') as EstadoVerif, cantidad: num(v.cantidad), detalle: v.detalle ?? null, ruta: v.ruta ?? null,
      query: v.query && typeof v.query === 'object' ? v.query : null,
    })),
    subledgers: subs, bloqueos: num(r['bloqueos']), listo_para_cerrar: !!r['listo_para_cerrar'], avance_pct: num(r['avance_pct']),
  };
}
