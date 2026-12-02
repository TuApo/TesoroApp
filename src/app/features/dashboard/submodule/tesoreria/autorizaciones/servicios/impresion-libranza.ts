import { Injectable, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom, timeout } from 'rxjs';

import {
  DatosLibranza, OpcionesLibranza, ResultadoLibranza, faltantesDeLibranza, generarLibranza,
} from '../libranza/libranza-pdf';
import { DatosVistaPrevia, VistaPreviaLibranza } from '../libranza/vista-previa-libranza';
import { ErrorVisible, esResultadoIncierto, leerErrorApi } from '../utiles/errores';
import { FirmasLibranzaApi } from '../../libranza-firmada/firmas-libranza-api';
import { ProductosEspecialesApi } from '../../condiciones/servicios/productos-especiales-api';
import { AutorizacionesApi } from './autorizaciones-api';

interface Preparada {
  datos: DatosLibranza;
  conDatosDePantalla: boolean;
  firma: OpcionesLibranza['firma'];
  productoImagen: string | null;
}

export interface LibranzaImpresa extends ResultadoLibranza {
  /** `true` si el servidor no entregó los datos y se usaron los que había en pantalla. */
  conDatosDePantalla: boolean;
}

/**
 * Imprime (o reimprime) la libranza de una autorización.
 *
 * Los datos salen del servidor (`GET /v2/autorizaciones/{id}/libranza`), que es quien sabe la
 * empresa, el centro de costo y el monto en letras. Si esa consulta falla y quien llama tiene
 * los datos en pantalla (recién autorizó), se imprime con esos: la autorización ya está hecha y
 * la persona no puede irse del mostrador sin el papel para firmar.
 *
 * T-A2 (reunión 24-nov): `vistaPrevia` arma la MISMA libranza y la muestra antes de imprimir o descargar (el
 * «ojito», como en incapacidades). T-A3: si el bono lleva producto especial, sale con su foto, nombre y categoría.
 */
@Injectable({ providedIn: 'root' })
export class ImpresionLibranza {

  private readonly api = inject(AutorizacionesApi);
  private readonly firmas = inject(FirmasLibranzaApi);
  private readonly productos = inject(ProductosEspecialesApi);
  private readonly dialogo = inject(MatDialog);

  async imprimir(
    transaccionId: number, opciones: OpcionesLibranza = {}, respaldo?: DatosLibranza | null,
  ): Promise<LibranzaImpresa> {
    const { datos, conDatosDePantalla, firma, productoImagen } = await this.preparar(transaccionId, opciones, respaldo);
    const resultado = await generarLibranza(datos, { ...opciones, firma, productoImagen });
    return { ...resultado, conDatosDePantalla };
  }

  /**
   * T-A2: genera la libranza sin imprimirla ni descargarla y la muestra en una ventana con «Imprimir» y
   * «Descargar». Devuelve lo mismo que `imprimir` (cuando la ventana ya está abierta).
   */
  async vistaPrevia(
    transaccionId: number, opciones: OpcionesLibranza = {}, respaldo?: DatosLibranza | null,
  ): Promise<LibranzaImpresa> {
    const preparada = await this.preparar(transaccionId, opciones, respaldo);
    return this.mostrar(preparada, opciones);
  }

  /**
   * Con los datos ya pedidos al servidor (el historial los pide él mismo): completa firma y foto del producto e
   * imprime, descarga (según `opciones.salida`) o, con `vista`, abre la vista previa.
   */
  async desdeDatos(datos: DatosLibranza, opciones: OpcionesLibranza = {}, vista = false): Promise<LibranzaImpresa> {
    const preparada = await this.completar(datos, false, opciones);
    if (vista) return this.mostrar(preparada, opciones);
    const resultado = await generarLibranza(preparada.datos, { ...opciones, firma: preparada.firma, productoImagen: preparada.productoImagen });
    return { ...resultado, conDatosDePantalla: false };
  }

  private async mostrar(
    { datos, conDatosDePantalla, firma, productoImagen }: Preparada, opciones: OpcionesLibranza,
  ): Promise<LibranzaImpresa> {
    const resultado = await generarLibranza(datos, { ...opciones, firma, productoImagen, salida: 'ninguna' });
    const data: DatosVistaPrevia = {
      doc: resultado.doc,
      nombreArchivo: resultado.nombreArchivo,
      titulo: `Libranza ${datos.codigo}`,
      persona: datos.persona?.nombre ?? null,
      conDatosDePantalla,
      producto: datos.producto_especial ?? null,
      productoImagen,
    };
    this.dialogo.open(VistaPreviaLibranza, {
      data, width: '920px', maxWidth: '96vw', maxHeight: '94vh', autoFocus: 'dialog', ariaLabel: data.titulo,
    });
    return { ...resultado, conDatosDePantalla };
  }

  private async preparar(
    transaccionId: number, opciones: OpcionesLibranza, respaldo?: DatosLibranza | null,
  ): Promise<Preparada> {
    let datos: DatosLibranza;
    let conDatosDePantalla = false;
    try {
      datos = await firstValueFrom(this.api.libranza(transaccionId));
    } catch (e) {
      // El respaldo es solo para cuando el servidor NO entrega los datos: no responde, o pide esperar por el
      // límite de consultas (429 `DEMASIADAS_CONSULTAS`, L-T-AUD: la autorización ya quedó hecha). Si respondió
      // que no (403, 404…), imprimir con lo de pantalla sería sacar un papel que el servidor no reconoce.
      const error = leerErrorApi(e);
      if (!respaldo || !(esResultadoIncierto(error) || error.codigo === 'DEMASIADAS_CONSULTAS')) throw e;
      datos = respaldo;
      conDatosDePantalla = true;
    }
    return this.completar(datos, conDatosDePantalla, opciones, transaccionId);
  }

  private async completar(
    datos: DatosLibranza, conDatosDePantalla: boolean, opciones: OpcionesLibranza, id: number | null = datos.id ?? null,
  ): Promise<Preparada> {
    // Reimprimir desde un listado puede caer sobre una autorización que ya se anuló: no hay papel que firmar.
    if (String(datos.estado ?? '').toUpperCase() === 'ANULADA') {
      throw new ErrorVisible('Esa autorización está anulada: ya no tiene libranza para firmar.', 'ANULADA');
    }
    const faltan = faltantesDeLibranza(datos);
    if (faltan.length) {
      throw new ErrorVisible(
        `No se imprimió la libranza porque falta ${faltan.join(', ')}. Reimprímela desde el historial cuando el servidor responda.`,
        'LIBRANZA_INCOMPLETA');
    }
    // T10 (modo prueba): si la persona firmó en pantalla, la firma sale en la libranza. Si no hay, o el servidor no
    // responde, la libranza sale como siempre, con la línea en blanco para firmar a mano.
    // Con datos de pantalla (el servidor no respondió) no se pregunta: sería esperar otra vez en el mostrador.
    const firma = opciones.firma !== undefined ? opciones.firma
      : conDatosDePantalla || id === null ? null : await this.firmas.firmaParaLibranza(id);
    const productoImagen = opciones.productoImagen !== undefined ? opciones.productoImagen
      : conDatosDePantalla ? null : await this.fotoDelProducto(datos);
    return { datos, conDatosDePantalla, firma, productoImagen };
  }

  /** T-A3: la foto del producto especial en JPEG sobre blanco (como la pide el PDF), o `null` sin decir nada. */
  private async fotoDelProducto(datos: DatosLibranza): Promise<string | null> {
    const p = datos.producto_especial;
    if (!p?.tiene_imagen || p.id === null || p.id === undefined) return null;
    try {
      const blob = await firstValueFrom(this.productos.imagen(p.id, p.imagen_version ?? 0).pipe(timeout(5000)));
      return await comoJpegBlanco(blob);
    } catch {
      return null;
    }
  }
}

/** Una imagen (JPG, PNG o WebP) como JPEG `data:` sobre fondo blanco, de 360 px de lado como mucho. */
export async function comoJpegBlanco(blob: Blob, lado = 360): Promise<string | null> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return null;
  try {
    const img = await createImageBitmap(blob);
    const escala = Math.min(1, lado / Math.max(img.width, img.height));
    const ancho = Math.max(1, Math.round(img.width * escala));
    const alto = Math.max(1, Math.round(img.height * escala));
    // Cuadrada y centrada: el bloque del PDF reserva un cuadro.
    const caja = Math.max(ancho, alto);
    const lienzo = document.createElement('canvas');
    lienzo.width = caja;
    lienzo.height = caja;
    const ctx = lienzo.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, caja, caja);
    ctx.drawImage(img, Math.round((caja - ancho) / 2), Math.round((caja - alto) / 2), ancho, alto);
    return lienzo.toDataURL('image/jpeg', 0.86);
  } catch {
    return null;
  }
}
