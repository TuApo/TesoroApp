/**
 * Vinculacion de una incapacidad YA REGISTRADA frente a lo que contratacion tiene HOY (casos de
 * Salud del 20-nov-2026, CC 1007702087: la tarjeta «Vinculacion» mostraba el contrato del
 * 04/12/2025 guardado al registrar, sin decir que habia algo mas reciente).
 *
 * La incapacidad guarda una FOTO de la vinculacion del dia en que se registro (empresa, centro de
 * costo, temporal, contrato, cargo, ingreso, EPS, AFP): esta utilidad la compara con el autollenado
 * de `GET /contratacion/datosIncapacidadContratacion` y arma el PUT que reemplaza SOLO esos campos.
 *
 * Lo que NO toca a proposito:
 *  - `oficina`: en la incapacidad es la sede donde se RECIBIO (obligatoria, de ella sale la sigla del
 *    codigo de cartera), no un dato del contrato;
 *  - `arl`: siempre ARL SURA (definicion de la funcional), contratacion no la tiene;
 *  - un campo que contratacion trae VACIO nunca borra lo guardado.
 */
import {
  BloqueContratacionVigente,
  CrearIncapacidadV2Request,
  DatosContratacionResponse,
  EstadoDocumento,
  IncapacidadV2,
  TipoIncapacidad,
  etiquetaTemporal,
} from '../models/incapacidad-v2.model';
import { cargoDeContratacion } from '../pages/registro-incapacidad/registro-incapacidad.component';
import { aIsoCortoFlexible, parsearFechaFlexible } from './fechas';

/** Campos de la vinculacion que se pueden reemplazar con los de contratacion. */
export type CampoVinculacion =
  | 'empresa'
  | 'centroCosto'
  | 'temporal'
  | 'numeroContrato'
  | 'cargo'
  | 'fechaIngreso'
  | 'eps'
  | 'afp';

export const ETIQUETA_CAMPO_VINCULACION: Readonly<Record<CampoVinculacion, string>> = {
  empresa: 'Empresa',
  centroCosto: 'Centro de costo',
  temporal: 'Temporal',
  numeroContrato: 'Número de contrato',
  cargo: 'Cargo',
  fechaIngreso: 'Fecha de ingreso',
  eps: 'EPS',
  afp: 'Fondo de pensión (AFP)',
};

const ORDEN: readonly CampoVinculacion[] = [
  'empresa',
  'centroCosto',
  'temporal',
  'numeroContrato',
  'cargo',
  'fechaIngreso',
  'eps',
  'afp',
];

/** Un campo en que lo guardado y contratacion no coinciden. Fechas en yyyy-MM-dd. */
export interface DiferenciaVinculacion {
  campo: CampoVinculacion;
  etiqueta: string;
  guardado: string;
  contratacion: string;
}

function texto(valor: unknown): string {
  return (valor ?? '').toString().trim();
}

function primero(...valores: unknown[]): string {
  for (const v of valores) {
    const t = texto(v);
    if (t) return t;
  }
  return '';
}

/** Mayusculas sin tildes, con los puntos fuera y un solo espacio: "S.A.S  C.I" = "SAS CI". */
function palabras(valor: string): string {
  return valor
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/\./g, '')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

/**
 * Para COMPARAR (nunca para mostrar): solo letras y digitos. Contratacion trae la misma empresa con
 * y sin espacios ("APOYOLABORALTSSAS900814587-1…" y "APOYO LABORAL TS S.A.S 900.814.587-1…").
 */
function comparable(valor: string): string {
  return palabras(valor).replace(/ /g, '');
}

/**
 * Nucleo de la EPS sin sufijos juridicos: "FAMISANAR EPS" y "FAMISANAR" son la misma (espejo del
 * `nucleoEps` del registro y del `nucleo()` de RadicacionNombresService en ms-hr).
 */
function nucleoEps(valor: string): string {
  return palabras(valor)
    .replace(/\b(EPS ?S|EPS|ESS|SAS?|LTDA)\b/g, ' ')
    .replace(/\s+/g, '');
}

function iguales(campo: CampoVinculacion, a: string, b: string): boolean {
  if (campo === 'fechaIngreso') return aIsoCortoFlexible(a) === aIsoCortoFlexible(b);
  if (campo === 'eps') return nucleoEps(a) === nucleoEps(b);
  return comparable(a) === comparable(b);
}

/**
 * La vinculacion que trae contratacion HOY, con las mismas reglas del autollenado del registro
 * (`aplicarDatosContratacion`): centro de costo del contrato y luego el del carnet, temporal como
 * etiqueta, cargo sin la basura de tipo de proceso, AFP de `afp.afp` (nunca `afc`). Vacio = no lo trae.
 */
export function vinculacionDeContratacion(
  datos: DatosContratacionResponse | null | undefined,
): Record<CampoVinculacion, string> {
  const c = contratoVigente(datos);
  const a = datos?.afp ?? {};
  return {
    empresa: texto(c.empresaUsuaraYCCentrodeCosto),
    centroCosto: primero(c.centro_de_costos, c.centro_costo_carnet),
    temporal: etiquetaTemporal(texto(c.temporal)),
    numeroContrato: texto(c.codigo_contrato),
    cargo: cargoDeContratacion(c.cargo),
    fechaIngreso: aIsoCortoFlexible(primero(c.fechaIngreso, c.fecha_contratacion)),
    eps: primero(c.nombre_eps_afiliada, a.eps),
    afp: primero(a.afp, c.nombre_afp),
  };
}

/**
 * El contrato a usar (reunion de Salud del 20-nov-2026): con `fuente_contrato = 'NOMINA'` el del
 * ingreso de nomina (`contratacion_vigente`), si no el de contratacion de siempre.
 */
export function contratoVigente(
  datos: DatosContratacionResponse | null | undefined,
): BloqueContratacionVigente {
  if (datos?.fuente_contrato === 'NOMINA' && datos.contratacion_vigente) return datos.contratacion_vigente;
  return datos?.contratacion ?? {};
}

/** `true` si el contrato del autollenado salio de nomina. */
export function contratoDeNomina(datos: DatosContratacionResponse | null | undefined): boolean {
  return datos?.fuente_contrato === 'NOMINA' && !!datos.contratacion_vigente;
}

/** La vinculacion guardada en la incapacidad (fechas en yyyy-MM-dd). */
export function vinculacionGuardada(inc: IncapacidadV2 | null | undefined): Record<CampoVinculacion, string> {
  return {
    empresa: texto(inc?.empresa),
    centroCosto: texto(inc?.centroCosto),
    temporal: texto(inc?.temporal),
    numeroContrato: texto(inc?.numeroContrato),
    cargo: texto(inc?.cargo),
    fechaIngreso: aIsoCortoFlexible(inc?.fechaIngreso),
    eps: texto(inc?.eps),
    afp: texto(inc?.afp),
  };
}

/**
 * Los campos en que contratacion trae un valor DISTINTO al guardado. Un campo que contratacion trae
 * vacio no cuenta (nunca se propone borrar lo guardado).
 */
export function diferenciasVinculacion(
  inc: IncapacidadV2 | null | undefined,
  datos: DatosContratacionResponse | null | undefined,
): DiferenciaVinculacion[] {
  if (!inc || !datos) return [];
  const nueva = vinculacionDeContratacion(datos);
  const guardada = vinculacionGuardada(inc);
  const salida: DiferenciaVinculacion[] = [];
  for (const campo of ORDEN) {
    const deContratacion = nueva[campo];
    if (!deContratacion) continue;
    if (iguales(campo, guardada[campo], deContratacion)) continue;
    salida.push({
      campo,
      etiqueta: ETIQUETA_CAMPO_VINCULACION[campo],
      guardado: guardada[campo],
      contratacion: deContratacion,
    });
  }
  return salida;
}

/**
 * `true` si contratacion tiene OTRO contrato (codigo distinto) o una fecha de ingreso distinta a la
 * guardada: es lo que justifica el aviso de la tarjeta «Vinculacion».
 */
export function contratoDistinto(diferencias: readonly DiferenciaVinculacion[]): boolean {
  return diferencias.some((d) => d.campo === 'numeroContrato' || d.campo === 'fechaIngreso');
}

/** `true` si la fecha de ingreso de contratacion es POSTERIOR a la guardada (contrato mas reciente). */
export function ingresoMasReciente(diferencias: readonly DiferenciaVinculacion[]): boolean {
  const d = diferencias.find((x) => x.campo === 'fechaIngreso');
  if (!d) return false;
  const guardada = parsearFechaFlexible(d.guardado);
  const nueva = parsearFechaFlexible(d.contratacion);
  return !!nueva && (!guardada || nueva.getTime() > guardada.getTime());
}

/**
 * El PUT completo (`PUT /Incapacidades/v2/{id}` reemplaza TODOS los campos) a partir de la
 * incapacidad tal como esta en el servidor, cambiando SOLO los campos de vinculacion de
 * `diferencias`. Todo lo demas viaja tal cual se leyo: nombres, contacto, periodo, diagnostico,
 * estado del documento, observaciones, oficina y quien la recibio (no se reasigna al usuario que
 * actualiza). Los soportes los fija el servidor con las filas reales.
 *
 * @returns null si a la incapacidad le falta algo que el PUT exige (no se arriesga un 400 ni un
 *          dato inventado).
 */
export function peticionActualizarVinculacion(
  inc: IncapacidadV2,
  diferencias: readonly DiferenciaVinculacion[],
  actor: { nombre?: string | null; rol?: string | null },
): CrearIncapacidadV2Request | null {
  const fechaInicio = aIsoCortoFlexible(inc.fechaInicio);
  const fechaFin = aIsoCortoFlexible(inc.fechaFin);
  if (!texto(inc.cedula) || !texto(inc.oficina) || !inc.tipoIncapacidad || !fechaInicio || !fechaFin) {
    return null;
  }
  const v = vinculacionGuardada(inc);
  for (const d of diferencias) v[d.campo] = d.contratacion;
  const fechaIngreso = aIsoCortoFlexible(v.fechaIngreso);
  if (!fechaIngreso) return null;

  return {
    cedula: texto(inc.cedula),
    tipoDocumento: texto(inc.tipoDocumento),
    primerApellido: texto(inc.primerApellido),
    segundoApellido: texto(inc.segundoApellido),
    primerNombre: texto(inc.primerNombre),
    segundoNombre: texto(inc.segundoNombre),
    fechaIngreso,
    fechaNacimiento: aIsoCortoFlexible(inc.fechaNacimiento) || null,
    edad: inc.edad ?? null,
    sexo: texto(inc.sexo),
    celular: texto(inc.celular),
    correo: texto(inc.correo),
    empresa: v.empresa,
    centroCosto: v.centroCosto,
    temporal: v.temporal,
    numeroContrato: v.numeroContrato,
    cargo: v.cargo || null,
    eps: v.eps,
    afp: v.afp,
    arl: texto(inc.arl),

    tipoIncapacidad: inc.tipoIncapacidad as TipoIncapacidad,
    fechaInicio,
    fechaFin,
    codigoDiagnostico: texto(inc.codigoDiagnostico),
    descripcionDiagnostico: texto(inc.descripcionDiagnostico),
    numeroIncapacidad: texto(inc.numeroIncapacidad),
    nitIps: texto(inc.nitIps),
    ipsNombre: texto(inc.ipsNombre),

    estadoDocumento: (inc.estadoDocumento ?? 'OK') as EstadoDocumento,
    transcrita: inc.transcrita ?? null,
    soportesCargados: (inc.soportesCargados ?? []) as CrearIncapacidadV2Request['soportesCargados'],
    observaciones: texto(inc.observaciones),

    oficina: texto(inc.oficina),
    recibidoPor: texto(inc.recibidoPor),
    recibidoPorId: texto(inc.recibidoPorId) || undefined,
    actor: texto(actor.nombre) || undefined,
    actorRol: texto(actor.rol) || undefined,
  };
}
