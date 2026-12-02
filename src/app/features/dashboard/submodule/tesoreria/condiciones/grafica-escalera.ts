import type { EChartsOption } from 'echarts';

import { pesos } from '../autorizaciones/utiles/formato';
import { COLORES_SERIE, Grafica, TablaDeGrafica, TemaGrafica, pesosCortos } from '../informes/graficas';
import { bonoEnDia, etiquetaTramo, topeEnDia } from './edicion';
import type { BonoTope, TramoTope } from './servicios/condiciones-api';

/**
 * «Escalera de topes»: una barra por tramo de días trabajados con lo máximo que se puede sacar.
 *
 *  - Tope: el del tramo (azul de «autorizado», el mismo de todas las gráficas de tesorería).
 *  - Bono: lo que suma el rol de quien atiende (mismo tono, más claro, apilado encima).
 *  - Antes: contorno punteado con el tope guardado, solo en los tramos que cambian.
 *
 * Un solo eje (dinero). El rótulo de cada barra es el total; un tramo en cero dice «Sin cupo».
 */

const TINTA = {
  claro: { texto: '#0F1B2D', tenue: '#6B778C', rejilla: '#E3E8F0', fondo: '#FFFFFF', borde: '#C9D2E0', antes: '#6B778C' },
  oscuro: { texto: '#E8ECF3', tenue: '#8E99AD', rejilla: '#2E3649', fondo: '#232A3A', borde: '#3A455C', antes: '#A9B3C5' },
} as const;

export const COLOR_BONO = { claro: '#8fb8ec', oscuro: '#2c5f9e' } as const;

export function graficaEscalera(
  tramos: TramoTope[], antes: TramoTope[] | null, bonos: BonoTope[] | null, rol: string, tema: TemaGrafica,
): Grafica {
  const t = tema.oscuro ? TINTA.oscuro : TINTA.claro;
  const azul = tema.oscuro ? COLORES_SERIE.oscuro.autorizado : COLORES_SERIE.claro.autorizado;
  const claro = tema.oscuro ? COLOR_BONO.oscuro : COLOR_BONO.claro;

  const filas = tramos.map(tr => {
    const tope = Number(tr.tope) || 0;
    const bono = tope > 0 ? bonoEnDia(bonos, rol, tr.desde_dias) : 0;
    const previo = antes ? topeEnDia(antes, tr.desde_dias) : null;
    return { etiqueta: etiquetaTramo(tr), tope, bono, antes: previo !== null && previo !== tope ? previo : null };
  });

  const tabla: TablaDeGrafica = {
    encabezados: ['Días trabajados', 'Puede sacar hasta', 'Bono del rol', 'Antes'],
    numericas: [false, true, true, true],
    filas: filas.map(f => [f.etiqueta, f.tope ? pesos(f.tope) : 'Sin cupo', f.bono ? pesos(f.bono) : '—', f.antes !== null ? pesos(f.antes) : '—']),
  };
  if (!filas.length) return { opciones: null, tabla, alto: 300 };

  const hayBono = filas.some(f => f.bono > 0);
  const hayAntes = filas.some(f => f.antes !== null);
  const leyenda = ['Tope', ...(hayBono ? ['Bono'] : []), ...(hayAntes ? ['Antes'] : [])];

  const opciones: EChartsOption = {
    color: [azul, claro, t.antes],
    animationDuration: 250,
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      confine: true,
      backgroundColor: t.fondo,
      borderColor: t.borde,
      textStyle: { color: t.texto, fontSize: 12.5 },
      valueFormatter: (v: unknown) => (v === null || v === undefined || v === '-' ? '—' : pesos(Number(v))),
    },
    legend: {
      data: leyenda,
      top: 0,
      right: 0,
      itemWidth: 12,
      itemHeight: 12,
      icon: 'roundRect',
      textStyle: { color: t.texto, fontSize: 12.5 },
    },
    grid: { left: 4, right: 8, top: 40, bottom: 4, containLabel: true },
    xAxis: {
      type: 'category',
      data: filas.map(f => f.etiqueta),
      axisLabel: { color: t.tenue, interval: 0, fontSize: tema.angosto ? 10 : 12, rotate: tema.angosto && filas.length > 5 ? 35 : 0 },
      axisLine: { lineStyle: { color: t.rejilla } },
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value',
      axisLabel: { color: t.tenue, formatter: (v: number) => pesosCortos(v) },
      splitLine: { lineStyle: { color: t.rejilla } },
    },
    series: [
      {
        type: 'bar',
        name: 'Tope',
        stack: 'cupo',
        data: filas.map(f => f.tope),
        barMaxWidth: 64,
        itemStyle: { borderRadius: hayBono ? [0, 0, 0, 0] : [4, 4, 0, 0] },
        // El total va encima de lo más alto de la barra: aquí solo si ese tramo no lleva bono.
        // En un teléfono las barras miden ~25 px y los rótulos se enciman: los valores están en la tabla de abajo.
        label: {
          show: !tema.angosto,
          position: 'top',
          color: t.texto,
          fontWeight: 600,
          fontSize: tema.angosto ? 10 : 12,
          formatter: (p: { dataIndex?: number }) => {
            const f = filas[p.dataIndex ?? -1];
            return f && f.bono > 0 ? '' : rotulo(f, tema.angosto);
          },
        },
      },
      {
        type: 'bar',
        name: 'Bono',
        stack: 'cupo',
        data: filas.map(f => f.bono || '-'),
        barMaxWidth: 64,
        itemStyle: { borderRadius: [4, 4, 0, 0] },
        // En un teléfono las barras miden ~25 px y los rótulos se enciman: los valores están en la tabla de abajo.
        label: {
          show: !tema.angosto,
          position: 'top',
          color: t.texto,
          fontWeight: 600,
          fontSize: tema.angosto ? 10 : 12,
          formatter: (p: { dataIndex?: number }) => rotulo(filas[p.dataIndex ?? -1], tema.angosto),
        },
      },
      {
        type: 'bar',
        name: 'Antes',
        data: filas.map(f => (f.antes !== null ? f.antes : '-')),
        barMaxWidth: 64,
        barGap: '-100%',
        z: 3,
        itemStyle: { color: 'transparent', borderColor: t.antes, borderWidth: 2, borderType: 'dashed', borderRadius: [4, 4, 0, 0] },
        emphasis: { disabled: true },
      },
    ],
  };
  return { opciones, tabla, alto: tema.angosto ? 260 : 300 };
}

/** Total de la barra: «$ 350.000»; en teléfono «$ 350 mil» para que los rótulos no se encimen. */
function rotulo(f: { tope: number; bono: number } | undefined, corto = false): string {
  if (!f) return '';
  const total = f.tope + f.bono;
  if (total <= 0) return 'Sin cupo';
  return corto || total >= 1_000_000 ? pesosCortos(total) : pesos(total);
}
