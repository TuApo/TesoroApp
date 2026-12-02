import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';

import { PersonaTesoreriaItem, TesoreriaService } from '../../../../treasury/service/teroreria/tesoreria.service';
import { PLANTILLA_ESTADOS } from '../../../compartido/plantillas/catalogo';
import { generarLibro } from '../../../compartido/plantillas/plantilla-excel';
import { ActualizarEstados, HojaDelArchivo } from './actualizar-estados';
import { cedulasDeHoja, leerCedula, otraForma } from './cedulas-de-hoja';

describe('leerCedula (estricta: nunca junta dígitos de otra cosa)', () => {
  it('acepta un entero de Excel, un texto de cifras y X + cifras', () => {
    expect(leerCedula(1099999001)).toEqual({ cedula: '1099999001', problema: null });
    expect(leerCedula(' 1099999001 ')).toEqual({ cedula: '1099999001', problema: null });
    expect(leerCedula('x55').cedula).toBe('X55');
  });

  it('lee bien el «.0» que deja Excel al guardar un número como texto (antes salía 123456780)', () => {
    expect(leerCedula('12345678.0').cedula).toBe('12345678');
    expect(leerCedula('12345678.000').cedula).toBe('12345678');
  });

  it('rechaza lo que antes se convertía en la cédula de OTRA persona', () => {
    for (const valor of ['AB123456', '1234567-8', '1.005.851.505', '1,005,851,505', '12345678.5', 'CC 1099', '10 99', 'X12A', '12e3']) {
      const leida = leerCedula(valor);
      expect(leida.cedula).withContext(valor).toBeNull();
      expect(leida.problema).withContext(valor).toContain('no se entiende como cédula');
    }
    expect(leerCedula(12345678.5).cedula).toBeNull();
    expect(leerCedula(12345678.5).problema).toContain('decimales');
    expect(leerCedula(1e20).cedula).toBeNull();
  });

  it('una celda vacía no es ni cédula ni error', () => {
    expect(leerCedula('')).toEqual({ cedula: null, problema: null });
    expect(leerCedula(null)).toEqual({ cedula: null, problema: null });
  });

  it('otraForma pone o quita la X', () => {
    expect(otraForma('X55')).toBe('55');
    expect(otraForma('55')).toBe('X55');
  });
});

describe('cedulasDeHoja (columna y filas de la plantilla)', () => {
  it('con «CEDULA JEFE» antes de «CEDULA» usa la exacta, no la primera que contenga la palabra', () => {
    const hoja = cedulasDeHoja([['CEDULA JEFE', 'Cédula'], ['111', '1099999001']]);
    expect(hoja.columna).toBe('Cédula');
    expect(hoja.filas.map(f => f.cedula)).toEqual(['1099999001']);
  });

  it('si hay varias columnas posibles y ninguna exacta, no adivina', () => {
    const hoja = cedulasDeHoja([['CEDULA JEFE', 'CEDULA EMPLEADO'], ['1', '2']]);
    expect(hoja.problema).toContain('varias columnas');
    expect(hoja.problema).toContain('«CEDULA JEFE»');
    expect(cedulasDeHoja([['CEDULA', 'NUMERO DE DOCUMENTO'], ['1', '2']]).problema).toContain('varias columnas');
  });

  it('busca los títulos en las primeras filas y numera las filas como Excel; marca errores y repetidas', () => {
    const hoja = cedulasDeHoja([
      ['Retirados de noviembre'], ['Nombre', 'CEDULA'], ['ANA', 1099999001], ['LUIS', 'AB123456'], ['', ''], ['ANA OTRA VEZ', '1099999001.0'],
    ]);
    expect(hoja.problema).toBeNull();
    expect(hoja.filas).toEqual([
      { fila: 3, original: '1099999001', cedula: '1099999001', problema: null, repetidaDe: null },
      { fila: 4, original: 'AB123456', cedula: null, problema: jasmine.stringContaining('no se entiende'), repetidaDe: null },
      { fila: 6, original: '1099999001.0', cedula: '1099999001', problema: null, repetidaDe: 3 },
    ]);
  });

  it('explica por qué no se puede usar un archivo', () => {
    expect(cedulasDeHoja([]).problema).toContain('vacío');
    expect(cedulasDeHoja([['DIRECCION'], ['1']]).problema).toContain('No se encontró la columna CEDULA');
    expect(cedulasDeHoja([['CEDULA'], ['']]).problema).toContain('ninguna fila con datos');
  });
});

describe('ActualizarEstados (inactivar por lista, viendo antes a quién)', () => {
  let fixture: ComponentFixture<ActualizarEstados>;
  let pantalla: ActualizarEstados;
  let tesoreria: { traerDatosbasePorDocumento: jasmine.Spy; actualizarParcial: jasmine.Spy };
  /** Las personas que «existen» en tesorería, por documento exacto. */
  let base: Record<string, PersonaTesoreriaItem>;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (raiz().textContent ?? '').replace(/\s+/g, ' ');
  const persona = (numero_documento: string, nombre: string, activo = true): PersonaTesoreriaItem =>
    ({ numero_documento, nombre, activo, temporal: 'APOYO LABORAL' } as PersonaTesoreriaItem);
  const estados = () => pantalla.filas().map(f => `${f.fila}:${f.estado}`);

  const subir = async (filas: unknown[][], hojas = 1) => {
    spyOn(pantalla, 'leerHoja').and.resolveTo({ nombre: 'Hoja1', hojas, filas } as HojaDelArchivo);
    await pantalla.elegirArchivo({ target: { files: [new File(['PK'], 'retirados.xlsx')], value: 'x' } } as unknown as Event);
    fixture.detectChanges();
  };

  beforeEach(() => {
    base = {
      '1099999001': persona('1099999001', 'ANA MARIA PEREZ'),
      '1099999002': persona('1099999002', 'LUIS ROJAS'),
      '12345678': persona('12345678', 'JOSE GARZON'),
      '123456780': persona('123456780', 'OTRA PERSONA QUE NO ES'),
      '123456': persona('123456', 'OTRA PERSONA MAS'),
      'X55': persona('X55', 'EXTRANJERA CON X'),
      '77': persona('77', 'FICHA SIN X'),
      'X77': persona('X77', 'FICHA CON X'),
      '1099999009': persona('1099999009', 'YA RETIRADA', false),
    };
    tesoreria = {
      traerDatosbasePorDocumento: jasmine.createSpy('traerDatosbasePorDocumento').and.callFake(async (doc: string) => base[doc] ?? null),
      actualizarParcial: jasmine.createSpy('actualizarParcial').and.resolveTo({ activo: false }),
    };
    TestBed.configureTestingModule({
      imports: [ActualizarEstados],
      providers: [provideZonelessChangeDetection(), provideNoopAnimations(), { provide: TesoreriaService, useValue: tesoreria }],
    });
    fixture = TestBed.createComponent(ActualizarEstados);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => fixture?.destroy());

  it('al abrir explica qué hace y avisa de la convivencia con el escritorio; no consulta ni toca nada', () => {
    expect(texto()).toContain('cada cédula se busca en tesorería');
    expect(texto()).toContain('deja de recibir los cambios que le haga el escritorio');
    expect(tesoreria.traerDatosbasePorDocumento).not.toHaveBeenCalled();
    expect(tesoreria.actualizarParcial).not.toHaveBeenCalled();
  });

  it('ROJO motivo 1: «12345678.0» y «AB123456» ya no apuntan a otra persona', async () => {
    await subir([['CEDULA'], ['12345678.0'], ['AB123456'], ['1234567-8']]);
    // Se buscó 12345678 (no 123456780) y nunca 123456 ni 12345678 por «1234567-8».
    const buscadas = tesoreria.traerDatosbasePorDocumento.calls.allArgs().map(a => a[0]).sort();
    expect(buscadas).toEqual(['12345678', 'X12345678']);
    expect(estados()).toEqual(['2:inactivar', '3:no_se_entiende', '4:no_se_entiende']);
    expect(pantalla.filas()[0].nombre).toBe('JOSE GARZON');
    expect(texto()).toContain('«AB123456» no se entiende como cédula');

    pantalla.confirmando.set(true);
    await pantalla.inactivar();
    expect(tesoreria.actualizarParcial.calls.allArgs()).toEqual([['12345678', { activo: false }]]);
  });

  it('enseña el nombre de cada persona ANTES de confirmar y no envía nada hasta el «Sí»', async () => {
    await subir([['CEDULA'], ['1099999001'], [1099999002], ['1099999001'], ['1099999009'], ['99999']]);
    expect(estados()).toEqual(['2:inactivar', '3:inactivar', '4:repetida', '5:ya_inactiva', '6:no_existe']);
    expect(texto()).toContain('ANA MARIA PEREZ');
    expect(texto()).toContain('LUIS ROJAS');
    expect(texto()).toContain('Ya está en la fila 2');
    expect(pantalla.porInactivar().length).toBe(2);
    expect(tesoreria.actualizarParcial).not.toHaveBeenCalled();

    (raiz().querySelector('#ae-inactivar') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(texto()).toContain('¿Marcar 2 personas como INACTIVAS?');
    expect(tesoreria.actualizarParcial).not.toHaveBeenCalled();

    const inactivar = spyOn(pantalla, 'inactivar');
    (raiz().querySelector('#ae-si') as HTMLButtonElement).click();
    expect(inactivar).toHaveBeenCalledTimes(1);
  });

  it('busca con y sin X: usa la forma guardada, y si existen las dos (dos fichas) no toca ninguna', async () => {
    await subir([['CEDULA'], ['55'], ['X77'], ['77']]);
    const [extranjera, dosA, dosB] = pantalla.filas();
    expect(extranjera.estado).toBe('inactivar');
    expect(extranjera.documento).toBe('X55');
    expect(extranjera.detalle).toContain('En tesorería está como «X55»');
    expect(dosA.estado).toBe('dos_fichas');
    expect(dosA.detalle).toContain('«X77» (FICHA CON X) y «77» (FICHA SIN X)');
    expect(dosB.estado).toBe('dos_fichas');

    pantalla.confirmando.set(true);
    await pantalla.inactivar();
    expect(tesoreria.actualizarParcial.calls.allArgs()).toEqual([['X55', { activo: false }]]);
  });

  it('al confirmar inactiva una por una solo las «Se inactivará» y resume lo que pasó', async () => {
    await subir([['CEDULA'], ['1099999001'], ['1099999002'], ['1099999009'], ['AB1']]);
    tesoreria.actualizarParcial.and.callFake(async (doc: string) => {
      if (doc === '1099999002') throw new HttpErrorResponse({ status: 404, error: { error: 'Persona no encontrada' } });
      return { activo: false };
    });
    await pantalla.inactivar();
    fixture.detectChanges();

    expect(tesoreria.actualizarParcial.calls.allArgs()).toEqual([['1099999001', { activo: false }], ['1099999002', { activo: false }]]);
    expect(estados()).toEqual(['2:inactivada', '3:fallo', '4:ya_inactiva', '5:no_se_entiende']);
    expect(pantalla.filas()[1].detalle).toBe('Ya no está en tesorería.');
    expect(pantalla.terminado()).toBeTrue();
    expect(texto()).toContain('Inactivadas');
    expect(texto()).toContain('Subir otro archivo');
  });

  it('sin red: dice qué cédula quedó en la cola, se detiene y no da las demás por hechas', async () => {
    await subir([['CEDULA'], ['1099999001'], ['1099999002'], ['12345678']]);
    tesoreria.actualizarParcial.and.callFake(async (doc: string) =>
      (doc === '1099999002' ? { _isOfflineMock: true, offlineQueue: true } : { activo: false }));
    await pantalla.inactivar();
    fixture.detectChanges();

    expect(tesoreria.actualizarParcial).toHaveBeenCalledTimes(2);
    expect(estados()).toEqual(['2:inactivada', '3:en_cola', '4:sin_procesar']);
    expect(texto()).toContain('Se perdió la conexión: la carga se detuvo');
    expect(texto()).toContain('La cédula 1099999002 (LUIS ROJAS, fila 3) quedó en la cola');
  });

  it('sin red al buscar: para la búsqueda y deja reintentarla', async () => {
    let caida = true;
    tesoreria.traerDatosbasePorDocumento.and.callFake(async (doc: string) => {
      if (caida) throw new HttpErrorResponse({ status: 0, error: new ProgressEvent('error') });
      return base[doc] ?? null;
    });
    await subir([['CEDULA'], ['1099999001'], ['1099999002']]);
    expect(pantalla.filas().every(f => f.estado === 'error_consulta' || f.estado === 'verificando')).toBeTrue();
    expect(texto()).toContain('No se pudo terminar de buscar a las personas');
    expect(pantalla.puedeConfirmar()).toBeFalse();

    caida = false;
    await pantalla.verificar();
    expect(estados()).toEqual(['2:inactivar', '3:inactivar']);
  });

  it('se puede detener a mitad de camino, y salir de la pantalla también la detiene', async () => {
    await subir([['CEDULA'], ['1099999001'], ['1099999002'], ['12345678'], ['X55']]);
    tesoreria.actualizarParcial.and.callFake(async (doc: string) => {
      if (doc === '1099999002') pantalla.detener();
      return { activo: false };
    });
    await pantalla.inactivar();
    expect(tesoreria.actualizarParcial).toHaveBeenCalledTimes(2);
    expect(estados()).toEqual(['2:inactivada', '3:inactivada', '4:sin_procesar', '5:sin_procesar']);
  });

  it('salir de la pantalla en plena carga no sigue inactivando', async () => {
    await subir([['CEDULA'], ['1099999001'], ['1099999002'], ['12345678']]);
    tesoreria.actualizarParcial.and.callFake(async (doc: string) => {
      if (doc === '1099999001') fixture.destroy();
      return { activo: false };
    });
    await pantalla.inactivar();
    expect(tesoreria.actualizarParcial).toHaveBeenCalledTimes(1);
  });

  it('avisa si el libro trae varias hojas (se lee solo la primera) y rechaza el archivo sin columna clara', async () => {
    await subir([['CEDULA JEFE', 'CEDULA EMPLEADO'], ['1', '2']], 3);
    expect(texto()).toContain('El archivo trae 3 hojas: se leyó solo la primera («Hoja1»)');
    expect(texto()).toContain('No se pudo usar el archivo');
    expect(texto()).toContain('varias columnas');
    expect(tesoreria.traerDatosbasePorDocumento).not.toHaveBeenCalled();
    expect(raiz().querySelector('#ae-inactivar')).toBeNull();
  });

  it('las cédulas de la tabla de la página siguen el MISMO camino (lectura estricta y búsqueda previa), con su número de fila', async () => {
    pantalla.cambiarModo('web');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(raiz().querySelector('app-tes-captura-plantilla')).not.toBeNull();
    pantalla.alCambiarTabla({
      filas: [{ cedula: '1099999001' }, { cedula: '' }, { cedula: 'AB1' }, { cedula: '55' }, { cedula: '1099999001' }],
      analisis: { conDatos: 4 } as never,
    });
    fixture.detectChanges();
    expect(texto()).toContain('Buscar a estas 4 personas en tesorería');
    await pantalla.usarTabla();
    fixture.detectChanges();
    expect(estados()).toEqual(['1:inactivar', '3:no_se_entiende', '4:inactivar', '5:repetida']);
    expect(pantalla.filas()[2].documento).toBe('X55');
    expect(pantalla.filas()[3].detalle).toContain('Ya está en la fila 1');
    // Nada se inactiva sin confirmar.
    expect(tesoreria.actualizarParcial).not.toHaveBeenCalled();
  });

  it('la plantilla nueva llena se lee sin avisar de «varias hojas» (la de instrucciones no cuenta)', async () => {
    const libro = await generarLibro(PLANTILLA_ESTADOS, [{ cedula: '1099999001' }, { cedula: 'X55' }]);
    const hoja = await pantalla.leerHoja(new File([libro], 'plantilla.xlsx'));
    expect(hoja.nombre).toBe('Estados');
    expect(hoja.hojas).toBe(1);
    expect(hoja.filas).toEqual([['CEDULA'], ['1099999001'], ['X55']]);
  });

  it('la plantilla nueva: hoja «Estados» con la columna CEDULA (como texto) y hoja de instrucciones', async () => {
    const guardar = spyOn(pantalla, 'guardarArchivo');
    await pantalla.descargarPlantilla();
    const [libro, nombre] = guardar.calls.mostRecent().args as [Blob, string];
    expect(nombre).toMatch(/^plantilla_estados_inactivos_\d{4}-\d{2}-\d{2}\.xlsx$/);
    const XLSX = await import('xlsx');
    const leido = XLSX.read(await libro.arrayBuffer(), { type: 'array' });
    expect(leido.SheetNames).toEqual(['Estados', 'Instrucciones']);
    expect(XLSX.utils.sheet_to_json<unknown[]>(leido.Sheets[leido.SheetNames[0]], { header: 1 })).toEqual([['CEDULA']]);
  });
});
