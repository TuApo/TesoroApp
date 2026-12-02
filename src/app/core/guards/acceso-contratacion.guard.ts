import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { PermissionsService } from '../services/permissions.service';
import { getLocalStorageItem } from '../utils/safe-storage';
import { RUTA_ASPIRANTE, entraComoAspirante, rolesDelUsuarioActual } from '../../features/dashboard/submodule/aspirante/aspirante-acceso';
import { esModoAspirante } from '../utils/modo-aspirante';

/** Módulo del que se hereda el permiso: "Proceso de Contratación" (Selección y Contratación). */
export const RUTA_PROCESO_CONTRATACION = '/dashboard/hiring/recruitment-pipeline';

/** Link propio del Escáner de documento (fuera del dashboard, como el formulario). */
export const RUTA_ESCANER_DOCUMENTO = '/escaner-documento';

/** Clave donde se recuerda a qué link volver después de iniciar sesión. */
export const CLAVE_VOLVER_A = 'tuapo.volverA';

/**
 * Únicos destinos a los que el login puede devolver (nada de redirecciones abiertas): rutas exactas
 * (se ignora su query) o patrones anclados que deben casar con el destino COMPLETO.
 */
const DESTINOS_PERMITIDOS: readonly (string | RegExp)[] = [
  RUTA_ESCANER_DOCUMENTO,
  // Validar comprobante (L-T-D4c, 16-nov-2026, autorizado por el coordinador de tesorería): lo abre el QR
  // de la libranza con la cámara del celular. SOLO esa ruta con un número de autorización (mayúsculas,
  // dígitos y guion, hasta 30: MER-261111-0007, AUT-…, M940112), sin query, fragmento ni nada más.
  /^\/dashboard\/tesoreria\/autorizaciones\/validar\/[A-Z0-9-]{1,30}$/,
];

/**
 * Escáner de documento (pedido 2026-11-04): solo con sesión y con acceso a Contratación (el rol
 * de contratación o cualquier rol que pueda LEER "Proceso de Contratación"). Sin sesión → al
 * login, recordando volver aquí; sin ese acceso → al inicio. Fail-closed.
 *
 * Un aspirante (18-nov-2026) sin ese acceso va a su formulario, sin aviso: el Inicio no es para
 * él (lo rebotaría `inicioAspiranteGuard`) y el aviso le pediría a un administrador un acceso que
 * no le corresponde.
 */
export const accesoContratacionGuard: CanActivateFn = (_route, state) => {
  const router = inject(Router);
  if (!haySesion()) {
    try { sessionStorage.setItem(CLAVE_VOLVER_A, state.url); } catch { /* sin storage: irá al dashboard */ }
    return router.parseUrl('/');
  }
  if (inject(PermissionsService).canReadExactRoute(RUTA_PROCESO_CONTRATACION)) return true;
  if (esModoAspirante()) return router.parseUrl(RUTA_ASPIRANTE);
  // Que se sepa por qué no abrió (antes iba al panel sin decir nada).
  setTimeout(() => void import('sweetalert2').then(({ default: Swal }) => Swal.fire({
    icon: 'info',
    title: 'Sin acceso al Escáner de documento',
    text: 'Tu rol no tiene acceso a "Proceso de Contratación". Pídele a un administrador que te lo habilite.',
    confirmButtonText: 'Entendido',
  })), 300);
  return router.parseUrl('/dashboard');
};

/**
 * A dónde ir después de iniciar sesión: el link que se pidió antes del login (si es uno de los
 * permitidos); si no, una cuenta cuyos roles son todos de no personal y entre ellos está
 * ASPIRANTE va al módulo Aspirante; el resto, al dashboard. Se consume: solo sirve una vez.
 */
export function destinoTrasLogin(): string {
  let v: string | null = null;
  try {
    v = sessionStorage.getItem(CLAVE_VOLVER_A);
    sessionStorage.removeItem(CLAVE_VOLVER_A);
  } catch { /* nada */ }
  const ruta = (v ?? '').split('?')[0].split('#')[0];
  if (v && DESTINOS_PERMITIDOS.some(d => (typeof d === 'string' ? d === ruta : d.test(v)))) return v;
  return entraComoAspirante(rolesDelUsuarioActual()) ? RUTA_ASPIRANTE : '/dashboard';
}

function haySesion(): boolean {
  return !!(getLocalStorageItem('token') || getLocalStorageItem('Authorization'));
}
