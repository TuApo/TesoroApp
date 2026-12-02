import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { AvisoDialogComponent, AvisoDialogData } from '@/app/shared/components/confirm-dialog/confirm-dialog.component';
import { OrigenChipComponent } from './origen-chip.component';
import { DocumentoPaquete, EstadoRevision, PaqueteSevenet } from './sevenet.modelos';
import { SevenetService, mensajeError } from './sevenet.service';
import { numero, textoFase } from './sevenet.util';
import { VisorSevenetComponent } from './visor-sevenet.component';

const REVISION: Record<EstadoRevision, string> = { PENDIENTE: 'Pendiente', OK: 'OK', OBSERVADO: 'Observado' };
const ESTADO: Record<string, string> = { PENDIENTE: 'Pendiente', EN_REVISION: 'En revisión', REVISADO: 'Revisado', OBSERVADO: 'Observado' };

/** Recalcula los contadores del paquete desde sus documentos (la API los guarda igual al revisar). */
export function contar(docs: DocumentoPaquete[]): { revisados: number; observados: number } {
  return {
    revisados: docs.filter(d => d.estado_revision !== 'PENDIENTE').length,
    observados: docs.filter(d => d.estado_revision === 'OBSERVADO').length,
  };
}

/** El siguiente documento sin revisar después de `desde` (vuelve al principio si hace falta). */
export function siguientePendiente(docs: DocumentoPaquete[], desde: number): number | null {
  const i = docs.findIndex(d => d.id_archivo === desde);
  const orden = [...docs.slice(i + 1), ...docs.slice(0, Math.max(i, 0))];
  return orden.find(d => d.estado_revision === 'PENDIENTE')?.id_archivo ?? null;
}

/** Revisión de un paquete de Sevenet: cada documento OK u Observado con su tipo confirmado, el PDF al lado y el cierre. */
@Component({
  selector: 'app-paquete-sevenet-dialog',
  standalone: true,
  imports: [FormsModule, MatAutocompleteModule, MatButtonModule, MatDialogModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule,
    OrigenChipComponent, VisorSevenetComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pk">
      <header class="pk__cab">
        <div class="pk__titulo">
          <h2>{{ titulo() }}</h2>
          @if (p(); as pq) {
            <p>
              <app-origen-chip origen="SEVENET" />
              <span class="pk__estado" [attr.data-estado]="pq.estado">{{ estado(pq.estado) }}</span>
              {{ num(cuentas().revisados) }} de {{ num(docs().length) }} revisados · {{ num(cuentas().observados) }} observados
              @if (pq.dependencia) { · {{ pq.dependencia }} } @if (pq.fase) { · {{ fase(pq.fase) }} }
            </p>
          }
        </div>
        <button mat-icon-button type="button" aria-label="Cerrar" (click)="salir()"><mat-icon>close</mat-icon></button>
      </header>

      @if (error(); as e) { <p class="pk__error" role="alert">{{ e }}</p> }
      @if (cerrado()) {
        <p class="pk__aviso">Paquete cerrado como «{{ estado(p()!.estado) }}»@if (p()!.revisado_por) { por {{ p()!.revisado_por }} }@if (p()!.observaciones) { — {{ p()!.observaciones }} }.</p>
      }

      <div class="pk__cuerpo">
        <ol class="pk__lista" aria-label="Documentos del paquete">
          @for (d of docs(); track d.id_archivo) {
            <li>
              <button type="button" class="pk__doc" [class.pk__doc--elegido]="d.id_archivo === elegido()" (click)="elegir(d.id_archivo)">
                <span class="pk__marca" [attr.data-r]="d.estado_revision">{{ revision(d.estado_revision) }}</span>
                <span class="pk__nombre">{{ d.nombre }}</span>
                <span class="pk__meta">{{ d.tipo_confirmado || d.tipo_sevenet || 'Sin tipo' }}@if (d.tipo_tuapo_nombre) { → {{ d.tipo_tuapo_nombre }}}@if (d.folios) { · {{ d.folios }} folios }</span>
              </button>
            </li>
          } @empty { <li class="pk__vacio">{{ cargando() ? 'Cargando documentos…' : 'El paquete no tiene documentos.' }}</li> }
          @if (docSiguiente()) {
            <li><button mat-button type="button" class="pk__mas" [disabled]="cargando()" (click)="cargarDocumentos()">
              {{ cargando() ? 'Cargando…' : 'Cargar más documentos' }}</button></li>
          }
        </ol>

        <div class="pk__revision">
          @if (actual(); as d) {
            <form class="pk__form" (ngSubmit)="revisar('OK')">
              <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Tipo confirmado</mat-label>
                <input matInput name="tipo" [(ngModel)]="tipo" (ngModelChange)="filtroTipo.set($event ?? '')" [matAutocomplete]="tiposAuto" [disabled]="cerrado()" />
                <mat-autocomplete #tiposAuto="matAutocomplete">
                  @for (t of tiposFiltrados(); track t) { <mat-option [value]="t">{{ t }}</mat-option> }
                </mat-autocomplete></mat-form-field>
              <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Nota (si se observa)</mat-label>
                <input matInput name="nota" maxlength="300" [(ngModel)]="nota" [disabled]="cerrado()" /></mat-form-field>
              <button mat-flat-button type="submit" [disabled]="ocupado() || cerrado()"><mat-icon>check</mat-icon>OK</button>
              <button mat-stroked-button type="button" class="pk__obs" [disabled]="ocupado() || cerrado()" (click)="revisar('OBSERVADO')"><mat-icon>flag</mat-icon>Observado</button>
            </form>
            @if (d.revisado_por) { <p class="pk__tenue">Última revisión: {{ revision(d.estado_revision) }} por {{ d.revisado_por }}@if (d.nota) { — «{{ d.nota }}»}</p> }
            <app-visor-sevenet class="pk__visor" [idArchivo]="d.id_archivo" [nombre]="d.nombre" />
          } @else if (!cargando()) {
            <p class="pk__tenue">Elige un documento de la lista.</p>
          }
        </div>
      </div>

      @if (!cerrado() && docs().length) {
        <footer class="pk__pie">
          <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Cerrar como</mat-label>
            <mat-select [(ngModel)]="estadoCierre" name="estadoCierre">
              <mat-option value="REVISADO">Revisado</mat-option>
              <mat-option value="OBSERVADO">Observado</mat-option>
            </mat-select></mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="pk__obs-cierre"><mat-label>Observaciones del paquete</mat-label>
            <input matInput name="observaciones" maxlength="500" [(ngModel)]="observaciones" /></mat-form-field>
          <button mat-flat-button type="button" [disabled]="ocupado() || (estadoCierre === 'OBSERVADO' && !observaciones.trim())" (click)="cerrar()">
            <mat-icon>task_alt</mat-icon>Cerrar paquete</button>
          @if (cuentas().revisados < docs().length) {
            <span class="pk__tenue">Quedan {{ num(docs().length - cuentas().revisados) }} sin revisar.</span>
          }
        </footer>
      }
    </div>`,
  styles: [`
    :host { display: block; height: 100%; }
    .pk { display: flex; flex-direction: column; gap: 10px; height: 100%; padding: 14px 16px; box-sizing: border-box; color: var(--text); background: var(--surface); }
    .pk__cab { display: flex; align-items: flex-start; gap: 8px; }
    .pk__titulo { flex: 1; min-width: 0; }
    .pk__titulo h2 { margin: 0; font-size: 17px; font-weight: 800; overflow-wrap: anywhere; }
    .pk__titulo p { margin: 4px 0 0; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 12.5px; color: var(--muted); }
    .pk__estado { font-size: 12px; font-weight: 800; padding: 1px 8px; border-radius: 999px; background: var(--warn-bg); color: var(--warn-fg); }
    .pk__estado[data-estado='EN_REVISION'] { background: var(--info-bg); color: var(--info-fg); }
    .pk__estado[data-estado='REVISADO'] { background: var(--ok-bg); color: var(--ok-fg); }
    .pk__estado[data-estado='OBSERVADO'] { background: var(--danger-bg); color: var(--danger-fg); }
    .pk__cuerpo { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 340px) minmax(0, 1fr); gap: 14px; }
    .pk__lista { list-style: none; margin: 0; padding: 4px; overflow: auto; border: 1px solid var(--border); border-radius: 12px; }
    .pk__doc { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 8px; width: 100%; padding: 6px 8px; border: 0; border-radius: 8px;
      background: none; color: var(--text); font: inherit; text-align: left; cursor: pointer; min-height: 44px !important; }
    .pk__doc:hover { background: var(--surface-3); }
    .pk__doc--elegido { background: var(--violet-bg); }
    .pk__marca { grid-row: span 2; align-self: center; font-size: 11px; font-weight: 800; padding: 1px 6px; border-radius: 6px; background: var(--surface-3); color: var(--muted); }
    .pk__marca[data-r='OK'] { background: var(--ok-bg); color: var(--ok-fg); }
    .pk__marca[data-r='OBSERVADO'] { background: var(--danger-bg); color: var(--danger-fg); }
    .pk__nombre { font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pk__meta { font-size: 11.5px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pk__revision { display: flex; flex-direction: column; gap: 8px; min-height: 0; min-width: 0; }
    .pk__form { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .pk__form mat-form-field { flex: 1 1 200px; min-width: 0; }
    .pk__obs { color: var(--danger-fg); }
    .pk__visor { flex: 1; min-height: 320px; }
    .pk__pie { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; padding-top: 8px; border-top: 1px solid var(--border); }
    .pk__pie mat-form-field { flex: 0 1 180px; min-width: 0; }
    .pk__pie .pk__obs-cierre { flex: 1 1 260px; }
    .pk__mas { width: 100%; min-height: 36px !important; }
    .pk__tenue, .pk__vacio { margin: 0; font-size: 12.5px; color: var(--muted); }
    .pk__vacio { padding: 12px; }
    .pk__aviso { margin: 0; padding: 8px 12px; border-radius: 10px; background: var(--surface-3); font-size: 13px; }
    .pk__error { margin: 0; color: var(--danger-fg); }
    @media (max-width: 900px) {
      .pk { padding: 10px; overflow: auto; }
      .pk__cuerpo { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto auto; }
      .pk__lista { max-height: 30vh; }
      .pk__visor { height: 70vh; flex: none; }
    }
  `],
})
export class PaqueteSevenetDialog implements OnInit {
  private readonly api = inject(SevenetService);
  private readonly ref = inject<MatDialogRef<PaqueteSevenetDialog, boolean>>(MatDialogRef);
  private readonly dialog = inject(MatDialog);
  readonly data = inject<{ id: number }>(MAT_DIALOG_DATA);

  readonly p = signal<PaqueteSevenet | null>(null);
  readonly docs = signal<DocumentoPaquete[]>([]);
  readonly cargando = signal(true);
  readonly ocupado = signal(false);
  readonly error = signal<string | null>(null);
  readonly elegido = signal<number | null>(null);
  readonly docSiguiente = signal<string | null>(null);
  readonly actual = computed(() => this.docs().find(d => d.id_archivo === this.elegido()) ?? null);
  readonly cuentas = computed(() => contar(this.docs()));
  readonly cerrado = computed(() => ['REVISADO', 'OBSERVADO'].includes(this.p()?.estado ?? ''));
  readonly titulo = computed(() => {
    const pq = this.p();
    if (!pq) return 'Paquete de auditoría';
    return pq.tipo === 'PERSONA' ? `${pq.nombre ?? 'Persona'} · CC ${pq.cedula ?? ''}` : pq.clave;
  });

  readonly tipos = signal<string[]>([]);
  readonly filtroTipo = signal('');
  readonly tiposFiltrados = computed(() => {
    const t = this.filtroTipo().trim().toLowerCase();
    return (t ? this.tipos().filter(x => x.toLowerCase().includes(t)) : this.tipos()).slice(0, 50);
  });
  tipo = '';
  nota = '';
  estadoCierre: 'REVISADO' | 'OBSERVADO' = 'REVISADO';
  observaciones = '';
  private cambio = false;

  readonly num = numero;
  readonly fase = textoFase;
  revision(r: EstadoRevision): string { return REVISION[r] ?? r; }
  estado(e: string): string { return ESTADO[e] ?? e; }

  ngOnInit(): void {
    this.api.catalogo().subscribe({
      next: r => this.tipos.set([...new Set(r.por_tipo.map(t => t.tipo_sevenet).filter(Boolean))].sort()),
      error: () => this.tipos.set([]),
    });
    this.api.paquete(this.data.id).subscribe({
      next: r => {
        this.p.set(r.paquete);
        this.docs.set(r.documentos.items);
        this.docSiguiente.set(r.documentos.siguiente);
        this.cargando.set(false);
        const docs = r.documentos.items;
        const primero = docs.find(d => d.estado_revision === 'PENDIENTE') ?? docs[0];
        if (primero) this.elegir(primero.id_archivo);
        this.estadoCierre = r.paquete.n_observados > 0 ? 'OBSERVADO' : 'REVISADO';
      },
      error: e => { this.error.set(mensajeError(e, 'No se pudo abrir el paquete.')); this.cargando.set(false); },
    });
  }

  /** Paquetes grandes (lotes) llegan de a 500 documentos. */
  cargarDocumentos(): void {
    const sig = this.docSiguiente();
    if (!sig) return;
    this.cargando.set(true);
    this.api.paquete(this.data.id, sig).subscribe({
      next: r => {
        this.docs.update(v => [...v, ...r.documentos.items]);
        this.docSiguiente.set(r.documentos.siguiente);
        this.cargando.set(false);
      },
      error: e => { this.error.set(mensajeError(e, 'No se pudieron traer más documentos.')); this.cargando.set(false); },
    });
  }

  elegir(id: number): void {
    this.elegido.set(id);
    const d = this.docs().find(x => x.id_archivo === id);
    this.tipo = d?.tipo_confirmado ?? d?.tipo_sevenet ?? '';
    this.filtroTipo.set('');
    this.nota = d?.nota ?? '';
  }

  revisar(estado: 'OK' | 'OBSERVADO'): void {
    const d = this.actual();
    const pq = this.p();
    if (!d || !pq || this.cerrado()) return;
    if (estado === 'OBSERVADO' && !this.nota.trim()) { this.error.set('Escribe en la nota qué tiene el documento para observarlo.'); return; }
    this.ocupado.set(true);
    this.error.set(null);
    const cambio = { estado_revision: estado, tipo_confirmado: this.tipo.trim() || null, nota: this.nota.trim() || null };
    this.api.revisar(pq.id, d.id_archivo, cambio).subscribe({
      next: r => {
        this.cambio = true;
        this.docs.update(v => v.map(x => (x.id_archivo === d.id_archivo ? { ...x, ...cambio, ...(r.documento ?? {}) } : x)));
        if (r.paquete) this.p.set(r.paquete);
        else if (pq.estado === 'PENDIENTE') this.p.set({ ...pq, estado: 'EN_REVISION' });
        if (estado === 'OBSERVADO') this.estadoCierre = 'OBSERVADO';
        this.ocupado.set(false);
        const sig = siguientePendiente(this.docs(), d.id_archivo);
        if (sig != null) this.elegir(sig);
      },
      error: e => { this.error.set(mensajeError(e, 'No se pudo guardar la revisión.')); this.ocupado.set(false); },
    });
  }

  cerrar(): void {
    const pq = this.p();
    if (!pq) return;
    const pendientes = this.docs().length - this.cuentas().revisados;
    if (this.estadoCierre === 'REVISADO' && pendientes > 0) {
      // ms-sevenet responde 409 si quedan pendientes; cerrar igual es una decisión explícita (forzar).
      const data: AvisoDialogData = {
        icono: 'warning', titulo: 'Quedan documentos sin revisar',
        html: `Quedan <b>${numero(pendientes)}</b> documentos sin revisar. ¿Cerrar el paquete como «Revisado» de todos modos?`,
        textoConfirmar: 'Cerrar igual', textoCancelar: 'Seguir revisando',
      };
      this.dialog.open(AvisoDialogComponent, { data, width: '440px', maxWidth: '94vw' }).afterClosed()
        .subscribe(ok => { if (ok) this.enviarCierre(pq, true); });
      return;
    }
    this.enviarCierre(pq, false);
  }

  private enviarCierre(pq: PaqueteSevenet, forzar: boolean): void {
    this.ocupado.set(true);
    this.error.set(null);
    this.api.cerrar(pq.id, this.estadoCierre, this.observaciones.trim() || null, forzar).subscribe({
      next: r => {
        this.cambio = true;
        this.p.set({ ...pq, ...(r ?? {}), estado: r?.estado ?? this.estadoCierre, observaciones: r?.observaciones ?? (this.observaciones.trim() || null) });
        this.ocupado.set(false);
      },
      error: e => { this.error.set(mensajeError(e, 'No se pudo cerrar el paquete.')); this.ocupado.set(false); },
    });
  }

  salir(): void { this.ref.close(this.cambio); }
}
