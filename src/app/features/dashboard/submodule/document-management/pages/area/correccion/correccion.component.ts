import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Observable } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import { BadgeCelda, ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import { ArbolService, TipoNodo } from '../arbol/arbol.service';
import { Segmento } from '../paquetes/paquetes.service';
import { CorreccionService, DetalleCorreccion, FiltrosCorreccion, ItemCorreccion, ResumenCorreccion } from './correccion.service';

const LIMITE = 100;

const CLASE: Record<string, string> = { PARTIR: 'Pieza para partir', MEZCLADO: 'Documento por revisar' };

function badgeEstado(e: string): BadgeCelda {
  if (e === 'RESUELTO') return { texto: 'Resuelto', tono: 'ok' };
  if (e === 'DESCARTADO') return { texto: 'Descartado', tono: 'neutro' };
  return { texto: 'Pendiente', tono: 'warn' };
}

/** Corrección: lo que quedó para revisar a mano, en un solo lugar. Desde aquí no se borra nada. */
@Component({
  selector: 'app-area-correccion',
  standalone: true,
  imports: [DatePipe, FormsModule, RouterLink, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, TablaEstandarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './correccion.component.html',
  styleUrl: './correccion.component.css',
})
export class CorreccionComponent implements OnInit {
  private readonly api = inject(CorreccionService);
  private readonly arbol = inject(ArbolService);

  filtros: FiltrosCorreccion = { estado: 'PENDIENTE' };
  readonly filas = signal<ItemCorreccion[]>([]);
  readonly total = signal(0);
  readonly resumen = signal<ResumenCorreccion | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);
  readonly detalle = signal<DetalleCorreccion | null>(null);
  readonly ocupado = signal(false);
  readonly tipos = signal<TipoNodo[]>([]);
  readonly partes = signal<Segmento[]>([]);
  readonly simulacion = signal<string | null>(null);
  juntar = false;
  nota = '';
  cedulaNueva = '';

  readonly columnas: ColumnaTabla<ItemCorreccion>[] = [
    { id: 'clase', header: 'Clase', valor: i => CLASE[i.clase] ?? i.clase },
    { id: 'estado', header: 'Estado', valor: i => i.estado, badge: i => badgeEstado(i.estado) },
    { id: 'cedula', header: 'Cédula', valor: i => i.cedula ?? '' },
    { id: 'nombre', header: 'Persona', valor: i => i.nombre ?? '', prioridad: 2 },
    { id: 'tipo', header: 'Tipo', valor: i => i.tipo ?? 'Sin clasificar' },
    { id: 'hojas', header: 'Hojas', valor: i => (i.desde == null ? '' : `${i.desde}-${i.hasta}`), prioridad: 3 },
    { id: 'cambio', header: 'Aviso', valor: i => (i.cambiada ? 'Cambió por otro lado' : ''), prioridad: 3,
      badge: i => (i.cambiada ? { texto: 'Cambió por otro lado', tono: 'warn' } : null) },
    { id: 'motivo', header: 'Motivo', valor: i => i.motivo ?? '', prioridad: 3 },
  ];
  readonly idFila = (i: ItemCorreccion) => i.id;

  ngOnInit(): void {
    this.consultar();
    this.arbol.arbol(false).subscribe({ next: a => this.tipos.set(a.tipos), error: () => this.tipos.set([]) });
  }

  consultar(): void {
    this.filas.set([]);
    this.cargar(0);
    this.api.resumen().subscribe({ next: r => this.resumen.set(r), error: () => this.resumen.set(null) });
  }

  verMas(): void { this.cargar(this.filas().length); }
  texto(c: string): string { return CLASE[c] ?? c; }
  claves(o: Record<string, unknown>): string[] { return Object.keys(o); }

  abrir(i: ItemCorreccion): void {
    this.simulacion.set(null);
    this.nota = '';
    this.cedulaNueva = '';
    this.api.ver(i.id).subscribe({
      next: d => {
        this.detalle.set(d);
        const base = d.item.desde == null ? [] : [{ desde: d.item.desde, hasta: d.item.hasta!, typeId: d.item.typeId }];
        this.partes.set(d.lecturaAjustada.length ? d.lecturaAjustada : base);
      },
      error: e => this.error.set(e?.error?.message ?? 'No se pudo abrir el ítem.'),
    });
  }

  /** Empieza otra parte en la hoja indicada. */
  cortar(indice: number, hoja: number): void {
    const l = [...this.partes()];
    const p = l[indice];
    if (!p || !(hoja > p.desde && hoja <= p.hasta)) return;
    l.splice(indice, 1, { ...p, hasta: hoja - 1 }, { desde: hoja, hasta: p.hasta, typeId: null });
    this.partes.set(l);
    this.simulacion.set(null);
  }

  tipoParte(indice: number, typeId: number): void {
    this.partes.update(l => l.map((p, i) => (i === indice ? { ...p, typeId } : p)));
    this.simulacion.set(null);
  }

  partir(simular: boolean): void {
    const d = this.detalle();
    if (!d) return;
    this.correr(this.api.partir(d.item.id, this.partes(), this.juntar, simular), r => {
      if (!r.ok) { this.error.set(r.mensaje); return; }
      this.simulacion.set(simular ? r.mensaje : null);
      if (!simular) { this.aviso.set(r.mensaje); this.refrescar(d.item); }
    });
  }

  cambiarEstado(estado: string): void {
    const d = this.detalle();
    if (!d) return;
    this.correr(this.api.estado(d.item.id, estado, this.nota.trim() || null), i => { this.aviso.set('Estado actualizado.'); this.refrescar(i); });
  }

  asignar(): void {
    const d = this.detalle();
    if (!d?.item.documentId || !this.cedulaNueva.trim()) return;
    this.correr(this.api.asignar(d.item.documentId, this.cedulaNueva.trim(), this.nota.trim() || null), r => {
      this.aviso.set(`Documento asignado a ${r.nombre || r.despues}.`);
      this.refrescar(d.item);
    });
  }

  private refrescar(i: ItemCorreccion): void { this.abrir(i); this.consultar(); }

  private cargar(desde: number): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.listar(this.filtros, LIMITE, desde).subscribe({
      next: p => { this.filas.update(f => [...f, ...p.items]); this.total.set(p.total); this.cargando.set(false); },
      error: e => { this.error.set(e?.error?.message ?? 'No se pudo cargar la corrección.'); this.cargando.set(false); },
    });
  }

  private correr<T>(obs: Observable<T>, ok: (r: T) => void): void {
    this.ocupado.set(true);
    this.error.set(null);
    obs.subscribe({
      next: r => { this.ocupado.set(false); ok(r); },
      error: e => { this.ocupado.set(false); this.error.set(e?.error?.message ?? 'No se pudo completar. Intenta de nuevo.'); },
    });
  }
}
