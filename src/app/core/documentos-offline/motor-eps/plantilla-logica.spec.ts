import { CampoEps, PlantillaEps } from './modelo';
import {
  aliasDeConjunto, camposARender, canonizarEps, filaEpsADatos, compactar, evaluarFormula, formatearFecha, formatearNumero, normalizarSexo,
  renderizarCanvas, resolverPlantilla,
} from './plantilla-logica';

const campo = (o: Partial<CampoEps>): CampoEps => ({ placeholder: 'p', fuente: 'CONTRATACION', ...o });
const plantilla = (o: Partial<PlantillaEps>): PlantillaEps => ({
  id: 1, temporalKey: null, epsKey: 'NUEVA_EPS', epsNombre: 'Nueva EPS', sexo: null, nombrePlantilla: 'P', version: 1, activa: true, campos: [], ...o,
});
const datos = { cedula: '1', primer_nombre: 'A', primer_apellido: 'B', eps: 'Nueva EPS S.A.', empresa: 'APOYO_LABORAL', sexo: 'FEMENINO', nombre_completo: 'A B' };

describe('motor-eps: lógica de plantilla', () => {
  it('compacta y canoniza EPS con los alias de V69/V70', () => {
    expect(compactar('Nueva  E.P.S. ñ')).toBe('NUEVAEPSN');
    expect(canonizarEps('Nueva EPS S.A.')).toBe('NUEVAEPS');
    expect(canonizarEps('-')).toBeNull();
    expect(canonizarEps('NO TIENE')).toBeNull();
    expect(canonizarEps('2026-01-01')).toBeNull();
  });

  it('convierte la fila de casos-eps al mapa del servidor', () => {
    const d = filaEpsADatos({ id: '7', _version: 3, cedula: '1', segundo_nombre: null, fecha_ingreso: '2026-08-01T00:00:00', porcentaje_arl: 0.522, activo: true })!;
    expect(d).toEqual({ cedula: '1', segundo_nombre: '', fecha_ingreso: '2026-08-01', porcentaje_arl: '0.522', activo: 'true' });
    expect(filaEpsADatos({ sin_fila: true })).toBeNull();
    expect(filaEpsADatos(undefined)).toBeNull();
  });

  it('los alias del conjunto reemplazan a la semilla', () => {
    expect(aliasDeConjunto({ aliases: [{ alias: 'XEPS', eps_key: 'X' }] })).toEqual({ XEPS: 'X' });
    expect(aliasDeConjunto(null)['NUEVAEPSSA']).toBe('NUEVAEPS');
  });

  it('normaliza sexo', () => {
    expect(['m', 'Masculino', 'hombre'].map(normalizarSexo)).toEqual(['M', 'M', 'M']);
    expect(['F', 'FEMENINO', 'mujer'].map(normalizarSexo)).toEqual(['F', 'F', 'F']);
    expect(normalizarSexo('X')).toBeNull();
  });

  it('formatea fecha, número y fórmulas como el servidor', () => {
    expect(formatearFecha('2026-08-01')).toBe('01/08/2026');
    expect(formatearFecha('2026-08-01', 'ddMMyyyy')).toBe('01082026');
    expect(formatearFecha('01/08/2026')).toBe('01/08/2026');
    expect(formatearFecha('2026-02-31')).toBe('2026-02-31');
    expect(formatearNumero('1300000')).toBe('1.300.000');
    expect(formatearNumero('abc')).toBe('abc');
    expect(evaluarFormula('CONCAT(a, " ", b)', { a: 'X', b: 'Y' })).toBe('X Y');
    expect(evaluarFormula('upper(a)', { a: 'x' })).toBe('X');
    expect(evaluarFormula('falta', {})).toBe('');
  });

  it('MARCA pinta X solo si cumple la condición', () => {
    const f = campo({ tipoRender: 'MARCA', campoFuente: 'sexo', condicion: 'F' });
    expect(renderizarCanvas(f, 'FEMENINO')).toBe('X');
    expect(renderizarCanvas(f, 'MASCULINO')).toBe('');
    expect(renderizarCanvas(campo({ tipoRender: 'MARCA' }), 'F')).toBe('');
  });

  it('fecha en casillas va sin separadores y BOOL se traduce', () => {
    expect(renderizarCanvas(campo({ tipoRender: 'FECHA', pasoCasilla: 4 }), '1990-06-15')).toBe('15061990');
    expect(renderizarCanvas(campo({ tipoRender: 'BOOL' }), '1')).toBe('Sí');
  });

  it('elige plantilla: temporal exacta, luego sexo, luego id mayor', () => {
    const r = resolverPlantilla({
      procesoId: 1, datos, conPaginas: () => true,
      plantillas: [
        plantilla({ id: 1 }),
        plantilla({ id: 2, temporalKey: 'APOYO_LABORAL' }),
        plantilla({ id: 3, temporalKey: 'APOYO_LABORAL', sexo: 'F' }),
        plantilla({ id: 4, temporalKey: 'TU_ALIANZA', sexo: 'F' }),
      ],
    });
    expect(r.diag.puedeGenerar).toBeTrue();
    expect(r.plantilla?.id).toBe(3);
  });

  it('explica con los mismos códigos del servidor', () => {
    const cod = (o: Partial<Parameters<typeof resolverPlantilla>[0]>) =>
      resolverPlantilla({ procesoId: 1, datos, plantillas: [plantilla({})], conPaginas: () => true, ...o }).diag.codigo;
    expect(cod({ datos: null })).toBe('PROCESO_NO_ENCONTRADO');
    expect(cod({ datos: { ...datos, eps: '-' } })).toBe('SIN_EPS');
    expect(cod({ plantillas: [] })).toBe('EPS_SIN_PLANTILLA');
    expect(cod({ plantillas: [plantilla({ activa: false })] })).toBe('PLANTILLA_INACTIVA');
    expect(cod({ plantillas: [plantilla({ temporalKey: 'TU_ALIANZA' })] })).toBe('TEMPORAL_SIN_PLANTILLA');
    expect(cod({ plantillas: [plantilla({ sexo: 'M' })] })).toBe('SEXO_SIN_PLANTILLA');
    expect(cod({ conPaginas: () => false })).toBe('PLANTILLA_SIN_FORMULARIO');
    expect(cod({ conPaginas: () => false, plantillas: [plantilla({ tieneHtml: true })] })).toBe('PLANTILLA_SOLO_HTML');
    expect(cod({ datos: { ...datos, primer_nombre: '-' } })).toBe('DATOS_INCOMPLETOS');
  });

  it('avisa que la firma generada no está disponible sin red', () => {
    const r = resolverPlantilla({
      procesoId: 1, datos, conPaginas: () => true,
      plantillas: [plantilla({ campos: [campo({ fuente: 'BIOMETRIA', tipoRender: 'FIRMA' })] })],
    });
    expect(r.diag.puedeGenerar).toBeTrue();
    expect(r.diag.avisos.join()).toContain('firma generada');
  });

  it('camposARender omite inactivos y vacíos, y solo usa biometría capturada', () => {
    const p = plantilla({ campos: [
      campo({ placeholder: 'n', campoFuente: 'primer_nombre' }),
      campo({ placeholder: 'off', campoFuente: 'primer_nombre', activo: false }),
      campo({ placeholder: 'vacio', campoFuente: 'no_existe' }),
      campo({ placeholder: 'f', fuente: 'BIOMETRIA', tipoRender: 'FIRMA' }),
      campo({ placeholder: 'h', fuente: 'BIOMETRIA', tipoRender: 'HUELLA' }),
      campo({ placeholder: 't', fuente: 'TEMPORAL_CONFIG', fuenteConfigCampo: 'nit' }),
    ] });
    const firma = new Uint8Array([1]);
    const r = camposARender(p, datos, { temporalKey: 'x', nit: '900' }, { firma });
    expect(r.map((x) => x.campo.placeholder)).toEqual(['n', 'f', 't']);
    expect(r[1].imagen).toBe(firma);
  });
});
