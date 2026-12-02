import { Location } from '@angular/common';
import {
  ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, inject, signal, viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { EscanerCodigoComponent } from '@/app/shared/components/escaner-codigo/escaner-codigo.component';
import { cuotasEnTexto } from '../libranza/libranza-pdf';
import { AutorizacionesApi, ValidacionComprobante } from '../servicios/autorizaciones-api';
import { etiquetaEstado, etiquetaFormaPago, etiquetaSede, etiquetaTipo } from '../utiles/etiquetas';
import { ROTULO_REFERENCIA_INTERNA, codigoEjecucion, referenciaInterna } from '../utiles/codigos';
import { leerErrorApi } from '../utiles/errores';
import { fechaCorta, fechaHora, pesos } from '../utiles/formato';
import { RUTA_VALIDAR, cedulaEnmascarada, codigoDesdeLectura } from './enlace-comprobante';

type Tono = 'ok' | 'info' | 'warn' | 'danger' | 'neutro';

/** Lo primero que se ve: si el papel sirve o no, en una frase. */
interface Veredicto {
  tono: Tono;
  icono: string;
  titulo: string;
  detalle: string;
}

interface Fila {
  etiqueta: string;
  valor: string;
  /** Va en letra de máquina (números que se comparan carácter por carácter). */
  mono?: boolean;
}

interface Aviso {
  tono: Tono;
  icono: string;
  titulo: string;
  detalle: string;
}

/** Cómo se llama cada tipo en el menú (lo que dice la libranza arriba). */
const NOMBRE_DEL_BONO: Record<string, string> = {
  MERCADO: 'Bono mercado',
  FERIA: 'Bono feria',
  CALAMIDAD: 'Bono calamidad',
  PROGRAMADO: 'Bono préstamo programado',
};

const ORIGENES: Record<string, string> = {
  MOSTRADOR: 'Mostrador (plataforma web)',
  FERIA: 'Feria',
  TIENDA_ALIADA: 'Tienda aliada',
  ESCRITORIO: 'Programa de escritorio',
};

const EJEMPLO = 'MER-261111-0007';

/**
 * Validar comprobante (D4, aprobado por el usuario el 16-nov): escanear el QR de una libranza (o
 * escribir su número) y ver cómo está en el sistema —pendiente, ejecutada o anulada— con los datos
 * para compararla con el papel: tipo, persona (cédula enmascarada), valor, cuotas, fechas y quién la
 * autorizó o ejecutó.
 *
 * Es SOLO LECTURA: no hay ningún botón que cambie algo. Lee el QR nuevo (enlace a esta misma pantalla)
 * y el de las libranzas viejas (solo el número). El servidor exige permiso, limita las consultas por
 * hora y deja rastro de cada una; aquí no se decide nada.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-validar-comprobante',
  standalone: true,
  imports: [MatIconModule, EscanerCodigoComponent],
  templateUrl: './validar-comprobante.html',
  styleUrls: [
    '../../../treasury/styles/tesoreria-comun.css',
    '../estilos/autorizaciones.css',
    './validar-comprobante.css',
  ],
})
export class ValidarComprobante {

  private readonly api = inject(AutorizacionesApi);
  private readonly location = inject(Location);
  private readonly campo = viewChild<ElementRef<HTMLInputElement>>('campoCodigo');

  readonly ejemplo = EJEMPLO;
  readonly fechaHora = fechaHora;

  /** Lo que hay escrito en la casilla. */
  readonly escrito = signal('');
  /** El número que se está consultando o se consultó. */
  readonly consultado = signal<string | null>(null);
  readonly consultando = signal(false);
  readonly resultado = signal<ValidacionComprobante | null>(null);
  readonly aviso = signal<Aviso | null>(null);

  /** Solo cuenta la respuesta de la última consulta (si se leen dos QR seguidos, gana el segundo). */
  private turno = 0;

  readonly veredicto = computed<Veredicto | null>(() => {
    const r = this.resultado();
    return r ? veredictoDe(r) : null;
  });

  readonly nombreDelBono = computed(() => {
    const r = this.resultado();
    if (!r) return '';
    return NOMBRE_DEL_BONO[String(r.tipo_operacion ?? '').toUpperCase()] ?? etiquetaTipo(r.tipo_operacion, r.concepto);
  });

  /** Lo que se compara con el papel, en el orden en que aparece en la libranza. */
  readonly datos = computed<Fila[]>(() => {
    const r = this.resultado();
    if (!r) return [];
    const filas: Fila[] = [
      { etiqueta: 'Número de autorización', valor: r.codigo, mono: true },
      { etiqueta: 'Tipo', valor: this.nombreDelBono() },
      { etiqueta: 'Persona', valor: r.persona?.nombre?.trim() || '—' },
      { etiqueta: 'Cédula', valor: cedulaEnmascarada(r.persona?.documento_enmascarado), mono: true },
      { etiqueta: 'Valor autorizado', valor: r.monto_autorizado == null ? '—' : pesos(r.monto_autorizado) },
      { etiqueta: 'Cuotas', valor: textoDeCuotas(r.cuotas, r.valor_cuota) },
    ];
    if (r.forma_pago) filas.push({ etiqueta: 'Forma de pago', valor: etiquetaFormaPago(r.forma_pago) });
    filas.push(
      { etiqueta: 'Autorizada el', valor: fechaHora(r.autorizado_en) || '—' },
      { etiqueta: 'Autorizó', valor: conOficina(r.autorizado_por_nombre, r.sede_autorizacion) },
    );
    if (r.vence_en && r.estado?.toUpperCase() === 'PENDIENTE') {
      filas.push({ etiqueta: r.vencida ? 'Venció el' : 'Vence el', valor: fechaCorta(r.vence_en) });
    }
    const origen = ORIGENES[String(r.origen ?? '').toUpperCase()]
      ?? (r.creada_en_escritorio ? ORIGENES['ESCRITORIO'] : null);
    if (origen) filas.push({ etiqueta: 'Registrada en', valor: origen });
    return filas;
  });

  readonly datosEjecucion = computed<Fila[]>(() => {
    const e = this.resultado()?.ejecucion;
    if (!e) return [];
    const filas: Fila[] = [
      { etiqueta: 'Ejecutada el', valor: fechaHora(e.ejecutado_en) || '—' },
      { etiqueta: 'Ejecutó', valor: conOficina(e.ejecutado_por_nombre, e.sede) },
      { etiqueta: 'Valor ejecutado', valor: e.valor_real == null ? '—' : pesos(e.valor_real) },
    ];
    if (e.cuotas != null) filas.push({ etiqueta: 'Cuotas', valor: cuotasEnTexto(e.cuotas) });
    // R4-T6: UN solo código de ejecución en toda la plataforma (autorización + «-EJ»). El que guardó el escritorio o
    // la tienda aliada no es otro código: si viene, va aparte y rotulado como referencia interna.
    const ejecucion = codigoEjecucion(this.resultado()?.codigo, e.codigo_ejecucion);
    if (ejecucion) filas.push({ etiqueta: 'Código de ejecución', valor: ejecucion, mono: true });
    const interna = (e as { referencia_interna?: string | null }).referencia_interna
      ?? referenciaInterna(this.resultado()?.codigo, e.codigo_ejecucion);
    if (interna) filas.push({ etiqueta: ROTULO_REFERENCIA_INTERNA, valor: interna, mono: true });
    return filas;
  });

  readonly datosAnulacion = computed<Fila[]>(() => {
    const a = this.resultado()?.anulacion;
    if (!a) return [];
    return [
      { etiqueta: 'Anulada el', valor: fechaHora(a.anulada_en) || '—' },
      { etiqueta: 'Anuló', valor: a.anulada_por_nombre?.trim() || (a.por_caducidad ? 'Sistema' : '—') },
      { etiqueta: 'Motivo', valor: a.motivo?.trim() || (a.por_caducidad ? 'Venció sin reclamarse' : '—') },
    ];
  });

  readonly creadaEnEscritorio = computed(() => {
    const r = this.resultado();
    return !!r && (r.creada_en_escritorio === true || String(r.origen ?? '').toUpperCase() === 'ESCRITORIO');
  });

  constructor() {
    // El QR nuevo trae el número en la URL (`…/validar/MER-…`): se consulta al llegar. Si la pantalla
    // ya está abierta y llega otro enlace, el parámetro cambia y se consulta el nuevo.
    inject(ActivatedRoute).paramMap.pipe(takeUntilDestroyed()).subscribe(parametros => {
      const enUrl = parametros.get('codigo');
      if (!enUrl) return;
      if (enUrl.toUpperCase() === this.consultado()) return;
      this.escrito.set(enUrl);
      void this.consultar(enUrl, false);
    });
    afterNextRender(() => {
      if (!this.consultado()) this.campo()?.nativeElement.focus();
    });
  }

  /** Enviar la casilla (Enter o el botón «Validar»). Acepta también un enlace pegado. */
  validarEscrito(): void {
    void this.consultar(this.escrito(), true);
  }

  /** Lo que leyó la cámara (QR nuevo con enlace, QR viejo con solo el número o código de barras). */
  alLeer(texto: string): void {
    const codigo = codigoDesdeLectura(texto);
    if (!codigo) {
      this.limpiarResultado();
      this.aviso.set({
        tono: 'warn', icono: 'qr_code_2',
        titulo: 'Ese código no es de un comprobante de TuApo',
        detalle: 'Escanea el código QR de la libranza o escribe el número de autorización que trae impreso.',
      });
      return;
    }
    this.escrito.set(codigo);
    void this.consultar(codigo, true);
  }

  /** Volver a empezar: casilla vacía y con el cursor, sin resultado. */
  otro(): void {
    this.turno++;
    this.consultando.set(false);
    this.limpiarResultado();
    this.consultado.set(null);
    this.escrito.set('');
    this.ponerUrl(null);
    setTimeout(() => this.campo()?.nativeElement.focus());
  }

  async consultar(texto: string, ponerEnUrl: boolean): Promise<void> {
    // Los números se imprimen en mayúsculas (MER-…, CAL-…, AUT-…); escrito a mano puede venir en minúsculas.
    const codigo = codigoDesdeLectura(texto)?.toUpperCase() ?? null;
    this.limpiarResultado();
    if (!codigo) {
      this.consultado.set(null);
      this.aviso.set(String(texto ?? '').trim()
        ? {
          tono: 'warn', icono: 'pin',
          titulo: 'Ese no es un número de autorización',
          detalle: `Lleva solo letras, números y guiones (hasta 30), como ${EJEMPLO}.`,
        }
        : {
          tono: 'info', icono: 'edit',
          titulo: 'Escribe el número de autorización',
          detalle: `Está impreso debajo del código QR de la libranza, como ${EJEMPLO}.`,
        });
      return;
    }

    const turno = ++this.turno;
    this.consultado.set(codigo);
    this.escrito.set(codigo);
    this.consultando.set(true);
    if (ponerEnUrl) this.ponerUrl(codigo);
    try {
      const respuesta = await firstValueFrom(this.api.validarComprobante(codigo));
      if (turno !== this.turno) return;
      if (!respuesta || typeof respuesta !== 'object' || !esDelCodigo(respuesta, codigo)) {
        this.aviso.set({
          tono: 'danger', icono: 'report',
          titulo: 'La respuesta no corresponde a ese número',
          detalle: 'No se muestra nada para no confundir. Vuelve a intentarlo; si se repite, avisa a soporte.',
        });
        return;
      }
      this.resultado.set(respuesta);
    } catch (e) {
      if (turno !== this.turno) return;
      this.aviso.set(avisoDeError(e, codigo));
    } finally {
      if (turno === this.turno) this.consultando.set(false);
    }
  }

  private limpiarResultado(): void {
    this.resultado.set(null);
    this.aviso.set(null);
  }

  /** La URL sigue al número consultado (enlace para compartir, F5 vuelve a lo mismo) sin navegar. */
  private ponerUrl(codigo: string | null): void {
    try {
      this.location.replaceState(codigo ? `${RUTA_VALIDAR}/${encodeURIComponent(codigo)}` : RUTA_VALIDAR);
    } catch { /* sin historial (WebView raro): la URL se queda como estaba */ }
  }
}

// ── Lo que se muestra ───────────────────────────────────────────────────────────────────────────

function esDelCodigo(r: ValidacionComprobante, codigo: string): boolean {
  return String(r.codigo ?? '').trim().toUpperCase() === codigo.toUpperCase();
}

function conOficina(nombre: string | null | undefined, sede: string | null | undefined): string {
  const quien = String(nombre ?? '').trim() || 'Sin nombre registrado';
  const oficina = etiquetaSede(sede);
  return oficina ? `${quien} · Oficina ${oficina}` : quien;
}

function textoDeCuotas(cuotas: number | null, valorCuota: number | null): string {
  if (cuotas == null || cuotas <= 0) return '—';
  const base = cuotasEnTexto(cuotas);
  return valorCuota != null && valorCuota > 0 ? `${base} de ${pesos(valorCuota)}` : base;
}

export function veredictoDe(r: ValidacionComprobante): Veredicto {
  const estado = String(r.estado ?? '').toUpperCase();
  const programado = String(r.estado_programado ?? '').toUpperCase();
  const delProgramado = programado ? ` Préstamo programado: ${etiquetaEstado(programado).toLowerCase()}.` : '';

  if (estado === 'ANULADA') {
    const motivo = r.anulacion?.motivo?.trim();
    return {
      tono: 'danger', icono: 'block', titulo: 'Anulada: este comprobante ya no sirve',
      detalle: r.anulacion?.por_caducidad
        ? 'La anuló el sistema porque venció sin reclamarse.'
        : `Se anuló${r.anulacion?.anulada_en ? ' el ' + fechaHora(r.anulacion.anulada_en) : ''}${motivo ? ': ' + motivo : '.'}`,
    };
  }
  if (estado === 'EJECUTADA') {
    const e = r.ejecucion;
    return {
      tono: 'ok', icono: 'task_alt', titulo: 'Ejecutada: ya se usó',
      detalle: `${e?.ejecutado_en ? 'Se ejecutó el ' + fechaHora(e.ejecutado_en) : 'Ya se ejecutó'}`
        + `${e?.valor_real != null ? ' por ' + pesos(e.valor_real) : ''}.${delProgramado}`,
    };
  }
  if (estado === 'PENDIENTE' && r.vencida) {
    return {
      tono: 'warn', icono: 'event_busy', titulo: 'Vencida sin ejecutar',
      detalle: `Pasó su vencimiento${r.vence_en ? ' (' + fechaCorta(r.vence_en) + ')' : ''} y no se ejecutó.${delProgramado}`,
    };
  }
  if (estado === 'PENDIENTE') {
    return {
      tono: 'info', icono: 'schedule', titulo: 'Pendiente: aún no se ha ejecutado',
      detalle: `Existe en el sistema y no se ha usado${r.vence_en ? '; vence el ' + fechaCorta(r.vence_en) : ''}.${delProgramado}`,
    };
  }
  return {
    tono: 'neutro', icono: 'help', titulo: etiquetaEstado(r.estado),
    detalle: `Estado en el sistema: ${etiquetaEstado(r.estado)}.${delProgramado}`,
  };
}

function avisoDeError(e: unknown, codigo: string): Aviso {
  const error = leerErrorApi(e, 'No se pudo consultar el comprobante. Inténtalo de nuevo.');
  // «No existe» SOLO con el código del contrato: un 404 sin él es que el servidor aún no tiene esta consulta (el
  // front puede salir antes que el backend) y decir «no existe» haría pasar por falso un papel bueno.
  if (error.estado === 404 && error.codigo !== 'AUTORIZACION_NO_EXISTE') {
    return {
      tono: 'warn', icono: 'construction', titulo: 'La validación todavía no está disponible',
      detalle: 'El servidor aún no tiene esta consulta. Esto no dice nada del comprobante: valídalo con tesorería por ahora.',
    };
  }
  if (error.estado === 404) {
    return {
      tono: 'danger', icono: 'gpp_bad', titulo: 'No existe ninguna autorización con ese número',
      detalle: `No hay nada registrado con el número ${codigo}. Revisa que esté bien escrito; si el papel lo trae así, `
        + 'el comprobante no es válido.',
    };
  }
  if (error.codigo === 'CODIGO_INVALIDO' || error.estado === 400) {
    return {
      tono: 'warn', icono: 'pin', titulo: 'Ese no es un número de autorización',
      detalle: `Lleva solo letras, números y guiones (hasta 30), como ${EJEMPLO}.`,
    };
  }
  if (error.estado === 429 || error.codigo === 'DEMASIADAS_CONSULTAS') {
    const datos = error.datos ?? {};
    const minutos = Number(datos['datos']?.['reintentar_en_minutos'] ?? datos['reintentar_en_minutos']);
    return {
      tono: 'warn', icono: 'hourglass_top', titulo: 'Hiciste muchas consultas seguidas',
      detalle: Number.isFinite(minutos) && minutos > 0
        ? `Intenta de nuevo en ${minutos} ${minutos === 1 ? 'minuto' : 'minutos'}.`
        : 'Espera un rato e intenta de nuevo.',
    };
  }
  if (error.sinPermiso) {
    return {
      tono: 'warn', icono: 'lock', titulo: 'Tu usuario no puede consultar autorizaciones',
      detalle: 'Si lo necesitas, pídelo a quien administra tesorería.',
    };
  }
  if (error.sinConexion) {
    return {
      tono: 'warn', icono: 'cloud_off', titulo: 'No hay conexión con el servidor',
      detalle: 'No se pudo consultar. Revisa la red e inténtalo de nuevo.',
    };
  }
  return { tono: 'warn', icono: 'error', titulo: 'No se pudo consultar el comprobante', detalle: error.mensaje };
}
