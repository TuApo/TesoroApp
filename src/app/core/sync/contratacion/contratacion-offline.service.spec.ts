import { HttpContext, HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of, throwError } from 'rxjs';
import { CapturaBiometricaService } from '../../documentos-offline/captura/captura-biometrica.service';
import { DocumentoOfflineService } from '../../documentos-offline/documentos/documento-offline.service';
import { NetworkStatusService } from '../../services/network-status.service';
import { SIN_COLA_OFFLINE } from '../../turnos-api-base/nodo.interceptor';
import { SyncService } from '../sync.service';
import { ContratacionOfflineService, quedoEnEquipo } from './contratacion-offline.service';
import { casoIdDeDocumento, clasificarProceso, fusionarCandidato } from './contratacion.reglas';

const sinRed0 = () => throwError(() => new HttpErrorResponse({ status: 0 }));

describe('reglas de contratación sin red', () => {
  it('clasifica cada guardado en su comando', () => {
    const d = { numero_documento: '1' };
    expect(clasificarProceso({ ...d, contratado: true, contrato_detalle: {} }).tipo).toBe('hr.contratar');
    expect(clasificarProceso({ ...d, publicacion: 3 }).tipo).toBe('hr.remision');
    expect(clasificarProceso({ ...d, examen_medico: {} }).tipo).toBe('hr.examen.registrar');
    expect(clasificarProceso({ ...d, paso_prueba_tecnica: true }).tipo).toBe('hr.proceso.actualizar');
  });

  it('un retiro o un carné jamás viajan como hr.contratar ni se dan por guardados', () => {
    const retiro = clasificarProceso({ numero_documento: '1', contrato_detalle: { contrato_activo: false } });
    const carne = clasificarProceso({ numero_documento: '1', contrato: { carnet_generado: true } });
    expect(retiro.tipo).toBeUndefined();
    expect(retiro.requiereRed).toBeTruthy();
    expect(carne.tipo).toBeUndefined();
  });

  it('el salto administrativo no se guarda sin red (D5)', () => {
    expect(clasificarProceso({ numero_documento: '1', modificacion_forzada: true, contratado: true }).requiereRed).toBeTruthy();
  });

  it('el caso de una persona es estable y con forma de uuid', async () => {
    const a = await casoIdDeDocumento(' 123 ');
    expect(a).toBe(await casoIdDeDocumento('123'));
    expect(a).not.toBe(await casoIdDeDocumento('124'));
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('el almacén pisa el proceso de la caché sin borrarle campos', () => {
    const cache = { numero_documento: '1', extra: 'x', entrevistas: [{ id: 9, proceso: { id: 5, contrato: { c: 1 }, paso: false } }] };
    const r = fusionarCandidato(cache, [], [{ id: 5, paso: true, contrato: null, ficha: {} }], []);
    expect(r.extra).toBe('x');
    expect(r.entrevistas[0].proceso).toEqual({ id: 5, contrato: { c: 1 }, paso: true });
  });

  it('sin caché arma la persona con lo descargado, proceso más nuevo primero', () => {
    const r = fusionarCandidato(null, [], [{ id: 5, entrevista_id: 1, ficha: { numero_documento: '1', primer_nombre: 'A' } }, { id: 7, entrevista_id: 2, ficha: { numero_documento: '1' } }], []);
    expect(r.primer_nombre).toBe('A');
    expect(r.entrevistas.map((e: any) => e.proceso.id)).toEqual([7, 5]);
  });

  it('lo que falta subir se ve encima, en el proceso correcto', () => {
    const cache = { entrevistas: [{ proceso: { id: 7 } }, { proceso: { id: 5, examen_medico: { a: 1 } } }] };
    const r = fusionarCandidato(cache, [], [], [{ tipo: 'hr.examen.registrar', numero_documento: '1', proceso_id: 5, cambios: { numero_documento: '1', proceso_id: 5, examen_medico: { b: 2 } } }]);
    expect(r.entrevistas[0].proceso).toEqual({ id: 7 });
    expect(r.entrevistas[1].proceso.examen_medico).toEqual({ a: 1, b: 2 });
  });

  it('una persona creada sin red aparece en la búsqueda', () => {
    const r = fusionarCandidato(null, [], [], [{ tipo: 'hr.entrevista.guardar', numero_documento: '9', cambios: { numero_documento: '9', primer_nombre: 'B', entrevistas: [{ oficina: 'X' }] } }]);
    expect(r.numero_documento).toBe('9');
    expect(r.primer_nombre).toBe('B');
    expect(r.entrevistas[0].oficina).toBe('X');
  });

  it('sin nada de nada devuelve null para que siga el error original', () => {
    expect(fusionarCandidato(null, [], [], [])).toBeNull();
  });
});

describe('ContratacionOfflineService en una app instalada', () => {
  let s: ContratacionOfflineService;
  let sync: any;
  let red: any;
  let capturas: any;
  let documentos: any;

  beforeEach(() => {
    (window as any).electron = { version: {} };
    sync = {
      iniciar: jasmine.createSpy().and.resolveTo(), activo: signal(true),
      encolar: jasmine.createSpy().and.callFake(async (e: any) => e), consultar: jasmine.createSpy().and.resolveTo([]),
    };
    red = { isOnline: true, markOffline: jasmine.createSpy() };
    capturas = { registrar: jasmine.createSpy().and.resolveTo({ opId: 'cap' }), vigente: jasmine.createSpy().and.resolveTo(null), comoDataUrl: jasmine.createSpy() };
    documentos = { persistirUnaVez: jasmine.createSpy().and.resolveTo({ documento: { opId: 'doc' }, nuevo: true }) };
    TestBed.configureTestingModule({
      providers: [
        { provide: SyncService, useValue: sync },
        { provide: NetworkStatusService, useValue: red },
        { provide: CapturaBiometricaService, useValue: capturas },
        { provide: DocumentoOfflineService, useValue: documentos },
      ],
    });
    s = TestBed.inject(ContratacionOfflineService);
  });

  afterEach(() => { delete (window as any).electron; });

  it('con red va directo, sin pasar por la cola genérica, y responde lo del servidor', async () => {
    let ctx: HttpContext | undefined;
    const r = await firstValueFrom(s.proceso({ numero_documento: '1' }, c => { ctx = c; return of({ proceso: { id: 5 } }); }));
    expect(r).toEqual({ proceso: { id: 5 } });
    expect(ctx!.get(SIN_COLA_OFFLINE)).toBeTrue();
    expect(sync.encolar).not.toHaveBeenCalled();
  });

  it('sin red encola con op_id y no llama al servidor ni inventa ids', async () => {
    red.isOnline = false;
    const directo = jasmine.createSpy();
    const r: any = await firstValueFrom(s.proceso({ numero_documento: '1', proceso_id: 5, publicacion: 3 }, directo));
    expect(directo).not.toHaveBeenCalled();
    expect(quedoEnEquipo(r)).toBeTrue();
    expect(r.proceso).toBeUndefined();
    expect(r.id).toBeUndefined();
    const e = sync.encolar.calls.mostRecent().args[0];
    expect(e.tipo).toBe('hr.remision');
    expect(e.op_id).toBe(r.op_id);
    expect(e.caso_id).toBe(await casoIdDeDocumento('1'));
    expect(e.vista.datos.proceso_id).toBe(5);
  });

  it('si la petición muere sin respuesta queda en el equipo y marca sin red', async () => {
    const r = await firstValueFrom(s.proceso({ numero_documento: '1' }, sinRed0));
    expect(quedoEnEquipo(r)).toBeTrue();
    expect(red.markOffline).toHaveBeenCalled();
  });

  it('un error real del servidor no se encola: la pantalla lo ve', async () => {
    const e409 = new HttpErrorResponse({ status: 409 });
    await expectAsync(firstValueFrom(s.proceso({ numero_documento: '1' }, () => throwError(() => e409)))).toBeRejectedWith(e409);
    expect(sync.encolar).not.toHaveBeenCalled();
  });

  it('lo que no cabe en un comando falla a la vista sin red, sin encolar', async () => {
    red.isOnline = false;
    await expectAsync(firstValueFrom(s.proceso({ numero_documento: '1', contrato_detalle: { contrato_activo: false } }, () => of({})))).toBeRejected();
    expect(sync.encolar).not.toHaveBeenCalled();
  });

  it('si no se pudo guardar en disco, no dice que guardó', async () => {
    red.isOnline = false;
    sync.encolar.and.rejectWith(new Error('disco lleno'));
    await expectAsync(firstValueFrom(s.proceso({ numero_documento: '1' }, () => of({})))).toBeRejectedWithError('disco lleno');
  });

  it('la huella sin red va a captura-biometrica con su consentimiento sellado', async () => {
    red.isOnline = false;
    const f = new File([new Uint8Array([1, 2, 3])], 'h.png', { type: 'image/png' });
    const r = await firstValueFrom(s.biometria('huella', '1', f, { consentimiento_hash: 'h', dedo: 'INDICE_DERECHO', dpi: undefined }, () => of({})));
    expect(quedoEnEquipo(r)).toBeTrue();
    const e = capturas.registrar.calls.mostRecent().args[0];
    expect(e.tipo).toBe('huella');
    expect(e.bytes.length).toBe(3);
    expect(e.meta).toEqual({ consentimiento_hash: 'h', dedo: 'INDICE_DERECHO' });
    expect(sync.encolar).not.toHaveBeenCalled();
  });

  it('el documento sin red conserva bytes y datos de carga', async () => {
    red.isOnline = false;
    const r: any = await firstValueFrom(s.documento({
      titulo: 'T', owner_id: 'x1', cedula: '1', type_id: 32, archivo: new Blob([new Uint8Array([9])]), fileName: 'a.pdf', proceso_id: '5',
    }, () => of({})));
    expect(r.op_id).toBe('doc');
    const e = documentos.persistirUnaVez.calls.mostRecent().args[0];
    expect(e.bytes.length).toBe(1);
    expect(e.meta.owner_id).toBe('x1');
    expect(e.meta.type_id).toBe('32');
    expect(e.meta.proceso_id).toBe('5');
  });

  it('la búsqueda sin red usa el almacén aunque la caché no tenga a la persona', async () => {
    red.isOnline = false;
    sync.consultar.and.callFake(async (f: any) => f.entidad === 'proceso' ? [{ id: 5, entrevista_id: 1, ficha: { numero_documento: '1' } }] : []);
    const r: any = await firstValueFrom(s.leerCandidato('1', 'CC', throwError(() => new Error('sin caché'))));
    expect(r.entrevistas[0].proceso.id).toBe(5);
  });

  it('la búsqueda sin red cae a la caché si el almacén no tiene a la persona', async () => {
    red.isOnline = false;
    const r: any = await firstValueFrom(s.leerCandidato('1', 'CC', of({ numero_documento: '1', entrevistas: [] })));
    expect(r.numero_documento).toBe('1');
  });

  it('el almacén dañado no rompe el respaldo de la caché', async () => {
    red.isOnline = false;
    sync.consultar.and.rejectWith(new Error('ilegible'));
    const r: any = await firstValueFrom(s.leerCandidato('1', 'CC', of({ numero_documento: '1' })));
    expect(r.numero_documento).toBe('1');
  });

  it('sin almacén ni caché sigue el error original', async () => {
    red.isOnline = false;
    const err = new Error('sin caché');
    await expectAsync(firstValueFrom(s.leerCandidato('1', 'CC', throwError(() => err)))).toBeRejectedWith(err);
  });

  it('con red, lo pendiente se ve encima de lo que responde el servidor', async () => {
    sync.consultar.and.resolveTo([{ _local: { estado: 'PENDIENTE' }, tipo: 'hr.proceso.actualizar', numero_documento: '1', cambios: { paso: true } }]);
    const r: any = await firstValueFrom(s.leerCandidato('1', null, of({ entrevistas: [{ proceso: { id: 5 } }] })));
    expect(r.entrevistas[0].proceso.paso).toBeTrue();
  });

  it('lo ya confirmado deja de pintarse encima', async () => {
    sync.consultar.and.resolveTo([{ _local: { estado: 'CONFIRMADA' }, tipo: 'hr.proceso.actualizar', numero_documento: '1', cambios: { paso: true } }]);
    const base = { entrevistas: [{ proceso: { id: 5 } }] };
    expect(await firstValueFrom(s.leerCandidato('1', null, of(base)))).toBe(base);
  });
});

describe('ContratacionOfflineService en web', () => {
  it('no toca el motor: misma llamada de siempre, síncrona', () => {
    TestBed.configureTestingModule({ providers: [{ provide: SyncService, useValue: {} }] });
    const s = TestBed.inject(ContratacionOfflineService);
    const salida = of(1);
    let ctx: HttpContext | undefined;
    expect(s.proceso({ numero_documento: '1' }, c => { ctx = c; return salida; })).toBe(salida);
    expect(ctx!.get(SIN_COLA_OFFLINE)).toBeFalse();
  });
});
