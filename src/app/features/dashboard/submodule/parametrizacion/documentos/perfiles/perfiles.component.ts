import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { SharedModule } from '@/app/shared/shared.module';
import { StandardFilterTable } from '@/app/shared/components/standard-filter-table/standard-filter-table';
import { ColumnDefinition } from '@/app/shared/models/advanced-table-interface';
import {
  ParametrizacionVacantesService, PerfilDocumental,
} from '../../../users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { Temporal, TemporalesService } from '../../../users/services/parametrizacion-vacantes/temporales.service';
import { PaginaParametrizacionComponent } from '../../compartido/pagina-parametrizacion.component';
import { DocsUi, temporalDeQuery } from '../documentos-comun';

/** Fila de la tabla: columnas derivadas planas para la tabla estándar. */
type FilaPerfil = PerfilDocumental & { temporalTxt: string; versionTxt: string; descripcionTxt: string };

/**
 * /dashboard/parametrizacion/documentos/perfiles — Perfiles documentales (moldes) por temporal.
 *
 * En la pantalla vieja los perfiles solo se veían dentro del diálogo «Aplicar perfil» de la
 * matriz (GET /documentos/perfiles?temporalConfigRef). No hay endpoint de escritura de
 * perfiles: esta pantalla es de CONSULTA; aplicar un perfil a una empresa sigue en
 * «Documentos por empresa».
 */
@Component({
  selector: 'app-param-doc-perfiles',
  standalone: true,
  imports: [PaginaParametrizacionComponent, SharedModule, StandardFilterTable, RouterLink],
  providers: [DocsUi],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './perfiles.component.html',
  styleUrls: ['../documentos-comun.css'],
})
export class PerfilesComponent implements OnInit {
  private readonly svc = inject(ParametrizacionVacantesService);
  private readonly temporalesSvc = inject(TemporalesService);
  private readonly route = inject(ActivatedRoute);
  private readonly ui = inject(DocsUi);

  readonly pageSizeOptions = [10, 25, 50, 100];

  readonly temporales = signal<Temporal[]>([]);
  /** null = todas las temporales. */
  readonly temporalSel = signal<number | null>(temporalDeQuery(this.route.snapshot?.queryParamMap?.get('temporal')));
  readonly perfiles = signal<PerfilDocumental[]>([]);
  readonly cargandoPerfiles = signal(false);

  readonly filas = computed<FilaPerfil[]>(() => this.perfiles().map(p => ({
    ...p,
    temporalTxt: this.nombreTemporal(p.temporal_config_ref) ?? '—',
    versionTxt: p.version_listado ?? '—',
    descripcionTxt: p.descripcion ?? '—',
  })));

  readonly colPerfiles: ColumnDefinition[] = [
    { name: 'codigo', header: 'Código', type: 'text', filterable: true, stickyStart: true, width: '180px' },
    { name: 'nombre', header: 'Nombre', type: 'text', filterable: true, width: '24%' },
    { name: 'temporalTxt', header: 'Temporal', type: 'text', filterable: true },
    { name: 'versionTxt', header: 'Versión del listado', type: 'text', filterable: true, width: '150px' },
    { name: 'documentos', header: 'Documentos', type: 'text', width: '120px' },
    { name: 'descripcionTxt', header: 'Descripción', type: 'text', filterable: true, width: '30%' },
  ];

  ngOnInit(): void {
    this.cargarTemporales();
    this.cargarPerfiles();
  }

  recargar(): void {
    this.cargarTemporales();
    this.cargarPerfiles();
  }

  cargarTemporales(): void {
    this.temporalesSvc.listar(false).subscribe({
      next: r => this.temporales.set(r ?? []),
      error: e => this.ui.error('No se pudieron cargar las temporales', e),
    });
  }

  cargarPerfiles(): void {
    const ref = this.temporalSel();
    this.cargandoPerfiles.set(true);
    this.svc.listarPerfilesDocumentales(ref ?? undefined).subscribe({
      next: r => {
        // Llegó tarde: el usuario ya cambió de temporal.
        if (ref !== this.temporalSel()) return;
        this.perfiles.set(r ?? []);
        this.cargandoPerfiles.set(false);
      },
      error: e => {
        if (ref === this.temporalSel()) this.cargandoPerfiles.set(false);
        this.ui.error('No se pudieron cargar los perfiles documentales', e);
      },
    });
  }

  cambiarTemporal(ref: number | null): void {
    if (ref === this.temporalSel()) return;
    this.temporalSel.set(ref);
    this.perfiles.set([]);
    this.cargarPerfiles();
  }

  private nombreTemporal(ref: number | null | undefined): string | null {
    if (ref == null) return null;
    return this.temporales().find(t => t.id === ref)?.nombre_display ?? `Temporal #${ref}`;
  }
}
