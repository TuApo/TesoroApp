import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, inject, signal, viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { EdicionCombo, EditorCombo, ResultadoEditorCombo, conMiles, leerPesos } from '../compartido/editor-combo';
import { NavegacionComer } from '../compartido/navegacion-comer';
import { PasoRecorrido } from '../compartido/recorrido-comer';
import { ImagenesCatalogo } from '../servicios/imagenes-catalogo';
import {
  ComboOficina, DatosProducto, MercadosApi, ProductoCatalogo, ResultadoCarga,
} from '../servicios/mercados-api';
import { leerErrorApi, leerErrorDeEscritura } from '../utiles/errores';
import { pesos } from '../utiles/formato';
import { descargarBlob } from '../../tesoreria/autorizaciones/utiles/formato';
import { reducirImagen } from '../../tesoreria/feria/combos/reducir-imagen';

/** La foto elegida en el formulario del producto, ya achicada, con su vista previa local (objectURL). */
interface FotoElegida { blob: Blob; nombre: string; url: string }

/** Texto sencillo de un fallo con la foto: el de la pantalla (no es imagen, muy pesada…) o el del servidor. */
function mensajeDeFoto(e: unknown, porDefecto: string): string {
  return e instanceof Error && !(e as { status?: number }).status ? e.message : leerErrorDeEscritura(e, porDefecto).mensaje;
}

function soltarUrl(url: string | null | undefined): void {
  if (!url) return;
  try { URL.revokeObjectURL(url); } catch { /* ya estaba suelta */ }
}

/** C-A5 (reunión del 24-nov): los combos de FERIA salieron de aquí; viven solo en Bono feria. */
type Pestana = 'oficina' | 'productos';

const GUIA: PasoRecorrido[] = [
  { ancla: 'ct-pestanas', titulo: 'Dos cosas distintas', texto: 'Combos de oficina (los mercados que mandas a las oficinas) y el catálogo de productos. Los combos de feria están en Bono feria › Combos.' },
  { ancla: 'ct-nuevo-combo', titulo: 'Crear un combo de oficina', texto: 'Se abre una ventana: nombre, precio y foto; busca en el catálogo lo que lleva y pon las cantidades. Aparece en «Enviar mercados» y en las oficinas.' },
  { ancla: 'ct-precio-rapido', titulo: 'El precio de la semana', texto: 'Cambia el precio directo en la tarjeta del combo y toca «Guardar precio»: no hace falta abrirlo.' },
  { ancla: 'ct-excel', titulo: 'Cargar el listado de productos', texto: 'Descarga la plantilla, llénala y súbela. Antes de guardar ves qué pasa con cada fila; si una tiene error, no se guarda nada.' },
];

/**
 * «Combos y productos» (C3, C4, C5): lo que vende la comercializadora.
 *
 *  - Combos de oficina: los mercados que se mandan a las oficinas (Combo aseo, 75, 120…), con precio estándar, foto
 *    y lo que lleva cada uno. Son los que aparecen en «Enviar» y en «Recibir y vender».
 *  - Combos de feria: los pequeños que se venden en la feria con el Bono feria (la misma pantalla de siempre).
 *  - Productos: el catálogo, uno a uno o con la plantilla de Excel (se revisa antes de guardar).
 */
@Component({
  selector: 'app-comer-catalogo',
  standalone: true,
  imports: [FormsModule, MatIconModule, NavegacionComer, EditorCombo],
  providers: [ImagenesCatalogo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './catalogo-comer.html',
  styleUrls: ['../../treasury/styles/tesoreria-comun.css', '../estilos/comercializadora.css', '../estilos/mercados.css', './catalogo-comer.css'],
})
export class CatalogoComer {
  private readonly api = inject(MercadosApi);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly imagenes = inject(ImagenesCatalogo);
  readonly pesos = pesos;
  readonly guia = GUIA;

  readonly pestana = signal<Pestana>('oficina');
  readonly combos = signal<ComboOficina[]>([]);
  readonly productos = signal<ProductoCatalogo[]>([]);
  readonly categorias = signal<string[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);

  // Editor de combo (ventana, C-A4)
  readonly editor = signal<ComboOficina | 'nuevo' | null>(null);
  readonly inicialEditor = signal<EdicionCombo | null>(null);
  readonly guardando = signal(false);
  readonly errorEditor = signal<string | null>(null);
  readonly avisoCombo = signal<string | null>(null);
  /** C-A6: solo la comercializadora agrega productos al catálogo (el servidor lo exige igual). */
  readonly puedeAgregarProductos = signal(false);
  /** Llegaron con `?pestana=feria` (enlace viejo): se les dice dónde quedaron los combos de feria. */
  readonly pidioFeria = signal(false);
  // Precio de la semana en la tarjeta
  readonly preciosRapidos = signal<Record<number, string>>({});
  readonly guardandoPrecio = signal<number | null>(null);
  readonly errorPrecio = signal<string | null>(null);

  // Productos
  readonly filtroProductos = signal('');
  readonly pEditando = signal<ProductoCatalogo | 'nuevo' | null>(null);
  readonly pCodigo = signal('');
  readonly pNombre = signal('');
  readonly pCategoria = signal('');
  readonly pPrecio = signal('');
  readonly pActivo = signal(true);
  /** R4-C1: la unidad y la descripción ya las admite el servidor (DatosProducto); antes no estaban en el formulario. */
  readonly pUnidad = signal('');
  readonly pDescripcion = signal('');
  readonly errorProducto = signal<string | null>(null);
  readonly okProducto = signal<string | null>(null);
  // R4-C1 (reunión del 27-nov): foto al crear o editar un producto, como en el combo.
  readonly pFoto = signal<FotoElegida | null>(null);
  readonly pQuitarFoto = signal(false);
  readonly errorFoto = signal<string | null>(null);
  readonly preparandoFoto = signal(false);
  private readonly formProducto = viewChild<ElementRef<HTMLElement>>('formProducto');
  private readonly injector = inject(Injector);

  // Carga por Excel
  readonly archivo = signal<File | null>(null);
  readonly previa = signal<ResultadoCarga | null>(null);
  readonly cargandoExcel = signal(false);
  readonly errorExcel = signal<string | null>(null);
  readonly okExcel = signal<string | null>(null);

  readonly productosFiltrados = computed(() => {
    const q = this.filtroProductos().trim().toLowerCase();
    if (!q) return this.productos();
    return this.productos().filter(p => p.nombre.toLowerCase().includes(q) || p.codigo.toLowerCase().includes(q)
      || (p.categoria ?? '').toLowerCase().includes(q));
  });

  /** Las unidades que ya usa el catálogo (und, kg, paquete…), para sugerirlas en el formulario. */
  readonly unidades = computed(() => {
    const u = new Set(['und']);
    for (const p of this.productos()) if (p.unidad?.trim()) u.add(p.unidad.trim());
    return [...u].sort((a, b) => a.localeCompare(b, 'es'));
  });

  /** Lo que se ve en el pozo de la foto: la recién elegida, o la que ya tiene el producto (si no se pidió quitarla). */
  readonly fotoProductoVista = computed<string | null>(() => {
    const nueva = this.pFoto();
    if (nueva) return nueva.url;
    const p = this.pEditando();
    if (!p || p === 'nuevo' || this.pQuitarFoto()) return null;
    return this.imagenes.url('PRODUCTO', p.id, p.imagen_version);
  });

  constructor() {
    const p = this.ruta.snapshot.queryParamMap.get('pestana');
    if (p === 'productos' || p === 'oficina') this.pestana.set(p);
    if (p === 'feria') this.pidioFeria.set(true);
    void this.cargar().then(() => this.abrirLoPedido());
    void firstValueFrom(this.api.misOficinas()).then(m => this.puedeAgregarProductos.set(m.es_comercializadora)).catch(() => undefined);
    inject(DestroyRef).onDestroy(() => soltarUrl(this.pFoto()?.url));
  }

  /**
   * Desde la vitrina: `?editar=<id>` abre ese producto para editar; `?pestana=oficina&nuevo=1`, el combo nuevo;
   * `?pestana=productos&nuevo=producto` (R4-C1, también desde «Enviar mercados»), el producto nuevo.
   */
  private abrirLoPedido(): void {
    const q = this.ruta.snapshot.queryParamMap;
    const editar = Number(q.get('editar')) || null;
    const nuevo = q.get('nuevo');
    if (editar) {
      const prod = this.productos().find(x => x.id === editar);
      if (prod) { this.pestana.set('productos'); this.abrirProducto(prod); }
    } else if (nuevo === 'producto') {
      this.pestana.set('productos');
      this.abrirProducto('nuevo');
    } else if (nuevo && this.pestana() === 'oficina') {
      void this.abrirCombo('nuevo');
    }
  }

  elegir(p: Pestana): void {
    this.pestana.set(p);
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { pestana: p }, replaceUrl: true });
  }

  async cargar(): Promise<void> {
    this.error.set(null);
    try {
      const [combos, productos] = await Promise.all([
        firstValueFrom(this.api.combos()), firstValueFrom(this.api.productos()),
      ]);
      this.combos.set(combos);
      this.productos.set(productos.items);
      this.categorias.set(productos.categorias);
    } catch (e) {
      this.error.set(leerErrorApi(e, 'No se pudo cargar el catálogo.').mensaje);
    } finally {
      this.cargando.set(false);
    }
  }

  // ── Combos de oficina (C-A4: ventana para crear/editar, precio rápido) ─────────────────────

  async abrirCombo(c: ComboOficina | 'nuevo'): Promise<void> {
    this.errorEditor.set(null);
    if (c === 'nuevo') {
      this.inicialEditor.set(null);
      this.editor.set('nuevo');
      return;
    }
    let items: { producto_id: number; cantidad: number }[] = [];
    try {
      const d = await firstValueFrom(this.api.combo(c.id));
      items = (d.composicion ?? []).map(i => ({ producto_id: i.producto_id, cantidad: i.cantidad }));
    } catch { /* sin composición: el combo se edita igual */ }
    this.inicialEditor.set({ nombre: c.nombre, precio: Math.round(Number(c.precio) || 0), descripcion: c.descripcion, activo: c.activo, items });
    this.editor.set(c);
  }

  cerrarEditor(): void {
    this.editor.set(null);
    this.inicialEditor.set(null);
  }

  fotoActual(): string | null {
    const e = this.editor();
    if (!e || e === 'nuevo') return null;
    return this.imagenes.url('COMBO', e.id, e.imagen_version);
  }

  async guardarCombo(r: ResultadoEditorCombo): Promise<void> {
    if (this.guardando()) return;
    this.guardando.set(true);
    this.errorEditor.set(null);
    const e = this.editor();
    const datos = { nombre: r.nombre, precio: r.precio, descripcion: r.descripcion, activo: r.activo, composicion: r.items };
    try {
      const combo = e === 'nuevo' || !e
        ? await firstValueFrom(this.api.crearCombo(datos))
        : await firstValueFrom(this.api.actualizarCombo(e.id, datos));
      // Ya existe el combo: si falla la foto, se dice y el combo queda (volver a guardar no crea otro).
      this.editor.set(combo);
      if (r.foto) {
        const f = await firstValueFrom(this.api.subirImagen('COMBO', combo.id, r.foto.blob, r.foto.nombre));
        this.imagenes.recordar('COMBO', combo.id, f.imagen_version, r.foto.blob);
      } else if (r.quitarFoto && combo.imagen_version) {
        await firstValueFrom(this.api.quitarImagen('COMBO', combo.id));
        this.imagenes.olvidar('COMBO', combo.id);
      }
      await this.cargar();
      this.cerrarEditor();
      this.avisoCombo.set(`Combo «${combo.nombre}» guardado a ${pesos(combo.precio)}.`);
    } catch (err) {
      this.errorEditor.set(leerErrorDeEscritura(err, 'No se pudo guardar el combo.').mensaje);
    } finally {
      this.guardando.set(false);
    }
  }

  /** Precio de la semana sin abrir el combo: se escribe en la tarjeta y se guarda solo el precio. */
  precioDe(c: ComboOficina): string {
    return this.preciosRapidos()[c.id] ?? conMiles(Math.round(Number(c.precio) || 0));
  }

  escribirPrecio(c: ComboOficina, v: string): void {
    this.preciosRapidos.update(m => ({ ...m, [c.id]: v }));
  }

  cambioPrecio(c: ComboOficina): boolean {
    const v = leerPesos(this.preciosRapidos()[c.id]);
    return v !== null && v !== Math.round(Number(c.precio) || 0);
  }

  async guardarPrecio(c: ComboOficina): Promise<void> {
    const precio = leerPesos(this.preciosRapidos()[c.id]);
    if (precio === null || this.guardandoPrecio() !== null) return;
    this.guardandoPrecio.set(c.id);
    this.errorPrecio.set(null);
    try {
      const nuevo = await firstValueFrom(this.api.actualizarCombo(c.id, { precio }));
      this.combos.update(cs => cs.map(x => x.id === c.id ? { ...x, precio: nuevo.precio } : x));
      this.preciosRapidos.update(m => { const n = { ...m }; delete n[c.id]; return n; });
      this.avisoCombo.set(`Nuevo precio de «${c.nombre}»: ${pesos(nuevo.precio)}. Vale para los próximos envíos.`);
    } catch (e) {
      this.errorPrecio.set(leerErrorDeEscritura(e, 'No se pudo cambiar el precio.').mensaje);
    } finally {
      this.guardandoPrecio.set(null);
    }
  }

  // ── Productos ──────────────────────────────────────────────────────────────────────────────

  abrirProducto(p: ProductoCatalogo | 'nuevo'): void {
    this.errorProducto.set(null);
    this.okProducto.set(null);
    this.limpiarFoto();
    if (p === 'nuevo') {
      this.pCodigo.set(''); this.pNombre.set(''); this.pCategoria.set(''); this.pPrecio.set(''); this.pActivo.set(true);
      this.pUnidad.set('und'); this.pDescripcion.set('');
    } else {
      this.pCodigo.set(p.codigo); this.pNombre.set(p.nombre); this.pCategoria.set(p.categoria ?? '');
      this.pPrecio.set(String(Math.round(Number(p.precio) || 0))); this.pActivo.set(p.activo);
      this.pUnidad.set(p.unidad ?? ''); this.pDescripcion.set(p.descripcion ?? '');
    }
    this.pEditando.set(p);
    this.irAlFormulario();
  }

  cerrarProducto(): void {
    if (this.guardando()) return;
    this.limpiarFoto();
    this.errorProducto.set(null);
    this.pEditando.set(null);
  }

  /** Los productos son muchos: al abrir el formulario se lleva la pantalla hasta él y el cursor al nombre. */
  private irAlFormulario(): void {
    afterNextRender(() => {
      const f = this.formProducto()?.nativeElement;
      if (!f) return;
      try { f.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch { /* navegador viejo */ }
      f.querySelector<HTMLInputElement>('input[name="p-nombre"]')?.focus({ preventScroll: true });
    }, { injector: this.injector });
  }

  /** Suelta la vista previa (objectURL) y olvida lo pedido con la foto. */
  private limpiarFoto(): void {
    soltarUrl(this.pFoto()?.url);
    this.pFoto.set(null);
    this.pQuitarFoto.set(false);
    this.errorFoto.set(null);
  }

  /** Revisa (tipo y peso) y achica la foto elegida; todavía no la sube: se sube al guardar el producto. */
  async elegirFotoProducto(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const archivo = input.files?.[0];
    try { input.value = ''; } catch { /* algunos navegadores no dejan limpiarlo */ }
    if (!archivo) return;
    this.errorFoto.set(null);
    this.preparandoFoto.set(true);
    try {
      const r = await reducirImagen(archivo);
      soltarUrl(this.pFoto()?.url);
      this.pFoto.set({ blob: r.blob, nombre: r.nombre, url: URL.createObjectURL(r.blob) });
      this.pQuitarFoto.set(false);
    } catch (e) {
      this.errorFoto.set(e instanceof Error ? e.message : 'No se pudo leer la imagen.');
    } finally {
      this.preparandoFoto.set(false);
    }
  }

  /** Quita la foto: si era la recién elegida, se descarta; si era la guardada, se quita al guardar. */
  quitarFotoProducto(): void {
    const habiaNueva = !!this.pFoto();
    soltarUrl(this.pFoto()?.url);
    this.pFoto.set(null);
    this.errorFoto.set(null);
    // Quitar la recién elegida vuelve a mostrar la que ya tenía; quitar la guardada pide borrarla al guardar.
    if (!habiaNueva) this.pQuitarFoto.set(this.tieneFotoGuardada());
  }

  /** El producto que se edita ya tiene una foto en el servidor. */
  tieneFotoGuardada(): boolean {
    const p = this.pEditando();
    return !!(p && p !== 'nuevo' && p.imagen_version);
  }

  async guardarProducto(): Promise<void> {
    const p = this.pEditando();
    if (!p || this.guardando() || this.preparandoFoto()) return;
    if (!this.pNombre().trim()) { this.errorProducto.set('Escribe el nombre del producto.'); return; }
    this.guardando.set(true);
    this.errorProducto.set(null);
    this.okProducto.set(null);
    const datos: DatosProducto = {
      codigo: this.pCodigo().trim() || null, nombre: this.pNombre().trim(), categoria: this.pCategoria().trim() || null,
      unidad: this.pUnidad().trim() || null, precio: this.pPrecio().trim() || '0',
      descripcion: this.pDescripcion().trim() || null, activo: this.pActivo(),
    };
    try {
      let guardado: ProductoCatalogo;
      try {
        guardado = p === 'nuevo'
          ? await firstValueFrom(this.api.crearProducto(datos))
          : await firstValueFrom(this.api.actualizarProducto(p.id, datos));
      } catch (e) {
        this.errorProducto.set(leerErrorDeEscritura(e, 'No se pudo guardar el producto.').mensaje);
        return;
      }
      // El producto ya existe: si la foto falla, queda guardado y el formulario pasa a «editar» (reintentar no crea otro).
      const foto = this.pFoto();
      let fallaFoto: string | null = null;
      try {
        if (foto) {
          const r = await firstValueFrom(this.api.subirImagen('PRODUCTO', guardado.id, foto.blob, foto.nombre));
          this.imagenes.recordar('PRODUCTO', guardado.id, r.imagen_version, foto.blob);
          guardado = { ...guardado, imagen_version: r.imagen_version };
        } else if (this.pQuitarFoto() && guardado.imagen_version) {
          await firstValueFrom(this.api.quitarImagen('PRODUCTO', guardado.id));
          this.imagenes.olvidar('PRODUCTO', guardado.id);
          guardado = { ...guardado, imagen_version: null };
        }
      } catch (e) {
        fallaFoto = mensajeDeFoto(e, 'No se pudo guardar la foto.');
      }
      await this.cargar();
      if (fallaFoto) {
        this.pEditando.set(guardado);
        this.pCodigo.set(guardado.codigo ?? this.pCodigo());
        this.errorProducto.set(`El producto quedó guardado, pero la foto no: ${fallaFoto}`);
        return;
      }
      const conFoto = foto ? ' con su foto' : this.pQuitarFoto() ? ' sin foto' : '';
      this.limpiarFoto();
      this.pEditando.set(null);
      this.okProducto.set(`Producto «${guardado.nombre}»${guardado.codigo ? ' (' + guardado.codigo + ')' : ''} guardado${conFoto}.`);
    } finally {
      this.guardando.set(false);
    }
  }

  async descargarPlantilla(): Promise<void> {
    try {
      descargarBlob(await firstValueFrom(this.api.plantillaProductos()), 'plantilla_productos_comercializadora.xlsx');
    } catch (e) {
      this.errorExcel.set(leerErrorApi(e, 'No se pudo descargar la plantilla.').mensaje);
    }
  }

  async elegirExcel(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const archivo = input.files?.[0] ?? null;
    input.value = '';
    this.archivo.set(archivo);
    this.previa.set(null);
    this.okExcel.set(null);
    this.errorExcel.set(null);
    if (!archivo) return;
    this.cargandoExcel.set(true);
    try {
      this.previa.set(await firstValueFrom(this.api.previsualizarCarga(archivo)));
    } catch (e) {
      this.errorExcel.set(leerErrorApi(e, 'No se pudo leer el Excel.').mensaje);
    } finally {
      this.cargandoExcel.set(false);
    }
  }

  async aplicarExcel(): Promise<void> {
    const archivo = this.archivo();
    const previa = this.previa();
    if (!archivo || !previa || previa.errores > 0 || this.cargandoExcel()) return;
    this.cargandoExcel.set(true);
    this.errorExcel.set(null);
    try {
      const r = await firstValueFrom(this.api.aplicarCarga(archivo));
      this.okExcel.set(`Listo: ${r.nuevos} productos nuevos y ${r.actualiza} actualizados.`);
      this.previa.set(null);
      this.archivo.set(null);
      await this.cargar();
    } catch (e) {
      this.errorExcel.set(leerErrorDeEscritura(e, 'No se pudo guardar la carga.').mensaje);
    } finally {
      this.cargandoExcel.set(false);
    }
  }

  cancelarExcel(): void {
    this.archivo.set(null);
    this.previa.set(null);
    this.errorExcel.set(null);
  }

  claseAccion(a: string): string {
    switch (a) {
      case 'NUEVO': return 'verde';
      case 'ACTUALIZA': return 'azul';
      case 'ERROR': return 'rojo';
      default: return 'gris';
    }
  }

  etiquetaAccion(a: string): string {
    switch (a) {
      case 'NUEVO': return 'Nuevo';
      case 'ACTUALIZA': return 'Actualiza';
      case 'ERROR': return 'Error';
      default: return 'Sin cambio';
    }
  }

  editandoId(): number | null {
    const e = this.editor();
    return e && e !== 'nuevo' ? e.id : null;
  }
}
