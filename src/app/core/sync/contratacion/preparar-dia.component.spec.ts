import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NetworkStatusService } from '../../services/network-status.service';
import { SyncService } from '../sync.service';
import { PrepararDiaComponent } from './preparar-dia.component';

describe('PrepararDiaComponent', () => {
  const enLinea = signal(true);
  let sync: any;

  function crear() {
    const f = TestBed.createComponent(PrepararDiaComponent);
    f.componentInstance.instalada = true;
    f.detectChanges();
    return f;
  }

  beforeEach(() => {
    enLinea.set(true);
    sync = {
      prepararDia: jasmine.createSpy().and.resolveTo(), errorAlmacen: signal(null), sinEspacio: signal(false),
      conjuntos: signal([{ nombre: 'casos', completo: true }]),
    };
    TestBed.configureTestingModule({
      imports: [PrepararDiaComponent],
      providers: [
        { provide: SyncService, useValue: sync },
        { provide: NetworkStatusService, useValue: { onlineStatus: enLinea } },
      ],
    });
  });

  it('el botón llama a prepararDia y dice listo solo con todo completo', async () => {
    const f = crear();
    f.nativeElement.querySelector('button').click();
    await f.whenStable();
    f.detectChanges();
    expect(sync.prepararDia).toHaveBeenCalledTimes(1);
    expect(f.nativeElement.textContent).toContain('Listo');
  });

  it('un conjunto incompleto o sin fuente no se presenta como listo', async () => {
    sync.conjuntos.set([{ nombre: 'casos', completo: true }, { nombre: 'vacantes', completo: false }, { nombre: 'area', completo: true, no_disponible: true }]);
    const f = crear();
    await f.componentInstance.preparar();
    expect(f.componentInstance.resultado()).toBe('Incompleto: vacantes, area.');
  });

  it('sin conjuntos no dice que descargó', async () => {
    sync.conjuntos.set([]);
    const f = crear();
    await f.componentInstance.preparar();
    expect(f.componentInstance.resultado()).toContain('No se descargó');
  });

  it('sin red queda deshabilitado y no llama', async () => {
    enLinea.set(false);
    const f = crear();
    expect(f.nativeElement.querySelector('button').disabled).toBeTrue();
    await f.componentInstance.preparar();
    expect(sync.prepararDia).not.toHaveBeenCalled();
  });

  it('si prepararDia falla lo dice y permite reintentar', async () => {
    sync.prepararDia.and.rejectWith(new Error('x'));
    const f = crear();
    await f.componentInstance.preparar();
    expect(f.componentInstance.resultado()).toContain('No se pudo');
    expect(f.componentInstance.preparando()).toBeFalse();
  });
});
