import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription, forkJoin } from 'rxjs';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { mensajeError } from '../comprobantes/comprobante-util';
import { FeNavegacion } from './fe-navegacion';
import { TEXTO_RESULTADO, Tono, fechaHora, horasHasta, n, tonoCola, tonoResultado } from './fe-dian-comun';

// Filas de la API sin tipar: la plantilla las lee por nombre de columna.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Fila = any;

const ESCENARIOS = [
  { valor: '', texto: 'Aceptar todo (normal)' },
  { valor: 'RECHAZAR', texto: 'Rechazo por regla de negocio' },
  { valor: 'TIMEOUT,TIMEOUT,TIMEOUT,ACEPTAR', texto: 'Tres timeouts y luego acepta' },
  { valor: 'FALLA_SERVICIO,FALLA_SERVICIO,FALLA_SERVICIO,ACEPTAR', texto: 'HTTP 503 de la DIAN: contingencia 04' },
  { valor: 'RED_LOCAL,RED_LOCAL,RED_LOCAL,ACEPTAR', texto: 'Sin conexión propia: no es contingencia' },
  { valor: 'EN_PROCESO', texto: 'En proceso (asíncrono por ZipKey)' },
  { valor: 'PROCESADO_ANTES', texto: 'Regla 90: procesado anteriormente' },
  { valor: 'NUMERO_USADO', texto: 'Regla 90: número usado por otro documento' },
  { valor: 'CAIDO,ACEPTAR', texto: 'Canal caído una vez' },
  { valor: 'ERROR_CONFIG', texto: 'Credencial o certificado rechazado' },
];

/**
 * Tablero del ciclo de transmisión [FE-15][FE-19]: la cola del outbox con reintentos, lo que está en contingencia y su
 * plazo (corre desde que el canal se restablece), el estado del canal, latencias, regla 90 y rechazos por regla.
 */
@Component({
  selector: 'app-fe-ciclo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, FeNavegacion],
  templateUrl: './fe-ciclo.html',
  styleUrls: ['../../styles/fin-comun.css', './fe-dian.css'],
})
export class FeCiclo {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  readonly fechaHora = fechaHora;
  readonly horasHasta = horasHasta;
  readonly n = n;
  readonly tonoCola = tonoCola;
  readonly tonoResultado = tonoResultado;
  readonly textoResultado = (r: string) => TEXTO_RESULTADO[r] ?? r;
  readonly escenarios = ESCENARIOS;

  readonly tablero = signal<Fila | null>(null);
  readonly cola = signal<Fila[]>([]);
  readonly filtro = signal<string>('');
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);
  readonly ocupado = signal<string | null>(null);
  private peticion?: Subscription;

  readonly canal = computed<Fila>(() => this.tablero()?.['canal_actual'] ?? {});
  readonly simulado = computed(() => this.canal()['modo'] === 'SIMULADO' && this.canal()['ambiente'] !== 'PRODUCCION');

  readonly resumenCola = computed(() => {
    const m: Record<string, number> = {};
    for (const f of (this.tablero()?.['cola'] ?? []) as Fila[]) m[f['estado']] = (m[f['estado']] ?? 0) + n(f['n']);
    return [
      { estado: 'PENDIENTE', texto: 'Pendientes', icono: 'schedule', n: m['PENDIENTE'] ?? 0, tono: 'warn' as Tono },
      { estado: 'PROCESANDO', texto: 'Procesando', icono: 'sync', n: m['PROCESANDO'] ?? 0, tono: 'info' as Tono },
      { estado: 'FALLIDO', texto: 'Para revisar', icono: 'report', n: m['FALLIDO'] ?? 0, tono: 'danger' as Tono },
      { estado: 'HECHO', texto: 'Terminados', icono: 'task_alt', n: m['HECHO'] ?? 0, tono: 'ok' as Tono },
    ];
  });

  readonly colaFiltrada = computed(() => {
    const f = this.filtro();
    return f ? this.cola().filter(x => x['estado'] === f) : this.cola();
  });

  constructor() {
    effect(() => {
      this.ctx.empresaId();
      untracked(() => this.cargar());
    });
    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());
  }

  cargar(): void {
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.peticion = forkJoin({
      t: this.api.get<Fila>('/facturacion/ciclo/tablero'),
      c: this.api.get<Fila[]>('/facturacion/ciclo/cola', { limite: 200 }),
    }).subscribe({
      next: r => { this.tablero.set(r.t); this.cola.set(r.c); this.cargando.set(false); },
      error: e => { this.error.set(mensajeError(e, 'No se pudo cargar el ciclo de transmisión')); this.cargando.set(false); },
    });
  }

  reintentar(f: Fila): void {
    this.ocupado.set(f['id']);
    this.api.post<Fila>(`/facturacion/ciclo/cola/${f['id']}/reintentar`, null).subscribe({
      next: r => { this.ocupado.set(null); this.aviso.set(`Reintento: ${r['estado']} · ${r['ultimo_resultado'] ?? ''}`); this.cargar(); },
      error: e => { this.ocupado.set(null); this.error.set(mensajeError(e, 'No se pudo reintentar')); },
    });
  }

  ponerEscenario(valor: string): void {
    this.api.put<Fila>('/facturacion/simulador/escenario', { escenario: valor }).subscribe({
      next: () => this.aviso.set(valor ? `El simulador responderá: ${valor}` : 'El simulador acepta todo'),
      error: e => this.error.set(mensajeError(e, 'No se pudo cambiar el escenario')),
    });
  }

  documento(id: string | null | undefined): void {
    if (id) void this.router.navigate(['/dashboard/contabilidad', 'facturacion', 'documentos', id]);
  }

  tonoPlazo(limite: unknown): Tono {
    const h = horasHasta(limite);
    if (h === null) return 'info';
    return h < 0 ? 'danger' : h <= 12 ? 'warn' : 'ok';
  }
}
