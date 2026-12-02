import {
  ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { MatIconModule } from '@angular/material/icon';
import { Subscription } from 'rxjs';

import { etiquetaTipo } from '../../autorizaciones/utiles/etiquetas';
import { conMiles, fechaCorta, hoyBogota, pesos } from '../../autorizaciones/utiles/formato';
import { InformesApi, MiniTablero, TableroTesoreria } from '../servicios/informes-api';
import type { TipoOperacionTesoreria } from '../tipos';
import { esDia, rangoInvertido, rangoRapido } from '../utiles/rangos';
import { CampoFecha } from '../campo-fecha/campo-fecha';

export type { TipoOperacionTesoreria } from '../tipos';

/** Una barra de la mini serie (7 días en el resumen, o los días del rango filtrado). */
interface BarraDia {
  fecha: string;
  /** Inicial del día de la semana. */
  letra: string;
  /** Alto en % respecto al día más alto. */
  alto: number;
  titulo: string;
  esHoy: boolean;
}

/** Un indicador del mini tablero. Lo calcula quien lo manda (el servidor o la pantalla anfitriona). */
export interface IndicadorMini {
  etiqueta: string;
  /** Ya con formato («$ 1.250.000», «34»). */
  valor: string;
  nota?: string | null;
  /** Color del valor: `bueno` verde, `aviso` ámbar, `malo` rojo; por defecto, tinta normal. */
  tono?: 'normal' | 'bueno' | 'aviso' | 'malo';
  icono?: string | null;
}

/** Filtros que puede ofrecer el mini tablero. */
export type FiltroMini = 'fechas' | 'persona' | 'usuario';

/** Atajo de fechas elegido. `resumen` = sin filtro (hoy, pendientes y mes). */
export type AtajoMini = 'resumen' | 'hoy' | 'semana' | 'mes' | 'fechas';

/** Lo que emite `filtrosCambio`: fechas `YYYY-MM-DD` (días de Bogotá, inclusive) o `null`. */
export interface FiltrosMini {
  atajo: AtajoMini;
  desde: string | null;
  hasta: string | null;
  /** Cédula exacta. */
  documento: string | null;
  /** Usuario que autoriza (`autorizado_por`). */
  usuario: string | null;
}

const LETRAS_DIA = ['D', 'L', 'M', 'X', 'J', 'V', 'S'];
let consecutivo = 0;
const MAX_BARRAS = 31;

export const ATAJOS_MINI: ReadonlyArray<{ id: AtajoMini; etiqueta: string }> = [
  { id: 'resumen', etiqueta: 'Al día' },
  { id: 'hoy', etiqueta: 'Hoy' },
  { id: 'semana', etiqueta: '7 días' },
  { id: 'mes', etiqueta: 'Este mes' },
  { id: 'fechas', etiqueta: 'Fechas…' },
];

/**
 * Mini tablero que encabeza cada submódulo de tesorería (REQUISITOS §F6). Uso y ejemplos: `LEEME.md`.
 *
 * Dos modos:
 *  - **Tesorería** (por defecto): cifras del servidor para el `tipoOperacion` de la pantalla. «Al día»
 *    = hoy, pendientes y mes (`GET /v2/informes/mini`); con un rango de fechas, una persona o un
 *    usuario, lo autorizado, ejecutado, sin ejecutar y personas de ese filtro (`GET /v2/informes/tablero`).
 *  - **Propio**: la pantalla manda sus indicadores ya calculados en `[indicadores]` (cargas masivas,
 *    desprendibles, comercializadora, condiciones…). No pide nada; si hay filtros, solo los emite.
 *
 * Los filtros (`[filtros]`, por defecto fechas, persona y usuario) se abren con «Filtrar» y se emiten en
 * `(filtrosCambio)`, para que la pantalla anfitriona aplique lo mismo a su tabla si quiere.
 *
 * Es un extra de la pantalla que lo contiene, así que nunca la estorba: si el servidor no tiene el
 * endpoint (404) o no deja verlo (403), no pinta nada; si falla por red, deja una línea con «Reintentar».
 * Selector, clase y entrada `tipoOperacion` son contrato entre equipos (CONTRATO §5.3) y no cambian;
 * lo demás es aditivo.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-mini-tablero',
  standalone: true,
  imports: [CampoFecha, MatIconModule],
  templateUrl: './mini-tablero.html',
  styleUrl: './mini-tablero.css',
  host: { '[class.oculto]': 'oculto()' },
})
export class MiniTableroTesoreria {

  private readonly api = inject(InformesApi);

  /** Tipo de operación que resume; `null` = todas. */
  readonly tipoOperacion = input<TipoOperacionTesoreria | null>(null);
  /** Nombre de lo que resume; por defecto, el del tipo de operación. */
  readonly titulo = input<string | null>(null);
  /** Modo propio: indicadores ya calculados por la pantalla. `null` = modo tesorería. */
  readonly indicadores = input<IndicadorMini[] | null>(null);
  /** Qué filtros ofrece (vacío = ninguno, sin botón «Filtrar»). */
  readonly filtros = input<readonly FiltroMini[]>(['fechas', 'persona', 'usuario']);
  /** Modo propio: la pantalla todavía está cargando sus cifras. */
  readonly ocupado = input(false);
  /** Lista de usuarios para el filtro (si no se da, se escribe a mano). */
  readonly usuarios = input<readonly string[]>([]);

  /** Cada vez que la persona aplica o quita un filtro. */
  readonly filtrosCambio = output<FiltrosMini>();

  readonly datos = signal<MiniTablero | null>(null);
  readonly filtrado = signal<TableroTesoreria | null>(null);
  readonly cargando = signal(true);
  /** `silencioso`: no hay nada que ofrecer (404/403). `visible`: falló algo que puede volver. */
  readonly fallo = signal<'ninguno' | 'silencioso' | 'visible'>('ninguno');

  // ── Filtros ───────────────────────────────────────────────────────────────────────────────────
  readonly atajos = ATAJOS_MINI;
  readonly abiertos = signal(false);
  readonly atajo = signal<AtajoMini>('resumen');
  readonly desde = signal('');
  readonly hasta = signal('');
  readonly documento = signal('');
  readonly usuario = signal('');
  readonly errorFiltro = signal<string | null>(null);

  readonly pesos = pesos;
  readonly conMiles = conMiles;
  /** Id de la lista de usuarios (único: puede haber dos mini tableros en una pantalla). */
  readonly idLista = `mini-usuarios-${++consecutivo}`;

  readonly propio = computed(() => this.indicadores() !== null);
  readonly ofreceFechas = computed(() => this.filtros().includes('fechas'));
  readonly ofrecePersona = computed(() => this.filtros().includes('persona'));
  readonly ofreceUsuario = computed(() => this.filtros().includes('usuario'));
  readonly conFiltros = computed(() => this.filtros().length > 0);

  /** Hay algún filtro aplicado (fechas distintas de «Al día», persona o usuario). */
  readonly filtrando = computed(() =>
    this.atajo() !== 'resumen' || !!this.documento().trim() || !!this.usuario().trim());

  /** Sin datos, sin carga en curso y sin aviso: el componente no ocupa espacio. */
  readonly oculto = computed(() => {
    if (this.propio()) return !this.ocupado() && !(this.indicadores() ?? []).length && !this.conFiltros();
    return !this.datos() && !this.filtrado() && !this.cargando() && this.fallo() !== 'visible' && !this.filtrando();
  });

  /** Qué resume, en palabras: «Mercado», «Calamidad»… o todo. */
  readonly alcance = computed(() => {
    const titulo = this.titulo();
    if (titulo) return titulo;
    const tipo = this.tipoOperacion();
    return tipo ? etiquetaTipo(tipo) : 'Todos los conceptos';
  });

  /** El filtro puesto, en palabras, para la cabecera. */
  readonly resumenFiltro = computed(() => {
    const partes: string[] = [];
    const a = this.atajo();
    if (a === 'hoy') partes.push('Hoy');
    else if (a === 'semana') partes.push('7 días');
    else if (a === 'mes') partes.push('Este mes');
    else if (a === 'fechas') {
      const d = this.desde();
      const h = this.hasta();
      partes.push(d && h ? (d === h ? fechaCorta(d) : `${fechaCorta(d)} – ${fechaCorta(h)}`) : d ? `Desde ${fechaCorta(d)}` : h ? `Hasta ${fechaCorta(h)}` : 'Fechas');
    }
    if (this.documento().trim()) partes.push(`CC ${this.documento().trim()}`);
    if (this.usuario().trim()) partes.push(this.usuario().trim());
    return partes.join(' · ');
  });

  /** Las cifras que se pintan, en el modo que toque. */
  readonly cifras = computed<IndicadorMini[]>(() => {
    if (this.propio()) return this.indicadores() ?? [];
    const f = this.filtrado();
    if (f && this.filtrando()) {
      const k = f.kpis;
      return [
        { etiqueta: 'Autorizado', valor: pesos(k?.autorizado?.monto), nota: this.autorizaciones(k?.autorizado?.cantidad) },
        { etiqueta: 'Ejecutado', valor: pesos(k?.ejecutado?.monto), nota: `${this.ejecuciones(k?.ejecutado?.cantidad)}, valor real`, tono: 'bueno' },
        { etiqueta: 'Sin ejecutar', valor: pesos(k?.pendiente?.monto), nota: this.autorizaciones(k?.pendiente?.cantidad),
          tono: Number(k?.pendiente?.cantidad) ? 'aviso' : 'normal' },
        { etiqueta: 'Personas', valor: conMiles(k?.personas) || '0', nota: 'con algún movimiento' },
      ];
    }
    const d = this.datos();
    if (!d) return [];
    const pendientes = [this.autorizaciones(d.pendientes.cantidad)];
    if (d.pendientes.dias) pendientes.push(`últimos ${d.pendientes.dias} días`);
    if ((d.pendientes.antiguas ?? 0) > 0) pendientes.push(`${conMiles(d.pendientes.antiguas)} más antiguas`);
    const lista: IndicadorMini[] = [
      { etiqueta: 'Hoy', valor: pesos(d.hoy.monto_autorizado), nota: `${this.autorizaciones(d.hoy.cantidad)} · ejecutado ${pesos(d.hoy.monto_ejecutado)}` },
      { etiqueta: 'Sin marcar como ejecutados', valor: pesos(d.pendientes.monto), nota: pendientes.join(' · ') },
    ];
    // Aditivo (12-nov, pedido de Nathalia): los bonos que vencieron sin que nadie los marcara. El plazo lo
    // manda el servidor (AUTORIZACION_DIAS_VIGENCIA); aquí no hay ningún número de días escrito.
    // Con el vencimiento apagado no se pinta: nada vence (L-T-F11corte manda 0) y el servidor anterior contaba
    // ahí todas las de más de N días, que NO están vencidas (siguen restando cupo).
    const v = d.pendientes.vencidas;
    if (v !== null && v !== undefined && d.pendientes.vencimiento_activo !== false) {
      const n = Number(v.cantidad) || 0;
      const plazo = d.pendientes.plazo_dias;
      const nota = `${n === 1 ? '1 bono' : `${conMiles(n) || '0'} bonos`}${plazo ? ` de más de ${plazo} días` : ''}`;
      lista.push({ etiqueta: 'Vencidos sin marcar', valor: pesos(v.monto), nota, tono: n > 0 ? 'malo' : 'normal' });
    }
    lista.push({ etiqueta: 'Este mes', valor: pesos(d.mes.monto_autorizado), nota: `${this.autorizaciones(d.mes.cantidad)} · ejecutado ${pesos(d.mes.monto_ejecutado)}` });
    return lista;
  });

  /** Hay algo que mostrar (cifras o, en modo tesorería, el filtro sin resultados). */
  readonly hayContenido = computed(() => this.cifras().length > 0 || (this.filtrando() && !this.propio() && !!this.filtrado()));

  readonly barras = computed<BarraDia[]>(() => {
    if (this.propio()) return [];
    const serie = this.filtrando()
      ? (this.filtrado()?.serie_diaria ?? []).slice(-MAX_BARRAS)
      : (this.datos()?.ultimos_7_dias ?? []);
    if (!serie.length || serie.length > MAX_BARRAS) return [];
    const maximo = Math.max(0, ...serie.map(d => Number(d.monto_autorizado) || 0));
    const hoy = hoyBogota();
    return serie.map(d => {
      const autorizado = Number(d.monto_autorizado) || 0;
      return {
        fecha: d.fecha,
        letra: letraDelDia(d.fecha),
        // Un día con movimiento siempre deja ver su barra, por pequeña que sea frente al máximo.
        alto: maximo > 0 && autorizado > 0 ? Math.max(8, Math.round((autorizado / maximo) * 100)) : 0,
        titulo: `${fechaCorta(d.fecha)}: autorizado ${pesos(autorizado)} · ejecutado ${pesos(Number(d.monto_ejecutado) || 0)}`,
        esHoy: d.fecha === hoy,
      };
    });
  });

  readonly etiquetaSerie = computed(() => (this.filtrando() ? 'Autorizado, por día' : 'Autorizado, 7 días'));

  /** Lo mismo que dicen las barras, para lectores de pantalla. */
  readonly resumenSemana = computed(() => {
    const serie = this.filtrando() ? (this.filtrado()?.serie_diaria ?? []) : (this.datos()?.ultimos_7_dias ?? []);
    const total = serie.reduce((suma, d) => suma + (Number(d.monto_autorizado) || 0), 0);
    return this.filtrando()
      ? `Autorizado en el filtro: ${pesos(total)}`
      : `Autorizado en los últimos ${serie.length} días: ${pesos(total)}`;
  });

  /** Columnas de cifras del grid (en CSS: `--mini-n`). */
  readonly columnas = computed(() => Math.max(1, Math.min(5, this.cifras().length)));

  private consulta: Subscription | null = null;
  private turno = 0;

  constructor() {
    // Cada vez que cambia el tipo de operación (y al nacer) se vuelve a pedir el resumen.
    effect(() => {
      const tipo = this.tipoOperacion();
      const propio = this.propio();
      untracked(() => {
        if (propio) {
          this.consulta?.unsubscribe();
          this.cargando.set(false);
          return;
        }
        this.cargar(tipo, true);
      });
    });
    inject(DestroyRef).onDestroy(() => this.consulta?.unsubscribe());
  }

  /** Vuelve a pedir el resumen (botón de actualizar, «Reintentar» o la pantalla anfitriona). */
  recargar(): void {
    if (this.propio()) return;
    this.cargar(this.tipoOperacion(), false);
  }

  autorizaciones(cantidad: number | null | undefined): string {
    const n = Number(cantidad) || 0;
    return n === 1 ? '1 autorización' : `${conMiles(n) || '0'} autorizaciones`;
  }

  ejecuciones(cantidad: number | null | undefined): string {
    const n = Number(cantidad) || 0;
    return n === 1 ? '1 ejecución' : `${conMiles(n) || '0'} ejecuciones`;
  }

  // ── Filtros ───────────────────────────────────────────────────────────────────────────────────

  alternarFiltros(): void {
    this.abiertos.update(v => !v);
  }

  usarAtajo(id: AtajoMini): void {
    this.atajo.set(id);
    if (id !== 'fechas') {
      const r = rangoDelAtajo(id);
      this.desde.set(r.desde ?? '');
      this.hasta.set(r.hasta ?? '');
      this.aplicar();
    } else if (!this.desde() && !this.hasta()) {
      const r = rangoRapido('mes');
      this.desde.set(r.desde);
      this.hasta.set(r.hasta);
      this.aplicar();
    }
  }

  ponerDesde(valor: string): void { this.atajo.set('fechas'); this.desde.set(valor); this.aplicar(); }
  ponerHasta(valor: string): void { this.atajo.set('fechas'); this.hasta.set(valor); this.aplicar(); }

  ponerDocumento(valor: string): void {
    const limpio = valor.replace(/\D/g, '');
    if (valor.trim() && !limpio) {
      this.errorFiltro.set('La cédula lleva solo números.');
      return;
    }
    this.documento.set(limpio);
    this.aplicar();
  }

  ponerUsuario(valor: string): void {
    this.usuario.set(valor.trim());
    this.aplicar();
  }

  quitarFiltros(): void {
    this.atajo.set('resumen');
    this.desde.set('');
    this.hasta.set('');
    this.documento.set('');
    this.usuario.set('');
    this.aplicar();
  }

  /** Los filtros vigentes, en la forma que emite el componente. */
  filtrosVigentes(): FiltrosMini {
    const fechas = this.atajo() === 'resumen' ? { desde: null, hasta: null } : {
      desde: esDia(this.desde()) ? this.desde() : null,
      hasta: esDia(this.hasta()) ? this.hasta() : null,
    };
    return {
      atajo: this.atajo(),
      ...fechas,
      documento: this.documento().trim() || null,
      usuario: this.usuario().trim() || null,
    };
  }

  private aplicar(): void {
    this.errorFiltro.set(null);
    if (rangoInvertido(this.desde(), this.hasta())) {
      this.errorFiltro.set('La fecha «desde» no puede ser posterior a «hasta».');
      return;
    }
    this.filtrosCambio.emit(this.filtrosVigentes());
    if (!this.propio()) this.cargar(this.tipoOperacion(), false);
  }

  // ── Consulta ──────────────────────────────────────────────────────────────────────────────────

  private cargar(tipo: TipoOperacionTesoreria | null, soltarDatos: boolean): void {
    const turno = ++this.turno;
    this.consulta?.unsubscribe();
    // Al cambiar de tipo las cifras anteriores ya no corresponden: no se dejan a la vista.
    if (soltarDatos) { this.datos.set(null); this.filtrado.set(null); }
    this.cargando.set(true);
    this.fallo.set('ninguno');

    if (this.filtrando()) {
      const f = this.filtrosVigentes();
      this.consulta = this.api.tablero({
        desde: f.desde, hasta: f.hasta, documento: f.documento, tipo_operacion: tipo, autorizado_por: f.usuario,
      }).subscribe({
        next: t => {
          if (turno !== this.turno) return;
          this.cargando.set(false);
          if (t && t.kpis) this.filtrado.set(t);
          else { this.filtrado.set(null); this.fallo.set('visible'); }
        },
        error: () => {
          if (turno !== this.turno) return;
          this.cargando.set(false);
          this.filtrado.set(null);
          this.fallo.set('visible');
        },
      });
      return;
    }

    this.filtrado.set(null);
    this.consulta = this.api.mini(tipo).subscribe({
      next: respuesta => {
        if (turno !== this.turno) return;
        this.cargando.set(false);
        if (esResumen(respuesta)) {
          this.datos.set(respuesta);
        } else {
          // Una respuesta que no es el resumen (cuerpo vacío, otra forma) se trata como «no hay».
          this.datos.set(null);
          this.fallo.set('silencioso');
        }
      },
      error: (e: unknown) => {
        if (turno !== this.turno) return;
        this.cargando.set(false);
        this.datos.set(null);
        const estado = e instanceof HttpErrorResponse ? e.status : 0;
        this.fallo.set(estado === 404 || estado === 403 || estado === 401 ? 'silencioso' : 'visible');
      },
    });
  }
}

function rangoDelAtajo(id: AtajoMini): { desde: string | null; hasta: string | null } {
  switch (id) {
    case 'hoy': return rangoRapido('hoy');
    case 'semana': {
      const hoy = hoyBogota();
      const [a, m, d] = hoy.split('-').map(Number);
      const desde = new Date(Date.UTC(a, m - 1, d - 6)).toISOString().slice(0, 10);
      return { desde, hasta: hoy };
    }
    case 'mes': return rangoRapido('mes');
    default: return { desde: null, hasta: null };
  }
}

function esResumen(r: unknown): r is MiniTablero {
  const m = r as MiniTablero | null;
  return !!m && typeof m === 'object' && !!m.hoy && !!m.pendientes && !!m.mes;
}

function letraDelDia(fecha: string): string {
  const [a, m, d] = String(fecha ?? '').split('-').map(Number);
  if (!a || !m || !d) return '';
  return LETRAS_DIA[new Date(Date.UTC(a, m - 1, d)).getUTCDay()] ?? '';
}
