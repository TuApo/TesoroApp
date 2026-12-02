import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { environment } from '../../../environments/environment';
import { detectarPlataforma } from '../security/plataforma.util';
import { tokenParaUsar } from '../security/renovacion-token';
import { LlamarIpc } from './almacen/almacen-electron';
import { SyncService } from './sync.service';
import { OperacionLocal } from './sync.modelos';

const BASE = `${environment.apiUrl}/api/v1/sync`;
const PERIODO_ROSTER_MS = 6 * 60 * 60_000;
const TIPOS_CONSUMO = new Set(['hr.remision', 'auto.vacante.consumir']);

export interface EquipoCupos {
  dispositivo: string;
  oficina: string;
  cupos: number;
  consumidos: number;
  saldo: number;
  sobrecupo_pendiente: number;
  expira_ms: number | null;
}

/** Siempre provisional: la suma de lo que dicen los equipos de la oficina, no lo que dice el servidor. */
export interface VacanteLan {
  publicacion_id: number;
  detalle_cargo: string;
  provisional: true;
  cupos_reservados: number;
  consumidos: number;
  disponibles: number;
  sobrecupo_pendiente: number;
  equipos: EquipoCupos[];
}

export interface SobrecupoLan {
  estado: 'SOBRECUPO_PENDIENTE';
  motivo: 'SIN_RESERVA' | 'RESERVA_VENCIDA' | 'SIN_SALDO' | 'SEQ_DUPLICADA' | 'OP_DUPLICADA';
  op_uuid: string;
  publicacion_id: number;
  detalle_cargo: string;
  oficina: string;
  dispositivo: string;
  seq: number;
  ts: number;
  /** Solo lo llena el acuse del servidor a una operación de este equipo. Lo de los vecinos queda en null. */
  servidor: { sobrecupo: boolean } | null;
}

export interface EstadoLan {
  activo: boolean;
  motivo_inactivo: string | null;
  provisional: true;
  dispositivo_id: string | null;
  oficinas: string[];
  roster_expira_en: string | null;
  pares: { dispositivo_id: string; ip: string; visto_ms: number; ultimo_ok_ms: number | null; error: string | null }[];
  vacantes: VacanteLan[];
  sobrecupos: SobrecupoLan[];
  entradas: number;
  invalidas: number;
  rechazadas_por_roster: number;
}

export interface PedidoReserva {
  publicacion_id: number;
  detalle_cargo: string | null;
  oficina: string;
  cupos: number;
}

export interface ReservaConcedida extends PedidoReserva {
  pedidos: number;
  concedidos: number;
  saldo: number;
  expira_at: string | null;
  estado: string;
}

/** ¿Esta operación gasta un cupo? Mismos campos con los que ms-sync deriva el consumo de la remisión. */
export function consumoDeOperacion(op: Pick<OperacionLocal, 'op_id' | 'tipo' | 'payload' | 'capturado_en'>) {
  if (!TIPOS_CONSUMO.has(op.tipo)) return null;
  const p = (op.payload ?? {}) as Record<string, unknown>;
  const publicacion = Number(p['publicacion'] ?? p['publicacion_id']);
  const oficina = typeof p['oficina'] === 'string' ? p['oficina'] : '';
  if (!Number.isSafeInteger(publicacion) || publicacion <= 0 || !oficina) return null;
  const detalle = p['vacante_detalle_cargo'] ?? p['detalle_cargo'];
  const ts = Date.parse(op.capturado_en);
  return {
    // `op_id` es la identidad de la fila: reintentar desde la bandeja cambia `op_id_envio`, no este.
    op_uuid: op.op_id,
    publicacion_id: publicacion,
    detalle_cargo: typeof detalle === 'string' ? detalle : '',
    oficina,
    delta: 1,
    ts: Number.isNaN(ts) ? undefined : ts,
  };
}

/** `expira_at` es LocalDateTime de Bogotá, sin zona. */
function expiraEnMs(expira: string): number {
  return Date.parse(/(Z|[+-]\d{2}:\d{2})$/.test(expira) ? expira : `${expira}-05:00`);
}

/**
 * Cómo van las vacantes entre los computadores de la oficina, sin internet (§5). Solo Electron.
 *
 * Es una vista aparte a propósito: no escribe en el almacén del motor ni lo que muestra sustituye a
 * `vacante` de la bajada. Lo que el servidor confirme llega por su camino de siempre.
 */
@Injectable({ providedIn: 'root' })
export class LanVacantesService {
  private readonly sync = inject(SyncService);
  private ipc: LlamarIpc | null = null;
  private arranque: Promise<void> | null = null;
  private refrescoRoster: ReturnType<typeof setInterval> | null = null;
  private readonly yaAvisadas = new Set<string>();
  private readonly yaConfirmadas = new Set<string>();

  readonly estado = signal<EstadoLan | null>(null);
  /** Por qué no se pudo actualizar el roster. Sin él, sigue el último guardado hasta que venza. */
  readonly errorRoster = signal<string | null>(null);

  constructor() {
    effect(() => {
      const ops = this.sync.operaciones();
      if (this.ipc) untracked(() => void this.derivarDeLaCola(ops));
    });
  }

  /** Lo llama la app al iniciar. Sin LAN la app sigue igual, con sus cupos reservados. */
  iniciar(): Promise<void> {
    this.arranque ??= this.arrancar();
    return this.arranque;
  }

  private async arrancar(): Promise<void> {
    const electron = (window as any).electron;
    if (detectarPlataforma() !== 'electron' || !electron?.ipcRenderer) return;
    this.ipc = (metodo, ...args) => electron.ipcRenderer.invoke('lan:llamar', metodo, ...args);
    electron.ipcRenderer.on('lan:cambio', () => void this.refrescar());
    await this.sync.iniciar();
    await this.refrescar();
    await this.actualizarRoster();
    this.refrescoRoster = setInterval(() => void this.actualizarRoster(), PERIODO_ROSTER_MS);
    await this.derivarDeLaCola(this.sync.operaciones());
  }

  async refrescar(): Promise<void> {
    if (!this.ipc) return;
    try {
      this.estado.set(await this.ipc('estado'));
    } catch (e) {
      console.warn('[lan] estado', e);
    }
  }

  /**
   * Registra la clave del equipo y baja el roster. Un equipo recién registrado no sale en el roster
   * hasta el siguiente, por eso se repite. Sin red falla y sigue valiendo el guardado (TTL del servidor).
   */
  async actualizarRoster(): Promise<void> {
    if (!this.ipc) return;
    try {
      const manifiesto = await this.pedirJson('/manifiesto');
      const clave_roster_b64 = manifiesto?.roster_clave_publica;
      if (!clave_roster_b64) {
        this.errorRoster.set('ROSTER_SIN_CLAVE');
        return;
      }
      const dispositivo_id = await this.dispositivo();
      if (!dispositivo_id) return;
      await this.pedirJson('/dispositivos', {
        dispositivo_id,
        plataforma: 'electron',
        app_version: await (window as any).electron.version.get(),
        clave_publica: await this.ipc('claveEquipo'),
      });
      const roster = await this.pedirJson('/roster');
      // Sin `lan_oficinas` en el manifiesto la lista es vacía: flag apagado, ningún puerto abierto.
      await this.ipc('configurar', {
        dispositivo_id, clave_roster_b64, roster, oficinas_habilitadas: manifiesto.lan_oficinas ?? [],
      });
      this.errorRoster.set(null);
      await this.refrescar();
    } catch (e) {
      this.errorRoster.set((e as Error)?.message ?? String(e));
    }
  }

  /** Pide cupos para el día (§5) y anuncia a los vecinos lo concedido. Lo concede el servidor, siempre. */
  async reservar(items: PedidoReserva[]): Promise<ReservaConcedida[]> {
    const dispositivo_id = await this.dispositivo();
    const r = await this.pedirJson('/reservas', { dispositivo_id, items });
    const concedidas: ReservaConcedida[] = r?.reservas ?? [];
    for (const c of concedidas) {
      if (!this.ipc || !c.expira_at || c.concedidos <= 0) continue;
      try {
        await this.ipc('registrarReserva', {
          publicacion_id: c.publicacion_id, detalle_cargo: c.detalle_cargo, oficina: c.oficina,
          cupos: c.concedidos, consumidos: c.concedidos - c.saldo, expira_ms: expiraEnMs(c.expira_at),
        });
      } catch (e) {
        // La reserva ya es real en el servidor: que la LAN no pueda contarlo no cambia eso.
        console.warn('[lan] reserva', e);
      }
    }
    await this.refrescar();
    return concedidas;
  }

  /**
   * Lo que el equipo ya capturó se anuncia a los vecinos, y el acuse del servidor se anota aparte. Si la
   * LAN aún no está activa, falla y se reintenta en el siguiente cambio de la cola: el op_uuid lo hace seguro.
   */
  private async derivarDeLaCola(ops: OperacionLocal[]): Promise<void> {
    if (!this.ipc) return;
    for (const op of ops) {
      const consumo = consumoDeOperacion(op);
      if (!consumo) continue;
      try {
        if (!this.yaAvisadas.has(op.op_id)) {
          await this.ipc('registrarConsumo', consumo);
          this.yaAvisadas.add(op.op_id);
        }
        if (op.estado === 'CONFIRMADA' && !this.yaConfirmadas.has(op.op_id)) {
          await this.ipc('confirmarServidor', op.op_id, { sobrecupo: (op.respuesta as any)?.datos?.sobrecupo === true });
          this.yaConfirmadas.add(op.op_id);
        }
      } catch {
        return;
      }
    }
  }

  /** El id que ya generó el motor: `sync.iniciar()` lo deja en su almacén. */
  private dispositivo(): Promise<string | null> {
    return (window as any).electron.ipcRenderer.invoke('sync:llamar', 'kvLeer', 'dispositivo_id');
  }

  /** `fetch` como en ClienteHttpSync: el interceptor offline devolvería un 200 falso. */
  private async pedirJson(ruta: string, cuerpo?: unknown): Promise<any> {
    const token = await tokenParaUsar();
    if (!token) throw new Error('Sin sesión');
    const r = await fetch(`${BASE}${ruta}`, {
      method: cuerpo === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: token.startsWith('Bearer ') ? token : `Bearer ${token}`,
        ...(cuerpo === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status} en ${ruta}`);
    return r.json();
  }
}
