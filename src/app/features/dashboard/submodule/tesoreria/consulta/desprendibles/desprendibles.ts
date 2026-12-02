import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { MatIconModule } from '@angular/material/icon';
import { Subscription } from 'rxjs';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { UtilityServiceService } from '@/app/shared/services/utilityService/utility-service.service';
// El servicio de siempre de la pantalla vieja (`payments/pages/pay-slips`): se importa, no se edita.
import { PaymentsService } from '../../../payments/services/payments.service';
import { descargarBlob } from '../../autorizaciones/utiles/formato';
import { PLANTILLA_DESPRENDIBLES } from '../../compartido/plantillas/catalogo';
import { SaldoDesprendible } from './saldo-desprendible/saldo-desprendible';
import { VerificadorDeuda } from './verificador/verificador-deuda';
import { DeudaDesprendibleTes } from '../../compartido/deuda-desprendible/deuda-desprendible';
import { LetreroModoPrueba } from '../../modo-prueba/letrero-modo-prueba';
// R4-T11 (reunión 27-nov, modo prueba; OK de r4-motor): total a pagar leído del PDF, de la carpeta de r4-retirados.
import { RetiradosApi } from '../retirados-con-saldo/retirados-api';
import {
  CargaTotalesDesprendibles, chipTotal, conTotales, notaTotales, textoTotal, valorTotal,
} from '../retirados-con-saldo/totales-desprendibles';
import { generarPlantilla, nombreDeArchivo } from '../../compartido/plantillas/plantilla-excel';
import {
  COLUMNAS_DOCUMENTO, ColumnaDocumento, FilaDesprendible, esEnlace, limpiarCedula, listaDeRespuesta,
  momentoDeSubida, normalizarDesprendible, otraFormaCedula,
} from './lectura';

/** Correos que gestionan desprendibles (los mismos de la pantalla vieja): ven la plantilla de desprendibles. */
const CORREOS_GESTION_DESPRENDIBLES = new Set<string>([
  'nominacentral4@gmail.com',
  'nomina.rtc@gmail.com',
  'programador.ts@gmail.com',
  'nomina.gandes@gmail.com',
  'nominacentral7@gmail.com',
  'antcontable4.ts@gmail.com',
  'nominacentral6@gmail.com',
  'nominacentral9@gmail.com',
]);

/*
 * Lo que esta pantalla NO ofrece, a propósito (decisión del coordinador, 12-nov, tras VERIFICACION-DESPRENDIBLES.md):
 *  - «Cargar desprendibles» desde la web: `POST /Desprendibles/crear_desprendibles` inserta con ids propios y el
 *    sincronizador de pagos trae las filas del escritorio CONSERVANDO el id; ante un id ocupado que no cargó él deja
 *    de traer toda la tabla. Los desprendibles se cargan en el escritorio; el servidor además responderá 409
 *    `DESPRENDIBLES_DESDE_ESCRITORIO` (tes-back-cond).
 *  - «Cambio masivo de correos»: ms-hr no tiene `POST /contratacion/candidatos/emails/bulk-update` (404) y crearlo
 *    cambia correos de candidatos en contratación: lo decide el usuario. Ni la función ni su plantilla están aquí
 *    hasta esa decisión.
 */

/** Tipo documental de gestión documental que corresponde a cada columna de documentos. */
const TIPO_POR_COLUMNA: Record<ColumnaDocumento, string[]> = {
  desprendibles: ['DESPRENDIBLE', 'LIQUIDACION', 'NOMINA'],
  certificaciones: ['CERTIFICACION'],
  cartas_retiro: ['CARTA_RETIRO'],
  carta_cesantias: ['CESANTIAS'],
  entrevista_retiro: ['ENTREVISTA'],
};

/** Pestañas de la pantalla: la consulta de siempre y el verificador por lista (R4-T2, modo prueba). */
export type PestanaDesprendibles = 'buscar' | 'verificar';
const PESTANAS_DESPRENDIBLES: ReadonlyArray<{ id: PestanaDesprendibles; etiqueta: string; icono: string }> = [
  { id: 'buscar', etiqueta: 'Buscar por cédula', icono: 'person_search' },
  { id: 'verificar', etiqueta: 'Verificar lista de cédulas', icono: 'fact_check' },
];

interface DocumentoInterno {
  document_id: number;
  type_name?: string;
  nombre_archivo?: string;
}

/**
 * «Desprendibles» de Tesorería › Consulta (REQUISITOS §F9), pantalla NUEVA en
 * `/dashboard/tesoreria/consulta/desprendibles`, detrás del interruptor. La vieja
 * (`/dashboard/payments/pay-slips`, de Selección y Contratación) sigue viva y solo recibe arreglos.
 *
 *  - Buscar por cédula (con o sin la X de extranjeros y PPT).
 *  - Datos de la persona y tabla estándar con cada quincena y sus documentos (sin mini tablero: D1, 16-nov):
 *    «Ver documento» si la quincena ya está en la plataforma, «Ver link» (Drive) si no. La lógica de
 *    enlaces es la de la pantalla vieja (la retoma Maikol); además se leen las columnas en camelCase.
 *  - Plantilla de desprendibles con el componente común (§F8), para los correos de nómina.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-consulta-desprendibles',
  standalone: true,
  imports: [MatIconModule, SaldoDesprendible, DeudaDesprendibleTes, VerificadorDeuda, LetreroModoPrueba, ...TABLA_ESTANDAR],
  templateUrl: './desprendibles.html',
  styleUrls: [
    '../../../treasury/styles/tesoreria-comun.css',
    '../../compartido/estilos/estructura.css',
    './desprendibles.css',
  ],
})
export class ConsultaDesprendibles implements OnInit {

  private readonly pagos = inject(PaymentsService);
  private readonly utilidades = inject(UtilityServiceService);

  readonly columnasDocumento = COLUMNAS_DOCUMENTO;
  readonly plantillaDesprendibles = PLANTILLA_DESPRENDIBLES;

  // ── Pestañas ──────────────────────────────────────────────────────────────────────────────────
  readonly pestanas = PESTANAS_DESPRENDIBLES;
  readonly pestana = signal<PestanaDesprendibles>('buscar');
  /** El verificador nace al abrirlo y se conserva oculto: no se pierde una corrida al volver a «Buscar». */
  readonly verificadorAbierto = signal(false);

  // ── Quién entra ───────────────────────────────────────────────────────────────────────────────
  readonly correo = signal<string>('');
  readonly puedeGestionarDesprendibles = computed(() => CORREOS_GESTION_DESPRENDIBLES.has(this.correo()));

  // ── Búsqueda ──────────────────────────────────────────────────────────────────────────────────
  readonly cedula = signal('');
  readonly buscando = signal(false);
  /** La cédula con que se encontró (puede ser la otra forma, con o sin X). */
  readonly buscada = signal<string | null>(null);
  readonly notaBusqueda = signal<string | null>(null);
  readonly errorBusqueda = signal<string | null>(null);
  readonly filas = signal<FilaDesprendible[]>([]);
  private readonly documentos = signal<ReadonlyMap<number, DocumentoInterno[]>>(new Map());
  readonly errorDocumento = signal<string | null>(null);

  /** R4-T11 (modo prueba): «Total a pagar» de los desprendibles más recientes, leído de su PDF en el servidor. */
  readonly totalesPdf = new CargaTotalesDesprendibles(inject(RetiradosApi), inject(DestroyRef));
  readonly notaTotales = computed(() => notaTotales(this.totalesPdf.estado(), this.totalesPdf.recientes()));
  /** Las filas con su total (las mismas filas mientras no hay totales). */
  readonly filasTabla = computed(() => conTotales(this.filas(), this.totalesPdf.totales()));

  /** Datos de la persona (cabecera). */
  readonly resumen = computed(() => {
    const filas = this.filas();
    if (!filas.length) return null;
    const ultima = filas[0];
    const correo = filas.find(f => f.correo && f.correo !== '-')?.correo ?? '';
    return {
      nombre: ultima.nombre, cedula: ultima.cedula, telefono: ultima.telefono && ultima.telefono !== '-' ? ultima.telefono : '',
      correo, ingreso: ultima.ingreso && ultima.ingreso !== '-' ? ultima.ingreso : '', finca: ultima.finca,
    };
  });

  /** Lo que más se consulta va primero: la quincena, su desprendible y si se envió por correo. */
  readonly columnas: ColumnaTabla<FilaDesprendible>[] = [
    { id: 'concepto', header: 'Quincena / concepto', tarjeta: 'titulo', minAncho: '210px', valor: f => f.concepto, formato: f => f.concepto || '—' },
    columnaDocumento(this, 'desprendibles', 'Desprendible', 1),
    // R4-T11 (modo prueba): lo que dice el PDF; negativo en rojo. Las filas viejas (fuera de las recientes) quedan en «—».
    { id: 'total_a_pagar', header: 'Total a pagar', align: 'right', tarjeta: 'meta', prioridad: 1, minAncho: '130px',
      valor: f => valorTotal(f), formato: f => textoTotal(f),
      badge: f => chipTotal(f, this.totalesPdf.estado()), copiaTexto: f => String(valorTotal(f)) },
    { id: 'confirmacion_envio', header: 'Envío por correo', align: 'center', tarjeta: 'badge', prioridad: 2, minAncho: '120px',
      valor: f => f.confirmacion_envio,
      badge: f => (/^ok$/i.test(f.confirmacion_envio)
        ? { texto: 'Enviado', tono: 'ok', icono: 'mark_email_read' }
        : f.confirmacion_envio && f.confirmacion_envio !== '-' ? { texto: f.confirmacion_envio, tono: 'warn' } : { texto: '—', tono: 'neutro' }) },
    columnaDocumento(this, 'certificaciones', 'Certificación', 2),
    columnaDocumento(this, 'cartas_retiro', 'Carta de retiro', 3),
    columnaDocumento(this, 'carta_cesantias', 'Carta de cesantías', 2),
    columnaDocumento(this, 'entrevista_retiro', 'Entrevista de retiro', 2),
    { id: 'finca', header: 'Finca', tarjeta: 'subtitulo', prioridad: 2, minAncho: '150px', valor: f => f.finca, formato: f => guion(f.finca) },
    { id: 'ingreso', header: 'Ingreso', tarjeta: 'meta', prioridad: 3, valor: f => f.ingreso, formato: f => guion(f.ingreso) },
    { id: 'retiro', header: 'Retiro', tarjeta: 'meta', prioridad: 3, valor: f => f.retiro, formato: f => guion(f.retiro) },
    { id: 'no', header: 'No.', align: 'right', ancho: '70px', tarjeta: 'meta', prioridad: 3, valor: f => f.no, formato: f => guion(f.no) },
    { id: 'correo', header: 'Correo', tarjeta: 'meta', prioridad: 3, minAncho: '200px', valor: f => f.correo, formato: f => guion(f.correo) },
    { id: 'telefono', header: 'Teléfono', tarjeta: 'meta', prioridad: 3, valor: f => f.telefono, formato: f => guion(f.telefono) },
    { id: 'cedula', header: 'Cédula', tarjeta: 'oculto', prioridad: 3, valor: f => f.cedula },
    { id: 'nombre', header: 'Nombre', tarjeta: 'oculto', prioridad: 3, minAncho: '220px', valor: f => f.nombre },
    // Un instante (Date), no un texto: la tabla lo escribe en la hora del equipo (Bogotá) y ordena bien.
    { id: 'fecha_subida', header: 'Cargado', tarjeta: 'meta', prioridad: 3,
      valor: f => (f.fecha_subida ? new Date(f.fecha_subida) : ''), formato: f => momentoDeSubida(f.fecha_subida) || '—' },
  ];
  readonly idFila = (f: FilaDesprendible, i: number) => f.id ?? `fila-${i}`;

  // ── Plantilla ─────────────────────────────────────────────────────────────────────────────────
  readonly generando = signal(false);
  readonly errorPlantilla = signal<string | null>(null);

  private consulta: Subscription | null = null;
  private turno = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.consulta?.unsubscribe());
  }

  async ngOnInit(): Promise<void> {
    const usuario = await this.utilidades.getUser();
    this.correo.set(String(usuario?.correo_electronico ?? ''));
  }

  // ── Pestañas ──────────────────────────────────────────────────────────────────────────────────

  abrirPestana(id: PestanaDesprendibles): void {
    this.pestana.set(id);
    if (id === 'verificar') this.verificadorAbierto.set(true);
  }

  alTeclearPestanas(evento: KeyboardEvent): void {
    if (evento.key !== 'ArrowRight' && evento.key !== 'ArrowLeft') return;
    const actual = PESTANAS_DESPRENDIBLES.findIndex(p => p.id === this.pestana());
    const paso = evento.key === 'ArrowRight' ? 1 : -1;
    const destino = PESTANAS_DESPRENDIBLES[(actual + paso + PESTANAS_DESPRENDIBLES.length) % PESTANAS_DESPRENDIBLES.length];
    this.abrirPestana(destino.id);
    evento.preventDefault();
    (evento.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>(`#ps-pestana-${destino.id}`)?.focus();
  }

  // ── Buscar ────────────────────────────────────────────────────────────────────────────────────

  buscar(): void {
    const cedula = limpiarCedula(this.cedula());
    this.errorBusqueda.set(null);
    this.notaBusqueda.set(null);
    this.errorDocumento.set(null);
    if (!cedula) {
      this.errorBusqueda.set('Escribe un número de cédula para buscar.');
      return;
    }
    const turno = ++this.turno;
    this.consulta?.unsubscribe();
    this.buscando.set(true);
    this.consulta = this.pagos.buscarDesprendibles(cedula).subscribe({
      next: respuesta => {
        if (turno !== this.turno) return;
        const lista = listaDeRespuesta(respuesta);
        if (lista.length) {
          this.mostrar(cedula, lista);
          return;
        }
        // Los desprendibles de extranjeros y PPT están guardados con o sin la X: se intenta la otra forma.
        const otra = otraFormaCedula(cedula);
        if (!otra) { this.sinResultados(cedula); return; }
        this.consulta = this.pagos.buscarDesprendibles(otra).subscribe({
          next: r2 => {
            if (turno !== this.turno) return;
            const l2 = listaDeRespuesta(r2);
            if (!l2.length) { this.sinResultados(cedula); return; }
            this.mostrar(otra, l2);
            this.notaBusqueda.set(`No hay desprendibles con «${cedula}»; se muestran los guardados como «${otra}».`);
          },
          error: (e: unknown) => this.falloBusqueda(e, cedula, turno),
        });
      },
      error: (e: unknown) => this.falloBusqueda(e, cedula, turno),
    });
  }

  limpiar(): void {
    this.turno++;
    this.consulta?.unsubscribe();
    this.cedula.set('');
    this.buscando.set(false);
    this.buscada.set(null);
    this.filas.set([]);
    this.documentos.set(new Map());
    this.totalesPdf.limpiar();
    this.errorBusqueda.set(null);
    this.notaBusqueda.set(null);
  }

  private mostrar(cedula: string, lista: unknown[]): void {
    const filas = lista.map(normalizarDesprendible).sort((a, b) => (b.id ?? 0) - (a.id ?? 0));
    this.filas.set(filas);
    this.buscada.set(cedula);
    this.buscando.set(false);
    this.documentos.set(new Map());
    this.cargarDocumentosInternos(cedula);
    this.totalesPdf.cargar(cedula);
  }

  private sinResultados(cedula: string): void {
    this.filas.set([]);
    this.documentos.set(new Map());
    this.totalesPdf.limpiar();
    this.buscada.set(cedula);
    this.buscando.set(false);
  }

  private falloBusqueda(e: unknown, cedula: string, turno: number): void {
    if (turno !== this.turno) return;
    // Algunas versiones del servidor responden 404 cuando no hay filas: es «no encontrado», no un error.
    if (e instanceof HttpErrorResponse && e.status === 404) { this.sinResultados(cedula); return; }
    this.buscando.set(false);
    this.filas.set([]);
    this.totalesPdf.limpiar();
    this.buscada.set(null);
    this.errorBusqueda.set(e instanceof HttpErrorResponse && e.status === 0
      ? 'Sin conexión: no se pudo consultar. Revisa la red e inténtalo de nuevo.'
      : 'No se pudo consultar los desprendibles. Inténtalo de nuevo.');
  }

  // ── Documentos internos (sustituyen al enlace de Drive) — lógica sin cambios ──────────────────

  /**
   * Documentos ya migrados a gestión documental, por fila. El emparejamiento fila↔documento lo hace
   * ms-payroll por quincena canónica. Si falla, la tabla queda con los enlaces de Drive, como antes.
   */
  private cargarDocumentosInternos(cedula: string): void {
    const turno = this.turno;
    this.pagos.historialPersonaConDocumentos(cedula).subscribe((resp: any) => {
      if (turno !== this.turno) return;
      const mapa = new Map<number, DocumentoInterno[]>();
      for (const fila of resp?.content ?? []) {
        if (fila?.id != null && (fila.documentos?.length ?? 0) > 0) mapa.set(Number(fila.id), fila.documentos);
      }
      this.documentos.set(mapa);
    });
  }

  /** Documento interno de esa fila y columna, o null si aún no se ha migrado. */
  documentoInterno(fila: FilaDesprendible, columna: ColumnaDocumento): DocumentoInterno | null {
    if (fila.id === null) return null;
    const docs = this.documentos().get(fila.id);
    if (!docs?.length) return null;
    const prefijos = TIPO_POR_COLUMNA[columna] ?? [];
    return docs.find(d => prefijos.some(p => String(d?.type_name ?? '').toUpperCase().includes(p))) ?? null;
  }

  esEnlace(valor: unknown): boolean {
    return esEnlace(valor);
  }

  /**
   * Abre el documento interno. `/api/v1/documents/**` exige JWT en el gateway: se baja por HttpClient
   * (el interceptor pone el token) y se abre desde un object URL local.
   */
  abrirDocumentoInterno(doc: DocumentoInterno): void {
    if (!doc?.document_id) return;
    this.errorDocumento.set(null);
    this.pagos.descargarDocumento(doc.document_id).subscribe({
      next: (blob: Blob) => {
        const url = URL.createObjectURL(blob);
        window.open(url, '_blank', 'noopener');
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      },
      error: () => this.errorDocumento.set('No se pudo abrir el documento. Inténtalo de nuevo.'),
    });
  }

  // ── Plantillas ────────────────────────────────────────────────────────────────────────────────

  /** Plantilla de desprendibles (Excel con instrucciones y validación) para los correos de nómina. */
  async descargarPlantilla(): Promise<void> {
    if (this.generando()) return;
    this.generando.set(true);
    this.errorPlantilla.set(null);
    try {
      this.guardarArchivo(await this.armarPlantilla(), nombreDeArchivo(PLANTILLA_DESPRENDIBLES));
    } catch {
      this.errorPlantilla.set('No se pudo generar la plantilla. Inténtalo de nuevo.');
    } finally {
      this.generando.set(false);
    }
  }

  /** Envolturas del generador y de la descarga (se reemplazan en las pruebas). */
  armarPlantilla(): Promise<Blob> {
    return generarPlantilla(PLANTILLA_DESPRENDIBLES);
  }

  guardarArchivo(archivo: Blob, nombre: string): void {
    descargarBlob(archivo, nombre);
  }
}

/** Columna de un documento: «Ver documento» / «Ver link» con la plantilla `tablaCelda` (lógica sin cambios). */
function columnaDocumento(
  pantalla: ConsultaDesprendibles, clave: ColumnaDocumento, titulo: string, prioridad: 1 | 2 | 3,
): ColumnaTabla<FilaDesprendible> {
  return {
    id: clave, header: titulo, align: 'center', interactiva: true, tarjeta: 'cuerpo', prioridad, minAncho: '120px', ordenable: false,
    valor: f => (pantalla.documentoInterno(f, clave) ? 'Documento en la plataforma' : esEnlace(f[clave]) ? f[clave] : ''),
    copiaTexto: f => (esEnlace(f[clave]) ? f[clave] : ''),
  };
}

function guion(valor: string): string {
  return valor && valor !== '-' ? valor : '—';
}
