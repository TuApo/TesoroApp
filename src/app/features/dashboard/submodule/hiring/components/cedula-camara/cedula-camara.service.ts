import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, firstValueFrom } from 'rxjs';
import { environment } from '@/environments/environment';
import { GestionDocumentalService } from '../../service/gestion-documental/gestion-documental.service';
import type { CarasCedula } from '../../../document-management/components/document-scan-dialog/caras-cedula.util';
import { Cara, CedulaArmada, PasoCedula, TIPO_CARA, interpretarArmado } from './cedula-camara.util';
import { identidadDoc } from '@/app/shared/utils/tipo-doc.util';

/** Falla en un paso concreto: el componente arma el mensaje con `mensajeFallo`. */
export class FalloCedulaCamara extends Error {
  constructor(readonly paso: PasoCedula, readonly causa: unknown, mensaje?: string) {
    super(mensaje ?? `Falló el paso ${paso}`);
  }
}

/**
 * Sube las dos caras del documento de identidad y pide la hoja carta al 150 %.
 *
 * Las caras van por `documentosPruebas` con `typeName` (el mismo camino que el
 * formulario de vacantes del portal): ms-documents las reconoce como caras y, al
 * llegar la segunda, arma solo la ampliada en el tipo 29 CEDULA. Después se llama
 * `cedula-ampliada/{owner}` explícitamente: es idempotente, devuelve el id de la
 * hoja (YA_ESTABA) y, si el armado automático falló, la arma ahí (CREADA).
 *
 * Identidad = (tipo, número) (ADR-010): `owner_id` viaja limpio (sin la X de los no-CC, que
 * ya no se escribe) y `tipo_documento` canónico, igual que al leer el tipo 29 y al llamar
 * `armarCedulaAmpliada`.
 */
@Injectable({ providedIn: 'root' })
export class CedulaCamaraService {
  private readonly http = inject(HttpClient);
  private readonly docSvc = inject(GestionDocumentalService);
  private readonly apiUrl = environment.apiUrl;

  /**
   * Última hoja armada con la cámara, desde CUALQUIER sitio (Contratación, ficha…).
   * La tarjeta "Documento de identidad" la escucha para refrescarse aunque la foto
   * se haya tomado desde otra pestaña.
   */
  readonly ultimaArmada = signal<CedulaArmada | null>(null);

  /** Sube una cara. Ruta con barra final, igual que el portal. */
  subirCara(cedula: string, cara: Cara, archivo: File, contrasena = false,
            tipoDoc?: string | null): Observable<{ ok?: boolean; documentId?: number }> {
    const { numero, tipo } = identidadDoc(cedula, tipoDoc);
    const fd = new FormData();
    fd.append('file', archivo, archivo.name);
    fd.append('owner_id', numero);
    if (tipo) fd.append('tipo_documento', tipo);
    const doc = contrasena ? 'Contraseña Registraduría' : 'Documento de identidad';
    fd.append('title', `${doc} ${cara === 'frente' ? 'frente' : 'reverso'}`);
    fd.append('typeName', TIPO_CARA[cara]);
    // Contraseña: el servidor la guarda tal cual (no es una tarjeta ID-1 y la IA de cédula la rechaza).
    if (contrasena) fd.append('documento', 'CONTRASENA');
    return this.http.post<{ ok?: boolean; documentId?: number }>(
      `${this.apiUrl}/gestion_documental/documentosPruebas/`, fd);
  }

  /**
   * Frente → reverso → hoja al 150 %, en ese orden (el reverso dispara el armado
   * en el servidor). `alPaso` avisa en qué va para pintar el progreso.
   */
  async subirYArmar(cedula: string, caras: CarasCedula,
                    alPaso: (paso: PasoCedula) => void = () => { },
                    tipoDoc?: string | null): Promise<CedulaArmada> {
    // `cedula` tal como la tiene la pantalla (con eso compara quien escucha `ultimaArmada`);
    // al servidor va la pareja (tipo canónico, número limpio).
    const enPantalla = String(cedula ?? '').trim();
    const { numero: owner, tipo } = identidadDoc(enPantalla, tipoDoc);
    if (!owner) throw new FalloCedulaCamara('frente', null, 'Sin documento de la persona');

    alPaso('frente');
    try {
      await firstValueFrom(this.subirCara(owner, 'frente', caras.frente, !!caras.contrasena, tipo));
    } catch (e) {
      throw new FalloCedulaCamara('frente', e);
    }

    alPaso('reverso');
    try {
      await firstValueFrom(this.subirCara(owner, 'reverso', caras.reverso, !!caras.contrasena, tipo));
    } catch (e) {
      throw new FalloCedulaCamara('reverso', e);
    }
    // Ya hay documentos nuevos de esta cédula: lo cacheado no sirve.
    this.docSvc.invalidarDocumentos(owner);

    alPaso('armando');
    let respuesta: unknown;
    try {
      respuesta = await firstValueFrom(this.docSvc.armarCedulaAmpliada(owner, tipo));
    } catch (e) {
      throw new FalloCedulaCamara('armando', e);
    }
    const r = interpretarArmado(respuesta);
    if (!r.ok || r.id === null) throw new FalloCedulaCamara('armando', null, r.mensaje);

    this.docSvc.invalidarDocumentos(owner);
    const armada: CedulaArmada = { cedula: enPantalla, id: r.id, estado: r.estado };
    this.ultimaArmada.set(armada);
    return armada;
  }
}
