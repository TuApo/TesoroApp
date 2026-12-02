// Prueba real de §5 con procesos Electron. Corre dentro del contenedor de playwright, en una red sin salida
// a internet. Ver docs/LAN-VACANTES-FIREWALL.md para el comando. Sale con 1 si algo falla.
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const tls = require('tls');
const { certificadoAutofirmado } = require('../../electron-lan');

const ELECTRON = path.join(__dirname, '../../node_modules/electron/dist/electron');
const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-e2e-'));
const espera = (ms) => new Promise(r => setTimeout(r, ms));
let vivos = [];

function lanzar(nombre, puerto) {
  const dir = path.join(raiz, nombre);
  fs.mkdirSync(dir, { recursive: true });
  const p = spawn(ELECTRON, ['--no-sandbox', path.join(__dirname, 'principal.cjs')], {
    env: { ...process.env, LAN_DIR: dir, LAN_PUERTO: String(puerto) }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const pendientes = new Map();
  let sec = 0;
  let resto = '';
  let avisarListo;
  const listo = new Promise(r => { avisarListo = r; });
  let arranque = '';
  p.stderr.on('data', (d) => {
    if (arranque.length < 4000) arranque += d;
    for (const l of String(d).split('\n')) if (l.includes('electron-lan')) console.log(`  [${nombre}] ${l}`);
  });
  p.on('exit', (codigo, senal) => console.log(`  [${nombre}] salió (${codigo ?? senal})`));
  const vigia = setTimeout(() => console.log(`  [${nombre}] no arrancó en 30 s:\n${arranque}`), 30_000);
  listo.then(() => clearTimeout(vigia));
  p.stdout.on('data', (d) => {
    resto += d;
    let i;
    while ((i = resto.indexOf('\n')) >= 0) {
      const l = resto.slice(0, i);
      resto = resto.slice(i + 1);
      if (!l.startsWith('@@')) continue;
      const m = JSON.parse(l.slice(2));
      if (m.listo) { avisarListo(); continue; }
      const f = pendientes.get(m.id);
      pendientes.delete(m.id);
      if (f) (m.error ? f.mal(new Error(m.error)) : f.ok(m.ok));
    }
  });
  const nodo = {
    nombre, puerto, dir, proceso: p, listo,
    llamar: (metodo, ...args) => new Promise((ok, mal) => {
      const id = ++sec;
      pendientes.set(id, { ok, mal });
      p.stdin.write(`${JSON.stringify({ id, metodo, args })}\n`);
    }),
    cerrar: () => new Promise((ok) => {
      vivos = vivos.filter(v => v !== nodo);
      p.once('exit', () => ok());
      p.kill('SIGKILL');
    }),
  };
  vivos.push(nodo);
  return nodo;
}

const servidor = crypto.generateKeyPairSync('ed25519');
const falso = crypto.generateKeyPairSync('ed25519');
const b64 = (k) => k.export({ type: 'spki', format: 'der' }).toString('base64');
function roster(equipos, llave = servidor.privateKey, emitido = Date.now()) {
  const bytes = Buffer.from(JSON.stringify({
    emitido_en: new Date(emitido).toISOString(), expira_en: new Date(emitido + 72 * 3600_000).toISOString(),
    oficinas: ['BOSA'], equipos,
  }));
  return { alg: 'Ed25519', contenido_b64: bytes.toString('base64'), firma_b64: crypto.sign(null, bytes, llave).toString('base64') };
}
const equipoDe = (id, clave) => ({ dispositivo_id: id, clave_publica: clave, oficinas: ['BOSA'] });

async function hasta(desc, cond, ms = 40_000) {
  const fin = Date.now() + ms;
  for (;;) {
    const r = await cond();
    if (r) return r;
    if (Date.now() > fin) throw new Error(`Se agotó la espera: ${desc}`);
    await espera(300);
  }
}

const pasos = [];
const paso = async (nombre, f) => {
  await f();
  pasos.push(nombre);
  console.log(`  ok  ${nombre}`);
};

/** Como un intruso: TLS sin pasar por el nodo. Devuelve los bytes de aplicación que le llegaron. */
function ataque(puerto, opciones) {
  return new Promise((ok) => {
    let bytes = 0;
    const s = tls.connect({ host: '127.0.0.1', port: puerto, rejectUnauthorized: false, minVersion: 'TLSv1.3', ...opciones }, () => {
      const c = JSON.stringify({ vector: {} });
      s.write(`POST /v1/antientropia HTTP/1.1\r\nHost: x\r\ncontent-type: application/json\r\ncontent-length: ${c.length}\r\n\r\n${c}`);
    });
    s.on('data', (d) => { bytes += d.length; });
    s.on('error', () => {});
    s.on('close', () => ok(bytes));
    setTimeout(() => s.destroy(), 4000);
  });
}

async function principal() {
  const a = lanzar('A', 47811);
  const b = lanzar('B', 47812);
  const c = lanzar('C-intruso', 47813);
  const f = lanzar('F-roster-falso', 47814);
  await Promise.all([a.listo, b.listo, c.listo, f.listo]);
  const [ka, kb, kc, kf] = await Promise.all([a, b, c, f].map(n => n.llamar('claveEquipo')));
  const miembros = [equipoDe('A', ka), equipoDe('B', kb)];
  const claveRoster = b64(servidor.publicKey);
  const configurar = (n, id, r, of = ['BOSA']) => n.llamar('configurar', { dispositivo_id: id, clave_roster_b64: claveRoster, roster: r, oficinas_habilitadas: of });

  await paso('sin flag de oficina no abre puerto ni entra a la LAN', async () => {
    const e = await configurar(a, 'A', roster(miembros), []);
    assert.equal(e.activo, false);
    assert.equal(e.motivo_inactivo, 'OFICINA_NO_HABILITADA');
    assert.equal(await ataque(a.puerto, {}), 0);
  });

  await paso('un roster con firma ajena se rechaza y el equipo queda fuera', async () => {
    await assert.rejects(f.llamar('configurar', { dispositivo_id: 'F', clave_roster_b64: claveRoster, roster: roster([...miembros, equipoDe('F', kf)], falso.privateKey), oficinas_habilitadas: ['BOSA'] }), /ROSTER_FIRMA_INVALIDA/);
    assert.equal((await f.llamar('estado')).activo, false);
  });

  await paso('otra clave de servidor no se acepta tras fijar la primera', async () => {
    await assert.rejects(a.llamar('configurar', { dispositivo_id: 'A', clave_roster_b64: b64(falso.publicKey), roster: roster(miembros, falso.privateKey), oficinas_habilitadas: ['BOSA'] }), /CLAVE_ROSTER_CAMBIADA/);
  });

  const r2 = roster(miembros, servidor.privateKey, Date.now() + 1000);
  await configurar(a, 'A', r2);
  await configurar(b, 'B', r2);
  // C tiene un roster válido donde figura, pero los de A y B no lo incluyen: es el caso de un equipo revocado.
  await configurar(c, 'C', roster([...miembros, equipoDe('C', kc)]));

  await paso('A y B se descubren por baliza UDP y hablan por mTLS', async () => {
    await hasta('pares', async () => {
      const [ea, eb] = [await a.llamar('estado'), await b.llamar('estado')];
      return ea.pares.some(p => p.dispositivo_id === 'B' && p.ultimo_ok_ms) && eb.pares.some(p => p.dispositivo_id === 'A' && p.ultimo_ok_ms);
    });
  });

  await paso('reservas y consumos llegan de un equipo al otro, y convergen', async () => {
    const expira_ms = Date.now() + 8 * 3600_000;
    await a.llamar('registrarReserva', { publicacion_id: 101, detalle_cargo: 'Operario', oficina: 'BOSA', cupos: 2, consumidos: 0, expira_ms });
    await b.llamar('registrarReserva', { publicacion_id: 101, detalle_cargo: 'Operario', oficina: 'BOSA', cupos: 1, consumidos: 0, expira_ms });
    await a.llamar('registrarConsumo', { op_uuid: 'a1', publicacion_id: 101, detalle_cargo: 'Operario', oficina: 'BOSA' });
    await b.llamar('registrarConsumo', { op_uuid: 'b1', publicacion_id: 101, detalle_cargo: 'Operario', oficina: 'BOSA' });
    const iguales = async () => {
      const [ea, eb] = [await a.llamar('estado'), await b.llamar('estado')];
      return ea.entradas === 4 && eb.entradas === 4 && JSON.stringify(ea.vacantes) === JSON.stringify(eb.vacantes) ? ea : null;
    };
    const e = await hasta('convergencia', iguales);
    const v = e.vacantes[0];
    assert.equal(v.provisional, true);
    assert.deepEqual([v.cupos_reservados, v.consumidos, v.disponibles, v.sobrecupo_pendiente], [3, 2, 1, 0]);
  });

  await paso('el consumo sin saldo sale SOBRECUPO_PENDIENTE en los dos, no se borra', async () => {
    await b.llamar('registrarConsumo', { op_uuid: 'b2', publicacion_id: 101, detalle_cargo: 'Operario', oficina: 'BOSA' });
    const e = await hasta('sobrecupo en A', async () => {
      const x = await a.llamar('estado');
      return x.sobrecupos.length ? x : null;
    });
    assert.equal(e.sobrecupos[0].estado, 'SOBRECUPO_PENDIENTE');
    assert.equal(e.sobrecupos[0].motivo, 'SIN_SALDO');
    assert.equal(e.sobrecupos[0].op_uuid, 'b2');
    assert.equal(e.vacantes[0].consumidos, 3, 'la persona sigue contada');
  });

  await paso('lo de LAN no vale como confirmación: el acuse solo cuenta en el equipo dueño', async () => {
    await b.llamar('confirmarServidor', 'b2', { sobrecupo: true });
    assert.deepEqual((await b.llamar('estado')).sobrecupos[0].servidor, { sobrecupo: true });
    await a.llamar('intercambiarAhora');
    assert.equal((await a.llamar('estado')).sobrecupos[0].servidor, null);
    await a.llamar('confirmarServidor', 'b2', { sobrecupo: false });
    assert.equal((await a.llamar('estado')).sobrecupos[0].servidor, null, 'A no puede confirmar lo de B');
  });

  await paso('capturan los dos separados, B reinicia desde disco, y convergen sin importar el orden', async () => {
    await b.cerrar();
    await a.llamar('registrarConsumo', { op_uuid: 'a2', publicacion_id: 101, detalle_cargo: 'Operario', oficina: 'BOSA' });
    await a.llamar('registrarConsumo', { op_uuid: 'a3', publicacion_id: 202, detalle_cargo: '', oficina: 'BOSA' });
    const b2 = lanzar('B', 47812);
    await b2.listo;
    await b2.llamar('registrarConsumo', { op_uuid: 'b3', publicacion_id: 202, detalle_cargo: '', oficina: 'BOSA' });
    const e = await hasta('convergencia tras reinicio', async () => {
      const [ea, eb] = [await a.llamar('estado'), await b2.llamar('estado')];
      if (ea.entradas !== 8 || eb.entradas !== 8) return null;
      return JSON.stringify([ea.vacantes, ea.sobrecupos.map(s => s.op_uuid)]) === JSON.stringify([eb.vacantes, eb.sobrecupos.map(s => s.op_uuid)]) ? ea : null;
    });
    assert.ok(e.activo);
    // A tenía 2 cupos: a1 y a2 caben. b2 no (B tenía 1). La 202 no tiene reserva de nadie.
    assert.deepEqual(e.sobrecupos.map(s => `${s.op_uuid}:${s.motivo}`).sort(), ['a3:SIN_RESERVA', 'b2:SIN_SALDO', 'b3:SIN_RESERVA']);
    const v101 = e.vacantes.find(v => v.publicacion_id === 101);
    assert.deepEqual([v101.cupos_reservados, v101.consumidos, v101.disponibles, v101.sobrecupo_pendiente], [3, 4, 0, 1]);
  });

  await paso('el equipo fuera del roster no recibe nada: ni por el nodo ni a mano', async () => {
    const ec = await c.llamar('estado');
    assert.equal(ec.entradas, 0, 'C no tiene ni una entrada');
    // C sí oye a A y B y sí intenta: lo cortan.
    assert.ok(ec.pares.length >= 1, 'C los oyó');
    assert.ok(ec.pares.every(p => !p.ultimo_ok_ms), 'ninguna conexión de C prosperó');
    const ea = await a.llamar('estado');
    assert.ok(!ea.pares.some(p => p.dispositivo_id === 'C'), 'A no lo admite como par');
    assert.equal(await ataque(a.puerto, {}), 0, 'sin certificado: 0 bytes');
    const llave = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const cert = certificadoAutofirmado(llave.privateKey, llave.publicKey);
    assert.equal(await ataque(a.puerto, { key: llave.privateKey.export({ type: 'pkcs8', format: 'pem' }), cert }), 0, 'con certificado ajeno: 0 bytes');
  });

  await paso('un roster anterior no revive a un equipo que ya salió', async () => {
    await assert.rejects(configurar(a, 'A', roster([...miembros, equipoDe('C', kc)], servidor.privateKey, Date.now() - 3600_000)), /ROSTER_ANTIGUO/);
  });

  await paso('los avisos lan:cambio llegan al renderer por el preload', async () => {
    assert.ok(await a.llamar('__cambios') > 0);
  });

  console.log(`\n${pasos.length} pasos en verde`);
}

// Que nunca retenga el cerrojo de trabajo pesado: a los 5 min se da por fallida.
setTimeout(() => {
  console.error('\nFALLÓ: más de 5 min');
  for (const n of vivos) n.proceso.kill('SIGKILL');
  process.exit(1);
}, 300_000).unref();

principal().then(() => 0, (e) => { console.error(`\nFALLÓ: ${e.stack}`); return 1; }).then(async (codigo) => {
  for (const n of [...vivos]) await n.cerrar();
  fs.rmSync(raiz, { recursive: true, force: true });
  process.exit(codigo);
});
