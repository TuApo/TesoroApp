import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { Component, input, output, provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, ParamMap, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';

import { environment } from '@/environments/environment';
import { EscanerCodigoComponent } from '@/app/shared/components/escaner-codigo/escaner-codigo.component';
import { microtareas } from '../pruebas/datos-de-prueba';
import { ValidacionComprobante } from '../servicios/autorizaciones-api';
import { enlaceDeValidacion } from './enlace-comprobante';
import { ValidarComprobante } from './validar-comprobante';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2`;
const URL_DE = (codigo: string) => `${BASE}/autorizaciones/por-codigo/${codigo}/validacion`;
const RUTA = '/dashboard/tesoreria/autorizaciones/validar';

/** Lector hueco con la misma etiqueta: el de verdad abre la cámara. Aquí solo se simula lo que lee. */
@Component({ selector: 'app-escaner-codigo', standalone: true, template: '' })
class EscanerDePrueba {
  readonly titulo = input('');
  readonly etiqueta = input('');
  readonly formatoMira = input<'barras' | 'qr'>('barras');
  readonly leido = output<string>();
}

function validacion(cambios: Partial<ValidacionComprobante> = {}): ValidacionComprobante {
  return {
    codigo: 'MER-261111-0007',
    estado: 'PENDIENTE',
    vencida: false,
    estado_programado: null,
    tipo_operacion: 'MERCADO',
    concepto: 'Mercado',
    origen: 'MOSTRADOR',
    creada_en_escritorio: false,
    persona: { nombre: 'ANA MARIA PEREZ GOMEZ', documento_enmascarado: '******9001' },
    monto_autorizado: 150000,
    cuotas: 2,
    valor_cuota: 75000,
    forma_pago: null,
    autorizado_en: '2026-11-13T14:05:00Z',
    autorizado_por_nombre: 'LAURA GOMEZ RUIZ',
    sede_autorizacion: 'SOACHA',
    vence_en: '2026-12-13T14:05:00Z',
    ejecucion: null,
    anulacion: null,
    consultado_en: '2026-11-16T22:40:00Z',
    ...cambios,
  };
}

describe('ValidarComprobante (escanear o escribir el número y compararlo con el papel)', () => {
  let fixture: ComponentFixture<ValidarComprobante>;
  let pantalla: ValidarComprobante;
  let http: HttpTestingController;
  let parametros: BehaviorSubject<ParamMap>;
  let location: Location;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (raiz().textContent ?? '').replace(/\s+/g, ' ');
  const casilla = (): HTMLInputElement => raiz().querySelector<HTMLInputElement>('#vc-codigo')!;
  const veredicto = (): HTMLElement | null => raiz().querySelector<HTMLElement>('.vc-veredicto');
  const aviso = (): HTMLElement | null => raiz().querySelector<HTMLElement>('.vc-aviso');
  /** El valor que la pantalla muestra junto a una etiqueta («Vence el» → «13/12/2026»). */
  const dato = (etiqueta: string): string | null => {
    const fila = Array.from(raiz().querySelectorAll('.vc-dato')).find(d => d.querySelector('dt')?.textContent?.trim() === etiqueta);
    return fila?.querySelector('dd')?.textContent?.trim() ?? null;
  };

  /** La única petición que se espera: un GET al número dado. */
  const consulta = (codigo: string): TestRequest => {
    const req = http.expectOne(URL_DE(codigo));
    expect(req.request.method).toBe('GET');
    return req;
  };

  const crear = (codigoEnUrl?: string) => {
    parametros.next(convertToParamMap(codigoEnUrl ? { codigo: codigoEnUrl } : {}));
    fixture = TestBed.createComponent(ValidarComprobante);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
  };

  const responder = async (req: TestRequest, cuerpo: object | null) => {
    req.flush(cuerpo);
    await microtareas();
    fixture.detectChanges();
  };

  const fallar = async (req: TestRequest, estado: number, cuerpo: object | null = null) => {
    if (estado === 0) req.error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
    else req.flush(cuerpo, { status: estado, statusText: 'x' });
    await microtareas();
    fixture.detectChanges();
  };

  const escribirYValidar = (valor: string) => {
    casilla().value = valor;
    casilla().dispatchEvent(new Event('input'));
    raiz().querySelector<HTMLFormElement>('form.vc-formulario')!.dispatchEvent(new Event('submit', { cancelable: true }));
    fixture.detectChanges();
  };

  const leerConCamara = (lectura: string) => {
    (fixture.debugElement.query(By.directive(EscanerDePrueba)).componentInstance as EscanerDePrueba).leido.emit(lectura);
    fixture.detectChanges();
  };

  beforeEach(async () => {
    parametros = new BehaviorSubject<ParamMap>(convertToParamMap({}));
    await TestBed.configureTestingModule({
      imports: [ValidarComprobante],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideRouter([]),
        provideLocationMocks(),
        { provide: ActivatedRoute, useValue: { paramMap: parametros.asObservable() } },
      ],
    })
      .overrideComponent(ValidarComprobante, {
        remove: { imports: [EscanerCodigoComponent] },
        add: { imports: [EscanerDePrueba] },
      })
      .compileComponents();
    http = TestBed.inject(HttpTestingController);
    location = TestBed.inject(Location);
  });

  afterEach(() => {
    // Ninguna otra petición: la pantalla solo lee (nada de POST, nada de cifras del tablero).
    http.verify();
    fixture?.destroy();
  });

  it('sin número abre con la casilla y el lector de QR, sin consultar nada y sin mini tablero', () => {
    crear();
    expect(texto()).toContain('Validar comprobante');
    expect(texto()).toContain('Solo consulta: aquí no se cambia nada');
    expect(casilla()).not.toBeNull();
    const lector = fixture.debugElement.query(By.directive(EscanerDePrueba)).componentInstance as EscanerDePrueba;
    expect(lector.formatoMira()).toBe('qr');
    expect(lector.etiqueta()).toBe('Escanear QR');
    expect(raiz().querySelector('app-tes-mini-tablero')).toBeNull();
    expect(veredicto()).toBeNull();
    http.expectNone(() => true);
  });

  it('el enlace del QR nuevo (…/validar/MER-…) consulta al llegar y muestra lo del sistema para comparar', async () => {
    crear('MER-261111-0007');
    expect(texto()).toContain('Consultando el comprobante MER-261111-0007');
    await responder(consulta('MER-261111-0007'), validacion());

    expect(veredicto()?.dataset['tono']).toBe('info');
    const t = texto();
    expect(t).toContain('Pendiente: aún no se ha ejecutado');
    expect(t).toContain('vence el 13/12/2026');
    expect(t).toContain('Bono mercado');
    expect(t).toContain('ANA MARIA PEREZ GOMEZ');
    expect(t).toContain('******9001');
    expect(t).toContain('2 cuotas quincenales de $');
    expect(t).toContain('LAURA GOMEZ RUIZ · Oficina SOACHA');
    expect(t).toContain('Mostrador (plataforma web)');
    expect(t).toContain('Consultado el 16/11/2026');
    expect(t).not.toContain('..');                             // la hora ya termina en «p. m.»
    expect(dato('Vence el')).toBe('13/12/2026');
    expect(dato('Cédula')).toBe('******9001');
    expect(dato('Valor autorizado')).toBe('$ 150.000');
    expect(casilla().value).toBe('MER-261111-0007');
    // Nada que cambie datos: el único botón además de «Validar» es «Validar otro».
    const botones = Array.from(raiz().querySelectorAll<HTMLButtonElement>('button')).map(b => b.textContent?.trim());
    expect(botones.length).toBe(2);
    expect(botones[1]).toContain('Validar otro');
  });

  it('ejecutada: lo dice en verde, con quién, cuándo, cuánto y el código de ejecución', async () => {
    crear('MER-261111-0007');
    await responder(consulta('MER-261111-0007'), validacion({
      estado: 'EJECUTADA',
      ejecucion: {
        codigo_ejecucion: 'EJE-261114-0003', valor_real: 148500, cuotas: 2, ejecutado_en: '2026-11-14T15:30:00Z',
        ejecutado_por_nombre: 'MARTA CAJERA', sede: 'FUNZA',
      },
    }));
    expect(veredicto()?.dataset['tono']).toBe('ok');
    const t = texto();
    expect(t).toContain('Ejecutada: ya se usó');
    expect(t).toContain('Se ejecutó el 14/11/2026');
    expect(t).toContain('Ejecución');
    expect(t).toContain('MARTA CAJERA · Oficina FUNZA');
    expect(t).toContain('EJE-261114-0003');
    expect(t).toContain('148.500');
    expect(t).not.toContain('Vence el');
  });

  it('anulada por caducidad: en rojo, «Sistema» y «Venció sin reclamarse»', async () => {
    crear('MER-261111-0007');
    await responder(consulta('MER-261111-0007'), validacion({
      estado: 'ANULADA',
      anulacion: { anulada_en: '2026-12-14T05:00:00Z', anulada_por_nombre: null, motivo: null, por_caducidad: true },
    }));
    expect(veredicto()?.dataset['tono']).toBe('danger');
    const t = texto();
    expect(t).toContain('Anulada: este comprobante ya no sirve');
    expect(t).toContain('La anuló el sistema porque venció sin reclamarse');
    expect(t).toContain('Sistema');
    expect(t).toContain('Venció sin reclamarse');
  });

  it('anulada a mano: dice cuándo y el motivo tal cual', async () => {
    crear('CAL-261111-0001');
    await responder(consulta('CAL-261111-0001'), validacion({
      codigo: 'CAL-261111-0001', tipo_operacion: 'CALAMIDAD', estado: 'ANULADA', forma_pago: 'TRANSFERENCIA',
      anulacion: { anulada_en: '2026-11-13T16:00:00Z', anulada_por_nombre: 'NATHALIA OVALLE', motivo: 'Duplicada', por_caducidad: false },
    }));
    const t = texto();
    expect(t).toContain('Bono calamidad');
    expect(t).toContain('Transferencia');
    expect(t).toContain('Se anuló el 13/11/2026');
    expect(t).toContain(': Duplicada');
    expect(t).toContain('NATHALIA OVALLE');
  });

  it('pendiente pero vencida: en ámbar, «Vencida sin ejecutar»', async () => {
    crear('MER-261111-0007');
    await responder(consulta('MER-261111-0007'), validacion({ vencida: true, vence_en: '2026-11-15T05:00:00Z' }));
    expect(veredicto()?.dataset['tono']).toBe('warn');
    expect(texto()).toContain('Vencida sin ejecutar');
    expect(dato('Venció el')).toBe('15/11/2026');
    expect(dato('Vence el')).toBeNull();
  });

  it('programado: añade el estado del préstamo y el nombre del bono; sin `valor_cuota` no inventa el valor por cuota', async () => {
    crear('AUT-000123');
    await responder(consulta('AUT-000123'), validacion({
      codigo: 'AUT-000123', tipo_operacion: 'PROGRAMADO', estado_programado: 'APROBADO', valor_cuota: null, cuotas: 1,
    }));
    const t = texto();
    expect(t).toContain('Bono préstamo programado');
    expect(t).toContain('Préstamo programado: aprobado');
    expect(t).toContain('1 cuota quincenal');
    expect(t).not.toContain('cuota quincenal de');
  });

  it('del escritorio: lo dice, y con el nombre de usuario sin encontrar no inventa uno', async () => {
    crear('MER1QOCT26-0042');
    await responder(consulta('MER1QOCT26-0042'), validacion({
      codigo: 'MER1QOCT26-0042', origen: 'ESCRITORIO', creada_en_escritorio: true, autorizado_por_nombre: null, sede_autorizacion: null,
    }));
    const t = texto();
    expect(t).toContain('Programa de escritorio');
    expect(t).toContain('La creó el programa de escritorio');
    expect(t).toContain('Sin nombre registrado');
  });

  it('si el servidor mandara la cédula entera, en pantalla sale tapada igual', async () => {
    crear('MER-261111-0007');
    await responder(consulta('MER-261111-0007'), validacion({
      persona: { nombre: 'ANA MARIA PEREZ GOMEZ', documento_enmascarado: '1099999001' },
    }));
    expect(texto()).toContain('******9001');
    expect(texto()).not.toContain('1099999001');
  });

  it('escrito a mano (en minúsculas): consulta en mayúsculas y deja el número en la URL sin navegar', async () => {
    crear();
    escribirYValidar('  mer-261111-0007 ');
    await responder(consulta('MER-261111-0007'), validacion());
    expect(location.path()).toBe(`${RUTA}/MER-261111-0007`);
    expect(texto()).toContain('Pendiente: aún no se ha ejecutado');
  });

  it('un enlace pegado en la casilla también sirve', async () => {
    crear();
    escribirYValidar(enlaceDeValidacion('CAL-261111-0001')!);
    await responder(consulta('CAL-261111-0001'), validacion({ codigo: 'CAL-261111-0001', tipo_operacion: 'CALAMIDAD' }));
    expect(casilla().value).toBe('CAL-261111-0001');
  });

  it('texto que no es un número de autorización: lo dice y no consulta; vacío pide el número', () => {
    crear();
    escribirYValidar('hola mundo!');
    expect(aviso()?.dataset['tono']).toBe('warn');
    expect(texto()).toContain('Ese no es un número de autorización');
    escribirYValidar('   ');
    expect(texto()).toContain('Escribe el número de autorización');
    http.expectNone(() => true);
  });

  it('con la cámara: el QR nuevo (enlace) y el viejo (solo el número) consultan; un QR de otro sitio no', async () => {
    crear();
    leerConCamara(enlaceDeValidacion('MER-261111-0007')!);
    await responder(consulta('MER-261111-0007'), validacion());
    expect(texto()).toContain('ANA MARIA PEREZ GOMEZ');

    leerConCamara('CAL-261111-0001');
    await responder(consulta('CAL-261111-0001'), validacion({ codigo: 'CAL-261111-0001', tipo_operacion: 'CALAMIDAD' }));
    expect(texto()).toContain('Bono calamidad');

    leerConCamara('https://ejemplo.com/pagar?codigo=MER-1');
    expect(veredicto()).toBeNull();
    expect(texto()).toContain('Ese código no es de un comprobante de TuApo');
    http.expectNone(() => true);
  });

  it('404: no existe ese número (el papel no es válido si lo trae así)', async () => {
    crear('MER-999999-9999');
    await fallar(consulta('MER-999999-9999'), 404, { ok: false, codigo: 'AUTORIZACION_NO_EXISTE', error: 'No existe' });
    expect(aviso()?.dataset['tono']).toBe('danger');
    expect(texto()).toContain('No existe ninguna autorización con ese número');
    expect(texto()).toContain('MER-999999-9999');
    expect(veredicto()).toBeNull();
  });

  it('un 404 SIN el código del contrato (servidor sin esta consulta) no dice que el papel sea falso', async () => {
    crear('MER-261111-0007');
    await fallar(consulta('MER-261111-0007'), 404, { timestamp: '2026-11-16T22:00:00Z', status: 404, error: 'Not Found', path: '/x' });
    expect(texto()).toContain('La validación todavía no está disponible');
    expect(texto()).toContain('Esto no dice nada del comprobante');
    expect(texto()).not.toContain('No existe ninguna autorización');
  });

  it('429: demasiadas consultas, con los minutos que da el servidor', async () => {
    crear('MER-261111-0007');
    // Como lo manda el servidor: `reintentar_en_minutos` en la raíz del sobre de error v2.
    await fallar(consulta('MER-261111-0007'), 429,
      { ok: false, codigo: 'DEMASIADAS_CONSULTAS', error: 'x', reintentar_en_minutos: 12 });
    expect(texto()).toContain('Hiciste muchas consultas seguidas');
    expect(texto()).toContain('Intenta de nuevo en 12 minutos');
  });

  it('403, 400 y sin red: cada uno con su explicación, sin datos', async () => {
    crear('MER-261111-0007');
    await fallar(consulta('MER-261111-0007'), 403);
    expect(texto()).toContain('Tu usuario no puede consultar autorizaciones');

    escribirYValidar('CAL-261111-0001');
    await fallar(consulta('CAL-261111-0001'), 400, { ok: false, codigo: 'CODIGO_INVALIDO', error: 'x' });
    expect(texto()).toContain('Ese no es un número de autorización');

    escribirYValidar('CAL-261111-0002');
    await fallar(consulta('CAL-261111-0002'), 0);
    expect(texto()).toContain('No hay conexión con el servidor');
    expect(veredicto()).toBeNull();
  });

  it('si la respuesta es de OTRO número, no muestra nada (no se compara el papel con datos ajenos)', async () => {
    crear('MER-261111-0007');
    await responder(consulta('MER-261111-0007'), validacion({ codigo: 'MER-261111-0008' }));
    expect(veredicto()).toBeNull();
    expect(texto()).toContain('La respuesta no corresponde a ese número');
    expect(texto()).not.toContain('ANA MARIA PEREZ GOMEZ');
  });

  it('dos lecturas seguidas: gana la última aunque la primera responda después', async () => {
    crear();
    leerConCamara('MER-261111-0007');
    const primera = consulta('MER-261111-0007');
    leerConCamara('CAL-261111-0001');
    const segunda = consulta('CAL-261111-0001');
    await responder(segunda, validacion({ codigo: 'CAL-261111-0001', tipo_operacion: 'CALAMIDAD' }));
    await responder(primera, validacion());
    expect(texto()).toContain('Bono calamidad');
    expect(texto()).not.toContain('Bono mercado');
    expect(casilla().value).toBe('CAL-261111-0001');
  });

  it('«Validar otro» deja la casilla vacía, sin resultado y la URL sin número', async () => {
    crear('MER-261111-0007');
    await responder(consulta('MER-261111-0007'), validacion());
    location.replaceState(`${RUTA}/MER-261111-0007`);
    Array.from(raiz().querySelectorAll<HTMLButtonElement>('button')).find(b => b.textContent?.includes('Validar otro'))!.click();
    fixture.detectChanges();
    expect(veredicto()).toBeNull();
    expect(casilla().value).toBe('');
    expect(location.path()).toBe(RUTA);
  });

  it('si llega otro enlace con la pantalla abierta, consulta el nuevo número', async () => {
    crear('MER-261111-0007');
    await responder(consulta('MER-261111-0007'), validacion());
    parametros.next(convertToParamMap({ codigo: 'CAL-261111-0001' }));
    fixture.detectChanges();
    await responder(consulta('CAL-261111-0001'), validacion({ codigo: 'CAL-261111-0001', tipo_operacion: 'CALAMIDAD' }));
    expect(texto()).toContain('Bono calamidad');
  });
});
