import { computed, signal } from '@angular/core';
import { FormControl } from '@angular/forms';

// Copiado TAL CUAL de users/pages/parametrizacion-vacantes/parametrizacion-vacantes.component.ts
// (líneas 134-262) al partir la pantalla en nietos. Lo usan el Resumen (filtros de la tabla de
// pago y casino) y puede importarlo F-VAC2 para Centro + Pago / Centro + Casino.

/** Una opción de los filtros encadenados. `null` en el id = «todas». */
export interface OpcionFiltroTemporal { id: number | null; nombre: string; }
export interface OpcionFiltroEmpresa { ref: number | null; nombre: string; temporalRef: number | null; }
export interface OpcionFiltroCentro { id: number | null; etiqueta: string; empresaRef: number | null; temporalRef: number | null; }

/**
 * Filtros encadenados TEMPORAL → EMPRESA USUARIA → CENTRO DE COSTO.
 *
 * <p>Encadenar significa dos cosas, y las dos hacen falta:
 * <ul>
 *   <li><b>Hacia abajo</b>: elegir la temporal recorta las empresas, y elegir la empresa recorta
 *       los centros. Sin eso, el tercer desplegable sigue teniendo 177 opciones y filtrar no
 *       ahorra nada.</li>
 *   <li><b>Hacia arriba</b>: elegir un centro rellena su empresa y su temporal. Así se puede ir
 *       directo al centro por su nombre —que es como se busca en la práctica— sin que los otros
 *       dos campos queden en blanco contradiciendo lo que se ve.</li>
 * </ul>
 *
 * <p>Al recortar hacia abajo se SUELTA lo que deja de encajar (si la empresa elegida no es de la
 * temporal nueva, se limpia) en vez de dejar un filtro imposible que no devuelve nada y no
 * explica por qué.
 *
 * <p>No es un componente: es estado compartido por las tres pestañas que lo usan, cada una con su
 * propia instancia. Se apoya en `signal`/`computed`, que funcionan fuera de un contexto de
 * inyección.
 */
export class FiltrosCentroJerarquicos {

  readonly TODAS_TEMPORALES: OpcionFiltroTemporal = { id: null, nombre: 'Todas las temporales' };
  readonly TODAS_EMPRESAS: OpcionFiltroEmpresa = { ref: null, nombre: 'Todas las empresas', temporalRef: null };
  readonly TODOS_CENTROS: OpcionFiltroCentro = { id: null, etiqueta: 'Todos los centros', empresaRef: null, temporalRef: null };

  readonly temporal = signal<number | null>(null);
  readonly empresa = signal<number | null>(null);
  readonly centro = signal<number | null>(null);

  // El buscador inteligente se registra como CVA: necesita un control para poder MOSTRAR lo
  // elegido cuando el valor se fija desde fuera (al encadenar hacia arriba, por ejemplo).
  readonly ctrlTemporal = new FormControl<number | null>(null);
  readonly ctrlEmpresa = new FormControl<number | null>(null);
  readonly ctrlCentro = new FormControl<number | null>(null);

  /**
   * @param conTodos false en las pestañas donde el centro es la SELECCIÓN de trabajo y no un
   *   filtro: ahí «todos los centros» no significa nada.
   */
  constructor(
    private readonly temporales: () => OpcionFiltroTemporal[],
    private readonly empresas: () => OpcionFiltroEmpresa[],
    private readonly centros: () => OpcionFiltroCentro[],
    private readonly conTodos = true) {}

  readonly opcionesTemporal = computed<OpcionFiltroTemporal[]>(() =>
    [this.TODAS_TEMPORALES, ...this.temporales()]);

  readonly opcionesEmpresa = computed<OpcionFiltroEmpresa[]>(() => {
    const t = this.temporal();
    const suyas = this.empresas().filter(e => t === null || e.temporalRef === t);
    return [this.TODAS_EMPRESAS, ...suyas];
  });

  readonly opcionesCentro = computed<OpcionFiltroCentro[]>(() => {
    const t = this.temporal();
    const e = this.empresa();
    const suyos = this.centros().filter(c =>
      (e === null || c.empresaRef === e) && (t === null || c.temporalRef === t));
    return this.conTodos ? [this.TODOS_CENTROS, ...suyos] : suyos;
  });

  /** Cuántas opciones quedan tras el recorte. Lo pinta la pantalla junto a los filtros. */
  readonly centrosVisibles = computed(() => this.opcionesCentro().filter(c => c.id !== null).length);

  elegirTemporal(id: number | null): void {
    this.temporal.set(id);
    const e = this.empresas().find(x => x.ref === this.empresa());
    if (id !== null && e && e.temporalRef !== id) this.fijarEmpresa(null);
    this.podarCentro();
    this.sincronizar();
  }

  elegirEmpresa(ref: number | null): void {
    this.fijarEmpresa(ref);
    // Hacia arriba: la empresa sabe de qué temporal es.
    const e = this.empresas().find(x => x.ref === ref);
    if (e?.temporalRef != null) this.temporal.set(e.temporalRef);
    this.podarCentro();
    this.sincronizar();
  }

  /** Devuelve el id elegido para que quien llama cargue lo suyo. */
  elegirCentro(id: number | null): number | null {
    this.centro.set(id);
    const c = this.centros().find(x => x.id === id);
    if (c) {
      if (c.empresaRef != null) this.empresa.set(c.empresaRef);
      if (c.temporalRef != null) this.temporal.set(c.temporalRef);
    }
    this.sincronizar();
    return id;
  }

  limpiar(): void {
    this.temporal.set(null);
    this.empresa.set(null);
    this.centro.set(null);
    this.sincronizar();
  }

  get hayFiltro(): boolean {
    return this.temporal() !== null || this.empresa() !== null || this.centro() !== null;
  }

  private fijarEmpresa(ref: number | null): void {
    this.empresa.set(ref);
  }

  /** El centro elegido que ya no encaja con temporal/empresa se suelta. */
  private podarCentro(): void {
    const id = this.centro();
    if (id === null) return;
    if (!this.opcionesCentro().some(c => c.id === id)) this.centro.set(null);
  }

  private sincronizar(): void {
    if (this.ctrlTemporal.value !== this.temporal()) this.ctrlTemporal.setValue(this.temporal(), { emitEvent: false });
    if (this.ctrlEmpresa.value !== this.empresa()) this.ctrlEmpresa.setValue(this.empresa(), { emitEvent: false });
    if (this.ctrlCentro.value !== this.centro()) this.ctrlCentro.setValue(this.centro(), { emitEvent: false });
  }
}
