'use strict';
/**
 * Reparto SSE por oficina, usuario y turno: el mismo de EventoHub, con los mismos
 * eventos `conectado` y `latido`, para que el reproductor no note con quién habla.
 */
class Hub {
  constructor({ latidoMs = 20000 } = {}) {
    this.canales = new Map();
    this.timer = setInterval(() => this.latido(), latidoMs);
    this.timer.unref?.();
  }

  suscribir(canal, req, res) {
    res.status(200).set({
      'Content-Type': 'text/event-stream;charset=UTF-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    if (!this.canales.has(canal)) this.canales.set(canal, new Set());
    const lista = this.canales.get(canal);
    lista.add(res);
    const quitar = () => {
      lista.delete(res);
      if (!lista.size) this.canales.delete(canal);
    };
    req.on('close', quitar);
    res.on('error', quitar);
    this.escribir(res, 'conectado', { ok: true });
  }

  escribir(res, evento, datos) {
    try { res.write(`event:${evento}\ndata:${JSON.stringify(datos)}\n\n`); } catch { /* se fue: lo quita el close */ }
  }

  enviar(canal, evento, datos) {
    const lista = this.canales.get(canal);
    if (lista) for (const r of lista) this.escribir(r, evento, datos);
  }

  aOficina(id, evento, datos) { this.enviar(`oficina:${id}`, evento, datos); }
  aUsuario(id, evento, datos) { this.enviar(`usuario:${id}`, evento, datos); }
  aTurno(id, evento, datos) { this.enviar(`turno:${id}`, evento, datos); }

  /** A todo el que escuche: el cambio de modo le importa a cada panel y televisor. */
  aTodos(evento, datos) {
    for (const canal of this.canales.keys()) this.enviar(canal, evento, datos);
  }

  latido() { this.aTodos('latido', { t: Date.now() }); }

  conexiones() {
    let n = 0;
    for (const l of this.canales.values()) n += l.size;
    return n;
  }

  cerrar() {
    clearInterval(this.timer);
    for (const l of this.canales.values()) for (const r of l) { try { r.end(); } catch { /* ya cerrada */ } }
    this.canales.clear();
  }
}

module.exports = { Hub };
