import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NgxEchartsDirective } from 'ngx-echarts';
import type { EChartsOption } from 'echarts';
import { Subscription, forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { provideEchartsTema } from '@/app/shared/utils/echarts-tema';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { MESES } from '../../core/fincore.models';
import { fechaCorta, hoyIso } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';
import { CargarFechas } from './cargar-fechas';
import { DiaCivicoPanel } from './dia-civico';
import { Recordatorios } from './recordatorios';
import { TareaDetalle, VistaDetalle } from './tarea-detalle';
import {
  ColumnaKanban, DIAS_CORTOS, DiaCivico, DiasCivicosVista, ESTADOS_TAREA, Festivo, Instancia, Metricas, Obligacion, ROLES, SEMAFORO_TXT, Semaforo, Tarea, VistaCalendario,
  arregloSinFecha, chipEstadoInstancia, civicosDelAnio, chipEstadoTarea, columnaDe, deIso, diaSemana, diasEntre, esFinDeSemana, exigeEvidencia, fechaDia,
  Identidad, fechaLarga, iconoEstadoTarea, identidadActual, pasoTarea, relativo, sumarDias, textoAutoridad, textoEstadoInstancia, textoEstadoTarea, textoRol,
} from './calendario-util';

type VistaCal = 'mes' | 'lista' | 'tareas' | 'midia' | 'metricas' | 'recordatorios';

/** GET /estado → usuario. */
interface UsuarioFincore {
  ref: string | null;
  nombre: string | null;
  roles: string[];
  es_admin: boolean;
  ve_todo_el_grupo?: boolean;
}
type Horizonte = 'ventana' | 'mes' | 'anio' | 'sinfecha';

interface Celda {
  iso: string;
  dia: number;
  delMes: boolean;
  finde: boolean;
  festivo: string | null;
  civico: DiaCivico | null;
  hoy: boolean;
  obligaciones: Instancia[];
  tareas: number;
  peor: Semaforo | null;
}

interface SinFechaGrupo {
  codigo: string;
  nombre: string;
  autoridad: string;
  instancias: number;
  motivo: string;
  arreglo: ReturnType<typeof arregloSinFecha>;
}

const VISTAS: { id: VistaCal; texto: string; icono: string }[] = [
  { id: 'mes', texto: 'Mes', icono: 'calendar_month' },
  { id: 'lista', texto: 'Lista', icono: 'view_list' },
  { id: 'tareas', texto: 'Tareas', icono: 'view_kanban' },
  { id: 'midia', texto: 'Mi día', icono: 'today' },
  { id: 'metricas', texto: 'Métricas', icono: 'insights' },
  { id: 'recordatorios', texto: 'Recordatorios', icono: 'notifications_active' },
];

const ORDEN_SEM: Record<Semaforo, number> = { ROJO: 3, AMBAR: 2, VERDE: 1, GRIS: 0 };
const CUMPLIDAS = ['PRESENTADA', 'PAGADA', 'CUMPLIDA', 'NO_APLICA'];
const CLAVE_VISTA = 'fincore.calendario.vista';
const CLAVE_ROLES = 'fincore.calendario.misRoles';
const POR_COLUMNA = 40;

const COLOR_ESTADO_INST: Record<string, string> = {
  SIN_FECHA: '#94A3B8', PENDIENTE: '#3B82F6', EN_PROCESO: '#8B5CF6', PRESENTADA: '#10B981', PAGADA: '#059669', CUMPLIDA: '#047857',
  VENCIDA: '#EF4444', NO_APLICA: '#CBD5E1',
};

/**
 * Calendario de obligaciones y tareas [§11]: el año de la empresa en seis vistas (mes, lista,
 * tablero de tareas, «mi día», métricas y recordatorios) con el mismo semáforo en todas. Las obligaciones sin
 * fecha se muestran aparte con el motivo que da el servidor y el arreglo (cargar la tabla oficial
 * o validar el parámetro). El detalle de tarea y la carga de tablas son paneles de la pantalla.
 */
@Component({
  selector: 'app-fin-calendario',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, NgxEchartsDirective, TareaDetalle, CargarFechas, DiaCivicoPanel, Recordatorios],
  providers: [provideEchartsTema()],
  templateUrl: './calendario.html',
  styleUrls: ['../../styles/fin-comun.css', './semaforo.css', './calendario.css'],
  host: { '(document:keydown)': 'tecla($event)' },
})
export class Calendario {
  private api = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly vistas = VISTAS;
  readonly dias = DIAS_CORTOS;
  readonly roles = ROLES;
  readonly columnasKanban = ESTADOS_TAREA;
  readonly semaforoTxt = SEMAFORO_TXT;
  readonly semaforos: Semaforo[] = ['ROJO', 'AMBAR', 'VERDE', 'GRIS'];
  readonly leyenda: Record<Semaforo, string> = { ROJO: '≤ 2 días o vencida', AMBAR: '≤ 10 días', VERDE: 'A tiempo', GRIS: 'Sin fecha' };
  /** Usuario según el servidor (GET /estado → usuario); mientras llega, lo que dice el JWT de la sesión. */
  readonly usuario = signal<UsuarioFincore | null>(null);
  private readonly jwt = identidadActual();
  readonly identidad = computed<Identidad>(() => {
    const u = this.usuario();
    return u?.ref ? { ref: u.ref, nombre: u.nombre || this.jwt.nombre } : this.jwt;
  });
  /** Cargar tablas de vencimientos es solo de administradores; mientras no se sepa, los botones no aparecen (de todos modos decide el servidor). */
  readonly puedeCargar = computed(() => this.usuario()?.es_admin ?? false);
  readonly motivoNoCarga = 'Solo un administrador de Contabilidad puede cargar tablas de vencimientos o plazos extraordinarios';

  readonly textoRol = textoRol;
  readonly textoAutoridad = textoAutoridad;
  readonly textoEstadoInstancia = textoEstadoInstancia;
  readonly chipEstadoInstancia = chipEstadoInstancia;
  readonly textoEstadoTarea = textoEstadoTarea;
  readonly chipEstadoTarea = chipEstadoTarea;
  readonly iconoEstadoTarea = iconoEstadoTarea;
  readonly pasoTarea = pasoTarea;
  readonly fechaDia = fechaDia;
  readonly fechaCorta = fechaCorta;
  readonly exigeEvidencia = exigeEvidencia;

  // ── Estado de la pantalla ──────────────────────────────────────────────────
  readonly vista = signal<VistaCal>('mes');
  readonly anio = computed(() => this.ctx.anio());
  readonly mes = computed(() => Math.min(this.ctx.periodo(), 12));
  readonly tituloMes = computed(() => `${MESES[this.mes() - 1]} ${this.anio()}`);

  readonly datos = signal<VistaCalendario | null>(null);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly obligaciones = signal<Obligacion[]>([]);
  readonly festivos = signal<Map<string, string>>(new Map());
  private aniosFestivos = new Set<number>();
  /**
   * Días cívicos por año, APARTE de `festivos`: esa señal decide qué es hábil y el día cívico no es festivo
   * (el sector privado trabaja). Solo rotula la pantalla y avisa al cargar fechas.
   */
  private readonly civicosPorAnio = signal<Map<number, [string, DiaCivico][]>>(new Map());
  readonly civicos = computed(() => new Map([...this.civicosPorAnio().values()].flat()));
  private aniosCivicos = new Set<number>();
  readonly panelCivico = signal(false);
  readonly cargandoNormativa = signal(false);
  /** Sube con cada recarga: la vista de recordatorios la sigue para pedir de nuevo. */
  readonly recargas = signal(0);
  readonly generando = signal(false);
  readonly descargando = signal(false);

  readonly metricas = signal<Metricas | null>(null);
  readonly cargandoMetricas = signal(false);
  private anioMetricas: number | null = null;

  readonly tareasMiDia = signal<Tarea[] | null>(null);
  readonly cargandoMiDia = signal(false);

  // Filtros
  readonly texto = signal('');
  readonly autoridad = signal('');
  readonly semFiltro = signal<Semaforo | ''>('');
  readonly ocultarCumplidas = signal(false);
  readonly verSinFecha = signal(true);
  readonly horizonte = signal<Horizonte>('ventana');
  readonly rolFiltro = signal('');
  readonly obligacionFiltro = signal('');
  readonly soloMias = signal(false);
  readonly limites = signal<Record<string, number>>({});
  readonly misRoles = signal<string[]>(leerRoles());
  readonly verEquipo = signal(false);

  readonly diaSel = signal<string | null>(null);
  readonly detalle = signal<VistaDetalle | null>(null);
  readonly cargaFechas = signal<{ obligacion: string | null } | null>(null);
  readonly ocupada = signal<string | null>(null);

  // ── Derivados ──────────────────────────────────────────────────────────────
  readonly hoy = computed(() => this.datos()?.hoy ?? hoyIso());
  readonly instancias = computed(() => this.datos()?.instancias ?? []);
  readonly tareas = computed(() => this.datos()?.tareas ?? []);
  /**
   * Tareas de obligaciones SIN FECHA del año (el servidor ya no las incluye al pedir por rango): se piden
   * sin rango solo cuando hacen falta (tablero «Sin fecha» o detalle de una obligación sin fecha).
   */
  private readonly sinFechaCrudas = signal<Tarea[] | null>(null);
  readonly tareasSinFecha = computed<Tarea[] | null>(() => {
    const crudas = this.sinFechaCrudas();
    if (!crudas) return null;
    const delAnio = new Set(this.instancias().filter(i => !i.vencimiento).map(i => i.id));
    return crudas.filter(t => !t.instance_id || delAnio.has(t.instance_id));
  });
  readonly cargandoSinFecha = signal(false);
  private peticionSinFecha?: Subscription;
  /** Tareas de la obligación pedida por ?instancia= (llegan aparte: pueden estar fuera del rango cargado). */
  private readonly tareasInstancia = signal<Tarea[]>([]);
  /** Obligación pedida por ?instancia= que se abre en cuanto el año cargado la trae. */
  private readonly instanciaPedida = signal<string | null>(null);
  /** Todas las tareas conocidas del año (con y sin fecha, y las de la obligación pedida), para el detalle. */
  readonly todasLasTareas = computed(() => {
    const base = [...this.tareas(), ...(this.tareasSinFecha() ?? [])];
    const extra = this.tareasInstancia();
    if (!extra.length) return base;
    const ids = new Set(base.map(t => t.id));
    return [...base, ...extra.filter(t => !ids.has(t.id))];
  });
  readonly vacio = computed(() => !!this.datos() && this.instancias().length === 0);
  readonly obligacionesPorCodigo = computed(() => new Map(this.obligaciones().map(o => [o.codigo, o])));
  readonly autoridades = computed(() => [...new Set(this.instancias().map(i => i.autoridad))].sort());
  readonly obligacionesConTareas = computed(() => {
    const cods = new Set(this.todasLasTareas().map(t => t.obligacion).filter((c): c is string => !!c));
    return this.obligaciones().filter(o => cods.has(o.codigo));
  });
  /** Tareas por instancia (para «hechas / total» en la lista). */
  readonly avancePorInstancia = computed(() => {
    const m = new Map<string, { hechas: number; total: number }>();
    for (const t of this.tareas()) {
      if (!t.instance_id) continue;
      const a = m.get(t.instance_id) ?? { hechas: 0, total: 0 };
      a.total++;
      if (t.estado === 'HECHA') a.hechas++;
      m.set(t.instance_id, a);
    }
    return m;
  });

  readonly resumen = computed(() => {
    const hoy = this.hoy();
    const ins = this.instancias().filter(i => i.anio === this.anio() || (i.vencimiento ?? '').startsWith(String(this.anio())));
    return {
      rojo: ins.filter(i => i.semaforo === 'ROJO').length,
      ambar: ins.filter(i => i.semaforo === 'AMBAR').length,
      sinFecha: ins.filter(i => !i.vencimiento).length,
      cumplidas: ins.filter(i => CUMPLIDAS.includes(i.estado)).length,
      proximas: ins.filter(i => i.vencimiento && i.vencimiento >= hoy && diasEntre(hoy, i.vencimiento) <= 30 && !CUMPLIDAS.includes(i.estado)).length,
      total: ins.length,
    };
  });

  /** Filtro común de Mes y Lista (texto, autoridad, semáforo, cumplidas). */
  readonly filtradas = computed(() => {
    const q = normal(this.texto());
    const aut = this.autoridad(), sem = this.semFiltro(), ocultar = this.ocultarCumplidas();
    return this.instancias().filter(i =>
      (!q || normal(`${i.nombre} ${i.obligacion} ${i.etiqueta} ${i.formulario ?? ''}`).includes(q))
      && (!aut || i.autoridad === aut) && (!sem || i.semaforo === sem) && (!ocultar || !CUMPLIDAS.includes(i.estado)));
  });
  readonly filtrosActivos = computed(() => [this.texto().trim(), this.autoridad(), this.semFiltro(), this.ocultarCumplidas()].filter(Boolean).length);

  readonly porDia = computed(() => {
    const m = new Map<string, Instancia[]>();
    for (const i of this.filtradas()) if (i.vencimiento) m.set(i.vencimiento, [...(m.get(i.vencimiento) ?? []), i]);
    return m;
  });
  readonly tareasPorDia = computed(() => {
    const m = new Map<string, Tarea[]>();
    for (const t of this.tareas()) if (t.vence && t.estado !== 'CANCELADA') m.set(t.vence, [...(m.get(t.vence) ?? []), t]);
    return m;
  });

  readonly semanas = computed<Celda[][]>(() => {
    const a = this.anio(), mes = this.mes();
    const primero = `${a}-${String(mes).padStart(2, '0')}-01`;
    const inicio = sumarDias(primero, -diaSemana(primero));
    const diasMes = new Date(a, mes, 0).getDate();
    const n = Math.ceil((diaSemana(primero) + diasMes) / 7) * 7;
    const hoy = this.hoy(), fest = this.festivos(), civ = this.civicos(), porDia = this.porDia(), tareas = this.tareasPorDia();
    const celdas: Celda[] = [];
    for (let k = 0; k < n; k++) {
      const iso = sumarDias(inicio, k);
      const obls = porDia.get(iso) ?? [];
      celdas.push({
        iso, dia: deIso(iso).getDate(), delMes: deIso(iso).getMonth() === mes - 1, finde: esFinDeSemana(iso), festivo: fest.get(iso) ?? null, civico: civ.get(iso) ?? null,
        hoy: iso === hoy, obligaciones: obls, tareas: (tareas.get(iso) ?? []).filter(t => t.estado !== 'HECHA').length,
        peor: obls.length ? obls.map(o => o.semaforo).sort((x, y) => ORDEN_SEM[y] - ORDEN_SEM[x])[0] : null,
      });
    }
    const out: Celda[][] = [];
    for (let k = 0; k < celdas.length; k += 7) out.push(celdas.slice(k, k + 7));
    return out;
  });

  /** Agenda del lado del mes: el día elegido, o todo el mes si no hay día elegido. */
  readonly agenda = computed(() => {
    const d = this.diaSel();
    if (d) {
      return {
        titulo: fechaLarga(d, true), festivo: this.festivos().get(d) ?? null, civico: this.civicos().get(d) ?? null, dia: d,
        obligaciones: this.porDia().get(d) ?? [],
        tareas: [...(this.tareasPorDia().get(d) ?? [])].sort((a, b) => a.orden - b.orden),
      };
    }
    const pref = `${this.anio()}-${String(this.mes()).padStart(2, '0')}`;
    return {
      titulo: `Todo ${this.tituloMes().toLowerCase()}`, festivo: null, civico: null as DiaCivico | null, dia: null,
      obligaciones: this.filtradas().filter(i => (i.vencimiento ?? '').startsWith(pref)),
      tareas: [] as Tarea[],
    };
  });

  readonly lista = computed(() => {
    const grupos = new Map<string, Instancia[]>();
    for (const i of this.filtradas()) {
      if (!i.vencimiento) continue;
      const k = i.vencimiento.substring(0, 7);
      grupos.set(k, [...(grupos.get(k) ?? []), i]);
    }
    return [...grupos.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, filas]) => {
      const [a, m] = k.split('-').map(Number);
      return { clave: k, titulo: `${MESES[m - 1]} ${a}`, actual: k === this.hoy().substring(0, 7), filas };
    });
  });
  readonly sinFechaFiltradas = computed(() => this.filtradas().filter(i => !i.vencimiento));

  readonly sinFecha = computed<SinFechaGrupo[]>(() => {
    const m = new Map<string, SinFechaGrupo>();
    for (const i of this.instancias()) {
      if (i.vencimiento || i.anio !== this.anio()) continue;
      const g = m.get(i.obligacion) ?? { codigo: i.obligacion, nombre: i.nombre, autoridad: i.autoridad, instancias: 0, motivo: i.motivo_fecha ?? '', arreglo: arregloSinFecha(i.motivo_fecha) };
      g.instancias++;
      m.set(i.obligacion, g);
    }
    return [...m.values()].sort((a, b) => a.nombre.localeCompare(b.nombre));
  });
  readonly sinFechaInstancias = computed(() => this.sinFecha().reduce((s, g) => s + g.instancias, 0));
  readonly sinFechaCodigos = computed(() => this.sinFecha().map(g => g.codigo));

  // ── Tablero de tareas ──────────────────────────────────────────────────────
  readonly tareasFiltradas = computed(() => {
    const hoy = this.hoy(), h = this.horizonte(), q = normal(this.texto());
    const rol = this.rolFiltro(), obl = this.obligacionFiltro(), mias = this.soloMias(), yo = this.identidad().ref;
    const pref = `${this.anio()}-${String(this.mes()).padStart(2, '0')}`;
    const desde = sumarDias(hoy, -30), hasta = sumarDias(hoy, 30);
    const fuente = h === 'sinfecha' ? this.tareasSinFecha() ?? [] : this.tareas();
    return fuente.filter(t => {
      if (h === 'sinfecha' && t.vence) return false;
      if (h !== 'sinfecha' && !t.vence) return false;
      if (h === 'mes' && !t.vence!.startsWith(pref)) return false;
      if (h === 'ventana' && !((t.vence! >= desde && t.vence! <= hasta) || (t.estado !== 'HECHA' && t.vence! < hoy))) return false;
      if (rol && t.rol !== rol) return false;
      if (obl && t.obligacion !== obl) return false;
      if (mias && t.asignado_ref !== yo) return false;
      if (q && !normal(`${t.nombre} ${t.etiqueta ?? ''} ${t.asignado_nombre ?? ''}`).includes(q)) return false;
      return true;
    });
  });

  readonly kanban = computed(() => {
    const hoy = this.hoy();
    const cols: Record<ColumnaKanban, Tarea[]> = { PENDIENTE: [], EN_CURSO: [], VENCIDA: [], HECHA: [] };
    for (const t of this.tareasFiltradas()) {
      const c = columnaDe(t, hoy);
      if (c) cols[c].push(t);
    }
    const porVence = (a: Tarea, b: Tarea) => (a.vence ?? '9999').localeCompare(b.vence ?? '9999') || a.orden - b.orden;
    cols.PENDIENTE.sort(porVence);
    cols.EN_CURSO.sort(porVence);
    cols.VENCIDA.sort(porVence);
    cols.HECHA.sort((a, b) => (b.completada_en ?? b.vence ?? '').localeCompare(a.completada_en ?? a.vence ?? ''));
    return cols;
  });

  // ── Mi día ─────────────────────────────────────────────────────────────────
  /** Hoy + los próximos 5 días hábiles (sin fines de semana ni festivos). */
  readonly limiteMiDia = computed(() => {
    let d = this.hoy(), n = 0;
    const fest = this.festivos();
    while (n < 5) {
      d = sumarDias(d, 1);
      if (!esFinDeSemana(d) && !fest.has(d)) n++;
    }
    return d;
  });

  readonly miDia = computed(() => {
    const ts = this.tareasMiDia();
    if (!ts) return null;
    const hoy = this.hoy(), limite = this.limiteMiDia(), yo = this.identidad().ref, roles = this.misRoles(), equipo = this.verEquipo();
    const mias = ts.filter(t => t.vence && t.estado !== 'HECHA' && t.estado !== 'CANCELADA'
      && (equipo || t.asignado_ref === yo || (!t.asignado_ref && !!t.rol && roles.includes(t.rol))));
    const atrasadas = mias.filter(t => t.vence! < hoy).sort((a, b) => a.vence!.localeCompare(b.vence!));
    const dias: { iso: string; titulo: string; esHoy: boolean; festivo: string | null; civico: DiaCivico | null; tareas: Tarea[]; obligaciones: Instancia[] }[] = [];
    for (let d = hoy; d <= limite; d = sumarDias(d, 1)) {
      const tareas = mias.filter(t => t.vence === d).sort((a, b) => a.orden - b.orden);
      const obligaciones = this.instancias().filter(i => i.vencimiento === d && !CUMPLIDAS.includes(i.estado));
      const finde = esFinDeSemana(d) || this.festivos().has(d);
      if (finde && !tareas.length && !obligaciones.length && d !== hoy) continue;
      dias.push({ iso: d, titulo: d === hoy ? 'Hoy' : relativo(d, hoy) === 'mañana' ? 'Mañana' : capital(fechaLarga(d)), esHoy: d === hoy,
        festivo: this.festivos().get(d) ?? null, civico: this.civicos().get(d) ?? null, tareas, obligaciones });
    }
    const total = atrasadas.length + dias.reduce((s, x) => s + x.tareas.length, 0);
    return { atrasadas, dias, total };
  });

  // ── Métricas ───────────────────────────────────────────────────────────────
  readonly kpisMetricas = computed(() => {
    const m = this.metricas();
    if (!m) return null;
    const pres = Number(m.a_tiempo?.presentadas ?? 0), at = Number(m.a_tiempo?.a_tiempo ?? 0);
    return {
      pctATiempo: pres ? Math.round((at / pres) * 1000) / 10 : null,
      presentadas: pres,
      aTiempo: at,
      anticipacion: m.a_tiempo?.dias_anticipacion === null || m.a_tiempo?.dias_anticipacion === undefined ? null : Math.round(Number(m.a_tiempo.dias_anticipacion) * 10) / 10,
      vencidas: m.tareas_vencidas !== undefined && m.tareas_vencidas !== null ? Number(m.tareas_vencidas)
        : this.cargaPorRol().reduce((s, r) => s + r.vencidas, 0),
      sinFecha: (m.sin_fecha ?? []).reduce((s, x) => s + Number(x.instancias ?? 0), 0),
      obligacionesSinFecha: (m.sin_fecha ?? []).length,
      abiertas: this.cargaPorRol().reduce((s, r) => s + r.n, 0),
    };
  });

  readonly graficaEstados = computed<EChartsOption | null>(() => {
    const m = this.metricas();
    if (!m?.por_estado?.length) return null;
    return {
      tooltip: { trigger: 'item', formatter: '{b}: {c} ({d} %)' },
      legend: { bottom: 0, left: 'center', itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 11.5 } },
      series: [{
        type: 'pie', radius: ['48%', '72%'], center: ['50%', '44%'], avoidLabelOverlap: true, label: { show: false },
        data: m.por_estado.map(e => ({ name: textoEstadoInstancia(e.estado), value: Number(e.n), itemStyle: { color: COLOR_ESTADO_INST[e.estado] ?? '#94A3B8' } })),
      }],
    };
  });

  /**
   * Tareas abiertas del año por rol con las vencidas por fecha: las calcula el servidor (métricas); si el
   * campo no llegara, se arma con las tareas cargadas como respaldo.
   */
  readonly cargaPorRol = computed(() => {
    const srv = this.metricas()?.carga_por_rol;
    if (srv) return srv.map(r => ({ rol: r.rol, n: Number(r.n ?? 0), vencidas: Number(r.vencidas ?? 0) }));
    const hoy = this.hoy();
    const m = new Map<string, { rol: string | null; n: number; vencidas: number }>();
    for (const t of this.tareas()) {
      const c = columnaDe(t, hoy);
      if (!c || c === 'HECHA' || !t.vence) continue;
      const k = t.rol ?? '';
      const r = m.get(k) ?? { rol: t.rol, n: 0, vencidas: 0 };
      r.n++;
      if (c === 'VENCIDA') r.vencidas++;
      m.set(k, r);
    }
    return [...m.values()].sort((a, b) => b.n - a.n);
  });

  readonly graficaRoles = computed<EChartsOption | null>(() => {
    const filas = this.cargaPorRol().slice().reverse();
    if (!filas.length) return null;
    return {
      grid: { left: 4, right: 16, top: 28, bottom: 4, containLabel: true },
      legend: { top: 0, left: 0, itemWidth: 12, itemHeight: 8, textStyle: { fontSize: 11.5 } },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      xAxis: { type: 'value', minInterval: 1, splitLine: { lineStyle: { type: 'dashed', opacity: 0.5 } } },
      yAxis: { type: 'category', data: filas.map(f => textoRol(f.rol)), axisTick: { show: false } },
      series: [
        { name: 'Al día', type: 'bar', stack: 'r', barMaxWidth: 20, itemStyle: { color: '#3B82F6' }, data: filas.map(f => Number(f.n) - Number(f.vencidas ?? 0)) },
        { name: 'Vencidas', type: 'bar', stack: 'r', barMaxWidth: 20, itemStyle: { color: '#EF4444' }, data: filas.map(f => Number(f.vencidas ?? 0)) },
      ],
    };
  });

  private peticion?: Subscription;
  private peticionMiDia?: Subscription;
  /** Día a elegir cuando el cambio de mes lo pidió la propia pantalla (clic en un día de otro mes, «hoy»). */
  private diaTrasCambio: string | null = null;
  private empresaCargada: string | null = null;

  constructor() {
    // ?vista=…&tarea=… (enlaces desde Inicio, notificaciones…); también si llegan con la pantalla abierta.
    const inicial = (this.route.snapshot.queryParamMap.get('vista') ?? leer(CLAVE_VISTA)) as VistaCal | null;
    if (inicial && VISTAS.some(x => x.id === inicial)) this.vista.set(inicial);
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(qp => {
      const v = qp.get('vista') as VistaCal | null;
      if (v && VISTAS.some(x => x.id === v) && v !== this.vista()) this.vista.set(v);
      const t = qp.get('tarea');
      if (t) this.detalle.set({ tipo: 'tarea', id: t });
      // ?instancia=<id> (flujo de caja, «Mis pendientes»…): abre esa obligación con sus pasos.
      const i = qp.get('instancia');
      if (i && !t) this.pedirInstancia(i);
    });

    // La obligación pedida se abre cuando el año cargado la trae; si el año no la trae, se avisa.
    effect(() => {
      const id = this.instanciaPedida(), datos = this.datos(), cargando = this.cargando();
      if (!id || !datos || cargando) return;
      untracked(() => {
        const inst = this.instancias().find(x => x.id === id);
        if (inst) {
          this.instanciaPedida.set(null);
          if (!inst.vencimiento) this.asegurarSinFecha();
          this.detalle.set({ tipo: 'instancia', id });
        } else if (!this.buscandoInstancia) {
          this.instanciaPedida.set(null);
          void Swal.fire({ icon: 'info', title: 'Obligación no encontrada', text: 'El enlace apunta a una obligación que no está en el calendario de esta empresa.' });
        }
      });
    });

    // Empresa o año → recarga el año completo (instancias, tareas y festivos).
    effect(() => {
      const empresa = this.ctx.empresaId();
      const anio = this.anio();
      untracked(() => {
        if (!empresa) return;
        if (empresa !== this.empresaCargada) {
          // Otra empresa: nada de la anterior debe quedar a la vista mientras carga.
          if (this.empresaCargada !== null) this.detalle.set(null);
          this.empresaCargada = empresa;
          this.datos.set(null);
          this.metricas.set(null);
          this.tareasMiDia.set(null);
          this.peticionSinFecha?.unsubscribe();
          this.sinFechaCrudas.set(null);
          this.cargandoSinFecha.set(false);
        }
        this.anioMetricas = null;
        this.cargar(anio);
        // El tablero arranca en «±30 días» si el año es el actual; si no, en todo el año.
        this.horizonte.set(this.hoy().startsWith(String(anio)) ? 'ventana' : 'anio');
      });
    });
    // Mes → día elegido (el pedido al saltar de mes, u hoy si cae en el mes).
    effect(() => {
      const a = this.anio(), m = this.mes();
      untracked(() => {
        const hoy = this.hoy();
        this.diaSel.set(this.diaTrasCambio ?? (hoy.startsWith(`${a}-${String(m).padStart(2, '0')}`) ? hoy : null));
        this.diaTrasCambio = null;
      });
    });
    // Vistas con datos propios.
    effect(() => {
      const v = this.vista();
      const anio = this.anio();
      const empresa = this.ctx.empresaId();
      untracked(() => {
        if (!empresa) return;
        if (v === 'metricas' && this.anioMetricas !== anio) this.cargarMetricas(anio);
        if (v === 'midia') this.cargarMiDia();
      });
    });
    // El tablero «Sin fecha» necesita las tareas sin rango.
    effect(() => {
      if (this.vista() === 'tareas' && this.horizonte() === 'sinfecha' && this.datos()) untracked(() => this.asegurarSinFecha());
    });
    this.cargarUsuario();
    inject(DestroyRef).onDestroy(() => { this.peticion?.unsubscribe(); this.peticionMiDia?.unsubscribe(); this.peticionSinFecha?.unsubscribe(); });
  }

  // ── Carga ──────────────────────────────────────────────────────────────────
  private buscandoInstancia = false;

  /**
   * ?instancia=<id>: trae sus tareas (sirven aunque estén fuera del rango cargado), salta al año de la obligación
   * si hace falta y la abre en el detalle cuando la vista del año la trae.
   */
  private pedirInstancia(id: string): void {
    this.buscandoInstancia = true;
    this.instanciaPedida.set(id);
    this.api.tareas({ instancia: id }).pipe(catchError(() => of([]))).subscribe(ts => {
      const tareas = ts as unknown as Tarea[];
      this.tareasInstancia.set(tareas);
      // Año de la obligación: el de su vencimiento, o el de la etiqueta («Bimestre 4 (Jul–Ago) 2026»).
      const t = tareas[0] as (Tarea & { vencimiento?: string | null; etiqueta?: string | null }) | undefined;
      const anio = Number((t?.vencimiento ?? t?.vence ?? '').substring(0, 4)) || Number(/(\d{4})\D*$/.exec(t?.etiqueta ?? '')?.[1] ?? 0);
      this.buscandoInstancia = false;
      if (anio >= 2000 && anio <= 2100 && anio !== this.anio() && !this.instancias().some(x => x.id === id)) {
        // Otro año: el calendario lo recarga y el efecto abre la obligación al llegar.
        const mes = Number((t?.vencimiento ?? t?.vence ?? '').substring(5, 7)) || this.mes();
        this.ctx.irAPeriodo(anio, mes);
      } else {
        // Mismo año: se reevalúa con lo ya cargado (o al terminar la carga en curso).
        this.instanciaPedida.set(null);
        this.instanciaPedida.set(id);
      }
    });
  }

  /** Cierra el detalle y quita de la URL la tarea u obligación que lo abrió (así «atrás» no lo reabre). */
  cerrarDetalle(): void {
    this.detalle.set(null);
    const qp = this.route.snapshot.queryParamMap;
    if (qp.has('instancia') || qp.has('tarea')) {
      void this.router.navigate([], { relativeTo: this.route, queryParams: { instancia: null, tarea: null }, queryParamsHandling: 'merge', replaceUrl: true });
    }
  }

  cargar(anio = this.anio(), silencioso = false): void {
    this.peticion?.unsubscribe();
    if (silencioso && this.sinFechaCrudas()) this.cargarSinFecha();
    if (!silencioso) this.cargando.set(true);
    this.error.set(null);
    this.peticion = forkJoin({
      vista: this.api.calendarioVista(`${anio}-01-01`, `${anio}-12-31`),
      obligaciones: this.obligaciones().length ? of(this.obligaciones() as unknown as Record<string, any>[]) : this.api.obligaciones().pipe(catchError(() => of([]))),
    }).subscribe({
      next: r => {
        this.datos.set(r.vista as unknown as VistaCalendario);
        this.obligaciones.set(r.obligaciones as unknown as Obligacion[]);
        this.cargando.set(false);
        const h = this.hoy();
        this.asegurarFestivos([anio, Number(h.substring(0, 4)), Number(h.substring(0, 4)) + 1]);
        this.asegurarCivicos([anio, Number(h.substring(0, 4)), Number(h.substring(0, 4)) + 1]);
      },
      error: e => { this.error.set(mensajeError(e, 'No se pudo cargar el calendario')); this.cargando.set(false); },
    });
  }

  /** Pide al servidor solo las tareas sin fecha (sin_fecha=true). */
  asegurarSinFecha(): void {
    if (this.sinFechaCrudas() || this.cargandoSinFecha()) return;
    this.cargarSinFecha();
  }

  private cargarSinFecha(): void {
    this.peticionSinFecha?.unsubscribe();
    this.cargandoSinFecha.set(true);
    this.peticionSinFecha = this.api.tareas({ sin_fecha: true }).subscribe({
      next: ts => {
        this.sinFechaCrudas.set((ts as unknown as Tarea[]).filter(t => !t.vence));
        this.cargandoSinFecha.set(false);
      },
      error: e => { this.cargandoSinFecha.set(false); void Swal.fire({ icon: 'error', title: 'No se pudieron cargar las tareas sin fecha', text: mensajeError(e) }); },
    });
  }

  private cargarUsuario(): void {
    this.api.estado().subscribe({
      next: e => { const u = e?.['usuario']; if (u) this.usuario.set(u as UsuarioFincore); },
      error: () => { /* sin dato: se deja intentar y el servidor responde */ },
    });
  }

  private asegurarFestivos(anios: number[]): void {
    for (const a of new Set(anios)) {
      if (this.aniosFestivos.has(a)) continue;
      this.aniosFestivos.add(a);
      this.api.festivos(a).subscribe({
        next: fs => this.festivos.update(m => { const n = new Map(m); (fs as Festivo[]).forEach(f => n.set(f.fecha, f.nombre)); return n; }),
        error: () => this.aniosFestivos.delete(a),
      });
    }
  }

  asegurarCivicos(anios: number[]): void {
    for (const a of new Set(anios)) {
      if (this.aniosCivicos.has(a) || a < 2000 || a > 2100) continue;
      this.aniosCivicos.add(a);
      this.pedirCivicos(a);
    }
  }

  private pedirCivicos(anio: number): void {
    this.api.diasCivicos(anio).subscribe({
      next: v => this.civicosPorAnio.update(m => new Map(m).set(anio, civicosDelAnio(v as unknown as DiasCivicosVista))),
      error: () => this.aniosCivicos.delete(anio),
    });
  }

  /** Se confirmó o rechazó un día cívico: cambian los rótulos y, si se confirmó, los plazos. */
  cambioCivico(): void {
    this.aniosCivicos.forEach(a => this.pedirCivicos(a));
    this.recargar();
    this.ctx.avisarCambios();
  }

  abrirPanelCivico(): void {
    this.detalle.set(null);
    this.panelCivico.set(true);
  }

  /** Solo carga si la tabla por dígito del paquete normativo ya está firmada; si no, se muestra el 422 del servidor tal cual. */
  async cargarDesdeNormativa(): Promise<void> {
    const anio = this.anio();
    const r = await Swal.fire({
      icon: 'question',
      title: `Cargar desde normativa ${anio}`,
      text: 'Toma la tabla por dígito del NIT del paquete normativo (retención en la fuente e IVA bimestral) y recalcula todas las empresas. Solo funciona si la tabla DIAN de ese año ya está firmada.',
      showCancelButton: true,
      confirmButtonText: 'Cargar',
      cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.cargandoNormativa.set(true);
    this.api.fechasDesdeNormativa(anio).subscribe({
      next: res => {
        this.cargandoNormativa.set(false);
        this.recargar();
        this.ctx.avisarCambios();
        const total = Object.values(res).reduce((s: number, x) => s + Number(x?.fechas ?? 0), 0);
        void Swal.fire({ icon: 'success', title: `Normativa ${anio} cargada`, text: `Se cargaron ${total} fecha(s) y se recalculó el calendario.` });
      },
      error: e => {
        this.cargandoNormativa.set(false);
        void Swal.fire({ icon: e?.status === 422 ? 'warning' : 'error', title: 'No se cargó nada', text: mensajeError(e, 'No se pudo cargar desde la normativa') });
      },
    });
  }

  cargarMetricas(anio = this.anio()): void {
    this.cargandoMetricas.set(true);
    this.api.metricasCalendario(anio).subscribe({
      next: m => { this.metricas.set(m as unknown as Metricas); this.anioMetricas = anio; this.cargandoMetricas.set(false); },
      error: e => { this.cargandoMetricas.set(false); this.metricas.set(null); void Swal.fire({ icon: 'error', title: 'No se pudieron cargar las métricas', text: mensajeError(e) }); },
    });
  }

  /** Mi día: todas las tareas abiertas hasta el límite (incluidas las atrasadas de cualquier año). */
  cargarMiDia(): void {
    this.peticionMiDia?.unsubscribe();
    this.cargandoMiDia.set(true);
    const hasta = this.limiteMiDia();
    this.peticionMiDia = forkJoin({
      pendientes: this.api.tareas({ estado: 'PENDIENTE', hasta }),
      enCurso: this.api.tareas({ estado: 'EN_CURSO', hasta }),
      vencidas: this.api.tareas({ estado: 'VENCIDA' }),
    }).pipe(catchError(e => { void Swal.fire({ icon: 'error', title: 'No se pudo cargar «Mi día»', text: mensajeError(e) }); return of(null); }))
      .subscribe(r => {
        this.cargandoMiDia.set(false);
        if (!r) { this.tareasMiDia.set([]); return; }
        const todas = [...r.pendientes, ...r.enCurso, ...r.vencidas] as unknown as Tarea[];
        this.tareasMiDia.set([...new Map(todas.filter(t => t.vence).map(t => [t.id, t])).values()]);
      });
  }

  /** Tras un cambio (tarea completada, fechas cargadas…): recarga sin parpadeo lo que esté a la vista. */
  recargar(): void {
    this.cargar(this.anio(), true);
    this.recargas.update(n => n + 1);
    if (this.vista() === 'midia') this.cargarMiDia();
    if (this.vista() === 'metricas') this.cargarMetricas();
    else this.anioMetricas = null;
  }

  // ── Barra ──────────────────────────────────────────────────────────────────
  cambiarVista(v: VistaCal): void {
    this.vista.set(v);
    escribir(CLAVE_VISTA, v);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { vista: v, tarea: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  cambiarAnio(delta: number): void {
    this.ctx.irAPeriodo(this.anio() + delta, this.mes());
  }

  moverMes(delta: number): void {
    this.ctx.moverPeriodo(delta);
  }

  irAHoy(): void {
    const h = this.hoy();
    const a = Number(h.substring(0, 4)), m = Number(h.substring(5, 7));
    if (a === this.anio() && m === this.mes()) { this.diaSel.set(h); return; }
    this.diaTrasCambio = h;
    this.ctx.irAPeriodo(a, m);
  }

  async generar(): Promise<void> {
    const anio = this.anio();
    const r = await Swal.fire({
      icon: 'question',
      title: `${this.vacio() ? 'Generar' : 'Recalcular'} el calendario ${anio}`,
      html: `<p style="font-size:14px;margin:0">Crea las obligaciones que aplican a <b>${this.ctx.empresa()?.nombre_corto ?? 'la empresa'}</b> en ${anio} con su árbol de tareas.
             Si cambió una regla, una tabla o un parámetro, recalcula los vencimientos (las ya presentadas o pagadas no se tocan). Se puede repetir sin duplicar nada.</p>`,
      showCancelButton: true,
      confirmButtonText: this.vacio() ? 'Generar' : 'Recalcular',
      cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.generando.set(true);
    this.api.generarCalendario(anio).subscribe({
      next: res => {
        this.generando.set(false);
        this.recargar();
        this.ctx.avisarCambios();
        const n = (k: string) => Number(res[k] ?? 0);
        void Swal.fire({
          icon: n('sin_fecha') ? 'warning' : 'success',
          title: `Calendario ${anio} listo`,
          html: `<ul style="text-align:left;font-size:14px;line-height:1.7;margin:0;padding-left:20px">
                 <li><b>${n('creadas')}</b> obligación(es) nueva(s)</li><li><b>${n('recalculadas')}</b> recalculada(s)</li>
                 <li><b>${n('sin_fecha')}</b> sin fecha (falta la tabla o un parámetro)</li>
                 <li><b>${n('obligaciones_que_no_aplican')}</b> obligación(es) que no aplican a la empresa</li></ul>`,
        });
      },
      error: e => { this.generando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo generar', text: mensajeError(e) }); },
    });
  }

  descargarIcs(): void {
    const anio = this.anio();
    this.descargando.set(true);
    this.api.icsCalendario(anio).subscribe({
      next: b => {
        this.descargando.set(false);
        const url = URL.createObjectURL(b);
        const a = document.createElement('a');
        a.href = url;
        a.download = `obligaciones-${(this.ctx.empresa()?.codigo ?? 'empresa').toLowerCase()}-${anio}.ics`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        void Swal.fire({
          icon: 'success', title: 'Calendario descargado',
          html: '<p style="font-size:14px;margin:0;text-align:left">Impórtelo en <b>Google Calendar</b> (Configuración → Importar y exportar) o en <b>Outlook</b> (Agregar calendario → Cargar desde archivo). '
            + 'Trae los vencimientos con fecha; si se recalculan, descárguelo de nuevo.</p>',
        });
      },
      error: e => { this.descargando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo descargar', text: mensajeError(e) }); },
    });
  }

  /** Abre la carga de fechas (cierra el detalle: los dos a la vez se estorban y Esc cerraría ambos). */
  abrirCarga(obligacion: string | null = null): void {
    if (!this.puedeCargar()) { void Swal.fire({ icon: 'info', title: 'Cargar fechas', text: this.motivoNoCarga }); return; }
    this.detalle.set(null);
    this.cargaFechas.set({ obligacion });
  }

  /** El comprobante del pago se ve en el panel lateral del módulo (queda por debajo del detalle propio: este se cierra). */
  verComprobante(c: { id: string; numero: string | null }): void {
    this.detalle.set(null);
    this.panel.abrir({ tipo: 'comprobante', id: c.id, titulo: c.numero ?? 'Pago' });
  }

  /** El parámetro se ve en el panel lateral del módulo, que queda por debajo del detalle propio: este se cierra. */
  verParametro(clave: string): void {
    this.detalle.set(null);
    this.panel.abrir({ tipo: 'parametro', clave });
  }

  // ── Filtros ────────────────────────────────────────────────────────────────
  alternarSem(s: Semaforo): void {
    this.semFiltro.set(this.semFiltro() === s ? '' : s);
  }

  limpiarFiltros(): void {
    this.texto.set('');
    this.autoridad.set('');
    this.semFiltro.set('');
    this.ocultarCumplidas.set(false);
    this.rolFiltro.set('');
    this.obligacionFiltro.set('');
    this.soloMias.set(false);
  }

  alternarRol(rol: string): void {
    const r = this.misRoles().includes(rol) ? this.misRoles().filter(x => x !== rol) : [...this.misRoles(), rol];
    this.misRoles.set(r);
    escribir(CLAVE_ROLES, JSON.stringify(r));
  }

  masEnColumna(c: string): void {
    this.limites.update(l => ({ ...l, [c]: (l[c] ?? POR_COLUMNA) + POR_COLUMNA }));
  }

  limite(c: string): number {
    return this.limites()[c] ?? POR_COLUMNA;
  }

  // ── Detalle ────────────────────────────────────────────────────────────────
  abrirInstancia(i: Instancia): void {
    if (!i.vencimiento) this.asegurarSinFecha();
    this.detalle.set({ tipo: 'instancia', id: i.id });
  }

  abrirTarea(t: Tarea): void {
    this.detalle.set({ tipo: 'tarea', id: t.id });
  }

  elegirDia(c: Celda): void {
    if (c.delMes) { this.diaSel.set(this.diaSel() === c.iso ? null : c.iso); return; }
    this.diaTrasCambio = c.iso;
    this.ctx.irAPeriodo(Number(c.iso.substring(0, 4)), Number(c.iso.substring(5, 7)));
  }

  /** Acción rápida del tablero: iniciar, o completar si no exige evidencia (si la exige, abre el detalle). */
  rapida(t: Tarea, ev: Event): void {
    ev.stopPropagation();
    if (t.estado !== 'EN_CURSO') this.ejecutar(t, this.api.iniciarTarea(t.id));
    else if (exigeEvidencia(t)) this.abrirTarea(t);
    else this.ejecutar(t, this.api.completarTarea(t.id));
  }

  private ejecutar(t: Tarea, obs: ReturnType<FincoreApi['iniciarTarea']>): void {
    this.ocupada.set(t.id);
    obs.subscribe({
      next: () => { this.ocupada.set(null); this.recargar(); },
      error: e => { this.ocupada.set(null); void Swal.fire({ icon: 'error', title: 'No se pudo', text: mensajeError(e) }); },
    });
  }

  // ── Teclado ────────────────────────────────────────────────────────────────
  tecla(ev: KeyboardEvent): void {
    if (this.detalle() || this.cargaFechas() || this.panelCivico() || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const t = ev.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (this.vista() === 'mes' && ev.key === 'ArrowLeft') { ev.preventDefault(); this.moverMes(-1); }
    else if (this.vista() === 'mes' && ev.key === 'ArrowRight') { ev.preventDefault(); this.moverMes(1); }
    else if (ev.key === 't' || ev.key === 'T') { this.irAHoy(); }
    else if (ev.key >= '1' && ev.key <= String(VISTAS.length)) { this.cambiarVista(VISTAS[Number(ev.key) - 1].id); }
  }

  // ── Presentación ───────────────────────────────────────────────────────────
  relativo(iso: string | null): string { return relativo(iso, this.hoy()); }
  arreglo(motivo: string | null): ReturnType<typeof arregloSinFecha> { return arregloSinFecha(motivo); }
  columna(t: Tarea): ColumnaKanban | null { return columnaDe(t, this.hoy()); }
  semTarea(t: Tarea): Semaforo { return t.semaforo ?? 'GRIS'; }
  avance(i: Instancia): { hechas: number; total: number } { return this.avancePorInstancia().get(i.id) ?? { hechas: 0, total: 0 }; }
  textoColumna(c: string): string { return c === 'EN_CURSO' ? 'En curso' : textoEstadoTarea(c); }
  obligacionDe(t: Tarea): string { return this.obligacionesPorCodigo().get(t.obligacion ?? '')?.nombre ?? t.obligacion ?? ''; }
  esMia(t: Tarea): boolean { return !!t.asignado_ref && t.asignado_ref === this.identidad().ref; }
  bloqueos(t: Tarea): string { return t.bloqueada_por?.length ? 'Bloqueada por: ' + t.bloqueada_por.join('; ') : ''; }
  diaCorto(iso: string): string { return DIAS_CORTOS[diaSemana(iso)]; }
  diaNum(iso: string): number { return deIso(iso).getDate(); }
}

function normal(s: string): string {
  return (s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function leer(k: string): string | null {
  try { return localStorage.getItem(k); } catch { return null; }
}

function escribir(k: string, v: string): void {
  try { localStorage.setItem(k, v); } catch { /* modo privado */ }
}

function leerRoles(): string[] {
  try { const r = JSON.parse(leer(CLAVE_ROLES) ?? '[]'); return Array.isArray(r) ? r : []; } catch { return []; }
}
