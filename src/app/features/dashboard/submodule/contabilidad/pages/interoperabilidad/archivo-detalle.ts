import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription, forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { fechaHora, pesos } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';
import {
  ArchivoFila, CAMPOS_CANONICOS, DocumentoLeido, HallazgoIngesta, UMBRAL_ACEPTA, UMBRAL_CUARENTENA, UmbralesCalidad, VistaPrevia, celdaInvalida, chip, descargarBlob, esHoja, iconoClase, tamano,
  textoCampo, textoClase, textoEstado, tonoEstado, tonoPuntaje,
} from './ingesta-util';

/**
 * Detalle de un archivo recibido (panel propio de la pantalla): sus datos de bronce (huella,
 * canal, quién lo subió), los documentos canónicos que se leyeron de él y, si es una hoja de
 * cálculo, la VISTA PREVIA de 20 filas con el tipo detectado de cada columna, sus vacíos, las
 * celdas que no casan con ese tipo y el campo canónico sugerido, editable [HOM-06].
 */
@Component({
  selector: 'app-fin-archivo-detalle',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  templateUrl: './archivo-detalle.html',
  styleUrls: ['../../styles/fin-comun.css', './archivo-detalle.css'],
  host: { '(document:keydown.escape)': 'cerrar.emit()' },
})
export class ArchivoDetalle {
  private api = inject(FincoreApi);
  private router = inject(Router);

  readonly archivo = input.required<ArchivoFila>();
  /** Los que rigen para la empresa; sin ellos, los de la semilla. */
  readonly umbrales = input<UmbralesCalidad | null>(null);
  readonly cerrar = output<void>();

  readonly documentos = signal<DocumentoLeido[]>([]);
  readonly previa = signal<VistaPrevia | null>(null);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly errorPrevia = signal<string | null>(null);
  readonly descargando = signal(false);
  /** Campo canónico elegido por columna (índice = columna). Arranca con la sugerencia del servidor. */
  readonly mapeo = signal<(string | null)[]>([]);

  readonly campos = CAMPOS_CANONICOS;
  readonly textoClase = textoClase;
  readonly iconoClase = iconoClase;
  readonly textoEstado = textoEstado;
  readonly tamano = tamano;
  readonly fechaHora = fechaHora;
  readonly textoCampo = textoCampo;
  readonly pesos = pesos;

  readonly esHoja = computed(() => esHoja(this.archivo().clasificacion));
  readonly ayudaPuntaje = computed(() => {
    const a = this.umbrales()?.aceptar ?? UMBRAL_ACEPTA, c = this.umbrales()?.cuarentena ?? UMBRAL_CUARENTENA;
    return `Puntaje de calidad: ≥ ${a} se acepta, ${c}–${a - 1} cuarentena, < ${c} se rechaza`;
  });

  /** Diagnóstico del servidor por celda ("fila:columna"), para resaltarla con su motivo. */
  private readonly diagnosticos = computed(() => new Map((this.previa()?.diagnosticos ?? []).map(d => [`${d.fila}:${d.columna}`, d.mensaje])));
  readonly celdasConError = computed(() => this.previa()?.diagnosticos?.length ?? 0);

  /** Celdas vacías e inválidas por columna (solo en las filas visibles). */
  readonly revision = computed(() => {
    const p = this.previa();
    if (!p) return { invalidas: 0, porColumna: [] as number[] };
    const porColumna = p.columnas.map(c => p.filas.filter(f => celdaInvalida(f[c.indice], c.tipo)).length);
    return { invalidas: porColumna.reduce((a, b) => a + b, 0), porColumna };
  });

  /** Problemas del mapeo propuesto: campos repetidos y mínimos que faltan. */
  readonly problemasMapeo = computed(() => {
    const m = this.mapeo().filter((x): x is string => !!x);
    const out: string[] = [];
    const repetidos = [...new Set(m.filter((x, i) => m.indexOf(x) !== i))];
    for (const r of repetidos) out.push(`«${textoCampo(r)}» está asignado a más de una columna`);
    if (m.length && !m.includes('fecha')) out.push('Falta la columna de fecha');
    if (m.length && !m.some(x => x === 'valor' || x === 'debito' || x === 'credito')) out.push('Falta una columna de valor (o débito/crédito)');
    return out;
  });
  readonly asignadas = computed(() => this.mapeo().filter(Boolean).length);

  private peticion?: Subscription;

  constructor() {
    effect(() => {
      const a = this.archivo();
      untracked(() => this.cargar(a));
    });
    inject(DestroyRef).onDestroy(() => this.peticion?.unsubscribe());
  }

  private cargar(a: ArchivoFila): void {
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.errorPrevia.set(null);
    this.previa.set(null);
    this.documentos.set([]);
    this.peticion = forkJoin({
      docs: this.api.documentosDeArchivo(a.id).pipe(catchError(e => { this.error.set(mensajeError(e, 'No se pudieron leer los documentos del archivo')); return of([]); })),
      previa: esHoja(a.clasificacion)
        ? this.api.vistaPrevia(a.id, 20).pipe(catchError(e => { this.errorPrevia.set(mensajeError(e, 'No se pudo leer la hoja')); return of(null); }))
        : of(null),
    }).subscribe(r => {
      // Los hallazgos llegan como JSON en texto (hallazgos_json): se leen una vez aquí.
      this.documentos.set((r.docs as DocumentoLeido[]).map(d => ({ ...d, hallazgos: d.hallazgos ?? leerHallazgos(d.hallazgos_json) })));
      const p = r.previa as VistaPrevia | null;
      this.previa.set(p);
      this.mapeo.set((p?.columnas ?? []).map(c => c.sugerencia ?? null));
      this.cargando.set(false);
    });
  }

  // ── Mapeo ──────────────────────────────────────────────────────────────────
  asignar(indice: number, valor: string): void {
    this.mapeo.update(m => m.map((x, i) => (i === indice ? valor || null : x)));
  }

  restaurarSugerencias(): void {
    this.mapeo.set((this.previa()?.columnas ?? []).map(c => c.sugerencia ?? null));
  }

  async copiarMapeo(): Promise<void> {
    const p = this.previa();
    if (!p) return;
    const mapa = p.columnas.map((c, i) => ({ columna: c.nombre, indice: c.indice, tipo: c.tipo, campo: this.mapeo()[i] ?? null }));
    const texto = JSON.stringify({ archivo: this.archivo().nombre, sha256: this.archivo().sha256, columnas: mapa }, null, 2);
    try {
      await navigator.clipboard.writeText(texto);
      void Swal.fire({ icon: 'success', title: 'Mapeo copiado', text: 'Quedó en el portapapeles como JSON.', timer: 1600, showConfirmButton: false });
    } catch {
      void Swal.fire({ icon: 'info', title: 'Mapeo', html: `<pre style="text-align:left;font-size:12px;max-height:50vh;overflow:auto">${texto.replace(/</g, '&lt;')}</pre>` });
    }
  }

  // ── Presentación ───────────────────────────────────────────────────────────
  chipEstado(e: string): string { return chip(tonoEstado(e)); }
  tonoPuntaje(p: number): string { return tonoPuntaje(p, this.umbrales()); }
  diagnostico(fila: number, columna: number): string | undefined { return this.diagnosticos().get(`${fila}:${columna}`); }
  invalida(v: string | undefined, tipo: string): boolean { return celdaInvalida(v, tipo); }
  esNumero(tipo: string): boolean { return tipo === 'NUMERO'; }
  corto(s: string | null | undefined, n = 12): string { return !s ? '—' : s.length > n * 2 ? `${s.substring(0, n)}…${s.substring(s.length - 6)}` : s; }

  textoTipo(t: string): string {
    return t === 'FECHA' ? 'Fecha' : t === 'NUMERO' ? 'Número' : t === 'NIT' ? 'NIT' : t === 'VACIA' ? 'Vacía' : 'Texto';
  }

  // ── Acciones ───────────────────────────────────────────────────────────────
  descargar(): void {
    const a = this.archivo();
    this.descargando.set(true);
    this.api.archivoOriginal(a.id).subscribe({
      next: b => { this.descargando.set(false); descargarBlob(b, a.nombre); },
      error: e => { this.descargando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo descargar', text: mensajeError(e) }); },
    });
  }

  async copiarHuella(): Promise<void> {
    try { await navigator.clipboard.writeText(this.archivo().sha256); } catch { /* sin permiso de portapapeles */ }
  }

  irACompras(id?: string | null): void {
    void this.router.navigate(['/dashboard/contabilidad/compras'], id ? { queryParams: { id } } : {});
  }

  irAMigracion(): void {
    void this.router.navigate(['/dashboard/contabilidad/migracion']);
  }

  textoTipoDoc(d: DocumentoLeido): string {
    const t = d.tipo ?? d.schema_name ?? 'Documento';
    return t === 'FACTURA' || t === 'Invoice' ? 'Factura' : t === 'NOTA_CREDITO' || t === 'CreditNote' ? 'Nota crédito' : t === 'NOTA_DEBITO' ? 'Nota débito' : t;
  }

  textoFactura(e: string | null | undefined): string {
    return ({ RECIBIDA: 'Recibida, por causar', EN_REVISION: 'En revisión', CAUSADA: 'Causada', CONTABILIZADO: 'Contabilizada', DESCARTADA: 'Descartada' } as Record<string, string>)[e ?? '']
      ?? (e ?? 'En la bandeja');
  }

  chipFactura(e: string | null | undefined): string {
    return e === 'CAUSADA' || e === 'CONTABILIZADO' ? 'fin-chip fin-chip--ok' : e === 'DESCARTADA' ? 'fin-chip' : e === 'EN_REVISION' ? 'fin-chip fin-chip--violeta' : 'fin-chip fin-chip--info';
  }
}

function leerHallazgos(json: string | null | undefined): HallazgoIngesta[] | undefined {
  if (json === null || json === undefined) return undefined;
  try {
    const h = JSON.parse(json);
    return Array.isArray(h) ? h as HallazgoIngesta[] : undefined;
  } catch {
    return undefined;
  }
}
