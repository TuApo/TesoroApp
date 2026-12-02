import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';

import { FirmasLibranza } from '../../libranza-firmada/firmas-libranza';
import { EntregaBono } from '../../libranza-firmada/entrega/entrega-bono';
import { BonoParaCarta, abrirPdf } from '../../libranza-firmada/entrega/entrega-formulario';
import { generarCartaAutorizacion } from '../../autorizaciones/libranza/carta-autorizacion-pdf';

import {
  claseEstado, etiquetaEstado, etiquetaFormaPago, etiquetaSede, etiquetaTipo,
} from '../../autorizaciones/utiles/etiquetas';
import { fechaCorta, fechaHora, pesos } from '../../autorizaciones/utiles/formato';
import { ROTULO_REFERENCIA_INTERNA, codigoEjecucion } from '../../autorizaciones/utiles/codigos';
import { MovimientoHistorial } from '../servicios/historial-api';

export interface DatosDetalleMovimiento {
  movimiento: MovimientoHistorial;
  /** La pantalla sabe si la libranza se puede reimprimir (hay generador y el movimiento lo admite). */
  puedeReimprimir: boolean;
}

/** Lo que la persona pidió hacer al cerrar el detalle. */
export type AccionDetalleMovimiento = 'libranza' | 'vista' | 'persona';

/**
 * Detalle de un movimiento del historial: todo lo que la fila no deja ver de un vistazo
 * (códigos, sedes, forma de pago, giro, vencimiento) y la diferencia entre lo autorizado y lo
 * que de verdad se ejecutó.
 *
 * No consulta nada: pinta la fila que ya trajo la tabla. Las acciones (reimprimir la libranza,
 * ver todo lo de la persona) las ejecuta la pantalla del historial al cerrarse el diálogo.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-detalle-movimiento',
  standalone: true,
  imports: [MatDialogModule, MatIconModule, FirmasLibranza, EntregaBono],
  templateUrl: './detalle-movimiento.html',
  styleUrls: [
    '../../../treasury/styles/tesoreria-comun.css',
    '../../compartido/estilos/estructura.css',
    './detalle-movimiento.css',
  ],
})
export class DetalleMovimiento {

  private readonly ref = inject<MatDialogRef<DetalleMovimiento, AccionDetalleMovimiento>>(MatDialogRef);
  readonly datos = inject<DatosDetalleMovimiento>(MAT_DIALOG_DATA);

  readonly m = this.datos.movimiento;

  readonly pesos = pesos;
  readonly fechaHora = fechaHora;
  readonly fechaCorta = fechaCorta;
  readonly etiquetaSede = etiquetaSede;
  readonly etiquetaFormaPago = etiquetaFormaPago;

  readonly tipo = etiquetaTipo(this.m.tipo_operacion, this.m.concepto);
  readonly estado = etiquetaEstado(this.m.estado);
  readonly claseEstado = claseEstado(this.m.estado);

  /** El concepto guardado solo se muestra si dice algo distinto del tipo («Dinero Autorizacion»). */
  readonly conceptoOriginal = computed(() => {
    const concepto = (this.m.concepto ?? '').trim();
    return concepto && concepto.toLowerCase() !== this.tipo.toLowerCase() ? concepto : '';
  });

  readonly ejecutada = String(this.m.estado ?? '').toUpperCase() === 'EJECUTADA';

  /** Ejecutado − autorizado; `null` si falta alguno de los dos o el monto es atípico. */
  readonly diferencia = computed<number | null>(() => {
    if (!this.ejecutada || this.m.atipica) return null;
    const autorizado = this.m.monto_autorizado;
    const ejecutado = this.m.monto_ejecutado;
    if (autorizado === null || autorizado === undefined || ejecutado === null || ejecutado === undefined) return null;
    return Number(ejecutado) - Number(autorizado);
  });

  readonly textoDiferencia = computed(() => {
    const d = this.diferencia();
    if (d === null) return '';
    if (d === 0) return 'Se ejecutó exactamente lo autorizado.';
    return d < 0
      ? `Se ejecutaron ${pesos(-d)} menos de lo autorizado.`
      : `Se ejecutaron ${pesos(d)} por encima de lo autorizado.`;
  });

  readonly origen = this.m.origen ? etiquetaSede(this.m.origen) : 'Programa de escritorio';

  /** R4-T6: el único código de ejecución de la plataforma (autorización + «-EJ»), nunca el aleatorio del escritorio. */
  readonly codigoDeEjecucion = codigoEjecucion(this.m.codigo_autorizacion, this.m.codigo_ejecucion);
  /** R4-T6: el código que guardó el escritorio o la tienda aliada, solo como referencia interna (letra pequeña). */
  readonly referenciaInterna = (this.m as MovimientoHistorial & { codigo_ejecucion_interno?: string | null })
    .codigo_ejecucion_interno ?? null;
  readonly rotuloReferencia = ROTULO_REFERENCIA_INTERNA;

  /** Se acaba de guardar una firma: «Reimprimir libranza» ya la lleva. */
  readonly firmaGuardada = signal(false);

  /** R4-T8: lo que la carta de autorización a un tercero dice del bono (código único: autorización y su ejecución). */
  readonly bonoParaCarta: BonoParaCarta = {
    codigo_autorizacion: this.m.codigo_autorizacion ?? null,
    codigo_ejecucion: codigoEjecucion(this.m.codigo_autorizacion, this.m.codigo_ejecucion),
    tipo: this.tipo,
    valor: this.m.monto_ejecutado ?? this.m.monto_autorizado ?? null,
    cuotas: this.m.cuotas ?? null,
    trabajador_nombre: this.m.nombre ?? null,
    trabajador_documento: this.m.numero_documento ?? null,
  };

  /** R4-T8: bono pendiente que va a reclamar otra persona: la carta para que el trabajador la llene y firme en papel. */
  readonly pendiente = String(this.m.estado ?? '').toUpperCase() === 'PENDIENTE';

  imprimirCarta(): void {
    const b = this.bonoParaCarta;
    abrirPdf(generarCartaAutorizacion({
      trabajador: { nombre: b.trabajador_nombre, numero_documento: b.trabajador_documento },
      bono: { tipo: b.tipo, codigo_autorizacion: b.codigo_autorizacion, codigo_ejecucion: b.codigo_ejecucion,
        valor: this.m.monto_autorizado ?? null, cuotas: b.cuotas },
    }), `carta-autorizacion-${String(b.codigo_autorizacion ?? 'bono').replace(/[^A-Za-z0-9-]/g, '')}.pdf`, []);
  }

  cerrar(accion?: AccionDetalleMovimiento): void {
    this.ref.close(accion);
  }
}
