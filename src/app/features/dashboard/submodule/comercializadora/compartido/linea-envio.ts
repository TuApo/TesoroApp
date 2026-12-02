import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

import { EnvioMercado, NivelStock } from '../servicios/mercados-api';
import { fechaHora } from '../utiles/formato';
import { haceCuanto, quienCorto } from '../utiles/tiempo';

/** Cómo va un envío después de recibido: cuánto se ha vendido de lo que llevó y cómo están esas existencias hoy. */
export interface SeguimientoEnvio {
  /** Unidades de los artículos del envío vendidas en la oficina desde que se recibió. */
  vendidas: number;
  /** El peor nivel de hoy entre los artículos del envío en esa oficina (null = no se sabe). */
  nivel: NivelStock | null;
}

type EstadoPaso = 'hecho' | 'actual' | 'pendiente' | 'aviso' | 'malo' | 'cortado';

interface Paso {
  titulo: string;
  detalle: string;
  cuando: string;
  title: string;
  icono: string;
  estado: EstadoPaso;
}

/**
 * Línea de tiempo de un envío de mercados, en cuatro tramos que son el circuito real:
 * enviado → recibido con acta → vendiendo → existencias de hoy (con existencias / por agotarse / agotado).
 * Lo de los dos últimos tramos lo calcula quien la usa (con el kardex y el tablero de la oficina); si no lo sabe,
 * esos tramos quedan pendientes. Un envío anulado corta la línea en el segundo tramo.
 */
@Component({
  selector: 'app-comer-linea-envio',
  standalone: true,
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol class="le" [attr.aria-label]="'Seguimiento del envío ' + envio().numero">
      @for (p of pasos(); track p.titulo; let i = $index) {
        <li class="le-paso" [class]="'le-paso ' + p.estado" [attr.title]="p.title || null">
          <span class="le-punto" aria-hidden="true"><mat-icon>{{ p.icono }}</mat-icon></span>
          <span class="le-texto">
            <b>{{ p.titulo }}</b>
            @if (p.detalle) { <span>{{ p.detalle }}</span> }
            @if (p.cuando) { <span class="le-cuando">{{ p.cuando }}</span> }
          </span>
        </li>
      }
    </ol>
  `,
  styles: [`
    :host { display: block; container-type: inline-size; }
    .le { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0; }
    .le-paso { position: relative; display: flex; flex-direction: column; gap: 6px; padding-right: 8px; min-width: 0; }
    /* El riel entre puntos. */
    .le-paso::after {
      content: ''; position: absolute; top: 13px; left: 30px; right: 4px; height: 2px; border-radius: 2px;
      background: var(--border-strong, var(--border));
    }
    .le-paso:last-child::after { display: none; }
    .le-paso.hecho::after { background: var(--tsr-verde, #0b6b58); }
    .le-punto {
      width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; position: relative; z-index: 1;
      background: var(--surface-2); color: var(--muted); border: 2px solid var(--border-strong, var(--border));
    }
    .le-punto mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .hecho .le-punto { background: var(--tsr-verde, #0b6b58); border-color: var(--tsr-verde, #0b6b58); color: #fff; }
    .actual .le-punto { background: var(--surface); border-color: var(--info-fg); color: var(--info-fg); box-shadow: 0 0 0 4px var(--info-bg); }
    .aviso .le-punto { background: var(--warn-bg); border-color: #c98a1b; color: var(--warn-fg); }
    .malo .le-punto { background: var(--danger-bg); border-color: var(--danger-fg); color: var(--danger-fg); }
    .cortado .le-punto { background: var(--surface-3); border-style: dashed; color: var(--muted); }
    .pendiente .le-texto { opacity: .62; }
    .le-texto { display: flex; flex-direction: column; gap: 1px; font-size: 12.5px; line-height: 1.35; min-width: 0; }
    .le-texto b { font-size: 13px; font-weight: 700; color: var(--text); }
    .le-texto span { color: var(--text-2, var(--muted)); overflow-wrap: anywhere; }
    .le-texto .le-cuando { color: var(--muted); font-size: 11.5px; }
    .aviso .le-texto b { color: var(--warn-fg); }
    .malo .le-texto b { color: var(--danger-fg); }
    @media (prefers-reduced-motion: no-preference) {
      .actual .le-punto { animation: le-late 2.4s ease-in-out infinite; }
      @keyframes le-late { 50% { box-shadow: 0 0 0 7px var(--info-bg); } }
    }
    /* Angosto (celular, panel lateral): en vertical, con el riel a la izquierda. */
    @container (max-width: 520px) {
      .le { grid-template-columns: 1fr; gap: 10px; }
      .le-paso { flex-direction: row; align-items: flex-start; gap: 10px; padding: 0; }
      .le-paso::after { top: 30px; bottom: -10px; left: 13px; right: auto; width: 2px; height: auto; }
      .le-texto { padding-top: 4px; }
    }
  `],
})
export class LineaEnvio {
  readonly envio = input.required<EnvioMercado>();
  readonly seguimiento = input<SeguimientoEnvio | null>(null);

  readonly pasos = computed<Paso[]>(() => {
    const e = this.envio();
    const s = this.seguimiento();
    const enviado: Paso = {
      titulo: 'Enviado', icono: 'local_shipping', estado: 'hecho',
      detalle: `${e.total_unidades} unidades${e.enviado_por ? ' · ' + quienCorto(e.enviado_por) : ''}`,
      cuando: haceCuanto(e.enviado_en), title: fechaHora(e.enviado_en),
    };
    if (e.estado === 'ANULADO') {
      return [enviado,
        { titulo: 'Anulado', icono: 'block', estado: 'cortado', detalle: e.motivo_anulacion ?? '', cuando: haceCuanto(e.anulado_en), title: fechaHora(e.anulado_en) },
        { titulo: 'Vendiendo', icono: 'point_of_sale', estado: 'pendiente', detalle: 'No aplica', cuando: '', title: '' },
        { titulo: 'Existencias', icono: 'inventory', estado: 'pendiente', detalle: 'No aplica', cuando: '', title: '' }];
    }
    if (e.estado === 'DEVUELTO') {
      return [enviado,
        { titulo: 'Devuelto', icono: 'assignment_return', estado: 'cortado', detalle: e.motivo_devolucion ?? 'La oficina lo devolvió',
          cuando: haceCuanto(e.devuelto_en ?? null), title: fechaHora(e.devuelto_en ?? null) },
        { titulo: 'Vendiendo', icono: 'point_of_sale', estado: 'pendiente', detalle: 'No aplica', cuando: '', title: '' },
        { titulo: 'Existencias', icono: 'inventory', estado: 'pendiente', detalle: 'No aplica', cuando: '', title: '' }];
    }
    if (e.estado === 'EN_CAMINO') {
      return [enviado,
        { titulo: 'En camino', icono: 'schedule', estado: 'actual', detalle: 'Falta el acta de la oficina', cuando: '', title: '' },
        { titulo: 'Vendiendo', icono: 'point_of_sale', estado: 'pendiente', detalle: 'Después de recibir', cuando: '', title: '' },
        { titulo: 'Existencias', icono: 'inventory', estado: 'pendiente', detalle: '', cuando: '', title: '' }];
    }
    const novedad = e.estado === 'RECIBIDO_CON_NOVEDAD';
    const recibido: Paso = {
      titulo: novedad ? 'Recibido con novedad' : 'Recibido', icono: novedad ? 'report' : 'task_alt', estado: novedad ? 'aviso' : 'hecho',
      detalle: `Acta ${e.acta_numero ?? ''}${e.recibido_por ? ' · ' + quienCorto(e.recibido_por) : ''}`
        + (e.firma === 'TRAZO' ? ' · firmó' : e.firma === 'APROBACION' ? ' · aprobó' : ''),
      cuando: haceCuanto(e.recibido_en), title: fechaHora(e.recibido_en),
    };
    const vendidas = s?.vendidas ?? 0;
    const vendiendo: Paso = s
      ? { titulo: 'Vendiendo', icono: 'point_of_sale', estado: vendidas > 0 ? 'hecho' : 'actual',
          detalle: vendidas > 0 ? `${vendidas} ${vendidas === 1 ? 'vendida' : 'vendidas'} desde la recepción` : 'Aún sin ventas', cuando: '', title: '' }
      : { titulo: 'Vendiendo', icono: 'point_of_sale', estado: 'pendiente', detalle: '', cuando: '', title: '' };
    let existencias: Paso = { titulo: 'Existencias', icono: 'inventory', estado: 'pendiente', detalle: '', cuando: '', title: '' };
    switch (s?.nivel) {
      case 'AGOTADO': existencias = { ...existencias, titulo: 'Agotado', icono: 'remove_shopping_cart', estado: 'malo', detalle: 'Hay que reponer' }; break;
      case 'MINIMO': existencias = { ...existencias, titulo: 'Por agotarse', icono: 'production_quantity_limits', estado: 'aviso', detalle: 'Llegó al mínimo' }; break;
      case 'OK': existencias = { ...existencias, titulo: 'Con existencias', icono: 'inventory', estado: 'hecho', detalle: 'Por encima del mínimo' }; break;
      default: break;
    }
    return [enviado, recibido, vendiendo, existencias];
  });
}
