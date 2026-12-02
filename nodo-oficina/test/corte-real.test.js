'use strict';
/** §4.1 con el reloj real: 15 s entre latidos. Tarda cerca de un minuto, por eso va aparte. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { montar, escucharSse, esperar, CODIGO_PANTALLA } = require('./ayuda');
const { SimuladorNube } = require('./simulador-nube');

test('§12.2 con 15 s reales: a los 45 s pasa a ISLA y el televisor no se recarga', { timeout: 120000 }, async (t) => {
  const sim = await new SimuladorNube().iniciar();
  const m = await montar({ sim, conTimers: true, opciones: { latidoMs: 15000, cambiosMs: 2000 } });
  t.after(async () => { await m.nodo.detener(); await sim.detener(); });
  const tv = escucharSse(`${m.nodo.url}/api/v1/public/turnos/pantalla/${CODIGO_PANTALLA}/eventos`);
  await esperar(() => tv.eventos.length, 3000, 'conexión');
  const inicio = Date.now();
  sim.cortar();
  await esperar(() => m.nodo.modos.modo === 'ISLA', 70000, 'ISLA');
  const seg = (Date.now() - inicio) / 1000;
  // El primer latido cae entre 0 y 15 s después del corte, y cada fallo tarda poco en detectarse: socket cortado.
  assert.ok(seg >= 29 && seg <= 50, `pasó a ISLA a los ${seg} s`);
  assert.ok(tv.sigueAbierto());
  assert.equal(tv.eventos.find((e) => e.nombre === 'modo-cambiado').datos.modo, 'ISLA');
  tv.cerrar();
});
