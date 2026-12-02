import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import Swal from 'sweetalert2';

import { FincoreContexto } from '../../core/fincore-contexto.service';
import { CAUSAS_CRUCE, EstadoApi, aniosRecientes, chipTono, leerCsv, leerTextoArchivo } from '../../core/estado-api.service';
import { cifra, fechaCorta, hoyIso, pesos } from '../../core/formato';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';

type Pestana = 'eje' | 'exogena' | 'declaracion' | 'listados';

/** Campos canónicos del listado de la DIAN: el usuario dice qué columna de su archivo es cada uno. */
const CAMPOS = [
  { codigo: 'fecha', nombre: 'Fecha de emisión', obligatorio: true },
  { codigo: 'nit', nombre: 'NIT del tercero (emisor en compras, receptor en ventas)', obligatorio: true },
  { codigo: 'total', nombre: 'Total', obligatorio: false },
  { codigo: 'base', nombre: 'Base (antes de IVA)', obligatorio: false },
  { codigo: 'iva', nombre: 'IVA', obligatorio: false },
  { codigo: 'cufe', nombre: 'CUFE / CUDE', obligatorio: false },
  { codigo: 'prefijo', nombre: 'Prefijo', obligatorio: false },
  { codigo: 'numero', nombre: 'Número / folio', obligatorio: false },
  { codigo: 'nombre', nombre: 'Nombre del tercero', obligatorio: false },
  { codigo: 'tipo', nombre: 'Tipo de documento', obligatorio: false },
  { codigo: 'estado', nombre: 'Estado en la DIAN', obligatorio: false },
];
const TIPOS = ['FACTURA', 'NOTA_CREDITO', 'NOTA_DEBITO', 'DOC_SOPORTE', 'NOTA_AJUSTE_DS', 'NOMINA', 'NOMINA_AJUSTE', 'OTRO'];

/** Comparación contra lo que ve la DIAN: documentos electrónicos ↔ libro ↔ exógena ↔ declaraciones. */
@Component({
  selector: 'app-fin-cruce-dian',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  templateUrl: './cruce-dian.html',
  styleUrls: ['../../styles/fin-comun.css', '../estado-comun.css'],
})
export class CruceDian {
  private api = inject(EstadoApi);
  readonly ctx = inject(FincoreContexto);
  readonly anios = aniosRecientes(4);
  readonly campos = CAMPOS;
  readonly tipos = TIPOS;
  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly fecha = fechaCorta;

  readonly pestana = signal<Pestana>('eje');
  readonly error = signal<string | null>(null);
  readonly cargando = signal(false);

  // Eje
  readonly clase = signal('RECIBIDA');
  readonly desde = signal(`${new Date().getFullYear()}-01-01`);
  readonly hasta = signal(hoyIso());
  readonly eje = signal<Record<string, any> | null>(null);
  readonly soloPorResolver = signal(true);
  readonly partidas = computed(() => {
    const p = (this.eje()?.['partidas'] ?? []) as Record<string, any>[];
    return this.soloPorResolver() ? p.filter(x => !x['explicada']) : p;
  });
  readonly medidasNombres = computed(() => ((this.eje()?.['medidas'] ?? []) as Record<string, any>[]).map(m => m['medida'] as string));

  // Exógena / declaración
  readonly formato = signal('1001');
  readonly anio = signal(new Date().getFullYear());
  readonly exo = signal<Record<string, any> | null>(null);
  readonly formulario = signal('300');
  readonly periodo = signal(1);
  readonly decl = signal<Record<string, any> | null>(null);

  // Listados
  readonly lotes = signal<Record<string, any>[]>([]);
  readonly nuevoClase = signal('RECIBIDA');
  readonly nuevoDesde = signal(`${new Date().getFullYear()}-01-01`);
  readonly nuevoHasta = signal(hoyIso());
  readonly nuevoOrigen = signal('LISTADO_PORTAL');
  readonly archivoNombre = signal<string | null>(null);
  readonly archivoTexto = signal<string | null>(null);
  readonly encabezados = signal<string[]>([]);
  private filas: string[][] = [];
  readonly mapeo = signal<Record<string, string>>({});
  readonly valoresTipo = signal<string[]>([]);
  /** Cuántos valores distintos tiene la columna elegida como tipo cuando son demasiados para ser tipos de documento. */
  readonly demasiadosTipos = signal(0);
  readonly mapeoTipos = signal<Record<string, string>>({});
  readonly decimal = signal<string>('');

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId(), p = this.pestana();
      untracked(() => { if (empresa && p === 'listados') this.cargarLotes(); });
    });
  }

  irA(p: Pestana): void { this.error.set(null); this.pestana.set(p); }

  cambiarFormulario(f: string): void {
    this.formulario.set(f);
    this.periodo.set(1);
  }

  /** Avisos de los listados en los ejes de una declaración cruzada. */
  avisosEjes(d: Record<string, any>): string[] {
    return Object.values((d['ejes'] ?? {}) as Record<string, Record<string, any>>).flatMap(e => (e['avisos'] ?? []) as string[]);
  }

  /** ¿Alguna sección de la declaración se comparó contra documentos de FinCore y no contra el listado de la DIAN? */
  sinListado(d: Record<string, any>): boolean {
    const filas = (d['filas'] ?? []) as Record<string, any>[];
    return !filas.length || filas.some(f => f['fuente'] !== 'LISTADO_DIAN');
  }

  causa(c: string) { return CAUSAS_CRUCE[c] ?? { texto: c, tono: 'info' as const }; }
  chip = chipTono;
  valor(m: Record<string, any> | undefined, k: string): number { return Number(m?.[k] ?? 0); }
  entradas(o: Record<string, any> | undefined): [string, any][] { return Object.entries(o ?? {}); }

  cruzar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.cruceEje(this.clase(), this.desde(), this.hasta()).subscribe({
      next: d => { this.eje.set(d); this.cargando.set(false); },
      error: e => { this.error.set(mensajeError(e)); this.cargando.set(false); },
    });
  }

  cruzarExogena(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.cruceExogena(this.formato(), this.anio()).subscribe({
      next: d => { this.exo.set(d); this.cargando.set(false); },
      error: e => { this.error.set(mensajeError(e)); this.cargando.set(false); },
    });
  }

  cruzarDeclaracion(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.cruceDeclaracion(this.formulario(), this.anio(), this.periodo()).subscribe({
      next: d => { this.decl.set(d); this.cargando.set(false); },
      error: e => { this.error.set(mensajeError(e)); this.cargando.set(false); },
    });
  }

  cargarLotes(): void {
    this.api.lotesDian().subscribe({ next: l => this.lotes.set(l), error: e => this.error.set(mensajeError(e)) });
  }

  async elegirArchivo(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';   // elegir el mismo archivo otra vez debe volver a leerlo
    this.error.set(null);
    this.limpiarArchivo();
    if (!f) return;
    // El CSV viaja dentro del JSON de la petición y el servidor corta en 20 millones de caracteres.
    if (f.size > 19 * 1024 * 1024) { this.error.set('El archivo supera 19 MB: divídalo por rango de fechas'); return; }
    try {
      const texto = await leerTextoArchivo(f);
      this.filas = leerCsv(texto);
      if (this.filas.length < 2) { this.error.set('El archivo no trae filas de datos'); this.filas = []; return; }
      this.archivoNombre.set(f.name);
      this.archivoTexto.set(texto);
      this.encabezados.set(this.filas[0].map(x => x.trim()));
    } catch {
      this.error.set('No se pudo leer el archivo');
    }
  }

  private limpiarArchivo(): void {
    this.archivoNombre.set(null);
    this.archivoTexto.set(null);
    this.encabezados.set([]);
    this.filas = [];
    this.mapeo.set({});
    this.valoresTipo.set([]);
    this.demasiadosTipos.set(0);
    this.mapeoTipos.set({});
  }

  ponerColumna(campo: string, col: string): void {
    const m = { ...this.mapeo() };
    if (col) m[campo] = col; else delete m[campo];
    this.mapeo.set(m);
    if (campo === 'tipo') this.leerValoresTipo(col);
  }

  /** Valores distintos de la columna de tipo, para que el usuario diga a qué tipo corresponde cada uno. */
  private leerValoresTipo(col: string): void {
    this.mapeoTipos.set({});
    this.demasiadosTipos.set(0);
    if (!col) { this.valoresTipo.set([]); return; }
    const i = this.encabezados().indexOf(col);
    const valores = new Set<string>();
    for (const f of this.filas.slice(1)) { const v = (f[i] ?? '').trim(); if (v) valores.add(v); }
    // Una columna de tipo trae pocos valores; con muchos es otra columna (CUFE, NIT, número) y pintar un selector por valor congela la pantalla.
    if (valores.size > 50) { this.valoresTipo.set([]); this.demasiadosTipos.set(valores.size); return; }
    this.valoresTipo.set([...valores]);
  }

  ponerTipo(valor: string, tipo: string): void {
    const m = { ...this.mapeoTipos() };
    if (tipo) m[valor] = tipo; else delete m[valor];
    this.mapeoTipos.set(m);
  }

  async importar(): Promise<void> {
    const csv = this.archivoTexto();
    if (!csv) return;
    if (!this.mapeo()['tipo']) {
      const r = await Swal.fire({ icon: 'warning', title: 'Sin columna de tipo de documento',
        text: 'Todo el listado contará como facturas: una nota crédito que venga en positivo sumaría en lugar de restar. ¿Importar así?',
        showCancelButton: true, confirmButtonText: 'Importar', cancelButtonText: 'Volver' });
      if (!r.isConfirmed) return;
    }
    this.cargando.set(true);
    this.api.importarLoteDian({
      clase: this.nuevoClase(), origen: this.nuevoOrigen(), desde: this.nuevoDesde(), hasta: this.nuevoHasta(), archivo: this.archivoNombre(),
      csv, columnas: this.mapeo(), tipos: this.mapeoTipos(), decimal: this.decimal() || null,
    }).subscribe({
      next: r => {
        this.cargando.set(false);
        if (r['errores']) {
          void Swal.fire({ icon: 'warning', title: 'El listado tiene filas con error', html: (r['errores'] as any[]).slice(0, 10).map(x => `Fila ${escapar(String(x.fila))}: ${escapar(String(x.error))}`).join('<br>') });
          return;
        }
        void Swal.fire({ icon: 'success', title: 'Listado importado', text: `${r['filas']} documento(s). El cruce del rango usará este listado.` });
        this.limpiarArchivo();
        this.cargarLotes();
      },
      error: e => { this.cargando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo importar', text: mensajeError(e) }); },
    });
  }

  async retirar(l: Record<string, any>): Promise<void> {
    const r = await Swal.fire({ title: 'Retirar el listado', input: 'text', inputLabel: 'Motivo', showCancelButton: true, confirmButtonText: 'Retirar',
      inputValidator: v => (v?.trim() ? null : 'Diga por qué se retira') });
    if (!r.isConfirmed) return;
    this.api.retirarLoteDian(l['id'], r.value).subscribe({ next: () => this.cargarLotes(), error: e => this.error.set(mensajeError(e)) });
  }
}
