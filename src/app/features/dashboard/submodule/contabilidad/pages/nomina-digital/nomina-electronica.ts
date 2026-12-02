import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import Swal from 'sweetalert2';
import { catchError, of } from 'rxjs';
import { FinEscrituraDirective } from '../../components/escritura/fin-escritura.directive';

import { FincoreApi } from '../../core/fincore-api.service';
import { guardarArchivo } from '../../core/estado-api.service';
import { fechaCorta, fechaHora, hoyIso, pesos } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';
import { DetalleNe, DocumentoNe, ESTADO_NE, GeneracionNe, MesNe, mesAnterior, num } from './nomina-digital.models';

/**
 * Nómina electrónica por mes de pago: plazo de los 10 primeros días hábiles del mes siguiente, documentos por
 * trabajador, faltantes de las fuentes, emisión (número y CUNE), envío y notas de ajuste. Lo que pasa por el simulador
 * se rotula como simulado: nunca se presenta como aceptado por la DIAN.
 */
@Component({
  selector: 'app-fin-nomina-electronica',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FinEscrituraDirective, RouterLink, RouterLinkActive, MatIconModule, MatTooltipModule],
  templateUrl: './nomina-electronica.html',
  styleUrls: ['../../styles/fin-comun.css', './nomina-digital.css'],
})
export class NominaElectronica {
  private api = inject(FincoreApi);

  readonly mes = signal(mesAnterior());
  readonly datos = signal<MesNe | null>(null);
  readonly cargando = signal(false);
  readonly ocupado = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly generacion = signal<GeneracionNe | null>(null);
  readonly abierto = signal<string | null>(null);
  readonly detalle = signal<DetalleNe | null>(null);
  /** El XML firmado lleva salarios: el servidor solo lo entrega a administradores, y la pantalla solo les ofrece el botón. */
  readonly esAdmin = signal(false);
  readonly filtro = signal<'TODOS' | 'FALTANTES' | 'AJUSTE'>('TODOS');
  readonly resultado = signal<{ nivel: 'ok' | 'warn' | 'error'; texto: string } | null>(null);

  readonly ESTADO = ESTADO_NE;
  readonly pesos = pesos;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;

  /** Documentos con una nota de ajuste viva (ni anulada ni rechazada). */
  private readonly conNotaViva = computed(() => new Set((this.datos()?.documentos ?? [])
    .filter(x => x.predecesor_id && !['ANULADO', 'RECHAZADO'].includes(x.estado)).map(x => x.predecesor_id as string)));

  readonly documentos = computed(() => {
    const d = this.datos()?.documentos ?? [];
    switch (this.filtro()) {
      case 'FALTANTES': return d.filter(x => !this.historico(x) && x.faltantes.length);
      case 'AJUSTE': return d.filter(x => x.requiere_ajuste || x.tipo === 'AJUSTE');
      default: return d;
    }
  });
  readonly vigentes = computed(() => (this.datos()?.documentos ?? []).filter(d => d.vigente));
  readonly conFaltantes = computed(() => this.vigentes().filter(d => d.faltantes.length).length);
  readonly aceptados = computed(() => this.vigentes().filter(d => d.estado === 'ACEPTADO').length);
  readonly simulados = computed(() => this.vigentes().filter(d => d.estado === 'ACEPTADO_SIMULADO').length);
  readonly porAjustar = computed(() => this.vigentes().filter(d => d.requiere_ajuste).length);
  readonly faltantes = computed(() => Object.entries(this.datos()?.faltantes ?? {}).sort((a, b) => b[1] - a[1]));

  constructor() {
    this.cargar();
    // /estado es solo de administradores (403 a los demás): la sesión liviana dice quién opera.
    this.api.get<{ es_admin?: boolean }>('/plantillas/sesion').pipe(catchError(() => of(null))).subscribe(u => this.esAdmin.set(u?.es_admin === true));
  }

  cambiarMes(v: string): void {
    if (!/^\d{4}-\d{2}$/.test(v)) return;
    this.mes.set(v);
    this.datos.set(null);
    this.generacion.set(null);
    this.resultado.set(null);
    this.cerrar();
    this.cargar();
  }

  cargar(): void {
    const m = this.mes();
    this.cargando.set(true);
    this.error.set(null);
    this.api.get<MesNe>('/nomina/electronica', { mes: m }).subscribe({
      next: d => { if (m === this.mes()) { this.datos.set(d); this.cargando.set(false); } },
      error: e => { if (m === this.mes()) { this.error.set(mensajeError(e, 'No se pudo leer la nómina electrónica del mes')); this.cargando.set(false); } },
    });
  }

  generar(): void {
    const m = this.mes();
    this.ocupado.set('generar');
    this.api.post<GeneracionNe>('/nomina/electronica/generar', null, { mes: m }).subscribe({
      next: g => { this.ocupado.set(null); if (m === this.mes()) { this.generacion.set(g); this.cargar(); } },
      error: e => { this.ocupado.set(null); this.avisar(e); },
    });
  }

  alternar(d: DocumentoNe): void {
    if (this.abierto() === d.id) { this.cerrar(); return; }
    this.abierto.set(d.id);
    this.detalle.set(null);
    this.api.get<DetalleNe>(`/nomina/electronica/documentos/${d.id}`).subscribe({
      next: x => { if (this.abierto() === d.id) this.detalle.set(x); },
      error: e => { if (this.abierto() === d.id) this.cerrar(); this.avisar(e); },
    });
  }

  cerrar(): void {
    this.abierto.set(null);
    this.detalle.set(null);
  }

  emitir(d: DocumentoNe): void {
    this.accion(d, 'emitir', `/nomina/electronica/documentos/${d.id}/emitir`);
  }

  async enviar(d: DocumentoNe): Promise<void> {
    // El plazo de una nota corre desde que se conoce el error: lo calcula el servidor, no la ventana de este mes.
    if (d.estado === 'LISTO' && d.tipo !== 'AJUSTE' && this.ventanaCerrada()) {
      const r = await Swal.fire({
        title: 'Fuera del plazo',
        text: `El plazo de este mes venció el ${this.fecha(this.datos()?.ventana.fin)}. El envío queda marcado como fuera de plazo.`,
        showCancelButton: true, confirmButtonText: 'Enviar', cancelButtonText: 'Cancelar',
      });
      if (!r.isConfirmed) return;
    }
    this.accion(d, 'enviar', `/nomina/electronica/documentos/${d.id}/enviar`);
  }

  consultar(d: DocumentoNe): void {
    this.accion(d, 'consultar', `/nomina/electronica/documentos/${d.id}/consultar`);
  }

  async nota(d: DocumentoNe, tipo: 'REEMPLAZAR' | 'ELIMINAR'): Promise<void> {
    const r = await Swal.fire({
      title: tipo === 'REEMPLAZAR' ? 'Nota de reemplazo' : 'Nota de eliminación',
      text: tipo === 'REEMPLAZAR'
        ? `Se arma un documento nuevo con los valores actuales de la liquidación para ${d.empleado_nombre ?? d.empleado_numero}. El número ${d.numero} no se reutiliza.`
        : `El documento ${d.numero} queda eliminado. Úselo solo si se transmitió por error.`,
      input: 'text',
      inputLabel: 'Motivo',
      inputValidator: v => (!v || !v.trim() ? 'Indique el motivo' : null),
      showCancelButton: true,
      confirmButtonText: 'Crear nota',
      cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.ocupado.set(d.id + ':nota');
    this.api.post<DetalleNe>(`/nomina/electronica/documentos/${d.id}/nota`, { tipo, motivo: r.value }).subscribe({
      next: () => {
        this.ocupado.set(null);
        this.resultado.set({ nivel: 'ok', texto: `Nota de ${tipo === 'REEMPLAZAR' ? 'reemplazo' : 'eliminación'} creada: aparece abajo como nota en curso. Emítala y envíela.` });
        this.cargar();
      },
      error: e => { this.ocupado.set(null); this.avisar(e); },
    });
  }

  async anularNota(d: DocumentoNe): Promise<void> {
    const r = await Swal.fire({
      title: 'Anular la nota',
      text: `${d.estado === 'RECHAZADO' ? 'La nota fue rechazada' : 'La nota no se ha enviado'}. Al anularla, el documento queda libre para crear otra.`,
      input: 'text', inputLabel: 'Motivo',
      inputValidator: v => (!v || !v.trim() ? 'Indique el motivo' : null),
      showCancelButton: true, confirmButtonText: 'Anular', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.accion(d, 'anular', `/nomina/electronica/documentos/${d.id}/anular`, { motivo: r.value });
  }

  private accion(d: DocumentoNe, que: string, ruta: string, cuerpo: unknown = null): void {
    this.ocupado.set(d.id + ':' + que);
    this.api.post<DetalleNe>(ruta, cuerpo).subscribe({
      next: x => {
        this.ocupado.set(null);
        if (this.abierto() === d.id) this.detalle.set(x);
        const ident = x.empleado_nombre ?? x.empleado_numero;
        if (que === 'emitir') this.resultado.set({ nivel: 'ok', texto: `${ident}: emitido con el número ${x.numero}.` });
        else if (que === 'anular') this.resultado.set({ nivel: 'ok', texto: `${ident}: nota anulada.` });
        else this.resultado.set({
          nivel: x.estado === 'ACEPTADO' ? 'ok' : x.estado === 'RECHAZADO' ? 'error' : 'warn',
          texto: `${ident}: ${ESTADO_NE[x.estado]?.texto ?? x.estado}${x.respuesta?.mensajes?.length ? ' · ' + x.respuesta.mensajes.join(' · ') : ''}`,
        });
        this.cargar();
      },
      error: e => { this.ocupado.set(null); this.avisar(e); },
    });
  }

  /** El soporte del documento: el XML firmado que guardó el transporte por donde salió. */
  descargarSoporte(d: DetalleNe): void {
    this.ocupado.set(d.id + ':soporte');
    this.api.descargar(`/nomina/electronica/documentos/${d.id}/xml-firmado`).subscribe({
      next: b => {
        this.ocupado.set(null);
        guardarArchivo(b, `nomina-electronica-${d.numero ?? d.id}-firmado.xml`);
      },
      error: async e => {
        this.ocupado.set(null);
        // Con responseType blob el error también llega como Blob: se lee para mostrar el mensaje del servidor.
        const cuerpo = (e as { error?: unknown }).error;
        if (cuerpo instanceof Blob) {
          try { this.avisar({ status: (e as { status?: number }).status, error: JSON.parse(await cuerpo.text()) }); return; } catch { /* sin JSON */ }
        }
        this.avisar(e);
      },
    });
  }

  private avisar(e: unknown): void {
    Swal.fire({ icon: 'warning', title: 'No se pudo', text: mensajeError(e) });
  }

  /**
   * El documento se emite con el mes de pago cerrado. Una nota de reemplazo refresca sus faltantes al emitir. Uno emitido que no se ha
   * enviado se puede volver a emitir con el mismo número: el servidor lo pide si cambió el PIN del software o la especificación.
   */
  puedeEmitir(d: DocumentoNe): boolean {
    const emitible = d.estado === 'BORRADOR' || (d.estado === 'RECHAZADO' && d.tipo === 'INDIVIDUAL') || this.reemitible(d);
    return emitible && this.mes() < hoyIso().substring(0, 7) && (d.tipo_nota === 'REEMPLAZAR' || !d.faltantes.length);
  }

  reemitible(d: DocumentoNe): boolean {
    return d.estado === 'LISTO' || d.estado === 'PENDIENTE_VALIDACION';
  }

  puedeAnular(d: DocumentoNe): boolean {
    return d.tipo === 'AJUSTE' && ['BORRADOR', 'PENDIENTE_VALIDACION', 'LISTO', 'RECHAZADO'].includes(d.estado);
  }

  /** Sin plantilla XML aprobada y sin transporte real, solo el simulador recibe documentos. */
  xmlPendiente(): boolean {
    const p = this.datos()?.configuracion.plantillas;
    return !!p && Object.values(p).some(x => !x.usable);
  }

  puedeEnviar(d: DocumentoNe): boolean {
    if (this.datos()?.configuracion.modo !== 'SIMULADO') return false;
    return d.estado === 'LISTO' || d.estado === 'PENDIENTE_VALIDACION';
  }

  /** ENVIANDO incluido: si el envío se cayó, consultar lo recupera por CUNE (el servidor pide esperar si sigue en curso). */
  puedeConsultar(d: DocumentoNe): boolean {
    return d.estado === 'ENVIADO' || d.estado === 'ENVIANDO';
  }

  puedeAjustar(d: DocumentoNe): boolean {
    const modo = this.datos()?.configuracion.modo;
    const esperado = modo === 'SIMULADO' ? 'ACEPTADO_SIMULADO' : 'ACEPTADO';
    return d.vigente && d.estado === esperado && d.tipo_nota !== 'ELIMINAR' && !this.conNotaViva().has(d.id);
  }

  private ventanaCerrada(): boolean {
    return this.datos()?.ventana.estado === 'VENCIDA';
  }

  /** Documento fuera de uso: lo reemplazó una nota, se anuló o era de una simulación. */
  historico(d: DocumentoNe): boolean {
    return ['REEMPLAZADO', 'ELIMINADO', 'ANULADO', 'RETIRADO_SIMULACION'].includes(d.estado);
  }

  notaEnCurso(d: DocumentoNe): boolean {
    return d.tipo === 'AJUSTE' && !d.vigente && ['BORRADOR', 'PENDIENTE_VALIDACION', 'LISTO', 'ENVIANDO', 'ENVIADO'].includes(d.estado);
  }

  /** CUNE calculado con el PIN de pruebas del simulador. */
  cunePrueba(d: DetalleNe): boolean {
    return d.modo_emision === 'SIMULADO';
  }

  ventanaChip(): string {
    const e = this.datos()?.ventana.estado;
    return e === 'ABIERTA' ? 'fin-chip fin-chip--ok' : e === 'VENCIDA' ? 'fin-chip fin-chip--danger' : 'fin-chip fin-chip--info';
  }

  ventanaTexto(): string {
    const v = this.datos()?.ventana;
    if (!v) return '';
    if (v.estado === 'SIN_REGLA') return 'Sin regla de plazo';
    if (v.estado === 'ANTES') return `Abre el ${this.fecha(v.inicio)}`;
    if (v.estado === 'VENCIDA') return `Venció el ${this.fecha(v.fin)}`;
    return `Abierta · vence el ${this.fecha(v.fin)}`;
  }

  n(v: unknown): number { return num(v); }

  doc(d: DocumentoNe): string {
    return d.tipo === 'AJUSTE' ? (d.tipo_nota === 'ELIMINAR' ? 'Nota de eliminación' : 'Nota de reemplazo') : 'Individual';
  }

  sinFecha(g: GeneracionNe): string { return g.liquidaciones_sin_fecha_pago.map(x => x.run_id).join(', '); }

  liquidacionesDe(d: DetalleNe): string { return (d.contenido?.liquidaciones ?? []).map(l => l.run_id).join(', '); }

  fechasPagoDe(d: DetalleNe): string { return (d.contenido?.periodo?.fechas_pago ?? []).map(f => this.fecha(f)).join(', '); }
}
