import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import { ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import { Cargue, CarguesService, FiltrosCargues, ResumenCargues } from './cargues.service';

const ORIGENES: Record<string, string> = {
  INDIVIDUAL: 'Individual',
  MASIVA_CARPETA: 'Masiva por carpeta',
  HISTORICO: 'Histórico (legado)',
};
const LIMITE = 100;

function isoHoyMenos(dias: number): string {
  const d = new Date(Date.now() - dias * 864e5 - 5 * 36e5);
  return d.toISOString().slice(0, 10);
}

/** Cargues: lo que entra a Gestión Documental, del más nuevo al más viejo. */
@Component({
  selector: 'app-area-cargues',
  standalone: true,
  imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, TablaEstandarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './cargues.component.html',
  styleUrl: './cargues.component.css',
})
export class CarguesComponent implements OnInit {
  private readonly api = inject(CarguesService);

  readonly origenes = Object.entries(ORIGENES).map(([valor, texto]) => ({ valor, texto }));
  filtros: FiltrosCargues = { desde: isoHoyMenos(7), hasta: isoHoyMenos(0) };

  readonly filas = signal<Cargue[]>([]);
  readonly resumen = signal<ResumenCargues | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly siguiente = signal<number | null>(null);

  readonly columnas: ColumnaTabla<Cargue>[] = [
    { id: 'fecha', header: 'Subido', valor: c => new Date(c.subidoEn), formato: c => new Date(c.subidoEn).toLocaleString('es-CO') },
    { id: 'persona', header: 'Persona', valor: c => c.nombre || c.cedula },
    { id: 'cedula', header: 'Cédula', valor: c => c.cedula },
    { id: 'tipo', header: 'Tipo', valor: c => c.tipo },
    { id: 'archivo', header: 'Archivo', valor: c => c.archivo, prioridad: 2 },
    { id: 'origen', header: 'Origen', valor: c => ORIGENES[c.origen] ?? c.origen,
      badge: c => ({ texto: ORIGENES[c.origen] ?? c.origen, tono: c.origen === 'INDIVIDUAL' ? 'info' : c.origen === 'HISTORICO' ? 'neutro' : 'violet' }) },
    { id: 'ocr', header: 'Lectura', valor: c => c.ocr, prioridad: 3,
      badge: c => c.ocr === 'DONE' ? { texto: 'Leído', tono: 'ok' } : c.ocr === 'FAILED' ? { texto: 'Falló', tono: 'danger' }
        : c.ocr === 'PENDING' ? { texto: 'Pendiente', tono: 'warn' } : { texto: 'No aplica', tono: 'neutro' } },
  ];

  readonly idFila = (c: Cargue) => c.versionId;

  ngOnInit(): void { this.consultar(); }

  consultar(): void {
    this.filas.set([]);
    this.siguiente.set(null);
    this.cargar(null);
    this.resumen.set(null);
    this.api.resumen(this.filtros).subscribe({ next: r => this.resumen.set(r), error: () => this.resumen.set(null) });
  }

  verMas(): void { this.cargar(this.siguiente()); }

  textoOrigen(clave: string): string { return ORIGENES[clave] ?? clave; }
  entradas(r: ResumenCargues) { return Object.entries(r.porOrigen); }

  private cargar(cursor: number | null): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.listar(this.filtros, cursor, LIMITE).subscribe({
      next: p => {
        this.filas.update(f => [...f, ...p.items]);
        this.siguiente.set(p.siguiente === '' ? null : p.siguiente);
        this.cargando.set(false);
      },
      error: e => {
        this.error.set(e?.error?.message ?? 'No se pudieron cargar los cargues. Intenta de nuevo.');
        this.cargando.set(false);
      },
    });
  }
}
