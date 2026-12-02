import Swal from 'sweetalert2';

import { pesos } from './formato';

/**
 * Confirmación cuando lo que se va a autorizar cabe en el cupo, pero la persona ya se llevó
 * compras en la web que todavía no están en su saldo: con ellas quedaría sobregirada. No bloquea
 * (el servidor hoy lo permite): pide que quien autoriza lo decida a conciencia.
 */
export async function confirmarSobregiroPorComprasSinReflejar(sobregiro: number): Promise<boolean> {
  const r = await Swal.fire({
    icon: 'warning',
    title: 'Ya tiene compras sin reflejar',
    text: `Con lo que ya se llevó, esta autorización lo dejaría sobregirado en ${pesos(sobregiro)}. ¿Autorizar de todos modos?`,
    showCancelButton: true,
    confirmButtonText: 'Autorizar de todos modos',
    cancelButtonText: 'Volver',
    focusCancel: true,
  });
  return r.isConfirmed === true;
}
