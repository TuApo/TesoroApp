import { TestBed } from '@angular/core/testing';
import { HttpHeaders, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom } from 'rxjs';

import { CABECERA_DESDE_CACHE } from '../../../../../../core/interceptors/offline.interceptor';
import { SyncService } from '../../../../../../core/sync/sync.service';
import { VetadosService } from './vetados.service';

describe('VetadosService sin red', () => {
  let ctl: HttpTestingController;
  let local: { lista: boolean; descargada_ms: number | null; filas: any[] };

  beforeEach(() => {
    local = { lista: true, descargada_ms: 1, filas: [] };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        { provide: SyncService, useValue: { vetadosDeCedula: async () => local } },
      ],
    });
    ctl = TestBed.inject(HttpTestingController);
  });

  const pedir = () => firstValueFrom(TestBed.inject(VetadosService).listarReportesVetadosPorCedula('1099999001'));

  it('con red manda el servidor, sin mirar la lista local', async () => {
    local.filas = [{ id: '9' }];
    const p = pedir();
    ctl.expectOne(r => r.url.endsWith('/vetados/vetados/1099999001')).flush([]);
    expect(await p).toEqual([]);
  });

  it('sin red y sin copia de esa consulta, avisa con la lista descargada', async () => {
    local.filas = [{ id: '9', cedula: '1099999001' }];
    const p = pedir();
    ctl.expectOne(() => true).error(new ProgressEvent('error'), { status: 0 });
    expect((await p).map((f: any) => f.id)).toEqual(['9']);
  });

  it('la copia vieja de la consulta no tapa un reporte posterior que trajo la lista', async () => {
    local.filas = [{ id: '9' }];
    const p = pedir();
    ctl.expectOne(() => true).flush([], { headers: new HttpHeaders({ [CABECERA_DESDE_CACHE]: '1' }) });
    expect((await p).map((f: any) => f.id)).toEqual(['9']);
  });

  it('sin red y sin la lista en el equipo no responde «sin reportes»: lanza para que se avise', async () => {
    local = { lista: false, descargada_ms: null, filas: [] };
    const p = pedir();
    ctl.expectOne(() => true).error(new ProgressEvent('error'), { status: 0 });
    await expectAsync(p).toBeRejectedWith(jasmine.objectContaining({ codigo: 'LISTA_VETADOS_NO_DISPONIBLE' }));
  });

  it('un 4xx del servidor no se disfraza con la lista local', async () => {
    const p = pedir();
    ctl.expectOne(() => true).flush({}, { status: 403, statusText: 'x' });
    await expectAsync(p).toBeRejected();
  });
});
