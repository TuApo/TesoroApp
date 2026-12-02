import { K_MAPA_IDS } from './coordinador';
import { ErrorSinEspacio } from './sync.modelos';
import { Entorno, USUARIO, bytes, crearEntorno } from './testing/entorno';
import { hashPayload } from './sync.util';

const UNA_HORA = 3_600_000;

describe('Coordinador: subida', () => {
  let e: Entorno;
  beforeEach(async () => { e = crearEntorno(); await e.reiniciar(); });

  const op = (caso: string | null, extra: object = {}) => e.coordinador.encolar({ tipo: 'hr.candidato.upsert', caso_id: caso, payload: { x: Math.random() }, ...extra });

  it('confirma lo enviado y lleva los campos del contrato', async () => {
    const o = await op('c1');
    expect(await e.coordinador.enviarPendientes()).toEqual({ enviadas: 1, parada: null });
    const enviado = e.servidor.lotes[0][0];
    expect(Object.keys(enviado).sort()).toEqual(['archivos', 'base_version', 'capturado_en', 'caso_id', 'depende_de', 'dispositivo_id', 'hash_payload', 'op_id', 'payload', 'tipo', 'usuario_id']);
    expect(enviado.hash_payload).toBe(await hashPayload(enviado.payload));
    expect((await e.almacen.obtener(o.op_id))?.estado).toBe('CONFIRMADA');
  });

  it('corte de red a mitad de lote: nada se pierde y nada se aplica dos veces', async () => {
    const a = await op('c1'); const b = await op('c2'); const c = await op('c3');
    e.servidor.cortarTrasAplicar = 2;
    expect((await e.coordinador.enviarPendientes()).parada).toBe('sin-red');
    expect(await e.estados()).toEqual({ [a.op_id]: 'PENDIENTE', [b.op_id]: 'PENDIENTE', [c.op_id]: 'PENDIENTE' });

    e.servidor.sinRed = false;
    e.avanzar(UNA_HORA);
    await e.coordinador.enviarPendientes();
    expect(await e.estados()).toEqual({ [a.op_id]: 'CONFIRMADA', [b.op_id]: 'CONFIRMADA', [c.op_id]: 'CONFIRMADA' });
    expect(e.servidor.efectos.filter(x => x === a.op_id).length).toBe(1);
    expect(e.servidor.efectos.length).toBe(3);
  });

  it('reinicio en ENVIANDO: vuelve a PENDIENTE y reenvía con el mismo op_id', async () => {
    const a = await op('c1');
    a.estado = 'ENVIANDO';
    a.enviada = true;
    await e.almacen.actualizar([a]);

    const info = await e.reiniciar();
    expect(info.recuperadas).toBe(1);
    expect((await e.almacen.obtener(a.op_id))?.estado).toBe('PENDIENTE');

    await e.coordinador.enviarPendientes();
    expect(e.servidor.lotes[0][0].op_id).toBe(a.op_id);
    expect((await e.almacen.obtener(a.op_id))?.estado).toBe('CONFIRMADA');
  });

  it('apagón con el envío en vuelo tras un cierre real: el proceso muere con ENVIANDO en disco', async () => {
    const a = await op('c1');
    e.servidor.enviarOperaciones = () => new Promise(() => undefined);
    void e.coordinador.enviarPendientes();
    await new Promise(r => setTimeout(r, 20));
    expect((await e.almacen.obtener(a.op_id))?.estado).toBe('ENVIANDO');
    expect((await e.reiniciar()).recuperadas).toBe(1);
  });

  it('respuesta perdida: el servidor aplicó, se reenvía y DUPLICADA la confirma sin repetir efectos', async () => {
    const a = await op('c1');
    e.servidor.guion = o => ({ op_id: o.op_id, estado: 'APLICADA', version: 7, ids: { 'c1': 'real-1' } });
    e.servidor.perderRespuesta = true;
    await e.coordinador.enviarPendientes();
    expect((await e.almacen.obtener(a.op_id))?.estado).toBe('PENDIENTE');
    expect(e.servidor.efectos.length).toBe(1);

    e.avanzar(UNA_HORA);
    await e.coordinador.enviarPendientes();
    const final = await e.almacen.obtener(a.op_id);
    expect(final?.estado).toBe('CONFIRMADA');
    expect(final?.respuesta?.estado).toBe('DUPLICADA');
    expect(final?.respuesta?.version).toBe(7);
    expect(e.servidor.efectos.length).toBe(1);
    expect(await e.almacen.kvLeer(K_MAPA_IDS)).toEqual({ c1: 'real-1' });
  });

  it('DUPLICADA directa se trata como confirmación', async () => {
    const a = await op('c1');
    e.servidor.guion = o => ({ op_id: o.op_id, estado: 'DUPLICADA', version: 2 });
    await e.coordinador.enviarPendientes();
    expect((await e.almacen.obtener(a.op_id))?.estado).toBe('CONFIRMADA');
  });

  it('CONFLICTO: va a bandeja con el dato actual, bloquea su caso y los demás siguen', async () => {
    const a = await op('c1');
    const siguiente = await op('c1');
    const otro = await op('c2');
    e.servidor.guion = o => (o.op_id === a.op_id ? { op_id: o.op_id, estado: 'CONFLICTO', actual: { version: 9, nombre: 'otro' } } : undefined);
    await e.coordinador.enviarPendientes();

    const conflicto = await e.almacen.obtener(a.op_id);
    expect(conflicto?.estado).toBe('CONFLICTO');
    expect(conflicto?.respuesta?.actual?.version).toBe(9);
    expect((await e.almacen.obtener(siguiente.op_id))?.estado).toBe('BLOQUEADA');
    expect((await e.almacen.obtener(otro.op_id))?.estado).toBe('CONFIRMADA');
    expect(e.servidor.lotes.flat().map(o => o.op_id)).not.toContain(siguiente.op_id);
  });

  it('conflicto resuelto con «usar mi versión»: sube base_version sin cambiar el hash y libera lo bloqueado', async () => {
    const a = await op('c1');
    const b = await op('c1');
    e.servidor.guion = o => (o.op_id === a.op_id && o.base_version !== 9 ? { op_id: o.op_id, estado: 'CONFLICTO', actual: { version: 9 } } : undefined);
    await e.coordinador.enviarPendientes();
    await e.coordinador.reintentar(a.op_id, { usarVersionActual: true });
    await e.coordinador.enviarPendientes();
    expect(await e.estados()).toEqual({ [a.op_id]: 'CONFIRMADA', [b.op_id]: 'CONFIRMADA' });
    const envios = e.servidor.lotes.flat().filter(o => o.hash_payload === a.hash_payload);
    expect(envios[1].op_id).not.toBe(envios[0].op_id);
    expect(envios[1].base_version).toBe(9);
    expect(envios[1].hash_payload).toBe(envios[0].hash_payload);
  });

  it('RECHAZADA: queda visible, sus dependientes de otro caso se bloquean y al reintentar sale', async () => {
    const a = await op('c1');
    const dep = await op('c2', { depende_de: [a.op_id] });
    let rechazar = true;
    e.servidor.guion = o => (rechazar && o.op_id === a.op_id ? { op_id: o.op_id, estado: 'RECHAZADA', codigo: 'X', mensaje: 'no' } : undefined);
    await e.coordinador.enviarPendientes();
    expect((await e.almacen.obtener(a.op_id))?.error).toEqual({ codigo: 'X', mensaje: 'no' });
    expect((await e.almacen.obtener(dep.op_id))?.estado).toBe('BLOQUEADA');
    expect(e.servidor.lotes.flat().map(o => o.op_id)).not.toContain(dep.op_id);

    rechazar = false;
    await e.coordinador.reintentar(a.op_id);
    await e.coordinador.enviarPendientes();
    expect(await e.estados()).toEqual({ [a.op_id]: 'CONFIRMADA', [dep.op_id]: 'CONFIRMADA' });
  });

  it('reintentar usa otro op_id: el servidor repetiría el rechazo; la fila local y sus dependientes no cambian', async () => {
    const a = await op('c1');
    const dep = await op('c2', { depende_de: [a.op_id] });
    let rechazar = true;
    e.servidor.guion = o => (rechazar ? { op_id: o.op_id, estado: 'RECHAZADA', mensaje: 'no' } : undefined);
    await e.coordinador.enviarPendientes();
    await e.coordinador.reintentar(a.op_id);
    rechazar = false;
    await e.coordinador.enviarPendientes();

    const local = await e.almacen.obtener(a.op_id);
    expect(local?.estado).toBe('CONFIRMADA');
    const nuevoId = local!.op_id_envio!;
    expect(nuevoId).not.toBe(a.op_id);
    const envioDep = e.servidor.lotes.flat().find(o => o.op_id === dep.op_id)!;
    expect(envioDep.depende_de).toEqual([nuevoId]);
  });

  it('reenviar sin pasar por «reintentar» no confirma un rechazo guardado', async () => {
    const a = await op('c1');
    e.servidor.guion = o => ({ op_id: o.op_id, estado: 'RECHAZADA', codigo: 'X' });
    await e.coordinador.enviarPendientes();
    e.servidor.guion = () => undefined;
    expect((await e.servidor.enviarOperaciones([e.servidor.lotes[0][0]]))[0].estado).toBe('RECHAZADA');
    expect((await e.almacen.obtener(a.op_id))?.estado).toBe('RECHAZADA');
  });

  it('dependiente con padre aún sin confirmar no sale en el mismo lote', async () => {
    const a = await op('c1');
    const dep = await op('c2', { depende_de: [a.op_id] });
    await e.coordinador.enviarPendientes();
    expect(e.servidor.lotes[0].map(o => o.op_id)).toEqual([a.op_id]);
    expect(e.servidor.lotes[1].map(o => o.op_id)).toEqual([dep.op_id]);
  });

  it('una dependencia inexistente se niega al capturar: no entra una fila imposible de enviar', async () => {
    await expectAsync(op('c1', { depende_de: ['no-existe'] })).toBeRejected();
    expect((await e.almacen.listar()).length).toBe(0);
  });

  it('por caso va de a una y en orden de secuencia, aunque el reloj retroceda', async () => {
    const a = await op('c1');
    e.avanzar(-UNA_HORA);
    const b = await op('c1');
    await e.coordinador.enviarPendientes();
    expect(e.servidor.lotes.map(l => l.map(o => o.op_id))).toEqual([[a.op_id], [b.op_id]]);
  });

  it('mapea ids locales a reales en la dependiente y recalcula su hash antes del primer envío', async () => {
    const a = await e.coordinador.encolar({ tipo: 'crear', caso_id: 'c1', payload: { candidato: 'local-9' } });
    const dep = await e.coordinador.encolar({
      tipo: 'firmar', caso_id: 'c1', depende_de: [a.op_id], payload: { candidato_id: 'local-9', lista: [{ ref: 'local-9' }], otro: 'x' },
    });
    const hashOriginal = dep.hash_payload;
    e.servidor.guion = o => (o.op_id === a.op_id ? { op_id: o.op_id, estado: 'APLICADA', ids: { 'local-9': '555' } } : undefined);
    await e.coordinador.enviarPendientes();

    const enviada = e.servidor.lotes[1][0];
    expect(enviada.payload).toEqual({ candidato_id: '555', lista: [{ ref: '555' }], otro: 'x' });
    expect(enviada.hash_payload).not.toBe(hashOriginal);
    expect(enviada.hash_payload).toBe(await hashPayload(enviada.payload));
  });

  it('una operación ya enviada no se reescribe: mismo op_id con otro hash daría 409', async () => {
    await e.almacen.kvEscribir(K_MAPA_IDS, {});
    const a = await e.coordinador.encolar({ tipo: 't', payload: { ref: 'local-1' } });
    e.servidor.perderRespuesta = true;
    await e.coordinador.enviarPendientes();
    const original = e.servidor.lotes[0][0].hash_payload;
    await e.almacen.kvEscribir(K_MAPA_IDS, { 'local-1': '999' });
    e.avanzar(UNA_HORA);
    await e.coordinador.enviarPendientes();
    const reenvio = e.servidor.lotes[1][0];
    expect(reenvio.hash_payload).toBe(original);
    expect(reenvio.payload).toEqual({ ref: 'local-1' });
    expect((await e.almacen.obtener(a.op_id))?.estado).toBe('CONFIRMADA');
  });

  it('PENDIENTE_VALIDACION libera a sus dependientes pero no es CONFIRMADA', async () => {
    const a = await op('c1');
    const b = await op('c1');
    e.servidor.guion = o => (o.op_id === a.op_id ? { op_id: o.op_id, estado: 'PENDIENTE_VALIDACION' } : undefined);
    await e.coordinador.enviarPendientes();
    expect(await e.estados()).toEqual({ [a.op_id]: 'PENDIENTE_VALIDACION', [b.op_id]: 'CONFIRMADA' });
    expect(await e.almacen.borrarConfirmada(a.op_id)).toBeFalse();
  });

  it('REINTENTAR por fila: backoff creciente; antes de vencer no sale', async () => {
    const a = await op('c1');
    e.servidor.guion = o => ({ op_id: o.op_id, estado: 'REINTENTAR' });
    await e.coordinador.enviarPendientes();
    const primero = await e.almacen.obtener(a.op_id);
    expect(primero?.estado).toBe('PENDIENTE');
    expect(primero!.proximo_intento_ms).toBeGreaterThan(e.reloj.ms);

    await e.coordinador.enviarPendientes();
    expect(e.servidor.lotes.length).toBe(1);

    e.reloj.ms = primero!.proximo_intento_ms;
    await e.coordinador.enviarPendientes();
    const segundo = await e.almacen.obtener(a.op_id);
    expect(segundo!.proximo_intento_ms - e.reloj.ms).toBeGreaterThan(primero!.proximo_intento_ms - (primero!.actualizado_ms));
  });

  it('5xx del lote: nada se rechaza y se pausa el envío', async () => {
    const a = await op('c1');
    e.servidor.statusLote = 503;
    expect((await e.coordinador.enviarPendientes()).parada).toBe('servidor');
    expect((await e.almacen.obtener(a.op_id))?.estado).toBe('PENDIENTE');
    expect((await e.coordinador.enviarPendientes()).parada).toBe('servidor');
    expect(e.servidor.lotes.length).toBe(1);
  });

  it('404 (ms-sync aún no desplegado): se conserva y no se marca como rechazo', async () => {
    const a = await op('c1');
    e.servidor.statusLote = 404;
    await e.coordinador.enviarPendientes();
    expect((await e.almacen.obtener(a.op_id))?.estado).toBe('PENDIENTE');
    expect((await e.almacen.obtener(a.op_id))?.error).toBeNull();
  });

  it('401 con sesión vencida: no gasta intentos ni rechaza', async () => {
    const a = await op('c1');
    e.servidor.statusLote = 401;
    expect((await e.coordinador.enviarPendientes()).parada).toBe('sin-sesion');
    const o = await e.almacen.obtener(a.op_id);
    expect(o?.estado).toBe('PENDIENTE');
    expect(o?.intentos).toBe(0);
  });

  it('413: parte el lote sin culpar a ninguna fila', async () => {
    const a = await op('c1'); const b = await op('c2');
    e.servidor.statusLote = 413;
    await e.coordinador.enviarPendientes();
    expect(e.servidor.lotes[1].length).toBe(1);
    expect(await e.estados()).toEqual({ [a.op_id]: 'CONFIRMADA', [b.op_id]: 'CONFIRMADA' });
  });

  it('la fila sin respuesta en el lote se reintenta', async () => {
    const a = await op('c1');
    const real = e.servidor.enviarOperaciones.bind(e.servidor);
    e.servidor.enviarOperaciones = async () => [];
    await e.coordinador.enviarPendientes();
    expect((await e.almacen.obtener(a.op_id))?.estado).toBe('PENDIENTE');
    e.servidor.enviarOperaciones = real;
    e.avanzar(UNA_HORA);
    await e.coordinador.enviarPendientes();
    expect((await e.almacen.obtener(a.op_id))?.estado).toBe('CONFIRMADA');
  });

  it('un segundo usuario no envía la cola del primero con su token, y la de él sigue ahí', async () => {
    const a = await op('c1');
    e.usuario = 'u2';
    await e.coordinador.enviarPendientes();
    expect(e.servidor.lotes.length).toBe(0);
    expect((await e.almacen.obtener(a.op_id))?.estado).toBe('PENDIENTE');
    e.usuario = USUARIO;
    await e.coordinador.enviarPendientes();
    expect((await e.almacen.obtener(a.op_id))?.estado).toBe('CONFIRMADA');
  });

  it('sin usuario no se envía nada y encolar lo niega con error visible', async () => {
    e.usuario = null;
    expect((await e.coordinador.enviarPendientes()).parada).toBe('sin-sesion');
    await expectAsync(op('c1')).toBeRejectedWithError(/usuario/);
  });

  it('un BORRADOR no sale hasta confirmarlo, y detiene lo que sigue en su caso', async () => {
    const b = await op('c1', { borrador: true });
    const sig = await op('c1');
    await e.coordinador.enviarPendientes();
    expect(e.servidor.lotes.length).toBe(0);
    await e.coordinador.confirmarBorrador(b.op_id, { final: true });
    await e.coordinador.enviarPendientes();
    expect(await e.estados()).toEqual({ [b.op_id]: 'CONFIRMADA', [sig.op_id]: 'CONFIRMADA' });
    expect(e.servidor.lotes[0][0].payload).toEqual({ final: true });
  });

  it('manejadores: antesDeEnviar sólo antes del primer envío; un manejador roto no altera el estado', async () => {
    const antes = jasmine.createSpy().and.returnValue({ preparado: 1 });
    e.coordinador.registrar({ tipo: 'con.manejador', antesDeEnviar: antes, alConfirmar: () => { throw new Error('pantalla rota'); } });
    const a = await e.coordinador.encolar({ tipo: 'con.manejador', payload: { crudo: 1 } });
    e.servidor.perderRespuesta = true;
    await e.coordinador.enviarPendientes();
    e.avanzar(UNA_HORA);
    await e.coordinador.enviarPendientes();
    expect(antes).toHaveBeenCalledTimes(1);
    expect(e.servidor.lotes[1][0].payload).toEqual({ preparado: 1 });
    expect((await e.almacen.obtener(a.op_id))?.estado).toBe('CONFIRMADA');
  });

  it('encolar no espera a un envío colgado', async () => {
    await op('c1');
    e.servidor.enviarOperaciones = () => new Promise(() => undefined);
    void e.coordinador.enviarPendientes();
    await new Promise(r => setTimeout(r, 10));
    const nueva = await op('c2');
    expect(nueva.estado).toBe('PENDIENTE');
  });

  describe('archivos', () => {
    const grande = () => {
      const b = new Uint8Array(2.5 * 1024 * 1024);
      for (let i = 0; i < b.length; i += 997) b[i] = i % 251;
      return b;
    };

    it('los sube por tramos antes de la operación y marca subido', async () => {
      const a = await e.coordinador.encolar({ tipo: 't', payload: {}, archivos: [{ datos: grande(), tipo: 'PDF' }] });
      await e.coordinador.enviarPendientes();
      const sha = a.archivos[0].sha256;
      expect(e.servidor.archivos.get(sha)?.length).toBe(grande().length);
      expect((await e.almacen.obtenerArchivo(sha))?.subido_ms).toBe(e.reloj.ms);
      expect((await e.almacen.obtener(a.op_id))?.estado).toBe('CONFIRMADA');
    });

    it('corte a mitad de archivo: la op sigue PENDIENTE y reanuda donde iba', async () => {
      const a = await e.coordinador.encolar({ tipo: 't', payload: {}, archivos: [{ datos: grande(), tipo: 'PDF' }] });
      const real = e.servidor.subirTramo.bind(e.servidor);
      const inicios: number[] = [];
      let n = 0;
      e.servidor.subirTramo = async (s, t, i, tot) => {
        inicios.push(i);
        if (n++ === 1) throw { status: 0, message: 'corte' };
        return real(s, t, i, tot);
      };
      expect((await e.coordinador.enviarPendientes()).parada).toBe('sin-red');
      expect((await e.almacen.obtener(a.op_id))?.estado).toBe('PENDIENTE');
      expect(e.servidor.lotes.length).toBe(0);

      await e.coordinador.enviarPendientes();
      expect(inicios).toEqual([0, 1024 * 1024, 1024 * 1024, 2 * 1024 * 1024]);
      expect((await e.almacen.obtener(a.op_id))?.estado).toBe('CONFIRMADA');
    });

    it('409 de offset: sigue desde donde dice el servidor', async () => {
      const a = await e.coordinador.encolar({ tipo: 't', payload: {}, archivos: [{ datos: grande(), tipo: 'PDF' }] });
      const sha = a.archivos[0].sha256;
      const estado = e.servidor.estadoArchivo.bind(e.servidor);
      // Primer tramo ya entregado, pero la consulta dice que no hay nada.
      await e.servidor.subirTramo(sha, grande().subarray(0, 1024 * 1024), 0, grande().length);
      spyOn(e.servidor, 'estadoArchivo').and.callFake(async s => ({ ...(await estado(s)), recibidos: 0 }));
      await e.coordinador.enviarPendientes();
      expect((await e.almacen.obtener(a.op_id))?.estado).toBe('CONFIRMADA');
      expect(e.servidor.archivos.get(sha)?.length).toBe(grande().length);
    });

    it('un archivo que el servidor ya tiene no se resube', async () => {
      const contenido = bytes('ya está');
      const a = await e.coordinador.encolar({ tipo: 't', payload: {}, archivos: [{ datos: contenido, tipo: 'DOC' }] });
      e.servidor.archivos.set(a.archivos[0].sha256, contenido);
      const sub = spyOn(e.servidor, 'subirTramo').and.callThrough();
      await e.coordinador.enviarPendientes();
      expect(sub).not.toHaveBeenCalled();
    });

    it('archivo local dañado: RECHAZADA para volver a capturar; el archivo y la op no se borran', async () => {
      const a = await e.coordinador.encolar({ tipo: 't', caso_id: 'c1', payload: {}, archivos: [{ datos: bytes('firmado'), tipo: 'PDF' }] });
      const sha = a.archivos[0].sha256;
      const ruta = `tuapo-sync/archivos/${sha}`;
      const danado = 'corrupto';
      e.disco.archivos.set(ruta, danado);
      await e.coordinador.enviarPendientes();
      const o = await e.almacen.obtener(a.op_id);
      expect(o?.estado).toBe('RECHAZADA');
      expect(o?.error?.codigo).toBe('ARCHIVO_LOCAL_DANADO');
      expect(e.disco.archivos.get(ruta)).toBe(danado);
    });

    it('422 del servidor por sha distinto: a bandeja, otros casos siguen', async () => {
      const a = await e.coordinador.encolar({ tipo: 't', caso_id: 'c1', payload: {}, archivos: [{ datos: bytes('x'), tipo: 'PDF' }] });
      const b = await op('c2');
      e.servidor.corromperSubidas = true;
      await e.coordinador.enviarPendientes();
      expect((await e.almacen.obtener(a.op_id))?.error?.codigo).toBe('ARCHIVO_SHA_DISTINTO');
      expect((await e.almacen.obtener(b.op_id))?.estado).toBe('CONFIRMADA');
    });
  });

  describe('sin espacio', () => {
    it('al capturar lo dice con error: no devuelve un éxito falso y lo anterior sigue intacto', async () => {
      const previa = await op('c1');
      e.disco.sinEspacio = true;
      await expectAsync(op('c2')).toBeRejectedWith(jasmine.any(ErrorSinEspacio));
      expect((await e.almacen.listar()).map(o => o.op_id)).toEqual([previa.op_id]);
      e.disco.sinEspacio = false;
      expect((await e.reiniciar()).ilegibles).toBe(0);
      expect((await e.almacen.obtener(previa.op_id))?.estado).toBe('PENDIENTE');
    });

    it('archivo guardado y operación fallida: el archivo queda, no se elimina nada', async () => {
      const real = e.almacen.agregar.bind(e.almacen);
      spyOn(e.almacen, 'agregar').and.rejectWith(new ErrorSinEspacio());
      await expectAsync(e.coordinador.encolar({ tipo: 't', payload: {}, archivos: [{ datos: bytes('foto'), tipo: 'FOTO' }] })).toBeRejected();
      expect((await e.almacen.listarArchivos()).length).toBe(1);
      (e.almacen.agregar as jasmine.Spy).and.callFake(real);
    });
  });
});
