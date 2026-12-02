import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Observable, of, throwError } from 'rxjs';

import { UtilityServiceService } from '@/app/shared/services/utilityService/utility-service.service';
import { PaymentsService } from '../../../payments/services/payments.service';
import { ConsultaDesprendibles } from '../desprendibles/desprendibles';
import { VerificadorDeudaApi } from '../desprendibles/verificador/verificador-api';
import { SaldosApi } from '../servicios/saldos-api';
import { RetiradosApi, TotalesDeDesprendibles } from './retirados-api';
import {
  CargaTotalesDesprendibles, chipTotal, conTotales, estadoDeError, mapaDeTotales, notaTotales, pesosConSigno, textoTotal, valorTotal,
} from './totales-desprendibles';

/** R4-T11 (reunión 27-nov, modo prueba): «Total a pagar» en Consulta › Desprendibles. */

const espera = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

function respuesta(pendientes: number, estado39: string, total39: number | null): TotalesDeDesprendibles {
  return {
    cedula: '1003595136', modo_prueba: true, recientes: 6, pendientes,
    desprendibles: [
      { id: 40, concepto: 'Ret. 01 al 15 de Noviembre de 2026', fecha_subida: '2026-11-20', es_liquidacion: true,
        total_a_pagar: -658874, estado: 'LEIDO', enlace: 'https://drive.google.com/file/d/a/view' },
      { id: 39, concepto: '2a Oct 2026', fecha_subida: '2026-11-05', es_liquidacion: false,
        total_a_pagar: total39, estado: estado39, enlace: 'https://drive.google.com/file/d/b/view' },
    ],
  };
}

describe('Totales de desprendibles (R4-T11)', () => {
  it('formatea con signo y elige el chip: negativo en rojo, positivo como texto, estados sin número', () => {
    expect(pesosConSigno(-658874)).toBe('− $ 658.874');
    expect(pesosConSigno(1265400)).toBe('$ 1.265.400');
    expect(pesosConSigno(null)).toBe('—');
    expect(chipTotal({ total_a_pagar: -658874, estado_total: 'LEIDO' }, 'listo')).toEqual(jasmine.objectContaining({ texto: '− $ 658.874', tono: 'danger' }));
    expect(chipTotal({ total_a_pagar: 1265400, estado_total: 'LEIDO' }, 'listo')).toBeNull();
    expect(textoTotal({ total_a_pagar: 1265400 })).toBe('$ 1.265.400');
    expect(chipTotal({ total_a_pagar: null, estado_total: 'LEYENDO' }, 'listo')?.texto).toBe('Leyendo…');
    expect(chipTotal({}, 'cargando')?.texto).toBe('Leyendo…');
    expect(chipTotal({}, 'listo')).toBeNull();
    expect(textoTotal({})).toBe('—');
    expect(chipTotal({ total_a_pagar: null, estado_total: 'SIN_TOTAL' }, 'listo')?.texto).toBe('Sin total');
    expect(chipTotal({ total_a_pagar: null, estado_total: 'NO_DISPONIBLE' }, 'listo')?.texto).toBe('No disponible');
    expect(valorTotal({ total_a_pagar: -5 })).toBe(-5);
    expect(valorTotal({})).toBe('');
  });

  it('mezcla por id de fila y, en la última vuelta, lo que sigue leyéndose pasa a «No disponible»', () => {
    const m = mapaDeTotales(respuesta(1, 'LEYENDO', null));
    expect(m.get(40)?.total_a_pagar).toBe(-658874);
    expect(mapaDeTotales(respuesta(1, 'LEYENDO', null), true).get(39)?.estado).toBe('NO_DISPONIBLE');
    const filas = [{ id: 40, x: 'a' }, { id: 7, x: 'b' }, { id: null, x: 'c' }];
    const out = conTotales(filas, m);
    expect(out[0]).toEqual(jasmine.objectContaining({ id: 40, total_a_pagar: -658874, estado_total: 'LEIDO' }));
    expect(out[1]).toBe(filas[1]);
    expect(conTotales(filas, new Map())).toBe(filas);
  });

  it('degrada sin tumbar la pantalla: 404 = sin servicio, 403 = sin permiso', () => {
    expect(estadoDeError(new HttpErrorResponse({ status: 404 }))).toBe('sin_servicio');
    expect(estadoDeError(new HttpErrorResponse({ status: 501 }))).toBe('sin_servicio');
    expect(estadoDeError(new HttpErrorResponse({ status: 403 }))).toBe('sin_permiso');
    expect(estadoDeError(new HttpErrorResponse({ status: 0 }))).toBe('error');
    expect(notaTotales('sin_servicio', 6)).toContain('aún no está disponible');
    expect(notaTotales('listo', 6)).toContain('6 desprendibles más recientes');
    expect(notaTotales(null, 6)).toBeNull();
  });

  it('vuelve a preguntar mientras haya pendientes y para al terminar', async () => {
    const respuestas = [respuesta(1, 'LEYENDO', null), respuesta(0, 'LEIDO', 1265400)];
    const api = { totalesDesprendibles: jasmine.createSpy('totales').and.callFake(() => of(respuestas.shift() ?? respuesta(0, 'LEIDO', 1265400))) };
    const carga = new CargaTotalesDesprendibles(api, undefined, 5, 12);
    carga.cargar('1003595136');
    expect(carga.estado()).toBe('listo');
    expect(carga.totales().get(39)?.estado).toBe('LEYENDO');
    await espera(40);
    expect(api.totalesDesprendibles).toHaveBeenCalledTimes(2);
    expect(carga.totales().get(39)?.total_a_pagar).toBe(1265400);
    await espera(30);
    expect(api.totalesDesprendibles).toHaveBeenCalledTimes(2);
  });

  it('se rinde tras las vueltas acotadas y limpiar corta lo pendiente', async () => {
    const api = { totalesDesprendibles: jasmine.createSpy('totales').and.callFake(() => of(respuesta(1, 'LEYENDO', null))) };
    const carga = new CargaTotalesDesprendibles(api, undefined, 2, 3);
    carga.cargar('1003595136');
    await espera(60);
    expect(api.totalesDesprendibles).toHaveBeenCalledTimes(3);
    expect(carga.totales().get(39)?.estado).toBe('NO_DISPONIBLE');

    api.totalesDesprendibles.calls.reset();
    carga.cargar('1003595136');
    carga.limpiar();
    await espera(30);
    expect(api.totalesDesprendibles).toHaveBeenCalledTimes(1);
    expect(carga.totales().size).toBe(0);
    expect(carga.estado()).toBeNull();
  });

  it('un error en la primera petición deja la columna en «—» con la nota', () => {
    const api = { totalesDesprendibles: () => throwError(() => new HttpErrorResponse({ status: 404 })) as Observable<TotalesDeDesprendibles> };
    const carga = new CargaTotalesDesprendibles(api);
    carga.cargar('1');
    expect(carga.estado()).toBe('sin_servicio');
    expect(carga.totales().size).toBe(0);
  });
});

describe('Consulta › Desprendibles con «Total a pagar» (R4-T11)', () => {
  const FILAS = [
    { id: 40, no: '1', cedula: '1003595136', nombre: 'PRUEBA RETIRADA', ingreso: '01/09/2026', retiro: '15/11/2026', finca: 'FINCA',
      telefono: '-', concepto: 'Ret. 01 al 15 de Noviembre de 2026', desprendibles: 'https://drive.google.com/file/d/a/view',
      certificaciones: '-', cartas_retiro: '-', carta_cesantias: '-', entrevista_retiro: '-', correo: '-', confirmacion_envio: 'OK' },
    { id: 39, no: '2', cedula: '1003595136', nombre: 'PRUEBA RETIRADA', ingreso: '01/09/2026', retiro: '-', finca: 'FINCA',
      telefono: '-', concepto: '2a Oct 2026', desprendibles: 'https://drive.google.com/file/d/b/view',
      certificaciones: '-', cartas_retiro: '-', carta_cesantias: '-', entrevista_retiro: '-', correo: '-', confirmacion_envio: 'OK' },
  ];

  async function montar(api: Pick<RetiradosApi, 'totalesDesprendibles'>) {
    const pagos = jasmine.createSpyObj<PaymentsService>('PaymentsService', ['buscarDesprendibles', 'historialPersonaConDocumentos', 'descargarDocumento']);
    pagos.buscarDesprendibles.and.returnValue(of(FILAS));
    pagos.historialPersonaConDocumentos.and.returnValue(of({ content: [] }));
    const no = () => throwError(() => new HttpErrorResponse({ status: 404 }));
    await TestBed.configureTestingModule({
      imports: [ConsultaDesprendibles],
      providers: [
        provideZonelessChangeDetection(), provideNoopAnimations(),
        { provide: PaymentsService, useValue: pagos },
        { provide: RetiradosApi, useValue: api },
        { provide: SaldosApi, useValue: { ultimoDesprendible: () => of({
          cedula: '', estado: 'SIN_DESPRENDIBLES', mensaje: 'Sin desprendibles', tesoreria: null, desprendible: null,
          comparacion: null, recientes: [] }) } },
        { provide: UtilityServiceService, useValue: { getUser: async () => ({ correo_electronico: 'cajera@tuapo.co' }) } },
        { provide: HttpClient, useValue: { get: no, post: no, put: no, patch: no, delete: no, request: no } },
        { provide: VerificadorDeudaApi, useValue: jasmine.createSpyObj('VerificadorDeudaApi', ['iniciarLote', 'consultarLote', 'cancelarLote', 'excelLote', 'verificar']) },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ConsultaDesprendibles);
    const pintar = async () => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };
    await pintar();
    fixture.componentInstance.cedula.set('1003595136');
    fixture.componentInstance.buscar();
    await pintar();
    return { fixture, texto: () => ((fixture.nativeElement as HTMLElement).textContent ?? '').replace(/\s+/g, ' ') };
  }

  afterEach(() => TestBed.resetTestingModule());

  it('pinta el total del PDF junto a cada desprendible, con el letrero de modo prueba', async () => {
    const api = { totalesDesprendibles: jasmine.createSpy('totales').and.returnValue(of(respuesta(0, 'LEIDO', 1265400))) };
    const { fixture, texto } = await montar(api);
    expect(api.totalesDesprendibles).toHaveBeenCalledOnceWith('1003595136');
    expect(texto()).toContain('Total a pagar');
    expect(texto()).toContain('− $ 658.874');
    expect(texto()).toContain('$ 1.265.400');
    expect(texto()).toContain('Modo prueba');
    const chip = (fixture.nativeElement as HTMLElement).querySelector('.te-chip[data-tono="danger"]');
    expect(chip?.textContent).toContain('658.874');
    fixture.destroy();
  });

  it('sin el endpoint en el servidor, la tabla sale igual y la columna queda en «—»', async () => {
    const api = { totalesDesprendibles: () => throwError(() => new HttpErrorResponse({ status: 404 })) as Observable<TotalesDeDesprendibles> };
    const { fixture, texto } = await montar(api);
    expect(texto()).toContain('PRUEBA RETIRADA');
    expect(texto()).toContain('aún no está disponible');
    expect(texto()).not.toContain('658.874');
    fixture.destroy();
  });
});
