import { ChangeDetectionStrategy, Component, DestroyRef, HostListener, OnInit, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { Subscription, firstValueFrom } from 'rxjs';

import { ThemeService } from '@/app/core/services/theme.service';
import { ColumnaTabla, OrdenTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { etiquetaSede, etiquetaTipo } from '../../autorizaciones/utiles/etiquetas';
import { ErrorApi, leerErrorApi, leerErrorApiDeDescarga } from '../../autorizaciones/utiles/errores';
import { conMiles, descargarBlob, fechaHora, pesos } from '../../autorizaciones/utiles/formato';
import {
  FiltrosSinEjecutar, FilaSinEjecutar, InformeSinEjecutar, InformesApi, PlazoSinEjecutar,
} from '../../compartido/servicios/informes-api';
import { textoDeError } from '../../compartido/utiles/errores-de-consulta';
import { esDia, marcaDeArchivo, rangoInvertido, relojDeBogota } from '../../compartido/utiles/rangos';
import { embellecerExcel } from '../../historial/excel-bonito';
import { HistorialApi, OpcionesFiltroHistorial } from '../../historial/servicios/historial-api';
import { SeleccionGrafica, TarjetaGrafica } from '../componentes/tarjeta-grafica/tarjeta-grafica';
import { GRAFICA_VACIA, Grafica, TemaGrafica, graficaSinEjecutar, renglonesPorCajera, renglonesPorPunto } from '../graficas';
import { CampoFecha } from '../../compartido/campo-fecha/campo-fecha';
import { PartesPlazo, filaPuedeVencer, filaVencida, partesDelResumen, textoPlazo } from './plazos';

const PLAZOS: ReadonlyArray<{ id: PlazoSinEjecutar; etiqueta: string }> = [
  { id: 'TODAS', etiqueta: 'Todas' },
  { id: 'VENCIDAS', etiqueta: 'Vencidas' },
  { id: 'VIGENTES', etiqueta: 'Vigentes' },
];

/**
 * Bonos autorizados que nadie marcó como ejecutados (pedido de Nathalia, 12-nov): los bonos vencen a
 * los N días (`AUTORIZACION_DIAS_VIGENCIA`, se cambia en Condiciones de topes) y el problema es que la
 * cajera entrega y no marca. Aquí se ve por cajera (quien autorizó), por punto y por antigüedad, con el
 * detalle y el Excel. Todo lo calcula el servidor (`GET /v2/informes/sin-ejecutar`); es para quien
 * administra tesorería (a los demás el servidor responde 403 y la vista lo explica).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-sin-ejecutar',
  standalone: true,
  imports: [CampoFecha, RouterLink, MatIconModule, TarjetaGrafica, ...TABLA_ESTANDAR],
  templateUrl: './sin-ejecutar.html',
  styleUrls: [
    '../../../treasury/styles/tesoreria-comun.css',
    '../../compartido/estilos/estructura.css',
    './sin-ejecutar.css',
  ],
})
export class SinEjecutarTesoreria implements OnInit {

  private readonly api = inject(InformesApi);
  private readonly historial = inject(HistorialApi);
  private readonly tema = inject(ThemeService);

  /** Plazo con el que abre (p. ej. `VENCIDAS` cuando se llega desde la alerta de Inicio). */
  readonly plazoInicial = input<PlazoSinEjecutar | null>(null);

  readonly pesos = pesos;
  readonly conMiles = conMiles;
  readonly fechaHora = fechaHora;
  readonly textoDeError = textoDeError;
  readonly etiquetaSede = etiquetaSede;
  readonly plazos = PLAZOS;

  // ── Filtros ───────────────────────────────────────────────────────────────────────────────────
  readonly plazo = signal<PlazoSinEjecutar>('TODAS');
  readonly desde = signal('');
  readonly hasta = signal('');
  readonly cajera = signal('');
  readonly punto = signal('');
  readonly documento = signal('');
  readonly opciones = signal<OpcionesFiltroHistorial | null>(null);

  readonly errorRango = computed(() =>
    rangoInvertido(this.desde(), this.hasta()) ? 'La fecha «desde» no puede ser posterior a «hasta».' : null);

  // ── Resultado ─────────────────────────────────────────────────────────────────────────────────
  readonly informe = signal<InformeSinEjecutar | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<ErrorApi | null>(null);
  readonly pagina = signal(0);
  readonly porPagina = signal(50);
  private orden: OrdenTabla | null = null;
  /** Los filtros de lo que está en pantalla (los usa el Excel). */
  private vigentes: FiltrosSinEjecutar = {};

  readonly descargando = signal(false);
  readonly errorDescarga = signal<ErrorApi | null>(null);

  readonly angosto = signal(typeof window !== 'undefined' && window.innerWidth < 600);

  @HostListener('window:resize')
  alRedimensionar(): void {
    const angosto = window.innerWidth < 600;
    if (angosto !== this.angosto()) this.angosto.set(angosto);
  }

  private readonly temaGrafica = computed<TemaGrafica>(() => ({ oscuro: this.tema.esOscuro(), angosto: this.angosto() }));

  readonly porCajera = computed<Grafica>(() => {
    const i = this.informe();
    return i ? graficaSinEjecutar(renglonesPorCajera(i.por_autorizador, i.vencimiento_activo), 'Cajera (autorizó)', this.temaGrafica()) : GRAFICA_VACIA;
  });

  readonly porPunto = computed<Grafica>(() => {
    const i = this.informe();
    return i ? graficaSinEjecutar(renglonesPorPunto(i.por_sede, i.vencimiento_activo), 'Punto', this.temaGrafica()) : GRAFICA_VACIA;
  });

  /** Vigentes · fuera de plazo (no vencen) · vencidas de verdad: suman el total (L-T-F11corte). */
  readonly partes = computed<PartesPlazo | null>(() => {
    const i = this.informe();
    return i ? partesDelResumen(i.resumen, i.vencimiento_activo) : null;
  });

  readonly sinPermiso = computed(() => this.error()?.sinPermiso === true);

  readonly columnas: ColumnaTabla<FilaSinEjecutar>[] = [
    { id: 'codigo_autorizacion', header: 'Código', tarjeta: 'subtitulo', valor: f => f.codigo_autorizacion ?? '', formato: f => f.codigo_autorizacion || '—' },
    { id: 'numero_documento', header: 'Cédula', tarjeta: 'meta', valor: f => f.numero_documento },
    { id: 'nombre', header: 'Nombre', tarjeta: 'titulo', minAncho: '180px', valor: f => f.nombre ?? '', formato: f => f.nombre || 'Sin nombre' },
    { id: 'autorizado_en', header: 'Autorizado', tarjeta: 'meta', minAncho: '140px',
      valor: f => relojDeBogota(f.autorizado_en), formato: f => fechaHora(f.autorizado_en) || '—', copiaTexto: f => fechaHora(f.autorizado_en) },
    { id: 'autorizado_por', header: 'Cajera (autorizó)', tarjeta: 'meta', valor: f => f.autorizado_por ?? '', formato: f => f.autorizado_por || '—' },
    { id: 'sede', header: 'Punto', tarjeta: 'meta', valor: f => etiquetaSede(f.sede), formato: f => etiquetaSede(f.sede) || '—' },
    { id: 'tipo_operacion', header: 'Concepto', tarjeta: 'meta', prioridad: 3, valor: f => etiquetaTipo(f.tipo_operacion) },
    { id: 'monto', header: 'Valor', align: 'right', tarjeta: 'meta', valor: f => f.monto, formato: f => pesos(f.monto), copiaTexto: f => String(f.monto ?? '') },
    { id: 'cuotas', header: 'Cuotas', align: 'center', prioridad: 3, tarjeta: 'meta', valor: f => f.cuotas ?? '', formato: f => (f.cuotas ? String(f.cuotas) : '—') },
    { id: 'dias', header: 'Días', align: 'center', tarjeta: 'meta', valor: f => f.dias, formato: f => conMiles(f.dias) || '0' },
    { id: 'vencida', header: 'Plazo', align: 'center', tarjeta: 'badge', ordenable: false,
      valor: f => this.textoPlazo(f), badge: f => ({ texto: this.textoPlazo(f), tono: this.tonoPlazo(f) }) },
    { id: 'observacion', header: 'Observación', ordenable: false, prioridad: 3, tarjeta: 'meta', minAncho: '180px', valor: f => f.observacion ?? '' },
  ];

  readonly idFila = (f: FilaSinEjecutar) => f.id;
  readonly claseFila = (f: FilaSinEjecutar) => (filaVencida(f, this.vencimientoActivo()) ? 'te-fila--alerta' : '');

  private consulta: Subscription | null = null;
  private turno = 0;

  constructor() {
    this.historial.opcionesDeFiltro().subscribe({ next: o => this.opciones.set(o ?? null), error: () => this.opciones.set(null) });
    inject(DestroyRef).onDestroy(() => this.consulta?.unsubscribe());
  }

  /** Primera carga, con el plazo con el que se abrió la vista (la entrada ya está puesta). */
  ngOnInit(): void {
    const inicial = this.plazoInicial();
    if (inicial) this.plazo.set(inicial);
    this.cargar();
  }

  // ── Filtros ───────────────────────────────────────────────────────────────────────────────────

  ponerPlazo(p: PlazoSinEjecutar): void { this.plazo.set(p); this.aplicar(); }
  ponerDesde(v: string): void { this.desde.set(v); this.aplicar(); }
  ponerHasta(v: string): void { this.hasta.set(v); this.aplicar(); }
  ponerCajera(v: string): void { this.cajera.set(v); this.aplicar(); }
  ponerPunto(v: string): void { this.punto.set(v); this.aplicar(); }

  ponerDocumento(v: string): void {
    this.documento.set(v.replace(/\D/g, ''));
    this.aplicar();
  }

  /** Tocar una barra de la gráfica filtra por esa cajera o ese punto. */
  filtrarCajera(s: SeleccionGrafica): void { this.ponerCajera(s.clave); }
  filtrarPunto(s: SeleccionGrafica): void { this.ponerPunto(s.clave); }

  limpiar(): void {
    this.plazo.set('TODAS');
    this.desde.set('');
    this.hasta.set('');
    this.cajera.set('');
    this.punto.set('');
    this.documento.set('');
    this.aplicar();
  }

  readonly filtrosPuestos = computed(() =>
    [this.desde(), this.hasta(), this.cajera(), this.punto(), this.documento()].filter(Boolean).length + (this.plazo() !== 'TODAS' ? 1 : 0));

  aplicar(): void {
    this.pagina.set(0);
    this.cargar();
  }

  // ── Consulta ──────────────────────────────────────────────────────────────────────────────────

  cargar(): void {
    if (this.errorRango()) return;
    const turno = ++this.turno;
    this.consulta?.unsubscribe();
    const filtros = this.filtros();
    this.cargando.set(true);
    this.error.set(null);
    const orden = this.orden ? `${this.orden.columna},${this.orden.direccion}` : 'dias,desc';
    this.consulta = this.api.sinEjecutar(filtros, this.pagina(), this.porPagina(), orden).subscribe({
      next: r => {
        if (turno !== this.turno) return;
        this.cargando.set(false);
        if (!r?.resumen) {
          this.informe.set(null);
          this.error.set(leerErrorApi(null, 'El servidor respondió sin el informe. Inténtalo de nuevo.'));
          return;
        }
        this.vigentes = filtros;
        this.informe.set(r);
      },
      error: (e: unknown) => {
        if (turno !== this.turno) return;
        this.cargando.set(false);
        this.informe.set(null);
        this.error.set(leerErrorApi(e, 'No se pudo cargar el informe de bonos sin ejecutar.'));
      },
    });
  }

  paginar(c: { pagina: number; porPagina: number }): void {
    this.pagina.set(c.pagina);
    this.porPagina.set(c.porPagina);
    this.cargar();
  }

  ordenar(o: OrdenTabla | null): void {
    this.orden = o;
    this.pagina.set(0);
    this.cargar();
  }

  async descargarExcel(): Promise<void> {
    if (this.descargando() || !this.informe()) return;
    this.descargando.set(true);
    this.errorDescarga.set(null);
    try {
      const libro = await firstValueFrom(this.api.sinEjecutarExcel(this.vigentes));
      if (!libro || libro.size === 0) throw new Error('El archivo llegó vacío.');
      this.guardarArchivo(await embellecerExcel(libro), `bonos_sin_ejecutar_${marcaDeArchivo()}.xlsx`);
    } catch (e) {
      this.errorDescarga.set(await leerErrorApiDeDescarga(e, 'No se pudo descargar el Excel. Inténtalo de nuevo.'));
    } finally {
      this.descargando.set(false);
    }
  }

  /** Envoltura de la descarga del navegador (se espía en las pruebas). */
  guardarArchivo(libro: Blob, nombre: string): void {
    descargarBlob(libro, nombre);
  }

  // ── Textos ────────────────────────────────────────────────────────────────────────────────────

  /** «Vencida» solo si venció de verdad; «No vence» si no puede vencer (F11 apagado o de antes de su corte). */
  textoPlazo(f: FilaSinEjecutar): string {
    return textoPlazo(f, this.vencimientoActivo());
  }

  private tonoPlazo(f: FilaSinEjecutar): 'danger' | 'warn' | 'info' {
    const activo = this.vencimientoActivo();
    if (filaVencida(f, activo)) return 'danger';
    return filaPuedeVencer(f, activo) && (f.dias_para_vencer ?? 99) <= 1 ? 'warn' : 'info';
  }

  private vencimientoActivo(): boolean {
    return this.informe()?.vencimiento_activo === true;
  }

  notaFueraDePlazo(n: number, plazoDias: number): string {
    return n === 1
      ? `1 bono de más de ${plazoDias} días que no vence: sigue restando cupo`
      : `${this.bonos(n)} de más de ${plazoDias} días que no vencen: siguen restando cupo`;
  }

  notaVencidas(n: number): string {
    return n === 1 ? '1 bono que ya no resta cupo' : `${this.bonos(n)} que ya no restan cupo`;
  }

  bonos(n: number | null | undefined): string {
    const c = Number(n) || 0;
    return c === 1 ? '1 bono' : `${conMiles(c) || '0'} bonos`;
  }

  private filtros(): FiltrosSinEjecutar {
    return {
      desde: esDia(this.desde()) ? this.desde() : null,
      hasta: esDia(this.hasta()) ? this.hasta() : null,
      autorizado_por: this.cajera() || null,
      sede: this.punto() || null,
      documento: this.documento() || null,
      plazo: this.plazo() !== 'TODAS' ? this.plazo() : null,
    };
  }
}
