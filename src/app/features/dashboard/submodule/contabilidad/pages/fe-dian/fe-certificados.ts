import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription, forkJoin } from 'rxjs';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { mensajeError } from '../comprobantes/comprobante-util';
import { FeNavegacion } from './fe-navegacion';
import { fechaHora, n } from './fe-dian-comun';

// Filas de la API sin tipar: la plantilla las lee por nombre de columna.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Fila = any;

/**
 * Certificados de firma y habilitación [FE-SEG] (ADR-016): en la base solo metadatos y la referencia al secreto
 * (env:NOMBRE o archivo:/ruta); los registra una persona y los activa otra; alertas a 30/15/7 días y registro de cada
 * uso. Habilitación: estado del canal y rangos de numeración consultados al canal (la clave técnica nunca se muestra).
 */
@Component({
  selector: 'app-fe-certificados',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, FeNavegacion],
  templateUrl: './fe-certificados.html',
  styleUrls: ['../../styles/fin-comun.css', './fe-dian.css'],
})
export class FeCertificados {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private destroyRef = inject(DestroyRef);

  readonly fechaHora = fechaHora;
  readonly n = n;
  readonly certificados = signal<Fila[]>([]);
  readonly canal = signal<Fila>({});
  readonly rangos = signal<Fila | null>(null);
  /** Buzones de recepción registrados ante la DIAN (GetExchangeEmails) para los terceros: última consulta y vigentes. */
  readonly buzones = signal<Fila>({});
  readonly usos = signal<{ id: string; filas: Fila[] } | null>(null);
  readonly form = signal<Fila>({ ambiente: 'HABILITACION', p12Ref: '', claveRef: '', notas: '' });
  readonly cargando = signal(true);
  readonly ocupado = signal(false);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);
  private peticion?: Subscription;

  constructor() {
    effect(() => {
      this.ctx.empresaId();
      untracked(() => this.cargar());
    });
    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());
  }

  cargar(): void {
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.peticion = forkJoin({
      c: this.api.get<Fila[]>('/facturacion/certificados'),
      k: this.api.get<Fila>('/facturacion/habilitacion/canal'),
      b: this.api.get<Fila>('/facturacion/habilitacion/buzones-recepcion'),
    }).subscribe({
      next: r => { this.certificados.set(r.c); this.canal.set(r.k); this.buzones.set(r.b); this.cargando.set(false); },
      error: e => { this.error.set(mensajeError(e, 'No se pudieron cargar los certificados')); this.cargando.set(false); },
    });
  }

  poner(campo: string, valor: string): void {
    this.form.update(f => ({ ...f, [campo]: valor }));
  }

  referenciaValida(v: string): boolean {
    return /^(env:[A-Z0-9_]+|archivo:\/.+)$/.test(v ?? '');
  }

  registrar(): void {
    const f = this.form();
    if (!this.referenciaValida(f['p12Ref']) || !this.referenciaValida(f['claveRef'])) {
      this.error.set('El certificado y su clave se registran como referencia (env:NOMBRE o archivo:/ruta): nunca el contenido');
      return;
    }
    this.ocupado.set(true);
    this.api.post<Fila>('/facturacion/certificados', f).subscribe({
      next: () => { this.ocupado.set(false); this.aviso.set('Certificado registrado: debe activarlo otra persona'); this.form.update(x => ({ ...x, p12Ref: '', claveRef: '', notas: '' })); this.cargar(); },
      error: e => { this.ocupado.set(false); this.error.set(mensajeError(e, 'No se pudo registrar el certificado')); },
    });
  }

  activar(c: Fila): void {
    if (!confirm(`¿Activar el certificado de ${c['sujeto'] ?? 'este titular'}? Desde ahora firmará los documentos del ambiente ${c['ambiente'] ?? ''}`
        + ' y reemplaza al certificado activo.')) return;
    this.api.post<Fila>(`/facturacion/certificados/${c['id']}/activar`, null).subscribe({
      next: () => { this.aviso.set('Certificado activado'); this.cargar(); },
      error: e => this.error.set(mensajeError(e, 'No se pudo activar el certificado')),
    });
  }

  retirar(c: Fila): void {
    const motivo = prompt('¿Por qué se retira este certificado?');
    if (!motivo) return;
    this.api.post<Fila>(`/facturacion/certificados/${c['id']}/retirar`, { motivo }).subscribe({
      next: () => { this.aviso.set('Certificado retirado'); this.cargar(); },
      error: e => this.error.set(mensajeError(e, 'No se pudo retirar el certificado')),
    });
  }

  verUsos(c: Fila): void {
    if (this.usos()?.id === c['id']) { this.usos.set(null); return; }
    this.api.get<Fila[]>(`/facturacion/certificados/${c['id']}/usos`, { limite: 100 }).subscribe({
      next: f => this.usos.set({ id: c['id'], filas: f }),
      error: e => this.error.set(mensajeError(e, 'No se pudo cargar el registro de uso')),
    });
  }

  consultarRangos(): void {
    this.ocupado.set(true);
    this.api.get<Fila>('/facturacion/habilitacion/rangos').subscribe({
      next: r => { this.ocupado.set(false); this.rangos.set(r); },
      error: e => { this.ocupado.set(false); this.error.set(mensajeError(e, 'No se pudieron consultar los rangos')); },
    });
  }

  /** Consulta ya la lista de buzones (la diaria va sola a las 05:50); solo administradores. */
  actualizarBuzones(aceptarCaida = false): void {
    this.ocupado.set(true);
    this.api.post<Fila>('/facturacion/habilitacion/buzones-recepcion/actualizar' + (aceptarCaida ? '?aceptar_caida=true' : ''), null).subscribe({
      next: r => {
        this.ocupado.set(false);
        if (!aceptarCaida && r['resultado'] === 'ANOMALA' && confirm(`${r['mensaje'] ?? 'La lista cayó a menos de la mitad'}. ¿Revisó que la caída es real y quiere aceptar la lista nueva?`)) {
          this.actualizarBuzones(true);
          return;
        }
        this.aviso.set(r['resultado'] === 'ACEPTADO' ? `${r['filas_guardadas']} buzones de terceros (de ${r['filas_lista']} en la lista)` : `Consulta: ${r['resultado']} · ${r['mensaje'] ?? ''}`);
        this.api.get<Fila>('/facturacion/habilitacion/buzones-recepcion').subscribe(b => this.buzones.set(b));
      },
      error: e => { this.ocupado.set(false); this.error.set(mensajeError(e, 'No se pudo consultar la lista de buzones')); },
    });
  }

  tonoDias(d: unknown): string {
    const x = n(d);
    return x < 0 ? 'danger' : x <= 7 ? 'danger' : x <= 15 ? 'warn' : x <= 30 ? 'warn' : 'ok';
  }

  tonoEstado(e: string): string {
    return e === 'ACTIVO' ? 'ok' : e === 'PENDIENTE_ACTIVACION' ? 'warn' : e === 'VENCIDO' ? 'danger' : 'info';
  }
}
