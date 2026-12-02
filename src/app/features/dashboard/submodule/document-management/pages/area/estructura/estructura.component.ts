import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { forkJoin, of } from 'rxjs';
import { catchError, debounceTime, map, startWith } from 'rxjs/operators';
import { NestedTreeControl } from '@angular/cdk/tree';
import { MatTreeModule, MatTreeNestedDataSource } from '@angular/material/tree';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import Swal from 'sweetalert2';

import { mensajeDeError } from '@/app/shared/utils/mensaje-error';
import { armarArbol, textoPlazo } from './estructura.mapeo';
import { DocumentTypeNode, EstructuraService, PermisosEstructura, RenewalMode } from './estructura.service';
import { Jerarquia3d } from './jerarquia-3d/jerarquia-3d';
import { buscar, hallar, podar, resumir } from './jerarquia-3d/jerarquia-3d.layout';
import { RetencionTab, editarPlazo } from './retencion/retencion-tab';
import { describirFuente, esCarpeta, fuentesDeCarpeta, infoFuente } from './tipo-asistente/tipo-asistente.modelo';
import type { Clase } from './tipo-asistente/tipo-asistente';

export type VistaJerarquia = '3d' | 'lista';
type Pestana = 'estructura' | 'retencion';

const CLAVE_VISTA = 'docs.estructura.vista';
const CONTEXTO = 'TuApo';

const RENOVACION: Record<RenewalMode, string> = {
  NONE: 'No vence',
  FIXED_PERIOD: 'Período fijo desde la carga',
  ANNUAL: 'Vencimiento anual fijo',
  CUSTOM_DATE: 'Fecha que define quien sube',
};

/**
 * Estructura Documental: los 141 tipos de `table_document_type` como árbol 3D o lista, con un panel para ver y
 * cambiar cada uno, y la retención por tipo en su propia pestaña. Nada se borra: desactivar es la salida.
 */
@Component({
  selector: 'app-estructura',
  standalone: true,
  imports: [
    ReactiveFormsModule, RouterLink, MatTreeModule, MatButtonModule, MatButtonToggleModule, MatDialogModule, MatDividerModule, MatIconModule,
    MatMenuModule, MatProgressBarModule, MatProgressSpinnerModule, MatTooltipModule, Jerarquia3d, RetencionTab,
  ],
  templateUrl: './estructura.component.html',
  styleUrl: './estructura.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EstructuraComponent implements OnInit {
  private readonly api = inject(EstructuraService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialog = inject(MatDialog);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly treeControl = new NestedTreeControl<DocumentTypeNode>(n => n.subtypes || []);
  readonly dataSource = new MatTreeNestedDataSource<DocumentTypeNode>();

  readonly contexto = CONTEXTO;
  readonly pestana = toSignal(this.route.queryParamMap.pipe(map(q => (q.get('tab') === 'retencion' ? 'retencion' : 'estructura') as Pestana)), { initialValue: 'estructura' as Pestana });

  readonly loading = signal(false);
  readonly cargado = signal(false);
  readonly errorCarga = signal<string | null>(null);
  readonly arbol = signal<DocumentTypeNode[]>([]);
  /** Si no se pudieron leer, se deja intentar: el backend responde igual y el error se explica. */
  readonly permisos = signal<PermisosEstructura>({ estructura: true, referencias: true, retencionPreview: false });
  readonly seleccionadoId = signal<number | null>(null);
  readonly vista = signal<VistaJerarquia>(this.vistaGuardada());

  readonly busqueda = new FormControl('', { nonNullable: true });
  readonly texto = toSignal(this.busqueda.valueChanges.pipe(debounceTime(150), startWith('')), { initialValue: '' });
  readonly resultadosAbiertos = signal(true);

  readonly esCarpeta = esCarpeta;
  readonly describirFuente = describirFuente;
  readonly infoFuente = infoFuente;
  readonly fuentesDeCarpeta = fuentesDeCarpeta;
  readonly textoPlazo = textoPlazo;

  readonly resumen = computed(() => resumir(this.arbol()));
  readonly hallados = computed(() => buscar(this.arbol(), this.texto()));
  readonly idsHallados = computed<ReadonlySet<number>>(() => new Set(this.hallados().map(n => n.id)));
  readonly seleccionado = computed(() => {
    const id = this.seleccionadoId();
    return id == null ? null : hallar(this.arbol(), id);
  });
  readonly ruta = computed(() => {
    const id = this.seleccionadoId();
    if (id == null) return [];
    const ruta: DocumentTypeNode[] = [];
    const bajar = (ns: DocumentTypeNode[]): boolean => ns.some(n => {
      ruta.push(n);
      if (n.id === id || bajar(n.subtypes ?? [])) return true;
      ruta.pop();
      return false;
    });
    bajar(this.arbol());
    return ruta;
  });
  readonly totalDebajo = computed(() => {
    const contar = (n: DocumentTypeNode): number => (n.subtypes ?? []).reduce((s, h) => s + 1 + contar(h), 0);
    const n = this.seleccionado();
    return n ? contar(n) : 0;
  });

  ngOnInit(): void {
    this.busqueda.valueChanges.pipe(debounceTime(150), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.pintarLista());
    this.loadTree();
  }

  loadTree(): void {
    this.loading.set(true);
    this.errorCarga.set(null);
    forkJoin({ filas: this.api.tipos(), permisos: this.api.permisos().pipe(catchError(() => of(null))) })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ filas, permisos }) => {
          if (permisos) this.permisos.set(permisos);
          this.arbol.set(armarArbol(filas ?? []));
          const sel = this.seleccionadoId();
          if (sel != null && !hallar(this.arbol(), sel)) this.seleccionadoId.set(null);
          this.pintarLista();
          this.loading.set(false);
          this.cargado.set(true);
        },
        error: err => {
          this.loading.set(false);
          this.cargado.set(true);
          this.errorCarga.set(mensajeDeError(err, 'No se pudieron traer los tipos documentales.'));
        },
      });
  }

  private pintarLista(): void {
    const nodos = podar(this.arbol(), this.busqueda.value);
    this.dataSource.data = [];
    this.dataSource.data = nodos;
    this.treeControl.dataNodes = nodos;
    this.treeControl.expandAll();
  }

  hasChild = (_: number, n: DocumentTypeNode) => !!n.subtypes && n.subtypes.length > 0;

  cambiarPestana(p: Pestana): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { tab: p === 'retencion' ? 'retencion' : null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  cambiarVista(v: VistaJerarquia): void {
    this.vista.set(v);
    try { localStorage.setItem(CLAVE_VISTA, v); } catch { /* sin almacenamiento: solo no se recuerda */ }
  }

  private vistaGuardada(): VistaJerarquia {
    try { return localStorage.getItem(CLAVE_VISTA) === 'lista' ? 'lista' : '3d'; } catch { return '3d'; }
  }

  elegir(id: number | null): void { this.seleccionadoId.set(id); }

  elegirHallado(n: DocumentTypeNode): void {
    this.seleccionadoId.set(n.id);
    this.busqueda.setValue('');
  }

  alSalirDelBuscador(e: FocusEvent): void {
    if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) this.resultadosAbiertos.set(false);
  }

  limpiarBusqueda(): void { this.busqueda.setValue(''); }
  expandirTodo(): void { this.treeControl.expandAll(); }
  contraerTodo(): void { this.treeControl.collapseAll(); }

  textoRenovacion(n: DocumentTypeNode): string {
    const c = n.renewal_config;
    if (!c || !c.mode) return RENOVACION.NONE;
    let t = RENOVACION[c.mode] ?? c.mode;
    if (c.mode === 'FIXED_PERIOD' && c.validityDays) t += ` · ${c.validityDays} días`;
    if (c.mode === 'ANNUAL' && c.annualExpiryDate) t += ` · cada ${c.annualExpiryDate}`;
    return t;
  }

  condiciones(n: DocumentTypeNode): string[] {
    const a = n.acceptance_conditions;
    if (!a) return [];
    const out: string[] = [];
    if (a.requiresPhoto) out.push('Lleva foto');
    if (a.requiresSignature) out.push('Lleva firma');
    if (a.minPages) out.push(`Mínimo ${a.minPages} páginas`);
    if (a.maxPages) out.push(`Máximo ${a.maxPages} páginas`);
    if (a.requiredFields?.length) out.push(`${a.requiredFields.length} datos obligatorios`);
    if (a.mustContainPhrases?.length) out.push(`${a.mustContainPhrases.length} frases que debe contener`);
    if (a.blockOnFailure) out.push('Rechaza si no cumple');
    return out;
  }

  /** ¿Hay algo guardado que todavía nadie aplica? Para decirlo en el panel. */
  tieneDefinicion(n: DocumentTypeNode): boolean {
    return !!n.renewal_config || !!n.is_required || this.condiciones(n).length > 0;
  }

  nuevo(clase: Clase = 'documento'): void {
    const sel = this.seleccionado();
    const padre = sel ? (esCarpeta(sel) ? sel.id : sel.parent_id) : null;
    void this.abrirAsistente({ padreId: padre ?? null, clase });
  }

  agregarDentro(n: DocumentTypeNode, clase: Clase = 'documento'): void { void this.abrirAsistente({ padreId: n.id, clase }); }
  editNode(n: DocumentTypeNode): void { void this.abrirAsistente({ editar: n }); }

  async toggleStatus(n: DocumentTypeNode): Promise<void> {
    if (n.codigo) return;
    const activar = !n.estado;
    if (!activar) {
      const docs = n.documentos ?? 0;
      const r = await Swal.fire({
        title: `¿Desactivar «${n.name}»?`,
        text: `Deja de ofrecerse en el clasificador. ${docs ? `Sus ${docs.toLocaleString('es-CO')} documentos no se tocan.` : 'No se borra nada.'} Se puede volver a activar.`,
        icon: 'warning', showCancelButton: true, confirmButtonText: 'Sí, desactivar', cancelButtonText: 'Cancelar',
      });
      if (!r.isConfirmed) return;
    }
    this.loading.set(true);
    this.api.editar(n.id, { activo: activar }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        void Swal.fire({ icon: 'success', title: activar ? 'Activado' : 'Desactivado', timer: 1500, showConfirmButton: false, toast: true, position: 'top-end' });
        this.loadTree();
      },
      error: err => {
        this.loading.set(false);
        void Swal.fire('No se pudo cambiar', mensajeDeError(err, 'Intenta de nuevo.'), 'error');
      },
    });
  }

  async editarRetencion(n: DocumentTypeNode): Promise<void> {
    const hecho = await editarPlazo(this.dialog, this.api, { id: n.id, nombre: n.name, dias: n.retention_days ?? 0 }, this.permisos().retencionPreview);
    if (hecho) this.loadTree();
  }

  private async abrirAsistente(o: { padreId?: number | null; clase?: Clase; editar?: DocumentTypeNode }): Promise<void> {
    const { TipoAsistente } = await import('./tipo-asistente/tipo-asistente');
    this.dialog.open(TipoAsistente, {
      width: '760px', maxWidth: '96vw', maxHeight: '94vh', autoFocus: 'first-tabbable',
      data: { raices: this.arbol(), puedeReferencias: this.permisos().referencias, contexto: CONTEXTO, padreId: o.padreId ?? null, clase: o.clase, editar: o.editar },
    }).afterClosed().subscribe(res => { if (res) this.loadTree(); });
  }

  async manageReferences(n: DocumentTypeNode): Promise<void> {
    const { Referencias } = await import('./referencias/referencias');
    this.dialog.open(Referencias, {
      width: '820px', maxWidth: '95vw', maxHeight: '95vh',
      data: { node: n, puede: this.permisos().referencias },
    }).afterClosed().subscribe(res => { if (res) this.loadTree(); });
  }
}
