import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatButtonToggleGroup } from '@angular/material/button-toggle';
import { MatSelect } from '@angular/material/select';

import { SharedModule } from '@/app/shared/shared.module';
import { StandardFilterTable } from '@/app/shared/components/standard-filter-table/standard-filter-table';
import { ColumnDefinition } from '@/app/shared/models/advanced-table-interface';
import {
  EmpresaDocumentosResumen, EmpresaVacante, ModoDocumentos, ModoDocumentosTemporal, ParametrizacionVacantesService,
} from '../../../users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { Temporal, TemporalesService } from '../../../users/services/parametrizacion-vacantes/temporales.service';
import { PaginaParametrizacionComponent } from '../../compartido/pagina-parametrizacion.component';
import { DocsUi, MODO_DOCS_TXT, temporalDeQuery } from '../documentos-comun';

type FilaModo = ModoDocumentosTemporal & { temporalTxt: string; observacionTxt: string; actualizadoTxt: string };

/**
 * /dashboard/parametrizacion/documentos/activacion — Interruptor OFF / SOMBRA / ON por temporal.
 *
 * Extraído de la cabecera de la pestaña «Documentos» de la pantalla vieja: selector de
 * temporal + grupo de botones del modo, con la misma confirmación (que avisa cuántas empresas
 * quedarían sin documentos con ON) y la misma vuelta atrás si se cancela o falla.
 * Añade, de solo lectura, el modo de todas las temporales (GET /documentos/modos).
 */
@Component({
  selector: 'app-param-doc-activacion',
  standalone: true,
  imports: [PaginaParametrizacionComponent, SharedModule, StandardFilterTable, RouterLink],
  providers: [DocsUi],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './activacion.component.html',
  styleUrls: ['../documentos-comun.css', './activacion.component.css'],
})
export class ActivacionComponent implements OnInit {
  private readonly svc = inject(ParametrizacionVacantesService);
  private readonly temporalesSvc = inject(TemporalesService);
  private readonly route = inject(ActivatedRoute);
  private readonly ui = inject(DocsUi);

  readonly pageSizeOptions = [10, 25, 50, 100];
  readonly modoDocsTxt = MODO_DOCS_TXT;

  readonly temporales = signal<Temporal[]>([]);
  readonly empresas = signal<EmpresaVacante[]>([]);

  readonly temporalDocs = signal<number>(temporalDeQuery(this.route.snapshot?.queryParamMap?.get('temporal')));
  /** null = todavía no se sabe (o no se pudo leer): el interruptor queda deshabilitado. */
  readonly modoDocs = signal<ModoDocumentos | null>(null);
  readonly cambiandoModoDocs = signal(false);

  readonly empresasDocs = signal<EmpresaDocumentosResumen[]>([]);
  readonly cargandoEmpresasDocs = signal(false);

  readonly modos = signal<ModoDocumentosTemporal[]>([]);
  readonly cargandoModos = signal(false);

  /** Solo las que siguen en el alcance: una excluida sin documentos no es un pendiente. */
  readonly empresasDocsSinParametrizar = computed(() =>
    this.empresasDocs().filter(e => e.sin_parametrizacion && e.activo !== false));

  readonly filasModos = computed<FilaModo[]>(() => this.modos().map(m => ({
    ...m,
    temporalTxt: this.nombreTemporal(m.temporal_config_ref) ?? '—',
    observacionTxt: m.observacion ?? '—',
    actualizadoTxt: m.updated_at ?? '—',
  })));

  readonly colModos: ColumnDefinition[] = [
    { name: 'temporalTxt', header: 'Temporal', type: 'text', filterable: true, stickyStart: true, width: '30%' },
    { name: 'modo', header: 'Modo', type: 'status',
      statusConfig: {
        ON: { color: 'var(--ok-fg)', background: 'var(--ok-bg)' },
        SOMBRA: { color: 'var(--info-fg)', background: 'var(--info-bg)' },
      } },
    { name: 'observacionTxt', header: 'Observación', type: 'text', filterable: true, width: '30%' },
    { name: 'actualizadoTxt', header: 'Última actualización', type: 'text', width: '180px' },
  ];

  ngOnInit(): void {
    this.cargarTodo();
  }

  cargarTodo(): void {
    this.cargarTemporales();
    this.cargarEmpresas();
    this.cargarEmpresasDocs();
    this.cargarModoDocs();
    this.cargarModos();
  }

  cargarTemporales(): void {
    this.temporalesSvc.listar(false).subscribe({
      next: r => this.temporales.set(r ?? []),
      error: e => this.ui.error('No se pudieron cargar las temporales', e),
    });
  }

  /** Solo para el nombre de respaldo de una empresa sin `nombre_excel`. */
  cargarEmpresas(): void {
    this.svc.listarEmpresas().subscribe({
      next: r => this.empresas.set(r ?? []),
      error: e => this.ui.error('No se pudieron cargar las empresas habilitadas', e),
    });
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

  cargarModos(): void {
    this.cargandoModos.set(true);
    this.svc.listarModosDocumentos().subscribe({
      next: r => { this.modos.set(r ?? []); this.cargandoModos.set(false); },
      error: e => {
        this.cargandoModos.set(false);
        this.ui.error('No se pudo leer el modo de documentos de las temporales', e);
      },
    });
  }

  /** Cambia de temporal (aquí no hay edición local que perder). */
  cambiarTemporalDocs(ref: number, _selector?: MatSelect): void {
    if (ref == null || ref === this.temporalDocs()) return;
    this.temporalDocs.set(ref);
    this.empresasDocs.set([]);
    this.modoDocs.set(null);
    this.cargarEmpresasDocs();
    this.cargarModoDocs();
  }

  /**
   * Interruptor por temporal. Cambia el flujo REAL de contratación, así que siempre pide
   * confirmación; si se cancela o falla, el grupo de botones vuelve a la posición anterior
   * (el control ya se movió al hacer clic y la señal no cambió, así que no lo haría solo).
   */
  cambiarModoDocs(modo: ModoDocumentos, grupo: MatButtonToggleGroup): void {
    const anterior = this.modoDocs();
    if (!modo || modo === anterior) return;
    const ref = this.temporalDocs();
    const temporal = this.nombreTemporal(ref) ?? `Temporal #${ref}`;
    const sinParametrizar = this.empresasDocsSinParametrizar().length;
    const explicacion = (['OFF', 'SOMBRA', 'ON'] as ModoDocumentos[])
      .map(m => m === modo
        ? `<strong>${m}: ${this.modoDocsTxt[m]}</strong>`
        : `${m}: ${this.modoDocsTxt[m]}`)
      .join('<br>');
    const riesgo = modo === 'ON' && sinParametrizar
      ? `<br><br><strong>${sinParametrizar} empresa(s) de esta temporal no tienen documentos parametrizados</strong>: `
        + 'con ON su contratación dará error.'
      : '';
    this.ui.confirmar(modo === 'ON' ? 'warning' : 'question', `¿Pasar ${temporal} a ${modo}?`,
      explicacion + riesgo, `Pasar a ${modo}`,
      () => {
        this.cambiandoModoDocs.set(true);
        this.svc.fijarModoDocumentos(ref, { modo }).subscribe({
          next: r => {
            this.cambiandoModoDocs.set(false);
            if (ref === this.temporalDocs()) this.modoDocs.set(r?.modo ?? modo);
            this.ui.ok(`Modo de documentos de ${temporal}: ${r?.modo ?? modo}`, () => {
              this.cargarEmpresasDocs();
              this.cargarModos();
            });
          },
          error: e => {
            this.cambiandoModoDocs.set(false);
            grupo.value = anterior;
            this.ui.error('No se pudo cambiar el modo de documentos', e);
          },
        });
      },
      () => { grupo.value = anterior; });
  }

  private nombreTemporal(ref: number | null | undefined): string | null {
    if (ref == null) return null;
    return this.temporales().find(t => t.id === ref)?.nombre_display ?? `Temporal #${ref}`;
  }
}
