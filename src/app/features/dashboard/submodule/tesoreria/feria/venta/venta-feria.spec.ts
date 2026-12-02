import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import Swal from 'sweetalert2';

import { environment } from '@/environments/environment';
import { SedeScopeService } from '@/app/shared/services/sede-scope/sede-scope.service';
import {
  combosDeEjemplo, comboDeEjemplo, condicionesDeEjemplo, imagenesDePrueba, microtareas, rechazoDelMotor, resumenDeEjemplo,
  sedeDePrueba, ventaDeEjemplo, ventaRealizada,
} from '../pruebas/datos-de-prueba';
import { ComboFeria, CondicionesFeria, ResumenFeria } from '../servicios/feria-api';
import { ImagenesCombos } from '../servicios/imagenes-combos';
import { SesionFeria } from '../servicios/sesion-feria';
import { ULTIMAS_VENTAS, VentaFeria, avisoDeInventario, cedulaTecleada, describirRechazo, numeroDeAtajo } from './venta-feria';
import { ImpresionLibranza } from '../../autorizaciones/servicios/impresion-libranza';
import { ComercializadoraApi, Oficina } from '../../../comercializadora/servicios/comercializadora-api';
import { of } from 'rxjs';
import { ventaSinCerrar } from '../feria.routes';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/feria`;
const URL_COMBOS = `${BASE}/combos`;
const URL_CONDICIONES = `${BASE}/condiciones`;
const URL_RESUMEN = `${BASE}/resumen`;
const URL_VENTAS = `${BASE}/ventas`;
const URL_PANEL = (documento: string) => `${environment.apiUrl}/gestion_tesoreria/v2/personas/${documento}/panel`;

/** Panel de la persona (B1) tal como lo devuelve el servidor, con lo que la venta muestra. */
function panelDeEjemplo(cambios: Record<string, unknown> = {}, cupo: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    existe: true, numero_documento: '1099999001', tipo_operacion: 'FERIA',
    persona: { nombre: 'ANA MARIA PEREZ GOMEZ', codigo: null, temporal: 'APOYO LABORAL', finca: 'LA ESPERANZA', centro_costo: null,
      ingreso: '2025-01-10', ingreso_texto: '10/01/2025', dias_trabajados: 300, activo: true, bloqueado: false, observacion_bloqueo: null,
      empresa: null },
    cupo: { aprobado: true, motivo: null, tope_aplicado: 800000, deuda_total: 200000, comprometido_pendiente: 0,
      ejecutado_sin_reflejar: 0, ejecutado_sin_reflejar_resta_cupo: false, cupo_descontando_ejecutado: null, cupo_disponible: 600000,
      con_excepcion_de_rol: false, reglas: [], advertencias: [], ...cupo },
    hoy: { cantidad: 0, monto: 0, sedes: [] },
    ...cambios,
  };
}

/** Deja correr los temporizadores ya vencidos (la consulta de la cédula espera unos milisegundos). */
const temporizadores = () => new Promise<void>(resolver => setTimeout(resolver, 0));

describe('VentaFeria (venta rápida del bono feria)', () => {
  let fixture: ComponentFixture<VentaFeria>;
  let pantalla: VentaFeria;
  let http: HttpTestingController;
  let sede: ReturnType<typeof sedeDePrueba>;
  let libranza: jasmine.SpyObj<ImpresionLibranza>;
  /** Oficinas de comercializadora que «da el servidor» (L-T-C2c). Por defecto ninguna: la venta es la de siempre. */
  let oficinasFeria: Oficina[];
  /** Imágenes de los combos (tienen su propia prueba con HTTP); por defecto ningún combo tiene. */
  let imagenes: ReturnType<typeof imagenesDePrueba>;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => raiz().textContent ?? '';
  const campo = (id: string): HTMLInputElement => raiz().querySelector(`#${id}`) as HTMLInputElement;
  const boton = (id: string): HTMLButtonElement => raiz().querySelector(`#${id}`) as HTMLButtonElement;
  const peticionResumen = (): TestRequest => http.expectOne(r => r.url === URL_RESUMEN);
  const peticionVenta = (): TestRequest => http.expectOne(r => r.url === URL_VENTAS && r.method === 'POST');

  /** Abre la pantalla y responde lo que pide al abrir: combos activos, condiciones y el día. */
  const crear = (opciones: {
    combos?: ComboFeria[]; condiciones?: Partial<CondicionesFeria>; resumen?: Partial<ResumenFeria>;
  } = {}) => {
    fixture = TestBed.createComponent(VentaFeria);
    pantalla = fixture.componentInstance;
    // La consulta de la cédula mientras se teclea tiene sus propias pruebas; en las demás no salta.
    pantalla.esperaVistaPrevia = 60_000;
    fixture.detectChanges();
    const combos = http.expectOne(r => r.url === URL_COMBOS);
    const condiciones = http.expectOne(URL_CONDICIONES);
    const resumen = peticionResumen();
    combos.flush(opciones.combos ?? combosDeEjemplo());
    condiciones.flush(condicionesDeEjemplo(opciones.condiciones));
    resumen.flush(resumenDeEjemplo(opciones.resumen));
    fixture.detectChanges();
    return { combos, condiciones, resumen };
  };

  const escribirCedula = (valor: string) => {
    const c = campo('fv-cedula');
    c.value = valor;
    c.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };

  /** Toca Vender y deja salir la petición (antes hay un paso asíncrono: la sede). */
  const tocarVender = async () => {
    void pantalla.vender();
    await microtareas();
  };

  /** Responde la venta y deja que la pantalla termine de reaccionar. */
  const responder = async (req: TestRequest, cuerpo: object, opciones?: { status: number; statusText: string }) => {
    if (opciones) req.flush(cuerpo, opciones);
    else req.flush(cuerpo);
    await microtareas();
    fixture.detectChanges();
  };

  beforeEach(async () => {
    sessionStorage.removeItem(SesionFeria.CLAVE);
    sede = sedeDePrueba('SOACHA');
    oficinasFeria = [];
    imagenes = imagenesDePrueba();
    libranza = jasmine.createSpyObj<ImpresionLibranza>('ImpresionLibranza', ['imprimir']);
    libranza.imprimir.and.resolveTo({} as any);
    await TestBed.configureTestingModule({
      imports: [VentaFeria],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: SedeScopeService, useValue: sede },
        { provide: ImpresionLibranza, useValue: libranza },
        { provide: ComercializadoraApi, useValue: { oficinas: () => of(oficinasFeria) } },
        { provide: ImagenesCombos, useValue: imagenes },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
    sessionStorage.removeItem(SesionFeria.CLAVE);
  });

  // ── Al abrir ──────────────────────────────────────────────────────────────────────────────────

  it('al abrir pide los combos ACTIVOS, las condiciones y el día con sus últimas ventas en una sola llamada', () => {
    const r = crear();
    expect(r.combos.request.params.get('activos')).toBe('true');
    expect(r.resumen.request.params.get('ultimas')).toBe(String(ULTIMAS_VENTAS));
    expect(r.resumen.request.params.has('feria')).toBeFalse();
    expect(r.resumen.request.params.has('fecha')).toBeFalse();        // «hoy» lo decide el servidor (día de Bogotá)

    expect(raiz().querySelectorAll('.fer-combo').length).toBe(3);
    expect(texto()).toContain('Combo aseo');
    expect(texto()).toContain('$ 35.000');
    expect(texto()).toContain('Hoy (todas las ferias)');
    expect(raiz().querySelector('#fv-total-ventas')?.textContent).toBe('2');
    expect(raiz().querySelector('#fv-total-monto')?.textContent).toBe('$ 155.000');
    expect(texto()).toContain('LUIS ROJAS');
    expect(pantalla.comboId()).toBeNull();                              // con varios combos, ninguno elegido de antemano
  });

  it('imagen por combo: el botón del combo que la tiene la muestra encima del nombre; los demás quedan como siempre', () => {
    imagenes.poner(4, 'blob:http://localhost/combo-4');
    crear();
    expect(imagenes.refrescar).toHaveBeenCalledTimes(1);               // al abrir se pregunta qué combos tienen imagen

    const conImagen = boton('fv-combo-4');
    const img = conImagen.querySelector('img.fer-combo__imagen') as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe('blob:http://localhost/combo-4');
    expect(img!.getAttribute('alt')).toBe('');                         // decorativa: el botón se nombra con su texto
    expect(conImagen.classList.contains('con-imagen')).toBeTrue();
    expect(conImagen.getAttribute('role')).toBe('radio');
    expect(conImagen.textContent).toContain('Combo mercado');
    expect(conImagen.textContent).toContain('$ 120.000');

    // Sin imagen, el botón es el de siempre.
    expect(boton('fv-combo-3').querySelector('img')).toBeNull();
    expect(boton('fv-combo-3').classList.contains('con-imagen')).toBeFalse();

    // Elegirlo funciona igual (radio con aria-checked).
    conImagen.click();
    fixture.detectChanges();
    expect(conImagen.getAttribute('aria-checked')).toBe('true');
    expect(boton('fv-combo-3').getAttribute('aria-checked')).toBe('false');

    // Una imagen que llega tarde aparece sola, sin recargar; una que se quita, desaparece.
    imagenes.poner(3, 'blob:http://localhost/combo-3');
    imagenes.poner(4, null);
    fixture.detectChanges();
    expect(boton('fv-combo-3').querySelector('img')?.getAttribute('src')).toBe('blob:http://localhost/combo-3');
    expect(boton('fv-combo-4').querySelector('img')).toBeNull();
  });

  it('con un solo combo activo ya viene elegido y el cursor queda en la cédula: vender es teclear y Enter', async () => {
    crear({ combos: [comboDeEjemplo()] });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(pantalla.comboId()).toBe(3);
    expect(boton('fv-combo-3').getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(campo('fv-cedula'));
  });

  it('con varios combos no se enfoca la cédula al abrir (el teclado taparía los botones): primero se toca el combo', async () => {
    crear();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(document.activeElement).not.toBe(campo('fv-cedula'));
  });

  it('sin combos activos lo dice y manda a la pestaña Combos; nada de vender', () => {
    crear({ combos: [] });
    expect(texto()).toContain('Todavía no hay combos activos');
    expect(raiz().querySelector('a[href$="/combos"]')).not.toBeNull();
    expect(campo('fv-cedula')).toBeNull();
  });

  it('si la carga falla lo muestra (sin red: «Sin conexión») y «Volver a intentar» la repite', () => {
    fixture = TestBed.createComponent(VentaFeria);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne(r => r.url === URL_COMBOS).error(new ProgressEvent('error'), { status: 0 });
    http.expectOne(URL_CONDICIONES);                // la otra mitad del forkJoin queda cancelada
    peticionResumen().error(new ProgressEvent('error'), { status: 0 });
    fixture.detectChanges();

    expect(texto()).toContain('Sin conexión');
    expect(texto()).toContain('No se pudieron cargar las ventas del día');
    expect(raiz().querySelectorAll('.fer-combo').length).toBe(0);

    pantalla.cargar();
    http.expectOne(r => r.url === URL_COMBOS).flush(combosDeEjemplo());
    http.expectOne(URL_CONDICIONES).flush(condicionesDeEjemplo());
    peticionResumen().flush(resumenDeEjemplo());
    fixture.detectChanges();
    expect(raiz().querySelectorAll('.fer-combo').length).toBe(3);
    expect(texto()).not.toContain('Sin conexión');
  });

  // ── Vender ────────────────────────────────────────────────────────────────────────────────────

  it('combo → cédula → Enter: una venta, con confirmación a la vista y el campo listo para la siguiente', async () => {
    crear();
    boton('fv-combo-3').click();
    fixture.detectChanges();
    expect(document.activeElement).toBe(campo('fv-cedula'));           // elegir el combo deja el cursor en la cédula
    expect(boton('fv-vender').disabled).toBeTrue();

    escribirCedula('1099999001');
    expect(boton('fv-vender').disabled).toBeFalse();
    expect(boton('fv-vender').textContent).toContain('$ 35.000');

    (raiz().querySelector('form.fer-cobro') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await microtareas();
    const req = peticionVenta();
    expect(req.request.body.combo_id).toBe(3);
    expect(req.request.body.numero_documento).toBe('1099999001');
    expect(req.request.body.cantidad).toBe(1);
    expect(req.request.body.cuotas).toBe(2);                             // las que dijo el servidor
    expect(req.request.body.feria).toBeNull();
    expect(req.request.body.sede).toBe('SOACHA');
    expect(req.request.body.clave_idempotencia).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    // Quién vende no viaja: lo pone el servidor desde la sesión.
    expect(Object.keys(req.request.body).sort()).toEqual(
      ['cantidad', 'clave_idempotencia', 'combo_id', 'cuotas', 'feria', 'numero_documento', 'sede']);

    await responder(req, ventaRealizada());
    const refresco = peticionResumen();                                  // los totales del día se actualizan solos
    refresco.flush(resumenDeEjemplo({ totales: { ventas: 3, unidades: 4, monto: 190000, personas: 3, anuladas: 1, monto_anulado: 35000 } }));
    fixture.detectChanges();

    expect(texto()).toContain('Venta registrada');
    expect(texto()).toContain('ANA MARIA PEREZ GOMEZ');
    expect(texto()).toContain('Combo aseo');
    expect(texto()).toContain('$ 35.000');
    expect(texto()).toContain('Cupo restante');
    expect(texto()).toContain('$ 565.000');
    expect(texto()).toContain('FER-261111-0001');
    expect(raiz().querySelector('#fv-total-ventas')?.textContent).toBe('3');

    // Lista para la siguiente persona: mismo combo, campo vacío y con el cursor.
    expect(campo('fv-cedula').value).toBe('');
    expect(pantalla.cedula()).toBe('');
    expect(pantalla.comboId()).toBe(3);
    expect(document.activeElement).toBe(campo('fv-cedula'));
    expect(sede.oficinaParaRegistrar).not.toHaveBeenCalled();           // en una oficina normal no se pregunta nada
  });

  it('al enviar la venta siguiente desaparece la confirmación de la anterior (no se lee como si fuera de esta)', async () => {
    crear({ combos: [comboDeEjemplo()] });
    escribirCedula('1099999001');
    await tocarVender();
    await responder(peticionVenta(), ventaRealizada());
    peticionResumen().flush(resumenDeEjemplo());
    fixture.detectChanges();
    expect(texto()).toContain('Venta registrada');

    escribirCedula('52000111');
    expect(texto()).toContain('Consultando 52000111');                   // al teclear otra cédula, lo de arriba es de ella
    await tocarVender();
    fixture.detectChanges();
    expect(texto()).not.toContain('Venta registrada');                   // en vuelo: ya no
    expect(texto()).toContain('Registrando la venta');
    expect(texto()).toContain('52000111 · Combo aseo');
    expect(boton('fv-vender').textContent).toContain('Vendiendo');
    await responder(peticionVenta(), ventaRealizada({ venta_id: 46, persona: { nombre: 'LUIS ROJAS', numero_documento: '52000111' } }));
    peticionResumen().flush(resumenDeEjemplo());
    fixture.detectChanges();
    expect(texto()).toContain('Venta registrada');
    expect(raiz().querySelector('.fer-nombre')?.textContent).toContain('LUIS ROJAS');
  });

  // ── Quién es y su cupo, mientras se teclea (el panel de la persona del servidor) ─────────────

  it('al dejar de teclear consulta UNA vez el panel con el valor del combo y muestra nombre, cupo y si le alcanza', async () => {
    crear({ combos: [comboDeEjemplo()] });
    pantalla.esperaVistaPrevia = 0;
    for (const parcial of ['10', '1099', '109999', '1099999001']) escribirCedula(parcial);   // tecleando
    expect(texto()).toContain('Consultando 1099999001');
    await temporizadores();
    const req = http.expectOne(r => r.url === URL_PANEL('1099999001'));    // una sola, la de la cédula completa
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('tipo_operacion')).toBe('FERIA');
    expect(req.request.params.get('monto')).toBe('35000');
    expect(req.request.params.get('cuotas')).toBe('2');
    req.flush(panelDeEjemplo());
    fixture.detectChanges();

    expect(raiz().querySelector('#fv-previa')).not.toBeNull();
    expect(texto()).toContain('Antes de vender');
    expect(texto()).toContain('ANA MARIA PEREZ GOMEZ');
    expect(texto()).toContain('Cupo disponible');
    expect(texto()).toContain('$ 600.000');                               // tal como lo da el servidor
    expect(raiz().querySelector('#fv-previa-veredicto')?.textContent).toContain('Le alcanza');
    expect(document.activeElement).toBe(campo('fv-cedula'));              // el cursor no se mueve de la cédula
  });

  it('si no le alcanza (o está bloqueada) lo dice antes de vender, con el motivo del servidor; vender sigue siendo posible', async () => {
    crear({ combos: [comboDeEjemplo()] });
    pantalla.esperaVistaPrevia = 0;
    escribirCedula('1099999001');
    await temporizadores();
    http.expectOne(r => r.url === URL_PANEL('1099999001')).flush(panelDeEjemplo(
      { persona: { nombre: 'ANA MARIA PEREZ GOMEZ', activo: true, bloqueado: true, temporal: null } },
      { aprobado: false, motivo: 'El empleado esta bloqueado: debe carné.', cupo_disponible: 20000 }));
    fixture.detectChanges();
    expect(raiz().querySelector('#fv-previa-veredicto')?.textContent).toContain('No le alcanza');
    expect(texto()).toContain('Bloqueada');
    expect(texto()).toContain('El empleado esta bloqueado: debe carné.');
    expect(boton('fv-vender').disabled).toBeFalse();                      // decide el servidor al registrar
  });

  it('avisa de compras web sin reflejar y de movimientos de hoy (doble punto de venta)', async () => {
    crear({ combos: [comboDeEjemplo()] });
    pantalla.esperaVistaPrevia = 0;
    escribirCedula('1099999001');
    await temporizadores();
    http.expectOne(r => r.url === URL_PANEL('1099999001')).flush(panelDeEjemplo(
      { hoy: { cantidad: 2, monto: 155000, sedes: ['SOACHA', 'FUNZA'] } },
      { ejecutado_sin_reflejar: 120000, cupo_descontando_ejecutado: 480000 }));
    fixture.detectChanges();
    expect(texto()).toContain('Ya compró $ 120.000 en la web');
    expect(texto()).toContain('descontándolo: $ 480.000');
    expect(texto()).toContain('Hoy ya tiene 2 movimientos por $ 155.000 (SOACHA, FUNZA)');
  });

  it('cambiar la cantidad vuelve a consultar con el valor nuevo sin esconder a la persona', async () => {
    crear({ combos: [comboDeEjemplo()] });
    pantalla.esperaVistaPrevia = 0;
    escribirCedula('1099999001');
    await temporizadores();
    http.expectOne(r => r.url === URL_PANEL('1099999001')).flush(panelDeEjemplo());
    fixture.detectChanges();

    pantalla.cambiarCantidad(1);
    fixture.detectChanges();
    expect(texto()).toContain('ANA MARIA PEREZ GOMEZ');                  // sigue a la vista
    expect(texto()).toContain('Actualizando');
    await temporizadores();
    const req = http.expectOne(r => r.url === URL_PANEL('1099999001'));
    expect(req.request.params.get('monto')).toBe('70000');
    req.flush(panelDeEjemplo());
    fixture.detectChanges();
    expect(texto()).not.toContain('Actualizando');
  });

  it('vender antes de que llegue la consulta la cancela: una sola venta y ninguna respuesta vieja encima', async () => {
    crear({ combos: [comboDeEjemplo()] });
    pantalla.esperaVistaPrevia = 0;
    escribirCedula('1099999001');
    await tocarVender();                                                  // Enter de inmediato
    await temporizadores();
    http.expectNone(r => r.url === URL_PANEL('1099999001'));              // el temporizador se canceló
    await responder(peticionVenta(), ventaRealizada());
    peticionResumen().flush(resumenDeEjemplo());
    fixture.detectChanges();
    expect(texto()).toContain('Venta registrada');
    expect(raiz().querySelector('#fv-previa')).toBeNull();

    // Y si la consulta ya había salido, su respuesta tardía se descarta.
    escribirCedula('52000111');
    await temporizadores();
    const tardia = http.expectOne(r => r.url === URL_PANEL('52000111'));
    await tocarVender();
    expect(tardia.cancelled).toBeTrue();
    await responder(peticionVenta(), ventaRealizada({ venta_id: 46, persona: { nombre: 'LUIS ROJAS', numero_documento: '52000111' } }));
    peticionResumen().flush(resumenDeEjemplo());
    fixture.detectChanges();
    expect(raiz().querySelector('.fer-nombre')?.textContent).toContain('LUIS ROJAS');
  });

  it('cédula que no está en tesorería o consulta caída: lo dice sin impedir la venta', async () => {
    crear({ combos: [comboDeEjemplo()] });
    pantalla.esperaVistaPrevia = 0;
    escribirCedula('7771234');
    await temporizadores();
    http.expectOne(r => r.url === URL_PANEL('7771234')).flush({ existe: false, numero_documento: '7771234', mensaje: 'La persona no está registrada en tesorería.' });
    fixture.detectChanges();
    expect(texto()).toContain('7771234 no está en tesorería');

    escribirCedula('77712345');
    await temporizadores();
    http.expectOne(r => r.url === URL_PANEL('77712345')).error(new ProgressEvent('error'), { status: 0 });
    fixture.detectChanges();
    expect(texto()).toContain('No se pudo consultar el cupo de 77712345');
    expect(texto()).toContain('Puedes vender igual');
    expect(boton('fv-vender').disabled).toBeFalse();

    escribirCedula('');
    expect(raiz().querySelector('#fv-previa')).toBeNull();               // sin cédula, nada que mostrar
  });

  it('el doble toque (o Enter repetido) hace UNA sola petición', async () => {
    crear({ combos: [comboDeEjemplo()] });
    escribirCedula('1099999001');
    void pantalla.vender();
    void pantalla.vender();
    void pantalla.vender();
    await microtareas();
    const req = peticionVenta();                                         // expectOne: si hubiera dos, fallaría
    await responder(req, ventaRealizada());
    peticionResumen().flush(resumenDeEjemplo());
  });

  it('sin red NO hay éxito falso: se ve el error, la cédula se conserva y «Reintentar» manda la MISMA clave', async () => {
    crear({ combos: [comboDeEjemplo()] });
    escribirCedula('1099999001');
    await tocarVender();
    const primera = peticionVenta();
    const clave = primera.request.body.clave_idempotencia;
    primera.error(new ProgressEvent('error'), { status: 0 });
    await microtareas();
    peticionResumen().error(new ProgressEvent('error'), { status: 0 });   // intenta ver si quedó hecha
    fixture.detectChanges();

    expect(texto()).toContain('Sin conexión: no llegó respuesta');
    expect(texto()).toContain('no se cobra dos veces');
    expect(texto()).not.toContain('Venta registrada');
    expect(pantalla.ultima()).toBeNull();
    expect(campo('fv-cedula').value).toBe('1099999001');

    boton('fv-reintentar').click();
    await microtareas();
    const segunda = peticionVenta();
    expect(segunda.request.body.clave_idempotencia).toBe(clave);         // el servidor reconoce que es la misma venta
    await responder(segunda, ventaRealizada({ reintento: true }));
    peticionResumen().flush(resumenDeEjemplo());
    fixture.detectChanges();
    expect(texto()).toContain('ya estaba registrada (no se cobró dos veces)');

    // La venta siguiente, aunque sea a la misma cédula y combo, es otra operación: otra clave.
    escribirCedula('1099999001');
    await tocarVender();
    const tercera = peticionVenta();
    expect(tercera.request.body.clave_idempotencia).not.toBe(clave);
    await responder(tercera, ventaRealizada({ venta_id: 43 }));
    peticionResumen().flush(resumenDeEjemplo());
  });

  // ── ROJO de L-T-C2: «Reintentar» nunca vende a OTRA persona ─────────────────────────────────

  it('ROJO: con la venta en vuelo la cédula, el combo, la cantidad y las cuotas quedan quietos', async () => {
    crear();
    boton('fv-combo-3').click();
    fixture.detectChanges();
    escribirCedula('1099999001');
    await tocarVender();
    fixture.detectChanges();
    const req = peticionVenta();

    expect(campo('fv-cedula').readOnly).toBeTrue();
    escribirCedula('52000111');                                           // la cajera ya teclea a la siguiente
    expect(pantalla.cedula()).toBe('1099999001');
    expect(campo('fv-cedula').value).toBe('1099999001');
    expect(boton('fv-combo-4').disabled).toBeTrue();
    pantalla.elegirCombo(combosDeEjemplo()[1]);
    pantalla.cambiarCantidad(1);
    pantalla.elegirCuotas(1);
    expect(pantalla.comboId()).toBe(3);
    expect(pantalla.cantidad()).toBe(1);
    expect(pantalla.cuotas()).toBe(2);

    await responder(req, ventaRealizada());
    peticionResumen().flush(resumenDeEjemplo());
    fixture.detectChanges();
    expect(campo('fv-cedula').readOnly).toBeFalse();                      // terminada: lista para la siguiente
  });

  it('ROJO: tras un resultado incierto, «Reintentar» reenvía EXACTAMENTE la venta congelada aunque se intente teclear otra persona', async () => {
    crear();
    boton('fv-combo-3').click();
    fixture.detectChanges();
    escribirCedula('1099999001');
    pantalla.cambiarCantidad(1);                                          // 2 combos
    await tocarVender();
    const primera = peticionVenta();
    const enviada = { ...primera.request.body };
    primera.flush({ error: 'Bad gateway' }, { status: 502, statusText: 'Bad Gateway' });
    await microtareas();
    peticionResumen().flush(resumenDeEjemplo());
    fixture.detectChanges();

    expect(pantalla.rechazo()?.incierto).toBeTrue();
    expect(texto()).toContain('Venta pendiente: 1099999001 · Combo aseo × 2 · $ 70.000');
    // Lo que antes vendía a B: teclear otra cédula, otro combo, otra cantidad… no cambia la venta pendiente.
    escribirCedula('52000111');
    pantalla.elegirCombo(combosDeEjemplo()[1]);
    pantalla.cambiarCantidad(-1);
    expect(pantalla.cedula()).toBe('1099999001');
    expect(campo('fv-cedula').readOnly).toBeTrue();
    expect(texto()).toContain('La cédula queda fija hasta «Reintentar» o «Atender a otra persona».');

    boton('fv-reintentar').click();
    await microtareas();
    const segunda = peticionVenta();
    expect(segunda.request.body).toEqual(enviada);                       // misma cédula, combo, cantidad, cuotas, feria, oficina y CLAVE
    await responder(segunda, ventaRealizada({ reintento: true, cantidad: 2, monto: 70000 }));
    peticionResumen().flush(resumenDeEjemplo());
    fixture.detectChanges();
    expect(pantalla.congelada()).toBeNull();
    expect(texto()).toContain('ya estaba registrada (no se cobró dos veces)');
  });

  it('ROJO: un 500 sin código, un error que no es HTTP o un 2xx sin la venta son inciertos: nada de «inténtalo de nuevo» con el formulario vivo', async () => {
    crear({ combos: [comboDeEjemplo()] });
    escribirCedula('1099999001');
    await tocarVender();
    const primera = peticionVenta();
    const clave = primera.request.body.clave_idempotencia;
    await responder(primera, { error: 'Error interno del servidor' }, { status: 500, statusText: 'Server Error' });
    peticionResumen().flush(resumenDeEjemplo());
    fixture.detectChanges();
    expect(pantalla.rechazo()?.incierto).toBeTrue();
    expect(texto()).toContain('No se sabe si la venta quedó registrada');

    boton('fv-reintentar').click();
    await microtareas();
    const segunda = peticionVenta();
    expect(segunda.request.body.clave_idempotencia).toBe(clave);
    await responder(segunda, null as unknown as object);                 // 2xx vacío: no confirma nada
    peticionResumen().flush(resumenDeEjemplo());
    fixture.detectChanges();
    expect(pantalla.ultima()).toBeNull();
    expect(pantalla.rechazo()?.incierto).toBeTrue();
    expect(pantalla.cedula()).toBe('1099999001');                         // ni se limpia la cédula ni se olvida la clave
    boton('fv-reintentar').click();
    await microtareas();
    const tercera = peticionVenta();
    expect(tercera.request.body.clave_idempotencia).toBe(clave);
    await responder(tercera, ventaRealizada({ reintento: true }));
    peticionResumen().flush(resumenDeEjemplo());

    expect(describirRechazo({ estado: -1, codigo: null, mensaje: 'x', datos: {}, sinConexion: false, sinPermiso: false },
      '1', comboDeEjemplo()).incierto).toBeTrue();
  });

  it('ROJO: «Atender a otra persona» con un incierto primero busca esa cédula en las ventas de hoy y pide confirmar; solo entonces la suelta', async () => {
    crear({ combos: [comboDeEjemplo()] });
    escribirCedula('1099999001');
    await tocarVender();
    const primera = peticionVenta();
    primera.error(new ProgressEvent('error'), { status: 0 });
    await microtareas();
    peticionResumen().flush(resumenDeEjemplo());
    fixture.detectChanges();

    const dialogo = spyOn(Swal, 'fire').and.resolveTo({ isConfirmed: false } as any);
    boton('fv-otra-persona').click();
    await microtareas();
    const busqueda = http.expectOne(r => r.url === URL_VENTAS && r.method === 'GET');
    expect(busqueda.request.params.get('q')).toBe('1099999001');
    busqueda.flush({ items: [], total: 0 });
    expect((dialogo.calls.mostRecent().args[0] as any).text).toContain('mira en «Ventas de hoy»');
    fixture.detectChanges();
    expect(pantalla.congelada()).not.toBeNull();                          // «Volver a la venta»: sigue pendiente
    expect(pantalla.cedula()).toBe('1099999001');

    dialogo.and.resolveTo({ isConfirmed: true } as any);
    boton('fv-otra-persona').click();
    await microtareas();
    http.expectOne(r => r.url === URL_VENTAS && r.method === 'GET').flush({ items: [], total: 0 });
    fixture.detectChanges();
    expect(pantalla.congelada()).toBeNull();
    expect(pantalla.cedula()).toBe('');
    expect(campo('fv-cedula').readOnly).toBeFalse();

    // La siguiente venta es otra operación: otra clave.
    escribirCedula('52000111');
    await tocarVender();
    const otra = peticionVenta();
    expect(otra.request.body.numero_documento).toBe('52000111');
    expect(otra.request.body.clave_idempotencia).not.toBe(primera.request.body.clave_idempotencia);
    await responder(otra, ventaRealizada({ venta_id: 44 }));
    peticionResumen().flush(resumenDeEjemplo());
  });

  it('ROJO: si el servidor dice que no quedó (otra caja operaba, OPERACION_OCUPADA), se reintenta la misma; atender a otra no pregunta', async () => {
    crear({ combos: [comboDeEjemplo()] });
    escribirCedula('1099999001');
    await tocarVender();
    const primera = peticionVenta();
    await responder(primera, { ok: false, codigo: 'OPERACION_OCUPADA',
      error: 'La operación no se pudo completar porque otra caja estaba operando a la vez. Inténtalo de nuevo.' },
      { status: 409, statusText: 'Conflict' });
    expect(texto()).toContain('Otra caja estaba operando a la vez');
    expect(pantalla.rechazo()?.reintentable).toBeTrue();
    expect(pantalla.rechazo()?.incierto).toBeFalse();

    const dialogo = spyOn(Swal, 'fire');
    boton('fv-otra-persona').click();
    await microtareas();
    fixture.detectChanges();
    expect(dialogo).not.toHaveBeenCalled();
    expect(pantalla.congelada()).toBeNull();
  });

  it('ROJO: salir de la pestaña con una venta en vuelo o incierta lo impide o pregunta (guard de la ruta)', async () => {
    crear({ combos: [comboDeEjemplo()] });
    expect(await (ventaSinCerrar as any)(pantalla)).toBeTrue();           // nada pendiente: sale

    escribirCedula('1099999001');
    await tocarVender();
    const dialogo = spyOn(Swal, 'fire').and.resolveTo({ isConfirmed: false } as any);
    expect(await (ventaSinCerrar as any)(pantalla)).toBeFalse();          // en vuelo: no
    peticionVenta().error(new ProgressEvent('error'), { status: 0 });
    await microtareas();
    peticionResumen().flush(resumenDeEjemplo());
    fixture.detectChanges();

    const salida = (ventaSinCerrar as any)(pantalla) as Promise<boolean>;
    await microtareas();
    http.expectOne(r => r.url === URL_VENTAS && r.method === 'GET').flush({ items: [], total: 0 });
    expect(await salida).toBeFalse();                                     // incierta y no confirmó: se queda
    expect(dialogo).toHaveBeenCalledTimes(2);
  });

  it('cedulaTecleada: solo cifras, el «.0» de Excel y los puntos de miles; lo demás no se entiende', () => {
    expect(cedulaTecleada('1099999001')).toBe('1099999001');
    expect(cedulaTecleada(' 1099 999 001 ')).toBe('1099999001');
    expect(cedulaTecleada('12345678.0')).toBe('12345678');
    expect(cedulaTecleada('12345678,00')).toBe('12345678');
    expect(cedulaTecleada('1.005.851.505')).toBe('1005851505');
    expect(cedulaTecleada('52.000')).toBe('52000');                    // miles, no «52» con ceros
    expect(cedulaTecleada('12345678.000')).toBeNull();                 // ni miles ni el «.0» de Excel
    expect(cedulaTecleada('12345678.5')).toBeNull();
    expect(cedulaTecleada('1234567-8')).toBeNull();
    expect(cedulaTecleada('AB123456')).toBeNull();
    expect(cedulaTecleada('')).toBe('');
  });

  it('sin cupo: lo dice en grande, con la persona y cuánto cupo tiene; no vende y deja la cédula para corregir', async () => {
    crear({ combos: [comboDeEjemplo()] });
    escribirCedula('1099999001');
    await tocarVender();
    await responder(peticionVenta(), rechazoDelMotor('SIN_CUPO'), { status: 409, statusText: 'Conflict' });

    expect(texto()).toContain('Sin cupo');
    expect(texto()).toContain('ANA MARIA PEREZ GOMEZ · 1099999001');
    expect(texto()).toContain('Le quedan $ 20.000 de cupo y esta venta vale $ 35.000.');
    expect(texto()).not.toContain('Venta registrada');
    expect(pantalla.rechazo()?.cupoDisponible).toBe(20000);
    expect(pantalla.rechazo()?.reintentable).toBeFalse();
    expect(boton('fv-reintentar')).toBeNull();
    expect(campo('fv-cedula').value).toBe('1099999001');
    expect(document.activeElement).toBe(campo('fv-cedula'));

    // Al teclear otra cédula el rechazo anterior desaparece.
    escribirCedula('52000111');
    expect(pantalla.rechazo()).toBeNull();
  });

  it('cada rechazo tiene su título: persona retirada, bloqueada, cuotas, otra regla, combo retirado, sin permiso', () => {
    const combo = comboDeEjemplo();
    const error = (estado: number, cuerpo: Record<string, unknown>) => ({
      estado, codigo: (cuerpo['codigo'] as string) ?? null, mensaje: (cuerpo['error'] as string) ?? 'Mensaje del servidor',
      datos: cuerpo, sinConexion: estado === 0, sinPermiso: estado === 403,
    });
    const titulo = (estado: number, cuerpo: Record<string, unknown>) => describirRechazo(error(estado, cuerpo), '1099999001', combo).titulo;

    expect(titulo(409, rechazoDelMotor('PERSONA_INACTIVA'))).toBe('Persona retirada');
    expect(titulo(409, rechazoDelMotor('PERSONA_BLOQUEADA'))).toBe('Persona bloqueada');
    expect(titulo(409, rechazoDelMotor('PERSONA_NO_HABILITADA'))).toBe('A esta persona no se le puede vender');
    expect(titulo(409, rechazoDelMotor('CUOTAS'))).toBe('Ese número de cuotas no se permite');
    expect(titulo(409, rechazoDelMotor('REGLA'))).toBe('Las reglas de tesorería no permiten esta venta');
    expect(titulo(409, { codigo: 'COMBO_INACTIVO', error: 'El combo está desactivado.' })).toBe('Ese combo ya no se vende');
    expect(titulo(409, { codigo: 'VENTA_EN_CURSO', error: 'Hay otra operación en curso.' })).toBe('La venta no terminó');
    expect(titulo(400, { codigo: 'CANTIDAD_INVALIDA', error: 'La cantidad debe estar entre 1 y 10.' })).toBe('Revisa los datos de la venta');
    expect(titulo(403, {})).toBe('Tu usuario no puede vender en feria');
    expect(titulo(503, {})).toBe('El servidor no respondió con claridad');

    // El detalle de un rechazo de reglas es el texto que escribió el servidor, tal cual.
    const bloqueada = describirRechazo(error(409, rechazoDelMotor('PERSONA_BLOQUEADA', { error: 'El empleado esta bloqueado: debe carné.' })), '1099999001', combo);
    expect(bloqueada.detalle).toBe('El empleado esta bloqueado: debe carné.');
    expect(bloqueada.persona).toBe('ANA MARIA PEREZ GOMEZ · 1099999001');
    // Reintentar solo se ofrece cuando repetir es seguro y sirve.
    expect(describirRechazo(error(0, {}), '1', combo).reintentable).toBeTrue();
    expect(describirRechazo(error(409, { codigo: 'VENTA_EN_CURSO' }), '1', combo).reintentable).toBeTrue();
    expect(describirRechazo(error(409, rechazoDelMotor('SIN_CUPO')), '1', combo).reintentable).toBeFalse();
  });

  it('cédula que no existe: lo dice; si existe con la X de extranjería, se vende a esa en un toque', async () => {
    crear({ combos: [comboDeEjemplo()] });
    escribirCedula('7771234');
    await tocarVender();
    await responder(peticionVenta(), {
      ok: false, codigo: 'PERSONA_NO_EXISTE', error: 'La persona 7771234 no está registrada en tesorería.',
      numero_documento: '7771234', sugerencia: { numero_documento: 'X7771234', nombre: 'DANI EXTRANJERO' },
    }, { status: 404, statusText: 'Not Found' });

    expect(texto()).toContain('Esa cédula no está en tesorería');
    expect(texto()).toContain('X7771234');
    expect(texto()).toContain('DANI EXTRANJERO');

    boton('fv-sugerencia').click();
    await microtareas();
    const req = peticionVenta();
    expect(req.request.body.numero_documento).toBe('X7771234');
    await responder(req, ventaRealizada({ persona: { nombre: 'DANI EXTRANJERO', numero_documento: 'X7771234' } }));
    peticionResumen().flush(resumenDeEjemplo());
    fixture.detectChanges();
    expect(texto()).toContain('Venta registrada');
    expect(texto()).toContain('DANI EXTRANJERO');
  });

  it('si el combo dejó de venderse mientras tanto, lo dice y vuelve a pedir la lista', async () => {
    crear({ combos: [comboDeEjemplo()] });
    escribirCedula('1099999001');
    await tocarVender();
    await responder(peticionVenta(), { ok: false, codigo: 'COMBO_INACTIVO', error: 'El combo «Combo aseo» está desactivado: ya no se vende.' },
      { status: 409, statusText: 'Conflict' });
    http.expectOne(r => r.url === URL_COMBOS).flush([]);
    http.expectOne(URL_CONDICIONES).flush(condicionesDeEjemplo());
    peticionResumen().flush(resumenDeEjemplo());
    fixture.detectChanges();
    expect(pantalla.comboId()).toBeNull();
    expect(texto()).toContain('Todavía no hay combos activos');
  });

  it('sin combo elegido no vende: pide tocarlo primero', async () => {
    crear();
    escribirCedula('1099999001');
    await tocarVender();
    fixture.detectChanges();
    http.expectNone(URL_VENTAS);
    expect(texto()).toContain('Toca primero el combo');
    boton('fv-combo-4').click();
    fixture.detectChanges();
    expect(texto()).not.toContain('Toca primero el combo');
  });

  it('avisos del servidor (compras web sin reflejar) y cupo sin tope se muestran junto a la confirmación', async () => {
    crear({ combos: [comboDeEjemplo()] });
    escribirCedula('1099999001');
    await tocarVender();
    await responder(peticionVenta(), ventaRealizada({
      cupo_restante: null, con_excepcion_de_rol: true,
      advertencias: ['Ya se llevó $ 120.000 en compras web que aún no están en su saldo; descontándolas le quedarían $ 0.'],
    }));
    peticionResumen().flush(resumenDeEjemplo());
    fixture.detectChanges();
    expect(texto()).toContain('compras web que aún no están en su saldo');
    expect(texto()).toContain('sin tope');
    expect(texto()).toContain('excepción de rol');
  });

  // ── Cantidad, cuotas y teclado ────────────────────────────────────────────────────────────────

  it('cantidad: de 1 al máximo del servidor; el total del botón y lo que viaja lo reflejan; vuelve a 1 tras vender', async () => {
    crear({ combos: [comboDeEjemplo()], condiciones: { cantidad_maxima: 3 } });
    pantalla.cambiarCantidad(-1);
    expect(pantalla.cantidad()).toBe(1);
    pantalla.cambiarCantidad(1);
    pantalla.cambiarCantidad(1);
    pantalla.cambiarCantidad(1);
    pantalla.cambiarCantidad(1);
    expect(pantalla.cantidad()).toBe(3);
    escribirCedula('1099999001');
    expect(boton('fv-vender').textContent).toContain('$ 105.000');

    await tocarVender();
    const req = peticionVenta();
    expect(req.request.body.cantidad).toBe(3);
    await responder(req, ventaRealizada({ cantidad: 3, monto: 105000 }));
    peticionResumen().flush(resumenDeEjemplo());
    fixture.detectChanges();
    expect(texto()).toContain('× 3');
    expect(pantalla.cantidad()).toBe(1);
  });

  it('cuotas: las opciones van de 1 al máximo que diga el servidor (ningún número quemado) y vuelven a las suyas tras vender', async () => {
    crear({ combos: [comboDeEjemplo()], condiciones: { cuotas_maximas: 6, cuotas_por_defecto: 2 } });
    expect(raiz().querySelectorAll('.autz-cuota').length).toBe(6);
    expect(pantalla.cuotas()).toBe(2);
    pantalla.elegirCuotas(5);
    escribirCedula('1099999001');
    await tocarVender();
    const req = peticionVenta();
    expect(req.request.body.cuotas).toBe(5);
    await responder(req, ventaRealizada({ cuotas: 5 }));
    peticionResumen().flush(resumenDeEjemplo());
    expect(pantalla.cuotas()).toBe(2);
  });

  it('si la regla solo deja una cuota, no se pregunta por cuotas', () => {
    crear({ condiciones: { cuotas_maximas: 1, cuotas_por_defecto: 1 } });
    expect(raiz().querySelectorAll('.autz-cuota').length).toBe(0);
  });

  it('teclado numérico por defecto (solo dígitos); para extranjería se pasa a letras y admite X1234567', () => {
    crear({ combos: [comboDeEjemplo()] });
    expect(campo('fv-cedula').getAttribute('inputmode')).toBe('numeric');
    escribirCedula('1.099.999.001');                                     // puntos de miles: se quitan
    expect(campo('fv-cedula').value).toBe('1099999001');
    expect(pantalla.cedula()).toBe('1099999001');
    escribirCedula('12345678.0');                                        // el «.0» de Excel al copiar un número
    expect(pantalla.cedula()).toBe('12345678');
    expect(campo('fv-cedula').value).toBe('12345678');
    // ROJO: lo que no se entiende NO se «arregla» juntando cifras (12345678.5 no es 123456785).
    escribirCedula('12345678.5');
    expect(pantalla.cedula()).toBe('');
    expect(texto()).toContain('«12345678.5» no es un número de cédula');
    expect(boton('fv-vender').disabled).toBeTrue();
    escribirCedula('1.099-999 001x');
    expect(pantalla.cedula()).toBe('');
    escribirCedula('1099999001');
    expect(pantalla.cedula()).toBe('1099999001');
    expect(raiz().querySelector('#fv-cedula-ilegible')).toBeNull();

    boton('fv-letras').click();
    fixture.detectChanges();
    expect(campo('fv-cedula').getAttribute('inputmode')).toBe('text');
    escribirCedula('x1234567');
    expect(pantalla.cedula()).toBe('X1234567');
    expect(document.activeElement).toBe(campo('fv-cedula'));
    escribirCedula('9.123 456-789');                                     // una ficha antigua guardada con punto
    expect(pantalla.cedula()).toBe('9.123456789');

    escribirCedula('12');
    expect(boton('fv-vender').disabled).toBeTrue();                      // menos de tres caracteres no es una cédula
  });

  // ── Feria y oficina: se fijan una vez ─────────────────────────────────────────────────────────

  it('el nombre de la feria se recuerda en la sesión, viaja en cada venta y filtra los totales del día', async () => {
    crear({ combos: [comboDeEjemplo()] });
    const feria = campo('fv-feria');
    feria.value = '  Feria   de Madrid ';
    feria.dispatchEvent(new Event('change'));
    const filtrado = peticionResumen();
    expect(filtrado.request.params.get('feria')).toBe('Feria de Madrid');
    filtrado.flush(resumenDeEjemplo({ feria: 'Feria de Madrid' }));
    fixture.detectChanges();
    expect(texto()).toContain('Hoy en «Feria de Madrid»');
    expect(TestBed.inject(SesionFeria).feria()).toBe('Feria de Madrid');
    expect(sessionStorage.getItem(SesionFeria.CLAVE)).toContain('Feria de Madrid');

    escribirCedula('1099999001');
    await tocarVender();
    const req = peticionVenta();
    expect(req.request.body.feria).toBe('Feria de Madrid');
    await responder(req, ventaRealizada());
    expect(peticionResumen().request.params.get('feria')).toBe('Feria de Madrid');

    // El mismo nombre otra vez no vuelve a pedir nada.
    feria.dispatchEvent(new Event('change'));
    http.expectNone(URL_RESUMEN);
  });

  it('una pantalla abierta después (o recargada) ya trae la feria recordada', () => {
    sessionStorage.setItem(SesionFeria.CLAVE, JSON.stringify({ feria: 'Feria Funza', oficina: null }));
    fixture = TestBed.createComponent(VentaFeria);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne(r => r.url === URL_COMBOS).flush(combosDeEjemplo());
    http.expectOne(URL_CONDICIONES).flush(condicionesDeEjemplo());
    const resumen = peticionResumen();
    expect(resumen.request.params.get('feria')).toBe('Feria Funza');
    resumen.flush(resumenDeEjemplo());
    fixture.detectChanges();
    expect(campo('fv-feria').value).toBe('Feria Funza');
  });

  it('desde una sede transversal pregunta la oficina UNA vez y la recuerda para las ventas siguientes', async () => {
    TestBed.resetTestingModule();
    sede = sedeDePrueba('FUNZA', true);
    await TestBed.configureTestingModule({
      imports: [VentaFeria],
      providers: [
        provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(),
        provideRouter([]), { provide: SedeScopeService, useValue: sede },
        { provide: ImpresionLibranza, useValue: libranza },
        { provide: ComercializadoraApi, useValue: { oficinas: () => of(oficinasFeria) } },
        { provide: ImagenesCombos, useValue: imagenes },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    crear({ combos: [comboDeEjemplo()] });
    expect(texto()).toContain('Oficina de las ventas');

    for (const documento of ['1099999001', '52000111']) {
      escribirCedula(documento);
      await tocarVender();
      const req = peticionVenta();
      expect(req.request.body.sede).toBe('FUNZA');
      await responder(req, ventaRealizada());
      peticionResumen().flush(resumenDeEjemplo());
    }
    expect(sede.oficinaParaRegistrar).toHaveBeenCalledTimes(1);
  });

  // ── Últimas ventas y anulación ────────────────────────────────────────────────────────────────

  it('las últimas ventas muestran «Anular» solo a quien puede (lo dice el servidor) y nunca en una ya anulada', () => {
    crear();
    const filas = Array.from(raiz().querySelectorAll('.fer-fila'));
    expect(filas.length).toBe(3);
    expect(filas[0].querySelector('.fer-anular')?.textContent).toContain('Anular');
    expect(filas[2].querySelector('button')).toBeNull();                   // anulada: ni anular ni libranza
    expect(filas[2].textContent).toContain('Anulada: Cédula equivocada');
    fixture.destroy();

    crear({ condiciones: { puede_administrar: false } });
    expect(raiz().querySelectorAll('.fer-fila .fer-anular').length).toBe(0);
    expect(raiz().querySelectorAll('.fer-fila .fer-libranza-fila').length).toBe(2);   // la libranza sí, a quien vende
  });

  it('anular: pide el motivo, lo manda y refresca el día; quién anula no viaja', async () => {
    crear();
    const dialogo = spyOn(Swal, 'fire').and.resolveTo({ isConfirmed: true, value: '  Cédula equivocada ' } as any);
    void pantalla.anular(ventaDeEjemplo({ id: 42, codigo: 'FER-261111-0002', nombre: 'LUIS ROJAS' }));
    await microtareas();
    const req = http.expectOne(`${URL_VENTAS}/42/anular`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ motivo: 'Cédula equivocada' });
    req.flush({ ok: true, venta_id: 42, estado: 'ANULADA' });
    await microtareas();
    peticionResumen().flush(resumenDeEjemplo({ ultimas: [] }));
    fixture.detectChanges();

    expect(dialogo).toHaveBeenCalledTimes(1);
    expect(texto()).toContain('Se anuló la venta FER-261111-0002 de LUIS ROJAS');
    expect(texto()).toContain('Todavía no hay ventas');
  });

  it('anular: si se cancela el diálogo no pasa nada; si el servidor dice 403, se explica quién puede', async () => {
    crear();
    const dialogo = spyOn(Swal, 'fire').and.resolveTo({ isConfirmed: false } as any);
    await pantalla.anular(ventaDeEjemplo());
    http.expectNone(`${URL_VENTAS}/41/anular`);

    dialogo.and.returnValues(
      Promise.resolve({ isConfirmed: true, value: 'Cédula equivocada' } as any),
      Promise.resolve({ isConfirmed: true } as any));
    void pantalla.anular(ventaDeEjemplo());
    await microtareas();
    http.expectOne(`${URL_VENTAS}/41/anular`).flush({ message: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });
    await microtareas();
    expect(dialogo.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ title: 'No tienes permiso para anular' }));
    expect(pantalla.anulando()).toBeNull();

    // Una venta ya anulada ni siquiera abre el diálogo.
    dialogo.calls.reset();
    await pantalla.anular(ventaDeEjemplo({ estado: 'ANULADA' }));
    expect(dialogo).not.toHaveBeenCalled();
  });

  it('buscar en las ventas de hoy: va al listado del servidor (con la feria escrita) y «Ver las últimas» lo deshace', () => {
    crear();
    const buscar = campo('fv-buscar');
    buscar.value = '  52000111 ';
    buscar.dispatchEvent(new Event('input'));
    pantalla.buscarVentas();
    const req = http.expectOne(r => r.url === URL_VENTAS && r.method === 'GET');
    expect(req.request.params.get('q')).toBe('52000111');
    expect(req.request.params.get('por_pagina')).toBe('50');
    expect(req.request.params.has('feria')).toBeFalse();
    expect(req.request.params.has('fecha')).toBeFalse();                 // «hoy» lo pone el servidor
    req.flush({ items: [ventaDeEjemplo({ id: 7, codigo: 'FER-261111-0007', nombre: 'LUIS ROJAS', numero_documento: '52000111' })],
      total: 61, pagina: 0, por_pagina: 50 });
    fixture.detectChanges();

    expect(raiz().querySelectorAll('.fer-fila').length).toBe(1);
    expect(raiz().querySelector('#fv-encontradas')?.textContent).toContain('61');
    expect(raiz().querySelector('#fv-encontradas')?.textContent).toContain('afina la búsqueda');
    expect(raiz().querySelector('.fer-fila .fer-anular')?.textContent).toContain('Anular');   // se puede anular desde el resultado

    boton('fv-quitar-busqueda').click();
    fixture.detectChanges();
    http.expectNone(r => r.url === URL_VENTAS);
    expect(raiz().querySelectorAll('.fer-fila').length).toBe(3);         // otra vez las últimas
    expect(raiz().querySelector('#fv-encontradas')).toBeNull();
  });

  it('una búsqueda sin resultados o que falla lo dice, sin tocar las cifras del día', () => {
    crear();
    pantalla.busqueda.set('nadie');
    pantalla.buscarVentas();
    http.expectOne(r => r.url === URL_VENTAS && r.method === 'GET').flush({ items: [], total: 0, pagina: 0, por_pagina: 50 });
    fixture.detectChanges();
    expect(texto()).toContain('Ninguna venta de hoy coincide');
    expect(raiz().querySelector('#fv-total-ventas')?.textContent).toBe('2');

    pantalla.buscarVentas();
    http.expectOne(r => r.url === URL_VENTAS && r.method === 'GET').error(new ProgressEvent('error'), { status: 0 });
    fixture.detectChanges();
    expect(texto()).toContain('No hay conexión con el servidor');
  });

  it('«Actualizar» vuelve a pedir el día y descarta una respuesta vieja que llegue después', () => {
    crear();
    pantalla.refrescarDia();
    const vieja = peticionResumen();
    pantalla.refrescarDia();
    const nueva = peticionResumen();
    nueva.flush(resumenDeEjemplo({ totales: { ventas: 9, unidades: 9, monto: 1, personas: 9, anuladas: 0, monto_anulado: 0 } }));
    vieja.flush(resumenDeEjemplo({ totales: { ventas: 1, unidades: 1, monto: 1, personas: 1, anuladas: 0, monto_anulado: 0 } }));
    fixture.detectChanges();
    expect(raiz().querySelector('#fv-total-ventas')?.textContent).toBe('9');
  });

  // ── Lote 2: teclado de mostrador y libranza ──────────────────────────────────────────────────

  const tecla = (opciones: KeyboardEventInit, destino: EventTarget = document): KeyboardEvent => {
    const evento = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...opciones });
    destino.dispatchEvent(evento);
    fixture.detectChanges();
    return evento;
  };

  it('teclado: Alt+2 elige el segundo combo y deja el cursor en la cédula; un Alt+número sin combo no hace nada', () => {
    crear();
    const evento = tecla({ code: 'Digit2', key: '2', altKey: true });
    expect(evento.defaultPrevented).toBeTrue();
    expect(pantalla.comboId()).toBe(combosDeEjemplo()[1].id);
    expect(document.activeElement).toBe(campo('fv-cedula'));
    expect(raiz().querySelector(`#fv-combo-${combosDeEjemplo()[1].id}`)?.getAttribute('aria-keyshortcuts')).toBe('Alt+2');
    expect(texto()).toContain('Alt+1');

    const sinCombo = tecla({ code: 'Digit9', key: '9', altKey: true });  // solo hay 3 combos
    expect(sinCombo.defaultPrevented).toBeFalse();
    expect(pantalla.comboId()).toBe(combosDeEjemplo()[1].id);
    const sinAlt = tecla({ code: 'Digit1', key: '1' });                     // sin Alt es una cifra de la cédula
    expect(sinAlt.defaultPrevented).toBeFalse();
    expect(pantalla.comboId()).toBe(combosDeEjemplo()[1].id);
    expect(numeroDeAtajo({ altKey: true, code: 'Numpad3' })).toBe(3);
    expect(numeroDeAtajo({ altKey: true, code: 'Digit0' })).toBeNull();
  });

  it('teclado: con una venta en vuelo, Alt+número no cambia el combo', async () => {
    crear();
    boton('fv-combo-3').click();
    fixture.detectChanges();
    escribirCedula('1099999001');
    await tocarVender();
    fixture.detectChanges();
    const req = peticionVenta();
    tecla({ code: 'Digit2', key: '2', altKey: true });
    expect(pantalla.comboId()).toBe(3);
    await responder(req, ventaRealizada());
    peticionResumen().flush(resumenDeEjemplo());
  });

  it('teclado: «+» y «−» en la cédula cambian la cantidad sin escribirse; Esc borra la cédula', () => {
    crear();
    boton('fv-combo-3').click();
    fixture.detectChanges();
    escribirCedula('1099999001');
    const mas = tecla({ key: '+' }, campo('fv-cedula'));
    expect(mas.defaultPrevented).toBeTrue();
    expect(pantalla.cantidad()).toBe(2);
    expect(pantalla.cedula()).toBe('1099999001');
    tecla({ key: '-' }, campo('fv-cedula'));
    tecla({ key: '-' }, campo('fv-cedula'));                              // no baja de 1
    expect(pantalla.cantidad()).toBe(1);
    const esc = tecla({ key: 'Escape' }, campo('fv-cedula'));
    expect(esc.defaultPrevented).toBeTrue();
    expect(pantalla.cedula()).toBe('');
    expect(campo('fv-cedula').value).toBe('');
    expect(pantalla.previa()).toBeNull();
    expect(raiz().querySelector('#fv-teclas')?.textContent).toContain('Esc');
  });

  it('libranza: tras vender, «Imprimir libranza» (o Alt+L) la pide con la transacción de ESA venta; la venta no cambia', async () => {
    crear();
    boton('fv-combo-3').click();
    fixture.detectChanges();
    escribirCedula('1099999001');
    await tocarVender();
    await responder(peticionVenta(), ventaRealizada());
    peticionResumen().flush(resumenDeEjemplo());
    fixture.detectChanges();

    boton('fv-libranza').click();
    await microtareas();
    expect(libranza.imprimir).toHaveBeenCalledOnceWith(10000700, { salida: 'imprimir' });
    tecla({ code: 'KeyL', key: 'l', altKey: true });
    await microtareas();
    expect(libranza.imprimir).toHaveBeenCalledTimes(2);
    expect(pantalla.ultima()?.venta_id).toBe(41);
    expect(document.activeElement).toBe(campo('fv-cedula'));              // y sigue la fila
  });

  it('libranza: si no se puede imprimir lo dice, sin tocar la venta; las anuladas no la ofrecen', async () => {
    const dialogo = spyOn(Swal, 'fire').and.resolveTo({ isConfirmed: true } as any);
    libranza.imprimir.and.rejectWith(new Error('sin datos'));
    crear({ resumen: { ultimas: [ventaDeEjemplo({ id: 7, estado: 'ANULADA', transaccion_id: 555 }), ventaDeEjemplo({ id: 8, transaccion_id: 556 })] } as any });
    const botones = Array.from(raiz().querySelectorAll<HTMLButtonElement>('.fer-libranza-fila'));
    expect(botones.length).toBe(1);                                       // solo la activa
    botones[0].click();
    await microtareas();
    expect(libranza.imprimir).toHaveBeenCalledOnceWith(556, { salida: 'imprimir' });
    expect(dialogo).toHaveBeenCalled();
    expect((dialogo.calls.mostRecent().args[0] as any).title).toBe('No se imprimió la libranza');
    expect(pantalla.imprimiendo()).toBeNull();
  });

  // ── L-T-C2c: la venta descuenta inventario por oficina ───────────────────────────────────────

  const oficina = (id: number, nombre: string, destino: string): Oficina => ({
    id, nombre, destino, encargado_nombre: null, encargado_correo: null, activa: true, tiene_correo: false });

  it('L-T-C2c: sugiere la oficina de la sede, la manda como oficina_id (y entra en la clave); «No descontar» no la manda', async () => {
    oficinasFeria = [oficina(1, 'Soacha', 'SOACHA'), oficina(3, 'Suba', 'SUBA')];
    crear();
    const selector = raiz().querySelector('#fv-oficina-inv') as HTMLSelectElement;
    expect(selector).not.toBeNull();
    expect(selector.options[selector.selectedIndex].textContent).toContain('Soacha (tu sede)');
    boton('fv-combo-3').click();
    fixture.detectChanges();
    escribirCedula('1099999001');
    await tocarVender();
    const primera = peticionVenta();
    expect(primera.request.body.oficina_id).toBe(1);
    await responder(primera, ventaRealizada());
    peticionResumen().flush(resumenDeEjemplo());
    fixture.detectChanges();

    pantalla.elegirOficinaInventario('3');
    escribirCedula('1099999001');
    await tocarVender();
    const segunda = peticionVenta();
    expect(segunda.request.body.oficina_id).toBe(3);
    expect(segunda.request.body.clave_idempotencia).not.toBe(primera.request.body.clave_idempotencia);
    await responder(segunda, ventaRealizada());
    peticionResumen().flush(resumenDeEjemplo());

    pantalla.elegirOficinaInventario('0');
    escribirCedula('1099999001');
    await tocarVender();
    const tercera = peticionVenta();
    expect('oficina_id' in tercera.request.body).toBeFalse();
    await responder(tercera, ventaRealizada());
    peticionResumen().flush(resumenDeEjemplo());
  });

  it('L-T-C2c: sin oficinas (servidor sin el lote) no hay selector y el cuerpo es el de siempre', async () => {
    crear();
    expect(raiz().querySelector('#fv-oficina-inv')).toBeNull();
    boton('fv-combo-3').click();
    fixture.detectChanges();
    escribirCedula('1099999001');
    await tocarVender();
    const req = peticionVenta();
    expect('oficina_id' in req.request.body).toBeFalse();
    await responder(req, ventaRealizada());
    peticionResumen().flush(resumenDeEjemplo());
  });

  it('L-T-C2c: vendida sin existencias (AVISAR) se avisa; sin stock en ESTRICTO no se vende y se dice qué falta', async () => {
    oficinasFeria = [oficina(1, 'Soacha', 'SOACHA')];
    crear();
    boton('fv-combo-3').click();
    fixture.detectChanges();
    escribirCedula('1099999001');
    await tocarVender();
    await responder(peticionVenta(), ventaRealizada({ inventario: { estado: 'NEGATIVO', oficina_id: 1, faltantes: [{ sku: 'PRD-1', faltante: 2 }] } }));
    peticionResumen().flush(resumenDeEjemplo());
    fixture.detectChanges();
    expect(raiz().querySelector('#fv-aviso-inventario')?.textContent).toContain('Se vendió sin existencias en Soacha: faltan 2 de PRD-1');

    escribirCedula('52000111');
    await tocarVender();
    await responder(peticionVenta(), { ok: false, codigo: 'STOCK_INSUFICIENTE', error: 'Sin existencias', oficina_id: 1,
      faltantes: [{ sku: 'PRD-1', pedido: 2, faltante: 2 }] }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(pantalla.rechazo()?.titulo).toBe('No hay existencias en la oficina');
    expect(pantalla.rechazo()?.detalle).toContain('Faltan 2 de PRD-1');
    expect(pantalla.congelada()).toBeNull();                              // claro: no se vendió, se puede corregir
    expect(campo('fv-cedula').readOnly).toBeFalse();
  });

  it('L-T-C2c: anular dice si la mercancía volvió al inventario', async () => {
    crear();
    spyOn(Swal, 'fire').and.resolveTo({ isConfirmed: true, value: 'Cédula equivocada' } as any);
    void pantalla.anular(ventaDeEjemplo({ id: 42, codigo: 'FER-261111-0002', nombre: 'LUIS ROJAS' }));
    await microtareas();
    http.expectOne(`${URL_VENTAS}/42/anular`).flush({ ok: true, venta_id: 42, estado: 'ANULADA', inventario_devuelto: true });
    await microtareas();
    peticionResumen().flush(resumenDeEjemplo({ ultimas: [] }));
    fixture.detectChanges();
    expect(texto()).toContain('La mercancía volvió al inventario de la oficina.');
  });

  it('avisoDeInventario: NEGATIVO avisa, SIN_OFICINA informa, lo demás no dice nada', () => {
    expect(avisoDeInventario({ estado: 'APLICADO', faltantes: [] }, 'Suba')).toBeNull();
    expect(avisoDeInventario(null, null)).toBeNull();
    expect(avisoDeInventario({ estado: 'SIN_OFICINA' }, null)?.tono).toBe('info');
    expect(avisoDeInventario({ estado: 'NEGATIVO', faltantes: [] }, null)?.texto).toContain('en la oficina');
  });
});
