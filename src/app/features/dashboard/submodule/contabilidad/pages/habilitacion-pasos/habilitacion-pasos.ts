import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { fechaCorta, fechaHora } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';

export type EstadoGestion = 'PENDIENTE' | 'EN_CURSO' | 'HECHO';

export interface PasoHabilitacionApi {
  paso: string; orden: number; titulo: string; estado_derivado: 'hecho' | 'pendiente' | 'no_aplica' | 'sin_dato'; detalle: string;
  exige_segregacion: boolean; responsable: string | null; evidencia_ref: string | null; estado: EstadoGestion; notas: string | null;
  abierto_por: string | null; abierto_en: string | null; actualizado_por: string | null; actualizado_en: string | null; lo_abri_yo: boolean;
  tarea_id: string | null; tarea_estado: string | null; tarea_vence: string | null;
}

interface FormPaso { responsable: string; evidencia_ref: string; estado: EstadoGestion; notas: string }

const TEXTO_ESTADO: Record<EstadoGestion, string> = { PENDIENTE: 'Pendiente', EN_CURSO: 'En curso', HECHO: 'Hecho' };
const TEXTO_DERIVADO: Record<PasoHabilitacionApi['estado_derivado'], string> = { hecho: 'Listo', pendiente: 'Falta', no_aplica: 'No aplica', sin_dato: 'Por verificar' };

/**
 * Seguimiento del camino de habilitación [FE-HAB]: quién responde por cada paso, con qué soporte y en qué va.
 * El estado que comprueba el sistema lo calcula el servidor; la evidencia es una referencia o un enlace, no un archivo.
 */
@Component({
  selector: 'app-fin-habilitacion-pasos',
  standalone: true,
  imports: [MatIconModule],
  templateUrl: './habilitacion-pasos.html',
  styleUrls: ['../../styles/fin-comun.css', './habilitacion-pasos.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HabilitacionPasos {
  private api = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);

  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly textoEstado = TEXTO_ESTADO;
  readonly textoDerivado = TEXTO_DERIVADO;
  readonly estados: EstadoGestion[] = ['PENDIENTE', 'EN_CURSO', 'HECHO'];

  readonly pasos = signal<PasoHabilitacionApi[]>([]);
  readonly puedeEditar = signal(false);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly editando = signal<string | null>(null);
  readonly form = signal<FormPaso | null>(null);
  readonly guardando = signal(false);
  readonly errorForm = signal<string | null>(null);

  readonly avance = computed(() => {
    const todos = this.pasos();
    const hechos = todos.filter(p => p.estado === 'HECHO').length;
    return { hechos, total: todos.length };
  });

  /** Evita que una respuesta tardía de otra empresa pise la lista actual. */
  private peticion = 0;

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => { if (empresa) this.cargar(); });
    });
  }

  cargar(): void {
    const turno = ++this.peticion;
    this.cargando.set(true);
    this.error.set(null);
    this.cerrarForm();
    this.api.feHabilitacionPasos().subscribe({
      next: r => { if (turno === this.peticion) this.aplicar(r); },
      error: e => {
        if (turno !== this.peticion) return;
        this.cargando.set(false);
        this.pasos.set([]);
        this.error.set(mensajeError(e, 'No se pudo cargar el seguimiento de la habilitación'));
      },
    });
  }

  private aplicar(r: Record<string, any>): void {
    this.pasos.set((r['pasos'] ?? []) as PasoHabilitacionApi[]);
    this.puedeEditar.set(!!r['puede_editar']);
    this.cargando.set(false);
  }

  abrirForm(p: PasoHabilitacionApi): void {
    this.errorForm.set(null);
    this.editando.set(p.paso);
    this.form.set({ responsable: p.responsable ?? '', evidencia_ref: p.evidencia_ref ?? '', estado: p.estado, notas: p.notas ?? '' });
  }

  cerrarForm(): void {
    this.editando.set(null);
    this.form.set(null);
    this.errorForm.set(null);
  }

  poner<K extends keyof FormPaso>(campo: K, valor: FormPaso[K]): void {
    this.form.update(f => (f ? { ...f, [campo]: valor } : f));
  }

  /** El paso de firma lo abre una persona y lo cierra otra: quien lo abrió no ve la opción de cerrarlo. */
  puedeCerrar(p: PasoHabilitacionApi): boolean {
    if (!p.exige_segregacion || p.estado === 'HECHO') return true;
    return p.estado === 'EN_CURSO' && !p.lo_abri_yo;
  }

  esEnlace(ref: string | null): boolean {
    return !!ref && /^https?:\/\//i.test(ref);
  }

  claseDerivado(e: PasoHabilitacionApi['estado_derivado']): string {
    return e === 'hecho' ? 'fin-chip fin-chip--ok' : e === 'pendiente' ? 'fin-chip fin-chip--warn' : 'fin-chip';
  }

  claseEstado(e: EstadoGestion): string {
    return e === 'HECHO' ? 'fin-chip fin-chip--ok' : e === 'EN_CURSO' ? 'fin-chip fin-chip--info' : 'fin-chip';
  }

  guardar(p: PasoHabilitacionApi): void {
    const f = this.form();
    if (!f || this.guardando()) return;
    this.guardando.set(true);
    this.errorForm.set(null);
    const turno = this.peticion;
    this.api.feGuardarPasoHabilitacion(p.paso, {
      responsable: f.responsable.trim() || null, evidencia_ref: f.evidencia_ref.trim() || null, estado: f.estado, notas: f.notas.trim() || null,
    }).subscribe({
      next: r => {
        this.guardando.set(false);
        if (turno !== this.peticion) return;
        this.aplicar(r);
        this.cerrarForm();
      },
      error: e => {
        this.guardando.set(false);
        if (turno === this.peticion) this.errorForm.set(mensajeError(e, 'No se pudo guardar el paso'));
      },
    });
  }
}
