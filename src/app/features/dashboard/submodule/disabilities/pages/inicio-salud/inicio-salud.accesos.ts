/**
 * Inicio de Salud (reunion funcional 2026-11-24, S-6: «que todos los modulos tengan inicio», pedido de
 * Michael). Basico, de accesos: las tarjetas de los submodulos de Salud que el usuario tiene en su menu,
 * agrupadas como el menu (Incapacidades, Radicacion, SEVENET, Liquidacion).
 *
 * Que tarjeta ve cada quien lo decide el MISMO arbol de permisos que pinta el menu
 * (`PermissionsService.listReadableModules`): una tarjeta nunca ofrece una pantalla que el menu no
 * muestra. Puro: se prueba sin `localStorage`.
 */

export const BASE_SALUD = '/dashboard/disabilities';
export const RUTA_INICIO_SALUD = `${BASE_SALUD}/inicio-salud`;
export const RUTA_CARGA_ARL = `${BASE_SALUD}/radicacion/carga-arl`;

export interface ModuloMenu {
  nombre: string;
  ruta: string;
  icono: string;
  padres: string[];
}

export interface AccesoSalud {
  ruta: string;
  nombre: string;
  icono: string;
  descripcion: string;
  /** Pantalla nueva que aun no esta en el menu (lleva «Modo prueba»). */
  nueva?: boolean;
}

export interface GrupoSalud {
  titulo: string;
  icono: string;
  accesos: AccesoSalud[];
}

/** Orden y ayuda de cada submodulo (el NOMBRE y el ICONO salen del menu del usuario). */
const CATALOGO: readonly { ruta: string; descripcion: string; icono: string }[] = [
  { ruta: `${BASE_SALUD}/inicio`, descripcion: 'Estadísticas de incapacidades de lo que ve tu usuario', icono: 'monitoring' },
  { ruta: `${BASE_SALUD}/registro`, descripcion: 'Registrar una incapacidad y sus soportes', icono: 'post_add' },
  { ruta: `${BASE_SALUD}/consulta`, descripcion: 'Buscar, ver el detalle y exportar', icono: 'fact_check' },
  { ruta: `${BASE_SALUD}/informes`, descripcion: 'Estadísticas, 180/540, recurrencia y top', icono: 'insights' },
  { ruta: `${BASE_SALUD}/alertas`, descripcion: 'Bandeja de alertas por atender', icono: 'notification_important' },
  { ruta: `${BASE_SALUD}/sst`, descripcion: 'Investigaciones de accidentes (ARL)', icono: 'health_and_safety' },
  { ruta: `${BASE_SALUD}/correos`, descripcion: 'Correos a las empresas usuarias', icono: 'forward_to_inbox' },
  { ruta: `${BASE_SALUD}/radicacion`, descripcion: 'Anotar el radicado de la EPS o la ARL', icono: 'assignment_turned_in' },
  { ruta: RUTA_CARGA_ARL, descripcion: 'Cruzar los activos de la ARL con la fecha de ingreso del contrato', icono: 'fact_check' },
  { ruta: `${BASE_SALUD}/radicacion/recobro`, descripcion: 'Recobros de incapacidades negadas', icono: 'replay' },
  { ruta: `${BASE_SALUD}/sevenet`, descripcion: 'Primera hoja y archivo plano para SEVENET', icono: 'archive' },
  { ruta: `${BASE_SALUD}/liquidacion`, descripcion: 'Cargar la liquidación de la EPS', icono: 'upload_file' },
  { ruta: `${BASE_SALUD}/liquidacion/pagos`, descripcion: 'Pagos recibidos', icono: 'payments' },
  { ruta: `${BASE_SALUD}/liquidacion/negaciones`, descripcion: 'Negaciones y sus causales', icono: 'block' },
];

/** Orden de los grupos (los nombres del menu de Salud) y su icono. */
const GRUPOS: readonly { titulo: string; icono: string }[] = [
  { titulo: 'Incapacidades', icono: 'healing' },
  { titulo: 'Radicación', icono: 'assignment_turned_in' },
  { titulo: 'SEVENET', icono: 'archive' },
  { titulo: 'Liquidación', icono: 'request_quote' },
];

function sinTildes(t: string): string {
  return t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/**
 * El grupo de un modulo: el padre que cuelga de «Salud» (Incapacidades, Radicacion, Liquidacion) o el
 * propio modulo si cuelga directo de Salud (SEVENET).
 */
function grupoDe(m: ModuloMenu): string {
  const i = m.padres.findIndex((p) => sinTildes(p) === 'salud');
  if (i >= 0 && m.padres.length > i + 1) return m.padres[i + 1];
  if (i >= 0) return m.nombre;
  return m.padres[m.padres.length - 1] ?? m.nombre;
}

/**
 * Los grupos de tarjetas de quien entra. `puedeLeer` decide la tarjeta de Carga masiva ARL mientras no
 * este en el menu (hereda el permiso de Radicar, igual que el guard).
 */
export function gruposSalud(modulos: readonly ModuloMenu[], puedeLeer: (ruta: string) => boolean): GrupoSalud[] {
  const propios = modulos.filter(
    (m) => m.ruta.startsWith(`${BASE_SALUD}/`) && m.ruta !== RUTA_INICIO_SALUD,
  );
  const porRuta = new Map(propios.map((m) => [m.ruta, m]));
  const porGrupo = new Map<string, AccesoSalud[]>();
  const agregar = (grupo: string, a: AccesoSalud) => {
    const clave = sinTildes(grupo);
    if (!porGrupo.has(clave)) porGrupo.set(clave, []);
    porGrupo.get(clave)!.push(a);
  };
  for (const c of CATALOGO) {
    const m = porRuta.get(c.ruta);
    if (m) {
      agregar(grupoDe(m), { ruta: m.ruta, nombre: m.nombre, icono: m.icono || c.icono, descripcion: c.descripcion });
      porRuta.delete(c.ruta);
    } else if (c.ruta === RUTA_CARGA_ARL && puedeLeer(RUTA_CARGA_ARL)) {
      // Aun sin su fila en el menu: la ve quien tiene Radicar (de quien hereda el permiso).
      const radicar = propios.find((p) => p.ruta === `${BASE_SALUD}/radicacion`);
      if (radicar) {
        agregar(grupoDe(radicar), { ruta: c.ruta, nombre: 'Carga masiva ARL', icono: c.icono, descripcion: c.descripcion, nueva: true });
      }
    }
  }
  // Lo que el menu trae y el catalogo no conoce tambien sale (al final de su grupo): nada se esconde.
  for (const m of porRuta.values()) {
    agregar(grupoDe(m), { ruta: m.ruta, nombre: m.nombre, icono: m.icono || 'chevron_right', descripcion: '' });
  }
  const salida: GrupoSalud[] = [];
  for (const g of GRUPOS) {
    const accesos = porGrupo.get(sinTildes(g.titulo));
    if (accesos?.length) salida.push({ titulo: g.titulo, icono: g.icono, accesos });
    porGrupo.delete(sinTildes(g.titulo));
  }
  for (const [, accesos] of porGrupo) {
    if (accesos.length) salida.push({ titulo: 'Otros', icono: 'apps', accesos });
  }
  return salida;
}
