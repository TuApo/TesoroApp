import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, untracked, viewChild,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

import { RUTA_ASPIRANTE } from '../../aspirante-acceso';
import { PasosSeccionComponent } from '../../components/pasos-seccion/pasos-seccion.component';
import { VistaSeccionComponent } from '../../components/vista-seccion/vista-seccion.component';
import { ConCambiosSinGuardar } from '../../guards/cambios-sin-guardar.guard';
import { SLUG_CREA_FICHA } from '../../models/ficha.model';
import { SeccionAspirante } from '../../models/seccion.model';
import { conCorreoDeCuenta } from '../../secciones/datos-personales/datos-personales.config';
import { SECCIONES_ASPIRANTE, SLUG_ULTIMA_VISTA, seccionPorSlug } from '../../secciones/secciones.registry';
import { AspiranteStore, AvisoGuardado } from '../../services/aspirante-store.service';
import { textoFaltan } from '../../utils/avance';
import { llevarAlInicioDeVista } from '../../utils/navegacion';
import { seccionAlcanzable } from '../../utils/bloqueo-avance';

export interface CierreFicha {
  porcentaje: number;
  /** Respuestas que faltan en las demás vistas (formulario global − esta vista). */
  otras: number;
  /** No falta nada en toda la ficha. */
  completa: boolean;
}

/**
 * Página de UN paso del formulario v2 (17-nov-2026): /dashboard/aspirante/<slug>, con el slug en
 * `data.slug` de la ruta. Toda la vista sale del registro (<app-aspirante-vista-seccion>): cabecera
 * con el «Faltan N» del backend y el estado del guardado, lo que falta en rojo y Anterior / Siguiente.
 *
 *   · La vista que crea la ficha (SLUG_CREA_FICHA) agrega el correo de la cuenta al crearla.
 *   · La última vista lleva el cierre «la ficha va en N %» y el enlace a lo que falta en las demás.
 *
 * 24-nov-2026: AUTOGUARDADO (ver VistaSeccionComponent): sin «Guardar» ni «Descartar». Al pie, solo
 * «← Anterior» y «Siguiente →» en una fila. «Siguiente» guarda lo pendiente y, en MODO ASPIRANTE, no
 * deja seguir mientras falten preguntas de esta sección; tampoco se puede abrir (por enlace o URL) un
 * paso posterior a la primera sección incompleta: se redirige a esa. El personal (ADMIN,
 * contratación) navega libre; solo ve lo que falta en rojo.
 */
@Component({
  selector: 'app-aspirante-paso',
  standalone: true,
  imports: [RouterLink, MatButtonModule, MatIconModule, VistaSeccionComponent, PasosSeccionComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-aspirante-vista-seccion [seccion]="seccion">
      <!-- Lo que dejó el paso anterior al «Guardar y seguir»: va bajo el título, a la vista al llegar. -->
      <div aspirante-antes class="tb-antes">
        @if (aviso(); as a) {
          <p class="tb-aviso" role="status" [attr.data-tono]="a.pendiente ? 'pendiente' : 'ok'">
            <mat-icon aria-hidden="true">{{ a.pendiente ? 'schedule' : 'check_circle' }}</mat-icon>
            <span>{{ textoAviso(a) }}</span>
          </p>
        }
      </div>
    </app-aspirante-vista-seccion>

    @if (cierre(); as c) {
      <aside class="tb-cierre" [attr.data-completa]="c.completa" aria-labelledby="asp-paso-cierre">
        <mat-icon class="tb-cierre__icono" aria-hidden="true">{{ c.completa ? 'task_alt' : 'flag' }}</mat-icon>
        <div class="tb-cierre__texto">
          <p class="tb-cierre__titulo" id="asp-paso-cierre">
            @if (c.completa) {
              {{ suFicha() }} de inscripción está completa.
            } @else {
              Esta es la última sección. {{ suFicha() }} va en {{ c.porcentaje }} %.
            }
          </p>
          @if (c.otras > 0) {
            <p class="tb-cierre__falta">{{ textoFaltan(c.otras) }} en otras secciones.</p>
          } @else if (!c.completa) {
            <p class="tb-cierre__nota">Lo que falta está en esta sección.</p>
          }
        </div>
        @if (c.otras > 0) {
          <a mat-stroked-button class="tb-cierre__enlace" [routerLink]="[ruta, 'general']" [queryParams]="store.queryParams()">
            Ver lo que falta
          </a>
        }
      </aside>
    }

    <app-aspirante-pasos-seccion [slug]="seccion.slug" [antesDeSeguir]="antesDeSeguir" />
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
    .tb-antes:empty { display: none; }
    .tb-aviso {
      display: flex; align-items: flex-start; gap: 6px; margin: 0;
      /* Como la .bandera del v2 (verde suave con borde verde; ámbar si quedó pendiente). */
      padding: 12px 14px; border: 1px solid var(--ok-border); border-radius: 12px;
      background: var(--ok-bg); color: var(--ok-fg); font-size: 14px; line-height: 1.4;
    }
    .tb-aviso[data-tono='pendiente'] { border-color: var(--warn-border); background: var(--warn-bg); color: var(--warn-fg); }
    .tb-aviso mat-icon { flex: none; font-size: 18px; width: 18px; height: 18px; }
    .tb-cierre {
      display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px;
      padding: 14px 16px; border: 1px solid var(--border); border-radius: 12px;
      background: var(--surface); color: var(--text);
    }
    .tb-cierre[data-completa='true'] { border-color: var(--ok-border); background: var(--ok-bg); color: var(--ok-fg); }
    .tb-cierre__icono { flex: none; color: var(--muted); }
    .tb-cierre[data-completa='true'] .tb-cierre__icono { color: var(--ok-fg); }
    .tb-cierre__texto { flex: 1 1 220px; min-width: 0; }
    .tb-cierre__titulo { margin: 0; font-size: 15px; font-weight: 700; }
    .tb-cierre__falta { margin: 4px 0 0; font-size: 13.5px; font-weight: 600; color: var(--danger-fg); }
    .tb-cierre__nota { margin: 4px 0 0; font-size: 13.5px; color: var(--muted); }
    .tb-cierre__enlace { flex: none; }
    @media (max-width: 600px) {
      .tb-cierre { padding: 8px 10px; }
      .tb-cierre__enlace { width: 100%; }
    }
  `],
})
export class PasoPage implements ConCambiosSinGuardar {
  readonly store = inject(AspiranteStore);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly ruta = RUTA_ASPIRANTE;
  readonly textoFaltan = textoFaltan;

  /** Se arma una sola vez: la vista rehace su formulario si cambia la identidad de la sección. */
  readonly seccion: SeccionAspirante;
  /** El paso que sigue en el registro (el de «Siguiente»); null en el último. */
  readonly siguiente: { slug: string; menu: string } | null;

  private readonly vista = viewChild(VistaSeccionComponent);

  constructor() {
    const slug = String(inject(ActivatedRoute).snapshot.data['slug'] ?? '');
    const base = seccionPorSlug(slug) ?? SECCIONES_ASPIRANTE[0];
    this.seccion = base.slug === SLUG_CREA_FICHA ? conCorreoDeCuenta(base, () => this.store.base()?.correo) : base;
    const i = SECCIONES_ASPIRANTE.findIndex((s) => s.slug === base.slug);
    const sig = i < 0 ? undefined : SECCIONES_ASPIRANTE[i + 1];
    this.siguiente = sig ? { slug: sig.slug, menu: sig.menu } : null;

    // Se llegó con el selector de paso o con «Guardar y seguir»: pantalla y foco al comienzo del paso.
    afterNextRender(() => {
      if (this.store.tomarLlegada(this.seccion.slug)) llevarAlInicioDeVista(this.host.nativeElement, this.seccion.slug);
    });
    // Modo aspirante: un paso después de la primera sección incompleta no se abre (enlace viejo, URL
    // escrita a mano): se lleva a la sección que falta completar.
    effect(() => {
      const limite = this.store.primeraIncompleta();
      if (limite < 0 || seccionAlcanzable(i, limite)) return;
      const destino = SECCIONES_ASPIRANTE[limite]?.slug;
      if (destino && destino !== this.seccion.slug) untracked(() => this.irA(destino));
    });
    // El aviso del paso anterior es de esta visita: al salir no debe reaparecer.
    inject(DestroyRef).onDestroy(() => this.store.descartarAviso(this.seccion.slug));
  }

  /** «Siguiente» del pie: la vista guarda y dice si se puede seguir. */
  readonly antesDeSeguir = (): Promise<boolean> => this.vista()?.prepararSiguiente() ?? Promise.resolve(true);

  /** El aviso que dejó el paso anterior para este. */
  readonly aviso = computed<AvisoGuardado | null>(() => {
    const a = this.store.aviso();
    return a && a.para === this.seccion.slug ? a : null;
  });

  readonly suFicha = computed(() => (this.store.modo() === 'propio' ? 'Su ficha' : 'La ficha'));

  /** Solo en la última vista; null mientras no haya ficha guardada o el backend no mande `formulario`. */
  readonly cierre = computed<CierreFicha | null>(() => {
    if (this.seccion.slug !== SLUG_ULTIMA_VISTA) return null;
    if (!this.store.respuesta() || !this.store.existe()) return null;
    const global = this.store.avanceGlobal();
    if (!global) return null;
    const propias = this.store.avanceDe(this.seccion.slug)?.faltan ?? 0;
    return {
      porcentaje: global.porcentaje,
      otras: Math.max(0, global.faltan - propias),
      completa: global.faltan === 0,
    };
  });

  tieneCambiosSinGuardar(): boolean {
    return this.vista()?.tieneCambiosSinGuardar() ?? false;
  }

  guardarAntesDeSalir(): Promise<boolean> {
    return this.vista()?.guardarAntesDeSalir() ?? Promise.resolve(true);
  }

  /** «Residencia: Cambios guardados.» + lo que quedó sin contestar allí. */
  textoAviso(a: AvisoGuardado): string {
    const base = `«${a.menu}»: ${a.mensaje}`;
    return a.faltan > 0 ? `${base} ${textoFaltan(a.faltan)} allí; puede completarlas después.` : base;
  }

  private irA(slug: string): void {
    this.store.pedirLlegada(slug);
    void this.router.navigate([RUTA_ASPIRANTE, slug], { queryParams: this.store.queryParams() });
  }
}
