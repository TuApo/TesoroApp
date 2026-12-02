import type { FilaSinEjecutar } from '../../compartido/servicios/informes-api';
import { COLOR_FUERA_DE_PLAZO, COLOR_VENCIDA, graficaSinEjecutar, renglonesPorCajera, renglonesPorPunto } from '../graficas';
import { partesDelCorte, partesDelResumen, textoPlazo } from './plazos';

const TEMA = { oscuro: false, angosto: false };

function fila(cambios: Partial<FilaSinEjecutar>): FilaSinEjecutar {
  return {
    id: 1, codigo_autorizacion: null, numero_documento: '1', nombre: null, autorizado_en: '2026-11-01T15:00:00Z', autorizado_por: null,
    sede: null, tipo_operacion: 'MERCADO', monto: 1, cuotas: 1, dias: 3, dias_para_vencer: 2, vencida: false, observacion: null, ...cambios,
  };
}

describe('Bonos sin ejecutar · reparto por plazo (L-T-F11corte)', () => {
  it('servidor nuevo: vigentes + fuera de plazo (sin las vencidas) + vencidas = total', () => {
    const p = partesDelResumen({
      cantidad: 3548, monto: 625500000, vigentes: { cantidad: 27, monto: 5800000 }, vencidas: { cantidad: 21, monto: 4200000 },
      fuera_de_plazo: { cantidad: 3521, monto: 619700000 },
    }, true);
    expect(p.vigentes).toEqual({ cantidad: 27, monto: 5800000 });
    expect(p.fueraDePlazo).toEqual({ cantidad: 3500, monto: 615500000 });
    expect(p.vencidas).toEqual({ cantidad: 21, monto: 4200000 });
    expect(p.vigentes.cantidad + p.fueraDePlazo.cantidad + p.vencidas.cantidad).toBe(3548);
  });

  it('servidor nuevo con F11 apagado: nada vencido aunque el informe diga «activo» o no', () => {
    const p = partesDelResumen({
      cantidad: 3548, monto: 625500000, vigentes: { cantidad: 27, monto: 5800000 }, vencidas: { cantidad: 0, monto: 0 },
      fuera_de_plazo: { cantidad: 3521, monto: 619700000 },
    }, false);
    expect(p.fueraDePlazo.cantidad).toBe(3521);
    expect(p.vencidas.cantidad).toBe(0);
  });

  it('servidor anterior (sin fuera_de_plazo): sus «vencidas» son vencidas solo con el vencimiento encendido', () => {
    const corte = { cantidad: 10, monto: 1000, vigentes: 4, monto_vigentes: 400, vencidas: 6, monto_vencidas: 600 };
    expect(partesDelCorte(corte, true)).toEqual({
      vigentes: { cantidad: 4, monto: 400 }, fueraDePlazo: { cantidad: 0, monto: 0 }, vencidas: { cantidad: 6, monto: 600 },
    });
    expect(partesDelCorte(corte, false)).toEqual({
      vigentes: { cantidad: 4, monto: 400 }, fueraDePlazo: { cantidad: 6, monto: 600 }, vencidas: { cantidad: 0, monto: 0 },
    });
    // Sin `vigentes` (los cortes por punto del servidor anterior): lo que no es de más de N días.
    expect(partesDelCorte({ cantidad: 10, monto: 1000, vencidas: 6, monto_vencidas: 600 }, false).vigentes).toEqual({ cantidad: 4, monto: 400 });
  });

  it('texto del plazo de cada bono', () => {
    expect(textoPlazo(fila({ vencida: true, puede_vencer: true, dias_para_vencer: 0 }), true)).toBe('Vencida');
    expect(textoPlazo(fila({ puede_vencer: false, dias_para_vencer: null, dias: 400 }), true)).toBe('No vence');
    expect(textoPlazo(fila({ puede_vencer: true, dias_para_vencer: 0 }), true)).toBe('Vence hoy');
    expect(textoPlazo(fila({ puede_vencer: true, dias_para_vencer: 1 }), true)).toBe('Vence mañana');
    expect(textoPlazo(fila({ puede_vencer: true, dias_para_vencer: 3 }), true)).toBe('Vence en 3 días');
    // Servidor anterior: con el vencimiento apagado nada vence, aunque marque `vencida`.
    expect(textoPlazo(fila({ vencida: true, dias_para_vencer: 0 }), false)).toBe('No vence');
    expect(textoPlazo(fila({ vencida: true, dias_para_vencer: 0 }), true)).toBe('Vencida');
  });

  it('la gráfica apila vigentes, fuera de plazo y vencidas, con sus colores y el rótulo de lo más grave', () => {
    const g = graficaSinEjecutar(renglonesPorCajera([
      { autorizado_por: 'A', cantidad: 50, monto: 5000, vigentes: 5, monto_vigentes: 500, vencidas: 0, monto_vencidas: 0, fuera_de_plazo: 45, monto_fuera_de_plazo: 4500 },
      { autorizado_por: 'B', cantidad: 8, monto: 800, vigentes: 1, monto_vigentes: 100, vencidas: 3, monto_vencidas: 300, fuera_de_plazo: 7, monto_fuera_de_plazo: 700 },
      { autorizado_por: 'C', cantidad: 0, monto: 0, vigentes: 0, monto_vigentes: 0, vencidas: 0, monto_vencidas: 0, fuera_de_plazo: 0, monto_fuera_de_plazo: 0 },
    ], true), 'Cajera', TEMA);
    expect(g.claves).toEqual(['B', 'A']);                         // primero quien deja vencer; C (sin nada) no sale
    const series = (g.opciones!.series as unknown as Array<{ name: string; data: number[]; label?: { formatter: (p: { dataIndex: number }) => string } }>);
    expect(series.map(s => s.name)).toEqual(['Vigentes', 'Fuera de plazo', 'Vencidas']);
    expect(series.map(s => s.data)).toEqual([[1, 5], [4, 45], [3, 0]]);
    expect(g.opciones!.color).toEqual(['#2a78d6', COLOR_FUERA_DE_PLAZO.claro, COLOR_VENCIDA.claro]);
    expect(series[2].label!.formatter({ dataIndex: 0 })).toBe('3 vencidas');
    expect(series[2].label!.formatter({ dataIndex: 1 })).toBe('45 fuera de plazo');
    const una = graficaSinEjecutar(renglonesPorCajera([
      { autorizado_por: 'D', cantidad: 2, monto: 200, vigentes: 1, monto_vigentes: 100, vencidas: 1, monto_vencidas: 100, fuera_de_plazo: 1, monto_fuera_de_plazo: 100 },
    ], true), 'Cajera', TEMA);
    expect((una.opciones!.series as unknown as Array<{ label?: { formatter: (p: { dataIndex: number }) => string } }>)[2].label!.formatter({ dataIndex: 0 })).toBe('1 vencida');
    expect(g.tabla.encabezados).toEqual(['Cajera', 'Vigentes', 'Fuera de plazo (no vencen)', 'Vencidas', 'Valor sin ejecutar', 'Valor fuera de plazo y vencido']);
    expect(g.tabla.filas[0]).toEqual(['B', '1', '4', '3', '$ 800', '$ 700']);
  });

  it('una cajera que solo tiene bonos fuera de plazo sí sale (antes se perdía si no tenía vigentes ni vencidas)', () => {
    const g = graficaSinEjecutar(renglonesPorPunto([
      { sede: 'SOACHA', cantidad: 3521, monto: 619700000, vigentes: 0, monto_vigentes: 0, vencidas: 0, monto_vencidas: 0, fuera_de_plazo: 3521, monto_fuera_de_plazo: 619700000 },
    ], false), 'Punto', TEMA);
    expect(g.opciones).not.toBeNull();
    expect(g.tabla.filas[0][2]).toBe('3.521');
  });
});
