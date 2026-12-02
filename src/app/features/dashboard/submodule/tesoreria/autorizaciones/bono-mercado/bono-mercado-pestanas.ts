import { ChangeDetectionStrategy, Component, HostListener, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';

import { EjecucionBonos } from '../ejecucion-bonos/ejecucion-bonos';
import { RUTA_AUTORIZACIONES } from '../utiles/rutas';
import { avisarAntesDeSalir } from '../utiles/guardas';
import { RUTA_VALIDAR } from '../validar-comprobante/enlace-comprobante';
import { BonoMercado } from './bono-mercado';

export type PestanaBonoMercado = 'autorizar' | 'ejecucion';

const RUTAS: Record<PestanaBonoMercado, string> = {
  autorizar: `${RUTA_AUTORIZACIONES}/bono-mercado`,
  ejecucion: `${RUTA_AUTORIZACIONES}/bono-mercado/ejecucion`,
};

/**
 * La pantalla «Bono de mercado» del menú, con sus dos pestañas: **Autorizar** y **Ejecución de
 * bonos** (que ya no es una entrada aparte del menú).
 *
 * La pestaña activa va en la URL (`…/bono-mercado` y `…/bono-mercado/ejecucion`): hay enlace
 * directo, el botón atrás funciona y el permiso del menú es el de esta pantalla. Las dos pestañas
 * quedan montadas una vez visitadas, para que cambiar de una a otra no borre lo que hay a medias.
 * Sin mini tablero (decisión D1 del 16-nov): es una vista de cajeras y esas cifras no les competen;
 * el tablero queda solo en Inicio e Informes.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-bono-mercado-pestanas',
  standalone: true,
  imports: [MatIconModule, RouterLink, BonoMercado, EjecucionBonos],
  templateUrl: './bono-mercado-pestanas.html',
  styleUrls: [
    '../../../treasury/styles/tesoreria-comun.css',
    '../estilos/autorizaciones.css',
    './bono-mercado-pestanas.css',
  ],
})
export class BonoMercadoPestanas {

  private readonly router = inject(Router);

  private readonly autorizar = viewChild(BonoMercado);
  private readonly ejecucion = viewChild(EjecucionBonos);

  readonly pestana = signal<PestanaBonoMercado>('autorizar');
  /** «Validar comprobante» (D4): pantalla de solo lectura para comparar una libranza con el sistema. */
  readonly rutaValidar = RUTA_VALIDAR;
  /** La pestaña de ejecución se monta la primera vez que se abre (ahí pide su lista). */
  readonly ejecucionVisitada = signal(false);

  constructor() {
    // La URL manda: enlace directo a una pestaña y botón atrás.
    inject(ActivatedRoute).paramMap.pipe(takeUntilDestroyed()).subscribe(parametros => {
      this.mostrar(parametros.get('pestana') === 'ejecucion' ? 'ejecucion' : 'autorizar');
    });
  }

  /** Hay una autorización o una ejecución sin terminar (lo consulta la guarda de la ruta). */
  enVuelo(): boolean {
    return (this.autorizar()?.enVuelo() ?? false) || (this.ejecucion()?.enVuelo() ?? false);
  }

  /** Recargar o cerrar la pestaña del navegador con un envío en vuelo o sin resolver: el navegador pregunta antes. */
  @HostListener('window:beforeunload', ['$event'])
  alSalirDeLaPagina(evento: BeforeUnloadEvent): void {
    avisarAntesDeSalir(evento, this.enVuelo());
  }

  irA(pestana: PestanaBonoMercado): void {
    // Con un envío en vuelo no se cambia de pestaña: hay que ver su resultado.
    if (this.pestana() === pestana || this.enVuelo()) return;
    this.mostrar(pestana);
    void this.router.navigateByUrl(RUTAS[pestana]).catch(() => undefined);
  }

  private mostrar(pestana: PestanaBonoMercado): void {
    if (pestana === 'ejecucion') {
      // Al volver a la lista puede haber bonos nuevos autorizados en la otra pestaña.
      if (this.ejecucionVisitada() && this.pestana() !== 'ejecucion') this.ejecucion()?.cargarPendientes();
      this.ejecucionVisitada.set(true);
    }
    this.pestana.set(pestana);
  }
}
