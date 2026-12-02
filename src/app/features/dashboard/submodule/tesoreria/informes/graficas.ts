import type { EChartsOption } from 'echarts';

import { etiquetaSede, etiquetaTipo } from '../autorizaciones/utiles/etiquetas';
import { conMiles, fechaCorta, pesos, sumarDias } from '../autorizaciones/utiles/formato';
import type {
  CorteAutorizador, CorteCuotas, CortePorTipo, CorteSede, CorteSinEjecutar, CorteTemporal, DiaTablero,
} from '../compartido/servicios/informes-api';
import { diasDelRango } from '../compartido/utiles/rangos';
import { partesDelCorte } from './sin-ejecutar/plazos';

/**
 * Las gráficas del tablero de informes, como funciones puras: datos del servidor → opciones de
 * ECharts + la misma información en tabla («Ver datos»).
 *
 * Reglas que siguen todas:
 *  - un solo eje de valores por gráfica (nada de doble eje: dos escalas en el mismo dibujo engañan);
 *  - «Autorizado» y «Ejecutado» tienen siempre el mismo color, en todas las gráficas;
 *  - los textos van en tinta del tema, no en el color de la serie;
 *  - ECharts pinta en canvas y no hereda el CSS, así que los colores de claro y oscuro se eligen aquí.
 *
 * Aquí no se calcula ninguna cifra de negocio: solo se ordena y se da formato a lo que mandó el servidor.
 */

export interface TemaGrafica {
  oscuro: boolean;
  /** Pantalla de teléfono: menos etiquetas y leyenda abajo. */
  angosto: boolean;
}

/** Los mismos datos de la gráfica, para verlos (y copiarlos) como tabla. */
export interface TablaDeGrafica {
  encabezados: string[];
  /** `true` en las columnas numéricas (se alinean a la derecha). */
  numericas: boolean[];
  filas: string[][];
}

export interface Grafica {
  /** `null` cuando no hay nada que dibujar. */
  opciones: EChartsOption | null;
  tabla: TablaDeGrafica;
  /** Alto del lienzo en px (las barras horizontales crecen con el número de renglones). */
  alto: number;
  /**
   * Aditiva: el valor crudo del servidor de cada categoría, en el mismo orden que el eje (p. ej. la
   * sede `ZIPAQUIRA_CENTRO` detrás de «Zipaquirá centro»). Sirve para filtrar al tocar una barra.
   * `null` en una categoría que no se puede usar como filtro («Sin dato»).
   */
  claves?: (string | null)[];
}

/**
 * Colores de serie: validados contra la superficie clara y la oscura de la aplicación
 * (separación para daltonismo, contraste ≥ 3:1 y banda de luminosidad).
 */
export const COLORES_SERIE = {
  claro: { autorizado: '#2a78d6', ejecutado: '#159a6c' },
  oscuro: { autorizado: '#3987e5', ejecutado: '#199e70' },
} as const;

const TINTA = {
  claro: { texto: '#0F1B2D', tenue: '#6B778C', rejilla: '#E3E8F0', fondo: '#FFFFFF', borde: '#C9D2E0' },
  oscuro: { texto: '#E8ECF3', tenue: '#8E99AD', rejilla: '#2E3649', fondo: '#232A3A', borde: '#3A455C' },
} as const;

const MAX_ETIQUETA = 24;
const MAX_ETIQUETA_ANGOSTA = 14;
/** Con más días que estos, las barras ya no se distinguen: la serie pasa a líneas. */
const MAX_DIAS_EN_BARRAS = 45;

const SIN_DATOS: TablaDeGrafica = { encabezados: [], numericas: [], filas: [] };

function colores(tema: TemaGrafica) {
  return tema.oscuro ? COLORES_SERIE.oscuro : COLORES_SERIE.claro;
}

function tinta(tema: TemaGrafica) {
  return tema.oscuro ? TINTA.oscuro : TINTA.claro;
}

function numero(valor: unknown): number {
  const n = Number(valor);
  return Number.isFinite(n) ? n : 0;
}

/** `52345000` → `$ 52,3 M` · `150000` → `$ 150 mil` · `900` → `$ 900`. Para ejes y rótulos de barra. */
export function pesosCortos(valor: number | null | undefined): string {
  const n = numero(valor);
  const abs = Math.abs(n);
  const signo = n < 0 ? '-' : '';
  // Desde 999.500 ya redondea a un millón: se evita un «$ 1.000 mil».
  if (abs >= 999_500) {
    const millones = abs / 1e6;
    const [entero, decimal] = millones.toFixed(millones >= 100 ? 0 : 1).split('.');
    return `${signo}$ ${conMiles(entero)}${decimal && decimal !== '0' ? ',' + decimal : ''} M`;
  }
  if (abs >= 1e3) return `${signo}$ ${conMiles(Math.round(abs / 1e3))} mil`;
  return `${signo}$ ${conMiles(abs) || '0'}`;
}

function recortar(texto: string, maximo: number): string {
  return texto.length > maximo ? `${texto.slice(0, maximo - 1).trimEnd()}…` : texto;
}

/** El valor crudo como filtro: «SIN DATO» (o vacío) no filtra nada. */
function claveDe(valor: string | null | undefined): string | null {
  const texto = String(valor ?? '').trim();
  return !texto || texto.toUpperCase() === 'SIN DATO' ? null : texto;
}

function nombreVisible(valor: string | null | undefined): string {
  const texto = String(valor ?? '').trim();
  return !texto || texto.toUpperCase() === 'SIN DATO' ? 'Sin dato' : texto;
}

function ejeDeDinero(tema: TemaGrafica) {
  const t = tinta(tema);
  return {
    type: 'value' as const,
    axisLabel: { color: t.tenue, formatter: (v: number) => pesosCortos(v) },
    splitLine: { lineStyle: { color: t.rejilla } },
  };
}

function ejeDeCategorias(tema: TemaGrafica, datos: string[]) {
  const t = tinta(tema);
  return {
    type: 'category' as const,
    data: datos,
    axisLabel: { color: t.tenue },
    axisLine: { lineStyle: { color: t.rejilla } },
    axisTick: { show: false },
  };
}

function globo(tema: TemaGrafica, formatoValor: (v: number) => string) {
  const t = tinta(tema);
  return {
    trigger: 'axis' as const,
    axisPointer: { type: 'shadow' as const },
    confine: true,
    backgroundColor: t.fondo,
    borderColor: t.borde,
    textStyle: { color: t.texto, fontSize: 12.5 },
    // Solo se da formato al valor: los nombres (sedes, personas) los escapa ECharts.
    valueFormatter: (v: unknown) => formatoValor(numero(v)),
  };
}

function leyenda(tema: TemaGrafica) {
  return {
    top: 0,
    left: 0,
    itemWidth: 12,
    itemHeight: 12,
    icon: 'roundRect',
    textStyle: { color: tinta(tema).texto, fontSize: 12.5 },
  };
}

// ── Serie diaria ─────────────────────────────────────────────────────────────────────────────────

/**
 * Autorizado y ejecutado por día. Los días sin movimiento dentro del rango se pintan en cero
 * para que el eje del tiempo no dé saltos.
 */
export function graficaSerieDiaria(
  dias: DiaTablero[] | null | undefined, rango: { desde: string; hasta: string } | null | undefined, tema: TemaGrafica,
): Grafica {
  const porFecha = new Map((dias ?? []).map(d => [d.fecha, d]));
  const total = diasDelRango(rango?.desde, rango?.hasta);
  let fechas: string[];
  if (rango && total !== null && total > 0 && total <= 400) {
    fechas = Array.from({ length: total }, (_, i) => sumarDias(rango.desde, i));
  } else {
    fechas = [...porFecha.keys()].sort();
  }

  const serie = fechas.map(fecha => {
    const d = porFecha.get(fecha);
    return {
      fecha,
      cantidad: numero(d?.cantidad),
      autorizado: numero(d?.monto_autorizado),
      ejecutado: numero(d?.monto_ejecutado),
    };
  });

  const tabla: TablaDeGrafica = {
    encabezados: ['Día', 'Autorizaciones', 'Autorizado', 'Ejecutado'],
    numericas: [false, true, true, true],
    filas: serie.filter(d => d.cantidad || d.autorizado || d.ejecutado)
      .map(d => [fechaCorta(d.fecha), conMiles(d.cantidad) || '0', pesos(d.autorizado), pesos(d.ejecutado)]),
  };

  if (!tabla.filas.length) return { opciones: null, tabla, alto: 300 };

  const c = colores(tema);
  const enLineas = serie.length > MAX_DIAS_EN_BARRAS;
  const comun = enLineas
    ? { type: 'line' as const, showSymbol: false, lineStyle: { width: 2 }, emphasis: { focus: 'series' as const } }
    : { type: 'bar' as const, barMaxWidth: 18, barGap: '15%', itemStyle: { borderRadius: [3, 3, 0, 0] } };

  const opciones: EChartsOption = {
    color: [c.autorizado, c.ejecutado],
    tooltip: globo(tema, pesos),
    legend: leyenda(tema),
    grid: { left: 4, right: 12, top: 34, bottom: 4, containLabel: true },
    xAxis: {
      ...ejeDeCategorias(tema, serie.map(d => fechaCorta(d.fecha))),
      axisLabel: { color: tinta(tema).tenue, formatter: (v: string) => v.slice(0, 5), hideOverlap: true },
    },
    yAxis: ejeDeDinero(tema),
    series: [
      { ...comun, name: 'Autorizado', data: serie.map(d => d.autorizado) },
      { ...comun, name: 'Ejecutado', data: serie.map(d => d.ejecutado) },
    ],
  };
  return { opciones, tabla, alto: 300 };
}

// ── Por tipo de operación ────────────────────────────────────────────────────────────────────────

export function graficaPorTipo(tipos: CortePorTipo[] | null | undefined, tema: TemaGrafica): Grafica {
  const filas = (tipos ?? []).map(t => ({
    clave: String(t.tipo_operacion ?? '') || null,
    nombre: etiquetaTipo(t.tipo_operacion),
    cantidad: numero(t.cantidad),
    autorizado: numero(t.monto_autorizado),
    ejecutado: numero(t.monto_ejecutado),
  })).filter(t => t.cantidad || t.autorizado || t.ejecutado);

  const tabla: TablaDeGrafica = {
    encabezados: ['Concepto', 'Autorizaciones', 'Autorizado', 'Ejecutado'],
    numericas: [false, true, true, true],
    filas: filas.map(t => [t.nombre, conMiles(t.cantidad) || '0', pesos(t.autorizado), pesos(t.ejecutado)]),
  };
  if (!filas.length) return { opciones: null, tabla, alto: 300 };

  const c = colores(tema);
  const t = tinta(tema);
  // Con pocos conceptos cabe el valor sobre cada barra; en un teléfono se queda en el globo.
  const rotulo = {
    show: !tema.angosto && filas.length <= 5,
    position: 'top' as const,
    color: t.tenue,
    fontSize: 11,
    // Una barra en cero no lleva rótulo: un «$ 0» flotando sobre el eje solo estorba.
    formatter: (p: { value?: unknown }) => (numero(p.value) > 0 ? pesosCortos(numero(p.value)) : ''),
  };
  const barra = { type: 'bar' as const, barMaxWidth: 38, barGap: '12%', itemStyle: { borderRadius: [4, 4, 0, 0] }, label: rotulo };

  const opciones: EChartsOption = {
    color: [c.autorizado, c.ejecutado],
    tooltip: globo(tema, pesos),
    legend: leyenda(tema),
    grid: { left: 4, right: 12, top: 40, bottom: 4, containLabel: true },
    xAxis: { ...ejeDeCategorias(tema, filas.map(f => f.nombre)), axisLabel: { color: t.texto, interval: 0 } },
    yAxis: ejeDeDinero(tema),
    series: [
      { ...barra, name: 'Autorizado', data: filas.map(f => f.autorizado) },
      { ...barra, name: 'Ejecutado', data: filas.map(f => f.ejecutado) },
    ],
  };
  return { opciones, tabla, alto: 300, claves: filas.map(f => f.clave) };
}

// ── Cortes de una sola medida (sede, autorizador, temporal) ──────────────────────────────────────

interface Renglon { nombre: string; cantidad: number; monto: number; clave?: string | null; }

/** Barras horizontales ordenadas de mayor a menor monto: una sola serie, el título dice cuál. */
function graficaDeRenglones(renglones: Renglon[], encabezado: string, tema: TemaGrafica): Grafica {
  const filas = renglones.filter(r => r.cantidad || r.monto).sort((a, b) => b.monto - a.monto);
  const tabla: TablaDeGrafica = {
    encabezados: [encabezado, 'Autorizaciones', 'Valor'],
    numericas: [false, true, true],
    filas: filas.map(r => [r.nombre, conMiles(r.cantidad) || '0', pesos(r.monto)]),
  };
  if (!filas.length) return { opciones: null, tabla, alto: 220 };

  const c = colores(tema);
  const t = tinta(tema);
  const maximo = tema.angosto ? MAX_ETIQUETA_ANGOSTA : MAX_ETIQUETA;
  const opciones: EChartsOption = {
    color: [c.autorizado],
    tooltip: globo(tema, pesos),
    grid: { left: 4, right: tema.angosto ? 58 : 72, top: 6, bottom: 4, containLabel: true },
    xAxis: { ...ejeDeDinero(tema), axisLabel: { color: t.tenue, formatter: (v: number) => pesosCortos(v), hideOverlap: true } },
    yAxis: {
      ...ejeDeCategorias(tema, filas.map(r => r.nombre)),
      inverse: true,
      axisLabel: { color: t.texto, formatter: (v: string) => recortar(v, maximo) },
    },
    series: [{
      type: 'bar',
      name: 'Valor',
      data: filas.map(r => r.monto),
      barMaxWidth: 18,
      itemStyle: { borderRadius: [0, 4, 4, 0] },
      label: { show: true, position: 'right', color: t.tenue, fontSize: 11, formatter: (p: { value?: unknown }) => pesosCortos(numero(p.value)) },
    }],
  };
  return { opciones, tabla, alto: Math.max(180, filas.length * 30 + 36), claves: filas.map(r => r.clave ?? null) };
}

export function graficaPorSede(sedes: CorteSede[] | null | undefined, tema: TemaGrafica): Grafica {
  return graficaDeRenglones(
    (sedes ?? []).map(s => ({ nombre: nombreVisible(etiquetaSede(s.sede)), cantidad: numero(s.cantidad), monto: numero(s.monto), clave: claveDe(s.sede) })),
    'Sede', tema);
}

export function graficaPorAutorizador(autorizadores: CorteAutorizador[] | null | undefined, tema: TemaGrafica): Grafica {
  return graficaDeRenglones(
    (autorizadores ?? []).map(a => ({ nombre: nombreVisible(a.autorizado_por), cantidad: numero(a.cantidad), monto: numero(a.monto), clave: claveDe(a.autorizado_por) })),
    'Autorizado por', tema);
}

export function graficaPorTemporal(temporales: CorteTemporal[] | null | undefined, tema: TemaGrafica): Grafica {
  return graficaDeRenglones(
    (temporales ?? []).map(x => ({ nombre: nombreVisible(x.temporal), cantidad: numero(x.cantidad), monto: numero(x.monto), clave: claveDe(x.temporal) })),
    'Temporal', tema);
}

// ── Por número de cuotas ─────────────────────────────────────────────────────────────────────────

/** Cuántas autorizaciones hay a 1, 2, 3… cuotas (el valor de cada grupo está en «Ver datos»). */
export function graficaPorCuotas(cuotas: CorteCuotas[] | null | undefined, tema: TemaGrafica): Grafica {
  const filas = (cuotas ?? [])
    .map(x => ({ cuotas: numero(x.cuotas), cantidad: numero(x.cantidad), monto: numero(x.monto) }))
    .filter(x => x.cantidad || x.monto)
    .sort((a, b) => a.cuotas - b.cuotas);
  const nombre = (n: number) => (n <= 0 ? 'Sin dato' : n === 1 ? '1 cuota' : `${n} cuotas`);

  const tabla: TablaDeGrafica = {
    encabezados: ['Cuotas', 'Autorizaciones', 'Valor'],
    numericas: [false, true, true],
    filas: filas.map(x => [nombre(x.cuotas), conMiles(x.cantidad) || '0', pesos(x.monto)]),
  };
  if (!filas.length) return { opciones: null, tabla, alto: 260 };

  const c = colores(tema);
  const t = tinta(tema);
  const opciones: EChartsOption = {
    color: [c.autorizado],
    tooltip: globo(tema, v => `${conMiles(v) || '0'} autorizaciones`),
    grid: { left: 4, right: 12, top: 24, bottom: 4, containLabel: true },
    xAxis: { ...ejeDeCategorias(tema, filas.map(x => nombre(x.cuotas))), axisLabel: { color: t.texto, interval: 0 } },
    yAxis: {
      type: 'value',
      minInterval: 1,
      axisLabel: { color: t.tenue, formatter: (v: number) => conMiles(v) || '0' },
      splitLine: { lineStyle: { color: t.rejilla } },
    },
    series: [{
      type: 'bar',
      name: 'Autorizaciones',
      data: filas.map(x => x.cantidad),
      barMaxWidth: 44,
      itemStyle: { borderRadius: [4, 4, 0, 0] },
      label: { show: true, position: 'top', color: t.tenue, fontSize: 11, formatter: (p: { value?: unknown }) => conMiles(numero(p.value)) || '0' },
    }],
  };
  return { opciones, tabla, alto: 260 };
}

export const GRAFICA_VACIA: Grafica = { opciones: null, tabla: SIN_DATOS, alto: 260 };

// ── Autorizados sin marcar como ejecutados (vigentes, fuera de plazo y vencidos) ──────────────────

/**
 * Color de «vencida»: rojo de estado; en oscuro, un rojo algo más rosado para que no se confunda con el ámbar
 * en daltonismo (validado con el validador de paletas: azul · ámbar · rojo, claro y oscuro, 13-nov).
 */
export const COLOR_VENCIDA = { claro: '#c8463c', oscuro: '#e0607e' } as const;
/** Color de «fuera de plazo» (de más de N días que no vencen): ámbar de aviso, siempre con su rótulo en la leyenda. */
export const COLOR_FUERA_DE_PLAZO = { claro: '#b8860b', oscuro: '#b0921c' } as const;

export interface RenglonSinEjecutar {
  /** Valor crudo (para filtrar al tocar la barra); `null` = «Sin dato». */
  clave: string | null;
  nombre: string;
  vigentes: number;
  /** De más de N días que NO vencen (F11 apagado o de antes de su corte). */
  fuera: number;
  /** Vencidas de verdad. */
  vencidas: number;
  monto: number;
  /** Valor de más de N días (fuera de plazo + vencidas). */
  montoFuera: number;
  montoVencidas: number;
}

/**
 * Cuántos bonos autorizados siguen sin marcarse como ejecutados, por cajera o por punto, partidos en
 * vigentes, fuera de plazo (no vencen) y vencidos (barras horizontales apiladas; arriba quien más deja
 * vencer y, después, quien más deja pasar el plazo; el mismo orden del servidor).
 */
export function graficaSinEjecutar(renglones: RenglonSinEjecutar[], encabezado: string, tema: TemaGrafica, maximo = 15): Grafica {
  const total = (r: RenglonSinEjecutar) => r.vigentes + r.fuera + r.vencidas;
  const filas = renglones
    .filter(r => total(r) > 0)
    .sort((a, b) => b.vencidas - a.vencidas || (b.fuera + b.vencidas) - (a.fuera + a.vencidas) || total(b) - total(a))
    .slice(0, maximo);
  const tabla: TablaDeGrafica = {
    encabezados: [encabezado, 'Vigentes', 'Fuera de plazo (no vencen)', 'Vencidas', 'Valor sin ejecutar', 'Valor fuera de plazo y vencido'],
    numericas: [false, true, true, true, true, true],
    filas: filas.map(r => [r.nombre, conMiles(r.vigentes) || '0', conMiles(r.fuera) || '0', conMiles(r.vencidas) || '0',
      pesos(r.monto), pesos(r.montoFuera)]),
  };
  if (!filas.length) return { opciones: null, tabla, alto: 200 };

  const c = colores(tema);
  const t = tinta(tema);
  const rojo = tema.oscuro ? COLOR_VENCIDA.oscuro : COLOR_VENCIDA.claro;
  const ambar = tema.oscuro ? COLOR_FUERA_DE_PLAZO.oscuro : COLOR_FUERA_DE_PLAZO.claro;
  const maxEtiqueta = tema.angosto ? MAX_ETIQUETA_ANGOSTA : MAX_ETIQUETA;
  const separador = { borderColor: t.fondo, borderWidth: 1 };
  const opciones: EChartsOption = {
    color: [c.autorizado, ambar, rojo],
    tooltip: globo(tema, v => `${conMiles(v) || '0'} bonos`),
    legend: leyenda(tema),
    // A la derecha cabe el rótulo «1.234 fuera de plazo» de la barra más larga.
    grid: { left: 4, right: tema.angosto ? 16 : 128, top: 30, bottom: 4, containLabel: true },
    xAxis: {
      type: 'value',
      minInterval: 1,
      axisLabel: { color: t.tenue, formatter: (v: number) => conMiles(v) || '0', hideOverlap: true },
      splitLine: { lineStyle: { color: t.rejilla } },
    },
    yAxis: {
      ...ejeDeCategorias(tema, filas.map(r => r.nombre)),
      inverse: true,
      axisLabel: { color: t.texto, formatter: (v: string) => recortar(v, maxEtiqueta) },
    },
    series: [
      { type: 'bar', name: 'Vigentes', stack: 'pend', barMaxWidth: 18, itemStyle: separador, data: filas.map(r => r.vigentes) },
      { type: 'bar', name: 'Fuera de plazo', stack: 'pend', barMaxWidth: 18, itemStyle: separador, data: filas.map(r => r.fuera) },
      {
        type: 'bar', name: 'Vencidas', stack: 'pend', barMaxWidth: 18, itemStyle: { ...separador, borderRadius: [0, 4, 4, 0] },
        data: filas.map(r => r.vencidas),
        // El rótulo va al final de la barra: lo más grave que tenga (vencidas; si no, fuera de plazo).
        label: { show: !tema.angosto, position: 'right', color: t.tenue, fontSize: 11,
          formatter: (p: { dataIndex?: number }) => {
            const r = filas[p.dataIndex ?? -1];
            if (!r) return '';
            if (r.vencidas) return r.vencidas === 1 ? '1 vencida' : `${conMiles(r.vencidas)} vencidas`;
            return r.fuera ? `${conMiles(r.fuera)} fuera de plazo` : '';
          } },
      },
    ],
  };
  return { opciones, tabla, alto: Math.max(180, filas.length * 30 + 50), claves: filas.map(r => r.clave) };
}

function renglon(crudo: string | null | undefined, nombre: string, c: CorteSinEjecutar, vencimientoActivo: boolean): RenglonSinEjecutar {
  const p = partesDelCorte(c, vencimientoActivo);
  return {
    clave: claveDe(crudo),
    nombre,
    vigentes: p.vigentes.cantidad,
    fuera: p.fueraDePlazo.cantidad,
    vencidas: p.vencidas.cantidad,
    monto: numero(c.monto),
    montoFuera: p.fueraDePlazo.monto + p.vencidas.monto,
    montoVencidas: p.vencidas.monto,
  };
}

/**
 * Cortes por cajera (`autorizado_por`) del informe «sin ejecutar» como renglones de la gráfica.
 * `vencimientoActivo` (del informe) solo se usa con el servidor anterior a L-T-F11corte.
 */
export function renglonesPorCajera(cortes: Array<CorteSinEjecutar & { autorizado_por: string | null }> | null | undefined,
                                   vencimientoActivo: boolean): RenglonSinEjecutar[] {
  return (cortes ?? []).map(c => renglon(c.autorizado_por, nombreVisible(c.autorizado_por), c, vencimientoActivo));
}

/** Cortes por punto (sede de autorización) del informe «sin ejecutar». */
export function renglonesPorPunto(cortes: Array<CorteSinEjecutar & { sede: string | null }> | null | undefined,
                                  vencimientoActivo: boolean): RenglonSinEjecutar[] {
  return (cortes ?? []).map(c => renglon(c.sede, nombreVisible(etiquetaSede(c.sede)), c, vencimientoActivo));
}
