import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { NgxEchartsDirective } from 'ngx-echarts';
import type { EChartsOption } from 'echarts';

import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import { ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import { provideEchartsTema } from '@/app/shared/utils/echarts-tema';
import { Analisis, AnaliticaService, PersonaRendimiento, Rendimiento, TipoDocumental, TipoRetencion, PreviewRetencion } from './analitica.service';

const ORIGENES: Record<string, string> = { INDIVIDUAL: 'Individual', MASIVA_CARPETA: 'Masiva por carpeta', HISTORICO: 'Histórico (legado)' };
const DIAS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

function isoHoyMenos(dias: number): string {
  return new Date(Date.now() - dias * 864e5 - 5 * 36e5).toISOString().slice(0, 10);
}

export function textoBytes(n: number): string {
  if (n < 1024 ** 2) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

/** Reporte y analítica: qué entró, cómo se leyó, quién lo subió y qué vencería por retención. */
@Component({
  selector: 'app-area-analitica',
  standalone: true,
  imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, NgxEchartsDirective, TablaEstandarComponent],
  providers: [provideEchartsTema()],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './analitica.component.html',
  styleUrl: './analitica.component.css',
})
export class AnaliticaComponent implements OnInit {
  private readonly api = inject(AnaliticaService);

  desde = isoHoyMenos(29);
  hasta = isoHoyMenos(0);
  granularidad = '';
  readonly bytes = textoBytes;

  readonly datos = signal<Analisis | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);

  readonly rendimiento = signal<Rendimiento | null>(null);
  readonly rendimientoAviso = signal<string | null>(null);

  readonly retencion = signal<PreviewRetencion | null>(null);
  readonly retencionAviso = signal<string | null>(null);
  readonly retencionCargando = signal(false);
  readonly tipos = signal<TipoDocumental[]>([]);
  simTipo: number | null = null;
  simDias: number | null = null;

  readonly kpis = computed(() => {
    const k = this.datos()?.kpis;
    if (!k) return [];
    const f = (n: number) => n.toLocaleString('es-CO');
    const delta = k.deltaPct === null ? 'Sin dato anterior' : `${k.deltaPct > 0 ? '+' : ''}${k.deltaPct} % frente al periodo anterior`;
    return [
      { etiqueta: 'Documentos subidos', valor: f(k.subidos), nota: delta },
      { etiqueta: 'Reemplazos', valor: f(k.reemplazos), nota: 'Versiones nuevas de un documento' },
      { etiqueta: 'Personas', valor: f(k.personas), nota: 'Cédulas con cargues' },
      { etiqueta: 'Peso', valor: textoBytes(k.bytes), nota: '' },
      { etiqueta: 'Leídos', valor: f(k.leidos), nota: 'Con texto OCR' },
      { etiqueta: 'Sin leer', valor: f(k.pendientes), nota: 'Esperan OCR' },
      { etiqueta: 'Lectura fallida', valor: f(k.fallidos), nota: '' },
    ];
  });

  readonly opcionSerie = computed<EChartsOption>(() => {
    const s = this.datos()?.serie ?? [];
    return {
      tooltip: { trigger: 'axis' },
      legend: { bottom: 0 },
      grid: { left: 48, right: 16, top: 16, bottom: 56 },
      xAxis: { type: 'category', data: s.map(p => p.periodo) },
      yAxis: { type: 'value', minInterval: 1 },
      series: [
        { name: 'Subidos', type: 'bar', data: s.map(p => p.subidos) },
        { name: 'Lectura fallida', type: 'line', data: s.map(p => p.fallidos) },
      ],
    };
  });

  readonly opcionTipos = computed<EChartsOption>(() => {
    const t = [...(this.datos()?.porTipo ?? [])].reverse();
    return {
      tooltip: { trigger: 'axis' },
      grid: { left: 8, right: 24, top: 8, bottom: 24, containLabel: true },
      xAxis: { type: 'value', minInterval: 1 },
      yAxis: { type: 'category', data: t.map(c => c.etiqueta), axisLabel: { width: 130, overflow: 'truncate' } },
      series: [{ name: 'Documentos', type: 'bar', data: t.map(c => c.total) }],
    };
  });

  readonly opcionCalor = computed<EChartsOption>(() => {
    const m = this.datos()?.calor ?? [];
    const puntos: number[][] = [];
    let max = 1;
    m.forEach((fila, d) => fila.forEach((n, h) => { puntos.push([h, d, n]); max = Math.max(max, n); }));
    return {
      tooltip: { formatter: (p: any) => `${DIAS[p.value[1]]} ${p.value[0]}:00 — ${p.value[2].toLocaleString('es-CO')}` },
      grid: { left: 44, right: 8, top: 8, bottom: 52 },
      xAxis: { type: 'category', data: Array.from({ length: 24 }, (_, h) => String(h)), splitArea: { show: true } },
      yAxis: { type: 'category', data: DIAS, inverse: true, splitArea: { show: true } },
      visualMap: { min: 0, max, calculable: false, orient: 'horizontal', left: 'center', bottom: 0, itemHeight: 80 },
      series: [{ type: 'heatmap', data: puntos }],
    };
  });

  readonly columnasRendimiento: ColumnaTabla<PersonaRendimiento>[] = [
    { id: 'persona', header: 'Persona', valor: p => p.nombre || p.id },
    { id: 'subidos', header: 'Subidos', valor: p => p.subidos, align: 'right' },
    { id: 'reemplazos', header: 'Reemplazos', valor: p => p.reemplazos, align: 'right', prioridad: 2 },
  ];
  readonly idPersona = (p: PersonaRendimiento) => p.id;

  readonly columnasRetencion: ColumnaTabla<TipoRetencion>[] = [
    { id: 'tipo', header: 'Tipo', valor: t => t.nombre },
    { id: 'plazo', header: 'Plazo (días)', valor: t => t.dias, align: 'right',
      badge: t => t.simulado ? { texto: `${t.dias} simulado`, tono: 'violet' } : { texto: String(t.dias), tono: 'neutro' } },
    { id: 'hoy', header: 'Hoy', valor: t => t.hoy.documentos, align: 'right', formato: t => `${t.hoy.documentos.toLocaleString('es-CO')} · ${textoBytes(t.hoy.bytes)}` },
    { id: 'd30', header: 'En 30 días', valor: t => t.en30Dias.documentos, align: 'right', prioridad: 2, formato: t => t.en30Dias.documentos.toLocaleString('es-CO') },
    { id: 'd90', header: 'En 90 días', valor: t => t.en90Dias.documentos, align: 'right', prioridad: 2, formato: t => t.en90Dias.documentos.toLocaleString('es-CO') },
  ];
  readonly idTipo = (t: TipoRetencion) => t.tipoId;

  ngOnInit(): void { this.consultar(); }

  textoOrigen(clave: string): string { return ORIGENES[clave] ?? clave; }

  consultar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.analizar(this.desde, this.hasta, this.granularidad).subscribe({
      next: d => { this.datos.set(d); this.cargando.set(false); },
      error: e => { this.error.set(e?.error?.message ?? 'No se pudo calcular el análisis. Intenta de nuevo.'); this.cargando.set(false); },
    });
    this.rendimiento.set(null);
    this.rendimientoAviso.set(null);
    this.api.rendimiento(this.desde, this.hasta).subscribe({
      next: r => this.rendimiento.set(r),
      error: e => this.rendimientoAviso.set(e?.status === 403 ? null : (e?.error?.message ?? 'No se pudo cargar el rendimiento.')),
    });
  }

  verRetencion(): void {
    this.retencionCargando.set(true);
    this.retencionAviso.set(null);
    if (!this.tipos().length) this.api.tipos().subscribe({ next: t => this.tipos.set(t), error: () => this.tipos.set([]) });
    this.api.retencion(this.simTipo, this.simDias).subscribe({
      next: r => { this.retencion.set(r); this.retencionCargando.set(false); },
      error: e => {
        this.retencionAviso.set(e?.status === 403 ? 'Solo un administrador puede ver la retención.' : (e?.error?.message ?? 'No se pudo calcular la vista previa.'));
        this.retencionCargando.set(false);
      },
    });
  }
}
