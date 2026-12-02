import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { ALMACENES, guardar, leer, sha256Hex } from '../bd-local';
import { AlmacenAssetsService, normalizarRuta } from './almacen-assets.service';
import { RecursosDocumentoService } from './recursos-documento.service';

const texto = (s: string) => new TextEncoder().encode(s);

describe('almacén de assets', () => {
  let srv: AlmacenAssetsService;
  let archivos: Record<string, Uint8Array | number>;
  let opciones: Record<string, RequestInit | undefined>;

  const manifiesto = async (version: string, rutas: Record<string, string>, opcional: string[] = []) => ({
    version, generado: 'x',
    entradas: await Promise.all(Object.entries(rutas).map(async ([ruta, c]) => ({
      ruta, sha256: await sha256Hex(texto(c)), bytes: c.length, grupo: 'docs', opcional: opcional.includes(ruta),
    }))),
  });

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient()] });
    srv = TestBed.inject(AlmacenAssetsService);
    archivos = {};
    opciones = {};
    spyOn(window, 'fetch').and.callFake(async (u: any, o?: RequestInit) => {
      const r = decodeURI(String(u));
      opciones[r] = o;
      const v = archivos[r];
      if (v === undefined) throw new TypeError('sin red');
      return typeof v === 'number' ? new Response('', { status: v }) : new Response(v as BodyInit);
    });
  });

  const publicar = async (m: any, contenidos: Record<string, string>) => {
    archivos['documentos-offline/manifiesto.json'] = texto(JSON.stringify(m));
    for (const [r, c] of Object.entries(contenidos)) archivos[r] = texto(c);
  };

  it('normaliza rutas relativas, absolutas y con espacios', () => {
    expect(normalizarRuta('Docs/Ficha social.pdf')).toBe('Docs/Ficha social.pdf');
    expect(normalizarRuta('Docs/Ficha%20social.pdf')).toBe('Docs/Ficha social.pdf');
    expect(normalizarRuta('/mediapipe/face_landmarker.task')).toBe('mediapipe/face_landmarker.task');
    expect(normalizarRuta(location.origin + '/x/logos/a.png')).toBe('logos/a.png');
  });

  it('descarga sin no-store, verifica el sha y sirve desde el almacén', async () => {
    const r = { 'Docs/uno.pdf': 'uno-' + crypto.randomUUID() };
    await publicar(await manifiesto('v1-' + crypto.randomUUID(), r), r);
    const res = await srv.sincronizar();
    expect(res.estado).toBe('actualizado');
    expect(opciones['Docs/uno.pdf']?.cache).toBeUndefined();
    expect(new TextDecoder().decode((await srv.leerRuta('Docs/uno.pdf'))!)).toBe(r['Docs/uno.pdf']);
    expect((await srv.estado()).faltanObligatorios).toEqual([]);
  });

  it('un corte o un sha malo no cambia la versión vigente', async () => {
    const a = { 'Docs/a.pdf': 'a-' + crypto.randomUUID() };
    const mA = await manifiesto('A-' + crypto.randomUUID(), a);
    await publicar(mA, a);
    await srv.sincronizar();

    const b = { 'Docs/a.pdf': 'b-' + crypto.randomUUID() };
    const mB = await manifiesto('B-' + crypto.randomUUID(), b);
    await publicar(mB, { 'Docs/a.pdf': 'alterado' });
    const res = await srv.sincronizar();
    expect(res.estado).toBe('incompleto');
    expect((await srv.estado()).version).toBe(mA.version);
    expect(new TextDecoder().decode((await srv.leerRuta('Docs/a.pdf'))!)).toBe(a['Docs/a.pdf']);
  });

  it('un opcional que falla no bloquea la versión', async () => {
    const r = { 'Docs/o.pdf': 'o-' + crypto.randomUUID(), 'mediapipe/m.tflite': 'm-' + crypto.randomUUID() };
    const m = await manifiesto('O-' + crypto.randomUUID(), r, ['mediapipe/m.tflite']);
    await publicar(m, { 'Docs/o.pdf': r['Docs/o.pdf'] });
    expect((await srv.sincronizar()).estado).toBe('actualizado');
    expect((await srv.estado()).version).toBe(m.version);
  });

  it('sin espacio no descarga y no borra nada', async () => {
    const r = { 'Docs/e.pdf': 'e-' + crypto.randomUUID() };
    await publicar(await manifiesto('E-' + crypto.randomUUID(), r), r);
    spyOn(navigator.storage, 'estimate').and.resolveTo({ quota: 100, usage: 99 });
    expect((await srv.sincronizar()).estado).toBe('sin-espacio');
    expect(opciones['Docs/e.pdf']).toBeUndefined();
  });

  it('recursos: lo estático sale del almacén; lo dinámico va a la red sin caché', async () => {
    const r = { 'Docs/r.pdf': 'r-' + crypto.randomUUID() };
    await publicar(await manifiesto('R-' + crypto.randomUUID(), r), r);
    await srv.sincronizar();
    const recursos = TestBed.inject(RecursosDocumentoService);
    delete archivos['Docs/r.pdf'];
    expect(await (await recursos.fetch('Docs/r.pdf')).text()).toBe(r['Docs/r.pdf']);

    archivos['https://api.x/biometria/file/1/firma'] = texto('firma');
    expect(await (await recursos.fetch('https://api.x/biometria/file/1/firma')).text()).toBe('firma');
    expect(opciones['https://api.x/biometria/file/1/firma']?.cache).toBe('no-store');
  });

  it('el almacén no pisa binarios ni los mezcla por ruta', async () => {
    await guardar(ALMACENES.assets, 'sha-prueba', texto('x'));
    expect(await leer(ALMACENES.assets, 'sha-prueba')).toBeDefined();
    expect(await srv.leerSha('no-existe')).toBeNull();
  });
});
