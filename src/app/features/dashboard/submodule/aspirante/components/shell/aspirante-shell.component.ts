import { ChangeDetectionStrategy, Component, ElementRef, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { BreakpointObserver } from '@angular/cdk/layout';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';

import { esModoAspirante } from '../../../../../../core/utils/modo-aspirante';
import { confirmarDescartarCambios } from '../../guards/cambios-sin-guardar.guard';
import { SLUG_CREA_FICHA } from '../../models/ficha.model';
import { SECCIONES_ASPIRANTE, SECCION_POR_SLUG } from '../../secciones/secciones.registry';
import { seccionAlcanzable } from '../../utils/bloqueo-avance';
import { AspiranteStore } from '../../services/aspirante-store.service';
import { CatalogosAspiranteService } from '../../services/catalogos-aspirante.service';
import { ItemNavegacion, itemGeneral, itemVista, llevarAlInicioDeVista, slugDeUrl } from '../../utils/navegacion';
import { EstiloV2Component } from '../estilo-v2/estilo-v2.component';
import { SelectorAspiranteComponent } from '../selector-aspirante/selector-aspirante.component';
import { SelectorPasoComponent } from '../selector-paso/selector-paso.component';
import { VincularFichaComponent } from '../vincular-ficha/vincular-ficha.component';

// Se movieron a utils/navegacion.ts (las usa también el selector de paso); se reexportan para quien
// las importaba desde aquí.
export type { ItemNavegacion } from '../../utils/navegacion';
export { itemGeneral, itemVista } from '../../utils/navegacion';

/**
 * Ancho desde el que la tira de pestañas deja de caber (esquema responsivo del proyecto: 900/600).
 * Por debajo se pinta el selector de paso.
 */
export const MEDIA_SELECTOR_PASO = '(max-width: 900px)';

function esGeneral(url: string): boolean {
  return /\/aspirante(\/general)?\/?(\?|#|$)/.test(String(url ?? ''));
}

/**
 * Marco del módulo Aspirante: encabezado con el nombre y el documento de la ficha abierta,
 * pestañas General + secciones con su avance, avisos (pendiente de revisión, sin ficha, sin
 * conexión, error) y el <router-outlet> de las vistas.
 *
 * Provee el AspiranteStore: todas las vistas hijas comparten la misma ficha. El personal sin
 * aspirante elegido ve solo el buscador.
 *
 * Celular (18-nov-2026, ≤ 900 px = MEDIA_SELECTOR_PASO): la tira de 18 pestañas no cabía (se veían
 * ~3 y había que adivinar que se desplazaba); en su lugar va el selector de paso
 * (<app-aspirante-selector-paso>) con los MISMOS datos de `navegacion()`. En escritorio, las
 * pestañas de siempre.
 *
 * Modo aspirante (esModoAspirante(), marco sin menú de F2): la cabecera del marco ya dice
 * «Mi formulario», así que aquí el h1 queda solo para lectores de pantalla y la cabecera del módulo
 * es una línea (nombre · documento · recargar). El personal conserva su título.
 */
@Component({
  selector: 'app-aspirante-shell',
  standalone: true,
  imports: [
    RouterOutlet, RouterLink, RouterLinkActive, MatButtonModule, MatIconModule, MatProgressSpinnerModule,
    EstiloV2Component, SelectorAspiranteComponent, SelectorPasoComponent, VincularFichaComponent,
  ],
  providers: [AspiranteStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './aspirante-shell.component.html',
  styleUrl: './aspirante-shell.component.css',
  host: {
    '(window:beforeunload)': 'alSalirDeLaPagina($event)',
  },
})
export class AspiranteShellComponent {
  readonly store = inject(AspiranteStore);
  readonly catalogos = inject(CatalogosAspiranteService);

  readonly identidad = this.store.identidad;
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly breakpoints = inject(BreakpointObserver);

  /** URL de la vista abierta (tras los redirects de slugs viejos). */
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );

  /** La vista General ya invita a empezar por la vista que crea la ficha: el aviso del marco no se repite allí. */
  readonly enGeneral = computed(() => esGeneral(this.url()));

  /** Slug de la vista abierta ('general' o el del paso): el selector de paso marca ese renglón. */
  readonly slugActual = computed(() => slugDeUrl(this.url()));

  /** ≤ 900 px: selector de paso en lugar de las pestañas. */
  readonly esMovil = toSignal(this.breakpoints.observe(MEDIA_SELECTOR_PASO).pipe(map((r) => r.matches)), {
    initialValue: this.breakpoints.isMatched(MEDIA_SELECTOR_PASO),
  });

  /**
   * La sesión es de un aspirante (marco sin menú): el título lo pone la cabecera del marco. Se lee
   * una vez: el rol no cambia sin salir del módulo (cerrar sesión navega fuera).
   */
  readonly modoAspirante = esModoAspirante();

  /** General + las vistas, con el avance del BACKEND (InscripcionCampos), no un conteo propio. */
  readonly navegacion = computed<ItemNavegacion[]>(() => {
    const limite = this.store.primeraIncompleta();
    return [
      itemGeneral(this.store.avanceGlobal()),
      ...this.store.progreso().map((a) => {
        const item = itemVista(a);
        // Modo aspirante: no se salta más allá de la primera sección incompleta (24-nov-2026).
        if (!seccionAlcanzable(SECCIONES_ASPIRANTE.findIndex((s) => s.slug === a.slug), limite)) {
          const primera = SECCIONES_ASPIRANTE[limite]?.menu ?? '';
          return { ...item, bloqueado: true, aria: `${item.aria}. Primero complete «${primera}»` };
        }
        return item;
      }),
    ];
  });

  /** Nombre de la vista que crea la ficha, para el aviso de «todavía no tiene ficha». */
  readonly menuQueCrea = SECCION_POR_SLUG[SLUG_CREA_FICHA]?.menu ?? 'Datos personales';

  readonly titulo = computed(() => (this.store.modo() === 'personal' ? 'Formulario contratación' : 'Mi formulario de contratación'));

  constructor() {
    // Los catálogos se piden una vez al entrar al módulo (quedan en memoria para toda la sesión).
    void this.catalogos.cargar();
  }

  recargar(): void {
    void this.store.recargar();
  }

  /**
   * Se eligió una vista en el selector de paso. Si es otra, la página que llega lleva pantalla y foco
   * a su comienzo (store.tomarLlegada); si es la misma, se hace aquí mismo.
   */
  alElegirPaso(slug: string): void {
    if (slug === this.slugActual()) {
      llevarAlInicioDeVista(this.host.nativeElement, slug);
      return;
    }
    this.store.pedirLlegada(slug);
  }

  reintentarCatalogos(): void {
    void this.catalogos.cargar();
  }

  async cambiarAspirante(): Promise<void> {
    if (this.store.hayCambiosSinGuardar() && !(await confirmarDescartarCambios())) return;
    await this.store.seleccionarCandidato(null);
  }

  /** Aviso del navegador al cerrar o recargar la pestaña con cambios sin guardar. */
  alSalirDeLaPagina(evento: BeforeUnloadEvent): void {
    if (!this.store.hayCambiosSinGuardar()) return;
    evento.preventDefault();
    // Navegadores viejos solo muestran el aviso si returnValue trae algo.
    (evento as { returnValue: unknown }).returnValue = '';
  }
}
