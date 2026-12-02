import { ChangeDetectionStrategy, Component, DestroyRef, HostListener, computed, inject, signal } from '@angular/core';
import { Params, Router, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { Subscription } from 'rxjs';

import { PermissionsService } from '@/app/core/services/permissions.service';
import { ThemeService } from '@/app/core/services/theme.service';
import { BuscadorPersona } from '../../treasury/components/buscador-persona/buscador-persona';
import type { ResultadoBusqueda } from '../../treasury/service/tesoreria-api.service';
import { etiquetaSede, etiquetaTipo } from '../autorizaciones/utiles/etiquetas';
import { ErrorApi, leerErrorApi } from '../autorizaciones/utiles/errores';
import { conMiles, fechaCorta, hoyBogota, pesos } from '../autorizaciones/utiles/formato';
import { FiltrosTablero, InformeSinEjecutar, InformesApi, TableroTesoreria } from '../compartido/servicios/informes-api';
import { textoDeError } from '../compartido/utiles/errores-de-consulta';
import {
  RANGOS_RAPIDOS, RangoRapido, atajoDelRango, esDia, rangoInvertido, rangoRapido,
} from '../compartido/utiles/rangos';
import { HistorialApi, OpcionesFiltroHistorial } from '../historial/servicios/historial-api';
import { SeleccionGrafica, TarjetaGrafica } from '../informes/componentes/tarjeta-grafica/tarjeta-grafica';
import {
  GRAFICA_VACIA, Grafica, TemaGrafica, graficaPorAutorizador, graficaPorSede, graficaPorTemporal, graficaPorTipo,
  graficaSerieDiaria, graficaSinEjecutar, renglonesPorCajera,
} from '../informes/graficas';
import { Acceso, GrupoAcceso, accesosPorRevisar, accesosVisibles } from './accesos';
import { graficaPendientesPorAntiguedad } from './graficas-inicio';
import { AlertaInicio, FiltrosInicio, InicioApi, ResumenInicio } from './servicios/inicio-api';
import { CampoFecha } from '../compartido/campo-fecha/campo-fecha';

/** Un filtro puesto al tocar una gráfica (o elegido en la barra). */
export type ClaveFiltro = 'tipo_operacion' | 'sede' | 'temporal' | 'autorizado_por';

interface FiltroPuesto {
  clave: ClaveFiltro;
  valor: string;
  /** Lo que se lee en el chip: «Concepto: Mercado». */
  texto: string;
}

export interface IndicadorInicio {
  id: string;
  etiqueta: string;
  valor: string;
  nota: string;
  icono: string;
  /** Tono del acento: `azul`, `verde`, `ambar`, `neutro`. */
  tono: 'azul' | 'verde' | 'ambar' | 'neutro';
  /** Barra de avance 0–100 (p. ej. ejecutado sobre autorizado); `null` sin barra. */
  avance: number | null;
  enlace?: { ruta: string; params?: Params } | null;
}

/**
 * Qué enseña Inicio a quien entra (D1 del usuario, 16-nov). Lo decide el servidor (`GET /v2/inicio/acceso`):
 *  - `comprobando`: aún no se sabe; solo los accesos (nada de cifras, ni por un instante).
 *  - `cifras`: el tablero completo (Nathalia, Heidy, gerencia, admin… lo que diga el servidor).
 *  - `accesos`: solo los accesos a sus módulos (cajeras, tienda).
 *  - `sin-comprobar`: no se pudo preguntar (red, 500): sin cifras y con «Reintentar».
 */
export type ModoInicio = 'comprobando' | 'cifras' | 'accesos' | 'sin-comprobar';

interface GrupoDeAccesos {
  grupo: GrupoAcceso;
  accesos: Acceso[];
}

const ETIQUETA_FILTRO: Record<ClaveFiltro, string> = {
  tipo_operacion: 'Concepto',
  sede: 'Sede',
  temporal: 'Temporal',
  autorizado_por: 'Autorizó',
};

/**
 * Rutas que el servidor puede mandar con un nombre anterior y su ruta real en el front (el menú v4 y el front usan
 * `/dashboard/tesoreria/condiciones`; la primera versión del backend de Inicio mandaba `condiciones-topes`).
 */
const ALIAS_RUTAS: Record<string, string> = {
  '/dashboard/tesoreria/condiciones-topes': '/dashboard/tesoreria/condiciones',
};

const DIAS_SEMANA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/**
 * Inicio de Tesorería (REQUISITOS §F2): el tablero general con el que abre el módulo.
 *
 * - Las cifras solo las ve quien el servidor deja (D1, 16-nov: `GET /v2/inicio/acceso` → `ver_cifras`). Los
 *   demás ven solo los accesos, y la pantalla no pide ni tablero, ni resumen, ni gráficas. El cierre de verdad
 *   está en el servidor (403 en `/v2/inicio/resumen` e `/v2/informes/**`); un 403 de esos también deja solo
 *   los accesos. Con el servidor anterior (sin `/inicio/acceso`, 404) se ve como antes.
 * - Cifras y gráficas de `GET /v2/informes/tablero` (el mismo cálculo que Informes: lo ejecutado
 *   por su valor real y lo anulado sin sumar). Aquí no se calcula ninguna cifra de dinero.
 * - «Lo que requiere atención» (pendientes sin ejecutar, préstamos en estudio, giros por aprobar y
 *   alertas) de `GET /v2/inicio/resumen`, o armado con los endpoints sueltos mientras no exista.
 * - Filtros de fechas (atajos y calendario), persona y usuario que autoriza. Tocar una barra de
 *   concepto, temporal, sede o autorizador filtra todo el tablero por ella.
 * - Tarjetas a cada submódulo, incluidas las de «Por revisar», según los permisos de quien entra.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-inicio',
  standalone: true,
  imports: [CampoFecha, RouterLink, MatIconModule, BuscadorPersona, TarjetaGrafica],
  templateUrl: './inicio.html',
  styleUrls: [
    '../../treasury/styles/tesoreria-comun.css',
    '../compartido/estilos/estructura.css',
    './inicio.css',
  ],
})
export class InicioTesoreria {

  private readonly informes = inject(InformesApi);
  private readonly inicioApi = inject(InicioApi);
  private readonly historial = inject(HistorialApi);
  private readonly tema = inject(ThemeService);
  private readonly permisos = inject(PermissionsService);
  private readonly router = inject(Router);

  readonly pesos = pesos;
  readonly conMiles = conMiles;
  readonly textoDeError = textoDeError;
  readonly rangosRapidos = RANGOS_RAPIDOS.filter(r => r.id !== 'ayer');

  readonly hoy = textoDeHoy(hoyBogota());

  // ── Filtros ───────────────────────────────────────────────────────────────────────────────────
  readonly desde = signal(rangoRapido('mes').desde);
  readonly hasta = signal(rangoRapido('mes').hasta);
  readonly persona = signal<{ documento: string; nombre: string | null } | null>(null);
  readonly puestos = signal<FiltroPuesto[]>([]);

  readonly opciones = signal<OpcionesFiltroHistorial | null>(null);

  readonly errorRango = computed(() =>
    rangoInvertido(this.desde(), this.hasta()) ? 'La fecha «desde» no puede ser posterior a «hasta».' : null);

  private readonly atajoElegido = signal<RangoRapido | null>('mes');
  readonly atajoActivo = computed<RangoRapido | null>(() => {
    const elegido = this.atajoElegido();
    if (elegido) {
      const r = rangoRapido(elegido);
      if (r.desde === this.desde() && r.hasta === this.hasta()) return elegido;
    }
    return atajoDelRango(this.desde(), this.hasta());
  });

  readonly autorizador = computed(() => this.puestos().find(f => f.clave === 'autorizado_por')?.valor ?? '');
  readonly hayFiltrosExtra = computed(() => !!this.persona() || this.puestos().length > 0);

  // ── Qué se puede ver (lo dice el servidor) ────────────────────────────────────────────────────
  readonly modo = signal<ModoInicio>('comprobando');
  /** Si el servidor le muestra cifras (Nathalia, Heidy, gerencia, ADMIN): solo decide si ve la tarjeta de Informes. */
  readonly puedeVerCifras = computed(() => this.modo() === 'cifras');
  /**
   * 20-nov (pedido del usuario): Inicio queda SOLO con los accesos a los submódulos, para todos. Sin indicadores, tableros,
   * gráficas ni sus filtros: las cifras viven en «Informes tesorería».
   */
  readonly conCifras = computed(() => false);
  readonly errorAcceso = signal<ErrorApi | null>(null);

  // ── Datos ─────────────────────────────────────────────────────────────────────────────────────
  readonly tablero = signal<TableroTesoreria | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<ErrorApi | null>(null);

  readonly resumen = signal<ResumenInicio | null>(null);
  /** Bonos autorizados sin marcar como ejecutados, por cajera (solo quien administra; si no, `null` y no se pinta). */
  readonly sinEjecutar = signal<InformeSinEjecutar | null>(null);
  readonly cargandoResumen = signal(false);
  readonly errorResumen = signal<ErrorApi | null>(null);

  /** Pantalla de teléfono: las gráficas acortan etiquetas. */
  readonly angosto = signal(typeof window !== 'undefined' && window.innerWidth < 600);

  @HostListener('window:resize')
  alRedimensionar(): void {
    const angosto = window.innerWidth < 600;
    if (angosto !== this.angosto()) this.angosto.set(angosto);
  }

  // ── Accesos (según el árbol de permisos, una vez: no cambia mientras la pantalla está abierta) ──
  private readonly accesosDelMenu: Acceso[] = accesosVisibles(this.permisos);
  /**
   * Tarjetas a los submódulos. Informes solo con cifras (D1): sin ellas el servidor responde 403 a todo
   * `/v2/informes/**`, y una tarjeta que lleva a un error no sirve. El menú lo ajusta el líder (v5).
   */
  readonly gruposDeAccesos = computed<GrupoDeAccesos[]>(() =>
    agrupar(this.accesosDelMenu.filter(a => a.id !== 'informes' || this.puedeVerCifras())));
  readonly porRevisar: Acceso[] = accesosPorRevisar(this.permisos);

  // ── Indicadores ───────────────────────────────────────────────────────────────────────────────
  readonly indicadores = computed<IndicadorInicio[]>(() => {
    const k = this.tablero()?.kpis;
    if (!k) return [];
    const autorizado = Number(k.autorizado?.monto) || 0;
    const ejecutado = Number(k.ejecutado?.monto) || 0;
    const pendientes = Number(k.pendiente?.cantidad) || 0;
    const plural = (n: unknown, uno: string, varios: string) => {
      const c = Number(n) || 0;
      return c === 1 ? `1 ${uno}` : `${conMiles(c) || '0'} ${varios}`;
    };
    const proporcion = autorizado > 0 ? Math.min(100, Math.round((ejecutado / autorizado) * 100)) : null;
    return [
      { id: 'autorizado', etiqueta: 'Autorizado', valor: pesos(k.autorizado?.monto), icono: 'verified', tono: 'azul', avance: null,
        nota: plural(k.autorizado?.cantidad, 'autorización vigente', 'autorizaciones vigentes'),
        enlace: { ruta: '/dashboard/tesoreria/historial', params: this.paramsHistorial() } },
      { id: 'ejecutado', etiqueta: 'Ejecutado (valor real)', valor: pesos(k.ejecutado?.monto), icono: 'point_of_sale', tono: 'verde',
        avance: proporcion,
        nota: proporcion === null ? plural(k.ejecutado?.cantidad, 'ejecución', 'ejecuciones')
          : `${proporcion} % de lo autorizado · ${plural(k.ejecutado?.cantidad, 'ejecución', 'ejecuciones')}`,
        enlace: { ruta: '/dashboard/tesoreria/historial', params: { ...this.paramsHistorial(), estado: 'EJECUTADA' } } },
      { id: 'pendiente', etiqueta: 'Sin ejecutar', valor: pesos(k.pendiente?.monto), icono: 'hourglass_top',
        tono: pendientes ? 'ambar' : 'neutro', avance: null,
        nota: plural(pendientes, 'autorización por recoger', 'autorizaciones por recoger'),
        enlace: { ruta: '/dashboard/tesoreria/historial', params: { ...this.paramsHistorial(), estado: 'PENDIENTE' } } },
      { id: 'personas', etiqueta: 'Personas', valor: conMiles(k.personas) || '0', icono: 'groups', tono: 'neutro', avance: null,
        nota: 'Trabajadores distintos con movimiento' },
      { id: 'ticket', etiqueta: 'Ticket promedio', valor: pesos(k.ticket_promedio), icono: 'receipt', tono: 'neutro', avance: null,
        nota: 'Valor real medio de una ejecución' },
    ];
  });

  readonly sinMovimientos = computed(() => {
    const k = this.tablero()?.kpis;
    return !!k && !Number(k.autorizado?.cantidad) && !Number(k.anulado?.cantidad) && !Number(k.ejecutado?.cantidad);
  });

  // ── Gráficas ──────────────────────────────────────────────────────────────────────────────────
  private readonly temaGrafica = computed<TemaGrafica>(() => ({ oscuro: this.tema.esOscuro(), angosto: this.angosto() }));

  readonly serieDiaria = computed(() => this.grafica(t => graficaSerieDiaria(t.serie_diaria, t.rango, this.temaGrafica())));
  readonly porTipo = computed(() => this.grafica(t => graficaPorTipo(t.por_tipo, this.temaGrafica())));
  readonly porTemporal = computed(() => this.grafica(t => graficaPorTemporal(t.por_temporal, this.temaGrafica())));
  readonly porSede = computed(() => this.grafica(t => graficaPorSede((t.por_sede ?? []).slice(0, 10), this.temaGrafica())));
  readonly porAutorizador = computed(() =>
    this.grafica(t => graficaPorAutorizador((t.por_autorizador ?? []).slice(0, 10), this.temaGrafica())));
  readonly sinEjecutarPorCajera = computed<Grafica>(() => {
    const s = this.sinEjecutar();
    return s ? graficaSinEjecutar(renglonesPorCajera(s.por_autorizador, s.vencimiento_activo), 'Cajera (autorizó)', this.temaGrafica(), 10) : GRAFICA_VACIA;
  });

  readonly pendientesPorAntiguedad = computed<Grafica>(() =>
    graficaPendientesPorAntiguedad(this.resumen()?.pendientes?.por_antiguedad, this.temaGrafica()));

  // ── Lo que requiere atención ──────────────────────────────────────────────────────────────────
  readonly alertas = computed<AlertaInicio[]>(() => {
    const orden: Record<string, number> = { ALTA: 0, MEDIA: 1, INFO: 2 };
    return [...(this.resumen()?.alertas ?? [])]
      .sort((a, b) => (orden[nivel(a.nivel)] ?? 2) - (orden[nivel(b.nivel)] ?? 2));
  });

  /** Lo que se está viendo, en palabras. */
  readonly descripcion = computed(() => {
    const t = this.tablero();
    const desde = t?.rango?.desde ?? this.desde();
    const hasta = t?.rango?.hasta ?? this.hasta();
    const partes = [desde === hasta ? `${fechaCorta(desde)}` : `Del ${fechaCorta(desde)} al ${fechaCorta(hasta)}`];
    const p = this.persona();
    if (p) partes.push(p.nombre ? `${p.nombre} (${p.documento})` : `cédula ${p.documento}`);
    for (const f of this.puestos()) partes.push(f.texto);
    return partes.join(' · ');
  });

  private consultaAcceso: Subscription | null = null;
  private consultaTablero: Subscription | null = null;
  private consultaResumen: Subscription | null = null;
  private consultaSinEjecutar: Subscription | null = null;
  private turno = 0;

  constructor() {
    this.comprobarAcceso();
    inject(DestroyRef).onDestroy(() => {
      this.consultaAcceso?.unsubscribe();
      this.consultaTablero?.unsubscribe();
      this.consultaResumen?.unsubscribe();
      this.consultaSinEjecutar?.unsubscribe();
    });
  }

  // ── Qué se puede ver ──────────────────────────────────────────────────────────────────────────

  /** Pregunta al servidor si quien entra ve las cifras. Hasta saberlo, solo se ven los accesos. */
  comprobarAcceso(): void {
    this.consultaAcceso?.unsubscribe();
    this.modo.set('comprobando');
    this.errorAcceso.set(null);
    this.consultaAcceso = this.inicioApi.acceso().subscribe({
      next: a => {
        // `null` = servidor anterior (sin el endpoint): como antes. Si no, solo con un «sí» explícito.
        if (a === null || a?.ver_cifras === true) this.entrarConCifras();
        else this.soloAccesos();
      },
      error: (e: unknown) => {
        const error = leerErrorApi(e, 'No se pudo comprobar si puedes ver las cifras. Inténtalo de nuevo.');
        if (error.sinPermiso) { this.soloAccesos(); return; }
        this.modo.set('sin-comprobar');
        this.errorAcceso.set(error);
      },
    });
  }

  private entrarConCifras(): void {
    this.modo.set('cifras');
    this.historial.opcionesDeFiltro().subscribe({
      next: o => this.opciones.set(o ?? null),
      error: () => this.opciones.set(null),
    });
    this.cargar();
  }

  /** Sin permiso de cifras: se corta lo que estuviera en camino y se olvida lo que hubiera llegado. */
  private soloAccesos(): void {
    ++this.turno;
    this.consultaTablero?.unsubscribe();
    this.consultaResumen?.unsubscribe();
    this.consultaSinEjecutar?.unsubscribe();
    this.tablero.set(null);
    this.resumen.set(null);
    this.sinEjecutar.set(null);
    this.opciones.set(null);
    this.cargando.set(false);
    this.cargandoResumen.set(false);
    this.error.set(null);
    this.errorResumen.set(null);
    this.modo.set('accesos');
  }

  // ── Filtros ───────────────────────────────────────────────────────────────────────────────────

  usarRango(id: RangoRapido): void {
    const r = rangoRapido(id);
    this.atajoElegido.set(id);
    this.desde.set(r.desde);
    this.hasta.set(r.hasta);
    this.cargar();
  }

  ponerDesde(valor: string): void { this.desde.set(valor); this.cargar(); }
  ponerHasta(valor: string): void { this.hasta.set(valor); this.cargar(); }

  elegirPersona(p: ResultadoBusqueda): void {
    this.persona.set({ documento: p.numero_documento, nombre: p.nombre });
    this.cargar();
  }

  quitarPersona(): void {
    this.persona.set(null);
    this.cargar();
  }

  ponerAutorizador(valor: string): void {
    this.poner('autorizado_por', valor, valor);
  }

  /** Una barra tocada en una gráfica filtra todo el tablero por esa categoría. */
  filtrarPor(clave: ClaveFiltro, seleccion: SeleccionGrafica): void {
    this.poner(clave, seleccion.clave, seleccion.nombre);
  }

  quitarFiltro(clave: ClaveFiltro): void {
    this.puestos.update(lista => lista.filter(f => f.clave !== clave));
    this.cargar();
  }

  limpiarFiltros(): void {
    this.persona.set(null);
    this.puestos.set([]);
    this.usarRango('mes');
  }

  /** Una alerta lleva a donde se resuelve, con su filtro puesto. */
  abrirAlerta(a: AlertaInicio): void {
    if (!a.destino?.ruta) return;
    const ruta = ALIAS_RUTAS[a.destino.ruta] ?? a.destino.ruta;
    void this.router.navigate([ruta], { queryParams: limpiarParams(a.destino.filtros ?? {}) });
  }

  // ── Consulta ──────────────────────────────────────────────────────────────────────────────────

  cargar(): void {
    if (!this.conCifras() || this.errorRango()) return;
    const turno = ++this.turno;
    const filtros = this.filtrosTablero();

    this.consultaTablero?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.consultaTablero = this.informes.tablero(filtros).subscribe({
      next: t => {
        if (turno !== this.turno) return;
        this.cargando.set(false);
        if (!t?.kpis) {
          this.tablero.set(null);
          this.error.set(leerErrorApi(null, 'El servidor respondió sin las cifras del tablero. Inténtalo de nuevo.'));
          return;
        }
        this.tablero.set(t);
      },
      error: (e: unknown) => {
        if (turno !== this.turno) return;
        const error = leerErrorApi(e, 'No se pudo cargar el tablero. Inténtalo de nuevo.');
        // El servidor no deja ver las cifras a quien entra: solo accesos, sin mensaje de error.
        if (error.sinPermiso) { this.soloAccesos(); return; }
        this.cargando.set(false);
        this.tablero.set(null);
        this.error.set(error);
      },
    });

    this.consultaResumen?.unsubscribe();
    this.cargandoResumen.set(true);
    this.errorResumen.set(null);
    this.consultaResumen = this.inicioApi.resumen(this.filtrosResumen()).subscribe({
      next: r => {
        if (turno !== this.turno) return;
        this.cargandoResumen.set(false);
        this.resumen.set(r);
      },
      error: (e: unknown) => {
        if (turno !== this.turno) return;
        const error = leerErrorApi(e, 'No se pudo cargar lo pendiente. Inténtalo de nuevo.');
        if (error.sinPermiso) { this.soloAccesos(); return; }
        this.cargandoResumen.set(false);
        this.resumen.set(null);
        this.errorResumen.set(error);
      },
    });

    // Control de bonos entregados sin marcar (pedido de Nathalia): TODOS los que siguen sin ejecutar,
    // sin importar la fecha, con la persona, el punto y el usuario puestos. Es un extra: si el servidor no
    // lo tiene o no deja verlo (solo administra), no se pinta y el resto sigue igual.
    this.consultaSinEjecutar?.unsubscribe();
    this.consultaSinEjecutar = this.informes.sinEjecutar({
      documento: this.persona()?.documento ?? null,
      autorizado_por: this.valor('autorizado_por'),
      sede: this.valor('sede'),
      tipo_operacion: this.valor('tipo_operacion'),
    }, 0, 1).subscribe({
      next: s => { if (turno === this.turno) this.sinEjecutar.set(s?.resumen ? s : null); },
      error: () => { if (turno === this.turno) this.sinEjecutar.set(null); },
    });
  }

  // ── Textos ────────────────────────────────────────────────────────────────────────────────────

  autorizaciones(n: number | null | undefined): string {
    const c = Number(n) || 0;
    return c === 1 ? '1 autorización' : `${conMiles(c) || '0'} autorizaciones`;
  }

  nivelDe(a: AlertaInicio): string {
    return nivel(a.nivel);
  }

  iconoDe(a: AlertaInicio): string {
    switch (nivel(a.nivel)) {
      case 'ALTA': return 'error';
      case 'MEDIA': return 'warning';
      default: return 'info';
    }
  }

  // ── Internos ──────────────────────────────────────────────────────────────────────────────────

  private poner(clave: ClaveFiltro, valor: string, nombre: string): void {
    const limpio = (valor ?? '').trim();
    this.puestos.update(lista => {
      const sin = lista.filter(f => f.clave !== clave);
      if (!limpio) return sin;
      const legible = clave === 'tipo_operacion' ? etiquetaTipo(limpio) : clave === 'sede' ? etiquetaSede(nombre || limpio) : (nombre || limpio);
      return [...sin, { clave, valor: limpio, texto: `${ETIQUETA_FILTRO[clave]}: ${legible}` }];
    });
    this.cargar();
  }

  private valor(clave: ClaveFiltro): string | null {
    return this.puestos().find(f => f.clave === clave)?.valor ?? null;
  }

  private filtrosTablero(): FiltrosTablero & { autorizado_por?: string | null } {
    return {
      desde: esDia(this.desde()) ? this.desde() : null,
      hasta: esDia(this.hasta()) ? this.hasta() : null,
      documento: this.persona()?.documento ?? null,
      tipo_operacion: this.valor('tipo_operacion'),
      temporal: this.valor('temporal'),
      sede: this.valor('sede'),
      autorizado_por: this.valor('autorizado_por'),
    };
  }

  private filtrosResumen(): FiltrosInicio {
    return {
      desde: esDia(this.desde()) ? this.desde() : null,
      hasta: esDia(this.hasta()) ? this.hasta() : null,
      documento: this.persona()?.documento ?? null,
      autorizado_por: this.valor('autorizado_por'),
    };
  }

  /** Los filtros del tablero en la forma que lee el historial (`?desde=…&documento=…`). */
  paramsHistorial(): Params {
    const f = this.filtrosTablero();
    return limpiarParams({
      desde: f.desde ?? null,
      hasta: f.hasta ?? null,
      documento: f.documento ?? null,
      tipo_operacion: typeof f.tipo_operacion === 'string' ? f.tipo_operacion : null,
      sede: f.sede ?? null,
      temporal: f.temporal ?? null,
      autorizado_por: f.autorizado_por ?? null,
    });
  }

  private grafica(armar: (t: TableroTesoreria) => Grafica): Grafica {
    const t = this.tablero();
    return t ? armar(t) : GRAFICA_VACIA;
  }
}

function nivel(n: string | null | undefined): string {
  const v = String(n ?? '').toUpperCase();
  return v === 'ALTA' || v === 'MEDIA' ? v : 'INFO';
}

function agrupar(accesos: Acceso[]): GrupoDeAccesos[] {
  const grupos: GrupoDeAccesos[] = [];
  for (const a of accesos) {
    const g = grupos.find(x => x.grupo === a.grupo);
    if (g) g.accesos.push(a);
    else grupos.push({ grupo: a.grupo, accesos: [a] });
  }
  return grupos;
}

function limpiarParams(p: Record<string, string | number | null | undefined>): Params {
  const salida: Params = {};
  for (const [k, v] of Object.entries(p)) {
    if (v !== null && v !== undefined && String(v).trim() !== '') salida[k] = v;
  }
  return salida;
}

/** `2026-11-12` → «jueves 12 de noviembre de 2026». */
export function textoDeHoy(dia: string): string {
  const [a, m, d] = dia.split('-').map(Number);
  if (!a || !m || !d) return '';
  const semana = DIAS_SEMANA[new Date(Date.UTC(a, m - 1, d)).getUTCDay()];
  return `${semana} ${d} de ${MESES[m - 1]} de ${a}`;
}
