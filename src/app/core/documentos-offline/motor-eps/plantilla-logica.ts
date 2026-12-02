import { CampoEps, CampoRender, DatosEps, DiagnosticoEps, PlantillaEps, TemporalEps } from './modelo';

/**
 * Port de la parte sin PDF de `PlantillaEpsService` (ms-hr): elegir plantilla y formatear
 * valores. Mismo orden de reglas y mismos códigos de diagnóstico: si el servidor cambia,
 * esto debe cambiar en el mismo PR (las pruebas de oro lo delatan).
 *
 * No se porta: firma generada por tipografía (depende del servidor, plan §6) ni el motor
 * HTML/flying-saucer; una plantilla solo HTML da `PLANTILLA_SOLO_HTML` sin red.
 */

/**
 * Semilla de `afiliacion_eps_alias` (V69 y V70), para cuando aún no se ha bajado `eps-alias`.
 */
export const ALIAS_EPS_V69: Record<string, string> = {
  NNUEVAEPS: 'NUEVAEPS', NUEVAEPSSA: 'NUEVAEPS', PIJAOSSALUD: 'PIJAOS', PIJAOSSALUDEPSI: 'PIJAOS',
  FAMILIARDECOLOMBIA: 'FAMILIARCOLOMBIA', COMFAMILIARHUILA: 'COMFAMILIAR', MUTUALSEREPS: 'MUTUALSER',
  CAJACOPIEPS: 'CAJACOPI', CAPITALSALUDEPSS: 'CAPITALSALUD', COOSALUDEPS: 'COOSALUD', COOSALUDEPSSA: 'COOSALUD',
  EMSSANAREPS: 'EMSSANAR', EMSSANARESS: 'EMSSANAR', SAVIASALUDEPS: 'SAVIASALUD', CONVIDAEPS: 'CONVIDA',
  CAPRESOCAEPS: 'CAPRESOCA', COMPENSAREPS: 'COMPENSAR', COMFASUCREEPS: 'COMFASUCRE', COMFAGUAJIRAEPS: 'COMFAGUAJIRA',
  // V70
  PROTEGER: 'CAJACOPI',
  PROTEGEREPS: 'CAJACOPI',
  PROTEGEREPSSAS: 'CAJACOPI',
  PROGEREPS: 'CAJACOPI',
  EPSSURA: 'SURA',
  SURAMERICANA: 'SURA',
  EPSSURAMERICANA: 'SURA',
  EPSSANITAS: 'SANITAS',
  EPSFAMISANAR: 'FAMISANAR',
  SALUDTOTALEPS: 'SALUDTOTAL',
  SALUDTOTALEPSS: 'SALUDTOTAL',
  ASMETSALUDEPS: 'ASMETSALUD',
  AICEPSI: 'AIC',
  COMFENALCO: 'COMFENALCOVALLE',
};

export function compactar(s: string | null | undefined): string {
  if (s == null) return '';
  return s.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function canonizarEps(eps: string | null | undefined, alias: Record<string, string> = ALIAS_EPS_V69): string | null {
  const c = compactar(eps);
  if (!c || !/[A-Z]/.test(c) || c.startsWith('NO')) return null;
  return alias[c] ? compactar(alias[c]) : c;
}

export function normalizarSexo(sexo: string | null | undefined): 'M' | 'F' | null {
  if (sexo == null) return null;
  const s = sexo.trim().toUpperCase();
  if (s === 'M' || s.startsWith('MASC') || s === 'HOMBRE') return 'M';
  if (s === 'F' || s.startsWith('FEM') || s === 'MUJER') return 'F';
  return null;
}

/**
 * Fila de `v_afiliacion_contratos` (conjunto `casos-eps`) al mapa de `buildDatosMap`. Las columnas se
 * llaman igual que las claves; lo que cambia es el tipo: nulos a vacío, fechas a AAAA-MM-DD (el
 * servidor formatea con `LocalDate`) y el resto a texto. Sin fila, o `{sin_fila:true}`, null.
 */
export function filaEpsADatos(fila: Record<string, unknown> | null | undefined): DatosEps | null {
  if (!fila || fila['sin_fila']) return null;
  const out: DatosEps = {};
  for (const [k, v] of Object.entries(fila)) {
    if (k.startsWith('_') || k === 'id') continue;
    const t = v == null ? '' : String(v);
    out[k] = /^fecha_/.test(k) ? (/^\d{4}-\d{2}-\d{2}/.exec(t)?.[0] ?? t) : t;
  }
  return out;
}

/** Alias vivos del conjunto `eps-alias`. Reemplazo completo; sin descargar, la semilla. */
export function aliasDeConjunto(fila: { aliases?: { alias: string; eps_key: string }[] } | null | undefined): Record<string, string> {
  if (!fila?.aliases?.length) return ALIAS_EPS_V69;
  return Object.fromEntries(fila.aliases.map((a) => [a.alias, a.eps_key]));
}

const blanco = (s: string | null | undefined) => s == null || s.trim() === '';
const vacio = (s: string | null | undefined) => blanco(s) || s!.trim() === '-';

export function resolverTemporalCampo(t: TemporalEps | null | undefined, campo: string | null | undefined): string {
  if (!t || !campo) return '';
  switch (campo) {
    case 'nombre_display': return t.nombreDisplay ?? '';
    case 'nit': return t.nit ?? '';
    case 'direccion': return t.direccion ?? '';
    case 'email': return t.email ?? '';
    case 'firma_imagen': return t.firmaImagen ?? '';
    case 'sello_imagen': return t.selloImagen ?? '';
    default: return '';
  }
}

/** CONCAT(a, "sep", b) · UPPER(a) · LOWER(a) · a. Sin distinguir mayúsculas en el nombre. */
export function evaluarFormula(formula: string | null | undefined, datos: DatosEps): string {
  if (blanco(formula)) return '';
  const f = formula!.trim();
  const dato = (k: string) => datos[k] ?? '';
  const m = f.toUpperCase();
  if (m.startsWith('CONCAT(') && f.endsWith(')')) {
    return f.substring(7, f.length - 1).split(',').map((parte) => {
      const p = parte.trim();
      return p.length >= 2 && p.startsWith('"') && p.endsWith('"') ? p.substring(1, p.length - 1) : dato(p);
    }).join('');
  }
  if (m.startsWith('UPPER(') && f.endsWith(')')) return dato(f.substring(6, f.length - 1).trim()).toUpperCase();
  if (m.startsWith('LOWER(') && f.endsWith(')')) return dato(f.substring(6, f.length - 1).trim()).toLowerCase();
  return dato(f);
}

export function resolverValor(c: CampoEps, datos: DatosEps, t: TemporalEps | null | undefined): string {
  switch (c.fuente) {
    case 'CONTRATACION': return datos[c.campoFuente ?? ''] ?? '';
    case 'TEMPORAL_CONFIG': return resolverTemporalCampo(t, c.fuenteConfigCampo);
    case 'LITERAL': return c.valorLiteral ?? '';
    case 'CALCULADO': return evaluarFormula(c.formula, datos);
    default: return '';
  }
}

/** `LocalDate.parse` + `DateTimeFormatter.ofPattern`, solo los patrones numéricos que usan los formatos. */
export function formatearFecha(valor: string, formato?: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(valor);
  if (!m) return valor;
  const fecha = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (fecha.getUTCMonth() !== +m[2] - 1 || fecha.getUTCDate() !== +m[3]) return valor;
  return (formato ?? 'dd/MM/yyyy').replace(/yyyy|yy|MM|M|dd|d/g, (t) => {
    switch (t) {
      case 'yyyy': return m[1];
      case 'yy': return m[1].slice(2);
      case 'MM': return m[2];
      case 'M': return String(+m[2]);
      case 'dd': return m[3];
      default: return String(+m[3]);
    }
  });
}

export function formatearNumero(valor: string): string {
  const n = Number(valor.replace(/[,.]/g, ''));
  if (!Number.isFinite(n)) return valor;
  return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** MARCA pinta X solo si cumple la condición; las fechas en casillas van sin separadores. */
export function renderizarCanvas(c: CampoEps, valor: string): string {
  const tipo = c.tipoRender ?? 'TEXTO';
  if (tipo === 'MARCA') {
    if (blanco(valor) || c.condicion == null) return '';
    const v = c.campoFuente === 'sexo' ? (normalizarSexo(valor) ?? '') : valor.trim();
    return v.toLowerCase() === c.condicion.trim().toLowerCase() ? 'X' : '';
  }
  let formato = c.formato;
  if (tipo === 'FECHA' && formato == null && c.pasoCasilla != null) formato = 'ddMMyyyy';
  if (blanco(valor)) return '';
  switch (tipo) {
    case 'IMAGEN': return '';
    case 'FECHA': return formatearFecha(valor, formato);
    case 'NUMERO': return formatearNumero(valor);
    case 'BOOL': return valor.toLowerCase() === 'true' || valor === '1' ? 'Sí' : 'No';
    default: return valor;
  }
}

export interface EntradaResolver {
  procesoId: number | null;
  datos: DatosEps | null;
  plantillas: PlantillaEps[];
  /** Plantillas con páginas descargadas: sin ellas no hay canvas. */
  conPaginas: (plantillaId: number) => boolean;
  alias?: Record<string, string>;
  tieneFirma?: boolean;
  tieneHuella?: boolean;
}

export interface Resolucion { diag: DiagnosticoEps; plantilla: PlantillaEps | null }

const NOMBRE_TEMPORAL: Record<string, string> = { APOYO_LABORAL: 'Apoyo Laboral', TU_ALIANZA: 'Tu Alianza' };
const nombreTemporal = (k: string | null) => (k == null ? 'todas las temporales' : NOMBRE_TEMPORAL[k] ?? k);

/** Port de `PlantillaEpsService.resolver`: los mismos filtros en el mismo orden. */
export function resolverPlantilla(e: EntradaResolver): Resolucion {
  const d = e.datos;
  const base = (): DiagnosticoEps => ({
    procesoId: e.procesoId, cedula: d?.['cedula'] ?? null, nombre: d?.['nombre_completo'] ?? null,
    eps: (d?.['eps'] ?? '').trim() || null, epsKey: null, temporal: d?.['empresa'] || null,
    sexo: normalizarSexo(d?.['sexo']), puedeGenerar: false, codigo: null, motivo: null,
    plantillaId: null, plantillaNombre: null, avisos: [],
  });
  const no = (codigo: string, motivo: string, plantilla: PlantillaEps | null = null, epsKey: string | null = null): Resolucion => ({
    diag: { ...base(), epsKey, codigo, motivo, plantillaId: plantilla?.id ?? null, plantillaNombre: plantilla?.nombrePlantilla ?? null },
    plantilla,
  });
  if (!d) return no('PROCESO_NO_ENCONTRADO', `No hay datos de este proceso (${e.procesoId}) en el equipo: descárgalo con red.`);

  const epsTexto = (d['eps'] ?? '').trim();
  const temporal = d['empresa'] || null;
  const sexo = normalizarSexo(d['sexo']);
  const epsKey = canonizarEps(epsTexto, e.alias);
  if (!epsKey) {
    const visto = epsTexto ? `«${epsTexto}»` : 'vacía';
    return no('SIN_EPS', `El contrato no tiene una EPS válida (EPS ${visto}). Corrígela en contratación.`);
  }

  const deLaEps = e.plantillas.filter((p) => compactar(p.epsKey) === epsKey);
  if (!deLaEps.length) {
    const hay = [...new Set(e.plantillas.filter((p) => p.activa).map((p) => p.epsNombre))].sort().join(', ') || 'ninguna';
    return no('EPS_SIN_PLANTILLA', `No hay plantilla cargada para la EPS «${epsTexto}». EPS con plantilla: ${hay}.`, null, epsKey);
  }
  const activas = deLaEps.filter((p) => p.activa);
  if (!activas.length) {
    const porque = blanco(deLaEps[0].notas) ? '' : ` Motivo: ${deLaEps[0].notas}`;
    return no('PLANTILLA_INACTIVA', `La plantilla de ${deLaEps[0].epsNombre} está desactivada.${porque}`, null, epsKey);
  }
  const porTemporal = activas.filter((p) => p.temporalKey == null || p.temporalKey === temporal);
  if (!porTemporal.length) {
    const hay = [...new Set(activas.map((p) => nombreTemporal(p.temporalKey)))].sort().join(', ');
    if (blanco(temporal)) {
      return no('SIN_TEMPORAL', `El contrato no tiene temporal (Apoyo Laboral / Tu Alianza) y la plantilla de ${activas[0].epsNombre} es por temporal (${hay}).`, null, epsKey);
    }
    return no('TEMPORAL_SIN_PLANTILLA', `La EPS ${activas[0].epsNombre} solo tiene plantilla para ${hay}; falta la de ${nombreTemporal(temporal)}.`, null, epsKey);
  }
  const candidatas = porTemporal
    .filter((p) => p.sexo == null || p.sexo === sexo)
    .sort((a, b) =>
      (a.temporalKey === temporal && temporal != null ? 0 : 1) - (b.temporalKey === temporal && temporal != null ? 0 : 1)
      || (a.sexo != null ? 0 : 1) - (b.sexo != null ? 0 : 1)
      || b.id - a.id);
  if (!candidatas.length) {
    return no('SEXO_SIN_PLANTILLA', `La plantilla de ${porTemporal[0].epsNombre} es solo para sexo ${porTemporal[0].sexo} y el trabajador tiene sexo ${sexo ?? `sin registrar («${d['sexo'] ?? ''}»)`}.`, null, epsKey);
  }
  const plantilla = candidatas[0];
  if (!e.conPaginas(plantilla.id)) {
    return plantilla.tieneHtml
      ? no('PLANTILLA_SOLO_HTML', `«${plantilla.nombrePlantilla}» solo existe en HTML y ese motor requiere el servidor: queda pendiente hasta tener red.`, plantilla, epsKey)
      : no('PLANTILLA_SIN_FORMULARIO', `La plantilla «${plantilla.nombrePlantilla}» existe pero sus páginas no están en este equipo. Usa «Preparar el día» con red.`, plantilla, epsKey);
  }
  const faltan = [
    vacio(d['cedula']) && 'número de documento',
    vacio(d['primer_nombre']) && 'primer nombre',
    vacio(d['primer_apellido']) && 'primer apellido',
  ].filter(Boolean) as string[];
  if (faltan.length) return no('DATOS_INCOMPLETOS', `Faltan datos obligatorios del trabajador: ${faltan.join(', ')}.`, plantilla, epsKey);

  const avisos: string[] = [];
  const bio = plantilla.campos.filter((c) => c.activo !== false && c.fuente === 'BIOMETRIA');
  if (bio.some((c) => c.tipoRender !== 'HUELLA') && !e.tieneFirma) {
    // La firma por autorización la genera el servidor (§6): sin red el recuadro va en blanco.
    avisos.push('Sin firma capturada: el recuadro sale en blanco para firmar a mano. La firma generada no está disponible sin red.');
  }
  if (bio.some((c) => c.tipoRender === 'HUELLA') && !e.tieneHuella) avisos.push('Sin huella capturada: el recuadro de huella sale en blanco.');
  if (!sexo) avisos.push(`Sexo sin registrar («${d['sexo'] ?? ''}»): las casillas F/M quedan sin marcar.`);
  return {
    diag: { ...base(), epsKey, puedeGenerar: true, plantillaId: plantilla.id, plantillaNombre: plantilla.nombrePlantilla, avisos },
    plantilla,
  };
}

/** Los campos activos con su valor, como `PlantillaEpsService.generar`. Los vacíos se omiten. */
export function camposARender(
  p: PlantillaEps, datos: DatosEps, temporal: TemporalEps | null | undefined,
  bio: { firma?: Uint8Array | null; huella?: Uint8Array | null },
): CampoRender[] {
  const out: CampoRender[] = [];
  for (const campo of p.campos) {
    if (campo.activo === false) continue;
    if (campo.fuente === 'BIOMETRIA') {
      const imagen = campo.tipoRender === 'HUELLA' ? bio.huella : bio.firma;
      if (imagen) out.push({ campo, imagen });
      continue;
    }
    const texto = renderizarCanvas(campo, resolverValor(campo, datos, temporal));
    if (!blanco(texto)) out.push({ campo, texto });
  }
  return out;
}
