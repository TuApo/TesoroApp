import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { EstadoPeriodo, MESES, Periodo } from '../../core/fincore.models';
import { fechaCorta, fechaHora } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';

type CampoEstado = 'estado_gl' | 'estado_cxp' | 'estado_cxc' | 'estado_tes' | 'estado_fact' | 'estado_nom' | 'estado_act';

interface Subledger { codigo: string; nombre: string; corto: string; campo: CampoEstado }

/** Módulos con estado propio por período (el GL manda sobre todos). */
const SUBLEDGERS: readonly Subledger[] = [
  { codigo: 'GL', nombre: 'Contabilidad general', corto: 'GL', campo: 'estado_gl' },
  { codigo: 'CXP', nombre: 'Cuentas por pagar', corto: 'CxP', campo: 'estado_cxp' },
  { codigo: 'CXC', nombre: 'Cuentas por cobrar', corto: 'CxC', campo: 'estado_cxc' },
  { codigo: 'TES', nombre: 'Tesorería', corto: 'Tesorería', campo: 'estado_tes' },
  { codigo: 'FACT', nombre: 'Facturación', corto: 'Facturación', campo: 'estado_fact' },
  { codigo: 'NOM', nombre: 'Nómina', corto: 'Nómina', campo: 'estado_nom' },
  { codigo: 'ACT', nombre: 'Activos fijos', corto: 'Activos', campo: 'estado_act' },
];

const TEXTO: Record<EstadoPeriodo, string> = { ABIERTO: 'Abierto', EN_CIERRE: 'En cierre', CERRADO: 'Cerrado' };
const ICONO: Record<EstadoPeriodo, string> = { ABIERTO: 'lock_open', EN_CIERRE: 'hourglass_top', CERRADO: 'lock' };

/**
 * Períodos y cierre: rejilla año × 13 períodos × 7 módulos. Clic en una celda → Abrir / En cierre /
 * Cerrar. Reabrir un período cerrado pide motivo (queda en la bitácora) y el servidor exige rol
 * de administrador; cerrar contabilidad general cierra todos los módulos de ese período.
 */
@Component({
  selector: 'app-fin-periodos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatMenuModule, MatTooltipModule, RouterLink],
  templateUrl: './periodos.html',
  styleUrls: ['../../styles/fin-comun.css', './periodos.css'],
})
export class Periodos {
  private api = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);

  readonly subledgers = SUBLEDGERS;
  readonly meses = MESES;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;

  readonly anio = signal(this.ctx.anio());
  readonly periodos = signal<Periodo[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  /** «periodo-subledger» de la celda que se está cambiando. */
  readonly cambiando = signal<string | null>(null);

  readonly anios = computed(() => {
    const hoy = new Date().getFullYear();
    const lista = Array.from({ length: 7 }, (_, i) => hoy + 1 - i);
    if (!lista.includes(this.anio())) lista.push(this.anio());
    return lista.sort((a, b) => b - a);
  });

  readonly resumen = computed(() => {
    const ps = this.periodos();
    const glCerrados = ps.filter(p => p.estado_gl === 'CERRADO').length;
    const celdasEnCierre = ps.reduce((n, p) => n + SUBLEDGERS.filter(s => p[s.campo] === 'EN_CIERRE').length, 0);
    const celdasCerradas = ps.reduce((n, p) => n + SUBLEDGERS.filter(s => p[s.campo] === 'CERRADO').length, 0);
    const ultimo = [...ps].reverse().find(p => p.estado_gl === 'CERRADO') ?? null;
    // Períodos anteriores al último cerrado que siguen abiertos (suele ser un olvido).
    const huecos = ultimo ? ps.filter(p => p.periodo < ultimo.periodo && p.estado_gl !== 'CERRADO').map(p => MESES[p.periodo - 1]) : [];
    return { glCerrados, celdasEnCierre, celdasCerradas, total: ps.length * SUBLEDGERS.length, ultimo, huecos };
  });

  constructor() {
    // El año sigue al del contexto (barra superior) cuando este cambia.
    effect(() => {
      const a = this.ctx.anio();
      untracked(() => this.anio.set(a));
    });
    effect(() => {
      const a = this.anio();
      const empresa = this.ctx.empresaId();
      if (!empresa) return;
      untracked(() => this.cargar(a));
    });
  }

  cargar(anio = this.anio()): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.periodos(anio).subscribe({
      next: ps => { if (anio === this.anio()) { this.periodos.set(ps); this.cargando.set(false); } },
      error: e => { this.error.set(mensajeError(e, 'No se pudieron cargar los períodos')); this.periodos.set([]); this.cargando.set(false); },
    });
  }

  moverAnio(delta: number): void {
    this.anio.update(a => a + delta);
  }

  elegirAnio(valor: string): void {
    const a = Number(valor);
    if (a) this.anio.set(a);
  }

  texto(e: EstadoPeriodo): string {
    return TEXTO[e] ?? e;
  }

  icono(e: EstadoPeriodo): string {
    return ICONO[e] ?? 'help';
  }

  cerradosDe(p: Periodo): number {
    return SUBLEDGERS.filter(s => p[s.campo] === 'CERRADO').length;
  }

  esActual(p: Periodo): boolean {
    return p.anio === this.ctx.anio() && p.periodo === this.ctx.periodo();
  }

  /** Lleva el contexto de todo el módulo a este período. */
  trabajarEn(p: Periodo): void {
    this.ctx.irAPeriodo(p.anio, p.periodo);
    void Swal.fire({ toast: true, position: 'bottom-end', icon: 'info', title: `Trabajando en ${MESES[p.periodo - 1]} ${p.anio}`, timer: 1800, showConfirmButton: false });
  }

  estadoDe(p: Periodo, s: Subledger): EstadoPeriodo {
    return p[s.campo];
  }

  async cambiar(p: Periodo, s: Subledger, estado: EstadoPeriodo): Promise<void> {
    const actual = p[s.campo];
    if (actual === estado) return;
    const etiqueta = `${MESES[p.periodo - 1]} ${p.anio}`;
    const reapertura = actual === 'CERRADO';
    let motivo: string | undefined;

    if (reapertura) {
      const r = await Swal.fire({
        icon: 'warning',
        titleText: `${estado === 'ABIERTO' ? 'Reabrir' : 'Pasar a «en cierre»'} ${s.nombre.toLowerCase()} · ${etiqueta}`,
        html: 'El período volverá a admitir cambios. <b>Queda registrado en la bitácora</b> con su motivo y solo lo puede hacer un administrador.'
          + (s.codigo === 'GL' ? '<br><br>Los demás módulos del período siguen cerrados: ábralos uno a uno si hace falta.' : ''),
        input: 'textarea',
        inputLabel: 'Motivo (obligatorio)',
        inputPlaceholder: 'Ej.: ajuste de provisiones solicitado por la revisoría fiscal',
        inputValidator: v => (!v?.trim() ? 'Indique el motivo de la reapertura' : null),
        showCancelButton: true,
        confirmButtonText: estado === 'ABIERTO' ? 'Reabrir' : 'Pasar a en cierre',
        cancelButtonText: 'Cancelar',
      });
      if (!r.isConfirmed) return;
      motivo = String(r.value ?? '').trim();
    } else {
      const textos: Record<EstadoPeriodo, { titulo: string; texto: string; boton: string }> = {
        CERRADO: {
          titulo: `Cerrar ${s.nombre.toLowerCase()} · ${etiqueta}`,
          texto: (s.codigo === 'GL'
            ? 'Cerrar contabilidad general cierra también TODOS los módulos de este período y nadie podrá registrar movimientos con esa fecha.'
            : `Nadie podrá registrar movimientos de ${s.nombre.toLowerCase()} con fecha de ${etiqueta}.`)
            + ' Reabrirlo después exige un administrador y un motivo.',
          boton: 'Cerrar período',
        },
        EN_CIERRE: {
          titulo: `${s.nombre} · ${etiqueta} en cierre`,
          texto: 'El período queda en revisión: deja de admitir movimientos mientras se cierra, pero se puede volver a abrir sin motivo.',
          boton: 'Pasar a en cierre',
        },
        ABIERTO: {
          titulo: `Abrir ${s.nombre.toLowerCase()} · ${etiqueta}`,
          texto: 'El período vuelve a admitir movimientos.',
          boton: 'Abrir',
        },
      };
      const t = textos[estado];
      const r = await Swal.fire({
        icon: estado === 'CERRADO' ? 'question' : 'info', titleText: t.titulo, text: t.texto,
        showCancelButton: true, confirmButtonText: t.boton, cancelButtonText: 'Cancelar',
      });
      if (!r.isConfirmed) return;
    }

    this.cambiando.set(`${p.periodo}-${s.codigo}`);
    this.api.cambiarPeriodo(p.anio, p.periodo, s.codigo, estado, motivo).subscribe({
      next: nuevo => {
        this.periodos.update(ps => ps.map(x => (x.periodo === nuevo.periodo ? nuevo : x)));
        this.cambiando.set(null);
        if (p.anio === this.ctx.anio()) void this.ctx.cargarPeriodos();
        void Swal.fire({
          toast: true, position: 'bottom-end', icon: 'success', showConfirmButton: false, timer: 2200,
          title: `${s.corto} · ${etiqueta}: ${TEXTO[estado].toLowerCase()}`,
        });
      },
      error: e => {
        this.cambiando.set(null);
        const err = e as { status?: number };
        const texto = err?.status === 403 && reapertura
          ? 'Solo un administrador puede reabrir un período cerrado.'
          : mensajeError(e, 'No se pudo cambiar el estado del período');
        void Swal.fire({ icon: 'error', title: 'No se pudo cambiar', text: texto });
      },
    });
  }
}
