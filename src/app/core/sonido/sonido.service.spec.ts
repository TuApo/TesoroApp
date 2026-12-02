import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { TemporadaService } from '../services/temporada.service';
import { clearLocalStorage } from '../utils/safe-storage';
import { EventoSonido, PerfilSonido } from './sonido-catalogo';
import { CLAVES_SONIDO, SONIDO_ACTIVO, SONIDO_HABILITADO } from './sonido.config';
import { SonidoService } from './sonido.service';

class FakeParam {
  setValueAtTime = jasmine.createSpy('setValueAtTime');
  setTargetAtTime = jasmine.createSpy('setTargetAtTime');
}
class FakeGain {
  gain = new FakeParam();
  connect = jasmine.createSpy('connect');
  disconnect = jasmine.createSpy('disconnect');
}
class FakeSource {
  buffer: unknown = null;
  playbackRate = new FakeParam();
  onended: (() => void) | null = null;
  connect = jasmine.createSpy('connect');
  start = jasmine.createSpy('start');
  stop = jasmine.createSpy('stop');
}
class FakeCtx {
  static ultima: FakeCtx | null = null;
  static lanzar = false;
  static decodificar: (bytes: ArrayBuffer) => Promise<unknown> = async () => ({ duration: 0.1 });

  state = 'running';
  currentTime = 1;
  destination = {};
  onstatechange: (() => void) | null = null;
  fuentes: FakeSource[] = [];
  ganancias: FakeGain[] = [];
  resume = jasmine.createSpy('resume').and.resolveTo();
  close = jasmine.createSpy('close').and.resolveTo();
  decodeAudioData = (bytes: ArrayBuffer) => FakeCtx.decodificar(bytes);

  constructor(readonly opciones?: AudioContextOptions) {
    if (FakeCtx.lanzar) throw new Error('sin audio');
    FakeCtx.ultima = this;
  }
  createGain(): FakeGain { const g = new FakeGain(); this.ganancias.push(g); return g; }
  createBufferSource(): FakeSource { const f = new FakeSource(); this.fuentes.push(f); return f; }
}

describe('SonidoService', () => {
  let svc: SonidoService;
  let ahora = 0;
  let fetchSpy: jasmine.Spy;
  const originalCtx = window.AudioContext;

  const fuentes = () => FakeCtx.ultima?.fuentes.filter((f) => f.start.calls.any()) ?? [];
  const pasar = (ms: number) => { ahora += ms; };

  async function preparar(o: { habilitado?: boolean; perfil?: PerfilSonido; paquete?: string } = {}): Promise<void> {
    TestBed.configureTestingModule({
      providers: [
        { provide: SONIDO_HABILITADO, useValue: o.habilitado ?? true },
        {
          provide: TemporadaService,
          useValue: { activa: signal(o.paquete ? { paqueteSonido: o.paquete } : null) },
        },
      ],
    });
    svc = TestBed.inject(SonidoService);
    svc.iniciar();
    document.dispatchEvent(new Event('pointerdown'));
    svc.ponerPerfil(o.perfil ?? 'completo');
    await svc.precargar();
  }

  beforeEach(() => {
    ahora = 10_000;
    spyOn(performance, 'now').and.callFake(() => ahora);
    (window as unknown as { AudioContext: unknown }).AudioContext = FakeCtx;
    FakeCtx.ultima = null;
    FakeCtx.lanzar = false;
    FakeCtx.decodificar = async () => ({ duration: 0.1 });
    fetchSpy = spyOn(window, 'fetch').and.callFake(async () => new Response(new ArrayBuffer(8)));
    Object.values(CLAVES_SONIDO).forEach((k) => localStorage.removeItem(k));
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    window.AudioContext = originalCtx;
    Object.values(CLAVES_SONIDO).forEach((k) => localStorage.removeItem(k));
  });

  it('entra apagado en este árbol', () => {
    expect(SONIDO_ACTIVO).toBeFalse();
  });

  it('apagado no crea contexto, no descarga y no suena', async () => {
    await preparar({ habilitado: false });
    svc.tocar('error');
    expect(FakeCtx.ultima).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('crea el contexto solo con un gesto y en modo interactivo', async () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: SONIDO_HABILITADO, useValue: true },
        { provide: TemporadaService, useValue: { activa: signal(null) } },
      ],
    });
    svc = TestBed.inject(SonidoService);
    svc.iniciar();
    svc.tocar('error');
    expect(FakeCtx.ultima).toBeNull();
    document.dispatchEvent(new Event('keydown'));
    expect(FakeCtx.ultima?.opciones?.latencyHint).toBe('interactive');
  });

  describe('perfiles', () => {
    it('Silencio no suena nada, ni lo urgente', async () => {
      await preparar({ perfil: 'silencio' });
      svc.tocar('error-urgente');
      expect(fuentes().length).toBe(0);
    });

    it('Esencial deja pasar lo esencial y calla la interfaz', async () => {
      await preparar({ perfil: 'esencial' });
      const callados: EventoSonido[] = ['tap', 'navegar', 'abrir', 'confirmar', 'exito', 'logro'];
      callados.forEach((e) => { svc.tocar(e); pasar(1000); });
      expect(fuentes().length).toBe(0);
      svc.tocar('error');
      expect(fuentes().length).toBe(1);
    });

    it('Completo también suena los clics', async () => {
      await preparar({ perfil: 'completo' });
      svc.tocar('tap');
      expect(fuentes().length).toBe(1);
    });

    it('una categoría apagada calla sus eventos', async () => {
      await preparar();
      svc.ponerCategoria('alertas', false);
      svc.tocar('error');
      expect(fuentes().length).toBe(0);
    });

    it('el horario de silencio manda, también cruzando la medianoche', async () => {
      await preparar();
      const hora = new Date().getHours();
      const hh = (h: number) => `${String((h + 24) % 24).padStart(2, '0')}:00`;
      svc.ponerHorario({ activo: true, desde: hh(hora - 1), hasta: hh(hora + 1) });
      svc.tocar('error');
      expect(fuentes().length).toBe(0);
      svc.ponerHorario({ activo: true, desde: hh(hora + 1), hasta: hh(hora - 1) });
      svc.tocar('error');
      expect(fuentes().length).toBe(1);
    });

    it('el atajo silencia y devuelve el perfil que había', async () => {
      await preparar({ perfil: 'completo' });
      svc.alternarSilencio();
      expect(svc.perfil()).toBe('silencio');
      svc.alternarSilencio();
      expect(svc.perfil()).toBe('completo');
    });
  });

  describe('antirrepetición', () => {
    it('interacción: 150 ms', async () => {
      await preparar();
      svc.tocar('tap');
      pasar(100);
      svc.tocar('tap');
      expect(fuentes().length).toBe(1);
      pasar(60);
      svc.tocar('tap');
      expect(fuentes().length).toBe(2);
    });

    it('error: 2000 ms', async () => {
      await preparar();
      svc.tocar('error');
      pasar(1500);
      svc.tocar('error');
      expect(fuentes().length).toBe(1);
      pasar(600);
      svc.tocar('error');
      expect(fuentes().length).toBe(2);
    });

    it('notificación: 1000 ms', async () => {
      await preparar();
      svc.tocar('notificacion');
      pasar(800);
      svc.tocar('notificacion');
      expect(fuentes().length).toBe(1);
      pasar(300);
      svc.tocar('notificacion');
      expect(fuentes().length).toBe(2);
    });

    it('en una ráfaga la cuarta notificación en 10 s ya no suena', async () => {
      await preparar();
      for (let i = 0; i < 5; i++) { svc.tocar('notificacion'); pasar(1500); }
      expect(fuentes().length).toBe(3);
      pasar(10_000);
      svc.tocar('notificacion');
      expect(fuentes().length).toBe(4);
    });

    it('dos sonidos por el mismo hecho: gana el primero', async () => {
      await preparar();
      svc.tocar('confirmar');
      pasar(100);
      svc.tocar('exito');
      expect(fuentes().length).toBe(1);
      pasar(400);
      svc.tocar('exito');
      expect(fuentes().length).toBe(2);
    });

    it('un clic no le quita el turno al error que resulta de él', async () => {
      await preparar();
      svc.tocar('tap');
      pasar(100);
      svc.tocar('error');
      expect(fuentes().length).toBe(2);
    });
  });

  describe('voces', () => {
    it('máximo 2: sin cola, lo que no cabe no suena', async () => {
      await preparar();
      svc.tocar('tap'); pasar(400);
      svc.tocar('abrir'); pasar(400);
      svc.tocar('confirmar');
      expect(fuentes().length).toBe(2);
    });

    it('una alerta desplaza la voz más antigua', async () => {
      await preparar();
      svc.tocar('tap'); pasar(400);
      svc.tocar('abrir'); pasar(400);
      const [primera, segunda] = fuentes();
      svc.tocar('error');
      expect(fuentes().length).toBe(3);
      expect(primera.stop).toHaveBeenCalled();
      expect(segunda.stop).not.toHaveBeenCalled();
    });

    it('al terminar una voz deja el puesto libre', async () => {
      await preparar();
      svc.tocar('tap'); pasar(400);
      svc.tocar('abrir'); pasar(400);
      fuentes()[0].onended?.();
      svc.tocar('confirmar');
      expect(fuentes().length).toBe(3);
    });

    it('varía tono y nivel en tap, dentro de ±3 % y ±1,5 dB', async () => {
      await preparar();
      spyOn(Math, 'random').and.returnValue(0);
      svc.tocar('tap');
      const [fuente] = fuentes();
      expect(fuente.playbackRate.setValueAtTime.calls.mostRecent().args[0]).toBeCloseTo(0.97, 5);
      const ganancia = FakeCtx.ultima!.ganancias[FakeCtx.ultima!.ganancias.length - 1];
      expect(ganancia.gain.setValueAtTime.calls.mostRecent().args[0]).toBeCloseTo(Math.pow(10, -10.5 / 20), 5);
    });
  });

  describe('fallo silencioso', () => {
    it('no lanza si el AudioContext no se puede crear', async () => {
      FakeCtx.lanzar = true;
      await expectAsync(preparar()).toBeResolved();
      expect(() => svc.tocar('error')).not.toThrow();
    });

    it('HTML con 200 (archivo ausente en nginx) se trata como sin sonido, y no reintenta', async () => {
      FakeCtx.decodificar = () => Promise.reject(new DOMException('no es audio'));
      await preparar();
      const pedidos = fetchSpy.calls.count();
      expect(() => svc.tocar('error')).not.toThrow();
      expect(fuentes().length).toBe(0);
      await Promise.resolve();
      expect(fetchSpy.calls.count()).toBe(pedidos);
    });

    it('sin red no lanza y permite reintentar luego', async () => {
      fetchSpy.and.rejectWith(new TypeError('sin red'));
      await preparar();
      expect(() => svc.tocar('error')).not.toThrow();
      fetchSpy.and.callFake(async () => new Response(new ArrayBuffer(8)));
      await svc.precargar();
      svc.tocar('error');
      expect(fuentes().length).toBe(1);
    });

    it('si start() falla no lanza', async () => {
      await preparar();
      spyOn(FakeCtx.ultima!, 'createBufferSource').and.throwError('roto');
      expect(() => svc.tocar('error')).not.toThrow();
    });

    it('prueba el segundo formato cuando el primero no decodifica', async () => {
      const urls: string[] = [];
      fetchSpy.and.callFake(async (u: string) => { urls.push(u); return new Response(new ArrayBuffer(u.includes('.webm') ? 1 : 8)); });
      FakeCtx.decodificar = (b) => (b.byteLength === 1 ? Promise.reject(new Error('webm no')) : Promise.resolve({ duration: 1 }));
      await preparar({ perfil: 'esencial' });
      svc.tocar('error');
      expect(fuentes().length).toBe(1);
      expect(urls.some((u) => u.includes('/base/error.m4a?v='))).toBeTrue();
    });

    it('si el contexto está suspendido lo reanuda antes de sonar', async () => {
      await preparar();
      FakeCtx.ultima!.state = 'interrupted';
      svc.tocar('error');
      expect(FakeCtx.ultima!.resume).toHaveBeenCalled();
      await Promise.resolve();
      await Promise.resolve();
      expect(fuentes().length).toBe(1);
    });
  });

  describe('paquetes', () => {
    const pidioA = (trozo: string) => fetchSpy.calls.allArgs().some(([u]) => String(u).includes(trozo));

    it('sin temporada usa base', async () => {
      await preparar({ perfil: 'esencial' });
      expect(pidioA('/sonidos/base/ingreso.webm')).toBeTrue();
    });

    it('la temporada solo cambia los eventos con paquete', async () => {
      await preparar({ perfil: 'esencial', paquete: 'navidad' });
      expect(pidioA('/sonidos/navidad/ingreso.webm')).toBeTrue();
      expect(pidioA('/sonidos/navidad/error.webm')).toBeFalse();
      expect(pidioA('/sonidos/base/error.webm')).toBeTrue();
    });

    it('un evento sin archivo en el paquete usa base', async () => {
      FakeCtx.decodificar = (b) => (b.byteLength === 1 ? Promise.reject(new Error('html')) : Promise.resolve({ duration: 1 }));
      fetchSpy.and.callFake(async (u: string) => new Response(new ArrayBuffer(u.includes('/navidad/') ? 1 : 8)));
      await preparar({ perfil: 'esencial', paquete: 'navidad' });
      svc.tocar('ingreso');
      expect(fuentes().length).toBe(1);
      expect(pidioA('/sonidos/base/ingreso.webm')).toBeTrue();
    });
  });

  describe('con micrófono activo', () => {
    const pista = { readyState: 'live' } as MediaStreamTrack;

    async function conMicrofono(): Promise<void> {
      spyOn(navigator.mediaDevices, 'getUserMedia').and.resolveTo({ getAudioTracks: () => [pista] } as unknown as MediaStream);
      await preparar();
      await navigator.mediaDevices.getUserMedia({ audio: true });
    }

    afterEach(() => { (pista as { readyState: string }).readyState = 'live'; });

    it('solo suena error-urgente, a −6 dB', async () => {
      await conMicrofono();
      svc.tocar('error');
      expect(fuentes().length).toBe(0);
      svc.tocar('error-urgente');
      expect(fuentes().length).toBe(1);
      const ganancia = FakeCtx.ultima!.ganancias[FakeCtx.ultima!.ganancias.length - 1];
      expect(ganancia.gain.setValueAtTime.calls.mostRecent().args[0]).toBeCloseTo(Math.pow(10, -6 / 20), 5);
    });

    it('al soltar el micrófono vuelve a sonar todo', async () => {
      await conMicrofono();
      (pista as { readyState: string }).readyState = 'ended';
      svc.tocar('error');
      expect(fuentes().length).toBe(1);
    });

    it('una captura marcada a mano también restringe', async () => {
      await preparar();
      svc.marcarCaptura('reunion', true);
      svc.tocar('error');
      expect(fuentes().length).toBe(0);
      svc.marcarCaptura('reunion', false);
      svc.tocar('error');
      expect(fuentes().length).toBe(1);
    });
  });

  describe('preferencias', () => {
    it('no asigna gain.value en vivo: el volumen va por setTargetAtTime', async () => {
      await preparar();
      const master = FakeCtx.ultima!.ganancias[0];
      master.gain.setTargetAtTime.calls.reset();
      svc.ponerVolumen(0.8);
      expect(master.gain.setTargetAtTime).toHaveBeenCalledTimes(1);
    });

    it('lee lo guardado e ignora lo corrupto', async () => {
      localStorage.setItem(CLAVES_SONIDO.perfil, 'completo');
      localStorage.setItem(CLAVES_SONIDO.volumen, '0.3');
      localStorage.setItem(CLAVES_SONIDO.categorias, '{no es json');
      localStorage.setItem(CLAVES_SONIDO.horario, '{"activo":true,"desde":"99:00","hasta":"07:00"}');
      TestBed.configureTestingModule({
        providers: [
          { provide: SONIDO_HABILITADO, useValue: true },
          { provide: TemporadaService, useValue: { activa: signal(null) } },
        ],
      });
      svc = TestBed.inject(SonidoService);
      svc.iniciar();
      expect(svc.perfil()).toBe('completo');
      expect(svc.volumen()).toBe(0.3);
      expect(svc.categorias().alertas).toBeTrue();
      expect(svc.horario().activo).toBeFalse();
    });

    it('las cuatro claves sobreviven al cierre de sesión', () => {
      Object.values(CLAVES_SONIDO).forEach((k) => localStorage.setItem(k, 'x'));
      localStorage.setItem('token', 'secreto');
      clearLocalStorage();
      Object.values(CLAVES_SONIDO).forEach((k) => expect(localStorage.getItem(k)).toBe('x'));
      expect(localStorage.getItem('token')).toBeNull();
    });

    it('las preferencias de temporada también sobreviven al cierre de sesión', () => {
      const claves = ['tuapo.temporada.adornos.navidad', 'tuapo.temporada.religioso'];
      claves.forEach((k) => localStorage.setItem(k, 'off'));
      clearLocalStorage();
      claves.forEach((k) => {
        expect(localStorage.getItem(k)).toBe('off');
        localStorage.removeItem(k);
      });
    });
  });
});
