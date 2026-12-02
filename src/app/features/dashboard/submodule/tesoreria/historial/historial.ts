import { ChangeDetectionStrategy, Component, DestroyRef, Injector, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { Subscription, firstValueFrom } from 'rxjs';

import { ColumnaTabla, OrdenTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import type { DatosLibranza } from '../autorizaciones/libranza/libranza-pdf';
import { etiquetaEstado, etiquetaSede, etiquetaTipo, tonoEstado } from '../autorizaciones/utiles/etiquetas';
import { ErrorApi, leerErrorApi, leerErrorApiDeDescarga } from '../autorizaciones/utiles/errores';
import { conMiles, descargarBlob, fechaHora, pesos } from '../autorizaciones/utiles/formato';
import { codigoEjecucion } from '../autorizaciones/utiles/codigos';
import { ESTADOS_TRANSACCION } from '../compartido/tipos';
import { textoDeError } from '../compartido/utiles/errores-de-consulta';
import { esDia, marcaDeArchivo, rangoInvertido, relojDeBogota } from '../compartido/utiles/rangos';
import {
  AccionDetalleMovimiento, DatosDetalleMovimiento, DetalleMovimiento,
} from './detalle-movimiento/detalle-movimiento';
import { embellecerExcel } from './excel-bonito';
import { FiltrosHistorial, HistorialApi, MovimientoHistorial, OrdenHistorial } from './servicios/historial-api';
import { CampoFecha } from '../compartido/campo-fecha/campo-fecha';

/** Columnas que no salen de entrada: quien las necesita las enciende y se le recuerdan. */
export type ColumnaOpcional = 'sede_autorizacion' | 'codigo_autorizacion' | 'origen' | 'recibio';

const COLUMNAS_OPCIONALES: ReadonlyArray<{ id: ColumnaOpcional; etiqueta: string }> = [
  { id: 'sede_autorizacion', etiqueta: 'Sede' },
  { id: 'codigo_autorizacion', etiqueta: 'Código' },
  { id: 'origen', etiqueta: 'Origen' },
  // R4-T8 (27-nov): quién recibió el bono (titular o tercero con carta), por la auditoría de la fiduciaria.
  { id: 'recibio', etiqueta: 'Recibió' },
];

const CLAVE_COLUMNAS = 'tesoreria-historial:columnas-opcionales';
const ESPERA_TEXTO_MS = 400;

/**
 * Historial de tesorería como tabla (requisito T-HISTORIAL): todas las autorizaciones y
 * ejecuciones —mercado, feria, calamidad, programado y lo que viene del programa de escritorio—
 * de TODAS las personas, con descarga a Excel.
 *
 * Pantalla simple a pedido de Nathalia (reunión del 13-nov, R4): solo «Cédula o nombre», «Desde»,
 * «Hasta» y la lista «Estado», más «Actualizar» y «Descargar Excel». Sin cédula se ve a todas las
 * personas (el servidor no recorta por quien consulta). Salieron el mini tablero, las cifras de
 * arriba, Temporal, Sede, Autorizado por, los botones de concepto y de estado, los atajos de fecha,
 * «Autorizados sin ejecutar» (= Estado «Pendiente») y el enlace a Informes.
 *
 * Todo lo pesado lo hace el servidor (`GET /gestion_tesoreria/v2/historial`): filtrar, ordenar y
 * paginar. La tabla estándar va en modo servidor y esta pantalla solo le pasa la página.
 *
 * Un solo Excel: «Descargar Excel» pide al servidor TODO lo filtrado. El «Excel» propio de la tabla
 * (que bajaba solo la página visible) va apagado para que nadie se lleve 50 filas creyendo que son todas.
 *
 * Inicio e Informes pueden abrir el historial con más cortes en el enlace (concepto, sede, temporal,
 * usuario que autoriza). Esos no tienen casilla: se aplican y se muestran en una línea con «Quitar».
 *
 * La pantalla vieja (`/dashboard/history/authorizations-history`) sigue viva y no se toca.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-historial',
  standalone: true,
  imports: [CampoFecha, MatIconModule, ...TABLA_ESTANDAR],
  templateUrl: './historial.html',
  styleUrls: [
    '../../treasury/styles/tesoreria-comun.css',
    '../compartido/estilos/estructura.css',
    './historial.css',
  ],
})
export class HistorialTesoreria {

  private readonly api = inject(HistorialApi);
  private readonly dialogo = inject(MatDialog);
  private readonly ruta = inject(ActivatedRoute);
  private readonly inyector = inject(Injector);

  readonly pesos = pesos;
  readonly codigoEjecucion = codigoEjecucion;
  readonly conMiles = conMiles;
  readonly etiquetaTipo = etiquetaTipo;
  readonly etiquetaEstado = etiquetaEstado;
  readonly etiquetaSede = etiquetaSede;
  readonly textoDeError = textoDeError;
  readonly columnasOpcionales = COLUMNAS_OPCIONALES;
  /** La lista «Estado»: Todos (vacío) y los tres del contrato, en ese orden. */
  readonly estadosDisponibles = ESTADOS_TRANSACCION;

  // ── Filtros (lo que hay en el formulario) ─────────────────────────────────────────────────────
  readonly texto = signal('');
  readonly desde = signal('');
  readonly hasta = signal('');
  /** `''` = Todos; si no, PENDIENTE, EJECUTADA o ANULADA. */
  readonly estado = signal('');

  // Cortes que solo llegan en el enlace (Inicio, Informes): no tienen casilla, se ven en una línea.
  readonly tipos = signal<string[]>([]);
  readonly temporal = signal('');
  readonly sede = signal('');
  readonly autorizador = signal('');

  readonly errorRango = computed(() =>
    rangoInvertido(this.desde(), this.hasta()) ? 'La fecha «desde» no puede ser posterior a «hasta».' : null);

  /** Los cortes del enlace que están puestos, en palabras («Concepto: Mercado, Feria», «Sede: SOACHA»…). */
  readonly filtrosDelEnlace = computed<string[]>(() => {
    const out: string[] = [];
    if (this.tipos().length) out.push(`Concepto: ${this.tipos().map(t => etiquetaTipo(t)).join(', ')}`);
    if (this.sede()) out.push(`Sede: ${etiquetaSede(this.sede())}`);
    if (this.temporal()) out.push(`Temporal: ${this.temporal()}`);
    if (this.autorizador()) out.push(`Autorizado por: ${this.autorizador()}`);
    return out;
  });

  /** Para no cerrar con «..» la línea del enlace cuando el último valor ya trae punto («HEIDY P.»). */
  readonly terminaEnPunto = (texto: string): boolean => texto.trimEnd().endsWith('.');

  /** Cuántos filtros hay puestos (para «Limpiar filtros»). */
  readonly filtrosPuestos = computed(() =>
    [this.texto().trim(), this.desde(), this.hasta(), this.estado()].filter(Boolean).length + this.filtrosDelEnlace().length);

  // ── Resultado ─────────────────────────────────────────────────────────────────────────────────
  readonly filas = signal<MovimientoHistorial[]>([]);
  readonly total = signal(0);
  readonly pagina = signal(0);
  readonly porPagina = signal(50);
  readonly orden = signal<OrdenHistorial | null>(null);
  readonly cargando = signal(false);
  readonly consultado = signal(false);
  readonly error = signal<ErrorApi | null>(null);
  /** Aviso que no es un error: p. ej. una columna por la que el servidor no ordena. */
  readonly aviso = signal<string | null>(null);

  /**
   * Filtros y orden de lo que está EN PANTALLA (los de la última consulta que respondió). El
   * Excel usa estos y no lo que haya escrito a medias en el formulario: debe cuadrar con la tabla.
   */
  readonly vigentes = signal<FiltrosHistorial>({});
  private ordenVigente: OrdenHistorial | null = null;

  // ── Descarga y libranza ───────────────────────────────────────────────────────────────────────
  readonly descargando = signal(false);
  readonly errorDescarga = signal<ErrorApi | null>(null);
  readonly descargaHecha = signal<string | null>(null);
  /** Id del movimiento cuya libranza se está generando. */
  readonly imprimiendo = signal<number | null>(null);
  readonly errorLibranza = signal<string | null>(null);

  readonly puedeDescargar = computed(() => !this.descargando() && !this.cargando() && this.total() > 0);

  // ── Columnas ──────────────────────────────────────────────────────────────────────────────────
  readonly extras = signal<ColumnaOpcional[]>(leerColumnasGuardadas());

  /**
   * El `id` de cada columna es la clave del contrato por la que ordena el servidor (`orden=id,asc`).
   * La fecha se entrega como hora de reloj de Bogotá para que la tabla la ordene, copie y exporte bien.
   */
  private readonly columnasFijas: ColumnaTabla<MovimientoHistorial>[] = [
    { id: 'numero_documento', header: 'Cédula', tarjeta: 'subtitulo', valor: m => m.numero_documento },
    { id: 'nombre', header: 'Nombre', tarjeta: 'titulo', minAncho: '190px',
      valor: m => m.nombre ?? '', formato: m => m.nombre || 'Sin nombre' },
    { id: 'autorizado_en', header: 'Fecha y hora', tarjeta: 'meta', minAncho: '150px',
      valor: m => relojDeBogota(m.autorizado_en), formato: m => fechaHora(m.autorizado_en) || '—',
      copiaTexto: m => fechaHora(m.autorizado_en) },
    { id: 'tipo_operacion', header: 'Concepto', tarjeta: 'meta', valor: m => etiquetaTipo(m.tipo_operacion, m.concepto) },
    { id: 'monto_autorizado', header: 'Valor autorizado', align: 'right', tarjeta: 'meta',
      valor: m => m.monto_autorizado, formato: m => pesos(m.monto_autorizado), copiaTexto: m => numeroLimpio(m.monto_autorizado) },
    { id: 'monto_ejecutado', header: 'Valor ejecutado', align: 'right', tarjeta: 'meta',
      valor: m => m.monto_ejecutado, formato: m => pesos(m.monto_ejecutado), copiaTexto: m => numeroLimpio(m.monto_ejecutado) },
    { id: 'estado', header: 'Estado', align: 'center', tarjeta: 'badge',
      valor: m => etiquetaEstado(m.estado), badge: m => ({ texto: etiquetaEstado(m.estado), tono: tonoEstado(m.estado) }) },
    { id: 'autorizado_por', header: 'Autorizado por', prioridad: 2, tarjeta: 'meta',
      valor: m => m.autorizado_por ?? '', formato: m => m.autorizado_por || '—' },
    { id: 'ejecutado_por', header: 'Ejecutado por', prioridad: 3, tarjeta: 'meta',
      valor: m => m.ejecutado_por ?? '', formato: m => m.ejecutado_por || '—' },
    { id: 'cuotas', header: 'Cuotas', align: 'center', prioridad: 2, tarjeta: 'meta',
      valor: m => m.cuotas || '', formato: m => (m.cuotas ? String(m.cuotas) : '—') },
    { id: 'observacion', header: 'Observación', ordenable: false, prioridad: 3, tarjeta: 'meta', minAncho: '200px',
      valor: m => m.observacion ?? '' },
    { id: 'temporal', header: 'Temporal', prioridad: 3, tarjeta: 'meta',
      valor: m => m.temporal ?? '', formato: m => m.temporal || '—' },
  ];

  private readonly columnasExtra: Record<ColumnaOpcional, ColumnaTabla<MovimientoHistorial>> = {
    sede_autorizacion: { id: 'sede_autorizacion', header: 'Sede', prioridad: 3, tarjeta: 'meta',
      valor: m => etiquetaSede(m.sede_autorizacion), formato: m => etiquetaSede(m.sede_autorizacion) || '—' },
    // T-A1 (24-nov) y R4-T6 (27-nov): autorización y ejecución de la misma línea, juntas, con UN solo código de
    // ejecución en toda la plataforma: la autorización + «-EJ» (también las del escritorio; su código al azar queda
    // como referencia interna y no se muestra aquí).
    codigo_autorizacion: { id: 'codigo_autorizacion', header: 'Código', prioridad: 3, tarjeta: 'meta', minAncho: '300px',
      valor: m => m.codigo_autorizacion ?? '',
      formato: m => [m.codigo_autorizacion || '—', codigoEjecucion(m.codigo_autorizacion, m.codigo_ejecucion)]
        .filter(Boolean).join(' · ') },
    origen: { id: 'origen', header: 'Origen', prioridad: 3, tarjeta: 'meta', valor: m => this.textoOrigen(m) },
    recibio: { id: 'recibio', header: 'Recibió', prioridad: 3, tarjeta: 'meta', ordenable: false, minAncho: '240px',
      valor: m => String(m.recibio ?? '').replace(/^Recibió:\s*/, ''),
      formato: m => String(m.recibio ?? '').replace(/^Recibió:\s*/, '') || '—' },
  };

  readonly columnas = computed<ColumnaTabla<MovimientoHistorial>[]>(() => [
    ...this.columnasFijas,
    ...COLUMNAS_OPCIONALES.filter(c => this.extras().includes(c.id)).map(c => this.columnasExtra[c.id]),
  ]);

  readonly idFila = (m: MovimientoHistorial) => m.id;
  /** Lo anulado se atenúa; un monto imposible se resalta para que nadie lo sume a ojo. */
  readonly claseFila = (m: MovimientoHistorial) =>
    m.atipica ? 'te-fila--alerta' : String(m.estado).toUpperCase() === 'ANULADA' ? 'te-fila--atenuada' : '';

  private consulta: Subscription | null = null;
  private turno = 0;
  private temporizadorTexto: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.leerEnlace();
    this.cargar();
    inject(DestroyRef).onDestroy(() => {
      this.consulta?.unsubscribe();
      if (this.temporizadorTexto) clearTimeout(this.temporizadorTexto);
    });
  }

  // ── Filtros ───────────────────────────────────────────────────────────────────────────────────

  /** Mientras se teclea se espera un momento; Enter o el botón buscan ya. */
  alEscribirTexto(valor: string): void {
    this.texto.set(valor);
    if (this.temporizadorTexto) clearTimeout(this.temporizadorTexto);
    this.temporizadorTexto = setTimeout(() => this.aplicar(), ESPERA_TEXTO_MS);
  }

  buscarYa(evento?: Event): void {
    evento?.preventDefault();
    this.aplicar();
  }

  ponerDesde(valor: string): void { this.desde.set(valor); this.aplicar(); }
  ponerHasta(valor: string): void { this.hasta.set(valor); this.aplicar(); }

  /**
   * La lista «Estado». «Pendiente» es la base de autorizados sin ejecutar (lo que sigue restando
   * cupo): «Descargar Excel» baja exactamente eso, con las fechas y la persona que haya.
   */
  ponerEstado(valor: string): void {
    const e = String(valor ?? '').trim().toUpperCase();
    this.estado.set(ESTADOS_TRANSACCION.includes(e) ? e : '');
    this.aplicar();
  }

  limpiarFiltros(): void {
    this.vaciarFormulario();
    this.aplicar();
  }

  /** Quita los cortes que trajo el enlace y deja cédula, fechas y estado como están. */
  quitarFiltrosDelEnlace(): void {
    this.tipos.set([]);
    this.temporal.set('');
    this.sede.set('');
    this.autorizador.set('');
    this.aplicar();
  }

  /** Los filtros cambiaron: se vuelve a la primera página y se consulta. */
  aplicar(): void {
    if (this.temporizadorTexto) { clearTimeout(this.temporizadorTexto); this.temporizadorTexto = null; }
    this.pagina.set(0);
    this.cargar();
  }

  // ── Consulta ──────────────────────────────────────────────────────────────────────────────────

  cargar(): void {
    // Con el rango al revés no se pregunta: el aviso está junto a las fechas.
    if (this.errorRango()) return;
    const turno = ++this.turno;
    this.consulta?.unsubscribe();
    const filtros = this.filtrosDelFormulario();
    const orden = this.orden();
    this.cargando.set(true);
    this.error.set(null);
    this.consulta = this.api.historial(filtros, this.pagina(), this.porPagina(), orden).subscribe({
      next: r => {
        if (turno !== this.turno) return;
        this.vigentes.set(filtros);
        this.ordenVigente = orden;
        this.filas.set(r?.items ?? []);
        this.total.set(Number(r?.total) || 0);
        this.cargando.set(false);
        this.consultado.set(true);
        // Otra consulta cambia lo que hay en pantalla: el «descargado» de antes ya no aplica.
        this.descargaHecha.set(null);
      },
      error: (e: unknown) => {
        if (turno !== this.turno) return;
        const error = leerErrorApi(e, 'No se pudo cargar el historial. Inténtalo de nuevo.');
        // El servidor no ordena por esa columna: se quita el orden y se pide de nuevo, una vez.
        if (error.codigo === 'ORDEN_INVALIDO' && orden) {
          this.orden.set(null);
          this.aviso.set('No se puede ordenar por esa columna: se muestra lo más reciente primero.');
          this.cargar();
          return;
        }
        this.filas.set([]);
        this.total.set(0);
        this.cargando.set(false);
        this.error.set(error);
      },
    });
  }

  paginar(cambio: { pagina: number; porPagina: number }): void {
    this.pagina.set(cambio.pagina);
    this.porPagina.set(cambio.porPagina);
    this.cargar();
  }

  /** La tabla avisa del orden elegido; ordena el servidor, sobre todo el filtro. */
  ordenar(orden: OrdenTabla | null): void {
    this.aviso.set(null);
    this.orden.set(orden ? { campo: orden.columna, direccion: orden.direccion } : null);
    this.pagina.set(0);
    this.cargar();
  }

  // ── Excel de todo lo filtrado ─────────────────────────────────────────────────────────────────

  async descargarExcel(): Promise<void> {
    if (!this.puedeDescargar()) return;
    this.descargando.set(true);
    this.errorDescarga.set(null);
    this.descargaHecha.set(null);
    const cuantos = this.total();
    try {
      const libro = await firstValueFrom(this.api.excel(this.vigentes(), this.ordenVigente));
      if (!libro || libro.size === 0) throw new Error('El archivo llegó vacío.');
      // Títulos con tilde y color, filtro y estados pintados; si no se puede, va el original.
      this.guardarArchivo(await embellecerExcel(libro), `historial_tesoreria_${marcaDeArchivo()}.xlsx`);
      this.descargaHecha.set(`Se descargó el Excel con los ${conMiles(cuantos)} registros del filtro.`);
    } catch (e) {
      this.errorDescarga.set(await leerErrorApiDeDescarga(e, 'No se pudo descargar el Excel. Inténtalo de nuevo.'));
    } finally {
      this.descargando.set(false);
    }
  }

  /** Envoltura de la descarga del navegador (se espía en las pruebas). */
  guardarArchivo(libro: Blob, nombre: string): void {
    descargarBlob(libro, nombre);
  }

  // ── Detalle y libranza ────────────────────────────────────────────────────────────────────────

  verDetalle(m: MovimientoHistorial): void {
    const ref = this.dialogo.open<DetalleMovimiento, DatosDetalleMovimiento, AccionDetalleMovimiento>(DetalleMovimiento, {
      data: { movimiento: m, puedeReimprimir: this.puedeReimprimir(m) },
      width: '680px',
      maxWidth: '96vw',
      autoFocus: 'dialog',
    });
    ref.afterClosed().subscribe(accion => {
      if (accion === 'libranza') void this.reimprimirLibranza(m);
      else if (accion === 'vista') void this.reimprimirLibranza(m, true);
      else if (accion === 'persona') this.verPersona(m.numero_documento);
    });
  }

  /** Una libranza anulada no se vuelve a imprimir: ese papel autoriza un descuento que ya no existe. */
  puedeReimprimir(m: MovimientoHistorial): boolean {
    return String(m.estado ?? '').toUpperCase() !== 'ANULADA';
  }

  /** `vista` (T-A2, reunión 24-nov): la libranza en vista previa, con «Imprimir» y «Descargar» adentro. */
  async reimprimirLibranza(m: MovimientoHistorial, vista = false): Promise<void> {
    if (this.imprimiendo() !== null || !this.puedeReimprimir(m)) return;
    this.imprimiendo.set(m.id);
    this.errorLibranza.set(null);
    try {
      const datos = await firstValueFrom(this.api.libranza(m.id));
      if (vista) await this.imprimirLibranza(datos, true);
      else await this.imprimirLibranza(datos);
    } catch (e) {
      const error = leerErrorApi(e, 'No se pudo generar la libranza. Inténtalo de nuevo.');
      this.errorLibranza.set(`Libranza de ${m.nombre || m.numero_documento}: ${textoDeError(error)}`);
    } finally {
      this.imprimiendo.set(null);
    }
  }

  /**
   * Genera el PDF con el generador de Autorizaciones (media carta, original y copia). Se carga
   * solo cuando hace falta: jsPDF no entra en la pantalla del historial hasta que alguien imprime.
   */
  async imprimirLibranza(datos: DatosLibranza, vista = false): Promise<void> {
    // El servicio de impresión trae la firma en pantalla más reciente (T10), la foto del producto especial (T-A3) y
    // la vista previa (T-A2). Se carga aquí, al imprimir: jsPDF no entra antes en la pantalla del historial.
    const { ImpresionLibranza } = await import('../autorizaciones/servicios/impresion-libranza');
    await this.inyector.get(ImpresionLibranza).desdeDatos(datos, { salida: 'imprimir' }, vista);
  }

  /** Deja solo el filtro de esa persona, sobre toda la historia. */
  verPersona(documento: string): void {
    this.vaciarFormulario();
    this.texto.set(documento);
    this.aplicar();
  }

  // ── Columnas opcionales ───────────────────────────────────────────────────────────────────────

  alternarColumna(id: ColumnaOpcional): void {
    this.extras.update(lista => alternar(lista, id));
    guardarColumnas(this.extras());
    // Si se ordenaba por una columna que acaba de ocultarse, se vuelve al orden por defecto.
    const orden = this.orden();
    if (orden && !this.columnas().some(c => c.id === orden.campo)) this.ordenar(null);
  }

  // ── Textos ────────────────────────────────────────────────────────────────────────────────────

  textoOrigen(m: MovimientoHistorial): string {
    return m.origen ? etiquetaSede(m.origen) : 'Escritorio';
  }

  /** El concepto guardado, cuando dice algo más que el tipo («Dinero Autorizacion», «Ancheta»…). */
  conceptoOriginal(m: MovimientoHistorial): string {
    const concepto = (m.concepto ?? '').trim();
    return concepto && concepto.toLowerCase() !== etiquetaTipo(m.tipo_operacion, m.concepto).toLowerCase() ? concepto : '';
  }

  // ── Internos ──────────────────────────────────────────────────────────────────────────────────

  private filtrosDelFormulario(): FiltrosHistorial {
    return {
      q: this.texto().trim() || null,
      desde: esDia(this.desde()) ? this.desde() : null,
      hasta: esDia(this.hasta()) ? this.hasta() : null,
      tipo_operacion: this.tipos().length ? [...this.tipos()] : null,
      estado: this.estado() || null,
      temporal: this.temporal() || null,
      sede: this.sede() || null,
      autorizado_por: this.autorizador() || null,
    };
  }

  private vaciarFormulario(): void {
    this.texto.set('');
    this.desde.set('');
    this.hasta.set('');
    this.estado.set('');
    this.tipos.set([]);
    this.temporal.set('');
    this.sede.set('');
    this.autorizador.set('');
  }

  /**
   * Filtros que llegan en el enlace (`?documento=…`, `?q=…`, `?tipo_operacion=…`, `?estado=…`,
   * `?desde=…&hasta=…`, `?sede=…`, `?temporal=…`, `?autorizado_por=…`): así otra pantalla (Inicio,
   * Informes) puede abrir el historial con el mismo corte.
   */
  private leerEnlace(): void {
    const p = this.ruta.snapshot.queryParamMap;
    const texto = (p.get('documento') ?? p.get('q') ?? '').trim();
    if (texto) this.texto.set(texto);
    const lista = (clave: string) => (p.get(clave) ?? '').split(',').map(v => v.trim().toUpperCase()).filter(Boolean);
    if (lista('tipo_operacion').length) this.tipos.set(lista('tipo_operacion'));
    // La lista «Estado» es de uno solo (nadie enlaza con varios): se toma si es uno de los tres.
    const estados = lista('estado').filter(e => ESTADOS_TRANSACCION.includes(e));
    if (estados.length === 1) this.estado.set(estados[0]);
    const desde = p.get('desde');
    const hasta = p.get('hasta');
    if (esDia(desde)) this.desde.set(desde);
    if (esDia(hasta)) this.hasta.set(hasta);
    // Desde Inicio: el mismo corte que se estaba viendo (sede, temporal, usuario que autoriza).
    const texto2 = (clave: string) => (p.get(clave) ?? '').trim();
    if (texto2('sede')) this.sede.set(texto2('sede'));
    if (texto2('temporal')) this.temporal.set(texto2('temporal'));
    if (texto2('autorizado_por')) this.autorizador.set(texto2('autorizado_por'));
  }
}

/** Quita el valor si está en la lista; si no, lo añade. */
function alternar<T>(lista: T[], valor: T): T[] {
  return lista.includes(valor) ? lista.filter(v => v !== valor) : [...lista, valor];
}

/** El número tal cual, para que Excel lo lea como número (sin `$` ni puntos). */
function numeroLimpio(valor: number | null | undefined): string {
  return valor === null || valor === undefined ? '' : String(valor);
}

function leerColumnasGuardadas(): ColumnaOpcional[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const guardadas = JSON.parse(localStorage.getItem(CLAVE_COLUMNAS) ?? '[]');
    const validas = COLUMNAS_OPCIONALES.map(c => c.id);
    return Array.isArray(guardadas) ? guardadas.filter((c): c is ColumnaOpcional => validas.includes(c)) : [];
  } catch {
    return [];
  }
}

function guardarColumnas(columnas: ColumnaOpcional[]): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(CLAVE_COLUMNAS, JSON.stringify(columnas));
  } catch {
    // Es una comodidad: si el navegador no deja guardar, la pantalla sigue igual.
  }
}
