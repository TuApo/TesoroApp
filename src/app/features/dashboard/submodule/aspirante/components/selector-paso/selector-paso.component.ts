import { ChangeDetectionStrategy, Component, ElementRef, computed, input, output, signal, viewChild } from '@angular/core';
import { Params, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';

import { ItemNavegacion, SLUG_GENERAL } from '../../utils/navegacion';

/** Un renglón de la lista de pasos, ya con su número y su estado para pintar. */
export interface PasoLista {
  item: ItemNavegacion;
  /** 1..17; null para General (no es un paso). */
  numero: number | null;
  actual: boolean;
  /** 'completa' | 'falta' | 'sin-dato' (General: 'resumen'). Lo que pinta el color del renglón. */
  estado: 'completa' | 'falta' | 'sin-dato' | 'resumen';
  /** «Completa», «Faltan 3», «72 %» o '' sin dato del backend. */
  texto: string;
  /** Lo que lee el lector de pantalla: «Paso 5 de 17: Residencia, faltan 3 respuestas». */
  aria: string;
}

let siguienteId = 0;

/**
 * Selector de paso del módulo en celular (≤ 900 px; lo decide el shell). Reemplaza la tira de 18
 * pestañas, de la que en un teléfono se veían ~3:
 *
 *   ┌───────────────────────────────────────────┐
 *   │ Paso 5 de 17 · Residencia      Faltan 3  ▾│   ← botón (abre la lista)
 *   │ ██████████░░░░░░░░░░  72 % del formulario │   ← avance del backend (el de General)
 *   └───────────────────────────────────────────┘
 *
 * Al tocarlo se abre una hoja inferior (<dialog> modal) con General arriba y los 17 pasos, cada uno
 * con su estado (completo / falta / actual). El <dialog> nativo deja el resto de la página inerte,
 * cierra con Escape y no deja que el foco se escape; las flechas, Inicio y Fin recorren la lista.
 * Al elegir un paso la hoja se cierra y el enlace navega (conserva ?candidato= del modo personal);
 * el aviso de cambios sin guardar lo sigue dando el guard de la ruta.
 *
 * Los datos son los MISMOS de las pestañas (shell → `navegacion()`), así que los números coinciden
 * en cualquier ancho.
 *
 *   <app-aspirante-selector-paso [items]="navegacion()" [actual]="slugActual()"
 *     [queryParams]="store.queryParams()" (elegido)="alElegirPaso($event)" />
 */
@Component({
  selector: 'app-aspirante-selector-paso',
  standalone: true,
  imports: [RouterLink, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './selector-paso.component.html',
  styleUrl: './selector-paso.component.css',
})
export class SelectorPasoComponent {
  /** General + los pasos, en orden (el primero es General). */
  readonly items = input.required<readonly ItemNavegacion[]>();
  /** Slug de la vista abierta ('general' o el del paso). */
  readonly actual = input.required<string>();
  /** ?candidato= del modo personal; vacío en modo propio. */
  readonly queryParams = input<Params>({});
  /** Se emite con el slug elegido en la lista (antes de que el enlace navegue). */
  readonly elegido = output<string>();

  private readonly id = ++siguienteId;
  readonly idHoja = `asp-selector-paso-${this.id}`;
  readonly idTituloHoja = `asp-selector-paso-${this.id}-titulo`;

  private readonly boton = viewChild<ElementRef<HTMLButtonElement>>('boton');
  private readonly hoja = viewChild<ElementRef<HTMLDialogElement>>('hoja');
  private readonly lista = viewChild<ElementRef<HTMLElement>>('lista');

  readonly abierta = signal(false);

  /** Pasos sin contar General. */
  readonly total = computed(() => this.items().filter((i) => i.slug !== SLUG_GENERAL).length);

  readonly pasos = computed<PasoLista[]>(() => {
    const total = this.total();
    const actual = this.actual();
    let n = 0;
    return this.items().map((item) => {
      const esGeneral = item.slug === SLUG_GENERAL;
      const numero = esGeneral ? null : ++n;
      const estado: PasoLista['estado'] = esGeneral
        ? 'resumen'
        : item.estado === 'completa' ? 'completa' : item.estado === 'parcial' ? 'falta' : 'sin-dato';
      const aria = numero === null ? item.aria : `Paso ${numero} de ${total}: ${item.aria}`;
      return { item, numero, actual: item.slug === actual, estado, texto: item.avance, aria };
    });
  });

  /** El renglón abierto (General si el slug no está en la lista). */
  readonly paso = computed<PasoLista | null>(() => {
    const pasos = this.pasos();
    return pasos.find((p) => p.actual) ?? pasos[0] ?? null;
  });

  /** «Paso 5 de 17 · Residencia» o «General · Resumen del formulario». */
  readonly etiqueta = computed(() => {
    const p = this.paso();
    if (!p) return '';
    return p.numero === null ? `${p.item.menu} · Resumen del formulario` : `Paso ${p.numero} de ${this.total()} · ${p.item.menu}`;
  });

  /** «Formulario %» del backend (el de General); null = no se dibuja barra. */
  readonly global = computed<number | null>(() => {
    const g = this.items().find((i) => i.slug === SLUG_GENERAL);
    return g && g.porcentaje !== null ? Math.max(0, Math.min(100, g.porcentaje)) : null;
  });

  abrir(): void {
    const hoja = this.hoja()?.nativeElement;
    if (!hoja || hoja.open) return;
    try {
      hoja.showModal();
    } catch {
      // Navegador sin <dialog> modal (muy viejo): al menos se ve la lista.
      hoja.setAttribute('open', '');
    }
    this.abierta.set(true);
    // El foco va al paso abierto (no a la X): la lista se empieza a leer desde donde está la persona.
    setTimeout(() => {
      const el = this.lista()?.nativeElement.querySelector<HTMLElement>('[aria-current="page"]') ?? this.enlaces()[0];
      el?.focus();
      el?.scrollIntoView?.({ block: 'nearest' });
    });
  }

  /** Cierra la hoja; con `devolverFoco` el foco vuelve al botón (Escape, X, toque fuera). */
  cerrar(devolverFoco = true): void {
    const hoja = this.hoja()?.nativeElement;
    if (hoja?.open) {
      if (typeof hoja.close === 'function') hoja.close();
      else hoja.removeAttribute('open');
    }
    if (!this.abierta()) return;
    this.abierta.set(false);
    if (devolverFoco) this.boton()?.nativeElement.focus();
  }

  /** Escape: el <dialog> lo cierra solo; se hace aquí para devolver el foco y llevar la señal. */
  alCancelar(evento: Event): void {
    evento.preventDefault();
    this.cerrar();
  }

  /**
   * El <dialog> se cerró por su cuenta (p. ej. Chrome lo cierra con un segundo Escape aunque se
   * cancele el primero): se pone al día la señal y el foco vuelve al botón.
   */
  alCerrarHoja(): void {
    if (!this.abierta()) return;
    this.abierta.set(false);
    this.boton()?.nativeElement.focus();
  }

  /** Un toque en el fondo oscuro (el propio <dialog>, fuera de la caja) cierra la hoja. */
  clicEnHoja(evento: MouseEvent): void {
    if (evento.target === this.hoja()?.nativeElement) this.cerrar();
  }

  /** Elegir un paso: se cierra la hoja y el routerLink del enlace navega. */
  elegir(p: PasoLista): void {
    this.cerrar(false);
    this.elegido.emit(p.item.slug);
  }

  /** Flechas, Inicio y Fin recorren la lista (Tab también sirve: el <dialog> no deja salir el foco). */
  alTeclear(evento: KeyboardEvent): void {
    const enlaces = this.enlaces();
    if (!enlaces.length) return;
    const i = enlaces.indexOf(document.activeElement as HTMLElement);
    let destino: number;
    switch (evento.key) {
      case 'ArrowDown':
        destino = i < 0 ? 0 : Math.min(enlaces.length - 1, i + 1);
        break;
      case 'ArrowUp':
        destino = i < 0 ? enlaces.length - 1 : Math.max(0, i - 1);
        break;
      case 'Home':
        destino = 0;
        break;
      case 'End':
        destino = enlaces.length - 1;
        break;
      default:
        return;
    }
    evento.preventDefault();
    enlaces[destino].focus();
  }

  private enlaces(): HTMLElement[] {
    return Array.from(this.lista()?.nativeElement.querySelectorAll<HTMLElement>('a.sp__item') ?? []);
  }
}
