// Lógica de electron-lan.js sin Electron ni red. Uso: node --test scripts/electron-lan.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { crearLog, calcularEstado, abrirRoster, firmar, firmaValida, formaValida } = require('../electron-lan');

const llaves = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const entrada = (c) => {
  const e = { v: 1, tipo: 'CONSUMO', op_uuid: crypto.randomUUID(), publicacion_id: 7, detalle_cargo: 'Op', oficina: 'BOSA', dispositivo: 'A', seq: 1, delta: 1, ts: 1000, ...c };
  e.firma = firmar(e, llaves.privateKey);
  return e;
};
const reserva = (c) => entrada({ tipo: 'RESERVA', delta: 0, cupos: 1, consumidos: 0, expira_ms: 10_000, ...c });
const barajar = (l) => [...l].map(x => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]);

test('la firma cubre todos los campos', () => {
  const clave = llaves.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const e = entrada();
  assert.ok(firmaValida(e, clave));
  assert.ok(!firmaValida({ ...e, delta: 5 }, clave));
  assert.ok(!firmaValida({ ...e, oficina: 'SUBA' }, clave));
});

test('la forma es exacta: un campo de más (PII, «confirmado») no entra', () => {
  assert.ok(formaValida(entrada()));
  assert.ok(!formaValida({ ...entrada(), confirmado: true }));
  assert.ok(!formaValida({ ...entrada(), numero_documento: '123' }));
  assert.ok(!formaValida({ ...entrada(), seq: 0 }));
  assert.ok(!formaValida({ ...entrada(), delta: 0 }));
});

test('el estado no depende del orden de llegada', () => {
  const todas = [
    reserva({ seq: 1, ts: 100, cupos: 2 }),
    entrada({ seq: 2, ts: 200 }), entrada({ seq: 3, ts: 300 }), entrada({ seq: 4, ts: 400 }),
    reserva({ dispositivo: 'B', seq: 1, ts: 100 }),
    entrada({ dispositivo: 'B', seq: 2, ts: 150 }), entrada({ dispositivo: 'B', seq: 3, ts: 160 }),
    entrada({ dispositivo: 'C', seq: 1, ts: 50 }),
  ];
  const patron = JSON.stringify(calcularEstado(todas));
  for (let i = 0; i < 200; i++) {
    const log = crearLog();
    for (const e of barajar(todas)) log.agregar(e);
    assert.equal(JSON.stringify(calcularEstado(log.todas())), patron);
  }
});

test('la antientropía converge entre tres logs en cualquier orden, con huecos', () => {
  const todas = Array.from({ length: 30 }, (_, i) => entrada({ dispositivo: 'ABC'[i % 3], seq: Math.floor(i / 3) + 1, ts: i + 1 }));
  const permitido = () => true;
  const logs = [crearLog(), crearLog(), crearLog()];
  barajar(todas).forEach((e, i) => logs[i % 3].agregar(e));
  for (let r = 0; r < 4; r++) {
    for (const [x, y] of barajar([[0, 1], [1, 2], [2, 0], [1, 0]])) {
      for (const e of logs[y].faltantes(logs[x].vector(permitido), permitido)) logs[x].agregar(e);
    }
  }
  const patron = JSON.stringify(calcularEstado(todas));
  for (const l of logs) {
    assert.equal(l.tamano(), 30);
    assert.equal(JSON.stringify(calcularEstado(l.todas())), patron);
  }
});

test('dos entradas con el mismo seq se conservan, viajan y se marcan: nada se pisa', () => {
  const u = entrada({ seq: 1, op_uuid: 'x' });
  const d = entrada({ seq: 1, op_uuid: 'y' });
  const [l1, l2] = [crearLog(), crearLog()];
  l1.agregar(u);
  l2.agregar(d);
  const permitido = () => true;
  for (const e of l1.faltantes(l2.vector(permitido), permitido)) l2.agregar(e);
  for (const e of l2.faltantes(l1.vector(permitido), permitido)) l1.agregar(e);
  assert.equal(l1.tamano(), 2);
  assert.equal(l2.tamano(), 2);
  const { sobrecupos, vacantes } = calcularEstado(l1.todas());
  assert.deepEqual(sobrecupos.map(s => s.motivo), ['SEQ_DUPLICADA', 'SEQ_DUPLICADA']);
  assert.equal(vacantes[0].consumidos, 2);
});

test('el sobrecupo replica la regla del servidor', () => {
  const motivos = (l) => calcularEstado(l).sobrecupos.map(s => s.motivo);
  assert.deepEqual(motivos([entrada({ seq: 1 })]), ['SIN_RESERVA']);
  assert.deepEqual(motivos([reserva({ seq: 1, ts: 1 }), entrada({ seq: 2, ts: 20_000 })]), ['RESERVA_VENCIDA']);
  assert.deepEqual(motivos([reserva({ seq: 1, ts: 1 }), entrada({ seq: 2, ts: 2 }), entrada({ seq: 3, ts: 3 })]), ['SIN_SALDO']);
  // La reserva es por oficina y cargo, igual que `consumir`: la de otro cargo no cubre.
  assert.deepEqual(motivos([reserva({ seq: 1, ts: 1, detalle_cargo: 'Otro' }), entrada({ seq: 2, ts: 2 })]), ['SIN_RESERVA']);
  // El saldo de un vecino tampoco cubre: el servidor lo mandaría a bandeja igual.
  assert.deepEqual(motivos([reserva({ dispositivo: 'B', seq: 1, ts: 1 }), entrada({ seq: 1, ts: 2 })]), ['SIN_RESERVA']);
  // Lo ya gastado en el servidor descuenta del saldo.
  assert.deepEqual(motivos([reserva({ seq: 1, ts: 1, cupos: 2, consumidos: 2 }), entrada({ seq: 2, ts: 2 })]), ['SIN_SALDO']);
});

test('la misma operación repetida se avisa sin contar dos veces', () => {
  const r = calcularEstado([reserva({ seq: 1, ts: 1, cupos: 5 }), entrada({ seq: 2, ts: 2, op_uuid: 'z' }), entrada({ seq: 3, ts: 3, op_uuid: 'z' })]);
  assert.equal(r.vacantes[0].consumidos, 1);
  assert.deepEqual(r.sobrecupos.map(s => s.motivo), ['OP_DUPLICADA']);
});

test('roster: se verifica sobre los bytes, y vence', () => {
  const s = crypto.generateKeyPairSync('ed25519');
  const clave = s.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const hacer = (c) => {
    const bytes = Buffer.from(JSON.stringify(c));
    return { alg: 'Ed25519', contenido_b64: bytes.toString('base64'), firma_b64: crypto.sign(null, bytes, s.privateKey).toString('base64') };
  };
  const bueno = hacer({ expira_en: '2030-01-01T00:00:00Z', equipos: [] });
  assert.ok(abrirRoster(bueno, clave, Date.parse('2029-01-01')));
  assert.throws(() => abrirRoster(bueno, clave, Date.parse('2031-01-01')), /ROSTER_VENCIDO/);
  const adulterado = { ...bueno, contenido_b64: Buffer.from(JSON.stringify({ expira_en: '2099-01-01T00:00:00Z', equipos: [] })).toString('base64') };
  assert.throws(() => abrirRoster(adulterado, clave), /ROSTER_FIRMA_INVALIDA/);
});

test('el módulo no toca el almacén del motor: lo de la LAN no puede llegar a operaciones ni lectura', () => {
  const fuente = fs.readFileSync(path.join(__dirname, '../electron-lan.js'), 'utf8').split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
  assert.ok(!/require\(['"].*electron-(sync|db)/.test(fuente));
  assert.ok(!/sync:llamar|sqlite/.test(fuente));
});
