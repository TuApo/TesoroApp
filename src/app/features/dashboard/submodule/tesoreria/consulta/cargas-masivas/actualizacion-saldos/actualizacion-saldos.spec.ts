import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';

import { environment } from '@/environments/environment';
import { MENSAJE_ESCRITURA_SIN_RESPUESTA } from '../../../autorizaciones/utiles/errores';
import { previsualizacionDeEjemplo } from '../../../compartido/pruebas/datos-de-prueba';
import { Previsualizacion } from '../../servicios/saldos-api';
import { ActualizacionSaldos, conSigno, textoDeEstado } from './actualizacion-saldos';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/saldos`;
const URL_PREVIA = `${BASE}/previsualizar`;
const URL_APLICAR = `${BASE}/aplicar`;

describe('ActualizacionSaldos (plantilla nueva, cruce con previsualización y aplicar)', () => {
  let fixture: ComponentFixture<ActualizacionSaldos>;
  let pantalla: ActualizacionSaldos;
  let http: HttpTestingController;
  let sinPermiso: jasmine.Spy;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (raiz().textContent ?? '').replace(/\s+/g, ' ');
  const porId = <T extends HTMLElement>(id: string): T => raiz().querySelector(`#${id}`) as T;

  const escribir = (id: string, valor: string) => {
    const campo = porId<HTMLInputElement>(id);
    campo.value = valor;
    campo.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };

  /** Pasa a la rejilla, pega dos filas y previsualiza; responde con `previa`. */
  const cruzarDesdeLaWeb = (previa: Previsualizacion = previsualizacionDeEjemplo()): TestRequest => {
    pantalla.cambiarModo('web');
    fixture.detectChanges();
    pantalla.pegar('1099999001\t100.000\t30000\n1099999002\t70000');
    fixture.detectChanges();
    pantalla.previsualizar();
    const req = http.expectOne(URL_PREVIA);
    req.flush(previa);
    fixture.detectChanges();
    return req;
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ActualizacionSaldos],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ActualizacionSaldos);
    pantalla = fixture.componentInstance;
    sinPermiso = jasmine.createSpy('sinPermiso');
    pantalla.sinPermiso.subscribe(sinPermiso);
    fixture.detectChanges();
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
  });

  // ── 1. De dónde salen las filas ───────────────────────────────────────────────────────────────

  it('al abrir no consulta nada y no deja previsualizar sin archivo', () => {
    http.expectNone(() => true);
    expect(pantalla.modo()).toBe('excel');
    expect(porId<HTMLButtonElement>('as-previsualizar').disabled).toBeTrue();
    expect(texto()).toContain('no cambia el saldo de nadie');
    // «Insertar empleados (masivo)» no existe en la pantalla nueva.
    expect(texto()).not.toContain('Insertar empleados');
    // La fecha de corte usa el campo de fecha común (DD/MM/AAAA), no el <input type="date"> del navegador.
    expect(raiz().querySelector('app-tes-campo-fecha #as-fecha-corte')).not.toBeNull();
    expect(raiz().querySelector('input[type="date"]')).toBeNull();
  });

  it('la plantilla nueva (instrucciones, validación, formato) se arma en la página con los títulos del servidor', async () => {
    const guardar = spyOn(pantalla, 'guardarArchivo');
    const libro = new Blob(['PK']);
    spyOn(pantalla, 'armarPlantilla').and.resolveTo(libro);
    await pantalla.descargarPlantilla();
    http.expectNone(`${BASE}/plantilla`);
    expect(guardar).toHaveBeenCalledOnceWith(libro, jasmine.stringMatching(/^plantilla_saldos_\d{4}-\d{2}-\d{2}\.xlsx$/));
    expect(pantalla.plantilla.columnas.map(c => c.titulo)).toEqual(['CEDULA', 'SALDO', 'DESCUENTO_FONDO', 'TEMPORAL', 'USUARIA']);
  });

  it('si la librería de Excel no carga, baja la plantilla del servidor', async () => {
    const guardar = spyOn(pantalla, 'guardarArchivo');
    spyOn(pantalla, 'armarPlantilla').and.rejectWith(new Error('sin librería'));
    const descarga = pantalla.descargarPlantilla();
    await Promise.resolve();
    await Promise.resolve();
    const req = http.expectOne(`${BASE}/plantilla`);
    expect(req.request.responseType).toBe('blob');
    const libro = new Blob(['PK']);
    req.flush(libro);
    await descarga;
    expect(guardar).toHaveBeenCalledOnceWith(libro, 'plantilla_saldos.xlsx');
  });

  it('con un Excel elegido, previsualizar lo manda como multipart con la fecha de corte', () => {
    const archivo = new File(['PK'], 'saldos_nov.xlsx');
    pantalla.elegirArchivo({ target: { files: [archivo], value: 'C:\\fakepath\\saldos_nov.xlsx' } } as unknown as Event);
    pantalla.ponerFechaCorte('2026-11-15');
    fixture.detectChanges();
    expect(texto()).toContain('saldos_nov.xlsx');
    expect(porId<HTMLButtonElement>('as-previsualizar').disabled).toBeFalse();

    porId<HTMLButtonElement>('as-previsualizar').click();
    const req = http.expectOne(URL_PREVIA);
    const cuerpo = req.request.body as FormData;
    expect(cuerpo instanceof FormData).toBeTrue();
    expect((cuerpo.get('file') as File).name).toBe('saldos_nov.xlsx');
    expect(cuerpo.get('fecha_corte')).toBe('2026-11-15');
    req.flush(previsualizacionDeEjemplo());
    fixture.detectChanges();
    expect(pantalla.previa()?.resumen.filas).toBe(7);
  });

  const celda = (fila: number, col: number) => raiz().querySelector<HTMLInputElement>(`[data-celda="${fila}-${col}"]`)!;
  const pegarEnCelda = (fila: number, col: number, contenido: string): ClipboardEvent => {
    const pegado = new Event('paste', { cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pegado, 'clipboardData', { value: { getData: () => contenido } });
    celda(fila, col).dispatchEvent(pegado);
    return pegado;
  };
  /** El scroll virtual dibuja sus filas en el cuadro siguiente: se espera un cuadro de animación. */
  const cuadro = () => new Promise<void>(r => requestAnimationFrame(() => setTimeout(r, 0)));
  const pintar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    await cuadro();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  it('en la tabla de la página se pega un bloque de Excel y se corrige; solo viajan las filas con datos', async () => {
    // Se entra por el botón (id propio: «Actualizar estados» tiene otro con el mismo texto).
    porId<HTMLButtonElement>('as-modo-web').click();
    await pintar();
    expect(pantalla.modo()).toBe('web');
    expect(porId('as-modo-web').getAttribute('aria-pressed')).toBe('true');
    expect(raiz().querySelector('app-tes-captura-plantilla')).not.toBeNull();
    expect(porId<HTMLButtonElement>('as-previsualizar').disabled).toBeTrue();

    // Pegar sobre la primera casilla reparte el bloque (con sus títulos) en filas y columnas.
    const pegado = pegarEnCelda(0, 0, 'CEDULA\tSALDO\tDESCUENTO_FONDO\n1099999001\t100.000\t30000\n1099999002\t70000\t');
    await pintar();
    expect(pegado.defaultPrevented).toBeTrue();
    expect(pantalla.filasConDatos()).toBe(2);
    expect(texto()).toContain('La tabla se reemplazó con las 2 filas pegadas');

    // Y se puede corregir una casilla a mano (fila 2, columna Saldo).
    celda(1, 1).value = '75000';
    celda(1, 1).dispatchEvent(new Event('input'));
    await pintar();

    pantalla.ponerFechaCorte('2026-11-15');
    pantalla.previsualizar();
    const req = http.expectOne(URL_PREVIA);
    expect(req.request.body).toEqual({
      fecha_corte: '2026-11-15',
      filas: [
        // Solo cifras → número JSON; con puntos de miles → texto, para que lo interprete el servidor.
        { fila: 1, cedula: '1099999001', saldo: '100.000', descuento_fondo: 30000, temporal: null, usuaria: null },
        { fila: 2, cedula: '1099999002', saldo: 75000, descuento_fondo: null, temporal: null, usuaria: null },
      ],
    });
    req.flush(previsualizacionDeEjemplo());
  });

  it('un valor suelto se pega como en cualquier campo (no se intercepta)', async () => {
    pantalla.cambiarModo('web');
    await pintar();
    expect(pegarEnCelda(0, 0, '1099999001').defaultPrevented).toBeFalse();
  });

  it('la tabla valida en vivo y dice que las filas con error se cruzan como inválidas', async () => {
    pantalla.cambiarModo('web');
    await pintar();
    pantalla.pegar('AB123\t100000\n1099999002\t1,234.56\n1099999003\t5000');
    await pintar();
    expect(pantalla.filasConError()).toBe(2);
    expect(celda(0, 0).classList).toContain('con-error');
    expect(celda(1, 1).classList).toContain('con-error');
    expect(texto()).toContain('2 filas tienen error en la tabla');
    // Previsualizar sigue disponible: el servidor juzga y explica cada fila.
    expect(porId<HTMLButtonElement>('as-previsualizar').disabled).toBeFalse();
  });

  it('lo digitado no se pierde al pasar a Excel y volver', async () => {
    pantalla.cambiarModo('web');
    await pintar();
    pantalla.pegar('1099999001\t100000\n1099999002\t5000');
    pantalla.cambiarModo('excel');
    await pintar();
    expect(raiz().querySelector('app-tes-captura-plantilla')).toBeNull();
    pantalla.cambiarModo('web');
    await pintar();
    expect(pantalla.filasConDatos()).toBe(2);
    expect(celda(1, 0).value).toBe('1099999002');
  });

  // ── 2. Resultado del cruce ────────────────────────────────────────────────────────────────────

  it('muestra el resumen del cruce y deja ver cada grupo de filas', () => {
    cruzarDesdeLaWeb();
    const resumen = Array.from(raiz().querySelectorAll('.as-resumen .tsr-cifra'))
      .map(c => `${c.querySelector('.valor')?.textContent?.trim()} ${c.querySelector('.etiqueta')?.textContent?.trim()}`);
    expect(resumen).toEqual([
      '7 Filas leídas', '4 Cruzan con una persona', '1 Suben', '2 Bajan', '1 Sin cambio', '1 No encontradas', '1 Inválidas', '1 Repetidas',
    ]);
    expect(texto()).toContain('$ 650.000');
    expect(texto()).toContain('$ 520.000');
    expect(texto()).toContain('Baja en total');
    expect(texto()).toContain('corte del 15/11/2026');

    expect(pantalla.filasDeLaVista().length).toBe(7);
    pantalla.vista.set('bajan');
    expect(pantalla.filasDeLaVista().map(f => f.cedula)).toEqual(['1099999001', '1099999002']);
    pantalla.vista.set('suben');
    expect(pantalla.filasDeLaVista().map(f => f.cedula)).toEqual(['1099999003']);
    pantalla.vista.set('sin_cambio');
    expect(pantalla.filasDeLaVista().length).toBe(1);
    pantalla.vista.set('no_encontradas');
    expect(pantalla.filasDeLaVista()[0].mensaje).toBe('La cedula no esta en tesoreria');
    pantalla.vista.set('invalidas');
    expect(pantalla.filasDeLaVista()[0].cedula).toBe('ABC');
    pantalla.vista.set('duplicadas');
    expect(pantalla.filasDeLaVista().length).toBe(1);
    expect(pantalla.vistas().map(v => `${v.etiqueta} ${v.cantidad}`)).toEqual([
      'Todas 7', 'Suben 1', 'Bajan 2', 'Sin cambio 1', 'No encontradas 1', 'Inválidas 1', 'Repetidas 1',
    ]);
  });

  it('la diferencia por persona se lee con su signo y el resultado en palabras', () => {
    const [baja, , sube, igual, noExiste] = previsualizacionDeEjemplo().filas;
    expect(conSigno(baja.diferencia)).toBe('− $ 100.000');
    expect(conSigno(sube.diferencia)).toBe('+ $ 50.000');
    expect(conSigno(0)).toBe('$ 0');
    expect(conSigno(null)).toBe('—');
    expect(textoDeEstado(baja)).toBe('Baja');
    expect(textoDeEstado(sube)).toBe('Sube');
    expect(textoDeEstado(igual)).toBe('Sin cambio');
    expect(textoDeEstado(noExiste)).toBe('No encontrada');
    expect(textoDeEstado({ ...baja, diferencia: 0 })).toBe('Cambia el fondo');
  });

  it('si se edita algo después de cruzar, avisa de que el resultado ya no corresponde', () => {
    cruzarDesdeLaWeb(previsualizacionDeEjemplo({ aplicar_habilitado: true }));
    expect(pantalla.desactualizada()).toBeFalse();
    // Cualquier cambio en la tabla (aquí, otro saldo para la primera persona) invalida lo que está a la vista.
    pantalla.pegar('1099999001\t90000\t30000\n1099999002\t70000');
    fixture.detectChanges();
    expect(pantalla.desactualizada()).toBeTrue();
    expect(texto()).toContain('Este resultado ya no corresponde a lo de arriba');
    expect(pantalla.puedeAplicar()).toBeFalse();
  });

  it('errores del cruce: plantilla inválida con el texto del servidor, sin conexión y 403', () => {
    pantalla.cambiarModo('web');
    fixture.detectChanges();
    pantalla.pegar('1099999001\t');
    pantalla.previsualizar();
    http.expectOne(URL_PREVIA).flush(
      { ok: false, codigo: 'PLANTILLA_INVALIDA', error: 'No se encontro la fila de titulos. La plantilla debe tener al menos las columnas CEDULA y SALDO.' },
      { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();
    expect(texto()).toContain('El archivo no es la plantilla de saldos');
    expect(texto()).toContain('No se encontro la fila de titulos');
    expect(pantalla.previa()).toBeNull();

    pantalla.previsualizar();
    http.expectOne(URL_PREVIA).error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
    fixture.detectChanges();
    expect(texto()).toContain('Sin conexión');
    expect(texto()).toContain('No hay conexión con el servidor');
    expect(sinPermiso).not.toHaveBeenCalled();

    pantalla.previsualizar();
    http.expectOne(URL_PREVIA).flush({}, { status: 403, statusText: 'Forbidden' });
    expect(sinPermiso).toHaveBeenCalledTimes(1);

    pantalla.previsualizar();
    http.expectOne(URL_PREVIA).flush(
      { ok: false, codigo: 'FECHA_CORTE_FUTURA', error: 'La fecha de corte no puede ser posterior a hoy.', fecha_corte: '2027-12-16', hoy: '2026-11-11' },
      { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();
    expect(texto()).toContain('La fecha de corte no puede ser un día que aún no llega');
    expect(texto()).toContain('La fecha de corte no puede ser posterior a hoy.');
  });

  // ── Exportar el cruce ─────────────────────────────────────────────────────────────────────────

  it('exporta el cruce desde la constancia que guardó el servidor', async () => {
    cruzarDesdeLaWeb();
    const guardar = spyOn(pantalla, 'guardarArchivo');
    const exportacion = pantalla.exportarCruce();
    const req = http.expectOne(`${BASE}/cargas/12/excel`);
    const libro = new Blob(['PK']);
    req.flush(libro);
    await exportacion;
    expect(guardar).toHaveBeenCalledTimes(1);
    expect(guardar.calls.mostRecent().args[0]).toBe(libro);
    expect(guardar.calls.mostRecent().args[1]).toMatch(/^cruce_saldos_2026-11-15_\d{8}-\d{4}\.xlsx$/);
  });

  it('sin constancia guardada (o si el servidor no entrega el Excel) arma el libro con lo que hay en pantalla', async () => {
    cruzarDesdeLaWeb(previsualizacionDeEjemplo({ carga_id: null }));
    const guardar = spyOn(pantalla, 'guardarArchivo');
    await pantalla.exportarCruce();
    http.expectNone(r => r.url.includes('/cargas/'));
    expect(guardar).toHaveBeenCalledTimes(1);
    const [libro, nombre] = guardar.calls.mostRecent().args as [Blob, string];
    expect(libro.size).toBeGreaterThan(1000);
    expect(nombre).toMatch(/^cruce_saldos_2026-11-15_/);

    // Lo que se arma es un Excel de verdad, con el resumen y las siete filas del cruce.
    const XLSX = await import('xlsx');
    const leido = XLSX.read(await libro.arrayBuffer(), { type: 'array' });
    expect(leido.SheetNames).toEqual(['Resumen', 'Cruce']);
    const filas = XLSX.utils.sheet_to_json<unknown[]>(leido.Sheets['Cruce'], { header: 1 });
    expect(filas.length).toBe(8);
    expect(filas[0]).toEqual(['Fila', 'Cédula', 'Nombre', 'Temporal', 'Activa', 'Saldo actual', 'Saldo nuevo', 'Diferencia', 'Fondo actual', 'Fondo nuevo', 'Resultado', 'Observación']);
    expect((filas[1] as unknown[]).slice(0, 8)).toEqual([2, '1099999001', 'ANA MARIA PEREZ GOMEZ', 'APOYO LABORAL', 'Sí', 200000, 100000, -100000]);
  });

  // ── 3. Aplicar ────────────────────────────────────────────────────────────────────────────────

  it('con el corte apagado lo explica en lenguaje llano, no ofrece aplicar y deja exportar', () => {
    cruzarDesdeLaWeb();
    expect(pantalla.aplicarApagado()).toBeTrue();
    const aviso = (porId('as-apagado').textContent ?? '').replace(/\s+/g, ' ');
    expect(aviso).toContain('Aplicar saldos desde la web todavía está apagado');
    expect(aviso).toContain('no cambia el saldo de nadie');
    expect(aviso).toContain('Exportar el cruce a Excel');
    expect(porId('as-aplicar')).toBeNull();
    expect(pantalla.puedeAplicar()).toBeFalse();
  });

  it('desde los desprendibles: lee en el servidor, muestra el avance y previsualiza las filas con origen DESPRENDIBLES', () => {
    jasmine.clock().install();
    try {
      porId<HTMLButtonElement>('as-modo-desprendibles').click();
      fixture.detectChanges();
      expect(texto()).toContain('saldo total final');
      expect(pantalla.puedePrevisualizar()).toBeFalse();

      porId<HTMLButtonElement>('as-leer-desprendibles').click();
      const inicio = http.expectOne(`${BASE}/desprendibles/lectura`);
      expect(inicio.request.method).toBe('POST');
      expect(inicio.request.body).toEqual({ solo_con_deuda: true });
      const base = { id: 'l-1', solo_con_deuda: true, iniciada_por: 'tesoreria@tuapo.co', iniciada_en: '2026-11-23T11:00:00Z',
        terminada_en: null, sin_detalle: 0, no_disponibles: 0, sin_desprendible: 0, error: null, conceptos: {} };
      inicio.flush({ ...base, estado: 'EN_CURSO', total: 3, hechas: 1, leidas: 1 });
      fixture.detectChanges();
      expect(texto()).toContain('1 de 3 personas');

      jasmine.clock().tick(3001);
      const avance = http.expectOne(`${BASE}/desprendibles/lectura/l-1`);
      avance.flush({ ...base, estado: 'LISTA', total: 3, hechas: 3, leidas: 2, sin_desprendible: 1,
        terminada_en: '2026-11-23T11:02:00Z', conceptos: { 'NOMINA DEL 01 al 15 NOVIEMBRE 2026': 2 },
        filas: [{ cedula: '1001', saldo: 0, descuento_fondo: null }, { cedula: '1002', saldo: 300900, descuento_fondo: null }] });
      fixture.detectChanges();
      expect(texto()).toContain('Leídas');
      expect(texto()).toContain('Quincena más leída: NOMINA DEL 01 al 15 NOVIEMBRE 2026');
      expect(pantalla.puedePrevisualizar()).toBeTrue();
      jasmine.clock().tick(6001);
      http.expectNone(`${BASE}/desprendibles/lectura/l-1`);   // terminó: ya no consulta más

      pantalla.previsualizar();
      const previa = http.expectOne(URL_PREVIA);
      expect(previa.request.body.origen).toBe('DESPRENDIBLES');
      expect(previa.request.body.nombre).toBe('Desprendibles: NOMINA DEL 01 al 15 NOVIEMBRE 2026');
      expect(previa.request.body.filas.length).toBe(2);
      previa.flush(previsualizacionDeEjemplo());
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it('habilitado: «Aplicar» abre la confirmación con el resumen y el aviso del escritorio; «Volver» no envía nada', () => {
    cruzarDesdeLaWeb(previsualizacionDeEjemplo({ aplicar_habilitado: true }));
    escribir('as-conteo', '4');
    escribir('as-observacion', 'Corte de noviembre');
    porId<HTMLButtonElement>('as-aplicar').click();
    fixture.detectChanges();
    expect(pantalla.confirmando()).toBeTrue();
    const dialogo = (raiz().querySelector('[role="dialog"]')?.textContent ?? '').replace(/\s+/g, ' ');
    expect(dialogo).toContain('¿Aplicar estos saldos?');
    expect(dialogo).toContain('Convivencia con el programa de escritorio');
    expect(dialogo).toContain('«Corte de noviembre»');
    porId<HTMLButtonElement>('as-confirmar-no').click();
    fixture.detectChanges();
    expect(pantalla.confirmando()).toBeFalse();
    http.expectNone(URL_APLICAR);
  });

  it('habilitado: exige escribir el conteo que se ve y una observación antes de aplicar', async () => {
    cruzarDesdeLaWeb(previsualizacionDeEjemplo({ aplicar_habilitado: true }));
    expect(texto()).toContain('3 personas');
    const boton = porId<HTMLButtonElement>('as-aplicar');
    expect(boton.disabled).toBeTrue();

    escribir('as-conteo', '5');
    expect(texto()).toContain('No coincide con el número de filas que cruzan.');
    expect(boton.disabled).toBeTrue();
    escribir('as-conteo', '4');
    expect(boton.disabled).toBeTrue();           // falta la observación
    escribir('as-observacion', '  Corte de noviembre  ');
    expect(boton.disabled).toBeFalse();

    const aplicacion = pantalla.aplicar();
    const req = http.expectOne(URL_APLICAR);
    expect(req.request.body).toEqual({
      carga_id: 12, fecha_corte: '2026-11-15', huella: 'a'.repeat(64),
      confirmacion: { filas_validas: 4, total_saldo_nuevo: 520000 }, observacion: 'Corte de noviembre',
    });
    req.flush({ ok: true, carga_id: 13, actualizadas: 3, sin_cambio: 1, omitidas: 3, ejecuciones_marcadas: 2 });
    await aplicacion;
    fixture.detectChanges();

    expect(texto()).toContain('Saldos aplicados (carga n.º 13)');
    expect(texto()).toContain('Personas actualizadas');
    expect(pantalla.previa()).toBeNull();
    expect(pantalla.conteoEscrito()).toBe('');
  });

  it('sin constancia guardada, desde la web reenvía las filas al aplicar', async () => {
    cruzarDesdeLaWeb(previsualizacionDeEjemplo({ aplicar_habilitado: true, carga_id: null }));
    pantalla.conteoEscrito.set('4');
    pantalla.observacion.set('Corte de noviembre');
    const aplicacion = pantalla.aplicar();
    const cuerpo = http.expectOne(URL_APLICAR).request.body;
    expect(cuerpo.carga_id).toBeUndefined();
    expect(cuerpo.filas.length).toBe(2);
    expect(cuerpo.filas[0].cedula).toBe('1099999001');
    http.expectNone(URL_APLICAR);
    await Promise.race([aplicacion, Promise.resolve()]);
  });

  it('si el servidor responde 409 APLICAR_DESHABILITADO, pasa a la explicación en vez de mostrar un error', async () => {
    cruzarDesdeLaWeb(previsualizacionDeEjemplo({ aplicar_habilitado: true }));
    pantalla.conteoEscrito.set('4');
    pantalla.observacion.set('Corte de noviembre');
    const aplicacion = pantalla.aplicar();
    http.expectOne(URL_APLICAR).flush(
      { ok: false, codigo: 'APLICAR_DESHABILITADO', error: 'Aplicar saldos desde la web esta deshabilitado.' },
      { status: 409, statusText: 'Conflict' });
    await aplicacion;
    fixture.detectChanges();
    expect(pantalla.aplicarApagado()).toBeTrue();
    expect(pantalla.errorAplicar()).toBeNull();
    expect(texto()).toContain('Aplicar saldos desde la web todavía está apagado');
    expect(pantalla.previa()).not.toBeNull();      // el cruce sigue a la vista para exportarlo
  });

  it('si el cruce cambió (409 PREVISUALIZACION_DESACTUALIZADA) lo dice y ofrece volver a previsualizar', async () => {
    cruzarDesdeLaWeb(previsualizacionDeEjemplo({ aplicar_habilitado: true }));
    pantalla.conteoEscrito.set('4');
    pantalla.observacion.set('Corte de noviembre');
    const aplicacion = pantalla.aplicar();
    http.expectOne(URL_APLICAR).flush(
      { ok: false, codigo: 'PREVISUALIZACION_DESACTUALIZADA', error: 'Lo que se va a aplicar ya no coincide con lo que se previsualizo.', huella_actual: 'b' },
      { status: 409, statusText: 'Conflict' });
    await aplicacion;
    fixture.detectChanges();
    expect(texto()).toContain('El cruce cambió desde que lo viste');
    expect(texto()).toContain('Lo que se va a aplicar ya no coincide');
    expect(texto()).toContain('Volver a previsualizar');
  });

  it('si no llega respuesta al aplicar, no dice «no se registró nada»: pide comprobar antes de repetir', async () => {
    cruzarDesdeLaWeb(previsualizacionDeEjemplo({ aplicar_habilitado: true }));
    pantalla.conteoEscrito.set('4');
    pantalla.observacion.set('Corte de noviembre');
    const aplicacion = pantalla.aplicar();
    http.expectOne(URL_APLICAR).error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
    await aplicacion;
    fixture.detectChanges();
    // El texto es el común de las escrituras de tesorería (lo mantiene Autorizaciones): se compara con su constante.
    expect(pantalla.errorAplicar()?.mensaje).toBe(MENSAJE_ESCRITURA_SIN_RESPUESTA);
    // No afirma que no se aplicó, no deja repetir a ciegas y manda a comprobar en «Cargas hechas».
    expect(texto()).toContain('No se sabe si se aplicaron los saldos');
    expect(texto()).not.toContain('No se aplicaron los saldos');
    expect(pantalla.aplicacionIncierta()).toBeTrue();
    expect(pantalla.puedeAplicar()).toBeFalse();
    expect(porId<HTMLButtonElement>('as-aplicar').disabled).toBeTrue();
    const verCargas = jasmine.createSpy('verCargas');
    pantalla.verCargas.subscribe(verCargas);
    porId<HTMLButtonElement>('as-ver-cargas').click();
    expect(verCargas).toHaveBeenCalledTimes(1);

    // Una previsualización nueva vuelve a permitir aplicar (el servidor no aplica dos veces la misma carga).
    pantalla.previsualizar();
    http.expectOne(URL_PREVIA).flush(previsualizacionDeEjemplo({ aplicar_habilitado: true, carga_id: 13 }));
    expect(pantalla.aplicacionIncierta()).toBeFalse();
  });

  it('un 500 sin explicación al aplicar también es «no se sabe»', async () => {
    cruzarDesdeLaWeb(previsualizacionDeEjemplo({ aplicar_habilitado: true }));
    pantalla.conteoEscrito.set('4');
    pantalla.observacion.set('Corte de noviembre');
    const aplicacion = pantalla.aplicar();
    http.expectOne(URL_APLICAR).flush('Internal Server Error', { status: 500, statusText: 'Internal Server Error' });
    await aplicacion;
    fixture.detectChanges();
    expect(pantalla.tituloErrorAplicar()).toBe('No se sabe si se aplicaron los saldos');
    expect(pantalla.puedeAplicar()).toBeFalse();
  });

  it('la observación pide el mismo mínimo que el servidor y mientras se previsualiza otra vez no se puede aplicar', () => {
    cruzarDesdeLaWeb(previsualizacionDeEjemplo({ aplicar_habilitado: true }));
    escribir('as-conteo', '4');
    escribir('as-observacion', 'nov');
    expect(texto()).toContain('Escribe al menos 5 caracteres.');
    expect(porId<HTMLButtonElement>('as-aplicar').disabled).toBeTrue();
    escribir('as-observacion', 'Corte de noviembre');
    expect(porId<HTMLButtonElement>('as-aplicar').disabled).toBeFalse();

    // Se pide otra previsualización: lo que está a la vista deja de ser aplicable hasta que llegue la nueva.
    pantalla.previsualizar();
    fixture.detectChanges();
    expect(pantalla.previsualizando()).toBeTrue();
    expect(pantalla.puedeAplicar()).toBeFalse();
    http.expectOne(URL_PREVIA).flush(previsualizacionDeEjemplo({ aplicar_habilitado: true }));
  });

  it('ROJO motivo 2: un segundo pegado más estrecho y más corto en la primera casilla no deja datos de las personas anteriores', () => {
    pantalla.cambiarModo('web');
    fixture.detectChanges();
    pantalla.pegar(Array.from({ length: 10 }, (_, i) => `10${i}\t${(i + 1) * 1000}\t${(i + 1) * 100}\tAPOYO`).join('\n'));
    expect(pantalla.filasConDatos()).toBe(10);
    pantalla.pegar(Array.from({ length: 6 }, (_, i) => `20${i}\t${(i + 1) * 5}`).join('\n'), 0, 0);
    fixture.detectChanges();
    expect(pantalla.filasConDatos()).toBe(6);
    expect(texto()).toContain('La tabla se reemplazó con las 6 filas pegadas; lo que había antes se quitó.');

    pantalla.previsualizar();
    const req = http.expectOne(URL_PREVIA);
    const filas = req.request.body.filas as Array<{ cedula: string; descuento_fondo: unknown; temporal: unknown }>;
    expect(filas.map(f => f.cedula)).toEqual(['200', '201', '202', '203', '204', '205']);
    expect(filas.every(f => f.descuento_fondo === null && f.temporal === null)).toBeTrue();
    req.flush(previsualizacionDeEjemplo());
  });

  it('un bloque pegado fuera de la columna Cédula no cambia nada y lo explica', async () => {
    pantalla.cambiarModo('web');
    await pintar();
    pantalla.pegar('1099999001\t100000\t5000');
    const antes = pantalla.filasWeb();
    await pintar();
    const pegado = pegarEnCelda(0, 1, '150000\t20000\n70000\t0');       // fila 1, columna Saldo
    await pintar();
    expect(pegado.defaultPrevented).toBeTrue();
    expect(pantalla.filasWeb()).toEqual(antes);
    expect(texto()).toContain('No se pegó nada: para pegar varias celdas empieza en la columna «Cédula»');
  });

  it('un 2xx sin el cuerpo esperado tampoco se da por aplicado: pide comprobar', async () => {
    cruzarDesdeLaWeb(previsualizacionDeEjemplo({ aplicar_habilitado: true }));
    pantalla.conteoEscrito.set('4');
    pantalla.observacion.set('Corte de noviembre');
    const aplicacion = pantalla.aplicar();
    http.expectOne(URL_APLICAR).flush(null);
    await aplicacion;
    fixture.detectChanges();
    expect(pantalla.aplicada()).toBeNull();
    expect(pantalla.previa()).not.toBeNull();
    expect(pantalla.errorAplicar()?.mensaje).toBe(MENSAJE_ESCRITURA_SIN_RESPUESTA);
    expect(pantalla.tituloErrorAplicar()).toBe('No se sabe si se aplicaron los saldos');
  });

  it('cuando ninguna fila cambia no hay nada que aplicar', () => {
    const p = previsualizacionDeEjemplo({ aplicar_habilitado: true });
    cruzarDesdeLaWeb({ ...p, resumen: { ...p.resumen, validas: 1, sin_cambio: 1, suben: 0, bajan: 0 } });
    expect(texto()).toContain('No hay nada que aplicar');
    expect(porId('as-aplicar')).toBeNull();
  });
});
