import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { AbstractControl, FormControl, ReactiveFormsModule } from '@angular/forms';
import { Subscription, merge } from 'rxjs';

import {
  CuadritoDir, PartesDireccion, VIAS, componerDireccion, errorNumerosDir, normalizarNumeroDir, partesVacias,
  repartirDireccion, viaSinNumero,
} from '../../utils/direccion-guiada';

type Parte = keyof PartesDireccion;
const PARTES: readonly Parte[] = ['via', 'num1', 'num2', 'num3', 'comp', 'libre'];

/** Rojo de una parte (clase .malo del v2): la pregunta falta y ESTA parte está vacía, o el control tiene un error a la vista. */
class ParteEnRojo {
  constructor(private readonly rojo: () => boolean) {}
  isErrorState(): boolean {
    return this.rojo();
  }
}

/**
 * Dirección guiada, IGUAL que en el formulario público v2 (RF-009/036): «Vía» + «N1 # N2 - N3» +
 * complemento («Casa 2, apto 301, torre B…»); vereda, kilómetro u otra piden una sola descripción.
 * El `control` del campo recibe el texto compuesto («CALLE 5 # 12-30 CASA 2») y, mientras la placa
 * está a medias, queda vacío (como el v2: no se da por buena media dirección). Un valor ya guardado
 * se reparte en sus partes al abrir; no se reescribe hasta que la persona cambie algo.
 *
 * Lo usa campo-ficha para los campos de tipo 'direccion' (los 12 «direccion…» del esquema v2).
 */
@Component({
  selector: 'app-aspirante-direccion-guiada',
  standalone: true,
  imports: [ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './direccion-guiada.component.html',
  styleUrl: './direccion-guiada.component.css',
})
export class DireccionGuiadaComponent {
  /** El control del campo (texto compuesto). */
  readonly control = input.required<AbstractControl>();
  readonly etiqueta = input.required<string>();
  /** Id del DOM del campo: va en el selector de vía («Ir a lo que falta» lo enfoca). */
  readonly idDom = input.required<string>();
  /** La pregunta cuenta y está sin contestar (rojo desde que se abre, como el resto del módulo). */
  readonly faltante = input(false);
  readonly ayuda = input<string | undefined>(undefined);
  /** Pinta el «*» de obligatoria junto a la etiqueta, como campo-ficha. */
  readonly obligatorio = input(false);
  /** Mensaje bajo el campo cuando hay que mostrar un error (falta, servidor o formato). */
  readonly mensaje = input('');

  readonly vias = VIAS;

  readonly partes = {
    via: new FormControl('', { nonNullable: true }),
    num1: new FormControl('', { nonNullable: true }),
    num2: new FormControl('', { nonNullable: true }),
    num3: new FormControl('', { nonNullable: true }),
    comp: new FormControl('', { nonNullable: true }),
    libre: new FormControl('', { nonNullable: true }),
  } as const;

  /** Copia en señales (OnPush/zoneless): qué partes se pintan y cuáles van en rojo. */
  private readonly valores = signal<PartesDireccion>(partesVacias());
  /** Texto del control del campo (para «Queda así»). */
  readonly compuesto = signal('');
  /** El control del campo tiene un error que ya se debe mostrar (tocado o enviado). */
  private readonly errorVisible = signal(false);

  readonly via = computed(() => this.valores().via);
  readonly sinNumero = computed(() => viaSinNumero(this.via()));
  readonly conPlaca = computed(() => !!this.via() && !this.sinNumero());
  readonly enRojo = computed(() => this.faltante() || this.errorVisible());
  /**
   * 24-nov: los números admiten letra y «BIS» (12A, 12 BIS A, 50 SUR). Si alguno escrito no vale
   * («abc», «12-»), el campo queda vacío, ese número va en rojo y sale este aviso.
   */
  readonly errorNumeros = computed(() => errorNumerosDir(this.valores()));

  readonly rojoVia = new ParteEnRojo(() => this.enRojo() && !this.valores().via);
  readonly rojoNum1 = new ParteEnRojo(() => this.rojoNumero('num1', 'via'));
  readonly rojoNum2 = new ParteEnRojo(() => this.rojoNumero('num2', 'placa'));
  readonly rojoNum3 = new ParteEnRojo(() => this.rojoNumero('num3', 'final'));
  readonly rojoLibre = new ParteEnRojo(() => this.enRojo() && !this.valores().libre);

  /** Último texto que este componente escribió en el control (para no volver a repartirlo). */
  private escrito: string | null = null;

  constructor() {
    const destruir = inject(DestroyRef);
    const cambios = merge(...PARTES.map((p) => this.partes[p].valueChanges)).subscribe(() => this.alCambiarParte());
    destruir.onDestroy(() => cambios.unsubscribe());

    effect((onCleanup) => {
      const c = this.control();
      this.desdeControl(c);
      const subs = new Subscription();
      subs.add(c.valueChanges.subscribe(() => this.desdeControl(c)));
      subs.add(c.statusChanges.subscribe(() => this.desdeControl(c)));
      onCleanup(() => subs.unsubscribe());
    });
  }

  /** Lo que dice el control del campo → partes (si no lo escribimos nosotros) y estado. */
  private desdeControl(c: AbstractControl): void {
    const texto = String(c.value ?? '');
    this.compuesto.set(texto.trim());
    this.errorVisible.set(c.invalid && (c.touched || c.dirty));
    if (texto !== this.escrito) {
      this.escrito = null;
      this.ponerPartes(repartirDireccion(texto));
    }
    const habilitar = !c.disabled;
    for (const p of PARTES) {
      const parte = this.partes[p];
      if (habilitar && parte.disabled) parte.enable({ emitEvent: false });
      if (!habilitar && parte.enabled) parte.disable({ emitEvent: false });
    }
  }

  private ponerPartes(p: PartesDireccion): void {
    for (const k of PARTES) this.partes[k].setValue(p[k], { emitEvent: false });
    this.valores.set(p);
  }

  private alCambiarParte(): void {
    const p: PartesDireccion = {
      via: this.partes.via.value, num1: this.partes.num1.value, num2: this.partes.num2.value,
      num3: this.partes.num3.value, comp: this.partes.comp.value, libre: this.partes.libre.value,
    };
    this.valores.set(p);
    const c = this.control();
    const texto = componerDireccion(p);
    if (texto === String(c.value ?? '')) return;
    this.escrito = texto;
    c.setValue(texto);
    c.markAsDirty();
  }

  private rojoNumero(parte: 'num1' | 'num2' | 'num3', cuadrito: CuadritoDir): boolean {
    const v = this.valores()[parte];
    if (normalizarNumeroDir(v, cuadrito) === null) return true;
    return this.enRojo() && !v;
  }

  /** Al salir de un número se deja escrito en su forma canónica («12bisa» → «12 BIS A»). */
  alSalirNumero(parte: 'num1' | 'num2' | 'num3', cuadrito: CuadritoDir): void {
    const ctrl = this.partes[parte];
    const n = normalizarNumeroDir(ctrl.value, cuadrito);
    if (n !== null && n !== ctrl.value) ctrl.setValue(n);
  }

  alSalir(): void {
    const c = this.control();
    if (!c.touched) {
      c.markAsTouched();
      this.errorVisible.set(c.invalid);
    }
  }
}
