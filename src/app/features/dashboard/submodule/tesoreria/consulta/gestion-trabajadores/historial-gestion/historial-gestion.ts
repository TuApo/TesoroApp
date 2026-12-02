import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, output, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { Subscription } from 'rxjs';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { ErrorApi, leerErrorApi } from '../../../autorizaciones/utiles/errores';
import { fechaHora } from '../../../autorizaciones/utiles/formato';
import { CampoFecha } from '../../../compartido/campo-fecha/campo-fecha';
import { textoDeError } from '../../../compartido/utiles/errores-de-consulta';
import { rangoInvertido, relojDeBogota } from '../../../compartido/utiles/rangos';
import { EventoGestion, FiltrosHistorialGestion, TrabajadoresApi } from '../../servicios/trabajadores-api';
import { colorAccion, textoAccion } from '../etiquetas';

const ESPERA_TEXTO_MS = 400;

/** `tsr-chip` → tono del chip de la tabla estándar. */
const TONO: Record<string, 'danger' | 'ok' | 'info' | 'neutro' | 'warn'> = {
  rojo: 'danger', verde: 'ok', azul: 'info', gris: 'neutro', ambar: 'warn',
};

/**
 * Historial de gestión: todo lo que se hizo desde la web (bloqueos, desbloqueos, extensiones), de
 * todas las personas o de una, por fechas. Paginado en el servidor; el más reciente primero.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-historial-gestion',
  standalone: true,
  imports: [MatIconModule, CampoFecha, ...TABLA_ESTANDAR],
  templateUrl: './historial-gestion.html',
  styleUrls: [
    '../../../../treasury/styles/tesoreria-comun.css',
    '../../../compartido/estilos/estructura.css',
  ],
})
export class HistorialGestion {

  private readonly api = inject(TrabajadoresApi);

  /** El servidor negó el acceso (403): lo muestra la pantalla, una vez. */
  readonly sinPermiso = output<void>();
  /** Abrir la ficha de la persona de un evento. */
  readonly verPersona = output<string>();

  readonly textoDeError = textoDeError;

  readonly documento = signal('');
  readonly desde = signal('');
  readonly hasta = signal('');
  readonly invertido = computed(() => rangoInvertido(this.desde(), this.hasta()));
  readonly hayFiltros = computed(() => !!(this.documento().trim() || this.desde() || this.hasta()));

  readonly filas = signal<EventoGestion[]>([]);
  readonly total = signal(0);
  readonly pagina = signal(0);
  readonly porPagina = signal(50);
  readonly cargando = signal(false);
  readonly error = signal<ErrorApi | null>(null);

  /** El servidor no ordena el historial (siempre el más reciente primero): nada es ordenable. */
  readonly columnas: ColumnaTabla<EventoGestion>[] = [
    { id: 'en', header: 'Fecha y hora', ordenable: false, tarjeta: 'meta', minAncho: '150px',
      valor: e => relojDeBogota(e.en), formato: e => fechaHora(e.en) || '—', copiaTexto: e => fechaHora(e.en) },
    { id: 'numero_documento', header: 'Cédula', ordenable: false, tarjeta: 'titulo', valor: e => e.numero_documento },
    { id: 'accion', header: 'Qué se hizo', ordenable: false, tarjeta: 'badge', minAncho: '160px', valor: e => textoAccion(e.accion),
      badge: e => ({ texto: textoAccion(e.accion), tono: TONO[colorAccion(e.accion)] ?? 'neutro' }) },
    { id: 'motivo', header: 'Motivo', ordenable: false, tarjeta: 'cuerpo', minAncho: '240px', valor: e => e.motivo ?? '', formato: e => e.motivo || '—' },
    { id: 'por', header: 'Quién', ordenable: false, tarjeta: 'subtitulo', minAncho: '140px',
      valor: e => [e.por, e.por_rol ? `(${e.por_rol})` : ''].filter(Boolean).join(' ') || '—' },
    { id: 'escritorio', header: 'Escritorio en ese momento', ordenable: false, prioridad: 3, tarjeta: 'meta', minAncho: '180px',
      valor: e => textoEscritorio(e) },
    { id: 'lote_id', header: 'En lote', ordenable: false, prioridad: 3, tarjeta: 'meta', valor: e => (e.lote_id ? 'Sí' : 'No') },
  ];

  readonly idFila = (e: EventoGestion) => e.id;

  private consulta: Subscription | null = null;
  private turno = 0;
  private temporizador: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.cargar();
    inject(DestroyRef).onDestroy(() => {
      this.consulta?.unsubscribe();
      if (this.temporizador) clearTimeout(this.temporizador);
    });
  }

  alEscribirDocumento(valor: string): void {
    this.documento.set(valor);
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = setTimeout(() => this.aplicar(), ESPERA_TEXTO_MS);
  }

  buscarYa(evento?: Event): void {
    evento?.preventDefault();
    this.aplicar();
  }

  ponerDesde(dia: string): void {
    this.desde.set(dia);
    this.aplicar();
  }

  ponerHasta(dia: string): void {
    this.hasta.set(dia);
    this.aplicar();
  }

  limpiar(): void {
    this.documento.set('');
    this.desde.set('');
    this.hasta.set('');
    this.aplicar();
  }

  aplicar(): void {
    if (this.temporizador) { clearTimeout(this.temporizador); this.temporizador = null; }
    this.pagina.set(0);
    this.cargar();
  }

  cargar(): void {
    // Un rango al revés no se pide: se avisa en el filtro.
    if (this.invertido()) {
      this.consulta?.unsubscribe();
      this.cargando.set(false);
      return;
    }
    const turno = ++this.turno;
    this.consulta?.unsubscribe();
    const filtros: FiltrosHistorialGestion = {
      documento: this.documento().trim() || null, desde: this.desde() || null, hasta: this.hasta() || null,
    };
    this.cargando.set(true);
    this.error.set(null);
    this.consulta = this.api.historial(filtros, this.pagina(), this.porPagina()).subscribe({
      next: r => {
        if (turno !== this.turno) return;
        this.filas.set(r?.items ?? []);
        this.total.set(Number(r?.total) || 0);
        this.cargando.set(false);
      },
      error: (e: unknown) => {
        if (turno !== this.turno) return;
        const error = leerErrorApi(e, 'No se pudo cargar el historial de gestión. Inténtalo de nuevo.');
        this.filas.set([]);
        this.total.set(0);
        this.cargando.set(false);
        if (error.sinPermiso) this.sinPermiso.emit();
        else this.error.set(error);
      },
    });
  }

  paginar(cambio: { pagina: number; porPagina: number }): void {
    this.pagina.set(cambio.pagina);
    this.porPagina.set(cambio.porPagina);
    this.cargar();
  }

  abrir(e: EventoGestion): void {
    if (e?.numero_documento) this.verPersona.emit(e.numero_documento);
  }
}

/** Cómo estaba la persona en el escritorio cuando se hizo el cambio. */
export function textoEscritorio(e: EventoGestion): string {
  if (e.escritorio_bloqueado === null || e.escritorio_bloqueado === undefined) return '—';
  const partes = [e.escritorio_bloqueado ? 'Bloqueado' : 'Sin bloqueo'];
  if (e.escritorio_bloqueado && e.escritorio_fecha_bloqueo) partes.push(`desde el ${fechaHora(e.escritorio_fecha_bloqueo)}`);
  const texto = partes.join(' ');
  return e.escritorio_observacion ? `${texto} · «${e.escritorio_observacion}»` : texto;
}
