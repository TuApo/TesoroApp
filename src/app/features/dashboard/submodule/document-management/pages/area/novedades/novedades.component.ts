import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import { BadgeCelda, ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import { NovedadDetalleDialog } from './novedad-detalle.dialog';
import { ESTADOS_NOVEDAD, EstadoNovedad, FiltrosNovedades, Novedad, NovedadesService } from './novedades.service';
import { ReportarNovedadDialog } from './reportar-novedad.dialog';

const LIMITE = 100;
const TONO_ESTADO: Record<EstadoNovedad, BadgeCelda['tono']> = { ABIERTA: 'warn', EN_CURSO: 'info', BLOQUEADA: 'danger', CERRADA: 'ok' };

/** Bandeja de novedades de documentos: lo que se reporta desde las pantallas documentales. */
@Component({
  selector: 'app-area-novedades',
  standalone: true,
  imports: [FormsModule, MatButtonModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, TablaEstandarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './novedades.component.html',
  styleUrl: './novedades.component.css',
})
export class NovedadesComponent implements OnInit {
  private readonly api = inject(NovedadesService);
  private readonly dialog = inject(MatDialog);

  readonly estados = Object.entries(ESTADOS_NOVEDAD);
  filtros: FiltrosNovedades = { estado: 'ABIERTAS' };

  readonly filas = signal<Novedad[]>([]);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly siguiente = signal<number | null>(null);

  readonly columnas: ColumnaTabla<Novedad>[] = [
    { id: 'numero', header: '#', valor: n => n.id, ancho: '72px' },
    { id: 'estado', header: 'Estado', valor: n => ESTADOS_NOVEDAD[n.estado],
      badge: n => ({ texto: ESTADOS_NOVEDAD[n.estado], tono: TONO_ESTADO[n.estado] }), tarjeta: 'badge' },
    { id: 'categoria', header: 'Novedad', valor: n => n.categoriaNombre ?? n.categoria, tarjeta: 'titulo' },
    { id: 'persona', header: 'Persona', valor: n => n.personaNombre || n.personaCedula || '—', tarjeta: 'subtitulo' },
    { id: 'tipo', header: 'Tipo documental', valor: n => n.tipoNombre ?? '—', prioridad: 2 },
    { id: 'prioridad', header: 'Prioridad', valor: n => n.prioridad,
      badge: n => ({ texto: n.prioridad, tono: n.prioridad === 'URGENTE' ? 'danger' : n.prioridad === 'ALTA' ? 'warn' : 'neutro' }) },
    { id: 'cuando', header: 'Para cuándo', valor: n => (n.inmediato ? 'Inmediato' : n.paraCuando ?? ''), prioridad: 2 },
    { id: 'reporto', header: 'Reportó', valor: n => n.reportadoPorNombre ?? 'Usuario', prioridad: 3 },
    { id: 'fecha', header: 'Creada', valor: n => new Date(n.creadaEn), formato: n => new Date(n.creadaEn).toLocaleString('es-CO'), prioridad: 3 },
  ];

  readonly idFila = (n: Novedad) => n.id;

  ngOnInit(): void { this.consultar(); }

  consultar(): void {
    this.filas.set([]);
    this.siguiente.set(null);
    this.cargar(null);
  }

  verMas(): void { this.cargar(this.siguiente()); }

  abrir(n: Novedad): void {
    this.dialog.open(NovedadDetalleDialog, { data: n.id, width: '760px', maxWidth: '96vw' })
      .afterClosed().subscribe(cambio => { if (cambio) this.consultar(); });
  }

  reportar(): void {
    this.dialog.open(ReportarNovedadDialog, { data: { pantalla: 'Novedades' }, width: '680px', maxWidth: '96vw' })
      .afterClosed().subscribe(n => { if (n) this.consultar(); });
  }

  private cargar(cursor: number | null): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.listar(this.filtros, cursor, LIMITE).subscribe({
      next: p => {
        this.filas.update(f => [...f, ...p.items]);
        this.siguiente.set(p.siguiente);
        this.cargando.set(false);
      },
      error: e => {
        this.error.set(e?.error?.message ?? 'No se pudieron cargar las novedades. Intenta de nuevo.');
        this.cargando.set(false);
      },
    });
  }
}
