import { Injectable, inject } from '@angular/core';
import { Observable, catchError, defer, from, of, switchMap, tap, throwError } from 'rxjs';
import { esAppInstalada } from '../security/plataforma.util';
import { isOfflineQueued } from '../utils/offline-response';
import { ALMACENES, guardar, leer } from './bd-local';
import { Cifrado, CifradoLocalService } from './cifrado-local.service';

interface FilaCaso { datos: Cifrado; guardado: string }
interface FilaArchivo { datos: Cifrado; mime: string; guardado: string }

/**
 * Datos del caso en el equipo, cifrados (I7). Los llena la lectura en línea; el conjunto
 * `casos` del motor de sync entra por `FuenteDatosGcdService`. En un navegador común no se escribe PII: el
 * almacenamiento de casos es para las apps instaladas (Electron, APK).
 */
@Injectable({ providedIn: 'root' })
export class CasoLocalService {
  private readonly cifrado = inject(CifradoLocalService);

  async leer<T>(clave: string): Promise<T | null> {
    const f = await leer<FilaCaso>(ALMACENES.casos, clave);
    return f ? this.cifrado.descifrarJson<T>(f.datos, `caso:${clave}`) : null;
  }

  async escribir(clave: string, valor: unknown): Promise<void> {
    await guardar(ALMACENES.casos, clave, {
      datos: await this.cifrado.cifrarJson(valor, `caso:${clave}`), guardado: new Date().toISOString(),
    } satisfies FilaCaso);
  }

  async leerArchivo(clave: string): Promise<{ bytes: Uint8Array; mime: string } | null> {
    const f = await leer<FilaArchivo>(ALMACENES.archivos, clave);
    return f ? { bytes: await this.cifrado.descifrar(f.datos, `archivo:${clave}`), mime: f.mime } : null;
  }

  async escribirArchivo(clave: string, bytes: Uint8Array, mime: string): Promise<void> {
    await guardar(ALMACENES.archivos, clave, {
      datos: await this.cifrado.cifrar(bytes, `archivo:${clave}`), mime, guardado: new Date().toISOString(),
    } satisfies FilaArchivo);
  }

  /**
   * Con red responde lo mismo que antes y deja copia; sin red o si la red falla, responde
   * la copia. Si no hay copia, el error original sigue su camino: cada pantalla ya sabe
   * manejarlo. Una respuesta falsa de la cola vieja nunca se guarda como dato.
   */
  conRespaldo<T>(clave: string, red: () => Observable<T>): Observable<T> {
    const local$ = defer(() => from(this.leer<T>(clave).catch(() => null)));
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return local$.pipe(switchMap((v) => (v != null ? of(v) : red())));
    }
    return red().pipe(
      tap((v) => {
        if (esAppInstalada() && v != null && !isOfflineQueued(v)) {
          this.escribir(clave, v).catch((e) => console.warn('[documentos-offline] sin copia local', clave, e));
        }
      }),
      catchError((err) => local$.pipe(switchMap((v) => (v != null ? of(v) : throwError(() => err))))),
    );
  }
}
