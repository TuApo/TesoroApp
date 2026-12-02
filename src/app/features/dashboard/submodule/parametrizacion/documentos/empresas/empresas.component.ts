import { ChangeDetectionStrategy, Component, ElementRef, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatSelect } from '@angular/material/select';
import { CdkDragDrop, DragDropModule, moveItemInArray } from '@angular/cdk/drag-drop';
import { Observable } from 'rxjs';

import { SharedModule } from '@/app/shared/shared.module';
import { StandardFilterTable } from '@/app/shared/components/standard-filter-table/standard-filter-table';
import { FieldConfig } from '@/app/shared/components/dynamic-form-dialog/dynamic-form-dialog.component';
import { ColumnDefinition } from '@/app/shared/models/advanced-table-interface';
import {
  DestinoDocumento, DocumentoEmpresa, DocumentoEmpresaRequest, EmpresaDocumentos, EmpresaDocumentosResumen,
  EmpresaVacante, FormaDocumento, ModoDocumentos, ParametrizacionVacantesService, TipoDocumental,
} from '../../../users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { Temporal, TemporalesService } from '../../../users/services/parametrizacion-vacantes/temporales.service';
import { PaginaParametrizacionComponent } from '../../compartido/pagina-parametrizacion.component';
import { ConCambiosSinGuardar } from '../../compartido/cambios-sin-guardar.guard';
import {
  CONDICION_TXT, CeldaDestino, DESTINOS_DOC, DestinoColumna, DocsUi, ETAPA_TXT, FilaDocumento, MODO_DOCS_TXT,
  NATURALEZA_TXT, temporalDeQuery,
} from '../documentos-comun';

/** Pestañas del nieto, para `?pestana=` (navegación por ruta, sin índices cableados entre nietos). */
const PESTANAS = ['matriz', 'copiar'] as const;

/**
 * /dashboard/parametrizacion/documentos/empresas — Documentos por empresa usuaria.
 *
 * Extraído de la pestaña «Documentos» de la pantalla vieja (parametrizacion-vacantes):
 * qué documentos lleva cada empresa usuaria, a qué destinos, en qué forma y cuántas copias.
 *
 * La matriz se edita EN LOCAL (`filasDocs`) y solo llega al backend con «Guardar
 * cambios», que es un reemplazo exacto y transaccional. «Sucio» no es una bandera que se
 * enciende al tocar: se compara lo que se mandaría con lo que devolvió el backend, así
 * que deshacer a mano un cambio deja la pantalla limpia otra vez.
 *
 * Lo que se fue a otros nietos: el interruptor OFF/SOMBRA/ON → «Activación por temporal»
 * (aquí se muestra de solo lectura, porque cambia el aviso de empresas sin parametrizar);
 * el catálogo de tipos → «Tipos documentales».
 *
 * Query params: `temporal` (id), `empresa` (empresa_vacante_id: abre su detalle) y
 * `pestana` (`matriz` | `copiar`).
 */
@Component({
  selector: 'app-param-doc-empresas',
  standalone: true,
  imports: [PaginaParametrizacionComponent, SharedModule, StandardFilterTable, DragDropModule, RouterLink],
  providers: [DocsUi],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './empresas.component.html',
  styleUrls: ['../documentos-comun.css', './empresas.component.css'],
})
export class EmpresasComponent implements OnInit, ConCambiosSinGuardar {
  private readonly svc = inject(ParametrizacionVacantesService);
  private readonly temporalesSvc = inject(TemporalesService);
  private readonly route = inject(ActivatedRoute);
  private readonly ui = inject(DocsUi);

  readonly pageSizeOptions = [10, 25, 50, 100];

  /** Columnas de la matriz, en el orden del enumerado del backend. */
  readonly destinosDoc: readonly DestinoColumna[] = DESTINOS_DOC;
  /** Los destinos que producen papel: los que desglosan las copias físicas. */
  readonly destinosFisicos = this.destinosDoc.filter(d => !d.admiteDigital);
  readonly naturalezaTxt = NATURALEZA_TXT;
  readonly etapaTxt = ETAPA_TXT;
  readonly condicionTxt = CONDICION_TXT;
  readonly modoDocsTxt = MODO_DOCS_TXT;

  readonly pestana = signal<number>(Math.max(0, PESTANAS.indexOf(
    (this.route.snapshot?.queryParamMap?.get('pestana') ?? 'matriz') as typeof PESTANAS[number])));

  readonly temporales = signal<Temporal[]>([]);
  /** Solo para el nombre de respaldo de una empresa sin `nombre_excel`. */
  readonly empresas = signal<EmpresaVacante[]>([]);

  readonly temporalDocs = signal<number>(temporalDeQuery(this.route.snapshot?.queryParamMap?.get('temporal')));
  /** Solo lectura aquí (se cambia en «Activación por temporal»). null = no se sabe. */
  readonly modoDocs = signal<ModoDocumentos | null>(null);

  readonly empresasDocs = signal<EmpresaDocumentosResumen[]>([]);
  readonly cargandoEmpresasDocs = signal(false);
  /** `empresa_vacante_id` de la empresa abierta en el detalle. */
  readonly empresaDocsSel = signal<number | null>(null);
  /** Lo último que devolvió el backend para la empresa abierta. Es la referencia de «sucio». */
  readonly detalleDocs = signal<EmpresaDocumentos | null>(null);
  readonly cargandoDetalleDocs = signal(false);
  readonly guardandoDocs = signal(false);
  /** Edición local de la matriz. */
  readonly filasDocs = signal<FilaDocumento[]>([]);

  readonly tiposDocs = signal<TipoDocumental[]>([]);

  // «Copiar de otra empresa» (pestaña 2).
  readonly copiaDestino = signal<number | null>(null);
  readonly copiaOrigen = signal<number | null>(null);
  readonly copiando = signal(false);

  @ViewChild('detalleDocsRef', { read: ElementRef }) detalleDocsRef?: ElementRef<HTMLElement>;

  readonly colEmpresasDocs: ColumnDefinition[] = [
    { name: 'actions', header: 'Acciones', type: 'custom', stickyStart: true, width: '90px', filterable: false },
    { name: 'empresaTxt', header: 'Empresa', type: 'text', filterable: true, stickyStart: true, width: '50%' },
    { name: 'documentos', header: 'Documentos', type: 'text', width: '130px' },
    { name: 'estadoTxt', header: 'Estado', type: 'status',
      statusConfig: {
        'Sin parametrizar': { color: 'var(--warn-fg)', background: 'var(--warn-bg)' },
        'Excluida de vacantes': { color: 'var(--warn-fg)', background: 'var(--warn-bg)' },
      } },
  ];

  /** Solo las que siguen en el alcance: una excluida sin documentos no es un pendiente. */
  readonly empresasDocsSinParametrizar = computed(() =>
    this.empresasDocs().filter(e => e.sin_parametrizacion && e.activo !== false));

  readonly nombreEmpresaDocs = computed(() => {
    const id = this.empresaDocsSel();
    if (id == null) return '';
    return this.empresasDocs().find(e => e.empresa_vacante_id === id)?.empresaTxt
      ?? this.detalleDocs()?.nombre_excel ?? `Empresa #${id}`;
  });

  /**
   * Qué orden se ve y se cambia al arrastrar: el general (orden de archivo) o el de un
   * destino. Son órdenes distintos a propósito: los paquetes que se empalman (Trabajador,
   * Trabajador finca, Escáner usuaria) salen del orden de SU destino, y solo si falta,
   * del general (`DocumentosMapper.paquetes`).
   */
  readonly ordenDocsVista = signal<'GENERAL' | DestinoDocumento>('GENERAL');

  /**
   * GENERAL: mismo orden que el backend, orden de archivo (vacíos al final) y luego código.
   * Un destino: primero los documentos que van a él, en el orden del paquete; detrás, los
   * que no van, que no se pueden arrastrar.
   */
  readonly filasDocsOrdenadas = computed(() => {
    const vista = this.ordenDocsVista();
    const filas = [...this.filasDocs()];
    if (vista === 'GENERAL') return filas.sort((a, b) => this.compararFilasDocs(a, b));
    const dentro = filas.filter(f => f.destinos[vista].incluido)
      .sort((a, b) => this.compararFilasDestino(a, b, vista));
    const fuera = filas.filter(f => !f.destinos[vista].incluido)
      .sort((a, b) => this.compararFilasDocs(a, b));
    return [...dentro, ...fuera];
  });

  /** Cuántas filas, desde arriba, se pueden arrastrar en la vista actual. */
  readonly arrastrablesDocs = computed(() => {
    const vista = this.ordenDocsVista();
    return vista === 'GENERAL'
      ? this.filasDocs().length
      : this.filasDocs().filter(f => f.destinos[vista].incluido).length;
  });

  /** No deja soltar entre los documentos que no van al destino elegido. */
  readonly puedeSoltarDoc = (index: number): boolean => index < this.arrastrablesDocs();

  private readonly firmaDocsOriginal = computed(() => {
    const d = this.detalleDocs();
    return d ? this.firmaDocs(this.aFilasDocs(d.documentos ?? [])) : '';
  });

  readonly docsSucio = computed(() => !!this.detalleDocs() && this.firmaDocs(this.filasDocs()) !== this.firmaDocsOriginal());

  /**
   * Totales de lo que hay EN PANTALLA, no de lo guardado: se recalculan mientras se edita.
   * Físicas = copias en forma distinta de DIGITAL; digitales = copias en DIGITAL. Una celda
   * con las copias vacías cuenta 1, que es lo que guarda el backend.
   */
  readonly totalesDocs = computed(() => {
    const porDestino: Record<DestinoDocumento, number> =
      { ARCHIVO_TEMPORAL: 0, ESCANER_USUARIA: 0, TRABAJADOR_FINCA: 0, TRABAJADOR: 0 };
    let fisicas = 0;
    let digitales = 0;
    const filas = this.filasDocs();
    for (const f of filas) {
      for (const col of this.destinosDoc) {
        const c = f.destinos[col.codigo];
        if (!c.incluido) continue;
        const n = c.copias ?? 1;
        if (c.forma === 'DIGITAL') {
          digitales += n;
        } else {
          fisicas += n;
          porDestino[col.codigo] += n;
        }
      }
    }
    return { documentos: filas.length, fisicas, digitales, porDestino };
  });

  /**
   * Las mismas reglas que valida el backend, para no mandar un guardado que va a rebotar y
   * poder señalar la fila. El backend sigue siendo quien decide.
   */
  readonly erroresDocs = computed(() => {
    const out: { tipoId: number; mensaje: string }[] = [];
    for (const f of this.filasDocsOrdenadas()) {
      const doc = `«${f.tipo.nombre}»`;
      const agregar = (mensaje: string) => out.push({ tipoId: f.tipo.id, mensaje });
      if (f.orden_archivo != null && f.orden_archivo < 1) agregar(`${doc}: el orden de archivo empieza en 1.`);
      if (f.bloque_archivo != null && (f.bloque_archivo < 1 || f.bloque_archivo > 5)) {
        agregar(`${doc}: el bloque de archivo va de 1 a 5.`);
      }
      const incluidos = this.destinosDoc.filter(col => f.destinos[col.codigo].incluido);
      if (!incluidos.length) agregar(`${doc} no tiene destinos: marca al menos uno.`);
      for (const col of incluidos) {
        const c = f.destinos[col.codigo];
        if (c.copias != null && c.copias < 0) agregar(`${doc} · ${col.etiqueta}: las copias no pueden ser negativas.`);
        if (c.forma === 'DIGITAL' && !col.admiteDigital) {
          agregar(`${doc} · ${col.etiqueta}: la forma digital solo aplica al escáner de la usuaria.`);
        }
      }
    }
    return out;
  });

  readonly filasDocsConError = computed(() => new Set(this.erroresDocs().map(e => e.tipoId)));

  /** Tipos activos que la empresa aún no tiene (en la edición local). */
  readonly tiposDocsDisponibles = computed(() => {
    const presentes = new Set(this.filasDocs().map(f => f.tipo.id));
    return this.tiposDocs().filter(t => t.activo !== false && t.id != null && !presentes.has(t.id));
  });

  // ── «Copiar de otra empresa» ──

  /** El destino de la copia elegido en la pestaña 2. */
  readonly copiaDestinoFila = computed(() =>
    this.empresasDocs().find(e => e.empresa_vacante_id === this.copiaDestino()) ?? null);

  /** El backend solo copia entre empresas de la misma temporal; se ofrecen solo esas, y con documentos. */
  readonly copiaCandidatas = computed(() => {
    const destino = this.copiaDestinoFila();
    return destino ? this.candidatasCopia(destino.empresa_vacante_id, destino.temporal_config_ref) : [];
  });

  ngOnInit(): void {
    this.cargarTemporales();
    this.cargarEmpresas();
    this.cargarDocumentos();
    const empresa = Number(this.route.snapshot?.queryParamMap?.get('empresa'));
    if (Number.isInteger(empresa) && empresa > 0) {
      this.empresaDocsSel.set(empresa);
      this.cargarDetalleDocs(true);
    }
  }

  /** «Recargar». No tira una edición en curso: el detalle solo se refresca limpio. */
  recargar(): void {
    this.cargarTemporales();
    this.cargarEmpresas();
    this.cargarDocumentos();
  }

  cargarTemporales(): void {
    this.temporalesSvc.listar(false).subscribe({
      next: r => this.temporales.set(r ?? []),
      error: e => this.ui.error('No se pudieron cargar las temporales', e),
    });
  }

  cargarEmpresas(): void {
    this.svc.listarEmpresas().subscribe({
      next: r => this.empresas.set(r ?? []),
      error: e => this.ui.error('No se pudieron cargar las empresas habilitadas', e),
    });
  }

  cargarDocumentos(): void {
    this.cargarEmpresasDocs();
    this.cargarModoDocs();
    this.cargarTiposDocs();
    // «Recargar todo» no debe tirar una edición en curso: el detalle solo se refresca limpio.
    if (this.empresaDocsSel() != null && !this.docsSucio()) this.cargarDetalleDocs();
  }

  cargarEmpresasDocs(): void {
    const ref = this.temporalDocs();
    this.cargandoEmpresasDocs.set(true);
    this.svc.resumenDocumentosEmpresas(ref).subscribe({
      next: r => {
        // Llegó tarde: el usuario ya cambió de temporal y la respuesta es de la anterior.
        if (ref !== this.temporalDocs()) return;
        this.empresasDocs.set((r ?? []).map(e => ({
          ...e,
          // Columnas derivadas: la tabla compartida pinta propiedades planas.
          empresaTxt: e.nombre_excel
            ?? this.empresas().find(x => x.id === e.empresa_vacante_id)?.nombre
            ?? `Empresa #${e.empresa_vacante_id}`,
          estadoTxt: e.activo === false ? 'Excluida de vacantes'
            : e.sin_parametrizacion ? 'Sin parametrizar' : 'Parametrizada',
        })));
        this.cargandoEmpresasDocs.set(false);
      },
      error: e => {
        this.cargandoEmpresasDocs.set(false);
        this.ui.error('No se pudieron cargar las empresas de la temporal', e);
      },
    });
  }

  cargarModoDocs(): void {
    const ref = this.temporalDocs();
    this.svc.modoDocumentos(ref).subscribe({
      next: r => { if (ref === this.temporalDocs()) this.modoDocs.set(r?.modo ?? 'OFF'); },
      error: e => {
        if (ref === this.temporalDocs()) this.modoDocs.set(null);
        this.ui.error('No se pudo leer el modo de documentos de la temporal', e);
      },
    });
  }

  cargarTiposDocs(): void {
    // Sin `activo`: incluye inactivos (tiposDocsDisponibles los descarta para «Agregar documento»).
    this.svc.listarTiposDocumentales().subscribe({
      next: r => this.tiposDocs.set(r ?? []),
      error: e => this.ui.error('No se pudo cargar el catálogo de tipos documentales', e),
    });
  }

  cargarDetalleDocs(desplazar = false): void {
    const id = this.empresaDocsSel();
    if (id == null) {
      this.detalleDocs.set(null);
      this.filasDocs.set([]);
      return;
    }
    this.cargandoDetalleDocs.set(true);
    this.svc.documentosDeEmpresa(id).subscribe({
      next: r => {
        // Llegó tarde: ya se abrió otra empresa.
        if (id !== this.empresaDocsSel()) return;
        this.aplicarDetalleDocs(r);
        this.cargandoDetalleDocs.set(false);
        if (desplazar) this.desplazarADetalleDocs();
      },
      error: e => {
        if (id === this.empresaDocsSel()) this.cargandoDetalleDocs.set(false);
        this.ui.error('No se pudieron cargar los documentos de la empresa', e);
      },
    });
  }

  /** Cambia de temporal. Con cambios sin guardar pide confirmación; si se cancela, el selector vuelve. */
  cambiarTemporalDocs(ref: number, selector: MatSelect): void {
    if (ref == null || ref === this.temporalDocs()) return;
    this.siDescartarDocs(() => {
      this.temporalDocs.set(ref);
      this.empresaDocsSel.set(null);
      this.detalleDocs.set(null);
      this.filasDocs.set([]);
      this.empresasDocs.set([]);
      this.modoDocs.set(null);
      this.copiaDestino.set(null);
      this.copiaOrigen.set(null);
      this.cargarEmpresasDocs();
      this.cargarModoDocs();
    }, () => { selector.value = this.temporalDocs(); });
  }

  seleccionarEmpresaDocs(e: EmpresaDocumentosResumen): void {
    if (!e) return;
    if (e.empresa_vacante_id === this.empresaDocsSel()) {
      this.desplazarADetalleDocs();
      return;
    }
    this.siDescartarDocs(() => {
      this.empresaDocsSel.set(e.empresa_vacante_id);
      this.detalleDocs.set(null);
      this.filasDocs.set([]);
      this.cargarDetalleDocs(true);
    });
  }

  /**
   * canDeactivate (`cambiosSinGuardarGuard`): con la matriz sin guardar, salir a «Tipos
   * documentales», «Activación» o a cualquier otra ruta pide la misma confirmación que cambiar de
   * empresa o de temporal. Cancelar deja la pantalla como estaba.
   */
  puedeSalir(): boolean | Observable<boolean> {
    if (!this.docsSucio()) return true;
    return new Observable<boolean>(sub => {
      this.siDescartarDocs(() => { sub.next(true); sub.complete(); }, () => { sub.next(false); sub.complete(); });
    });
  }

  cerrarDetalleDocs(): void {
    this.siDescartarDocs(() => {
      this.empresaDocsSel.set(null);
      this.detalleDocs.set(null);
      this.filasDocs.set([]);
    });
  }

  aplicarPerfilDocs(): void {
    const det = this.detalleDocs();
    if (!det) return;
    if (det.temporal_config_ref == null) {
      this.ui.snack('La empresa no tiene temporal asignada: asígnasela en «Empresas usuarias» antes de aplicar un perfil.',
        'Cerrar', 6000);
      return;
    }
    const nombre = this.nombreEmpresaDocs();
    this.svc.listarPerfilesDocumentales(det.temporal_config_ref).subscribe({
      next: perfiles => {
        if (!perfiles?.length) {
          this.ui.snack('La temporal de esta empresa no tiene perfiles documentales.', 'Cerrar', 5000);
          return;
        }
        const campos: FieldConfig[] = [
          { name: 'perfil', label: 'Perfil', type: 'select', required: true,
            options: perfiles.map(p => ({
              value: p.codigo,
              label: `${p.nombre} (${p.codigo}) · ${p.documentos} documentos`
                + (p.version_listado ? ` · listado ${p.version_listado}` : ''),
            })),
            hint: 'Sustituye POR COMPLETO los documentos actuales de la empresa.' },
        ];
        this.ui.abrirDialogo(`Aplicar perfil a ${nombre}`, campos, {}, v => {
          const perfil = perfiles.find(p => p.codigo === v.perfil);
          if (!perfil) return;
          this.ui.confirmar('warning', '¿Aplicar el perfil?',
            `Los <strong>${det.documentos.length}</strong> documento(s) actuales de `
            + `<strong>${this.ui.html(nombre)}</strong> se sustituyen por los <strong>${perfil.documentos}</strong> `
            + `del perfil <strong>${this.ui.html(perfil.nombre)}</strong>.`
            + (this.docsSucio() ? '<br>Los cambios sin guardar también se pierden.' : ''),
            'Aplicar perfil',
            () => this.svc.aplicarPerfilDocumental(det.empresa_vacante_id, perfil.codigo).subscribe({
              next: r => this.docsReemplazados(r, `Perfil ${perfil.codigo} aplicado`),
              error: e => this.ui.error('No se pudo aplicar el perfil', e),
            }));
        });
      },
      error: e => this.ui.error('No se pudieron cargar los perfiles documentales', e),
    });
  }

  /** Botón del detalle. El backend solo copia entre empresas de la misma temporal; se ofrecen solo esas, y con documentos. */
  copiarDocsDesde(): void {
    const det = this.detalleDocs();
    if (!det) return;
    const candidatas = this.candidatasCopia(det.empresa_vacante_id, det.temporal_config_ref);
    if (!candidatas.length) {
      this.ui.snack('No hay otra empresa de la misma temporal con documentos parametrizados.', 'Cerrar', 5000);
      return;
    }
    const nombre = this.nombreEmpresaDocs();
    const campos: FieldConfig[] = [
      { name: 'origen', label: 'Copiar desde', type: 'select', required: true,
        options: candidatas.map(e => ({ value: e.empresa_vacante_id, label: `${e.empresaTxt} · ${e.documentos} documentos` })),
        hint: 'Empresas de la misma temporal con documentos. Sustituye POR COMPLETO los de esta empresa.' },
    ];
    this.ui.abrirDialogo(`Copiar documentos a ${nombre}`, campos, {}, v => {
      const origen = candidatas.find(e => e.empresa_vacante_id === Number(v.origen));
      if (!origen) return;
      this.confirmarCopia(det.empresa_vacante_id, nombre, det.documentos.length, origen);
    });
  }

  /** Pestaña «Copiar de otra empresa»: el mismo copiado, eligiendo destino y origen en la página. */
  elegirCopiaDestino(id: number | null): void {
    this.copiaDestino.set(id);
    if (!this.copiaCandidatas().some(e => e.empresa_vacante_id === this.copiaOrigen())) this.copiaOrigen.set(null);
  }

  copiarEntreEmpresas(): void {
    const destino = this.copiaDestinoFila();
    const origen = this.copiaCandidatas().find(e => e.empresa_vacante_id === this.copiaOrigen());
    if (!destino || !origen || this.copiando()) return;
    // Si el destino es la empresa abierta, sus documentos actuales son los del detalle.
    const actuales = destino.empresa_vacante_id === this.detalleDocs()?.empresa_vacante_id
      ? this.detalleDocs()!.documentos.length : destino.documentos;
    this.confirmarCopia(destino.empresa_vacante_id, destino.empresaTxt ?? `Empresa #${destino.empresa_vacante_id}`,
      actuales, origen);
  }

  /**
   * Código de compañía, documento del representante y canal de datos personales: los imprimen
   * las plantillas (el canal, la Autorización de uso de derechos de imagen).
   */
  datosPlantillasDocs(): void {
    const det = this.detalleDocs();
    if (!det) return;
    const campos: FieldConfig[] = [
      { name: 'codigo_compania', label: 'Código de compañía', type: 'text', maxLength: 10,
        hint: 'Lo imprimen las plantillas de contratación. Vacíalo para borrarlo.' },
      { name: 'representante_legal_documento', label: 'Documento del representante legal', type: 'text', maxLength: 40,
        hint: 'De la empresa usuaria. El nombre del representante se edita en «Empresas usuarias».' },
      { name: 'correo_datos_personales', label: 'Correo de protección de datos personales', type: 'text', maxLength: 160,
        pattern: /^\s*([^\s@]+@[^\s@.]+(\.[^\s@.]+)+)?\s*$/,
        hint: 'Canal de atención al titular de la empresa usuaria (Autorización de derechos de imagen). Sin dato sale en blanco.' },
      { name: 'telefono_datos_personales', label: 'Teléfono de protección de datos personales', type: 'text', maxLength: 40,
        hint: 'Canal de atención al titular de la empresa usuaria.' },
    ];
    this.ui.abrirDialogo(`Datos para plantillas · ${this.nombreEmpresaDocs()}`, campos,
      {
        codigo_compania: det.codigo_compania, representante_legal_documento: det.representante_legal_documento,
        correo_datos_personales: det.correo_datos_personales, telefono_datos_personales: det.telefono_datos_personales,
      },
      v => this.svc.actualizarDatosDocumentales(det.empresa_vacante_id, {
        // El diálogo devuelve null en lo que nunca tuvo valor (= no tocar) y '' en lo que se
        // vació (= borrar): es justo la semántica del backend.
        codigo_compania: typeof v.codigo_compania === 'string' ? v.codigo_compania.trim() : null,
        representante_legal_documento: typeof v.representante_legal_documento === 'string'
          ? v.representante_legal_documento.trim() : null,
        correo_datos_personales: typeof v.correo_datos_personales === 'string' ? v.correo_datos_personales.trim() : null,
        telefono_datos_personales: typeof v.telefono_datos_personales === 'string' ? v.telefono_datos_personales.trim() : null,
      }).subscribe({
        next: r => {
          if (r?.empresa_vacante_id === this.empresaDocsSel()) {
            // La respuesta trae también los documentos del SERVIDOR: con una edición en curso
            // solo se toman los datos, para no pisar la matriz sin guardar.
            if (this.docsSucio()) this.detalleDocs.set(r);
            else this.aplicarDetalleDocs(r);
          }
          this.ui.ok('Datos para plantillas guardados', () => undefined);
        },
        error: e => this.ui.error('No se pudieron guardar los datos para plantillas', e),
      }));
  }

  /** Agrega una fila LOCAL. Se guarda con «Guardar cambios». */
  agregarDocumento(): void {
    if (!this.detalleDocs()) return;
    const disponibles = this.tiposDocsDisponibles();
    if (!disponibles.length) {
      this.ui.snack(this.tiposDocs().length
        ? 'La empresa ya tiene todos los tipos documentales activos.'
        : 'El catálogo de tipos documentales está vacío o no se pudo cargar.', 'Cerrar', 5000);
      return;
    }
    const campos: FieldConfig[] = [
      { name: 'tipo_documental_id', label: 'Documento', type: 'select', required: true,
        options: disponibles.map(t => ({ value: t.id!, label: `${t.nombre} (${t.codigo})` })),
        hint: 'Solo tipos activos que la empresa aún no tiene.' },
      { name: 'destinos', label: 'Destinos', type: 'select', multiple: true, required: true,
        options: this.destinosDoc.map(d => ({ value: d.codigo, label: d.etiqueta })),
        hint: 'A dónde va. La forma y las copias se ajustan después en la matriz.' },
      { name: 'obligatorio', label: 'Obligatorio', type: 'checkbox' },
      { name: 'requiere_firma_empleado', label: 'Requiere firma del empleado', type: 'checkbox' },
    ];
    this.ui.abrirDialogo('Agregar documento', campos, { destinos: ['ARCHIVO_TEMPORAL'], obligatorio: true }, v => {
      const tipo = disponibles.find(t => t.id === Number(v.tipo_documental_id));
      if (!tipo || tipo.id == null) return;
      const elegidos = new Set<string>(v.destinos ?? []);
      const destinos = {} as Record<DestinoDocumento, CeldaDestino>;
      for (const col of this.destinosDoc) {
        const incluido = elegidos.has(col.codigo);
        // Al final del paquete de cada destino elegido.
        const orden = incluido
          ? this.filasDocs().reduce((max, f) => Math.max(max, f.destinos[col.codigo].orden ?? 0), 0) + 1
          : null;
        destinos[col.codigo] = { ...this.celdaVaciaDoc(col), incluido, orden };
      }
      // Al final del archivo: el siguiente orden libre.
      const siguienteOrden = this.filasDocs().reduce((max, f) => Math.max(max, f.orden_archivo ?? 0), 0) + 1;
      const fila: FilaDocumento = {
        tipo: {
          id: tipo.id, codigo: tipo.codigo, nombre: tipo.nombre, naturaleza: tipo.naturaleza,
          plantilla_codigo: tipo.plantilla_codigo ?? null, etapa: tipo.etapa,
          vigencia_dias: tipo.vigencia_dias ?? null, condicion: tipo.condicion ?? null,
          observacion: tipo.observacion ?? null, tipo_documento_ref: tipo.tipo_documento_ref ?? null,
        },
        obligatorio: !!v.obligatorio,
        requiere_firma_empleado: !!v.requiere_firma_empleado,
        orden_archivo: siguienteOrden,
        bloque_archivo: null,
        version_listado: null,
        destinos,
      };
      this.filasDocs.update(filas => [...filas, fila]);
      this.ui.snack(`«${tipo.nombre}» agregado. Se guarda con «Guardar cambios».`, 'OK', 3000);
    });
  }

  /**
   * Al soltar se renumera 1..N lo que se puede arrastrar, en el orden en que quedó: el
   * orden de archivo en la vista general, o el orden del destino elegido. Así lo que se ve
   * es lo que guarda «Guardar cambios», sin huecos ni empates.
   */
  soltarDoc(ev: CdkDragDrop<FilaDocumento[]>): void {
    const n = this.arrastrablesDocs();
    const desde = ev.previousIndex;
    const hasta = Math.min(ev.currentIndex, n - 1);
    if (desde === hasta || desde >= n) return;
    const vista = this.ordenDocsVista();
    const lista = this.filasDocsOrdenadas().slice(0, n);
    moveItemInArray(lista, desde, hasta);
    const posicion = new Map(lista.map((f, i) => [f.tipo.id, i + 1]));
    this.filasDocs.update(filas => filas.map(f => {
      const orden = posicion.get(f.tipo.id);
      if (orden == null) return f;
      return vista === 'GENERAL'
        ? { ...f, orden_archivo: orden }
        : this.conCeldaDoc(f, vista, { ...f.destinos[vista], orden });
    }));
  }

  quitarDocumento(f: FilaDocumento): void {
    this.filasDocs.update(filas => filas.filter(x => x.tipo.id !== f.tipo.id));
  }

  descartarDocs(): void {
    const det = this.detalleDocs();
    if (det) this.filasDocs.set(this.aFilasDocs(det.documentos ?? []));
  }

  guardarDocs(): void {
    const det = this.detalleDocs();
    if (!det || !this.docsSucio() || this.guardandoDocs()) return;
    const errores = this.erroresDocs();
    if (errores.length) {
      this.ui.snack(errores[0].mensaje, 'Cerrar', 6000);
      return;
    }
    const id = det.empresa_vacante_id;
    this.guardandoDocs.set(true);
    this.svc.fijarDocumentosDeEmpresa(id, this.aPeticionDocs(this.filasDocs())).subscribe({
      next: r => {
        this.guardandoDocs.set(false);
        if (id === this.empresaDocsSel()) this.aplicarDetalleDocs(r);
        this.ui.ok('Documentos de la empresa guardados', () => this.recargarTrasCambioDocs());
      },
      error: e => {
        this.guardandoDocs.set(false);
        this.ui.error('No se pudieron guardar los documentos', e);
      },
    });
  }

  // Edición de celdas. Siempre objetos nuevos: la señal solo avisa si cambia la referencia.

  cambiarObligatorioDoc(f: FilaDocumento, obligatorio: boolean): void {
    this.editarFilaDoc(f.tipo.id, x => ({ ...x, obligatorio }));
  }

  cambiarFirmaEmpleadoDoc(f: FilaDocumento, requiere_firma_empleado: boolean): void {
    this.editarFilaDoc(f.tipo.id, x => ({ ...x, requiere_firma_empleado }));
  }

  cambiarNumeroDoc(f: FilaDocumento, campo: 'orden_archivo' | 'bloque_archivo', raw: unknown): void {
    const valor = this.enteroDoc(raw);
    this.editarFilaDoc(f.tipo.id, x =>
      campo === 'orden_archivo' ? { ...x, orden_archivo: valor } : { ...x, bloque_archivo: valor });
  }

  alternarDestinoDoc(f: FilaDocumento, destino: DestinoDocumento, incluido: boolean): void {
    this.editarFilaDoc(f.tipo.id, x => this.conCeldaDoc(x, destino, { ...x.destinos[destino], incluido }));
  }

  cambiarFormaDoc(f: FilaDocumento, destino: DestinoDocumento, forma: FormaDocumento): void {
    this.editarFilaDoc(f.tipo.id, x => this.conCeldaDoc(x, destino, { ...x.destinos[destino], forma }));
  }

  cambiarNumeroDestinoDoc(f: FilaDocumento, destino: DestinoDocumento, campo: 'copias' | 'orden', raw: unknown): void {
    const valor = this.enteroDoc(raw);
    this.editarFilaDoc(f.tipo.id, x => this.conCeldaDoc(x, destino,
      campo === 'copias' ? { ...x.destinos[destino], copias: valor } : { ...x.destinos[destino], orden: valor }));
  }

  // ── plumbing de documentos ──

  /** Empresas de la misma temporal, con documentos y distintas del destino. */
  private candidatasCopia(destinoId: number, temporalRef: number | null): EmpresaDocumentosResumen[] {
    return temporalRef == null ? [] : this.empresasDocs().filter(e =>
      e.empresa_vacante_id !== destinoId
      && e.temporal_config_ref === temporalRef
      && e.documentos > 0);
  }

  /** Confirmación y POST copiar-desde: compartido por el botón del detalle y la pestaña «Copiar». */
  private confirmarCopia(destinoId: number, nombre: string, actuales: number, origen: EmpresaDocumentosResumen): void {
    const sucioDestino = destinoId === this.empresaDocsSel() && this.docsSucio();
    this.ui.confirmar('warning', '¿Copiar los documentos?',
      `Los <strong>${actuales}</strong> documento(s) actuales de `
      + `<strong>${this.ui.html(nombre)}</strong> se sustituyen por los <strong>${origen.documentos}</strong> `
      + `de <strong>${this.ui.html(origen.empresaTxt)}</strong>.`
      + (sucioDestino ? '<br>Los cambios sin guardar también se pierden.' : ''),
      'Copiar documentos',
      () => {
        this.copiando.set(true);
        this.svc.copiarDocumentosDesde(destinoId, origen.empresa_vacante_id).subscribe({
          next: r => {
            this.copiando.set(false);
            this.docsReemplazados(r, `Documentos copiados desde ${origen.empresaTxt}`);
          },
          error: e => {
            this.copiando.set(false);
            this.ui.error('No se pudieron copiar los documentos', e);
          },
        });
      });
  }

  private aplicarDetalleDocs(r: EmpresaDocumentos): void {
    this.detalleDocs.set(r);
    this.filasDocs.set(this.aFilasDocs(r?.documentos ?? []));
  }

  /** Perfil aplicado o copia: el servidor sustituyó todo y la respuesta es la verdad. */
  private docsReemplazados(r: EmpresaDocumentos, mensaje: string): void {
    if (r?.empresa_vacante_id === this.empresaDocsSel()) this.aplicarDetalleDocs(r);
    this.ui.ok(mensaje, () => this.recargarTrasCambioDocs());
  }

  /** Cambió qué documentos lleva una empresa: su conteo y las «empresas asignadas» del catálogo. */
  private recargarTrasCambioDocs(): void {
    this.cargarEmpresasDocs();
    this.cargarTiposDocs();
  }

  private siDescartarDocs(accion: () => void, alCancelar?: () => void): void {
    if (!this.docsSucio()) { accion(); return; }
    this.ui.confirmar('warning', 'Hay cambios sin guardar',
      `Los cambios en los documentos de <strong>${this.ui.html(this.nombreEmpresaDocs())}</strong> se perderán.`,
      'Descartar cambios', accion, alCancelar);
  }

  /** Sin zona no hay un «después de pintar» al que engancharse: se espera a que el @if monte el detalle. */
  private desplazarADetalleDocs(): void {
    setTimeout(() => this.detalleDocsRef?.nativeElement?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }), 80);
  }

  private aFilasDocs(docs: DocumentoEmpresa[]): FilaDocumento[] {
    return docs.map(d => {
      const destinos = {} as Record<DestinoDocumento, CeldaDestino>;
      for (const col of this.destinosDoc) {
        const x = (d.destinos ?? []).find(y => y.destino === col.codigo);
        destinos[col.codigo] = x
          ? { incluido: true, forma: x.forma, copias: x.copias ?? 1, orden: x.orden ?? null }
          : this.celdaVaciaDoc(col);
      }
      return {
        tipo: d.tipo,
        obligatorio: d.obligatorio !== false,
        requiere_firma_empleado: d.requiere_firma_empleado === true,
        orden_archivo: d.orden_archivo ?? null,
        bloque_archivo: d.bloque_archivo ?? null,
        version_listado: d.version_listado ?? null,
        destinos,
      };
    });
  }

  /** Un destino sin marcar. Si se marca, arranca en DIGITAL en el escáner y en ORIGINAL en los demás. */
  private celdaVaciaDoc(col: DestinoColumna): CeldaDestino {
    return { incluido: false, forma: col.admiteDigital ? 'DIGITAL' : 'ORIGINAL', copias: 1, orden: null };
  }

  /** Lo que viaja en el PUT. Ordenado por tipo para que sirva también de firma de «sucio». */
  private aPeticionDocs(filas: FilaDocumento[]): DocumentoEmpresaRequest[] {
    return [...filas]
      .sort((a, b) => a.tipo.id - b.tipo.id)
      .map(f => ({
        tipo_documental_id: f.tipo.id,
        obligatorio: f.obligatorio,
        requiere_firma_empleado: f.requiere_firma_empleado,
        orden_archivo: f.orden_archivo,
        bloque_archivo: f.bloque_archivo,
        version_listado: f.version_listado,
        destinos: this.destinosDoc
          .filter(col => f.destinos[col.codigo].incluido)
          .map(col => {
            const c = f.destinos[col.codigo];
            return { destino: col.codigo, forma: c.forma, copias: c.copias, orden: c.orden };
          }),
      }));
  }

  private firmaDocs(filas: FilaDocumento[]): string {
    return JSON.stringify(this.aPeticionDocs(filas));
  }

  /** Mismo criterio que `DocumentosMapper.ORDEN_DOCUMENTOS` del backend. */
  private compararFilasDocs(a: FilaDocumento, b: FilaDocumento): number {
    const oa = a.orden_archivo ?? Number.MAX_SAFE_INTEGER;
    const ob = b.orden_archivo ?? Number.MAX_SAFE_INTEGER;
    if (oa !== ob) return oa - ob;
    return a.tipo.codigo < b.tipo.codigo ? -1 : a.tipo.codigo > b.tipo.codigo ? 1 : 0;
  }

  /** Mismo criterio que `DocumentosMapper.paquetes`: orden del destino, si falta el de archivo, y el código. */
  private compararFilasDestino(a: FilaDocumento, b: FilaDocumento, destino: DestinoDocumento): number {
    const oa = a.destinos[destino].orden ?? a.orden_archivo ?? Number.MAX_SAFE_INTEGER;
    const ob = b.destinos[destino].orden ?? b.orden_archivo ?? Number.MAX_SAFE_INTEGER;
    if (oa !== ob) return oa - ob;
    return a.tipo.codigo < b.tipo.codigo ? -1 : a.tipo.codigo > b.tipo.codigo ? 1 : 0;
  }

  private editarFilaDoc(tipoId: number, cambio: (f: FilaDocumento) => FilaDocumento): void {
    this.filasDocs.update(filas => filas.map(f => (f.tipo.id === tipoId ? cambio(f) : f)));
  }

  private conCeldaDoc(f: FilaDocumento, destino: DestinoDocumento, celda: CeldaDestino): FilaDocumento {
    return { ...f, destinos: { ...f.destinos, [destino]: celda } };
  }

  /** Vacío = null; lo demás, entero. Un negativo se conserva para que la validación lo señale. */
  private enteroDoc(raw: unknown): number | null {
    if (raw === null || raw === undefined || String(raw).trim() === '') return null;
    const n = Number(String(raw).replace(',', '.'));
    return Number.isFinite(n) ? Math.trunc(n) : null;
  }
}
