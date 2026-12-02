'use strict';
/**
 * Cliente de la nube (§9.1 y §9.2). Todas las conexiones las inicia el nodo.
 * Firma: hex HMAC-SHA256(utf8(sha256hex(secreto)), "METODO\nRUTA\nQUERY\nFECHA\nsha256hex(cuerpo)").
 */
const fs = require('node:fs');
const { hmac, sha256 } = require('../lib/util');

const BASE = '/api/v1/turnos/nodos';

class ErrorNube extends Error {
  constructor(mensaje, { status = null, red = false, cuerpo = null } = {}) {
    super(mensaje);
    this.status = status;
    this.red = red; // true: no hubo respuesta. Es lo único que cuenta como "se cayó internet".
    this.cuerpo = cuerpo;
  }
}

class Nube {
  constructor({ url, nodoId = null, secreto = null, timeoutMs = 8000, fetchFn = fetch }) {
    this.url = String(url || '').replace(/\/+$/, '');
    this.nodoId = nodoId;
    this.secreto = secreto;
    this.timeoutMs = timeoutMs;
    this.fetch = fetchFn;
    this.desfaseSeg = 0; // reloj del PC menos reloj de la nube; lo corrige FECHA_FUERA_DE_VENTANA
  }

  cabeceras(metodo, ruta, cuerpo) {
    if (!this.secreto) return {};
    const fecha = String(Math.floor(Date.now() / 1000) + this.desfaseSeg);
    const [camino, query = ''] = ruta.split('?');
    return {
      'X-Nodo-Fecha': fecha,
      'X-Nodo-Firma': hmac(sha256(this.secreto), `${metodo}\n${camino}\n${query}\n${fecha}\n${sha256(cuerpo || '')}`),
    };
  }

  async crudo(metodo, ruta, { cuerpo = null, cabeceras = {}, firmar = true, timeoutMs = this.timeoutMs } = {}) {
    const texto = cuerpo == null ? '' : JSON.stringify(cuerpo);
    const h = { ...cabeceras, ...(firmar ? this.cabeceras(metodo, ruta, texto) : {}) };
    if (cuerpo != null) h['Content-Type'] = 'application/json';
    try {
      return await this.fetch(`${this.url}${ruta}`, {
        method: metodo, headers: h, body: cuerpo == null ? undefined : texto, signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new ErrorNube(`Sin conexión con la nube: ${e.message}`, { red: true });
    }
  }

  async json(metodo, ruta, opciones, reintento = true) {
    const r = await this.crudo(metodo, ruta, opciones);
    const texto = await r.text().catch(() => '');
    let cuerpo = null;
    try { cuerpo = texto ? JSON.parse(texto) : null; } catch { cuerpo = texto; }
    if (r.status === 401 && cuerpo?.codigo === 'FECHA_FUERA_DE_VENTANA' && cuerpo.hora_servidor && reintento) {
      this.desfaseSeg += Number(cuerpo.hora_servidor) - (Math.floor(Date.now() / 1000) + this.desfaseSeg);
      return this.json(metodo, ruta, opciones, false);
    }
    if (!r.ok) throw new ErrorNube(`La nube respondió ${r.status} en ${ruta}`, { status: r.status, cuerpo });
    return cuerpo;
  }

  registrar(datos) { return this.json('POST', `${BASE}/registrar`, { cuerpo: datos, firmar: false }); }
  latido(datos) { return this.json('POST', `${BASE}/${this.nodoId}/latido`, { cuerpo: datos, timeoutMs: 5000 }); }
  foto() { return this.json('GET', `${BASE}/${this.nodoId}/foto`, { timeoutMs: 30000 }); }
  cambios(cursor) {
    const q = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return this.json('GET', `${BASE}/${this.nodoId}/cambios${q}`);
  }
  media() { return this.json('GET', `${BASE}/${this.nodoId}/media`, { timeoutMs: 30000 }); }
  operaciones(ops) { return this.json('POST', `${BASE}/${this.nodoId}/operaciones`, { cuerpo: { operaciones: ops }, timeoutMs: 30000 }); }
  ceder(pendientes) { return this.json('POST', `${BASE}/${this.nodoId}/ceder`, { cuerpo: { pendientes } }); }

  /** SSE de la oficina. Llama alEvento(nombre, datos) hasta que se corte o `senal` aborte. */
  async escucharEventos(alEvento, senal) {
    const ruta = `${BASE}/${this.nodoId}/eventos`;
    let r;
    try {
      r = await this.fetch(`${this.url}${ruta}`, { headers: this.cabeceras('GET', ruta, ''), signal: senal });
    } catch (e) {
      throw new ErrorNube(`Sin conexión con la nube: ${e.message}`, { red: true });
    }
    if (!r.ok) throw new ErrorNube(`La nube respondió ${r.status} en ${ruta}`, { status: r.status });
    let resto = '';
    const dec = new TextDecoder();
    for await (const trozo of r.body) {
      resto += dec.decode(trozo, { stream: true });
      let fin;
      while ((fin = resto.search(/\r?\n\r?\n/)) >= 0) {
        const bloque = resto.slice(0, fin);
        resto = resto.slice(fin).replace(/^(\r?\n){2}/, '');
        let nombre = 'message';
        const datos = [];
        for (const l of bloque.split(/\r?\n/)) {
          if (l.startsWith('event:')) nombre = l.slice(6).trim();
          else if (l.startsWith('data:')) datos.push(l.slice(5).trim());
        }
        let d = datos.join('\n');
        try { d = JSON.parse(d); } catch { /* texto */ }
        alEvento(nombre, d);
      }
    }
  }

  /** Baja un archivo reanudando desde lo que ya exista en `destino`. */
  async bajarMedia(mediaId, destino) {
    let desde = 0;
    try { desde = fs.statSync(destino).size; } catch { /* aún no existe */ }
    const cabeceras = desde ? { Range: `bytes=${desde}-` } : {};
    const r = await this.crudo('GET', `${BASE}/${this.nodoId}/media/${mediaId}/archivo`, { cabeceras, timeoutMs: 600000 });
    if (r.status === 416) return; // ya está completo; lo decide la verificación de sha256
    if (!r.ok) throw new ErrorNube(`La nube respondió ${r.status} al bajar la pieza`, { status: r.status });
    // Si el servidor ignoró el Range, se empieza de cero para no pegar el archivo dos veces.
    const salida = fs.createWriteStream(destino, { flags: r.status === 206 ? 'a' : 'w' });
    try {
      for await (const trozo of r.body) {
        if (!salida.write(trozo)) await new Promise((ok) => salida.once('drain', ok));
      }
    } catch (e) {
      throw new ErrorNube(`Se cortó la descarga: ${e.message}`, { red: true });
    } finally {
      await new Promise((ok) => salida.end(ok));
    }
  }

  /** Reenvía una llamada pública del kiosco, tal cual, en modo NUBE (§4). */
  reenviarPublico(metodo, ruta, cuerpo, cabeceras) {
    return this.crudo(metodo, ruta, { cuerpo, cabeceras, firmar: false });
  }
}

module.exports = { Nube, ErrorNube, BASE };
