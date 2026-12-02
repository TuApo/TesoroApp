import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, inject, signal, viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { Subscription, exhaustMap, takeWhile, timer } from 'rxjs';

import { ColumnaTabla, OrdenTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { ErrorApi, leerErrorApi } from '../../autorizaciones/utiles/errores';
import { conMiles, descargarBlob, fechaCorta, fechaHora, pesos } from '../../autorizaciones/utiles/formato';
import { CampoFecha } from '../../compartido/campo-fecha/campo-fecha';
import { SoloAdministra } from '../../compartido/solo-administra/solo-administra';
import { bajarArchivo } from '../../compartido/utiles/descargas';
import { textoDeError } from '../../compartido/utiles/errores-de-consulta';
import { marcaDeArchivo, rangoInvertido, relojDeBogota } from '../../compartido/utiles/rangos';
import { LetreroModoPrueba } from '../../modo-prueba/letrero-modo-prueba';
import {
  CoberturaLiquidaciones, DetalleRetirado, EstadoDeLectura, FiltroEstado, FiltrosLiquidaciones, LecturaLiquidaciones,
  MercadoDespuesRetiro, ResumenRetirados, RetiradoLiquidacion, RetiradosApi,
} from './retirados-api';

const ESPERA_TEXTO_MS = 400;

/** Cada cuánto se consulta el avance de la lectura de los PDF mientras va. */
export const SONDEO_LECTURA_MS = 5000;

export const TEXTO_MODO_PRUEBA_RETIRADOS =
  'Solo liquidaciones de retiro con total a pagar negativo, leídas del PDF de nómina. Cifras para revisar con tesorería.';

export const PESTANAS_ESTADO: ReadonlyArray<{ id: FiltroEstado; etiqueta: string; ayuda: string }> = [
  { id: 'RETIRADO', etiqueta: 'Retirados', ayuda: 'Siguen retirados: lo entregado después del retiro se cobra al proveedor.' },
  { id: 'REINGRESO', etiqueta: 'Reingresaron', ayuda: 'Volvieron a trabajar: el saldo se descuenta en el nuevo contrato.' },
  { id: 'TODOS', etiqueta: 'Todos', ayuda: 'Retirados y reingresados.' },
];

/**
 * Retirados con saldo v2 (R4-T9…T11, reunión 27-nov con tesorería; modo prueba).
 *
 * Solo salen las personas retiradas según la nómina cuya LIQUIDACIÓN DE RETIRO quedó con total a pagar NEGATIVO
 * (leído del PDF del desprendible). Sirve para dos cosas: la cuenta de cobro a los supermercados que entregaron
 * mercados después del retiro y, si la persona reingresa, descontar el saldo en el contrato nuevo.
 *
 * Filtra, ordena, pagina y suma el servidor (`/gestion_tesoreria/v2/retirados/liquidaciones`). «Actualizar» solo
 * lanza la lectura de los PDF en segundo plano y consulta su avance cada 5 s hasta que termina.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-retirados-con-saldo',
  standalone: true,
  imports: [RouterLink, MatIconModule, SoloAdministra, LetreroModoPrueba, CampoFecha, ...TABLA_ESTANDAR],
  templateUrl: './retirados-con-saldo.html',
  styleUrls: [
    '../../../treasury/styles/tesoreria-comun.css',
    '../../compartido/estilos/estructura.css',
    './retirados-con-saldo.css',
  ],
})
export class RetiradosConSaldo {

  private readonly api = inject(RetiradosApi);
  private readonly injector = inject(Injector);

  readonly pesos = pesos;
  readonly conMiles = conMiles;
  readonly fechaCorta = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly textoDeError = textoDeError;
  readonly totalConSigno = totalConSigno;
  readonly textoDelEstado = textoDelEstado;
  readonly textoDelAvance = textoDelAvance;
  readonly textoDeCobertura = textoDeCobertura;
  readonly textoModoPrueba = TEXTO_MODO_PRUEBA_RETIRADOS;
  readonly pestanas = PESTANAS_ESTADO;

  // ── Filtros ────────────────────────────────────────────────────────────────────────────────────
  readonly estado = signal<FiltroEstado>('RETIRADO');
  readonly texto = signal('');
  readonly empresa = signal('');
  readonly desde = signal('');
  readonly hasta = signal('');
  readonly errorRango = computed(() =>
    rangoInvertido(this.desde(), this.hasta()) ? 'La fecha «desde» queda después de «hasta».' : null);
  readonly hayFiltros = computed(() => !!(this.texto().trim() || this.empresa() || this.desde() || this.hasta()));

  // ── Lista ──────────────────────────────────────────────────────────────────────────────────────
  readonly filas = signal<RetiradoLiquidacion[]>([]);
  readonly total = signal(0);
  readonly resumen = signal<ResumenRetirados | null>(null);
  readonly empresas = signal<string[]>([]);
  readonly pagina = signal(0);
  readonly porPagina = signal(50);
  readonly orden = signal<string | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<ErrorApi | null>(null);
  readonly sinPermiso = signal(false);
  /**
   * El servidor todavía no tiene el endpoint nuevo (404/405/501): el front puede salir antes que el back. Se muestra
   * una nota tranquila con «Reintentar», sin sondeo, y «Actualizar» y «Descargar Excel» quedan deshabilitados.
   */
  readonly noPublicado = signal(false);
  /** Filtros de lo que está en pantalla: los que usa el Excel. */
  readonly vigentes = signal<FiltrosLiquidaciones>({ estado: 'RETIRADO' });

  /** Conteos de las pestañas (con los demás filtros). */
  readonly conteos = computed<Record<FiltroEstado, number> | null>(() => {
    const r = this.resumen();
    if (!r) return null;
    const retirados = Number(r.retirados) || 0;
    const reingresados = Number(r.reingresados) || 0;
    return { RETIRADO: retirados, REINGRESO: reingresados, TODOS: retirados + reingresados };
  });

  // ── Lectura de los PDF ─────────────────────────────────────────────────────────────────────────
  readonly lectura = signal<LecturaLiquidaciones | null>(null);
  readonly cobertura = signal<CoberturaLiquidaciones | null>(null);
  /** El POST de «Actualizar» va en camino. */
  readonly lanzando = signal(false);
  /** Se está consultando el avance cada 5 s. */
  readonly sondeando = signal(false);
  readonly errorLectura = signal<ErrorApi | null>(null);
  readonly leyendo = computed(() => this.lectura()?.estado === 'EN_CURSO');

  // ── Excel ──────────────────────────────────────────────────────────────────────────────────────
  readonly descargando = signal(false);
  readonly errorDescarga = signal<ErrorApi | null>(null);
  readonly puedeDescargar = computed(() =>
    !this.descargando() && !this.cargando() && !this.noPublicado() && this.total() > 0);

  // ── Detalle de una persona ─────────────────────────────────────────────────────────────────────
  /** Cédula del detalle abierto (o que se está pidiendo). */
  readonly cedulaDetalle = signal<string | null>(null);
  readonly detalle = signal<DetalleRetirado | null>(null);
  readonly cargandoDetalle = signal(false);
  readonly errorDetalle = signal<ErrorApi | null>(null);
  private readonly panelDetalle = viewChild<ElementRef<HTMLElement>>('panelDetalle');

  /** El `id` de las columnas ordenables es la clave `orden` del servidor. */
  readonly columnas: ColumnaTabla<RetiradoLiquidacion>[] = [
    { id: 'numero_documento', header: 'Cédula', tarjeta: 'subtitulo', valor: r => r.numero_documento },
    { id: 'nombre', header: 'Nombre', tarjeta: 'titulo', minAncho: '200px', valor: r => r.nombre ?? '', formato: r => r.nombre || 'Sin nombre' },
    // R4-T11: el TOTAL A PAGAR del desprendible, en rojo (plantilla de celda), junto al nombre para que se vea sin
    // desplazar la tabla a 1366 px. Ancho mínimo para que no se parta.
    { id: 'total_a_pagar', header: 'Total a pagar', align: 'right', tarjeta: 'badge', minAncho: '130px',
      valor: r => r.total_a_pagar, formato: r => totalConSigno(r.total_a_pagar), copiaTexto: r => numeroPlano(r.total_a_pagar) },
    { id: 'fecha_retiro', header: 'Fecha de retiro', prioridad: 2, tarjeta: 'meta', minAncho: '120px',
      valor: r => r.fecha_retiro ?? '', formato: r => fechaCorta(r.fecha_retiro) || '—', copiaTexto: r => fechaCorta(r.fecha_retiro) },
    { id: 'empresa', header: 'Empresa', prioridad: 2, tarjeta: 'meta', minAncho: '150px',
      valor: r => r.empresa ?? '', formato: r => r.empresa || '—' },
    { id: 'centro_costo', header: 'Centro de costo', ordenable: false, prioridad: 3, tarjeta: 'meta', minAncho: '160px',
      valor: r => r.centro_costo ?? '', formato: r => r.centro_costo || '—' },
    { id: 'concepto', header: 'Liquidación', prioridad: 3, tarjeta: 'meta', minAncho: '200px',
      valor: r => r.concepto ?? '', formato: r => r.concepto?.trim() || '—' },
    { id: 'descuentos_texto', header: 'Detalle de descuentos', ordenable: false, tarjeta: 'cuerpo', minAncho: '240px',
      valor: r => textoDeLosDescuentos(r) },
    { id: 'valor_despues_retiro', header: 'Después del retiro', align: 'right', prioridad: 2, tarjeta: 'meta', minAncho: '170px',
      valor: r => Number(r.valor_despues_retiro) || 0, formato: r => textoDespuesDelRetiro(r), copiaTexto: r => numeroPlano(r.valor_despues_retiro) },
    { id: 'a_cobrar', header: 'A cobrar', align: 'right', prioridad: 2, tarjeta: 'meta', minAncho: '120px',
      valor: r => Number(r.a_cobrar) || 0, formato: r => pesos(r.a_cobrar ?? 0), copiaTexto: r => numeroPlano(r.a_cobrar) },
    { id: 'estado_nomina', header: 'Estado', align: 'center', tarjeta: 'badge', minAncho: '150px',
      valor: r => textoDelEstado(r),
      badge: r => ({ texto: textoDelEstado(r), tono: r.estado_nomina === 'REINGRESO' ? 'info' : 'neutro', ayuda: r.aviso || undefined }) },
    { id: 'enlace_pdf', header: 'PDF', ordenable: false, filtrable: false, interactiva: true, tarjeta: 'meta', minAncho: '90px',
      valor: r => r.enlace_pdf ?? '' },
  ];

  readonly columnasMercados: ColumnaTabla<MercadoDespuesRetiro>[] = [
    { id: 'fecha', header: 'Fecha', tarjeta: 'titulo', minAncho: '150px',
      valor: m => relojDeBogota(m.fecha), formato: m => fechaHora(m.fecha) || '—', copiaTexto: m => fechaHora(m.fecha) },
    { id: 'proveedor', header: 'Proveedor', tarjeta: 'subtitulo', minAncho: '150px', valor: m => m.proveedor ?? '', formato: m => m.proveedor || '—' },
    { id: 'codigo_autorizacion', header: 'Código de autorización', prioridad: 2, tarjeta: 'meta', minAncho: '150px',
      valor: m => m.codigo_autorizacion ?? '', formato: m => m.codigo_autorizacion || '—' },
    { id: 'codigo_ejecucion', header: 'Código de ejecución', prioridad: 3, tarjeta: 'meta', minAncho: '150px',
      valor: m => m.codigo_ejecucion ?? '', formato: m => m.codigo_ejecucion || '—' },
    { id: 'tipo', header: 'Tipo', prioridad: 2, tarjeta: 'meta', valor: m => m.tipo ?? '', formato: m => m.tipo || '—' },
    { id: 'valor', header: 'Valor', align: 'right', tarjeta: 'badge', minAncho: '110px',
      valor: m => Number(m.valor) || 0, formato: m => pesos(m.valor), copiaTexto: m => numeroPlano(m.valor) },
    { id: 'a_cobrar', header: 'A cobrar', align: 'right', tarjeta: 'meta', minAncho: '110px',
      valor: m => Number(m.a_cobrar) || 0, formato: m => pesos(m.a_cobrar ?? 0), copiaTexto: m => numeroPlano(m.a_cobrar) },
    { id: 'en_liquidacion', header: 'Entró en la liquidación', align: 'center', tarjeta: 'meta', minAncho: '120px',
      valor: m => (m.en_liquidacion ? 'Sí' : 'No'),
      badge: m => ({ texto: m.en_liquidacion ? 'Sí' : 'No', tono: m.en_liquidacion ? 'ok' : 'warn',
        ayuda: m.en_liquidacion ? 'Ya estaba descontado en la liquidación' : 'Se hizo después de subir la liquidación' }) },
  ];

  readonly idFila = (r: RetiradoLiquidacion) => r.clave || r.numero_documento;
  readonly idMercado = (m: MercadoDespuesRetiro) => String(m.id);

  private consulta: Subscription | null = null;
  private sondeo: Subscription | null = null;
  private pedidoDetalle: Subscription | null = null;
  private turno = 0;
  private temporizador: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.cargar();
    inject(DestroyRef).onDestroy(() => {
      this.consulta?.unsubscribe();
      this.sondeo?.unsubscribe();
      this.pedidoDetalle?.unsubscribe();
      if (this.temporizador) clearTimeout(this.temporizador);
    });
  }

  // ── Filtros ────────────────────────────────────────────────────────────────────────────────────

  cambiarEstado(estado: FiltroEstado): void {
    if (estado === this.estado()) return;
    this.estado.set(estado);
    this.aplicar();
  }

  /** Flechas izquierda/derecha entre pestañas (patrón de `tablist`). */
  alTeclearPestanas(evento: KeyboardEvent): void {
    const paso = evento.key === 'ArrowRight' ? 1 : evento.key === 'ArrowLeft' ? -1 : 0;
    if (!paso) return;
    evento.preventDefault();
    const i = this.pestanas.findIndex(p => p.id === this.estado());
    const siguiente = this.pestanas[(i + paso + this.pestanas.length) % this.pestanas.length];
    this.cambiarEstado(siguiente.id);
    (evento.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>(`#rs-pestana-${siguiente.id}`)?.focus();
  }

  alEscribirTexto(valor: string): void {
    this.texto.set(valor);
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = setTimeout(() => this.aplicar(), ESPERA_TEXTO_MS);
  }

  buscarYa(evento?: Event): void {
    evento?.preventDefault();
    this.aplicar();
  }

  ponerEmpresa(valor: string): void {
    this.empresa.set(valor);
    this.aplicar();
  }

  ponerDesde(valor: string): void {
    this.desde.set(valor || '');
    this.aplicar();
  }

  ponerHasta(valor: string): void {
    this.hasta.set(valor || '');
    this.aplicar();
  }

  limpiar(): void {
    this.texto.set('');
    this.empresa.set('');
    this.desde.set('');
    this.hasta.set('');
    this.aplicar();
  }

  aplicar(): void {
    if (this.temporizador) { clearTimeout(this.temporizador); this.temporizador = null; }
    // Con las fechas al revés no se consulta: el aviso bajo los campos dice qué corregir.
    if (this.errorRango()) return;
    this.pagina.set(0);
    this.cargar();
  }

  // ── Lista ──────────────────────────────────────────────────────────────────────────────────────

  cargar(): void {
    const turno = ++this.turno;
    this.consulta?.unsubscribe();
    const filtros: FiltrosLiquidaciones = {
      q: this.texto().trim() || null,
      empresa: this.empresa() || null,
      estado: this.estado(),
      desde: this.desde() || null,
      hasta: this.hasta() || null,
    };
    const orden = this.orden();
    this.cargando.set(true);
    this.error.set(null);
    this.consulta = this.api.lista(filtros, this.pagina(), this.porPagina(), orden).subscribe({
      next: r => {
        if (turno !== this.turno) return;
        this.noPublicado.set(false);
        this.vigentes.set(filtros);
        this.filas.set(r?.items ?? []);
        this.total.set(Number(r?.total) || 0);
        this.resumen.set(r?.resumen ?? null);
        if (Array.isArray(r?.empresas)) this.empresas.set(r.empresas);
        if (r?.lectura) this.lectura.set(r.lectura);
        if (r?.cobertura) this.cobertura.set(r.cobertura);
        this.cargando.set(false);
        // Abrieron la pantalla con una lectura en marcha (la de la noche u otra persona): se sigue su avance.
        if (r?.lectura?.estado === 'EN_CURSO') this.vigilarLectura();
      },
      error: (e: unknown) => {
        if (turno !== this.turno) return;
        const error = leerErrorApi(e, 'No se pudo cargar la lista de retirados con saldo. Inténtalo de nuevo.');
        // El servidor no ordena por esa columna: se vuelve al orden por defecto, una vez.
        if (error.codigo === 'ORDEN_INVALIDO' && orden) {
          this.orden.set(null);
          this.cargar();
          return;
        }
        this.filas.set([]);
        this.total.set(0);
        this.resumen.set(null);
        this.cargando.set(false);
        if (sinEndpoint(error)) {
          this.noPublicado.set(true);
          this.dejarDeVigilar();
          this.lectura.set(null);
          this.cobertura.set(null);
          return;
        }
        this.noPublicado.set(false);
        if (error.sinPermiso) this.sinPermiso.set(true);
        else this.error.set(error);
      },
    });
  }

  paginar(cambio: { pagina: number; porPagina: number }): void {
    this.pagina.set(cambio.pagina);
    this.porPagina.set(cambio.porPagina);
    this.cargar();
  }

  ordenar(orden: OrdenTabla | null): void {
    this.orden.set(orden ? `${orden.columna},${orden.direccion}` : null);
    this.pagina.set(0);
    this.cargar();
  }

  // ── Actualizar (lectura de los PDF en segundo plano) ───────────────────────────────────────────

  actualizar(): void {
    if (this.lanzando() || this.sondeando() || this.noPublicado()) return;
    this.lanzando.set(true);
    this.errorLectura.set(null);
    this.api.actualizar().subscribe({
      next: l => {
        this.lanzando.set(false);
        if (l) this.lectura.set(l);
        if (l?.estado === 'EN_CURSO') this.vigilarLectura();
        else this.cargar();
      },
      error: (e: unknown) => {
        this.lanzando.set(false);
        const error = leerErrorApi(e, 'No se pudo iniciar la lectura de las liquidaciones. Inténtalo de nuevo.');
        if (error.sinPermiso) this.sinPermiso.set(true);
        else this.errorLectura.set(error);
      },
    });
  }

  /** Consulta el avance cada 5 s mientras la lectura va; al terminar, recarga la lista. */
  private vigilarLectura(): void {
    if (this.sondeando()) return;
    this.sondeo?.unsubscribe();
    this.sondeando.set(true);
    this.sondeo = timer(SONDEO_LECTURA_MS, SONDEO_LECTURA_MS).pipe(
      // Si una consulta tarda más de 5 s, no se apila otra encima.
      exhaustMap(() => this.api.lectura()),
      takeWhile(l => l?.estado === 'EN_CURSO', true),
    ).subscribe({
      next: (l: EstadoDeLectura) => {
        const { cobertura, ...lectura } = l ?? ({ estado: 'FALLIDA' } as EstadoDeLectura);
        this.lectura.set(lectura);
        if (cobertura) this.cobertura.set(cobertura);
        if (lectura.estado !== 'EN_CURSO') {
          this.sondeando.set(false);
          this.cargar();
        }
      },
      error: (e: unknown) => {
        this.sondeando.set(false);
        const error = leerErrorApi(e, 'No se pudo consultar el avance de la lectura. Inténtalo de nuevo.');
        // Servidor sin el endpoint de la lectura: se deja de consultar en silencio (sin alerta ni avance a la vista).
        if (sinEndpoint(error)) { this.lectura.set(null); return; }
        if (error.sinPermiso) { this.sinPermiso.set(true); return; }
        this.errorLectura.set({
          ...error,
          mensaje: `${error.mensaje} La lectura sigue en el servidor: pulsa «Actualizar» para volver a ver su avance.`,
        });
      },
      complete: () => this.sondeando.set(false),
    });
  }

  private dejarDeVigilar(): void {
    this.sondeo?.unsubscribe();
    this.sondeo = null;
    this.sondeando.set(false);
  }

  // ── Excel ──────────────────────────────────────────────────────────────────────────────────────

  async descargarExcel(): Promise<void> {
    if (!this.puedeDescargar()) return;
    this.descargando.set(true);
    this.errorDescarga.set(null);
    const error = await bajarArchivo(
      this.api.excel(this.vigentes()), `retirados_con_saldo_${marcaDeArchivo()}.xlsx`,
      (a, n) => this.guardarArchivo(a, n), 'No se pudo descargar el Excel. Inténtalo de nuevo.');
    this.descargando.set(false);
    this.errorDescarga.set(error);
  }

  /** Envoltura de la descarga del navegador (se espía en las pruebas). */
  guardarArchivo(archivo: Blob, nombre: string): void {
    descargarBlob(archivo, nombre);
  }

  // ── Detalle ────────────────────────────────────────────────────────────────────────────────────

  verDetalle(fila: RetiradoLiquidacion): void {
    const cedula = (fila?.numero_documento ?? '').trim();
    if (!cedula) return;
    this.pedidoDetalle?.unsubscribe();
    this.cedulaDetalle.set(cedula);
    this.detalle.set(null);
    this.errorDetalle.set(null);
    this.cargandoDetalle.set(true);
    this.pedidoDetalle = this.api.detalle(cedula).subscribe({
      next: d => {
        this.detalle.set(d ?? null);
        this.cargandoDetalle.set(false);
      },
      error: (e: unknown) => {
        this.cargandoDetalle.set(false);
        const error = leerErrorApi(e, 'No se pudo cargar el detalle de esta persona. Inténtalo de nuevo.');
        if (error.sinPermiso) this.sinPermiso.set(true);
        else this.errorDetalle.set(error);
      },
    });
    // El panel va debajo de la tabla: se lleva a la vista para que se note que abrió.
    afterNextRender(() => {
      const panel = this.panelDetalle()?.nativeElement;
      panel?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      panel?.focus?.({ preventScroll: true });
    }, { injector: this.injector });
  }

  reintentarDetalle(): void {
    const cedula = this.cedulaDetalle();
    if (cedula) this.verDetalle({ numero_documento: cedula } as RetiradoLiquidacion);
  }

  cerrarDetalle(): void {
    this.pedidoDetalle?.unsubscribe();
    this.cedulaDetalle.set(null);
    this.detalle.set(null);
    this.errorDetalle.set(null);
    this.cargandoDetalle.set(false);
  }
}

// ── Funciones puras (se prueban solas) ─────────────────────────────────────────────────────────────

/** `-658874` → `− $ 658.874`; `0` → `$ 0`; `null` → `—`. El signo menos va delante, como en el resto de tesorería. */
export function totalConSigno(valor: number | string | null | undefined): string {
  if (valor === null || valor === undefined || valor === '') return '—';
  const n = Math.round(Number(valor));
  if (!Number.isFinite(n)) return '—';
  return n < 0 ? `− ${pesos(-n)}` : pesos(n);
}

/** `Retirado`, o `Reingresó el 10/11/2026` (sin fecha: `Reingresó`). */
export function textoDelEstado(fila: Pick<RetiradoLiquidacion, 'estado_nomina' | 'fecha_reingreso'>): string {
  if (fila?.estado_nomina !== 'REINGRESO') return 'Retirado';
  const fecha = fechaCorta(fila.fecha_reingreso);
  return fecha ? `Reingresó el ${fecha}` : 'Reingresó';
}

/** `3 mercados · $ 450.000`, `1 mercado · $ 80.000` o `Nada` si no se le entregó nada después del retiro. */
export function textoDespuesDelRetiro(fila: Pick<RetiradoLiquidacion, 'mercados_despues_retiro' | 'valor_despues_retiro'>): string {
  const n = Math.max(0, Math.floor(Number(fila?.mercados_despues_retiro) || 0));
  const valor = Number(fila?.valor_despues_retiro) || 0;
  if (n === 0 && valor === 0) return 'Nada';
  const cuantos = n === 1 ? '1 mercado' : `${conMiles(n) || '0'} mercados`;
  return `${cuantos} · ${pesos(valor)}`;
}

/** El texto del servidor; si no viene, la lista de descuentos; si no hay, `—`. */
export function textoDeLosDescuentos(fila: Pick<RetiradoLiquidacion, 'descuentos_texto' | 'descuentos'>): string {
  const texto = fila?.descuentos_texto?.trim();
  if (texto) return texto;
  const partes = (fila?.descuentos ?? [])
    .filter(d => d && d.concepto)
    .map(d => `${d.concepto} ${pesos(d.valor)}`);
  return partes.length ? partes.join(' · ') : '—';
}

/** `Leyendo liquidaciones: 40/120` (sin total: `Leyendo liquidaciones: 40`). */
export function textoDelAvance(lectura: LecturaLiquidaciones | null | undefined): string {
  const hechas = conMiles(Number(lectura?.hechas) || 0) || '0';
  const pendientes = lectura?.pendientes;
  const hayTotal = pendientes !== null && pendientes !== undefined && Number.isFinite(Number(pendientes));
  return `Leyendo liquidaciones: ${hechas}${hayTotal ? `/${conMiles(Number(pendientes)) || '0'}` : ''}`;
}

/** `Leídas 4.700 liquidaciones de los últimos 365 días; última lectura: 29/11/2026 9:10 p. m.` */
export function textoDeCobertura(
  cobertura: CoberturaLiquidaciones | null | undefined, lectura: LecturaLiquidaciones | null | undefined,
): string {
  if (!cobertura) return '';
  const n = Math.max(0, Math.floor(Number(cobertura.leidas) || 0));
  const dias = Math.floor(Number(cobertura.ventana_dias) || 0);
  const leidas = n === 1 ? 'Leída 1 liquidación' : `Leídas ${conMiles(n) || '0'} liquidaciones`;
  const ventana = dias > 0 ? ` de los últimos ${conMiles(dias)} días` : '';
  const ultima = fechaHora(lectura?.terminada_en ?? null);
  return `${leidas}${ventana}${ultima ? `; última lectura: ${ultima}` : ''}.`;
}

/** 404/405/501: el servidor aún no tiene el endpoint nuevo (el front puede salir a producción antes que el back). */
export function sinEndpoint(error: Pick<ErrorApi, 'estado'> | null | undefined): boolean {
  return !!error && [404, 405, 501].includes(error.estado);
}

function numeroPlano(valor: number | string | null | undefined): string {
  return valor === null || valor === undefined ? '' : String(valor);
}
