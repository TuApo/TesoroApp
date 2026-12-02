import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { mensajeError } from '../comprobantes/comprobante-util';

interface Paso { subledger: string; codigo: string; titulo: string; estado: string; detalle: string; cantidad: number; ruta: string | null; guia: string | null }
interface Checklist { anio: number; periodo: number; listo_para_cerrar: boolean; avance_pct: number; pasos: Paso[]; aviso: string }
interface Nota { id: string; codigo: string; titulo: string; texto: string; estado: string; desactualizada: boolean; revisado_por: string | null }

/**
 * Agente de cierre [IA-12]: ordena el checklist del período y arma borradores de notas con cifras del libro. No usa ningún modelo, no cierra el período
 * ni publica nada: lo que no sale del libro lo escribe el contador.
 */
@Component({
  selector: 'app-fin-agente-cierre',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  templateUrl: './agente-cierre.html',
  styleUrls: ['../../styles/fin-comun.css', './agente-cierre.css'],
})
export class AgenteCierre {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private readonly hoy = new Date();

  readonly anio = signal(this.hoy.getMonth() === 0 ? this.hoy.getFullYear() - 1 : this.hoy.getFullYear());
  readonly periodo = signal(this.hoy.getMonth() === 0 ? 12 : this.hoy.getMonth());
  readonly checklist = signal<Checklist | null>(null);
  readonly notas = signal<Nota[]>([]);
  readonly edicion = signal<Record<string, string>>({});
  readonly cargando = signal(false);
  readonly trabajando = signal(false);
  readonly error = signal<string | null>(null);
  readonly pendientes = computed(() => (this.checklist()?.pasos ?? []).filter(p => p.estado === 'BLOQUEA' || p.estado === 'PENDIENTE').length);

  constructor() {
    effect(() => { if (this.ctx.empresaId()) untracked(() => this.cargar()); });
  }

  private ruta(): string { return `/ia/cierre/${this.anio()}/${this.periodo()}`; }

  cargar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.get<Checklist>(`${this.ruta()}/checklist`).subscribe({
      next: c => { this.checklist.set(c); this.cargando.set(false); },
      error: e => { this.cargando.set(false); this.error.set(mensajeError(e)); },
    });
    this.api.get<Nota[]>(`${this.ruta()}/notas`).subscribe({ next: n => this.fijarNotas(n), error: e => this.error.set(mensajeError(e)) });
  }

  private fijarNotas(n: Nota[]): void {
    this.notas.set(n);
    this.edicion.set(Object.fromEntries(n.map(x => [x.id, x.texto])));
  }

  generar(): void {
    this.trabajando.set(true);
    this.api.post<Nota[]>(`${this.ruta()}/notas`, {}).subscribe({
      next: n => { this.trabajando.set(false); this.fijarNotas(n); },
      error: e => { this.trabajando.set(false); this.error.set(mensajeError(e)); },
    });
  }

  escribir(id: string, texto: string): void { this.edicion.update(m => ({ ...m, [id]: texto })); }

  guardar(n: Nota, estado: 'BORRADOR' | 'REVISADA' | 'DESCARTADA' | 'RESTABLECER'): void {
    this.trabajando.set(true);
    this.error.set(null);
    this.api.put(`/ia/cierre/notas/${n.id}`, { texto: this.edicion()[n.id], estado }).subscribe({
      next: () => { this.trabajando.set(false); this.cargar(); },
      error: e => { this.trabajando.set(false); this.error.set(mensajeError(e)); },
    });
  }

  claseEstado(e: string): string { return e === 'BLOQUEA' ? 'fin-chip fin-chip--danger' : e === 'PENDIENTE' ? 'fin-chip fin-chip--warn' : e === 'OK' ? 'fin-chip fin-chip--ok' : 'fin-chip'; }
}
