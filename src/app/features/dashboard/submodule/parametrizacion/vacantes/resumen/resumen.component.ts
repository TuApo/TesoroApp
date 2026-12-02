import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatTabsModule } from '@angular/material/tabs';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBarModule } from '@angular/material/snack-bar';
import { MatDialogModule } from '@angular/material/dialog';

import { SharedModule } from '@/app/shared/shared.module';
import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { SmartSelectComponent } from '@/app/features/dashboard/submodule/vacancies/components/smart-select/smart-select.component';
import {
  CargoArea, CentroOpcion, EmpresaVacante, EsquemaLabor, OrigenCasino,
  ParametrizacionVacantesService, ResumenCadena, ResumenGrupoCentro, ResumenPagoCentro,
} from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { Temporal, TemporalesService } from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/temporales.service';
import { PaginaParametrizacionComponent } from '../../compartido/pagina-parametrizacion.component';
import {
  FiltrosCentroJerarquicos, OpcionFiltroCentro, OpcionFiltroEmpresa, OpcionFiltroTemporal,
} from '../compartido-vac/filtros-centro-jerarquicos';
import { AyudanteParametrizacion, RAIZ_PARAMETRIZACION } from '../compartido-vac/vacantes-comun';

/**
 * Fila del resumen de pago y casino en la tabla estándar: una por grupo de pago
 * del centro, o una sola (sin grupo) si el centro no tiene ninguno.
 */
export interface FilaResumenPago {
  c: ResumenPagoCentro;
  g: ResumenGrupoCentro | null;
}

/**
 * Un eslabón de la cadena de configuración. En la pantalla vieja cada eslabón llevaba
 * `tab` (índice de pestaña cableado); ahora lleva la RUTA de su nieto y la clave de pestaña.
 */
export interface PasoCadena {
  n: number;
  titulo: string;
  detalle: string;
  /** Cuántas filas hay hoy. null mientras carga. */
  conteo: number | null;
  /** Ruta absoluta del nieto que lo administra. */
  ruta: string;
  /** `?pestana=` dentro del nieto, si tiene varias. */
  pestana?: string;
  /** Bloquea la cadena: sin esto no se puede seguir. */
  critico: boolean;
}

const R = RAIZ_PARAMETRIZACION;

/**
 * /dashboard/parametrizacion/vacantes/resumen — «Cadena de configuración».
 *
 * Extraído de la primera pestaña de users/pages/parametrizacion-vacantes. Los eslabones
 * navegan por routerLink al nieto que los administra (ya no por índice de pestaña) y la
 * sección «Grupos de pago, fechas de pago y casino» sigue aquí, con sus filtros encadenados.
 */
@Component({
  selector: 'app-param-vac-resumen',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SharedModule, MatTabsModule, MatIconModule, MatButtonModule, MatTooltipModule,
    MatProgressSpinnerModule, MatSnackBarModule, MatDialogModule, RouterLink,
    SmartSelectComponent, PaginaParametrizacionComponent, ...TABLA_ESTANDAR,
  ],
  templateUrl: './resumen.component.html',
  styleUrls: ['../compartido-vac/vacantes-comun.css', './resumen.component.css'],
})
export class ResumenComponent implements OnInit {
  private svc = inject(ParametrizacionVacantesService);
  private temporalesSvc = inject(TemporalesService);
  private ay = new AyudanteParametrizacion();

  temporales = signal<Temporal[]>([]);
  empresas = signal<EmpresaVacante[]>([]);
  opcionesCentro = signal<CentroOpcion[]>([]);

  /**
   * Conteos de la cadena. Vienen SIEMPRE del backend: derivarlos de las listas ya
   * cargadas daba números falsos (ver comentario original en la pantalla vieja).
   */
  resumen = signal<ResumenCadena | null>(null);

  /** Para los avisos de cabecera de la vieja (se pintaban en todas las pestañas). */
  esquemas = signal<EsquemaLabor[]>([]);
  cargoAreas = signal<CargoArea[]>([]);

  /** Cuántos mapeos legacy siguen sin enlazar con tabla_cargos. */
  sinConciliar = computed(() => this.cargoAreas().filter(c => !c.conciliado).length);
  /** Esquemas declarados pero todavía sin ninguna regla (HMVE / JARDINES). */
  esquemasVacios = computed(() => this.esquemas().filter(e => !e.reglas_activas));
  codigosEsquemasVacios = computed(() => this.esquemasVacios().map(e => e.codigo).join(', '));

  readonly rutaLabor = `${R}/vacantes/labor`;

  /**
   * Los 9 eslabones en el orden en que hay que configurarlos. El orden IMPORTA: sin
   * temporal no hay empresa usuaria útil, sin centro de costo no hay configuración de
   * puesto, y sin esa configuración el resolutor de labor no puede responder nada.
   */
  cadena = computed<PasoCadena[]>(() => {
    const r = this.resumen();
    // null = todavía no llegó el resumen. Se propaga como null para que la tarjeta diga
    // «sin dato» en vez de «vacío», que sería afirmar algo que no sabemos.
    const n = (v: number | undefined) => (r ? v ?? 0 : null);
    return [
      { n: 1, titulo: 'Temporal', critico: true,
        ruta: `${R}/organizacion/temporales`,
        detalle: 'Quien contrata: Apoyo Laboral, Tu Alianza…',
        conteo: this.temporales().length },
      { n: 2, titulo: 'Empresa usuaria', critico: true,
        ruta: `${R}/organizacion/empresas`,
        detalle: 'Solo las habilitadas para vacantes; el maestro global tiene más.',
        conteo: n(r?.empresas_habilitadas) },
      { n: 3, titulo: 'Centro de costo', critico: true,
        ruta: `${R}/vacantes/centros`, pestana: 'habilitados',
        detalle: 'Solo los habilitados para vacantes, en todas las empresas.',
        conteo: n(r?.centros_habilitados) },
      { n: 4, titulo: 'Cargo', critico: true,
        ruta: `${R}/cargos/catalogo`, pestana: 'habilitados',
        detalle: 'Solo los habilitados para vacantes; el maestro global tiene más.',
        conteo: n(r?.cargos_habilitados) },
      // `critico: false` a propósito: un catálogo de perfiles vacío NO impide resolver
      // la labor ni publicar —el formulario cae a su lista de respaldo—, así que no
      // debe salir como «siguiente paso» por delante de un eslabón que sí bloquea.
      { n: 5, titulo: 'Producto finca', critico: false,
        ruta: `${R}/vacantes/beneficios`, pestana: 'producto-finca',
        detalle: 'Rosa, Clavel… llena el campo «Producto finca» del formulario (opcional). No interviene en la labor.',
        conteo: n(r?.perfiles_vacante_activos) },
      { n: 6, titulo: 'Área operativa', critico: true,
        ruta: `${R}/vacantes/labor`, pestana: 'areas',
        detalle: 'CU, PO, AD… el vocabulario con el que se resuelve la labor.',
        conteo: n(r?.areas_activas) },
      { n: 7, titulo: 'Esquema de labor', critico: true,
        ruta: `${R}/vacantes/labor`, pestana: 'esquemas',
        detalle: 'Qué juego de reglas aplica y cómo resuelve.',
        conteo: n(r?.esquemas_activos) },
      { n: 8, titulo: 'Reglas de labor', critico: true,
        ruta: `${R}/vacantes/labor`, pestana: 'reglas',
        detalle: 'mes (+ área / rango de días) → texto de la labor.',
        conteo: n(r?.reglas_activas) },
      { n: 9, titulo: 'Configuración centro + cargo', critico: true,
        ruta: `${R}/vacantes/centros`, pestana: 'cargos',
        detalle: 'Las combinaciones AUTORIZADAS. Sin esto el resolutor no responde.',
        conteo: n(r?.configuraciones_activas) },
    ];
  });

  /** El primer eslabón vacío: es donde el usuario tiene que actuar ahora. */
  primerPasoVacio = computed(() => this.cadena().find(p => p.critico && p.conteo === 0) ?? null);

  /** queryParams del routerLink de un eslabón. */
  paramsPaso(p: PasoCadena): Record<string, string> | null {
    return p.pestana ? { pestana: p.pestana } : null;
  }

  // ── Resumen de pago y casino (sección de la cadena) ──────────────────────

  resumenPago = signal<ResumenPagoCentro[]>([]);
  cargandoResumenPago = signal(false);

  /** De dónde salió el casino de cada grupo. El enum crudo no dice nada al usuario. */
  readonly origenCasinoTxt: Record<OrigenCasino, string> = {
    CENTRO_GRUPO: 'Centro + grupo',
    GRUPO: 'Por defecto del grupo',
    CENTRO: 'Todo el centro',
  };

  /** Listas normalizadas que alimentan los tres filtros. */
  opcionesTemporalFiltro = computed<OpcionFiltroTemporal[]>(() =>
    this.temporales()
      .filter(t => t.id != null)
      .map(t => ({ id: t.id!, nombre: t.nombre_display }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')));

  opcionesEmpresaFiltro = computed<OpcionFiltroEmpresa[]>(() =>
    this.empresas()
      .map(e => ({
        ref: e.empresa_usuaria_ref,
        nombre: e.nombre ?? e.nombre_excel ?? `Empresa ${e.empresa_usuaria_ref}`,
        temporalRef: e.temporal_config_ref ?? null,
      }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')));

  /** ref de empresa -> su temporal y su nombre, para colgar de ahí los centros. */
  private empresaPorRef = computed(() => {
    const m = new Map<number, OpcionFiltroEmpresa>();
    for (const e of this.opcionesEmpresaFiltro()) if (e.ref != null) m.set(e.ref, e);
    return m;
  });

  opcionesCentroFiltro = computed<OpcionFiltroCentro[]>(() => {
    const empresas = this.empresaPorRef();
    return this.opcionesCentro().map(c => ({
      id: c.id,
      etiqueta: c.etiqueta,
      empresaRef: c.empresa_usuaria_ref,
      temporalRef: c.empresa_usuaria_ref == null ? null : empresas.get(c.empresa_usuaria_ref)?.temporalRef ?? null,
    }));
  });

  /** Cadena de configuración: los tres son FILTROS de la tabla. */
  filtrosCadena = new FiltrosCentroJerarquicos(
    () => this.opcionesTemporalFiltro(), () => this.opcionesEmpresaFiltro(),
    () => this.opcionesCentroFiltro(), true);

  valorTemporalFiltro = (t: OpcionFiltroTemporal) => t.id;
  etiquetaTemporalFiltro = (t: OpcionFiltroTemporal) => t.nombre;
  valorEmpresaFiltro = (e: OpcionFiltroEmpresa) => e.ref;
  etiquetaEmpresaFiltro = (e: OpcionFiltroEmpresa) => e.nombre;
  valorCentroFiltro = (c: OpcionFiltroCentro) => c.id;
  etiquetaCentroFiltro = (c: OpcionFiltroCentro) => c.etiqueta;
  /** Lo que distingue dos fincas homónimas es su empresa. */
  detalleCentroFiltro = (c: OpcionFiltroCentro) =>
    c.empresaRef == null ? null : this.empresaPorRef().get(c.empresaRef)?.nombre ?? null;

  resumenPagoFiltrado = computed(() => {
    const tmp = this.filtrosCadena.temporal();
    const emp = this.filtrosCadena.empresa();
    const cen = this.filtrosCadena.centro();
    return this.resumenPago().filter(c =>
      (tmp === null || c.temporal_config_ref === tmp)
      && (emp === null || c.empresa_usuaria_ref === emp)
      && (cen === null || c.centro_costo_id === cen));
  });

  /** Rojo: al centro le falta algo. Ámbar: su calendario ya venció. */
  centrosPagoIncompletos = computed(() =>
    this.resumenPagoFiltrado().filter(c => c.sin_grupos || c.sin_casino).length);
  centrosPagoVencidos = computed(() =>
    this.resumenPagoFiltrado().filter(c => c.calendario_vencido).length);

  /**
   * El resumen en filas planas para la tabla estándar: una por grupo de pago. El
   * centro se repite en cada fila para que ordenar o filtrar no deje grupos
   * huérfanos de su centro.
   */
  filasResumenPago = computed<FilaResumenPago[]>(() =>
    this.resumenPagoFiltrado().flatMap((c): FilaResumenPago[] =>
      c.grupos.length ? c.grupos.map(g => ({ c, g })) : [{ c, g: null }]));

  readonly columnasResumenPago: ColumnaTabla<FilaResumenPago>[] = [
    { id: 'centro', header: 'Centro', tarjeta: 'titulo', minAncho: '240px',
      valor: (f) => f.c.finca || ('Centro ' + f.c.centro_costo_id) },
    { id: 'grupo', header: 'Grupo de pago', tarjeta: 'subtitulo', minAncho: '180px',
      valor: (f) => (f.g ? `${f.g.numero} · ${f.g.nombre}` : 'Sin grupos de pago') },
    { id: 'calendario', header: 'Calendario', tarjeta: 'cuerpo',
      valor: (f) => (f.g ? f.g.calendario_codigo || 'Sin calendario' : '') },
    { id: 'casino', header: 'Casino', tarjeta: 'cuerpo',
      valor: (f) => (f.g ? f.g.politica_casino_codigo || 'Sin casino' : '') },
    { id: 'origen', header: 'Origen', prioridad: 2, tarjeta: 'meta',
      valor: (f) => (f.g?.casino_origen ? this.origenCasinoTxt[f.g.casino_origen] : ''),
      formato: (f) => (f.g?.casino_origen ? this.origenCasinoTxt[f.g.casino_origen] : '—') },
  ];

  /** Rojo si le falta algo (gana al aviso); ámbar si el calendario venció. */
  readonly claseFilaResumenPago = (f: FilaResumenPago): string => {
    if (!f.g || !f.g.politica_casino_id || !!f.g.casino_error) return 'te-fila--peligro';
    if (f.g.calendario_estado === 'VENCIDO') return 'te-fila--alerta';
    return '';
  };
  readonly idFilaResumenPago = (f: FilaResumenPago) => `${f.c.centro_costo_id}-${f.g?.grupo_pago_id ?? 'x'}`;

  /** Antes `irACentroPago` / `irACentroCasino` cambiaban a las pestañas 17/18; ahora es ruta. */
  readonly rutaPagoCasino = `${R}/vacantes/pago-casino`;
  paramsCentroPago(c: ResumenPagoCentro) { return { pestana: 'centro-pago', centro: c.centro_costo_id }; }
  paramsCentroCasino(c: ResumenPagoCentro) { return { pestana: 'centro-casino', centro: c.centro_costo_id }; }

  // ── Carga ─────────────────────────────────────────────────────────────────

  ngOnInit(): void {
    this.cargarTodo();
  }

  cargarTodo(): void {
    this.cargarTemporales();
    this.cargarEmpresas();
    this.cargarOpcionesCentro();
    this.cargarResumen();
    this.cargarResumenPago();
    this.cargarAvisos();
  }

  cargarTemporales(): void {
    this.temporalesSvc.listar(false).subscribe({
      next: r => this.temporales.set(r ?? []),
      error: e => this.ay.error('No se pudieron cargar las temporales', e),
    });
  }

  cargarEmpresas(): void {
    this.svc.listarEmpresas().subscribe({
      next: r => this.empresas.set(r ?? []),
      error: e => this.ay.error('No se pudieron cargar las empresas habilitadas', e),
    });
  }

  cargarOpcionesCentro(): void {
    this.svc.opcionesCentro().subscribe({
      next: r => this.opcionesCentro.set(r ?? []),
      error: e => this.ay.error('No se pudieron cargar los centros de costo', e),
    });
  }

  /** Conteos de la cadena, de una sola llamada al backend. */
  cargarResumen(): void {
    this.svc.resumenCadena().subscribe({
      next: r => this.resumen.set(r),
      error: e => this.ay.error('No se pudo cargar el resumen de la cadena', e),
    });
  }

  cargarResumenPago(): void {
    this.cargandoResumenPago.set(true);
    this.svc.resumenPagoCentros().subscribe({
      next: r => { this.resumenPago.set(r ?? []); this.cargandoResumenPago.set(false); },
      error: e => {
        this.cargandoResumenPago.set(false);
        this.ay.error('No se pudo cargar el resumen de pago y casino', e);
      },
    });
  }

  /** Los dos avisos de cabecera de la vieja: mapeos sin conciliar y esquemas sin reglas. */
  cargarAvisos(): void {
    this.svc.listarEsquemas(undefined, false).subscribe({
      next: r => this.esquemas.set(r ?? []),
      error: e => this.ay.error('No se pudieron cargar los esquemas de labor', e),
    });
    this.svc.listarCargoAreas({ incluirInactivos: false }).subscribe({
      next: r => this.cargoAreas.set(r ?? []),
      error: e => this.ay.error('No se pudieron cargar los mapeos cargo/área', e),
    });
  }

  filtrarCadena(nivel: 'temporal' | 'empresa' | 'centro', valor: number | null): void {
    if (nivel === 'temporal') this.filtrosCadena.elegirTemporal(valor);
    else if (nivel === 'empresa') this.filtrosCadena.elegirEmpresa(valor);
    else this.filtrosCadena.elegirCentro(valor);
  }

  limpiarFiltrosCadena(): void { this.filtrosCadena.limpiar(); }
}
