import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';

import { FeriaExternosApi } from './servicios/externos-api';

/**
 * Bono feria (pantalla nueva, `/dashboard/tesoreria/feria`): una «tienda» pequeña de combos que
 * se venden con un toque y quedan como descuento de la persona.
 *
 * Es una sola pantalla con dos pestañas, cada una con su ruta para que la URL diga dónde se está
 * (y se pueda recargar o compartir sin perder el sitio):
 *  - «Venta» (`…/feria`): botón del combo → cédula → queda el descuento.
 *  - «Combos» (`…/feria/combos`): crear, cambiar precio y categoría, activar, desactivar y ordenar.
 *
 * La pestaña Combos la ve cualquiera que abra la pantalla; quién puede cambiar algo lo decide el
 * servidor. La pantalla anterior (`/dashboard/market/load-fair-market`) sigue viva y no se toca.
 *
 * Sin mini tablero (16-nov, decisión del usuario tras la retro con la comercializadora): las cifras del mes no les
 * competen a quienes venden. El mini tablero se queda solo en Inicio e Informes de tesorería.
 *
 * R4-C4 (27-nov): tercera pestaña «Proveedores externos» (`…/feria/externos`), solo si el servidor la ofrece a quien
 * entra: se pregunta una vez por `externos/condiciones` (exige ADMINISTRAR). Sin permiso, o con un servidor que aún
 * no la tiene, la pestaña no aparece y la venta sigue igual.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-bono-feria',
  standalone: true,
  imports: [RouterLink, RouterLinkActive, RouterOutlet, MatIconModule],
  templateUrl: './bono-feria.html',
  styleUrls: [
    '../../treasury/styles/tesoreria-comun.css',
    '../autorizaciones/estilos/autorizaciones.css',
    './bono-feria.css',
  ],
})
export class BonoFeria {
  private readonly externos = inject(FeriaExternosApi);

  /** El servidor ofrece el cargue de proveedores externos a quien entra (R4-C4). */
  readonly verExternos = signal(false);

  readonly pestanas = computed<{ ruta: string; texto: string; icono: string; exacta: boolean }[]>(() => [
    { ruta: './', texto: 'Venta', icono: 'point_of_sale', exacta: true },
    { ruta: 'combos', texto: 'Combos', icono: 'storefront', exacta: false },
    ...(this.verExternos() ? [{ ruta: 'externos', texto: 'Proveedores externos', icono: 'local_mall', exacta: false }] : []),
  ]);

  constructor() {
    this.externos.condiciones().subscribe({ next: () => this.verExternos.set(true), error: () => this.verExternos.set(false) });
  }
}
