/**
 * Frente «bancos» de FinCore: contrato de /tesoreria/bancos (ms-fincore, BancosController) y utilidades que comparten
 * sus pantallas (conciliación con sugerencias, carga de extractos, lotes en el banco y bancos configurados).
 * Las respuestas llegan en snake_case; los números de cuenta de terceros ya vienen enmascarados del servidor.
 */

import { fechaCorta, fechaHora } from './formato';

// ── Conector por cuenta (bancos configurados) ────────────────────────────────

export type ModoConector = 'ARCHIVO' | 'API';

/** Lo que sabe hacer el canal de la cuenta (ya normalizado; ver {@link leerCapacidades}). */
export interface Capacidades { entregaLotes: boolean; consultaEstado: boolean; movimientos: boolean; pagoALlave: boolean; descripcion: string | null }

export interface PlantillaCuenta { codigo: string; nombre: string; version: string | null; formato: string | null; estado: string; fuente: string | null; definida: boolean | number }

export interface ConectorCuenta {
  id: string;
  banco_codigo: string | null;
  banco_nombre: string | null;
  numero: string;
  tipo: string;
  moneda: string;
  cuenta_contable: string;
  activa: boolean | number;
  modo: ModoConector;
  configurada: boolean | number;
  proveedor: string | null;
  plantilla_codigo: string | null;
  formato_asignado: string | null;
  exige_inscripcion: boolean | number;
  tipos_documento: string[] | null;
  requiere_consentimiento: boolean | number;
  /** Solo el nombre de la referencia (env:…), nunca el secreto. */
  secreto_ref: string | null;
  notas: string | null;
  capacidades: Record<string, unknown> | null;
  plantillas: PlantillaCuenta[];
  lotes_en_curso: number;
}

/** Cuerpo del PUT /conectores/{cuentaId} (record ConfigIn). Reemplaza la configuración completa. */
export interface ConectorIn {
  modo: ModoConector;
  proveedor: string | null;
  plantillaCodigo: string | null;
  formatoAsignado: string | null;
  exigeInscripcion: boolean;
  tiposDocumento: string[];
  requiereConsentimiento: boolean;
  secretoRef: string | null;
  notas: string | null;
}

export interface ProveedorCanal { codigo: string; nombre: string; capacidades: string[]; requiere_credencial?: boolean }
export interface Proveedores { api: ProveedorCanal[]; inmediatos: ProveedorCanal[] }

// ── Lotes frente al banco ────────────────────────────────────────────────────

export type EstadoComun = 'EN_APROBACION' | 'APROBADO' | 'ENTREGADO' | 'EN_PROCESO' | 'INCIERTO' | 'NO_RECIBIDO' | 'PAGADO' | 'PAGADO_PARCIAL' | 'RECHAZADO' | 'ANULADO';

export interface LoteBanco {
  id: string;
  numero: string;
  tipo: string;
  /** ARCHIVO | BRE_B */
  canal?: string | null;
  descripcion: string;
  fecha_pago: string | null;
  estado_lote: string;
  total: number;
  pagado: number;
  ordenes: number;
  pagadas: number;
  rechazadas: number;
  pendientes: number;
  banco_nombre: string | null;
  cuenta_numero: string | null;
  modo: ModoConector;
  proveedor: string | null;
  estado_entrega: string | null;
  intentos: number | null;
  enviado_en: string | null;
  ultima_consulta_en: string | null;
  estado_comun: EstadoComun;
}

export interface Hallazgo { severidad: string; codigo: string; referencia: string | null; ordenId?: string | null; orden_id?: string | null; mensaje: string }

/**
 * `plantilla_codigo`: con la que saldría el archivo; `plantilla_motivo`: por qué no se puede usar, si es el caso.
 * Un lote Bre-B trae `canal: 'BRE_B'` y ninguna plantilla: sale por el proveedor de pagos inmediatos.
 */
export interface ValidacionLote { plantilla_codigo?: string | null; plantilla_motivo?: string | null; canal?: string | null; lote_id: string; numero: string; ordenes: number; total: number; puede_entregar: boolean; errores: Hallazgo[]; advertencias: Hallazgo[]; huella_advertencias?: string }

// ── Lote con llave Bre-B como destino (LotesBreBService) ─────────────────────

/** Un lote es de un solo canal: ARCHIVO paga a cuentas (archivo plano o API del banco) y BRE_B a llaves. */
export type CanalLote = 'ARCHIVO' | 'BRE_B';

/** Tipos de llave que acepta el servidor (LlavePago): celular, documento y correo. */
export type TipoLlave = 'CELULAR' | 'DOCUMENTO' | 'CORREO';

export const TIPOS_LLAVE: { codigo: TipoLlave; nombre: string }[] = [
  { codigo: 'CELULAR', nombre: 'Celular' },
  { codigo: 'DOCUMENTO', nombre: 'Documento' },
  { codigo: 'CORREO', nombre: 'Correo' },
];

/** Orden que no salió en un envío o actualización, y por qué. */
export interface DetenidaBreB { referencia: string; motivo: string }

/** Bloque `bre_b` de enviar y actualizar. `requiere_aceptar`: hay órdenes que solo salen si una persona acepta las advertencias de hoy. */
export interface ResumenBreB {
  proveedor: string;
  resueltas: number;
  pendientes: number;
  inciertas: number;
  no_enviadas: number;
  detenidas: DetenidaBreB[];
  requiere_aceptar: boolean;
  /** Las advertencias de hoy: se devuelve al aceptar para que aceptar valga solo para las que la persona vio. */
  huella_advertencias?: string;
  /** Se perdió el candado a mitad del lote: lo que faltó sale en el próximo «Actualizar». */
  interrumpido?: boolean;
  /** Órdenes ya resueltas de las que el proveedor dice otra cosa: no se cambian, quedan en la auditoría. */
  discrepancias: DiscrepanciaBreB[];
}

export interface DiscrepanciaBreB {
  referencia: string;
  /** PAGADA | RECHAZADA */
  proveedor_dice: string;
}

/** Respuesta de enviar y actualizar: el detalle del lote (como en Pagos masivos) más `bre_b`; el envío trae también las advertencias del tope. */
export type ResultadoBreB = Record<string, any> & { bre_b: ResumenBreB; advertencias?: string[]; validacion?: ValidacionLote | null };

/** Una orden del lote Bre-B: la llave llega enmascarada del servidor y nunca se pide completa. */
export interface OrdenBreB {
  orden_id: string;
  referencia: string;
  valor: number;
  estado_orden: string;
  motivo: string | null;
  beneficiario: string | null;
  estado_operacion: string | null;
  referencia_externa: string | null;
  llave_tipo: string | null;
  llave_mascara: string | null;
  actualizado_en: string | number | null;
}

/** GET /lotes/{id}/bre-b: `resumen` por estado (COMPLETADA, RECHAZADA, INCIERTA, PENDIENTE, SIN_ENVIAR…) y una fila por orden. */
export interface EstadoBreB {
  lote_id: string;
  numero: string;
  estado: string;
  proveedor: string | null;
  resumen: Record<string, number>;
  ordenes: OrdenBreB[];
  proveedores: ProveedorCanal[];
}

export const ESTADOS_BREB: Record<string, { nombre: string; chip: string; ayuda: string }> = {
  COMPLETADA: { nombre: 'Completada', chip: 'fin-chip fin-chip--ok', ayuda: 'El proveedor confirmó el pago.' },
  RECHAZADA: { nombre: 'Rechazada', chip: 'fin-chip fin-chip--danger', ayuda: 'El proveedor rechazó el pago: no salió.' },
  VENCIDA: { nombre: 'Vencida', chip: 'fin-chip fin-chip--danger', ayuda: 'Venció sin pagarse.' },
  INCIERTA: { nombre: 'Incierta', chip: 'fin-chip fin-chip--danger', ayuda: 'No se sabe si llegó: «Actualizar Bre-B» pregunta antes de reenviar.' },
  PENDIENTE: { nombre: 'Pendiente', chip: 'fin-chip fin-chip--warn', ayuda: 'El proveedor aún no da la respuesta final.' },
  SIN_ENVIAR: { nombre: 'Sin enviar', chip: 'fin-chip', ayuda: 'Todavía no ha salido al proveedor.' },
  PAGADA: { nombre: 'Pagada', chip: 'fin-chip fin-chip--ok', ayuda: '' },
};

export function estadoBreB(e: string | null | undefined): { nombre: string; chip: string; ayuda: string } {
  return ESTADOS_BREB[e ?? ''] ?? { nombre: e ?? '—', chip: 'fin-chip', ayuda: '' };
}

/** «LLAVE_CELULAR» o «CELULAR» → «celular». */
export function tipoLlaveTexto(t: string | null | undefined): string {
  const c = (t ?? '').replace(/^LLAVE_/, '');
  return TIPOS_LLAVE.find(x => x.codigo === c)?.nombre.toLowerCase() ?? c.toLowerCase();
}

/**
 * La misma validación de forma que hace el servidor (LlavePago.de): celular colombiano de 10 dígitos que empieza por 3
 * (acepta espacios, guiones, paréntesis y +57), documento de 5 a 15 dígitos (acepta puntos, espacios y guiones) y correo
 * válido de hasta 254 caracteres. null si la forma es válida. Si la llave existe y de quién es, lo dice el proveedor.
 */
export function validarLlave(tipo: TipoLlave, valor: string): string | null {
  // String.trim() y \s de Java: solo los caracteres hasta U+0020; un espacio duro pegado al copiar no se quita en el servidor.
  const v = (valor ?? '').replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '');
  if (!v) return 'Indique el tipo y el valor de la llave';
  if (tipo === 'CELULAR') {
    let d = v.replace(/[ \t\n\x0B\f\r()-]/g, '');
    if (d.startsWith('+57')) d = d.substring(3);
    return /^3\d{9}$/.test(d) ? null : 'Celular colombiano de 10 dígitos que empieza por 3';
  }
  if (tipo === 'DOCUMENTO') return /^\d{5,15}$/.test(v.replace(/[ \t\n\x0B\f\r.-]/g, '')) ? null : 'El documento debe ser de 5 a 15 dígitos';
  const c = v.toLowerCase();
  return c.length <= 254 && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(c) ? null : 'Correo electrónico no válido';
}

export interface EventoEntrega { origen: string; estado_anterior: string | null; estado: string; detalle: string | null; registrado_por: string | null; registrado_en: string }
export interface RespuestaCanal { referencia: string; estado: string; motivo: string | null; valor: number | null }
export interface Discrepancia { referencia: string; canal: string; libro: string }

export interface EstadoEntrega {
  lote_id: string;
  numero: string;
  estado_lote: string;
  estado_comun: EstadoComun;
  total: number;
  pagado: number;
  pendientes: number;
  modo: ModoConector;
  proveedor: string | null;
  plantilla_codigo: string | null;
  referencia_externa: string | null;
  intentos: number | null;
  enviado_por: string | null;
  enviado_en: string | null;
  ultima_consulta_en: string | null;
  aplicado_en: string | null;
  eventos: EventoEntrega[];
  respuestas: RespuestaCanal[];
  conflicto: string | null;
  discrepancias: Discrepancia[];
  puede_consultar: boolean;
  puede_reintentar: boolean;
  puede_resolver: boolean;
  puede_aplicar: boolean;
}

/** Respuesta de entregar / aplicar-respuesta: el detalle del lote (como en Pagos masivos) más la entrega. */
export interface ResultadoEntrega { numero: string; estado: string; entrega: EstadoEntrega | null; validacion?: ValidacionLote | null; archivo_nombre?: string | null }

export type ResultadoResolucion = 'NO_RECIBIDO' | 'RECIBIDO' | 'NO_PAGADO';

export interface RegistroRespuesta {
  linea: number | null;
  referencia: string;
  estado_banco: string;
  valor: number | null;
  motivo: string | null;
  /** null si la referencia no es de este lote. */
  orden_id: string | null;
  estado_orden: string | null;
  /** La orden existe y el valor es el mismo. */
  coincide: boolean | number;
}

/** Hallazgo de la lectura: nivel ERROR o AVISO. */
export interface HallazgoLectura { codigo: string; mensaje: string; ruta: string | null; nivel: string }

/** Orden pendiente del lote que el archivo del banco no menciona. */
export interface OrdenNoMencionada { orden_id: string; referencia: string; valor: number }

/** Lo que dice el archivo del banco, cruzado con el lote. Solo lectura: una persona decide y registra la respuesta. */
export interface LecturaRespuesta {
  plantilla: string; ok: boolean; registros: RegistroRespuesta[]; errores: HallazgoLectura[]; sin_orden: number; ordenes_no_mencionadas: OrdenNoMencionada[];
}

// ── Inscripción de cuentas destino ───────────────────────────────────────────

export type EstadoInscripcion = 'PENDIENTE' | 'INSCRITA' | 'RECHAZADA';

export interface Inscripcion {
  id: string;
  party_bank_account_id: string;
  estado: EstadoInscripcion;
  lote_ref: string | null;
  motivo: string | null;
  registrado_por: string | null;
  registrado_en: string | null;
  banco_codigo: string | null;
  banco_nombre: string | null;
  tipo: string | null;
  numero: string | null;
  tercero: string | null;
  tipo_documento: string | null;
  documento: string | null;
}

export interface InscripcionIn { cuentas: string[]; estado: EstadoInscripcion; loteRef: string | null; motivo: string | null }

/** Archivo de inscripción generado con la plantilla del banco. Va en base64 porque la plantilla define su codificación; ver {@link bytesDeBase64}. */
export interface ArchivoInscripcion { archivo_nombre: string; contenido_base64: string; sha256: string | null; mime: string | null; cuentas: number }

// ── Extractos ────────────────────────────────────────────────────────────────

export interface MovimientoPrevio { fecha: string; descripcion: string | null; referencia: string | null; valor: number; saldo: number | null; nueva: boolean }

export interface PreviaExtracto {
  formato: string | null;
  leidas: number;
  nuevas: number;
  repetidas: number;
  /** Totales de los movimientos nuevos de todo el archivo; `movimientos` solo trae las primeras 200 filas. */
  entradas: number;
  salidas: number;
  errores: string[];
  advertencias: string[];
  desde: string | null;
  hasta: string | null;
  movimientos: MovimientoPrevio[];
}

export interface ResumenSugerencias { pendientes: number; con_sugerencia: number; alta: number; media: number; baja: number; combinaciones: number; error?: string }

export interface CargaExtracto {
  estado: string | null;
  extracto_id: string | null;
  archivo_id: string | null;
  formato: string | null;
  leidas: number;
  nuevas: number;
  repetidas: number;
  errores: string[];
  advertencias: string[];
  desde: string | null;
  hasta: string | null;
  saldo_inicial: number | null;
  saldo_final: number | null;
  sugerencias: ResumenSugerencias | null;
}

// ── Conciliación con sugerencias ─────────────────────────────────────────────

export type NivelSugerencia = 'ALTA' | 'MEDIA' | 'BAJA';

export interface LineaLibroSugerida { id: string; numero: string | null; fecha: string; descripcion: string | null; documento_ref: string | null; valor: number }

export interface OpcionSugerida {
  id: string;
  tipo: 'UNO_A_UNO' | 'COMBINACION' | 'IA';
  rango: number;
  puntaje: number;
  nivel: NivelSugerencia;
  ambigua: boolean | number;
  diferencia: number;
  explicacion: string | null;
  desglose: Record<string, number | null> | null;
  libro: LineaLibroSugerida[];
}

export interface LineaExtractoSugerida { id: string; fecha: string; descripcion: string | null; referencia: string | null; valor: number }
export interface GrupoSugerencias { extracto: LineaExtractoSugerida; opciones: OpcionSugerida[] }

export interface MetricasConciliacion { por_estado: { estado: string; nivel: string; n: number }[]; confirmadas: number; rechazadas: number; precision: number | null; pendientes_extracto: number }

export interface Aprendizaje { patron: string; destino: string; destino_nombre: string | null; confirmaciones: number; rechazos: number; ultima_en: string | null; ultima_por: string | null }

export interface ResultadoConfirmarVarias { confirmadas: number; resultados: { id: string; ok: boolean; match_id?: string | null; motivo?: string | null }[] }

// ── Consentimientos (finanzas abiertas) ──────────────────────────────────────

export type Alcance = 'SALDOS' | 'MOVIMIENTOS' | 'INICIACION_PAGOS';

export interface Consentimiento {
  id: string;
  bank_account_id: string | null;
  entidad_codigo: string;
  entidad_nombre: string | null;
  receptor: string;
  alcances: string[];
  finalidad: string | null;
  estado: string;
  estado_efectivo: string;
  otorgado_en: string | null;
  vence_en: string | null;
  revocado_en: string | null;
  evidencia_ref: string | null;
  referencia_externa: string | null;
  banco_nombre: string | null;
  cuenta_numero: string | null;
}

export interface ConsentimientoIn {
  bankAccountId: string | null;
  entidadCodigo: string;
  entidadNombre: string | null;
  receptor: string;
  alcances: Alcance[];
  finalidad: string;
  normaRef: string | null;
}

// ── Registro de plantillas bancarias ─────────────────────────────────────────

export type UsoPlantilla = 'PAGOS' | 'INSCRIPCION' | 'RESPUESTA' | 'EXTRACTO' | 'RECAUDO';

export interface PlantillaBancaria {
  /** Con `codigo` y `uso`, null en la fila de un banco sin instructivo (estado SIN_ESPECIFICACION). */
  familia: string | null;
  codigo: string | null;
  nombre: string;
  /** null en las plantillas generales de FinCore (banco_nombre «FinCore»). */
  banco_codigo: string | null;
  banco_nombre: string | null;
  uso: UsoPlantilla | null;
  /** VIGENTE si es usable; si no, el código del estado operativo (p. ej. PLANTILLA_PENDIENTE) o SIN_ESPECIFICACION. */
  estado: string;
  usable: boolean | number;
  motivo: string | null;
  fuente: string | null;
  pedir_al_banco: string[] | null;
}

// ── Catálogos de presentación ────────────────────────────────────────────────

export interface InfoEstado { nombre: string; chip: string; icono: string; ayuda: string }

export const ESTADOS_COMUNES: Record<EstadoComun, InfoEstado> = {
  EN_APROBACION: { nombre: 'En aprobación', chip: 'fin-chip fin-chip--warn', icono: 'how_to_reg', ayuda: 'Faltan aprobaciones en Contabilidad: aún no sale al banco.' },
  APROBADO: { nombre: 'Aprobado · por entregar', chip: 'fin-chip fin-chip--info', icono: 'verified', ayuda: 'Listo para generar el archivo o entregarlo por API.' },
  ENTREGADO: { nombre: 'Entregado al banco', chip: 'fin-chip fin-chip--violeta', icono: 'outbox', ayuda: 'El banco tiene el lote; falta su respuesta.' },
  EN_PROCESO: { nombre: 'En proceso en el banco', chip: 'fin-chip fin-chip--violeta', icono: 'hourglass_top', ayuda: 'El banco lo está procesando.' },
  INCIERTO: { nombre: 'Incierto', chip: 'fin-chip fin-chip--danger', icono: 'help', ayuda: 'No se sabe si el banco lo recibió: consulte antes de hacer cualquier otra cosa. Nunca se reenvía a ciegas.' },
  NO_RECIBIDO: { nombre: 'No recibido', chip: 'fin-chip fin-chip--warn', icono: 'cancel_schedule_send', ayuda: 'El banco confirma que no lo tiene: se puede volver a entregar o anular.' },
  PAGADO: { nombre: 'Pagado', chip: 'fin-chip fin-chip--ok', icono: 'task_alt', ayuda: 'El banco reporta todos los pagos. Si aún se puede aplicar la respuesta, todavía no hay nada en libros.' },
  PAGADO_PARCIAL: { nombre: 'Pagado parcial', chip: 'fin-chip fin-chip--ok', icono: 'rule', ayuda: 'Una parte pagada, el resto rechazado o sin respuesta. Si aún se puede aplicar la respuesta, todavía no hay nada en libros.' },
  RECHAZADO: { nombre: 'Rechazado', chip: 'fin-chip fin-chip--danger', icono: 'block', ayuda: 'El banco rechazó todos los pagos.' },
  ANULADO: { nombre: 'Anulado', chip: 'fin-chip', icono: 'block', ayuda: 'Anulado en Contabilidad: no se paga.' },
};

export const ORDEN_ESTADOS: EstadoComun[] = ['EN_APROBACION', 'APROBADO', 'ENTREGADO', 'EN_PROCESO', 'INCIERTO', 'NO_RECIBIDO', 'PAGADO', 'PAGADO_PARCIAL', 'RECHAZADO', 'ANULADO'];

export function estadoComun(e: string | null | undefined): InfoEstado {
  return ESTADOS_COMUNES[e as EstadoComun] ?? { nombre: e ?? '—', chip: 'fin-chip', icono: 'help', ayuda: '' };
}

export const NIVELES: Record<NivelSugerencia, { nombre: string; chip: string; ayuda: string }> = {
  ALTA: { nombre: 'Alta', chip: 'fin-chip fin-chip--ok', ayuda: 'Mismo valor y mucha evidencia a favor. Aun así, la confirma usted.' },
  MEDIA: { nombre: 'Media', chip: 'fin-chip fin-chip--warn', ayuda: 'Es probable, pero revise el desglose antes de confirmar.' },
  BAJA: { nombre: 'Baja', chip: 'fin-chip', ayuda: 'Poca evidencia: revísela con cuidado.' },
};

export const ESTADOS_INSCRIPCION: Record<EstadoInscripcion, { nombre: string; chip: string }> = {
  PENDIENTE: { nombre: 'Pendiente', chip: 'fin-chip fin-chip--warn' },
  INSCRITA: { nombre: 'Inscrita', chip: 'fin-chip fin-chip--ok' },
  RECHAZADA: { nombre: 'Rechazada', chip: 'fin-chip fin-chip--danger' },
};

export const ESTADOS_CONSENTIMIENTO: Record<string, { nombre: string; chip: string }> = {
  SOLICITADO: { nombre: 'Solicitado', chip: 'fin-chip fin-chip--warn' },
  OTORGADO: { nombre: 'Vigente', chip: 'fin-chip fin-chip--ok' },
  VENCIDO: { nombre: 'Vencido', chip: 'fin-chip fin-chip--danger' },
  REVOCADO: { nombre: 'Revocado', chip: 'fin-chip' },
  RECHAZADO: { nombre: 'Rechazado', chip: 'fin-chip' },
};

export const ALCANCES: { codigo: Alcance; nombre: string }[] = [
  { codigo: 'SALDOS', nombre: 'Consultar saldos' },
  { codigo: 'MOVIMIENTOS', nombre: 'Traer movimientos' },
  { codigo: 'INICIACION_PAGOS', nombre: 'Iniciar pagos' },
];

export const USOS_PLANTILLA: Record<string, string> = {
  PAGOS: 'Archivo de pagos', INSCRIPCION: 'Inscripción de cuentas', RESPUESTA: 'Respuesta del banco', EXTRACTO: 'Extracto', RECAUDO: 'Recaudo',
};

/** Reglas del puntaje de una sugerencia, en el orden en que se muestran. */
export const REGLAS_PUNTAJE: { clave: string; nombre: string }[] = [
  { clave: 'monto', nombre: 'Valor' },
  { clave: 'fecha', nombre: 'Fecha' },
  { clave: 'referencia', nombre: 'Referencia' },
  { clave: 'documento', nombre: 'Documento del tercero' },
  { clave: 'descripcion', nombre: 'Descripción' },
  { clave: 'aprendizaje', nombre: 'Lo aprendido' },
];

// ── Utilidades ───────────────────────────────────────────────────────────────

export function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/** Booleano del servidor (MySQL devuelve 0/1 en columnas calculadas). */
export function si(v: unknown): boolean {
  return v === true || v === 1 || v === '1' || v === 'true';
}

/** Capacidades del canal: el record de ms-fincore serializado en snake_case. */
export function leerCapacidades(c: Record<string, unknown> | null | undefined): Capacidades {
  const x: Record<string, unknown> = c ?? {};
  return {
    entregaLotes: si(x['entrega_lotes']),
    consultaEstado: si(x['consulta_estado']),
    movimientos: si(x['movimientos']),
    // Así serializa Jackson pagoALlave en snake_case.
    pagoALlave: si(x['pago_allave']),
    descripcion: typeof x['descripcion'] === 'string' ? (x['descripcion'] as string) : null,
  };
}

/** Código de negocio de un 422 de ms-fincore ({ok:false, codigo, message}). */
export function codigoError(e: unknown): string | null {
  const c = (e as { error?: { codigo?: unknown } } | null)?.error?.codigo;
  return typeof c === 'string' ? c : null;
}

export function estadoHttp(e: unknown): number {
  return num((e as { status?: unknown } | null)?.status);
}

/** El servidor frenó la entrega porque hay advertencias sin aceptar (422 ADVERTENCIAS). */
export function pideAceptarAdvertencias(e: unknown): boolean {
  if (codigoError(e) === 'ADVERTENCIAS') return true;
  const m = (e as { error?: { message?: unknown } } | null)?.error?.message;
  return estadoHttp(e) === 422 && typeof m === 'string' && /advertencias/i.test(m);
}

/** Fecha corta que tolera ISO o epoch en milisegundos. */
export function dia(v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'number') return fechaCorta(new Date(v).toISOString());
  return fechaCorta(v);
}

/** Fecha y hora que tolera ISO o epoch en milisegundos. */
export function momento(v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === '') return '—';
  return fechaHora(typeof v === 'number' ? new Date(v).toISOString() : v);
}

export function tipoCuentaTexto(t: string | null | undefined): string {
  return t === 'AHORROS' ? 'Ahorros' : t === 'CORRIENTE' ? 'Corriente' : (t ?? '');
}

export function textoCuenta(c: { banco_nombre: string | null; banco_codigo?: string | null; numero: string; tipo?: string | null }): string {
  return `${c.banco_nombre ?? c.banco_codigo ?? 'Banco'} · ${tipoCuentaTexto(c.tipo)} ${c.numero}`.replace(/\s+/g, ' ').trim();
}

/** Los bytes exactos que generó el servidor: pasar por texto los convertiría a UTF-8 y correría las posiciones de un ancho fijo. */
export function bytesDeBase64(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer as ArrayBuffer;
}

export function descargarBytes(bytes: ArrayBuffer, nombre: string, mime: string | null | undefined): void {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime || 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Lista HTML (escapada) de hallazgos para un diálogo SweetAlert. */
export function listaHallazgos(hs: Hallazgo[], escapar: (t: string) => string): string {
  return `<ul style="margin:4px 0 0;padding-left:18px;max-height:180px;overflow:auto">${hs.map(h =>
    `<li>${h.referencia ? `<b>${escapar(h.referencia)}</b>: ` : ''}${escapar(h.mensaje ?? h.codigo ?? '')}</li>`).join('')}</ul>`;
}
