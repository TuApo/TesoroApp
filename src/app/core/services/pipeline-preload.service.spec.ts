import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors, HttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom, of } from 'rxjs';

import { PipelinePreloadService } from './pipeline-preload.service';
import { NetworkStatusService } from './network-status.service';
import { PermissionsService } from './permissions.service';
import { offlineInterceptor } from '../interceptors/offline.interceptor';
import { claveCandidatoSinTipo } from '../utils/cache-key';


describe('Precarga del formulario de contratación', () => {
  let servicio: PipelinePreloadService;
  let ctl: HttpTestingController;
  let red: any;
  const electronAntes = (window as any).electron;
  const tick = () => new Promise(r => setTimeout(r));
  const tabla = (r: any) => r.url.includes('candidatos-tabla');

  /** Responde todo lo pendiente y devuelve las URLs de ficha que se pidieron. */
  async function atender(): Promise<string[]> {
    const fichas: string[] = [];
    for (let i = 0; i < 10; i++) {
      await tick();
      const abiertas = ctl.match(r => !tabla(r));
      if (!abiertas.length) continue;
      for (const a of abiertas) {
        if (a.request.url.includes('by-document/')) fichas.push(a.request.urlWithParams);
        a.flush({});
      }
    }
    return fichas;
  }

  beforeEach(() => {
    red = { isOnline: true, isOnline$: of(false), markOnline() {}, markOffline() {} };
    (window as any).electron = { db: { cacheSave: async () => undefined, cacheGet: async () => null } };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: NetworkStatusService, useValue: red },
        { provide: PermissionsService, useValue: { canUseSeleccionPipeline: () => true } },
      ],
    });
    servicio = TestBed.inject(PipelinePreloadService);
    ctl = TestBed.inject(HttpTestingController);
  });

  afterEach(() => { (window as any).electron = electronAntes; });


  it('la ficha baja con el tipo real: es la clave que pide la pantalla', async () => {
    (servicio as any).encolar([{ numero: '123', tipo_documento: 'CC', contratado: false }], true);
    const pedidos = (servicio as any).preloadCandidate((servicio as any).cola[0]);
    const fichas = await atender();
    await Promise.all(pedidos);
    expect(fichas[0]).toContain('/candidatos/by-document/123/?full=1&include_queue=1&tipo_doc=CC');
  });

  it('la pasada completa omite contratados; lo cambiado los incluye y va delante', () => {
    const s = servicio as any;
    s.encolar([
      { numero: '1', tipo_documento: 'CC', contratado: true },
      { numero: '2', tipo_documento: 'CC', contratado: false },
      { numero: '3', tipo_documento: 'CC', contratado: false },
    ], true);
    expect(s.cola.map((p: any) => p.numero)).toEqual(['2', '3']);

    s.encolar([
      { numero: '1', tipo_documento: 'CC', contratado: true },
      { numero: '3', tipo_documento: 'CC', contratado: false },
    ], false);
    expect(s.cola.map((p: any) => p.numero)).toEqual(['1', '3', '2']);
    expect(s.cola[0].conFormulario).toBeTrue();
  });

  it('la misma cédula con otro tipo no se pierde', () => {
    const s = servicio as any;
    s.encolar([
      { numero: '9', tipo_documento: 'CC', contratado: false },
      { numero: '9', tipo_documento: 'CE', contratado: false },
    ], true);
    expect(s.cola.length).toBe(2);
  });

  it('vetados y formulario completo se descargan', async () => {
    const pedidos = (servicio as any).preloadCandidate({ numero: '55', tipo: 'CC', conFormulario: true });
    await tick();
    const urls = ctl.match(() => true).map(r => { r.flush([]); return r.request.urlWithParams; });
    await Promise.all(pedidos);
    expect(urls.some(u => u.includes('/vetados/vetados/55'))).toBeTrue();
    expect(urls.some(u => u.includes('/consulta-formularios/?cedula=55'))).toBeTrue();
  });

  describe('en el APK', () => {
    const capAntes = (window as any).Capacitor;
    const tokenAntes = localStorage.getItem('token');
    const vigente = `x.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }))}.y`;
    beforeEach(() => {
      localStorage.setItem('token', vigente);
      (window as any).electron = undefined;
      (window as any).Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
    });
    afterEach(() => {
      (window as any).Capacitor = capAntes;
      if (tokenAntes === null) localStorage.removeItem('token'); else localStorage.setItem('token', tokenAntes);
    });

    it('también precarga: antes solo Electron y el APK quedaba sin fichas sin red', async () => {
      void servicio.preloadPipelineData();
      await tick();
      expect(ctl.match(tabla).length).toBe(1);
    });

    it('la pasada completa se limita a los más recientes', () => {
      const filas = Array.from({ length: 450 }, (_, i) => ({ numero: String(i + 1), contratado: false }));
      (servicio as any).encolar(filas, true);
      expect((servicio as any).cola.length).toBe(200);
    });
  });

  it('en el navegador no precarga: ahí la caché no va sellada', async () => {
    (window as any).electron = undefined;
    const antes = localStorage.getItem('token');
    localStorage.setItem('token', `x.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }))}.y`);
    try {
      void servicio.preloadPipelineData();
      await tick();
      expect(ctl.match(tabla).length).toBe(0);
    } finally {
      if (antes === null) localStorage.removeItem('token'); else localStorage.setItem('token', antes);
    }
  });

  it('claveCandidatoSinTipo solo toca la ficha de candidato', () => {
    expect(claveCandidatoSinTipo('/g/candidatos/by-document/1/?full=1&include_queue=1&tipo_doc=CC'))
      .toBe('/g/candidatos/by-document/1/?full=1&include_queue=1');
    expect(claveCandidatoSinTipo('/g/candidatos/by-document/1/?tipo_doc=CC&full=1'))
      .toBe('/g/candidatos/by-document/1/?full=1');
    expect(claveCandidatoSinTipo('/g/candidatos/by-document/1/?full=1')).toBeNull();
    expect(claveCandidatoSinTipo('/g/otra/?tipo_doc=CC')).toBeNull();
  });
});

describe('Búsqueda de candidato sin red', () => {
  const electronAntes = (window as any).electron;
  afterEach(() => { (window as any).electron = electronAntes; });

  function montar(cache: Record<string, unknown>): HttpClient {
    (window as any).electron = { db: { cacheGet: async (k: string) => cache[k] ?? null } };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([offlineInterceptor])),
        provideHttpClientTesting(),
        { provide: NetworkStatusService, useValue: { isOnline: false, isOnline$: of(false), markOnline() {}, markOffline() {} } },
      ],
    });
    return TestBed.inject(HttpClient);
  }

  it('selector en CC y persona guardada con otro tipo: la encuentra', async () => {
    const http = montar({ '/g/candidatos/by-document/7/?full=1&include_queue=1': { numero_documento: '7', tipo_doc: 'CE' } });
    const r: any = await firstValueFrom(http.get('https://api.prueba/g/candidatos/by-document/7/?full=1&include_queue=1&tipo_doc=CC'));
    expect(r.tipo_doc).toBe('CE');
  });

  it('la clave exacta gana sobre la genérica', async () => {
    const http = montar({
      '/g/candidatos/by-document/7/?full=1&tipo_doc=CE': { tipo_doc: 'CE' },
      '/g/candidatos/by-document/7/?full=1': { tipo_doc: 'CC' },
    });
    const r: any = await firstValueFrom(http.get('https://api.prueba/g/candidatos/by-document/7/?full=1&tipo_doc=CE'));
    expect(r.tipo_doc).toBe('CE');
  });

  it('sin copia descargada da error, no un vacío que parezca «no existe»', async () => {
    const http = montar({});
    let error: any;
    await firstValueFrom(http.get('https://api.prueba/g/candidatos/by-document/7/?full=1&tipo_doc=CC')).catch(e => (error = e));
    expect(error).toBeTruthy();
  });
});
