import {
  ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, output, signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';

import { leerErrorApi } from '../../autorizaciones/utiles/errores';
import { fechaHora } from '../../autorizaciones/utiles/formato';
import { LetreroModoPrueba } from '../../modo-prueba/letrero-modo-prueba';
import {
  EntregaBonoApi, EntregaDeBono, EntregaPendiente, RegistroEntrega, faltaEnEntrega, servidorSinEntrega,
} from '../entrega-bono-api';
import { BonoParaCarta, EntregaFormulario, abrirPdf } from './entrega-formulario';

/**
 * Quién recibió el bono (R4-T7 d / R4-T8, MODO PRUEBA): lo que quedó registrado y, si el bono está ejecutado, la forma de
 * registrarlo (o de guardar otro registro con la carta). Con `pendiente` registra de una vez lo que la cajera llenó antes
 * de ejecutar (Ejecución de bonos); si falla, queda el botón «Reintentar» y sigue disponible desde Historial › Ver.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-entrega-bono',
  standalone: true,
  imports: [MatIconModule, LetreroModoPrueba, EntregaFormulario],
  templateUrl: './entrega-bono.html',
  styleUrls: ['../../../treasury/styles/tesoreria-comun.css', './entrega.css'],
})
export class EntregaBono implements OnInit {

  private readonly api = inject(EntregaBonoApi);
  private readonly destroyRef = inject(DestroyRef);

  readonly transaccionId = input.required<number>();
  readonly bono = input<BonoParaCarta | null>(null);
  /** Lo llenado antes de ejecutar: se registra al abrir (una sola vez). */
  readonly pendiente = input<EntregaPendiente | null>(null);
  readonly soloLectura = input(false);

  readonly registrada = output<RegistroEntrega>();

  readonly datos = signal<EntregaDeBono | null>(null);
  readonly cargando = signal(true);
  readonly noDisponible = signal(false);
  readonly error = signal<string | null>(null);
  readonly registrando = signal(false);
  /** Falló el registro automático de lo llenado antes de ejecutar: se ofrece reintentar. */
  readonly fallido = signal<EntregaPendiente | null>(null);
  readonly editando = signal(false);
  readonly formulario = signal<EntregaPendiente | null>(null);
  readonly aviso = signal<string | null>(null);

  readonly vigente = computed(() => this.datos()?.vigente ?? null);
  readonly ejecutada = computed(() => String(this.datos()?.estado ?? '').toUpperCase() === 'EJECUTADA');
  readonly puedeRegistrar = computed(() =>
    !this.soloLectura() && this.ejecutada() && !this.noDisponible() && this.datos()?.disponible !== false);
  readonly faltaFormulario = computed(() =>
    faltaEnEntrega(this.formulario(), this.datos()?.carta_obligatoria ?? true, this.datos()?.numero_documento ?? null));

  readonly fechaHora = fechaHora;
  private readonly urls: string[] = [];

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => this.urls.forEach(u => URL.revokeObjectURL(u)));
    const p = this.pendiente();
    if (p) void this.registrar(p, true);
    else void this.cargar();
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    try {
      const d = await firstValueFrom(this.api.consultar(this.transaccionId()));
      this.datos.set(d);
      this.noDisponible.set(d.disponible === false);
    } catch (e) {
      if (servidorSinEntrega(e)) this.noDisponible.set(true);
      else this.error.set(leerErrorApi(e, 'No se pudo leer quién recibió el bono.').mensaje);
    } finally {
      this.cargando.set(false);
    }
  }

  async registrar(e: EntregaPendiente, automatico = false): Promise<void> {
    if (this.registrando()) return;
    this.registrando.set(true);
    this.error.set(null);
    this.aviso.set(null);
    try {
      const r = await firstValueFrom(this.api.registrar(this.transaccionId(), e));
      this.fallido.set(null);
      this.editando.set(false);
      this.aviso.set(r.texto ? `Quedó registrado. ${r.texto}.` : 'Quedó registrado quién recibió el bono.');
      this.registrada.emit(r);
    } catch (err) {
      if (servidorSinEntrega(err)) {
        this.noDisponible.set(true);
      } else {
        this.error.set(leerErrorApi(err, 'No se pudo registrar quién recibió el bono. Inténtalo de nuevo.').mensaje);
        if (automatico) this.fallido.set(e);
      }
    } finally {
      this.registrando.set(false);
    }
    if (!this.noDisponible()) await this.cargar();
    else this.cargando.set(false);
  }

  guardarFormulario(): void {
    const f = this.formulario();
    if (!f || this.faltaFormulario()) return;
    void this.registrar(f);
  }

  reintentar(): void {
    const f = this.fallido();
    if (f) void this.registrar(f, true);
  }

  async verCarta(r: RegistroEntrega): Promise<void> {
    try {
      const blob = await firstValueFrom(this.api.carta(this.transaccionId(), r.id));
      abrirPdf(blob, `carta-autorizacion-${r.id}`, this.urls);
    } catch (e) {
      this.error.set(leerErrorApi(e, 'No se pudo abrir la carta.').mensaje);
    }
  }
}
