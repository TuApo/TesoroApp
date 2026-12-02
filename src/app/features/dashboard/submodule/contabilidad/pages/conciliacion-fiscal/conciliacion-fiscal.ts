import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import Swal from 'sweetalert2';

import { FincoreContexto } from '../../core/fincore-contexto.service';
import { EstadoApi, UltimaPeticion, aniosRecientes, descargarComo } from '../../core/estado-api.service';
import { Tercero } from '../../core/fincore.models';
import { cifra, pesos, sumar } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';

interface LineaAjuste { cuenta: string; terceroId: string; terceroTexto: string; debito: number | null; credito: number | null; nota: string }

/** Doble base contable/fiscal y conciliación fiscal (2516/2517): resumen, hoja, impuesto diferido y ajustes con doble firma. */
@Component({
  selector: 'app-fin-conciliacion-fiscal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  templateUrl: './conciliacion-fiscal.html',
  styleUrls: ['../../styles/fin-comun.css', '../estado-comun.css'],
})
export class ConciliacionFiscal {
  private api = inject(EstadoApi);
  private router = inject(Router);
  readonly ctx = inject(FincoreContexto);
  readonly anios = aniosRecientes(4);
  readonly anio = signal(new Date().getFullYear());
  readonly formato = signal('2516');
  readonly porTercero = signal(false);
  readonly filtro = signal('');
  readonly datos = signal<Record<string, any> | null>(null);
  readonly ajustes = signal<Record<string, any>[]>([]);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly cifra = cifra;
  readonly pesos = pesos;
  readonly vacioAjustes = signal('Cargando…');
  readonly detalle = signal<Record<string, any> | null>(null);
  readonly sugerencias = signal<Tercero[]>([]);
  private turno = new UltimaPeticion();
  private turnoTerceros = new UltimaPeticion();
  private turnoDetalle = new UltimaPeticion();

  readonly resumen = computed(() => (this.datos()?.['controles']?.['resumen'] ?? {}) as Record<string, Record<string, number>>);
  readonly controles = computed(() => (this.datos()?.['controles'] ?? {}) as Record<string, any>);
  readonly diferido = computed(() => (this.controles()['impuesto_diferido'] ?? null) as Record<string, any> | null);
  readonly filas = computed(() => {
    const f = this.filtro().trim().toLowerCase();
    const filas = (this.datos()?.['filas'] ?? []) as Record<string, any>[];
    return f ? filas.filter(x => `${x['cuenta']} ${x['nombre']} ${x['tercero'] ?? ''} ${x['tercero_documento'] ?? ''}`.toLowerCase().includes(f)) : filas;
  });
  readonly grupos = [['activos', 'Activos'], ['pasivos', 'Pasivos'], ['patrimonio_liquido', 'Patrimonio líquido'], ['ingresos', 'Ingresos'],
    ['costos', 'Costos'], ['gastos', 'Gastos'], ['resultado', 'Resultado / renta líquida']] as const;

  // Nuevo ajuste
  readonly nuevo = signal(false);
  readonly tipo = signal('TEMPORARIA');
  readonly causa = signal('MEDICION');
  readonly concepto = signal('');
  readonly norma = signal('');
  readonly soporte = signal('');
  readonly lineas = signal<LineaAjuste[]>([this.lineaVacia(), this.lineaVacia()]);
  readonly sumaLineas = computed(() => sumar(this.lineas().flatMap(l => [l.debito, l.credito === null ? null : -l.credito])));
  /** Lo que impide guardar el ajuste: una línea así se perdería o quedaría sin el tercero que el usuario escribió. */
  readonly faltaEnLineas = computed(() => {
    const ls = this.lineas();
    const i = ls.findIndex(l => !l.cuenta.trim() && (l.debito || l.credito));
    if (i >= 0) return `La línea ${i + 1} tiene valor y no tiene cuenta`;
    const t = ls.findIndex(l => l.terceroTexto.trim() && !l.terceroId);
    if (t >= 0) return `Línea ${t + 1}: elija el tercero de la lista o deje el campo vacío`;
    return ls.some(l => l.cuenta.trim()) ? null : 'Agregue al menos una línea con cuenta';
  });

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId(), anio = this.anio(), formato = this.formato(), pt = this.porTercero();
      untracked(() => { if (empresa) this.cargar(anio, formato, pt); });
    });
  }

  private lineaVacia(): LineaAjuste { return { cuenta: '', terceroId: '', terceroTexto: '', debito: null, credito: null, nota: '' }; }

  cargar(anio = this.anio(), formato = this.formato(), pt = this.porTercero()): void {
    const vale = this.turno.nueva();
    this.cargando.set(true);
    this.error.set(null);
    this.datos.set(null);
    this.ajustes.set([]);
    this.detalle.set(null);
    this.turnoDetalle.nueva();
    this.vacioAjustes.set('Cargando…');
    this.api.conciliacion(anio, formato, pt).subscribe({
      next: d => { if (vale()) { this.datos.set(d); this.cargando.set(false); } },
      error: e => { if (vale()) { this.error.set(mensajeError(e)); this.cargando.set(false); } },
    });
    this.api.ajustes(anio).subscribe({
      next: a => { if (vale()) { this.ajustes.set(a); this.vacioAjustes.set(`Sin ajustes fiscales en ${anio}: la base fiscal es igual a la contable.`); } },
      error: e => { if (vale()) { this.error.set(mensajeError(e)); this.vacioAjustes.set('No se pudieron leer los ajustes: no se sabe si la base fiscal difiere de la contable.'); } },
    });
  }

  etiquetaTercero(t: Tercero): string { return `${t.numero} · ${t.nombre}`; }

  /** El contador busca por nombre o documento; el id interno lo pone la elección de la lista. */
  buscarTercero(i: number, texto: string): void {
    const hallado = this.sugerencias().find(t => this.etiquetaTercero(t) === texto);
    this.editarLinea(i, 'terceroTexto', texto);
    this.editarLinea(i, 'terceroId', hallado?.id ?? '');
    const q = texto.trim();
    const vale = this.turnoTerceros.nueva();
    if (hallado || q.length < 3) return;
    this.api.buscarTerceros(q).subscribe({ next: t => { if (vale()) this.sugerencias.set(t); }, error: e => { if (vale()) this.error.set(mensajeError(e)); } });
  }

  editarLinea(i: number, campo: keyof LineaAjuste, valor: string): void {
    const ls = [...this.lineas()];
    const l = { ...ls[i] } as any;
    l[campo] = campo === 'debito' || campo === 'credito' ? (valor === '' ? null : Number(valor)) : valor;
    ls[i] = l;
    this.lineas.set(ls);
  }

  agregarLinea(): void { this.lineas.set([...this.lineas(), this.lineaVacia()]); }
  quitarLinea(i: number): void { this.lineas.set(this.lineas().filter((_, j) => j !== i)); }

  guardarAjuste(): void {
    if (this.faltaEnLineas()) return;
    const lineas = this.lineas().filter(l => l.cuenta.trim()).map(l => ({ cuenta: l.cuenta.trim(), tercero_id: l.terceroId.trim() || null,
      debito: l.debito || null, credito: l.credito || null, nota: l.nota || null }));
    this.api.crearAjuste({ anio: this.anio(), tipo: this.tipo(), causa: this.causa(), concepto: this.concepto(), norma: this.norma() || null,
      soporte_ref: this.soporte() || null, lineas }).subscribe({
      next: () => {
        this.nuevo.set(false);
        this.concepto.set(''); this.norma.set(''); this.soporte.set('');
        this.lineas.set([this.lineaVacia(), this.lineaVacia()]);
        void Swal.fire({ icon: 'success', title: 'Ajuste guardado en borrador', text: 'Otra persona debe aprobarlo para que cuente en la base fiscal.' });
        this.cargar();
      },
      error: e => void Swal.fire({ icon: 'error', title: 'No se guardó el ajuste', text: mensajeError(e) }),
    });
  }

  /** Quien aprueba debe ver cuentas, terceros y valores: aprobar es la segunda firma del ajuste. */
  ver(a: Record<string, any>): void {
    const vale = this.turnoDetalle.nueva();
    this.detalle.set(null);
    this.api.ajuste(a['id']).subscribe({ next: d => { if (vale()) this.detalle.set(d); }, error: e => { if (vale()) this.error.set(mensajeError(e)); } });
  }

  sumaDetalle(campo: 'debito' | 'credito'): number {
    return sumar(((this.detalle()?.['detalle'] ?? []) as Record<string, any>[]).map(l => l[campo]));
  }

  async aprobar(a: Record<string, any>): Promise<void> {
    const r = await Swal.fire({ icon: 'question', titleText: `Aprobar el ajuste ${a['numero']}`, text: 'Al aprobarlo entra en la base fiscal. Para cambiarlo después hay que anularlo con motivo.',
      showCancelButton: true, confirmButtonText: 'Aprobar', cancelButtonText: 'Volver' });
    if (!r.isConfirmed) return;
    this.api.aprobarAjuste(a['id']).subscribe({ next: () => this.cargar(), error: e => void Swal.fire({ icon: 'error', title: 'No se aprobó', text: mensajeError(e) }) });
  }

  async anular(a: Record<string, any>): Promise<void> {
    const r = await Swal.fire({ titleText: `Anular el ajuste ${a['numero']}`, input: 'text', inputLabel: 'Motivo', showCancelButton: true, confirmButtonText: 'Anular',
      inputValidator: v => (v?.trim() ? null : 'Diga por qué se anula') });
    if (!r.isConfirmed) return;
    this.api.anularAjuste(a['id'], r.value.trim()).subscribe({ next: () => this.cargar(), error: e => void Swal.fire({ icon: 'error', title: 'No se anuló', text: mensajeError(e) }) });
  }

  descargar(): void {
    const marca = this.controles()['estructura_pendiente'] ? 'VISTA-PREVIA-' : '';
    descargarComo(this.api.conciliacionCsv(this.anio(), this.formato()), `${marca}conciliacion-${this.formato()}-${this.anio()}.csv`)
      .catch(e => this.error.set(mensajeError(e)));
  }

  irBorrador(formulario: string): void {
    void this.router.navigate(['/dashboard/contabilidad/borradores-fiscales'], { queryParams: { formulario, anio: this.anio(), periodo: 1 } });
  }
}
