import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';

import { CierreApi, Fila, MOTIVO_SOLO_LECTURA, errorConCodigo, soloLecturaEmpresa } from '../../core/cierre-api.service';
import { UltimaPeticion } from '../../core/estado-api.service';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { cifra, fechaCorta, fechaHora, hoyIso, leerMonto, pesos } from '../../core/formato';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';

interface FormInversion { participada: string; cuenta_inversion: string; cuenta_plusvalia: string; costo: string; pct_adquirido: string; fecha_adquisicion: string; patrimonio: { cuenta: string; valor: string }[] }

const formVacio = (): FormInversion => ({ participada: '', cuenta_inversion: '', cuenta_plusvalia: '', costo: '', pct_adquirido: '', fecha_adquisicion: hoyIso(), patrimonio: [{ cuenta: '', valor: '' }] });

/**
 * Panel del grupo [CON-08, CNS-01]: espejos intercompañía de la empresa activa (propuestos en borrador en la empresa destino),
 * inversiones que se eliminan contra el patrimonio de la participada y tabla de homologación con que se consolida el grupo.
 * El método de inversión-patrimonio no está validado por un contador: sin filas no se aplica.
 */
@Component({
  selector: 'app-fin-panel-grupo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, RouterLink, SelectorCuenta],
  templateUrl: './panel-grupo.html',
  styleUrls: ['../../styles/fin-comun.css', '../estado-comun.css'],
})
export class PanelGrupo {
  private api = inject(CierreApi);
  private fincore = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);

  readonly grupo = input.required<Fila>();
  /** El grupo cambió (homologación): quien lo contiene lo vuelve a leer. */
  readonly cambio = output<void>();

  readonly soloLectura = soloLecturaEmpresa();
  readonly motivoSoloLectura = MOTIVO_SOLO_LECTURA;
  readonly cifra = cifra;
  readonly pesos = pesos;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;

  readonly ocupado = signal<string | null>(null);

  // Espejos
  readonly espejos = signal<Fila[]>([]);
  readonly errorEspejos = signal<string | null>(null);
  readonly numeroOrigen = signal('');
  readonly destino = signal('');
  readonly destinos = computed(() => this.ctx.empresas().filter(e => e.id !== this.ctx.empresaId()));

  // Inversiones
  readonly inversiones = signal<Fila[]>([]);
  readonly errorInversiones = signal<string | null>(null);
  readonly form = signal<FormInversion | null>(null);
  readonly errorForm = signal<string | null>(null);
  readonly miembros = computed(() => (this.grupo()['miembros'] ?? []) as Fila[]);

  // Homologación
  readonly tablas = signal<Fila[]>([]);
  readonly tabla = signal('');
  readonly errorTabla = signal<string | null>(null);

  private turno = new UltimaPeticion();

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId(), id = this.grupo()['id'] as string, tabla = (this.grupo()['tabla_homologacion'] ?? '') as string;
      untracked(() => { this.tabla.set(tabla); if (empresa && id) this.cargar(id); });
    });
  }

  private cargar(id: string): void {
    const vale = this.turno.nueva();
    this.errorEspejos.set(null);
    this.errorInversiones.set(null);
    this.api.espejos().subscribe({
      next: r => { if (vale()) this.espejos.set(r); },
      error: e => { if (vale()) { this.espejos.set([]); this.errorEspejos.set(errorConCodigo(e, 'No se pudieron leer los espejos')); } },
    });
    this.api.inversiones(id).subscribe({
      next: r => { if (vale()) this.inversiones.set(r); },
      error: e => { if (vale()) { this.inversiones.set([]); this.errorInversiones.set(errorConCodigo(e, 'No se pudieron leer las inversiones')); } },
    });
    this.fincore.homologaciones().subscribe({ next: t => this.tablas.set(t), error: () => this.tablas.set([]) });
  }

  nombreEmpresa(id: string | null): string {
    const e = this.ctx.empresas().find(x => x.id === id);
    return e?.nombre_corto || e?.razon_social || (id ?? '');
  }

  esDestino(e: Fila): boolean { return e['destino_company_id'] === this.ctx.empresaId(); }

  // ── Espejos ──
  async proponer(): Promise<void> {
    const numero = this.numeroOrigen().trim(), destino = this.destino();
    if (this.ocupado() || !numero || !destino) return;
    this.ocupado.set('proponer');
    this.errorEspejos.set(null);
    try {
      // El servicio pide el id; quien opera conoce el número del comprobante.
      const r = await firstValueFrom(this.fincore.comprobantes({ q: numero, estado: 'CONTABILIZADO', limite: 20 }));
      const c = r.filas.find(f => f.numero === numero);
      if (!c) { this.errorEspejos.set(`No hay un comprobante contabilizado con el número ${numero} en esta empresa`); return; }
      await firstValueFrom(this.api.proponerEspejo(c.id, destino));
      this.numeroOrigen.set('');
      this.avisar('Espejo propuesto en borrador en la empresa destino');
      this.cargar(this.grupo()['id']);
    } catch (e) {
      this.errorEspejos.set(errorConCodigo(e, 'No se pudo proponer el espejo'));
    } finally {
      this.ocupado.set(null);
    }
  }

  async rechazar(e: Fila): Promise<void> {
    if (this.ocupado()) return;
    const r = await Swal.fire({ icon: 'warning', titleText: `Rechazar el espejo de ${e['origen_numero'] ?? 'este comprobante'}`, text: 'El borrador queda anulado y el origen puede volver a proponerlo.',
      input: 'text', inputLabel: 'Motivo', inputValidator: x => (!x?.trim() ? 'Escriba el motivo' : null), showCancelButton: true, confirmButtonText: 'Rechazar', cancelButtonText: 'Cancelar' });
    if (!r.isConfirmed) return;
    this.ocupado.set(e['id']);
    this.api.rechazarEspejo(e['id'], String(r.value).trim()).subscribe({
      next: () => { this.ocupado.set(null); this.avisar('Espejo rechazado'); this.cargar(this.grupo()['id']); },
      error: x => { this.ocupado.set(null); void Swal.fire({ icon: 'warning', titleText: 'No se pudo rechazar', text: errorConCodigo(x) }); },
    });
  }

  // ── Inversiones ──
  nueva(): void { this.errorForm.set(null); this.form.set(formVacio()); }
  cambiar(c: Partial<FormInversion>): void { this.form.update(f => (f ? { ...f, ...c } : f)); }
  cambiarPatrimonio(i: number, c: Partial<{ cuenta: string; valor: string }>): void { this.form.update(f => (f ? { ...f, patrimonio: f.patrimonio.map((p, j) => (j === i ? { ...p, ...c } : p)) } : f)); }
  agregarPatrimonio(): void { this.form.update(f => (f ? { ...f, patrimonio: [...f.patrimonio, { cuenta: '', valor: '' }] } : f)); }

  guardarInversion(): void {
    const f = this.form();
    if (!f || this.ocupado()) return;
    const patrimonio: Record<string, number> = {};
    for (const p of f.patrimonio) if (p.cuenta) patrimonio[p.cuenta] = leerMonto(p.valor) ?? 0;
    this.ocupado.set('inversion');
    this.errorForm.set(null);
    this.api.agregarInversion(this.grupo()['id'], {
      participada_company_id: f.participada || null, cuenta_inversion: f.cuenta_inversion, cuenta_plusvalia: f.cuenta_plusvalia, costo: leerMonto(f.costo),
      pct_adquirido: leerMonto(f.pct_adquirido), fecha_adquisicion: f.fecha_adquisicion, patrimonio,
    }).subscribe({
      next: () => { this.ocupado.set(null); this.form.set(null); this.avisar('Inversión registrada'); this.cargar(this.grupo()['id']); },
      error: e => { this.ocupado.set(null); this.errorForm.set(errorConCodigo(e, 'No se pudo registrar la inversión')); },
    });
  }

  async quitar(i: Fila): Promise<void> {
    if (this.ocupado()) return;
    const r = await Swal.fire({ icon: 'warning', titleText: 'Quitar esta inversión', text: `${this.nombreEmpresa(i['participada_company_id'])} · cuenta ${i['cuenta_inversion']}. La consolidación deja de eliminarla.`,
      showCancelButton: true, confirmButtonText: 'Quitar', cancelButtonText: 'Cancelar' });
    if (!r.isConfirmed) return;
    this.ocupado.set(i['id']);
    this.api.quitarInversion(this.grupo()['id'], i['id']).subscribe({
      next: () => { this.ocupado.set(null); this.avisar('Inversión quitada'); this.cargar(this.grupo()['id']); },
      error: e => { this.ocupado.set(null); void Swal.fire({ icon: 'warning', titleText: 'No se pudo quitar', text: errorConCodigo(e) }); },
    });
  }

  // ── Homologación ──
  guardarTabla(): void {
    const g = this.grupo();
    if (this.ocupado()) return;
    this.ocupado.set('tabla');
    this.errorTabla.set(null);
    this.api.guardarGrupoConHomologacion({
      nombre: g['nombre'], descripcion: g['descripcion'] ?? null, tabla_homologacion: this.tabla(),
      miembros: this.miembros().map(m => ({ company_id: m['company_id'], participacion: m['participacion'], metodo: m['metodo'], es_matriz: !!m['es_matriz'] })),
    }).subscribe({
      next: () => { this.ocupado.set(null); this.avisar(this.tabla() ? 'Tabla de homologación guardada' : 'El grupo vuelve a sumar por código de cuenta'); this.cambio.emit(); },
      error: e => { this.ocupado.set(null); this.errorTabla.set(errorConCodigo(e, 'No se pudo guardar la tabla')); },
    });
  }

  chip(e: string): string { return e === 'CONTABILIZADO' ? 'fin-chip--ok' : e === 'RECHAZADO' || e === 'ANULADO' ? 'fin-chip--danger' : e === 'PROPUESTO' ? 'fin-chip--warn' : 'fin-chip--info'; }

  private avisar(titleText: string): void { void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2600, showConfirmButton: false, titleText }); }
}
