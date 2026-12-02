import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DecimalPipe, LowerCasePipe } from '@angular/common';
import { Router } from '@angular/router';
import { Subject, switchMap, catchError, of, tap } from 'rxjs';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NgxEchartsDirective } from 'ngx-echarts';
import type { EChartsOption } from 'echarts';
import { provideEchartsTema } from '../../../../../../shared/utils/echarts-tema';
import * as _moment from 'moment';
// @ts-ignore
const moment = _moment.default || _moment;

import { AfiliacionesTableroService } from '../../services/afiliaciones-tablero.service';
import {
  BaseTablero, FiltroTablero, GrupoTablero, PendienteTablero, TableroAfiliaciones, ValidadorClave
} from '../../models/afiliaciones-tablero.models';

/** Pantallas a las que lleva cada cifra. */
const RUTA_CONFIRMACION = '/dashboard/afiliaciones/confirmacion-ingresos';
const RUTA_ENVIOS = '/dashboard/afiliaciones/envios-eps';
const RUTA_PLANTILLAS = '/dashboard/afiliaciones/plantillas-eps';

type Rango = '7' | '30' | '90' | 'mes' | 'mesAnterior';

/** Destino de un clic: pantalla + filtros extra (los del tablero se agregan solos). */
interface Destino {
  ruta: string;
  params: Record<string, string | null | undefined>;
  /** false = no arrastrar rango/empresa/oficina del tablero (p. ej. seguimiento EPS, que no filtra por fecha). */
  conFiltros?: boolean;
}

/**
 * Tablero de AFILIACIONES: cómo van, por etapa y validador, y qué hace falta.
 *
 * Cada cifra es un enlace: lleva a Gestión de afiliaciones (Confirmación de ingresos) o a
 * Envíos a EPS con el filtro aplicado por query params (contrato en `destino*`). Los nombres
 * de EPS / empresa usuaria / oficina, en cambio, filtran el propio tablero.
 */
@Component({
  selector: 'app-tablero-afiliaciones',
  standalone: true,
  imports: [DecimalPipe, LowerCasePipe, MatButtonToggleModule, MatIconModule, MatProgressBarModule, MatTooltipModule, NgxEchartsDirective],
  providers: [provideEchartsTema()],
  templateUrl: './tablero-afiliaciones.component.html',
  styleUrl: './tablero-afiliaciones.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TableroAfiliacionesComponent {
  private svc = inject(AfiliacionesTableroService);
  private router = inject(Router);

  readonly rango = signal<Rango>('30');
  readonly filtro = signal<FiltroTablero>({ ...rangoDe('30'), base: 'ingreso', empresa: '', empresaUsuaria: '', oficina: '' });
  readonly datos = signal<TableroAfiliaciones | null>(null);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);

  private pedir$ = new Subject<FiltroTablero>();

  readonly etiquetaEtapa: Record<string, string> = {
    SIN_TRAMITE: 'Sin trámite', POR_ENVIAR: 'Por remitir', RADICADA: 'Remitido a la EPS',
    CON_RESPUESTA: 'Con respuesta', CONFIRMADA: 'Afiliado', RECHAZADA: 'Rechazado',
  };
  readonly ordenEtapas = ['SIN_TRAMITE', 'POR_ENVIAR', 'RADICADA', 'CON_RESPUESTA', 'CONFIRMADA', 'RECHAZADA'];

  /** Etapas con su % sobre el total, para la barra apilada del embudo. */
  readonly etapas = computed(() => {
    const d = this.datos();
    if (!d) return [];
    const total = this.ordenEtapas.reduce((s, k) => s + (d.etapas[k] || 0), 0) || 1;
    return this.ordenEtapas.map(k => ({ clave: k, etiqueta: this.etiquetaEtapa[k], total: d.etapas[k] || 0, pct: ((d.etapas[k] || 0) * 100) / total }));
  });

  /** «Qué hace falta» con algo pendiente, de mayor a menor (lo que más frena, arriba). */
  readonly pendientes = computed(() =>
    (this.datos()?.pendientes || []).filter(p => p.total > 0).sort((a, b) => b.total - a.total));

  readonly maxPendiente = computed(() => Math.max(1, ...this.pendientes().map(p => p.total)));

  readonly grafica = computed<EChartsOption | null>(() => {
    const d = this.datos();
    if (!d || !d.tendencia.length) return null;
    const x = d.tendencia.map(p => d.rango.gran === 'semana' ? 'Sem ' + moment(p.fecha).format('DD/MM') : moment(p.fecha).format('DD/MM'));
    return {
      tooltip: { trigger: 'axis' },
      legend: { bottom: 0 },
      grid: { left: 40, right: 16, top: 16, bottom: 48, containLabel: true },
      xAxis: { type: 'category', data: x },
      yAxis: { type: 'value', minInterval: 1 },
      series: [
        { name: 'Contratos', type: 'bar', data: d.tendencia.map(p => p.total), itemStyle: { color: '#94a3b8' }, barMaxWidth: 28 },
        { name: 'Confirmados (Afiliaciones)', type: 'line', smooth: true, data: d.tendencia.map(p => p.confirmados), itemStyle: { color: '#2563eb' } },
        { name: 'Afiliados EPS', type: 'line', smooth: true, data: d.tendencia.map(p => p.afiliados), itemStyle: { color: '#16a34a' } },
        { name: 'Rechazados EPS', type: 'line', smooth: true, data: d.tendencia.map(p => p.rechazados), itemStyle: { color: '#dc2626' } },
      ],
    };
  });

  constructor() {
    this.pedir$.pipe(
      tap(() => { this.cargando.set(true); this.error.set(null); }),
      switchMap(f => this.svc.tablero(f).pipe(catchError(e => {
        this.error.set(e?.status === 404
          ? 'El tablero aún no está disponible en el servidor (ms-hr sin desplegar).'
          : 'No se pudo cargar el tablero de afiliaciones.');
        return of(null);
      }))),
      takeUntilDestroyed(inject(DestroyRef)),
    ).subscribe(d => { this.datos.set(d); this.cargando.set(false); });
    this.recargar();
  }

  // ── Filtros del tablero ──────────────────────────────────────────────────
  recargar() { this.pedir$.next(this.filtro()); }

  setRango(r: Rango) {
    this.rango.set(r);
    this.filtro.update(f => ({ ...f, ...rangoDe(r) }));
    this.recargar();
  }

  setBase(b: BaseTablero) { this.filtro.update(f => ({ ...f, base: b })); this.recargar(); }
  setEmpresa(e: string) { this.filtro.update(f => ({ ...f, empresa: e })); this.recargar(); }

  filtrarEmpresaUsuaria(g: GrupoTablero) {
    if (!g.clave) return;
    this.filtro.update(f => ({ ...f, empresaUsuaria: g.clave, empresaUsuariaEtiqueta: g.etiqueta }));
    this.recargar();
  }
  filtrarOficina(g: GrupoTablero) {
    if (!g.clave) return;
    this.filtro.update(f => ({ ...f, oficina: g.clave }));
    this.recargar();
  }
  quitarEmpresaUsuaria() { this.filtro.update(f => ({ ...f, empresaUsuaria: '', empresaUsuariaEtiqueta: '' })); this.recargar(); }
  quitarOficina() { this.filtro.update(f => ({ ...f, oficina: '' })); this.recargar(); }

  // ── Navegación con filtro ────────────────────────────────────────────────
  /**
   * Contrato de query params (lo lee la barra de filtros compartida, y Envíos a EPS):
   *  Confirmación: desde, hasta, base, empresa, empresa_usuaria, oficina, q
   *                + vista (por-confirmar|todo), validador + validado (si|no), adres, etapa, eps
   *  Envíos a EPS: vista (bandeja|seguimiento|envios|parametrizacion), estado, eps, empresa, desde, hasta
   */
  ir(d: Destino) {
    const f = this.filtro();
    const base: Record<string, string | null> = d.conFiltros === false ? {} : {
      desde: f.desde, hasta: f.hasta, base: f.base,
      empresa: f.empresa || null, empresa_usuaria: f.empresaUsuaria || null, oficina: f.oficina || null,
    };
    const qp: Record<string, string> = {};
    for (const [k, v] of Object.entries({ ...base, ...d.params })) if (v != null && v !== '') qp[k] = String(v);
    this.router.navigate([d.ruta], { queryParams: qp });
  }

  confirmacion(params: Destino['params'] = {}): Destino { return { ruta: RUTA_CONFIRMACION, params }; }
  porConfirmar(extra: Destino['params'] = {}): Destino { return this.confirmacion({ vista: 'por-confirmar', ...extra }); }
  todo(extra: Destino['params'] = {}): Destino { return this.confirmacion({ vista: 'todo', ...extra }); }
  validador(v: ValidadorClave, validado: boolean): Destino {
    return this.todo({ validador: v, validado: validado ? 'si' : 'no' });
  }
  adres(estado: string): Destino { return this.todo({ adres: estado }); }

  /** Trámites EPS: el seguimiento no filtra por fecha, así que no se arrastra el rango. */
  seguimiento(estado: string | null, eps?: string | null): Destino {
    const f = this.filtro();
    return { ruta: RUTA_ENVIOS, conFiltros: false, params: { vista: 'seguimiento', estado: estado || 'TODOS', eps: eps || null, empresa: f.empresa || null } };
  }
  bandeja(): Destino {
    const f = this.filtro();
    return { ruta: RUTA_ENVIOS, conFiltros: false, params: { vista: 'bandeja', desde: f.desde, hasta: f.hasta, empresa: f.empresa || null } };
  }
  etapa(clave: string, eps?: string | null): Destino {
    return clave === 'SIN_TRAMITE' ? this.bandeja() : this.seguimiento(clave, eps);
  }
  plantillas(eps?: string): Destino { return { ruta: RUTA_PLANTILLAS, conFiltros: false, params: { eps: eps || null } }; }
  parametrizacion(): Destino { return { ruta: RUTA_ENVIOS, conFiltros: false, params: { vista: 'parametrizacion' } }; }

  /** A dónde lleva cada fila de «Qué hace falta». */
  destinoPendiente(p: PendienteTablero): Destino {
    switch (p.clave) {
      case 'POR_CONFIRMAR': return this.porConfirmar();
      case 'COORDINADOR': case 'NOMINA': case 'PAGO_SEGURIDAD':
        return this.todo({ validador: p.clave, validado: 'no', ingreso_confirmado: 'si' });
      case 'SIN_TRAMITE': return this.bandeja();
      case 'SIN_PLANTILLA': return this.plantillas();
      case 'ADRES_NO_ACTIVO': return this.adres('NO_ACTIVO');
      case 'ADRES_SIN_CONSULTAR': return this.adres('SIN_CONSULTAR');
      default: return this.seguimiento(p.clave);
    }
  }

  /** Clic en un punto de la tendencia: ese día (o esa semana) en Confirmación. */
  clicTendencia(e: any) {
    const d = this.datos();
    const p = d?.tendencia[e?.dataIndex];
    if (!d || !p) return;
    const hasta = d.rango.gran === 'semana' ? moment(p.fecha).add(6, 'days').format('YYYY-MM-DD') : p.fecha;
    this.ir(this.confirmacion({ vista: 'todo', desde: p.fecha, hasta }));
  }

  pct(n: number, total: number): number { return total ? Math.round((n * 1000) / total) / 10 : 0; }
  ancho(n: number, max: number): number { return max ? Math.max(2, (n * 100) / max) : 0; }

  etiquetaEmpresa(e: string): string {
    return e === 'APOYO_LABORAL' ? 'Apoyo Laboral' : e === 'TU_ALIANZA' ? 'Tu Alianza' : 'Todas';
  }

  /** Severidad de una fila de pendientes según la antigüedad del más viejo. */
  tono(p: PendienteTablero): 'alto' | 'medio' | 'bajo' {
    if (p.d16mas > 0 || p.masAntiguoDias > 15) return 'alto';
    if (p.d8a15 > 0 || p.d3a7 > 0) return 'medio';
    return 'bajo';
  }

  trackClave = (_: number, g: { clave: string }) => g.clave;
}

function rangoDe(r: Rango): { desde: string; hasta: string } {
  const hoy = moment().startOf('day');
  const f = (m: any) => m.format('YYYY-MM-DD');
  switch (r) {
    case '7': return { desde: f(hoy.clone().subtract(6, 'days')), hasta: f(hoy) };
    case '90': return { desde: f(hoy.clone().subtract(89, 'days')), hasta: f(hoy) };
    case 'mes': return { desde: f(hoy.clone().startOf('month')), hasta: f(hoy) };
    case 'mesAnterior': {
      const m = hoy.clone().subtract(1, 'month');
      return { desde: f(m.clone().startOf('month')), hasta: f(m.clone().endOf('month')) };
    }
    default: return { desde: f(hoy.clone().subtract(29, 'days')), hasta: f(hoy) };
  }
}
