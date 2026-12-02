import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom, of } from 'rxjs';

import { NetworkStatusService } from '../services/network-status.service';
import { offlineInterceptor } from './offline.interceptor';

describe('offlineInterceptor: sin red', () => {
  let http: HttpClient;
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
  });

  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    (window as any).electron = electronAntes;
  });

  it('multipart: el id falso es negativo, como en JSON', async () => {
    const fd = new FormData();
    fd.append('file', new File(['x'], 'a.pdf'));
    const r: any = await firstValueFrom(http.post('https://api.prueba/subir', fd));
    expect(r.id).toBe(-7);
    expect(r._isOfflineMock).toBeTrue();
  });

  it('JSON sigue encolándose', async () => {
    const r: any = await firstValueFrom(http.post('https://api.prueba/x', { a: 1 }));
    expect(r.id).toBe(-7);
    expect(db.saveRequestQueue.calls.mostRecent().args[0].body).toBe('{"a":1}');
  });

  for (const [nombre, cuerpo] of [
    ['Blob', new Blob(['x'])],
    ['ArrayBuffer', new ArrayBuffer(4)],
    ['Uint8Array', new Uint8Array(4)],
    ['URLSearchParams', new URLSearchParams('a=1')],
    ['archivo dentro de un objeto', { archivo: new Blob(['x']) }],
  ] as [string, unknown][]) {
    it(`${nombre}: error manejable, sin éxito falso ni fila vacía`, async () => {
      let error: any;
      await firstValueFrom(http.post('https://api.prueba/x', cuerpo)).catch(e => (error = e));
      expect(error?.status).toBe(0);
      expect(error?.error?.offlineQueue).toBeFalse();
      expect(db.saveRequestQueue).not.toHaveBeenCalled();
    });
  }
});
