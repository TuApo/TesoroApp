import {
  contratoOriginal, detalleContratoActivo, htmlAvisoContratoActivo, lineaDetalleContrato, nombreTemporalContrato,
  procesoConContratoActivo, procesoDeLaFirma, textoFirmaContrato, tooltipContratoActivo,
} from './contrato-activo.aviso';
import { contratoFirmado } from './contrato.rules';

/** Proceso de la plataforma nueva, contratado, con su contrato completo (snake_case de ms-hr). */
const contratado = (contrato: any = {}, extra: any = {}) => ({
  id: 320500,
  contratado: true,
  created_at: '2026-11-03T13:00:00Z',
  contrato: {
    codigo_contrato: '1000123',
    fecha_ingreso: '2026-11-04',
    empresa_usuaria: 'FLORES DE LA SABANA S.A.S',
    ccentro_de_costos: 'SAN MATEO',
    carnet_centro_costo: '',
    temporal: 'TA',
    contrato_activo: true,
    ...contrato,
  },
  ...extra,
});

describe('contrato-activo.aviso', () => {
  describe('procesoConContratoActivo', () => {
    it('toma el proceso del contrato cuando está activo', () => {
      const p = contratado();
      expect(procesoConContratoActivo({ entrevistas: [{ proceso: p }] })).toBe(p);
    });

    it('sin contrato real (solo el código reservado) no hay contrato activo', () => {
      const reservado = { id: 320600, contrato: { codigo_contrato: '1000200', contrato_activo: true } };
      expect(procesoConContratoActivo({ entrevistas: [{ proceso: reservado }] })).toBeNull();
    });

    it('un contrato dado de baja no cuenta', () => {
      const baja = contratado({ contrato_activo: false, fecha_retiro: '2026-11-08' }, { contratado: false });
      expect(procesoConContratoActivo({ entrevistas: [{ proceso: baja }] })).toBeNull();
    });

    it('mira proceso_anterior si el contrato activo vive en un proceso sin entrevista', () => {
      const previo = contratado();
      const cand = { entrevistas: [{ proceso: { id: 320700 } }], proceso_anterior: previo };
      expect(procesoConContratoActivo(cand)).toBe(previo);
    });

    it('sin candidato no revienta', () => {
      expect(procesoConContratoActivo(null)).toBeNull();
      expect(procesoConContratoActivo({})).toBeNull();
    });
  });

  describe('procesoDeLaFirma (copia del sistema viejo, 2026-11-11)', () => {
    const plataforma = contratado(
      { codigo_contrato: '1000027', fecha_ingreso: '2026-11-11', created_at: '2026-11-09T16:19:52Z',
        trazabilidad: { origen_dato: 'NUEVO', migration_batch_id: null } },
      { id: 325736, created_at: undefined });
    const copia = contratado(
      { codigo_contrato: '727515', fecha_ingreso: '2026-11-11',
        trazabilidad: { origen_dato: 'IMPORT_EXCEL', migration_batch_id: 'CRUCE-20261110-LEGACY' } },
      { id: 326124, created_at: '2026-11-11T00:22:11Z' });
    const cand = { entrevistas: [{ proceso: copia }, { proceso: plataforma }], proceso_anterior: plataforma };
    // Como lo manda ms-templates: 10/11 2:58 p. m. (Bogotá), ANTES de que naciera la copia (7:22 p. m.).
    const firma = { estado: 'FIRMADA', firmada_en: '10/11/2026 14:58:12' };

    it('la firma hecha en la plataforma vale para su copia del mismo ingreso', () => {
      expect(contratoFirmado(copia, firma)).toBeFalse();   // lo que pasaba
      const p = procesoDeLaFirma(cand, copia);
      expect(p.id).toBe(325736);
      expect(p.created_at).toBe('2026-11-09T16:19:52Z');   // proceso recortado: arranque = su contrato
      expect(contratoFirmado(p, firma)).toBeTrue();
    });

    it('con otro día de ingreso no se mezcla: es otro contrato', () => {
      const otra = contratado({ ...copia.contrato, fecha_ingreso: '2026-11-12' }, { id: 326124, created_at: copia.created_at });
      expect(procesoDeLaFirma({ entrevistas: [{ proceso: otra }, { proceso: plataforma }] }, otra)).toBe(otra);
    });

    it('si el contrato es de la plataforma se mide contra sí mismo', () => {
      expect(procesoDeLaFirma(cand, plataforma)).toBe(plataforma);
    });

    it('un contrato de la plataforma dado de baja no presta su firma', () => {
      const baja = contratado({ ...plataforma.contrato, contrato_activo: false, fecha_retiro: '2026-11-10' },
        { id: 325736, contratado: false });
      expect(procesoDeLaFirma({ entrevistas: [{ proceso: copia }, { proceso: baja }] }, copia)).toBe(copia);
    });

    it('sin candidato ni proceso no revienta', () => {
      expect(procesoDeLaFirma(null, copia)).toBe(copia);
      expect(procesoDeLaFirma(cand, null)).toBeNull();
    });
  });

  describe('contratoOriginal: el aviso no muestra la copia del sistema viejo (2026-11-11)', () => {
    // Como lo manda ms-hr: la copia es entrevistas[0]; el original viene recortado (sin created_at).
    const copiaDe = (codigo: string, id: number) => contratado(
      { codigo_contrato: codigo, fecha_ingreso: '2026-11-11', created_at: '2026-11-11T00:22:11Z',
        trazabilidad: { origen_dato: 'IMPORT_EXCEL', migration_batch_id: 'CRUCE-20261110-LEGACY' } },
      { id, created_at: '2026-11-11T00:22:11Z' });
    const firma = { estado: 'FIRMADA', firmada_en: '10/11/2026 10:43:08' };

    it('original contratado en la plataforma sobre un proceso que nació importado (código 1.000.000+)', () => {
      const original = contratado(
        { codigo_contrato: '1000085', fecha_ingreso: '2026-11-11', fecha_contrato: '2026-11-10',
          created_at: '2026-10-16T23:52:14Z',
          trazabilidad: { origen_dato: 'IMPORT_EXCEL', migration_batch_id: 'CRUCE-20261016-LEGACY' } },
        { id: 320475, created_at: undefined });
      const copia = copiaDe('726678', 326132);
      const cand = { entrevistas: [{ proceso: copia }, { proceso: original }], proceso_anterior: original };
      const p = procesoConContratoActivo(cand);
      expect(p.id).toBe(320475);
      expect(contratoOriginal(cand, copia).id).toBe(320475);
      expect(contratoFirmado(p, firma)).toBeTrue();
      const d = detalleContratoActivo(p, contratoFirmado(p, firma))!;
      expect(d.codigoContrato).toBe('1000085');
      expect(htmlAvisoContratoActivo(d, 'X', '1')).not.toContain('Sin firmar');
    });

    it('original con código viejo: gana el registrado primero', () => {
      const original = contratado(
        { codigo_contrato: '727182', fecha_ingreso: '2026-11-11', fecha_contrato: '2026-11-10',
          created_at: '2026-10-06T23:22:17Z',
          trazabilidad: { origen_dato: 'IMPORT_EXCEL', migration_batch_id: 'CRUCE-20261006-LEGACY' } },
        { id: 121521, created_at: undefined });
      const copia = copiaDe('726677', 326131);
      const cand = { entrevistas: [{ proceso: copia }, { proceso: original }] };
      const p = procesoConContratoActivo(cand);
      expect(p.id).toBe(121521);
      expect(p.contrato.codigo_contrato).toBe('727182');
      expect(contratoFirmado(p, firma)).toBeTrue();
    });

    it('un solo contrato activo se devuelve tal cual', () => {
      const copia = copiaDe('726678', 326132);
      expect(contratoOriginal({ entrevistas: [{ proceso: copia }] }, copia)).toBe(copia);
    });

    it('un proceso sin contrato activo no se cambia por otro', () => {
      const baja = contratado({ fecha_ingreso: '2026-11-11', contrato_activo: false, fecha_retiro: '2026-11-11' },
        { id: 326200, contratado: false });
      const otro = copiaDe('726678', 326132);
      expect(contratoOriginal({ entrevistas: [{ proceso: baja }, { proceso: otro }] }, baja)).toBe(baja);
    });
  });

  describe('detalleContratoActivo', () => {
    it('arma empresa, finca, ingreso dd/mm/aaaa, código y temporal', () => {
      expect(detalleContratoActivo(contratado(), true)).toEqual({
        procesoId: '320500',
        empresaUsuaria: 'FLORES DE LA SABANA S.A.S',
        finca: 'SAN MATEO',
        fechaIngreso: '04/11/2026',
        codigoContrato: '1000123',
        temporal: 'TU ALIANZA',
        firmado: true,
      });
    });

    it('la finca del carné manda sobre la de nómina', () => {
      const d = detalleContratoActivo(contratado({ carnet_centro_costo: 'SAN MATEO II' }));
      expect(d!.finca).toBe('SAN MATEO II');
    });

    it('sin empresa usuaria usa la empresa del grupo Elite', () => {
      const d = detalleContratoActivo(contratado({ empresa_usuaria: '', empresa_grupo_elite: 'ELITE FLOWERS' }));
      expect(d!.empresaUsuaria).toBe('ELITE FLOWERS');
    });

    it('fecha de ingreso ilegible o vacía queda en blanco (no "Invalid Date")', () => {
      // Un contrato contratado sin fecha de ingreso es real (lo marcó "Contratar").
      expect(detalleContratoActivo(contratado({ fecha_ingreso: null }))!.fechaIngreso).toBe('');
      expect(detalleContratoActivo(contratado({ fecha_ingreso: 'mañana' }))!.fechaIngreso).toBe('');
    });

    it('contrato de la época Django: la fecha de ingreso es la marca de contratado', () => {
      const viejo = { id: 50000, contrato: { fecha_ingreso: '2025-03-01', temporal: 'AL' } };
      const d = detalleContratoActivo(viejo);
      expect(d!.fechaIngreso).toBe('01/03/2025');
      expect(d!.temporal).toBe('APOYO LABORAL');
      expect(d!.firmado).toBeNull();
    });

    it('sin contrato activo devuelve null', () => {
      expect(detalleContratoActivo(null)).toBeNull();
      expect(detalleContratoActivo({ id: 320800, contrato: { codigo_contrato: '1' } })).toBeNull();
    });
  });

  it('nombreTemporalContrato reconoce las variantes y deja lo demás tal cual', () => {
    expect(nombreTemporalContrato('AL')).toBe('APOYO LABORAL');
    expect(nombreTemporalContrato('ta')).toBe('TU ALIANZA');
    expect(nombreTemporalContrato('Apoyo Laboral TS')).toBe('APOYO LABORAL');
    expect(nombreTemporalContrato('TU ALIANZA S.A.S')).toBe('TU ALIANZA');
    expect(nombreTemporalContrato('otra')).toBe('OTRA');
    expect(nombreTemporalContrato(null)).toBe('');
  });

  it('textoFirmaContrato', () => {
    expect(textoFirmaContrato(true)).toBe('Firmados');
    expect(textoFirmaContrato(false)).toBe('Sin firmar');
    expect(textoFirmaContrato(null)).toBe('No se pudo consultar');
  });

  describe('lineaDetalleContrato (banner)', () => {
    it('una línea con todo', () => {
      expect(lineaDetalleContrato(detalleContratoActivo(contratado())))
        .toBe('Finca: SAN MATEO · Ingreso: 04/11/2026 · Código: 1000123 · TU ALIANZA · Empresa usuaria: FLORES DE LA SABANA S.A.S');
    });

    it('finca e ingreso salen aunque falten; lo demás se omite', () => {
      const d = detalleContratoActivo(contratado({
        ccentro_de_costos: '', fecha_ingreso: null, codigo_contrato: '', temporal: '', empresa_usuaria: '',
      }));
      expect(lineaDetalleContrato(d)).toBe('Finca: sin registrar · Ingreso: sin fecha');
    });

    it('sin detalle, vacío', () => {
      expect(lineaDetalleContrato(null)).toBe('');
    });
  });

  describe('tooltipContratoActivo (pill)', () => {
    it('una cosa por línea y termina con la acción', () => {
      const t = tooltipContratoActivo(detalleContratoActivo(contratado(), false));
      const lineas = t.split('\n');
      expect(lineas).toContain('Finca: SAN MATEO');
      expect(lineas).toContain('Fecha de ingreso: 04/11/2026');
      expect(lineas).toContain('Documentos: Sin firmar');
      expect(lineas[lineas.length - 1]).toBe('Click para dar de baja el contrato');
    });

    it('sin detalle conserva el texto de siempre', () => {
      expect(tooltipContratoActivo(null)).toBe('Contratado · click para dar de baja el contrato');
    });
  });

  describe('htmlAvisoContratoActivo (aviso al consultar)', () => {
    it('trae los datos pedidos y la persona', () => {
      const html = htmlAvisoContratoActivo(detalleContratoActivo(contratado(), true)!, 'LEIVIS PÉREZ', '1082490391');
      expect(html).toContain('LEIVIS PÉREZ');
      expect(html).toContain('CC 1082490391');
      expect(html).toContain('SAN MATEO');
      expect(html).toContain('04/11/2026');
      expect(html).toContain('1000123');
      expect(html).toContain('TU ALIANZA');
      expect(html).toContain('FLORES DE LA SABANA S.A.S');
      expect(html).toContain('Firmados');
      expect(html).toContain('dar de baja');
    });

    it('sin firmar avisa que aún se puede corregir sin dar de baja', () => {
      const html = htmlAvisoContratoActivo(detalleContratoActivo(contratado(), false)!, 'X', '1');
      expect(html).toContain('Sin firmar');
      expect(html).toContain('todavía se pueden corregir');
    });

    it('escapa lo que viene de la base', () => {
      const d = detalleContratoActivo(contratado({ ccentro_de_costos: '<img src=x onerror=alert(1)>' }))!;
      const html = htmlAvisoContratoActivo(d, '<b>x</b>', '1');
      expect(html).not.toContain('<img');
      expect(html).toContain('&lt;img');
      expect(html).not.toContain('<b>x</b>');
    });
  });
});
