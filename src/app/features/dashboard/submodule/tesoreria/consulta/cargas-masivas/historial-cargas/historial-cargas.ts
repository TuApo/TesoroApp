import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, output, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { Subscription } from 'rxjs';

import { BadgeCelda, ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { ErrorApi, leerErrorApi } from '../../../autorizaciones/utiles/errores';
import { conMiles, descargarBlob, fechaCorta, fechaHora, pesos } from '../../../autorizaciones/utiles/formato';
import { bajarArchivo } from '../../../compartido/utiles/descargas';
import { textoDeError } from '../../../compartido/utiles/errores-de-consulta';
import { relojDeBogota } from '../../../compartido/utiles/rangos';
import { CargaSaldos, DetalleCarga, FilaCruce, SaldosApi, SaldosDeshechos } from '../../servicios/saldos-api';
import { conSigno, textoDeEstado } from '../actualizacion-saldos/actualizacion-saldos';
import { LetreroModoPrueba } from '../../../modo-prueba/letrero-modo-prueba';

const ESTADOS_DE_FILA: ReadonlyArray<{ id: string; etiqueta: string }> = [
  { id: '', etiqueta: 'Todas' },
  { id: 'OK', etiqueta: 'Cambian' },
  { id: 'SIN_CAMBIO', etiqueta: 'Sin cambio' },
  { id: 'NO_EXISTE', etiqueta: 'No encontradas' },
  { id: 'INVALIDA', etiqueta: 'Inválidas' },
  { id: 'DUPLICADA', etiqueta: 'Repetidas' },
];

/**
 * Historial de cargas de saldos: cada cruce que se previsualizó o se aplicó, con quién lo hizo,
 * cuándo y el antes y el después de cada persona. Solo lee (`GET /v2/saldos/cargas`).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-historial-cargas',
  standalone: true,
  imports: [MatIconModule, LetreroModoPrueba, ...TABLA_ESTANDAR],
  templateUrl: './historial-cargas.html',
  styleUrls: [
    '../../../../treasury/styles/tesoreria-comun.css',
    '../../../compartido/estilos/estructura.css',
  ],
})
export class HistorialCargas {

  private readonly api = inject(SaldosApi);

  readonly sinPermiso = output<void>();

  readonly pesos = pesos;
  readonly conMiles = conMiles;
  readonly fechaCorta = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly textoDeError = textoDeError;
  readonly estadosDeFila = ESTADOS_DE_FILA;

  // ── Lista de cargas ───────────────────────────────────────────────────────────────────────────
  readonly cargas = signal<CargaSaldos[]>([]);
  readonly total = signal(0);
  readonly pagina = signal(0);
  readonly porPagina = signal(25);
  readonly cargando = signal(false);
  readonly error = signal<ErrorApi | null>(null);

  readonly columnas: ColumnaTabla<CargaSaldos>[] = [
    { id: 'id', header: 'N.º', ordenable: false, align: 'right', ancho: '64px', tarjeta: 'subtitulo', valor: c => c.id },
    { id: 'estado', header: 'Estado', ordenable: false, align: 'center', tarjeta: 'badge',
      valor: c => estadoDeCarga(c).texto, badge: c => estadoDeCarga(c) },
    { id: 'creado_en', header: 'Hecha el', ordenable: false, tarjeta: 'titulo', minAncho: '150px',
      valor: c => relojDeBogota(c.creado_en), formato: c => fechaHora(c.creado_en) || '—', copiaTexto: c => fechaHora(c.creado_en) },
    { id: 'creado_por', header: 'Hecha por', ordenable: false, tarjeta: 'meta', valor: c => c.creado_por ?? '', formato: c => c.creado_por || '—' },
    { id: 'origen', header: 'Origen', ordenable: false, prioridad: 2, tarjeta: 'meta',
      valor: c => origenDeCarga(c) },
    { id: 'fecha_corte', header: 'Fecha de corte', ordenable: false, tarjeta: 'meta',
      valor: c => c.fecha_corte ?? '', formato: c => fechaCorta(c.fecha_corte) || '—' },
    { id: 'filas', header: 'Filas', ordenable: false, align: 'right', tarjeta: 'meta', valor: c => c.resumen?.filas ?? '' },
    { id: 'validas', header: 'Cruzan', ordenable: false, align: 'right', prioridad: 2, tarjeta: 'meta', valor: c => c.resumen?.validas ?? '' },
    { id: 'suben', header: 'Suben', ordenable: false, align: 'right', prioridad: 3, tarjeta: 'meta', valor: c => c.resumen?.suben ?? '' },
    { id: 'bajan', header: 'Bajan', ordenable: false, align: 'right', prioridad: 3, tarjeta: 'meta', valor: c => c.resumen?.bajan ?? '' },
    { id: 'total_nuevo', header: 'Saldo total nuevo', ordenable: false, align: 'right', prioridad: 2, tarjeta: 'meta',
      valor: c => c.resumen?.total_saldo_nuevo ?? null, formato: c => pesos(c.resumen?.total_saldo_nuevo),
      copiaTexto: c => String(c.resumen?.total_saldo_nuevo ?? '') },
    { id: 'actualizadas', header: 'Actualizadas', ordenable: false, align: 'right', prioridad: 3, tarjeta: 'meta',
      valor: c => c.actualizadas ?? '', formato: c => (c.actualizadas === null || c.actualizadas === undefined ? '—' : conMiles(c.actualizadas) || '0') },
    { id: 'observacion', header: 'Observación', ordenable: false, prioridad: 3, tarjeta: 'meta', minAncho: '180px',
      valor: c => c.observacion ?? '', formato: c => c.observacion || '—' },
  ];

  readonly idCarga = (c: CargaSaldos) => c.id;

  // ── Detalle de una carga ──────────────────────────────────────────────────────────────────────
  readonly detalle = signal<DetalleCarga | null>(null);
  readonly cargandoDetalle = signal(false);
  readonly errorDetalle = signal<ErrorApi | null>(null);
  readonly estadoFila = signal('');
  readonly paginaFilas = signal(0);
  readonly porPaginaFilas = signal(50);

  readonly columnasFilas: ColumnaTabla<FilaCruce>[] = [
    { id: 'fila', header: 'Fila', ordenable: false, align: 'right', ancho: '64px', tarjeta: 'meta', valor: f => f.fila },
    { id: 'cedula', header: 'Cédula', ordenable: false, tarjeta: 'subtitulo', valor: f => f.cedula ?? '' },
    { id: 'nombre', header: 'Nombre', ordenable: false, tarjeta: 'titulo', minAncho: '180px', valor: f => f.nombre ?? '', formato: f => f.nombre || '—' },
    { id: 'saldo_actual', header: 'Saldo antes', ordenable: false, align: 'right', tarjeta: 'meta',
      valor: f => f.saldo_actual, formato: f => pesos(f.saldo_actual), copiaTexto: f => String(f.saldo_actual ?? '') },
    { id: 'saldo_nuevo', header: 'Saldo después', ordenable: false, align: 'right', tarjeta: 'meta',
      valor: f => f.saldo_nuevo, formato: f => pesos(f.saldo_nuevo), copiaTexto: f => String(f.saldo_nuevo ?? '') },
    { id: 'diferencia', header: 'Diferencia', ordenable: false, align: 'right', tarjeta: 'meta',
      valor: f => f.diferencia, formato: f => conSigno(f.diferencia), copiaTexto: f => String(f.diferencia ?? '') },
    { id: 'fondo_actual', header: 'Fondo antes', ordenable: false, align: 'right', prioridad: 3, tarjeta: 'meta',
      valor: f => f.fondo_actual, formato: f => pesos(f.fondo_actual), copiaTexto: f => String(f.fondo_actual ?? '') },
    { id: 'fondo_nuevo', header: 'Fondo después', ordenable: false, align: 'right', prioridad: 3, tarjeta: 'meta',
      valor: f => f.fondo_nuevo, formato: f => pesos(f.fondo_nuevo), copiaTexto: f => String(f.fondo_nuevo ?? '') },
    { id: 'estado', header: 'Resultado', ordenable: false, align: 'center', tarjeta: 'badge', valor: f => textoDeEstado(f) },
    { id: 'aplicada', header: 'Se escribió', ordenable: false, align: 'center', prioridad: 2, tarjeta: 'meta',
      valor: f => (f.aplicada ? 'Sí' : 'No') },
    { id: 'mensaje', header: 'Observación del cruce', ordenable: false, prioridad: 2, tarjeta: 'cuerpo', minAncho: '200px',
      valor: f => f.mensaje ?? '', formato: f => f.mensaje || '—' },
  ];

  readonly idFila = (f: FilaCruce, indice: number) => `${f.fila}-${indice}`;

  readonly descargandoId = signal<number | null>(null);
  readonly errorExcel = signal<ErrorApi | null>(null);

  // ── Deshacer la última aplicación ─────────────────────────────────────────────────────────────
  /** Id de la carga APLICADA más reciente de la página a la vista (la lista viene de la más nueva a la más vieja). */
  readonly ultimaAplicadaId = computed(() =>
    this.pagina() === 0 ? (this.cargas().find(c => String(c.estado).toUpperCase() === 'APLICADA')?.id ?? null) : null);
  /** El detalle abierto es la última aplicada: es la única que se puede deshacer. */
  readonly puedeDeshacerDetalle = computed(() => {
    const d = this.detalle();
    return !!d && String(d.estado).toUpperCase() === 'APLICADA' && d.id === this.ultimaAplicadaId();
  });
  readonly motivoDeshacer = signal('');
  readonly confirmoDeshacer = signal(false);
  readonly deshaciendo = signal(false);
  readonly errorDeshacer = signal<ErrorApi | null>(null);
  readonly deshecha = signal<SaldosDeshechos | null>(null);
  readonly motivoDeshacerValido = computed(() => this.motivoDeshacer().trim().length >= 5);

  private consulta: Subscription | null = null;
  private consultaDetalle: Subscription | null = null;
  private turno = 0;
  private turnoDetalle = 0;

  constructor() {
    this.cargar();
    inject(DestroyRef).onDestroy(() => {
      this.consulta?.unsubscribe();
      this.consultaDetalle?.unsubscribe();
    });
  }

  cargar(): void {
    const turno = ++this.turno;
    this.consulta?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.consulta = this.api.cargas(this.pagina(), this.porPagina()).subscribe({
      next: r => {
        if (turno !== this.turno) return;
        this.cargas.set(r?.items ?? []);
        this.total.set(Number(r?.total) || 0);
        this.cargando.set(false);
      },
      error: (e: unknown) => {
        if (turno !== this.turno) return;
        this.cargas.set([]);
        this.total.set(0);
        this.cargando.set(false);
        const error = leerErrorApi(e, 'No se pudo cargar el historial de cargas. Inténtalo de nuevo.');
        this.error.set(error);
        if (error.sinPermiso) this.sinPermiso.emit();
      },
    });
  }

  paginar(cambio: { pagina: number; porPagina: number }): void {
    this.pagina.set(cambio.pagina);
    this.porPagina.set(cambio.porPagina);
    this.cargar();
  }

  // ── Detalle ───────────────────────────────────────────────────────────────────────────────────

  abrir(carga: CargaSaldos): void {
    this.estadoFila.set('');
    this.paginaFilas.set(0);
    this.cargarDetalle(carga.id);
  }

  /**
   * Deshace la carga abierta (solo si es la última aplicada). Devuelve el saldo y el fondo de antes
   * a quien no cambió después; el servidor dice a cuántas y deja la constancia.
   */
  deshacer(): void {
    const d = this.detalle();
    if (!d || !this.puedeDeshacerDetalle() || !this.motivoDeshacerValido() || !this.confirmoDeshacer() || this.deshaciendo()) return;
    this.deshaciendo.set(true);
    this.errorDeshacer.set(null);
    this.api.deshacer(d.id, this.motivoDeshacer().trim()).subscribe({
      next: r => {
        this.deshaciendo.set(false);
        this.deshecha.set(r ?? null);
        this.motivoDeshacer.set('');
        this.confirmoDeshacer.set(false);
        this.cargar();
        this.cargarDetalle(d.id);
      },
      error: (e: unknown) => {
        this.deshaciendo.set(false);
        const error = leerErrorApi(e, 'No se pudo deshacer la carga. Inténtalo de nuevo.');
        this.errorDeshacer.set(error.estado === 404 && !error.codigo
          ? { ...error, mensaje: 'El servidor todavía no tiene la opción de deshacer. Inténtalo más tarde.' } : error);
        if (error.sinPermiso) this.sinPermiso.emit();
      },
    });
  }

  cerrarDetalle(): void {
    this.deshecha.set(null);
    this.errorDeshacer.set(null);
    this.motivoDeshacer.set('');
    this.confirmoDeshacer.set(false);
    this.turnoDetalle++;
    this.consultaDetalle?.unsubscribe();
    this.detalle.set(null);
    this.errorDetalle.set(null);
    this.cargandoDetalle.set(false);
  }

  verEstado(estado: string): void {
    const d = this.detalle();
    if (!d) return;
    this.estadoFila.set(estado);
    this.paginaFilas.set(0);
    this.cargarDetalle(d.id);
  }

  paginarFilas(cambio: { pagina: number; porPagina: number }): void {
    const d = this.detalle();
    if (!d) return;
    this.paginaFilas.set(cambio.pagina);
    this.porPaginaFilas.set(cambio.porPagina);
    this.cargarDetalle(d.id);
  }

  private cargarDetalle(id: number): void {
    const turno = ++this.turnoDetalle;
    this.consultaDetalle?.unsubscribe();
    this.cargandoDetalle.set(true);
    this.errorDetalle.set(null);
    this.consultaDetalle = this.api.carga(id, this.estadoFila() || null, this.paginaFilas(), this.porPaginaFilas()).subscribe({
      next: d => {
        if (turno !== this.turnoDetalle) return;
        this.detalle.set(d);
        this.cargandoDetalle.set(false);
      },
      error: (e: unknown) => {
        if (turno !== this.turnoDetalle) return;
        this.cargandoDetalle.set(false);
        this.errorDetalle.set(leerErrorApi(e, 'No se pudo abrir la carga. Inténtalo de nuevo.'));
      },
    });
  }

  // ── Excel de una carga ────────────────────────────────────────────────────────────────────────

  async descargarExcel(carga: { id: number }): Promise<void> {
    if (this.descargandoId() !== null) return;
    this.descargandoId.set(carga.id);
    this.errorExcel.set(null);
    const error = await bajarArchivo(this.api.cargaExcel(carga.id), `carga_saldos_${carga.id}.xlsx`, (a, n) => this.guardarArchivo(a, n));
    this.descargandoId.set(null);
    this.errorExcel.set(error);
  }

  /** Envoltura de la descarga del navegador (se espía en las pruebas). */
  guardarArchivo(archivo: Blob, nombre: string): void {
    descargarBlob(archivo, nombre);
  }

  /** La base de datos del servidor todavía no tiene las tablas de cargas: no es un fallo de la pantalla. */
  esMigracionPendiente(e: ErrorApi | null): boolean {
    return e?.codigo === 'MIGRACION_PENDIENTE';
  }
}

export function estadoDeCarga(c: CargaSaldos): BadgeCelda {
  const e = String(c.estado).toUpperCase();
  if (e === 'APLICADA') return { texto: 'Aplicada', tono: 'ok' };
  if (e === 'DESHECHA') return { texto: 'Deshecha', tono: 'warn' };
  return { texto: 'Solo cruce', tono: 'neutro' };
}

export function origenDeCarga(c: CargaSaldos): string {
  const o = String(c.origen ?? '').toUpperCase();
  const origen = o === 'WEB' ? 'Digitada en la web' : o === 'DESPRENDIBLES' ? 'Leída de los desprendibles' : 'Excel';
  return c.nombre_archivo ? `${origen} · ${c.nombre_archivo}` : origen;
}
