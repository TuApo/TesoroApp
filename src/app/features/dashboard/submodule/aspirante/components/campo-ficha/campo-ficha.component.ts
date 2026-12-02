import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ReactiveFormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';

import { OpcionCatalogo } from '../../models/catalogo.model';
import { CampoFicha } from '../../models/seccion.model';
import { CatalogosAspiranteService } from '../../services/catalogos-aspirante.service';
import { DireccionGuiadaComponent } from '../direccion-guiada/direccion-guiada.component';
import { tipoLlenoDe } from '../../utils/inscripcion-campos';
import { FormularioSeccion, idDomCampo } from '../../utils/formulario-seccion';
import { edadCumplida, fechaDeIso, hoyIso, normalizarComparable } from '../../utils/ruta-ficha';
import { MENSAJE_FALTA, mensajeError } from '../../utils/validadores-ficha';

/** Meses en el orden de la lista «Mes» (igual que `MESES` del v2). */
export const MESES_V2 = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio',
  'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'] as const;

/** Partes de una fecha de tres listas: día, mes (1-12) y año, como texto ('' = sin elegir). */
export interface PartesFecha {
  d: string;
  m: string;
  a: string;
}

const PARTES_VACIAS: PartesFecha = { d: '', m: '', a: '' };

/** 'YYYY-MM-DD' de unas partes completas y válidas; '' si falta alguna o la fecha no existe (31 de febrero). */
export function fechaDePartes(p: PartesFecha): string {
  if (!p.d || !p.m || !p.a) return '';
  const f = new Date(+p.a, +p.m - 1, +p.d);
  if (f.getFullYear() !== +p.a || f.getMonth() !== +p.m - 1 || f.getDate() !== +p.d) return '';
  return `${p.a}-${String(+p.m).padStart(2, '0')}-${String(+p.d).padStart(2, '0')}`;
}

/** Partes de un valor 'YYYY-MM-DD' (vacías si no es una fecha). */
export function partesDeFecha(valor: unknown): PartesFecha {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(valor ?? '').trim());
  return m ? { a: m[1], m: String(+m[2]), d: String(+m[3]) } : PARTES_VACIAS;
}

/**
 * Años de la lista «Año», del más reciente al más viejo, igual que `anios()` del v2: fecha de
 * nacimiento de 1940 a hace 14 años (los 18 se validan aparte); las demás, de 1960 (o del año de
 * `fechaMinima`) a este año. Un año guardado fuera del rango se agrega para no perder el dato.
 */
export function aniosFecha(campo: CampoFicha, valorActual: unknown, hoy: Date = new Date()): string[] {
  const anio = hoy.getFullYear();
  const nacimiento = esFechaNacimiento(campo);
  const max = nacimiento ? anio - 14 : anio;
  const minimaDeclarada = Number(String(campo.validaciones?.fechaMinima ?? '').slice(0, 4));
  const min = nacimiento ? 1940 : (minimaDeclarada > 1900 ? minimaDeclarada : 1960);
  const lista = Array.from({ length: Math.max(0, max - min + 1) }, (_, i) => String(max - i));
  const actual = partesDeFecha(valorActual).a;
  if (actual && !lista.includes(actual)) {
    lista.push(actual);
    lista.sort((x, y) => +y - +x);
  }
  return lista;
}

/** La fecha de nacimiento de la persona (la que muestra «Usted tiene N años», como el v2). */
function esFechaNacimiento(campo: CampoFicha): boolean {
  return campo.clave === 'fecha_nacimiento';
}

/** Días de la lista «Día» (1 a 31; la fecha que no existe se avisa al elegir). */
const DIAS = Array.from({ length: 31 }, (_, i) => String(i + 1));

/**
 * Pinta UN CampoFicha con su control reactivo, con la MISMA forma que el formulario público v2
 * (form-vacancies-v2.html, 24-nov-2026): etiqueta arriba con «*» si la pregunta cuenta, ayuda debajo
 * de la etiqueta, caja redondeada `.v2-control`, y el error en rojo DEBAJO del campo (borde y fondo
 * rojos). Las clases `v2-*` están en components/estilo-v2/estilo-v2.css.
 *
 *   texto, número, teléfono, correo → <input class="v2-control">
 *   seleccion, si-no                → lista con búsqueda (se escribe para filtrar; la flecha muestra todas)
 *   seleccion-multiple              → casillas de píldora (.v2-chip)
 *   fecha                           → tres listas Día · Mes · Año (en un ítem repetible —hijos—, el
 *                                     calendario nativo, como el v2)
 *   area                            → <textarea class="v2-control">
 *   direccion                       → app-aspirante-direccion-guiada
 *   solo-lectura                    → caja gris con candado
 *
 * Rojo para lo que falta (pedido del 12-nov-2026): una pregunta que InscripcionCampos cuenta y está
 * sin contestar (`FormularioSeccion.faltante`) sale en rojo desde que se abre la vista, con
 * «Falta responder esta pregunta.». Los errores de formato y del servidor salen al tocar o al guardar.
 *
 *   <app-aspirante-campo-ficha [formulario]="f" [campo]="campo" />
 *   <app-aspirante-campo-ficha [formulario]="f" [campo]="campo" [indice]="i" />   (ítem repetible)
 *
 * Un valor guardado que ya no está en el catálogo se conserva como opción «(registrado)»: la lista
 * nunca queda en blanco ni se pierde el dato.
 */
@Component({
  selector: 'app-aspirante-campo-ficha',
  standalone: true,
  imports: [NgTemplateOutlet, ReactiveFormsModule, MatIconModule, DireccionGuiadaComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './campo-ficha.component.html',
  styleUrl: './campo-ficha.component.css',
  host: {
    '[attr.data-ancho]': 'anchoEfectivo()',
    '[class.cf-host--oculto]': '!visible()',
    '[class.cf-host--falta]': 'faltante()',
  },
})
export class CampoFichaComponent {
  private readonly catalogos = inject(CatalogosAspiranteService);

  readonly formulario = input.required<FormularioSeccion>();
  readonly campo = input.required<CampoFicha>();
  /** Índice del ítem cuando el campo está en una subsección repetible. */
  readonly indice = input<number | null>(null);

  /** Lo que se lleva escrito en la lista con búsqueda (mientras está abierta). */
  readonly filtro = signal('');
  readonly abierto = signal(false);
  /** Opción resaltada con las flechas del teclado (-1: ninguna). */
  readonly activo = signal(-1);

  readonly meses = MESES_V2;
  readonly dias = DIAS;

  readonly control = computed(() => {
    const f = this.formulario();
    f.version();
    return f.control(this.campo().clave, this.indice(), this.campo().subseccion);
  });
  /**
   * Valor del control como dependencia de señales: `control()` devuelve el MISMO objeto aunque el
   * valor cambie, así que un computed que lee `control().value` debe leer también `version()`.
   */
  private valorVivo(): unknown {
    this.formulario().version();
    return this.control()?.value;
  }

  readonly visible = computed(() => this.formulario().campoVisible(this.campo(), this.indice()));
  /** El valor lo impone una regla (`valorFijo`: título por grado): se muestra con candado, no se elige. */
  readonly fijo = computed(() => this.formulario().valorFijo(this.campo(), this.indice()) !== null);
  /** La pregunta cuenta para InscripcionCampos y está sin contestar (con lo escrito). */
  readonly faltante = computed(() => this.formulario().faltante(this.campo(), this.indice()));
  readonly idDom = computed(() => idDomCampo(this.formulario().seccion.slug, this.campo().clave, this.indice()));
  readonly idAyuda = computed(() => this.idDom() + '-ayuda');
  readonly idError = computed(() => this.idDom() + '-error');
  readonly idLista = computed(() => this.idDom() + '-lista');
  readonly soloLecturaForm = computed(() => this.formulario().soloLectura);

  /**
   * «*» junto a la etiqueta, como `c.req` en el v2: la pregunta la cuenta InscripcionCampos (tiene
   * `pregunta`). Lo de solo lectura no lleva: no se puede contestar aquí.
   */
  readonly obligatorio = computed(() => !!this.campo().pregunta && this.campo().tipo !== 'solo-lectura');

  /** La fecha en tres listas ocupa la fila entera, como en el v2 (ahí van a lo ancho). */
  readonly anchoEfectivo = computed(() => {
    const c = this.campo();
    if (this.fechaEnTres()) return 'completo';
    return c.ancho ?? 'normal';
  });

  /** Fecha en tres listas (día · mes · año). En un ítem repetible (hijos) el v2 usa el calendario nativo. */
  readonly fechaEnTres = computed(() => this.campo().tipo === 'fecha' && this.indice() === null);

  /** Campos de los que depende y que aún no tienen valor (para «Elija primero…»). */
  readonly padresPendientes = computed<string[]>(() => {
    const c = this.campo();
    if (!c.dependeDe) return [];
    const claves = (Array.isArray(c.dependeDe) ? c.dependeDe : [c.dependeDe]) as string[];
    const valores = this.formulario().valoresDependencia(c, this.indice());
    return claves
      .filter((_, i) => normalizarComparable(Array.isArray(valores[i]) ? (valores[i] as unknown[]).join(',') : valores[i]) === '')
      .map((k) => this.formulario().seccion.campos.find((x) => x.clave === k)?.etiqueta ?? k);
  });

  readonly opciones = computed<readonly OpcionCatalogo[]>(() => {
    const c = this.campo();
    const f = this.formulario();
    const padres = f.valoresDependencia(c, this.indice());
    let base: readonly OpcionCatalogo[];
    if (c.catalogo) base = this.catalogos.opcionesPara(c.catalogo, padres);
    else if (c.opciones) base = c.opciones;
    else if (c.tipo === 'si-no') base = this.catalogos.opcionesPara('si_no');
    else base = [];
    // Valores guardados que no están en la lista: se conservan como opción para no perderlos.
    const actual = this.valorVivo();
    const actuales = (Array.isArray(actual) ? actual : [actual]).map((v) => String(v ?? '').trim()).filter(Boolean);
    // Un 0 en un campo «positivo» (tallas: la base guarda 0 cuando no hay talla) es «sin respuesta»,
    // no un valor viejo: no se ofrece como «0 (registrado)»; el campo sale vacío y en rojo.
    const sinRespuesta = (v: string) => tipoLlenoDe(c) === 'positivo' && !(Number(v) > 0);
    const faltan = actuales.filter((v) => !sinRespuesta(v)
      && !base.some((o) => normalizarComparable(o.valor) === normalizarComparable(v)));
    return faltan.length ? [...base, ...faltan.map((v) => ({ valor: v, etiqueta: `${v} (registrado)` }))] : base;
  });

  /**
   * Opciones de la lista con búsqueda, como `opcionesFiltradas` del v2: las que contienen lo escrito
   * (sin tildes ni mayúsculas); si nada casa se muestran TODAS, para que la persona vea qué sí puede elegir.
   */
  readonly opcionesFiltradas = computed<readonly OpcionCatalogo[]>(() => {
    const todas = this.opciones();
    const q = normalizarComparable(this.filtro());
    if (!q) return todas;
    const casan = todas.filter((o) => normalizarComparable(o.etiqueta).includes(q));
    return casan.length ? casan : todas;
  });

  readonly cargandoOpciones = computed(() => !!this.campo().catalogo && this.catalogos.estado() === 'cargando');

  /** Etiqueta de lo elegido en una lista de una opción ('' si no hay nada). */
  readonly etiquetaElegida = computed(() => {
    const v = this.valorVivo();
    if (v === null || v === undefined || v === '') return '';
    const n = normalizarComparable(v);
    return this.opciones().find((o) => normalizarComparable(o.valor) === n)?.etiqueta ?? String(v);
  });

  /** Texto de la caja de la lista: lo que va escribiendo (abierta) o la etiqueta de lo elegido (v2: textoVisible). */
  readonly textoCombo = computed(() => (this.abierto() ? this.filtro() : this.etiquetaElegida()));

  readonly placeholderCombo = computed(() => {
    const p = this.padresPendientes();
    if (p.length) return `Elija primero: ${p.join(', ')}`;
    return this.campo().placeholder ?? 'Escriba para buscar';
  });

  readonly tipoInput = computed(() => {
    switch (this.campo().tipo) {
      case 'numero': return 'number';
      case 'fecha': return 'date';
      case 'telefono': return 'tel';
      case 'correo': return 'email';
      default: return 'text';
    }
  });

  readonly inputMode = computed(() => {
    const c = this.campo();
    if (c.tipo === 'telefono' || c.validaciones?.soloDigitos) return 'numeric';
    if (c.tipo === 'numero') return 'decimal';
    if (c.tipo === 'correo') return 'email';
    return null;
  });

  readonly maxLargo = computed(() => {
    const c = this.campo();
    if (c.tipo === 'numero' || c.tipo === 'fecha') return null;
    if (c.tipo === 'telefono') return c.validaciones?.maximo ?? 10;
    return c.validaciones?.maximo ?? null;
  });

  readonly maxAtributo = computed(() => {
    const c = this.campo();
    if (c.tipo === 'fecha') return c.validaciones?.fechaNoFutura ? hoyIso() : null;
    if (c.tipo === 'numero') return c.validaciones?.maximo ?? null;
    return null;
  });

  readonly minAtributo = computed(() => {
    const c = this.campo();
    if (c.tipo === 'fecha') return c.validaciones?.fechaMinima ?? null;
    if (c.tipo === 'numero') return c.validaciones?.minimo ?? null;
    return null;
  });

  readonly enMayusculas = computed(() => this.campo().tipo === 'texto' && this.campo().mayusculas !== false);

  readonly textoSoloLectura = computed(() => {
    const v = this.valorVivo();
    const c = this.campo();
    const texto = Array.isArray(v) ? v.join(', ') : String(v ?? '');
    if (c.catalogo && texto) return this.catalogos.etiquetaDe(c.catalogo, texto) || texto;
    return texto || '—';
  });

  // ───────────────────────────── Fecha en tres listas ─────────────────────────────

  /** Lo último que la persona eligió en las tres listas (puede estar a medias). */
  private readonly partesElegidas = signal<PartesFecha | null>(null);
  /** «Febrero de 2001 no tiene 31 días.» (v2: alCambiarFecha). */
  readonly problemaFecha = signal('');

  /**
   * Partes que se ven: las elegidas mientras sigan siendo las del valor del control (también a
   * medias, cuando el control está vacío); si el valor cambió por fuera (descartar, recargar), las del valor.
   */
  readonly partes = computed<PartesFecha>(() => {
    const valor = String(this.valorVivo() ?? '');
    const elegidas = this.partesElegidas();
    if (elegidas && fechaDePartes(elegidas) === valor) return elegidas;
    return partesDeFecha(valor);
  });

  readonly anios = computed(() => aniosFecha(this.campo(), this.valorVivo()));

  /** «Usted tiene N años.» bajo la fecha de nacimiento, como el v2. */
  readonly edad = computed<number | null>(() => {
    if (!esFechaNacimiento(this.campo())) return null;
    const v = this.valorVivo();
    if (!fechaDeIso(v)) return null;
    const e = edadCumplida(v);
    return e !== null && e >= 0 ? e : null;
  });

  alCambiarParte(parte: keyof PartesFecha, evento: Event): void {
    const c = this.control();
    if (!c) return;
    const nuevas: PartesFecha = { ...this.partes(), [parte]: (evento.target as HTMLSelectElement).value };
    this.partesElegidas.set(nuevas);
    const iso = fechaDePartes(nuevas);
    const completa = !!(nuevas.d && nuevas.m && nuevas.a);
    this.problemaFecha.set(completa && !iso ? `${MESES_V2[+nuevas.m - 1]} de ${nuevas.a} no tiene ${nuevas.d} días.` : '');
    c.markAsDirty();
    c.markAsTouched();
    if (c.value !== iso) c.setValue(iso);
  }

  // ───────────────────────────── Lista con búsqueda (una opción) ─────────────────────────────

  abrir(): void {
    if (this.control()?.disabled || this.fijo()) return;
    this.filtro.set('');
    this.activo.set(-1);
    this.abierto.set(true);
  }

  /** La flecha muestra SIEMPRE la lista completa; si ya está abierta, la cierra. */
  alternarLista(evento: Event, entrada: HTMLInputElement): void {
    evento.preventDefault();
    evento.stopPropagation();
    if (this.abierto()) {
      this.abierto.set(false);
      this.filtro.set('');
      return;
    }
    entrada.focus();
    this.abrir();
  }

  alEscribir(evento: Event): void {
    this.filtro.set((evento.target as HTMLInputElement | null)?.value ?? '');
    this.activo.set(-1);
    this.abierto.set(true);
  }

  elegir(o: OpcionCatalogo | null): void {
    const c = this.control();
    this.filtro.set('');
    this.abierto.set(false);
    this.activo.set(-1);
    if (!c) return;
    c.markAsDirty();
    c.markAsTouched();
    c.setValue(o ? o.valor : '');
  }

  /**
   * Al salir sin elegir de la lista (v2: cerrar): si lo escrito coincide EXACTO con una opción se
   * toma esa, y si no se descarta el texto suelto (dejarlo haría creer que quedó guardado).
   */
  alSalir(): void {
    if (!this.abierto()) return;
    const t = normalizarComparable(this.filtro());
    const exacta = t ? this.opciones().find((o) => normalizarComparable(o.etiqueta) === t) : undefined;
    this.control()?.markAsTouched();
    if (exacta) {
      this.elegir(exacta);
      return;
    }
    this.filtro.set('');
    this.abierto.set(false);
    this.activo.set(-1);
  }

  /** Flechas para moverse, Enter para elegir, Escape para cerrar (el v2 no lo tiene; no estorba). */
  teclaCombo(evento: KeyboardEvent): void {
    const lista = this.opcionesFiltradas();
    switch (evento.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        evento.preventDefault();
        if (!this.abierto()) this.abrir();
        const paso = evento.key === 'ArrowDown' ? 1 : -1;
        const n = lista.length;
        if (!n) return;
        const siguiente = (this.activo() + paso + n) % n;
        this.activo.set(siguiente);
        if (typeof document !== 'undefined') {
          document.getElementById(this.idOpcion(siguiente))?.scrollIntoView?.({ block: 'nearest' });
        }
        return;
      }
      case 'Enter': {
        if (!this.abierto()) return;
        evento.preventDefault();
        const i = this.activo();
        if (i >= 0 && i < lista.length) this.elegir(lista[i]);
        else this.alSalir();
        return;
      }
      case 'Escape':
        if (this.abierto()) {
          evento.preventDefault();
          this.filtro.set('');
          this.abierto.set(false);
        }
        return;
    }
  }

  idOpcion(i: number): string {
    return `${this.idDom()}-op-${i}`;
  }

  esElegida(o: OpcionCatalogo): boolean {
    return normalizarComparable(o.valor) === normalizarComparable(this.control()?.value);
  }

  // ───────────────────────────── Varias respuestas (casillas) ─────────────────────────────

  marcado(o: OpcionCatalogo): boolean {
    const v = this.control()?.value;
    const n = normalizarComparable(o.valor);
    return Array.isArray(v) && v.some((x) => normalizarComparable(x) === n);
  }

  alternar(o: OpcionCatalogo): void {
    const c = this.control();
    if (!c || c.disabled) return;
    const actual: unknown[] = Array.isArray(c.value) ? [...c.value] : [];
    const n = normalizarComparable(o.valor);
    const i = actual.findIndex((x) => normalizarComparable(x) === n);
    if (i > -1) actual.splice(i, 1);
    else actual.push(o.valor);
    c.markAsDirty();
    c.markAsTouched();
    c.setValue(actual);
  }

  // ───────────────────────────── Error bajo el campo ─────────────────────────────

  /**
   * El campo se pinta en rojo: lo que falta (siempre), o un error de formato/servidor ya tocado o
   * tras intentar guardar (marcarTodo). Se evalúa en cada detección de cambios.
   */
  enRojo(): boolean {
    if (this.faltante()) return true;
    if (this.problemaFecha()) return true;
    const c = this.control();
    if (!c || c.disabled || !c.invalid) return false;
    return c.touched || c.dirty;
  }

  /** Primero el error del servidor; luego el de la fecha que no existe; luego «Falta…»; luego el de formato. */
  mensaje(): string {
    const errores = this.control()?.errors;
    if (errores?.['servidor']) return String(errores['servidor']);
    if (this.problemaFecha()) return this.problemaFecha();
    if (this.faltante()) return MENSAJE_FALTA;
    return mensajeError(this.campo(), errores);
  }

  /** Ids que describen el campo (ayuda y error) para lectores de pantalla. */
  describePor(): string | null {
    const ids: string[] = [];
    if (this.campo().ayuda || this.padresPendientes().length) ids.push(this.idAyuda());
    if (this.enRojo() && this.mensaje()) ids.push(this.idError());
    return ids.length ? ids.join(' ') : null;
  }

  readonly mensajeFalta = MENSAJE_FALTA;
}
