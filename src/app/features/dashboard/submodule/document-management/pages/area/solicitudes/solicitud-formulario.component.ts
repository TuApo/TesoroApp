import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { ContextoSolicitudes, SolicitudesService, VerificacionDocumento } from './solicitudes.service';
import { TIPOS_SOLICITUD, armarDatos, formularioVacio } from './solicitudes.util';

/** Formulario para pedir un usuario, un cambio de acceso o un documento. Lo usan Solicitudes y Mis usuarios. */
@Component({
  selector: 'app-area-solicitud-formulario',
  standalone: true,
  imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatInputModule, MatSelectModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    form { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; min-width: 0; }
    mat-form-field { flex: 1 1 220px; min-width: 0; }
    h2 { margin: 0; font-size: 16px; font-weight: 700; color: var(--text); flex-basis: 100%; }
    .aviso { flex-basis: 100%; margin: 0; color: var(--muted); }
    .error { flex-basis: 100%; margin: 0; color: var(--danger, #b3261e); }
    .botones { display: flex; flex-wrap: wrap; gap: 12px; flex-basis: 100%; }
  `],
  template: `
    <form (ngSubmit)="enviar()">
      <h2>Nueva solicitud</h2>
      <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Qué necesitas</mat-label>
        <mat-select name="tipo" [(ngModel)]="f.tipo">
          @for (t of tipos; track t.valor) { <mat-option [value]="t.valor">{{ t.texto }}</mat-option> }
        </mat-select></mat-form-field>
      <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Prioridad</mat-label>
        <mat-select name="prioridad" [(ngModel)]="f.prioridad">
          <mat-option value="BAJA">Baja (5 días hábiles)</mat-option>
          <mat-option value="NORMAL">Normal (2 días hábiles)</mat-option>
          <mat-option value="ALTA">Alta (1 día hábil)</mat-option>
        </mat-select></mat-form-field>
      <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Empresa usuaria (opcional)</mat-label>
        <mat-select name="cliente" [(ngModel)]="f.cliente">
          <mat-option [value]="''">Ninguna</mat-option>
          @for (c of contexto()?.clientes ?? []; track c.valor) { <mat-option [value]="c.valor">{{ c.texto }}</mat-option> }
        </mat-select></mat-form-field>

      @if (f.tipo === 'CREAR_USUARIO') {
        <p class="aviso">Aprobar la solicitud no crea la cuenta: la decisión queda registrada y el alta la hace administración.</p>
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Tipo de documento</mat-label>
          <mat-select name="documentoTipo" [(ngModel)]="f.documentoTipo">
            @for (t of contexto()?.tiposDocumento ?? []; track t) { <mat-option [value]="t">{{ t }}</mat-option> }
          </mat-select></mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Documento</mat-label>
          <input matInput name="documento" [(ngModel)]="f.documento" (blur)="verificar()" /></mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Nombres</mat-label>
          <input matInput name="nombres" maxlength="64" [(ngModel)]="f.nombres" /></mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Apellidos</mat-label>
          <input matInput name="apellidos" maxlength="64" [(ngModel)]="f.apellidos" /></mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Correo</mat-label>
          <input matInput type="email" name="correo" [(ngModel)]="f.correo" /></mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Teléfono</mat-label>
          <input matInput name="telefono" inputmode="tel" [(ngModel)]="f.telefono" /></mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Cargo</mat-label>
          <input matInput name="cargo" maxlength="120" [(ngModel)]="f.cargo" /></mat-form-field>
        @if (verificacion(); as v) {
          <p class="aviso" role="status">
            @if (v.tieneUsuario) { Esta persona ya tiene usuario: {{ v.nombre }}. }
            @else if (v.esCandidato) { Aún sin usuario. Está en contratación como {{ v.nombre }}. }
            @else { No tiene usuario ni aparece en contratación. }
          </p>
        }
      }
      @if (f.tipo === 'DESACTIVAR_USUARIO' || f.tipo === 'CAMBIAR_ACCESO') {
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Cédula de la persona</mat-label>
          <input matInput name="objetivoCedula" inputmode="numeric" [(ngModel)]="f.objetivoCedula" /></mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Nombre de la persona</mat-label>
          <input matInput name="objetivoNombre" [(ngModel)]="f.objetivoNombre" /></mat-form-field>
      }
      @if (f.tipo === 'PEDIR_DOCUMENTO') {
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Documento que necesitas</mat-label>
          <input matInput name="documentoPedido" maxlength="200" [(ngModel)]="f.documentoPedido" /></mat-form-field>
      }
      <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Detalle</mat-label>
        <textarea matInput name="descripcion" rows="2" maxlength="4000" [(ngModel)]="f.descripcion"></textarea></mat-form-field>

      @if (error(); as e) { <p class="error" role="alert">{{ e }}</p> }
      <div class="botones">
        <button mat-flat-button type="submit" [disabled]="enviando()">Enviar solicitud</button>
        <button mat-stroked-button type="button" (click)="cancelado.emit()">Cancelar</button>
      </div>
    </form>
  `,
})
export class SolicitudFormularioComponent {
  private readonly api = inject(SolicitudesService);

  readonly contexto = input<ContextoSolicitudes | null>(null);
  readonly creada = output<number>();
  readonly cancelado = output<void>();

  readonly tipos = TIPOS_SOLICITUD;
  readonly enviando = signal(false);
  readonly error = signal<string | null>(null);
  readonly verificacion = signal<VerificacionDocumento | null>(null);
  f = formularioVacio();

  /** Precarga desde fuera (Mis usuarios). */
  precargar(tipo: string, cedula: string, nombre: string): void {
    this.f = { ...formularioVacio(), tipo, objetivoCedula: cedula, objetivoNombre: nombre };
  }

  verificar(): void {
    const d = this.f.documento.replace(/\D/g, '');
    if (d.length < 5) { this.verificacion.set(null); return; }
    this.api.verificarDocumento(d).subscribe({ next: v => this.verificacion.set(v), error: () => this.verificacion.set(null) });
  }

  enviar(): void {
    this.enviando.set(true);
    this.error.set(null);
    const cliente = this.contexto()?.clientes.find(c => c.valor === this.f.cliente);
    this.api.crear({
      tipo: this.f.tipo, prioridad: this.f.prioridad, descripcion: this.f.descripcion.trim() || null, datos: armarDatos(this.f),
      clienteClave: cliente?.valor ?? null, clienteNombre: cliente?.texto ?? null,
    }).subscribe({
      next: r => { this.enviando.set(false); this.f = formularioVacio(); this.verificacion.set(null); this.creada.emit(r.id); },
      error: e => { this.enviando.set(false); this.error.set(e?.error?.message ?? 'No se pudo enviar la solicitud. Intenta de nuevo.'); },
    });
  }
}
