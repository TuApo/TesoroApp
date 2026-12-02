import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';

import { FincoreApi } from '../core/fincore-api.service';
import { FincoreContexto } from '../core/fincore-contexto.service';
import { MENU_FINCORE } from './menu';

export type Severidad = 'ALTA' | 'MEDIA' | 'BAJA';

export interface Pendiente {
  id: string;
  modulo: string;
  titulo: string;
  detalle: string | null;
  cantidad: number | null;
  valor: number | null;
  /** Relativa a /dashboard/contabilidad («pagos-masivos», «facturacion/documentos»). */
  ruta: string;
  query: Record<string, string | number | boolean> | null;
  severidad: Severidad;
  /** false = no la puede resolver esta persona (segregación de funciones); el detalle dice por qué. */
  puedo_actuar: boolean;
  /** Clave única en la lista (el servidor puede repetir `id`). */
  clave: string;
  icono: string;
}

export interface Bandeja {
  total: number;
  para_mi: number;
  por_modulo: Record<string, number>;
  items: Pendiente[];
}

export const SEVERIDADES: { valor: Severidad; nombre: string; icono: string }[] = [
  { valor: 'ALTA', nombre: 'alta', icono: 'priority_high' },
  { valor: 'MEDIA', nombre: 'media', icono: 'schedule' },
  { valor: 'BAJA', nombre: 'baja', icono: 'low_priority' },
];

/** Icono del módulo: el del menú para esa ruta (la más larga que coincida). */
const ICONOS_RUTA = MENU_FINCORE.flatMap(g => g.items).map(i => ({ ruta: i.ruta, icono: i.icono })).sort((a, b) => b.ruta.length - a.ruta.length);

export function iconoDeRuta(ruta: string): string {
  const r = (ruta ?? '').replace(/^\/+/, '');
  return ICONOS_RUTA.find(i => r === i.ruta || r.startsWith(i.ruta + '/'))?.icono ?? 'task_alt';
}

/**
 * «Mis pendientes»: la bandeja transversal de FinCore, compartida por el indicador del shell y la
 * sección del inicio (una sola petición para los dos). No usa efectos: quien la necesite llama a
 * `cargar()`; el shell la refresca al entrar al módulo y cada 2 minutos.
 */
@Injectable({ providedIn: 'root' })
export class PendientesFincore {
  private api = inject(FincoreApi);
  private ctx = inject(FincoreContexto);
  private router = inject(Router);

  readonly datos = signal<Bandeja | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  /** Momento de la última respuesta (ms): evita repetir la consulta si otra vista la acaba de pedir. */
  readonly actualizado = signal<number | null>(null);
  private empresa: string | null = null;
  private peticion?: Subscription;

  readonly paraMi = computed(() => (this.datos()?.items ?? []).filter(i => i.puedo_actuar));
  readonly totalParaMi = computed(() => this.datos()?.para_mi ?? this.paraMi().length);
  readonly altasParaMi = computed(() => this.paraMi().filter(i => i.severidad === 'ALTA').length);

  /**
   * Pide la bandeja. `maxEdadMs`: si la última respuesta de ESTA empresa es más reciente, no se
   * vuelve a pedir. Nunca hay dos peticiones a la vez.
   */
  cargar(maxEdadMs = 0): void {
    const empresa = this.ctx.empresaId();
    if (!empresa) return;
    if (empresa !== this.empresa) {
      // Otra empresa: lo anterior no vale.
      this.peticion?.unsubscribe();
      this.cargando.set(false);
      this.datos.set(null);
      this.actualizado.set(null);
      this.empresa = empresa;
    }
    if (this.cargando()) return;
    const t = this.actualizado();
    if (maxEdadMs > 0 && t !== null && Date.now() - t < maxEdadMs) return;
    this.cargando.set(true);
    this.error.set(null);
    this.peticion = this.api.pendientes().subscribe({
      next: r => {
        if (this.ctx.empresaId() !== empresa) { this.cargando.set(false); return; }
        this.datos.set(normalizar(r));
        this.actualizado.set(Date.now());
        this.cargando.set(false);
      },
      error: e => {
        this.error.set(e?.status === 0 ? 'Sin conexión con contabilidad' : (e?.error?.message ?? 'No se pudieron cargar los pendientes'));
        this.cargando.set(false);
      },
    });
  }

  /** Lleva a la pantalla que resuelve el pendiente (ruta + query del servidor). */
  ir(p: Pendiente): void {
    const ruta = p.ruta.replace(/^\/+/, '').split('/').filter(Boolean);
    void this.router.navigate(['/dashboard/contabilidad', ...ruta], p.query ? { queryParams: p.query } : {});
  }
}

function normalizar(r: Record<string, any>): Bandeja {
  const vistos = new Map<string, number>();
  const items: Pendiente[] = ((r?.['items'] ?? []) as Record<string, any>[]).map(x => {
    const id = String(x['id'] ?? '');
    const n = (vistos.get(id) ?? 0) + 1;
    vistos.set(id, n);
    const sev = String(x['severidad'] ?? 'MEDIA').toUpperCase();
    const ruta = String(x['ruta'] ?? 'inicio');
    return {
      id, clave: n > 1 ? `${id}#${n}` : id,
      modulo: String(x['modulo'] ?? ''), titulo: String(x['titulo'] ?? ''), detalle: x['detalle'] ?? null,
      cantidad: numero(x['cantidad']), valor: numero(x['valor']),
      ruta, query: (x['query'] && typeof x['query'] === 'object') ? x['query'] : null,
      severidad: (sev === 'ALTA' || sev === 'BAJA' ? sev : 'MEDIA') as Severidad,
      puedo_actuar: x['puedo_actuar'] !== false,
      icono: iconoDeRuta(ruta),
    };
  });
  return {
    total: numero(r?.['total']) ?? items.length,
    para_mi: numero(r?.['para_mi']) ?? items.filter(i => i.puedo_actuar).length,
    por_modulo: (r?.['por_modulo'] ?? {}) as Record<string, number>,
    items,
  };
}

function numero(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
