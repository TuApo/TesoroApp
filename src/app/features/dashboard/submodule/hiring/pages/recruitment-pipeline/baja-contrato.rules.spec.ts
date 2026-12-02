import {
  CAMPO_CONFIRMACION_BAJA, CODIGO_RECHAZO_FIRMADO, PALABRA_SIN_CODIGO, avisoBajaFirmadoHtml, confirmaBaja,
  contratoFirmadoEnPlataforma, esRechazoPorFirmado, palabraConfirmacionBaja, puedeDarDeBajaDirecto,
} from './baja-contrato.rules';

/**
 * Proceso como el 327008 del caso del 19-nov. Nace a medianoche de Bogotá para que la prueba no
 * dependa de la zona horaria del navegador: `firmada_en` (dd/mm/aaaa) se lee en hora local.
 */
const proceso = (id: number, contrato: any = { contrato_activo: true, codigo_contrato: '727536' }) => ({
  id, contratado: true, created_at: '2026-11-19T05:00:00Z', contrato,
});
const firmada = { estado: 'FIRMADA', firmada_en: '19/11/2026 11:41:36' };

describe('baja de un contrato firmado', () => {
  it('firmado en la plataforma: firma FIRMADA después de nacer el proceso', () => {
    expect(contratoFirmadoEnPlataforma(proceso(327008), firmada)).toBeTrue();
  });

  it('sin firma, pendiente o con una firma de un contrato anterior no cuenta', () => {
    expect(contratoFirmadoEnPlataforma(proceso(327008), null)).toBeFalse();
    expect(contratoFirmadoEnPlataforma(proceso(327008), { estado: 'PENDIENTE', firmada_en: null })).toBeFalse();
    expect(contratoFirmadoEnPlataforma(proceso(327008), { estado: 'FIRMADA', firmada_en: '01/10/2026 10:00:00' }))
      .toBeFalse();
  });

  it('un contrato de papel (antes de la firma electrónica) se sigue dando de baja sin confirmar', () => {
    expect(contratoFirmadoEnPlataforma(proceso(104148), firmada)).toBeFalse();
  });

  it('un contrato ya retirado no pide confirmación', () => {
    expect(contratoFirmadoEnPlataforma(proceso(327008, { contrato_activo: false }), firmada)).toBeFalse();
    expect(contratoFirmadoEnPlataforma(null, firmada)).toBeFalse();
  });

  it('la confirmación es el código del contrato, sin espacios ni mayúsculas', () => {
    expect(palabraConfirmacionBaja('727536')).toBe('727536');
    expect(confirmaBaja(' 727536 ', '727536')).toBeTrue();
    expect(confirmaBaja('727 536', '727536')).toBeTrue();
    expect(confirmaBaja('727537', '727536')).toBeFalse();
    expect(confirmaBaja('', '727536')).toBeFalse();
    expect(confirmaBaja(null, '727536')).toBeFalse();
  });

  it('sin código se escribe DAR DE BAJA', () => {
    expect(palabraConfirmacionBaja(null)).toBe(PALABRA_SIN_CODIGO);
    expect(confirmaBaja('dar de baja', '')).toBeTrue();
    expect(confirmaBaja('', '')).toBeFalse();
  });

  it('reconoce el 409 de ms-hr y solo ese', () => {
    expect(esRechazoPorFirmado({ status: 409, error: { codigo: CODIGO_RECHAZO_FIRMADO } })).toBeTrue();
    expect(esRechazoPorFirmado({ status: 409, error: { codigo: 'TARJETA_NO_ASIGNABLE' } })).toBeFalse();
    expect(esRechazoPorFirmado({ status: 500, error: { codigo: CODIGO_RECHAZO_FIRMADO } })).toBeFalse();
    expect(esRechazoPorFirmado(null)).toBeFalse();
  });

  it('el aviso dice que está firmado, ofrece Modificar de todas formas y escapa lo del servidor', () => {
    const html = avisoBajaFirmadoHtml({ codigo: '727536', firmadaEn: '19/11/2026 11:41:36' });
    expect(html).toContain('FIRMADO');
    expect(html).toContain('727536');
    expect(html).toContain('19/11/2026 11:41:36');
    expect(html).toContain('Modificar de todas formas');
    expect(html).toContain('volver a firmar');
    expect(html).toContain('id="swal-confirma-baja"');
    expect(avisoBajaFirmadoHtml({ codigo: '<b>x</b>' })).not.toContain('<b>x</b>');
  });

  it('el campo de confirmación es el que espera ms-hr', () => {
    expect(CAMPO_CONFIRMACION_BAJA).toBe('confirmar_baja_firmado');
  });
});

describe('quién da de baja y quién la pide (28-nov)', () => {
  it('jefe de área, gerencia y ADMIN dan de baja directo, con cualquier grafía del rol', () => {
    expect(puedeDarDeBajaDirecto(['JEFE-DE-AREA'])).toBeTrue();
    expect(puedeDarDeBajaDirecto(['Jefe de área'])).toBeTrue();
    expect(puedeDarDeBajaDirecto(['COORDINADOR', 'GERENCIA'])).toBeTrue();
    expect(puedeDarDeBajaDirecto(['ROLE_ADMIN'])).toBeTrue();
  });

  it('el resto (o sin roles legibles) la pide al jefe de área', () => {
    expect(puedeDarDeBajaDirecto(['COORDINADOR'])).toBeFalse();
    expect(puedeDarDeBajaDirecto(['SELECCION', 'CONTRATACION'])).toBeFalse();
    expect(puedeDarDeBajaDirecto([])).toBeFalse();
    expect(puedeDarDeBajaDirecto(null)).toBeFalse();
  });
});
