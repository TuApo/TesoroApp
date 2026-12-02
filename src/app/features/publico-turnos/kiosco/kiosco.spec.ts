import { signal } from '@angular/core';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, flush, flushMicrotasks, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { Observable, Subject, of, throwError } from 'rxjs';

import { TurnosApiBase } from '@/app/core/turnos-api-base/turnos-api-base.service';
import { KioscoPublico } from './kiosco';
import { KioscoConfig, KioscoServicio, KioscoTiquete, KioscosService } from './kioscos.service';
import { AREA_OTROS_ID, agruparAreas, cadenaImpresion, codigoParaVoz, generarClave, repartoTarjetas, segundosInactividad, textoDelante, textoImpresion, trozoPagina } from './kiosco.util';

const servicio = (id: string, over: Partial<KioscoServicio> = {}): KioscoServicio => ({
  id, area_id: 'a1', nombre: `Trámite ${id}`, descripcion: null, prefijo: 'A', color: null, icono: null,
  requiere_documento: false, en_espera: 2, espera_estimada_min: 10, ...over,
});
const area = (id: string) => ({ id, nombre: `Área ${id}`, referencia: 'Piso 2', color: '#123456', icono: null });
const config = (over: Partial<KioscoConfig> = {}): KioscoConfig => ({
  id: 'k1', oficina_nombre: 'Facatativá', nombre: 'Kiosco 1', tema: 'CLARO', logo_url: null, mensaje_bienvenida: null,
  pedir_documento: 'NO', preferencial: false, impresora_tipo: 'NINGUNA', inactividad_s: 30,
  areas: [area('a1')], servicios: [servicio('s1'), servicio('s2')], en_espera: 3, ...over,
});
const TIQUETE: KioscoTiquete = {
  turno_id: 't1', codigo: 'A-014', servicio_nombre: 'Trámite s1', area_nombre: 'Área a1', area_referencia: 'Piso 2',
  delante: 3, espera_estimada_min: 10, prioridad: 'NORMAL', oficina_nombre: 'Facatativá', emitido_en: '2026-11-02T10:00:00',
};
const http = (status: number, message?: string) => throwError(() => ({ status, error: message ? { message } : null }));

describe('KioscoPublico', () => {
  let api: jasmine.SpyObj<KioscosService>;
  let router: jasmine.SpyObj<Router>;
  let fixture: ComponentFixture<KioscoPublico>;
  let c: KioscoPublico;
  let apiBase: { rolReproductor: ReturnType<typeof signal<boolean>> };

  const ventana = window as unknown as { electron?: unknown };

  beforeEach(() => {
    apiBase = { rolReproductor: signal(false) };
    api = jasmine.createSpyObj<KioscosService>('KioscosService', ['config', 'tomarTurno', 'latido', 'validarPin', 'imprimirEnRed']);
    router = jasmine.createSpyObj<Router>('Router', ['navigateByUrl']);
    router.navigateByUrl.and.resolveTo(true);
    api.latido.and.returnValue(of({}));
    api.tomarTurno.and.returnValue(of(TIQUETE));
    api.imprimirEnRed.and.returnValue(of({ ok: true }));
    spyOn(window, 'print');
    if (window.speechSynthesis) spyOn(window.speechSynthesis, 'speak');
    delete ventana.electron;
  });

  afterEach(() => { delete ventana.electron; });

  /** Monta y deja pasar el rebote de la primera pantalla. */
  function montar(cfg: KioscoConfig | Observable<KioscoConfig>, query: Record<string, string> = {}): void {
    api.config.and.returnValue(cfg instanceof Observable ? cfg : of(cfg));
    TestBed.configureTestingModule({
      imports: [KioscoPublico],
      providers: [
        { provide: KioscosService, useValue: api },
        { provide: TurnosApiBase, useValue: apiBase },
        { provide: Router, useValue: router },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } },
      ],
    });
    fixture = TestBed.createComponent(KioscoPublico);
    fixture.componentRef.setInput('codigo', 'K-1');
    c = fixture.componentInstance;
    fixture.detectChanges();
    tick(400);
  }

  function terminar(): void {
    fixture.destroy();
    discardPeriodicTasks();
    flush();
  }

  /** Espera el rebote entre pantallas. */
  const pausa = () => tick(400);
  const digitar = (doc: string) => doc.split('').forEach(d => c.tecla(d));
  const texto = () => { fixture.detectChanges(); return (fixture.nativeElement as HTMLElement).textContent ?? ''; };
  const claveDe = (i: number) => api.tomarTurno.calls.argsFor(i)[2];
  const cuerpoDe = (i: number) => api.tomarTurno.calls.argsFor(i)[1];

  // ── Saltos ──

  describe('saltos de área y trámite', () => {
    it('con varias áreas pregunta el área, y los servicios sin área van a «Otros trámites»', fakeAsync(() => {
      montar(config({
        areas: [area('a1'), area('a2')],
        servicios: [servicio('s1'), servicio('s2', { area_id: 'a2' }), servicio('s3', { area_id: null })],
      }));
      expect(c.paso()).toBe('area');
      expect(c.grupos().map(g => g.area.nombre)).toEqual(['Área a1', 'Área a2', 'Otros trámites']);
      expect(c.grupos()[2].area.id).toBe(AREA_OTROS_ID);
      terminar();
    }));

    it('con una sola área se salta a trámites', fakeAsync(() => {
      montar(config());
      expect(c.paso()).toBe('servicio');
      expect(c.grupo()?.area.id).toBe('a1');
      terminar();
    }));

    it('si todo cae en «Otros trámites» tampoco pregunta el área', fakeAsync(() => {
      montar(config({ areas: [], servicios: [servicio('s1', { area_id: null }), servicio('s2', { area_id: null })] }));
      expect(c.paso()).toBe('servicio');
      terminar();
    }));

    it('un área con un solo trámite salta el trámite', fakeAsync(() => {
      montar(config({
        areas: [area('a1'), area('a2')],
        servicios: [servicio('s1'), servicio('s2', { area_id: 'a2' })],
        pedir_documento: 'OPCIONAL',
      }));
      c.elegirArea(c.grupos()[0]);
      expect(c.servicio()?.id).toBe('s1');
      expect(c.paso()).toBe('documento');
      terminar();
    }));

    it('sin ninguna pregunta no saca turno solo: espera un toque', fakeAsync(() => {
      montar(config({ servicios: [servicio('s1')] }));
      expect(c.paso()).toBe('bienvenida');
      tick(61_000);
      expect(api.tomarTurno).not.toHaveBeenCalled();
      c.empezarBienvenida();
      expect(api.tomarTurno).toHaveBeenCalledTimes(1);
      terminar();
    }));

    it('sin trámites manda a recepción y se recupera con el refresco', fakeAsync(() => {
      montar(config({ servicios: [] }));
      expect(c.paso()).toBe('sin_tramites');
      expect(texto()).toContain('Pida su turno en recepción');
      api.config.and.returnValue(of(config()));
      tick(60_000);
      expect(c.paso()).toBe('servicio');
      terminar();
    }));

    it('«Paso n de m» cuenta solo los pasos que aplican', fakeAsync(() => {
      montar(config({ pedir_documento: 'OPCIONAL', preferencial: true }));
      expect(c.textoPaso()).toBe('Paso 1 de 3');
      c.elegirServicio(c.grupo()!.servicios[0]);
      expect(c.textoPaso()).toBe('Paso 2 de 3');
      pausa();
      c.atras();
      expect(c.paso()).toBe('servicio');
      terminar();
    }));
  });

  // ── Documento ──

  describe('documento', () => {
    it('NO se salta', fakeAsync(() => {
      montar(config());
      c.elegirServicio(c.grupo()!.servicios[0]);
      expect(api.tomarTurno).toHaveBeenCalledTimes(1);
      expect(cuerpoDe(0).documento).toBeNull();
      terminar();
    }));

    it('OPCIONAL permite continuar sin documento', fakeAsync(() => {
      montar(config({ pedir_documento: 'OPCIONAL' }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      pausa();
      expect(c.paso()).toBe('documento');
      expect(texto()).toContain('Continuar sin documento');
      digitar('123');
      c.continuarSinDocumento();
      expect(cuerpoDe(0).documento).toBeNull();
      terminar();
    }));

    it('OBLIGATORIO exige de 5 a 12 dígitos', fakeAsync(() => {
      montar(config({ pedir_documento: 'OBLIGATORIO' }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      pausa();
      expect(texto()).not.toContain('Continuar sin documento');
      c.continuarSinDocumento();
      digitar('1234');
      c.continuarDocumento();
      expect(api.tomarTurno).not.toHaveBeenCalled();
      digitar('5');
      c.continuarDocumento();
      expect(cuerpoDe(0).documento).toBe('12345');
      terminar();
    }));

    it('no deja pasar de 12 dígitos; borrar y limpiar funcionan', fakeAsync(() => {
      montar(config({ pedir_documento: 'OBLIGATORIO' }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      digitar('12345678901234');
      expect(c.documento()).toBe('123456789012');
      c.borrar();
      expect(c.documento()).toBe('12345678901');
      c.limpiar();
      expect(c.documento()).toBe('');
      terminar();
    }));

    it('requiere_documento del servicio obliga aunque la configuración diga NO', fakeAsync(() => {
      montar(config({ servicios: [servicio('s1', { requiere_documento: true }), servicio('s2')] }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      pausa();
      expect(c.paso()).toBe('documento');
      expect(c.docObligatorio()).toBeTrue();
      c.continuarSinDocumento();
      expect(api.tomarTurno).not.toHaveBeenCalled();
      terminar();
    }));

    it('requiere_documento también manda sobre OPCIONAL', fakeAsync(() => {
      montar(config({ pedir_documento: 'OPCIONAL', servicios: [servicio('s1', { requiere_documento: true }), servicio('s2')] }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      expect(c.docObligatorio()).toBeTrue();
      terminar();
    }));

    it('no usa ningún input que abra el teclado del sistema', fakeAsync(() => {
      montar(config({ pedir_documento: 'OBLIGATORIO' }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).querySelector('input, textarea, select')).toBeNull();
      terminar();
    }));
  });

  // ── Preferencial ──

  describe('preferencial', () => {
    it('solo se pregunta si está activo y define la prioridad', fakeAsync(() => {
      montar(config({ preferencial: true }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      expect(c.paso()).toBe('preferencial');
      pausa();
      c.responderPreferencial(true);
      expect(cuerpoDe(0).prioridad).toBe('PREFERENCIAL');
      terminar();
    }));

    it('«No» pide el turno normal', fakeAsync(() => {
      montar(config({ preferencial: true }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      pausa();
      c.responderPreferencial(false);
      expect(cuerpoDe(0).prioridad).toBe('NORMAL');
      terminar();
    }));
  });

  // ── Idempotencia ──

  describe('idempotencia', () => {
    it('el doble toque genera un solo POST', fakeAsync(() => {
      const pendiente = new Subject<KioscoTiquete>();
      api.tomarTurno.and.returnValue(pendiente);
      montar(config({ preferencial: true }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      pausa();
      c.responderPreferencial(false);
      c.responderPreferencial(false);
      pausa();
      c.responderPreferencial(false);
      expect(api.tomarTurno).toHaveBeenCalledTimes(1);
      expect(c.enviando()).toBeTrue();
      pendiente.next(TIQUETE);
      pendiente.complete();
      terminar();
    }));

    it('el doble toque sobre una tarjeta no elige también la de la pantalla siguiente', fakeAsync(() => {
      montar(config({ areas: [area('a1'), area('a2')], servicios: [servicio('s1'), servicio('s2'), servicio('s3', { area_id: 'a2' })] }));
      c.elegirArea(c.grupos()[0]);
      c.elegirServicio(c.grupo()!.servicios[0]);
      expect(c.servicio()).toBeNull();
      expect(api.tomarTurno).not.toHaveBeenCalled();
      terminar();
    }));

    it('el reintento usa la misma clave y el siguiente tiquete una nueva', fakeAsync(() => {
      montar(config());
      api.tomarTurno.and.returnValues(http(0), of(TIQUETE), of(TIQUETE));
      c.elegirServicio(c.grupo()!.servicios[0]);
      expect(c.paso()).toBe('enviando');
      tick(1_500);
      flushMicrotasks();
      expect(api.tomarTurno).toHaveBeenCalledTimes(2);
      expect(claveDe(1)).toBe(claveDe(0));
      expect(c.paso()).toBe('tiquete');

      c.reiniciar();
      pausa();
      c.elegirServicio(c.grupo()!.servicios[0]);
      expect(claveDe(2)).not.toBe(claveDe(0));
      terminar();
    }));

    it('empezar de nuevo tras un fallo genera clave nueva', fakeAsync(() => {
      montar(config());
      api.tomarTurno.and.returnValues(http(500), http(500), of(TIQUETE));
      c.elegirServicio(c.grupo()!.servicios[0]);
      tick(1_500);
      expect(c.paso()).toBe('fallo');
      c.reiniciar();
      pausa();
      c.elegirServicio(c.grupo()!.servicios[0]);
      expect(claveDe(2)).not.toBe(claveDe(0));
      terminar();
    }));
  });

  // ── Fallos ──

  describe('sin tiquetes falsos', () => {
    it('red caída tras el reintento: recepción, sin código, y Reintentar conserva la clave', fakeAsync(() => {
      montar(config());
      api.tomarTurno.and.returnValues(http(0), http(503), of(TIQUETE));
      c.elegirServicio(c.grupo()!.servicios[0]);
      tick(1_500);
      expect(api.tomarTurno).toHaveBeenCalledTimes(2);
      expect(c.paso()).toBe('fallo');
      expect(c.tiquete()).toBeNull();
      expect(texto()).toContain('Pida su turno en recepción');
      expect(texto()).not.toContain('A-014');

      c.reintentar();
      expect(claveDe(2)).toBe(claveDe(0));
      expect(c.tiquete()?.codigo).toBe('A-014');
      terminar();
    }));

    it('un POST que no responde también termina en recepción', fakeAsync(() => {
      montar(config());
      api.tomarTurno.and.returnValue(new Subject<KioscoTiquete>());
      c.elegirServicio(c.grupo()!.servicios[0]);
      tick(10_000 + 1_500 + 10_000);
      expect(api.tomarTurno).toHaveBeenCalledTimes(2);
      expect(c.paso()).toBe('fallo');
      terminar();
    }));

    it('4xx muestra el mensaje del servidor, sin reintento, y deja elegir otro trámite', fakeAsync(() => {
      montar(config());
      api.tomarTurno.and.returnValues(http(422, 'Este trámite no se atiende hoy'), of(TIQUETE));
      c.elegirServicio(c.grupo()!.servicios[0]);
      expect(api.tomarTurno).toHaveBeenCalledTimes(1);
      expect(c.paso()).toBe('rechazo');
      expect(texto()).toContain('Este trámite no se atiende hoy');
      expect(texto()).toContain('Elegir otro trámite');
      expect(c.tiquete()).toBeNull();

      pausa();
      c.elegirOtro();
      expect(c.paso()).toBe('servicio');
      pausa();
      c.elegirServicio(c.grupo()!.servicios[1]);
      expect(claveDe(1)).not.toBe(claveDe(0));
      terminar();
    }));

    it('4xx sin mensaje usa un texto claro', fakeAsync(() => {
      montar(config());
      api.tomarTurno.and.returnValue(http(404));
      c.elegirServicio(c.grupo()!.servicios[0]);
      expect(c.rechazo()).toContain('No se pudo entregar');
      terminar();
    }));
  });

  // ── Configuración ──

  describe('configuración', () => {
    it('si falla la carga pide ir a recepción y se recupera sola a los 15 s', fakeAsync(() => {
      montar(http(0) as Observable<KioscoConfig>);
      expect(c.estadoCarga()).toBe('recepcion');
      expect(texto()).toContain('Pida su turno en recepción');
      api.config.and.returnValue(of(config()));
      tick(15_000);
      expect(c.estadoCarga()).toBe('ok');
      expect(c.paso()).toBe('servicio');
      terminar();
    }));

    it('404: kiosco no activo', fakeAsync(() => {
      montar(http(404) as Observable<KioscoConfig>);
      expect(texto()).toContain('Este kiosco no está activo. Pida su turno en recepción');
      terminar();
    }));

    it('refresca cada 60 s en el inicio y un fallo no borra nada', fakeAsync(() => {
      montar(config());
      expect(api.config).toHaveBeenCalledTimes(1);
      api.config.and.returnValue(http(500) as Observable<KioscoConfig>);
      tick(60_000);
      expect(api.config).toHaveBeenCalledTimes(2);
      expect(c.config()?.id).toBe('k1');
      expect(c.estadoCarga()).toBe('ok');
      terminar();
    }));

    it('no refresca fuera del inicio', fakeAsync(() => {
      montar(config({ pedir_documento: 'OBLIGATORIO', inactividad_s: 600 }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      digitar('123');
      tick(60_000);
      expect(api.config).toHaveBeenCalledTimes(1);
      expect(c.documento()).toBe('123');
      terminar();
    }));
  });

  // ── Inactividad ──

  describe('inactividad', () => {
    it('avisa en los últimos 8 s y luego borra lo digitado', fakeAsync(() => {
      montar(config({ pedir_documento: 'OBLIGATORIO' }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      digitar('1234567');
      tick(20_000);
      expect(c.avisoInactividad()).toBeFalse();
      tick(3_000);
      expect(c.avisoInactividad()).toBeTrue();
      expect(texto()).toContain('¿Sigue ahí? Toque la pantalla');
      tick(8_000);
      expect(c.documento()).toBe('');
      expect(c.paso()).toBe('servicio');
      expect(c.avisoInactividad()).toBeFalse();
      terminar();
    }));

    it('un toque reinicia la cuenta', fakeAsync(() => {
      montar(config({ pedir_documento: 'OBLIGATORIO' }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      digitar('123');
      tick(25_000);
      c.tocar();
      expect(c.avisoInactividad()).toBeFalse();
      tick(10_000);
      expect(c.documento()).toBe('123');
      terminar();
    }));

    it('no aplica en la pantalla de inicio', fakeAsync(() => {
      montar(config());
      tick(45_000);
      expect(c.paso()).toBe('servicio');
      expect(c.restante()).toBeNull();
      terminar();
    }));

    it('el teclado como primera pantalla: lo digitado sí se borra', fakeAsync(() => {
      montar(config({ pedir_documento: 'OBLIGATORIO', servicios: [servicio('s1')] }));
      expect(c.paso()).toBe('documento');
      digitar('999999');
      tick(31_000);
      expect(c.documento()).toBe('');
      terminar();
    }));

    it('usa 30 s si la configuración no trae un valor válido', () => {
      expect(segundosInactividad(0)).toBe(30);
      expect(segundosInactividad(null)).toBe(30);
      expect(segundosInactividad(45)).toBe(45);
    });
  });

  // ── Tiquete y retorno ──

  describe('tiquete', () => {
    it('impreso vuelve al inicio a los 8 s', fakeAsync(() => {
      montar(config({ impresora_tipo: 'RED' }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      flushMicrotasks();
      expect(c.impresion()).toBe('impresa');
      tick(7_999);
      expect(c.paso()).toBe('tiquete');
      tick(1);
      expect(c.paso()).toBe('servicio');
      expect(c.tiquete()).toBeNull();
      terminar();
    }));

    it('sin impresión lograda vuelve a los 20 s, con «Listo» y «Anote su turno»', fakeAsync(() => {
      montar(config());
      c.elegirServicio(c.grupo()!.servicios[0]);
      flushMicrotasks();
      expect(c.impresion()).toBe('sin_impresion');
      expect(texto()).toContain('Anote su turno');
      expect(texto()).toContain('Listo');
      tick(19_999);
      expect(c.paso()).toBe('tiquete');
      tick(1);
      expect(c.paso()).toBe('servicio');
      terminar();
    }));

    it('«Listo» vuelve de inmediato y cancela el temporizador', fakeAsync(() => {
      montar(config());
      c.elegirServicio(c.grupo()!.servicios[0]);
      flushMicrotasks();
      c.reiniciar();
      expect(c.paso()).toBe('servicio');
      expect(c.tiquete()).toBeNull();
      terminar();
    }));

    it('el documento va en el POST y nunca en el tiquete ni en memoria después', fakeAsync(() => {
      montar(config({ pedir_documento: 'OBLIGATORIO' }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      pausa();
      digitar('1098765432');
      c.continuarDocumento();
      flushMicrotasks();
      expect(cuerpoDe(0).documento).toBe('1098765432');
      expect(c.documento()).toBe('');
      expect(texto()).toContain('A-014');
      expect(texto()).not.toContain('1098765432');
      terminar();
    }));

    it('muestra área, referencia, trámite y cuántos hay delante', fakeAsync(() => {
      montar(config());
      c.elegirServicio(c.grupo()!.servicios[0]);
      flushMicrotasks();
      const t = texto();
      expect(t).toContain('Área a1 · Piso 2');
      expect(t).toContain('Trámite s1');
      expect(t).toContain('Hay 3 personas delante');
      terminar();
    }));
  });

  // ── Salida ──

  describe('salida con PIN', () => {
    const abrirPin = () => { for (let i = 0; i < 5; i++) c.toqueLogo(); };
    const probarPin = (p: string) => { digitar(p); c.validarPin(); };

    it('5 toques en 3 s abren el teclado; 4 no', fakeAsync(() => {
      montar(config());
      for (let i = 0; i < 4; i++) c.toqueLogo();
      expect(c.pinAbierto()).toBeFalse();
      c.toqueLogo();
      expect(c.pinAbierto()).toBeTrue();
      terminar();
    }));

    it('toques separados por más de 3 s no cuentan', fakeAsync(() => {
      montar(config());
      for (let i = 0; i < 5; i++) { c.toqueLogo(); tick(1_000); }
      expect(c.pinAbierto()).toBeFalse();
      terminar();
    }));

    it('PIN correcto en navegador navega a /', fakeAsync(() => {
      montar(config());
      api.validarPin.and.returnValue(of({ ok: true }));
      abrirPin();
      probarPin('1234');
      expect(api.validarPin).toHaveBeenCalledOnceWith('K-1', '1234');
      expect(router.navigateByUrl).toHaveBeenCalledOnceWith('/');
      expect(c.pinAbierto()).toBeFalse();
      terminar();
    }));

    it('PIN correcto en Electron pide kiosco:salir', fakeAsync(() => {
      const invoke = jasmine.createSpy('invoke').and.resolveTo(undefined);
      ventana.electron = { ipcRenderer: { invoke } };
      montar(config());
      api.validarPin.and.returnValue(of({ ok: true }));
      abrirPin();
      probarPin('1234');
      expect(invoke).toHaveBeenCalledOnceWith('kiosco:salir');
      expect(router.navigateByUrl).not.toHaveBeenCalled();
      terminar();
    }));

    it('PIN incorrecto avisa, borra lo digitado y no sale', fakeAsync(() => {
      montar(config());
      api.validarPin.and.returnValue(of({ ok: false }));
      abrirPin();
      probarPin('0000');
      expect(c.pinMensaje()).toBe('PIN incorrecto');
      expect(c.pin()).toBe('');
      expect(c.pinAbierto()).toBeTrue();
      expect(router.navigateByUrl).not.toHaveBeenCalled();
      terminar();
    }));

    it('5 fallos bloquean 60 s localmente', fakeAsync(() => {
      montar(config());
      api.validarPin.and.returnValue(of({ ok: false }));
      abrirPin();
      for (let i = 0; i < 5; i++) probarPin('0000');
      expect(api.validarPin).toHaveBeenCalledTimes(5);
      expect(c.pinBloqueado()).toBeTrue();

      digitar('1234');
      expect(c.pin()).toBe('');
      c.validarPin();
      expect(api.validarPin).toHaveBeenCalledTimes(5);

      c.cerrarPin();
      abrirPin();
      expect(c.pinBloqueado()).toBeTrue();

      tick(61_000);
      expect(c.pinBloqueado()).toBeFalse();
      abrirPin();
      probarPin('0000');
      expect(api.validarPin).toHaveBeenCalledTimes(6);
      terminar();
    }));

    it('sin conexión lo dice y no cuenta como fallo', fakeAsync(() => {
      montar(config());
      api.validarPin.and.returnValue(http(0) as Observable<{ ok: boolean }>);
      abrirPin();
      for (let i = 0; i < 6; i++) probarPin('1234');
      expect(c.pinMensaje()).toBe('No se puede validar el PIN sin conexión');
      expect(c.pinBloqueado()).toBeFalse();
      terminar();
    }));

    it('la inactividad cierra el teclado y borra el PIN', fakeAsync(() => {
      montar(config());
      abrirPin();
      digitar('12');
      tick(31_000);
      expect(c.pinAbierto()).toBeFalse();
      expect(c.pin()).toBe('');
      terminar();
    }));
  });

  // ── Vista previa ──

  describe('vista previa', () => {
    it('recorre el flujo real sin POST, latido ni impresión, y marca el tiquete', fakeAsync(() => {
      const invoke = jasmine.createSpy('invoke');
      ventana.electron = { ipcRenderer: { invoke } };
      montar(config({ impresora_tipo: 'ELECTRON', pedir_documento: 'OBLIGATORIO', preferencial: true }), { previa: '1' });
      expect(texto()).toContain('Vista previa: no entrega turnos');
      expect(c.paso()).toBe('servicio');

      c.elegirServicio(c.grupo()!.servicios[0]);
      pausa();
      expect(c.paso()).toBe('documento');
      digitar('1234567');
      c.continuarDocumento();
      pausa();
      c.responderPreferencial(false);
      flushMicrotasks();

      expect(c.paso()).toBe('tiquete');
      expect(c.documento()).toBe('');
      expect(texto()).toContain('Ejemplo: no es un turno');
      expect(api.tomarTurno).not.toHaveBeenCalled();
      expect(api.imprimirEnRed).not.toHaveBeenCalled();
      expect(invoke).not.toHaveBeenCalled();
      expect(window.print).not.toHaveBeenCalled();

      tick(8_000);
      expect(c.paso()).toBe('servicio');
      tick(45_000);
      expect(api.latido).not.toHaveBeenCalled();
      terminar();
    }));

    it('el gesto de salida no hace nada', fakeAsync(() => {
      montar(config(), { previa: '1' });
      for (let i = 0; i < 5; i++) c.toqueLogo();
      expect(c.pinAbierto()).toBeFalse();
      expect(api.validarPin).not.toHaveBeenCalled();
      terminar();
    }));
  });

  // ── Nodo ──

  describe('rol de reproductor', () => {
    it('se activa al iniciar y se apaga al destruir', fakeAsync(() => {
      montar(config());
      expect(apiBase.rolReproductor()).toBeTrue();
      terminar();
      expect(apiBase.rolReproductor()).toBeFalse();
    }));

    it('en vista previa no se toca', fakeAsync(() => {
      apiBase.rolReproductor.set(true);
      montar(config(), { previa: '1' });
      terminar();
      expect(apiBase.rolReproductor()).toBeTrue();
    }));
  });

  // ── Latido ──

  describe('latido', () => {
    it('sale cada 20 s con el tipo de equipo e ignora errores', fakeAsync(() => {
      api.latido.and.returnValue(http(500));
      montar(config());
      expect(api.latido).toHaveBeenCalledTimes(1);
      tick(20_000);
      expect(api.latido).toHaveBeenCalledTimes(2);
      const d = api.latido.calls.mostRecent().args[1];
      expect(d.tipo).toBe('NAVEGADOR');
      expect(d.impresora_ok).toBeNull();
      terminar();
    }));

    it('informa ELECTRON y el último fallo de impresión', fakeAsync(() => {
      const invoke = jasmine.createSpy('invoke').and.resolveTo({ ok: false });
      ventana.electron = { ipcRenderer: { invoke } };
      api.imprimirEnRed.and.returnValue(http(404) as Observable<{ ok: boolean }>);
      montar(config({ impresora_tipo: 'ELECTRON' }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      flushMicrotasks();
      tick(20_000);
      const d = api.latido.calls.mostRecent().args[1];
      expect(d.tipo).toBe('ELECTRON');
      expect(d.impresora_ok).toBeFalse();
      expect(d.ultimo_error).toContain('RED');
      expect(d.ultimo_error).not.toContain('A-014');
      terminar();
    }));

    it('olvida el error de impresión cuando vuelve a imprimir', fakeAsync(() => {
      const invoke = jasmine.createSpy('invoke').and.resolveTo({ ok: false });
      ventana.electron = { ipcRenderer: { invoke } };
      api.imprimirEnRed.and.returnValue(http(404) as Observable<{ ok: boolean }>);
      montar(config({ impresora_tipo: 'ELECTRON' }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      flushMicrotasks();
      c.reiniciar();
      tick(400);
      invoke.and.resolveTo({ ok: true });
      c.elegirServicio(c.grupo()!.servicios[0]);
      flushMicrotasks();
      tick(20_000);
      const d = api.latido.calls.mostRecent().args[1];
      expect(d.impresora_ok).toBeTrue();
      expect(d.ultimo_error).toBeNull();
      terminar();
    }));
  });

  // ── Impresión ──

  describe('cadena de impresión', () => {
    it('ELECTRON imprime y no toca lo demás', fakeAsync(() => {
      const invoke = jasmine.createSpy('invoke').and.resolveTo({ ok: true });
      ventana.electron = { ipcRenderer: { invoke } };
      montar(config({ impresora_tipo: 'ELECTRON' }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      flushMicrotasks();
      expect(invoke).toHaveBeenCalledTimes(1);
      const [canal, datos] = invoke.calls.mostRecent().args as [string, { texto: string }];
      expect(canal).toBe('kiosco:imprimir');
      expect(datos.texto).toContain('A-014');
      expect(Object.keys(datos)).toEqual(['texto']);
      expect(c.impresion()).toBe('impresa');
      expect(api.imprimirEnRed).not.toHaveBeenCalled();
      expect(window.print).not.toHaveBeenCalled();
      terminar();
    }));

    it('en Electron, si todo falla, no abre window.print: «Anote su turno»', fakeAsync(() => {
      const invoke = jasmine.createSpy('invoke').and.rejectWith(new Error('sin papel'));
      ventana.electron = { ipcRenderer: { invoke } };
      api.imprimirEnRed.and.returnValue(http(404) as Observable<{ ok: boolean }>);
      montar(config({ impresora_tipo: 'ELECTRON' }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      flushMicrotasks();
      expect(window.print).not.toHaveBeenCalled();
      expect(c.impresion()).toBe('sin_impresion');
      terminar();
    }));

    it('un IPC sin respuesta no deja colgado el tiquete', fakeAsync(() => {
      const invoke = jasmine.createSpy('invoke').and.returnValue(new Promise(() => {}));
      ventana.electron = { ipcRenderer: { invoke } };
      montar(config({ impresora_tipo: 'ELECTRON' }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      tick(6_000);
      flushMicrotasks();
      expect(api.imprimirEnRed).toHaveBeenCalled();
      terminar();
    }));

    it('RED que falla en la nube cae a window.print en el navegador', fakeAsync(() => {
      api.imprimirEnRed.and.returnValue(http(404) as Observable<{ ok: boolean }>);
      montar(config({ impresora_tipo: 'RED' }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      tick(100);
      expect(window.print).toHaveBeenCalledTimes(1);
      expect(c.impresion()).toBe('impresa');
      terminar();
    }));

    it('NAVEGADOR usa window.print', fakeAsync(() => {
      montar(config({ impresora_tipo: 'NAVEGADOR' }));
      c.elegirServicio(c.grupo()!.servicios[0]);
      tick(100);
      expect(window.print).toHaveBeenCalledTimes(1);
      terminar();
    }));

    it('NINGUNA no imprime y anuncia por voz en es-CO', fakeAsync(() => {
      montar(config());
      c.elegirServicio(c.grupo()!.servicios[0]);
      flushMicrotasks();
      expect(window.print).not.toHaveBeenCalled();
      expect(api.imprimirEnRed).not.toHaveBeenCalled();
      expect(c.impresion()).toBe('sin_impresion');
      if (window.speechSynthesis) {
        const u = (window.speechSynthesis.speak as jasmine.Spy).calls.mostRecent().args[0] as SpeechSynthesisUtterance;
        expect(u.lang).toBe('es-CO');
        expect(u.text).toContain('A, 14');
      }
      terminar();
    }));

    it('la tabla de la cadena', () => {
      expect(cadenaImpresion('NINGUNA', true, true)).toEqual([]);
      expect(cadenaImpresion('ELECTRON', true, true)).toEqual(['ELECTRON', 'RED']);
      expect(cadenaImpresion('ELECTRON', false, true)).toEqual(['RED', 'NAVEGADOR']);
      expect(cadenaImpresion('RED', false, true)).toEqual(['RED', 'NAVEGADOR']);
      expect(cadenaImpresion('RED', true, true)).toEqual(['RED', 'ELECTRON']);
      expect(cadenaImpresion('RED', false, false)).toEqual(['RED']);
      expect(cadenaImpresion('NAVEGADOR', false, true)).toEqual(['NAVEGADOR']);
      expect(cadenaImpresion('NAVEGADOR', true, true)).toEqual(['ELECTRON']);
      expect(cadenaImpresion('NAVEGADOR', false, false)).toEqual([]);
    });
  });

  // ── Lógica pura ──

  describe('util', () => {
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

    it('generarClave usa randomUUID si existe', () => {
      expect(generarClave({ randomUUID: () => 'clave-x' })).toBe('clave-x');
    });

    it('generarClave recurre a getRandomValues en contexto no seguro', () => {
      const getRandomValues = jasmine.createSpy('grv').and.callFake(<T>(a: T) => a);
      expect(generarClave({ getRandomValues: getRandomValues as never })).toMatch(UUID);
      expect(getRandomValues).toHaveBeenCalled();
    });

    it('generarClave termina en Math.random, y no se repite', () => {
      const a = generarClave({});
      const b = generarClave({});
      expect(a).toMatch(UUID);
      expect(a).not.toBe(b);
    });

    it('un área sin trámites no se ofrece', () => {
      const g = agruparAreas(config({ areas: [area('a1'), area('vacia')], servicios: [servicio('s1')] }));
      expect(g.map(x => x.area.id)).toEqual(['a1']);
    });

    it('un servicio de un área que no llegó no queda inalcanzable', () => {
      const g = agruparAreas(config({ areas: [], servicios: [servicio('s1', { area_id: 'fantasma' })] }));
      expect(g[0].area.id).toBe(AREA_OTROS_ID);
    });

    it('reparte en columnas según la orientación y pagina', () => {
      expect(repartoTarjetas(1920, 1080).columnas).toBe(3);
      expect(repartoTarjetas(1080, 1920).columnas).toBe(2);
      expect(repartoTarjetas(800, 1280).columnas).toBe(1);
      expect(trozoPagina([1, 2, 3, 4, 5], 1, 2)).toEqual([3, 4]);
      expect(trozoPagina([1, 2, 3, 4, 5], 3, 2)).toEqual([1, 2]);
    });

    it('el texto para Electron lleva los datos del tiquete', () => {
      const t = textoImpresion(TIQUETE, '2/11/26');
      expect(t.split('\n')).toEqual(['Facatativá', 'A-014', 'Área a1 · Piso 2', 'Trámite s1', 'Hay 3 personas delante', '2/11/26']);
    });

    it('textos', () => {
      expect(textoDelante(0)).toBe('Usted es el siguiente');
      expect(textoDelante(1)).toBe('Hay 1 persona delante');
      expect(codigoParaVoz('AB-007')).toBe('A B, 7');
    });
  });
});
