import {
  AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, OnInit, computed, inject, input, output, signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';

import { ImagenesCatalogo } from '../servicios/imagenes-catalogo';
import { MercadosApi, ProductoCatalogo } from '../servicios/mercados-api';
import { leerErrorApi, leerErrorDeEscritura } from '../utiles/errores';
import { pesos } from '../utiles/formato';
import { reducirImagen } from '../../tesoreria/feria/combos/reducir-imagen';
import { ModoPruebaComer } from './modo-prueba';

/** Lo que el editor recibe de un combo que ya existe. */
export interface EdicionCombo {
  nombre: string;
  precio: number;
  descripcion: string | null;
  activo: boolean;
  items: { producto_id: number; cantidad: number }[];
}

/** Lo que el editor entrega al guardar: la página decide a qué servicio va cada parte. */
export interface ResultadoEditorCombo {
  nombre: string;
  precio: number;
  descripcion: string | null;
  activo: boolean;
  items: { producto_id: number; cantidad: number }[];
  foto: { blob: Blob; nombre: string } | null;
  quitarFoto: boolean;
}

interface Renglon { producto: ProductoCatalogo; cantidad: number }

/** Sin tildes ni mayúsculas, para buscar «jabon» y encontrar «Jabón». */
export function plano(s: string | null | undefined): string {
  return String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

/** «75.000» / «$ 75 000» / «75000» → 75000; lo que no es número → null. */
export function leerPesos(texto: string | number | null | undefined): number | null {
  const n = Number(String(texto ?? '').replace(/[$\s.,]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

export function conMiles(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '';
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Ventana para crear o editar un combo (C-A4, reunión del 24-nov): buscar productos del catálogo, poner cantidades y
 * cambiar el precio fácil cada semana (los combos de aseo de temporada). Sirve para los combos de OFICINA
 * (Comercializadora) y para decir qué lleva un combo de FERIA (Bono feria, C-A5).
 *
 * C-A6: si falta un producto, quien tiene permiso (la comercializadora) lo agrega al catálogo desde aquí mismo; el
 * resto ve a quién pedírselo. El servidor lo exige igual (capacidad COMERCIALIZADORA).
 *
 * Es un `<dialog>` nativo: atrapa el foco, cierra con Esc y queda por encima de todo, también en el celular.
 */
@Component({
  selector: 'app-comer-editor-combo',
  standalone: true,
  imports: [FormsModule, MatIconModule, ModoPruebaComer],
  providers: [ImagenesCatalogo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './editor-combo.html',
  styleUrls: ['../../treasury/styles/tesoreria-comun.css', '../estilos/mercados.css', './editor-combo.css'],
})
export class EditorCombo implements OnInit, AfterViewInit, OnDestroy {
  private readonly api = inject(MercadosApi);
  readonly imagenes = inject(ImagenesCatalogo);
  readonly pesos = pesos;
  readonly conMiles = conMiles;

  readonly modo = input<'oficina' | 'feria'>('oficina');
  readonly titulo = input('Combo');
  readonly subtitulo = input('');
  /** null = combo nuevo. */
  readonly inicial = input<EdicionCombo | null>(null);
  readonly fotoUrl = input<string | null>(null);
  readonly conFoto = input(true);
  readonly puedeAgregarProductos = input(false);
  readonly guardando = input(false);
  readonly error = input<string | null>(null);
  readonly guardar = output<ResultadoEditorCombo>();
  readonly cerrar = output<void>();

  private readonly dialogo = viewChild.required<ElementRef<HTMLDialogElement>>('dialogo');

  readonly catalogo = signal<ProductoCatalogo[]>([]);
  readonly categorias = signal<string[]>([]);
  readonly cargandoCatalogo = signal(true);
  readonly errorCatalogo = signal<string | null>(null);

  readonly nombre = signal('');
  readonly precioTexto = signal('');
  readonly descripcion = signal('');
  readonly activo = signal(true);
  readonly renglones = signal<Renglon[]>([]);
  readonly buscar = signal('');
  readonly errorLocal = signal<string | null>(null);

  readonly foto = signal<{ blob: Blob; nombre: string; url: string } | null>(null);
  readonly quitarFoto = signal(false);

  // C-A6: producto que falta
  readonly agregando = signal(false);
  readonly nNombre = signal('');
  readonly nCategoria = signal('');
  readonly nPrecio = signal('');
  readonly creando = signal(false);
  readonly errorNuevo = signal<string | null>(null);

  private pendientes: { producto_id: number; cantidad: number }[] = [];

  readonly precio = computed(() => leerPesos(this.precioTexto()));
  readonly suma = computed(() => this.renglones().reduce((t, r) => t + (Number(r.producto.precio) || 0) * r.cantidad, 0));
  readonly unidades = computed(() => this.renglones().reduce((t, r) => t + r.cantidad, 0));
  readonly diferencia = computed(() => {
    const p = this.precio();
    return p === null || !this.suma() ? null : p - this.suma();
  });
  readonly resultados = computed(() => {
    const q = plano(this.buscar());
    const ya = new Set(this.renglones().map(r => r.producto.id));
    const base = this.catalogo().filter(p => p.activo && !ya.has(p.id));
    if (!q) return base.slice(0, 8);
    return base.filter(p => plano(p.nombre).includes(q) || plano(p.codigo).includes(q) || plano(p.categoria).includes(q)).slice(0, 12);
  });
  readonly fotoVista = computed(() => this.foto()?.url ?? (this.quitarFoto() ? null : this.fotoUrl()));

  ngOnInit(): void {
    const i = this.inicial();
    if (i) {
      this.nombre.set(i.nombre);
      this.precioTexto.set(conMiles(i.precio));
      this.descripcion.set(i.descripcion ?? '');
      this.activo.set(i.activo);
      this.pendientes = i.items;
    }
    void this.cargarCatalogo();
  }

  ngAfterViewInit(): void {
    const d = this.dialogo().nativeElement;
    try { if (!d.open) d.showModal(); } catch { d.setAttribute('open', ''); }
  }

  ngOnDestroy(): void {
    const f = this.foto();
    if (f) { try { URL.revokeObjectURL(f.url); } catch { /* ya suelta */ } }
  }

  private async cargarCatalogo(): Promise<void> {
    try {
      const l = await firstValueFrom(this.api.productos());
      this.catalogo.set(l.items);
      this.categorias.set(l.categorias);
      const porId = new Map(l.items.map(p => [p.id, p]));
      this.renglones.set(this.pendientes.map(x => ({ producto: porId.get(x.producto_id), cantidad: x.cantidad }))
        .filter((r): r is Renglon => !!r.producto));
    } catch (e) {
      this.errorCatalogo.set(leerErrorApi(e, 'No se pudo cargar el catálogo de productos.').mensaje);
    } finally {
      this.cargandoCatalogo.set(false);
    }
  }

  alCancelarDialogo(ev: Event): void {
    ev.preventDefault();
    if (!this.guardando()) this.cerrar.emit();
  }

  agregar(p: ProductoCatalogo): void {
    this.renglones.update(rs => [...rs, { producto: p, cantidad: 1 }]);
    this.buscar.set('');
  }

  cambiar(id: number, delta: number): void {
    this.renglones.update(rs => rs.map(r => r.producto.id === id ? { ...r, cantidad: Math.max(1, Math.min(999, r.cantidad + delta)) } : r));
  }

  poner(id: number, v: unknown): void {
    const n = Math.max(1, Math.min(999, Math.floor(Number(v) || 1)));
    this.renglones.update(rs => rs.map(r => r.producto.id === id ? { ...r, cantidad: n } : r));
  }

  quitar(id: number): void {
    this.renglones.update(rs => rs.filter(r => r.producto.id !== id));
  }

  /** Botones rápidos del precio: ±1.000 o la suma del catálogo. */
  ajustarPrecio(delta: number): void {
    const p = this.precio() ?? 0;
    this.precioTexto.set(conMiles(Math.max(0, p + delta)) || '');
  }

  usarSuma(): void {
    if (this.suma() > 0) this.precioTexto.set(conMiles(this.suma()));
  }

  alSalirDelPrecio(): void {
    const p = this.precio();
    if (p !== null) this.precioTexto.set(conMiles(p));
  }

  async elegirFoto(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const archivo = input.files?.[0];
    input.value = '';
    if (!archivo) return;
    this.errorLocal.set(null);
    try {
      const r = await reducirImagen(archivo);
      const ant = this.foto();
      if (ant) { try { URL.revokeObjectURL(ant.url); } catch { /* ya suelta */ } }
      this.foto.set({ blob: r.blob, nombre: r.nombre, url: URL.createObjectURL(r.blob) });
      this.quitarFoto.set(false);
    } catch (e) {
      this.errorLocal.set(e instanceof Error ? e.message : 'No se pudo leer la imagen.');
    }
  }

  sinFoto(): void {
    const f = this.foto();
    if (f) { try { URL.revokeObjectURL(f.url); } catch { /* ya suelta */ } }
    this.foto.set(null);
    this.quitarFoto.set(true);
  }

  // ── C-A6: agregar el producto que falta ──
  abrirNuevo(): void {
    this.agregando.set(true);
    this.nNombre.set(this.buscar().trim());
    this.nCategoria.set('');
    this.nPrecio.set('');
    this.errorNuevo.set(null);
  }

  async crearProducto(): Promise<void> {
    if (this.creando()) return;
    const nombre = this.nNombre().trim();
    const precio = leerPesos(this.nPrecio());
    if (nombre.length < 3) { this.errorNuevo.set('Escribe el nombre del producto (mínimo 3 letras).'); return; }
    if (precio === null) { this.errorNuevo.set('Escribe el precio del producto en pesos.'); return; }
    this.creando.set(true);
    this.errorNuevo.set(null);
    try {
      const p = await firstValueFrom(this.api.crearProducto({
        nombre, categoria: this.nCategoria().trim() || null, precio, unidad: 'und', activo: true,
      }));
      this.catalogo.update(c => [...c, p]);
      this.agregar(p);
      this.agregando.set(false);
    } catch (e) {
      this.errorNuevo.set(leerErrorDeEscritura(e, 'No se pudo agregar el producto.').mensaje);
    } finally {
      this.creando.set(false);
    }
  }

  enviar(): void {
    this.errorLocal.set(null);
    const nombre = this.nombre().trim();
    const precio = this.precio();
    if (!nombre) { this.errorLocal.set('Escribe el nombre del combo (por ejemplo «Combo aseo»).'); return; }
    if (precio === null) { this.errorLocal.set('Escribe el precio del combo en pesos.'); return; }
    const f = this.foto();
    this.guardar.emit({
      nombre, precio, descripcion: this.descripcion().trim() || null, activo: this.activo(),
      items: this.renglones().map(r => ({ producto_id: r.producto.id, cantidad: r.cantidad })),
      foto: f ? { blob: f.blob, nombre: f.nombre } : null, quitarFoto: this.quitarFoto(),
    });
  }
}
