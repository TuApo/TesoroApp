import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { Subscription } from 'rxjs';

import { BadgeCelda, ColumnaTabla, OrdenTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { ErrorApi, leerErrorApi } from '../autorizaciones/utiles/errores';
import { conMiles, descargarBlob, fechaCorta, fechaHora, pesos } from '../autorizaciones/utiles/formato';
import { CampoFecha } from '../compartido/campo-fecha/campo-fecha';
import { SoloAdministra } from '../compartido/solo-administra/solo-administra';
import { bajarArchivo } from '../compartido/utiles/descargas';
import { textoDeError } from '../compartido/utiles/errores-de-consulta';
import { esDia } from '../compartido/utiles/rangos';
import {
  AccionSimulada, ActivosApi, FilaSimulada, FiltrosFilasSimuladas, ResumenSimulacion, Simulacion,
} from './servicios/activos-api';

/** Cada diferencia, dicha como lo que ES (un hallazgo), no como una orden. */
const DIFERENCIAS: Record<AccionSimulada, { corto: string; largo: string; tono: BadgeCelda['tono'] }> = {
  INACTIVAR: { corto: 'Ya no en contratación', largo: 'Activas en tesorería y ya no en contratación', tono: 'warn' },
  ACTIVAR: { corto: 'Inactiva en tesorería', largo: 'Inactivas en tesorería y activas en contratación', tono: 'info' },
  CREAR: { corto: 'No existe en tesorería', largo: 'Activas en contratación que no existen en tesorería', tono: 'violet' },
  SIN_CAMBIO: { corto: 'Coincide', largo: 'Coinciden: activas en los dos lados', tono: 'ok' },
};

const ORDEN_ACCIONES: AccionSimulada[] = ['INACTIVAR', 'ACTIVAR', 'CREAR', 'SIN_CAMBIO'];
const ESPERA_TEXTO_MS = 400;

interface Hallazgo {
  accion: AccionSimulada;
  titulo: string;
  cantidad: number;
  nota: string;
  clase: string;
}

/**
 * Personal activo desde contratación (requisito T-ACTIVOS), SOLO SIMULACIÓN.
 *
 * Compara a quién tiene contratación como activo con a quién tiene tesorería y enseña las
 * diferencias. No activa, inactiva ni crea a nadie: el servidor no tiene con qué hacerlo (no
 * existe un endpoint de aplicar) y esta pantalla tampoco lo ofrece.
 *
 * Las cifras se leen como un DIAGNÓSTICO del dato: hoy contratación casi no registra retiros,
 * así que «activar» y «crear» salen enormes. La pantalla lo dice con esas palabras para que nadie
 * las tome por una lista de trabajo.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-personal-activo',
  standalone: true,
  imports: [CampoFecha, MatIconModule, SoloAdministra, ...TABLA_ESTANDAR],
  templateUrl: './personal-activo.html',
  styleUrls: [
    '../../treasury/styles/tesoreria-comun.css',
    '../compartido/estilos/estructura.css',
    './personal-activo.css',
  ],
})
export class PersonalActivo {

  private readonly api = inject(ActivosApi);

  readonly conMiles = conMiles;
  readonly fechaHora = fechaHora;
  readonly fechaCorta = fechaCorta;
  readonly textoDeError = textoDeError;

  // ── Simulaciones ──────────────────────────────────────────────────────────────────────────────
  readonly simulaciones = signal<Simulacion[]>([]);
  readonly simulacion = signal<Simulacion | null>(null);
  readonly cargandoLista = signal(true);
  readonly errorLista = signal<ErrorApi | null>(null);
  readonly sinPermiso = signal(false);

  readonly generando = signal(false);
  readonly errorGenerar = signal<ErrorApi | null>(null);
  /** Algo que contar tras pedir una simulación y que no es un error (ya había una reciente…). */
  readonly avisoGenerar = signal<string | null>(null);

  readonly hallazgos = computed<Hallazgo[]>(() => {
    const r = this.simulacion()?.resumen;
    return r ? hallazgosDe(r) : [];
  });

  /**
   * Contratación marca como activas a muchas más personas de las que tesorería tiene activas: las
   * cifras de «activar» y «crear» hablan de la calidad de ese dato, no de trabajo por hacer.
   */
  readonly datoPocoFiable = computed(() => {
    const r = this.simulacion()?.resumen;
    return !!r && Number(r.activar) + Number(r.crear) > Number(r.activos_tesoreria);
  });

  // ── Filas de la simulación elegida ────────────────────────────────────────────────────────────
  readonly accion = signal<AccionSimulada>('INACTIVAR');
  readonly texto = signal('');
  readonly conDeuda = signal(false);
  readonly ingresoDesde = signal('');
  readonly orden = signal<string | null>(null);

  readonly filas = signal<FilaSimulada[]>([]);
  readonly total = signal(0);
  readonly pagina = signal(0);
  readonly porPagina = signal(50);
  readonly cargandoFilas = signal(false);
  readonly errorFilas = signal<ErrorApi | null>(null);
  readonly vigentes = signal<FiltrosFilasSimuladas>({});

  readonly descargando = signal(false);
  readonly errorDescarga = signal<ErrorApi | null>(null);

  readonly tituloDeLaVista = computed(() => DIFERENCIAS[this.accion()].largo);
  readonly hayDetalle = computed(() => this.simulacion()?.detalle_disponible !== false);
  readonly puedeDescargar = computed(() => !this.descargando() && !this.cargandoFilas() && this.total() > 0);

  /** Los `id` ordenables son las claves por las que ordena el servidor. */
  readonly columnas: ColumnaTabla<FilaSimulada>[] = [
    { id: 'numero_documento', header: 'Cédula', tarjeta: 'subtitulo', valor: f => f.numero_documento },
    { id: 'nombre', header: 'Nombre', tarjeta: 'titulo', minAncho: '200px', valor: f => f.nombre ?? '', formato: f => f.nombre || 'Sin nombre' },
    { id: 'accion', header: 'Diferencia', tarjeta: 'badge', valor: f => diferenciaDe(f).corto,
      badge: f => ({ texto: diferenciaDe(f).corto, tono: diferenciaDe(f).tono }) },
    { id: 'motivo', header: 'Por qué', tarjeta: 'cuerpo', minAncho: '240px', valor: f => f.motivo ?? '', formato: f => f.motivo || '—' },
    { id: 'fecha_ingreso', header: 'Ingreso (contrato)', tarjeta: 'meta',
      valor: f => f.contrato?.fecha_ingreso ?? '', formato: f => fechaCorta(f.contrato?.fecha_ingreso) || '—' },
    { id: 'fecha_retiro', header: 'Retiro (contrato)', tarjeta: 'meta',
      valor: f => f.contrato?.fecha_retiro ?? '', formato: f => fechaCorta(f.contrato?.fecha_retiro) || '—' },
    { id: 'empresa_usuaria', header: 'Usuaria (contrato)', prioridad: 2, tarjeta: 'meta',
      valor: f => f.contrato?.empresa_usuaria ?? '', formato: f => f.contrato?.empresa_usuaria || '—' },
    { id: 'temporal_contrato', header: 'Temporal (contrato)', ordenable: false, prioridad: 3, tarjeta: 'meta',
      valor: f => f.contrato?.temporal ?? '', formato: f => f.contrato?.temporal || '—' },
    { id: 'tesoreria', header: 'En tesorería', ordenable: false, prioridad: 2, tarjeta: 'meta', valor: f => estadoEnTesoreria(f) },
    { id: 'deuda_total', header: 'Deuda en tesorería', align: 'right', prioridad: 2, tarjeta: 'meta',
      valor: f => f.tesoreria?.deuda_total ?? null, formato: f => (f.tesoreria?.existe ? pesos(f.tesoreria.deuda_total) : '—'),
      copiaTexto: f => String(f.tesoreria?.deuda_total ?? '') },
  ];

  readonly idFila = (f: FilaSimulada, indice: number) => `${f.numero_documento}-${indice}`;

  private consultaLista: Subscription | null = null;
  private consultaFilas: Subscription | null = null;
  private turnoFilas = 0;
  private temporizador: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.cargarLista();
    inject(DestroyRef).onDestroy(() => {
      this.consultaLista?.unsubscribe();
      this.consultaFilas?.unsubscribe();
      if (this.temporizador) clearTimeout(this.temporizador);
    });
  }

  // ── Simulaciones ──────────────────────────────────────────────────────────────────────────────

  /** Trae las últimas simulaciones y deja elegida `preferida` (o la más reciente). */
  cargarLista(preferida: number | null = null): void {
    this.consultaLista?.unsubscribe();
    this.cargandoLista.set(true);
    this.errorLista.set(null);
    this.consultaLista = this.api.simulaciones(0, 10).subscribe({
      next: r => {
        const lista = r?.items ?? [];
        this.simulaciones.set(lista);
        this.cargandoLista.set(false);
        const actual = preferida ?? this.simulacion()?.id ?? null;
        this.elegir(lista.find(s => s.id === actual) ?? lista[0] ?? null);
      },
      error: (e: unknown) => {
        this.cargandoLista.set(false);
        const error = leerErrorApi(e, 'No se pudieron cargar las simulaciones. Inténtalo de nuevo.');
        if (error.sinPermiso) this.sinPermiso.set(true);
        else this.errorLista.set(error);
      },
    });
  }

  elegirPorId(id: string): void {
    this.elegir(this.simulaciones().find(s => String(s.id) === id) ?? null);
  }

  private elegir(simulacion: Simulacion | null): void {
    const cambia = simulacion?.id !== this.simulacion()?.id;
    this.simulacion.set(simulacion);
    if (!simulacion) {
      this.filas.set([]);
      this.total.set(0);
      return;
    }
    if (cambia) this.pagina.set(0);
    this.cargarFilas();
  }

  /** Pide una simulación nueva. Solo guarda la foto de la comparación: no cambia a ninguna persona. */
  generar(): void {
    if (this.generando()) return;
    this.generando.set(true);
    this.errorGenerar.set(null);
    this.avisoGenerar.set(null);
    this.api.generar().subscribe({
      next: nueva => {
        this.generando.set(false);
        this.avisoGenerar.set('Simulación generada. No se cambió a ninguna persona.');
        this.cargarLista(nueva?.id ?? null);
      },
      error: (e: unknown) => {
        this.generando.set(false);
        const error = leerErrorApi(e, 'No se pudo generar la simulación. Inténtalo de nuevo.');
        if (error.sinPermiso) { this.sinPermiso.set(true); return; }
        if (error.codigo === 'SIMULACION_RECIENTE') {
          // No es un fallo: la foto no cambia en minutos. Se enseña la que ya hay.
          this.avisoGenerar.set(`${error.mensaje} Se muestra esa.`);
          this.cargarLista(Number(error.datos?.['id']) || null);
          return;
        }
        if (error.codigo === 'SIMULACION_EN_CURSO') {
          this.avisoGenerar.set('Ya se está generando una simulación. Espera un momento y pulsa «Actualizar lista».');
          return;
        }
        if (!error.codigo && (error.estado === 0 || [502, 503, 504].includes(error.estado))) {
          // Generarla tarda: si la respuesta no llegó, lo más probable es que el servidor siga en ello.
          this.avisoGenerar.set(
            'La respuesta tardó más de lo que espera la conexión. La simulación puede estar terminando de generarse: '
            + 'pulsa «Actualizar lista» en un momento antes de pedir otra.');
          return;
        }
        this.errorGenerar.set(error);
      },
    });
  }

  // ── Filas ─────────────────────────────────────────────────────────────────────────────────────

  verAccion(accion: AccionSimulada): void {
    this.accion.set(accion);
    this.aplicar();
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

  alternarConDeuda(): void {
    this.conDeuda.update(v => !v);
    this.aplicar();
  }

  ponerIngresoDesde(valor: string): void {
    this.ingresoDesde.set(valor);
    this.aplicar();
  }

  aplicar(): void {
    if (this.temporizador) { clearTimeout(this.temporizador); this.temporizador = null; }
    this.pagina.set(0);
    this.cargarFilas();
  }

  cargarFilas(): void {
    const simulacion = this.simulacion();
    if (!simulacion) return;
    const turno = ++this.turnoFilas;
    this.consultaFilas?.unsubscribe();
    this.errorFilas.set(null);
    if (simulacion.detalle_disponible === false) {
      // De las simulaciones viejas solo queda el resumen: no hay filas que pedir.
      this.filas.set([]);
      this.total.set(0);
      this.cargandoFilas.set(false);
      return;
    }
    const filtros: FiltrosFilasSimuladas = {
      accion: this.accion(),
      q: this.texto().trim() || null,
      con_deuda: this.conDeuda() ? true : null,
      ingreso_desde: esDia(this.ingresoDesde()) ? this.ingresoDesde() : null,
      orden: this.orden(),
    };
    this.cargandoFilas.set(true);
    this.consultaFilas = this.api.filas(simulacion.id, filtros, this.pagina(), this.porPagina()).subscribe({
      next: r => {
        if (turno !== this.turnoFilas) return;
        this.vigentes.set(filtros);
        this.filas.set(r?.items ?? []);
        this.total.set(Number(r?.total) || 0);
        this.cargandoFilas.set(false);
      },
      error: (e: unknown) => {
        if (turno !== this.turnoFilas) return;
        const error = leerErrorApi(e, 'No se pudieron cargar las personas de la simulación. Inténtalo de nuevo.');
        if (error.codigo === 'ORDEN_INVALIDO' && this.orden()) {
          this.orden.set(null);
          this.cargarFilas();
          return;
        }
        this.filas.set([]);
        this.total.set(0);
        this.cargandoFilas.set(false);
        if (error.sinPermiso) this.sinPermiso.set(true);
        else this.errorFilas.set(error);
      },
    });
  }

  paginar(cambio: { pagina: number; porPagina: number }): void {
    this.pagina.set(cambio.pagina);
    this.porPagina.set(cambio.porPagina);
    this.cargarFilas();
  }

  ordenar(orden: OrdenTabla | null): void {
    this.orden.set(orden ? `${orden.columna},${orden.direccion}` : null);
    this.pagina.set(0);
    this.cargarFilas();
  }

  async descargarExcel(): Promise<void> {
    const simulacion = this.simulacion();
    if (!simulacion || !this.puedeDescargar()) return;
    this.descargando.set(true);
    this.errorDescarga.set(null);
    const error = await bajarArchivo(
      this.api.excel(simulacion.id, this.vigentes()),
      `simulacion_activos_${simulacion.id}_${String(this.vigentes().accion ?? 'todas').toLowerCase()}.xlsx`,
      (a, n) => this.guardarArchivo(a, n), 'No se pudo descargar el Excel. Inténtalo de nuevo.');
    this.descargando.set(false);
    this.errorDescarga.set(error);
  }

  /** Envoltura de la descarga del navegador (se espía en las pruebas). */
  guardarArchivo(archivo: Blob, nombre: string): void {
    descargarBlob(archivo, nombre);
  }

  etiquetaDeSimulacion(s: Simulacion): string {
    return `N.º ${s.id} · ${fechaHora(s.generado_en) || 'sin fecha'}${s.generado_por ? ' · ' + s.generado_por : ''}`;
  }
}

function diferenciaDe(f: FilaSimulada) {
  return DIFERENCIAS[f.accion as AccionSimulada] ?? { corto: String(f.accion ?? ''), largo: String(f.accion ?? ''), tono: 'neutro' as const };
}

function estadoEnTesoreria(f: FilaSimulada): string {
  if (!f.tesoreria?.existe) return 'No existe';
  return f.tesoreria.activo ? 'Activa' : 'Inactiva';
}

/** El resumen de una simulación como hallazgos, en el orden en que conviene leerlos. */
export function hallazgosDe(r: ResumenSimulacion): Hallazgo[] {
  const dias = Number(r.dias_ingreso_reciente) || 0;
  const reciente = (n: number | null | undefined) =>
    dias > 0 && n !== null && n !== undefined ? ` · ${conMiles(n) || '0'} con ingreso en los últimos ${dias} días` : '';
  const sinContrato = Number(r.activos_sin_contrato) || 0;
  return ORDEN_ACCIONES.map(accion => {
    switch (accion) {
      case 'INACTIVAR':
        return { accion, titulo: DIFERENCIAS.INACTIVAR.largo, cantidad: Number(r.inactivar) || 0, clase: Number(r.inactivar) ? 'aviso' : '',
          nota: `${conMiles(r.inactivar_con_deuda) || '0'} de ellas con deuda` };
      case 'ACTIVAR':
        return { accion, titulo: DIFERENCIAS.ACTIVAR.largo, cantidad: Number(r.activar) || 0, clase: '',
          nota: `Diagnóstico del dato de contratación${reciente(r.activar_ingreso_reciente)}` };
      case 'CREAR':
        return { accion, titulo: DIFERENCIAS.CREAR.largo, cantidad: Number(r.crear) || 0, clase: '',
          nota: `Diagnóstico del dato de contratación${reciente(r.crear_ingreso_reciente)}` };
      default:
        return { accion, titulo: DIFERENCIAS.SIN_CAMBIO.largo, cantidad: Number(r.sin_cambio) || 0, clase: 'buena',
          nota: sinContrato > 0 ? `Incluye ${conMiles(sinContrato)} activas en tesorería sin contrato (no se cambian; conviene revisarlas)` : 'Nada que revisar' };
    }
  });
}
