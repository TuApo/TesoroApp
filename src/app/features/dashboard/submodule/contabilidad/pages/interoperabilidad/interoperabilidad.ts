import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NgxEchartsDirective } from 'ngx-echarts';
import type { ECElementEvent, EChartsOption } from 'echarts';
import { Subscription, forkJoin, from, of } from 'rxjs';
import { catchError, finalize, map, mergeMap } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { provideEchartsTema } from '@/app/shared/utils/echarts-tema';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { fechaCorta, fechaHora, pesos } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';
import { ArchivoDetalle } from './archivo-detalle';
import {
  ArchivoFila, Calidad, DocumentoLeido, Recibido, UMBRAL_ACEPTA, UMBRAL_CUARENTENA, UmbralesCalidad, chip, descargarBlob, esHoja, iconoClase, tamano,
  textoClase, textoEstado, tonoEstado, tonoPuntaje,
} from './ingesta-util';

/** Un archivo enviado en esta sesión: su avance y lo que respondió el servidor. */
interface Envio {
  clave: string;
  nombre: string;
  tamano: number;
  estado: 'ESPERA' | 'ENVIANDO' | 'LISTO' | 'ERROR';
  resultado?: Recibido;
  error?: string;
}

interface FiltroHistorial {
  etiqueta: string;
  clasificaciones?: string[];
  estado?: string;
}

/** Límite del servidor por archivo (spring.servlet.multipart.max-file-size de ms-fincore). */
const MAX_BYTES = 60 * 1024 * 1024;
const ACEPTA = '.xml,.zip,.xlsx,.xlsm,.xls,.csv,.txt,.ods,.pdf,.jpg,.jpeg,.png,.tif,.tiff';

const COLOR_ESTADO: Record<string, string> = {
  ACEPTADO: '#10B981', PROCESADO: '#10B981', CUARENTENA: '#F59E0B', RECHAZADO: '#EF4444', ERROR: '#EF4444', RECIBIDO: '#3B82F6',
};

/**
 * Recepción de archivos [INT-*][§12.1]: una zona grande para soltar facturas XML (UBL), ZIP de la
 * DIAN, hojas de cálculo, PDF o fotos. Cada archivo se guarda intacto con su huella, se clasifica
 * y, si es una factura electrónica, se lee al modelo canónico con su calidad y pasa a la bandeja
 * de compras. Debajo: el historial (tabla estándar) y el tablero de calidad [HOM-15].
 */
@Component({
  selector: 'app-fin-interoperabilidad',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [...TABLA_ESTANDAR, MatIconModule, MatTooltipModule, NgxEchartsDirective, ArchivoDetalle],
  providers: [provideEchartsTema()],
  templateUrl: './interoperabilidad.html',
  styleUrls: ['../../styles/fin-comun.css', './interoperabilidad.css'],
  host: { '(document:paste)': 'pegar($event)' },
})
export class Interoperabilidad {
  private api = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);
  private router = inject(Router);

  private selector = viewChild<ElementRef<HTMLInputElement>>('selector');

  readonly acepta = ACEPTA;
  readonly umbrales = computed<UmbralesCalidad | null>(() => this.resumenCalidad()?.umbrales ?? null);
  readonly umbralAcepta = computed(() => this.umbrales()?.aceptar ?? UMBRAL_ACEPTA);
  readonly umbralCuarentena = computed(() => this.umbrales()?.cuarentena ?? UMBRAL_CUARENTENA);
  readonly ayudaPuntaje = computed(() => `Puntaje de calidad: ≥ ${this.umbralAcepta()} se acepta, ${this.umbralCuarentena()}–${this.umbralAcepta() - 1} cuarentena, < ${this.umbralCuarentena()} se rechaza`);
  readonly textoClase = textoClase;
  readonly iconoClase = iconoClase;
  readonly textoEstado = textoEstado;
  readonly tamano = tamano;
  readonly pesos = pesos;
  readonly esHoja = esHoja;

  // ── Datos ──────────────────────────────────────────────────────────────────
  readonly archivos = signal<ArchivoFila[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  /** Tablero, con el rango elegido. */
  readonly calidad = signal<Calidad | null>(null);
  /** Sin rango: alimenta los KPI de arriba, que hablan de todo el historial. */
  private readonly resumenCalidad = signal<Calidad | null>(null);
  readonly calidadDesde = signal('');
  readonly calidadHasta = signal('');
  readonly errorRango = signal<string | null>(null);
  private peticionCalidad?: Subscription;
  readonly hayRango = computed(() => !!this.calidadDesde() || !!this.calidadHasta());

  // ── Envíos de esta sesión ──────────────────────────────────────────────────
  readonly envios = signal<Envio[]>([]);
  readonly arrastrando = signal(false);
  private archivosPorClave = new Map<string, File>();
  private consecutivo = 0;
  readonly enviando = computed(() => this.envios().filter(e => e.estado === 'ESPERA' || e.estado === 'ENVIANDO').length);

  // ── Vista ──────────────────────────────────────────────────────────────────
  readonly pestana = signal<'historial' | 'calidad'>('historial');
  readonly filtro = signal<FiltroHistorial | null>(null);
  readonly detalle = signal<ArchivoFila | null>(null);

  readonly archivosVista = computed(() => {
    const f = this.filtro();
    if (!f) return this.archivos();
    return this.archivos().filter(a => (!f.clasificaciones || f.clasificaciones.includes(a.clasificacion)) && (!f.estado || a.estado === f.estado));
  });

  readonly kpis = computed(() => {
    const c = this.resumenCalidad();
    const a = this.archivos();
    const docs = (c?.por_estado ?? []).reduce((s, e) => s + Number(e.n ?? 0), 0);
    const suma = (c?.por_estado ?? []).reduce((s, e) => s + Number(e.n ?? 0) * Number(e.puntaje ?? 0), 0);
    const n = (estado: string) => Number((c?.por_estado ?? []).find(e => e.estado === estado)?.n ?? 0);
    return {
      archivos: a.length,
      docs,
      promedio: docs ? Math.round((suma / docs) * 10) / 10 : null,
      aceptados: n('ACEPTADO'),
      cuarentena: n('CUARENTENA'),
      rechazados: n('RECHAZADO'),
      hojas: a.filter(x => esHoja(x.clasificacion) && x.estado === 'RECIBIDO').length,
      soportes: a.filter(x => (x.clasificacion === 'PDF' || x.clasificacion === 'IMAGEN') && x.estado === 'RECIBIDO').length,
      errores: a.filter(x => x.estado === 'ERROR').length,
      archivosCuarentena: a.filter(x => x.estado === 'CUARENTENA').length,
    };
  });

  readonly columnas: ColumnaTabla<ArchivoFila>[] = [
    { id: 'nombre', header: 'Archivo', valor: a => a.nombre, tarjeta: 'titulo', minAncho: '220px', interactiva: true },
    {
      id: 'clasificacion', header: 'Tipo', valor: a => textoClase(a.clasificacion), tarjeta: 'meta',
      badge: a => ({ texto: textoClase(a.clasificacion), tono: esHoja(a.clasificacion) ? 'info' : a.clasificacion.startsWith('UBL') ? 'violet' : 'neutro', icono: iconoClase(a.clasificacion) }),
    },
    {
      id: 'estado', header: 'Estado', valor: a => textoEstado(a.estado), align: 'center', tarjeta: 'badge',
      badge: a => ({ texto: textoEstado(a.estado), tono: tonoEstado(a.estado) }),
    },
    { id: 'mensaje', header: 'Resultado', valor: a => a.mensaje ?? '', prioridad: 2, tarjeta: 'cuerpo', minAncho: '240px' },
    { id: 'canal', header: 'Canal', valor: a => a.canal, prioridad: 3, tarjeta: 'oculto', ancho: '80px' },
    {
      id: 'tamano', header: 'Tamaño', align: 'right', prioridad: 3, tarjeta: 'oculto', ancho: '90px',
      valor: a => Number(a.tamano), formato: a => tamano(a.tamano), copiaTexto: a => String(a.tamano),
    },
    {
      id: 'recibido', header: 'Recibido', valor: a => (a.recibido_en ? new Date(a.recibido_en) : null), formato: a => fechaHora(a.recibido_en),
      tarjeta: 'meta', minAncho: '150px',
    },
    { id: 'por', header: 'Por', valor: a => a.recibido_por ?? '', prioridad: 3, tarjeta: 'oculto' },
  ];
  readonly idFila = (a: ArchivoFila) => a.id;
  readonly claseFila = (a: ArchivoFila) => (a.estado === 'ERROR' ? 'te-fila--peligro' : a.estado === 'CUARENTENA' ? 'te-fila--alerta' : '');

  // ── Gráficas del tablero de calidad [HOM-15] ───────────────────────────────
  private estadosOrdenados = computed(() => {
    const orden = ['ACEPTADO', 'CUARENTENA', 'RECHAZADO'];
    return [...(this.calidad()?.por_estado ?? [])].sort((a, b) => orden.indexOf(a.estado) - orden.indexOf(b.estado));
  });

  readonly graficaEstados = computed<EChartsOption | null>(() => {
    const filas = this.estadosOrdenados();
    if (!filas.length) return null;
    return {
      grid: { left: 4, right: 8, top: 26, bottom: 4, containLabel: true },
      tooltip: {
        trigger: 'item',
        formatter: (p: any) => `${textoEstado(filas[p.dataIndex].estado)}<br/>${p.value} documento(s)<br/>Calidad promedio ${redondeo(filas[p.dataIndex].puntaje)}`,
      },
      xAxis: { type: 'category', data: filas.map(f => textoEstado(f.estado)), axisTick: { show: false } },
      yAxis: { type: 'value', minInterval: 1, splitLine: { lineStyle: { type: 'dashed', opacity: 0.5 } } },
      series: [{
        type: 'bar', barMaxWidth: 46, cursor: 'pointer',
        data: filas.map(f => ({ value: Number(f.n), itemStyle: { color: COLOR_ESTADO[f.estado] ?? '#94A3B8', borderRadius: [6, 6, 0, 0] } })),
        label: { show: true, position: 'top', fontSize: 11, formatter: (p: any) => `${p.value} · prom. ${redondeo(filas[p.dataIndex].puntaje)}` },
      }],
    };
  });

  private clasesGrafica = computed(() => [...new Set((this.calidad()?.por_clasificacion ?? []).map(x => x.clasificacion))]);

  readonly graficaClases = computed<EChartsOption | null>(() => {
    const c = this.calidad();
    if (!c?.por_clasificacion?.length) return null;
    const clases = this.clasesGrafica();
    const estados = [...new Set(c.por_clasificacion.map(x => x.estado))];
    return {
      grid: { left: 4, right: 12, top: 30, bottom: 4, containLabel: true },
      legend: { top: 0, left: 0, itemWidth: 12, itemHeight: 8, textStyle: { fontSize: 11.5 } },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      xAxis: { type: 'value', minInterval: 1, splitLine: { lineStyle: { type: 'dashed', opacity: 0.5 } } },
      yAxis: { type: 'category', data: clases.map(textoClase), axisTick: { show: false } },
      series: estados.map(e => ({
        name: textoEstado(e), type: 'bar' as const, stack: 'total', barMaxWidth: 22, cursor: 'pointer',
        itemStyle: { color: COLOR_ESTADO[e] ?? '#94A3B8' },
        data: clases.map(k => Number(c.por_clasificacion.find(x => x.clasificacion === k && x.estado === e)?.n ?? 0)),
      })),
    };
  });

  readonly graficaTendencia = computed<EChartsOption | null>(() => {
    const t = [...(this.calidad()?.tendencia ?? [])].sort((a, b) => String(a.dia).localeCompare(String(b.dia)));
    if (!t.length) return null;
    return {
      grid: { left: 4, right: 8, top: 30, bottom: 4, containLabel: true },
      legend: { top: 0, left: 0, itemWidth: 12, itemHeight: 8, textStyle: { fontSize: 11.5 } },
      tooltip: { trigger: 'axis' },
      xAxis: { type: 'category', data: t.map(x => fechaCorta(String(x.dia)).substring(0, 5)), axisTick: { show: false } },
      yAxis: [
        { type: 'value', minInterval: 1, splitLine: { lineStyle: { type: 'dashed', opacity: 0.5 } } },
        { type: 'value', min: 0, max: 100, splitLine: { show: false } },
      ],
      series: [
        { name: 'Documentos', type: 'bar', data: t.map(x => Number(x.n)), barMaxWidth: 18, itemStyle: { color: '#2B59F0', borderRadius: [4, 4, 0, 0] } },
        {
          name: 'Calidad promedio', type: 'line', yAxisIndex: 1, smooth: true, symbolSize: 6, data: t.map(x => redondeo(x.puntaje)),
          itemStyle: { color: '#10B981' }, lineStyle: { width: 2 },
          markLine: {
            symbol: 'none', silent: true, lineStyle: { type: 'dashed', width: 1 },
            data: [
              { yAxis: this.umbralAcepta(), label: { formatter: 'acepta', fontSize: 10, position: 'insideEndTop' }, lineStyle: { color: '#10B981' } },
              { yAxis: this.umbralCuarentena(), label: { formatter: 'cuarentena', fontSize: 10, position: 'insideEndTop' }, lineStyle: { color: '#F59E0B' } },
            ],
          },
        },
      ],
    };
  });

  private peticion?: Subscription;
  private subida?: Subscription;

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        if (!empresa) return;
        this.envios.set([]);
        this.filtro.set(null);
        this.detalle.set(null);
        this.cargar();
      });
    });
    inject(DestroyRef).onDestroy(() => { this.peticion?.unsubscribe(); this.subida?.unsubscribe(); this.peticionCalidad?.unsubscribe(); });
  }

  cargar(): void {
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.peticion = forkJoin({
      archivos: this.api.archivos(500).pipe(catchError(e => { this.error.set(mensajeError(e, 'No se pudo cargar el historial de archivos')); return of([]); })),
      calidad: this.api.calidadDatos().pipe(catchError(() => of(null))),
    }).subscribe(r => {
      this.archivos.set(r.archivos as ArchivoFila[]);
      this.resumenCalidad.set(r.calidad as Calidad | null);
      if (this.hayRango()) this.cargarCalidad();
      else this.calidad.set(r.calidad as Calidad | null);
      this.cargando.set(false);
    });
  }

  cambiarRangoCalidad(desde: string, hasta: string): void {
    this.calidadDesde.set(desde);
    this.calidadHasta.set(hasta);
    this.cargarCalidad();
  }

  limpiarRangoCalidad(): void {
    this.cambiarRangoCalidad('', '');
  }

  /** Solo el tablero: cambiar el rango no recarga el historial ni los KPI. */
  private cargarCalidad(): void {
    const desde = this.calidadDesde(), hasta = this.calidadHasta();
    this.errorRango.set(null);
    this.peticionCalidad?.unsubscribe();
    if (desde && hasta && desde > hasta) {
      this.errorRango.set('La fecha inicial es posterior a la final.');
      return;
    }
    this.peticionCalidad = this.api.calidadDatos(desde, hasta).subscribe({
      next: c => this.calidad.set(c as Calidad),
      error: e => this.errorRango.set(mensajeError(e, 'No se pudo consultar ese rango')),
    });
  }

  // ── Recepción ──────────────────────────────────────────────────────────────
  elegir(): void {
    this.selector()?.nativeElement.click();
  }

  alElegir(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    this.recibir(input.files);
    input.value = '';
  }

  sobre(ev: DragEvent): void {
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
    this.arrastrando.set(true);
  }

  salir(ev: DragEvent): void {
    // Solo al salir de la zona (no al pasar sobre sus hijos).
    const zona = ev.currentTarget as HTMLElement;
    if (!ev.relatedTarget || !zona.contains(ev.relatedTarget as Node)) this.arrastrando.set(false);
  }

  soltar(ev: DragEvent): void {
    ev.preventDefault();
    this.arrastrando.set(false);
    this.recibir(ev.dataTransfer?.files ?? null);
  }

  teclaZona(ev: KeyboardEvent): void {
    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); this.elegir(); }
  }

  /** Ctrl+V con archivos (p. ej. una foto de factura copiada) fuera de un campo de texto. */
  pegar(ev: ClipboardEvent): void {
    const destino = ev.target as HTMLElement | null;
    if (destino && (destino.tagName === 'INPUT' || destino.tagName === 'TEXTAREA' || destino.isContentEditable)) return;
    const files = ev.clipboardData?.files;
    if (files?.length) { ev.preventDefault(); this.recibir(files); }
  }

  /** Envía cada archivo en su propia petición (dos a la vez): un archivo malo no tumba a los demás. */
  recibir(lista: FileList | File[] | null): void {
    const files = Array.from(lista ?? []);
    if (!files.length) return;
    const nuevos: Envio[] = files.map(f => {
      const clave = `e${++this.consecutivo}`;
      this.archivosPorClave.set(clave, f);
      const error = f.size === 0 ? 'El archivo está vacío' : f.size > MAX_BYTES ? `Supera el máximo de 60 MB (${tamano(f.size)})` : undefined;
      return { clave, nombre: f.name, tamano: f.size, estado: error ? 'ERROR' : 'ESPERA', error } as Envio;
    });
    this.envios.update(e => [...nuevos, ...e]);
    const cola = nuevos.filter(n => n.estado === 'ESPERA');
    if (!cola.length) return;
    this.subida = from(cola).pipe(
      mergeMap(n => {
        this.actualizar(n.clave, { estado: 'ENVIANDO' });
        const archivo = this.archivosPorClave.get(n.clave)!;
        return this.api.subirArchivos([archivo]).pipe(
          map(r => ({ clave: n.clave, resultado: (r as unknown as Recibido[])[0], error: undefined as string | undefined })),
          catchError(e => of({ clave: n.clave, resultado: undefined, error: mensajeError(e, 'No se pudo recibir el archivo') })),
        );
      }, 2),
      finalize(() => { this.cargar(); this.ctx.avisarCambios(); }),
    ).subscribe(r => {
      this.archivosPorClave.delete(r.clave);
      this.actualizar(r.clave, r.resultado ? { estado: 'LISTO', resultado: r.resultado } : { estado: 'ERROR', error: r.error });
    });
  }

  private actualizar(clave: string, cambios: Partial<Envio>): void {
    this.envios.update(lista => lista.map(e => (e.clave === clave ? { ...e, ...cambios } : e)));
  }

  quitarEnvio(clave: string): void {
    this.envios.update(lista => lista.filter(e => e.clave !== clave));
  }

  limpiarEnvios(): void {
    this.envios.update(lista => lista.filter(e => e.estado === 'ESPERA' || e.estado === 'ENVIANDO'));
  }

  // ── Historial y detalle ────────────────────────────────────────────────────
  verDetalle(a: ArchivoFila): void {
    this.detalle.set(a);
  }

  /** Abre el detalle del archivo de un envío (si es duplicado, el que ya estaba). */
  verArchivoDeEnvio(r: Recibido): void {
    const ya = this.archivos().find(a => a.id === r.archivo_id);
    this.detalle.set(ya ?? {
      id: r.archivo_id, sha256: r.sha256, nombre: r.nombre, clasificacion: r.clasificacion, canal: 'WEB',
      estado: r.estado === 'DUPLICADO' ? 'RECIBIDO' : r.estado, mensaje: r.mensaje, tamano: 0, recibido_en: new Date().toISOString(), recibido_por: null,
    });
  }

  descargar(a: ArchivoFila): void {
    this.api.archivoOriginal(a.id).subscribe({
      next: b => descargarBlob(b, a.nombre),
      error: e => void Swal.fire({ icon: 'error', title: 'No se pudo descargar', text: mensajeError(e) }),
    });
  }

  filtrar(f: FiltroHistorial | null): void {
    this.filtro.set(f);
    this.pestana.set('historial');
  }

  clicClases(ev: ECElementEvent): void {
    const clase = this.clasesGrafica()[Number(ev.dataIndex)];
    if (!clase) return;
    const estado = this.calidad()?.por_clasificacion.find(x => x.clasificacion === clase && textoEstado(x.estado) === ev.seriesName)?.estado;
    this.filtrar({ etiqueta: `${textoClase(clase)}${estado ? ' · ' + textoEstado(estado) : ''}`, clasificaciones: [clase], estado });
  }

  clicEstados(ev: ECElementEvent): void {
    // Los estados de la gráfica son de DOCUMENTOS; el historial es de ARCHIVOS: se filtra el equivalente.
    const e = this.estadosOrdenados()[Number(ev.dataIndex)]?.estado;
    if (e === 'CUARENTENA') this.filtrar({ etiqueta: 'Archivos en cuarentena', estado: 'CUARENTENA' });
    else if (e === 'ACEPTADO') this.filtrar({ etiqueta: 'Archivos procesados', estado: 'PROCESADO' });
    else if (e) this.filtrar({ etiqueta: 'Facturas XML', clasificaciones: ['UBL_INVOICE', 'UBL_CREDIT_NOTE', 'ATTACHED_DOCUMENT', 'ZIP'] });
  }

  irAMigracion(): void {
    void this.router.navigate(['/dashboard/contabilidad/migracion']);
  }

  irACompras(id?: string | null): void {
    void this.router.navigate(['/dashboard/contabilidad/compras'], id ? { queryParams: { id } } : {});
  }

  // ── Presentación ───────────────────────────────────────────────────────────
  chipEstado(e: string | null | undefined): string { return chip(tonoEstado(e)); }
  tonoPuntaje(p: number): string { return tonoPuntaje(p, this.umbrales()); }
  docId(d: DocumentoLeido): string { return d.canonical_id ?? d.id ?? ''; }

  /** Fecha del mensaje de duplicado ("Este archivo ya se había recibido el 2026-09-27T16:07:11: …"). */
  cuandoDuplicado(m: string | null): string {
    const iso = /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)/.exec(m ?? '')?.[1];
    return iso ? fechaHora(iso) : 'antes';
  }

  promedioFuente(v: number | null | undefined): string {
    return v === null || v === undefined ? '—' : String(redondeo(v));
  }

  numero(v: number | null | undefined): number {
    return Number(v ?? 0);
  }

  textoTipoDoc(d: DocumentoLeido): string {
    const t = d.tipo ?? d.schema_name ?? 'Documento';
    return t === 'FACTURA' || t === 'Invoice' ? 'Factura' : t === 'NOTA_CREDITO' ? 'Nota crédito' : t === 'NOTA_DEBITO' ? 'Nota débito' : titulo(t);
  }

  iconoEnvio(e: Envio): string {
    if (e.estado === 'ENVIANDO' || e.estado === 'ESPERA') return 'hourglass_top';
    if (e.estado === 'ERROR') return 'error';
    const r = e.resultado!;
    return r.estado === 'DUPLICADO' ? 'content_copy' : r.estado === 'CUARENTENA' ? 'shield' : r.estado === 'ERROR' ? 'error' : 'check_circle';
  }

  tonoEnvio(e: Envio): string {
    if (e.estado === 'ENVIANDO' || e.estado === 'ESPERA') return 'info';
    if (e.estado === 'ERROR') return 'danger';
    return tonoEstado(e.resultado!.estado);
  }
}

function redondeo(v: number | null | undefined): number {
  return Math.round(Number(v ?? 0) * 10) / 10;
}

function titulo(t: string): string {
  const s = (t ?? '').toLowerCase().replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
