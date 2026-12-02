import { TestBed } from '@angular/core/testing';
import { HttpClient, HttpErrorResponse, HttpResponse } from '@angular/common/http';
import { Observable, of, throwError } from 'rxjs';

import { environment } from '../../../environments/environment';
import { NetworkStatusService } from './network-status.service';
import { OfflineSyncService } from './offline-sync.service';
import { PermissionsService } from './permissions.service';

function jwt(expEnSeg: number): string {
  const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${b64({ alg: 'HS512' })}.${b64({ exp: Math.floor(Date.now() / 1000) + expEnSeg })}.firma`;
}

const API = environment.apiUrl;
const fila = (id: number, extra: object = {}) => ({
  id, method: 'POST', url: `${API}/recurso/${id}/`, body: '{"a":1}', headers: null, status: 'pending',
  body_type: 'json', timestamp: '2026-11-02 10:00:00', ...extra,
});

describe('OfflineSyncService: cola genérica', () => {
  let filas: any[];
  let archivos: Record<number, any[]>;
  let urlsCache: string[];
  let responder: (url: string, body: any) => Observable<any>;
  let enviadas: { url: string; body: any }[];
  let gets: string[];
  let db: any;
  let svc: OfflineSyncService;
  const electronAntes = (window as any).electron;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('token', jwt(3600));
    localStorage.setItem('user', JSON.stringify({ numero_de_documento: '1' }));
    filas = [];
    archivos = {};
    urlsCache = [];
    enviadas = [];
    gets = [];
    responder = () => of(new HttpResponse({ status: 200, body: {} }));

    db = {
      getPendingRequests: async () => filas.filter(f => f.status === 'pending'),
      getFailedRequests: async () => filas.filter(f => f.status === 'failed'),
      getRequestFiles: async (id: number) => archivos[id] ?? [],
      deleteRequest: jasmine.createSpy('deleteRequest').and.callFake(async (id: number) => {
        filas = filas.filter(f => f.id !== id);
      }),
      markRequestStatus: jasmine.createSpy('mark').and.callFake(async ({ id, status, error }: any) => {
        const f = filas.find(x => x.id === id);
        if (f) { f.status = status; f.last_error = error; }
      }),
      cacheGetAllUrls: async () => urlsCache,
      cacheInvalidatePrefix: async () => ({ success: true }),
    };
    (window as any).electron = {
      db,
      offline: { readUpload: async () => ({ success: true, base64: btoa('x') }) },
    };

    TestBed.configureTestingModule({
      providers: [
        OfflineSyncService,
        { provide: NetworkStatusService, useValue: { isOnline: true, isOnline$: of(false) } },
        { provide: PermissionsService, useValue: { canUseSeleccionPipeline: () => true, isSeleccionPipelineUrl: () => false } },
        {
          provide: HttpClient,
          useValue: {
            request: (_m: string, url: string, o: any) => { enviadas.push({ url, body: o.body }); return responder(url, o.body); },
            get: (url: string) => { gets.push(url); return of({}); },
          },
        },
      ],
    });
    svc = TestBed.inject(OfflineSyncService);
  });

  afterEach(() => {
    (window as any).electron = electronAntes;
    localStorage.clear();
  });

  const error = (status: number) => throwError(() => new HttpErrorResponse({ status }));

  it('envía por id aunque el timestamp diga otra cosa', async () => {
    filas = [fila(3, { timestamp: '2026-11-02 09:00:00' }), fila(1), fila(2, { timestamp: '2026-11-02 11:00:00' })];
    await svc.syncQueue();
    expect(enviadas.map(e => e.url)).toEqual([1, 2, 3].map(i => `${API}/recurso/${i}/`));
    expect(filas.length).toBe(0);
  });

  it('un 5xx frena la cola y se respeta la espera; forzar la salta', async () => {
    filas = [fila(1), fila(2)];
    responder = () => error(503);
    await svc.syncQueue();
    expect(enviadas.length).toBe(1);
    expect(filas.length).toBe(2);
    expect(filas[0].status).toBe('pending');

    await svc.syncQueue();
    expect(enviadas.length).toBe(1);

    await svc.syncQueue(true);
    expect(enviadas.length).toBe(2);
  });

  it('una fila que sigue en 5xx ya no detiene a las demás, salvo las de su mismo recurso', async () => {
    const atascada = `${API}/recurso/1/`;
    filas = [fila(1), fila(2, { url: atascada }), fila(3)];
    responder = (url) => url === atascada ? error(500) : of(new HttpResponse({ status: 200, body: {} }));

    await svc.syncQueue(true);
    await svc.syncQueue(true);
    expect(filas.length).toBe(3);

    await svc.syncQueue(true);
    expect(filas.map(f => f.id)).toEqual([1, 2]);
    expect(enviadas.filter(e => e.url === atascada).length).toBe(3);

    // Ya en espera larga: sin forzar no reintenta la atascada ni adelanta a la fila 2.
    enviadas = [];
    await svc.syncQueue();
    expect(enviadas).toEqual([]);
    expect(filas[0].status).toBe('pending');
  });

  it('429 se reintenta, no pasa a failed; un 422 sí', async () => {
    filas = [fila(1)];
    responder = () => error(429);
    await svc.syncQueue();
    expect(filas[0].status).toBe('pending');

    responder = () => error(422);
    await svc.syncQueue(true);
    expect(filas[0].status).toBe('failed');
    expect(db.deleteRequest).not.toHaveBeenCalled();
  });

  it('multipart con campos corruptos: no se sube ni se borra, pasa a failed', async () => {
    filas = [fila(1, { body_type: 'multipart', body: '{roto' })];
    archivos[1] = [{ field_name: 'file', file_name: 'a.pdf', stored_path: 'x', mime_type: 'application/pdf' }];
    await svc.syncQueue();
    expect(enviadas).toEqual([]);
    expect(db.deleteRequest).not.toHaveBeenCalled();
    expect(filas[0].status).toBe('failed');
    expect(filas[0].last_error).toContain('corruptos');
  });

  it('multipart sin campos ni archivos: failed', async () => {
    filas = [fila(1, { body_type: 'multipart', body: '[]' })];
    await svc.syncQueue();
    expect(enviadas).toEqual([]);
    expect(filas[0].status).toBe('failed');
  });

  it('multipart solo con archivo sí se sube', async () => {
    filas = [fila(1, { body_type: 'multipart', body: '[]' })];
    archivos[1] = [{ field_name: 'file', file_name: 'a.pdf', stored_path: 'x', mime_type: 'application/pdf' }];
    await svc.syncQueue();
    expect((enviadas[0].body as FormData).get('file')).toBeTruthy();
    expect(filas.length).toBe(0);
  });

  it('con el token vencido y sin refresh no reproduce nada', async () => {
    localStorage.setItem('token', jwt(-100));
    filas = [fila(1)];
    await svc.syncQueue();
    expect(enviadas).toEqual([]);
    expect(filas.length).toBe(1);
  });

  it('redescarga todas las URL invalidadas, en rondas, sin perder las que pasan de 30', async () => {
    urlsCache = Array.from({ length: 40 }, (_, i) => `/recurso/1/lista${i}`);
    filas = [fila(1)];
    await svc.syncQueue();
    await (svc as any).redescargarInvalidadas();
    await new Promise(r => setTimeout(r, 0));
    await (svc as any).redescargarInvalidadas();
    expect(new Set(gets).size).toBe(40);
  });
});
