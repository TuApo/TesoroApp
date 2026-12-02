import { Injectable, inject } from '@angular/core';
import { ALMACENES, borrar, deDataUri, guardar, leer, porIndice, sha256Hex, todos, uuid } from '../bd-local';
import { Cifrado, CifradoLocalService } from '../cifrado-local.service';
import { SYNC_DOCUMENTOS, TIPO_BIOMETRIA } from '../puerto-sync';
import { ControlHuella, controlarHuellaDataUrl } from './calidad-huella';

export type TipoBiometria = 'firma' | 'huella' | 'foto';

/**
 * EN_EQUIPO: guardada, falta subir (I2). VOLVER_A_CAPTURAR: el servidor la rechazó
 * (422 HUELLA_NO_VALIDA) y la persona debe repetir; la imagen rechazada no se borra (I4).
 */
export type EstadoCaptura = 'EN_EQUIPO' | 'CONFIRMADA' | 'VOLVER_A_CAPTURAR' | 'RECHAZADA';

export interface ConsentimientoSellado {
  consentimiento_hash: string;
  consentimiento_version: string;
  consentimiento_timestamp: string;
  user_agent: string;
}

export interface CapturaLocal {
  id: string; casoId: string; cedula: string; tipo: TipoBiometria; mime: string; sha256: string; bytes: number;
  capturadoEn: string; estado: EstadoCaptura; opId: string; mensaje?: string; encolado: boolean; confirmadaEn?: string;
  payload: Record<string, unknown>;
  control?: ControlHuella;
  datos: Cifrado;
}

export interface EntradaCaptura {
  casoId: string; cedula: string; tipo: TipoBiometria; mime: string; bytes: Uint8Array;
  consentimiento?: ConsentimientoSellado;
  control?: ControlHuella;
  /** empresa, dedo, origen, dispositivo…: los mismos campos de `uploadHuella`. */
  meta?: Record<string, string | undefined>;
}

/**
 * Sella el consentimiento en el equipo con la hora de aceptación: al subir, días después,
 * sigue diciendo qué texto se aceptó y cuándo. Misma fórmula que hiring-questions para que
 * el servidor lo trate igual: sha-256 de cédula + texto + timestamp ISO.
 */
export async function sellarConsentimiento(
  cedula: string, texto: string, version: string, ahora = new Date(),
): Promise<ConsentimientoSellado> {
  const consentimiento_timestamp = ahora.toISOString();
  return {
    consentimiento_hash: await sha256Hex(new TextEncoder().encode(String(cedula) + texto + consentimiento_timestamp)),
    consentimiento_version: version, consentimiento_timestamp,
    user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
  };
}

/**
 * Firma, huella y foto capturadas sin red. Devuelven siempre una captura EN_EQUIPO: la UI
 * dice «guardada en el equipo, falta subir» y no depende de ninguna respuesta HTTP.
 * Una huella que no pasa el control local se guarda igual si la persona insiste: decide el
 * servidor, y perder una captura real por una estimación local sería peor.
 */
@Injectable({ providedIn: 'root' })
export class CapturaBiometricaService {
  private readonly cifrado = inject(CifradoLocalService);
  private readonly sync = inject(SYNC_DOCUMENTOS);

  private ctx = (id: string) => `captura:${id}`;

  controlarHuella(dataUrl: string): Promise<ControlHuella> {
    return controlarHuellaDataUrl(dataUrl);
  }

  async registrar(e: EntradaCaptura): Promise<CapturaLocal> {
    const id = uuid();
    const opId = uuid();
    const sha256 = await sha256Hex(e.bytes);
    const capturadoEn = new Date().toISOString();
    const captura: CapturaLocal = {
      id, opId, casoId: e.casoId, cedula: e.cedula, tipo: e.tipo, mime: e.mime, sha256, bytes: e.bytes.length,
      capturadoEn, estado: 'EN_EQUIPO', encolado: false, control: e.control,
      payload: { numero_documento: e.cedula, tipo: e.tipo, image_hash: sha256, captura_id: id, ...e.consentimiento, ...e.meta },
      datos: await this.cifrado.cifrar(e.bytes, this.ctx(id)),
    };
    await guardar(ALMACENES.capturas, id, captura);
    return this.encolar(captura, e.bytes);
  }

  private async encolar(c: CapturaLocal, bytes: Uint8Array): Promise<CapturaLocal> {
    try {
      await this.sync.encolar({
        op_id: c.opId, tipo: TIPO_BIOMETRIA, caso_id: c.casoId, capturado_en: c.capturadoEn, payload: c.payload,
        archivos: [{ datos: bytes, tipo: c.tipo.toUpperCase(), nombre: `${c.tipo}.png`, mime: c.mime }],
      });
      const encolada = { ...c, encolado: true };
      await guardar(ALMACENES.capturas, c.id, encolada);
      return encolada;
    } catch (e) {
      console.warn('[documentos-offline] motor de sync no disponible; la captura queda en el equipo', e);
      return c;
    }
  }

  async reintentarEncolado(): Promise<number> {
    const faltan = (await todos<CapturaLocal>(ALMACENES.capturas)).filter((c) => !c.encolado && c.estado === 'EN_EQUIPO');
    for (const c of faltan) await this.encolar(c, await this.leerBytes(c));
    return faltan.length;
  }

  /** Plan §4: biometría, 24 h tras confirmarse. Lo rechazado y lo pendiente no se toca (I1). */
  async reciclar(graciaMs = 24 * 3600_000, ahora = Date.now()): Promise<number> {
    const viejas = (await todos<CapturaLocal>(ALMACENES.capturas)).filter((c) =>
      c.estado === 'CONFIRMADA' && !!c.confirmadaEn && ahora - Date.parse(c.confirmadaEn) >= graciaMs);
    for (const c of viejas) await borrar(ALMACENES.capturas, c.id);
    return viejas.length;
  }

  registrarDataUrl(e: Omit<EntradaCaptura, 'bytes' | 'mime'> & { dataUrl: string }): Promise<CapturaLocal> {
    const mime = /^data:([^;,]+)/.exec(e.dataUrl)?.[1] ?? 'image/png';
    return this.registrar({ ...e, mime, bytes: deDataUri(e.dataUrl) });
  }

  /** La captura vigente de ese tipo: la más reciente que no se haya rechazado. */
  async vigente(cedula: string, tipo: TipoBiometria): Promise<CapturaLocal | null> {
    const lista = await porIndice<CapturaLocal>(ALMACENES.capturas, 'cedula', cedula);
    return lista.filter((c) => c.tipo === tipo && (c.estado === 'EN_EQUIPO' || c.estado === 'CONFIRMADA'))
      .sort((a, b) => b.capturadoEn.localeCompare(a.capturadoEn))[0] ?? null;
  }

  async leerBytes(c: Pick<CapturaLocal, 'id'>): Promise<Uint8Array> {
    const f = await leer<CapturaLocal>(ALMACENES.capturas, c.id);
    if (!f) throw new Error(`Captura ${c.id} no está en el equipo`);
    return this.cifrado.descifrar(f.datos, this.ctx(c.id));
  }

  /** Para pintar en pantalla o pasar a los generadores, que aceptan data URL. */
  async comoDataUrl(c: CapturaLocal): Promise<string> {
    const b = await this.leerBytes(c);
    const trozos: string[] = [];
    for (let i = 0; i < b.length; i += 0x8000) trozos.push(String.fromCharCode(...b.subarray(i, i + 0x8000)));
    return `data:${c.mime};base64,${btoa(trozos.join(''))}`;
  }

  /** Respuesta por operación. 422 de huella → volver a capturar. */
  async aplicarRespuesta(opId: string, estado: string, codigo?: string, mensaje?: string): Promise<void> {
    const c = (await todos<CapturaLocal>(ALMACENES.capturas)).find((x) => x.opId === opId);
    if (!c) return;
    if (estado === 'APLICADA' || estado === 'DUPLICADA') {
      await guardar(ALMACENES.capturas, c.id, { ...c, estado: 'CONFIRMADA', confirmadaEn: new Date().toISOString() });
    } else {
      const nuevo: EstadoCaptura = codigo === 'HUELLA_NO_VALIDA' ? 'VOLVER_A_CAPTURAR' : 'RECHAZADA';
      await guardar(ALMACENES.capturas, c.id, { ...c, estado: nuevo, mensaje });
    }
  }

  async porRecapturar(cedula?: string): Promise<CapturaLocal[]> {
    return (await todos<CapturaLocal>(ALMACENES.capturas))
      .filter((c) => c.estado === 'VOLVER_A_CAPTURAR' && (!cedula || c.cedula === cedula));
  }
}
