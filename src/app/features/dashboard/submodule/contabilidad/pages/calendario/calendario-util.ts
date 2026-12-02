/**
 * Calendario de obligaciones y tareas [CAL-*]: contratos del backend (CalendarioService, JSON en
 * snake_case), etiquetas, semáforo, fechas y la lectura de tablas de vencimientos pegadas de Excel.
 */

export type Semaforo = 'VERDE' | 'AMBAR' | 'ROJO' | 'GRIS';

/** Obligación del catálogo (fc_obligation). */
export interface Obligacion {
  codigo: string;
  nombre: string;
  autoridad: string;
  categoria: string;
  descripcion: string | null;
  periodicidad: string;
  regla_json: string;
  formulario: string | null;
  generador: string | null;
  plantilla_tareas: string;
  tiene_pago: boolean;
  depende_de: string | null;
  sancion_ref: string | null;
  norma: string | null;
  estado_regla: string;
  activa: boolean;
  orden: number;
}

/** Instancia = obligación × empresa × período (con los datos de la obligación y su semáforo). */
export interface Instancia {
  id: string;
  obligacion: string;
  anio: number;
  periodo: number;
  etiqueta: string;
  vencimiento: string | null;
  estado: string;
  motivo_fecha: string | null;
  presentada_en: string | null;
  evidencia_json: string | null;
  nombre: string;
  autoridad: string;
  categoria: string;
  formulario: string | null;
  generador: string | null;
  sancion_ref: string | null;
  norma: string | null;
  estado_regla: string;
  semaforo: Semaforo;
}

export interface Tarea {
  id: string;
  instance_id: string | null;
  codigo: string;
  nombre: string;
  rol: string | null;
  asignado_ref: string | null;
  asignado_nombre: string | null;
  vence: string | null;
  orden: number;
  estado: string;
  depende_de_json: string | null;
  exige_evidencia: boolean | number;
  evidencia_json: string | null;
  origen: string;
  referencia: string | null;
  completada_en: string | null;
  completada_por: string | null;
  obligacion: string | null;
  etiqueta: string | null;
  vencimiento: string | null;
  estado_instancia?: string;
  depende_obligaciones: string | null;
  bloqueada_por: string[];
  bloqueada?: boolean;
  /** [CAL-08] Pago contabilizado desde la tarea «Pagar» (comprobante CE) y su resumen en JSON. */
  pago_entry_id?: string | null;
  pago_json?: string | null;
  semaforo?: Semaforo;
  comentarios?: { autor: string; texto: string; creado_en: string }[];
}

export interface VistaCalendario {
  instancias: Instancia[];
  tareas: Tarea[];
  hoy: string;
}

export interface Metricas {
  por_estado: { estado: string; n: number }[];
  a_tiempo: { presentadas: number; a_tiempo: number | null; dias_anticipacion: number | null };
  tareas_vencidas: number;
  carga_por_rol: { rol: string | null; n: number; vencidas: number | null }[];
  sin_fecha: { obligacion: string; nombre: string; instancias: number; motivo: string }[];
}

/** GET /calendario/dias-civicos/{anio}. */
export interface DiasCivicosVista {
  anio: number;
  confirmados: { fecha: string; nombre: string; fuente: string }[];
  candidato: { fecha: string; estado: 'SIN_CONFIRMAR'; nota: string } | null;
  propuestas: DiaCivicoPropuesta[];
}

export interface DiaCivicoPropuesta {
  id: string;
  fecha: string;
  accion: 'ALTA' | 'BAJA';
  nombre: string;
  fuente: string;
  url: string;
  sha256: string;
  propuesto_por: string;
  propuesto_ref: string;
  propuesto_en: string;
}

/** Día cívico en pantalla. NO es festivo: el sector privado trabaja; solo la DIAN no lo cuenta (y el candidato no descuenta nada). */
export interface DiaCivico {
  confirmado: boolean;
  rotulo: string;
  detalle: string;
}

export const ROTULO_CIVICO_CONFIRMADO = 'No hábil ante la DIAN';
export const ROTULO_CIVICO_CANDIDATO = 'Cívico por confirmar';

/** Fechas del año con día cívico: las confirmadas y, si no hay ninguna, el candidato. */
export function civicosDelAnio(v: DiasCivicosVista): [string, DiaCivico][] {
  const out: [string, DiaCivico][] = (v.confirmados ?? []).map(c => [c.fecha.substring(0, 10), {
    confirmado: true, rotulo: ROTULO_CIVICO_CONFIRMADO, detalle: `${c.nombre}: la DIAN no lo cuenta para sus plazos; el sector privado trabaja.`,
  }]);
  if (v.candidato) out.push([v.candidato.fecha.substring(0, 10), { confirmado: false, rotulo: ROTULO_CIVICO_CANDIDATO, detalle: v.candidato.nota }]);
  return out;
}

/** GET /calendario/fechas/propuestas. */
export interface PropuestaFechas {
  id: string;
  obligacion: string;
  anio: number;
  tipo: string;
  /** Texto JSON con las filas (FechaIn[]). */
  filas_json: string | FechaIn[];
  fuente: string;
  validar: boolean | number;
  propuesto_por: string;
  propuesto_ref: string;
  propuesto_en: string;
}

/** GET /calendario/asignables. `roles` llega separado por comas. */
export interface Asignable {
  usuario_ref: string;
  usuario_nombre: string | null;
  roles: string | null;
  suplente_de: string | null;
}

/** GET /calendario/recordatorios. `avisos` son los días antes ya avisados, separados por comas. */
export interface Recordatorio {
  id: string;
  nombre: string;
  vence: string;
  estado: string;
  rol: string | null;
  asignado_nombre: string | null;
  faltan: number;
  avisos: string | null;
}

/** GET /calendario/escalamiento. */
export interface Escalamiento {
  jefes: { rol: string; jefe_ref: string; jefe_nombre: string | null; actualizado_por: string | null; actualizado_en: string | null }[];
  escaladas: {
    task_id: string;
    nivel: 'D2' | 'VENCIDA';
    destino_ref: string | null;
    destino_nombre: string | null;
    motivo: string | null;
    creado_en: string;
    nombre: string;
    rol: string | null;
    vence: string | null;
    estado: string;
    asignado_nombre: string | null;
  }[];
}

/** GET /calendario/tareas/{id}/sancion-estimada: nunca es una cifra firmada; sin `estimable` no hay valor que mostrar. */
export interface SancionEstimada {
  naturaleza: 'ESTIMACION_NO_FIRMADA';
  estimable: boolean;
  motivo?: string;
  faltantes?: string[];
  supuestos?: string[];
  parametros?: { clave: string; version: string | null; estado: string | null }[];
  valor_estimado?: number;
  meses_o_fraccion?: number;
  base_impuesto?: number;
  minimo?: number;
  tope?: number;
  fecha_referencia?: string;
}

export interface Festivo {
  fecha: string;
  nombre: string;
  trasladado_desde: string | null;
}

// ── Etiquetas ────────────────────────────────────────────────────────────────

export const ROLES: { valor: string; texto: string }[] = [
  { valor: 'ANALISTA', texto: 'Analista' },
  { valor: 'CONTADOR', texto: 'Contador' },
  { valor: 'REVISOR_FISCAL', texto: 'Revisor fiscal' },
  { valor: 'RESPONSABLE_FIRMA', texto: 'Responsable (firma)' },
  { valor: 'TESORERIA', texto: 'Tesorería' },
  { valor: 'NOMINA', texto: 'Nómina' },
];

export function textoRol(r: string | null | undefined): string {
  return ROLES.find(x => x.valor === r)?.texto ?? (r ? titulo(r) : 'Sin rol');
}

const AUTORIDADES: Record<string, string> = {
  DIAN: 'DIAN', SHD_BOGOTA: 'SHD Bogotá', MUNICIPIO: 'Municipio', UGPP: 'UGPP', SUPERSOCIEDADES: 'Supersociedades',
  SUPERVIGILANCIA: 'Supervigilancia', MINTRABAJO: 'MinTrabajo', CAMARA_COMERCIO: 'Cámara de Comercio', INTERNA: 'Interna',
  UIAF: 'UIAF', MINSALUD: 'MinSalud',
};

export function textoAutoridad(a: string | null | undefined): string {
  return AUTORIDADES[a ?? ''] ?? (a ? titulo(a) : '—');
}

const ESTADOS_INSTANCIA: Record<string, { texto: string; chip: string }> = {
  SIN_FECHA: { texto: 'Sin fecha', chip: 'fin-chip' },
  PENDIENTE: { texto: 'Pendiente', chip: 'fin-chip fin-chip--info' },
  EN_PROCESO: { texto: 'En proceso', chip: 'fin-chip fin-chip--violeta' },
  PRESENTADA: { texto: 'Presentada', chip: 'fin-chip fin-chip--ok' },
  PAGADA: { texto: 'Pagada', chip: 'fin-chip fin-chip--ok' },
  CUMPLIDA: { texto: 'Cumplida', chip: 'fin-chip fin-chip--ok' },
  VENCIDA: { texto: 'Vencida', chip: 'fin-chip fin-chip--danger' },
  NO_APLICA: { texto: 'No aplica', chip: 'fin-chip' },
};

export function textoEstadoInstancia(e: string | null | undefined): string {
  return ESTADOS_INSTANCIA[e ?? '']?.texto ?? (e ?? '—');
}

export function chipEstadoInstancia(e: string | null | undefined): string {
  return ESTADOS_INSTANCIA[e ?? '']?.chip ?? 'fin-chip';
}

export const ESTADOS_TAREA = ['PENDIENTE', 'EN_CURSO', 'VENCIDA', 'HECHA'] as const;
export type ColumnaKanban = (typeof ESTADOS_TAREA)[number];

const ESTADOS_TAREA_TXT: Record<string, { texto: string; chip: string; icono: string }> = {
  PENDIENTE: { texto: 'Pendiente', chip: 'fin-chip fin-chip--info', icono: 'radio_button_unchecked' },
  EN_CURSO: { texto: 'En curso', chip: 'fin-chip fin-chip--violeta', icono: 'autorenew' },
  VENCIDA: { texto: 'Vencida', chip: 'fin-chip fin-chip--danger', icono: 'error' },
  HECHA: { texto: 'Hecha', chip: 'fin-chip fin-chip--ok', icono: 'task_alt' },
  CANCELADA: { texto: 'Cancelada', chip: 'fin-chip', icono: 'block' },
};

export function textoEstadoTarea(e: string | null | undefined): string {
  return ESTADOS_TAREA_TXT[e ?? '']?.texto ?? (e ?? '—');
}

export function chipEstadoTarea(e: string | null | undefined): string {
  return ESTADOS_TAREA_TXT[e ?? '']?.chip ?? 'fin-chip';
}

export function iconoEstadoTarea(e: string | null | undefined): string {
  return ESTADOS_TAREA_TXT[e ?? '']?.icono ?? 'circle';
}

export const SEMAFORO_TXT: Record<Semaforo, string> = {
  VERDE: 'A tiempo o cumplida',
  AMBAR: 'Vence en 10 días o menos',
  ROJO: 'Vence en 2 días o menos, o ya venció',
  GRIS: 'Sin fecha',
};

/** Paso de la tarea sin el sufijo « · Nombre de la obligación». */
export function pasoTarea(t: Pick<Tarea, 'nombre'>): string {
  const i = t.nombre.indexOf(' · ');
  return i > 0 ? t.nombre.substring(0, i) : t.nombre;
}

export function exigeEvidencia(t: Pick<Tarea, 'exige_evidencia'>): boolean {
  return t.exige_evidencia === true || t.exige_evidencia === 1;
}

/** Columna del tablero: una tarea abierta con plazo vencido va a VENCIDA aunque la rutina diaria aún no la marque. */
export function columnaDe(t: Pick<Tarea, 'estado' | 'vence'>, hoy: string): ColumnaKanban | null {
  if (t.estado === 'HECHA') return 'HECHA';
  if (t.estado === 'CANCELADA') return null;
  if (t.estado === 'VENCIDA') return 'VENCIDA';
  if (t.vence && t.vence < hoy) return 'VENCIDA';
  return t.estado === 'EN_CURSO' ? 'EN_CURSO' : 'PENDIENTE';
}

/** Réplica de CalendarioService.semaforo (para vistas que no lo traen, como el detalle de tarea). */
export function semaforo(venc: string | null, estado: string, hoy: string): Semaforo {
  if (['PRESENTADA', 'PAGADA', 'CUMPLIDA', 'HECHA', 'NO_APLICA'].includes(estado)) return 'VERDE';
  if (!venc) return 'GRIS';
  if (venc < hoy) return 'ROJO';
  const d = diasEntre(hoy, venc);
  return d <= 2 ? 'ROJO' : d <= 10 ? 'AMBAR' : 'VERDE';
}

/** Motivo SIN_FECHA → qué hacer: cargar la tabla oficial o validar un parámetro. */
export function arregloSinFecha(motivo: string | null | undefined): { tipo: 'tabla' | 'parametro' | 'otro'; parametro?: string } {
  const m = motivo ?? '';
  const p = /par[aá]metro «([^»]+)»/i.exec(m);
  if (p) return { tipo: 'parametro', parametro: p[1] };
  if (/falta cargar/i.test(m)) return { tipo: 'tabla' };
  return { tipo: 'otro' };
}

// ── Fechas (ISO aaaa-mm-dd, zona local) ─────────────────────────────────────

export const DIAS_CORTOS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const DIAS_LARGOS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
const MESES_LARGOS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

export function aIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function deIso(iso: string): Date {
  const [a, m, d] = iso.substring(0, 10).split('-').map(Number);
  return new Date(a, m - 1, d);
}

export function sumarDias(iso: string, n: number): string {
  const d = deIso(iso);
  d.setDate(d.getDate() + n);
  return aIso(d);
}

export function diasEntre(desde: string, hasta: string): number {
  return Math.round((deIso(hasta).getTime() - deIso(desde).getTime()) / 86400000);
}

/** 0 = lunes … 6 = domingo. */
export function diaSemana(iso: string): number {
  return (deIso(iso).getDay() + 6) % 7;
}

export function esFinDeSemana(iso: string): boolean {
  return diaSemana(iso) >= 5;
}

/** «hoy», «mañana», «en 5 días», «ayer», «hace 3 días». */
export function relativo(iso: string | null | undefined, hoy: string): string {
  if (!iso) return 'sin fecha';
  const d = diasEntre(hoy, iso.substring(0, 10));
  if (d === 0) return 'hoy';
  if (d === 1) return 'mañana';
  if (d === -1) return 'ayer';
  return d > 0 ? `en ${d} días` : `hace ${-d} días`;
}

/** «lunes 28 de septiembre». */
export function fechaLarga(iso: string, conAnio = false): string {
  const d = deIso(iso);
  return `${DIAS_LARGOS[diaSemana(iso)]} ${d.getDate()} de ${MESES_LARGOS[d.getMonth()]}${conAnio ? ` de ${d.getFullYear()}` : ''}`;
}

/** «Lun 28 sep». */
export function fechaDia(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = deIso(iso);
  return `${DIAS_CORTOS[diaSemana(iso)]} ${d.getDate()} ${MESES_LARGOS[d.getMonth()].substring(0, 3)}`;
}

// ── Identidad del usuario (del JWT de la sesión) ────────────────────────────

export interface Identidad {
  ref: string | null;
  nombre: string;
}

/** Lee el sujeto y el nombre del JWT guardado por la plataforma (mismo origen que el interceptor). */
export function identidadActual(): Identidad {
  try {
    let raw = localStorage.getItem('token') || localStorage.getItem('Authorization');
    if (!raw) {
      const u = localStorage.getItem('user');
      if (u) {
        const j = JSON.parse(u);
        raw = j?.token || j?.jwt || j?.access_token || j?.accessToken || null;
      }
    }
    if (!raw) return { ref: null, nombre: 'Yo' };
    const partes = raw.replace(/^Bearer\s+/i, '').split('.');
    if (partes.length < 2) return { ref: null, nombre: 'Yo' };
    const b64 = partes[1].replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '='));
    const json = new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
    const c = JSON.parse(json) as Record<string, unknown>;
    const nombre = String(c['nombre'] || c['name'] || c['email'] || c['sub'] || 'Yo');
    return { ref: c['sub'] ? String(c['sub']) : null, nombre };
  } catch {
    return { ref: null, nombre: 'Yo' };
  }
}

// ── Tabla de vencimientos pegada desde Excel [CAL-03] ───────────────────────

export interface FechaIn {
  periodo: number;
  digitos: string;
  municipio: string;
  fecha: string;
}

export interface LineaLeida {
  linea: number;
  texto: string;
  filas: FechaIn[];
  error: string | null;
}

const MESES_NUM: Record<string, number> = {
  ENE: 1, FEB: 2, MAR: 3, ABR: 4, MAY: 5, JUN: 6, JUL: 7, AGO: 8, SEP: 9, SEPT: 9, OCT: 10, NOV: 11, DIC: 12,
};

function leerPeriodo(t: string): number | null {
  const s = t.trim().toUpperCase().normalize('NFD').replace(/\p{M}/gu, '');
  if (/^\d{1,2}$/.test(s)) return Number(s);
  if (/^(ANUAL|ANO|UNICO|UNICA)$/.test(s)) return 0;
  const m = MESES_NUM[s.substring(0, 4)] ?? MESES_NUM[s.substring(0, 3)];
  return m ?? null;
}

/** dd/mm/aaaa, d/m/aa, dd-mm-aaaa o aaaa-mm-dd → ISO; null si no es una fecha real. */
export function leerFecha(t: string): string | null {
  const s = t.trim();
  let a: number, m: number, d: number;
  let r = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (r) { a = +r[1]; m = +r[2]; d = +r[3]; }
  else {
    r = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
    if (!r) return null;
    d = +r[1]; m = +r[2]; a = +r[3] < 100 ? 2000 + +r[3] : +r[3];
  }
  const f = new Date(a, m - 1, d);
  if (f.getFullYear() !== a || f.getMonth() !== m - 1 || f.getDate() !== d) return null;
  return aIso(f);
}

/** "1" · "01-05" · "01 a 05" · "1,2,3" · "" / "todos" → lista de sufijos del NIT. */
function leerDigitos(t: string): string[] | string {
  const s = t.trim().toLowerCase();
  if (!s || s === 'todos' || s === '*' || s === '-') return [''];
  const partes = s.split(/\s*[,y]\s*/).filter(Boolean);
  const out: string[] = [];
  for (const p of partes) {
    const r = /^(\d{1,2})\s*(?:-|a|al|hasta)\s*(\d{1,2})$/.exec(p);
    if (r) {
      const ancho = Math.max(r[1].length, r[2].length);
      const i = +r[1], f = +r[2];
      // "91 a 00": el rango da la vuelta en 00 (= 100 con dos dígitos, = 10 con uno).
      const tope = f < i ? (ancho === 1 ? 10 : 100) + f : f;
      for (let n = i; n <= tope; n++) out.push(String(n % (ancho === 1 ? 10 : 100)).padStart(ancho, '0'));
    } else if (/^\d{1,2}$/.test(p)) {
      out.push(p);
    } else {
      return `Dígitos no reconocidos: «${t.trim()}»`;
    }
  }
  return out;
}

/**
 * Lee lo pegado desde Excel: una fila por línea, columnas separadas por TAB (o «;»):
 *   periodo · dígitos del NIT · fecha (dd/mm/aaaa) · [municipio DANE opcional]
 * Con solo dos columnas se entiende periodo · fecha (aplica a todos los NIT). Los rangos de
 * dígitos («01-05», «96 a 00») se abren en una fila por sufijo. La primera línea puede ser encabezado.
 */
export function leerTablaFechas(texto: string): LineaLeida[] {
  const lineas = texto.split(/\r?\n/);
  const out: LineaLeida[] = [];
  const vistas = new Set<string>();
  lineas.forEach((bruta, i) => {
    const t = bruta.trim();
    if (!t) return;
    const cols = (t.includes('\t') ? t.split('\t') : t.split(';')).map(c => c.trim());
    if (i === 0 && leerPeriodo(cols[0]) === null && !leerFecha(cols[cols.length - 1] ?? '')) return; // encabezado
    const linea: LineaLeida = { linea: i + 1, texto: t, filas: [], error: null };
    out.push(linea);
    let periodoTxt: string, digitosTxt = '', fechaTxt: string, municipio = '';
    if (cols.length === 2) { [periodoTxt, fechaTxt] = cols; }
    else if (cols.length >= 3) { [periodoTxt, digitosTxt, fechaTxt] = cols; municipio = (cols[3] ?? '').replace(/\D/g, ''); }
    else { linea.error = 'Se esperan al menos dos columnas: periodo y fecha'; return; }
    const periodo = leerPeriodo(periodoTxt);
    if (periodo === null || periodo < 0 || periodo > 12) { linea.error = `Periodo no válido: «${periodoTxt}» (0 = anual, 1–12)`; return; }
    const fecha = leerFecha(fechaTxt);
    if (!fecha) { linea.error = `Fecha no válida: «${fechaTxt}» (use dd/mm/aaaa)`; return; }
    if (municipio && municipio.length !== 5) { linea.error = `Municipio DANE de 5 dígitos: «${cols[3]}»`; return; }
    const digitos = leerDigitos(digitosTxt);
    if (typeof digitos === 'string') { linea.error = digitos; return; }
    for (const d of digitos) {
      const clave = `${periodo}|${d}|${municipio}`;
      if (vistas.has(clave)) { linea.error = `Repetida: periodo ${periodo}${d ? ', dígitos ' + d : ''}`; linea.filas = []; return; }
      vistas.add(clave);
      linea.filas.push({ periodo, digitos: d, municipio, fecha });
    }
  });
  return out;
}

function titulo(t: string): string {
  const s = (t ?? '').toLowerCase().replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
