import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';

import { leerErrorApi } from '../../autorizaciones/utiles/errores';
import { SoloAdministra } from '../../compartido/solo-administra/solo-administra';
import { SaldosApi } from '../servicios/saldos-api';
import { ActualizacionSaldos } from './actualizacion-saldos/actualizacion-saldos';
import { BaseSaldos } from './base-saldos/base-saldos';
import { CargaRetirados } from './carga-retirados/carga-retirados';
import { HistorialCargas } from './historial-cargas/historial-cargas';

export type PestanaCargas = 'saldos' | 'retirados' | 'base' | 'historial';

const PESTANAS: ReadonlyArray<{ id: PestanaCargas; etiqueta: string; icono: string }> = [
  { id: 'saldos', etiqueta: 'Actualizar saldos', icono: 'compare_arrows' },
  { id: 'retirados', etiqueta: 'Cargar retirados', icono: 'person_off' },
  { id: 'base', etiqueta: 'Descargar base de saldos', icono: 'table_chart' },
  { id: 'historial', etiqueta: 'Cargas hechas', icono: 'history' },
];

/**
 * Cargas masivas de tesorería (requisitos T-CARGA-1/2/3 y T-SALDOS-EXPORT), en una pantalla con
 * cuatro tareas:
 *  - Actualizar saldos: la plantilla nueva, por Excel o digitada aquí, con previsualización del cruce.
 *  - Cargar retirados (13-nov): la plantilla de personas que se retiraron, con la deuda de cada una antes de
 *    confirmar. Reemplaza a «Actualizar estados» (inactivar por lista), cuya carpeta se conserva sin uso.
 *  - Descargar la base de saldos, para cruzarla con nómina.
 *  - Las cargas hechas, con el antes y el después.
 *
 * «Insertar empleados (masivo)» ya no está aquí (T-CARGA-1): el personal sale de contratación. La
 * pantalla anterior (`/dashboard/treasury/upload-treasury`) sigue viva y no se toca.
 *
 * Lo de saldos es de quien administra tesorería: si el servidor responde 403 se dice arriba, una vez.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-cargas-masivas',
  standalone: true,
  imports: [RouterLink, MatIconModule, SoloAdministra, ActualizacionSaldos, CargaRetirados, BaseSaldos, HistorialCargas],
  templateUrl: './cargas-masivas.html',
  styleUrls: [
    '../../../treasury/styles/tesoreria-comun.css',
    '../../compartido/estilos/estructura.css',
    './cargas-masivas.css',
  ],
})
export class CargasMasivas {

  private readonly api = inject(SaldosApi);

  readonly pestanas = PESTANAS;
  readonly pestana = signal<PestanaCargas>('saldos');
  /** El servidor negó el acceso a los saldos (403). */
  readonly sinPermiso = signal(false);
  /**
   * «Cargar retirados» nace la primera vez que se abre (así no consulta nada a quien no la usa) y después
   * se conserva oculta al cambiar de pestaña: no se pierde una revisión a medias.
   */
  readonly retiradosAbierta = signal(false);

  constructor() {
    // Una consulta mínima al entrar dice si la persona administra tesorería, antes de que suba un archivo.
    // Sin mini tablero (D1, 16-nov): ya no se piden sus cifras (última carga, retirados con saldo).
    this.api.cargas(0, 1).subscribe({
      error: (e: unknown) => {
        if (leerErrorApi(e).sinPermiso) this.sinPermiso.set(true);
      },
    });
  }

  abrir(pestana: PestanaCargas): void {
    this.pestana.set(pestana);
    if (pestana === 'retirados') this.retiradosAbierta.set(true);
  }

  /** Flechas izquierda/derecha entre pestañas, como en cualquier barra de pestañas. */
  alTeclear(evento: KeyboardEvent): void {
    if (evento.key !== 'ArrowRight' && evento.key !== 'ArrowLeft') return;
    const actual = PESTANAS.findIndex(p => p.id === this.pestana());
    const paso = evento.key === 'ArrowRight' ? 1 : -1;
    const destino = PESTANAS[(actual + paso + PESTANAS.length) % PESTANAS.length];
    this.abrir(destino.id);
    evento.preventDefault();
    const boton = (evento.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>(`#cm-pestana-${destino.id}`);
    boton?.focus();
  }
}
