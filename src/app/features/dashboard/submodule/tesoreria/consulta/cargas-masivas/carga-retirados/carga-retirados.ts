import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { Subscription, firstValueFrom } from 'rxjs';

import { BadgeCelda, ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import {
  ErrorApi, RespuestaInesperada, esResultadoIncierto, leerErrorApi, leerErrorDeEscritura,
} from '../../../autorizaciones/utiles/errores';
import { conMiles, descargarBlob, fechaCorta, fechaHora, pesos } from '../../../autorizaciones/utiles/formato';
import { ClaveDeEnvio } from '../../../autorizaciones/utiles/idempotencia';
import { CambioCaptura, CapturaPlantilla } from '../../../compartido/plantillas/captura-plantilla';
import { PLANTILLA_RETIRADOS } from '../../../compartido/plantillas/catalogo';
import type { FilaPlantilla } from '../../../compartido/plantillas/definicion';
import { HOJAS_DE_AYUDA, generarPlantilla, nombreDeArchivo } from '../../../compartido/plantillas/plantilla-excel';
import { SoloAdministra } from '../../../compartido/solo-administra/solo-administra';
import { textoDeError } from '../../../compartido/utiles/errores-de-consulta';
import { relojDeBogota } from '../../../compartido/utiles/rangos';
import {
  CargaRetiros, DetalleCargaRetiros, FilaCargaRetiros, FilaRetiro, FilaRevisionRetiro, RetirosApi, RetirosCargados,
  RevisionRetiros,
} from '../../servicios/retiros-api';
import { FilaNoEnviada, LecturaRetiros, MAXIMO_FILAS_RETIROS, retirosDeMatriz, retirosDeTabla } from './filas-retiros';

type Modo = 'excel' | 'web';

/** Filtros rápidos de la tabla de la revisión. */
export type VistaRevision = 'todas' | 'retirar' | 'ya' | 'reingreso' | 'no_existe' | 'invalidas';

/** Lo mismo que exige el servidor (400 `MOTIVO_REQUERIDO` / `MOTIVO_MUY_LARGO`): aquí solo evita un viaje en balde. */
export const MOTIVO_MINIMO = 10;
export const MOTIVO_MAXIMO = 500;

const RESULTADOS: Record<string, BadgeCelda> = {
  RETIRAR: { texto: 'Se retirará', tono: 'warn' },
  YA_RETIRADO: { texto: 'Ya retirada', tono: 'neutro' },
  INGRESO_POSTERIOR: { texto: 'Reingresó después: no se carga', tono: 'info' },
  NO_EXISTE: { texto: 'No existe: no se carga', tono: 'danger' },
  CEDULA_INVALIDA: { texto: 'Cédula inválida: no se carga', tono: 'danger' },
  FECHA_INVALIDA: { texto: 'Fecha inválida: no se carga', tono: 'danger' },
  FECHA_FUTURA: { texto: 'Fecha futura: no se carga', tono: 'danger' },
  REPETIDA: { texto: 'Repetida: no se carga', tono: 'danger' },
};

const FUENTES: Record<string, string> = { NOMINA: 'nómina', ESCRITORIO: 'escritorio', WEB: 'web' };

const TITULOS_DE_ERROR: Record<string, string> = {
  DEMASIADAS_FILAS: 'La lista trae demasiadas filas',
  SIN_FILAS: 'No hay filas para revisar',
  MOTIVO_REQUERIDO: 'Falta el motivo',
  MOTIVO_MUY_LARGO: 'El motivo es muy largo',
  NADA_QUE_CARGAR: 'No hay ningún retiro para cargar',
  CAMBIO_DESDE_LA_REVISION: 'Algo cambió desde que revisaste',
  MIGRACION_PENDIENTE: 'El servidor todavía no puede guardar cargas de retiros',
  YA_ANULADA: 'Esa carga ya estaba anulada',
};

/** Una fila de la tabla de la revisión: las que juzgó el servidor y las que no viajaron (cédula ilegible). */
export interface FilaVistaRetiro extends FilaRevisionRetiro {
  /** Lo que se mandó en FECHA_RETIRO (para enseñarlo si el servidor no lo entendió). */
  enviada: string;
  /** No viajó: la cédula no se entiende. */
  local: boolean;
}

/** Lo que se revisó: la MISMA lista y el MISMO motivo son los que se cargan. */
interface Revisada {
  respuesta: RevisionRetiros;
  filas: FilaRetiro[];
  noEnviadas: FilaNoEnviada[];
  motivo: string;
  version: number;
}

interface HojaDelArchivo {
  nombre: string;
  hojas: number;
  matriz: unknown[][];
  primeraFila: number;
  fecha1904: boolean;
}

/**
 * «Cargar retirados» (pedido de Nathalia, 13-nov): «que yo genere una plantilla donde cargue todas las
 * personas que se retiraron y ya el programa haga su cálculo automático de cuánto quedaron debiendo».
 *
 * 1. Plantilla (CEDULA, FECHA_RETIRO, OBSERVACION): se sube el Excel o se pegan las filas en la tabla.
 *    La cédula se lee estricta: la que no se entiende no viaja.
 * 2. Motivo y «Revisar» (`POST /simular`): no cambia a nadie; dice qué pasa con cada fila y cuánto
 *    debe cada persona que se retira.
 * 3. «Confirmar y cargar» (`POST /aplicar`) con la MISMA lista, el MISMO motivo y la huella de la
 *    revisión. Si después de revisar cambia la lista o el motivo, hay que revisar de nuevo.
 *
 * Las personas cargadas quedan RETIRADAS en la web y la Tienda (no piden bonos) hasta que reingresen
 * con contrato o nómina nuevos; las que deben salen en «Retirados con saldo». El escritorio NO ve estos
 * retiros. Abajo, las cargas anteriores, con su detalle y la opción de anularlas.
 *
 * Solo para Nathalia, Heidy, Yeny y ADMIN: quién puede lo decide el servidor (403 a los demás).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-carga-retirados',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink, MatIconModule, CapturaPlantilla, SoloAdministra, ...TABLA_ESTANDAR],
  templateUrl: './carga-retirados.html',
  styleUrls: [
    '../../../../treasury/styles/tesoreria-comun.css',
    '../../../compartido/estilos/estructura.css',
    './carga-retirados.css',
  ],
})
export class CargaRetirados {

  private readonly api = inject(RetirosApi);

  readonly pesos = pesos;
  readonly conMiles = conMiles;
  readonly fechaCorta = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly textoDeError = textoDeError;
  readonly plantilla = PLANTILLA_RETIRADOS;
  readonly maximoFilas = MAXIMO_FILAS_RETIROS;
  readonly motivoMinimo = MOTIVO_MINIMO;
  readonly motivoMaximo = MOTIVO_MAXIMO;

  private readonly captura = viewChild(CapturaPlantilla);

  /** El servidor dijo que esta persona no puede cargar retirados (403). */
  readonly sinPermiso = signal(false);

  // ── 1. La lista ───────────────────────────────────────────────────────────────────────────────
  readonly modo = signal<Modo>('excel');
  readonly nombreArchivo = signal<string | null>(null);
  readonly leyendo = signal(false);
  readonly lecturaArchivo = signal<LecturaRetiros | null>(null);
  readonly notaArchivo = signal<string | null>(null);
  /** El archivo no se pudo abrir (no es un Excel). */
  readonly falloArchivo = signal<string | null>(null);
  readonly filasTabla = signal<readonly FilaPlantilla[]>([]);
  readonly descargandoPlantilla = signal(false);

  private readonly lecturaTabla = computed(() => retirosDeTabla(this.filasTabla()));

  /** Lo que se va a revisar, según de dónde salen las filas. */
  readonly lectura = computed<LecturaRetiros | null>(() => (this.modo() === 'excel' ? this.lecturaArchivo() : this.lecturaTabla()));
  readonly problemaLista = computed(() => (this.modo() === 'excel' ? this.falloArchivo() : null) ?? this.lectura()?.problema ?? null);
  readonly lista = computed<FilaRetiro[]>(() => (this.problemaLista() ? [] : this.lectura()?.filas ?? []));
  readonly noEnviadas = computed<FilaNoEnviada[]>(() => (this.problemaLista() ? [] : this.lectura()?.noEnviadas ?? []));

  /** Sube con cada cambio de la lista: así se sabe si la revisión a la vista sigue valiendo. */
  private readonly version = signal(0);

  // ── 2. Motivo y revisión ──────────────────────────────────────────────────────────────────────
  readonly motivo = signal('');
  readonly motivoLimpio = computed(() => this.motivo().trim());
  readonly motivoValido = computed(() => esMotivoValido(this.motivoLimpio()));

  readonly revisando = signal(false);
  readonly errorRevision = signal<ErrorApi | null>(null);
  private readonly revisada = signal<Revisada | null>(null);
  readonly revision = computed(() => this.revisada()?.respuesta ?? null);
  /** El servidor dijo que algo cambió desde la revisión (409 `CAMBIO_DESDE_LA_REVISION`). */
  readonly revisionVencida = signal(false);

  /** Después de revisar cambió la lista o el motivo: lo que está a la vista ya no es lo que se cargaría. */
  readonly desactualizada = computed(() => {
    const r = this.revisada();
    return !!r && (r.version !== this.version() || r.motivo !== this.motivoLimpio());
  });

  readonly enVuelo = computed(() => this.leyendo() || this.revisando() || this.aplicando());
  readonly puedeRevisar = computed(() => !this.enVuelo() && this.lista().length > 0);

  readonly vista = signal<VistaRevision>('todas');

  /** Las filas de la revisión con las que no viajaron, en el orden de la lista. */
  readonly filasRevision = computed<FilaVistaRetiro[]>(() => {
    const r = this.revisada();
    if (!r) return [];
    const enviadas = new Map(r.filas.map(f => [f.fila, f.fecha_retiro]));
    const delServidor = r.respuesta.filas.map(f => ({ ...f, enviada: enviadas.get(f.fila) ?? '', local: false }));
    const locales: FilaVistaRetiro[] = r.noEnviadas.map(n => ({
      fila: n.fila, cedula: n.original, documentos: [], nombre: null, temporal: null, fecha_retiro: null, observacion: null,
      estado_actual: null, fuente_estado: null, ultimo_retiro: null, ultimo_ingreso: null, deuda_total: null,
      resultado: 'CEDULA_INVALIDA', mensaje: n.problema, enviada: '', local: true,
    }));
    return [...delServidor, ...locales].sort((a, b) => a.fila - b.fila);
  });

  readonly cuentas = computed(() => {
    const c = { todas: 0, retirar: 0, ya: 0, reingreso: 0, no_existe: 0, invalidas: 0 };
    for (const f of this.filasRevision()) {
      c.todas++;
      const v = vistaDe(f);
      if (v) c[v]++;
    }
    return c;
  });

  readonly vistas = computed<Array<{ id: VistaRevision; etiqueta: string; cantidad: number }>>(() => {
    const c = this.cuentas();
    return [
      { id: 'todas', etiqueta: 'Todas', cantidad: c.todas },
      { id: 'retirar', etiqueta: 'Se retiran', cantidad: c.retirar },
      { id: 'ya', etiqueta: 'Ya retiradas', cantidad: c.ya },
      { id: 'reingreso', etiqueta: 'Reingresaron después', cantidad: c.reingreso },
      { id: 'no_existe', etiqueta: 'No existen', cantidad: c.no_existe },
      { id: 'invalidas', etiqueta: 'Con error', cantidad: c.invalidas },
    ];
  });

  readonly filasDeLaVista = computed<FilaVistaRetiro[]>(() => {
    const v = this.vista();
    const filas = this.filasRevision();
    return v === 'todas' ? filas : filas.filter(f => vistaDe(f) === v);
  });

  /** Inválidas según el servidor más las que no viajaron por la cédula. */
  readonly invalidas = computed(() => (this.revision()?.resumen.invalidas ?? 0) + (this.revisada()?.noEnviadas.length ?? 0));

  readonly columnas: ColumnaTabla<FilaVistaRetiro>[] = [
    { id: 'fila', header: 'Fila', align: 'right', ancho: '64px', tarjeta: 'meta', valor: f => f.fila },
    { id: 'cedula', header: 'Cédula', tarjeta: 'subtitulo', valor: f => f.cedula },
    { id: 'nombre', header: 'Nombre', tarjeta: 'titulo', minAncho: '190px', valor: f => f.nombre ?? '', formato: f => f.nombre || '—' },
    // El resultado va junto al nombre: es lo primero que se busca.
    { id: 'resultado', header: 'Resultado', align: 'center', tarjeta: 'badge', minAncho: '170px',
      valor: f => badgeDe(f.resultado).texto, badge: f => badgeDe(f.resultado) },
    { id: 'deuda_total', header: 'Debe', align: 'right', tarjeta: 'meta', minAncho: '110px',
      valor: f => f.deuda_total, formato: f => pesos(f.deuda_total), copiaTexto: f => String(f.deuda_total ?? '') },
    { id: 'fecha_retiro', header: 'Fecha a cargar', tarjeta: 'meta', minAncho: '110px',
      valor: f => f.fecha_retiro ?? f.enviada, formato: f => fechaCorta(f.fecha_retiro) || f.enviada || '—' },
    { id: 'estado_actual', header: 'Estado actual', prioridad: 2, tarjeta: 'meta', minAncho: '130px', valor: f => textoDelEstado(f) },
    { id: 'ultimo_retiro', header: 'Último retiro', prioridad: 2, tarjeta: 'meta',
      valor: f => f.ultimo_retiro ?? '', formato: f => fechaCorta(f.ultimo_retiro) || '—' },
    { id: 'ultimo_ingreso', header: 'Último ingreso', prioridad: 3, tarjeta: 'meta',
      valor: f => f.ultimo_ingreso ?? '', formato: f => fechaCorta(f.ultimo_ingreso) || '—' },
    { id: 'temporal', header: 'Temporal', prioridad: 3, tarjeta: 'meta', valor: f => f.temporal ?? '', formato: f => f.temporal || '—' },
    { id: 'documentos', header: 'Documento en tesorería', prioridad: 3, tarjeta: 'meta',
      valor: f => (f.documentos ?? []).join(', '), formato: f => (f.documentos ?? []).join(', ') || '—' },
    { id: 'mensaje', header: 'Detalle', tarjeta: 'cuerpo', minAncho: '220px', valor: f => f.mensaje ?? '', formato: f => f.mensaje || '—' },
  ];

  readonly idFila = (f: FilaVistaRetiro, indice: number) => `${f.fila}-${indice}`;
  readonly claseFila = (f: FilaVistaRetiro) => {
    const v = vistaDe(f);
    return v === 'retirar' ? 'te-fila--alerta' : v === 'no_existe' || v === 'invalidas' ? 'te-fila--peligro' : v === 'reingreso' ? 'te-fila--info' : '';
  };

  // ── 3. Confirmar y cargar ─────────────────────────────────────────────────────────────────────
  readonly aplicando = signal(false);
  readonly errorAplicar = signal<ErrorApi | null>(null);
  /** El último envío terminó sin respuesta clara: pudo quedar hecho. Se reintenta con la MISMA clave. */
  readonly aplicacionIncierta = signal(false);
  readonly resultado = signal<RetirosCargados | null>(null);

  readonly puedeConfirmar = computed(() => {
    const r = this.revisada();
    return !!r && !this.desactualizada() && !this.revisionVencida() && !this.enVuelo()
      && esMotivoValido(r.motivo) && Number(r.respuesta.resumen.retirar) > 0;
  });

  readonly tituloErrorRevision = computed(() => this.titulo(this.errorRevision(), 'No se pudo revisar la lista'));
  readonly tituloErrorAplicar = computed(() => this.aplicacionIncierta()
    ? 'No se sabe si se cargaron los retiros'
    : this.titulo(this.errorAplicar(), 'No se cargaron los retiros'));

  // ── Cargas anteriores ─────────────────────────────────────────────────────────────────────────
  readonly cargas = signal<CargaRetiros[]>([]);
  readonly totalCargas = signal(0);
  readonly paginaCargas = signal(0);
  readonly porPaginaCargas = signal(25);
  readonly cargandoCargas = signal(false);
  readonly errorCargas = signal<ErrorApi | null>(null);

  readonly columnasCargas: ColumnaTabla<CargaRetiros>[] = [
    { id: 'en', header: 'Fecha', ordenable: false, tarjeta: 'titulo', minAncho: '150px',
      valor: c => relojDeBogota(c.en), formato: c => fechaHora(c.en) || '—', copiaTexto: c => fechaHora(c.en) },
    { id: 'carga_id', header: 'Carga', ordenable: false, tarjeta: 'subtitulo', valor: c => c.carga_id },
    { id: 'por', header: 'Quién', ordenable: false, tarjeta: 'meta', valor: c => c.por ?? '', formato: c => c.por || '—' },
    { id: 'motivo', header: 'Motivo', ordenable: false, tarjeta: 'cuerpo', minAncho: '220px', valor: c => c.motivo ?? '', formato: c => c.motivo || '—' },
    { id: 'filas', header: 'Filas', ordenable: false, align: 'right', tarjeta: 'meta', valor: c => c.filas },
    { id: 'vigentes', header: 'Vigentes', ordenable: false, align: 'right', tarjeta: 'meta', valor: c => c.vigentes },
    { id: 'estado', header: 'Estado', ordenable: false, align: 'center', tarjeta: 'badge',
      valor: c => estadoDeCarga(c).texto, badge: c => estadoDeCarga(c) },
  ];

  readonly idCarga = (c: CargaRetiros) => c.carga_id;

  readonly detalle = signal<DetalleCargaRetiros | null>(null);
  readonly cargandoDetalle = signal(false);
  readonly errorDetalle = signal<ErrorApi | null>(null);

  readonly columnasDetalle: ColumnaTabla<FilaCargaRetiros>[] = [
    { id: 'cedula', header: 'Cédula', tarjeta: 'subtitulo', valor: f => f.cedula },
    { id: 'nombre', header: 'Nombre', tarjeta: 'titulo', minAncho: '190px', valor: f => f.nombre ?? '', formato: f => f.nombre || '—' },
    { id: 'fecha_retiro', header: 'Fecha de retiro', tarjeta: 'meta',
      valor: f => f.fecha_retiro ?? '', formato: f => fechaCorta(f.fecha_retiro) || '—' },
    { id: 'estado', header: 'Estado', align: 'center', tarjeta: 'badge',
      valor: f => (f.anulado ? 'Anulado' : 'Vigente'), badge: f => (f.anulado ? { texto: 'Anulado', tono: 'neutro' } : { texto: 'Vigente', tono: 'ok' }) },
    { id: 'numero_documento', header: 'Documento en tesorería', prioridad: 3, tarjeta: 'meta',
      valor: f => f.numero_documento ?? '', formato: f => f.numero_documento || '—' },
    { id: 'observacion', header: 'Observación', prioridad: 2, tarjeta: 'cuerpo', minAncho: '200px',
      valor: f => f.observacion ?? '', formato: f => f.observacion || '—' },
  ];

  readonly idFilaDetalle = (f: FilaCargaRetiros, indice: number) => `${f.id}-${indice}`;

  // ── Anular una carga ──────────────────────────────────────────────────────────────────────────
  /** La carga que se está por anular (pide el motivo) y desde dónde se pidió. */
  readonly porAnular = signal<{ carga_id: string; filas: number; desde: 'lista' | 'detalle' } | null>(null);
  readonly motivoAnular = signal('');
  readonly motivoAnularValido = computed(() => esMotivoValido(this.motivoAnular().trim()));
  readonly anulando = signal(false);
  readonly errorAnular = signal<ErrorApi | null>(null);
  readonly avisoAnulada = signal<string | null>(null);

  private readonly clave = new ClaveDeEnvio();
  private consultaRevision: Subscription | null = null;
  private consultaCargas: Subscription | null = null;
  private consultaDetalle: Subscription | null = null;
  private turnoArchivo = 0;
  private turnoRevision = 0;
  private turnoCargas = 0;
  private turnoDetalle = 0;
  /** Cerrojo síncrono contra el doble clic en «Confirmar y cargar» y «Anular». */
  private ocupado = false;

  constructor() {
    // La lista de cargas dice, al entrar, si la persona puede usar la pantalla (403).
    this.cargarCargas();
    inject(DestroyRef).onDestroy(() => {
      this.turnoArchivo++;
      this.consultaRevision?.unsubscribe();
      this.consultaCargas?.unsubscribe();
      this.consultaDetalle?.unsubscribe();
    });
  }

  // ── 1. La lista ───────────────────────────────────────────────────────────────────────────────

  cambiarModo(modo: Modo): void {
    if (modo === this.modo() || this.enVuelo()) return;
    this.modo.set(modo);
    this.tocar();
  }

  /** La plantilla común (hoja de datos vacía + «Instrucciones» con el ejemplo). Si no carga, una sencilla. */
  async descargarPlantilla(): Promise<void> {
    if (this.descargandoPlantilla()) return;
    this.descargandoPlantilla.set(true);
    try {
      this.guardarArchivo(await this.armarPlantilla(), nombreDeArchivo(this.plantilla));
    } catch {
      await this.plantillaSencilla();
    } finally {
      this.descargandoPlantilla.set(false);
    }
  }

  /** Envoltura del generador (se reemplaza en las pruebas). */
  armarPlantilla(): Promise<Blob> {
    return generarPlantilla(this.plantilla);
  }

  private async plantillaSencilla(): Promise<void> {
    const XLSX = await import('xlsx');
    const hoja = XLSX.utils.aoa_to_sheet([['CEDULA', 'FECHA_RETIRO', 'OBSERVACION']]);
    hoja['!cols'] = [{ wch: 18 }, { wch: 16 }, { wch: 40 }];
    // El ejemplo va en su propia hoja: la de datos nunca lo trae, para que no se cargue por error.
    const ayuda = XLSX.utils.aoa_to_sheet([
      ['Ejemplo (NO se carga: solo se lee la hoja «Retirados»)'],
      ['CEDULA', 'FECHA_RETIRO', 'OBSERVACION'],
      ['1099999001', '15/11/2026', 'Renuncia voluntaria'],
    ]);
    const libro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, hoja, 'Retirados');
    XLSX.utils.book_append_sheet(libro, ayuda, 'Instrucciones');
    const datos = XLSX.write(libro, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
    this.guardarArchivo(
      new Blob([datos], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      'plantilla_retirados.xlsx');
  }

  async elegirArchivo(evento: Event): Promise<void> {
    const entrada = evento.target as HTMLInputElement;
    const archivo = entrada.files?.[0] ?? null;
    // Se suelta el valor: volver a elegir el MISMO archivo (ya corregido) debe disparar el cambio.
    entrada.value = '';
    if (!archivo || this.enVuelo()) return;
    const turno = ++this.turnoArchivo;
    this.nombreArchivo.set(archivo.name);
    this.lecturaArchivo.set(null);
    this.notaArchivo.set(null);
    this.falloArchivo.set(null);
    this.leyendo.set(true);
    this.tocar();
    try {
      const hoja = await this.leerHoja(archivo);
      if (turno !== this.turnoArchivo) return;
      this.lecturaArchivo.set(retirosDeMatriz(hoja.matriz, { primeraFila: hoja.primeraFila, fecha1904: hoja.fecha1904 }));
      if (hoja.hojas > 1) {
        this.notaArchivo.set(`El archivo trae ${hoja.hojas} hojas: se leyó solo la primera («${hoja.nombre}»). `
          + 'Si los retirados están en otra hoja, déjalos en la primera.');
      }
    } catch {
      if (turno !== this.turnoArchivo) return;
      this.falloArchivo.set('No se pudo leer el archivo. Debe ser un Excel (.xlsx o .xls).');
    } finally {
      if (turno === this.turnoArchivo) {
        this.leyendo.set(false);
        this.tocar();
      }
    }
  }

  quitarArchivo(): void {
    if (this.enVuelo()) return;
    this.turnoArchivo++;
    this.nombreArchivo.set(null);
    this.lecturaArchivo.set(null);
    this.notaArchivo.set(null);
    this.falloArchivo.set(null);
    this.tocar();
  }

  /**
   * La primera hoja de datos del Excel (la de «Instrucciones» no cuenta) con los valores CRUDOS de cada
   * celda: las fechas de Excel llegan como su número de serie y así se pasan a AAAA-MM-DD sin correrse
   * por la zona horaria. La librería solo se carga cuando alguien sube un archivo.
   */
  async leerHoja(archivo: File): Promise<HojaDelArchivo> {
    const XLSX: any = await import('xlsx');
    const libro = XLSX.read(await archivo.arrayBuffer(), { type: 'array', cellDates: false });
    const nombres: string[] = libro.SheetNames ?? [];
    const datos = nombres.filter(n => !HOJAS_DE_AYUDA.includes(String(n).toUpperCase().trim()));
    const nombre = datos[0] ?? nombres[0];
    const hoja = nombre ? libro.Sheets[nombre] : null;
    const fecha1904 = !!libro.Workbook?.WBProps?.date1904;
    if (!hoja || !hoja['!ref']) return { nombre: nombre ?? '', hojas: Math.max(1, datos.length), matriz: [], primeraFila: 1, fecha1904 };
    const rango = XLSX.utils.decode_range(hoja['!ref']);
    // Más filas que el tope no se cargan (se avisa); un libro con formato en columnas enteras puede declarar 16.384.
    const ultimaFila = Math.min(rango.e.r, rango.s.r + MAXIMO_FILAS_RETIROS * 5);
    const ultimaColumna = Math.min(rango.e.c, rango.s.c + 80);
    const matriz: unknown[][] = [];
    for (let f = rango.s.r; f <= ultimaFila; f++) {
      const fila: unknown[] = [];
      for (let c = rango.s.c; c <= ultimaColumna; c++) {
        const celda = hoja[XLSX.utils.encode_cell({ r: f, c })];
        fila.push(!celda || celda.t === 'e' ? '' : celda.v);
      }
      matriz.push(fila);
    }
    return { nombre, hojas: Math.max(1, datos.length), matriz, primeraFila: rango.s.r + 1, fecha1904 };
  }

  alCambiarTabla(cambio: CambioCaptura): void {
    this.filasTabla.set(cambio.filas);
    this.tocar();
  }

  ponerMotivo(valor: string): void {
    this.motivo.set(valor);
  }

  /** Envoltura de la descarga del navegador (se espía en las pruebas). */
  guardarArchivo(archivo: Blob, nombre: string): void {
    descargarBlob(archivo, nombre);
  }

  // ── 2. Revisar ────────────────────────────────────────────────────────────────────────────────

  revisar(): void {
    if (!this.puedeRevisar()) return;
    const turno = ++this.turnoRevision;
    const filas = this.lista();
    const noEnviadas = this.noEnviadas();
    const motivo = this.motivoLimpio();
    const version = this.version();
    this.consultaRevision?.unsubscribe();
    this.revisando.set(true);
    this.errorRevision.set(null);
    this.reiniciarAplicar();

    this.consultaRevision = this.api.simular(filas).subscribe({
      next: respuesta => {
        if (turno !== this.turnoRevision) return;
        this.revisando.set(false);
        if (!respuesta?.resumen || !Array.isArray(respuesta.filas) || typeof respuesta.huella !== 'string' || !respuesta.huella) {
          this.revisada.set(null);
          this.errorRevision.set(leerErrorApi(null, 'El servidor respondió sin el resultado de la revisión. Inténtalo de nuevo.'));
          return;
        }
        this.vista.set('todas');
        this.revisionVencida.set(false);
        this.revisada.set({ respuesta, filas, noEnviadas, motivo, version });
      },
      error: (e: unknown) => {
        if (turno !== this.turnoRevision) return;
        this.revisando.set(false);
        this.revisada.set(null);
        const error = leerErrorApi(e, 'No se pudo revisar la lista. Inténtalo de nuevo.');
        if (error.sinPermiso) this.sinPermiso.set(true);
        else this.errorRevision.set(error);
      },
    });
  }

  // ── 3. Confirmar y cargar ─────────────────────────────────────────────────────────────────────

  async confirmar(): Promise<void> {
    const r = this.revisada();
    if (this.ocupado || !r || !this.puedeConfirmar()) return;
    this.ocupado = true;
    this.aplicando.set(true);
    this.errorAplicar.set(null);
    this.aplicacionIncierta.set(false);

    // La MISMA lista y el MISMO motivo que se revisaron. Mientras no cambien, un reintento lleva la misma clave.
    const datos = { filas: r.filas, motivo: r.motivo, huella: r.respuesta.huella };
    try {
      const hecha = await firstValueFrom(this.api.aplicar({ ...datos, clave_idempotencia: this.clave.para(datos) }));
      // Un 2xx sin el cuerpo del contrato no dice si se cargó: se trata como resultado incierto.
      if (!hecha || typeof hecha.carga_id !== 'string' || !hecha.carga_id) throw new RespuestaInesperada();
      this.clave.olvidar();
      this.resultado.set(hecha);
      this.vaciarLista();
      this.paginaCargas.set(0);
      this.cargarCargas();
    } catch (e) {
      const error = leerErrorDeEscritura(e, 'No se cargaron los retiros. Inténtalo de nuevo.');
      if (error.sinPermiso) {
        this.sinPermiso.set(true);
      } else {
        // Sin una respuesta clara pudo quedar hecho: reintentar va con la misma clave y no carga dos veces.
        this.aplicacionIncierta.set(esResultadoIncierto(error));
        if (error.codigo === 'CAMBIO_DESDE_LA_REVISION') this.revisionVencida.set(true);
        this.errorAplicar.set(error);
      }
    } finally {
      this.ocupado = false;
      this.aplicando.set(false);
    }
  }

  /** Después de cargar: la pantalla queda lista para otra lista. */
  otraCarga(): void {
    this.resultado.set(null);
  }

  // ── Cargas anteriores ─────────────────────────────────────────────────────────────────────────

  cargarCargas(): void {
    const turno = ++this.turnoCargas;
    this.consultaCargas?.unsubscribe();
    this.cargandoCargas.set(true);
    this.errorCargas.set(null);
    this.consultaCargas = this.api.cargas(this.paginaCargas(), this.porPaginaCargas()).subscribe({
      next: r => {
        if (turno !== this.turnoCargas) return;
        this.cargas.set(r?.items ?? []);
        this.totalCargas.set(Number(r?.total) || 0);
        this.cargandoCargas.set(false);
      },
      error: (e: unknown) => {
        if (turno !== this.turnoCargas) return;
        this.cargas.set([]);
        this.totalCargas.set(0);
        this.cargandoCargas.set(false);
        const error = leerErrorApi(e, 'No se pudieron traer las cargas anteriores. Inténtalo de nuevo.');
        if (error.sinPermiso) this.sinPermiso.set(true);
        else this.errorCargas.set(error);
      },
    });
  }

  paginarCargas(cambio: { pagina: number; porPagina: number }): void {
    this.paginaCargas.set(cambio.pagina);
    this.porPaginaCargas.set(cambio.porPagina);
    this.cargarCargas();
  }

  verCarga(carga: { carga_id: string }): void {
    const turno = ++this.turnoDetalle;
    this.consultaDetalle?.unsubscribe();
    this.cargandoDetalle.set(true);
    this.errorDetalle.set(null);
    this.consultaDetalle = this.api.carga(carga.carga_id).subscribe({
      next: d => {
        if (turno !== this.turnoDetalle) return;
        this.cargandoDetalle.set(false);
        if (!d?.carga_id || !Array.isArray(d.filas)) {
          this.detalle.set(null);
          this.errorDetalle.set(leerErrorApi(null, 'El servidor respondió sin el detalle de la carga. Inténtalo de nuevo.'));
          return;
        }
        this.detalle.set(d);
      },
      error: (e: unknown) => {
        if (turno !== this.turnoDetalle) return;
        this.cargandoDetalle.set(false);
        const error = leerErrorApi(e, 'No se pudo abrir la carga. Inténtalo de nuevo.');
        if (error.sinPermiso) this.sinPermiso.set(true);
        else this.errorDetalle.set(error);
      },
    });
  }

  cerrarDetalle(): void {
    this.turnoDetalle++;
    this.consultaDetalle?.unsubscribe();
    this.detalle.set(null);
    this.errorDetalle.set(null);
    this.cargandoDetalle.set(false);
    if (this.porAnular()?.desde === 'detalle') this.cancelarAnular();
  }

  // ── Anular ────────────────────────────────────────────────────────────────────────────────────

  pedirAnular(carga: { carga_id: string; filas: number | unknown[]; anulada: boolean }, desde: 'lista' | 'detalle'): void {
    if (carga.anulada || this.anulando()) return;
    const filas = Array.isArray(carga.filas) ? carga.filas.length : Number(carga.filas) || 0;
    this.porAnular.set({ carga_id: carga.carga_id, filas, desde });
    this.motivoAnular.set('');
    this.errorAnular.set(null);
    this.avisoAnulada.set(null);
  }

  cancelarAnular(): void {
    if (this.anulando()) return;
    this.porAnular.set(null);
    this.motivoAnular.set('');
    this.errorAnular.set(null);
  }

  async anular(): Promise<void> {
    const objetivo = this.porAnular();
    if (this.ocupado || !objetivo || !this.motivoAnularValido()) return;
    this.ocupado = true;
    this.anulando.set(true);
    this.errorAnular.set(null);
    try {
      const hecha = await firstValueFrom(this.api.anular(objetivo.carga_id, this.motivoAnular().trim()));
      if (!hecha || typeof hecha.carga_id !== 'string') throw new RespuestaInesperada();
      const n = Number(hecha.anuladas) || 0;
      this.avisoAnulada.set(`Se anuló la carga ${hecha.carga_id}: ${n === 1 ? '1 retiro dejó' : `${conMiles(n) || '0'} retiros dejaron`} de valer. `
        + 'En menos de un minuto se ve el cambio en Retirados con saldo.');
      this.porAnular.set(null);
      this.motivoAnular.set('');
      this.refrescarTrasAnular(objetivo.carga_id);
    } catch (e) {
      const error = leerErrorDeEscritura(e, 'No se anuló la carga. Inténtalo de nuevo.');
      if (error.sinPermiso) {
        this.sinPermiso.set(true);
      } else if (error.codigo === 'YA_ANULADA') {
        // No es un fallo: ya estaba anulada (quizá por otra persona). Se cierra y se trae lo último.
        this.porAnular.set(null);
        this.avisoAnulada.set(error.mensaje || `La carga ${objetivo.carga_id} ya estaba anulada.`);
        this.refrescarTrasAnular(objetivo.carga_id);
      } else {
        this.errorAnular.set(error);
      }
    } finally {
      this.ocupado = false;
      this.anulando.set(false);
    }
  }

  private refrescarTrasAnular(cargaId: string): void {
    this.cargarCargas();
    if (this.detalle()?.carga_id === cargaId) this.verCarga({ carga_id: cargaId });
  }

  // ── Internos ──────────────────────────────────────────────────────────────────────────────────

  private tocar(): void {
    this.version.update(v => v + 1);
  }

  private vaciarLista(): void {
    this.turnoArchivo++;
    this.nombreArchivo.set(null);
    this.lecturaArchivo.set(null);
    this.notaArchivo.set(null);
    this.falloArchivo.set(null);
    this.filasTabla.set([]);
    this.captura()?.vaciar();
    this.motivo.set('');
    this.revisada.set(null);
    this.revisionVencida.set(false);
    this.errorRevision.set(null);
    this.tocar();
  }

  private reiniciarAplicar(): void {
    this.errorAplicar.set(null);
    this.aplicacionIncierta.set(false);
    this.resultado.set(null);
  }

  private titulo(e: ErrorApi | null, porDefecto: string): string {
    if (!e) return '';
    if (e.sinConexion) return 'Sin conexión';
    return (e.codigo && TITULOS_DE_ERROR[e.codigo]) || porDefecto;
  }
}

export function esMotivoValido(motivo: string): boolean {
  return motivo.length >= MOTIVO_MINIMO && motivo.length <= MOTIVO_MAXIMO;
}

export function badgeDe(resultado: string): BadgeCelda {
  return RESULTADOS[resultado] ?? { texto: `${String(resultado || 'Sin resultado')}: no se carga`, tono: 'danger' };
}

/** En qué filtro rápido cae una fila. */
export function vistaDe(f: { resultado: string }): Exclude<VistaRevision, 'todas'> | null {
  switch (f.resultado) {
    case 'RETIRAR': return 'retirar';
    case 'YA_RETIRADO': return 'ya';
    case 'INGRESO_POSTERIOR': return 'reingreso';
    case 'NO_EXISTE': return 'no_existe';
    // CEDULA_INVALIDA, FECHA_INVALIDA, FECHA_FUTURA, REPETIDA y cualquier otro rechazo del servidor.
    default: return f.resultado ? 'invalidas' : null;
  }
}

/** «Activa», «Retirada (según nómina)» o «—». */
export function textoDelEstado(f: { estado_actual: string | null; fuente_estado: string | null }): string {
  const estado = f.estado_actual === 'ACTIVO' ? 'Activa' : f.estado_actual === 'RETIRADO' ? 'Retirada' : '';
  if (!estado) return '—';
  const fuente = f.fuente_estado ? FUENTES[f.fuente_estado] ?? String(f.fuente_estado).toLowerCase() : '';
  return fuente ? `${estado} (según ${fuente})` : estado;
}

export function estadoDeCarga(c: { anulada: boolean; vigentes: number; filas: number }): BadgeCelda {
  if (c.anulada) return { texto: 'Anulada', tono: 'neutro' };
  if (Number(c.vigentes) < Number(c.filas)) return { texto: 'Vigente en parte', tono: 'info' };
  return { texto: 'Vigente', tono: 'ok' };
}
