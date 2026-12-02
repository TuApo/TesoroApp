import {
  avisoFechaIngreso,
  cedulasDelTexto,
  claseYPorcentajeIncoherentes,
  emparejarArchivos,
  esErrorDeIdentidad,
  itemParaSubir,
  leerClase,
  leerPorcentaje,
  motivoNoSubibleArl,
  proponerDatosArl,
} from './arl-masivo.util';

/** Carga masiva de certificados ARL: consolidados, propuesta del PDF y qué frena una fila. */
describe('arl-masivo.util', () => {
  const SURA = 'SEGUROS DE VIDA SURAMERICANA S.A. NIT 890.903.790-5 HACE CONSTAR que las personas '
    + 'relacionadas están afiliadas con Clase de riesgo 3, Porcentaje de cotización 2.436% '
    + 'Número identificación Nombre Fecha inicio afiliación Tipo Cotizante '
    + 'CC 1.122.415.324 JUAN PEREZ 01/11/2026 DEPENDIENTE '
    + 'CC 1084732869 ANA GOMEZ 03/11/2026 DEPENDIENTE '
    + 'PPT 975576 JOSE RAMIREZ 05/11/2026 INDEPENDIENTE';

  describe('cedulasDelTexto', () => {
    it('toma las cédulas marcadas con tipo de documento, sin X para PPT (ADR-010)', () => {
      expect(cedulasDelTexto(SURA)).toEqual(['1122415324', '1084732869', '975576']);
    });

    it('sin tipo de documento descarta NIT, celulares y fechas', () => {
      const t = 'NIT 890903790-5 Tel 3001234567 Fijo 6012345678 Radicado 20261117001 '
        + '1122415324 JUAN 01/11/2026 · 52123456 ANA';
      expect(cedulasDelTexto(t)).toEqual(['1122415324', '52123456']);
    });

    it('reconoce las siglas con puntos (C.C., C.C, P.P.T.) mezcladas con PPT', () => {
      const t = 'Listado: C.C. 1122415324 JUAN PEREZ · PPT 975576 JOSE RAMIREZ · C.C 52123456 ANA · '
        + 'P.P.T. 123456 LUIS · C.E. 654321 MARIA · T.I. 1098765432 PEDRO';
      expect(cedulasDelTexto(t)).toEqual(['1122415324', '975576', '52123456', '123456', '654321', '1098765432']);
    });

    it('no repite y respeta el tope', () => {
      expect(cedulasDelTexto('CC 52123456 CC 52123456')).toEqual(['52123456']);
      expect(cedulasDelTexto('CC 111111 CC 222222 CC 333333', 2)).toEqual(['111111', '222222']);
      expect(cedulasDelTexto('')).toEqual([]);
      expect(cedulasDelTexto(null)).toEqual([]);
    });
  });

  describe('emparejarArchivos', () => {
    it('empareja por posición y por nombre, sin reutilizar', () => {
      const items = [{ archivo: 'b.pdf' }, { archivo: 'a.pdf' }, { archivo: 'zz.pdf' }];
      expect(emparejarArchivos(items, ['a.pdf', 'b.pdf'])).toEqual([1, 0, -1]);
    });

    it('los ítems de un consolidado comparten el PDF', () => {
      const items = [
        { archivo: 'X1.pdf' },
        { archivo: 'listado.pdf', consolidado: true },
        { archivo: 'listado.pdf', consolidado: true },
        { archivo: 'X2.pdf' },
      ];
      expect(emparejarArchivos(items, ['X1.pdf', 'listado.pdf', 'X2.pdf'])).toEqual([0, 1, 1, 2]);
    });

    it('dos archivos con el mismo nombre no consolidados van cada uno a su PDF', () => {
      const items = [{ archivo: 'a.pdf' }, { archivo: 'a.pdf' }];
      expect(emparejarArchivos(items, ['a.pdf', 'a.pdf'])).toEqual([0, 1]);
    });
  });

  describe('proponerDatosArl', () => {
    const it0 = { cedula: '1084732869', clase_riesgo_cargo: 1, porcentaje_cargo: 0.522 };

    it('lee del PDF la fila de esa cédula', () => {
      const p = proponerDatosArl(SURA, it0);
      expect(p.arl_nombre).toBe('SURA');
      expect(p.fecha_inicio_afiliacion).toBe('2026-11-03');
      expect(p.tipo_cotizante).toBe('DEPENDIENTE');
      expect(p.clase_riesgo).toBe(3);
      expect(p.porcentaje_cotizacion).toBe(2.436);
      expect(p.origen_clase).toBe('PDF');
      expect(p.cedula_en_pdf).toBeTrue();
    });

    it('PPT: busca los dígitos sin la X', () => {
      const p = proponerDatosArl(SURA, { cedula: 'X975576' });
      expect(p.fecha_inicio_afiliacion).toBe('2026-11-05');
      expect(p.tipo_cotizante).toBe('INDEPENDIENTE');
    });

    it('sin clase ni % en el PDF usa los del cargo', () => {
      const p = proponerDatosArl('POSITIVA CC 1084732869 03/11/2026 DEPENDIENTE', it0);
      expect(p.arl_nombre).toBe('POSITIVA');
      expect(p.clase_riesgo).toBe(1);
      expect(p.porcentaje_cotizacion).toBe(0.522);
      expect(p.origen_clase).toBe('CARGO');
    });

    it('completa la clase con el % del cargo y al revés', () => {
      expect(proponerDatosArl('', { cedula: '1', porcentaje_cargo: '4.35' }).clase_riesgo).toBe(4);
      expect(proponerDatosArl('', { cedula: '1', clase_riesgo_cargo: 2 }).porcentaje_cotizacion).toBe(1.044);
    });

    it('escaneo sin texto: ARL del lote y no se sabe si la cédula está', () => {
      const p = proponerDatosArl('', { cedula: '1084732869' }, 'COLMENA');
      expect(p.arl_nombre).toBe('COLMENA');
      expect(p.fecha_inicio_afiliacion).toBeNull();
      expect(p.cedula_en_pdf).toBeNull();
      expect(p.origen_clase).toBeNull();
    });

    it('lo que ya trae el ítem manda sobre el PDF', () => {
      const p = proponerDatosArl(SURA, {
        ...it0, arl_nombre: 'ALFA', fecha_inicio_afiliacion: '2026-11-10', tipo_cotizante: 'INDEPENDIENTE',
        clase_riesgo: 5, porcentaje_cotizacion: 6.96,
      });
      expect(p.arl_nombre).toBe('ALFA');
      expect(p.fecha_inicio_afiliacion).toBe('2026-11-10');
      expect(p.tipo_cotizante).toBe('INDEPENDIENTE');
      expect(p.clase_riesgo).toBe(5);
    });

    it('avisa si la cédula no aparece en el certificado', () => {
      expect(proponerDatosArl(SURA, { cedula: '99999999' }).cedula_en_pdf).toBeFalse();
    });
  });

  describe('motivoNoSubibleArl', () => {
    const base = {
      estado_cruce: 'OK', estado_carga: 'PENDIENTE', arl_nombre: 'SURA',
      fecha_inicio_afiliacion: '2026-11-03', tipo_cotizante: 'DEPENDIENTE' as const,
      clase_riesgo: 3, porcentaje_cotizacion: 2.436,
    };

    it('lista para subir', () => {
      expect(motivoNoSubibleArl(base)).toBeNull();
      expect(motivoNoSubibleArl({ ...base, estado_cruce: 'AVISO' })).toBeNull();
      expect(motivoNoSubibleArl({ ...base, clase_riesgo: null })).toBeNull();
      expect(motivoNoSubibleArl({ ...base, porcentaje_cotizacion: null })).toBeNull();
    });

    it('exige clase o % como ms-hr', () => {
      expect(motivoNoSubibleArl({ ...base, clase_riesgo: null, porcentaje_cotizacion: null })).toContain('Falta la clase');
      expect(motivoNoSubibleArl({ ...base, clase_riesgo: null, porcentaje_cotizacion: 3 })).toContain('tarifa');
    });

    it('dice qué le falta', () => {
      expect(motivoNoSubibleArl({ ...base, excluida: true })).toBe('Quitada del lote');
      expect(motivoNoSubibleArl({ ...base, estado_carga: 'SUBIDO' })).toBe('Ya se subió');
      expect(motivoNoSubibleArl({ ...base, estado_cruce: 'PROCESO_CERRADO' })).toContain('proceso');
      expect(motivoNoSubibleArl({ ...base, arl_nombre: ' ' })).toBe('Falta la ARL');
      expect(motivoNoSubibleArl({ ...base, fecha_inicio_afiliacion: null })).toContain('fecha');
      expect(motivoNoSubibleArl({ ...base, tipo_cotizante: null })).toContain('cotizante');
      expect(motivoNoSubibleArl({ ...base, clase_riesgo: 7 })).toContain('1 a 5');
      expect(motivoNoSubibleArl({ ...base, clase_riesgo: null, porcentaje_cotizacion: 120 })).toContain('Porcentaje');
      expect(motivoNoSubibleArl({ ...base, porcentaje_cotizacion: 0.522 })).toContain('no corresponde');
    });

    it('clase y % coherentes con la tarifa', () => {
      expect(claseYPorcentajeIncoherentes(3, 2.436)).toBeFalse();
      expect(claseYPorcentajeIncoherentes(4, 4.35)).toBeFalse();
      expect(claseYPorcentajeIncoherentes(1, 2.436)).toBeTrue();
      expect(claseYPorcentajeIncoherentes(null, 2.436)).toBeFalse();
    });
  });

  it('avisa (sin bloquear) si la fecha de inicio no es la de ingreso', () => {
    expect(avisoFechaIngreso('2026-11-03', '2026-11-03')).toBeNull();
    expect(avisoFechaIngreso('2026-11-03', null)).toBeNull();
    expect(avisoFechaIngreso('2026-11-03', '2026-11-05')).toContain('05/11/2026');
  });

  it('arma el ítem de la subida y lee lo que escribe el operador', () => {
    expect(itemParaSubir({
      id: 7, arl_nombre: ' SURA ', fecha_inicio_afiliacion: '03/11/2026', tipo_cotizante: 'DEPENDIENTE',
      clase_riesgo: 3, porcentaje_cotizacion: 2.436,
    })).toEqual({
      id: 7, arl_nombre: 'SURA', fecha_inicio_afiliacion: '2026-11-03', tipo_cotizante: 'DEPENDIENTE',
      clase_riesgo: 3, porcentaje_cotizacion: 2.436,
    });
    expect(leerPorcentaje('2,436')).toBe(2.436);
    expect(leerPorcentaje('')).toBeNull();
    expect(leerClase('')).toBeNull();
    expect(leerClase('4')).toBe(4);
  });

  it('manda la justificación del cotejo solo si la hay', () => {
    const f = { id: 7, arl_nombre: 'SURA', fecha_inicio_afiliacion: '2026-11-03', tipo_cotizante: 'DEPENDIENTE' as const,
      clase_riesgo: 1, porcentaje_cotizacion: 0.522 };
    expect(itemParaSubir(f, '  La ARL escribió mal la cédula ').identidad_justificacion).toBe('La ARL escribió mal la cédula');
    expect('identidad_justificacion' in itemParaSubir(f, '  ')).toBeFalse();
    expect(esErrorDeIdentidad('El PDF no muestra la cédula ni el nombre de esta persona: revisa…')).toBeTrue();
    expect(esErrorDeIdentidad('Falta la fecha de inicio de afiliación.')).toBeFalse();
  });
});
