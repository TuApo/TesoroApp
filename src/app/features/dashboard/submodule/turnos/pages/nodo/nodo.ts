import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';

import { TurnosApiBase, puenteNodo } from '@/app/core/turnos-api-base/turnos-api-base.service';
import { SelectorOficina } from '../../components/selector-oficina/selector-oficina';
import { ContextoTurnosService } from '../../service/contexto-turnos.service';
import { CodigoRegistroNodo, ConflictoNodo, NodoOficina, PanelNodo, PreparacionNodo, TurnosService } from '../../service/turnos.service';
import { esNoDisponible, formatoBytes, haceCuanto, mensajeError } from '../../service/nodo-ui.util';

const SONDEO_PREPARACION_MS = 3_000;
/** §8.1 no fija los valores de `estado`: lo que no esté aquí se considera en curso. */
const PREPARACION_DETENIDA = new Set(['LISTO', 'LISTA', 'COMPLETO', 'COMPLETADO', 'TERMINADO', 'FINALIZADO', 'ERROR', 'FALLIDO', 'CANCELADO', 'INACTIVO', 'SIN_INICIAR', 'NINGUNO', 'IDLE']);

const NOMBRE_MODO: Record<string, string> = {
  NUBE: 'Con internet: refleja la nube',
  ISLA: 'Sin internet: el servidor de la oficina manda',
  RECONCILIANDO: 'Volvió internet: subiendo lo pendiente',
};

/**
 * El Servidor de la oficina (§3, §8): su estado, cómo prepararlo para quedar sin internet y,
 * en la app de escritorio, el papel de este equipo.
 *
 * <p>Tiene dos fuentes. La nube (`nodoDeOficina`) responde desde cualquier parte; el panel local
 * (`panelNodo`) solo en la LAN. Sin nodo alcanzable no se intenta llamar al panel local: la vista
 * muestra lo que da la nube y dice que el resto se ve desde la oficina.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-turnos-nodo',
  imports: [CommonModule, FormsModule, MatIconModule, SelectorOficina],
  templateUrl: './nodo.html',
  styleUrls: ['../../styles/turnos-comun.css', './nodo.css'],
})
export class NodoVista implements OnInit, OnDestroy {
  readonly ctx = inject(ContextoTurnosService);
  readonly base = inject(TurnosApiBase);
  private api = inject(TurnosService);

  readonly puente = puenteNodo();

  readonly nube = signal<NodoOficina | null>(null);
  readonly nubeNoDisponible = signal(false);
  readonly errorNube = signal<string | null>(null);
  readonly panel = signal<PanelNodo | null>(null);
  readonly panelNoDisponible = signal(false);
  readonly errorPanel = signal<string | null>(null);
  readonly ahora = signal(Date.now());

  readonly preparacion = signal<PreparacionNodo | null>(null);
  readonly preparando = signal(false);
  readonly preparacionNoDisponible = signal(false);
  readonly errorPreparacion = signal<string | null>(null);

  readonly codigoRegistro = signal<CodigoRegistroNodo | null>(null);
  readonly generandoCodigo = signal(false);
  readonly errorCodigo = signal<string | null>(null);
  readonly revocando = signal(false);
  readonly errorRevocar = signal<string | null>(null);
  readonly avisoRevocar = signal<string | null>(null);

  readonly habilitando = signal(false);
  readonly errorHabilitar = signal<string | null>(null);
  readonly conflictosLista = signal<ConflictoNodo[]>([]);
  readonly conflictosNoDisponible = signal(false);
  readonly errorConflictos = signal<string | null>(null);
  readonly resolviendo = signal<string | null>(null);
  readonly notas = signal<Record<string, string>>({});

  readonly avisoEquipo = signal<string | null>(null);
  readonly errorEquipo = signal<string | null>(null);
  readonly ocupadoEquipo = signal(false);
  conexion = { ip: '', pin: '', nombre: '' };
  codigoKiosco = '';

  /** URL del nodo solo si es el de la oficina elegida: un admin puede estar mirando otra sede. */
  readonly nodoLocal = computed(() => {
    const url = this.base.nodoUrl();
    if (!url || !this.base.alcanzable()) return null;
    const delNodo = this.base.info()?.oficina_id;
    return !delNodo || delNodo === this.ctx.oficinaId() ? url : null;
  });
  readonly nodo = computed(() => this.nube()?.nodo ?? null);
  readonly hayNodo = computed(() => !!this.nodo() || !!this.panel());

  readonly modo = computed(() => this.panel()?.modo ?? this.nodo()?.modo ?? null);
  readonly nombreModo = computed(() => { const m = this.modo(); return m ? NOMBRE_MODO[m] ?? m : 'Sin dato'; });
  readonly ultimaConexion = computed(() => this.panel()?.ultima_conexion ?? this.nodo()?.ultimo_latido ?? null);
  readonly pendientes = computed(() => this.panel()?.pendientes ?? this.nodo()?.pendientes ?? null);
  readonly conflictos = computed(() => this.panel()?.conflictos ?? this.nube()?.conflictos ?? null);
  readonly ip = computed(() => this.panel()?.ip_lan ?? this.nodo()?.ip_lan ?? null);
  readonly urlTv = computed(() => {
    const ip = this.ip();
    return ip ? `http://${ip}:${this.panel()?.puerto ?? 8787}` : null;
  });
  readonly disco = computed(() => {
    const d = this.panel()?.disco;
    return d ? `${formatoBytes(d.usado_bytes)} de ${formatoBytes(d.limite_bytes)}` : null;
  });
  readonly excedeLimite = computed(() => !!this.preparacion()?.excede_limite || !!this.panel()?.media?.excede_limite);
  readonly porcentaje = computed(() => {
    const p = this.preparacion();
    return p?.total ? Math.min(100, Math.round((p.listos / p.total) * 100)) : 0;
  });

  private sondeo: ReturnType<typeof setInterval> | null = null;

  constructor() {
    effect(() => {
      const id = this.ctx.oficinaId();
      const local = this.nodoLocal();
      untracked(() => this.cargar(id, local));
    });
    effect(() => {
      // La bandeja de conflictos es de administrador, y ese dato llega después de abrir la vista.
      const id = this.ctx.oficinaId();
      const admin = this.ctx.esAdmin();
      untracked(() => this.cargarConflictos(id, admin));
    });
    effect(() => {
      // El nombre con el que se empareja: se propone el del equipo sin pisar lo que se escriba.
      const nombre = this.base.electron()?.nombre_equipo;
      if (nombre && !this.conexion.nombre) this.conexion.nombre = nombre;
    });
  }

  ngOnInit(): void { this.ctx.cargar(); }

  ngOnDestroy(): void { this.pararSondeo(); }

  actualizar(): void {
    this.cargar(this.ctx.oficinaId(), this.nodoLocal());
    this.cargarConflictos(this.ctx.oficinaId(), this.ctx.esAdmin());
  }

  hace(iso: string | null | undefined): string { return haceCuanto(iso, this.ahora()); }

  /** Nunca se baja lo que excede el límite sin avisar (§6.6): con exceso, primero se pregunta. */
  preparar(): void {
    const url = this.nodoLocal();
    if (!url || this.preparando()) return;
    if (this.excedeLimite() && !confirm('Lo asignado a esta oficina excede el límite de disco del servidor. Lo que no quepa quedará sin descargar y no se verá sin internet. ¿Preparar de todos modos?')) return;
    this.preparando.set(true);
    this.errorPreparacion.set(null);
    this.api.prepararSinInternet(url).subscribe({
      next: p => this.recibirPreparacion(p),
      error: e => this.falloPreparacion(e),
    });
  }

  generarCodigo(): void {
    const id = this.ctx.oficinaId();
    if (!id) return;
    this.generandoCodigo.set(true);
    this.errorCodigo.set(null);
    this.api.codigoRegistroNodo(id).subscribe({
      next: c => { this.codigoRegistro.set(c); this.generandoCodigo.set(false); },
      error: e => {
        this.generandoCodigo.set(false);
        this.errorCodigo.set(esNoDisponible(e) ? 'Aún no disponible.' : mensajeError(e, 'No se pudo generar el código.'));
      },
    });
  }

  revocar(): void {
    const n = this.nodo();
    if (!n || !this.ctx.oficinaId()) return;
    if (!confirm(`¿Revocar el servidor «${n.nombre}»? Dejará de sincronizar con la nube y habrá que registrarlo de nuevo con un código.`)) return;
    this.revocando.set(true);
    this.errorRevocar.set(null);
    this.api.revocarNodo(this.ctx.oficinaId()!).subscribe({
      next: () => { this.revocando.set(false); this.avisoRevocar.set('Servidor revocado.'); this.actualizar(); },
      error: e => {
        this.revocando.set(false);
        this.errorRevocar.set(esNoDisponible(e) ? 'Aún no disponible.' : mensajeError(e, 'No se pudo revocar el servidor.'));
      },
    });
  }

  /** Apagarlo cambia cómo trabaja la oficina sin internet: por eso se confirma. */
  alternarHabilitado(ev: Event): void {
    const id = this.ctx.oficinaId();
    const casilla = ev.target as HTMLInputElement;
    const habilitado = casilla.checked;
    if (!id) { casilla.checked = !habilitado; return; }
    if (!habilitado && !confirm('¿Deshabilitar el servidor en esta oficina? Volverá a depender solo de la nube.')) { casilla.checked = true; return; }
    this.habilitando.set(true);
    this.errorHabilitar.set(null);
    this.api.habilitarNodo(id, habilitado).subscribe({
      next: () => {
        this.habilitando.set(false);
        this.nube.update(n => (n ? { ...n, habilitado } : n));
      },
      error: e => {
        this.habilitando.set(false);
        // La casilla no vuelve sola: su [checked] no cambió, y el DOM se quedaría mintiendo.
        casilla.checked = !habilitado;
        this.errorHabilitar.set(esNoDisponible(e) ? 'Aún no disponible.' : mensajeError(e, 'No se pudo cambiar el servidor.'));
      },
    });
  }

  escribirNota(opId: string, ev: Event): void {
    const nota = (ev.target as HTMLInputElement).value;
    this.notas.update(n => ({ ...n, [opId]: nota }));
  }

  /** Un conflicto no se descarta (I4): quien lo resuelve deja escrito por qué. */
  resolverConflicto(c: ConflictoNodo): void {
    const id = this.ctx.oficinaId();
    const nota = (this.notas()[c.op_id] ?? '').trim();
    if (!id || !nota) return;
    this.resolviendo.set(c.op_id);
    this.errorConflictos.set(null);
    this.api.resolverConflictoNodo(id, c.op_id, nota).subscribe({
      next: () => {
        this.resolviendo.set(null);
        this.conflictosLista.update(l => l.filter(x => x.op_id !== c.op_id));
        this.nube.update(n => (n ? { ...n, conflictos: Math.max(0, n.conflictos - 1) } : n));
        this.panel.update(p => (p ? { ...p, conflictos: Math.max(0, p.conflictos - 1) } : p));
      },
      error: e => {
        this.resolviendo.set(null);
        this.errorConflictos.set(esNoDisponible(e) ? 'Aún no disponible.' : mensajeError(e, 'No se pudo resolver el conflicto.'));
      },
    });
  }

  // ── Este equipo (solo Electron) ──────────────────────────────────────────

  async alternarServidor(ev: Event): Promise<void> {
    if (!this.puente) return;
    const casilla = ev.target as HTMLInputElement;
    const activar = casilla.checked;
    const ok = await this.accionEquipo(async () => {
      const r = await this.puente!.activarServidor(activar);
      if (!r.ok) throw new Error(r.error || 'No se pudo cambiar el papel de este equipo.');
      return activar ? `Este equipo ya es el servidor de la oficina${r.url ? ` (${r.url})` : ''}.` : 'Este equipo dejó de ser el servidor de la oficina.';
    });
    // La casilla no vuelve sola: su [checked] no cambió, y el DOM se quedaría mintiendo.
    if (!ok) casilla.checked = !activar;
  }

  async modoPantalla(): Promise<void> {
    await this.accionEquipo(async () => { await this.puente?.abrirModoPantalla(); return 'Modo pantalla abierto.'; });
  }

  async modoKiosco(): Promise<void> {
    await this.accionEquipo(async () => { await this.puente?.abrirModoKiosco(this.codigoKiosco.trim() || undefined); return 'Modo kiosco abierto.'; });
  }

  async conectar(): Promise<void> {
    const { ip, pin, nombre } = this.conexion;
    if (!ip.trim() || !pin.trim()) return;
    await this.accionEquipo(async () => {
      await this.base.emparejar(ip, pin.trim(), nombre.trim() || 'Equipo sin nombre');
      this.conexion.pin = '';
      return 'Este equipo quedó conectado al servidor de la oficina.';
    });
  }

  private async accionEquipo(accion: () => Promise<string>): Promise<boolean> {
    this.ocupadoEquipo.set(true);
    this.avisoEquipo.set(null);
    this.errorEquipo.set(null);
    try {
      this.avisoEquipo.set(await accion());
      return true;
    } catch (e) {
      this.errorEquipo.set(e instanceof Error && e.message ? e.message : 'No se pudo completar la acción.');
      return false;
    } finally {
      this.ocupadoEquipo.set(false);
    }
  }

  // ── Carga ────────────────────────────────────────────────────────────────

  private cargar(id: string | null, local: string | null): void {
    this.pararSondeo();
    this.preparando.set(false);
    this.nube.set(null);
    this.panel.set(null);
    this.preparacion.set(null);
    this.nubeNoDisponible.set(false);
    this.panelNoDisponible.set(false);
    this.preparacionNoDisponible.set(false);
    this.errorNube.set(null);
    this.errorPanel.set(null);
    this.ahora.set(Date.now());

    if (id) {
      this.api.nodoDeOficina(id).subscribe({
        next: n => this.nube.set(n),
        error: e => {
          if (esNoDisponible(e)) this.nubeNoDisponible.set(true);
          else this.errorNube.set(mensajeError(e, 'No se pudo consultar la nube.'));
        },
      });
    }
    if (!local) return;

    this.api.panelNodo(local).subscribe({
      next: p => this.panel.set(p),
      error: e => {
        if (esNoDisponible(e)) this.panelNoDisponible.set(true);
        else this.errorPanel.set(e?.status === 401 || e?.status === 403 ? 'Este equipo no está emparejado con el servidor: conéctelo con IP y PIN.' : mensajeError(e, 'No se pudo leer el panel del servidor.'));
      },
    });
    // Puede haber una preparación ya en marcha: se retoma su progreso.
    this.api.estadoPreparacion(local).subscribe({
      next: p => this.recibirPreparacion(p),
      error: e => { if (esNoDisponible(e)) this.preparacionNoDisponible.set(true); },
    });
  }

  private cargarConflictos(id: string | null, admin: boolean): void {
    this.conflictosLista.set([]);
    this.conflictosNoDisponible.set(false);
    this.errorConflictos.set(null);
    if (!id || !admin) return;
    this.api.conflictosNodo(id).subscribe({
      next: l => this.conflictosLista.set((l ?? []).filter(c => !c.resuelto_en)),
      error: e => {
        if (esNoDisponible(e)) this.conflictosNoDisponible.set(true);
        else this.errorConflictos.set(mensajeError(e, 'No se pudieron leer los conflictos.'));
      },
    });
  }

  private recibirPreparacion(p: PreparacionNodo): void {
    this.preparacion.set(p);
    this.preparacionNoDisponible.set(false);
    const terminada = PREPARACION_DETENIDA.has(p.estado) || (p.total > 0 && p.listos >= p.total);
    this.preparando.set(!terminada);
    if (terminada) this.pararSondeo();
    else this.iniciarSondeo();
  }

  private falloPreparacion(e: unknown): void {
    this.pararSondeo();
    this.preparando.set(false);
    if (esNoDisponible(e)) this.preparacionNoDisponible.set(true);
    else this.errorPreparacion.set(mensajeError(e, 'No se pudo preparar el servidor.'));
  }

  private iniciarSondeo(): void {
    if (this.sondeo) return;
    this.sondeo = setInterval(() => {
      const url = this.nodoLocal();
      if (!url) { this.pararSondeo(); this.preparando.set(false); return; }
      this.api.estadoPreparacion(url).subscribe({ next: p => this.recibirPreparacion(p), error: e => this.falloPreparacion(e) });
    }, SONDEO_PREPARACION_MS);
  }

  private pararSondeo(): void {
    if (this.sondeo) clearInterval(this.sondeo);
    this.sondeo = null;
  }
}
