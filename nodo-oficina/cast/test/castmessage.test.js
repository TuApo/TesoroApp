'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { LectorMarcos, codificarMarco, codificarMensaje, decodificarMensaje } = require('../castmessage');

// Bytes escritos a mano según proto2, para que un error del códec no se esconda
// detrás de usar el mismo códec en ambos extremos del simulador.
const CRUDO = Buffer.from([
  0x08, 0x00,
  0x12, 0x01, 0x61,
  0x1a, 0x01, 0x62,
  0x22, 0x01, 0x63,
  0x28, 0x00,
  0x32, 0x02, 0x7b, 0x7d,
]);

test('codifica exactamente los bytes esperados', () => {
  assert.deepEqual(codificarMensaje({ origen: 'a', destino: 'b', namespace: 'c', carga: '{}' }), CRUDO);
});

test('decodifica bytes escritos a mano', () => {
  const m = decodificarMensaje(CRUDO);
  assert.deepEqual(
    [m.version, m.origen, m.destino, m.namespace, m.tipoCarga, m.cargaTexto],
    [0, 'a', 'b', 'c', 0, '{}'],
  );
});

test('la longitud usa varint de varios bytes y el marco es big-endian', () => {
  const carga = 'x'.repeat(300);
  const marco = codificarMarco({ origen: 'a', destino: 'b', namespace: 'c', carga });
  assert.equal(marco.readUInt32BE(0), marco.length - 4);
  assert.deepEqual([...marco.subarray(4 + 13, 4 + 16)], [0x32, 0xac, 0x02]);
  assert.equal(decodificarMensaje(marco.subarray(4)).cargaTexto, carga);
});

test('carga binaria viaja en el campo 7', () => {
  const m = decodificarMensaje(codificarMensaje({ origen: 'a', destino: 'b', namespace: 'c', carga: Buffer.from([1, 2]) }));
  assert.equal(m.tipoCarga, 1);
  assert.deepEqual([...m.cargaBinaria], [1, 2]);
});

test('salta campos desconocidos', () => {
  const m = decodificarMensaje(Buffer.concat([CRUDO, Buffer.from([0x40, 0x01, 0x4a, 0x01, 0x7a, 0x55, 1, 2, 3, 4])]));
  assert.equal(m.origen, 'a');
});

test('rechaza mensajes inválidos', async (t) => {
  const casos = {
    'varint truncado': Buffer.from([0x08, 0x80]),
    'varint infinito': Buffer.alloc(12, 0xff),
    'campo más largo que el mensaje': Buffer.from([0x12, 0x7f, 0x61]),
    'sin campos obligatorios': Buffer.from([0x08, 0x00]),
    'tipo de cable agrupado': Buffer.from([0x0b]),
    'tipo incorrecto en campo conocido': Buffer.from([0x10, 0x01]),
    'sin carga': CRUDO.subarray(0, 13),
    'UTF-8 inválido': Buffer.from([0x08, 0, 0x12, 1, 0xff, 0x1a, 1, 0x62, 0x22, 1, 0x63, 0x28, 0, 0x32, 0]),
    'payload_type desconocido': Buffer.from([0x08, 0, 0x12, 1, 0x61, 0x1a, 1, 0x62, 0x22, 1, 0x63, 0x28, 9]),
  };
  for (const [nombre, buf] of Object.entries(casos)) {
    await t.test(nombre, () => {
      assert.throws(() => decodificarMensaje(buf), { codigo: 'MARCO_MALFORMADO' });
    });
  }
});

test('el lector reensambla trozos y marcos pegados', () => {
  const a = codificarMarco({ origen: 'a', destino: 'b', namespace: 'c', carga: '1' });
  const b = codificarMarco({ origen: 'a', destino: 'b', namespace: 'c', carga: '2' });
  const lector = new LectorMarcos();
  const todo = Buffer.concat([a, b]);
  const salida = [];
  for (const byte of todo) salida.push(...lector.recibir(Buffer.from([byte])));
  assert.deepEqual(salida.map((m) => m.cargaTexto), ['1', '2']);
  assert.deepEqual(new LectorMarcos().recibir(todo).map((m) => m.cargaTexto), ['1', '2']);
});

test('el lector rechaza longitudes 0 y mayores a 64 KB', () => {
  for (const largo of [0, 64 * 1024 + 1, 0xffffffff]) {
    const cabecera = Buffer.alloc(4);
    cabecera.writeUInt32BE(largo, 0);
    assert.throws(() => new LectorMarcos().recibir(cabecera), { codigo: 'MARCO_MALFORMADO' });
  }
});

test('no codifica mensajes de más de 64 KB', () => {
  assert.throws(
    () => codificarMarco({ origen: 'a', destino: 'b', namespace: 'c', carga: 'x'.repeat(64 * 1024) }),
    { codigo: 'MENSAJE_DEMASIADO_GRANDE' },
  );
});
