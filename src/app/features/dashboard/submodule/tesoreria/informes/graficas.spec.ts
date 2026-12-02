import { tableroDeEjemplo } from '../compartido/pruebas/datos-de-prueba';
import {
  COLORES_SERIE, Grafica, TemaGrafica, graficaPorAutorizador, graficaPorCuotas, graficaPorSede, graficaPorTemporal,
  graficaPorTipo, graficaSerieDiaria, pesosCortos,
} from './graficas';

const CLARO: TemaGrafica = { oscuro: false, angosto: false };
const OSCURO: TemaGrafica = { oscuro: true, angosto: false };
const TELEFONO: TemaGrafica = { oscuro: false, angosto: true };

/** Las opciones como objeto suelto, para mirar dentro sin pelear con los tipos de ECharts. */
const opciones = (g: Grafica): any => g.opciones as any;

describe('gráficas del tablero de tesorería', () => {
  const t = tableroDeEjemplo();

  it('pesosCortos abrevia para ejes y rótulos', () => {
    expect(pesosCortos(52345000)).toBe('$ 52,3 M');
    expect(pesosCortos(1000000)).toBe('$ 1 M');
    expect(pesosCortos(1234567890)).toBe('$ 1.235 M');
    expect(pesosCortos(999800)).toBe('$ 1 M');
    expect(pesosCortos(150000)).toBe('$ 150 mil');
    expect(pesosCortos(900)).toBe('$ 900');
    expect(pesosCortos(0)).toBe('$ 0');
    expect(pesosCortos(-2500000)).toBe('-$ 2,5 M');
    expect(pesosCortos(null)).toBe('$ 0');
  });

  it('serie diaria: rellena en cero los días sin movimiento del rango y usa un solo eje de dinero', () => {
    const g = graficaSerieDiaria(t.serie_diaria, { desde: '2026-11-07', hasta: '2026-11-11' }, CLARO);
    const o = opciones(g);
    expect(o.xAxis.data).toEqual(['07/11/2026', '08/11/2026', '09/11/2026', '10/11/2026', '11/11/2026']);
    expect(o.series.map((s: any) => s.name)).toEqual(['Autorizado', 'Ejecutado']);
    expect(o.series[0].data).toEqual([0, 0, 15000000, 17345000, 20000000]);
    expect(o.series[1].data).toEqual([0, 0, 14000000, 16100000, 18000000]);
    expect(o.series[0].type).toBe('bar');
    expect(Array.isArray(o.yAxis)).toBeFalse();
    expect(o.yAxis.axisLabel.formatter(20000000)).toBe('$ 20 M');
    expect(o.tooltip.valueFormatter(17345000)).toBe('$ 17.345.000');
    expect(o.legend).toBeDefined();
    // «Ver datos» solo lista los días con movimiento.
    expect(g.tabla.encabezados).toEqual(['Día', 'Autorizaciones', 'Autorizado', 'Ejecutado']);
    expect(g.tabla.filas).toEqual([
      ['09/11/2026', '120', '$ 15.000.000', '$ 14.000.000'],
      ['10/11/2026', '140', '$ 17.345.000', '$ 16.100.000'],
      ['11/11/2026', '160', '$ 20.000.000', '$ 18.000.000'],
    ]);
  });

  it('serie diaria: en rangos largos pasa de barras a líneas', () => {
    const g = graficaSerieDiaria(t.serie_diaria, { desde: '2026-08-01', hasta: '2026-11-11' }, CLARO);
    const o = opciones(g);
    expect(o.xAxis.data.length).toBe(103);
    expect(o.series.every((s: any) => s.type === 'line')).toBeTrue();
  });

  it('serie diaria sin movimientos no dibuja nada', () => {
    const g = graficaSerieDiaria([], { desde: '2026-11-01', hasta: '2026-11-11' }, CLARO);
    expect(g.opciones).toBeNull();
    expect(g.tabla.filas).toEqual([]);
  });

  it('«Autorizado» y «Ejecutado» llevan siempre el mismo color, distinto en claro y en oscuro', () => {
    expect(opciones(graficaSerieDiaria(t.serie_diaria, t.rango, CLARO)).color)
      .toEqual([COLORES_SERIE.claro.autorizado, COLORES_SERIE.claro.ejecutado]);
    expect(opciones(graficaPorTipo(t.por_tipo, CLARO)).color)
      .toEqual([COLORES_SERIE.claro.autorizado, COLORES_SERIE.claro.ejecutado]);
    expect(opciones(graficaPorTipo(t.por_tipo, OSCURO)).color)
      .toEqual([COLORES_SERIE.oscuro.autorizado, COLORES_SERIE.oscuro.ejecutado]);
    expect(opciones(graficaPorSede(t.por_sede, OSCURO)).color).toEqual([COLORES_SERIE.oscuro.autorizado]);
  });

  it('por tipo: nombra los conceptos en palabras y agrupa autorizado y ejecutado', () => {
    const g = graficaPorTipo(t.por_tipo, CLARO);
    const o = opciones(g);
    expect(o.xAxis.data).toEqual(['Mercado', 'Calamidad', 'Feria']);
    expect(o.series[0].data).toEqual([41000000, 8000000, 3345000]);
    expect(o.series[1].data).toEqual([38500000, 7600000, 2000000]);
    expect(o.series[0].label.show).toBeTrue();
    expect(o.series[0].label.formatter({ value: 41000000 })).toBe('$ 41 M');
    expect(o.series[1].label.formatter({ value: 0 })).toBe('');
    expect(g.tabla.filas[0]).toEqual(['Mercado', '350', '$ 41.000.000', '$ 38.500.000']);
    // En un teléfono los rótulos sobre las barras se quitan: no caben.
    expect(opciones(graficaPorTipo(t.por_tipo, TELEFONO)).series[0].label.show).toBeFalse();
  });

  it('por sede: barras horizontales de mayor a menor, con nombres legibles y alto según los renglones', () => {
    const g = graficaPorSede([{ sede: 'FONTIBON', cantidad: 5, monto: 900000 }, ...t.por_sede], CLARO);
    const o = opciones(g);
    expect(o.yAxis.data).toEqual(['SOACHA', 'ZIPAQUIRA CENTRO', 'Sin dato', 'FONTIBON']);
    expect(o.yAxis.inverse).toBeTrue();
    expect(o.series.length).toBe(1);
    expect(o.series[0].data).toEqual([26000000, 15345000, 11000000, 900000]);
    expect(o.legend).toBeUndefined();
    expect(g.alto).toBe(180);
    expect(graficaPorSede(Array.from({ length: 20 }, (_, i) => ({ sede: `SEDE ${i}`, cantidad: 1, monto: 1000 * (i + 1) })), CLARO).alto).toBe(636);
    expect(g.tabla.filas[1]).toEqual(['ZIPAQUIRA CENTRO', '120', '$ 15.345.000']);
  });

  it('los nombres largos se recortan en el eje (más en teléfono) pero no en la tabla', () => {
    const largo = [{ autorizado_por: 'MARIA FERNANDA DE LOS ANGELES RODRIGUEZ', cantidad: 2, monto: 500000 }];
    const escritorio = opciones(graficaPorAutorizador(largo, CLARO)).yAxis.axisLabel.formatter('MARIA FERNANDA DE LOS ANGELES RODRIGUEZ');
    const telefono = opciones(graficaPorAutorizador(largo, TELEFONO)).yAxis.axisLabel.formatter('MARIA FERNANDA DE LOS ANGELES RODRIGUEZ');
    expect(escritorio.length).toBeLessThanOrEqual(24);
    expect(escritorio.endsWith('…')).toBeTrue();
    expect(telefono.length).toBeLessThanOrEqual(14);
    expect(graficaPorAutorizador(largo, CLARO).tabla.filas[0][0]).toBe('MARIA FERNANDA DE LOS ANGELES RODRIGUEZ');
  });

  it('por temporal y por autorizador usan la misma forma', () => {
    expect(opciones(graficaPorTemporal(t.por_temporal, CLARO)).yAxis.data).toEqual(['APOYO LABORAL', 'TU ALIANZA']);
    expect(graficaPorAutorizador(t.por_autorizador, CLARO).tabla.encabezados).toEqual(['Autorizado por', 'Autorizaciones', 'Valor']);
    expect(graficaPorTemporal([], CLARO).opciones).toBeNull();
  });

  it('por cuotas: cuenta autorizaciones, ordenadas por número de cuotas', () => {
    const g = graficaPorCuotas([{ cuotas: 4, cantidad: 30, monto: 5000000 }, { cuotas: 1, cantidad: 100, monto: 9000000 },
      { cuotas: 2, cantidad: 290, monto: 38345000 }, { cuotas: 0, cantidad: 3, monto: 100000 }], CLARO);
    const o = opciones(g);
    expect(o.xAxis.data).toEqual(['Sin dato', '1 cuota', '2 cuotas', '4 cuotas']);
    expect(o.series[0].data).toEqual([3, 100, 290, 30]);
    expect(o.tooltip.valueFormatter(290)).toBe('290 autorizaciones');
    expect(g.tabla.filas[2]).toEqual(['2 cuotas', '290', '$ 38.345.000']);
  });

  it('ECharts acepta las opciones de todas las gráficas y dibuja sus series', async () => {
    const echarts = await import('echarts');
    const graficas = [
      graficaSerieDiaria(t.serie_diaria, t.rango, CLARO),
      graficaSerieDiaria(t.serie_diaria, { desde: '2026-08-01', hasta: '2026-11-11' }, OSCURO),
      graficaPorTipo(t.por_tipo, CLARO),
      graficaPorSede(t.por_sede, OSCURO),
      graficaPorAutorizador(t.por_autorizador, TELEFONO),
      graficaPorTemporal(t.por_temporal, CLARO),
      graficaPorCuotas(t.por_cuotas, CLARO),
    ];
    for (const g of graficas) {
      const lienzo = document.createElement('div');
      document.body.appendChild(lienzo);
      const grafica = echarts.init(lienzo, null, { width: 640, height: g.alto });
      try {
        grafica.setOption(g.opciones!, true);
        const pintado = grafica.getOption() as any;
        expect(pintado.series.length).toBe((g.opciones as any).series.length);
        // Un solo eje de valores por gráfica.
        expect(pintado.xAxis.length).toBe(1);
        expect(pintado.yAxis.length).toBe(1);
        expect(grafica.getDataURL().startsWith('data:image/')).toBeTrue();
      } finally {
        grafica.dispose();
        lienzo.remove();
      }
    }
  });
});
