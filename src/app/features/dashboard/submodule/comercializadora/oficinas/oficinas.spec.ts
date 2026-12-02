import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';

import { environment } from '@/environments/environment';
import { microtareas, oficinaDeEjemplo, oficinasDeEjemplo } from '../pruebas/datos-de-prueba';
import { OficinasComercializadora } from './oficinas';
import { sinMiniTablero } from '../pruebas/mini-tablero-doble';

const URL = `${environment.apiUrl}/gestion_tesoreria/v2/comercializadora/oficinas`;

describe('OficinasComercializadora (encargado y correo de cada oficina)', () => {
  let fixture: ComponentFixture<OficinasComercializadora>;
  let pantalla: OficinasComercializadora;
  let http: HttpTestingController;

  const elemento = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => elemento().textContent ?? '';
  const campo = (id: string): HTMLInputElement => elemento().querySelector(`#${id}`) as HTMLInputElement;
  const escribir = (id: string, valor: string) => {
    const c = campo(id);
    c.value = valor;
    c.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const lista = (): TestRequest => http.expectOne(r => r.url === URL && r.method === 'GET');

  const crear = async (oficinas = oficinasDeEjemplo()) => {
    fixture = TestBed.createComponent(OficinasComercializadora);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    lista().flush(oficinas);
    await microtareas();
    fixture.detectChanges();
  };

  beforeEach(async () => {
    sinMiniTablero(OficinasComercializadora);
    await TestBed.configureTestingModule({
      imports: [OficinasComercializadora],
      providers: [
        provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(),
        provideNoopAnimations(), provideRouter([]),
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    // C-A2 (ronda 3): el bloque de correos de aviso carga lo suyo; estas pruebas no lo miran.
    http.match(r => r.url.includes('/mercados/avisos-correo')).forEach(r => r.flush({
      activo: true, correos_servidor: true, correos_generales: [], oficinas: [], maximo_por_lista: 10,
    }));
    http.verify();
    fixture?.destroy();
  });

  it('lista las oficinas con su encargado y avisa de las activas que no tienen correo', async () => {
    await crear();
    const t = texto();
    expect(t).toContain('Soacha');
    expect(t).toContain('Karen Vargas');
    expect(t).toContain('soacha.encargada@tuapo.co');
    expect(t).toContain('Zipaquirá');
    // La oficina sin correo se distingue en su estado (vale igual en vista de tabla y de tarjetas).
    expect(t).toContain('Activa · sin correo');
    expect(pantalla.sinCorreo()).toBe(1);
    expect(t).toContain('Hay 1 oficina activa sin correo de encargado');
  });

  it('crear una oficina manda nombre, encargado y correo; la sede solo si se escribió', async () => {
    await crear();
    pantalla.nueva();
    fixture.detectChanges();
    escribir('of-nombre', '  Madrid ');
    escribir('of-encargado', 'Luisa Rojas');
    escribir('of-correo', 'madrid@tuapo.co');
    expect(pantalla.destinoResultante()).toBe('MADRID');

    const guardando = pantalla.guardar();
    const req = http.expectOne(r => r.url === URL && r.method === 'POST');
    expect(req.request.body).toEqual({
      nombre: 'Madrid', encargado_nombre: 'Luisa Rojas', encargado_correo: 'madrid@tuapo.co', activa: true,
    });
    req.flush({ ok: true, ...oficinaDeEjemplo({ id: 9, nombre: 'Madrid', destino: 'MADRID' }) });
    await microtareas();
    lista().flush([...oficinasDeEjemplo(), oficinaDeEjemplo({ id: 9, nombre: 'Madrid', destino: 'MADRID' })]);
    await guardando;
    fixture.detectChanges();

    expect(pantalla.editando()).toBeNull();
    expect(texto()).toContain('Se creó la oficina «Madrid».');
    expect(pantalla.oficinas().length).toBe(4);
  });

  it('con otra sede de inventario (FACA_PRIMERA) la manda en `destino`', async () => {
    await crear();
    pantalla.nueva();
    fixture.detectChanges();
    escribir('of-nombre', 'Facatativá Primera');
    escribir('of-destino', 'faca_primera');
    expect(pantalla.destinoResultante()).toBe('FACA_PRIMERA');

    const guardando = pantalla.guardar();
    const req = http.expectOne(r => r.url === URL && r.method === 'POST');
    expect(req.request.body.destino).toBe('faca_primera');
    req.flush({ ok: true, ...oficinaDeEjemplo({ id: 10, nombre: 'Facatativá Primera', destino: 'FACA_PRIMERA' }) });
    await microtareas();
    lista().flush(oficinasDeEjemplo());
    await guardando;
  });

  it('no guarda con el nombre vacío, un correo que no es correo o una sede de más de 20 letras', async () => {
    await crear();
    pantalla.nueva();
    fixture.detectChanges();

    await pantalla.guardar();
    fixture.detectChanges();
    expect(texto()).toContain('Escribe el nombre de la oficina.');

    escribir('of-nombre', 'Oficina Administrativa Central');
    expect(pantalla.errorDestino()).toContain('máximo 20 letras');
    escribir('of-nombre', 'Madrid');
    escribir('of-correo', 'sin-arroba');
    expect(pantalla.errorCorreo()).toContain('no parece un correo');
    await pantalla.guardar();

    http.expectNone(r => r.method === 'POST');
  });

  it('editar manda los cambios por PUT y no toca la sede de inventario', async () => {
    await crear();
    pantalla.editar(pantalla.oficinas()[1]);
    fixture.detectChanges();
    expect(campo('of-destino-fijo').disabled).toBeTrue();
    expect(campo('of-destino-fijo').value).toBe('SUBA');
    escribir('of-encargado', 'Pedro Gómez');
    escribir('of-correo', 'suba@tuapo.co');

    const guardando = pantalla.guardar();
    const req = http.expectOne(r => r.url === `${URL}/3` && r.method === 'PUT');
    expect(req.request.body).toEqual({
      nombre: 'Suba', encargado_nombre: 'Pedro Gómez', encargado_correo: 'suba@tuapo.co', activa: true,
    });
    expect(Object.keys(req.request.body)).not.toContain('destino');
    req.flush({ ok: true, ...oficinaDeEjemplo({ id: 3, nombre: 'Suba', destino: 'SUBA', encargado_nombre: 'Pedro Gómez', encargado_correo: 'suba@tuapo.co' }) });
    await microtareas();
    lista().flush(oficinasDeEjemplo());
    await guardando;
    fixture.detectChanges();
    expect(texto()).toContain('Se guardaron los cambios de «Suba».');
  });

  it('quitar el correo (campo vacío) manda null, y desactivar manda activa:false', async () => {
    await crear();
    pantalla.editar(pantalla.oficinas()[0]);
    fixture.detectChanges();
    escribir('of-correo', '');
    pantalla.activa.set(false);

    const guardando = pantalla.guardar();
    const req = http.expectOne(r => r.url === `${URL}/1` && r.method === 'PUT');
    expect(req.request.body.encargado_correo).toBeNull();
    expect(req.request.body.activa).toBeFalse();
    req.flush({ ok: true, ...oficinaDeEjemplo({ activa: false, encargado_correo: null, tiene_correo: false }) });
    await microtareas();
    lista().flush(oficinasDeEjemplo());
    await guardando;
  });

  it('si el servidor rechaza (oficina repetida) muestra su mensaje y deja el formulario abierto', async () => {
    await crear();
    pantalla.nueva();
    fixture.detectChanges();
    escribir('of-nombre', 'Zipaquira');

    const guardando = pantalla.guardar();
    http.expectOne(r => r.url === URL && r.method === 'POST').flush(
      { ok: false, codigo: 'OFICINA_YA_EXISTE', error: 'Ya existe la oficina «Zipaquirá» para la sede ZIPAQUIRÁ.' },
      { status: 409, statusText: 'Conflict' });
    await guardando;
    fixture.detectChanges();

    expect(pantalla.editando()).toBe('nueva');
    expect(texto()).toContain('No se guardó la oficina');
    expect(texto()).toContain('Ya existe la oficina «Zipaquirá» para la sede ZIPAQUIRÁ.');
  });

  it('sin respuesta clara (502) no afirma «No se guardó»: dice que no se sabe', async () => {
    await crear();
    pantalla.nueva();
    fixture.detectChanges();
    escribir('of-nombre', 'Madrid');

    const guardando = pantalla.guardar();
    http.expectOne(r => r.url === URL && r.method === 'POST').flush('', { status: 502, statusText: 'Bad Gateway' });
    await guardando;
    fixture.detectChanges();
    expect(texto()).toContain('No se sabe si se guardó la oficina');
    expect(texto()).not.toContain('No se guardó la oficina');
  });

  it('un doble clic en guardar manda una sola petición', async () => {
    await crear();
    pantalla.nueva();
    fixture.detectChanges();
    escribir('of-nombre', 'Madrid');

    const primera = pantalla.guardar();
    const segunda = pantalla.guardar();
    const peticiones = http.match(r => r.url === URL && r.method === 'POST');
    expect(peticiones.length).toBe(1);
    peticiones[0].flush({ ok: true, ...oficinaDeEjemplo({ id: 9, nombre: 'Madrid', destino: 'MADRID' }) });
    await microtareas();
    lista().flush(oficinasDeEjemplo());
    await Promise.all([primera, segunda]);
  });

  it('sin red al cargar lo dice y deja reintentar; con 403 explica que no tiene permiso', async () => {
    fixture = TestBed.createComponent(OficinasComercializadora);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    lista().error(new ProgressEvent('error'), { status: 0 });
    await microtareas();
    fixture.detectChanges();
    expect(pantalla.error()?.sinConexion).toBeTrue();
    expect(texto()).toContain('No se pudieron cargar las oficinas');
    expect(texto()).toContain('No hay conexión con el servidor');

    const reintento = pantalla.cargar();
    lista().flush({ message: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });
    await reintento;
    fixture.detectChanges();
    expect(pantalla.sinPermiso()).toBeTrue();
    expect(texto()).toContain('Tu usuario no puede ver las oficinas');
    expect(elemento().querySelector('app-tabla-estandar')).toBeNull();
  });
});
