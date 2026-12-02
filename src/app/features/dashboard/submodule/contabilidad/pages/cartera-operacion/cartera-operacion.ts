import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, WritableSignal, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Observable, Subscription, from, of } from 'rxjs';
import { catchError, map, mergeMap, switchMap } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PlantillasApi } from '../../core/plantillas-api.service';
import { Comprobante } from '../../core/fincore.models';
import { cifra, hoyIso, leerMonto, pesos } from '../../core/formato';
import { dia, momento, num } from '../../core/bancos.models';
import {
  AccionLista, Anticipo, AplicacionAnticipo, BitacoraCobranza, CambioRut, CoincidenciaLista, DatoLista, DiferenciaTresVias, HallazgoRut, LecturaRut, NaturalezaAnticipo, OrdenCompra, ResultadoCargaLista,
  ResultadoCotejo, ResultadoTareasCobranza, TipoAnticipo, TipoRecepcion, TresVias, TresViasDetalle, leerJson,
} from '../../core/cartera-operacion.models';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';
import { SelectorTercero } from '../../components/selector-tercero/selector-tercero';
import { mensajeError } from '../comprobantes/comprobante-util';

type Pestana = 'anticipos' | 'tres-vias' | 'cobranza' | 'listas' | 'rut';

interface LineaRetencion { concepto: string; base: string; valor: string }
interface FormAnticipo { tipo: TipoAnticipo | ''; naturaleza: NaturalezaAnticipo | ''; terceroId: string | null; numero: string; contrato: string; valor: string; retenciones: LineaRetencion[] }
interface FormAplicar { documento: string; cuenta: string; valor: string; fecha: string }
interface LineaOrden { descripcion: string; cantidad: string; precio: string; iva: string }
interface FormOrden { proveedorId: string | null; numero: string; fecha: string; moneda: string; lineas: LineaOrden[] }
interface LineaRecibida { linea: string; cantidad: string; descripcion: string }
interface FormRecepcion { ordenId: string; tipo: TipoRecepcion | ''; fecha: string; archivo: File | null; lineas: LineaRecibida[] }
interface FormGestion { tipo: string; resultado: string; nota: string }
interface FormComunicacion { fecha: string; archivo: File | null }
interface FormCarga { lista: string; version: string; archivo: File | null }
interface FormDecision { c: CoincidenciaLista; accion: AccionLista | ''; dato: DatoLista; motivo: string }
interface FilaDiffRut extends CambioRut { campo: string }

const POR_PAGINA = 25;
const SOLO_LECTURA = 'Su rol en esta empresa es de solo lectura';
const SOLO_OFICIAL = 'Esta función es exclusiva del oficial de cumplimiento y su usuario no tiene ese rol. Si necesita saber por qué un tercero está retenido, consúltelo con él.';
const ETIQUETA_CAMPO_RUT: Record<string, string> = { responsabilidades: 'Responsabilidades', ciiu: 'CIIU', direccion: 'Dirección', municipio_dane: 'Municipio (DANE)' };

const lineaOrden = (): LineaOrden => ({ descripcion: '', cantidad: '', precio: '', iva: '' });
const formAnticipo = (): FormAnticipo => ({ tipo: '', naturaleza: '', terceroId: null, numero: '', contrato: '', valor: '', retenciones: [] });
const retencionCompleta = (r: LineaRetencion): boolean => !!r.concepto.trim() && (leerMonto(r.base) ?? -1) >= 0 && (leerMonto(r.valor) ?? -1) >= 0;
const formOrden = (): FormOrden => ({ proveedorId: null, numero: '', fecha: hoyIso(), moneda: 'COP', lineas: [lineaOrden()] });
const formRecepcion = (): FormRecepcion => ({ ordenId: '', tipo: '', fecha: hoyIso(), archivo: null, lineas: [] });

/** Clave de idempotencia de un intento. `randomUUID` solo existe en contexto seguro; `getRandomValues` en todos. */
function nuevaClave(): string {
  const c = globalThis.crypto;
  if (typeof c.randomUUID === 'function') return c.randomUUID();
  return Array.from(c.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Operación de cartera: anticipos y sus cruces, conciliación a tres vías, cobranza, listas restrictivas y lectura del RUT. Todo lo que mueve el libro o un tercero
 * lo decide una persona en el servidor; la pantalla solo deshabilita lo que este le va a rechazar y muestra sus mensajes tal cual. El nombre de una lista
 * restrictiva solo aparece en la respuesta de un cotejo, que el servidor únicamente entrega al oficial de cumplimiento.
 */
@Component({
  selector: 'app-fin-cartera-operacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, SelectorTercero, SelectorCuenta],
  templateUrl: './cartera-operacion.html',
  styleUrls: ['../../styles/fin-comun.css', '../../styles/bancos-comun.css', './cartera-operacion.css'],
})
export class CarteraOperacion {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private plantillasApi = inject(PlantillasApi);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private destroyRef = inject(DestroyRef);

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly dia = dia;
  readonly momento = momento;
  readonly num = num;
  readonly motivoSoloLectura = SOLO_LECTURA;

  readonly pestana = signal<Pestana>('anticipos');
  readonly soloLectura = signal(false);
  /** Id de la acción en curso; una sola a la vez. */
  readonly trabajando = signal<string | null>(null);
  readonly bloqueado = computed(() => this.soloLectura() || !!this.trabajando());
  private pedidoSesion?: Subscription;

  // ── Anticipos ──────────────────────────────────────────────────────────────
  readonly anticipos = signal<Anticipo[]>([]);
  readonly cargandoAnticipos = signal(false);
  readonly errorAnticipos = signal<string | null>(null);
  readonly paginaAnticipos = signal(0);
  readonly paginasAnticipos = computed(() => Math.max(1, Math.ceil(this.anticipos().length / POR_PAGINA)));
  readonly visiblesAnticipos = computed(() => {
    const i = Math.min(this.paginaAnticipos(), this.paginasAnticipos() - 1) * POR_PAGINA;
    return this.anticipos().slice(i, i + POR_PAGINA);
  });
  /** El listado trae solo el id del tercero: los nombres se piden para la página visible. */
  readonly nombres = signal<Record<string, string>>({});
  private pedidoAnticipos?: Subscription;
  private pedidoNombres?: Subscription;

  readonly fAnticipo = signal<FormAnticipo>(formAnticipo());
  readonly faltaAnticipo = computed(() => {
    const f = this.fAnticipo(), v = leerMonto(f.valor), e: string[] = [];
    if (!f.tipo) e.push('el tipo');
    if (!f.naturaleza) e.push('la naturaleza');
    if (!f.terceroId) e.push('el tercero');
    if (!f.numero.trim()) e.push('el número');
    if (!f.contrato.trim()) e.push('el contrato');
    if (v === null || v <= 0) e.push('un valor mayor que cero');
    if (f.retenciones.some(r => !retencionCompleta(r))) e.push('concepto, base y valor de cada retención');
    return e;
  });

  readonly pagoDe = signal<Anticipo | null>(null);
  readonly comprobantes = signal<Comprobante[]>([]);
  readonly buscandoComprobantes = signal(false);
  readonly busquedaComprobante = signal('');
  readonly comprobanteId = signal('');

  readonly aplicarDe = signal<Anticipo | null>(null);
  readonly fAplicar = signal<FormAplicar>({ documento: '', cuenta: '', valor: '', fecha: hoyIso() });
  readonly faltaAplicar = computed(() => {
    const f = this.fAplicar();
    return !f.documento.trim() || !f.cuenta || !f.fecha || (f.valor.trim() !== '' && (leerMonto(f.valor) ?? 0) <= 0);
  });
  /** Se conserva tras un fallo o al cerrar: reintentar lo mismo no cruza dos veces aunque la primera respuesta se haya perdido. */
  private intentoCruce: { huella: string; clave: string } | null = null;
  readonly crucesDe = signal<Anticipo | null>(null);
  readonly cruces = signal<AplicacionAnticipo[]>([]);
  readonly cargandoCruces = signal(false);
  private pedidoCruces?: Subscription;

  // ── Tres vías ──────────────────────────────────────────────────────────────
  readonly facturas = signal<Record<string, any>[]>([]);
  readonly cargandoFacturas = signal(false);
  private facturasPedidas = false;
  readonly fOrden = signal<FormOrden>(formOrden());
  readonly faltaOrden = computed(() => {
    const f = this.fOrden();
    return !f.proveedorId || !f.numero.trim() || !f.fecha || !f.lineas.length
      || f.lineas.some(l => !l.descripcion.trim() || (leerMonto(l.cantidad) ?? 0) <= 0 || (leerMonto(l.precio) ?? -1) < 0);
  });
  readonly ordenes = signal<OrdenCompra[]>([]);
  readonly cargandoOrdenes = signal(false);
  readonly proveedorOrdenes = signal<string | null>(null);
  private pedidoOrdenes?: Subscription;
  /** La consulta de órdenes no trae líneas: de las creadas aquí se recuerdan para prellenar la recepción. */
  private lineasOrden: Record<string, string[]> = {};
  readonly fRecepcion = signal<FormRecepcion>(formRecepcion());
  readonly faltaRecepcion = computed(() => {
    const f = this.fRecepcion();
    if (!f.ordenId.trim() || !f.tipo || !f.fecha) return true;
    const llenas = f.lineas.filter(l => l.cantidad.trim());
    if (llenas.some(l => !/^\d+$/.test(l.linea.trim()) || (leerMonto(l.cantidad) ?? 0) <= 0)) return true;
    return f.tipo === 'FISICA' && !llenas.length;
  });
  readonly facturaId = signal('');
  readonly ordenLigar = signal('');
  /** Órdenes del proveedor de la factura elegida. */
  readonly ordenesFactura = signal<OrdenCompra[]>([]);
  private pedidoOrdenesFactura?: Subscription;
  readonly match = signal<TresVias | null>(null);
  readonly cargandoMatch = signal(false);
  private pedidoMatch?: Subscription;
  /** Solo con las diferencias en pantalla y la factura en disputa. */
  readonly puedeLiberar = computed(() => !!this.facturaId() && this.match()?.purchase_invoice_id === this.facturaId() && this.match()?.estado === 'EN_DISPUTA');
  readonly diferencias = computed<DiferenciaTresVias[]>(() => leerJson<TresViasDetalle>(this.match()?.diferencias_json, {}).diferencias ?? []);

  // ── Cobranza ───────────────────────────────────────────────────────────────
  readonly corte = signal(hoyIso());
  readonly resultadoTareas = signal<ResultadoTareasCobranza | null>(null);
  readonly cobTercero = signal<string | null>(null);
  readonly cobDocumento = signal('');
  readonly bitacora = signal<BitacoraCobranza | null>(null);
  readonly cargandoBitacora = signal(false);
  readonly errorBitacora = signal<string | null>(null);
  /** Tercero y documento de la bitácora en pantalla: lo que se registra queda sobre estos. */
  private consultado: { tercero: string; documento: string } | null = null;
  readonly fGestion = signal<FormGestion>({ tipo: '', resultado: '', nota: '' });
  readonly fComunicacion = signal<FormComunicacion>({ fecha: hoyIso(), archivo: null });
  /** La bitácora llega ordenada por fecha: la última comunicación es la que manda. */
  readonly ultimaComunicacion = computed(() => this.bitacora()?.comunicaciones.at(-1) ?? null);

  // ── Listas restrictivas ────────────────────────────────────────────────────
  readonly listasDenegado = signal(false);
  readonly fCarga = signal<FormCarga>({ lista: '', version: '', archivo: null });
  readonly resultadoCarga = signal<ResultadoCargaLista | null>(null);
  readonly listaTercero = signal<string | null>(null);
  readonly cotejo = signal<ResultadoCotejo | null>(null);
  readonly decision = signal<FormDecision | null>(null);

  // ── RUT ────────────────────────────────────────────────────────────────────
  readonly rutTercero = signal<string | null>(null);
  readonly rutArchivo = signal<File | null>(null);
  readonly lectura = signal<LecturaRut | null>(null);
  readonly lecturaId = signal('');
  readonly diffRut = computed<FilaDiffRut[]>(() => Object.entries(leerJson<Record<string, CambioRut>>(this.lectura()?.diff_json, {})).map(([campo, c]) => ({ campo, antes: c.antes, despues: c.despues })));
  readonly hallazgosRut = computed<HallazgoRut[]>(() => leerJson<HallazgoRut[]>(this.lectura()?.hallazgos_json, []));
  readonly camposRut = computed(() => leerJson<Record<string, unknown>>(this.lectura()?.campos_json, {}));
  readonly consultandoLectura = signal(false);
  private pedidoLectura?: Subscription;
  /** Aprobar o rechazar exige tener en pantalla lo que se decide. */
  readonly lecturaEnPantalla = computed(() => !!this.lecturaId().trim() && this.lectura()?.id === this.lecturaId().trim());

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        this.limpiar();
        this.pedidoSesion?.unsubscribe();
        this.soloLectura.set(false);
        if (!empresa) return;
        this.pedidoSesion = this.plantillasApi.usuario().subscribe({ next: u => this.soloLectura.set(u?.solo_lectura === true), error: () => this.soloLectura.set(false) });
        this.cargarAnticipos();
        if (this.pestana() === 'tres-vias') this.cargarFacturas();
      });
    });
    this.destroyRef.onDestroy(() => [this.pedidoSesion, this.pedidoAnticipos, this.pedidoNombres, this.pedidoCruces, this.pedidoOrdenes, this.pedidoOrdenesFactura, this.pedidoMatch, this.pedidoLectura].forEach(p => p?.unsubscribe()));
  }

  /** Nada de otra empresa sobrevive al cambio. */
  private limpiar(): void {
    this.anticipos.set([]); this.nombres.set({}); this.paginaAnticipos.set(0); this.errorAnticipos.set(null);
    this.fAnticipo.set(formAnticipo()); this.pagoDe.set(null); this.aplicarDe.set(null); this.pedidoCruces?.unsubscribe(); this.crucesDe.set(null); this.cruces.set([]); this.intentoCruce = null;
    this.facturas.set([]); this.facturasPedidas = false; this.fOrden.set(formOrden()); this.pedidoOrdenes?.unsubscribe(); this.ordenes.set([]); this.proveedorOrdenes.set(null); this.lineasOrden = {}; this.fRecepcion.set(formRecepcion());
    this.pedidoMatch?.unsubscribe(); this.pedidoOrdenesFactura?.unsubscribe(); this.facturaId.set(''); this.ordenLigar.set(''); this.ordenesFactura.set([]); this.match.set(null); this.cargandoMatch.set(false);
    this.resultadoTareas.set(null); this.cobTercero.set(null); this.cobDocumento.set(''); this.bitacora.set(null); this.errorBitacora.set(null); this.consultado = null;
    this.fGestion.set({ tipo: '', resultado: '', nota: '' }); this.fComunicacion.set({ fecha: hoyIso(), archivo: null });
    this.listasDenegado.set(false); this.fCarga.set({ lista: '', version: '', archivo: null }); this.resultadoCarga.set(null); this.listaTercero.set(null); this.cotejo.set(null); this.decision.set(null);
    this.rutTercero.set(null); this.rutArchivo.set(null); this.pedidoLectura?.unsubscribe(); this.lectura.set(null); this.lecturaId.set(''); this.consultandoLectura.set(false);
  }

  // ── Comunes ────────────────────────────────────────────────────────────────

  elegirPestana(p: Pestana): void {
    this.pestana.set(p);
    if (p === 'tres-vias' && !this.facturasPedidas) this.cargarFacturas();
  }

  cambiar<T extends object>(s: WritableSignal<T>, p: Partial<T>): void {
    s.update(x => ({ ...x, ...p }));
  }

  archivoDe(ev: Event): File | null {
    const i = ev.target as HTMLInputElement;
    return i.files?.[0] ?? null;
  }

  chip(estado: string | null | undefined): string {
    switch (estado) {
      case 'PAGADO': case 'CONFORME': case 'LIBERADA': case 'APLICADA': case 'VIVA': case 'LIMPIO': return 'fin-chip fin-chip--ok';
      case 'BORRADOR': case 'EN_DISPUTA': case 'LEIDA': case 'APROBADA_1': case 'REVISAR': case 'PENDIENTE': return 'fin-chip fin-chip--warn';
      case 'ANULADO': case 'REVERSADA': case 'RECHAZADA': case 'ERROR': case 'BLOQUEADO': case 'COINCIDENCIA': return 'fin-chip fin-chip--danger';
      default: return 'fin-chip';
    }
  }

  private subir(archivo: File): Observable<string> {
    return this.api.subirArchivos([archivo], 'SOPORTE').pipe(map(rs => {
      const x = (rs ?? [])[0] ?? {};
      const id = (x['archivo_id'] ?? x['archivoId'] ?? x['id']) as string | undefined;
      if (!id) throw new Error('El archivo no se pudo subir');
      return id;
    }));
  }

  private exito(titulo: string): void {
    void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2400, showConfirmButton: false, title: titulo });
  }

  private falla(titulo: string, e: unknown): void {
    this.trabajando.set(null);
    void Swal.fire({ icon: 'warning', title: titulo, text: mensajeError(e) });
  }

  private irAlPanel(): void {
    setTimeout(() => this.host.nativeElement.querySelector('.co-panel')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 40);
  }

  private async pedirMotivo(titulo: string, texto: string, boton: string): Promise<string | null> {
    const r = await Swal.fire({
      title: titulo, text: texto, input: 'textarea', inputPlaceholder: 'Motivo', inputValidator: v => (!v?.trim() ? 'Indique el motivo' : null),
      icon: 'question', showCancelButton: true, confirmButtonText: boton, cancelButtonText: 'Cancelar',
    });
    return r.isConfirmed ? String(r.value).trim() : null;
  }

  // ── Anticipos ──────────────────────────────────────────────────────────────

  cargarAnticipos(): void {
    this.pedidoAnticipos?.unsubscribe();
    this.cargandoAnticipos.set(true);
    this.errorAnticipos.set(null);
    this.pedidoAnticipos = this.api.anticipos().subscribe({
      next: a => { this.anticipos.set(a ?? []); this.cargandoAnticipos.set(false); this.resolverNombres(); },
      error: e => { this.errorAnticipos.set(mensajeError(e, 'No se pudieron cargar los anticipos')); this.cargandoAnticipos.set(false); },
    });
  }

  irPaginaAnticipos(delta: number): void {
    this.paginaAnticipos.update(p => Math.max(0, Math.min(this.paginasAnticipos() - 1, p + delta)));
    this.resolverNombres();
  }

  private resolverNombres(): void {
    const ya = this.nombres();
    const ids = [...new Set(this.visiblesAnticipos().map(a => a.party_id))].filter(id => id && !ya[id]);
    if (!ids.length) return;
    this.pedidoNombres?.unsubscribe();
    this.pedidoNombres = from(ids).pipe(
      mergeMap(id => this.api.tercero(id).pipe(map(r => [id, r.tercero?.nombre ?? ''] as const), catchError(() => of([id, ''] as const))), 4),
    ).subscribe(([id, nombre]) => { if (nombre) this.nombres.update(n => ({ ...n, [id]: nombre })); });
  }

  crearAnticipo(): void {
    const f = this.fAnticipo(), valor = leerMonto(f.valor);
    if (this.bloqueado() || this.faltaAnticipo().length || !f.tipo || !f.naturaleza || !f.terceroId || valor === null) return;
    this.trabajando.set('crear-anticipo');
    const retenciones = f.retenciones.map(r => ({ concepto: r.concepto.trim(), base_retenida: leerMonto(r.base) ?? 0, valor_retenido: leerMonto(r.valor) ?? 0 }));
    this.api.anticipoCrear({ tipo: f.tipo, naturaleza: f.naturaleza, tercero_id: f.terceroId, numero: f.numero.trim(), contrato_ref: f.contrato.trim(), valor, retenciones }).subscribe({
      next: a => {
        this.trabajando.set(null);
        // Tipo y naturaleza se vuelven a elegir: el siguiente anticipo no los hereda.
        this.cambiar(this.fAnticipo, { tipo: '', naturaleza: '', numero: '', contrato: '', valor: '', retenciones: [] });
        this.exito(`Anticipo ${a.numero} creado`);
        this.cargarAnticipos();
      },
      error: e => this.falla('No se pudo crear el anticipo', e),
    });
  }

  cambiarRetencion(i: number, p: Partial<LineaRetencion>): void {
    this.fAnticipo.update(f => ({ ...f, retenciones: f.retenciones.map((r, j) => j === i ? { ...r, ...p } : r) }));
  }

  agregarRetencion(): void {
    this.fAnticipo.update(f => ({ ...f, retenciones: [...f.retenciones, { concepto: '', base: '', valor: '' }] }));
  }

  quitarRetencion(i: number): void {
    this.fAnticipo.update(f => ({ ...f, retenciones: f.retenciones.filter((_, j) => j !== i) }));
  }

  abrirPago(a: Anticipo): void {
    this.aplicarDe.set(null);
    this.crucesDe.set(null);
    this.pagoDe.set(a);
    this.comprobanteId.set('');
    this.busquedaComprobante.set('');
    this.buscarComprobantes();
    this.irAlPanel();
  }

  /** Solo contabilizados del mismo tercero: es lo único que el servidor acepta enlazar. */
  buscarComprobantes(): void {
    const a = this.pagoDe();
    if (!a) return;
    this.buscandoComprobantes.set(true);
    this.api.comprobantes({ estado: 'CONTABILIZADO', tercero: a.party_id, q: this.busquedaComprobante().trim() || null, limite: 50, offset: 0 }).subscribe({
      next: r => { this.comprobantes.set(r.filas ?? []); this.buscandoComprobantes.set(false); },
      error: e => { this.comprobantes.set([]); this.buscandoComprobantes.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudieron buscar los comprobantes', text: mensajeError(e) }); },
    });
  }

  enlazarPago(): void {
    const a = this.pagoDe(), c = this.comprobanteId();
    if (!a || !c || this.bloqueado()) return;
    this.trabajando.set('pago');
    this.api.anticipoEnlazarPago(a.id, c).subscribe({
      next: () => { this.trabajando.set(null); this.pagoDe.set(null); this.exito('Comprobante de pago enlazado'); this.cargarAnticipos(); },
      error: e => this.falla('No se pudo enlazar el pago', e),
    });
  }

  abrirAplicar(a: Anticipo): void {
    this.pagoDe.set(null);
    this.crucesDe.set(null);
    this.aplicarDe.set(a);
    this.fAplicar.set({ documento: '', cuenta: '', valor: '', fecha: hoyIso() });
    this.irAlPanel();
  }

  /** La misma clave mientras sea el mismo intento (mismos datos); otros datos son otro intento. */
  private claveDelIntento(huella: string): string {
    if (this.intentoCruce?.huella !== huella) this.intentoCruce = { huella, clave: nuevaClave() };
    return this.intentoCruce.clave;
  }

  async aplicar(): Promise<void> {
    const a = this.aplicarDe(), f = this.fAplicar();
    if (!a || this.faltaAplicar() || this.bloqueado()) return;
    const valor = f.valor.trim() ? leerMonto(f.valor) : null;
    const r = await Swal.fire({
      title: 'Cruzar el anticipo', icon: 'question', showCancelButton: true, confirmButtonText: 'Cruzar', cancelButtonText: 'Cancelar',
      text: `Anticipo ${a.numero} contra el documento ${f.documento.trim()}, ${valor === null ? 'por el menor entre los dos saldos' : `hasta ${pesos(valor, { decimales: true })}`}. Se contabiliza un comprobante con fecha ${dia(f.fecha)}.`,
    });
    if (!r.isConfirmed) return;
    const clave = this.claveDelIntento(JSON.stringify([a.id, f.documento.trim(), f.cuenta, valor, f.fecha]));
    this.trabajando.set('aplicar');
    this.api.anticipoAplicar(a.id, { documento_ref: f.documento.trim(), cuenta_documento: f.cuenta, valor, fecha: f.fecha, clave_idempotencia: clave }).subscribe({
      next: x => {
        this.trabajando.set(null);
        this.intentoCruce = null;
        this.aplicarDe.set(null);
        this.exito(`Cruzado por ${pesos(num(x.valor), { decimales: true })}`);
        this.cargarAnticipos();
        this.verCruces(a);
      },
      error: e => this.falla('No se pudo cruzar el anticipo', e),
    });
  }

  verCruces(a: Anticipo): void {
    this.pagoDe.set(null);
    this.aplicarDe.set(null);
    this.crucesDe.set(a);
    this.cargarCruces(a);
    this.irAlPanel();
  }

  private cargarCruces(a: Anticipo): void {
    this.pedidoCruces?.unsubscribe();
    this.cruces.set([]);
    this.cargandoCruces.set(true);
    this.pedidoCruces = this.api.anticipoAplicaciones(a.id).subscribe({
      next: c => { this.cruces.set(c ?? []); this.cargandoCruces.set(false); },
      error: e => { this.cargandoCruces.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudieron cargar los cruces', text: mensajeError(e) }); },
    });
  }

  async reversarCruce(x: AplicacionAnticipo): Promise<void> {
    if (this.bloqueado()) return;
    const motivo = await this.pedirMotivo('Reversar el cruce', `Cruce con ${x.documento_ref}. Se reversa su comprobante y el saldo del anticipo vuelve a quedar disponible.`, 'Reversar');
    if (!motivo) return;
    this.trabajando.set('reversar');
    this.api.anticipoReversarCruce(x.id, motivo).subscribe({
      next: () => {
        this.trabajando.set(null);
        this.exito('Cruce reversado');
        this.cargarAnticipos();
        const a = this.crucesDe();
        if (a) this.cargarCruces(a);
      },
      error: e => this.falla('No se pudo reversar el cruce', e),
    });
  }

  // ── Tres vías ──────────────────────────────────────────────────────────────

  /** Ya causada no se liga a otra orden: la lista muestra solo las que siguen abiertas. */
  cargarFacturas(): void {
    this.facturasPedidas = true;
    this.cargandoFacturas.set(true);
    this.cargarOrdenes();
    this.api.comprasBandeja().subscribe({
      next: fs => { this.facturas.set((fs ?? []).filter(f => !f['entry_id'])); this.cargandoFacturas.set(false); },
      error: e => { this.facturasPedidas = false; this.cargandoFacturas.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudieron cargar las facturas de compra', text: mensajeError(e) }); },
    });
  }

  /** Lista de la recepción, por el proveedor elegido o de toda la empresa (el servidor limita a 300). */
  cargarOrdenes(): void {
    this.pedidoOrdenes?.unsubscribe();
    this.cargandoOrdenes.set(true);
    this.pedidoOrdenes = this.api.cxpOrdenesCompra(this.proveedorOrdenes()).subscribe({
      next: o => { this.ordenes.set(o ?? []); this.cargandoOrdenes.set(false); },
      error: e => { this.cargandoOrdenes.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudieron cargar las órdenes de compra', text: mensajeError(e) }); },
    });
  }

  filtrarOrdenes(proveedor: string | null): void {
    this.proveedorOrdenes.set(proveedor);
    this.cambiar(this.fRecepcion, { ordenId: '', lineas: [] });
    this.cargarOrdenes();
  }

  textoOrden(o: OrdenCompra): string {
    return `${o.numero} · ${dia(o.fecha)} · ${o.moneda}`;
  }

  cambiarLineaOrden(i: number, p: Partial<LineaOrden>): void {
    this.fOrden.update(f => ({ ...f, lineas: f.lineas.map((l, j) => j === i ? { ...l, ...p } : l) }));
  }

  agregarLineaOrden(): void {
    this.fOrden.update(f => ({ ...f, lineas: [...f.lineas, lineaOrden()] }));
  }

  quitarLineaOrden(i: number): void {
    this.fOrden.update(f => ({ ...f, lineas: f.lineas.filter((_, j) => j !== i) }));
  }

  crearOrden(): void {
    const f = this.fOrden();
    if (this.faltaOrden() || this.bloqueado() || !f.proveedorId) return;
    this.trabajando.set('orden');
    this.api.cxpCrearOrdenCompra({
      proveedor_id: f.proveedorId, numero: f.numero.trim(), fecha: f.fecha, moneda: f.moneda.trim() || 'COP',
      lineas: f.lineas.map(l => ({ descripcion: l.descripcion.trim(), cantidad: leerMonto(l.cantidad) ?? 0, precio_unitario: leerMonto(l.precio) ?? 0, iva_pct: l.iva.trim() ? leerMonto(l.iva) : null })),
    }).subscribe({
      next: o => {
        this.trabajando.set(null);
        this.lineasOrden[o.id] = f.lineas.map(l => l.descripcion.trim());
        this.cambiar(this.fOrden, { numero: '', lineas: [lineaOrden()] });
        this.proveedorOrdenes.set(null);
        this.cargarOrdenes();
        this.elegirOrdenRecepcion(o.id);
        this.exito(`Orden ${o.numero} creada`);
      },
      error: e => this.falla('No se pudo crear la orden de compra', e),
    });
  }

  elegirOrdenRecepcion(id: string): void {
    this.cambiar(this.fRecepcion, { ordenId: id, lineas: (this.lineasOrden[id] ?? []).map((descripcion, i) => ({ linea: String(i + 1), cantidad: '', descripcion })) });
  }

  cambiarLineaRecibida(i: number, p: Partial<LineaRecibida>): void {
    this.fRecepcion.update(f => ({ ...f, lineas: f.lineas.map((l, j) => j === i ? { ...l, ...p } : l) }));
  }

  agregarLineaRecibida(): void {
    this.fRecepcion.update(f => ({ ...f, lineas: [...f.lineas, { linea: '', cantidad: '', descripcion: '' }] }));
  }

  quitarLineaRecibida(i: number): void {
    this.fRecepcion.update(f => ({ ...f, lineas: f.lineas.filter((_, j) => j !== i) }));
  }

  registrarRecepcion(): void {
    const f = this.fRecepcion();
    if (this.faltaRecepcion() || this.bloqueado() || !f.tipo) return;
    const tipo = f.tipo;
    const lineas = f.lineas.filter(l => l.cantidad.trim()).map(l => ({ linea: Number(l.linea), cantidad: leerMonto(l.cantidad) ?? 0 }));
    this.trabajando.set('recepcion');
    (f.archivo ? this.subir(f.archivo) : of<string | null>(null)).pipe(
      switchMap(archivo_id => this.api.cxpRegistrarRecepcion({ orden_id: f.ordenId.trim(), tipo, fecha: f.fecha, archivo_id, lineas })),
    ).subscribe({
      next: () => { this.trabajando.set(null); this.fRecepcion.set(formRecepcion()); this.exito('Recepción registrada'); },
      error: e => this.falla('No se pudo registrar la recepción', e),
    });
  }

  /** Consulta sin evaluar: quien va a liberar ve las diferencias y sigue pudiendo liberar. */
  elegirFactura(id: string): void {
    this.facturaId.set(id);
    this.ordenLigar.set('');
    this.match.set(null);
    this.ordenesFactura.set([]);
    this.pedidoMatch?.unsubscribe();
    this.pedidoOrdenesFactura?.unsubscribe();
    this.cargandoMatch.set(false);
    if (!id) return;
    const proveedor = (this.facturas().find(f => f['id'] === id)?.['proveedor_id'] as string | null | undefined) ?? null;
    this.pedidoOrdenesFactura = this.api.cxpOrdenesCompra(proveedor).subscribe({ next: o => this.ordenesFactura.set(o ?? []), error: () => this.ordenesFactura.set([]) });
    this.consultarMatch(id);
  }

  private consultarMatch(id: string): void {
    this.pedidoMatch?.unsubscribe();
    this.cargandoMatch.set(true);
    this.pedidoMatch = this.api.cxpResultadoTresVias(id).subscribe({
      next: m => { this.match.set(m); this.cargandoMatch.set(false); },
      // 404: la factura aún no se ha ligado a una orden; no es un error para quien la acaba de elegir.
      error: e => {
        this.match.set(null);
        this.cargandoMatch.set(false);
        if ((e as { status?: number } | null)?.status !== 404) void Swal.fire({ icon: 'warning', title: 'No se pudo consultar la factura', text: mensajeError(e) });
      },
    });
  }

  textoFactura(f: Record<string, any>): string {
    return `${f['numero'] ?? 'Sin número'} · ${f['proveedor_nombre'] ?? ''}`;
  }

  evaluar(): void {
    const id = this.facturaId();
    if (!id || this.bloqueado()) return;
    this.trabajando.set('evaluar');
    this.api.cxpEvaluarTresVias(id, this.ordenLigar().trim() || null).subscribe({
      next: m => { this.trabajando.set(null); this.match.set(m); this.exito('Factura evaluada'); },
      error: e => this.falla('No se pudo evaluar la factura', e),
    });
  }

  async liberar(): Promise<void> {
    const id = this.facturaId();
    if (!this.puedeLiberar() || this.bloqueado()) return;
    const motivo = await this.pedirMotivo('Liberar la factura', 'Quien evaluó la factura no puede liberarla: debe hacerlo otra persona.', 'Liberar');
    if (!motivo) return;
    this.trabajando.set('liberar');
    this.api.cxpLiberarTresVias(id, motivo).subscribe({
      next: m => { this.trabajando.set(null); this.match.set(m); this.exito('Factura liberada'); },
      error: e => this.falla('No se pudo liberar la factura', e),
    });
  }

  // ── Cobranza ───────────────────────────────────────────────────────────────

  generarTareas(): void {
    if (this.bloqueado()) return;
    this.trabajando.set('tareas');
    this.resultadoTareas.set(null);
    this.api.cobranzaGenerarTareas(this.corte() || null).subscribe({
      next: r => { this.trabajando.set(null); this.resultadoTareas.set(r); },
      error: e => this.falla('No se pudieron generar las tareas', e),
    });
  }

  verBitacora(): void {
    const tercero = this.cobTercero(), documento = this.cobDocumento().trim();
    if (!tercero || !documento) return;
    this.cargandoBitacora.set(true);
    this.errorBitacora.set(null);
    this.api.cobranzaBitacora(tercero, documento).subscribe({
      next: b => { this.bitacora.set(b); this.consultado = { tercero, documento }; this.cargandoBitacora.set(false); },
      error: e => { this.bitacora.set(null); this.consultado = null; this.errorBitacora.set(mensajeError(e, 'No se pudo cargar la bitácora')); this.cargandoBitacora.set(false); },
    });
  }

  registrarGestion(): void {
    const f = this.fGestion(), c = this.consultado;
    if (!c || !f.tipo.trim() || this.bloqueado()) return;
    this.trabajando.set('gestion');
    this.api.cobranzaRegistrarGestion({ tercero_id: c.tercero, documento: c.documento, tipo: f.tipo.trim(), resultado: f.resultado.trim() || null, nota: f.nota.trim() || null }).subscribe({
      next: () => { this.trabajando.set(null); this.fGestion.set({ tipo: '', resultado: '', nota: '' }); this.exito('Gestión registrada'); this.verBitacora(); },
      error: e => this.falla('No se pudo registrar la gestión', e),
    });
  }

  registrarComunicacion(): void {
    const f = this.fComunicacion(), c = this.consultado;
    if (!c || !f.fecha || this.bloqueado()) return;
    this.trabajando.set('comunicacion');
    (f.archivo ? this.subir(f.archivo) : of<string | null>(null)).pipe(
      switchMap(archivo_id => this.api.cobranzaRegistrarComunicacion({ tercero_id: c.tercero, documento: c.documento, fecha: f.fecha, archivo_id })),
    ).subscribe({
      next: x => {
        this.trabajando.set(null);
        this.fComunicacion.set({ fecha: hoyIso(), archivo: null });
        void Swal.fire({ icon: 'success', title: 'Comunicación registrada', text: `Fecha mínima de reporte: ${dia(x.fecha_minima_reporte)}. Esto solo deja constancia: no reporta a nadie.` });
        this.verBitacora();
      },
      error: e => this.falla('No se pudo registrar la comunicación', e),
    });
  }

  // ── Listas restrictivas ────────────────────────────────────────────────────

  readonly mensajeSoloOficial = SOLO_OFICIAL;

  /** Un 403 cierra la sección: sin formularios, sin resultados y sin decir qué listas hay. */
  private fallaListas(titulo: string, e: unknown): void {
    if ((e as { status?: number } | null)?.status === 403) {
      this.trabajando.set(null);
      this.listasDenegado.set(true);
      this.cotejo.set(null);
      this.decision.set(null);
      this.resultadoCarga.set(null);
      return;
    }
    this.falla(titulo, e);
  }

  cargarLista(): void {
    const f = this.fCarga(), archivo = f.archivo;
    if (!f.lista.trim() || !f.version.trim() || !archivo || this.bloqueado()) return;
    this.trabajando.set('carga');
    this.resultadoCarga.set(null);
    this.subir(archivo).pipe(
      switchMap(archivo_id => this.api.listasCargar({ lista: f.lista.trim(), version: f.version.trim(), archivo_id })),
    ).subscribe({
      next: r => { this.trabajando.set(null); this.resultadoCarga.set(r); this.fCarga.set({ lista: '', version: '', archivo: null }); },
      error: e => this.fallaListas('No se pudo cargar la lista', e),
    });
  }

  cotejar(): void {
    const t = this.listaTercero();
    if (!t || this.bloqueado()) return;
    this.trabajando.set('cotejo');
    this.decision.set(null);
    this.api.listasCotejar(t).subscribe({
      next: r => { this.trabajando.set(null); this.cotejo.set(r); },
      error: e => this.fallaListas('No se pudo cotejar el tercero', e),
    });
  }

  /** Solo se elige la coincidencia a decidir; acción y motivo siempre los pone la persona. */
  abrirDecision(c: CoincidenciaLista): void {
    this.decision.set({ c, accion: '', dato: c.dato === 'NOMBRE' ? 'NOMBRE' : 'DOCUMENTO', motivo: '' });
    this.irAlPanel();
  }

  decidir(): void {
    const d = this.decision(), t = this.cotejo()?.party_id;
    if (!d || !t || !d.accion || !d.motivo.trim() || this.bloqueado()) return;
    this.trabajando.set('decision');
    this.api.listasDecidir(t, { lista: d.c.lista, version: d.c.version, dato: d.dato, accion: d.accion, motivo: d.motivo.trim() }).subscribe({
      next: r => {
        this.trabajando.set(null);
        this.decision.set(null);
        this.cotejo.update(x => x ? { ...x, listas_estado: r.listas_estado } : x);
        this.exito('Decisión registrada');
      },
      error: e => this.fallaListas('No se pudo registrar la decisión', e),
    });
  }

  /** BLOQUEADO y COINCIDENCIA son los dos estados con retención activa. */
  readonly conRetencion = computed(() => ['BLOQUEADO', 'COINCIDENCIA'].includes(this.cotejo()?.listas_estado ?? ''));

  async liberarRetencion(): Promise<void> {
    const t = this.cotejo()?.party_id;
    if (!t || !this.conRetencion() || this.bloqueado()) return;
    const motivo = await this.pedirMotivo('Liberar la retención', 'Los pagos a este tercero dejan de estar retenidos por cumplimiento.', 'Liberar');
    if (!motivo) return;
    this.trabajando.set('liberar-retencion');
    this.api.listasLiberar(t, motivo).subscribe({
      next: r => {
        this.trabajando.set(null);
        this.decision.set(null);
        this.cotejo.update(x => x ? { ...x, listas_estado: r.listas_estado } : x);
        this.exito('Retención liberada');
      },
      error: e => this.fallaListas('No se pudo liberar la retención', e),
    });
  }

  // ── RUT ────────────────────────────────────────────────────────────────────

  etiquetaCampoRut(c: string): string {
    return ETIQUETA_CAMPO_RUT[c] ?? c;
  }

  listaDeCampo(v: unknown): string {
    if (v === null || v === undefined || v === '') return '—';
    return Array.isArray(v) ? (v.length ? v.join(', ') : '—') : String(v);
  }

  leerRut(): void {
    const t = this.rutTercero(), a = this.rutArchivo();
    if (!t || !a || this.bloqueado()) return;
    this.trabajando.set('rut-leer');
    this.subir(a).pipe(switchMap(id => this.api.rutLeer(t, id))).subscribe({
      next: l => { this.trabajando.set(null); this.lectura.set(l); this.lecturaId.set(l.id); },
      error: e => this.falla('No se pudo leer el RUT', e),
    });
  }

  consultarLectura(): void {
    const id = this.lecturaId().trim();
    if (!id) return;
    this.pedidoLectura?.unsubscribe();
    this.lectura.set(null);
    this.consultandoLectura.set(true);
    this.pedidoLectura = this.api.rutDetalle(id).subscribe({
      next: l => { this.lectura.set(l); this.consultandoLectura.set(false); },
      error: e => { this.consultandoLectura.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo consultar la lectura', text: mensajeError(e) }); },
    });
  }

  async aprobarRut(): Promise<void> {
    const id = this.lecturaId().trim();
    if (!this.lecturaEnPantalla() || this.bloqueado()) return;
    const segunda = this.lectura()?.estado === 'APROBADA_1';
    const r = await Swal.fire({
      title: segunda ? 'Segunda aprobación' : 'Primera aprobación',
      text: segunda ? 'Con esta aprobación el cambio se aplica al tercero, sin retroactividad.' : 'Después debe aprobar otra persona para que el cambio se aplique.',
      icon: 'question', showCancelButton: true, confirmButtonText: 'Aprobar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.trabajando.set('rut-aprobar');
    this.api.rutAprobar(id).subscribe({
      next: l => { this.trabajando.set(null); this.lectura.set(l); this.exito(l.estado === 'APLICADA' ? 'RUT aplicado al tercero' : 'Primera aprobación registrada'); },
      error: e => this.falla('No se pudo aprobar la lectura', e),
    });
  }

  async rechazarRut(): Promise<void> {
    const id = this.lecturaId().trim();
    if (!this.lecturaEnPantalla() || this.bloqueado()) return;
    const motivo = await this.pedirMotivo('Rechazar la lectura', 'El tercero no cambia.', 'Rechazar');
    if (!motivo) return;
    this.trabajando.set('rut-rechazar');
    this.api.rutRechazar(id, motivo).subscribe({
      next: l => { this.trabajando.set(null); this.lectura.set(l); this.exito('Lectura rechazada'); },
      error: e => this.falla('No se pudo rechazar la lectura', e),
    });
  }
}
