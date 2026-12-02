/**
 * Formulario reactivo de UNA sección, construido desde su config y la ficha.
 *
 *   const f = crearFormularioSeccion(SECCION_FAMILIA, store.ficha(), { semilla: store.semilla(), destroyRef });
 *   f.sucio()        // señal: hay cambios sin guardar (solo campos visibles)
 *   f.datos()        // `datos` del PATCH (solo lo cambiado; listas completas)
 *   f.reiniciar(fichaNueva)
 *
 * Estructura del FormGroup: un FormControl por campo normal (id = clave con '.'→'__') y un
 * FormArray<FormGroup> por subsección repetible (id = 'rep__' + clave). Los ids NUNCA llevan
 * puntos: `FormGroup.get('a.b')` los toma como ruta.
 *
 * Validación: cada control lleva un validador de FORMATO que mira la ficha VIVA (ficha del
 * servidor + lo escrito), así `visible` reacciona a lo que se va llenando. Tras cada cambio se
 * recalcula la ficha viva, se ajustan las listas con `cantidadDesde`, se limpian los dependientes
 * cuyo padre cambió (cascadas) y se revalida todo.
 *
 * Lo que FALTA no es un error de validación: `faltante(campo, indice)` aplica la regla de
 * InscripcionCampos (utils/inscripcion-campos.ts) sobre la ficha viva. La vista lo pinta en rojo
 * desde que abre y NO impide guardar; solo impiden guardar los errores de formato y del servidor.
 */
import { DestroyRef, Signal, computed, signal } from '@angular/core';
import { AbstractControl, FormArray, FormControl, FormGroup } from '@angular/forms';
import { Subscription } from 'rxjs';

import { AdjuntosFicha, DatosPatch, FichaAspirante, FormularioInscripcion } from '../models/ficha.model';
import {
  CampoFicha, Completitud, ContextoItem, Faltante, SeccionAspirante, SubseccionAspirante, ValoresSeccion,
} from '../models/seccion.model';
import { calcularCompletitud, cantidadItems } from './completitud';
import { idControl, idDomCampo } from './ids-dom';
import { faltanteEn } from './inscripcion-campos';
import { clonarProfundo, escribirRuta, estaVacio, leerRuta } from './ruta-ficha';
import { campoVisibleEn, evaluarPredicado, validadorCampo } from './validadores-ficha';
import { mismoValorControl, valorParaControl, valorParaFicha, valorVacioControl } from './valores-campo';

export interface OpcionesFormularioSeccion {
  /**
   * Valores con que arrancan los campos cuando la ficha aún NO existe (lo que se sabe de la
   * cuenta: AspiranteStore.semilla()). Mientras no exista ficha, `datos()` manda todo lo que
   * tenga valor, no solo lo cambiado.
   */
  semilla?: FichaAspirante | null;
  /** Todo deshabilitado (solo consulta). */
  soloLectura?: boolean;
  /** Se desuscribe solo al destruirse el componente dueño. */
  destroyRef?: DestroyRef;
}

export { idControl, idDomCampo };

/** Id del FormArray de una subsección repetible. */
export function idSubseccion(clave: string): string {
  return 'rep__' + idControl(clave);
}


interface Repetible {
  sub: SubseccionAspirante;
  campos: CampoFicha[];
}

function claveEstable(v: unknown): string {
  try {
    return JSON.stringify(v ?? null);
  } catch {
    return String(v);
  }
}

export class FormularioSeccion {
  readonly form: FormGroup<Record<string, AbstractControl>>;
  readonly soloLectura: boolean;

  private fichaServidor: FichaAspirante | null = null;
  private semilla: FichaAspirante | null = null;
  private inicial: FichaAspirante = {};
  private vivaActual: FichaAspirante = {};

  private readonly _version = signal(0);
  /** Sube con cada cambio de valor, de items o de errores. Léala en un computed para reaccionar. */
  readonly version: Signal<number> = this._version.asReadonly();
  /** Ficha del servidor con lo escrito encima (forma ficha). */
  readonly fichaViva: Signal<FichaAspirante> = computed(() => {
    this._version();
    return this.vivaActual;
  });
  /** Hay cambios sin guardar en campos visibles. */
  readonly sucio: Signal<boolean> = computed(() => {
    this._version();
    return Object.keys(this.diferencias(this.inicial, false)).length > 0;
  });

  private readonly planos: CampoFicha[];
  private readonly repetibles: Repetible[];
  private readonly subPorClave: Map<string, SubseccionAspirante>;
  private readonly origenItems = new WeakMap<AbstractControl, number | null>();
  private readonly padresPrevios = new WeakMap<AbstractControl, string>();
  private readonly erroresServidor = new Map<AbstractControl, { mensaje: string; valor: string }>();
  private readonly suscripcion: Subscription;
  private aplicando = false;

  constructor(readonly seccion: SeccionAspirante, ficha: FichaAspirante | null, opciones: OpcionesFormularioSeccion = {}) {
    this.soloLectura = !!opciones.soloLectura;
    this.subPorClave = new Map(seccion.subsecciones.map((s) => [s.clave, s] as const));
    const claveRepetibles = new Set(seccion.subsecciones.filter((s) => s.repetible).map((s) => s.clave));
    this.planos = seccion.campos.filter((c) => !claveRepetibles.has(c.subseccion));
    this.repetibles = seccion.subsecciones
      .filter((s) => s.repetible)
      .map((sub) => ({ sub, campos: seccion.campos.filter((c) => c.subseccion === sub.clave) }));

    const controles: Record<string, AbstractControl> = {};
    for (const campo of this.planos) controles[idControl(campo.clave)] = this.crearControl(campo);
    for (const r of this.repetibles) controles[idSubseccion(r.sub.clave)] = new FormArray<FormGroup>([]);
    this.form = new FormGroup<Record<string, AbstractControl>>(controles);

    this.cargarValores(ficha, opciones.semilla ?? null);
    if (this.soloLectura) this.form.disable({ emitEvent: false });
    this.suscripcion = this.form.valueChanges.subscribe(() => this.alCambiar());
    opciones.destroyRef?.onDestroy(() => this.destruir());
  }

  // ───────────────────────────── Lectura para la plantilla ─────────────────────────────

  /** FormControl de un campo normal, o del campo `clave` del ítem `indice` si se da. */
  control(clave: string, indice?: number | null, subseccion?: string): FormControl | null {
    if (indice !== null && indice !== undefined) {
      const sub = subseccion ?? this.seccion.campos.find((c) => c.clave === clave && this.subPorClave.get(c.subseccion)?.repetible)?.subseccion;
      const grupo = sub ? this.items(sub)?.at(indice) : null;
      const c = grupo?.controls[idControl(clave)];
      return c instanceof FormControl ? c : null;
    }
    const c = this.form.controls[idControl(clave)];
    return c instanceof FormControl ? c : null;
  }

  /** FormArray de una subsección repetible. */
  items(subseccion: string): FormArray<FormGroup<Record<string, AbstractControl>>> | null {
    const a = this.form.controls[idSubseccion(subseccion)];
    return a instanceof FormArray ? (a as FormArray<FormGroup<Record<string, AbstractControl>>>) : null;
  }

  subseccionVisible(sub: SubseccionAspirante): boolean {
    this._version();
    return evaluarPredicado(sub.visible, this.vivaActual, undefined, true);
  }

  campoVisible(campo: CampoFicha, indice?: number | null): boolean {
    this._version();
    return campoVisibleEn(campo, this.vivaActual, this.contextoPorIndice(campo, indice));
  }

  /**
   * El campo FALTA (regla de InscripcionCampos sobre la ficha viva): visible, en una subsección
   * visible, con `pregunta`, su `cuentaSi` se cumple y la respuesta no está llena. Lee señales.
   */
  faltante(campo: CampoFicha, indice?: number | null): boolean {
    this._version();
    if (!campo.pregunta || !this.subVisible(campo)) return false;
    const sub = this.subPorClave.get(campo.subseccion);
    if (sub?.repetible) {
      const ctx = this.contextoPorIndice(campo, indice);
      return !!ctx && faltanteEn(campo, this.vivaActual, ctx);
    }
    return faltanteEn(campo, this.vivaActual);
  }

  /**
   * El valor que impone `campo.valorFijo` con lo escrito (forma ficha), o null si el campo se elige
   * libremente (sin regla, oculto, o la regla no impone nada). Lee señales.
   */
  valorFijo(campo: CampoFicha, indice?: number | null): unknown {
    this._version();
    if (!campo.valorFijo || (indice !== null && indice !== undefined)) return null;
    if (!this.subVisible(campo) || !campoVisibleEn(campo, this.vivaActual)) return null;
    const v = campo.valorFijo(this.vivaActual);
    return v === undefined ? null : v;
  }

  /** Valores (forma control, o forma ficha si el padre está fuera de la sección) de `dependeDe`. */
  valoresDependencia(campo: CampoFicha, indice?: number | null): unknown[] {
    this._version();
    const grupo = this.grupoDe(campo, indice);
    return this.dependencias(campo).map((clave) => this.valorDependencia(clave, grupo));
  }

  /** Índice del ítem en la lista de la ficha del servidor (null = ítem nuevo). */
  indiceOriginal(subseccion: string, indice: number): number | null {
    const g = this.items(subseccion)?.at(indice);
    return g ? (this.origenItems.get(g) ?? null) : null;
  }

  /**
   * Conteo LOCAL con lo que lleva escrito (no lo guardado), con la regla de InscripcionCampos. El
   * avance oficial es el del backend (AspiranteStore.avanceDe); esto es para «sin guardar».
   */
  completitudViva(adjuntos?: AdjuntosFicha | null, formulario?: FormularioInscripcion | null): Completitud {
    this._version();
    return calcularCompletitud(this.seccion, this.vivaActual, adjuntos, formulario);
  }

  /** Lo que falta con lo que lleva escrito (campos y adjuntos con pregunta). */
  faltantesVivos(adjuntos?: AdjuntosFicha | null, formulario?: FormularioInscripcion | null): Faltante[] {
    return this.completitudViva(adjuntos, formulario).faltantes;
  }

  /** Id DOM del primer campo que falta (para llevar a la persona), o null. */
  primerFaltante(): string | null {
    for (const campo of this.planos) {
      if (this.campoVisible(campo) && this.faltante(campo)) return idDomCampo(this.seccion.slug, campo.clave);
    }
    for (const r of this.repetibles) {
      if (!this.subseccionVisible(r.sub)) continue;
      const a = this.items(r.sub.clave);
      for (let i = 0; i < (a?.length ?? 0); i++) {
        for (const campo of r.campos) {
          if (this.faltante(campo, i)) return idDomCampo(this.seccion.slug, campo.clave, i);
        }
      }
    }
    return null;
  }

  // ───────────────────────────── Ítems repetibles ─────────────────────────────

  puedeAgregar(subseccion: string): boolean {
    this._version();
    const sub = this.subPorClave.get(subseccion);
    const a = this.items(subseccion);
    return !!sub?.repetible && !sub.repetible.cantidadDesde && !!a && a.length < sub.repetible.maximo && !this.soloLectura;
  }

  puedeQuitar(subseccion: string): boolean {
    this._version();
    const sub = this.subPorClave.get(subseccion);
    const a = this.items(subseccion);
    return !!sub?.repetible && !sub.repetible.cantidadDesde && !!a && a.length > (sub.repetible.minimo ?? 0) && !this.soloLectura;
  }

  agregarItem(subseccion: string): void {
    const r = this.repetibles.find((x) => x.sub.clave === subseccion);
    const a = this.items(subseccion);
    if (!r || !a || !this.puedeAgregar(subseccion)) return;
    a.push(this.crearItem(r, {}, null));
  }

  quitarItem(subseccion: string, indice: number): void {
    const a = this.items(subseccion);
    if (!a || !this.puedeQuitar(subseccion) || indice < 0 || indice >= a.length) return;
    a.removeAt(indice);
  }

  // ───────────────────────────── Guardado ─────────────────────────────

  /** Lo cambiado respecto a la ficha del servidor (o todo lo lleno si aún no hay ficha). */
  valoresCambiados(): ValoresSeccion {
    return this.fichaServidor ? this.diferencias(this.fichaServidor, false) : this.diferencias(null, true);
  }

  /** `datos` del PATCH (vacío = nada que guardar). */
  datos(): DatosPatch {
    return this.seccion.aDatos(this.valoresCambiados(), this.fichaServidor);
  }

  hayCambios(): boolean {
    return this.sucio();
  }

  esValido(): boolean {
    return this.form.valid || this.form.disabled;
  }

  /**
   * ¿Se puede guardar? La ficha se completa por partes: lo que FALTA no lo impide (sigue en rojo y
   * cuenta en el avance). Lo que sí lo impide es un dato mal escrito (formato, regla de la sección,
   * error del servidor) en un campo visible.
   */
  esGuardable(): boolean {
    return this.form.disabled || this.primerInvalido(true) === null;
  }

  /** Marca todo como tocado para que se pinten los errores. */
  marcarTodo(): void {
    this.form.markAllAsTouched();
    this._version.update((v) => v + 1);
  }

  /**
   * Id DOM del primer campo visible con error de formato o del servidor (para enfocarlo), o null.
   * `soloBloqueantes` se conserva por compatibilidad: ya no hay errores «required» que saltar.
   */
  primerInvalido(soloBloqueantes = false): string | null {
    const malo = (c: AbstractControl | null | undefined): boolean =>
      !!c?.invalid && (!soloBloqueantes || Object.keys(c.errors ?? {}).some((k) => k !== 'required'));
    for (const campo of this.planos) {
      const c = this.control(campo.clave);
      if (malo(c) && this.campoVisible(campo) && this.subVisible(campo)) return idDomCampo(this.seccion.slug, campo.clave);
    }
    for (const r of this.repetibles) {
      if (!this.subseccionVisible(r.sub)) continue;
      const a = this.items(r.sub.clave);
      for (let i = 0; i < (a?.length ?? 0); i++) {
        for (const campo of r.campos) {
          const c = this.control(campo.clave, i, r.sub.clave);
          if (malo(c) && this.campoVisible(campo, i)) return idDomCampo(this.seccion.slug, campo.clave, i);
        }
      }
    }
    return null;
  }

  /**
   * Pinta los errores de un 422 ({ campo: mensaje }). La clave puede ser la ruta ('contacto.celular',
   * 'hijos.1.primer_nombre') o solo la hoja ('celular') si es única en la sección. Devuelve los
   * mensajes que no casaron con ningún campo (para mostrarlos arriba).
   */
  aplicarErroresServidor(errores: Record<string, string>): string[] {
    const sueltos: string[] = [];
    for (const [clave, mensaje] of Object.entries(errores ?? {})) {
      const control = this.buscarControl(clave);
      if (control) {
        this.erroresServidor.set(control, { mensaje: String(mensaje), valor: claveEstable(control.value) });
        control.markAsTouched();
      } else {
        sueltos.push(String(mensaje));
      }
    }
    this.revalidar();
    this._version.update((v) => v + 1);
    return sueltos;
  }

  /** Vuelve a llenar todo desde la ficha (tras guardar o al descartar). */
  reiniciar(ficha: FichaAspirante | null, semilla?: FichaAspirante | null): void {
    this.cargarValores(ficha, semilla === undefined ? this.semilla : semilla);
  }

  /**
   * Autoguardado (24-nov-2026): toma `ficha` como lo guardado SIN tocar los controles (no mueve el
   * cursor de quien sigue escribiendo). Con subsecciones repetibles rehace todo con `reiniciar`,
   * porque los ítems recuerdan su posición en la lista del servidor.
   */
  rebasar(ficha: FichaAspirante | null): void {
    if (this.repetibles.length || !ficha) {
      this.reiniciar(ficha, null);
      return;
    }
    this.fichaServidor = clonarProfundo(ficha);
    this.semilla = null;
    this.inicial = clonarProfundo(ficha);
    this.erroresServidor.clear();
    this.aplicando = true;
    try {
      this.recalcularViva();
      this.revalidar();
    } finally {
      this.aplicando = false;
    }
    this._version.update((v) => v + 1);
  }

  /** Hay subsecciones repetibles (hijos). */
  get conRepetibles(): boolean {
    return this.repetibles.length > 0;
  }

  /** Descarta lo escrito y vuelve a la ficha cargada. */
  descartar(): void {
    this.cargarValores(this.fichaServidor, this.semilla);
  }

  destruir(): void {
    this.suscripcion?.unsubscribe();
  }

  // ───────────────────────────── Internos ─────────────────────────────

  private crearControl(campo: CampoFicha, grupo?: () => FormGroup | null): FormControl {
    const control = new FormControl<unknown>(valorVacioControl(campo));
    const validar = validadorCampo(
      campo,
      () => ({ ficha: this.vivaActual, item: grupo ? this.contextoDeGrupo(campo, grupo()) : undefined }),
      (c) => this.errorServidorDe(c),
    );
    // Un campo de una subsección oculta no se valida (no se pinta, no se envía).
    control.addValidators((c) => (this.subVisible(campo) ? validar(c) : null));
    return control;
  }

  private crearItem(r: Repetible, itemFicha: Record<string, unknown>, origen: number | null): FormGroup<Record<string, AbstractControl>> {
    const grupo: FormGroup<Record<string, AbstractControl>> = new FormGroup<Record<string, AbstractControl>>({});
    for (const campo of r.campos) {
      const c = this.crearControl(campo, () => grupo);
      c.setValue(valorParaControl(campo, leerRuta(itemFicha, campo.clave)), { emitEvent: false });
      grupo.addControl(idControl(campo.clave), c, { emitEvent: false });
    }
    this.origenItems.set(grupo, origen);
    for (const campo of r.campos) {
      if (!this.dependencias(campo).length) continue;
      const c = grupo.controls[idControl(campo.clave)];
      this.padresPrevios.set(c, claveEstable(this.dependencias(campo).map((d) => this.valorDependencia(d, grupo))));
    }
    if (this.soloLectura) grupo.disable({ emitEvent: false });
    return grupo;
  }

  private cargarValores(ficha: FichaAspirante | null, semilla: FichaAspirante | null): void {
    this.fichaServidor = ficha ? clonarProfundo(ficha) : null;
    this.semilla = semilla ? clonarProfundo(semilla) : null;
    this.inicial = clonarProfundo(this.fichaServidor ?? this.semilla ?? {});
    this.erroresServidor.clear();
    this.aplicando = true;
    try {
      for (const campo of this.planos) {
        this.control(campo.clave)?.setValue(valorParaControl(campo, leerRuta(this.inicial, campo.clave)), { emitEvent: false });
      }
      for (const r of this.repetibles) {
        const a = this.items(r.sub.clave);
        if (!a) continue;
        a.clear({ emitEvent: false });
        const lista = leerRuta(this.inicial, r.sub.repetible!.ruta);
        const items = Array.isArray(lista) ? (lista as Record<string, unknown>[]) : [];
        const n = cantidadItems(r.sub, this.inicial);
        for (let i = 0; i < n; i++) {
          const origen = this.fichaServidor && i < items.length ? i : null;
          a.push(this.crearItem(r, (items[i] ?? {}) as Record<string, unknown>, origen), { emitEvent: false });
        }
      }
      this.recalcularViva();
      // Lo que impone una regla (título por grado) se muestra ya, pero no cuenta como cambio: se
      // escribe también en `inicial` para que abrir la ficha no la marque sucia ni la autoguarde.
      for (const campo of this.aplicarFijosEn()) escribirRuta(this.inicial, campo.clave, valorParaFicha(campo, this.control(campo.clave)?.value));
      this.recalcularViva();
      this.registrarPadresPlanos();
      this.revalidar();
      this.form.markAsPristine();
      this.form.markAsUntouched();
    } finally {
      this.aplicando = false;
    }
    this._version.update((v) => v + 1);
  }

  private alCambiar(): void {
    if (this.aplicando) return;
    this.aplicando = true;
    try {
      this.recalcularViva();
      const cantidades = this.ajustarCantidades();
      const limpiados = this.limpiarDependientes();
      if (cantidades || limpiados) this.recalcularViva();
      // Después de las cascadas: el grado que cambió vacía el título y aquí se pone el que impone.
      if (this.aplicarFijos()) this.recalcularViva();
      this.revalidar();
    } finally {
      this.aplicando = false;
    }
    this._version.update((v) => v + 1);
  }

  private recalcularViva(): void {
    const viva = clonarProfundo(this.fichaServidor ?? this.semilla ?? {}) as FichaAspirante;
    for (const campo of this.planos) {
      if (campo.tipo === 'solo-lectura') continue;
      const c = this.control(campo.clave);
      if (c) escribirRuta(viva, campo.clave, valorParaFicha(campo, c.value));
    }
    for (const r of this.repetibles) escribirRuta(viva, r.sub.repetible!.ruta, this.listaEnFormaFicha(r, false, viva));
    this.vivaActual = viva;
  }

  /** Ítems en forma ficha: el original del servidor con lo escrito encima. */
  private listaEnFormaFicha(r: Repetible, soloVisibles: boolean, viva: FichaAspirante = this.vivaActual): Record<string, unknown>[] {
    const a = this.items(r.sub.clave);
    if (!a) return [];
    const lista = leerRuta(this.fichaServidor ?? {}, r.sub.repetible!.ruta);
    const originales = Array.isArray(lista) ? (lista as Record<string, unknown>[]) : [];
    return a.controls.map((grupo, indice) => {
      const origen = this.origenItems.get(grupo);
      const item: Record<string, unknown> =
        origen !== null && origen !== undefined && originales[origen] ? clonarProfundo(originales[origen]) : {};
      for (const campo of r.campos) {
        if (campo.tipo === 'solo-lectura') continue;
        const c = grupo.controls[idControl(campo.clave)];
        if (!c) continue;
        if (soloVisibles && !campoVisibleEn(campo, viva, { item: this.itemPlano(r, grupo), indice })) continue;
        escribirRuta(item, campo.clave, valorParaFicha(campo, c.value));
      }
      return item;
    });
  }

  /** Ítem con TODOS sus valores escritos (para los predicados). */
  private itemPlano(r: Repetible, grupo: FormGroup<Record<string, AbstractControl>>): Record<string, unknown> {
    const origen = this.origenItems.get(grupo);
    const lista = leerRuta(this.fichaServidor ?? {}, r.sub.repetible!.ruta);
    const originales = Array.isArray(lista) ? (lista as Record<string, unknown>[]) : [];
    const item: Record<string, unknown> =
      origen !== null && origen !== undefined && originales[origen] ? clonarProfundo(originales[origen]) : {};
    for (const campo of r.campos) {
      const c = grupo.controls[idControl(campo.clave)];
      if (c && campo.tipo !== 'solo-lectura') escribirRuta(item, campo.clave, valorParaFicha(campo, c.value));
    }
    return item;
  }

  /** Listas con `cantidadDesde`: agrega o quita ítems al final. */
  private ajustarCantidades(): boolean {
    let cambio = false;
    for (const r of this.repetibles) {
      if (!r.sub.repetible?.cantidadDesde) continue;
      const a = this.items(r.sub.clave);
      if (!a) continue;
      const n = cantidadItems(r.sub, this.vivaActual);
      while (a.length < n) {
        a.push(this.crearItem(r, {}, null), { emitEvent: false });
        cambio = true;
      }
      while (a.length > n) {
        a.removeAt(a.length - 1, { emitEvent: false });
        cambio = true;
      }
    }
    return cambio;
  }

  private dependencias(campo: CampoFicha): string[] {
    const d = campo.dependeDe;
    if (!d) return [];
    return (Array.isArray(d) ? d : [d]) as string[];
  }

  private valorDependencia(clave: string, grupo?: FormGroup<Record<string, AbstractControl>> | null): unknown {
    const enItem = grupo?.controls[idControl(clave)];
    if (enItem instanceof FormControl) return enItem.value;
    const plano = this.form.controls[idControl(clave)];
    if (plano instanceof FormControl) return plano.value;
    return leerRuta(this.vivaActual, clave);
  }

  private registrarPadresPlanos(): void {
    for (const campo of this.planos) {
      if (!this.dependencias(campo).length) continue;
      const c = this.control(campo.clave);
      if (c) this.padresPrevios.set(c, claveEstable(this.dependencias(campo).map((d) => this.valorDependencia(d))));
    }
    for (const r of this.repetibles) {
      for (const grupo of this.items(r.sub.clave)?.controls ?? []) {
        for (const campo of r.campos) {
          if (!this.dependencias(campo).length) continue;
          const c = grupo.controls[idControl(campo.clave)];
          if (c) this.padresPrevios.set(c, claveEstable(this.dependencias(campo).map((d) => this.valorDependencia(d, grupo))));
        }
      }
    }
  }

  /** `aplicarFijosEn` sin la lista: ¿cambió algún control? */
  private aplicarFijos(): boolean {
    return this.aplicarFijosEn().length > 0;
  }

  /** Pone en su control el valor que impone `valorFijo` (campos normales visibles). Devuelve los que cambió. */
  private aplicarFijosEn(): CampoFicha[] {
    const cambiados: CampoFicha[] = [];
    for (const campo of this.planos) {
      if (!campo.valorFijo || campo.tipo === 'solo-lectura') continue;
      if (!this.subVisible(campo) || !campoVisibleEn(campo, this.vivaActual)) continue;
      const fijo = campo.valorFijo(this.vivaActual);
      if (fijo === null || fijo === undefined) continue;
      const c = this.control(campo.clave);
      const deseado = valorParaControl(campo, fijo);
      if (!c || mismoValorControl(campo, c.value, deseado)) continue;
      c.setValue(deseado, { emitEvent: false });
      cambiados.push(campo);
    }
    return cambiados;
  }

  /** Cascadas: si el padre cambió, el hijo se vacía (el municipio de otro departamento no sirve). */
  private limpiarDependientes(): boolean {
    let cambio = false;
    const revisar = (campo: CampoFicha, c: AbstractControl | undefined | null, grupo?: FormGroup<Record<string, AbstractControl>>) => {
      if (!c || !this.dependencias(campo).length) return;
      const actual = claveEstable(this.dependencias(campo).map((d) => this.valorDependencia(d, grupo)));
      const previo = this.padresPrevios.get(c);
      this.padresPrevios.set(c, actual);
      if (previo !== undefined && previo !== actual && !estaVacio(c.value)) {
        c.setValue(valorVacioControl(campo), { emitEvent: false });
        cambio = true;
      }
    };
    for (const campo of this.planos) revisar(campo, this.control(campo.clave));
    for (const r of this.repetibles) {
      for (const grupo of this.items(r.sub.clave)?.controls ?? []) {
        for (const campo of r.campos) revisar(campo, grupo.controls[idControl(campo.clave)], grupo);
      }
    }
    return cambio;
  }

  private revalidar(): void {
    const opts = { onlySelf: true, emitEvent: false };
    for (const campo of this.planos) this.control(campo.clave)?.updateValueAndValidity(opts);
    for (const r of this.repetibles) {
      const a = this.items(r.sub.clave);
      if (!a) continue;
      for (const grupo of a.controls) {
        Object.values(grupo.controls).forEach((c) => c.updateValueAndValidity(opts));
        grupo.updateValueAndValidity(opts);
      }
      a.updateValueAndValidity(opts);
    }
    this.form.updateValueAndValidity({ emitEvent: false });
  }

  private subVisible(campo: CampoFicha): boolean {
    const sub = this.subPorClave.get(campo.subseccion);
    return !sub || evaluarPredicado(sub.visible, this.vivaActual, undefined, true);
  }

  /**
   * Lo que difiere de `base` en campos visibles y editables (forma ficha). Con `incluirNoVacios`
   * (ficha aún inexistente) entra todo lo que tenga valor.
   */
  private diferencias(base: FichaAspirante | null, incluirNoVacios: boolean): ValoresSeccion {
    const out: ValoresSeccion = {};
    const viva = this.vivaActual;
    for (const campo of this.planos) {
      if (campo.tipo === 'solo-lectura' || !this.subVisible(campo) || !campoVisibleEn(campo, viva)) continue;
      const c = this.control(campo.clave);
      if (!c) continue;
      if (incluirNoVacios) {
        const lleno = campo.tipo === 'si-no' ? c.value === 'SI' || c.value === 'NO' : !estaVacio(valorParaFicha(campo, c.value));
        if (lleno) out[campo.clave] = valorParaFicha(campo, c.value);
        continue;
      }
      const original = valorParaControl(campo, leerRuta(base ?? {}, campo.clave));
      if (!mismoValorControl(campo, c.value, original)) out[campo.clave] = valorParaFicha(campo, c.value);
    }
    for (const r of this.repetibles) {
      if (!evaluarPredicado(r.sub.visible, viva, undefined, true)) continue;
      const a = this.items(r.sub.clave);
      if (!a) continue;
      const ruta = r.sub.repetible!.ruta;
      const actual = this.listaEnFormaFicha(r, true, viva);
      if (incluirNoVacios) {
        if (actual.some((item) => r.campos.some((campo) => !estaVacio(leerRuta(item, campo.clave))))) out[ruta] = actual;
        continue;
      }
      const listaBase = leerRuta(base ?? {}, ruta);
      const originales = Array.isArray(listaBase) ? (listaBase as Record<string, unknown>[]) : [];
      const nBase = base ? cantidadItems(r.sub, base) : 0;
      let cambio = a.length !== nBase;
      for (let i = 0; !cambio && i < a.length; i++) {
        const grupo = a.at(i);
        const original = (originales[i] ?? {}) as Record<string, unknown>;
        cambio = r.campos.some((campo) => {
          if (campo.tipo === 'solo-lectura') return false;
          const c = grupo.controls[idControl(campo.clave)];
          if (!c || !campoVisibleEn(campo, viva, { item: this.itemPlano(r, grupo), indice: i })) return false;
          return !mismoValorControl(campo, c.value, valorParaControl(campo, leerRuta(original, campo.clave)));
        });
      }
      if (cambio) out[ruta] = actual;
    }
    return out;
  }

  private grupoDe(campo: CampoFicha, indice?: number | null): FormGroup<Record<string, AbstractControl>> | null {
    if (indice === null || indice === undefined) return null;
    const sub = this.subPorClave.get(campo.subseccion);
    return sub?.repetible ? (this.items(sub.clave)?.at(indice) ?? null) : null;
  }

  private contextoPorIndice(campo: CampoFicha, indice?: number | null): ContextoItem | undefined {
    const grupo = this.grupoDe(campo, indice);
    return grupo ? this.contextoDeGrupo(campo, grupo) : undefined;
  }

  private contextoDeGrupo(campo: CampoFicha, grupo: FormGroup | null): ContextoItem | undefined {
    if (!grupo) return undefined;
    const r = this.repetibles.find((x) => x.sub.clave === campo.subseccion);
    const a = r ? this.items(r.sub.clave) : null;
    if (!r || !a) return undefined;
    const indice = a.controls.indexOf(grupo as FormGroup<Record<string, AbstractControl>>);
    return { item: this.itemPlano(r, grupo as FormGroup<Record<string, AbstractControl>>), indice: Math.max(0, indice) };
  }

  private errorServidorDe(control: AbstractControl): string | null {
    const e = this.erroresServidor.get(control);
    if (!e) return null;
    if (claveEstable(control.value) !== e.valor) {
      this.erroresServidor.delete(control);
      return null;
    }
    return e.mensaje;
  }

  private buscarControl(clave: string): AbstractControl | null {
    const limpia = String(clave ?? '').replace(/\[(\d+)\]/g, '.$1').trim();
    const directo = this.control(limpia);
    if (directo) return directo;
    // 'hijos.1.primer_nombre'
    for (const r of this.repetibles) {
      const prefijo = r.sub.repetible!.ruta + '.';
      if (!limpia.startsWith(prefijo)) continue;
      const resto = limpia.slice(prefijo.length);
      const punto = resto.indexOf('.');
      const indice = Number(resto.slice(0, punto));
      const c = punto > 0 && Number.isInteger(indice) ? this.control(resto.slice(punto + 1), indice, r.sub.clave) : null;
      if (c) return c;
    }
    // 'celular' → 'contacto.celular' si es la única hoja con ese nombre
    const hoja = limpia.split('.').pop() ?? '';
    const candidatos = this.planos.filter((c) => c.clave === hoja || c.clave.endsWith('.' + hoja));
    return candidatos.length === 1 ? this.control(candidatos[0].clave) : null;
  }
}

export function crearFormularioSeccion(
  seccion: SeccionAspirante,
  ficha: FichaAspirante | null,
  opciones: OpcionesFormularioSeccion = {},
): FormularioSeccion {
  return new FormularioSeccion(seccion, ficha, opciones);
}
