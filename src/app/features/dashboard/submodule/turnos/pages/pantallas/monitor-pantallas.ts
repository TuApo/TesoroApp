import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, effect, inject, output, signal, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { Subscription } from 'rxjs';

import { TurnosApiBase } from '@/app/core/turnos-api-base/turnos-api-base.service';
import { ContextoTurnosService } from '../../service/contexto-turnos.service';
import { Area, ComandoPantalla, EquipoDetectado, EstadoPantalla, Pantalla, TurnosService } from '../../service/turnos.service';
import {
  COMANDOS, InfoEstado, InfoEquipo, NOMBRE_REPRODUCTOR, esDegradacionTvViejo, esNoDisponible, haceCuanto, infoEquipo, infoEstado, mensajeError,
} from '../../service/nodo-ui.util';

/** El latido del reproductor es cada 20 s (§6.4): refrescar más seguido no daría datos nuevos. */
const REFRESCO_MS = 20_000;
/** Lo que dura visible la confirmación de un comando: alcanza para ver el latido siguiente. */
const VIDA_CONFIRMACION_MS = 30_000;

interface Confirmacion { texto: string; en: number; error: boolean; }

/**
 * Pestaña Monitor de Pantallas: qué televisores funcionan, qué reproducen, comandos,
 * emparejar por código y equipos hallados en la red (§6.1, §6.3, §6.4).
 *
 * <p>Vive solo mientras la pestaña esté abierta; al cerrarla se destruye y se apaga el refresco.
 * En la web no hay `nodoUrl`: los equipos salen de lo que el nodo subió a la nube y nunca se
 * llaman las rutas locales.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-monitor-pantallas',
  imports: [CommonModule, FormsModule, MatIconModule],
  templateUrl: './monitor-pantallas.html',
  styleUrls: ['../../styles/turnos-comun.css', './monitor-pantallas.css'],
})
export class MonitorPantallas implements OnInit, OnDestroy {
  readonly ctx = inject(ContextoTurnosService);
  readonly base = inject(TurnosApiBase);
  private api = inject(TurnosService);

  /** La lista de la otra pestaña debe enterarse de la pantalla creada aquí. */
  readonly pantallaCreada = output<void>();

  readonly COMANDOS = COMANDOS;
  readonly NOMBRE_REPRODUCTOR = NOMBRE_REPRODUCTOR;

  readonly estados = signal<EstadoPantalla[]>([]);
  readonly cargando = signal(true);
  readonly monitorNoDisponible = signal(false);
  readonly errorMonitor = signal<string | null>(null);
  readonly ahora = signal(Date.now());
  readonly confirmaciones = signal<Record<string, Confirmacion>>({});
  readonly enviando = signal<string | null>(null);

  readonly pantallas = signal<Pantalla[]>([]);
  readonly areas = signal<Area[]>([]);
  readonly codigo = signal('');
  readonly destino = signal<'pantalla' | 'area'>('pantalla');
  readonly pantallaId = signal('');
  readonly oficinaNueva = signal('');
  readonly areaId = signal('');
  readonly emparejando = signal(false);
  readonly resultadoEmparejar = signal<Confirmacion | null>(null);

  readonly equipos = signal<EquipoDetectado[]>([]);
  readonly equiposNoDisponible = signal(false);
  readonly errorEquipos = signal<string | null>(null);
  readonly escaneando = signal(false);
  readonly ipNodo = signal<string | null>(null);

  /** URL del nodo solo si es el de la oficina elegida: un admin puede estar mirando otra sede. */
  readonly nodoLocal = computed(() => {
    const url = this.base.nodoUrl();
    if (!url || !this.base.alcanzable()) return null;
    const delNodo = this.base.info()?.oficina_id;
    return !delNodo || delNodo === this.ctx.oficinaId() ? url : null;
  });
  readonly sinEstado = computed(() => this.estados().every(e => !e.ultimo_latido));
  readonly puedeEmparejar = computed(() =>
    this.codigo().length === 6 && !this.emparejando()
    && (this.destino() === 'pantalla' ? !!this.pantallaId() : !!this.oficinaNueva() && !!this.areaId()));
  readonly urlTv = computed(() => {
    const ip = this.base.info()?.ip_lan ?? this.ipNodo();
    return ip ? `http://${ip}:8787` : 'http://<IP del servidor>:8787';
  });

  private temporizador: ReturnType<typeof setInterval> | null = null;
  private subMonitor: Subscription | null = null;

  constructor() {
    effect(() => {
      const id = this.ctx.oficinaId();
      const local = this.nodoLocal();
      untracked(() => this.cargarOficina(id, local));
    });
  }

  ngOnInit(): void {
    this.temporizador = setInterval(() => this.refrescar(), REFRESCO_MS);
  }

  ngOnDestroy(): void {
    if (this.temporizador) clearInterval(this.temporizador);
    this.temporizador = null;
    this.subMonitor?.unsubscribe();
  }

  info(e: EstadoPantalla): InfoEstado { return infoEstado(e.estado, e.ultimo_error); }
  degradado(e: EstadoPantalla): boolean { return esDegradacionTvViejo(e.ultimo_error); }
  hace(iso: string | null): string { return haceCuanto(iso, this.ahora()); }
  infoDe(e: EquipoDetectado): InfoEquipo { return infoEquipo(e.tipo, !!e.pantalla_id); }
  nombrePantalla(id: string): string { return this.pantallas().find(p => p.id === id)?.nombre ?? 'otra pantalla'; }

  refrescar(): void {
    const id = this.ctx.oficinaId();
    if (!id) return;
    this.subMonitor?.unsubscribe();
    this.subMonitor = this.api.monitorPantallas(id).subscribe({
      next: lista => {
        this.estados.set(lista ?? []);
        this.monitorNoDisponible.set(false);
        this.errorMonitor.set(null);
        this.cargando.set(false);
        this.marcarHora();
      },
      error: e => {
        this.cargando.set(false);
        this.marcarHora();
        if (esNoDisponible(e)) { this.monitorNoDisponible.set(true); this.estados.set([]); return; }
        // Un fallo pasajero no borra lo último que se sabía de los televisores.
        this.errorMonitor.set(mensajeError(e, 'No se pudo actualizar el monitor.'));
      },
    });
  }

  enviar(e: EstadoPantalla, comando: ComandoPantalla): void {
    const nombre = COMANDOS.find(c => c.valor === comando)?.nombre ?? comando;
    this.enviando.set(`${e.pantalla_id}:${comando}`);
    // «Identificar» muestra el nombre en el televisor: va en los argumentos del comando (§8.1).
    const datos = comando === 'identificar' ? { nombre: e.nombre } : undefined;
    this.api.comandoPantalla(e.pantalla_id, comando, datos).subscribe({
      next: () => {
        this.enviando.set(null);
        this.confirmar(e.pantalla_id, `«${nombre}» enviado. El resultado se verá en el próximo latido.`, false);
      },
      error: err => {
        this.enviando.set(null);
        this.confirmar(e.pantalla_id, esNoDisponible(err) ? 'Aún no disponible.' : mensajeError(err, `No se pudo enviar «${nombre}».`), true);
      },
    });
  }

  /** Mayúsculas y solo letras y números: es lo que muestra el televisor. */
  alEscribirCodigo(ev: Event): void {
    const campo = ev.target as HTMLInputElement;
    const limpio = campo.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    campo.value = limpio;
    this.codigo.set(limpio);
  }

  elegirOficinaNueva(id: string): void {
    this.oficinaNueva.set(id);
    this.areaId.set('');
    this.cargarAreas(id);
  }

  emparejar(): void {
    if (!this.puedeEmparejar()) return;
    this.emparejando.set(true);
    this.resultadoEmparejar.set(null);
    const codigo = this.codigo();
    if (this.destino() === 'pantalla') { this.asignar(codigo, this.pantallaId()); return; }

    const area = this.areas().find(a => a.id === this.areaId());
    this.api.crearPantalla(this.oficinaNueva(), { nombre: `TV ${area?.nombre ?? 'sala'}` }).subscribe({
      next: p => {
        // Si la asignación falla, el reintento usa esta pantalla en vez de crear otra igual.
        this.destino.set('pantalla');
        this.pantallaId.set(p.id);
        if (p.oficina_id === this.ctx.oficinaId()) this.pantallas.update(l => [...l, p]);
        this.pantallaCreada.emit();
        this.asignar(codigo, p.id, p.nombre);
      },
      error: e => this.finEmparejar(esNoDisponible(e) ? 'Aún no disponible.' : mensajeError(e, 'No se pudo crear la pantalla.'), true),
    });
  }

  /**
   * Prepara el emparejamiento de un equipo hallado en la red. La asignación siempre es por el
   * código que muestra el reproductor (§6.1): no hay forma de asignar solo por detección.
   */
  asignarEquipo(pantallaId: string, campoCodigo: HTMLInputElement): void {
    if (!pantallaId) return;
    this.destino.set('pantalla');
    this.pantallaId.set(pantallaId);
    campoCodigo.focus();
  }

  escanear(): void {
    const url = this.nodoLocal();
    if (!url) return;
    this.escaneando.set(true);
    this.errorEquipos.set(null);
    this.api.escanearEquipos(url).subscribe({
      next: l => { this.equipos.set(l ?? []); this.equiposNoDisponible.set(false); this.escaneando.set(false); },
      error: e => {
        this.escaneando.set(false);
        if (esNoDisponible(e)) this.equiposNoDisponible.set(true);
        else this.errorEquipos.set(mensajeError(e, 'No se pudo escanear la red.'));
      },
    });
  }

  private asignar(codigo: string, pantallaId: string, nombreConocido?: string): void {
    this.api.asignarReproductor(codigo, pantallaId).subscribe({
      next: () => {
        const nombre = nombreConocido ?? this.nombrePantalla(pantallaId);
        this.codigo.set('');
        this.finEmparejar(`Código ${codigo} asignado a «${nombre}». El televisor cambiará solo en unos segundos.`, false);
        this.refrescar();
      },
      error: e => this.finEmparejar(esNoDisponible(e) ? 'Aún no disponible.' : mensajeError(e, 'No se pudo asignar. Revise el código.'), true),
    });
  }

  private finEmparejar(texto: string, error: boolean): void {
    this.emparejando.set(false);
    this.resultadoEmparejar.set({ texto, error, en: Date.now() });
  }

  private confirmar(pantallaId: string, texto: string, error: boolean): void {
    this.confirmaciones.update(c => ({ ...c, [pantallaId]: { texto, error, en: Date.now() } }));
  }

  private marcarHora(): void {
    const ahora = Date.now();
    this.ahora.set(ahora);
    this.confirmaciones.update(c => Object.fromEntries(Object.entries(c).filter(([, v]) => ahora - v.en < VIDA_CONFIRMACION_MS)));
  }

  private cargarOficina(id: string | null, local: string | null): void {
    this.subMonitor?.unsubscribe();
    this.estados.set([]);
    this.equipos.set([]);
    this.pantallas.set([]);
    this.areas.set([]);
    this.pantallaId.set('');
    this.areaId.set('');
    this.oficinaNueva.set(id ?? '');
    this.monitorNoDisponible.set(false);
    this.equiposNoDisponible.set(false);
    this.errorMonitor.set(null);
    this.errorEquipos.set(null);
    this.ipNodo.set(null);
    if (!id) { this.cargando.set(false); return; }

    this.cargando.set(true);
    this.refrescar();
    this.api.pantallas(id).subscribe({ next: p => this.pantallas.set(p ?? []), error: () => this.pantallas.set([]) });
    this.cargarAreas(id);
    this.cargarEquipos(id, local);
  }

  private cargarAreas(oficinaId: string): void {
    this.api.croquis(oficinaId).subscribe({
      next: c => { if (this.oficinaNueva() === oficinaId) this.areas.set((c?.areas ?? []).filter(a => a.activa !== false)); },
      error: () => { if (this.oficinaNueva() === oficinaId) this.areas.set([]); },
    });
  }

  private cargarEquipos(oficinaId: string, local: string | null): void {
    const errorEquipos = (e: unknown) => {
      if (esNoDisponible(e)) this.equiposNoDisponible.set(true);
      else this.errorEquipos.set(mensajeError(e, 'No se pudieron leer los equipos detectados.'));
    };
    if (local) {
      this.api.equiposDetectados(local).subscribe({ next: l => this.equipos.set(l ?? []), error: errorEquipos });
      return;
    }
    this.api.nodoDeOficina(oficinaId).subscribe({
      next: n => { this.equipos.set(n?.equipos_detectados ?? []); this.ipNodo.set(n?.nodo?.ip_lan ?? null); },
      error: errorEquipos,
    });
  }
}
