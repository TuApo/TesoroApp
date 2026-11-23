import {
  esContratoReal,
  esContratoRealMini,
  estadoContratoPill,
  procesoDeAntecedentes,
  procesoContratoEnCurso,
  procesoDelContrato,
  procesoVigente,
  tieneContratoActivoReal,
  turnoTrasBaja,
  esAnteriorA,
  contratoFirmado,
  contratoEnCurso,
  cursoDeDocumentos,
  esDocumentoDeOtroContrato,
  filtroOtroContrato,
  PRIMER_PROCESO_FECHA_FIABLE,
  PRIMER_PROCESO_PLATAFORMA_NUEVA,
  esContratoHistorico,
  DIAS_CONTRATO_HISTORICO,
} from './contrato.rules';

/** Proceso tal como llega en candidato.entrevistas[0].proceso. */
function proceso(over: Record<string, any> = {}, contrato: Record<string, any> | null = {}) {
  return {
    contratado: false,
    ...over,
    contrato: contrato === null ? null : {
      codigo_contrato: 'COSUBA_0141-26',
      contrato_activo: true,
      fecha_ingreso: null,
      fecha_retiro: null,
      ...contrato,
    },
  };
}

describe('contrato.rules', () => {
  // Caso real detectado en prod (CC 1128324722): fila de contrato creada solo
  // para reservar el código, contrato_activo=true por default del modelo,
  // proceso apenas remitido a prueba técnica.
  it('una fila con solo el código reservado NO es contrato activo ni bloquea', () => {
    const p = proceso({ contratado: false, prueba_tecnica: true });
    expect(esContratoReal(p)).toBeFalse();
    expect(tieneContratoActivoReal(p)).toBeFalse();
    expect(estadoContratoPill(p)).toBe('en_tramite');
  });

  it('contratado=true con contrato_activo=true bloquea (pill verde)', () => {
    const p = proceso({ contratado: true });
    expect(tieneContratoActivoReal(p)).toBeTrue();
    expect(estadoContratoPill(p)).toBe('activo');
  });

  it('contrato legacy: contratado=false pero con fecha_ingreso cuenta como real', () => {
    const p = proceso({ contratado: false }, { fecha_ingreso: '2026-01-15' });
    expect(esContratoReal(p)).toBeTrue();
    expect(tieneContratoActivoReal(p)).toBeTrue();
    expect(estadoContratoPill(p)).toBe('activo');
  });

  // Desde la plataforma nueva la fecha de ingreso se guarda ANTES de contratar
  // (la piden los documentos): solo `contratado` marca el contrato como real.
  describe('plataforma nueva (id >= PRIMER_PROCESO_PLATAFORMA_NUEVA)', () => {
    const NUEVO = PRIMER_PROCESO_PLATAFORMA_NUEVA;

    it('fecha de ingreso sin "Contratar" es un trámite: no bloquea ni pinta CONTRATADO', () => {
      const p = proceso({ id: 113137, contratado: false }, { fecha_ingreso: '2026-09-28' });
      expect(esContratoReal(p)).toBeFalse();
      expect(tieneContratoActivoReal(p)).toBeFalse();
      expect(estadoContratoPill(p)).toBe('en_tramite');
      expect(esContratoRealMini({ id: 113137, contratado: false, contrato_fecha_ingreso: '2026-09-28' })).toBeFalse();
    });

    it('con "Contratar" (contratado=true) sí es contrato activo', () => {
      const p = proceso({ id: NUEVO, contratado: true }, { fecha_ingreso: '2026-09-28' });
      expect(tieneContratoActivoReal(p)).toBeTrue();
      expect(estadoContratoPill(p)).toBe('activo');
      expect(esContratoRealMini({ id: NUEVO, contratado: true })).toBeTrue();
    });

    it('un proceso de Django (id menor) conserva la regla de la fecha de ingreso', () => {
      const p = proceso({ id: NUEVO - 1, contratado: false }, { fecha_ingreso: '2026-04-19' });
      expect(esContratoReal(p)).toBeTrue();
      expect(esContratoRealMini({ id: 76847, contratado: false, contrato_fecha_ingreso: '2026-07-01' })).toBeTrue();
    });

    it('el id puede llegar como texto', () => {
      const p = proceso({ id: String(NUEVO + 10), contratado: false }, { fecha_ingreso: '2026-09-28' });
      expect(esContratoReal(p)).toBeFalse();
    });
  });

  it('contrato dado de baja → retirado, aunque haya sido real', () => {
    const p = proceso({ contratado: true }, { contrato_activo: false, fecha_retiro: '2026-06-30' });
    expect(tieneContratoActivoReal(p)).toBeFalse();
    expect(estadoContratoPill(p)).toBe('retirado');
  });

  it('fila inactiva sin fecha de retiro y nunca contratada no es un retiro: sin pill', () => {
    const p = proceso({ contratado: false }, { contrato_activo: false, fecha_retiro: null });
    expect(estadoContratoPill(p)).toBe('sin_fila');
  });

  it('la baja apaga contratado pero deja fecha_retiro → sigue siendo retirado', () => {
    const p = proceso({ id: PRIMER_PROCESO_PLATAFORMA_NUEVA, contratado: false }, { contrato_activo: false, fecha_retiro: '2026-09-24' });
    expect(estadoContratoPill(p)).toBe('retirado');
  });

  it('sin fila de contrato ni contratado no hay pill ni bloqueo', () => {
    const p = proceso({}, null);
    expect(esContratoReal(p)).toBeFalse();
    expect(tieneContratoActivoReal(p)).toBeFalse();
    expect(estadoContratoPill(p)).toBe('sin_fila');
    expect(estadoContratoPill(null)).toBe('sin_fila');
    expect(estadoContratoPill(undefined)).toBe('sin_fila');
  });

  // Caso real (CC 1006913166): el historial laboral decía CONTRATADO y el
  // header no pintaba pill, así que no había forma de dar de baja.
  it('contratado=true SIN fila de contrato sigue siendo contrato activo', () => {
    const p = proceso({ contratado: true }, null);
    expect(esContratoReal(p)).toBeTrue();
    expect(tieneContratoActivoReal(p)).toBeTrue();
    expect(estadoContratoPill(p)).toBe('activo');
  });

  // contrato_activo es nullable en el modelo: NULL no es una baja. Exigir
  // `=== true` dejaba estas filas en "en trámite", sin botón de baja, mientras
  // el historial las mostraba CONTRATADO.
  it('contratado=true con contrato_activo NULL sigue activo (NULL no es baja)', () => {
    const p = proceso({ contratado: true }, { contrato_activo: null });
    expect(tieneContratoActivoReal(p)).toBeTrue();
    expect(estadoContratoPill(p)).toBe('activo');
  });

  it('sin contratar y con contrato_activo NULL sigue siendo solo trámite', () => {
    const p = proceso({ contratado: false }, { contrato_activo: null });
    expect(tieneContratoActivoReal(p)).toBeFalse();
    expect(estadoContratoPill(p)).toBe('en_tramite');
  });

  describe('procesoVigente / procesoDeAntecedentes', () => {
    const cand = (procesos: any[], extra: Record<string, any> = {}) => ({
      ...extra,
      entrevistas: procesos.map(proc => (proc === null ? {} : { proceso: proc })),
    });

    it('obedece el proceso_vigente_id que resolvió el servidor', () => {
      const abierto = { id: 9 };
      const c = cand([{ id: 4, contratado: true }, abierto], { proceso_vigente_id: 9 });
      expect(procesoVigente(c)).toBe(abierto);
      expect(procesoDeAntecedentes(c)).toBe(abierto);
    });

    it('sin proceso_vigente_id (backend viejo) cae al primero que exista', () => {
      const primero = { id: 4 };
      expect(procesoVigente(cand([primero, { id: 9 }]))).toBe(primero);
    });

    it('un id que no está en la lista no rompe: cae a la heurística', () => {
      const primero = { id: 4 };
      expect(procesoVigente(cand([primero], { proceso_vigente_id: 999 }))).toBe(primero);
    });

    it('salta la entrevista sin proceso (turno nuevo recién abierto)', () => {
      const proc = { id: 7 };
      expect(procesoVigente(cand([null, proc]))).toBe(proc);
    });

    it('sin entrevistas / sin procesos devuelve null', () => {
      expect(procesoVigente(null)).toBeNull();
      expect(procesoVigente({ entrevistas: [] })).toBeNull();
      expect(procesoVigente(cand([null]))).toBeNull();
    });
  });

  describe('procesoDelContrato', () => {
    const cand = (procesos: any[], extra: Record<string, any> = {}) => ({
      ...extra,
      entrevistas: procesos.map(proc => ({ proceso: proc })),
    });

    it('obedece el proceso_contrato_id del servidor aunque no sea el vigente', () => {
      const conContrato = { id: 4, contratado: true };
      const c = cand([{ id: 9 }, conContrato], { proceso_contrato_id: 4 });
      expect(procesoDelContrato(c)).toBe(conContrato);
    });

    // Caso CC 1006913166: el contrato vive en el turno anterior, ya terminal,
    // mientras el vigente es el turno nuevo sin contrato.
    it('sin ids del servidor encuentra el contrato en un turno anterior', () => {
      const conContrato = { id: 4, contratado: true, contrato: { contrato_activo: true } };
      expect(procesoDelContrato(cand([{ id: 9 }, conContrato]))).toBe(conContrato);
    });

    // Caso CC 1073788848 (23-nov-2026): código 727539 reservado hoy en la Remisión y, como
    // proceso anterior, un contrato de 2024 de HIST_BASES (contratado, inactivo, sin retiro).
    const hoy = proceso({ id: 327383 }, { codigo_contrato: '727539' });
    const de2024 = proceso({ id: 248417, contratado: true }, { codigo_contrato: '717600', contrato_activo: false });

    it('el código reservado en el proceso vigente manda sobre un contrato viejo retirado', () => {
      const c = cand([hoy, de2024]);
      expect(procesoDelContrato(c)).toBe(hoy);
      expect(estadoContratoPill(procesoDelContrato(c))).toBe('en_tramite');
      expect(procesoContratoEnCurso(c)).toBe(hoy);
      expect(tieneContratoActivoReal(procesoDelContrato(c))).toBeFalse();
    });

    it('un contrato real y activo en otro proceso sigue mandando sobre el código reservado', () => {
      const activo = proceso({ id: 28, contratado: true }, { codigo_contrato: 'COSUB_0117-25' });
      expect(procesoDelContrato(cand([hoy, activo]))).toBe(activo);
      expect(estadoContratoPill(procesoDelContrato(cand([hoy, activo])))).toBe('activo');
    });

    it('el vigente sin fila de contrato no tapa al contrato viejo (sigue «Sin contrato»)', () => {
      const sinFila = proceso({ id: 327383 }, null);
      expect(procesoDelContrato(cand([sinFila, de2024]))).toBe(de2024);
      expect(estadoContratoPill(de2024)).toBe('retirado');
    });
  });

  describe('esContratoRealMini (filas planas de by-document-min)', () => {
    it('fila esqueleto: contratado=false y sin contrato_fecha_ingreso → no real', () => {
      expect(esContratoRealMini({ contratado: false, contrato_fecha_ingreso: null })).toBeFalse();
    });

    it('contratado=true → real', () => {
      expect(esContratoRealMini({ contratado: true })).toBeTrue();
    });

    it('legacy con contrato_fecha_ingreso → real', () => {
      expect(esContratoRealMini({ contratado: false, contrato_fecha_ingreso: '2026-01-15' })).toBeTrue();
    });

    it('fila vacía / null → no real', () => {
      expect(esContratoRealMini({})).toBeFalse();
      expect(esContratoRealMini(null)).toBeFalse();
    });
  });

  // Tras dar de baja, ms-hr abre entrevista + proceso nuevos: la contratación arranca de cero.
  describe('turno tras baja', () => {
    const viejo = { id: 113136, contratado: false, rechazado: true,
      contrato: { contrato_activo: false, fecha_retiro: '2026-09-24' } };
    const nuevo = { id: 113200, contratado: false, contrato: null };
    const cand = { entrevistas: [
      { id: 2, created_at: '2026-09-24T21:00:00Z', proceso: nuevo },
      { id: 1, created_at: '2026-09-16T23:05:44Z', proceso: viejo },
    ] };

    it('el header sigue diciendo Sin contrato y lo vigente es el proceso nuevo', () => {
      expect(estadoContratoPill(procesoDelContrato(cand))).toBe('retirado');
      expect(procesoVigente(cand).id).toBe(113200);
      expect(turnoTrasBaja(cand)).toEqual({ procesoId: '113200', inicio: '2026-09-24T21:00:00Z' });
    });

    it('lo generado antes del proceso nuevo no cuenta', () => {
      expect(esAnteriorA('2026-09-24T13:16:13Z', '2026-09-24T21:00:00Z')).toBeTrue();
      expect(esAnteriorA('2026-09-24T22:00:00Z', '2026-09-24T21:00:00Z')).toBeFalse();
    });

    it('el contrato en curso es el proceso nuevo, no el retirado', () => {
      expect(procesoContratoEnCurso(cand)).toBe(nuevo);
    });

    it('sin proceso posterior a la baja el contrato en curso sigue siendo el retirado', () => {
      expect(procesoContratoEnCurso({ entrevistas: [{ proceso: viejo }] })).toBe(viejo);
    });

    it('un contrato vigente en un turno anterior sigue mandando', () => {
      const activo = { id: 113136, contratado: true, contrato: { contrato_activo: true } };
      expect(procesoContratoEnCurso({ entrevistas: [{ proceso: nuevo }, { proceso: activo }] })).toBe(activo);
    });

    it('sin contrato dado de baja en otro proceso no hay turno tras baja', () => {
      expect(turnoTrasBaja({ entrevistas: [{ created_at: '2026-09-24T21:00:00Z', proceso: nuevo }] })).toBeNull();
    });
  });

  // Recontratación: lo del contrato anterior no se ve ni cuenta en el proceso en curso.
  describe('contrato en curso', () => {
    const viejo = { id: 200000, contratado: true, contrato: { contrato_activo: true } };
    const nuevo = { id: 320000, contratado: false, contrato: null };
    const cand = { entrevistas: [
      { id: 2, created_at: '2026-10-14T15:00:00Z', proceso: nuevo },
      { id: 1, created_at: '2026-10-11T05:00:00Z', proceso: viejo },
    ] };
    const curso = contratoEnCurso(cand);

    it('con un contrato anterior (activo o retirado) el proceso en curso es el nuevo', () => {
      expect(curso).toEqual({ procesoId: '320000', inicio: '2026-10-14T15:00:00Z', anterior: true });
      const retirado = { ...viejo, contratado: false, contrato: { contrato_activo: false } };
      expect(contratoEnCurso({ entrevistas: [cand.entrevistas[0], { id: 1, proceso: retirado }] })?.anterior)
        .toBeTrue();
    });

    // CC 1122415324: el proceso dado de baja no tenía entrevista y no llegaba en el sobre;
    // su contrato y su ficha salían en verde en el contrato nuevo.
    it('el proceso anterior sin entrevista no impide esconder lo suyo (por fecha)', () => {
      const ivan = contratoEnCurso({ entrevistas: [
        { id: 392363, created_at: '2026-10-14T23:47:15Z',
          proceso: { id: 319720, created_at: '2026-10-14T23:47:15Z', contratado: true, contrato: { contrato_activo: true } } },
        { id: 392142, created_at: '2026-10-14T13:54:31Z', proceso: null },
      ] });
      expect(ivan).toEqual({ procesoId: '319720', inicio: '2026-10-14T23:47:15Z', anterior: false });
      expect(esDocumentoDeOtroContrato({ type: 25, created_at: '2026-10-14T20:17:57Z' }, ivan)).toBeTrue();
      expect(esDocumentoDeOtroContrato({ type: 34, created_at: '2026-10-14T20:17:57Z' }, ivan)).toBeTrue();
      expect(esDocumentoDeOtroContrato({ type: 32, proceso_id: 319720, created_at: '2026-10-14T23:50:15Z' }, ivan)).toBeFalse();
      expect(esDocumentoDeOtroContrato({ type: 32, created_at: '2026-10-14T23:50:15Z' }, ivan)).toBeTrue();
      // sin el anterior a la vista, lo que puede ser previo al proceso (robots) no se esconde
      expect(esDocumentoDeOtroContrato({ type: 3, created_at: '2026-10-14T20:10:22Z' }, ivan)).toBeFalse();
    });

    it('si el proceso en curso viene de una carga masiva solo cuenta la etiqueta', () => {
      const cargado = { id: PRIMER_PROCESO_FECHA_FIABLE - 1, contratado: true, contrato: { contrato_activo: true } };
      expect(contratoEnCurso({ entrevistas: [{ id: 1, created_at: '2026-10-11T05:00:00Z', proceso: cargado }] })).toBeNull();
      const c = contratoEnCurso({ entrevistas: [
        { id: 2, created_at: '2026-10-11T05:00:00Z', proceso: cargado },
        { id: 1, created_at: '2026-10-11T05:00:00Z', proceso: { id: 150000, contratado: true, contrato: { contrato_activo: false } } },
      ] });
      expect(c).toEqual({ procesoId: String(PRIMER_PROCESO_FECHA_FIABLE - 1), inicio: null, anterior: true });
      expect(esDocumentoDeOtroContrato({ type: 32, created_at: '2026-01-01T00:00:00Z' }, c)).toBeTrue();
      expect(esDocumentoDeOtroContrato({ type: 32, proceso_id: PRIMER_PROCESO_FECHA_FIABLE - 1 }, c)).toBeFalse();
      // lo que no es de la contratación (antecedentes) sin fecha fiable no se esconde
      expect(esDocumentoDeOtroContrato({ type: 3, created_at: '2026-01-01T00:00:00Z' }, c)).toBeFalse();
      expect(esDocumentoDeOtroContrato({ type: 32, proceso_id: 150000 }, c)).toBeTrue();
    });

    it('etiquetado con proceso: solo cuenta el del proceso en curso', () => {
      expect(esDocumentoDeOtroContrato({ type: 32, proceso_id: 200000, created_at: '2026-10-15T00:00:00Z' }, curso)).toBeTrue();
      expect(esDocumentoDeOtroContrato({ type: 32, proceso_id: 320000 }, curso)).toBeFalse();
    });

    it('sin etiqueta: lo subido antes de arrancar el proceso en curso es del anterior', () => {
      expect(esDocumentoDeOtroContrato({ type: 32, created_at: '2026-10-13T10:00:00Z' }, curso)).toBeTrue();
      expect(esDocumentoDeOtroContrato({ type: 3, created_at: '2026-10-13T10:00:00Z' }, curso)).toBeTrue();
      expect(esDocumentoDeOtroContrato({ type: 3, created_at: '2026-10-14T16:00:00Z' }, curso)).toBeFalse();
      // los de la contratación, aunque sean posteriores, solo valen con la etiqueta del proceso
      expect(esDocumentoDeOtroContrato({ type: 32, created_at: '2026-10-14T16:00:00Z' }, curso)).toBeTrue();
    });

    it('los documentos de la persona valen para todos sus contratos', () => {
      for (const type of [15, 28, 29, 87, 88, 89, 237, 238]) {
        expect(esDocumentoDeOtroContrato({ type, proceso_id: 200000, created_at: '2026-01-01T00:00:00Z' }, curso)).toBeFalse();
      }
      expect(esDocumentoDeOtroContrato({ type: { id: 29 }, proceso_id: 200000 }, curso)).toBeFalse();
    });
  });

  // CC 1084732869 (2026-11-10): recontratada sobre el MISMO proceso de la carga de Excel (121521),
  // sin proceso anterior a la vista. El ojito del contrato abría el de octubre (sincronizado del
  // Django, sin etiqueta) y la fila salía en verde; «diligenciar» mostraba el contrato nuevo.
  describe('proceso de carga masiva reutilizado (sin fecha fiable ni anterior)', () => {
    const cand = { entrevistas: [
      { id: 194158, created_at: '2026-10-06T23:22:17Z',
        proceso: { id: 121521, created_at: '2026-10-06T23:22:17Z', contratado: true,
          contrato: { contrato_activo: true, fecha_ingreso: '2026-11-11' } } },
      { id: 193618, created_at: '2026-10-05T13:48:00Z',
        proceso: { id: 120942, contratado: false, contrato: { contrato_activo: true } } },
    ] };
    const lista = [
      { id: 10779151, type: 25, proceso_id: 121521, created_at: '2026-11-10T21:31:40Z', title: 'contrato-alianza.pdf' },
      { id: 10739001, type: 32, proceso_id: 121521, created_at: '2026-11-10T20:18:43Z' },
      { id: 10397457, type: 6, proceso_id: null, created_at: '2026-11-09T19:21:59Z' },
      { id: 4663886, type: 46, proceso_id: null, created_at: '2026-10-19T22:22:19Z', title: 'MANEJO_IMAGEN - 1084732869' },
      { id: 4663826, type: 94, proceso_id: null, created_at: '2026-10-19T22:20:48Z', title: 'CONTRATO_AUX - 1084732869' },
      { id: 4663808, type: 25, proceso_id: null, created_at: '2026-10-19T22:20:23Z', title: 'CONTRATO - 1084732869' },
      { id: 4663793, type: 26, proceso_id: null, created_at: '2026-10-19T22:19:48Z' },
      { id: 1471153, type: 30, proceso_id: null, created_at: '2026-10-07T23:41:35Z', title: 'ARL - 1084732869' },
      { id: 1290142, type: 29, proceso_id: null, created_at: '2026-10-06T22:50:35Z' },
    ];

    it('contratoEnCurso no dice nada, pero cursoDeDocumentos separa por el proceso vigente', () => {
      expect(contratoEnCurso(cand)).toBeNull();
      expect(cursoDeDocumentos(cand)).toEqual({ procesoId: '121521', inicio: null, anterior: false });
      // la pantalla puede decir en qué proceso guarda
      expect(cursoDeDocumentos(cand, 777)?.procesoId).toBe('777');
      expect(cursoDeDocumentos({ entrevistas: [] })).toBeNull();
    });

    it('antes de generar el contrato nuevo: el viejo (sin etiqueta) no cuenta ni se ve', () => {
      const antes = lista.filter(d => d.id !== 10779151);
      const esOtro = filtroOtroContrato(cursoDeDocumentos(cand), antes);
      const visibles = antes.filter(d => !esOtro(d)).map(d => d.id);
      expect(visibles).toEqual([10739001, 10397457, 1290142]);
      expect(visibles).not.toContain(4663808);
    });

    it('con el contrato nuevo generado, el que cuenta es el del proceso', () => {
      const esOtro = filtroOtroContrato(cursoDeDocumentos(cand), lista);
      expect(lista.filter(d => d.type === 25 && !esOtro(d)).map(d => d.id)).toEqual([10779151]);
    });
  });

  describe('documentos de la contratación sin etiqueta', () => {
    const curso = { procesoId: '326013', inicio: '2026-11-10T16:58:36Z', anterior: true };
    it('nunca valen para el contrato en curso, aunque sean posteriores al arranque', () => {
      for (const type of [25, 26, 27, 30, 32, 34, 46, 94, 98, 102, 104, 111, 245, 248, 276, 277]) {
        expect(esDocumentoDeOtroContrato({ type, created_at: '2026-11-11T22:00:00Z' }, curso)).withContext(`tipo ${type}`).toBeTrue();
        expect(esDocumentoDeOtroContrato({ type, proceso_id: 326013, created_at: '2026-11-11T22:00:00Z' }, curso)).withContext(`tipo ${type}`).toBeFalse();
      }
    });
    it('lo de la persona y lo previo al proceso siguen con su regla', () => {
      expect(esDocumentoDeOtroContrato({ type: 29, created_at: '2026-01-01T00:00:00Z' }, curso)).toBeFalse();
      expect(esDocumentoDeOtroContrato({ type: 3, created_at: '2026-11-11T22:00:00Z' }, curso)).toBeFalse();
      expect(esDocumentoDeOtroContrato({ type: 3, created_at: '2026-02-27T16:33:38Z' }, curso)).toBeTrue();
    });
  });

  // Antecedentes: en un contrato nuevo se vuelven a consultar (fecha más reciente).
  describe('filtro con la lista de documentos', () => {
    const ivan = contratoEnCurso({ entrevistas: [
      { id: 392363, created_at: '2026-10-14T23:47:15Z',
        proceso: { id: 319720, created_at: '2026-10-14T23:47:15Z', contratado: true, contrato: { contrato_activo: true } } },
    ] });

    it('documentos de contrato anteriores al proceso delatan un proceso anterior: antecedentes fuera', () => {
      const lista = [
        { type: 25, created_at: '2026-10-14T20:17:57Z' },
        { type: 3, created_at: '2026-10-14T20:10:22Z' },
        { type: 32, proceso_id: 319720, created_at: '2026-10-14T23:50:15Z' },
        { type: 29, created_at: '2026-09-16T23:05:54Z' },
      ];
      const esOtro = filtroOtroContrato(ivan, lista);
      expect(lista.filter(d => !esOtro(d)).map(d => d.type)).toEqual([32, 29]);
    });

    it('el proceso anterior que manda ms-hr aparte también cuenta', () => {
      const c = contratoEnCurso({
        entrevistas: [{ id: 2, created_at: '2026-10-14T23:47:15Z', proceso: { id: 319720, created_at: '2026-10-14T23:47:15Z' } }],
        proceso_anterior: { id: 319595, contratado: false, rechazado: true, contrato: { contrato_activo: false } },
      });
      expect(c?.anterior).toBeTrue();
      expect(filtroOtroContrato(c, [])({ type: 3, created_at: '2026-10-14T20:10:22Z' })).toBeTrue();
    });

    it('quien llega por primera vez conserva los antecedentes consultados al crear la cuenta', () => {
      const c = contratoEnCurso({ entrevistas: [
        { id: 1, created_at: '2026-10-14T10:00:00Z', proceso: { id: 320500, created_at: '2026-10-14T10:05:00Z' } },
      ] });
      const lista = [{ type: 29, created_at: '2026-10-14T09:00:00Z' }, { type: 3, created_at: '2026-10-14T09:01:00Z' }];
      const esOtro = filtroOtroContrato(c, lista);
      expect(lista.filter(d => !esOtro(d)).length).toBe(2);
    });

    it('CC 1063134407: proceso del Excel sin fecha fiable; lo cargado hasta el contrato anterior queda fuera', () => {
      // Sin fecha ni anterior a la vista: curso sin inicio (cursoDeDocumentos de un proceso de carga masiva).
      const c = cursoDeDocumentos({ entrevistas: [
        { id: 194173, created_at: '2026-10-06T23:22:17Z', proceso: { id: 266763, created_at: '2026-10-06T23:22:17Z', contratado: true } },
      ] });
      const lista = [
        { id: 'contrato-nuevo', type: 25, proceso_id: 266763, created_at: '2026-11-14T16:11:53Z' },
        { id: 'contra-nov', type: 4, created_at: '2026-11-06T21:29:12Z' },
        { id: 'contrato-oct', type: 25, created_at: '2026-10-06T20:25:49Z' },
        { id: 'arl-abr', type: 30, created_at: '2026-04-14T14:09:52Z' },
        { id: 'contra-abr', type: 4, created_at: '2026-04-14T03:11:17Z' },
        { id: 'coline-abr', type: 107, created_at: '2026-04-14T02:13:57Z' },
        { id: 'cedula', type: 29, created_at: '2026-04-14T04:30:17Z' },
      ];
      const esOtro = filtroOtroContrato(c, lista);
      expect(lista.filter(d => !esOtro(d)).map(d => d.id)).toEqual(['contrato-nuevo', 'contra-nov', 'cedula']);
    });
  });
});

describe('contratoFirmado (aviso de contrato activo solo tras firmar)', () => {
  const nuevo = { id: 319600, created_at: '2026-10-21T08:00:00', contratado: true };

  it('proceso nuevo sin solicitud de firma: no firmado', () => {
    expect(contratoFirmado(nuevo, null)).toBeFalse();
  });

  it('solicitud pendiente: no firmado', () => {
    expect(contratoFirmado(nuevo, { estado: 'PENDIENTE', firmada_en: null })).toBeFalse();
  });

  it('firmada después de arrancar el proceso (formato de ms-templates): firmado', () => {
    expect(contratoFirmado(nuevo, { estado: 'FIRMADA', firmada_en: '21/10/2026 10:15:00' })).toBeTrue();
  });

  it('firma de un contrato anterior: no vale', () => {
    expect(contratoFirmado(nuevo, { estado: 'FIRMADA', firmada_en: '14/10/2026 10:15:00' })).toBeFalse();
  });

  it('procesos de cargas masivas / Django cuentan como firmados', () => {
    expect(contratoFirmado({ id: 319000, contratado: true }, null)).toBeTrue();
  });

  it('esAnteriorA entiende dd/MM/yyyy HH:mm:ss', () => {
    expect(esAnteriorA('20/10/2026 23:59:59', '2026-10-21T00:00:00')).toBeTrue();
    expect(esAnteriorA('21/10/2026 00:00:01', '2026-10-21T00:00:00')).toBeFalse();
  });
});

describe('esContratoHistorico', () => {
  const hoy = new Date(2026, 10, 11); // 11-nov-2026

  it('el contrato de 2024 que se renumeró al abrir la ficha (CC 1050456854) es historia', () => {
    expect(esContratoHistorico({ fecha_ingreso: '2024-11-01' }, hoy)).toBeTrue();
  });

  it('el corte está en 30 días exactos', () => {
    expect(DIAS_CONTRATO_HISTORICO).toBe(30);
    expect(esContratoHistorico({ fecha_ingreso: '2026-10-12' }, hoy)).toBeFalse();
    expect(esContratoHistorico({ fecha_ingreso: '2026-10-11' }, hoy)).toBeTrue();
  });

  it('un contrato en curso, de hoy o con ingreso futuro no es historia', () => {
    expect(esContratoHistorico({ fecha_ingreso: '2026-11-11' }, hoy)).toBeFalse();
    expect(esContratoHistorico({ fecha_ingreso: '2026-11-17' }, hoy)).toBeFalse();
    expect(esContratoHistorico({ fecha_ingreso: '2026-11-11T05:00:00Z' }, hoy)).toBeFalse();
  });

  it('sin contrato o sin fecha de ingreso no se puede decir que lo sea', () => {
    expect(esContratoHistorico(null, hoy)).toBeFalse();
    expect(esContratoHistorico({}, hoy)).toBeFalse();
    expect(esContratoHistorico({ fecha_ingreso: '' }, hoy)).toBeFalse();
    expect(esContratoHistorico({ fecha_ingreso: '01/11/2024' }, hoy)).toBeFalse();
  });
});
