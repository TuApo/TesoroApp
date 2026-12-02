import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';

import { FirmasDeLibranza, FirmasLibranzaApi } from './firmas-libranza-api';
import { FirmasLibranza } from './firmas-libranza';

function lista(cambios: Partial<FirmasDeLibranza> = {}): FirmasDeLibranza {
  return {
    transaccion_id: 900, codigo_autorizacion: 'MER-261124-0007', estado: 'EJECUTADA', modo_prueba: true, disponible: true,
    firmas: [
      { id: 32, clase: 'TRAZO', momento: 'EJECUTAR', tipo: 'image/png', tamano: 900, guardada_por: 'cajera@x.co', guardada_en: '2026-11-24T15:20:00Z' },
      { id: 31, clase: 'ADJUNTO', momento: 'DESPUES', tipo: 'application/pdf', tamano: 18000, guardada_por: 'n@x.co', guardada_en: '2026-11-24T14:05:00Z' },
    ],
    ...cambios,
  };
}

describe('FirmasLibranza (T10, libranza firmada en modo prueba)', () => {
  let fixture: ComponentFixture<FirmasLibranza>;
  let api: { listar: jasmine.Spy; archivo: jasmine.Spy; guardar: jasmine.Spy };
  const texto = () => ((fixture.nativeElement as HTMLElement).textContent ?? '').replace(/\s+/g, ' ');
  const botones = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).map(b => (b.textContent ?? '').trim());

  async function crear(respuesta: unknown, entradas: Record<string, unknown> = {}) {
    api = {
      listar: jasmine.createSpy('listar').and.returnValue(respuesta),
      archivo: jasmine.createSpy('archivo').and.returnValue(of(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }))),
      guardar: jasmine.createSpy('guardar').and.returnValue(of({ id: 33 })),
    };
    await TestBed.configureTestingModule({
      imports: [FirmasLibranza],
      providers: [provideZonelessChangeDetection(), { provide: FirmasLibranzaApi, useValue: api }],
    }).compileComponents();
    fixture = TestBed.createComponent(FirmasLibranza);
    fixture.componentRef.setInput('transaccionId', 900);
    for (const [k, v] of Object.entries(entradas)) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  afterEach(() => fixture?.destroy());

  it('lista lo guardado (la firma más reciente «sale en la libranza») con el letrero de modo prueba', async () => {
    await crear(of(lista()));
    const t = texto();
    expect(t).toContain('Modo prueba');
    expect(t).toContain('Firma en pantalla');
    expect(t).toContain('sale en la libranza');
    expect(t).toContain('Escaneo (PDF)');
    expect(t).toContain('no se borra ni se cambia');
    expect(api.listar).toHaveBeenCalledWith(900);
  });

  it('ofrece firmar y adjuntar, pero nunca borrar', async () => {
    await crear(of(lista()));
    expect(botones().some(b => b.includes('Firmar en pantalla'))).toBeTrue();
    expect(botones().some(b => b.includes('Adjuntar foto o escaneo'))).toBeTrue();
    expect(botones().some(b => /borrar|eliminar|quitar/i.test(b))).toBeFalse();
  });

  it('guardar un trazo manda clase TRAZO con el momento de la pantalla y recarga la lista', async () => {
    await crear(of(lista({ firmas: [] })), { momento: 'AUTORIZAR' });
    const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
    await fixture.componentInstance.guardarTrazo({ png, ancho: 300, alto: 80 });
    expect(api.guardar).toHaveBeenCalledOnceWith(900, 'TRAZO', 'AUTORIZAR', png, 'firma.png');
    expect(api.listar).toHaveBeenCalledTimes(2);
  });

  it('una autorización anulada se ve, pero no deja guardar', async () => {
    await crear(of(lista({ estado: 'ANULADA' })));
    expect(texto()).toContain('ya no se guardan firmas nuevas');
    expect(botones().some(b => b.includes('Firmar en pantalla'))).toBeFalse();
  });

  it('si el servidor aún no tiene la libranza firmada, lo dice sin romper nada', async () => {
    await crear(throwError(() => new HttpErrorResponse({ status: 404, error: {} })));
    expect(texto()).toContain('todavía no está activa');
    expect(botones().some(b => b.includes('Firmar en pantalla'))).toBeFalse();
  });

  describe('R4-T7: firma registrada en contratación con un clic', () => {
    it('con la firma en contratación y un servidor que sabe traerla, ofrece «Usar la firma registrada en contratación»', async () => {
      const usar = jasmine.createSpy('usar').and.returnValue(of({ id: 40, clase: 'CONTRATACION' }));
      await crear(of(lista({ numero_documento: '1099999001', contratacion_disponible: true })));
      Object.assign(api, { usarFirmaDeContratacion: usar });
      // La que ya se trae para comparar (T-A9): aquí, como si contratación la hubiera devuelto.
      fixture.componentInstance.firmaContratacion.set('blob:firma-de-contratacion');
      fixture.detectChanges();
      expect(botones().some(b => b.includes('Usar la firma registrada en contratación'))).toBeTrue();
      await fixture.componentInstance.usarFirmaDeContratacion();
      expect(usar).toHaveBeenCalledWith(900, 'DESPUES');
    });

    it('sin la bandera del servidor (servidor anterior) no lo ofrece; la de contratación sale rotulada en la lista', async () => {
      await crear(of(lista({
        numero_documento: '1099999001',
        firmas: [{ id: 40, clase: 'CONTRATACION', momento: 'DESPUES', tipo: 'image/png', tamano: 900, guardada_por: 'c@x.co', guardada_en: '2026-11-30T12:00:00Z' }],
      })));
      expect(botones().some(b => b.includes('Usar la firma registrada en contratación'))).toBeFalse();
      expect(texto()).toContain('Firma registrada en contratación');
      expect(texto()).toContain('sale en la libranza');
    });

    it('la huella no aparece mientras FIRMA_HUELLA esté apagada', async () => {
      await crear(of(lista()));
      expect(botones().some(b => b.includes('huella'))).toBeFalse();
    });
  });
});
