import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

import { NovedadDetalleDialog } from '../novedades/novedad-detalle.dialog';
import { Novedad, NovedadesService } from '../novedades/novedades.service';
import { ReportarNovedadDialog } from '../novedades/reportar-novedad.dialog';
import { AuditoriaService, ExpedientePersona } from './auditoria.service';
import { DocumentoSevenetDialog } from '../sevenet/documento-sevenet.dialog';
import { OrigenChipComponent } from '../sevenet/origen-chip.component';
import { ExpedienteSevenet, GrupoPersona } from '../sevenet/sevenet.modelos';
import { SevenetService, mensajeError } from '../sevenet/sevenet.service';

export interface DatosPersona { cedula: string; nombre: string | null; procesoId: number; }

const ESTADOS: Record<string, string> = { OK: 'Tiene', SIN_ASIGNAR: 'Sin asignar', FALTA: 'Falta' };

/** Un contrato en detalle: estado de cada exigido, subir lo que falta, asignar lo suelto y reportar novedades. */
@Component({
  selector: 'app-persona-auditoria-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, MatButtonModule, MatIconModule, OrigenChipComponent],
  template: `
    <h2 mat-dialog-title>{{ datos.nombre || 'Persona' }} · CC {{ datos.cedula }}</h2>
    <mat-dialog-content class="pa">
      @if (error(); as e) { <p class="pa__error" role="alert">{{ e }}</p> }
      @if (x(); as ex) {
        @for (a of ex.avisos; track a) { <p class="pa__aviso">{{ a }}</p> }
        <ul class="pa__lista">
          @for (t of ex.exigidos; track t.type_id) {
            <li class="pa__item">
              <span class="pa__marca" [class]="'pa__marca--' + t.estado">{{ textos[t.estado] }}</span>
              <span class="pa__tipo">{{ t.type_name }}</span>
              <span class="pa__origenes">
                @if (t.estado !== 'FALTA') { <app-origen-chip origen="TUAPO" /> }
                @if (svPorTipo().get(t.type_id); as g) { <app-origen-chip origen="SEVENET" /> }
              </span>
              <span class="pa__acciones">
                @if (t.file_url) { <a mat-button [href]="t.file_url" target="_blank" rel="noopener">Ver</a> }
                @if (svPorTipo().get(t.type_id); as g) {
                  <button mat-button type="button" (click)="verSevenet(g.documentos[0]?.id)" [disabled]="!g.documentos.length">Ver en Sevenet</button>
                }
                @if (t.estado === 'SIN_ASIGNAR' && t.document_id) {
                  <button mat-button type="button" [disabled]="ocupado()" (click)="asignar(t.document_id)">Es de este contrato</button>
                }
                @if (t.estado !== 'OK') {
                  <button mat-button type="button" [disabled]="ocupado()" (click)="elegir(t.type_id, selector)">Subir</button>
                }
                <button mat-icon-button type="button" aria-label="Reportar novedad" (click)="reportar(t.type_id, t.type_name, t.document_id)"><mat-icon>report</mat-icon></button>
              </span>
            </li>
          }
        </ul>
        <input #selector type="file" hidden (change)="subir($event)" />

        <h3 class="pa__sv-titulo">Documentos en Sevenet <app-origen-chip origen="SEVENET" /></h3>
        @if (sv(); as s) {
          @if (s.persona?.['coincidencia'] === 'NOMBRE_DIFERENTE' && s.nombre) {
            <p class="pa__aviso">En Sevenet figura como «{{ s.nombre }}».</p>
          }
          @if (s.grupos.length) {
            <p class="pa__aviso">{{ totalSv() }} documentos en Sevenet. Se consultan en vivo: no están copiados en TuApo.</p>
            <ul class="pa__lista">
              @for (g of s.grupos; track $index) {
                <li class="pa__item">
                  <span class="pa__marca pa__marca--SV">{{ g.n_documentos }}</span>
                  <span class="pa__tipo">{{ g.tipo_sevenet || 'Sin tipo' }}@if (g.tipo_tuapo_nombre) { <small class="pa__equiv"
                    [attr.title]="g.mapeo_estado === 'APROBADO' ? null : 'Mapeo sin aprobar'">→ {{ g.tipo_tuapo_nombre }}@if (g.mapeo_estado !== 'APROBADO') {*}</small> }</span>
                  <span class="pa__acciones">
                    @for (d of g.documentos.slice(0, 3); track d.id) {
                      <button mat-button type="button" (click)="verSevenet(d.id)">{{ d.fecha_documento || 'Ver' }}</button>
                    }
                  </span>
                </li>
              }
            </ul>
          } @else { <p class="pa__vacio">Sevenet no tiene documentos de esta cédula.</p> }
        } @else if (errorSv(); as e) { <p class="pa__vacio">{{ e }}</p> }
        @else { <p class="pa__vacio">Consultando Sevenet…</p> }

        <h3>Novedades de esta persona</h3>
        @for (n of novedades(); track n.id) {
          <button mat-button type="button" class="pa__novedad" (click)="verNovedad(n)">#{{ n.id }} · {{ n.categoriaNombre }} · {{ n.estado }}</button>
        } @empty { <p class="pa__vacio">Sin novedades reportadas.</p> }
      } @else if (!error()) { <p>Cargando…</p> }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" (click)="reportar(null, null, null)">Reportar novedad</button>
      <button mat-button type="button" (click)="cerrar()">Cerrar</button>
    </mat-dialog-actions>
  `,
  styles: [`
    .pa { display: flex; flex-direction: column; gap: 10px; color: var(--text); }
    .pa h3 { margin: 8px 0 0; font-size: 14px; font-weight: 700; }
    .pa__lista { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .pa__item { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; padding: 6px 0; border-bottom: 1px solid var(--border); }
    .pa__marca { flex: 0 0 84px; font-size: 12px; font-weight: 700; }
    .pa__marca--OK { color: var(--ok-fg, #2e7d32); }
    .pa__marca--SIN_ASIGNAR { color: var(--warn-fg, #b26a00); }
    .pa__marca--FALTA { color: var(--danger-fg, #b3261e); }
    .pa__tipo { flex: 1 1 160px; min-width: 0; overflow-wrap: anywhere; }
    .pa__origenes { display: inline-flex; flex-wrap: wrap; gap: 4px; }
    .pa__marca--SV { color: var(--violet-fg); font-variant-numeric: tabular-nums; }
    .pa__equiv { color: var(--muted); font-size: 12px; }
    .pa__sv-titulo { display: flex; align-items: center; gap: 8px; }
    .pa__acciones { display: flex; flex-wrap: wrap; align-items: center; }
    .pa__aviso, .pa__vacio { margin: 0; color: var(--muted); font-size: 13px; }
    .pa__novedad { align-self: flex-start; max-width: 100%; }
    .pa__error { margin: 0; color: var(--danger-fg, #b3261e); }
  `],
})
export class PersonaAuditoriaDialog implements OnInit {
  readonly datos = inject<DatosPersona>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<PersonaAuditoriaDialog, boolean>>(MatDialogRef);
  private readonly dialog = inject(MatDialog);
  private readonly api = inject(AuditoriaService);
  private readonly novedadesApi = inject(NovedadesService);
  private readonly sevenet = inject(SevenetService);

  readonly textos = ESTADOS;
  readonly x = signal<ExpedientePersona | null>(null);
  readonly novedades = signal<Novedad[]>([]);
  readonly error = signal<string | null>(null);
  readonly ocupado = signal(false);
  readonly sv = signal<ExpedienteSevenet | null>(null);
  readonly errorSv = signal<string | null>(null);
  readonly totalSv = computed(() => (this.sv()?.grupos ?? []).reduce((n, g) => n + (g.n_documentos || 0), 0));
  /** código de tipo TuApo → id (respaldo si el grupo no trae `tuapo_type_id`). */
  private readonly codigos = signal<Record<string, number>>({});
  /** Grupo de Sevenet por tipo de TuApo, para marcar los exigidos que Sevenet sí tiene. */
  readonly svPorTipo = computed(() => {
    const m = new Map<number, GrupoPersona>();
    const codigos = this.codigos();
    for (const g of this.sv()?.grupos ?? []) {
      const id = g.tuapo_type_id ?? (g.tuapo_type_codigo ? codigos[g.tuapo_type_codigo] : undefined);
      if (id != null && !m.has(id)) m.set(id, g);
    }
    return m;
  });
  private tipoASubir: number | null = null;
  private cambio = false;

  ngOnInit(): void { this.cargar(); this.cargarNovedades(); this.cargarSevenet(); }

  verSevenet(id: number | undefined): void {
    if (id == null) return;
    this.dialog.open(DocumentoSevenetDialog, { data: { id }, width: '1200px', maxWidth: '98vw', autoFocus: false });
  }

  private cargarSevenet(): void {
    this.sevenet.persona(this.datos.cedula).subscribe({
      next: r => {
        this.sv.set(r);
        if (r.grupos.some(g => g.tuapo_type_id == null && g.tuapo_type_codigo)) this.sevenet.codigosTuapo().subscribe(c => this.codigos.set(c));
      },
      error: e => {
        // 404 = la cédula no tiene documentos en Sevenet: no es un error para quien audita.
        if (e?.status === 404) this.sv.set({ cedula: this.datos.cedula, nombre: null, persona: null, n_documentos: 0, grupos: [], truncado: false });
        else this.errorSv.set(mensajeError(e, 'No se pudo consultar Sevenet en este momento.'));
      },
    });
  }

  elegir(tipoId: number, selector: HTMLInputElement): void {
    this.tipoASubir = tipoId;
    selector.click();
  }

  subir(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const archivo = input.files?.[0];
    input.value = '';
    if (!archivo || this.tipoASubir == null) return;
    this.ejecutar(this.api.subir(this.datos.cedula, this.tipoASubir, this.datos.procesoId, archivo), 'No se pudo subir el documento.');
  }

  asignar(documentoId: number): void {
    this.ejecutar(this.api.asignar(documentoId, this.datos.procesoId), 'No se pudo asignar el documento.');
  }

  reportar(tipoId: number | null, tipoNombre: string | null, documentoId: number | null): void {
    this.dialog.open(ReportarNovedadDialog, {
      width: '680px', maxWidth: '96vw',
      data: { pantalla: 'Auditoría de cumplimiento', personaCedula: this.datos.cedula, personaNombre: this.datos.nombre,
        procesoId: this.datos.procesoId, tipoId, tipoNombre, documentoId },
    }).afterClosed().subscribe(n => { if (n) this.cargarNovedades(); });
  }

  verNovedad(n: Novedad): void {
    this.dialog.open(NovedadDetalleDialog, { data: n.id, width: '760px', maxWidth: '96vw' })
      .afterClosed().subscribe(c => { if (c) this.cargarNovedades(); });
  }

  cerrar(): void { this.ref.close(this.cambio); }

  private ejecutar(accion: import('rxjs').Observable<unknown>, fallo: string): void {
    this.ocupado.set(true);
    this.error.set(null);
    accion.subscribe({
      next: () => { this.cambio = true; this.ocupado.set(false); this.cargar(); },
      error: e => { this.error.set(e?.error?.message ?? fallo); this.ocupado.set(false); },
    });
  }

  private cargar(): void {
    this.api.persona(this.datos.cedula, this.datos.procesoId).subscribe({
      next: r => this.x.set(r),
      error: e => this.error.set(e?.error?.message ?? 'No se pudo cargar el expediente.'),
    });
  }

  private cargarNovedades(): void {
    this.novedadesApi.listar({ persona: this.datos.cedula }, null, 20).subscribe({
      next: p => this.novedades.set(p.items),
      error: () => this.novedades.set([]),
    });
  }
}
