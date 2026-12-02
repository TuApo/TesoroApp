import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';

import { DecisionesApi, DecisionesReunion as Respuesta } from './decisiones-api';
import { DecisionesReunion } from './decisiones-reunion';

function respuesta(aplicar = 'no'): Respuesta {
  return {
    consultado_en: '2026-11-24T15:00:00Z', modo_prueba: true, solo_lectura: true,
    decisiones: [
      { clave: 'D1', valor_actual: aplicar, parametros: [{ codigo: 'SALDOS_APLICAR_WEB', existe: true, valor: aplicar, editable: true, actualizado_por: null, actualizado_en: null }],
        medicion: { ultima_carga: { id: 1, estado: 'PREVISUALIZADA', origen: 'EXCEL', fecha_corte: '2026-11-20', filas: 9145, validas: 6044, sin_cambio: 4823, suben: 614, bajan: 359, personas_que_cambian: 1221 },
          cargas_aplicadas: 0, autorizaciones_por_dia: [{ dia: '2026-11-23', escritorio: 55, web: 0 }], personas_cambiadas_ultimos_7_dias: 308 },
        encender: { permitido: false, motivo: 'PARCHE_ETL_SIN_COMPROBAR', apagar_permitido: true },
        parche_etl: { carpeta: 'reuniones/20261120/parche-etl-tesoreria/', comprobable_desde_la_plataforma: false, instalado: null } },
      { clave: 'D2', valor_actual: 'SUMAR', parametros: [{ codigo: 'DEUDA_FONDO_MODO', existe: true, valor: 'SUMAR', editable: true, actualizado_por: null, actualizado_en: null }],
        medicion: { activos: 6859, activos_con_fondo: 375, con_las_dos_columnas: 317, con_el_mismo_valor: 147, deuda_baja_con_una_vez: 36323214, deuda_baja_con_no_contar: 82052445 },
        caso: { documento: '******1984', fondo_primera_columna: 200000, fondo_segunda_columna: 236000, deuda_SUMAR: 436000, deuda_UNA_VEZ: 236000, deuda_NO_CONTAR: 0 },
        medicion_cupo: { medido_en: '2026-11-23T11:40:00Z', fuente: 'x', personas_medidas: 374,
          UNA_VEZ: { cupos_que_suben: 299, total_que_sube: 33100000, promedio_que_sube: 110689, pasan_de_cero_a_tener_cupo: 11 },
          NO_CONTAR: { cupos_que_suben: 360, total_que_sube: 75600000, promedio_que_sube: 210041, pasan_de_cero_a_tener_cupo: 22 } } },
      { clave: 'D3', valor_actual: '1500000', parametros: [
          { codigo: 'PRODUCTO_ESPECIAL_TOPE', existe: true, valor: '1500000', editable: true, actualizado_por: null, actualizado_en: null },
          { codigo: 'PRODUCTO_ESPECIAL_CUOTAS_MAXIMAS', existe: true, valor: '12', editable: true, actualizado_por: null, actualizado_en: null },
          { codigo: 'PRODUCTO_ESPECIAL_DIAS_MINIMOS', existe: true, valor: '61', editable: true, actualizado_por: null, actualizado_en: null }],
        medicion: { productos_en_el_listado: 0, bonos_con_producto_especial: 0, dias_minimos: 61, activos_con_dias_minimos: { activos: 6859, con_dias_minimos: 5000, sin_fecha_legible: 0 } } },
      { clave: 'T10', valor_actual: 'AMBAS_EN_PRUEBA', parametros: [], medicion: { disponible: true, firmas: 0, en_pantalla: 0, fotos_o_escaneos: 0, libranzas: 0 } },
    ],
  };
}

describe('DecisionesReunion (Condiciones de topes › Decisiones de la reunión)', () => {
  let fixture: ComponentFixture<DecisionesReunion>;
  let api: { todas: jasmine.Spy; cambiarParametro: jasmine.Spy; cambiarProductoEspecial: jasmine.Spy; registrar: jasmine.Spy };
  const raiz = () => fixture.nativeElement as HTMLElement;
  const texto = () => (raiz().textContent ?? '').replace(/\s+/g, ' ');
  const boton = (rotulo: string) => Array.from(raiz().querySelectorAll<HTMLButtonElement>('button')).find(b => (b.textContent ?? '').includes(rotulo));

  async function crear(r: unknown) {
    api = {
      todas: jasmine.createSpy('todas').and.returnValue(r),
      cambiarParametro: jasmine.createSpy('cambiarParametro').and.returnValue(of({})),
      cambiarProductoEspecial: jasmine.createSpy('cambiarProductoEspecial').and.returnValue(of({})),
      registrar: jasmine.createSpy('registrar').and.returnValue(of({})),
    };
    await TestBed.configureTestingModule({
      imports: [DecisionesReunion],
      providers: [provideZonelessChangeDetection(), { provide: DecisionesApi, useValue: api }],
    }).compileComponents();
    fixture = TestBed.createComponent(DecisionesReunion);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  afterEach(() => fixture?.destroy());

  it('muestra D1, D2, D3 y T10 con lo medido y el letrero de modo prueba, sin cambiar nada al abrir', async () => {
    await crear(of(respuesta()));
    const t = texto();
    expect(t).toContain('Modo prueba');
    expect(t).toContain('«Aplicar saldos» desde la web');
    expect(t).toContain('Hoy: apagado');
    expect(t).toContain('1.221 personas');
    expect(t).toContain('Fondo de empleados en la deuda del cupo');
    expect(t).toContain('299 personas suben de cupo');
    expect(t).toContain('Producto especial: tope, cuotas y días');
    expect(t).toContain('Libranza firmada');
    expect(api.cambiarParametro).not.toHaveBeenCalled();
    expect(api.cambiarProductoEspecial).not.toHaveBeenCalled();
  });

  it('D1: encender está bloqueado (parche del ETL) y lo explica; no hay forma de encenderlo desde aquí', async () => {
    await crear(of(respuesta('no')));
    const b = boton('Encender');
    expect(b?.disabled).toBeTrue();
    expect(texto()).toContain('Por qué no se enciende desde esta pantalla');
    expect(texto()).toContain('parche');
    b?.click();
    expect(fixture.componentInstance.pendiente()).toBeNull();
  });

  it('D1: si alguien lo encendió, sí se puede apagar, con motivo', async () => {
    await crear(of(respuesta('si')));
    boton('Apagar')!.click();
    fixture.detectChanges();
    fixture.componentInstance.motivo.set('Se apaga hasta instalar el parche');
    await fixture.componentInstance.confirmar();
    expect(api.cambiarParametro).toHaveBeenCalledOnceWith('SALDOS_APLICAR_WEB', 'no', jasmine.stringContaining('Decisión D1'));
  });

  it('D2: elegir una opción pide confirmar con motivo y usa el endpoint de parámetros de siempre', async () => {
    await crear(of(respuesta()));
    fixture.componentInstance.pedirModoFondo('UNA_VEZ');
    fixture.detectChanges();
    expect(texto()).toContain('¿Confirmas el cambio de D2?');
    await fixture.componentInstance.confirmar();
    expect(api.cambiarParametro).not.toHaveBeenCalled();           // sin motivo no se guarda
    fixture.componentInstance.motivo.set('Lo decidió gerencia en la reunión');
    await fixture.componentInstance.confirmar();
    expect(api.cambiarParametro).toHaveBeenCalledOnceWith('DEUDA_FONDO_MODO', 'UNA_VEZ', jasmine.stringContaining('Lo decidió gerencia'));
    expect(api.registrar).toHaveBeenCalledOnceWith(jasmine.objectContaining({ clave: 'D2' }));
  });

  it('D3: valida y manda solo lo que cambia, por el endpoint de productos especiales', async () => {
    await crear(of(respuesta()));
    const c = fixture.componentInstance;
    c.propuestaTope.set('1.234.567');
    expect(c.cambiosD3().errores.length).toBe(1);
    c.propuestaTope.set('1.200.000');
    c.propuestaCuotas.set('12');
    expect(c.cambiosD3().cambio).toEqual({ tope: 1200000 });
    c.pedirCambioD3();
    await c.confirmar();
    expect(api.cambiarProductoEspecial).toHaveBeenCalledOnceWith({ tope: 1200000 });
  });

  it('sin permiso (403) dice que es solo para quien decide', async () => {
    await crear(throwError(() => new HttpErrorResponse({ status: 403, error: {} })));
    expect(texto()).toContain('Solo para quien decide');
  });
});
