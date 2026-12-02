/**
 * Tarjetas del Inicio (18-nov-2026): Robots / Reportes / Contratación solo para personal.
 */
import { TarjetasInicio, tarjetasInicio } from './tarjetas-inicio';

/** Copia literal de la lógica de antes (home.component.ts hasta el 18-nov) para comparar. */
function tarjetasDeAntes(user: any): TarjetasInicio {
  const rol = user?.rol?.nombre ?? 'SIN-ASIGNAR';
  const correo = (user?.correo_electronico ?? '').toString().toLowerCase();
  if (!user || rol === 'SIN-ASIGNAR') {
    return { general: false, comercializadora: false, traslado: false, admin: false };
  }
  const isAdmin = rol === 'ADMIN';
  const isGerencia = rol === 'GERENCIA';
  const isTraslados = rol === 'TRASLADOS';
  const isComercial = rol === 'COMERCIALIZADORA';
  const isAliasTuAfiliacion = correo === 'tuafiliacion@tsservicios.co';
  return {
    general: !isTraslados,
    comercializadora: isComercial || isAdmin || isGerencia || isAliasTuAfiliacion,
    traslado: isTraslados || isAdmin || isGerencia || isAliasTuAfiliacion,
    admin: isGerencia || isAdmin,
  };
}

const usuario = (rol: string, correo = 'x@tsservicios.co') => ({ rol: { nombre: rol }, correo_electronico: correo });

/** Lo que pinta la plantilla: Robots y Reportes con `general`; Contratación con `admin || general`. */
const robotsReportesContratacion = (t: TarjetasInicio) => ({ robots: t.general, reportes: t.general, contratacion: t.admin || t.general });

describe('tarjetasInicio', () => {
  it('personal: exactamente igual que antes', () => {
    for (const rol of ['ADMIN', 'GERENCIA', 'TRASLADOS', 'COMERCIALIZADORA', 'CONTRATACION', 'NOMINA', 'TESORERIA',
      'COORDINADOR', 'INCAPACIDADES']) {
      const u = usuario(rol);
      expect(tarjetasInicio(u, [rol])).withContext(rol).toEqual(tarjetasDeAntes(u));
    }
    const alias = usuario('AFILIACIONES', 'TuAfiliacion@tsservicios.co');
    expect(tarjetasInicio(alias, ['AFILIACIONES'])).toEqual(tarjetasDeAntes(alias));
  });

  it('ASPIRANTE, SIN-ASIGNAR y OPERARIO no ven Robots, Reportes ni Contratación', () => {
    for (const [rol, roles] of [
      ['ASPIRANTE', ['ASPIRANTE']],
      ['SIN-ASIGNAR', ['SIN-ASIGNAR']],
      ['OPERARIO', ['OPERARIO']],
      ['OPERARIO', ['OPERARIO', 'SIN-ASIGNAR']],
      ['ASPIRANTE', ['ASPIRANTE', 'OPERARIO']],
      ['Sin asignar', ['Sin asignar']],
    ] as const) {
      const t = tarjetasInicio(usuario(rol), [...roles]);
      expect(robotsReportesContratacion(t)).withContext(roles.join('+'))
        .toEqual({ robots: false, reportes: false, contratacion: false });
    }
  });

  it('multi-rol: un OPERARIO con un rol de personal al lado sigue viéndolas, como antes', () => {
    const u = usuario('OPERARIO');
    expect(tarjetasInicio(u, ['OPERARIO', 'CONTRATACION'])).toEqual(tarjetasDeAntes(u));
  });

  it('sin usuario o sin rol: ninguna (igual que antes)', () => {
    expect(tarjetasInicio(null, [])).toEqual(tarjetasDeAntes(null));
    expect(tarjetasInicio({}, [])).toEqual(tarjetasDeAntes({}));
  });
});
