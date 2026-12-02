import { HttpClient, HttpContext, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '@/environments/environment';
import { SIN_REINTENTO_429 } from '../../../../../../core/interceptors/reintento-429.interceptor';
import type { DatosLibranza } from '../libranza/libranza-pdf';

/**
 * Cliente de la API nueva de tesorería para las pantallas de Autorizaciones
 * (`/gestion_tesoreria/v2/**`, ms-payroll; CONTRATO-TESORERIA.md §3.2–§3.4, §3.6 y §3.7).
 *
 * Todo va y viene en snake_case, tal como lo arma el servidor: estas interfaces lo respetan para
 * que ningún campo llegue `undefined` por un renombre a medio camino.
 *
 * Aquí no hay ni un tope ni una regla: el cupo, las cuotas máximas, el múltiplo y los rechazos
 * los decide el servidor (clave `condiciones` del panel y los códigos de error). Quién autoriza,
 * ejecuta o gira sale del JWT, nunca del cuerpo.
 *
 * Esta API no entra en la cola offline: sin red las llamadas fallan a la vista (estado 0).
 */

export type TipoOperacion = 'MERCADO' | 'FERIA' | 'CALAMIDAD' | 'PROGRAMADO' | 'OTRO';
export type FormaPago = 'EFECTIVO' | 'TRANSFERENCIA';

/** Sobre de toda lista paginada de la API v2 (`pagina` base 0). */
export interface Pagina<T> {
  items: T[];
  total: number;
  pagina: number;
  por_pagina: number;
}

// ── Panel de la persona (§3.2) ─────────────────────────────────────────────────────────────────

export interface EmpresaTemporal {
  clave: 'APOYO' | 'ALIANZA' | 'COMERCIALIZADORA' | string;
  razon_social: string;
  nit: string;
}

export interface PersonaPanel {
  nombre: string | null;
  codigo: string | null;
  temporal: string | null;
  finca: string | null;
  centro_costo: string | null;
  /** `YYYY-MM-DD` o `null` si la fecha guardada no se pudo interpretar. */
  ingreso: string | null;
  ingreso_texto: string | null;
  dias_trabajados: number | null;
  activo: boolean;
  bloqueado: boolean;
  observacion_bloqueo: string | null;
  empresa: EmpresaTemporal | null;
}

export interface ReglaPanel {
  codigo: string;
  nombre: string;
  estado: string;
  bloquea: boolean;
  mensaje: string | null;
}

export interface CupoPanel {
  aprobado: boolean;
  motivo: string | null;
  tope_aplicado: number | null;
  deuda_total: number | null;
  /** Autorizado y todavía sin recoger. */
  comprometido_pendiente: number | null;
  /** Compras hechas en la web que el escritorio aún no refleja en la deuda. */
  ejecutado_sin_reflejar: number | null;
  /** `false` (hoy): lo comprado sin reflejar es solo un aviso y NO resta del cupo; `true`: ya está restado. */
  ejecutado_sin_reflejar_resta_cupo?: boolean | null;
  /** Cupo que quedaría descontando lo comprado sin reflejar (lo manda el servidor mientras eso es solo aviso). */
  cupo_descontando_ejecutado?: number | null;
  cupo_disponible: number | null;
  /** T-A5 (24-nov): el cupo lo fija el precio del producto especial elegido. */
  cupo_del_producto?: number | null;
  con_excepcion_de_rol: boolean;
  reglas: ReglaPanel[];
  advertencias: string[];
  /**
   * Aditiva (R9 parte 2): extensión de cupo de mercado vigente que el cupo disponible YA incluye.
   * Se gasta con la siguiente autorización de Bono mercado. `null` o ausente si no hay.
   */
  extension?: ExtensionCupoPanel | null;
  /**
   * R4-T1 (reunión 27-nov, aditiva): de dónde sale la deuda que usa el cupo (`deuda_total` = `deuda_vigente.deuda`).
   * Ausente con un servidor anterior: la deuda es la del escritorio, como siempre.
   */
  deuda_vigente?: DeudaVigente | null;
  /** R4-T1: el resumen completo con el cupo («… = deuda $Y → cupo $Z»), ya redactado por el servidor. */
  cupo_texto?: string | null;
}

/** R4-T1: de dónde sale la deuda. `DESDE_INGRESO` = no hay desprendible del contrato vigente. */
export type FuenteDeuda = 'DESPRENDIBLE' | 'DESDE_INGRESO' | 'ESCRITORIO';

/** R4-T1: una operación EJECUTADA después del corte del desprendible (cuenta en la deuda por su valor ejecutado). */
export interface OperacionPosterior {
  id: number;
  /** Instante ISO (UTC). */
  fecha: string | null;
  fecha_texto?: string | null;
  codigo: string | null;
  tipo: string | null;
  /** `WEB` | `ESCRITORIO` | `FERIA` | `TIENDA`. */
  origen: string | null;
  valor: number | null;
}

/** R4-T1: el último desprendible de nómina con el que se calculó la deuda. */
export interface DesprendibleDeuda {
  concepto: string | null;
  periodo?: string | null;
  /** Fecha de creación del PDF (= generación); `null` si el PDF no la trae. */
  generado_en?: string | null;
  generado_texto?: string | null;
  fecha_subida?: string | null;
  /** `SUBIDA` = el PDF no trae fecha de generación y se usó la de cargue. */
  corte_origen?: 'GENERACION' | 'SUBIDA' | string | null;
  saldo_total_final: number | null;
  enlace?: string | null;
}

/**
 * R4-T1 (reunión 27-nov): deuda = saldo total final del ÚLTIMO desprendible + todo lo EJECUTADO después de su
 * generación. Sin desprendible del contrato vigente: lo ejecutado desde el ingreso. Si el desprendible no se pudo leer,
 * la del escritorio (`respaldo_escritorio`). Contrato `r4-motor-contrato.md` §1.
 */
export interface DeudaVigente {
  fuente: FuenteDeuda | string;
  fuente_parametro?: 'DESPRENDIBLE' | 'ESCRITORIO' | string | null;
  /** Se pidió el desprendible y se cayó al escritorio (Drive caído, PDF ilegible…). */
  respaldo_escritorio?: boolean | null;
  motivo_respaldo?: string | null;
  desprendible?: DesprendibleDeuda | null;
  /** Ingreso del contrato vigente (`YYYY-MM-DD`). */
  ingreso_contrato?: string | null;
  corte?: string | null;
  corte_texto?: string | null;
  posteriores?: OperacionPosterior[] | null;
  total_posteriores?: number | null;
  /** R4-T10: saldo negativo de una liquidación anterior que se suma a la deuda; `null` = no hay. */
  deuda_liquidacion_anterior?: number | null;
  /** ESTA es la deuda que usa el cupo. */
  deuda: number | null;
  /** La de las 12 columnas del escritorio, para comparar. */
  deuda_escritorio?: number | null;
  resumen?: string | null;
}

/** Extensión manual del cupo de mercado que viene dentro del cupo del panel (la ordenó gerencia). */
export interface ExtensionCupoPanel {
  monto: number;
  /** Instante ISO (UTC). */
  vence_en: string | null;
  ordenado_por: string | null;
  /** El cupo que tendría sin la extensión. */
  cupo_sin_extension: number | null;
  /** La frase del servidor, por si la pantalla prefiere mostrarla tal cual. */
  texto: string;
}

/** Lo que el servidor permite para el tipo de operación consultado. Nada de esto se quema aquí. */
export interface CondicionesOperacion {
  /** Múltiplo exigido al monto (0 o `null` = libre). */
  multiplo: number | null;
  cuotas_por_defecto: number | null;
  /** Mínimo de cuotas (el bono de mercado nunca va a una: reunión del 20-nov). Sin dato = 1. */
  cuotas_minimas?: number | null;
  cuotas_maximas: number | null;
  /** Por encima de este número de cuotas la observación es obligatoria. */
  cuotas_sin_observacion: number | null;
  /** Tope duro por operación (0 o `null` = sin tope propio). No es el cupo: el cupo de la persona manda igual. */
  monto_maximo: number | null;
  formas_pago: string[] | null;
}

export interface MovimientoReciente {
  id: number;
  codigo_autorizacion: string | null;
  tipo_operacion: TipoOperacion | string | null;
  concepto: string | null;
  monto_autorizado: number | null;
  monto_ejecutado: number | null;
  cuotas: number | null;
  estado: string;
  autorizado_en: string | null;
  autorizado_por: string | null;
  sede_autorizacion: string | null;
  ejecutado_en: string | null;
  sede_ejecucion: string | null;
  origen: string | null;
  /** R4-T5 (aditiva): los productos especiales que llevó el bono («Kit spa ×1 · Brochas ×2»). */
  productos_texto?: string | null;
}

export interface PanelPersona {
  existe: boolean;
  numero_documento: string;
  tipo_operacion?: TipoOperacion | string | null;
  /** Explicación cuando `existe` es `false`. */
  mensaje?: string | null;
  persona?: PersonaPanel | null;
  cupo?: CupoPanel | null;
  fondo?: { pertenece: boolean; descuento: number | null } | null;
  condiciones?: CondicionesOperacion | null;
  /** Los 10 movimientos más recientes. */
  historial_reciente?: MovimientoReciente[] | null;
  /** Movimientos de HOY: alerta de «dos puntos de venta el mismo día». */
  hoy?: { cantidad: number; monto: number | null; sedes: string[] | null } | null;
  /** Solo si se pidió con un producto especial: lo que el motor le aplica. */
  producto_especial?: ProductoEspecialPanel | null;
  /** R4-T5 (aditiva): solo si se pidió con `productos=`: el carrito de productos especiales evaluado. */
  carrito?: CarritoPanel | null;
}

/** R4-T5: una línea del carrito de productos especiales tal como la evalúa el servidor. */
export interface LineaCarritoPanel {
  id: number;
  nombre: string;
  categoria?: string | null;
  tiene_imagen?: boolean | null;
  imagen_version?: number | null;
  precio: number | null;
  /** Precio redondeado al múltiplo (10.000) hacia arriba: el valor unitario en el bono. */
  precio_redondeado: number | null;
  cantidad: number;
  /** `precio_redondeado × cantidad`. */
  valor: number | null;
  supera_tope: boolean;
}

/** R4-T5 (reglas R4-T4): el carrito evaluado por el motor. Contrato `r4-motor-contrato.md` §4. */
export interface CarritoPanel {
  lineas: LineaCarritoPanel[];
  total: number | null;
  supera_tope: boolean;
  /** Tope con el que se decide «supera el tope» (el de la persona o el general). */
  tope_referencia: number | null;
  comparar_con?: 'PERSONA' | 'GENERAL' | string | null;
  cuotas_maximas: number | null;
  cuotas_sin_observacion: number | null;
  observacion_obligatoria: boolean;
  /** Solo con `supera_tope`: el precio redondeado (≤ tope especial). */
  cupo_del_producto?: number | null;
  /** Por qué no se puede, en palabras (p. ej. «La bicicleta supera el tope: se lleva sola…»). */
  errores?: string[] | null;
}

/** Reunión 20-nov: el producto especial que se está evaluando en el panel. */
export interface ProductoEspecialPanel {
  id: number;
  nombre: string;
  cuotas_maximas: number;
  tope: number | null;
  dias_minimos: number;
  /** Si con sus días trabajados el tope sube al especial. */
  sube_tope: boolean;
  /** T-A5 (24-nov): precio del producto y su redondeo al múltiplo de 10.000. */
  precio?: number | null;
  precio_redondeado?: number | null;
  /** T-A5: el cupo que fija el producto (su precio redondeado); `null` si el cupo salió como siempre. */
  cupo_del_producto?: number | null;
  /** T-A6: si se exige deuda en cero (apagado hasta que tesorería decida). */
  deuda_cero?: boolean;
  /** «Sin cupo adicional hasta que lo pague»: el producto especial anterior aún en su plazo, ya redactado. */
  sin_pagar?: string | null;
}

// ── Autorizar (§3.3) ───────────────────────────────────────────────────────────────────────────

export interface DatosPago {
  banco?: string | null;
  numero_cuenta?: string | null;
  celular?: string | null;
}

export interface SolicitudAutorizacion {
  numero_documento: string;
  tipo_operacion: 'MERCADO' | 'CALAMIDAD';
  monto: number;
  cuotas: number;
  observacion?: string | null;
  forma_pago?: FormaPago | null;
  datos_pago?: DatosPago | null;
  sede?: string | null;
  /** UUID del intento de envío (ver `utiles/idempotencia.ts`). El servidor lo ignora si aún no lo usa. */
  clave_idempotencia?: string | null;
  /** Reunión 20-nov: producto especial del Bono mercado (hasta 12 cuotas y tope especial). */
  producto_especial_id?: number | null;
  /** R4-T5: el carrito de productos especiales (el servidor recalcula el total: 400 `VALOR_NO_COINCIDE` si difiere). */
  productos_especiales?: ProductoPedido[] | null;
}

/** R4-T5: una línea del carrito tal como se envía (panel y autorizar). */
export interface ProductoPedido {
  id: number;
  cantidad: number;
}

export interface AutorizacionCreada {
  ok: true;
  id: number;
  codigo_autorizacion: string;
  tipo_operacion: TipoOperacion;
  estado: string;
  numero_documento?: string | null;
  monto: number;
  cuotas: number;
  observacion: string | null;
  forma_pago: string | null;
  autorizado_por: string | null;
  autorizado_en: string | null;
  vence_en: string | null;
  cupo_restante: number | null;
  con_excepcion_de_rol: boolean;
  advertencias: string[] | null;
  evaluacion_id?: number | null;
  /** `true`: el servidor reconoció la `clave_idempotencia` y devolvió la autorización que ya existía (no creó otra). */
  repetida?: boolean | null;
  /** R4-T5 (aditiva): los productos especiales que lleva el bono. */
  productos?: LineaCarritoPanel[] | null;
}

/** Regla incumplida que acompaña al 409 `RECHAZADA_POR_REGLAS`. */
export interface ReglaIncumplida {
  codigo: string;
  nombre: string;
  mensaje: string | null;
}

// ── Ejecución de bonos (§3.4) ──────────────────────────────────────────────────────────────────

export interface AutorizacionPendiente {
  id: number;
  codigo_autorizacion: string;
  numero_documento: string;
  nombre: string | null;
  monto_autorizado: number;
  cuotas: number | null;
  autorizado_en: string | null;
  autorizado_por: string | null;
  sede_autorizacion: string | null;
  vence_en: string | null;
  dias_para_vencer: number | null;
  observacion: string | null;
  /**
   * La autorizó el programa de escritorio. Ejecutarla en la web NO la cierra allá: el escritorio la
   * seguirá viendo pendiente mientras los dos conviven.
   */
  creada_en_escritorio?: boolean | null;
  /** Solo en la lista de vencidas: `PENDIENTE` (vencida sin marcar) o `ANULADA` (la anuló la caducidad automática). */
  estado?: string | null;
  /** Solo en la lista de vencidas: desde cuándo está vencida (ISO). */
  vencida_desde?: string | null;
  /** Solo en la lista de vencidas: quien consulta puede registrar su entrega tardía (lo decide el servidor). */
  puede_legalizar?: boolean | null;
}

/** La lista de pendientes dice además qué rango de días aplicó (por defecto, los últimos 30). */
export interface PaginaPendientes extends Pagina<AutorizacionPendiente> {
  desde?: string | null;
  hasta?: string | null;
  /** Días que vive un bono sin reclamar (`AUTORIZACION_DIAS_VIGENCIA`). Si no viene, el servidor es anterior a F11. */
  plazo_dias?: number | null;
  /** Los bonos vencen por antigüedad (F11 encendido). */
  vencen_por_antiguedad?: boolean | null;
  /** Hasta cuántos días después de autorizado se puede registrar una entrega tardía. */
  legalizacion_dias_maximos?: number | null;
  /** Eco de los filtros aplicados: si vienen, el servidor entiende `mias` y `vigencia`. */
  vigencia?: string | null;
  mias?: boolean | null;
}

export interface DetalleEjecucion {
  autorizacion: AutorizacionPendiente & { estado: string };
  persona: { nombre: string | null; numero_documento: string; temporal: string | null };
  cupo_disponible: number | null;
  /** El parámetro del servidor deja ejecutar por encima de lo autorizado. */
  permite_exceso: boolean;
  /** Lo más que se puede ejecutar para esta autorización con el cupo de ahora. */
  maximo_ejecutable: number | null;
  /** El rol de quien consulta puede pasar por encima del cupo. */
  puede_exceder_cupo: boolean;
}

/**
 * «Validar comprobante» (D4, solo lectura): cómo está en el sistema la autorización de una libranza,
 * para compararla con el papel. `GET /autorizaciones/por-codigo/{codigo}/validacion` (permiso
 * PUEDE_OPERAR). Busca solo por el número impreso. La cédula llega ENMASCARADA desde el servidor y no
 * trae datos de pago (solo `forma_pago`). Nombres de usuario: el de Administración; `null` si no se
 * encontró y lo guardado era un correo; «Sistema» si la anuló la caducidad. Fechas ISO UTC.
 */
export interface ValidacionComprobante {
  codigo: string;
  /** Tal cual de la tabla: PENDIENTE | EJECUTADA | ANULADA. */
  estado: string;
  /** PENDIENTE con `vence_en` ya pasado (o vencida por F11 con corte). */
  vencida?: boolean | null;
  /** Solo PROGRAMADO: EN_ESTUDIO | APROBADO | PAGADO | NEGADO | ANULADO (null si no hay fila). */
  estado_programado?: string | null;
  tipo_operacion: string | null;
  concepto: string | null;
  /** MOSTRADOR | FERIA | TIENDA_ALIADA | ESCRITORIO. */
  origen?: string | null;
  creada_en_escritorio?: boolean | null;
  persona: { nombre: string | null; documento_enmascarado: string | null } | null;
  monto_autorizado: number | null;
  cuotas: number | null;
  /** monto / cuotas redondeado al peso (la misma regla de programados); null sin cuotas. */
  valor_cuota: number | null;
  forma_pago: string | null;
  autorizado_en: string | null;
  autorizado_por_nombre: string | null;
  sede_autorizacion: string | null;
  vence_en: string | null;
  ejecucion: {
    codigo_ejecucion: string | null;
    valor_real: number | null;
    cuotas?: number | null;
    ejecutado_en: string | null;
    ejecutado_por_nombre: string | null;
    sede: string | null;
  } | null;
  anulacion: {
    anulada_en: string | null;
    anulada_por_nombre: string | null;
    motivo: string | null;
    /** La anuló el barrido de `vence_en` (anulado por el sistema). */
    por_caducidad?: boolean | null;
  } | null;
  /** Hora del servidor al responder. */
  consultado_en: string | null;
}

export interface FiltrosPendientes {
  /** Solo los bonos que autorizó quien consulta. */
  mias?: boolean | null;
  /** `VENCIDAS`: los vencidos sin marcar (pendientes vencidas y anuladas por caducidad). */
  vigencia?: 'VENCIDAS' | null;
  q?: string | null;
  sede?: string | null;
  desde?: string | null;
  hasta?: string | null;
  pagina?: number;
  por_pagina?: number;
}

export interface SolicitudEjecucion {
  codigo_autorizacion: string;
  valor_real: number;
  observacion?: string | null;
  numero_factura?: string | null;
  sede?: string | null;
  clave_idempotencia?: string | null;
  /**
   * Registrar la ENTREGA TARDÍA de un bono vencido (el mercado se entregó y no se marcó a tiempo). Solo
   * lo acepta el servidor para quien administra tesorería, y exige observación.
   */
  legalizar_vencida?: boolean | null;
}

export interface EjecucionRealizada {
  ok: true;
  id: number;
  codigo_autorizacion?: string | null;
  /** `EJE-AAMMDD-NNNN`. */
  codigo_ejecucion: string | null;
  estado: string;
  numero_documento?: string | null;
  monto_autorizado: number;
  monto_ejecutado: number;
  /** Ejecutado − autorizado: negativo cuando se consumió menos. La pantalla hace sus cuentas con los dos montos. */
  diferencia: number | null;
  /** Lo que se ejecutó por encima de lo autorizado (0 si no hubo). */
  exceso: number | null;
  con_excepcion_de_rol?: boolean | null;
  ejecutado_por: string | null;
  ejecutado_en: string | null;
  creada_en_escritorio?: boolean | null;
  repetida?: boolean | null;
  /** Fue el registro de la entrega tardía de un bono vencido. */
  legalizacion_tardia?: boolean | null;
  /** Estado que tenía antes de legalizarla: `PENDIENTE` o `ANULADA` (por caducidad). */
  estado_anterior?: string | null;
  /** La entrega tardía dejó a la persona por encima de su cupo (se avisa en grande). */
  sobregiro_por_legalizacion?: boolean | null;
  cupo_disponible_antes?: number | null;
}

// ── Calamidad y giros (§3.6) ───────────────────────────────────────────────────────────────────

export interface GiroCalamidad {
  estado: 'PENDIENTE' | 'GIRADO' | string;
  fecha_giro: string | null;
  girado_por: string | null;
  girado_en: string | null;
  referencia: string | null;
}

export interface PrestamoCalamidad {
  id: number;
  codigo_autorizacion: string | null;
  numero_documento: string;
  nombre: string | null;
  temporal: string | null;
  ingreso: string | null;
  monto: number;
  cuotas: number | null;
  forma_pago: string | null;
  estado: string;
  autorizado_en: string | null;
  autorizado_por: string | null;
  observacion: string | null;
  /** Los «Dinero» del escritorio traen el giro sin estado: su giro no se lleva aquí. */
  giro: GiroCalamidad | null;
  /** Datos para girar (banco, cuenta, celular) y un `resumen` listo para mostrar. */
  /** `completo: false` = cuenta y celular enmascarados (`••••1234`): solo los ve entero quien gira o administra. */
  datos_pago?: (DatosPago & { resumen?: string | null; completo?: boolean | null }) | null;
  monto_ejecutado?: number | null;
  sede_autorizacion?: string | null;
  creada_en_escritorio?: boolean | null;
}

/**
 * `totales` real (B2): `{ cantidad, monto, pendientes_de_giro:{cantidad,monto}, girados:{cantidad,monto} }`.
 * Se deja abierto para leer las claves que vengan. `desde`/`hasta` = rango de días que aplicó el servidor.
 */
export interface PaginaCalamidad extends Pagina<PrestamoCalamidad> {
  totales?: Record<string, any> | null;
  desde?: string | null;
  hasta?: string | null;
}

export interface FiltrosCalamidad {
  q?: string | null;
  documento?: string | null;
  desde?: string | null;
  hasta?: string | null;
  estado?: string | null;
  giro?: string | null;
  pagina?: number;
  por_pagina?: number;
}

export interface FiltrosGiros {
  estado?: 'PENDIENTE' | 'GIRADO' | null;
  desde?: string | null;
  hasta?: string | null;
  q?: string | null;
  pagina?: number;
  por_pagina?: number;
}

export interface SolicitudGiro {
  /** Día en que se giró, `YYYY-MM-DD`. */
  fecha_giro: string;
  referencia?: string | null;
  observacion?: string | null;
}

// ── Préstamo programado (§3.7) ─────────────────────────────────────────────────────────────────

export type EstadoProgramado = 'EN_ESTUDIO' | 'APROBADO' | 'PAGADO' | 'NEGADO' | 'ANULADO';

export interface DictamenProgramado {
  aprobado: boolean;
  motivo: string | null;
  cupo_disponible: number | null;
  tope_aplicado?: number | null;
  deuda_total?: number | null;
  reglas: ReglaPanel[] | null;
}

export interface SolicitudProgramado {
  numero_documento: string;
  monto: number;
  cuotas: number;
  observacion?: string | null;
  /** `YYYY-MM-DD` (día 15 o último del mes). Sin indicar, la próxima quincena. */
  quincena_pago?: string | null;
}

export interface ProgramadoCreado {
  ok: true;
  id: number;
  codigo: string;
  estado: EstadoProgramado | string;
  numero_documento?: string | null;
  monto: number;
  cuotas: number;
  valor_cuota?: number | null;
  quincena_pago: string | null;
  solicitado_por: string | null;
  solicitado_en: string | null;
  /** Dictamen de las reglas de préstamo: informa a quien estudia, no bloquea la solicitud. */
  evaluacion: DictamenProgramado | null;
}

export interface PrestamoProgramado {
  id: number;
  codigo: string;
  numero_documento: string;
  nombre: string | null;
  temporal: string | null;
  finca: string | null;
  monto: number;
  cuotas: number;
  valor_cuota: number | null;
  estado: EstadoProgramado | string;
  quincena_pago: string | null;
  solicitado_por: string | null;
  solicitado_en: string | null;
  estudiado_por: string | null;
  estudiado_en: string | null;
  motivo: string | null;
  observacion: string | null;
  transaccion_id: number | null;
  codigo_autorizacion: string | null;
  /** Lo que pidió la persona, por si se aprobó por menos. */
  monto_solicitado?: number | null;
  cuotas_solicitadas?: number | null;
  sede?: string | null;
  pagado_por?: string | null;
  pagado_en?: string | null;
  fecha_pago?: string | null;
  /** Lo que dijeron las reglas de préstamo el día de la solicitud. */
  dictamen?: DictamenProgramado | null;
}

export interface FiltrosProgramados {
  estado?: string | null;
  quincena?: string | null;
  q?: string | null;
  desde?: string | null;
  hasta?: string | null;
  pagina?: number;
  por_pagina?: number;
}

export interface AprobacionProgramado {
  quincena_pago: string;
  monto_aprobado?: number | null;
  cuotas_aprobadas?: number | null;
  observacion?: string | null;
}

export interface QuincenaProgramados {
  /** `YYYY-MM-DD`. */
  quincena: string;
  en_estudio: number;
  aprobados: number;
  monto_aprobado: number | null;
}

export interface BaseQuincena {
  quincena?: string | null;
  items: PrestamoProgramado[];
  totales?: Record<string, number | null> | null;
  /** El servidor puede o no paginar esta lista; si viene, se usa. */
  total?: number;
}

export interface PagoProgramados {
  quincena: string;
  ids: number[];
  fecha_pago: string;
  observacion?: string | null;
}

/** Arma los parámetros omitiendo lo vacío: el servidor trata «sin filtro» como ausencia. */
function parametros(valores: object): HttpParams {
  let params = new HttpParams();
  for (const [clave, valor] of Object.entries(valores)) {
    if (valor === null || valor === undefined) continue;
    const texto = String(valor).trim();
    if (texto === '') continue;
    params = params.set(clave, texto);
  }
  return params;
}

/**
 * Para las consultas con límite de NEGOCIO por cuenta (429 `DEMASIADAS_CONSULTAS`: libranza, detalle de
 * ejecución por número y validar comprobante; L-T-AUD y D4). El interceptor global repite solo las
 * lecturas que reciben 429 (pensado para el límite del gateway): aquí eso tardaba ~3 s en mostrar el
 * aviso y dejaba filas de más en el rastro del servidor. Con esta marca el 429 llega una sola vez.
 */
function sinReintento429(): { context: HttpContext } {
  return { context: new HttpContext().set(SIN_REINTENTO_429, true) };
}

@Injectable({ providedIn: 'root' })
export class AutorizacionesApi {

  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_tesoreria/v2`;

  // ── Panel ─────────────────────────────────────────────────────────────────────────────────────

  /**
   * Panel de la persona para un tipo de operación: quién es, su cupo, las reglas que no cumple,
   * lo que el servidor permite (`condiciones`), su historial reciente y lo de hoy. Con `monto` y
   * `cuotas` evalúa además esa solicitud concreta. No registra nada.
   *
   * `productos` (R4-T5): el carrito de productos especiales como `id:cantidad,id:cantidad` (ver
   * `productosComoParametro`); el servidor responde la clave `carrito`. Uno viejo lo ignora.
   */
  panel(documento: string, tipo: TipoOperacion, monto?: number | null, cuotas?: number | null,
        productoEspecialId?: number | null, productos?: string | null): Observable<PanelPersona> {
    return this.http.get<PanelPersona>(
      `${this.base}/personas/${encodeURIComponent(documento.trim())}/panel`,
      { params: parametros({ tipo_operacion: tipo, monto, cuotas, producto_especial_id: productoEspecialId, productos }) },
    );
  }

  // ── Autorizar y libranza ──────────────────────────────────────────────────────────────────────

  autorizar(solicitud: SolicitudAutorizacion): Observable<AutorizacionCreada> {
    return this.http.post<AutorizacionCreada>(`${this.base}/autorizaciones`, solicitud);
  }

  /** Datos de la libranza de una autorización (para imprimir al autorizar o reimprimir después). */
  libranza(id: number): Observable<DatosLibranza> {
    return this.http.get<DatosLibranza>(`${this.base}/autorizaciones/${id}/libranza`, sinReintento429());
  }

  libranzaPorCodigo(codigo: string): Observable<DatosLibranza> {
    return this.http.get<DatosLibranza>(
      `${this.base}/autorizaciones/por-codigo/${encodeURIComponent(codigo.trim())}/libranza`, sinReintento429());
  }

  /**
   * Validar comprobante: solo lee. 404 `AUTORIZACION_NO_EXISTE`, 400 `CODIGO_INVALIDO`, 429
   * `DEMASIADAS_CONSULTAS` (`reintentar_en_minutos`). El servidor deja rastro de cada consulta.
   */
  validarComprobante(codigo: string): Observable<ValidacionComprobante> {
    return this.http.get<ValidacionComprobante>(
      `${this.base}/autorizaciones/por-codigo/${encodeURIComponent(codigo.trim())}/validacion`, sinReintento429());
  }

  // ── Ejecución de bonos ────────────────────────────────────────────────────────────────────────

  /** Bonos de mercado autorizados que nadie ha ejecutado (solo vigentes). */
  pendientesDeEjecucion(filtros: FiltrosPendientes = {}): Observable<PaginaPendientes> {
    return this.http.get<PaginaPendientes>(`${this.base}/ejecucion/pendientes`, { params: parametros(filtros) });
  }

  /** Una autorización por su número, lista para ejecutar. 404 si no existe; 409 si ya no se puede. */
  autorizacionParaEjecutar(codigo: string): Observable<DetalleEjecucion> {
    return this.http.get<DetalleEjecucion>(
      `${this.base}/ejecucion/autorizaciones/${encodeURIComponent(codigo.trim())}`, sinReintento429());
  }

  ejecutar(solicitud: SolicitudEjecucion): Observable<EjecucionRealizada> {
    return this.http.post<EjecucionRealizada>(`${this.base}/ejecucion`, solicitud);
  }

  // ── Calamidad y giros ─────────────────────────────────────────────────────────────────────────

  calamidades(filtros: FiltrosCalamidad = {}): Observable<PaginaCalamidad> {
    return this.http.get<PaginaCalamidad>(`${this.base}/calamidad`, { params: parametros(filtros) });
  }

  /** Informe de calamidad en Excel para un rango de días de Bogotá (inclusive). */
  calamidadesExcel(desde: string, hasta: string): Observable<Blob> {
    return this.http.get(`${this.base}/calamidad/excel`, { params: parametros({ desde, hasta }), responseType: 'blob' });
  }

  giros(filtros: FiltrosGiros = {}): Observable<PaginaCalamidad> {
    return this.http.get<PaginaCalamidad>(`${this.base}/giros`, { params: parametros(filtros) });
  }

  /** Marca el préstamo como girado. Quién y cuándo lo pone el servidor desde la sesión. */
  marcarGirado(transaccionId: number, solicitud: SolicitudGiro): Observable<any> {
    return this.http.post(`${this.base}/giros/${transaccionId}`, solicitud);
  }

  // ── Préstamo programado ───────────────────────────────────────────────────────────────────────

  solicitarProgramado(solicitud: SolicitudProgramado): Observable<ProgramadoCreado> {
    return this.http.post<ProgramadoCreado>(`${this.base}/programados`, solicitud);
  }

  programados(filtros: FiltrosProgramados = {}): Observable<Pagina<PrestamoProgramado>> {
    return this.http.get<Pagina<PrestamoProgramado>>(`${this.base}/programados`, { params: parametros(filtros) });
  }

  aprobarProgramado(id: number, aprobacion: AprobacionProgramado): Observable<any> {
    return this.http.post(`${this.base}/programados/${id}/aprobar`, aprobacion);
  }

  negarProgramado(id: number, motivo: string): Observable<any> {
    return this.http.post(`${this.base}/programados/${id}/negar`, { motivo });
  }

  anularProgramado(id: number, motivo: string): Observable<any> {
    return this.http.post(`${this.base}/programados/${id}/anular`, { motivo });
  }

  pagarProgramados(pago: PagoProgramados): Observable<any> {
    return this.http.post(`${this.base}/programados/pagar`, pago);
  }

  /** La quincena vigente y las cuatro siguientes, con cuántos hay en estudio y aprobados. */
  quincenasProgramados(): Observable<QuincenaProgramados[]> {
    return this.http.get<QuincenaProgramados[]>(`${this.base}/programados/quincenas`);
  }

  baseDeQuincena(quincena: string): Observable<BaseQuincena> {
    return this.http.get<BaseQuincena>(`${this.base}/programados/base-quincena`, { params: parametros({ quincena }) });
  }

  /** Base para nómina de la quincena (Excel). */
  baseDeQuincenaExcel(quincena: string): Observable<Blob> {
    return this.http.get(`${this.base}/programados/base-quincena/excel`,
      { params: parametros({ quincena }), responseType: 'blob' });
  }
}

/**
 * R4-T5: el carrito como lo pide el panel (`productos=12:1,15:2`). Las líneas sin id válido o sin cantidad entera
 * positiva no se mandan; sin líneas, `null` (el parámetro no va).
 */
export function productosComoParametro(lineas: ReadonlyArray<ProductoPedido> | null | undefined): string | null {
  const validas = (lineas ?? []).filter(l => esIdValido(l.id) && Number.isInteger(l.cantidad) && l.cantidad > 0);
  return validas.length ? validas.map(l => `${l.id}:${l.cantidad}`).join(',') : null;
}

/** Un id de base de datos de verdad: número entero positivo (no `null`, que `Number()` volvería 0). */
export function esIdValido(id: unknown): boolean {
  return typeof id === 'number' ? Number.isSafeInteger(id) && id > 0
    : typeof id === 'string' && /^\d+$/.test(id.trim()) && Number(id) > 0;
}

/** Un número que vino de verdad (no `null` ni texto vacío, que `Number()` volvería 0). */
function esNumero(valor: unknown): boolean {
  return (typeof valor === 'number' && Number.isFinite(valor))
    || (typeof valor === 'string' && valor.trim() !== '' && Number.isFinite(Number(valor)));
}

/**
 * Una respuesta de autorizar solo vale como «hecho» si trae `ok`, un id real y el código, y si dice
 * lo MISMO que se envió (documento, tipo, monto y cuotas). Lo que no cuadre es un resultado incierto.
 */
export function esAutorizacionCreada(r: unknown, enviado?: SolicitudAutorizacion): r is AutorizacionCreada {
  const a = r as Partial<AutorizacionCreada> | null;
  if (!a || a.ok !== true || !esIdValido(a.id) || typeof a.codigo_autorizacion !== 'string' || !a.codigo_autorizacion.trim()) {
    return false;
  }
  if (!enviado) return true;
  if (a.numero_documento != null && String(a.numero_documento).trim() !== String(enviado.numero_documento).trim()) return false;
  if (a.tipo_operacion != null && String(a.tipo_operacion).toUpperCase() !== enviado.tipo_operacion) return false;
  if (!esNumero(a.monto) || Number(a.monto) !== enviado.monto) return false;
  if (!esNumero(a.cuotas) || Number(a.cuotas) !== enviado.cuotas) return false;
  return true;
}

/**
 * Una respuesta de ejecutar solo vale como «hecho» si trae `ok`, los dos montos y coincide con lo
 * enviado (código y valor real). Lo que no cuadre es un resultado incierto.
 */
export function esEjecucionRealizada(r: unknown, enviado?: SolicitudEjecucion): r is EjecucionRealizada {
  const e = r as Partial<EjecucionRealizada> | null;
  if (!e || e.ok !== true || !esNumero(e.monto_autorizado) || !esNumero(e.monto_ejecutado)) return false;
  if (!enviado) return true;
  if (e.codigo_autorizacion != null && String(e.codigo_autorizacion).trim() !== enviado.codigo_autorizacion.trim()) return false;
  return Number(e.monto_ejecutado) === enviado.valor_real;
}

/**
 * Cupo que le quedaría a la persona descontando lo «comprado en la web sin reflejar», mientras eso
 * es solo un aviso (todavía no resta del cupo). `null` cuando no aplica: no hay compras sin reflejar
 * o el cupo ya viene descontado. Lo manda el servidor (`cupo_descontando_ejecutado`); mientras no
 * llegue, es la resta simple de dos cifras que él mismo dio.
 */
export function cupoDescontandoEjecutado(cupo: CupoPanel | null | undefined): number | null {
  if (!cupo) return null;
  const ejecutado = Number(cupo.ejecutado_sin_reflejar ?? 0);
  if (!(ejecutado > 0) || cupo.ejecutado_sin_reflejar_resta_cupo === true) return null;
  const delServidor = cupo.cupo_descontando_ejecutado;
  if (typeof delServidor === 'number' && Number.isFinite(delServidor)) return Math.max(0, delServidor);
  if (cupo.cupo_disponible === null || cupo.cupo_disponible === undefined) return null;
  return Math.max(0, cupo.cupo_disponible - ejecutado);
}

/**
 * Arma los datos de la libranza con lo que ya hay en pantalla (panel + respuesta de autorizar).
 * Es el respaldo para cuando `GET …/libranza` no responde: la autorización ya quedó hecha y la
 * persona no se puede ir del mostrador sin su papel.
 */
export function libranzaDesdeAutorizacion(
  panel: PanelPersona | null, creada: AutorizacionCreada, sede?: string | null,
): DatosLibranza {
  const persona = panel?.persona ?? null;
  return {
    codigo: creada.codigo_autorizacion,
    fecha_solicitud: creada.autorizado_en ?? new Date().toISOString(),
    tipo_operacion: creada.tipo_operacion,
    asunto: null,
    // Sin empresa conocida NO se inventa una: la libranza no se imprime (ver `faltantesDeLibranza`).
    empresa: persona?.empresa ?? { clave: '', razon_social: '', nit: '' },
    persona: {
      nombre: persona?.nombre ?? '',
      numero_documento: panel?.numero_documento ?? '',
      fecha_ingreso: persona?.ingreso ?? persona?.ingreso_texto ?? null,
      centro_costo: persona?.centro_costo ?? persona?.finca ?? null,
    },
    monto: creada.monto,
    monto_letras: null,
    cuotas: creada.cuotas,
    forma_pago: creada.forma_pago,
    autorizado_por: creada.autorizado_por,
    sede: sede ?? null,
    observacion: creada.observacion,
  };
}
