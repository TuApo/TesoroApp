import { provideZonelessChangeDetection } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { CondicionesExternos, Revision } from '../servicios/externos-api';
import { ExternosFeria, diaMesAnio } from './externos-feria';

const BASE = '/gestion_tesoreria/v2/feria/externos';

const CONDICIONES: CondicionesExternos = {
  activo: true, excede_cupo: 'CARGAR_MARCADA', valor_maximo_linea: 5_000_000, filas_maximas: 1000, dias_atras: 90,
  observacion_minima: 5, cuotas_por_defecto: 2, cuotas_maximas: 6,
  proveedores: [{ nombre: 'Maletas El Viajero', nit: '900123' }],
};

function revision(parcial: Partial<Revision> = {}): Revision {
  return {
    proveedor: 'Maletas El Viajero', proveedor_nit: null, feria: 'Feria diciembre', archivo_nombre: 'maletas.xlsx',
    archivo_sha256: 'abc', errores_archivo: [],
    resumen: { lineas: 2, ok: 1, excede_cupo: 1, errores: 0, personas: 1, total: 240000, total_ok: 180000, total_excede: 60000 },
    excede_cupo_modo: 'CARGAR_MARCADA', observacion_minima: 5, puede_confirmar: true,
    filas: [
      { fila: 2, estado: 'OK', numero_documento: '1012345678', nombre_en_archivo: 'Ana', nombre_persona: 'PEREZ ANA', descripcion: 'Maleta',
        fecha_venta: '2026-11-28', valor: 180000, cuotas: 2, cupo_antes: 200000, observacion: null, errores: [], advertencias: [] },
      { fila: 3, estado: 'EXCEDE_CUPO', numero_documento: '1012345678', nombre_en_archivo: 'Ana', nombre_persona: 'PEREZ ANA', descripcion: 'Morral',
        fecha_venta: '2026-11-28', valor: 60000, cuotas: 2, cupo_antes: 20000, observacion: null, errores: [],
        advertencias: ['Pasa el cupo: le quedan $20.000 y la venta es de $60.000.'] },
    ],
    ...parcial,
  };
}

describe('ExternosFeria (R4-C4: proveedores externos de feria)', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ExternosFeria],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  async function abrir() {
    const f = TestBed.createComponent(ExternosFeria);
    f.detectChanges();
    http.expectOne(r => r.url.endsWith(`${BASE}/condiciones`)).flush(CONDICIONES);
    http.expectOne(r => r.url.endsWith(`${BASE}/cargas`)).flush({ items: [] });
    await new Promise(r => setTimeout(r, 0));
    await f.whenStable();
    f.detectChanges();
    return f;
  }

  it('abre con el letrero «Modo prueba», los tres pasos y la plantilla', async () => {
    const f = await abrir();
    const raiz = f.nativeElement as HTMLElement;
    expect(raiz.querySelector('app-comer-modo-prueba')).not.toBeNull();
    expect(raiz.textContent).toContain('Plantilla para el proveedor');
    expect(raiz.textContent).toContain('Todavía no hay cargas de proveedores externos');
  });

  it('elegir un proveedor conocido trae su NIT; la plantilla va con proveedor, NIT y feria', async () => {
    const f = await abrir();
    const c = f.componentInstance;
    c.elegirProveedor('Maletas El Viajero');
    c.feria.set('Feria diciembre');
    expect(c.nit()).toBe('900123');
    const p = c.descargarPlantilla();
    const req = http.expectOne(r => r.url.endsWith(`${BASE}/plantilla`));
    expect(req.request.params.get('proveedor')).toBe('Maletas El Viajero');
    expect(req.request.params.get('nit')).toBe('900123');
    expect(req.request.params.get('feria')).toBe('Feria diciembre');
    req.flush(new Blob(['x']));
    await p;
  });

  it('un archivo que no es .xlsx no se manda a revisar', async () => {
    const f = await abrir();
    const c = f.componentInstance;
    await c.elegirArchivo({ target: { files: [new File(['a'], 'ventas.csv')], value: '' } } as unknown as Event);
    expect(c.errorRevision()).toContain('.xlsx');
    expect(c.archivo()).toBeNull();
  });

  it('revisar: la que pasa el cupo exige observación antes de confirmar; confirmar manda clave y observaciones', async () => {
    const f = await abrir();
    const c = f.componentInstance;
    const archivo = new File(['x'], 'maletas.xlsx');
    const p = c.elegirArchivo({ target: { files: [archivo], value: '' } } as unknown as Event);
    http.expectOne(r => r.url.endsWith(`${BASE}/previsualizar`)).flush(revision());
    await p;
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).textContent).toContain('Excede cupo');
    expect(c.faltanObservaciones()).toEqual([3]);
    expect(c.puedeConfirmar()).toBeFalse();

    c.escribirObservacion(3, 'Ya se entregó en la feria');
    expect(c.puedeConfirmar()).toBeTrue();
    const conf = c.confirmar();
    const req = http.expectOne(r => r.url.endsWith(`${BASE}/confirmar`));
    const cuerpo = req.request.body as FormData;
    expect(cuerpo.get('archivo')).toBeTruthy();
    expect(String(cuerpo.get('clave_idempotencia'))).toBeTruthy();
    expect(JSON.parse(String(cuerpo.get('observaciones')))).toEqual({ 3: 'Ya se entregó en la feria' });
    req.flush({ id: 7, proveedor: 'Maletas El Viajero', feria: 'Feria diciembre', lineas: 2, lineas_excede: 1, total: 240000,
      estado: 'ACTIVA', lineas_activas: 2, total_activo: 240000, lineas_descontadas: 0, puede_deshacer: true, reintento: false });
    await new Promise(r => setTimeout(r, 0));
    http.expectOne(r => r.url.endsWith(`${BASE}/cargas`)).flush({ items: [] });
    await conf;
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).textContent).toContain('Carga #7 guardada');
    expect(c.revision()).toBeNull();
  });

  it('con errores no deja confirmar y muestra primero las filas con error', async () => {
    const f = await abrir();
    const c = f.componentInstance;
    const p = c.elegirArchivo({ target: { files: [new File(['x'], 'm.xlsx')], value: '' } } as unknown as Event);
    http.expectOne(r => r.url.endsWith(`${BASE}/previsualizar`)).flush(revision({
      puede_confirmar: false,
      resumen: { lineas: 1, ok: 0, excede_cupo: 0, errores: 1, personas: 1, total: 1000, total_ok: 0, total_excede: 0 },
      filas: [{ fila: 2, estado: 'ERROR', numero_documento: '55555', nombre_en_archivo: 'Nadie', nombre_persona: null, descripcion: 'Maleta',
        fecha_venta: '2026-11-28', valor: 1000, cuotas: 2, cupo_antes: null, observacion: null,
        errores: ['La cédula 55555 no está en tesorería.'], advertencias: [] }],
    }));
    await p;
    f.detectChanges();
    expect(c.filtro()).toBe('error');
    expect(c.puedeConfirmar()).toBeFalse();
    expect((f.nativeElement as HTMLElement).textContent).toContain('no está en tesorería');
  });

  it('deshacer pide motivo y luego llama al servidor', async () => {
    const f = await abrir();
    const c = f.componentInstance;
    const carga = { id: 7, proveedor: 'Maletas', proveedor_nit: null, feria: 'F', archivo_nombre: null, lineas: 1, lineas_excede: 0,
      total: 1000, estado: 'ACTIVA', cargada_por: 'n', cargada_en: null, deshecha_por: null, deshecha_en: null, motivo_deshacer: null,
      lineas_activas: 1, total_activo: 1000, lineas_descontadas: 0, puede_deshacer: true };
    c.pedirDeshacer(carga);
    c.motivo.set('no');
    await c.deshacer(carga);
    expect(c.errorLista()).toContain('mínimo 5');
    c.motivo.set('El proveedor se equivocó de archivo');
    const p = c.deshacer(carga);
    const req = http.expectOne(r => r.url.endsWith(`${BASE}/cargas/7/deshacer`));
    expect(req.request.body).toEqual({ motivo: 'El proveedor se equivocó de archivo' });
    req.flush({ ...carga, estado: 'DESHECHA' });
    await new Promise(r => setTimeout(r, 0));
    http.expectOne(r => r.url.endsWith(`${BASE}/cargas`)).flush({ items: [] });
    await p;
    expect(c.aviso()).toContain('deshecha');
  });

  it('sin permiso (403) dice que esto lo carga Tesorería', async () => {
    const f = TestBed.createComponent(ExternosFeria);
    f.detectChanges();
    http.expectOne(r => r.url.endsWith(`${BASE}/condiciones`)).flush({ mensaje: 'no' }, { status: 403, statusText: 'Forbidden' });
    http.expectOne(r => r.url.endsWith(`${BASE}/cargas`)).flush({ mensaje: 'no' }, { status: 403, statusText: 'Forbidden' });
    await new Promise(r => setTimeout(r, 0));
    await f.whenStable();
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).textContent).toContain('Esto lo carga Tesorería');
  });

  it('con un servidor que aún no tiene el cargue (404) muestra un aviso tranquilo, no un error', async () => {
    const f = TestBed.createComponent(ExternosFeria);
    f.detectChanges();
    http.expectOne(r => r.url.endsWith(`${BASE}/condiciones`)).flush({}, { status: 404, statusText: 'Not Found' });
    http.expectOne(r => r.url.endsWith(`${BASE}/cargas`)).flush({}, { status: 404, statusText: 'Not Found' });
    await new Promise(r => setTimeout(r, 0));
    await f.whenStable();
    f.detectChanges();
    const raiz = f.nativeElement as HTMLElement;
    expect(raiz.textContent).toContain('aún no está activo');
    expect(raiz.querySelector('.tsr-alerta.critica')).toBeNull();
  });

  it('fechas día/mes/año', () => {
    expect(diaMesAnio('2026-11-28')).toBe('28/11/2026');
    expect(diaMesAnio(null)).toBe('');
  });
});
