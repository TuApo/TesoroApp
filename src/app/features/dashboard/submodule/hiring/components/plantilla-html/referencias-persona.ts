import { Injectable, inject } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { RegistroProcesoContratacion } from '../../service/registro-proceso-contratacion/registro-proceso-contratacion';
import type { DatosPersonaReferencias } from './sugerencia-referencias';

/**
 * Referencias y experiencias de la persona en ms-hr, para armar el comentario de cada referencia
 * de la ficha técnica (parentesco, tiempo que lo conoce, cargo, tiempo trabajado, motivo de retiro)
 * aunque la ficha no muestre esas celdas (ver `conDatosDeReferencias`). Nunca bloquea la ficha:
 * sin respuesta devuelve {} y la frase sale con lo que la ficha sí muestra.
 */
@Injectable({ providedIn: 'root' })
export class ReferenciasPersonaService {
  private readonly registro = inject(RegistroProcesoContratacion);

  async cargar(cedula: string | null | undefined): Promise<DatosPersonaReferencias> {
    const ced = String(cedula ?? '').trim();
    if (!ced) return {};
    try {
      const cand: any = await firstValueFrom(this.registro.getCandidatoPorDocumento(ced, true).pipe(timeout(15000)));
      return {
        referencias: Array.isArray(cand?.referencias) ? cand.referencias : [],
        experiencias: Array.isArray(cand?.experiencias) ? cand.experiencias : [],
      };
    } catch {
      return {};
    }
  }
}
