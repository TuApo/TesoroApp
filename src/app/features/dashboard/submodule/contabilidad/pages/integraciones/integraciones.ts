import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Observable, Subscription, forkJoin, of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';

import { ColumnaTabla, TABLA_ESTANDAR, TonoBadge } from '@/app/shared/components/tabla-estandar';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { fechaHora } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';
import { ConectorIntegracion, EntregaIntegracion, PanelIntegraciones } from './integraciones.models';

/** Lo que impide mostrar el panel: cada caso tiene su propio estado vacío. */
type EstadoPanel = 'ok' | 'sin_permiso' | 'no_disponible' | 'error';
type Resultado<T> = { ok: true; datos: T } | { ok: false; error: unknown };

interface Kpi { clave: string; nombre: string; valor: number; icono: string; tono: string; }

const CANALES: Record<string, string> = {
  BANCO: 'Banco',
  EXTRACTO: 'Extractos',
  BUZON: 'Buzón de correo',
  DIAN: 'DIAN',
  PILA: 'PILA',
  WEBHOOK: 'Webhooks',
};

const ESTADOS: Record<string, { texto: string; tono: TonoBadge; icono: string }> = {
  OK: { texto: 'Operando', tono: 'ok', icono: 'check_circle' },
  DEGRADADO: { texto: 'Degradado', tono: 'warn', icono: 'warning' },
  ERROR: { texto: 'Con error', tono: 'danger', icono: 'error' },
  SILENCIO: { texto: 'En silencio', tono: 'violet', icono: 'notifications_paused' },
  SIN_DATOS: { texto: 'Sin datos', tono: 'neutro', icono: 'help_outline' },
};

function textoCanal(canal: string): string {
  return CANALES[(canal ?? '').toUpperCase()] ?? canal;
}

function estadoDe(c: ConectorIntegracion) {
  const clave = (c.estado ?? '').toUpperCase();
  return ESTADOS[clave] ?? { texto: c.estado || 'Sin datos', tono: 'neutro' as TonoBadge, icono: 'help_outline' };
}

function aFecha(iso: string | null | undefined): Date | null {
  return iso ? new Date(iso) : null;
}

function textoSilencio(c: ConectorIntegracion): string {
  const s = c.silencio;
  if (!s?.umbral_horas) return 'Sin alerta';
  if (s.horas_sin_mensajes === null || s.horas_sin_mensajes === undefined) return `Umbral ${s.umbral_horas} h`;
  return `${Math.round(s.horas_sin_mensajes)} h de ${s.umbral_horas} h`;
}

/** La cola se lee aunque falte: un conector sin cola se muestra en cero. */
function pendientes(c: ConectorIntegracion): number { return Number(c.cola?.pendientes ?? 0); }
function enDlq(c: ConectorIntegracion): number { return Number(c.cola?.dlq ?? 0); }

/** Convierte un fallo en dato, para que un endpoint caído no tumbe los demás del forkJoin. */
function seguro<T>(o: Observable<T>): Observable<Resultado<T>> {
  return o.pipe(
    map(datos => ({ ok: true as const, datos })),
    catchError(error => of({ ok: false as const, error })),
  );
}

function estadoDeFallo(e: unknown): EstadoPanel {
  const status = (e as { status?: number } | null)?.status;
  if (status === 401 || status === 403) return 'sin_permiso';
  if (status === 404 || status === 501) return 'no_disponible';
  return 'error';
}

/** El contrato de la lista admite arreglo o sobre paginado: se lee cualquiera de los dos. */
function filasDe(r: unknown): EntregaIntegracion[] {
  if (Array.isArray(r)) return r as EntregaIntegracion[];
  const sobre = r as { filas?: EntregaIntegracion[]; entregas?: EntregaIntegracion[] } | null;
  return sobre?.filas ?? sobre?.entregas ?? [];
}

/**
 * Integraciones: salud de cada conector por canal (banco, extractos, buzón, DIAN, PILA, webhooks) con su último
 * contacto, la alerta de silencio y la cola de entregas. Quien administra ve además las entregas que agotaron sus
 * intentos (DLQ) y puede reintentarlas; el servidor vuelve a validar ese permiso.
 */
@Component({
  selector: 'app-integraciones',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [...TABLA_ESTANDAR, MatIconModule, MatTooltipModule],
  templateUrl: './integraciones.html',
  styleUrls: ['../../styles/fin-comun.css', './integraciones.css'],
})
export class Integraciones {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private destroyRef = inject(DestroyRef);

  readonly fechaHora = fechaHora;
  readonly panel = signal<PanelIntegraciones | null>(null);
  readonly estadoPanel = signal<EstadoPanel>('ok');
  readonly detalleFallo = signal<string | null>(null);
  readonly entregas = signal<EntregaIntegracion[]>([]);
  readonly errorEntregas = signal<string | null>(null);
  readonly esAdmin = signal(false);
  readonly cargando = signal(true);
  readonly reintentando = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);
  readonly errorAccion = signal<string | null>(null);
  private peticion?: Subscription;

  readonly conectores = computed(() =>
    [...(this.panel()?.conectores ?? [])].sort((a, b) => textoCanal(a.canal).localeCompare(textoCanal(b.canal)) || a.instancia.localeCompare(b.instancia)),
  );

  readonly kpis = computed<Kpi[]>(() => {
    const r = this.panel()?.resumen;
    return [
      { clave: 'ok', nombre: 'Operando', valor: r?.ok ?? 0, icono: 'check_circle', tono: 'ok' },
      { clave: 'degradado', nombre: 'Degradados', valor: r?.degradado ?? 0, icono: 'warning', tono: 'warn' },
      { clave: 'error', nombre: 'Con error', valor: r?.error ?? 0, icono: 'error', tono: 'danger' },
      { clave: 'silencio', nombre: 'En silencio', valor: r?.silencio ?? 0, icono: 'notifications_paused', tono: 'violeta' },
      { clave: 'sin_datos', nombre: 'Sin datos', valor: r?.sin_datos ?? 0, icono: 'help_outline', tono: 'neutro' },
    ];
  });

  /** Los rechazos definitivos de DIAN viven en su propia cola: el panel los cuenta, pero la lista de entregas no los trae. */
  readonly dlqDian = computed(() => this.conectores().filter(c => c.canal?.toUpperCase() === 'DIAN').reduce((s, c) => s + enDlq(c), 0));

  readonly idConector = (c: ConectorIntegracion) => `${c.canal}:${c.instancia}`;
  readonly idEntrega = (e: EntregaIntegracion) => e.id;

  readonly columnas: ColumnaTabla<ConectorIntegracion>[] = [
    { id: 'canal', header: 'Canal', valor: c => textoCanal(c.canal), tarjeta: 'meta', minAncho: '120px' },
    { id: 'nombre', header: 'Conector', valor: c => c.nombre || c.instancia, tarjeta: 'titulo', minAncho: '170px' },
    {
      id: 'estado', header: 'Estado', valor: c => estadoDe(c).texto, align: 'center', tarjeta: 'badge',
      badge: c => { const e = estadoDe(c); return { texto: e.texto, tono: e.tono, icono: e.icono }; },
    },
    { id: 'modo', header: 'Modo', valor: c => c.modo ?? '', prioridad: 3, tarjeta: 'oculto' },
    { id: 'ultimo_ok', header: 'Último OK', valor: c => aFecha(c.ultimo_ok_en), formato: c => fechaHora(c.ultimo_ok_en), tarjeta: 'meta', minAncho: '150px' },
    { id: 'ultimo_mensaje', header: 'Último mensaje', valor: c => aFecha(c.ultimo_mensaje_en), formato: c => fechaHora(c.ultimo_mensaje_en), prioridad: 3, tarjeta: 'oculto', minAncho: '150px' },
    { id: 'ultimo_error_en', header: 'Último error', valor: c => aFecha(c.ultimo_error_en), formato: c => fechaHora(c.ultimo_error_en), prioridad: 2, tarjeta: 'meta', minAncho: '150px' },
    { id: 'ultimo_error', header: 'Detalle del error', valor: c => c.ultimo_error ?? '', prioridad: 2, tarjeta: 'cuerpo', minAncho: '240px' },
    {
      id: 'silencio', header: 'Silencio', valor: c => textoSilencio(c), tarjeta: 'meta', minAncho: '120px',
      badge: c => ({ texto: c.silencio?.alertado ? `${textoSilencio(c)} · alertado` : textoSilencio(c), tono: c.silencio?.alertado ? 'warn' : 'neutro' }),
    },
    { id: 'pendientes', header: 'En cola', valor: c => pendientes(c), align: 'right', tarjeta: 'meta', ancho: '90px' },
    {
      id: 'dlq', header: 'DLQ', valor: c => enDlq(c), align: 'right', tarjeta: 'meta', ancho: '80px',
      badge: c => ({ texto: String(enDlq(c)), tono: enDlq(c) > 0 ? 'danger' : 'neutro' }),
    },
    { id: 'proximo', header: 'Próximo intento', valor: c => aFecha(c.cola?.proximo_intento_en), formato: c => fechaHora(c.cola?.proximo_intento_en), prioridad: 3, tarjeta: 'oculto', minAncho: '150px' },
  ];

  readonly columnasEntregas: ColumnaTabla<EntregaIntegracion>[] = [
    { id: 'canal', header: 'Canal', valor: e => textoCanal(e.canal), tarjeta: 'meta' },
    { id: 'instancia', header: 'Instancia', valor: e => e.instancia, tarjeta: 'titulo', minAncho: '150px' },
    { id: 'tipo', header: 'Tipo', valor: e => e.tipo, tarjeta: 'meta', minAncho: '150px' },
    { id: 'intentos', header: 'Intentos', valor: e => Number(e.intentos ?? 0), formato: e => (e.max_intentos ? `${e.intentos} de ${e.max_intentos}` : String(e.intentos ?? 0)), align: 'right', tarjeta: 'meta' },
    { id: 'http', header: 'HTTP', valor: e => e.ultimo_http ?? '', align: 'center', prioridad: 3, tarjeta: 'oculto', ancho: '70px' },
    { id: 'error', header: 'Último error', valor: e => e.ultimo_error ?? '', tarjeta: 'cuerpo', minAncho: '260px' },
    { id: 'creado', header: 'Creada', valor: e => aFecha(e.creado_en), formato: e => fechaHora(e.creado_en), prioridad: 2, tarjeta: 'meta', minAncho: '150px' },
  ];

  constructor() {
    effect(() => {
      this.ctx.empresaId();
      untracked(() => {
        // Otra empresa: nada de lo anterior vale, ni siquiera mientras carga.
        this.panel.set(null);
        this.entregas.set([]);
        this.esAdmin.set(false);
        this.refrescar();
      });
    });
    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());
  }

  refrescar(): void {
    this.aviso.set(null);
    this.errorAccion.set(null);
    this.cargar();
  }

  private cargar(): void {
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.peticion = forkJoin({
      panel: seguro(this.api.get<PanelIntegraciones>('/integraciones/panel')),
      estado: this.api.estado().pipe(catchError(() => of(null))),
    }).pipe(
      switchMap(({ panel, estado }) => {
        const admin = !!(estado?.['usuario'] as { es_admin?: boolean } | undefined)?.es_admin;
        const entregas$: Observable<Resultado<unknown> | null> = admin ? seguro(this.api.get<unknown>('/integraciones/entregas', { estado: 'DLQ' })) : of(null);
        return entregas$.pipe(map(entregas => ({ panel, admin, entregas })));
      }),
    ).subscribe(({ panel, admin, entregas }) => {
      this.esAdmin.set(admin);
      if (panel.ok) {
        this.panel.set(panel.datos);
        this.estadoPanel.set('ok');
        this.detalleFallo.set(null);
      } else {
        this.panel.set(null);
        this.estadoPanel.set(estadoDeFallo(panel.error));
        this.detalleFallo.set(mensajeError(panel.error, 'No se pudo cargar el panel de integraciones'));
      }
      if (entregas?.ok) {
        this.entregas.set(filasDe(entregas.datos));
        this.errorEntregas.set(null);
      } else {
        this.entregas.set([]);
        this.errorEntregas.set(entregas && estadoDeFallo(entregas.error) !== 'no_disponible' ? mensajeError(entregas.error, 'No se pudieron cargar las entregas') : null);
      }
      this.cargando.set(false);
    });
  }

  reintentar(e: EntregaIntegracion): void {
    if (this.reintentando()) return;
    const empresa = this.ctx.empresaId();
    this.reintentando.set(e.id);
    this.aviso.set(null);
    this.errorAccion.set(null);
    this.api.post<unknown>(`/integraciones/entregas/${encodeURIComponent(e.id)}/reintentar`, null)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.reintentando.set(null);
          if (empresa !== this.ctx.empresaId()) return;
          this.aviso.set(`Entrega ${e.tipo} devuelta a la cola para un nuevo intento`);
          this.cargar();
        },
        error: err => {
          this.reintentando.set(null);
          if (empresa !== this.ctx.empresaId()) return;
          this.errorAccion.set(mensajeError(err, 'No se pudo reintentar la entrega'));
        },
      });
  }
}
