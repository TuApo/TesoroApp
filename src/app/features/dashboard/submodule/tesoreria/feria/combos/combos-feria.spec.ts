import { ChangeDetectionStrategy, Component, input, provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';

import { environment } from '@/environments/environment';
import { ErrorVisible } from '../../autorizaciones/utiles/errores';
import { combosDeEjemplo, comboDeEjemplo, condicionesDeEjemplo, imagenDeEjemplo, microtareas } from '../pruebas/datos-de-prueba';
import { ComboFeria, CondicionesFeria, ImagenCombo } from '../servicios/feria-api';
import { CombosFeria, MENSAJE_SIN_PERMISO_COMBOS } from './combos-feria';
import { ComposicionComboFeria } from './composicion-combo';
import { ImagenReducida, MENSAJE_IMAGEN_ILEGIBLE } from './reducir-imagen';

/** El editor de composición tiene sus propias pruebas y consulta el servidor al montarse: aquí va hueco. */
@Component({ changeDetection: ChangeDetectionStrategy.OnPush, selector: 'app-tes-feria-composicion', standalone: true, template: '' })
class ComposicionDePrueba {
  readonly combo = input<ComboFeria | null>(null);
  readonly puedeEditar = input(true);
}

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/feria`;
const URL_COMBOS = `${BASE}/combos`;
const URL_CONDICIONES = `${BASE}/condiciones`;
const URL_IMAGENES = `${BASE}/combos/imagenes`;
const URL_IMAGEN = (id: number) => `${BASE}/combos/${id}/imagen`;

/** La foto ya achicada que devuelve `reducirImagen` (en node no hay canvas: se finge). */
const fotoReducida = (nombre = 'combo-bebe.jpg'): ImagenReducida =>
  ({ blob: new Blob(['jpeg-de-prueba'], { type: 'image/jpeg' }), nombre, tipo: 'image/jpeg', ancho: 800, alto: 600 });

describe('CombosFeria (los combos que se venden en la feria)', () => {
  let fixture: ComponentFixture<CombosFeria>;
  let pantalla: CombosFeria;
  let http: HttpTestingController;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => raiz().textContent ?? '';
  const campo = (id: string): HTMLInputElement => raiz().querySelector(`#${id}`) as HTMLInputElement;
  const boton = (id: string): HTMLButtonElement => raiz().querySelector(`#${id}`) as HTMLButtonElement;
  const nombres = (): string[] => Array.from(raiz().querySelectorAll('.fc-combo .fc-combo__nombre')).map(e => (e.textContent ?? '').trim());

  /** Responde qué combos tienen imagen y entrega cada una (como blob). `sin-lote`: el servidor no tiene la ruta. */
  const entregarImagenes = (imagenes: ImagenCombo[] | 'sin-lote' = []) => {
    const lista = http.expectOne(URL_IMAGENES);
    if (imagenes === 'sin-lote') {
      lista.flush({ message: 'Method Not Allowed' }, { status: 405, statusText: 'Method Not Allowed' });
      return;
    }
    lista.flush(imagenes);
    for (const i of imagenes) {
      const descarga = http.expectOne(r => r.url === URL_IMAGEN(i.combo_id) && r.method === 'GET');
      expect(descarga.request.responseType).toBe('blob');
      expect(descarga.request.params.get('v')).toBe(String(i.version));
      descarga.flush(new Blob([`imagen-${i.combo_id}-v${i.version}`], { type: 'image/jpeg' }));
    }
  };

  const crear = (opciones: { combos?: ComboFeria[]; condiciones?: Partial<CondicionesFeria>; imagenes?: ImagenCombo[] | 'sin-lote' } = {}) => {
    fixture = TestBed.createComponent(CombosFeria);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    const combos = http.expectOne(r => r.url === URL_COMBOS && r.method === 'GET');
    const condiciones = http.expectOne(URL_CONDICIONES);
    combos.flush(opciones.combos ?? combosDeEjemplo());
    condiciones.flush(condicionesDeEjemplo(opciones.condiciones));
    entregarImagenes(opciones.imagenes);
    fixture.detectChanges();
    return { combos, condiciones };
  };

  /** Elige una foto en «Elegir imagen» (el achicado se finge: devuelve `reducida` o lanza ese error). */
  const elegirFoto = async (reducida: ImagenReducida | Error = fotoReducida()) => {
    pantalla.reducir = jasmine.createSpy('reducir').and.callFake(async () => {
      if (reducida instanceof Error) throw reducida;
      return reducida;
    });
    const entrada = campo('fc-imagen');
    Object.defineProperty(entrada, 'files', { configurable: true, value: [new File(['foto-original'], 'IMG_2041.jpg', { type: 'image/jpeg' })] });
    entrada.dispatchEvent(new Event('change'));
    await microtareas();
    fixture.detectChanges();
  };

  const miniatura = (comboId: number): HTMLImageElement | null =>
    raiz().querySelector(`#fc-combo-${comboId} .fc-miniatura img`) as HTMLImageElement | null;
  const previa = (): HTMLImageElement | null => raiz().querySelector('#fc-imagen-previa') as HTMLImageElement | null;

  const escribir = (id: string, valor: string) => {
    const c = campo(id);
    c.value = valor;
    c.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };

  /** Como teclea una persona: una tecla cada vez, con su evento `input`. */
  const teclear = (id: string, texto: string) => {
    const c = campo(id);
    c.dispatchEvent(new Event('focus'));
    c.value = '';
    for (const tecla of texto) {
      c.value += tecla;
      c.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    }
  };

  const salir = (id: string) => {
    campo(id).dispatchEvent(new Event('blur'));
    fixture.detectChanges();
  };

  const enviar = async () => {
    (raiz().querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await microtareas();
    fixture.detectChanges();
  };

  beforeEach(async () => {
    TestBed.overrideComponent(CombosFeria, {
      remove: { imports: [ComposicionComboFeria] },
      add: { imports: [ComposicionDePrueba] },
    });
    await TestBed.configureTestingModule({
      imports: [CombosFeria],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    // C-A5 (ronda 3): lo que lleva cada combo se carga aparte; estas pruebas no lo miran.
    http.match(r => r.url.includes('/comercializadora/feria-combos/contenido')).forEach(r => r.flush({ combos: {} }));
    http.verify();
    fixture?.destroy();
  });

  it('al abrir pide TODOS los combos (activos e inactivos) y los pinta en el orden de los botones', () => {
    const r = crear({ combos: [...combosDeEjemplo(), comboDeEjemplo({ id: 9, nombre: 'Ancheta 2025', activo: false, orden: 4 })] });
    expect(r.combos.request.params.has('activos')).toBeFalse();
    expect(nombres()).toEqual(['Combo aseo', 'Combo mercado', 'Combo útiles', 'Ancheta 2025']);
    expect(texto()).toContain('3 activos de 4');
    expect(texto()).toContain('$ 120.000');
    expect(raiz().querySelector('#fc-combo-9')?.textContent).toContain('Inactivo');
    expect(boton('fc-nuevo')).not.toBeNull();
  });

  it('sin combos lo dice y propone crear el primero', () => {
    crear({ combos: [] });
    expect(texto()).toContain('Todavía no hay combos');
    expect(texto()).toContain('Nuevo combo');
  });

  it('error de carga a la vista, con reintento', () => {
    fixture = TestBed.createComponent(CombosFeria);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne(r => r.url === URL_COMBOS).error(new ProgressEvent('error'), { status: 0 });
    http.expectOne(URL_CONDICIONES);
    http.expectOne(URL_IMAGENES).error(new ProgressEvent('error'), { status: 0 });
    fixture.detectChanges();
    expect(texto()).toContain('Sin conexión');

    pantalla.cargar();
    http.expectOne(r => r.url === URL_COMBOS).flush(combosDeEjemplo());
    http.expectOne(URL_CONDICIONES).flush(condicionesDeEjemplo());
    entregarImagenes();
    fixture.detectChanges();
    expect(nombres().length).toBe(3);
  });

  it('crear: valida con los límites del servidor, manda nombre, categoría, precio y descripción, y lo añade a la lista', async () => {
    crear();
    boton('fc-nuevo').click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(document.activeElement).toBe(campo('fc-nombre'));
    expect(campo('fc-nombre').getAttribute('maxlength')).toBe('35');     // el largo lo dice el servidor

    // Vacío no se envía.
    await enviar();
    http.expectNone(r => r.method === 'POST');
    expect(texto()).toContain('Escribe el nombre del combo.');
    expect(texto()).toContain('Escribe el precio del combo.');

    escribir('fc-nombre', '  Combo bebé ');
    escribir('fc-categoria', 'Aseo');
    escribir('fc-precio', '6000000');
    expect(campo('fc-precio').value).toBe('6000000');                   // mientras se escribe no se toca
    salir('fc-precio');
    expect(campo('fc-precio').value).toBe('6.000.000');                 // al salir, con puntos de miles
    expect(texto()).toContain('Supera el máximo por operación');           // el tope es el del motor, no uno propio
    escribir('fc-precio', '62500');
    escribir('fc-descripcion', 'Pañales y crema');
    await enviar();

    const req = http.expectOne(r => r.url === URL_COMBOS && r.method === 'POST');
    expect(req.request.body).toEqual({ nombre: 'Combo bebé', categoria: 'Aseo', precio: 62500, descripcion: 'Pañales y crema' });
    req.flush(comboDeEjemplo({ id: 12, nombre: 'Combo bebé', precio: 62500, orden: 4 }));
    await microtareas();
    fixture.detectChanges();

    expect(nombres()).toEqual(['Combo aseo', 'Combo mercado', 'Combo útiles', 'Combo bebé']);
    expect(texto()).toContain('Se creó el combo «Combo bebé» a $ 62.500');
    expect(campo('fc-nombre')).toBeNull();                                // el formulario se cierra
  });

  it('ROJO: el precio con decimales NO se multiplica por 100 al teclearlo (regla única de montos)', async () => {
    crear();
    boton('fc-nuevo').click();
    fixture.detectChanges();
    escribir('fc-nombre', 'Combo bebé');

    // Antes: cada tecla reescribía el campo y «4800,00» terminaba en 480.000.
    teclear('fc-precio', '4800,00');
    expect(campo('fc-precio').value).toBe('4800,00');
    expect(fixture.componentInstance.precio()).toBe(4800);
    expect(texto()).toContain('Sin centavos: se toma $ 4.800.');
    salir('fc-precio');
    expect(campo('fc-precio').value).toBe('4.800');

    teclear('fc-precio', '62.50');
    expect(fixture.componentInstance.precio()).toBe(62);
    teclear('fc-precio', '1.250.000');
    expect(fixture.componentInstance.precio()).toBe(1250000);
    teclear('fc-precio', '$ 35.000');
    expect(fixture.componentInstance.precio()).toBe(35000);

    // Lo que se guarda es exactamente lo que dijo el aviso, aunque se envíe sin salir del campo (Enter).
    teclear('fc-precio', '4800,00');
    await enviar();
    const req = http.expectOne(r => r.url === URL_COMBOS && r.method === 'POST');
    expect(req.request.body.precio).toBe(4800);
    req.flush(comboDeEjemplo({ id: 13, nombre: 'Combo bebé', precio: 4800, orden: 4 }));
    await microtareas();
  });

  it('el doble envío del formulario crea UN solo combo', async () => {
    crear();
    pantalla.nuevo();
    fixture.detectChanges();
    escribir('fc-nombre', 'Combo bebé');
    escribir('fc-precio', '62500');
    void pantalla.guardar();
    void pantalla.guardar();
    await microtareas();
    http.expectOne(r => r.url === URL_COMBOS && r.method === 'POST').flush(comboDeEjemplo({ id: 12, nombre: 'Combo bebé' }));
    await microtareas();
  });

  it('editar: carga los datos, cambia el precio con PUT y avisa que lo vendido conserva su precio', async () => {
    crear();
    pantalla.editar(combosDeEjemplo()[0]);
    fixture.detectChanges();
    expect(campo('fc-nombre').value).toBe('Combo aseo');
    expect(campo('fc-precio').value).toBe('35.000');
    escribir('fc-precio', '38000');
    await enviar();

    const req = http.expectOne(`${URL_COMBOS}/3`);
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ nombre: 'Combo aseo', categoria: 'Aseo', precio: 38000, descripcion: 'Jabón, crema y papel' });
    req.flush(comboDeEjemplo({ precio: 38000 }));
    await microtareas();
    fixture.detectChanges();
    expect(texto()).toContain('«Combo aseo» ahora vale $ 38.000');
    expect(texto()).toContain('Las ventas ya hechas conservan su precio');
    expect(raiz().querySelector('#fc-combo-3')?.textContent).toContain('$ 38.000');
  });

  it('un rechazo del servidor al guardar (nombre repetido) se muestra y el formulario sigue abierto', async () => {
    crear();
    pantalla.nuevo();
    fixture.detectChanges();
    escribir('fc-nombre', 'Combo aseo');
    escribir('fc-precio', '1000');
    await enviar();
    http.expectOne(r => r.url === URL_COMBOS && r.method === 'POST').flush(
      { ok: false, codigo: 'COMBO_DUPLICADO', error: 'Ya hay un combo activo llamado «Combo aseo». Cámbiale el nombre o desactiva el otro.' },
      { status: 409, statusText: 'Conflict' });
    await microtareas();
    fixture.detectChanges();
    expect(texto()).toContain('Ya hay un combo activo llamado «Combo aseo»');
    expect(campo('fc-nombre').value).toBe('Combo aseo');
    expect(nombres().length).toBe(3);
  });

  it('desactivar y activar: POST al estado contrario y la lista lo refleja', async () => {
    crear();
    void pantalla.cambiarEstado(combosDeEjemplo()[0]);
    await microtareas();
    const req = http.expectOne(`${URL_COMBOS}/3/estado`);
    expect(req.request.body).toEqual({ activo: false });
    req.flush(comboDeEjemplo({ activo: false }));
    await microtareas();
    fixture.detectChanges();
    expect(raiz().querySelector('#fc-combo-3')?.textContent).toContain('Inactivo');
    expect(texto()).toContain('ya no aparece al vender');
    expect(texto()).toContain('2 activos de 3');

    void pantalla.cambiarEstado(pantalla.combos()[0]);
    await microtareas();
    const reactivar = http.expectOne(`${URL_COMBOS}/3/estado`);
    expect(reactivar.request.body).toEqual({ activo: true });
    reactivar.flush(comboDeEjemplo());
    await microtareas();
    fixture.detectChanges();
    expect(texto()).toContain('vuelve a venderse');
  });

  it('ordenar: mueve el combo, manda TODOS los ids en el orden nuevo y, si el servidor falla, vuelve al orden anterior', async () => {
    crear();
    void pantalla.mover(pantalla.combos()[2], -1);                        // «Combo útiles» sube un puesto
    fixture.detectChanges();
    expect(nombres()).toEqual(['Combo aseo', 'Combo útiles', 'Combo mercado']);   // se ve de inmediato
    await microtareas();
    const req = http.expectOne(`${URL_COMBOS}/orden`);
    expect(req.request.body).toEqual({ ids: [3, 5, 4] });
    req.flush([combosDeEjemplo()[0], combosDeEjemplo()[2], combosDeEjemplo()[1]]);
    await microtareas();
    fixture.detectChanges();
    expect(nombres()).toEqual(['Combo aseo', 'Combo útiles', 'Combo mercado']);

    void pantalla.mover(pantalla.combos()[0], 1);
    await microtareas();
    http.expectOne(`${URL_COMBOS}/orden`).error(new ProgressEvent('error'), { status: 0 });
    await microtareas();
    fixture.detectChanges();
    expect(nombres()).toEqual(['Combo aseo', 'Combo útiles', 'Combo mercado']);   // como estaba
    expect(texto()).toContain('Sin conexión');

    // El primero no sube y el último no baja: no hay petición.
    void pantalla.mover(pantalla.combos()[0], -1);
    void pantalla.mover(pantalla.combos()[2], 1);
    await microtareas();
    http.expectNone(`${URL_COMBOS}/orden`);
  });

  it('quien no administra ve los combos pero no los botones de cambiar, y se le explica por qué', () => {
    crear({ condiciones: { puede_administrar: false } });
    expect(nombres().length).toBe(3);
    expect(texto()).toContain('Solo consulta');
    expect(texto()).toContain(MENSAJE_SIN_PERMISO_COMBOS);
    expect(boton('fc-nuevo')).toBeNull();
    expect(raiz().querySelectorAll('.fc-acciones button, .fc-orden button').length).toBe(0);
  });

  it('si el servidor responde 403 a un cambio, la pestaña lo explica y queda de solo consulta', async () => {
    crear();                                                                // el servidor había dicho que sí podía
    pantalla.nuevo();
    fixture.detectChanges();
    escribir('fc-nombre', 'Combo bebé');
    escribir('fc-precio', '62500');
    await enviar();
    http.expectOne(r => r.url === URL_COMBOS && r.method === 'POST').flush({ message: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });
    await microtareas();
    fixture.detectChanges();

    expect(texto()).toContain(MENSAJE_SIN_PERMISO_COMBOS);
    expect(campo('fc-nombre')).toBeNull();
    expect(boton('fc-nuevo')).toBeNull();
    expect(nombres().length).toBe(3);
  });

  it('las categorías sugeridas juntan las que ya se usan con Aseo, Mercado y Útiles, sin repetir', () => {
    crear({ combos: [comboDeEjemplo({ categoria: 'Navidad' }), comboDeEjemplo({ id: 4, categoria: 'Aseo' }), comboDeEjemplo({ id: 5, categoria: null })] });
    expect(pantalla.categorias()).toEqual(['Aseo', 'Mercado', 'Navidad', 'Útiles']);
  });

  it('L-T-C2c: al editar un combo aparece «Qué lleva el combo» con ESE combo; al crear uno nuevo, no (aún no tiene id)', () => {
    crear();
    pantalla.nuevo();
    fixture.detectChanges();
    expect(fixture.debugElement.query(By.directive(ComposicionDePrueba))).toBeNull();
    pantalla.cancelar();
    pantalla.editar(combosDeEjemplo()[1]);
    fixture.detectChanges();
    const editor = fixture.debugElement.query(By.directive(ComposicionDePrueba)).componentInstance as ComposicionDePrueba;
    expect(editor.combo()?.id).toBe(combosDeEjemplo()[1].id);
    expect(editor.puedeEditar()).toBeTrue();
  });

  // ── Imagen por combo ──────────────────────────────────────────────────────────────────────────

  it('imagen: en la lista, miniatura del combo que la tiene (descargada una vez, con su versión); los demás, un icono gris', () => {
    crear({ imagenes: [imagenDeEjemplo({ combo_id: 4, version: 2 })] });
    expect(miniatura(4)?.getAttribute('src')).toMatch(/^blob:/);
    expect(miniatura(4)?.getAttribute('alt')).toBe('');                     // el nombre está al lado
    expect(miniatura(3)).toBeNull();
    expect(raiz().querySelector('#fc-combo-3 .fc-miniatura mat-icon')?.textContent).toContain('inventory_2');
    expect(raiz().querySelector('#fc-combo-5 .fc-miniatura.vacia')).not.toBeNull();
  });

  it('imagen al CREAR: se elige con vista previa y se sube AL GUARDAR, después del combo y con su id (multipart «imagen»)', async () => {
    crear();
    pantalla.nuevo();
    fixture.detectChanges();
    expect(texto()).toContain('Imagen (opcional)');
    expect(campo('fc-imagen').getAttribute('accept')).toBe('image/*');     // en el celular: cámara o galería
    expect(boton('fc-imagen-elegir').textContent).toContain('Elegir imagen');
    expect(boton('fc-imagen-quitar')).toBeNull();                         // todavía no hay nada que quitar

    escribir('fc-nombre', 'Combo bebé');
    escribir('fc-precio', '62500');
    await elegirFoto();
    expect(pantalla.reducir).toHaveBeenCalledTimes(1);
    expect(previa()?.getAttribute('src')).toMatch(/^blob:/);
    expect(texto()).toContain('Se sube al guardar');
    expect(boton('fc-imagen-quitar')).not.toBeNull();
    http.expectNone(r => r.url.includes('/imagen'));                      // elegirla no sube nada

    await enviar();
    const alta = http.expectOne(r => r.url === URL_COMBOS && r.method === 'POST');
    expect(alta.request.body).toEqual({ nombre: 'Combo bebé', categoria: null, precio: 62500, descripcion: null });
    http.expectNone(r => r.url.includes('/imagen'));                      // sin id todavía no hay a dónde subirla
    alta.flush(comboDeEjemplo({ id: 12, nombre: 'Combo bebé', categoria: null, precio: 62500, descripcion: null, orden: 4 }));
    await microtareas();
    fixture.detectChanges();

    const subida = http.expectOne(URL_IMAGEN(12));
    expect(subida.request.method).toBe('POST');
    const cuerpo = subida.request.body as FormData;
    expect(cuerpo instanceof FormData).toBeTrue();
    const parte = cuerpo.get('imagen') as File;
    expect(parte.name).toBe('combo-bebe.jpg');
    expect(parte.size).toBe(fotoReducida().blob.size);
    // Mientras sube: el botón quieto y lo dice.
    expect(boton('fc-guardar').disabled).toBeTrue();
    expect(boton('fc-guardar').textContent).toContain('Subiendo imagen…');
    expect(boton('fc-imagen-elegir').disabled).toBeTrue();

    subida.flush(imagenDeEjemplo({ combo_id: 12, version: 1 }));
    await microtareas();
    // Se vuelve a preguntar qué combos tienen imagen; la recién subida ya está en el equipo: no se descarga otra vez.
    http.expectOne(URL_IMAGENES).flush([imagenDeEjemplo({ combo_id: 12, version: 1 })]);
    http.expectNone(r => r.url === URL_IMAGEN(12) && r.method === 'GET');
    fixture.detectChanges();

    expect(texto()).toContain('Se creó el combo «Combo bebé» a $ 62.500');
    expect(texto()).toContain('Quedó con su imagen');
    expect(campo('fc-nombre')).toBeNull();
    expect(miniatura(12)?.getAttribute('src')).toMatch(/^blob:/);
  });

  it('imagen: si el combo se guardó pero la imagen no, lo dice claro, sigue con ESE combo y volver a guardar no crea otro', async () => {
    crear();
    pantalla.nuevo();
    fixture.detectChanges();
    escribir('fc-nombre', 'Combo bebé');
    escribir('fc-precio', '62500');
    await elegirFoto();
    await enviar();
    http.expectOne(r => r.url === URL_COMBOS && r.method === 'POST')
      .flush(comboDeEjemplo({ id: 12, nombre: 'Combo bebé', categoria: null, precio: 62500, descripcion: null, orden: 4 }));
    await microtareas();
    http.expectOne(URL_IMAGEN(12)).flush(
      { ok: false, codigo: 'IMAGEN_MUY_GRANDE', error: 'La imagen pesa más de 2 MB. Usa una foto más liviana.' },
      { status: 400, statusText: 'Bad Request' });
    await microtareas();
    fixture.detectChanges();

    expect(raiz().querySelector('#fc-aviso-imagen')?.textContent)
      .toContain('El combo se guardó, pero la imagen no se subió: La imagen pesa más de 2 MB. Usa una foto más liviana.');
    expect(nombres()).toContain('Combo bebé');                            // el combo sí quedó
    expect(texto()).toContain('Cambiar el combo');                        // y el formulario sigue con él
    expect(campo('fc-nombre').value).toBe('Combo bebé');
    expect(previa()).not.toBeNull();                                      // con la foto elegida
    expect(boton('fc-guardar').disabled).toBeFalse();

    // Volver a guardar: ni otro POST ni un PUT sin cambios; solo la imagen.
    await enviar();
    http.expectNone(r => r.url === URL_COMBOS && r.method === 'POST');
    http.expectNone(`${URL_COMBOS}/12`);
    http.expectOne(URL_IMAGEN(12)).flush(imagenDeEjemplo({ combo_id: 12, version: 1 }));
    await microtareas();
    http.expectOne(URL_IMAGENES).flush([imagenDeEjemplo({ combo_id: 12, version: 1 })]);
    fixture.detectChanges();
    expect(texto()).toContain('Se guardó la imagen de «Combo bebé».');
    expect(nombres().filter(n => n === 'Combo bebé').length).toBe(1);
    expect(miniatura(12)).not.toBeNull();
  });

  it('imagen al EDITAR: «Quitar imagen» (con «No quitarla» para arrepentirse) la quita al guardar, sin reenviar los datos', async () => {
    crear({ imagenes: [imagenDeEjemplo({ combo_id: 3, version: 1 })] });
    pantalla.editar(pantalla.combos()[0]);
    fixture.detectChanges();
    expect(previa()?.getAttribute('src')).toMatch(/^blob:/);              // se ve la que ya tiene
    expect(boton('fc-imagen-elegir').textContent).toContain('Cambiar imagen');

    boton('fc-imagen-quitar').click();
    fixture.detectChanges();
    expect(previa()).toBeNull();
    expect(texto()).toContain('La imagen se quita al guardar');
    boton('fc-imagen-conservar').click();
    fixture.detectChanges();
    expect(previa()).not.toBeNull();

    boton('fc-imagen-quitar').click();
    fixture.detectChanges();
    await enviar();
    http.expectNone(`${URL_COMBOS}/3`);                                   // nada más cambió: no hay PUT
    const quitar = http.expectOne(`${URL_IMAGEN(3)}/quitar`);
    expect(quitar.request.method).toBe('POST');
    expect(quitar.request.body).toEqual({});
    quitar.flush({ combo_id: 3, version: null, quitada: true });
    await microtareas();
    http.expectOne(URL_IMAGENES).flush([]);
    fixture.detectChanges();
    expect(texto()).toContain('Se quitó la imagen de «Combo aseo».');
    expect(miniatura(3)).toBeNull();
  });

  it('imagen al EDITAR con otro precio: primero el PUT y luego la imagen nueva, que reemplaza la miniatura (y suelta la vieja)', async () => {
    crear({ imagenes: [imagenDeEjemplo({ combo_id: 3, version: 1 })] });
    const vieja = miniatura(3)!.getAttribute('src');
    const soltadas = spyOn(URL, 'revokeObjectURL').and.callThrough();
    pantalla.editar(pantalla.combos()[0]);
    fixture.detectChanges();
    escribir('fc-precio', '38000');
    await elegirFoto(fotoReducida('combo-aseo.jpg'));
    await enviar();

    http.expectOne(`${URL_COMBOS}/3`).flush(comboDeEjemplo({ precio: 38000 }));
    await microtareas();
    const subida = http.expectOne(URL_IMAGEN(3));
    expect(subida.request.method).toBe('POST');
    expect(((subida.request.body as FormData).get('imagen') as File).name).toBe('combo-aseo.jpg');
    subida.flush(imagenDeEjemplo({ combo_id: 3, version: 2 }));
    await microtareas();
    http.expectOne(URL_IMAGENES).flush([imagenDeEjemplo({ combo_id: 3, version: 2 })]);
    fixture.detectChanges();

    expect(texto()).toContain('«Combo aseo» ahora vale $ 38.000');
    expect(texto()).toContain('Quedó con su imagen');
    expect(miniatura(3)?.getAttribute('src')).toMatch(/^blob:/);
    expect(miniatura(3)?.getAttribute('src')).not.toBe(vieja);
    expect(soltadas).toHaveBeenCalledWith(vieja!);
  });

  it('imagen: una foto que no se puede leer (p. ej. HEIC en Chrome) lo dice en sencillo y el combo se crea sin imagen', async () => {
    crear();
    pantalla.nuevo();
    fixture.detectChanges();
    await elegirFoto(new ErrorVisible(MENSAJE_IMAGEN_ILEGIBLE, 'IMAGEN_ILEGIBLE'));
    expect(raiz().querySelector('#fc-imagen-error')?.textContent).toContain('No se pudo leer la imagen. Usa una foto JPG o PNG.');
    expect(previa()).toBeNull();

    escribir('fc-nombre', 'Combo bebé');
    escribir('fc-precio', '62500');
    await enviar();
    http.expectOne(r => r.url === URL_COMBOS && r.method === 'POST').flush(comboDeEjemplo({ id: 12, nombre: 'Combo bebé', precio: 62500 }));
    await microtareas();
    http.expectNone(r => r.url.includes('/imagen'));
    fixture.detectChanges();
    expect(texto()).toContain('Se creó el combo «Combo bebé»');
    expect(texto()).not.toContain('Quedó con su imagen');
  });

  it('imagen: mientras se prepara la foto no se puede guardar (no se pierde a medio camino)', async () => {
    crear();
    pantalla.nuevo();
    fixture.detectChanges();
    escribir('fc-nombre', 'Combo bebé');
    escribir('fc-precio', '62500');
    let terminar: (r: ImagenReducida) => void = () => undefined;
    pantalla.reducir = () => new Promise<ImagenReducida>(r => (terminar = r));
    const entrada = campo('fc-imagen');
    Object.defineProperty(entrada, 'files', { configurable: true, value: [new File(['x'], 'foto.png', { type: 'image/png' })] });
    entrada.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(boton('fc-guardar').disabled).toBeTrue();
    expect(boton('fc-imagen-elegir').textContent).toContain('Preparando la imagen…');
    await enviar();
    http.expectNone(r => r.url === URL_COMBOS && r.method === 'POST');

    terminar(fotoReducida());
    await microtareas();
    fixture.detectChanges();
    expect(boton('fc-guardar').disabled).toBeFalse();
    expect(previa()).not.toBeNull();
  });

  it('imagen: con un servidor sin ese lote (la ruta no existe) no se ofrece el campo y lo demás sigue igual', async () => {
    crear({ imagenes: 'sin-lote' });
    expect(raiz().querySelectorAll('.fc-miniatura img').length).toBe(0);
    pantalla.nuevo();
    fixture.detectChanges();
    expect(campo('fc-imagen')).toBeNull();
    expect(boton('fc-imagen-elegir')).toBeNull();
    expect(texto()).not.toContain('Imagen (opcional)');
  });

  it('imagen: quien no administra ve las miniaturas pero nunca los botones de imagen', () => {
    crear({ condiciones: { puede_administrar: false }, imagenes: [imagenDeEjemplo({ combo_id: 3, version: 1 })] });
    expect(miniatura(3)).not.toBeNull();
    expect(boton('fc-imagen-elegir')).toBeNull();
    expect(boton('fc-imagen-quitar')).toBeNull();
    expect(campo('fc-imagen')).toBeNull();
  });
});
