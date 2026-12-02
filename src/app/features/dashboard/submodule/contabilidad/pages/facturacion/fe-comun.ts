import { firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { Tercero } from '../../core/fincore.models';
import { fechaCorta, pesos } from '../../core/formato';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';

/**
 * Facturación electrónica [FE-*] · contratos del backend (JSON snake_case de
 * FacturacionService) y utilidades compartidas por el tablero, la lista, el editor, la página
 * del documento y la configuración: etiquetas de estado, RADIAN, el flujo de emisión con su
 * resultado, la entrega, los eventos RADIAN y la descarga del XML.
 */

export const RUTA_FE = '/dashboard/contabilidad/facturacion';

// ── Contratos del backend ────────────────────────────────────────────────────

export type TipoFe = 'FACTURA' | 'NOTA_CREDITO' | 'NOTA_DEBITO' | 'DOC_SOPORTE';
export type Impuesto = 'IVA_GENERAL' | 'IVA_REDUCIDO' | 'EXENTO' | 'EXCLUIDO';

/** Fila de GET /facturacion/documentos. */
export interface DocFeFila {
  id: string;
  tipo: TipoFe;
  modo: string | null;
  ambiente: string | null;
  estado: string;
  radian_estado: string | null;
  numero: string | null;
  fecha_emision: string;
  vencimiento: string | null;
  subtotal: number;
  iva: number;
  total: number;
  cufe_cude: string | null;
  origen: string | null;
  periodo_servicio: string | null;
  usuaria: string | null;
  rechazo_codigos: string | null;
  /** Numerado que ya no puede salir (numeración vencida o documento soporte fuera de fecha): se puede descartar. */
  sin_salida?: string | null;
  entry_id: string | null;
  creado_en: string | null;
  cliente_id: string;
  cliente_nombre: string;
  cliente_documento: string;
}

export interface LineaFe {
  id: string;
  linea: number;
  producto_id: string | null;
  codigo: string | null;
  descripcion: string;
  cantidad: number;
  unidad: string | null;
  precio_unitario: number;
  /** Lo que dice el XML: sale a precio neto si dos decimales no reproducen el descuento. */
  precio_xml?: string;
  descuento_xml?: string | null;
  descuento: number;
  subtotal: number;
  base_impuesto: number | null;
  impuesto: Impuesto | string | null;
  tarifa: number | null;
  valor_impuesto: number;
  total: number;
  cuenta_ingreso: string | null;
  cc: string | null;
  usuaria: string | null;
  puesto: string | null;
}

export interface EventoFe {
  tipo: string;
  codigo_radian: string | null;
  fecha: string;
  detalle: string | null;
  actor: string | null;
}

export interface ResolucionDoc {
  numero_resolucion: string | null;
  fecha_resolucion: string | null;
  prefijo: string | null;
  rango_desde: number;
  rango_hasta: number;
  vigencia_desde: string;
  vigencia_hasta: string;
  ambiente: string | null;
}

/** GET /facturacion/documentos/{id} (también lo devuelven guardar, emitir, entregar, RADIAN y nota crédito). */
export interface DocFe {
  id: string;
  tipo: TipoFe;
  modo: string | null;
  ambiente: string | null;
  estado: string;
  radian_estado: string | null;
  cliente_id: string;
  fecha_emision: string;
  hora_emision: string | null;
  vencimiento: string | null;
  forma_pago: string | null;
  medio_pago: string | null;
  moneda: string | null;
  resolucion_id: string | null;
  prefijo: string | null;
  consecutivo: number | null;
  numero: string | null;
  subtotal: number;
  descuentos: number;
  base_gravable: number;
  iva: number;
  inc: number;
  ica: number;
  total: number;
  aiu_json: string | null;
  cufe_cude: string | null;
  cufe_cadena: string | null;
  track_id: string | null;
  xml_sha256: string | null;
  qr_texto: string | null;
  respuesta_json: string | null;
  rechazo_codigos: string | null;
  sin_salida?: string | null;
  entregado_en: string | null;
  entregado_a: string | null;
  entry_id: string | null;
  referencia_id: string | null;
  concepto_correccion: string | null;
  observaciones: string | null;
  origen: string | null;
  source_id: string | null;
  usuaria: string | null;
  contrato_id: string | null;
  periodo_servicio: string | null;
  creado_por: string | null;
  creado_en: string | null;
  emitido_en: string | null;
  emitido_por: string | null;
  aceptado_en: string | null;
  lineas: LineaFe[];
  eventos: EventoFe[];
  cliente: Tercero;
  resolucion?: ResolucionDoc;
  referencia?: { id: string; numero: string | null; cufe_cude: string | null; total: number; fecha_emision: string };
  notas: { id: string; tipo: TipoFe; numero: string | null; estado: string; total: number; fecha_emision: string }[];
}

/** GET /facturacion/resoluciones (con consumo y alerta calculados por el servidor). */
export interface ResolucionFe extends ResolucionDoc {
  id: string;
  tipo_documento: string;
  siguiente: number;
  clave_tecnica_ref: string | null;
  sede: string | null;
  activa: boolean;
  creado_en: string | null;
  creado_por: string | null;
  creado_por_ref: string | null;
  activada_por: string | null;
  activada_en: string | null;
  consumo_pct?: number;
  disponibles?: number;
  dias_para_vencer?: number;
  alerta?: 'OK' | 'ALERTA' | 'CRITICA';
}

export interface ProductoFe {
  id: string;
  codigo: string;
  nombre: string;
  descripcion: string | null;
  unspsc: string | null;
  unidad: string | null;
  precio: number;
  impuesto: Impuesto;
  cuenta_ingreso: string | null;
  cc: string | null;
  activo: boolean;
  creado_en: string | null;
}

export interface ContratoFe {
  id: string;
  cliente_id: string;
  codigo: string;
  descripcion: string | null;
  recurrencia: string | null;
  dia_facturacion: number | null;
  producto_id: string | null;
  cantidad: number;
  tarifa: number;
  aiu_admin_pct: number | null;
  aiu_imprevistos_pct: number | null;
  aiu_utilidad_pct: number | null;
  usuaria: string | null;
  vigente_desde: string | null;
  vigente_hasta: string | null;
  activo: boolean;
  ultimo_periodo: string | null;
  creado_en: string | null;
  cliente_nombre: string;
  cliente_nit: string;
  /** FIJA = factura la tarifa · NOMINA_EST = costo real de la nómina de la usuaria + AIU [FE-07]. */
  modalidad?: 'FIJA' | 'NOMINA_EST' | string | null;
  cuenta_aiu?: string | null;
}

/** Fila del anexo por trabajador de una factura de nómina EST. */
export interface FilaAnexo {
  documento: string;
  nombre: string;
  cc: string | null;
  sede: string | null;
  devengado: number;
  aportes: number;
  prestaciones: number;
  costo: number;
  aiu: number;
  total: number;
}

export interface AnexoFe {
  documento: { id: string; numero: string | null; usuaria: string | null };
  liquidacion_id?: string | null;
  trabajadores: number;
  filas: FilaAnexo[];
  totales: Partial<Record<'devengado' | 'aportes' | 'prestaciones' | 'costo' | 'aiu' | 'total', number>>;
}

export interface ConfigFe {
  company_id: string;
  modo: 'SIMULADO' | 'PROVEEDOR' | 'PROPIO' | string;
  ambiente: 'HABILITACION' | 'PRODUCCION' | string;
  proveedor_nombre: string | null;
  proveedor_url: string | null;
  proveedor_credencial_ref: string | null;
  software_id: string | null;
  software_pin_ref: string | null;
  test_set_id: string | null;
  certificado_ref: string | null;
  certificado_titular: string | null;
  certificado_vence: string | null;
  correo_remitente: string | null;
  /** Tributo de la empresa en el XML: 01 IVA, 04 INC, ZA IVA e INC, ZZ no aplica. Sin él no sale el AttachedDocument en canales reales. */
  tributo_emisor: string | null;
  /** Fabricante del software: lo exige el documento equivalente POS. */
  fabricante_nombre: string | null;
  fabricante_razon_social: string | null;
  fabricante_software: string | null;
  cuenta_cartera: string | null;
  cuenta_iva: string | null;
  leyendas: string | null;
  activo_produccion: boolean;
  cambio_pendiente_json: string | null;
  cambio_solicitado_por: string | null;
  cambio_solicitado_por_ref: string | null;
  cambio_solicitado_en: string | null;
  actualizado_en: string | null;
  actualizado_por: string | null;
}

export interface TableroFe {
  hoy: { n: number; valor: number };
  mes: { n: number; valor: number };
  por_estado: { estado: string; n: number; valor: number }[];
  por_radian: { radian_estado: string; n: number }[];
  aceptacion_primera: { enviados: number; a_la_primera: number | null };
  rechazos_por_codigo: { codigo: string; n: number }[];
  pendientes_entrega: number;
  sin_acuse: number;
  en_contingencia: number;
  resoluciones: ResolucionFe[];
  por_cliente: { cliente_id: string; nombre: string; n: number; valor: number }[];
  por_mes: { mes: string; n: number; valor: number }[];
}

/** Respuesta del canal guardada en respuesta_json (tras emitir) o parámetros usados (borrador). */
export interface RespuestaCanal {
  estado?: string;
  track_id?: string | null;
  codigos?: string[];
  mensajes?: string[];
  crudo?: Record<string, unknown>;
  parametros?: Record<string, { version_id?: string; valor?: string; norma?: string }>;
}

// ── Etiquetas ────────────────────────────────────────────────────────────────

export type Tono = 'ok' | 'warn' | 'danger' | 'info' | 'violet' | 'neutro';

export const ESTADOS_FE: { valor: string; texto: string; tono: Tono; icono: string }[] = [
  { valor: 'BORRADOR', texto: 'Borrador', tono: 'warn', icono: 'edit_note' },
  { valor: 'VALIDADO', texto: 'Validado', tono: 'info', icono: 'rule' },
  { valor: 'NUMERADO', texto: 'Numerado', tono: 'info', icono: 'pin' },
  { valor: 'FIRMADO', texto: 'Firmado', tono: 'info', icono: 'draw' },
  { valor: 'ENVIADO', texto: 'Enviado', tono: 'info', icono: 'send' },
  { valor: 'ACEPTADO_DIAN', texto: 'Aceptado', tono: 'ok', icono: 'verified' },
  { valor: 'RECHAZADO_DIAN', texto: 'Rechazado', tono: 'danger', icono: 'gpp_bad' },
  { valor: 'EN_CONTINGENCIA', texto: 'En contingencia', tono: 'violet', icono: 'cloud_off' },
  { valor: 'CONTABILIZADO', texto: 'Contabilizado', tono: 'ok', icono: 'task_alt' },
  { valor: 'ENTREGADO_CLIENTE', texto: 'Entregado', tono: 'ok', icono: 'forward_to_inbox' },
  { valor: 'ANULADO_NC', texto: 'Anulado con NC', tono: 'neutro', icono: 'block' },
  { valor: 'DESCARTADO', texto: 'Descartado', tono: 'neutro', icono: 'delete' },
];

export const TIPOS_FE: { valor: TipoFe; texto: string; corto: string; titulo: string }[] = [
  { valor: 'FACTURA', texto: 'Factura', corto: 'FV', titulo: 'Factura electrónica de venta' },
  { valor: 'NOTA_CREDITO', texto: 'Nota crédito', corto: 'NC', titulo: 'Nota crédito electrónica' },
  { valor: 'NOTA_DEBITO', texto: 'Nota débito', corto: 'ND', titulo: 'Nota débito electrónica' },
  { valor: 'DOC_SOPORTE', texto: 'Documento soporte', corto: 'DS', titulo: 'Documento soporte electrónico' },
];

export const IMPUESTOS: { valor: Impuesto; texto: string; corto: string }[] = [
  { valor: 'IVA_GENERAL', texto: 'IVA tarifa general', corto: 'IVA gral.' },
  { valor: 'IVA_REDUCIDO', texto: 'IVA tarifa reducida', corto: 'IVA red.' },
  { valor: 'EXENTO', texto: 'Exento (tarifa 0 %)', corto: 'Exento' },
  { valor: 'EXCLUIDO', texto: 'Excluido de IVA', corto: 'Excluido' },
];

/** Formas de pago DIAN (el backend guarda el código). */
export const FORMAS_PAGO = [
  { valor: '1', texto: 'Contado' },
  { valor: '2', texto: 'Crédito' },
];

/** Medios de pago más usados (sin medio el XML lleva ZZZ). */
export const MEDIOS_PAGO = [
  { valor: '', texto: 'Sin especificar (acuerdo mutuo)' },
  { valor: '10', texto: 'Efectivo' },
  { valor: '20', texto: 'Cheque' },
  { valor: '42', texto: 'Consignación bancaria' },
  { valor: '47', texto: 'Transferencia débito bancaria' },
  { valor: '48', texto: 'Tarjeta crédito' },
  { valor: '49', texto: 'Tarjeta débito' },
];

/** Conceptos de corrección de la nota crédito (anexo técnico DIAN). */
export const CONCEPTOS_NC = [
  { valor: '1', texto: 'Devolución parcial de los bienes o no aceptación parcial del servicio' },
  { valor: '2', texto: 'Anulación de la factura electrónica' },
  { valor: '3', texto: 'Rebaja o descuento parcial o total' },
  { valor: '4', texto: 'Ajuste de precio' },
  { valor: '5', texto: 'Descuento comercial por pronto pago' },
  { valor: '6', texto: 'Descuento comercial por volumen de ventas' },
];

export const TIPOS_DOC_ID: Record<string, string> = {
  '11': 'Registro civil', '12': 'Tarjeta de identidad', '13': 'Cédula', '21': 'Tarjeta de extranjería', '22': 'Cédula de extranjería',
  '31': 'NIT', '41': 'Pasaporte', '42': 'Doc. de identificación extranjero', '47': 'PEP', '50': 'NIT de otro país', '91': 'NUIP',
};

export const ORIGENES_FE: Record<string, string> = {
  MANUAL: 'Manual', CONTRATO: 'Contrato recurrente', API: 'API', EXCEL: 'Excel', EVENTO: 'Evento', NOMINA: 'Nómina EST',
};

export const MODOS_FE: Record<string, { texto: string; corto: string }> = {
  SIMULADO: { texto: 'Simulado (habilitación sin proveedor)', corto: 'Simulado' },
  PROVEEDOR: { texto: 'Modo A · proveedor tecnológico', corto: 'Modo A · proveedor' },
  PROPIO: { texto: 'Modo B · software propio', corto: 'Modo B · propio' },
};

export interface EventoRadian { codigo: string; nombre: string; resultado: string; icono: string; ayuda: string; automatico?: boolean }

export const EVENTOS_RADIAN: EventoRadian[] = [
  { codigo: '030', nombre: 'Acuse de recibo de la factura', resultado: 'ACUSE', icono: 'mark_email_read',
    ayuda: 'El cliente confirma que recibió la factura electrónica.' },
  { codigo: '032', nombre: 'Recibo del bien o prestación del servicio', resultado: 'RECIBO', icono: 'inventory',
    ayuda: 'El cliente confirma que recibió el bien o que el servicio se prestó.' },
  { codigo: '033', nombre: 'Aceptación expresa', resultado: 'ACEPTADA', icono: 'verified',
    ayuda: 'El cliente acepta la factura: queda como título valor.' },
  { codigo: '031', nombre: 'Reclamo de la factura', resultado: 'RECLAMADA', icono: 'report',
    ayuda: 'El cliente rechaza la factura (en todo o en parte). Normalmente se corrige con una nota crédito.' },
  { codigo: '034', nombre: 'Aceptación tácita', resultado: 'ACEPTADA_TACITA', icono: 'schedule', automatico: true,
    ayuda: 'La registra el sistema solo si pasan los días hábiles del parámetro sin reclamo después del recibo (032).' },
];

export const RADIAN_ESTADOS: Record<string, { texto: string; tono: Tono }> = {
  SIN_EVENTOS: { texto: 'Sin eventos', tono: 'neutro' },
  ACUSE: { texto: 'Acuse (030)', tono: 'info' },
  RECIBO: { texto: 'Recibido (032)', tono: 'info' },
  ACEPTADA: { texto: 'Aceptada (033)', tono: 'ok' },
  ACEPTADA_TACITA: { texto: 'Aceptada tácita (034)', tono: 'ok' },
  RECLAMADA: { texto: 'Reclamada (031)', tono: 'danger' },
};

/** Rechazos traducidos con acción sugerida [FE-16]. Los SIM-* son del canal simulado, no de la DIAN. */
export const RECHAZOS: Record<string, { texto: string; accion: string }> = {
  'SIM-DV': { texto: 'El dígito de verificación del NIT del adquiriente no corresponde.', accion: 'Corrija el NIT o el DV del cliente en Terceros y reintente la emisión.' },
  'SIM-LINEAS': { texto: 'El documento no tiene líneas.', accion: 'Un documento emitido no se edita: anúlelo con nota crédito y facture de nuevo.' },
  'SIM-CUFE': { texto: 'El CUFE/CUDE no es un SHA-384 válido.', accion: 'Reintente la emisión; si persiste, repórtelo a soporte.' },
  'SIM-FIRMA': { texto: 'El documento no está firmado.', accion: 'Revise el modo y el certificado en Configuración y reintente.' },
  PROVEEDOR_NO_CONFIGURADO: { texto: 'El proveedor tecnológico no está configurado.', accion: 'Registre URL y credencial del proveedor en Configuración → Modo y ambiente.' },
  MODO_B_NO_HABILITADO: { texto: 'El software propio aún no está habilitado ante la DIAN.', accion: 'Use el modo simulado o el proveedor mientras termina la habilitación.' },
};

// ── Funciones de presentación ────────────────────────────────────────────────

export function estadoFe(e: string | null | undefined) {
  return ESTADOS_FE.find(x => x.valor === e) ?? { valor: e ?? '', texto: titular(e ?? '—'), tono: 'neutro' as Tono, icono: 'help' };
}

export function textoEstadoFe(e: string | null | undefined): string {
  return estadoFe(e).texto;
}

export function tonoEstadoFe(e: string | null | undefined): Tono {
  return estadoFe(e).tono;
}

export function tipoFe(t: string | null | undefined) {
  return TIPOS_FE.find(x => x.valor === t) ?? { valor: (t ?? 'FACTURA') as TipoFe, texto: titular(t ?? ''), corto: t ?? '', titulo: titular(t ?? '') };
}

export function textoRadian(r: string | null | undefined): string {
  return RADIAN_ESTADOS[r ?? '']?.texto ?? titular(r ?? '—');
}

export function tonoRadian(r: string | null | undefined): Tono {
  return RADIAN_ESTADOS[r ?? '']?.tono ?? 'neutro';
}

export function textoImpuesto(i: string | null | undefined): string {
  return IMPUESTOS.find(x => x.valor === i)?.texto ?? (i ?? '—');
}

export function textoFormaPago(f: string | null | undefined): string {
  return FORMAS_PAGO.find(x => x.valor === f)?.texto ?? (f ?? '—');
}

export function textoMedioPago(m: string | null | undefined): string {
  if (!m) return 'Acuerdo mutuo';
  return MEDIOS_PAGO.find(x => x.valor === m)?.texto ?? m;
}

export function textoConcepto(c: string | null | undefined): string {
  return CONCEPTOS_NC.find(x => x.valor === c)?.texto ?? (c ?? '—');
}

export function textoModo(m: string | null | undefined): string {
  return MODOS_FE[m ?? '']?.corto ?? (m ?? '—');
}

export function textoAmbiente(a: string | null | undefined): string {
  return a === 'PRODUCCION' ? 'Producción' : a === 'HABILITACION' ? 'Habilitación' : (a ?? '—');
}

/** Clase de chip (fin-comun.css) para un tono. */
export function chip(t: Tono): string {
  switch (t) {
    case 'ok': return 'fin-chip fin-chip--ok';
    case 'warn': return 'fin-chip fin-chip--warn';
    case 'danger': return 'fin-chip fin-chip--danger';
    case 'info': return 'fin-chip fin-chip--info';
    case 'violet': return 'fin-chip fin-chip--violeta';
    default: return 'fin-chip';
  }
}

export function chipEstadoFe(e: string | null | undefined): string {
  return chip(tonoEstadoFe(e));
}

export function chipRadian(r: string | null | undefined): string {
  return chip(tonoRadian(r));
}

/** «Factura SETT10», «Nota crédito NC1», «Borrador de factura». */
export function nombreDoc(d: { tipo: string; numero: string | null }): string {
  const t = tipoFe(d.tipo).texto;
  return d.numero ? `${t} ${d.numero}` : `Borrador de ${t.toLowerCase()}`;
}

export function titular(t: string): string {
  const s = (t ?? '').toLowerCase().replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function num(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/** Redondeo a centavos (como Dinero.de del servidor). */
export function r2(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

/** Redondeo a pesos enteros (como Dinero.redondearPeso del servidor). */
export function r0(v: number): number {
  return Math.round(v + Number.EPSILON);
}

/** Estados en los que el documento ya tiene número y CUFE. */
export function emitido(d: { cufe_cude: string | null; numero?: string | null }): boolean {
  return !!d.cufe_cude;
}

/** Sin emitir todavía (puede tener número si es la corrección de un rechazado). */
export function esBorrador(estado: string): boolean {
  return estado === 'BORRADOR' || estado === 'VALIDADO';
}

/** Se abre en el editor: borradores y rechazados (se corrigen y reenvían con el MISMO número). */
export function editable(estado: string): boolean {
  return esBorrador(estado) || estado === 'RECHAZADO_DIAN';
}

/** Se puede descartar: borrador que nunca tuvo número (los numerados se corrigen y se reenvían), o numerado que ya no puede salir. */
export function descartable(d: { estado: string; numero: string | null; rechazo_codigos?: string | null; sin_salida?: string | null }): boolean {
  if (d.sin_salida) return true;
  // Regla 90 por un número que usó otro documento: reenviar repite el rechazo; es el único numerado que se descarta.
  if (d.numero && d.rechazo_codigos === '90' && (d.estado === 'RECHAZADO_DIAN' || esBorrador(d.estado))) return true;
  return esBorrador(d.estado) && !d.numero;
}

/** Se puede (re)intentar la emisión: borrador, rechazado (conserva su número) o en contingencia. */
export function emitible(estado: string): boolean {
  return ['BORRADOR', 'VALIDADO', 'RECHAZADO_DIAN', 'EN_CONTINGENCIA', 'NUMERADO'].includes(estado);
}

export function entregable(estado: string): boolean {
  return ['ACEPTADO_DIAN', 'CONTABILIZADO', 'ENTREGADO_CLIENTE'].includes(estado);
}

export function admiteNotaCredito(d: { tipo: string; cufe_cude: string | null; estado: string }): boolean {
  return d.tipo === 'FACTURA' && !!d.cufe_cude && d.estado !== 'ANULADO_NC';
}

export function admiteRadian(d: { tipo: string; cufe_cude: string | null; estado: string }): boolean {
  return d.tipo === 'FACTURA' && !!d.cufe_cude && d.estado !== 'ANULADO_NC';
}

/** Próximos eventos RADIAN posibles, en el orden en que la norma los espera. */
export function siguientesRadian(estado: string | null | undefined): EventoRadian[] {
  const e = (c: string) => EVENTOS_RADIAN.find(x => x.codigo === c) as EventoRadian;
  switch (estado ?? 'SIN_EVENTOS') {
    case 'SIN_EVENTOS': return [e('030')];
    case 'ACUSE': return [e('032'), e('031')];
    case 'RECIBO': return [e('033'), e('031')];
    default: return [];
  }
}

export function leerRespuesta(json: string | null | undefined): RespuestaCanal | null {
  if (!json) return null;
  try { return JSON.parse(json) as RespuestaCanal; } catch { return null; }
}

export function codigosRechazo(d: { rechazo_codigos: string | null }): string[] {
  return (d.rechazo_codigos ?? '').split(',').map(c => c.trim()).filter(Boolean);
}

/** Dígito de verificación DIAN (módulo 11), igual que Nit.dv del servidor. */
export function dvNit(numero: string): string | null {
  const n = (numero ?? '').replace(/\D/g, '');
  const pesos = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];
  if (!n || n.length > pesos.length) return null;
  let suma = 0;
  for (let i = 0; i < n.length; i++) suma += Number(n[n.length - 1 - i]) * pesos[i];
  const r = suma % 11;
  return String(r > 1 ? 11 - r : r);
}

export function sumarDias(iso: string, dias: number): string {
  const [a, m, d] = iso.substring(0, 10).split('-').map(Number);
  const f = new Date(a, m - 1, d + dias);
  return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;
}

export function ultimoDiaMes(anio: number, mes: number): string {
  return `${anio}-${String(mes).padStart(2, '0')}-${String(new Date(anio, mes, 0).getDate()).padStart(2, '0')}`;
}

/** Días entre hoy y una fecha ISO (negativo si ya pasó). */
export function diasHasta(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const [a, m, d] = iso.substring(0, 10).split('-').map(Number);
  const hoy = new Date();
  const h = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  return Math.round((new Date(a, m - 1, d).getTime() - h.getTime()) / 86400000);
}

// ── Acciones con diálogo (compartidas por lista, página y editor) ────────────

/**
 * Confirma y emite [FE-11]: toma el consecutivo, calcula el CUFE, firma, transmite y, si queda
 * aceptado, contabiliza. Los errores de validación se muestran dentro del mismo diálogo. Devuelve
 * el documento resultante (ya con su estado) o null si se canceló.
 */
export async function confirmarYEmitir(
  api: FincoreApi,
  d: { id: string; tipo: string; numero: string | null; estado: string; total: number; modo?: string | null; ambiente?: string | null },
  cliente?: string | null,
): Promise<DocFe | null> {
  const reintento = d.estado === 'RECHAZADO_DIAN' || d.estado === 'EN_CONTINGENCIA' || !!d.numero;
  const simulado = d.modo === 'SIMULADO';
  const r = await Swal.fire({
    icon: 'question',
    titleText: reintento ? `Reenviar ${d.numero ?? 'el documento'}` : `Emitir ${tipoFe(d.tipo).texto.toLowerCase()}`,
    html: `
      <div style="text-align:left;font-size:14px;line-height:1.5">
        ${cliente ? `<div><b>Cliente:</b> ${escapar(cliente)}</div>` : ''}
        <div><b>Total:</b> ${escapar(pesos(d.total, { decimales: true }))}</div>
        <p style="margin:10px 0 0">${reintento
          ? 'El documento conserva su número: se vuelve a transmitir sin consumir otro consecutivo.'
          : 'Se toma el siguiente consecutivo de la resolución activa, se calcula el CUFE y se transmite. Un documento emitido ya no se edita: se corrige con nota crédito.'}</p>
        ${d.modo ? `<p style="margin:8px 0 0;font-size:12.5px;opacity:.8">Canal: ${escapar(textoModo(d.modo))} · ambiente ${escapar(textoAmbiente(d.ambiente))}${simulado ? ' · sin valor ante la DIAN' : ''}.</p>` : ''}
      </div>`,
    showCancelButton: true,
    confirmButtonText: reintento ? 'Reenviar' : 'Emitir',
    cancelButtonText: 'Cancelar',
    showLoaderOnConfirm: true,
    allowOutsideClick: () => !Swal.isLoading(),
    preConfirm: async () => {
      try {
        return await firstValueFrom(api.feEmitir(d.id)) as DocFe;
      } catch (e) {
        Swal.showValidationMessage(mensajeError(e, 'No se pudo emitir'));
        return false;
      }
    },
  });
  if (!r.isConfirmed || !r.value) return null;
  const doc = r.value as DocFe;
  await mostrarResultadoEmision(doc);
  return doc;
}

/** Resultado de la emisión: número, CUFE y estado (aceptado, rechazado con motivos o contingencia). */
export async function mostrarResultadoEmision(doc: DocFe): Promise<void> {
  const resp = leerRespuesta(doc.respuesta_json);
  const cufe = doc.cufe_cude ? `<div style="margin-top:6px"><b>CUFE/CUDE:</b><br><code style="font-size:11px;word-break:break-all">${escapar(doc.cufe_cude)}</code></div>` : '';
  const cab = `<div><b>${escapar(nombreDoc(doc))}</b> · ${escapar(pesos(doc.total, { decimales: true }))}</div>`;
  if (['ACEPTADO_DIAN', 'CONTABILIZADO', 'ENTREGADO_CLIENTE'].includes(doc.estado)) {
    await Swal.fire({
      icon: 'success',
      titleText: `${tipoFe(doc.tipo).texto} ${doc.numero ?? ''} aceptada`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.5">${cab}${cufe}
        ${(resp?.mensajes ?? []).map(m => `<p style="margin:8px 0 0;font-size:12.5px">${escapar(m)}</p>`).join('')}
        ${doc.entry_id ? '<p style="margin:8px 0 0;font-size:12.5px">Quedó contabilizada (cartera, ingresos e IVA generado).</p>' : ''}</div>`,
      confirmButtonText: 'Listo',
    });
  } else if (doc.estado === 'RECHAZADO_DIAN') {
    const codigos = resp?.codigos?.length ? resp.codigos : codigosRechazo(doc);
    const items = codigos.map((c, i) => {
      const t = RECHAZOS[c];
      const msg = resp?.mensajes?.[i] ?? t?.texto ?? '';
      return `<li style="margin:0 0 6px"><code>${escapar(c)}</code> ${escapar(msg)}${t ? `<br><small>→ ${escapar(t.accion)}</small>` : ''}</li>`;
    }).join('');
    await Swal.fire({
      icon: 'error',
      titleText: `${doc.numero ?? 'Documento'} rechazado`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.45">${cab}<ul style="margin:10px 0 0;padding-left:18px">${items}</ul>
        <p style="margin:8px 0 0;font-size:12.5px">Conserva su número: corrija la causa y reintente desde la lista o la página del documento.</p></div>`,
      confirmButtonText: 'Entendido',
    });
  } else if (doc.estado === 'EN_CONTINGENCIA') {
    const ult = [...(doc.eventos ?? [])].reverse().find(e => e.tipo === 'CONTINGENCIA');
    await Swal.fire({
      icon: 'warning',
      titleText: `${doc.numero ?? 'Documento'} en contingencia`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.45">${cab}${cufe}
        <p style="margin:10px 0 0">${escapar(ult?.detalle ?? 'El canal de transmisión no respondió.')}</p>
        <p style="margin:8px 0 0;font-size:12.5px">Conserva su número y su CUFE; reintente la transmisión cuando el canal esté disponible.</p></div>`,
      confirmButtonText: 'Entendido',
    });
  } else {
    await Swal.fire({ icon: 'info', titleText: `Estado: ${textoEstadoFe(doc.estado)}`, html: cab });
  }
}

/** Registra la entrega al cliente (correo de facturación del tercero por defecto). */
export async function pedirEntrega(api: FincoreApi, d: { id: string; numero: string | null }, correo: string | null): Promise<DocFe | null> {
  const r = await Swal.fire({
    icon: 'question',
    titleText: `Entregar ${d.numero ?? 'documento'}`,
    text: 'Se registra la entrega al adquiriente (queda en la línea de tiempo del documento).',
    input: 'email',
    inputLabel: 'Correo del destinatario',
    inputValue: correo ?? '',
    inputPlaceholder: 'facturacion@cliente.com',
    validationMessage: 'Escriba un correo válido',
    showCancelButton: true,
    confirmButtonText: 'Registrar entrega',
    cancelButtonText: 'Cancelar',
    showLoaderOnConfirm: true,
    allowOutsideClick: () => !Swal.isLoading(),
    preConfirm: async (correoDestino: string) => {
      try {
        return await firstValueFrom(api.feEntregar(d.id, correoDestino)) as DocFe;
      } catch (e) {
        Swal.showValidationMessage(mensajeError(e, 'No se pudo registrar la entrega'));
        return false;
      }
    },
  });
  return r.isConfirmed && r.value ? (r.value as DocFe) : null;
}

/** Registra un evento RADIAN del adquiriente [FE-21]. El reclamo exige el motivo. */
export async function pedirRadian(api: FincoreApi, d: { id: string; numero: string | null }, ev: EventoRadian): Promise<DocFe | null> {
  const reclamo = ev.codigo === '031';
  const r = await Swal.fire({
    icon: reclamo ? 'warning' : 'question',
    titleText: `${ev.codigo} · ${ev.nombre}`,
    html: `<p style="margin:0;font-size:14px;line-height:1.45">${escapar(ev.ayuda)}</p>
      <p style="margin:8px 0 0;font-size:12.5px;opacity:.8">Factura ${escapar(d.numero ?? '')}. Registre el evento cuando el cliente lo haya emitido (llega por RADIAN).</p>`,
    input: 'textarea',
    inputLabel: reclamo ? 'Motivo del reclamo' : 'Detalle (opcional)',
    inputPlaceholder: reclamo ? 'Ej.: el servicio de agosto se facturó dos veces' : 'Referencia del evento, quién lo emitió…',
    showCancelButton: true,
    confirmButtonText: 'Registrar',
    cancelButtonText: 'Cancelar',
    showLoaderOnConfirm: true,
    allowOutsideClick: () => !Swal.isLoading(),
    preConfirm: async (detalle: string) => {
      if (reclamo && !detalle?.trim()) {
        Swal.showValidationMessage('Indique el motivo del reclamo');
        return false;
      }
      try {
        return await firstValueFrom(api.feRadian(d.id, ev.codigo, detalle?.trim() || undefined)) as DocFe;
      } catch (e) {
        Swal.showValidationMessage(mensajeError(e, 'No se pudo registrar el evento'));
        return false;
      }
    },
  });
  return r.isConfirmed && r.value ? (r.value as DocFe) : null;
}

/** Descarta un borrador sin número (queda fuera de la lista; la bitácora lo conserva). */
export async function pedirDescarte(api: FincoreApi, d: { id: string; numero: string | null; total: number; sin_salida?: string | null }, cliente?: string | null): Promise<boolean> {
  const r = await Swal.fire({
    icon: 'warning',
    titleText: d.numero ? `Descartar ${d.numero}` : 'Descartar el borrador',
    html: `<p style="font-size:14px;margin:0">${cliente ? `${escapar(cliente)} · ` : ''}${escapar(pesos(d.total, { decimales: true }))}</p>
      <p style="font-size:13px;margin:8px 0 0">${d.sin_salida
        ? `No se puede emitir: ${escapar(d.sin_salida)}. Sale de la lista y queda en la bitácora; emita un documento nuevo.`
        : d.numero
        ? 'La DIAN ya tiene ese número con otro documento: este nunca existió allí. Sale de la lista y queda en la bitácora; exprese la venta en un documento nuevo.'
        : 'No tiene número, así que no consume consecutivo. Sale de la lista y queda en la bitácora.'}</p>`,
    showCancelButton: true,
    confirmButtonText: 'Descartar',
    cancelButtonText: 'Cancelar',
    showLoaderOnConfirm: true,
    allowOutsideClick: () => !Swal.isLoading(),
    preConfirm: async () => {
      try {
        await firstValueFrom(api.feDescartarBorrador(d.id));
        return true;
      } catch (e) {
        Swal.showValidationMessage(mensajeError(e, 'No se pudo descartar'));
        return false;
      }
    },
  });
  return !!r.isConfirmed && !!r.value;
}

/** Liquidación de nómina de una factura EST: source_id = «<liquidación>:<usuaria>». */
export function liquidacionDe(d: { origen: string | null; source_id?: string | null }): string | null {
  if (d.origen !== 'NOMINA' || !d.source_id) return null;
  return d.source_id.split(':')[0] || null;
}

/** Descarga el anexo por trabajador en CSV (separador «;», para Excel en español). */
export function descargarAnexoCsv(api: FincoreApi, d: { id: string; numero: string | null; usuaria?: string | null }): void {
  api.feAnexoCsv(d.id).subscribe({
    next: blob => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `anexo-${d.numero ?? 'borrador'}${d.usuaria ? '-' + d.usuaria : ''}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    error: e => void Swal.fire({ icon: 'error', title: 'No se pudo descargar el anexo', text: mensajeError(e) }),
  });
}

/** Descarga el XML firmado (UBL 2.1) con el número como nombre. */
export function descargarXml(api: FincoreApi, d: { id: string; numero: string | null }): void {
  api.feXml(d.id).subscribe({
    next: blob => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${d.numero ?? d.id}.xml`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    error: e => void Swal.fire({ icon: 'error', title: 'No se pudo descargar el XML', text: mensajeError(e) }),
  });
}

/** Texto corto para avisos: «SETT10 del 24/09/2026». */
export function refDoc(d: { numero: string | null; fecha_emision: string }): string {
  return `${d.numero ?? 'borrador'} del ${fechaCorta(d.fecha_emision)}`;
}
