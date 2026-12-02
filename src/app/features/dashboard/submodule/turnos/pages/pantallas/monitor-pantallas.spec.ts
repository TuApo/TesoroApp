import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';

import { TurnosApiBase } from '@/app/core/turnos-api-base/turnos-api-base.service';
import { ContextoTurnosService } from '../../service/contexto-turnos.service';
import { EquipoDetectado, EstadoPantalla } from '../../service/turnos.service';
import { MonitorPantallas } from './monitor-pantallas';
import { Pantallas } from './pantallas';

const API = 'http://nube/api/v1/turnos';
const NODO = 'http://192.168.1.20:8787';

function estado(p: Partial<EstadoPantalla>): EstadoPantalla {
  return {
    pantalla_id: 'p1', nombre: 'TV sala', codigo_publico: 'ABC', estado: 'EN_LINEA', ultimo_latido: new Date().toISOString(),
    reproductor_id: 'r1', tipo: 'ANDROID_TV', version: '1', resolucion: '1920x1080', vista_id: 'v1', vista_nombre: 'Vista principal',
    guion_id: null, paso: null, pieza_id: 'm1', pieza_nombre: 'Campaña', volumen: 80, audio_desbloqueado: true, modo: 'NODO',
    firma_diseno: null, media_faltante: 0, ultimo_error: null, ...p,
  };
}

function equipo(p: Partial<EquipoDetectado>): EquipoDetectado {
  return { id: 'e1', nombre: 'TV pasillo', ip: '192.168.1.30', modelo: 'X', tipo: 'ANDROID_TV', pantalla_id: null, requiere_internet: false, ...p };
}

describe('MonitorPantallas', () => {
  let http: HttpTestingController;
  let ctx: { oficinaId: ReturnType<typeof signal<string | null>>; esAdmin: ReturnType<typeof signal<boolean>>; oficinas: ReturnType<typeof signal<unknown[]>>; cargar: () => void; seleccionarOficina: () => void };
  let base: Record<string, unknown> & { nodoUrl: ReturnType<typeof signal<string | null>>; alcanzable: ReturnType<typeof signal<boolean>> };

  beforeEach(() => {
    ctx = { oficinaId: signal<string | null>('of1'), esAdmin: signal(true), oficinas: signal<unknown[]>([{ id: 'of1', nombre: 'Centro', codigo: 'C' }]), cargar: () => {}, seleccionarOficina: () => {} };
    base = { nube: 'http://nube', base: API, basePublica: 'http://nube/api/v1/public/turnos', nodoUrl: signal<string | null>(null), alcanzable: signal(false), info: signal(null), electron: signal(null) };
    TestBed.configureTestingModule({
      imports: [MonitorPantallas, Pantallas],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: ContextoTurnosService, useValue: ctx },
        { provide: TurnosApiBase, useValue: base },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  /** Crea el Monitor y responde lo que pide al abrir, como la nube sin nodo alcanzable. */
  function crear(estados: EstadoPantalla[] = [], equipos: EquipoDetectado[] = []) {
    const f = TestBed.createComponent(MonitorPantallas);
    f.detectChanges();
    http.expectOne(`${API}/oficinas/of1/pantallas/monitor`).flush(estados);
    http.expectOne(`${API}/oficinas/of1/pantallas`).flush([{ id: 'p1', nombre: 'TV sala', oficina_id: 'of1' }]);
    http.expectOne(r => r.url === `${API}/oficinas/of1/croquis`).flush({ areas: [{ id: 'a1', nombre: 'Recepción', activa: true }] });
    http.expectOne(`${API}/oficinas/of1/nodo`).flush({ habilitado: true, nodo: null, conflictos: 0, equipos_detectados: equipos });
    f.detectChanges();
    return f;
  }

  const texto = (f: { nativeElement: HTMLElement }) => f.nativeElement.textContent ?? '';
  const q = <T extends HTMLElement>(f: { nativeElement: HTMLElement }, prueba: string) => f.nativeElement.querySelector(`[data-prueba="${prueba}"]`) as T;

  it('pinta cada estado con su texto y su color', () => {
    const f = crear([
      estado({ pantalla_id: 'a', estado: 'EN_LINEA' }),
      estado({ pantalla_id: 'b', estado: 'INESTABLE' }),
      estado({ pantalla_id: 'c', estado: 'CAIDA' }),
      estado({ pantalla_id: 'd', estado: 'SIN_AUDIO' }),
      estado({ pantalla_id: 'e', estado: 'ERROR', ultimo_error: 'Falló el video' }),
    ]);
    const chip = (id: string) => f.nativeElement.querySelector(`[data-pantalla="${id}"] .tn-chip`) as HTMLElement;
    expect(chip('a').textContent).toContain('En línea');
    expect(chip('a').classList).toContain('tn-chip--ok');
    expect(chip('b').textContent).toContain('Inestable');
    expect(chip('b').classList).toContain('tn-chip--warn');
    expect(chip('c').textContent).toContain('Caída');
    expect(chip('c').classList).toContain('tn-chip--danger');
    expect(chip('d').textContent).toContain('Sin audio');
    expect(chip('e').textContent).toContain('Con error');
    expect(texto(f)).toContain('Falló el video');
    expect(texto(f)).toContain('Campaña');
    expect(texto(f)).toContain('Vista principal');
    expect(texto(f)).toContain('NODO');
  });

  it('la degradación del TV viejo sale como aviso, no como error', () => {
    const f = crear([
      estado({ pantalla_id: 'v', estado: 'ERROR', ultimo_error: 'Bloques no soportados: VIDEO, YOUTUBE' }),
      estado({ pantalla_id: 'w', estado: 'EN_LINEA', ultimo_error: 'Piezas omitidas: 2' }),
    ]);
    const tarjeta = (id: string) => f.nativeElement.querySelector(`[data-pantalla="${id}"]`) as HTMLElement;
    const chipV = tarjeta('v').querySelector('.tn-chip') as HTMLElement;
    expect(chipV.textContent).toContain('Con aviso');
    expect(chipV.classList).toContain('tn-chip--warn');
    expect(tarjeta('v').querySelector('[data-prueba="aviso-tv-viejo"]')).toBeTruthy();
    expect(tarjeta('v').querySelector('.tv__alerta--error')).toBeNull();
    expect(tarjeta('w').querySelector('.tn-chip')?.textContent).toContain('En línea');
    expect(tarjeta('w').querySelector('.tv__alerta--error')).toBeNull();
  });

  it('muestra los archivos faltantes y hace cuánto fue el latido', () => {
    const hace = new Date(Date.now() - 90_000).toISOString();
    const f = crear([estado({ media_faltante: 3, ultimo_latido: hace })]);
    expect(texto(f)).toContain('Le faltan 3 archivos');
    expect(texto(f)).toMatch(/hace 1 min/);
  });

  it('sin televisores reportados da un estado vacío útil', () => {
    const f = crear([]);
    expect(q(f, 'monitor-vacio').textContent).toContain('Google TV');
  });

  it('envía el comando y confirma que salió', () => {
    const f = crear([estado({})]);
    (f.nativeElement.querySelector('[data-comando="recargar"]') as HTMLButtonElement).click();
    const r = http.expectOne(`${API}/pantallas/p1/comando`);
    expect(r.request.method).toBe('POST');
    expect(r.request.body.comando).toBe('recargar');
    r.flush({}, { status: 202, statusText: 'Accepted' });
    f.detectChanges();
    expect(texto(f)).toContain('«Recargar» enviado');
    expect(texto(f)).toContain('próximo latido');
  });

  it('«Identificar» lleva el nombre de la pantalla', () => {
    const f = crear([estado({})]);
    (f.nativeElement.querySelector('[data-comando="identificar"]') as HTMLButtonElement).click();
    const r = http.expectOne(`${API}/pantallas/p1/comando`);
    expect(r.request.body.datos).toEqual({ nombre: 'TV sala' });
    r.flush({});
  });

  it('un comando sin backend se ve como «Aún no disponible»', () => {
    const f = crear([estado({})]);
    (f.nativeElement.querySelector('[data-comando="silenciar"]') as HTMLButtonElement).click();
    http.expectOne(`${API}/pantallas/p1/comando`).flush({}, { status: 501, statusText: 'Not Implemented' });
    f.detectChanges();
    expect(texto(f)).toContain('Aún no disponible');
  });

  it('sin permiso de administrador no ofrece comandos ni emparejar', () => {
    ctx.esAdmin.set(false);
    const f = crear([estado({})]);
    expect(f.nativeElement.querySelector('[data-comando]')).toBeNull();
    expect(q(f, 'codigo')).toBeNull();
  });

  it('el código se escribe en mayúsculas y con 6 caracteres', () => {
    const f = crear();
    const campo = q<HTMLInputElement>(f, 'codigo');
    campo.value = 'k7-p2 qxzz';
    campo.dispatchEvent(new Event('input'));
    expect(campo.value).toBe('K7P2QX');
    expect(f.componentInstance.codigo()).toBe('K7P2QX');
  });

  it('empareja con una pantalla existente', () => {
    const c = crear().componentInstance;
    c.codigo.set('K7P2QX');
    c.pantallaId.set('p1');
    c.emparejar();
    const r = http.expectOne(`${API}/reproductores/asignar`);
    expect(r.request.body).toEqual({ codigo_emparejamiento: 'K7P2QX', pantalla_id: 'p1' });
    r.flush({});
    http.expectOne(`${API}/oficinas/of1/pantallas/monitor`).flush([]);
    expect(c.resultadoEmparejar()?.error).toBeFalse();
    expect(c.codigo()).toBe('');
  });

  it('con oficina y área crea la pantalla y luego asigna; si falla, el reintento no crea otra', () => {
    const f = crear();
    const c = f.componentInstance;
    let creada = 0;
    c.pantallaCreada.subscribe(() => creada++);
    c.codigo.set('K7P2QX');
    c.destino.set('area');
    c.areaId.set('a1');
    c.emparejar();

    const crea = http.expectOne(`${API}/oficinas/of1/pantallas`);
    expect(crea.request.method).toBe('POST');
    expect(crea.request.body.nombre).toContain('Recepción');
    crea.flush({ id: 'p9', nombre: 'TV Recepción', oficina_id: 'of1' });
    expect(creada).toBe(1);

    http.expectOne(`${API}/reproductores/asignar`).flush({ codigo: 'CODIGO_INVALIDO', message: 'Código no encontrado' }, { status: 404, statusText: 'Not Found' });
    expect(c.resultadoEmparejar()?.texto).toBe('Código no encontrado');
    expect(c.destino()).toBe('pantalla');
    expect(c.pantallaId()).toBe('p9');

    c.emparejar();
    http.expectOne(`${API}/reproductores/asignar`).flush({});
    http.expectOne(`${API}/oficinas/of1/pantallas/monitor`).flush([]);
    expect(c.resultadoEmparejar()?.error).toBeFalse();
  });

  it('asignar sin backend se ve como «Aún no disponible»', () => {
    const f = crear();
    const c = f.componentInstance;
    c.codigo.set('K7P2QX');
    c.pantallaId.set('p1');
    c.emparejar();
    http.expectOne(`${API}/reproductores/asignar`).flush({}, { status: 404, statusText: 'Not Found' });
    f.detectChanges();
    expect(q(f, 'resultado-emparejar').textContent).toContain('Aún no disponible');
  });

  it('en la web muestra lo que da la nube, sin llamar al nodo ni ofrecer escanear', () => {
    const f = crear([], [
      equipo({ id: 'e1', tipo: 'CHROMECAST', nombre: 'Cast sala', requiere_internet: null }),
      equipo({ id: 'e2', tipo: 'APPLE_TV', nombre: 'Apple sala' }),
    ]);
    const t = q(f, 'equipos').textContent ?? '';
    expect(t).toContain('Detectado no significa funcionando');
    expect(t).toContain('Requiere internet: sin confirmar');
    expect(t).toContain('Se detecta pero no se puede controlar');
    expect(q(f, 'escanear')).toBeNull();
    http.expectNone(r => r.url.includes('/api/v1/nodo/'));
  });

  it('con nodo alcanzable lee los equipos en la LAN y permite escanear', () => {
    base.nodoUrl.set(NODO);
    base.alcanzable.set(true);
    const f = TestBed.createComponent(MonitorPantallas);
    f.detectChanges();
    http.expectOne(`${API}/oficinas/of1/pantallas/monitor`).flush([]);
    http.expectOne(`${API}/oficinas/of1/pantallas`).flush([]);
    http.expectOne(r => r.url === `${API}/oficinas/of1/croquis`).flush(null);
    http.expectNone(`${API}/oficinas/of1/nodo`);
    http.expectOne(`${NODO}/api/v1/nodo/equipos-detectados`).flush([equipo({})]);
    f.detectChanges();
    expect(texto(f)).toContain('TV pasillo');

    q<HTMLButtonElement>(f, 'escanear').click();
    const r = http.expectOne(`${NODO}/api/v1/nodo/equipos-detectados/escanear`);
    expect(r.request.method).toBe('POST');
    r.flush([equipo({ id: 'e9', nombre: 'TV nueva' })]);
    f.detectChanges();
    expect(texto(f)).toContain('TV nueva');
  });

  it('un 404 del monitor y de los equipos se ve como «Aún no disponible»', () => {
    const f = TestBed.createComponent(MonitorPantallas);
    f.detectChanges();
    http.expectOne(`${API}/oficinas/of1/pantallas/monitor`).flush({}, { status: 404, statusText: 'Not Found' });
    http.expectOne(`${API}/oficinas/of1/pantallas`).flush([]);
    http.expectOne(r => r.url === `${API}/oficinas/of1/croquis`).flush(null);
    http.expectOne(`${API}/oficinas/of1/nodo`).flush({}, { status: 404, statusText: 'Not Found' });
    f.detectChanges();
    expect(q(f, 'monitor-no-disponible').textContent).toContain('Aún no disponible');
    expect(q(f, 'equipos-no-disponible').textContent).toContain('Aún no disponible');
  });

  it('un fallo pasajero conserva lo último que se sabía', () => {
    const f = crear([estado({})]);
    f.componentInstance.refrescar();
    http.expectOne(`${API}/oficinas/of1/pantallas/monitor`).flush({}, { status: 500, statusText: 'Error' });
    f.detectChanges();
    expect(f.componentInstance.estados().length).toBe(1);
    expect(texto(f)).toContain('No se pudo actualizar');
  });

  describe('refresco', () => {
    beforeEach(() => jasmine.clock().install());
    afterEach(() => jasmine.clock().uninstall());

    it('refresca cada 20 s y se apaga al destruir', () => {
      const f = crear([estado({})]);
      jasmine.clock().tick(20_000);
      http.expectOne(`${API}/oficinas/of1/pantallas/monitor`).flush([estado({})]);
      f.destroy();
      jasmine.clock().tick(60_000);
      http.expectNone(`${API}/oficinas/of1/pantallas/monitor`);
    });
  });

  it('un 404 del Monitor no rompe la lista de pantallas', () => {
    const f = TestBed.createComponent(Pantallas);
    f.detectChanges();
    http.expectOne(`${API}/oficinas/of1/pantallas`).flush([{
      id: 'p1', nombre: 'TV sala', activa: true, en_linea: true, layout: 'SOLO_TURNOS', orientacion: 'HORIZONTAL', tema: 'OSCURO',
      voz: true, sonido: true, turnos_visibles: 5, playlists: [], servicios: [], codigo_publico: 'ABC', url: 'http://x', qr_data_uri: null,
    }]);
    http.expectOne(r => r.url === `${API}/oficinas/of1/playlists` || r.url.includes('/playlists')).flush([]);
    http.expectOne(r => r.url.includes('/servicios')).flush([]);
    f.detectChanges();
    expect(texto(f)).toContain('TV sala');

    q<HTMLButtonElement>(f, 'pestana-monitor').click();
    f.detectChanges();
    http.expectOne(`${API}/oficinas/of1/pantallas/monitor`).flush({}, { status: 404, statusText: 'Not Found' });
    http.expectOne(`${API}/oficinas/of1/pantallas`).flush([]);
    http.expectOne(r => r.url === `${API}/oficinas/of1/croquis`).flush(null);
    http.expectOne(`${API}/oficinas/of1/nodo`).flush({}, { status: 404, statusText: 'Not Found' });
    f.detectChanges();
    expect(texto(f)).toContain('Aún no disponible');

    q<HTMLButtonElement>(f, 'pestana-lista').click();
    f.detectChanges();
    expect(f.nativeElement.querySelector('.pantalla')).not.toBeNull();
    expect(texto(f)).toContain('TV sala');
  });
});
