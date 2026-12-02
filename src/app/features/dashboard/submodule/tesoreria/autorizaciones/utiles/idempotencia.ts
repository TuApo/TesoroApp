/**
 * Clave de idempotencia de un envío (`clave_idempotencia` de la API v2).
 *
 * Una clave por INTENTO de envío de un formulario: si la cajera reintenta exactamente lo mismo
 * (porque no llegó respuesta, por ejemplo) viaja la misma clave y el servidor puede reconocer que
 * es la misma operación; en cuanto cambia algún dato, la clave es otra.
 */
/** Lo que se guarda de un intento sin respuesta clara, para retomarlo tras recargar la página. */
export interface IntentoGuardado<T = unknown> {
  clave: string;
  /** Lo que se envió, tal cual (el reintento va con esto, no con el formulario). */
  enviado: T;
  /** Cuándo se envió (ISO). */
  en: string;
}

export class ClaveDeEnvio {
  private huella: string | null = null;
  private clave = '';

  /**
   * @param almacen Nombre bajo el que se guarda en `sessionStorage` el intento que quede SIN respuesta
   *   clara, para que un F5 o cerrar la pestaña no lo pierdan (sin nombre no se guarda nada).
   */
  constructor(private readonly almacen: string | null = null) {}

  /** Clave para estos datos: la misma mientras no cambien. */
  para(datos: unknown): string {
    const huella = JSON.stringify(datos);
    if (huella !== this.huella || !this.clave) {
      this.huella = huella;
      this.clave = nuevoUuid();
    }
    return this.clave;
  }

  /** Clave vigente (la del último `para`), o `''`. */
  actual(): string {
    return this.clave;
  }

  /** El envío terminó bien (o se cambió de persona): el siguiente es otra operación. También se borra lo guardado. */
  olvidar(): void {
    this.huella = null;
    this.clave = '';
    this.borrarIntento();
  }

  /** El envío quedó sin respuesta clara: se guarda con su clave hasta saber cómo quedó. */
  guardarIntento<T>(enviado: T): void {
    if (!this.almacen || !this.clave) return;
    const intento: IntentoGuardado<T> = { clave: this.clave, enviado, en: new Date().toISOString() };
    try { sessionStorage.setItem(this.almacen, JSON.stringify(intento)); } catch { /* sin almacenamiento: queda en memoria */ }
  }

  /** El intento pendiente que dejó una recarga de la página, si lo hay. Retoma su clave. */
  retomarIntento<T>(): IntentoGuardado<T> | null {
    if (!this.almacen) return null;
    let intento: IntentoGuardado<T> | null = null;
    try {
      const crudo = sessionStorage.getItem(this.almacen);
      intento = crudo ? JSON.parse(crudo) as IntentoGuardado<T> : null;
    } catch { intento = null; }
    if (!intento || typeof intento.clave !== 'string' || !intento.clave) return null;
    this.clave = intento.clave;
    this.huella = null;
    return intento;
  }

  borrarIntento(): void {
    if (!this.almacen) return;
    try { sessionStorage.removeItem(this.almacen); } catch { /* nada que borrar */ }
  }
}

/** UUID v4. `crypto.randomUUID` solo existe en contextos seguros; si falta, se arma a mano. */
export function nuevoUuid(): string {
  const c = typeof crypto !== 'undefined' ? crypto : null;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
