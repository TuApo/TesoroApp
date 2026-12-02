import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatTabsModule } from '@angular/material/tabs';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';

import { StandardFilterTable } from '@/app/shared/components/standard-filter-table/standard-filter-table';
import { ColumnDefinition } from '@/app/shared/models/advanced-table-interface';
import { FarmsComponent } from '@/app/features/dashboard/submodule/farms/pages/farms/farms.component';
import {
  CentroVacante, EmpresaVacante, OficinaTemporal, ParametrizacionVacantesService, RolContactoInfo,
} from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import {
  Temporal, TemporalesService,
} from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/temporales.service';
import {
  GestorCorreosDialogComponent, GestorCorreosDialogData,
} from '../../compartido/dialogos/gestor-correos-dialog.component';
import {
  CargaGestoresDialogComponent, CargaGestoresDialogData,
} from '../../compartido/dialogos/carga-gestores-dialog.component';
import { PaginaParametrizacionComponent } from '../../compartido/pagina-parametrizacion.component';
import { crearAccionesOrg } from '../compartido-org/acciones-org';

/**
 * /dashboard/parametrizacion/organizacion/centros
 *
 * Extraído de la pestaña «Centros de costo» de la pantalla vieja `ParametrizacionVacantesComponent`
 * (solo los DATOS del centro; áreas, cargos, seguros y pago del centro son de Vacantes):
 * - «Datos del centro»: la pantalla de /dashboard/farms/management-farms embebida (maestro).
 *   Crear, editar y habilitar/excluir el centro de vacantes vive en UN solo sitio:
 *   Vacantes › Centros habilitados (CORRECTOR, 27-nov-2026; antes también estaba aquí como
 *   «Alcance de vacantes», con los mismos endpoints).
 * - «Gestor y correos»: la misma cascada con las columnas de contacto y el diálogo por centro.
 * - «Carga masiva de gestores»: el diálogo de carga masiva.
 *
 * La selección de empresas es UNA sola para las pestañas (mismas señales que la vieja).
 */
@Component({
  selector: 'app-param-org-centros',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PaginaParametrizacionComponent, StandardFilterTable, FarmsComponent, NgTemplateOutlet, RouterLink,
    MatTabsModule, MatIconModule, MatButtonModule, MatTooltipModule, MatSlideToggleModule,
    MatProgressSpinnerModule, MatFormFieldModule, MatSelectModule,
  ],
  templateUrl: './centros.component.html',
  styleUrls: ['../compartido-org/organizacion.css', './centros.component.css'],
})
export class CentrosComponent implements OnInit {
  private svc = inject(ParametrizacionVacantesService);
  private temporalesSvc = inject(TemporalesService);
  private route = inject(ActivatedRoute);
  private acc = crearAccionesOrg();

  readonly pageSizeOptions = [10, 25, 50, 100];

  /**
   * Áreas y seguros del centro viven en Vacantes › Centros (F-VAC1, convención `?pestana=`,
   * ver _coordinacion/solicitudes-F-VAC1.md).
   */
  readonly rutaVacantesCentros = '/dashboard/parametrizacion/vacantes/centros';

  /**
   * Pestaña por URL (`?pestana=`): `maestro` | `datos` | `alcance` (Datos del centro; `alcance` se
   * conserva por compatibilidad) | `gestor` | `carga`.
   * Con `empresa=<empresa_usuaria_ref>` deja la empresa elegida y con `centro=<id>` (solo en
   * `gestor`) abre el diálogo de gestor y correos de ese centro cuando llega el listado.
   */
  tabActivo = signal(0);
  private centroPendiente: number | null = null;

  temporales = signal<Temporal[]>([]);
  empresas = signal<EmpresaVacante[]>([]);

  // Cascada EMPRESA -> CENTRO. La empresa seleccionada manda; al cambiarla se limpian
  // los centros para que no queden visibles los de la anterior ni un instante.
  // Multi-seleccion: una, varias o todas. El filtro va por REFERENCIA, nunca por nombre.
  empresasSel = signal<number[]>([]);
  /** Texto del buscador del selector. Filtra la lista mientras se escribe. */
  buscadorEmpresa = signal('');
  centros = signal<CentroVacante[]>([]);
  verNoHabilitados = signal(false);
  cargandoCentros = signal(false);

  // ── Gestor y correos de los centros ───────────────────────────────────────
  /** Lo decide el backend (rol ADMIN/GERENCIA) y lo vuelve a exigir al guardar. */
  puedeEditarContactos = signal(false);
  oficinasCatalogo = signal<OficinaTemporal[]>([]);
  rolesContacto = signal<RolContactoInfo[]>([]);

  readonly colCentros: ColumnDefinition[] = [
    { name: 'actions', header: 'Acciones', type: 'custom', stickyStart: true, width: '200px', filterable: false },
    { name: 'empresa_nombre', header: 'Empresa', type: 'text', filterable: true, width: '22%' },
    { name: 'finca', header: 'Centro / Finca', type: 'text', filterable: true, stickyStart: true, width: '24%' },
    { name: 'ccostos', header: 'Cód. costo', type: 'text', filterable: true },
    { name: 'ciudad', header: 'Ciudad', type: 'text', filterable: true },
    { name: 'direccion', header: 'Dirección', type: 'text', width: '26%' },
    { name: 'gestorTxt', header: 'Gestor', type: 'status', filterable: true,
      statusConfig: { 'Sin gestor': { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
    { name: 'telefono_gestor', header: 'Teléfono', type: 'text', filterable: true },
    { name: 'oficina_responsable', header: 'Oficina', type: 'text', filterable: true },
    { name: 'correos_activos', header: '# Correos', type: 'number', align: 'right' },
    { name: 'areasTxt', header: 'Áreas permitidas', type: 'status',
      statusConfig: { 'Sin áreas': { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
    { name: 'estadoTxt', header: 'En vacantes', type: 'status',
      statusConfig: { 'No habilitado': { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
  ];

  /** Columnas de la pestaña «Gestor y correos»: las de contacto de la tabla vieja. */
  private static readonly COLUMNAS_GESTOR = new Set([
    'actions', 'empresa_nombre', 'finca', 'ccostos', 'ciudad', 'gestorTxt', 'telefono_gestor',
    'oficina_responsable', 'correos_activos', 'estadoTxt',
  ]);

  /** Con más de una empresa seleccionada hace falta saber de cuál es cada centro. */
  colCentrosVisibles = computed<ColumnDefinition[]>(() =>
    this.empresasSel().length > 1
      ? this.colCentros
      : this.colCentros.filter(c => c.name !== 'empresa_nombre'));

  colGestorVisibles = computed<ColumnDefinition[]>(() =>
    this.colCentrosVisibles()
      .filter(c => CentrosComponent.COLUMNAS_GESTOR.has(c.name))
      .map(c => c.name === 'actions' ? { ...c, width: '90px' } : c));

  /** Empresas habilitadas, que son las únicas que pueden tener centros de vacantes. */
  empresasHabilitadas = computed(() => this.empresas().filter(e => e.activo_vacantes));

  /**
   * Buscador "inteligente": ignora tildes, mayúsculas y sufijos societarios, y busca
   * tanto en la razón social como en el nombre del Excel y el NIT. Así "sagaro",
   * "SÁGARO S.A" y "800013638" encuentran la misma empresa.
   */
  empresasFiltradas = computed(() => {
    const q = this.normalizar(this.buscadorEmpresa());
    const base = this.empresasHabilitadas();
    if (!q) return base;
    return base.filter(e => {
      const heno = this.normalizar(`${e.nombre ?? ''} ${e.nombre_excel ?? ''} ${e.nit ?? ''}`);
      // Todas las palabras deben aparecer: "flores ipa" encuentra FLORES IPANEMA.
      return q.split(' ').every(palabra => heno.includes(palabra));
    });
  });

  private normalizar(v: string): string {
    return (v ?? '')
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toUpperCase()
      .replace(/\b(S\.?A\.?S\.?|S\.?A\.?|LTDA\.?|C\.?I\.?)\b/g, ' ')
      .replace(/[^A-Z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** Nombres de las empresas seleccionadas, para títulos y avisos. */
  empresaSelNombre = computed(() => {
    const refs = this.empresasSel();
    if (!refs.length) return null;
    const nombres = refs
      .map(r => this.empresas().find(x => x.empresa_usuaria_ref === r))
      .map(e => e?.nombre ?? e?.nombre_excel ?? '—');
    return nombres.length <= 2 ? nombres.join(' y ') : `${nombres.length} empresas`;
  });

  /** Resumen que se pinta en el campo cerrado (con 19 empresas la lista desborda). */
  resumenSeleccion = computed(() => {
    const refs = this.empresasSel();
    if (!refs.length) return '';
    if (refs.length === 1) {
      const e = this.empresas().find(x => x.empresa_usuaria_ref === refs[0]);
      return e?.nombre ?? e?.nombre_excel ?? `Empresa #${refs[0]}`;
    }
    if (refs.length === this.empresasHabilitadas().length) return `Todas (${refs.length})`;
    return `${refs.length} empresas seleccionadas`;
  });

  ngOnInit(): void {
    this.leerParametrosUrl();
    this.cargarTodo();
  }

  private leerParametrosUrl(): void {
    const q = this.route.snapshot?.queryParamMap;
    if (!q) return;
    switch (q.get('pestana')) {
      case 'datos': case 'maestro': case 'alcance': this.tabActivo.set(0); break;
      case 'gestor': this.tabActivo.set(1); break;
      case 'carga': this.tabActivo.set(2); break;
    }
    const empresa = Number(q.get('empresa'));
    if (q.get('empresa') && Number.isFinite(empresa)) this.empresasSel.set([empresa]);
    const centro = Number(q.get('centro'));
    if (q.get('centro') && Number.isFinite(centro) && this.tabActivo() === 1) this.centroPendiente = centro;
  }

  cargarTodo(): void {
    this.cargarCatalogoContactos();
    this.cargarTemporales();
    this.cargarEmpresas();
    this.cargarCentros();
  }

  /** Para la carga masiva (filtro por temporal). Solo activas, como la vieja al entrar. */
  cargarTemporales(): void {
    this.temporalesSvc.listar(false).subscribe({
      next: r => this.temporales.set(r ?? []),
      error: e => this.acc.error('No se pudieron cargar las temporales', e),
    });
  }

  cargarEmpresas(): void {
    this.svc.listarEmpresas().subscribe({
      next: r => this.empresas.set(r ?? []),
      error: e => this.acc.error('No se pudieron cargar las empresas habilitadas', e),
    });
  }

  /**
   * Al abrir: limpia la búsqueda anterior y pone el foco en el buscador, para poder
   * escribir de inmediato. Al cerrar también limpia.
   */
  alAbrirSelector(abierto: boolean, input?: HTMLInputElement): void {
    this.buscadorEmpresa.set('');
    if (!abierto) return;
    // setTimeout: el panel se monta después de este evento; sin él no hay input al que enfocar.
    setTimeout(() => input?.focus(), 0);
  }

  seleccionarTodas(): void {
    this.empresasSel.set(this.empresasFiltradas().map(e => e.empresa_usuaria_ref));
    this.cargarCentros();
  }

  limpiarSeleccion(): void {
    this.empresasSel.set([]);
    this.centros.set([]);
  }

  /**
   * Al cambiar de empresa se LIMPIA el centro antes de pedir los nuevos. Si no, entre la
   * petición y la respuesta se verían los de la empresa anterior como si fueran de ésta.
   */
  seleccionarEmpresas(refs: number[]): void {
    this.empresasSel.set(refs ?? []);
    this.centros.set([]);
    this.cargarCentros();
  }

  alternarNoHabilitados(ver: boolean): void {
    this.verNoHabilitados.set(ver);
    this.cargarCentros();
  }

  cargarCentros(): void {
    const refs = this.empresasSel();
    if (!refs.length) { this.centros.set([]); return; }
    this.cargandoCentros.set(true);
    this.svc.listarCentros(refs, this.verNoHabilitados()).subscribe({
      next: r => {
        this.centros.set((r ?? []).map(c => ({
          ...c,
          estadoTxt: c.habilitado_vacantes ? 'Habilitado' : 'No habilitado',
          // 'Sin áreas' se resalta: un centro sin áreas no puede llegar a tener cargos
          // ni resolver labor, así que es un hueco que hay que ver de un vistazo.
          areasTxt: c.areas || 'Sin áreas',
          gestorTxt: c.nombre_gestor || 'Sin gestor',
          correos_activos: c.correos_activos ?? 0,
        } as CentroVacante)));
        this.cargandoCentros.set(false);
        this.abrirCentroPendiente();
      },
      error: e => { this.cargandoCentros.set(false); this.acc.error('No se pudieron cargar los centros', e); },
    });
  }

  /** Llegó por enlace con `centro=<id>`: abre su gestor y correos una sola vez. */
  private abrirCentroPendiente(): void {
    if (this.centroPendiente == null) return;
    const c = this.centros().find(x => x.id === this.centroPendiente);
    this.centroPendiente = null;
    if (c) this.gestorYCorreos(c);
  }

  // ── Gestor y correos de los centros ───────────────────────────────────────

  /** Permiso, oficinas y roles: una vez con la pantalla. Si falla, se queda en solo lectura. */
  cargarCatalogoContactos(): void {
    this.svc.permisosContactos().subscribe({
      next: p => this.puedeEditarContactos.set(!!p?.puede_editar),
      error: () => this.puedeEditarContactos.set(false),
    });
    this.svc.oficinas().subscribe({
      next: o => this.oficinasCatalogo.set(o ?? []),
      error: e => this.acc.error('No se pudo cargar el catálogo de oficinas', e),
    });
    this.svc.rolesContacto().subscribe({
      next: r => this.rolesContacto.set(r ?? []),
      error: e => this.acc.error('No se pudieron cargar los roles de correo', e),
    });
  }

  gestorYCorreos(c: CentroVacante): void {
    if (!c.habilitado_vacantes) {
      this.acc.aviso('Solo los centros habilitados para vacantes tienen gestor y correos.', 4000);
      return;
    }
    const data: GestorCorreosDialogData = {
      centro: c, puedeEditar: this.puedeEditarContactos(),
      oficinas: this.oficinasCatalogo(), roles: this.rolesContacto(),
    };
    // maxWidth explicito: el valor por defecto de la app (560px) recortaba la tabla de correos.
    this.acc.dialog.open(GestorCorreosDialogComponent, { width: 'min(860px, 96vw)', maxWidth: '96vw', data })
      .afterClosed().subscribe(guardo => {
        if (guardo) this.acc.ok('Gestor y correos guardados', () => this.cargarCentros());
      });
  }

  cargaMasivaGestores(): void {
    const data: CargaGestoresDialogData = {
      temporales: this.temporales()
        .filter(t => t.id != null)
        .map(t => ({ id: t.id as number, nombre: t.nombre_display })),
      empresas: this.empresas()
        .filter(e => e.activo_vacantes !== false)
        .map(e => ({ ref: e.empresa_usuaria_ref, nombre: e.nombre ?? e.nombre_excel ?? `#${e.empresa_usuaria_ref}`,
                     temporal: e.temporal_config_ref ?? null })),
    };
    this.acc.dialog.open(CargaGestoresDialogComponent, { width: 'min(1140px, 96vw)', maxWidth: '96vw', data, disableClose: true })
      .afterClosed().subscribe(escribio => { if (escribio) this.cargarCentros(); });
  }
}
