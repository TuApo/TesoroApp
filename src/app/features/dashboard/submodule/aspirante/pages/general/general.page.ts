import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

import { RUTA_ASPIRANTE } from '../../aspirante-acceso';
import { EstadoAdjuntoComponent } from '../../components/estado-adjunto/estado-adjunto.component';
import { SelectorAspiranteComponent } from '../../components/selector-aspirante/selector-aspirante.component';
import { SLUG_CREA_FICHA, SlugSeccion } from '../../models/ficha.model';
import { SECCION_POR_SLUG, SECCIONES_ASPIRANTE, seccionPorSlug } from '../../secciones/secciones.registry';
import { AspiranteStore } from '../../services/aspirante-store.service';
import { textoFaltan } from '../../utils/avance';
import { ID_TITULO_GENERAL, SLUG_GENERAL, llevarAlInicioDeVista } from '../../utils/navegacion';
import { AYUDA_ADJUNTO_FALTA } from '../../utils/validadores-ficha';
import {
  AdjuntoGeneral, AvisoFinal, DestinoContinuar, GrupoGeneral, SeccionFaltantes, avisoFinal, datosPersona, destinoContinuar,
  destinosAdjuntos, enfocarAlAparecer, recortarSecciones, resumirAdjuntos, resumirGeneral,
} from './general.util';

/** Preguntas pendientes que se ven por vista antes de «Ver todas». */
const FALTANTES_VISIBLES = 8;

/**
 * Vista «General» (/dashboard/aspirante/general): resumen de la ficha de inscripción.
 *
 * El avance es el del BACKEND (bloque `formulario` = InscripcionCampos.evaluar en ms-hr), el mismo
 * «Formulario %» de la cabecera del proceso y de Estado de candidatos › Inscritos:
 *   · porcentaje grande (rojo mientras falte algo, verde en 100), barra y «X de Y preguntas»;
 *   · por cada una de las seis vistas, «Completa» o «Faltan N» (el mismo número del menú) y las
 *     preguntas sin contestar en rojo, cada una enlazada a su vista y a su campo;
 *   · «Continuar» lleva a la primera vista a la que le falta algo.
 * Sin `formulario` no se muestra ningún número: se dice que el avance no está disponible.
 *
 * Además: datos de la persona, estado de los adjuntos (solo estado; foto y documento en rojo si
 * cuentan y faltan), aviso de cambios en revisión (ámbar: no es «falta»), buscador del personal
 * sin aspirante elegido y estados de carga, error y sin ficha. No edita nada.
 *
 * Al seguir un enlace a una pregunta se abre la vista y se enfoca el campo (`enfocarAlAparecer`
 * busca los ids que pintan campo-ficha, grupo-campos y vista-seccion; ver utils/ids-dom.ts).
 *
 * Tras «Guardar» en el último paso (modo propio, 18-nov-2026) se llega aquí con un aviso arriba:
 * terminó, o cuántas respuestas faltan y en qué pasos (`avisoFinal`).
 */
@Component({
  selector: 'app-aspirante-general',
  standalone: true,
  imports: [RouterLink, MatButtonModule, MatIconModule, EstadoAdjuntoComponent, SelectorAspiranteComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './general.page.html',
  styleUrl: './general.page.css',
})
export class GeneralPage {
  readonly store = inject(AspiranteStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly ruta = RUTA_ASPIRANTE;
  readonly idTitulo = ID_TITULO_GENERAL;
  readonly limite = FALTANTES_VISIBLES;
  readonly textoFaltan = textoFaltan;
  readonly ayudaAdjuntoFalta = AYUDA_ADJUNTO_FALTA;
  /** Nombre de la vista que crea la ficha («Datos personales»). */
  readonly menuQueCrea = SECCION_POR_SLUG[SLUG_CREA_FICHA]?.menu ?? 'Datos personales';

  readonly personal = computed(() => this.store.modo() === 'personal');

  /** Porcentaje, aplican, llenos y faltan de toda la ficha, del backend (null sin `formulario`). */
  readonly global = this.store.avanceGlobal;
  /** Las seis vistas con su «Faltan N» del backend y sus preguntas pendientes. */
  readonly resumen = computed(() => resumirGeneral(SECCIONES_ASPIRANTE, this.store.progreso(), this.store.formulario()));
  readonly continuar = computed<DestinoContinuar | null>(() =>
    destinoContinuar(this.resumen(), this.store.existe(), SLUG_CREA_FICHA, SECCIONES_ASPIRANTE),
  );

  readonly persona = computed(() => datosPersona(this.store.identidad(), this.store.ficha(), this.store.base()));
  readonly adjuntos = computed(() =>
    resumirAdjuntos(this.store.respuesta()?.adjuntos ?? null, this.store.ficha(), this.store.formulario()),
  );

  /** Se llegó tras «Guardar» en el último paso: si terminó o qué falta (null en cualquier otra visita). */
  readonly avisoFinal = computed<AvisoFinal | null>(() => {
    const a = this.store.aviso();
    if (!a || a.para !== SLUG_GENERAL) return null;
    return avisoFinal(a.pendiente, this.global(), this.resumen().grupos);
  });

  private readonly abiertas = signal<ReadonlySet<SlugSeccion>>(new Set());

  constructor() {
    // Se llegó con el selector de paso o desde el último paso: pantalla y foco al comienzo de General.
    afterNextRender(() => {
      if (this.store.tomarLlegada(SLUG_GENERAL)) llevarAlInicioDeVista(this.host.nativeElement, SLUG_GENERAL);
    });
    // El aviso final es de esta visita: al salir de General no debe reaparecer.
    inject(DestroyRef).onDestroy(() => this.store.descartarAviso(SLUG_GENERAL));
  }

  /** Las preguntas pendientes que se ven de una vista (las primeras, o todas tras «Ver todas»). */
  seccionesVisibles(g: GrupoGeneral): SeccionFaltantes[] {
    return recortarSecciones(g.secciones, this.abiertas().has(g.slug) ? null : FALTANTES_VISIBLES);
  }

  estaAbierta(slug: SlugSeccion): boolean {
    return this.abiertas().has(slug);
  }

  alternar(slug: SlugSeccion): void {
    const n = new Set(this.abiertas());
    if (n.has(slug)) n.delete(slug);
    else n.add(slug);
    this.abiertas.set(n);
  }

  /** Ids del DOM para llegar a un adjunto en su vista. */
  destinosDe(a: AdjuntoGeneral): string[] {
    return destinosAdjuntos(seccionPorSlug(a.slug), a.slug);
  }

  menuDe(slug: SlugSeccion): string {
    return seccionPorSlug(slug)?.menu ?? '';
  }

  /** Id del bloque de preguntas pendientes de una vista (para aria-controls de «Ver todas»). */
  idFaltan(slug: SlugSeccion): string {
    return `asp-general-faltan-${slug}`;
  }

  /**
   * Click en un enlace a una vista (navega el routerLink). Con un click normal, al abrirse la vista
   * se lleva la pantalla al campo. Con Ctrl/Cmd/Shift/Alt o el botón del medio el navegador abre
   * otra pestaña y aquí no se hace nada.
   */
  ir(evento: MouseEvent, destinos: readonly string[]): void {
    if (evento.button !== 0 || evento.ctrlKey || evento.metaKey || evento.shiftKey || evento.altKey) return;
    enfocarAlAparecer(destinos);
  }

  recargar(): void {
    void this.store.recargar();
  }

  buscarOtro(): void {
    void this.store.seleccionarCandidato(null);
  }
}
