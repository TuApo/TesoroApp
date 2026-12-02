import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Subject, of, throwError } from 'rxjs';

import { NetworkStatusService } from '../../../../../core/services/network-status.service';
import { CicloNativoService } from '../../../../../core/nativo/ciclo-nativo.service';
import { SyncService } from '../../../../../core/sync/sync.service';
import { ChatStoreService } from '../../comunicaciones/service/chat-store.service';
import { CampoApiService } from './campo-api.service';
import { CampoLocal } from './campo-local';
import { CampoService } from './campo.service';

describe('CampoService sin abrir la pantalla', () => {
  const USUARIO = `campo-${Date.now()}`;
  const userAntes = localStorage.getItem('user');
  let api: jasmine.SpyObj<CampoApiService>;
  let chat: { iniciar: jasmine.Spy; eventos$: Subject<any>; estadoCanal: () => string };
  let ciclo: { iniciar: jasmine.Spy; conRed: ReturnType<typeof signal<boolean>>; momentoDeSincronizar$: Subject<any> };
  let geo: jasmine.Spy;

  const marcacion = (id: string) => ({
    id, tipo: 'marcacion' as const, creado_ms: Date.now(), intentos: 0,
    datos: { id, finca_id: 1, tipo: 'ENTRADA', capturado_ms: Date.now() } as any,
  });

  beforeEach(() => {
    localStorage.setItem('user', JSON.stringify({ id: USUARIO }));
    api = jasmine.createSpyObj('CampoApiService', ['marcar', 'estadoTarea', 'transmitir', 'posiciones', 'paquete']);
    api.marcar.and.callFake((m: any) => of({ ...m, tipo: 'ENTRADA' }));
    api.posiciones.and.returnValue(of({ guardados: 0, intervalo_seg: 120 }));
    chat = { iniciar: jasmine.createSpy('iniciar'), eventos$: new Subject(), estadoCanal: () => 'desconectado' };
    ciclo = { iniciar: jasmine.createSpy('iniciar'), conRed: signal(true), momentoDeSincronizar$: new Subject() };
    geo = spyOn(navigator.geolocation, 'getCurrentPosition');
    TestBed.configureTestingModule({
      providers: [
        { provide: CampoApiService, useValue: api },
        { provide: NetworkStatusService, useValue: { onlineStatus: () => true, isOnline$: of(true) } },
        { provide: ChatStoreService, useValue: chat },
        { provide: CicloNativoService, useValue: ciclo },
        { provide: SyncService, useValue: { consultar: async () => [] } },
      ],
    });
  });

  afterEach(async () => {
    for (const e of await CampoLocal.cola(USUARIO)) await CampoLocal.quitar(e.id, USUARIO);
    if (userAntes === null) localStorage.removeItem('user'); else localStorage.setItem('user', userAntes);
  });

  it('manda la cola guardada sin iniciar chat, GPS ni la pantalla', async () => {
    await CampoLocal.encolar(USUARIO, marcacion('m-1'));
    const s = TestBed.inject(CampoService);
    await s.sincronizar();
    expect(api.marcar).toHaveBeenCalledTimes(1);
    expect(await CampoLocal.contarCola(USUARIO)).toBe(0);
    expect(chat.iniciar).not.toHaveBeenCalled();
    expect(geo).not.toHaveBeenCalled();
    expect(api.paquete).not.toHaveBeenCalled();
  });

  it('sin red no manda nada y la cola sigue', async () => {
    ciclo.conRed.set(false);
    await CampoLocal.encolar(USUARIO, marcacion('m-2'));
    await TestBed.inject(CampoService).sincronizar();
    expect(api.marcar).not.toHaveBeenCalled();
    expect(await CampoLocal.contarCola(USUARIO)).toBe(1);
  });

  it('un rechazo queda en la cola con su motivo, no se pierde', async () => {
    api.marcar.and.returnValue(throwError(() => ({ status: 422, error: { message: 'QR vencido' } })));
    await CampoLocal.encolar(USUARIO, marcacion('m-3'));
    await TestBed.inject(CampoService).sincronizar();
    const [e] = await CampoLocal.cola(USUARIO);
    expect(e.error).toBe('QR vencido');
  });

  it('teléfono compartido: solo sale la cola de quien tiene la sesión ahora', async () => {
    const otro = `${USUARIO}-otro`;
    await CampoLocal.encolar(otro, marcacion('m-4'));
    await TestBed.inject(CampoService).sincronizar();
    expect(api.marcar).not.toHaveBeenCalled();
    expect(await CampoLocal.contarCola(otro)).toBe(1);
    await CampoLocal.quitar('m-4', otro);
  });
});
