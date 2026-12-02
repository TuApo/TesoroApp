import { CeldaStock, EnvioMercado, FilaTablero, MovimientoKardex } from '../servicios/mercados-api';
import { diasDeInventario, haceCuanto, quienCorto, textoDias } from '../utiles/tiempo';
import { kardexPorDia, reposicion, semaforo, seguimientoEnvio, sugerida } from './estado-oficina';

const celda = (id: number, stock: number, nivel: CeldaStock['nivel'], extra: Partial<CeldaStock> = {}): CeldaStock => ({
  articulo_tipo: 'COMBO', articulo_id: id, nombre: `Combo ${id}`, precio: 75000, activo: true, imagen_version: null, categoria: null,
  stock, en_camino: 0, minimo: 3, nivel, vendidas_hoy: 0, vendidas_7d: 0, ...extra,
});
const fila = (articulos: CeldaStock[]): FilaTablero => ({
  id: 1, nombre: 'Soacha', destino: 'SOACHA', encargado_nombre: null, minimo_general: null,
  stock_total: articulos.reduce((s, a) => s + a.stock, 0), en_camino: 0, por_reponer: 0, articulos,
});

describe('Tablero de oficinas: cuentas', () => {
  it('semáforo: rojo si algo se agotó, ámbar si algo está en el mínimo, verde si todo está bien; gris sin envíos', () => {
    expect(semaforo(fila([celda(1, 8, 'OK'), celda(2, 0, 'AGOTADO')]))).toBe('agotado');
    expect(semaforo(fila([celda(1, 8, 'OK'), celda(2, 2, 'MINIMO')]))).toBe('minimo');
    expect(semaforo(fila([celda(1, 8, 'OK')]))).toBe('ok');
    expect(semaforo(fila([celda(1, 0, 'SIN_MOVIMIENTO')]))).toBe('nuevo');
    expect(semaforo(fila([celda(1, 0, 'SIN_MOVIMIENTO', { en_camino: 10 })]))).toBe('camino');
  });

  it('reposición: todo lo que está en el mínimo o agotado, hasta el doble del mínimo menos lo que hay y lo que va', () => {
    const f = fila([celda(1, 8, 'OK'), celda(2, 2, 'MINIMO'), celda(3, 0, 'AGOTADO', { en_camino: 1 })]);
    expect(reposicion(f)).toBe('COMBO:2:4,COMBO:3:5');
    expect(sugerida(0, 0)).toBe(10);
    expect(sugerida(9, 3)).toBe(1);
  });

  it('días de inventario al ritmo de la última semana', () => {
    expect(diasDeInventario(14, 7)).toBe(14);
    expect(diasDeInventario(10, 0)).toBeNull();
    expect(textoDias(6.4)).toBe('≈ 6 días');
    expect(textoDias(0.5)).toBe('menos de 1 día');
    expect(textoDias(null)).toBe('');
  });

  it('seguimiento de un envío: ventas menos ventas deshechas desde el acta, y el peor nivel de hoy', () => {
    const e = {
      id: 1, numero: 'ENV-1', oficina_id: 1, oficina: 'Soacha', estado: 'RECIBIDO', recibido_en: '2026-11-20T17:00:00Z',
      items: [{ linea: 1, articulo_tipo: 'COMBO', articulo_id: 2, nombre: 'Combo 2', cantidad: 8 }],
    } as unknown as EnvioMercado;
    const k = [
      { id: 1, articulo_tipo: 'COMBO', articulo_id: 2, movimiento: 'VENTA', cantidad: -1, en: '2026-11-21T15:00:00Z' },
      { id: 2, articulo_tipo: 'COMBO', articulo_id: 2, movimiento: 'VENTA', cantidad: -2, en: '2026-11-22T15:00:00Z' },
      { id: 3, articulo_tipo: 'COMBO', articulo_id: 2, movimiento: 'VENTA_ANULADA', cantidad: 1, en: '2026-11-22T16:00:00Z' },
      { id: 4, articulo_tipo: 'COMBO', articulo_id: 2, movimiento: 'VENTA', cantidad: -5, en: '2026-11-19T15:00:00Z' },
      { id: 5, articulo_tipo: 'COMBO', articulo_id: 9, movimiento: 'VENTA', cantidad: -1, en: '2026-11-22T15:00:00Z' },
    ] as unknown as MovimientoKardex[];
    const s = seguimientoEnvio(e, k, fila([celda(2, 2, 'MINIMO'), celda(9, 0, 'AGOTADO')]));
    expect(s).toEqual({ vendidas: 2, nivel: 'MINIMO' });
    expect(seguimientoEnvio({ ...e, estado: 'EN_CAMINO', recibido_en: null } as EnvioMercado, k, null)).toBeNull();
  });

  it('kardex por día: entradas arriba y salidas abajo, en días de Bogotá', () => {
    const ahora = Date.parse('2026-11-24T15:00:00Z');
    const k = [
      { cantidad: 10, en: '2026-11-24T14:00:00Z' }, { cantidad: -1, en: '2026-11-24T14:30:00Z' },
      // 02:00 UTC del 24 = 21:00 del 23 en Bogotá
      { cantidad: -2, en: '2026-11-24T02:00:00Z' },
    ] as unknown as MovimientoKardex[];
    const d = kardexPorDia(k, 14, ahora);
    expect(d.length).toBe(14);
    expect(d[13]).toEqual({ dia: '2026-11-24', etiqueta: '24', entradas: 10, salidas: 1 });
    expect(d[12].salidas).toBe(2);
  });

  it('textos cortos de tiempo y de quién', () => {
    const ahora = Date.parse('2026-11-24T15:00:00Z');
    expect(haceCuanto('2026-11-24T14:59:30Z', ahora)).toBe('hace un momento');
    expect(haceCuanto('2026-11-23T14:00:00Z', ahora)).toBe('ayer');
    expect(haceCuanto('2026-11-20T15:00:00Z', ahora)).toBe('hace 4 días');
    expect(quienCorto('brandon.torres@tuapo.co')).toBe('brandon.torres');
  });
});
