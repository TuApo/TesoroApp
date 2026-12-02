import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { TurnosApiBase } from '@/app/core/turnos-api-base/turnos-api-base.service';
import { ContextoTurnosService } from '../../service/contexto-turnos.service';
import { ConflictoNodo, NodoOficina, PanelNodo, PreparacionNodo } from '../../service/turnos.service';
import { NodoVista } from './nodo';

const API = 'http://nube/api/v1/turnos';
const NODO = 'http://192.168.1.20:8787';

const NUBE: NodoOficina = {
  habilitado: true,
  nodo: { id: 'n1', nombre: 'PC recepción', modo: 'ISLA', ultimo_latido: new Date().toISOString(), pendientes: 7, ip_lan: '192.168.1.20', version: '1.0' },
  conflictos: 2, equipos_detectados: [],
};
const PANEL: PanelNodo = {
  modo: 'NUBE', ultima_conexion: new Date().toISOString(), pendientes: 4, conflictos: 1, disco: { usado_bytes: 1024 ** 3, limite_bytes: 10 * 1024 ** 3 },
  ip_lan: '192.168.1.20', puerto: 8787, equipos: [{ id: 'q1', nombre: 'Caja 1', ultimo_uso: null }], pin_emparejamiento: '482913',
  audio_faltante: 5, media: { faltantes: 0, excede_limite: false },
};
const INACTIVA: PreparacionNodo = { estado: 'INACTIVO', total: 0, listos: 0, excede_limite: false, faltantes: [] };

const CONFLICTO: ConflictoNodo = {
  op_id: 'op1', tipo: 'turno.cerrar', estado: 'CONFLICTO', codigo: 'YA_CERRADO', mensaje: 'El turno ya estaba cerrado', actual: null, payload: null,
  capturado_en: '2026-11-02T15:00:00Z', creado_en: '2026-11-02T15:01:00Z', resuelto_en: null, resuelto_nota: null,
};

describe('NodoVista', () => {
  let http: HttpTestingController;
  let esAdmin: ReturnType<typeof signal<boolean>>;
  let base: Record<string, unknown> & { nodoUrl: ReturnType<typeof signal<string | null>>; alcanzable: ReturnType<typeof signal<boolean>>; emparejar: jasmine.Spy };

  beforeEach(() => {
    esAdmin = signal(true);
    base = {
      nube: 'http://nube', base: API, basePublica: 'http://nube/api/v1/public/turnos', nodoUrl: signal<string | null>(null), alcanzable: signal(false),
      info: signal(null), electron: signal(null), emparejar: jasmine.createSpy('emparejar').and.resolveTo(),
    };
    TestBed.configureTestingModule({
      imports: [NodoVista],
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        { provide: ContextoTurnosService, useValue: { oficinaId: signal('of1'), esAdmin, oficinas: signal([]), cargar: () => {}, seleccionarOficina: () => {} } },
        { provide: TurnosApiBase, useValue: base },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => { delete (window as unknown as { electron?: unknown }).electron; });

  function crearEnWeb(nube: NodoOficina = NUBE, conflictos: ConflictoNodo[] = []) {
    const f = TestBed.createComponent(NodoVista);
    f.detectChanges();
    http.expectOne(`${API}/oficinas/of1/nodo`).flush(nube);
    if (esAdmin()) http.expectOne(`${API}/oficinas/of1/nodo/conflictos`).flush(conflictos);
    f.detectChanges();
    return f;
  }

  function crearEnLan(panel: PanelNodo = PANEL, prep: PreparacionNodo = INACTIVA) {
    base.nodoUrl.set(NODO);
    base.alcanzable.set(true);
    const f = TestBed.createComponent(NodoVista);
    f.detectChanges();
    http.expectOne(`${API}/oficinas/of1/nodo`).flush(NUBE);
    http.expectOne(`${API}/oficinas/of1/nodo/conflictos`).flush([]);
    http.expectOne(`${NODO}/api/v1/nodo/panel`).flush(panel);
    http.expectOne(`${NODO}/api/v1/nodo/preparar`).flush(prep);
    f.detectChanges();
    return f;
  }

  const texto = (f: { nativeElement: HTMLElement }) => f.nativeElement.textContent ?? '';
  const q = <T extends HTMLElement>(f: { nativeElement: HTMLElement }, prueba: string) => f.nativeElement.querySelector(`[data-prueba="${prueba}"]`) as T;

  it('en la web pinta lo de la nube y nunca llama a las rutas del nodo', () => {
    const f = crearEnWeb();
    expect(q(f, 'modo').textContent).toContain('ISLA');
    expect(texto(f)).toContain('7');
    expect(q(f, 'url-tv').textContent).toContain('http://192.168.1.20:8787');
    expect(q(f, 'solo-nube')).not.toBeNull();
    expect(q(f, 'preparar')).toBeNull();
    expect(q(f, 'pin')).toBeNull();
    http.expectNone(r => r.url.includes('/api/v1/nodo/'));
  });

  it('en la LAN el panel local manda sobre la nube', () => {
    const f = crearEnLan();
    expect(q(f, 'modo').textContent).toContain('NUBE');
    expect(q(f, 'pin').textContent).toContain('482913');
    expect(q(f, 'disco').textContent).toContain('1.0 GB de 10.0 GB');
    expect(texto(f)).toContain('Caja 1');
    expect(q(f, 'solo-nube')).toBeNull();
  });

  it('no mezcla el panel de un nodo de otra oficina', () => {
    base.nodoUrl.set(NODO);
    base.alcanzable.set(true);
    (base['info'] as ReturnType<typeof signal<unknown>>).set({ oficina_id: 'otra' });
    const f = TestBed.createComponent(NodoVista);
    f.detectChanges();
    http.expectOne(`${API}/oficinas/of1/nodo`).flush(NUBE);
    http.expectOne(`${API}/oficinas/of1/nodo/conflictos`).flush([]);
    http.expectNone(`${NODO}/api/v1/nodo/panel`);
    f.detectChanges();
    expect(q(f, 'modo').textContent).toContain('ISLA');
  });

  it('un 404 se ve como «Aún no disponible» y no rompe la vista', () => {
    const f = TestBed.createComponent(NodoVista);
    f.detectChanges();
    http.expectOne(`${API}/oficinas/of1/nodo`).flush({}, { status: 404, statusText: 'Not Found' });
    http.expectOne(`${API}/oficinas/of1/nodo/conflictos`).flush({}, { status: 404, statusText: 'Not Found' });
    f.detectChanges();
    expect(q(f, 'nodo-no-disponible').textContent).toContain('Aún no disponible');
  });

  it('una oficina sin nodo lo dice y ofrece registrarlo', () => {
    const f = crearEnWeb({ habilitado: false, nodo: null, conflictos: 0, equipos_detectados: [] });
    expect(q(f, 'sin-nodo')).not.toBeNull();
    expect(q(f, 'generar-codigo')).not.toBeNull();
    expect(q(f, 'revocar')).toBeNull();
  });

  it('el administrador genera el código de registro', () => {
    const f = crearEnWeb();
    q<HTMLButtonElement>(f, 'generar-codigo').click();
    const r = http.expectOne(`${API}/oficinas/of1/nodo/codigo-registro`);
    expect(r.request.method).toBe('POST');
    r.flush({ codigo: 'ABC123', vence_en: '2026-11-02T20:00:00Z' });
    f.detectChanges();
    expect(q(f, 'codigo-registro').textContent).toContain('ABC123');
  });

  it('sin ser administrador no ve código, revocar, interruptor ni conflictos', () => {
    esAdmin.set(false);
    const f = crearEnWeb();
    expect(q(f, 'generar-codigo')).toBeNull();
    expect(q(f, 'revocar')).toBeNull();
    expect(q(f, 'habilitar')).toBeNull();
    expect(q(f, 'conflictos')).toBeNull();
    http.expectNone(`${API}/oficinas/of1/nodo/conflictos`);
  });

  it('revocar pide confirmación', () => {
    const f = crearEnWeb();
    const confirmar = spyOn(window, 'confirm').and.returnValue(false);
    q<HTMLButtonElement>(f, 'revocar').click();
    expect(confirmar).toHaveBeenCalled();
    http.expectNone(`${API}/oficinas/of1/nodo/revocar`);

    confirmar.and.returnValue(true);
    q<HTMLButtonElement>(f, 'revocar').click();
    const r = http.expectOne(`${API}/oficinas/of1/nodo/revocar`);
    expect(r.request.method).toBe('POST');
    r.flush(null);
    http.expectOne(`${API}/oficinas/of1/nodo`).flush({ habilitado: false, nodo: null, conflictos: 0, equipos_detectados: [] });
    http.expectOne(`${API}/oficinas/of1/nodo/conflictos`).flush([]);
    f.detectChanges();
    expect(texto(f)).toContain('Servidor revocado');
  });

  it('habilita el servidor y refleja el cambio', () => {
    const f = crearEnWeb({ ...NUBE, habilitado: false });
    const casilla = q<HTMLInputElement>(f, 'habilitar');
    expect(casilla.checked).toBeFalse();
    casilla.click();
    const r = http.expectOne(`${API}/oficinas/of1/nodo/habilitado`);
    expect(r.request.method).toBe('PUT');
    expect(r.request.body).toEqual({ habilitado: true });
    r.flush({});
    f.detectChanges();
    expect(f.componentInstance.nube()?.habilitado).toBeTrue();
  });

  it('deshabilitar pide confirmación y, si se cancela, no cambia nada', () => {
    const f = crearEnWeb();
    spyOn(window, 'confirm').and.returnValue(false);
    const casilla = q<HTMLInputElement>(f, 'habilitar');
    casilla.click();
    expect(casilla.checked).toBeTrue();
    http.expectNone(`${API}/oficinas/of1/nodo/habilitado`);
  });

  it('si habilitar falla, la casilla vuelve y se ve «Aún no disponible»', () => {
    const f = crearEnWeb({ ...NUBE, habilitado: false });
    const casilla = q<HTMLInputElement>(f, 'habilitar');
    casilla.click();
    http.expectOne(`${API}/oficinas/of1/nodo/habilitado`).flush({}, { status: 404, statusText: 'Not Found' });
    f.detectChanges();
    expect(casilla.checked).toBeFalse();
    expect(texto(f)).toContain('Aún no disponible');
  });

  it('resuelve un conflicto solo con nota', () => {
    const f = crearEnWeb(NUBE, [CONFLICTO]);
    const c = f.componentInstance;
    expect(q(f, 'conflictos').textContent).toContain('turno.cerrar');
    c.resolverConflicto(CONFLICTO);
    http.expectNone(`${API}/oficinas/of1/nodo/conflictos/op1/resolver`);

    const campo = f.nativeElement.querySelector('[data-conflicto="op1"] input') as HTMLInputElement;
    campo.value = 'Revisado con la oficina';
    campo.dispatchEvent(new Event('input'));
    f.detectChanges();
    (f.nativeElement.querySelector('[data-conflicto="op1"] button') as HTMLButtonElement).click();
    const r = http.expectOne(`${API}/oficinas/of1/nodo/conflictos/op1/resolver`);
    expect(r.request.body).toEqual({ nota: 'Revisado con la oficina' });
    r.flush({});
    f.detectChanges();
    expect(c.conflictosLista().length).toBe(0);
    expect(c.nube()?.conflictos).toBe(1);
  });

  it('un 404 de conflictos no rompe la vista', () => {
    const f = TestBed.createComponent(NodoVista);
    f.detectChanges();
    http.expectOne(`${API}/oficinas/of1/nodo`).flush(NUBE);
    http.expectOne(`${API}/oficinas/of1/nodo/conflictos`).flush({}, { status: 404, statusText: 'Not Found' });
    f.detectChanges();
    expect(q(f, 'conflictos-no-disponible').textContent).toContain('Aún no disponible');
    expect(q(f, 'modo').textContent).toContain('ISLA');
  });

  describe('preparar sin internet', () => {
    beforeEach(() => jasmine.clock().install());
    afterEach(() => jasmine.clock().uninstall());

    it('sondea el progreso hasta terminar y se apaga', () => {
      const f = crearEnLan();
      q<HTMLButtonElement>(f, 'preparar').click();
      http.expectOne(r => r.method === 'POST' && r.url === `${NODO}/api/v1/nodo/preparar`).flush({ estado: 'DESCARGANDO', total: 10, listos: 2, excede_limite: false, faltantes: [] });
      f.detectChanges();
      expect(q(f, 'progreso').textContent).toContain('2 de 10');
      expect(q<HTMLButtonElement>(f, 'preparar').disabled).toBeTrue();

      jasmine.clock().tick(3_000);
      http.expectOne(`${NODO}/api/v1/nodo/preparar`).flush({ estado: 'DESCARGANDO', total: 10, listos: 10, excede_limite: false, faltantes: [] });
      f.detectChanges();
      expect(q<HTMLButtonElement>(f, 'preparar').disabled).toBeFalse();
      jasmine.clock().tick(9_000);
      http.expectNone(`${NODO}/api/v1/nodo/preparar`);
    });

    it('al destruir la vista deja de sondear', () => {
      const f = crearEnLan(PANEL, { estado: 'DESCARGANDO', total: 10, listos: 1, excede_limite: false, faltantes: [] });
      f.destroy();
      jasmine.clock().tick(9_000);
      http.expectNone(`${NODO}/api/v1/nodo/preparar`);
    });
  });

  it('si excede el límite avisa y no descarga sin confirmar', () => {
    const f = crearEnLan({ ...PANEL, media: { faltantes: 3, excede_limite: true } });
    expect(q(f, 'excede-limite')).not.toBeNull();
    const confirmar = spyOn(window, 'confirm').and.returnValue(false);
    q<HTMLButtonElement>(f, 'preparar').click();
    expect(confirmar).toHaveBeenCalled();
    http.expectNone(r => r.method === 'POST' && r.url === `${NODO}/api/v1/nodo/preparar`);
  });

  it('el aviso de exceso también sale del resultado de preparar', () => {
    const f = crearEnLan();
    expect(q(f, 'excede-limite')).toBeNull();
    q<HTMLButtonElement>(f, 'preparar').click();
    http.expectOne(r => r.method === 'POST').flush({ estado: 'TERMINADO', total: 5, listos: 3, excede_limite: true, faltantes: ['spot.mp4'] });
    f.detectChanges();
    expect(q(f, 'excede-limite')).not.toBeNull();
    expect(texto(f)).toContain('spot.mp4');
  });

  it('preparar sin backend se ve como «Aún no disponible»', () => {
    const f = crearEnLan();
    q<HTMLButtonElement>(f, 'preparar').click();
    http.expectOne(r => r.method === 'POST').flush({}, { status: 501, statusText: 'Not Implemented' });
    f.detectChanges();
    expect(texto(f)).toContain('Aún no disponible');
  });

  it('fuera de Electron no aparece «Este equipo»', () => {
    const f = crearEnWeb();
    expect(q(f, 'este-equipo')).toBeNull();
  });

  describe('este equipo', () => {
    let puente: { activarServidor: jasmine.Spy; abrirModoPantalla: jasmine.Spy; abrirModoKiosco: jasmine.Spy };

    beforeEach(() => {
      puente = {
        activarServidor: jasmine.createSpy('activarServidor').and.resolveTo({ ok: true, url: NODO }),
        abrirModoPantalla: jasmine.createSpy('abrirModoPantalla').and.resolveTo(),
        abrirModoKiosco: jasmine.createSpy('abrirModoKiosco').and.resolveTo(),
      };
      (window as unknown as { electron: unknown }).electron = { nodo: puente };
    });

    it('activa el servidor y abre los modos', async () => {
      const f = crearEnWeb();
      const casilla = q<HTMLInputElement>(f, 'es-servidor');
      casilla.checked = true;
      await f.componentInstance.alternarServidor({ target: casilla } as unknown as Event);
      expect(puente.activarServidor).toHaveBeenCalledOnceWith(true);
      expect(f.componentInstance.avisoEquipo()).toContain('servidor de la oficina');
      await f.componentInstance.modoPantalla();
      expect(puente.abrirModoPantalla).toHaveBeenCalled();
      await f.componentInstance.modoKiosco();
      expect(puente.abrirModoKiosco).toHaveBeenCalled();
    });

    it('si falla al activar, la casilla vuelve a su estado', async () => {
      puente.activarServidor.and.resolveTo({ ok: false, error: 'Falta instalar-nodo.ps1' });
      const f = crearEnWeb();
      const casilla = q<HTMLInputElement>(f, 'es-servidor');
      casilla.checked = true;
      await f.componentInstance.alternarServidor({ target: casilla } as unknown as Event);
      expect(casilla.checked).toBeFalse();
      expect(f.componentInstance.errorEquipo()).toContain('instalar-nodo.ps1');
    });

    it('conecta con IP y PIN', async () => {
      const f = crearEnWeb();
      const c = f.componentInstance;
      c.conexion = { ip: '192.168.1.20', pin: '482913', nombre: 'Caja 2' };
      await c.conectar();
      expect(base.emparejar).toHaveBeenCalledOnceWith('192.168.1.20', '482913', 'Caja 2');
      expect(c.conexion.pin).toBe('');
      expect(c.avisoEquipo()).toContain('conectado');
    });

    it('un PIN malo se explica', async () => {
      base.emparejar.and.rejectWith(new Error('PIN incorrecto o vencido.'));
      const f = crearEnWeb();
      f.componentInstance.conexion = { ip: '192.168.1.20', pin: '000000', nombre: '' };
      await f.componentInstance.conectar();
      expect(f.componentInstance.errorEquipo()).toContain('PIN incorrecto');
    });
  });
});
