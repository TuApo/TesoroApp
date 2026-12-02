import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NgxEchartsDirective } from 'ngx-echarts';
import type { ECElementEvent, EChartsOption } from 'echarts';
import { Subscription, forkJoin, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';

import { provideEchartsTema } from '@/app/shared/utils/echarts-tema';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { MESES_CORTOS } from '../../core/fincore.models';
import { compacto, fechaCorta, hoyIso, pesos } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';
import {
  ConfigFe, ESTADOS_FE, RADIAN_ESTADOS, RECHAZOS, ResolucionFe, RUTA_FE, TableroFe, Tono, chip, num, sumarDias, textoAmbiente,
  textoEstadoFe, textoModo, textoRadian, tonoEstadoFe, tonoRadian, ultimoDiaMes,
} from './fe-comun';

interface Kpi {
  id: string;
  nombre: string;
  icono: string;
  valor: string;
  pie: string;
  tono: Tono | null;
  query: Record<string, string>;
  ayuda: string;
}

interface Aviso { tono: 'warn' | 'info' | 'ok' | 'error'; icono: string; texto: string; accion?: { etiqueta: string; ruta: string; query?: Record<string, string> } }

interface Medidor {
  r: ResolucionFe;
  usados: number;
  total: number;
  pct: number;
  tono: 'ok' | 'warn' | 'danger';
  diasTono: 'ok' | 'warn' | 'danger';
}

/**
 * Tablero de facturación electrónica [§10.6]: lo emitido hoy y en el mes, aceptación a la
 * primera, rechazos por código, contingencia, pendientes de entrega, sin acuse, RADIAN, el
 * consumo de cada rango de numeración y la facturación por mes y por cliente. Cada cifra lleva a
 * la lista de documentos ya filtrada.
 */
@Component({
  selector: 'app-fin-facturacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, NgxEchartsDirective],
  providers: [provideEchartsTema()],
  templateUrl: './facturacion.html',
  styleUrls: ['../../styles/fin-comun.css', './facturacion.css'],
})
export class FacturacionTablero {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  readonly pesos = pesos;
  readonly compacto = compacto;
  readonly fecha = fechaCorta;
  readonly chip = chip;
  readonly textoModo = textoModo;
  readonly textoAmbiente = textoAmbiente;

  readonly datos = signal<TableroFe | null>(null);
  readonly config = signal<ConfigFe | null>(null);
  readonly umbrales = signal<number[]>([80, 95]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  private peticion?: Subscription;

  readonly hoy = hoyIso();
  private readonly anio = Number(this.hoy.slice(0, 4));
  private readonly mes = Number(this.hoy.slice(5, 7));

  private conteoEstado(estado: string): { n: number; valor: number } {
    const f = this.datos()?.por_estado.find(e => e.estado === estado);
    return { n: num(f?.n), valor: num(f?.valor) };
  }

  readonly kpis = computed<Kpi[]>(() => {
    const d = this.datos();
    if (!d) return [];
    const primerDia = `${this.hoy.slice(0, 7)}-01`;
    const env = num(d.aceptacion_primera?.enviados), prim = num(d.aceptacion_primera?.a_la_primera);
    const pct = env ? (prim / env) * 100 : null;
    const rech = this.conteoEstado('RECHAZADO_DIAN');
    const borr = this.conteoEstado('BORRADOR');
    const lista: Kpi[] = [
      { id: 'hoy', nombre: 'Emitidas hoy', icono: 'today', valor: String(num(d.hoy.n)), pie: pesos(num(d.hoy.valor)), tono: null,
        query: { tipo: 'FACTURA', desde: this.hoy, hasta: this.hoy }, ayuda: 'Facturas con CUFE y fecha de hoy' },
      { id: 'mes', nombre: 'Emitidas en el mes', icono: 'calendar_month', valor: String(num(d.mes.n)), pie: pesos(num(d.mes.valor)), tono: null,
        query: { tipo: 'FACTURA', desde: primerDia, hasta: this.hoy }, ayuda: 'Facturas emitidas desde el 1 del mes' },
      { id: 'primera', nombre: 'Aceptadas a la primera', icono: 'verified', valor: pct === null ? '—' : `${pct.toFixed(pct === 100 ? 0 : 1).replace('.', ',')} %`,
        pie: env ? `${prim} de ${env} sin rechazo previo` : 'Aún no hay documentos aceptados', tono: pct === null ? null : pct >= 95 ? 'ok' : pct >= 80 ? 'warn' : 'danger',
        query: { tipo: 'FACTURA' }, ayuda: 'Documentos aceptados que nunca tuvieron un rechazo' },
      { id: 'rechazadas', nombre: 'Rechazadas', icono: 'gpp_bad', valor: String(rech.n), pie: rech.n ? pesos(rech.valor) : 'Sin rechazos pendientes',
        tono: rech.n ? 'danger' : null, query: { estado: 'RECHAZADO_DIAN' }, ayuda: 'Conservan su número: corrija y reintente' },
      { id: 'contingencia', nombre: 'En contingencia', icono: 'cloud_off', valor: String(num(d.en_contingencia)),
        pie: num(d.en_contingencia) ? 'Reintentar cuando el canal responda' : 'Canal al día', tono: num(d.en_contingencia) ? 'violet' : null,
        query: { estado: 'EN_CONTINGENCIA' }, ayuda: 'Firmadas pero sin respuesta del canal' },
      { id: 'entrega', nombre: 'Pendientes de entrega', icono: 'forward_to_inbox', valor: String(num(d.pendientes_entrega)),
        pie: 'Aceptadas y contabilizadas, sin entregar', tono: num(d.pendientes_entrega) ? 'warn' : null,
        query: { estado: 'CONTABILIZADO' }, ayuda: 'Registre la entrega al cliente' },
      { id: 'acuse', nombre: 'Sin acuse (> 3 días)', icono: 'mark_email_unread', valor: String(num(d.sin_acuse)),
        pie: 'El cliente no ha emitido el evento 030', tono: num(d.sin_acuse) ? 'warn' : null,
        query: { tipo: 'FACTURA', radian: 'SIN_EVENTOS', hasta: sumarDias(this.hoy, -4) }, ayuda: 'Facturas emitidas hace más de 3 días sin acuse de recibo' },
      { id: 'borradores', nombre: 'Borradores', icono: 'edit_note', valor: String(borr.n), pie: borr.n ? `${pesos(borr.valor)} por emitir` : 'Nada por emitir',
        tono: borr.n ? 'info' : null, query: { estado: 'BORRADOR' }, ayuda: 'Documentos sin número todavía' },
    ];
    return lista;
  });

  readonly medidores = computed<Medidor[]>(() => (this.datos()?.resoluciones ?? []).map(r => {
    const total = Math.max(1, num(r.rango_hasta) - num(r.rango_desde) + 1);
    const usados = Math.max(0, num(r.siguiente) - num(r.rango_desde));
    const pct = r.consumo_pct ?? (usados * 100) / total;
    const u1 = this.umbrales()[0] ?? 80, u2 = this.umbrales().at(-1) ?? 95;
    const dias = num(r.dias_para_vencer);
    return {
      r, usados, total, pct: Math.min(100, pct),
      tono: pct >= u2 ? 'danger' : pct >= u1 ? 'warn' : 'ok',
      diasTono: dias <= 15 ? 'danger' : dias <= 30 ? 'warn' : 'ok',
    };
  }));

  readonly porEstado = computed(() => {
    const filas = [...(this.datos()?.por_estado ?? [])].map(e => ({ ...e, n: num(e.n), valor: num(e.valor) }));
    const orden = ESTADOS_FE.map(e => e.valor);
    filas.sort((a, b) => orden.indexOf(a.estado) - orden.indexOf(b.estado));
    const max = Math.max(1, ...filas.map(f => f.n));
    return filas.map(f => ({ ...f, texto: textoEstadoFe(f.estado), tono: tonoEstadoFe(f.estado), pct: Math.max(3, (f.n / max) * 100) }));
  });

  readonly porRadian = computed(() => {
    const orden = Object.keys(RADIAN_ESTADOS);
    const filas = [...(this.datos()?.por_radian ?? [])].map(e => ({ estado: e.radian_estado, n: num(e.n) }));
    filas.sort((a, b) => orden.indexOf(a.estado) - orden.indexOf(b.estado));
    const total = filas.reduce((s, f) => s + f.n, 0) || 1;
    return filas.map(f => ({ ...f, texto: textoRadian(f.estado), tono: tonoRadian(f.estado), pct: (f.n / total) * 100 }));
  });

  readonly rechazos = computed(() => (this.datos()?.rechazos_por_codigo ?? []).map(r => {
    const codigos = r.codigo.split(',').map(c => c.trim());
    return {
      codigo: r.codigo, n: num(r.n),
      detalle: codigos.map(c => RECHAZOS[c]?.texto).filter(Boolean).join(' '),
      accion: codigos.map(c => RECHAZOS[c]?.accion).find(Boolean) ?? null,
    };
  }));

  readonly porCliente = computed(() => {
    const filas = (this.datos()?.por_cliente ?? []).map(c => ({ id: c.cliente_id, nombre: c.nombre, n: num(c.n), valor: num(c.valor) }));
    const max = Math.max(1, ...filas.map(f => f.valor));
    return filas.map(f => ({ ...f, pct: Math.max(2, (f.valor / max) * 100) }));
  });

  readonly totalAnio = computed(() => (this.datos()?.por_mes ?? []).reduce((s, m) => s + num(m.valor), 0));

  readonly grafica = computed<EChartsOption | null>(() => {
    const d = this.datos();
    if (!d) return null;
    const meses = Array.from({ length: this.mes }, (_, i) => i + 1);
    const porMes = new Map(d.por_mes.map(m => [Number(m.mes.slice(5, 7)), m]));
    return {
      grid: { left: 4, right: 8, top: 34, bottom: 4, containLabel: true },
      legend: { top: 0, left: 0, itemWidth: 12, itemHeight: 8, textStyle: { fontSize: 12 } },
      tooltip: {
        trigger: 'axis',
        formatter: (ps: unknown) => {
          const arr = (Array.isArray(ps) ? ps : [ps]) as { dataIndex?: number }[];
          const i = arr[0]?.dataIndex ?? 0;
          const m = porMes.get(i + 1);
          return `<b>${MESES_CORTOS[i]} ${this.anio}</b><br>${pesos(num(m?.valor))}<br>${num(m?.n)} factura(s)`;
        },
      },
      xAxis: { type: 'category', data: meses.map(m => MESES_CORTOS[m - 1]), axisTick: { show: false } },
      yAxis: [
        { type: 'value', axisLabel: { formatter: (v: number) => compacto(v).replace('$ ', '') }, splitLine: { lineStyle: { type: 'dashed', opacity: 0.5 } } },
        { type: 'value', minInterval: 1, splitLine: { show: false } },
      ],
      series: [
        { name: 'Valor facturado', type: 'bar', data: meses.map(m => num(porMes.get(m)?.valor)), barMaxWidth: 26,
          itemStyle: { color: '#2B59F0', borderRadius: [4, 4, 0, 0] }, cursor: 'pointer' },
        { name: 'Facturas', type: 'line', yAxisIndex: 1, data: meses.map(m => num(porMes.get(m)?.n)), symbolSize: 6,
          itemStyle: { color: '#10B981' }, lineStyle: { width: 2 } },
      ],
    };
  });

  readonly avisos = computed<Aviso[]>(() => {
    const d = this.datos(), c = this.config();
    if (!d) return [];
    const out: Aviso[] = [];
    const ambiente = c?.ambiente ?? 'HABILITACION';
    const activaFactura = d.resoluciones.some(r => r.activa && r.tipo_documento === 'FACTURA' && r.ambiente === ambiente && num(r.dias_para_vencer) >= 0);
    if (!activaFactura) {
      out.push({ tono: 'error', icono: 'pin', texto: `No hay resolución de numeración de facturas activa y vigente en ${textoAmbiente(ambiente).toLowerCase()}: no se puede emitir.`,
        accion: { etiqueta: 'Registrar resolución', ruta: 'facturacion/configuracion', query: { tab: 'resoluciones' } } });
    }
    for (const m of this.medidores()) {
      if (!m.r.activa || m.r.alerta === 'OK' || !m.r.alerta) continue;
      out.push({ tono: m.r.alerta === 'CRITICA' ? 'error' : 'warn', icono: 'data_usage',
        texto: `Rango ${m.r.prefijo || '(sin prefijo)'} (${m.r.tipo_documento.toLowerCase().replace('_', ' ')}): ${this.textoPct(m.pct)} usado, vence en ${num(m.r.dias_para_vencer)} días.`,
        accion: { etiqueta: 'Ver resoluciones', ruta: 'facturacion/configuracion', query: { tab: 'resoluciones' } } });
    }
    const rech = this.conteoEstado('RECHAZADO_DIAN').n;
    if (rech) out.push({ tono: 'error', icono: 'gpp_bad', texto: `${rech} documento(s) rechazado(s) esperan corrección y reintento.`,
      accion: { etiqueta: 'Ver rechazados', ruta: 'facturacion/documentos', query: { estado: 'RECHAZADO_DIAN' } } });
    if (num(d.en_contingencia)) out.push({ tono: 'warn', icono: 'cloud_off', texto: `${d.en_contingencia} documento(s) en contingencia.`,
      accion: { etiqueta: 'Reintentar', ruta: 'facturacion/documentos', query: { estado: 'EN_CONTINGENCIA' } } });
    if (c?.cambio_pendiente_json) out.push({ tono: 'info', icono: 'how_to_reg', texto: `Hay un cambio de configuración pedido por ${c.cambio_solicitado_por ?? 'otra persona'} esperando aprobación.`,
      accion: { etiqueta: 'Revisar', ruta: 'facturacion/configuracion', query: { tab: 'modo' } } });
    if (c?.modo === 'SIMULADO') out.push({ tono: 'info', icono: 'science', texto: 'Modo simulado: el ciclo completo funciona, pero los documentos no tienen validez ante la DIAN.',
      accion: { etiqueta: 'Modo y ambiente', ruta: 'facturacion/configuracion', query: { tab: 'modo' } } });
    if (!out.length) out.push({ tono: 'ok', icono: 'task_alt', texto: 'Todo al día: numeración con margen, sin rechazos ni contingencias.' });
    return out;
  });

  readonly sinDocumentos = computed(() => {
    const d = this.datos();
    return !!d && d.por_estado.reduce((s, e) => s + num(e.n), 0) === 0;
  });

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId();
      this.ctx.cambios();
      untracked(() => { if (empresa) this.cargar(); });
    });
    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());
  }

  cargar(): void {
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.peticion = forkJoin({
      tablero: this.api.feTablero().pipe(map(t => t as TableroFe)),
      config: this.api.feConfig().pipe(map(c => c as ConfigFe), catchError(() => of(null))),
      umbrales: this.api.parametro('facturacion.alerta_rango_pct').pipe(
        map(p => (Array.isArray(p.efectivo?.valor) ? (p.efectivo.valor as unknown[]).map(Number).filter(Number.isFinite).sort((a, b) => a - b) : null)),
        catchError(() => of(null))),
    }).subscribe({
      next: r => {
        this.datos.set(r.tablero);
        this.config.set(r.config);
        if (r.umbrales?.length) this.umbrales.set(r.umbrales);
        this.cargando.set(false);
      },
      error: e => { this.error.set(mensajeError(e, 'No se pudo cargar el tablero de facturación')); this.cargando.set(false); },
    });
  }

  // ── Navegación ─────────────────────────────────────────────────────────────
  ir(ruta: string, query?: Record<string, string | number>): void {
    void this.router.navigate(['/dashboard/contabilidad', ...ruta.split('/')], query ? { queryParams: query } : {});
  }

  documentos(query: Record<string, string>): void {
    void this.router.navigate([RUTA_FE, 'documentos'], { queryParams: query });
  }

  teclaKpi(ev: KeyboardEvent, k: Kpi): void {
    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); this.documentos(k.query); }
  }

  clicMes(ev: ECElementEvent): void {
    const mes = Number(ev.dataIndex) + 1;
    if (!mes) return;
    this.documentos({ tipo: 'FACTURA', desde: `${this.anio}-${String(mes).padStart(2, '0')}-01`, hasta: ultimoDiaMes(this.anio, mes) });
  }

  cliente(id: string): void {
    this.documentos({ tipo: 'FACTURA', cliente: id, desde: `${this.anio}-01-01` });
  }

  resoluciones(): void {
    this.ir('facturacion/configuracion', { tab: 'resoluciones' });
  }

  parametroUmbrales(ev: Event): void {
    ev.stopPropagation();
    this.panel.abrir({ tipo: 'parametro', clave: 'facturacion.alerta_rango_pct' });
  }

  textoPct(v: number): string {
    return `${v.toFixed(v === 0 || v === 100 ? 0 : 1).replace('.', ',')} %`;
  }
}
