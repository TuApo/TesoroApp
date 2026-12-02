import { HttpClient, HttpContext } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { Router } from '@angular/router';
import { Observable, catchError, from, of, switchMap, timeout } from 'rxjs';

import { environment } from '@/environments/environment';
import { SIN_COLA_OFFLINE } from '@/app/core/turnos-api-base/nodo.interceptor';
import { ResumenCandidatoVr } from '../models/vr.models';

const VR_BASE = `${environment.apiUrl}/api/v1/vr`;
const NIVEL: Record<string, string> = { NoAptoTodavia: 'No apto todavía', Aprendiz: 'Aprendiz', Operario: 'Operario', Experto: 'Experto' };

function simulado(): boolean {
  if ((environment as { vrMock?: boolean }).vrMock) return true;
  try { return typeof sessionStorage !== 'undefined' && sessionStorage.getItem('vr_mock') === '1'; } catch { return false; }
}

/** Resuelve una URL del resumen (§9): absoluta, del gateway (`/api/…`) o relativa a ms-vr. */
function urlVr(u: string): string {
  if (/^https?:\/\//.test(u)) return u;
  if (u.startsWith('/api/')) return environment.apiUrl + u;
  return VR_BASE + (u.startsWith('/') ? u : '/' + u);
}

/**
 * Chip «VR ✓ Operario» / «VR pendiente» en el detalle del candidato (§9). Si ms-vr no
 * responde (o aún no existe), no pinta nada: contratación nunca se rompe por esto.
 * Independiente del resto del submódulo para no cargar la sala ni el simulador en
 * contratación.
 */
@Component({
  selector: 'app-vr-chip-candidato',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule],
  template: `
    @if (resumen(); as r) {
      <button type="button" class="vr-chip-cand" [class.vr-chip-ok]="r.certificado_vigente" [title]="titulo()" (click)="abrir(r)">
        <mat-icon>view_in_ar</mat-icon>
        {{ r.certificado_vigente ? 'VR ✓ ' + nivel(r.nivel) : 'VR pendiente' }}
        @if (r.certificado_vigente && r.certificado_url) { <mat-icon class="vr-chip-dl">download</mat-icon> }
      </button>
    }
  `,
  styles: [`
    :host { display: contents; }
    .vr-chip-cand { display: inline-flex; align-items: center; gap: 5px; margin-top: 4px; padding: 3px 10px; min-height: 0 !important; border-radius: 999px;
      font: 700 11.5px var(--font-sans, inherit); cursor: pointer; background: var(--surface-3, #f1f5f9); color: var(--text-2, #44526a);
      border: 1px solid var(--border-strong, #cfd7e3); max-width: 100%; }
    .vr-chip-cand.vr-chip-ok { background: var(--ok-bg, #dcfce7); color: var(--ok-fg, #166534); border-color: var(--ok-border, #bbf7d0); }
    .vr-chip-cand mat-icon { font-size: 15px; width: 15px; height: 15px; }
    .vr-chip-cand .vr-chip-dl { opacity: .7; }
  `],
})
export class VrChipCandidato {
  readonly documento = input<string | null>(null);
  private http = inject(HttpClient);
  private router = inject(Router);
  readonly resumen = signal<ResumenCandidatoVr | null>(null);
  private doc = '';

  readonly titulo = computed(() => {
    const r = this.resumen();
    if (!r) return '';
    const f = r.fecha ? new Date(r.fecha).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : null;
    return r.certificado_vigente
      ? `Certificado VR vigente · ${NIVEL[r.nivel ?? ''] ?? r.nivel} · ${r.total ?? '—'} puntos${f ? ' · ' + f : ''}. Toque para descargarlo.`
      : `${r.sesiones} sesión(es) de realidad virtual, sin certificado vigente. Toque para ver el historial.`;
  });

  constructor() {
    effect(() => {
      const doc = (this.documento() || '').replace(/\./g, '').trim();
      untracked(() => this.cargar(doc));
    });
  }

  nivel(n: string | null): string { return n ? NIVEL[n] ?? n : ''; }

  private cargar(doc: string): void {
    this.resumen.set(null);
    this.doc = doc;
    if (!/^[A-Za-z]?\d{4,}$/.test(doc)) return;
    this.consultar(doc).pipe(timeout(8000), catchError(() => of(null))).subscribe(r => {
      if (this.doc === doc) this.resumen.set(r);
    });
  }

  private consultar(doc: string): Observable<ResumenCandidatoVr | null> {
    if (simulado()) {
      return from(import('../services/vr-mock.fuente')).pipe(switchMap(m => m.resumenCandidatoSimulado(doc)));
    }
    return this.http.get<ResumenCandidatoVr>(`${VR_BASE}/candidatos/${encodeURIComponent(doc)}/resumen`,
      { context: new HttpContext().set(SIN_COLA_OFFLINE, true) });
  }

  abrir(r: ResumenCandidatoVr): void {
    if (r.certificado_vigente && r.certificado_url && !simulado()) {
      this.http.get(urlVr(r.certificado_url), { responseType: 'blob', context: new HttpContext().set(SIN_COLA_OFFLINE, true) }).subscribe({
        next: b => {
          const url = URL.createObjectURL(b);
          window.open(url, '_blank', 'noopener');
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
        },
        error: () => this.irHistorial(),
      });
      return;
    }
    this.irHistorial();
  }

  private irHistorial(): void {
    this.router.navigate(['/dashboard/realidad-virtual/historial'], { queryParams: { persona: this.doc } });
  }
}
