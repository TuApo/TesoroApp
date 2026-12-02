import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { plano } from '../compartido/editor-combo';
import { LineaEnvio, SeguimientoEnvio } from '../compartido/linea-envio';
import { NavegacionComer } from '../compartido/navegacion-comer';
import { NivelComer } from '../compartido/nivel-stock';
import { PasoRecorrido } from '../compartido/recorrido-comer';
import { ImagenesCatalogo } from '../servicios/imagenes-catalogo';
import {
  CeldaStock, ComboOficina, EnvioMercado, EstadoEnvioMercado, MercadosApi, MovimientoKardex, PaginaEnvios, ProductoCatalogo,
  Tablero, TipoArticulo,
} from '../servicios/mercados-api';
import { leerErrorApi, leerErrorDeEscritura } from '../utiles/errores';
import { pesos } from '../utiles/formato';
import { nuevoUuid } from '../utiles/idempotencia';
import { fechaHora } from '../../tesoreria/autorizaciones/utiles/formato';
import { seguimientoEnvio } from '../tablero/estado-oficina';
import { imprimirEnvio } from './comprobante-envio';

/** Cuántos productos se muestran de una vez en «Ver todos» (el catálogo puede tener cientos). */
export const TANDA_PRODUCTOS = 40;
/** Cuántos renglones se nombran en el resumen de arriba antes de decir «y N más». */
export const RENGLONES_EN_RESUMEN = 6;

/** Un artículo que se puede mandar, con lo que ya hay de él en la oficina elegida. */
interface Opcion {
  tipo: TipoArticulo;
  id: number;
  nombre: string;
  precio: number;
  imagen_version: number | null;
  stock: number;
  minimo: number;
  nivel: CeldaStock['nivel'];
  en_camino: number;
}

type Paso = 1 | 2 | 3;

const GUIA: PasoRecorrido[] = [
  { ancla: 'en-pasos', titulo: 'Un envío en tres pasos', texto: 'Primero la oficina, después qué va y al final revisas y envías. Puedes volver a cualquier paso tocándolo.' },
  { ancla: 'en-oficinas', titulo: '1. Elige la oficina', texto: 'Cada tarjeta dice cuánto tiene la oficina y si algo está por reponer. Toca la oficina a la que va el envío.' },
  { ancla: 'en-cajas', titulo: '2. ¿Qué va?', texto: 'Para cada combo ves lo que la oficina tiene y su mínimo. Pon las «Unidades a enviar» con − y +, los atajos +5 / +10 o «Sugerido», que la deja con el doble del mínimo.' },
  { ancla: 'en-resumen', titulo: 'Cuántas unidades van', texto: 'Arriba ves siempre cuántas unidades llevas en el envío, el valor y la lista de lo que va.' },
  { ancla: 'en-sueltos', titulo: '¿No es un combo?', texto: 'Busca el producto del catálogo (desde una letra) o toca «Ver todos» y agrégalo. Si no está, créalo en «Nuevo producto».' },
  { ancla: 'en-barra', titulo: 'El total, siempre a la vista', texto: 'Aquí van las unidades y el valor del envío. Cuando esté bien, toca «Revisar envío».' },
  { ancla: 'en-lista', titulo: 'Seguir los envíos', texto: 'En «Envíos hechos» ves cuáles van en camino, cuáles llegaron bien o con novedad, y puedes imprimir el comprobante o el acta.' },
];

export const ETIQUETA_ESTADO: Record<EstadoEnvioMercado, string> = {
  EN_CAMINO: 'En camino', RECIBIDO: 'Recibido', RECIBIDO_CON_NOVEDAD: 'Recibido con novedad', ANULADO: 'Anulado',
  DEVUELTO: 'Devuelto',
};

/**
 * «Enviar mercados» (C1, comercializadora): se arma el envío en tres pasos —a qué oficina, qué va, revisar— y queda
 * EN CAMINO hasta que la oficina lo recibe con acta. Abajo, los envíos hechos con su estado.
 *
 * El paso 2 muestra, de cada combo, lo que la oficina ya tiene y su mínimo, y sugiere la cantidad para que quede bien
 * surtida (el doble del mínimo). Desde el tablero se llega con la oficina y el artículo ya elegidos.
 */
@Component({
  selector: 'app-comer-enviar',
  standalone: true,
  imports: [FormsModule, MatIconModule, RouterLink, NavegacionComer, NivelComer, LineaEnvio],
  providers: [ImagenesCatalogo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './enviar-mercados.html',
  styleUrls: ['../../treasury/styles/tesoreria-comun.css', '../estilos/comercializadora.css', '../estilos/mercados.css', './enviar-mercados.css'],
})
export class EnviarMercados {
  private readonly api = inject(MercadosApi);
  private readonly ruta = inject(ActivatedRoute);
  readonly imagenes = inject(ImagenesCatalogo);
  readonly pesos = pesos;
  readonly guia = GUIA;
  readonly fechaHora = fechaHora;
  readonly ETIQUETA_ESTADO = ETIQUETA_ESTADO;

  readonly vista = signal<'nuevo' | 'lista'>('nuevo');
  readonly paso = signal<Paso>(1);
  readonly tablero = signal<Tablero | null>(null);
  readonly combos = signal<ComboOficina[]>([]);
  readonly productos = signal<ProductoCatalogo[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);

  readonly oficinaId = signal<number | null>(null);
  readonly cantidades = signal<ReadonlyMap<string, number>>(new Map());
  readonly buscarProducto = signal('');
  /** R4-C3: «Ver todos» lista los productos activos del catálogo (de a {@link TANDA_PRODUCTOS}). */
  readonly verTodos = signal(false);
  readonly limiteTodos = signal(TANDA_PRODUCTOS);
  readonly observacion = signal('');
  readonly enviando = signal(false);
  readonly errorEnvio = signal<string | null>(null);
  readonly hecho = signal<EnvioMercado | null>(null);
  private clave: string | null = null;

  readonly lista = signal<PaginaEnvios | null>(null);
  /** Kardex de las oficinas de la lista (para la línea de tiempo: vendidas desde la recepción). */
  private readonly kardexPorOficina = signal<ReadonlyMap<number, MovimientoKardex[]>>(new Map());
  readonly filtroEstado = signal<string>('');
  readonly anulando = signal<number | null>(null);
  readonly motivoAnular = signal('');
  readonly errorLista = signal<string | null>(null);

  readonly oficinas = computed(() => this.tablero()?.oficinas ?? []);
  readonly oficina = computed(() => this.oficinas().find(o => o.id === this.oficinaId()) ?? null);

  /** Combos activos (siempre) + productos con movimiento en la oficina o elegidos, con su stock en la oficina. */
  readonly opciones = computed<Opcion[]>(() => {
    const f = this.oficina();
    const celdas = new Map((f?.articulos ?? []).map(a => [`${a.articulo_tipo}:${a.articulo_id}`, a]));
    const minimoGeneral = f?.minimo_general ?? this.tablero()?.minimo_por_defecto ?? 3;
    return this.combos().filter(c => c.activo).map(c => {
      const a = celdas.get(`COMBO:${c.id}`);
      return {
        tipo: 'COMBO' as TipoArticulo, id: c.id, nombre: c.nombre, precio: c.precio, imagen_version: c.imagen_version,
        stock: a?.stock ?? 0, minimo: a?.minimo ?? minimoGeneral, nivel: a?.nivel ?? 'SIN_MOVIMIENTO', en_camino: a?.en_camino ?? 0,
      };
    });
  });

  readonly productosElegidos = computed<Opcion[]>(() => {
    const cant = this.cantidades();
    return this.productos().filter(p => cant.has(`PRODUCTO:${p.id}`)).map(p => ({
      tipo: 'PRODUCTO' as TipoArticulo, id: p.id, nombre: p.nombre, precio: p.precio, imagen_version: p.imagen_version,
      stock: 0, minimo: 0, nivel: 'SIN_MOVIMIENTO' as const, en_camino: 0,
    }));
  });

  /** Productos activos que todavía no van en el envío y coinciden con lo buscado (sin tildes ni mayúsculas). */
  private readonly productosDisponibles = computed(() => {
    const q = plano(this.buscarProducto());
    const cant = this.cantidades();
    return this.productos().filter(p => p.activo && !cant.has(`PRODUCTO:${p.id}`)
      && (!q || plano(p.nombre).includes(q) || plano(p.codigo).includes(q) || plano(p.categoria).includes(q)));
  });

  /** R4-C3: sugiere desde la primera letra (antes pedía dos). */
  readonly sugerenciasProducto = computed(() => {
    if (this.verTodos() || !plano(this.buscarProducto())) return [];
    return this.productosDisponibles().slice(0, 10);
  });

  /** «Ver todos»: los activos (filtrados por lo escrito, si hay algo), de a una tanda. */
  readonly todosLosProductos = computed(() => this.verTodos() ? this.productosDisponibles().slice(0, this.limiteTodos()) : []);
  readonly cuantosDisponibles = computed(() => this.productosDisponibles().length);
  /** Lo que se lista bajo el buscador: todos (si se pidió) o las sugerencias de lo escrito. */
  readonly listaCatalogo = computed(() => this.verTodos() ? this.todosLosProductos() : this.sugerenciasProducto());

  readonly renglones = computed(() => {
    const todas = [...this.opciones(), ...this.productosElegidos()];
    return todas.map(o => ({ ...o, cantidad: this.cantidades().get(`${o.tipo}:${o.id}`) ?? 0 })).filter(r => r.cantidad > 0);
  });
  readonly totalUnidades = computed(() => this.renglones().reduce((s, r) => s + r.cantidad, 0));
  readonly totalValor = computed(() => this.renglones().reduce((s, r) => s + r.cantidad * (Number(r.precio) || 0), 0));
  /** El resumen de arriba nombra los primeros renglones; el resto se cuenta. */
  readonly renglonesResumen = computed(() => this.renglones().slice(0, RENGLONES_EN_RESUMEN));
  readonly renglonesDeMas = computed(() => Math.max(0, this.renglones().length - RENGLONES_EN_RESUMEN));

  constructor() {
    void this.iniciar();
  }

  private async iniciar(): Promise<void> {
    try {
      const [tablero, combos, productos] = await Promise.all([
        firstValueFrom(this.api.tablero()),
        firstValueFrom(this.api.combos()),
        firstValueFrom(this.api.productos({ activos: true })),
      ]);
      this.tablero.set(tablero);
      this.combos.set(combos);
      this.productos.set(productos.items);
      // Desde el tablero: ?oficina=1&articulo=COMBO:5&cantidad=6, o el envío de reposición completo
      // ?oficina=1&articulos=COMBO:5:6,PRODUCTO:12:2. Desde la vitrina: ?articulo=PRODUCTO:12&cantidad=1 (sin oficina:
      // queda elegido y se pide la oficina en el paso 1).
      const q = this.ruta.snapshot.queryParamMap;
      const pedidos = new Map<string, number>();
      const articulo = q.get('articulo');
      const cantidad = Number(q.get('cantidad')) || 0;
      if (articulo && /^(COMBO|PRODUCTO):\d+$/.test(articulo) && cantidad > 0) pedidos.set(articulo, Math.min(100000, Math.floor(cantidad)));
      for (const trozo of (q.get('articulos') ?? '').split(',')) {
        const m = /^(COMBO|PRODUCTO):(\d+):(\d+)$/.exec(trozo.trim());
        if (m && Number(m[3]) > 0) pedidos.set(`${m[1]}:${m[2]}`, Math.min(100000, Number(m[3])));
      }
      if (pedidos.size) this.cantidades.set(pedidos);
      const oficina = Number(q.get('oficina')) || null;
      if (oficina && tablero.oficinas.some(o => o.id === oficina)) {
        this.oficinaId.set(oficina);
        this.paso.set(2);
      }
      if (q.get('vista') === 'lista') this.verLista();
    } catch (e) {
      this.error.set(leerErrorApi(e, 'No se pudo abrir la pantalla de envíos.').mensaje);
    } finally {
      this.cargando.set(false);
    }
  }

  // ── Asistente ──────────────────────────────────────────────────────────────────────────────

  elegirOficina(id: number): void {
    // Cambiar de una oficina a otra vacía lo armado; elegir la primera vez conserva lo que llegó de la vitrina.
    if (this.oficinaId() !== null && this.oficinaId() !== id) this.cantidades.set(new Map());
    this.oficinaId.set(id);
    this.paso.set(2);
    this.hecho.set(null);
  }

  irA(p: Paso): void {
    if (p >= 2 && !this.oficinaId()) return;
    if (p === 3 && !this.totalUnidades()) return;
    this.paso.set(p);
  }

  cantidadDe(o: Opcion): number {
    return this.cantidades().get(`${o.tipo}:${o.id}`) ?? 0;
  }

  poner(o: Opcion, valor: unknown): void {
    const n = Math.max(0, Math.min(100000, Math.floor(Number(valor) || 0)));
    this.cantidades.update(m => {
      const nuevo = new Map(m);
      if (n > 0 || o.tipo === 'PRODUCTO') nuevo.set(`${o.tipo}:${o.id}`, n); else nuevo.delete(`${o.tipo}:${o.id}`);
      return nuevo;
    });
    this.clave = null;
  }

  sumar(o: Opcion, n: number): void {
    this.poner(o, this.cantidadDe(o) + n);
  }

  /** Para dejarla bien surtida: hasta el doble del mínimo (o 10 si el mínimo es 0), menos lo que tiene y lo que va en camino. */
  sugerida(o: Opcion): number {
    const meta = o.minimo > 0 ? o.minimo * 2 : 10;
    return Math.max(0, meta - o.stock - o.en_camino);
  }

  /** Subtotal de un artículo con lo que va de él en el envío. */
  subtotalDe(o: Opcion): number {
    return this.cantidadDe(o) * (Number(o.precio) || 0);
  }

  agregarProducto(p: ProductoCatalogo): void {
    this.cantidades.update(m => new Map(m).set(`PRODUCTO:${p.id}`, 1));
    // Desde «Ver todos» se pueden agregar varios seguidos: no se cierra la lista ni se borra el filtro.
    if (!this.verTodos()) this.buscarProducto.set('');
    this.clave = null;
  }

  alternarVerTodos(): void {
    this.verTodos.update(v => !v);
    this.limiteTodos.set(TANDA_PRODUCTOS);
  }

  verMasProductos(): void {
    this.limiteTodos.update(n => n + TANDA_PRODUCTOS);
  }

  /** Deja el envío en blanco (la oficina elegida se queda). */
  vaciar(): void {
    this.cantidades.set(new Map());
    this.clave = null;
  }

  quitarProducto(o: Opcion): void {
    this.cantidades.update(m => { const n = new Map(m); n.delete(`${o.tipo}:${o.id}`); return n; });
    this.clave = null;
  }

  async enviar(): Promise<void> {
    const oficina = this.oficinaId();
    if (!oficina || !this.totalUnidades() || this.enviando()) return;
    if (!this.clave) this.clave = nuevoUuid();
    this.enviando.set(true);
    this.errorEnvio.set(null);
    try {
      const envio = await firstValueFrom(this.api.crearEnvio({
        oficina_id: oficina,
        observacion: this.observacion().trim() || null,
        clave_idempotencia: this.clave,
        items: this.renglones().map(r => ({ articulo_tipo: r.tipo, articulo_id: r.id, cantidad: r.cantidad })),
      }));
      this.clave = null;
      this.hecho.set(envio);
      this.cantidades.set(new Map());
      this.observacion.set('');
      this.paso.set(1);
      this.oficinaId.set(null);
      this.tablero.set(await firstValueFrom(this.api.tablero()));
    } catch (e) {
      this.errorEnvio.set(leerErrorDeEscritura(e, 'No se pudo registrar el envío.').mensaje);
    } finally {
      this.enviando.set(false);
    }
  }

  nuevoEnvio(): void {
    this.hecho.set(null);
    this.paso.set(1);
  }

  // ── Lista ──────────────────────────────────────────────────────────────────────────────────

  verLista(): void {
    this.vista.set('lista');
    void this.cargarLista();
  }

  async cargarLista(): Promise<void> {
    this.errorLista.set(null);
    try {
      const l = await firstValueFrom(this.api.envios({ estado: this.filtroEstado() || undefined, por_pagina: 60 }));
      this.lista.set(l);
      this.cargarKardex(l.items);
    } catch (e) {
      this.errorLista.set(leerErrorApi(e, 'No se pudieron cargar los envíos.').mensaje);
    }
  }

  /** Un kardex por oficina con envíos recibidos en la lista (son pocas: las 7 oficinas como mucho). */
  private cargarKardex(envios: EnvioMercado[]): void {
    const ids = [...new Set(envios.filter(e => e.recibido_en).map(e => e.oficina_id))].filter(id => !this.kardexPorOficina().has(id));
    for (const id of ids) {
      this.api.kardex(id, undefined, undefined, 300).subscribe({
        next: k => this.kardexPorOficina.update(m => new Map(m).set(id, k)),
        error: () => { /* sin kardex: la línea de tiempo queda sin el tramo de ventas */ },
      });
    }
  }

  /** Seguimiento de un envío recibido (vendidas desde el acta y nivel de hoy), o null mientras no se sepa. */
  seguimiento(e: EnvioMercado): SeguimientoEnvio | null {
    const k = this.kardexPorOficina().get(e.oficina_id);
    if (!k) return null;
    return seguimientoEnvio(e, k, this.tablero()?.oficinas.find(o => o.id === e.oficina_id) ?? null);
  }

  filtrar(estado: string): void {
    this.filtroEstado.set(estado);
    void this.cargarLista();
  }

  pedirAnular(e: EnvioMercado): void {
    this.anulando.set(e.id);
    this.motivoAnular.set('');
  }

  async anular(e: EnvioMercado): Promise<void> {
    const motivo = this.motivoAnular().trim();
    if (!motivo) { this.errorLista.set('Escribe por qué se anula el envío.'); return; }
    try {
      await firstValueFrom(this.api.anularEnvio(e.id, motivo));
      this.anulando.set(null);
      await this.cargarLista();
    } catch (err) {
      this.errorLista.set(leerErrorDeEscritura(err, 'No se pudo anular el envío.').mensaje);
    }
  }

  claseEstado(e: EnvioMercado): string {
    switch (e.estado) {
      case 'EN_CAMINO': return 'en-camino';
      case 'RECIBIDO_CON_NOVEDAD': return 'novedad';
      case 'RECIBIDO': return 'recibido';
      case 'DEVUELTO': return 'devuelto';
      default: return 'anulado';
    }
  }

  chipEstado(e: EnvioMercado): string {
    switch (e.estado) {
      case 'EN_CAMINO': return 'azul';
      case 'RECIBIDO_CON_NOVEDAD': return 'ambar';
      case 'RECIBIDO': return 'verde';
      case 'DEVUELTO': return 'rojo';
      default: return 'gris';
    }
  }

  /** Memorando de remisión (con la constancia de recibido o devolución) para imprimir o guardar como PDF. */
  imprimir(e: EnvioMercado): void {
    void imprimirEnvio(e, () => firstValueFrom(this.api.remision(e.id)));
  }
}
