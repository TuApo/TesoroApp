'use strict';
/*
 * Simulador local de un equipo Cast, escrito por nosotros a partir de la descripción comunitaria
 * del protocolo. Sirve para probar el cliente; NO demuestra compatibilidad con Google.
 * Genera un certificado desechable con openssl en un directorio temporal, nunca versionado.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tls = require('node:tls');
const { LectorMarcos, codificarMarco } = require('../castmessage');

const NS = {
  conexion: 'urn:x-cast:com.google.cast.tp.connection',
  latido: 'urn:x-cast:com.google.cast.tp.heartbeat',
  receptor: 'urn:x-cast:com.google.cast.receiver',
  turnos: 'urn:x-cast:co.tuapo.turnos',
};

function generarCertificado() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cast-prueba-'));
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=chromecast-falso', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const par = { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  fs.rmSync(dir, { recursive: true, force: true });
  return par;
}

class ServidorFalso {
  constructor(certificado, opciones = {}) {
    this.certificado = certificado;
    this.op = { responderLatido: true, respuestaUrl: { type: 'URL_ABIERTA', modo: 'IFRAME' }, ...opciones };
    this.mensajes = [];
    this.sockets = new Set();
    this.app = null;
    this.conexiones = 0;
    this.sesiones = 0;
  }

  iniciar(puerto = 0) {
    this.servidor = tls.createServer(this.certificado, (s) => this.alConectar(s));
    return new Promise((r) => this.servidor.listen(puerto, '127.0.0.1', () => {
      this.puerto = this.servidor.address().port;
      r(this);
    }));
  }

  alConectar(socket) {
    this.conexiones += 1;
    this.sockets.add(socket);
    socket.virtuales = new Set();
    socket.lector = new LectorMarcos();
    socket.on('error', () => {});
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('data', (d) => {
      for (const m of socket.lector.recibir(d)) this.alMensaje(socket, m);
    });
    if (this.op.alConectar) this.op.alConectar(socket, this);
  }

  enviar(socket, origen, destino, namespace, objeto) {
    socket.write(codificarMarco({ origen, destino, namespace, carga: JSON.stringify(objeto) }));
  }

  estadoReceptor(requestId = 0) {
    const applications = this.app ? [this.app] : [];
    return { type: 'RECEIVER_STATUS', requestId, status: { applications, volume: { level: 1, muted: false } } };
  }

  difundirEstado() {
    for (const s of this.sockets) this.enviar(s, 'receiver-0', '*', NS.receptor, this.estadoReceptor());
  }

  crearApp(appId) {
    this.sesiones += 1;
    const n = this.sesiones;
    this.app = {
      appId, displayName: 'Turnos', sessionId: `sesion-${n}`, transportId: `transporte-${n}`,
      namespaces: this.op.sinNamespace ? [] : [{ name: NS.turnos }],
    };
  }

  alMensaje(s, m) {
    const datos = JSON.parse(m.cargaTexto);
    this.mensajes.push({ namespace: m.namespace, destino: m.destino, origen: m.origen, datos });

    if (m.namespace === NS.conexion) {
      if (datos.type === 'CONNECT') s.virtuales.add(m.destino);
      if (datos.type === 'CLOSE') s.virtuales.delete(m.destino);
      return;
    }
    // Como un equipo real según la descripción comunitaria: sin CONNECT no hay canal.
    if (!s.virtuales.has(m.destino)) {
      s.destroy();
      return;
    }
    if (m.namespace === NS.latido && datos.type === 'PING') {
      if (this.op.responderLatido) this.enviar(s, m.destino, m.origen, NS.latido, { type: 'PONG' });
      return;
    }
    if (m.namespace === NS.receptor) return this.alReceptor(s, m, datos);
    if (m.namespace === NS.turnos && this.app && m.destino === this.app.transportId) {
      if (this.op.respuestaUrl) {
        this.enviar(s, m.destino, m.origen, NS.turnos, { ...this.op.respuestaUrl, requestId: datos.requestId });
      }
    }
  }

  alReceptor(s, m, datos) {
    if (datos.type === 'GET_STATUS') {
      this.enviar(s, 'receiver-0', m.origen, NS.receptor, this.estadoReceptor(datos.requestId));
    } else if (datos.type === 'LAUNCH') {
      if (this.op.rechazarLanzamiento) {
        this.enviar(s, 'receiver-0', m.origen, NS.receptor, { type: 'LAUNCH_ERROR', requestId: datos.requestId, reason: 'NOT_FOUND' });
        return;
      }
      this.crearApp(datos.appId);
      this.enviar(s, 'receiver-0', m.origen, NS.receptor, this.estadoReceptor(datos.requestId));
    } else if (datos.type === 'STOP') {
      this.app = null;
      this.enviar(s, 'receiver-0', m.origen, NS.receptor, this.estadoReceptor(datos.requestId));
    }
  }

  de(tipo) {
    return this.mensajes.filter((m) => m.datos.type === tipo);
  }

  cortarConexiones() {
    for (const s of this.sockets) s.destroy();
  }

  async cerrar() {
    this.cortarConexiones();
    await new Promise((r) => this.servidor.close(r));
  }
}

module.exports = { ServidorFalso, generarCertificado, NS };
