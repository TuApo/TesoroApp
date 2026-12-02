import { UrlMatcher, UrlSegment } from '@angular/router';

/** Raíz de las pantallas nuevas de autorizaciones (para armar las URL de las pestañas). */
export const RUTA_AUTORIZACIONES = '/dashboard/tesoreria/autorizaciones';

/**
 * Una pantalla con pestañas en la URL: `base` (pestaña principal) y `base/<pestaña>` para las demás.
 *
 * Es UNA sola ruta a propósito: al pasar de una pestaña a otra el componente es el mismo y no se
 * pierde lo que la cajera tiene a medias. La pestaña llega como parámetro `pestana`, así el enlace
 * directo y el botón atrás funcionan. Y como la URL sigue empezando por la de la pantalla, el guard
 * de permisos del menú le aplica el permiso de esa pantalla.
 */
export function conPestanas(base: string, pestanas: readonly string[]): UrlMatcher {
  return (segmentos: UrlSegment[]) => {
    if (segmentos.length === 0 || segmentos[0].path !== base) return null;
    if (segmentos.length === 1) return { consumed: segmentos };
    if (segmentos.length === 2 && pestanas.includes(segmentos[1].path)) {
      return { consumed: segmentos, posParams: { pestana: segmentos[1] } };
    }
    return null;
  };
}
