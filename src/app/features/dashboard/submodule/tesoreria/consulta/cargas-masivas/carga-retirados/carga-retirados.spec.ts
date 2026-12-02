import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';

import { environment } from '@/environments/environment';
import type { FilaRevisionRetiro, RevisionRetiros } from '../../servicios/retiros-api';
import { CargaRetirados } from './carga-retirados';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/activos/retiros`;
const MOTIVO = 'Retiros de la primera quincena de noviembre';

function fila(parcial: Partial<FilaRevisionRetiro> & { fila: number; cedula: string }): FilaRevisionRetiro {
  return {
    documentos: [parcial.cedula], nombre: null, temporal: 'APOYO LABORAL TS', fecha_retiro: '2026-11-15', observacion: null,
    estado_actual: 'ACTIVO', fuente_estado: 'NOMINA', ultimo_retiro: null, ultimo_ingreso: '2026-03-02', deuda_total: 0,
    resultado: 'RETIRAR', mensaje: null, ...parcial,
  };
}

function revisionDeEjemplo(huella = 'h-1'): RevisionRetiros {
  return {
    huella,
    filas: [
      fila({ fila: 2, cedula: '1099999001', nombre: 'PEREZ JUAN', deuda_total: 150000 }),
      fila({ fila: 3, cedula: '1099999002', nombre: 'GOMEZ ANA', estado_actual: 'RETIRADO', resultado: 'YA_RETIRADO', ultimo_retiro: '2026-10-31' }),
    ],
    resumen: { filas: 2, retirar: 1, ya_retirado: 1, no_existe: 0, invalidas: 0, ingreso_posterior: 0, con_deuda: 1, deuda_total: 150000 },
  };
}

describe('CargaRetirados (plantilla de retirados → revisar → confirmar)', () => {
  let fixture: ComponentFixture<CargaRetirados>;
  let pantalla: CargaRetirados;
  let http: HttpTestingController;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (raiz().textContent ?? '').replace(/\s+/g, ' ');
  const boton = (id: string): HTMLButtonElement => raiz().querySelector(`#${id}`) as HTMLButtonElement;
  const listarCargas = (items: unknown[] = [], estado = 200): void => {
    const req = http.expectOne(r => r.url === `${BASE}/cargas`);
    if (estado === 200) req.flush({ items, total: items.length, pagina: 0, por_pagina: 25 });
    else req.flush({ codigo: null, mensaje: 'x' }, { status: estado, statusText: 'Error' });
    fixture.detectChanges();
  };

  /** Simula elegir un Excel: la lectura de la hoja se reemplaza por la matriz dada. */
  const subirHoja = async (matriz: unknown[][]): Promise<void> => {
    spyOn(pantalla, 'leerHoja').and.resolveTo({ nombre: 'Retirados', hojas: 1, matriz, primeraFila: 1, fecha1904: false });
    await pantalla.elegirArchivo({ target: { files: [new File(['x'], 'retirados.xlsx')], value: '' } } as unknown as Event);
    fixture.detectChanges();
  };

  const revisar = (respuesta: RevisionRetiros = revisionDeEjemplo()): TestRequest => {
    boton('cr-revisar').click();
    fixture.detectChanges();
    const req = http.expectOne(`${BASE}/simular`);
    req.flush(respuesta);
    fixture.detectChanges();
    return req;
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [CargaRetirados],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideRouter([])],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(CargaRetirados);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    http.verify();
    fixture.destroy();
  });

  it('al nacer pide las cargas anteriores; con 403 muestra «solo administra» en lugar del contenido', () => {
    listarCargas([], 403);
    expect(raiz().querySelector('app-tes-solo-administra')).not.toBeNull();
    expect(texto()).toContain('no tiene permiso para cargar retirados');
    expect(boton('cr-revisar')).toBeNull();
  });

  it('avisa qué pasa al cargar y que el escritorio no ve estos retiros', () => {
    listarCargas();
    expect(texto()).toContain('quedan RETIRADAS en la web y en la Tienda');
    expect(texto()).toContain('El programa de escritorio no ve estos retiros');
    expect(boton('cr-revisar').disabled).toBeTrue();
  });

  it('revisa solo las cédulas que se entienden y muestra cuánto quedaron debiendo', async () => {
    listarCargas();
    await subirHoja([
      ['CEDULA', 'FECHA_RETIRO', 'OBSERVACION'],
      [1099999001, 46341, 'Renuncia'],
      ['1099999002', '15/11/2026', ''],
      ['1.234.567', 46341, ''],
    ]);
    expect(texto()).toContain('2 filas listas para revisar');
    expect(texto()).toContain('1 fila no se envía');

    const req = revisar();
    expect(req.request.body).toEqual({
      filas: [
        { fila: 2, cedula: '1099999001', fecha_retiro: '2026-11-15', observacion: 'Renuncia' },
        { fila: 3, cedula: '1099999002', fecha_retiro: '15/11/2026', observacion: null },
      ],
    });
    expect(texto()).toContain('De las que se retiran, 1 debe $ 150.000 en total.');
    // La fila que no viajó también se ve, con su motivo.
    expect(pantalla.filasRevision().map(f => f.fila)).toEqual([2, 3, 4]);
    expect(pantalla.filasRevision()[2].resultado).toBe('CEDULA_INVALIDA');
    expect(pantalla.invalidas()).toBe(1);
    // Sin motivo no se carga.
    expect(boton('cr-confirmar').disabled).toBeTrue();
  });

  it('cambiar el motivo o la lista después de revisar obliga a revisar de nuevo; luego carga lo revisado con su huella y clave', async () => {
    listarCargas();
    await subirHoja([['CEDULA', 'FECHA_RETIRO'], [1099999001, 46341], [1099999002, 46341]]);
    revisar();
    pantalla.ponerMotivo(MOTIVO);
    fixture.detectChanges();
    expect(pantalla.desactualizada()).toBeTrue();
    expect(raiz().querySelector('#cr-desactualizada')).not.toBeNull();
    expect(boton('cr-confirmar').disabled).toBeTrue();

    revisar(revisionDeEjemplo('h-2'));
    expect(pantalla.desactualizada()).toBeFalse();
    expect(boton('cr-confirmar').disabled).toBeFalse();

    boton('cr-confirmar').click();
    fixture.detectChanges();
    expect(boton('cr-confirmar').disabled).toBeTrue();
    const aplicar = http.expectOne(`${BASE}/aplicar`);
    expect(aplicar.request.body.filas.length).toBe(2);
    expect(aplicar.request.body.motivo).toBe(MOTIVO);
    expect(aplicar.request.body.huella).toBe('h-2');
    expect(typeof aplicar.request.body.clave_idempotencia).toBe('string');
    aplicar.flush({ carga_id: 'RET-20261120-0001', aplicadas: 1, resumen: revisionDeEjemplo().resumen, refresco: 'EN_CURSO' });
    await fixture.whenStable();
    fixture.detectChanges();
    listarCargas([{ carga_id: 'RET-20261120-0001', en: '2026-11-20T15:00:00Z', por: 'nathalia', motivo: MOTIVO, filas: 1, vigentes: 1, anulada: false }]);
    expect(texto()).toContain('Se cargó 1 retiro (carga RET-20261120-0001)');
    expect(texto()).toContain('En menos de un minuto se ven en Retirados con saldo');
    const enlace = raiz().querySelector('a[href="/dashboard/tesoreria/consulta/retirados-con-saldo"]');
    expect(enlace).not.toBeNull();
    // La lista y el motivo quedan limpios: no se puede cargar dos veces lo mismo.
    expect(pantalla.revision()).toBeNull();
    expect(pantalla.motivo()).toBe('');
  });

  it('sin respuesta clara, reintentar manda la MISMA clave de idempotencia', async () => {
    listarCargas();
    await subirHoja([['CEDULA', 'FECHA_RETIRO'], [1099999001, 46341]]);
    pantalla.ponerMotivo(MOTIVO);
    revisar();

    boton('cr-confirmar').click();
    const primero = http.expectOne(`${BASE}/aplicar`);
    const clave = primero.request.body.clave_idempotencia;
    primero.flush('', { status: 504, statusText: 'Gateway Timeout' });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(texto()).toContain('No se sabe si se cargaron los retiros');

    boton('cr-reintentar').click();
    const segundo = http.expectOne(`${BASE}/aplicar`);
    expect(segundo.request.body.clave_idempotencia).toBe(clave);
    segundo.flush({ carga_id: 'RET-1', aplicadas: 1, resumen: revisionDeEjemplo().resumen, refresco: 'PROGRAMADO', repetida: true });
    await fixture.whenStable();
    fixture.detectChanges();
    listarCargas();
    expect(texto()).toContain('no se cargó dos veces');
  });

  it('409 CAMBIO_DESDE_LA_REVISION pide revisar de nuevo y no deja confirmar', async () => {
    listarCargas();
    await subirHoja([['CEDULA', 'FECHA_RETIRO'], [1099999001, 46341]]);
    pantalla.ponerMotivo(MOTIVO);
    revisar();
    boton('cr-confirmar').click();
    http.expectOne(`${BASE}/aplicar`).flush(
      { codigo: 'CAMBIO_DESDE_LA_REVISION', mensaje: 'Algo cambió desde la revisión.' }, { status: 409, statusText: 'Conflict' });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(texto()).toContain('Algo cambió desde que revisaste');
    expect(raiz().querySelector('#cr-desactualizada')).not.toBeNull();
    expect(boton('cr-confirmar').disabled).toBeTrue();
  });

  it('anular una carga pide el motivo, la anula y vuelve a traer la lista', async () => {
    listarCargas([{ carga_id: 'RET-7', en: '2026-11-19T15:00:00Z', por: 'heidy', motivo: 'Retiros de prueba de octubre', filas: 3, vigentes: 3, anulada: false }]);
    pantalla.pedirAnular({ carga_id: 'RET-7', filas: 3, anulada: false }, 'lista');
    fixture.detectChanges();
    expect(boton('cr-si-anular').disabled).toBeTrue();
    pantalla.motivoAnular.set('Se subió el archivo equivocado');
    fixture.detectChanges();
    boton('cr-si-anular').click();
    const req = http.expectOne(`${BASE}/cargas/RET-7/anular`);
    expect(req.request.body).toEqual({ motivo: 'Se subió el archivo equivocado' });
    req.flush({ carga_id: 'RET-7', anuladas: 3, refresco: 'EN_CURSO' });
    await fixture.whenStable();
    fixture.detectChanges();
    listarCargas([{ carga_id: 'RET-7', en: '2026-11-19T15:00:00Z', por: 'heidy', motivo: 'x', filas: 3, vigentes: 0, anulada: true }]);
    expect(texto()).toContain('Se anuló la carga RET-7: 3 retiros dejaron de valer');
    expect(pantalla.porAnular()).toBeNull();
  });
});
