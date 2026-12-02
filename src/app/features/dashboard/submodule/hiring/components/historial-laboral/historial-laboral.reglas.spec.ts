import {
  SIN_FECHA_RETIRO, SIN_MOTIVO_RETIRO, VacanteDeProceso, VetoApi,
  conceptoDe, esVetoReservado, filasContratos, filasVacantes, fueContratado, idContratoVigente,
  normalizar, resultadoProceso, vetoVista, vetosDeFinca, vetosQueBloquean, vetosVista,
} from './historial-laboral.reglas';

/**
 * Caso real CC 1000459291 (28-nov-2026), tal como lo devuelve /procesos/by-document-min (del más
 * reciente al más antiguo).
 */
const HOY: any = {
  id: 328219, entrevista_created_at: '2026-11-28T15:00:00Z', oficina: 'SUBA',
  aplica_o_no_aplica: 'APLICA', contratado: false, contrato_activo: true,
  empresa_usuaria_solicita: 'FLORES DEL RIO', finca: null, codigo_contrato: null,
};
const LEGACY_BOUQUETS: any = {
  id: 148660, contratado: true, contrato_activo: false, contrato_fecha_ingreso: '2022-12-21',
  codigo_contrato: '711169', empresa_usuaria_solicita: 'BOUQUETS MIXTOS', finca: 'BOUQUETS MIXTOS',
};
const LEGACY_ACTIVO_VIEJO: any = {
  id: 77800, contratado: true, contrato_activo: true, contrato_fecha_ingreso: '2023-09-01',
  codigo_contrato: '714787', empresa_usuaria_solicita: 'FLORESDELOSANDES', finca: 'FLORES DE LOS ANDES',
};
const LEGACY_ACTIVO_VIGENTE: any = {
  id: 78004, contratado: true, contrato_activo: true, contrato_fecha_ingreso: '2024-02-19',
  codigo_contrato: '716852', empresa_usuaria_solicita: 'FLORESDELRIO&CI', finca: 'FLORES DEL RIO',
};
const P211: any = {
  id: 211, entrevista_created_at: '2025-10-22T13:00:00Z', aplica_o_no_aplica: 'NO_APLICA',
  motivo_no_aplica: 'MEDIDAS CORRECTIVAS', rechazado: false, contratado: false, contrato_activo: false,
  contrato_fecha_ingreso: '2026-03-26', fecha_retiro: '2026-07-28', motivo_retiro: 'TERMINACION DE CONTRATO',
  codigo_contrato: 'COSUB_0660-26', empresa_usuaria_solicita: 'FLORES IPANEMA', finca: 'GUENSUCA',
};
const FILAS = [HOY, LEGACY_BOUQUETS, LEGACY_ACTIVO_VIGENTE, LEGACY_ACTIVO_VIEJO, P211];

const VACANTES: VacanteDeProceso[] = [
  { proceso_id: 328219, publicacion_id: 2267, nombre_evaluador: 'SANDRA M. CAMACHO S.', vacante_empresa: 'FLORES DEL RIO & CIA',
    vacante_finca: 'FLORES DEL RIO', vacante_cargo: 'OPERARIO DE POSCOSECHA', vacante_temporal: null, vacante_publicada: null },
  { proceso_id: 211, publicacion_id: 536, nombre_evaluador: null, vacante_empresa: 'FLORES IPANEMA S.A',
    vacante_finca: 'GUENSUCA', vacante_cargo: 'OPERARIO DE POSCOSECHA', vacante_temporal: null, vacante_publicada: null },
];

const VETO_SAGARO: VetoApi = {
  id: 1306, sede: 'Suba', estado: 'REPORTADO', observacion: 'BLOQ. SAGARO', reportado_por: 'Sistema',
  categoria: { id: 13, clasificacion: 'Restricciòn de ingreso a  finca', descripcion: 'Bloque Temporal' },
  fecha: '2025-08-26T00:20:55Z',
};

describe('historial-laboral.reglas', () => {
  it('normaliza tildes, signos y espacios', () => {
    expect(normalizar(' Restricciòn de ingreso a  finca ')).toBe('RESTRICCION DE INGRESO A FINCA');
    expect(normalizar('BLOQ. SAGARO')).toBe('BLOQ SAGARO');
    expect(normalizar(null)).toBe('');
  });

  describe('vacantes', () => {
    const vetos = vetosVista([VETO_SAGARO]);
    const filas = filasVacantes(FILAS, VACANTES, vetos);

    it('una fila por proceso, en el orden que llegan', () => {
      expect(filas.map(f => f.id)).toEqual([328219, 148660, 78004, 77800, 211]);
      expect(filas.find(x => x.id === 78004)!.resultado).toBe('CONTRATADO');
      expect(filas.find(x => x.id === 77800)!.resultado).toBe('CONTRATO TERMINADO');
    });

    it('el NO APLICA se ve aunque el proceso tenga un contrato terminado (proceso 211)', () => {
      const f = filas.find(x => x.id === 211)!;
      expect(f.concepto).toBe('NO APLICA');
      expect(f.motivo_concepto).toBe('MEDIDAS CORRECTIVAS');
      expect(f.resultado).toBe('CONTRATO TERMINADO');
    });

    it('empresa, finca y cargo salen de la vacante, y del contrato si no hay vacante', () => {
      const hoy = filas[0];
      expect(hoy.empresa).toBe('FLORES DEL RIO & CIA');
      expect(hoy.finca).toBe('FLORES DEL RIO');
      expect(hoy.cargo).toBe('OPERARIO DE POSCOSECHA');
      expect(hoy.evaluador).toBe('SANDRA M. CAMACHO S.');
      expect(hoy.resultado).toBe('EN PROGRESO');
      const bouquets = filas.find(x => x.id === 148660)!;
      expect(bouquets.finca).toBe('BOUQUETS MIXTOS');
      expect(bouquets.empresa).toBe('BOUQUETS MIXTOS');
    });

    it('sin datos de vacante (consulta caída) sigue mostrando los del contrato', () => {
      const sin = filasVacantes(FILAS, null, []);
      expect(sin.find(x => x.id === 211)!.finca).toBe('GUENSUCA');
      expect(sin[0].empresa).toBe('FLORES DEL RIO');
    });

    it('guarda la fila original para poder borrar el proceso', () => {
      expect(filas[4]._raw).toBe(P211);
    });

    it('prueba y examen en sus columnas, con motivo', () => {
      const [f] = filasVacantes([{ id: 900000, prueba_tecnica: true, no_paso_prueba_tecnica: true,
        motivo_no_paso_prueba_tecnica: 'No alcanzó el rendimiento', no_paso_prueba_tecnica_at: '2026-11-01T10:00:00Z',
        no_se_presento_examen_medico: true, motivo_no_se_presento_examen_medico: 'No llegó' }], [], []);
      expect(f.prueba).toBe('NO PASÓ');
      expect(f.motivo_prueba).toBe('No alcanzó el rendimiento');
      expect(f.fecha_prueba).toBe('2026-11-01T10:00:00Z');
      expect(f.examen).toBe('NO SE PRESENTÓ');
      expect(f.motivo_examen).toBe('No llegó');
      expect(f.resultado).toBe('NO PASÓ PRUEBA');
    });
  });

  describe('contratos', () => {
    const filas = filasContratos(FILAS, vetosVista([VETO_SAGARO]));

    it('solo los contratos que existieron (no la fila de hoy sin contrato), el ingreso más reciente primero', () => {
      expect(filas.map(f => f.id)).toEqual([211, 78004, 77800, 148660]);
    });

    it('un solo vigente: el contrato activo con el ingreso más reciente, llegue en el orden que llegue', () => {
      expect(idContratoVigente(FILAS)).toBe(78004);
      expect(idContratoVigente([LEGACY_ACTIVO_VIEJO, LEGACY_ACTIVO_VIGENTE])).toBe(78004);
      expect(idContratoVigente([HOY, P211])).toBeNull();
      expect(filas.find(f => f.id === 78004)!.estado).toBe('VIGENTE');
      expect(filas.find(f => f.id === 77800)!.estado).toBe('TERMINADO');
    });

    it('contrato viejo sin retiro registrado lo dice en vez de quedar en blanco', () => {
      const f = filas.find(x => x.id === 77800)!;
      expect(f.retiro).toBeNull();
      expect(f.retiro_vista).toBe(SIN_FECHA_RETIRO);
      expect(f.motivo_retiro).toBe(SIN_MOTIVO_RETIRO);
      const vig = filas.find(x => x.id === 78004)!;
      expect(vig.retiro_vista).toBe('');
      expect(vig.motivo_retiro).toBe('');
    });

    it('el contrato del proceso 211 trae su retiro y avisa el NO APLICA', () => {
      const f = filas.find(x => x.id === 211)!;
      expect(f.codigo_contrato).toBe('COSUB_0660-26');
      expect(f.retiro).toBe('2026-07-28');
      expect(f.retiro_vista).toBe('28/07/2026');
      expect(f.motivo_retiro).toBe('TERMINACION DE CONTRATO');
      expect(f.no_aplica).toBe('MEDIDAS CORRECTIVAS');
    });

    it('un código reservado dado de baja sin contratar no es contrato', () => {
      const reservado = { id: 300000, contratado: false, contrato_activo: false, codigo_contrato: 'COSUB_1-26' };
      expect(fueContratado(reservado)).toBeFalse();
      expect(filasContratos([reservado], [])).toEqual([]);
      expect(resultadoProceso(reservado, null)).toBe('');
    });

    it('un contrato de la plataforma dado de baja sí cuenta (la baja apaga «contratado»)', () => {
      const baja = { id: 300001, contratado: false, contrato_activo: false, contratado_at: '2026-10-01T12:00:00Z',
        contrato_fecha_ingreso: '2026-10-02', fecha_retiro: '2026-11-20', motivo_retiro: 'VOLUNTARIO' };
      expect(fueContratado(baja)).toBeTrue();
      const [f] = filasContratos([baja], []);
      expect(f.estado).toBe('TERMINADO');
      expect(f.motivo_retiro).toBe('VOLUNTARIO');
    });

    it('fecha de ingreso guardada antes de contratar (plataforma nueva) no es contrato', () => {
      expect(fueContratado({ id: 300002, contratado: false, contrato_activo: true, contrato_fecha_ingreso: '2026-12-01' })).toBeFalse();
    });
  });

  describe('vetos', () => {
    it('arma la vista del veto con su alcance', () => {
      const v = vetoVista(VETO_SAGARO);
      expect(v.reservado).toBeFalse();
      expect(v.categoria).toBe('Restricciòn de ingreso a  finca'.replace(/\s+/g, ' '));
      expect(v.alcance).toBe('Bloqueo Temporal');
      expect(v.observacion).toBe('BLOQ. SAGARO');
      expect(v.estado).toBe('REPORTADO');
    });

    it('los de salud o personales quedan reservados: sin categoría, sin motivo y sin bloquear', () => {
      const embarazo = vetoVista({ id: 1, categoria: { clasificacion: 'Aspectos personales' }, observacion: 'ANDES /EMBARAZADA' });
      expect(embarazo.reservado).toBeTrue();
      expect(embarazo.categoria).toBe('Reporte reservado');
      expect(embarazo.observacion).toBeNull();
      expect(esVetoReservado({ categoria: { clasificacion: 'Incapacidades constantes' } })).toBeTrue();
      expect(esVetoReservado({ categoria: { clasificacion: 'Proceso activo con la arl' } })).toBeTrue();
      expect(esVetoReservado({ categoria: { clasificacion: 'Proceso activo  con  eps' } })).toBeTrue();
      expect(esVetoReservado({ categoria: { clasificacion: 'ROBO' }, observacion: 'quedó embarazada' })).toBeTrue();
      expect(esVetoReservado({ categoria: { clasificacion: 'ROBO' }, observacion: 'Robo de flor' })).toBeFalse();
      expect(vetosQueBloquean([embarazo, vetoVista(VETO_SAGARO)]).length).toBe(1);
    });

    it('más recientes primero', () => {
      const l = vetosVista([{ id: 1, fecha: '2024-01-01T00:00:00Z' }, { id: 2, fecha: '2025-01-01T00:00:00Z' }]);
      expect(l.map(v => v.id)).toEqual(['2', '1']);
      expect(vetosVista(null)).toEqual([]);
    });
  });

  describe('veto en la finca', () => {
    const sagaro = vetosVista([VETO_SAGARO]);

    it('marca la finca que el veto nombra, también por su parte propia', () => {
      expect(vetosDeFinca('SAGARO', sagaro).length).toBe(1);
      expect(vetosDeFinca('FLORES SAGARO S.A.S', sagaro).length).toBe(1);
    });

    it('no marca otras fincas ni nombres genéricos o cortos', () => {
      expect(vetosDeFinca('GUENSUCA', sagaro)).toEqual([]);
      expect(vetosDeFinca('FLORES', vetosVista([{ id: 3, observacion: 'NO CONTRATAR EN NINGUNA FLORES' }]))).toEqual([]);
      expect(vetosDeFinca('RIO', vetosVista([{ id: 4, observacion: 'BLOQ RIO' }]))).toEqual([]);
      // «FLORES DEL RIO»: la parte propia («RIO») es corta; solo cuenta el nombre completo.
      expect(vetosDeFinca('FLORES DEL RIO', vetosVista([{ id: 5, observacion: 'BLOQ RIO NEGRO' }]))).toEqual([]);
      expect(vetosDeFinca('FLORES DEL RIO', vetosVista([{ id: 6, observacion: 'NO VOLVER A FLORES DEL RIO' }])).length).toBe(1);
    });

    it('busca palabras enteras, no pedazos', () => {
      expect(vetosDeFinca('SAGARO', vetosVista([{ id: 7, observacion: 'BLOQ. SAGAROSA' }]))).toEqual([]);
    });

    it('usa también el centro de costo del carné del reporte', () => {
      expect(vetosDeFinca('CARNATION', vetosVista([{ id: 8, observacion: 'Mala actitud', centro_costo_carnet: 'Carnation' }])).length).toBe(1);
    });

    it('los reservados nunca marcan finca', () => {
      expect(vetosDeFinca('ANDES', vetosVista([{ id: 9, categoria: { clasificacion: 'Aspectos personales' }, observacion: 'ANDES' }]))).toEqual([]);
    });

    it('la fila de vacante y la de contrato marcan el veto con su detalle', () => {
      const [v] = filasVacantes([{ id: 1, finca: 'SAGARO' }], [], sagaro);
      expect(v.veto).toBe('VETO');
      expect(v.veto_detalle).toContain('BLOQ. SAGARO');
      const [c] = filasContratos([{ id: 2, contratado: true, contrato_activo: true, finca: 'SAGARO' }], sagaro);
      expect(c.veto).toBe('VETO');
    });
  });

  it('concepto: NO APLICA con espacio o guion bajo, rechazado y vacío', () => {
    expect(conceptoDe({ aplica_o_no_aplica: 'NO APLICA' })).toBe('NO APLICA');
    expect(conceptoDe({ aplica_o_no_aplica: 'no_aplica' })).toBe('NO APLICA');
    expect(conceptoDe({ aplica_o_no_aplica: 'EN_ESPERA' })).toBe('EN ESPERA');
    expect(conceptoDe({ rechazado: true })).toBe('RECHAZADO');
    expect(conceptoDe({})).toBe('');
  });
});
