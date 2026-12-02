import { firmaCompleta, firmaDeDocumento, firmadosPorClave, textoFirmasContrato } from './firma-contrato.util';
import type { EstadoFirma, FirmasContrato, SolicitudFirmaResumen } from '../../service/documentos-parametrizados/documentos-parametrizados.service';

/** 23-nov-2026, CC 1118836926: firmó en la oficina y la línea seguía en el correo pendiente. */
describe('firma-contrato.util', () => {
  const doc = (clave: string, nombre: string, canal: 'CORREO' | 'PRESENCIAL' | null, en: string | null = null) =>
    ({ codigo: clave.toUpperCase(), nombre, clave, firmado: canal != null, canal, firmada_en: en });

  const parcial: FirmasContrato = {
    requeridos: 3, firmados: 2, completa: false, ultima_firma_en: '23/11/2026 15:52:16',
    documentos: [
      doc('ficha-tecnica', 'Ficha técnica', 'PRESENCIAL', '23/11/2026 15:50:35'),
      doc('contrato', 'Contrato', 'PRESENCIAL', '23/11/2026 15:52:16'),
      doc('uso-imagen', 'Uso de imagen', null),
    ],
  };
  const completa: FirmasContrato = {
    ...parcial, firmados: 3, completa: true,
    documentos: [...parcial.documentos.slice(0, 2), doc('uso-imagen', 'Uso de imagen', 'CORREO', '23/11/2026 15:40:00')],
  };
  const correoPendiente = { estado: 'PENDIENTE', solicitada_en: '23/11/2026 14:46:43' } as SolicitudFirmaResumen;
  const estado = (over: Partial<EstadoFirma>): EstadoFirma => ({
    correo: 'x@y.co', correo_confirmado: true, nombre: 'X', documentos: [], motivo: null, ultima: null, ...over,
  });

  it('parcial en la oficina: dice cuántos, cuáles faltan y que el correo sigue pendiente', () => {
    expect(textoFirmasContrato(parcial, correoPendiente)).toBe(
      'Firmados 2 de 3 en la oficina · falta: «Uso de imagen» · sigue pendiente el correo del 23/11/2026 14:46:43');
  });

  it('completo por las dos vías: dice cuántos fueron en la oficina', () => {
    expect(textoFirmasContrato(completa, null)).toBe(
      'Firmados los 3 documentos (2 en la oficina) · el último el 23/11/2026 15:52:16');
  });

  it('sin nada firmado para este contrato (o ms-templates anterior): null, sigue la línea del correo', () => {
    expect(textoFirmasContrato({ ...parcial, firmados: 0 }, correoPendiente)).toBeNull();
    expect(textoFirmasContrato(undefined, correoPendiente)).toBeNull();
  });

  it('firmaCompleta: la del contrato gana al correo; sin ella, como antes', () => {
    expect(firmaCompleta(estado({ ultima: correoPendiente, firmas_contrato: completa }))).toBeTrue();
    expect(firmaCompleta(estado({ ultima: correoPendiente, firmas_contrato: parcial }))).toBeFalse();
    expect(firmaCompleta(estado({ ultima: { ...correoPendiente, estado: 'FIRMADA' } }))).toBeTrue();
    expect(firmaCompleta(estado({ ultima: { ...correoPendiente, estado: 'FIRMADA' }, firmas_contrato: parcial }))).toBeFalse();
    expect(firmaCompleta(null)).toBeFalse();
  });

  describe('firmaDeDocumento (rojo hasta firmar, verde al firmar)', () => {
    const aFirmar = parcial.documentos.map((d) => ({ codigo: d.codigo, nombre: d.nombre, clave: d.clave }));
    const ef = estado({ documentos: aFirmar, firmas_contrato: parcial });

    it('firmado en la oficina: verde, con la vía y la fecha', () => {
      expect(firmaDeDocumento(ef, 'ficha-tecnica', { listo: true, nombreArchivo: 'ficha-tecnica-firmado.pdf' }))
        .toEqual({ firmado: true, texto: 'Firmado en la oficina el 23/11/2026 15:50:35' });
    });

    it('le falta la firma: rojo, aunque haya una versión sin firmar en el expediente', () => {
      expect(firmaDeDocumento(ef, 'uso-imagen', { listo: false })).toEqual({ firmado: false, texto: 'Falta la firma del trabajador' });
      expect(firmaDeDocumento(ef, 'uso-imagen', { listo: true, nombreArchivo: 'uso-imagen.pdf' })!.firmado).toBeFalse();
    });

    it('un documento que el trabajador no firma no lleva marca', () => {
      expect(firmaDeDocumento(ef, 'examen-medico', { listo: false })).toBeNull();
      expect(firmaDeDocumento(ef, null, { listo: false })).toBeNull();
      expect(firmaDeDocumento(null, 'ficha-tecnica', { listo: false })).toBeNull();
    });

    it('ms-templates anterior (sin firmas_contrato): verde si en el expediente está su -firmado.pdf', () => {
      const viejo = estado({ documentos: aFirmar });
      expect(firmaDeDocumento(viejo, 'contrato', { listo: true, nombreArchivo: 'contrato-firmado.pdf' }))
        .toEqual({ firmado: true, texto: 'Firmado' });
      expect(firmaDeDocumento(viejo, 'contrato', { listo: false })!.firmado).toBeFalse();
    });
  });

  it('firmadosPorClave: solo los firmados, con la vía y la fecha', () => {
    const m = firmadosPorClave(parcial);
    expect(m.size).toBe(2);
    expect(m.get('ficha-tecnica')).toBe('en la oficina el 23/11/2026 15:50:35');
    expect(m.has('uso-imagen')).toBeFalse();
  });
});
