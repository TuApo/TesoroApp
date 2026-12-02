import {  Component , ChangeDetectionStrategy, DestroyRef, ElementRef, InjectionToken, afterNextRender, effect, inject } from '@angular/core';
import { NavbarComponent } from "../../components/navbar/navbar.component";
import { SidebarComponent } from "../../components/sidebar/sidebar.component";
import { RouterOutlet } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { CdkScrollable } from '@angular/cdk/scrolling';
import { AiTutor } from "../../components/ai-tutor/ai-tutor";
import { PanelAtencion } from "../../submodule/turnos/components/panel-atencion/panel-atencion";
import { ChatDock } from "../../submodule/comunicaciones/components/dock/chat-dock";
import { CelebracionLanzadorComponent } from "../../components/celebracion/celebracion-lanzador.component";
import { OperadorComponent } from "../../../../shared/components/operador/operador";
import { AccionesPaginaService } from '../../../../core/services/acciones-pagina.service';
import { NavegacionService } from '../../../../core/services/navegacion.service';
import { SedeScopeService } from '../../../../shared/services/sede-scope/sede-scope.service';
import { CabeceraAspiranteComponent } from '../../components/cabecera-aspirante/cabecera-aspirante.component';
import { ATRIBUTO_MODO_ASPIRANTE, esModoAspirante } from '../../../../core/utils/modo-aspirante';

/**
 * ¿La app corre dentro de un marco? Va en un token (y no como llamada directa en el componente)
 * para que las pruebas puedan decir «no»: Karma corre los specs dentro de un iframe y el marco
 * siempre se creía embebido. Como el marco de la ventana no cambia, decidirlo una vez por app es
 * lo mismo que decidirlo en cada creación.
 */
export const APP_EMBEBIDA = new InjectionToken<boolean>('APP_EMBEBIDA', {
  providedIn: 'root',
  factory: () => detectarEmbebido(),
});

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-dashboard',
  imports: [
    NavbarComponent,
    SidebarComponent,
    RouterOutlet,
    MatIconModule,
    CdkScrollable,
    AiTutor,
    PanelAtencion,
    ChatDock,
    CelebracionLanzadorComponent,
    OperadorComponent,
    CabeceraAspiranteComponent
  ],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.css'
} )
export class DashboardComponent {
  isSidebarHidden = false;
  /**
   * Modo embebido: la app corre dentro de un iframe de otra pantalla (las ventanas flotantes
   * de Atención remota). Se decide una vez al arrancar: dentro de la ventana se puede navegar
   * y el `?embebido=1` de la URL se pierde, pero sigue siendo un marco.
   */
  readonly embebido = inject(APP_EMBEBIDA);
  /**
   * Modo aspirante (18-nov-2026): la cuenta es de un aspirante, que solo trabaja con SU
   * formulario. Se decide al crear el marco y no en cada detección de cambios: el marco nace
   * con la sesión y muere al salir (el login está fuera del dashboard), así que la sesión
   * siguiente en la misma pestaña vuelve a decidir. Dentro de un marco manda el modo embebido.
   */
  readonly modoAspirante = !this.embebido && esModoAspirante();
  /**
   * ¿Se pinta el marco de empleado (menú, barra, turnos, tutor, asistente, chat, celebración)?
   * Para el personal vale lo mismo que `!embebido`: su pantalla no cambia en nada.
   */
  readonly marcoEmpleado = !this.embebido && !this.modoAspirante;

  constructor() {
    if (this.embebido && typeof document !== 'undefined') {
      // Sin menú lateral nadie publica su ancho, y styles.css corre el contenido 84 px por defecto.
      document.documentElement.style.setProperty('--app-menu-w', '0px');
      document.documentElement.dataset['embebido'] = '1';
    }
    const destroyRef = inject(DestroyRef);
    if (this.modoAspirante) {
      marcarModoAspirante(destroyRef);
      // Nada más: el resto del constructor es del marco de empleado. Las «Acciones» de la
      // cabecera de cada pantalla y el título del menú no existen aquí (no hay menú que repita
      // el título), y el alcance de sedes no lo usa el formulario del aspirante: sería una
      // llamada al servidor en cada entrada para nada.
      return;
    }
    // Botón «Acciones» que pliega la barra de acciones de cada pantalla.
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const acciones = inject(AccionesPaginaService);
    afterNextRender(() => {
      const pagina = host.querySelector<HTMLElement>('.dashboard-page-wrapper');
      if (pagina) acciones.iniciar(pagina, destroyRef);
    });
    // Al cambiar de pantalla, el nombre del módulo cambia antes que el DOM: hay
    // que volver a mirar si la pantalla repite ese nombre en su cabecera.
    const navegacion = inject(NavegacionService);
    effect(() => {
      navegacion.titulo();
      acciones.revisarAhora();
    });
    // El alcance de sedes viaja en la sesión: se refresca al entrar para que un cambio
    // (una sede asignada, o pasar a una sede transversal) no exija volver a iniciar sesión.
    const sedes = inject(SedeScopeService);
    afterNextRender(() => void sedes.sincronizar());
  }

  toggleSidebar() {
    this.isSidebarHidden = !this.isSidebarHidden;
  }

}

/**
 * Pone `<html data-modo-aspirante="1">` (CONTRATO: el CSS global y el del módulo Aspirante se
 * cuelgan de él) y `--app-menu-w: 0px` (no hay menú lateral que publique su ancho y styles.css
 * correría el contenido 84 px), y los QUITA al destruirse el marco: si no, quien entre después
 * en la misma pestaña (otra sesión, sin recargar) heredaría el modo y el margen. SSR: sin
 * `document` no hace nada.
 */
export function marcarModoAspirante(destroyRef: Pick<DestroyRef, 'onDestroy'>, doc: Document | null = typeof document === 'undefined' ? null : document): void {
  const html = doc?.documentElement;
  if (!html) return;
  html.dataset[ATRIBUTO_MODO_ASPIRANTE] = '1';
  html.style.setProperty('--app-menu-w', '0px');
  destroyRef.onDestroy(() => {
    delete html.dataset[ATRIBUTO_MODO_ASPIRANTE];
    // El menú lateral de la sesión siguiente vuelve a publicar su ancho al crearse.
    html.style.removeProperty('--app-menu-w');
  });
}

/**
 * ¿La app está dentro de un marco? Solo entonces se esconde el menú. El `?embebido=1` que
 * llevan las URLs de las ventanas NO basta por sí solo: ese enlace abierto como pestaña normal
 * (copiado, o con clic central) dejaría la app sin menú ni barra y sin forma de salir. Un
 * padre de otro origen que no deja leer `top` también es un marco.
 */
export function detectarEmbebido(w: Pick<Window, 'self' | 'top'> | undefined = typeof window === 'undefined' ? undefined : window): boolean {
  if (!w) return false;
  try { return w.self !== w.top; } catch { return true; }
}
