import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';

import {
  AccionMasiva,
  BadgeCelda,
  ColumnaTabla,
  TABLA_ESTANDAR,
} from '@/app/shared/components/tabla-estandar';
import {
  ARLS,
  TIPOS_COTIZANTE,
  TIPO_DOCUMENTO_ARL,
  TipoCotizante,
  fechaCorta,
} from '../recruitment-pipeline/arl.rules';
import { PORCENTAJE_POR_CLASE, claseRomana, porcentajeTexto } from '../recruitment-pipeline/arl-cargo';
import {
  CRUCES_CORREGIBLES_ARL,
  CRUCES_SUBIBLES_ARL,
  EstadoCruceArl,
  MAX_ARCHIVOS_LOTE,
  MAX_CEDULAS_TEXTO,
  TAM_MAX_ARCHIVO,
  armarTandas,
  avisoFechaIngreso,
  cedulasDelTexto,
  emparejarArchivos,
  entradaZipEsPdf,
  esErrorDeIdentidad,
  esPdfPorNombre,
  esZipPorNombre,
  itemParaSubir,
  leerClase,
  leerPorcentaje,
  motivoNoSubibleArl,
  nombreBase,
  proponerDatosArl,
  tamanoLegible,
} from './arl-masivo.util';
import { ArlMasivoService, ItemLoteArl, LoteArl } from './arl-masivo.service';

/** Una fila de la revisión: el ítem del backend + el PDF que está en el navegador. */
export interface FilaArl extends Omit<ItemLoteArl, 'porcentaje_cotizacion'> {
  porcentaje_cotizacion: number | null;
  /** El PDF leído en esta pantalla (no viaja al backend hasta subir). */
  archivoLocal: File | null;
  /** Texto del PDF (capa de texto; vacío en un escaneo). */
  texto: string;
  /** Bytes, para armar las tandas. */
  tamano: number;
  /** La cédula aparece en el texto del PDF; null si no hay texto que mirar. */
  cedula_en_pdf: boolean | null;
  /** De dónde salió la clase propuesta. */
  origen_clase: 'PDF' | 'CARGO' | null;
  /** El operador la sacó del lote. */
  excluida: boolean;
  /** Corrigiendo la cédula (petición en vuelo). */
  corrigiendo: boolean;
  /** Por qué se carga aunque el PDF no muestre la cédula ni el nombre (cotejo de identidad). */
  justificacion?: string | null;
}

type Fase = 'inicio' | 'leyendo' | 'revision' | 'subiendo' | 'fin';

const ETIQUETA_CRUCE: Record<EstadoCruceArl, string> = {
  OK: 'Listo',
  AVISO: 'Revisar',
  SIN_CEDULA: 'Sin cédula',
  SIN_CANDIDATO: 'No registrada',
  VARIAS_CEDULAS: 'Varias cédulas',
  SIN_PROCESO: 'Sin proceso',
  PROCESO_CERRADO: 'Proceso cerrado',
  FUERA_DE_ALCANCE: 'Otra oficina',
};

/** PDF que se leen a la vez con pdf.js (el resto espera turno). */
const LECTURAS_EN_PARALELO = 4;

/**
 * Páginas que se leen de cada PDF. Es solo la capa de texto (barato): un consolidado de la ARL
 * con ~15 personas por página llega al tope de cédulas mucho antes. Si el PDF trae más, se avisa.
 */
const MAX_PAGINAS_TEXTO = 200;

/** Texto de un PDF y cómo terminó la lectura. */
interface LecturaPdf {
  texto: string;
  /** pdf.js no lo pudo abrir (dañado, con clave…): no es lo mismo que un escaneo sin texto. */
  fallo: boolean;
  /** El PDF tiene más páginas de las que se leyeron. */
  paginas: number;
}

/**
 * Carga masiva de certificados ARL.
 *
 * Copia el flujo de Exámenes masivos:
 *  1. Se arrastran los PDF o un ZIP (se abre aquí con JSZip). De cada PDF se lee el
 *     texto con pdf.js: de ahí salen los datos propuestos y, si el nombre no trae
 *     cédula, las cédulas de un certificado CONSOLIDADO (varias personas).
 *  2. ms-hr cruza cada cédula con la persona y su proceso más reciente. Una persona ya
 *     contratada SÍ entra: se actualiza el paso ARL (no el % de su contrato).
 *  3. Se revisa por fila: ARL, fecha de inicio, tipo de cotizante, clase y % (si el
 *     certificado no los trae, los del cargo de la remisión). La fecha de inicio distinta
 *     de la de ingreso solo avisa: el bloqueo sigue al contratar.
 *  4. Se confirma y se sube por tandas: el PDF va al expediente (tipo 30, etiquetado con
 *     el proceso) y los datos al paso ARL del proceso, con las mismas validaciones del paso.
 */
@Component({
  selector: 'app-arl-masivo',
  standalone: true,
  imports: [
    DatePipe,
    RouterLink,
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    MatTooltipModule,
    ...TABLA_ESTANDAR,
  ],
  templateUrl: './arl-masivo.component.html',
  styleUrl: './arl-masivo.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ArlMasivoComponent implements OnInit, OnDestroy {
  private readonly api = inject(ArlMasivoService);

  /**
   * Worker de pdf.js PROPIO de esta pantalla, pasado a cada `getDocument({ worker })`. Con el
   * worker global (`GlobalWorkerOptions.workerPort`) cada `destroy()` de una lectura destruía el
   * worker compartido y las lecturas en paralelo fallaban («Worker was destroyed») dejando el
   * texto vacío sin aviso. Uno pasado a mano no lo destruye la lectura: se cierra al salir.
   */
  private pdfWorker: any = null;
  private webWorker: Worker | null = null;

  readonly ARLS = ARLS;
  readonly TIPOS = TIPOS_COTIZANTE;
  readonly CLASES = [1, 2, 3, 4, 5];
  /** Tipo documental del certificado en el expediente (el mismo del paso ARL). */
  readonly TIPO_DOC = TIPO_DOCUMENTO_ARL;
  readonly claseRomana = claseRomana;
  readonly fechaCorta = fechaCorta;
  readonly tamanoLegible = tamanoLegible;
  readonly avisoFechaIngreso = avisoFechaIngreso;
  readonly TAM_MAX_TEXTO = tamanoLegible(TAM_MAX_ARCHIVO);

  // ── Estado ────────────────────────────────────────────────────────────

  readonly fase = signal<Fase>('inicio');
  readonly arrastrando = signal(false);
  readonly error = signal('');
  /** Archivos que no entraron al lote y por qué. */
  readonly avisosLectura = signal<string[]>([]);
  readonly lote = signal<LoteArl | null>(null);
  readonly filas = signal<FilaArl[]>([]);
  /** ARL del lote: se propone donde el PDF no la dice. */
  readonly arl = signal('');
  readonly arlParaTodas = signal('');
  readonly fechaParaTodas = signal('');
  readonly tipoParaTodas = signal<TipoCotizante | ''>('');
  readonly leidos = signal({ hechos: 0, total: 0 });
  readonly progreso = signal({ hechos: 0, total: 0 });
  readonly deteniendo = signal(false);
  readonly recientes = signal<LoteArl[]>([]);
  private detener = false;

  // ── Derivados ─────────────────────────────────────────────────────────

  /** Filas que van a subirse: se cruzaron, no se quitaron y no están subidas (ni subiéndose en otra petición). */
  readonly porSubir = computed(() =>
    this.filas().filter((f) => !f.excluida && f.estado_carga !== 'SUBIDO' && f.estado_carga !== 'SUBIENDO'
      && CRUCES_SUBIBLES_ARL.includes(f.estado_cruce)));

  /** De esas, las que aún no están listas (sin ARL, sin fecha, clase y % que no casan…). */
  readonly incompletas = computed(() => this.porSubir().filter((f) => !!motivoNoSubibleArl(f)));

  /** De las que van a subirse, cuántas tienen la fecha de inicio distinta de la de ingreso. */
  readonly conFechaDistinta = computed(() =>
    this.porSubir().filter((f) => !!avisoFechaIngreso(f.fecha_inicio_afiliacion, f.fecha_ingreso)).length);

  readonly sinCruce = computed(() =>
    this.filas().filter((f) => !f.excluida && !CRUCES_SUBIBLES_ARL.includes(f.estado_cruce)).length);

  readonly subidas = computed(() => this.filas().filter((f) => f.estado_carga === 'SUBIDO').length);
  readonly fallidas = computed(() => this.filas().filter((f) => f.estado_carga === 'ERROR').length);

  readonly pct = computed(() => {
    const p = this.progreso();
    return p.total ? Math.round((p.hechos / p.total) * 100) : 0;
  });

  readonly bloqueada = computed(() => this.fase() === 'subiendo' || this.fase() === 'leyendo');

  // ── Tabla ─────────────────────────────────────────────────────────────

  readonly idFila = (f: FilaArl) => f.id;

  readonly claseFila = (f: FilaArl): string => {
    if (f.excluida) return 'te-fila--atenuada';
    if (f.estado_carga === 'SUBIDO') return 'te-fila--ok';
    if (f.estado_carga === 'ERROR') return 'te-fila--peligro';
    if (!CRUCES_SUBIBLES_ARL.includes(f.estado_cruce)) return 'te-fila--alerta';
    return '';
  };

  readonly columnas: ColumnaTabla<FilaArl>[] = [
    { id: 'persona', header: 'Persona', valor: (f) => f.nombre, tarjeta: 'titulo', minAncho: '170px',
      formato: (f) => f.nombre || '—' },
    { id: 'cedula', header: 'Cédula', valor: (f) => f.cedula, tarjeta: 'subtitulo', interactiva: true, minAncho: '130px' },
    { id: 'archivo', header: 'Archivo', valor: (f) => f.archivo, minAncho: '180px', tarjeta: 'meta', prioridad: 2 },
    { id: 'cruce', header: 'Cruce', valor: (f) => ETIQUETA_CRUCE[f.estado_cruce] ?? f.estado_cruce,
      badge: (f) => this.badgeCruce(f), align: 'center', tarjeta: 'badge' },
    // El error de la subida manda sobre el detalle del cruce: es lo que hay que arreglar.
    { id: 'detalle', header: 'Detalle', minAncho: '220px', prioridad: 2, tarjeta: 'cuerpo',
      valor: (f) => this.textoDetalle(f), interactiva: true },
    { id: 'oficina', header: 'Oficina', valor: (f) => f.oficina, prioridad: 3 },
    { id: 'arl', header: 'ARL', valor: (f) => f.arl_nombre, interactiva: true, minAncho: '150px' },
    { id: 'fecha', header: 'Fecha inicio afiliación', valor: (f) => f.fecha_inicio_afiliacion,
      interactiva: true, minAncho: '150px' },
    { id: 'ingreso', header: 'Fecha ingreso', valor: (f) => f.fecha_ingreso,
      formato: (f) => fechaCorta(f.fecha_ingreso), prioridad: 2 },
    { id: 'tipo', header: 'Tipo cotizante', valor: (f) => f.tipo_cotizante, interactiva: true, minAncho: '140px' },
    { id: 'clase', header: 'Clase', valor: (f) => f.clase_riesgo, interactiva: true, minAncho: '90px', align: 'center' },
    { id: 'porcentaje', header: '% cotización', valor: (f) => f.porcentaje_cotizacion, interactiva: true,
      minAncho: '110px', align: 'right' },
    { id: 'carga', header: 'Carga', valor: (f) => this.textoCarga(f), badge: (f) => this.badgeCarga(f),
      align: 'center', minAncho: '120px' },
    { id: 'proceso', header: 'Proceso', valor: (f) => f.proceso_id, align: 'right', prioridad: 3 },
  ];

  readonly acciones: AccionMasiva<FilaArl>[] = [
    {
      id: 'tipo', etiqueta: 'Poner tipo de cotizante', icono: 'badge', tono: 'primario',
      aplicaA: (f) => this.editable(f),
      confirmar: {
        titulo: (fs) => `Tipo de cotizante para ${fs.length} fila(s)`,
        texto: 'Se pone en pantalla; no se sube nada hasta confirmar la carga.',
        icono: 'question',
        opciones: {
          etiqueta: 'Tipo de cotizante',
          valores: () => TIPOS_COTIZANTE.map((o) => ({ valor: o.valor, texto: o.etiqueta })),
        },
        boton: 'Aplicar',
      },
      ejecutar: async (f, ctx) => { this.cambiar(f, { tipo_cotizante: (ctx.opcion as TipoCotizante) || null }); },
      etiquetaFila: (f) => `${f.nombre || f.archivo} (${f.cedula || 's/c'})`,
      verbo: 'actualizada(s)',
    },
    {
      id: 'arl', etiqueta: 'Poner ARL', icono: 'health_and_safety', tono: 'primario',
      aplicaA: (f) => this.editable(f),
      confirmar: {
        titulo: (fs) => `ARL para ${fs.length} fila(s)`,
        texto: 'Se pone en pantalla; no se sube nada hasta confirmar la carga.',
        icono: 'question',
        opciones: { etiqueta: 'ARL', valores: () => ARLS.map((a) => ({ valor: a, texto: a })) },
        boton: 'Aplicar',
      },
      ejecutar: async (f, ctx) => { this.cambiar(f, { arl_nombre: String(ctx.opcion ?? '') || null }); },
      etiquetaFila: (f) => `${f.nombre || f.archivo} (${f.cedula || 's/c'})`,
      verbo: 'actualizada(s)',
    },
    {
      id: 'quitar', etiqueta: 'Quitar del lote', icono: 'remove_circle_outline', tono: 'aviso',
      aplicaA: (f) => !f.excluida && f.estado_carga !== 'SUBIDO',
      confirmar: {
        texto: 'No se suben. Se pueden volver a incluir desde la fila.',
        icono: 'warning',
      },
      ejecutar: async (f) => { this.actualizar(f.id, { excluida: true }); },
      etiquetaFila: (f) => f.archivo,
      verbo: 'quitada(s)',
    },
  ];

  ngOnInit(): void {
    this.api.recientes().subscribe({ next: (ls) => this.recientes.set(ls ?? []), error: () => { } });
  }

  ngOnDestroy(): void {
    try { this.pdfWorker?.destroy(); } catch { /* ya cerrado */ }
    this.webWorker?.terminate();
    this.pdfWorker = null;
    this.webWorker = null;
  }

  // ── Lectura de archivos ───────────────────────────────────────────────

  alSeleccionar(evento: Event): void {
    const input = evento.target as HTMLInputElement;
    const lista = input.files ? Array.from(input.files) : [];
    // Se limpia para que volver a elegir los MISMOS archivos dispare `change`.
    input.value = '';
    void this.tomarArchivos(lista);
  }

  alArrastrarEncima(evento: DragEvent): void {
    evento.preventDefault();
    if (!this.bloqueada()) this.arrastrando.set(true);
  }

  alSalirArrastre(evento: DragEvent): void {
    evento.preventDefault();
    this.arrastrando.set(false);
  }

  alSoltar(evento: DragEvent): void {
    evento.preventDefault();
    this.arrastrando.set(false);
    if (this.bloqueada()) return;
    void this.tomarArchivos(evento.dataTransfer?.files ? Array.from(evento.dataTransfer.files) : []);
  }

  /** PDF sueltos y/o ZIP → texto de cada PDF → vista previa en ms-hr → filas nuevas. */
  async tomarArchivos(archivos: File[]): Promise<void> {
    if (!archivos.length || this.bloqueada()) return;
    this.error.set('');
    const faseAntes = this.filas().length ? 'revision' : 'inicio';
    this.fase.set('leyendo');

    const avisos: string[] = [];
    const pdfs: { nombre: string; file: File }[] = [];
    for (const a of archivos) {
      if (esZipPorNombre(a.name)) {
        try {
          const extraidos = await this.leerZip(a);
          if (!extraidos.length) avisos.push(`${a.name}: el ZIP no trae ningún PDF.`);
          pdfs.push(...extraidos);
        } catch {
          avisos.push(`${a.name}: no se pudo abrir el ZIP.`);
        }
      } else if (esPdfPorNombre(a.name)) {
        pdfs.push({ nombre: a.name, file: a });
      } else {
        avisos.push(`${a.name}: no es PDF ni ZIP; se omitió.`);
      }
    }

    // Dos PDF con el mismo nombre en la misma carga no se distinguen al emparejar: los ítems de
    // un consolidado se reconocen por el nombre y tomarían el PDF del otro (de otra persona).
    const nombresVistos = new Set<string>();
    const validos = pdfs.filter((p) => {
      if (p.file.size === 0) { avisos.push(`${p.nombre}: está vacío; se omitió.`); return false; }
      if (p.file.size > TAM_MAX_ARCHIVO) {
        avisos.push(`${p.nombre}: pesa ${tamanoLegible(p.file.size)} (máximo ${this.TAM_MAX_TEXTO}); se omitió.`);
        return false;
      }
      const clave = p.nombre.slice(0, 255);
      if (nombresVistos.has(clave)) {
        avisos.push(`${p.nombre}: otro archivo de esta carga se llama igual; se omitió (cámbiale el nombre).`);
        return false;
      }
      nombresVistos.add(clave);
      return true;
    });
    // El tope cuenta archivos, no personas: un consolidado ocupa un solo cupo.
    const archivosEnLote = new Set(this.filas().map((f) => f.archivo)).size;
    const cupo = MAX_ARCHIVOS_LOTE - archivosEnLote;
    if (validos.length > cupo) {
      avisos.push(`Máximo ${MAX_ARCHIVOS_LOTE} archivos por lote: quedaron fuera ${validos.length - Math.max(0, cupo)}.`);
      validos.splice(Math.max(0, cupo));
    }
    this.avisosLectura.update((a) => [...a, ...avisos]);
    if (!validos.length) {
      this.fase.set(faseAntes);
      return;
    }

    // Texto de cada PDF (para los datos propuestos y las cédulas de un consolidado).
    const lecturas = await this.leerTextos(validos.map((v) => v.file));
    const textos = lecturas.map((l) => l.texto);
    const avisosTexto: string[] = [];
    lecturas.forEach((l, i) => {
      const n = validos[i].nombre;
      if (l.fallo) avisosTexto.push(`${n}: no se pudo leer el PDF; sus datos se llenan a mano y no se buscan personas en su texto.`);
      if (l.paginas > MAX_PAGINAS_TEXTO) {
        avisosTexto.push(`${n}: tiene ${l.paginas} páginas y solo se leyeron ${MAX_PAGINAS_TEXTO}; las personas de las demás no entran. Pártelo.`);
      }
    });
    const cedulasPorArchivo = textos.map((t) => cedulasDelTexto(t));
    cedulasPorArchivo.forEach((c, i) => {
      if (c.length >= MAX_CEDULAS_TEXTO) {
        avisosTexto.push(`${validos[i].nombre}: trae ${MAX_CEDULAS_TEXTO} cédulas o más y solo se toman las primeras `
          + `${MAX_CEDULAS_TEXTO}; las demás personas no entran. Pártelo.`);
      }
    });
    if (avisosTexto.length) this.avisosLectura.update((a) => [...a, ...avisosTexto]);

    try {
      const resp = await firstValueFrom(this.api.preview(
        validos.map((v, i) => {
          const cedulas = cedulasPorArchivo[i];
          return { nombre: v.nombre, tamano: v.file.size, ...(cedulas.length ? { cedulas_texto: cedulas } : {}) };
        }),
        this.arl(), this.lote()?.id ?? null));
      this.lote.set(resp.lote);
      const items = resp.items ?? [];
      const indices = emparejarArchivos(items, validos.map((v) => v.nombre));
      const nuevas = items.map((it, i) => {
        const j = indices[i];
        return this.aFila(it, j >= 0 ? validos[j].file : null, j >= 0 ? textos[j] : '');
      });
      this.filas.update((fs) => [...fs, ...nuevas]);
      this.fase.set('revision');
    } catch (err) {
      this.error.set(this.mensajeDeError(err, 'No se pudieron leer los archivos.'));
      this.fase.set(faseAntes);
    }
  }

  /** Abre el ZIP en el navegador y devuelve sus PDF (con la ruta interna como nombre). */
  private async leerZip(zip: File): Promise<{ nombre: string; file: File }[]> {
    const mod: any = await import('jszip');
    const JSZip = mod.default ?? mod;
    const z = await JSZip.loadAsync(zip);
    const out: { nombre: string; file: File }[] = [];
    for (const e of Object.values<any>(z.files)) {
      if (!entradaZipEsPdf(e.name, e.dir)) continue;
      const blob: Blob = await e.async('blob');
      out.push({ nombre: e.name, file: new File([blob], nombreBase(e.name), { type: 'application/pdf' }) });
    }
    return out;
  }

  /**
   * Texto de cada PDF, de a pocos a la vez. Un escaneo devuelve '' (sin fallo); un PDF que
   * pdf.js no abre devuelve '' con `fallo` para avisarlo.
   */
  private async leerTextos(files: File[]): Promise<LecturaPdf[]> {
    const out: LecturaPdf[] = files.map(() => ({ texto: '', fallo: false, paginas: 0 }));
    this.leidos.set({ hechos: 0, total: files.length });
    let siguiente = 0;
    const trabajador = async () => {
      while (siguiente < files.length) {
        const i = siguiente++;
        try {
          out[i] = await this.textoPdf(files[i]);
        } catch {
          out[i] = { texto: '', fallo: true, paginas: 0 };
        }
        this.leidos.update((l) => ({ ...l, hechos: l.hechos + 1 }));
      }
    };
    await Promise.all(Array.from({ length: Math.min(LECTURAS_EN_PARALELO, files.length) }, trabajador));
    return out;
  }

  /**
   * Texto del PDF (capa de texto; un escaneo devuelve vacío), hasta MAX_PAGINAS_TEXTO páginas:
   * un consolidado lista a varias personas. El mismo lector del paso ARL
   * (components/arl-afiliacion), pero con el worker propio de esta pantalla.
   */
  private async textoPdf(file: File): Promise<LecturaPdf> {
    const pdfjs = await import('pdfjs-dist');
    if (!this.pdfWorker) {
      this.webWorker = new Worker(
        // Ruta relativa: el bundler de workers no resuelve especificadores de paquete.
        new URL('../../../../../../../../node_modules/pdfjs-dist/build/pdf.worker.min.mjs',
          import.meta.url), { type: 'module' });
      this.pdfWorker = new pdfjs.PDFWorker({ port: this.webWorker as any });
    }
    const tarea = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), worker: this.pdfWorker });
    try {
      const pdf = await tarea.promise;
      const partes: string[] = [];
      for (let i = 1; i <= Math.min(pdf.numPages, MAX_PAGINAS_TEXTO); i++) {
        const page = await pdf.getPage(i);
        const contenido = await page.getTextContent();
        partes.push(contenido.items.map((it: any) => ('str' in it ? it.str : '')).join(' '));
        page.cleanup();
      }
      return { texto: partes.join('\n'), fallo: false, paginas: pdf.numPages };
    } finally {
      // Con el worker pasado a mano, destroy() cierra solo este documento, no el worker.
      await tarea.destroy().catch(() => undefined);
    }
  }

  private aFila(it: ItemLoteArl, file: File | null, texto: string): FilaArl {
    const p = proponerDatosArl(texto, it, this.arl());
    return {
      ...it,
      arl_nombre: p.arl_nombre,
      fecha_inicio_afiliacion: p.fecha_inicio_afiliacion,
      tipo_cotizante: p.tipo_cotizante,
      clase_riesgo: p.clase_riesgo,
      porcentaje_cotizacion: p.porcentaje_cotizacion,
      cedula_en_pdf: p.cedula_en_pdf,
      origen_clase: p.origen_clase,
      archivoLocal: file,
      texto,
      tamano: file?.size ?? it.tamano_bytes ?? 0,
      excluida: false,
      corrigiendo: false,
    };
  }

  // ── Edición de la revisión ────────────────────────────────────────────

  private actualizar(id: number | null | undefined, cambios: Partial<FilaArl>): void {
    if (id == null) return;
    this.filas.update((fs) => fs.map((f): FilaArl => (f.id === id ? { ...f, ...cambios } : f)));
  }

  editable(f: FilaArl): boolean {
    return !this.bloqueada() && !f.excluida && f.estado_carga !== 'SUBIDO'
      && CRUCES_SUBIBLES_ARL.includes(f.estado_cruce);
  }

  corregible(f: FilaArl): boolean {
    return !this.bloqueada() && f.estado_carga !== 'SUBIDO' && f.documento_id == null
      && CRUCES_CORREGIBLES_ARL.includes(f.estado_cruce);
  }

  cambiar(f: FilaArl, cambios: Partial<FilaArl>): void {
    this.actualizar(f.id, cambios);
  }

  cambiarArl(f: FilaArl, valor: string): void {
    this.actualizar(f.id, { arl_nombre: String(valor ?? '').trim() || null });
  }

  cambiarFecha(f: FilaArl, valor: string): void {
    this.actualizar(f.id, { fecha_inicio_afiliacion: valor || null });
  }

  cambiarTipo(f: FilaArl, valor: string): void {
    this.actualizar(f.id, { tipo_cotizante: (valor as TipoCotizante) || null });
  }

  /** Clase y % van atados por la tarifa: al cambiar la clase se propone su porcentaje. */
  cambiarClase(f: FilaArl, valor: string): void {
    const clase = leerClase(valor);
    this.actualizar(f.id, {
      clase_riesgo: clase,
      porcentaje_cotizacion: clase == null ? null : (this.tarifa(clase) ?? f.porcentaje_cotizacion),
      origen_clase: null,
    });
  }

  cambiarPorcentaje(f: FilaArl, valor: string): void {
    this.actualizar(f.id, { porcentaje_cotizacion: leerPorcentaje(valor), origen_clase: null });
  }

  private tarifa(clase: number): number | null {
    return PORCENTAJE_POR_CLASE[clase] ?? null;
  }

  incluir(f: FilaArl): void {
    this.actualizar(f.id, { excluida: false });
  }

  excluir(f: FilaArl): void {
    this.actualizar(f.id, { excluida: true });
  }

  /** La cédula leída estaba mal o no había: se escribe y se vuelve a cruzar. */
  async corregirCedula(f: FilaArl, valor: string): Promise<void> {
    const cedula = String(valor ?? '').trim();
    if (!cedula || cedula === f.cedula || f.corrigiendo) return;
    this.actualizar(f.id, { corrigiendo: true });
    try {
      const it = await firstValueFrom(this.api.corregirCedula(f.id, cedula));
      // Lo que el operador ya escribió se conserva; lo vacío se vuelve a proponer con la
      // cédula nueva (en un consolidado, su fila; si no, la clase del cargo de SU remisión).
      const p = proponerDatosArl(f.texto, {
        ...it,
        arl_nombre: f.arl_nombre ?? it.arl_nombre,
        fecha_inicio_afiliacion: f.fecha_inicio_afiliacion ?? it.fecha_inicio_afiliacion,
        tipo_cotizante: f.tipo_cotizante ?? it.tipo_cotizante,
        clase_riesgo: f.origen_clase === 'CARGO' ? it.clase_riesgo : (f.clase_riesgo ?? it.clase_riesgo),
        porcentaje_cotizacion: f.origen_clase === 'CARGO'
          ? it.porcentaje_cotizacion : (f.porcentaje_cotizacion ?? it.porcentaje_cotizacion),
      }, this.arl());
      this.actualizar(f.id, {
        ...it,
        arl_nombre: p.arl_nombre,
        fecha_inicio_afiliacion: p.fecha_inicio_afiliacion,
        tipo_cotizante: p.tipo_cotizante,
        clase_riesgo: p.clase_riesgo,
        porcentaje_cotizacion: p.porcentaje_cotizacion,
        cedula_en_pdf: p.cedula_en_pdf,
        origen_clase: p.origen_clase ?? f.origen_clase,
        corrigiendo: false,
      });
    } catch (err) {
      this.actualizar(f.id, { corrigiendo: false });
      await Swal.fire({ icon: 'error', title: 'No se pudo cruzar', text: this.mensajeDeError(err, 'Intenta de nuevo.') });
    }
  }

  verPdf(f: FilaArl): void {
    if (!f.archivoLocal) return;
    const url = URL.createObjectURL(f.archivoLocal);
    window.open(url, '_blank');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  /** ARL, fecha y tipo "para todas": solo donde aún no hay (no pisa lo leído del PDF ni lo ya escrito). */
  aplicarATodas(): void {
    const arl = this.arlParaTodas();
    const fecha = this.fechaParaTodas();
    const tipo = this.tipoParaTodas();
    if (!arl && !fecha && !tipo) return;
    this.filas.update((fs) => fs.map((f): FilaArl => {
      if (f.excluida || f.estado_carga === 'SUBIDO' || !CRUCES_SUBIBLES_ARL.includes(f.estado_cruce)) return f;
      const cambios: Partial<FilaArl> = {};
      if (arl && !f.arl_nombre) cambios.arl_nombre = arl;
      if (fecha && !f.fecha_inicio_afiliacion) cambios.fecha_inicio_afiliacion = fecha;
      if (tipo && !f.tipo_cotizante) cambios.tipo_cotizante = tipo;
      return { ...f, ...cambios };
    }));
  }

  // ── Subida ────────────────────────────────────────────────────────────

  async subir(): Promise<void> {
    const lote = this.lote();
    if (!lote || this.bloqueada()) return;
    const listas = this.porSubir();
    if (!listas.length) {
      await Swal.fire({ icon: 'info', title: 'Nada por subir', text: 'No hay filas cruzadas pendientes de subir.' });
      return;
    }
    const incompletas = this.incompletas();
    if (incompletas.length) {
      const muestra = incompletas.slice(0, 8)
        .map((f) => `<li>${this.escapar(f.nombre || f.archivo)}: ${this.escapar(motivoNoSubibleArl(f) ?? '')}</li>`).join('');
      await Swal.fire({
        icon: 'warning',
        title: `${incompletas.length} fila(s) sin terminar`,
        html: `<p style="margin:0 0 6px">Complétalas o quítalas del lote antes de subir:</p>
               <ul style="text-align:left;margin:0;padding-left:18px">${muestra}</ul>
               ${incompletas.length > 8 ? `<p style="margin:6px 0 0">…y ${incompletas.length - 8} más.</p>` : ''}`,
      });
      return;
    }
    const sinArchivo = listas.filter((f) => !f.archivoLocal);
    if (sinArchivo.length) {
      await Swal.fire({ icon: 'warning', title: 'Faltan archivos',
        text: `${sinArchivo.length} fila(s) no tienen el PDF en esta pantalla. Vuelve a arrastrar esos archivos.` });
      return;
    }

    const contratadas = listas.filter((f) => /contratad/i.test(f.mensaje ?? '')).length;
    const reemplazos = listas.filter((f) => /reemplaza/i.test(f.mensaje ?? '')).length;
    const distintas = this.conFechaDistinta();
    // Cotejo de identidad (como el paso individual): ms-hr lo vuelve a hacer y rechaza la fila
    // que no casa sin justificación. Aquí se cuentan y se pide UNA justificación para ellas.
    const otraPersona = listas.filter((f) => f.cedula_en_pdf === false);
    const sinTexto = listas.filter((f) => f.cedula_en_pdf === null).length;
    const muestraOtra = otraPersona.slice(0, 8)
      .map((f) => `<li>${this.escapar(f.nombre || f.cedula || '')} — ${this.escapar(f.archivo)}</li>`).join('');
    const r = await Swal.fire({
      icon: otraPersona.length ? 'warning' : 'question',
      title: `Subir ${listas.length} certificado(s) ARL`,
      html: `<ul style="text-align:left;margin:0;padding-left:18px">
               <li>Personas: <b>${listas.length}</b></li>
               ${contratadas ? `<li>Ya contratadas (se actualiza el paso ARL; el % de su contrato <b>no</b> cambia): <b>${contratadas}</b></li>` : ''}
               ${reemplazos ? `<li>Ya tenían certificado (se reemplaza): <b>${reemplazos}</b></li>` : ''}
               ${distintas ? `<li>Con la fecha de inicio distinta de la de ingreso: <b>${distintas}</b>
                 — no se podrán contratar hasta que coincidan</li>` : ''}
               ${sinTexto ? `<li>PDF sin texto (escaneo), no se pudo comprobar que sean de la persona: <b>${sinTexto}</b> — revísalos a ojo</li>` : ''}
             </ul>
             ${otraPersona.length ? `<p style="margin:10px 0 4px;color:#b42318"><b>⚠ ${otraPersona.length} certificado(s) no muestran
               la cédula de la persona</b> (¿certificado de otra persona?):</p>
               <ul style="text-align:left;margin:0;padding-left:18px">${muestraOtra}</ul>
               ${otraPersona.length > 8 ? `<p style="margin:4px 0 0">…y ${otraPersona.length - 8} más.</p>` : ''}
               <p style="margin:8px 0 0">Quítalos del lote o escribe por qué se cargan igual (queda registrado):</p>` : ''}
             <p style="margin:10px 0 0;font-size:13px">Cada PDF va al expediente de la persona y los datos al paso ARL de su proceso.</p>`,
      ...(otraPersona.length ? {
        input: 'textarea' as const,
        inputPlaceholder: 'Ej.: la ARL escribió mal la cédula; verifiqué el nombre en el certificado.',
        inputValidator: (v: string) => (!v || v.trim().length < 10) ? 'Escribe el motivo (mínimo 10 caracteres).' : undefined,
      } : {}),
      showCancelButton: true,
      confirmButtonText: otraPersona.length ? 'Subir de todas formas' : 'Subir',
      cancelButtonText: 'Revisar otra vez',
      confirmButtonColor: '#21263C',
    });
    if (!r.isConfirmed) return;
    const justificacion = otraPersona.length ? String(r.value ?? '').trim() : '';
    if (justificacion) for (const f of otraPersona) this.actualizar(f.id, { justificacion });

    this.fase.set('subiendo');
    this.detener = false;
    this.deteniendo.set(false);
    this.progreso.set({ hechos: 0, total: listas.length });
    for (const tanda of armarTandas(listas)) {
      if (this.detener) break;
      try {
        const resp = await firstValueFrom(this.api.subir(lote.id, tanda.map((f) => ({
          archivo: f.archivoLocal!,
          // La justificación vale para la fila que el operador vio marcada como de otra persona.
          item: itemParaSubir(f, f.cedula_en_pdf === false
            ? (this.filas().find((x) => x.id === f.id)?.justificacion ?? null) : null),
        }))));
        if (resp?.lote) this.lote.set(resp.lote);
        for (const it of resp?.items ?? []) {
          // ms-hr cotejó el PDF y no casa: la próxima vez se pide la justificación para esta fila.
          const cambios: Partial<FilaArl> = { estado_carga: it.estado_carga, error: it.error, documento_id: it.documento_id };
          if (it.mensaje !== undefined) cambios.mensaje = it.mensaje;
          if (esErrorDeIdentidad(it.error)) cambios.cedula_en_pdf = false;
          this.actualizar(it.id, cambios);
        }
      } catch (err) {
        const msg = this.mensajeDeError(err, 'No se pudo subir esta tanda.');
        for (const f of tanda) this.actualizar(f.id, { estado_carga: 'ERROR', error: msg });
      }
      this.progreso.update((p) => ({ ...p, hechos: p.hechos + tanda.length }));
    }
    this.fase.set('fin');
  }

  detenerSubida(): void {
    this.detener = true;
    this.deteniendo.set(true);
  }

  /**
   * Vuelve a subir solo lo que falló (el backend no duplica lo ya subido). Antes se pregunta a
   * ms-hr cómo quedó cada fila: una tanda que el gateway cortó por tiempo pudo terminar (o
   * seguir subiéndose) en ms-hr aunque aquí se marcó como error.
   */
  async reintentarFallidas(): Promise<void> {
    const lote = this.lote();
    if (lote) {
      try {
        const resp = await firstValueFrom(this.api.lote(lote.id));
        if (resp?.lote) this.lote.set(resp.lote);
        for (const it of resp?.items ?? []) {
          this.actualizar(it.id, { estado_carga: it.estado_carga, error: it.error, documento_id: it.documento_id,
            mensaje: it.mensaje });
        }
      } catch { /* sin respuesta se reintenta igual: ms-hr salta lo subido y lo que se está subiendo */ }
    }
    this.filas.update((fs) => fs.map((f): FilaArl => (f.estado_carga === 'ERROR' ? { ...f, estado_carga: 'PENDIENTE', error: null } : f)));
    this.fase.set('revision');
    await this.subir();
  }

  nuevoLote(): void {
    this.filas.set([]);
    this.lote.set(null);
    this.avisosLectura.set([]);
    this.error.set('');
    this.progreso.set({ hechos: 0, total: 0 });
    this.leidos.set({ hechos: 0, total: 0 });
    this.fase.set('inicio');
    this.ngOnInit();
  }

  limpiarAvisos(): void {
    this.avisosLectura.set([]);
  }

  // ── Presentación ──────────────────────────────────────────────────────

  /** Avisos de la fila que no bloquean: fecha ≠ ingreso, cédula que no está en el PDF, clase del cargo. */
  avisosFila(f: FilaArl): string[] {
    const out: string[] = [];
    if (!CRUCES_SUBIBLES_ARL.includes(f.estado_cruce)) return out;
    const fecha = avisoFechaIngreso(f.fecha_inicio_afiliacion, f.fecha_ingreso);
    if (fecha) out.push(fecha);
    if (f.cedula_en_pdf === false) out.push('La cédula no aparece en el texto del PDF: revisa que sea su certificado.');
    if (f.cedula_en_pdf === null && !f.consolidado) {
      out.push('El PDF no tiene texto (escaneo): no se pudo comprobar que sea de la persona; revísalo a ojo.');
    }
    if (f.origen_clase === 'CARGO') out.push('Clase y % tomados del cargo de la remisión (el certificado no los trae).');
    return out;
  }

  textoDetalle(f: FilaArl): string {
    if (f.error) return `Error al subir: ${f.error}`;
    return [f.mensaje, f.arl_previa ? `Antes: ${f.arl_previa}.` : null,
      f.consolidado ? 'Certificado con varias personas.' : null, ...this.avisosFila(f)]
      .filter(Boolean).join(' · ');
  }

  private badgeCruce(f: FilaArl): BadgeCelda {
    const texto = ETIQUETA_CRUCE[f.estado_cruce] ?? f.estado_cruce;
    switch (f.estado_cruce) {
      case 'OK': return { texto, tono: 'ok', icono: 'check_circle' };
      case 'AVISO': return { texto, tono: 'warn', icono: 'info' };
      case 'FUERA_DE_ALCANCE': return { texto, tono: 'neutro', icono: 'lock' };
      default: return { texto, tono: 'danger', icono: 'error' };
    }
  }

  textoCarga(f: FilaArl): string {
    if (f.excluida) return 'Quitada';
    switch (f.estado_carga) {
      case 'SUBIDO': return 'Subido';
      case 'SUBIENDO': return 'Subiendo';
      case 'ERROR': return 'Error';
      default: return CRUCES_SUBIBLES_ARL.includes(f.estado_cruce) ? (motivoNoSubibleArl(f) ? 'Incompleta' : 'Lista') : '—';
    }
  }

  private badgeCarga(f: FilaArl): BadgeCelda | null {
    const texto = this.textoCarga(f);
    switch (texto) {
      case 'Subido': return { texto, tono: 'ok', icono: 'cloud_done' };
      case 'Subiendo': return { texto, tono: 'info', icono: 'cloud_upload' };
      case 'Error': return { texto, tono: 'danger', icono: 'cloud_off' };
      case 'Lista': return { texto, tono: 'info', icono: 'task_alt' };
      case 'Incompleta': return { texto, tono: 'warn', icono: 'edit_note' };
      case 'Quitada': return { texto, tono: 'neutro', icono: 'remove_circle_outline' };
      default: return null;
    }
  }

  porcentajeTexto(p: number | null): string {
    return porcentajeTexto(p);
  }

  private static readonly ENTIDADES: Record<string, string> = {
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  };

  /** El nombre del archivo va dentro del HTML del aviso: se escapa. */
  private escapar(s: string): string {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ArlMasivoComponent.ENTIDADES[c] ?? c);
  }

  private mensajeDeError(err: unknown, respaldo: string): string {
    const e = err as HttpErrorResponse;
    if (e?.status === 0) return 'No hay conexión con el servidor. Revisa tu red e inténtalo de nuevo.';
    if (e?.status === 413) return 'El servidor rechazó la tanda por tamaño.';
    const detalle = e?.error?.detail || e?.error?.error || e?.error?.message;
    return typeof detalle === 'string' && detalle.trim() ? detalle.trim() : respaldo;
  }
}
