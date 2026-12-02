import {
  campoMotivoContrario,
  campoMotivoDe,
  CODIGO_BLOQUEO_NO_APLICA,
  CODIGO_MOTIVO_NO_APLICA,
  esRechazoNoAplica,
  ESTADOS_OBSERVACION,
  limpiarTexto,
  MAX_MOTIVO,
  mensajeDelRechazo,
  MIN_MOTIVO_NO_APLICA,
  motivoNoAplicaSuficiente,
  observacionCompleta,
  pasaAAplica,
} from './observacion-evaluador.rules';

describe('observación del evaluador', () => {
  it('son exactamente tres estados', () => {
    expect(ESTADOS_OBSERVACION.map((e) => e.valor)).toEqual(['APLICA', 'NO_APLICA', 'EN_ESPERA']);
  });

  it('APLICA no pide motivo', () => {
    expect(campoMotivoDe('APLICA')).toBeNull();
    expect(observacionCompleta('APLICA', {})).toBeTrue();
  });

  it('NO_APLICA exige el motivo por el que no puede ser contratado', () => {
    expect(campoMotivoDe('NO_APLICA')).toBe('motivoNoAplica');
    expect(observacionCompleta('NO_APLICA', {})).toBeFalse();
    expect(observacionCompleta('NO_APLICA', { motivoNoAplica: '   ' })).toBeFalse();
    expect(observacionCompleta('NO_APLICA', { motivoNoAplica: 'Reportado por la finca' })).toBeTrue();
  });

  it('EN_ESPERA exige la observación de por qué aplica pero no ahora', () => {
    expect(campoMotivoDe('EN_ESPERA')).toBe('motivoEspera');
    expect(observacionCompleta('EN_ESPERA', {})).toBeFalse();
    expect(observacionCompleta('EN_ESPERA', { motivoEspera: 'Sin vacante de poscosecha' })).toBeTrue();
  });

  it('el motivo de un estado no vale para el otro', () => {
    expect(observacionCompleta('NO_APLICA', { motivoEspera: 'texto' })).toBeFalse();
    expect(observacionCompleta('EN_ESPERA', { motivoNoAplica: 'texto' })).toBeFalse();
  });

  it('sin estado elegido la observación no está completa', () => {
    for (const v of [null, undefined, '', 'CUALQUIERA']) {
      expect(observacionCompleta(v, { motivoNoAplica: 'x', motivoEspera: 'x' })).toBeFalse();
    }
  });

  it('el motivo se corta en el tope', () => {
    expect(observacionCompleta('NO_APLICA', { motivoNoAplica: 'x'.repeat(MAX_MOTIVO) })).toBeTrue();
    expect(observacionCompleta('NO_APLICA', { motivoNoAplica: 'x'.repeat(MAX_MOTIVO + 1) })).toBeFalse();
  });

  it('al elegir un estado se limpia el motivo del otro', () => {
    expect(campoMotivoContrario('NO_APLICA')).toBe('motivoEspera');
    expect(campoMotivoContrario('EN_ESPERA')).toBe('motivoNoAplica');
    expect(campoMotivoContrario('APLICA')).toBeNull();
  });
});

describe('NO APLICA con trazabilidad (REQ-001)', () => {
  it('el motivo del NO APLICA tiene que ser detallado', () => {
    expect(motivoNoAplicaSuficiente('no sirve')).toBeFalse();
    expect(motivoNoAplicaSuficiente(' '.repeat(20) + 'x'.repeat(MIN_MOTIVO_NO_APLICA - 1))).toBeFalse();
    expect(motivoNoAplicaSuficiente('MEDIDAS CORRECTIVAS')).toBeTrue();
    expect(motivoNoAplicaSuficiente('x'.repeat(MAX_MOTIVO + 1))).toBeFalse();
    expect(observacionCompleta('NO_APLICA', { motivoNoAplica: 'no sirve' })).toBeFalse();
    expect(limpiarTexto('  a   b \n c ')).toBe('a b c');
  });

  it('solo frena al PONER APLICA', () => {
    expect(pasaAAplica('APLICA', '')).toBeTrue();
    expect(pasaAAplica('APLICA', 'NO_APLICA')).toBeTrue();
    expect(pasaAAplica('APLICA', 'APLICA')).toBeFalse();
    expect(pasaAAplica('NO_APLICA', 'APLICA')).toBeFalse();
    expect(pasaAAplica('EN_ESPERA', null)).toBeFalse();
  });

  it('reconoce el 409 y el 422 de ms-hr aunque el upsert les quite el código', () => {
    const bloqueo = 'Candidato bloqueado por NO APLICA (proceso 211: «MEDIDAS CORRECTIVAS»). No se puede marcarla APLICA'
      + ' sin autorización de Gestión Humana. Pida el levantamiento de la restricción desde la Entrevista.';
    expect(esRechazoNoAplica({ status: 409, error: { ok: false, error: bloqueo } })).toBe('BLOQUEO');
    expect(esRechazoNoAplica({ status: 409, error: { codigo: CODIGO_BLOQUEO_NO_APLICA } })).toBe('BLOQUEO');
    expect(mensajeDelRechazo({ status: 409, error: { ok: false, error: bloqueo } })).toBe(bloqueo);
    const motivo = 'El motivo del NO APLICA es obligatorio: escriba por qué el candidato no es apto (mínimo 15 caracteres).';
    expect(esRechazoNoAplica({ status: 422, error: { ok: false, error: motivo } })).toBe('MOTIVO');
    expect(esRechazoNoAplica({ status: 422, error: { codigo: CODIGO_MOTIVO_NO_APLICA } })).toBe('MOTIVO');
    expect(esRechazoNoAplica({ status: 409, error: { error: 'No se puede guardar la entrevista: falta foto.' } })).toBeNull();
    expect(esRechazoNoAplica({ status: 500, error: { error: bloqueo } })).toBeNull();
  });
});
