import { TestBed } from '@angular/core/testing';
import { Subject, of } from 'rxjs';
import { signal } from '@angular/core';
import { CicloNativoService } from '../nativo/ciclo-nativo.service';
import { NetworkStatusService } from '../services/network-status.service';
import { adaptadorCampo, adaptadorFormularios, adaptadorGenerico } from './adaptadores';
import { SyncAvisoComponent } from './sync-aviso.component';
import { SyncService } from './sync.service';
import { Entorno, USUARIO, crearEntorno } from './testing/entorno';
import { CifradorWebCrypto } from './almacen/cifrado-sync';
import { ClienteHttpSync } from './cliente-sync';
import { ErrorSync } from './sync.modelos';
import { jsonCanonico, reescribirIds } from './sync.util';

describe('SyncService', () => {
  let e: Entorno;
  let s: SyncService;
  const enLinea = signal(true);

  const filasFormularios: any[] = [{ id: 'f1', form_nombre: 'Inducción', creado_ms: 5 }, { id: 'f2', form_nombre: 'Rechazado', error: 'no', creado_ms: 6 }];
  const filasCampo: any[] = [{ id: 'k1', tipo: 'marcacion', creado_ms: 7 }];
  let sincForm: jasmine.Spy;
  let sincCampo: jasmine.Spy;

  beforeEach(async () => {
    enLinea.set(true);
    TestBed.configureTestingModule({
      providers: [
        { provide: NetworkStatusService, useValue: { onlineStatus: enLinea, isOnline$: of(true) } },
        { provide: CicloNativoService, useValue: { iniciar() {}, momentoDeSincronizar$: new Subject(), conRed: signal(true) } },
      ],
    });
    e = crearEntorno();
    await e.reiniciar();
    s = TestBed.inject(SyncService);
    sincForm = jasmine.createSpy().and.resolveTo();
    sincCampo = jasmine.createSpy().and.resolveTo();
    await s.configurar({
      almacen: e.almacen, cliente: e.servidor, usuario: () => e.usuario, plataforma: 'android', ahora: () => e.reloj.ms,
      appVersion: async () => '10.0.0',
      adaptadores: [
        adaptadorFormularios({ leer: async () => filasFormularios, sincronizar: sincForm }),
        adaptadorCampo({ leer: async () => filasCampo, contarPuntos: async () => 3, sincronizar: sincCampo }),
        adaptadorGenerico({ pendientes: async () => [{ id: 9, method: 'POST', url: 'https://api/x/y' }], fallidas: async () => [] }),
      ],
    });
    (s as any).arranque = Promise.resolve();
  });

  it('encolar guarda y sube; las señales reflejan el avance', async () => {
    e.servidor.sinRed = true;
    enLinea.set(false);
    const op = await s.encolar({ tipo: 't', caso_id: 'c', payload: {} });
    await s.refrescar();
    expect(s.pendientes().map(o => o.op_id)).toEqual([op.op_id]);

    e.servidor.sinRed = false;
    enLinea.set(true);
    await s.sincronizarAhora();
    expect(s.pendientes()).toEqual([]);
    expect(s.ultimaSincronizacion()).toBe(e.reloj.ms);
    expect(e.servidor.dispositivos.length).toBe(1);
  });

  it('archivar un rechazo lo saca de la bandeja sin borrarlo y sobrevive a releer', async () => {
    e.servidor.guion = o => ({ op_id: o.op_id, estado: 'RECHAZADA', codigo: 'X', mensaje: 'definitivo' });
    const a = await s.encolar({ tipo: 't', caso_id: 'c1', payload: {} });
    await s.sincronizarAhora();
    await s.archivarRechazo(a.op_id);
    await s.refrescar();
    expect(s.rechazados()).toEqual([]);
    expect(s.opsArchivadas().map(o => o.op_id)).toEqual([a.op_id]);
    const fila = (await e.almacen.listar()).find(o => o.op_id === a.op_id);
    expect(fila?.estado).toBe('RECHAZADA');
    expect(await s.contarOperacionesSinConfirmar()).toBe(1);

    await s.restaurarRechazo(a.op_id);
    expect(s.rechazados().map(o => o.op_id)).toEqual([a.op_id]);
  });

  it('solo se archiva lo rechazado: lo pendiente no', async () => {
    e.servidor.sinRed = true;
    enLinea.set(false);
    const a = await s.encolar({ tipo: 't', caso_id: 'c', payload: {} });
    await s.refrescar();
    await s.archivarRechazo(a.op_id);
    expect(s.opsArchivadas()).toEqual([]);
    expect(s.pendientes().length).toBe(1);
  });

  it('prepararDia sincroniza y fuerza la descarga de documentos', async () => {
    const enlace = { prepararDocumentos: jasmine.createSpy().and.resolveTo() };
    spyOn(s as any, 'cargarEnlaceDocumentos').and.resolveTo(enlace);
    const sinc = spyOn(s, 'sincronizarAhora').and.callThrough();
    await s.prepararDia();
    expect(sinc).toHaveBeenCalled();
    expect(enlace.prepararDocumentos).toHaveBeenCalledWith(true);
  });

  describe('vetados sin red', () => {
    it('encuentra la cédula en la lista descargada, sin importar puntos ni espacios', async () => {
      e.servidor.manifiestoActual = { hash_alcance: 'A1', conjuntos: [{ nombre: 'vetados' }] };
      e.servidor.publicar('vetados', { entidad: 'vetado', id: '7', op: 'U', version: null, datos: { cedula: '1.099.999.001', estado: 'REPORTADO' } });
      await s.sincronizarAhora();
      const r = await s.vetadosDeCedula('1099999001');
      expect(r.lista).toBeTrue();
      expect(r.filas.map(f => f['id'])).toEqual(['7']);
      expect((await s.vetadosDeCedula('123')).filas).toEqual([]);
    });

    it('sin lista bajada no dice «sin reportes»', async () => {
      expect((await s.vetadosDeCedula('1099999001')).lista).toBeFalse();
    });
  });

  describe('documentos', () => {
    const enlace = (listos: boolean) => ({
      prepararDocumentos: jasmine.createSpy().and.resolveTo(),
      documentosListos: jasmine.createSpy().and.resolveTo(listos),
    });
    const estadoDocs = async () => (await e.almacen.kvLeer<any>(`conjuntos:${e.usuario}`))?.documentos;

    beforeEach(() => {
      e.servidor.manifiestoActual = { hash_alcance: 'A1', conjuntos: [{ nombre: 'documentos' }], versiones_plantillas: { 'eps:1': 3 } } as any;
      e.servidor.publicar('documentos', { entidad: 'plantillas_eps', id: 'indice', op: 'U', version: null, datos: {} });
    });

    it('una versión nueva de plantilla fuerza la bajada; la misma, no', async () => {
      const en = enlace(true);
      spyOn(s as any, 'cargarEnlaceDocumentos').and.resolveTo(en);
      await s.sincronizarAhora();
      expect(en.prepararDocumentos).toHaveBeenCalledWith(true);
      await s.sincronizarAhora();
      expect(en.prepararDocumentos.calls.mostRecent().args[0]).toBeFalse();
      (e.servidor.manifiestoActual as any).versiones_plantillas = { 'eps:1': 4 };
      await s.sincronizarAhora();
      expect(en.prepararDocumentos.calls.mostRecent().args[0]).toBeTrue();
    });

    it('sin los escaneos en el equipo no cuenta como sincronizado', async () => {
      spyOn(s as any, 'cargarEnlaceDocumentos').and.resolveTo(enlace(false));
      await s.sincronizarAhora();
      expect((await estadoDocs()).completo).toBeFalse();
    });

    it('si el servidor no pudo leer las versiones no fuerza nada', async () => {
      (e.servidor.manifiestoActual as any).versiones_plantillas_completo = false;
      const en = enlace(true);
      spyOn(s as any, 'cargarEnlaceDocumentos').and.resolveTo(en);
      await s.sincronizarAhora();
      expect(en.prepararDocumentos).toHaveBeenCalledWith(false);
    });
  });

  it('rechazados y conflictos llegan a sus señales y se reintentan', async () => {
    e.servidor.guion = o => (o.caso_id === 'c1' ? { op_id: o.op_id, estado: 'RECHAZADA', mensaje: 'no' } : { op_id: o.op_id, estado: 'CONFLICTO', actual: { version: 2 } });
    const a = await s.encolar({ tipo: 't', caso_id: 'c1', payload: {} });
    await s.encolar({ tipo: 't', caso_id: 'c2', payload: {} });
    await s.sincronizarAhora();
    expect(s.rechazados().map(o => o.op_id)).toEqual([a.op_id]);
    expect(s.conflictos().length).toBe(1);

    e.servidor.guion = () => undefined;
    await s.reintentar(a.op_id);
    expect(s.rechazados()).toEqual([]);
  });

  it('el conteo total suma las tres colas, otros usuarios e ilegibles', async () => {
    e.servidor.sinRed = true;
    enLinea.set(false);
    await s.encolar({ tipo: 't', payload: {} });
    e.usuario = 'u2';
    await s.encolar({ tipo: 't', payload: {} });
    await s.refrescar();
    // 2 propias del equipo + 2 formularios + 1 campo + 1 de posiciones + 1 genérica
    expect(s.totalSinConfirmar()).toBe(7);
    expect(s.pendientes().length).toBe(1);
  });

  it('el aviso de logout cuenta todo lo no confirmado del usuario, sin las colas externas', async () => {
    e.servidor.sinRed = true;
    enLinea.set(false);
    await s.encolar({ tipo: 't', caso_id: 'c', payload: {} });
    const b = await s.encolar({ tipo: 't', caso_id: 'd', payload: {} });
    b.estado = 'CONFIRMADA';
    await e.almacen.actualizar([b]);
    e.usuario = 'u2';
    await s.encolar({ tipo: 't', payload: {} });
    e.usuario = USUARIO;
    expect(await s.contarOperacionesSinConfirmar()).toBe(1);
  });

  it('rechazo externo: la bandeja lo reintenta en su cola dueña y no ofrece descartarlo', async () => {
    const reintentar = jasmine.createSpy().and.resolveTo();
    (s as any).deps.adaptadores = [adaptadorFormularios({ leer: async () => filasFormularios, sincronizar: sincForm, reintentar })];
    await s.refrescar();
    const f = TestBed.createComponent(SyncAvisoComponent);
    f.componentInstance.abierta.set(true);
    f.detectChanges();
    const botones = [...f.nativeElement.querySelectorAll('.acciones button')] as HTMLButtonElement[];
    // Reintentar y Archivar (archivar la aparta sin borrarla de su cola).
    expect(botones.map(b => b.textContent!.trim())).toEqual(['Reintentar', 'Archivar']);
    botones[0].click();
    expect(reintentar).toHaveBeenCalledWith('f2');
    expect([...f.nativeElement.querySelectorAll('button')].some((b: any) => /descart|elimin/i.test(b.textContent))).toBeFalse();
  });

  it('adaptadores: se ven, no se escriben, y se les pide sincronizar', async () => {
    const copia = structuredClone(filasFormularios);
    await s.sincronizarAhora();
    expect(s.externas().map(x => `${x.origen}:${x.estado}`)).toEqual([
      'formularios:PENDIENTE', 'formularios:RECHAZADA', 'campo:PENDIENTE', 'campo:PENDIENTE', 'generica:PENDIENTE',
    ]);
    expect(s.externas()[4].titulo).toBe('POST /x/y');
    expect(sincForm).toHaveBeenCalled();
    expect(sincCampo).toHaveBeenCalled();
    expect(filasFormularios).toEqual(copia);
  });

  it('un adaptador que falla no frena la descarga ni tumba el ciclo', async () => {
    sincForm.and.rejectWith(new Error('sin pantalla'));
    e.servidor.publicar('casos', { entidad: 'caso', id: 'a', op: 'U', version: 1, datos: {} });
    await s.sincronizarAhora();
    expect(s.conjuntos()[0].filas).toBe(1);
  });

  it('sin red no llama al servidor, y recicla igual', async () => {
    enLinea.set(false);
    const m = spyOn(e.servidor, 'manifiesto').and.callThrough();
    await s.sincronizarAhora();
    expect(m).not.toHaveBeenCalled();
  });

  it('poco espacio: señal visible y pausa', async () => {
    e.libres = 10;
    (s as any).descarga = new (e.descarga.constructor as any)({ almacen: e.almacen, cliente: e.servidor, usuario: () => USUARIO, espacioMinimo: 1000 });
    await s.sincronizarAhora();
    expect(s.sinEspacio()).toBeTrue();
  });

  it('si el almacén no abre: error visible, encolar falla y no finge', async () => {
    const otro = TestBed.runInInjectionContext(() => new SyncService());
    await otro.configurar({
      almacen: { ...e.almacen, abrir: async () => { throw new Error('Este equipo no ofrece cifrado'); } } as any,
      cliente: e.servidor, usuario: () => USUARIO, plataforma: 'electron', adaptadores: [],
    });
    (otro as any).arranque = Promise.resolve();
    expect(otro.errorAlmacen()).toContain('cifrado');
    await expectAsync(otro.encolar({ tipo: 't', payload: {} })).toBeRejectedWithError(/cifrado/);
  });

  describe('aviso y bandeja', () => {
    const texto = (f: any) => f.nativeElement.textContent as string;

    it('dice «guardado en el equipo, falta subir» (I2) y no ofrece descartar (I1)', async () => {
      e.servidor.sinRed = true;
      enLinea.set(false);
      (s as any).deps.adaptadores = [];
      await s.encolar({ tipo: 'hr.candidato.upsert', caso_id: 'c', payload: {} });
      await s.refrescar();
      const f = TestBed.createComponent(SyncAvisoComponent);
      f.detectChanges();
      expect(texto(f)).toContain('guardado(s) en el equipo, falta subir');
      f.nativeElement.querySelector('.aviso').click();
      f.detectChanges();
      expect(texto(f)).toContain('guardado en el equipo, falta subir');
      const botones = [...f.nativeElement.querySelectorAll('button')].map((b: any) => b.textContent.toLowerCase());
      expect(botones.some(b => /descart|elimin|borrar|quitar/.test(b))).toBeFalse();
    });

    it('rechazado con reintentar; conflicto con dos salidas', async () => {
      e.servidor.guion = o => (o.caso_id === 'c1' ? { op_id: o.op_id, estado: 'RECHAZADA', mensaje: 'Cédula inválida' } : { op_id: o.op_id, estado: 'CONFLICTO', actual: { version: 2 } });
      const a = await s.encolar({ tipo: 't', caso_id: 'c1', payload: {} });
      await s.encolar({ tipo: 't', caso_id: 'c2', payload: {} });
      await s.sincronizarAhora();
      const f = TestBed.createComponent(SyncAvisoComponent);
      f.componentInstance.abierta.set(true);
      f.detectChanges();
      expect(texto(f)).toContain('Cédula inválida');
      expect(texto(f)).toContain('Usar mi versión');
      const r = spyOn(s, 'reintentar').and.resolveTo();
      const boton = [...f.nativeElement.querySelectorAll('.acciones button')].find((b: any) => {
        return b.closest('li').textContent.includes('Rechazado') && b.textContent.includes('Reintentar');
      }) as HTMLButtonElement;
      boton.click();
      expect(r).toHaveBeenCalledWith(a.op_id);
    });

    it('sin nada pendiente ni problemas, no estorba', async () => {
      filasFormularios.length = 0;
      filasCampo.length = 0;
      (s as any).deps.adaptadores = [];
      await s.refrescar();
      const f = TestBed.createComponent(SyncAvisoComponent);
      f.detectChanges();
      expect(f.nativeElement.querySelector('.aviso')).toBeNull();
      filasFormularios.push({ id: 'f1', form_nombre: 'Inducción', creado_ms: 5 }, { id: 'f2', form_nombre: 'Rechazado', error: 'no', creado_ms: 6 });
      filasCampo.push({ id: 'k1', tipo: 'marcacion', creado_ms: 7 });
    });
  });

  it('en navegador no arranca: la web no llama a un servidor que no le toca', async () => {
    const otro = TestBed.runInInjectionContext(() => new SyncService());
    const fetchSpy = spyOn(window, 'fetch').and.callThrough();
    await otro.iniciar();
    expect(otro.activo()).toBeFalse();
    expect(fetchSpy).not.toHaveBeenCalled();
    await expectAsync(otro.encolar({ tipo: 't', payload: {} })).toBeRejected();
  });
});

describe('ClienteHttpSync contra la forma real de ms-sync', () => {
  const sha = 'a'.repeat(64);
  const resp = (cuerpo: unknown, status = 200) => new Response(JSON.stringify(cuerpo), { status });
  let token: string | null;

  beforeEach(() => { token = localStorage.getItem('token'); localStorage.setItem('token', 'x.e30.y'); });
  afterEach(() => { if (token === null) localStorage.removeItem('token'); else localStorage.setItem('token', token); });

  it('manifiesto: normaliza `conjunto` a `nombre`', async () => {
    spyOn(window, 'fetch').and.resolveTo(resp({ hash_alcance: 'h', conjuntos: [{ conjunto: 'casos', disponible: true }, { conjunto: 'area', disponible: false }] }));
    const m = await new ClienteHttpSync().manifiesto();
    expect(m.conjuntos.map(c => [c.nombre, c.disponible])).toEqual([['casos', true], ['area', false]]);
  });

  it('archivos: estado por GET y CONFIRMADO en el PUT; Content-Range correcto', async () => {
    const f = spyOn(window, 'fetch').and.resolveTo(resp({ estado: 'PARCIAL', bytes_recibidos: 5 }));
    expect(await new ClienteHttpSync().estadoArchivo(sha)).toEqual({ completo: false, recibidos: 5 });
    f.and.resolveTo(resp({ estado: 'CONFIRMADO', bytes_recibidos: 8 }));
    expect(await new ClienteHttpSync().subirTramo(sha, new Uint8Array(3), 5, 8)).toBeTrue();
    const init = f.calls.mostRecent().args[1] as RequestInit;
    expect((init.headers as any)['Content-Range']).toBe('bytes 5-7/8');
    expect(init.method).toBe('PUT');
  });

  it('409 entrega bytes_recibidos; un error de red es status 0', async () => {
    const f = spyOn(window, 'fetch').and.resolveTo(resp({ codigo: 'OFFSET_INCORRECTO', bytes_recibidos: 4 }, 409));
    await new ClienteHttpSync().subirTramo(sha, new Uint8Array(1), 0, 8).catch((e: ErrorSync) => {
      expect(e.status).toBe(409);
      expect(e.cuerpo.bytes_recibidos).toBe(4);
    });
    f.and.rejectWith(new TypeError('Failed to fetch'));
    await expectAsync(new ClienteHttpSync().manifiesto()).toBeRejectedWith(jasmine.objectContaining({ status: 0 }));
  });

  it('operaciones: cuerpo {operaciones} y respuesta {resultados}', async () => {
    const f = spyOn(window, 'fetch').and.resolveTo(resp({ resultados: [{ op_id: '1', estado: 'APLICADA' }] }));
    const r = await new ClienteHttpSync().enviarOperaciones([{ op_id: '1' } as any]);
    expect(r[0].estado).toBe('APLICADA');
    expect(JSON.parse((f.calls.mostRecent().args[1] as RequestInit).body as string).operaciones.length).toBe(1);
  });
});

describe('utilidades', () => {
  it('jsonCanonico ordena claves a cualquier nivel y es estable', () => {
    expect(jsonCanonico({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: null } })).toBe('{"a":{"c":null,"d":[1,{"y":2,"z":1}]},"b":1}');
    expect(jsonCanonico({ a: 1, b: undefined })).toBe('{"a":1}');
  });

  it('reescribirIds devuelve el mismo objeto si no hubo cambios', () => {
    const o = { a: ['x'] };
    expect(reescribirIds(o, { y: 'z' })).toBe(o);
    expect(reescribirIds({ a: ['x'], x: 'x' }, { x: 'r' })).toEqual({ a: ['r'], x: 'r' });
  });

  it('CifradorWebCrypto existe en este contexto seguro', () => {
    expect(new CifradorWebCrypto()).toBeTruthy();
    expect(crypto.subtle).toBeDefined();
  });
});
