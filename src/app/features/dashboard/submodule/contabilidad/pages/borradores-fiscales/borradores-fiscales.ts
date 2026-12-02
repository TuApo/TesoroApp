import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import Swal from 'sweetalert2';

import { FincoreContexto } from '../../core/fincore-contexto.service';
import { EstadoApi, UltimaPeticion, aniosRecientes, descargarComo } from '../../core/estado-api.service';
import { cifra, fechaCorta, pesos } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';

const MUNICIPIOS: [string, string][] = [['11001', 'Bogotá'], ['25754', 'Soacha'], ['25430', 'Madrid'], ['25473', 'Mosquera'], ['25286', 'Funza']];
const TIPOS: { codigo: string; nombre: string; periodos: number }[] = [
  { codigo: '110', nombre: '110 · Renta (personas jurídicas)', periodos: 1 },
  { codigo: '2516', nombre: '2516 · Conciliación fiscal', periodos: 1 },
  { codigo: '2517', nombre: '2517 · Conciliación fiscal', periodos: 1 },
  { codigo: '2593', nombre: '2593 · SIMPLE, anticipo bimestral', periodos: 6 },
  { codigo: '260', nombre: '260 · SIMPLE, declaración anual', periodos: 1 },
  { codigo: 'ICA', nombre: 'ICA por municipio', periodos: 6 },
  { codigo: 'RETEICA', nombre: 'ReteICA por municipio', periodos: 6 },
];

/**
 * Borradores 110, 2516/2517, SIMPLE, ICA y ReteICA: vista previa conciliada casilla por casilla contra el libro y, si la
 * definición oficial está vigente, versión con hash, revisión, aprobación y registro de la presentación.
 */
@Component({
  selector: 'app-fin-borradores-fiscales',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  templateUrl: './borradores-fiscales.html',
  styleUrls: ['../../styles/fin-comun.css', '../estado-comun.css'],
})
export class BorradoresFiscales {
  private api = inject(EstadoApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  readonly ctx = inject(FincoreContexto);
  readonly anios = aniosRecientes(4);
  readonly municipios = MUNICIPIOS;
  readonly tipos = TIPOS;
  readonly cifra = cifra;
  readonly pesos = pesos;
  readonly fecha = fechaCorta;

  readonly tipo = signal('110');
  readonly municipio = signal('11001');
  readonly anio = signal(new Date().getFullYear());
  readonly periodo = signal(1);
  readonly previa = signal<Record<string, any> | null>(null);
  readonly versiones = signal<Record<string, any>[]>([]);
  readonly lineas = signal<Record<string, any>[] | null>(null);
  readonly grupoLineas = signal<string | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly vacioVersiones = signal('Cargando…');
  private turno = new UltimaPeticion();

  readonly formulario = computed(() => this.tipo() === 'ICA' || this.tipo() === 'RETEICA' ? `${this.tipo()}-${this.municipio()}` : this.tipo());
  readonly periodos = computed(() => Array.from({ length: TIPOS.find(t => t.codigo === this.tipo())?.periodos ?? 1 }, (_, i) => i + 1));
  readonly hoja = computed(() => (this.previa()?.['hoja'] ?? []) as Record<string, any>[]);
  readonly columnas = computed(() => {
    const fijas = (this.previa()?.['controles']?.['columnas_hoja'] ?? []) as string[];
    if (fijas.length) return fijas;
    const c: string[] = [];
    for (const f of this.hoja()) for (const [k, v] of Object.entries(f)) if (!c.includes(k) && (v === null || typeof v !== 'object')) c.push(k);
    return c;
  });
  readonly casillas = computed(() => (this.previa()?.['controles']?.['conciliacion'] ?? []) as Record<string, any>[]);
  readonly distribucion = computed(() => (this.previa()?.['controles']?.['distribucion'] ?? null) as Record<string, any> | null);
  readonly vigente = computed(() => this.versiones().find(v => !['REEMPLAZADO', 'ANULADO'].includes(v['estado']) && v['periodo'] === this.periodo()) ?? null);

  constructor() {
    const qp = this.route.snapshot.queryParamMap;
    const f = qp.get('formulario');
    if (f) {
      const m = /^(ICA|RETEICA)-(\d{5})$/.exec(f);
      if (m) { this.tipo.set(m[1]); this.municipio.set(m[2]); } else this.tipo.set(f);
    }
    if (qp.get('anio')) this.anio.set(+qp.get('anio')!);
    if (qp.get('periodo')) this.periodo.set(+qp.get('periodo')!);
    effect(() => {
      const empresa = this.ctx.empresaId(), formulario = this.formulario(), anio = this.anio(), periodo = this.periodo();
      untracked(() => {
        void this.router.navigate([], { relativeTo: this.route, queryParams: { formulario, anio, periodo }, replaceUrl: true });
        if (empresa) this.cargar();
      });
    });
  }

  cambiarTipo(t: string): void {
    this.tipo.set(t);
    if (this.periodo() > (TIPOS.find(x => x.codigo === t)?.periodos ?? 1)) this.periodo.set(1);
  }

  cargar(): void {
    const vale = this.turno.nueva();
    this.cargando.set(true);
    this.error.set(null);
    this.lineas.set(null);
    this.previa.set(null);
    this.versiones.set([]);
    this.vacioVersiones.set('Cargando…');
    this.api.previa(this.formulario(), this.anio(), this.periodo()).subscribe({
      next: p => { if (vale()) { this.previa.set(p); this.cargando.set(false); } },
      error: e => { if (vale()) { this.error.set(mensajeError(e)); this.cargando.set(false); } },
    });
    this.api.versiones(this.formulario(), this.anio()).subscribe({
      next: v => { if (vale()) { this.versiones.set(v); this.vacioVersiones.set('Sin versiones guardadas.'); } },
      error: e => { if (vale()) { this.error.set(mensajeError(e)); this.vacioVersiones.set('No se pudieron leer las versiones.'); } },
    });
  }

  /** Encabezado legible de la hoja: los nombres internos van en snake_case. */
  nombreColumna(c: string): string {
    const t = c.replace(/_/g, ' ');
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  esNumero(v: unknown): boolean { return typeof v === 'number'; }

  valor(f: Record<string, any>, c: string): string {
    const v = f[c];
    if (typeof v === 'number') return cifra(v);
    return v === null || v === undefined ? '' : String(v);
  }

  generar(): void {
    this.api.generar(this.formulario(), this.anio(), this.periodo()).subscribe({
      next: v => { void Swal.fire({ icon: 'success', title: `Versión ${v['version']} guardada`, text: 'Otra persona la revisa y otra la aprueba.' }); this.cargar(); },
      error: e => void Swal.fire({ icon: 'error', title: 'No se guardó la versión', text: mensajeError(e) }),
    });
  }

  async revisar(v: Record<string, any>): Promise<void> {
    const r = await Swal.fire({ icon: 'question', titleText: `Revisar ${this.formulario()} v${v['version']}`,
      text: 'Su firma dice que revisó la conciliación casilla por casilla de esta versión. Otra persona la aprueba después.',
      showCancelButton: true, confirmButtonText: 'Marcar revisada', cancelButtonText: 'Volver' });
    if (!r.isConfirmed) return;
    this.api.revisar(v['id']).subscribe({ next: () => this.cargar(), error: e => void Swal.fire({ icon: 'error', title: 'No se revisó', text: mensajeError(e) }) });
  }

  async aprobar(v: Record<string, any>): Promise<void> {
    const r = await Swal.fire({ icon: 'question', titleText: `Aprobar ${this.formulario()} v${v['version']}`,
      text: `Total a pagar ${pesos(Number(v['total_a_pagar']))}. Revise la conciliación de esta pantalla: una versión aprobada queda en firme y para cambiarla hay que anularla con motivo.`,
      showCancelButton: true, confirmButtonText: 'Aprobar', cancelButtonText: 'Volver' });
    if (!r.isConfirmed) return;
    this.api.aprobar(v['id']).subscribe({ next: () => this.cargar(), error: e => void Swal.fire({ icon: 'error', title: 'No se aprobó', text: mensajeError(e) }) });
  }

  async anular(v: Record<string, any>): Promise<void> {
    const r = await Swal.fire({ icon: 'warning', titleText: `Anular ${this.formulario()} v${v['version']}`,
      text: v['estado'] === 'PRESENTADO' ? 'Esto solo cambia el registro de Contabilidad: lo presentado en el portal no se anula desde aquí.' : 'La versión deja de contar y se puede preparar otra.',
      input: 'text', inputLabel: 'Motivo', showCancelButton: true, confirmButtonText: 'Anular', cancelButtonText: 'Volver',
      inputValidator: x => (x?.trim() ? null : 'Diga por qué se anula') });
    if (!r.isConfirmed) return;
    this.api.anular(v['id'], r.value.trim()).subscribe({ next: () => this.cargar(), error: e => void Swal.fire({ icon: 'error', title: 'No se anuló', text: mensajeError(e) }) });
  }

  async presentar(v: Record<string, any>): Promise<void> {
    const r = await Swal.fire({ title: 'Registrar la presentación', text: 'Contabilidad no presenta: diligencie el formulario en el portal y escriba aquí su número.',
      input: 'text', inputLabel: 'Número del formulario', showCancelButton: true, confirmButtonText: 'Registrar',
      inputValidator: x => (x?.trim() ? null : 'Escriba el número del formulario') });
    if (!r.isConfirmed) return;
    this.api.presentar(v['id'], r.value.trim(), null).subscribe({ next: () => this.cargar(), error: e => void Swal.fire({ icon: 'error', title: 'No se registró', text: mensajeError(e) }) });
  }

  verLineas(grupo: string): void {
    const v = this.vigente();
    if (!v) { this.error.set('Guarde una versión para ver las líneas del libro detrás de cada grupo'); return; }
    this.grupoLineas.set(grupo);
    this.api.lineas(v['id'], grupo).subscribe({ next: l => this.lineas.set(l), error: e => this.error.set(mensajeError(e)) });
  }

  csv(v: Record<string, any>): void {
    descargarComo(this.api.hojaCsv(v['id']), `hoja-${this.formulario()}-${this.anio()}-${this.periodo()}-v${v['version']}.csv`).catch(e => this.error.set(mensajeError(e)));
  }
}
