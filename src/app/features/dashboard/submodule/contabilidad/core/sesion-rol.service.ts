import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { Subscription } from 'rxjs';

import { FincoreContexto } from './fincore-contexto.service';
import { PlantillasApi } from './plantillas-api.service';

/** Texto común a todos los botones que el rol de solo lectura ve deshabilitados. */
export const MOTIVO_SOLO_LECTURA = 'Su rol en esta empresa es de solo lectura: puede consultar, no registrar ni aprobar';

/**
 * Si el rol del usuario en la empresa activa es de solo lectura (CONSULTA o REVISOR_FISCAL). Una sola consulta a
 * `/plantillas/sesion` por empresa. Si falla, queda en falso: la pantalla no bloquea y decide el servidor, que es quien
 * responde el 403; esto solo evita ofrecer lo que el servidor va a rechazar.
 */
@Injectable({ providedIn: 'root' })
export class FincoreSesionRol {
  private readonly ctx = inject(FincoreContexto);
  private readonly plantillas = inject(PlantillasApi);
  private pedido?: Subscription;

  readonly soloLectura = signal(false);

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        this.soloLectura.set(false);
        this.pedido?.unsubscribe(); // una respuesta tardía de la empresa anterior no pisa la de esta
        if (empresa) {
          this.pedido = this.plantillas.usuario().subscribe({
            next: u => this.soloLectura.set(u?.solo_lectura === true),
            error: () => this.soloLectura.set(false),
          });
        }
      });
    });
  }
}
