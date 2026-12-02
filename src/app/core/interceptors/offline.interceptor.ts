import {
  HttpErrorResponse,
  HttpEvent,
  HttpHandlerFn,
  HttpHeaders,
  HttpInterceptorFn,
  HttpRequest,
  HttpResponse,
} from '@angular/common/http';
import { inject } from '@angular/core';
import { Observable, from, throwError } from 'rxjs';
import { catchError, tap } from 'rxjs/operators';
import { NetworkStatusService } from '../services/network-status.service';
import { getLocalStorageItem } from '../utils/safe-storage';
import { claveCandidatoSinTipo, toCacheKey } from '../utils/cache-key';
import { puenteOffline } from '../offline/puente-offline';
import { SIN_COLA_OFFLINE } from '../turnos-api-base/nodo.interceptor';

/** Marca, solo local, de una lectura servida desde la caché del equipo. */
export const CABECERA_DESDE_CACHE = 'X-Desde-Cache-Local';

/**
 * Construye un HttpErrorResponse "fabricado" para que los callers offline
 * vean siempre la misma forma que un error de red real (status, statusText,
 * error). Antes el `from(persist())` propagaba un `Error` plano que rompía
 * los `error => Swal.fire(err.message)` de los componentes.
 */
const offlineErrorResponse = (req: HttpRequest<unknown>, message: string, cause?: unknown): HttpErrorResponse =>
  new HttpErrorResponse({
    error: { offlineQueue: false, message, cause: cause ? String(cause) : undefined },
    status: 0,
    statusText: 'Offline (no se pudo encolar)',
    url: req.urlWithParams,
  });

const isFormData = (body: unknown): body is FormData =>
  typeof FormData !== 'undefined' && body instanceof FormData;

const esBinario = (v: unknown): boolean =>
  (typeof Blob !== 'undefined' && v instanceof Blob)
  || v instanceof ArrayBuffer
  || ArrayBuffer.isView(v);

/** Cuerpos que `JSON.stringify` deja en "{}" o pierde: binarios, solos o en un campo de primer nivel. */
const noSerializableAJson = (body: unknown): boolean => {
  if (!body || typeof body !== 'object') return false;
  if (esBinario(body) || (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams)) return true;
  return Object.values(body as object).some(esBinario);
};

const fileToBase64 = (file: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onloadend = () => {
      const result = String(fr.result || '');
      // Solo el contenido base64 (sin "data:...;base64,").
      resolve(result.replace(/^data:[^;]+;base64,/, ''));
    };
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(file);
  });

// Tope por archivo individual al encolar offline. Para PDFs/escaneos grandes
// `FileReader.readAsDataURL` carga todo en RAM como string base64 (1.33×); con
// archivos de >50MB el renderer se cuelga sin throw y el usuario nunca se
// entera. Cap conservador: 25MB por archivo y 100MB en total para todo el
// FormData. El usuario debe tener red para subir archivos más grandes.
const MAX_OFFLINE_FILE_BYTES = 25 * 1024 * 1024;
const MAX_OFFLINE_TOTAL_BYTES = 100 * 1024 * 1024;

// Endpoints que NO deben encolarse offline. Reproducirlos después de un cambio
// de credenciales o sesión causa daño (login viejo se reproduce, refresh
// expirado, logout que cierra sesión nueva, etc.).
//
// También se excluyen DESCARGAS (responseType blob): si falla la red, no tiene
// sentido reencolar — la respuesta es un binario que el componente espera
// recibir AHORA. Reencolar oculta el error real al usuario y nunca le entrega
// el archivo.
const NEVER_QUEUE_PATHS = [
  '/gestion_admin/auth/login/',
  '/gestion_admin/auth/refresh/',
  '/gestion_admin/auth/logout/',
  '/gestion_admin/auth/register/',
  // 2026-11-08: TODO lo de la cuenta (recuperación por código, cambiar la clave, credenciales).
  // Encolado guardaba la clave nueva en claro en la cola y respondía un 200 falso: la persona
  // creía haberla cambiado. Desde que la clave inicial (= documento) ya no da sesión, la
  // recuperación es el único camino de entrada de esas cuentas: sin red tiene que fallar a la vista.
  '/gestion_admin/auth/',

  // Infraestructura: generar un informe tarde (al volver la red) no sirve de nada.
  '/api/v1/infra/',

  // Descargas binarias (ZIP, Excel, PDF generados): se devuelve Blob.
  '/gestion_documental/descargar-zip',
  '/EstadosRobots/descargar-zip',
  '/Robots/excel-antecedentes',
  '/Robots/full',                       // export
  '/gestion_documental/exportar',       // patrón genérico

  // Verificación de la foto por IA: la respuesta decide si se puede continuar
  // ya mismo; encolarla y devolver un 200 falso la daría por aprobada.
  '/biometria/foto/validar',

  // Salud (reunión 2026-10-05): radicados, recobros y liquidación de incapacidades. Reproducirlos
  // tarde desde la cola pisaría correcciones hechas mientras tanto (un radicado, una carga anulada):
  // sin red se falla y el usuario lo repite a conciencia.
  '/Incapacidades/v2/radicacion/',
  '/Incapacidades/v2/radicados/',
  '/Incapacidades/v2/recobros',
  '/Incapacidades/v2/liquidacion/',
  // Radicar desde el detalle (también en RECIBIDA desde 2026-10-07) y el paquete PDF: el diálogo
  // necesita la respuesta real; un 200 falso de la cola no trae `archivos` y lo rompería.
  '/radicar',
  '/pendiente-radicacion',
  '/radicacion/regenerar',

  // Seguridad: abrir una puerta, disparar una sirena, reconocer una alarma o hablar por un parlante
  // NUNCA se reproduce más tarde desde la cola (una puerta que se abre sola horas después). Sin red,
  // falla y el operador lo ve. Lo público (parlante, acuse) tampoco.
  '/api/v1/seguridad/',
  '/api/v1/public/seguridad/',

  // Tienda: la caja necesita la respuesta real (total, vueltas, aprobación de la pasarela) y
  // reproducir tarde un cobro, una autorización de bono mercado o una importación de catálogo
  // cobraría dos veces o pisaría cambios. Sin red, falla a la vista y se repite a conciencia.
  '/api/v1/store/ventas',
  '/api/v1/store/personas/',
  '/api/v1/store/cargas/',
  // MatIA: una pregunta, nota de voz o archivo respondido tarde ya no sirve.
  '/api/v1/store/tienda/asesor/',
  // Trabajo de campo: tiene SU propia cola (submodule/campo, con la hora real de la marcación,
  // selfie y audio en el teléfono). Si este interceptor también la encolara, una marcación
  // quedaría en dos colas y el 200 falso la sacaría de la buena.
  '/api/v1/comunicaciones/campo/',
  // Superficie pública de turnos (televisor, kiosco, QR): un latido o un turno reproducidos horas
  // después son falsos, y un tiquete con 200 falso sería una persona esperando un turno que no existe.
  '/api/v1/public/turnos/',
  // FinCore (contabilidad): un POST contable encolado devolvería un 200 falso y se reenviaría al
  // reconectar, contabilizando, aprobando o emitiendo dos veces.
  '/api/v1/fincore/',
  // Tesorería (2026-11-11): autorizar, ejecutar o anular un bono mueve el cupo de una persona. Encolado,
  // el mostrador vería un 200 falso, imprimiría una libranza de una autorización que no existe y la
  // operación entraría horas después, con otro cupo. Sin red, falla a la vista. Cubre las transacciones
  // de siempre y toda la API nueva (/v2: autorizaciones, ejecución, giros, programados, saldos, feria,
  // comercializadora). El resto de /gestion_tesoreria (consultas, personas) queda como estaba.
  '/gestion_tesoreria/transacciones/',
  '/gestion_tesoreria/v2/',
  // Sevenet (2026-11-18): generar paquetes, revisar o cerrar uno, aprobar un mapeo o etiquetar. Reproducidos
  // tarde desde la cola duplicarían paquetes o pisarían la revisión de otro auditor; sin red, falla a la vista.
  '/api/v1/sevenet/',
];

const isNeverQueueable = (url: string): boolean =>
  NEVER_QUEUE_PATHS.some(p => url.includes(p));

// Las peticiones que esperan un Blob/ArrayBuffer tampoco deben encolarse,
// sin importar la URL. Reencolar un POST que devuelve binario no sirve:
// el componente que pidió la descarga necesita el binario en su Observable,
// no un "se reintentará después".
const isBinaryResponse = (req: HttpRequest<unknown>): boolean =>
  req.responseType === 'blob' || req.responseType === 'arraybuffer';

// Identificador del usuario que encola la request. Si en el futuro otro usuario
// se loguea en el mismo equipo, el sync service usa este campo para no
// reproducir la cola del usuario anterior (evita ejecutar mutaciones con el
// token equivocado).
const getCurrentUserId = (): string | null => {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = getLocalStorageItem('user');
    if (!raw) return null;
    const u = JSON.parse(raw);
    return String(u?.numero_de_documento ?? u?.id ?? '') || null;
  } catch {
    return null;
  }
};

// Idempotency-Key reproducible: el backend (cuando lo soporte) puede deduplicar
// si la misma key se reproduce dos veces (por crash mid-replay). Vive durante
// toda la vida de la fila en sync_queue.
const generateIdempotencyKey = (): string => {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch { /* fallthrough */ }
  // Fallback razonable; no necesita ser criptográficamente fuerte, solo único.
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}-${Math.random().toString(36).slice(2, 10)}`;
};

export const offlineInterceptor: HttpInterceptorFn = (
  req: HttpRequest<unknown>,
  next: HttpHandlerFn
): Observable<HttpEvent<unknown>> => {
  const networkStatus = inject(NetworkStatusService);
  // El almacén offline de este entorno: SQLite dentro de Electron, IndexedDB en
  // el navegador y en el APK. Misma forma en los tres, así que aquí no cambia
  // nada más. Devuelve null cuando no hay ninguno (SSR) y el código ya lo trata.
  const electron = puenteOffline();

  // Las peticiones de sync replay NO deben re-encolarse si fallan
  if (req.headers.has('X-Offline-Sync')) {
    return next(req);
  }

  /**
   * Encola una request multipart cuyo body es FormData. Cada File se persiste
   * a disco vía IPC y solo su referencia (ruta + metadata) queda en SQLite.
   * Así no inflamos la DB con archivos pesados ni perdemos los binarios al
   * serializar (JSON.stringify(FormData) devolvía "{}" antes de este cambio).
   */
  const handleOfflineWriteMultipart = (request: HttpRequest<FormData>): Observable<HttpEvent<unknown>> => {
    if (!electron?.offline?.saveUpload || !electron?.db?.saveMultipartRequest) {
      return throwError(() => new Error('Sin conexión. Esta build no soporta uploads offline.'));
    }

    const formData = request.body as FormData;
    const formFields: { name: string; value: string }[] = [];
    const filesToStore: { fieldName: string; file: File }[] = [];

    let formDataValid = true;
    let validationError: Error | null = null;

    formData.forEach((value, key) => {
      if (!formDataValid) return;
      if (value instanceof Blob) {
        const file = value instanceof File ? value : new File([value], 'upload.bin');
        filesToStore.push({ fieldName: key, file });
      } else if (typeof value === 'string') {
        formFields.push({ name: key, value });
      } else {
        // Defensa: el caller pasó algo que no es string ni File. String(value)
        // produciría "[object Object]" y se reproduciría así. Mejor abortar.
        formDataValid = false;
        validationError = new Error(
          `Campo "${key}" del FormData no es string ni File (${typeof value}). No se puede encolar offline.`
        );
      }
    });

    if (!formDataValid && validationError) {
      return throwError(() => validationError as Error);
    }

    // Validación de tamaño antes de tocar disco. Sin este cap, archivos
    // grandes cuelgan el renderer en `fileToBase64` o crashean por OOM.
    let totalBytes = 0;
    for (const { file } of filesToStore) {
      if (file.size > MAX_OFFLINE_FILE_BYTES) {
        return throwError(() => new Error(
          `El archivo "${file.name}" pesa ${(file.size / 1024 / 1024).toFixed(1)} MB y excede el límite offline de ${MAX_OFFLINE_FILE_BYTES / 1024 / 1024} MB. Conéctate a la red para subirlo.`
        ));
      }
      totalBytes += file.size;
    }
    if (totalBytes > MAX_OFFLINE_TOTAL_BYTES) {
      return throwError(() => new Error(
        `El total de archivos (${(totalBytes / 1024 / 1024).toFixed(1)} MB) excede el límite offline de ${MAX_OFFLINE_TOTAL_BYTES / 1024 / 1024} MB.`
      ));
    }

    const idempotencyKey = generateIdempotencyKey();
    const userId = getCurrentUserId();

    const persist = async () => {
      const stored: { fieldName: string; fileName: string; mimeType: string | null; storedPath: string }[] = [];
      try {
        for (const { fieldName, file } of filesToStore) {
          const base64 = await fileToBase64(file);
          const res = await electron.offline.saveUpload({
            base64,
            fileName: file.name || 'upload.bin',
            mimeType: file.type || 'application/octet-stream',
          });
          if (!res?.success || !res.storedPath) {
            throw new Error(res?.error || 'No se pudo guardar el archivo offline');
          }
          stored.push({
            fieldName,
            fileName: file.name || 'upload.bin',
            mimeType: file.type || 'application/octet-stream',
            storedPath: res.storedPath,
          });
        }

        const saveRes = await electron.db.saveMultipartRequest({
          method: request.method,
          url: request.urlWithParams,
          // Content-Type se omite a propósito: al replay el browser lo regenera
          // con el boundary correcto para el nuevo FormData.
          headers: null,
          formFields,
          files: stored,
          idempotencyKey,
          userId,
        });
        if (!saveRes?.success) throw new Error(saveRes?.error || 'No se pudo guardar la request');

        window.dispatchEvent(new CustomEvent('offline-queue-updated'));
        // Evento rico para feedback al usuario (toast "guardado sin conexión").
        // Distinto de 'offline-queue-updated' (que solo refresca el contador):
        // este lleva metadata del envío para que la UI muestre un aviso claro.
        window.dispatchEvent(new CustomEvent('offline-write-queued', {
          detail: {
            method: request.method,
            url: request.urlWithParams,
            isMultipart: true,
            fileCount: stored.length,
            fileNames: stored.map(s => s.fileName),
          },
        }));
        // Negativo, como el JSON: un id positivo parecía una PK real y `offline-request-synced`
        // reconcilia por -queueId.
        return new HttpResponse({
          status: 200,
          body: { success: true, offlineQueue: true, id: -Math.abs(saveRes.id), _isOfflineMock: true },
        });
      } catch (e) {
        // Rollback: si falló a mitad de camino, borrar los archivos ya escritos
        // para no acumular huérfanos en disco.
        for (const s of stored) {
          electron.offline.deleteUpload(s.storedPath).catch(() => { /* noop */ });
        }
        throw e;
      }
    };

    return (from(persist()) as Observable<HttpEvent<unknown>>).pipe(
      catchError((err: unknown) => {
        // El persist puede fallar por: error de validación previa (size cap,
        // form fields raros), saveUpload del main rechazando (disco lleno,
        // tope total), o saveMultipartRequest del DB. En todos los casos
        // devolvemos un HttpErrorResponse status 0 para que el caller del
        // HttpClient lo trate como "no se pudo subir".
        const message = (err as any)?.message || 'No se pudo encolar el envío offline';
        return throwError(() => offlineErrorResponse(request, message, err));
      })
    );
  };

  const handleOfflineWrite = (request: HttpRequest<unknown>): Observable<HttpEvent<unknown>> => {
    if (isNeverQueueable(request.url)) {
      return throwError(() => new Error(
        'Esta operación requiere conexión y no puede encolarse offline.'
      ));
    }

    if (isFormData(request.body)) {
      return handleOfflineWriteMultipart(request as HttpRequest<FormData>);
    }
    // JSON.stringify los convierte en "{}": se encolaría «con éxito» un envío vacío y el archivo
    // se perdería. Mejor un error que el llamador ya sabe mostrar (I2).
    if (noSerializableAJson(request.body)) {
      return throwError(() => offlineErrorResponse(
        request, 'Sin conexión: este archivo no se puede guardar para subirlo después. Reintenta con red.',
      ));
    }
    if (electron && electron.db) {
      const idempotencyKey = generateIdempotencyKey();
      const userId = getCurrentUserId();

      // Persistencia AWAITED: si el INSERT falla (DB locked, disco lleno), la
      // promesa rechaza y la UI ve el error real en vez de un "guardado" falso
      // (antes el .then(...) era fire-and-forget).
      const persist = async (): Promise<HttpResponse<unknown>> => {
        const saveRes = await electron.db.saveRequestQueue({
          method: request.method,
          url: request.urlWithParams,
          body: request.body ? JSON.stringify(request.body) : null,
          // Headers no se persisten: replay cruza por los interceptors y se
          // re-aplican (Authorization, Content-Type). Antes JSON.stringify
          // aquí daba "{}" y era trampa para futuras refactors.
          headers: null,
          idempotencyKey,
          userId,
        });
        if (!saveRes?.success) {
          throw new Error(saveRes?.error || 'No se pudo guardar la request en la cola offline');
        }

        window.dispatchEvent(new CustomEvent('offline-queue-updated'));
        window.dispatchEvent(new CustomEvent('offline-write-queued', {
          detail: {
            method: request.method,
            url: request.urlWithParams,
            isMultipart: false,
            fileCount: 0,
            fileNames: [],
          },
        }));

        // El id real (negativo para distinguir de PKs reales) viene de la fila
        // recién insertada; antes era un random que no correspondía a nada.
        const fakeId = saveRes.id ? -Math.abs(saveRes.id) : -Math.floor(Math.random() * 1000000);
        let responseBody: any = { success: true, offlineQueue: true, id: fakeId, _isOfflineMock: true };
        if (request.body && typeof request.body === 'object') {
          const reqBody = request.body as any;
          responseBody = { ...reqBody, id: reqBody.id || fakeId, _isOfflineMock: true };
        }
        return new HttpResponse({ status: 200, body: responseBody });
      };

      return (from(persist()) as Observable<HttpEvent<unknown>>).pipe(
        catchError((err: unknown) => {
          const message = (err as any)?.message || 'No se pudo encolar el envío offline';
          return throwError(() => offlineErrorResponse(request, message, err));
        })
      );
    }

    return throwError(() => offlineErrorResponse(request, 'Offline. No se pudo guardar la petición.'));
  };

  const handleOfflineRead = (request: HttpRequest<unknown>): Observable<HttpEvent<unknown>> => {
    if (electron && electron.db) {
      const cacheKey = toCacheKey(request.urlWithParams);
      return new Observable<HttpEvent<unknown>>(observer => {
        const alterna = claveCandidatoSinTipo(cacheKey);
        electron.db.cacheGet(cacheKey).then(async (exacto: any) => {
          const cachedData = exacto ?? (alterna ? await electron.db.cacheGet(alterna) : null);
          if (cachedData) {
            console.log(`[Cache Hit] Sirviendo ${request.urlWithParams} desde cache local`);
            // La cabecera deja saber a quien descarga que esto NO vino del servidor (catalog-preload).
            observer.next(new HttpResponse({
              status: 200,
              body: cachedData,
              headers: new HttpHeaders({ [CABECERA_DESDE_CACHE]: '1' }),
            }));
            observer.complete();
          } else {
            observer.error(new Error('Sin conexion. No hay datos en cache para esta vista.'));
          }
        }).catch((err: any) => {
          observer.error(err);
        });
      });
    }

    return throwError(() => new Error('Sin conexion. No DB.'));
  };

  // Las requests "never-queueable" (auth + descargas binarias) saltan el
  // interceptor completo: pasan directo sin encolarse ni offline ni en retry.
  if (isNeverQueueable(req.urlWithParams) || isBinaryResponse(req) || req.context.get(SIN_COLA_OFFLINE)) {
    return next(req);
  }

  if (!networkStatus.isOnline) {
    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) {
      return handleOfflineWrite(req);
    }

    if (req.method === 'GET') {
      return handleOfflineRead(req);
    }

    return throwError(() => new Error('Sin conexion. Metodo no soportado offline.'));
  }

  return next(req).pipe(
    tap((event: HttpEvent<any>) => {
      if (event instanceof HttpResponse) {
        networkStatus.markOnline();

        if (req.method === 'GET' && electron && electron.db && event.body) {
          // Solo cacheamos respuestas JSON-serializables. Blobs/ArrayBuffers
          // se "stringificarían" como "{}" y corromperían el cache (sirviendo
          // un objeto vacío en vez del binario cuando se reusa offline).
          const isCacheable =
            req.responseType === 'json' &&
            !(event.body instanceof Blob) &&
            !(event.body instanceof ArrayBuffer) &&
            (typeof event.body === 'object' || Array.isArray(event.body));

          if (isCacheable) {
            const clave = toCacheKey(req.urlWithParams);
            const data = JSON.stringify(event.body);
            const alterna = claveCandidatoSinTipo(clave);
            electron.db.cacheSave({ url: clave, data })
              .catch((error: any) => console.warn('No se pudo cachear:', error));
            if (alterna) {
              electron.db.cacheSave({ url: alterna, data })
                .catch((error: any) => console.warn('No se pudo cachear:', error));
            }
          }
        }
      }
    }),
    catchError((error: HttpErrorResponse) => {
      if (error.status === 0) {
        networkStatus.markOffline();

        if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) {
          console.warn('Network call failed with status 0, queuing offline...', error);
          return handleOfflineWrite(req);
        }

        if (req.method === 'GET') {
          return handleOfflineRead(req);
        }
      }

      // Backend caído o reiniciándose (502/503/504 del gateway): la red está bien, así que no se
      // marca offline ni se encolan escrituras, pero una lectura puede salir de la caché local.
      // Sin copia en caché se devuelve el error original, no el de "sin conexión".
      if (req.method === 'GET' && [502, 503, 504].includes(error.status)) {
        return handleOfflineRead(req).pipe(catchError(() => throwError(() => error)));
      }

      return throwError(() => error);
    })
  );
};
