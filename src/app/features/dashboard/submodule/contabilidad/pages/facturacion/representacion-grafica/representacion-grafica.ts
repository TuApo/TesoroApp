import { ChangeDetectionStrategy, Component, computed, effect, input, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

import { Empresa } from '../../../core/fincore.models';
import { cifra, fechaCorta, nitCompleto, pesos } from '../../../core/formato';
import { montoEnLetrasCOP } from '@/app/features/dashboard/submodule/hiring/components/generate-contracting-documents/salario.util';
import {
  ResolucionDoc, TIPOS_DOC_ID, num, r2, textoAmbiente, textoConcepto, textoFormaPago, textoMedioPago, textoModo, tipoFe,
} from '../fe-comun';

/** Lo que pinta la representación gráfica: sale de un documento guardado o del editor en vivo. */
export interface VistaFactura {
  tipo: string;
  numero: string | null;
  estado: string;
  modo: string | null;
  ambiente: string | null;
  fecha: string;
  hora: string | null;
  vencimiento: string | null;
  forma_pago: string | null;
  medio_pago: string | null;
  moneda: string | null;
  cliente: {
    nombre: string; tipo_documento: string | null; numero: string; dv: string | null; direccion: string | null;
    municipio_dane: string | null; email: string | null; telefono: string | null;
  } | null;
  lineas: {
    linea: number; codigo: string | null; descripcion: string; cantidad: number; unidad: string | null; precio_unitario: number;
    descuento: number; impuesto: string | null; tarifa: number | null; valor_impuesto: number; subtotal: number; total: number;
  }[];
  subtotal: number;
  descuentos: number;
  base_gravable: number;
  iva: number;
  total: number;
  observaciones: string | null;
  resolucion: ResolucionDoc | null;
  /** El editor muestra la resolución que se USARÁ y el consecutivo siguiente. */
  resolucion_prevista?: boolean;
  /** El editor sabe que NO hay resolución activa y vigente (sin él, un borrador solo dice que se asigna al emitir). */
  sin_resolucion?: boolean;
  siguiente?: string | null;
  referencia: { numero: string | null; cufe_cude: string | null; fecha_emision: string } | null;
  concepto_correccion: string | null;
  periodo_servicio: string | null;
  cufe: string | null;
  qr_texto: string | null;
  /** El editor marca cifras aún no confirmadas por el servidor. */
  estimado?: boolean;
}

/** Documento del servidor → vista. */
export function vistaDesdeDoc(d: {
  tipo: string; numero: string | null; estado: string; modo: string | null; ambiente: string | null; fecha_emision: string; hora_emision: string | null;
  vencimiento: string | null; forma_pago: string | null; medio_pago: string | null; moneda: string | null; subtotal: number; descuentos: number;
  base_gravable: number; iva: number; total: number; observaciones: string | null; concepto_correccion: string | null; periodo_servicio: string | null;
  cufe_cude: string | null; qr_texto: string | null; resolucion?: ResolucionDoc; referencia?: { numero: string | null; cufe_cude: string | null; fecha_emision: string };
  cliente: { nombre: string; tipo_documento: string; numero: string; dv: string | null; direccion: string | null; municipio_dane: string | null;
    email: string | null; email_facturacion: string | null; telefono: string | null } | null;
  lineas: { linea: number; codigo: string | null; descripcion: string; cantidad: number; unidad: string | null; precio_unitario: number; descuento: number; precio_xml?: string; descuento_xml?: string | null;
    impuesto: string | null; tarifa: number | null; valor_impuesto: number; subtotal: number; total: number }[];
}): VistaFactura {
  const c = d.cliente;
  return {
    tipo: d.tipo, numero: d.numero, estado: d.estado, modo: d.modo, ambiente: d.ambiente, fecha: d.fecha_emision, hora: d.hora_emision,
    vencimiento: d.vencimiento, forma_pago: d.forma_pago, medio_pago: d.medio_pago, moneda: d.moneda,
    cliente: c ? {
      nombre: c.nombre, tipo_documento: c.tipo_documento, numero: c.numero, dv: c.dv, direccion: c.direccion, municipio_dane: c.municipio_dane,
      email: c.email_facturacion ?? c.email, telefono: c.telefono,
    } : null,
    lineas: (d.lineas ?? []).map(l => ({
      linea: l.linea, codigo: l.codigo, descripcion: l.descripcion, cantidad: num(l.cantidad), unidad: l.unidad, // Lo que dice el XML (anexo §5.8): a precio neto cuando dos decimales no reproducen el descuento.
      precio_unitario: num(l.precio_xml ?? l.precio_unitario),
      descuento: num(l.precio_xml === undefined ? l.descuento : l.descuento_xml ?? 0), impuesto: l.impuesto, tarifa: l.tarifa === null || l.tarifa === undefined ? null : num(l.tarifa),
      valor_impuesto: num(l.valor_impuesto), subtotal: num(l.subtotal), total: num(l.total),
    })),
    subtotal: num(d.subtotal),
    // Con precio neto el descuento no está en el XML: la fila solo suma lo que se declara (anexo §5.8).
    descuentos: (d.lineas ?? []).some(l => l.precio_xml !== undefined) ? (d.lineas ?? []).reduce((t, l) => t + num(l.descuento_xml ?? 0), 0) : num(d.descuentos), base_gravable: num(d.base_gravable), iva: num(d.iva), total: num(d.total),
    observaciones: d.observaciones, resolucion: d.resolucion ?? null, referencia: d.referencia ?? null, concepto_correccion: d.concepto_correccion,
    periodo_servicio: d.periodo_servicio, cufe: d.cufe_cude, qr_texto: d.qr_texto,
  };
}

/**
 * Representación gráfica de la factura electrónica [FE-09]: emisor, resolución, adquiriente,
 * líneas, totales, valor en letras, CUFE y código QR. Es la MISMA en la vista previa del editor,
 * en la lista (vista lateral) y en la página del documento, y es lo único que se imprime.
 *
 * El QR se genera en el navegador con la librería `qrcode` (ya en el proyecto) a partir del texto
 * que calcula el servidor al emitir; si no cargara, se muestra el texto del QR en un recuadro.
 * Se adapta a su contenedor (container queries), no a la ventana.
 */
@Component({
  selector: 'app-fin-fe-representacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule],
  templateUrl: './representacion-grafica.html',
  styleUrls: ['./representacion-grafica.css'],
})
export class RepresentacionGrafica {
  readonly vista = input.required<VistaFactura>();
  readonly empresa = input<Empresa | null>(null);

  readonly cifra = cifra;
  readonly pesos = pesos;
  readonly fecha = fechaCorta;
  readonly textoFormaPago = textoFormaPago;
  readonly textoMedioPago = textoMedioPago;
  readonly textoConcepto = textoConcepto;

  readonly qrImagen = signal<string | null>(null);
  readonly qrFallo = signal(false);

  readonly titulo = computed(() => tipoFe(this.vista().tipo).titulo);
  readonly borrador = computed(() => !this.vista().numero);
  readonly sinValorFiscal = computed(() => {
    const v = this.vista();
    return v.modo === 'SIMULADO' || (!!v.ambiente && v.ambiente !== 'PRODUCCION');
  });
  readonly marcaAgua = computed(() => {
    const v = this.vista();
    if (v.estado === 'ANULADO_NC') return 'ANULADA';
    if (!v.numero) return 'BORRADOR';
    if (v.estado === 'RECHAZADO_DIAN') return 'RECHAZADA';
    return null;
  });
  readonly canal = computed(() => {
    const v = this.vista();
    return [v.modo ? textoModo(v.modo) : null, v.ambiente ? `ambiente de ${textoAmbiente(v.ambiente).toLowerCase()}` : null].filter(Boolean).join(' · ');
  });
  readonly emisorNit = computed(() => {
    const e = this.empresa();
    return e ? nitCompleto(e.nit, e.dv) : '';
  });
  readonly emisorContacto = computed(() => {
    const e = this.empresa();
    return e ? [e.telefono, e.email].filter(Boolean).join(' · ') : '';
  });
  readonly clienteDoc = computed(() => {
    const c = this.vista().cliente;
    if (!c) return '';
    const tipo = TIPOS_DOC_ID[c.tipo_documento ?? ''] ?? 'Doc.';
    return `${tipo} ${nitCompleto(c.numero, c.tipo_documento === '31' ? c.dv : null)}`;
  });
  /** IVA agrupado por tarifa (como en el cuadro de impuestos del XML). */
  readonly ivaPorTarifa = computed(() => {
    const m = new Map<string, { tarifa: number | null; base: number; valor: number }>();
    for (const l of this.vista().lineas) {
      if (!l.impuesto || !l.impuesto.startsWith('IVA_')) continue;
      const k = String(l.tarifa ?? 'pendiente');
      const g = m.get(k) ?? { tarifa: l.tarifa, base: 0, valor: 0 };
      g.base = r2(g.base + l.subtotal);
      g.valor = r2(g.valor + l.valor_impuesto);
      m.set(k, g);
    }
    return [...m.values()];
  });
  readonly letras = computed(() => {
    const t = this.vista().total;
    if (!t) return '';
    const cent = Math.round((Math.abs(t) - Math.floor(Math.abs(t))) * 100);
    const base = montoEnLetrasCOP(Math.floor(Math.abs(t)), 'M/CTE');
    return cent ? base.replace(/ M\/CTE$/, ` CON ${String(cent).padStart(2, '0')}/100 M/CTE`) : base;
  });
  readonly qrPendienteUrl = computed(() => /pendiente de validaci/i.test(this.vista().qr_texto ?? ''));

  constructor() {
    effect(() => {
      const texto = this.vista().qr_texto;
      untracked(() => void this.generarQr(texto));
    });
  }

  private ultimoQr: string | null = null;

  private async generarQr(texto: string | null): Promise<void> {
    if (texto === this.ultimoQr) return;
    this.ultimoQr = texto;
    this.qrImagen.set(null);
    this.qrFallo.set(false);
    if (!texto) return;
    try {
      const mod: any = await import('qrcode');
      const QR = mod.default ?? mod;
      const url: string = await QR.toDataURL(texto, { errorCorrectionLevel: 'M', margin: 1, width: 220 });
      if (this.ultimoQr === texto) this.qrImagen.set(url);
    } catch {
      this.qrFallo.set(true);
    }
  }

  tarifaTexto(t: number | null): string {
    return t === null || t === undefined ? 'pendiente' : `${String(t).replace('.', ',')} %`;
  }

  impuestoCorto(l: { impuesto: string | null; tarifa: number | null }): string {
    if (!l.impuesto) return '—';
    if (l.impuesto === 'EXCLUIDO') return 'Excl.';
    if (l.impuesto === 'EXENTO') return 'Exento';
    return l.tarifa === null ? 'IVA ?' : `${String(l.tarifa).replace('.', ',')} %`;
  }

  cantidad(v: number): string {
    return new Intl.NumberFormat('es-CO', { maximumFractionDigits: 4 }).format(v);
  }
}
