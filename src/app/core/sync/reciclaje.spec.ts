import { DIA_MS, GRACIA_BIOMETRIA_MS, GRACIA_DATOS_MS, K_REGISTRO, evaluarCaso } from './reciclaje';
import { ArchivoLocal, FilaLectura, Lapida, OperacionLocal, RegistroReciclaje } from './sync.modelos';
import { kConjuntos, kLapidas } from './descarga';
import { Entorno, T0, USUARIO, bytes, crearEntorno } from './testing/entorno';
import { sha256Hex } from './sync.util';

const CASO = 'caso-1';

function casoFila(datos: Record<string, unknown> = { estado: 'CONTRATADO' }, recibido = T0): FilaLectura {
  return { conjunto: 'casos', entidad: 'caso', id: CASO, version: 3, caso_id: CASO, datos, generacion: 1, recibido_ms: recibido };
}

function opFila(estado: OperacionLocal['estado'], shas: string[] = [], confirmado = T0): OperacionLocal {
  return {
    op_id: `op-${estado}`, tipo: 't', caso_id: CASO, depende_de: [], base_version: null, capturado_en: '', usuario_id: USUARIO,
    dispositivo_id: 'd', hash_payload: 'h', payload: {}, archivos: shas.map(s => ({ sha256: s, tipo: 'DOC', bytes: 1 })),
    estado, secuencia: 1, creado_ms: T0, actualizado_ms: T0, intentos: 0, proximo_intento_ms: 0, enviada: true,
    op_id_envio: null, confirmado_ms: confirmado, error: null, respuesta: null, vista: null,
  };
}

function archivoFila(sha: string, subido: number | null, visto: number | null): ArchivoLocal {
  return { sha256: sha, bytes: 1, tipo: 'DOC', origen: 'CAPTURA', caso_id: CASO, creado_ms: T0, subido_ms: subido, visto_ms: visto, ultimo_uso_ms: T0, obsoleto: false };
}

const ahora8d = T0 + GRACIA_DATOS_MS + DIA_MS;

describe('evaluarCaso: cada condición del §4 por separado', () => {
  const archivoOk = new Map([['s', archivoFila('s', T0, T0 + 1)]]);

  it('con todo cumplido y 8 días, se puede reciclar', () => {
    const ev = evaluarCaso(casoFila(), [opFila('CONFIRMADA', ['s'])], archivoOk, ahora8d);
    expect(ev.casoBorrable).toBeTrue();
    expect(ev.motivos).toEqual([]);
  });

  describe('1. estado terminal', () => {
    for (const estado of ['CONTRATADO', 'RECHAZADO', 'NO_PASO', 'NO_SE_PRESENTO']) {
      it(`${estado} cuenta como terminal`, () => {
        expect(evaluarCaso(casoFila({ estado }), [], new Map(), ahora8d).casoBorrable).toBeTrue();
      });
    }
    for (const estado of ['EN_ESPERA', 'EN_PROCESO', '', undefined, 'INVENTADO']) {
      it(`«${estado}» NO se recicla`, () => {
        const ev = evaluarCaso(casoFila({ estado }), [], new Map(), ahora8d);
        expect(ev.casoBorrable).toBeFalse();
        expect(ev.biometriaBorrable).toBeFalse();
        expect(ev.motivos).toContain('NO_TERMINAL');
      });
    }
  });

  describe('1b. banderas de ms-hr', () => {
    it('contratado o rechazado cuentan', () => {
      expect(evaluarCaso(casoFila({ contratado: 1 }), [], new Map(), ahora8d).casoBorrable).toBeTrue();
      expect(evaluarCaso(casoFila({ rechazado: true }), [], new Map(), ahora8d).casoBorrable).toBeTrue();
    });
    it('ingreso solo, o banderas en 0, no', () => {
      expect(evaluarCaso(casoFila({ contratado: 0, rechazado: 0, ingreso: 1 }), [], new Map(), ahora8d).motivos).toContain('NO_TERMINAL');
    });
    it('un estado explícito no terminal gana a cualquier bandera', () => {
      for (const estado of ['EN_ESPERA', 'ABIERTO']) {
        expect(evaluarCaso(casoFila({ estado, contratado: 1 }), [], new Map(), ahora8d).casoBorrable).toBeFalse();
      }
    });
  });

  describe('2. cero operaciones sin CONFIRMADA', () => {
    for (const estado of ['BORRADOR', 'PENDIENTE', 'ENVIANDO', 'PENDIENTE_VALIDACION', 'BLOQUEADA', 'RECHAZADA'] as const) {
      it(`una en ${estado} lo impide`, () => {
        const ev = evaluarCaso(casoFila(), [opFila('CONFIRMADA'), opFila(estado)], new Map(), ahora8d);
        expect(ev.casoBorrable).toBeFalse();
        expect(ev.motivos).toContain('OPERACIONES_SIN_CONFIRMAR');
      });
    }
  });

  describe('3. archivos confirmados y vistos en una bajada posterior', () => {
    it('sin subir lo impide', () => {
      const ev = evaluarCaso(casoFila(), [opFila('CONFIRMADA', ['s'])], new Map([['s', archivoFila('s', null, null)]]), ahora8d);
      expect(ev.motivos).toContain('ARCHIVO_SIN_CONFIRMAR');
      expect(ev.casoBorrable).toBeFalse();
    });
    it('subido pero nunca visto lo impide', () => {
      const ev = evaluarCaso(casoFila(), [opFila('CONFIRMADA', ['s'])], new Map([['s', archivoFila('s', T0, null)]]), ahora8d);
      expect(ev.motivos).toContain('ARCHIVO_NO_VISTO');
    });
    it('visto ANTES de subirlo no cuenta', () => {
      const ev = evaluarCaso(casoFila(), [opFila('CONFIRMADA', ['s'])], new Map([['s', archivoFila('s', T0 + 5, T0)]]), ahora8d);
      expect(ev.motivos).toContain('ARCHIVO_NO_VISTO');
    });
    it('un archivo del que no hay registro lo impide', () => {
      const ev = evaluarCaso(casoFila(), [opFila('CONFIRMADA', ['s'])], new Map(), ahora8d);
      expect(ev.motivos).toContain('ARCHIVO_DESCONOCIDO');
    });
  });

  describe('4. sin conflictos abiertos', () => {
    it('una operación en CONFLICTO lo impide', () => {
      const ev = evaluarCaso(casoFila(), [opFila('CONFLICTO')], new Map(), ahora8d);
      expect(ev.motivos).toContain('CONFLICTO_ABIERTO');
    });
    it('un conflicto que el servidor reporta lo impide, aunque todo esté confirmado', () => {
      const ev = evaluarCaso(casoFila({ estado: 'CONTRATADO', conflicto_abierto: true }), [opFila('CONFIRMADA')], new Map(), ahora8d);
      expect(ev.motivos).toContain('CONFLICTO_ABIERTO');
      expect(ev.casoBorrable).toBeFalse();
    });
  });

  describe('5. gracia: 7 días datos y PDF, 24 h biometría', () => {
    it('1 ms antes de 24 h no se borra nada', () => {
      const ev = evaluarCaso(casoFila(), [], new Map(), T0 + GRACIA_BIOMETRIA_MS - 1);
      expect(ev.biometriaBorrable).toBeFalse();
      expect(ev.casoBorrable).toBeFalse();
    });
    it('a las 24 h sólo la biometría', () => {
      const ev = evaluarCaso(casoFila(), [], new Map(), T0 + GRACIA_BIOMETRIA_MS);
      expect(ev.biometriaBorrable).toBeTrue();
      expect(ev.casoBorrable).toBeFalse();
    });
    it('1 ms antes de 7 días los datos siguen; a los 7 días se van', () => {
      expect(evaluarCaso(casoFila(), [], new Map(), T0 + GRACIA_DATOS_MS - 1).casoBorrable).toBeFalse();
      expect(evaluarCaso(casoFila(), [], new Map(), T0 + GRACIA_DATOS_MS).casoBorrable).toBeTrue();
    });
    it('la gracia corre desde lo último que se supo, no desde el estado terminal', () => {
      const tarde = T0 + GRACIA_DATOS_MS;
      expect(evaluarCaso(casoFila(), [opFila('CONFIRMADA', [], tarde)], new Map(), ahora8d).casoBorrable).toBeFalse();
    });
  });
});

describe('Reciclador contra el almacén', () => {
  let e: Entorno;

  beforeEach(async () => {
    e = crearEntorno();
    await e.reiniciar();
  });

  async function publicarCaso(datos: Record<string, unknown> = { estado: 'CONTRATADO', cedula: '123', proceso_id: 'p9' }) {
    await e.almacen.lecturaAplicar(USUARIO, 'casos', [{ entidad: 'caso', id: CASO, op: 'U', version: 3, datos }], 1, e.reloj.ms);
  }

  /** Una operación con archivo, enviada y vista de vuelta en la bajada. */
  async function casoCompletoConArchivo(tipo = 'PDF') {
    const op = await e.coordinador.encolar({ tipo: 't', caso_id: CASO, payload: { a: 1 }, archivos: [{ datos: bytes(`contenido ${tipo}`), tipo }] });
    await e.coordinador.enviarPendientes();
    e.avanzar(1000);
    const sha = op.archivos[0].sha256;
    await e.almacen.marcarArchivo(sha, { visto_ms: e.reloj.ms });
    await publicarCaso();
    return { op, sha };
  }

  async function conteos() {
    return {
      ops: (await e.almacen.listar()).length,
      archivos: (await e.almacen.listarArchivos()).length,
      filas: (await e.almacen.lecturaConsultar(USUARIO)).length,
    };
  }

  it('recicla el caso completo a los 7 días, deja lápida y registra lo reciclado', async () => {
    const { op, sha } = await casoCompletoConArchivo();
    e.avanzar(GRACIA_DATOS_MS + 1);
    const r = await e.reciclador.ejecutar(USUARIO);

    expect(r.casos).toBe(1);
    expect(await conteos()).toEqual({ ops: 0, archivos: 0, filas: 0 });

    const lapidas = await e.almacen.kvLeer<Lapida[]>(kLapidas(USUARIO));
    expect(lapidas?.[0]).toEqual(jasmine.objectContaining({ caso_id: CASO, cedula: '123', proceso_id: 'p9' }));

    const registro = await e.almacen.kvLeer<RegistroReciclaje[]>(K_REGISTRO);
    expect(registro?.[0]).toEqual(jasmine.objectContaining({ caso_id: CASO, operaciones: [op.op_id], archivos: [sha], motivo: 'normal' }));
  });

  it('la biometría se va a las 24 h, el resto queda y el caso se recicla a los 7 días', async () => {
    const { sha } = await casoCompletoConArchivo('HUELLA');
    e.avanzar(GRACIA_BIOMETRIA_MS + 1);
    await e.reciclador.ejecutar(USUARIO);
    expect(await e.almacen.leerArchivo(sha)).toBeNull();
    expect(await conteos()).toEqual({ ops: 1, archivos: 0, filas: 1 });

    e.avanzar(GRACIA_DATOS_MS);
    await e.reciclador.ejecutar(USUARIO);
    expect(await conteos()).toEqual({ ops: 0, archivos: 0, filas: 0 });
  });

  it('a las 24 h un PDF no se toca', async () => {
    const { sha } = await casoCompletoConArchivo('PDF');
    e.avanzar(GRACIA_BIOMETRIA_MS + 1);
    await e.reciclador.ejecutar(USUARIO);
    expect(await e.almacen.leerArchivo(sha)).not.toBeNull();
  });

  it('con una operación sin confirmar en el caso no se borra nada', async () => {
    await casoCompletoConArchivo();
    e.servidor.sinRed = true;
    await e.coordinador.encolar({ tipo: 't', caso_id: CASO, payload: { b: 2 } });
    e.avanzar(GRACIA_DATOS_MS + 1);
    await e.reciclador.ejecutar(USUARIO, { presion: true });
    expect(await conteos()).toEqual({ ops: 2, archivos: 1, filas: 1 });
  });

  it('no borra ops de un caso local cuyo id real es el del caso terminal', async () => {
    const op = await e.coordinador.encolar({ tipo: 't', caso_id: 'local-1', payload: { a: 1 } });
    e.servidor.guion = () => ({ op_id: op.op_id, estado: 'APLICADA', ids: { 'local-1': CASO } });
    await e.coordinador.enviarPendientes();
    e.servidor.sinRed = true;
    const segunda = await e.coordinador.encolar({ tipo: 't', caso_id: 'local-1', payload: { b: 1 } });
    await publicarCaso();
    e.avanzar(GRACIA_DATOS_MS + 1);
    await e.reciclador.ejecutar(USUARIO);
    expect((await e.almacen.obtener(segunda.op_id))?.estado).toBe('PENDIENTE');
    expect(await e.almacen.obtener(op.op_id)).not.toBeNull();
  });

  it('proceso con datos.caso_id local: ve las ops pendientes de ese id, aunque aún no haya mapa', async () => {
    e.servidor.sinRed = true;
    const p = await e.coordinador.encolar({ tipo: 't', caso_id: 'local-7', payload: {} });
    await e.almacen.lecturaAplicar(USUARIO, 'casos', [{ entidad: 'proceso', id: '77', op: 'U', version: 1, datos: { estado: 'CONTRATADO', caso_id: 'local-7' } }], 1, e.reloj.ms);
    e.avanzar(GRACIA_DATOS_MS + 1);
    const r = await e.reciclador.ejecutar(USUARIO);
    expect(r.casos).toBe(0);
    expect((await e.almacen.obtener(p.op_id))?.estado).toBe('PENDIENTE');
    expect((await e.almacen.lecturaConsultar(USUARIO)).length).toBe(1);
  });

  it('el proceso y sus hijas con caso_id local se reciclan juntos', async () => {
    const hijas = [
      { entidad: 'proceso', id: '77', op: 'U', version: 1, datos: { estado: 'RECHAZADO', caso_id: 'local-7' } },
      { entidad: 'biometria', id: '5', op: 'U', version: null, datos: { caso_id: 'local-7' } },
    ];
    await e.almacen.lecturaAplicar(USUARIO, 'casos', hijas, 1, e.reloj.ms);
    e.avanzar(GRACIA_DATOS_MS + 1);
    await e.reciclador.ejecutar(USUARIO);
    expect((await e.almacen.lecturaConsultar(USUARIO)).length).toBe(0);
    expect((await e.almacen.kvLeer<Lapida[]>(kLapidas(USUARIO)))?.[0].caso_id).toBe('local-7');
  });

  it('un archivo compartido con una operación pendiente de OTRO caso se conserva', async () => {
    const { sha } = await casoCompletoConArchivo();
    e.servidor.sinRed = true;
    const otra = await e.coordinador.encolar({ tipo: 't', caso_id: 'otro', payload: {}, archivos: [{ datos: bytes('contenido PDF'), tipo: 'PDF' }] });
    expect(otra.archivos[0].sha256).toBe(sha);
    e.avanzar(GRACIA_DATOS_MS + 1);
    await e.reciclador.ejecutar(USUARIO);
    expect(await e.almacen.leerArchivo(sha)).not.toBeNull();
    expect((await e.almacen.obtener(otra.op_id))?.estado).toBe('PENDIENTE');
  });

  it('una operación de OTRO usuario en el caso también lo impide', async () => {
    await casoCompletoConArchivo();
    e.usuario = 'u2';
    e.servidor.sinRed = true;
    await e.coordinador.encolar({ tipo: 't', caso_id: CASO, payload: { de: 'u2' } });
    e.usuario = USUARIO;
    e.avanzar(GRACIA_DATOS_MS + 1);
    await e.reciclador.ejecutar(USUARIO);
    expect((await conteos()).ops).toBe(2);
  });

  it('con una fila ilegible en el equipo no recicla nada: podría ser de cualquier caso', async () => {
    await casoCompletoConArchivo();
    e.servidor.sinRed = true;
    const p = await e.coordinador.encolar({ tipo: 't', caso_id: 'otro', payload: {} });
    e.disco.archivos.set(`tuapo-sync/ops/${p.op_id}`, 'basura');
    expect((await e.reiniciar()).ilegibles).toBe(1);
    e.avanzar(GRACIA_DATOS_MS + 1);
    const r = await e.reciclador.ejecutar(USUARIO, { presion: true });
    expect(r.casos).toBe(0);
    expect(e.disco.archivos.get(`tuapo-sync/ops/${p.op_id}`)).toBe('basura');
  });

  it('un corte a mitad del borrado se completa en la siguiente pasada', async () => {
    await casoCompletoConArchivo();
    e.avanzar(GRACIA_DATOS_MS + 1);
    const original = e.almacen.borrarArchivo.bind(e.almacen);
    spyOn(e.almacen, 'borrarArchivo').and.rejectWith(new Error('corte'));
    await expectAsync(e.reciclador.ejecutar(USUARIO)).toBeRejected();
    (e.almacen.borrarArchivo as jasmine.Spy).and.callFake(original);
    await e.reciclador.ejecutar(USUARIO);
    expect((await conteos()).filas).toBe(0);
    expect((await e.almacen.kvLeer<Lapida[]>(kLapidas(USUARIO)))?.length).toBe(1);
  });

  describe('presión de espacio', () => {
    beforeEach(async () => {
      await e.almacen.lecturaAplicar(USUARIO, 'area', [{ entidad: 'mi_personal', id: 'actual', op: 'U', version: null, datos: {} }], 1, e.reloj.ms);
      await e.almacen.lecturaAplicar(USUARIO, 'vetados', [{ entidad: 'vetado', id: 'v1', op: 'U', version: 1, datos: {} }], 1, e.reloj.ms);
      await e.almacen.kvEscribir(kConjuntos(USUARIO), { area: { nombre: 'area', cursor: '9', completo: true, filas: 1, generacion: 1, descargado_ms: 1, en_snapshot: false, archivos_faltantes: 0 } });
    });

    it('va en orden: si la caché libera lo suficiente, no toca assets ni casos', async () => {
      const { sha } = await casoCompletoConArchivo();
      e.avanzar(GRACIA_DATOS_MS + 1);
      e.libres = 100;
      spyOn(e.almacen, 'lecturaPurgar').and.callFake(async () => { e.libres = 9999; return 1; });
      const r = await e.reciclador.ejecutar(USUARIO, { presion: true });
      expect(r.filas_cache).toBe(1);
      expect(r.casos).toBe(0);
      expect(await e.almacen.leerArchivo(sha)).not.toBeNull();
    });

    it('reinicia el cursor de lo purgado para que vuelva a bajar', async () => {
      e.libres = 100;
      await e.reciclador.ejecutar(USUARIO, { presion: true });
      const estados = await e.almacen.kvLeer<any>(kConjuntos(USUARIO));
      expect(estados.area.cursor).toBeNull();
    });

    it('la lista de vetados no se purga por espacio: sin ella no hay aviso sin red', async () => {
      e.libres = 100;
      await e.reciclador.ejecutar(USUARIO, { presion: true });
      expect((await e.almacen.lecturaConsultar(USUARIO, { conjunto: 'vetados' })).length).toBe(1);
    });

    it('borra sólo assets viejos u obsoletos, nunca capturas', async () => {
      const viejo = await e.almacen.guardarArchivo(bytes('asset viejo'), { tipo: 'DOC', origen: 'BAJADA', caso_id: null });
      await e.almacen.marcarArchivo(viejo.sha256, { obsoleto: true });
      const nuevo = await e.almacen.guardarArchivo(bytes('asset en uso'), { tipo: 'DOC', origen: 'BAJADA', caso_id: null });
      e.servidor.sinRed = true;
      const captura = await e.coordinador.encolar({ tipo: 't', payload: {}, archivos: [{ datos: bytes('captura'), tipo: 'DOC' }] });
      e.libres = 100;
      await e.reciclador.ejecutar(USUARIO, { presion: true });
      expect(await e.almacen.leerArchivo(viejo.sha256)).toBeNull();
      expect(await e.almacen.leerArchivo(nuevo.sha256)).not.toBeNull();
      expect(await e.almacen.leerArchivo(captura.archivos[0].sha256)).not.toBeNull();
    });

    it('la presión no acorta la gracia de un caso', async () => {
      await casoCompletoConArchivo();
      e.libres = 100;
      const r = await e.reciclador.ejecutar(USUARIO, { presion: true });
      expect(r.casos).toBe(0);
      expect((await conteos()).ops).toBe(1);
    });

    it('sin nada reciclable y sin espacio, lo pendiente sigue intacto', async () => {
      e.servidor.sinRed = true;
      const op = await e.coordinador.encolar({ tipo: 't', caso_id: CASO, payload: {}, archivos: [{ datos: bytes('x'), tipo: 'HUELLA' }] });
      e.libres = 0;
      e.avanzar(GRACIA_DATOS_MS * 5);
      await e.reciclador.ejecutar(USUARIO, { presion: true });
      expect((await e.almacen.obtener(op.op_id))?.estado).toBe('PENDIENTE');
      expect(await e.almacen.leerArchivo(op.archivos[0].sha256)).not.toBeNull();
    });
  });
});

describe('I1 en el almacén: el borrado se niega aunque lo pida el código', () => {
  let e: Entorno;
  beforeEach(async () => { e = crearEntorno(); await e.reiniciar(); });

  for (const estado of ['BORRADOR', 'PENDIENTE', 'ENVIANDO', 'PENDIENTE_VALIDACION', 'BLOQUEADA', 'CONFLICTO', 'RECHAZADA'] as const) {
    it(`borrarConfirmada niega una ${estado}, y su archivo también`, async () => {
      e.servidor.sinRed = true;
      const op = await e.coordinador.encolar({ tipo: 't', caso_id: 'c', payload: {}, archivos: [{ datos: bytes('z'), tipo: 'DOC' }] });
      op.estado = estado;
      await e.almacen.actualizar([op]);
      const sha = op.archivos[0].sha256;
      await e.almacen.marcarArchivo(sha, { subido_ms: 1, visto_ms: 2 });

      expect(await e.almacen.borrarConfirmada(op.op_id)).toBeFalse();
      expect(await e.almacen.borrarArchivo(sha)).toBeFalse();
      expect(await e.almacen.obtener(op.op_id)).not.toBeNull();
      expect(await e.almacen.leerArchivo(sha)).not.toBeNull();
    });
  }

  it('una captura sin subir o sin ver no se borra aunque nadie la referencie', async () => {
    const a = await e.almacen.guardarArchivo(bytes('suelto'), { tipo: 'DOC', origen: 'CAPTURA', caso_id: null });
    expect(await e.almacen.borrarArchivo(a.sha256)).toBeFalse();
    await e.almacen.marcarArchivo(a.sha256, { subido_ms: 10 });
    expect(await e.almacen.borrarArchivo(a.sha256)).toBeFalse();
    await e.almacen.marcarArchivo(a.sha256, { visto_ms: 10 });
    expect(await e.almacen.borrarArchivo(a.sha256)).toBeFalse();
    await e.almacen.marcarArchivo(a.sha256, { visto_ms: 11 });
    expect(await e.almacen.borrarArchivo(a.sha256)).toBeTrue();
  });

  it('un acuse tardío no devuelve a la cola una CONFIRMADA', async () => {
    const op = await e.coordinador.encolar({ tipo: 't', payload: {} });
    await e.coordinador.enviarPendientes();
    await e.almacen.actualizar([{ ...op, estado: 'PENDIENTE' }]);
    expect((await e.almacen.obtener(op.op_id))?.estado).toBe('CONFIRMADA');
  });

  it('el motor no expone ninguna forma de descartar', () => {
    const nombres = [...Object.getOwnPropertyNames(Object.getPrototypeOf(e.coordinador)), ...Object.getOwnPropertyNames(Object.getPrototypeOf(e.almacen))];
    expect(nombres.filter(n => /descart|limpiar|vaciar|clear|purgarOper/i.test(n))).toEqual([]);
  });

  it('sha256 del contenido real', async () => {
    const a = await e.almacen.guardarArchivo(bytes('abc'), { tipo: 'DOC', origen: 'CAPTURA', caso_id: null });
    expect(a.sha256).toBe(await sha256Hex(bytes('abc')));
  });
});
