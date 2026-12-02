/**
 * Decoración que no estorba: cuánta animación aguanta el equipo y un bucle que se detiene solo.
 * Implementa las reglas 4, 5 y 6 de `docs/experiencia/PLAN-NAVIDAD-2026.md`; lo usan los
 * destellos de temporada y sirve para cualquier otro canvas o escena decorativa.
 */

export type Gama = 'alta' | 'media' | 'baja';

export interface CapacidadesEquipo {
  /** GB de `navigator.deviceMemory`. Safari y Firefox no lo informan. */
  memoria?: number;
  nucleos?: number;
  ahorroDatos?: boolean;
}

/** Sin datos completos se asume gama baja: quien no se pudo medir no debe pagar la animación. */
export function gamaDe({ memoria, nucleos, ahorroDatos }: CapacidadesEquipo): Gama {
  if (ahorroDatos || memoria === undefined || nucleos === undefined) return 'baja';
  if (memoria >= 8 && nucleos >= 8) return 'alta';
  if (memoria >= 4 && nucleos >= 4) return 'media';
  return 'baja';
}

export function detectarGama(): Gama {
  if (typeof navigator === 'undefined') return 'baja';
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  return gamaDe({ memoria: nav.deviceMemory, nucleos: nav.hardwareConcurrency || undefined, ahorroDatos: nav.connection?.saveData });
}

/** Partículas vivas como máximo en cada gama. */
export const PARTICULAS_POR_GAMA: Readonly<Record<Gama, number>> = { alta: 250, media: 100, baja: 35 };

export function movimientoReducido(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** La decoración no necesita nitidez de pantalla retina: entre 1 y 1,25. */
export function pixelRatioDecoracion(): number {
  const dpr = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1;
  return Math.min(Math.max(dpr, 1), 1.25);
}

export type MotivoParada = 'rendimiento' | 'movimiento';

export interface OpcionesBucle {
  /** Elemento que se dibuja: fuera de la vista, el bucle descansa. */
  objetivo: Element;
  dibujar: (dtMs: number) => void;
  /** El equipo va lento: la carga debe bajar a la mitad. */
  alReducir?: () => void;
  /** El bucle terminó para siempre; hay que dejar la imagen limpia. */
  alDetener?: (motivo: MotivoParada) => void;
  fps?: number;
}

const VENTANA_MS = 2000;
const LIMITE_LENTO_MS = 33;
/** Un salto mayor es una pausa del navegador, no lentitud. */
const SALTO_IGNORADO_MS = 500;

/**
 * `requestAnimationFrame` con límite de fps. Descansa si la pestaña se oculta o el objetivo sale
 * de la vista. Mide el intervalo real entre fotogramas del navegador, no el de los dibujados
 * (que por el límite ya rondan 33 ms): con 2 s lentos pide reducir y si sigue lento se detiene.
 */
export class BucleDecorativo {
  private readonly intervalo: number;
  private readonly consultaMovimiento = matchMedia('(prefers-reduced-motion: reduce)');
  private readonly observador: IntersectionObserver;
  private raf = 0;
  private quiereCorrer = false;
  private enVista = true;
  private detenido = false;
  private ultimoRaf = 0;
  private ultimoDibujo = 0;
  private sumaMs = 0;
  private muestras = 0;
  private ventanasLentas = 0;

  constructor(private readonly opciones: OpcionesBucle) {
    this.intervalo = 1000 / (opciones.fps ?? 30);
    this.observador = new IntersectionObserver((entradas) => {
      this.enVista = entradas[entradas.length - 1].isIntersecting;
      this.actualizar();
    });
    this.observador.observe(opciones.objetivo);
    document.addEventListener('visibilitychange', this.alCambiarVisibilidad);
    this.consultaMovimiento.addEventListener('change', this.alCambiarMovimiento);
    if (this.consultaMovimiento.matches) this.detener('movimiento');
  }

  get activo(): boolean { return !this.detenido; }

  iniciar(): void {
    if (this.detenido) return;
    this.quiereCorrer = true;
    this.actualizar();
  }

  /** Descansa hasta el próximo `iniciar()`, conservando la medición de velocidad. */
  pausar(): void {
    this.quiereCorrer = false;
    this.actualizar();
  }

  destruir(): void {
    this.detenido = true;
    this.quiereCorrer = false;
    this.cancelar();
    this.observador.disconnect();
    document.removeEventListener('visibilitychange', this.alCambiarVisibilidad);
    this.consultaMovimiento.removeEventListener('change', this.alCambiarMovimiento);
  }

  private readonly alCambiarVisibilidad = () => this.actualizar();
  private readonly alCambiarMovimiento = (e: MediaQueryListEvent) => { if (e.matches) this.detener('movimiento'); };

  private actualizar(): void {
    const debe = this.quiereCorrer && this.enVista && !this.detenido && !document.hidden;
    if (debe && !this.raf) {
      this.ultimoRaf = 0;
      this.raf = requestAnimationFrame(this.cuadro);
    } else if (!debe) {
      this.cancelar();
    }
  }

  private cancelar(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private readonly cuadro = (t: number) => {
    this.raf = requestAnimationFrame(this.cuadro);
    if (!this.ultimoRaf) {
      this.ultimoRaf = t;
      this.ultimoDibujo = t;
      return;
    }
    const delta = t - this.ultimoRaf;
    this.ultimoRaf = t;
    if (delta < SALTO_IGNORADO_MS) this.medir(delta);
    if (this.detenido) return;
    // El milisegundo de holgura evita saltarse un fotograma por redondeo a 60 Hz.
    if (t - this.ultimoDibujo < this.intervalo - 1) return;
    const dt = Math.min(t - this.ultimoDibujo, 100);
    this.ultimoDibujo = t;
    this.opciones.dibujar(dt);
  };

  private medir(delta: number): void {
    this.sumaMs += delta;
    this.muestras++;
    if (this.sumaMs < VENTANA_MS) return;
    const promedio = this.sumaMs / this.muestras;
    this.sumaMs = 0;
    this.muestras = 0;
    if (promedio <= LIMITE_LENTO_MS) {
      this.ventanasLentas = 0;
    } else if (++this.ventanasLentas === 1) {
      this.opciones.alReducir?.();
    } else {
      this.detener('rendimiento');
    }
  }

  private detener(motivo: MotivoParada): void {
    if (this.detenido) return;
    this.detenido = true;
    this.quiereCorrer = false;
    this.cancelar();
    this.opciones.alDetener?.(motivo);
  }
}
