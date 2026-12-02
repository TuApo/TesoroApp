import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription } from 'rxjs';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { fechaCorta, fechaHora } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';
import { SuscripcionIcs } from './suscripcion-ics';
import { Asignable, Escalamiento, ROLES, Recordatorio, chipEstadoTarea, textoEstadoTarea, textoRol } from './calendario-util';

const DIAS = 15;

/**
 * Recordatorios del calendario [CAL-09]: lo que vence pronto (lo mío, o todo el equipo), las tareas
 * escaladas y, para administradores, a qué jefe escala cada rol.
 */
@Component({
  selector: 'app-fin-recordatorios',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, SuscripcionIcs],
  templateUrl: './recordatorios.html',
  styleUrls: ['../../styles/fin-comun.css', './recordatorios.css'],
})
export class Recordatorios {
  private api = inject(FincoreApi);
  private ctx = inject(FincoreContexto);

  /** Administrador: puede definir el jefe de cada rol; el servidor lo exige igual. */
  readonly puedeEditar = input(false);
  /** Cambia cuando la pantalla recarga (p. ej. se completó o reasignó una tarea). */
  readonly recarga = input(0);

  readonly abrirTarea = output<string>();

  readonly dias = DIAS;
  readonly verTodos = signal(false);
  readonly proximos = signal<Recordatorio[] | null>(null);
  readonly errorProximos = signal<string | null>(null);
  readonly escalamiento = signal<Escalamiento | null>(null);
  readonly errorEscalamiento = signal<string | null>(null);
  readonly asignables = signal<Asignable[]>([]);
  readonly guardandoRol = signal<string | null>(null);
  readonly errorJefe = signal<string | null>(null);
  readonly guardandoSuplente = signal<string | null>(null);
  readonly errorSuplente = signal<string | null>(null);

  readonly textoRol = textoRol;
  readonly textoEstadoTarea = textoEstadoTarea;
  readonly chipEstadoTarea = chipEstadoTarea;
  readonly fechaCorta = fechaCorta;
  readonly fechaHora = fechaHora;

  readonly sinJefe = computed(() => (this.escalamiento()?.escaladas ?? []).filter(e => e.motivo === 'SIN_JEFE_DEFINIDO').length);
  /** Sin jefe primero: es lo que nadie está mirando. */
  readonly escaladas = computed(() => [...(this.escalamiento()?.escaladas ?? [])]
    .sort((a, b) => Number(b.motivo === 'SIN_JEFE_DEFINIDO') - Number(a.motivo === 'SIN_JEFE_DEFINIDO')));
  /** Todos los roles conocidos, tengan o no jefe. */
  readonly filasJefes = computed(() => {
    const jefes = new Map((this.escalamiento()?.jefes ?? []).map(j => [j.rol, j]));
    const roles = [...ROLES.map(r => r.valor), ...[...jefes.keys()].filter(r => !ROLES.some(x => x.valor === r))];
    return roles.map(rol => ({ rol, jefe: jefes.get(rol) ?? null }));
  });

  private peticionProximos?: Subscription;
  private peticionEscalamiento?: Subscription;
  private empresa: string | null = null;

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId();
      const mias = !this.verTodos();
      this.recarga();
      untracked(() => { if (empresa) this.cargarProximos(mias); });
    });
    effect(() => {
      const empresa = this.ctx.empresaId();
      this.recarga();
      untracked(() => {
        if (!empresa) return;
        if (empresa !== this.empresa) {
          // Otra empresa: nada de la anterior debe quedar a la vista mientras carga.
          this.empresa = empresa;
          this.proximos.set(null);
          this.escalamiento.set(null);
          this.asignables.set([]);
        }
        this.cargarEscalamiento();
        this.api.asignablesCalendario().subscribe({ next: a => this.asignables.set(a as unknown as Asignable[]), error: () => this.asignables.set([]) });
      });
    });
    inject(DestroyRef).onDestroy(() => { this.peticionProximos?.unsubscribe(); this.peticionEscalamiento?.unsubscribe(); });
  }

  private cargarProximos(mias: boolean): void {
    this.peticionProximos?.unsubscribe();
    this.errorProximos.set(null);
    this.peticionProximos = this.api.calendarioRecordatorios(DIAS, mias).subscribe({
      next: r => this.proximos.set(r as unknown as Recordatorio[]),
      error: e => { this.proximos.set([]); this.errorProximos.set(mensajeError(e, 'No se pudieron cargar los recordatorios')); },
    });
  }

  private cargarEscalamiento(): void {
    this.peticionEscalamiento?.unsubscribe();
    this.errorEscalamiento.set(null);
    this.peticionEscalamiento = this.api.escalamientoCalendario().subscribe({
      next: e => this.escalamiento.set(e as unknown as Escalamiento),
      error: e => this.errorEscalamiento.set(mensajeError(e, 'No se pudo cargar el escalamiento')),
    });
  }

  definirJefe(rol: string, sel: HTMLSelectElement, anterior: string): void {
    const ref = sel.value;
    if (ref === anterior) return;
    const persona = this.asignables().find(a => a.usuario_ref === ref);
    this.guardandoRol.set(rol);
    this.errorJefe.set(null);
    this.api.definirJefeRol(rol, ref, persona ? this.nombreDe(persona) : '').subscribe({
      next: e => { this.guardandoRol.set(null); this.escalamiento.set(e as unknown as Escalamiento); },
      error: e => {
        this.guardandoRol.set(null);
        // El select nativo no vuelve solo al valor anterior: la señal no cambió.
        sel.value = anterior;
        this.errorJefe.set(mensajeError(e, 'No se pudo guardar el jefe'));
      },
    });
  }

  definirSuplente(usuarioRef: string, sel: HTMLSelectElement, anterior: string): void {
    const titular = sel.value;
    if (titular === anterior) return;
    this.guardandoSuplente.set(usuarioRef);
    this.errorSuplente.set(null);
    this.api.definirSuplente(usuarioRef, titular || null).subscribe({
      next: a => { this.guardandoSuplente.set(null); this.asignables.set(a as unknown as Asignable[]); },
      error: e => {
        this.guardandoSuplente.set(null);
        // El select nativo no vuelve solo al valor anterior.
        sel.value = anterior;
        this.errorSuplente.set(mensajeError(e, 'No se pudo guardar el suplente'));
      },
    });
  }

  nombreDe(a: Asignable): string { return a.usuario_nombre || a.usuario_ref; }
  /** Un jefe que perdió el acceso no viene en la lista: se conserva como opción para no mostrar otro valor. */
  enLista(ref: string): boolean { return this.asignables().some(a => a.usuario_ref === ref); }

  textoFaltan(n: number): string {
    return n <= 0 ? 'hoy' : n === 1 ? 'mañana' : `en ${n} días`;
  }

  textoAvisos(a: string | null): string {
    return a ? `Avisado a ${a.split(',').join(', ')} día(s)` : 'Sin aviso todavía';
  }

  textoNivel(n: string): string {
    return n === 'VENCIDA' ? 'Vencida' : 'A 2 días de vencer';
  }
}
