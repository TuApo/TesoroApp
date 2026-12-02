import { ContratacionOfflineService, quedoEnEquipo } from '@/app/core/sync/contratacion/contratacion-offline.service';
import { PrepararDiaComponent } from '@/app/core/sync/contratacion/preparar-dia.component';
import {
  Component,
  LOCALE_ID,
  inject,
  effect,
  signal,
  computed,
  DestroyRef,
  PLATFORM_ID,
  afterNextRender,
  ChangeDetectionStrategy,
  AfterViewInit,
  ViewChild,
  ElementRef,
  untracked,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import {
  EstadoFormulario, claseEstadoFormulario, etiquetaEstadoFormulario, iconoEstadoFormulario,
  tieneEstadoFormulario, tooltipEstadoFormulario,
} from '../../service/registro-proceso-contratacion/estado-formulario';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { RegistroVistaCaso } from '@/app/core/services/vista-caso.registro';
import { AdaptadorPipelineCaso } from './pipeline-caso.adaptador';
import { AccionPaso } from './pipeline-caso.rules';

import { DateAdapter, MAT_DATE_FORMATS, MAT_DATE_LOCALE, MatDateFormats } from '@angular/material/core';
import { MomentDateAdapter, MatMomentDateModule } from '@angular/material-moment-adapter';

import { MatIconModule } from '@angular/material/icon';
import { MatTabsModule } from '@angular/material/tabs';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatMenuModule } from '@angular/material/menu';
import { MatBadgeModule } from '@angular/material/badge';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatButtonToggleModule } from '@angular/material/button-toggle';

import { FormsModule, FormArray, FormBuilder, FormGroup, Validators, ReactiveFormsModule } from '@angular/forms';

import { SharedModule } from '@/app/shared/shared.module';
import { SearchForCandidateComponent } from '../../components/search-for-candidate/search-for-candidate.component';
// El desplegable con buscador nació en Vacantes, pero es standalone y no sabe
// nada de vacantes: las listas de IPS y de exámenes son igual de largas y con
// nombres que nadie recuerda enteros.
import { SmartSelectComponent } from '../../../vacancies/components/smart-select/smart-select.component';
import { VerPdfsComponent } from '../../components/ver-pdfs/ver-pdfs.component';
import { DocumentoPromptDialogComponent, DocumentoPrompt } from './documento-prompt.dialog';
import { FichaCandidatoComponent } from '../../components/ficha-candidato/ficha-candidato.component';
import { AvanceInscripcionComponent } from '../../components/avance-inscripcion/avance-inscripcion.component';
import { SelectionQuestionsComponent } from '../../components/selection-questions/selection-questions.component';
import { HiringQuestionsComponent } from '../../components/hiring-questions/hiring-questions.component';
import { HelpInformationComponent } from '../../components/help-information/help-information.component';
import { SolicitudPendientePillComponent } from '../../components/solicitud-aprobacion/solicitud-pendiente-pill.component';
import { NoAplicaPillComponent } from '../../components/no-aplica-bloqueo/no-aplica-pill.component';
import {
  SolicitudAprobacionData, SolicitudAprobacionDialogComponent, SolicitudAprobacionResultado,
} from '../../components/solicitud-aprobacion/solicitud-aprobacion.dialog';
import {
  CODIGOS_BLOQUEO_SOLICITUD, SolicitudesAprobacionService, TipoSolicitud, solicitudDesdeEnlace,
} from '../../service/solicitudes/solicitudes-aprobacion.service';
import { rolesDelUsuarioActual } from '../../../aspirante/aspirante-acceso';
import { CameraDialogComponent, CameraDialogData } from '../../components/camera-dialog/camera-dialog.component';
import { abrirLineaTiempoPersona } from '../../components/linea-tiempo-persona/linea-tiempo-persona.dialog';

import { UtilityServiceService } from '@/app/shared/services/utilityService/utility-service.service';
import { faltantesDePagoTransporte, FALTA_GUARDAR } from './pago-transporte.rules';
import {
  aplicarResultadoPruebaLocal,
  esVacanteDePruebaTecnica,
  etiquetaPruebaTecnica,
  resultadoDePruebaTecnica,
} from './prueba-tecnica.rules';
import { pedirResultadoEtapa, payloadResultadoEtapa } from '../../components/resultado-etapa/resultado-etapa.dialog';
import { CarnetMasivoDialogComponent } from '../../components/carnet-masivo-dialog/carnet-masivo-dialog.component';
import {
  ContactoComprobarDialogComponent,
  ContactoComprobarResultado,
} from '../../components/contacto-comprobar/contacto-comprobar.dialog';
import {
  contratoEnCurso, cursoDeDocumentos, esDocumentoDeOtroContrato, estadoContratoPill, filtroOtroContrato, procesoContratoEnCurso, procesoDelContrato, procesoVigente,
  tieneContratoActivoReal, contratoFirmado, firmaDelContrato, FirmaVigente,
} from './contrato.rules';
import {
  CAMPO_CONFIRMACION_BAJA, ESTILOS_AVISO_BAJA_FIRMADO, avisoBajaFirmadoHtml, confirmaBaja,
  contratoFirmadoEnPlataforma, esBajaSinPermiso, esRechazoPorFirmado, AVISO_SOLICITUD_BAJA_HTML, puedeDarDeBajaDirecto,
} from './baja-contrato.rules';
import {
  DocumentosParametrizadosService,
} from '../../service/documentos-parametrizados/documentos-parametrizados.service';
import {
  CONCEPTOS_EXAMEN,
  ConceptoExamen,
  EstadoExamen,
  conceptoHabilitado as conceptoHabilitadoRegla,
  etiquetaConcepto,
  evaluarExamen,
  examenesSinResultado,
  resultadosDesdeTitulo,
  resultadosMarcados,
  tituloConResultados,
  tituloSinResultados,
  ResultadoDeExamen,
  faltantesParaCargarExamen,
  motivoConceptoBloqueado as motivoConceptoBloqueadoRegla,
  normalizarConcepto,
  textoBloqueoExamen,
  faltantesExamenParaArl,
  textoFaltantesArl,
  textoFaltantesCarga,
} from './examen-medico.rules';
import { ExamenMedicoApi } from './examen-medico.api';
import { ConfigExamen, ContextoValidacion, ExamenIdentidadApi, chequearIdentidadExamenes } from './examen-identidad';
import {
  FechaLeidaExamen, IngresoReferencia, TemporalEsperada, ValidacionCampo, fechaCorta, temporalDe, validarVigencia,
} from './examen-validacion.rules';
import { VacantesService } from '../../service/vacantes/vacantes.service';
import {
  EstadoArl, esCertificadoArlDelProceso, evaluarArl, faltantesArl, textoBloqueoArl, tieneCertificadoArl,
} from './arl.rules';
import { diferenciaArlContrato, htmlDiferenciaArl, mensajeDiferenciaArl } from './arl-finalizar.rules';
import {
  DetalleContratoActivo, detalleContratoActivo, lineaDetalleContrato, procesoDeLaFirma, tooltipContratoActivo,
} from './contrato-activo.aviso';
import { AvisoSemanasCotizadas, avisoSemanasCotizadas, htmlAvisoSemanas } from './semanas-cotizadas.aviso';
import {
  ESPERA_AVISO_MS, FUENTES_ANTECEDENTES, SONDEO_AVISO_MS, SONDEO_VIGILANCIA_MS, VIGILANCIA_MS,
  clasificarCola, firmaCola, progresoForzadoHtml, resumenForzado,
} from './antecedentes-forzado.rules';
import { ArlApi } from './arl.api';
import { ArlAfiliacionComponent } from '../../components/arl-afiliacion/arl-afiliacion.component';
import { PermissionsService } from '@/app/core/services/permissions.service';

import { firstValueFrom, merge, startWith } from 'rxjs';
import Swal from 'sweetalert2';
import { mensajeDeErrorLog } from '@/app/shared/utils/mensaje-error';
import { esDocDelTitular } from '@/app/shared/utils/tipo-doc.util';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RegistroProcesoContratacion } from '../../service/registro-proceso-contratacion/registro-proceso-contratacion';
import { SeleccionEstadoService } from '../../service/seleccion/seleccion-estado.service';
import { abrirHistorialLaboral } from '../../components/historial-laboral/historial-laboral.dialog';
import {
  AvisoDialogComponent,
  AvisoDialogData,
} from '@/app/shared/components/confirm-dialog/confirm-dialog.component';
import { AccesoCandidatoService } from '../../service/acceso-candidato/acceso-candidato.service';
import { ArchivosBackendService } from '../../service/archivos/archivos-backend.service';
import { centroDeCostosImpreso } from '../../shared/contrato-campos';
import { GestionDocumentalService } from '../../service/gestion-documental/gestion-documental.service';
import jsPDF from 'jspdf';
import JSZip from 'jszip';
import QRCode from 'qrcode';

import { PdfService } from '@/app/shared/services/pdf/pdf.service';
import { HomeService } from '../../../home/service/home.service';
import { ReportesService } from '../../service/reportes/reportes.service';
import { RobotsService, EstadoColaAntecedentes, RegimenExcepcionAdres } from '../../service/robots/robots.service';
import { HiringService } from '../../service/hiring.service';
import {
  ArlExcelError,
  ArlIndex,
  leerArlExcel,
  validarCedulaContraArl,
} from '../../shared/arl-excel.helper';
import { ElectronWindowService } from '@/app/core/services/electron-window.service';
import { getLocalStorageItem } from '@/app/core/utils/safe-storage';

import {
  ClaveAvance,
  PanelSeleccion,
  PipelineNavService,
} from '../../service/pipeline-nav/pipeline-nav.service';
import { Avance, avanceDeForm, pctDe, sumarAvances } from '../../shared/progreso.util';
import { AutoGuardado } from '../../shared/auto-guardado';
import { AutoGuardadoEstadoComponent } from '../../components/auto-guardado-estado/auto-guardado-estado.component';
import { RobotsSaludChipComponent } from '../../components/robots-salud-chip/robots-salud-chip.component';

export const MY_DATE_FORMATS: MatDateFormats = {
  parse: { dateInput: 'DD/MM/YYYY' },
  display: {
    dateInput: 'DD/MM/YYYY',
    monthYearLabel: 'MMMM YYYY',
    dateA11yLabel: 'LL',
    monthYearA11yLabel: 'MMMM YYYY',
  },
};

type LocalFile = { file: File | string; fileName: string };
type ServerDocInfo = {
  id: number;
  /**
   * OJO: el expediente (`GET /gestion_documental/documentos/`) devuelve el
   * nombre en `title`, no en `fileName`, y NO manda `size`. La tarjeta pintaba
   * el nombre vacío por leer la clave equivocada.
   */
  title?: string;
  type_name?: string;
  contract_number?: string | null;
  created_at?: string;
  fileName: string;
  type: number;
  file_url: string;
  uploaded_at?: string;
  size?: number;
  etag?: string;
  lastModified?: string;
};

type ExamenResultadoForm = { aptoStatus?: string };
type BioKind = 'foto' | 'huella' | 'firma';

/** Los dos momentos del proceso: capa 1 del rail. */
type CapaId = 'seleccion' | 'contratacion' | 'documentos' | 'ia' | 'accesos';

interface CapaPipeline {
  readonly id: CapaId;
  readonly label: string;
  readonly icon: string;
  /** Bloques cuyo avance se suma para dar el % de la capa. */
  readonly claves: readonly ClaveAvance[];
}

/** Avisos de la persona que se muestran de a uno (ver colaAvisos). */
type AvisoCabecera = 'contrato' | 'noAplica' | 'regimen' | 'semanas' | 'formulario';

interface SubPasoSeleccion {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  /** Pestaña del `mat-tab-group` de este componente. */
  readonly tab: number;
  /** Sub-pestaña del área de trabajo, cuando comparte la pestaña 2. */
  readonly panel: PanelSeleccion | null;
  /** Bloque que reporta el avance; `null` si no se mide. */
  readonly clave: ClaveAvance | null;
  /**
   * Sub-pestaña de `app-hiring-questions` cuando el paso se pinta allí (pestaña 4)
   * aunque cuelgue de Selección: hoy solo Cédula & Huella.
   */
  readonly subIdx?: number;
}

interface SubPasoContratacion {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  /** Índice del `mat-tab-group` de `app-hiring-questions`. */
  readonly idx: number;
  /** Bloque que reporta el avance; `null` si no se mide (el empalme). */
  readonly clave: ClaveAvance | null;
}

@Component({
  selector: 'app-recruitment-pipeline',
  standalone: true,
  imports: [
    PrepararDiaComponent,
    FormsModule, ReactiveFormsModule,
    MatIconModule, MatTabsModule, MatDatepickerModule, MatMomentDateModule,
    MatTooltipModule, MatDialogModule, MatBadgeModule, MatSnackBarModule,
    MatButtonToggleModule,
    SharedModule,
    MatMenuModule,
    FichaCandidatoComponent,
    AvanceInscripcionComponent,
    SearchForCandidateComponent, SelectionQuestionsComponent, HiringQuestionsComponent, HelpInformationComponent, SolicitudPendientePillComponent, NoAplicaPillComponent,
    AutoGuardadoEstadoComponent,
    RobotsSaludChipComponent,
    ArlAfiliacionComponent,
    SmartSelectComponent,
    RouterLink
  ],
  templateUrl: './recruitment-pipeline.component.html',
  styleUrls: ['./recruitment-pipeline.component.css'],
  providers: [
    PipelineNavService,
    { provide: LOCALE_ID, useValue: 'es-CO' },
    { provide: MAT_DATE_LOCALE, useValue: 'es-CO' },
    { provide: DateAdapter, useClass: MomentDateAdapter, deps: [MAT_DATE_LOCALE] },
    { provide: MAT_DATE_FORMATS, useValue: MY_DATE_FORMATS },
  ],
})
export class RecruitmentPipelineComponent implements AfterViewInit {
  // ───────── Signals de estado ─────────
  candidatoSeleccionado = signal<any | null>(null);
  nombreCandidato: string = '';
  numeroDocumento: string = '';

  // Previews locales
  fotoDataUrl = signal<string | null>(null);
  firmaDataUrl = signal<string | null>(null);
  huellaDataUrl = signal<string | null>(null);

  uploadedFiles: Record<string, LocalFile> = {};
  serverDocs: Record<string, ServerDocInfo> = {};

  // Biometría desde backend
  biometria = signal<{ firma?: any; huella?: any; foto?: any; created_at?: string; updated_at?: string } | null>(null);
  examenMedicoDoc = signal<ServerDocInfo | null>(null); // Signal para el documento ID 32

  /**
   * TODOS los soportes de exámenes médicos (tipo 32) de esta persona.
   *
   * `examenMedicoDoc` se queda con UNO —el del titular, para el botón "Ver
   * examen médico" de los accesos rápidos—, y con eso no se podía comprobar si
   * los exámenes de ESTA contratación se hicieron: quien revisa necesita ver
   * qué hay cargado, cuándo y poder abrirlo. Se ordenan del más reciente al más
   * antiguo, que es el orden en que se miran.
   */
  readonly examenDocs = signal<ServerDocInfo[]>([]);
  arlDoc = signal<ServerDocInfo | null>(null); // Signal para el documento ID 30
  fotoDoc = signal<ServerDocInfo | null>(null); // Signal para el documento FOTO ID 89

  // Flags (solo backend)
  private tieneFirmaSrv = computed(() => !!this.getBioDoc('firma'));
  private tieneHuellaSrv = computed(() => !!this.getBioDoc('huella'));
  private tieneFotoSrv = computed(() => !!this.getBioDoc('foto'));

  // Flags UI
  tieneFirmaUI = computed(() => !!(this.firmaDataUrl() || this.tieneFirmaSrv()));
  tieneHuellaUI = computed(() => !!(this.huellaDataUrl() || this.tieneHuellaSrv()));
  tieneFotoUI = computed(() => !!(this.fotoDataUrl() || this.fotoDoc() || this.tieneFotoSrv()));

  /**
   * URL de la foto del candidato para mostrar en el avatar del header.
   * Prioridad: preview local recién tomada → archivo subido (foto doc) → biometría almacenada.
   * Devuelve null si todavía no hay foto.
   *
   * También chequea propiedades alternativas (`url`, `urlfoto`, `foto`) en el documento
   * por si el backend usa nombres distintos.
   */
  /**
   * URL que ya se intentó cargar y falló (404, archivo movido, etc.).
   *
   * Se guarda la URL y no un simple booleano para que al cambiar de candidato
   * —o al subir una foto nueva, que estrena URL— se vuelva a intentar solo.
   */
  private fotoUrlFallida = signal<string | null>(null);

  /** Última cédula a la que ya se le corrió la cascada completa (docs, bio, historial). */
  private cedulaAtendida: string | null = null;

  /** Titular (tipo|número) de esa cascada: distingue CC de C.C/CE con el mismo número. */
  private titularAtendido: string | null = null;

  /** Se incrementa en cada consulta del buscador (ver onCandidatoSeleccionado). */
  readonly consultaSeq = signal(0);

  /**
   * Huella de los datos de salud ocupacional ya pintados. El effect que
   * autollena esa pestaña corre con cada referencia nueva del candidato; si la
   * huella no cambió, reconstruir borraría los PDFs de exámenes adjuntos.
   */
  private saludFingerprint: string | null = null;

  /**
   * Se pone en true justo antes de un `candidatoSeleccionado.set()` interno
   * (recargas tras guardar). El effect lo consume y, si la persona es la misma,
   * se salta la cascada de peticiones. Una consulta desde el buscador nunca lo
   * marca, así que re-consultar a la misma persona sí recorre todo de nuevo.
   */
  private refrescoSilencioso = false;

  avatarPhotoUrl = computed<string | null>(() => {
    const url = this.avatarPhotoUrlCandidata();
    // Si esa imagen ya falló, se devuelve null para que el avatar caiga en el
    // ícono de persona. Dejar el <img> roto en pantalla muestra el texto
    // alternativo ("Foto del candidato") sobre el fondo azul, que se ve como
    // un error de la aplicación.
    return url && url === this.fotoUrlFallida() ? null : url;
  });

  private avatarPhotoUrlCandidata = computed<string | null>(() => {
    const local = this.fotoDataUrl();
    if (local) return local;

    const doc = this.fotoDoc() as any;
    if (doc) {
      const fromDoc = doc.file_url || doc.file || doc.url || doc.urlfoto || doc.foto;
      // Misma historia que la biometría: es una ruta protegida, no una imagen.
      if (fromDoc) return this.archivos.visible(fromDoc);
    }

    const fromBio = this.getBioUrl('foto');
    if (fromBio) return fromBio;

    // Último intento: leer directamente del candidato seleccionado por si la
    // foto vino embebida en otra propiedad.
    const cand = this.candidatoSeleccionado() as any;
    const fromCand =
      cand?.foto ||
      cand?.foto_url ||
      cand?.urlfoto ||
      cand?.biometria?.foto?.file_url ||
      cand?.biometria?.foto?.file ||
      null;
    return fromCand ? this.archivos.visible(fromCand) : null;
  });

  /**
   * URL `blob:` que creamos NOSOTROS para la vista previa de la foto recién
   * tomada, y que por lo tanto nos toca liberar.
   *
   * No se puede reutilizar la que devuelve `CameraDialogComponent`: ese diálogo
   * revoca su propia `previewUrl` en el `ngOnDestroy`, o sea justo al cerrarse.
   * Si se guardaba esa URL, el `<img>` del avatar quedaba apuntando a un blob
   * ya destruido y se veía el texto alternativo en vez de la foto — hasta que
   * se volvía a consultar al candidato y entraba la URL del servidor.
   */
  private fotoPreviewPropia: string | null = null;

  /** Muestra la foto recién tomada con una URL de la que somos dueños. */
  private mostrarPreviewFoto(file: File): void {
    this.liberarPreviewFoto();
    this.fotoPreviewPropia = URL.createObjectURL(file);
    this.fotoDataUrl.set(this.fotoPreviewPropia);
  }

  private liberarPreviewFoto(): void {
    if (this.fotoPreviewPropia) {
      URL.revokeObjectURL(this.fotoPreviewPropia);
      this.fotoPreviewPropia = null;
    }
  }

  /** Notifica que la imagen del avatar falló (sólo para log; no oculta la imagen). */
  onAvatarPhotoError(ev: Event): void {
    const img = ev.target as HTMLImageElement | null;
    console.warn('[avatar] foto no cargó:', img?.src);
    // Se marca el valor que se le pasó a [src], no `img.src`: el DOM lo
    // devuelve resuelto a absoluto y una ruta relativa no volvería a coincidir.
    // Con la URL descartada el avatar cae en el ícono de persona en vez de
    // quedarse mostrando la imagen rota.
    const usada = this.avatarPhotoUrlCandidata();
    if (usada) this.fotoUrlFallida.set(usada);
  }

  onAvatarPhotoLoad(ev: Event): void {
    const img = ev.target as HTMLImageElement | null;
    console.info('[avatar] foto cargada OK:', img?.src);
  }
  /** Badge "✓" del carnet: el del contrato en curso (el de un contrato dado de baja no cuenta). */
  carnetGeneradoUI = computed<boolean>(() => {
    const cand = this.candidatoSeleccionado();
    const proc = procesoContratoEnCurso(cand) ?? procesoVigente(cand);
    return proc?.contrato?.carnet_generado === true;
  });

  tieneExamenMedicoUI = computed(() => !!this.examenMedicoDoc());
  /** True si el candidato ya tiene exámenes médicos registrados en el proceso */
  examenesYaCargados = computed(() => {
    const cand = this.candidatoSeleccionado();
    const em = cand?.entrevistas?.[0]?.proceso?.examen_medico;
    if (!em) return false;
    try {
      const exams = typeof em.examenes === 'string' ? JSON.parse(em.examenes) : em.examenes;
      return Array.isArray(exams) && exams.length > 0;
    } catch { return false; }
  });
  /** Certificado ARL del proceso en curso (los del legacy y de contratos anteriores no cuentan). */
  readonly arlDocDelProceso = computed<ServerDocInfo | null>(() => {
    const p = this.procesoContratacion();
    return this.arlDocs().find((d) => esCertificadoArlDelProceso(d as any, p?.id, p?.arl?.documento_id)) ?? null;
  });
  tieneArlUI = computed(() => !!this.arlDocDelProceso());

  // Helpers para badges
  badge(kind: BioKind) { return this.tiene(kind) ? '✓' : '✗'; }
  badgeColor(kind: BioKind) { return this.tiene(kind) ? 'primary' : 'warn'; }
  tiene(kind: BioKind): boolean {
    return !!(this.bioLocal(kind) || this.getBioUrl(kind));
  }

  sede = signal<string>('');
  // Un archivo por examen seleccionado (mapeo por índice)
  examFiles = signal<File[]>([]);

  readonly typeMap: Record<string, number> = { examenesMedicos: 32, arl: 30 };

  /**
   * IPS que practican los exámenes. Estaban escritas a mano en la plantilla, una
   * `mat-option` por línea; aquí son datos para poder pasárselas al desplegable
   * con buscador. La lista es la misma, en el mismo orden.
   */
  readonly IPS_OPCIONES: readonly string[] = [
    'JAVAP', 'ESTRATEGO', 'HELSEN', 'ASISTIR', 'SIGMEDICAL', 'PORSALUD',
    'ASTON MEDICAL', 'ACR VITAL', 'SANILAB', 'KAREN SOTELO',
    'JOHON VLADIMIR CRISTANCHO',
  ];

  /** Laboratorios. Como la de IPS más 'NO APLICA', que allí no aplica. */
  readonly IPSLAB_OPCIONES: readonly string[] = [
    'JAVAP', 'ESTRATEGO', 'HELSEN', 'ASISTIR', 'SIGMEDICAL', 'PORSALUD',
    'ASTON MEDICAL', 'ACR VITAL', 'SANILAB', 'NO APLICA', 'KAREN SOTELO',
    'JOHON VLADIMIR CRISTANCHO',
  ];

  readonly filteredExamOptions: string[] = [
    'Exámen Ingreso', 'Colinesterasa', 'Glicemia Basal', 'Perfil lípidico', 'Visiometria', 'Optometría', 'Audiometría',
    'Espirometría', 'Sicometrico', 'Frotis de uñas', 'Frotis de garganta', 'Cuadro hematico', 'Creatinina', 'TGO',
    'Coprológico', 'Osteomuscular', 'Quimico (Respiratorio - Dermatologico)', 'Tegumentaria', 'Cardiovascular',
    'Trabajo en alturas (Incluye test para detección de fobia a las alturas: El AQ (Acrophobia Questionnaire) de Cohen)',
    'Electrocardiograma (Sólo aplica para mayores de 45 años)', 'Examen Médico', 'HEPATITIS A Y B', 'TETANO VACUNA T-D',
    'Exámen médico integral definido para conductores',
  ];

  /**
   * Abreviatura que se manda como `sede_abbr` para que el backend resuelva el
   * rango de numeración del contrato (ALIAS_OFICINA en codigo_contrato.py).
   *
   * Deben estar LAS 19 oficinas de `GET /gestion_contratacion/oficinas/`.
   * Faltaban SOTAQUIRA y ZIPAQUIRÁ: no rompía porque `normalizarSedeAbbr` cae
   * al nombre crudo y el backend lo normaliza igual, pero dejaba dos sedes
   * fuera del mapa sin razón.
   */
  private readonly abreviaciones: Record<string, string> = {
    ADMINISTRATIVOS: 'ADM', ANDES: 'AND', BOSA: 'BOS', CARTAGENITA: 'CAR',
    FACA_PRIMERA: 'FPR', FACA_PRINCIPAL: 'FPC', FONTIBÓN: 'FON', FORANEOS: 'FOR',
    FUNZA: 'FUN', MADRID: 'MAD', MONTE_VERDE: 'MV', ROSAL: 'ROS', SOACHA: 'SOA',
    SOTAQUIRA: 'SOT', SUBA: 'SUB', TOCANCIPÁ: 'TOC', USME: 'USM',
    VIRTUAL: 'VIRTUAL', ZIPAQUIRÁ: 'ZIP'
  };

  // ───────── DI ─────────
  private fb = inject(FormBuilder);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private readonly solicitudes = inject(SolicitudesAprobacionService);
  private snack = inject(MatSnackBar);
  private dialog = inject(MatDialog);
  private destroyRef = inject(DestroyRef);
  private readonly registroVista = inject(RegistroVistaCaso);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly docSvc = inject(GestionDocumentalService);

  private util = inject(UtilityServiceService);
  private pdfSvc = inject(PdfService);
  private registroProceso = inject(RegistroProcesoContratacion);
  private homeService = inject(HomeService);
  private readonly accesoCandidato = inject(AccesoCandidatoService);
  /** Las rutas de archivos del backend no se pueden pintar tal cual: ver el servicio. */
  private readonly archivos = inject(ArchivosBackendService);
  private electronWindow = inject(ElectronWindowService);
  private platformId = inject(PLATFORM_ID);
  private isBrowser = signal(false);
  private seleccionEstado = inject(SeleccionEstadoService);
  private reportesSvc = inject(ReportesService);
  private robotsSvc = inject(RobotsService);
  private hiringSvc = inject(HiringService);
  private readonly examenApi = inject(ExamenMedicoApi);
  private readonly identidadExamenApi = inject(ExamenIdentidadApi);
  private readonly arlApi = inject(ArlApi);
  private readonly permisos = inject(PermissionsService);
  /**
   * «Cerrar contratación» lleva al módulo «Cierre de contratación» (V182, 24-nov-2026). Solo lo
   * ve quien puede leer ESE módulo (fail-closed: con el árbol viejo en caché, sin el módulo,
   * no sale hasta volver a entrar). Antes dependía de leer el Reporte de Contratación.
   */
  readonly puedeCerrarContratacion = this.permisos.canReadExactRoute('/dashboard/hiring/cierre-contratacion');
  private readonly docsParametrizados = inject(DocumentosParametrizadosService);

  /**
   * El candidato quedó EN ESPERA de vacante o NO APLICA (observación del
   * evaluador): se bloquean los Exámenes de ingreso hasta que aplique.
   */
  readonly bloqueado = this.seleccionEstado.bloqueado;
  readonly motivoBloqueo = this.seleccionEstado.motivoBloqueo;

  /**
   * True cuando el candidato consultado tiene un CONTRATO ACTIVO REAL. Mientras
   * lo tenga no puede avanzar al resto del pipeline (Antecedentes, Selección,
   * Exámenes, Contratación): primero hay que darle de baja ese contrato
   * (pill verde "Contrato activo" del header o el botón del banner).
   *
   * OJO: la fila de Contrato puede existir SIN contratación (el backend la crea
   * al reservar el código y nace con contrato_activo=true por default). Solo
   * bloquea si el proceso llegó a contratado=true o hay fecha_ingreso
   * (ver contrato.rules.ts).
   */
  readonly contratoActivo = computed<boolean>(() =>
    tieneContratoActivoReal(this._procesoContrato())
    && contratoFirmado(this._procesoDeLaFirma(), this.firmaContrato())
    // Grupo F (foráneos, 2026-11-30): firman PRIMERO y se llenan después; firmado sin «Contratar»
    // todavía no es un contrato cerrado, así que no se cierran Contratación ni Documentos.
    && !(this._procesoContrato()?.examen_bloqueo?.grupo_foraneos === true && this._procesoContrato()?.contratado !== true)
  );

  /** Contra qué proceso se mide la firma del contrato del header (ver procesoDeLaFirma). */
  private readonly _procesoDeLaFirma = computed<any>(() =>
    procesoDeLaFirma(this.candidatoSeleccionado(), this._procesoContrato())
  );

  /**
   * Firma del contrato en curso (ms-templates), por correo o en la oficina (ver firmaDelContrato);
   * null = ninguna o sin consultar.
   */
  readonly firmaContrato = signal<FirmaVigente | null>(null);

  /**
   * Proceso del que se lee el contrato. NO es necesariamente el de la primera
   * entrevista: cuando la persona vuelve y se le abre un turno nuevo, esa
   * entrevista puede no tener proceso todavía y el contrato sigue en la
   * anterior (ver procesoDelContrato).
   */
  private readonly _procesoContrato = computed<any>(() =>
    procesoDelContrato(this.candidatoSeleccionado())
  );

  /** Contrato que se tramita: el del header salvo tras una baja (ver procesoContratoEnCurso). */
  private readonly _procesoContratoEnCurso = computed<any>(() =>
    procesoContratoEnCurso(this.candidatoSeleccionado())
  );

  /** Estado del pill de contrato del header: activo / retirado / en_tramite / sin_fila. */
  readonly contratoPill = computed(() =>
    estadoContratoPill(this._procesoContrato())
  );

  /** La fila de contrato que pinta el header (fecha de retiro, código...). */
  readonly contratoHeader = computed<any>(() => this._procesoContrato()?.contrato ?? null);

  /**
   * Detalle del contrato activo (empresa usuaria, finca, ingreso, código, temporal y firma)
   * para el banner y el tooltip del pill "Contratado" (novedad 2026-11-10). Mismo proceso
   * que el pill; null si no hay contrato activo real. Ver contrato-activo.aviso.ts.
   */
  readonly detalleContrato = computed<DetalleContratoActivo | null>(() => {
    // Si el proceso del contrato es la copia del sistema viejo de otro del mismo ingreso, el texto
    // sale del original (código, finca, firma): ver contratoOriginal (2026-11-11).
    const proc = this._procesoDeLaFirma();
    return detalleContratoActivo(proc, contratoFirmado(proc, this.firmaContrato()));
  });
  readonly lineaContratoBanner = computed<string>(() => lineaDetalleContrato(this.detalleContrato()));
  readonly tooltipContratoPill = computed<string>(() => tooltipContratoActivo(this.detalleContrato()));

  // ───────── Override "Modificar de todas formas" ─────────
  /**
   * Override por sesión/candidato: permite EDITAR el pipeline de una persona con
   * contrato activo SIN darle de baja. Es una edición pura forward-only; el
   * backend (guard `modificacion_forzada` en update-by-document) NO reinicia
   * banderas ni abre proceso/entrevista nuevos, y sella quién/cuándo. Se reinicia
   * al cambiar de candidato (ver onCandidatoSeleccionado).
   */
  readonly modificacionForzada = signal(false);

  /**
   * El usuario cerró el aviso ámbar de "Edición forzada habilitada". Solo oculta
   * el banner: el override sigue activo. Vuelve a mostrarse al reactivar el
   * override o al cambiar de candidato.
   */
  readonly avisoForzadaOculto = signal(false);

  /**
   * Último NO APLICA de la persona, de cualquier proceso (`no_aplica_previo` de
   * `by-document?full=1`). Al volver a presentarse se le abre un proceso nuevo y
   * el veredicto viejo ya no está en `entrevistas[0]`: sin esto nadie se entera.
   */
  readonly noAplicaPrevio = computed<{
    proceso_id: number; es_proceso_actual: boolean;
    motivo: string | null; evaluador: string | null; fecha: string | null;
  } | null>(() => this.candidatoSeleccionado()?.no_aplica_previo ?? null);

  /** El usuario cerró el aviso de NO APLICA; vuelve al cambiar de candidato. */
  readonly avisoNoAplicaOculto = signal(false);

  /**
   * El robot de ADRES reporta a la persona en régimen especial o de excepción
   * (`regimen_excepcion` de `/Robots/resultados-antecedentes`). Aviso ámbar, no
   * bloquea: quien contrata tiene que saberlo antes de afiliarla.
   */
  readonly regimenExcepcion = signal<RegimenExcepcionAdres | null>(null);
  readonly avisoRegimenOculto = signal(false);
  private regimenExcepcionDoc = '';

  /** Pide a ms-automation el régimen que dejó el robot de ADRES. */
  private cargarRegimenExcepcion(doc: string, tipoDoc: string | null, forzar = false): void {
    if (!forzar && doc === this.regimenExcepcionDoc) return;
    this.regimenExcepcionDoc = doc;
    if (forzar) RecruitmentPipelineComponent.regimenCache.delete(doc);
    // Ya revisada en esta sesión: el aviso sale al instante.
    const enCache = RecruitmentPipelineComponent.regimenCache.get(doc);
    this.regimenExcepcion.set(enCache ?? null);
    if (!doc || enCache !== undefined) return;

    // ms-automation ya lee la observación del PDF de ADRES (el robot no la
    // transcribe) y la deja escrita: el navegador no descarga nada.
    this.robotsSvc.getResultadosAntecedentes(doc, tipoDoc).subscribe({
      next: (r) => {
        const rx = r?.regimen_excepcion ?? null;
        RecruitmentPipelineComponent.regimenCache.set(doc, rx);
        if (this.regimenExcepcionDoc === doc) this.regimenExcepcion.set(rx);
      },
      // Sin resultados no hay aviso; no es un error para el operador.
      error: () => { },
    });
  }

  /** Resultado por cédula en esta sesión (null = revisada, sin excepción). */
  private static readonly regimenCache = new Map<string, RegimenExcepcionAdres | null>();

  /**
   * Persona de 40 años o más sin semanas cotizadas en el proceso (novedad 2026-11-11): hay que
   * saberlas, salen en la ficha técnica. Se apaga solo al guardarlas en Antecedentes (la recarga
   * del candidato las trae). Ver semanas-cotizadas.aviso.ts.
   */
  readonly avisoSemanas = computed<AvisoSemanasCotizadas | null>(() =>
    avisoSemanasCotizadas(this.candidatoSeleccionado()));
  /** El usuario cerró el aviso de semanas; vuelve al cambiar de candidato. */
  readonly avisoSemanasOculto = signal(false);

  /** Lleva a Selección › Antecedentes, donde se escriben las semanas cotizadas. */
  irAAntecedentes(): void {
    const sub = this.subSeleccion.find(s => s.id === 'antecedentes');
    if (sub) this.abrirSubSeleccion(sub);
  }

  /**
   * El aviso de semanas sale como MODAL, no como banner (pedido de la oficina, 2026-11-12).
   * Conserva su turno en la cola de avisos: se abre cuando le toca (avisoActual) y cerrarlo,
   * con cualquier botón, Esc o clic afuera, es darlo por visto para esta persona
   * (avisoSemanasOculto), igual que la X del banner. Una vez abierto no se cierra solo porque
   * llegue tarde otro aviso que va antes en la cola (ADRES, firma del contrato): eso lo haría
   * parpadear. Solo se cierra solo si la persona cambia o el dato ya no falta.
   */
  private dialogSemanas: MatDialogRef<AvisoDialogComponent, boolean> | null = null;
  private dialogSemanasDoc = '';

  /** Lo llama el effect del constructor; separado para poder probarlo sin montar la pantalla. */
  sincronizarDialogSemanas(): void {
    const doc = String(this.candidatoSeleccionado()?.numero_documento ?? '').trim();
    if (this.dialogSemanas && (!this.avisoSemanas() || this.dialogSemanasDoc !== doc)) {
      this.cerrarDialogSemanas();
    }
    if (this.avisoActual() === 'semanas' && !this.dialogSemanas) this.abrirDialogSemanas(doc);
  }

  private abrirDialogSemanas(doc: string): void {
    const sc = this.avisoSemanas();
    if (!sc) return;
    const puedeIr = !this.bloqueoContratoTabs();
    // El nombre lo pone otro effect que puede correr después de este: se recalcula aquí.
    this.getFullName();
    const ref = this.dialog.open<AvisoDialogComponent, AvisoDialogData, boolean>(AvisoDialogComponent, {
      data: {
        icono: 'warning',
        titulo: 'Faltan las semanas cotizadas',
        html: htmlAvisoSemanas(this.nombreCandidato, sc, this.textoColaAvisos()),
        textoConfirmar: puedeIr ? 'Ir a Antecedentes' : 'Entendido',
        textoCancelar: puedeIr ? 'Ahora no' : undefined,
      },
      autoFocus: 'dialog',
      restoreFocus: false,
    });
    this.dialogSemanas = ref;
    this.dialogSemanasDoc = doc;
    ref.afterClosed().subscribe(ir => {
      // Cerrado por cerrarDialogSemanas (cambió la persona o ya no aplica): no es del usuario.
      if (this.dialogSemanas !== ref) return;
      this.dialogSemanas = null;
      this.avisoSemanasOculto.set(true);
      if (ir === true && !this.bloqueoContratoTabs()) this.irAAntecedentes();
    });
  }

  private cerrarDialogSemanas(): void {
    const ref = this.dialogSemanas;
    this.dialogSemanas = null;
    ref?.close();
  }

  // ───────── Avisos de la persona, uno a la vez (2026-11-11) ─────────
  /**
   * Avisos que tocan a la persona abierta, en orden. Antes salían todos apilados; ahora se ve
   * UNO y al cerrarlo aparece el siguiente (pedido de la oficina). El de contrato activo no se
   * cierra: es el bloqueo y lleva las dos salidas, así que los demás esperan a que se dé de baja
   * o se use «Modificar de todas formas» (que lo vuelve el aviso ámbar, este sí cerrable).
   * El de formulario incompleto solo entra con la Entrevista abierta (ver avisoFormularioEntrevista).
   */
  readonly colaAvisos = computed<AvisoCabecera[]>(() => {
    const cola: AvisoCabecera[] = [];
    if (this.contratoActivo() && !(this.modificacionForzada() && this.avisoForzadaOculto())) cola.push('contrato');
    if (this.noAplicaPrevio() && !this.avisoNoAplicaOculto()) cola.push('noAplica');
    if (this.regimenExcepcion() && !this.avisoRegimenOculto()) cola.push('regimen');
    if (this.avisoSemanas() && !this.avisoSemanasOculto()) cola.push('semanas');
    if (this.avisoFormularioEntrevista()) cola.push('formulario');
    return cola;
  });

  /** El aviso que se muestra ahora (null = ninguno). */
  readonly avisoActual = computed<AvisoCabecera | null>(() => this.colaAvisos()[0] ?? null);

  /** Línea al pie del aviso visible cuando hay más esperando ('' si es el único). */
  readonly textoColaAvisos = computed<string>(() => {
    const resto = this.colaAvisos().length - 1;
    if (resto < 1) return '';
    const cuantos = resto === 1 ? 'Hay 1 aviso más' : `Hay ${resto} avisos más`;
    return this.avisoActual() === 'contrato' && !this.modificacionForzada()
      ? `${cuantos} de esta persona: aparece${resto === 1 ? '' : 'n'} al dar de baja o al usar «Modificar de todas formas».`
      : `${cuantos}: al cerrar este aparece el siguiente.`;
  });

  // ───────── Estado del registro (punto 2 del informe a Selección, 2026-11-04) ─────────
  /**
   * Solo registro / a medias «paso X de 22» / completo, con las secciones que le
   * faltan. Lo calcula ms-hr (mismo cálculo que la cola del día) y se pide en
   * cada carga de la ficha: la Entrevista va llenando secciones.
   */
  readonly estadoFormulario = signal<EstadoFormulario | null>(null);
  readonly avisoFormularioOculto = signal(false);
  private estadoFormularioDoc = '';
  private estadoFormularioSeq = 0;

  private cargarEstadoFormulario(doc: string, tipoDoc: string | null): void {
    const seq = ++this.estadoFormularioSeq;
    if (doc !== this.estadoFormularioDoc) {
      this.estadoFormularioDoc = doc;
      this.estadoFormulario.set(null);
      this.avisoFormularioOculto.set(false);
    }
    if (!doc) return;
    this.registroProceso.getEstadoFormulario(doc, tipoDoc).subscribe({
      next: (e) => {
        if (seq === this.estadoFormularioSeq && tieneEstadoFormulario(e)) this.estadoFormulario.set(e);
      },
      // Sin estado se pinta la píldora de siempre (formulario_paso/completo).
      error: () => { },
    });
  }

  readonly etiquetaEstadoFormulario = etiquetaEstadoFormulario;
  readonly tooltipEstadoFormulario = tooltipEstadoFormulario;
  readonly claseEstadoFormulario = claseEstadoFormulario;
  readonly iconoEstadoFormulario = iconoEstadoFormulario;

  /**
   * Aviso al abrir la Entrevista: el formulario del candidato no está completo y
   * esto es lo que falta. No bloquea (la Entrevista puede completar los datos).
   */
  readonly avisoFormularioEntrevista = computed<EstadoFormulario | null>(() => {
    const e = this.estadoFormulario();
    if (!e || e.estado_formulario === 'COMPLETO' || this.avisoFormularioOculto()) return null;
    // Con lo que llenó retenido en «Cambios por aprobar» no se dice «le falta»: lo envió
    // y confundía (2026-11-09). Se aplica o descarta en la bandeja de la oficina (11-17).
    if ((e.cambios_por_aprobar ?? 0) > 0) return null;
    return this.subSeleccionActivo() === 'entrevista' ? e : null;
  });

  /** Auditoría del override para mostrar en el banner (la fecha la sella el servidor). */
  readonly overrideAuditNombre = signal<string>('');
  readonly overrideAuditFecha = signal<string | null>(null);

  /**
   * Los tabs se bloquean por contrato activo REAL, SALVO que el usuario active el
   * override "Modificar de todas formas".
   */
  readonly bloqueoContratoTabs = computed<boolean>(() =>
    this.contratoActivo() && !this.modificacionForzada()
  );

  /**
   * Activa el override. Muestra el sello de auditoría PREVIO si el proceso ya trae
   * uno; el sello nuevo lo confirma el servidor al primer guardado en este modo.
   */
  activarModificacionForzada(): void {
    this.modificacionForzada.set(true);
    this.avisoForzadaOculto.set(false);
    const proc = this.candidatoSeleccionado()?.entrevistas?.[0]?.proceso;
    this.overrideAuditNombre.set(proc?.modificado_por || '');
    this.overrideAuditFecha.set(proc?.modificado_en || null);
  }

  /** Cierra el aviso de edición forzada sin desactivar el override. */
  ocultarAvisoForzada(): void {
    this.avisoForzadaOculto.set(true);
  }

  /** Nombre del usuario logueado (localStorage `user`) para la auditoría del override. */
  usuarioActual(): string {
    try {
      const raw = getLocalStorageItem('user');
      if (!raw) return '';
      const u = JSON.parse(raw);
      const nom = [u?.datos_basicos?.nombres, u?.datos_basicos?.apellidos]
        .filter(Boolean).join(' ').trim();
      if (nom) return nom;
      const alt = [u?.primer_nombre, u?.primer_apellido].filter(Boolean).join(' ').trim();
      return alt || String(u?.numero_de_documento ?? '');
    } catch {
      return '';
    }
  }

  /** Qué falta de "Pago y Transporte" para poder generar la documentación. */
  /**
   * Qué falta de "Pago y Transporte" para poder generar la documentación.
   *
   * Se lee de `_procesoContrato()`, la MISMA fuente que el pill de contrato del
   * header y que `fechaIngresoContrato`. Antes miraba `entrevistas[0].proceso`
   * a secas y eso bloqueaba el botón de por vida a quien tuviera un turno nuevo:
   * esa entrevista puede no tener proceso todavía (o ser de otra vacante) y el
   * contrato sigue en la anterior, así que salían los 11 campos como faltantes
   * aunque estuvieran guardados. Es el mismo error que ya obligó a escribir
   * `procesoDelContrato()` (casos CC 1097727446 y CC 1128324722).
   */
  readonly faltantesPagoTransporte = computed<string[]>(() =>
    faltantesDePagoTransporte(this.procesoContratacion()?.contrato)
  );

  /**
   * Proceso sobre el que trabaja la pestaña CONTRATACIÓN (pago y transporte,
   * datos de obra, generar código). Es también el `proceso_id` que se le manda
   * al backend, para que leer y guardar no puedan caer en procesos distintos.
   *
   * La regla la marca el override "Modificar de todas formas":
   *
   *  - Con override → se está EDITANDO un contrato vigente. Una persona con
   *    contrato activo tiene los tabs bloqueados, así que la ÚNICA forma de
   *    llegar aquí es habiendo pulsado "Modificar de todas formas". Se opera
   *    sobre el proceso que tiene el contrato. Es lo que el backend ya dice
   *    hacer en este modo ("edición pura sobre el proceso EXISTENTE").
   *
   *  - Sin override → no hay contrato activo bloqueando, así que es una
   *    contratación NUEVA sobre el turno abierto. El contrato anterior, si
   *    existe, queda intacto como histórico.
   *
   * Antes la pestaña LEÍA de `_procesoContrato()` (que prefiere el contrato
   * real y activo, o sea el viejo) y GUARDABA donde el backend resolviera por
   * su cuenta (la última entrevista, o sea el turno nuevo). Escribía en uno y
   * leía del otro: llenabas forma de pago, decía "guardado", y al volver los
   * campos seguían faltando.
   */
  readonly procesoContratacion = computed<any>(() =>
    this.modificacionForzada()
      ? (this._procesoContrato() ?? this._proceso())
      : (this._proceso() ?? this._procesoContrato())
  );

  // ───────── Prueba técnica (pill del header) ─────────

  /**
   * Proceso del que se lee el estado del candidato.
   *
   * NO es `entrevistas[0].proceso` a secas: una entrevista puede existir sin
   * proceso (el formulario público abre una nueva cuando la anterior quedó
   * terminal, y el proceso nace cuando alguien la atiende aquí). Si se leyera
   * la posición 0 a ciegas, a esa gente se le veía todo vacío.
   */
  private readonly _proceso = computed<any>(() =>
    procesoVigente(this.candidatoSeleccionado())
  );

  /** Proceso cuyo candado de remisión se muestra (aviso de la remisión con dueño). */
  readonly procesoIdRemision = computed<number | null>(() => {
    const id = Number(this._proceso()?.id);
    return Number.isFinite(id) && id > 0 ? id : null;
  });

  /**
   * Procesos cuyas solicitudes pendientes muestra el pill «… en solicitud» (28-nov): el vigente
   * (remisión) y el del contrato (baja), que no siempre son el mismo.
   */
  readonly procesosSolicitud = computed<number[]>(() =>
    [this.procesoIdRemision(), Number(this._procesoContrato()?.id)]
      .filter((x): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0));

  /** El pill solo aparece si hay vacante remitida y es de tipo prueba técnica. */
  readonly esPruebaTecnica = computed<boolean>(() => esVacanteDePruebaTecnica(this._proceso()));

  readonly resultadoPrueba = computed(() => resultadoDePruebaTecnica(this._proceso()));
  readonly pasoPrueba = computed<boolean>(() => this.resultadoPrueba() === 'paso');
  readonly noPasoPrueba = computed<boolean>(() => this.resultadoPrueba() === 'no_paso');
  readonly noSePresentoPrueba = computed<boolean>(() => this.resultadoPrueba() === 'no_se_presento');

  /**
   * Exámenes de ingreso exige que la prueba técnica esté APROBADA.
   *
   * Solo aplica cuando la vacante remitida es de prueba técnica: en
   * "Contratación inmediata" no hay prueba que pasar, así que el paso sigue
   * abierto como hasta ahora. Mandar a exámenes —que cuestan dinero y cita— a
   * quien todavía no aprobó era el error que esto cierra.
   */
  readonly examenesBloqueadosPorPrueba = computed<boolean>(
    () => this.esPruebaTecnica() && !this.pasoPrueba(),
  );

  /** Motivo único del bloqueo por prueba técnica pendiente, para rail y pestaña. */
  readonly MOTIVO_PRUEBA_PENDIENTE =
    'Primero registra que pasó la prueba técnica (Selección → Remisión)';

  /**
   * Exámenes de ingreso tampoco se abre con la Remisión a medias: vacante,
   * tipo y los datos que pide ese tipo (ver `publicarAvanceRemision` en
   * help-information). Se lee del avance que publica la pestaña; mientras no
   * lo ha publicado no se cierra, para no parpadear al cambiar de persona.
   */
  readonly remisionIncompleta = computed<boolean>(() => {
    const a = this.nav.avance('remision');
    return !!a && a.total > 0 && a.hechos < a.total;
  });

  readonly motivoRemisionIncompleta = computed<string>(() => {
    const a = this.nav.avance('remision');
    const faltan = a ? a.total - a.hechos : 0;
    return `Primero completa la Remisión: ${faltan === 1 ? 'falta 1 dato' : `faltan ${faltan} datos`}`
      + ' (Selección → Remisión)';
  });

  /** Por qué Exámenes de ingreso está cerrado (prueba técnica o remisión), o null. */
  readonly motivoExamenesCerrados = computed<string | null>(() => {
    if (this.examenesBloqueadosPorPrueba()) return this.MOTIVO_PRUEBA_PENDIENTE;
    if (this.remisionIncompleta()) return this.motivoRemisionIncompleta();
    return null;
  });

  readonly examenesCerrados = computed<boolean>(() => this.motivoExamenesCerrados() !== null);

  /**
   * La Entrevista no se abre sin la identidad completa: cédula cargada, correo
   * comprobado, huella y foto (el 100 % de Cédula & Huella). Mientras el paso
   * aún pregunta al servidor no se cierra, para no parpadear con cada persona.
   */
  readonly entrevistaBloqueadaPorIdentidad = computed<boolean>(() => {
    const r = this.nav.requisitosIdentidad();
    return r.resuelto && r.faltantes.length > 0;
  });

  readonly motivoEntrevistaCerrada = computed<string>(() =>
    `Para abrir la Entrevista falta: ${this.nav.requisitosIdentidad().faltantes.join(', ')}`
    + ' (Selección → Cédula & Huella)');

  /** ¿Este sub-paso del rail está cerrado (prueba técnica, ARL o identidad)? */
  subBloqueadoPorPrueba(sub: SubPasoSeleccion): boolean {
    if (sub.id === 'entrevista') return this.entrevistaBloqueadaPorIdentidad();
    if (sub.id === 'arl') return this.motivoArlCerrado() !== null;
    return sub.id === 'examenes' && this.examenesCerrados();
  }

  /** Tooltip del paso cerrado en el rail. */
  motivoSubCerrado(sub: SubPasoSeleccion): string | null {
    if ((sub.id === 'arl' || sub.id === 'examenes') && this.contratacionExcepcional()) {
      return this.procesoContratacion()?.examen_bloqueo?.grupo_foraneos === true ? this.MOTIVO_GRUPO_F : this.MOTIVO_EXCEPCIONAL;
    }
    if (sub.id === 'arl') return this.motivoArlCerrado();
    if (sub.id === 'entrevista') {
      return this.entrevistaBloqueadaPorIdentidad() ? this.motivoEntrevistaCerrada() : null;
    }
    return sub.id === 'examenes' ? this.motivoExamenesCerrados() : null;
  }

  readonly etiquetaPrueba = computed<string>(() => etiquetaPruebaTecnica(this._proceso()));

  readonly tooltipPrueba = computed<string>(() => {
    const proc = this._proceso();
    switch (resultadoDePruebaTecnica(proc)) {
      case 'paso':
        return 'Pasó la prueba técnica. Click para cambiar el resultado';
      case 'no_paso': {
        const motivo = proc?.motivo_no_paso_prueba_tecnica;
        return motivo ? `No pasó la prueba. Motivo: ${motivo}` : 'No pasó la prueba. Click para cambiar el resultado';
      }
      case 'no_se_presento': {
        const motivo = proc?.motivo_no_se_presento_prueba_tecnica;
        return motivo
          ? `No se presentó a la prueba. Motivo: ${motivo}`
          : 'No se presentó a la prueba técnica. Click para cambiar el resultado';
      }
      default:
        return 'Click para registrar el resultado de la prueba técnica';
    }
  });

  // ───────── Examen médico (pill del header) ─────────
  // Independiente de `examenes_medicos` (que solo dice que se cargaron): esto
  // registra CÓMO salió. Mismos tres resultados que la prueba técnica.
  readonly resultadoExamen = computed<'sin_resultado' | 'paso' | 'no_paso' | 'no_se_presento'>(() => {
    const proc = this._proceso();
    if (proc?.no_paso_examen_medico === true) return 'no_paso';
    if (proc?.no_se_presento_examen_medico === true) return 'no_se_presento';
    if (proc?.paso_examen_medico === true) return 'paso';
    return 'sin_resultado';
  });

  readonly etiquetaExamen = computed<string>(() => {
    switch (this.resultadoExamen()) {
      case 'paso': return 'Examen: pasó';
      case 'no_paso': return 'Examen: no pasó';
      case 'no_se_presento': return 'Examen: no se presentó';
      default: return 'Examen médico';
    }
  });

  readonly tooltipExamen = computed<string>(() => {
    const proc = this._proceso();
    switch (this.resultadoExamen()) {
      case 'paso':
        return 'Pasó el examen médico. Click para cambiar el resultado';
      case 'no_paso': {
        const motivo = proc?.motivo_no_paso_examen_medico;
        return motivo ? `No pasó el examen. Motivo: ${motivo}` : 'No pasó el examen médico. Click para cambiar';
      }
      case 'no_se_presento': {
        const motivo = proc?.motivo_no_se_presento_examen_medico;
        return motivo
          ? `No se presentó al examen. Motivo: ${motivo}`
          : 'No se presentó al examen médico. Click para cambiar';
      }
      default:
        return 'Click para registrar el resultado del examen médico';
    }
  });

  // ───────── Examen médico requerido para contratar (pedido #10) ─────────
  // La pestaña Contratación se cierra hasta que el proceso tenga el PDF del
  // examen y un concepto APTO / APTO CON RESTRICCIONES. Solo para procesos
  // creados desde la fecha de corte (`examen_bloqueo.aplica`, lo decide ms-hr),
  // y un ADMIN puede saltarlo con motivo. El backend aplica la misma regla al
  // pasar a contratado (409 EXAMEN_MEDICO_REQUERIDO): esto es la ayuda en
  // pantalla, no la seguridad.

  /** Los cuatro conceptos del selector. Sin valor por defecto. */
  readonly CONCEPTOS_EXAMEN = CONCEPTOS_EXAMEN;
  readonly etiquetaConcepto = etiquetaConcepto;

  /** Concepto elegido en Salud ocupacional (se guarda solo al cambiar). */
  readonly conceptoForm = signal<ConceptoExamen | null>(null);

  /** Hoy en hora local (AAAA-MM-DD): tope de la fecha del examen, que no puede ser futura. */
  readonly hoyIso = (() => {
    const d = new Date();
    const dos = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
  })();

  /** Estado del examen del proceso que se va a contratar. */
  readonly estadoExamen = computed<EstadoExamen>(() => {
    const proc = this.procesoContratacion();
    // El concepto en pantalla es el del último proceso (el que edita Salud
    // ocupacional); para otro proceso manda lo guardado.
    const ultimo = this.candidatoSeleccionado()?.entrevistas?.[0]?.proceso;
    const mismo = !!proc && !!ultimo && proc.id === ultimo.id;
    return evaluarExamen(proc, this.examenDocs(), mismo ? this.conceptoForm() : undefined);
  });

  readonly motivoBloqueoExamen = computed<string>(() => textoBloqueoExamen(this.estadoExamen()));

  // ───────── ARL del proceso (ms-hr V74, 2026-10-21) ─────────
  // Paso de Selección tras Exámenes. Desde el 2026-11-11 el certificado es
  // OPCIONAL: sin él se contrata, y la clase de riesgo sale del cargo de la
  // vacante remitida. Si lo cargaron incompleto la pestaña Contratación se
  // cierra, y su fecha de inicio contra la de ingreso la exige ms-hr al
  // contratar (409 ARL_REQUERIDA). Lo pinta `app-arl-afiliacion`.

  /** Estado de la ARL del proceso que se va a contratar. */
  readonly estadoArl = computed<EstadoArl>(() => evaluarArl(this.procesoContratacion()));

  /** Vacante de la remisión del proceso: de su cargo salen la clase de riesgo y el % ARL. */
  readonly publicacionContratacion = computed<number | string | null>(() => {
    const p = this.procesoContratacion();
    return p?.publicacion ?? p?.publicacion_id ?? null;
  });

  /**
   * La vacante del proceso es de CONTRATACIÓN EXCEPCIONAL (ms-automation V19_2): ms-hr
   * no exige examen ni ARL para contratar (`aplica=false` en los dos bloqueos) y aquí
   * los dos pasos quedan como no requeridos.
   */
  readonly contratacionExcepcional = computed<boolean>(() => {
    const p = this.procesoContratacion();
    return p?.examen_bloqueo?.excepcional === true || p?.arl_bloqueo?.excepcional === true;
  });

  readonly MOTIVO_GRUPO_F =
    'No requerido: la vacante es del grupo F (foráneos); solo se pide la firma de sus documentos.';

  readonly MOTIVO_EXCEPCIONAL =
    'No requerido: la vacante es de contratación excepcional (sin exámenes ni ARL).';

  /** Certificados ARL (tipo 30) del contrato en curso, del más reciente al más viejo. */
  readonly arlDocs = signal<ServerDocInfo[]>([]);

  /**
   * Por qué el paso ARL está cerrado, o null si está abierto. Se abre solo
   * cuando el examen médico deja contratar (apto, apto con restricciones, o
   * bloqueo saltado por un ADMIN).
   */
  readonly motivoArlCerrado = computed<string | null>(() => {
    if (this.bloqueoContratoTabs()) return 'Dé de baja el contrato activo o usa Modificar de todas formas para continuar';
    if (this.bloqueado()) return `Candidato ${this.motivoBloqueo()}: no se registra la ARL.`;
    const examenesCerrados = this.motivoExamenesCerrados();
    if (examenesCerrados) return examenesCerrados;
    if (this.estadoExamen().bloquea) {
      return 'Primero resuelve el examen médico cargado: concepto APTO o APTO CON RESTRICCIONES.';
    }
    return this.motivoArlPorExamen();
  });

  /** Por qué Contratación está cerrada (examen y/o ARL), para tooltips. */
  readonly motivoBloqueoContratacion = computed<string>(() =>
    [textoBloqueoExamen(this.estadoExamen()), textoBloqueoArl(this.estadoArl())].filter(Boolean).join('\n\n'));

  /** Lo que falta para contratar, examen y ARL juntos (banner de Contratación). */
  readonly faltantesContratacion = computed<string[]>(() => [
    ...(this.estadoExamen().bloquea ? this.estadoExamen().faltantes : []),
    ...(this.estadoArl().bloquea ? this.estadoArl().faltantes : []),
  ]);

  /** Aviso al intentar entrar a Contratación con el examen o la ARL pendientes. */
  async avisarBloqueoContratacion(): Promise<boolean> {
    if (this.estadoExamen().bloquea) return this.avisarBloqueoExamen();
    if (this.estadoArl().bloquea) return this.avisarBloqueoArl();
    return true;
  }

  async avisarBloqueoArl(): Promise<boolean> {
    const e = this.estadoArl();
    const lista = e.faltantes.map((f) => `<li>${f}</li>`).join('');
    const admin = this.esAdminUsuario();
    const r = await Swal.fire({
      icon: 'warning',
      title: 'Revisa el certificado de la ARL',
      html: `<p style="margin:0 0 8px">Al certificado cargado le falta:</p>
             <ul style="text-align:left;margin:0;padding-left:18px">${lista}</ul>
             <p style="margin:10px 0 0;font-size:13px;color:#666">Complétalo en <b>Selección → ARL</b>.</p>`,
      showCancelButton: admin,
      confirmButtonText: 'Ir a ARL',
      cancelButtonText: 'Saltar bloqueo (ADMIN)',
      confirmButtonColor: '#21263C',
      reverseButtons: true,
    });
    if (r.isConfirmed) {
      const arl = this.subSeleccion.find((s) => s.id === 'arl');
      if (arl) this.abrirSubSeleccion(arl);
      return false;
    }
    if (admin && r.dismiss === Swal.DismissReason.cancel) {
      const proc = this.procesoContratacion();
      if (!proc?.id) return false;
      const { value: motivo } = await Swal.fire<string>({
        icon: 'question',
        title: 'Saltar el bloqueo de la ARL',
        html: '<p style="margin:0;font-size:13px">Queda registrado a tu nombre, con la fecha y el motivo.</p>',
        input: 'textarea',
        inputPlaceholder: 'Motivo (obligatorio)',
        showCancelButton: true,
        confirmButtonText: 'Saltar bloqueo',
        cancelButtonText: 'Cancelar',
        reverseButtons: true,
        inputValidator: (v) => (!v || v.trim().length < 5) ? 'Escribe el motivo (mínimo 5 caracteres).' : undefined,
      });
      if (!motivo) return false;
      try {
        await firstValueFrom(this.arlApi.saltarBloqueo(proc.id, motivo.trim()));
        this.recargarCandidato();
        return true;
      } catch (err: any) {
        await Swal.fire({ icon: 'error', title: 'No se saltó el bloqueo', text: err?.error?.detail || 'Intenta de nuevo.' });
      }
    }
    return false;
  }

  /** La ARL cambió en el servidor: se relee la persona (candado) y el expediente (Documentos). */
  alGuardarArl(): void {
    const ced = String(this.candidatoSeleccionado()?.numero_documento ?? '').trim();
    if (ced) void this.refreshDocsDelCandidato(ced, true);
    this.recargarCandidato();
  }

  /**
   * Avance del paso ARL en el rail: certificado, ARL, fecha y tipo de cotizante. Sin
   * certificado el paso no se mide (es opcional desde el 2026-11-11): no suma ni resta.
   */
  private publicarAvanceArl(): void {
    if (this.contratacionExcepcional()) { this.nav.publicar('arl', { hechos: 1, total: 1 }); return; }
    const a = this.procesoContratacion()?.arl ?? null;
    if (!tieneCertificadoArl(a)) { this.nav.publicar('arl', { hechos: 0, total: 0 }); return; }
    this.nav.publicar('arl', { hechos: 4 - faltantesArl(a).length, total: 4 });
  }

  /** El examen quedó APLAZADO: el proceso sigue abierto, en espera. */
  readonly examenAplazado = computed<boolean>(() => this.conceptoForm() === 'APLAZADO');

  // ───────── Orden estricto de Salud ocupacional ─────────
  // 1) IPS principal + Lista de exámenes → 2) «Cargar examen» (sube el PDF ya,
  // sin tocar el concepto) → 3) concepto. Ver examen-medico.rules.ts.

  /** IPS y lista de exámenes en pantalla (el formulario no es una señal). */
  private readonly saludValores = signal<{ ips: unknown; exams: unknown; restricciones: unknown; fecha: unknown }>(
    { ips: '', exams: [], restricciones: '', fecha: '' });

  private syncSaludValores(): void {
    this.saludValores.set({
      ips: this.formGroup3?.get('ips')?.value ?? '',
      exams: this.formGroup3?.get('selectedExams')?.value ?? [],
      restricciones: this.formGroup3?.get('restricciones')?.value ?? '',
      fecha: this.formGroup3?.get('fechaExamen')?.value ?? '',
    });
  }

  /**
   * Por qué el examen no deja abrir la ARL (null si está completo): IPS, lista,
   * PDF, concepto que deja contratar, restricciones y fecha de realización. Lo
   * salta un ADMIN con el mismo salto del bloqueo del examen.
   */
  readonly motivoArlPorExamen = computed<string | null>(() => {
    if (this.contratacionExcepcional()) return null;
    if (this.estadoExamen().salto) return null;
    const v = this.saludValores();
    return textoFaltantesArl(faltantesExamenParaArl({
      ips: v.ips,
      examenes: v.exams,
      pdfCargado: this.pdfExamenDelProceso(),
      concepto: this.conceptoForm(),
      restricciones: v.restricciones,
      fechaExamen: v.fecha,
    }));
  });

  /** Obligatorios que faltan para poder cargar el PDF del examen. */
  readonly faltantesCargaExamen = computed<string[]>(() => {
    const v = this.saludValores();
    return faltantesParaCargarExamen(v.ips, v.exams);
  });
  readonly textoFaltantesCargaExamen = computed<string>(() => textoFaltantesCarga(this.faltantesCargaExamen()));
  readonly puedeAdjuntarExamen = computed<boolean>(() => this.faltantesCargaExamen().length === 0);

  /** Id del proceso al que se le cargó el PDF en esta sesión (no espera a releer). */
  private readonly examenSubidoEnProceso = signal<number | null>(null);
  /** «Cargar examen» en curso. */
  readonly subiendoExamen = signal(false);
  /** Último PDF cargado desde esta pantalla (para el estado junto al botón). */
  readonly ultimoExamenCargado = signal<{ nombre: string; procesoId: number | null } | null>(null);

  // ───────── Datos del examen (novedad de la oficina, 2026-11-11) ─────────
  // Temporal, fecha de realización y vigencia (±14 días del ingreso): ver
  // examen-validacion.rules.ts. La cédula y el nombre los decide ms-documents
  // (`bloquea`): un examen que no es de la persona no se carga.

  private readonly vacantesSvc = inject(VacantesService);

  /**
   * Fecha de ingreso contra la que se mide la vigencia: la del contrato o, mientras no la
   * haya, la que propone la vacante (la misma referencia del paso ARL, ms-hr).
   */
  readonly ingresoReferenciaExamen = signal<IngresoReferencia | null>(null);

  private readonly _efIngresoExamen = effect(() => {
    const id = this.procesoIdExamen();
    untracked(() => void this.leerIngresoReferencia(id));
  });

  private async leerIngresoReferencia(id = this.procesoIdExamen()): Promise<IngresoReferencia | null> {
    if (id == null) {
      this.ingresoReferenciaExamen.set(null);
      return null;
    }
    try {
      const e = await firstValueFrom(this.arlApi.estado(id));
      if (id !== this.procesoIdExamen()) return null; // cambió la persona
      const ref: IngresoReferencia = { fecha: e?.fecha_ingreso_referencia ?? null, origen: e?.fecha_ingreso_origen ?? null };
      this.ingresoReferenciaExamen.set(ref);
      return ref;
    } catch {
      if (id === this.procesoIdExamen()) this.ingresoReferenciaExamen.set(null);
      return null;
    }
  }

  /** Vigencia del examen: «Fecha realización» contra el ingreso (±14 días = alarma). */
  readonly vigenciaExamen = computed<ValidacionCampo | null>(() => {
    const fecha = String(this.saludValores().fecha ?? '').trim();
    return fecha ? validarVigencia(fecha, this.ingresoReferenciaExamen()) : null;
  });

  /** Fecha leída del examen cargado en esta sesión (para compararla con la escrita). */
  readonly lecturaExamen = signal<{ procesoId: number | null; fecha: FechaLeidaExamen } | null>(null);

  readonly avisoFechaLeida = computed<{ alerta: boolean; texto: string } | null>(() => {
    const l = this.lecturaExamen();
    if (!l || l.procesoId !== this.procesoIdExamen()) return null;
    const escrita = String(this.saludValores().fecha ?? '').slice(0, 10);
    const de = l.fecha.origen === 'EXAMEN' ? 'leída del certificado' : 'fecha de impresión del certificado';
    if (escrita && escrita !== l.fecha.fecha) {
      return { alerta: true, texto: `El examen cargado dice ${fechaCorta(l.fecha.fecha)} (${de}) y aquí está ${fechaCorta(escrita)}.` };
    }
    return { alerta: false, texto: `Fecha del examen cargado: ${fechaCorta(l.fecha.fecha)} (${de}).` };
  });

  /** La temporal del proceso: la del contrato o, sin él, la de la vacante remitida. */
  private async temporalEsperadaExamen(): Promise<TemporalEsperada | null> {
    const delContrato = temporalDe(this.procesoContratacion()?.contrato?.temporal);
    if (delContrato) return { temporal: delContrato, origen: 'CONTRATO' };
    const pub = this.publicacionContratacion();
    if (pub == null || pub === '') return null;
    try {
      const vac: any = await firstValueFrom(this.vacantesSvc.obtenerVacante(String(pub)));
      const t = temporalDe(vac?.temporal ?? vac?.empresa_temporal);
      return t ? { temporal: t, origen: 'VACANTE' } : null;
    } catch {
      return null;
    }
  }

  /** Temporal, ingreso y fecha escrita para validar el examen. Nada de esto frena la carga si falla. */
  private async contextoValidacionExamen(): Promise<ContextoValidacion> {
    const tope = <T>(p: Promise<T>, ms = 5000) =>
      Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);
    const [temporalEsperada, ingreso] = await Promise.all([
      tope(this.temporalEsperadaExamen()),
      tope(this.leerIngresoReferencia()),
    ]);
    return {
      temporalEsperada: temporalEsperada ?? null,
      ingreso: ingreso ?? this.ingresoReferenciaExamen(),
      fechaExamenCampo: String(this.formGroup3.get('fechaExamen')?.value ?? '').slice(0, 10) || null,
    };
  }

  /**
   * Deja el resultado de la verificación del documento ya subido. Si ms-documents dice que
   * no es de la persona (409, lo da de baja) devuelve el motivo: el examen NO se enlaza.
   * Un fallo o una demora del verificador no frena: el barrido lo revisa en unos minutos.
   */
  private async registrarIdentidadExamen(documentoId: number, justificacion: string | null): Promise<string | null> {
    const pedido = firstValueFrom(this.identidadExamenApi.registrar(documentoId, justificacion))
      .then(() => null)
      .catch((e: any) => {
        if (e?.status === 409 && e?.error?.codigo === 'EXAMEN_NO_ES_DE_LA_PERSONA') {
          return String(e.error.detail || e.error.motivo_bloqueo || 'El examen no es de esta persona.');
        }
        console.warn('[examen] verificación de identidad no registrada:', e);
        return null;
      });
    return Promise.race([pedido, new Promise<null>((r) => setTimeout(() => r(null), 15000))]);
  }

  // ───── Soporte de «Apto con restricciones» (tipo SOPORTE_RESTRICCIONES_MEDICAS, ms-documents V35) ─────

  private configExamen: Promise<ConfigExamen | null> | null = null;

  /** Id del tipo del soporte (se pide una vez); null si ms-documents aún no lo tiene. */
  private tipoSoporteRestricciones(): Promise<number | null> {
    this.configExamen ??= firstValueFrom(this.identidadExamenApi.config()).catch(() => {
      this.configExamen = null; // se reintenta la próxima vez
      return null;
    });
    return this.configExamen.then((c) => c?.tipo_soporte_restricciones ?? null);
  }

  /** Soportes de las restricciones del proceso en curso. */
  readonly soportesRestriccion = signal<ServerDocInfo[]>([]);
  readonly subiendoSoporte = signal(false);

  /** Elegir el PDF ya lo verifica y lo carga (el diálogo es la confirmación). */
  async alElegirSoporteRestricciones(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement | null;
    const file = input?.files?.[0] ?? null;
    if (input) input.value = ''; // el mismo archivo otra vez vuelve a disparar el cambio
    if (file) await this.cargarSoporteRestricciones(file);
  }

  async cargarSoporteRestricciones(file: File): Promise<void> {
    if (this.subiendoSoporte()) return;
    if (!this.pdfSvc.isPdf(file)) {
      await Swal.fire({ icon: 'info', title: 'El soporte debe ser un PDF' });
      return;
    }
    const cand = this.candidatoSeleccionado();
    const cedula = String(cand?.numero_documento ?? '').trim();
    if (!cedula) return;
    const tipo = await this.tipoSoporteRestricciones();
    if (tipo == null) {
      await Swal.fire({ icon: 'error', title: 'No se pudo cargar el soporte',
        text: 'Gestión documental todavía no tiene el tipo «Soporte de restricciones». Avisa a sistemas.' });
      return;
    }
    const identidad = await chequearIdentidadExamenes(
      this.identidadExamenApi, [{ nombre: 'Soporte de restricciones', file }], cedula,
      [cand?.primer_nombre, cand?.segundo_nombre, cand?.primer_apellido, cand?.segundo_apellido].filter(Boolean).join(' '),
      { queSeCarga: 'soporte',
        detalleCargaHtml: 'Se subirá al expediente de este proceso como <b>soporte de las restricciones</b> del examen.' });
    if (!identidad.continuar) return;

    const llave = this.claveSalud();
    const procesoId = this.procesoIdExamen();
    const nombre = `SOPORTE_RESTRICCIONES_${cedula}_${this.yyyymmdd()}.pdf`;
    this.subiendoSoporte.set(true);
    try {
      Swal.fire({ title: 'Cargando soporte…', allowOutsideClick: false, allowEscapeKey: false,
        didOpen: () => Swal.showLoading() });
      const subido: any = await firstValueFrom(this.docSvc.guardarDocumento(
        nombre, cedula, tipo, file, cand?.codigo_contrato || undefined,
        (cand?.tipo_doc ?? undefined) as string | undefined, procesoId));
      this.docSvc.invalidarDocumentos(cedula);
      if (llave === this.claveSalud()) await this.refreshDocsDelCandidato(cedula, true);
      Swal.close();
      await Swal.fire({
        icon: quedoEnEquipo(subido) ? 'info' : 'success',
        title: quedoEnEquipo(subido) ? 'Soporte guardado en el equipo, falta subir' : 'Soporte cargado',
        html: `<b>${nombre}</b>`,
        confirmButtonText: 'Ok',
      });
    } catch (err: unknown) {
      Swal.close();
      await Swal.fire({ icon: 'error', title: 'No se pudo cargar el soporte',
        text: mensajeDeErrorLog('examen', err, 'Revisa la conexión e inténtalo de nuevo.') });
    } finally {
      this.subiendoSoporte.set(false);
    }
  }

  /**
   * ¿Hay PDF del examen de ESTE proceso? Es el que edita Salud ocupacional (el
   * último de la persona): el enlazado en `examen_medico.documento_id`, uno tipo
   * 32 subido desde que se abrió el proceso, o el recién cargado aquí.
   */
  readonly pdfExamenDelProceso = computed<boolean>(() => {
    const proc = this.candidatoSeleccionado()?.entrevistas?.[0]?.proceso;
    if (!proc) return false;
    if (proc.id != null && this.examenSubidoEnProceso() === proc.id) return true;
    return evaluarExamen(proc, this.examenDocs()).pdfCargado;
  });

  /** El concepto solo se decide con los obligatorios llenos y el PDF cargado. */
  readonly conceptoHabilitado = computed<boolean>(
    () => conceptoHabilitadoRegla(this.faltantesCargaExamen(), this.pdfExamenDelProceso()));
  readonly motivoConceptoBloqueado = computed<string | null>(
    () => motivoConceptoBloqueadoRegla(this.faltantesCargaExamen(), this.pdfExamenDelProceso()));

  /** PDFs adjuntados en pantalla (aún sin cargar). */
  readonly examFilesAdjuntos = computed<number>(
    () => (this.examFiles() ?? []).filter((f) => !!f && this.pdfSvc.isPdf(f)).length);

  /** Quién registró el concepto guardado, cuándo y cómo (manual, IA o carga masiva). */
  readonly registroConcepto = computed<{ por: string | null; at: string | null; origen: string | null } | null>(() => {
    const em = this.candidatoSeleccionado()?.entrevistas?.[0]?.proceso?.examen_medico;
    if (!em?.concepto_at) return null;
    return { por: em.concepto_por ?? null, at: em.concepto_at ?? null, origen: em.concepto_origen ?? null };
  });

  /** ADMIN puede saltar el bloqueo (el backend lo vuelve a comprobar). */
  esAdminUsuario(): boolean {
    return this.permisos.isAdmin();
  }

  /**
   * Aviso de por qué no se entra a Contratación, con el salto para ADMIN.
   * Devuelve true si el ADMIN saltó el bloqueo (se puede seguir).
   */
  async avisarBloqueoExamen(): Promise<boolean> {
    const e = this.estadoExamen();
    const lista = e.faltantes.map((f) => `<li>${f}</li>`).join('');
    const admin = this.esAdminUsuario();
    const r = await Swal.fire({
      icon: 'warning',
      title: 'Revisa el examen médico',
      html: `<p style="margin:0 0 8px">Para contratar, el proceso necesita:</p>
             <ul style="text-align:left;margin:0;padding-left:18px">${lista}</ul>
             <p style="margin:10px 0 0;font-size:13px;color:#666">Complétalo en <b>Selección → Exámenes de ingreso</b>.</p>`,
      showCancelButton: admin,
      confirmButtonText: 'Ir a Exámenes',
      cancelButtonText: 'Saltar bloqueo (ADMIN)',
      confirmButtonColor: '#21263C',
      reverseButtons: true,
    });
    if (r.isConfirmed) {
      this.irAExamenes();
      return false;
    }
    if (admin && r.dismiss === Swal.DismissReason.cancel) {
      return this.saltarBloqueoExamen();
    }
    return false;
  }

  /** Abre Exámenes de ingreso por el mismo camino del rail. */
  private irAExamenes(): void {
    const examenes = this.subSeleccion.find((s) => s.id === 'examenes');
    if (examenes) this.abrirSubSeleccion(examenes);
    else this.tabIndex.set(3);
  }

  /**
   * ADMIN: salta el bloqueo con motivo obligatorio. Queda auditado en ms-hr
   * (examen_bloqueo_salto) y en Logs y Auditoría.
   */
  async saltarBloqueoExamen(): Promise<boolean> {
    const proc = this.procesoContratacion();
    if (!proc?.id) return false;
    const { value: motivo } = await Swal.fire<string>({
      icon: 'question',
      title: 'Saltar el bloqueo del examen',
      html: `<p style="margin:0;font-size:13px">Queda registrado a tu nombre, con la fecha y el motivo.</p>`,
      input: 'textarea',
      inputLabel: 'Motivo (obligatorio)',
      inputPlaceholder: 'Ej.: la IPS entrega el examen mañana; el cliente pidió ingreso hoy.',
      showCancelButton: true,
      confirmButtonText: 'Saltar bloqueo',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#b45309',
      inputValidator: (v) => (String(v ?? '').trim().length < 5 ? 'Escribe el motivo (mínimo 5 caracteres).' : null),
    });
    if (!motivo) return false;
    try {
      const resp = await firstValueFrom(this.examenApi.saltarBloqueo(proc.id, String(motivo).trim()));
      // Referencias nuevas para que los computed del bloqueo se enteren.
      const cand = this.candidatoSeleccionado();
      const entrevistas = [...(cand?.entrevistas ?? [])];
      const i = entrevistas.findIndex((en: any) => en?.proceso?.id === proc.id);
      if (i >= 0) {
        const p = entrevistas[i].proceso;
        entrevistas[i] = {
          ...entrevistas[i],
          proceso: { ...p, examen_bloqueo: { ...(p?.examen_bloqueo ?? {}), salto: resp?.salto ?? { motivo } } },
        };
        this.refrescoSilencioso = true;
        this.candidatoSeleccionado.set({ ...cand, entrevistas });
      } else {
        this.recargarCandidato();
      }
      this.snack.open('Bloqueo del examen saltado; quedó registrado.', 'OK', { duration: 3500 });
      return true;
    } catch (err: any) {
      const detalle = err?.error?.detail || 'No se pudo saltar el bloqueo.';
      await Swal.fire({ icon: 'error', title: 'No se pudo', text: detalle });
      return false;
    }
  }

  readonly puedeGenerarDocumentacion = computed<boolean>(() =>
    !!this.candidatoSeleccionado()?.numero_documento && this.faltantesPagoTransporte().length === 0
  );

  /**
   * Lista lo que falta, una cosa por línea.
   *
   * En una sola línea eran once etiquetas separadas por comas que nadie leía.
   * El tooltip se pinta con `white-space: pre-line` (clase `tooltip-faltantes`),
   * así que los saltos de línea se respetan.
   */
  private textoFaltantes(faltan: string[], accion: string): string {
    // `faltantesDePagoTransporte` devuelve este texto solo cuando NO hay fila de
    // contrato; ahí no tiene sentido enumerar campos.
    if (faltan.length === 1 && faltan[0] === FALTA_GUARDAR) {
      return `No se puede ${accion}.\nAún no se ha guardado "Pago y Transporte".\nVe a Contratación → Pago y Transporte y guarda.`;
    }
    const lista = faltan.map(f => `• ${f}`).join('\n');
    // Forma de pago y número para pagos se responden en la Remisión: su etiqueta lo dice.
    return `No se puede ${accion}.\nFalta ${faltan.length === 1 ? 'este dato' : `estos ${faltan.length} datos`}:\n${lista}\n\nCompleta y GUARDA en Contratación → Pago y Transporte, o donde indique cada dato.`;
  }

  /** El tooltip dice QUÉ falta: un botón gris sin motivo no se puede accionar. */
  readonly tooltipGenerarDocumentacion = computed<string>(() => {
    if (!this.candidatoSeleccionado()?.numero_documento) {
      return 'Selecciona primero un candidato';
    }
    const faltan = this.faltantesPagoTransporte();
    if (!faltan.length) {
      return 'Generar o subir documentación';
    }
    return this.textoFaltantes(faltan, 'generar la documentación');
  });

  // ───────── Finalizar contratación ─────────
  /**
   * Registra al candidato en el reporte del día de su oficina, reutilizando los
   * documentos que ya subió el pipeline. Sustituye el cargue manual de
   * hiring-report (cédulas / traslados / SST) para las oficinas migradas.
   *
   * El Excel de ARL se cachea por sesión: es un export masivo del portal, así
   * que pedirlo en cada finalización obligaría a subir el mismo archivo veinte
   * veces en una jornada.
   */
  readonly arlIndex = signal<ArlIndex | null>(null);
  readonly finalizando = signal(false);
  /** Bloquea el acceso rápido mientras se encola y se espera a los robots. */
  readonly forzandoAntecedentes = signal(false);
  /** Titulares finalizados en esta sesión, para no repetir el ida y vuelta. */
  private readonly finalizadas = signal<Set<string>>(new Set());

  /**
   * Llave por TITULAR, no por número: una misma cédula puede existir como CC y
   * como C.C/CE (dos personas). Con el número a secas, finalizar al CC pintaba
   * el badge "✓ Ya finalizado" también sobre el otro titular.
   */
  private claveTitular(cand: any): string | null {
    const ced = cand?.numero_documento;
    if (!ced) return null;
    return `${String(cand?.tipo_doc || 'CC').trim().toUpperCase()}|${String(ced).trim()}`;
  }

  readonly contratacionFinalizada = computed<boolean>(() => {
    const clave = this.claveTitular(this.candidatoSeleccionado());
    return !!clave && this.finalizadas().has(clave);
  });

  /**
   * La fecha de ingreso del contrato guardado. Es la que se cruza contra
   * "INICIO VIGENCIA" del ARL y la que va a la columna 9 del cruce generado.
   * Tras una baja es la del contrato NUEVO (ver procesoContratoEnCurso), nunca la del retirado.
   */
  private readonly fechaIngresoContrato = computed<string | null>(
    () => this._procesoContratoEnCurso()?.contrato?.fecha_ingreso ?? null,
  );

  /**
   * Oficina del proceso que tiene el contrato.
   *
   * OJO: el backend anida `entrevista.proceso`, NO al revés — `proceso.entrevista`
   * NO existe en el payload. Hay que buscar la entrevista dueña del proceso;
   * `entrevistas[0]` no sirve porque el contrato puede estar en una anterior
   * (el turno nuevo aún no tiene proceso).
   */
  private readonly oficinaDelContrato = computed<string>(() => {
    const proc = this._procesoContratoEnCurso();
    const entrevistas: any[] = this.candidatoSeleccionado()?.entrevistas ?? [];
    const propia = proc ? entrevistas.find((e) => e?.proceso?.id === proc.id) : null;
    return String(propia?.oficina ?? entrevistas[0]?.oficina ?? '').trim();
  });

  readonly puedeFinalizarContratacion = computed<boolean>(() => {
    if (!this.candidatoSeleccionado()?.numero_documento) return false;
    if (this.finalizando()) return false;
    // Mismos requisitos que generar documentación + fecha de ingreso: sin ella
    // no hay nada que cruzar contra el ARL ni que escribir en el Excel.
    if (this.faltantesPagoTransporte().length > 0) return false;
    return !!this.fechaIngresoContrato();
  });

  readonly tooltipFinalizarContratacion = computed<string>(() => {
    if (!this.candidatoSeleccionado()?.numero_documento) return 'Selecciona primero un candidato';
    if (this.contratacionFinalizada()) return 'Ya finalizado. Click para volver a enviarlo al reporte';
    // El botón también se apaga mientras corre el envío; sin esto el tooltip
    // decía "Finalizar contratación" sobre un botón que no responde.
    if (this.finalizando()) return 'Finalizando... espera a que termine';

    const faltan = this.faltantesPagoTransporte();
    if (faltan.length) {
      return this.textoFaltantes(faltan, 'finalizar la contratación');
    }
    if (!this.fechaIngresoContrato()) {
      return 'No se puede finalizar la contratación.\nEl contrato no tiene fecha de ingreso.\nGuárdala en Contratación → Pago y Transporte.';
    }
    return this.arlIndex()
      ? `Finalizar contratación (ARL: ${this.arlIndex()!.nombreArchivo})`
      : 'Finalizar contratación (te pedirá el Excel del ARL)';
  });

  /** Descarta el ARL cargado para poder subir uno más nuevo. */
  limpiarArl(): void {
    this.arlIndex.set(null);
    this.snack.open('Excel de ARL descartado. La próxima finalización lo pedirá de nuevo.', 'OK', {
      duration: 3000,
    });
  }

  /** Lee el Excel del ARL y lo deja cacheado. Devuelve false si el archivo no sirve. */
  async cargarArlExcel(evt: Event): Promise<boolean> {
    const input = evt.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return false;

    try {
      const index = await leerArlExcel(file);
      this.arlIndex.set(index);
      this.snack.open(
        `ARL cargado: ${index.nombreArchivo} (${index.totalFilas} filas).`,
        'OK',
        { duration: 3500 },
      );
      return true;
    } catch (e: any) {
      if (e instanceof ArlExcelError) {
        await Swal.fire({ icon: 'error', title: e.message, html: e.detalleHtml });
      } else {
        console.error('[cargarArlExcel] Error inesperado:', e);
        await Swal.fire({
          icon: 'error',
          title: 'No se pudo leer el Excel del ARL',
          text: mensajeDeErrorLog('pipeline', e, 'No se pudo completar la acción.'),
        });
      }
      this.arlIndex.set(null);
      return false;
    }
  }

  /** Carga el ARL y, si quedó bien, continúa con la finalización. */
  async onArlSeleccionadoYFinalizar(evt: Event): Promise<void> {
    const ok = await this.cargarArlExcel(evt);
    if (ok) await this.finalizarContratacion();
  }

  async finalizarContratacion(): Promise<void> {
    const cand = this.candidatoSeleccionado();
    const cedula = String(cand?.numero_documento ?? '').trim();
    if (!cedula || this.finalizando()) return;

    const fechaIngreso = this.fechaIngresoContrato();
    if (!fechaIngreso) {
      await Swal.fire({
        icon: 'warning',
        title: 'Falta la fecha de ingreso',
        text: 'Guarda la fecha de ingreso en "Pago y Transporte" antes de finalizar.',
      });
      return;
    }

    const index = this.arlIndex();
    if (!index) {
      await Swal.fire({
        icon: 'info',
        title: 'Falta el Excel del ARL',
        html:
          'Sube el archivo que descargaste del portal de la ARL.<br><br>' +
          'Se queda cargado para el resto de las contrataciones de hoy; ' +
          'solo tendrás que subirlo una vez.',
      });
      return;
    }

    const responsable = this.usuarioActual();
    if (!responsable) {
      await Swal.fire({
        icon: 'error',
        title: 'Sin usuario',
        text: 'No se pudo identificar al usuario logueado. Vuelve a iniciar sesión.',
      });
      return;
    }

    // ── ARL registrada en el proceso contra la fecha de ingreso (novedad 2026-11-10) ──
    // Del MISMO proceso del que sale la fecha de ingreso que se finaliza. Entre
    // contratar y finalizar la fecha de ingreso se puede mover en Pago y Transporte.
    const difArl = diferenciaArlContrato(this._procesoContratoEnCurso());
    if (difArl) {
      const res = await Swal.fire({
        icon: 'error',
        title: difArl.tipo === 'DISTINTA'
          ? 'La fecha de la ARL no coincide con la del contrato'
          : 'El proceso no tiene la ARL registrada',
        html: htmlDiferenciaArl(difArl),
        showCancelButton: true,
        confirmButtonText: 'Finalizar de todas formas',
        cancelButtonText: 'Corregir',
        confirmButtonColor: '#b91c1c',
        cancelButtonColor: '#21263C',
        reverseButtons: true,
        // «Corregir» por defecto: un Enter distraído no finaliza.
        focusCancel: true,
        allowOutsideClick: false,
      });
      if (!res.isConfirmed) return;
      // La decisión queda en la misma auditoría de "Validación ARL" que el cruce con el Excel.
      void this.guardarHallazgosArl(cedula, [`«Finalizar de todas formas» con la ARL del proceso: ${mensajeDiferenciaArl(difArl)}`]);
    }

    // ── Cruce contra el ARL ──
    const arl = validarCedulaContraArl(index, cedula, fechaIngreso);

    if (arl.hallazgos.length) {
      // Auditoría: los hallazgos quedan en la misma tabla de errores que
      // alimentaba hiring-report, con el mismo `tipo`, para no partir el
      // histórico de "Validación ARL" en dos fuentes.
      void this.guardarHallazgosArl(cedula, arl.hallazgos.map((h) => h.mensaje));
    }

    if (!arl.ok) {
      const items = arl.hallazgos.map((h) => `<li>${h.mensaje}</li>`).join('');
      const res = await Swal.fire({
        icon: 'error',
        title: 'El ARL no cuadra',
        html:
          `<ul style="text-align:left;">${items}</ul>` +
          `<p style="text-align:left; margin-top:10px;">` +
          `Corrige la afiliación en el portal de la ARL o la fecha de ingreso del contrato, ` +
          `descarta el Excel y vuelve a subirlo.</p>`,
        showCancelButton: true,
        confirmButtonText: 'Finalizar de todas formas',
        cancelButtonText: 'Cancelar',
        reverseButtons: true,
      });
      if (!res.isConfirmed) return;
    } else if (arl.hallazgos.length) {
      // Fecha correcta pero con duplicados: avisa y sigue.
      await Swal.fire({
        icon: 'warning',
        title: 'Revisar ARL',
        html: `<ul style="text-align:left;">${arl.hallazgos.map((h) => `<li>${h.mensaje}</li>`).join('')}</ul>`,
      });
    }

    this.finalizando.set(true);
    Swal.fire({ title: 'Finalizando...', didOpen: () => Swal.showLoading() });

    try {
      const resp: any = await firstValueFrom(
        this.reportesSvc.finalizarContratacion({
          numero_documento: cedula,
          tipo_doc: cand?.tipo_doc ?? null,
          responsable,
          arl: {
            ok: arl.ok,
            fecha: arl.fechaIso,
            detalle: arl.hallazgos.map((h) => h.mensaje).join('. ') || null,
          },
        }),
      );

      Swal.close();

      const docs = resp?.documentos ?? {};
      const faltantes: string[] = [];
      if (!docs.cedula) faltantes.push('cédula escaneada');
      if (!docs.sst_individual) faltantes.push('SST');

      const totales = resp?.totales ?? {};
      // La clave sale del candidato CAPTURADO al inicio: leer la selección
      // actual tras el await marcaba como "finalizado" a quien estuviera en
      // pantalla en ese momento, no a quien se finalizó.
      const clave = this.claveTitular(cand);
      if (clave) this.finalizadas.update((prev) => new Set(prev).add(clave));

      await Swal.fire({
        icon: faltantes.length ? 'warning' : 'success',
        title: resp?.creado === false ? 'Reporte actualizado' : 'Contratación finalizada',
        html:
          `Quedó en el reporte de <b>${resp?.contratacion?.oficina ?? '—'}</b> ` +
          `como <b>${resp?.contratacion?.tem ?? 'sin empresa'}</b>.<br><br>` +
          `Acumulado del día: Tu Alianza <b>${totales.cantidadContratosTuAlianza ?? 0}</b>, ` +
          `Apoyo Laboral <b>${totales.cantidadContratosApoyoLaboral ?? 0}</b>.` +
          (faltantes.length
            ? `<br><br><span style="color:#b45309;">No se encontró en gestión documental: ` +
              `<b>${faltantes.join(', ')}</b>. Súbelo desde "Generar documentación" y ` +
              `vuelve a finalizar para enlazarlo.</span>`
            : ''),
      });
    } catch (e: any) {
      Swal.close();
      console.error('[finalizarContratacion] Error:', e);
      const backend = e?.error ?? e;
      await Swal.fire({
        icon: 'error',
        title: 'No se pudo finalizar',
        html:
          (backend?.message || e?.message || 'El servidor respondió con un error sin detalle.') +
          (backend?.detail ? `<br><br><small>${backend.detail}</small>` : ''),
      });
    } finally {
      this.finalizando.set(false);
    }
  }

  /** Envío silencioso de los hallazgos ARL a la tabla de errores de validación. */
  private async guardarHallazgosArl(cedula: string, mensajes: string[]): Promise<void> {
    if (!mensajes.length) return;
    try {
      await this.hiringSvc.enviarErroresValidacion({
        errores: [{ registro: cedula, errores: mensajes }],
        responsable: this.usuarioActual(),
        oficina: this.oficinaDelContrato(),
        tipo: 'Validación ARL',
      });
    } catch (e) {
      // Silencioso a propósito: es auditoría, no puede bloquear la finalización.
      console.error('[guardarHallazgosArl] Falló el envío:', e);
    }
  }

  /**
   * Índice del tab activo. Controlado para poder forzar el regreso a "Turnos"
   * cuando hay un contrato activo (los demás tabs quedan deshabilitados).
   */
  /**
   * Paso visible. Arranca en Selección (2), no en Turnos.
   *
   * Turnos dejó de ser la puerta de entrada: la búsqueda por documento ahora
   * es un diálogo que se abre solo al entrar, así que la pantalla útil desde
   * el primer segundo es la ficha del candidato.
   */
  readonly tabIndex = signal(2);

  // ==========================================================================
  // NAVEGACIÓN EN DOS CAPAS
  // ==========================================================================
  /*
   * El proceso son DOS cosas: seleccionar a la persona y contratarla. Todo lo
   * demás son pasos dentro de una de esas dos.
   *
   * Antes el rail mezclaba niveles —Antecedentes y Exámenes al lado de
   * Selección, cuando en realidad ocurren DENTRO de ella— y encima Selección
   * abría una segunda barra horizontal arriba del contenido. Eran tres
   * navegaciones distintas compitiendo por la misma pantalla.
   *
   * Ahora es una sola idea repetida: capa 1 (los dos momentos) a la izquierda,
   * capa 2 (los pasos del momento abierto) pegada a su derecha, contenido al
   * final. Contratación ya funcionaba así; esto lo generaliza.
   *
   * El `mat-tab-group` sigue siendo el dueño del contenido y del estado de
   * cada pestaña: su cabecera se oculta por CSS y los railes la gobiernan.
   */
  private readonly nav = inject(PipelineNavService);
  private readonly contratacionOffline = inject(ContratacionOfflineService);

  /** Bloques que suman al avance de cada capa. */
  private readonly AVANCES_SELECCION: readonly ClaveAvance[] = [
    'huella', 'entrevista', 'antecedentes', 'remision', 'examenes', 'arl',
  ];
  /*
   * Referencias y Traslados salieron de Contratación (2026-09-02): no hacen
   * falta para contratar. Al quitarlos del agregado, el porcentaje del paso
   * pasa a medirse sobre los TRES que quedan, que es lo que de verdad falta por
   * llenar; contándolos, Contratación no llegaba al 100 % nunca.
   */
  /*
   * Cédula & Huella pasó a Selección (2026-10-16): la identidad se toma a todo
   * el que llega, se contrate o no, así que ya no espera al veredicto ni al
   * examen médico.
   */
  private readonly AVANCES_CONTRATACION: readonly ClaveAvance[] = [
    'pago', 'obra',
  ];
  /*
   * Documentos salió de Contratación y es módulo propio: el expediente no se
   * cierra con la contratación —siguen entrando soportes después— y mezclado
   * dentro del porcentaje de Contratación hacía que ese paso nunca llegara al
   * 100 % aunque los datos estuvieran completos.
   */
  private readonly AVANCES_DOCUMENTOS: readonly ClaveAvance[] = ['documentos'];

  readonly capas: readonly CapaPipeline[] = [
    { id: 'seleccion',    label: 'Selección',    icon: 'how_to_reg',           claves: this.AVANCES_SELECCION },
    { id: 'contratacion', label: 'Contratación', icon: 'assignment_turned_in', claves: this.AVANCES_CONTRATACION },
    // El expediente es un módulo, no un paso: se trabaja durante toda la
    // contratación y se sigue tocando después (soportes que llegan tarde,
    // empalmes que pide la empresa usuaria).
    { id: 'documentos',   label: 'Documentos',   icon: 'folder_copy',          claves: this.AVANCES_DOCUMENTOS },
    // La IA no es un paso que se llene: es una lectura del expediente. Va en la
    // primera capa porque se consulta en cualquier momento del proceso, no
    // dentro de Selección, y por eso no lleva porcentaje.
    { id: 'ia',           label: 'Inteligencia artificial', icon: 'auto_awesome', claves: [] },
    // No es un paso del proceso: es el cajón de herramientas. Vive en la misma
    // capa porque se alcanza desde cualquier punto y porque colgado del rail de
    // Contratación quedaba escondido justo cuando se trabaja en Selección.
    { id: 'accesos',      label: 'Accesos rápidos',         icon: 'apps',         claves: [] },
  ];

  /**
   * Los pasos de Selección.
   *
   * `tab` es la pestaña del grupo de este componente y `panel` la sub-pestaña
   * del área de trabajo (que vive dentro de la pestaña 2). Antecedentes y
   * Exámenes son pestañas propias; Entrevista, Remisión e IA comparten la 2 y
   * se distinguen por el panel. Cédula & Huella la sigue pintando
   * `app-hiring-questions` (pestaña 4, sub-pestaña 4), pero es de Selección y
   * está siempre abierta: ver `esPasoLibre`.
   *
   * «Formación y laboral» salió (2026-10-26): escolaridad, experiencia en
   * flores e historial laboral ya se preguntan en la Entrevista, así que el
   * paso obligaba a llenar lo mismo dos veces. Su único campo propio, «¿Cómo se
   * proyecta en 1 año?», pasó a la sección Formación de la Entrevista.
   */
  readonly subSeleccion: readonly SubPasoSeleccion[] = [
    { id: 'antecedentes', label: 'Antecedentes',           icon: 'gavel',               tab: 1, panel: null,         clave: 'antecedentes' },
    { id: 'huella',       label: 'Cédula & Huella',        icon: 'fingerprint',         tab: 4, panel: null,         clave: 'huella', subIdx: 4 },
    { id: 'entrevista',   label: 'Entrevista',             icon: 'rate_review',         tab: 2, panel: 'entrevista', clave: 'entrevista' },
    { id: 'remision',     label: 'Remisión',               icon: 'work',                tab: 2, panel: 'remision',   clave: 'remision' },
    { id: 'examenes',     label: 'Exámenes de ingreso',    icon: 'medical_information', tab: 3, panel: null,         clave: 'examenes' },
    // La ARL (2026-10-21) va tras el examen, pero su pestaña es la 5 —la última
    // del grupo— para no renumerar Contratación (4), que está cableada en todo.
    { id: 'arl',          label: 'ARL',                    icon: 'health_and_safety',   tab: 5, panel: null,         clave: 'arl' },
  ];

  /**
   * Los pasos que van DESPUÉS del veredicto: no existen hasta que el evaluador
   * dice que la persona aplica.
   *
   * Remitir a una vacante o mandar a exámenes a alguien marcado NO APLICA —o en
   * espera de vacante— no es un error que haya que avisar: es un paso que no
   * toca. Estaban visibles y deshabilitados, lo que invitaba a pulsarlos para
   * ver por qué no dejaban.
   */
  private static readonly SUBPASOS_TRAS_VEREDICTO: readonly string[] = ['remision', 'examenes', 'arl'];

  /** ¿El evaluador ya dijo que aplica? Es lo que abre Remisión y Exámenes. */
  readonly aplica = computed<boolean>(() => this.seleccionEstado.aplicaObservacion() === 'APLICA');

  /** Los pasos de Selección que hoy tienen sentido para esta persona. */
  readonly subSeleccionVisible = computed<readonly SubPasoSeleccion[]>(() =>
    this.aplica()
      ? this.subSeleccion
      : this.subSeleccion.filter(
          (s) => !RecruitmentPipelineComponent.SUBPASOS_TRAS_VEREDICTO.includes(s.id),
        ),
  );

  /**
   * Los pasos de la IA. No llevan porcentaje: no son formularios que se llenen,
   * son dos formas de mirar a la misma persona —lo que la plataforma ya sabe de
   * ella, y preguntarle a la IA lo que sea sobre su proceso—.
   */
  readonly subIa: readonly SubPasoSeleccion[] = [
    { id: 'ia',     label: 'Resumen del perfil', icon: 'insights', tab: 2, panel: 'ia',     clave: null },
    { id: 'iaChat', label: 'Chat',               icon: 'forum',    tab: 2, panel: 'iaChat', clave: null },
  ];

  /** Los pasos de Contratación. El contenido lo pinta `app-hiring-questions`. */
  /**
   * Los pasos de Contratación. El contenido lo pinta `app-hiring-questions`.
   *
   * Referencias (idx 2) y Traslados (idx 3) NO están: no se necesitan para
   * contratar. Sus pestañas siguen existiendo en `app-hiring-questions` y por
   * eso los índices de aquí no se renumeran —igual que la pestaña 0 del grupo de
   * este componente, que es un hueco a propósito—: Documentos vive en la 5 y la
   * 6, y correrlos rompería el rail, `irAPaso` y los saltos del formulario.
   */
  readonly subContratacion: readonly SubPasoContratacion[] = [
    { id: 'pago',      label: 'Pago y Transporte', icon: 'payments',    idx: 0, clave: 'pago' },
    { id: 'obra',      label: 'Datos de obra',     icon: 'engineering', idx: 1, clave: 'obra' },
  ];

  /** Sub-pestaña de `app-hiring-questions` con Cédula & Huella (paso de Selección). */
  readonly IDX_HUELLA = 4;

  /**
   * ¿Está abierto Cédula & Huella? Vive en la pestaña de Contratación pero no
   * hereda ninguno de sus candados: ni contrato activo, ni examen médico, ni
   * el veredicto del evaluador. Siempre hay que tomar la identidad.
   */
  readonly huellaAbierta = computed<boolean>(
    () => this.tabIndex() === 4 && this.nav.subContratacion() === this.IDX_HUELLA,
  );

  /** Pasos de Selección que no se cierran nunca. */
  esPasoLibre(sub: SubPasoSeleccion): boolean {
    return sub.subIdx !== undefined;
  }

  /**
   * Los sub-módulos de Documentos.
   *
   * Comparten el `mat-tab-group` de `app-hiring-questions` —son sus pestañas 5
   * y 6— porque ahí ya llegan el candidato y el número de consulta; lo que
   * cambia es que el rail los presenta colgando de su propio módulo y no de
   * Contratación. El empalme no lleva porcentaje: no es algo que se llene, es
   * una salida que se arma cuando hace falta.
   */
  readonly subDocumentos: readonly SubPasoContratacion[] = [
    { id: 'docsTodos',  label: 'Todos los documentos',   icon: 'folder_copy', idx: 5, clave: 'documentos' },
    { id: 'docEmpalme', label: 'Organización de empalme', icon: 'merge_type', idx: 6, clave: null },
  ];

  /** Primera pestaña de Documentos dentro del grupo de Contratación. */
  private readonly IDX_DOCUMENTOS = 5;

  /**
   * Capa 1 abierta. La pestaña 4 es Contratación; la IA vive dentro de la 2
   * (es un panel del área de trabajo) pero se presenta como capa propia; el
   * resto —1, 2 y 3— son pasos de Selección.
   */
  /**
   * Capa 1 abierta.
   *
   * "Accesos rápidos" no tiene contenido propio —no cambia de pestaña, solo
   * cambia lo que lista el rail de al lado—, así que su selección se guarda
   * aparte; el resto se deduce de la pestaña visible.
   */
  private readonly accesosAbiertos = signal(false);

  readonly capaActiva = computed<CapaId>(() => {
    if (this.accesosAbiertos()) return 'accesos';
    if (this.tabIndex() === 4) {
      // Contratación y Documentos comparten pestaña (las dos las pinta
      // `app-hiring-questions`); las separa el sub-paso abierto. Cédula &
      // Huella también vive ahí, pero es un paso de Selección.
      if (this.nav.subContratacion() === this.IDX_HUELLA) return 'seleccion';
      return this.nav.subContratacion() >= this.IDX_DOCUMENTOS
        ? 'documentos'
        : 'contratacion';
    }
    const panel = this.nav.panelSeleccion();
    if (this.tabIndex() === 2 && (panel === 'ia' || panel === 'iaChat')) return 'ia';
    return 'seleccion';
  });

  /** Paso de Selección abierto: la pestaña manda, salvo dentro de la 2. */
  readonly subSeleccionActivo = computed<string>(() => {
    const t = this.tabIndex();
    if (t === 1) return 'antecedentes';
    if (t === 3) return 'examenes';
    if (t === 4) return 'huella';
    if (t === 5) return 'arl';
    // Sirve igual para los pasos de Selección y para los dos de la IA: el id de
    // cada uno es su panel.
    return this.nav.panelSeleccion();
  });

  /** Paso de Contratación abierto (lo comparte con `app-hiring-questions`). */
  readonly subContratacionActivo = this.nav.subContratacion;

  /** Último paso de Selección visitado, para volver donde se dejó. */
  private readonly ultimoSubSeleccion = signal<string>('entrevista');

  // Misma cuenta que el anillo de la capa: solo los pasos visibles.
  readonly avanceSeleccion = computed<Avance>(() => this.avanceCapa('seleccion'));
  readonly avanceContratacion = computed<Avance>(() => this.nav.agregado(this.AVANCES_CONTRATACION));

  private avanceCapa(id: CapaId): Avance {
    // Selección mide solo sus pasos VISIBLES: con Remisión y Exámenes ocultos
    // —porque aún no hay veredicto— contarlos dejaba un porcentaje que no había
    // forma de subir desde la pantalla.
    if (id === 'seleccion') {
      const claves = this.subSeleccionVisible()
        .map((s) => s.clave)
        .filter((c): c is ClaveAvance => c !== null);
      return this.nav.agregado(claves);
    }
    const capa = this.capas.find((c) => c.id === id);
    return this.nav.agregado(capa?.claves ?? []);
  }

  /** % de una capa. `null` = no se mide (la IA) o aún no hay nada que medir. */
  pctCapa(id: CapaId): number | null {
    const a = this.avanceCapa(id);
    return a.total > 0 ? pctDe(a) : null;
  }

  /**
   * Fondo del anillo de la capa 1: el arco lima ES el porcentaje.
   *
   * Se arma aquí y no con una variable CSS para no depender de que el binding
   * a custom properties llegue intacto: el degradado sale ya resuelto.
   */
  fondoAnillo(pct: number | null): string {
    if (pct === null) return 'rgba(255, 255, 255, .14)';
    return `conic-gradient(var(--lime, #8CD50A) ${pct}%, rgba(255, 255, 255, .16) 0)`;
  }

  /** % de un sub-paso. `null` en los que no son formulario (IA). */
  pctSub(clave: ClaveAvance | null): number | null {
    if (!clave) return null;
    const a = this.nav.avance(clave);
    return a && a.total > 0 ? pctDe(a) : null;
  }

  /** Rótulo del avance para el tooltip: dice exactamente qué falta. */
  detalleAvance(label: string, clave: ClaveAvance | null): string {
    if (!clave) return label;
    const a = this.nav.avance(clave);
    if (!a || a.total <= 0) return label;
    const faltan = Math.max(0, a.total - a.hechos);
    return faltan === 0
      ? `${label} · completo (${a.hechos} de ${a.total})`
      : `${label} · ${a.hechos} de ${a.total} · faltan ${faltan}`;
  }

  detalleCapa(label: string, id: CapaId): string {
    const a = this.avanceCapa(id);
    if (a.total <= 0) return label;
    const faltan = Math.max(0, a.total - a.hechos);
    return faltan === 0
      ? `${label} · completo (${a.hechos} de ${a.total})`
      : `${label} · ${a.hechos} de ${a.total} campos · faltan ${faltan}`;
  }

  abrirCapa(id: CapaId): void {
    if (id === 'accesos') {
      // Las herramientas se alcanzan siempre, también con contrato activo: dar
      // de baja o cerrar el día se hace desde aquí.
      this.accesosAbiertos.set(true);
      return;
    }
    // Examen médico requerido (pedido #10): se avisa qué falta en vez de entrar.
    if (id === 'contratacion' && !this.bloqueoContratoTabs() && this.deshabilitarContratacion()) {
      void this.avisarBloqueoContratacion().then((ok) => { if (ok) this.entrarContratacion(); });
      return;
    }
    this.accesosAbiertos.set(false);
    if (this.bloqueoContratoTabs()) {
      // Con contrato activo Selección sigue mostrando Cédula & Huella, que no
      // se cierra nunca.
      if (id === 'seleccion') {
        const huella = this.subSeleccion.find((s) => this.esPasoLibre(s));
        if (huella) this.abrirSubSeleccion(huella);
      }
      return;
    }
    if (id === 'contratacion') {
      this.entrarContratacion();
      return;
    }
    if (id === 'documentos') {
      if (this.nav.subContratacion() < this.IDX_DOCUMENTOS) {
        this.nav.subContratacion.set(this.ultimoSubDocumentos());
      }
      this.tabIndex.set(4);
      return;
    }
    if (id === 'ia') {
      // La IA son dos paneles del área de trabajo. Se entra por el resumen, que
      // es lo que se mira primero; el análisis lo dispara `form-entrevista` al
      // ver el panel en 'ia'.
      if (this.nav.panelSeleccion() !== 'iaChat') this.nav.panelSeleccion.set('ia');
      this.tabIndex.set(2);
      return;
    }
    // Puede ser un paso que ya no está a la vista (se remitió y luego se cambió
    // el veredicto): se cae al primero visible en vez de a una pestaña vacía.
    const visibles = this.subSeleccionVisible();
    const sub = visibles.find((s) => s.id === this.ultimoSubSeleccion());
    this.abrirSubSeleccion(sub ?? visibles[0]);
  }

  /**
   * Qué hacer cuando se envía la entrevista.
   *
   * Con veredicto APLICA el paso siguiente es remitir a una vacante, y hasta
   * ahora había que ir a buscarlo en el rail: el operador guardaba, veía el
   * "Listo" y se quedaba en la misma pantalla. Con NO APLICA o EN ESPERA no se
   * mueve, porque Remisión ni siquiera está a la vista.
   *
   * Se hace por evento propio y no por `guardado`, que lo emiten también la
   * remisión y los demás tabs: colgarlo de ahí haría saltar la pantalla cada vez
   * que se guarda cualquier otra cosa.
   */
  trasEnviarEntrevista(veredicto: 'APLICA' | 'NO_APLICA' | 'EN_ESPERA' | null): void {
    if (veredicto !== 'APLICA') return;
    const remision = this.subSeleccion.find((s) => s.id === 'remision');
    if (remision) this.abrirSubSeleccion(remision);
  }

  abrirSubSeleccion(sub: SubPasoSeleccion): void {
    if (!this.esPasoLibre(sub)) {
      if (this.bloqueoContratoTabs()) return;
      // Entrevista cerrada por identidad: se va a donde se completa, en vez de
      // no hacer nada (es también el paso por defecto al abrir Selección).
      if (sub.id === 'entrevista' && this.entrevistaBloqueadaPorIdentidad()) {
        this.snack.open(this.motivoEntrevistaCerrada(), 'OK', { duration: 5000 });
        const huella = this.subSeleccion.find((s) => this.esPasoLibre(s));
        if (huella) this.abrirSubSeleccion(huella);
        return;
      }
      if (this.subBloqueadoPorPrueba(sub)) return;
    }
    this.accesosAbiertos.set(false);
    this.ultimoSubSeleccion.set(sub.id);
    if (sub.panel) this.nav.panelSeleccion.set(sub.panel);
    if (sub.subIdx !== undefined) this.nav.subContratacion.set(sub.subIdx);
    this.tabIndex.set(sub.tab);
  }

  /** Id del paso abierto dentro de la capa activa, tal como lo guarda un caso. */
  private pasoAbiertoId(): string | null {
    switch (this.capaActiva()) {
      case 'seleccion':
      case 'ia':
        return this.subSeleccionActivo();
      case 'contratacion':
        return this.subContratacion.find((s) => s.idx === this.nav.subContratacion())?.id ?? null;
      case 'documentos':
        return this.subDocumentos.find((s) => s.idx === this.nav.subContratacion())?.id ?? null;
      default:
        return null;
    }
  }

  /**
   * Abre el paso que pide un caso al volver, por los mismos métodos del rail: se
   * respetan el bloqueo por contrato activo y el de exámenes por prueba técnica.
   */
  private abrirPasoDeCaso(a: AccionPaso): void {
    if (a.tipo === 'capa') { this.abrirCapa(a.id); return; }
    if (a.tipo === 'seleccion') {
      const sub = [...this.subSeleccion, ...this.subIa].find((s) => s.id === a.id);
      if (sub) this.abrirSubSeleccion(sub); else this.abrirCapa('seleccion');
      return;
    }
    // Un caso guardado antes de que Cédula & Huella pasara a Selección lo trae
    // como paso de Contratación.
    const deSeleccion = this.subSeleccion.find((s) => s.id === a.id);
    if (deSeleccion) { this.abrirSubSeleccion(deSeleccion); return; }
    const sub = [...this.subContratacion, ...this.subDocumentos].find((s) => s.id === a.id);
    if (sub) this.abrirSubContratacion(sub); else this.abrirCapa('contratacion');
  }

  /** Vacante remitida, tal como la publica `help-information`. */
  readonly vacanteAsignada = this.nav.vacanteAsignada;

  /** Avance de los bloques de la ficha, medido por `form-entrevista`. */
  readonly avanceFicha = this.nav.avanceFicha;

  /**
   * Cambiar la vacante. Igual que el lápiz: aquí solo se pide; quien tiene la
   * lista y sabe guardarla es `help-information`.
   */
  pedirVacante(): void {
    // La guarda va sobre el CANDIDATO, no sobre su `numero_documento`: hay
    // registros cargados a los que ese campo les llega vacío —la ficha los
    // pinta con "CC · —"— y exigirlo mandaba al diálogo de búsqueda a alguien
    // que ya tenía la persona en pantalla.
    if (!this.candidatoSeleccionado()) {
      this.abrirPromptDocumento();
      return;
    }
    if (this.bloqueoContratoTabs()) return;
    this.nav.pedirAsignarVacante();
  }

  /**
   * El lápiz de la ficha. No edita aquí: publica QUÉ se quiere editar y lo
   * recoge `form-entrevista`, que es el dueño del formulario con esos campos.
   */
  editarFicha(bloque: string): void {
    // Mismo motivo que en `pedirVacante`: basta con que haya candidato. Y de
    // hecho editar es JUSTO lo que hay que poder hacer cuando al registro le
    // falta el documento.
    if (!this.candidatoSeleccionado()) {
      this.abrirPromptDocumento();
      return;
    }
    this.nav.pedirEdicion(bloque);
  }

  /** Últimos sub-pasos visitados de cada módulo, para volver donde se dejó. */
  private readonly ultimoSubContratacion = signal<number>(0);
  private readonly ultimoSubDocumentos = signal<number>(this.IDX_DOCUMENTOS);

  abrirSubContratacion(sub: SubPasoContratacion): void {
    if (this.bloqueoContratoTabs()) return;
    // Los pasos de Contratación (no los de Documentos) esperan el examen médico.
    if (sub.idx < this.IDX_DOCUMENTOS && this.deshabilitarContratacion()) {
      void this.avisarBloqueoContratacion().then((ok) => { if (ok) this.abrirSubContratacionSinExamen(sub); });
      return;
    }
    this.abrirSubContratacionSinExamen(sub);
  }

  private abrirSubContratacionSinExamen(sub: SubPasoContratacion): void {
    this.accesosAbiertos.set(false);
    if (sub.idx >= this.IDX_DOCUMENTOS) this.ultimoSubDocumentos.set(sub.idx);
    else this.ultimoSubContratacion.set(sub.idx);
    this.nav.subContratacion.set(sub.idx);
    this.tabIndex.set(4);
  }

  /** Entra a Contratación (ya pasados los bloqueos). */
  private entrarContratacion(): void {
    this.accesosAbiertos.set(false);
    // Se comparte pestaña con Documentos: si se venía de allí hay que volver
    // al primer sub-paso de Contratación, o el rail diría "Contratación" y
    // en pantalla seguiría el expediente.
    const sub = this.nav.subContratacion();
    if (sub >= this.IDX_DOCUMENTOS || sub === this.IDX_HUELLA) {
      this.nav.subContratacion.set(this.ultimoSubContratacion());
    }
    this.tabIndex.set(4);
  }

  /**
   * Avance de Exámenes de ingreso.
   *
   * No sale de un hijo: el formulario vive aquí. Cuenta IPS y lista de
   * exámenes, más un apto/no apto por cada examen marcado.
   */
  private publicarAvanceExamenes(): void {
    if (this.contratacionExcepcional()) { this.nav.publicar('examenes', { hechos: 1, total: 1 }); return; }
    const base = avanceDeForm(this.formGroup3, ['ips', 'selectedExams']);
    // El resultado por examen ya es opcional (detalle); lo que cuenta para
    // contratar es el concepto del proceso y el PDF (pedido #10).
    const concepto = normalizarConcepto(this.formGroup3.get('concepto')?.value);
    const restriccionesOk = concepto !== 'APTO_CON_RESTRICCIONES'
      || !!String(this.formGroup3.get('restricciones')?.value ?? '').trim();
    const decision: Avance = { hechos: concepto && restriccionesOk ? 1 : 0, total: 1 };
    // Examen opcional (2026-11-11): sin PDF ni concepto el paso no se mide, como la ARL.
    if (!this.estadoExamen().pdfCargado && !concepto) { this.nav.publicar('examenes', { hechos: 0, total: 0 }); return; }
    const pdf: Avance = { hechos: this.estadoExamen().pdfCargado ? 1 : 0, total: 1 };
    // La fecha de realización es obligatoria para abrir la ARL.
    const fecha: Avance = { hechos: String(this.formGroup3.get('fechaExamen')?.value ?? '').trim() ? 1 : 0, total: 1 };
    this.nav.publicar('examenes', sumarAvances([base, decision, pdf, fecha]));
  }

  /**
   * Turnos ya no es un paso NI una pantalla.
   *
   * La cola del día y el buscador dejaron de mostrarse: se busca por documento
   * desde el diálogo, y las acciones que vivían ahí (Excel, carnés, refrescar)
   * están en el menú de la barra. `SearchForCandidateComponent` sigue montado
   * —fuera del grupo de pestañas y oculto— porque es quien hace la búsqueda
   * real. La pestaña 0 quedó como hueco para no renumerar las demás.
   */
  readonly TAB_BUSCADOR = 0;

  /** Documento tal como se tecleó, para contrastarlo con el que está en base. */
  readonly documentoBuscado = signal<string | null>(null);

  /** La vista ya se inicializó (existe el buscador): lo espera la restauración de un caso. */
  readonly vistaLista = signal(false);

  /** true entre pedir una búsqueda por documento y recibir su respuesta (con o sin persona). */
  readonly buscando = signal(false);

  /** Turnos (0) siempre entra; el resto respeta el bloqueo por contrato activo. */
  pasoBloqueado(idx: number): boolean {
    return idx > 0 && this.bloqueoContratoTabs();
  }

  seleccionarPaso(idx: number): void {
    if (this.pasoBloqueado(idx)) return;
    this.tabIndex.set(idx);
  }

  /** Mensaje único del bloqueo por contrato activo, para los dos railes. */
  readonly MOTIVO_BLOQUEO =
    'Dé de baja el contrato activo o usa Modificar de todas formas para continuar';

  // ==========================================================================
  // PROMPT DE DOCUMENTO AL ENTRAR
  // ==========================================================================
  /** El buscador real. El prompt le pasa el documento y dispara SU búsqueda. */
  @ViewChild(SearchForCandidateComponent) private buscador?: SearchForCandidateComponent;

  /** Solo se pregunta una vez por visita; reabrir es manual desde la barra. */
  private promptMostrado = false;

  ngAfterViewInit(): void {
    // Ya existe el buscador: un caso que se esté restaurando puede pedir su búsqueda.
    this.vistaLista.set(true);
    // Sin candidato no hay nada que hacer en Selección, así que se pregunta de
    // una. Con candidato ya cargado (se volvió de otra pantalla) no se molesta.
    if (this.candidatoSeleccionado()?.numero_documento) return;
    if (this.promptMostrado) return;
    this.promptMostrado = true;
    // Llegada con la cédula en la URL (recepción de turnos, un caso guardado): se
    // busca directo por el mismo camino del prompt, sin preguntar.
    const cedulaUrl = String(this.router.parseUrl(this.router.url).queryParams['cedula'] ?? '').trim();
    if (cedulaUrl) {
      this.buscarPorDocumento(cedulaUrl);
      return;
    }
    // Fuera del ciclo de render actual: abrir un diálogo dentro de
    // ngAfterViewInit dispara ExpressionChangedAfterItHasBeenChecked.
    setTimeout(() => this.abrirPromptDocumento());
  }

  /**
   * Busca a una persona por documento por el camino del buscador (vetados, robot y
   * cola incluidos). Lo usan la llegada con `?cedula=` y la vuelta a un caso.
   *
   * `buscando` queda en true hasta que el buscador responde (`onCandidatoSeleccionado`,
   * con persona o con null): es lo que la restauración de un caso espera antes de
   * abrir el paso. Se dispara fuera del ciclo de render y con un reintento corto
   * porque el buscador es un `ViewChild` y puede no existir aún.
   */
  buscarPorDocumento(numero: string, tipoDoc?: string | null): void {
    const doc = String(numero ?? '').trim();
    if (!doc) return;
    this.documentoBuscado.set(doc);
    this.buscando.set(true);
    const intentar = (n: number) => {
      const b = this.buscador;
      if (!b) {
        if (n < 30) setTimeout(() => intentar(n + 1), 100);
        else this.buscando.set(false);
        return;
      }
      if (tipoDoc) b.tipoDocSeleccionado = tipoDoc;
      b.cedula = doc;
      b.buscarCandidato();
    };
    setTimeout(() => intentar(0));
    // Un error de red no emite nada: no se deja a nadie esperando para siempre.
    setTimeout(() => { if (this.documentoBuscado() === doc) this.buscando.set(false); }, 25_000);
  }

  /**
   * Pide el documento y delega la búsqueda en `SearchForCandidateComponent`.
   *
   * Se le escriben los campos y se llama a su `buscarCandidato()` en vez de
   * repetir la consulta aquí: ese método también consulta vetados, asegura el
   * estado del robot y encola en la tabla del día. Reimplementarlo habría
   * dejado dos caminos de búsqueda divergiendo.
   */
  // ── Acciones que vivían dentro de Turnos ────────────────────────────────
  /*
   * Descargar Excel, carnés en masa y refrescar estaban enterrados en la
   * pestaña Turnos. Al convertirse Turnos en un diálogo dejaban de estar a
   * mano, así que suben a la barra. Siguen ejecutándose en el buscador, que es
   * su dueño: aquí solo se delega.
   */
  get accionesListas(): boolean {
    return !!this.buscador;
  }

  descargarExcel(): void {
    this.buscador?.abrirDialogExcel();
  }

  generarCarnetsMasivos(): void {
    this.buscador?.pedirCarnetMasivo();
  }

  refrescarRecientes(): void {
    this.buscador?.refrescarRecientes();
  }

  abrirPromptDocumento(): void {
    this.dialog
      .open(DocumentoPromptDialogComponent, { width: '540px', maxWidth: '94vw', autoFocus: false })
      .afterClosed()
      .subscribe((r: DocumentoPrompt | undefined) => {
        if (!r) return;
        const b = this.buscador;
        if (!b) return;
        this.documentoBuscado.set(r.numero);
        b.tipoDocSeleccionado = r.tipoDoc;
        b.cedula = r.numero;
        b.buscarCandidato();
      });
  }

  /**
   * Salto desde la ficha de Selección a los pasos 4 (exámenes) y 5
   * (contratación) del stepper.
   *
   * La ficha ofrece esos dos pasos como pestaña para que, con la persona al
   * frente, no haya que volver arriba a buscarlos. Respeta el mismo bloqueo
   * que los tabs: con contrato activo no se entra sin dar de baja o usar
   * "Modificar de todas formas", igual que si se hiciera click en el paso.
   */
  irAPaso(paso: 'salud' | 'contratacion'): void {
    if (this.bloqueoContratoTabs()) {
      Swal.fire({
        icon: 'info',
        title: 'Contrato activo',
        text: 'Dé de baja el contrato activo o use "Modificar de todas formas" para continuar.',
        confirmButtonColor: '#21263C',
      });
      return;
    }
    // Mismo candado del examen médico que el rail (pedido #10).
    if (paso === 'contratacion' && this.deshabilitarContratacion()) {
      void this.avisarBloqueoContratacion().then((ok) => { if (ok) this.entrarContratacion(); });
      return;
    }
    if (paso === 'contratacion') {
      this.entrarContratacion();
      return;
    }
    this.tabIndex.set(3);
  }

  // ───────── Form Parte 3 ─────────
  formGroup3: FormGroup = this.fb.group({
    ips: ['', Validators.required],
    ipsLab: [''],
    selectedExams: [[], Validators.required],
    selectedExamsArray: this.fb.array([]),
    // Concepto médico del PROCESO (V63). Sin valor por defecto: antes el APTO
    // venía puesto y nadie decidía nada. No es `required` para no frenar el
    // guardado de IPS y exámenes; lo que exige es contratar.
    concepto: [null as ConceptoExamen | null],
    restricciones: [''],
    fechaExamen: [''],
  });

  /**
   * Exámenes de ingreso sin botón "Guardar Salud Ocupacional": IPS, exámenes,
   * resultados y concepto se guardan al cambiar. El PDF NO: se sube solo con
   * «Cargar examen» (`cargarExamen`), independiente del concepto.
   */
  readonly autoSalud = new AutoGuardado(
    () => this.imprimirSaludOcupacional({ silencioso: true }),
    () => {
      const c = this.candidatoSeleccionado();
      return c?.numero_documento ? `${c.tipo_doc || 'CC'}|${c.numero_documento}` : '';
    },
  );

  /** Persona para la que se cargó Salud Ocupacional (para soltar lo pendiente al cambiar). */
  private cedulaSalud: string | null = null;

  private selectedExamsCtrl = this.formGroup3.get('selectedExams')!;
  private selectedExamsArray = this.formGroup3.get('selectedExamsArray') as FormArray;
  /** Lista de exámenes que refleja hoy `selectedExamsArray` / `examFiles` (mismo orden). */
  private examenesPrevios: string[] = [];

  // Señal booleana: hay al menos un NO APTO
  private hayNoApto = signal<boolean>(false);
  private _warnedNoApto = signal<boolean>(false);

  // 🔔 control para no spamear toasts
  private _lastMissingKey = signal<string>('');

  // ───────── Overlay Toast persistente (no-Swal) ─────────
  private _toastNode: HTMLDivElement | null = null;

  private _ensureToastNode(): HTMLDivElement {
    if (this._toastNode && document.body.contains(this._toastNode)) return this._toastNode;

    const node = document.createElement('div');
    node.setAttribute('role', 'status');
    node.style.position = 'fixed';
    node.style.top = '12px';
    node.style.right = '12px';
    node.style.maxWidth = '420px';
    node.style.zIndex = '2147483647';
    node.style.pointerEvents = 'auto';

    node.innerHTML = `
      <div style="
        background:#fff;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.18);
        border:1px solid rgba(0,0,0,.08);overflow:hidden;font-family:system-ui,-apple-system,Segoe UI,Roboto,Ubuntu,'Helvetica Neue',Arial;
      ">
        <div style="display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid rgba(0,0,0,.06);">
          <span style="display:inline-flex;width:22px;height:22px;align-items:center;justify-content:center;border-radius:50%;background:#e8f0fe;">ℹ️</span>
          <div style="font-weight:600;color:#222">Faltan requisitos para Contratación</div>
          <button type="button" aria-label="Cerrar" style="
            margin-left:auto;background:transparent;border:0;cursor:pointer;font-size:18px;line-height:1;color:#444;padding:2px 6px;border-radius:8px;
          ">&times;</button>
        </div>
        <div class="body" style="padding:10px 14px;color:#333;font-size:13px;line-height:1.35;max-height:45vh;overflow:auto;"></div>
      </div>
    `;

    const closeBtn = node.querySelector('button');
    closeBtn?.addEventListener('click', () => this._closeToast());

    document.body.appendChild(node);
    this._toastNode = node;
    return node;
  }

  private _renderToast(htmlList: string): void {
    const node = this._ensureToastNode();
    const body = node.querySelector('.body') as HTMLElement | null;
    if (body) body.innerHTML = htmlList;
  }

  private _closeToast(): void {
    if (this._toastNode) {
      this._toastNode.remove();
      this._toastNode = null;
    }
  }

  // `normalizeText` conserva los espacios: sin quitarlos, "NO APTO" nunca daba
  // 'NOAPTO' y el aviso de examen no apto no salía nunca.
  private isNoApto = (v: unknown) =>
    this.util.normalizeText(v).replace(/[\s_]+/g, '') === 'NOAPTO';

  constructor() {
    // El toast de faltantes vive colgado de document.body y la preview de la
    // foto es un blob URL: si el componente se destruye (navegar a generar
    // documentación, por ejemplo) sin esto, el toast queda pegado sobre la
    // página nueva y el blob no se libera nunca.
    this.destroyRef.onDestroy(() => {
      this._closeToast();
      this.liberarPreviewFoto();
      this.cerrarDialogSemanas();
    });

    const safeJson = <T>(raw: any, fallback: T): T => {
      try {
        if (typeof raw !== 'string') return fallback;
        const parsed = JSON.parse(raw);
        return (Array.isArray(parsed) || typeof parsed === 'object') ? (parsed as T) : fallback;
      } catch { return fallback; }
    };

    this.isBrowser.set(isPlatformBrowser(this.platformId));

    // Un CASO (módulo de turnos) guarda de esta pantalla su estado real —la persona y
    // el paso abierto— y al volver la repone por sus propios caminos (buscar, abrir el
    // paso). Sin esto el caso fotografiaba los campos y los volvía a escribir: la ficha
    // salía llena con "Sin candidato" arriba y nada se guardaba donde tocaba.
    this.destroyRef.onDestroy(this.registroVista.registrar(new AdaptadorPipelineCaso({
      documentoEnPantalla: () => this.candidatoSeleccionado()?.numero_documento ?? null,
      tipoDocEnPantalla: () => this.candidatoSeleccionado()?.tipo_doc ?? null,
      nombreEnPantalla: () => this.nombreCandidato || null,
      capaAbierta: () => this.capaActiva(),
      pasoAbierto: () => this.pasoAbiertoId(),
      catalogo: () => ({
        seleccion: this.subSeleccionVisible(), ia: this.subIa,
        contratacion: this.subContratacion, documentos: this.subDocumentos,
      }),
      capas: () => this.capas,
      vistaLista: () => this.vistaLista(),
      buscando: () => this.buscando(),
      documentoBuscado: () => this.documentoBuscado(),
      buscarPorDocumento: (d, t) => this.buscarPorDocumento(d, t),
      abrirPaso: (a) => this.abrirPasoDeCaso(a),
      raiz: () => this.host.nativeElement,
    })));
    // Solicitudes de aprobación (28-nov): una respondida o retirada —desde el pill o desde la
    // campana— cambia el contrato o la remisión de la persona en pantalla: se relee.
    let respuestasVistas = this.solicitudes.respondidas();
    effect(() => {
      const n = this.solicitudes.respondidas();
      if (n === respuestasVistas) return;
      respuestasVistas = n;
      untracked(() => { if (this.candidatoSeleccionado()?.numero_documento) this.recargarCandidato(); });
    });
    // Enlace de un aviso (correo, historial de notificaciones, «Ver candidato» del panel):
    // ?cedula=…&solicitud=baja-12. La primera cédula la busca ngAfterViewInit; las siguientes
    // (ya en esta pantalla) se buscan aquí. La solicitud abre su panel.
    let primeraUrl = true;
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((q) => {
      const cedula = String(q.get('cedula') ?? '').trim();
      if (!primeraUrl && cedula
          && cedula !== String(this.candidatoSeleccionado()?.numero_documento ?? '').trim()
          && cedula !== this.documentoBuscado()) {
        this.buscarPorDocumento(cedula);
      }
      primeraUrl = false;
      const sol = solicitudDesdeEnlace(`?solicitud=${q.get('solicitud') ?? ''}`);
      if (sol && this.isBrowser()) setTimeout(() => void this.abrirSolicitudDeEnlace(sol.tipo, sol.id));
    });

    // Aviso de semanas cotizadas como modal (ver sincronizarDialogSemanas). Lee las señales y
    // abre/cierra el diálogo fuera del seguimiento.
    effect(() => {
      if (!this.isBrowser()) return;
      this.avisoActual(); this.avisoSemanas(); this.candidatoSeleccionado();
      untracked(() => this.sincronizarDialogSemanas());
    });

    // Firma del contrato: el aviso de contrato activo solo sale con los documentos
    // firmados (ver contratoFirmado). Se consulta cuando hay un contrato real vigente.
    effect(() => {
      const cand = this.candidatoSeleccionado();
      const proc = this._procesoContrato();
      const ced = String(cand?.numero_documento ?? '').trim();
      this.firmaContrato.set(null);
      if (!ced || !tieneContratoActivoReal(proc)) return;
      this.docsParametrizados.estadoFirma(ced)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (e) => {
            if (String(this.candidatoSeleccionado()?.numero_documento ?? '').trim() === ced) {
              this.firmaContrato.set(firmaDelContrato(e));
            }
          },
          error: () => { /* sin estado de firma = no firmado: no se bloquea */ },
        });
    });

    // Cambiar de paso o de persona no pasa por ningún campo: se avisa para que el
    // caso activo lo recuerde igual que recuerda lo escrito.
    effect(() => {
      this.tabIndex(); this.nav.panelSeleccion(); this.nav.subContratacion();
      this.accesosAbiertos(); this.candidatoSeleccionado();
      untracked(() => this.registroVista.notificarCambio());
    });

    // 1) Mantener MISMA instancia de FormArray → clear() + push()
    this.selectedExamsCtrl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((exams: string[]) => {
        const arr = this.selectedExamsArray;
        // El orden no importa (25-nov): agregar o quitar un examen de la lista
        // (p. ej. Colinesterasa) después de marcar APTO / NO APTO o de adjuntar
        // el PDF NO borra lo ya hecho en los demás. Se conserva por NOMBRE de
        // examen, no por posición (la lista puede reordenarse al agregar).
        const previos = this.examenesPrevios;
        const archivosPrevios = this.examFiles() ?? [];
        const estadoPorExamen = new Map<string, string | null>();
        const archivoPorExamen = new Map<string, File | undefined>();
        previos.forEach((e, i) => {
          estadoPorExamen.set(e, (arr.at(i)?.get('aptoStatus')?.value as string | null) ?? null);
          archivoPorExamen.set(e, archivosPrevios[i]);
        });
        while (arr.length) arr.removeAt(0);
        // Sin APTO por defecto (pedido #10): lo que no se había marcado queda sin marcar.
        const lista = exams || [];
        lista.forEach((e) =>
          arr.push(this.fb.group({ aptoStatus: [estadoPorExamen.get(e) ?? null] }))
        );
        // Slots de archivos alineados con la lista nueva, conservando los adjuntos.
        this.examFiles.set(lista.map((e) => archivoPorExamen.get(e)) as File[]);
        this.examenesPrevios = [...lista];

        this.recalcHayNoApto();
      });

    // 1.1) Recalcular “hayNoApto”
    merge(this.selectedExamsArray.valueChanges, this.selectedExamsArray.statusChanges)
      .pipe(startWith(this.selectedExamsArray.value), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.recalcHayNoApto());

    // 1.1.b) Concepto del proceso → señal (la lee el bloqueo de Contratación).
    //        Un examen marcado NO APTO a mano propone el concepto NO APTO si aún
    //        no hay ninguno: es la consecuencia visible de lo que se marcó, no un
    //        valor por defecto, y se puede cambiar ahí mismo.
    const ctrlConcepto = this.formGroup3.get('concepto')!;
    ctrlConcepto.valueChanges
      .pipe(startWith(ctrlConcepto.value), takeUntilDestroyed(this.destroyRef))
      .subscribe((v) => this.conceptoForm.set(normalizarConcepto(v)));
    this.selectedExamsArray.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (!this.selectedExamsArray.dirty) return;
        this.proponerConceptoNoApto();
      });
    // Lo que se muestra del examen (y el avance del rail) también depende del
    // PDF cargado, que no es un campo del formulario.
    effect(() => {
      this.estadoExamen();
      untracked(() => this.publicarAvanceExamenes());
    });
    effect(() => {
      this.procesoContratacion();
      untracked(() => this.publicarAvanceArl());
    });

    // 1.2) Publicar el avance de Exámenes al rail. Se escucha el formulario
    //      entero (no solo el FormArray) porque IPS y la lista de exámenes
    //      también cuentan, y se escucha `statusChanges` porque habilitar o
    //      deshabilitar un campo cambia cuántas casillas hay que llenar.
    merge(this.formGroup3.valueChanges, this.formGroup3.statusChanges)
      .pipe(startWith(null), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => { this.syncSaludValores(); this.publicarAvanceExamenes(); });

    // 2) Cédula + biometría (embebida y refresh opcional)
    //
    // OJO con lo que dispara este effect: `candidatoSeleccionado` se re-setea
    // con una referencia NUEVA tras cada guardado (recargarCandidato y los
    // flujos de confirmación), no solo cuando cambia la persona. Antes cada
    // guardado relanzaba biometría + documentos + historial (~13 peticiones y
    // el diálogo del historial reabriéndose solo). Ahora las recargas internas
    // se marcan (`refrescoSilencioso`) y solo actualizan lo local; la cascada
    // completa corre únicamente cuando la consulta viene del buscador.
    effect(() => {
      if (!this.isBrowser()) return;
      this.getFullName();
      this.getNumeroDocumento();

      const cand = this.candidatoSeleccionado();
      const ced = cand?.numero_documento ? String(cand.numero_documento) : null;

      const silencioso = this.refrescoSilencioso;
      this.refrescoSilencioso = false;
      // El cambio de persona se detecta por TITULAR (tipo|número): dos
      // titulares distintos pueden compartir número (CC vs C.C/CE) y con la
      // cédula sola pasar de uno al otro se veía como "misma persona".
      const claveTitular = ced ? this.claveTitular(cand) : null;
      const cambioPersona = claveTitular !== this.titularAtendido;
      this.titularAtendido = claveTitular;
      this.cedulaAtendida = ced;

      // Lo embebido en el payload se refleja: es local y ya está fresco. Pero
      // `by-document` NO trae `biometria`: en la recarga silenciosa tras volver
      // a firmar eso la ponía en null y la firma desaparecía de la tarjeta.
      // Para la MISMA persona sin biometría en el payload se conserva la que hay.
      if (cand?.biometria || cambioPersona) this.setBiometriaFromCandidate(cand);

      if (!ced) {
        this.examenMedicoDoc.set(null);
        this.arlDoc.set(null);
        this.arlDocs.set([]);
        this.fotoDoc.set(null);
        this.liberarPreviewFoto();
        this.fotoDataUrl.set(null);
        return;
      }

      // Recarga interna de la MISMA persona: nada nuevo que pedirle al
      // servidor, y la vista previa local sigue siendo su foto (soltarla acá
      // era lo que dejaba el avatar en blanco justo después de subirla).
      if (silencioso && !cambioPersona) return;

      const bio = cand?.biometria ?? null;
      if (!bio || this.isBioStale(bio)) {
        this.refreshBiometriaForCandidate(ced).catch(() => this.biometria.set(null));
      }
      this.refreshDocsDelCandidato(ced);

      // La vista previa local es del candidato ANTERIOR: si no se suelta, se
      // queda mostrando su foto encima del nuevo (y además fuga el blob).
      this.liberarPreviewFoto();
      this.fotoDataUrl.set(null);
      this.fotoUrlFallida.set(null);
    });

    this.autoSalud.vigilar(this.formGroup3, this.destroyRef);

    // 3) Autollenar Salud Ocupacional desde la PRIMERA entrevista
    effect(() => {
      if (!this.isBrowser()) return;
      const cand = this.candidatoSeleccionado();
      const formArray = this.selectedExamsArray;

      // Otra persona: lo pendiente de la anterior se descarta y lo que se
      // parchee ahora no cuenta como editado por el usuario.
      const cedulaSalud = cand?.numero_documento ? `${cand.tipo_doc || 'CC'}|${cand.numero_documento}` : null;
      if (cedulaSalud !== this.cedulaSalud) {
        this.cedulaSalud = cedulaSalud;
        this.autoSalud.cancelar();
        this.formGroup3.markAsPristine();
        // Lo marcado / adjuntado era de la persona anterior: no se arrastra.
        this.examenesPrevios = [];
        while (formArray.length) formArray.removeAt(0);
        this.examFiles.set([]);
      }

      if (!cand || !cand.entrevistas?.length) {
        this.saludFingerprint = null;
        this.examenesPrevios = [];
        this.formGroup3.reset();
        while (formArray.length) formArray.removeAt(0);
        this.examFiles.set([]); // limpiar archivos si no hay entrevista
        this.recalcHayNoApto();
        return;
      }

      const ent = cand.entrevistas[0];
      const proc = ent?.proceso;
      const em = proc?.examen_medico;

      // Este effect corre con CADA referencia nueva del candidato, y tras
      // guardar cualquier pestaña el padre recarga (misma persona, referencia
      // nueva). Si los datos de salud no cambiaron, reconstruir acá borraba
      // los PDFs de exámenes que el usuario ya había adjuntado sin guardar
      // (examFiles volvía a quedar en huecos vacíos) y "No hay archivos PDF
      // de exámenes para unir" aparecía sin explicación.
      const huella = [
        cand.numero_documento, cand.tipo_doc,
        em?.ips ?? '', em?.ips_lab ?? '', em?.examenes ?? '', em?.resultados ?? '',
        em?.concepto ?? '', em?.restricciones ?? '', em?.fecha_examen ?? '',
      ].join('§');
      if (huella === this.saludFingerprint) return;
      this.saludFingerprint = huella;

      if (!em) {
        this.formGroup3.patchValue(
          { ips: '', ipsLab: '', selectedExams: [], concepto: null, restricciones: '', fechaExamen: '' },
          { emitEvent: false });
        this.syncSaludValores();
        this.conceptoForm.set(null);
        this.examenesPrevios = [];
        while (formArray.length) formArray.removeAt(0);
        this.examFiles.set([]);
        this.recalcHayNoApto();
        return;
      }

      const exams: string[] = safeJson<string[]>(em.examenes, []);
      const results: ExamenResultadoForm[] = safeJson<ExamenResultadoForm[]>(em.resultados, []);

      this.formGroup3.patchValue(
        {
          ips: em.ips ?? '', ipsLab: em.ips_lab ?? '', selectedExams: exams ?? [],
          // Concepto del proceso (V63): tal cual está guardado, sin inventar uno.
          concepto: normalizarConcepto(em.concepto),
          restricciones: em.restricciones ?? '',
          fechaExamen: em.fecha_examen ? String(em.fecha_examen).slice(0, 10) : '',
        },
        { emitEvent: true }
      );

      setTimeout(() => {
        const len = formArray.length;
        for (let i = 0; i < len; i++) {
          const fg = formArray.at(i) as FormGroup;
          // Sin APTO por defecto: lo que no se marcó queda sin marcar. Misma
          // persona: lo marcado en pantalla (más nuevo que lo guardado) se queda.
          const local = fg.get('aptoStatus')?.value || null;
          fg.patchValue({ aptoStatus: local || results[i]?.aptoStatus || null }, { emitEvent: false });
        }
        // Slots de archivos: los PDF adjuntados y aún sin «Cargar examen» se
        // CONSERVAN (el valueChanges de la lista ya los realineó por nombre).
        // Antes esto los vaciaba al recargar tras guardar un APTO, y adjuntar
        // primero el PDF y marcar después terminaba en «Adjunta el PDF».
        const files = [...(this.examFiles() ?? [])];
        files.length = formArray.length;
        this.examFiles.set(files);
        this.recalcHayNoApto();
      });
    });

    // 4) Aviso por concepto “NO APTO”. Solo cuando lo marca una persona: al
    //    abrir a alguien que ya estaba NO APTO el estado se ve en la pestaña,
    //    no hace falta un modal cada vez.
    this.formGroup3.get('concepto')!.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((v) => {
        const noApto = normalizarConcepto(v) === 'NO_APTO';
        if (!noApto) { this._warnedNoApto.set(false); return; }
        if (!this.formGroup3.get('concepto')!.dirty || this._warnedNoApto()) return;
        this._warnedNoApto.set(true);
        Swal.fire({
          icon: 'warning',
          title: 'Examen no apto',
          text: 'Con el concepto NO APTO el proceso queda rechazado (901 examen) y no se puede contratar. '
            + 'Si fue un error, cambia el concepto y el proceso se reabre.',
          confirmButtonText: 'Entendido',
        });
      });

    // 5) 🔔 Toast AUTOMÁTICO (overlay propio) con detalle de lo que FALTA (top-end)
    effect(() => {
      if (!this.isBrowser()) return;
      const cand = this.candidatoSeleccionado();
      if (!cand) { this._closeToast(); return; }

      const missing = this._missingForContratacion();
      const key = missing.join('|');

      // solo mostrar si hay algo faltante y cambió el "hash" de motivos
      if (missing.length > 0) {
        if (key !== this._lastMissingKey()) {
          this._lastMissingKey.set(key);
          const htmlList = `<ul style="margin:0;padding-left:18px;text-align:left">
            ${missing.map(m => `<li>${m}</li>`).join('')}
          </ul>`;
          this._renderToast(htmlList);
        } else {
          // ya estaba abierto, no actualizar => nada
        }
      } else {
        // ya no falta nada ⇒ cerrar si está abierto
        this._lastMissingKey.set('');
        this._closeToast();
      }
    });

    // 5.85) La puerta de la generación, al canal compartido: el módulo
    //       Documentos ofrece "Generar y subir" y hasta ahora llevaba allá
    //       aunque faltara "Pago y Transporte", que es lo que de verdad
    //       decide. Con esto el botón se apaga con su motivo, en vez de
    //       mandar a una pantalla que va a rechazar el trabajo.
    effect(() => {
      this.nav.generacion.set({
        puede: this.puedeGenerarDocumentacion(),
        motivo: this.tooltipGenerarDocumentacion(),
      });
    });

    // 5.89) Entrevista cerrada por identidad incompleta y abierta en pantalla
    //       (es el panel por defecto de cada persona): se lleva a Cédula &
    //       Huella, que es lo que hay que llenar primero.
    effect(() => {
      if (!this.entrevistaBloqueadaPorIdentidad()) return;
      if (this.accesosAbiertos()) return;
      if (this.tabIndex() !== 2 || this.nav.panelSeleccion() !== 'entrevista') return;
      untracked(() => {
        const entrevista = this.subSeleccion.find((s) => s.id === 'entrevista');
        if (entrevista) this.abrirSubSeleccion(entrevista);
      });
    });

    // 5.9) Biometría al servicio compartido: el paso Cédula & Huella la pinta y
    //      la captura, pero quien sabe resolver sus URLs es este componente.
    effect(() => {
      this.candidatoSeleccionado();
      this.fotoDataUrl(); this.huellaDataUrl(); this.firmaDataUrl();
      this.nav.biometria.set({
        foto: this.avatarPhotoUrl(),
        firma: this.bioLocalPub('firma') ?? this.getBioUrlPub('firma'),
        huella: this.bioLocalPub('huella') ?? this.getBioUrlPub('huella'),
      });
    });

    // 5.94) "Guardé biometría": releerla y soltar la copia local.
    //       La ruta del archivo no cambia al volver a firmar
    //       (`…/biometria/file/{cedula}/firma`), así que sin invalidar el blob
    //       descargado se seguiría pintando la firma anterior.
    effect(() => {
      const n = this.nav.pedidoBiometria();
      if (n === this.pedidoBiometriaAtendido) return;
      this.pedidoBiometriaAtendido = n;
      if (n > 0) this.recargarBiometria();
    });

    // 5.95) "Ábreme la cámara" desde Cédula & Huella.
    effect(() => {
      const n = this.nav.pedidoFoto();
      if (n === this.pedidoFotoAtendido) return;
      this.pedidoFotoAtendido = n;
      if (n > 0) this.openCamera();
    });

    // 5.96) Comprobar correo y WhatsApp desde donde el dato está a la vista:
    //       la ficha y el paso Cédula & Huella.
    effect(() => {
      const n = this.nav.pedidoCorreo();
      if (n === this.pedidoCorreoAtendido) return;
      this.pedidoCorreoAtendido = n;
      if (n > 0) this.confirmarCorreoBienvenida();
    });

    effect(() => {
      const n = this.nav.pedidoWhatsapp();
      if (n === this.pedidoWhatsappAtendido) return;
      this.pedidoWhatsappAtendido = n;
      if (n > 0) this.confirmarWhatsAppBienvenida();
    });

    // 5.97) Régimen especial/de excepción según el robot de ADRES: se consulta
    //       una vez por persona (las recargas tras guardar no lo repiten).
    effect(() => {
      const cand = this.candidatoSeleccionado();
      const doc = String(cand?.['numero_documento'] ?? '').trim();
      const tipoDoc = (cand?.['tipo_doc'] as string) || null;
      untracked(() => this.cargarRegimenExcepcion(doc, tipoDoc));
    });

    // 5.98) Estado del registro (solo registro / a medias / completo): en cada
    //       carga de la ficha, porque la Entrevista va completando secciones.
    effect(() => {
      const cand = this.candidatoSeleccionado();
      const doc = String(cand?.['numero_documento'] ?? '').trim();
      const tipoDoc = (cand?.['tipo_doc'] as string) || null;
      untracked(() => this.cargarEstadoFormulario(doc, tipoDoc));
    });

    // 6) Contrato ACTIVO ⇒ el rail y las pestañas quedan deshabilitados hasta
    //    dar de baja (o usar "Modificar de todas formas"); el banner rojo de
    //    arriba explica por qué y ofrece las dos salidas.
    //
    //    Antes esto además saltaba a la pestaña 0 para dejar solo "Turnos".
    //    Turnos ya no es una pantalla, así que ese salto mandaba al usuario a
    //    un panel vacío. Se queda donde estaba: ve el paso bloqueado y el
    //    motivo, que es la información útil.
  }

  // ───────── API UI ────────
  onCandidatoSeleccionado(candidato: any | null): void {
    this.buscando.set(false);
    // El override es por candidato: al cambiar de persona vuelve a exigir "Dar de baja".
    this.modificacionForzada.set(false);
    this.avisoForzadaOculto.set(false);
    this.avisoNoAplicaOculto.set(false);
    this.avisoRegimenOculto.set(false);
    this.avisoSemanasOculto.set(false);
    const proc = candidato?.entrevistas?.[0]?.proceso;
    // Muestra la auditoría previa si el proceso ya trae un override sellado.
    this.overrideAuditNombre.set(proc?.modificado_por || '');
    this.overrideAuditFecha.set(proc?.modificado_en || null);
    // Consulta EXTERNA (del buscador): los hijos incluyen este número en sus
    // llaves de "misma persona", así re-consultar a alguien SÍ re-rellena sus
    // formularios (las recargas internas tras guardar no lo incrementan y por
    // eso no pisan lo editado sin guardar).
    this.consultaSeq.update(v => v + 1);
    this.candidatoSeleccionado.set(candidato);
  }

  /**
   * Recarga el candidato desde el backend tras guardar la entrevista. Si el proceso
   * anterior era terminal, el backend abrió uno nuevo; al re-fetch y setear una
   * referencia nueva, las píldoras (contrato/prueba) y el Historial reflejan el
   * proceso nuevo SIN tener que volver a buscar a la persona.
   */
  recargarCandidato(): void {
    // Con el guardado automático cada campo guardado pide recarga: las que llegan
    // seguidas se juntan en una sola. Se recuerda la persona para no recargar a
    // otra si se cambió entre medias.
    const pedida = (this.numeroDocumento || this.candidatoSeleccionado()?.numero_documento || '')
      .toString().trim();
    if (!pedida) return;
    if (this.recargaTimer) clearTimeout(this.recargaTimer);
    this.recargaTimer = setTimeout(() => {
      this.recargaTimer = null;
      const actual = (this.numeroDocumento || this.candidatoSeleccionado()?.numero_documento || '')
        .toString().trim();
      if (actual === pedida) this.recargarCandidatoYa();
    }, 700);
  }

  private recargaTimer: ReturnType<typeof setTimeout> | null = null;

  private recargarCandidatoYa(): void {
    const ced = (this.numeroDocumento || this.candidatoSeleccionado()?.numero_documento || '')
      .toString().trim();
    if (!ced) return;
    // Se recarga el MISMO titular: con cédula duplicada (CC vs C.C), sin el
    // tipo el backend podría devolver la otra fila y "saltar" de persona.
    this.registroProceso.getCandidatoPorDocumento(
      ced, true, this.candidatoSeleccionado()?.tipo_doc
    ).subscribe({
      next: (cand: any) => {
        if (cand) {
          this.refrescoSilencioso = true; // misma persona: sin cascada de peticiones
          this.candidatoSeleccionado.set({ ...cand });
          // Refresca el sello de auditoría del override si el backend lo actualizó.
          const proc = cand?.entrevistas?.[0]?.proceso;
          if (proc?.modificado_por) {
            this.overrideAuditNombre.set(proc.modificado_por);
            this.overrideAuditFecha.set(proc.modificado_en || null);
          }
        }
      },
      error: (err: any) => console.error('[pipeline] No se pudo recargar el candidato:', err),
    });
  }

  getFullName(): void {
    const c = this.candidatoSeleccionado();
    this.nombreCandidato = c
      ? [c.primer_nombre, c.segundo_nombre, c.primer_apellido, c.segundo_apellido]
        .map(v => (v ?? '').toString().trim())
        .filter(v => v.length > 0)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
      : '';
  }

  getNumeroDocumento(): void {
    const c = this.candidatoSeleccionado();
    this.numeroDocumento = c?.numero_documento != null ? String(c.numero_documento).trim() : '';
  }

  generacionDocumentos(): void {
    this.router.navigate(['dashboard/hiring/generate-contracting-documents', this.numeroDocumento]);
  }

  // ───────── CARNETS MASIVOS ─────────
  /**
   * Abre la revisión de generación masiva de carnets con las cédulas de la
   * cola del día. El diálogo valida quién tiene todo completo, marca por
   * defecto solo a los que aún no tienen carnet y deja previsualizar antes de
   * generar.
   */
  /**
   * Borra la entrevista/proceso del candidato consultado.
   *
   * Lo que NO se borra: el candidato ni su formulario web. Si llenó el paso 1 o
   * el formulario completo, eso queda intacto — no tiene por qué volver a
   * llenarlo porque se anuló un proceso de selección.
   *
   * Lo que sí se va, en cascada: proceso, contrato y antecedentes.
   */
  /** Aviso/confirmación como MatDialog, para poder abrirlo sobre otro diálogo. */
  private avisoDialog(data: AvisoDialogData): Promise<boolean> {
    return firstValueFrom(
      this.dialog.open<AvisoDialogComponent, AvisoDialogData, boolean>(
        AvisoDialogComponent, { data, autoFocus: 'dialog', restoreFocus: false },
      ).afterClosed(),
    ).then(r => r === true);
  }

  async eliminarProcesoDelHistorial(row: any): Promise<boolean> {
    const doc = String(
      row?.numero_documento
      ?? this.candidatoSeleccionado()?.numero_documento
      ?? this.numeroDocumento
      ?? '',
    ).trim();
    if (!doc) return false;

    // `id` de la fila = ProcesoCandidato.id (lo trae ProcesoMiniSerializer).
    // Se manda explícito para borrar ESE registro y no el más reciente.
    const procesoId = Number(row?.id) || null;
    const codigo = String(row?.codigo_contrato ?? '').trim();

    // MatDialog y no Swal: esto se dispara DESDE el diálogo del historial y un
    // Swal ahí queda detrás. El CDK apila por orden de apertura.
    const isConfirmed = await this.avisoDialog({
      icono: 'warning',
      titulo: 'Eliminar el proceso',
      html:
        `Se borra la <b>entrevista completa</b> de este registro (<b>${doc}</b>), con su proceso, `
        + `antecedentes${codigo ? ` y el contrato <b>${codigo}</b>` : ''}.`
        + `<br><br><b>NO</b> se borra el candidato ni su formulario web: `
        + `lo que llenó (paso 1 o formulario completo) queda igual.`
        + `<br><br>Esto no se puede deshacer.`,
      textoConfirmar: 'Sí, eliminar',
      textoCancelar: 'Cancelar',
    });
    if (!isConfirmed) return false;

    const borrar = (forzar: boolean) =>
      firstValueFrom(this.registroProceso.eliminarProceso(doc, { procesoId, forzar }));

    try {
      let res;
      try {
        res = await borrar(false);
      } catch (e: any) {
        // 409 = contrato activo. Se pregunta una segunda vez, con el código a
        // la vista, en vez de borrarlo de una.
        if (e?.status !== 409) throw e;
        const forzarOk = await this.avisoDialog({
          icono: 'error',
          titulo: 'El contrato está ACTIVO',
          html: `Esta persona tiene el contrato <b>${e?.error?.codigo_contrato || codigo || '—'}</b> vigente.`
            + `<br><br>Lo normal es darle la baja primero. ¿Aun así quieres borrar el proceso?`,
          textoConfirmar: 'Borrar de todas formas',
          textoCancelar: 'Cancelar',
        });
        if (!forzarOk) return false;
        res = await borrar(true);
      }

      await this.avisoDialog({
        icono: 'success',
        titulo: 'Proceso eliminado',
        html: `Se borró la entrevista <b>${res.eliminado.entrevista_id}</b>`
          + (res.eliminado.antecedentes ? ` y ${res.eliminado.antecedentes} antecedente(s)` : '')
          + `.<br><br>El candidato y su formulario siguen ahí.`,
      });
      return true;
    } catch (e: any) {
      console.error('[pipeline] eliminar proceso', e);
      await this.avisoDialog({
        icono: 'error', titulo: 'Error',
        html: mensajeDeErrorLog('pipeline/eliminar-proceso', e, 'No se pudo eliminar el proceso.'),
      });
      return false;
    }
  }

  async abrirCarnetMasivo(cedulas: string[] = []): Promise<void> {
    const ref = this.dialog.open(CarnetMasivoDialogComponent, {
      maxWidth: '96vw',
      maxHeight: '92vh',
      data: { cedulas },
      panelClass: 'dialog-responsive',
    });
    const hubo = await firstValueFrom(ref.afterClosed());
    // Si se generó alguno, el candidato abierto puede haber cambiado de estado.
    if (hubo && this.candidatoSeleccionado()?.numero_documento) this.recargarCandidato();
  }

  // ───────── ANTECEDENTES (ROBOTS) ─────────
  /**
   * Re-abre las 8 fuentes de antecedentes del candidato consultado para que la
   * flota vuelva a consultarlas y suba PDFs nuevos.
   *
   * Normalmente el backend solo re-consulta cuando la fila lleva más de
   * ESTADO_ROBOT_STALE_DAYS sin tocarse (o cuando la persona llena el
   * formulario web). Este botón es la salida manual para cuando se necesita el
   * antecedente al día ya. Cuesta una pasada completa de robots, por eso pide
   * confirmación explícita.
   */
  async forzarConsultaAntecedentes(): Promise<void> {
    const cand = this.candidatoSeleccionado();
    const doc = cand?.numero_documento != null ? String(cand.numero_documento).trim() : '';
    if (!doc) return;

    const { isConfirmed } = await Swal.fire({
      icon: 'question',
      title: 'Forzar consulta de antecedentes',
      html:
        `Se volverán a consultar <b>todos</b> los antecedentes de ` +
        `<b>${this.nombreCandidato || doc}</b> (${doc}).<br><br>` +
        `Los estados actuales se archivan y quedan en <b>SIN_CONSULTAR</b>; ` +
        `los robots los toman en los próximos minutos y suben los PDF nuevos.`,
      showCancelButton: true,
      confirmButtonText: 'Sí, volver a consultar',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#111827',
    });
    if (!isConfirmed) return;

    try {
      Swal.fire({ title: 'Re-abriendo antecedentes...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
      const resp = await firstValueFrom(this.registroProceso.forzarConsultaAntecedentes({
        tipo_doc: cand?.tipo_doc ?? null,
        numero_documento: doc,
      }));
      Swal.close();
      const msg = resp?.mensaje || 'Antecedentes re-abiertos.';
      if (resp?.reabierto) {
        this.snack.open(msg, 'OK', { duration: 5000 });
      } else {
        // Ya estaba en cola / no había nada que re-abrir: no es un error.
        Swal.fire({ icon: 'info', title: 'Sin cambios', text: msg, confirmButtonColor: '#111827' });
      }
    } catch (err: any) {
      Swal.close();
      console.error('[antecedentes] forzar falló', err);
      const detalle = err?.error?.detail || err?.message || 'No se pudo re-abrir la consulta.';
      Swal.fire({ icon: 'error', title: 'No se pudo', text: detalle, confirmButtonColor: '#111827' });
    }
  }

  // ───────── CONFIRMACIÓN CONTACTO ─────────
  /**
   * Comprobar que el correo EXISTE.
   *
   * Antes esto abría un textarea, no enviaba nada y marcaba el contacto como
   * comprobado igual: se comprobaba la intención del operador, no el correo de
   * la persona. Ahora se manda de verdad con una plantilla publicada, y solo se
   * marca si el proveedor confirma el envío.
   */
  /**
   * Le reenvía al candidato el código con el que entra a revisar y actualizar sus datos.
   *
   * Confirma antes de disparar: manda un correo de verdad y el backend solo admite tres por
   * destinatario cada quince minutos, así que un clic accidental gasta uno de los tres.
   */
  async reenviarAccesoCandidato(): Promise<void> {
    const cand = this.candidatoSeleccionado();
    const documento = (cand?.numero_documento ?? '').toString().trim();
    if (!documento) return;

    const confirma = await Swal.fire({
      title: 'Enviar código de acceso',
      text: 'Le llegará un código a su correo para que entre a revisar y actualizar sus datos. Vence en 10 minutos.',
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Enviar',
      cancelButtonText: 'Cancelar',
    });
    if (!confirma.isConfirmed) return;

    try {
      const r = await this.accesoCandidato.reenviar(documento);
      await Swal.fire('Código enviado', r.mensaje, 'success');
    } catch (e: any) {
      // 422 = el backend sabe por qué no pudo y lo explica; cualquier otro error es de red.
      const mensaje = e?.error?.mensaje
        ?? 'No se pudo enviar el código. Intente de nuevo en unos minutos.';
      await Swal.fire('No se envió', mensaje, 'error');
    }
  }

  async confirmarCorreoBienvenida(): Promise<void> {
    const cand = this.candidatoSeleccionado();
    if (!cand?.id) return;

    const destino = (cand.contacto?.email || cand.correo_electronico || cand.correo || '').trim() || null;
    if (!destino) {
      await Swal.fire('Sin correo', 'Esta persona no tiene correo registrado. Añádelo en la ficha.', 'info');
      return;
    }

    const r = await firstValueFrom(this.dialog.open<
      ContactoComprobarDialogComponent, unknown, ContactoComprobarResultado
    >(ContactoComprobarDialogComponent, {
      width: '640px', maxWidth: '95vw', autoFocus: false,
      data: {
        modo: 'correo',
        nombre: this.nombreCandidato || null,
        cedula: cand.numero_documento ? String(cand.numero_documento) : null,
        destino,
        password: null,
      },
    }).afterClosed());

    if (!r?.confirmado) return;
    await this.marcarContacto(cand, { correo_confirmado: true }, 'Correo comprobado');
  }

  /** Marca el contacto y refleja el cambio sin relanzar toda la cascada. */
  private async marcarContacto(
    cand: Record<string, any>,
    campos: { correo_confirmado?: boolean; whatsapp_confirmado?: boolean },
    aviso: string,
  ): Promise<void> {
    try {
      Swal.fire({ title: 'Guardando…', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
      await firstValueFrom(this.registroProceso.confirmarContacto(cand['id'], campos));
      // Referencia NUEVA: con la misma, la señal no notifica, el effect nunca
      // consume `refrescoSilencioso` y la bandera queda pegada (la siguiente
      // consulta real de esta persona se saltaría la cascada).
      this.refrescoSilencioso = true;
      this.candidatoSeleccionado.set({
        ...cand,
        contacto: { ...(cand['contacto'] || {}), ...campos },
      });
      Swal.close();
      this.snack.open(aviso, 'OK', { duration: 3000 });
    } catch (err) {
      Swal.close();
      Swal.fire('Error', mensajeDeErrorLog('confirmarContacto', err, 'No se pudo guardar.'), 'error');
    }
  }

  /**
   * Comprobar que el WhatsApp EXISTE.
   *
   * Mismo problema que el correo: no mandaba nada. Ahora arma el mensaje con el
   * enlace de ingreso, el usuario y la contraseña, abre WhatsApp con el texto
   * puesto, y marcar queda a un paso aparte —quien sabe si llegó es quien lo
   * mandó—.
   */
  async confirmarWhatsAppBienvenida(): Promise<void> {
    const cand = this.candidatoSeleccionado();
    if (!cand?.id) return;

    const destino = (cand.contacto?.whatsapp || cand.contacto?.celular
      || cand.numCelular || cand.telefono || cand.celular || '').toString().trim() || null;
    if (!destino) {
      await Swal.fire('Sin número', 'Esta persona no tiene WhatsApp registrado. Añádelo en la ficha.', 'info');
      return;
    }

    const r = await firstValueFrom(this.dialog.open<
      ContactoComprobarDialogComponent, unknown, ContactoComprobarResultado
    >(ContactoComprobarDialogComponent, {
      width: '640px', maxWidth: '95vw', autoFocus: false,
      data: {
        modo: 'whatsapp',
        nombre: this.nombreCandidato || null,
        cedula: cand.numero_documento ? String(cand.numero_documento) : null,
        destino,
        password: cand.contacto?.password || cand.password || null,
      },
    }).afterClosed());

    if (!r?.confirmado) return;
    await this.marcarContacto(cand, { whatsapp_confirmado: true }, 'WhatsApp comprobado');
  }

  async darDeBajaManual() {
    const cc = this.candidatoSeleccionado()?.numero_documento;
    if (!cc) return;

    // Contrato que el trabajador YA FIRMÓ en la plataforma (19-nov): el diálogo lo dice y pide
    // escribir su código. ms-hr exige la misma confirmación (ver baja-contrato.rules.ts).
    const procContrato = this._procesoContrato();
    const firmado = contratoFirmadoEnPlataforma(procContrato, this.firmaContrato());
    const codigoContrato = procContrato?.contrato?.codigo_contrato ?? null;
    // Solo JEFE-DE-AREA, GERENCIA y ADMIN dan de baja (25-nov). Los demás, en vez de llamar al
    // jefe de área, la PIDEN con el mismo formulario (28-nov): le llega a la campana del jefe de
    // área de su oficina, que la aprueba o la rechaza.
    const directo = puedeDarDeBajaDirecto(rolesDelUsuarioActual());

    const hoy = new Date().toISOString().split('T')[0];
    const { value: formValues } = await Swal.fire({
      title: directo ? 'Dar de baja contrato' : 'Solicitar la baja del contrato',
      width: 520,
      iconHtml: '<span style="font-size:36px;">⚠️</span>',
      html: `
        <style>
          .baja-form { text-align:left; display:flex; flex-direction:column; gap:16px; margin-top:8px; }
          .baja-form .sub { font-size:13px; color:#64748b; margin:-4px 0 8px; text-align:center; }
          .baja-form label { display:block; font-size:13px; font-weight:600; color:#334155; margin-bottom:6px; letter-spacing:.2px; }
          .baja-form .campo input, .baja-form .campo textarea {
            width:100%; box-sizing:border-box; padding:10px 12px; border:1px solid #cbd5e1; border-radius:8px;
            font-size:14px; color:#0f172a; background:#f8fafc; transition:border-color .15s, box-shadow .15s, background .15s;
            font-family: inherit;
          }
          .baja-form .campo input:focus, .baja-form .campo textarea:focus {
            outline:none; border-color:#dc2626; background:#fff; box-shadow:0 0 0 3px rgba(220,38,38,.12);
          }
          .baja-form textarea { resize:vertical; min-height:96px; }
          .baja-form .hint { font-size:11px; color:#94a3b8; margin-top:4px; }
          ${ESTILOS_AVISO_BAJA_FIRMADO}
        </style>
        <div class="baja-form">
          ${directo
            ? '<div class="sub">Esta acción desactivará el contrato y registrará el motivo del retiro.</div>'
            : AVISO_SOLICITUD_BAJA_HTML}
          ${firmado ? avisoBajaFirmadoHtml({ codigo: codigoContrato, firmadaEn: this.firmaContrato()?.firmada_en }) : ''}
          <div class="campo">
            <label for="swal-fecha-baja">Fecha de retiro</label>
            <input type="date" id="swal-fecha-baja" value="${hoy}" max="${hoy}">
          </div>
          <div class="campo">
            <label for="swal-motivo-baja">Motivo de retiro</label>
            <textarea id="swal-motivo-baja" rows="4" placeholder="Describa brevemente el motivo del retiro"></textarea>
            <div class="hint">${directo ? 'Este texto se guardará como motivo_retiro.' : 'El jefe de área lo lee antes de aprobar; si aprueba, queda como motivo del retiro.'}</div>
          </div>
        </div>
      `,
      focusConfirm: false,
      showCancelButton: true,
      confirmButtonText: directo ? 'Confirmar baja' : 'Enviar solicitud',
      confirmButtonColor: directo ? '#dc2626' : '#1d4ed8',
      cancelButtonText: 'Cancelar',
      cancelButtonColor: '#64748b',
      reverseButtons: true,
      customClass: { popup: 'swal-baja-popup' },
      preConfirm: () => {
        const fecha = (document.getElementById('swal-fecha-baja') as HTMLInputElement).value;
        const motivo = (document.getElementById('swal-motivo-baja') as HTMLTextAreaElement).value.trim();
        if (!fecha) { Swal.showValidationMessage('La fecha es obligatoria'); return false; }
        if (!motivo) { Swal.showValidationMessage('El motivo es obligatorio'); return false; }
        if (firmado) {
          const escrito = (document.getElementById('swal-confirma-baja') as HTMLInputElement | null)?.value;
          if (!confirmaBaja(escrito, codigoContrato)) {
            Swal.showValidationMessage(codigoContrato
              ? 'Escriba el código del contrato para confirmar la baja del contrato firmado'
              : 'Escriba DAR DE BAJA para confirmar la baja del contrato firmado');
            return false;
          }
        }
        return { fecha, motivo };
      }
    });

    if (formValues && !directo) {
      await this.pedirBaja(procContrato, formValues, firmado);
      return;
    }
    if (formValues) {
      Swal.fire({ title: 'Actualizando estado...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
      try {
        const payload: Record<string, any> = {
          numero_documento: cc,
          // Se da de baja EL proceso del contrato, no "el último": si la
          // persona tiene un turno nuevo abierto, por cédula el backend
          // crearía otro proceso y dejaría vivo el contrato real.
          proceso_id: procContrato?.id ?? undefined,
          contrato_detalle: {
            contrato_activo: false,
            fecha_retiro: formValues.fecha,
            motivo_retiro: formValues.motivo
          },
          ...(firmado ? { [CAMPO_CONFIRMACION_BAJA]: true } : {}),
        };
        // false = la persona canceló la confirmación que pidió ms-hr (ver enviarBaja).
        if (!(await this.enviarBaja(payload))) return;

        // Estado local sobre el proceso que TIENE el contrato (no siempre es el
        // de la primera entrevista), con referencias nuevas para que el pill
        // del header se repinte.
        const cand = this.candidatoSeleccionado();
        const objetivo = this._procesoContrato();
        if (cand && objetivo?.contrato) {
          const entrevistas = (cand.entrevistas ?? []).map((e: any) =>
            e?.proceso === objetivo
              ? {
                  ...e,
                  proceso: {
                    ...e.proceso,
                    contrato: {
                      ...e.proceso.contrato,
                      contrato_activo: false,
                      fecha_retiro: formValues.fecha,
                      motivo_retiro: formValues.motivo,
                    },
                  },
                }
              : e,
          );
          this.refrescoSilencioso = true;
          this.candidatoSeleccionado.set({ ...cand, entrevistas });
        }
        Swal.fire('¡Baja exitosa!', `El contrato de ${this.nombreCandidato} ha sido desactivado.`, 'success');
        // La baja abre entrevista + proceso nuevos en ms-hr (contratación desde cero):
        // se relee para que prueba, exámenes, contratación y documentos arranquen en blanco.
        this.recargarCandidato();
      } catch (err) {
        Swal.close();
        console.error(err);
        if (esBajaSinPermiso(err)) {
          // El servidor no le reconoce el rol (cambió después de entrar): se ofrece pedirla.
          const { isConfirmed } = await Swal.fire({
            icon: 'info',
            title: 'No puede dar de baja directamente',
            text: 'Solo Gestión Humana (jefe de área), Gerencia o ADMIN dan de baja contratos. '
              + '¿Enviar la solicitud al jefe de área de su oficina con la fecha y el motivo que escribió?',
            showCancelButton: true,
            confirmButtonText: 'Enviar solicitud',
            cancelButtonText: 'Cancelar',
          });
          if (isConfirmed) await this.pedirBaja(procContrato, formValues, firmado);
        } else if ((err as any)?.status === 409 && CODIGOS_BLOQUEO_SOLICITUD.includes((err as any)?.error?.codigo)) {
          this.solicitudes.avisarCambio();
          Swal.fire('Candidato bloqueado', (err as any)?.error?.detail || 'Hay una solicitud pendiente.', 'info');
        } else {
          Swal.fire('Error', 'No se pudo desactivar el contrato', 'error');
        }
      }
    }
  }

  /**
   * Pide la baja al jefe de área de la oficina (28-nov). Va sobre el proceso que TIENE el
   * contrato. `firmado` = la persona ya escribió el código del contrato firmado en el diálogo:
   * viaja en la solicitud y se aplica al aprobar.
   */
  private async pedirBaja(proc: any, v: { fecha: string; motivo: string }, firmado: boolean): Promise<void> {
    const procesoId = Number(proc?.id);
    if (!(procesoId > 0)) {
      Swal.fire('Error', 'No se encontró el proceso del contrato para pedir la baja.', 'error');
      return;
    }
    Swal.fire({ title: 'Enviando solicitud...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
    try {
      const r = await firstValueFrom(this.solicitudes.pedirBaja({
        proceso_id: procesoId,
        fecha_retiro: v.fecha,
        motivo: v.motivo,
        ...(firmado ? { confirmar_baja_firmado: true } : {}),
      }));
      this.solicitudes.avisarCambio();
      await Swal.fire({ icon: 'success', title: 'Solicitud enviada', text: r?.detail || 'Le llegó al jefe de área de su oficina.' });
    } catch (e: any) {
      const cuerpo = e?.error ?? {};
      if (e?.status === 409) this.solicitudes.avisarCambio();
      await Swal.fire({
        icon: e?.status === 409 ? 'info' : 'error',
        title: 'No se envió la solicitud',
        text: cuerpo.detail || cuerpo.error || 'No se pudo enviar la solicitud. Intente de nuevo.',
      });
    }
  }

  /** Panel de una solicitud que llegó por enlace (`?solicitud=baja-12`); luego se limpia la URL. */
  private async abrirSolicitudDeEnlace(tipo: TipoSolicitud, id: number): Promise<void> {
    void this.router.navigate([], {
      relativeTo: this.route, queryParams: { solicitud: null }, queryParamsHandling: 'merge', replaceUrl: true,
    });
    this.dialog.open<SolicitudAprobacionDialogComponent, SolicitudAprobacionData, SolicitudAprobacionResultado>(
      SolicitudAprobacionDialogComponent, {
        data: { tipo, id }, width: '640px', maxWidth: '96vw', autoFocus: false, panelClass: 'solicitud-aprobacion-panel',
      });
  }

  /**
   * Envía la baja. Si ms-hr responde que el contrato está firmado (409 CONTRATO_FIRMADO: la
   * pantalla no lo sabía, p. ej. una firma presencial, que no sale en `firma/estado`), pide
   * escribir el código del contrato y reintenta con la confirmación. false = la persona canceló.
   * Cualquier otro error sigue hacia arriba.
   */
  private async enviarBaja(payload: Record<string, any>): Promise<boolean> {
    try {
      await firstValueFrom(this.registroProceso.updateProcesoByDocumento(payload as any));
      return true;
    } catch (err: any) {
      if (!esRechazoPorFirmado(err) || payload[CAMPO_CONFIRMACION_BAJA]) throw err;
      const codigo = err?.error?.codigo_contrato ?? null;
      const { isConfirmed } = await Swal.fire({
        title: 'El contrato ya está firmado',
        width: 520,
        icon: 'warning',
        html: `<style>${ESTILOS_AVISO_BAJA_FIRMADO}</style>
          <div class="baja-form" style="text-align:left;display:flex;flex-direction:column;gap:12px;">
            ${avisoBajaFirmadoHtml({ codigo })}
          </div>`,
        focusConfirm: false,
        showCancelButton: true,
        confirmButtonText: 'Dar de baja de todas formas',
        confirmButtonColor: '#dc2626',
        cancelButtonText: 'Cancelar',
        cancelButtonColor: '#64748b',
        reverseButtons: true,
        preConfirm: () => {
          const escrito = (document.getElementById('swal-confirma-baja') as HTMLInputElement | null)?.value;
          if (confirmaBaja(escrito, codigo)) return true;
          Swal.showValidationMessage(codigo
            ? 'Escriba el código del contrato para confirmar'
            : 'Escriba DAR DE BAJA para confirmar');
          return false;
        },
      });
      if (!isConfirmed) return false;
      Swal.fire({ title: 'Actualizando estado...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
      return this.enviarBaja({ ...payload, [CAMPO_CONFIRMACION_BAJA]: true });
    }
  }

  /**
   * Registra el resultado de la prueba técnica desde el pill del header.
   *
   * Es solo un marcador: NO toca `prueba_tecnica` (que se puso en true al remitir y
   * es lo que habilita Contratación), así que registrar "no pasó" no bloquea el
   * pipeline. Mismo payload y misma semántica que el bloque de help-information.
   */
  async registrarResultadoPrueba(): Promise<void> {
    const cc = this.candidatoSeleccionado()?.numero_documento;
    if (!cc || !this.esPruebaTecnica()) return;

    // Mismo diálogo que usa el cumplimiento de la vacante: una sola
    // implementación para que ambos pidan y validen igual.
    const elegido = await pedirResultadoEtapa(this.dialog, 'prueba', {
      resultado: this.resultadoPrueba(),
      motivoNoPaso: this._proceso()?.motivo_no_paso_prueba_tecnica,
      motivoNoSePresento: this._proceso()?.motivo_no_se_presento_prueba_tecnica,
    }, this.nombreCandidato);
    if (!elegido) return;

    const { resultado, motivo } = elegido;

    const payload: any = {
      numero_documento: String(cc),
      // Se guarda sobre el proceso que se está viendo: sin esto el backend
      // resuelve la última entrevista y podría marcar otro proceso.
      proceso_id: this._proceso()?.id ?? undefined,
      ...payloadResultadoEtapa('prueba', resultado, motivo),
    };

    Swal.fire({ title: 'Guardando resultado...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });

    try {
      const resp: any = await firstValueFrom(
        this.registroProceso.updateProcesoByDocumento(payload, 'PATCH')
      );

      // Estado local para que el pill cambie EN EL ACTO, sin re-buscar. El helper
      // crea referencias nuevas en toda la cadena para que los computed del pill
      // recalculen (ver aplicarResultadoPruebaLocal).
      const cand = this.candidatoSeleccionado();
      if (cand?.entrevistas?.[0]?.proceso) {
        this.refrescoSilencioso = true;
        this.candidatoSeleccionado.set(
          aplicarResultadoPruebaLocal(cand, {
            resultado,
            motivo,
            procResp: resp?.proceso,
            ahora: new Date().toISOString(),
          }),
        );
      } else {
        // El PATCH fue al proceso VIGENTE (entrevistas[1] cuando entrevistas[0]
        // es un turno sin proceso), que el update local de arriba no cubre: sin
        // recargar, el pill seguiría en "Enviado a prueba" tras el éxito.
        this.recargarCandidato();
      }

      const titulos: Record<string, string> = {
        paso: 'Registrado: pasó la prueba.',
        no_paso: 'Registrado: no pasó la prueba.',
        no_se_presento: 'Registrado: no se presentó a la prueba.',
      };
      await Swal.fire({
        title: quedoEnEquipo(resp) ? `${titulos[resultado]} Guardado en el equipo, falta subir.` : titulos[resultado],
        icon: 'success',
        toast: true,
        position: 'top-end',
        showConfirmButton: false,
        timer: 2500,
        timerProgressBar: true,
      });
    } catch (err: any) {
      console.error('Error registrando resultado de prueba técnica:', err);
      const detalle = err?.error?.detail || 'No se pudo registrar el resultado.';
      await Swal.fire({ title: 'Error', text: detalle, icon: 'error' });
    }
  }

  /**
   * Registra el resultado del examen médico desde el pill del header.
   *
   * Marcador de outcome: NO toca `examenes_medicos` (que indica que los
   * exámenes se cargaron) ni bloquea el pipeline. Usa el mismo diálogo que el
   * de cumplimiento de vacantes.
   */
  async registrarResultadoExamen(): Promise<void> {
    const cc = this.candidatoSeleccionado()?.numero_documento;
    if (!cc) return;

    const proc = this._proceso();
    const elegido = await pedirResultadoEtapa(this.dialog, 'examen', {
      resultado: this.resultadoExamen(),
      motivoNoPaso: proc?.motivo_no_paso_examen_medico,
      motivoNoSePresento: proc?.motivo_no_se_presento_examen_medico,
    }, this.nombreCandidato);
    if (!elegido) return;

    const payload: any = {
      numero_documento: String(cc),
      proceso_id: this._proceso()?.id ?? undefined,
      ...payloadResultadoEtapa('examen', elegido.resultado, elegido.motivo),
    };

    Swal.fire({ title: 'Guardando resultado...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });

    try {
      const respExamen = await firstValueFrom(this.registroProceso.updateProcesoByDocumento(payload, 'PATCH'));

      // Estado local con referencias nuevas para que el pill cambie en el acto
      // (los computed del header memoizan por referencia).
      const cand = this.candidatoSeleccionado();
      const proceso = cand?.entrevistas?.[0]?.proceso;
      if (proceso) {
        const ahora = new Date().toISOString();
        const noPaso = elegido.resultado === 'no_paso';
        const noShow = elegido.resultado === 'no_se_presento';
        const procActualizado = {
          ...proceso,
          paso_examen_medico: elegido.resultado === 'paso',
          paso_examen_medico_at: elegido.resultado === 'paso' ? ahora : null,
          no_paso_examen_medico: noPaso,
          no_paso_examen_medico_at: noPaso ? ahora : null,
          motivo_no_paso_examen_medico: noPaso ? elegido.motivo : null,
          no_se_presento_examen_medico: noShow,
          no_se_presento_examen_medico_at: noShow ? ahora : null,
          motivo_no_se_presento_examen_medico: noShow ? elegido.motivo : null,
        };
        const entrevistas = [...(cand!.entrevistas ?? [])];
        entrevistas[0] = { ...entrevistas[0], proceso: procActualizado };
        this.refrescoSilencioso = true;
        this.candidatoSeleccionado.set({ ...cand, entrevistas });
      } else {
        // Mismo respaldo que en registrarResultadoPrueba: el guardado fue al
        // proceso vigente y el update local no aplicó — recargar para que el
        // pill del examen refleje el resultado.
        this.recargarCandidato();
      }

      const titulos: Record<string, string> = {
        paso: 'Registrado: pasó el examen médico.',
        no_paso: 'Registrado: no pasó el examen médico.',
        no_se_presento: 'Registrado: no se presentó al examen médico.',
      };
      await Swal.fire({
        title: quedoEnEquipo(respExamen) ? `${titulos[elegido.resultado]} Guardado en el equipo, falta subir.` : titulos[elegido.resultado],
        icon: 'success',
        toast: true,
        position: 'top-end',
        showConfirmButton: false,
        timer: 2500,
        timerProgressBar: true,
      });
    } catch (err: any) {
      console.error('Error registrando resultado del examen médico:', err);
      const detalle = err?.error?.detail || 'No se pudo registrar el resultado.';
      await Swal.fire({ title: 'Error', text: detalle, icon: 'error' });
    }
  }

  // ───────── VALIDACIÓN PARA HABILITAR/DESHABILITAR CONTRATACIÓN ─────────
  // ───────── VALIDACIÓN PARA HABILITAR/DESHABILITAR CONTRATACIÓN ─────────
  private _norm(s: any): string {
    return this.util.normalizeText(s);
  }

  private _firstProceso(cand: any): any | null {
    // El proceso a evaluar es el VIGENTE (primera entrevista CON proceso), no
    // entrevistas[0] a secas: un turno nuevo sin proceso es un estado válido
    // (ver contrato.rules) y con la ruta vieja el toast de "faltan requisitos"
    // se abría para personas que tenían todo en orden en el proceso real.
    return procesoVigente(cand) ?? null;
  }

  private _antecedenteValor(proc: any, nombre: string): string | null {
    const want = this._norm(nombre);
    const lista = proc?.antecedentes ?? [];
    let val: string | null = null;
    for (const it of lista) {
      if (this._norm(it?.nombre) === want) {
        val = it?.observacion ?? null; // si hay duplicados, se queda con el último
      }
    }
    return val;
  }

  private _antecedentesCumplen(proc: any): boolean {
    // Regla estricta: EPS = "CUMPLE", PROCURADURIA = "CUMPLE", POLICIVOS = "CUMPLE"
    const eps = this._norm(this._antecedenteValor(proc, 'EPS'));
    const pro = this._norm(this._antecedenteValor(proc, 'PROCURADURIA'));
    const poli = this._norm(this._antecedenteValor(proc, 'POLICIVOS'));
    return eps === 'CUMPLE' && pro === 'CUMPLE' && poli === 'CUMPLE';
  }

  private _etapasOk(proc: any): boolean {
    const entrevistado = proc?.entrevistado === true;
    const remision = proc?.remision === true; // requerido explícitamente
    const pruebaOAprob = proc?.prueba_tecnica === true || proc?.autorizado === true;
    const examenes = proc?.examenes_medicos === true;
    return entrevistado && remision && pruebaOAprob && examenes;
  }

  /** Devuelve lista de mensajes con lo que falta para habilitar Contratación */
  private _missingForContratacion(): string[] {
    const cand = this.candidatoSeleccionado();
    if (!cand || !Array.isArray(cand.entrevistas) || cand.entrevistas.length === 0) {
      return ['Debe existir al menos una entrevista (entrevistas[0]).'];
    }

    const proc = this._firstProceso(cand);
    if (!proc) return ['La primera entrevista no tiene proceso asociado.'];

    const missing: string[] = [];

    // Antecedentes
    const vEPS = this._antecedenteValor(proc, 'EPS');
    const vPROC = this._antecedenteValor(proc, 'PROCURADURIA');
    const vPOLI = this._antecedenteValor(proc, 'POLICIVOS');

    // ✅ EPS: sólo que NO esté vacío
    if (!vEPS || this._norm(vEPS).length === 0) {
      missing.push(`Antecedente EPS no debe estar vacío (actual: ${vEPS ?? 'sin registro'})`);
    }

    // Se mantienen estos como "CUMPLE"
    if (this._norm(vPROC) !== 'CUMPLE') {
      missing.push(`Antecedente PROCURADURIA debe estar en "CUMPLE" (actual: ${vPROC ?? 'sin registro'})`);
    }
    if (this._norm(vPOLI) !== 'CUMPLE') {
      missing.push(`Antecedente POLICIVOS debe estar en "CUMPLE" (actual: ${vPOLI ?? 'sin registro'})`);
    }

    // Etapas del proceso. `entrevistado` ya no se exige ni se avisa: el autoguardado solo
    // lo marca con la entrevista completa y la mayoría de procesos no lo tienen (oct-2026).

    // ❌ remision ya no es requisito
    // if (proc?.remision !== true) missing.push('Marcar proceso.remision en TRUE.');

    // ✅ Al menos uno: prueba_tecnica o autorizado
    const tienePruebaTecnica = proc?.prueba_tecnica === true;
    const tieneAutorizado = proc?.autorizado === true;
    if (!(tienePruebaTecnica || tieneAutorizado)) {
      missing.push('Debe estar TRUE al menos uno: "prueba_tecnica" o "autorizado".');
    }

    if (proc?.examenes_medicos !== true) {
      missing.push('Marcar proceso.examenes_medicos en TRUE.');
    }

    // Examen médico requerido (pedido #10): el PDF de ESTE proceso y el
    // concepto apto. Solo en procesos creados desde la fecha de corte y sin
    // salto de un ADMIN (ver examen-medico.rules.ts).
    const examen = this.estadoExamen();
    if (examen.aplica && !examen.salto) missing.push(...examen.faltantes);
    // ARL (V74): solo los datos de un certificado cargado (sin él no falta nada desde 2026-11-11).
    const arl = this.estadoArl();
    if (arl.aplica && !arl.salto) missing.push(...arl.faltantes);

    return missing;
  }


  /**
   * Cierra la pestaña Contratación (`[disabled]` del tab y el rail).
   *
   * SOLO por el examen médico. `_missingForContratacion()` lista además
   * antecedentes y etapas, pero ese bloqueo general se quitó a propósito en
   * dic-2025 (commit d531f445) y sigue siendo solo un aviso en el toast.
   */
  deshabilitarContratacion(): boolean {
    return this.estadoExamen().bloquea || this.estadoArl().bloquea;
  }

  // ───────── Salud ocupacional (PDF) ─────────
  // ───────── Salud ocupacional (PDF) ─────────
  private isPdf(file?: File | null): file is File {
    return this.pdfSvc.isPdf(file);
  }

  private normalizarSedeAbbr(raw: string | undefined | null): string {
    const s = (raw || '').toString().trim().toUpperCase();
    return this.abreviaciones[s] || s;
  }

  // ========= Utilidades nombres/fechas =========
  // ========= Utilidades nombres/fechas =========
  private slug(input: string): string {
    return this.util.normalizeText(input)
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  private yyyymmdd(d = new Date()): string {
    const iso = this.util.formatDateForBackend(d);
    return iso ? iso.replace(/-/g, '') : '';
  }

  private buildExamFilename(examName: string, cedula: string): string {
    const base = this.slug(examName || 'EXAMEN');
    return `${base}_${cedula}_${this.yyyymmdd()}.pdf`;
  }

  // ========= Helpers de UI para no congelar =========
  private nextFrame(): Promise<void> {
    return new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  }
  private yieldUI(): Promise<void> {
    return new Promise<void>(resolve => setTimeout(resolve, 0));
  }

  // ========= Unir todos los PDFs de exámenes en uno solo =========
  // ========= Unir todos los PDFs de exámenes en uno solo =========
  private async mergeExamPdfs(
    pairs: { name: string; file: File }[],
    mergedName: string,
    onProgress?: (i: number, total: number) => void
  ): Promise<File> {
    return this.pdfSvc.mergePdfs(pairs.map(p => p.file), mergedName, onProgress);
  }

  // ========= Guardar + Unir + Subir =========
  async imprimirSaludOcupacional(opts: { silencioso?: boolean } = {}): Promise<void> {
    if (opts.silencioso) {
      // Guardado automático: sin cargador ni avisos; si falla, lanza y lo
      // muestra el indicador.
      if (this.bloqueado() || this.examenesCerrados()) return;
      if (!this.candidatoSeleccionado()?.numero_documento) return;
      this.isSavingMedical.set(true);
      try {
        await this._imprimirSaludOcupacionalCore(true);
      } finally {
        this.isSavingMedical.set(false);
      }
      return;
    }
    if (this.isSavingMedical()) return;

    // Bloqueo: candidato EN ESPERA de vacante o NO APLICA → no se cargan exámenes.
    if (this.bloqueado()) {
      await Swal.fire({
        title: `Candidato ${this.motivoBloqueo()}`,
        text: 'No se pueden registrar exámenes de ingreso con la observación actual del evaluador.',
        icon: 'info',
        toast: true,
        position: 'top-end',
        showConfirmButton: false,
        timer: 3500,
        timerProgressBar: true,
      });
      return;
    }

    const f = this.formGroup3.value;
    const numeroDocumento = this.candidatoSeleccionado()?.numero_documento;
    if (!numeroDocumento) {
      await Swal.fire({ title: 'Falta el número de documento del candidato', icon: 'info', toast: true, position: 'top-end', showConfirmButton: false, timer: 3000, timerProgressBar: true });
      return;
    }

    this.isSavingMedical.set(true);
    try {
      await this._imprimirSaludOcupacionalCore();
    } finally {
      this.isSavingMedical.set(false);
    }
  }

  private async _imprimirSaludOcupacionalCore(silencioso = false): Promise<void> {
    const f = this.formGroup3.value;
    const numeroDocumento = this.candidatoSeleccionado()?.numero_documento;

    // Helpers del loader
    const renderProgress = (pct: number, fase: string, sub: string = '') => `
      <div style="width:100%;margin-top:6px">
        <div style="height:10px;background:#eee;border-radius:6px;overflow:hidden">
          <div style="height:100%;width:${pct}%;transition:width .2s ease;background:#1976d2"></div>
        </div>
        <div style="margin-top:8px;font-size:12px;color:#555">${fase}${sub ? `<br><span style="font-size:11px;color:#777">${sub}</span>` : ''}</div>
      </div>
    `;
    const updateLoader = (pct: number, title: string, sub = '') =>
      Swal.update({ title, html: renderProgress(pct, title, sub) });

    // --- Datos para payload y NO APTO ---
    const cand = this.candidatoSeleccionado();
    const ent0 = cand?.entrevistas?.[0];
    const formContrato: FormGroup | undefined = (this as any).formContrato;
    const llenoUI = formContrato?.valid === true;

    const sedeAbbr = this.normalizarSedeAbbr?.(ent0?.oficina) ?? ent0?.oficina ?? '';

    type ExamenResultado = { aptoStatus?: string | boolean | null;[k: string]: any };
    const resultadosArr: ExamenResultado[] = Array.isArray(this.selectedExamsArray?.value) ? this.selectedExamsArray.value : (f?.selectedExamsArray || []);

    // El concepto del PROCESO (V63) es lo que decide, y sus efectos los aplica
    // el backend: NO_APTO rechaza con '901 examen' y salir de NO_APTO reabre el
    // proceso solo si el rechazo era del examen. Por eso ya no se manda
    // rechazado/detalle desde aquí (antes lo hacía un NO APTO por examen).
    const concepto = normalizarConcepto(f?.concepto);
    const restricciones = String(f?.restricciones ?? '').trim();
    const hayNoApto = concepto === 'NO_APTO';

    const examenMedico: any = {
      ips: f?.ips ?? null,
      ips_lab: f?.ipsLab ?? null,
      examenes: JSON.stringify(f?.selectedExams ?? []),
      resultados: JSON.stringify(resultadosArr ?? []),
    };
    // Concepto, restricciones y fecha viajan solo si los tocó alguien: el
    // guardado manda el formulario entero y, si no, un concepto puesto por la
    // carga masiva mientras esta pantalla estaba abierta se borraría con el
    // siguiente cambio de IPS. Con restricciones hace falta el texto: mientras
    // no esté, el concepto espera (el backend respondería 400).
    const cConcepto = this.formGroup3.get('concepto');
    const cRestr = this.formGroup3.get('restricciones');
    const cFecha = this.formGroup3.get('fechaExamen');
    // Y solo con el PDF del examen cargado: el concepto no se decide antes
    // (orden estricto; la pantalla además deja el selector cerrado).
    if ((cConcepto?.dirty || cRestr?.dirty) && this.conceptoHabilitado()
        && (concepto !== 'APTO_CON_RESTRICCIONES' || restricciones)) {
      examenMedico.concepto = concepto;
      examenMedico.restricciones = concepto === 'APTO_CON_RESTRICCIONES' ? restricciones : null;
    }
    if (cFecha?.dirty) {
      examenMedico.fecha_examen = f?.fechaExamen ? String(f.fechaExamen).slice(0, 10) : null;
    }

    const payload: any = {
      numero_documento: String(numeroDocumento),
      examen_medico: examenMedico,
    };

    if (hayNoApto) {
      // NO APTO: el backend rechaza el proceso y no se pide código de contrato.
    } else if (silencioso) {
      // El código de contrato se pide cuando Salud Ocupacional está completo
      // (IPS y exámenes), no con la primera casilla.
      if (this.formGroup3.valid) {
        payload.contrato = { sede_abbr: sedeAbbr || undefined, generar_codigo: true };
      }
    } else {
      // Guardar exámenes médicos SIEMPRE pide código: el backend es idempotente
      // (si el contrato ya tiene código lo devuelve tal cual, no renumera) y
      // resuelve la oficina solo si `sede_abbr` no llega. Antes se pedía solo
      // cuando el contrato estaba vacío, así que un candidato con "Pago y
      // Transporte" ya diligenciado se quedaba sin código.
      payload.contrato = { sede_abbr: sedeAbbr || undefined, generar_codigo: true };
      if (llenoUI && formContrato) {
        const det = { ...(formContrato.value || {}) };
        Object.keys(det).forEach(k => { const v = det[k]; if (v === '' || v === undefined) delete det[k]; });
        if (Object.keys(det).length > 0) payload.contrato_detalle = det;
      }
    }

    // Override "Modificar de todas formas": edición pura sobre persona con contrato
    // activo. El backend NO reinicia banderas ni abre proceso nuevo, y sella la
    // auditoría (nombre del usuario + fecha/hora del servidor).
    if (this.modificacionForzada()) {
      payload.modificacion_forzada = true;
      payload.modificado_por = this.usuarioActual();
    }

    // El PDF del examen ya NO viaja con este guardado: se sube aparte con
    // «Cargar examen» (`cargarExamen`). Guardar IPS, exámenes o el concepto
    // nunca sube un documento.
    if (silencioso) {
      const resp = await firstValueFrom(this.registroProceso.updateProcesoByDocumento(payload, 'PATCH'));
      this.formGroup3.markAsPristine();
      const procResp: any = (resp as any)?.proceso;
      if (this.modificacionForzada() && procResp) {
        this.overrideAuditNombre.set(procResp.modificado_por || this.usuarioActual());
        this.overrideAuditFecha.set(procResp.modificado_en || new Date().toISOString());
      }
      return;
    }

    try {
      Swal.fire({
        title: 'Guardando salud ocupacional…',
        html: renderProgress(10, 'Guardando salud ocupacional…'),
        allowOutsideClick: false,
        allowEscapeKey: false,
        didOpen: () => Swal.showLoading(),
      });
      await this.nextFrame();
      const resp = await firstValueFrom(this.registroProceso.updateProcesoByDocumento(payload, 'PATCH'));
      this.formGroup3.markAsPristine();

      // Captura el sello de auditoría del override (fecha/hora del servidor).
      const procResp: any = (resp as any)?.proceso;
      if (this.modificacionForzada() && procResp) {
        this.overrideAuditNombre.set(procResp.modificado_por || this.usuarioActual());
        this.overrideAuditFecha.set(procResp.modificado_en || new Date().toISOString());
      }
      updateLoader(100, 'Finalizando…');

      const codigo = (resp as any)?.proceso?.contrato_codigo as string | undefined;
      const okMsg = hayNoApto
        ? 'Examen médico guardado · Proceso RECHAZADO por NO APTO'
        : (codigo ? `Examen médico guardado · Contrato: ${codigo}` : 'Examen médico guardado');
      Swal.close();
      await Swal.fire({
        icon: quedoEnEquipo(resp) ? 'info' : 'success',
        title: quedoEnEquipo(resp) ? 'Guardado en el equipo, falta subir' : okMsg,
        confirmButtonText: 'Ok',
      });
    } catch (err: unknown) {
      Swal.close();
      const http = err as any;
      const msg = http?.error?.detail || http?.message || 'No se pudo completar la operación.';
      await Swal.fire({ title: 'Error', text: msg, icon: 'error', confirmButtonText: 'OK' });
      console.error(err);
    }
  }

  /** Clave de la persona en Salud ocupacional (tipo|número). */
  private claveSalud(): string {
    const c = this.candidatoSeleccionado();
    return c?.numero_documento ? `${c.tipo_doc || 'CC'}|${c.numero_documento}` : '';
  }

  /**
   * Un examen marcado NO APTO propone el concepto NO APTO del proceso si aún no
   * hay ninguno. Solo con el PDF ya cargado (orden estricto): el resultado por
   * examen se marca antes de cargar y la propuesta llega al cargarlo.
   * @returns true si propuso el concepto.
   */
  private proponerConceptoNoApto(): boolean {
    const ctrlConcepto = this.formGroup3.get('concepto')!;
    if (ctrlConcepto.value) return false;
    if (!untracked(() => this.conceptoHabilitado())) return false;
    const arr = (this.selectedExamsArray.value ?? []) as ExamenResultadoForm[];
    if (!arr.some((x) => this.isNoApto(x?.aptoStatus))) return false;
    // Sucio ANTES de cambiarlo: así sale el aviso de "queda rechazado" y el
    // guardado automático lo manda.
    ctrlConcepto.markAsDirty();
    ctrlConcepto.setValue('NO_APTO');
    return true;
  }

  /** Exámenes de la lista a los que les falta el APTO / NO APTO (para cargar). */
  examenesSinResultadoMarcado(): string[] {
    return examenesSinResultado(
      (this.formGroup3.get('selectedExams')?.value || []) as string[],
      (this.selectedExamsArray.value ?? []) as ExamenResultadoForm[]);
  }

  /**
   * «Cargar examen»: une los PDF adjuntados y los sube YA como soporte tipo 32
   * del proceso, y lo enlaza al examen (`documento_id`). Exige IPS principal,
   * Lista de exámenes y el APTO / NO APTO de cada examen (se marca ANTES de
   * cargar). No fija el concepto salvo proponer NO APTO si algún examen lo es. Volver a cargar reemplaza el
   * enlace del proceso; el concepto que hubiera se mantiene.
   */
  async cargarExamen(): Promise<void> {
    if (this.subiendoExamen()) return;
    if (this.bloqueado() || this.examenesCerrados()) {
      await Swal.fire({
        icon: 'info', toast: true, position: 'top-end', showConfirmButton: false, timer: 3500,
        title: this.bloqueado()
          ? `Candidato ${this.motivoBloqueo()}`
          : (this.examenesBloqueadosPorPrueba() ? 'Prueba técnica pendiente' : 'Remisión incompleta'),
        text: this.bloqueado()
          ? 'No se pueden cargar exámenes de ingreso en este estado.'
          : (this.motivoExamenesCerrados() ?? ''),
      });
      return;
    }
    const faltan = this.faltantesCargaExamen();
    if (faltan.length) {
      await Swal.fire({ icon: 'info', title: 'Faltan campos obligatorios', text: textoFaltantesCarga(faltan) });
      return;
    }
    const sinResultado = this.examenesSinResultadoMarcado();
    if (sinResultado.length) {
      await Swal.fire({ icon: 'info', title: 'Marca el resultado de cada examen',
        text: `Antes de cargar, marca APTO o NO APTO en: ${sinResultado.join(', ')}.` });
      return;
    }
    const cand = this.candidatoSeleccionado();
    const numeroDocumento = cand?.numero_documento;
    if (!numeroDocumento) return;

    const selectedExams: string[] = (this.formGroup3.get('selectedExams')?.value || []) as string[];
    const files: File[] = this.examFiles() || [];
    const pairs = selectedExams
      .map((name, i) => ({ name: name ?? `EXAMEN_${i + 1}`, file: files[i], i }))
      .filter((p) => !!p.file && this.isPdf(p.file));
    if (!pairs.length) {
      await Swal.fire({ icon: 'info', title: 'Adjunta el PDF del examen',
        text: 'Adjunta al menos un PDF en la tarjeta del examen y vuelve a pulsar «Cargar examen».' });
      return;
    }

    // ¿Es de este candidato? Se mira cada PDF ORIGINAL: el unido lleva una
    // portada nuestra con su cédula y nombre, y "coincidiría" siempre. El
    // diálogo de identidad ES la confirmación de la carga (novedad 2026-11-10:
    // alerta más fuerte): dice en grande de quién debe ser el examen, qué
    // encontró el verificador y, debajo, qué va a pasar al cargar.
    const sinPdf = selectedExams.length - pairs.length;
    const reemplaza = this.pdfExamenDelProceso();
    const detalleCargaHtml =
      (reemplaza ? '<b>Se carga un examen nuevo.</b> ' : '')
      + `Se ${pairs.length > 1 ? `unirán ${pairs.length} PDF en un solo soporte y se subirá` : 'subirá el PDF'}`
      + ' al expediente de este proceso.'
      + (sinPdf > 0 ? `<br><b>${sinPdf}</b> examen(es) de la lista quedan sin PDF.` : '')
      + (reemplaza ? '<br>Reemplaza al examen enlazado al proceso; el anterior sigue en el expediente.' : '')
      + ((this.selectedExamsArray.value ?? []).some((x: ExamenResultadoForm) => this.isNoApto(x?.aptoStatus))
        ? '<br>Hay exámenes <b>NO APTO</b>: al cargar se propondrá el concepto <b>NO APTO</b> (rechaza el proceso, 901).'
        : '<br>El concepto médico se registra aparte, con el examen ya cargado.');
    // Novedad 2026-11-11: además de la cédula y el nombre (que, si no son de la persona,
    // impiden la carga), el diálogo valida la temporal, la fecha y la vigencia del examen.
    const contexto = await this.contextoValidacionExamen();
    const identidad = await chequearIdentidadExamenes(
      this.identidadExamenApi,
      pairs.map((p) => ({ nombre: p.name, file: p.file })),
      String(numeroDocumento),
      [cand?.primer_nombre, cand?.segundo_nombre, cand?.primer_apellido, cand?.segundo_apellido].filter(Boolean).join(' '),
      { detalleCargaHtml, contexto });
    if (!identidad.continuar) return;

    const cedula = String(numeroDocumento);
    const llave = this.claveSalud();
    const procesoId = this.procesoIdExamen();
    const tipoDoc = (cand?.tipo_doc ?? undefined) as string | undefined;
    const contrato = cand?.codigo_contrato || undefined;
    const mergedName = `EXAMENES_MEDICOS_${cedula}_${this.yyyymmdd()}.pdf`;

    this.subiendoExamen.set(true);
    try {
      // Lo pendiente de IPS/exámenes sale antes, para que el examen del proceso
      // exista con sus datos cuando se le enlace el PDF.
      await this.autoSalud.esperar();
      if (this.formGroup3.dirty) await this.autoSalud.ahora();

      Swal.fire({
        title: 'Cargando examen…',
        html: 'Uniendo PDF…',
        allowOutsideClick: false,
        allowEscapeKey: false,
        didOpen: () => Swal.showLoading(),
      });
      await this.nextFrame();
      // Los PDF se suben tal cual (sin portada ni rótulos generados); el
      // resultado de cada examen solo va en el título (lo leen las tarjetas).
      const resultados = (this.selectedExamsArray.value ?? []) as ExamenResultadoForm[];
      const mergedFile = await this.pdfSvc.mergePdfs(
        pairs.map((p) => p.file),
        mergedName,
        (i, total) => Swal.update({ html: `Uniendo PDF… (${i}/${total})` }));
      const titulo = tituloConResultados(mergedName, resultadosMarcados(selectedExams, resultados));
      Swal.update({ html: `Subiendo <b>${mergedName}</b>…` });
      const subido: any = await firstValueFrom(
        this.docSvc.guardarDocumento(titulo, cedula, 32, mergedFile, contrato, tipoDoc, procesoId));
      this.docSvc.invalidarDocumentos(cedula);
      // Primero el resultado del documento (y el motivo, si se cargó pese a la alerta): si
      // ms-documents dice que no es de la persona lo da de baja y NO se enlaza al proceso.
      if (Number(subido?.id) > 0) {
        const rechazo = await this.registrarIdentidadExamen(Number(subido.id), identidad.justificacion);
        if (rechazo) {
          if (llave === this.claveSalud()) await this.refreshDocsDelCandidato(cedula, true);
          Swal.close();
          await Swal.fire({ icon: 'error', title: 'Este examen NO se puede cargar', text: rechazo,
            confirmButtonText: 'Cambiar archivo' });
          return;
        }
      }
      await this.enlazarPdfExamen(cedula, subido?.id, procesoId);

      // Subido para ESA persona y ESE proceso aunque ya se haya abierto otra.
      this.examenSubidoEnProceso.set(procesoId);
      this.ultimoExamenCargado.set({ nombre: mergedName, procesoId });
      if (llave === this.claveSalud()) {
        // Ya está en el expediente: los adjuntos locales se sueltan (no se
        // vuelven a subir) y la lista de soportes se relee.
        this.examFiles.set(new Array<File>(selectedExams.length));
        await this.refreshDocsDelCandidato(cedula, true);
      }
      // La fecha leída del certificado llena «Fecha realización» si está vacía (dirty
      // primero: el guardado automático solo manda la fecha si alguien la tocó).
      let fechaPuesta = '';
      const leida = identidad.fechaLeida ?? null;
      if (leida && llave === this.claveSalud()) {
        this.lecturaExamen.set({ procesoId, fecha: leida });
        const cFecha = this.formGroup3.get('fechaExamen');
        if (leida.origen === 'EXAMEN' && cFecha && !cFecha.disabled && !String(cFecha.value ?? '').trim()) {
          cFecha.markAsDirty();
          cFecha.setValue(leida.fecha);
          fechaPuesta = `<br>Fecha del examen leída del certificado: <b>${fechaCorta(leida.fecha)}</b> `
            + '(quedó en «Fecha realización del examen»; revísala).';
        }
      }
      Swal.close();
      await Swal.fire({
        icon: quedoEnEquipo(subido) ? 'info' : 'success',
        title: quedoEnEquipo(subido) ? 'Examen guardado en el equipo, falta subir' : 'Examen cargado',
        html: `<b>${mergedName}</b><br>Ahora puedes registrar el concepto médico.${fechaPuesta}`,
        confirmButtonText: 'Ok',
      });
      if (llave === this.claveSalud()) this.proponerConceptoNoApto();
    } catch (err: unknown) {
      Swal.close();
      await Swal.fire({ icon: 'error', title: 'No se pudo cargar el examen',
        text: mensajeDeErrorLog('examen', err, 'Revisa la conexión e inténtalo de nuevo. El concepto no se tocó.') });
    } finally {
      this.subiendoExamen.set(false);
    }
  }

  /**
   * Proceso al que pertenece el PDF del examen (`proceso_id` en gestión
   * documental, pedido #14). Es el que edita Salud ocupacional: el último de la
   * persona (el guardado va sin `proceso_id` y ms-hr lo resuelve igual). Si no
   * lo hay, el de la contratación en curso.
   */
  private procesoIdExamen(): number | null {
    return this.candidatoSeleccionado()?.entrevistas?.[0]?.proceso?.id
      ?? this.procesoContratacion()?.id
      ?? null;
  }

  /**
   * Enlaza el PDF recién subido al examen del proceso (`documento_id`, V63):
   * es la prueba de que el examen de ESTA contratación está cargado. Si falla
   * no pasa nada grave: el bloqueo también acepta un PDF tipo 32 subido desde
   * que se abrió el proceso.
   */
  private async enlazarPdfExamen(cedula: string, documentoId: unknown, procesoId?: number | null): Promise<void> {
    const id = Number(documentoId);
    if (!Number.isFinite(id) || id <= 0) return;
    // Solo `documento_id`: enlazar el PDF no manda concepto, restricciones ni
    // fecha (el backend solo toca lo que viene). `proceso_id` lo ata al proceso
    // EXACTO aunque la persona tenga otro más reciente.
    const body: any = { numero_documento: cedula, examen_medico: { documento_id: id } };
    if (procesoId != null) body.proceso_id = procesoId;
    if (this.modificacionForzada()) {
      body.modificacion_forzada = true;
      body.modificado_por = this.usuarioActual();
    }
    try {
      await firstValueFrom(this.registroProceso.updateProcesoByDocumento(body, 'PATCH'));
    } catch (e) {
      console.warn('[examen] no se pudo enlazar el PDF al proceso:', e);
    }
  }

  // ========= Otros helpers/subidas =========
  subirArchivo(event: any | Blob, campo: string, fileName?: string): Promise<void> {
    return new Promise((resolve, reject) => {
      let file: File | undefined;
      if (event instanceof Blob) file = new File([event], fileName || 'archivo.pdf', { type: 'application/pdf' });
      else file = event?.target?.files?.[0];

      if (!file) return reject('No se recibió archivo');
      if (file.name.length > 100) {
        Swal.fire('Error', 'El nombre del archivo no debe exceder 100 caracteres', 'error');
        return reject('Nombre demasiado largo');
      }

      // uploadedFiles queda para otros documentos (no exámenes)
      this.uploadedFiles[campo] = { file, fileName: file.name };
      resolve();
    });
  }

  imprimirDocumentos(): void {
    Swal.fire({ title: 'Subiendo archivos...', icon: 'info', html: 'Por favor, espere…', allowOutsideClick: false, allowEscapeKey: false, didOpen: () => Swal.showLoading() });
  }

  onFileSelected(evt: any, index: number): void {
    const f: File | undefined = evt?.target?.files?.[0];
    const files = [...(this.examFiles() ?? [])];
    // Mismo input para volver a elegir el mismo archivo tras quitarlo.
    if (evt?.target) evt.target.value = '';
    if (!this.puedeAdjuntarExamen()) {
      Swal.fire('Faltan campos obligatorios', this.textoFaltantesCargaExamen(), 'info');
      return;
    }
    if (f && this.isPdf(f)) {
      // Solo se adjunta en pantalla: se sube con «Cargar examen», aparte del
      // concepto.
      files[index] = f;
      this.examFiles.set(files);
    } else if (f) {
      Swal.fire('Archivo inválido', 'Seleccione un PDF válido.', 'warning');
    }
  }

  /** Loading state del botón Guardar Salud Ocupacional. */
  isSavingMedical = signal(false);

  /** Devuelve el estado visual del examen i: 'apto' | 'no-apto' | 'pending'. */
  getExamStatus(i: number): 'apto' | 'no-apto' | 'pending' {
    const v = this.selectedExamsArray.at(i)?.get('aptoStatus')?.value;
    if (v === 'APTO') return 'apto';
    if (v === 'NO APTO') return 'no-apto';
    return 'pending';
  }

  /** Abre el PDF del examen i en una pestaña nueva (preview local). */
  viewExamPdf(i: number): void {
    const file = this.examFiles()?.[i];
    if (!file) return;
    const url = URL.createObjectURL(file);
    window.open(url, '_blank');
    // No revocamos inmediatamente para que el visor lo cargue
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  /** Quita el archivo del examen i (no afecta el control de aptoStatus). */
  removeExamFile(i: number): void {
    const files = [...(this.examFiles() ?? [])];
    files[i] = undefined as unknown as File;
    this.examFiles.set(files);
  }

  /** Formatea bytes a KB/MB legibles. */
  formatBytes(bytes?: number): string {
    if (!bytes && bytes !== 0) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  // ───────── Tabla ─────────
  /**
   * Cerrar contratación del día: el cierre cubre a TODAS las personas
   * contratadas HOY. Desde el 24-nov-2026 abre la pantalla propia del cierre
   * (`/dashboard/hiring/cierre-contratacion`: quién está completo, qué le falta,
   * cerrar y descargar el paquete) en vez del Reporte de Contratación, que quedó
   * solo para enviar el reporte del Excel. No depende del candidato seleccionado.
   */
  irACerrarContratacion(): void {
    this.router.navigate(['/dashboard/hiring/cierre-contratacion']);
  }

  /**
   * Línea de tiempo de la persona (pedido #13): todo lo que ha pasado con ella,
   * en orden. Es la misma que abre la ficha del candidato.
   */
  abrirLineaTiempo(): void {
    const ced = this.candidatoSeleccionado()?.numero_documento || this.numeroDocumento;
    if (!ced) return;
    abrirLineaTiempoPersona(this.dialog, { documento: String(ced), nombre: this.nombreCandidato || null });
  }

  /**
   * Historial laboral (28-nov-2026): bloqueos (NO APLICA y Reporte 901) arriba y dos vistas, Vacantes y
   * Contratos. El diálogo carga todo; aquí solo se abre con la persona y el borrado de procesos.
   */
  mostrarTabla(): void {
    const ced = this.candidatoSeleccionado()?.numero_documento || this.numeroDocumento;
    if (!ced) return;

    const ref = abrirHistorialLaboral(this.dialog, {
      documento: String(ced),
      nombre: this.nombreCandidato || null,
      onEliminar: (row: any) => this.eliminarProcesoDelHistorial(row),
    });

    // Si se borró algún proceso, el candidato abierto pudo quedarse sin
    // entrevista o con otra distinta: se recarga para no mostrar datos
    // de algo que ya no existe.
    ref.afterClosed().subscribe(huboBorrados => {
      if (huboBorrados && this.candidatoSeleccionado()?.numero_documento) {
        this.recargarCandidato();
      }
    });
  }

  // ───────── Cámara ─────────
  async openCamera(): Promise<void> {

    const ref = this.dialog.open<
      CameraDialogComponent,
      CameraDialogData,
      { file: File; previewUrl: string } | undefined
    >(CameraDialogComponent, {
      width: '720px',
      maxWidth: '95vw',
      disableClose: true,
      data: {
        // Sin foto inicial: "Tomar foto" / "Volver a tomar" abren DIRECTO la cámara.
        // Antes el diálogo abría mostrando la foto guardada —que ahí no carga
        // (necesita la sesión) y salía en negro— y había que pulsar Repetir.
        // Para ver la foto actual está "Ver".
        initialPreviewUrl: null,
        // Solo para el registro de la verificación por IA de la foto.
        numeroDocumento: String(this.candidatoSeleccionado()?.numero_documento ?? this.numeroDocumento ?? ''),
      },
    });

    const result = await firstValueFrom(ref.afterClosed());
    if (!result) return;

    const numero = this.candidatoSeleccionado()?.numero_documento || this.numeroDocumento;
    if (!numero) {
      await Swal.fire('Información', 'Selecciona un candidato antes de tomar la foto.', 'info');
      return;
    }

    // Se crea una URL PROPIA a partir del archivo. La `result.previewUrl` que
    // devuelve el diálogo ya no sirve: el diálogo la revoca al cerrarse.
    this.mostrarPreviewFoto(result.file);

    try {
      Swal.fire({ title: 'Subiendo foto...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
      const fotoSubida = await this.uploadFotoWithRetry(String(numero), result.file);
      Swal.close();
      if (quedoEnEquipo(fotoSubida)) await Swal.fire('Guardada en el equipo', 'La foto falta subirla: se enviará cuando vuelva la red.', 'info');
      else await Swal.fire('Éxito', 'Foto subida correctamente', 'success');
      await this.refreshBiometriaForCandidate(String(numero));
      // La foto entró por otro servicio: invalidar el expediente cacheado y
      // releer con force para que el doc 89 traiga la versión recién subida.
      this.docSvc.invalidarDocumentos(String(numero));
      this.fotoUrlFallida.set(null); // la URL nueva merece su propio intento
      await this.refreshDocsDelCandidato(String(numero), true);
    } catch (err: any) {
      Swal.close();
      // 422 FOTO_NO_VALIDA: ms-hr la descartó (no es foto de carné). No queda
      // guardada, así que tampoco se deja en pantalla como si lo estuviera.
      if (err?.status === 422 && err?.error?.codigo === 'FOTO_NO_VALIDA') {
        this.liberarPreviewFoto();
        this.fotoDataUrl.set(null);
        await Swal.fire('Foto descartada', String(err.error.detail || 'La foto no cumple las condiciones de una foto de carné.'), 'warning');
        return;
      }
      // Se muestra en lenguaje natural; el detalle técnico va a la consola.
      await Swal.fire('No se pudo subir la foto', mensajeDeErrorLog('pipeline/foto', err,
        'No se pudo subir la foto. Intenta de nuevo.'), 'error');
    }
  }

  // ── Robustez: retry con backoff para uploads de biometría ──
  private readonly UPLOAD_RETRY_STATUS = new Set<number>([0, 408, 425, 429, 500, 502, 503, 504]);

  private uploadFotoWithRetry(numero: string, file: File, attempts = 3): Promise<any> {
    return new Promise((resolve, reject) => {
      let tryNumber = 0;
      const run = () => {
        tryNumber++;
        this.registroProceso.uploadFoto(numero, file).subscribe({
          next: (res: any) => resolve(res),
          error: (err: any) => {
            const code = err?.status ?? 0;
            const retryable = this.UPLOAD_RETRY_STATUS.has(code);
            if (retryable && tryNumber < attempts) {
              const delay = 800 * Math.pow(2, tryNumber - 1);
              setTimeout(run, delay);
            } else {
              reject(err);
            }
          },
        });
      };
      run();
    });
  }

  // ───────── Ver archivos con una sola función ─────────
  ver(kind: BioKind): void {
    const label = kind === 'huella' ? 'Huella' : kind === 'firma' ? 'Firma' : 'Foto';
    const local = this.bioLocal(kind);
    if (local) { this.showBase64(label, local); return; }

    const url = this.getBioUrl(kind);
    if (!url) {
      this.snack.open(`No hay ${label.toLowerCase()} disponible.`, 'OK', { duration: 2500 });
      return;
    }
    this.openInNewTab(url);
  }

  verHuella(): void { this.ver('huella'); }
  verFirma(): void { this.ver('firma'); }
  verFoto(): void {
    if (this.fotoDoc()) {
      this.openInNewTab(this.fotoDoc()!.file_url);
      return;
    }
    this.ver('foto');
  }

  /** Nombre legible de un soporte. El expediente lo manda en `title`. */
  nombreDoc(d: ServerDocInfo | null | undefined): string {
    return (tituloSinResultados(d?.title) || d?.fileName || 'Soporte sin nombre').toString();
  }

  /**
   * Qué examen del soporte fue APTO y cuál NO APTO. Lo dice el título (cargas
   * desde el 15-oct); para uno anterior enlazado al proceso, lo guardado en él.
   */
  resultadosDoc(d: ServerDocInfo | null | undefined): ResultadoDeExamen[] {
    const delTitulo = resultadosDesdeTitulo(d?.title);
    if (delTitulo.length) return delTitulo;
    const em: any = this.candidatoSeleccionado()?.entrevistas?.[0]?.proceso?.examen_medico;
    if (d?.id == null || em?.documento_id == null || Number(em.documento_id) !== Number(d.id)) return [];
    const parse = (v: unknown) => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return null; } };
    const exams = parse(em.examenes);
    const res = parse(em.resultados);
    return resultadosMarcados(Array.isArray(exams) ? exams : [], Array.isArray(res) ? res : []);
  }

  /** Extensión en mayúsculas, para el distintivo de la tarjeta. */
  extensionDoc(d: ServerDocInfo | null | undefined): string {
    const m = /\.([a-z0-9]{2,5})(?:\?|$)/i.exec(this.nombreDoc(d));
    return m ? m[1].toUpperCase() : 'DOC';
  }

  esImagenDoc(d: ServerDocInfo | null | undefined): boolean {
    return /^(JPG|JPEG|PNG|WEBP|GIF|BMP)$/.test(this.extensionDoc(d));
  }

  /** Icono por tipo de archivo: un PDF y una foto no se miran igual. */
  iconoDoc(d: ServerDocInfo | null | undefined): string {
    if (this.esImagenDoc(d)) return 'image';
    return this.extensionDoc(d) === 'PDF' ? 'picture_as_pdf' : 'description';
  }

  /**
   * Abre el visor con los soportes cargados, posicionado en el que se pulsó.
   *
   * Los archivos se BAJAN antes de abrir el diálogo. `file_url` es una ruta
   * protegida (`/api/v1/documents/{id}/download`) y el gateway responde 401 a
   * quien no lleve token: un `<iframe>` y una pestaña nueva no mandan cabeceras,
   * así que el visor salía EN BLANCO y la descarga bajaba un HTML. Se resuelven
   * a `blob:` con `ArchivosBackendService`, que sí pasa por el interceptor.
   *
   * Reutiliza `VerPdfsComponent` —el visor de Reportes—: previsualiza el PDF
   * incrustado, pinta las imágenes y trae su propio botón de descarga.
   */
  async previsualizarExamenes(inicial?: ServerDocInfo): Promise<void> {
    const docs = this.examenDocs().filter((d) => !!d.file_url);
    if (!docs.length) {
      this.snack.open('No hay soportes que previsualizar.', 'OK', { duration: 2500 });
      return;
    }
    // El visor arranca en el primero de la lista, así que el pulsado se pone de
    // primero en vez de tocar el componente compartido.
    const orden = inicial ? [inicial, ...docs.filter((d) => d.id !== inicial.id)] : docs;

    Swal.fire({
      title: 'Abriendo soportes…',
      allowOutsideClick: false,
      didOpen: () => Swal.showLoading(),
    });

    const resueltos: { doc: ServerDocInfo; url: string; mime: string }[] = [];
    for (const d of orden) {
      const r = await this.archivos.resolverBlob(d.file_url);
      // El MIME lo dice el servidor en el Content-Type. Se pasa al visor porque
      // un `blob:` no tiene extension y sin el todo caia en "vista previa no
      // disponible"; el nombre del documento queda de respaldo.
      if (r) resueltos.push({ doc: d, url: r.url, mime: r.blob.type || '' });
    }
    Swal.close();

    if (!resueltos.length) {
      this.snack.open('No se pudo abrir ningún soporte.', 'OK', { duration: 3000 });
      return;
    }

    this.dialog
      .open(VerPdfsComponent, {
        // Casi a pantalla completa: un resultado de laboratorio escaneado es
        // una hoja carta entera y con el 90vw/80vh de antes había que hacer
        // zoom para leer los valores. `maxWidth` explícito porque el de
        // MatDialog es 80vw y se comía el ancho pedido; `docs-viewer-dialog-xl`
        // suelta el `max-height: 80vh` del visor (styles.css).
        width: '96vw',
        maxWidth: '96vw',
        height: '94vh',
        maxHeight: '94vh',
        panelClass: ['docs-viewer-dialog', 'docs-viewer-dialog-xl'],
        data: {
          title: 'Resultados de exámenes médicos',
          documents: resueltos.map(({ doc, url, mime }) => ({
            id: doc.id,
            title: this.nombreDoc(doc),
            type_name: doc.type_name,
            file_url: url,
            mime,
          })),
        },
      })
      .afterClosed()
      .subscribe(() => {
        // Los `blob:` los creamos nosotros; si no se sueltan, cada apertura deja
        // el archivo entero en memoria hasta recargar la página.
        for (const { url } of resueltos) URL.revokeObjectURL(url);
      });
  }

  /**
   * Descarga el soporte con su nombre real.
   *
   * `window.open` sobre la ruta protegida bajaba un HTML de 401. Se pide el
   * archivo con token y se fuerza la descarga con un `<a download>`.
   */
  async descargarDocumento(doc: ServerDocInfo | null | undefined): Promise<void> {
    if (!doc?.file_url) {
      this.snack.open('Ese soporte no tiene archivo asociado.', 'OK', { duration: 2500 });
      return;
    }
    const r = await this.archivos.resolverBlob(doc.file_url);
    if (!r) {
      this.snack.open('No se pudo descargar el soporte.', 'OK', { duration: 3000 });
      return;
    }
    const a = document.createElement('a');
    a.href = r.url;
    a.download = this.nombreDoc(doc);
    a.click();
    // Se revoca en el siguiente ciclo: revocar en la misma vuelta cancela la
    // descarga en algunos navegadores.
    setTimeout(() => URL.revokeObjectURL(r.url), 1000);
  }

  /**
   * Retira un soporte del expediente.
   *
   * Es borrado LÓGICO en el servidor (`is_active=false`): el archivo se conserva
   * y deja de listarse. Se pregunta antes porque el soporte es parte de la
   * historia laboral de la persona, no un adjunto cualquiera.
   */
  async eliminarExamenCargado(doc: ServerDocInfo): Promise<void> {
    const cedula = this.candidatoSeleccionado()?.numero_documento || this.numeroDocumento;
    const r = await Swal.fire({
      icon: 'warning',
      title: '¿Quitar este soporte?',
      html: `Se retirará <b>${this.nombreDoc(doc)}</b> del expediente.<br>`
          + 'El archivo se conserva en el servidor, pero deja de aparecer aquí.',
      showCancelButton: true,
      confirmButtonText: 'Sí, quitar',
      confirmButtonColor: '#dc2626',
      cancelButtonText: 'Cancelar',
      reverseButtons: true,
    });
    if (!r.isConfirmed) return;

    try {
      await firstValueFrom(this.docSvc.eliminarDocumento(doc.id, cedula));
      // Se quita ya de la lista: esperar al refresco deja la tarjeta en pantalla
      // y parece que el borrado no hizo nada.
      this.examenDocs.update((docs) => docs.filter((d) => d.id !== doc.id));
      if (this.examenMedicoDoc()?.id === doc.id) this.examenMedicoDoc.set(null);
      if (cedula) await this.refreshDocsDelCandidato(String(cedula), true);
      this.snack.open('Soporte retirado del expediente.', 'OK', { duration: 2500 });
    } catch (e: any) {
      console.error('[examenes] no se pudo eliminar el soporte', e);
      Swal.fire('Error', mensajeDeErrorLog(e, 'No se pudo retirar el soporte.'), 'error');
    }
  }

  /**
   * Abre un soporte en otra pestaña.
   *
   * Igual que la previsualización: se baja primero con token. Abrir `file_url`
   * tal cual llevaba a un 401 y la pestaña salía en blanco.
   */
  async verDocumento(doc: ServerDocInfo | null | undefined): Promise<void> {
    if (!doc?.file_url) {
      this.snack.open('Ese soporte no tiene archivo asociado.', 'OK', { duration: 2500 });
      return;
    }
    const r = await this.archivos.resolverBlob(doc.file_url);
    if (!r) {
      this.snack.open('No se pudo abrir el soporte.', 'OK', { duration: 3000 });
      return;
    }
    this.openInNewTab(r.url);
  }

  verExamenMedico(): void {
    const doc = this.examenMedicoDoc();
    if (!doc || !doc.file_url) {
      this.snack.open('No hay examen médico disponible.', 'OK', { duration: 2500 });
      return;
    }
    this.openInNewTab(doc.file_url);
  }

  verArl(): void {
    const doc = this.arlDocDelProceso();
    if (!doc || !doc.file_url) {
      this.snack.open('No hay ARL disponible.', 'OK', { duration: 2500 });
      return;
    }
    this.openInNewTab(doc.file_url);
  }

  // Helpers
  private bioLocal(kind: BioKind): string | null {
    switch (kind) {
      case 'foto': return this.fotoDataUrl();
      case 'huella': return this.huellaDataUrl();
      case 'firma': return this.firmaDataUrl();
    }
  }

  private pedidoFotoAtendido = 0;
  private pedidoBiometriaAtendido = 0;
  private pedidoCorreoAtendido = 0;
  private pedidoWhatsappAtendido = 0;

  /** Envoltorios públicos: los originales son privados y el effect los usa. */
  private bioLocalPub(kind: BioKind): string | null { return this.bioLocal(kind); }
  private getBioUrlPub(kind: BioKind): string | null { return this.getBioUrl(kind); }

  private openInNewTab(url: string) {
    // URLs http(s) → navegador del SO; data: / blob: → visor seguro.
    if (/^data:application\/pdf/i.test(url)) {
      this.electronWindow.openPdfFromBase64(url);
      return;
    }
    this.electronWindow.openExternal(url);
  }

  private normalizeDataUrl(raw: string | null | undefined, defaultMime = 'image/png'): string | null {
    if (!raw) return null;
    const s = String(raw).trim();
    if (!s) return null;
    if (s.startsWith('data:')) return s;

    if (/^JVBERi0/.test(s)) return `data:application/pdf;base64,${s}`;
    if (/^iVBOR/.test(s)) return `data:image/png;base64,${s}`;
    if (/^\/9j\//.test(s)) return `data:image/jpeg;base64,${s}`;

    return `data:${defaultMime};base64,${s}`;
  }

  private isPdfDataUrl(url: string): boolean {
    return url.startsWith('data:application/pdf');
  }

  private async showBase64(title: string, dataUrl: string, alt = title) {
    if (!dataUrl) {
      this.snack.open(`No hay ${title.toLowerCase()} disponible.`, 'OK', { duration: 2500 });
      return;
    }

    if (this.isPdfDataUrl(dataUrl)) {
      this.electronWindow.openPdfFromBase64(dataUrl, { title });
      return;
    }

    // Imágenes base64: se muestran directamente en el modal (el SwAL ya las
    // renderiza con scaling). El visor PDF-in-window no aplica a imágenes.
    await Swal.fire({
      title,
      html: `<img src="${dataUrl}" alt="${alt}" style="max-width:100%;height:auto;border-radius:8px;" />`,
      width: '48rem',
      heightAuto: false,
      showCloseButton: true,
      showConfirmButton: false,
    });
  }

  private fileToDataURL(file: File): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result));
      fr.onerror = reject;
      fr.readAsDataURL(file);
    });
  }

  private dataUrlToFile(dataUrl: string, filename: string): File {
    const m = /^data:([^;]+);base64,(.*)$/.exec(dataUrl);
    if (!m) throw new Error('DataURL inválido');
    const mime = m[1] || 'application/octet-stream';
    const base64 = m[2];
    const binary = atob(base64);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
    return new File([bytes.buffer], filename, { type: mime });
  }

  private recalcHayNoApto(): void {
    const arr = (this.selectedExamsArray.value ?? []) as ExamenResultadoForm[];
    this.hayNoApto.set(Array.isArray(arr) && arr.some(x => this.isNoApto(x?.aptoStatus)));
  }

  /**
   * Vuelve a leer la biometría de quien está en pantalla, soltando lo ya
   * descargado. Lo usan el guardado de firma/huella y el de la foto.
   */
  private recargarBiometria(): void {
    const ced = this.cedulaAtendida;
    if (!ced) return;
    for (const tipo of ['firma', 'huella', 'foto']) {
      this.archivos.invalidar(`/gestion_contratacion/biometria/file/${ced}/${tipo}`);
    }
    this.refreshBiometriaForCandidate(ced).catch(() => this.biometria.set(null));
  }

  private async refreshBiometriaForCandidate(cedula: string): Promise<void> {
    try {
      const data: any = await firstValueFrom(this.registroProceso.getBiometriaPorCedula(cedula));
      // Igual que en refreshDocsDelCandidato: una respuesta tardía del
      // candidato anterior no debe poner su firma/huella sobre el actual.
      if (cedula !== this.cedulaAtendida) return;
      this.biometria.set({
        firma: Array.isArray(data?.firma) ? data.firma[0] : data?.firma ?? null,
        huella: Array.isArray(data?.huella) ? data.huella[0] : data?.huella ?? null,
        foto: Array.isArray(data?.foto) ? data.foto[0] : data?.foto ?? null,
        created_at: data?.created_at,
        updated_at: data?.updated_at,
      });
    } catch {
      if (cedula !== this.cedulaAtendida) return;
      this.biometria.set(null);
    }
    await this.pintarBiometriaEnEquipo(cedula);
  }

  /** Lo capturado sin red no está en el servidor: sin esto la tarjeta diría «Sin registrar». */
  private async pintarBiometriaEnEquipo(cedula: string): Promise<void> {
    const locales = await this.contratacionOffline.biometriaEnEquipo(cedula);
    if (cedula !== this.cedulaAtendida) return;
    if (locales.huella) this.huellaDataUrl.set(locales.huella);
    if (locales.firma) this.firmaDataUrl.set(locales.firma);
    if (locales.foto) this.fotoDataUrl.set(locales.foto);
  }

  /**
   * Elige el documento QUE ES DEL TITULAR, no el primero de la lista.
   *
   * Identidad = (tipo, número) (ADR-010). Con el tipo, ms-documents ya devuelve solo lo de
   * esa pareja, pero mientras queden datos viejos también trae lo guardado sin tipo (y, si no
   * es CC, lo de `x<número>`). Quedarse con `docs[0]` a ciegas mostraba el examen médico, la
   * ARL o la FOTO de otra persona con el mismo número: manda `esDocDelTitular` (el tipo de la
   * fila; en lo viejo sin tipo, la x de antes).
   *
   * Si ningún documento trae `owner_id` (payload viejo) se conserva el
   * comportamiento anterior: es preferible mostrar algo a romper la pantalla.
   */
  private elegirDocDelTitular(docs: ServerDocInfo[], cedula: string,
    tipoDoc: unknown = this.candidatoSeleccionado()?.tipo_doc): ServerDocInfo | null {
    if (!Array.isArray(docs) || docs.length === 0) return null;

    const conOwner = docs.filter(d => (d as any)?.owner_id != null);
    if (conOwner.length === 0) return docs[0];

    return conOwner.find(d => esDocDelTitular(d, cedula, tipoDoc)) ?? null;
  }

  /**
   * Examen médico (32), ARL (30) y FOTO (89) en UNA petición compartida.
   *
   * Antes eran tres GET al mismo endpoint variando solo `type`; ahora se pide
   * el expediente completo (cacheado por cédula en el servicio, así la lectura
   * de selection-questions comparte la misma respuesta) y se filtra en local.
   * La regla del titular se mantiene por tipo: la FOTO sigue siendo el caso más
   * delicado del trío, mostrar la de otro titular es una confusión de identidad.
   *
   * `force` salta el caché (tras subir una foto nueva, por ejemplo).
   */
  private async refreshDocsDelCandidato(cedula: string, force = false): Promise<void> {
    try {
      const todos: ServerDocInfo[] = await firstValueFrom(
        this.docSvc.getDocumentosDeCandidato(cedula, {
          force,
          // La pareja (tipo, número) de la ficha (ADR-010).
          tipoDoc: this.candidatoSeleccionado()?.['tipo_doc'] as string | undefined,
        })
      );
      // La respuesta pudo demorar y el operador ya cambió de persona: escribir
      // acá pondría el examen, la ARL y la FOTO de otra cédula en pantalla.
      if (cedula !== this.cedulaAtendida) return;
      // El examen y la ARL del contrato anterior no son los del proceso en curso.
      const curso = cursoDeDocumentos(this.candidatoSeleccionado());
      const esDeOtroContrato = filtroOtroContrato(curso, todos);
      const docs = (todos ?? []).filter((d: any) => !esDeOtroContrato(d));
      const delTipo = (t: number) =>
        this.elegirDocDelTitular(docs.filter((d: any) => Number(d?.type) === t), cedula);
      this.examenMedicoDoc.set(delTipo(32));
      // La lista completa, sin el filtro de titular: si un soporte quedó
      // guardado con otra grafía del documento ('CC' vs 'C.C'), esconderlo haría
      // creer que los exámenes no se hicieron. Se muestran todos y quien revisa
      // decide; el nombre y la fecha están a la vista.
      this.examenDocs.set(
        docs.filter((d: any) => Number(d?.type) === 32)
            .sort((x: any, y: any) => String(y?.uploaded_at ?? '').localeCompare(String(x?.uploaded_at ?? ''))),
      );
      this.arlDoc.set(delTipo(30));
      this.arlDocs.set(
        docs.filter((d: any) => Number(d?.type) === 30)
            .sort((x: any, y: any) => String(y?.uploaded_at ?? '').localeCompare(String(x?.uploaded_at ?? ''))),
      );
      this.fotoDoc.set(delTipo(89));
      // Soporte de «Apto con restricciones»: solo los del proceso en curso.
      const tipoSoporte = await this.tipoSoporteRestricciones();
      if (cedula !== this.cedulaAtendida) return;
      const procesoSoporte = this.procesoIdExamen();
      this.soportesRestriccion.set(tipoSoporte == null ? [] : docs
        .filter((d: any) => Number(d?.type) === tipoSoporte
          && (procesoSoporte == null || d?.proceso_id == null || String(d.proceso_id) === String(procesoSoporte)))
        .sort((x: any, y: any) => String(y?.uploaded_at ?? '').localeCompare(String(x?.uploaded_at ?? ''))));
    } catch {
      // El fallo de una consulta vieja tampoco debe borrar lo del candidato actual.
      if (cedula !== this.cedulaAtendida) return;
      this.examenMedicoDoc.set(null);
      this.examenDocs.set([]);
      this.arlDoc.set(null);
      this.arlDocs.set([]);
      this.fotoDoc.set(null);
      this.soportesRestriccion.set([]);
    }
  }

  private setBiometriaFromCandidate(cand: any): void {
    const b = cand?.biometria ?? null;
    if (!b) { this.biometria.set(null); return; }
    this.biometria.set({
      firma: Array.isArray(b.firma) ? b.firma[0] : b.firma ?? null,
      huella: Array.isArray(b.huella) ? b.huella[0] : b.huella ?? null,
      foto: Array.isArray(b.foto) ? b.foto[0] : b.foto ?? null,
      created_at: b.created_at,
      updated_at: b.updated_at,
    });
  }

  private isBioStale(b: any, maxMin = 3): boolean {
    const ts = b?.updated_at || b?.created_at;
    if (!ts) return false;
    const t = Date.parse(String(ts));
    if (Number.isNaN(t)) return false;
    const ageMin = (Date.now() - t) / 60000;
    return ageMin > maxMin;
  }

  private getBioDoc(kind: BioKind): any | null {
    const bio = this.biometria();
    const raw = (bio as any)?.[kind];
    if (!raw) return null;
    return Array.isArray(raw) ? (raw[0] ?? null) : raw;
  }

  /**
   * URL PINTABLE de una pieza de biometría.
   *
   * El backend devuelve una ruta protegida (`/gestion_contratacion/biometria/
   * file/{cedula}/{tipo}`): puesta cruda en un `<img>` el navegador la pide a
   * `tesoro.tuapo.co` —que responde el index.html de la app— y con el dominio
   * de la API delante responde 401, porque un `<img>` no manda el token. Se
   * descarga con `HttpClient` y se sirve como `blob:`.
   */
  private getBioUrl(kind: BioKind): string | null {
    const doc = this.getBioDoc(kind);
    if (!doc) return null;
    return this.archivos.visible(doc.file_url || doc.file || null);
  }

  // =========================================================
  // 🤖 FORZAR ANTECEDENTES (acceso rápido del pipeline)
  // =========================================================

  /** Las 8 fuentes y su reparto bloqueante/opcional: ver antecedentes-forzado.rules.ts. */
  private static readonly FUENTES_ANTECEDENTES = FUENTES_ANTECEDENTES;

  /**
   * Cola de antecedentes vista DESPUÉS de cargar al candidato (forzado y su
   * vigilancia en segundo plano). Va en una señal aparte y no dentro de
   * `candidatoSeleccionado`: re-setear el candidato cada vez que un robot
   * responde dispararía los effects del pipeline mientras el operador trabaja.
   */
  private readonly colaAntecedentesViva = signal<{ doc: string; cola: EstadoColaAntecedentes } | null>(null);
  private vigilanciaColaTimer: ReturnType<typeof setTimeout> | null = null;
  private pipelineDestruido = false;
  private readonly limpiarVigilanciaCola = this.destroyRef.onDestroy(() => {
    this.pipelineDestruido = true;
    if (this.vigilanciaColaTimer) clearTimeout(this.vigilanciaColaTimer);
    this.vigilanciaColaTimer = null;
  });

  /** Punto verde del acceso: las 6 fuentes BLOQUEANTES ya consultadas. */
  readonly antecedentesCompletosUI = computed<boolean>(() => {
    const cand = this.candidatoSeleccionado();
    const doc = String(cand?.['numero_documento'] ?? '').trim();
    const viva = this.colaAntecedentesViva();
    const cola = (viva && viva.doc === doc
      ? viva.cola
      : (cand?.['cola_antecedentes'] ?? cand?.['colaAntecedentes'])) as
      EstadoColaAntecedentes | null | undefined;
    if (!cola) return false;
    return RecruitmentPipelineComponent.FUENTES_ANTECEDENTES
      .filter((f) => f.bloqueante)
      .every((f) => String(cola[f.key] ?? '').toUpperCase() === 'FINALIZADO');
  });

  tooltipForzarAntecedentes(): string {
    if (!this.candidatoSeleccionado()?.['numero_documento']) return 'Selecciona primero un candidato';
    if (this.forzandoAntecedentes()) return 'Consultando…';
    return 'Volver a pedirle a los robots las 8 fuentes de antecedentes';
  }

  /**
   * Re-abre las 8 fuentes y acompaña al operador mientras los robots pasan.
   *
   * `forzar-consulta-antecedentes` deja las 8 en SIN_CONSULTAR y devuelve
   * enseguida: el trabajo lo hace la flota de las VMs, que tarda MINUTOS por
   * fuente, no segundos. El aviso enseña el avance en vivo hasta que las 6
   * obligatorias respondan o pase ESPERA_AVISO_MS; se puede soltar antes con
   * «Seguir trabajando», y lo que falte se dice como «consultando ahora» / «en
   * fila», no como un fallo (antes esperaba 21 s y decía «Ninguna fuente se
   * pudo consultar»: ver antecedentes-forzado.rules.ts). Antecedentes vigila lo
   * forzado y pinta PDF y dato cuando llegan; el punto verde de este acceso lo
   * sigue `vigilarColaEnSegundoPlano`.
   *
   * No se promete resultado: un antecedente que nadie verificó no se pinta
   * como verificado, y lo BLOQUEADO se muestra tal cual.
   */
  async forzarAntecedentesRapido(): Promise<void> {
    const cand = this.candidatoSeleccionado();
    const doc = String(cand?.['numero_documento'] ?? '').trim();
    if (!doc || this.forzandoAntecedentes()) return;

    const { isConfirmed } = await Swal.fire({
      icon: 'question',
      title: 'Forzar antecedentes',
      html: `Se vuelven a pedir las <b>8 fuentes</b> de la cédula <b>${doc}</b>.<br><br>`
        + 'Cuesta una pasada completa de la flota (y CAPTCHAs de pago), así que '
        + 'se usa cuando el dato está viejo o no sirve. Para re-consultar una '
        + 'sola fuente, hazlo desde su tarjeta en <b>Antecedentes</b>.',
      showCancelButton: true,
      confirmButtonText: 'Sí, consultar las 8',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#111827',
    });
    if (!isConfirmed) return;

    this.forzandoAntecedentes.set(true);
    try {
      Swal.fire({
        title: 'Encolando…',
        text: 'Pidiéndole a los robots que vuelvan a consultar.',
        allowOutsideClick: false,
        didOpen: () => Swal.showLoading(),
      });

      await firstValueFrom(this.registroProceso.forzarConsultaAntecedentes({
        numero_documento: doc,
        tipo_doc: (cand?.['tipo_doc'] as string) || null,
      }));
      // Antecedentes vigila estas 8 y, según el robot vaya respondiendo, trae el
      // PDF nuevo y pone el dato de hoy en su tarjeta (aunque ya tuviera uno).
      this.robotsSvc.registrarForzado(doc,
        RecruitmentPipelineComponent.FUENTES_ANTECEDENTES.map((f) => String(f.key).replace(/^estado_/, '')));

      const { cola, soltado } = await this.esperarRobots(doc);

      this.cargarRegimenExcepcion(doc, (cand?.['tipo_doc'] as string) || null, true);
      if (!clasificarCola(cola).obligatoriasCerradas) {
        this.vigilarColaEnSegundoPlano(doc, cola, Date.now());
      }
      // «Seguir trabajando» = el operador ya leyó en qué iba; no se le vuelve a
      // interrumpir con el resumen.
      if (!soltado) await this.resumenAntecedentes(doc, cola);
    } catch (err) {
      Swal.close();
      await Swal.fire('Error', mensajeDeErrorLog(
        'forzarConsultaAntecedentes', err, 'No se pudo pedir la consulta.'), 'error');
    } finally {
      this.forzandoAntecedentes.set(false);
    }
  }

  /**
   * Aviso con el avance en vivo hasta que las 6 obligatorias tengan respuesta,
   * pase ESPERA_AVISO_MS o el operador lo suelte («Seguir trabajando»).
   *
   * No espera a las opcionales (fondo de pensión, medidas correctivas): no
   * frenan el proceso y, si ningún robot las atiende, retendrían al operador
   * el tope entero para nada.
   */
  private async esperarRobots(doc: string): Promise<{ cola: EstadoColaAntecedentes | null; soltado: boolean }> {
    const inicio = Date.now();
    let ultima: EstadoColaAntecedentes | null = null;
    let cerrado = false;
    let soltado = false;

    const modal = Swal.fire({
      title: 'Esperando a los robots…',
      html: progresoForzadoHtml(doc, clasificarCola(null), 0),
      allowOutsideClick: false,
      allowEscapeKey: false,
      confirmButtonText: 'Seguir trabajando',
      confirmButtonColor: '#111827',
    }).then((r) => {
      cerrado = true;
      soltado = r.isConfirmed;
    });

    while (!cerrado && !this.pipelineDestruido && Date.now() - inicio < ESPERA_AVISO_MS) {
      await Promise.race([new Promise((r) => setTimeout(r, SONDEO_AVISO_MS)), modal]);
      if (cerrado || this.pipelineDestruido) break;
      try {
        ultima = await firstValueFrom(this.robotsSvc.getEstadoColaAntecedentes(doc));
      } catch (err) {
        // Un sondeo caído no invalida el encolado: se reintenta y, si nunca
        // responde, el resumen lo dice con lo último que se supo.
        console.warn('[antecedentes] sondeo falló', err);
        continue;
      }
      if (ultima) this.colaAntecedentesViva.set({ doc, cola: ultima });
      const c = clasificarCola(ultima);
      if (c.obligatoriasCerradas) break;
      if (!cerrado) Swal.update({ html: progresoForzadoHtml(doc, c, Date.now() - inicio) });
    }
    if (!cerrado) Swal.close();
    await modal;
    return { cola: ultima, soltado };
  }

  /**
   * Sigue la cola del candidato tras soltar el aviso, solo para el punto verde
   * del acceso (las tarjetas las actualiza Antecedentes por su cuenta). Corta
   * al cerrarse las obligatorias, al cambiar de candidato, al salir del
   * pipeline o a los VIGILANCIA_MS.
   */
  private vigilarColaEnSegundoPlano(doc: string, ultima: EstadoColaAntecedentes | null, inicio: number): void {
    if (this.vigilanciaColaTimer) clearTimeout(this.vigilanciaColaTimer);
    this.vigilanciaColaTimer = setTimeout(async () => {
      this.vigilanciaColaTimer = null;
      const sigueEnPantalla = () => !this.pipelineDestruido
        && String(this.candidatoSeleccionado()?.['numero_documento'] ?? '').trim() === doc;
      if (!sigueEnPantalla()) return;

      let cola: EstadoColaAntecedentes | null = null;
      try {
        cola = await firstValueFrom(this.robotsSvc.getEstadoColaAntecedentes(doc));
      } catch (err) {
        console.warn('[antecedentes] vigilancia de la cola falló', err);
      }
      if (!sigueEnPantalla()) return;

      if (cola && firmaCola(cola) !== firmaCola(ultima)) this.colaAntecedentesViva.set({ doc, cola });
      if (cola && clasificarCola(cola).obligatoriasCerradas) return;
      if (Date.now() - inicio >= VIGILANCIA_MS) return;
      this.vigilarColaEnSegundoPlano(doc, cola ?? ultima, inicio);
    }, SONDEO_VIGILANCIA_MS);
  }

  /** Resumen fuente por fuente de cómo quedó la pasada. */
  private async resumenAntecedentes(doc: string, cola: EstadoColaAntecedentes | null): Promise<void> {
    if (!cola) {
      await Swal.fire({
        icon: 'info',
        title: 'Encolado',
        html: `Las 8 fuentes de <b>${doc}</b> quedaron pedidas, pero no se pudo leer `
          + 'en qué van. Míralo en la pestaña <b>Antecedentes</b>: se actualiza sola.',
        confirmButtonColor: '#111827',
      });
      return;
    }

    const aviso = resumenForzado(clasificarCola(cola));
    await Swal.fire({ ...aviso, confirmButtonColor: '#111827' });
  }

  // =========================================================
  // ✅ GENERAR CARNET INDIVIDUAL (Recruitment Pipeline)
  // =========================================================
  async generarCarnetIndividual(): Promise<void> {
    const cand = this.candidatoSeleccionado();
    if (!cand) {
      await Swal.fire({ icon: 'warning', title: 'Aviso', text: 'No hay candidato seleccionado.' });
      return;
    }

    // El contrato puede vivir en una entrevista ANTERIOR (entrevistas[0] puede
    // ser un turno nuevo sin proceso — caso CC 1097727446, ver contrato.rules).
    // Leer entrevistas[0] a secas decía "sin código de contrato" a personas
    // contratadas y ofrecía re-generar carnets que ya existían.
    // Con un contrato anterior manda el proceso en curso: el carné del contrato anterior
    // no es el de este (se genera de nuevo).
    const curso = contratoEnCurso(cand);
    const proc0 = (curso ? procesoVigente(cand) : null) ?? procesoDelContrato(cand) ?? procesoVigente(cand);
    const contratoBE = proc0?.contrato;

    const carnetGenerado = contratoBE?.carnet_generado === true;

    if (carnetGenerado) {
      const result = await Swal.fire({
        title: 'Carnet ya generado',
        text: 'Este candidato ya tiene un carnet generado previamente. ¿Qué deseas hacer?',
        icon: 'question',
        showCancelButton: true,
        showDenyButton: true,
        confirmButtonText: 'Visualizar',
        denyButtonText: 'Volver a generar',
        cancelButtonText: 'Cancelar'
      });

      if (result.isConfirmed) {
        // VISUALIZAR
        try {
          Swal.fire({ title: 'Buscando carnet...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
          const cedulaQuery = String(cand.numero_documento ?? '').trim();
          const docsResp = await firstValueFrom(
            this.docSvc.getDocuments(cedulaQuery, 102, undefined, undefined, cand?.tipo_doc ?? null));
          const docs = Array.isArray(docsResp) ? docsResp : (docsResp?.results || []);
          // Misma regla del titular que examen/ARL/foto: lo viejo sin tipo puede ser del
          // OTRO titular del mismo número (CC vs CE).
          const carnetDoc = this.elegirDocDelTitular(
            docs.filter((d: any) => Number(d?.type) === 102 && !esDocumentoDeOtroContrato(d, cursoDeDocumentos(cand, proc0?.id))),
            cedulaQuery, cand?.tipo_doc,
          );

          Swal.close();
          if (carnetDoc && carnetDoc.file_url) {
            window.open(carnetDoc.file_url, '_blank');
          } else {
            await Swal.fire({ icon: 'warning', title: 'No encontrado', text: 'No se encontró el archivo del carnet en el servidor.' });
          }
        } catch (e) {
          Swal.close();
          console.error(e);
          await Swal.fire({ icon: 'error', title: 'Error', text: 'Ocurrió un error al buscar el carnet.' });
        }
        return;
      } else if (result.isDenied) {
        // Continua con la generacion
      } else {
        return; // Cancelar
      }
    }

    const cedula = String(cand.numero_documento ?? '').trim();
    // El "Con." del carnet ES el código de contrato, que asigna el backend por
    // rango de oficina. `carnet_codigo` queda como respaldo de los carnets
    // viejos, de cuando ese número se escribía a mano.
    let codigo = String(
      contratoBE?.codigo_contrato || proc0?.contrato_codigo || contratoBE?.carnet_codigo || ''
    ).trim();
    let centroCosto = centroDeCostosImpreso(contratoBE);
    // Solo `fecha_ingreso`: es un DateField, así que llega en ISO y el
    // <input type="date"> de abajo lo precarga bien. `carnet_fecha_ingreso` es
    // texto libre; si venía en DD/MM/YYYY el input salía VACÍO, y encima hacía
    // que el carnet llevara distinta fecha según desde dónde se generara.
    let fechaIng = String(contratoBE?.fecha_ingreso || '').trim();

    // Consultar HomeService para obtener exactamente los mismos campos que la vista de Home
    let cMini: any = {};
    if (cedula) {
      try {
        const resp = await firstValueFrom(this.homeService.getCandidatosMini([cedula]));
        const items = Array.isArray(resp) ? resp : ((resp as any)?.ITEMS ?? (resp as any)?.items ?? []);
        if (items.length > 0) cMini = items[0];
      } catch (e) {
        console.warn('No se pudo obtener el candidato mini para el carnet', e);
      }
    }

    // CARNET_CODIGO solo se usa si el contrato aún no tiene código: el código
    // de contrato manda sobre el valor histórico que traiga Home.
    if (!codigo && cMini?.CARNET_CODIGO) codigo = String(cMini.CARNET_CODIGO).trim();
    // "Centro de costo carnet" del contrato manda: es el campo que se diligencia
    // en Pago y Transporte para este carnet en concreto.
    if (!centroCosto && cMini?.CARNET_CENTRO_COSTO) centroCosto = String(cMini.CARNET_CENTRO_COSTO).trim();
    // Si el contrato no trae fecha, se cae a la de Home, que es ESA MISMA
    // `contrato.fecha_ingreso` pero ya formateada DD/MM/YYYY por el backend; hay
    // que voltearla a ISO porque el <input type="date"> no acepta otra cosa.
    if (!fechaIng) {
      const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(cMini?.FECHA_INGRESO ?? '').trim());
      if (m) fechaIng = `${m[3]}-${m[2]}-${m[1]}`;
    }

    // Replicando la lógica exacta ("pickAny") que usa el Home component
    const pickAny = (obj: any, keys: string[]) => {
      for (const k of keys) {
        const v = obj?.[k];
        if (v !== undefined && v !== null && String(v).trim() !== '') return v;
      }
      return '';
    };

    const searchIn = [cMini, cand]; // Buscar primero en cMini (el de Home), luego en cand (el del Pipeline)

    let familiarNombre = '';
    let familiarTel = '';

    for (const data of searchIn) {
      if (!data) continue;

      if (!familiarNombre) {
        familiarNombre = String(
          pickAny(data?.contacto_emergencia, ['NOMBRES', 'nombres', 'NOMBRE_CONTACTO', 'nombre_contacto', 'NOMBRE', 'nombre']) ||
          pickAny(data?.contacto, ['NOMBRE_CONTACTO', 'nombre_contacto', 'NOMBRES', 'nombres', 'NOMBRE', 'nombre']) ||
          pickAny(data, [
            'FAMILIAR_EMERGENCIA', 'familiar_emergencia',
            'FAMILIAR_EMERGENCIA_NOMBRE', 'familiar_emergencia_nombre',
            'CONTACTO_EMERGENCIA_NOMBRE', 'contacto_emergencia_nombre',
            'NOMBRE_CONTACTO_EMERGENCIA', 'nombre_contacto_emergencia'
          ]) || pickAny(data?.datos_basicos, [
            'FAMILIAR_EMERGENCIA', 'familiar_emergencia',
            'FAMILIAR_EMERGENCIA_NOMBRE', 'familiar_emergencia_nombre',
            'CONTACTO_EMERGENCIA_NOMBRE', 'contacto_emergencia_nombre',
            'NOMBRE_CONTACTO_EMERGENCIA', 'nombre_contacto_emergencia'
          ])
        ).trim();
      }

      if (!familiarTel) {
        familiarTel = String(
          pickAny(data?.contacto_emergencia, ['TELEFONO', 'telefono', 'CELULAR', 'celular', 'CELULAR_CONTACTO', 'celular_contacto']) ||
          pickAny(data?.contacto, ['CELULAR_CONTACTO', 'celular_contacto', 'TELEFONO', 'telefono', 'CELULAR', 'celular']) ||
          pickAny(data, [
            'FAMILIAR_EMERGENCIA_TELEFONO', 'familiar_emergencia_telefono',
            'TELEFONO_FAMILIAR_EMERGENCIA', 'telefono_familiar_emergencia',
            'CONTACTO_EMERGENCIA_TELEFONO', 'contacto_emergencia_telefono',
            'TELEFONO_CONTACTO_EMERGENCIA', 'telefono_contacto_emergencia'
          ]) || pickAny(data?.datos_basicos, [
            'FAMILIAR_EMERGENCIA_TELEFONO', 'familiar_emergencia_telefono',
            'TELEFONO_FAMILIAR_EMERGENCIA', 'telefono_familiar_emergencia',
            'CONTACTO_EMERGENCIA_TELEFONO', 'contacto_emergencia_telefono',
            'TELEFONO_CONTACTO_EMERGENCIA', 'telefono_contacto_emergencia'
          ])
        ).trim();
      }
    }

    console.log('--- ENCONTRADOS PARA CARNET INDIVIDUAL ---');
    console.log('cMini:', cMini);
    console.log('cand:', cand);
    console.log('Familiar Nombre:', familiarNombre);
    console.log('Familiar Tel:', familiarTel);

    // El código ya no se escribe: es el de contrato, asignado por el backend.
    if (!codigo) {
      await Swal.fire({
        icon: 'info',
        title: 'Sin código de contrato',
        text: 'El carnet usa el código de contrato como consecutivo y este candidato todavía no lo tiene. '
          + 'Guarda "Exámenes médicos" o "Pago y Transporte" para generarlo y vuelve a intentar.',
      });
      return;
    }

    const { value: formValues, isConfirmed } = await Swal.fire({
      title: 'Datos del Carnet',
      html: `
        <label style="display:block;text-align:left;font-size:14px;margin-bottom:4px;font-weight:bold;">Fecha de Ingreso</label>
        <input id="swal-fecha" class="swal2-input" style="max-width:90%;margin:0 auto 16px;display:block;" type="date" value="${fechaIng}">

        <label style="display:block;text-align:left;font-size:14px;margin-bottom:4px;font-weight:bold;">Código de Contrato</label>
        <input id="swal-codigo" class="swal2-input" style="max-width:90%;margin:0 auto 4px;display:block;background:#f1f5f9;color:#475569;" type="text" value="${codigo}" readonly>
        <small style="display:block;text-align:left;color:#64748b;margin:0 auto 16px;max-width:90%;">Lo asigna el sistema; no se edita.</small>

        <label style="display:block;text-align:left;font-size:14px;margin-bottom:4px;font-weight:bold;">Centro de Costo</label>
        <input id="swal-ccosto" class="swal2-input" style="max-width:90%;margin:0 auto 16px;display:block;" type="text" value="${centroCosto}">
      `,
      focusConfirm: false,
      showCancelButton: true,
      confirmButtonText: 'Generar',
      cancelButtonText: 'Cancelar',
      preConfirm: () => {
        const f = (document.getElementById('swal-fecha') as HTMLInputElement).value;
        const cc = (document.getElementById('swal-ccosto') as HTMLInputElement).value;
        if (!f || !cc) {
          Swal.showValidationMessage('La fecha de ingreso y el centro de costo son obligatorios');
          return false;
        }
        return { fecha: f, codigo, ccosto: cc };
      }
    });

    if (!isConfirmed || !formValues) return;

    // Build the "row"
    const row = {
      CEDULA: cedula,
      CODIGO: String(formValues.codigo).trim(),
      APELLIDOS: String((cand.primer_apellido ?? '') + ' ' + (cand.segundo_apellido ?? '')).trim(),
      NOMBRES: String((cand.primer_nombre ?? '') + ' ' + (cand.segundo_nombre ?? '')).trim(),
      FECHA_INGRESO: String(formValues.fecha).trim(),
      CENTRO_COSTO: String(formValues.ccosto).trim(),
      FAMILIAR_EMERGENCIA_NOMBRE: familiarNombre,
      FAMILIAR_EMERGENCIA_TELEFONO: familiarTel,
      DOCUMENTO_89_URL: String(this.fotoDoc()?.file_url ?? '').trim()
    };

    if (!Swal.isVisible()) {
      Swal.fire({
        title: 'Generando carnet...',
        text: 'Preparando PDF...',
        allowOutsideClick: false,
        allowEscapeKey: false,
        didOpen: () => Swal.showLoading(),
      });
    }

    try {
      const CARD_W = 280;
      const CARD_H = 440;
      const PAGE_W = CARD_W;
      const PAGE_H = CARD_H;
      const MARGIN = 0;
      const GAP = 0;

      const BLUE_CORP = '#1B4FD9';
      const BLUE_DARK = '#152C70';
      const GREEN_BG = '#9BE114';
      const WHITE = '#FFFFFF';
      const BLACK = '#000000';

      const isHttp = (u: string) => /^https?:\/\//i.test(u);
      const isDataUrl = (u: string) => /^data:image\//i.test(u);

      const fetchBase64WithFallback = async (mainUrl: string, alts: string[] = [], isPhoto = false): Promise<string | null> => {
        const tryFetch = async (u: string) => {
          try {
            const res = await fetch(u);
            if (res.ok) {
              const domUrl = URL.createObjectURL(await res.blob());
              
              if (u.toLowerCase().endsWith('.svg')) {
                let text = await (await fetch(u)).text();
                if (!text.includes('xmlns=')) text = text.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
                
                const svg64 = btoa(unescape(encodeURIComponent(text)));
                const svgDataUrl = `data:image/svg+xml;base64,${svg64}`;
                
                const img = new Image();
                img.crossOrigin = 'Anonymous';
                await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = svgDataUrl; });
                
                const canvas = document.createElement('canvas');
                const w = img.width || 156;
                const h = img.height || 35;
                canvas.width = w * 4;
                canvas.height = h * 4;
                const ctx = canvas.getContext('2d');
                ctx?.scale(4, 4);
                ctx?.drawImage(img, 0, 0, w, h);
                URL.revokeObjectURL(domUrl);
                return canvas.toDataURL('image/png');
              } else {
                const img = new Image();
                img.crossOrigin = 'Anonymous';
                await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = domUrl; });
                
                const canvas = document.createElement('canvas');
                
                if (isPhoto) {
                  // Para fotos: Recortar al centro (sin distorsión) y hacerla circular con un fondo igual al PDF
                  const size = Math.min(img.width, img.height);
                  canvas.width = size;
                  canvas.height = size;
                  const ctx = canvas.getContext('2d');
                  if (ctx) {
                    ctx.fillStyle = GREEN_BG; // Fondo idéntico al PDF para fusíon perfecta
                    ctx.fillRect(0, 0, size, size);
                    
                    ctx.beginPath();
                    ctx.arc(size/2, size/2, size/2, 0, Math.PI * 2);
                    ctx.clip();
                    
                    ctx.fillStyle = WHITE;
                    ctx.fillRect(0, 0, size, size);
                    
                    const offsetX = (img.width - size) / 2;
                    const offsetY = img.height > img.width ? (img.height - size) * 0.15 : (img.height - size) / 2;
                    ctx.drawImage(img, offsetX, offsetY, size, size, 0, 0, size, size);
                  }
                } else {
                  // Para otras imágenes (ej. QR)
                  canvas.width = img.width;
                  canvas.height = img.height;
                  const ctx = canvas.getContext('2d');
                  if (ctx) {
                    ctx.fillStyle = WHITE;
                    ctx.fillRect(0, 0, canvas.width, canvas.height);
                    ctx.drawImage(img, 0, 0);
                  }
                }
                
                URL.revokeObjectURL(domUrl);
                return canvas.toDataURL('image/jpeg', 0.95);
              }
            }
          } catch { }
          return null;
        };
        let b64 = await tryFetch(mainUrl);
        if (b64) return b64;
        for (const alt of alts) {
          b64 = await tryFetch(alt);
          if (b64) return b64;
        }
        return null;
      };

      const fetchImageBase64 = async (urlOrData?: string, isPhoto = false): Promise<string | null> => {
        const raw = String(urlOrData ?? '').trim();
        if (!raw) return null;
        if (isDataUrl(raw)) return raw;
        const clean = raw.replace(/^\/+/, '').replace(/^assets\//, '');
        if (isHttp(raw)) return await fetchBase64WithFallback(raw, [], isPhoto);
        return await fetchBase64WithFallback(clean, [`assets/${clean}`, `/${clean}`, `./${clean}`], isPhoto);
      };

      const buildQrDataUrl = async (payload: string): Promise<string> => {
        const key = String(payload ?? '').trim();
        if (!key) return '';
        try {
          return await (QRCode as any).toDataURL(key, { type: 'image/jpeg', errorCorrectionLevel: 'M', margin: 1, width: 300, color: { light: '#ffffffff' } });
        } catch { return ''; }
      };

      const safeTxt = (txt: any) => {
        let s = String(txt ?? '').trim().toUpperCase();
        s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        return s.replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');
      };
      const safeTxtMixed = (txt: any) => {
        let s = String(txt ?? '').trim();
        s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        return s.replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');
      }

      const logoB64 = await fetchImageBase64('logos/Group.svg');
      const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: [PAGE_W, PAGE_H], compress: true });

      const fotoUrl = row.DOCUMENTO_89_URL;
      const qrKey = `${row.CEDULA}|${row.CODIGO}`;
      const [fotoB64, qrB64] = await Promise.all([
        fetchImageBase64(fotoUrl, true), // isPhoto = true
        buildQrDataUrl(qrKey)
      ]);

      const drawGeometricsTopRight = () => {
        doc.setFillColor(BLUE_CORP);
        doc.triangle(CARD_W - 90, 0, CARD_W, 0, CARD_W, 90, 'F');
        doc.setFillColor(WHITE);
        doc.triangle(CARD_W - 60, 0, CARD_W, 0, CARD_W, 60, 'F');
        doc.setFillColor(BLUE_CORP);
        doc.triangle(CARD_W - 30, 0, CARD_W, 0, CARD_W, 30, 'F');
      };

      const drawGeometricsBottomLeft = () => {
        doc.setFillColor(BLUE_CORP);
        doc.triangle(0, CARD_H - 90, 90, CARD_H, 0, CARD_H, 'F');
        doc.setFillColor(WHITE);
        doc.triangle(0, CARD_H - 60, 60, CARD_H, 0, CARD_H, 'F');
        doc.setFillColor(BLUE_CORP);
        doc.triangle(0, CARD_H - 30, 30, CARD_H, 0, CARD_H, 'F');
      };

      const processCardSide = (isFront: boolean) => {
        const cx = 0; const cy = 0;
        
        // Background
        doc.setFillColor(GREEN_BG);
        doc.rect(0, 0, CARD_W, CARD_H, 'F');

        // Borde Exterior Oscuro
        doc.setDrawColor('#1A0F2E');
        doc.setLineWidth(3);
        doc.rect(cx+1.5, cy+1.5, CARD_W - 3, CARD_H - 3);

        const innerPad = 14;
        const contentX = cx + innerPad;
        const contentW = CARD_W - 2 * innerPad;
        let cursorY = cy + innerPad;

        if (isFront) {
          drawGeometricsTopRight();

          const HEADER_H = 35;
          if (logoB64) {
            const format = logoB64.includes('image/png') ? 'PNG' : 'JPEG';
            doc.addImage(logoB64, format, contentX + (contentW - 120) / 2, cursorY + 10, 120, HEADER_H);
          }
          cursorY += HEADER_H + 30;

          const PHOTO_R = 75; // Radio
          const PHOTO_D = PHOTO_R * 2;
          const photoCenterX = CARD_W / 2;
          const photoCenterY = cursorY + PHOTO_R;
          
          if (fotoB64) {
            const format = fotoB64.includes('image/png') ? 'PNG' : 'JPEG';
            try { 
              // La imagen ya viene recortada sin distorsión y con fondo verde circular desde el Canvas
              doc.addImage(fotoB64, format, photoCenterX - PHOTO_R, photoCenterY - PHOTO_R, PHOTO_D, PHOTO_D); 
            } catch (e) { }
            
            // Borde sutil blanco para resaltar el círculo
            doc.setLineWidth(2.5);
            doc.setDrawColor(WHITE);
            doc.circle(photoCenterX, photoCenterY, PHOTO_R, 'S');
          } else {
            doc.setFillColor(WHITE);
            doc.circle(photoCenterX, photoCenterY, PHOTO_R, 'F');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(10);
            doc.setTextColor(BLUE_CORP);
            doc.text('SIN FOTO', photoCenterX, photoCenterY, { align: 'center', baseline: 'middle' });
          }
          cursorY += PHOTO_D + 25;

          // Nombres
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(18);
          doc.setTextColor(BLUE_CORP);
          doc.text(safeTxtMixed(row.NOMBRES), CARD_W / 2, cursorY, { align: 'center', maxWidth: contentW });
          cursorY += 20;
          
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(14);
          doc.setTextColor(BLUE_DARK);
          doc.text(safeTxtMixed(row.APELLIDOS), CARD_W / 2, cursorY, { align: 'center', maxWidth: contentW });
          cursorY += 40;

          // Datos a la izquierda
          const dataX = 65; 
          let rowY = cursorY;
          
          const fields = [
            { l: 'C.C', v: safeTxtMixed(row.CEDULA) },
            { l: 'ingreso', v: safeTxtMixed(row.FECHA_INGRESO) },
            { l: 'Codigo', v: safeTxtMixed(row.CODIGO) },
          ];

          for (const f of fields) {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(14);
            doc.setTextColor(BLUE_CORP);
            doc.text(f.l, dataX, rowY);
            
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(BLUE_DARK);
            doc.text(f.v, dataX + 60, rowY);
            rowY += 22;
          }
        } else {
          drawGeometricsBottomLeft();
          
          cursorY += 10;
          if (logoB64) {
            const format = logoB64.includes('image/png') ? 'PNG' : 'JPEG';
            doc.addImage(logoB64, format, contentX + (contentW - 100) / 2, cursorY, 100, 30);
          }
          cursorY += 45;

          doc.setFontSize(12);
          doc.setFont('helvetica', 'normal');
          doc.setTextColor(BLUE_CORP);
          doc.text('Nit 900864596-1', CARD_W / 2, cursorY, { align: 'center' });
          cursorY += 45;

          // Datos
          const dataX = 35;
          
          doc.setFontSize(13);
          doc.setFont('helvetica', 'bold');
          doc.setTextColor(BLUE_CORP);
          doc.text('Arl:', dataX, cursorY);
          doc.setFont('helvetica', 'normal');
          doc.setTextColor(BLUE_DARK);
          doc.text('Sura', dataX + doc.getTextWidth('Arl:') + 5, cursorY);
          cursorY += 25;

          doc.setFont('helvetica', 'bold');
          doc.setTextColor(BLUE_CORP);
          doc.text('Número coordinador', dataX, cursorY);
          cursorY += 18;
          doc.setFont('helvetica', 'normal');
          doc.setTextColor(BLUE_DARK);
          doc.text('Jimmy Lorenzo Ballesteros', dataX, cursorY);
          cursorY += 25;

          doc.setFont('helvetica', 'bold');
          doc.setTextColor(BLUE_CORP);
          doc.text('Contacto de emergencia', dataX, cursorY);
          cursorY += 18;
          doc.setFont('helvetica', 'normal');
          doc.setTextColor(BLUE_DARK);
          const emName = row.FAMILIAR_EMERGENCIA_NOMBRE || 'No registrado';
          doc.text(safeTxtMixed(emName), dataX, cursorY);
          cursorY += 22;

          doc.setFont('helvetica', 'bold');
          doc.setTextColor(BLUE_CORP);
          doc.text('Tel:', dataX, cursorY);
          doc.setFont('helvetica', 'normal');
          doc.setTextColor(BLUE_DARK);
          const emTel = row.FAMILIAR_EMERGENCIA_TELEFONO || 'No registrado';
          doc.text(safeTxtMixed(emTel), dataX + doc.getTextWidth('Tel:') + 5, cursorY);

          const bottomY = CARD_H - 50;
          if (qrB64) {
            doc.addImage(qrB64, 'JPEG', CARD_W - 60, bottomY - 15, 45, 45);
            doc.setDrawColor(WHITE);
            doc.setLineWidth(2);
            doc.rect(CARD_W - 60, bottomY - 15, 45, 45, 'S'); 
          }

          // Movido barcode un poco a la derecha para no pisar el triángulo
          const barcodeX = 55;
          doc.setFillColor(WHITE);
          doc.roundedRect(barcodeX, bottomY - 15, 100, 30, 4, 4, 'F');
          
          doc.setDrawColor(BLUE_CORP);
          doc.setLineWidth(1.5);
          for(let i=0; i<30; i++) {
             let draw = i % 3 !== 0; 
             if(draw) {
               doc.line(barcodeX + 6 + (i * 3), bottomY - 10, barcodeX + 6 + (i * 3), bottomY + 10);
             }
          }

          doc.setFont('helvetica', 'bold');
          doc.setFontSize(11);
          doc.setTextColor(BLUE_CORP);
          doc.text(safeTxtMixed(row.CEDULA), barcodeX + 50, bottomY + 28, { align: 'center' });
        }
      };

      // FRONT
      processCardSide(true);
      // BACK
      doc.addPage();
      processCardSide(false);

      doc.save(`carnet_${row.CEDULA}.pdf`);

      let backMsg = '';
      try {
        const pdfBlob = doc.output('blob');
        const pdfFile = new File([pdfBlob], `carnet_${row.CEDULA}.pdf`, { type: 'application/pdf' });
        const codigoContrato = row.CODIGO || cand.contrato?.codigo_contrato;
        
        // tipo_documento del candidato para prefijo "x" en non-CC.
        const tipoDocCarnet = (cand?.tipo_doc ?? undefined) as string | undefined;
        const carnetSubido = await firstValueFrom(
          codigoContrato
            ? this.docSvc.guardarDocumento(`carnet_${row.CEDULA}.pdf`, cedula, 102, pdfFile, codigoContrato, tipoDocCarnet, proc0?.id ?? null)
            : this.docSvc.guardarDocumento(`carnet_${row.CEDULA}.pdf`, cedula, 102, pdfFile, undefined, tipoDocCarnet, proc0?.id ?? null)
        );
        backMsg = quedoEnEquipo(carnetSubido)
          ? '<br><br><small>El carnet quedó guardado en el equipo, falta subirlo al historial del candidato.</small>'
          : '<br><br><small style="color:green;">El carnet también se guardó correctamente en el historial del candidato.</small>';
      } catch (err) {
        console.error('Error guardando carnet en el backend', err);
        // 409 = el carné no está chuleado para la requisición de esta persona: se dice por qué.
        const motivo = (err as { status?: number; error?: { error?: string } })?.status === 409
          ? (err as { error?: { error?: string } }).error?.error ?? '' : '';
        backMsg = motivo
          ? `<br><br><small style="color:red;">El carnet se descargó, pero no se guardó: ${motivo.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)}</small>`
          : '<br><br><small style="color:red;">El carnet se descargó, pero hubo un error al guardarlo en el historial.</small>';
      }

      // Guardar bandera en backend INMEDIATAMENTE
      if (cedula) {
        try {
          await firstValueFrom(this.registroProceso.updateProcesoByDocumento({
            numero_documento: cedula,
            // Sin esto el backend resuelve "la última entrevista" y la bandera
            // puede sellarse en un proceso distinto al del contrato.
            proceso_id: proc0?.id ?? undefined,
            contrato: {
              carnet_generado: true,
              carnet_fecha_ingreso: formValues.fecha,
              carnet_codigo: formValues.codigo,
              carnet_centro_costo: formValues.ccosto
            } as any
          } as any, 'PATCH'));
          let proc = proc0;
          if (proc) {
            if (!proc.contrato) proc.contrato = {};
            proc.contrato.carnet_generado = true;
            proc.contrato.carnet_fecha_ingreso = formValues.fecha;
            proc.contrato.carnet_codigo = formValues.codigo;
            proc.contrato.carnet_centro_costo = formValues.ccosto;
            this.refrescoSilencioso = true;
            this.candidatoSeleccionado.set({ ...cand }); // trigger ui reference update
          }
        } catch (e) {
          console.error('Error actualizando bandera carnet_generado', e);
        }
      }

      Swal.close();
      const sendWa = await Swal.fire({
        icon: 'success',
        title: 'Carnet Generado',
        html: `El carnet de ${row.NOMBRES} se descargó correctamente. ¿Quieres enviar un mensaje por WhatsApp diciéndole que adjuntarás el carnet?${backMsg}`,
        showCancelButton: true,
        confirmButtonText: 'Enviar por WhatsApp',
        cancelButtonText: 'Cerrar'
      });

      if (sendWa.isConfirmed) {
        const waStr = cand.contacto?.whatsapp || cand.numCelular || cand.telefono || cand.celular || '';
        let numUrl = '';
        if (waStr) {
          const waNumber = String(waStr).replace(/[^0-9]/g, '');
          numUrl = waNumber ? `57${waNumber}` : '';
        }
        const textToSend = `Hola ${row.NOMBRES}, te damos la bienvenida al equipo. A continuación, adjunto tu carnet digital.`;
        const waUrl = `https://wa.me/${numUrl}?text=${encodeURIComponent(textToSend)}`;
        window.open(waUrl, '_blank', 'noopener,noreferrer');
      }

    } catch (error: any) {
      console.error('❌ Error generando carnet:', error);
      Swal.close();
      await Swal.fire({ icon: 'error', title: 'Error', text: mensajeDeErrorLog('pipeline/carnet', error, 'No se pudo generar el carnet.') });
    }
  }
}
