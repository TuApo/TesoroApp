import { DatosContratacionResponse, IncapacidadV2 } from '../models/incapacidad-v2.model';
import {
  contratoDeNomina,
  contratoDistinto,
  contratoVigente,
  diferenciasVinculacion,
  ingresoMasReciente,
  peticionActualizarVinculacion,
  vinculacionDeContratacion,
} from './vinculacion';

/** La incapacidad 66183 tal como quedo guardada (contrato del 04/12/2025). */
function guardada(): IncapacidadV2 {
  return {
    id: 66183,
    cedula: '1007702087',
    tipoDocumento: 'CC',
    primerApellido: 'Velez',
    primerNombre: 'Keli',
    segundoNombre: 'Johana',
    fechaNacimiento: '1999-01-02',
    edad: 27,
    sexo: 'F',
    celular: '3001234567',
    correo: 'keli@correo.co',
    empresa: 'THE ELITE FLOWER S.A.S C.I CENTRO DE COSTOS POS',
    centroCosto: 'PLMRO',
    temporal: 'Apoyo Laboral',
    numeroContrato: '157894',
    cargo: 'OPERARIO DE POSCOSECHA Y/U OFICIOS VARIOS',
    fechaIngreso: '2025-12-04',
    eps: 'FAMISANAR EPS',
    afp: 'PORVENIR',
    arl: 'ARL SURA',
    oficina: 'FACA_PRIMERA',
    recibidoPor: 'QUIEN RECIBIO',
    recibidoPorId: 'u-1',
    tipoIncapacidad: 'ENFERMEDAD_GENERAL',
    fechaInicio: '2026-11-19',
    fechaFin: '2026-11-20',
    codigoDiagnostico: 'A09X',
    descripcionDiagnostico: 'DIARREA',
    numeroIncapacidad: '123',
    nitIps: '900',
    ipsNombre: 'IPS',
    estado: 'RECIBIDA',
    estadoDocumento: 'OK',
    transcrita: null,
    observaciones: 'obs',
    soportesCargados: ['INCAPACIDAD'],
  };
}

function contratacion(c: Record<string, string>, afp: Record<string, string> = {}): DatosContratacionResponse {
  return { datos_basicos: {}, contratacion: c, afp } as DatosContratacionResponse;
}

describe('vinculacion (incapacidad registrada frente a contratacion)', () => {
  it('mapea contratacion con las reglas del autollenado (centro, temporal, cargo, afp)', () => {
    const v = vinculacionDeContratacion(
      contratacion(
        {
          empresaUsuaraYCCentrodeCosto: ' EMPRESA NUEVA ',
          centro_de_costos: '',
          centro_costo_carnet: 'POS MORADO',
          temporal: 'TA',
          codigo_contrato: '777',
          cargo: 'Autorizacion de ingreso',
          fechaIngreso: '14/10/2026',
          nombre_eps_afiliada: '',
        },
        { eps: 'NUEVA EPS', afp: 'COLFONDOS', afc: 'NO ES PENSION' },
      ),
    );
    expect(v.empresa).toBe('EMPRESA NUEVA');
    expect(v.centroCosto).toBe('POS MORADO');
    expect(v.temporal).toBe('Tu Alianza');
    expect(v.cargo).toBe('');
    expect(v.fechaIngreso).toBe('2026-10-14');
    expect(v.eps).toBe('NUEVA EPS');
    expect(v.afp).toBe('COLFONDOS');
  });

  it('el mismo contrato escrito distinto no es diferencia (signos, mayusculas, sufijo EPS)', () => {
    const d = diferenciasVinculacion(
      guardada(),
      contratacion({
        empresaUsuaraYCCentrodeCosto: 'the elite flower sas ci centro de costos pos',
        centro_de_costos: 'PLMRO',
        temporal: 'AL',
        codigo_contrato: '157894',
        fechaIngreso: '04/12/2025',
        nombre_eps_afiliada: 'FAMISANAR',
      }),
    );
    expect(d).toEqual([]);
    expect(contratoDistinto(d)).toBeFalse();
  });

  it('un contrato mas reciente en contratacion es diferencia de contrato y de ingreso', () => {
    const d = diferenciasVinculacion(
      guardada(),
      contratacion({ codigo_contrato: '200001', fechaIngreso: '14/10/2026', centro_de_costos: 'POS MORADO' }),
    );
    expect(d.map((x) => x.campo)).toEqual(['centroCosto', 'numeroContrato', 'fechaIngreso']);
    expect(contratoDistinto(d)).toBeTrue();
    expect(ingresoMasReciente(d)).toBeTrue();
  });

  it('lo que contratacion trae vacio nunca se propone borrar', () => {
    const d = diferenciasVinculacion(guardada(), contratacion({ codigo_contrato: '', empresaUsuaraYCCentrodeCosto: '' }));
    expect(d).toEqual([]);
  });

  it('el PUT cambia SOLO la vinculacion y conserva el resto tal cual (incluido quien la recibio)', () => {
    const inc = guardada();
    const d = diferenciasVinculacion(
      inc,
      contratacion({ codigo_contrato: '200001', fechaIngreso: '14/10/2026', centro_de_costos: 'POS MORADO' }),
    );
    const req = peticionActualizarVinculacion(inc, d, { nombre: 'salud@correo.co', rol: 'SALUD' })!;
    expect(req).not.toBeNull();
    expect(req.numeroContrato).toBe('200001');
    expect(req.fechaIngreso).toBe('2026-10-14');
    expect(req.centroCosto).toBe('POS MORADO');
    // Sin cambio:
    expect(req.empresa).toBe(inc.empresa!);
    expect(req.eps).toBe('FAMISANAR EPS');
    expect(req.arl).toBe('ARL SURA');
    expect(req.oficina).toBe('FACA_PRIMERA');
    expect(req.recibidoPor).toBe('QUIEN RECIBIO');
    expect(req.recibidoPorId).toBe('u-1');
    expect(req.cedula).toBe('1007702087');
    expect(req.fechaInicio).toBe('2026-11-19');
    expect(req.fechaFin).toBe('2026-11-20');
    expect(req.codigoDiagnostico).toBe('A09X');
    expect(req.observaciones).toBe('obs');
    expect(req.estadoDocumento).toBe('OK');
    expect(req.soportesCargados).toEqual(['INCAPACIDAD'] as never);
    expect(req.actor).toBe('salud@correo.co');
  });

  it('sin los datos que el PUT exige no arma peticion', () => {
    const inc = { ...guardada(), oficina: '' };
    expect(peticionActualizarVinculacion(inc, [], {})).toBeNull();
  });

  // Reunion de Salud del 20-nov-2026: el reingreso que solo esta en nomina.
  it('con fuente NOMINA compara contra contratacion_vigente, no contra contratacion', () => {
    const datos = {
      datos_basicos: {},
      contratacion: { codigo_contrato: '157894', fechaIngreso: '04/12/2025', centro_de_costos: 'PLMRO', temporal: 'AL' },
      afp: { afp: 'PORVENIR' },
      fuente_contrato: 'NOMINA',
      contratacion_vigente: {
        codigo_contrato: '',
        fechaIngreso: '14/10/2026',
        centro_de_costos: 'POS MORADO',
        temporal: 'AL',
        origen_campos: { fechaIngreso: 'NOMINA', centroCosto: 'NOMINA', temporal: 'NOMINA' },
      },
    } as DatosContratacionResponse;
    expect(contratoDeNomina(datos)).toBeTrue();
    expect(contratoVigente(datos).fechaIngreso).toBe('14/10/2026');
    const dif = diferenciasVinculacion(guardada(), datos);
    const campos = dif.map((d) => d.campo);
    expect(campos).toContain('fechaIngreso');
    expect(campos).toContain('centroCosto');
    // Nomina no trae numero de contrato: nunca se propone borrar el guardado.
    expect(campos).not.toContain('numeroContrato');
    expect(ingresoMasReciente(dif)).toBeTrue();
  });

  it('sin fuente NOMINA (o sin contratacion_vigente) se usa contratacion como siempre', () => {
    const base = contratacion({ codigo_contrato: '157894', fechaIngreso: '04/12/2025' });
    expect(contratoDeNomina(base)).toBeFalse();
    expect(contratoVigente(base).codigo_contrato).toBe('157894');
    const soloFuente = { ...base, fuente_contrato: 'NOMINA' } as DatosContratacionResponse;
    expect(contratoDeNomina(soloFuente)).toBeFalse();
    expect(contratoVigente(soloFuente).codigo_contrato).toBe('157894');
    expect(contratoVigente(null)).toEqual({});
  });
});
