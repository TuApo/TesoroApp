import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { EtiquetaPrecio } from '../compartido/etiqueta-precio';
import { FirmaRecibido } from '../compartido/firma-recibido';
import { NavegacionComer } from '../compartido/navegacion-comer';
import { NivelComer } from '../compartido/nivel-stock';
import { PasoRecorrido } from '../compartido/recorrido-comer';
import { ImagenesCatalogo } from '../servicios/imagenes-catalogo';
import {
  CeldaStock, EnvioMercado, FirmaEnvio, ListaVentas, MercadosApi, MisOficinas, Tablero, VentaOficina,
} from '../servicios/mercados-api';
import { imprimirEnvio } from '../enviar/comprobante-envio';
import { VentaLibranza } from './venta-libranza';
import { ImpresionLibranza } from '../../tesoreria/autorizaciones/servicios/impresion-libranza';
import { leerErrorApi, leerErrorDeEscritura } from '../utiles/errores';
import { pesos } from '../utiles/formato';
import { nuevoUuid } from '../utiles/idempotencia';
import { fechaHora } from '../../tesoreria/autorizaciones/utiles/formato';

/** Lo que la oficina va anotando de un renglón del envío al recibirlo. */
interface RenglonRecepcion {
  linea: number;
  nombre: string;
  cantidad: number;
  recibidas: number;
  averias: number;
  observacion: string;
}

interface Aviso {
  texto: string;
  error?: boolean;
  venta?: VentaOficina;
}

const CLAVE_OFICINA = 'tuapo.comer.oficina';

const GUIA: PasoRecorrido[] = [
  { ancla: 'rv-oficina', titulo: 'Tu oficina', texto: 'Todo lo de esta pantalla es de la oficina que ves aquí. Si atiendes varias, elige la que estás trabajando.' },
  { ancla: 'rv-recibir', titulo: '1. Cuando llega un envío', texto: 'La comercializadora te avisa por la campana y el envío aparece aquí «en camino». Cuando llegue, toca «Ya llegó: registrar recepción».' },
  { ancla: 'rv-recibir', titulo: 'Cuenta lo que llegó', texto: 'Por defecto dice que llegó todo. Si faltó algo o llegó dañado, cambia el número y cuenta qué pasó en la observación. Firma en la pantalla (o aprueba con tu usuario): lo bueno entra a tu inventario. Si no lo vas a recibir, usa «Devolver envío».' },
  { ancla: 'rv-vender', titulo: '2. Vender', texto: 'Cada caja es un combo o producto que tienes, con lo que te queda. Las casillas muestran el nivel y la rayita, el mínimo.' },
  { ancla: 'rv-boton-vender', titulo: 'Un toque por cada uno', texto: 'Toca «Vendí 1» cada vez que vendas uno de contado. Si te equivocas, toca «Deshacer» en el aviso de abajo. Para vender varios o anotar la cédula o el bono, usa el enlace de debajo.' },
  { ancla: 'rv-libranza', titulo: 'Con libranza', texto: 'Si la persona lo paga por nómina: «Vender con libranza», escribe la cédula, mira el cupo, escoge el combo y genera la libranza para que la firme.' },
  { ancla: 'rv-hoy', titulo: '3. Lo vendido hoy', texto: 'Aquí queda cada venta del día con su hora. Puedes deshacer las tuyas de hoy. Cuando te quedan pocos, la comercializadora ya recibió el aviso para reponer.' },
];

/**
 * «Recibir y vender» (C1): la pantalla de la oficina.
 *
 *  1. Por recibir: los envíos de la comercializadora que van en camino a esta oficina. Se cuenta lo que llegó (por
 *     defecto, todo) y lo dañado; si falta algo o llega dañado hay que decir qué pasó. Al confirmar nace el acta.
 *  2. Vender: una caja por combo o producto que la oficina tiene; «Vendí 1» descuenta del stock con un toque y se
 *     puede deshacer enseguida. Si se quiere, se anota la cédula de quien compró y el código del bono.
 *  3. Ventas de hoy: lo vendido en el día, con deshacer para las propias.
 */
@Component({
  selector: 'app-comer-recibir-vender',
  standalone: true,
  imports: [FormsModule, MatIconModule, NavegacionComer, NivelComer, EtiquetaPrecio, FirmaRecibido, VentaLibranza],
  providers: [ImagenesCatalogo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './recibir-vender.html',
  styleUrls: ['../../treasury/styles/tesoreria-comun.css', '../estilos/comercializadora.css', '../estilos/mercados.css', './recibir-vender.css'],
})
export class RecibirVender {
  private readonly api = inject(MercadosApi);
  private readonly ruta = inject(ActivatedRoute, { optional: true });
  private readonly libranzas = inject(ImpresionLibranza);
  readonly imagenes = inject(ImagenesCatalogo);

  readonly pesos = pesos;
  readonly guia = GUIA;
  readonly fechaHora = fechaHora;

  readonly mis = signal<MisOficinas | null>(null);
  readonly oficinaId = signal<number | null>(null);
  readonly tablero = signal<Tablero | null>(null);
  readonly porRecibir = signal<EnvioMercado[]>([]);
  readonly ventas = signal<ListaVentas | null>(null);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);

  readonly recibiendo = signal<number | null>(null);
  readonly renglones = signal<RenglonRecepcion[]>([]);
  readonly observacionRecepcion = signal('');
  readonly guardandoActa = signal(false);
  readonly errorActa = signal<string | null>(null);
  readonly actaHecha = signal<EnvioMercado | null>(null);
  private readonly clavesActa = new Map<number, string>();
  /** C-A1: firma (o aprobación) de quien recibe; sin ella no se registra el acta. */
  readonly firmaActa = signal<FirmaEnvio | null>(null);
  /** C-A1: devolver el envío entero. */
  readonly devolviendo = signal<number | null>(null);
  readonly motivoDevolucion = signal('');
  readonly firmaDevolucion = signal<FirmaEnvio | null>(null);
  readonly guardandoDevolucion = signal(false);
  readonly errorDevolucion = signal<string | null>(null);
  readonly devuelto = signal<EnvioMercado | null>(null);
  /** C-A3: venta con libranza abierta, y con qué combo. */
  readonly libranzaAbierta = signal(false);
  readonly libranzaPre = signal<string | null>(null);
  readonly reimprimiendo = signal<number | null>(null);
  /**
   * El servidor ya tiene lo de la ronda 3 (firma del recibido, devolución, libranza). Mientras no, la pantalla funciona
   * como antes: recibe sin firma, sin «Devolver envío» ni «Vender con libranza» (se mira una vez al abrir).
   */
  readonly servidorRonda3 = signal(false);

  readonly vendiendo = signal<ReadonlySet<string>>(new Set());
  readonly abierta = signal<string | null>(null);
  readonly cantidadExtra = signal(1);
  readonly documentoExtra = signal('');
  readonly bonoExtra = signal('');
  readonly aviso = signal<Aviso | null>(null);
  private temporizador: ReturnType<typeof setTimeout> | null = null;

  readonly oficina = computed(() => this.mis()?.oficinas.find(o => o.id === this.oficinaId()) ?? null);
  readonly fila = computed(() => this.tablero()?.oficinas.find(o => o.id === this.oficinaId()) ?? null);
  /** Lo que se puede vender: lo que alguna vez llegó a la oficina, con stock primero. */
  readonly cajas = computed<CeldaStock[]>(() => {
    const f = this.fila();
    if (!f) return [];
    return f.articulos.filter(a => a.nivel !== 'SIN_MOVIMIENTO' || a.en_camino > 0)
      .sort((a, b) => Number(b.stock > 0) - Number(a.stock > 0));
  });
  readonly hayNovedad = computed(() => this.renglones().some(r => r.recibidas < r.cantidad || r.averias > 0));
  readonly faltaObservacion = computed(() => this.hayNovedad() && !this.observacionRecepcion().trim()
    && !this.renglones().some(r => r.observacion.trim()));

  constructor() {
    inject(DestroyRef).onDestroy(() => { if (this.temporizador) clearTimeout(this.temporizador); });
    void this.iniciar();
  }

  private async iniciar(): Promise<void> {
    try {
      const mis = await firstValueFrom(this.api.misOficinas());
      this.mis.set(mis);
      // Desde el QR del comprobante impreso: ?envio=<id> abre la recepción de ese envío en su oficina.
      const pedido = Number(this.ruta?.snapshot.queryParamMap.get('envio')) || null;
      if (pedido && await this.abrirEnvioPedido(pedido, mis)) return;
      let guardada: number | null = null;
      try { guardada = Number(localStorage.getItem(CLAVE_OFICINA)) || null; } catch { guardada = null; }
      const inicial = mis.oficinas.find(o => o.id === guardada)?.id ?? (mis.oficinas.length === 1 ? mis.oficinas[0].id : null);
      this.oficinaId.set(inicial);
      void this.mirarServidor();
      if (inicial) await this.cargar();
    } catch (e) {
      this.error.set(leerErrorApi(e, 'No se pudo abrir la pantalla de la oficina.').mensaje);
    } finally {
      this.cargando.set(false);
    }
  }

  private async mirarServidor(): Promise<void> {
    try {
      await firstValueFrom(this.api.condicionesLibranza());
      this.servidorRonda3.set(true);
    } catch {
      this.servidorRonda3.set(false);
    }
  }

  /** Busca el envío del QR entre los que van en camino; si es de una oficina mía, la elige y abre la recepción. */
  private async abrirEnvioPedido(id: number, mis: MisOficinas): Promise<boolean> {
    try {
      const p = await firstValueFrom(this.api.envios({ estado: 'EN_CAMINO', por_pagina: 200 }));
      const e = p.items.find(x => x.id === id);
      if (e && mis.oficinas.some(o => o.id === e.oficina_id)) {
        this.oficinaId.set(e.oficina_id);
        try { localStorage.setItem(CLAVE_OFICINA, String(e.oficina_id)); } catch { /* sin almacenamiento */ }
        await this.cargar();
        const enCola = this.porRecibir().find(x => x.id === id);
        if (enCola) this.abrirRecepcion(enCola);
        return true;
      }
      this.avisar({ texto: 'Ese envío ya se recibió, se anuló o no es de tu oficina.', error: true });
    } catch { /* se sigue como si se hubiera entrado sin el código */ }
    return false;
  }

  elegirOficina(valor: string | number | null): void {
    const id = Number(valor) || null;
    this.oficinaId.set(id);
    this.recibiendo.set(null);
    this.actaHecha.set(null);
    this.devolviendo.set(null);
    this.libranzaAbierta.set(false);
    try { if (id) localStorage.setItem(CLAVE_OFICINA, String(id)); } catch { /* sin almacenamiento */ }
    if (id) void this.cargar();
  }

  async cargar(): Promise<void> {
    const id = this.oficinaId();
    if (!id) return;
    this.error.set(null);
    try {
      const [tablero, envios, ventas] = await Promise.all([
        firstValueFrom(this.api.tablero(id)),
        firstValueFrom(this.api.envios({ estado: 'EN_CAMINO', oficina_id: id, por_pagina: 50 })),
        firstValueFrom(this.api.ventas(id)),
      ]);
      this.tablero.set(tablero);
      this.porRecibir.set(envios.items);
      this.ventas.set(ventas);
    } catch (e) {
      this.error.set(leerErrorApi(e, 'No se pudo cargar el inventario de la oficina.').mensaje);
    }
  }

  // ── Recibir ────────────────────────────────────────────────────────────────────────────────

  abrirRecepcion(envio: EnvioMercado): void {
    this.actaHecha.set(null);
    this.devuelto.set(null);
    this.devolviendo.set(null);
    this.errorActa.set(null);
    this.firmaActa.set(null);
    this.observacionRecepcion.set('');
    this.recibiendo.set(envio.id);
    this.renglones.set(envio.items.map(i => ({
      linea: i.linea, nombre: i.nombre, cantidad: i.cantidad, recibidas: i.cantidad, averias: 0, observacion: '',
    })));
  }

  cerrarRecepcion(): void {
    this.recibiendo.set(null);
    this.errorActa.set(null);
  }

  llegoTodo(): void {
    this.renglones.update(rs => rs.map(r => ({ ...r, recibidas: r.cantidad, averias: 0 })));
  }

  cambiar(linea: number, campo: 'recibidas' | 'averias', valor: unknown): void {
    const n = Math.max(0, Math.floor(Number(valor) || 0));
    this.renglones.update(rs => rs.map(r => {
      if (r.linea !== linea) return r;
      const nuevo = { ...r, [campo]: n };
      nuevo.recibidas = Math.min(nuevo.recibidas, r.cantidad);
      nuevo.averias = Math.min(nuevo.averias, nuevo.recibidas);
      return nuevo;
    }));
  }

  observar(linea: number, texto: string): void {
    this.renglones.update(rs => rs.map(r => r.linea === linea ? { ...r, observacion: texto } : r));
  }

  async firmarActa(): Promise<void> {
    const envioId = this.recibiendo();
    if (!envioId || this.guardandoActa()) return;
    if (this.faltaObservacion()) {
      this.errorActa.set('Faltó algo o llegó dañado: cuenta qué pasó en la observación.');
      return;
    }
    const firma = this.firmaActa();
    if (!firma && this.servidorRonda3()) {
      this.errorActa.set('Firma en la pantalla o aprueba con tu usuario para registrar el recibido.');
      return;
    }
    let clave = this.clavesActa.get(envioId);
    if (!clave) { clave = nuevoUuid(); this.clavesActa.set(envioId, clave); }
    this.guardandoActa.set(true);
    this.errorActa.set(null);
    try {
      const recepcion = {
        clave_idempotencia: clave,
        observacion: this.observacionRecepcion().trim() || null,
        items: this.renglones().map(r => ({
          linea: r.linea, recibidas: r.recibidas, averias: r.averias, observacion: r.observacion.trim() || null,
        })),
      };
      // Sin la ronda 3 en el servidor: la recepción de siempre (sin firma).
      const hecho = this.servidorRonda3() && firma
        ? (await firstValueFrom(this.api.recibirFirmado(envioId, { ...recepcion, firma }))).envio
        : await firstValueFrom(this.api.recibir(envioId, recepcion));
      this.clavesActa.delete(envioId);
      this.actaHecha.set(hecho);
      this.firmaActa.set(null);
      this.recibiendo.set(null);
      await this.cargar();
    } catch (e) {
      this.errorActa.set(leerErrorDeEscritura(e, 'No se pudo registrar la recepción.').mensaje);
    } finally {
      this.guardandoActa.set(false);
    }
  }

  // ── Devolver (C-A1) ────────────────────────────────────────────────────────────────────────

  pedirDevolucion(envio: EnvioMercado): void {
    this.recibiendo.set(null);
    this.actaHecha.set(null);
    this.devuelto.set(null);
    this.devolviendo.set(envio.id);
    this.motivoDevolucion.set('');
    this.firmaDevolucion.set(null);
    this.errorDevolucion.set(null);
  }

  async devolver(): Promise<void> {
    const envioId = this.devolviendo();
    if (!envioId || this.guardandoDevolucion()) return;
    const motivo = this.motivoDevolucion().trim();
    if (motivo.length < 5) { this.errorDevolucion.set('Cuenta por qué devuelves el envío (mínimo 5 letras).'); return; }
    const firma = this.firmaDevolucion();
    if (!firma) { this.errorDevolucion.set('Firma en la pantalla o aprueba con tu usuario para devolverlo.'); return; }
    this.guardandoDevolucion.set(true);
    this.errorDevolucion.set(null);
    try {
      const r = await firstValueFrom(this.api.devolver(envioId, { motivo, firma }));
      this.devuelto.set(r.envio);
      this.devolviendo.set(null);
      await this.cargar();
    } catch (e) {
      this.errorDevolucion.set(leerErrorDeEscritura(e, 'No se pudo devolver el envío.').mensaje);
    } finally {
      this.guardandoDevolucion.set(false);
    }
  }

  /** Memorando de remisión con su constancia (recibido, firma o devolución) para imprimir o guardar como PDF. */
  imprimirMemorando(e: EnvioMercado): void {
    void imprimirEnvio(e, () => firstValueFrom(this.api.remision(e.id)));
  }

  // ── Vender con libranza (C-A3) ─────────────────────────────────────────────────────────────

  abrirLibranza(c: CeldaStock | null = null): void {
    this.libranzaPre.set(c ? this.llave(c) : null);
    this.libranzaAbierta.set(true);
    setTimeout(() => document.getElementById('rv-libranza')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  }

  alVenderConLibranza(v: VentaOficina): void {
    const c = this.cajas().find(x => x.articulo_tipo === v.articulo_tipo && x.articulo_id === v.articulo_id);
    if (c) this.ponerStock(c, v.stock ?? c.stock - v.cantidad, v.nivel);
    void this.refrescarVentas();
  }

  async reimprimirLibranza(v: VentaOficina): Promise<void> {
    if (!v.transaccion_id || this.reimprimiendo()) return;
    this.reimprimiendo.set(v.id);
    try {
      await this.libranzas.imprimir(v.transaccion_id, { salida: 'imprimir' });
    } catch (e) {
      this.avisar({ texto: leerErrorApi(e, 'No se imprimió la libranza.').mensaje, error: true });
    } finally {
      this.reimprimiendo.set(null);
    }
  }

  // ── Vender ─────────────────────────────────────────────────────────────────────────────────

  llave(c: CeldaStock): string {
    return `${c.articulo_tipo}:${c.articulo_id}`;
  }

  estaVendiendo(c: CeldaStock): boolean {
    return this.vendiendo().has(this.llave(c));
  }

  alternarMas(c: CeldaStock): void {
    const k = this.llave(c);
    if (this.abierta() === k) { this.abierta.set(null); return; }
    this.abierta.set(k);
    this.cantidadExtra.set(1);
    this.documentoExtra.set('');
    this.bonoExtra.set('');
  }

  async vender(c: CeldaStock, conDetalle = false): Promise<void> {
    const oficina = this.oficinaId();
    const k = this.llave(c);
    if (!oficina || this.vendiendo().has(k)) return;
    const cantidad = conDetalle ? Math.max(1, Math.floor(this.cantidadExtra() || 1)) : 1;
    this.vendiendo.update(s => new Set(s).add(k));
    try {
      const venta = await firstValueFrom(this.api.vender({
        oficina_id: oficina, articulo_tipo: c.articulo_tipo, articulo_id: c.articulo_id, cantidad,
        documento: conDetalle ? (this.documentoExtra().trim() || null) : null,
        codigo_bono: conDetalle ? (this.bonoExtra().trim() || null) : null,
        clave_idempotencia: nuevoUuid(),
      }));
      this.ponerStock(c, venta.stock ?? c.stock - cantidad, venta.nivel);
      if (conDetalle) this.abierta.set(null);
      const quedan = venta.stock ?? 0;
      this.avisar({
        texto: `Vendiste ${cantidad} ${c.nombre}. ${quedan === 0 ? 'Ya no quedan.' : `Quedan ${quedan}.`}`
          + (venta.nivel === 'MINIMO' || venta.nivel === 'AGOTADO' ? ' La comercializadora ya recibió el aviso para reponer.' : ''),
        venta,
      });
      void this.refrescarVentas();
    } catch (e) {
      this.avisar({ texto: leerErrorDeEscritura(e, 'No se pudo registrar la venta.').mensaje, error: true });
      void this.cargar();
    } finally {
      this.vendiendo.update(s => { const n = new Set(s); n.delete(k); return n; });
    }
  }

  async deshacer(venta: VentaOficina): Promise<void> {
    try {
      const anulada = await firstValueFrom(this.api.anularVenta(venta.id));
      this.avisar({ texto: `Se deshizo la venta de ${anulada.cantidad} ${anulada.articulo}.` });
      await this.cargar();
    } catch (e) {
      this.avisar({ texto: leerErrorDeEscritura(e, 'No se pudo deshacer la venta.').mensaje, error: true });
    }
  }

  private async refrescarVentas(): Promise<void> {
    const id = this.oficinaId();
    if (!id) return;
    try { this.ventas.set(await firstValueFrom(this.api.ventas(id))); } catch { /* se queda la lista anterior */ }
  }

  private ponerStock(c: CeldaStock, stock: number, nivel?: CeldaStock['nivel']): void {
    this.tablero.update(t => {
      if (!t) return t;
      return {
        ...t,
        oficinas: t.oficinas.map(o => o.id !== this.oficinaId() ? o : {
          ...o,
          articulos: o.articulos.map(a => this.llave(a) !== this.llave(c) ? a : {
            ...a, stock, nivel: nivel ?? a.nivel, vendidas_hoy: a.vendidas_hoy + Math.max(0, a.stock - stock),
          }),
        }),
      };
    });
  }

  /** Atajo de la barra del celular: baja a «Ventas de hoy» sin cambiar la ruta (la app usa enrutado por hash). */
  irAVentas(ev: Event): void {
    ev.preventDefault();
    document.getElementById('rv-hoy')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  private avisar(a: Aviso): void {
    this.aviso.set(a);
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = setTimeout(() => this.aviso.set(null), a.venta ? 9000 : 7000);
  }

  cerrarAviso(): void {
    this.aviso.set(null);
  }

  etiquetaNivel(c: CeldaStock): string {
    if (c.stock <= 0) return 'Agotado';
    if (c.nivel === 'MINIMO') return 'Por reponer';
    return '';
  }

  numero(v: unknown): number {
    return Number(v) || 0;
  }
}
