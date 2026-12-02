import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

import { BadgeCelda, ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { isOfflineQueued } from '@/app/core/utils/offline-response';
import { PersonaTesoreriaItem, TesoreriaService } from '../../../../treasury/service/teroreria/tesoreria.service';
import { leerErrorApi } from '../../../autorizaciones/utiles/errores';
import { conMiles, descargarBlob } from '../../../autorizaciones/utiles/formato';
import { CambioCaptura, CapturaPlantilla } from '../../../compartido/plantillas/captura-plantilla';
import { PLANTILLA_ESTADOS } from '../../../compartido/plantillas/catalogo';
import type { FilaPlantilla } from '../../../compartido/plantillas/definicion';
import { HOJAS_DE_AYUDA, generarPlantilla, nombreDeArchivo } from '../../../compartido/plantillas/plantilla-excel';
import { textoDeError } from '../../../compartido/utiles/errores-de-consulta';
import { cedulasDeHoja, otraForma } from './cedulas-de-hoja';

/** Qué pasa (o pasó) con cada fila del archivo. */
export type EstadoFila =
  | 'no_se_entiende' | 'repetida' | 'verificando' | 'error_consulta'
  | 'inactivar' | 'ya_inactiva' | 'no_existe' | 'dos_fichas'
  | 'inactivada' | 'fallo' | 'en_cola' | 'sin_procesar';

export interface FilaEstado {
  /** Número de fila en el Excel. */
  fila: number;
  /** Lo que traía la celda. */
  original: string;
  /** La cédula leída (estricta), o `null` si no se entiende. */
  cedula: string | null;
  /** El documento EXACTO con el que la persona existe en tesorería (con o sin X): a ese va el cambio. */
  documento: string | null;
  nombre: string | null;
  temporal: string | null;
  estado: EstadoFila;
  detalle: string | null;
}

export interface HojaDelArchivo {
  /** Nombre de la hoja que se leyó (la primera). */
  nombre: string;
  /** Cuántas hojas trae el libro. */
  hojas: number;
  filas: unknown[][];
}

const ESTADOS: Record<EstadoFila, BadgeCelda> = {
  verificando: { texto: 'Consultando…', tono: 'info' },
  inactivar: { texto: 'Se inactivará', tono: 'warn' },
  ya_inactiva: { texto: 'Ya inactiva: no se toca', tono: 'neutro' },
  no_existe: { texto: 'No existe: no se envía', tono: 'danger' },
  dos_fichas: { texto: 'Dos fichas: no se envía', tono: 'danger' },
  no_se_entiende: { texto: 'No se entiende: no se envía', tono: 'danger' },
  repetida: { texto: 'Repetida: va una sola vez', tono: 'neutro' },
  error_consulta: { texto: 'No se pudo consultar', tono: 'danger' },
  inactivada: { texto: 'Inactivada', tono: 'ok' },
  fallo: { texto: 'No se inactivó', tono: 'danger' },
  en_cola: { texto: 'En cola (sin red)', tono: 'warn' },
  sin_procesar: { texto: 'Sin procesar', tono: 'neutro' },
};

/** Consultas a la vez al verificar: suficiente para cientos de filas sin cargar al servidor. */
const CONSULTAS_A_LA_VEZ = 4;

/**
 * «Actualizar estados»: marca como INACTIVAS en tesorería a las personas de un Excel con la columna
 * CEDULA. Usa el mismo servicio que la pantalla anterior de cargas masivas
 * (`PATCH /gestion_tesoreria/personas/{cédula}/` con `activo=false`, una petición por persona).
 *
 * Antes de tocar a nadie:
 *  1. La cédula se lee de forma ESTRICTA (`cedulas-de-hoja.ts`): lo que no sea un número de cédula
 *     queda con error y no se envía. La pantalla anterior juntaba los dígitos y podía inactivar a otra persona.
 *  2. Cada cédula se BUSCA en tesorería, con y sin la X inicial, y se enseña el nombre: así se confirma
 *     viendo a quién se va a inactivar. Si existen las dos formas (dos fichas) no se envía ninguna;
 *     si no existe, tampoco; si ya está inactiva, no se toca.
 *  3. Solo después se confirma, y solo van las filas «Se inactivará», con el documento tal como está guardado.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-actualizar-estados',
  standalone: true,
  imports: [MatIconModule, CapturaPlantilla, ...TABLA_ESTANDAR],
  templateUrl: './actualizar-estados.html',
  styleUrls: [
    '../../../../treasury/styles/tesoreria-comun.css',
    '../../../compartido/estilos/estructura.css',
    './actualizar-estados.css',
  ],
})
export class ActualizarEstados {

  private readonly tesoreria = inject(TesoreriaService);

  readonly conMiles = conMiles;
  readonly textoDeError = textoDeError;
  /** Plantilla común (Excel + tabla de la página): una columna CEDULA. */
  readonly plantilla = PLANTILLA_ESTADOS;

  /** De dónde salen las cédulas: un Excel o la tabla de la página. */
  readonly modo = signal<'excel' | 'web'>('excel');
  /** Lo que hay en la tabla de la página (se conserva al cambiar de modo). */
  readonly filasTabla = signal<readonly FilaPlantilla[]>([]);
  readonly cedulasEnTabla = signal(0);

  readonly nombreArchivo = signal<string | null>(null);
  readonly leyendo = signal(false);
  /** Por qué no se pudo usar el archivo, o `null`. */
  readonly problemaArchivo = signal<string | null>(null);
  /** Avisos sobre el archivo que no impiden seguir (p. ej. que solo se leyó la primera hoja). */
  readonly notaArchivo = signal<string | null>(null);
  readonly columnaUsada = signal<string | null>(null);

  readonly filas = signal<FilaEstado[]>([]);
  readonly verificando = signal(false);
  readonly verificadas = signal(0);
  readonly errorVerificacion = signal<string | null>(null);

  readonly confirmando = signal(false);
  readonly procesando = signal(false);
  readonly avance = signal(0);
  readonly terminado = signal(false);
  /** Cuántas personas se mandaron a inactivar en esta carga. */
  readonly totalAProcesar = signal(0);

  readonly porVerificar = computed(() => this.filas().filter(f => f.cedula && f.estado !== 'repetida' && f.estado !== 'no_se_entiende').length);
  readonly porInactivar = computed(() => this.filas().filter(f => f.estado === 'inactivar'));
  readonly cuenta = computed(() => {
    const c: Partial<Record<EstadoFila, number>> = {};
    for (const f of this.filas()) c[f.estado] = (c[f.estado] ?? 0) + 1;
    return c;
  });
  readonly conProblema = computed(() => {
    const c = this.cuenta();
    return (c.no_se_entiende ?? 0) + (c.no_existe ?? 0) + (c.dos_fichas ?? 0) + (c.error_consulta ?? 0);
  });
  readonly porcentajeVerificacion = computed(() => {
    const total = this.porVerificar();
    return total ? Math.round((this.verificadas() / total) * 100) : 0;
  });
  readonly porcentaje = computed(() => {
    const total = this.totalAProcesar();
    return total ? Math.round((this.avance() / total) * 100) : 0;
  });
  readonly puedeConfirmar = computed(() =>
    !this.verificando() && !this.procesando() && !this.terminado() && this.porInactivar().length > 0);
  /** La fila que quedó en la cola sin red, para decir cuál se enviará más tarde. */
  readonly enCola = computed(() => this.filas().find(f => f.estado === 'en_cola') ?? null);

  readonly columnas: ColumnaTabla<FilaEstado>[] = [
    { id: 'fila', header: 'Fila', align: 'right', ancho: '64px', tarjeta: 'meta', valor: f => f.fila },
    { id: 'original', header: 'Cédula en el archivo', tarjeta: 'subtitulo', valor: f => f.original },
    { id: 'nombre', header: 'Persona en tesorería', tarjeta: 'titulo', minAncho: '200px',
      valor: f => f.nombre ?? '', formato: f => f.nombre || '—' },
    { id: 'documento', header: 'Documento en tesorería', prioridad: 2, tarjeta: 'meta',
      valor: f => f.documento ?? '', formato: f => f.documento || '—' },
    { id: 'temporal', header: 'Temporal', prioridad: 3, tarjeta: 'meta', valor: f => f.temporal ?? '', formato: f => f.temporal || '—' },
    { id: 'estado', header: 'Qué pasa', align: 'center', tarjeta: 'badge', minAncho: '170px',
      valor: f => ESTADOS[f.estado].texto, badge: f => ESTADOS[f.estado] },
    { id: 'detalle', header: 'Detalle', tarjeta: 'cuerpo', minAncho: '220px', valor: f => f.detalle ?? '', formato: f => f.detalle || '—' },
  ];

  readonly idFila = (f: FilaEstado) => f.fila;
  readonly claseFila = (f: FilaEstado) =>
    ['no_se_entiende', 'no_existe', 'dos_fichas', 'error_consulta', 'fallo'].includes(f.estado) ? 'te-fila--peligro'
      : f.estado === 'inactivar' || f.estado === 'en_cola' ? 'te-fila--alerta'
      : f.estado === 'inactivada' ? 'te-fila--ok' : '';

  /** Sube con cada archivo: una verificación o una carga de un archivo anterior deja de escribir. */
  private turno = 0;
  private detenido = false;

  constructor() {
    // Salir de la pantalla detiene la verificación y la carga: no siguen inactivando en segundo plano.
    inject(DestroyRef).onDestroy(() => { this.detenido = true; this.turno++; });
  }

  // ── Archivo ───────────────────────────────────────────────────────────────────────────────────

  async elegirArchivo(evento: Event): Promise<void> {
    const entrada = evento.target as HTMLInputElement;
    const archivo = entrada.files?.[0] ?? null;
    entrada.value = '';
    if (!archivo || this.procesando()) return;
    this.soltar();
    const turno = this.turno;
    this.nombreArchivo.set(archivo.name);
    this.leyendo.set(true);
    let hoja: HojaDelArchivo;
    try {
      hoja = await this.leerHoja(archivo);
    } catch {
      if (turno !== this.turno) return;
      this.leyendo.set(false);
      this.problemaArchivo.set('No se pudo leer el archivo. Debe ser un Excel (.xlsx o .xls).');
      return;
    }
    if (turno !== this.turno) return;
    this.leyendo.set(false);
    if (hoja.hojas > 1) {
      this.notaArchivo.set(`El archivo trae ${hoja.hojas} hojas: se leyó solo la primera («${hoja.nombre}»). `
        + 'Si las cédulas están en otra hoja, déjalas en la primera.');
    }
    await this.procesar(hoja.filas, 0);
  }

  /**
   * Las cédulas de la tabla de la página pasan por EXACTAMENTE el mismo camino que las de un Excel
   * (misma lectura estricta, misma búsqueda previa, misma confirmación): se arma la hoja con su título
   * CEDULA y los números de fila son los de la tabla.
   */
  async usarTabla(): Promise<void> {
    if (this.procesando() || this.verificando() || this.leyendo()) return;
    const filas = this.filasTabla();
    this.soltar();
    this.nombreArchivo.set('Tabla de la página');
    await this.procesar([['CEDULA'], ...filas.map(f => [f['cedula'] ?? ''])], 1);
  }

  alCambiarTabla(cambio: CambioCaptura): void {
    this.filasTabla.set(cambio.filas);
    this.cedulasEnTabla.set(cambio.analisis.conDatos);
  }

  cambiarModo(modo: 'excel' | 'web'): void {
    if (modo === this.modo() || this.procesando()) return;
    this.modo.set(modo);
  }

  /** `desfase`: cuánto restar al número de fila de la hoja para que coincida con lo que ve la persona. */
  private async procesar(hoja: unknown[][], desfase: number): Promise<void> {
    const leida = cedulasDeHoja(hoja);
    if (leida.problema) {
      this.problemaArchivo.set(leida.problema);
      return;
    }
    this.columnaUsada.set(leida.columna);
    this.filas.set(leida.filas.map(f => ({
      fila: f.fila - desfase, original: f.original, cedula: f.cedula, documento: null, nombre: null, temporal: null,
      estado: f.problema ? 'no_se_entiende' : f.repetidaDe !== null ? 'repetida' : 'verificando',
      detalle: f.problema ?? (f.repetidaDe !== null ? `Ya está en la fila ${f.repetidaDe - desfase}: se tiene en cuenta una sola vez.` : null),
    })));
    await this.verificar();
  }

  /**
   * Primera hoja de datos del Excel como matriz (la hoja «Instrucciones» de la plantilla nueva no
   * cuenta). La librería solo se carga cuando alguien sube un archivo.
   */
  async leerHoja(archivo: File): Promise<HojaDelArchivo> {
    const XLSX = await import('xlsx');
    const libro = XLSX.read(await archivo.arrayBuffer(), { type: 'array' });
    const datos = libro.SheetNames.filter(n => !HOJAS_DE_AYUDA.includes(n.toUpperCase().trim()));
    const nombre = datos[0] ?? libro.SheetNames[0];
    return {
      nombre,
      hojas: Math.max(1, datos.length),
      filas: XLSX.utils.sheet_to_json<unknown[]>(libro.Sheets[nombre], { header: 1, defval: '' }),
    };
  }

  /** La plantilla nueva (instrucciones, validación, formato de texto en la cédula). Si no carga, la sencilla de antes. */
  async descargarPlantilla(): Promise<void> {
    try {
      this.guardarArchivo(await this.armarPlantilla(), nombreDeArchivo(this.plantilla));
      return;
    } catch {
      // Sigue con la plantilla sencilla.
    }
    const XLSX = await import('xlsx');
    const hoja = XLSX.utils.aoa_to_sheet([['CEDULA']]);
    hoja['!cols'] = [{ wch: 16 }];
    const libro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, hoja, 'Estados');
    const datos = XLSX.write(libro, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
    this.guardarArchivo(
      new Blob([datos], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      'plantilla_estados_inactivos.xlsx');
  }

  /** Envoltura del generador (se reemplaza en las pruebas). */
  armarPlantilla(): Promise<Blob> {
    return generarPlantilla(this.plantilla);
  }

  /** Envoltura de la descarga del navegador (se espía en las pruebas). */
  guardarArchivo(archivo: Blob, nombre: string): void {
    descargarBlob(archivo, nombre);
  }

  soltar(): void {
    this.turno++;
    this.detenido = true;
    this.nombreArchivo.set(null);
    this.problemaArchivo.set(null);
    this.notaArchivo.set(null);
    this.columnaUsada.set(null);
    this.filas.set([]);
    this.verificando.set(false);
    this.verificadas.set(0);
    this.errorVerificacion.set(null);
    this.confirmando.set(false);
    this.procesando.set(false);
    this.avance.set(0);
    this.terminado.set(false);
  }

  // ── Verificar en tesorería ────────────────────────────────────────────────────────────────────

  /** Busca cada cédula en tesorería (con y sin X) para saber a quién corresponde antes de confirmar. */
  async verificar(): Promise<void> {
    const turno = this.turno;
    this.detenido = false;
    this.verificando.set(true);
    this.verificadas.set(0);
    this.errorVerificacion.set(null);
    const pendientes = this.filas().filter(f => f.estado === 'verificando' || f.estado === 'error_consulta').map(f => f.fila);
    this.filas.update(fs => fs.map(f => (f.estado === 'error_consulta' ? { ...f, estado: 'verificando', detalle: null } : f)));

    let siguiente = 0;
    const trabajar = async () => {
      while (siguiente < pendientes.length && !this.detenido && turno === this.turno) {
        const numero = pendientes[siguiente++];
        const fila = this.filas().find(f => f.fila === numero);
        if (fila?.cedula) await this.verificarFila(fila, turno);
        if (turno === this.turno) this.verificadas.update(v => v + 1);
      }
    };
    await Promise.all(Array.from({ length: CONSULTAS_A_LA_VEZ }, trabajar));
    if (turno !== this.turno) return;
    this.verificando.set(false);
  }

  private async verificarFila(fila: FilaEstado, turno: number): Promise<void> {
    const cedula = fila.cedula!;
    let tal: PersonaTesoreriaItem | null;
    let otra: PersonaTesoreriaItem | null;
    try {
      [tal, otra] = await Promise.all([
        this.tesoreria.traerDatosbasePorDocumento(cedula),
        this.tesoreria.traerDatosbasePorDocumento(otraForma(cedula)),
      ]);
    } catch (e) {
      if (turno !== this.turno) return;
      const error = leerErrorApi(e, 'No se pudo consultar a la persona.');
      if (error.sinConexion) {
        // Sin red no tiene sentido seguir: se para y se ofrece reintentar.
        this.detenido = true;
        this.errorVerificacion.set(textoDeError(error));
      }
      this.cambiar(fila.fila, { estado: 'error_consulta', detalle: textoDeError(error) });
      return;
    }
    if (turno !== this.turno) return;
    if (tal && otra) {
      this.cambiar(fila.fila, {
        estado: 'dos_fichas',
        detalle: `En tesorería hay dos fichas: «${tal.numero_documento}» (${tal.nombre || 'sin nombre'}) y «${otra.numero_documento}» `
          + `(${otra.nombre || 'sin nombre'}). No se toca ninguna: hay que unificarlas antes.`,
      });
      return;
    }
    const persona = tal ?? otra;
    if (!persona) {
      this.cambiar(fila.fila, { estado: 'no_existe', detalle: 'No está en tesorería (ni con ni sin X).' });
      return;
    }
    const documento = persona.numero_documento || (tal ? cedula : otraForma(cedula));
    const datos = { documento, nombre: persona.nombre ?? null, temporal: persona.temporal ?? null };
    const nota = tal ? null : `En tesorería está como «${documento}».`;
    if (persona.activo === false) {
      this.cambiar(fila.fila, { ...datos, estado: 'ya_inactiva', detalle: nota ?? 'Ya estaba inactiva: no se envía.' });
    } else {
      this.cambiar(fila.fila, { ...datos, estado: 'inactivar', detalle: nota });
    }
  }

  private cambiar(numero: number, cambios: Partial<FilaEstado>): void {
    this.filas.update(fs => fs.map(f => (f.fila === numero ? { ...f, ...cambios } : f)));
  }

  // ── Inactivar ─────────────────────────────────────────────────────────────────────────────────

  detener(): void {
    this.detenido = true;
  }

  /** Una persona a la vez, como la pantalla anterior: un fallo no arrastra a las demás. */
  async inactivar(): Promise<void> {
    const lista = this.porInactivar();
    if (!this.puedeConfirmar() || !lista.length) return;
    const turno = this.turno;
    this.confirmando.set(false);
    this.procesando.set(true);
    this.detenido = false;
    this.avance.set(0);
    this.totalAProcesar.set(lista.length);

    for (const fila of lista) {
      if (this.detenido || turno !== this.turno) break;
      try {
        const respuesta = await this.tesoreria.actualizarParcial(fila.documento!, { activo: false });
        if (turno !== this.turno) return;
        if (isOfflineQueued(respuesta)) {
          // Sin red el envío quedó en la cola de la aplicación y la respuesta es de mentira: se dice cuál
          // quedó pendiente (se enviará sola al volver la red) y no se sigue con las demás.
          this.cambiar(fila.fila, {
            estado: 'en_cola',
            detalle: 'Sin conexión: este cambio quedó en la cola de envíos pendientes y se enviará solo cuando vuelva la red.',
          });
          this.detenido = true;
        } else {
          this.cambiar(fila.fila, { estado: 'inactivada', detalle: null });
        }
      } catch (e) {
        if (turno !== this.turno) return;
        const error = leerErrorApi(e, 'No se pudo inactivar.');
        this.cambiar(fila.fila, {
          estado: 'fallo',
          detalle: error.estado === 404 && !error.codigo ? 'Ya no está en tesorería.' : textoDeError(error),
        });
        if (error.sinConexion) this.detenido = true;
      }
      this.avance.update(v => v + 1);
    }
    if (turno !== this.turno) return;
    // Lo que no se alcanzó (se detuvo o se fue la red) queda marcado, para no confundirlo con lo hecho.
    this.filas.update(fs => fs.map(f => (f.estado === 'inactivar'
      ? { ...f, estado: 'sin_procesar', detalle: 'No se envió: la carga se detuvo antes.' } : f)));
    this.procesando.set(false);
    this.terminado.set(true);
  }

  etiqueta(estado: EstadoFila): string {
    return ESTADOS[estado].texto;
  }
}
