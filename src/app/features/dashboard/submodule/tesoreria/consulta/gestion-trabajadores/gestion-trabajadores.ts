import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { Subscription } from 'rxjs';

import { ColumnaTabla, OrdenTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { ErrorApi, leerErrorApi } from '../../autorizaciones/utiles/errores';
import { descargarBlob, fechaCorta, fechaHora, pesos } from '../../autorizaciones/utiles/formato';
import { SoloAdministra } from '../../compartido/solo-administra/solo-administra';
import { bajarArchivo } from '../../compartido/utiles/descargas';
import { textoDeError } from '../../compartido/utiles/errores-de-consulta';
import { marcaDeArchivo } from '../../compartido/utiles/rangos';
import { HistorialApi } from '../../historial/servicios/historial-api';
import {
  CorteCupo, DetalleTrabajador, FiltroBloqueo, FiltrosTrabajadores, Trabajador, TrabajadoresApi,
} from '../servicios/trabajadores-api';
import { BloqueoMasivo, DatosBloqueoMasivo } from './bloqueo-masivo/bloqueo-masivo';
import { OPCIONES_BLOQUEO, chipBloqueo, filaDesde, textoCupo, textoExtension } from './etiquetas';
import { DatosFichaTrabajador, FichaTrabajador } from './ficha-trabajador/ficha-trabajador';
import { HistorialGestion } from './historial-gestion/historial-gestion';

const ESPERA_TEXTO_MS = 400;

export type PestanaGestion = 'personas' | 'historial';

const PESTANAS: ReadonlyArray<{ id: PestanaGestion; etiqueta: string; icono: string }> = [
  { id: 'personas', etiqueta: 'Trabajadores', icono: 'groups' },
  { id: 'historial', etiqueta: 'Historial de gestión', icono: 'history' },
];

/**
 * Gestión de trabajadores (Consulta, R9): el cupo de todas las personas, bloquear y desbloquear (una a
 * una o en lote pegando cédulas de Excel) y el ajuste manual del cupo de mercado por orden de gerencia.
 *
 * Solo para Nathalia, la señora Heidy, Yeny y ADMIN. Quién puede lo decide el servidor: a los demás
 * responde 403 y aquí se muestra el aviso, sin nombrar roles. El escritorio no ve lo decidido aquí.
 *
 * La lista la filtra, ordena y pagina el servidor (`GET /gestion_tesoreria/v2/trabajadores`). La ficha
 * de cada persona y el lote son diálogos; al cambiar algo, la fila se refresca sin recargar la página.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-gestion-trabajadores',
  standalone: true,
  imports: [MatIconModule, SoloAdministra, HistorialGestion, ...TABLA_ESTANDAR],
  templateUrl: './gestion-trabajadores.html',
  styleUrls: [
    '../../../treasury/styles/tesoreria-comun.css',
    '../../compartido/estilos/estructura.css',
    './gestion-trabajadores.css',
  ],
})
export class GestionTrabajadores {

  private readonly api = inject(TrabajadoresApi);
  private readonly historial = inject(HistorialApi);
  private readonly dialogo = inject(MatDialog);

  readonly pesos = pesos;
  readonly fechaCorta = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly textoDeError = textoDeError;
  readonly chipBloqueo = chipBloqueo;
  readonly textoCupo = textoCupo;
  readonly textoExtension = textoExtension;
  readonly opcionesBloqueo = OPCIONES_BLOQUEO;
  readonly pestanas = PESTANAS;

  readonly pestana = signal<PestanaGestion>('personas');

  // ── Filtros ─────────────────────────────────────────────────────────────────────────────────────
  readonly texto = signal('');
  /** '' todos · 'true' activos · 'false' retirados. */
  readonly estado = signal<'' | 'true' | 'false'>('');
  readonly bloqueo = signal<FiltroBloqueo | ''>('');
  readonly temporal = signal('');
  readonly temporales = signal<string[]>([]);
  /** '' todos · 'true' con deuda · 'false' sin deuda. */
  readonly deuda = signal<'' | 'true' | 'false'>('');
  readonly cupo = signal<'' | 'CERO' | 'CON_CUPO'>('');
  readonly conExtension = signal(false);

  readonly hayFiltros = computed(() => !!(this.texto().trim() || this.estado() || this.bloqueo() || this.temporal()
    || this.deuda() || this.cupo() || this.conExtension()));

  // ── Lista ───────────────────────────────────────────────────────────────────────────────────────
  readonly filas = signal<Trabajador[]>([]);
  readonly total = signal(0);
  readonly pagina = signal(0);
  readonly porPagina = signal(50);
  readonly orden = signal<string | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<ErrorApi | null>(null);
  readonly sinPermiso = signal(false);
  readonly corte = signal<CorteCupo | null>(null);
  /** `null` hasta la primera respuesta. */
  readonly motorUsaDecisionesWeb = signal<boolean | null>(null);
  /** Ya respondió el servidor al menos una vez (para no avisar «sin corte» antes de tiempo). */
  readonly cargadoUnaVez = signal(false);

  /** Filtros de lo que está en pantalla: los que usa el Excel. */
  readonly vigentes = signal<FiltrosTrabajadores>({});

  readonly descargando = signal(false);
  readonly errorDescarga = signal<ErrorApi | null>(null);
  readonly puedeDescargar = computed(() => !this.descargando() && !this.cargando() && this.total() > 0);

  /** El `id` de las columnas ordenables es la clave por la que ordena el servidor. */
  readonly columnas: ColumnaTabla<Trabajador>[] = [
    { id: 'numero_documento', header: 'Cédula', tarjeta: 'subtitulo', valor: r => r.numero_documento },
    { id: 'nombre', header: 'Nombre', tarjeta: 'titulo', minAncho: '200px', valor: r => r.nombre ?? '', formato: r => r.nombre || 'Sin nombre' },
    { id: 'temporal', header: 'Temporal', prioridad: 3, tarjeta: 'meta', valor: r => r.temporal ?? '', formato: r => r.temporal || '—' },
    { id: 'activo', header: 'Estado', ordenable: false, prioridad: 2, tarjeta: 'badge', valor: r => (r.activo ? 'Activo' : 'Retirado'),
      badge: r => ({ texto: r.activo ? 'Activo' : 'Retirado', tono: r.activo ? 'ok' : 'neutro' }) },
    // Ordenar por esta columna es ordenar por la fecha del bloqueo.
    { id: 'fecha_bloqueo', header: 'Bloqueo', tarjeta: 'badge', minAncho: '170px', valor: r => chipBloqueo(r.bloqueo).texto,
      copiaTexto: r => [chipBloqueo(r.bloqueo).texto, r.bloqueo?.nota].filter(Boolean).join(' · ') },
    { id: 'deuda_total', header: 'Debe', align: 'right', tarjeta: 'meta', minAncho: '120px',
      valor: r => r.deuda_total, formato: r => pesos(r.deuda_total), copiaTexto: r => String(r.deuda_total ?? '') },
    { id: 'cupo_mercado', header: 'Cupo mercado', align: 'right', tarjeta: 'meta', minAncho: '140px',
      valor: r => r.cupo?.mercado?.cupo ?? null,
      formato: r => [textoCupo(r.cupo?.mercado), textoExtension(r.extension_vigente)].filter(Boolean).join(' '),
      copiaTexto: r => String(r.cupo?.mercado?.cupo ?? '') },
    { id: 'cupo_prestamo', header: 'Cupo préstamo', align: 'right', prioridad: 2, tarjeta: 'meta', minAncho: '130px',
      valor: r => r.cupo?.prestamo?.cupo ?? null, formato: r => textoCupo(r.cupo?.prestamo),
      copiaTexto: r => String(r.cupo?.prestamo?.cupo ?? '') },
  ];

  readonly idFila = (r: Trabajador) => r.numero_documento;
  /** Los retirados se ven atenuados. Las clases son de la tabla (el CSS de la pantalla no llega a sus filas). */
  readonly claseFila = (r: Trabajador) => (r.activo ? '' : 'te-fila--atenuada');

  private consulta: Subscription | null = null;
  private turno = 0;
  private temporizador: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.historial.opcionesDeFiltro().subscribe({
      next: o => this.temporales.set(o?.temporales ?? []),
      error: () => this.temporales.set([]),
    });
    this.cargar();
    inject(DestroyRef).onDestroy(() => {
      this.consulta?.unsubscribe();
      if (this.temporizador) clearTimeout(this.temporizador);
    });
  }

  // ── Pestañas ────────────────────────────────────────────────────────────────────────────────────

  abrirPestana(p: PestanaGestion): void {
    this.pestana.set(p);
  }

  /** Flechas izquierda/derecha entre pestañas, como en cualquier barra de pestañas. */
  alTeclearPestanas(evento: KeyboardEvent): void {
    if (evento.key !== 'ArrowRight' && evento.key !== 'ArrowLeft') return;
    const actual = PESTANAS.findIndex(p => p.id === this.pestana());
    const paso = evento.key === 'ArrowRight' ? 1 : -1;
    const destino = PESTANAS[(actual + paso + PESTANAS.length) % PESTANAS.length];
    this.pestana.set(destino.id);
    evento.preventDefault();
    (evento.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>(`#gt-pestana-${destino.id}`)?.focus();
  }

  // ── Filtros ─────────────────────────────────────────────────────────────────────────────────────

  alEscribirTexto(valor: string): void {
    this.texto.set(valor);
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = setTimeout(() => this.aplicar(), ESPERA_TEXTO_MS);
  }

  buscarYa(evento?: Event): void {
    evento?.preventDefault();
    this.aplicar();
  }

  ponerEstado(valor: string): void {
    this.estado.set(valor === 'true' || valor === 'false' ? valor : '');
    this.aplicar();
  }

  ponerBloqueo(valor: string): void {
    this.bloqueo.set((OPCIONES_BLOQUEO.find(o => o.valor === valor)?.valor ?? '') as FiltroBloqueo | '');
    this.aplicar();
  }

  ponerTemporal(valor: string): void {
    this.temporal.set(valor);
    this.aplicar();
  }

  ponerDeuda(valor: string): void {
    this.deuda.set(valor === 'true' || valor === 'false' ? valor : '');
    this.aplicar();
  }

  ponerCupo(valor: string): void {
    this.cupo.set(valor === 'CERO' || valor === 'CON_CUPO' ? valor : '');
    this.aplicar();
  }

  ponerConExtension(valor: boolean): void {
    this.conExtension.set(valor);
    this.aplicar();
  }

  limpiar(): void {
    this.texto.set('');
    this.estado.set('');
    this.bloqueo.set('');
    this.temporal.set('');
    this.deuda.set('');
    this.cupo.set('');
    this.conExtension.set(false);
    this.aplicar();
  }

  aplicar(): void {
    if (this.temporizador) { clearTimeout(this.temporizador); this.temporizador = null; }
    this.pagina.set(0);
    this.cargar();
  }

  private filtrosActuales(): FiltrosTrabajadores {
    const booleano = (v: '' | 'true' | 'false') => (v === '' ? null : v === 'true');
    return {
      q: this.texto().trim() || null,
      activo: booleano(this.estado()),
      bloqueo: this.bloqueo() || null,
      temporal: this.temporal() || null,
      con_deuda: booleano(this.deuda()),
      cupo: this.cupo() || null,
      con_extension: this.conExtension() || null,
    };
  }

  // ── Lista ───────────────────────────────────────────────────────────────────────────────────────

  cargar(): void {
    const turno = ++this.turno;
    this.consulta?.unsubscribe();
    const filtros = this.filtrosActuales();
    const orden = this.orden();
    this.cargando.set(true);
    this.error.set(null);
    this.consulta = this.api.listar(filtros, this.pagina(), this.porPagina(), orden).subscribe({
      next: r => {
        if (turno !== this.turno) return;
        this.vigentes.set(filtros);
        this.filas.set(r?.items ?? []);
        this.total.set(Number(r?.total) || 0);
        this.corte.set(r?.corte ?? null);
        this.motorUsaDecisionesWeb.set(typeof r?.motor_usa_decisiones_web === 'boolean' ? r.motor_usa_decisiones_web : null);
        this.cargadoUnaVez.set(true);
        this.cargando.set(false);
      },
      error: (e: unknown) => {
        if (turno !== this.turno) return;
        const error = leerErrorApi(e, 'No se pudo cargar la lista de trabajadores. Inténtalo de nuevo.');
        // El servidor no ordena por esa columna: se vuelve al orden por defecto, una vez.
        if (error.codigo === 'ORDEN_INVALIDO' && orden) {
          this.orden.set(null);
          this.cargar();
          return;
        }
        this.filas.set([]);
        this.total.set(0);
        this.cargando.set(false);
        if (error.sinPermiso) this.sinPermiso.set(true);
        else this.error.set(error);
      },
    });
  }

  paginar(cambio: { pagina: number; porPagina: number }): void {
    this.pagina.set(cambio.pagina);
    this.porPagina.set(cambio.porPagina);
    this.cargar();
  }

  ordenar(orden: OrdenTabla | null): void {
    this.orden.set(orden ? `${orden.columna},${orden.direccion}` : null);
    this.pagina.set(0);
    this.cargar();
  }

  async descargarExcel(): Promise<void> {
    if (!this.puedeDescargar()) return;
    this.descargando.set(true);
    this.errorDescarga.set(null);
    const error = await bajarArchivo(
      this.api.excel(this.vigentes()), `gestion_trabajadores_${marcaDeArchivo()}.xlsx`,
      (a, n) => this.guardarArchivo(a, n), 'No se pudo descargar el Excel. Inténtalo de nuevo.');
    this.descargando.set(false);
    this.errorDescarga.set(error);
  }

  /** Envoltura de la descarga del navegador (se espía en las pruebas). */
  guardarArchivo(archivo: Blob, nombre: string): void {
    descargarBlob(archivo, nombre);
  }

  // ── Ficha y lote ────────────────────────────────────────────────────────────────────────────────

  /** Abre la ficha de la persona (botón «Ver / gestionar», doble clic o tarjeta). */
  abrir(fila: Trabajador): void {
    this.abrirPorDocumento(fila.numero_documento, fila);
  }

  abrirPorDocumento(documento: string, fila: Trabajador | null = null): void {
    if (!documento) return;
    const conocida = fila ?? this.filas().find(f => f.numero_documento === documento) ?? null;
    this.dialogo.open<FichaTrabajador, DatosFichaTrabajador>(FichaTrabajador, {
      data: { documento, fila: conocida, alCambiar: p => this.refrescarFila(p) },
      width: '880px',
      maxWidth: '96vw',
      maxHeight: '94vh',
      autoFocus: 'dialog',
    });
  }

  /** La persona cambió en la ficha: su fila se actualiza sin recargar la página (si está a la vista). */
  refrescarFila(p: Trabajador | DetalleTrabajador): void {
    if (!p?.numero_documento) return;
    this.filas.update(filas => filas.map(f => (f.numero_documento === p.numero_documento ? filaDesde(p, f) : f)));
    if (typeof (p as DetalleTrabajador).motor_usa_decisiones_web === 'boolean') {
      this.motorUsaDecisionesWeb.set((p as DetalleTrabajador).motor_usa_decisiones_web);
    }
  }

  abrirLote(): void {
    const ref = this.dialogo.open<BloqueoMasivo, DatosBloqueoMasivo, boolean>(BloqueoMasivo, {
      data: { motorUsaDecisionesWeb: this.motorUsaDecisionesWeb() },
      width: '760px',
      maxWidth: '96vw',
      maxHeight: '94vh',
      autoFocus: 'dialog',
    });
    ref.afterClosed().subscribe(aplicado => {
      if (aplicado) this.cargar();
    });
  }
}
