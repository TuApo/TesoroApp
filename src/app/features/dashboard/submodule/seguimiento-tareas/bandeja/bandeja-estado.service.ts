import { Injectable, computed, inject, signal } from '@angular/core';
import { BandejaApiService } from './bandeja-api.service';
import { Cuenta, ResumenBandeja } from './bandeja.models';
import { obtenerUsuarioActual } from '@/app/core/utils/usuario-actual';

/**
 * Estado compartido por las vistas de la Bandeja (lo provee el marco de la bandeja).
 * `usuario` = la bandeja que se mira: null es la propia; otro id es supervisión (solo lectura).
 * `compartida` = una cuenta que otra persona me compartió: se ven solo sus conversaciones,
 * y se gestionan si el nivel es GESTIONAR.
 */
@Injectable()
export class BandejaEstadoService {
  private readonly api = inject(BandejaApiService);

  readonly usuario = signal<string | null>(null);
  readonly nombreSupervisado = signal<string | null>(null);
  readonly resumen = signal<ResumenBandeja | null>(null);
  readonly compartida = signal<string | null>(null);
  /** Las cuentas que me compartieron (para el selector de bandejas). */
  readonly compartidas = signal<Cuenta[]>([]);
  readonly cargando = signal(false);
  readonly yo = obtenerUsuarioActual();

  /** Mirando la bandeja de otra persona (solo lectura). */
  readonly supervisando = computed(() => !!this.usuario() && this.usuario() !== this.yo.id);

  /** La cuenta compartida que se está mirando, con su nivel y su dueño. */
  readonly cuentaCompartida = computed(() => {
    const id = this.compartida();
    return id ? this.compartidas().find(c => c.id === id) ?? null : null;
  });

  /** Puede organizar (estados, compromisos, tareas): en lo propio, o en una compartida para GESTIONAR. */
  readonly puedeGestionar = computed(() => {
    if (this.supervisando()) return false;
    if (!this.compartida()) return true;
    return (this.resumen()?.nivel ?? this.cuentaCompartida()?.nivel) === 'GESTIONAR';
  });

  async cargarCompartidas(): Promise<void> {
    try { this.compartidas.set(await this.api.compartidas()); } catch { this.compartidas.set([]); }
  }

  async refrescar(): Promise<void> {
    this.cargando.set(true);
    try {
      this.resumen.set(await this.api.resumen(this.supervisando() ? this.usuario() : null, this.compartida()));
    } catch {
      this.resumen.set(null);
    } finally {
      this.cargando.set(false);
    }
  }
}
