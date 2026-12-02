import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { NavegacionComer } from '../compartido/navegacion-comer';
import { MercadosApi, MisOficinas, Tablero } from '../servicios/mercados-api';
import { pesos } from '../utiles/formato';

interface Acceso {
  ruta: string;
  titulo: string;
  texto: string;
  icono: string;
  /** Quién la usa. */
  para: 'Comercializadora' | 'Oficina' | 'Todos';
  soloComercializadora: boolean;
}

/** En el orden del circuito: armar → enviar → recibir y vender → reponer. */
const ACCESOS: Acceso[] = [
  { ruta: '/dashboard/comercializadora/catalogo', titulo: 'Combos y productos', icono: 'inventory_2', para: 'Comercializadora', soloComercializadora: true,
    texto: 'Arma los combos de oficina en una ventana, cambia el precio de la semana y carga el catálogo con Excel.' },
  { ruta: '/dashboard/comercializadora/envios', titulo: 'Enviar mercados', icono: 'local_shipping', para: 'Comercializadora', soloComercializadora: true,
    texto: 'Envío en tres pasos y memorando de remisión para la encargada, con el código QR para recibir.' },
  { ruta: '/dashboard/comercializadora/recepcion', titulo: 'Recibir y vender', icono: 'point_of_sale', para: 'Oficina', soloComercializadora: false,
    texto: 'La encargada recibe firmando (o devuelve), vende de contado con un toque o con libranza según el cupo.' },
  { ruta: '/dashboard/comercializadora/inventario', titulo: 'Tablero de oficinas', icono: 'space_dashboard', para: 'Todos', soloComercializadora: false,
    texto: 'Semáforo por oficina, días de inventario y «Reponer» que arma el envío de lo que falta.' },
  { ruta: '/dashboard/comercializadora/vitrina', titulo: 'Vitrina', icono: 'storefront', para: 'Todos', soloComercializadora: false,
    texto: 'El catálogo como tienda, por pasillos, con foto y etiqueta de precio.' },
  { ruta: '/dashboard/comercializadora/oficinas', titulo: 'Oficinas y avisos', icono: 'apartment', para: 'Comercializadora', soloComercializadora: true,
    texto: 'Encargadas de cada oficina y a quién le llega el correo cuando una oficina baja del mínimo.' },
  { ruta: '/dashboard/tesoreria/feria/combos', titulo: 'Combos de feria', icono: 'celebration', para: 'Comercializadora', soloComercializadora: true,
    texto: 'Están en Bono feria: los combos pequeños de la feria con los productos de la lista.' },
];

/**
 * Inicio de la Comercializadora (C-A8, reunión del 24-nov; «que todos los módulos tengan inicio», como el de
 * Tesorería): accesos a cada pantalla, en el orden del circuito, y tres cifras del día para orientarse.
 */
@Component({
  selector: 'app-comer-inicio',
  standalone: true,
  imports: [MatIconModule, RouterLink, NavegacionComer],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['../../treasury/styles/tesoreria-comun.css', '../estilos/mercados.css', './inicio-comer.css'],
  template: `
    <div class="mc-pagina">
      <app-comer-navegacion titulo="Inicio"
        descripcion="La comercializadora manda mercados a las oficinas; la encargada los recibe firmando y los vende de contado o con libranza; el tablero avisa qué reponer."
        [esComercializadora]="mis()?.es_comercializadora ?? null" />

      <section class="ic-cifras" aria-label="Hoy">
        <div class="ic-cifra"><span class="ic-num">{{ tablero()?.resumen?.oficinas_por_reponer ?? '—' }}</span>
          <span class="ic-rot">oficinas por reponer</span></div>
        <div class="ic-cifra"><span class="ic-num">{{ tablero()?.resumen?.unidades_en_camino ?? '—' }}</span>
          <span class="ic-rot">unidades en camino</span></div>
        <div class="ic-cifra"><span class="ic-num">{{ tablero()?.resumen?.vendidas_hoy ?? '—' }}</span>
          <span class="ic-rot">vendidas hoy · {{ tablero() ? pesos(tablero()!.resumen.valor_hoy) : '' }}</span></div>
      </section>

      <nav class="ic-accesos" aria-label="Pantallas de la comercializadora">
        @for (a of visibles(); track a.ruta) {
          <a class="ic-acceso" [routerLink]="a.ruta">
            <span class="ic-icono"><mat-icon aria-hidden="true">{{ a.icono }}</mat-icon></span>
            <span class="ic-texto">
              <span class="ic-titulo">{{ a.titulo }}</span>
              <span class="ic-desc">{{ a.texto }}</span>
              <span class="ic-para">{{ a.para === 'Todos' ? 'Comercializadora y oficinas' : a.para }}</span>
            </span>
            <mat-icon aria-hidden="true" class="ic-flecha">arrow_forward</mat-icon>
          </a>
        }
      </nav>
    </div>
  `,
})
export class InicioComer {
  private readonly api = inject(MercadosApi);
  readonly pesos = pesos;
  readonly mis = signal<MisOficinas | null>(null);
  readonly tablero = signal<Tablero | null>(null);

  readonly visibles = computed(() => ACCESOS.filter(a => !a.soloComercializadora || this.mis()?.es_comercializadora === true));

  constructor() {
    void firstValueFrom(this.api.misOficinas()).then(m => this.mis.set(m)).catch(() => undefined);
    void firstValueFrom(this.api.tablero()).then(t => this.tablero.set(t)).catch(() => undefined);
  }
}
