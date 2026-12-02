import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '@/environments/environment';
import {
  SevenetService, aCobertura, aDetalle, aExpediente, aGeneracion, aPagina, aPaqueteDetalle, aResumen, aRevision, mensajeError,
} from './sevenet.service';

/** Contrato de ms-sevenet (docs/sevenet/PLAN-INTEROP-SEVENET.md §4): rutas, parámetros y cuerpos snake_case. */
describe('SevenetService', () => {
  const BASE = `${environment.apiUrl}/api/v1/sevenet`;
  let api: SevenetService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(SevenetService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('pide los hijos de la raíz con fase y límite, y envuelve un arreglo pelado como página', () => {
    let r: unknown;
    api.arbol('raiz', 'gestion', null, 100).subscribe(p => (r = p));
    const req = http.expectOne(x => x.url === `${BASE}/arbol`);
    expect(req.request.params.get('padre')).toBe('raiz');
    expect(req.request.params.get('fase')).toBe('gestion');
    expect(req.request.params.get('limite')).toBe('100');
    expect(req.request.params.has('cursor')).toBeFalse();
    req.flush([{ id: 16, nombre: 'TS04 ARCHIVO GENERAL APOYO', es_documento: false, n_hijos: 3, origen: 'SEVENET' }]);
    expect(r).toEqual(jasmine.objectContaining({ siguiente: null, total: 1 }));
  });

  it('sigue el cursor del árbol en «Cargar más» y lee siguiente_cursor y total', () => {
    let r: unknown;
    api.arbol(16, null, 'c-200', 100).subscribe(p => (r = p));
    const req = http.expectOne(x => x.url === `${BASE}/arbol`);
    expect(req.request.params.get('padre')).toBe('16');
    expect(req.request.params.get('cursor')).toBe('c-200');
    expect(req.request.params.has('fase')).toBeFalse();
    req.flush({ items: [], siguiente_cursor: 'c-300', limite: 100, total: 1234 });
    expect(r).toEqual({ items: [], siguiente: 'c-300', total: 1234 });
  });

  it('busca solo con los filtros que tienen valor', () => {
    api.buscar({ cedula: ' 1999000108 ', tipo: 'CONTRATO', dependencia: 16, fase: null, q: '', desde: '2025-01-01' }, 'x', 50).subscribe();
    const req = http.expectOne(x => x.url === `${BASE}/buscar`);
    const p = req.request.params;
    expect(p.get('cedula')).toBe('1999000108');
    expect(p.get('tipo')).toBe('CONTRATO');
    expect(p.get('dependencia')).toBe('16');
    expect(p.get('desde')).toBe('2025-01-01');
    expect(p.get('cursor')).toBe('x');
    expect(p.has('fase')).toBeFalse();
    expect(p.has('q')).toBeFalse();
    req.flush({ items: [], siguiente: null, total: 0 });
  });

  it('arma la URL del PDF en vivo con inline=true', () => {
    expect(api.urlArchivo(10755336)).toBe(`${BASE}/documentos/10755336/archivo?inline=true`);
  });

  it('si la cobertura llega sin «tipos», completa código → id con los tipos TuApo de ms-sevenet', () => {
    let r: ReturnType<typeof aCobertura> | undefined;
    api.cobertura(['9']).subscribe(c => (r = c));
    http.expectOne(x => x.url === `${BASE}/personas/cobertura`).flush({ '9': { CONTRATO: 1 } });
    http.expectOne(`${BASE}/mapeo/tuapo-tipos`)
      .flush({ items: [{ type_id: 12, codigo: 'CONTRATO', nombre: 'Contrato' }, { type_id: 3, codigo: null, nombre: 'Sin código' }] });
    expect(r).toEqual({ porCedula: { '9': { CONTRATO: 1 } }, tipos: { CONTRATO: 12 }, mapeo: null });
  });

  it('los tipos TuApo caen al árbol de ms-documents si ms-sevenet no los sirve', () => {
    let t: unknown[] = [];
    api.tuapoTipos().subscribe(x => (t = x));
    http.expectOne(`${BASE}/mapeo/tuapo-tipos`).flush({}, { status: 404, statusText: 'x' });
    http.expectOne(x => x.url.endsWith('/gestion_documental/area/arbol')).flush({ tipos: [{ id: 5, codigo: 'HV', nombre: 'Hoja de vida', activo: true }] });
    expect(t).toEqual([{ id: 5, codigo: 'HV', nombre: 'Hoja de vida', padre_nombre: null, activo: true }]);
  });

  it('el mapeo de dependencias lee items y puede_aprobar, y guarda por id_dependencia', () => {
    let l: { items: unknown[]; puede_aprobar: boolean } | undefined;
    api.mapeoDependencias().subscribe(x => (l = x));
    http.expectOne(`${BASE}/mapeo/dependencias`).flush({ items: [{ id_dependencia: 16 }], siguiente: null, total: 1, puede_aprobar: false });
    expect(l).toEqual({ items: [{ id_dependencia: 16 }], puede_aprobar: false });
    api.guardarDependencia(16, { estado: 'APROBADO', empresa_tuapo: 'APOYO LABORAL', oficina_tuapo: null, area_tuapo: 'Documental', temporal_tuapo: 'AL', nota: null }).subscribe();
    const put = http.expectOne(`${BASE}/mapeo/dependencias/16`);
    expect(put.request.method).toBe('PUT');
    expect(put.request.body.temporal_tuapo).toBe('AL');
    put.flush({ id_dependencia: 16, estado: 'APROBADO' });
  });

  it('pide la cobertura de cédulas únicas separadas por coma', () => {
    let r: ReturnType<typeof aCobertura> | undefined;
    api.cobertura(['123', ' 456 ', '123', '']).subscribe(c => (r = c));
    const req = http.expectOne(x => x.url === `${BASE}/personas/cobertura`);
    expect(req.request.params.get('cedulas')).toBe('123,456');
    req.flush({ cedulas: { '123': { CONTRATO: 2, HV: 0 } }, tipos: { CONTRATO: 12 }, mapeo: 'propuesto' });
    expect(r).toEqual({ porCedula: { '123': { CONTRATO: 2 } }, tipos: { CONTRATO: 12 }, mapeo: 'propuesto' });
  });

  it('genera paquetes: modo y tipo en la query, filtros con valor en el cuerpo', () => {
    let r: unknown;
    api.generar('simular', { tipo: 'LOTE', dependencia: 16, fase: 'gestion', anio: 2025, limite: null }).subscribe(x => (r = x));
    const req = http.expectOne(x => x.url === `${BASE}/auditoria/paquetes/generar`);
    expect(req.request.method).toBe('POST');
    expect(req.request.params.get('modo')).toBe('simular');
    expect(req.request.params.get('tipo')).toBe('LOTE');
    expect(req.request.body).toEqual({ dependencia: 16, fase: 'gestion', anio: 2025 });
    req.flush({ modo: 'simular', tipo: 'LOTE', paquetes_nuevos: 3, documentos: 40, ya_existentes: 1, documentos_agregados: 0, ejemplos: ['LOTE:TS04'] });
    expect(r).toEqual(jasmine.objectContaining({ paquetes_nuevos: 3, ya_existentes: 1, ejemplos: ['LOTE:TS04'] }));
  });

  it('manda la revisión, el cierre, la etiqueta y el mapeo en snake_case', () => {
    let rv: ReturnType<typeof aRevision> | undefined;
    api.revisar(7, 99, { estado_revision: 'OBSERVADO', tipo_confirmado: 'CONTRATO', nota: 'ilegible' }).subscribe(x => (rv = x));
    const rev = http.expectOne(`${BASE}/auditoria/paquetes/7/documentos/99`);
    expect(rev.request.body).toEqual({ estado_revision: 'OBSERVADO', tipo_confirmado: 'CONTRATO', nota: 'ilegible' });
    rev.flush({ id_archivo: 99, estado_revision: 'OBSERVADO', paquete: { id: 7, clave: 'PERSONA:1', estado: 'EN_REVISION', n_revisados: 1 } });
    expect(rv?.documento?.estado_revision).toBe('OBSERVADO');
    expect(rv?.paquete?.n_revisados).toBe(1);

    api.cerrar(7, 'REVISADO', null, true).subscribe();
    const cer = http.expectOne(`${BASE}/auditoria/paquetes/7/cerrar`);
    expect(cer.request.body).toEqual({ estado: 'REVISADO', observaciones: null, forzar: true });
    cer.flush({ id: 7, estado: 'REVISADO' });

    api.etiquetar(99, '  revisado ').subscribe();
    const et = http.expectOne(`${BASE}/etiquetas`);
    expect(et.request.body).toEqual({ id_archivo: 99, etiqueta: 'revisado' });
    et.flush({});

    api.guardarMapeo(5, { estado: 'APROBADO', tuapo_type_id: 12, tuapo_type_codigo: 'CONTRATO', tuapo_type_nombre: 'Contrato', nivel: 'CONTRATO' }).subscribe();
    const map = http.expectOne(`${BASE}/mapeo/tipos/5`);
    expect(map.request.method).toBe('PUT');
    expect(map.request.body.tuapo_type_id).toBe(12);
    map.flush({});
  });

  it('la lista del mapeo trae sus filas y si quien mira puede aprobar', () => {
    let l: { items: unknown[]; puede_aprobar: boolean } | undefined;
    api.mapeoTipos().subscribe(x => (l = x));
    http.expectOne(`${BASE}/mapeo/tipos`).flush({ items: [{ id: 1 }, { id: 2 }], siguiente: null, puede_aprobar: true });
    expect(l?.items.length).toBe(2);
    expect(l?.puede_aprobar).toBeTrue();
  });

  it('pide los documentos de un paquete con doc_cursor y acepta el arreglo con documentos_siguiente_cursor', () => {
    let r: ReturnType<typeof aPaqueteDetalle> | undefined;
    api.paquete(7, 'k9').subscribe(x => (r = x));
    const req = http.expectOne(x => x.url === `${BASE}/auditoria/paquetes/7`);
    expect(req.request.params.get('doc_cursor')).toBe('k9');
    req.flush({ paquete: { id: 7, nombre: 'ANA' }, documentos: [{ id_archivo: 1 }], documentos_siguiente_cursor: 'k10', documentos_total: 900, eventos: [] });
    expect(r?.documentos).toEqual({ items: [{ id_archivo: 1 } as never], siguiente: 'k10', total: 900 });
    expect(r?.paquete.nombre).toBe('ANA');
  });

  it('el catálogo se pide una vez y se reintenta si falló', () => {
    api.catalogo().subscribe({ error: () => undefined });
    http.expectOne(x => x.url === `${BASE}/auditoria/resumen`).flush('caído', { status: 503, statusText: 'x' });
    api.catalogo().subscribe();
    api.catalogo().subscribe();
    http.expectOne(x => x.url === `${BASE}/auditoria/resumen`).flush({ total_documentos: 1, por_dependencia: [], por_fase: [], por_tipo: [], por_anio: [] });
  });
});

describe('normalizadores de ms-sevenet', () => {
  it('el detalle sale plano llegue plano o anidado, con el mapeo que manda', () => {
    const cand = [{ id: 1, estado: 'PROPUESTO', tuapo_type_codigo: 'A' }, { id: 2, estado: 'APROBADO', tuapo_type_codigo: 'B' }];
    const anidado = aDetalle({ documento: { id: 5, nombre: 'X', cedula: '1' }, mapeo: cand, indices: [{ id_indice: 1 }] });
    expect(anidado.id).toBe(5);
    expect(anidado.nombre).toBe('X');
    expect(anidado.mapeo?.id).toBe(2);
    expect(anidado.mapeo_candidatos.length).toBe(2);
    expect('documento' in anidado).toBeFalse();
    const plano = aDetalle({ id: 6, nombre: 'Y', mapeo: { id: 9, estado: 'PROPUESTO' }, mapeo_candidatos: cand });
    expect(plano.mapeo?.id).toBe(9);
    expect(plano.etiquetas).toEqual([]);
    expect(aDetalle({ id: 7, mapeo: null }).mapeo).toBeNull();
  });

  it('el inventario acepta n o n_documentos y el total en cualquiera de sus dos sitios', () => {
    const viejo = aResumen({ totales: { documentos: 10 }, por_fase: [{ fase: 'gestion', n_documentos: 7 }], por_dependencia: [{ id_dependencia: 16, codigo: 'TS04', n_documentos: 9 }] });
    expect(viejo.total_documentos).toBe(10);
    expect(viejo.por_fase[0].n).toBe(7);
    expect(viejo.por_dependencia[0]).toEqual(jasmine.objectContaining({ codigo: 'TS04', n: 9 }));
    const nuevo = aResumen({ total_documentos: 3, por_tipo: [{ tipo_sevenet: 'CONTRATO', tipo_tuapo: 'CONTRATO', mapeo_estado: 'APROBADO', n: 3 }] });
    expect(nuevo.total_documentos).toBe(3);
    expect(nuevo.por_tipo[0].n).toBe(3);
    expect(nuevo.por_anio).toEqual([]);
  });

  it('el expediente lee persona o resumen y el código del tipo en sus dos nombres', () => {
    const e = aExpediente({ cedula: '1', resumen: { coincidencia: 'EXACTA' }, grupos: [{ tipo_sevenet: 'HV', tipo_tuapo: 'HV', n_documentos: 2, documentos: [] }] });
    expect(e.persona?.['coincidencia']).toBe('EXACTA');
    expect(e.grupos[0]).toEqual(jasmine.objectContaining({ tuapo_type_id: null, tuapo_type_codigo: 'HV', n_documentos: 2 }));
    const n = aExpediente({ cedula: '1', persona: null, grupos: [{ tuapo_type_id: 3, tuapo_type_codigo: 'HV', tipo_tuapo_nombre: 'Hoja de vida' }] });
    expect(n.grupos[0]).toEqual(jasmine.objectContaining({ tuapo_type_id: 3, tipo_tuapo_nombre: 'Hoja de vida' }));
  });

  it('la generación lee ya_existentes/ejemplos o paquetes_existentes/muestra', () => {
    expect(aGeneracion({ modo: 'aplicar', paquetes_existentes: 2, muestra: ['a'] })).toEqual(jasmine.objectContaining({ modo: 'aplicar', ya_existentes: 2, ejemplos: ['a'] }));
  });

  it('el mensaje de error prefiere «mensaje» del servidor', () => {
    expect(mensajeError({ status: 503, error: { mensaje: 'Acota la búsqueda', message: 'x' } }, 'f')).toBe('Acota la búsqueda');
    expect(mensajeError({ status: 400, error: { message: 'Otro' } }, 'f')).toBe('Otro');
    expect(mensajeError({ status: 403, error: null }, 'f')).toContain('ADMIN');
    expect(mensajeError({ status: 500, error: 'texto' }, 'f')).toBe('f');
  });

  it('aPagina tolera null y páginas sin total', () => {
    expect(aPagina(null)).toEqual({ items: [], siguiente: null, total: null });
    expect(aPagina({ items: [1], siguiente: 'z' })).toEqual({ items: [1], siguiente: 'z', total: null });
  });

  it('aCobertura acepta el mapa pelado del contrato y descarta ceros y basura', () => {
    expect(aCobertura({ '1': { A: 1, B: 0, C: 'x' }, '2': null })).toEqual({ porCedula: { '1': { A: 1 } }, tipos: {}, mapeo: null });
    expect(aCobertura(undefined)).toEqual({ porCedula: {}, tipos: {}, mapeo: null });
    expect(aCobertura({ cedulas: {}, tipos: {}, mapeo: 'APROBADO' }).mapeo).toBe('aprobado');
    expect(aCobertura({ cedulas: {}, mapeo: 'otra cosa' }).mapeo).toBeNull();
  });
});
