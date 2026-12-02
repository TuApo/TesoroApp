import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, inject, signal, viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { Subscription, catchError, concatMap, firstValueFrom, from, map, of, switchMap, takeWhile, timer } from 'rxjs';

import { BadgeCelda, ColumnaTabla, PieTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { ErrorApi, leerErrorApi, leerErrorApiDeDescarga } from '../../../autorizaciones/utiles/errores';
import { descargarBlob, fechaCorta, pesos } from '../../../autorizaciones/utiles/formato';
import { LetreroModoPrueba } from '../../../modo-prueba/letrero-modo-prueba';
import {
  ESPERA_CONSULTA_MS, MAXIMO_CORRIDA, MAXIMO_FALLOS_CONSULTA, TAMANO_LOTE_RESPALDO, cedulasDeMatriz, leerListaCedulas,
  letraColumna, partirEnLotes,
} from './lista-cedulas';
import {
  AporteLote, FILTROS_VERIFICACION, FilaVerificacion, FiltroVerificacion, RespuestaLote, RespuestaVerificacion,
  ResumenVerificacion, contarFiltros, conError, esFalloQueDetiene, esLoteQueNoExiste, esServidorViejo, etiquetaEstado,
  etiquetaFuente, etiquetaOrigen, etiquetaTipo, excelEnNavegador, filaConError, filtrarFilas, leerFilaVerificacion,
  leerResumen, nombreExcelVerificacion, resumenDeFilas, sumarResumenes, tieneDiferencia,
} from './verificacion';
import { VerificadorDeudaApi } from './verificador-api';

/** Una llamada del modo de respaldo: su posición en la corrida y sus cédulas. */
interface Trabajo {
  indice: number;
  cedulas: string[];
}

/** Cómo corre la verificación: lote en segundo plano (lo normal) o respaldo síncrono de a 5 (servidor viejo). */
export type ModoVerificacion = 'lotes' | 'respaldo';

export interface AvisoVerificador {
  tono: 'info' | 'aviso' | 'critica';
  titulo: string;
  detalle?: string;
  icono?: string;
  /** Botón dentro del aviso: seguir preguntando el avance, o volver a verificar la lista. */
  accion?: 'seguir' | 'reverificar';
}

/** Filas de un Excel que se leen como máximo (un libro con formato en columnas enteras puede declarar 1 048 576). */
const MAXIMO_FILAS_EXCEL = MAXIMO_CORRIDA * 5;

export const TEXTO_SERVIDOR_VIEJO = 'La verificación por lista se activa con la próxima actualización del servidor.';
export const TEXTO_LOTE_PERDIDO = 'El servidor ya no tiene esta verificación (se pierde si se reinicia): vuelve a verificar.';
const NOTA_EXCEL_NAVEGADOR = 'se armó en el navegador con las filas que ves en pantalla.';

/**
 * «Verificar lista de cédulas» (R4-T2, reunión del 27-nov; contrato r4-motor §2 y su cambio del 30-nov). Tesorería pega
 * o carga la lista de cédulas de prueba y ve, por cédula, si la deuda del Bono mercado cuadra: último desprendible
 * (periodo, fecha de generación, saldo), lo sacado después con su detalle, la deuda calculada, el tope, el cupo, la
 * deuda del escritorio y la diferencia con su explicación. Descarga a Excel. Solo lee.
 *
 * Cómo corre (hasta 1.000 cédulas): el servidor verifica en SEGUNDO PLANO (`POST /verificar/lotes` responde 202 con el
 * id) y la pantalla pregunta el avance cada 2 s con las filas que ya tiene (`?desde=N`), hasta que el lote termina, se
 * cancela o falla. Así ninguna llamada pasa de 3 s: en el gateway todo `/gestion_tesoreria/**` comparte un circuito que
 * se abriría con llamadas lentas y dejaría sin servicio a Tesorería y Nómina. Si el servidor todavía no tiene los
 * lotes (404/405) se usa el `POST /verificar` síncrono de a 5 cédulas; si tampoco lo tiene, lo dice sin romper nada.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-verificador-deuda',
  standalone: true,
  imports: [MatIconModule, LetreroModoPrueba, ...TABLA_ESTANDAR],
  templateUrl: './verificador-deuda.html',
  styleUrls: [
    '../../../../treasury/styles/tesoreria-comun.css',
    '../../../compartido/estilos/estructura.css',
    './verificador-deuda.css',
  ],
})
export class VerificadorDeuda {

  private readonly api = inject(VerificadorDeudaApi);

  readonly maximo = MAXIMO_CORRIDA;
  readonly tamanoRespaldo = TAMANO_LOTE_RESPALDO;
  readonly filtros = FILTROS_VERIFICACION;
  readonly pesos = pesos;
  readonly etiquetaTipo = etiquetaTipo;
  readonly etiquetaOrigen = etiquetaOrigen;
  readonly fechaCorta = fechaCorta;
  /** Espera entre consultas del avance (las pruebas la bajan a 0). */
  esperaMs = ESPERA_CONSULTA_MS;

  // ── La lista ──────────────────────────────────────────────────────────────────────────────────
  readonly texto = signal('');
  readonly lista = computed(() => leerListaCedulas(this.texto()));
  readonly excedeMaximo = computed(() => this.lista().validas.length > MAXIMO_CORRIDA);

  // ── El archivo ────────────────────────────────────────────────────────────────────────────────
  readonly leyendoArchivo = signal(false);
  readonly notaArchivo = signal<string | null>(null);
  readonly falloArchivo = signal<string | null>(null);
  private turnoArchivo = 0;

  // ── La corrida ────────────────────────────────────────────────────────────────────────────────
  readonly corriendo = signal(false);
  readonly modo = signal<ModoVerificacion | null>(null);
  readonly cedulasTotal = signal(0);
  readonly cedulasHechas = signal(0);
  readonly aviso = signal<AvisoVerificador | null>(null);
  // Lote en segundo plano.
  readonly loteId = signal<string | null>(null);
  readonly filasLote = signal<FilaVerificacion[]>([]);
  readonly resumenLote = signal<ResumenVerificacion | null>(null);
  readonly cancelando = signal(false);
  /** Se dejó de preguntar el avance por fallos seguidos (el lote sigue en el servidor). */
  readonly interrumpida = signal(false);
  private inicio: Subscription | null = null;
  private sondeo: Subscription | null = null;
  private fallosSeguidos = 0;
  // Respaldo síncrono.
  readonly aportes = signal<AporteLote[]>([]);
  readonly lotesTotal = signal(0);
  readonly lotesHechos = signal(0);
  private corrida: Subscription | null = null;

  readonly puedeVerificar = computed(() =>
    !this.corriendo() && !this.leyendoArchivo() && this.lista().validas.length > 0 && !this.excedeMaximo());
  readonly porcentaje = computed(() => {
    const total = this.cedulasTotal();
    return total ? Math.min(100, Math.round((this.cedulasHechas() / total) * 100)) : 0;
  });

  readonly filas = computed(() => (this.modo() === 'lotes'
    ? this.filasLote()
    : this.aportes().filter(Boolean).flatMap(a => a.filas)));
  readonly resumen = computed(() => (this.modo() === 'lotes'
    ? this.resumenLote() ?? resumenDeFilas(this.filasLote())
    : sumarResumenes(this.aportes())));
  readonly conteos = computed(() => contarFiltros(this.filas()));
  readonly filtro = signal<FiltroVerificacion>('todas');
  readonly filasVisibles = computed(() => filtrarFilas(this.filas(), this.filtro()));
  /** Cédulas con error de llamada en el respaldo (se pueden reintentar). En el lote, cada fila trae su error. */
  readonly cedulasFallidas = computed(() => this.aportes().filter(a => a?.fallo).reduce((n, a) => n + a.cedulas.length, 0));
  /** Sumas de la corrida (todas las filas, no solo las filtradas). */
  readonly totales = computed(() => {
    let deuda = 0; let escritorio = 0; let diferencia = 0;
    for (const f of this.filas()) {
      deuda += f.deuda ?? 0;
      escritorio += f.deuda_escritorio ?? 0;
      diferencia += f.diferencia ?? 0;
    }
    return { deuda, escritorio, diferencia };
  });

  // ── El Excel ──────────────────────────────────────────────────────────────────────────────────
  readonly descargando = signal(false);
  readonly notaExcel = signal<string | null>(null);
  readonly errorExcel = signal<string | null>(null);

  // ── La tabla ──────────────────────────────────────────────────────────────────────────────────
  // A la vista, solo lo que se compara de un vistazo (cabe a 1366 px sin desplazar de lado); lo demás (generado,
  // pendientes, fuente, tope, deuda del escritorio, explicación y lo sacado después fila por fila) va en el detalle
  // de la fila, que se despliega debajo de la tabla al tocar el nombre (como «Ver detalle» en Retirados con saldo).
  readonly idFila = (f: FilaVerificacion, i: number) => `${f.cedula}-${i}`;
  readonly claseFila = (f: FilaVerificacion) =>
    (f === this.filaAbierta() ? 'te-fila--destacada'
      : conError(f) ? 'te-fila--peligro' : tieneDiferencia(f) ? 'te-fila--alerta' : '');
  readonly pie: PieTabla<FilaVerificacion> = filas => ({
    nombre: `${filas.length} ${filas.length === 1 ? 'cédula' : 'cédulas'}`,
    deuda: pesos(suma(filas, f => f.deuda)),
    diferencia: pesos(suma(filas, f => f.diferencia)),
  });

  readonly columnas: ColumnaTabla<FilaVerificacion>[] = [
    { id: 'cedula', header: 'Cédula', tarjeta: 'subtitulo', valor: f => f.cedula },
    { id: 'nombre', header: 'Nombre', tarjeta: 'titulo', minAncho: '140px', interactiva: true, valor: f => nombreVisible(f) },
    { id: 'periodo', header: 'Periodo', tarjeta: 'cuerpo',
      valor: f => f.periodo ?? etiquetaEstado(f.estado_desprendible),
      formato: f => f.periodo || etiquetaEstado(f.estado_desprendible) || '—' },
    columnaPesos('saldo_desprendible', 'Saldo del desprendible', f => f.saldo_desprendible),
    columnaPesos('sacado', 'Sacado después', f => f.total_posteriores),
    columnaPesos('deuda', 'Deuda calculada', f => f.deuda),
    columnaPesos('cupo', 'Cupo', f => f.cupo),
    { id: 'diferencia', header: 'Diferencia', align: 'right', tarjeta: 'badge',
      valor: f => f.diferencia,
      copiaTexto: f => (f.diferencia === null ? '' : String(f.diferencia)),
      badge: f => badgeDiferencia(f) },
  ];

  // ── El detalle de la fila ─────────────────────────────────────────────────────────────────────
  readonly filaAbierta = signal<FilaVerificacion | null>(null);
  readonly posicionAbierta = computed(() => {
    const f = this.filaAbierta();
    return f ? this.filasVisibles().indexOf(f) : -1;
  });
  readonly badgeDiferencia = badgeDiferencia;
  readonly etiquetaFuente = etiquetaFuente;
  readonly etiquetaEstado = etiquetaEstado;
  readonly tieneDiferencia = tieneDiferencia;
  private readonly injector = inject(Injector);
  private readonly panelDetalle = viewChild<ElementRef<HTMLElement>>('panelDetalle');

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      // Si se sale de la pantalla con un lote en curso, se cancela: el servidor verifica de a una cédula para todos.
      const id = this.loteId();
      if (this.corriendo() && this.modo() === 'lotes' && id && !this.cancelando()) {
        this.api.cancelarLote(id).subscribe({ error: () => { /* el servidor lo olvida solo */ } });
      }
      this.detenerTodo();
    });
  }

  // ── Lista ─────────────────────────────────────────────────────────────────────────────────────

  ponerTexto(valor: string): void {
    this.texto.set(valor ?? '');
    this.notaArchivo.set(null);
    this.falloArchivo.set(null);
  }

  limpiarLista(): void {
    if (this.corriendo()) return;
    this.turnoArchivo++;
    this.texto.set('');
    this.notaArchivo.set(null);
    this.falloArchivo.set(null);
    this.leyendoArchivo.set(false);
  }

  /** «Cargar Excel»: la columna con cédulas de la primera hoja reemplaza lo que haya en el área. */
  async elegirArchivo(evento: Event): Promise<void> {
    const entrada = evento.target as HTMLInputElement;
    const archivo = entrada.files?.[0] ?? null;
    // Se suelta el valor: volver a elegir el MISMO archivo (ya corregido) debe disparar el cambio.
    entrada.value = '';
    if (!archivo || this.corriendo()) return;
    const turno = ++this.turnoArchivo;
    this.notaArchivo.set(null);
    this.falloArchivo.set(null);
    this.leyendoArchivo.set(true);
    try {
      const hoja = await this.leerHoja(archivo);
      if (turno !== this.turnoArchivo) return;
      const { valores, columna } = cedulasDeMatriz(hoja.matriz);
      if (columna < 0 || !valores.length) {
        this.falloArchivo.set(`La primera hoja de «${archivo.name}» no trae cédulas. Déjalas en la primera columna de la primera hoja.`);
        return;
      }
      this.texto.set(valores.join('\n'));
      const otras = hoja.hojas > 1 ? ' Solo se lee la primera hoja.' : '';
      this.notaArchivo.set(`Se leyeron ${valores.length} ${valores.length === 1 ? 'valor' : 'valores'} de «${archivo.name}» `
        + `(hoja «${hoja.nombre}», columna ${letraColumna(columna)}).${otras}`);
    } catch {
      if (turno !== this.turnoArchivo) return;
      this.falloArchivo.set('No se pudo leer el archivo. Debe ser un Excel (.xlsx o .xls) o un .csv.');
    } finally {
      if (turno === this.turnoArchivo) this.leyendoArchivo.set(false);
    }
  }

  /** La primera hoja con los valores crudos de cada celda. `xlsx` solo se carga cuando alguien sube un archivo. */
  async leerHoja(archivo: File): Promise<{ nombre: string; hojas: number; matriz: unknown[][] }> {
    const XLSX: any = await import('xlsx');
    const libro = XLSX.read(await archivo.arrayBuffer(), { type: 'array', cellDates: false });
    const nombres: string[] = libro.SheetNames ?? [];
    const nombre = nombres[0] ?? '';
    const hoja = nombre ? libro.Sheets[nombre] : null;
    if (!hoja || !hoja['!ref']) return { nombre, hojas: nombres.length, matriz: [] };
    const rango = XLSX.utils.decode_range(hoja['!ref']);
    const ultimaFila = Math.min(rango.e.r, rango.s.r + MAXIMO_FILAS_EXCEL);
    const ultimaColumna = Math.min(rango.e.c, rango.s.c + 40);
    const matriz: unknown[][] = [];
    for (let f = rango.s.r; f <= ultimaFila; f++) {
      const fila: unknown[] = [];
      for (let c = rango.s.c; c <= ultimaColumna; c++) {
        const celda = hoja[XLSX.utils.encode_cell({ r: f, c })];
        fila.push(!celda || celda.t === 'e' ? '' : celda.v);
      }
      matriz.push(fila);
    }
    return { nombre, hojas: nombres.length, matriz };
  }

  // ── Verificar ─────────────────────────────────────────────────────────────────────────────────

  /** Arranca el lote en el servidor; si el servidor no tiene lotes (404/405), corre el respaldo de a 5. */
  verificar(): void {
    if (!this.puedeVerificar()) return;
    const cedulas = [...this.lista().validas];
    this.detenerTodo();
    this.modo.set(null);
    this.loteId.set(null);
    this.filasLote.set([]);
    this.resumenLote.set(null);
    this.aportes.set([]);
    this.lotesTotal.set(0);
    this.lotesHechos.set(0);
    this.filtro.set('todas');
    this.filaAbierta.set(null);
    this.aviso.set(null);
    this.notaExcel.set(null);
    this.errorExcel.set(null);
    this.interrumpida.set(false);
    this.cancelando.set(false);
    this.fallosSeguidos = 0;
    this.cedulasTotal.set(cedulas.length);
    this.cedulasHechas.set(0);
    this.corriendo.set(true);
    const inicio = this.api.iniciarLote(cedulas).subscribe({
      next: r => {
        this.modo.set('lotes');
        this.alEstadoLote(r);
      },
      error: (e: unknown) => {
        const err = leerErrorApi(e, 'No se pudo iniciar la verificación.');
        if (esServidorViejo(err)) {
          this.correrRespaldo(partirEnLotes(cedulas, TAMANO_LOTE_RESPALDO).map((c, indice) => ({ indice, cedulas: c })));
          return;
        }
        this.corriendo.set(false);
        this.aviso.set(avisoDeFallo(err, 'No se pudo iniciar la verificación'));
      },
    });
    this.inicio = inicio.closed ? null : inicio;
  }

  cancelar(): void {
    if (!this.corriendo() || this.cancelando()) return;
    if (this.modo() === 'respaldo') {
      this.corrida?.unsubscribe();
      this.corrida = null;
      this.corriendo.set(false);
      this.aviso.set(this.avisoCancelada());
      return;
    }
    const id = this.loteId();
    if (!id) {
      // Todavía no respondió el arranque: se suelta la petición.
      this.detenerTodo();
      this.corriendo.set(false);
      this.aviso.set(this.avisoCancelada());
      return;
    }
    // El servidor termina la cédula que está leyendo y marca el lote CANCELADO; la consulta del avance trae lo que
    // haya quedado y cierra la corrida.
    this.cancelando.set(true);
    this.api.cancelarLote(id).subscribe({
      error: (e: unknown) => {
        const err = leerErrorApi(e, 'No se pudo cancelar.');
        if (esLoteQueNoExiste(err)) { this.alFalloConsulta(e); return; }
        // No llegó la cancelación: se deja de preguntar aquí (el servidor lo olvida solo).
        this.terminarLote('CANCELADO', null);
      },
    });
  }

  /** «Seguir consultando»: retoma la consulta del avance de un lote que se dejó de preguntar por fallos de red. */
  seguirConsultando(): void {
    const id = this.loteId();
    if (!id || this.corriendo() || !this.interrumpida()) return;
    this.interrumpida.set(false);
    this.aviso.set(null);
    this.fallosSeguidos = 0;
    this.corriendo.set(true);
    this.programarConsulta(0);
  }

  accionDelAviso(accion: AvisoVerificador['accion']): void {
    if (accion === 'seguir') this.seguirConsultando();
    else if (accion === 'reverificar') this.verificar();
  }

  /** Respaldo: vuelve a pedir solo las llamadas que se cayeron (sin red, servidor ocupado…); el resto se conserva. */
  reintentarFallidas(): void {
    if (this.corriendo() || this.modo() !== 'respaldo') return;
    const trabajos = this.aportes()
      .map((a, indice) => ({ a, indice }))
      .filter(x => !!x.a?.fallo)
      .map(x => ({ indice: x.indice, cedulas: x.a.cedulas }));
    if (!trabajos.length) return;
    this.notaExcel.set(null);
    this.errorExcel.set(null);
    this.correrRespaldo(trabajos);
  }

  elegirFiltro(filtro: FiltroVerificacion): void {
    this.filtro.set(filtro);
  }

  /** Despliega (o recoge) el detalle de una fila debajo de la tabla y lo lleva a la vista. */
  verDetalle(fila: FilaVerificacion): void {
    if (this.filaAbierta() === fila) { this.cerrarDetalle(); return; }
    this.filaAbierta.set(fila);
    afterNextRender(() => {
      const panel = this.panelDetalle()?.nativeElement;
      panel?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      panel?.focus?.({ preventScroll: true });
    }, { injector: this.injector });
  }

  /** «Anterior» / «Siguiente»: recorre las filas visibles (con el filtro elegido) sin volver a la tabla. */
  moverDetalle(paso: -1 | 1): void {
    const filas = this.filasVisibles();
    if (!filas.length) return;
    const actual = this.posicionAbierta();
    const destino = actual < 0 ? 0 : Math.min(filas.length - 1, Math.max(0, actual + paso));
    if (filas[destino] !== this.filaAbierta()) this.filaAbierta.set(filas[destino]);
  }

  cerrarDetalle(): void {
    this.filaAbierta.set(null);
  }

  // ── Lote en segundo plano ─────────────────────────────────────────────────────────────────────

  private alEstadoLote(r: RespuestaLote | null): void {
    const id = r?.id !== null && r?.id !== undefined && String(r.id).trim() ? String(r.id) : this.loteId();
    if (id) this.loteId.set(id);
    const nuevas = Array.isArray(r?.filas) ? r!.filas!.map(leerFilaVerificacion) : [];
    if (nuevas.length) this.filasLote.update(f => [...f, ...nuevas]);
    const resumen = leerResumen(r?.resumen);
    if (resumen) this.resumenLote.set(resumen);
    const total = Number(r?.total);
    if (Number.isFinite(total) && total > 0) this.cedulasTotal.set(total);
    const procesadas = Number(r?.procesadas);
    this.cedulasHechas.set(Number.isFinite(procesadas) ? procesadas : this.filasLote().length);
    this.fallosSeguidos = 0;
    const estado = String(r?.estado ?? '').toUpperCase();
    if (estado === 'EN_CURSO' && id) {
      this.programarConsulta(this.esperaMs);
      return;
    }
    this.terminarLote(estado, r?.error ?? null);
  }

  private programarConsulta(espera: number): void {
    const id = this.loteId();
    if (!id) return;
    this.sondeo?.unsubscribe();
    this.sondeo = timer(Math.max(0, espera)).pipe(
      switchMap(() => this.api.consultarLote(id, this.filasLote().length)),
    ).subscribe({
      next: r => this.alEstadoLote(r),
      error: (e: unknown) => this.alFalloConsulta(e),
    });
  }

  private alFalloConsulta(e: unknown): void {
    const err = leerErrorApi(e, 'No se pudo consultar el avance de la verificación.');
    if (esLoteQueNoExiste(err)) {
      this.detenerTodo();
      this.corriendo.set(false);
      this.cancelando.set(false);
      // Sin lote en el servidor el Excel sale del navegador.
      this.loteId.set(null);
      this.aviso.set({ tono: 'aviso', icono: 'restart_alt', titulo: TEXTO_LOTE_PERDIDO, accion: 'reverificar',
        detalle: this.filasLote().length ? 'Lo que ya llegó se queda en la tabla.' : undefined });
      return;
    }
    if (err.estado === 401 || err.estado === 403) {
      this.detenerTodo();
      this.corriendo.set(false);
      this.cancelando.set(false);
      this.aviso.set(avisoDeFallo(err, 'No se pudo consultar el avance'));
      return;
    }
    this.fallosSeguidos++;
    if (this.fallosSeguidos < MAXIMO_FALLOS_CONSULTA) {
      this.programarConsulta(this.esperaMs);
      return;
    }
    this.detenerTodo();
    this.corriendo.set(false);
    this.cancelando.set(false);
    this.interrumpida.set(true);
    this.aviso.set({ tono: 'critica', titulo: 'No se pudo consultar el avance', accion: 'seguir',
      detalle: `${err.mensaje} La verificación sigue en el servidor: «Seguir consultando» trae lo que falta.` });
  }

  private terminarLote(estado: string, error: string | null): void {
    const cancelado = this.cancelando();
    this.detenerTodo();
    this.corriendo.set(false);
    this.cancelando.set(false);
    if (estado === 'TERMINADO') {
      if (cancelado) this.aviso.set({ tono: 'info', titulo: 'La verificación ya había terminado: no hubo nada que cancelar.' });
      return;
    }
    if (estado === 'CANCELADO') {
      this.aviso.set(this.avisoCancelada());
      return;
    }
    this.aviso.set({
      tono: 'critica', titulo: 'La verificación se detuvo en el servidor',
      detalle: [error, this.filasLote().length ? 'Lo que ya llegó se queda en la tabla.' : null].filter(Boolean).join(' ')
        || undefined,
    });
  }

  private avisoCancelada(): AvisoVerificador {
    return {
      tono: 'info', titulo: 'Verificación cancelada',
      detalle: `Se verificaron ${this.cedulasHechas()} de ${this.cedulasTotal()} cédulas. Lo que ya llegó se queda en la tabla.`,
    };
  }

  private detenerTodo(): void {
    this.inicio?.unsubscribe();
    this.inicio = null;
    this.sondeo?.unsubscribe();
    this.sondeo = null;
    this.corrida?.unsubscribe();
    this.corrida = null;
  }

  // ── Respaldo síncrono (servidor sin lotes) ────────────────────────────────────────────────────

  private correrRespaldo(trabajos: Trabajo[]): void {
    this.corrida?.unsubscribe();
    this.modo.set('respaldo');
    this.aviso.set(null);
    this.corriendo.set(true);
    this.lotesTotal.set(trabajos.length);
    this.lotesHechos.set(0);
    this.cedulasTotal.set(trabajos.reduce((n, t) => n + t.cedulas.length, 0));
    this.cedulasHechas.set(0);
    // Una llamada a la vez: la siguiente sale cuando llega la anterior. Una llamada caída no tumba la corrida
    // (sus cédulas quedan «con error» para reintentarlas), salvo los fallos que darían lo mismo en todas (404, 403…).
    const corrida = from(trabajos).pipe(
      concatMap(t => this.api.verificar(t.cedulas).pipe(
        map(r => ({ t, r: r as RespuestaVerificacion | null, e: null as ErrorApi | null })),
        catchError((e: unknown) => of({ t, r: null, e: leerErrorApi(e, 'No se pudo verificar este grupo de cédulas.') })),
      )),
      takeWhile(x => !esFalloQueDetiene(x.e), true),
    ).subscribe({
      next: x => this.alLoteRespaldo(x.t, x.r, x.e),
      complete: () => this.corriendo.set(false),
    });
    // Con respuestas síncronas (pruebas) la corrida ya terminó aquí: no se guarda una suscripción cerrada.
    this.corrida = corrida.closed ? null : corrida;
  }

  private alLoteRespaldo(t: Trabajo, r: RespuestaVerificacion | null, e: ErrorApi | null): void {
    if (esFalloQueDetiene(e)) {
      this.aviso.set(avisoDeFallo(e!, 'El servidor no aceptó la lista'));
      this.corriendo.set(false);
      return;
    }
    let aporte: AporteLote;
    if (e || !r || !Array.isArray(r.filas)) {
      const mensaje = e?.mensaje ?? 'El servidor respondió sin filas para este grupo de cédulas.';
      aporte = { cedulas: t.cedulas, filas: t.cedulas.map(c => filaConError(c, mensaje)), resumen: null, fallo: mensaje };
    } else {
      aporte = { cedulas: t.cedulas, filas: r.filas.map(leerFilaVerificacion), resumen: leerResumen(r.resumen), fallo: null };
    }
    this.aportes.update(lista => {
      const copia = [...lista];
      copia[t.indice] = aporte;
      return copia;
    });
    this.lotesHechos.update(n => n + 1);
    this.cedulasHechas.update(n => n + t.cedulas.length);
  }

  // ── Excel ─────────────────────────────────────────────────────────────────────────────────────

  /**
   * «Descargar Excel»: con el lote del servidor, lo arma el servidor (`GET /verificar/lotes/{id}/excel`). Si el lote ya
   * no está, el servidor no responde o se corrió en respaldo, se arma en el navegador con las filas que ya están en
   * pantalla (mismas columnas y la hoja «Sacado después»). En respaldo no se le pide al servidor: armarlo de golpe
   * sería una llamada lenta de las que abren el circuito del gateway.
   */
  async descargarExcel(): Promise<void> {
    const filas = this.filas();
    if (!filas.length || this.descargando() || this.corriendo()) return;
    this.descargando.set(true);
    this.notaExcel.set(null);
    this.errorExcel.set(null);
    const nombre = nombreExcelVerificacion();
    const id = this.modo() === 'lotes' ? this.loteId() : null;
    let nota: string;
    try {
      if (id) {
        try {
          this.guardarArchivo(await firstValueFrom(this.api.excelLote(id)), nombre);
          return;
        } catch (e) {
          const err = await leerErrorApiDeDescarga(e, 'No se pudo descargar el Excel.');
          nota = esLoteQueNoExiste(err)
            ? `El servidor ya no tiene esta verificación: el Excel ${NOTA_EXCEL_NAVEGADOR} Para el del servidor, vuelve a verificar.`
            : `El servidor no entregó el Excel (${err.mensaje}). Se ${NOTA_EXCEL_NAVEGADOR}`;
        }
      } else {
        nota = `El Excel ${NOTA_EXCEL_NAVEGADOR}`;
      }
      try {
        this.guardarArchivo(await this.armarExcelLocal(filas), nombre);
        this.notaExcel.set(nota);
      } catch {
        this.errorExcel.set('No se pudo armar el Excel. Inténtalo de nuevo.');
      }
    } finally {
      this.descargando.set(false);
    }
  }

  /** Envolturas del generador y de la descarga (se reemplazan en las pruebas). */
  armarExcelLocal(filas: readonly FilaVerificacion[]): Promise<Blob> {
    return excelEnNavegador(filas);
  }

  guardarArchivo(archivo: Blob, nombre: string): void {
    descargarBlob(archivo, nombre);
  }
}

/** Columna de pesos. El título largo se parte en dos líneas (`vd-th-envuelve`) para que la tabla quepa a lo ancho. */
function columnaPesos(
  id: string, header: string, leer: (f: FilaVerificacion) => number | null,
): ColumnaTabla<FilaVerificacion> {
  return {
    id, header, align: 'right', tarjeta: 'cuerpo', claseEncabezado: 'vd-th-envuelve',
    valor: f => leer(f), formato: f => pesos(leer(f)),
    copiaTexto: f => { const v = leer(f); return v === null ? '' : String(v); },
  };
}

/** El nombre como se ve (y se busca): sin nombre, si no está en tesorería; y si nómina lo da por retirado. */
function nombreVisible(f: FilaVerificacion): string {
  return (f.nombre || (f.en_tesoreria === false ? 'No está en tesorería' : '—'))
    + (f.retirado_nomina ? ' · retirado según nómina' : '');
}

function badgeDiferencia(f: FilaVerificacion): BadgeCelda {
  if (conError(f)) return { texto: 'Error', tono: 'danger', icono: 'error' };
  if (f.diferencia === null) return { texto: '—', tono: 'neutro', ayuda: 'Sin deuda del escritorio para comparar' };
  if (!tieneDiferencia(f)) return { texto: 'Cuadra', tono: 'ok', icono: 'check' };
  return { texto: `${f.diferencia > 0 ? '+' : '−'}${pesos(Math.abs(f.diferencia))}`, tono: 'warn',
    ayuda: 'Deuda del escritorio menos la deuda calculada' };
}

function suma(filas: readonly FilaVerificacion[], leer: (f: FilaVerificacion) => number | null): number {
  return filas.reduce((s, f) => s + (leer(f) ?? 0), 0);
}


function avisoDeFallo(e: ErrorApi, titulo: string): AvisoVerificador {
  if (esServidorViejo(e)) {
    return { tono: 'info', titulo: TEXTO_SERVIDOR_VIEJO,
      detalle: 'Mientras tanto, la deuda de cada persona se ve en la pestaña «Buscar por cédula».' };
  }
  if (e.estado === 401) return { tono: 'aviso', icono: 'lock', titulo: 'Tu sesión terminó. Vuelve a ingresar e inténtalo de nuevo.' };
  if (e.estado === 403) return { tono: 'aviso', icono: 'lock', titulo: e.mensaje };
  return { tono: 'critica', titulo, detalle: e.mensaje };
}
