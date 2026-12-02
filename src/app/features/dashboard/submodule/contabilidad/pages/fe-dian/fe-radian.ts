import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription } from 'rxjs';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { mensajeError } from '../comprobantes/comprobante-util';
import { FeNavegacion } from './fe-navegacion';
import { EVENTOS_RADIAN, fechaHora, tonoResultado } from './fe-dian-comun';

// Filas de la API sin tipar: la plantilla las lee por nombre de columna.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Fila = any;

/**
 * Eventos RADIAN que emite la empresa [FE-21][FE-25]: como comprador (030, 031, 032, 033 sobre facturas de compra) y
 * como vendedor (034 tácita programada), y los del comprador sincronizados desde el canal. Cada uno es un
 * ApplicationResponse firmado con su CUDE; se ve su estado ante el canal y su XML.
 */
@Component({
  selector: 'app-fe-radian',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, FeNavegacion],
  templateUrl: './fe-radian.html',
  styleUrls: ['../../styles/fin-comun.css', './fe-dian.css'],
})
export class FeRadian {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  readonly fechaHora = fechaHora;
  readonly nombre = (c: string) => EVENTOS_RADIAN[c] ?? c;
  readonly tono = (estado: string) => estado === 'RECIBIDO' ? 'info' : tonoResultado(estado === 'ACEPTADO' ? 'ACEPTADO' : estado === 'RECHAZADO' ? 'RECHAZADO'
      : estado === 'FALLIDO' ? 'ERROR_CONFIG' : 'NO_DISPONIBLE');

  readonly rol = signal<string>('');
  readonly estado = signal<string>('');
  readonly eventos = signal<Fila[]>([]);
  readonly seleccion = signal<Fila | null>(null);
  /** Correos del evento al emisor de la factura (§9.2): solo los 030–033 del comprador. */
  readonly entregas = signal<Fila[]>([]);
  readonly seEntrega = (e: Fila | null) => !!e && e['rol'] === 'COMPRADOR' && ['030', '031', '032', '033'].includes(e['codigo']);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);
  private peticion?: Subscription;

  readonly conteo = computed(() => {
    const m: Record<string, number> = {};
    for (const e of this.eventos()) m[e['estado']] = (m[e['estado']] ?? 0) + 1;
    return Object.entries(m).map(([estado, n]) => ({ estado, n }));
  });

  constructor() {
    effect(() => {
      this.ctx.empresaId();
      this.rol();
      this.estado();
      untracked(() => this.cargar());
    });
    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());
  }

  cargar(): void {
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.peticion = this.api.get<Fila[]>('/facturacion/radian/eventos', { rol: this.rol(), estado: this.estado(), limite: 300 }).subscribe({
      next: r => { this.eventos.set(r); this.cargando.set(false); },
      error: e => { this.error.set(mensajeError(e, 'No se pudieron cargar los eventos RADIAN')); this.cargando.set(false); },
    });
  }

  ver(e: Fila): void {
    this.entregas.set([]);
    this.api.get<Fila>(`/facturacion/radian/eventos/${e['id']}`).subscribe({
      next: d => { this.seleccion.set(d); if (this.seEntrega(d)) this.cargarEntregas(d); },
      error: err => this.error.set(mensajeError(err, 'No se pudo abrir el evento')),
    });
  }

  cargarEntregas(e: Fila): void {
    this.api.get<Fila[]>(`/facturacion/radian/eventos/${e['id']}/entregas`).subscribe({
      next: r => this.entregas.set(r),
      error: err => this.error.set(mensajeError(err, 'No se pudieron cargar los envíos del evento')),
    });
  }

  /** Envía (o reenvía) el evento al emisor de la factura: a su buzón registrado ante la DIAN, o al correo que se escriba. */
  enviarAlEmisor(e: Fila): void {
    const destino = prompt('Correo del destinatario. Déjelo vacío para usar el buzón que el emisor registró ante la DIAN (o el de su tercero).', '');
    if (destino === null) return;
    this.api.post<Fila>(`/facturacion/radian/eventos/${e['id']}/enviar-emisor`, destino.trim() ? { destinatario: destino.trim() } : null).subscribe({
      next: r => {
        this.aviso.set(r['estado'] === 'SIN_DESTINATARIO' ? 'El emisor no tiene buzón registrado ni correo: no se envió'
            : `Evento ${r['estado'] === 'FALLIDO' ? 'sin enviar: ' + (r['ultimo_error'] ?? '') : 'enviado a ' + r['destinatario']}`);
        this.cargarEntregas(e);
      },
      error: err => this.error.set(mensajeError(err, 'No se pudo enviar el evento')),
    });
  }

  descargarXml(e: Fila): void {
    this.api.descargar(`/facturacion/radian/eventos/${e['id']}/xml`).subscribe(b => {
      const url = URL.createObjectURL(b);
      const a = document.createElement('a');
      a.href = url;
      a.download = `evento-${e['codigo']}-${e['numero'] ?? e['id']}.xml`;
      a.click();
      URL.revokeObjectURL(url);
    });
  }

  ejecutarTacita(): void {
    if (!confirm('Se programará la aceptación tácita (evento 034) de las facturas vencidas. El 034 se transmite a la DIAN como manifestación'
        + ' bajo la gravedad del juramento y no se puede deshacer. ¿Continuar?')) return;
    this.api.post<{ trabajos: string[] }>('/facturacion/radian/tacita/ejecutar', null).subscribe({
      next: r => { this.aviso.set(`${r.trabajos.length} aceptación(es) tácita(s) programada(s)`); this.cargar(); },
      error: e => this.error.set(mensajeError(e, 'No se pudo ejecutar la aceptación tácita')),
    });
  }

  liberarTacita(e: Fila): void {
    const motivo = prompt('¿Qué se revisó antes de volver a jurar el 034?');
    if (!motivo) return;
    this.api.post<Fila>(`/facturacion/radian/eventos/${e['id']}/permitir-tacita`, { motivo }).subscribe({
      next: d => { this.seleccion.set(d); this.aviso.set('El 034 se reemitirá en la próxima aceptación tácita'); this.cargar(); },
      error: err => this.error.set(mensajeError(err, 'No se pudo autorizar la reemisión')),
    });
  }

  abrirOrigen(e: Fila): void {
    if (e['document_id']) void this.router.navigate(['/dashboard/contabilidad', 'facturacion', 'documentos', e['document_id']]);
    else if (e['purchase_invoice_id']) void this.router.navigate(['/dashboard/contabilidad', 'compras'], { queryParams: { id: e['purchase_invoice_id'] } });
  }
}
