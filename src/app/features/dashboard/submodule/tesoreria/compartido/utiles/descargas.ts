import { Observable, firstValueFrom } from 'rxjs';

import { ErrorApi, leerErrorApiDeDescarga } from '../../autorizaciones/utiles/errores';
import { descargarBlob } from '../../autorizaciones/utiles/formato';

/**
 * Pide un archivo al servidor (Excel como blob) y lo guarda. Devuelve `null` si todo fue bien o
 * el error ya leído (cuando se pide un blob, el cuerpo del error también llega como blob).
 *
 * @param guardar envoltura de la descarga del navegador; las pruebas pasan un espía
 */
export async function bajarArchivo(
  pedido: Observable<Blob>, nombre: string,
  guardar: (archivo: Blob, nombre: string) => void = descargarBlob,
  porDefecto = 'No se pudo descargar el archivo. Inténtalo de nuevo.',
): Promise<ErrorApi | null> {
  try {
    const archivo = await firstValueFrom(pedido);
    if (!archivo || archivo.size === 0) throw new Error('El archivo llegó vacío.');
    guardar(archivo, nombre);
    return null;
  } catch (e) {
    return leerErrorApiDeDescarga(e, porDefecto);
  }
}
