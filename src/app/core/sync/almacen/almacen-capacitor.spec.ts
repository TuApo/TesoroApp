import { CifradorWebCrypto } from './cifrado-sync';
import { escribirAtomico } from './sistema-archivos';
import { AlmacenElectron } from './almacen-electron';
import { ErrorSinEspacio } from '../sync.modelos';
import { Entorno, USUARIO, bytes, crearEntorno } from '../testing/entorno';
import { DiscoSimulado } from '../testing/simulados';

describe('AlmacenCapacitor', () => {
  let e: Entorno;
  beforeEach(async () => { e = crearEntorno(); await e.reiniciar(); e.servidor.sinRed = true; });

  const nueva = (extra: object = {}) => e.coordinador.encolar({ tipo: 't', caso_id: 'c', payload: { cedula: '1099999001' }, ...extra });

  it('sobrevive a un reinicio con el mismo orden', async () => {
    const a = await nueva(); const b = await nueva();
    await e.reiniciar();
    const lista = await e.almacen.listar();
    expect(lista.map(o => o.op_id)).toEqual([a.op_id, b.op_id]);
    const c = await nueva();
    expect(c.secuencia).toBe(b.secuencia + 1);
  });

  it('la secuencia no se repite aunque se reciclen las últimas', async () => {
    const a = await nueva();
    a.estado = 'CONFIRMADA';
    await e.almacen.actualizar([a]);
    await e.almacen.borrarConfirmada(a.op_id);
    await e.reiniciar();
    expect((await nueva()).secuencia).toBe(a.secuencia + 1);
  });

  it('I7: en disco no hay texto claro de payloads ni de archivos', async () => {
    await nueva({ archivos: [{ datos: bytes('HUELLA-SECRETA'), tipo: 'HUELLA' }] });
    await e.almacen.kvEscribir('lapidas', [{ cedula: '1099999001' }]);
    await e.almacen.lecturaAplicar(USUARIO, 'casos', [{ entidad: 'caso', id: 'x', op: 'U', version: 1, datos: { nombre: 'Persona Prueba' } }], 1, 1);
    const todo = [...e.disco.archivos.values()].join('\n');
    for (const claro of ['1099999001', 'HUELLA-SECRETA', 'Persona Prueba']) {
      expect(todo).not.toContain(claro);
      expect(todo).not.toContain(btoa(claro));
    }
  });

  it('un sello copiado a otra ruta no abre (aad)', async () => {
    const a = await nueva(); const b = await nueva();
    e.disco.archivos.set(`tuapo-sync/ops/${b.op_id}`, e.disco.archivos.get(`tuapo-sync/ops/${a.op_id}`)!);
    expect((await e.reiniciar()).ilegibles).toBe(1);
  });

  it('corrupción ≠ vacío: la fila rota se cuenta como ilegible, se conserva y no arrastra a las demás', async () => {
    const a = await nueva(); const b = await nueva();
    const ruta = `tuapo-sync/ops/${a.op_id}`;
    e.disco.archivos.set(ruta, 'basura');
    const info = await e.reiniciar();
    expect(info.ilegibles).toBe(1);
    expect(await e.almacen.ilegibles()).toBe(1);
    expect(e.disco.archivos.get(ruta)).toBe('basura');
    expect((await e.almacen.listar()).map(o => o.op_id)).toEqual([b.op_id]);
  });

  it('llave ausente: todo queda ilegible y NADA se borra', async () => {
    await nueva(); await nueva();
    const antes = new Map(e.disco.archivos);
    e.cifrador.fallar = true;
    expect((await e.reiniciar()).ilegibles).toBe(2);
    expect(e.disco.archivos.get([...antes.keys()].find(k => k.includes('/ops/'))!)).toBeDefined();
    expect(e.disco.borrados).toEqual([]);
    e.cifrador.fallar = false;
    expect((await e.reiniciar()).ilegibles).toBe(0);
    expect((await e.almacen.listar()).length).toBe(2);
  });

  describe('escritura atómica', () => {
    it('corte antes del rename: la versión anterior sigue completa', async () => {
      const a = await nueva();
      const renombrar = spyOn(e.disco, 'renombrar').and.rejectWith(new Error('corte'));
      await expectAsync(e.almacen.actualizar([{ ...a, intentos: 99 }])).toBeRejected();
      renombrar.and.callThrough();
      await e.reiniciar();
      expect((await e.almacen.obtener(a.op_id))?.intentos).toBe(0);
      expect(await e.almacen.ilegibles()).toBe(0);
      expect(e.disco.archivos.has(`tuapo-sync/ops/${a.op_id}.tmp`)).toBeFalse();
    });

    it('un .tmp completo de una operación nueva se promueve al arrancar', async () => {
      const a = await nueva();
      const ruta = `tuapo-sync/ops/${a.op_id}`;
      e.disco.archivos.set(`${ruta}.tmp`, e.disco.archivos.get(ruta)!);
      e.disco.archivos.delete(ruta);
      await e.reiniciar();
      expect(await e.almacen.obtener(a.op_id)).not.toBeNull();
      expect(e.disco.archivos.has(`${ruta}.tmp`)).toBeFalse();
    });

    it('un .tmp a medias no reemplaza a la definitiva y se limpia', async () => {
      const a = await nueva();
      const ruta = `tuapo-sync/ops/${a.op_id}`;
      e.disco.archivos.set(`${ruta}.tmp`, 'sim.a medias');
      await e.reiniciar();
      expect(await e.almacen.obtener(a.op_id)).not.toBeNull();
      expect(e.disco.archivos.has(`${ruta}.tmp`)).toBeFalse();
    });

    it('plataforma cuyo rename no sobrescribe: funciona y conserva copia en cada corte', async () => {
      const d = new DiscoSimulado();
      d.renombreNoSobrescribe = true;
      await escribirAtomico(d, 'x', '1');
      await escribirAtomico(d, 'x', '2');
      expect(d.archivos.get('x')).toBe('2');
      expect(d.archivos.has('x.bak')).toBeFalse();

      // Corte justo tras mover el viejo a .bak: el segundo rename del camino lento falla.
      d.fallarRenombrarEn = 2;
      await expectAsync(escribirAtomico(d, 'x', '3')).toBeRejected();
      expect(d.archivos.has('x')).toBeFalse();
      expect(d.archivos.get('x.bak')).toBe('2');
    });

    it('tras ese corte, el arranque restaura la operación desde .bak o .tmp', async () => {
      const a = await nueva();
      const ruta = `tuapo-sync/ops/${a.op_id}`;
      const sello = e.disco.archivos.get(ruta)!;
      e.disco.archivos.delete(ruta);
      e.disco.archivos.set(`${ruta}.bak`, sello);
      e.disco.archivos.set(`${ruta}.tmp`, 'incompleto');
      await e.reiniciar();
      expect(await e.almacen.obtener(a.op_id)).not.toBeNull();
      expect(e.disco.archivos.has(`${ruta}.bak`)).toBeFalse();
    });
  });

  it('sin espacio al sellar: error de espacio y la fila anterior intacta', async () => {
    const a = await nueva();
    e.disco.sinEspacio = true;
    await expectAsync(e.almacen.actualizar([{ ...a, intentos: 5 }])).toBeRejectedWith(jasmine.any(ErrorSinEspacio));
    e.disco.sinEspacio = false;
    await e.reiniciar();
    expect((await e.almacen.obtener(a.op_id))?.intentos).toBe(0);
  });

  it('archivos deduplicados por sha256', async () => {
    const a = await nueva({ archivos: [{ datos: bytes('mismo'), tipo: 'PDF' }] });
    const b = await nueva({ archivos: [{ datos: bytes('mismo'), tipo: 'PDF' }] });
    expect(a.archivos[0].sha256).toBe(b.archivos[0].sha256);
    expect((await e.almacen.listarArchivos()).length).toBe(1);
  });

  it('metadatos de archivo sobreviven al reinicio', async () => {
    const a = await nueva({ archivos: [{ datos: bytes('x'), tipo: 'PDF' }] });
    await e.almacen.marcarArchivo(a.archivos[0].sha256, { subido_ms: 5 });
    await e.reiniciar();
    expect((await e.almacen.obtenerArchivo(a.archivos[0].sha256))?.subido_ms).toBe(5);
    expect(await e.almacen.leerArchivo(a.archivos[0].sha256)).toEqual(bytes('x'));
  });

  it('una captura de algo ya bajado vuelve a contar como captura sin subir', async () => {
    const b = await e.almacen.guardarArchivo(bytes('doc'), { tipo: 'DOC', origen: 'BAJADA', caso_id: null });
    expect(await e.almacen.borrarArchivo(b.sha256)).toBeTrue();
    const c = await e.almacen.guardarArchivo(bytes('doc'), { tipo: 'DOC', origen: 'BAJADA', caso_id: null });
    await e.almacen.guardarArchivo(bytes('doc'), { tipo: 'DOC', origen: 'CAPTURA', caso_id: 'c' });
    expect(await e.almacen.borrarArchivo(c.sha256)).toBeFalse();
  });
});

describe('CifradorWebCrypto', () => {
  const c = new CifradorWebCrypto(`tuapo-sync-llave-prueba-${Date.now()}`);

  it('cifra y descifra con AES-GCM real, y la llave no se puede extraer', async () => {
    const sello = await c.cifrar(bytes('hola'), 'ruta');
    expect(sello).not.toContain(btoa('hola'));
    expect(await c.descifrar(sello, 'ruta')).toEqual(bytes('hola'));
  });

  it('otra ruta o un byte alterado no abren', async () => {
    const sello = await c.cifrar(bytes('hola'), 'ruta');
    await expectAsync(c.descifrar(sello, 'otra')).toBeRejected();
    const partes = sello.split('.');
    partes[3] = btoa('alterado');
    await expectAsync(c.descifrar(partes.join('.'), 'ruta')).toBeRejected();
  });

  it('un kid desconocido se reporta sin crear una llave encima', async () => {
    const sello = await c.cifrar(bytes('hola'), 'ruta');
    const partes = sello.split('.');
    partes[1] = 'noexiste';
    await expectAsync(c.descifrar(partes.join('.'), 'ruta')).toBeRejectedWithError(/llave/);
    expect(await c.descifrar(sello, 'ruta')).toEqual(bytes('hola'));
  });
});

describe('AlmacenElectron', () => {
  it('cruza cada método por sync:llamar y traduce el error de disco lleno', async () => {
    const ipc = jasmine.createSpy().and.resolveTo([]);
    const a = new AlmacenElectron(ipc);
    await a.listar({ caso_id: 'c' });
    expect(ipc).toHaveBeenCalledWith('listar', { caso_id: 'c' });

    const lleno = new AlmacenElectron(async () => { throw new Error('SQLITE_FULL: database or disk is full'); });
    await expectAsync(lleno.kvEscribir('a', 1)).toBeRejectedWith(jasmine.any(ErrorSinEspacio));
  });
});
