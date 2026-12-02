import { ChangeDetectionStrategy, Component, DestroyRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Params, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { Subscription, firstValueFrom } from 'rxjs';

import { ThemeService } from '@/app/core/services/theme.service';
import { BuscadorPersona } from '../../treasury/components/buscador-persona/buscador-persona';
import type { ResultadoBusqueda } from '../../treasury/service/tesoreria-api.service';
import { etiquetaSede, etiquetaTipo } from '../autorizaciones/utiles/etiquetas';
import { ErrorApi, leerErrorApi, leerErrorApiDeDescarga } from '../autorizaciones/utiles/errores';
import { conMiles, descargarBlob, fechaCorta, pesos } from '../autorizaciones/utiles/formato';
import {
  FiltrosTablero, InformesApi, KpisTablero, PersonaTop, TableroTesoreria,
} from '../compartido/servicios/informes-api';
import { TIPOS_OPERACION } from '../compartido/tipos';
import { textoDeError } from '../compartido/utiles/errores-de-consulta';
import {
  RANGOS_RAPIDOS, RangoRapido, atajoDelRango, esDia, rangoInvertido, rangoRapido,
} from '../compartido/utiles/rangos';
import { embellecerExcel } from '../historial/excel-bonito';
import { HistorialApi, OpcionesFiltroHistorial } from '../historial/servicios/historial-api';
import { MiniTableroTesoreria } from '../compartido/mini-tablero/mini-tablero';
import type { PlazoSinEjecutar } from '../compartido/servicios/informes-api';
import { SinEjecutarTesoreria } from './sin-ejecutar/sin-ejecutar';
import { TarjetaGrafica } from './componentes/tarjeta-grafica/tarjeta-grafica';
import {
  GRAFICA_VACIA, Grafica, TemaGrafica, graficaPorAutorizador, graficaPorCuotas, graficaPorSede, graficaPorTemporal,
  graficaPorTipo, graficaSerieDiaria,
} from './graficas';
import { CampoFecha } from '../compartido/campo-fecha/campo-fecha';

/** Persona por la que se filtra el informe. */
export interface PersonaDelInforme {
  documento: string;
  nombre: string | null;
}

export interface Indicador {
  etiqueta: string;
  valor: string;
  nota: string;
  /** Clase de color de `tsr-cifra` (`buena`, `aviso`, `mala`) o vacío. */
  clase: string;
}

interface FilaTop {
  persona: PersonaTop;
  /** Ancho de su barra frente a la primera de la lista. */
  porcentaje: number;
}

const TITULOS_DE_ERROR: Record<string, string> = {
  RANGO_MUY_AMPLIO: 'El rango de fechas es demasiado amplio',
  RANGO_INVALIDO: 'El rango de fechas no es válido',
  DEMASIADAS_FILAS: 'Son demasiados registros para un solo Excel',
};

/**
 * Informes de tesorería (requisito T-INFORMES): tablero con filtro de fechas y persona,
 * indicadores, gráficas y la descarga del Excel consolidado de todos los bonos.
 *
 * Todas las cifras vienen calculadas del servidor (`GET /gestion_tesoreria/v2/informes/tablero`):
 * lo ejecutado usa el valor real de cada ejecución y lo anulado no suma. Esta pantalla solo
 * elige el rango, pinta y da formato. Sin fechas, el servidor responde el mes en curso.
 *
 * El informe de capacidad de siempre (`/dashboard/treasury/informe`) y las métricas
 * (`/dashboard/metricas/tesoreria`) siguen vivos y no se tocan.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-informes',
  standalone: true,
  imports: [CampoFecha, RouterLink, MatIconModule, BuscadorPersona, TarjetaGrafica, MiniTableroTesoreria, SinEjecutarTesoreria],
  templateUrl: './informes.html',
  styleUrls: [
    '../../treasury/styles/tesoreria-comun.css',
    '../compartido/estilos/estructura.css',
    './informes.css',
  ],
})
export class InformesTesoreria {

  private readonly api = inject(InformesApi);
  private readonly historial = inject(HistorialApi);
  private readonly tema = inject(ThemeService);
  private readonly ruta = inject(ActivatedRoute);

  /**
   * Vista: el tablero de siempre o los bonos autorizados sin marcar como ejecutados (12-nov). El enlace
   * `?vista=sin-ejecutar&plazo=VENCIDAS` (alerta de Inicio) abre directo esa vista con ese plazo.
   */
  readonly vista = signal<'tablero' | 'sin-ejecutar'>(
    this.ruta.snapshot.queryParamMap.get('vista') === 'sin-ejecutar' ? 'sin-ejecutar' : 'tablero');
  readonly plazoInicial: PlazoSinEjecutar | null = plazoDe(this.ruta.snapshot.queryParamMap.get('plazo'));

  elegirVista(v: 'tablero' | 'sin-ejecutar'): void {
    this.vista.set(v);
  }

  readonly pesos = pesos;
  readonly conMiles = conMiles;
  readonly fechaCorta = fechaCorta;
  readonly etiquetaTipo = etiquetaTipo;
  readonly etiquetaSede = etiquetaSede;
  readonly textoDeError = textoDeError;
  readonly rangosRapidos = RANGOS_RAPIDOS;

  // ── Filtros ───────────────────────────────────────────────────────────────────────────────────
  readonly desde = signal(rangoRapido('mes').desde);
  readonly hasta = signal(rangoRapido('mes').hasta);
  readonly tipos = signal<string[]>([]);
  readonly temporal = signal('');
  readonly sede = signal('');
  readonly persona = signal<PersonaDelInforme | null>(null);

  readonly opciones = signal<OpcionesFiltroHistorial | null>(null);

  readonly tiposDisponibles = computed(() => {
    const delServidor = this.opciones()?.tipos_operacion ?? [];
    return delServidor.length ? delServidor : [...TIPOS_OPERACION];
  });

  readonly errorRango = computed(() =>
    rangoInvertido(this.desde(), this.hasta()) ? 'La fecha «desde» no puede ser posterior a «hasta».' : null);

  private readonly atajoElegido = signal<RangoRapido | null>('mes');

  readonly atajoActivo = computed<RangoRapido | null>(() => {
    const elegido = this.atajoElegido();
    if (elegido) {
      const rango = rangoRapido(elegido);
      if (rango.desde === this.desde() && rango.hasta === this.hasta()) return elegido;
    }
    return atajoDelRango(this.desde(), this.hasta());
  });

  // ── Resultado ─────────────────────────────────────────────────────────────────────────────────
  readonly tablero = signal<TableroTesoreria | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<ErrorApi | null>(null);
  /** Filtros de lo que está en pantalla: son los que usa el Excel consolidado. */
  readonly vigentes = signal<FiltrosTablero>({});
  /** La persona de lo que está en pantalla (para rotularlo aunque el formulario ya haya cambiado). */
  readonly personaVigente = signal<PersonaDelInforme | null>(null);

  readonly descargando = signal(false);
  readonly errorDescarga = signal<ErrorApi | null>(null);
  readonly descargaHecha = signal<string | null>(null);

  readonly tituloError = computed(() => this.titulo(this.error(), 'No se pudo cargar el informe'));
  readonly tituloErrorDescarga = computed(() => {
    const e = this.errorDescarga();
    if (e?.sinPermiso) return 'El Excel consolidado es solo para quien administra tesorería';
    return this.titulo(e, 'No se descargó el Excel consolidado');
  });

  /** Pantalla de teléfono: las gráficas acortan etiquetas y quitan rótulos para no encimarse. */
  readonly angosto = signal(typeof window !== 'undefined' && window.innerWidth < 600);

  @HostListener('window:resize')
  alRedimensionar(): void {
    const angosto = window.innerWidth < 600;
    if (angosto !== this.angosto()) this.angosto.set(angosto);
  }

  // ── Indicadores ───────────────────────────────────────────────────────────────────────────────

  /** No hubo nada en el rango: ni vigente ni anulado. */
  readonly sinMovimientos = computed(() => {
    const k = this.tablero()?.kpis;
    return !!k && !Number(k.autorizado?.cantidad) && !Number(k.anulado?.cantidad) && !Number(k.atipicas);
  });

  readonly indicadores = computed<Indicador[]>(() => {
    const k = this.tablero()?.kpis;
    return k ? indicadoresDe(k) : [];
  });

  // ── Gráficas ──────────────────────────────────────────────────────────────────────────────────

  private readonly temaGrafica = computed<TemaGrafica>(() => ({ oscuro: this.tema.esOscuro(), angosto: this.angosto() }));

  readonly serieDiaria = computed(() => this.grafica(t => graficaSerieDiaria(t.serie_diaria, t.rango, this.temaGrafica())));
  readonly porTipo = computed(() => this.grafica(t => graficaPorTipo(t.por_tipo, this.temaGrafica())));
  readonly porSede = computed(() => this.grafica(t => graficaPorSede(t.por_sede, this.temaGrafica())));
  readonly porAutorizador = computed(() => this.grafica(t => graficaPorAutorizador(t.por_autorizador, this.temaGrafica())));
  readonly porTemporal = computed(() => this.grafica(t => graficaPorTemporal(t.por_temporal, this.temaGrafica())));
  readonly porCuotas = computed(() => this.grafica(t => graficaPorCuotas(t.por_cuotas, this.temaGrafica())));

  readonly topPersonas = computed<FilaTop[]>(() => {
    const lista = this.tablero()?.top_personas ?? [];
    const maximo = Math.max(0, ...lista.map(p => Number(p.monto) || 0));
    return lista.map(persona => ({
      persona,
      porcentaje: maximo > 0 ? Math.max(2, Math.round(((Number(persona.monto) || 0) / maximo) * 100)) : 0,
    }));
  });

  /** Lo que se está viendo, en palabras: rango aplicado por el servidor y filtros puestos. */
  readonly descripcion = computed(() => {
    const t = this.tablero();
    if (!t) return '';
    const f = this.vigentes();
    const partes = [t.rango?.desde === t.rango?.hasta
      ? `Del ${fechaCorta(t.rango?.desde)}`
      : `Del ${fechaCorta(t.rango?.desde)} al ${fechaCorta(t.rango?.hasta)}`];
    const persona = this.personaVigente();
    if (persona) partes.push(persona.nombre ? `${persona.nombre} (${persona.documento})` : `cédula ${persona.documento}`);
    const tipos = Array.isArray(f.tipo_operacion) ? f.tipo_operacion : [];
    if (tipos.length) partes.push(tipos.map(x => etiquetaTipo(x)).join(', '));
    if (f.temporal) partes.push(f.temporal);
    if (f.sede) partes.push(`sede ${etiquetaSede(f.sede)}`);
    return partes.join(' · ');
  });

  /** Para saltar al historial con los mismos filtros (la tabla fila a fila de lo que aquí se resume). */
  readonly enlaceHistorial = computed<Params>(() => {
    const t = this.tablero();
    const f = this.vigentes();
    const tipos = Array.isArray(f.tipo_operacion) ? f.tipo_operacion.join(',') : '';
    return {
      desde: t?.rango?.desde ?? f.desde ?? null,
      hasta: t?.rango?.hasta ?? f.hasta ?? null,
      documento: f.documento ?? null,
      tipo_operacion: tipos || null,
    };
  });

  readonly puedeDescargar = computed(() => !this.descargando() && !this.cargando() && !!this.tablero() && !this.sinMovimientos());

  private consulta: Subscription | null = null;
  private turno = 0;

  constructor() {
    this.historial.opcionesDeFiltro().subscribe({
      next: o => this.opciones.set(o ?? null),
      // Sin las listas se puede seguir filtrando por fechas, persona y concepto.
      error: () => this.opciones.set(null),
    });
    this.cargar();
    inject(DestroyRef).onDestroy(() => this.consulta?.unsubscribe());
  }

  // ── Filtros ───────────────────────────────────────────────────────────────────────────────────

  ponerDesde(valor: string): void { this.desde.set(valor); this.cargar(); }
  ponerHasta(valor: string): void { this.hasta.set(valor); this.cargar(); }
  ponerTemporal(valor: string): void { this.temporal.set(valor); this.cargar(); }
  ponerSede(valor: string): void { this.sede.set(valor); this.cargar(); }

  usarRango(id: RangoRapido): void {
    const rango = rangoRapido(id);
    this.atajoElegido.set(id);
    this.desde.set(rango.desde);
    this.hasta.set(rango.hasta);
    this.cargar();
  }

  /** Desplegable «Concepto» (20-nov): uno solo o todos (vacío). */
  ponerConcepto(valor: string): void {
    this.tipos.set(valor ? [valor] : []);
    this.cargar();
  }

  /** Desplegable «Periodo» (20-nov): aplica el atajo de fechas elegido. */
  ponerPeriodo(valor: string): void {
    if (!valor) return;
    this.usarRango(valor as RangoRapido);
  }

  alternarTipo(tipo: string): void {
    this.tipos.update(lista => (lista.includes(tipo) ? lista.filter(t => t !== tipo) : [...lista, tipo]));
    this.cargar();
  }

  elegirPersona(p: ResultadoBusqueda): void {
    this.persona.set({ documento: p.numero_documento, nombre: p.nombre });
    this.cargar();
  }

  /** Desde «Quiénes más»: el informe de esa persona, con el mismo rango. */
  filtrarPorPersona(p: PersonaTop): void {
    this.persona.set({ documento: p.numero_documento, nombre: p.nombre });
    this.cargar();
  }

  quitarPersona(): void {
    this.persona.set(null);
    this.cargar();
  }

  // ── Consulta ──────────────────────────────────────────────────────────────────────────────────

  cargar(): void {
    if (this.errorRango()) return;
    const turno = ++this.turno;
    this.consulta?.unsubscribe();
    const filtros = this.filtrosDelFormulario();
    const persona = this.persona();
    this.cargando.set(true);
    this.error.set(null);
    this.consulta = this.api.tablero(filtros).subscribe({
      next: t => {
        if (turno !== this.turno) return;
        this.cargando.set(false);
        if (!t?.kpis) {
          this.tablero.set(null);
          this.error.set(leerErrorApi(null, 'El servidor respondió sin los datos del informe. Inténtalo de nuevo.'));
          return;
        }
        this.vigentes.set(filtros);
        this.personaVigente.set(persona);
        this.tablero.set(t);
        this.descargaHecha.set(null);
      },
      error: (e: unknown) => {
        if (turno !== this.turno) return;
        this.cargando.set(false);
        // Lo anterior ya no corresponde a los filtros puestos: no se deja a la vista.
        this.tablero.set(null);
        this.error.set(leerErrorApi(e, 'No se pudo cargar el informe. Inténtalo de nuevo.'));
      },
    });
  }

  // ── Excel consolidado ─────────────────────────────────────────────────────────────────────────

  async descargarExcel(): Promise<void> {
    if (!this.puedeDescargar()) return;
    this.descargando.set(true);
    this.errorDescarga.set(null);
    this.descargaHecha.set(null);
    const rango = this.tablero()?.rango;
    try {
      const libro = await firstValueFrom(this.api.excel(this.vigentes()));
      if (!libro || libro.size === 0) throw new Error('El archivo llegó vacío.');
      const tramo = rango?.desde && rango?.hasta ? `${rango.desde}_a_${rango.hasta}` : 'consolidado';
      this.guardarArchivo(await embellecerExcel(libro), `informe_tesoreria_${tramo}.xlsx`);
      this.descargaHecha.set('Se descargó el Excel consolidado: una hoja de resumen y una por cada tipo de bono.');
    } catch (e) {
      this.errorDescarga.set(await leerErrorApiDeDescarga(e, 'No se pudo descargar el Excel consolidado. Inténtalo de nuevo.'));
    } finally {
      this.descargando.set(false);
    }
  }

  /** Envoltura de la descarga del navegador (se espía en las pruebas). */
  guardarArchivo(libro: Blob, nombre: string): void {
    descargarBlob(libro, nombre);
  }

  // ── Textos ────────────────────────────────────────────────────────────────────────────────────

  autorizaciones(cantidad: number | null | undefined): string {
    const n = Number(cantidad) || 0;
    return n === 1 ? '1 autorización' : `${conMiles(n) || '0'} autorizaciones`;
  }

  // ── Internos ──────────────────────────────────────────────────────────────────────────────────

  private grafica(armar: (t: TableroTesoreria) => Grafica): Grafica {
    const t = this.tablero();
    return t ? armar(t) : GRAFICA_VACIA;
  }

  private filtrosDelFormulario(): FiltrosTablero {
    return {
      desde: esDia(this.desde()) ? this.desde() : null,
      hasta: esDia(this.hasta()) ? this.hasta() : null,
      documento: this.persona()?.documento ?? null,
      tipo_operacion: this.tipos().length ? [...this.tipos()] : null,
      temporal: this.temporal() || null,
      sede: this.sede() || null,
    };
  }

  private titulo(e: ErrorApi | null, porDefecto: string): string {
    if (!e) return '';
    if (e.sinConexion) return 'Sin conexión';
    return (e.codigo && TITULOS_DE_ERROR[e.codigo]) || porDefecto;
  }
}

/** Los indicadores del tablero, con el texto que explica cada cifra. Las cifras son las del servidor. */
export function indicadoresDe(k: KpisTablero): Indicador[] {
  const plural = (n: number | null | undefined, uno: string, varios: string) => {
    const cantidad = Number(n) || 0;
    return cantidad === 1 ? `1 ${uno}` : `${conMiles(cantidad) || '0'} ${varios}`;
  };
  const diferencia = Number(k.diferencia_ejecucion) || 0;
  return [
    { etiqueta: 'Autorizado', valor: pesos(k.autorizado?.monto), clase: '',
      nota: `${plural(k.autorizado?.cantidad, 'autorización vigente', 'autorizaciones vigentes')} (sin lo anulado)` },
    { etiqueta: 'Ejecutado', valor: pesos(k.ejecutado?.monto), clase: 'buena',
      nota: `${plural(k.ejecutado?.cantidad, 'ejecución', 'ejecuciones')}, por su valor real` },
    { etiqueta: 'Pendiente por ejecutar', valor: pesos(k.pendiente?.monto), clase: Number(k.pendiente?.cantidad) ? 'aviso' : '',
      nota: plural(k.pendiente?.cantidad, 'autorización sin ejecutar', 'autorizaciones sin ejecutar') },
    { etiqueta: 'Anulado', valor: pesos(k.anulado?.monto), clase: '',
      nota: `${plural(k.anulado?.cantidad, 'anulada', 'anuladas')} (no suman en lo demás)` },
    { etiqueta: 'Personas', valor: conMiles(k.personas) || '0', clase: '',
      nota: 'Personas distintas con algún movimiento' },
    { etiqueta: 'Ticket promedio', valor: pesos(k.ticket_promedio), clase: '',
      nota: 'Valor real medio de una ejecución' },
    { etiqueta: 'Diferencia al ejecutar', valor: pesos(Math.abs(diferencia)), clase: diferencia > 0 ? 'aviso' : '',
      nota: diferencia < 0 ? 'Se consumió menos de lo autorizado'
        : diferencia > 0 ? 'Se ejecutó por encima de lo autorizado'
        : 'Lo ejecutado coincide con lo autorizado' },
  ];
}

function plazoDe(valor: string | null): PlazoSinEjecutar | null {
  const v = String(valor ?? '').toUpperCase();
  return v === 'VENCIDAS' || v === 'VIGENTES' || v === 'TODAS' ? v : null;
}
