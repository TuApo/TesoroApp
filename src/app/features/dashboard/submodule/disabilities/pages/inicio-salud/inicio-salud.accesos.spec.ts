import { RUTA_CARGA_ARL, RUTA_INICIO_SALUD, gruposSalud, type ModuloMenu } from './inicio-salud.accesos';

const B = '/dashboard/disabilities';

function mod(nombre: string, ruta: string, padres: string[]): ModuloMenu {
  return { nombre, ruta, icono: '', padres };
}

describe('Inicio de Salud (S-6, 24-nov) · accesos', () => {
  const todo: ModuloMenu[] = [
    mod('Salud', '/dashboard/salud', []),
    mod('Inicio', RUTA_INICIO_SALUD, ['Salud']),
    mod('Inicio de incapacidades', `${B}/inicio`, ['Salud', 'Incapacidades']),
    mod('Registro de incapacidad', `${B}/registro`, ['Salud', 'Incapacidades']),
    mod('Consulta de incapacidades', `${B}/consulta`, ['Salud', 'Incapacidades']),
    mod('Radicar', `${B}/radicacion`, ['Salud', 'Radicación']),
    mod('Recobro', `${B}/radicacion/recobro`, ['Salud', 'Radicación']),
    mod('SEVENET', `${B}/sevenet`, ['Salud']),
    mod('Cargar liquidación', `${B}/liquidacion`, ['Salud', 'Liquidación']),
    mod('Pantalla nueva', `${B}/otra`, ['Salud', 'Incapacidades']),
  ];

  it('agrupa como el menu, sin el propio Inicio ni la raiz, y no esconde lo que el catalogo no conoce', () => {
    const g = gruposSalud(todo, () => true);
    expect(g.map((x) => x.titulo)).toEqual(['Incapacidades', 'Radicación', 'SEVENET', 'Liquidación']);
    expect(g[0].accesos.map((a) => a.nombre)).toEqual([
      'Inicio de incapacidades', 'Registro de incapacidad', 'Consulta de incapacidades', 'Pantalla nueva',
    ]);
    // Carga masiva ARL aun sin fila de menu: entre Radicar y Recobro, marcada como nueva.
    expect(g[1].accesos.map((a) => a.ruta)).toEqual([`${B}/radicacion`, RUTA_CARGA_ARL, `${B}/radicacion/recobro`]);
    expect(g[1].accesos[1].nueva).toBeTrue();
    expect(g.flatMap((x) => x.accesos).some((a) => a.ruta === RUTA_INICIO_SALUD)).toBeFalse();
  });

  it('nivel 1 (solo Registro y Consulta): sin Radicacion no hay Carga masiva ARL', () => {
    const n1 = todo.filter((m) => /registro|consulta/.test(m.ruta));
    const g = gruposSalud(n1, () => true);
    expect(g.length).toBe(1);
    expect(g[0].accesos.length).toBe(2);
  });

  it('cuando la Carga masiva ARL ya esta en el menu sale con su nombre del menu, una sola vez', () => {
    const conMenu = [...todo, mod('Carga masiva ARL', RUTA_CARGA_ARL, ['Salud', 'Radicación'])];
    const radic = gruposSalud(conMenu, () => true)[1].accesos;
    expect(radic.filter((a) => a.ruta === RUTA_CARGA_ARL).length).toBe(1);
    expect(radic.find((a) => a.ruta === RUTA_CARGA_ARL)?.nueva).toBeUndefined();
  });

  it('sin modulos de Salud no hay grupos', () => {
    expect(gruposSalud([mod('Tesorería', '/dashboard/tesoreria/inicio', ['Tesorería'])], () => true)).toEqual([]);
  });
});
