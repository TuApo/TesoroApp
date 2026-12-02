import { SecurityContext, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { DomSanitizer } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import { Kiosco, KioscosService } from '../../../../../publico-turnos/kiosco/kioscos.service';
import { ContextoTurnosService } from '../../service/contexto-turnos.service';
import { TurnosService } from '../../service/turnos.service';
import { Kioscos, escalaVista, moverEnLista, resumenEstado, rutaKiosco, textoEstado } from './kioscos';

function kiosco(over: Partial<Kiosco> = {}): Kiosco {
  return {
    id: 'k1', oficina_id: 'of1', oficina_nombre: 'Centro', nombre: 'Entrada', codigo_publico: 'ABC123', activo: true,
    areas: ['a1'], servicios: [], tema: 'CLARO', logo_url: null, mensaje_bienvenida: null,
    pedir_documento: 'NO', preferencial: true, impresora_tipo: 'NINGUNA', impresora_destino: null,
    inactividad_s: 30, pin_configurado: true, url: 'https://tesoro.tuapo.co/kiosco/ABC123', qr_data_uri: null,
    estado: 'EN_LINEA', ultimo_latido: null, tipo_dispositivo: null, version: null, resolucion: null,
    impresora_ok: null, ultimo_error: null, creado_en: '2026-11-02T10:00:00', ...over,
  };
}

describe('Kioscos', () => {
  let api: jasmine.SpyObj<KioscosService>;
  let oficinaId: ReturnType<typeof signal<string | null>>;
  let fixture: ComponentFixture<Kioscos> | null;

  beforeEach(() => {
    api = jasmine.createSpyObj<KioscosService>('KioscosService', ['listar', 'crear', 'actualizar', 'rotarCodigo', 'desactivar']);
    api.listar.and.returnValue(of([kiosco()]));
    api.crear.and.returnValue(of(kiosco()));
    api.actualizar.and.returnValue(of(kiosco()));
    api.rotarCodigo.and.returnValue(of(kiosco({ codigo_publico: 'NUEVO' })));
    api.desactivar.and.returnValue(of(void 0));
    oficinaId = signal<string | null>('of1');
    fixture = null;

    TestBed.configureTestingModule({
      imports: [Kioscos],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: KioscosService, useValue: api },
        { provide: ContextoTurnosService, useValue: { oficinaId, esAdmin: signal(true), oficinas: signal([]), cargar: () => {}, seleccionarOficina: () => {} } },
        { provide: TurnosService, useValue: {
          croquis: () => of({ areas: [
            { id: 'a1', nombre: 'Recepción', tipo: 'RECEPCION', activa: true },
            { id: 'a2', nombre: 'Módulos', tipo: 'MODULO', activa: true },
            { id: 'a3', nombre: 'Pasillo', tipo: 'PASILLO', activa: true },
            { id: 'a4', nombre: 'Vieja', tipo: 'MODULO', activa: false },
          ] }),
          servicios: () => of([
            { id: 's1', nombre: 'Pagos', prefijo: 'P', activo: true, publico: true },
            { id: 's2', nombre: 'Interno', prefijo: 'I', activo: true, publico: false },
            { id: 's3', nombre: 'Viejo', prefijo: 'V', activo: false, publico: true },
          ]),
        } },
      ],
    });
  });

  afterEach(() => fixture?.destroy());

  function crear(): Kioscos {
    fixture = TestBed.createComponent(Kioscos);
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  it('lista los kioscos de la oficina elegida y sigue al selector', () => {
    const c = crear();
    expect(api.listar).toHaveBeenCalledWith('of1');
    expect(c.kioscos().length).toBe(1);

    api.listar.and.returnValue(of([]));
    oficinaId.set('of2');
    fixture!.detectChanges();
    expect(api.listar).toHaveBeenCalledWith('of2');
    expect(c.kioscos().length).toBe(0);
  });

  it('solo ofrece áreas de atención activas y servicios activos y públicos', () => {
    const c = crear();
    c.nuevo();
    expect(c.filas('areas').map(f => f.id)).toEqual(['a1', 'a2']);
    expect(c.filas('servicios').map(f => f.id)).toEqual(['s1']);
  });

  it('crear manda el PIN y exige que sea válido', () => {
    const c = crear();
    c.nuevo();
    c.form.nombre = '  Kiosco nuevo ';
    c.guardar();
    expect(api.crear).not.toHaveBeenCalled();
    expect(c.error()).toContain('PIN');

    c.pin = '12a4';
    c.guardar();
    expect(api.crear).not.toHaveBeenCalled();

    c.pin = '1234';
    c.guardar();
    expect(api.crear).toHaveBeenCalledTimes(1);
    const [oficina, cuerpo] = api.crear.calls.mostRecent().args;
    expect(oficina).toBe('of1');
    expect(cuerpo.nombre).toBe('Kiosco nuevo');
    expect(cuerpo.pin_salida).toBe('1234');
    expect(cuerpo.inactividad_s).toBe(30);
    expect(c.pin).toBe('');
    expect(c.formAbierto()).toBeFalse();
  });

  it('editar sin tocar el PIN manda null; cambiarlo lo manda', () => {
    const c = crear();
    c.editar(kiosco());
    expect(c.editando()?.pin_configurado).toBeTrue();
    c.form.nombre = 'Otro nombre';
    c.guardar();
    let [id, cuerpo] = api.actualizar.calls.mostRecent().args;
    expect(id).toBe('k1');
    expect(cuerpo.nombre).toBe('Otro nombre');
    expect(cuerpo.pin_salida).toBeNull();

    c.editar(kiosco());
    c.pin = '987654';
    c.guardar();
    [id, cuerpo] = api.actualizar.calls.mostRecent().args;
    expect(cuerpo.pin_salida).toBe('987654');
  });

  it('valida la inactividad y solo guarda el destino donde aplica', () => {
    const c = crear();
    c.editar(kiosco());
    c.form.inactividad_s = 14;
    c.guardar();
    expect(api.actualizar).not.toHaveBeenCalled();
    c.form.inactividad_s = 121;
    c.guardar();
    expect(api.actualizar).not.toHaveBeenCalled();

    c.form.inactividad_s = 120;
    c.form.impresora_tipo = 'RED';
    c.form.impresora_destino = '';
    c.guardar();
    expect(api.actualizar).not.toHaveBeenCalled();

    c.form.impresora_destino = '192.168.1.50:9100';
    c.form.impresora_tipo = 'NAVEGADOR';
    c.guardar();
    expect(api.actualizar.calls.mostRecent().args[1].impresora_destino).toBeNull();
  });

  it('sube y baja dentro de la lista, sin salirse de los extremos', () => {
    expect(moverEnLista(['a', 'b', 'c'], 'c', -1)).toEqual(['a', 'c', 'b']);
    expect(moverEnLista(['a', 'b', 'c'], 'a', 1)).toEqual(['b', 'a', 'c']);
    expect(moverEnLista(['a', 'b'], 'a', -1)).toEqual(['a', 'b']);
    expect(moverEnLista(['a', 'b'], 'b', 1)).toEqual(['a', 'b']);

    const c = crear();
    c.nuevo();
    c.alternar('areas', 'a1');
    c.alternar('areas', 'a2');
    expect(c.form.areas).toEqual(['a1', 'a2']);
    c.mover('areas', c.filas('areas')[1], -1);
    expect(c.form.areas).toEqual(['a2', 'a1']);
    expect(c.filas('areas').map(f => f.id)).toEqual(['a2', 'a1']);
    expect(c.anuncioOrden()).toContain('posición 1 de 2');
    c.alternar('areas', 'a2');
    expect(c.form.areas).toEqual(['a1']);
  });

  it('rota solo tras confirmar y explica que invalida el enlace', () => {
    const c = crear();
    const confirmar = spyOn(window, 'confirm').and.returnValue(false);
    c.rotar(kiosco());
    expect(confirmar.calls.mostRecent().args[0]).toContain('invalida el enlace');
    expect(api.rotarCodigo).not.toHaveBeenCalled();

    confirmar.and.returnValue(true);
    c.rotar(kiosco());
    expect(api.rotarCodigo).toHaveBeenCalledOnceWith('k1');
  });

  it('desactiva solo tras confirmar', () => {
    const c = crear();
    const confirmar = spyOn(window, 'confirm').and.returnValue(false);
    c.desactivar(kiosco());
    expect(api.desactivar).not.toHaveBeenCalled();

    confirmar.and.returnValue(true);
    c.desactivar(kiosco());
    expect(api.desactivar).toHaveBeenCalledOnceWith('k1');
  });

  it('dice el estado en palabras', () => {
    expect(textoEstado('EN_LINEA')).toBe('En línea');
    expect(textoEstado('INESTABLE')).toBe('Inestable');
    expect(textoEstado('CAIDA')).toBe('Sin señal');
    expect(textoEstado('ERROR')).toBe('Con error');
    expect(resumenEstado(kiosco({ estado: 'ERROR', ultimo_error: 'Papel atascado' }))).toBe('Con error: Papel atascado');
    expect(resumenEstado(kiosco({ impresora_ok: false }))).toBe('En línea · Sin impresora');
    expect(resumenEstado(kiosco({ impresora_ok: null }))).toBe('En línea');
  });

  // El iframe no se pinta aquí a propósito: su URL resolvería al context.html de Karma.
  it('arma la vista previa por hash, con previa=1 y el código escapado', () => {
    expect(rutaKiosco('/', 'A B/C?x=1', true)).toBe('/#/kiosco/A%20B%2FC%3Fx%3D1?previa=1');
    expect(rutaKiosco('/', 'ABC')).toBe('/#/kiosco/ABC');

    api.listar.and.returnValue(of([kiosco({ codigo_publico: 'A/B' })]));
    const c = crear();
    expect(c.rutaPrevia()).toBeNull();
    c.previaId.set('k1');
    const esperada = `${location.pathname}#/kiosco/A%2FB?previa=1`;
    expect(c.rutaPrevia()).toBe(esperada);
    const url = TestBed.inject(DomSanitizer).sanitize(SecurityContext.RESOURCE_URL, c.urlPrevia());
    expect(url).toBe(esperada);
  });

  it('recargar la vista previa rehace el iframe sin cambiar la URL', () => {
    const c = crear();
    c.previaId.set('k1');
    const ruta = c.rutaPrevia();
    const clave = c.clavesIframe()[0];
    c.recargarPrevia();
    expect(c.clavesIframe()[0]).not.toBe(clave);
    expect(c.rutaPrevia()).toBe(ruta);
  });

  it('reduce el lienzo al espacio disponible y nunca lo amplía', () => {
    expect(escalaVista(540, 5000, 1080, 1920)).toBe(0.5);
    expect(escalaVista(5000, 960, 1080, 1920)).toBe(0.5);
    expect(escalaVista(5000, 5000, 1280, 800)).toBe(1);
  });

  it('abrir usa la ruta por hash y copiar el enlace limpio', () => {
    const c = crear();
    const abrir = spyOn(window, 'open');
    c.abrir(kiosco());
    expect(abrir).toHaveBeenCalledOnceWith(`${location.pathname}#/kiosco/ABC123`, '_blank', 'noopener');

    const escribir = spyOn(navigator.clipboard, 'writeText').and.resolveTo();
    c.copiar(kiosco());
    expect(escribir).toHaveBeenCalledOnceWith('https://tesoro.tuapo.co/kiosco/ABC123');
  });

  for (const status of [404, 501]) {
    it(`avisa con claridad si el backend responde ${status}`, () => {
      api.listar.and.returnValue(throwError(() => new HttpErrorResponse({ status })));
      const c = crear();
      fixture!.detectChanges();
      expect(c.sinBackend()).toBeTrue();
      const dom = fixture!.nativeElement as HTMLElement;
      expect(dom.querySelector('.tn-aviso')?.textContent).toContain('todavía no está disponible');
      expect(dom.querySelector('app-tabla-estandar')).toBeNull();
    });
  }

  it('otro error conserva la lista y lo avisa', () => {
    const c = crear();
    api.listar.and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    c.refrescar();
    expect(c.sinBackend()).toBeFalse();
    expect(c.kioscos().length).toBe(1);
    expect(c.errorListado()).toContain('No se pudo actualizar');
  });

  describe('refresco', () => {
    beforeEach(() => jasmine.clock().install());
    afterEach(() => jasmine.clock().uninstall());

    it('pregunta cada 30 s y deja de hacerlo al salir', () => {
      crear();
      api.listar.calls.reset();
      jasmine.clock().tick(30_000);
      expect(api.listar).toHaveBeenCalledTimes(1);
      fixture!.destroy();
      fixture = null;
      jasmine.clock().tick(60_000);
      expect(api.listar).toHaveBeenCalledTimes(1);
    });
  });
});
