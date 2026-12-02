import {
  ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { MatIconModule } from '@angular/material/icon';
import { Subscription, forkJoin } from 'rxjs';

import {
  FiltrosMini, IndicadorMini, MiniTableroTesoreria,
} from '../../tesoreria/compartido/mini-tablero/mini-tablero';
import { ComercializadoraApi, PaginaDeEnvios, ResumenInventario, TarjetaOficina } from '../servicios/comercializadora-api';
import { claveSede, fechaCorta, hoyBogota, pesos, unidades } from '../utiles/formato';

/** Rango de días de Bogotá (`YYYY-MM-DD`), ambos incluidos. */
export interface RangoDias {
  desde: string;
  hasta: string;
}

/** Lo que pinta el tablero: todo viene del servidor, aquí solo se suma por las oficinas que tocan. */
export interface CifrasComercializadora {
  enviado: { envios: number; unidades: number; valor: number };
  enCamino: { envios: number; unidades: number; valor: number };
  recibidos: number;
  conNovedad: number;
  anulados: number;
  disponible: { unidades: number; valor: number; productos: number };
  porReponer: number;
  agotados: number;
  oficinas: number;
}

/** Primer día del mes de `dia` (`YYYY-MM-DD`). */
export function inicioDeMes(dia: string): string {
  return `${dia.slice(0, 8)}01`;
}

/** Rango por defecto: lo que va del mes (día de Bogotá). */
export function rangoDelMes(hoy = hoyBogota()): RangoDias {
  return { desde: inicioDeMes(hoy), hasta: hoy };
}

/**
 * Junta los envíos del período y el inventario de ahora en las cifras del tablero. Con `sedes`
 * (la oficina de quien recibe) solo cuentan las tarjetas de esas sedes; sin ellas, todas.
 */
export function armarCifras(envios: PaginaDeEnvios, inventario: ResumenInventario, sedes: string[] | null): CifrasComercializadora {
  const claves = (sedes ?? []).map(claveSede).filter(Boolean);
  const tarjetas: TarjetaOficina[] = (inventario.oficinas ?? [])
    .filter(t => !claves.length || claves.includes(claveSede(t.destino)));
  const suma = (f: (t: TarjetaOficina) => number) => tarjetas.reduce((s, t) => s + (Number(f(t)) || 0), 0);
  const estado = envios.por_estado ?? {};
  return {
    enviado: {
      envios: Number(envios.totales?.envios) || 0,
      unidades: Number(envios.totales?.unidades) || 0,
      valor: Number(envios.totales?.valor) || 0,
    },
    enCamino: {
      envios: Number(estado.ENVIADO) || 0,
      unidades: suma(t => t.en_transito_unidades),
      valor: suma(t => t.en_transito_valor),
    },
    recibidos: (Number(estado.RECIBIDO) || 0) + (Number(estado.RECIBIDO_CON_NOVEDAD) || 0),
    conNovedad: Number(estado.RECIBIDO_CON_NOVEDAD) || 0,
    anulados: Number(estado.ANULADO) || 0,
    disponible: { unidades: suma(t => t.disponible), valor: suma(t => t.valor_disponible), productos: suma(t => t.productos) },
    porReponer: suma(t => t.por_reponer),
    agotados: suma(t => t.agotados),
    oficinas: tarjetas.length,
  };
}

/** Las cinco cifras en el formato del mini tablero compartido (`IndicadorMini`): ya con formato, nada se calcula allá. */
export function indicadoresDe(c: CifrasComercializadora, rango: RangoDias): IndicadorMini[] {
  const envios = (n: number) => `${n} ${n === 1 ? 'envío' : 'envíos'}`;
  const periodo = rango.desde === rango.hasta ? fechaCorta(rango.desde) : `${fechaCorta(rango.desde)} a ${fechaCorta(rango.hasta)}`;
  return [
    { etiqueta: 'Enviado', valor: pesos(c.enviado.valor), icono: 'local_shipping',
      nota: `${envios(c.enviado.envios)} · ${unidades(c.enviado.unidades)} und · ${periodo}` },
    { etiqueta: 'En camino', valor: envios(c.enCamino.envios), icono: 'schedule',
      nota: `${unidades(c.enCamino.unidades)} und por ${pesos(c.enCamino.valor)} sin recibir` },
    { etiqueta: 'Recibidos', valor: String(c.recibidos), icono: 'fact_check', tono: c.conNovedad > 0 ? 'aviso' : 'normal',
      nota: (c.conNovedad > 0 ? `${c.conNovedad} con novedad (averías o faltantes)` : 'sin novedades')
        + (c.anulados > 0 ? ` · ${c.anulados} ${c.anulados === 1 ? 'anulado' : 'anulados'}` : '') },
    { etiqueta: 'Disponible hoy', valor: `${unidades(c.disponible.unidades)} und`, icono: 'inventory_2',
      nota: `${pesos(c.disponible.valor)} en ${c.oficinas} ${c.oficinas === 1 ? 'oficina' : 'oficinas'}` },
    { etiqueta: 'Por reponer', valor: String(c.porReponer), icono: 'production_quantity_limits',
      tono: c.agotados > 0 ? 'malo' : c.porReponer > 0 ? 'aviso' : 'normal',
      nota: `${c.porReponer === 1 ? 'producto' : 'productos'} en el mínimo`
        + (c.agotados > 0 ? ` · ${c.agotados} ${c.agotados === 1 ? 'agotado' : 'agotados'}` : '') },
  ];
}

/**
 * Mini tablero de Comercializadora (§F6): encabeza Envíos, Recepción, Inventario y Oficinas.
 *
 * Pinta el mini tablero COMPARTIDO de tesorería (`app-tes-mini-tablero`, de tes-front-inicio) en su modo propio, con el
 * filtro de fechas; aquí solo se piden y se arman las cifras de la mercancía, que no es un concepto de bono: lo enviado en
 * el período, lo que va en camino, lo recibido y con novedad, lo disponible en las oficinas y lo que hay que reponer. Sale
 * de dos consultas que ya existen (`GET …/envios?desde&hasta&por_pagina=1` y `GET …/inventario/resumen`); no calcula
 * existencias. «Al día» (sin fechas) = lo que va del mes.
 *
 * Nunca estorba la pantalla: sin permiso o sin el servicio (401/403/404) no pinta nada; si falla la red deja una línea
 * con «Reintentar».
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-com-mini-tablero',
  standalone: true,
  imports: [MatIconModule, MiniTableroTesoreria],
  templateUrl: './mini-tablero-comer.html',
  styleUrl: './mini-tablero-comer.css',
})
export class MiniTableroComercializadora {

  private readonly api = inject(ComercializadoraApi);

  /** Sedes de quien mira (recepción de una oficina). `null` o vacío = todas las oficinas. */
  readonly sedes = input<string[] | null>(null);
  /** Título del mini tablero. */
  readonly alcance = input('Comercializadora');

  /** Avisa el rango elegido, por si la pantalla quiere filtrar su lista con él. */
  readonly rangoCambio = output<RangoDias>();

  readonly rango = signal<RangoDias>(rangoDelMes());
  readonly cifras = signal<CifrasComercializadora | null>(null);
  readonly cargando = signal(true);
  readonly fallo = signal<'ninguno' | 'silencioso' | 'visible'>('ninguno');

  /** Lo que recibe el compartido: SIEMPRE una lista (vacía mientras carga o sin datos), nunca `null`. */
  readonly indicadores = computed<IndicadorMini[]>(() => {
    const c = this.cifras();
    return c ? indicadoresDe(c, this.rango()) : [];
  });

  private consulta: Subscription | null = null;
  private turno = 0;

  constructor() {
    effect(() => {
      const sedes = this.sedes();
      untracked(() => this.cargar(sedes));
    });
    inject(DestroyRef).onDestroy(() => this.consulta?.unsubscribe());
  }

  recargar(): void {
    this.cargar(this.sedes());
  }

  /** Filtro de fechas del mini tablero compartido. «Al día» (sin fechas) vuelve a lo que va del mes. */
  alFiltrar(f: FiltrosMini): void {
    const mes = rangoDelMes();
    const nuevo: RangoDias = { desde: f.desde || mes.desde, hasta: f.hasta || f.desde || mes.hasta };
    if (nuevo.desde > nuevo.hasta) return;
    this.rango.set(nuevo);
    this.rangoCambio.emit(nuevo);
    this.recargar();
  }

  private cargar(sedes: string[] | null): void {
    const turno = ++this.turno;
    this.consulta?.unsubscribe();
    this.cargando.set(true);
    this.fallo.set('ninguno');
    const { desde, hasta } = this.rango();
    this.consulta = forkJoin({
      envios: this.api.envios({ desde, hasta, sede: sedes?.length ? sedes : null, por_pagina: 1 }),
      inventario: this.api.resumenInventario(),
    }).subscribe({
      next: r => {
        if (turno !== this.turno) return;
        this.cargando.set(false);
        if (!r.envios || !r.inventario) {
          this.cifras.set(null);
          this.fallo.set('silencioso');
          return;
        }
        this.cifras.set(armarCifras(r.envios, r.inventario, sedes));
      },
      error: (e: unknown) => {
        if (turno !== this.turno) return;
        this.cargando.set(false);
        this.cifras.set(null);
        const estado = e instanceof HttpErrorResponse ? e.status : 0;
        this.fallo.set(estado === 401 || estado === 403 || estado === 404 ? 'silencioso' : 'visible');
      },
    });
  }
}
