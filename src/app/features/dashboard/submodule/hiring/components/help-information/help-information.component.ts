import { SharedModule } from '@/app/shared/shared.module';
import {
  Component,
  effect, input, output, computed, signal, inject, DestroyRef, LOCALE_ID,
  OnInit
, ChangeDetectionStrategy, untracked } from '@angular/core';
import {
  FormGroup, FormBuilder, Validators
} from '@angular/forms';
import { MatTabsModule } from '@angular/material/tabs';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MAT_DATE_FORMATS, MAT_DATE_LOCALE, MatNativeDateModule } from '@angular/material/core';
import { toSignal, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, startWith } from 'rxjs/operators';
import { of, firstValueFrom, merge } from 'rxjs';
import Swal from 'sweetalert2';
import type { MatSelect } from '@angular/material/select';

import { UtilityServiceService } from '@/app/shared/services/utilityService/utility-service.service';
import { VacantesService } from '../../service/vacantes/vacantes.service';
import { GestionParametrizacionService } from '../../../users/services/gestion-parametrizacion/gestion-parametrizacion.service';
import { FormEntrevistaComponent } from '../form-entrevista/form-entrevista.component';
import { DetalleCargoConteoItem, ProcesoUpdateByDocumentRequest, RegistroProcesoContratacion } from '../../service/registro-proceso-contratacion/registro-proceso-contratacion';
import { SeleccionEstadoService } from '../../service/seleccion/seleccion-estado.service';
import { MatDialog } from '@angular/material/dialog';
import { RemisionDialogComponent, RemisionDialogData } from './remision-dialog.component';
import { TemporalRemision } from './remision-fill';
import { procesoContratoEnCurso } from '../../pages/recruitment-pipeline/contrato.rules';
import { PipelineNavService } from '../../service/pipeline-nav/pipeline-nav.service';
import { CodigoCentroVacanteService, ResolverCodigoCentro } from '../../service/vacantes/codigo-centro-vacante.service';
import {
  VacanteAsignarDialogComponent,
  VacanteAsignarResultado,
  VacanteOpcion,
} from '../vacante-asignar/vacante-asignar.dialog';
import {
  coincidenTodas, normalizarBusqueda, textoBuscableVacante, tokensDeConsulta,
} from '../../shared/busqueda-vacantes.util';
import { Avance, tieneValor } from '../../shared/progreso.util';
import { AutoGuardado, GuardadoIncompleto } from '../../shared/auto-guardado';
import { salarioAcordado } from '../generate-contracting-documents/salario.util';
import { AutoGuardadoEstadoComponent } from '../auto-guardado-estado/auto-guardado-estado.component';
import { PreguntasUsuario } from '../../shared/preguntas-usuario';
import { obligatorioVacio } from '../../shared/completitud.util';
import { FarmsService } from '../../../farms/services/farms/farms.service';
import { ParametrizacionVacantesService } from '../../../users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { TarjetasService } from '../../service/tarjetas.service';

// ================== Constantes ==================
export const MY_DATE_FORMATS = {
  parse: { dateInput: 'DD/MM/YYYY' },
  display: {
    dateInput: 'DD/MM/YYYY',
    monthYearLabel: 'MMMM YYYY',
    dateA11yLabel: 'LL',
    monthYearA11yLabel: 'MMMM YYYY'
  }
};

interface OficinaDTO { nombre: string; numeroDeGenteRequerida: number; ruta: boolean; }
interface PublicacionDTO {
  id: number;
  cargo: string;
  oficinas_que_contratan: OficinaDTO[];
  empresa_usuaria_solicita: string;
  finca: string | null;
  /** Dirección de la empresa/finca. Viene en casi todas; la de la prueba casi nunca. */
  direccion?: string | null;
  ubicacionPruebaTecnica: string | null;
  experiencia: string | null;
  fechadePruebatecnica: string | null;
  horade_pruebatecnica: string | null;
  observacionVacante: string | null;
  fechadeIngreso: string | null;
  temporal: string | null;
  descripcion: string | null;
  fecha_publicado: string;
  quienpublicolavacante: string | null;
  estadovacante: string | null;
  salario: string | null;
  codigo_elite: string | null;
  area: string | null;
  prueba_ocontratacion: string | null;
  tipo_contratacion: string | null;
  municipio: string[] | null;
  auxilio_transporte: string | null;
  conteo_estados?: any;
  activo?: boolean;
  /** Reparto del total solicitado: [{detalle, cantidad}]. Array o texto JSON según el serializador. */
  detallesCargo?: unknown;
  detalles_cargo?: unknown;
}

/** Nombres de los detalles del cargo de una vacante, sin vacíos ni repetidos. */
function detallesDeVacante(v: PublicacionDTO | null): string[] {
  let raw: unknown = v?.detallesCargo ?? v?.detalles_cargo;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { return []; }
  }
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const d of raw) {
    const s = String((d as any)?.detalle ?? '').trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

/** Para comparar detalles del cargo: sin tildes, sin mayúsculas y con espacios colapsados. */
function claveDetalle(v: unknown): string {
  return normalizarBusqueda(v).replace(/\s+/g, ' ').trim();
}

/** Cantidad ofertada por detalle del cargo (clave normalizada → personas). */
function cantidadesDeVacante(v: PublicacionDTO | null): Map<string, number> {
  let raw: unknown = v?.detallesCargo ?? v?.detalles_cargo;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { return new Map(); }
  }
  const out = new Map<string, number>();
  if (!Array.isArray(raw)) return out;
  for (const d of raw) {
    const k = claveDetalle((d as any)?.detalle);
    const n = Number((d as any)?.cantidad);
    if (k) out.set(k, (out.get(k) ?? 0) + (Number.isFinite(n) && n > 0 ? n : 0));
  }
  return out;
}

/** Una dirección que se le ofrece al operador en Remisión, y de dónde sale. */
export interface DireccionSugerida {
  direccion: string;
  origen: string;
}

/** Para comparar direcciones: sin tildes, sin mayúsculas y con espacios colapsados. */
function claveDireccion(v: unknown): string {
  return normalizarBusqueda(v).replace(/\s+/g, ' ').trim();
}

@Component({
  selector: 'app-help-information',
  standalone: true,
  imports: [SharedModule, MatTabsModule, MatDatepickerModule, MatNativeDateModule, FormEntrevistaComponent,
    AutoGuardadoEstadoComponent],
  templateUrl: './help-information.component.html',
  styleUrl: './help-information.component.css',
  providers: [
    { provide: LOCALE_ID, useValue: 'es-CO' },
    { provide: MAT_DATE_LOCALE, useValue: 'es-CO' },
    { provide: MAT_DATE_FORMATS, useValue: MY_DATE_FORMATS }
  ]
})
export class HelpInformationComponent implements OnInit {

  // ========= Inputs/Outputs basados en signals =========
  candidatoSeleccionado = input<any | null>(null);
  /**
   * Override "Modificar de todas formas": cuando el padre (pipeline) lo activa,
   * los guardados de este tab se marcan como edición pura forward-only. El backend
   * (update-by-document) NO reinicia banderas ni abre proceso nuevo, y sella la
   * auditoría con el nombre de `modificadoPor` + la fecha/hora del servidor.
   */
  modificacionForzada = input<boolean>(false);
  /** Nº de consulta del buscador: re-consultar re-hidrata la pestaña. */
  consultaSeq = input<number>(0);
  modificadoPor = input<string>('');
  /**
   * Documento tal como se tecleó en el buscador. Hay registros a los que
   * `numero_documento` les llega vacío; sin esto la IA de Selección se queda
   * sin cédula —y por tanto sin expediente— con la persona en pantalla.
   */
  documentoBuscado = input<string | null>(null);
  /** Reenvía el "guardado" de la entrevista (y de la remisión) al padre para que
   *  recargue el candidato. */
  guardado = output<void>();

  /** Reenvía el "entrevista enviada" al pipeline, que decide a dónde llevar. */
  entrevistaEnviada = output<'APLICA' | 'NO_APLICA' | 'EN_ESPERA' | null>();

  /** Foto del candidato ya resuelta por el pipeline; la pinta la ficha. */
  fotoUrl = input<string | null>(null);
  /** Click en la foto de la ficha → el pipeline abre el diálogo de cámara. */
  fotoSolicitada = output<void>();
  /** La ficha ofrece los pasos 4 y 5; el pipeline mueve el stepper. */
  irAPaso = output<'salud' | 'contratacion'>();

  /**
   * Datos de la obra para la ficha del candidato.
   *
   * Se arma aquí y no en la ficha porque la vacante es de este componente: la
   * ficha solo sabe pintar pares etiqueta/valor. Los vacíos se descartan al
   * pintar, así que una vacante a medio diligenciar no deja filas en blanco.
   */
  readonly datosObra = computed<{ label: string; value: string | null }[]>(() => {
    const v = this.vacanteSeleccionada();
    if (!v) return [];
    return [
      { label: 'Empresa usuaria', value: v.empresa_usuaria_solicita ?? null },
      { label: 'Centro de costo', value: v.finca ?? null },
      { label: 'Cargo', value: v.cargo ?? null },
      { label: 'Dirección', value: v.ubicacionPruebaTecnica ?? null },
      { label: 'Descripción de la obra', value: v.descripcion ?? null },
      { label: 'Ciudad de labor', value: v.area ?? null },
      { label: 'Empresa grupo Elite', value: v.temporal ?? null },
    ];
  });

  /** Inyecta las banderas de override en cualquier payload de update-by-document. */
  private withOverride(payload: ProcesoUpdateByDocumentRequest): ProcesoUpdateByDocumentRequest {
    if (!this.modificacionForzada()) return payload;
    return { ...payload, modificacion_forzada: true, modificado_por: this.modificadoPor() || null };
  }

  // ========= Inyección =========
  private fb = inject(FormBuilder);
  private gp = inject(GestionParametrizacionService);
  private vacantesService = inject(VacantesService);
  private codigosCentro = inject(CodigoCentroVacanteService);
  public utilService = inject(UtilityServiceService);
  private destroyRef = inject(DestroyRef);
  private readonly nav = inject(PipelineNavService);
  private gc = inject(RegistroProcesoContratacion);
  private seleccionEstado = inject(SeleccionEstadoService);
  private dialog = inject(MatDialog);
  private farmsService = inject(FarmsService);
  private parametrizacion = inject(ParametrizacionVacantesService);
  private tarjetasService = inject(TarjetasService);

  /**
   * "Preguntas al usuario": forma de pago, cuenta y seguro funerario (pedido 29-oct,
   * antes en Contratación › Pago y Transporte). Obligatorias: cuentan en el avance de
   * la Remisión, que es el que abre los Exámenes de ingreso. Se guardan con la remisión
   * en el contrato, de donde las leen los documentos.
   */
  readonly preguntas = new PreguntasUsuario(this.fb, {
    resolverCentro: (finca, empresa) => this.farmsService.resolverPorVacante(finca, empresa),
    segurosDeCentro: (centro) => this.parametrizacion.segurosDeCentro(centro),
    resolverTarjeta: (identificacion, documento) =>
      this.tarjetasService.resolverAsignacion({ identificacion, documento: documento || undefined }),
    documento: () => String(this.candidatoSeleccionado()?.numero_documento ?? '').trim() || null,
  }, this.destroyRef);

  /** Obligatoria sin responder: amarillo, como en la entrevista. */
  preguntaVacia(nombre: string): boolean {
    return obligatorioVacio(this.preguntas.form.get(nombre));
  }

  /**
   * El candidato quedó EN ESPERA de vacante o marcado NO APLICA (observación del
   * evaluador). Mientras sea true, la pestaña de Remisión se bloquea: no se puede
   * asignar vacante.
   */
  readonly bloqueado = this.seleccionEstado.bloqueado;
  /** Frase del motivo del bloqueo para el banner ("en espera de vacante" / "marcado como NO APLICA"). */
  readonly motivoBloqueo = this.seleccionEstado.motivoBloqueo;

  // ========= Estado local (signals) =========
  vacantes = signal<PublicacionDTO[]>([]);
  // id seleccionado desde el select o desde el proceso/candidato
  selectedVacanteId = signal<number | null>(null);

  // Vacante actualmente seleccionada (mantiene sincronía entre lista e id)
  vacanteSeleccionada = signal<PublicacionDTO | null>(null);

  /**
   * Direcciones conocidas de la empresa de la vacante, para sugerir en Remisión.
   *
   * Primero lo que dice la propia vacante (su dirección y el lugar de la prueba);
   * después las direcciones de OTRAS vacantes de la misma finca y luego de la
   * misma empresa usuaria. Se compara por finca O por empresa porque el nombre de
   * la empresa no siempre se escribe igual ("FLORES DE LOS ANDES" / "… S.").
   */
  readonly direccionesEmpresa = computed<DireccionSugerida[]>(() => {
    const v = this.vacanteSeleccionada();
    if (!v) return [];

    const out: DireccionSugerida[] = [];
    const vistas = new Set<string>();
    const agregar = (dir: unknown, origen: string) => {
      const d = String(dir ?? '').trim();
      const k = claveDireccion(d);
      if (!k || vistas.has(k)) return;
      vistas.add(k);
      out.push({ direccion: d, origen });
    };

    agregar(v.direccion, 'Dirección de la empresa en la vacante');
    agregar(v.ubicacionPruebaTecnica, 'Lugar de la prueba técnica');

    const empresa = claveDireccion(v.empresa_usuaria_solicita);
    const finca = claveDireccion(v.finca);
    const otras = this.vacantes()
      .filter((o) => Number(o.id) !== Number(v.id))
      .map((o) => ({
        o,
        mismaFinca: !!finca && claveDireccion(o.finca) === finca,
        mismaEmpresa: !!empresa && claveDireccion(o.empresa_usuaria_solicita) === empresa,
      }))
      .filter((x) => x.mismaFinca || x.mismaEmpresa)
      .sort((a, b) => Number(b.mismaFinca) - Number(a.mismaFinca));

    for (const { o, mismaFinca } of otras) {
      agregar(o.direccion, mismaFinca
        ? `Otra vacante de la finca ${o.finca}`
        : `Misma empresa · finca ${o.finca || 'sin finca'}`);
    }
    return out.slice(0, 8);
  });

  /**
   * Sugerencias filtradas por lo tecleado. Si el campo ya tiene una de ellas se
   * muestran todas: al abrir el desplegable se quiere ver las alternativas, no
   * solo la que ya está puesta.
   */
  direccionesParaMostrar(): DireccionSugerida[] {
    const todas = this.direccionesEmpresa();
    const actual = this.vacantesForm.get('direccionEmpresa')?.value;
    const k = claveDireccion(actual);
    if (!k || todas.some((d) => claveDireccion(d.direccion) === k)) return todas;
    const tokens = tokensDeConsulta(actual);
    return todas.filter((d) => coincidenTodas(normalizarBusqueda(`${d.direccion} ${d.origen}`), tokens));
  }

  /** Con qué dirección se prellena: la de la empresa; si no hay, el lugar de la prueba. */
  private direccionPorDefecto(v: PublicacionDTO | null | undefined): string {
    return String(v?.direccion ?? '').trim() || String(v?.ubicacionPruebaTecnica ?? '').trim();
  }

  /**
   * Dirección al pasar a la vacante `v`. Lo vacío se llena; lo que venía de la
   * vacante ANTERIOR se cambia, porque es de otra empresa; lo escrito a mano (o
   * guardado distinto) se respeta.
   */
  private direccionAlElegirVacante(v: PublicacionDTO, anterior: PublicacionDTO | null): string {
    const actual = String(this.vacantesForm.get('direccionEmpresa')?.value ?? '').trim();
    const nueva = this.direccionPorDefecto(v);
    if (!actual) return nueva;
    const k = claveDireccion(actual);
    const venia = !!anterior && Number(anterior.id) !== Number(v.id)
      && [anterior.direccion, anterior.ubicacionPruebaTecnica].some((d) => claveDireccion(d) === k);
    return venia && nueva ? nueva : actual;
  }

  // ========= Filtro y Búsqueda =========
  searchVacanteCtrl = this.fb.control<string>('', { nonNullable: true });
  searchVacanteSig = toSignal(this.searchVacanteCtrl.valueChanges.pipe(startWith('')));

  // ========= Formularios =========
  vacantesForm: FormGroup;

  sede: string | undefined;

  // ========= "Sin vacante" (quitar asignación) =========
  /** Valor centinela del <mat-select> para la opción "Sin vacante". */
  readonly SIN_VACANTE = -1;
  /**
   * El operador eligió "Sin vacante": al guardar se limpia la vacante y los
   * datos de remisión de la persona (publicacion=null + banderas en false).
   * No se asigna ninguna vacante nueva.
   */
  limpiarVacante = signal<boolean>(false);

  // ========= Resultado de la prueba técnica =========
  /** El candidato PASÓ la prueba técnica. Es lo que habilita Exámenes de ingreso. */
  pasoPrueba = signal<boolean>(false);
  /** Fecha (ISO) en que se marcó que pasó la prueba técnica. */
  pasoPruebaAt = signal<string | null>(null);
  /** El candidato fue remitido a prueba técnica pero NO la pasó. */
  noPasoPrueba = signal<boolean>(false);
  /** Fecha (ISO) en que se marcó que no pasó la prueba técnica. */
  noPasoPruebaAt = signal<string | null>(null);
  /** Motivo registrado de por qué no pasó la prueba técnica. */
  motivoNoPaso = signal<string | null>(null);

  // ========= Catálogos a signals =========
  private _estadosCiviles$ = this.gp
    .listMetaValoresByTablaCodigo('ESTADOS_CIVILES', { activo: true })
    .pipe(catchError(() => of([])));

  private _opcionesPromo$ = this.gp
    .listMetaValoresByTablaCodigo('CATALOGO_MARKETING', { activo: true })
    .pipe(catchError(() => of([])));

  estadosCiviles = toSignal(this._estadosCiviles$, { initialValue: [] as any[] });
  opcionesPromocion = toSignal(this._opcionesPromo$, { initialValue: [] as any[] });

  // ========= Derivados (computed) =========
  private tipoCtrl = this.fb.control<string>('', { nonNullable: true });
  tipoSig = toSignal(this.tipoCtrl.valueChanges.pipe(startWith(this.tipoCtrl.value)));
  /** Detalles del cargo que declara la vacante elegida (lista del selector). */
  readonly detallesCargoVacante = computed(() => detallesDeVacante(this.vacanteSeleccionada()));

  /**
   * Sugerencias del autocompletado de "Cargo específico": los detalles de la vacante
   * que coinciden con lo escrito (todas sus palabras, sin tildes). El campo acepta
   * texto libre, así que lo guardado se ve aunque ya no esté en la lista.
   */
  sugerenciasDetalleCargo(): string[] {
    const lista = this.detallesCargoVacante();
    const actual = String(this.vacantesForm.get('detalleCargo')?.value ?? '');
    const tokens = tokensDeConsulta(actual);
    if (!tokens.length || lista.includes(actual.trim())) return lista;
    return lista.filter((d) => coincidenTodas(normalizarBusqueda(d), tokens));
  }

  /**
   * Personas de la vacante elegida con detalle del cargo (último proceso de cada una),
   * para contar cuántas van en cada detalle. Solo informativo: no limita nada.
   */
  private readonly asignadosVacante = signal<DetalleCargoConteoItem[]>([]);
  private readonly cantidadesDetalle = computed(() => cantidadesDeVacante(this.vacanteSeleccionada()));

  /**
   * Contador de un detalle del cargo: cuántas personas van (las demás de la vacante
   * con ese detalle, más esta si lo tiene elegido) sobre la cantidad ofertada.
   * Null si la vacante no declara ese detalle.
   */
  conteoDetalle(detalle: unknown): { va: number; de: number } | null {
    const k = claveDetalle(detalle);
    const de = this.cantidadesDetalle().get(k);
    if (!k || de == null) return null;
    const doc = String(this.candidatoSeleccionado()?.numero_documento ?? '').trim();
    let va = 0;
    for (const c of this.asignadosVacante()) {
      if (String(c.numero_documento ?? '').trim() === doc) continue;
      if (c.descartado) continue;
      if (claveDetalle(c.vacante_detalle_cargo) === k) va++;
    }
    if (claveDetalle(this.vacantesForm.get('detalleCargo')?.value) === k) va++;
    return { va, de };
  }

  isAutorizacion = computed(() => this.tipoSig() === 'Autorización de ingreso');
  isPrueba = computed(() => this.tipoSig() === 'Prueba técnica');

  totalRequerida = computed(() => {
    const v = this.vacanteSeleccionada();
    const ofs = Array.isArray(v?.oficinas_que_contratan) ? v!.oficinas_que_contratan : [];
    return ofs.reduce((acc, o) => acc + this.toInt(o?.numeroDeGenteRequerida), 0);
  });

  // ── Abreviatura (código de costo del centro) de cada vacante ──
  /** Resuelve el código del centro (AR2INV, PRIPOM…); null mientras carga o si no hay uno seguro. */
  private codigoCentro = toSignal(this.codigosCentro.resolver(), { initialValue: (() => null) as ResolverCodigoCentro });
  abreviatura(v: any): string | null {
    return this.codigoCentro()(v);
  }

  /** Hay texto en el buscador del desplegable. */
  buscandoVacante = computed(() => tokensDeConsulta(this.searchVacanteSig()).length > 0);

  // ── Árbol de vacantes agrupadas (Empresa → Vacantes, cada fila con su finca) ──
  vacantesAgrupadas = computed(() => {
    const list = this.vacantes();
    const resolver = this.codigoCentro();
    const map = new Map<string, PublicacionDTO[]>();

    const currentSelectedId = this.selectedVacanteId();
    // Mismo criterio que el selector de la ficha: cada palabra por separado y
    // tienen que estar TODAS. Con búsqueda escrita SOLO salen las que coinciden,
    // también la ya elegida: antes se colaba siempre y parecía que el filtro
    // traía vacantes que no tenían nada que ver. La elegida se sigue viendo en
    // el campo (ver `seleccionFueraDeLista`).
    const tokens = tokensDeConsulta(this.searchVacanteSig());

    for (const v of list) {
      // 1) Filtrar inactivos EXCEPTUANDO si ya es la vacante seleccionada
      const isSelected = Number(v.id) === currentSelectedId;
      if (v.activo === false && !isSelected) continue;

      // 2) Filtrar las que tienen 0 faltantes, EXCEPTO la ya seleccionada
      if (this.falt(v) === 0 && !isSelected) continue;

      const emp = v.empresa_usuaria_solicita || 'Sin Empresa';

      // 3) Búsqueda por varias palabras sobre TODOS los datos de la vacante:
      //    empresa, finca, abreviatura, cargo, código, temporal y oficinas.
      if (tokens.length) {
        const texto = textoBuscableVacante([
          emp, v.finca, resolver(v), v.cargo, v.codigo_elite, v.temporal,
          this.oficinasResumen(v.oficinas_que_contratan),
          // Las fechas de creación e ingreso también se buscan (p. ej. "2026-09-12" o "09-12").
          String(v.fecha_publicado ?? ''), String(v.fechadeIngreso ?? ''),
        ]);
        if (!coincidenTodas(texto, tokens)) continue;
      }

      if (!map.has(emp)) map.set(emp, []);
      map.get(emp)!.push(v);
    }

    const cmp = (a: string, b: string) => a.localeCompare(b, 'es', { sensitivity: 'base' });
    const result: { empresa: string; vacantes: PublicacionDTO[] }[] = [];
    let totalItems = 0;
    const MAX_ITEMS = 60;

    for (const empresa of [...map.keys()].sort(cmp)) {
      if (totalItems >= MAX_ITEMS) break;
      const vacs = map.get(empresa)!
        .sort((a, b) => cmp(a.finca || '', b.finca || '') || cmp(a.cargo || '', b.cargo || ''))
        .slice(0, MAX_ITEMS - totalItems);
      totalItems += vacs.length;
      result.push({ empresa, vacantes: vacs });
    }
    return result;
  });

  /**
   * La vacante elegida no está entre las opciones visibles (la búsqueda no la
   * incluye). Se pinta una opción oculta con su valor: sin ella el mat-select
   * perdería la selección y el campo se quedaría en blanco mientras se busca.
   */
  seleccionFueraDeLista = computed(() => {
    const id = this.selectedVacanteId();
    if (id == null || id === this.SIN_VACANTE) return null;
    const visible = this.vacantesAgrupadas().some((e) => e.vacantes.some((v) => Number(v.id) === id));
    return visible ? null : id;
  });

  // ── Turno en cola de antecedentes ──
  turnoEnCola = computed(() => {
    const cand = this.candidatoSeleccionado();
    const cola = cand?.cola_antecedentes ?? cand?.colaAntecedentes;
    if (!cola) return null;

    // Ignoramos: 'medidas_correctivas' y 'fondo_pension' (AFP)
    const activeKeys = ['adress', 'policivo', 'ofac', 'contraloria', 'sisben', 'procuraduria'];
    let faltanMaxima = 0;
    let hayEnProgreso = false;
    let allFinished = true;

    for (const key of activeKeys) {
      const info = cola[key];
      if (info) {
        const est = (info.estado || '').toUpperCase();
        if (est !== 'FINALIZADO' && est !== 'DESCARGADO ROBOT') {
          allFinished = false;
          if (est === 'EN_PROGRESO') hayEnProgreso = true;

          if (typeof info.faltan_antes === 'number' && info.faltan_antes > faltanMaxima) {
            faltanMaxima = info.faltan_antes;
          }
        }
      } else {
        allFinished = false;
      }
    }

    if (allFinished) return { finalizado: true, faltan: 0 };
    return { finalizado: false, faltan: faltanMaxima, enProgreso: hayEnProgreso };
  });

  private pedidoVacanteAtendido = 0;

  /** Fecha de publicación en milis, o `null` si no viene o no parsea. */
  private aMilis(d: unknown): number | null {
    if (!d) return null;
    const s = String(d);
    // 'YYYY-MM-DD' sin hora se parsea como UTC y se corre un día hacia atrás.
    const t = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00` : s).getTime();
    return Number.isFinite(t) ? t : null;
  }

  /** Días que lleva abierta la publicación. Desempata el orden por urgencia. */
  private diasDesde(d: unknown): number | null {
    const t = this.aMilis(d);
    if (t === null) return null;
    return Math.max(0, Math.floor((Date.now() - t) / 86_400_000));
  }

  /**
   * Selector de vacante con búsqueda por varias palabras.
   *
   * El `mat-select` de esta misma pantalla sigue estando —quien ya trabaja ahí
   * no tiene que cambiar de hábito—, pero su filtro exige que lo tecleado
   * aparezca SEGUIDO en un mismo campo. Con cientos de publicaciones abiertas
   * eso no alcanza, así que desde la ficha se abre este otro, que parte la
   * consulta en palabras y las busca en todos los datos de la vacante.
   *
   * Guarda por el mismo camino de siempre (`onVacanteIdChange` +
   * `guardarVacantes`): no hay una segunda ruta de persistencia.
   */
  private async abrirSelectorVacante(): Promise<void> {
    // Lista al día antes de ofrecerla; si el backend tarda, se abre con la que
    // hay (y el refresco, al llegar, sirve para la próxima vez).
    await Promise.race([
      this.refrescarVacantes(),
      new Promise<void>((resolve) => setTimeout(resolve, 4000)),
    ]);
    const opciones: VacanteOpcion[] = this.vacantes().map((v) => ({
      id: Number(v.id),
      empresa: v.empresa_usuaria_solicita || '',
      finca: v.finca || '',
      cargo: v.cargo || '',
      codigo: v.codigo_elite || null,
      temporal: v.temporal || null,
      oficinas: this.oficinasResumen(v.oficinas_que_contratan),
      publicada: this.formatShortDate(v.fecha_publicado),
      publicadaEn: this.aMilis(v.fecha_publicado),
      diasAbierta: this.diasDesde(v.fecha_publicado),
      salario: v.salario && v.salario !== '0.00' ? v.salario : null,
      municipios: Array.isArray(v.municipio) && v.municipio.length ? v.municipio.join(', ') : null,
      tipo_contratacion: v.tipo_contratacion || v.prueba_ocontratacion || null,
      requeridos: this.totalRequeridaOf(v),
      faltantes: this.falt(v),
      // Sin cupos o dada de baja: no se ofrece, salvo que sea la asignada.
      cerrada: v.activo === false || this.falt(v) === 0,
    }));

    const cand = this.candidatoSeleccionado();
    const nombre = [cand?.primer_nombre, cand?.primer_apellido]
      .map((x: unknown) => String(x ?? '').trim()).filter(Boolean).join(' ');

    this.dialog
      .open(VacanteAsignarDialogComponent, {
        width: '760px',
        maxWidth: '96vw',
        autoFocus: false,
        data: {
          opciones,
          actual: this.selectedVacanteId(),
          candidato: nombre || (cand?.numero_documento ? `CC ${cand.numero_documento}` : null),
        },
      })
      .afterClosed()
      .subscribe(async (r: VacanteAsignarResultado | undefined) => {
        if (!r) return;
        if (!(await this.elegirVacante('quitar' in r ? this.SIN_VACANTE : r.id))) return;
        void this.autoRemision.ahora();
      });
  }

  /**
   * Cuánto lleva llenada la Remisión.
   *
   * Las casillas cambian con el tipo: una contratación inmediata necesita
   * fecha de ingreso y salario; una prueba técnica, área, fecha, hora y
   * dirección. Contar siempre las nueve dejaría la barra clavada a la mitad
   * en los dos casos.
   */
  private publicarAvanceRemision(): void {
    const val = (c: string) => tieneValor(this.vacantesForm.get(c)?.value);

    // La vacante asignada es la primera casilla. "Quitar vacante" es una
    // decisión tomada, así que también cuenta como respondida.
    const casillas: boolean[] = [
      this.selectedVacanteId() != null || this.limpiarVacante(),
      val('tipo'),
    ];

    if (this.isAutorizacion() || this.isPrueba()) {
      casillas.push(val('empresaUsuaria'), val('cargo'));
    }
    // Pedido #12: con detalles declarados en la vacante, el cargo específico falta.
    if (this.detallesCargoVacante().length) {
      casillas.push(val('detalleCargo'));
    }
    if (this.isAutorizacion()) {
      casillas.push(val('fechaIngreso'), val('salario'));
    }
    if (this.isPrueba()) {
      casillas.push(
        val('area'),
        val('fechaPruebaEntrevista'),
        val('horaPruebaEntrevista'),
        val('direccionEmpresa'),
      );
    }
    // Preguntas al usuario (forma de pago, cuenta, seguro funerario): sin ellas la
    // Remisión no está completa y los Exámenes de ingreso siguen cerrados.
    if (this.vacanteSeleccionada()) {
      casillas.push(...this.preguntas.casillas());
    }

    const avance: Avance = {
      hechos: casillas.filter(Boolean).length,
      total: casillas.length,
    };
    this.nav.publicar('remision', avance);
  }

  /**
   * Remisión sin botón "Guardar" / "Quitar vacante": elegir la vacante, el tipo
   * o cambiar un dato de la citación se guarda solo.
   */
  readonly autoRemision = new AutoGuardado(
    () => this.guardarVacantes({ silencioso: true }),
    () => {
      const c = this.candidatoSeleccionado();
      return c?.numero_documento ? `${c.tipo_doc || 'CC'}|${c.numero_documento}` : '';
    },
  );

  // ========= Constructor =========
  constructor() {
    // --- Form principal (inyectamos tipoCtrl para observarlo como signal)
    this.vacantesForm = this.fb.group({
      tipo: this.tipoCtrl,
      empresaUsuaria: [''],
      cargo: [''],
      area: [''],
      fechaIngreso: [''],
      salario: [''],
      fechaPruebaEntrevista: [''],
      horaPruebaEntrevista: [''],
      direccionEmpresa: [''],
      detalleCargo: ['']
    });

    this.autoRemision.vigilar(this.vacantesForm, this.destroyRef);
    this.autoRemision.vigilar(this.preguntas.form, this.destroyRef);

    // Los seguros funerarios son del centro de costo de la vacante elegida.
    effect(() => {
      const v = this.vacanteSeleccionada();
      untracked(() => this.preguntas.usarVacante(v));
    });

    // Pedido #12: el cargo específico es obligatorio si la vacante declara detalles.
    // Solo marca el campo (mat-error) y cuenta en el avance: el guardado automático
    // sigue guardando a medias; lo que no deja es imprimir la remisión sin él.
    effect(() => {
      const obligatorio = this.detallesCargoVacante().length > 0;
      const ctrl = this.vacantesForm.get('detalleCargo');
      ctrl?.setValidators(obligatorio ? Validators.required : null);
      ctrl?.updateValueAndValidity({ emitEvent: false });
    });

    // Contador por detalle del cargo: quiénes de la vacante van en cada uno. Se
    // recarga también al cambiar de candidato, para contar al que se acaba de remitir.
    let consultaConteo: string | null = null;
    effect(() => {
      const id = this.vacanteSeleccionada()?.id;
      const n = id != null ? Number(id) : null;
      const doc = String(this.candidatoSeleccionado()?.numero_documento ?? '').trim();
      const clave = `${n}|${doc}`;
      if (clave === consultaConteo) return;
      consultaConteo = clave;
      this.asignadosVacante.set([]);
      if (n == null || !Number.isFinite(n)) return;
      this.gc.getDetalleCargoConteo(n)
        .pipe(catchError(() => of([] as DetalleCargoConteoItem[])), takeUntilDestroyed(this.destroyRef))
        .subscribe((lista) => {
          if (consultaConteo === clave) this.asignadosVacante.set(Array.isArray(lista) ? lista : []);
        });
    });

    // --- Effect: reaccionar a inputs (candidato)
    // Solo el candidato y la consulta del buscador disparan la rehidratación. El
    // resto va `untracked`: `onInputsChanged` termina publicando el avance, que lee
    // la vacante elegida, el tipo y "quitar vacante"; sin esto, ELEGIR una vacante
    // re-ejecutaba el efecto y lo guardado en el proceso volvía a pisar la
    // elección (la vacante "se borraba" o volvía a la anterior al remitir).
    effect(() => {
      const candidato = this.candidatoSeleccionado();
      this.consultaSeq();
      untracked(() => this.onInputsChanged(candidato));
    });

    // La ficha del pipeline muestra la vacante; aquí es donde se sabe cuál es.
    effect(() => {
      const v = this.vacanteSeleccionada();
      this.nav.vacanteAsignada.set(v ? {
        id: Number(v.id),
        cargo: v.cargo || '',
        empresa: v.empresa_usuaria_solicita || 'Sin empresa',
        finca: v.finca || 'Sin finca',
        codigo: v.codigo_elite || null,
      } : null);
    });

    // Pidieron cambiarla desde la ficha.
    effect(() => {
      const n = this.nav.pedidoVacante();
      if (n === this.pedidoVacanteAtendido) return;
      this.pedidoVacanteAtendido = n;
      if (n > 0) void this.abrirSelectorVacante();
    });

    // --- Avance de la Remisión para el rail del pipeline.
    // No se mide con `avanceDeForm`: aquí no hay `Validators.required` (el
    // formulario se guarda a medias a propósito) y lo que de verdad falta
    // depende del tipo elegido. La vacante asignada cuenta como una casilla
    // más, porque sin ella la remisión no sirve para nada.
    effect(() => {
      // Leer las señales DENTRO del effect es lo que lo vuelve a disparar:
      // tipo, vacante elegida y "quitar vacante" cambian qué campos aplican.
      this.isAutorizacion();
      this.isPrueba();
      this.selectedVacanteId();
      this.limpiarVacante();
      this.publicarAvanceRemision();
    });

    merge(
      this.vacantesForm.valueChanges, this.vacantesForm.statusChanges,
      this.preguntas.form.valueChanges, this.preguntas.form.statusChanges,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.publicarAvanceRemision());

    // --- Effect: mantener vacanteSeleccionada sincronizada al cambiar id o lista
    effect(() => {
      const id = this.selectedVacanteId();
      const list = this.vacantes();
      const v = id != null ? (list.find(x => Number(x.id) === Number(id)) || null) : null;
      this.vacanteSeleccionada.set(v);

      if (v) {
        // Rellenar sólo los campos que estén vacíos en el formulario con los datos de la vacante predeterminada
        const currentVals = this.vacantesForm.getRawValue();
        const toDate = (yyyyMmDd: string | null) => yyyyMmDd ? new Date(`${yyyyMmDd}T00:00:00`) : null;
        const toTime = (hhmmss: string | null) => hhmmss ? hhmmss.slice(0, 5) : null;
        const salarioNum = v.salario && v.salario !== '0.00' ? Number(v.salario) : null;

        this.vacantesForm.patchValue({
          tipo: currentVals.tipo || this.mapApiTipoToForm(v.prueba_ocontratacion),
          empresaUsuaria: currentVals.empresaUsuaria || (v.empresa_usuaria_solicita ?? ''),
          cargo: currentVals.cargo || (v.cargo ?? ''),
          fechaIngreso: currentVals.fechaIngreso || toDate(v.fechadeIngreso),
          salario: currentVals.salario || salarioNum,
          area: currentVals.area || (v.area ?? ''),
          fechaPruebaEntrevista: currentVals.fechaPruebaEntrevista || toDate(v.fechadePruebatecnica),
          horaPruebaEntrevista: currentVals.horaPruebaEntrevista || toTime(v.horade_pruebatecnica),
          direccionEmpresa: currentVals.direccionEmpresa || this.direccionPorDefecto(v),
          // Con un único detalle no hay nada que elegir.
          detalleCargo: currentVals.detalleCargo || this.detalleUnico(v)
        }, { emitEvent: true }); // emitEvent true para que los signals de visibilidad (como isAutorizacion) reaccionen
      }
    });
  }

  ngOnInit() {
    const user = this.utilService.getUser();
    if (user) {
      this.sede = user.sede?.nombre || null;

      // Las vacantes ACTIVAS que el usuario puede ver, igual que el tablero de
      // Vacantes: ADMIN/GERENCIA todas, el resto las de TODAS sus sedes, más las
      // que no tienen oficina declarada. Antes se pedían solo las de la sede
      // principal por nombre exacto: de 46 activas, a BOSA le salían 2, y las 17
      // sin oficina no le salían a nadie. Además esta lista trae el conteo de
      // contratados, sin el cual una vacante completa nunca se ocultaba.
      void this.refrescarVacantes();
    }
  }

  /** Petición de vacantes en curso: dos refrescos seguidos comparten la misma. */
  private vacantesEnVuelo: Promise<boolean> | null = null;

  /**
   * Vuelve a pedir las vacantes activas y reemplaza la lista.
   *
   * La lista se cargaba UNA vez al entrar y vivía mientras la pestaña siguiera
   * abierta, y en Selección la pestaña está abierta todo el día. Cuando alguien
   * inactivaba una vacante y publicaba otra en su lugar, quien ya estaba dentro
   * seguía remitiendo a la inactiva (27-oct: tres personas a la publicación
   * 1775 una hora después de inactivarla) y esas personas no aparecían en el
   * cumplimiento de la nueva. Por eso se refresca al abrir el desplegable y el
   * selector, y cuando ms-hr rechaza una remisión por vacante inactiva.
   *
   * La vacante que la persona ya tiene asignada se conserva aunque el backend
   * ya no la devuelva (inactiva o completa): el selector la sigue mostrando como
   * la actual, igual que antes; lo que no se ofrece es elegirla para otro.
   *
   * Devuelve false si no se pudo (se conserva la lista que había). El aviso
   * solo sale cuando no hay nada que mostrar: un refresco fallido con la lista
   * anterior en pantalla no es un error para el operador.
   */
  refrescarVacantes(): Promise<boolean> {
    if (this.vacantesEnVuelo) return this.vacantesEnVuelo;
    const vuelo = firstValueFrom(
      this.vacantesService.listarVacantes().pipe(takeUntilDestroyed(this.destroyRef)),
    )
      .then((vacantes: any) => {
        const frescas: PublicacionDTO[] = Array.isArray(vacantes) ? vacantes : [];
        const idActual = this.selectedVacanteId();
        const actual = idActual != null && idActual !== this.SIN_VACANTE
          && !frescas.some((v) => Number(v.id) === Number(idActual))
          ? this.vacantes().find((v) => Number(v.id) === Number(idActual))
          : undefined;
        this.vacantes.set(actual ? [...frescas, { ...actual, activo: false }] : frescas);
        return true;
      })
      .catch((err: any) => {
        // Sin este aviso, un backend caído se veía igual que "no hay
        // vacantes": el operador no sabía que era un error.
        console.warn('[help-information] No se pudieron cargar las vacantes:', err?.status, err?.error);
        if (!this.vacantes().length) {
          Swal.fire({
            icon: 'warning',
            title: 'No se pudieron cargar las vacantes',
            text: 'Revisa la conexión e intenta de nuevo. La vacante asignada puede no mostrarse hasta recargar.',
            toast: true,
            position: 'top-end',
            timer: 5000,
            showConfirmButton: false,
          });
        }
        return false;
      })
      .finally(() => { this.vacantesEnVuelo = null; });
    this.vacantesEnVuelo = vuelo;
    return vuelo;
  }

  /**
   * ms-hr rechazó la remisión porque la vacante ya está inactiva (409
   * VACANTE_INACTIVA): la lista que se ve está vieja. Se refresca y se vuelve
   * a la vacante que el proceso tenía guardada, para no dejar elegida una que
   * ya no se puede usar.
   */
  private siVacanteInactiva(err: any): void {
    if (err?.status !== 409 || err?.error?.error !== 'VACANTE_INACTIVA') return;
    void this.refrescarVacantes();
    const proceso = this.candidatoSeleccionado()?.entrevistas?.[0]?.proceso;
    if (proceso) this.patchProcesoSeleccionToForms(proceso, true);
  }

  /** Última cédula pintada en esta pestaña (para limpiar solo al cambiar). */
  private cedulaVista: string | null = null;
  /** Proceso vigente que pinta la pestaña (ver onInputsChanged). */
  private procesoVista: string | null = null;

  // ===== Handlers =====
  private onInputsChanged(candidato: any | null) {
    // Al cambiar de candidato, descartamos cualquier intención previa de limpiar.
    this.limpiarVacante.set(false);
    // Reseteamos el estado de "no pasó la prueba técnica"; se rehidrata desde el proceso.
    this.pasoPrueba.set(false);
    this.pasoPruebaAt.set(null);
    this.noPasoPrueba.set(false);
    this.noPasoPruebaAt.set(null);
    this.motivoNoPaso.set(null);

    // Al cambiar de PERSONA se limpia todo (formulario y vacante elegida): sin
    // esto, el candidato nuevo heredaba la vacante y los campos del anterior.
    // En recargas de la misma persona (tras guardar) NO se resetea, para no
    // pisar lo que el usuario tenga editado sin guardar.
    // Llave por TITULAR (tipo|número): CC y C.C/CE con el mismo número son
    // personas distintas y deben limpiar la pestaña igual que cualquier cambio.
    // `consultaSeq` entra en la llave: una consulta nueva del buscador re-
    // hidrata la pestaña completa; las recargas internas no pisan lo editado.
    const ced = candidato?.numero_documento
      ? `${String(candidato?.tipo_doc || 'CC').trim().toUpperCase()}|${String(candidato.numero_documento)}#${this.consultaSeq()}`
      : null;
    const cambioTitular = ced !== this.cedulaVista;
    this.cedulaVista = ced;
    // Proceso NUEVO de la misma persona (p.ej. tras "Dar de baja", que abre entrevista y
    // proceso en blanco): la remisión arranca vacía, como si nunca se hubiera contratado.
    // La recarga tras la baja es interna (no sube consultaSeq) y sin esto la pestaña seguía
    // con vacante, empresa, cargo y fechas del contrato anterior. Solo cuenta el paso de un
    // proceso a OTRO: el primero nace al remitir y limpiar ahí pisaría lo recién guardado.
    const procId = candidato?.entrevistas?.[0]?.proceso?.id;
    const proc = procId == null ? null : String(procId);
    const procesoNuevo = !cambioTitular && this.procesoVista != null && proc != null && proc !== this.procesoVista;
    if (cambioTitular || proc != null) this.procesoVista = proc;
    const cambioPersona = cambioTitular || procesoNuevo;
    if (cambioPersona) {
      this.autoRemision.cancelar();
      this.selectedVacanteId.set(null);
      this.vacanteSeleccionada.set(null);
      this.vacantesForm.reset({
        tipo: '', empresaUsuaria: '', cargo: '', area: '', fechaIngreso: '',
        salario: '', fechaPruebaEntrevista: '', horaPruebaEntrevista: '',
        direccionEmpresa: '', detalleCargo: '',
      }, { emitEvent: false });
    }

    if (candidato && candidato?.id) {
      const proceso = candidato.entrevistas?.[0]?.proceso;
      if (proceso) {
        this.patchProcesoSeleccionToForms(proceso, cambioPersona);
      }
      // Sin proceso no hay nada guardado que rehidratar: el reset de arriba ya
      // dejó la pestaña limpia. (El fallback anterior era código muerto: leía
      // proceso.publicacion cuando `proceso` ya se sabía falsy.)
    }

    // Preguntas al usuario: lo guardado en el contrato del proceso que escribe esta
    // pestaña. Como el resto de la remisión, el formulario solo se rellena al cambiar de
    // persona; en las recargas tras guardar solo se refresca lo que dice el servidor.
    const procesoGuardado = candidato?.entrevistas?.[0]?.proceso ?? null;
    const vacanteGuardada = procesoGuardado?.publicacion ?? procesoGuardado?.vacante ?? null;
    const guardadoPreguntas = {
      vacante: vacanteGuardada != null && Number.isFinite(Number(vacanteGuardada)) ? Number(vacanteGuardada) : null,
      contratado: procesoGuardado?.contratado === true,
    };
    const contratoGuardado = procesoGuardado?.contrato ?? null;
    if (cambioPersona) this.preguntas.cargar(contratoGuardado, guardadoPreguntas);
    else this.preguntas.actualizarGuardado(contratoGuardado, guardadoPreguntas);
    // El reset de arriba no emite: sin esto, el avance (que cierra Exámenes de
    // ingreso hasta tener la remisión completa) se quedaba con el de la persona anterior.
    this.publicarAvanceRemision();
  }

  /** Selector de vacantes: confirma si hace falta y, si se aplica, programa el guardado. */
  async cambiarVacanteDesdeSelector(id: number | string, selector: MatSelect): Promise<void> {
    if (await this.elegirVacante(id, selector)) this.autoRemision.programar();
  }

  /**
   * Cambio de vacante pedido por la persona (selector o diálogo). Con el proceso YA
   * contratado pide confirmación antes: cambiar la remisión de un contratado dejaba el
   * contrato mezclado sin que nadie se enterara —la obra de la vacante nueva y el centro de
   * costo, el carné y los documentos firmados de la anterior— (CC 1050456854, 2026-11-11:
   * contratado con FLORES DEL RÍO a las 16:08 y remitido a SAGARO a las 16:32). No lo
   * prohíbe: a veces hay que cambiar de finca después de contratar.
   *
   * @returns si el cambio se aplicó; si no, el selector vuelve a la vacante que tenía.
   */
  async elegirVacante(id: number | string, selector?: MatSelect): Promise<boolean> {
    if (!(await this.confirmarCambioTrasContratar(Number(id)))) {
      if (selector) selector.value = this.selectedVacanteId();
      return false;
    }
    this.onVacanteIdChange(id);
    return true;
  }

  private async confirmarCambioTrasContratar(nueva: number): Promise<boolean> {
    const proceso = this.candidatoSeleccionado()?.entrevistas?.[0]?.proceso;
    if (proceso?.contratado !== true) return true;
    const actual = this.selectedVacanteId();
    if (actual == null || Number(actual) === nueva) return true;
    const contrato = proceso?.contrato ?? {};
    const donde = [contrato.empresa_usuaria, contrato.carnet_centro_costo || contrato.centro_costo_obra]
      .map((x: unknown) => String(x ?? '').trim()).filter(Boolean).join(' · ');
    const quitar = nueva === this.SIN_VACANTE;
    const r = await Swal.fire({
      icon: 'warning',
      title: 'Esta persona ya está contratada',
      text: `Se contrató con ${donde || 'la remisión actual'}. `
        + (quitar
          ? 'Si quitas la vacante, el contrato y los documentos firmados siguen siendo de esa remisión.'
          : 'Si cambias la vacante, el contrato toma la obra de la nueva, pero el centro de costo, el carné '
            + 'y los documentos ya firmados siguen siendo de la anterior: tendrás que revisarlos y volver a firmar.'),
      showCancelButton: true,
      confirmButtonText: quitar ? 'Sí, quitar la vacante' : 'Sí, cambiar la vacante',
      cancelButtonText: 'No, dejarla',
      reverseButtons: true,
      focusCancel: true,
    });
    return r.isConfirmed;
  }

  onVacanteIdChange(id: number | string): void {
    const idNum = Number(id);

    // "Sin vacante": limpiar la selección y marcar la intención de quitar la
    // asignación. La persistencia ocurre al pulsar "Quitar vacante".
    if (idNum === this.SIN_VACANTE) {
      this.limpiarVacanteSeleccion();
      return;
    }

    this.limpiarVacante.set(false);
    // La anterior se busca por id y no con `vacanteSeleccionada`, que la
    // sincroniza un effect y todavía no se ha enterado del cambio.
    const list = this.vacantes();
    const idAnterior = this.selectedVacanteId();
    const anterior = idAnterior != null ? (list.find(x => Number(x.id) === Number(idAnterior)) ?? null) : null;
    this.selectedVacanteId.set(idNum);

    // Cuando el usuario elige del dropdown, rellenamos las fechas/salarios base de la vacante.
    const v = list.find(x => Number(x.id) === idNum);
    if (v) {
      this.patchVacanteToForm(v, anterior);
    }
  }

  /**
   * Limpia en la UI la vacante seleccionada y los campos de remisión, y marca la
   * intención de quitar la asignación. No toca el backend: eso ocurre al guardar
   * (guardarVacantes → limpiarVacanteEnBackend).
   */
  private limpiarVacanteSeleccion(): void {
    this.selectedVacanteId.set(null);
    this.vacanteSeleccionada.set(null);
    this.limpiarVacante.set(true);
    // Quitar la vacante también descarta el resultado de prueba técnica en la UI.
    this.pasoPrueba.set(false);
    this.pasoPruebaAt.set(null);
    this.noPasoPrueba.set(false);
    this.noPasoPruebaAt.set(null);
    this.motivoNoPaso.set(null);
    this.vacantesForm.reset(
      {
        tipo: '',
        empresaUsuaria: '',
        cargo: '',
        area: '',
        fechaIngreso: '',
        salario: '',
        fechaPruebaEntrevista: '',
        horaPruebaEntrevista: '',
        direccionEmpresa: '',
        detalleCargo: '',
      },
      { emitEvent: true }
    );
  }



  async guardarInfoPersonal(): Promise<void> {
    console.log('Guardando info personal...');
  }

  private norm(s: any): string {
    return this.utilService.normalizeText(s).toLowerCase();
  }

  private mapApiTipoToForm(apiVal: any): '' | 'Prueba técnica' | 'Autorización de ingreso' {
    const t = this.norm(apiVal);
    if (t === 'prueba' || t === 'prueba tecnica' || t === 'prueba_tecnica') return 'Prueba técnica';
    if (t.startsWith('contrat') || (t.includes('autorizacion') && t.includes('ingreso'))) return 'Autorización de ingreso';
    return '';
  }

  private patchVacanteToForm(v: PublicacionDTO, anterior: PublicacionDTO | null = null): void {
    const toDate = (yyyyMmDd: string | null) => yyyyMmDd ? new Date(`${yyyyMmDd}T00:00:00`) : null;
    const toTime = (hhmmss: string | null) => hhmmss ? hhmmss.slice(0, 5) : null;
    const salarioNum = v.salario && v.salario !== '0.00' ? Number(v.salario) : null;

    this.vacantesForm.patchValue({
      tipo: this.mapApiTipoToForm(v.prueba_ocontratacion),
      empresaUsuaria: v.empresa_usuaria_solicita ?? '',
      cargo: v.cargo ?? '',
      fechaIngreso: toDate(v.fechadeIngreso),
      salario: salarioNum,
      area: v.area ?? '',
      fechaPruebaEntrevista: toDate(v.fechadePruebatecnica),
      horaPruebaEntrevista: toTime(v.horade_pruebatecnica),
      // Una dirección escrita a mano o guardada en el proceso no queda pisada
      // por la de la publicación; la que venía de la vacante anterior, sí.
      direccionEmpresa: this.direccionAlElegirVacante(v, anterior),
      // Otra vacante trae otros detalles: el elegido antes ya no aplica.
      detalleCargo: this.detalleUnico(v)
    }, { emitEvent: true });
  }

  /** El detalle del cargo si la vacante declara uno solo; si no, vacío. */
  private detalleUnico(v: PublicacionDTO): string {
    const d = detallesDeVacante(v);
    return d.length === 1 ? d[0] : '';
  }

  private patchProcesoSeleccionToForms(p: any, cambioPersona = true): void {
    // El proceso solo persiste TRES campos de esta pestaña: `vacante_tipo`,
    // `vacante_salario` y `vacante_fecha_prueba` (más `publicacion`). La
    // versión anterior leía campos que NO existen en el modelo (`tipo`,
    // `cargo`, `fecha_prueba_entrevista`, `salario`…), así que cada recarga
    // VACIABA el formulario y el effect de la vacante lo rellenaba con los
    // defaults de la publicación: una fecha de prueba personalizada se veía
    // (y se re-guardaba) con el default de la vacante.
    const toDate = (raw?: string | null) => {
      const s = String(raw ?? '').slice(0, 10);
      return /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00`) : null;
    };

    // El re-parcheo del formulario y la limpieza de la vacante SOLO aplican al
    // cambiar de persona: en recargas silenciosas (guardar otra pestaña,
    // confirmar contacto) pisaban el tipo/fecha editados sin guardar y hasta
    // borraban la vacante recién elegida del dropdown.
    if (cambioPersona) {
      const patch: Record<string, unknown> = {};
      const tipoGuardado = this.mapApiTipoToForm(p?.vacante_tipo);
      if (tipoGuardado) patch['tipo'] = tipoGuardado;
      const fechaGuardada = toDate(p?.vacante_fecha_prueba);
      if (fechaGuardada) patch['fechaPruebaEntrevista'] = fechaGuardada;
      // `vacante_salario` es VARCHAR: además de "1750905" trae "0.00" y, en los
      // procesos migrados, la frase entera ("S.M.M.L.V $ 1.423.500 Un Millón…").
      // Con `Number()` esos salían NaN/0 y el campo quedaba vacío.
      const salarioGuardado = salarioAcordado(p?.vacante_salario);
      if (salarioGuardado != null) patch['salario'] = salarioGuardado;
      // La dirección SÍ se guarda en el proceso (V55): si hay una guardada
      // manda sobre la de la vacante, que es solo el punto de partida.
      if (p?.vacante_direccion != null && String(p.vacante_direccion).trim() !== '') {
        patch['direccionEmpresa'] = String(p.vacante_direccion);
      }
      if (p?.vacante_detalle_cargo != null && String(p.vacante_detalle_cargo).trim() !== '') {
        patch['detalleCargo'] = String(p.vacante_detalle_cargo);
      }
      // Los demás (empresa, cargo, área, hora) no se guardan en el proceso: los
      // completa el effect de la vacante SOLO donde estén vacíos.
      if (Object.keys(patch).length) this.vacantesForm.patchValue(patch, { emitEvent: true });
    }

    // Resultado de la prueba técnica registrado en el proceso: verdad del
    // servidor, se refleja siempre.
    this.pasoPrueba.set(!!p?.paso_prueba_tecnica);
    this.pasoPruebaAt.set(p?.paso_prueba_tecnica_at ?? null);
    this.noPasoPrueba.set(!!p?.no_paso_prueba_tecnica);
    this.noPasoPruebaAt.set(p?.no_paso_prueba_tecnica_at ?? null);
    this.motivoNoPaso.set(p?.motivo_no_paso_prueba_tecnica ?? null);

    // Vacante guardada en el proceso: sincronizar SIEMPRE que exista (tras
    // guardar esta pestaña, el id recién persistido debe reflejarse). La
    // LIMPIEZA solo al cambiar de persona: en recarga silenciosa, un proceso
    // aún sin publicacion no debe borrar la vacante que el usuario acaba de
    // elegir y no ha guardado.
    if (p?.publicacion != null) {
      this.selectedVacanteId.set(Number(p.publicacion));
    } else if (p?.vacante != null) {
      this.selectedVacanteId.set(Number(p.vacante));
    } else if (cambioPersona) {
      this.selectedVacanteId.set(null);
      this.vacanteSeleccionada.set(null);
    }
  }

  private toYMD(value: any): string | null {
    if (!value) return null;

    const d = value instanceof Date ? value : new Date(value);
    if (isNaN(d.getTime())) return null;

    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');

    return `${y}-${m}-${day}`;
  }


  /**
   * Guarda la remisión. `silencioso` es el guardado automático: sin cargador ni
   * avisos de éxito, lanza si falla y, si todavía falta la vacante o el tipo,
   * lo dice en el indicador en vez de abrir un aviso.
   */
  async guardarVacantes(opts: { silencioso?: boolean } = {}): Promise<void> {
    const silencioso = !!opts.silencioso;
    if (silencioso) {
      if (this.bloqueado()) return;
      if (this.limpiarVacante() && !this.vacanteSeleccionada()) {
        await this.limpiarVacanteEnBackend(true);
        return;
      }
      if (!this.vacanteSeleccionada()) throw new GuardadoIncompleto('Elija la vacante para guardar la remisión');
      if (!this.vacantesForm.get('tipo')?.value) throw new GuardadoIncompleto('Elija el tipo para guardar la remisión');
      if (!this.candidatoSeleccionado()?.numero_documento) return;
    }
    // Bloqueo: no se puede remitir si el candidato está EN ESPERA de vacante o NO APLICA.
    if (this.bloqueado()) {
      await Swal.fire({
        title: `Candidato ${this.motivoBloqueo()}`,
        text: 'No se puede asignar una vacante con la observación actual del evaluador.',
        icon: 'info',
        toast: true,
        position: 'top-end',
        showConfirmButton: false,
        timer: 3500,
        timerProgressBar: true,
      });
      return;
    }

    // Caso "Sin vacante": el operador quiere quitar la asignación actual.
    if (this.limpiarVacante() && !this.vacanteSeleccionada()) {
      await this.limpiarVacanteEnBackend();
      return;
    }

    // 1) Validaciones básicas
    const v = this.vacanteSeleccionada();
    if (!v) {
      await Swal.fire({
        title: 'Selecciona una vacante primero.',
        icon: 'info',
        toast: true,
        position: 'top-end',
        showConfirmButton: false,
        timer: 3000,
        timerProgressBar: true,
      });
      return;
    }

    const tipo = this.vacantesForm.get('tipo')?.value as string | null;
    if (!tipo) {
      await Swal.fire({
        title: 'Selecciona el tipo (Contratación inmediata o Prueba técnica).',
        icon: 'info',
        toast: true,
        position: 'top-end',
        showConfirmButton: false,
        timer: 3000,
        timerProgressBar: true,
      });
      return;
    }

    const numeroDocumento = this.candidatoSeleccionado()?.numero_documento;
    if (!numeroDocumento) {
      await Swal.fire({
        title: 'No hay número de documento del candidato.',
        icon: 'info',
        toast: true,
        position: 'top-end',
        showConfirmButton: false,
        timer: 3000,
        timerProgressBar: true,
      });
      return;
    }

    // 2) Salario (form > vacante). OJO: '' NO es nullish — un campo borrado (o
    // el patch de "Prueba técnica", que lo deja en '') se colaba tal cual y
    // pisaba el salario guardado sin caer al de la vacante.
    const salarioForm = this.vacantesForm.get('salario')?.value;
    const salarioVac = v.salario;
    const noVacio = (x: any) => x !== '' && x != null;
    const vacante_salario = noVacio(salarioForm) ? salarioForm : (noVacio(salarioVac) ? salarioVac : null);

    // `vacante_tipo` sale del TIPO ELEGIDO EN EL FORM — el mismo que decide las
    // banderas prueba_tecnica/autorizado. Tomarlo de la vacante producía
    // registros contradictorios cuando el operador cambiaba el select (guardaba
    // "Autorización de ingreso" con prueba_tecnica=true), y cualquier casing
    // distinto mandaba null y borraba lo ya guardado.
    const vacante_tipo =
      tipo === 'Prueba técnica' || tipo === 'Autorización de ingreso' ? tipo : null;

    // 3) Payload para /procesos/update-by-document
    const fechaPruebaControl = this.vacantesForm.get('fechaPruebaEntrevista')?.value;
    const vacanteFechaPrueba = this.toYMD(fechaPruebaControl);
    const detallePreguntas = this.preguntas.detalleContrato() as ProcesoUpdateByDocumentRequest['contrato_detalle'] | null;

    const payload: ProcesoUpdateByDocumentRequest = {
      numero_documento: numeroDocumento,
      publicacion: v.id,
      // Sin tipo elegido NO se manda la clave: un null explícito borra el valor
      // guardado en el proceso.
      ...(vacante_tipo ? { vacante_tipo } : {}),
      vacante_fecha_prueba: vacanteFechaPrueba, // <-- YA en YYYY-MM-DD o null
      // La dirección de la citación. Se capturaba, contaba para el avance del
      // paso y se imprimía en el formato… pero no se guardaba: al reabrir la
      // remisión el campo se rellenaba desde la vacante y lo corregido a mano
      // se perdía sin aviso. Se manda siempre —también vacía— para que borrarla
      // a propósito también quede guardado.
      vacante_direccion: (this.vacantesForm.get('direccionEmpresa')?.value ?? '').toString().trim(),
      // Detalle del cargo elegido (solo informativo). Se manda siempre para que
      // quitarlo también quede guardado.
      vacante_detalle_cargo: (this.vacantesForm.get('detalleCargo')?.value ?? '').toString().trim().slice(0, 255) || null,
      vacante_salario,
      ...(tipo === 'Prueba técnica' ? { prueba_tecnica: true } : {}),
      ...(tipo === 'Autorización de ingreso' ? { autorizado: true } : {}),
      // Preguntas al usuario (pago y seguro funerario) al contrato del mismo proceso.
      // ms-hr aplica este detalle DESPUÉS de soltar lo de la vacante anterior, así que
      // el importe del seguro del centro nuevo no se pierde al cambiar de vacante.
      ...(detallePreguntas ? { contrato_detalle: detallePreguntas } : {}),
    } as ProcesoUpdateByDocumentRequest;
    // Una tarjeta que el pool rechaza no viaja (ms-hr rechazaría la remisión entera):
    // el resto se guarda y el indicador dice qué falta.
    const errorTarjeta = this.preguntas.errorAsignacionTarjeta();


    // 4) Llamar al backend
    if (silencioso) {
      try {
        await firstValueFrom(this.gc.updateProcesoByDocumento(this.withOverride(payload), 'PATCH'));
      } catch (err: any) {
        this.siVacanteInactiva(err);
        throw err; // el indicador del autoguardado muestra el `detail` del backend
      }
      this.vacantesForm.markAsPristine();
      this.preguntas.form.markAsPristine();
      // El pipeline recarga: la vacante alimenta "Datos de obra" y las píldoras.
      this.guardado.emit();
      if (errorTarjeta) throw new GuardadoIncompleto(`La tarjeta no se guardó: ${errorTarjeta}`);
      return;
    }
    try {
      Swal.fire({
        title: 'Guardando...',
        allowOutsideClick: false,
        didOpen: () => Swal.showLoading(),
      });

      const res = await firstValueFrom(this.gc.updateProcesoByDocumento(this.withOverride(payload), 'PATCH'));

      // El pipeline debe recargar: la vacante recién asignada alimenta el
      // prellenado de "Datos de obra" en Contratación y las píldoras del header.
      this.guardado.emit();

      await Swal.fire({
        title: 'Proceso actualizado correctamente.',
        icon: 'success',
        toast: true,
        position: 'top-end',
        showConfirmButton: false,
        timer: 2500,
        timerProgressBar: true,
      });

      console.log('Proceso actualizado:', res?.proceso);
    } catch (err: any) {
      const msg = err?.error?.detail || err?.error?.message || 'No se pudo actualizar el proceso.';
      this.siVacanteInactiva(err);
      await Swal.fire({
        title: 'Error',
        text: msg,
        icon: 'error',
        confirmButtonText: 'OK',
      });
      console.error(err);
    } finally {
      Swal.close();
    }
  }

  /**
   * Quita la vacante asignada al candidato: limpia publicacion y los datos de
   * remisión (tipo, salario, fecha de prueba) y desmarca las banderas
   * prueba_tecnica / autorizado. El backend ya soporta publicacion=null.
   */
  private async limpiarVacanteEnBackend(silencioso = false): Promise<void> {
    const numeroDocumento = this.candidatoSeleccionado()?.numero_documento;
    if (!numeroDocumento) {
      if (silencioso) return;
      await Swal.fire({
        title: 'No hay número de documento del candidato.',
        icon: 'info',
        toast: true,
        position: 'top-end',
        showConfirmButton: false,
        timer: 3000,
        timerProgressBar: true,
      });
      return;
    }

    const confirm = await Swal.fire({
      title: '¿Quitar la vacante asignada?',
      text: 'Se limpiará la vacante y los datos de remisión de esta persona.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Sí, quitar',
      cancelButtonText: 'Cancelar',
    });
    if (!confirm.isConfirmed) {
      if (silencioso) {
        // Sin botón, "Sin vacante" ya limpió la pantalla: se vuelve a lo guardado.
        this.limpiarVacante.set(false);
        const proceso = this.candidatoSeleccionado()?.entrevistas?.[0]?.proceso;
        if (proceso) this.patchProcesoSeleccionToForms(proceso, true);
      }
      return;
    }

    const payload: ProcesoUpdateByDocumentRequest = {
      numero_documento: numeroDocumento,
      publicacion: null,
      vacante_tipo: null,
      vacante_salario: null,
      vacante_fecha_prueba: null,
      vacante_detalle_cargo: null,
      prueba_tecnica: false,
      autorizado: false,
    };

    if (silencioso) {
      await firstValueFrom(this.gc.updateProcesoByDocumento(this.withOverride(payload), 'PATCH'));
      this.limpiarVacante.set(false);
      this.guardado.emit();
      return;
    }

    try {
      Swal.fire({
        title: 'Quitando vacante...',
        allowOutsideClick: false,
        didOpen: () => Swal.showLoading(),
      });

      await firstValueFrom(this.gc.updateProcesoByDocumento(this.withOverride(payload), 'PATCH'));

      this.limpiarVacante.set(false);
      this.guardado.emit();

      await Swal.fire({
        title: 'Vacante quitada correctamente.',
        icon: 'success',
        toast: true,
        position: 'top-end',
        showConfirmButton: false,
        timer: 2500,
        timerProgressBar: true,
      });
    } catch (err: any) {
      const msg = err?.error?.detail || 'No se pudo quitar la vacante.';
      await Swal.fire({
        title: 'Error',
        text: msg,
        icon: 'error',
        confirmButtonText: 'OK',
      });
      console.error(err);
    } finally {
      Swal.close();
    }
  }

  /**
   * Marca que el candidato PASÓ la prueba técnica.
   *
   * No pide motivo: aprobar no hay que justificarlo. Es el resultado que abre
   * el paso de Exámenes de ingreso en el pipeline.
   *
   * Solo viaja `paso_prueba_tecnica`. El backend trata los tres resultados como
   * un trío EXCLUYENTE (`ProcesoPatch.resultadoPruebaTecnica`): basta con que
   * llegue una de las tres claves para que las otras dos —y sus motivos— se
   * apaguen. Por eso no hace falta mandar los `false` a mano.
   */
  async marcarPasoPrueba(): Promise<void> {
    if (this.bloqueado()) {
      await Swal.fire({
        title: `Candidato ${this.motivoBloqueo()}`,
        text: 'No se puede registrar el resultado de la prueba técnica con la observación actual.',
        icon: 'info',
        toast: true,
        position: 'top-end',
        showConfirmButton: false,
        timer: 3500,
        timerProgressBar: true,
      });
      return;
    }

    const numeroDocumento = this.candidatoSeleccionado()?.numero_documento;
    if (!numeroDocumento) {
      await Swal.fire({
        title: 'No hay número de documento del candidato.',
        icon: 'info',
        toast: true,
        position: 'top-end',
        showConfirmButton: false,
        timer: 3000,
        timerProgressBar: true,
      });
      return;
    }

    const confirm = await Swal.fire({
      title: '¿Pasó la prueba técnica?',
      text: 'Se registrará el resultado y quedará habilitado el paso de Exámenes de ingreso.',
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Sí, pasó',
      cancelButtonText: 'Cancelar',
    });
    if (!confirm.isConfirmed) return;

    const payload: ProcesoUpdateByDocumentRequest = {
      numero_documento: numeroDocumento,
      paso_prueba_tecnica: true,
    };

    try {
      Swal.fire({
        title: 'Guardando...',
        allowOutsideClick: false,
        didOpen: () => Swal.showLoading(),
      });

      const res = await firstValueFrom(this.gc.updateProcesoByDocumento(this.withOverride(payload), 'PATCH'));
      const proc: any = res?.proceso;

      this.pasoPrueba.set(true);
      this.pasoPruebaAt.set(proc?.paso_prueba_tecnica_at ?? new Date().toISOString());
      // El trío es excluyente: al pasar, "no pasó" deja de estar registrado.
      this.noPasoPrueba.set(false);
      this.noPasoPruebaAt.set(null);
      this.motivoNoPaso.set(null);
      this.guardado.emit();

      await Swal.fire({
        title: 'Resultado registrado: pasó la prueba técnica.',
        icon: 'success',
        toast: true,
        position: 'top-end',
        showConfirmButton: false,
        timer: 2500,
        timerProgressBar: true,
      });
    } catch (err: any) {
      const msg = err?.error?.detail || 'No se pudo registrar el resultado.';
      await Swal.fire({ title: 'Error', text: msg, icon: 'error', confirmButtonText: 'OK' });
      console.error(err);
    } finally {
      Swal.close();
    }
  }

  /**
   * Marca que el candidato NO pasó la prueba técnica: pide el motivo y persiste
   * el resultado (con fecha sellada por el backend). Si ya estaba marcado,
   * permite editar el motivo.
   */
  async marcarNoPasoPrueba(): Promise<void> {
    if (this.bloqueado()) {
      await Swal.fire({
        title: `Candidato ${this.motivoBloqueo()}`,
        text: 'No se puede registrar el resultado de la prueba técnica con la observación actual.',
        icon: 'info',
        toast: true,
        position: 'top-end',
        showConfirmButton: false,
        timer: 3500,
        timerProgressBar: true,
      });
      return;
    }

    const numeroDocumento = this.candidatoSeleccionado()?.numero_documento;
    if (!numeroDocumento) {
      await Swal.fire({
        title: 'No hay número de documento del candidato.',
        icon: 'info',
        toast: true,
        position: 'top-end',
        showConfirmButton: false,
        timer: 3000,
        timerProgressBar: true,
      });
      return;
    }

    const { value: motivo, isConfirmed } = await Swal.fire({
      title: 'No pasó la prueba técnica',
      input: 'textarea',
      inputLabel: 'Motivo por el que no pasó la prueba técnica',
      inputValue: this.motivoNoPaso() ?? '',
      inputPlaceholder: 'Describe el motivo…',
      inputAttributes: { maxlength: '500', 'aria-label': 'Motivo no pasó prueba técnica' },
      inputValidator: (val: any) => {
        const t = String(val ?? '').trim();
        if (!t) return 'El motivo es obligatorio.';
        if (t.length < 5) return 'Amplía un poco más el motivo (mínimo 5 caracteres).';
        return null;
      },
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Guardar',
      cancelButtonText: 'Cancelar',
      allowOutsideClick: () => !Swal.isLoading(),
    });

    if (!isConfirmed) return;
    const motivoText = String(motivo ?? '').trim();

    const payload: ProcesoUpdateByDocumentRequest = {
      numero_documento: numeroDocumento,
      no_paso_prueba_tecnica: true,
      motivo_no_paso_prueba_tecnica: motivoText,
    };

    try {
      Swal.fire({
        title: 'Guardando...',
        allowOutsideClick: false,
        didOpen: () => Swal.showLoading(),
      });

      const res = await firstValueFrom(this.gc.updateProcesoByDocumento(this.withOverride(payload), 'PATCH'));
      const proc: any = res?.proceso;

      this.noPasoPrueba.set(true);
      this.noPasoPruebaAt.set(proc?.no_paso_prueba_tecnica_at ?? new Date().toISOString());
      this.motivoNoPaso.set(proc?.motivo_no_paso_prueba_tecnica ?? motivoText);
      // Trío excluyente: el backend ya apagó "pasó"; la pantalla lo acompaña.
      this.pasoPrueba.set(false);
      this.pasoPruebaAt.set(null);
      this.guardado.emit();

      await Swal.fire({
        title: 'Resultado registrado: no pasó la prueba técnica.',
        icon: 'success',
        toast: true,
        position: 'top-end',
        showConfirmButton: false,
        timer: 2500,
        timerProgressBar: true,
      });
    } catch (err: any) {
      const msg = err?.error?.detail || 'No se pudo registrar el resultado.';
      await Swal.fire({ title: 'Error', text: msg, icon: 'error', confirmButtonText: 'OK' });
      console.error(err);
    } finally {
      Swal.close();
    }
  }

  /**
   * Quita el resultado registrado de la prueba técnica (pasó o no pasó), con su
   * fecha y su motivo. Mandar una sola clave del trío en `false` deja las tres
   * apagadas en el backend.
   */
  async quitarResultadoPrueba(): Promise<void> {
    if (this.bloqueado()) return;

    const numeroDocumento = this.candidatoSeleccionado()?.numero_documento;
    if (!numeroDocumento) return;

    const confirm = await Swal.fire({
      title: '¿Quitar el resultado de la prueba técnica?',
      text: 'Se eliminará el resultado y el motivo registrados para la prueba técnica.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Sí, quitar',
      cancelButtonText: 'Cancelar',
    });
    if (!confirm.isConfirmed) return;

    const payload: ProcesoUpdateByDocumentRequest = {
      numero_documento: numeroDocumento,
      paso_prueba_tecnica: false,
      no_paso_prueba_tecnica: false,
    };

    try {
      Swal.fire({
        title: 'Quitando...',
        allowOutsideClick: false,
        didOpen: () => Swal.showLoading(),
      });

      await firstValueFrom(this.gc.updateProcesoByDocumento(this.withOverride(payload), 'PATCH'));

      this.pasoPrueba.set(false);
      this.pasoPruebaAt.set(null);
      this.noPasoPrueba.set(false);
      this.noPasoPruebaAt.set(null);
      this.motivoNoPaso.set(null);
      this.guardado.emit();

      await Swal.fire({
        title: 'Resultado quitado.',
        icon: 'success',
        toast: true,
        position: 'top-end',
        showConfirmButton: false,
        timer: 2200,
        timerProgressBar: true,
      });
    } catch (err: any) {
      const msg = err?.error?.detail || 'No se pudo quitar la marca.';
      await Swal.fire({ title: 'Error', text: msg, icon: 'error', confirmButtonText: 'OK' });
      console.error(err);
    } finally {
      Swal.close();
    }
  }

  // ── Wrapper para usar en el template con argumento ──
  totalRequeridaOf(v: any): number {
    return Number(v?.personas_solicitadas) || 0;
  }

  // ── KPIs granulares ──
  private ce(v: any): any { return v?.conteo_estados || {}; }
  entrev(v: any): number { return this.ce(v).entrevistado || 0; }
  prue(v: any): number { return this.ce(v).prueba_tecnica || 0; }
  auto(v: any): number { return this.ce(v).autorizado || 0; }
  exm(v: any): number { return this.ce(v).examenes_medicos || 0; }
  firm(v: any): number { return this.ce(v).contratado || 0; }

  falt(v: any): number {
    return Math.max(0, this.totalRequeridaOf(v) - this.firm(v));
  }
  oficinasResumen(ofs: any[]): string {
    if (!Array.isArray(ofs) || !ofs.length) return 'Sin oficina';
    // La lista general trae la oficina sin el cupo por oficina: sin ese dato se
    // pinta solo el nombre en vez de un "(0)" que parecería real.
    return ofs.map(o => o?.numeroDeGenteRequerida != null
      ? `${o?.nombre ?? 'Oficina'} (${this.toInt(o.numeroDeGenteRequerida)})`
      : `${o?.nombre ?? 'Oficina'}`).join(', ');
  }

  /** "Creada 2026-09-12 · hace 4 días": para ubicar la vacante por su fecha. */
  fechaCreacion(v: any): string {
    const f = this.formatShortDate(v?.fecha_publicado);
    if (f === '—') return 'Sin fecha de creación';
    const dias = this.diasDesde(v?.fecha_publicado);
    const hace = dias === null ? '' : dias === 0 ? ' · hoy' : dias === 1 ? ' · hace 1 día' : ` · hace ${dias} días`;
    return `Creada ${f}${hace}`;
  }
  /** "Ingreso aaaa-mm-dd" de la vacante: la fecha de ingreso que llevará la remisión. */
  fechaIngresoVacante(v: any): string {
    const f = this.formatShortDate(v?.fechadeIngreso);
    return f === '—' ? 'Sin fecha de ingreso' : `Ingreso ${f}`;
  }
  formatShortDate(d: any): string {
    if (!d) return '—';

    // Si viene como 'YYYY-MM-DD', parsea a local agregando T00:00:00
    const date = (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d))
      ? new Date(d + 'T00:00:00')  // ← local
      : new Date(d);

    if (isNaN(date.getTime())) return '—';

    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }


  // ── Handler que el template invoca ──
  onTipoChange(tipo: string): void {
    if (tipo === 'Autorización de ingreso') {
      this.vacantesForm.patchValue({
        area: '',
        fechaPruebaEntrevista: '',
        horaPruebaEntrevista: '',
        direccionEmpresa: ''
      });
    } else if (tipo === 'Prueba técnica') {
      this.vacantesForm.patchValue({
        fechaIngreso: '',
        salario: ''
      });
    }
  }

  // ===== Utilidades varias =====
  private toInt(v: unknown): number {
    if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
    if (typeof v === 'string') { const m = v.match(/-?\d+/); return m ? parseInt(m[0], 10) : 0; }
    return 0;
  }
  // ───────── Remisión para entrevista / prueba técnica ─────────
  /**
   * Abre el formato de remisión con todo lo que ya se sabe de la vacante y del
   * candidato. Lo que el sistema no guarda (a quién preguntar en la empresa, el
   * consecutivo del formato) se completa en el diálogo.
   */
  generarRemision(): void {
    const cand: any = this.candidatoSeleccionado() ?? {};
    const v: any = this.vacanteSeleccionada() ?? {};
    const f = this.vacantesForm.value as any;

    const exp = cand?.experiencia_resumen ?? {};
    const anios = exp?.anios_experiencia;

    // Pedido #12: si la vacante declara detalles del cargo, no se imprime sin él.
    const cargoEspecifico = String(f.detalleCargo ?? '').trim();
    const cargoEspecificoObligatorio = this.detallesCargoVacante().length > 0;
    if (cargoEspecificoObligatorio && !cargoEspecifico) {
      this.vacantesForm.get('detalleCargo')?.markAsTouched();
      Swal.fire({
        icon: 'info',
        title: 'Falta el cargo específico',
        text: 'La vacante tiene detalles del cargo: elige o escribe el cargo específico antes de generar la remisión.',
        toast: true,
        position: 'top-end',
        timer: 5000,
        timerProgressBar: true,
        showConfirmButton: false,
      });
      return;
    }

    const t = this.temporalDeVacante(v);
    const data: RemisionDialogData = {
      temporal: t.temporal,
      fecha: this.hoyDDMMAAAA(),
      empresaUsuaria: f.empresaUsuaria || v.empresa_usuaria_solicita || '',
      cargo: f.cargo || v.cargo || '',
      cargoEspecifico,
      cargoEspecificoObligatorio,
      experienciaSector: exp?.tiene_experiencia === true ? 'SI'
        : exp?.tiene_experiencia === false ? 'NO' : '',
      tiempoExperiencia: anios != null ? anios + ' año(s)' : (exp?.area_experiencia || ''),
      nombreCandidato: [cand.primer_nombre, cand.segundo_nombre, cand.primer_apellido, cand.segundo_apellido]
        .map((x: any) => String(x ?? '').trim()).filter(Boolean).join(' '),
      cedula: String(cand.numero_documento ?? ''),
      // Área, preguntar por y quién firma van VACÍOS a propósito: se llenan a
      // mano sobre el formato impreso.
      area: '',
      dia: this.aDDMMAAAA(f.fechaPruebaEntrevista) || this.aDDMMAAAA(v.fechadePruebatecnica),
      hora: f.horaPruebaEntrevista || v.horade_pruebatecnica || '',
      preguntarPor: '',
      direccionEmpresa: f.direccionEmpresa || v.direccion || '',
      gestionHumana: '',
      consecutivo: this.codigoContratoDe(cand),
    };

    // El ancho va acá y no en el componente: el default de MatDialog es
    // maxWidth 80vw, y el diálogo se pintaba a 760px dentro de un panel más
    // angosto → contenido cortado por la derecha y el botón "Generar remisión"
    // fuera de pantalla.
    this.dialog.open<RemisionDialogComponent, RemisionDialogData, boolean>(
      RemisionDialogComponent,
      { data, autoFocus: 'dialog', width: 'min(760px, 94vw)', maxWidth: '94vw' },
    );

    // La temporal decide el membrete y el código de calidad del formato: si
    // salió por descarte, el operador tiene que saberlo ANTES de imprimir.
    if (t.porDefecto) {
      Swal.fire({
        icon: 'warning',
        title: 'Temporal no definida en la vacante',
        text: 'Se preseleccionó Apoyo Laboral TS por defecto. Verifica la temporal en el diálogo antes de generar la remisión.',
        toast: true,
        position: 'top-end',
        timer: 6000,
        timerProgressBar: true,
        showConfirmButton: false,
      });
    }
  }

  /**
   * Apoyo / Tu Alianza. Manda `Publicacion.temporal`, que en prod solo toma dos
   * valores ('TU ALIANZA SAS' / 'APOYO LABORAL SAS'); la empresa usuaria queda
   * de respaldo por si la vacante vieja no lo trae. `porDefecto` marca cuando
   * ninguna de las dos dio señal y 'apoyo' salió por descarte (hay que avisar:
   * la temporal define el membrete de un formato de calidad impreso).
   */
  private temporalDeVacante(v: any): { temporal: TemporalRemision; porDefecto: boolean } {
    const temporal = String(v?.temporal ?? '').toUpperCase();
    if (temporal.includes('ALIANZA')) return { temporal: 'alianza', porDefecto: false };
    if (temporal.includes('APOYO')) return { temporal: 'apoyo', porDefecto: false };
    const empresa = String(v?.empresa_usuaria_solicita ?? '').toUpperCase();
    if (empresa.includes('ALIANZA')) return { temporal: 'alianza', porDefecto: false };
    return { temporal: 'apoyo', porDefecto: !empresa.includes('APOYO') };
  }

  /**
   * El número del recuadro del formato es el código de contrato. Se busca en el
   * proceso que TIENE el contrato, no en la primera entrevista: si la persona
   * volvió y se le abrió un turno nuevo, el contrato vive en la anterior. Tras una baja es
   * el del contrato nuevo: el código del contrato retirado no se vuelve a imprimir.
   */
  private codigoContratoDe(cand: any): string {
    const proc = procesoContratoEnCurso(cand);
    return String(proc?.contrato?.codigo_contrato ?? proc?.contrato_codigo ?? '').trim();
  }

  private hoyDDMMAAAA(): string {
    const d = new Date();
    const p2 = (n: number) => String(n).padStart(2, '0');
    return p2(d.getDate()) + '/' + p2(d.getMonth() + 1) + '/' + d.getFullYear();
  }

  /** Acepta ISO (yyyy-mm-dd) o Date y devuelve dd/mm/aaaa. */
  private aDDMMAAAA(v: any): string {
    if (!v) return '';
    let iso: string;
    try {
      iso = typeof v === 'string' ? v : new Date(v).toISOString();
    } catch {
      return '';
    }
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
    return m ? m[3] + '/' + m[2] + '/' + m[1] : String(v);
  }
}
