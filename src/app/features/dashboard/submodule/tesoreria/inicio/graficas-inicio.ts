import type { EChartsOption } from 'echarts';

import { conMiles, pesos } from '../autorizaciones/utiles/formato';
import { COLORES_SERIE, Grafica, TablaDeGrafica, TemaGrafica, pesosCortos } from '../informes/graficas';
import type { TramoPendiente } from './servicios/inicio-api';

/**
 * Gráficas propias de Inicio (las demás se reutilizan de `informes/graficas.ts`, con sus mismas reglas:
 * un solo eje, colores validados del tablero, textos en tinta del tema).
 */

const TINTA = {
  claro: { texto: '#0F1B2D', tenue: '#6B778C', rejilla: '#E3E8F0', fondo: '#FFFFFF', borde: '#C9D2E0' },
  oscuro: { texto: '#E8ECF3', tenue: '#8E99AD', rejilla: '#2E3649', fondo: '#232A3A', borde: '#3A455C' },
} as const;

function numero(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Autorizaciones sin ejecutar por antigüedad: cuánto valor hay esperando, de hoy a más de 30 días.
 * Una sola serie (el valor pendiente) y el número de autorizaciones en el rótulo de cada barra.
 */
export function graficaPendientesPorAntiguedad(tramos: TramoPendiente[] | null | undefined, tema: TemaGrafica): Grafica {
  const filas = (tramos ?? []).map(t => ({
    clave: t.tramo,
    nombre: String(t.etiqueta ?? t.tramo ?? ''),
    cantidad: numero(t.cantidad),
    monto: numero(t.monto),
  }));
  const tabla: TablaDeGrafica = {
    encabezados: ['Antigüedad', 'Autorizaciones', 'Valor pendiente'],
    numericas: [false, true, true],
    filas: filas.map(f => [f.nombre, conMiles(f.cantidad) || '0', pesos(f.monto)]),
  };
  if (!filas.some(f => f.cantidad || f.monto)) return { opciones: null, tabla, alto: 240 };

  const t = tema.oscuro ? TINTA.oscuro : TINTA.claro;
  const color = tema.oscuro ? COLORES_SERIE.oscuro.autorizado : COLORES_SERIE.claro.autorizado;
  const opciones: EChartsOption = {
    color: [color],
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      confine: true,
      backgroundColor: t.fondo,
      borderColor: t.borde,
      textStyle: { color: t.texto, fontSize: 12.5 },
      valueFormatter: (v: unknown) => pesos(numero(v)),
    },
    grid: { left: 4, right: 12, top: 26, bottom: 4, containLabel: true },
    xAxis: {
      type: 'category',
      data: filas.map(f => f.nombre),
      axisLabel: { color: t.texto, interval: 0, fontSize: tema.angosto ? 10.5 : 12 },
      axisLine: { lineStyle: { color: t.rejilla } },
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value',
      axisLabel: { color: t.tenue, formatter: (v: number) => pesosCortos(v) },
      splitLine: { lineStyle: { color: t.rejilla } },
    },
    series: [{
      type: 'bar',
      name: 'Valor pendiente',
      data: filas.map(f => f.monto),
      barMaxWidth: 46,
      itemStyle: { borderRadius: [4, 4, 0, 0] },
      label: {
        show: !tema.angosto,
        position: 'top',
        color: t.tenue,
        fontSize: 11,
        formatter: (p: { dataIndex?: number }) => {
          const n = filas[p.dataIndex ?? -1]?.cantidad ?? 0;
          return n ? `${conMiles(n)} aut.` : '';
        },
      },
    }],
  };
  return { opciones, tabla, alto: 240, claves: filas.map(f => f.clave) };
}
