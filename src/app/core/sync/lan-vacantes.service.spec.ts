import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LanVacantesService, consumoDeOperacion } from './lan-vacantes.service';
import { SyncService } from './sync.service';

const op = (c: object) => ({ op_id: 'o1', tipo: 'hr.remision', capturado_en: '2026-11-02T09:15:00-05:00', estado: 'PENDIENTE', ...c }) as any;

describe('LanVacantesService', () => {
  const previo = (window as any).electron;
  let llamadas: unknown[][];
  let operaciones: ReturnType<typeof signal<any[]>>;
  let token: string | null;

  beforeEach(() => {
    token = localStorage.getItem('token');
    localStorage.setItem('token', 'x.e30.y');
    llamadas = [];
    operaciones = signal<any[]>([]);
    (window as any).electron = {
      version: { get: async () => '1.0.0' },
      ipcRenderer: {
        on: () => () => undefined,
        invoke: async (canal: string, metodo: string, ...args: unknown[]) => {
          llamadas.push([canal, metodo, ...args]);
          return metodo === 'estado' ? { activo: false, provisional: true } : null;
        },
      },
    };
    spyOn(window, 'fetch').and.rejectWith(new TypeError('Sin red'));
    TestBed.configureTestingModule({
      providers: [{ provide: SyncService, useValue: { iniciar: async () => undefined, operaciones } }],
    });
  });
  afterEach(() => {
    (window as any).electron = previo;
    if (token === null) localStorage.removeItem('token'); else localStorage.setItem('token', token);
  });

  it('solo cuenta como consumo la remisión o el consumo con vacante y oficina', () => {
    const payload = { publicacion: '101', oficina: 'BOSA', vacante_detalle_cargo: 'Operario' };
    expect(consumoDeOperacion(op({ payload }))).toEqual(jasmine.objectContaining({
      op_uuid: 'o1', publicacion_id: 101, detalle_cargo: 'Operario', oficina: 'BOSA', delta: 1,
    }));
    expect(consumoDeOperacion(op({ tipo: 'hr.contratar', payload }))).toBeNull();
    expect(consumoDeOperacion(op({ payload: { oficina: 'BOSA' } }))).toBeNull();
    expect(consumoDeOperacion(op({ payload: { publicacion: '101' } }))).toBeNull();
  });

  it('sin red no falla y conserva el error del roster; anuncia lo capturado y el acuse va aparte', async () => {
    const s = TestBed.inject(LanVacantesService);
    operaciones.set([op({ payload: { publicacion: 5, oficina: 'BOSA' } })]);
    await s.iniciar();
    expect(s.errorRoster()).toContain('Sin red');
    expect(llamadas.filter(l => l[1] === 'configurar').length).toBe(0);
    expect(llamadas.filter(l => l[1] === 'registrarConsumo').length).toBe(1);
    expect(llamadas.filter(l => l[1] === 'confirmarServidor').length).toBe(0);
    expect(llamadas.every(l => l[0] === 'lan:llamar')).toBeTrue();

    operaciones.set([op({ estado: 'PENDIENTE_VALIDACION', payload: { publicacion: 5, oficina: 'BOSA' } })]);
    TestBed.flushEffects();
    await new Promise(r => setTimeout(r));
    expect(llamadas.filter(l => l[1] === 'confirmarServidor').length).toBe(0);

    operaciones.set([op({ estado: 'CONFIRMADA', respuesta: { datos: { sobrecupo: true } }, payload: { publicacion: 5, oficina: 'BOSA' } })]);
    TestBed.flushEffects();
    await new Promise(r => setTimeout(r));
    expect(llamadas.find(l => l[1] === 'confirmarServidor')).toEqual(['lan:llamar', 'confirmarServidor', 'o1', { sobrecupo: true }]);
  });
});
