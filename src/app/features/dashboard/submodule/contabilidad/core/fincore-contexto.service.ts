import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '@/environments/environment';

import { Empresa, MESES, Periodo } from './fincore.models';

const CLAVE_EMPRESA = 'fincore.empresa';

/**
 * Contexto de trabajo de Contabilidad: la EMPRESA (todo el módulo opera sobre una a la vez;
 * el servidor lo exige con la cabecera X-Fincore-Empresa) y el PERÍODO de consulta.
 *
 * La empresa elegida se recuerda en el navegador (preferencia del usuario, no dato contable).
 */
@Injectable({ providedIn: 'root' })
export class FincoreContexto {
  private http = inject(HttpClient);
  readonly base = `${environment.apiUrl}/api/v1/fincore`;

  readonly empresas = signal<Empresa[]>([]);
  readonly empresaId = signal<string | null>(leer(CLAVE_EMPRESA));
  readonly cargado = signal(false);
  readonly error = signal<string | null>(null);

  readonly anio = signal(new Date().getFullYear());
  readonly periodo = signal(new Date().getMonth() + 1);
  readonly periodos = signal<Periodo[]>([]);
  /** Se incrementa cuando una pantalla cambia algo que el shell resume (pendientes de aprobar/validar). */
  readonly cambios = signal(0);

  readonly empresa = computed(() => this.empresas().find(e => e.id === this.empresaId()) ?? null);
  readonly periodoActual = computed(() => this.periodos().find(p => p.periodo === this.periodo()) ?? null);
  readonly etiquetaPeriodo = computed(() => `${MESES[this.periodo() - 1]} ${this.anio()}`);
  /** Primer y último día del período elegido (para filtros por fecha). */
  readonly rangoPeriodo = computed(() => {
    const a = this.anio(), p = Math.min(this.periodo(), 12);
    const fin = new Date(a, p, 0).getDate();
    return { desde: `${a}-${String(p).padStart(2, '0')}-01`, hasta: `${a}-${String(p).padStart(2, '0')}-${fin}` };
  });

  private cargando: Promise<void> | null = null;

  /** Carga (una vez) las empresas visibles y fija la actual. */
  asegurar(): Promise<void> {
    if (this.cargado()) return Promise.resolve();
    if (!this.cargando) this.cargando = this.recargar();
    return this.cargando;
  }

  async recargar(): Promise<void> {
    try {
      const lista = await firstValueFrom(this.http.get<Empresa[]>(`${this.base}/empresas`));
      this.empresas.set(lista);
      const actual = this.empresaId();
      if (!actual || !lista.some(e => e.id === actual)) {
        // Primera vez: la primera empresa real (las sandbox van al final).
        this.elegir(lista.find(e => !e.sandbox)?.id ?? lista[0]?.id ?? null);
      }
      this.error.set(null);
      await this.cargarPeriodos();
    } catch (e: any) {
      this.error.set(e?.status === 0 ? 'No hay conexión con el servicio de contabilidad' : (e?.error?.message ?? 'No se pudo cargar el módulo'));
    } finally {
      this.cargado.set(true);
      this.cargando = null;
    }
  }

  /** Avisar al shell que refresque sus contadores (tras aprobar, validar, contabilizar…). */
  avisarCambios(): void {
    this.cambios.update(n => n + 1);
  }

  elegir(id: string | null): void {
    this.empresaId.set(id);
    escribir(CLAVE_EMPRESA, id);
    if (id) void this.cargarPeriodos();
  }

  irAPeriodo(anio: number, periodo: number): void {
    const cambioAnio = anio !== this.anio();
    this.anio.set(anio);
    this.periodo.set(periodo);
    if (cambioAnio) void this.cargarPeriodos();
  }

  moverPeriodo(delta: number): void {
    let a = this.anio(), p = Math.min(this.periodo(), 12) + delta;
    if (p < 1) { p = 12; a--; }
    if (p > 12) { p = 1; a++; }
    this.irAPeriodo(a, p);
  }

  async cargarPeriodos(): Promise<void> {
    const id = this.empresaId();
    if (!id) return;
    try {
      const ps = await firstValueFrom(this.http.get<Periodo[]>(`${this.base}/periodos/${this.anio()}`, { headers: { 'X-Fincore-Empresa': id } }));
      this.periodos.set(ps);
    } catch {
      this.periodos.set([]);
    }
  }
}

function leer(k: string): string | null {
  try { return localStorage.getItem(k); } catch { return null; }
}

function escribir(k: string, v: string | null): void {
  try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* modo privado */ }
}
