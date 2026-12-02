import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { Observable, Subscription } from 'rxjs';

import { ErrorApi, esResultadoIncierto, leerErrorApi, leerErrorDeEscritura } from '../../../autorizaciones/utiles/errores';
import { conMiles, fechaCorta, fechaHora, montoAlEntrar, montoAlSalir, pesos } from '../../../autorizaciones/utiles/formato';
import { ClaveDeEnvio } from '../../../autorizaciones/utiles/idempotencia';
import { textoDeError } from '../../../compartido/utiles/errores-de-consulta';
import {
  CorteCupo, CupoAlCorte, CupoAlMomento, DetalleTrabajador, RespuestaBloqueo, RespuestaExtension, Trabajador, TrabajadoresApi,
} from '../../servicios/trabajadores-api';
import {
  MOTIVO_MAXIMO, MOTIVO_MINIMO, MULTIPLO_EXTENSION, chipBloqueo, colorAccion, leerMontoExtension, problemaDeMotivo,
  textoAccion,
} from '../etiquetas';

export interface DatosFichaTrabajador {
  documento: string;
  /** Lo que ya trae la lista: se pinta mientras llega el detalle. */
  fila?: Trabajador | null;
  /** Se llama cada vez que la persona cambia (para refrescar su fila en la lista). */
  alCambiar?: (persona: Trabajador | DetalleTrabajador) => void;
}

interface CupoDeFicha {
  id: 'mercado' | 'prestamo';
  titulo: string;
  momento: CupoAlMomento | null;
  alCorte: CupoAlCorte | null;
  corte: CorteCupo | null;
}

/** Lo que se está haciendo con la persona (un formulario abierto a la vez). */
export type AccionFicha = 'bloquear' | 'desbloquear' | 'extender' | 'anular';

/**
 * Ficha de una persona en la Gestión de trabajadores: sus datos, su bloqueo (escritorio y web), el cupo
 * en este momento, la extensión de mercado vigente y su historial; y las acciones: bloquear,
 * desbloquear, extender el cupo de mercado y anular la extensión.
 *
 * Cada acción pide motivo y manda una clave de idempotencia por intento: si no llega respuesta clara,
 * repetir lo mismo viaja con la misma clave y el servidor no lo hace dos veces. El servidor decide; el
 * error se muestra con sus palabras. Al terminar se recarga la persona y se refresca su fila.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-ficha-trabajador',
  standalone: true,
  imports: [NgTemplateOutlet, MatDialogModule, MatIconModule],
  templateUrl: './ficha-trabajador.html',
  styleUrls: [
    '../../../../treasury/styles/tesoreria-comun.css',
    '../../../compartido/estilos/estructura.css',
    './ficha-trabajador.css',
  ],
})
export class FichaTrabajador {

  private readonly api = inject(TrabajadoresApi);
  private readonly ref = inject<MatDialogRef<FichaTrabajador>>(MatDialogRef);
  readonly datos = inject<DatosFichaTrabajador>(MAT_DIALOG_DATA);

  readonly pesos = pesos;
  readonly conMiles = conMiles;
  readonly fechaHora = fechaHora;
  readonly fechaCorta = fechaCorta;
  readonly textoDeError = textoDeError;
  readonly esIncierto = esResultadoIncierto;
  readonly textoAccion = textoAccion;
  readonly colorAccion = colorAccion;
  readonly motivoMinimo = MOTIVO_MINIMO;
  readonly motivoMaximo = MOTIVO_MAXIMO;
  readonly multiplo = MULTIPLO_EXTENSION;

  readonly documento = this.datos.documento;

  readonly detalle = signal<DetalleTrabajador | null>(null);
  readonly cargando = signal(false);
  readonly errorCarga = signal<ErrorApi | null>(null);

  // ── Formulario de la acción en curso ────────────────────────────────────────────────────────────
  readonly accion = signal<AccionFicha | null>(null);
  readonly motivo = signal('');
  readonly montoTexto = signal('');
  readonly ordenadoPor = signal('');
  /** Se intentó enviar: desde ahí se muestran los problemas del formulario. */
  readonly intentado = signal(false);
  readonly enviando = signal(false);
  readonly errorAccion = signal<ErrorApi | null>(null);
  readonly exito = signal<string | null>(null);

  /** Lo que se pinta: el detalle, o la fila de la lista mientras llega. */
  readonly persona = computed<Trabajador | DetalleTrabajador | null>(() => this.detalle() ?? this.datos.fila ?? null);
  readonly bloqueo = computed(() => this.persona()?.bloqueo ?? null);
  readonly chip = computed(() => chipBloqueo(this.bloqueo()));
  readonly bloqueada = computed(() => !!this.bloqueo()?.efectivo);
  readonly activa = computed(() => this.persona()?.activo !== false);
  readonly extension = computed(() => this.detalle()?.extension_vigente ?? null);
  readonly config = computed(() => this.detalle()?.extension_config ?? null);
  readonly historial = computed(() => this.detalle()?.historial ?? []);
  readonly motorApagado = computed(() => this.detalle()?.motor_usa_decisiones_web === false);

  /** Los dos conceptos del bloque de cupo: en este momento y, como referencia, al corte. */
  readonly cupos = computed<CupoDeFicha[]>(() => {
    const d = this.detalle();
    if (!d) return [];
    const corte = d.corte ?? null;
    return [
      { id: 'mercado', titulo: 'Bono mercado', momento: d.cupo_al_momento?.mercado ?? null, alCorte: d.cupo?.mercado ?? null, corte },
      { id: 'prestamo', titulo: 'Préstamo', momento: d.cupo_al_momento?.prestamo ?? null, alCorte: d.cupo?.prestamo ?? null, corte },
    ];
  });

  readonly problemaMotivo = computed(() => problemaDeMotivo(this.motivo()));
  readonly lecturaMonto = computed(() => leerMontoExtension(this.montoTexto(), this.config()?.monto_maximo));
  readonly problemaOrdenadoPor = computed(() =>
    this.ordenadoPor().trim().length < 3 ? 'Escribe quién ordenó la extensión (por ejemplo «Señora Heidy»).' : null);

  /** Lo que falta para poder enviar la acción abierta (lo primero que falte), o `null`. */
  readonly faltante = computed<string | null>(() => {
    const a = this.accion();
    if (!a) return null;
    if (a === 'extender') {
      return this.lecturaMonto().problema ?? this.problemaOrdenadoPor() ?? this.problemaMotivo();
    }
    return this.problemaMotivo();
  });

  /** Mientras el detalle no haya llegado no se actúa: hace falta la versión del bloqueo y la extensión. */
  readonly puedeActuar = computed(() => !!this.detalle() && !this.enviando() && !this.cargando());

  private readonly clave = new ClaveDeEnvio();
  private consulta: Subscription | null = null;
  private envio: Subscription | null = null;

  constructor() {
    this.cargar();
    inject(DestroyRef).onDestroy(() => {
      this.consulta?.unsubscribe();
      // Una escritura en vuelo NO se cancela al cerrar: el servidor la termina igual.
    });
  }

  /** Trae (o vuelve a traer) a la persona. Con `silencioso` deja a la vista lo que había mientras llega. */
  cargar(silencioso = false): void {
    this.consulta?.unsubscribe();
    this.cargando.set(true);
    if (!silencioso) this.errorCarga.set(null);
    this.consulta = this.api.persona(this.documento).subscribe({
      next: d => {
        this.cargando.set(false);
        this.errorCarga.set(null);
        if (!d || !d.numero_documento) {
          this.errorCarga.set(leerErrorApi(null, 'El servidor no devolvió los datos de la persona. Inténtalo de nuevo.'));
          return;
        }
        this.detalle.set(d);
        this.datos.alCambiar?.(d);
      },
      error: (e: unknown) => {
        this.cargando.set(false);
        this.errorCarga.set(leerErrorApi(e, 'No se pudo cargar a la persona. Inténtalo de nuevo.'));
      },
    });
  }

  // ── Formularios ─────────────────────────────────────────────────────────────────────────────────

  abrirAccion(accion: AccionFicha): void {
    if (this.enviando()) return;
    this.accion.set(accion);
    this.motivo.set('');
    this.intentado.set(false);
    this.errorAccion.set(null);
    this.exito.set(null);
    if (accion === 'extender') {
      this.montoTexto.set('');
      this.ordenadoPor.set('');
    }
    this.clave.olvidar();
  }

  cancelar(): void {
    if (this.enviando()) return;
    this.accion.set(null);
    this.errorAccion.set(null);
    this.intentado.set(false);
    this.clave.olvidar();
  }

  ponerMotivo(texto: string): void {
    this.motivo.set(texto.slice(0, MOTIVO_MAXIMO));
  }

  ponerMonto(texto: string): void {
    this.montoTexto.set(texto);
  }

  /** Al salir del campo se deja el valor con puntos de miles (lo que se envía). */
  salirDelMonto(campo: HTMLInputElement): void {
    const texto = montoAlSalir(campo.value);
    campo.value = texto;
    this.montoTexto.set(texto);
  }

  /** Al entrar se dejan solo las cifras, para corregir sin que un punto cambie de sentido. */
  entrarAlMonto(campo: HTMLInputElement): void {
    const texto = montoAlEntrar(campo.value);
    campo.value = texto;
    this.montoTexto.set(texto);
  }

  ponerOrdenadoPor(texto: string): void {
    this.ordenadoPor.set(texto.slice(0, 120));
  }

  // ── Envío ───────────────────────────────────────────────────────────────────────────────────────

  enviar(evento?: Event): void {
    evento?.preventDefault();
    const accion = this.accion();
    const detalle = this.detalle();
    if (!accion || !detalle || this.enviando()) return;
    this.intentado.set(true);
    if (this.faltante()) return;

    const motivo = this.motivo().trim();
    const doc = detalle.numero_documento;
    let pedido: Observable<RespuestaBloqueo | RespuestaExtension>;
    let exito: string;

    switch (accion) {
      case 'bloquear':
      case 'desbloquear': {
        const version = Number(detalle.bloqueo?.version ?? 0);
        const clave_idempotencia = this.clave.para({ accion, doc, motivo, version });
        const cuerpo = { motivo, version, clave_idempotencia };
        pedido = accion === 'bloquear' ? this.api.bloquear(doc, cuerpo) : this.api.desbloquear(doc, cuerpo);
        exito = accion === 'bloquear' ? 'Listo: la persona quedó bloqueada.' : 'Listo: la persona quedó desbloqueada.';
        break;
      }
      case 'extender': {
        const monto = this.lecturaMonto().monto ?? 0;
        const ordenado_por = this.ordenadoPor().trim();
        const clave_idempotencia = this.clave.para({ accion, doc, monto, ordenado_por, motivo });
        pedido = this.api.extender(doc, { monto, ordenado_por, motivo, clave_idempotencia });
        exito = `Listo: se extendió el cupo de mercado en ${pesos(monto)} para la siguiente autorización de Bono mercado.`;
        break;
      }
      case 'anular': {
        const ext = detalle.extension_vigente;
        if (!ext) return;
        pedido = this.api.anularExtension(ext.id, motivo);
        exito = 'Listo: la extensión quedó anulada.';
        break;
      }
    }

    this.enviando.set(true);
    this.ref.disableClose = true;
    this.errorAccion.set(null);
    this.exito.set(null);
    this.envio?.unsubscribe();
    this.envio = pedido.subscribe({
      next: r => {
        this.terminarEnvio();
        this.clave.olvidar();
        this.accion.set(null);
        this.intentado.set(false);
        this.exito.set(exito);
        // La extensión responde con la persona completa; el bloqueo, con su fila: se pinta ya y se recarga.
        if (r && 'cupo_al_momento' in r && r.numero_documento) {
          this.detalle.set(r as DetalleTrabajador);
          this.datos.alCambiar?.(r as DetalleTrabajador);
        } else if (r?.numero_documento) {
          this.datos.alCambiar?.(r);
        }
        this.cargar(true);
      },
      error: (e: unknown) => {
        this.terminarEnvio();
        const error = leerErrorDeEscritura(e, 'No se pudo hacer el cambio. Inténtalo de nuevo.');
        this.errorAccion.set(error);
        // Un «no» claro del servidor: el próximo intento es otro. Sin respuesta clara se conserva la clave.
        if (!esResultadoIncierto(error)) this.clave.olvidar();
        // Lo que se veía ya no es lo de ahora: se trae lo vigente sin borrar el aviso.
        if (['SIN_CAMBIO', 'EXTENSION_VIGENTE', 'EXTENSION_YA_USADA', 'PERSONA_INACTIVA'].includes(error.codigo ?? '')) {
          this.cargar(true);
        }
      },
    });
  }

  private terminarEnvio(): void {
    this.enviando.set(false);
    this.ref.disableClose = false;
  }

  /** «Alguien cambió a esta persona»: se trae lo de ahora y se deja el formulario como estaba. */
  recargarTrasConflicto(): void {
    this.errorAccion.set(null);
    this.clave.olvidar();
    this.cargar(true);
  }

  /** Sin respuesta clara: se mira cómo quedó antes de repetir. */
  comprobar(): void {
    this.cargar(true);
  }

  cerrar(): void {
    if (this.enviando()) return;
    this.ref.close();
  }

  // ── Textos ──────────────────────────────────────────────────────────────────────────────────────

  tituloError(e: ErrorApi): string {
    if (esResultadoIncierto(e)) return 'No sabemos si quedó hecho';
    if (e.sinPermiso) return 'Tu usuario no puede hacer este cambio';
    switch (e.codigo) {
      case 'CAMBIO_CONCURRENTE': return 'Alguien cambió a esta persona mientras la mirabas';
      case 'SIN_CAMBIO': return 'No había nada que cambiar';
      case 'MIGRACION_PENDIENTE': return 'Esta función todavía no está lista en el servidor';
      case 'EXTENSION_VIGENTE': return 'Ya tiene una extensión vigente';
      case 'EXTENSION_YA_USADA': return 'La extensión ya se usó';
      case 'PERSONA_INACTIVA': return 'La persona está retirada';
      case 'PERSONA_NO_EXISTE': return 'La persona no está en tesorería';
      case 'MONTO_INVALIDO': return 'Revisa el valor';
      case 'ORDENADO_POR_REQUERIDO': return 'Falta quién lo ordenó';
      case 'MOTIVO_REQUERIDO':
      case 'MOTIVO_MUY_LARGO': return 'Revisa el motivo';
      default: return 'No se hizo el cambio';
    }
  }

  /** Para el bloque de cupo: cómo se dice el estado de un concepto en este momento. */
  estadoCupo(c: CupoAlMomento | null | undefined): { texto: string; color: 'verde' | 'rojo' | 'gris' } {
    if (!c) return { texto: 'Sin dato', color: 'gris' };
    return c.aprobado ? { texto: 'Puede autorizarse', color: 'verde' } : { texto: 'No puede autorizarse', color: 'rojo' };
  }

  tituloFormulario(a: AccionFicha): string {
    switch (a) {
      case 'bloquear': return 'Bloquear a esta persona';
      case 'desbloquear': return 'Desbloquear a esta persona';
      case 'extender': return 'Extender el cupo de mercado (ajuste manual)';
      case 'anular': return 'Anular la extensión';
    }
  }

  textoBotonEnviar(a: AccionFicha): string {
    if (this.enviando()) return 'Guardando…';
    switch (a) {
      case 'bloquear': return 'Confirmar el bloqueo';
      case 'desbloquear': return 'Confirmar el desbloqueo';
      case 'extender': return 'Registrar la extensión';
      case 'anular': return 'Anular la extensión';
    }
  }
}
