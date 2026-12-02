import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { actaDeEjemplo, comprobanteDeEjemplo } from '../pruebas/datos-de-prueba';
import { DocumentosComercializadora } from './documentos';

describe('DocumentosComercializadora (los PDF que piden las pantallas)', () => {
  let documentos: DocumentosComercializadora;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    documentos = TestBed.inject(DocumentosComercializadora);
  });

  it('genera el comprobante de egreso con el número del envío en el nombre del archivo', () => {
    const r = documentos.comprobante(comprobanteDeEjemplo(), { salida: 'ninguna' });
    expect(r.nombreArchivo).toBe('Comprobante_egreso_ENV-261112-0003.pdf');
    expect(r.paginas).toBe(1);
  });

  it('genera el acta de recibido con el número del acta en el nombre del archivo', () => {
    const r = documentos.acta(actaDeEjemplo(), { salida: 'ninguna' });
    expect(r.nombreArchivo).toBe('Acta_recibido_ACT-261113-0001.pdf');
    expect(r.textos.some(t => t.texto === 'ACT-261113-0001')).toBeTrue();
  });
});
