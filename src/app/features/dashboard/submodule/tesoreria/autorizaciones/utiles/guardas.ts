import { inject } from '@angular/core';
import { CanActivateFn, CanDeactivateFn, Router } from '@angular/router';

import { CLAVE_VOLVER_A } from '../../../../../../core/guards/acceso-contratacion.guard';
import { PermissionsService } from '../../../../../../core/services/permissions.service';

/**
 * No deja salir de una pantalla mientras tiene un envío sin terminar (autorizar, ejecutar): si la
 * cajera se va con el POST en vuelo, la operación queda hecha en el servidor y nadie ve el código
 * ni imprime la libranza. Dura lo que tarde la respuesta; después se navega normal.
 */
export const sinEnviosEnVuelo: CanDeactivateFn<{ enVuelo?: () => boolean }> =
  pantalla => !(pantalla?.enVuelo?.() ?? false);

/**
 * Para `@HostListener('window:beforeunload', ['$event'])` de las pantallas que envían dinero: con un
 * envío en vuelo o sin resolver, el navegador pregunta antes de recargar o cerrar la pestaña (un F5
 * en mitad de una autorización perdía el bloqueo). El texto lo pone el navegador.
 */
export function avisarAntesDeSalir(evento: BeforeUnloadEvent, enVuelo: boolean): void {
  if (!enVuelo) return;
  evento.preventDefault();
  // Navegadores viejos (y el WebView) siguen mirando `returnValue`.
  evento.returnValue = '';
}

/**
 * Qué módulos del menú dan acceso a cada pantalla nueva: el suyo (el menú nuevo de tesorería, cuando
 * salga) o el de la pantalla de siempre que reemplaza. Así nadie gana ni pierde acceso al cambiar de
 * pantalla: puede abrirla quien hoy puede abrir la vieja, y cuando el menú nuevo se despliegue, quien
 * tenga la entrada nueva. El servidor sigue exigiendo su capacidad en cada operación (403).
 */
export const ACCESO_PANTALLAS = {
  bonoMercado: ['/dashboard/tesoreria/autorizaciones/bono-mercado', '/dashboard/authorizations/market-bonus'],
  calamidad: [
    '/dashboard/tesoreria/autorizaciones/prestamo-calamidad',
    '/dashboard/money-loan/emergency-loan',
    '/dashboard/authorizations/money-loan',
  ],
  programado: ['/dashboard/tesoreria/autorizaciones/prestamo-programado', '/dashboard/money-loan/loan-to-perform'],
  /**
   * «Validar comprobante» (D4, solo lectura, sin entrada propia en el menú): quien pueda abrir cualquiera
   * de las pantallas que imprimen libranza, también la de Bono feria. El servidor exige PUEDE_OPERAR.
   */
  validar: [
    '/dashboard/tesoreria/autorizaciones/bono-mercado', '/dashboard/authorizations/market-bonus',
    '/dashboard/tesoreria/feria',
    '/dashboard/tesoreria/autorizaciones/prestamo-calamidad', '/dashboard/money-loan/emergency-loan',
    '/dashboard/authorizations/money-loan',
    '/dashboard/tesoreria/autorizaciones/prestamo-programado', '/dashboard/money-loan/loan-to-perform',
  ],
} as const;

/**
 * «Validar comprobante» abierto SIN sesión (el QR de la libranza leído con la cámara del celular, en un
 * navegador donde no se ha entrado): se recuerda a dónde iba y se manda al login, que vuelve aquí solo si
 * el destino es exactamente `…/autorizaciones/validar/<número>` (lista de `core/guards`, L-T-D4c). Con
 * sesión no hace nada: decide `conPermisoDe`. Sin esto, la pantalla mandaba al inicio y luego al login, y
 * había que volver a escanear.
 */
export const conSesionParaValidar: CanActivateFn = (_route, state) => {
  if (haySesionAbierta()) return true;
  try { sessionStorage.setItem(CLAVE_VOLVER_A, state.url); } catch { /* sin storage: irá al inicio */ }
  return inject(Router).parseUrl('/');
};

/** Lo mismo que mira `core/guards` para saber si hay sesión (token guardado por el login). */
function haySesionAbierta(): boolean {
  try {
    return !!(localStorage.getItem('token') || localStorage.getItem('Authorization'));
  } catch {
    return false;
  }
}

/**
 * Guarda de las pantallas de autorizaciones (F5: «URL directa a una pantalla sin permiso: no se ve ni
 * se opera»). Entra solo quien puede LEER alguno de esos módulos en su árbol de permisos. A
 * diferencia del guard general del menú (que deja pasar lo que no está en el árbol y, por la raíz
 * «Tesorería», dejaría entrar a cualquiera con algo de tesorería), esta es cerrada: sin árbol o sin
 * ninguno de esos módulos, no entra. Lleva al inicio y dice por qué.
 */
export function conPermisoDe(rutas: readonly string[], pantalla: string): CanActivateFn {
  return () => {
    const permisos = inject(PermissionsService);
    if (rutas.some(r => permisos.canReadExactRoute(r))) return true;
    setTimeout(() => void import('sweetalert2').then(({ default: Swal }) => Swal.fire({
      icon: 'info',
      title: `Sin acceso a ${pantalla}`,
      text: 'Tu usuario no tiene permiso para esta pantalla. Si lo necesitas, pídelo a quien administra tesorería.',
      confirmButtonText: 'Entendido',
    })), 300);
    return inject(Router).parseUrl('/dashboard');
  };
}
