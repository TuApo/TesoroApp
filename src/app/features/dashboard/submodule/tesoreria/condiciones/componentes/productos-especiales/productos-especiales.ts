import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';
import {
  DatosProductoEspecial,
  ImagenesProductosEspeciales,
  ListadoProductosEspeciales,
  ParametrosProductoEspecial,
  ProductoEspecial,
  ProductosEspecialesApi,
  ResultadoImportacion,
  achicarFoto,
  cupoDelProducto,
  servidorConCondicionesDinamicas,
  servidorSinProductosEspeciales,
} from '../../servicios/productos-especiales-api';
import { LetreroModoPrueba } from '../../../modo-prueba/letrero-modo-prueba';
import { conAcordadas, pesosCortos, pesosDeTexto, resumenCondiciones } from './condiciones-especiales';
import { CondicionesEspecialesDialogo, DatosCondicionesEspeciales } from './condiciones-especiales-dialogo';
import { SimulacionEspecial } from './simulacion-especial';

/** Se sigue exportando desde aquí (lo usan las pruebas de siempre). */
export { pesosDeTexto } from './condiciones-especiales';

/** Lo que se está escribiendo en el formulario de alta o edición. */
interface Borrador {
  id: number | null;
  nombre: string;
  categoria: string;
  valor: string;
  descripcion: string;
}

const BORRADOR_VACIO: Borrador = { id: null, nombre: '', categoria: '', valor: '', descripcion: '' };

/**
 * Pestaña «Productos especiales» de Condiciones de topes (reunión de tesorería del 20-nov-2026).
 *
 * Bicicletas, televisores, lavadoras… lo que se puede llevar con un bono de mercado a más de 2 cuotas (hasta 12) y,
 * con 61 días o más, por encima del tope de $800.000. Aquí se administran: uno a uno o con la plantilla de Excel
 * (primero se ve qué haría y luego se aplica), cada uno con su foto para que en el mostrador se vea qué es.
 *
 * R4-T4 (reunión 27-nov): las condiciones ya no se editan en línea. Se ven en dos bloques en palabras sencillas
 * («Productos que superan el tope» / «Productos dentro del tope») y se cambian en la ventana «Editar condiciones».
 * Debajo, «Probar con un ejemplo» pregunta al servidor qué pasaría. Con un servidor viejo (sin las claves nuevas) se
 * ve la explicación de siempre y la ventana solo cambia cuotas, tope especial y días mínimos.
 */
@Component({
  selector: 'app-tes-productos-especiales',
  standalone: true,
  imports: [MatIconModule, LetreroModoPrueba, SimulacionEspecial],
  templateUrl: './productos-especiales.html',
  // T-A8 (reunión 24-nov): sin el común, botones, campos y alertas de tesorería salían sin estilo.
  styleUrls: ['../../../../treasury/styles/tesoreria-comun.css', './productos-especiales.css'],
})
export class ProductosEspecialesComponente {

  private readonly api = inject(ProductosEspecialesApi);
  private readonly dialogo = inject(MatDialog);
  readonly imagenes = inject(ImagenesProductosEspeciales);

  /** Quien no puede editar Condiciones ve el listado, pero no lo cambia. */
  readonly puedeEditar = input(false);

  readonly listado = signal<ListadoProductosEspeciales | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);
  readonly ocupado = signal(false);
  readonly filtro = signal('');
  readonly verInactivos = signal(false);

  readonly borrador = signal<Borrador | null>(null);
  readonly errorBorrador = signal<string | null>(null);

  /** «Probar con un ejemplo» abierto. */
  readonly verSimulacion = signal(false);

  readonly importacion = signal<ResultadoImportacion | null>(null);
  private archivoImportacion: File | null = null;

  readonly disponible = computed(() => this.listado()?.disponible === true);

  readonly productos = computed(() => {
    const todos = this.listado()?.productos ?? [];
    const f = normalizar(this.filtro());
    return todos
      .filter(p => this.verInactivos() || p.activo)
      .filter(p => !f || normalizar(`${p.nombre} ${p.categoria ?? ''}`).includes(f));
  });

  readonly cuentas = computed(() => {
    const todos = this.listado()?.productos ?? [];
    return { activos: todos.filter(p => p.activo).length, inactivos: todos.filter(p => !p.activo).length };
  });

  readonly regla = computed<ParametrosProductoEspecial | null>(() => this.listado()?.parametros ?? null);

  /** R4-T4: el servidor ya trae las condiciones dinámicas (tope general, comparar con…). */
  readonly dinamicas = computed(() => servidorConCondicionesDinamicas(this.regla()));

  /** Las condiciones en palabras, para los dos bloques. */
  readonly resumen = computed(() => resumenCondiciones(this.regla()));

  /** Lo de siempre (servidor viejo): cuotas, tope, días y deuda en cero. */
  readonly vigentes = computed(() => conAcordadas(this.regla()));

  /** El listado por categoría, en el orden del servidor (activos primero, por categoría y nombre). */
  readonly grupos = computed(() => {
    const mapa = new Map<string, ProductoEspecial[]>();
    for (const p of this.productos()) {
      const c = (p.categoria ?? '').trim() || 'Sin categoría';
      if (!mapa.has(c)) mapa.set(c, []);
      mapa.get(c)!.push(p);
    }
    return Array.from(mapa, ([categoria, productos]) => ({ categoria, productos }));
  });

  /** T-A5: el cupo que tendrá el producto en el bono (su precio redondeado hacia arriba, nunca más que el tope). */
  cupoEnBono(p: Pick<ProductoEspecial, 'valor_referencia'>): number | null {
    return cupoDelProducto(p.valor_referencia, this.regla());
  }

  readonly cupoDelBorrador = computed(() => {
    const b = this.borrador();
    return b && b.valor.trim() ? cupoDelProducto(pesosDeTexto(b.valor), this.regla()) : null;
  });

  constructor() {
    this.cargar();
    effect(() => {
      const l = this.listado();
      if (l) untracked(() => this.imagenes.asegurar(l.productos));
    });
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const l = await firstValueFrom(this.api.listado(true));
      this.listado.set(l);
    } catch (e) {
      if (servidorSinProductosEspeciales(e)) {
        this.listado.set({ disponible: false, parametros: { cuotas_maximas: 12, tope: 1500000, dias_minimos: 61 }, productos: [] });
      } else {
        this.error.set(mensaje(e, 'No se pudo cargar el listado de productos especiales.'));
      }
    } finally {
      this.cargando.set(false);
    }
  }

  // ── Alta y edición ─────────────────────────────────────────────────────────────────────────

  nuevo(): void {
    this.errorBorrador.set(null);
    this.borrador.set({ ...BORRADOR_VACIO });
  }

  editar(p: ProductoEspecial): void {
    this.errorBorrador.set(null);
    this.borrador.set({
      id: p.id, nombre: p.nombre, categoria: p.categoria ?? '',
      valor: p.valor_referencia === null ? '' : String(p.valor_referencia), descripcion: p.descripcion ?? '',
    });
  }

  cancelarBorrador(): void {
    this.borrador.set(null);
    this.errorBorrador.set(null);
  }

  escribir(campo: keyof Borrador, valor: string): void {
    const b = this.borrador();
    if (!b) return;
    this.borrador.set({ ...b, [campo]: valor });
  }

  async guardarBorrador(): Promise<void> {
    const b = this.borrador();
    if (!b || this.ocupado()) return;
    const nombre = b.nombre.trim();
    if (nombre.length < 3) { this.errorBorrador.set('Escribe el nombre del producto (al menos 3 letras).'); return; }
    const valor = b.valor.trim() ? pesosDeTexto(b.valor) : null;
    if (b.valor.trim() && valor === null) { this.errorBorrador.set('El valor de referencia debe ser un número en pesos.'); return; }
    const datos: DatosProductoEspecial = {
      nombre, categoria: b.categoria.trim() || null, valor_referencia: valor, descripcion: b.descripcion.trim() || null,
    };
    this.ocupado.set(true);
    try {
      await firstValueFrom(b.id === null ? this.api.crear(datos) : this.api.actualizar(b.id, datos));
      this.borrador.set(null);
      this.mostrarAviso(b.id === null ? `«${nombre}» quedó en el listado.` : `«${nombre}» quedó actualizado.`);
      await this.cargar();
    } catch (e) {
      this.errorBorrador.set(mensaje(e, 'No se pudo guardar el producto.'));
    } finally {
      this.ocupado.set(false);
    }
  }

  async cambiarActivo(p: ProductoEspecial): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    try {
      await firstValueFrom(this.api.actualizar(p.id, { activo: !p.activo }));
      this.mostrarAviso(p.activo ? `«${p.nombre}» ya no se ofrece en el bono.` : `«${p.nombre}» vuelve a ofrecerse en el bono.`);
      await this.cargar();
    } catch (e) {
      this.error.set(mensaje(e, 'No se pudo cambiar el producto.'));
    } finally {
      this.ocupado.set(false);
    }
  }

  // ── Fotos ──────────────────────────────────────────────────────────────────────────────────

  async subirFoto(p: ProductoEspecial, evento: Event): Promise<void> {
    const campo = evento.target as HTMLInputElement;
    const archivo = campo.files?.[0];
    campo.value = '';
    if (!archivo || this.ocupado()) return;
    if (!/^image\//.test(archivo.type)) { this.error.set('Usa una foto (JPG, PNG o WebP).'); return; }
    this.ocupado.set(true);
    try {
      const reducida = await achicarFoto(archivo);
      await firstValueFrom(this.api.subirImagen(p.id, reducida, 'producto.jpg'));
      this.mostrarAviso(`Foto de «${p.nombre}» actualizada.`);
      await this.cargar();
    } catch (e) {
      this.error.set(mensaje(e, 'No se pudo subir la foto.'));
    } finally {
      this.ocupado.set(false);
    }
  }

  async quitarFoto(p: ProductoEspecial): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    try {
      await firstValueFrom(this.api.quitarImagen(p.id));
      await this.cargar();
    } catch (e) {
      this.error.set(mensaje(e, 'No se pudo quitar la foto.'));
    } finally {
      this.ocupado.set(false);
    }
  }

  // ── Condiciones (R4-T4: en ventana emergente) ──────────────────────────────────────────────

  abrirEdicion(): void {
    const parametros = this.regla();
    if (!parametros || !this.puedeEditar() || this.ocupado()) return;
    const ref = this.dialogo.open<CondicionesEspecialesDialogo, DatosCondicionesEspeciales, ParametrosProductoEspecial | null>(
      CondicionesEspecialesDialogo, {
        data: { parametros },
        width: '820px',
        maxWidth: '96vw',
        maxHeight: '94vh',
        autoFocus: 'dialog',
      });
    ref.afterClosed().subscribe(vigentes => {
      if (!vigentes) return;
      this.mostrarAviso('Condiciones de productos especiales guardadas.');
      void this.cargar();
    });
  }

  // ── Excel ──────────────────────────────────────────────────────────────────────────────────

  async descargarPlantilla(): Promise<void> {
    try {
      const blob = await firstValueFrom(this.api.plantilla());
      guardarArchivo(blob, 'plantilla_productos_especiales.xlsx');
    } catch (e) {
      this.error.set(mensaje(e, 'No se pudo descargar la plantilla.'));
    }
  }

  async elegirExcel(evento: Event): Promise<void> {
    const campo = evento.target as HTMLInputElement;
    const archivo = campo.files?.[0];
    campo.value = '';
    if (!archivo || this.ocupado()) return;
    this.archivoImportacion = archivo;
    this.ocupado.set(true);
    this.importacion.set(null);
    try {
      this.importacion.set(await firstValueFrom(this.api.importar(archivo, false)));
    } catch (e) {
      this.archivoImportacion = null;
      this.error.set(mensaje(e, 'No se pudo leer el archivo.'));
    } finally {
      this.ocupado.set(false);
    }
  }

  async aplicarImportacion(): Promise<void> {
    const archivo = this.archivoImportacion;
    if (!archivo || this.ocupado()) return;
    this.ocupado.set(true);
    try {
      const r = await firstValueFrom(this.api.importar(archivo, true));
      this.importacion.set(null);
      this.archivoImportacion = null;
      this.mostrarAviso(`Listado cargado: ${r.nuevos} nuevos y ${r.cambian} actualizados.`);
      await this.cargar();
    } catch (e) {
      this.error.set(mensaje(e, 'No se pudo cargar el listado.'));
    } finally {
      this.ocupado.set(false);
    }
  }

  descartarImportacion(): void {
    this.importacion.set(null);
    this.archivoImportacion = null;
  }

  // ── Presentación ───────────────────────────────────────────────────────────────────────────

  pesos(v: number | null | undefined): string {
    return pesosCortos(v === null || v === undefined ? v : Math.round(v));
  }

  textoEstado(e: string): string {
    return ({ NUEVO: 'Nuevo', CAMBIA: 'Se actualiza', IGUAL: 'Sin cambios', REPETIDO: 'Repetido en el archivo' } as Record<string, string>)[e] ?? e;
  }

  private mostrarAviso(texto: string): void {
    this.error.set(null);
    this.aviso.set(texto);
    setTimeout(() => { if (this.aviso() === texto) this.aviso.set(null); }, 6000);
  }
}

function normalizar(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

function mensaje(e: unknown, porDefecto: string): string {
  if (e instanceof HttpErrorResponse) {
    if (e.status === 0) return 'Sin conexión con el servidor. Revisa la red e inténtalo de nuevo.';
    const cuerpo = e.error as { error?: string; mensaje?: string } | null;
    if (cuerpo && typeof cuerpo === 'object') return cuerpo.error || cuerpo.mensaje || porDefecto;
  }
  if (e instanceof Error && e.message) return e.message;
  return porDefecto;
}

function guardarArchivo(blob: Blob, nombre: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return;
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = nombre;
  enlace.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
