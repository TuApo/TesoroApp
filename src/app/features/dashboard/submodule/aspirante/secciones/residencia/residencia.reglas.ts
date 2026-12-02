/**
 * Reglas puras de la vista «Residencia y contacto»: lo que el formulario general v2 (Tu-Apo-Web
 * form-vacancies-v2.ts) hace con estas respuestas antes de mandarlas a by-document-upsert, y que
 * aquí aplica `aDatos` (residencia.config.ts). Sin Angular: se prueban en Node.
 *
 *   normalizarDireccionV2   la dirección como la compone la dirección guiada del v2 («CALLE 5 # 12-30 CASA 2»)
 *   validarWhatsapp         celular de Colombia, o indicativo de otro país pegado al número
 *   whatsappParaGuardar     solo dígitos; «57» + celular colombiano se guarda sin el 57 (como el v2)
 *   completarNombreFamiliar las cuatro partes del nombre + `nombre` y `apellido` (conNombre del v2)
 */
import { FichaAspirante } from '../../models/ficha.model';
import { INDICATIVOS_PAIS, VIAS_SIN_NUMERO } from '../../utils/esquema-v2';
import { estaVacio, leerRuta, normalizarComparable } from '../../utils/ruta-ficha';

// ───────────────────────────── Dirección ─────────────────────────────

/**
 * Abreviaturas de vía → código de VIAS_DIRECCION del v2. «AV CALLE» / «AV CARRERA» se resuelven
 * aparte (son dos palabras).
 */
const ALIAS_VIA: Readonly<Record<string, string>> = {
  CALLE: 'CALLE', CL: 'CALLE', CLL: 'CALLE', CLLE: 'CALLE',
  CARRERA: 'CARRERA', CR: 'CARRERA', CRA: 'CARRERA', CRR: 'CARRERA', CRRA: 'CARRERA', KR: 'CARRERA', KRA: 'CARRERA', KRR: 'CARRERA',
  DIAGONAL: 'DIAGONAL', DG: 'DIAGONAL', DIAG: 'DIAGONAL',
  TRANSVERSAL: 'TRANSVERSAL', TV: 'TRANSVERSAL', TRV: 'TRANSVERSAL', TRANSV: 'TRANSVERSAL',
  AVENIDA: 'AVENIDA', AV: 'AVENIDA', AVDA: 'AVENIDA', AVEN: 'AVENIDA',
  AC: 'AVENIDA CALLE', AK: 'AVENIDA CARRERA',
  CIRCUNVALAR: 'CIRCUNVALAR', CIRC: 'CIRCUNVALAR',
  MANZANA: 'MANZANA', MZ: 'MANZANA', MZA: 'MANZANA',
  VEREDA: 'VEREDA', VDA: 'VEREDA',
  KILOMETRO: 'KILÓMETRO', 'KILÓMETRO': 'KILÓMETRO', KM: 'KILÓMETRO',
};

/** «No.», «N°», «Nº», «NRO», «NUM», «NÚMERO» → «#». */
const RE_NUMERO = /(^|\s)(?:N[°º]\.?|NO\.|NRO\.?|NUM\.?|N[ÚU]MERO)\s*/g;

/**
 * Número de placa del v2: vía + «12 # 30-24» + complemento. Admite una letra pegada o separada
 * («35B», «45 A») y los separadores que usa la gente («5 12 30», «5 #12 - 30»).
 */
const RE_PLACA = /^(\d+(?:\s?[A-Z](?![A-Z]))?)\s*(?:#\s*)?(\d+(?:\s?[A-Z](?![A-Z]))?)\s*(?:-\s*|\s+)(\d+[A-Z]?(?![A-Z]))\s*(.*)$/;

const pegado = (s: string) => s.replace(/\s+/g, '');

/**
 * La dirección escrita a mano, en la forma que compone la dirección guiada del v2
 * (`alCambiarDireccion`: «VÍA N1 # N2-N3 COMPLEMENTO»; vereda, kilómetro y otra: «VÍA DESCRIPCIÓN»).
 * Así el v2 la vuelve a repartir en sus partes (`repartirDireccion`) cuando la persona abre el
 * formulario público. Lo que no se reconoce se deja como se escribió, en mayúsculas.
 *
 *   'cra 35b 25-53 apto 201' → 'CARRERA 35B # 25-53 APTO 201'
 *   'Calle 10 No. 5-20'      → 'CALLE 10 # 5-20'
 *   'AC 26 69 76'            → 'AVENIDA CALLE 26 # 69-76'
 *   'km 5 via funza'         → 'KILÓMETRO 5 VIA FUNZA'
 *   'finca la esperanza'     → 'FINCA LA ESPERANZA'
 */
export function normalizarDireccionV2(valor: unknown): string {
  const v = String(valor ?? '').toUpperCase().replace(/\s+/g, ' ').trim();
  if (!v) return '';
  const tokens = v.split(' ');
  // La vía puede venir pegada al número («CL12») o con punto («CRA.»).
  const primero = /^([A-ZÁÉÍÓÚÑ]+)\.?(\d.*)?$/.exec(tokens[0]);
  if (!primero || !ALIAS_VIA[primero[1]]) return v;
  let via = ALIAS_VIA[primero[1]];
  const resto: string[] = primero[2] ? [primero[2], ...tokens.slice(1)] : tokens.slice(1);
  if (via === 'AVENIDA' && !primero[2] && resto.length) {
    const segunda = ALIAS_VIA[resto[0].replace(/\.$/, '')];
    if (segunda === 'CALLE' || segunda === 'CARRERA') {
      via = `AVENIDA ${segunda}`;
      resto.shift();
    }
  }
  let texto = resto.join(' ').trim();
  if (!texto) return via;
  if (VIAS_SIN_NUMERO.includes(via)) return `${via} ${texto}`;
  texto = texto.replace(RE_NUMERO, '$1# ').replace(/\s+/g, ' ').trim();
  const m = RE_PLACA.exec(texto);
  if (!m) return `${via} ${texto}`;
  const complemento = m[4].trim();
  return `${via} ${pegado(m[1])} # ${pegado(m[2])}-${m[3]}${complemento ? ' ' + complemento : ''}`;
}

// ───────────────────────────── WhatsApp ─────────────────────────────

/** Indicativos del v2 que no son Colombia, del más largo al más corto («593» antes que «5…»). */
const INDICATIVOS_EXTRANJEROS: readonly string[] = INDICATIVOS_PAIS
  .map((x) => x.codigo)
  .filter((c) => c !== '57')
  .sort((a, b) => b.length - a.length);

/** El backend (DatosFichaValidador.TELEFONOS) acepta de 7 a 15 dígitos. */
const MAX_DIGITOS_TELEFONO = 15;

const digitos = (v: unknown) => String(v ?? '').replace(/\D+/g, '');

/**
 * WhatsApp en UN campo. El v2 lo pide con «país» + número y guarda el indicativo pegado al número
 * cuando no es Colombia (`payloadUpsert`: indicativo !== '57' → indicativo + número); aquí se
 * escribe ya así. Vale: celular colombiano (10 números que empiezan por 3, con o sin el 57
 * delante) o un indicativo de INDICATIVOS_PAIS seguido de 6 a 14 números (hasta 15 en total).
 */
export function validarWhatsapp(valor: unknown): string | null {
  const d = digitos(valor);
  if (!d) return null;
  if (/^3\d{9}$/.test(d) || /^573\d{9}$/.test(d)) return null;
  const ind = INDICATIVOS_EXTRANJEROS.find((c) => d.startsWith(c));
  const resto = ind ? d.length - ind.length : 0;
  if (ind && resto >= 6 && resto <= 14 && d.length <= MAX_DIGITOS_TELEFONO) return null;
  if (d.startsWith('3') || d.startsWith('57')) {
    return 'Con Colombia el WhatsApp son 10 números que empiezan por 3. Ejemplo: 3001234567.';
  }
  return 'Si no es de Colombia, escriba el indicativo del país y luego el número, todo seguido. Ejemplo: 584121234567.';
}

/** Lo que se guarda: solo dígitos; «57» + celular colombiano queda en los 10 números (como el v2). */
export function whatsappParaGuardar(valor: unknown): string {
  const d = digitos(valor);
  return /^573\d{9}$/.test(d) ? d.slice(2) : d;
}

/** «¿Su WhatsApp es ese mismo número?» dijo que sí (en forma ficha: booleano o 'SI'). */
export function esElMismoNumero(valor: unknown): boolean {
  return valor === true || normalizarComparable(valor) === 'SI';
}

/** El número de emergencia no puede ser el propio celular (validación del paso «emergencia» del v2). */
export function validarTelefonoEmergencia(valor: unknown, ficha: FichaAspirante): string | null {
  const tel = digitos(valor);
  const celular = digitos(leerRuta(ficha, 'contacto.celular'));
  if (tel && celular && tel === celular) return 'Es su propio celular: debe ser el de otra persona.';
  return null;
}

// ───────────────────────────── Nombre de un familiar ─────────────────────────────

export const PARTES_NOMBRE = ['primer_nombre', 'segundo_nombre', 'primer_apellido', 'segundo_apellido'] as const;

function unir(partes: readonly unknown[]): string {
  return partes
    .map((p) => String(p ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' ');
}

/**
 * Familiar (emergencia) como lo manda el v2 (`conNombre`): si llega alguna parte del nombre viajan
 * las cuatro (las que no cambiaron, con lo guardado) junto con `nombre` (las cuatro unidas) y
 * `apellido` (los dos apellidos). El backend solo deriva `nombre` cuando llegan las cuatro, y es el
 * que leen TesoroApp y los reportes. Sin partes no se pisa el nombre que hubiera. Muta `bloque`.
 */
export function completarNombreFamiliar(bloque: Record<string, unknown>, guardado: unknown): void {
  if (!PARTES_NOMBRE.some((p) => p in bloque)) return;
  const actual = guardado && typeof guardado === 'object' && !Array.isArray(guardado) ? (guardado as Record<string, unknown>) : {};
  const partes = PARTES_NOMBRE.map((p) => String((p in bloque ? bloque[p] : actual[p]) ?? '').replace(/\s+/g, ' ').trim().toUpperCase());
  // «PEDRO JOSE» en el primer nombre con el segundo vacío: como `partir` del v2, la primera palabra
  // es el primero y el resto el segundo (igual con los apellidos).
  for (const i of [0, 2]) {
    const espacio = partes[i].indexOf(' ');
    if (espacio > 0 && !partes[i + 1]) {
      partes[i + 1] = partes[i].slice(espacio + 1);
      partes[i] = partes[i].slice(0, espacio);
    }
  }
  PARTES_NOMBRE.forEach((p, i) => {
    bloque[p] = partes[i];
  });
  const nombre = unir(partes);
  const apellido = unir([partes[2], partes[3]]);
  if (nombre) bloque['nombre'] = nombre;
  if (apellido) bloque['apellido'] = apellido;
}

/**
 * El nombre completo guardado no es el que dan las partes: fichas viejas que solo tienen
 * `nombre`, o a medias. Se muestra aparte (solo lectura) para que no parezca que no hay nada.
 */
export function nombreRegistradoDistinto(persona: unknown): boolean {
  const p = persona && typeof persona === 'object' && !Array.isArray(persona) ? (persona as Record<string, unknown>) : {};
  if (estaVacio(p['nombre'])) return false;
  return normalizarComparable(p['nombre']) !== normalizarComparable(unir(PARTES_NOMBRE.map((k) => p[k])));
}
