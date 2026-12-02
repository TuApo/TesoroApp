import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription } from 'rxjs';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral, VistaPanel } from '../../core/panel-lateral.service';
import { Comprobante, Cuenta, Linaje, Movimiento, ParamEfectivo, ParamVersion, ParamDefinicion, Tercero, MESES_CORTOS } from '../../core/fincore.models';
import { cifra, fechaCorta, fechaHora, nitCompleto, pesos, valorParametro } from '../../core/formato';
import { ColumnaGrilla, GrillaVirtual } from '../grilla-virtual/grilla-virtual';
import { OrigenSoporte } from '../origen-soporte/origen-soporte';

/** Filas por bloque del panel de movimientos. */
const BLOQUE_MOVIMIENTOS = 500;

/**
 * Panel lateral de vista previa y drill-down. Carga lo que pide la vista de arriba de la pila y
 * permite seguir bajando (movimientos → comprobante → linaje) sin perder la pantalla de fondo.
 */
@Component({
  selector: 'app-fin-panel-lateral',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, OrigenSoporte, GrillaVirtual],
  templateUrl: './panel-lateral.html',
  styleUrls: ['../../styles/fin-comun.css', './panel-lateral.css'],
})
export class PanelLateralComponent {
  readonly panel = inject(PanelLateral);
  private api = inject(FincoreApi);
  private ctx = inject(FincoreContexto);
  private router = inject(Router);

  readonly titulo = PanelLateral.titulo;
  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly nit = nitCompleto;
  readonly valorParametro = valorParametro;
  readonly meses = MESES_CORTOS;

  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly comprobante = signal<Comprobante | null>(null);
  readonly linaje = signal<Linaje | null>(null);
  readonly movimientos = signal<Movimiento[]>([]);
  readonly movTotal = signal(0);
  readonly movTotales = signal({ debito: 0, credito: 0 });
  readonly movTruncado = signal(false);
  readonly movCargandoMas = signal(false);
  readonly errorMas = signal<string | null>(null);
  private movPeticion?: Subscription;
  readonly claveMov = (m: Movimiento): string => `${m.entry_id}-${m.linea}`;
  readonly columnasMov: ColumnaGrilla<Movimiento>[] = [
    { id: 'fecha', titulo: 'Fecha', ancho: 96, mono: true, valor: m => m.fecha, texto: m => fechaCorta(m.fecha) },
    { id: 'comprobante', titulo: 'Comprobante', ancho: 190, flexible: true, valor: m => `${m.numero} ${m.descripcion || m.comprobante}` },
    { id: 'tercero', titulo: 'Tercero', ancho: 150, flexible: true, valor: m => m.tercero, texto: m => m.tercero ?? '—' },
    { id: 'cc', titulo: 'CC', ancho: 80, mono: true, valor: m => m.cc },
    { id: 'debito', titulo: 'Débito', ancho: 118, cifra: true, total: true, valor: m => m.debito },
    { id: 'credito', titulo: 'Crédito', ancho: 118, cifra: true, total: true, valor: m => m.credito },
  ];
  readonly tercero = signal<{ tercero: Tercero; cuentas_bancarias: Record<string, any>[] } | null>(null);
  readonly cuenta = signal<Cuenta | null>(null);
  readonly cuentaMovs = signal<{ saldo_inicial: number; saldo_final: number; total_debitos: number; total_creditos: number; movimientos: Movimiento[] } | null>(null);
  readonly parametro = signal<{ definicion: ParamDefinicion; efectivo: ParamEfectivo; origen: string } | null>(null);
  readonly versiones = signal<ParamVersion[]>([]);

  constructor() {
    effect(() => {
      const v = this.panel.actual();
      untracked(() => { if (v) this.cargar(v); });
    });
  }

  private cargar(v: VistaPanel): void {
    this.error.set(null);
    this.cargando.set(true);
    const fin = () => this.cargando.set(false);
    const fallo = (e: any) => { this.error.set(e?.error?.message ?? 'No se pudo cargar'); fin(); };
    switch (v.tipo) {
      case 'comprobante':
        this.comprobante.set(null);
        this.api.comprobante(v.id).subscribe({ next: c => { this.comprobante.set(c); fin(); }, error: fallo });
        break;
      case 'linaje':
        this.linaje.set(null);
        this.api.linaje(v.id).subscribe({ next: l => { this.linaje.set(l); fin(); }, error: fallo });
        break;
      case 'movimientos':
        this.movPeticion?.unsubscribe();
        this.movimientos.set([]);
        this.movTotal.set(0);
        this.movTotales.set({ debito: 0, credito: 0 });
        this.movTruncado.set(false);
        this.movCargandoMas.set(false);
        this.errorMas.set(null);
        this.movPeticion = this.pedirMovimientos(v, 0).subscribe({ next: r => { this.ponerMovimientos(r); fin(); }, error: fallo });
        break;
      case 'tercero':
        this.tercero.set(null);
        this.api.tercero(v.id).subscribe({ next: t => { this.tercero.set(t); fin(); }, error: fallo });
        break;
      case 'cuenta': {
        this.cuenta.set(null);
        this.cuentaMovs.set(null);
        const r = this.ctx.rangoPeriodo();
        this.api.buscarCuentas(v.codigo, false, 5).subscribe({
          next: cs => this.cuenta.set(cs.find(c => c.codigo === v.codigo) ?? cs[0] ?? null),
          error: () => {},
        });
        this.api.auxiliar({ cuenta: v.codigo, desde: `${this.ctx.anio()}-01-01`, hasta: r.hasta, limite: 200 })
          .subscribe({ next: a => { this.cuentaMovs.set(a); fin(); }, error: fallo });
        break;
      }
      case 'parametro':
        this.parametro.set(null);
        this.versiones.set([]);
        this.api.parametro(v.clave).subscribe({ next: p => { this.parametro.set(p); fin(); }, error: fallo });
        this.api.versiones(v.clave).subscribe({ next: vs => this.versiones.set(vs), error: () => {} });
        break;
    }
  }

  private pedirMovimientos(v: Extract<VistaPanel, { tipo: 'movimientos' }>, offset: number) {
    return this.api.movimientosPagina({
      cuenta: v.cuenta, anio: v.anio, desde: v.desde, hasta: v.hasta, tercero: v.tercero, cc: v.cc,
      sin_tercero: v.sin_tercero || null, sin_cc: v.sin_cc || null, acumulado: v.acumulado || null, sin_cierre: v.sin_cierre || null, sin_cierre_anio: v.sin_cierre_anio || null,
      limite: BLOQUE_MOVIMIENTOS, offset,
    });
  }

  private ponerMovimientos(r: { filas: Movimiento[]; total: number; truncado: boolean; totales: { debito: number; credito: number } }): void {
    const filas = r.filas.map(m => ({ ...m, debito: Number(m.debito ?? 0), credito: Number(m.credito ?? 0) }));
    this.movimientos.update(l => [...l, ...filas]);
    this.movTotal.set(Number(r.total));
    this.movTotales.set({ debito: Number(r.totales.debito), credito: Number(r.totales.credito) });
    this.movTruncado.set(r.truncado);
  }

  /** La grilla llegó cerca del final de lo cargado: trae el bloque siguiente. */
  masMovimientos(): void {
    const v = this.panel.actual();
    if (v?.tipo !== 'movimientos' || this.movCargandoMas() || !this.movTruncado()) return;
    this.movCargandoMas.set(true);
    this.errorMas.set(null);
    this.movPeticion = this.pedirMovimientos(v, this.movimientos().length).subscribe({
      next: r => { this.ponerMovimientos(r); this.movCargandoMas.set(false); },
      error: e => { this.movTruncado.set(false); this.movCargandoMas.set(false); this.errorMas.set(e?.error?.message ?? 'No se pudo cargar el siguiente bloque'); },
    });
  }

  abrirMovimiento(m: Movimiento): void {
    this.abrirComprobante(m.entry_id, m.numero);
  }

  abrirComprobante(id: string, numero?: string | null): void {
    this.panel.apilar({ tipo: 'comprobante', id, titulo: numero ?? 'Comprobante' });
  }

  verLinaje(c: Comprobante): void {
    this.panel.apilar({ tipo: 'linaje', id: c.id, titulo: 'Linaje ' + (c.numero ?? '') });
  }

  verMovimientosCuenta(codigo: string): void {
    this.panel.apilar({ tipo: 'movimientos', cuenta: codigo, anio: this.ctx.anio(), desde: 1, hasta: Math.min(this.ctx.periodo(), 12) });
  }

  editar(c: Comprobante): void {
    this.panel.cerrar();
    this.router.navigate(['/dashboard/contabilidad/comprobantes', c.id, 'editar']);
  }

  abrirEnPagina(c: Comprobante): void {
    this.panel.cerrar();
    this.router.navigate(['/dashboard/contabilidad/comprobantes', c.id]);
  }

  contabilizar(c: Comprobante): void {
    this.cargando.set(true);
    this.api.contabilizar(c.id).subscribe({
      next: r => { this.comprobante.set(r); this.cargando.set(false); void Swal.fire({ icon: 'success', title: `Contabilizado ${r.numero}`, timer: 1600, showConfirmButton: false }); },
      error: e => { this.cargando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo contabilizar', text: e?.error?.message ?? '' }); },
    });
  }

  async reversar(c: Comprobante): Promise<void> {
    const r = await Swal.fire({
      title: `Reversar ${c.numero}`,
      html: 'Se registrará un comprobante espejo (débitos ↔ créditos) enlazado a este. El original no se modifica.',
      input: 'text', inputLabel: 'Motivo (queda en la bitácora)', inputPlaceholder: 'Ej.: valor mal digitado',
      showCancelButton: true, confirmButtonText: 'Reversar', cancelButtonText: 'Cancelar',
      inputValidator: v => (!v?.trim() ? 'Indique el motivo' : null),
    });
    if (!r.isConfirmed) return;
    this.cargando.set(true);
    this.api.reversar(c.id, r.value).subscribe({
      next: rev => { this.cargando.set(false); this.panel.apilar({ tipo: 'comprobante', id: rev.id, titulo: rev.numero ?? 'Reversión' }); },
      error: e => { this.cargando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo reversar', text: e?.error?.message ?? '' }); },
    });
  }

  verTercero(id: string | null, nombre?: string | null): void {
    if (id) this.panel.apilar({ tipo: 'tercero', id, titulo: nombre ?? 'Tercero' });
  }

  verParametro(clave: string): void {
    this.panel.apilar({ tipo: 'parametro', clave });
  }

  irAParametro(clave: string): void {
    this.panel.cerrar();
    this.router.navigate(['/dashboard/contabilidad/parametros'], { queryParams: { clave } });
  }

  irAAuxiliarTercero(t: Tercero): void {
    this.panel.cerrar();
    this.router.navigate(['/dashboard/contabilidad/auxiliar'], { queryParams: { tercero: t.id } });
  }

  estadoChip(estado: string): string {
    switch (estado) {
      case 'CONTABILIZADO': return 'fin-chip fin-chip--ok';
      case 'BORRADOR': return 'fin-chip fin-chip--warn';
      case 'REVERSADO': return 'fin-chip fin-chip--violeta';
      case 'VIGENTE': return 'fin-chip fin-chip--ok';
      case 'PENDIENTE_VALIDACION': return 'fin-chip fin-chip--warn';
      case 'EN_APROBACION': return 'fin-chip fin-chip--info';
      default: return 'fin-chip';
    }
  }

  origenesLinaje(l: Linaje): { etiqueta: string; valor: string }[] {
    const o = l.origen as Record<string, string | null>;
    const out: { etiqueta: string; valor: string }[] = [];
    const add = (etiqueta: string, v: unknown) => { if (v) out.push({ etiqueta, valor: String(v) }); };
    add('Origen', o['origen']);
    add('Sistema fuente', o['source_system']);
    add('Id en la fuente', o['source_id']);
    add('Evento', o['source_event_id']);
    add('Documento canónico', o['canonical_document_id']);
    add('Versión de regla', o['rule_version_id']);
    return out;
  }

  parametrosUsados(l: Linaje): { clave: string; version?: string; valor?: string }[] {
    const raw = (l.origen as Record<string, unknown>)['parametros'];
    if (!raw) return [];
    try {
      const p = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (Array.isArray(p)) return p;
      return Object.entries(p as Record<string, unknown>).map(([clave, v]) => ({ clave, valor: typeof v === 'object' ? JSON.stringify(v) : String(v) }));
    } catch {
      return [];
    }
  }
}
