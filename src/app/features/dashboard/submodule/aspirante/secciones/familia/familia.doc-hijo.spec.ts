/**
 * Tipo y número de documento de los hijos en «Familia y referencias» (24-nov-2026): lista
 * SISPRO/BDUA (catálogo TIPOS_DOC_DEPENDIENTE) y número validado según el tipo del mismo hijo.
 */
import { FichaAspirante } from '../../models/ficha.model';
import { AYUDA_TIPO_DOC_HIJO, REGLAS_DOC_HIJO, inputmodeDocHijo, problemaDocumentoHijo } from '../../utils/esquema-v2';
import { SECCION_FAMILIA, SUB_HIJO } from './familia.config';

describe('Aspirante · documento de los hijos', () => {
  const campo = (clave: string) =>
    SECCION_FAMILIA.campos.find((c) => c.subseccion === SUB_HIJO && c.clave === clave)!;

  it('cubre los tipos de SISPRO/BDUA con los códigos del sistema (PPT y PEP)', () => {
    expect(Object.keys(REGLAS_DOC_HIJO).sort()).toEqual(
      ['AS', 'CC', 'CD', 'CE', 'CN', 'DE', 'MS', 'PA', 'PEP', 'PPT', 'RC', 'SC', 'TI']);
  });

  it('el tipo sale de TIPOS_DOC_DEPENDIENTE, con la ayuda de qué documento tiene el hijo', () => {
    const tipo = campo('tipo_documento');
    expect(tipo.catalogo).toBe('TIPOS_DOC_DEPENDIENTE' as never);
    expect(tipo.ayuda).toBe(AYUDA_TIPO_DOC_HIJO);
  });

  it('el número es texto (admite el pasaporte) y se valida con el tipo del mismo hijo', () => {
    const num = campo('numero_de_documento');
    expect(num.tipo).toBe('texto');
    expect(num.validaciones?.soloDigitos).toBeFalsy();
    expect(num.validaciones?.maximo).toBe(20);
    const validar = num.validaciones!.validar!;
    const ficha = {} as FichaAspirante;
    const con = (tipo: string) => ({ item: { tipo_documento: tipo }, indice: 0 });
    expect(validar('1023456789', ficha, con('RC'))).toBeNull();
    expect(validar('123', ficha, con('RC'))).toEqual(jasmine.any(String));
    expect(validar('AB1234567', ficha, con('PA'))).toBeNull();
    expect(validar('AB1234567', ficha, con('PPT'))).toEqual(jasmine.any(String));
    expect(validar('5864113', ficha, con('PPT'))).toBeNull();
    expect(validar('123456789012345', ficha, con('PEP'))).toBeNull();
    // Sin tipo todavía, o un tipo viejo que no está en la lista: no se adivina.
    expect(validar('123', ficha, con(''))).toBeNull();
    expect(validar('123', ficha, undefined)).toBeNull();
  });

  it('reglas por tipo', () => {
    expect(problemaDocumentoHijo('TI', '10234567891')).toBeNull();
    expect(problemaDocumentoHijo('TI', '1.023.456.789')).not.toBeNull();
    expect(problemaDocumentoHijo('CE', '12345678')).not.toBeNull();
    expect(problemaDocumentoHijo('MS', '11001A0001')).toBeNull();
    expect(problemaDocumentoHijo('c.c', '52123456')).toBeNull();
    expect(problemaDocumentoHijo('RC', '')).toBeNull();
    expect(inputmodeDocHijo('PA')).toBe('text');
    expect(inputmodeDocHijo('RC')).toBe('numeric');
  });
});
