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
  firmaDelContrato,
  contratoEnCurso,
  cursoDeDocumentos,
  esDocumentoDeOtroContrato,
  filtroOtroContrato,
  PRIMER_PROCESO_FECHA_FIABLE,
  PRIMER_PROCESO_PLATAFORMA_NUEVA,
  esContratoHistorico,
  DIAS_CONTRATO_HISTORICO,
  esPosteriorALaFirma,
  selloDeProceso,
  TIPOS_DOC_ANTECEDENTE,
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

  // Pedido 2026-11-28: lo firmado es inamovible. Caso real CC 1003098021: firmó el 11-nov 21:13 UTC (proceso
  // 325965) con los antecedentes del 10-nov; se volvieron a consultar el 24 y el 26-nov.
  describe('contrato firmado: antecedentes sellados a la firma', () => {
    const SELLO = '2026-11-11T21:13:03Z';
    const persona = (sello: any) => ({
      entrevistas: [{ id: 400001, created_at: '2026-11-09T14:00:00Z',
        proceso: { id: 325965, created_at: '2026-11-09T14:00:00Z', contratado: true, contrato: { contrato_activo: true } } }],
      sello_firma: sello,
    });
    const firmado = persona({ vigente: { proceso_id: 325965, sellado_en: SELLO },
      procesos: [{ proceso_id: 325965, sellado_en: SELLO }], puede_modificar: false });
    const lista = [
      { id: 'poli-26nov', type: 6, created_at: '2026-11-26T17:26:21Z' },
      { id: 'poli-24nov', type: 6, created_at: '2026-11-24T17:04:33Z' },
      { id: 'poli-10nov', type: 6, created_at: '2026-11-10T15:22:40Z' },
      { id: 'sisben-11nov', type: 8, created_at: '2026-11-11T20:29:18Z' },
      { id: 'afp-24nov', type: 11, created_at: '2026-11-24T17:03:59Z' },
      { id: 'contrato-firmado', type: 25, proceso_id: 325965, created_at: '2026-11-11T21:13:03Z' },
      { id: 'carne-25nov', type: 34, proceso_id: 325965, created_at: '2026-11-25T10:00:00Z' },
      { id: 'cedula', type: 29, created_at: '2026-11-26T10:00:00Z' },
    ];

    it('el curso lleva la hora de la firma de SU proceso', () => {
      expect(contratoEnCurso(firmado)?.selladoEn).toBe(SELLO);
      expect(cursoDeDocumentos(firmado)?.selladoEn).toBe(SELLO);
      expect(selloDeProceso(firmado, 325965)).toBe(SELLO);
      expect(selloDeProceso(firmado, 999)).toBeNull();
      expect(contratoEnCurso(persona(null))?.selladoEn).toBeUndefined();
    });

    it('solo se ven los antecedentes consultados hasta la firma; lo demás del contrato y de la persona sigue', () => {
      const esOtro = filtroOtroContrato(cursoDeDocumentos(firmado), lista);
      expect(lista.filter(d => !esOtro(d)).map(d => d.id))
        .toEqual(['poli-10nov', 'sisben-11nov', 'contrato-firmado', 'carne-25nov', 'cedula']);
    });

    it('esPosteriorALaFirma cuenta las consultas que quedaron fuera', () => {
      const curso = cursoDeDocumentos(firmado);
      expect(lista.filter(d => esPosteriorALaFirma(d, curso)).map(d => d.id))
        .toEqual(['poli-26nov', 'poli-24nov', 'afp-24nov']);
      expect(esPosteriorALaFirma({ type: 6, proceso_id: 1, created_at: '2026-11-26T17:26:21Z' }, curso))
        .withContext('etiquetado con otro proceso lo decide la regla de otro contrato').toBeFalse();
    });

    it('sin firma (o firma de otro proceso) todo sigue como antes: gana la consulta más nueva', () => {
      const otro = persona({ vigente: null, procesos: [{ proceso_id: 111, sellado_en: '2026-01-01T00:00:00Z' }] });
      for (const cand of [persona(null), otro]) {
        const esOtro = filtroOtroContrato(cursoDeDocumentos(cand), lista);
        expect(lista.filter(d => !esOtro(d)).map(d => d.id)).toContain('poli-26nov');
      }
    });

    it('la hora exacta de la firma cuenta como de la firma', () => {
      const curso = cursoDeDocumentos(firmado);
      expect(esPosteriorALaFirma({ type: 3, created_at: SELLO }, curso)).toBeFalse();
      expect(esPosteriorALaFirma({ type: 3, created_at: '2026-11-11T21:13:04Z' }, curso)).toBeTrue();
      expect(TIPOS_DOC_ANTECEDENTE.has(25)).toBeFalse();
    });

    // Caso real CC 1072261583 (2026-11-28): proceso 326736 abierto el 17-nov 21:44 UTC, firmado el 28-nov 17:43:56
    // UTC; la persona tuvo procesos anteriores. Ningún PDF de antecedentes cayó entre el arranque y la firma: la
    // pestaña quedaba vacía y forzar no servía (lo nuevo nace después de la firma).
    describe('firmado sin consulta propia de una fuente', () => {
      const FIRMA = '2026-11-28T17:43:56Z';
      const ced = {
        entrevistas: [
          { id: 404378, created_at: '2026-11-27T20:58:00Z',
            proceso: { id: 326736, created_at: '2026-11-17T21:44:28Z', contratado: true, contrato: { contrato_activo: true } } },
          { id: 364292, created_at: '2026-10-11T11:59:37Z',
            proceso: { id: 291659, contratado: false, contrato: { contrato_activo: false } } },
        ],
        proceso_anterior: { id: 291659, contratado: false, contrato: { contrato_activo: false } },
        sello_firma: { vigente: { proceso_id: 326736, sellado_en: FIRMA },
          procesos: [{ proceso_id: 326736, sellado_en: FIRMA }], puede_modificar: false },
      };
      const docs = [
        { id: 15767724, type: 6, proceso_id: null, created_at: '2026-11-28T23:53:06Z' },
        { id: 15767722, type: 3, proceso_id: null, created_at: '2026-11-28T23:52:39Z' },
        { id: 12630994, type: 6, proceso_id: null, created_at: '2026-11-17T20:17:08Z' },
        { id: 12630991, type: 3, proceso_id: null, created_at: '2026-11-17T20:16:57Z' },
        { id: 519801, type: 8, proceso_id: null, created_at: '2026-05-22T23:45:44Z' },
        { id: 282870, type: 3, proceso_id: null, created_at: '2026-02-10T12:08:31Z' },
        { id: 276280, type: 6, proceso_id: null, created_at: '2026-02-10T12:08:31Z' },
        { id: 'contrato', type: 25, proceso_id: 326736, created_at: '2026-11-28T17:43:56Z' },
        { id: 'contrato-viejo', type: 25, proceso_id: null, created_at: '2026-04-21T19:40:59Z' },
      ];
      const visibles = (lista: any[], cand: any = ced) => {
        const esOtro = filtroOtroContrato(cursoDeDocumentos(cand), lista);
        return lista.filter(d => !esOtro(d)).map(d => d.id);
      };

      it('cada fuente muestra su última consulta anterior a la firma, aunque sea de antes del proceso', () => {
        expect(visibles(docs)).toEqual([12630994, 12630991, 519801, 'contrato']);
      });

      it('lo posterior a la firma sigue fuera y se sigue contando', () => {
        const curso = cursoDeDocumentos(ced);
        expect(docs.filter(d => esPosteriorALaFirma(d, curso)).map(d => d.id)).toEqual([15767724, 15767722]);
      });

      it('si la fuente tiene una consulta dentro del proceso, no se rescata la vieja', () => {
        const conPropia = [...docs, { id: 13000000, type: 6, proceso_id: null, created_at: '2026-11-20T15:00:00Z' }];
        const v = visibles(conPropia);
        expect(v).toContain(13000000);
        expect(v).not.toContain(12630994);
        expect(v).toContain(12630991);
      });

      it('no rescata lo etiquetado con otro proceso ni otros tipos', () => {
        const lista = [
          { id: 'poli-otro', type: 6, proceso_id: 291659, created_at: '2026-10-20T10:00:00Z' },
          { id: 'contrato-viejo', type: 25, proceso_id: null, created_at: '2026-04-21T19:40:59Z' },
        ];
        expect(visibles(lista)).toEqual([]);
      });

      it('reconoce la fila aunque la pantalla filtre una copia', () => {
        const esOtro = filtroOtroContrato(cursoDeDocumentos(ced), docs);
        expect(esOtro({ ...docs[2] })).toBeFalse();
        expect(esOtro({ ...docs[5] })).toBeTrue();
      });

      it('antecedente con versión nueva de un documento viejo: cuenta la fecha del archivo (uploaded_at)', () => {
        // El sync legacy guardó la reconsulta del 18-nov como versión del documento de febrero.
        const legacy = { id: 282870, type: 3, proceso_id: null, created_at: '2026-02-10T12:08:31Z', uploaded_at: '2026-11-18T19:14:58Z' };
        const v = visibles([...docs.filter(d => d.id !== 282870), legacy]);
        expect(v).toContain(282870);
        expect(v).withContext('con consulta propia ya no se rescata la del 17-nov').not.toContain(12630991);
        const tardia = { ...legacy, uploaded_at: '2026-11-28T20:00:00Z' };
        expect(esPosteriorALaFirma(tardia, cursoDeDocumentos(ced)))
          .withContext('versión subida después de la firma = consulta posterior').toBeTrue();
      });

      it('los documentos que no son antecedentes siguen con la fecha de creación', () => {
        const curso = cursoDeDocumentos(ced);
        const referencias = { id: 'ref', type: 16, proceso_id: null, created_at: '2026-11-10T10:00:00Z', uploaded_at: '2026-11-20T10:00:00Z' };
        expect(esDocumentoDeOtroContrato(referencias, curso)).toBeTrue();
      });

      it('sin firma no cambia nada: lo de antes del proceso queda fuera para volver a consultarlo', () => {
        const sinFirma = { ...ced, sello_firma: null };
        expect(visibles(docs, sinFirma)).toEqual([15767724, 15767722, 'contrato']);
      });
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

  // 23-nov-2026, CC 1118836926: firmó en la oficina y el correo seguía pendiente.
  describe('firmaDelContrato (cuenta la firma en la oficina)', () => {
    const pendiente = { estado: 'PENDIENTE', firmada_en: null };

    it('firmado en la oficina con el correo pendiente: firmado', () => {
      const f = firmaDelContrato({ ultima: pendiente,
        firmas_contrato: { firmados: 5, ultima_firma_en: '21/10/2026 15:52:16' } });
      expect(f).toEqual({ estado: 'FIRMADA', firmada_en: '21/10/2026 15:52:16' });
      expect(contratoFirmado(nuevo, f)).toBeTrue();
    });

    it('nada firmado para este contrato: queda la solicitud del correo', () => {
      expect(firmaDelContrato({ ultima: pendiente, firmas_contrato: { firmados: 0, ultima_firma_en: null } }))
        .toBe(pendiente);
    });

    it('ms-templates anterior (sin firmas_contrato) o sin estado: como antes', () => {
      expect(firmaDelContrato({ ultima: pendiente })).toBe(pendiente);
      expect(firmaDelContrato(null)).toBeNull();
      expect(firmaDelContrato({ ultima: null, firmas_contrato: null })).toBeNull();
    });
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
