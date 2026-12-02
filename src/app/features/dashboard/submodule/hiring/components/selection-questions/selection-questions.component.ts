import {  Component, DestroyRef, effect, inject, input, output , ChangeDetectionStrategy, ChangeDetectorRef, OnDestroy, untracked } from '@angular/core';
import { FormBuilder, FormGroup, Validators } from '@angular/forms';
import { firstValueFrom, merge, startWith } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import Swal from 'sweetalert2';
import { mensajeDeErrorLog } from '@/app/shared/utils/mensaje-error';
import { ElectronWindowService } from '@/app/core/services/electron-window.service';

import { SharedModule } from '@/app/shared/shared.module';
import { MatTabsModule } from '@angular/material/tabs';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatNativeDateModule } from '@angular/material/core';

import { GestionDocumentalService } from '../../service/gestion-documental/gestion-documental.service';
import { UtilityServiceService } from '@/app/shared/services/utilityService/utility-service.service';
import { RegistroProcesoContratacion } from '../../service/registro-proceso-contratacion/registro-proceso-contratacion';
import type { AntecedentesPayload } from '../../service/registro-proceso-contratacion/registro-proceso-contratacion';
import { RobotsService } from '../../service/robots/robots.service';
import { ArchivosBackendService } from '../../service/archivos/archivos-backend.service';
import { MiniaturaPdfComponent } from '../miniatura-pdf/miniatura-pdf.component';
import type { EstadoColaAntecedentes, ResultadosAntecedentes } from '../../service/robots/robots.service';
import {
  cursoDeDocumentos, esPosteriorALaFirma, filtroOtroContrato, msDeFecha, procesoDeAntecedentes, SelloFirma,
} from '../../pages/recruitment-pipeline/contrato.rules';
import { PipelineNavService } from '../../service/pipeline-nav/pipeline-nav.service';
import { avanceDeForm } from '../../shared/progreso.util';
import { AutoGuardado, GuardadoIncompleto } from '../../shared/auto-guardado';
import { AutoGuardadoEstadoComponent } from '../auto-guardado-estado/auto-guardado-estado.component';
import { SaludAdres, detalleExcepcion, observacionExcepcionAdres, saludAdresDe } from '../../shared/salud-adres.util';

/* ===================== Tipos ===================== */
type UploadedFileInfo = {
  file?: File | string;
  fileName?: string;
  updatedAt?: number | string;
  updatedAtLabel?: string;
  changed?: boolean;
  loading?: boolean;
  error?: string | null;
};

type DocKey =
  | 'eps' | 'afp' | 'policivos' | 'procuraduria' | 'contraloria'
  | 'ramaJudicial' | 'medidasCorrectivas' | 'sisben' | 'ofac'
  | 'figuraHumana' | 'pensionSemanas';

type ListSource = 'epsList' | 'afpList' | 'categoriasSisben' | 'medidasCorrectivas';
type FieldType = 'estado' | 'list' | 'number';

interface FieldDef {
  key: DocKey;
  label: string;
  type: FieldType;
  optionSource?: ListSource;
  placeholder?: string;
  control?: string;
  /** Sin una selección en este campo no se deja guardar. */
  required?: boolean;
}

/**
 * PDF adjuntado en la UI y todavía no subido al backend.
 *
 * Se captura como snapshot ANTES de cualquier `await`, porque el effect() del
 * candidato llama resetUploadedFilesAsNew() y borra los File pendientes.
 */
interface PendienteUpload {
  key: DocKey;
  file: File;
  fileName: string;
  typeId: number;
}

/* ===== Cola de antecedentes (viene del backend) ===== */
type ColaKey =
  | 'adress'
  | 'policivo'
  | 'ofac'
  | 'contraloria'
  | 'sisben'
  | 'procuraduria'
  | 'fondo_pension'
  | 'medidas_correctivas';

interface ColaItem {
  estado: 'FINALIZADO' | 'EN_PROGRESO' | 'SIN_CONSULTAR' | 'DESCARGADO ROBOT' | 'SIN_REGISTRO' | string;
  faltan_antes: number | null;
}

type ColaRaw = Partial<Record<ColaKey, ColaItem>>;

/**
 * Vigencia de la última consulta FINALIZADA de una fuente (punto 5 del informe a
 * Selección). La fecha es la del sello del robot (`fecha_estado_*`, UTC), no la del
 * PDF; la vigencia en días es configurable por fuente en ms-automation.
 */
interface VigenciaFuente {
  consultadoLabel: string | null;
  hastaLabel: string | null;
  /** verde / amarillo (vence en ≤ 3 días) / rojo. */
  estado: 'vigente' | 'por-vencer' | 'vencido';
}

/* ============== Constantes (catálogos/UI) ============== */
const DEFAULT_UPLOADED_FILES: Record<DocKey, UploadedFileInfo> = {
  eps: { fileName: 'Adjuntar documento' },
  afp: { fileName: 'Adjuntar documento' },
  policivos: { fileName: 'Adjuntar documento' },
  procuraduria: { fileName: 'Adjuntar documento' },
  contraloria: { fileName: 'Adjuntar documento' },
  ramaJudicial: { fileName: 'Adjuntar documento' },
  medidasCorrectivas: { fileName: 'Adjuntar documento' },
  sisben: { fileName: 'Adjuntar documento' },
  ofac: { fileName: 'Adjuntar documento' },
  figuraHumana: { fileName: 'Adjuntar documento' },
  pensionSemanas: { fileName: 'Sin consultar' },
};

/* Keys que maneja el patch del formulario */
type FormPatchKeys =
  | 'eps' | 'afp' | 'policivos' | 'procuraduria' | 'contraloria'
  | 'ramaJudicial' | 'sisben' | 'ofac' | 'medidasCorrectivas' | 'semanasCotizadas';

type FormPatchBase = Record<FormPatchKeys, string | number | null>;

/* nombre (BD) -> key de form */
const MAP_NOMBRE_TO_KEY: Record<string, FormPatchKeys> = {
  EPS: 'eps',
  AFP: 'afp',
  POLICIVOS: 'policivos',
  PROCURADURIA: 'procuraduria',
  CONTRALORIA: 'contraloria',
  RAMA_JUDICIAL: 'ramaJudicial',
  SISBEN: 'sisben',
  OFAC: 'ofac',
  MEDIDAS_CORRECTIVAS: 'medidasCorrectivas',
  SEMANAS_COTIZADAS: 'semanasCotizadas',
};

/** Semanas cotizadas: entero desde 0, sin signo ni decimales. */
const SEMANAS_VALIDAS = /^\d+$/;

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-selection-questions',
  standalone: true,
  imports: [SharedModule, MatTabsModule, MatDatepickerModule, MatNativeDateModule, AutoGuardadoEstadoComponent, MiniaturaPdfComponent],
  templateUrl: './selection-questions.component.html',
  styleUrls: ['./selection-questions.component.css'],
} )
export class SelectionQuestionsComponent implements OnDestroy {
  /* -------- Input (signal) -------- */
  candidatoSeleccionado = input<any | null>(null);
  /** Avisa al pipeline que se guardaron antecedentes, para que recargue el candidato. */
  guardado = output<void>();
  /**
   * "Actualizar antecedentes": el pipeline re-abre las 8 fuentes con la MISMA
   * función que su acceso rápido "Forzar antecedentes" (forzarAntecedentesRapido).
   */
  actualizarAntecedentes = output<void>();
  /** Mientras el pipeline está forzando: apaga el botón y muestra el reloj. */
  actualizandoAntecedentes = input<boolean>(false);
  /**
   * Override "Modificar de todas formas" (pipeline con contrato activo): al guardar,
   * marca la edición como pura sobre el proceso EXISTENTE y sella la auditoría
   * (nombre + fecha/hora del servidor). No abre proceso/entrevista nuevos.
   */
  modificacionForzada = input<boolean>(false);
  /** Nº de consulta del buscador: re-consultar re-pide los resultados del robot. */
  consultaSeq = input<number>(0);
  modificadoPor = input<string>('');

  /** Proceso que se está mostrando/guardando (ver procesoDeAntecedentes). */
  private procesoId: number | string | null = null;

  /**
   * Contrato firmado (pedido 2026-11-28: «los documentos con los que se firma son los finales inamovibles»).
   * Con el contrato de este proceso firmado, la pestaña muestra los antecedentes consultados hasta la firma
   * (`filtroOtroContrato` ya esconde los posteriores), no reconsulta sola, el robot no escribe en las tarjetas
   * y los veredictos solo los cambian Jefe de Área, Gerencia o Administración (ms-hr responde 403 al resto).
   */
  sellado: { en: string; label: string; puedeModificar: boolean } | null = null;
  /** Consultas de antecedentes cargadas después de la firma: quedan en el expediente, no en este contrato. */
  posterioresALaFirma = 0;
  /** Lo guardado del proceso, para devolver las tarjetas si alguien sin permiso cambia una con el contrato firmado. */
  private antecedentesGuardados: any = null;

  /** ¿Se puede tocar lo de Antecedentes? Siempre, salvo contrato firmado sin rol de jefe. */
  get editableAntecedentes(): boolean {
    return !this.sellado || this.sellado.puedeModificar;
  }

  private calcularSellado(candidato: any): void {
    const en = cursoDeDocumentos(candidato)?.selladoEn ?? null;
    const sello = (candidato?.sello_firma ?? null) as SelloFirma | null;
    this.sellado = en
      ? { en, label: this.formatFecha(en) ?? en, puedeModificar: sello?.puede_modificar === true }
      : null;
  }

  /* -------- Form -------- */
  antecedentes: FormGroup;

  /** Patch-base del form para reinicios/control de tipos */
  readonly formPatchBase: FormPatchBase = {
    eps: '', afp: '', policivos: '', procuraduria: '', contraloria: '',
    ramaJudicial: '', sisben: '', ofac: '', medidasCorrectivas: '', semanasCotizadas: ''
  };

  /* -------- Catálogos -------- */
  readonly estados = ['CUMPLE', 'NO CUMPLE', 'SIN BUSCAR'] as const;
  // CAJACOPI ya no existe: pasó a llamarse PROTEGER (mismo NIT). Lo guardado
  // como CAJACOPI se muestra como PROTEGER (ver `aliasCatalogo`). Debe coincidir
  // con lo que propone el robot (AntecedentesNormalizer.EPS_TOKENS en ms-automation).
  readonly epsList = [
    'AIC', 'ALIANSALUD', 'ANAS WAYUU', 'ASMET SALUD', 'CAPITAL SALUD', 'CAPRESOCA',
    'COMFAMILIARHUILA', 'COMFAORIENTE', 'COMFENALCO VALLE', 'COMPENSAR', 'COOSALUD',
    'DUSAKAWI', 'ECOOPSOS', 'EMSSANAR', 'FAMISANAR', 'FAMILIAR DE COLOMBIA', 'MALLAMAS',
    'MUTUAL SER', 'NUEVA EPS', 'PIJAOS SALUD', 'PROTEGER', 'SALUD MIA', 'SALUD TOTAL',
    'SANITAS', 'SAVIA SALUD', 'SOS', 'SURA', 'No Tiene', 'Sin Buscar',
  ] as const;
  // 'No Tiene' y 'Sin Buscar' faltaban: sin ellas no había forma de registrar
  // que la persona no cotiza pensión, ni de dejar el campo como "pendiente".
  // Van con la misma escritura que EPS y Sisbén para que se vean parejas.
  readonly afpList = [
    'PORVENIR', 'COLFONDOS', 'PROTECCION', 'COLPENSIONES', 'SKANDIA',
    'No Tiene', 'Sin Buscar',
  ] as const;
  readonly categoriasSisben = [
    'A1', 'A2', 'A3', 'A4', 'A5', 'B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7',
    'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10', 'C11', 'C12', 'C13', 'C14', 'C15', 'C16', 'C17', 'C18',
    'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13', 'D14', 'D15', 'D16', 'D17', 'D18', 'D19', 'D20', 'D21',
    // 'No Tiene' = la persona no está sisbenizada (el robot lo devuelve como
    // "Sin Sisben"). Distinto de 'No Aplica' (no corresponde consultarlo) y de
    // 'Sin Buscar' (todavía nadie lo revisó).
    'No Tiene', 'No Aplica', 'Sin Buscar'
  ] as const;
  readonly medidasCorrectivasOpts = [...Array.from({ length: 11 }, (_, i) => i), 'CUMPLE'] as const;

  /* -------- Definición de campos (data-driven) -------- */
  readonly fields: FieldDef[] = [
    { key: 'policivos', label: 'Policivos', type: 'estado', required: true },
    { key: 'procuraduria', label: 'Procuraduría', type: 'estado', required: true },
    { key: 'contraloria', label: 'Contraloría', type: 'estado', required: true },
    { key: 'ofac', label: 'OFAC', type: 'estado', required: true },
    { key: 'ramaJudicial', label: 'Rama Judicial', type: 'estado' },

    { key: 'eps', label: 'EPS', type: 'list', optionSource: 'epsList', placeholder: 'EPS', required: true },
    { key: 'sisben', label: 'Sisbén', type: 'list', optionSource: 'categoriasSisben', required: true },
    { key: 'afp', label: 'AFP', type: 'list', optionSource: 'afpList', placeholder: 'AFP', required: true },
    { key: 'medidasCorrectivas', label: 'Medidas Correctivas', type: 'list', optionSource: 'medidasCorrectivas' },

    // Novedad de Apoyo (2026-11-10): la pregunta es obligatoria porque alimenta la
    // ficha técnica ({{NÚMERO DE SEMANAS COTIZADAS}}). 0 es una respuesta válida
    // (nunca ha cotizado); lo que no puede quedar es en blanco.
    {
      key: 'pensionSemanas', label: 'Cantidad de semanas cotizadas', type: 'number', control: 'semanasCotizadas',
      placeholder: '0 si nunca ha cotizado', required: true,
    },
  ];

  /* -------- Documentos -------- */
  readonly typeMap: Record<DocKey, number> = {
    eps: 7, policivos: 6, procuraduria: 3, contraloria: 4, medidasCorrectivas: 10,
    afp: 11, ramaJudicial: 12, sisben: 8, ofac: 5, figuraHumana: 31, pensionSemanas: 33
  };
  uploadedFiles: Record<DocKey, UploadedFileInfo> = { ...DEFAULT_UPLOADED_FILES };

  /* -------- Estado/ctx -------- */
  private _ctx = 0;
  /** Cédula a la que ya se le avisó del fallo de carga de docs (1 toast por persona). */
  private avisoErrorDocsCed: string | null = null;
  cedula: string | null = null;
  // tipo_documento del candidato: necesario para que el backend prefije owner_id
  // con "x" cuando no sea CC. Sin esto, los Documents non-CC colisionarían
  // con los CC del mismo número de cédula.
  tipoDocumento: string | null = null;

  /* -------- Cola de antecedentes (para la UI) -------- */
  private colaRaw: ColaRaw | null = null;

  /* -------- Auto-refresco de documentos del robot --------
   * Las píldoras de cola llegan FINALIZADO con el candidato, pero el PDF que
   * sube el robot puede llegar segundos después. Mientras haya antecedentes
   * FINALIZADO sin archivo cargado, re-consultamos getDocuments para que el
   * documento aparezca solo, sin recargar manualmente. */
  private pollTimer: any = null;
  private readonly POLL_INTERVAL_MS = 2500;
  private readonly POLL_MAX_ATTEMPTS = 12; // ~30 s de ventana de espera

  /** Mapa de campos del formulario -> clave en cola_antecedentes */
  /** Mapa de campos del formulario -> clave en cola_antecedentes */
  private readonly colaKeyMap: Record<DocKey, ColaKey | null> = {
    // con cola
    eps: 'adress',                      // ← EPS usa 'adress'
    policivos: 'policivo',
    ramaJudicial: 'policivo',           // ← Rama Judicial también usa 'policivo'
    procuraduria: 'procuraduria',
    contraloria: 'contraloria',
    ofac: 'ofac',
    sisben: 'sisben',
    medidasCorrectivas: 'medidas_correctivas',
    // opcional (muestra la cola de AFP):
    afp: 'fondo_pension',               // ← quítalo si no la quieres mostrar

    // sin cola
    figuraHumana: null,
    pensionSemanas: null,
  };


  private readonly destroyRef = inject(DestroyRef);

  /**
   * Antecedentes sin botón "Cargar": cada tarjeta se guarda al elegirla y cada
   * PDF al adjuntarlo. La llave es el titular (tipo|número).
   */
  readonly autoAntecedentes = new AutoGuardado(
    () => this.imprimirVerificacionesAplicacion({ silencioso: true }),
    () => (this.cedula ? `${this.tipoDocumento || 'CC'}|${this.cedula}` : ''),
  );
  private readonly nav = inject(PipelineNavService);
  private readonly archivos = inject(ArchivosBackendService);

  constructor(
    private fb: FormBuilder,
    private docsSrv: GestionDocumentalService,
    private rpc: RegistroProcesoContratacion,
    private ui: UtilityServiceService,
    private robots: RobotsService,
    private cdr: ChangeDetectorRef,
    private ventanas: ElectronWindowService
  ) {
    // Reactive Forms. Los 8 con `required` no dejan guardar sin una respuesta
    // ('Sin Buscar' / 'SIN BUSCAR' cuentan como selección: lo que no puede
    // quedar es el campo en blanco). Semanas cotizadas: entero desde 0 (el
    // patrón también rechaza negativos y decimales que lleguen pegados).
    // Rama Judicial y Medidas Correctivas siguen opcionales.
    this.antecedentes = this.fb.group({
      eps: ['', Validators.required],
      afp: ['', Validators.required],
      policivos: ['', Validators.required],
      procuraduria: ['', Validators.required],
      contraloria: ['', Validators.required],
      ramaJudicial: [''],
      sisben: ['', Validators.required],
      ofac: ['', Validators.required],
      medidasCorrectivas: [''],
      semanasCotizadas: [null, [Validators.required, Validators.pattern(SEMANAS_VALIDAS)]],
    });

    this.autoAntecedentes.vigilar(this.antecedentes, this.destroyRef);

    // Avance de Antecedentes para el rail del pipeline: los 8 obligatorios
    // (los opcionales no cuentan, porque no son lo que falta por llenar).
    merge(this.antecedentes.valueChanges, this.antecedentes.statusChanges)
      .pipe(startWith(null), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.publicarAvance());

    // Una consulta forzada (desde aquí o desde el pipeline) de ESTA persona:
    // vigilar la cola para traer el PDF y el dato nuevos cuando el robot pase.
    this.robots.forzadoCambio$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((ced) => { if (ced === this.cedula) this.vigilarForzadas(this._ctx); });

    // Reacciona al candidato seleccionado
    effect(() => {
      const candidato = this.candidatoSeleccionado();
      // NO es `entrevistas[0].proceso`: con dos turnos abiertos el mismo día la
      // posición 0 puede ser el turno nuevo (sin proceso o sin antecedentes) y
      // el form se pintaba vacío después de guardar. Ver procesoDeAntecedentes.
      const proc = procesoDeAntecedentes(candidato);
      // Se guarda SOBRE este mismo proceso (`proceso_id`): sin él el backend
      // resuelve "la última entrevista" por su cuenta y podía escribir en uno
      // distinto del que se está mostrando.
      this.procesoId = proc?.id ?? null;
      const cedulaAnterior = this.cedula;
      const tipoAnterior = this.tipoDocumento;
      this.cedula = (candidato?.numero_documento ?? candidato?.numeroDocumento ?? null) as string | null;
      // El payload del backend trae `tipo_doc` (así se llama en el modelo
      // Candidato); `tipo_documento` no existe y dejaba esto SIEMPRE en null,
      // con lo que los PDFs de personas CE/PPT se guardaban sin el prefijo "x"
      // — es decir, en el expediente del titular CC con el mismo número.
      this.tipoDocumento = (candidato?.tipo_doc ?? candidato?.tipo_documento ?? candidato?.tipoDocumento ?? null) as string | null;
      // El titular cambia también si cambia el TIPO con el mismo número
      // (CC vs C.C/CE son personas distintas).
      const cambioPersona = this.cedula !== cedulaAnterior || this.tipoDocumento !== tipoAnterior;

      if (cambioPersona) {
        // La "procedencia robot" es de la persona anterior: si la consulta del
        // nuevo falla o demora, sus tarjetas mostrarían los valores del otro.
        this.resultadosRobot = {};
        this.saludAdres = null;
        this.excepcionPdfAdres = false;
        this.camposDesdeRobot.clear();
        this.vigencias = {};
        this.avisoReconsulta = null;
        // Lo pendiente era de la anterior; lo que se pinte ahora no es edición.
        this.autoAntecedentes.cancelar();
        this.antecedentes.markAsPristine();
      }

      // Cola de antecedentes (camelCase o snake_case)
      this.colaRaw = (candidato?.cola_antecedentes ?? candidato?.colaAntecedentes ?? null) as ColaRaw | null;

      // En recargas de la MISMA persona (tras guardar) se preservan los PDFs
      // adjuntos que aún no se han subido: resetearlos acá los borraba en
      // silencio justo cuando la subida había fallado y tocaba reintentar.
      this.resetUploadedFilesAsNew(!cambioPersona);
      this.calcularSellado(candidato);
      this.antecedentesGuardados = proc?.antecedentes ?? null;
      if (cambioPersona) this.posterioresALaFirma = 0;
      this.patchSeleccion(proc?.antecedentes ?? null, !cambioPersona);
      // patchSeleccion acaba de pisar el form con lo GUARDADO, que no trae lo que
      // llenó el robot. En una recarga de la misma persona la consulta ya está
      // sellada y no se repite: sin re-aplicarlo aquí la tarjeta seguía diciendo
      // "autocompletado" con el campo vacío.
      this.aplicarResultadosRobot();

      // Cancela cualquier polling del candidato anterior antes de empezar.
      this.cancelDocPolling();

      // opcional: precargar documentos ya existentes
      const ctx = ++this._ctx;
      if (this.cedula) {
        this.loadDataDocumentos(ctx)
          .then(() => this.maybeScheduleDocPolling(ctx, 0))
          .catch((err) => console.error('[selection] Error cargando documentos:', err));
        // Forzadas que siguen esperando robot (p. ej. pedidas desde el pipeline
        // antes de abrir esta pestaña): retomar la vigilancia.
        this.vigilarForzadas(ctx);
        // Vigencia por fuente + reconsulta automática de las obligatorias vencidas.
        if (cambioPersona) void this.cargarVigencias(ctx);

        // Prellenado con lo que ya consultó el robot. Va después del patch de
        // antecedentes guardados para que estos tengan prioridad. Solo cuando
        // CAMBIA la persona: este effect también corre con cada recarga tras
        // guardar (referencia nueva, misma cédula) y los resultados del robot
        // no cambian por guardar — re-pedirlos era una petición por guardado.
        // El sello lo pone prellenarDesdeRobot al APLICAR la respuesta: sellar
        // acá dejaba la consulta perdida para siempre si una recarga la
        // interrumpía a mitad de vuelo.
        if (this.claveRobot() !== this.cedulaRobotConsultada) {
          this.prellenarDesdeRobot(ctx);
        }
      }
    });
  }

  /* ===================== Vigencia de cada antecedente (punto 5) ===================== */

  /** Por fuente del robot: cuándo se consultó y hasta cuándo vale. */
  vigencias: Partial<Record<ColaKey, VigenciaFuente>> = {};
  /** Aviso discreto de la reconsulta automática de fuentes vencidas. */
  avisoReconsulta: string | null = null;
  /** Cédulas a las que ya se les pidió la reconsulta automática en esta sesión. */
  private readonly reconsultaPedida = new Set<string>();
  private static readonly DIA_MS = 24 * 60 * 60 * 1000;
  private static readonly AVISO_POR_VENCER_DIAS = 3;

  /** Vigencia de la fuente de esta tarjeta, o null si no hay consulta finalizada. */
  vigenciaDe(fld: FieldDef): VigenciaFuente | null {
    const fuente = this.colaKeyMap[fld.key];
    return (fuente && this.vigencias[fuente]) || null;
  }

  /** Vencido por vigencia del robot; sin ese dato, por la fecha del PDF (15 días, como antes). */
  consultaVencida(fld: FieldDef): boolean {
    // Contrato firmado: lo que vale es lo consultado para firmarlo; no «vence» ni se pide de nuevo.
    if (this.sellado) return false;
    const v = this.vigenciaDe(fld);
    if (v) return v.estado === 'vencido';
    return !!this.uploadedFiles[fld.key]?.file && this.isOlderThan(fld.key, 15);
  }

  private fechaCorta(iso?: string | null): string | null {
    if (!iso) return null;
    const d = new Date(iso);
    if (isNaN(d.getTime())) return null;
    try {
      return d.toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Bogota' });
    } catch {
      return d.toLocaleDateString();
    }
  }

  private calcularVigencias(cola: EstadoColaAntecedentes | null): Partial<Record<ColaKey, VigenciaFuente>> {
    const out: Partial<Record<ColaKey, VigenciaFuente>> = {};
    if (!cola) return out;
    const ahora = Date.now();
    const fuentes: ColaKey[] = ['adress', 'policivo', 'ofac', 'contraloria', 'sisben',
      'procuraduria', 'fondo_pension', 'medidas_correctivas'];
    for (const f of fuentes) {
      if (String((cola as any)[`estado_${f}`] ?? '').toUpperCase() !== 'FINALIZADO') continue;
      const hastaIso = cola.vigente_hasta?.[f] ?? null;
      const hasta = hastaIso ? Date.parse(hastaIso) : NaN;
      let estado: VigenciaFuente['estado'] = 'vigente';
      if (!Number.isNaN(hasta)) {
        if (hasta <= ahora) estado = 'vencido';
        else if (hasta - ahora <= SelectionQuestionsComponent.AVISO_POR_VENCER_DIAS * SelectionQuestionsComponent.DIA_MS) estado = 'por-vencer';
      }
      out[f] = {
        consultadoLabel: this.fechaCorta((cola as any)[`fecha_estado_${f}`] ?? null),
        hastaLabel: this.fechaCorta(hastaIso),
        estado,
      };
    }
    return out;
  }

  /**
   * Trae la vigencia por fuente y, si alguna OBLIGATORIA venció, le pide al robot
   * solo esas (una vez por cédula y sesión). El backend no toca lo que está en cola
   * ni lo parqueado. Es silencioso: si falla, la ficha sigue como antes.
   */
  private async cargarVigencias(ctx: number, reconsultar = true): Promise<void> {
    const ced = (this.cedula || '').trim();
    if (!ced) return;
    // Contrato firmado: la vigencia del robot habla de la ÚLTIMA consulta, que puede ser posterior a la firma.
    // La tarjeta muestra la fecha del PDF de la firma («Actualizado: …») y no se reconsulta sola.
    if (this.sellado) {
      this.vigencias = {};
      this.cdr.markForCheck();
      return;
    }
    let cola: EstadoColaAntecedentes | null = null;
    try {
      cola = await firstValueFrom(this.robots.getEstadoColaAntecedentes(ced));
    } catch (err) {
      console.warn('[antecedentes] no se pudo leer la vigencia', err);
      return;
    }
    if (ctx !== this._ctx) return;
    this.vigencias = this.calcularVigencias(cola);
    this.cdr.markForCheck();

    if (!reconsultar || !cola || this.reconsultaPedida.has(ced)) return;
    const obligatorias = [...new Set(this.fields
      .filter((fld) => fld.required)
      .map((fld) => this.colaKeyMap[fld.key])
      .filter((f): f is ColaKey => !!f))];
    const vencidas = (cola.fuentes_vencidas ?? []).filter((f) => obligatorias.includes(f as ColaKey));
    if (!vencidas.length) return;

    this.reconsultaPedida.add(ced);
    try {
      const r = await firstValueFrom(this.robots.reconsultarVencidas(ced, this.tipoDocumento, vencidas));
      if (ctx !== this._ctx) return;
      const reabiertas = (r?.fuentes_reabiertas ?? []) as ColaKey[];
      if (!reabiertas.length) return;
      const vig = { ...this.vigencias };
      for (const f of reabiertas) {
        delete vig[f];
        this.colaRaw = {
          ...(this.colaRaw ?? {}),
          [f]: { ...(this.colaRaw?.[f] ?? { faltan_antes: null }), estado: 'SIN_CONSULTAR' },
        };
      }
      this.vigencias = vig;
      const nombres = this.fields
        .filter((fld) => fld.required && reabiertas.includes(this.colaKeyMap[fld.key] as ColaKey))
        .map((fld) => fld.label);
      this.avisoReconsulta = `Consulta vencida: se volvió a pedir al robot ${nombres.join(', ')}.`;
      // La vigilancia de forzadas trae el PDF y el dato nuevos cuando el robot pase.
      this.robots.registrarForzado(ced, reabiertas);
      this.cdr.markForCheck();
    } catch (err) {
      console.warn('[antecedentes] reconsulta automática de vencidas falló', err);
    }
  }

  /** Último titular (tipo|número) cuyos resultados de robot ya se aplicaron. */
  private cedulaRobotConsultada: string | null = null;

  /** Llave del titular actual para la consulta del robot. Incluye el número de
   *  consulta del buscador: re-consultar a la persona re-pide los resultados. */
  private claveRobot(): string | null {
    if (!this.cedula) return null;
    return `${String(this.tipoDocumento || 'CC').trim().toUpperCase()}|${this.cedula}#${this.consultaSeq()}`;
  }

  ngOnDestroy(): void {
    this.cancelDocPolling();
    if (this.forzadasTimer) clearTimeout(this.forzadasTimer);
  }

  /* ===================== Auto-refresco de documentos ===================== */
  private cancelDocPolling(): void {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  /** DocKeys cuya cola está FINALIZADO pero que aún no tienen archivo cargado. */
  private pendientesPorCola(): DocKey[] {
    const out: DocKey[] = [];
    for (const k of Object.keys(this.typeMap) as DocKey[]) {
      const colaKey = this.colaKeyMap[k];
      if (!colaKey) continue;
      const it = this.colaRaw?.[colaKey];
      if (!it) continue;
      const est = (it.estado || '').toUpperCase();
      const finalizado = est === 'FINALIZADO' || est === 'DESCARGADO ROBOT';
      const tieneArchivo = !!this.uploadedFiles[k]?.file;
      if (finalizado && !tieneArchivo) out.push(k);
    }
    return out;
  }

  /**
   * Si quedan antecedentes FINALIZADO sin documento, agenda una re-consulta.
   * Se detiene cuando ya cargaron todos, al cambiar de candidato (ctx), o al
   * agotar los intentos.
   */
  private maybeScheduleDocPolling(ctx: number, attempt: number): void {
    if (ctx !== this._ctx) return;
    if (attempt >= this.POLL_MAX_ATTEMPTS) return;
    if (!this.pendientesPorCola().length) return; // todo lo finalizado ya cargó

    this.pollTimer = setTimeout(() => {
      if (ctx !== this._ctx) return;
      // Re-consulta SIN resetear (merge) para no parpadear lo ya cargado.
      this.loadDataDocumentos(ctx, false)
        .then(() => this.maybeScheduleDocPolling(ctx, attempt + 1))
        .catch(() => this.maybeScheduleDocPolling(ctx, attempt + 1));
    }, this.POLL_INTERVAL_MS);
  }

  /* ===================== Helpers de UI/Template ===================== */
  controlName(fld: FieldDef): string { return fld.control ?? fld.key; }
  docKey(fld: FieldDef): DocKey { return fld.key; }
  getOptions(fld: FieldDef): readonly (string | number)[] {
    switch (fld.optionSource) {
      case 'epsList': return this.epsList;
      case 'afpList': return this.afpList;
      case 'categoriasSisben': return this.categoriasSisben;
      case 'medidasCorrectivas': return this.medidasCorrectivasOpts;
      default: return [];
    }
  }
  estadoIcon(v: string | null | undefined): string {
    const s = (v ?? '').toUpperCase();
    if (s === 'CUMPLE') return 'check_circle';
    if (s === 'NO CUMPLE') return 'cancel';
    return 'help_outline';
  }
  estadoColor(v: string | null | undefined): string {
    const s = (v ?? '').toUpperCase();
    if (s === 'CUMPLE') return '#2E7D32';
    if (s === 'NO CUMPLE') return '#C62828';
    return '#6E7781';
  }
  trackByIndex(index: number): number { return index; }

  /**
   * Semáforo de la tarjeta: el BORDE dice de un vistazo cómo va el antecedente.
   *
   *   'listo'       verde    — hay resultado Y está el PDF
   *   'falta'       amarillo — falta el resultado o falta el PDF (incluye el
   *                            robot todavía en cola / consultando)
   *   'advertencia' rojo     — hay algo que mirar: NO CUMPLE, el robot se
   *                            rindió, documento vencido, el robot devolvió algo
   *                            que no encaja, ADRES sin registro, error de carga
   *
   * Lo rojo gana a lo amarillo: un NO CUMPLE sin PDF sigue siendo, ante todo,
   * un NO CUMPLE. El motivo sale en la tarjeta (`motivosTarjeta`).
   */
  estadoTarjeta(fld: FieldDef): 'listo' | 'falta' | 'advertencia' {
    if (this.advertenciasTarjeta(fld).length) return 'advertencia';
    return this.faltantesTarjeta(fld).length ? 'falta' : 'listo';
  }

  /** Lo que falta para que la tarjeta quede en verde. */
  faltantesTarjeta(fld: FieldDef): string[] {
    const out: string[] = [];
    const valor = String(this.antecedentes.get(this.controlName(fld))?.value ?? '').trim();
    const cola = this.queueDetailFor(fld);
    if (cola?.enProgreso) out.push('Robot consultando');
    else if (cola && !cola.finalizado && !cola.bloqueado && cola.faltan !== null) out.push('En cola del robot');
    if (!valor || valor.toUpperCase() === 'SIN BUSCAR') out.push('Falta el resultado');
    if (!this.uploadedFiles[fld.key]?.file && !this.uploadedFiles[fld.key]?.loading) out.push('Falta el PDF');
    return out;
  }

  /** Lo que pinta la tarjeta de rojo. */
  advertenciasTarjeta(fld: FieldDef): string[] {
    const out: string[] = [];
    const valor = String(this.antecedentes.get(this.controlName(fld))?.value ?? '').trim();
    if (valor.toUpperCase() === 'NO CUMPLE') out.push('No cumple');
    if (fld.key === 'medidasCorrectivas' && Number(valor) > 0) out.push(`${valor} medida(s) correctiva(s)`);
    // Un valor viejo como -500 se carga tal cual (no se borra), pero se avisa: el
    // mat-error solo sale cuando alguien toca el campo.
    if (fld.type === 'number' && this.antecedentes.get(this.controlName(fld))?.hasError('pattern')) {
      out.push('Cantidad no válida: solo números enteros desde 0');
    }
    if (this.queueDetailFor(fld)?.bloqueado) out.push('El robot no pudo: verificar a mano');
    if (this.uploadedFiles[fld.key]?.error) out.push('Error al cargar el documento');
    if (this.consultaVencida(fld)) out.push('Consulta vencida');
    // El robot trajo algo que no cuadra con lo guardado. Si no lo supo leer
    // (sin `valor`) y alguien ya eligió a mano, eso ya es la revisión.
    if (this.crudoRobot(fld) && !this.vieneDelRobot(fld) && (this.robotValor(fld) != null || !valor)) {
      out.push('Revisar lo que trajo el robot');
    }
    if (fld.key === 'eps' && this.excepcionAdres()) out.push('Régimen de excepción o especial (ADRES)');
    else if (fld.key === 'eps' && this.saludAdres?.sinRegistro) out.push('ADRES sin registro');
    return out;
  }

  /** Motivos que se muestran en la tarjeta (advertencias primero). */
  motivosTarjeta(fld: FieldDef): string[] {
    const adv = this.advertenciasTarjeta(fld);
    return adv.length ? adv : this.faltantesTarjeta(fld);
  }

  /** Nombre del archivo, o el aviso de que falta. */
  nombreArchivo(fld: FieldDef): string {
    return this.uploadedFiles[fld.key]?.fileName ?? 'Adjuntar documento';
  }

  /** ¿Ya hay un documento cargado para este antecedente? */
  tieneDocumento(fld: FieldDef): boolean {
    return !!this.uploadedFiles[fld.key]?.file;
  }

  /* ===== Cola: helpers que usa el template para la píldora ===== */
  hasQueue(fld: FieldDef): boolean {
    const k = this.colaKeyMap[fld.key];
    return !!(k && this.colaRaw && this.colaRaw[k]);
  }

  colaEstado(fld: FieldDef): string | null {
    const k = this.colaKeyMap[fld.key];
    const it = k ? this.colaRaw?.[k] : undefined;
    if (!it) return null;
    // normaliza: FINALIZADO también se muestra como DESCARGADO ROBOT
    if ((it.estado || '').toUpperCase() === 'FINALIZADO') return 'DESCARGADO ROBOT';
    return it.estado || null;
  }

  queueDetailFor(fld: FieldDef): { finalizado: boolean, enProgreso: boolean, bloqueado: boolean, faltan: number | null } | null {
    const k = this.colaKeyMap[fld.key];
    const it = k ? this.colaRaw?.[k] : undefined;
    if (!it) return null;

    const est = (it.estado || '').toUpperCase();
    if (est === 'FINALIZADO' || est === 'DESCARGADO ROBOT') {
      return { finalizado: true, enProgreso: false, bloqueado: false, faltan: 0 };
    }
    if (est === 'EN_PROGRESO') {
      return { finalizado: false, enProgreso: true, bloqueado: false, faltan: null };
    }
    // BLOQUEADO es el robot diciendo "lo intente y no pude, verificalo a mano".
    // Caia en el cajon de sastre de abajo y se pintaba "Sin consultar", que es lo
    // mismo que dice una fila que nadie ha pedido: el operador volvia a pulsar
    // Cargar esperando un resultado que ya se sabia que no iba a llegar.
    if (est === 'BLOQUEADO') {
      return { finalizado: false, enProgreso: false, bloqueado: true, faltan: null };
    }
    return { finalizado: false, enProgreso: false, bloqueado: false, faltan: typeof it.faltan_antes === 'number' ? it.faltan_antes : null };
  }

  queueLabelFor(fld: FieldDef): string {
    const k = this.colaKeyMap[fld.key];
    const it = k ? this.colaRaw?.[k] : undefined;
    if (!it) return '—';
    const estado = (it.estado || '').toUpperCase();
    if (estado === 'DESCARGADO ROBOT' || estado === 'FINALIZADO') return 'DESCARGADO ROBOT';
    if (typeof it.faltan_antes === 'number') return `${it.faltan_antes} antes`;
    return '—';
  }

  queueTooltipFor(fld: FieldDef): string {
    const k = this.colaKeyMap[fld.key];
    const it = k ? this.colaRaw?.[k] : undefined;
    if (!it) return 'Sin datos de cola';
    const estado = (it.estado || '').toUpperCase();
    if (estado === 'DESCARGADO ROBOT' || estado === 'FINALIZADO') {
      return 'Este antecedente ya fue DESCARGADO ROBOT.';
    }
    const n = typeof it.faltan_antes === 'number' ? it.faltan_antes : null;
    return n == null
      ? `Estado: ${estado}`
      : `Estado: ${estado} · Faltan ${n} antes en la cola`;
  }

  queuePillClass(fld: FieldDef): string {
    const est = (this.colaEstado(fld) || '').toUpperCase();
    if (est === 'DESCARGADO ROBOT') return 'q-pill q-ok';
    if (est === 'EN_PROGRESO') return 'q-pill q-progress';
    if (est === 'SIN_CONSULTAR') return 'q-pill q-wait';
    return 'q-pill q-none';
  }

  /* ===================== Carga antecedentes -> form ===================== */
  /**
   * Devuelve el valor EXACTO del catálogo que corresponde a `valor`, o el
   * original si no hay ninguno parecido.
   *
   * Un `mat-select` solo pinta la opción si el valor del control es idéntico
   * (===) al de un `mat-option`. Lo guardado no siempre coincide letra por
   * letra con el catálogo, y entonces el campo se veía VACÍO aunque el dato
   * estuviera bien guardado. Casos reales medidos en prod:
   *   - `PROTECCIÓN ` con tilde (17 filas) contra la opción `PROTECCION`.
   *   - `Sin Buscar` / `Cumple` guardados en minúsculas, que el patch pasaba a
   *     MAYÚSCULAS y dejaban de coincidir con opciones de escritura mixta.
   * Se compara sin tildes, sin mayúsculas y con espacios colapsados.
   */
  private alinearConCatalogo(valor: unknown, opciones: readonly (string | number)[]): unknown {
    if (valor === null || valor === undefined || valor === '') return valor;
    const clave = aliasCatalogo(claveComparable(valor));
    if (!clave) return valor;
    const match = opciones.find(o => claveComparable(o) === clave);
    return match !== undefined ? match : valor;
  }

  /**
   * @param conservarEditados en recargas de la MISMA persona no se pisa lo que
   *        está editando y aún no se guardó (el guardado automático recarga al
   *        terminar, y la recarga puede llegar mientras escribe en otra tarjeta).
   */
  private patchSeleccion(raw: any, conservarEditados = false): void {
    const patch = buildPatchFromAntecedentes(raw, this.formPatchBase) as any;
    if (conservarEditados) {
      // Solo lo que editó una PERSONA: lo que puso el robot y aún no se guardó
      // no le gana a lo guardado (p. ej. un "NO CUMPLE" puesto a mano).
      for (const k of Object.keys(patch)) {
        if (this.antecedentes.get(k)?.dirty && !this.camposDesdeRobot.has(k)) delete patch[k];
      }
    }

    // Los campos de lista se alinean con SU catálogo antes de entrar al form.
    for (const fld of this.fields) {
      if (fld.type !== 'list') continue;
      const control = fld.control ?? fld.key;
      patch[control] = this.alinearConCatalogo(patch[control], this.getOptions(fld));
    }
    // Los de estado comparten el catálogo CUMPLE / NO CUMPLE / SIN BUSCAR.
    for (const fld of this.fields) {
      if (fld.type !== 'estado') continue;
      const control = fld.control ?? fld.key;
      patch[control] = this.alinearConCatalogo(patch[control], this.estados);
    }

    this.antecedentes.patchValue(patch, { emitEvent: false });
    // Lo que viene del servidor ya está guardado: no queda pendiente.
    for (const k of Object.keys(patch)) this.antecedentes.get(k)?.markAsPristine();
    // `emitEvent: false` no dispara la suscripción del rail: sin esto el % se
    // quedaba en el del candidato anterior (o en 0) con las tarjetas llenas.
    this.publicarAvance();
  }

  /** Avance de Antecedentes para el rail: los 8 obligatorios. */
  private publicarAvance(): void {
    // `publicar` LEE la señal de avances. Llamado desde el effect del candidato,
    // sin `untracked` ese effect quedaba suscrito a los avances: elegir un valor
    // a mano movía el avance, el effect re-aplicaba lo guardado y borraba la
    // selección (y con lo del robot, entraba en bucle).
    untracked(() => this.nav.publicar('antecedentes', avanceDeForm(this.antecedentes)));
  }

  /* ===================== Prellenado desde el robot ===================== */

  /** Resultados del robot para el candidato actual (para mostrar procedencia). */
  resultadosRobot: ResultadosAntecedentes['campos'] = {};

  /**
   * Pedido #6: salud según ADRES para la tarjeta EPS — chip "Régimen especial/excepción"
   * o el aviso suave "ADRES sin registro". Sale de la misma respuesta del robot.
   */
  saludAdres: SaludAdres | null = null;
  /**
   * El PDF de ADRES de la tarjeta EPS dice, en Observaciones, "Regimen de
   * Excepcion o Especial". Se lee en el navegador (la miniatura ya tiene el PDF):
   * el backend debería mandarlo en `regimen_excepcion`, pero busca el PDF con un
   * código de tipo que ms-documents no reconoce y nunca lo encuentra.
   */
  excepcionPdfAdres = false;

  /** ¿Régimen de excepción, por el robot o por la observación del PDF? */
  excepcionAdres(): boolean {
    return !!this.saludAdres?.excepcion || this.excepcionPdfAdres;
  }

  /** La miniatura de la tarjeta EPS terminó de leer su PDF. */
  alLeerPdf(fld: FieldDef, texto: string): void {
    if (fld.key !== 'eps') return;
    const dice = observacionExcepcionAdres(texto);
    if (dice === this.excepcionPdfAdres) return;
    this.excepcionPdfAdres = dice;
    this.cdr.markForCheck();
  }
  readonly detalleExcepcion = detalleExcepcion;

  /** Campos que quedaron diligenciados por el robot en esta carga. */
  camposDesdeRobot = new Set<string>();

  /** Mapa: clave del endpoint -> control del formulario. */
  private readonly robotKeyToControl: Record<string, string> = {
    policivos: 'policivos',
    ofac: 'ofac',
    procuraduria: 'procuraduria',
    contraloria: 'contraloria',
    eps: 'eps',
    afp: 'afp',
    sisben: 'sisben',
    medidas_correctivas: 'medidasCorrectivas',
  };

  /** Un control se considera vacío si no tiene valor útil todavía. */
  private estaVacio(control: string): boolean {
    const v = this.antecedentes.get(control)?.value;
    if (v === null || v === undefined) return true;
    const s = String(v).trim();
    // 'SIN BUSCAR' es el placeholder de "todavía nadie lo revisó".
    return s === '' || s.toUpperCase() === 'SIN BUSCAR';
  }

  /**
   * Trae lo que ya consultó el robot y llena SOLO los campos vacíos.
   *
   * No pisa nada diligenciado: si el analista ya eligió un valor, o si venían
   * antecedentes guardados en el proceso, se respetan. Tampoco autocompleta
   * cuando el robot no dejó un veredicto interpretable (`valor === null`),
   * que es el caso de procuraduría/contraloría en estado "Consultado".
   */
  private async prellenarDesdeRobot(ctx: number): Promise<void> {
    if (!this.cedula) return;
    // Contrato firmado: lo del robot es su última consulta, quizá posterior a la firma. Ni se muestra ni se
    // aplica a las tarjetas del contrato.
    if (this.sellado) return;

    try {
      const res = await firstValueFrom(
        this.robots.getResultadosAntecedentes(this.cedula, this.tipoDocumento)
      );
      // El candidato pudo cambiar mientras respondía el backend.
      if (ctx !== this._ctx) return;

      this.resultadosRobot = res?.campos ?? {};
      // Sin fila del robot puede venir igual el régimen de excepción leído del PDF.
      this.saludAdres = saludAdresDe(res);
      if (!res?.encontrado) {
        this.camposDesdeRobot.clear();
        // El robot AÚN no tiene resultados: no sellar, para que el próximo
        // refresco vuelva a preguntar (sellar acá dejaba las tarjetas en
        // "Sin consultar" para siempre aunque el robot terminara después).
        this.cdr.markForCheck();
        return;
      }
      // Solo una respuesta CON resultados sella al titular; una vacía o
      // descartada se vuelve a pedir en el próximo refresco.
      this.cedulaRobotConsultada = this.claveRobot();

      this.aplicarResultadosRobot();
      this.cdr.markForCheck();
    } catch (err) {
      // Es una ayuda, no un requisito: si falla, el formulario sigue usable.
      console.warn('[selection] No se pudieron cargar los resultados del robot:', err);
    }
  }

  /**
   * Pone en el form lo que ya trajo el robot, SOLO en los campos vacíos.
   *
   * Se llama al llegar la respuesta y también tras cada recarga de la misma
   * persona, porque la recarga re-aplica lo guardado y lo guardado no incluye lo
   * que el robot llenó sin que nadie pulsara Cargar.
   *
   * `camposDesdeRobot` se rehace cada vez: un campo es "del robot" si el robot
   * lo acaba de llenar o si ya dice lo mismo que el robot (guardado tal cual).
   * Si alguien guardó otra cosa, deja de decir "autocompletado".
   */
  private aplicarResultadosRobot(sobrescribir: ReadonlySet<string> = new Set()): void {
    this.camposDesdeRobot.clear();
    // Contrato firmado: el robot ya no escribe en las tarjetas (ni tras un «Actualizar» de un jefe); los
    // veredictos del contrato solo cambian a mano.
    if (this.sellado) return;

    // Índice control -> campo, para saber contra qué catálogo alinear.
    const porControl = new Map(this.fields.map(f => [f.control ?? f.key, f]));

    const patch: Record<string, string | number> = {};
    for (const [robotKey, control] of Object.entries(this.robotKeyToControl)) {
      const campo = (this.resultadosRobot as any)[robotKey];
      const valor = campo?.valor;
      if (valor === null || valor === undefined || valor === '') continue;

      // El robot normaliza a sus propios tokens ("No Tiene", "PROTECCION"…),
      // que no siempre están escritos igual que la opción del catálogo. Sin
      // alinear, el select quedaba vacío pese a haberse prellenado.
      const fld = porControl.get(control);
      const opciones = fld?.type === 'estado'
        ? this.estados
        : (fld ? this.getOptions(fld) : []);
      const alineado = this.alinearConCatalogo(valor, opciones) as string | number;

      // `sobrescribir`: controles cuya fuente se FORZÓ y el robot ya respondió.
      // Ahí el dato de hoy reemplaza al anterior aunque la tarjeta tuviera valor:
      // para eso se pidió volver a consultar.
      const reemplazar = sobrescribir.has(control)
        && claveComparable(this.antecedentes.get(control)?.value) !== claveComparable(alineado);
      if (this.estaVacio(control) || reemplazar) {
        patch[control] = alineado;
        this.camposDesdeRobot.add(control);
      } else if (claveComparable(this.antecedentes.get(control)?.value) === claveComparable(alineado)) {
        this.camposDesdeRobot.add(control);
      }
    }

    if (Object.keys(patch).length) {
      this.antecedentes.patchValue(patch, { emitEvent: false });
      this.antecedentes.markAsDirty();
      // Sin botón "Cargar", lo que trae el robot a una tarjeta VACÍA se guarda
      // solo (antes quedaba en pantalla hasta que alguien pulsaba el botón).
      for (const k of Object.keys(patch)) this.antecedentes.get(k)?.markAsDirty();
      this.autoAntecedentes.programar();
      this.publicarAvance();
    }
  }

  /** Texto crudo que devolvió el robot para un campo, para mostrarlo en la UI. */
  crudoRobot(fld: FieldDef): string | null {
    const control = fld.control ?? fld.key;
    const entry = Object.entries(this.robotKeyToControl).find(([, c]) => c === control);
    if (!entry) return null;
    return (this.resultadosRobot as any)[entry[0]]?.crudo ?? null;
  }

  /** Valor normalizado que devolvió el robot (null si no lo supo leer). */
  private robotValor(fld: FieldDef): unknown {
    const control = fld.control ?? fld.key;
    const entry = Object.entries(this.robotKeyToControl).find(([, c]) => c === control);
    const v = entry ? (this.resultadosRobot as any)[entry[0]]?.valor : null;
    return v === undefined || v === '' ? null : v;
  }

  /** ¿Este campo lo llenó el robot en esta carga? */
  vieneDelRobot(fld: FieldDef): boolean {
    return this.camposDesdeRobot.has(fld.control ?? fld.key);
  }

  /* ===================== Documentos (estado/descarga/subida) ===================== */
  private resetUploadedFilesAsNew(preservarPendientes = false): void {
    (Object.keys(this.typeMap) as DocKey[]).forEach(k => {
      // Un File adjuntado y aún no guardado sobrevive al reset cuando la
      // persona es la misma (recarga tras guardar): borrarlo obligaba a
      // buscar el archivo otra vez en disco tras cualquier fallo de subida.
      const actual = this.uploadedFiles[k];
      if (preservarPendientes && actual?.changed && actual.file instanceof File) return;
      this.uploadedFiles[k] = {
        file: undefined,
        fileName: k === 'pensionSemanas' ? 'Sin consultar' : 'Adjuntar documento',
        changed: false,
        updatedAt: undefined,
        updatedAtLabel: undefined,
        loading: true,
        error: null,
      };
    });
  }

  async loadDataDocumentos(ctx: number, resetFirst = true): Promise<Set<DocKey>> {
    const tocados = new Set<DocKey>();
    if (!this.cedula) return tocados;

    try {
      // Expediente completo (sin filtro de tipo), compartido con el pipeline y
      // contratación vía caché por cédula. El polling (resetFirst=false) fuerza
      // ir al servidor: su razón de ser es ver documentos NUEVOS del robot.
      const docs: any[] = await firstValueFrom(
        this.docsSrv.getDocumentosDeCandidato(this.cedula, { force: !resetFirst, tipoDoc: this.tipoDocumento })
      );
      if (ctx !== this._ctx || !Array.isArray(docs)) return tocados;
      // Los antecedentes del contrato anterior no valen para el proceso en curso: se vuelven
      // a consultar con la fecha más reciente.
      // Con el contrato firmado, además, solo valen los consultados hasta la firma.
      const curso = cursoDeDocumentos(this.candidatoSeleccionado());
      const esDeOtroContrato = filtroOtroContrato(curso, docs);
      this.posterioresALaFirma = curso?.selladoEn
        ? docs.filter((d) => esPosteriorALaFirma(d, curso)).length
        : 0;

      // Un fetch que sí respondió limpia el rastro de un fallo anterior: lo
      // que no venga en la respuesta es "sin documento", no "error". Sin esto
      // el polling exitoso dejaba recuadros diciendo "Error al cargar".
      (Object.keys(this.uploadedFiles) as DocKey[]).forEach((k) => {
        const e = this.uploadedFiles[k];
        if (e?.error) {
          this.uploadedFiles[k] = {
            ...e,
            error: null,
            ...(e.file ? {} : { fileName: k === 'pensionSemanas' ? 'Sin consultar' : 'Adjuntar documento' }),
          };
        }
      });

      // Reset all uploadedFiles to default before populating.
      // En modo polling (resetFirst=false) NO reseteamos: hacemos merge para no
      // borrar/parpadear los documentos que ya estaban cargados.
      // SIEMPRE preservando pendientes: el barrido por cambio de persona ya lo
      // hizo el effect; resetear acá sin preservar anulaba esa protección un
      // tick después y el PDF adjunto se perdía igual.
      if (resetFirst) this.resetUploadedFilesAsNew(true);

      // Del archivo más nuevo al más viejo (`uploaded_at` = versión vigente; desempate por id). El listado viene
      // por id y un documento viejo puede tener la versión más reciente (reconsultas guardadas por el sync legacy).
      const fechaArchivo = (x: any): number => {
        const f = msDeFecha(x?.uploaded_at ?? x?.created_at);
        return Number.isFinite(f) ? f : -Infinity;
      };
      const ordenados = [...docs].sort((a: any, b: any) =>
        (fechaArchivo(b) - fechaArchivo(a)) || (Number(b?.id) || 0) - (Number(a?.id) || 0));

      for (const d of ordenados) {
        if (ctx !== this._ctx) break;
        // Find which key corresponds to this doc type
        const typeKey = (Object.keys(this.typeMap) as DocKey[]).find(k => this.typeMap[k] === d.type);
        if (!typeKey) continue;
        if (esDeOtroContrato(d)) continue;
        // El backend lista del MÁS NUEVO al más viejo y no versiona: cada consulta
        // del robot deja otro documento del mismo tipo. Gana el primero; sin esto
        // cada vuelta pisaba al anterior y la tarjeta terminaba mostrando el PDF
        // MÁS VIEJO (una re-consulta de hoy seguía enseñando el de abril).
        if (tocados.has(typeKey)) continue;

        // No pisar un PDF que el usuario ya adjuntó y todavía no ha guardado:
        // el refresco por polling llegaría a borrarle el archivo pendiente.
        const pendiente = this.uploadedFiles[typeKey];
        if (pendiente?.changed && pendiente.file instanceof File) continue;

        const nombre = d.original_filename || d.title || 'Documento sin título';
        const fileUrl = d.file_url; // Use URL directly
        const iso: string | undefined = d.uploaded_at || undefined;

        // Update the file entry
        this.uploadedFiles[typeKey] = {
          fileName: nombre,
          file: fileUrl, // Store string URL
          updatedAt: iso,
          updatedAtLabel: this.formatFecha(iso),
          changed: false,
          loading: false,
          error: null,
        };
        tocados.add(typeKey);
      }
    } catch (err: any) {
      // If 404/Not Found, just means no docs, which is fine.
      if (err?.error?.error !== 'No se encontraron documentos') {
        console.error('Error loading documents:', err);
        // Un error real (500, red caída) dejaba los recuadros girando para
        // siempre y solo se veía en consola: el operador leía "sin documentos"
        // donde había un fallo de carga. Se apagan los spinners (sin tocar
        // PDFs pendientes de subir) y se avisa una vez por cédula — el polling
        // reintenta cada tanto y no puede convertirse en una lluvia de toasts.
        if (ctx === this._ctx) {
          (Object.keys(this.uploadedFiles) as DocKey[]).forEach((k) => {
            const e = this.uploadedFiles[k];
            if (e?.loading && !(e.changed && e.file instanceof File)) {
              this.uploadedFiles[k] = {
                ...e,
                loading: false,
                error: 'No se pudieron cargar los documentos',
                // Solo si el recuadro no tiene un documento ya cargado: un doc
                // visible sigue siendo válido aunque el refresco haya fallado.
                ...(e.file ? {} : { fileName: 'Error al cargar' }),
              };
            }
          });
          if (this.avisoErrorDocsCed !== this.cedula) {
            this.avisoErrorDocsCed = this.cedula;
            Swal.fire({
              icon: 'warning',
              title: 'No se pudieron cargar los documentos',
              text: 'Revisa la conexión y vuelve a intentar; lo que se muestra puede estar incompleto.',
              toast: true,
              position: 'top-end',
              timer: 6000,
              timerProgressBar: true,
              showConfirmButton: false,
            });
          }
        }
      }
    }
    // OnPush: la carga es asíncrona; marcamos para que el PDF y la fecha se
    // pinten en cuanto llegan (incluido el refresco por polling).
    this.cdr.markForCheck();
    return tocados;
  }

  verArchivo(key: DocKey) {
    const entry = this.uploadedFiles[key];
    const f = entry?.file;
    if (!f) {
      return void Swal.fire('Sin documento',
        'Todavía no hay un archivo cargado en este campo.', 'info');
    }

    // Se abre por `ElectronWindowService` y no con `window.open`: el main
    // process de TesoroApp deniega TODO `window.open` (setWindowOpenHandler en
    // app.js). Con una URL http la delegaba al navegador del sistema y por eso
    // "funcionaba"; con un archivo recién adjuntado es un `blob:`, que no se
    // puede delegar, y no pasaba nada al darle "Ver PDF".
    if (typeof f === 'string') {
      void this.verArchivoDeServidor(f, entry?.fileName);
    } else {
      void this.ventanas.openPdfFromBlob(f, { title: entry?.fileName || 'Documento' });
    }
  }

  /**
   * Abre un PDF que vive detrás de la API.
   *
   * El backend devuelve una ruta RELATIVA y PROTEGIDA
   * (`/api/v1/documents/{id}/download?versionId=…`). Abrirla en una pestaña
   * nueva fallaba de dos maneras encadenadas, y las dos daban pestaña en blanco:
   *
   *  1. Relativa: el navegador la resuelve contra `tesoro.tuapo.co`, donde no
   *     hay proxy a la API. nginx responde el `index.html` de la aplicación con
   *     200 y `content-type: text/html`, así que la pestaña abre la propia app
   *     en una ruta que no existe.
   *  2. Protegida: aun poniéndole delante `api.tuapo.co`, una pestaña nueva no
   *     manda la cabecera `Authorization` y el gateway responde 401.
   *
   * Por eso se descarga con `HttpClient` —que sí lleva el token por el
   * interceptor— y se abre el `blob:` resultante. Es el mismo camino que ya
   * usaba la foto del candidato.
   */
  private async verArchivoDeServidor(url: string, nombre?: string): Promise<void> {
    // `blob:` y `data:` ya son abribles, y una URL de un servidor ajeno (el
    // media legacy del formulario) no tiene token que poner: esos van directos.
    if (/^(blob:|data:)/i.test(url)) {
      this.ventanas.openExternal(url);
      return;
    }

    const resuelto = await this.archivos.resolverBlob(url);
    if (resuelto) {
      await this.ventanas.openPdfFromBlob(resuelto.blob, { title: nombre || 'Documento' });
      // El blob: de `resolverBlob` no lo usamos —openPdfFromBlob crea el suyo—,
      // así que se libera aquí en vez de quedarse colgado en memoria.
      URL.revokeObjectURL(resuelto.url);
      return;
    }

    // Una URL absoluta de OTRO servidor (el media legacy del formulario) no
    // tiene token que ponerle, y pedirla por HttpClient solo añade un CORS.
    // Se abre tal cual, que es como funcionaba antes de este arreglo.
    if (/^https?:\/\//i.test(url)) {
      this.ventanas.openExternal(url);
      return;
    }

    await Swal.fire('No se pudo abrir',
      'El documento no se pudo descargar del servidor. Reintenta; si sigue igual, '
      + 'avisa con el nombre del documento y la cédula.', 'error');
  }

  subirArchivo(event: any | Blob, key: DocKey, fileName?: string): void {
    if (this.sellado) {
      // Lo que se suba ahora quedaría con fecha posterior a la firma: no sería del contrato firmado.
      if (event?.target) event.target.value = '';
      void Swal.fire('Contrato firmado',
        `Los antecedentes de este contrato quedaron sellados con la firma del ${this.sellado.label}. `
        + 'No se cambian los documentos con los que se firmó.', 'info');
      return;
    }
    let file: File | null = null;

    if (event instanceof Blob && !(event as any).target) {
      file = new File([event], fileName || 'archivo.pdf', { type: 'application/pdf' });
    } else if (event?.target?.files?.length) {
      file = event.target.files[0] as File;
    }
    if (!file) return;

    const nameOk = file.name && file.name.length <= 100;
    if (!nameOk) {
      return void Swal.fire('Nombre muy largo',
        'El nombre del archivo no puede pasar de 100 caracteres. Renómbralo y vuelve a intentar.', 'warning');
    }

    // El navegador reporta el tipo real del archivo en `file.type`. Antes
    // bastaba con que el NOMBRE terminara en .pdf, así que un .exe renombrado
    // pasaba el filtro y solo lo frenaba el backend. Si el navegador no sabe
    // el tipo (`''`, pasa con algunos escáneres), se acepta por extensión.
    const tipo = (file.type || '').toLowerCase();
    const terminaEnPdf = file.name.toLowerCase().endsWith('.pdf');
    const esPdf = tipo === 'application/pdf' || (tipo === '' && terminaEnPdf);
    if (!esPdf) {
      return void Swal.fire('Solo se aceptan PDF',
        'Ese archivo no es un PDF. Si lo tienes en Word o en foto, conviértelo a PDF y súbelo de nuevo.',
        'warning');
    }
    if (file.size === 0) {
      return void Swal.fire('Archivo vacío',
        'El archivo no tiene contenido. Revísalo y vuelve a subirlo.', 'warning');
    }

    this.uploadedFiles[key] = {
      file,
      fileName: file.name,
      changed: true,
      loading: false,
      updatedAt: undefined,
      updatedAtLabel: undefined,
      error: null,
    };
    // Adjuntar el PDF ES guardarlo (antes esperaba al botón "Cargar").
    this.autoAntecedentes.programar();
  }

  isOlderThan(key: DocKey, days: number): boolean {
    const entry = this.uploadedFiles[key];
    if (!entry) return false;
    let ts: number | undefined;

    if (typeof entry.updatedAt === 'number') ts = entry.updatedAt;
    else if (typeof entry.updatedAt === 'string') {
      const p = Date.parse(entry.updatedAt);
      if (!Number.isNaN(p)) ts = p;
    } else if (entry.file instanceof File) {
      ts = entry.file.lastModified;
    }
    if (ts == null) return false;

    return (Date.now() - ts) > (days * 24 * 60 * 60 * 1000);
  }

  /* ===================== Forzar re-consulta de UNA fuente ===================== */

  /** Documento cuyo botón "Forzar consultar" está en vuelo. */
  forzandoFuente: DocKey | null = null;

  /**
   * Solo tienen robot los documentos con fuente en la cola; `figuraHumana` y
   * `pensionSemanas` se suben a mano, así que ahí no hay nada que forzar.
   */
  puedeForzarFuente(key: DocKey): boolean {
    return !!this.colaKeyMap[key] && this.editableAntecedentes;
  }

  /**
   * Re-abre SOLO la fuente de este documento para que el robot la vuelva a
   * consultar. A diferencia del botón del pipeline (que re-abre las 8), esto
   * cuesta una sola consulta.
   *
   * Ojo: Policivos y Rama Judicial comparten la fuente `policivo`, así que
   * forzar cualquiera de los dos re-consulta ambos: es una sola consulta del
   * robot que produce los dos PDF.
   */
  /**
   * Los antecedentes que el ROBOT podría traer y todavía no están.
   *
   * "No están" = la tarjeta no tiene valor y su documento no está descargado.
   * Se excluye lo que ya va en camino (`EN_PROGRESO`): volver a pedirlo no lo
   * acelera y sí gasta otra pasada de la flota.
   *
   * Devuelve UNA entrada por FUENTE, no por tarjeta: Policivos y Rama Judicial
   * son la misma consulta del robot, y pedirla dos veces cuesta el doble para el
   * mismo PDF. Semanas cotizadas no sale nunca — no hay robot que la consulte,
   * se digita a mano.
   */
  private fuentesFaltantes(soloEstas?: DocKey[]): { fuente: ColaKey; etiquetas: string[] }[] {
    const porFuente = new Map<ColaKey, string[]>();
    const acotar = soloEstas ? new Set<DocKey>(soloEstas) : null;

    for (const fld of this.fields) {
      if (acotar && !acotar.has(fld.key)) continue;
      const fuente = this.colaKeyMap[fld.key];
      if (!fuente) continue;

      const cola = this.queueDetailFor(fld);
      if (cola?.enProgreso) continue;

      const valor = String(this.antecedentes.get(this.controlName(fld))?.value ?? '').trim();
      const resuelto = !!valor && (cola?.finalizado || !!this.uploadedFiles[fld.key]?.file);
      if (resuelto) continue;

      const ya = porFuente.get(fuente) ?? [];
      ya.push(fld.label);
      porFuente.set(fuente, ya);
    }

    return [...porFuente.entries()].map(([fuente, etiquetas]) => ({ fuente, etiquetas }));
  }

  /**
   * Tras guardar, ofrece pedirle al robot los antecedentes que faltan.
   *
   * Se PREGUNTA, no se dispara solo: cada consulta forzada gasta una pasada de
   * la flota y CAPTCHAs de pago, y "Cargar" se pulsa en cada guardado. Y se
   * piden solo las fuentes sin resolver, nunca las ocho.
   *
   * Es asíncrono por naturaleza: el robot encola y sube el PDF en los minutos
   * siguientes. El aviso lo dice para que nadie se quede esperando la pantalla.
   */
  private async ofrecerConsultaDeFaltantes(): Promise<void> {
    const doc = (this.cedula || '').trim();
    if (!doc) return;

    const faltantes = this.fuentesFaltantes();
    if (!faltantes.length) return;

    const lista = faltantes
      .map((f) => `<li><b>${f.etiquetas.join(' y ')}</b></li>`)
      .join('');
    const { isConfirmed } = await Swal.fire({
      icon: 'question',
      title: 'Faltan antecedentes',
      html: `<p>Se le puede pedir al robot que intente estos, que siguen sin resultado:</p>`
        + `<ul style="text-align:left; margin-bottom:.75rem;">${lista}</ul>`
        + '<p style="margin:0;">Se encolan y el robot responde cuando pasa. '
        + 'No todas las fuentes tienen robot activo: las que no, vuelven marcadas '
        + '<b>BLOQUEADO · verificar a mano</b>.</p>',
      showCancelButton: true,
      confirmButtonText: `Sí, consultar (${faltantes.length})`,
      cancelButtonText: 'Ahora no',
      confirmButtonColor: '#111827',
    });
    if (!isConfirmed) return;

    await this.pedirConsultas(faltantes, doc);
  }

  /**
   * Encola las consultas en el robot y cuenta cómo fue.
   *
   * Separado de quien pregunta porque hay DOS caminos que llegan aquí: el
   * guardado correcto (faltan antecedentes que completar) y el guardado
   * BLOQUEADO por obligatorios vacíos, que es justo cuando más falta hace.
   */
  private async pedirConsultas(
    faltantes: { fuente: ColaKey; etiquetas: string[] }[],
    doc: string,
  ): Promise<void> {
    // El robot va a producir resultados nuevos: el próximo refresco de esta
    // persona debe volver a pedirlos aunque la cédula no haya cambiado.
    this.cedulaRobotConsultada = null;

    Swal.fire({
      title: 'Pidiendo consultas…',
      allowOutsideClick: false,
      didOpen: () => Swal.showLoading(),
    });

    const pedidas: string[] = [];
    const fallidas: string[] = [];
    for (const { fuente, etiquetas } of faltantes) {
      try {
        const r = await firstValueFrom(this.rpc.forzarConsultaFuente({
          numero_documento: doc,
          tipo_doc: this.tipoDocumento,
          fuente,
        }));
        // `reabierto:false` no es un fallo: la fila ya estaba abierta y el robot
        // la va a tomar igual. Se cuenta como pedida.
        (r ? pedidas : fallidas).push(etiquetas.join(' y '));
        if (r) this.robots.registrarForzado(doc, [fuente]);
      } catch (err) {
        console.error('[antecedentes] no se pudo pedir', fuente, err);
        fallidas.push(etiquetas.join(' y '));
      }
    }
    Swal.close();

    await Swal.fire({
      icon: fallidas.length ? 'warning' : 'success',
      title: fallidas.length ? 'Se pidieron con errores' : 'Consultas pedidas',
      html: (pedidas.length ? `<p>En cola: <b>${pedidas.join(', ')}</b>.</p>` : '')
        + (fallidas.length ? `<p>No se pudieron pedir: <b>${fallidas.join(', ')}</b>.</p>` : '')
        // No se promete un resultado: hoy varias fuentes vuelven BLOQUEADO en
        // segundos porque no hay robot que las consulte. Decir "en unos minutos
        // estará puesto" dejaba al operador esperando algo que no iba a llegar.
        + '<p style="margin:0;">Cuando el robot responda, el PDF y el dato de cada una '
        + 'se actualizan solos en esta ficha. Si aparece <b>BLOQUEADO · verificar a mano</b>, el robot no pudo: '
        + 'toca consultarla manualmente.</p>',
      confirmButtonColor: '#111827',
    });
  }

  async forzarConsultaDeFuente(key: DocKey, label: string): Promise<void> {
    const fuente = this.colaKeyMap[key];
    const doc = (this.cedula || '').trim();
    if (!fuente || !doc || this.forzandoFuente) return;

    // El robot va a producir resultados nuevos: el próximo refresco de esta
    // persona debe volver a pedirlos aunque la cédula no haya cambiado.
    this.cedulaRobotConsultada = null;

    const compartida = fuente === 'policivo'
      ? '<br><br>Policivos y Rama Judicial son la misma consulta del robot: se actualizan los dos.'
      : '';

    const { isConfirmed } = await Swal.fire({
      icon: 'question',
      title: 'Forzar consultar',
      html: `Se volverá a consultar <b>${label}</b> de la cédula <b>${doc}</b>.<br><br>`
        + 'El estado queda en <b>SIN_CONSULTAR</b> y el robot sube el PDF nuevo '
        + 'en los próximos minutos. Las demás fuentes no se tocan.' + compartida,
      showCancelButton: true,
      confirmButtonText: 'Sí, volver a consultar',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#111827',
    });
    if (!isConfirmed) return;

    this.forzandoFuente = key;
    this.cdr.markForCheck();
    try {
      const resp = await firstValueFrom(this.rpc.forzarConsultaFuente({
        numero_documento: doc,
        tipo_doc: this.tipoDocumento,
        fuente,
      }));
      this.robots.registrarForzado(doc, [fuente]);
      await Swal.fire({
        icon: resp?.reabierto ? 'success' : 'info',
        title: resp?.reabierto ? 'Re-consulta pedida' : 'Sin cambios',
        text: resp?.mensaje || 'Listo.',
        confirmButtonColor: '#111827',
      });
    } catch (err: any) {
      console.error('[antecedentes] forzar fuente falló', err);
      await Swal.fire({
        icon: 'error',
        title: 'No se pudo',
        text: mensajeDeErrorLog('selection/forzar-fuente', err, 'No se pudo volver a consultar este documento.'),
        confirmButtonColor: '#111827',
      });
    } finally {
      this.forzandoFuente = null;
      this.cdr.markForCheck();
    }
  }

  /* ===================== Vigilancia de consultas forzadas ===================== */

  private forzadasTimer: any = null;
  /** Cada 10 s durante 20 min: ADRES tarda ~1 min por consulta y hay cola de otras personas. */
  private static readonly FORZADAS_INTERVALO_MS = 10_000;
  private static readonly FORZADAS_MAX_INTENTOS = 120;

  /** Controles del formulario que llena cada fuente del robot. */
  private static readonly CONTROLES_POR_FUENTE: Partial<Record<ColaKey, string[]>> = {
    adress: ['eps'],
    policivo: ['policivos'],
    ofac: ['ofac'],
    contraloria: ['contraloria'],
    sisben: ['sisben'],
    procuraduria: ['procuraduria'],
    fondo_pension: ['afp'],
    medidas_correctivas: ['medidasCorrectivas'],
  };

  /** Agenda la próxima revisión mientras queden fuentes forzadas sin respuesta. */
  private vigilarForzadas(ctx: number, intento = 0): void {
    if (this.forzadasTimer) {
      clearTimeout(this.forzadasTimer);
      this.forzadasTimer = null;
    }
    if (ctx !== this._ctx || !this.cedula) return;
    if (!this.robots.fuentesForzadas(this.cedula).length) return;
    if (intento >= SelectionQuestionsComponent.FORZADAS_MAX_INTENTOS) return;
    this.forzadasTimer = setTimeout(
      () => void this.revisarForzadas(ctx, intento),
      SelectionQuestionsComponent.FORZADAS_INTERVALO_MS,
    );
  }

  /**
   * Mira la cola y, por cada fuente forzada que el robot ya resolvió, trae el
   * PDF nuevo y el dato de hoy. BLOQUEADO también cierra la espera (el robot no
   * pudo): se pinta tal cual y no se toca lo que había.
   */
  private async revisarForzadas(ctx: number, intento: number): Promise<void> {
    this.forzadasTimer = null;
    const ced = this.cedula;
    if (ctx !== this._ctx || !ced) return;

    let cola: EstadoColaAntecedentes | null = null;
    try {
      cola = await firstValueFrom(this.robots.getEstadoColaAntecedentes(ced));
    } catch (err) {
      console.warn('[antecedentes] sondeo de forzadas falló', err);
    }
    if (ctx !== this._ctx) return;

    if (cola) {
      const resueltas: string[] = [];
      const finalizadas: ColaKey[] = [];
      for (const f of this.robots.fuentesForzadas(ced) as ColaKey[]) {
        const est = String((cola as Record<string, any>)[`estado_${f}`] ?? '').toUpperCase();
        if (!est || est === 'SIN_CONSULTAR' || est === 'EN_PROGRESO') continue;
        resueltas.push(f);
        if (est === 'FINALIZADO') finalizadas.push(f);
        this.colaRaw = {
          ...(this.colaRaw ?? {}),
          [f]: { ...(this.colaRaw?.[f] ?? { faltan_antes: null }), estado: est },
        };
      }
      if (resueltas.length) {
        this.robots.atenderForzado(ced, resueltas);
        if (finalizadas.length) {
          await this.refrescarTrasConsulta(ctx, finalizadas);
          void this.cargarVigencias(ctx, false);
        }
        this.cdr.markForCheck();
      }
    }
    this.vigilarForzadas(ctx, intento + 1);
  }

  /** PDF más reciente + resultados del robot, pisando las tarjetas de esas fuentes. */
  private async refrescarTrasConsulta(ctx: number, fuentes: ColaKey[]): Promise<void> {
    if (!this.cedula) return;
    // El PDF se sube ANTES del sello FINALIZADO: ya está en el expediente.
    this.docsSrv.invalidarDocumentos(this.cedula);
    await this.loadDataDocumentos(ctx, false);
    if (ctx !== this._ctx) return;
    try {
      const res = await firstValueFrom(
        this.robots.getResultadosAntecedentes(this.cedula, this.tipoDocumento)
      );
      if (ctx !== this._ctx || !res?.encontrado) return;
      this.resultadosRobot = res.campos ?? {};
      this.saludAdres = saludAdresDe(res);
      this.cedulaRobotConsultada = this.claveRobot();
      const controles = new Set(
        fuentes.flatMap((f) => SelectionQuestionsComponent.CONTROLES_POR_FUENTE[f] ?? [])
      );
      this.aplicarResultadosRobot(controles);
    } catch (err) {
      console.warn('[antecedentes] no se pudieron traer los resultados nuevos', err);
    }
  }

  private formatFecha(iso?: string): string | undefined {
    if (!iso) return undefined;
    const d = new Date(iso);
    if (isNaN(d.getTime())) return undefined;
    try {
      return d.toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Bogota' });
    } catch {
      return d.toLocaleString();
    }
  }



  onlyInteger(e: KeyboardEvent) {
    const allowed = ['Backspace', 'Tab', 'ArrowLeft', 'ArrowRight', 'Delete', 'Home', 'End'];
    if (allowed.includes(e.key)) return;
    if (!/^\d$/.test(e.key)) e.preventDefault();
  }

  /* ===================== Guardar selección + subir PDFs ===================== */
  async imprimirVerificacionesAplicacion(opts: { silencioso?: boolean } = {}): Promise<void> {
    // Snapshot síncrono: cualquier `await` de aquí en adelante da chance a que
    // el candidato se recargue y resetUploadedFilesAsNew() borre los adjuntos.
    const pendientes = this.capturarPendientes(Object.keys(this.typeMap) as DocKey[]);
    // El DESTINO también se congela acá: si el operador cambia de candidato
    // mientras el upsert está en vuelo, leer this.cedula al momento de subir
    // mandaría los PDFs de esta persona al expediente de la otra.
    const destino = { cedula: this.cedula, tipoDoc: this.tipoDocumento };

    if (opts.silencioso) {
      await this.guardarAntecedentesSolo(pendientes, destino);
      return;
    }

    if (this.antecedentes.invalid) {
      this.antecedentes.markAllAsTouched();
      // OnPush: sin esto los selects no se pintan en rojo hasta otro evento.
      this.cdr.markForCheck();

      const camposVacios = this.fields
        .filter(f => f.required && this.antecedentes.get(this.controlName(f))?.invalid);
      const listaVacios = camposVacios.map(f => `<li><b>${f.label}</b></li>`).join('');

      // Que falten obligatorios es EXACTAMENTE cuando el robot hace falta: son
      // antecedentes que nadie teclea a mano, se descargan. Antes esto solo
      // decía "campos incompletos" y se devolvía, dejando al operador sin salida
      // más que ir tarjeta por tarjeta pulsando "Forzar consultar".
      //
      // Se ofrecen TODAS las fuentes sin resolver, no solo las que bloquean el
      // guardado: Medidas Correctivas y Rama Judicial no son obligatorias y aun
      // así las trae el robot, así que dejarlas fuera obligaba a pedirlas aparte.
      const consultables = this.fuentesFaltantes();
      const doc = (this.cedula || '').trim();

      if (consultables.length && doc) {
        const listaRobot = consultables
          .map(c => `<li><b>${c.etiquetas.join(' y ')}</b></li>`)
          .join('');
        const { isConfirmed } = await Swal.fire({
          icon: 'warning',
          title: 'Faltan antecedentes',
          html: `<p>No se puede guardar sin responder:</p>`
            + `<ul style="text-align:left;">${listaVacios}</ul>`
            + `<p style="margin-top:.75rem;">Se le puede pedir al robot que intente estos:</p>`
            + `<ul style="text-align:left; margin-bottom:.75rem;">${listaRobot}</ul>`
            + '<p style="margin:0;">Se encolan y el robot responde cuando pasa. Las fuentes '
            + 'sin robot activo vuelven marcadas <b>BLOQUEADO · verificar a mano</b>: '
            + 'esas hay que llenarlas manualmente.</p>',
          showCancelButton: true,
          confirmButtonText: `Consultar con el robot (${consultables.length})`,
          cancelButtonText: 'Los lleno a mano',
          confirmButtonColor: '#111827',
        });
        if (isConfirmed) await this.pedirConsultas(consultables, doc);
        return;
      }

      await Swal.fire({
        icon: 'warning',
        title: 'Campos incompletos',
        html: `<p>Para guardar debes responder:</p>`
          + `<ul style="text-align:left; margin-bottom:0;">${listaVacios}</ul>`,
        confirmButtonColor: '#111827',
      });
      return;
    }
    const cand = this.candidatoSeleccionado?.();
    const numero = (cand?.numero_documento ?? cand?.numeroDocumento ?? '').toString().trim();
    if (!numero) {
      await Swal.fire('Error', 'No se encontró el número de documento del candidato.', 'error');
      return;
    }

    const v: Record<string, unknown> = this.antecedentes.value ?? {};

    // ------ Normalizadores fuertes ------
    const toUpperStrOrNull = (x: unknown): string | null => {
      const s = (x ?? '').toString().trim().toUpperCase();
      return s ? s : null;
    };
    const normalizeEstado = (x: unknown): 'CUMPLE' | 'NO CUMPLE' | null => {
      const s = (x ?? '').toString().trim().toUpperCase();
      return s === 'CUMPLE' || s === 'NO CUMPLE' ? s : null;
    };
    const toNumOrNull = (x: unknown): number | null => (x === '' || x == null ? null : Number(x));

    // Medidas correctivas: número o 'CUMPLE', otro -> null
    let medidas: number | 'CUMPLE' | null = null;
    const mc = v['medidasCorrectivas'];
    if (mc !== '' && mc != null) {
      const s = String(mc).trim().toUpperCase();
      medidas = /^\d+$/.test(s) ? Number(s) : (s === 'CUMPLE' ? 'CUMPLE' : null);
    }

    const payload: AntecedentesPayload = {
      eps: toUpperStrOrNull(v['eps']),
      afp: toUpperStrOrNull(v['afp']),
      policivos: normalizeEstado(v['policivos']),
      procuraduria: normalizeEstado(v['procuraduria']),
      contraloria: normalizeEstado(v['contraloria']),
      ramaJudicial: normalizeEstado(v['ramaJudicial']),
      sisben: toUpperStrOrNull(v['sisben']),
      ofac: normalizeEstado(v['ofac']),
      medidasCorrectivas: medidas,
      semanasCotizadas: toNumOrNull(v['semanasCotizadas']),
    };

    try {
      await firstValueFrom(this.rpc.upsertSeleccionByDocumento(numero, payload, this.procesoId ?? undefined, {
        modificacionForzada: this.modificacionForzada(),
        modificadoPor: this.modificadoPor(),
      }));

      // Los PDFs van ANTES de `guardado.emit()`. Emitir primero hace que el
      // padre recargue el candidato -> effect() -> resetUploadedFilesAsNew(),
      // que borra los File pendientes; la subida quedaba vacía y aun así
      // reportaba "todo OK". Se notaba sobre todo en sisbén (8) y AFP (11),
      // que son los únicos que ningún robot vuelve a llenar.
      const res = await this.subirTodosLosArchivos(pendientes, destino);

      this.guardado.emit();
      await Swal.fire('¡Guardado!', 'Se actualizaron los antecedentes del proceso.', 'success');

      // Se ofrece DESPUES de guardar: si se preguntara antes y el operador
      // cancelara, se perdería el guardado que vino a hacer.
      await this.ofrecerConsultaDeFaltantes();

      if (res.todosOk) {
        if (res.exitosos.length) {
          Swal.fire('¡Listo!', 'Todos los documentos se subieron correctamente.', 'success');
        }
      } else {
        // Build detailed error message
        const listaErrores = res.fallidos.map(f => `<li><b>${f.key}:</b> ${f.error}</li>`).join('');
        const htmlMsg = `
          <p>Algunos documentos no se pudieron subir:</p>
          <ul style="text-align: left; margin-bottom: 0;">${listaErrores}</ul>
        `;

        Swal.fire({
          title: 'Atención',
          html: htmlMsg,
          icon: 'warning',
          confirmButtonText: 'Entendido'
        });
      }
    } catch (err: any) {
      console.error('[selection] Error guardando antecedentes:', err);
      const body = err?.error;
      let msg = '';
      if (body?.detail) {
        msg = body.detail;
      } else if (body && typeof body === 'object') {
        const entries = Object.entries(body).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`);
        msg = entries.length ? entries.join(' | ') : 'No fue posible guardar los antecedentes.';
      } else {
        msg = err?.message || 'No fue posible guardar los antecedentes. Verifique su conexión.';
      }
      await Swal.fire('Error', msg, 'error');
    }
  }

  /**
   * Guardado automático de Antecedentes: sin avisos, lanza si falla.
   *
   * Solo viajan las tarjetas EDITADAS. El backend escribe toda clave que llegue,
   * también vacía: mandar el formulario entero con una tarjeta a medio llenar
   * borraría lo que el robot guardó en las demás mientras la pantalla estaba
   * abierta.
   */
  private async guardarAntecedentesSolo(
    pendientes: PendienteUpload[],
    destino: { cedula: string | null; tipoDoc: string | null },
  ): Promise<void> {
    const numero = String(destino.cedula ?? '').trim();
    if (!numero) return;

    const v: Record<string, unknown> = this.antecedentes.value ?? {};
    // Semanas cotizadas es obligatoria: borrada o con un valor no válido NO se
    // escribe (mandarla vacía borraría la guardada). Queda sucia y el indicador
    // dice qué falta; las demás tarjetas sí se guardan.
    const semanasPendiente = !!this.antecedentes.get('semanasCotizadas')?.dirty
      && !!this.antecedentes.get('semanasCotizadas')?.invalid;
    const editadas = Object.keys(v).filter(k => this.antecedentes.get(k)?.dirty)
      .filter(k => !(k === 'semanasCotizadas' && semanasPendiente));
    if (editadas.length && !this.editableAntecedentes) {
      // Contrato firmado sin rol de jefe: ms-hr respondería 403 (SelloFirmaAntecedentesAdvice). Se devuelve lo
      // guardado para que la tarjeta no quede diciendo algo que no es lo del contrato.
      this.patchSeleccion(this.antecedentesGuardados, false);
      this.antecedentes.markAsPristine();
      this.cdr.markForCheck();
      throw new GuardadoIncompleto(
        `Contrato firmado el ${this.sellado?.label ?? ''}: solo Jefe de Área, Gerencia o Administración cambian sus antecedentes`);
    }
    if (editadas.length) {
      const up = (x: unknown): string | null => {
        const t = (x ?? '').toString().trim().toUpperCase();
        return t ? t : null;
      };
      const estado = (x: unknown): 'CUMPLE' | 'NO CUMPLE' | null => {
        const t = up(x);
        return t === 'CUMPLE' || t === 'NO CUMPLE' ? t : null;
      };
      const valor: Record<string, (x: unknown) => unknown> = {
        eps: up, afp: up, sisben: up,
        policivos: estado, procuraduria: estado, contraloria: estado, ramaJudicial: estado, ofac: estado,
        medidasCorrectivas: (x) => {
          if (x === '' || x == null) return null;
          const t = String(x).trim().toUpperCase();
          return /^\d+$/.test(t) ? Number(t) : (t === 'CUMPLE' ? 'CUMPLE' : null);
        },
        semanasCotizadas: (x) => (x === '' || x == null ? null : Number(x)),
      };
      const payload: Record<string, unknown> = {};
      for (const k of editadas) if (valor[k]) payload[k] = valor[k](v[k]);

      if (Object.keys(payload).length) {
        await firstValueFrom(this.rpc.upsertSeleccionByDocumento(
          numero, payload as AntecedentesPayload, this.procesoId ?? undefined, {
            modificacionForzada: this.modificacionForzada(),
            modificadoPor: this.modificadoPor(),
          }));
        // Solo se da por guardado lo que no volvió a cambiar mientras viajaba.
        for (const k of editadas) {
          const c = this.antecedentes.get(k);
          if (c && c.value === v[k]) c.markAsPristine();
        }
      }
    }

    if (pendientes.length) {
      const res = await this.subirTodosLosArchivos(pendientes, destino);
      if (!res.todosOk) {
        throw new Error('No se pudo subir: ' + res.fallidos.map(f => f.key).join(', '));
      }
    }

    if (semanasPendiente) {
      throw new GuardadoIncompleto(
        this.antecedentes.get('semanasCotizadas')?.hasError('pattern')
          ? 'Semanas cotizadas: solo números enteros desde 0'
          : 'Escriba la cantidad de semanas cotizadas (0 si nunca ha cotizado)');
    }

    if (editadas.length || pendientes.length) this.guardado.emit();
  }

  /**
   * Snapshot de los PDFs adjuntados y aún no subidos.
   *
   * DEBE llamarse de forma síncrona, antes de cualquier `await`: en cuanto el
   * padre recarga el candidato (`(guardado)="recargarCandidato()"`), el
   * effect() de este componente dispara resetUploadedFilesAsNew() y deja
   * `file: undefined, changed: false`. Si se lee después, no queda nada que
   * subir y la subida se pierde en silencio.
   */
  capturarPendientes(keys: DocKey[]): PendienteUpload[] {
    return keys
      .filter(k => !!this.uploadedFiles[k]?.changed && this.uploadedFiles[k].file instanceof File)
      .map(k => ({
        key: k,
        file: this.uploadedFiles[k].file as File,
        fileName: this.uploadedFiles[k].fileName ?? 'documento.pdf',
        typeId: this.typeMap[k],
      }));
  }

  async subirTodosLosArchivos(
    keysOPendientes: DocKey[] | PendienteUpload[],
    destino?: { cedula: string | null; tipoDoc: string | null },
  ): Promise<{ todosOk: boolean; exitosos: DocKey[]; fallidos: { key: DocKey; error: string }[] }> {
    // `destino` viene congelado desde antes del upsert; sin él (llamadas
    // directas) se usa el candidato actual.
    const ced = destino ? destino.cedula : this.cedula;
    const tipoDoc = destino ? destino.tipoDoc : this.tipoDocumento;
    if (!ced) return { todosOk: true, exitosos: [], fallidos: [] };

    const aEnviar: PendienteUpload[] =
      typeof keysOPendientes[0] === 'string' || keysOPendientes.length === 0
        ? this.capturarPendientes(keysOPendientes as DocKey[])
        : (keysOPendientes as PendienteUpload[]);

    if (!aEnviar.length) return { todosOk: true, exitosos: [], fallidos: [] };

    // Reset errors for sending files
    aEnviar.forEach(({ key }) => {
      if (this.uploadedFiles[key]) this.uploadedFiles[key].error = null;
    });

    const promesas = aEnviar.map(({ key, file, fileName, typeId }) =>
      new Promise<void>((resolve, reject) => {
        this.docsSrv.guardarDocumento(fileName, ced, typeId, file, undefined, tipoDoc || undefined).subscribe({
          next: () => {
            const entry = this.uploadedFiles[key];
            if (entry) {
              entry.changed = false;
              entry.updatedAt = new Date().toISOString();
              entry.updatedAtLabel = this.formatFecha(entry.updatedAt as string);
              entry.error = null;
            }
            resolve();
          },
          error: (err) => {
            let msg = 'Error desconocido';
            if (err?.error?.error) {
              const e = err.error.error;
              msg = Array.isArray(e) ? e.join(', ') : String(e);
            } else if (err?.error?.detail) {
              msg = err.error.detail;
            } else if (err?.message) {
              msg = err.message;
            }

            // Guardar error en estado local también (opcional para mostrar en UI inline)
            if (this.uploadedFiles[key]) {
              this.uploadedFiles[key].error = msg;
            }
            reject(new Error(msg));
          },
        });
      })
    );

    const settled = await Promise.allSettled(promesas);
    const exitosos: DocKey[] = [];
    const fallidos: { key: DocKey; error: string }[] = [];
    settled.forEach((r, i) => {
      const key = aEnviar[i].key;
      if (r.status === 'fulfilled') {
        exitosos.push(key);
      } else {
        const reason = (r as PromiseRejectedResult).reason;
        const msg = reason?.message || String(reason);
        fallidos.push({ key, error: msg });
      }
    });

    return { todosOk: fallidos.length === 0, exitosos, fallidos };
  }
}

/* ===================== Helpers puros (fuera de la clase) ===================== */
function up(v: unknown): string { return v == null ? '' : String(v).toUpperCase().trim(); }

/**
 * Clave para comparar un valor guardado contra las opciones de un catálogo:
 * sin tildes, en mayúsculas y con los espacios colapsados.
 *
 * Solo se usa para COMPARAR; lo que entra al formulario siempre es el valor
 * exacto del catálogo (ver `alinearConCatalogo`).
 */
function claveComparable(v: unknown): string {
  return String(v ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}
/**
 * Nombres que ya no son opción del catálogo pero siguen guardados en procesos
 * viejos. CAJACOPI EPS pasó a llamarse PROTEGER EPS (mismo NIT 901543211-6);
 * también hay "PROTEGER EPS", "PROTEGER E.P.S" y "PROGER E.P.S" escritos a mano.
 * Recibe y devuelve claves de `claveComparable`.
 */
function aliasCatalogo(clave: string): string {
  return /^(CAJACOPI|PROTEGER|PROGER)\b/.test(clave) ? 'PROTEGER' : clave;
}
function isEmpty(v: unknown): boolean { return v === '' || v == null; }
function toNumOrEmpty(v: unknown): number | '' {
  if (v === '' || v == null) return '';
  const n = Number(v);
  return Number.isFinite(n) ? n : '';
}

/** Recibe la lista [{nombre, observacion}] o un diccionario normalizado y devuelve un patch para el form */
function buildPatchFromAntecedentes(raw: any, base: FormPatchBase): FormPatchBase {
  const initial: FormPatchBase = { ...base };

  // Diccionario normalizado
  if (raw && !Array.isArray(raw) && (raw.eps || raw.policivos || raw.ramaJudicial || raw.medidasCorrectivas)) {
    return {
      ...initial,
      eps: up(raw.eps),
      afp: up(raw.afp),
      policivos: up(raw.policivos),
      procuraduria: up(raw.procuraduria),
      contraloria: up(raw.contraloria),
      ramaJudicial: up(raw.ramaJudicial ?? raw.rama_judicial),
      sisben: up(raw.sisben),
      ofac: up(raw.ofac),
      medidasCorrectivas: up(raw.medidasCorrectivas),
      semanasCotizadas: toNumOrEmpty(raw.semanasCotizadas ?? raw.semanas_cotizadas),
    };
  }

  // Lista [{nombre, observacion}]
  const lista: Array<{ nombre?: string; observacion?: any; }> | undefined =
    Array.isArray(raw) ? raw :
      Array.isArray(raw?.proceso?.antecedentes) ? raw.proceso.antecedentes :
        Array.isArray(raw?.antecedentes) ? raw.antecedentes : undefined;

  if (!lista) return initial;

  const out: any = { ...initial };
  for (const it of lista) {
    const key = MAP_NOMBRE_TO_KEY[up(it?.nombre)];
    if (!key) continue;

    if (key === 'semanasCotizadas') {
      out['semanasCotizadas'] = toNumOrEmpty(it?.observacion);
    } else if (key === 'medidasCorrectivas') {
      const obs = it?.observacion;
      out['medidasCorrectivas'] = isEmpty(obs) ? '' : (/^\d+$/.test(String(obs)) ? Number(obs) : up(obs));
    } else {
      out[key] = up(it?.observacion);
    }
  }
  return out as FormPatchBase;
}
