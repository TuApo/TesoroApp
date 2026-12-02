import { ChangeDetectionStrategy, Component, HostListener, signal, viewChild } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';

import { avisarAntesDeSalir } from '../utiles/guardas';
import { RUTA_VALIDAR } from '../validar-comprobante/enlace-comprobante';
import { BaseQuincenaProgramados } from './base-quincena/base-quincena';
import { EstudioProgramado } from './estudio/estudio-programado';
import { SolicitarProgramado } from './solicitar/solicitar-programado';

export type PestanaProgramado = 'solicitar' | 'estudio' | 'base';

/**
 * Préstamo programado (pantalla nueva): el préstamo que no se entrega en el mostrador sino que
 * se solicita, se estudia y se paga por nómina en una quincena.
 *
 *  - «Solicitar»: monto y cuotas con los máximos que diga el servidor; queda EN ESTUDIO y
 *    muestra el dictamen de las reglas.
 *  - «Estudio»: aprobar (con quincena de pago), negar o anular. Solo quien administra tesorería;
 *    si el servidor responde 403, la pestaña lo explica.
 *  - «Base de quincena»: los aprobados de la quincena elegida, sus totales, el Excel para nómina
 *    y marcar los que ya se pagaron.
 *
 * «Solicitar» se queda montada aunque se mire otra pestaña, para no perder lo digitado; las
 * otras dos se montan al entrar y así siempre muestran datos recién pedidos.
 *
 * Con un envío en vuelo (o uno sin respuesta clara que aún no se ha resuelto) en cualquier pestaña
 * no se cambia de pestaña ni se sale de la pantalla (`enVuelo`, que consulta la guarda de la ruta),
 * y recargar o cerrar la pestaña del navegador hace que el navegador pregunte antes: su resultado
 * tiene que verse.
 *
 * Las pantallas viejas (`/dashboard/money-loan/**`) siguen vivas y no se tocan.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-prestamo-programado',
  standalone: true,
  imports: [MatIconModule, RouterLink, SolicitarProgramado, EstudioProgramado, BaseQuincenaProgramados],
  templateUrl: './prestamo-programado.html',
  styleUrls: [
    '../../../treasury/styles/tesoreria-comun.css',
    '../estilos/autorizaciones.css',
    './prestamo-programado.css',
  ],
})
export class PrestamoProgramado {

  private readonly pestanaSolicitar = viewChild(SolicitarProgramado);
  private readonly pestanaEstudio = viewChild(EstudioProgramado);
  private readonly pestanaBase = viewChild(BaseQuincenaProgramados);

  readonly pestanas: { id: PestanaProgramado; texto: string; icono: string }[] = [
    { id: 'solicitar', texto: 'Solicitar', icono: 'edit_note' },
    { id: 'estudio', texto: 'Estudio', icono: 'fact_check' },
    { id: 'base', texto: 'Base de quincena', icono: 'event_available' },
  ];

  readonly pestana = signal<PestanaProgramado>('solicitar');
  /** «Validar comprobante» (D4): pantalla de solo lectura para comparar una libranza con el sistema. */
  readonly rutaValidar = RUTA_VALIDAR;

  /** Alguna pestaña montada tiene un envío sin terminar o sin resolver (lo consulta la guarda de la ruta). */
  enVuelo(): boolean {
    return (this.pestanaSolicitar()?.enVuelo() ?? false)
      || (this.pestanaEstudio()?.enVuelo() ?? false)
      || (this.pestanaBase()?.enVuelo() ?? false);
  }

  /** Recargar o cerrar la pestaña del navegador con un envío en vuelo o sin resolver: el navegador pregunta antes. */
  @HostListener('window:beforeunload', ['$event'])
  alSalirDeLaPagina(evento: BeforeUnloadEvent): void {
    avisarAntesDeSalir(evento, this.enVuelo());
  }

  elegir(pestana: PestanaProgramado): void {
    // Con un envío en vuelo no se cambia de pestaña: hay que ver su resultado.
    if (this.pestana() === pestana || this.enVuelo()) return;
    this.pestana.set(pestana);
  }

  /** Flechas, Inicio y Fin mueven entre pestañas, como en cualquier barra de pestañas. */
  alTeclear(evento: KeyboardEvent): void {
    const orden = this.pestanas.map(p => p.id);
    const actual = orden.indexOf(this.pestana());
    let destino = actual;
    switch (evento.key) {
      case 'ArrowRight': destino = (actual + 1) % orden.length; break;
      case 'ArrowLeft': destino = (actual - 1 + orden.length) % orden.length; break;
      case 'Home': destino = 0; break;
      case 'End': destino = orden.length - 1; break;
      default: return;
    }
    evento.preventDefault();
    if (this.enVuelo()) return;
    this.pestana.set(orden[destino]);
    const barra = evento.currentTarget as HTMLElement | null;
    // El foco sigue a la pestaña elegida (queda con tabindex 0 tras el repintado).
    queueMicrotask(() => barra?.querySelector<HTMLElement>(`#pp-pestana-${orden[destino]}`)?.focus());
  }
}
