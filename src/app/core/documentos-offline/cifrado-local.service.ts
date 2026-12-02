import { Injectable, inject } from '@angular/core';
import { DeviceKeyService, SelloDispositivo } from '../security/device-key.service';
import { ALMACENES, guardar, leer } from './bd-local';

/** Bytes cifrados en reposo. AES-GCM con ArrayBuffer directo: en base64 un PDF pesaría un tercio más. */
export interface Cifrado { iv: Uint8Array; ct: ArrayBuffer }

const CLAVE = 'llave-datos';
const AAD_LLAVE = 'tuapo.documentos-offline.v1';

/**
 * I7: documentos, biometría y PII cifrados con una llave de datos envuelta por
 * `DeviceKeyService` (DPAPI/Keychain en Electron, llave no extraíble en el resto).
 *
 * Si la llave envuelta ya existe y no abre, se lanza: generar otra dejaría ilegible lo
 * pendiente sin avisar. Lo que no se pueda abrir sigue guardado y se reporta.
 */
@Injectable({ providedIn: 'root' })
export class CifradoLocalService {
  private readonly dispositivo = inject(DeviceKeyService);
  private llave: Promise<CryptoKey> | null = null;

  private obtener(): Promise<CryptoKey> {
    this.llave ??= this.cargar().catch((e) => { this.llave = null; throw e; });
    return this.llave;
  }

  private async cargar(): Promise<CryptoKey> {
    const sello = await leer<SelloDispositivo>(ALMACENES.meta, CLAVE);
    let cruda: Uint8Array;
    if (sello) {
      cruda = await this.dispositivo.desenvolver(sello, AAD_LLAVE);
    } else {
      cruda = crypto.getRandomValues(new Uint8Array(32));
      await guardar(ALMACENES.meta, CLAVE, await this.dispositivo.envolver(cruda, AAD_LLAVE));
    }
    const copia = cruda.buffer.slice(cruda.byteOffset, cruda.byteOffset + cruda.byteLength) as ArrayBuffer;
    return crypto.subtle.importKey('raw', copia, 'AES-GCM', false, ['encrypt', 'decrypt']);
  }

  async cifrar(datos: Uint8Array, contexto: string): Promise<Cifrado> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv as BufferSource, additionalData: new TextEncoder().encode(contexto) },
      await this.obtener(), datos as BufferSource);
    return { iv, ct };
  }

  /** Lanza si la llave no corresponde o el blob fue alterado: nunca devuelve basura. */
  async descifrar(c: Cifrado, contexto: string): Promise<Uint8Array> {
    return new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: c.iv as BufferSource, additionalData: new TextEncoder().encode(contexto) },
      await this.obtener(), c.ct));
  }

  async cifrarJson(v: unknown, contexto: string): Promise<Cifrado> {
    return this.cifrar(new TextEncoder().encode(JSON.stringify(v)), contexto);
  }

  async descifrarJson<T>(c: Cifrado, contexto: string): Promise<T> {
    return JSON.parse(new TextDecoder().decode(await this.descifrar(c, contexto))) as T;
  }
}
