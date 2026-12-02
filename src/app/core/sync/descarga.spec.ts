import { consultarConOverlay } from './consulta-local';
import { kConjuntos, kLapidas } from './descarga';
import { CambioBajada, ErrorSinEspacio, ErrorSync, EstadoConjunto } from './sync.modelos';
import { Entorno, USUARIO, bytes, crearEntorno } from './testing/entorno';
import { sha256Hex } from './sync.util';

const caso = (id: string, version = 1, datos: object = { estado: 'EN_PROCESO' }): CambioBajada => ({ entidad: 'caso', id, op: 'U', version, datos: datos as any });

describe('Descarga activa', () => {
  let e: Entorno;
  beforeEach(async () => { e = crearEntorno(); await e.reiniciar(); });

  const estado = async (n = 'casos') => (await e.almacen.kvLeer<Record<string, EstadoConjunto>>(kConjuntos(USUARIO)))?.[n];
  const filas = async (conjunto = 'casos') => (await e.almacen.lecturaConsultar(USUARIO, { conjunto })).map(f => f.id).sort();

  it('pagina hasta el final, deja el cursor y marca completitud y antigüedad', async () => {
    e.servidor.publicar('casos', caso('a'), caso('b'), caso('c'));
    const r = await e.descarga.descargar();
    expect(r.parada).toBeNull();
    expect(await filas()).toEqual(['a', 'b', 'c']);
    const est = await estado();
    expect(est).toEqual(jasmine.objectContaining({ cursor: '3', completo: true, filas: 3, descargado_ms: e.reloj.ms }));
  });

  it('una copia ilegible en el equipo se vuelve a bajar entera, no queda vacía con el cursor adelante', async () => {
    e.servidor.publicar('casos', caso('a'), caso('b'));
    await e.descarga.descargar();
    const ruta = [...e.disco.archivos.keys()].find(k => k.includes('/lectura/') && k.endsWith('casos__caso'))!;
    e.disco.archivos.set(ruta, 'ilegible');
    await e.reiniciar();
    const pedir = spyOn(e.servidor, 'cambios').and.callThrough();
    await e.descarga.descargar();
    expect(pedir.calls.first().args[1]).toBeNull();
    expect(await filas()).toEqual(['a', 'b']);
    expect((await estado())?.completo).toBeTrue();
  });

  it('incremental: sólo pide desde el cursor', async () => {
    e.servidor.publicar('casos', caso('a'));
    await e.descarga.descargar();
    e.servidor.publicar('casos', caso('b'));
    const pedir = spyOn(e.servidor, 'cambios').and.callThrough();
    await e.descarga.descargar();
    expect(pedir.calls.mostRecent().args[1]).toBe('1');
    expect(await filas()).toEqual(['a', 'b']);
  });

  it('corte a mitad: reanuda desde la última página y queda incompleto entretanto', async () => {
    e.servidor.tamPagina = 1;
    e.servidor.publicar('casos', caso('a'), caso('b'));
    const real = e.servidor.cambios.bind(e.servidor);
    let n = 0;
    spyOn(e.servidor, 'cambios').and.callFake(async (c, cur, l) => {
      if (n++ === 1) { e.servidor.sinRed = true; }
      return real(c, cur, l);
    });
    expect((await e.descarga.descargar()).parada).toBe('sin-red');
    expect((await estado())?.completo).toBeFalse();
    expect((await estado())?.cursor).toBe('1');
    e.servidor.sinRed = false;
    expect((await e.descarga.descargar()).parada).toBeNull();
    expect((await estado())?.completo).toBeTrue();
  });

  it('versión vieja no pisa la nueva; tombstone borra', async () => {
    e.servidor.publicar('casos', caso('a', 5, { nombre: 'nuevo' }), caso('a', 3, { nombre: 'viejo' }), caso('b'), { entidad: 'caso', id: 'b', op: 'D', version: 2 });
    await e.descarga.descargar();
    expect(await filas()).toEqual(['a']);
    expect((await e.almacen.lecturaObtener(USUARIO, 'caso', 'a'))?.datos['nombre']).toBe('nuevo');
  });

  it('410: snapshot desde cero y barre lo que ya no existe, salvo casos con pendientes', async () => {
    e.servidor.publicar('casos', caso('queda'), caso('sobra'), caso('con-pendiente'));
    await e.descarga.descargar();
    e.servidor.sinRed = true;
    await e.coordinador.encolar({ tipo: 't', caso_id: 'con-pendiente', payload: {} });
    e.servidor.sinRed = false;

    e.servidor.cursoresVencidos.add('3');
    e.servidor.conjuntos.set('casos', [caso('queda', 2)]);
    const r = await e.descarga.descargar();
    expect(r.parada).toBeNull();
    expect(await filas()).toEqual(['con-pendiente', 'queda']);
    expect((await estado())?.en_snapshot).toBeFalse();
    expect((await estado())?.generacion).toBe(2);
  });

  it('snapshot cortado: no barre nada hasta terminar', async () => {
    e.servidor.publicar('casos', caso('a'), caso('b'));
    await e.descarga.descargar();
    e.servidor.cursoresVencidos.add('2');
    e.servidor.conjuntos.set('casos', [caso('a', 2), caso('nuevo', 1), caso('c2', 1)]);
    const real = e.servidor.cambios.bind(e.servidor);
    let n = 0;
    spyOn(e.servidor, 'cambios').and.callFake(async (c, cur, l) => {
      n++;
      if (n === 3) throw { status: 0 };
      return real(c, cur, l);
    });
    await e.descarga.descargar();
    expect(await filas()).toContain('b');
    expect((await estado())?.en_snapshot).toBeTrue();
  });

  describe('I6: hash_alcance', () => {
    it('cambia el alcance: purga lo descargado y deja las capturas y sus filas', async () => {
      e.servidor.publicar('casos', caso('fuera'), caso('con-pendiente'));
      e.servidor.archivos.set(await sha256Hex(bytes('asset')), bytes('asset'));
      e.servidor.publicar('casos', { entidad: 'archivo', id: 'f', op: 'U', version: 1, datos: { sha256: await sha256Hex(bytes('asset')), tipo: 'DOC' } });
      await e.descarga.descargar();
      expect((await e.almacen.listarArchivos()).length).toBe(1);

      e.servidor.sinRed = true;
      const op = await e.coordinador.encolar({ tipo: 't', caso_id: 'con-pendiente', payload: {}, archivos: [{ datos: bytes('firma'), tipo: 'FIRMA' }] });
      e.servidor.sinRed = false;

      e.servidor.manifiestoActual = { hash_alcance: 'A2', conjuntos: [{ nombre: 'casos' }] };
      e.servidor.conjuntos.set('casos', []);
      const r = await e.descarga.descargar();

      expect(r.purgado).toBeTrue();
      expect(await filas()).toEqual(['con-pendiente']);
      expect((await e.almacen.obtener(op.op_id))?.estado).toBe('PENDIENTE');
      expect(await e.almacen.leerArchivo(op.archivos[0].sha256)).not.toBeNull();
      expect(await e.almacen.leerArchivo(await sha256Hex(bytes('asset')))).toBeNull();
    });

    it('mismo alcance: no purga', async () => {
      e.servidor.publicar('casos', caso('a'));
      await e.descarga.descargar();
      expect((await e.descarga.descargar()).purgado).toBeFalse();
      expect(await filas()).toEqual(['a']);
    });

    it('un conjunto que sale del manifiesto se purga', async () => {
      e.servidor.manifiestoActual = { hash_alcance: 'A1', conjuntos: [{ nombre: 'casos' }, { nombre: 'vetados' }] };
      e.servidor.publicar('vetados', { entidad: 'vetado', id: 'v', op: 'U', version: 1, datos: {} });
      await e.descarga.descargar();
      e.servidor.manifiestoActual = { hash_alcance: 'A1', conjuntos: [{ nombre: 'casos' }] };
      await e.descarga.descargar();
      expect(await filas('vetados')).toEqual([]);
    });
  });

  describe('sin espacio', () => {
    it('poco espacio: no baja nada', async () => {
      e.servidor.publicar('casos', caso('a'));
      e.libres = 10;
      expect((await e.descarga.descargar()).parada).toBe('sin-espacio');
      expect(await filas()).toEqual([]);
    });

    it('se queda sin espacio a mitad: se pausa, el cursor no avanza y al liberar sigue', async () => {
      e.servidor.tamPagina = 1;
      e.servidor.publicar('casos', caso('a'), caso('b'));
      const real = e.almacen.lecturaAplicar.bind(e.almacen);
      let n = 0;
      spyOn(e.almacen, 'lecturaAplicar').and.callFake(async (...a: Parameters<typeof real>) => {
        if (n++ === 1) throw new ErrorSinEspacio();
        return real(...a);
      });
      expect((await e.descarga.descargar()).parada).toBe('sin-espacio');
      expect((await estado())?.cursor).toBe('1');
      expect((await estado())?.completo).toBeFalse();
      expect((await e.descarga.descargar()).parada).toBeNull();
      expect(await filas()).toEqual(['a', 'b']);
    });

    it('lo pendiente no se toca cuando se pausa', async () => {
      e.servidor.sinRed = true;
      const op = await e.coordinador.encolar({ tipo: 't', caso_id: 'c', payload: {} });
      e.servidor.sinRed = false;
      e.libres = 0;
      await e.descarga.descargar();
      expect((await e.almacen.obtener(op.op_id))?.estado).toBe('PENDIENTE');
    });
  });

  it('archivo visto en una bajada posterior a la subida lo marca; antes de subirlo no', async () => {
    const op = await e.coordinador.encolar({ tipo: 't', caso_id: 'c', payload: {}, archivos: [{ datos: bytes('pdf'), tipo: 'PDF' }] });
    const sha = op.archivos[0].sha256;
    e.servidor.archivos.set(sha, bytes('pdf'));
    e.servidor.publicar('casos', { entidad: 'archivo', id: 'f1', op: 'U', version: 1, datos: { sha256: sha, caso_id: 'c', tipo: 'PDF' } });
    await e.descarga.descargar();
    expect((await e.almacen.obtenerArchivo(sha))?.visto_ms).toBeNull();

    await e.coordinador.enviarPendientes();
    e.avanzar(1000);
    e.servidor.publicar('casos', { entidad: 'archivo', id: 'f1', op: 'U', version: 2, datos: { sha256: sha, caso_id: 'c', tipo: 'PDF' } });
    await e.descarga.descargar();
    expect((await e.almacen.obtenerArchivo(sha))?.visto_ms).toBe(e.reloj.ms);
  });

  it('baja los binarios del conjunto, verifica sha y sin archivo queda incompleto', async () => {
    const bien = await sha256Hex(bytes('cedula'));
    e.servidor.archivos.set(bien, bytes('cedula'));
    e.servidor.publicar('casos', { entidad: 'archivo', id: 'f1', op: 'U', version: 1, datos: { sha256: bien, tipo: 'CEDULA' } });
    await e.descarga.descargar();
    expect(await e.almacen.leerArchivo(bien)).toEqual(bytes('cedula'));
    expect((await estado())?.completo).toBeTrue();

    const falta = await sha256Hex(bytes('no esta'));
    e.servidor.publicar('casos', { entidad: 'archivo', id: 'f2', op: 'U', version: 1, datos: { sha256: falta, tipo: 'CEDULA' } });
    await e.descarga.descargar();
    expect((await estado())?.completo).toBeFalse();
    expect((await estado())?.archivos_faltantes).toBe(1);
  });

  it('un binario con sha distinto no se guarda', async () => {
    const sha = 'a'.repeat(64);
    e.servidor.archivos.set(sha, bytes('otro'));
    e.servidor.publicar('casos', { entidad: 'archivo', id: 'f', op: 'U', version: 1, datos: { sha256: sha } });
    await e.descarga.descargar();
    expect((await e.almacen.listarArchivos()).length).toBe(0);
  });

  it('sync_validacion resuelve una PENDIENTE_VALIDACION', async () => {
    const a = await e.coordinador.encolar({ tipo: 't', payload: {} });
    const b = await e.coordinador.encolar({ tipo: 't', payload: {} });
    e.servidor.guion = o => ({ op_id: o.op_id, estado: 'PENDIENTE_VALIDACION' });
    await e.coordinador.enviarPendientes();
    e.servidor.publicar('casos',
      { entidad: 'sync_validacion', id: a.op_id, op: 'U', version: 1, datos: { op_id: a.op_id, estado: 'APLICADA' } },
      { entidad: 'sync_validacion', id: b.op_id, op: 'U', version: 1, datos: { op_id: b.op_id, estado: 'RECHAZADA', codigo: 'MINUCIAS', mensaje: 'volver a capturar' } });
    await e.descarga.descargar();
    expect((await e.almacen.obtener(a.op_id))?.estado).toBe('CONFIRMADA');
    const rechazada = await e.almacen.obtener(b.op_id);
    expect(rechazada?.estado).toBe('RECHAZADA');
    expect(rechazada?.error?.codigo).toBe('MINUCIAS');
  });

  it('un caso con lápida no vuelve a bajar, salvo que se reabra con versión nueva', async () => {
    await e.almacen.kvEscribir(kLapidas(USUARIO), [{ caso_id: 'x', cedula: '1', proceso_id: 'p', version: 5, reciclado_ms: 1 }]);
    e.servidor.publicar('casos', caso('x', 5), { entidad: 'documento', id: 'd', op: 'U', version: 1, datos: { caso_id: 'x' } });
    await e.descarga.descargar();
    expect(await filas()).toEqual([]);
    e.servidor.publicar('casos', caso('x', 6));
    await e.descarga.descargar();
    expect(await filas()).toEqual(['x']);
    expect(await e.almacen.kvLeer(kLapidas(USUARIO))).toEqual([]);
  });

  it('forma real de ms-hr: id numérico, version null sobrescribe, proceso es el caso', async () => {
    e.servidor.publicar('casos',
      { entidad: 'proceso', id: 77 as any, op: 'U', version: 2, datos: { contratado: 0 } },
      { entidad: 'biometria', id: 5 as any, op: 'U', version: null, datos: { foto_doc_id: 1 } });
    await e.descarga.descargar();
    expect(await filas()).toEqual(['5', '77']);
    expect((await e.almacen.lecturaObtener(USUARIO, 'proceso', '77'))?.caso_id).toBe('77');
    e.servidor.publicar('casos', { entidad: 'biometria', id: 5 as any, op: 'U', version: null, datos: { foto_doc_id: 2 } });
    await e.descarga.descargar();
    expect((await e.almacen.lecturaObtener(USUARIO, 'biometria', '5'))?.datos['foto_doc_id']).toBe(2);
  });

  it('disponible=false: no lo pide y queda como incompleto, nunca como sincronizado', async () => {
    e.servidor.manifiestoActual = { hash_alcance: 'A1', conjuntos: [{ nombre: 'documentos', disponible: false }, { nombre: 'casos' }] };
    const pedir = spyOn(e.servidor, 'cambios').and.callThrough();
    expect((await e.descarga.descargar()).parada).toBeNull();
    expect(pedir.calls.allArgs().map(a => a[0])).toEqual(['casos']);
    expect(await estado('documentos')).toEqual(jasmine.objectContaining({ completo: false, no_disponible: true }));
  });

  it('un conjunto que falla (501) no deja sin bajar a los demás; 403 no se toma por sesión caída', async () => {
    e.servidor.manifiestoActual = { hash_alcance: 'A1', conjuntos: [{ nombre: 'roto' }, { nombre: 'prohibido' }, { nombre: 'casos' }] };
    e.servidor.publicar('casos', caso('a'));
    const real = e.servidor.cambios.bind(e.servidor);
    spyOn(e.servidor, 'cambios').and.callFake(async (c, cur, l) => {
      if (c === 'roto') throw new ErrorSync(501);
      if (c === 'prohibido') throw new ErrorSync(403);
      return real(c, cur, l);
    });
    expect((await e.descarga.descargar()).parada).toBe('servidor');
    expect(await filas()).toEqual(['a']);
    expect((await estado('roto'))?.no_disponible).toBeTrue();
    expect((await estado('casos'))?.completo).toBeTrue();
  });

  it('errores del manifiesto: 404 es «servidor», sin red es «sin-red», nada revienta', async () => {
    e.servidor.statusManifiesto = 404;
    expect((await e.descarga.descargar()).parada).toBe('servidor');
    e.servidor.statusManifiesto = null;
    e.servidor.sinRed = true;
    expect((await e.descarga.descargar()).parada).toBe('sin-red');
  });

  it('entrega max_offline_hasta del manifiesto', async () => {
    e.servidor.manifiestoActual = { hash_alcance: 'A1', conjuntos: [], max_offline_hasta: '2026-11-16T00:00:00Z' };
    expect((await e.descarga.descargar()).max_offline_hasta).toBe('2026-11-16T00:00:00Z');
  });

  it('cada usuario tiene su propia copia', async () => {
    e.servidor.publicar('casos', caso('a'));
    await e.descarga.descargar();
    expect((await e.almacen.lecturaConsultar('otro', { conjunto: 'casos' })).length).toBe(0);
  });
});

describe('Consulta local con overlay', () => {
  let e: Entorno;
  const vista = (id: string, datos: object) => ({ conjunto: 'casos', entidad: 'caso', id, accion: 'upsert' as const, datos: datos as any });
  const consulta = () => consultarConOverlay(e.almacen, USUARIO, { entidad: 'caso' });

  beforeEach(async () => { e = crearEntorno(); await e.reiniciar(); });

  it('un caso capturado sin red sale en el listado, marcado', async () => {
    e.servidor.publicar('casos', caso('srv', 1, { nombre: 'del servidor' }));
    await e.descarga.descargar();
    e.servidor.sinRed = true;
    const op = await e.coordinador.encolar({ tipo: 'crear', caso_id: 'loc', payload: {}, vista: vista('loc', { nombre: 'capturado' }) });
    const filas = await consulta();
    expect(filas.map(f => f['nombre']).sort()).toEqual(['capturado', 'del servidor']);
    expect(filas.find(f => f['id'] === 'loc')?._local).toEqual({ op_id: op.op_id, estado: 'PENDIENTE' });
    expect(filas.find(f => f['id'] === 'srv')?._local).toBeUndefined();
  });

  it('una edición pendiente se ve sobre la fila descargada', async () => {
    e.servidor.publicar('casos', caso('a', 1, { nombre: 'viejo', tel: '1' }));
    await e.descarga.descargar();
    e.servidor.sinRed = true;
    await e.coordinador.encolar({ tipo: 'editar', caso_id: 'a', payload: {}, vista: vista('a', { nombre: 'nuevo' }) });
    expect(await consulta()).toEqual([jasmine.objectContaining({ id: 'a', nombre: 'nuevo', tel: '1' })]);
  });

  it('un borrado pendiente queda marcado, no desaparece', async () => {
    e.servidor.publicar('casos', caso('a'));
    await e.descarga.descargar();
    e.servidor.sinRed = true;
    await e.coordinador.encolar({ tipo: 'borrar', caso_id: 'a', payload: {}, vista: { conjunto: 'casos', entidad: 'caso', id: 'a', accion: 'borrar' } });
    expect((await consulta())[0]._local?.borrado).toBeTrue();
  });

  it('confirmada sigue visible hasta bajar su versión, y usa el id real sin duplicar', async () => {
    e.servidor.guion = o => ({ op_id: o.op_id, estado: 'APLICADA', ids: { loc: 'real-1' }, version: 4 });
    await e.coordinador.encolar({ tipo: 'crear', caso_id: 'loc', payload: {}, vista: vista('loc', { nombre: 'capturado' }) });
    await e.coordinador.enviarPendientes();
    expect((await consulta()).map(f => f['id'])).toEqual(['real-1']);

    e.servidor.publicar('casos', caso('real-1', 4, { nombre: 'capturado', extra: 'del servidor' }));
    await e.descarga.descargar();
    const filas = await consulta();
    expect(filas.length).toBe(1);
    expect(filas[0]._local).toBeUndefined();
    expect(filas[0]['extra']).toBe('del servidor');
  });

  it('una rechazada se sigue viendo: no desaparece del listado', async () => {
    e.servidor.guion = o => ({ op_id: o.op_id, estado: 'RECHAZADA' });
    await e.coordinador.encolar({ tipo: 'crear', caso_id: 'loc', payload: {}, vista: vista('loc', { nombre: 'x' }) });
    await e.coordinador.enviarPendientes();
    expect((await consulta())[0]._local?.estado).toBe('RECHAZADA');
  });

  it('no enseña lo capturado por otro usuario', async () => {
    e.servidor.sinRed = true;
    await e.coordinador.encolar({ tipo: 'crear', caso_id: 'loc', payload: {}, vista: vista('loc', {}) });
    expect((await consultarConOverlay(e.almacen, 'otro', { entidad: 'caso' })).length).toBe(0);
  });
});
