import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { GestionDocumentalService } from './gestion-documental.service';

describe('GestionDocumentalService · identidad (tipo, número)', () => {
  let svc: GestionDocumentalService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    svc = TestBed.inject(GestionDocumentalService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  /** Una sola petición: número limpio y, si se conoce, el tipo canónico (ADR-010). */
  const pedir = (numero: string, tipo: string | null) =>
    http.expectOne((r) => r.url.endsWith('/gestion_documental/documentos/')
      && r.params.get('cedula') === numero
      && r.params.get('tipo_documento') === tipo);

  it('CC: una petición con la pareja (CC, número)', () => {
    let out: any[] = [];
    svc.getDocumentosDeCandidato('6799446', { tipoDoc: 'C.C' }).subscribe((r) => (out = r));
    pedir('6799446', 'CC').flush([{ id: 1, type: 7 }]);
    expect(out.map((d) => d.id)).toEqual([1]);
  });

  it('PET/P.P.T/PEP: UNA petición con tipo PPT, sin pedir la llave con x', () => {
    let out: any[] = [];
    svc.getDocumentosDeCandidato('6799446', { tipoDoc: 'PET' }).subscribe((r) => (out = r));
    pedir('6799446', 'PPT').flush([{ id: 30, type: 5 }, { id: 10, type: 4 }]);
    expect(out.map((d) => d.id)).toEqual([30, 10]);
    http.expectNone((r) => r.params.get('cedula') === 'x6799446');
  });

  it('número con la X de antes: sale limpio y, sin tipo, se infiere PPT', () => {
    svc.getDocumentosDeCandidato('X6799446').subscribe();
    pedir('6799446', 'PPT').flush([]);
  });

  it('sin tipo conocido: sin el parámetro', () => {
    svc.getDocumentosDeCandidato('6799446').subscribe();
    pedir('6799446', null).flush([]);
  });

  it('un 404 es expediente vacío, no error', () => {
    let out: any[] | null = null;
    svc.getDocumentosDeCandidato('6799446', { tipoDoc: 'PPT' }).subscribe((r) => (out = r));
    pedir('6799446', 'PPT').flush('no', { status: 404, statusText: 'Not Found' });
    expect(out!).toEqual([]);
  });

  it('caché por (tipo, número) e invalidación por número con cualquier tipo', () => {
    svc.getDocumentosDeCandidato('6799446', { tipoDoc: 'PPT' }).subscribe();
    pedir('6799446', 'PPT').flush([]);
    svc.getDocumentosDeCandidato('6799446', { tipoDoc: 'PET' }).subscribe();
    http.expectNone(() => true);
    svc.invalidarDocumentos('x6799446');
    svc.getDocumentosDeCandidato('6799446', { tipoDoc: 'PPT' }).subscribe();
    pedir('6799446', 'PPT').flush([]);
  });

  it('getDocuments manda el número limpio y el tipo de la ficha', () => {
    svc.getDocuments('X6799446', 29, undefined, undefined, 'P.P.T').subscribe();
    const req = http.expectOne((r) => r.url.endsWith('/gestion_documental/documentos/'));
    expect(req.request.params.get('cedula')).toBe('6799446');
    expect(req.request.params.get('tipo_documento')).toBe('PPT');
    expect(req.request.params.get('type')).toBe('29');
    req.flush([]);
  });

  it('validarHojaCedula y armarCedulaAmpliada: número limpio + tipo, nunca x', () => {
    const f = new File(['x'], 'c.pdf', { type: 'application/pdf' });
    svc.validarHojaCedula('6799446', f, 'PET').subscribe();
    const v = http.expectOne((r) => r.url.endsWith('/cedula/hoja/validar'));
    expect((v.request.body as FormData).get('owner_id')).toBe('6799446');
    expect((v.request.body as FormData).get('tipo_documento')).toBe('PPT');
    v.flush({ ok: true });

    svc.armarCedulaAmpliada('X6799446', 'CE').subscribe();
    const a = http.expectOne((r) => r.url.includes('/cedula-ampliada/'));
    expect(a.request.url).toMatch(/\/cedula-ampliada\/6799446$/);
    expect(a.request.params.get('tipo_documento')).toBe('CE');
    a.flush({ estado: 'YA_ESTABA', id: 1 });
  });

  it('guardarDocumento: owner limpio y tipo canónico (con red)', () => {
    const f = new File(['x'], 'a.pdf', { type: 'application/pdf' });
    svc.guardarDocumento('Cedula', 'X6799446', 29, f, undefined, 'PET').subscribe();
    const req = http.expectOne((r) => r.url.endsWith('/plantillas/excel/documentos/cargar'));
    const fd = req.request.body as FormData;
    expect(fd.get('owner_id')).toBe('6799446');
    expect(fd.get('tipo_documento')).toBe('PPT');
    req.flush({ id: 1 });
  });
});
