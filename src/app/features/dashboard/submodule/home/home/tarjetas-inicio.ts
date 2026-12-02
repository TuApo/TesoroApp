/**
 * Qué tarjetas de categoría del Inicio ve cada quien. Función pura, aparte del componente,
 * para probarla sin montar el Inicio (que arrastra PDF, Excel y escenas 3D).
 */
import { esPersonal } from '../../aspirante/aspirante-acceso';

export interface TarjetasInicio {
  /** Robots y Reportes (y, con `admin`, Contratación). */
  general: boolean;
  comercializadora: boolean;
  traslado: boolean;
  /** Migración y Contratación. */
  admin: boolean;
}

const NINGUNA: Readonly<TarjetasInicio> = Object.freeze({
  general: false,
  comercializadora: false,
  traslado: false,
  admin: false,
});

/**
 * @param user  el `user` guardado en localStorage (`rol.nombre` es el rol principal).
 * @param roles roles EFECTIVOS (principal + multi-rol V40), p. ej. `rolesDelUsuarioActual()`.
 *
 * Hasta el 18-nov-2026 `general` era «todo el que no sea TRASLADOS», así que un ASPIRANTE o un
 * OPERARIO veían Robots / Reportes / Contratación: tarjetas de trabajo del personal, cuyos datos
 * el gateway les niega. Ahora además hace falta algún rol de personal (`esPersonal`): ningún rol
 * de ROLES_NO_PERSONAL (ASPIRANTE, SIN-ASIGNAR, OPERARIO) las ve. Para el personal, igual que antes.
 */
export function tarjetasInicio(user: any, roles: readonly unknown[]): TarjetasInicio {
  const rol = user?.rol?.nombre ?? 'SIN-ASIGNAR';
  if (!user || rol === 'SIN-ASIGNAR') return { ...NINGUNA };

  const correo = (user?.correo_electronico ?? '').toString().toLowerCase();
  const isAdmin = rol === 'ADMIN';
  const isGerencia = rol === 'GERENCIA';
  const isTraslados = rol === 'TRASLADOS';
  const isComercial = rol === 'COMERCIALIZADORA';
  const isAliasTuAfiliacion = correo === 'tuafiliacion@tsservicios.co';

  return {
    general: !isTraslados && esPersonal(roles),
    comercializadora: isComercial || isAdmin || isGerencia || isAliasTuAfiliacion,
    traslado: isTraslados || isAdmin || isGerencia || isAliasTuAfiliacion,
    admin: isGerencia || isAdmin,
  };
}
