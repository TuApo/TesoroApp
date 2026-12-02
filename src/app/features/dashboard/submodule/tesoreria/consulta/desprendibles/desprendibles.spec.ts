import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { of, throwError } from 'rxjs';

import { UtilityServiceService } from '@/app/shared/services/utilityService/utility-service.service';
import { PaymentsService } from '../../../payments/services/payments.service';
import { SaldosApi } from '../servicios/saldos-api';
import { ConsultaDesprendibles } from './desprendibles';
import { VerificadorDeudaApi } from './verificador/verificador-api';
import { limpiarCedula, momentoDeSubida, normalizarDesprendible, otraFormaCedula } from './lectura';

/** Dos filas como las devuelve HOY ms-payroll (camelCase en las columnas compuestas). */
const FILAS_SERVIDOR = [
  {
    id: 144274, no: '132', cedula: '1003741601', nombre: 'PEREZ GALEANO BRANDON MAURICIO', ingreso: '20/12/2022', retiro: '20/12/2022',
    finca: 'JARDINES DE LOS ANDES SAS', telefono: '3134288551', concepto: 'LQ. 16 AL 30 DICIEMBRE 2022',
    desprendibles: 'https://drive.google.com/file/d/viejo/view', certificaciones: '-', cartasRetiro: '-',
    cartaCesantias: 'https://drive.google.com/file/d/cesantias/view', entrevistaRetiro: 'https://drive.google.com/file/d/entrevista/view',
    correo: 'mauricio@gmail.com', confirmacionEnvio: 'Ok', fechaSubida: '2024-01-23T15:29:26Z',
  },
  {
    id: 1104333, no: '779', cedula: '1003741601', nombre: 'PEREZ GALEANO BRANDON MAURICIO', ingreso: '14/10/2026', retiro: '-',
    finca: 'LA NENA', telefono: '3134288551', concepto: 'NOMINA DEL 16 al  31 OCTUBRE 2026',
    desprendibles: 'https://drive.google.com/file/d/nuevo/view', certificaciones: '-', cartasRetiro: '-', cartaCesantias: '-',
    entrevistaRetiro: '-', correo: 'mauricio@gmail.com', confirmacionEnvio: 'ok', fechaSubida: '2026-10-30T22:09:28Z',
  },
];

describe('desprendibles (lectura de las respuestas)', () => {
  it('lee las columnas compuestas en camelCase (antes salían siempre «-») y en snake_case', () => {
    const camel = normalizarDesprendible(FILAS_SERVIDOR[0]);
    expect(camel.carta_cesantias).toContain('cesantias');
    expect(camel.entrevista_retiro).toContain('entrevista');
    expect(camel.confirmacion_envio).toBe('Ok');
    expect(camel.fecha_subida).toBe('2024-01-23T15:29:26Z');
    const snake = normalizarDesprendible({ id: 1, carta_cesantias: 'https://x', confirmacion_envio: 'ok' });
    expect(snake.carta_cesantias).toBe('https://x');
    expect(snake.confirmacion_envio).toBe('ok');
  });

  it('la fecha de carga va con la hora de Bogotá (la tabla la reconoce como fecha y hora)', () => {
    expect(momentoDeSubida('2026-10-30T22:09:28Z')).toBe('30/10/2026, 5:09 p. m.');
    expect(momentoDeSubida('')).toBe('');
  });

  it('limpia la cédula como siempre y conoce su otra forma (con/sin X)', () => {
    expect(limpiarCedula(' 1.003.741.601 ')).toBe('1003741601');
    expect(limpiarCedula('x55-1')).toBe('X551');
    expect(otraFormaCedula('X55')).toBe('55');
    expect(otraFormaCedula('55')).toBe('X55');
  });
});

/** Un HttpClient que responde 404 a todo (las tarjetas que piden directo por HttpClient se degradan solas). */
function servidorSinConsulta(): Partial<HttpClient> {
  const no = () => throwError(() => new HttpErrorResponse({ status: 404 }));
  return { get: no, post: no, put: no, patch: no, delete: no, request: no } as unknown as Partial<HttpClient>;
}

describe('ConsultaDesprendibles (Tesorería › Consulta › Desprendibles)', () => {
  let fixture: ComponentFixture<ConsultaDesprendibles>;
  let pantalla: ConsultaDesprendibles;
  let pagos: jasmine.SpyObj<PaymentsService>;
  let correo = 'cajera@tuapo.co';

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (raiz().textContent ?? '').replace(/\s+/g, ' ');
  const pintar = async () => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };

  async function crear(): Promise<void> {
    pagos = jasmine.createSpyObj<PaymentsService>('PaymentsService', [
      'buscarDesprendibles', 'historialPersonaConDocumentos', 'descargarDocumento', 'subirExcelDesprendibles', 'actualizarCorreosMasivos',
    ]);
    pagos.historialPersonaConDocumentos.and.returnValue(of({
      content: [{ id: 1104333, documentos: [{ document_id: 8567842, type_name: 'DESPRENDIBLES', nombre_archivo: '1003741601.pdf' }] }],
    }));
    await TestBed.configureTestingModule({
      imports: [ConsultaDesprendibles],
      providers: [
        provideZonelessChangeDetection(), provideNoopAnimations(),
        { provide: PaymentsService, useValue: pagos },
        // La tarjeta «saldo según el último desprendible» (T11) tiene sus propias pruebas: aquí responde vacío.
        { provide: SaldosApi, useValue: { ultimoDesprendible: () => of({
          cedula: '', estado: 'SIN_DESPRENDIBLES', mensaje: 'Sin desprendibles', tesoreria: null, desprendible: null,
          comparacion: null, recientes: [] }) } },
        { provide: UtilityServiceService, useValue: { getUser: async () => ({ correo_electronico: correo }) } },
        // La tarjeta «deuda según el desprendible» (compartido) pide por HttpClient: aquí responde como un servidor
        // sin la consulta (404). Sin esto la petición quedaba abierta y la espera de la prueba no terminaba.
        { provide: HttpClient, useValue: servidorSinConsulta() },
        // El verificador por lista (R4-T2) tiene sus propias pruebas: aquí no se llama.
        { provide: VerificadorDeudaApi, useValue: jasmine.createSpyObj('VerificadorDeudaApi', ['iniciarLote', 'consultarLote', 'cancelarLote', 'excelLote', 'verificar']) },
      ],
    })
      .compileComponents();
    fixture = TestBed.createComponent(ConsultaDesprendibles);
    pantalla = fixture.componentInstance;
    await pintar();
  }

  afterEach(() => { fixture?.destroy(); correo = 'cajera@tuapo.co'; });

  it('al abrir invita a buscar y no consulta nada', async () => {
    await crear();
    expect(texto()).toContain('Escribe una cédula para ver sus desprendibles');
    expect(pagos.buscarDesprendibles).not.toHaveBeenCalled();
  });

  it('busca por cédula (limpia) y muestra la persona, su resumen y cada quincena, la más reciente primero', async () => {
    await crear();
    pagos.buscarDesprendibles.and.returnValue(of(FILAS_SERVIDOR));
    pantalla.cedula.set('1.003.741.601');
    pantalla.buscar();
    await pintar();
    expect(pagos.buscarDesprendibles).toHaveBeenCalledOnceWith('1003741601');
    expect(texto()).toContain('PEREZ GALEANO BRANDON MAURICIO');
    expect(pantalla.filas().map(f => f.id)).toEqual([1104333, 144274]);
    // D1 (16-nov): sin mini tablero; la persona y la tabla, nada más.
    expect(raiz().querySelector('app-tes-mini-tablero')).toBeNull();
  });

  it('D1: no lleva mini tablero ni antes de buscar', async () => {
    await crear();
    expect(raiz().querySelector('app-tes-mini-tablero')).toBeNull();
  });

  it('«Ver documento» si la quincena está en la plataforma; si no, «Ver link» de Drive (lógica sin cambios)', async () => {
    await crear();
    pagos.buscarDesprendibles.and.returnValue(of(FILAS_SERVIDOR));
    pantalla.cedula.set('1003741601');
    pantalla.buscar();
    await pintar();
    const [nueva, vieja] = pantalla.filas();
    expect(pantalla.documentoInterno(nueva, 'desprendibles')?.document_id).toBe(8567842);
    expect(pantalla.documentoInterno(vieja, 'desprendibles')).toBeNull();
    expect(pantalla.esEnlace(vieja.desprendibles)).toBeTrue();
    // Las columnas que antes salían «-» ahora traen su enlace.
    expect(pantalla.esEnlace(vieja.carta_cesantias)).toBeTrue();
    expect(pantalla.esEnlace(vieja.entrevista_retiro)).toBeTrue();
    expect(raiz().querySelector('.ps-doc--interno')?.textContent).toContain('Ver documento');
    const enlaces = Array.from(raiz().querySelectorAll<HTMLAnchorElement>('a.ps-doc')).map(a => a.href);
    expect(enlaces).toContain('https://drive.google.com/file/d/viejo/view');
  });

  it('abrir un documento interno lo baja con la sesión y lo abre en otra pestaña', async () => {
    await crear();
    pagos.descargarDocumento.and.returnValue(of(new Blob(['%PDF'])));
    const abrir = spyOn(window, 'open');
    pantalla.abrirDocumentoInterno({ document_id: 8567842 });
    expect(pagos.descargarDocumento).toHaveBeenCalledOnceWith(8567842);
    expect(abrir).toHaveBeenCalled();
  });

  it('si no hay con esa forma de la cédula, busca la otra (con/sin X) y lo dice', async () => {
    await crear();
    pagos.buscarDesprendibles.and.callFake((c: string) => of(c === 'X5551234' ? FILAS_SERVIDOR : []));
    pantalla.cedula.set('5551234');
    pantalla.buscar();
    await pintar();
    expect(pagos.buscarDesprendibles.calls.allArgs()).toEqual([['5551234'], ['X5551234']]);
    expect(texto()).toContain('se muestran los guardados como «X5551234»');
  });

  it('sin resultados (o 404) lo dice sin ventanas emergentes; sin red, avisa', async () => {
    await crear();
    pagos.buscarDesprendibles.and.returnValue(throwError(() => new HttpErrorResponse({ status: 404 })));
    pantalla.cedula.set('99');
    pantalla.buscar();
    await pintar();
    expect(texto()).toContain('No hay desprendibles para la cédula');
    pagos.buscarDesprendibles.and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    pantalla.buscar();
    await pintar();
    expect(texto()).toContain('Sin conexión');
  });

  it('sin filtro de fechas (D1): la tabla muestra todos los desprendibles de la persona', async () => {
    await crear();
    pagos.buscarDesprendibles.and.returnValue(of(FILAS_SERVIDOR));
    pantalla.cedula.set('1003741601');
    pantalla.buscar();
    await pintar();
    expect(texto()).toContain('LQ. 16 AL 30 DICIEMBRE 2022');
    expect(texto()).toContain('OCTUBRE 2026');
    expect(texto()).not.toContain('en esas fechas');
  });

  it('la plantilla de desprendibles solo la ven los 8 correos de nómina, como en la pantalla vieja', async () => {
    await crear();
    expect(raiz().querySelector('#ps-plantilla')).toBeNull();
    fixture.destroy();
    TestBed.resetTestingModule();
    correo = 'nominacentral4@gmail.com';
    await crear();
    expect(raiz().querySelector('#ps-plantilla')).not.toBeNull();
    const guardar = spyOn(pantalla, 'guardarArchivo');
    spyOn(pantalla, 'armarPlantilla').and.resolveTo(new Blob(['PK']));
    await pantalla.descargarPlantilla();
    expect(guardar.calls.mostRecent().args[1]).toMatch(/^plantilla_desprendibles_\d{4}-\d{2}-\d{2}\.xlsx$/);
  });

  it('no ofrece «Cargar desprendibles» ni el cambio masivo de correos (decisión del coordinador) y nunca los llama', async () => {
    correo = 'nominacentral4@gmail.com';
    await crear();
    pagos.buscarDesprendibles.and.returnValue(of(FILAS_SERVIDOR));
    pantalla.cedula.set('1003741601');
    pantalla.buscar();
    await pintar();
    expect(texto()).not.toContain('Cargar desprendibles');
    expect(texto()).not.toContain('masivamente');
    expect(texto()).not.toContain('Cambio masivo');
    expect(pagos.subirExcelDesprendibles).not.toHaveBeenCalled();
    expect(pagos.actualizarCorreosMasivos).not.toHaveBeenCalled();
  });

  it('R4-T2: la pestaña «Verificar lista de cédulas» abre el verificador y lo conserva al volver a buscar', async () => {
    await crear();
    expect(raiz().querySelector('app-tes-verificador-deuda')).toBeNull();
    raiz().querySelector<HTMLButtonElement>('#ps-pestana-verificar')!.click();
    await pintar();
    expect(raiz().querySelector('app-tes-verificador-deuda')).not.toBeNull();
    expect(raiz().querySelector('#ps-panel-verificar app-tes-modo-prueba')).not.toBeNull();
    expect((raiz().querySelector('#ps-panel-buscar') as HTMLElement).hidden).toBeTrue();
    raiz().querySelector<HTMLButtonElement>('#ps-pestana-buscar')!.click();
    await pintar();
    expect(raiz().querySelector('app-tes-verificador-deuda')).not.toBeNull();
    expect((raiz().querySelector('#ps-panel-verificar') as HTMLElement).hidden).toBeTrue();
    expect(texto()).toContain('Escribe una cédula para ver sus desprendibles');
  });

  it('con la cédula vacía no consulta (el servidor responderá 400 CEDULA_REQUERIDA)', async () => {
    await crear();
    pantalla.cedula.set('  .-  ');
    pantalla.buscar();
    await pintar();
    expect(pagos.buscarDesprendibles).not.toHaveBeenCalled();
    expect(texto()).toContain('Escribe un número de cédula para buscar');
  });
});
