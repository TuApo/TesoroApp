/**
 * Generación MASIVA de carnets.
 *
 * Arma el mismo carnet que `generate-contracting-documents` (buildCarnetApoyoPdf)
 * pero para varias personas a la vez, aprovechando que la hoja ya trae una
 * grilla de 9: `buildCarnetApoyoLotePdf` llena las 9 celdas por hoja.
 *
 * Reglas:
 *  - Un candidato solo se genera si tiene TODOS los datos del carnet. Si le
 *    falta algo, la fila queda bloqueada y se dice exactamente qué falta.
 *  - Por defecto se preseleccionan solo los que NO tienen carnet generado: la
 *    idea es completar los que faltan, no re-imprimir lo que ya salió.
 *  - Un carnet ya generado se puede volver a marcar a mano para regenerarlo
 *    (uno o varios); queda advertido en la fila.
 *  - "Previsualizar" arma el PDF del lote sin escribir nada en el servidor e
 *    incluye a TODOS los marcados, también a los que les faltan datos (o les
 *    falta todo): salen con los huecos en blanco para ver cómo quedarían. Las
 *    hojas de Apoyo y de Tu Alianza van en un solo PDF para ver todas juntas.
 *  - "Generar" sigue saltándose a quien le falte algo.
 *  - "Generar" sube el carnet de cada persona al gestor documental y marca
 *    `carnet_generado`, además de descargar el lote para imprimir.
 *  - Los datos salen del contrato EN CURSO (`procesoContratoEnCurso`, la regla
 *    del pipeline) y la foto de `/biometria/<cédula>` o del documento 89: ver
 *    `construirFila` y `rutaFoto` (arreglo del 2026-11-11).
 */
import { CommonModule } from '@angular/common';
import { centroDeCostosImpreso } from '../../shared/contrato-campos';
import { ChangeDetectionStrategy, Component, Inject, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom, of } from 'rxjs';
import { catchError, take } from 'rxjs/operators';

import { ColumnaTabla, TABLA_ESTANDAR } from '../../../../../../shared/components/tabla-estandar';

import {
  CarnetAvisoData,
  CarnetAvisoDialogComponent,
  CarnetProgresoDialogComponent,
} from './carnet-dialogs.component';

import { GestionDocumentalService } from '../../service/gestion-documental/gestion-documental.service';
import { RegistroProcesoContratacion } from '../../service/registro-proceso-contratacion/registro-proceso-contratacion';
import { VacantesService } from '../../../vacancies/service/vacantes/vacantes.service';
import { CodigoCentroVacanteService } from '../../service/vacantes/codigo-centro-vacante.service';
import { ArchivosBackendService } from '../../service/archivos/archivos-backend.service';
import { HomeService } from '../../../home/service/home.service';
import { procesoContratoEnCurso } from '../../pages/recruitment-pipeline/contrato.rules';
import {
  CARNETS_POR_HOJA,
  DatosCarnet,
  buildCarnetApoyoLotePdf,
  buildCarnetApoyoPdf,
} from '../generate-contracting-documents/carnet-apoyo-fill';
import {
  ARL_ALIANZA,
  CARNETS_POR_HOJA_ALIANZA,
  CarnetMasivoRow,
  TELEFONO_COORDINADOR_ALIANZA,
  buildCarnetsMasivoPdf,
} from '../generate-contracting-documents/carnet-masivo-fill';
import { CarnetImpresionComponent } from '../generate-contracting-documents/carnet-impresion.component';
import {
  ConfigImpresionCarnet,
  CARNETS_POR_HOJA_MAX,
  FormatoCarnet,
  guardarPorHoja,
  leerImpresion,
  leerPorHoja,
  normalizarPorHoja,
} from '../generate-contracting-documents/carnet-impresion';
import QRCode from 'qrcode';

/** Las dos temporales tienen formato, logo, ARL y coordinador distintos. */
type TemporalCarnet = 'apoyo' | 'alianza';

/** type_id del carnet en el gestor documental. */
const TIPO_DOC_CARNET = 102;

/**
 * Temporal escrita como venga: la vacante dice "TU ALIANZA SAS" / "Apoyo
 * Laboral TS" y el contrato guarda la sigla (`TA` / `AL`).
 */
export function temporalCarnetDe(v: unknown): TemporalCarnet | null {
  const t = String(v ?? '').trim().toUpperCase();
  if (!t) return null;
  if (t === 'TA' || t.includes('ALIANZA')) return 'alianza';
  if (t === 'AL' || t.includes('APOYO')) return 'apoyo';
  return null;
}

/**
 * Cargo del proceso cuando no hay vacante con qué leerlo.
 *
 * Los contratos que llegan del Excel del legacy (IMPORT_EXCEL, la gran mayoría
 * desde nov-2026) no traen publicación: el cargo solo está en `vacante_tipo`,
 * y el import le quitó la barra a "Y/U" ("OPERARIO DE CULTIVO YU OFICIOS
 * VARIOS"). Se repone para que el carnet diga lo que dice el contrato. Hay
 * procesos con el NOMBRE DE UN PASO en ese campo ("Autorizacion de ingreso",
 * "Prueba tecnica"): eso no es un cargo y no se imprime.
 */
export function cargoDelProceso(proc: any): string {
  const pasos = new Set(['AUTORIZACION DE INGRESO', 'PRUEBA TECNICA']);
  for (const v of [proc?.vacante_tipo, proc?.vacante_detalle_cargo]) {
    const s = String(v ?? '').trim();
    if (s && !pasos.has(s.toUpperCase())) return s.replace(/\bY([UO])(?=\s+OFICIOS\b)/gi, 'Y/$1');
  }
  return '';
}

export interface CarnetMasivoDialogData {
  /** Cédulas sugeridas al abrir (p. ej. las de la cola de turnos). */
  cedulas?: string[];
}

interface FilaCarnet {
  cedula: string;
  nombre: string;
  tipoDoc: string | null;
  /** Ya tenía carnet generado antes de esta corrida. */
  yaGenerado: boolean;
  /** Campos obligatorios que faltan; si hay alguno, no se puede generar. */
  faltantes: string[];
  datos: DatosCarnet | null;
  error: string | null;
  /** proceso al que hay que marcarle `carnet_generado`. */
  procesoId: number | null;
  /** Temporal de la vacante: decide formato, logo, ARL y coordinador. */
  temporal: TemporalCarnet;
  /** Apellidos y nombres por separado: el carnet de Alianza los pinta en 2 renglones. */
  apellidos: string;
  nombres: string;
}

@Component({
  selector: 'app-carnet-masivo-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CommonModule, FormsModule, MatDialogModule, MatButtonModule, MatCheckboxModule,
    MatFormFieldModule, MatIconModule, MatInputModule, MatProgressBarModule, MatTooltipModule,
    CarnetImpresionComponent, ...TABLA_ESTANDAR,
  ],
  templateUrl: './carnet-masivo-dialog.component.html',
  styleUrl: './carnet-masivo-dialog.component.css',
})
export class CarnetMasivoDialogComponent {
  private readonly gc = inject(RegistroProcesoContratacion);
  private readonly docsSrv = inject(GestionDocumentalService);
  private readonly vacantesSrv = inject(VacantesService);
  private readonly centrosVacanteSrv = inject(CodigoCentroVacanteService);
  private readonly archivos = inject(ArchivosBackendService);
  private readonly homeSrv = inject(HomeService);
  private readonly dialog = inject(MatDialog);

  /**
   * Lo que devuelve `reporte/candidatos-mini` por cédula (el mismo de Home y del
   * carnet individual del pipeline): respaldo de la foto (documento 89) y del
   * contacto de emergencia. Se pide UNA vez por revisión, para todas las cédulas.
   */
  private miniPorCedula = new Map<string, any>();

  /**
   * Aviso/confirmación. Devuelve true si se confirmó.
   *
   * Reemplaza a SweetAlert dentro de este diálogo: un Swal abierto desde un
   * MatDialog quedaba detrás pese a forzarle target, z-index y orden en el DOM.
   * Con MatDialog el CDK apila por orden de apertura y siempre queda al frente.
   */
  private aviso(data: CarnetAvisoData): Promise<boolean> {
    return firstValueFrom(
      this.dialog.open<CarnetAvisoDialogComponent, CarnetAvisoData, boolean>(
        CarnetAvisoDialogComponent, { data, autoFocus: 'dialog', restoreFocus: false },
      ).afterClosed(),
    ).then(r => r === true);
  }

  /** Progreso bloqueante; el texto se actualiza con `ref.componentInstance`. */
  private abrirProgreso(titulo: string, mensaje: string) {
    const ref = this.dialog.open(CarnetProgresoDialogComponent, {
      disableClose: true, autoFocus: false, restoreFocus: false,
    });
    ref.componentInstance.titulo.set(titulo);
    ref.componentInstance.mensaje.set(mensaje);
    return ref;
  }

  /** Cédulas escritas/pegadas: una por línea, o separadas por coma/espacio. */
  cedulasTexto = '';

  cargando = signal(false);
  generando = signal(false);
  progreso = signal('');
  filas = signal<FilaCarnet[]>([]);
  private readonly marcadas = signal<Set<string>>(new Set<string>());

  /**
   * Carnets por hoja (1..9). Es un dato del puesto —cómo quiere el operador
   * aprovechar el papel—, así que se recuerda igual que el volteo.
   */
  readonly porHoja = signal(leerPorHoja());
  /** Opciones del selector: 1..9, lo que cabe en la grilla sin desbordar. */
  readonly opcionesPorHoja = Array.from({ length: CARNETS_POR_HOJA_MAX }, (_, i) => i + 1);
  /** Celdas de la mini-vista (siempre la grilla 3x3 completa). */
  readonly celdasMiniHoja = Array.from({ length: CARNETS_POR_HOJA_MAX }, (_, i) => i);

  elegirPorHoja(n: number): void {
    const v = normalizarPorHoja(n);
    this.porHoja.set(v);
    guardarPorHoja(v);
  }

  /** Vacantes ya consultadas (varias personas comparten la misma). */
  private readonly vacantesCache = new Map<number, any>();

  readonly total = computed(() => this.filas().length);
  /** Todo lo marcado, completo o no: es lo que entra en la previsualización. */
  readonly aPrevisualizar = computed(() =>
    this.filas().filter(f => this.marcadas().has(f.cedula)),
  );
  /** Lo que de verdad se genera: marcado Y con todos los datos. */
  readonly seleccionadas = computed(() =>
    this.aPrevisualizar().filter(f => this.puedeGenerar(f)),
  );
  /** Marcadas que se ven en la vista previa pero no se van a generar. */
  readonly soloVistaPrevia = computed(() =>
    this.aPrevisualizar().length - this.seleccionadas().length,
  );
  /** Seleccionadas por temporal: cada una arma sus propias hojas. */
  readonly porTemporal = computed(() => this.contarPorTemporal(this.seleccionadas()));
  /** Hojas de la vista previa (incluye a los incompletos). */
  readonly hojasPrevia = computed(() => this.contarHojas(this.contarPorTemporal(this.aPrevisualizar())));
  /**
   * Hojas totales. Se cuentan POR SEPARADO porque los dos formatos no comparten
   * hoja: 5 de Apoyo + 5 de Alianza son 2 hojas, no 1.
   */
  readonly hojas = computed(() => this.contarHojas(this.porTemporal()));

  private contarPorTemporal(filas: FilaCarnet[]): Record<TemporalCarnet, number> {
    return {
      apoyo: filas.filter(f => f.temporal === 'apoyo').length,
      alianza: filas.filter(f => f.temporal === 'alianza').length,
    };
  }

  private contarHojas(t: Record<TemporalCarnet, number>): number {
    // Cada formato acota con SU grilla: hoy ambas son de 9, pero si mañana
    // cambia una, este contador tiene que seguirla sin tocar nada más.
    return Math.ceil(t.apoyo / normalizarPorHoja(this.porHoja(), CARNETS_POR_HOJA))
      + Math.ceil(t.alianza / normalizarPorHoja(this.porHoja(), CARNETS_POR_HOJA_ALIANZA));
  }
  readonly bloqueadas = computed(() => this.filas().filter(f => !this.puedeGenerar(f)).length);
  /**
   * Qué formato(s) se van a imprimir, para el texto del bloque de volteo. Desde
   * 2026-11-06 los dos usan carta vertical, así que el volteo se llama igual.
   */
  readonly formatoImpresion = computed<FormatoCarnet | 'ambos'>(() => {
    const t = this.contarPorTemporal(this.aPrevisualizar());
    if (t.apoyo && t.alianza) return 'ambos';
    return t.alianza ? 'alianza' : 'apoyo';
  });
  readonly regenerando = computed(() =>
    this.seleccionadas().filter(f => f.yaGenerado).length,
  );

  /**
   * Columnas de la tabla estándar. La casilla («Generar») es una columna
   * interactiva propia: marca contra `marcadas` y respeta las filas bloqueadas.
   */
  readonly columnas: ColumnaTabla<FilaCarnet>[] = [
    { id: 'sel', header: 'Generar', interactiva: true, copiable: false, ordenable: false, filtrable: false,
      align: 'center', ancho: '72px', tarjeta: 'meta',
      valor: (f) => (this.estaMarcada(f) ? 'Sí' : 'No') },
    { id: 'documento', header: 'Documento', valor: (f) => f.cedula, tarjeta: 'subtitulo' },
    { id: 'nombre', header: 'Nombre', valor: (f) => f.nombre ?? '', formato: (f) => f.nombre || '—',
      tarjeta: 'titulo', minAncho: '180px' },
    { id: 'temporal', header: 'Temporal', tarjeta: 'badge',
      valor: (f) => (f.temporal === 'alianza' ? 'Tu Alianza' : 'Apoyo') },
    { id: 'carnet', header: 'Carnet', tarjeta: 'badge', prioridad: 2,
      valor: (f) => (f.yaGenerado ? 'Generado' : 'Pendiente') },
    { id: 'estado', header: 'Estado de los datos', tarjeta: 'cuerpo', minAncho: '200px',
      valor: (f) => f.error ?? (f.faltantes.length ? `Falta: ${f.faltantes.join(', ')}` : 'Completo') },
  ];
  readonly idFila = (f: FilaCarnet) => f.cedula;
  /** Las filas con datos incompletos se resaltan (antes `.fila-bloqueada`). */
  readonly claseFila = (f: FilaCarnet) => (this.puedeGenerar(f) ? '' : 'te-fila--alerta');

  constructor(
    public dialogRef: MatDialogRef<CarnetMasivoDialogComponent>,
    @Inject(MAT_DIALOG_DATA) public data: CarnetMasivoDialogData,
  ) {
    const sugeridas = (data?.cedulas ?? []).map(c => String(c).trim()).filter(Boolean);
    if (sugeridas.length) this.cedulasTexto = sugeridas.join('\n');
  }

  /** Una fila es generable solo si no le falta ningún dato del carnet. */
  puedeGenerar(f: FilaCarnet): boolean {
    return !!f.datos && f.faltantes.length === 0 && !f.error;
  }

  estaMarcada(f: FilaCarnet): boolean {
    return this.marcadas().has(f.cedula);
  }

  marcar(f: FilaCarnet, checked: boolean): void {
    const s = new Set(this.marcadas());
    if (checked) s.add(f.cedula); else s.delete(f.cedula);
    this.marcadas.set(s);
  }

  /**
   * Marca todas, también las incompletas: esas entran en la vista previa y
   * `generar()` las salta solas (ver `seleccionadas`).
   */
  marcarTodas(checked: boolean): void {
    this.marcadas.set(
      checked ? new Set(this.filas().map(f => f.cedula)) : new Set<string>(),
    );
  }

  /** Vuelve a marcar solo los pendientes (el estado por defecto), completos o no. */
  soloPendientes(): void {
    this.marcadas.set(
      new Set(this.filas().filter(f => !f.yaGenerado).map(f => f.cedula)),
    );
  }

  /**
   * Datos para pintar la fila en la vista previa. Si no hay datos (candidato no
   * encontrado, sin contrato) se pinta lo poco que se sabe —cédula y nombre— y
   * el resto en blanco: el carnet tiene que verse igual.
   */
  private datosVistaPrevia(f: FilaCarnet): DatosCarnet {
    return f.datos ?? {
      nombreCompleto: f.nombre, cedula: f.cedula, centroCostos: '', cargo: '',
      consecutivo: '', fechaIngreso: '', eps: '', afp: '',
      emergenciaNombre: '', emergenciaTelefono: '',
      telefonoCoordinador: null, logoDataUrl: null, fotoDataUrl: null,
    };
  }

  // ───────── Carga y validación ─────────
  private parsearCedulas(): string[] {
    // OJO con la 'X': es el prefijo de los documentos que NO son cédula de
    // ciudadanía. Un `replace(/\D/g,'')` la borraba, así que pegar
    // 'X1002498616' terminaba buscando al titular CC con ese mismo número y
    // se generaba el carnet de OTRA persona (foto, EPS y datos incluidos).
    const crudas = String(this.cedulasTexto || '')
      .split(/[\s,;]+/)
      .map(c => c.trim().toUpperCase().replace(/[^0-9X]/g, ''))
      // Solo se acepta la X al inicio; en cualquier otra posición es basura.
      .filter(c => /^X?\d+$/.test(c));
    return [...new Set(crudas)];
  }

  async revisar(): Promise<void> {
    const cedulas = this.parsearCedulas();
    if (!cedulas.length) {
      this.aviso({ icono: 'info', titulo: 'Sin cédulas', html: 'Escribe o pega al menos una cédula.' });
      return;
    }

    this.cargando.set(true);
    this.filas.set([]);
    const acumulado: FilaCarnet[] = [];

    try {
      this.progreso.set('Consultando datos del carnet…');
      this.miniPorCedula = await this.cargarMini(cedulas);
      // Secuencial a propósito: son consultas pesadas (candidato completo +
      // vacante) y el backend no tiene por qué recibir 200 a la vez.
      for (let i = 0; i < cedulas.length; i++) {
        this.progreso.set(`Revisando ${i + 1} de ${cedulas.length}…`);
        acumulado.push(await this.construirFila(cedulas[i]));
        this.filas.set([...acumulado]);
      }
      this.soloPendientes();
    } finally {
      this.cargando.set(false);
      this.progreso.set('');
    }
  }

  private async construirFila(cedula: string): Promise<FilaCarnet> {
    const base: FilaCarnet = {
      cedula, nombre: '', tipoDoc: null, yaGenerado: false,
      faltantes: [], datos: null, error: null, procesoId: null,
      temporal: 'apoyo', apellidos: '', nombres: '',
    };

    let cand: any;
    try {
      cand = await firstValueFrom(this.gc.getCandidatoPorDocumento(cedula, true));
    } catch {
      return { ...base, error: 'No se encontró el candidato.' };
    }
    if (!cand?.numero_documento) return { ...base, error: 'No se encontró el candidato.' };

    // El proceso del contrato EN CURSO, con la misma regla del pipeline (header,
    // carnet individual, finalizar). Antes se tomaba "la entrevista más reciente
    // CON publicación": los contratos que entran por el Excel del legacy no
    // traen publicación, así que se saltaba el contrato vigente y se imprimía
    // el de un proceso VIEJO —código, fecha de ingreso, centro de costo y hasta
    // la temporal de un contrato de 2022— y sin EPS ni AFP (11-nov-2026: 581 de
    // los 1.280 contratos activos con ingreso en noviembre).
    const proc = procesoContratoEnCurso(cand);
    const contrato = proc?.contrato ?? null;

    // Apellidos primero, igual que el carnet individual y `carnet_nombre`.
    const nombre = [cand.primer_apellido, cand.segundo_apellido, cand.primer_nombre, cand.segundo_nombre]
      .map((v: any) => String(v ?? '').trim()).filter(Boolean).join(' ');

    if (!contrato) {
      return { ...base, nombre, tipoDoc: cand.tipo_doc ?? null, error: 'No tiene contrato: primero Pago y Transporte.' };
    }

    const vacante = await this.vacante(proc?.publicacion ?? proc?.publicacion_id ?? null);
    const antecedentes: any[] = Array.isArray(proc?.antecedentes) ? proc.antecedentes : [];
    const porNombre = (n: string) =>
      String(antecedentes.find(a => String(a?.nombre ?? '').toUpperCase() === n)?.observacion ?? '').trim();

    const mini = this.miniPorCedula.get(String(cand.numero_documento).trim().toUpperCase()) ?? {};
    const familiares: any[] = Array.isArray(cand?.familiares) ? cand.familiares : [];
    const emerg = familiares.find(f => String(f?.tipo ?? '').toUpperCase().includes('EMERGENCIA')) ?? {};
    const emergNombre = String(emerg?.nombre ?? '').trim() || String(mini?.FAMILIAR_EMERGENCIA_NOMBRE ?? '').trim();
    const emergTel = String(emerg?.telefono ?? '').trim() || String(mini?.FAMILIAR_EMERGENCIA_TELEFONO ?? '').trim();

    // El consecutivo del carnet ES el código de contrato (lo asigna el backend
    // por rango de oficina); carnet_codigo queda de respaldo para los viejos.
    const consecutivo = String(
      contrato.codigo_contrato || proc?.contrato_codigo || contrato.carnet_codigo || '',
    ).trim();

    // "0" / "00" es relleno del legacy (FLORES IPANEMA, sin centro): no es un
    // centro de costo y no se imprime; la fila queda pidiendo el dato.
    const centroImpreso = centroDeCostosImpreso(contrato);
    const centroCostos = /^0+$/.test(centroImpreso) ? '' : centroImpreso;
    // Solo `fecha_ingreso` (el DateField real). `carnet_fecha_ingreso` es texto
    // libre y hacía que el carnet saliera con distinta fecha según desde dónde
    // se generara; ver la misma decisión en generate-contracting-documents.
    const fIng = String(contrato.fecha_ingreso || '').trim();
    const fechaIngreso = /^\d{4}-\d{2}-\d{2}/.test(fIng)
      ? `${fIng.slice(8, 10)}/${fIng.slice(5, 7)}/${fIng.slice(0, 4)}`
      : fIng;

    const datos: DatosCarnet = {
      nombreCompleto: nombre,
      cedula: String(cand.numero_documento),
      centroCostos,
      cargo: String(vacante?.cargo ?? '').trim() || cargoDelProceso(proc),
      consecutivo,
      fechaIngreso,
      eps: porNombre('EPS') || String(contrato?.seleccion_eps ?? '').trim(),
      afp: porNombre('AFP'),
      emergenciaNombre: emergNombre,
      emergenciaTelefono: emergTel,
      // "Contacto Coordinador de la Temporal" = teléfono del gestor del centro
      // de costo de la vacante; sin vacante (contratos del Excel del legacy) se
      // busca por la finca del contrato. Sin él, el carnet cae al fijo.
      telefonoCoordinador: await this.telefonoGestor(vacante ?? (centroCostos ? { finca: centroCostos } : null)),
      logoDataUrl: null,   // se resuelve una sola vez al generar
      // RUTA de la foto; los bytes se bajan con token al armar el PDF.
      fotoDataUrl: await this.rutaFoto(String(cand.numero_documento), mini),
    };

    // La temporal decide FORMATO, logo, ARL y teléfono del coordinador. Manda
    // la de la vacante (la regla de siempre); sin vacante, la del contrato
    // (`AL` / `TA`). Si ninguna la dice, no hay forma de saber si el carnet es
    // de Apoyo o de Tu Alianza: la fila se bloquea y se dice por qué, en vez
    // de asumir Apoyo en silencio.
    const temporal = temporalCarnetDe(vacante?.temporal) ?? temporalCarnetDe(contrato?.temporal);
    const esAlianza = temporal === 'alianza';

    // Todo tiene que estar lleno: si falta algo, esta persona no se genera.
    const faltantes: string[] = [];
    if (!temporal) faltantes.push('temporal (Apoyo / Tu Alianza)');
    if (!datos.nombreCompleto) faltantes.push('nombre');
    if (!datos.consecutivo) faltantes.push('código de contrato');
    if (!datos.centroCostos) faltantes.push('centro de costo');
    if (!datos.cargo) faltantes.push('cargo');
    if (!datos.fechaIngreso) faltantes.push('fecha de ingreso');
    if (!datos.eps) faltantes.push('EPS');
    if (!datos.afp) faltantes.push('AFP');
    if (!datos.emergenciaNombre) faltantes.push('contacto de emergencia');
    if (!datos.emergenciaTelefono) faltantes.push('teléfono de emergencia');
    if (!datos.fotoDataUrl) faltantes.push('foto');

    return {
      cedula: String(cand.numero_documento),
      nombre,
      tipoDoc: cand.tipo_doc ?? null,
      yaGenerado: contrato.carnet_generado === true,
      faltantes,
      datos,
      error: null,
      procesoId: proc?.id ?? null,
      // Si no se pudo determinar, la fila ya quedó bloqueada por `faltantes`;
      // el valor sirve solo para pintar el chip de la tabla.
      temporal: esAlianza ? 'alianza' : 'apoyo',
      apellidos: [cand.primer_apellido, cand.segundo_apellido]
        .map((v: any) => String(v ?? '').trim()).filter(Boolean).join(' '),
      nombres: [cand.primer_nombre, cand.segundo_nombre]
        .map((v: any) => String(v ?? '').trim()).filter(Boolean).join(' '),
    };
  }

  /** `candidatos-mini` de todas las cédulas en UNA consulta; si falla, sin respaldo. */
  private async cargarMini(cedulas: string[]): Promise<Map<string, any>> {
    const out = new Map<string, any>();
    try {
      const resp: any = await firstValueFrom(this.homeSrv.getCandidatosMini(cedulas));
      const items: any[] = Array.isArray(resp) ? resp : (resp?.ITEMS ?? resp?.items ?? []);
      for (const it of items) {
        const ced = String(it?.CEDULA ?? it?.NUMERO_DOCUMENTO ?? '').trim().toUpperCase();
        if (ced) out.set(ced, it);
      }
    } catch (e) {
      console.warn('[carnet masivo] candidatos-mini no respondió; sin respaldo de foto/emergencia', e);
    }
    return out;
  }

  /**
   * Ruta de la foto de la persona.
   *
   * `candidatos/by-document?full=1` NO trae la biometría (llega sin `biometria`),
   * así que leer `cand.biometria.foto` dejaba a TODO el mundo "sin foto": el
   * carnet salía con el recuadro en blanco y la fila quedaba bloqueada. Se usa
   * lo mismo que el carnet individual: `GET /biometria/<cédula>` (resuelve por
   * persona) y, si ahí no hay, la foto del gestor documental (tipo 89) que
   * trae `candidatos-mini`.
   */
  private async rutaFoto(cedula: string, mini: any): Promise<string | null> {
    const bio: any = await firstValueFrom(
      this.gc.getBiometriaPorCedula(cedula).pipe(take(1), catchError(() => of(null))),
    );
    const f = bio?.foto;
    const deBio = String(f?.file_url ?? f?.file ?? f?.current_file?.url ?? '').trim();
    return deBio || String(mini?.DOCUMENTO_89_URL ?? '').trim() || null;
  }

  /**
   * Foto lista para el PDF: JPEG, al derecho y de tamaño razonable.
   *
   * La ruta es del backend y está protegida: un `fetch` suelto la resolvía
   * contra tesoro.tuapo.co (nginx devuelve el index.html) y sin token. Se baja
   * con `ArchivosBackendService` (apiUrl + token). Se endereza como en el
   * carnet individual (EXIF y, si viene apaisada, 90°) y sale como JPEG,
   * que es lo que esperan los dos formatos del carnet.
   */
  private async fotoJpeg(ruta?: string | null): Promise<string | null> {
    if (!ruta) return null;
    const r = await this.archivos.resolverBlob(ruta);
    if (!r?.blob?.size) return null;
    try {
      let bmp: ImageBitmap | null = null;
      try {
        bmp = await createImageBitmap(r.blob, { imageOrientation: 'from-image' });
      } catch {
        bmp = await createImageBitmap(r.blob).catch(() => null);
      }
      if (!bmp) return null;
      const girar = bmp.width > bmp.height;
      const ancho = girar ? bmp.height : bmp.width;
      const alto = girar ? bmp.width : bmp.height;
      // El recuadro del carnet mide ~2-3 cm: 900 px sobran y el PDF de 200 no pesa una tonelada.
      const escala = Math.min(1, 900 / Math.max(ancho, alto));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(ancho * escala));
      c.height = Math.max(1, Math.round(alto * escala));
      const ctx = c.getContext('2d');
      if (!ctx) { bmp.close?.(); return null; }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.scale(escala, escala);
      if (girar) {
        ctx.translate(ancho, 0);
        ctx.rotate(Math.PI / 2);
      }
      ctx.drawImage(bmp, 0, 0);
      bmp.close?.();
      return c.toDataURL('image/jpeg', 0.9);
    } catch (e) {
      console.warn('[carnet masivo] no se pudo preparar la foto', ruta, e);
      return null;
    } finally {
      URL.revokeObjectURL(r.url);
    }
  }

  private async telefonoGestor(vacante: any): Promise<string | null> {
    if (!vacante) return null;
    try {
      const resolver = await firstValueFrom(this.centrosVacanteSrv.resolverTelefonoGestor());
      return resolver(vacante);
    } catch {
      return null;
    }
  }

  private async vacante(id: number | null): Promise<any> {
    if (!id) return null;
    if (this.vacantesCache.has(id)) return this.vacantesCache.get(id);
    const vac = await firstValueFrom(
      this.vacantesSrv.obtenerVacante(id).pipe(take(1), catchError(() => of(null))),
    );
    this.vacantesCache.set(id, vac);
    return vac;
  }

  // ───────── Imágenes ─────────
  private async aDataUrl(url?: string | null): Promise<string | null> {
    if (!url) return null;
    try {
      const resp = await fetch(url);
      if (!resp.ok) return null;
      const buf = await resp.arrayBuffer();
      let bin = '';
      const u8 = new Uint8Array(buf);
      for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
      return `data:image/png;base64,${btoa(bin)}`;
    } catch {
      return null;
    }
  }

  /**
   * Descarga los logos y las fotos una sola vez y devuelve los datos listos.
   *
   * El logo depende de la temporal de CADA fila: antes se usaba `Logo_AL.png`
   * para todo el mundo y a la gente de Tu Alianza le salía el carnet con el
   * logo de Apoyo.
   */
  private async datosConImagenes(filas: FilaCarnet[]): Promise<DatosCarnet[]> {
    const logos: Record<TemporalCarnet, string | null> = {
      apoyo: await this.aDataUrl('logos/Logo_AL.png'),
      alianza: await this.aDataUrl('logos/Logo_TA.png'),
    };
    const out: DatosCarnet[] = [];
    for (const f of filas) {
      const d = this.datosVistaPrevia(f);
      out.push({
        ...d,
        logoDataUrl: logos[f.temporal],
        fotoDataUrl: await this.fotoJpeg(d.fotoDataUrl),
      });
    }
    return out;
  }

  /** Traduce una fila de Apoyo al shape que pinta el carnet de Tu Alianza. */
  private async filaAlianza(fila: FilaCarnet, datos: DatosCarnet): Promise<CarnetMasivoRow> {
    return {
      CEDULA: datos.cedula,
      CODIGO: datos.consecutivo,
      APELLIDOS: fila.apellidos,
      NOMBRES: fila.nombres,
      FECHA_INGRESO: datos.fechaIngreso,
      CENTRO_COSTO: datos.centroCostos,
      FAMILIAR_EMERGENCIA_NOMBRE: datos.emergenciaNombre,
      FAMILIAR_EMERGENCIA_TELEFONO: datos.emergenciaTelefono,
      TELEFONO_COORDINADOR: datos.telefonoCoordinador ?? null,
      fotoDataUrl: datos.fotoDataUrl ?? null,
      // Mismo payload que el QR de la masiva de Home, para que sirva el mismo lector.
      qrDataUrl: await QRCode.toDataURL(`${datos.cedula}|${datos.consecutivo}`, {
        errorCorrectionLevel: 'M', margin: 1, width: 300,
      }).catch(() => null),
    };
  }

  /** Opciones fijas del carnet de Tu Alianza (ARL y coordinador propios). */
  private opcionesAlianza(logoDataUrl: string | null, impresion: ConfigImpresionCarnet) {
    return {
      logoDataUrl,
      telefonoCoordinador: TELEFONO_COORDINADOR_ALIANZA,
      arl: ARL_ALIANZA,
      impresion,
    };
  }

  /**
   * Arma un PDF por temporal. NUNCA se mezclan en la misma hoja: los datos
   * fijos (logo, ARL, teléfono del coordinador) y hasta el formato de la
   * tarjeta son distintos, así que una hoja compartida saldría mal para una de
   * las dos.
   */
  private async lotesPorTemporal(
    filas: FilaCarnet[], datos: DatosCarnet[],
  ): Promise<Array<{ temporal: TemporalCarnet; blob: Blob; cantidad: number }>> {
    const out: Array<{ temporal: TemporalCarnet; blob: Blob; cantidad: number }> = [];
    // Cómo voltea la hoja ESTE puesto: lo eligió el operador en el bloque de
    // impresión y define cómo se dibuja la cara de reversos.
    const impresion = leerImpresion();

    const idxApoyo = filas.map((f, i) => ({ f, i })).filter(x => x.f.temporal === 'apoyo');
    if (idxApoyo.length) {
      out.push({
        temporal: 'apoyo',
        blob: buildCarnetApoyoLotePdf(idxApoyo.map(x => datos[x.i]), impresion, this.porHoja()),
        cantidad: idxApoyo.length,
      });
    }

    const idxAlianza = filas.map((f, i) => ({ f, i })).filter(x => x.f.temporal === 'alianza');
    if (idxAlianza.length) {
      const rows: CarnetMasivoRow[] = [];
      for (const x of idxAlianza) rows.push(await this.filaAlianza(x.f, datos[x.i]));
      out.push({
        temporal: 'alianza',
        blob: buildCarnetsMasivoPdf(rows, {
          ...this.opcionesAlianza(datos[idxAlianza[0].i].logoDataUrl ?? null, impresion),
          porHoja: this.porHoja(),
        }),
        cantidad: idxAlianza.length,
      });
    }

    return out;
  }

  // ───────── Previsualizar / generar ─────────
  /**
   * Abre el PDF en una pestaña nueva de forma confiable.
   *
   * `window.open()` DESPUÉS de un `await` lo bloquea el navegador en silencio:
   * el gesto del usuario ya caducó y lo trata como popup. Por eso la pestaña
   * se abre ANTES de armar el PDF (con la pestaña en blanco) y solo se le
   * cambia la URL cuando el blob está listo.
   *
   * Si aun así viene bloqueada (extensión, política del navegador), se cae a
   * una descarga normal, que nunca se bloquea. Peor es no entregar nada.
   */
  private abrirPdf(ventana: Window | null, blob: Blob, nombre: string): void {
    const url = URL.createObjectURL(blob);
    if (ventana && !ventana.closed) {
      ventana.location.href = url;
    } else {
      const a = document.createElement('a');
      a.href = url;
      a.download = nombre;
      a.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  /**
   * Junta los PDF de cada temporal en uno solo. Las hojas de Apoyo son
   * verticales igual que las de Tu Alianza (desde 2026-11-06).
   */
  private async unirPdfs(blobs: Blob[]): Promise<Blob> {
    if (blobs.length === 1) return blobs[0];
    const { PDFDocument } = await import('pdf-lib');
    const salida = await PDFDocument.create();
    for (const b of blobs) {
      const origen = await PDFDocument.load(await b.arrayBuffer());
      const paginas = await salida.copyPages(origen, origen.getPageIndices());
      paginas.forEach(p => salida.addPage(p));
    }
    const bytes = await salida.save();
    return new Blob([bytes as BlobPart], { type: 'application/pdf' });
  }

  /**
   * Siempre previsualiza lo marcado, aunque a alguien le falten datos o le
   * falte todo: se pinta con los huecos en blanco. Todas las hojas, de las dos
   * temporales, salen en un solo PDF.
   */
  async previsualizar(): Promise<void> {
    const sel = this.aPrevisualizar();
    if (!sel.length) {
      this.aviso({ icono: 'info', titulo: 'Nada seleccionado', html: 'Marca al menos una persona.' });
      return;
    }
    // Antes de cualquier await: si no, el navegador bloquea el popup.
    const ventana = window.open('', '_blank');
    this.generando.set(true);
    this.progreso.set('Armando previsualización…');
    const progreso = this.abrirProgreso(
      'Armando previsualización…', `Procesando ${sel.length} carnet(s)…`);
    try {
      const datos = await this.datosConImagenes(sel);
      const lotes = await this.lotesPorTemporal(sel, datos);
      const todo = await this.unirPdfs(lotes.map(l => l.blob));
      progreso.close();
      this.abrirPdf(ventana, todo, 'carnets_previsualizacion.pdf');
    } catch (e) {
      console.error('[carnet masivo] previsualizar', e);
      ventana?.close();
      progreso.close();
      this.aviso({ icono: 'error', titulo: 'Error', html: 'No se pudo armar la previsualización.' });
    } finally {
      this.generando.set(false);
      this.progreso.set('');
    }
  }

  async generar(): Promise<void> {
    const sel = this.seleccionadas();
    if (!sel.length) {
      this.aviso({ icono: 'info', titulo: 'Nada seleccionado', html: 'Marca al menos una persona con todos los datos completos.' });
      return;
    }

    const regen = sel.filter(f => f.yaGenerado).length;
    const confirmado = await this.aviso({
      icono: 'question',
      titulo: `Generar ${sel.length} carnet(s)`,
      html: `Se imprimirán en <b>${this.hojas()}</b> hoja(s), `
        + `<b>${this.porHoja()}</b> por hoja.`
        + `<br><small>Apoyo: <b>${this.porTemporal().apoyo}</b> · `
        + `Tu Alianza: <b>${this.porTemporal().alianza}</b> — salen en PDF aparte, `
        + `no se mezclan en la misma hoja.</small>`
        + (regen ? `<br><br><b>${regen}</b> ya tenían carnet y se van a REGENERAR.` : '')
        + (this.soloVistaPrevia()
          ? `<br><br><b>${this.soloVistaPrevia()}</b> marcado(s) con datos incompletos NO se generan.`
          : ''),
      textoConfirmar: 'Generar',
      textoCancelar: 'Cancelar',
    });
    if (!confirmado) return;

    // Se abre YA, antes de armar nada: pasado el await el navegador bloquea el
    // popup. `abrirPdf` cae a descarga si aun asi viene bloqueada.
    const ventana = window.open('', '_blank');

    this.generando.set(true);
    const fallidas: string[] = [];
    const noParametrizadas: string[] = [];
    let progreso: ReturnType<typeof this.abrirProgreso> | null = null;
    try {
      this.progreso.set('Armando los carnets…');
      progreso = this.abrirProgreso('Generando carnets…', 'Armando los PDF…');
      const datos = await this.datosConImagenes(sel);

      // 1) Un lote por temporal: hojas de Apoyo aparte de las de Tu Alianza.
      const lotes = await this.lotesPorTemporal(sel, datos);
      lotes.forEach((l, i) => this.abrirPdf(
        i === 0 ? ventana : null, l.blob,
        `carnets_lote_${l.temporal}_${l.cantidad}.pdf`,
      ));

      // 2) El carnet individual de cada quien al gestor documental + la marca.
      for (let i = 0; i < sel.length; i++) {
        const fila = sel[i];
        this.progreso.set(`Guardando ${i + 1} de ${sel.length} (${fila.cedula})…`);
        progreso?.componentInstance.mensaje.set(
          `Guardando <b>${i + 1}</b> de <b>${sel.length}</b><br>${fila.cedula}`);
        try {
          // Cada quien se guarda con el formato de SU temporal. Esta copia va al
          // gestor documental (siempre en la primera celda) con el mismo volteo
          // del lote, para que reimprimirla desde ahí salga igual de pareja.
          const individual = fila.temporal === 'alianza'
            ? buildCarnetsMasivoPdf(
              [await this.filaAlianza(fila, datos[i])],
              { ...this.opcionesAlianza(datos[i].logoDataUrl ?? null, leerImpresion()), posicion: 1 },
            )
            : buildCarnetApoyoPdf(datos[i], 0, leerImpresion());
          const archivo = new File([individual], `carnet_${fila.cedula}.pdf`, { type: 'application/pdf' });
          await firstValueFrom(this.docsSrv.guardarDocumento(
            `carnet_${fila.cedula}.pdf`, fila.cedula, TIPO_DOC_CARNET, archivo,
            datos[i].consecutivo || undefined, fila.tipoDoc ?? undefined,
            // El carné es de nivel CONTRATO: con el proceso de la fila queda en el
            // expediente de ESE vínculo y no reemplaza el carné de uno anterior.
            fila.procesoId ?? null,
          ));
          await firstValueFrom(this.gc.updateProcesoByDocumento({
            numero_documento: fila.cedula,
            // La fila ya resolvió SU proceso: sin esto el backend toma "la
            // última entrevista" y con cédula duplicada (CC vs C.C) o un turno
            // nuevo la marca podía sellarse en el proceso equivocado.
            proceso_id: fila.procesoId ?? undefined,
            contrato: {
              carnet_generado: true,
              carnet_codigo: datos[i].consecutivo,
              carnet_centro_costo: datos[i].centroCostos,
            },
          } as any, 'PATCH'));
        } catch (e) {
          console.error('[carnet masivo] falló', fila.cedula, e);
          fallidas.push(fila.cedula);
          // 409 = el carné no está chuleado para la requisición de esa persona.
          if ((e as { status?: number })?.status === 409) noParametrizadas.push(fila.cedula);
        }
      }

      // Refleja el nuevo estado sin volver a consultar todo.
      const okSet = new Set(sel.map(f => f.cedula).filter(c => !fallidas.includes(c)));
      this.filas.set(this.filas().map(f => (okSet.has(f.cedula) ? { ...f, yaGenerado: true } : f)));
      this.soloPendientes();
      this.cambios = true;

      progreso?.close();
      progreso = null;
      await this.aviso({
        icono: fallidas.length ? 'warning' : 'success',
        titulo: fallidas.length ? 'Generado con errores' : 'Carnets generados',
        html: `Se generaron <b>${sel.length - fallidas.length}</b> de ${sel.length}.`
          + (fallidas.length ? `<br><br>No se pudieron guardar: ${fallidas.join(', ')}` : '')
          + (noParametrizadas.length ? `<br><br>El carné no está parametrizado para la requisición de: ${noParametrizadas.join(', ')}` : ''),
      });
    } catch (e: any) {
      // Sin este catch, un fallo armando los lotes quedaba como unhandled
      // rejection: la pestaña en blanco pre-abierta se quedaba huérfana y el
      // usuario no veía ningún aviso (previsualizar() sí lo tenía).
      try { ventana?.close(); } catch { /* ya cerrada */ }
      console.error('[carnet masivo] generar() falló:', e);
      await this.aviso({
        icono: 'error',
        titulo: 'No se pudieron generar los carnets',
        html: 'Ocurrió un error armando los PDF. Intenta de nuevo; si sigue igual, avisa a sistemas.',
      });
    } finally {
      // Si algo revienta a mitad, el loader no puede quedarse abierto para
      // siempre bloqueando el diálogo.
      progreso?.close();
      this.generando.set(false);
      this.progreso.set('');
    }
  }

  /** Para que el pipeline sepa si debe refrescar al cerrar. */
  cambios = false;

  cerrar(): void {
    this.dialogRef.close(this.cambios);
  }
}
