import {
  alcanceSalud,
  dividirNombreCompleto,
  etiquetaNivel,
  nivelParaEliminar,
  nivelSalud,
  puedeEliminarDocumentos,
  puedeRetirarDelDirectorio,
  soloMemorandosPropios,
  unirNombreCompleto,
  usaFormularioSimplificado,
} from './nivel-salud';

describe('nivel-salud (reunion 2026-10-20)', () => {
  it('toma el nivel MAS alto y ADMIN cuenta como todos', () => {
    expect(nivelSalud(['COORDINADOR', 'SALUD-N1-SUBE'])).toBe('N1');
    expect(nivelSalud(['salud-n1-sube', 'SALUD-N2-RADICA'])).toBe('N2');
    expect(nivelSalud(['SALUD-N4-CONSULTA', 'SALUD-N3-LIQUIDA'])).toBe('N3');
    expect(nivelSalud(['SALUD-N4-CONSULTA'])).toBe('N4');
    expect(nivelSalud(['SALUD-N1-SUBE', 'SALUD-TODOS'])).toBe('TODOS');
    expect(nivelSalud(['ADMIN'])).toBe('TODOS');
    // COORDINADOR sin nivel de Salud = nivel 1 (2026-10-22); un nivel explicito manda.
    expect(nivelSalud(['COORDINADOR'])).toBe('N1');
    expect(nivelSalud(['COORDINADOR', 'SALUD-N4-CONSULTA'])).toBe('N4');
    expect(nivelSalud(['COORDINADOR', 'SALUD-N2-RADICA'])).toBe('N2');
    expect(nivelSalud(['SALUD-N4-CONSULTA', 'OTRO'])).toBe('N4');
    expect(nivelSalud(null)).toBeNull();
  });

  it('solo el nivel 1 usa el formulario simplificado', () => {
    expect(usaFormularioSimplificado(['SALUD-N1-SUBE'])).toBeTrue();
    expect(usaFormularioSimplificado(['SALUD-N1-SUBE', 'SALUD-ALCANCE-ANDES-MONTEVERDE'])).toBeTrue();
    expect(usaFormularioSimplificado(['SALUD-N1-SUBE', 'SALUD-N2-RADICA'])).toBeFalse();
    expect(usaFormularioSimplificado(['SALUD-N3-LIQUIDA'])).toBeFalse();
    expect(usaFormularioSimplificado(['ADMIN'])).toBeFalse();
    expect(usaFormularioSimplificado([])).toBeFalse();
    expect(usaFormularioSimplificado(['COORDINADOR'])).toBeTrue();
    expect(usaFormularioSimplificado(['COORDINADOR', 'SALUD-N3-LIQUIDA'])).toBeFalse();
  });

  it('nombra el alcance por finca y queda vacio si ve todo', () => {
    expect(alcanceSalud(['SALUD-N4-CONSULTA', 'SALUD-ALCANCE-ANDES-MONTEVERDE'])).toBe('Andes y Monteverde');
    expect(alcanceSalud(['SALUD-ALCANCE-BELCHITE-FUTURO'])).toBe('Belchite y Futuro');
    expect(alcanceSalud(['SALUD-N1-SUBE'])).toBe('');
    // COORDINADOR: el servidor lo recorta a su oficina salvo con un rol mayor (2026-10-22).
    expect(alcanceSalud(['COORDINADOR'])).toBe('tu oficina');
    expect(alcanceSalud(['COORDINADOR', 'SALUD-ALCANCE-ANDES-MONTEVERDE'])).toBe('Andes y Monteverde, tu oficina');
    expect(alcanceSalud(['COORDINADOR', 'SALUD-N2-RADICA'])).toBe('');
    expect(alcanceSalud(['COORDINADOR', 'GERENCIA'])).toBe('');
    expect(alcanceSalud(['COORDINADOR', 'ADMIN'])).toBe('');
    expect(etiquetaNivel('TODOS')).toBe('Todos los niveles');
    expect(etiquetaNivel(null)).toBe('');
  });

  it('divide el nombre unico con los apellidos primero', () => {
    expect(dividirNombreCompleto('quintero ramirez luisa fernanda')).toEqual({
      primerApellido: 'QUINTERO',
      segundoApellido: 'RAMIREZ',
      primerNombre: 'LUISA',
      segundoNombre: 'FERNANDA',
    });
    expect(dividirNombreCompleto('  ACOSTA  ROJAS YULI ')).toEqual({
      primerApellido: 'ACOSTA',
      segundoApellido: 'ROJAS',
      primerNombre: 'YULI',
      segundoNombre: '',
    });
    expect(dividirNombreCompleto('PEREZ ANA').primerNombre).toBe('ANA');
    expect(dividirNombreCompleto('').primerApellido).toBe('');
    expect(unirNombreCompleto({ primerApellido: 'PEREZ', primerNombre: 'ANA', segundoNombre: ' ' })).toBe('PEREZ ANA');
  });
  it('niveles 1, 2 y 4 no eliminan documentos (pedido 2026-10-25); nivel 3, todos y sin rol de Salud si', () => {
    expect(puedeEliminarDocumentos(['SALUD-N1-SUBE'])).toBeFalse();
    expect(puedeEliminarDocumentos(['COORDINADOR'])).toBeFalse();
    expect(puedeEliminarDocumentos(['SALUD-N2-RADICA'])).toBeFalse();
    expect(puedeEliminarDocumentos(['SALUD-N4-CONSULTA'])).toBeFalse();
    expect(puedeEliminarDocumentos(['SALUD-N1-SUBE', 'SALUD-N2-RADICA'])).toBeFalse();
    expect(puedeEliminarDocumentos(['SALUD-N3-LIQUIDA'])).toBeTrue();
    expect(puedeEliminarDocumentos(['SALUD-N1-SUBE', 'SALUD-TODOS'])).toBeTrue();
    expect(puedeEliminarDocumentos(['ADMIN'])).toBeTrue();
    expect(puedeEliminarDocumentos(['INCAPACIDADES'])).toBeTrue();
    expect(puedeEliminarDocumentos(null)).toBeTrue();
  });

  it('pedido 2026-11-11: un nivel 1, 2 o 4 explicito no elimina aunque la cuenta tenga ADMIN; solo lo levantan N3 o SALUD-TODOS', () => {
    // La cuenta real que destapo el hueco: ADMIN + SALUD-N1-SUBE.
    expect(puedeEliminarDocumentos(['ADMIN', 'SALUD-N1-SUBE'])).toBeFalse();
    expect(puedeEliminarDocumentos(['GERENCIA', 'SALUD-N2-RADICA'])).toBeFalse();
    expect(puedeEliminarDocumentos(['ADMIN', 'SALUD-N4-CONSULTA'])).toBeFalse();
    expect(puedeEliminarDocumentos(['ADMIN', 'SALUD-N1-SUBE', 'SALUD-TODOS'])).toBeTrue();
    expect(puedeEliminarDocumentos(['ADMIN', 'SALUD-N1-SUBE', 'SALUD-N3-LIQUIDA'])).toBeTrue();
    expect(puedeEliminarDocumentos(['ADMIN'])).toBeTrue();
    expect(puedeEliminarDocumentos(['ADMIN', 'COORDINADOR'])).toBeTrue();

    expect(nivelParaEliminar(['ADMIN', 'SALUD-N1-SUBE'])).toBe('N1');
    expect(nivelParaEliminar(['GERENCIA', 'SALUD-N2-RADICA'])).toBe('N2');
    expect(nivelParaEliminar(['ADMIN', 'SALUD-N1-SUBE', 'SALUD-TODOS'])).toBe('TODOS');
    expect(nivelParaEliminar(['ADMIN'])).toBe('TODOS');
    expect(nivelParaEliminar(['INCAPACIDADES'])).toBeNull();
    // Front y back coinciden con GERENCIA: sola o con COORDINADOR elimina; con nivel 1 o 2 explicito, no.
    expect(puedeEliminarDocumentos(['GERENCIA'])).toBeTrue();
    expect(puedeEliminarDocumentos(['GERENCIA', 'COORDINADOR'])).toBeTrue();
    expect(puedeEliminarDocumentos(['GERENCIA', 'SALUD-N1-SUBE'])).toBeFalse();
    expect(puedeEliminarDocumentos(['GERENCIA', 'COORDINADOR', 'SALUD-N2-RADICA'])).toBeFalse();
    expect(puedeRetirarDelDirectorio(['GERENCIA', 'COORDINADOR'])).toBeTrue();
    // Solo decide borrados: lo que ve la cuenta ADMIN + nivel 1 no cambia.
    expect(nivelSalud(['ADMIN', 'SALUD-N1-SUBE'])).toBe('TODOS');
    expect(usaFormularioSimplificado(['ADMIN', 'SALUD-N1-SUBE'])).toBeFalse();
  });

  it('pedido 2026-11-11: los niveles 1 y 4 no retiran correos del directorio (ni con ADMIN); los demas, como antes', () => {
    expect(puedeRetirarDelDirectorio(['SALUD-N1-SUBE'])).toBeFalse();
    expect(puedeRetirarDelDirectorio(['COORDINADOR'])).toBeFalse();
    expect(puedeRetirarDelDirectorio(['ADMIN', 'SALUD-N1-SUBE'])).toBeFalse();
    expect(puedeRetirarDelDirectorio(['SALUD-N1-SUBE', 'SALUD-N2-RADICA'])).toBeTrue();
    expect(puedeRetirarDelDirectorio(['SALUD-N2-RADICA'])).toBeTrue();
    expect(puedeRetirarDelDirectorio(['SALUD-N3-LIQUIDA'])).toBeTrue();
    expect(puedeRetirarDelDirectorio(['SALUD-N4-CONSULTA'])).toBeFalse();
    expect(puedeRetirarDelDirectorio(['ADMIN', 'SALUD-N4-CONSULTA'])).toBeFalse();
    expect(puedeRetirarDelDirectorio(['SALUD-N4-CONSULTA', 'SALUD-N3-LIQUIDA'])).toBeTrue();
    expect(puedeRetirarDelDirectorio(['SALUD-N1-SUBE', 'SALUD-TODOS'])).toBeTrue();
    expect(puedeRetirarDelDirectorio(['ADMIN'])).toBeTrue();
    expect(puedeRetirarDelDirectorio(['INCAPACIDADES'])).toBeTrue();
    expect(puedeRetirarDelDirectorio(null)).toBeTrue();
  });

  it('memorandos: niveles 1 y 4 solo ven el propio; 2, 3, todos y sin rol eligen usuario', () => {
    expect(soloMemorandosPropios(['SALUD-N1-SUBE'])).toBeTrue();
    expect(soloMemorandosPropios(['COORDINADOR'])).toBeTrue();
    expect(soloMemorandosPropios(['SALUD-N4-CONSULTA'])).toBeTrue();
    expect(soloMemorandosPropios(['SALUD-N2-RADICA'])).toBeFalse();
    expect(soloMemorandosPropios(['SALUD-N3-LIQUIDA'])).toBeFalse();
    expect(soloMemorandosPropios(['ADMIN'])).toBeFalse();
    expect(soloMemorandosPropios(null)).toBeFalse();
  });
});
