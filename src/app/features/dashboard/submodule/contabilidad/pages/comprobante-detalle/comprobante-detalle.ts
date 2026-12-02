import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import { map } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { Linaje, Linea, MESES } from '../../core/fincore.models';
import { OrigenSoporte } from '../../components/origen-soporte/origen-soporte';
import { cifra, fechaCorta, fechaHora, nitCompleto, pesos, sumar } from '../../core/formato';
import { TipoComprobante, chipEstado, escapar, mensajeError, pedirReversa, textoEstado, textoOrigen } from '../comprobantes/comprobante-util';
import { CierreApi, MOTIVO_SOLO_LECTURA, errorConCodigo, soloLecturaEmpresa } from '../../core/cierre-api.service';

const RUTA = '/dashboard/contabilidad/comprobantes';

const ACCIONES_BITACORA: Record<string, string> = {
  COMPROBANTE_CONTABILIZADO: 'Contabilizado',
  COMPROBANTE_REVERSADO: 'Reversado',
  BORRADOR_DESCARTADO: 'Borrador descartado',
};

/**
 * Página completa de un comprobante: cabecera con número, estado y sello (hash), líneas con
 * totales, acciones según el estado y el LINAJE en línea de tiempo (origen → parámetros →
 * comprobante sellado → bitácora → relacionados). Se imprime limpio (solo el documento).
 */
@Component({
  selector: 'app-fin-comprobante-detalle',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, RouterLink, OrigenSoporte],
  templateUrl: './comprobante-detalle.html',
  styleUrls: ['../../styles/fin-comun.css', './comprobante-detalle.css'],
})
export class ComprobanteDetalle {
  private api = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  private cierreApi = inject(CierreApi);
  readonly soloLectura = soloLecturaEmpresa();
  readonly motivoSoloLectura = MOTIVO_SOLO_LECTURA;
  /** La reversa aún sin contabilizar de este comprobante, leída del servicio. EJECUTANDO la está procesando el trabajo diario y no se cancela. */
  readonly reversaProgramada = signal<{ id: string; entry: string; fecha: string; estado: string; error: string | null } | null>(null);

  readonly cifra = cifra;
  readonly pesos = pesos;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly nit = nitCompleto;
  readonly chipEstado = chipEstado;
  readonly textoEstado = textoEstado;
  readonly textoOrigen = textoOrigen;
  readonly meses = MESES;

  /** El componente se reutiliza al saltar entre comprobantes relacionados: el id es una señal. */
  readonly id = toSignal(this.route.paramMap.pipe(map(p => p.get('id'))), { initialValue: null });
  readonly linaje = signal<Linaje | null>(null);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly ocupado = signal(false);
  readonly copiado = signal(false);
  readonly tipos = signal<TipoComprobante[]>([]);

  readonly comp = computed(() => this.linaje()?.comprobante ?? null);
  readonly tipoNombre = computed(() => {
    const c = this.comp();
    return c ? this.tipos().find(t => t.codigo === c.tipo)?.nombre ?? c.tipo : '';
  });
  readonly lineas = computed<Linea[]>(() => this.comp()?.lineas ?? []);
  readonly conBase = computed(() => this.lineas().some(l => l.base_impuesto !== null && l.base_impuesto !== undefined));
  readonly conCc = computed(() => this.lineas().some(l => !!l.cc));
  readonly conDoc = computed(() => this.lineas().some(l => !!l.documento_ref));
  readonly totalDebito = computed(() => sumar(this.lineas().map(l => l.debito)));
  readonly totalCredito = computed(() => sumar(this.lineas().map(l => l.credito)));
  readonly cuadra = computed(() => Math.round(this.totalDebito() * 100) === Math.round(this.totalCredito() * 100));

  /** Datos de origen del linaje, solo los que tienen valor. */
  readonly origen = computed(() => {
    const o = (this.linaje()?.origen ?? {}) as Record<string, unknown>;
    const out: { etiqueta: string; valor: string }[] = [];
    const add = (etiqueta: string, v: unknown) => { if (v !== null && v !== undefined && v !== '') out.push({ etiqueta, valor: String(v) }); };
    add('Sistema fuente', o['source_system']);
    add('Id en la fuente', o['source_id']);
    add('Evento', o['source_event_id']);
    add('Documento canónico', o['canonical_document_id']);
    add('Versión de regla', o['rule_version_id']);
    return out;
  });

  /** Parámetros usados al generarlo (JSON guardado con el comprobante). */
  readonly parametros = computed<{ clave: string; valor: string }[]>(() => {
    const raw = (this.linaje()?.origen as Record<string, unknown> | undefined)?.['parametros'];
    if (!raw) return [];
    try {
      const p: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const texto = (v: unknown) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v ?? ''));
      if (Array.isArray(p)) {
        return p.map(x => {
          const r = x as Record<string, unknown>;
          const version = r['version'] ?? r['version_num'];
          return { clave: String(r['clave'] ?? '—'), valor: [texto(r['valor']), version ? `v${version}` : ''].filter(Boolean).join(' · ') };
        });
      }
      if (p && typeof p === 'object') return Object.entries(p as Record<string, unknown>).map(([clave, v]) => ({ clave, valor: texto(v) }));
    } catch { /* JSON viejo o texto libre */ }
    return [];
  });

  readonly bitacora = computed(() => (this.linaje()?.bitacora ?? []).map(b => ({ ...b, etiqueta: ACCIONES_BITACORA[b.accion] ?? b.accion.replace(/_/g, ' ').toLowerCase() })));
  readonly relacionados = computed(() => this.linaje()?.relacionados ?? []);

  constructor() {
    effect(() => {
      const id = this.id();
      const empresa = this.ctx.empresaId();
      if (!id || !empresa) return;
      untracked(() => this.cargar(id));
    });
    effect(() => {
      if (!this.ctx.empresaId()) return;
      untracked(() => this.api.tiposComprobante().subscribe({ next: t => this.tipos.set(t), error: () => {} }));
    });
  }

  cargar(id = this.id()): void {
    if (!id) return;
    this.cargando.set(true);
    this.error.set(null);
    this.cargarReversaPendiente(id);
    this.api.linaje(id).subscribe({
      next: l => { this.linaje.set(l); this.cargando.set(false); },
      error: e => { this.linaje.set(null); this.error.set(mensajeError(e, 'No se pudo abrir el comprobante')); this.cargando.set(false); },
    });
  }

  private cargarReversaPendiente(entry: string): void {
    this.reversaProgramada.set(null);
    this.cierreApi.reversasPendientes(entry).subscribe({
      next: r => {
        const p = r[0];
        // Una respuesta tardía de otro comprobante no pisa el aviso de este.
        if (p && this.id() === entry) this.reversaProgramada.set({ id: p['id'], entry, fecha: p['fecha'], estado: p['estado'], error: p['error'] ?? null });
      },
      error: () => {},
    });
  }

  hashCorto(h: string | null | undefined): string {
    return h ? `${h.slice(0, 10)}…${h.slice(-6)}` : '—';
  }

  async copiarHash(h: string | null): Promise<void> {
    if (!h) return;
    try {
      await navigator.clipboard.writeText(h);
      this.copiado.set(true);
      setTimeout(() => this.copiado.set(false), 1500);
    } catch { /* sin permiso de portapapeles */ }
  }

  // ── Drill-down al panel lateral ────────────────────────────────────────────
  verCuenta(codigo: string): void {
    this.panel.abrir({ tipo: 'cuenta', codigo });
  }

  verMovimientos(codigo: string): void {
    const c = this.comp();
    if (!c) return;
    const p = Math.min(c.periodo, 12);
    this.panel.abrir({ tipo: 'movimientos', cuenta: codigo, anio: c.anio, desde: p, hasta: p, titulo: `Movimientos ${codigo} · ${MESES[p - 1]}` });
  }

  verTercero(id: string | null, nombre: string | null): void {
    if (id) this.panel.abrir({ tipo: 'tercero', id, titulo: nombre ?? 'Tercero' });
  }

  verParametro(clave: string): void {
    this.panel.abrir({ tipo: 'parametro', clave });
  }

  irA(id: string): void {
    this.router.navigate([RUTA, id]);
  }

  // ── Acciones ───────────────────────────────────────────────────────────────
  editar(): void {
    const c = this.comp();
    if (c) this.router.navigate([RUTA, c.id, 'editar']);
  }

  duplicar(): void {
    const c = this.comp();
    if (c) this.router.navigate([RUTA, 'nuevo'], { queryParams: { desde: c.id } });
  }

  imprimir(): void {
    this.panel.cerrar();
    setTimeout(() => window.print(), 50);
  }

  async contabilizar(): Promise<void> {
    const c = this.comp();
    if (!c || this.ocupado()) return;
    this.ocupado.set(true);
    try {
      const r = await firstValueFrom(this.api.contabilizar(c.id));
      this.cargar(c.id);
      void Swal.fire({ icon: 'success', title: `Contabilizado ${r.numero ?? ''}`, timer: 1800, showConfirmButton: false });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo contabilizar', text: mensajeError(e) });
    } finally {
      this.ocupado.set(false);
    }
  }

  /** Deja la reversa para una fecha futura: la contabiliza el trabajo diario, nunca antes. */
  async programarReversa(): Promise<void> {
    const c = this.comp();
    if (!c || this.ocupado() || this.soloLectura()) return;
    const r = await Swal.fire({
      titleText: `Programar reversa de ${c.numero ?? 'comprobante'}`, icon: 'question',
      html: `<label for="fin-rp-fecha" style="display:block;text-align:left;font-weight:700;font-size:12px;margin:0 0 4px">Fecha de la reversa</label>
        <input id="fin-rp-fecha" type="date" class="swal2-input" style="margin:0 0 12px;width:100%;box-sizing:border-box" value="${escapar(c.fecha.substring(0, 10))}">
        <label for="fin-rp-motivo" style="display:block;text-align:left;font-weight:700;font-size:12px;margin:0 0 4px">Motivo (queda en la bitácora)</label>
        <textarea id="fin-rp-motivo" class="swal2-textarea" style="margin:0;width:100%;box-sizing:border-box"></textarea>`,
      focusConfirm: false, showCancelButton: true, confirmButtonText: 'Programar', cancelButtonText: 'Cancelar',
      preConfirm: () => {
        const pop = Swal.getPopup();
        const fecha = (pop?.querySelector('#fin-rp-fecha') as HTMLInputElement | null)?.value ?? '';
        const motivo = (pop?.querySelector('#fin-rp-motivo') as HTMLTextAreaElement | null)?.value.trim() ?? '';
        if (!fecha || !motivo) { Swal.showValidationMessage('Indique la fecha y el motivo'); return false; }
        return { fecha, motivo };
      },
    });
    if (!r.isConfirmed || !r.value) return;
    const { fecha, motivo } = r.value as { fecha: string; motivo: string };
    this.ocupado.set(true);
    try {
      const s = await firstValueFrom(this.cierreApi.programarReversa(c.id, fecha, motivo));
      this.reversaProgramada.set({ id: s['id'], entry: c.id, fecha, estado: 'PENDIENTE', error: null });
      void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 3000, showConfirmButton: false, titleText: `Reversa programada para ${fechaCorta(fecha)}` });
    } catch (e) {
      void Swal.fire({ icon: 'warning', titleText: 'No se pudo programar la reversa', text: errorConCodigo(e) });
    } finally {
      this.ocupado.set(false);
    }
  }

  async cancelarReversaProgramada(): Promise<void> {
    const p = this.reversaProgramada();
    if (!p || this.ocupado() || this.soloLectura()) return;
    const r = await Swal.fire({ icon: 'warning', titleText: 'Cancelar la reversa programada', text: 'Queda omitida y se puede volver a programar.', showCancelButton: true, confirmButtonText: 'Cancelar la reversa', cancelButtonText: 'Volver' });
    if (!r.isConfirmed) return;
    this.ocupado.set(true);
    try {
      await firstValueFrom(this.cierreApi.cancelarReversa(p.id));
      this.reversaProgramada.set(null);
    } catch (e) {
      void Swal.fire({ icon: 'warning', titleText: 'No se pudo cancelar', text: errorConCodigo(e) });
    } finally {
      this.ocupado.set(false);
    }
  }

  async reversar(): Promise<void> {
    const c = this.comp();
    if (!c || this.ocupado()) return;
    const datos = await pedirReversa(c);
    if (!datos) return;
    this.ocupado.set(true);
    try {
      const r = await firstValueFrom(this.api.reversar(c.id, datos.motivo, datos.fecha));
      this.cargar(c.id);
      const v = await Swal.fire({
        icon: 'success', title: `Reversado con ${r.numero ?? 'un comprobante nuevo'}`,
        text: 'El original queda como reversado y enlazado a su reversión.',
        showCancelButton: true, confirmButtonText: 'Ver la reversión', cancelButtonText: 'Quedarme aquí',
      });
      if (v.isConfirmed) this.irA(r.id);
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo reversar', text: mensajeError(e) });
    } finally {
      this.ocupado.set(false);
    }
  }

  async descartar(): Promise<void> {
    const c = this.comp();
    if (!c || this.ocupado()) return;
    const r = await Swal.fire({
      icon: 'warning', titleText: 'Descartar este borrador',
      text: 'Queda marcado como descartado (se registra en la bitácora) y ya no se podrá contabilizar.',
      showCancelButton: true, confirmButtonText: 'Descartar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.ocupado.set(true);
    try {
      await firstValueFrom(this.api.descartar(c.id));
      this.router.navigate([RUTA]);
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo descartar', text: mensajeError(e) });
    } finally {
      this.ocupado.set(false);
    }
  }
}
