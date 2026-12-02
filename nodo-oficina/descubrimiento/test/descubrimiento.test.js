'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const http = require('node:http');
const d = require('../index.js');

/** Arma una respuesta mDNS como la de un equipo real, con compresión en el nombre del SRV. */
function respuestaCast({ instancia = 'Chromecast-abc', servicio = '_googlecast._tcp.local', fn = 'Sala Norte', md = 'Chromecast', ip = '10.0.0.50', campoModelo = 'md' } = {}) {
  const nom = s => Buffer.concat([...s.split('.').map(e => Buffer.concat([Buffer.from([Buffer.byteLength(e)]), Buffer.from(e)])), Buffer.from([0])]);
  const reg = (nombre, tipo, datos) => {
    const cola = Buffer.alloc(10);
    cola.writeUInt16BE(tipo, 0); cola.writeUInt16BE(1, 2); cola.writeUInt32BE(120, 4); cola.writeUInt16BE(datos.length, 8);
    return Buffer.concat([nombre, cola, datos]);
  };
  const cab = Buffer.from([0, 0, 0x84, 0, 0, 0, 0, 4, 0, 0, 0, 0]);
  const completo = `${instancia}.${servicio}`;
  const ptr = reg(nom(servicio), 12, nom(completo));
  const txt = [`${campoModelo}=${md}`, `fn=${fn}`].map(t => Buffer.concat([Buffer.from([Buffer.byteLength(t)]), Buffer.from(t)]));
  const txtReg = reg(nom(completo), 16, Buffer.concat(txt));
  // El nombre del host queda después de PTR+TXT+SRV; se usa sin comprimir para simplicidad,
  // salvo el puntero al inicio del nombre de servicio (offset 12) que prueba la compresión.
  const srvDatos = Buffer.concat([Buffer.from([0, 0, 0, 0, 0x1f, 0x49]), nom('equipo.local')]);
  const srvReg = reg(nom(completo), 33, srvDatos);
  const aReg = reg(nom('equipo.local'), 1, Buffer.from(ip.split('.').map(Number)));
  return Buffer.concat([cab, ptr, txtReg, srvReg, aReg]);
}

test('consulta mDNS: una pregunta PTR por servicio y bien formada', () => {
  const q = d.consultaMdns();
  assert.equal(q.readUInt16BE(4), 3);
  assert.ok(q.includes(Buffer.from('_googlecast')) && q.includes(Buffer.from('_airplay')) && q.includes(Buffer.from('_androidtvremote2')));
});

test('mDNS: extrae nombre, IP, modelo y servicio', () => {
  const [h] = d.hallazgosMdns(respuestaCast(), '10.0.0.99');
  assert.deepEqual(h, { ip: '10.0.0.50', servicio: '_googlecast._tcp', nombre: 'Sala Norte', modelo: 'Chromecast' });
});

test('mDNS: nombre AirPlay sin el prefijo MAC@', () => {
  const b = respuestaCast({ instancia: 'AABB@Salon', servicio: '_airplay._tcp.local', fn: '', md: 'AppleTV6,2', campoModelo: 'model' });
  const [h] = d.hallazgosMdns(b, '10.0.0.8');
  assert.equal(h.modelo, 'AppleTV6,2');
  assert.equal(h.nombre, 'Salon');
});

test('DNS: comprime nombres y rechaza bucles y paquetes truncados', () => {
  // Puntero que se apunta a sí mismo en el nombre de la pregunta.
  const bucle = Buffer.from([0, 0, 0x84, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0xc0, 12, 0, 12, 0, 1]);
  assert.throws(() => d.leerRespuestaDns(bucle), /puntero/);
  const r = respuestaCast();
  assert.throws(() => d.leerRespuestaDns(r.subarray(0, r.length - 3)));
  assert.throws(() => d.leerRespuestaDns(Buffer.from([1, 2])));
  // Una consulta (bit QR en 0) no es respuesta.
  assert.deepEqual(d.leerRespuestaDns(d.consultaMdns()), []);
  // Registro comprimido: PTR cuyo nombre es un puntero al servicio de la pregunta.
  const nombre = Buffer.from([11, ...Buffer.from('_googlecast'), 4, ...Buffer.from('_tcp'), 5, ...Buffer.from('local'), 0]);
  const cola = Buffer.from([0, 12, 0, 1]);
  const ptrDatos = Buffer.from([3, 0x61, 0x62, 0x63, 0xc0, 12]);
  const rr = Buffer.concat([Buffer.from([0xc0, 12, 0, 12, 0, 1, 0, 0, 0, 120, 0, ptrDatos.length]), ptrDatos]);
  const comp = Buffer.concat([Buffer.from([0, 0, 0x84, 0, 0, 1, 0, 1, 0, 0, 0, 0]), nombre, cola, rr]);
  const regs = d.leerRespuestaDns(comp);
  assert.equal(regs[0].ptr, 'abc._googlecast._tcp.local');
});

test('clasificar por servicios y modelo, sin prometer capacidades', () => {
  assert.equal(d.clasificar(['_googlecast._tcp'], 'Chromecast'), 'CHROMECAST');
  assert.equal(d.clasificar(['_googlecast._tcp'], 'Chromecast HD'), 'CHROMECAST');
  assert.equal(d.clasificar(['_googlecast._tcp'], 'Google TV Streamer'), 'ANDROID_TV');
  assert.equal(d.clasificar(['_googlecast._tcp', '_androidtvremote2._tcp'], 'Sony'), 'ANDROID_TV');
  assert.equal(d.clasificar(['_googlecast._tcp'], 'Vizio'), 'CAST_INTEGRADO');
  assert.equal(d.clasificar(['_airplay._tcp'], 'AppleTV6,2'), 'APPLE_TV');
  assert.equal(d.clasificar(['_airplay._tcp'], 'Samsung'), 'AIRPLAY');
  assert.equal(d.clasificar(['dial'], null), 'DIAL');
});

test('IP privada', () => {
  for (const ip of ['10.0.0.1', '172.16.0.1', '172.31.9.9', '192.168.1.1']) assert.ok(d.esIpPrivada(ip), ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', 'x', '10.0.0.300']) assert.ok(!d.esIpPrivada(ip), ip);
});

test('SSDP: lee cabeceras y descarta otros ST o errores', () => {
  const ok = d.leerRespuestaSsdp(Buffer.from('HTTP/1.1 200 OK\r\nLOCATION: http://10.0.0.5:8008/ssdp/device-desc.xml\r\nST: urn:dial-multiscreen-org:service:dial:1\r\n\r\n'));
  assert.equal(ok.location, 'http://10.0.0.5:8008/ssdp/device-desc.xml');
  assert.equal(d.leerRespuestaSsdp(Buffer.from('HTTP/1.1 200 OK\r\nST: upnp:rootdevice\r\n\r\n')), null);
  assert.equal(d.leerRespuestaSsdp(Buffer.from('HTTP/1.1 404 Not Found\r\n\r\n')), null);
});

test('XML: nombre y modelo con entidades', () => {
  assert.deepEqual(d.leerDescripcionXml('<root><device><friendlyName>Sala &amp; Caja</friendlyName><modelName>Bravia</modelName></device></root>'), { nombre: 'Sala & Caja', modelo: 'Bravia' });
});

test('descripción: nunca pide a una IP distinta de la que respondió', async () => {
  let pedidos = 0;
  const srv = http.createServer((_q, r) => { pedidos++; r.end('<friendlyName>x</friendlyName>'); });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${srv.address().port}/d.xml`;
  assert.deepEqual(await d.pedirDescripcion(url, '10.9.9.9'), {});
  assert.deepEqual(await d.pedirDescripcion('https://127.0.0.1/x', '127.0.0.1'), {});
  assert.deepEqual(await d.pedirDescripcion('no es url', '127.0.0.1'), {});
  assert.equal(pedidos, 0);
  assert.equal((await d.pedirDescripcion(url, '127.0.0.1')).nombre, 'x');
  srv.closeAllConnections(); srv.close();
});

/** Respondedor UDP que contesta a cualquier consulta, como haría un equipo por unicast. */
function respondedor(paquete) {
  const s = dgram.createSocket('udp4');
  s.on('message', (_m, info) => s.send(paquete, info.port, info.address));
  return new Promise(ok => s.bind(0, '127.0.0.1', () => ok(s)));
}

test('escaneo de extremo a extremo por UDP real, con mDNS y SSDP simulados', async () => {
  const xml = http.createServer((_q, r) => r.end('<friendlyName>TV Recepción</friendlyName><modelName>Bravia</modelName>'));
  await new Promise(ok => xml.listen(0, '127.0.0.1', ok));
  const mdns = await respondedor(respuestaCast({ ip: '10.0.0.50' }));
  const ssdp = await respondedor(Buffer.from(`HTTP/1.1 200 OK\r\nLOCATION: http://127.0.0.1:${xml.address().port}/d.xml\r\nST: urn:dial-multiscreen-org:service:dial:1\r\n\r\n`));
  const desc = d.crearDescubrimiento({
    interfaces: ['127.0.0.1'], ventanaMs: 250, permitirCualquierIp: true,
    destinoMdns: { host: '127.0.0.1', port: mdns.address().port },
    destinoSsdp: { host: '127.0.0.1', port: ssdp.address().port },
  });
  const lista = await desc.escanear();
  const cast = lista.find(e => e.ip === '10.0.0.50');
  assert.equal(cast.tipo, 'CHROMECAST');
  assert.equal(cast.requiere_internet, null);
  assert.equal(cast.nombre, 'Sala Norte');
  assert.deepEqual(Object.keys(cast).sort(), ['id', 'ip', 'modelo', 'nombre', 'pantalla_id', 'requiere_internet', 'servicios', 'tipo', 'visto_en']);
  const dial = lista.find(e => e.ip === '127.0.0.1');
  assert.equal(dial.nombre, 'TV Recepción');
  assert.equal(dial.tipo, 'DIAL');
  mdns.close(); ssdp.close(); xml.closeAllConnections(); xml.close();
});

test('paquete basura no tumba el escaneo; IP pública se descarta', async () => {
  const basura = await respondedor(Buffer.from([1, 2, 3]));
  const publica = await respondedor(respuestaCast({ ip: '8.8.8.8' }));
  const logs = [];
  const desc = d.crearDescubrimiento({
    interfaces: ['127.0.0.1'], ventanaMs: 150, permitirCualquierIp: true, log: m => logs.push(m),
    destinoMdns: { host: '127.0.0.1', port: basura.address().port },
    destinoSsdp: { host: '127.0.0.1', port: publica.address().port },
  });
  assert.deepEqual(await desc.escanear(), []);
  const desc2 = d.crearDescubrimiento({
    interfaces: ['127.0.0.1'], ventanaMs: 150, permitirCualquierIp: true,
    destinoMdns: { host: '127.0.0.1', port: publica.address().port },
    destinoSsdp: { host: '127.0.0.1', port: basura.address().port },
  });
  assert.deepEqual(await desc2.escanear(), []);
  assert.ok(logs.some(l => l.includes('ignorado')));
  basura.close(); publica.close();
});

test('escaneos simultáneos se reúnen en uno, y el manejador HTTP responde solo lo suyo', async () => {
  const mdns = await respondedor(respuestaCast());
  const desc = d.crearDescubrimiento({
    interfaces: ['127.0.0.1'], ventanaMs: 100, permitirCualquierIp: true,
    destinoMdns: { host: '127.0.0.1', port: mdns.address().port },
    destinoSsdp: { host: '127.0.0.1', port: mdns.address().port },
  });
  assert.equal(desc.escanear(), desc.escanear());
  const srv = http.createServer((q, r) => { if (!desc.manejadorHttp(q, r)) { r.writeHead(404); r.end(); } });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${srv.address().port}/api/v1/nodo`;
  const esc = await fetch(`${base}/equipos-detectados/escanear`, { method: 'POST' });
  assert.equal((await esc.json())[0].ip, '10.0.0.50');
  const lis = await fetch(`${base}/equipos-detectados`);
  assert.equal((await lis.json()).length, 1);
  assert.equal((await fetch(`${base}/otra`)).status, 404);
  assert.equal((await fetch(`${base}/equipos-detectados`, { method: 'DELETE' })).status, 404);
  srv.closeAllConnections(); srv.close(); mdns.close();
});
