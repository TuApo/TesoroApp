import { ChangeDetectionStrategy, Component, HostListener, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { fechaCorta, pesos } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';

// ── Contrato del backend (CausacionIaService, frente IA) ──────────────────────
export interface FilaCausacion {
  id: string; factura_id: string; fuente: string; cuenta: string | null; cuenta_nombre: string | null; cc: string | null; tipo_operacion: string | null;
  confianza: number; franja: 'AUTO' | 'BANDEJA' | 'DOBLE'; estado: string; retencion: number | null; neto_a_pagar: number | null; explicacion: string | null;
  aprobado1_por: string | null; hallazgos: number; numero: string; fecha: string; proveedor_nombre: string; proveedor_nit: string; total: number; version: string;
  cuenta_final?: string | null; cc_final?: string | null; tipo_operacion_final?: string | null;
}
interface Hallazgo { codigo: string; severidad: string; mensaje: string; bloquea_auto: boolean }
interface DetalleCausacion extends FilaCausacion {
  confianza_por_campo: Record<string, number | null>; motivos: string[]; hallazgos_lista?: Hallazgo[]; lineas: { linea: number; descripcion: string; subtotal: number; cuenta: string | null; confianza: number }[] | null;
  previa: { lineas: { cuenta: string; cc: string | null; descripcion: string; debito: number; credito: number }[]; retenciones: { nombre: string; base: number; tarifa: number; valor: number }[] } | null;
  sugerencia_llm: { cuenta: string | null; nombre: string | null; modelo: string; valida: boolean; nota: string } | null;
  correcciones: Record<string, { ia: string; final: string }> | null; politica: Politica; naturaleza: string; subtotal: number; iva: number; cufe: string | null;
  archivo_id?: string | null; archivo_nombre?: string | null; nota_primera?: string | null; cuenta_final: string | null; cc_final: string | null; tipo_operacion_final: string | null; entry_id: string | null; motivo: string | null; aprobado2_por: string | null;
}
interface BacktestCausacion {
  evaluadas: number; independientes: number; con_precarga: number; truncado: boolean; nota: string;
  criterio: { casos_auto: number; aciertos_auto: number; minimo_casos: number; umbral_limite_inferior: number; cumple: boolean; proveedores_auto: number; sin_casos_independientes: boolean };
}
interface Politica { legible: boolean; motivo: string | null; auto: number; bandeja: number; monto_doble: number | null; min_historial: number; auto_medida?: boolean; auto_nota?: string | null }

const FRANJAS: Record<string, { texto: string; clase: string; ayuda: string }> = {
  AUTO: { texto: 'Lote', clase: 'fin-chip--ok', ayuda: 'Confianza alta con regla que la respalda: se puede aprobar en lote (lo aprueba una persona).' },
  BANDEJA: { texto: 'Una persona', clase: 'fin-chip--info', ayuda: 'Revisión individual por una persona.' },
  DOBLE: { texto: 'Dos personas', clase: 'fin-chip--warn', ayuda: 'Confianza baja, hallazgo grave o monto alto: aprueban dos personas distintas.' },
};

/**
 * Bandeja de causación asistida desde el XML [IA-03, IA-07, P-08]. Cada factura de compra recibida en UBL trae una
 * propuesta (cuenta, CC, tipo de operación, retención del motor) con su confianza, sus hallazgos y su franja. Nada se
 * contabiliza sin una persona: la franja «Lote» solo permite aprobar varias a la vez; «Dos personas» exige dos.
 */
@Component({
  selector: 'app-fin-causacion-ia',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatIconModule, MatTooltipModule],
  templateUrl: './causacion-ia.html',
  styleUrls: ['../../styles/fin-comun.css', './causacion-ia.css'],
})
export class CausacionIa {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  readonly pesos = pesos;
  readonly fecha = fechaCorta;
  readonly franjas = FRANJAS;
  readonly estados = ['PROPUESTA', 'APROBADA_1', 'CAUSADA', 'RECHAZADA', 'SUPERADA'];

  readonly filas = signal<FilaCausacion[]>([]);
  readonly politica = signal<Politica | null>(null);
  readonly metricas = signal<{ aceptacion_por_franja: { franja: string; causadas: number; precision_cuenta: number | null }[];
    causadas_por_fuera?: { id: string; numero: string; proveedor_nombre: string; estado: string; franja: string }[] } | null>(null);
  readonly backtest = signal<BacktestCausacion | null>(null);
  readonly backtestDesde = signal('');
  readonly backtestHasta = signal('');
  readonly midiendo = signal(false);
  readonly estado = signal('PROPUESTA');
  readonly franja = signal<string | null>(null);
  readonly cargando = signal(false);
  readonly trabajando = signal(false);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);
  readonly seleccion = signal<Set<string>>(new Set());
  readonly detalle = signal<DetalleCausacion | null>(null);
  /** Error de una acción del panel (el aviso de la página queda tapado por el velo). */
  readonly errorPanel = signal<string | null>(null);
  /** Vista previa con la corrección de la persona: retención, neto y asiento que resultarían. */
  readonly previaCorregida = signal<{ retencion: number | null; neto: number | null; lineas: { cuenta: string; descripcion: string; debito: number; credito: number }[] } | null>(null);
  readonly previaDesactualizada = signal(false);
  readonly correccion = signal<{ cuenta: string; cc: string; tipoOperacion: string; nota: string }>({ cuenta: '', cc: '', tipoOperacion: '', nota: '' });

  /** Sin la franja automática, el filtro «Lote» no aplica aunque se haya elegido antes de leer la política. */
  readonly franjaEfectiva = computed(() => this.franja() === 'AUTO' && this.politica()?.auto_medida === false ? null : this.franja());
  readonly visibles = computed(() => this.filas().filter(f => !this.franjaEfectiva() || f.franja === this.franjaEfectiva()));
  readonly conteo = computed(() => {
    const c: Record<string, number> = { AUTO: 0, BANDEJA: 0, DOBLE: 0 };
    this.filas().forEach(f => c[f.franja] = (c[f.franja] ?? 0) + 1);
    return c;
  });
  readonly seleccionables = computed(() => this.politica()?.auto_medida === false ? [] : this.visibles().filter(f => f.franja === 'AUTO' && f.estado === 'PROPUESTA'));
  /** Sin la franja automática (la evaluación no la sostuvo), el filtro «Lote» no se ofrece. */
  readonly franjasVisibles = computed(() => this.politica()?.auto_medida === false ? ['BANDEJA', 'DOBLE'] : ['AUTO', 'BANDEJA', 'DOBLE']);

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId(), estado = this.estado();
      untracked(() => { if (empresa) this.cargar(estado); });
    });
  }

  cargar(estado = this.estado()): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.get<FilaCausacion[]>('/ia/causacion', { estado }).subscribe({
      next: f => { this.filas.set(f); this.cargando.set(false); this.seleccion.set(new Set()); this.devolverFoco(); },
      error: e => { this.error.set(mensajeError(e)); this.cargando.set(false); },
    });
    this.api.get<Politica>('/ia/causacion/politica').subscribe({ next: p => this.politica.set(p), error: () => this.politica.set(null) });
    this.api.get<any>('/ia/causacion/metricas').subscribe({ next: m => this.metricas.set(m), error: () => this.metricas.set(null) });
  }

  generar(): void {
    this.trabajando.set(true);
    this.api.post<{ propuestas: number; por_franja: Record<string, number>; errores: unknown[] }>('/ia/causacion/generar', {}, { limite: 200 }).subscribe({
      next: r => {
        this.trabajando.set(false);
        this.aviso.set(`${r.propuestas} propuesta(s) nuevas · ${Object.entries(r.por_franja).map(([k, v]) => `${FRANJAS[k]?.texto ?? k}: ${v}`).join(' · ') || 'ninguna'}`
          + (r.errores.length ? ` · ${r.errores.length} con error` : ''));
        this.cargar();
      },
      error: e => { this.trabajando.set(false); this.error.set(mensajeError(e)); },
    });
  }

  medir(): void {
    this.midiendo.set(true);
    this.error.set(null);
    this.api.get<BacktestCausacion>('/ia/causacion/backtest', { desde: this.backtestDesde(), hasta: this.backtestHasta() }).subscribe({
      next: b => { this.backtest.set(b); this.midiendo.set(false); },
      error: e => { this.midiendo.set(false); this.error.set(mensajeError(e)); },
    });
  }

  verOriginal(id: string, nombre?: string | null): void {
    this.api.archivoOriginal(id).subscribe({
      // Se descarga, nunca se abre: un XML con script correría con el origen de la app.
      next: b => { const u = URL.createObjectURL(b); const a = document.createElement('a'); a.href = u; a.download = nombre || 'original'; a.click(); setTimeout(() => URL.revokeObjectURL(u), 60_000); },
      error: e => this.error.set(mensajeError(e)),
    });
  }

  alternar(id: string): void {
    this.seleccion.update(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }

  todas(marcar: boolean): void {
    this.seleccion.set(new Set(marcar ? this.seleccionables().map(f => f.id) : []));
  }

  aprobarLote(): void {
    const ids = [...this.seleccion()];
    const items = this.filas().filter(f => this.seleccion().has(f.id)).map(f => ({ id: f.id, version: f.version }));
    if (!ids.length || !confirm(`Va a causar ${ids.length} factura(s) con su aprobación. Cada una se reevalúa antes; las que cambiaron quedan para revisión. ¿Continuar?`)) return;
    this.trabajando.set(true);
    this.api.post<{ causadas: unknown[]; a_revision: { id: string; motivo: string }[] }>('/ia/causacion/aprobar-lote', { items }).subscribe({
      next: r => {
        this.trabajando.set(false);
        this.aviso.set(`${r.causadas.length} causada(s) · ${r.a_revision.length} a revisión individual` + (r.a_revision.length ? `: ${r.a_revision.slice(0, 3).map(x => x.motivo).join(' · ')}` : ''));
        this.indiceFoco = 0;
        this.cargar();
      },
      error: e => { this.trabajando.set(false); this.error.set(mensajeError(e)); },
    });
  }

  abrir(f: FilaCausacion): void {
    this.errorPanel.set(null);
    this.pedidoPrevia++;
    if (!this.detalle()) {
      this.focoPrevio = document.activeElement as HTMLElement | null;
      this.indiceFoco = Math.max(0, this.visibles().findIndex(x => x.id === f.id));
    }
    this.api.get<any>(`/ia/causacion/${f.id}`).subscribe({ next: d => this.mostrar(d), error: e => this.error.set(mensajeError(e)) });
  }

  /** Muestra un detalle (recién leído o devuelto por el back) con la corrección en blanco y el foco en el panel. */
  private mostrar(d: any): void {
    this.previaCorregida.set(null);
    this.previaDesactualizada.set(false);
    const det = { ...d, hallazgos_lista: d.hallazgos as Hallazgo[] } as DetalleCausacion;
    this.detalle.set(det);
    // En APROBADA_1, y en una propuesta que volvió a la bandeja tras una primera aprobación, se precarga lo que aprobó esa persona.
    const base = det.estado === 'APROBADA_1' || (det.estado === 'PROPUESTA' && !!det.cuenta_final);
    this.correccion.set({ cuenta: (base ? det.cuenta_final : det.cuenta) ?? '', cc: (base ? det.cc_final : det.cc) ?? '', tipoOperacion: (base ? det.tipo_operacion_final : det.tipo_operacion) ?? '', nota: '' });
    // Una propuesta devuelta con la corrección precargada pide recalcular: hay que ver sus cifras antes de aprobar.
    this.previaDesactualizada.set(det.estado === 'PROPUESTA' && this.corregida());
    setTimeout(() => (document.querySelector('.ci-panel') as HTMLElement | null)?.focus());
  }

  private focoPrevio: HTMLElement | null = null;
  /** Fila a la que vuelve el foco tras recargar, si la que lo tenía desapareció (cambió de estado o salió del filtro). */
  private indiceFoco: number | null = null;

  /**
   * Tras recargar: si el foco quedó en el cuerpo de la página, va a la fila que ocupó el mismo lugar, a la última o a la tabla. Con el panel abierto
   * (una recarga tras un aviso) el índice se guarda para cuando se cierre.
   */
  private devolverFoco(): void {
    if (this.indiceFoco === null || this.detalle()) return;
    const i = this.indiceFoco;
    this.indiceFoco = null;
    setTimeout(() => {
      const activo = document.activeElement as HTMLElement | null;
      if (this.detalle() || (activo && activo !== document.body && activo.isConnected)) return;
      const filas = Array.from(document.querySelectorAll<HTMLElement>('tr.ci-fila'));
      (filas[Math.min(i, filas.length - 1)] ?? document.querySelector<HTMLElement>('.ci-tabla'))?.focus();
    });
  }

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

  /** {@code recarga}: después viene una recarga de la bandeja (aprobar, rechazar); con Escape no, y el índice de foco no queda para después. */
  @HostListener('document:keydown.escape')
  cerrar(recarga = false): void {
    if (!this.detalle()) return;
    this.detalle.set(null);
    this.pedidoPrevia++;
    if (!recarga) this.indiceFoco = null;
    this.focoPrevio?.focus();
  }

  campo(k: 'cuenta' | 'cc' | 'tipoOperacion' | 'nota', v: string): void {
    this.correccion.update(c => ({ ...c, [k]: v }));
    if (k !== 'nota') { this.pedidoPrevia++; this.previaCorregida.set(null); this.previaDesactualizada.set(this.corregida()); }
  }

  /** ¿La persona cambió cuenta, CC o tipo frente a lo que se le muestra? */
  corregida(): boolean {
    const d = this.detalle(), c = this.correccion();
    if (!d) return false;
    return c.cuenta !== (d.cuenta ?? '') || c.cc !== (d.cc ?? '') || c.tipoOperacion !== (d.tipo_operacion ?? '');
  }

  /** Solo vale la respuesta del último pedido: una tardía no desbloquea aprobar tras otra edición ni cae en otro panel. */
  private pedidoPrevia = 0;

  /** Recalcula con la corrección: la persona debe ver las cifras que va a causar. */
  recalcular(): void {
    const d = this.detalle(), c = this.correccion();
    if (!d) return;
    if (!c.tipoOperacion) { this.errorPanel.set('Elija el tipo de operación: de él depende la retención.'); return; }
    this.errorPanel.set(null);
    const pedido = ++this.pedidoPrevia;
    // Con la cuenta en blanco el back aprueba con la de la propuesta (o la de la primera aprobación): la vista previa usa esa misma, no la sugerida por Compras.
    const base = d.estado === 'APROBADA_1';
    const cuenta = c.cuenta || (base ? d.cuenta_final : d.cuenta) || null;
    this.api.post<any>(`/cxp/${d.factura_id}/previa`, { cuenta, cc: c.cc || null, tipo_operacion: c.tipoOperacion, nota: null }).subscribe({
      next: r => {
        if (pedido !== this.pedidoPrevia) return;
        const sinCalcular = !r.retencion || (r.retencion.advertencias?.length ?? 0) > 0;
        this.previaCorregida.set({ retencion: sinCalcular ? null : r.retencion.total_retenciones, neto: sinCalcular ? null : r.neto_a_pagar, lineas: r.lineas ?? [] });
        this.previaDesactualizada.set(false);
      },
      error: e => { if (pedido === this.pedidoPrevia) this.errorPanel.set(mensajeError(e)); },
    });
  }

  aprobar(): void {
    const d = this.detalle();
    if (!d) return;
    const c = this.correccion();
    this.trabajando.set(true);
    this.errorPanel.set(null);
    this.pedidoPrevia++;
    // Con corrección viajan las cifras de la vista previa que se vio: el back no aprueba si el motor calcula otra cosa.
    const p = this.corregida() ? this.previaCorregida() : null;
    this.api.post<DetalleCausacion & { aviso?: string }>(`/ia/causacion/${d.id}/aprobar`, { cuenta: c.cuenta || null, cc: c.cc, tipo_operacion: c.tipoOperacion || null,
      nota: c.nota || null, version: d.version, retencion_vista: p?.retencion ?? null, neto_visto: p?.neto ?? null }).subscribe({
      next: r => {
        this.trabajando.set(false);
        // Las cifras cambiaron (o no se pueden calcular): el back no aprobó nada y devuelve la propuesta al día para revisarla de nuevo.
        if (r.aviso) {
          // El back no aprobó nada: la propuesta se muestra al día, sin perder lo que la persona corrigió, y su vista previa ya no vale.
          this.mostrar(r);
          this.correccion.set(c);
          this.previaCorregida.set(null);
          this.previaDesactualizada.set(r.estado === 'PROPUESTA' && this.corregida());
          this.errorPanel.set(r.aviso);
          this.cargar();
          return;
        }
        this.aviso.set(r.estado === 'CAUSADA' ? `Factura ${d.numero} causada.` : r.estado === 'APROBADA_1' ? `Primera aprobación registrada: falta una segunda persona.` : `La propuesta quedó ${r.estado}.`);
        this.cerrar(true);
        this.cargar();
      },
      error: e => { this.trabajando.set(false); this.errorPanel.set(mensajeError(e)); },
    });
  }

  rechazar(): void {
    const d = this.detalle();
    const motivo = d ? prompt('¿Por qué se rechaza la propuesta? (queda en la bitácora; la factura sigue en Compras)') : null;
    if (!d || !motivo?.trim()) return;
    this.pedidoPrevia++;
    this.api.post(`/ia/causacion/${d.id}/rechazar`, { motivo }).subscribe({
      next: () => {
        this.cerrar(true);
        this.cargar();
      },
      error: e => this.errorPanel.set(mensajeError(e)),
    });
  }

  sugerenciaModelo(): void {
    const d = this.detalle();
    if (!d) return;
    this.trabajando.set(true);
    this.api.post<any>(`/ia/causacion/${d.id}/sugerencia-modelo`, {}).subscribe({
      next: r => { this.trabajando.set(false); this.detalle.set({ ...r, hallazgos_lista: r.hallazgos } as DetalleCausacion); },
      error: e => { this.trabajando.set(false); this.errorPanel.set(mensajeError(e)); },
    });
  }

  etiqueta(t: string): string { return t.replaceAll('_', ' ').toLowerCase(); }

  pct(x: number | null | undefined): string {
    return x == null ? '—' : `${Math.round(Number(x) * 1000) / 10} %`;
  }

  textoAprobar(d: DetalleCausacion): string {
    if (d.estado === 'APROBADA_1') return 'Dar la segunda aprobación y causar';
    return d.franja === 'DOBLE' ? 'Dar la primera aprobación (faltará otra persona)' : 'Aprobar y causar';
  }
}
