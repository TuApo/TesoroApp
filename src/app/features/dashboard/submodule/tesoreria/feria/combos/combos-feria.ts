import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, signal, viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

import { ModoPruebaComer } from '../../../comercializadora/compartido/modo-prueba';
import { EdicionCombo, EditorCombo, ResultadoEditorCombo } from '../../../comercializadora/compartido/editor-combo';
import { ContenidoFeria, MercadosApi } from '../../../comercializadora/servicios/mercados-api';
import { firstValueFrom, forkJoin } from 'rxjs';

import { ErrorApi, ErrorVisible, leerErrorApi } from '../../autorizaciones/utiles/errores';
import { aNumero, conMiles, fechaHora, montoAlEntrar, montoAlSalir, pesos, tieneCentavos } from '../../autorizaciones/utiles/formato';
import { ComboFeria, CondicionesFeria, DatosCombo, FeriaApi } from '../servicios/feria-api';
import { ImagenesCombos } from '../servicios/imagenes-combos';
import { ComposicionComboFeria } from './composicion-combo';
import { ImagenReducida, MENSAJE_IMAGEN_ILEGIBLE, reducirImagen } from './reducir-imagen';

/** Categorías que se proponen al escribir (además de las que ya usan los combos). No son una lista cerrada. */
export const CATEGORIAS_SUGERIDAS = ['Aseo', 'Mercado', 'Útiles'];

export const MENSAJE_SIN_PERMISO_COMBOS =
  'Crear, cambiar y ordenar combos lo hace quien administra la feria (Comercializadora o Tesorería). '
  + 'Con tu usuario puedes consultarlos y vender.';

/**
 * Combos de feria: la «tienda» pequeña que se vende con un toque en la pestaña Venta.
 *
 * Quien administra la feria crea combos, les cambia el precio y la categoría, los activa o
 * desactiva y los ordena (es el orden de los botones al vender). Un combo no se borra: se
 * desactiva, y las ventas ya hechas conservan el precio con el que salieron.
 *
 * Cada combo puede llevar una imagen (opcional), que se ve en la lista y en el botón al vender. Se elige
 * en el formulario, se achica en el equipo (800 px) y se SUBE AL GUARDAR: al crear, primero se crea el
 * combo y con su id se sube la imagen. Si el combo quedó pero la imagen no, se dice y el formulario sigue
 * abierto con ese combo (volver a guardar no crea otro).
 *
 * La pestaña la ve cualquiera que abra la pantalla; quién puede cambiar algo lo decide el servidor
 * (`puede_administrar` y, en último término, un 403 que aquí se explica). Los largos de los textos
 * y el precio máximo también vienen del servidor: no hay ningún número quemado.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-feria-combos',
  standalone: true,
  imports: [MatIconModule, ComposicionComboFeria, ModoPruebaComer, EditorCombo],
  templateUrl: './combos-feria.html',
  styleUrls: [
    '../../../treasury/styles/tesoreria-comun.css',
    '../../autorizaciones/estilos/autorizaciones.css',
    '../estilos/feria.css',
    './combos-feria.css',
  ],
})
export class CombosFeria {
  /**
   * Letrero «Modo prueba» (ronda 2, 24-nov). Dentro de «Combos y productos» va en false: ya lo pone la cabecera del
   * módulo. Como pestaña de Bono feria el enrutador lo deja en `undefined` (enlace de entradas por ruta): se muestra.
   */
  readonly modoPrueba = input(true);

  private readonly api = inject(FeriaApi);
  readonly imagenes = inject(ImagenesCombos);
  private readonly mercados = inject(MercadosApi);

  private readonly campoNombre = viewChild<ElementRef<HTMLInputElement>>('campoNombre');
  private readonly botonNuevo = viewChild<ElementRef<HTMLButtonElement>>('botonNuevo');

  readonly pesos = pesos;
  readonly fechaHora = fechaHora;
  readonly sinPermisoTexto = MENSAJE_SIN_PERMISO_COMBOS;

  // ── Lista ─────────────────────────────────────────────────────────────────────────────────────
  readonly cargando = signal(true);
  readonly errorCarga = signal<ErrorApi | null>(null);
  readonly combos = signal<ComboFeria[]>([]);
  readonly condiciones = signal<CondicionesFeria | null>(null);
  /** El servidor respondió 403 a un cambio: desde ahí la pestaña queda de solo consulta. */
  readonly negado = signal(false);

  // ── Formulario (crear o editar) ───────────────────────────────────────────────────────────────
  readonly abierto = signal(false);
  readonly editando = signal<ComboFeria | null>(null);
  readonly nombre = signal('');
  readonly categoria = signal('');
  readonly precioTexto = signal('');
  readonly descripcion = signal('');
  readonly intentado = signal(false);
  readonly guardando = signal(false);
  readonly errorGuardar = signal<ErrorApi | null>(null);

  // ── Imagen del combo (en el formulario; se sube al guardar) ───────────────────────────────────
  /** La imagen elegida, ya achicada, que se subirá al guardar. */
  readonly imagenNueva = signal<ImagenReducida | null>(null);
  /** URL local de la vista previa de {@link imagenNueva}. */
  readonly previaNueva = signal<string | null>(null);
  /** Se tocó «Quitar imagen» sobre la que ya tenía el combo: se quita al guardar. */
  readonly quitarImagenMarcada = signal(false);
  /** Leyendo y achicando la foto elegida. */
  readonly preparandoImagen = signal(false);
  readonly subiendoImagen = signal(false);
  /** La foto elegida no se pudo leer (texto para la persona). */
  readonly errorImagen = signal<string | null>(null);
  /** El combo se guardó pero la imagen no se subió (o no se quitó). */
  readonly avisoImagen = signal<string | null>(null);
  /** Lo que achica la foto. Visible para las pruebas (en node no hay canvas). */
  reducir: (archivo: Blob) => Promise<ImagenReducida> = archivo => reducirImagen(archivo);

  // ── C-A5 (reunión del 24-nov): qué lleva cada combo, con productos del catálogo de la comercializadora ──
  /** `combo_id → contenido`. Vacío si el servidor aún no lo tiene (se ve la lista como antes). */
  readonly contenidos = signal<Record<string, ContenidoFeria>>({});
  /** El servidor ya sabe guardar qué lleva cada combo (ronda 3). Mientras no, no se ofrece «Productos y precio». */
  readonly contenidoDisponible = signal(false);
  readonly editorProductos = signal<ComboFeria | null>(null);
  readonly inicialProductos = signal<EdicionCombo | null>(null);
  readonly guardandoProductos = signal(false);
  readonly errorProductos = signal<string | null>(null);

  // ── Acciones sobre la lista ───────────────────────────────────────────────────────────────────
  /** Combo con un cambio de estado en curso. */
  readonly cambiando = signal<number | null>(null);
  readonly ordenando = signal(false);
  readonly errorAccion = signal<ErrorApi | null>(null);
  readonly aviso = signal<string | null>(null);

  private ocupado = false;
  private enfocarNombrePendiente = false;
  private enfocarNuevoPendiente = false;
  /** Sube con cada foto elegida: si se eligen dos seguidas, gana la última. */
  private turnoImagen = 0;

  readonly puedeAdministrar = computed(() => !this.negado() && this.condiciones()?.puede_administrar !== false);

  readonly activos = computed(() => this.combos().filter(c => c.activo).length);

  /**
   * El precio sale de la REGLA ÚNICA de montos del mostrador (`autorizaciones/utiles/formato.ts`): el
   * campo no se reescribe mientras se teclea, la coma (o un punto con 1-2 cifras al final) es decimal y
   * los centavos se ignoran avisándolo. Antes se reescribía en cada tecla y «4800,00» terminaba en 480.000.
   */
  readonly precio = computed(() => aNumero(this.precioTexto()));

  /** El precio escrito trae centavos: no se envían y se dice cuánto se toma. */
  readonly avisoCentavos = computed<string | null>(() => {
    const precio = this.precio();
    return precio !== null && tieneCentavos(this.precioTexto()) ? `Sin centavos: se toma ${pesos(precio)}.` : null;
  });

  readonly nombreMaximo = computed(() => this.condiciones()?.nombre_maximo ?? null);

  readonly categorias = computed(() => {
    const usadas = this.combos().map(c => (c.categoria ?? '').trim()).filter(c => c.length > 0);
    return Array.from(new Set([...usadas, ...CATEGORIAS_SUGERIDAS])).sort((a, b) => a.localeCompare(b, 'es'));
  });

  readonly errorNombre = computed<string | null>(() => {
    const nombre = this.nombre().trim();
    if (nombre.length < 2) return this.intentado() ? 'Escribe el nombre del combo.' : null;
    const maximo = this.nombreMaximo();
    if (maximo !== null && nombre.length > maximo) return `El nombre admite hasta ${maximo} caracteres (tiene ${nombre.length}).`;
    return null;
  });

  readonly errorPrecio = computed<string | null>(() => {
    const precio = this.precio();
    if (precio === null) return this.intentado() ? 'Escribe el precio del combo.' : null;
    if (precio <= 0) return 'El precio debe ser mayor que cero.';
    const maximo = this.condiciones()?.monto_maximo ?? null;
    if (maximo !== null && maximo > 0 && precio > maximo) {
      return `Supera el máximo por operación de las reglas de mercado (${pesos(maximo)}): no se podría vender.`;
    }
    return null;
  });

  readonly puedeGuardar = computed(() =>
    !this.guardando() && this.nombre().trim().length >= 2 && this.precio() !== null && !this.errorNombre() && !this.errorPrecio());

  /** El campo de imagen se ofrece salvo que el servidor no tenga imágenes de combos (sin ese lote). */
  readonly conImagenes = computed(() => this.imagenes.disponible() !== false);

  /** Si el combo que se edita tiene imagen guardada en el servidor. */
  readonly tieneImagenGuardada = computed(() => {
    const combo = this.editando();
    return !!combo && this.imagenes.tiene(combo.id);
  });

  /** Lo que se ve en la vista previa: la foto recién elegida, o la que ya tiene el combo (salvo que se vaya a quitar). */
  readonly vistaPrevia = computed<string | null>(() => {
    const nueva = this.previaNueva();
    if (nueva) return nueva;
    const combo = this.editando();
    return combo && !this.quitarImagenMarcada() ? this.imagenes.url(combo.id) : null;
  });

  /** Hay algo que quitar: la foto recién elegida o la que ya tenía el combo. */
  readonly puedeQuitarImagen = computed(() =>
    !!this.imagenNueva() || (this.tieneImagenGuardada() && !this.quitarImagenMarcada()));

  constructor() {
    this.cargar();
    inject(DestroyRef).onDestroy(() => this.descartarImagenNueva());

    effect(() => {
      const campo = this.campoNombre();
      if (campo && this.enfocarNombrePendiente) {
        this.enfocarNombrePendiente = false;
        campo.nativeElement.focus();
        campo.nativeElement.select();
      }
    });
    effect(() => {
      const boton = this.botonNuevo();
      if (boton && this.enfocarNuevoPendiente) {
        this.enfocarNuevoPendiente = false;
        boton.nativeElement.focus();
      }
    });
  }

  // ── Carga ─────────────────────────────────────────────────────────────────────────────────────

  cargar(): void {
    this.cargando.set(true);
    this.errorCarga.set(null);
    this.imagenes.refrescar();
    forkJoin({ combos: this.api.combos(false), condiciones: this.api.condiciones() }).subscribe({
      next: r => {
        this.combos.set(r.combos ?? []);
        this.condiciones.set(r.condiciones ?? null);
        this.cargando.set(false);
        this.cargarContenidos();
      },
      error: e => {
        this.cargando.set(false);
        this.errorCarga.set(leerErrorApi(e, 'No se pudieron cargar los combos.'));
      },
    });
  }

  /** C-A5: lo que lleva cada combo. Si falla (servidor sin la V52.81), la lista sigue igual, sin esa línea. */
  cargarContenidos(): void {
    this.mercados.contenidosFeria().subscribe({
      next: r => { this.contenidos.set(r?.combos ?? {}); this.contenidoDisponible.set(true); },
      error: () => { this.contenidos.set({}); this.contenidoDisponible.set(false); },
    });
  }

  contenidoDe(c: ComboFeria): ContenidoFeria | null {
    const x = this.contenidos()[String(c.id)];
    return x && x.items.length ? x : null;
  }

  /** «2 × Jabón, 1 × Escoba y 3 más». */
  resumenContenido(c: ComboFeria): string {
    const x = this.contenidoDe(c);
    if (!x) return '';
    const partes = x.items.slice(0, 3).map(i => `${i.cantidad} × ${i.nombre}`);
    return partes.join(', ') + (x.items.length > 3 ? ` y ${x.items.length - 3} más` : '');
  }

  abrirProductos(c: ComboFeria): void {
    this.errorProductos.set(null);
    this.inicialProductos.set({
      nombre: c.nombre, precio: Math.round(Number(c.precio) || 0), descripcion: c.descripcion, activo: c.activo,
      items: (this.contenidoDe(c)?.items ?? []).map(i => ({ producto_id: i.producto_id, cantidad: i.cantidad })),
    });
    this.editorProductos.set(c);
  }

  cerrarProductos(): void {
    if (this.guardandoProductos()) return;
    this.editorProductos.set(null);
    this.inicialProductos.set(null);
  }

  /** Guarda nombre, precio y descripción (si cambiaron) en el combo de feria, y lo que lleva en el catálogo. */
  async guardarProductos(r: ResultadoEditorCombo): Promise<void> {
    const c = this.editorProductos();
    if (!c || this.guardandoProductos()) return;
    this.guardandoProductos.set(true);
    this.errorProductos.set(null);
    try {
      const cambios: Partial<DatosCombo> = {};
      if (r.nombre !== c.nombre) cambios.nombre = r.nombre;
      if (r.precio !== Math.round(Number(c.precio) || 0)) cambios.precio = r.precio;
      if ((r.descripcion ?? null) !== (c.descripcion ?? null)) cambios.descripcion = r.descripcion;
      if (Object.keys(cambios).length) {
        const nuevo = await firstValueFrom(this.api.editarCombo(c.id, cambios));
        this.combos.update(cs => cs.map(x => x.id === c.id ? nuevo : x));
      }
      const contenido = await firstValueFrom(this.mercados.cambiarContenidoFeria(c.id, r.items));
      this.contenidos.update(m => ({ ...m, [String(c.id)]: contenido }));
      this.aviso.set(`«${r.nombre}» quedó con ${contenido.unidades} ${contenido.unidades === 1 ? 'unidad' : 'unidades'} a ${pesos(r.precio)}.`);
      this.editorProductos.set(null);
      this.inicialProductos.set(null);
    } catch (e) {
      this.errorProductos.set(leerErrorApi(e, 'No se guardaron los productos del combo.').mensaje);
    } finally {
      this.guardandoProductos.set(false);
    }
  }

  // ── Formulario ────────────────────────────────────────────────────────────────────────────────

  nuevo(): void {
    this.abrir(null);
  }

  editar(combo: ComboFeria): void {
    this.abrir(combo);
  }

  private abrir(combo: ComboFeria | null): void {
    if (this.guardando()) return;
    this.editando.set(combo);
    this.nombre.set(combo?.nombre ?? '');
    this.categoria.set(combo?.categoria ?? '');
    this.precioTexto.set(combo ? conMiles(combo.precio) : '');
    this.descripcion.set(combo?.descripcion ?? '');
    this.intentado.set(false);
    this.errorGuardar.set(null);
    this.aviso.set(null);
    this.limpiarImagen();
    this.enfocarNombrePendiente = true;
    this.abierto.set(true);
  }

  cancelar(): void {
    if (this.guardando()) return;
    this.abierto.set(false);
    this.editando.set(null);
    this.errorGuardar.set(null);
    this.limpiarImagen();
    this.enfocarNuevoPendiente = true;
  }

  /** Mientras se teclea NO se toca el campo: lo que se ve es lo que se escribió. */
  alEscribirPrecio(campo: HTMLInputElement): void {
    this.precioTexto.set(campo.value);
    this.errorGuardar.set(null);
  }

  /** Al salir: el valor entero con puntos de miles, exactamente lo que se guardará. */
  alSalirDelPrecio(campo: HTMLInputElement): void {
    const texto = montoAlSalir(campo.value);
    campo.value = texto;
    this.precioTexto.set(texto);
  }

  /** Al entrar: solo las cifras del valor, para corregir sin que un punto de miles cambie de sentido. */
  alEntrarAlPrecio(campo: HTMLInputElement): void {
    if (this.avisoCentavos()) return;     // que se siga viendo lo que se escribió y por qué no se toma entero
    const texto = montoAlEntrar(campo.value);
    campo.value = texto;
    this.precioTexto.set(texto);
  }

  async guardar(evento?: Event): Promise<void> {
    evento?.preventDefault();
    if (this.ocupado || this.preparandoImagen()) return;
    this.intentado.set(true);
    const precio = this.precio();
    if (!this.puedeGuardar() || precio === null) {
      if (this.errorNombre() || this.nombre().trim().length < 2) this.campoNombre()?.nativeElement.focus();
      return;
    }

    const datos: DatosCombo = {
      nombre: this.nombre().trim(),
      categoria: this.categoria().trim() || null,
      precio,
      descripcion: this.descripcion().trim() || null,
    };
    const actual = this.editando();
    const conCambioDeImagen = !!this.imagenNueva() || this.quitarImagenMarcada();
    // Si solo cambia la imagen (o se vuelve a intentar subirla), los datos no se reenvían.
    const soloImagen = !!actual && conCambioDeImagen && mismosDatos(actual, datos);
    this.ocupado = true;
    this.guardando.set(true);
    this.errorGuardar.set(null);
    this.avisoImagen.set(null);
    try {
      const guardado: ComboFeria = soloImagen && actual
        ? actual
        : await firstValueFrom(actual ? this.api.editarCombo(actual.id, datos) : this.api.crearCombo(datos));
      if (!soloImagen) {
        this.combos.update(lista => actual ? lista.map(c => (c.id === guardado.id ? guardado : c)) : [...lista, guardado]);
      }

      // El combo ya quedó (con su id): ahora la imagen.
      const imagen = await this.guardarImagen(guardado.id);
      if (imagen.error) {
        // No se pierde el combo: el formulario sigue abierto con él (volver a guardar no crea otro) y con la foto elegida.
        this.editando.set(guardado);
        this.avisoImagen.set(imagen.quitar
          ? `El combo se guardó, pero la imagen no se quitó: ${imagen.error.mensaje}`
          : `El combo se guardó, pero la imagen no se subió: ${imagen.error.mensaje}`);
        return;
      }

      const sobreImagen = imagen.hecho === 'subida' ? ' Quedó con su imagen.' : imagen.hecho === 'quitada' ? ' Quedó sin imagen.' : '';
      this.aviso.set(soloImagen
        ? (imagen.hecho === 'subida' ? `Se guardó la imagen de «${guardado.nombre}».` : `Se quitó la imagen de «${guardado.nombre}».`)
        : actual
          ? (actual.precio !== guardado.precio
            ? `«${guardado.nombre}» ahora vale ${pesos(guardado.precio)}. Las ventas ya hechas conservan su precio.${sobreImagen}`
            : `Se guardaron los cambios de «${guardado.nombre}».${sobreImagen}`)
          : `Se creó el combo «${guardado.nombre}» a ${pesos(guardado.precio)}. Ya aparece en la pestaña Venta.${sobreImagen}`);
      this.abierto.set(false);
      this.editando.set(null);
      this.enfocarNuevoPendiente = true;
    } catch (e) {
      const error = leerErrorApi(e, 'No se pudo guardar el combo. Inténtalo de nuevo.');
      if (error.sinPermiso) this.negar();
      else this.errorGuardar.set(error);
    } finally {
      this.ocupado = false;
      this.guardando.set(false);
    }
  }

  // ── Imagen ────────────────────────────────────────────────────────────────────────────────────

  /** La persona eligió una foto (cámara o galería): se lee y se achica ya, para la vista previa. Se sube al guardar. */
  async alElegirImagen(campo: HTMLInputElement): Promise<void> {
    const archivo = campo.files?.[0] ?? null;
    campo.value = '';                        // así elegir otra vez la misma foto vuelve a avisar
    if (!archivo || this.guardando()) return;
    const turno = ++this.turnoImagen;
    this.errorImagen.set(null);
    this.avisoImagen.set(null);
    this.preparandoImagen.set(true);
    try {
      const reducida = await this.reducir(archivo);
      if (turno !== this.turnoImagen) return;
      this.ponerImagenNueva(reducida);
      this.quitarImagenMarcada.set(false);
    } catch (e) {
      if (turno !== this.turnoImagen) return;
      this.errorImagen.set(e instanceof ErrorVisible ? e.message : MENSAJE_IMAGEN_ILEGIBLE);
    } finally {
      if (turno === this.turnoImagen) this.preparandoImagen.set(false);
    }
  }

  /** «Quitar imagen»: suelta la foto recién elegida y, si el combo ya tenía una, la quita al guardar. */
  quitarImagen(): void {
    if (this.guardando()) return;
    this.turnoImagen++;
    this.preparandoImagen.set(false);
    this.descartarImagenNueva();
    this.errorImagen.set(null);
    this.avisoImagen.set(null);
    this.quitarImagenMarcada.set(this.tieneImagenGuardada());
  }

  /** «No quitar»: deja la imagen que ya tenía el combo. */
  conservarImagen(): void {
    if (this.guardando()) return;
    this.quitarImagenMarcada.set(false);
  }

  /** Sube o quita la imagen del combo ya guardado. Nunca lanza: devuelve qué pasó. */
  private async guardarImagen(comboId: number): Promise<{ hecho: 'subida' | 'quitada' | null; quitar: boolean; error: ErrorApi | null }> {
    const nueva = this.imagenNueva();
    const quitar = !nueva && this.quitarImagenMarcada();
    if (!nueva && !quitar) return { hecho: null, quitar: false, error: null };
    this.subiendoImagen.set(true);
    try {
      if (nueva) {
        const subida = await firstValueFrom(this.api.subirImagen(comboId, nueva.blob, nueva.nombre));
        this.imagenes.recordar(comboId, subida?.version, nueva.blob);
        this.descartarImagenNueva();
      } else {
        await firstValueFrom(this.api.quitarImagen(comboId));
        this.imagenes.olvidar(comboId);
        this.quitarImagenMarcada.set(false);
      }
      this.imagenes.refrescar();
      return { hecho: nueva ? 'subida' : 'quitada', quitar, error: null };
    } catch (e) {
      return {
        hecho: null, quitar,
        error: leerErrorApi(e, quitar ? 'No se pudo quitar la imagen. Inténtalo de nuevo.' : 'No se pudo subir la imagen. Inténtalo de nuevo.'),
      };
    } finally {
      this.subiendoImagen.set(false);
    }
  }

  private ponerImagenNueva(imagen: ImagenReducida): void {
    this.descartarImagenNueva();
    let url: string | null = null;
    try {
      url = URL.createObjectURL(imagen.blob);
    } catch {
      url = null;                            // sin vista previa, pero la foto se sube igual
    }
    this.imagenNueva.set(imagen);
    this.previaNueva.set(url);
  }

  private descartarImagenNueva(): void {
    const url = this.previaNueva();
    if (url) {
      try { URL.revokeObjectURL(url); } catch { /* ya estaba suelta */ }
    }
    this.previaNueva.set(null);
    this.imagenNueva.set(null);
  }

  private limpiarImagen(): void {
    this.turnoImagen++;
    this.descartarImagenNueva();
    this.quitarImagenMarcada.set(false);
    this.preparandoImagen.set(false);
    this.errorImagen.set(null);
    this.avisoImagen.set(null);
  }

  // ── Activar, desactivar y ordenar ─────────────────────────────────────────────────────────────

  async cambiarEstado(combo: ComboFeria): Promise<void> {
    if (this.ocupado) return;
    this.ocupado = true;
    this.cambiando.set(combo.id);
    this.errorAccion.set(null);
    this.aviso.set(null);
    try {
      const guardado = await firstValueFrom(this.api.estadoCombo(combo.id, !combo.activo));
      this.combos.update(lista => lista.map(c => (c.id === guardado.id ? guardado : c)));
      this.aviso.set(guardado.activo
        ? `«${guardado.nombre}» vuelve a venderse.`
        : `«${guardado.nombre}» ya no aparece al vender. Sus ventas siguen en el listado.`);
    } catch (e) {
      const error = leerErrorApi(e, 'No se pudo cambiar el estado del combo.');
      if (error.sinPermiso) this.negar();
      else this.errorAccion.set(error);
    } finally {
      this.ocupado = false;
      this.cambiando.set(null);
    }
  }

  /** Sube (`-1`) o baja (`+1`) un combo en el orden de los botones. */
  async mover(combo: ComboFeria, paso: -1 | 1): Promise<void> {
    if (this.ocupado) return;
    const antes = this.combos();
    const desde = antes.findIndex(c => c.id === combo.id);
    const hasta = desde + paso;
    if (desde < 0 || hasta < 0 || hasta >= antes.length) return;

    const despues = [...antes];
    [despues[desde], despues[hasta]] = [despues[hasta], despues[desde]];
    this.ocupado = true;
    this.ordenando.set(true);
    this.errorAccion.set(null);
    this.aviso.set(null);
    // Se pinta ya el orden nuevo; si el servidor no lo acepta, vuelve el anterior.
    this.combos.set(despues);
    try {
      const guardados = await firstValueFrom(this.api.ordenarCombos(despues.map(c => c.id)));
      if (Array.isArray(guardados) && guardados.length) this.combos.set(guardados);
    } catch (e) {
      this.combos.set(antes);
      const error = leerErrorApi(e, 'No se pudo guardar el orden de los combos.');
      if (error.sinPermiso) this.negar();
      else this.errorAccion.set(error);
    } finally {
      this.ocupado = false;
      this.ordenando.set(false);
    }
  }

  private negar(): void {
    this.negado.set(true);
    this.abierto.set(false);
    this.editando.set(null);
    this.limpiarImagen();
  }
}

/** Lo que se va a mandar es lo mismo que ya tiene el combo (nombre, categoría, precio y descripción). */
function mismosDatos(combo: ComboFeria, datos: DatosCombo): boolean {
  const texto = (v: string | null | undefined) => (v ?? '').trim();
  return texto(combo.nombre) === texto(datos.nombre)
    && texto(combo.categoria) === texto(datos.categoria)
    && Number(combo.precio) === Number(datos.precio)
    && texto(combo.descripcion) === texto(datos.descripcion);
}
