import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, output, signal, viewChild } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { Subscription, firstValueFrom, switchMap, takeWhile, timer } from 'rxjs';

import { BadgeCelda, ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import {
  ErrorApi, RespuestaInesperada, esResultadoIncierto, leerErrorApi, leerErrorDeEscritura,
} from '../../../autorizaciones/utiles/errores';
import { conMiles, descargarBlob, fechaCorta, hoyBogota, pesos } from '../../../autorizaciones/utiles/formato';
import { CampoFecha } from '../../../compartido/campo-fecha/campo-fecha';
import { CambioCaptura, CapturaPlantilla } from '../../../compartido/plantillas/captura-plantilla';
import { PLANTILLA_SALDOS } from '../../../compartido/plantillas/catalogo';
import type { FilaPlantilla } from '../../../compartido/plantillas/definicion';
import type { AnalisisPlantilla } from '../../../compartido/plantillas/nucleo';
import { generarPlantilla, nombreDeArchivo } from '../../../compartido/plantillas/plantilla-excel';
import { bajarArchivo } from '../../../compartido/utiles/descargas';
import { textoDeError } from '../../../compartido/utiles/errores-de-consulta';
import { esDia, marcaDeArchivo } from '../../../compartido/utiles/rangos';
import {
  FilaCruce, FilaSaldo, LecturaDesprendibles, Previsualizacion, SaldosApi, SaldosAplicados, SolicitudAplicar,
} from '../../servicios/saldos-api';
import { aFilasDeSolicitud } from './filas-web';
import { LetreroModoPrueba } from '../../../modo-prueba/letrero-modo-prueba';

type Modo = 'excel' | 'web' | 'desprendibles';

/** Vistas rápidas del resultado del cruce. */
export type VistaCruce = 'todas' | 'suben' | 'bajan' | 'sin_cambio' | 'no_encontradas' | 'invalidas' | 'duplicadas';

const ESTADOS: Record<string, BadgeCelda> = {
  OK: { texto: 'Cambia', tono: 'info' },
  SIN_CAMBIO: { texto: 'Sin cambio', tono: 'neutro' },
  NO_EXISTE: { texto: 'No encontrada', tono: 'danger' },
  INVALIDA: { texto: 'Inválida', tono: 'danger' },
  DUPLICADA: { texto: 'Repetida', tono: 'warn' },
};

const SIN_ESTADO: BadgeCelda = { texto: '', tono: 'neutro' };

/**
 * Largo mínimo de la observación al aplicar: el MISMO que exige el servidor (400 `OBSERVACION_REQUERIDA`).
 * Aquí solo evita un viaje en balde; si el servidor cambia su mínimo, su mensaje es el que manda.
 */
export const MINIMO_OBSERVACION = 5;

const TITULOS_DE_ERROR: Record<string, string> = {
  PLANTILLA_INVALIDA: 'El archivo no es la plantilla de saldos',
  DEMASIADAS_FILAS: 'La plantilla trae demasiadas filas',
  FILAS_REQUERIDAS: 'No hay filas para cruzar',
  PREVISUALIZACION_DESACTUALIZADA: 'El cruce cambió desde que lo viste',
  OBSERVACION_REQUERIDA: 'Falta la observación',
  CONFIRMACION_REQUERIDA: 'Falta confirmar los conteos',
  FECHA_CORTE_REQUERIDA: 'Falta la fecha de corte',
  FECHA_CORTE_FUTURA: 'La fecha de corte no puede ser un día que aún no llega',
  MIGRACION_PENDIENTE: 'El servidor todavía no puede guardar cargas de saldos',
};

/**
 * «Actualización de saldos» (requisito T-CARGA-2): cruzar la plantilla de nómina —un Excel, o
 * filas digitadas o pegadas aquí mismo— con la base de tesorería, VER el resultado y, solo si el
 * servidor lo tiene habilitado, aplicarlo.
 *
 * <h3>Tres pasos, y solo el último cambia algo</h3>
 * 1. Se elige de dónde salen las filas y la fecha de corte.
 * 2. «Previsualizar» no cambia el saldo de nadie: el servidor cruza y devuelve el antes y el
 *    después de cada persona (suben, bajan, sin cambio, no encontradas, inválidas, repetidas).
 *    Ese resultado se puede exportar a Excel para verificar contra nómina.
 * 3. «Aplicar» exige confirmar los conteos a la vista y una observación, y pasa por una pantalla de
 *    confirmación con el resumen y el aviso del escritorio. Lo enciende el parámetro
 *    `SALDOS_APLICAR_WEB` del servidor; apagado (409 `APLICAR_DESHABILITADO`) la pantalla lo explica y
 *    deja exportar. La última carga aplicada se puede deshacer en «Cargas hechas».
 *
 * Ni una regla vive aquí: qué es válido, qué cédula existe y si se puede aplicar lo dice el servidor.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-actualizacion-saldos',
  standalone: true,
  imports: [MatIconModule, CampoFecha, CapturaPlantilla, LetreroModoPrueba, ...TABLA_ESTANDAR],
  templateUrl: './actualizacion-saldos.html',
  styleUrls: [
    '../../../../treasury/styles/tesoreria-comun.css',
    '../../../compartido/estilos/estructura.css',
    './actualizacion-saldos.css',
  ],
})
export class ActualizacionSaldos {

  private readonly api = inject(SaldosApi);

  /** El servidor negó el acceso (403): la pantalla anfitriona muestra el aviso de «solo administra». */
  readonly sinPermiso = output<void>();
  /** Se aplicó o se guardó un cruce: el historial de cargas tiene algo nuevo. */
  readonly cargaGuardada = output<void>();
  /** La persona quiere ir a «Cargas hechas» (p. ej. a comprobar si una aplicación incierta quedó hecha). */
  readonly verCargas = output<void>();

  readonly pesos = pesos;
  readonly conSigno = conSigno;
  readonly conMiles = conMiles;
  readonly fechaCorta = fechaCorta;
  readonly textoDeError = textoDeError;
  /** La plantilla común (Excel + tabla de la página): las mismas columnas que lee el servidor. */
  readonly plantilla = PLANTILLA_SALDOS;

  private readonly captura = viewChild(CapturaPlantilla);

  // ── 1. De dónde salen las filas ───────────────────────────────────────────────────────────────
  readonly modo = signal<Modo>('excel');
  readonly archivo = signal<File | null>(null);
  /** Lo que hay en la tabla de la página (llega por `cambio`; se conserva al cambiar de modo). */
  readonly filasWeb = signal<readonly FilaPlantilla[]>([]);
  readonly analisisWeb = signal<AnalisisPlantilla | null>(null);
  readonly fechaCorte = signal(hoyBogota());
  /** Tope del calendario de la fecha de corte: hoy (Bogotá). */
  readonly hoy = hoyBogota();

  readonly descargandoPlantilla = signal(false);
  readonly errorPlantilla = signal<ErrorApi | null>(null);

  readonly filasConDatos = computed(() => this.analisisWeb()?.conDatos ?? 0);
  /** Filas que la tabla marca con error: viajan igual y el servidor las devuelve inválidas con su motivo. */
  readonly filasConError = computed(() => this.analisisWeb()?.conError ?? 0);
  readonly fechaValida = computed(() => esDia(this.fechaCorte()));

  readonly puedePrevisualizar = computed(() => {
    if (this.previsualizando() || !this.fechaValida()) return false;
    if (this.modo() === 'desprendibles') return (this.lectura()?.filas?.length ?? 0) > 0;
    return this.modo() === 'excel' ? !!this.archivo() : this.filasConDatos() > 0;
  });

  // ── 1c. Desde los desprendibles (T11) ─────────────────────────────────────────────────────────
  /** La lectura masiva de desprendibles (avance y, al terminar, las filas). */
  readonly lectura = signal<LecturaDesprendibles | null>(null);
  readonly leyendo = computed(() => this.lectura()?.estado === 'EN_CURSO');
  readonly errorLectura = signal<ErrorApi | null>(null);
  readonly avanceLectura = computed(() => {
    const l = this.lectura();
    return l && l.total > 0 ? Math.min(100, Math.round((l.hechas / l.total) * 100)) : 0;
  });
  /** La quincena que más se leyó (para el nombre de la constancia). */
  readonly conceptoPrincipal = computed(() => {
    const c = this.lectura()?.conceptos ?? {};
    return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  });
  private sondeo: Subscription | null = null;

  /** Cambia cada vez que cambia lo que se va a cruzar: así se sabe si el resultado a la vista sigue valiendo. */
  private readonly version = signal(0);
  private versionDeLaPrevia = -1;

  // ── 2. Resultado del cruce ────────────────────────────────────────────────────────────────────
  readonly previsualizando = signal(false);
  readonly errorPrevia = signal<ErrorApi | null>(null);
  readonly previa = signal<Previsualizacion | null>(null);
  readonly vista = signal<VistaCruce>('todas');

  /** El resultado a la vista ya no corresponde a lo que hay en el paso 1 (se editó algo después). */
  readonly desactualizada = computed(() => !!this.previa() && this.version() !== this.versionDeLaPrevia);

  readonly vistas = computed<Array<{ id: VistaCruce; etiqueta: string; cantidad: number }>>(() => {
    const r = this.previa()?.resumen;
    if (!r) return [];
    return [
      { id: 'todas', etiqueta: 'Todas', cantidad: r.filas },
      { id: 'suben', etiqueta: 'Suben', cantidad: r.suben },
      { id: 'bajan', etiqueta: 'Bajan', cantidad: r.bajan },
      { id: 'sin_cambio', etiqueta: 'Sin cambio', cantidad: r.sin_cambio },
      { id: 'no_encontradas', etiqueta: 'No encontradas', cantidad: r.no_encontradas },
      { id: 'invalidas', etiqueta: 'Inválidas', cantidad: r.invalidas },
      { id: 'duplicadas', etiqueta: 'Repetidas', cantidad: r.duplicadas },
    ];
  });

  readonly filasDeLaVista = computed<FilaCruce[]>(() => {
    const filas = this.previa()?.filas ?? [];
    switch (this.vista()) {
      case 'suben': return filas.filter(f => f.estado === 'OK' && Number(f.diferencia) > 0);
      case 'bajan': return filas.filter(f => f.estado === 'OK' && Number(f.diferencia) < 0);
      case 'sin_cambio': return filas.filter(f => f.estado === 'SIN_CAMBIO');
      case 'no_encontradas': return filas.filter(f => f.estado === 'NO_EXISTE');
      case 'invalidas': return filas.filter(f => f.estado === 'INVALIDA');
      case 'duplicadas': return filas.filter(f => f.estado === 'DUPLICADA');
      default: return filas;
    }
  });

  /** Diferencia entre el saldo total nuevo y el actual de las filas que cruzaron. */
  readonly diferenciaTotal = computed(() => {
    const r = this.previa()?.resumen;
    return r ? Number(r.total_saldo_nuevo) - Number(r.total_saldo_actual) : 0;
  });

  /** A cuántas personas les cambiaría el saldo o el descuento de fondo. */
  readonly personasQueCambian = computed(() => {
    const r = this.previa()?.resumen;
    return r ? Math.max(0, Number(r.validas) - Number(r.sin_cambio)) : 0;
  });

  readonly columnas: ColumnaTabla<FilaCruce>[] = [
    { id: 'fila', header: 'Fila', align: 'right', ancho: '64px', tarjeta: 'meta', valor: f => f.fila },
    { id: 'cedula', header: 'Cédula', tarjeta: 'subtitulo', valor: f => f.cedula ?? '' },
    { id: 'nombre', header: 'Nombre', tarjeta: 'titulo', minAncho: '180px', valor: f => f.nombre ?? '', formato: f => f.nombre || '—' },
    // El resultado va junto al nombre: es lo que se busca primero y no debe quedar fuera de la vista.
    { id: 'estado', header: 'Resultado', align: 'center', tarjeta: 'badge',
      valor: f => textoDeEstado(f), badge: f => ({ ...(ESTADOS[f.estado] ?? SIN_ESTADO), texto: textoDeEstado(f) }) },
    { id: 'saldo_actual', header: 'Saldo actual', align: 'right', tarjeta: 'meta',
      valor: f => f.saldo_actual, formato: f => pesos(f.saldo_actual), copiaTexto: f => limpio(f.saldo_actual) },
    { id: 'saldo_nuevo', header: 'Saldo nuevo', align: 'right', tarjeta: 'meta',
      valor: f => f.saldo_nuevo, formato: f => pesos(f.saldo_nuevo), copiaTexto: f => limpio(f.saldo_nuevo) },
    { id: 'diferencia', header: 'Diferencia', align: 'right', tarjeta: 'meta',
      valor: f => f.diferencia, formato: f => conSigno(f.diferencia), copiaTexto: f => limpio(f.diferencia) },
    { id: 'fondo_actual', header: 'Fondo actual', align: 'right', prioridad: 2, tarjeta: 'meta',
      valor: f => f.fondo_actual, formato: f => pesos(f.fondo_actual), copiaTexto: f => limpio(f.fondo_actual) },
    { id: 'fondo_nuevo', header: 'Fondo nuevo', align: 'right', prioridad: 2, tarjeta: 'meta',
      valor: f => f.fondo_nuevo, formato: f => pesos(f.fondo_nuevo), copiaTexto: f => limpio(f.fondo_nuevo) },
    { id: 'temporal', header: 'Temporal', prioridad: 3, tarjeta: 'meta', valor: f => f.temporal ?? '', formato: f => f.temporal || '—' },
    { id: 'activo', header: 'Activa', align: 'center', prioridad: 3, tarjeta: 'meta',
      valor: f => (f.activo === null || f.activo === undefined ? '' : f.activo ? 'Sí' : 'No'),
      formato: f => (f.activo === null || f.activo === undefined ? '—' : f.activo ? 'Sí' : 'No') },
    { id: 'mensaje', header: 'Observación del cruce', tarjeta: 'cuerpo', minAncho: '220px',
      valor: f => f.mensaje ?? '', formato: f => f.mensaje || '—' },
  ];

  readonly idFila = (f: FilaCruce, indice: number) => `${f.fila}-${indice}`;
  readonly claseFila = (f: FilaCruce) =>
    f.estado === 'INVALIDA' || f.estado === 'NO_EXISTE' ? 'te-fila--peligro' : f.estado === 'DUPLICADA' ? 'te-fila--alerta' : '';

  readonly exportando = signal(false);
  readonly errorExportar = signal<ErrorApi | null>(null);

  // ── 3. Aplicar ────────────────────────────────────────────────────────────────────────────────
  /** El servidor dijo que aplicar está apagado (en la previsualización o con un 409 al intentarlo). */
  readonly aplicarApagado = signal(false);
  readonly conteoEscrito = signal('');
  readonly observacion = signal('');
  readonly aplicando = signal(false);
  readonly errorAplicar = signal<ErrorApi | null>(null);
  readonly aplicada = signal<SaldosAplicados | null>(null);
  /**
   * La última aplicación terminó sin una respuesta clara (sin red, el servidor cortó, 5xx, 2xx vacío):
   * pudo quedar hecha. No se vuelve a ofrecer «Aplicar» sobre este cruce: hay que comprobar en
   * «Cargas hechas» y, si no aparece, volver a previsualizar.
   */
  readonly aplicacionIncierta = signal(false);
  /** La pantalla de confirmación (resumen + aviso del escritorio) está abierta: «Aplicar» pasa por aquí. */
  readonly confirmando = signal(false);
  readonly minimoObservacion = MINIMO_OBSERVACION;
  readonly observacionValida = computed(() => this.observacion().trim().length >= MINIMO_OBSERVACION);

  /** La persona escribió el número de filas válidas que ve en pantalla. */
  readonly conteoConfirmado = computed(() => {
    const validas = this.previa()?.resumen.validas;
    const escrito = this.conteoEscrito().replace(/\D/g, '');
    return validas !== undefined && escrito !== '' && Number(escrito) === Number(validas);
  });

  readonly puedeAplicar = computed(() =>
    !!this.previa() && !this.desactualizada() && !this.aplicarApagado() && !this.aplicando()
    // Mientras se previsualiza otra vez, lo que está a la vista ya no es lo que se va a aplicar.
    && !this.previsualizando() && !this.aplicacionIncierta()
    && this.personasQueCambian() > 0 && this.conteoConfirmado() && this.observacionValida());

  readonly tituloErrorPrevia = computed(() => this.titulo(this.errorPrevia(), 'No se pudo hacer el cruce'));
  readonly tituloErrorAplicar = computed(() => this.aplicacionIncierta()
    ? 'No se sabe si se aplicaron los saldos'
    : this.titulo(this.errorAplicar(), 'No se aplicaron los saldos'));

  private consulta: Subscription | null = null;
  private turno = 0;
  /** Cerrojo síncrono contra el doble clic en «Aplicar». */
  private ocupado = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.consulta?.unsubscribe();
      this.sondeo?.unsubscribe();
    });
  }

  /**
   * Lee en el servidor el último desprendible de cada persona activa con deuda y arma las filas de la
   * plantilla (saldo = «saldo total final»). Tarda unos minutos: se consulta el avance cada 3 s.
   */
  leerDesprendibles(): void {
    if (this.leyendo()) return;
    this.sondeo?.unsubscribe();
    this.errorLectura.set(null);
    this.lectura.set(null);
    this.tocar();
    this.sondeo = this.api.iniciarLecturaDesprendibles(true).pipe(
      switchMap(inicial => {
        this.lectura.set(inicial);
        return timer(3000, 3000).pipe(
          switchMap(() => this.api.lecturaDesprendibles(inicial.id)),
          takeWhile(l => l.estado === 'EN_CURSO', true),
        );
      }),
    ).subscribe({
      next: l => {
        this.lectura.set(l);
        if (l.estado !== 'EN_CURSO') this.tocar();
      },
      error: (e: unknown) => {
        const error = leerErrorApi(e, 'No se pudieron leer los desprendibles. Inténtalo de nuevo.');
        this.errorLectura.set(error.estado === 404 && !error.codigo
          ? { ...error, mensaje: 'El servidor todavía no tiene la lectura de desprendibles. Inténtalo más tarde.' } : error);
        this.lectura.update(l => (l && l.estado === 'EN_CURSO' ? { ...l, estado: 'FALLIDA' } : l));
        if (error.sinPermiso) this.sinPermiso.emit();
      },
    });
  }

  // ── 1. Entrada ────────────────────────────────────────────────────────────────────────────────

  cambiarModo(modo: Modo): void {
    if (modo === this.modo()) return;
    this.modo.set(modo);
    this.tocar();
  }

  /**
   * La plantilla nueva (con instrucciones, validación y formato) se arma aquí con el componente común;
   * sus títulos son los que lee el servidor. Si la librería de Excel no cargara, se baja la del servidor.
   */
  async descargarPlantilla(): Promise<void> {
    if (this.descargandoPlantilla()) return;
    this.descargandoPlantilla.set(true);
    this.errorPlantilla.set(null);
    try {
      this.guardarArchivo(await this.armarPlantilla(), nombreDeArchivo(this.plantilla));
    } catch {
      const error = await bajarArchivo(this.api.plantilla(), 'plantilla_saldos.xlsx', (a, n) => this.guardarArchivo(a, n));
      this.errorPlantilla.set(error);
      if (error?.sinPermiso) this.sinPermiso.emit();
    } finally {
      this.descargandoPlantilla.set(false);
    }
  }

  /** Envoltura del generador (se reemplaza en las pruebas). */
  armarPlantilla(): Promise<Blob> {
    return generarPlantilla(this.plantilla);
  }

  elegirArchivo(evento: Event): void {
    const entrada = evento.target as HTMLInputElement;
    const archivo = entrada.files?.[0] ?? null;
    this.archivo.set(archivo);
    // Se suelta el valor del <input>: volver a elegir el MISMO archivo (ya corregido) debe disparar el cambio.
    entrada.value = '';
    this.tocar();
  }

  quitarArchivo(): void {
    this.archivo.set(null);
    this.tocar();
  }

  ponerFechaCorte(valor: string): void {
    this.fechaCorte.set(valor);
    this.tocar();
  }

  /** Cada cambio de la tabla de la página: lo que se cruce ya no es lo que estaba a la vista. */
  alCambiarTabla(cambio: CambioCaptura): void {
    this.filasWeb.set(cambio.filas);
    this.analisisWeb.set(cambio.analisis);
    this.tocar();
  }

  /** Pega un bloque copiado de Excel en la tabla (atajo de la pantalla; la tabla tiene sus propios botones). */
  pegar(texto: string, indice = 0, columna = 0): void {
    this.captura()?.pegar(texto, indice, columna);
  }

  // ── 2. Previsualizar ──────────────────────────────────────────────────────────────────────────

  previsualizar(): void {
    if (!this.puedePrevisualizar()) return;
    const turno = ++this.turno;
    const version = this.version();
    this.consulta?.unsubscribe();
    this.previsualizando.set(true);
    this.errorPrevia.set(null);
    this.reiniciarAplicar();

    const archivo = this.archivo();
    const pedido = this.modo() === 'desprendibles'
      ? this.api.previsualizarFilas(this.lectura()?.filas ?? [], this.fechaCorte(), 'DESPRENDIBLES',
          this.conceptoPrincipal() ? `Desprendibles: ${this.conceptoPrincipal()}` : 'Desprendibles de nómina')
      : this.modo() === 'excel' && archivo
        ? this.api.previsualizarExcel(archivo, this.fechaCorte())
        : this.api.previsualizarFilas(aFilasDeSolicitud(this.filasWeb()), this.fechaCorte());

    this.consulta = pedido.subscribe({
      next: previa => {
        if (turno !== this.turno) return;
        this.previsualizando.set(false);
        if (!previa?.resumen || !Array.isArray(previa.filas)) {
          this.previa.set(null);
          this.errorPrevia.set(leerErrorApi(null, 'El servidor respondió sin el resultado del cruce. Inténtalo de nuevo.'));
          return;
        }
        this.versionDeLaPrevia = version;
        this.vista.set('todas');
        this.aplicarApagado.set(previa.aplicar_habilitado === false);
        this.previa.set(previa);
        if (previa.carga_id) this.cargaGuardada.emit();
      },
      error: (e: unknown) => {
        if (turno !== this.turno) return;
        this.previsualizando.set(false);
        this.previa.set(null);
        const error = leerErrorApi(e, 'No se pudo hacer el cruce. Inténtalo de nuevo.');
        this.errorPrevia.set(error);
        if (error.sinPermiso) this.sinPermiso.emit();
      },
    });
  }

  /**
   * El cruce a Excel. Si el servidor guardó la constancia, sale de ahí (resumen y cruce); si no
   * (la tabla de cargas aún no existe), se arma aquí con las mismas filas que están en pantalla.
   */
  async exportarCruce(): Promise<void> {
    const previa = this.previa();
    if (!previa || this.exportando()) return;
    this.exportando.set(true);
    this.errorExportar.set(null);
    const nombre = `cruce_saldos_${previa.fecha_corte}_${marcaDeArchivo()}.xlsx`;
    try {
      if (previa.carga_id) {
        const error = await bajarArchivo(this.api.cargaExcel(previa.carga_id), nombre, (a, n) => this.guardarArchivo(a, n));
        // Si el servidor no entrega el archivo, la persona no se queda sin su cruce: se arma aquí.
        if (error) await this.exportarDesdePantalla(previa, nombre);
      } else {
        await this.exportarDesdePantalla(previa, nombre);
      }
    } catch (e) {
      this.errorExportar.set(leerErrorApi(e, 'No se pudo generar el Excel del cruce. Inténtalo de nuevo.'));
    } finally {
      this.exportando.set(false);
    }
  }

  /** Arma el libro con la librería de hojas de cálculo, que solo se carga cuando hace falta. */
  async exportarDesdePantalla(previa: Previsualizacion, nombre: string): Promise<void> {
    const XLSX = await import('xlsx');
    const r = previa.resumen;
    const resumen = XLSX.utils.aoa_to_sheet([
      ['Cruce de saldos (previsualización: no cambia el saldo de nadie)'],
      ['Fecha de corte', previa.fecha_corte],
      ['Filas leídas', r.filas], ['Cruzan con una persona', r.validas], ['Suben', r.suben], ['Bajan', r.bajan],
      ['Sin cambio', r.sin_cambio], ['No encontradas', r.no_encontradas], ['Inválidas', r.invalidas], ['Repetidas', r.duplicadas],
      ['Saldo total actual', Number(r.total_saldo_actual)], ['Saldo total nuevo', Number(r.total_saldo_nuevo)],
    ]);
    const cruce = XLSX.utils.aoa_to_sheet([
      ['Fila', 'Cédula', 'Nombre', 'Temporal', 'Activa', 'Saldo actual', 'Saldo nuevo', 'Diferencia', 'Fondo actual', 'Fondo nuevo', 'Resultado', 'Observación'],
      ...previa.filas.map(f => [
        f.fila, f.cedula ?? '', f.nombre ?? '', f.temporal ?? '', f.activo === null || f.activo === undefined ? '' : f.activo ? 'Sí' : 'No',
        numeroONada(f.saldo_actual), numeroONada(f.saldo_nuevo), numeroONada(f.diferencia), numeroONada(f.fondo_actual),
        numeroONada(f.fondo_nuevo), textoDeEstado(f), f.mensaje ?? '',
      ]),
    ]);
    const libro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, resumen, 'Resumen');
    XLSX.utils.book_append_sheet(libro, cruce, 'Cruce');
    const datos = XLSX.write(libro, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
    this.guardarArchivo(
      new Blob([datos], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), nombre);
  }

  /** Envoltura de la descarga del navegador (se espía en las pruebas). */
  guardarArchivo(archivo: Blob, nombre: string): void {
    descargarBlob(archivo, nombre);
  }

  // ── 3. Aplicar ────────────────────────────────────────────────────────────────────────────────

  /** Abre la pantalla de confirmación con el resumen de lo que va a cambiar. No envía nada todavía. */
  pedirConfirmacion(): void {
    if (!this.puedeAplicar()) return;
    this.confirmando.set(true);
  }

  cancelarConfirmacion(): void {
    if (this.aplicando()) return;
    this.confirmando.set(false);
  }

  /** «Sí, aplicar» de la pantalla de confirmación. */
  async confirmarAplicar(): Promise<void> {
    this.confirmando.set(false);
    await this.aplicar();
  }

  async aplicar(): Promise<void> {
    const previa = this.previa();
    if (this.ocupado || !previa || !this.puedeAplicar()) return;
    this.ocupado = true;
    this.aplicando.set(true);
    this.errorAplicar.set(null);

    const solicitud: SolicitudAplicar = {
      fecha_corte: previa.fecha_corte,
      huella: previa.huella,
      // Lo que la persona tiene delante: si el cruce de ese instante da otra cosa, el servidor no aplica.
      confirmacion: { filas_validas: previa.resumen.validas, total_saldo_nuevo: previa.resumen.total_saldo_nuevo },
      observacion: this.observacion().trim(),
    };
    if (previa.carga_id) solicitud.carga_id = previa.carga_id;
    else solicitud.filas = this.filasParaAplicar();

    try {
      const hecha = await firstValueFrom(this.api.aplicar(solicitud));
      // Un 2xx sin el cuerpo del contrato no dice si se aplicó: se trata como resultado incierto.
      if (!hecha || hecha.ok !== true) throw new RespuestaInesperada();
      this.aplicada.set(hecha);
      this.previa.set(null);
      this.conteoEscrito.set('');
      this.observacion.set('');
      this.cargaGuardada.emit();
    } catch (e) {
      const error = leerErrorDeEscritura(e, 'No se pudieron aplicar los saldos. Inténtalo de nuevo.');
      if (error.codigo === 'APLICAR_DESHABILITADO') {
        // No es un fallo: el corte no está habilitado. Se explica en su sitio y se deja exportar.
        this.aplicarApagado.set(true);
      } else {
        // Sin una respuesta clara pudo quedar hecho: no se afirma que no, y no se deja repetir a ciegas.
        this.aplicacionIncierta.set(esResultadoIncierto(error));
        this.errorAplicar.set(error);
        if (error.sinPermiso) this.sinPermiso.emit();
      }
    } finally {
      this.ocupado = false;
      this.aplicando.set(false);
    }
  }

  otraCarga(): void {
    this.aplicada.set(null);
    this.archivo.set(null);
    this.filasWeb.set([]);
    this.analisisWeb.set(null);
    this.captura()?.vaciar();
    this.errorPrevia.set(null);
    this.tocar();
  }

  // ── Internos ──────────────────────────────────────────────────────────────────────────────────

  /** Sin constancia guardada solo se pueden reenviar las filas de la rejilla (del Excel no hay copia aquí). */
  private filasParaAplicar(): FilaSaldo[] | null {
    if (this.modo() === 'desprendibles') return this.lectura()?.filas ?? null;
    return this.modo() === 'web' ? aFilasDeSolicitud(this.filasWeb()) : null;
  }

  private tocar(): void {
    this.version.update(v => v + 1);
  }

  private reiniciarAplicar(): void {
    this.conteoEscrito.set('');
    this.aplicacionIncierta.set(false);
    this.errorAplicar.set(null);
    this.aplicada.set(null);
    this.errorExportar.set(null);
  }

  private titulo(e: ErrorApi | null, porDefecto: string): string {
    if (!e) return '';
    if (e.sinConexion) return 'Sin conexión';
    return (e.codigo && TITULOS_DE_ERROR[e.codigo]) || porDefecto;
  }
}

/** «Sube», «Baja» o el estado del cruce, en palabras. */
export function textoDeEstado(f: FilaCruce): string {
  if (f.estado === 'OK') {
    const d = Number(f.diferencia);
    if (d > 0) return 'Sube';
    if (d < 0) return 'Baja';
    return 'Cambia el fondo';
  }
  return ESTADOS[f.estado]?.texto ?? String(f.estado ?? '');
}

/** `+ $ 20.000`, `− $ 15.000`, `$ 0` o `—`. */
export function conSigno(valor: number | null | undefined): string {
  if (valor === null || valor === undefined) return '—';
  const n = Number(valor);
  if (!Number.isFinite(n)) return '—';
  if (n === 0) return '$ 0';
  return `${n > 0 ? '+' : '−'} ${pesos(Math.abs(n))}`;
}

function limpio(valor: number | null | undefined): string {
  return valor === null || valor === undefined ? '' : String(valor);
}

function numeroONada(valor: number | null | undefined): number | string {
  return valor === null || valor === undefined ? '' : Number(valor);
}
