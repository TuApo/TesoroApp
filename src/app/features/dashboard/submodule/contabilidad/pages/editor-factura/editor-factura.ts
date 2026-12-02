import {
  ChangeDetectionStrategy, Component, HostListener, Injector, afterNextRender, computed, effect, inject, signal, untracked,
} from '@angular/core';
import { Location } from '@angular/common';
import { ActivatedRoute, NavigationSkipped, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { combineLatest, firstValueFrom, forkJoin, of } from 'rxjs';
import { catchError, filter, map } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { Cuenta, EstadoPeriodo, Hallazgo, MESES, Periodo, Tercero } from '../../core/fincore.models';
import { cifra, fechaCorta, hoyIso, leerMonto, nitCompleto, pesos } from '../../core/formato';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';
import { SelectorTercero } from '../../components/selector-tercero/selector-tercero';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';
import {
  ConfigFe, DocFe, FORMAS_PAGO, IMPUESTOS, Impuesto, MEDIOS_PAGO, ProductoFe, RECHAZOS, RUTA_FE, ResolucionFe, TIPOS_DOC_ID, codigosRechazo,
  confirmarYEmitir, descartable, dvNit, editable, leerRespuesta, num, pedirDescarte, r0, r2, sumarDias, textoAmbiente, textoModo, tipoFe,
} from '../facturacion/fe-comun';
import { RepresentacionGrafica, VistaFactura, vistaDesdeDoc } from '../facturacion/representacion-grafica/representacion-grafica';

/**
 * Una línea en edición. Los montos guardan el TEXTO que escribe el usuario (no se le reescribe
 * el campo mientras teclea) y el número leído con `leerMonto`; al salir del campo se formatea.
 */
interface LineaEd {
  clave: number;
  productoId: string | null;
  codigo: string;
  descripcion: string;
  cantidad: number | null;
  cantidadTxt: string;
  precio: number | null;
  precioTxt: string;
  descuento: number | null;
  descuentoTxt: string;
  impuesto: Impuesto;
  unidad: string;
  cuenta: string;
  cc: string;
  usuaria: string | null;
  puesto: string | null;
  abierta: boolean;
}

interface Calculo { sub: number; iva: number; total: number; tarifa: number | null; pendiente: boolean }
interface Tarifa { valor: number | null; pendiente: boolean; norma: string | null }
interface HallazgoVista { nivel: 'ERROR' | 'AVISO'; codigo: string; clave: number | null; numero: number | null; texto: string; origen: 'local' | 'servidor' }
interface LineaAsiento { cuenta: string; nombre: string; descripcion: string; debito: number; credito: number; cc: string | null }
type CampoMonto = 'cantidad' | 'precio' | 'descuento';

const URL_NUEVA = /\/facturacion\/nueva(\?.*)?$/;

function centavos(v: number | null | undefined): number {
  return Math.round(Number(v ?? 0) * 100);
}

/**
 * Editor de factura [FE-05/09/10]: cliente, fechas y pago, líneas desde el catálogo de productos
 * (traen precio, impuesto y cuenta de ingreso), totales, validación EN VIVO (la local, mientras
 * escribe) y la del servidor al guardar. A la derecha, lado a lado, la representación gráfica tal
 * como la recibirá el cliente y el asiento que se registrará al ser aceptada.
 *
 * Teclado: Ctrl+S guarda · Ctrl+Enter agrega línea · Ctrl+Shift+Enter emite · Ctrl+P imprime.
 */
@Component({
  selector: 'app-fin-editor-factura',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, RouterLink, SelectorCuenta, SelectorTercero, RepresentacionGrafica],
  templateUrl: './editor-factura.html',
  styleUrls: ['../../styles/fin-comun.css', './editor-factura.css'],
})
export class EditorFactura {
  private api = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private location = inject(Location);
  private injector = inject(Injector);

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly fecha = fechaCorta;
  readonly impuestos = IMPUESTOS;
  readonly formasPago = FORMAS_PAGO;
  readonly mediosPago = MEDIOS_PAGO;
  readonly textoModo = textoModo;
  readonly textoAmbiente = textoAmbiente;
  readonly hoy = hoyIso();

  // ── Documento ──────────────────────────────────────────────────────────────
  readonly id = signal<string | null>(null);
  readonly carga = signal<'cargando' | 'listo' | 'error'>('cargando');
  readonly errorCarga = signal<string | null>(null);
  /** Último estado guardado del servidor (conserva lo que el editor no muestra: contrato, AIU, referencia…). */
  readonly original = signal<DocFe | null>(null);
  /** Contrato del que se generó el borrador (código y descripción legibles en vez del id). */
  readonly contratoOrigen = signal<{ codigo: string; descripcion: string } | null>(null);
  /** «Generada desde el contrato EST-… · período agosto de 2026» sin ids crudos. */
  readonly origenContrato = computed(() => {
    const o = this.original();
    if (!o?.contrato_id) return null;
    const c = this.contratoOrigen();
    const per = String(o.periodo_servicio ?? '');
    const m = per.match(/^(\d{4})-(\d{2})$/);
    const periodo = m ? `${MESES[Number(m[2]) - 1].toLowerCase()} de ${m[1]}` : per;
    const contrato = c ? `${c.codigo} (${c.descripcion})` : 'recurrente';
    const nomina = o.origen === 'NOMINA' ? ' con la liquidación de nómina de la usuaria' : '';
    return `Generada desde el contrato ${contrato}${nomina}${periodo ? ' · período del servicio ' + periodo : ''}.`;
  });
  readonly copiaDe = signal<string | null>(null);

  readonly tipo = signal<string>('FACTURA');
  readonly clienteId = signal<string | null>(null);
  readonly cliente = signal<Tercero | null>(null);
  readonly clienteEtiqueta = signal<string | null>(null);
  readonly fechaEmision = signal(hoyIso());
  readonly formaPago = signal('2');
  readonly vencimiento = signal(sumarDias(hoyIso(), 30));
  readonly medioPago = signal('');
  readonly observaciones = signal('');
  readonly lineas = signal<LineaEd[]>([]);
  /** Remonta el selector de cliente al cargar otro documento (su texto es interno). */
  readonly reinicio = signal(0);

  readonly sucio = signal(false);
  readonly guardando = signal(false);
  readonly emitiendo = signal(false);
  readonly guardadoEn = signal<Date | null>(null);
  readonly aviso = signal<{ tono: 'ok' | 'warn' | 'error' | 'info'; texto: string } | null>(null);
  readonly vistaMovil = signal<'editor' | 'previa'>('editor');

  // ── Servidor: validación y asiento tras guardar ────────────────────────────
  readonly servidor = signal<{ hallazgos: Hallazgo[]; asiento: LineaAsiento[]; claves: number[] } | null>(null);
  readonly validandoServidor = signal(false);

  // ── Catálogos ──────────────────────────────────────────────────────────────
  readonly productos = signal<ProductoFe[]>([]);
  readonly config = signal<ConfigFe | null>(null);
  /** null = aún no llegan (no se acusa «sin resolución» mientras carga). */
  readonly resoluciones = signal<ResolucionFe[] | null>(null);
  readonly ccs = signal<{ codigo: string; nombre: string }[]>([]);
  readonly cuentas = signal<Map<string, Cuenta>>(new Map());
  readonly cuentasCargadas = signal(false);
  readonly tarifas = signal<{ general: Tarifa; reducido: Tarifa } | null>(null);
  readonly aiuPendiente = signal<boolean | null>(null);
  private readonly periodosCache = signal<Record<number, Periodo[]>>({});

  private siguienteClave = 1;
  private temporizadorAviso: ReturnType<typeof setTimeout> | null = null;

  // ── Derivados ──────────────────────────────────────────────────────────────
  readonly ocupado = computed(() => this.guardando() || this.emitiendo());
  readonly productosActivos = computed(() => this.productos().filter(p => p.activo !== false));
  readonly productosPorId = computed(() => new Map(this.productos().map(p => [p.id, p])));
  readonly tipoInfo = computed(() => tipoFe(this.tipo()));
  readonly esNota = computed(() => this.tipo() === 'NOTA_CREDITO' || this.tipo() === 'NOTA_DEBITO');
  /** Corrección de un documento que ya tiene número (rechazado): lo conserva al reenviarse. */
  readonly numeroConservado = computed(() => this.original()?.numero ?? null);
  readonly puedeDescartar = computed(() => {
    const o = this.original();
    return !!o && descartable(o);
  });
  /** Motivos del último rechazo (se muestran mientras se corrige). */
  readonly motivosRechazo = computed(() => {
    const o = this.original();
    if (!o?.numero) return [];
    const r = leerRespuesta(o.respuesta_json);
    const codigos = r?.codigos?.length ? r.codigos : codigosRechazo(o);
    return codigos.map((c, i) => ({ codigo: c, texto: r?.mensajes?.[i] ?? RECHAZOS[c]?.texto ?? '', accion: RECHAZOS[c]?.accion ?? null }));
  });

  private tarifaDe(imp: Impuesto): Tarifa | null {
    const t = this.tarifas();
    if (!t) return null;
    return imp === 'IVA_REDUCIDO' ? t.reducido : imp === 'IVA_GENERAL' ? t.general : { valor: 0, pendiente: false, norma: null };
  }

  /** Cálculo por línea igual al del servidor: subtotal a centavos, IVA redondeado a pesos. */
  calcular(l: LineaEd): Calculo {
    const cant = l.cantidad ?? 0, precio = l.precio ?? 0, desc = l.descuento ?? 0;
    const sub = r2(r2(cant * precio) - desc);
    if (!l.impuesto.startsWith('IVA_')) return { sub, iva: 0, total: sub, tarifa: l.impuesto === 'EXENTO' ? 0 : null, pendiente: false };
    const t = this.tarifaDe(l.impuesto);
    if (!t || t.valor === null || t.pendiente) return { sub, iva: 0, total: sub, tarifa: null, pendiente: !!t };
    const iva = r0(sub * t.valor / 100);
    return { sub, iva, total: r2(sub + iva), tarifa: t.valor, pendiente: false };
  }

  readonly usadas = computed(() => this.lineas().filter(l => !this.enBlanco(l)));
  readonly calculos = computed(() => new Map(this.lineas().map(l => [l.clave, this.calcular(l)])));
  readonly totales = computed(() => {
    let sub = 0, iva = 0, desc = 0, base = 0;
    const cs = this.calculos();
    for (const l of this.usadas()) {
      const c = cs.get(l.clave) as Calculo;
      sub += centavos(c.sub);
      iva += centavos(c.iva);
      desc += centavos(l.descuento);
      if (l.impuesto !== 'EXCLUIDO') base += centavos(c.sub);
    }
    return { subtotal: sub / 100, iva: iva / 100, descuentos: desc / 100, base: base / 100, total: (sub + iva) / 100 };
  });

  /** Resolución que se usará al emitir: activa, del tipo, en el ambiente configurado y vigente a la fecha. */
  readonly resolucionPrevista = computed(() => {
    const amb = this.config()?.ambiente ?? 'HABILITACION', f = this.fechaEmision(), tipo = this.tipo();
    return (this.resoluciones() ?? []).find(r => r.activa && r.tipo_documento === tipo && r.ambiente === amb && r.vigencia_desde <= f && r.vigencia_hasta >= f) ?? null;
  });

  readonly infoPeriodo = computed(() => {
    const f = this.fechaEmision();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return null;
    const anio = Number(f.slice(0, 4)), periodo = Number(f.slice(5, 7));
    const lista = anio === this.ctx.anio() && this.ctx.periodos().length ? this.ctx.periodos() : this.periodosCache()[anio];
    const p = lista?.find(x => x.periodo === periodo) ?? null;
    return { etiqueta: `${MESES[periodo - 1]} ${anio}`, estado: (p?.estado_fact ?? null) as EstadoPeriodo | null, conocido: !!p };
  });

  /** Validación local [FE-10]: lo que el servidor y la DIAN rechazarían y ya se puede saber. */
  readonly hallazgosLocales = computed<HallazgoVista[]>(() => {
    const out: HallazgoVista[] = [];
    const h = (nivel: 'ERROR' | 'AVISO', codigo: string, texto: string, clave: number | null = null) => {
      const numero = clave === null ? null : this.lineas().findIndex(l => l.clave === clave) + 1;
      out.push({ nivel, codigo, clave, numero, texto, origen: 'local' });
    };
    const c = this.cliente();
    if (!this.clienteId()) h('ERROR', 'CLIENTE', 'Elija el cliente (adquiriente).');
    else if (c) {
      if (c.estado && c.estado !== 'ACTIVO') h('ERROR', 'CLIENTE', `El cliente está ${c.estado.toLowerCase()}: use el registro dorado.`);
      if (c.tipo_documento === '31') {
        if (!c.dv) h('ERROR', 'DV', 'El NIT del cliente no tiene dígito de verificación.');
        else if (dvNit(c.numero) !== c.dv) h('ERROR', 'DV', `El DV del NIT del cliente no corresponde (debería ser ${dvNit(c.numero)}).`);
      }
      if (!c.municipio_dane) h('AVISO', 'MUNICIPIO', 'El cliente no tiene municipio (código DANE).');
      if (!c.email_facturacion && !c.email) h('AVISO', 'CORREO', 'El cliente no tiene correo: no se le podrá entregar por correo.');
    }
    const f = this.fechaEmision();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) h('ERROR', 'FECHA', 'Indique la fecha de emisión.');
    else if (f > this.hoy) h('ERROR', 'FECHA', 'La fecha de emisión no puede ser futura.');
    if (this.formaPago() === '2') {
      if (!this.vencimiento()) h('AVISO', 'VENCIMIENTO', 'Sin vencimiento: el servidor pondrá 30 días después de la emisión.');
      else if (this.vencimiento() < f) h('ERROR', 'VENCIMIENTO', 'El vencimiento no puede ser anterior a la emisión.');
    }
    const usadas = this.usadas();
    if (!usadas.length) h('ERROR', 'LINEAS', 'Agregue al menos una línea.');
    const cs = this.calculos();
    const mapa = this.cuentas();
    for (const l of usadas) {
      const calc = cs.get(l.clave) as Calculo;
      if (l.cantidad === null || l.cantidad <= 0) h('ERROR', 'CANTIDAD', 'La cantidad debe ser mayor que cero.', l.clave);
      if (l.precio === null) h('ERROR', 'PRECIO', 'Indique el valor unitario.', l.clave);
      else if (l.precio < 0) h('ERROR', 'PRECIO', 'El valor unitario no puede ser negativo.', l.clave);
      if (calc.sub < 0) h('ERROR', 'VALOR', 'El descuento supera el valor de la línea.', l.clave);
      if (calc.pendiente) h('ERROR', 'PARAMETRO_PENDIENTE', `La tarifa de ${l.impuesto === 'IVA_REDUCIDO' ? 'IVA reducido' : 'IVA general'} no está vigente o está pendiente de validación a esa fecha.`, l.clave);
      if (!l.cuenta.trim()) h('ERROR', 'CUENTA', 'Falta la cuenta de ingreso (elija un producto o ábrala en «más»).', l.clave);
      else if (this.cuentasCargadas()) {
        const cta = mapa.get(l.cuenta.trim());
        if (!cta) h('ERROR', 'CUENTA', `La cuenta ${l.cuenta} no existe en el plan de cuentas.`, l.clave);
        else if (!cta.movimiento) h('ERROR', 'CUENTA', `La cuenta ${l.cuenta} no es de movimiento.`, l.clave);
      }
      if (!l.descripcion.trim() && !l.productoId) h('AVISO', 'DESCRIPCION', 'Sin descripción: saldrá como «Servicio».', l.clave);
    }
    if (this.resoluciones() !== null && this.config() && !this.resolucionPrevista()) {
      h('ERROR', 'RESOLUCION', `No hay resolución de numeración activa y vigente para ${this.tipoInfo().texto.toLowerCase()} en ${textoAmbiente(this.config()?.ambiente).toLowerCase()} a esa fecha.`);
    } else if (this.resolucionPrevista() && num(this.resolucionPrevista()?.siguiente) > num(this.resolucionPrevista()?.rango_hasta)) {
      h('ERROR', 'RANGO_AGOTADO', 'El rango de numeración está agotado: registre una nueva resolución.');
    }
    const p = this.infoPeriodo();
    if (p?.conocido && p.estado && p.estado !== 'ABIERTO') h('ERROR', 'PERIODO', `${p.etiqueta} está ${p.estado === 'CERRADO' ? 'cerrado' : 'en cierre'} para facturación.`);
    if (this.original()?.aiu_json && this.aiuPendiente()) {
      h('ERROR', 'AIU_PENDIENTE', 'La factura viene de un contrato con AIU y la base gravable del IVA sobre AIU está pendiente de validación (facturacion.aiu.base_iva).');
    }
    return out;
  });

  /** Hallazgos del servidor del último guardado (solo cuentan si no hubo cambios después). */
  readonly hallazgosServidor = computed<HallazgoVista[]>(() => {
    const s = this.servidor();
    if (!s) return [];
    const posicion = new Map(this.lineas().map((l, i) => [l.clave, i + 1]));
    return s.hallazgos.map(x => {
      const clave = x.linea !== null && x.linea !== undefined ? s.claves[x.linea - 1] ?? null : null;
      return { nivel: x.nivel, codigo: x.codigo, clave, numero: clave !== null ? posicion.get(clave) ?? null : null,
        texto: x.mensaje.replace(/^Línea \d+:\s*/, ''), origen: 'servidor' as const };
    });
  });

  /** Lista única: servidor (si está al día) + locales que el servidor no repite. */
  readonly hallazgos = computed<HallazgoVista[]>(() => {
    const srv = this.sucio() ? [] : this.hallazgosServidor();
    const vistos = new Set(srv.map(x => `${x.codigo}:${x.clave ?? ''}`));
    const todos = [...srv, ...this.hallazgosLocales().filter(x => !vistos.has(`${x.codigo}:${x.clave ?? ''}`))];
    return todos.sort((a, b) => (a.nivel === b.nivel ? (a.numero ?? 0) - (b.numero ?? 0) : a.nivel === 'ERROR' ? -1 : 1));
  });
  readonly errores = computed(() => this.hallazgos().filter(x => x.nivel === 'ERROR').length);
  readonly avisos = computed(() => this.hallazgos().filter(x => x.nivel === 'AVISO').length);
  readonly porLinea = computed(() => {
    const m = new Map<number, HallazgoVista[]>();
    for (const x of this.hallazgos()) if (x.clave !== null) m.set(x.clave, [...(m.get(x.clave) ?? []), x]);
    return m;
  });
  readonly validadoServidor = computed(() => !!this.servidor() && !this.sucio());

  /** Asiento estimado en vivo (mismas reglas que el servidor: cartera, ingreso por línea, IVA generado). */
  readonly asientoLocal = computed<LineaAsiento[]>(() => {
    const cfg = this.config();
    const mapa = this.cuentas();
    const nombre = (c: string | null | undefined) => (c ? mapa.get(c)?.nombre ?? '' : '');
    const t = this.totales();
    const nc = this.tipo() === 'NOTA_CREDITO';
    const out: LineaAsiento[] = [];
    if (!this.usadas().length) return out;
    const cartera = cfg?.cuenta_cartera ?? '';
    out.push({ cuenta: cartera, nombre: nombre(cartera), descripcion: `${nc ? 'Nota crédito' : 'Factura'} (sin número)`, debito: nc ? 0 : t.total, credito: nc ? t.total : 0, cc: null });
    const cs = this.calculos();
    for (const l of this.usadas()) {
      const c = cs.get(l.clave) as Calculo;
      out.push({ cuenta: l.cuenta, nombre: nombre(l.cuenta), descripcion: l.descripcion || this.productosPorId().get(l.productoId ?? '')?.nombre || 'Servicio',
        debito: nc ? c.sub : 0, credito: nc ? 0 : c.sub, cc: l.cc || null });
    }
    if (t.iva > 0) {
      const iva = cfg?.cuenta_iva ?? '';
      out.push({ cuenta: iva, nombre: nombre(iva), descripcion: 'IVA generado (sin número)', debito: nc ? t.iva : 0, credito: nc ? 0 : t.iva, cc: null });
    }
    return out;
  });
  readonly asiento = computed<{ lineas: LineaAsiento[]; confirmado: boolean }>(() => {
    const s = this.servidor();
    return s && !this.sucio() ? { lineas: s.asiento, confirmado: true } : { lineas: this.asientoLocal(), confirmado: false };
  });
  readonly asientoTotales = computed(() => {
    let d = 0, c = 0;
    for (const l of this.asiento().lineas) { d += centavos(l.debito); c += centavos(l.credito); }
    return { debito: d / 100, credito: c / 100, cuadra: d === c };
  });

  /** Representación gráfica: la del servidor si está guardada y sin cambios; si no, la calculada en vivo. */
  readonly vista = computed<VistaFactura>(() => {
    const o = this.original();
    const res = this.resolucionPrevista();
    const numero = o?.numero ?? null;
    const pref = res && !numero ? `${res.prefijo ?? ''}${res.siguiente}` : null;
    if (o && !this.sucio()) {
      const v = vistaDesdeDoc(o);
      return { ...v, resolucion: v.resolucion ?? (res ? { ...res } : null), resolucion_prevista: !v.resolucion && !!res, siguiente: pref,
        sin_resolucion: !v.resolucion && !res && this.resoluciones() !== null && !!this.config() };
    }
    const c = this.cliente();
    const cs = this.calculos();
    const t = this.totales();
    return {
      tipo: this.tipo(), numero, estado: 'BORRADOR', modo: this.config()?.modo ?? null, ambiente: this.config()?.ambiente ?? null,
      fecha: this.fechaEmision(), hora: null, vencimiento: this.formaPago() === '2' ? (this.vencimiento() || sumarDias(this.fechaEmision(), 30)) : this.fechaEmision(),
      forma_pago: this.formaPago(), medio_pago: this.medioPago() || null, moneda: o?.moneda ?? 'COP',
      cliente: c ? { nombre: c.nombre, tipo_documento: c.tipo_documento, numero: c.numero, dv: c.dv, direccion: c.direccion, municipio_dane: c.municipio_dane,
        email: c.email_facturacion ?? c.email, telefono: c.telefono } : null,
      lineas: this.usadas().map((l, i) => {
        const k = cs.get(l.clave) as Calculo;
        return { linea: i + 1, codigo: l.codigo || this.productosPorId().get(l.productoId ?? '')?.codigo || null,
          descripcion: l.descripcion || this.productosPorId().get(l.productoId ?? '')?.nombre || 'Servicio', cantidad: l.cantidad ?? 0,
          unidad: l.unidad || null, precio_unitario: l.precio ?? 0, descuento: l.descuento ?? 0, impuesto: l.impuesto, tarifa: k.tarifa,
          valor_impuesto: k.iva, subtotal: k.sub, total: k.total };
      }),
      subtotal: t.subtotal, descuentos: t.descuentos, base_gravable: t.base, iva: t.iva, total: t.total,
      observaciones: this.observaciones().trim() || null,
      resolucion: numero && o?.resolucion ? o.resolucion : res ? { ...res } : null, resolucion_prevista: !numero && !!res, siguiente: pref,
      sin_resolucion: !numero && !res && this.resoluciones() !== null && !!this.config(),
      referencia: o?.referencia ?? null, concepto_correccion: o?.concepto_correccion ?? null, periodo_servicio: o?.periodo_servicio ?? null,
      cufe: null, qr_texto: null, estimado: true,
    };
  });

  /** Lo que se manda al servidor (JSON snake_case). Conserva los campos que el editor no muestra. */
  private readonly cuerpo = computed(() => {
    const o = this.original();
    const lineas = this.usadas();
    let aiu: unknown = null;
    try { aiu = o?.aiu_json ? JSON.parse(o.aiu_json) : null; } catch { aiu = null; }
    return {
      claves: lineas.map(l => l.clave),
      datos: {
        tipo: this.tipo(),
        cliente_id: this.clienteId(),
        fecha_emision: this.fechaEmision(),
        vencimiento: this.formaPago() === '2' ? (this.vencimiento() || null) : null,
        forma_pago: this.formaPago(),
        medio_pago: this.medioPago() || null,
        moneda: o?.moneda ?? 'COP',
        observaciones: this.observaciones().trim() || null,
        lineas: lineas.map(l => ({
          producto_id: l.productoId, codigo: l.codigo.trim() || null, descripcion: l.descripcion.trim() || null, cantidad: l.cantidad ?? 1,
          unidad: l.unidad.trim() || null, precio_unitario: l.precio ?? 0, descuento: l.descuento ?? 0, impuesto: l.impuesto,
          cuenta_ingreso: l.cuenta.trim() || null, cc: l.cc.trim() || null, usuaria: l.usuaria, puesto: l.puesto,
        })),
        referencia_id: o?.referencia_id ?? null,
        concepto_correccion: o?.concepto_correccion ?? null,
        usuaria: o?.usuaria ?? null,
        contrato_id: o?.contrato_id ?? null,
        periodo_servicio: o?.periodo_servicio ?? null,
        origen: o?.origen ?? 'MANUAL',
        source_id: o?.source_id ?? null,
        aiu,
      },
    };
  });

  constructor() {
    // Catálogos de la empresa (se recargan al cambiarla).
    effect(() => {
      const empresa = this.ctx.empresaId();
      if (!empresa) return;
      untracked(() => this.cargarCatalogos());
    });

    // Tarifas de IVA vigentes a la fecha de emisión (parámetros con vigencia).
    effect(() => {
      const f = this.fechaEmision();
      const empresa = this.ctx.empresaId();
      if (!empresa || !/^\d{4}-\d{2}-\d{2}$/.test(f)) return;
      untracked(() => {
        const leer = (clave: string) => this.api.parametro(clave, f).pipe(
          map(p => ({ valor: typeof p.efectivo?.valor === 'number' ? p.efectivo.valor : (p.efectivo?.valor === null || p.efectivo?.valor === undefined ? null : Number(p.efectivo.valor)),
            pendiente: !!p.efectivo?.pendiente, norma: p.efectivo?.norma ?? null } as Tarifa)),
          catchError(() => of({ valor: null, pendiente: true, norma: null } as Tarifa)));
        forkJoin({ general: leer('iva.general.tarifa'), reducido: leer('iva.reducido.tarifa') }).subscribe(t => this.tarifas.set(t));
      });
    });

    // Períodos de otro año (para avisar si la fecha cae en uno cerrado).
    effect(() => {
      const f = this.fechaEmision();
      if (!/^\d{4}-/.test(f)) return;
      const anio = Number(f.slice(0, 4));
      if (anio < 2000 || anio > 2100 || anio === this.ctx.anio()) return;
      untracked(() => {
        if (this.periodosCache()[anio]) return;
        this.api.periodos(anio).subscribe({ next: ps => this.periodosCache.update(c => ({ ...c, [anio]: ps })), error: () => {} });
      });
    });

    // Ruta: /facturacion/nueva, /facturacion/nueva?desde=<id> (duplicar) o /facturacion/documentos/:id/editar.
    combineLatest([this.route.paramMap, this.route.queryParamMap]).pipe(takeUntilDestroyed()).subscribe(([p, q]) => {
      const id = p.get('id');
      if (id) this.cargar(id, false);
      else if (q.get('desde')) this.cargar(q.get('desde') as string, true);
      else this.reiniciar(false);
    });

    // Tras el primer guardado la URL pasa a …/:id/editar sin navegar: si luego piden «Nueva factura»
    // el router ve la misma URL y la ignora; aquí se atiende.
    this.router.events.pipe(filter(e => e instanceof NavigationSkipped), takeUntilDestroyed()).subscribe(e => {
      if (URL_NUEVA.test((e as NavigationSkipped).url) && this.id()) void this.nuevo();
    });
  }

  // ── Teclado ────────────────────────────────────────────────────────────────
  @HostListener('document:keydown', ['$event'])
  teclas(ev: KeyboardEvent): void {
    const ctrl = ev.ctrlKey || ev.metaKey;
    if (!ctrl) return;
    const k = ev.key.toLowerCase();
    if (k === 's') { ev.preventDefault(); void this.guardar(); }
    else if (k === 'enter' && ev.shiftKey) { ev.preventDefault(); void this.emitir(); }
    else if (k === 'enter') { ev.preventDefault(); this.agregarLinea(); }
    else if (k === 'p') { ev.preventDefault(); this.imprimir(); }
  }

  @HostListener('window:beforeunload', ['$event'])
  antesDeSalir(ev: BeforeUnloadEvent): void {
    if (this.sucio()) ev.preventDefault();
  }

  // ── Carga ──────────────────────────────────────────────────────────────────
  private cargarCatalogos(): void {
    this.api.feProductos().subscribe({ next: p => this.productos.set(p as ProductoFe[]), error: () => this.productos.set([]) });
    this.api.feConfig().subscribe({ next: c => this.config.set(c as ConfigFe), error: () => this.config.set(null) });
    this.api.feResoluciones().subscribe({ next: r => this.resoluciones.set(r as ResolucionFe[]), error: () => this.resoluciones.set([]) });
    this.api.dimensiones().subscribe({
      next: d => this.ccs.set(d.valores.filter(v => v.dimension === 'CC' && v.activa !== false).map(v => ({ codigo: v.codigo, nombre: v.nombre }))),
      error: () => this.ccs.set([]),
    });
    this.api.cuentas().subscribe({
      next: cs => { this.cuentas.set(new Map(cs.map(c => [c.codigo, c]))); this.cuentasCargadas.set(true); },
      error: () => this.cuentasCargadas.set(false),
    });
  }

  private lineaNueva(parcial: Partial<LineaEd> = {}): LineaEd {
    return {
      clave: this.siguienteClave++, productoId: null, codigo: '', descripcion: '', cantidad: 1, cantidadTxt: '1', precio: null, precioTxt: '',
      descuento: null, descuentoTxt: '', impuesto: 'IVA_GENERAL', unidad: '', cuenta: '', cc: '', usuaria: null, puesto: null, abierta: false, ...parcial,
    };
  }

  private cargar(id: string, copia: boolean): void {
    this.carga.set('cargando');
    this.errorCarga.set(null);
    this.servidor.set(null);
    this.api.feDocumento(id).subscribe({
      next: d => this.aplicar(d as DocFe, copia),
      error: e => { this.carga.set('error'); this.errorCarga.set(mensajeError(e, 'No se pudo abrir el documento')); },
    });
  }

  private aplicar(d: DocFe, copia: boolean): void {
    if (!copia && !editable(d.estado)) {
      // Ya emitido: no se edita, se consulta (y se corrige con nota crédito).
      void this.router.navigate([RUTA_FE, 'documentos', d.id], { replaceUrl: true });
      return;
    }
    const lineas = d.lineas.map(l => this.lineaNueva({
      productoId: l.producto_id,
      codigo: l.codigo ?? '', descripcion: l.descripcion ?? '',
      cantidad: num(l.cantidad), cantidadTxt: String(num(l.cantidad)).replace('.', ','),
      precio: num(l.precio_unitario), precioTxt: cifra(num(l.precio_unitario)),
      descuento: num(l.descuento) || null, descuentoTxt: num(l.descuento) ? cifra(num(l.descuento)) : '',
      impuesto: (l.impuesto ?? 'IVA_GENERAL') as Impuesto, unidad: l.unidad ?? '', cuenta: l.cuenta_ingreso ?? '', cc: l.cc ?? '',
      usuaria: l.usuaria, puesto: l.puesto,
    }));
    if (!lineas.length) lineas.push(this.lineaNueva());
    this.id.set(copia ? null : d.id);
    this.original.set(copia ? null : d);
    this.contratoOrigen.set(null);
    if (!copia && d.contrato_id) {
      this.api.feContratos().subscribe({
        next: cs => {
          const c = (cs ?? []).find(x => x['id'] === d.contrato_id);
          if (c) this.contratoOrigen.set({ codigo: String(c['codigo'] ?? ''), descripcion: String(c['descripcion'] ?? '') });
        },
        error: () => {},
      });
    }
    this.copiaDe.set(copia ? (d.numero ?? 'un borrador') : null);
    this.tipo.set(copia ? 'FACTURA' : d.tipo);
    this.clienteId.set(d.cliente_id);
    this.cliente.set(d.cliente ?? null);
    this.clienteEtiqueta.set(d.cliente ? `${d.cliente.nombre} · ${nitCompleto(d.cliente.numero, d.cliente.dv)}` : null);
    this.fechaEmision.set(copia ? hoyIso() : d.fecha_emision.substring(0, 10));
    this.formaPago.set(d.forma_pago ?? '2');
    this.vencimiento.set(copia ? sumarDias(hoyIso(), 30) : (d.vencimiento?.substring(0, 10) ?? ''));
    this.medioPago.set(d.medio_pago ?? '');
    this.observaciones.set(d.observaciones ?? '');
    this.lineas.set(lineas);
    this.reinicio.update(v => v + 1);
    this.sucio.set(copia);
    this.guardadoEn.set(null);
    this.carga.set('listo');
    if (!copia) this.validarEnServidor(d.id, lineas.map(l => l.clave));
    if (d.aiu_json) this.consultarAiu();
  }

  private consultarAiu(): void {
    this.api.parametro('facturacion.aiu.base_iva', this.fechaEmision()).subscribe({
      next: p => this.aiuPendiente.set(!!p.efectivo?.pendiente || p.efectivo?.valor === null || p.efectivo?.valor === undefined),
      error: () => this.aiuPendiente.set(true),
    });
  }

  /** Deja el editor en blanco para una factura nueva. */
  private reiniciar(actualizarUrl = true): void {
    this.id.set(null);
    this.original.set(null);
    this.copiaDe.set(null);
    this.tipo.set('FACTURA');
    this.clienteId.set(null);
    this.cliente.set(null);
    this.clienteEtiqueta.set(null);
    this.fechaEmision.set(hoyIso());
    this.formaPago.set('2');
    this.vencimiento.set(sumarDias(hoyIso(), 30));
    this.medioPago.set('');
    this.observaciones.set('');
    this.lineas.set([this.lineaNueva()]);
    this.reinicio.update(v => v + 1);
    this.servidor.set(null);
    this.sucio.set(false);
    this.guardadoEn.set(null);
    this.aviso.set(null);
    this.aiuPendiente.set(null);
    this.carga.set('listo');
    if (actualizarUrl) this.location.replaceState(`${RUTA_FE}/nueva`);
  }

  async nuevo(): Promise<void> {
    if (this.sucio()) {
      const r = await Swal.fire({
        icon: 'warning', titleText: 'Hay cambios sin guardar', text: '¿Descartarlos y empezar una factura nueva?',
        showCancelButton: true, confirmButtonText: 'Descartar cambios', cancelButtonText: 'Seguir editando',
      });
      if (!r.isConfirmed) return;
    }
    this.reiniciar();
  }

  // ── Edición ────────────────────────────────────────────────────────────────
  private marcar(): void {
    this.sucio.set(true);
  }

  ponerFecha(v: string): void {
    const antes = this.fechaEmision();
    this.fechaEmision.set(v);
    // El vencimiento se corre con la emisión si seguía el plazo por defecto.
    if (this.formaPago() === '2' && /^\d{4}-\d{2}-\d{2}$/.test(v) && (!this.vencimiento() || this.vencimiento() === sumarDias(antes, 30))) {
      this.vencimiento.set(sumarDias(v, 30));
    }
    this.marcar();
  }

  ponerFormaPago(v: string): void {
    this.formaPago.set(v);
    if (v === '2' && !this.vencimiento()) this.vencimiento.set(sumarDias(this.fechaEmision(), 30));
    this.marcar();
  }

  poner(campo: 'vencimiento' | 'medioPago' | 'observaciones', v: string): void {
    this[campo].set(v);
    this.marcar();
  }

  plazo(dias: number): void {
    this.vencimiento.set(sumarDias(this.fechaEmision(), dias));
    this.marcar();
  }

  elegirCliente(t: Tercero | null): void {
    this.cliente.set(t);
    this.clienteId.set(t?.id ?? null);
    this.clienteEtiqueta.set(t ? `${t.nombre} · ${nitCompleto(t.numero, t.dv)}` : null);
    this.marcar();
  }

  verCliente(): void {
    const id = this.clienteId();
    if (id) this.panel.abrir({ tipo: 'tercero', id });
  }

  private editar(clave: number, fn: (l: LineaEd) => LineaEd): void {
    this.lineas.update(ls => ls.map(l => (l.clave === clave ? fn(l) : l)));
    this.marcar();
  }

  elegirProducto(clave: number, productoId: string): void {
    const p = this.productosPorId().get(productoId) ?? null;
    this.editar(clave, l => {
      const previo = l.productoId ? this.productosPorId().get(l.productoId) ?? null : null;
      if (!p) return { ...l, productoId: null, codigo: previo && l.codigo === previo.codigo ? '' : l.codigo };
      const precioPrevio = l.precio === null || (previo && l.precio === num(previo.precio));
      const precio = precioPrevio ? num(p.precio) : l.precio;
      return {
        ...l, productoId: p.id, codigo: p.codigo,
        descripcion: !l.descripcion.trim() || (previo && l.descripcion === previo.nombre) ? p.nombre : l.descripcion,
        precio, precioTxt: precio === null ? '' : cifra(precio),
        impuesto: (p.impuesto ?? 'IVA_GENERAL') as Impuesto, unidad: p.unidad ?? '', cuenta: p.cuenta_ingreso ?? l.cuenta, cc: p.cc ?? l.cc,
      };
    });
  }

  ponerTexto(clave: number, campo: 'descripcion' | 'codigo' | 'unidad' | 'cc', v: string): void {
    this.editar(clave, l => ({ ...l, [campo]: v }));
  }

  ponerImpuesto(clave: number, v: string): void {
    this.editar(clave, l => ({ ...l, impuesto: v as Impuesto }));
  }

  ponerCuenta(clave: number, codigo: string): void {
    this.editar(clave, l => ({ ...l, cuenta: (codigo ?? '').trim() }));
  }

  elegirCuenta(clave: number, c: Cuenta | null): void {
    if (!c) return;
    if (!this.cuentas().has(c.codigo)) this.cuentas.update(m => new Map(m).set(c.codigo, c));
    this.editar(clave, l => ({ ...l, cuenta: c.codigo }));
  }

  verCuenta(codigo: string): void {
    if (codigo) this.panel.abrir({ tipo: 'cuenta', codigo });
  }

  escribirMonto(clave: number, campo: CampoMonto, texto: string): void {
    const n = leerMonto(texto);
    this.editar(clave, l => ({ ...l, [campo]: n, [`${campo}Txt`]: texto }));
  }

  salirMonto(clave: number, campo: CampoMonto): void {
    this.lineas.update(ls => ls.map(l => {
      if (l.clave !== clave) return l;
      const n = l[campo];
      if (n === null) return l;
      const txt = campo === 'cantidad' ? String(n).replace('.', ',') : n === 0 && campo === 'descuento' ? '' : cifra(n);
      return txt === l[`${campo}Txt`] ? l : { ...l, [`${campo}Txt`]: txt, ...(campo === 'descuento' && n === 0 ? { descuento: null } : {}) };
    }));
  }

  montoMal(texto: string, n: number | null): boolean {
    return texto.trim() !== '' && n === null;
  }

  alternarDetalle(clave: number): void {
    this.lineas.update(ls => ls.map(l => (l.clave === clave ? { ...l, abierta: !l.abierta } : l)));
  }

  agregarLinea(): void {
    const l = this.lineaNueva();
    this.lineas.update(ls => [...ls, l]);
    afterNextRender(() => (document.getElementById(`ef-prod-${l.clave}`) as HTMLSelectElement | null)?.focus(), { injector: this.injector });
  }

  duplicarLinea(clave: number): void {
    const ls = this.lineas();
    const i = ls.findIndex(l => l.clave === clave);
    if (i < 0) return;
    const copia = { ...ls[i], clave: this.siguienteClave++ };
    this.lineas.set([...ls.slice(0, i + 1), copia, ...ls.slice(i + 1)]);
    this.marcar();
  }

  quitarLinea(clave: number): void {
    const resto = this.lineas().filter(l => l.clave !== clave);
    this.lineas.set(resto.length ? resto : [this.lineaNueva()]);
    this.marcar();
  }

  enBlanco(l: LineaEd): boolean {
    return !l.productoId && !l.descripcion.trim() && !l.precioTxt.trim() && !l.cuenta.trim();
  }

  nivelLinea(clave: number): 'ERROR' | 'AVISO' | null {
    const hs = this.porLinea().get(clave);
    if (!hs?.length) return null;
    return hs.some(x => x.nivel === 'ERROR') ? 'ERROR' : 'AVISO';
  }

  textoLinea(clave: number): string {
    return (this.porLinea().get(clave) ?? []).map(x => x.texto).join('\n');
  }

  irAHallazgo(x: HallazgoVista): void {
    if (x.clave !== null) {
      document.getElementById(`ef-linea-${x.clave}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      (document.getElementById(`ef-prod-${x.clave}`) as HTMLElement | null)?.focus();
    } else if (x.codigo === 'CLIENTE' || x.codigo === 'DV' || x.codigo === 'MUNICIPIO' || x.codigo === 'CORREO') {
      if (x.codigo === 'CLIENTE') (document.querySelector('.ef-cliente input') as HTMLInputElement | null)?.focus();
      else this.verCliente();
    } else if (x.codigo === 'RESOLUCION' || x.codigo === 'RANGO_AGOTADO') {
      void this.router.navigate([RUTA_FE, 'configuracion'], { queryParams: { tab: 'resoluciones' } });
    } else if (x.codigo === 'AIU_PENDIENTE') {
      this.panel.abrir({ tipo: 'parametro', clave: 'facturacion.aiu.base_iva' });
    } else if (x.codigo === 'PARAMETRO_PENDIENTE') {
      this.panel.abrir({ tipo: 'parametro', clave: 'iva.general.tarifa' });
    } else if (x.codigo === 'FECHA' || x.codigo === 'VENCIMIENTO' || x.codigo === 'PERIODO') {
      (document.getElementById('ef-fecha') as HTMLInputElement | null)?.focus();
    }
  }

  // ── Guardar, validar y emitir ──────────────────────────────────────────────
  private avisar(tono: 'ok' | 'warn' | 'error' | 'info', texto: string): void {
    this.aviso.set({ tono, texto });
    if (this.temporizadorAviso) clearTimeout(this.temporizadorAviso);
    this.temporizadorAviso = setTimeout(() => this.aviso.set(null), tono === 'error' ? 9000 : 4500);
  }

  private validarEnServidor(id: string, claves: number[]): void {
    this.validandoServidor.set(true);
    forkJoin({
      hallazgos: this.api.feValidar(id).pipe(catchError(() => of(null))),
      asiento: this.api.feAsientoPrevio(id).pipe(catchError(() => of(null))),
    }).subscribe(r => {
      this.validandoServidor.set(false);
      if (!r.hallazgos && !r.asiento) return;
      this.servidor.set({
        hallazgos: r.hallazgos ?? [],
        asiento: (r.asiento ?? []).map(l => ({ cuenta: l.cuenta, nombre: l.nombre, descripcion: l.descripcion, debito: num(l.debito), credito: num(l.credito), cc: l.cc })),
        claves,
      });
    });
  }

  /** Guarda el borrador (crea o actualiza) y trae la validación y el asiento del servidor. */
  async guardar(silencioso = false): Promise<boolean> {
    if (this.ocupado()) return false;
    if (!this.clienteId()) {
      this.avisar('error', 'Elija el cliente antes de guardar.');
      (document.querySelector('.ef-cliente input') as HTMLInputElement | null)?.focus();
      return false;
    }
    const { datos, claves } = this.cuerpo();
    this.guardando.set(true);
    try {
      const id = this.id();
      const d = (await firstValueFrom(id ? this.api.feActualizarDocumento(id, datos) : this.api.feCrearDocumento(datos))) as DocFe;
      this.guardando.set(false);
      this.original.set(d);
      this.guardadoEn.set(new Date());
      this.sucio.set(false);
      if (!id) {
        this.id.set(d.id);
        this.copiaDe.set(null);
        this.location.replaceState(`${RUTA_FE}/documentos/${d.id}/editar`);
      }
      this.validarEnServidor(d.id, claves);
      if (!silencioso) this.avisar('ok', `Borrador guardado · ${pesos(d.total, { decimales: true })}`);
      this.ctx.avisarCambios();
      return true;
    } catch (e) {
      this.guardando.set(false);
      this.avisar('error', mensajeError(e, 'No se pudo guardar el borrador'));
      return false;
    }
  }

  async emitir(): Promise<void> {
    if (this.ocupado()) return;
    const locales = this.hallazgosLocales().filter(x => x.nivel === 'ERROR');
    if (locales.length) {
      this.avisar('error', `Corrija ${locales.length} error(es) antes de emitir: ${locales[0].texto}`);
      this.irAHallazgo(locales[0]);
      return;
    }
    if (!this.id() || this.sucio()) {
      if (!(await this.guardar(true))) return;
    }
    // Espera la validación del servidor del último guardado.
    for (let i = 0; i < 40 && this.validandoServidor(); i++) await new Promise(r => setTimeout(r, 100));
    const errs = this.hallazgosServidor().filter(x => x.nivel === 'ERROR');
    if (errs.length) {
      await Swal.fire({
        icon: 'error', titleText: 'El servidor encontró errores',
        html: `<ul style="text-align:left;margin:0;padding-left:18px;font-size:14px">${errs.map(x => `<li>${escapar((x.numero ? `Línea ${x.numero}: ` : '') + x.texto)}</li>`).join('')}</ul>`,
        confirmButtonText: 'Corregir',
      });
      return;
    }
    const o = this.original();
    if (!o) return;
    this.emitiendo.set(true);
    const r = await confirmarYEmitir(this.api, o, o.cliente?.nombre ?? this.cliente()?.nombre);
    this.emitiendo.set(false);
    if (!r) return;
    this.ctx.avisarCambios();
    this.sucio.set(false);
    if (editable(r.estado)) { this.original.set(r); return; }
    void this.router.navigate([RUTA_FE, 'documentos', r.id], { replaceUrl: true });
  }

  async descartar(): Promise<void> {
    const o = this.original();
    if (!o || !descartable(o) || this.ocupado()) return;
    if (!(await pedirDescarte(this.api, o, o.cliente?.nombre ?? this.cliente()?.nombre))) return;
    this.sucio.set(false);
    this.ctx.avisarCambios();
    void this.router.navigate([RUTA_FE, 'documentos'], { replaceUrl: true });
  }

  imprimir(): void {
    this.panel.cerrar();
    this.vistaMovil.set('previa');
    setTimeout(() => window.print(), 80);
  }

  volver(): void {
    const id = this.id();
    void this.router.navigate([RUTA_FE, 'documentos'], id ? { queryParams: { doc: id } } : {});
  }

  tipoDocCliente(c: Tercero): string {
    return TIPOS_DOC_ID[c.tipo_documento] ?? c.tipo_documento;
  }

  nit(c: Tercero): string {
    return nitCompleto(c.numero, c.tipo_documento === '31' ? c.dv : null);
  }

  ccExiste(cc: string): boolean {
    return this.ccs().some(x => x.codigo === cc);
  }

  /** true = DV correcto, false = no corresponde, null = no aplica (no es NIT). */
  dvOk(c: Tercero): boolean | null {
    if (c.tipo_documento !== '31') return null;
    return !!c.dv && dvNit(c.numero) === c.dv;
  }

  /** Texto corto de la opción de impuesto con la tarifa vigente a la fecha: «IVA 19 %», «IVA red. 5 %». */
  opcionImpuesto(imp: Impuesto): string {
    if (imp === 'EXCLUIDO') return 'Excluido';
    if (imp === 'EXENTO') return 'Exento 0 %';
    return `${imp === 'IVA_REDUCIDO' ? 'IVA red.' : 'IVA'} ${this.tarifaTexto(imp)}`;
  }

  tarifaTexto(imp: Impuesto): string {
    const t = this.tarifaDe(imp);
    if (imp === 'EXCLUIDO') return 'sin IVA';
    if (imp === 'EXENTO') return '0 %';
    if (!t) return '…';
    return t.valor === null || t.pendiente ? 'pendiente' : `${String(t.valor).replace('.', ',')} %`;
  }

  horaGuardado(): string {
    const d = this.guardadoEn();
    return d ? d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }) : '';
  }
}
