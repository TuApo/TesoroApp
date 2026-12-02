import { Injectable } from '@angular/core';

import { DocumentoGenerado, OpcionesDocumento, generarActa, generarComprobante } from '../pdf/documentos-pdf';
import { Acta, Comprobante } from './comercializadora-api';

/**
 * Puerta de las pantallas a los dos PDF del flujo (comprobante de egreso y acta de recibido).
 *
 * Es un servicio —y no una llamada directa a `documentos-pdf`— para que las pruebas de las
 * pantallas lo sustituyan: así ninguna prueba descarga un archivo ni abre el diálogo de impresión.
 */
@Injectable({ providedIn: 'root' })
export class DocumentosComercializadora {

  /** Comprobante de egreso de inventario de un envío. Por defecto lo descarga. */
  comprobante(datos: Comprobante, opciones: OpcionesDocumento = {}): DocumentoGenerado {
    return generarComprobante(datos, opciones);
  }

  /** Acta de recibido de un envío. Por defecto la descarga. */
  acta(datos: Acta, opciones: OpcionesDocumento = {}): DocumentoGenerado {
    return generarActa(datos, opciones);
  }
}
