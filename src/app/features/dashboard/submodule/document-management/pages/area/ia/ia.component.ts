import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';

import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import { ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import { ConsultaIa, EstadoIa, IaService, RespuestaIa, RestriccionIa } from './ia.service';

/** Preguntar a los expedientes: cada dato trae su documento y solo salen los que el rol puede ver. */
@Component({
  selector: 'app-area-ia',
  standalone: true,
  imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, TablaEstandarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './ia.component.html',
  styleUrl: './ia.component.css',
})
export class IaComponent implements OnInit {
  private readonly api = inject(IaService);

  pregunta = '';
  cedula = '';
  readonly estado = signal<EstadoIa | null>(null);
  readonly respuesta = signal<RespuestaIa | null>(null);
  readonly enviando = signal(false);
  readonly error = signal<string | null>(null);
  readonly consultas = signal<ConsultaIa[]>([]);
  readonly restricciones = signal<RestriccionIa[] | null>(null);
  readonly errorRestriccion = signal<string | null>(null);
  readonly edicion = signal<Record<number, string>>({});

  readonly cobertura = computed(() => {
    const e = this.estado();
    if (!e || !e.documentosActivos) return null;
    const pct = e.documentosIndexados * 100 / e.documentosActivos;
    return `${e.documentosIndexados.toLocaleString('es-CO')} de ${e.documentosActivos.toLocaleString('es-CO')} documentos activos (${pct.toFixed(2)} %) se pueden preguntar hoy.`;
  });

  readonly columnas: ColumnaTabla<ConsultaIa>[] = [
    { id: 'fecha', header: 'Fecha', valor: c => new Date(c.creadoEn), formato: c => new Date(c.creadoEn).toLocaleString('es-CO') },
    { id: 'pregunta', header: 'Consulta', valor: c => c.pregunta },
    { id: 'estado', header: 'Estado', valor: c => c.estado, prioridad: 2 },
  ];
  readonly idConsulta = (c: ConsultaIa) => c.id;

  ngOnInit(): void {
    this.api.estado().subscribe({ next: e => this.estado.set(e), error: () => this.estado.set(null) });
    this.cargarConsultas();
    this.api.restricciones().subscribe({ next: r => this.restricciones.set(r), error: () => this.restricciones.set(null) });
  }

  preguntar(): void {
    const p = this.pregunta.trim();
    if (p.length < 3 || this.enviando()) return;
    this.enviando.set(true);
    this.error.set(null);
    this.api.preguntar(p, this.cedula.trim() || null).subscribe({
      next: r => { this.respuesta.set(r); this.enviando.set(false); this.cargarConsultas(); },
      error: e => { this.error.set(e?.error?.message ?? 'No se pudo hacer la consulta. Intenta de nuevo.'); this.enviando.set(false); },
    });
  }

  lineas(r: RespuestaIa): string[] { return (r.respuesta ?? '').split('\n'); }

  rolesDe(r: RestriccionIa): string { return this.edicion()[r.tipoId] ?? r.roles; }

  editar(tipoId: number, valor: string): void { this.edicion.update(m => ({ ...m, [tipoId]: valor })); }

  guardarRoles(r: RestriccionIa): void {
    const roles = this.rolesDe(r).split(',').map(x => x.trim()).filter(Boolean);
    this.errorRestriccion.set(null);
    this.api.restringir(r.tipoId, roles).subscribe({
      next: () => this.api.restricciones().subscribe(lista => this.restricciones.set(lista)),
      error: e => this.errorRestriccion.set(e?.error?.message ?? 'No se pudo guardar.'),
    });
  }

  private cargarConsultas(): void {
    this.api.consultas().subscribe({ next: c => this.consultas.set(c), error: () => this.consultas.set([]) });
  }
}
