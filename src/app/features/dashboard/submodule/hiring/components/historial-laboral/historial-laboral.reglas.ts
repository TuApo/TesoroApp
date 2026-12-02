/**
 * Historial laboral en dos vistas (28-nov-2026): VACANTES a las que aspiró la persona y CONTRATOS que
 * tuvo, más los bloqueos (vetos del «Reporte 901» y NO APLICA).
 *
 * Antes era una sola tabla con una fila por proceso y un único «Estado» con prioridad
 * (RETIRADO > CONTRATADO > 911…). Eso escondía cosas: el proceso 211 de la CC 1000459291 quedó NO APLICA
 * «MEDIDAS CORRECTIVAS» y en ese mismo proceso hubo un contrato que luego terminó; el historial solo
 * decía RETIRADO «TERMINACION DE CONTRATO». Un código reservado y dado de baja sin haber contratado
 * también salía RETIRADO. Y los vetos no se veían.
 *
 * Aquí el concepto de la evaluación (APLICA / NO APLICA / EN ESPERA) va en la vista de vacantes, sin
 * competir con el contrato, y el contrato va en su propia vista con su retiro.
 *
 * Funciones puras: las prueba `historial-laboral.reglas.spec.ts`.
 */
import { esContratoRealMini } from '../../pages/recruitment-pipeline/contrato.rules';

/** Datos de la vacante por proceso (`GET /gestion_contratacion/historial-laboral/vacantes`). */
export interface VacanteDeProceso {
  proceso_id: number;
  publicacion_id: number | null;
  nombre_evaluador: string | null;
  vacante_empresa: string | null;
  vacante_finca: string | null;
  vacante_cargo: string | null;
  vacante_temporal: string | null;
  vacante_publicada: string | null;
}

/** Un reporte de `GET /vetados/vetados/{cedula}` (la entidad tal cual, en snake_case). */
export interface VetoApi {
  id: number | string;
  sede?: string | null;
  categoria?: { id?: number; clasificacion?: string | null; descripcion?: string | null } | null;
  observacion?: string | null;
  centro_costo_carnet?: string | null;
  estado?: string | null;
  reportado_por?: string | null;
  autorizado_por?: string | null;
  fecha?: string | null;
  fecha_autorizacion?: string | null;
}

/** Un veto listo para pintar en la franja de bloqueos. */
export interface VetoVista {
  id: string;
  /** Dato de salud o personal: no se muestra el motivo (ver {@link esVetoReservado}). */
  reservado: boolean;
  categoria: string;
  /** «Bloqueo Definitivo» / «Bloqueo Temporal», de la categoría. */
  alcance: string | null;
  observacion: string | null;
  sede: string | null;
  fecha: string | null;
  estado: string;
  reportadoPor: string | null;
  autorizadoPor: string | null;
  /** Texto normalizado donde se buscan las fincas (observación + centro de costo del carné). */
  textoFincas: string;
}

export type ConceptoEvaluacion = 'APLICA' | 'NO APLICA' | 'EN ESPERA' | 'RECHAZADO' | '';

export interface FilaVacante {
  /** Id del proceso (ProcesoCandidato). */
  id: number;
  fecha_entrevista: string | null;
  oficina: string;
  empresa: string;
  finca: string;
  cargo: string;
  concepto: ConceptoEvaluacion;
  motivo_concepto: string;
  evaluador: string;
  prueba: string;
  fecha_prueba: string | null;
  motivo_prueba: string;
  examen: string;
  motivo_examen: string;
  resultado: string;
  /** «VETO» si algún veto nombra esta finca. */
  veto: string;
  veto_detalle: string;
  /** La fila de `/procesos/by-document-min` tal como llegó (para borrar el proceso). */
  _raw: any;
}

export interface FilaContrato {
  id: number;
  estado: 'VIGENTE' | 'TERMINADO';
  codigo_contrato: string;
  temporal: string;
  empresa: string;
  finca: string;
  centro_costo: string;
  labor: string;
  cargo: string;
  ingreso: string | null;
  retiro: string | null;
  /** Fecha de retiro dd/mm/aaaa, o «Sin fecha registrada» en un contrato terminado sin ella. */
  retiro_vista: string;
  motivo_retiro: string;
  contratado_por: string;
  /** El proceso de este contrato quedó NO APLICA (caso del proceso 211). */
  no_aplica: string;
  veto: string;
  veto_detalle: string;
}

export const SIN_FECHA_RETIRO = 'Sin fecha registrada';
export const SIN_MOTIVO_RETIRO = 'Sin motivo registrado';

/** Mayúsculas, sin tildes y sin signos: «Restricciòn de ingreso a  finca» → «RESTRICCION DE INGRESO A FINCA». */
export function normalizar(s: unknown): string {
  return String(s ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9Ñ]+/g, ' ')
    .trim();
}

function texto(v: unknown): string {
  const t = String(v ?? '').replace(/\s+/g, ' ').trim();
  return t;
}

function nulo(v: unknown): string | null {
  const t = texto(v);
  return t ? t : null;
}

/**
 * ¿El veto es por un dato de salud o personal? Esos no se pintan como bloqueo ni se muestra su motivo:
 * vetar a alguien por estar embarazada, por sus incapacidades o por tener un proceso con la ARL o la EPS
 * es discriminación (fuero de maternidad, estabilidad laboral reforzada). Se deja la constancia de que
 * existe un reporte reservado para que lo consulten con Gestión Humana.
 */
export function esVetoReservado(v: Pick<VetoApi, 'categoria' | 'observacion'>): boolean {
  const cat = normalizar(v?.categoria?.clasificacion);
  const obs = normalizar(v?.observacion);
  if (/\bINCAPACIDAD/.test(cat) || /\bASPECTOS PERSONALES\b/.test(cat)) return true;
  if (/\bARL\b/.test(cat) || /\bEPS\b/.test(cat)) return true;
  return /\bEMBARAZ|\bGESTANTE\b|\bLACTANCIA\b|\bINCAPACIDAD/.test(obs);
}

export function vetoVista(v: VetoApi): VetoVista {
  const reservado = esVetoReservado(v);
  const observacion = nulo(v?.observacion);
  const centro = nulo(v?.centro_costo_carnet);
  return {
    id: String(v?.id ?? ''),
    reservado,
    categoria: reservado ? 'Reporte reservado' : (nulo(v?.categoria?.clasificacion) ?? 'Sin categoría'),
    alcance: reservado ? null : (nulo(v?.categoria?.descripcion)?.replace(/^Bloque\b/i, 'Bloqueo') ?? null),
    observacion: reservado ? null : observacion,
    sede: nulo(v?.sede),
    fecha: nulo(v?.fecha),
    estado: nulo(v?.estado)?.toUpperCase() ?? 'REPORTADO',
    reportadoPor: nulo(v?.reportado_por),
    autorizadoPor: nulo(v?.autorizado_por),
    // Un reservado no marca fincas: no es un bloqueo.
    textoFincas: reservado ? '' : ` ${normalizar(observacion)} ${normalizar(centro)} `,
  };
}

/** Más recientes primero. */
export function vetosVista(lista: VetoApi[] | null | undefined): VetoVista[] {
  return (Array.isArray(lista) ? lista : [])
    .map(vetoVista)
    .sort((a, b) => String(b.fecha ?? '').localeCompare(String(a.fecha ?? '')));
}

/** Palabras de relleno en los nombres de finca/empresa: solas no identifican una finca. */
const GENERICAS = new Set([
  'FLORES', 'FLOR', 'FINCA', 'CULTIVO', 'CULTIVOS', 'POSCOSECHA', 'SAS', 'S', 'A', 'SA', 'CI', 'C', 'I', 'Y',
  'DE', 'DEL', 'LA', 'LAS', 'LOS', 'EL', 'THE', 'AND', 'GROUP', 'COLOMBIA', 'LTDA', 'CIA', 'FARMS', 'FARM',
]);

/**
 * ¿Algún veto nombra esta finca? Los reportes traen la finca en texto libre («BLOQ. SAGARO»,
 * «PERSONAL ENVIADO POR SAN CARLOS PARA NO VOLVER A CONTRATAR»): se busca el nombre de la finca
 * completo como palabras, o su parte propia (sin «FLORES», «DE», «S.A.»…) si tiene al menos 5 letras.
 * Mejor no marcar que marcar una finca equivocada: los nombres cortos o genéricos no cuentan.
 */
export function vetosDeFinca(finca: unknown, vetos: VetoVista[]): VetoVista[] {
  const f = normalizar(finca);
  if (!f || f.length < 4) return [];
  const propia = f.split(' ').filter(p => !GENERICAS.has(p)).join(' ');
  // Una «finca» hecha solo de palabras genéricas («FLORES») no identifica nada.
  if (!propia) return [];
  const claves = [f];
  if (propia && propia !== f && propia.replace(/ /g, '').length >= 5) claves.push(propia);
  return vetos.filter(v => !v.reservado && v.textoFincas.trim()
    && claves.some(k => v.textoFincas.includes(` ${k} `)));
}

function resumenVetos(vs: VetoVista[]): string {
  return vs.map(v => [v.categoria, v.observacion].filter(Boolean).join(': ')).join(' · ');
}

/** Concepto de la evaluación del proceso, sin mezclarlo con el contrato. */
export function conceptoDe(row: any): ConceptoEvaluacion {
  const apl = String(row?.aplica_o_no_aplica ?? '').toUpperCase().replace(/\s+/g, '_');
  if (apl === 'NO_APLICA') return 'NO APLICA';
  if (apl === 'EN_ESPERA') return 'EN ESPERA';
  if (row?.rechazado === true) return 'RECHAZADO';
  if (apl === 'APLICA') return 'APLICA';
  return '';
}

/**
 * ¿Este proceso llegó a contrato? Contrato real según la regla del pipeline ({@link esContratoRealMini}),
 * o uno dado de baja que sí se contrató: la baja apaga `contratado` pero deja `contratado_at`. Un código
 * reservado que se dio de baja sin contratar NO es contrato.
 */
export function fueContratado(row: any): boolean {
  if (esContratoRealMini(row)) return true;
  return row?.contrato_activo === false && !!row?.contratado_at;
}

/** «2026-07-28» (o un instante ISO) → «28/07/2026». */
export function fechaCorta(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso ?? '');
}

/** Fecha con la que se ordenan los contratos: ingreso, o cuándo se pulsó Contratar. */
function fechaContrato(row: any): string {
  return String(row?.contrato_fecha_ingreso || row?.ingreso_at || row?.contratado_at || '').slice(0, 10);
}

/**
 * Id del contrato vigente: SOLO hay uno, el contrato real y activo con el ingreso más reciente. Los demás
 * contratos activos son anteriores: el sistema viejo los trajo activos y sin fecha de retiro (la
 * CC 1000459291 tiene cuatro de 2023-2024, todos con la misma fecha de creación, así que el orden de
 * llegada no dice cuál es el último). A igual fecha gana el que llega primero (el más reciente).
 */
export function idContratoVigente(rows: any[]): number | null {
  let mejor: any = null;
  for (const x of rows) {
    if (x?.contrato_activo === false || !esContratoRealMini(x)) continue;
    if (!mejor || fechaContrato(x) > fechaContrato(mejor)) mejor = x;
  }
  return mejor ? Number(mejor.id) : null;
}

function resultadoPrueba(row: any): { valor: string; motivo: string; fecha: string | null } {
  if (row?.no_paso_prueba_tecnica === true) {
    return { valor: 'NO PASÓ', motivo: texto(row?.motivo_no_paso_prueba_tecnica), fecha: row?.no_paso_prueba_tecnica_at ?? null };
  }
  if (row?.no_se_presento_prueba_tecnica === true) {
    return { valor: 'NO SE PRESENTÓ', motivo: texto(row?.motivo_no_se_presento_prueba_tecnica), fecha: row?.no_se_presento_prueba_tecnica_at ?? null };
  }
  if (row?.paso_prueba_tecnica === true) return { valor: 'PASÓ', motivo: '', fecha: row?.paso_prueba_tecnica_at ?? null };
  if (row?.prueba_tecnica === true) return { valor: 'PENDIENTE', motivo: '', fecha: row?.vacante_fecha_prueba ?? null };
  return { valor: '', motivo: '', fecha: null };
}

function resultadoExamen(row: any): { valor: string; motivo: string } {
  if (row?.no_paso_examen_medico === true) return { valor: 'NO PASÓ', motivo: texto(row?.motivo_no_paso_examen_medico) };
  if (row?.no_se_presento_examen_medico === true) return { valor: 'NO SE PRESENTÓ', motivo: texto(row?.motivo_no_se_presento_examen_medico) };
  if (row?.paso_examen_medico === true) return { valor: 'PASÓ', motivo: '' };
  return { valor: '', motivo: '' };
}

/** Hasta dónde llegó el proceso. */
export function resultadoProceso(row: any, vigenteId: number | null): string {
  if (fueContratado(row)) return Number(row?.id) === vigenteId ? 'CONTRATADO' : 'CONTRATO TERMINADO';
  const c = conceptoDe(row);
  if (c === 'NO APLICA' || c === 'RECHAZADO') return 'NO APLICA';
  if (row?.no_paso_examen_medico === true) return 'NO PASÓ EXAMEN';
  if (row?.no_paso_prueba_tecnica === true) return 'NO PASÓ PRUEBA';
  if (row?.no_se_presento_prueba_tecnica === true) return 'NO SE PRESENTÓ';
  if (row?.paso_prueba_tecnica === true) return 'PASÓ PRUEBA';
  if (row?.prueba_tecnica === true) return 'PRUEBA TÉCNICA';
  if (c === 'EN ESPERA') return 'ESPERA VACANTE';
  if (c === 'APLICA') return 'EN PROGRESO';
  return '';
}

function porId(vacantes: VacanteDeProceso[] | null | undefined): Map<number, VacanteDeProceso> {
  const m = new Map<number, VacanteDeProceso>();
  for (const v of Array.isArray(vacantes) ? vacantes : []) {
    if (v && v.proceso_id != null) m.set(Number(v.proceso_id), v);
  }
  return m;
}

/** Una fila por proceso: la vacante, cómo se evaluó y hasta dónde llegó. */
export function filasVacantes(rows: any[], vacantes: VacanteDeProceso[] | null | undefined, vetos: VetoVista[]): FilaVacante[] {
  const lista = Array.isArray(rows) ? rows : [];
  const vig = idContratoVigente(lista);
  const vac = porId(vacantes);
  return lista.map(row => {
    const v = vac.get(Number(row?.id));
    const concepto = conceptoDe(row);
    const motivoConcepto = concepto === 'NO APLICA' || concepto === 'RECHAZADO'
      ? texto(row?.motivo_no_aplica || row?.detalle)
      : concepto === 'EN ESPERA' ? texto(row?.motivo_espera) : '';
    const prueba = resultadoPrueba(row);
    const examen = resultadoExamen(row);
    // La vacante manda; si el proceso no tiene vacante (los traídos del sistema viejo), el contrato.
    const finca = texto(v?.vacante_finca) || texto(row?.finca);
    const vf = vetosDeFinca(finca, vetos);
    return {
      id: Number(row?.id),
      fecha_entrevista: row?.entrevistado_at || row?.entrevista_created_at || null,
      oficina: texto(row?.oficina),
      empresa: texto(v?.vacante_empresa) || texto(row?.empresa_usuaria_solicita),
      finca,
      cargo: texto(v?.vacante_cargo) || texto(row?.cargo),
      concepto,
      motivo_concepto: motivoConcepto,
      evaluador: texto(v?.nombre_evaluador),
      prueba: prueba.valor,
      fecha_prueba: prueba.fecha,
      motivo_prueba: prueba.motivo,
      examen: examen.valor,
      motivo_examen: examen.motivo,
      resultado: resultadoProceso(row, vig),
      veto: vf.length ? 'VETO' : '',
      veto_detalle: resumenVetos(vf),
      _raw: row,
    };
  });
}

/** Una fila por contrato que de verdad existió, con su retiro; el ingreso más reciente primero. */
export function filasContratos(rows: any[], vetos: VetoVista[]): FilaContrato[] {
  const lista = Array.isArray(rows) ? rows : [];
  const vig = idContratoVigente(lista);
  const contratos = lista.filter(fueContratado)
    .map((row, i) => ({ row, i }))
    .sort((a, b) => fechaContrato(b.row).localeCompare(fechaContrato(a.row)) || a.i - b.i)
    .map(x => x.row);
  return contratos.map(row => {
    const vigente = Number(row?.id) === vig;
    const retiro = vigente ? null : nulo(row?.fecha_retiro);
    const finca = texto(row?.finca);
    const vf = vetosDeFinca(finca, vetos);
    return {
      id: Number(row?.id),
      estado: vigente ? 'VIGENTE' : 'TERMINADO',
      codigo_contrato: texto(row?.codigo_contrato),
      temporal: texto(row?.temporal),
      empresa: texto(row?.empresa_usuaria_solicita),
      finca,
      centro_costo: texto(row?.centro_costo),
      labor: texto(row?.labor),
      cargo: texto(row?.cargo),
      ingreso: row?.contrato_fecha_ingreso || row?.ingreso_at || null,
      retiro,
      // Los contratos del sistema viejo llegaron sin fecha ni motivo de retiro: se dice, no se deja en blanco.
      retiro_vista: vigente ? '' : (retiro ? fechaCorta(retiro) : SIN_FECHA_RETIRO),
      motivo_retiro: vigente ? '' : (texto(row?.motivo_retiro) || SIN_MOTIVO_RETIRO),
      contratado_por: texto(row?.usuario_contrata),
      no_aplica: conceptoDe(row) === 'NO APLICA' ? texto(row?.motivo_no_aplica || row?.detalle) || 'NO APLICA' : '',
      veto: vf.length ? 'VETO' : '',
      veto_detalle: resumenVetos(vf),
    };
  });
}

/** Cuántos vetos cuentan como bloqueo (los reservados no). */
export function vetosQueBloquean(vetos: VetoVista[]): VetoVista[] {
  return vetos.filter(v => !v.reservado);
}
