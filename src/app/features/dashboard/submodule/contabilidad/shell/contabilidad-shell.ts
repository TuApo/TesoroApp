import { ChangeDetectionStrategy, Component, DestroyRef, HostListener, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { filter } from 'rxjs/operators';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { FincoreContexto } from '../core/fincore-contexto.service';
import { FincoreApi } from '../core/fincore-api.service';
import { PanelLateral } from '../core/panel-lateral.service';
import { MESES } from '../core/fincore.models';
import { nitCompleto } from '../core/formato';
import { PanelLateralComponent } from '../components/panel-lateral/panel-lateral';
import { MENU_FINCORE } from './menu';
import { CampanaModulosService } from '../../../../../core/services/campana-modulos.service';
import { BuscadorModulosService } from '../../../../../core/services/buscador-modulos.service';
import { BuscadorContabilidad } from './buscador-contabilidad';
import { Pendiente, PendientesFincore, SEVERIDADES } from './pendientes';

/** Cada cuánto se refresca «Mis pendientes» mientras el módulo está abierto. */
const REFRESCO_PENDIENTES_MS = 2 * 60 * 1000;

@Component({
  selector: 'app-contabilidad-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, MatIconModule, MatMenuModule, MatTooltipModule, PanelLateralComponent],
  templateUrl: './contabilidad-shell.html',
  styleUrl: './contabilidad-shell.css',
})
export class ContabilidadShell implements OnInit {
  readonly ctx = inject(FincoreContexto);
  readonly panel = inject(PanelLateral);
  private api = inject(FincoreApi);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  /** «Mis pendientes»: se muestran en la campana de la plataforma. */
  readonly bandeja = inject(PendientesFincore);

  readonly grupos = MENU_FINCORE;
  readonly meses = MESES;
  /** El riel se pliega solo en pantallas medianas, salvo que la persona haya elegido otra cosa. */
  private readonly preferenciaRail = signal(leerPlegado());
  private readonly anchoMedio = signal(esAnchoMedio());
  readonly plegado = computed(() => this.preferenciaRail() ?? this.anchoMedio());
  readonly menuMovil = signal(false);
  readonly pendientes = signal(0);
  readonly nit = nitCompleto;

  readonly estadoPeriodo = computed(() => this.ctx.periodoActual()?.estado_gl ?? null);

  /** Los 8 primeros «para mí», de mayor a menor severidad (el servidor ya los ordena; se asegura). */
  readonly rapidos = computed(() => {
    const orden = (s: string) => SEVERIDADES.findIndex(x => x.valor === s);
    return [...this.bandeja.paraMi()].sort((a, b) => orden(a.severidad) - orden(b.severidad)).slice(0, 8);
  });
  readonly anios = computed(() => { const a = new Date().getFullYear(); return [a + 1, a, a - 1, a - 2, a - 3]; });

  constructor() {
    this.integrarConLaPlataforma();
    effect(() => {
      this.ctx.cambios();
      this.ctx.empresaId();
      untracked(() => { this.refrescarPendientes(); this.bandeja.cargar(); });
    });
    // «Mis pendientes» cada 2 minutos con un temporizador simple (nada de efectos sobre señales de carga).
    // Si la pestaña está oculta se salta la vuelta; si otra vista acaba de pedirla, también.
    const temporizador = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      this.bandeja.cargar(REFRESCO_PENDIENTES_MS / 2);
    }, REFRESCO_PENDIENTES_MS);
    this.destroyRef.onDestroy(() => clearInterval(temporizador));
    // Al cambiar de pantalla se cierra el menú móvil y la vista previa (era de la pantalla anterior).
    this.router.events.pipe(filter(e => e instanceof NavigationEnd), takeUntilDestroyed()).subscribe(() => {
      this.menuMovil.set(false);
      this.panel.cerrar();
    });
  }

  async ngOnInit(): Promise<void> {
    await this.ctx.asegurar();
  }

  refrescarPendientes(): void {
    if (!this.ctx.empresaId()) return;
    this.api.estado().subscribe({ next: e => this.pendientes.set((e['parametros_pendientes'] ?? 0) + (e['en_aprobacion'] ?? 0)), error: () => {} });
  }

  /** «Mis pendientes» van a la campana y la búsqueda de cuentas, NIT y comprobantes al buscador de TuApo. */
  private integrarConLaPlataforma(): void {
    const b = this.bandeja;
    const porClave = (clave: string): Pendiente | undefined => this.rapidos().find(p => p.clave === clave);
    const retirarDeCampana = inject(CampanaModulosService).registrar({
      id: 'contabilidad',
      titulo: 'Mis pendientes de Contabilidad',
      resumen: computed(() => { const d = b.datos(); return d ? `${d.para_mi} para usted · ${d.total} en total` : ''; }),
      total: b.totalParaMi,
      altas: b.altasParaMi,
      avisos: computed(() => this.rapidos().map(p => ({
        clave: p.clave, titulo: p.titulo, icono: p.icono, severidad: p.severidad,
        detalle: p.detalle ? `${p.modulo} · ${p.detalle}` : p.modulo,
      }))),
      cargando: b.cargando,
      error: b.error,
      textoVacio: 'Nada pendiente para usted.',
      alAbrir: () => b.cargar(30_000),
      abrirAviso: a => { const p = porClave(a.clave); if (p) b.ir(p); },
      verTodos: {
        etiqueta: computed(() => `Ver todos en el inicio${b.datos() ? ' (' + b.datos()!.total + ')' : ''}`),
        abrir: () => void this.router.navigate(['/dashboard/contabilidad/inicio'], { fragment: 'mis-pendientes' }),
      },
    });
    const retirarBuscador = inject(BuscadorModulosService).registrar(inject(BuscadorContabilidad));
    this.destroyRef.onDestroy(() => { retirarDeCampana(); retirarBuscador(); });
  }

  elegirEmpresa(id: string): void {
    this.ctx.elegir(id);
    this.panel.cerrar();
    // Recargar la pantalla actual con la empresa nueva sin perder la ruta.
    const url = this.router.url;
    this.router.navigateByUrl('/dashboard/contabilidad', { skipLocationChange: true }).then(() => this.router.navigateByUrl(url));
  }

  alternarRail(): void {
    this.preferenciaRail.set(!this.plegado());
    try { localStorage.setItem('fincore.rail', this.plegado() ? '1' : '0'); } catch { /* sin almacenamiento */ }
  }

  @HostListener('window:resize')
  alCambiarAncho(): void {
    this.anchoMedio.set(esAnchoMedio());
  }

  @HostListener('document:keydown', ['$event'])
  atajos(ev: KeyboardEvent): void {
    if (ev.key === 'Escape' && this.panel.abierto() && !(ev.target as HTMLElement | null)?.closest?.('app-smart-menu')) {
      this.panel.cerrar();
    } else if (ev.altKey && ev.key.toLowerCase() === 'n') {
      ev.preventDefault();
      this.router.navigate(['/dashboard/contabilidad/comprobantes/nuevo']);
    }
  }

  nuevo(ruta: string, query?: Record<string, string>): void {
    this.router.navigate(['/dashboard/contabilidad', ...ruta.split('/')], { queryParams: query });
  }
}

/** Preferencia guardada del riel; null si la persona nunca lo plegó ni lo expandió. */
function leerPlegado(): boolean | null {
  try { const v = localStorage.getItem('fincore.rail'); return v === null ? null : v === '1'; } catch { return null; }
}

function esAnchoMedio(): boolean {
  return typeof window !== 'undefined' && window.innerWidth <= 1180;
}
