import type { ModuloAccesible } from '@/app/core/services/permissions.service';
import { normalizarTexto } from '@/app/core/services/permissions.service';

/**
 * Tarjetas de navegación de Inicio: los submódulos de Tesorería en el orden del menú que pidió la
 * funcional (REQUISITOS §F1) y, al final, «Por revisar» con todo lo demás que cuelga hoy de Tesorería.
 *
 * Qué tarjeta ve cada quien lo decide el mismo árbol de permisos que pinta el menú
 * (`PermissionsService`): una tarjeta nunca ofrece una pantalla que el guard luego bloquearía.
 * El permiso de verdad lo sigue exigiendo el servidor en cada pantalla.
 */

export type GrupoAcceso = 'Consulta' | 'Historial' | 'Autorizaciones' | 'Informes' | 'Condiciones' | 'Por revisar';

export interface Acceso {
  id: string;
  titulo: string;
  descripcion: string;
  /** Ruta absoluta de la app. */
  ruta: string;
  icono: string;
  grupo: GrupoAcceso;
  /** Migaja del menú, solo en «Por revisar» (de dónde cuelga hoy). */
  migaja?: string;
}

/** Lo que Inicio necesita del servicio de permisos (así se prueba sin `localStorage`). */
export interface FuentePermisos {
  canReadRoute(url: string): boolean;
  listReadableModules(): ModuloAccesible[];
}

export const RUTA_INICIO = '/dashboard/tesoreria/inicio';

/** El menú nuevo de Tesorería (§F1; menú v5, V163_40 del 17-nov: Retirados con saldo pasó a Consulta), sin Inicio. */
export const ACCESOS_TESORERIA: readonly Acceso[] = [
  { id: 'desprendibles', grupo: 'Consulta', titulo: 'Desprendibles', icono: 'receipt_long',
    ruta: '/dashboard/tesoreria/consulta/desprendibles', descripcion: 'Comprobantes de pago por cédula, plantillas y correos.' },
  { id: 'cargas-masivas', grupo: 'Consulta', titulo: 'Cargas masivas', icono: 'upload_file',
    ruta: '/dashboard/tesoreria/consulta/cargas-masivas', descripcion: 'Saldos y estados por Excel o en la página, con vista previa.' },
  { id: 'retirados-con-saldo', grupo: 'Consulta', titulo: 'Retirados con saldo', icono: 'person_remove',
    ruta: '/dashboard/tesoreria/consulta/retirados-con-saldo', descripcion: 'Personas retiradas que todavía tienen saldo con tesorería.' },
  { id: 'historial', grupo: 'Historial', titulo: 'Historial', icono: 'history',
    ruta: '/dashboard/tesoreria/historial', descripcion: 'Todas las autorizaciones y ejecuciones en tabla, con filtros y Excel.' },
  { id: 'bono-mercado', grupo: 'Autorizaciones', titulo: 'Bono mercado', icono: 'shopping_basket',
    ruta: '/dashboard/tesoreria/autorizaciones/bono-mercado', descripcion: 'Autorizar con el cupo en vivo y ejecutar con el valor real.' },
  { id: 'bono-feria', grupo: 'Autorizaciones', titulo: 'Bono feria', icono: 'storefront',
    ruta: '/dashboard/tesoreria/feria', descripcion: 'Venta rápida de combos en ferias.' },
  { id: 'prestamo-programado', grupo: 'Autorizaciones', titulo: 'Bono préstamo programado', icono: 'event_repeat',
    ruta: '/dashboard/tesoreria/autorizaciones/prestamo-programado', descripcion: 'Solicitudes, estudio y base de la quincena.' },
  { id: 'prestamo-calamidad', grupo: 'Autorizaciones', titulo: 'Bono calamidad', icono: 'volunteer_activism',
    ruta: '/dashboard/tesoreria/autorizaciones/prestamo-calamidad', descripcion: 'Préstamo en efectivo o transferencia y aprobación de giros.' },
  { id: 'informes', grupo: 'Informes', titulo: 'Informes tesorería', icono: 'insights',
    ruta: '/dashboard/tesoreria/informes', descripcion: 'Tablero por fechas y persona, y Excel consolidado.' },
  { id: 'condiciones', grupo: 'Condiciones', titulo: 'Condiciones de topes', icono: 'tune',
    ruta: '/dashboard/tesoreria/condiciones', descripcion: 'Cuánto puede sacar cada trabajador, con simulador.' },
];

/** Accesos visibles para quien entra, en el orden del menú. */
export function accesosVisibles(permisos: FuentePermisos): Acceso[] {
  return ACCESOS_TESORERIA.filter(a => seguro(() => permisos.canReadRoute(a.ruta), true));
}

/**
 * «Por revisar»: lo que de verdad cuelga de Tesorería › «Por revisar» en el árbol de permisos del menú (v5: la
 * Gestión de trabajadores vieja; para ADMIN, también las pantallas anteriores). Sale del árbol, no de una lista
 * escrita aquí: si mañana se mueve algo en el menú, la tarjeta lo sigue. Lo que el menú ya puso en su sitio
 * (Retirados con saldo en Consulta, Traslados EPS fuera de Tesorería) NO se repite aquí.
 */
export function accesosPorRevisar(permisos: FuentePermisos): Acceso[] {
  // Fuera: las pantallas del menú nuevo (y la propia Inicio), aunque alguna siga colgando de «Por revisar».
  const nuevas = new Set([...ACCESOS_TESORERIA.map(a => a.ruta), RUTA_INICIO]);
  const modulos = seguro(() => permisos.listReadableModules(), [] as ModuloAccesible[]);
  // Los grupos del menú («Operaciones», «Autorizaciones», «Préstamos»…) tienen ruta, pero solo
  // redirigen: la tarjeta va a sus hijos, que traen al grupo en la migaja.
  const grupos = new Set(modulos.flatMap(m => (m.padres ?? []).map(p => normalizarTexto(p))));
  const vistos = new Set<string>();
  const salida: Acceso[] = [];
  for (const m of modulos) {
    const ruta = (m.ruta ?? '').replace(/\/+$/, '');
    if (!ruta || nuevas.has(ruta) || vistos.has(ruta)) continue;
    if (grupos.has(normalizarTexto(m.nombre))) continue;
    const padres = (m.padres ?? []).map(p => normalizarTexto(p));
    // Solo lo que cuelga de Tesorería › «Por revisar» (antes: todo lo de Tesorería que no fuera del menú nuevo).
    if (!padres.includes('tesoreria') || !padres.includes('por revisar')) continue;
    vistos.add(ruta);
    const migaja = (m.padres ?? []).filter(p => normalizarTexto(p) !== 'tesoreria' && normalizarTexto(p) !== 'por revisar').join(' › ');
    salida.push({
      id: `revisar-${ruta}`,
      grupo: 'Por revisar',
      titulo: m.nombre,
      descripcion: migaja ? `Hoy en ${migaja}` : 'Pantalla de tesorería anterior',
      migaja: migaja || undefined,
      ruta,
      icono: (m.icono ?? '').trim() || 'folder_open',
    });
  }
  return salida;
}

function seguro<T>(fn: () => T, respaldo: T): T {
  try {
    return fn();
  } catch {
    return respaldo;
  }
}
