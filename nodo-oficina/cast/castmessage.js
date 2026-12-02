'use strict';
/*
 * EXPERIMENTAL. Requiere internet: sin confirmar. Nunca probado contra un Chromecast real.
 *
 * Marco y protobuf de CASTV2, escritos a mano para no depender de npm.
 *
 *   marco = [longitud UInt32BE][CastMessage protobuf]
 *
 *   message CastMessage {            // proto2, todos required salvo los payload
 *     ProtocolVersion protocol_version = 1;  // enum, CASTV2_1_0 = 0
 *     string source_id      = 2;
 *     string destination_id = 3;
 *     string namespace      = 4;
 *     PayloadType payload_type = 5;  // enum, STRING = 0, BINARY = 1
 *     optional string payload_utf8   = 6;
 *     optional bytes  payload_binary = 7;
 *   }
 *
 * Esquema tomado de la descripción comunitaria (github.com/thibauts/node-castv2).
 * Google no publica este protocolo como API pública.
 */

// La documentación de Cast fija 64 KB para los mensajes punto a punto.
const MAX_MENSAJE = 64 * 1024;

class ErrorCast extends Error {
  constructor(codigo, mensaje) {
    super(mensaje || codigo);
    this.name = 'ErrorCast';
    this.codigo = codigo;
  }
}

const malformado = (detalle) => new ErrorCast('MARCO_MALFORMADO', detalle);
const utf8Estricto = new TextDecoder('utf-8', { fatal: true });

function varint(valor) {
  const bytes = [];
  let resto = valor;
  while (resto > 0x7f) {
    bytes.push((resto % 128) | 0x80);
    resto = Math.floor(resto / 128);
  }
  bytes.push(resto);
  return Buffer.from(bytes);
}

const etiqueta = (campo, tipo) => varint(campo * 8 + tipo);

function campoBytes(campo, datos) {
  return Buffer.concat([etiqueta(campo, 2), varint(datos.length), datos]);
}

function codificarMensaje({ origen, destino, namespace, carga }) {
  const binario = Buffer.isBuffer(carga);
  const partes = [
    etiqueta(1, 0), varint(0),
    campoBytes(2, Buffer.from(origen, 'utf8')),
    campoBytes(3, Buffer.from(destino, 'utf8')),
    campoBytes(4, Buffer.from(namespace, 'utf8')),
    etiqueta(5, 0), varint(binario ? 1 : 0),
    binario ? campoBytes(7, carga) : campoBytes(6, Buffer.from(String(carga), 'utf8')),
  ];
  return Buffer.concat(partes);
}

function codificarMarco(mensaje) {
  const cuerpo = codificarMensaje(mensaje);
  if (cuerpo.length > MAX_MENSAJE) {
    throw new ErrorCast('MENSAJE_DEMASIADO_GRANDE', `${cuerpo.length} bytes`);
  }
  const cabecera = Buffer.alloc(4);
  cabecera.writeUInt32BE(cuerpo.length, 0);
  return Buffer.concat([cabecera, cuerpo]);
}

function leerVarint(buf, inicio) {
  let valor = 0;
  let factor = 1;
  for (let i = inicio, n = 0; n < 10; i++, n++) {
    if (i >= buf.length) throw malformado('varint truncado');
    const b = buf[i];
    valor += (b & 0x7f) * factor;
    factor *= 128;
    if (!Number.isSafeInteger(valor)) throw malformado('varint fuera de rango');
    if ((b & 0x80) === 0) return { valor, sig: i + 1 };
  }
  throw malformado('varint demasiado largo');
}

function texto(bytes) {
  try {
    return utf8Estricto.decode(bytes);
  } catch {
    throw malformado('texto no es UTF-8');
  }
}

function decodificarMensaje(buf) {
  const m = {};
  let i = 0;
  while (i < buf.length) {
    const { valor: tag, sig } = leerVarint(buf, i);
    i = sig;
    const campo = Math.floor(tag / 8);
    const tipo = tag % 8;
    if (campo === 0) throw malformado('campo 0');
    if (tipo === 0) {
      const r = leerVarint(buf, i);
      i = r.sig;
      if (campo === 1) m.version = r.valor;
      else if (campo === 5) m.tipoCarga = r.valor;
      else if (campo >= 2 && campo <= 4 || campo === 6 || campo === 7) throw malformado(`tipo incorrecto en campo ${campo}`);
    } else if (tipo === 2) {
      const r = leerVarint(buf, i);
      i = r.sig;
      if (r.valor > buf.length - i) throw malformado('campo más largo que el mensaje');
      const datos = buf.subarray(i, i + r.valor);
      i += r.valor;
      if (campo === 2) m.origen = texto(datos);
      else if (campo === 3) m.destino = texto(datos);
      else if (campo === 4) m.namespace = texto(datos);
      else if (campo === 6) m.cargaTexto = texto(datos);
      else if (campo === 7) m.cargaBinaria = Buffer.from(datos);
      else if (campo === 1 || campo === 5) throw malformado(`tipo incorrecto en campo ${campo}`);
    } else if (tipo === 1 || tipo === 5) {
      // Campo desconocido de ancho fijo: se salta. Los conocidos nunca usan estos tipos.
      if (campo <= 7) throw malformado(`tipo incorrecto en campo ${campo}`);
      const ancho = tipo === 1 ? 8 : 4;
      if (ancho > buf.length - i) throw malformado('campo de ancho fijo truncado');
      i += ancho;
    } else {
      throw malformado(`tipo de cable ${tipo} no admitido`);
    }
  }
  for (const req of ['version', 'origen', 'destino', 'namespace', 'tipoCarga']) {
    if (m[req] === undefined) throw malformado(`falta ${req}`);
  }
  if (m.tipoCarga === 0 && m.cargaTexto === undefined) throw malformado('falta payload_utf8');
  if (m.tipoCarga === 1 && m.cargaBinaria === undefined) throw malformado('falta payload_binary');
  if (m.tipoCarga !== 0 && m.tipoCarga !== 1) throw malformado('payload_type desconocido');
  return m;
}

/** Reensambla marcos a partir de trozos de TCP. Lanza ErrorCast al primer dato inválido. */
class LectorMarcos {
  constructor() {
    this.pendiente = Buffer.alloc(0);
  }

  recibir(trozo) {
    this.pendiente = this.pendiente.length ? Buffer.concat([this.pendiente, trozo]) : trozo;
    const mensajes = [];
    while (this.pendiente.length >= 4) {
      const largo = this.pendiente.readUInt32BE(0);
      if (largo === 0) throw malformado('marco de longitud 0');
      if (largo > MAX_MENSAJE) throw malformado(`marco de ${largo} bytes, máximo ${MAX_MENSAJE}`);
      if (this.pendiente.length < 4 + largo) break;
      mensajes.push(decodificarMensaje(this.pendiente.subarray(4, 4 + largo)));
      this.pendiente = this.pendiente.subarray(4 + largo);
    }
    return mensajes;
  }
}

module.exports = {
  ErrorCast, LectorMarcos, MAX_MENSAJE, codificarMarco, codificarMensaje, decodificarMensaje,
};
