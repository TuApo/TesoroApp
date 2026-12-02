import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Observable, Subject, of, throwError } from 'rxjs';

import {
  ESPERA_CONSULTA_MS, MAXIMO_CORRIDA, TAMANO_LOTE_RESPALDO, cedulasDeMatriz, leerListaCedulas, letraColumna,
  limpiarCedulaDeLista, partirEnLotes,
} from './lista-cedulas';
import {
  AporteLote, RespuestaLote, RespuestaVerificacion, ResumenVerificacion, excelEnNavegador, filtrarFilas,
  leerFilaVerificacion, matricesExcel, nombreExcelVerificacion, resumenDeFilas, sumarResumenes,
} from './verificacion';
import { VerificadorDeudaApi } from './verificador-api';
import { VerificadorDeuda } from './verificador-deuda';

/** Una fila como la manda ms-payroll (contrato r4-motor §2). */
function filaServidor(cedula: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    cedula, nombre: `PERSONA ${cedula}`, en_tesoreria: true, activo_escritorio: true, retirado_nomina: false,
    estado_desprendible: 'LEIDO', periodo: '1–15 nov 2026', concepto: 'Nom. 01 al 15 de noviembre de 2026',
    generado_texto: '13/11/2026', fecha_subida: '2026-11-14', corte_texto: '13/11/2026 16:46', corte_origen: 'GENERACION',
    saldo_desprendible: 40400, posteriores: [], total_posteriores: 0, pendientes: 0, deuda_liquidacion_anterior: null,
    deuda: 40400, fuente: 'DESPRENDIBLE', respaldo_escritorio: false, motivo_respaldo: null, tope: 800000, cupo: 759600,
    deuda_escritorio: 40400, diferencia: 0, explicacion: 'Cuadra con el escritorio.',
    resumen: 'Saldo del desprendible 1–15 nov 2026 (generado 13/11): $40.400 = deuda $40.400 → cupo $759.600', error: null,
    ...extra,
  };
}

function resumen(total: number, extra: Partial<ResumenVerificacion> = {}): ResumenVerificacion {
  return { total, con_desprendible: total, sin_desprendible: 0, coinciden: total, difieren: 0, errores: 0, ...extra };
}

/** Respuesta del respaldo síncrono (`POST /verificar`). */
function respuesta(cedulas: readonly string[], extra: Partial<ResumenVerificacion> = {}): RespuestaVerificacion {
  return { limite: 200, filas: cedulas.map(c => filaServidor(c)), resumen: resumen(cedulas.length, extra) };
}

/** El lote del servidor (`/verificar/lotes`). */
function lote(estado: string, filas: unknown[], extra: Partial<RespuestaLote> = {}): RespuestaLote {
  return { id: 'L-1', estado, total: 3, procesadas: filas.length, desde: 0, filas, resumen: resumen(filas.length), error: null, ...extra };
}

/** `n` cédulas distintas de 10 cifras. */
function cedulas(n: number, desde = 1000000000): string[] {
  return Array.from({ length: n }, (_, i) => String(desde + i));
}

const SERVIDOR_SIN_LOTES = () => throwError(() => new HttpErrorResponse({ status: 404, statusText: 'Not Found' }));

/** Deja correr los temporizadores (la consulta del avance) hasta que se cumpla la condición. */
async function esperarHasta(condicion: () => boolean, vueltas = 300): Promise<void> {
  for (let i = 0; i < vueltas && !condicion(); i++) await new Promise(r => setTimeout(r, 0));
}

describe('verificador de deuda: lista de cédulas', () => {
  it('parte por salto de línea, coma, espacio y tabulación; quita puntos, respeta la X y no repite', () => {
    const lista = leerListaCedulas(
      'CEDULA\n1.073.696.639, 1241588015\t x5551234 ; 1073696639\r\n12-34\n12345678.0\nab12 99\n\n1073696639');
    expect(lista.validas).toEqual(['1073696639', '1241588015', 'X5551234', '12345678']);
    expect(lista.repetidas).toBe(2);
    expect(lista.invalidas).toEqual(['12-34', 'ab12', '99']);
    expect(lista.ignoradas).toBe(1);
  });

  it('limpia una cédula suelta como la guarda tesorería', () => {
    expect(limpiarCedulaDeLista(' 1.003.741.601 ')).toBe('1003741601');
    expect(limpiarCedulaDeLista(1073696639)).toBe('1073696639');
    expect(limpiarCedulaDeLista(1073696639.5)).toBeNull();
    expect(limpiarCedulaDeLista('x 555 1234')).toBe('X5551234');
    expect(limpiarCedulaDeLista('1234567-8')).toBeNull();
    expect(limpiarCedulaDeLista('')).toBeNull();
  });

  it('parte en lotes (el respaldo síncrono va de a 5; el último más corto)', () => {
    expect(TAMANO_LOTE_RESPALDO).toBe(5);
    expect(partirEnLotes(cedulas(12)).map(l => l.length)).toEqual([5, 5, 2]);
    expect(partirEnLotes(cedulas(120), 50).map(l => l.length)).toEqual([50, 50, 20]);
    expect(partirEnLotes([])).toEqual([]);
  });

  it('del Excel toma la columna con encabezado de cédula, o la primera que traiga cédulas', () => {
    const conEncabezado = cedulasDeMatriz([['Nombre', 'Cédula'], ['ANA', 1073696639], ['LUIS', '1.241.588.015'], ['', '']]);
    expect(conEncabezado.columna).toBe(1);
    expect(conEncabezado.valores).toEqual(['1073696639', '1.241.588.015']);
    const sinEncabezado = cedulasDeMatriz([['ANA', 'x'], ['LUIS', 'X5551234']]);
    expect(sinEncabezado.columna).toBe(1);
    // La «x» de la primera fila no tiene cifras: se toma como encabezado, no como cédula inválida.
    expect(sinEncabezado.valores).toEqual(['X5551234']);
    expect(cedulasDeMatriz([['nada'], ['que ver']]).columna).toBe(-1);
    expect(letraColumna(0)).toBe('A');
    expect(letraColumna(27)).toBe('AB');
  });
});

describe('verificador de deuda: resumen, filtros y Excel', () => {
  it('el resumen de la corrida suma los de cada lote; un lote caído suma sus cédulas como errores', () => {
    const aportes: AporteLote[] = [
      { cedulas: cedulas(50), filas: [], resumen: resumen(50, { coinciden: 20, difieren: 25, sin_desprendible: 5, con_desprendible: 45 }), fallo: null },
      { cedulas: cedulas(50, 2000000000), filas: [], resumen: resumen(50, { coinciden: 40, difieren: 10, errores: 0 }), fallo: null },
      { cedulas: cedulas(20, 3000000000), filas: [], resumen: null, fallo: 'Sin conexión' },
    ];
    expect(sumarResumenes(aportes)).toEqual({
      total: 120, con_desprendible: 95, sin_desprendible: 5, coinciden: 60, difieren: 35, errores: 20,
    });
  });

  it('sin resumen del servidor, el lote se cuenta con sus filas', () => {
    const filas = [
      leerFilaVerificacion(filaServidor('1')),
      leerFilaVerificacion(filaServidor('2', { diferencia: 459600, deuda_escritorio: 500000 })),
      leerFilaVerificacion(filaServidor('3', { estado_desprendible: 'SIN_DESPRENDIBLES', fuente: 'DESDE_INGRESO', saldo_desprendible: null })),
      leerFilaVerificacion(filaServidor('4', { estado_desprendible: 'ERROR', error: 'PDF ilegible' })),
    ];
    expect(resumenDeFilas(filas)).toEqual({ total: 4, con_desprendible: 2, sin_desprendible: 1, coinciden: 2, difieren: 1, errores: 1 });
  });

  it('filtro «Con diferencia»: solo las que no cuadran (unos centavos no cuentan)', () => {
    const filas = [
      leerFilaVerificacion(filaServidor('1')),
      leerFilaVerificacion(filaServidor('2', { diferencia: 459600 })),
      leerFilaVerificacion(filaServidor('3', { diferencia: -1000 })),
      leerFilaVerificacion(filaServidor('4', { diferencia: 0.3 })),
      leerFilaVerificacion(filaServidor('5', { diferencia: null, deuda_escritorio: null })),
    ];
    expect(filtrarFilas(filas, 'diferencia').map(f => f.cedula)).toEqual(['2', '3']);
    expect(filtrarFilas(filas, 'todas').length).toBe(5);
  });

  it('lee una fila de un servidor que no manda las claves nuevas sin romperse', () => {
    const f = leerFilaVerificacion({ cedula: '1073696639', deuda: 100, deuda_escritorio: 150 });
    expect(f.posteriores).toEqual([]);
    expect(f.diferencia).toBe(50);
    expect(f.respaldo_escritorio).toBeFalse();
  });

  it('el Excel del navegador trae la hoja «Verificación» y la de «Sacado después», con números', async () => {
    const filas = [leerFilaVerificacion(filaServidor('1073696639', {
      posteriores: [{ id: 101397, fecha: '2026-11-21T15:00:00Z', fecha_texto: '21/11/2026', codigo: 'MER-261121-0003',
        tipo: 'MERCADO', origen: 'WEB', valor: 230000 }],
      total_posteriores: 230000,
    }))];
    const { verificacion, posteriores } = matricesExcel(filas);
    expect(verificacion.length).toBe(2);
    expect(posteriores[1]).toEqual(['1073696639', 'PERSONA 1073696639', '21/11/2026', 'MER-261121-0003', 'Mercado', 'Web', 230000]);
    const XLSX: any = await import('xlsx');
    const libro = XLSX.read(await (await excelEnNavegador(filas)).arrayBuffer(), { type: 'array' });
    expect(libro.SheetNames).toEqual(['Verificación', 'Sacado después']);
  });

  it('el nombre del Excel lleva la fecha y la hora de Bogotá', () => {
    expect(nombreExcelVerificacion(new Date('2026-11-30T06:27:00Z'))).toBe('verificacion-deuda-20261130-0127.xlsx');
  });
});


describe('VerificadorDeuda (Tesorería › Consulta › Desprendibles › Verificar lista)', () => {
  let fixture: ComponentFixture<VerificadorDeuda>;
  let pantalla: VerificadorDeuda;
  let api: jasmine.SpyObj<VerificadorDeudaApi>;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (raiz().textContent ?? '').replace(/\s+/g, ' ');
  const pintar = async () => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };

  beforeEach(async () => {
    api = jasmine.createSpyObj<VerificadorDeudaApi>('VerificadorDeudaApi',
      ['iniciarLote', 'consultarLote', 'cancelarLote', 'excelLote', 'verificar']);
    api.cancelarLote.and.returnValue(of(lote('EN_CURSO', [])));
    await TestBed.configureTestingModule({
      imports: [VerificadorDeuda],
      providers: [provideZonelessChangeDetection(), provideNoopAnimations(), { provide: VerificadorDeudaApi, useValue: api }],
    }).compileComponents();
    fixture = TestBed.createComponent(VerificadorDeuda);
    pantalla = fixture.componentInstance;
    pantalla.esperaMs = 0;
    await pintar();
  });

  afterEach(() => fixture?.destroy());

  it('muestra el letrero «Modo prueba» y cuántas cédulas válidas e inválidas hay', async () => {
    expect(raiz().querySelector('app-tes-modo-prueba')).not.toBeNull();
    pantalla.ponerTexto('1073696639\n1241588015\n1073696639\n12-34');
    await pintar();
    expect(texto()).toContain('2 cédulas válidas');
    expect(texto()).toContain('1 repetida quitada');
    expect(raiz().querySelector('#vd-invalidas')?.textContent).toContain('12-34');
  });

  it('arranca el lote en el servidor y pregunta el avance (cada 2 s) con las filas que ya tiene hasta TERMINADO', async () => {
    expect(TestBed.createComponent(VerificadorDeuda).componentInstance.esperaMs).toBe(ESPERA_CONSULTA_MS);
    expect(ESPERA_CONSULTA_MS).toBe(2000);
    api.iniciarLote.and.returnValue(of(lote('EN_CURSO', [], { procesadas: 0, resumen: resumen(0) })));
    api.consultarLote.and.callFake((id: string, desde: number) => of(desde === 0
      ? lote('EN_CURSO', [filaServidor('1073696639'), filaServidor('1241588015', { diferencia: 459600 })],
        { procesadas: 2, resumen: resumen(2, { coinciden: 1, difieren: 1 }) })
      : lote('TERMINADO', [filaServidor('1007049730', { error: 'PDF ilegible', estado_desprendible: 'ERROR' })],
        { procesadas: 3, desde, resumen: { total: 3, con_desprendible: 2, sin_desprendible: 0, coinciden: 1, difieren: 1, errores: 1 } })));
    pantalla.ponerTexto('1073696639\n1241588015\n1007049730');
    pantalla.verificar();
    await pintar();
    expect(api.iniciarLote).toHaveBeenCalledOnceWith(['1073696639', '1241588015', '1007049730']);
    expect(pantalla.modo()).toBe('lotes');
    await esperarHasta(() => !pantalla.corriendo());
    await pintar();
    expect(api.consultarLote.calls.allArgs()).toEqual([['L-1', 0], ['L-1', 2]]);
    expect(pantalla.filas().map(f => f.cedula)).toEqual(['1073696639', '1241588015', '1007049730']);
    // El resumen es el del servidor (de todo lo procesado), no se vuelve a sumar.
    expect(pantalla.resumen()).toEqual({ total: 3, con_desprendible: 2, sin_desprendible: 0, coinciden: 1, difieren: 1, errores: 1 });
    expect(pantalla.conteos()).toEqual({ todas: 3, diferencia: 1, sin_desprendible: 0, error: 1 });
    expect(api.verificar).not.toHaveBeenCalled();
    expect(texto()).toContain('Cédulas verificadas');
  });

  it('muestra el avance «procesadas de total» mientras el lote corre', async () => {
    api.iniciarLote.and.returnValue(of(lote('EN_CURSO', [], { total: 40, procesadas: 0 })));
    api.consultarLote.and.returnValue(new Subject<RespuestaLote>().asObservable());
    pantalla.ponerTexto(cedulas(40).join('\n'));
    pantalla.verificar();
    await pintar();
    expect(texto()).toContain('Verificando en el servidor');
    expect(texto()).toContain('0 de 40 cédulas');
  });

  it('filtro «Con diferencia» deja solo las que no cuadran', async () => {
    api.iniciarLote.and.returnValue(of(lote('TERMINADO', [
      filaServidor('1073696639', { deuda_escritorio: 922700, deuda: 463100, diferencia: 459600 }),
      filaServidor('1241588015'),
      filaServidor('1007049730', { estado_desprendible: 'SIN_DESPRENDIBLES', fuente: 'DESDE_INGRESO', saldo_desprendible: null }),
    ], { resumen: { total: 3, con_desprendible: 2, sin_desprendible: 1, coinciden: 2, difieren: 1, errores: 0 } })));
    pantalla.ponerTexto('1073696639 1241588015 1007049730');
    pantalla.verificar();
    await pintar();
    expect(pantalla.conteos()).toEqual({ todas: 3, diferencia: 1, sin_desprendible: 1, error: 0 });
    raiz().querySelector<HTMLButtonElement>('#vd-filtro-diferencia')!.click();
    await pintar();
    expect(pantalla.filasVisibles().map(f => f.cedula)).toEqual(['1073696639']);
    expect(raiz().querySelector('#vd-filtro-diferencia')?.getAttribute('aria-pressed')).toBe('true');
    expect(texto()).toContain('459.600');
  });

  it('Cancelar pide cancelar el lote y cierra cuando el servidor dice CANCELADO, con lo que llegó', async () => {
    let pidioCancelar = false;
    api.iniciarLote.and.returnValue(of(lote('EN_CURSO', [], { procesadas: 0 })));
    api.cancelarLote.and.callFake(() => { pidioCancelar = true; return of(lote('EN_CURSO', [], { procesadas: 1 })); });
    api.consultarLote.and.callFake((_id: string, desde: number) => of(desde === 0
      ? lote('EN_CURSO', [filaServidor('1073696639')], { procesadas: 1 })
      : lote(pidioCancelar ? 'CANCELADO' : 'EN_CURSO', [], { procesadas: 1, desde })));
    pantalla.ponerTexto('1073696639\n1241588015\n1007049730');
    pantalla.verificar();
    await esperarHasta(() => pantalla.filas().length === 1);
    pantalla.cancelar();
    expect(api.cancelarLote).toHaveBeenCalledOnceWith('L-1');
    expect(pantalla.cancelando()).toBeTrue();
    await esperarHasta(() => !pantalla.corriendo());
    await pintar();
    expect(pantalla.cancelando()).toBeFalse();
    expect(pantalla.filas().length).toBe(1);
    expect(texto()).toContain('Verificación cancelada');
    expect(texto()).toContain('Se verificaron 1 de 3 cédulas');
  });

  it('404 LOTE_NO_EXISTE (el servidor se reinició): deja de preguntar y dice «vuelve a verificar»', async () => {
    api.iniciarLote.and.returnValue(of(lote('EN_CURSO', [])));
    api.consultarLote.and.returnValue(throwError(() => new HttpErrorResponse({
      status: 404, error: { ok: false, codigo: 'LOTE_NO_EXISTE', error: 'Ese lote ya no está.' } })));
    pantalla.ponerTexto('1073696639\n1241588015');
    pantalla.verificar();
    await esperarHasta(() => !pantalla.corriendo());
    await pintar();
    expect(api.consultarLote).toHaveBeenCalledTimes(1);
    expect(texto()).toContain('vuelve a verificar');
    expect(raiz().querySelector('#vd-reverificar')).not.toBeNull();
    expect(api.verificar).not.toHaveBeenCalled();
  });

  it('un fallo pasajero al preguntar el avance se reintenta; tras 5 seguidos ofrece «Seguir consultando»', async () => {
    api.iniciarLote.and.returnValue(of(lote('EN_CURSO', [])));
    let consultas = 0;
    api.consultarLote.and.callFake(() => {
      consultas++;
      return consultas <= 2 ? throwError(() => new HttpErrorResponse({ status: 503 })) : of(lote('TERMINADO', [filaServidor('1')]));
    });
    pantalla.ponerTexto('1073696639');
    pantalla.verificar();
    await esperarHasta(() => !pantalla.corriendo());
    expect(consultas).toBe(3);
    expect(pantalla.filas().length).toBe(1);

    api.consultarLote.calls.reset();
    api.consultarLote.and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    pantalla.verificar();
    await esperarHasta(() => !pantalla.corriendo());
    await pintar();
    expect(api.consultarLote).toHaveBeenCalledTimes(5);
    expect(pantalla.interrumpida()).toBeTrue();
    api.consultarLote.and.returnValue(of(lote('TERMINADO', [filaServidor('1')])));
    raiz().querySelector<HTMLButtonElement>('#vd-seguir')!.click();
    await esperarHasta(() => !pantalla.corriendo());
    expect(pantalla.interrumpida()).toBeFalse();
    expect(pantalla.filas().length).toBe(1);
  });

  it('servidor sin lotes (404/405): usa el POST /verificar síncrono de a 5, uno a la vez, y suma el resumen', async () => {
    api.iniciarLote.and.returnValue(throwError(() => new HttpErrorResponse({ status: 405, error: { error: 'Method Not Allowed' } })));
    const sujetos: Array<{ lote: string[]; s: Subject<RespuestaVerificacion> }> = [];
    api.verificar.and.callFake((l: readonly string[]) => {
      const s = new Subject<RespuestaVerificacion>();
      sujetos.push({ lote: [...l], s });
      return s.asObservable();
    });
    pantalla.ponerTexto(cedulas(12).join('\n'));
    pantalla.verificar();
    await pintar();
    expect(pantalla.modo()).toBe('respaldo');
    expect(sujetos.length).toBe(1);
    expect(sujetos[0].lote.length).toBe(5);
    expect(texto()).toContain('Grupo 1 de 3');
    expect(raiz().querySelector('#vd-nota-respaldo')).not.toBeNull();
    const responder = (i: number, extra: Partial<ResumenVerificacion>) => {
      sujetos[i].s.next(respuesta(sujetos[i].lote, extra));
      sujetos[i].s.complete();
    };
    responder(0, { coinciden: 3, difieren: 2 });
    expect(sujetos.length).toBe(2);
    await pintar();
    expect(texto()).toContain('5 de 12 cédulas');
    responder(1, { coinciden: 4, difieren: 1 });
    expect(sujetos[2].lote.length).toBe(2);
    responder(2, { coinciden: 1, difieren: 0, errores: 1 });
    await pintar();
    expect(api.verificar).toHaveBeenCalledTimes(3);
    expect(pantalla.corriendo()).toBeFalse();
    expect(pantalla.filas().length).toBe(12);
    expect(pantalla.resumen()).toEqual({ total: 12, con_desprendible: 12, sin_desprendible: 0, coinciden: 8, difieren: 3, errores: 1 });
  });

  it('servidor viejo (sin lotes y sin /verificar): «se activa con la próxima actualización del servidor»', async () => {
    api.iniciarLote.and.callFake(SERVIDOR_SIN_LOTES);
    api.verificar.and.callFake(SERVIDOR_SIN_LOTES);
    pantalla.ponerTexto(cedulas(12).join('\n'));
    pantalla.verificar();
    await pintar();
    expect(api.verificar).toHaveBeenCalledTimes(1);
    expect(pantalla.corriendo()).toBeFalse();
    expect(texto()).toContain('se activa con la próxima actualización del servidor');
    expect(pantalla.filas().length).toBe(0);
  });

  it('respaldo: Cancelar corta la corrida, no pide más y conserva lo que llegó', async () => {
    api.iniciarLote.and.callFake(SERVIDOR_SIN_LOTES);
    const sujetos: Subject<RespuestaVerificacion>[] = [];
    const lotes: string[][] = [];
    api.verificar.and.callFake((l: readonly string[]) => {
      const s = new Subject<RespuestaVerificacion>();
      sujetos.push(s);
      lotes.push([...l]);
      return s.asObservable();
    });
    pantalla.ponerTexto(cedulas(15).join(','));
    pantalla.verificar();
    sujetos[0].next(respuesta(lotes[0]));
    sujetos[0].complete();
    expect(sujetos.length).toBe(2);
    pantalla.cancelar();
    await pintar();
    expect(sujetos[1].observed).toBeFalse();
    expect(api.verificar).toHaveBeenCalledTimes(2);
    expect(pantalla.filas().length).toBe(5);
    expect(texto()).toContain('Se verificaron 5 de 15 cédulas');
  });

  it('respaldo: una llamada caída (sin red) deja sus cédulas «con error», sigue y se puede reintentar', async () => {
    api.iniciarLote.and.callFake(SERVIDOR_SIN_LOTES);
    let llamada = 0;
    api.verificar.and.callFake((l: readonly string[]) => {
      llamada++;
      return llamada === 1 ? throwError(() => new HttpErrorResponse({ status: 0 })) : of(respuesta(l));
    });
    pantalla.ponerTexto(cedulas(7).join('\n'));
    pantalla.verificar();
    await pintar();
    expect(api.verificar).toHaveBeenCalledTimes(2);
    expect(pantalla.conteos().error).toBe(5);
    expect(pantalla.resumen().errores).toBe(5);
    raiz().querySelector<HTMLButtonElement>('#vd-reintentar')!.click();
    await pintar();
    expect(api.verificar).toHaveBeenCalledTimes(3);
    expect(pantalla.conteos().error).toBe(0);
    expect(pantalla.filas().length).toBe(7);
    expect(pantalla.filas()[0].cedula).toBe('1000000000');
  });

  it('más de 1.000 cédulas no se verifican: hay que partir la lista', async () => {
    pantalla.ponerTexto(cedulas(MAXIMO_CORRIDA + 1).join('\n'));
    await pintar();
    expect(raiz().querySelector<HTMLButtonElement>('#vd-verificar')!.disabled).toBeTrue();
    expect(texto()).toContain('el máximo por corrida es 1.000');
    pantalla.verificar();
    expect(api.iniciarLote).not.toHaveBeenCalled();
  });

  it('«Cargar Excel» pone en el área la columna de cédulas de la primera hoja', async () => {
    spyOn(pantalla, 'leerHoja').and.resolveTo({ nombre: 'Hoja1', hojas: 2, matriz: [['CEDULA'], [1073696639], ['1241588015']] });
    const entrada = document.createElement('input');
    Object.defineProperty(entrada, 'files', { value: [new File(['x'], 'lista-natalia.xlsx')] });
    await pantalla.elegirArchivo({ target: entrada } as unknown as Event);
    await pintar();
    expect(pantalla.lista().validas).toEqual(['1073696639', '1241588015']);
    expect(texto()).toContain('Se leyeron 2 valores de «lista-natalia.xlsx» (hoja «Hoja1», columna A). Solo se lee la primera hoja.');
  });

  it('«Descargar Excel» baja el del lote del servidor', async () => {
    api.iniciarLote.and.returnValue(of(lote('TERMINADO', [filaServidor('1073696639'), filaServidor('1241588015')])));
    api.excelLote.and.returnValue(of(new Blob(['PK'])));
    const guardar = spyOn(pantalla, 'guardarArchivo');
    pantalla.ponerTexto('1073696639\n1241588015');
    pantalla.verificar();
    await pintar();
    await pantalla.descargarExcel();
    expect(api.excelLote).toHaveBeenCalledOnceWith('L-1');
    expect(guardar.calls.mostRecent().args[1]).toMatch(/^verificacion-deuda-\d{8}-\d{4}\.xlsx$/);
  });

  it('si el lote ya no está (404 LOTE_NO_EXISTE) el Excel se arma en el navegador con las filas en pantalla y lo dice', async () => {
    api.iniciarLote.and.returnValue(of(lote('TERMINADO', [filaServidor('1073696639'), filaServidor('1241588015')])));
    api.excelLote.and.returnValue(throwError(() => new HttpErrorResponse({
      status: 404, error: new Blob([JSON.stringify({ ok: false, codigo: 'LOTE_NO_EXISTE', error: 'Ese lote ya no está.' })]) })) as Observable<Blob>);
    const guardar = spyOn(pantalla, 'guardarArchivo');
    const local = spyOn(pantalla, 'armarExcelLocal').and.resolveTo(new Blob(['local']));
    pantalla.ponerTexto('1073696639\n1241588015');
    pantalla.verificar();
    await pintar();
    await pantalla.descargarExcel();
    await pintar();
    expect(local).toHaveBeenCalledTimes(1);
    expect(local.calls.mostRecent().args[0].length).toBe(2);
    expect(guardar).toHaveBeenCalledTimes(1);
    expect(texto()).toContain('El servidor ya no tiene esta verificación');
    expect(texto()).toContain('vuelve a verificar');
  });

  it('en respaldo el Excel se arma en el navegador sin pedirlo al servidor (sería una llamada lenta)', async () => {
    api.iniciarLote.and.callFake(SERVIDOR_SIN_LOTES);
    api.verificar.and.callFake((l: readonly string[]) => of(respuesta(l)));
    spyOn(pantalla, 'guardarArchivo');
    const local = spyOn(pantalla, 'armarExcelLocal').and.resolveTo(new Blob(['local']));
    pantalla.ponerTexto(cedulas(12).join('\n'));
    pantalla.verificar();
    await pantalla.descargarExcel();
    expect(api.excelLote).not.toHaveBeenCalled();
    expect(local).toHaveBeenCalledTimes(1);
  });

  it('al salir de la pantalla con un lote en curso, lo cancela en el servidor', async () => {
    api.iniciarLote.and.returnValue(of(lote('EN_CURSO', [])));
    api.consultarLote.and.returnValue(new Subject<RespuestaLote>().asObservable());
    pantalla.ponerTexto('1073696639');
    pantalla.verificar();
    fixture.destroy();
    expect(api.cancelarLote).toHaveBeenCalledOnceWith('L-1');
  });

  /** Dos filas con todo lo que trae el detalle (para las pruebas de anchos y del detalle). */
  function loteConDetalle(): RespuestaLote {
    return lote('TERMINADO', [
      filaServidor('1073696639', {
        nombre: 'PINZON CARDENAS VALENTINA ALEJANDRA', deuda_escritorio: 922700, deuda: 463100, diferencia: 459600,
        saldo_desprendible: 40400, total_posteriores: 422700, cupo: 336900,
        explicacion: 'El escritorio suma $922.700 ($459.600 más): su columna «saldos» dice $500.000 y el desprendible $40.400.',
        posteriores: [
          { id: 1, fecha_texto: '21/11/2026', codigo: 'MER-261121-0003-EJ', tipo: 'MERCADO', origen: 'ESCRITORIO', valor: 230000 },
          { id: 2, fecha_texto: '25/11/2026', codigo: 'BFE-261125-0101-EJ', tipo: 'BONO_FERIA', origen: 'FERIA', valor: 192700 },
        ],
      }),
      filaServidor('X5551234', { fuente: 'ESCRITORIO', respaldo_escritorio: true, motivo_respaldo: 'Drive no respondió: se usó la deuda del escritorio.' }),
    ], { total: 2, resumen: resumen(2, { coinciden: 1, difieren: 1 }) });
  }

  const CLAVE_VISTA = 'tabla:tesoreria-verificador-deuda:vista';
  afterEach(() => { try { localStorage.removeItem(CLAVE_VISTA); } catch { /* sin almacenamiento */ } });

  it('a la vista solo las columnas clave; el resto se despliega en el detalle de la fila (Anterior / Siguiente / Cerrar)', async () => {
    localStorage.setItem(CLAVE_VISTA, 'tabla');
    api.iniciarLote.and.returnValue(of(loteConDetalle()));
    pantalla.ponerTexto('1073696639 X5551234');
    pantalla.verificar();
    await pintar();
    const encabezados = Array.from(raiz().querySelectorAll('.te-th .te-th__titulo')).map(e => (e.textContent ?? '').trim());
    expect(encabezados).toEqual(['Cédula', 'Nombre', 'Periodo', 'Saldo del desprendible', 'Sacado después', 'Deuda calculada', 'Cupo', 'Diferencia']);
    // La explicación no está en la fila: no la alarga.
    expect(raiz().querySelector('.te-tabla')?.textContent).not.toContain('su columna «saldos»');
    expect(raiz().querySelector('#vd-detalle')).toBeNull();

    raiz().querySelector<HTMLButtonElement>('.vd-persona')!.click();
    await pintar();
    const detalle = raiz().querySelector<HTMLElement>('#vd-detalle')!;
    expect(detalle).not.toBeNull();
    const enDetalle = (detalle.textContent ?? '').replace(/\s+/g, ' ');
    for (const t of ['Generado', '13/11/2026', 'Pendientes', 'Fuente', 'Desprendible', 'Tope', '$ 800.000', 'Deuda del escritorio',
      '$ 922.700', 'su columna «saldos»', 'MER-261121-0003-EJ', 'Bono feria', 'Feria', '$ 192.700']) {
      expect(enDetalle).toContain(t);
    }
    expect(raiz().querySelector('.vd-persona')?.getAttribute('aria-expanded')).toBe('true');
    raiz().querySelector<HTMLButtonElement>('#vd-detalle-siguiente')!.click();
    await pintar();
    expect(pantalla.filaAbierta()?.cedula).toBe('X5551234');
    expect(raiz().querySelector('#vd-detalle')?.textContent).toContain('Se usó la deuda del escritorio');
    expect(raiz().querySelector<HTMLButtonElement>('#vd-detalle-siguiente')!.disabled).toBeTrue();
    raiz().querySelector<HTMLButtonElement>('#vd-detalle-anterior')!.click();
    await pintar();
    expect(pantalla.filaAbierta()?.cedula).toBe('1073696639');
    raiz().querySelector<HTMLButtonElement>('#vd-detalle-cerrar')!.click();
    await pintar();
    expect(raiz().querySelector('#vd-detalle')).toBeNull();
  });

  it('a 1366 px (hueco de 994) la tabla cabe sin desplazarse de lado', async () => {
    localStorage.setItem(CLAVE_VISTA, 'tabla');
    api.iniciarLote.and.returnValue(of(loteConDetalle()));
    const host = raiz();
    host.style.display = 'block';
    host.style.width = '994px';
    pantalla.ponerTexto('1073696639 X5551234');
    pantalla.verificar();
    await pintar();
    const contenedor = host.querySelector<HTMLElement>('.te-contenedor')!;
    expect(contenedor).not.toBeNull();
    expect(contenedor.scrollWidth).toBeLessThanOrEqual(contenedor.clientWidth + 1);
  });

  it('en 390 px la página no se desborda de lado y la tarjeta dice «Sacado después: $ 0» con su espacio', async () => {
    localStorage.setItem(CLAVE_VISTA, 'tarjetas');
    api.iniciarLote.and.returnValue(of(loteConDetalle()));
    const host = raiz();
    host.style.display = 'block';
    host.style.width = '390px';
    host.style.boxSizing = 'border-box';
    host.style.padding = '0 16px';
    pantalla.ponerTexto('1073696639 X5551234 12-34');
    pantalla.verificar();
    await pintar();
    expect(texto()).toContain('Sacado después: $ 0');
    host.querySelector<HTMLButtonElement>('.vd-persona')!.click();
    await pintar();
    expect(host.querySelector('#vd-detalle')).not.toBeNull();
    expect(host.scrollWidth).toBeLessThanOrEqual(host.clientWidth + 1);
  });

  it('el contador del filtro activo se lee: texto oscuro sobre la superficie, no blanco translúcido', async () => {
    api.iniciarLote.and.returnValue(of(loteConDetalle()));
    pantalla.ponerTexto('1073696639 X5551234');
    pantalla.verificar();
    await pintar();
    const activo = raiz().querySelector<HTMLElement>('#vd-filtro-todas .vd-cuenta')!;
    const estilo = getComputedStyle(activo);
    expect(estilo.backgroundColor).not.toBe('rgba(255, 255, 255, 0.25)');
    expect(estilo.color).not.toBe('rgb(255, 255, 255)');
  });
});
