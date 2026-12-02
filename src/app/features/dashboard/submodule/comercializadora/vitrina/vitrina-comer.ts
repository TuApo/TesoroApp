import { ChangeDetectionStrategy, Component, HostListener, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { EtiquetaPrecio } from '../compartido/etiqueta-precio';
import { NavegacionComer } from '../compartido/navegacion-comer';
import { PasoRecorrido } from '../compartido/recorrido-comer';
import { ImagenesCatalogo } from '../servicios/imagenes-catalogo';
import {
  ComboOficina, ListadoEspeciales, MercadosApi, ProductoCatalogo, Tablero, TipoArticulo,
} from '../servicios/mercados-api';
import { leerErrorApi, leerErrorDeEscritura } from '../utiles/errores';
import { pesos } from '../utiles/formato';
import { reducirImagen } from '../../tesoreria/feria/combos/reducir-imagen';

type Orden = 'pasillos' | 'precio-menor' | 'precio-mayor' | 'nombre';

/** Lo que la vitrina sabe de un producto, ya listo para pintar. */
export interface ArticuloVitrina {
  producto: ProductoCatalogo;
  /** Categoría sin la marca « · prueba». */
  pasillo: string;
  /** La categoría trae « · prueba» (cargado para revisar en la reunión). */
  deprueba: boolean;
  /** Renglones de la descripción («50x40 cm · 27 g» → ['50x40 cm', '27 g']). */
  rasgos: string[];
  /** Está también en el listado de productos especiales del Bono mercado (activo). */
  especial: boolean;
  /** Unidades en las oficinas que veo (del tablero). */
  enOficinas: { oficina: string; stock: number }[];
}

export interface Pasillo { nombre: string; articulos: ArticuloVitrina[] }

const SIN_PASILLO = 'Sin categoría';
/** Orden de los pasillos: lo grande primero (es lo que se pregunta), lo de todos los días después. */
const ORDEN_PASILLOS = ['Bicicletas', 'Tecnología', 'Hogar', 'Belleza', 'Aseo'];

const GUIA: PasoRecorrido[] = [
  { ancla: 'vt-buscar', titulo: 'Buscar', texto: 'Escribe parte del nombre o el código (TS-18). También puedes filtrar por pasillo con los botones de abajo.' },
  { ancla: 'vt-combos', titulo: 'Combos de oficina', texto: 'Los mercados que se mandan a las oficinas (aseo, 75, 120) con su precio estándar y lo que trae cada uno.' },
  { ancla: 'vt-pasillos', titulo: 'Pasillos', texto: 'Cada producto con su foto y su etiqueta de precio. Toca uno para ver la ficha: descripción, en qué oficinas hay y, si te toca, enviarlo o cambiarle la foto.' },
];

/** «Aseo · prueba» → { pasillo: 'Aseo', deprueba: true }. */
export function leerCategoria(categoria: string | null | undefined): { pasillo: string; deprueba: boolean } {
  const c = String(categoria ?? '').trim();
  if (!c) return { pasillo: SIN_PASILLO, deprueba: false };
  const m = /^(.*?)\s*[·\-]\s*prueba$/i.exec(c);
  return m ? { pasillo: m[1].trim() || SIN_PASILLO, deprueba: true } : { pasillo: c, deprueba: false };
}

/** Clave para cruzar nombres sin importar mayúsculas, tildes ni espacios de más. */
export function claveNombre(s: string | null | undefined): string {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Vitrina de la Comercializadora (ronda 2, 24-nov-2026): lo que se vende, como en una tienda. Los productos del
 * catálogo van por pasillos (su categoría), cada uno con su foto y su etiqueta de precio; arriba, los combos de
 * oficina. Al tocar un producto se abre su ficha: descripción, en qué oficinas hay, si también es «producto especial»
 * del Bono mercado y, para la comercializadora, enviarlo a una oficina o cambiarle la foto.
 *
 * Solo lee (catálogo, combos, tablero y el listado de especiales del bono); lo único que escribe es la foto.
 */
@Component({
  selector: 'app-comer-vitrina',
  standalone: true,
  imports: [FormsModule, MatIconModule, RouterLink, NavegacionComer, EtiquetaPrecio],
  providers: [ImagenesCatalogo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './vitrina-comer.html',
  styleUrls: ['../../treasury/styles/tesoreria-comun.css', '../estilos/comercializadora.css', '../estilos/mercados.css', './vitrina-comer.css'],
})
export class VitrinaComer {
  private readonly api = inject(MercadosApi);
  private readonly router = inject(Router);
  readonly imagenes = inject(ImagenesCatalogo);
  readonly pesos = pesos;
  readonly guia = GUIA;

  readonly productos = signal<ProductoCatalogo[]>([]);
  readonly combos = signal<ComboOficina[]>([]);
  readonly tablero = signal<Tablero | null>(null);
  readonly especiales = signal<ListadoEspeciales | null>(null);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);

  readonly buscar = signal('');
  readonly pasilloElegido = signal<string | null>(null);
  readonly orden = signal<Orden>('pasillos');
  readonly verInactivos = signal(false);

  readonly ficha = signal<ArticuloVitrina | null>(null);
  readonly fichaCombo = signal<ComboOficina | null>(null);
  readonly subiendo = signal(false);
  readonly errorFicha = signal<string | null>(null);
  readonly okFicha = signal<string | null>(null);

  readonly esComercializadora = computed(() => this.tablero()?.es_comercializadora ?? false);

  private readonly nombresEspeciales = computed(() => new Set(
    (this.especiales()?.productos ?? []).filter(p => p.activo).map(p => claveNombre(p.nombre))));

  readonly cuotasEspecial = computed(() => this.especiales()?.parametros?.cuotas_maximas ?? 12);

  /** Stock por artículo en las oficinas que veo: `PRODUCTO:12` → [{oficina, stock}]. */
  private readonly stockPorArticulo = computed(() => {
    const m = new Map<string, { oficina: string; stock: number }[]>();
    for (const o of this.tablero()?.oficinas ?? []) {
      for (const a of o.articulos) {
        if (!(a.stock > 0)) continue;
        const k = `${a.articulo_tipo}:${a.articulo_id}`;
        m.set(k, [...(m.get(k) ?? []), { oficina: o.nombre, stock: a.stock }]);
      }
    }
    return m;
  });

  readonly articulos = computed<ArticuloVitrina[]>(() => {
    const esp = this.nombresEspeciales();
    const stock = this.stockPorArticulo();
    return this.productos().map(p => {
      const { pasillo, deprueba } = leerCategoria(p.categoria);
      return {
        producto: p, pasillo, deprueba,
        rasgos: String(p.descripcion ?? '').split(/\s*·\s*/).map(s => s.trim()).filter(Boolean),
        especial: esp.has(claveNombre(p.nombre)),
        enOficinas: stock.get(`PRODUCTO:${p.id}`) ?? [],
      };
    });
  });

  /** Los que se ven según inactivos y búsqueda (antes de elegir pasillo: los contadores de los botones salen de aquí). */
  private readonly visibles = computed(() => {
    const q = claveNombre(this.buscar());
    return this.articulos().filter(a => (this.verInactivos() || a.producto.activo)
      && (!q || claveNombre(`${a.producto.nombre} ${a.producto.codigo} ${a.pasillo} ${a.producto.descripcion ?? ''}`).includes(q)));
  });

  readonly cuentaTodo = computed(() => this.visibles().length);

  readonly botonesPasillo = computed(() => {
    const cuenta = new Map<string, number>();
    for (const a of this.visibles()) cuenta.set(a.pasillo, (cuenta.get(a.pasillo) ?? 0) + 1);
    return [...cuenta.entries()].map(([nombre, n]) => ({ nombre, n })).sort((a, b) => this.rango(a.nombre) - this.rango(b.nombre)
      || a.nombre.localeCompare(b.nombre, 'es'));
  });

  readonly filtrados = computed(() => {
    const p = this.pasilloElegido();
    const lista = this.visibles().filter(a => !p || a.pasillo === p);
    const precio = (a: ArticuloVitrina) => Number(a.producto.precio) || 0;
    switch (this.orden()) {
      case 'precio-menor': return [...lista].sort((a, b) => precio(a) - precio(b));
      case 'precio-mayor': return [...lista].sort((a, b) => precio(b) - precio(a));
      case 'nombre': return [...lista].sort((a, b) => a.producto.nombre.localeCompare(b.producto.nombre, 'es'));
      default: return lista;
    }
  });

  /** En orden «pasillos» y sin pasillo elegido: agrupados. Si no, un solo grupo plano. */
  readonly pasillos = computed<Pasillo[]>(() => {
    const lista = this.filtrados();
    if (this.orden() !== 'pasillos' || this.pasilloElegido()) {
      return lista.length ? [{ nombre: this.pasilloElegido() ?? '', articulos: lista }] : [];
    }
    const grupos = new Map<string, ArticuloVitrina[]>();
    for (const a of lista) grupos.set(a.pasillo, [...(grupos.get(a.pasillo) ?? []), a]);
    return [...grupos.entries()]
      .sort(([a], [b]) => this.rango(a) - this.rango(b) || a.localeCompare(b, 'es'))
      .map(([nombre, articulos]) => ({ nombre, articulos: [...articulos].sort((x, y) => (Number(y.producto.precio) || 0) - (Number(x.producto.precio) || 0)) }));
  });

  readonly rangoPrecios = computed(() => {
    const ps = this.articulos().filter(a => a.producto.activo).map(a => Number(a.producto.precio) || 0).filter(v => v > 0);
    return ps.length ? { min: Math.min(...ps), max: Math.max(...ps) } : null;
  });
  readonly totalActivos = computed(() => this.articulos().filter(a => a.producto.activo).length);
  readonly hayDePrueba = computed(() => this.articulos().some(a => a.deprueba));
  readonly combosActivos = computed(() => this.combos().filter(c => c.activo));

  constructor() {
    void this.cargar();
  }

  async cargar(): Promise<void> {
    this.error.set(null);
    try {
      const [lista, combos] = await Promise.all([
        firstValueFrom(this.api.productos()),
        firstValueFrom(this.api.combos()),
      ]);
      this.productos.set(lista.items);
      this.combos.set(combos);
    } catch (e) {
      this.error.set(leerErrorApi(e, 'No se pudo cargar la vitrina.').mensaje);
    } finally {
      this.cargando.set(false);
    }
    // Lo de abajo es adorno: si falla, la vitrina se ve igual (sin «en oficinas» ni la marca de especial).
    this.api.tablero().subscribe({ next: t => this.tablero.set(t), error: () => this.tablero.set(null) });
    this.api.especialesDelBono().subscribe({ next: e => this.especiales.set(e), error: () => this.especiales.set(null) });
  }

  elegirPasillo(p: string | null): void {
    this.pasilloElegido.set(this.pasilloElegido() === p ? null : p);
  }

  foto(tipo: TipoArticulo, id: number, version: number | null): string | null {
    return this.imagenes.url(tipo, id, version);
  }

  abrir(a: ArticuloVitrina): void {
    this.fichaCombo.set(null);
    this.ficha.set(a);
    this.errorFicha.set(null);
    this.okFicha.set(null);
  }

  async abrirCombo(c: ComboOficina): Promise<void> {
    this.ficha.set(null);
    this.fichaCombo.set(c);
    this.errorFicha.set(null);
    this.okFicha.set(null);
    try {
      const d = await firstValueFrom(this.api.combo(c.id));
      if (this.fichaCombo()?.id === c.id) this.fichaCombo.set(d);
    } catch { /* sin composición: la ficha se ve igual */ }
  }

  cerrar(): void {
    this.ficha.set(null);
    this.fichaCombo.set(null);
  }

  @HostListener('document:keydown.escape')
  alEscape(): void {
    if (this.ficha() || this.fichaCombo()) this.cerrar();
  }

  stockDeCombo(c: ComboOficina): { oficina: string; stock: number }[] {
    return this.stockPorArticulo().get(`COMBO:${c.id}`) ?? [];
  }

  totalEn(lista: { stock: number }[]): number {
    return lista.reduce((s, x) => s + x.stock, 0);
  }

  enviar(tipo: TipoArticulo, id: number): void {
    void this.router.navigate(['/dashboard/comercializadora/envios'], { queryParams: { articulo: `${tipo}:${id}`, cantidad: 1 } });
  }

  editar(p: ProductoCatalogo): void {
    void this.router.navigate(['/dashboard/comercializadora/catalogo'], { queryParams: { pestana: 'productos', editar: p.id } });
  }

  async cambiarFoto(ev: Event): Promise<void> {
    const a = this.ficha();
    const input = ev.target as HTMLInputElement;
    const archivo = input.files?.[0];
    input.value = '';
    if (!a || !archivo || this.subiendo()) return;
    this.subiendo.set(true);
    this.errorFicha.set(null);
    this.okFicha.set(null);
    try {
      const r = await reducirImagen(archivo);
      const res = await firstValueFrom(this.api.subirImagen('PRODUCTO', a.producto.id, r.blob, r.nombre));
      this.imagenes.recordar('PRODUCTO', a.producto.id, res.imagen_version, r.blob);
      const actualizado = { ...a.producto, imagen_version: res.imagen_version };
      this.productos.update(ps => ps.map(p => p.id === actualizado.id ? actualizado : p));
      this.ficha.set({ ...a, producto: actualizado });
      this.okFicha.set('Foto guardada. Ya se ve así en la vitrina y en las oficinas.');
    } catch (e) {
      this.errorFicha.set(e instanceof Error && !(e as { status?: number }).status
        ? e.message : leerErrorDeEscritura(e, 'No se pudo guardar la foto.').mensaje);
    } finally {
      this.subiendo.set(false);
    }
  }

  private rango(pasillo: string): number {
    const i = ORDEN_PASILLOS.indexOf(pasillo);
    return i < 0 ? (pasillo === SIN_PASILLO ? 99 : 50) : i;
  }
}
