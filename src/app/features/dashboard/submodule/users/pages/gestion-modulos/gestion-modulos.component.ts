import { Component, OnInit, ChangeDetectionStrategy, ViewChild, signal, computed } from '@angular/core';
import { SharedModule } from '@/app/shared/shared.module';
import { ModulosService, ModuloCreateDTO } from '../../services/modulos/modulos.service';
import { MatTree, MatTreeModule } from '@angular/material/tree';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { ChangeDetectorRef } from '@angular/core';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatDialog } from '@angular/material/dialog';
import { ModuloDialogComponent } from './components/modulo-dialog/modulo-dialog.component';
import { forkJoin } from 'rxjs';
import Swal from 'sweetalert2';

interface ModuloNode {
  id: string;
  nombre: string;
  ruta?: string | null;
  icono?: string | null;
  orden?: number;
  modulo_padre?: string | null;
  submodulos?: ModuloNode[];
}

@Component({
  selector: 'app-gestion-modulos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SharedModule, MatTreeModule, MatIconModule, MatButtonModule, MatProgressBarModule],
  templateUrl: './gestion-modulos.component.html',
  styleUrl: './gestion-modulos.component.css'
})
export class GestionModulosComponent implements OnInit {
  @ViewChild(MatTree, { static: true }) tree!: MatTree<ModuloNode>;

  allData = signal<ModuloNode[]>([]);
  loading = signal(false);
  searchTerm = signal('');
  /** Mientras se guarda un reordenamiento no se acepta otro: se pisarían los números. */
  guardandoOrden = signal(false);

  /** Puesto de cada nodo entre sus hermanos, para habilitar subir/bajar. */
  private posiciones = computed(() => {
    const mapa = new Map<string, { indice: number; total: number }>();
    const visitar = (hermanos: ModuloNode[]) => hermanos.forEach((n, indice) => {
      mapa.set(n.id, { indice, total: hermanos.length });
      visitar(n.submodulos ?? []);
    });
    visitar(this.allData());
    return mapa;
  });

  /** El árbol visible deriva de los datos + la búsqueda; no hay que sincronizarlo a mano. */
  dataSource = computed<ModuloNode[]>(() => {
    const term = this.searchTerm();
    const data = this.allData();
    return term ? this.filterTree(data, term) : data;
  });

  constructor(
    private modulosService: ModulosService,
    private cdr: ChangeDetectorRef,
    private dialog: MatDialog
  ) { }

  ngOnInit(): void { this.cargar(); }

  childrenAccessor = (node: ModuloNode) => node.submodulos ?? [];
  hasChild = (_: number, node: ModuloNode) => !!node.submodulos && node.submodulos.length > 0;

  cargar(): void {
    this.loading.set(true);
    this.modulosService.tree().subscribe({
      next: (modulos: any) => {
        this.allData.set(this.ordenar(Array.isArray(modulos) ? modulos : []));
        this.loading.set(false);
        this.expandAllSoon();
      },
      error: () => {
        this.loading.set(false);
        Swal.fire({ icon: 'error', title: 'Error', text: 'Error cargando módulos' });
      }
    });
  }

  // ===== Stats (para tira informativa) =====
  totalModulos = computed(() => this.countNodes(this.allData()));
  modulosRaiz = computed(() => this.allData().length);
  profundidadMax = computed(() => this.depth(this.allData(), 0));

  private countNodes(nodes: ModuloNode[]): number {
    return nodes.reduce((acc, n) => acc + 1 + this.countNodes(n.submodulos ?? []), 0);
  }
  private depth(nodes: ModuloNode[], current: number): number {
    if (!nodes.length) return current;
    return Math.max(...nodes.map(n => this.depth(n.submodulos ?? [], current + 1)));
  }

  // ===== Búsqueda inline =====
  onSearch(value: string): void {
    this.searchTerm.set((value || '').trim().toLowerCase());
    this.expandAllSoon();
  }

  limpiarBusqueda(): void {
    this.searchTerm.set('');
    this.expandAllSoon();
  }

  private filterTree(nodes: ModuloNode[], term: string): ModuloNode[] {
    const out: ModuloNode[] = [];
    for (const n of nodes) {
      const matchSelf =
        (n.nombre || '').toLowerCase().includes(term) ||
        (n.ruta || '').toLowerCase().includes(term);
      const childrenFiltered = n.submodulos?.length ? this.filterTree(n.submodulos, term) : [];
      if (matchSelf || childrenFiltered.length) {
        out.push({ ...n, submodulos: matchSelf ? n.submodulos : childrenFiltered });
      }
    }
    return out;
  }

  /** Expande todo el árbol apenas se haya renderizado */
  private expandAllSoon(): void {
    queueMicrotask(() => {
      if (!this.tree) return;
      const anyTree = this.tree as any;
      if (typeof anyTree.expandAll === 'function') {
        anyTree.expandAll();
      } else {
        this.expandNodesRec(this.dataSource());
      }
      // La expansión del árbol es imperativa (no pasa por signals): hay que pedir el repintado.
      this.cdr.markForCheck();
    });
  }

  private expandNodesRec(nodes: ModuloNode[]): void {
    const anyTree = this.tree as any;
    for (const n of nodes) {
      if (this.hasChild(0, n)) {
        if (typeof anyTree.expand === 'function') anyTree.expand(n);
        if (n.submodulos?.length) this.expandNodesRec(n.submodulos);
      }
    }
  }

  // ===== CRUD (Optimistic UI) =====
  async crear(parent?: ModuloNode): Promise<void> {
    const nextOrden = this.nextOrdenForParent(parent?.id ?? null);
    const vals = await this.promptModulo({
      title: parent ? 'Nuevo submódulo' : 'Nuevo módulo',
      parentName: parent?.nombre,
      parentRuta: parent?.ruta ?? null,
      orden: nextOrden,
      autoOrden: true
    });
    if (!vals) return;

    const tmpId = `tmp-${Date.now()}`;
    const nuevo: ModuloNode = {
      id: tmpId,
      nombre: vals.nombre,
      ruta: vals.ruta || null,
      icono: vals.icono || 'widgets',
      orden: vals.orden ?? nextOrden,
      modulo_padre: parent?.id ?? null,
      submodulos: []
    };

    this.allData.update(d => this.withInsertedChild(d, parent?.id ?? null, nuevo));
    this.flashNode(tmpId);

    const dto: ModuloCreateDTO = {
      nombre: vals.nombre,
      ruta: vals.ruta || null,
      icono: vals.icono || 'widgets',
      orden: vals.orden ?? nextOrden,
      modulo_padre: parent?.id ?? null
    };

    this.modulosService.create(dto).subscribe({
      next: (real) => {
        this.allData.update(d => this.withUpdatedNode(d, tmpId, n => ({ ...n, id: real.id })));
        this.expandAllSoon();
        this.flashNode(real.id);
        this.avisarMenu();
        Swal.fire({ icon: 'success', title: 'Creado', text: 'Módulo creado correctamente', timer: 1500, showConfirmButton: false });
      },
      error: (err) => {
        this.allData.update(d => this.withDeletedNode(d, tmpId));
        const msg = err?.error?.nombre?.[0] || err?.error?.detail || 'Error creando el módulo';
        Swal.fire({ icon: 'error', title: 'Error', text: msg });
      }
    });
  }

  async editar(node: ModuloNode): Promise<void> {
    const original: ModuloNode = { ...node };
    // El árbol llega con `moduloPadre` (camelCase), así que `node.modulo_padre` no sirve
    // para ubicar al padre: se busca en el propio árbol.
    const padreId = this.findParentId(this.allData(), node.id);
    const padre = padreId ? this.findNode(this.allData(), padreId) : null;
    const hermanos = this.hermanos(padreId);
    const posicion = hermanos.findIndex(h => h.id === node.id) + 1;
    const vals = await this.promptModulo({
      title: 'Editar módulo',
      parentName: padre?.nombre,
      parentRuta: padre?.ruta ?? null,
      nombre: node.nombre,
      ruta: node.ruta ?? '',
      icono: node.icono ?? 'widgets',
      orden: posicion,
      totalHermanos: hermanos.length,
      autoOrden: false
    });
    if (!vals) return;

    // El campo es la posición pedida, no un número suelto: se acota al nivel (0 o
    // menos = primero) y el reordenamiento corre a los demás.
    const destino = vals.orden == null || `${vals.orden}` === ''
      ? posicion
      : Math.min(Math.max(Math.round(Number(vals.orden)) || 1, 1), hermanos.length);

    this.allData.update(d => this.withUpdatedNode(d, node.id, n => ({
      ...n,
      nombre: vals.nombre,
      ruta: vals.ruta || null,
      icono: vals.icono || 'widgets'
    })));
    this.flashNode(node.id);

    // Sin `orden`: el backend conserva el actual y la posición la guarda aplicarOrden().
    const dto: ModuloCreateDTO = {
      nombre: vals.nombre,
      ruta: vals.ruta || null,
      icono: vals.icono || 'widgets',
      modulo_padre: padreId
    };

    this.modulosService.update(node.id, dto).subscribe({
      next: () => {
        this.expandAllSoon();
        this.flashNode(node.id);
        if (destino !== posicion) {
          const ids = hermanos.map(h => h.id).filter(id => id !== node.id);
          ids.splice(destino - 1, 0, node.id);
          this.aplicarOrden(ids, node.id);
          return;
        }
        this.avisarMenu();
        Swal.fire({ icon: 'success', title: 'Actualizado', text: 'Módulo actualizado', timer: 1500, showConfirmButton: false });
      },
      error: (err) => {
        this.allData.update(d => this.withUpdatedNode(d, node.id, _ => original));
        const msg = err?.error?.nombre?.[0] || err?.error?.detail || 'Error actualizando el módulo';
        Swal.fire({ icon: 'error', title: 'Error', text: msg });
      }
    });
  }

  eliminar(node: ModuloNode): void {
    const parentId = this.findParentId(this.allData(), node.id);

    Swal.fire({
      icon: 'warning',
      title: 'Eliminar módulo',
      text: `¿Eliminar "${node.nombre}"? Esta acción no se puede deshacer.`,
      showCancelButton: true,
      confirmButtonText: 'Sí, eliminar',
      cancelButtonText: 'Cancelar'
    }).then(res => {
      if (!res.isConfirmed) return;

      const snapshot = node;
      this.allData.update(d => this.withDeletedNode(d, node.id));

      this.modulosService.remove(node.id).subscribe({
        next: () => {
          this.avisarMenu();
          Swal.fire({ icon: 'success', title: 'Eliminado', text: 'Módulo eliminado', timer: 1500, showConfirmButton: false });
        },
        error: (err) => {
          this.allData.update(d => this.withInsertedChild(d, parentId, snapshot));
          const msg = err?.error?.detail || 'No se pudo eliminar (revise dependencias)';
          Swal.fire({ icon: 'error', title: 'Error', text: msg });
        }
      });
    });
  }

  // ===== Orden entre hermanos =====
  esPrimero(node: ModuloNode): boolean {
    return (this.posiciones().get(node.id)?.indice ?? 0) === 0;
  }

  esUltimo(node: ModuloNode): boolean {
    const p = this.posiciones().get(node.id);
    return !p || p.indice === p.total - 1;
  }

  /** Sube (-1) o baja (+1) un módulo un puesto dentro de su nivel. */
  mover(node: ModuloNode, paso: -1 | 1): void {
    if (this.guardandoOrden()) return;
    const ids = this.hermanos(this.findParentId(this.allData(), node.id)).map(h => h.id);
    const desde = ids.indexOf(node.id);
    const hasta = desde + paso;
    if (desde < 0 || hasta < 0 || hasta >= ids.length) return;
    ids.splice(desde, 1);
    ids.splice(hasta, 0, node.id);
    this.aplicarOrden(ids, node.id);
  }

  /**
   * Renumera 1..N a los hermanos en el orden dado y guarda solo los que cambian.
   * Así mover uno corre a los demás, y se acaban los órdenes repetidos que dejaron
   * las migraciones (con dos hermanos en el mismo número decidía el nombre).
   */
  private aplicarOrden(ids: string[], movido: string): void {
    const antes = this.allData();
    const cambios = ids
      .map((id, i) => ({ id, orden: i + 1 }))
      .filter(c => this.findNode(antes, c.id)?.orden !== c.orden);
    if (!cambios.length) return;

    const ordenes = new Map(cambios.map(c => [c.id, c.orden]));
    this.allData.set(this.ordenar(this.conOrdenes(antes, ordenes)));
    this.flashNode(movido);

    this.guardandoOrden.set(true);
    forkJoin(cambios.map(c => this.modulosService.patch(c.id, { orden: c.orden }))).subscribe({
      next: () => {
        this.guardandoOrden.set(false);
        this.avisarMenu();
      },
      error: () => {
        this.guardandoOrden.set(false);
        // Algunos PATCH pudieron entrar y otros no: se relee el árbol en vez de adivinar.
        this.cargar();
        Swal.fire({ icon: 'error', title: 'Error', text: 'No se pudo guardar el nuevo orden' });
      }
    });
  }

  /** Mismo criterio que el backend (orden y, a igualdad, nombre): lo que se ve aquí es el menú. */
  private ordenar(nodes: ModuloNode[]): ModuloNode[] {
    return [...nodes]
      .sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0) || (a.nombre || '').localeCompare(b.nombre || '', 'es'))
      .map(n => n.submodulos?.length ? { ...n, submodulos: this.ordenar(n.submodulos) } : n);
  }

  private conOrdenes(nodes: ModuloNode[], ordenes: Map<string, number>): ModuloNode[] {
    return nodes.map(n => ({
      ...n,
      orden: ordenes.get(n.id) ?? n.orden,
      submodulos: n.submodulos?.length ? this.conOrdenes(n.submodulos, ordenes) : n.submodulos
    }));
  }

  /** El menú lateral cachea el árbol; este evento le pide releerlo sin recargar la página. */
  private avisarMenu(): void {
    window.dispatchEvent(new Event('menu-modulos-actualizado'));
  }

  // ===== UI helpers =====
  countHijos(node: ModuloNode): number {
    return node.submodulos?.length ?? 0;
  }

  private flashNode(id: string) {
    setTimeout(() => {
      const el = document.querySelector(`[data-node-id="${id}"]`) as HTMLElement | null;
      if (!el) return;
      el.classList.add('flash');
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      setTimeout(() => el.classList.remove('flash'), 1200);
    }, 0);
  }

  private nextOrdenForParent(parentId: string | null): number {
    const siblings = this.hermanos(parentId);
    if (!siblings.length) return 0;
    return Math.max(...siblings.map(s => s.orden ?? 0)) + 1;
  }

  private hermanos(parentId: string | null): ModuloNode[] {
    return parentId == null
      ? this.allData()
      : (this.findNode(this.allData(), parentId)?.submodulos ?? []);
  }

  private findNode(nodes: ModuloNode[], id: string): ModuloNode | null {
    for (const n of nodes) {
      if (n.id === id) return n;
      if (n.submodulos?.length) {
        const f = this.findNode(n.submodulos, id);
        if (f) return f;
      }
    }
    return null;
  }

  // ===== Árbol helpers =====
  private withInsertedChild(nodes: ModuloNode[], parentId: string | null, child: ModuloNode): ModuloNode[] {
    if (parentId == null) return [...nodes, child];
    let changed = false;
    const out = nodes.map(n => {
      if (n.id === parentId) { changed = true; return { ...n, submodulos: [...(n.submodulos ?? []), child] }; }
      if (n.submodulos?.length) {
        const ns = this.withInsertedChild(n.submodulos, parentId, child);
        if (ns !== n.submodulos) { changed = true; return { ...n, submodulos: ns }; }
      }
      return n;
    });
    return changed ? out : nodes;
  }

  private withUpdatedNode(nodes: ModuloNode[], id: string, updater: (n: ModuloNode) => ModuloNode): ModuloNode[] {
    let changed = false;
    const walk = (arr: ModuloNode[]): ModuloNode[] =>
      arr.map(n => {
        if (n.id === id) { changed = true; return updater(n); }
        if (n.submodulos?.length) {
          const ns = walk(n.submodulos);
          if (ns !== n.submodulos) { changed = true; return { ...n, submodulos: ns }; }
        }
        return n;
      });
    const res = walk(nodes);
    return changed ? res : nodes;
  }

  private withDeletedNode(nodes: ModuloNode[], id: string): ModuloNode[] {
    let changed = false;
    const walk = (arr: ModuloNode[]): ModuloNode[] => {
      const next: ModuloNode[] = [];
      for (const n of arr) {
        if (n.id === id) { changed = true; continue; }
        if (n.submodulos?.length) {
          const ns = walk(n.submodulos);
          if (ns !== n.submodulos) { changed = true; next.push({ ...n, submodulos: ns }); continue; }
        }
        next.push(n);
      }
      return next;
    };
    const res = walk(nodes);
    return changed ? res : nodes;
  }

  private findParentId(nodes: ModuloNode[], id: string, parent: string | null = null): string | null {
    for (const n of nodes) {
      if (n.id === id) return parent;
      if (n.submodulos?.length) {
        const found = this.findParentId(n.submodulos, id, n.id);
        if (found !== null) return found;
      }
    }
    return null;
  }

  private async promptModulo(initial: {
    title: string;
    parentName?: string;
    parentRuta?: string | null;
    nombre?: string;
    ruta?: string;
    icono?: string;
    orden?: number;
    totalHermanos?: number;
    autoOrden?: boolean;
  }): Promise<{ nombre: string; ruta?: string; icono?: string; orden?: number } | null> {
    const dialogRef = this.dialog.open(ModuloDialogComponent, {
      width: '560px',
      maxWidth: '95vw',
      panelClass: 'sf-filters-dialog-panel',
      backdropClass: 'sf-filters-backdrop',
      disableClose: true,
      autoFocus: 'first-tabbable',
      data: initial
    });

    const result = await dialogRef.afterClosed().toPromise();
    return result || null;
  }
}
