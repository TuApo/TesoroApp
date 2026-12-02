import { ChangeDetectionStrategy, Component, DestroyRef, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { environment } from '@/environments/environment';

/** Respuesta de GET /EstadosRobots/salud-flota (ms-automation, snake_case). */
interface SaludFuente {
  fuente: string;
  obligatoria: boolean;
  pendientes: number;
  ultimo_resultado_hora: string | null;
  resultados_24h: number;
}
interface SaludFlota {
  estado: 'EN_LINEA' | 'DETENIDOS' | 'SIN_COLA';
  en_linea: boolean;
  mensaje: string;
  ultimo_resultado_hora: string | null;
  cedulas_esperando: number;
  fuentes: SaludFuente[];
}

const NOMBRES: Record<string, string> = {
  adress: 'ADRES', policivo: 'Policía', ofac: 'OFAC', contraloria: 'Contraloría',
  sisben: 'SISBEN', procuraduria: 'Procuraduría', fondo_pension: 'AFP', medidas_correctivas: 'RNMC',
};

/**
 * Indicador de la flota de robots de antecedentes en el pipeline:
 * "Robots en línea" / "Robots detenidos desde hh:mm". Lo calcula ms-automation (el mismo
 * dato con el que avisa por WhatsApp); aquí solo se pinta y se refresca cada 60 s.
 * Si el endpoint falla, el chip desaparece: no inventa un estado.
 */
@Component({
  selector: 'app-robots-salud-chip',
  standalone: true,
  imports: [MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (salud(); as s) {
      <div class="robots-chip" [class.ok]="s.estado === 'EN_LINEA'" [class.ko]="s.estado === 'DETENIDOS'"
           [matTooltip]="detalle()" matTooltipPosition="right"
           role="status" [attr.aria-label]="s.mensaje">
        <mat-icon>{{ s.estado === 'DETENIDOS' ? 'report' : s.estado === 'EN_LINEA' ? 'smart_toy' : 'bedtime' }}</mat-icon>
        <span class="robots-chip-txt">{{ s.mensaje }}</span>
      </div>
    }
  `,
  styles: [`
    .robots-chip { display:flex; align-items:center; gap:6px; margin:6px 0; padding:6px 10px;
      border-radius:10px; font-size:12px; line-height:1.25; background:#f1f3f5; color:#495057; cursor:default; }
    .robots-chip mat-icon { font-size:18px; width:18px; height:18px; flex:none; }
    .robots-chip.ok { background:#e6f4ea; color:#1e7b34; }
    .robots-chip.ko { background:#fdecea; color:#b3261e; font-weight:600; }
    .robots-chip-txt { overflow-wrap:anywhere; }
    :host-context(.dark-theme) .robots-chip { background:#2b2f33; color:#ced4da; }
    :host-context(.dark-theme) .robots-chip.ok { background:#1d3524; color:#8fd19e; }
    :host-context(.dark-theme) .robots-chip.ko { background:#3b1f1d; color:#f2b8b5; }
  `],
})
export class RobotsSaludChipComponent {
  private readonly http = inject(HttpClient);
  readonly salud = signal<SaludFlota | null>(null);

  readonly detalle = computed(() => {
    const s = this.salud();
    if (!s) return '';
    const lineas = s.fuentes.map(f =>
      `${NOMBRES[f.fuente] ?? f.fuente}${f.obligatoria ? '' : ' (opcional)'}: ${f.pendientes} pendientes · último ${f.ultimo_resultado_hora ?? '—'}`);
    return [s.mensaje, ...lineas].join(' | ');
  });

  constructor() {
    if (!isPlatformBrowser(inject(PLATFORM_ID))) return;
    this.cargar();
    const id = setInterval(() => this.cargar(), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(id));
  }

  private cargar(): void {
    this.http.get<SaludFlota>(`${environment.apiUrl}/EstadosRobots/salud-flota`).subscribe({
      next: s => this.salud.set(s),
      error: () => this.salud.set(null),
    });
  }
}
