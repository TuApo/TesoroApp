/**
 * Salud › Radicación › Carga masiva ARL (reunion funcional 2026-11-24, S-3).
 *
 * Natalia sube los ACTIVOS de la ARL (su base de ingresos real: «la ARL nunca se equivoca») y la
 * pantalla cruza la fecha de ingreso de la ARL contra la del contrato que tiene la plataforma
 * (contratacion, o nomina si su ingreso es posterior: la regla del autollenado). Solo señala las
 * diferencias para revisarlas.
 *
 * MODO PRUEBA: la plantilla de la ARL aun no llega, asi que las columnas se eligen a mano (con una
 * sugerencia por el nombre). NADA SE GUARDA: el archivo se lee en el navegador y el cruce solo LEE
 * contratacion y nomina.
 *
 * Tambien acepta el PDF de la ARL (certificado o consolidado): se lee como en Seleccion y Contratacion ›
 * Carga masiva de ARL (mismas funciones de cedulas y fecha de inicio de afiliacion), sin tocar esa pantalla.
 */
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import * as XLSX from 'xlsx';

import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import type { ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import { CargaArlService, FilaCruceArl } from './carga-arl.service';
import {
  CAMPOS_ARL,
  CampoArl,
  Celda,
  ESTADOS_A_REVISAR,
  ETIQUETA_ESTADO,
  EstadoCruceArl,
  FilaArchivoArl,
  MapeoArl,
  adivinarMapeo,
  enLotes,
  esPdf,
  fechaLegible,
  filasDesdeTextoPdf,
  filaDeEncabezados,
  interpretarFilas,
  resumenArchivo,
  textoDiferencia,
  tonoEstado,
} from './carga-arl.utils';

/** Filas por envio al servidor (acepta 3000). */
export const FILAS_POR_ENVIO = 2000;
/** Tope del archivo: mas que esto no es una base de activos de la ARL. */
export const MAX_FILAS_ARCHIVO = 60000;
/** Filas de la vista previa. */
export const FILAS_VISTA_PREVIA = 8;

/** Una fila del resultado: lo del archivo + lo del cruce. */
export interface FilaResultadoArl extends FilaCruceArl {
  filaExcel: number;
  nombre: string;
  tipoDocumento: string;
}

type Filtro = 'REVISAR' | 'TODAS' | EstadoCruceArl;

function mensajeError(e: unknown, porDefecto: string): string {
  const err = e as { error?: { error?: string; message?: string }; status?: number } | null;
  return err?.error?.error || err?.error?.message || porDefecto;
}

@Component({
  selector: 'app-carga-arl',
  standalone: true,
  imports: [
    FormsModule,
    RouterLink,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatIconModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
    TablaEstandarComponent,
  ],
  templateUrl: './carga-arl.component.html',
  styleUrls: ['../gestion-incapacidades.comun.css', './carga-arl.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CargaArlComponent {
  private readonly srv = inject(CargaArlService);
  private readonly destroyRef = inject(DestroyRef);

  readonly rutaRadicacion = '/dashboard/disabilities/radicacion';
  readonly campos = CAMPOS_ARL;
  readonly etiquetaEstado = ETIQUETA_ESTADO;
  readonly fechaLegible = fechaLegible;
  readonly tolerancias: readonly { valor: number; texto: string }[] = [
    { valor: 0, texto: 'Exacta (mismo día)' },
    { valor: 1, texto: '1 día' },
    { valor: 3, texto: '3 días' },
    { valor: 7, texto: '7 días' },
  ];

  // ── 1. Archivo ─────────────────────────────────────────────────────────
  readonly nombreArchivo = signal('');
  readonly leyendo = signal(false);
  readonly errorArchivo = signal('');
  readonly hojas = signal<string[]>([]);
  readonly hoja = signal('');
  private libro: XLSX.WorkBook | null = null;
  /** Filas crudas de la hoja elegida. */
  readonly crudas = signal<Celda[][]>([]);
  readonly filaEncabezado = signal(0);
  readonly mapeo = signal<MapeoArl>({ documento: null, fechaIngreso: null, nombre: null, tipoDocumento: null });
  /** Filas leidas de un PDF de la ARL (null = el archivo es Excel/CSV y manda el mapeo). */
  readonly filasPdf = signal<FilaArchivoArl[] | null>(null);
  readonly hayArchivo = computed(() => this.crudas().length > 0 || this.filasPdf() !== null);

  readonly encabezados = computed(() => {
    const fila = this.crudas()[this.filaEncabezado()] ?? [];
    const ancho = Math.max(fila.length, ...this.crudas().slice(0, 50).map((f) => f.length));
    return Array.from({ length: ancho }, (_, i) => {
      const t = String(fila[i] ?? '').trim();
      return { indice: i, texto: t ? `${this.letra(i)} · ${t}` : `Columna ${this.letra(i)}` };
    });
  });

  /** Opciones de la fila de encabezados (las 15 primeras). */
  readonly opcionesEncabezado = computed(() =>
    this.crudas().slice(0, 15).map((f, i) => ({
      indice: i,
      texto: `Fila ${i + 1}: ${f.filter((c) => c !== null && c !== undefined && String(c).trim() !== '').slice(0, 4).map((c) => String(c).trim()).join(' · ') || '(vacía)'}`,
    })),
  );

  readonly filasArchivo = computed<FilaArchivoArl[]>(() => {
    const pdf = this.filasPdf();
    if (pdf) return pdf;
    return this.crudas().length ? interpretarFilas(this.crudas(), this.filaEncabezado(), this.mapeo()) : [];
  });
  readonly resumen = computed(() => resumenArchivo(this.filasArchivo()));
  readonly vistaPrevia = computed(() => this.filasArchivo().slice(0, FILAS_VISTA_PREVIA));
  readonly mapeoCompleto = computed(
    () => this.filasPdf() !== null || (this.mapeo().documento !== null && this.mapeo().fechaIngreso !== null),
  );

  // ── 2. Cruce ───────────────────────────────────────────────────────────
  readonly tolerancia = signal(0);
  readonly cruzando = signal(false);
  readonly progreso = signal(0);
  readonly errorCruce = signal('');
  readonly resultado = signal<FilaResultadoArl[] | null>(null);
  readonly toleranciaUsada = signal(0);
  readonly filtro = signal<Filtro>('REVISAR');

  readonly puedeCruzar = computed(
    () => this.mapeoCompleto() && this.resumen().total > 0 && !this.cruzando() && !this.leyendo(),
  );

  readonly conteo = computed(() => {
    const c: Record<EstadoCruceArl, number> = {
      COINCIDE: 0, DIFERENTE: 0, SIN_CONTRATO: 0, SIN_FECHA_CONTRATO: 0, SIN_FECHA_ARL: 0, SIN_DOCUMENTO: 0,
    };
    for (const f of this.resultado() ?? []) c[f.estado] = (c[f.estado] ?? 0) + 1;
    return c;
  });
  readonly aRevisar = computed(() => ESTADOS_A_REVISAR.reduce((s, e) => s + this.conteo()[e], 0));

  readonly filasVisibles = computed(() => {
    const todas = this.resultado() ?? [];
    const f = this.filtro();
    if (f === 'TODAS') return todas;
    if (f === 'REVISAR') return todas.filter((r) => ESTADOS_A_REVISAR.includes(r.estado));
    return todas.filter((r) => r.estado === f);
  });

  readonly chips: readonly { filtro: Filtro; texto: string; tono: string }[] = [
    { filtro: 'REVISAR', texto: 'Para revisar', tono: 'peligro' },
    { filtro: 'DIFERENTE', texto: ETIQUETA_ESTADO.DIFERENTE, tono: 'peligro' },
    { filtro: 'SIN_CONTRATO', texto: ETIQUETA_ESTADO.SIN_CONTRATO, tono: 'aviso' },
    { filtro: 'SIN_FECHA_CONTRATO', texto: ETIQUETA_ESTADO.SIN_FECHA_CONTRATO, tono: 'aviso' },
    { filtro: 'COINCIDE', texto: ETIQUETA_ESTADO.COINCIDE, tono: 'ok' },
    { filtro: 'SIN_FECHA_ARL', texto: ETIQUETA_ESTADO.SIN_FECHA_ARL, tono: 'neutro' },
    { filtro: 'SIN_DOCUMENTO', texto: ETIQUETA_ESTADO.SIN_DOCUMENTO, tono: 'neutro' },
    { filtro: 'TODAS', texto: 'Todas', tono: 'neutro' },
  ];

  cuantas(f: Filtro): number {
    if (f === 'TODAS') return this.resultado()?.length ?? 0;
    if (f === 'REVISAR') return this.aRevisar();
    return this.conteo()[f];
  }

  readonly idFila = (f: FilaResultadoArl) => `${f.filaExcel}`;

  readonly columnas: ColumnaTabla<FilaResultadoArl>[] = [
    { id: 'fila', header: 'Fila', align: 'right', ancho: '56px', tarjeta: 'meta', prioridad: 3, valor: (f) => f.filaExcel },
    {
      id: 'estado', header: 'Resultado', tarjeta: 'badge', minAncho: '150px',
      valor: (f) => ETIQUETA_ESTADO[f.estado],
      badge: (f) => ({ texto: ETIQUETA_ESTADO[f.estado], tono: tonoEstado(f.estado) }),
    },
    { id: 'documento', header: 'Documento', tarjeta: 'titulo', valor: (f) => f.documento || '' },
    { id: 'nombre', header: 'Nombre (ARL)', tarjeta: 'subtitulo', prioridad: 2, minAncho: '160px', valor: (f) => f.nombre },
    {
      id: 'ingresoArl', header: 'Ingreso ARL', tarjeta: 'meta',
      valor: (f) => f.ingreso_arl ?? '', formato: (f) => fechaLegible(f.ingreso_arl) || '—', copiaTexto: (f) => fechaLegible(f.ingreso_arl),
    },
    {
      id: 'ingresoPlataforma', header: 'Ingreso plataforma', tarjeta: 'meta',
      valor: (f) => f.ingreso_plataforma ?? '', formato: (f) => fechaLegible(f.ingreso_plataforma) || '—',
      copiaTexto: (f) => fechaLegible(f.ingreso_plataforma),
    },
    {
      id: 'diferencia', header: 'Diferencia', align: 'right', tarjeta: 'meta', minAncho: '120px',
      valor: (f) => f.diferencia_dias, formato: (f) => textoDiferencia(f.diferencia_dias) || '—',
    },
    {
      id: 'fuente', header: 'Tomado de', tarjeta: 'meta', prioridad: 2,
      valor: (f) => (f.fuente === 'NOMINA' ? 'Nómina' : f.fuente === 'CONTRATACION' ? 'Contratación' : '—'),
    },
    { id: 'contrato', header: 'Contrato', prioridad: 3, tarjeta: 'meta', valor: (f) => f.contratacion_codigo ?? '' },
    {
      id: 'centro', header: 'Centro de costo / finca', prioridad: 2, tarjeta: 'cuerpo', minAncho: '150px',
      valor: (f) => (f.fuente === 'NOMINA' ? f.nomina_finca : f.contratacion_centro_costo) ?? '',
    },
    {
      id: 'contratacion', header: 'Ingreso en contratación', prioridad: 3, tarjeta: 'cuerpo',
      valor: (f) => f.contratacion_ingreso ?? '', formato: (f) => fechaLegible(f.contratacion_ingreso) || '—',
      copiaTexto: (f) => fechaLegible(f.contratacion_ingreso),
    },
    {
      id: 'nomina', header: 'Ingreso en nómina', prioridad: 3, tarjeta: 'cuerpo',
      valor: (f) => f.nomina_ingreso ?? '',
      formato: (f) => (fechaLegible(f.nomina_ingreso) || '—') + (f.nomina_retiro ? ` (retiro ${fechaLegible(f.nomina_retiro)})` : ''),
      copiaTexto: (f) => fechaLegible(f.nomina_ingreso),
    },
  ];

  // ── Archivo ────────────────────────────────────────────────────────────

  /** Letra de columna de Excel (0 -> A, 26 -> AA). */
  letra(i: number): string {
    let n = i + 1;
    let s = '';
    while (n > 0) {
      const r = (n - 1) % 26;
      s = String.fromCharCode(65 + r) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  async elegirArchivo(evento: Event): Promise<void> {
    const input = evento.target as HTMLInputElement;
    const archivo = input.files?.[0];
    input.value = '';
    if (!archivo) return;
    await this.leerArchivo(archivo);
  }

  /** Lee el Excel/CSV en el navegador (nada sube al servidor). */
  async leerArchivo(archivo: File): Promise<void> {
    this.limpiarResultado();
    this.errorArchivo.set('');
    this.nombreArchivo.set(archivo.name);
    this.filasPdf.set(null);
    this.leyendo.set(true);
    if (esPdf(archivo.name, archivo.type)) {
      try {
        this.libro = null;
        this.hojas.set([]);
        this.crudas.set([]);
        const filas = filasDesdeTextoPdf(await this.textoDelPdf(archivo));
        this.filasPdf.set(filas);
        if (!filas.length) {
          this.errorArchivo.set('El PDF no trae cédulas legibles (¿es una imagen escaneada?). Pide a la ARL el Excel de activos.');
        }
      } catch {
        this.filasPdf.set(null);
        this.errorArchivo.set('No se pudo leer el PDF.');
      } finally {
        this.leyendo.set(false);
      }
      return;
    }
    try {
      const datos = await archivo.arrayBuffer();
      this.libro = XLSX.read(datos, { type: 'array', cellDates: true, dense: true });
      const nombres = this.libro.SheetNames ?? [];
      if (!nombres.length) throw new Error('vacio');
      this.hojas.set(nombres);
      this.cambiarHoja(nombres[0]);
    } catch {
      this.libro = null;
      this.hojas.set([]);
      this.crudas.set([]);
      this.errorArchivo.set('No se pudo leer el archivo. Sube un Excel (.xlsx, .xls) o un .csv.');
    } finally {
      this.leyendo.set(false);
    }
  }

  /** Texto de todas las paginas del PDF (pdfjs perezoso; el mismo worker que usa Correos). */
  private async textoDelPdf(archivo: File): Promise<string> {
    const pdfjs = await import('pdfjs-dist');
    if (!pdfjs.GlobalWorkerOptions.workerPort) {
      pdfjs.GlobalWorkerOptions.workerPort = new Worker(
        // Ruta relativa: el bundler de workers no resuelve especificadores de paquete.
        new URL('../../../../../../../../node_modules/pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url),
        { type: 'module' },
      );
    }
    const tarea = pdfjs.getDocument({ data: new Uint8Array(await archivo.arrayBuffer()) });
    try {
      const pdf = await tarea.promise;
      const paginas: string[] = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        const contenido = await (await pdf.getPage(n)).getTextContent();
        paginas.push(contenido.items.map((i) => ('str' in i ? i.str : '')).join(' '));
      }
      return paginas.join('\n');
    } finally {
      void tarea.destroy();
    }
  }

  cambiarHoja(nombre: string): void {
    this.limpiarResultado();
    this.hoja.set(nombre);
    const hoja = this.libro?.Sheets[nombre];
    const filas = hoja
      ? (XLSX.utils.sheet_to_json<Celda[]>(hoja, { header: 1, raw: true, defval: null, blankrows: false }) as Celda[][])
      : [];
    if (filas.length > MAX_FILAS_ARCHIVO + 15) {
      this.crudas.set([]);
      this.errorArchivo.set(`La hoja tiene ${filas.length} filas; el tope es ${MAX_FILAS_ARCHIVO}. Divide el archivo.`);
      return;
    }
    this.errorArchivo.set(filas.length ? '' : 'La hoja está vacía.');
    this.crudas.set(filas);
    const enc = filaDeEncabezados(filas);
    this.filaEncabezado.set(enc);
    this.mapeo.set(adivinarMapeo(filas[enc] ?? []));
  }

  cambiarEncabezado(i: number): void {
    this.limpiarResultado();
    this.filaEncabezado.set(i);
    this.mapeo.set(adivinarMapeo(this.crudas()[i] ?? []));
  }

  cambiarCampo(campo: CampoArl, indice: number | null): void {
    this.limpiarResultado();
    const actual = { ...this.mapeo() };
    // Una columna para un solo campo: si otro la tenia, la suelta.
    if (indice !== null) {
      for (const c of Object.keys(actual) as CampoArl[]) {
        if (c !== campo && actual[c] === indice) actual[c] = null;
      }
    }
    actual[campo] = indice;
    this.mapeo.set(actual);
  }

  quitarArchivo(): void {
    this.libro = null;
    this.filasPdf.set(null);
    this.nombreArchivo.set('');
    this.hojas.set([]);
    this.hoja.set('');
    this.crudas.set([]);
    this.errorArchivo.set('');
    this.limpiarResultado();
  }

  private limpiarResultado(): void {
    this.resultado.set(null);
    this.errorCruce.set('');
    this.progreso.set(0);
  }

  // ── Cruce ──────────────────────────────────────────────────────────────

  /**
   * Manda las filas en lotes (el gateway corta a los 30 s) y junta el resultado en el orden del archivo.
   * Las filas sin documento o sin fecha tambien van: el servidor las marca y salen en el resumen.
   */
  async cruzar(): Promise<void> {
    if (!this.puedeCruzar()) return;
    const filas = this.filasArchivo();
    const tolerancia = this.tolerancia();
    this.errorCruce.set('');
    this.resultado.set(null);
    this.cruzando.set(true);
    this.progreso.set(0);
    const salida: FilaResultadoArl[] = [];
    try {
      const lotes = enLotes(filas, FILAS_POR_ENVIO);
      for (let i = 0; i < lotes.length; i++) {
        const lote = lotes[i];
        const r = await firstValueFrom(
          this.srv
            .cruzar(lote.map((f) => ({ documento: f.documento, ingreso_arl: f.fechaIngreso ?? '' })), tolerancia)
            .pipe(takeUntilDestroyed(this.destroyRef)),
        );
        r.filas.forEach((cruce, j) => {
          const f = lote[j];
          salida.push({ ...cruce, filaExcel: f.filaExcel, nombre: f.nombre, tipoDocumento: f.tipoDocumento });
        });
        this.progreso.set(Math.round(((i + 1) / lotes.length) * 100));
      }
      this.toleranciaUsada.set(tolerancia);
      this.filtro.set('REVISAR');
      this.resultado.set(salida);
    } catch (e) {
      this.errorCruce.set(mensajeError(e, 'No se pudo cruzar con la plataforma. Inténtalo de nuevo.'));
    } finally {
      this.cruzando.set(false);
    }
  }
}
