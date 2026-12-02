import { inject } from '@angular/core';
import { CanActivateChildFn, Router } from '@angular/router';
import Swal from 'sweetalert2';

import { NetworkStatusService } from '../services/network-status.service';
import { DIAS_MAX_SIN_VALIDAR, idUsuarioActual, plazoVencido, ultimaValidacion } from '../security/plazo-offline';

/**
 * D2: una sesión que sigue abierta sin red tampoco opera pasado el plazo; si no, bastaba con no
 * cerrarla. Con red no hace nada: decide el backend. Lo pendiente queda intacto (I1).
 */
export const plazoOfflineGuard: CanActivateChildFn = () => {
  if (inject(NetworkStatusService).isOnline) return true;
  if (!plazoVencido(ultimaValidacion(idUsuarioActual()))) return true;

  void Swal.fire({
    icon: 'warning',
    title: 'Hace falta conexión',
    text: `Llevas más de ${DIAS_MAX_SIN_VALIDAR} días sin validar tu cuenta. Conéctate a internet y entra de nuevo. `
      + 'Lo que tienes pendiente sigue guardado en este equipo y se subirá entonces.',
  });
  return inject(Router).parseUrl('/');
};
