import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { fechaHora } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';

/**
 * Suscripción ICS [CAL-11]: la URL firmada solo se conoce en la respuesta de generarla, así que vive
 * en memoria mientras la pantalla esté abierta y no se guarda en ningún lado.
 */
@Component({
  selector: 'app-fin-suscripcion-ics',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule],
  templateUrl: './suscripcion-ics.html',
  styleUrls: ['../../styles/fin-comun.css', './suscripcion-ics.css'],
})
export class SuscripcionIcs {
  private api = inject(FincoreApi);
  private ctx = inject(FincoreContexto);

  readonly fechaHora = fechaHora;
  readonly estado = signal<{ activo: boolean; creado_en?: string; ultimo_uso_en?: string | null } | null>(null);
  readonly url = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly ocupado = signal(false);
  readonly copiada = signal(false);
  readonly activa = computed(() => this.estado()?.activo === true);

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        // Otra empresa: la URL de la anterior no debe seguir a la vista.
        this.url.set(null);
        this.aviso.set(null);
        if (empresa) this.cargar();
      });
    });
  }

  private cargar(): void {
    this.api.suscripcionIcs().subscribe({
      next: e => this.estado.set(e as { activo: boolean }),
      error: e => this.error.set(mensajeError(e, 'No se pudo consultar la suscripción')),
    });
  }

  async generar(): Promise<void> {
    if (this.activa()) {
      const r = await Swal.fire({
        icon: 'warning', title: 'Generar de nuevo', text: 'La URL anterior dejará de funcionar en todos los calendarios donde esté suscrita.',
        showCancelButton: true, confirmButtonText: 'Generar', cancelButtonText: 'Cancelar',
      });
      if (!r.isConfirmed) return;
    }
    this.ocupado.set(true);
    this.error.set(null);
    this.copiada.set(false);
    this.api.crearSuscripcionIcs().subscribe({
      next: r => {
        this.ocupado.set(false);
        this.url.set(new URL(this.ctx.base, location.href).origin + r.ruta);
        this.aviso.set(r.aviso);
        this.cargar();
      },
      error: e => { this.ocupado.set(false); this.error.set(mensajeError(e, 'No se pudo generar la URL')); },
    });
  }

  async revocar(): Promise<void> {
    const r = await Swal.fire({
      icon: 'warning', title: 'Revocar la suscripción', text: 'La URL dejará de funcionar y los calendarios suscritos no se actualizarán más.',
      showCancelButton: true, confirmButtonText: 'Revocar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.ocupado.set(true);
    this.error.set(null);
    this.api.revocarSuscripcionIcs().subscribe({
      next: () => { this.ocupado.set(false); this.url.set(null); this.aviso.set(null); this.cargar(); },
      error: e => { this.ocupado.set(false); this.error.set(mensajeError(e, 'No se pudo revocar la suscripción')); },
    });
  }

  async copiar(): Promise<void> {
    const url = this.url();
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      this.copiada.set(true);
      setTimeout(() => this.copiada.set(false), 2500);
    } catch {
      this.error.set('El navegador no permitió copiar: seleccione la URL y cópiela a mano.');
    }
  }
}
