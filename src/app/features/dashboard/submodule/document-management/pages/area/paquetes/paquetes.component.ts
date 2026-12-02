import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import { BadgeCelda, ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import { ArbolService, TipoNodo } from '../arbol/arbol.service';
import { PaqueteResumen, PaquetesService, SubirRespuesta } from './paquetes.service';

const LIMITE = 100;

export function badgeEstadoPaquete(estado: string): BadgeCelda {
  if (estado === 'COMPLETO') return { texto: 'Completo', tono: 'ok' };
  if (estado === 'EN_REVISION') return { texto: 'En revisión', tono: 'info' };
  return { texto: 'Pendiente', tono: 'warn' };
}

/** Paquetes: lo que llegó de cada persona, por cédula, antes de volverse documentos. */
@Component({
  selector: 'app-area-paquetes',
  standalone: true,
  imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, TablaEstandarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './paquetes.component.html',
  styleUrl: './paquetes.component.css',
})
export class PaquetesComponent implements OnInit {
  private readonly api = inject(PaquetesService);
  private readonly arbol = inject(ArbolService);
  private readonly router = inject(Router);
  private readonly ruta = inject(ActivatedRoute);

  q = '';
  estado: string | null = null;
  readonly filas = signal<PaqueteResumen[]>([]);
  readonly total = signal(0);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);

  readonly subiendo = signal(false);
  readonly abierto = signal(false);
  readonly resultado = signal<SubirRespuesta | null>(null);
  readonly errorSubida = signal<string | null>(null);
  readonly tipos = signal<TipoNodo[]>([]);
  readonly elegidos = signal<File[]>([]);
  cedula = '';
  nombre = '';
  tipoSubida: number | null = null;

  readonly columnas: ColumnaTabla<PaqueteResumen>[] = [
    { id: 'cedula', header: 'Cédula', valor: p => p.cedula },
    { id: 'nombre', header: 'Persona', valor: p => p.nombre ?? '' },
    { id: 'estado', header: 'Estado', valor: p => p.estado, badge: p => badgeEstadoPaquete(p.estado) },
    { id: 'archivos', header: 'Archivos', valor: p => p.archivos, align: 'right', prioridad: 3 },
    { id: 'piezas', header: 'Documentos', valor: p => p.piezas, align: 'right', prioridad: 2 },
    { id: 'publicadas', header: 'Publicados', valor: p => p.publicadas, align: 'right', prioridad: 2 },
    { id: 'sin', header: 'Sin clasificar', valor: p => p.sinClasificar, align: 'right', prioridad: 3 },
    { id: 'fecha', header: 'Último cambio', valor: p => new Date(p.actualizadoEn), formato: p => new Date(p.actualizadoEn).toLocaleString('es-CO'), prioridad: 3 },
  ];
  readonly idFila = (p: PaqueteResumen) => p.id;

  ngOnInit(): void {
    this.consultar();
    this.arbol.arbol(false).subscribe({ next: a => this.tipos.set(a.tipos), error: () => this.tipos.set([]) });
  }

  consultar(): void {
    this.filas.set([]);
    this.cargar(0);
  }

  verMas(): void { this.cargar(this.filas().length); }

  abrir(p: PaqueteResumen): void {
    this.router.navigate([p.id], { relativeTo: this.ruta });
  }

  elegirArchivos(ev: Event): void {
    const i = ev.target as HTMLInputElement;
    this.elegidos.set(Array.from(i.files ?? []));
  }

  subir(): void {
    if (!this.cedula.trim() || !this.elegidos().length) return;
    this.subiendo.set(true);
    this.errorSubida.set(null);
    this.resultado.set(null);
    this.api.subir(this.cedula, this.nombre.trim() || null, this.tipoSubida, this.elegidos()).subscribe({
      next: r => {
        this.resultado.set(r);
        this.subiendo.set(false);
        this.elegidos.set([]);
        this.consultar();
      },
      error: e => {
        this.errorSubida.set(e?.error?.message ?? 'No se pudo subir. Intenta de nuevo.');
        this.subiendo.set(false);
      },
    });
  }

  private cargar(desde: number): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.listar(this.q, this.estado, LIMITE, desde).subscribe({
      next: p => {
        this.filas.update(f => [...f, ...p.items]);
        this.total.set(p.total);
        this.cargando.set(false);
      },
      error: e => {
        this.error.set(e?.error?.message ?? 'No se pudieron cargar los paquetes. Intenta de nuevo.');
        this.cargando.set(false);
      },
    });
  }
}
