import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom, of } from 'rxjs';

import { NetworkStatusService } from '../services/network-status.service';
import { offlineInterceptor } from './offline.interceptor';

/**
 * Tesorería nunca se encola sin conexión (sesión `pruebas`, 2026-11-11).
 *
 * Autorizar, ejecutar, anular o reversar un bono mueve el cupo de una persona. Si la escritura se
 * encolara, el mostrador vería un 200 falso, imprimiría la libranza de una autorización que no existe
 * y la operación entraría horas después contra otro cupo. Estas rutas tienen que salir a la red y
 * fallar a la vista de quien llamó; la cola no puede tocarlas.
 */
describe('offlineInterceptor: tesorería sin red no se encola', () => {
  const API = 'https://api.prueba';
  let http: HttpClient;
  let ctrl: HttpTestingController;
  let db: any;
  const electronAntes = (window as any).electron;

  beforeEach(() => {
    db = {
      saveRequestQueue: jasmine.createSpy('saveRequestQueue').and.resolveTo({ success: true, id: 7 }),
      saveMultipartRequest: jasmine.createSpy('saveMultipartRequest').and.resolveTo({ success: true, id: 7 }),
    };
    (window as any).electron = {
      db,
      offline: {
        saveUpload: async () => ({ success: true, storedPath: '/tmp/a' }),
        deleteUpload: async () => ({ success: true }),
      },
    };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([offlineInterceptor])),
        provideHttpClientTesting(),
        { provide: NetworkStatusService, useValue: { isOnline: false, isOnline$: of(false), markOnline() {}, markOffline() {} } },
      ],
    });
    http = TestBed.inject(HttpClient);
    ctrl = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    ctrl.verify();
    (window as any).electron = electronAntes;
  });

  const ESCRITURAS: [string, string][] = [
    // Las de siempre (pantallas viejas y ms-store)
    ['POST', '/gestion_tesoreria/transacciones/autorizar/'],
    ['POST', '/gestion_tesoreria/transacciones/ejecutar/'],
    ['POST', '/gestion_tesoreria/transacciones/ejecutar-mercado-completo/'],
    ['POST', '/gestion_tesoreria/transacciones/anular'],
    ['POST', '/gestion_tesoreria/transacciones/reversar'],
    // API nueva
    ['POST', '/gestion_tesoreria/v2/autorizaciones'],
    ['POST', '/gestion_tesoreria/v2/ejecucion'],
    ['POST', '/gestion_tesoreria/v2/giros/10000611'],
    ['POST', '/gestion_tesoreria/v2/programados/pagar'],
    ['POST', '/gestion_tesoreria/v2/saldos/aplicar'],
    ['POST', '/gestion_tesoreria/v2/feria/ventas'],
    ['POST', '/gestion_tesoreria/v2/comercializadora/envios'],
    ['PUT', '/gestion_tesoreria/v2/condiciones/mercado/tramos'],
  ];

  for (const [metodo, ruta] of ESCRITURAS) {
    it(`${metodo} ${ruta}: sale a la red y el fallo llega a quien llamó`, async () => {
      let respuesta: unknown;
      let error: any;
      const espera = firstValueFrom(http.request(metodo, API + ruta, { body: { numero_documento: '1', monto: 100000 } }))
        .then(r => (respuesta = r))
        .catch(e => (error = e));

      // Llegó a la red: la cola no la atajó.
      ctrl.expectOne(API + ruta).error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
      await espera;

      expect(respuesta).withContext('no puede haber un 200 falso').toBeUndefined();
      expect(error?.status).toBe(0);
      expect(db.saveRequestQueue).not.toHaveBeenCalled();
      expect(db.saveMultipartRequest).not.toHaveBeenCalled();
    });
  }

  it('contraste: la misma escritura en otra ruta sí se encola (la prueba distingue)', async () => {
    const r: any = await firstValueFrom(http.post(API + '/gestion_otra_cosa/registro', { a: 1 }));
    expect(r._isOfflineMock).toBeTrue();
    expect(db.saveRequestQueue).toHaveBeenCalledTimes(1);
  });
});
