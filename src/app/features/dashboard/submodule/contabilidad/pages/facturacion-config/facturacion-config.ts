import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { Tercero } from '../../core/fincore.models';
import { cifra, fechaCorta, fechaHora, hoyIso, leerMonto, nitCompleto, pesos } from '../../core/formato';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';
import { SelectorTercero } from '../../components/selector-tercero/selector-tercero';
import { HabilitacionPasos } from '../habilitacion-pasos/habilitacion-pasos';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';
import {
  ConfigFe, ContratoFe, DocFe, DocFeFila, IMPUESTOS, Impuesto, MODOS_FE, ProductoFe, RUTA_FE, ResolucionFe, diasHasta, num, textoAmbiente,
  textoImpuesto, textoModo,
} from '../facturacion/fe-comun';

type Tab = 'modo' | 'resoluciones' | 'productos' | 'contratos' | 'habilitacion';
type EstadoPaso = 'hecho' | 'pendiente' | 'no_aplica' | 'sin_dato';

interface PasoHabilitacion { id: string; titulo: string; estado: EstadoPaso; detalle: string; accion?: { etiqueta: string; tab?: Tab; ruta?: string } }

/** Campos configurables (los mismos que acepta el servidor en /config/solicitud). */
const CAMPOS_CONFIG: { clave: keyof ConfigFe; etiqueta: string; secreto?: boolean }[] = [
  { clave: 'modo', etiqueta: 'Modo' },
  { clave: 'ambiente', etiqueta: 'Ambiente' },
  { clave: 'activo_produccion', etiqueta: 'Activo en producción' },
  { clave: 'proveedor_nombre', etiqueta: 'Proveedor tecnológico' },
  { clave: 'proveedor_url', etiqueta: 'URL del proveedor' },
  { clave: 'proveedor_credencial_ref', etiqueta: 'Credencial del proveedor', secreto: true },
  { clave: 'software_id', etiqueta: 'Software ID (modo B)' },
  { clave: 'software_pin_ref', etiqueta: 'PIN del software', secreto: true },
  { clave: 'test_set_id', etiqueta: 'TestSetId' },
  { clave: 'certificado_ref', etiqueta: 'Certificado de firma', secreto: true },
  { clave: 'certificado_titular', etiqueta: 'Titular del certificado' },
  { clave: 'certificado_vence', etiqueta: 'Vencimiento del certificado' },
  { clave: 'correo_remitente', etiqueta: 'Correo remitente' },
  { clave: 'tributo_emisor', etiqueta: 'Tributo del emisor' },
  { clave: 'fabricante_nombre', etiqueta: 'Fabricante del software' },
  { clave: 'fabricante_razon_social', etiqueta: 'Razón social del fabricante' },
  { clave: 'fabricante_software', etiqueta: 'Nombre del software' },
  { clave: 'leyendas', etiqueta: 'Leyendas de la factura' },
  { clave: 'cuenta_cartera', etiqueta: 'Cuenta de cartera' },
  { clave: 'cuenta_iva', etiqueta: 'Cuenta de IVA generado' },
];

type FormConfig = Record<string, string | boolean>;

interface FormResolucion {
  tipo_documento: string; numero_resolucion: string; fecha_resolucion: string; prefijo: string; rango_desde: string; rango_hasta: string;
  vigencia_desde: string; vigencia_hasta: string; clave_tecnica_ref: string; ambiente: string; sede: string;
}

interface FormProducto {
  editando: boolean; codigo: string; nombre: string; descripcion: string; unspsc: string; unidad: string; precio: string; impuesto: Impuesto;
  cuenta_ingreso: string; cc: string; activo: boolean;
}

interface FormContrato {
  editando: boolean; cliente_id: string | null; cliente_etiqueta: string | null; codigo: string; descripcion: string; producto_id: string; cantidad: string;
  tarifa: string; aiu_admin_pct: string; aiu_imprevistos_pct: string; aiu_utilidad_pct: string; dia_facturacion: string; usuaria: string;
  vigente_desde: string; vigente_hasta: string; activo: boolean;
  /** FIJA = factura la tarifa · NOMINA_EST = costo real de la nómina de la usuaria + AIU [FE-07]. */
  modalidad: 'FIJA' | 'NOMINA_EST'; cuenta_aiu: string;
}

const UNIDADES = [
  { valor: '94', texto: 'Unidad' }, { valor: 'MON', texto: 'Mes' }, { valor: 'DAY', texto: 'Día' }, { valor: 'HUR', texto: 'Hora' },
  { valor: 'KGM', texto: 'Kilogramo' }, { valor: 'LTR', texto: 'Litro' }, { valor: 'MTR', texto: 'Metro' },
];

/**
 * Configuración de facturación electrónica: modo y ambiente (con solicitud + aprobación de otra
 * persona), resoluciones de numeración (se registran inactivas y las activa otra persona),
 * productos y servicios, contratos recurrentes con «Facturar período» y el asistente de
 * habilitación en modo lectura (marca lo que el sistema ya sabe).
 */
@Component({
  selector: 'app-fin-facturacion-config',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [...TABLA_ESTANDAR, MatIconModule, MatTooltipModule, RouterLink, SelectorCuenta, SelectorTercero, HabilitacionPasos],
  templateUrl: './facturacion-config.html',
  styleUrls: ['../../styles/fin-comun.css', './facturacion-config.css'],
})
export class FacturacionConfig {
  private api = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly textoModo = textoModo;
  readonly textoAmbiente = textoAmbiente;
  readonly textoImpuesto = textoImpuesto;
  readonly impuestos = IMPUESTOS;
  readonly unidades = UNIDADES;
  readonly diasHasta = diasHasta;
  readonly hoy = hoyIso();
  readonly modos = [
    { valor: 'SIMULADO', titulo: 'Simulado', sub: 'Habilitación sin proveedor', icono: 'science',
      texto: 'Recorre el ciclo completo (número, CUFE, XML, aceptación, asiento, RADIAN) sin enviar nada a la DIAN. Sirve para probar y capacitar; los documentos no tienen validez fiscal.' },
    { valor: 'PROVEEDOR', titulo: 'Modo A', sub: 'Proveedor tecnológico', icono: 'hub',
      texto: 'Un proveedor autorizado por la DIAN firma, transmite y custodia. Contabilidad le envía cada documento por su API. Es la forma recomendada para arrancar.' },
    { valor: 'PROPIO', titulo: 'Modo B', sub: 'Software propio', icono: 'developer_board',
      texto: 'Contabilidad firma con el certificado de la empresa y transmite directo a los servicios web de la DIAN. Exige habilitación con set de pruebas (fase F3).' },
  ];

  private qp = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  readonly tab = computed<Tab>(() => {
    const t = this.qp().get('tab');
    return (['modo', 'resoluciones', 'productos', 'contratos', 'habilitacion'] as Tab[]).includes(t as Tab) ? (t as Tab) : 'modo';
  });

  // ── Datos ──────────────────────────────────────────────────────────────────
  readonly config = signal<ConfigFe | null>(null);
  readonly resoluciones = signal<ResolucionFe[]>([]);
  readonly productos = signal<ProductoFe[]>([]);
  readonly contratos = signal<ContratoFe[]>([]);
  readonly docsMuestra = signal<DocFeFila[] | null>(null);
  readonly ccs = signal<{ codigo: string; nombre: string }[]>([]);
  readonly aiu = signal<{ pendiente: boolean; propuesto: unknown } | null>(null);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly ocupado = signal(false);
  /** Quién está operando (de /estado): las acciones de administrador se deshabilitan con su explicación. */
  readonly usuario = signal<{ ref: string | null; nombre: string | null; es_admin: boolean } | null>(null);
  readonly esAdmin = computed(() => this.usuario()?.es_admin === true);
  readonly motivoNoAdmin = 'Solo un administrador de Contabilidad (roles ADMIN o GERENCIA) puede hacerlo';
  /** Quien pidió el cambio no lo aprueba (doble aprobación). */
  readonly pidioElCambio = computed(() => {
    const u = this.usuario(), c = this.config();
    return !!u?.ref && !!c?.cambio_solicitado_por_ref && u.ref === c.cambio_solicitado_por_ref;
  });

  // ── Modo y ambiente ────────────────────────────────────────────────────────
  readonly formConfig = signal<FormConfig | null>(null);
  readonly campos = CAMPOS_CONFIG;
  readonly pendiente = computed(() => {
    const c = this.config();
    if (!c?.cambio_pendiente_json) return null;
    let cambios: Record<string, unknown> = {};
    try { cambios = JSON.parse(c.cambio_pendiente_json); } catch { /* texto no JSON */ }
    return {
      por: c.cambio_solicitado_por, en: c.cambio_solicitado_en,
      filas: Object.entries(cambios).map(([k, v]) => {
        const def = CAMPOS_CONFIG.find(x => x.clave === k);
        return { clave: k, etiqueta: def?.etiqueta ?? k, actual: this.textoValor(k, (c as unknown as Record<string, unknown>)[k]),
          propuesto: def?.secreto ? '••• (referencia nueva)' : this.textoValor(k, v) };
      }),
    };
  });
  readonly cambiosForm = computed(() => {
    const f = this.formConfig(), c = this.config();
    if (!f || !c) return {} as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const campo of CAMPOS_CONFIG) {
      const k = campo.clave as string;
      const v = f[k];
      if (campo.secreto) { if (typeof v === 'string' && v.trim()) out[k] = v.trim(); continue; }
      if (k === 'activo_produccion') { if (v !== !!c.activo_produccion) out[k] = v; continue; }
      const actual = String((c as unknown as Record<string, unknown>)[k] ?? '').substring(0, k === 'certificado_vence' ? 10 : undefined);
      const nuevo = String(v ?? '').trim();
      if (nuevo !== actual) out[k] = nuevo || null;
    }
    return out;
  });
  readonly numCambios = computed(() => Object.keys(this.cambiosForm()).length);

  // ── Resoluciones ───────────────────────────────────────────────────────────
  readonly formRes = signal<FormResolucion | null>(null);
  readonly intentoRes = signal(false);
  readonly problemasRes = computed<string[]>(() => {
    const f = this.formRes();
    if (!f) return [];
    const out: string[] = [];
    if (!f.numero_resolucion.trim()) out.push('Indique el número de la resolución.');
    const d = Number(f.rango_desde), h = Number(f.rango_hasta);
    if (!f.rango_desde || !f.rango_hasta || !Number.isInteger(d) || !Number.isInteger(h) || d < 0) out.push('Indique el rango (números enteros).');
    else if (h < d) out.push('El rango «hasta» debe ser mayor o igual que «desde».');
    if (!f.vigencia_desde || !f.vigencia_hasta) out.push('Indique la vigencia.');
    else if (f.vigencia_hasta < f.vigencia_desde) out.push('La vigencia final es anterior a la inicial.');
    if (f.prefijo && !/^[A-Za-z0-9]{0,4}$/.test(f.prefijo.trim())) out.push('El prefijo tiene hasta 4 letras o números.');
    return out;
  });

  // ── Productos ──────────────────────────────────────────────────────────────
  readonly formProd = signal<FormProducto | null>(null);
  readonly intentoProd = signal(false);
  readonly problemasProd = computed<string[]>(() => {
    const f = this.formProd();
    if (!f) return [];
    const out: string[] = [];
    if (!f.codigo.trim()) out.push('Indique el código.');
    if (!f.nombre.trim()) out.push('Indique el nombre.');
    if (f.precio.trim() && leerMonto(f.precio) === null) out.push('El precio no es un número.');
    if (!f.cuenta_ingreso.trim()) out.push('Elija la cuenta de ingreso (de movimiento).');
    return out;
  });
  readonly columnasProd: ColumnaTabla<ProductoFe>[] = [
    { id: 'codigo', header: 'Código', valor: p => p.codigo, tarjeta: 'titulo', ancho: '120px' },
    { id: 'nombre', header: 'Nombre', valor: p => p.nombre, tarjeta: 'subtitulo', minAncho: '200px' },
    { id: 'unidad', header: 'Unidad', valor: p => p.unidad ?? '', prioridad: 3, ancho: '80px' },
    { id: 'precio', header: 'Precio', align: 'right', valor: p => num(p.precio), formato: p => cifra(num(p.precio)), tarjeta: 'cuerpo' },
    { id: 'impuesto', header: 'Impuesto', valor: p => textoImpuesto(p.impuesto), prioridad: 2 },
    { id: 'cuenta', header: 'Cuenta de ingreso', valor: p => p.cuenta_ingreso ?? '', prioridad: 2, interactiva: true },
    { id: 'cc', header: 'CC', valor: p => p.cc ?? '', prioridad: 3, ancho: '80px' },
    { id: 'activo', header: 'Estado', align: 'center', valor: p => (p.activo ? 'Activo' : 'Inactivo'), tarjeta: 'badge',
      badge: p => ({ texto: p.activo ? 'Activo' : 'Inactivo', tono: p.activo ? 'ok' : 'neutro' }) },
  ];
  readonly idProd = (p: ProductoFe) => p.id;

  // ── Contratos ──────────────────────────────────────────────────────────────
  readonly formCont = signal<FormContrato | null>(null);
  /** Remonta el selector de cliente al abrir otro contrato (su texto es interno). */
  readonly reinicioCont = signal(0);
  readonly intentoCont = signal(false);
  readonly problemasCont = computed<string[]>(() => {
    const f = this.formCont();
    if (!f) return [];
    const out: string[] = [];
    const nomina = f.modalidad === 'NOMINA_EST';
    if (!f.cliente_id) out.push('Elija el cliente.');
    if (!f.codigo.trim()) out.push('Indique el código del contrato.');
    if (nomina) {
      if (!f.usuaria.trim()) out.push('Indique la usuaria (código de la dimensión USUARIA, como viene en la nómina).');
      if (!f.producto_id) out.push('Elija el producto de los costos reembolsables (de él salen la cuenta de ingreso y el CC).');
      if (!f.cuenta_aiu.trim()) out.push('Elija la cuenta de ingreso del AIU.');
      if (![f.aiu_admin_pct, f.aiu_imprevistos_pct, f.aiu_utilidad_pct].some(x => x.trim())) out.push('Indique los porcentajes de AIU que se facturan sobre el costo.');
    } else {
      if (leerMonto(f.tarifa) === null) out.push('Indique la tarifa.');
      if (f.cantidad.trim() && (leerMonto(f.cantidad) ?? 0) <= 0) out.push('La cantidad debe ser mayor que cero.');
      const dia = Number(f.dia_facturacion || '1');
      if (!Number.isInteger(dia) || dia < 1 || dia > 31) out.push('El día de facturación va de 1 a 31.');
    }
    for (const k of ['aiu_admin_pct', 'aiu_imprevistos_pct', 'aiu_utilidad_pct'] as const) {
      if (f[k].trim() && leerMonto(f[k]) === null) out.push('Los porcentajes de AIU deben ser números.');
    }
    if (f.vigente_hasta && f.vigente_desde && f.vigente_hasta < f.vigente_desde) out.push('La vigencia final es anterior a la inicial.');
    return [...new Set(out)];
  });
  readonly valorContrato = computed(() => {
    const f = this.formCont();
    if (!f) return 0;
    return Math.round((leerMonto(f.cantidad || '1') ?? 0) * (leerMonto(f.tarifa) ?? 0) * 100) / 100;
  });
  readonly productosPorId = computed(() => new Map(this.productos().map(p => [p.id, p])));
  readonly columnasCont: ColumnaTabla<ContratoFe>[] = [
    { id: 'codigo', header: 'Código', valor: c => c.codigo, tarjeta: 'titulo', ancho: '110px' },
    { id: 'cliente', header: 'Cliente', valor: c => c.cliente_nombre, tarjeta: 'subtitulo', minAncho: '200px' },
    { id: 'descripcion', header: 'Descripción', valor: c => c.descripcion ?? '', prioridad: 2 },
    { id: 'modalidad', header: 'Modalidad', align: 'center', valor: c => (c.modalidad === 'NOMINA_EST' ? 'Nómina EST' : 'Tarifa fija'), tarjeta: 'meta',
      badge: c => (c.modalidad === 'NOMINA_EST' ? { texto: 'Nómina EST', tono: 'violet', icono: 'groups' } : { texto: 'Tarifa fija', tono: 'neutro' }) },
    { id: 'usuaria', header: 'Usuaria', valor: c => c.usuaria ?? '', prioridad: 2 },
    { id: 'producto', header: 'Producto', valor: c => this.productosPorId().get(c.producto_id ?? '')?.codigo ?? '', prioridad: 3 },
    { id: 'valor', header: 'Valor por período', align: 'right', tarjeta: 'cuerpo',
      valor: c => (c.modalidad === 'NOMINA_EST' ? 0 : num(c.cantidad) * num(c.tarifa)),
      formato: c => (c.modalidad === 'NOMINA_EST' ? 'Costo de nómina + AIU'
        : `${num(c.cantidad)} × ${cifra(num(c.tarifa))} = ${cifra(num(c.cantidad) * num(c.tarifa))}`) },
    { id: 'aiu', header: 'AIU %', valor: c => (c.aiu_admin_pct === null ? '' : `${num(c.aiu_admin_pct)} / ${num(c.aiu_imprevistos_pct)} / ${num(c.aiu_utilidad_pct)}`), prioridad: 2 },
    { id: 'dia', header: 'Día', align: 'right', valor: c => c.dia_facturacion ?? 1, prioridad: 3, ancho: '60px' },
    { id: 'vigencia', header: 'Vigencia', valor: c => c.vigente_desde ?? '', formato: c => `${fechaCorta(c.vigente_desde)} → ${c.vigente_hasta ? fechaCorta(c.vigente_hasta) : 'indefinida'}`, prioridad: 3 },
    { id: 'ultimo', header: 'Último período', valor: c => c.ultimo_periodo ?? '', prioridad: 2 },
    { id: 'activo', header: 'Estado', align: 'center', valor: c => (c.activo ? 'Activo' : 'Inactivo'), tarjeta: 'badge',
      badge: c => ({ texto: c.activo ? 'Activo' : 'Inactivo', tono: c.activo ? 'ok' : 'neutro' }) },
  ];
  readonly idCont = (c: ContratoFe) => c.id;
  /** Solo los de tarifa fija: «Facturar período» ignora los de nómina EST. */
  readonly contratosConAiu = computed(() => this.contratos().filter(c => c.activo && c.modalidad !== 'NOMINA_EST' && c.aiu_admin_pct !== null).length);
  readonly contratosFijos = computed(() => this.contratos().filter(c => c.activo && c.modalidad !== 'NOMINA_EST').length);
  readonly contratosNomina = computed(() => this.contratos().filter(c => c.activo && c.modalidad === 'NOMINA_EST').length);
  /** Usuarias conocidas: la dimensión USUARIA y las de los contratos existentes. */
  readonly usuariasConocidas = signal<{ codigo: string; nombre: string }[]>([]);
  readonly sugerenciasUsuaria = computed(() => {
    const m = new Map(this.usuariasConocidas().map(u => [u.codigo, u.nombre]));
    for (const c of this.contratos()) if (c.usuaria && !m.has(c.usuaria)) m.set(c.usuaria, c.cliente_nombre);
    return [...m.entries()].map(([codigo, nombre]) => ({ codigo, nombre })).sort((a, b) => a.codigo.localeCompare(b.codigo));
  });
  /** Producto elegido en el formulario del contrato (su cuenta y su CC se muestran). */
  readonly productoCont = computed(() => this.productosPorId().get(this.formCont()?.producto_id ?? '') ?? null);

  // ── Facturar período ───────────────────────────────────────────────────────
  readonly periodoFacturar = signal(`${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`);
  readonly facturando = signal(false);
  readonly resultadoPeriodo = signal<{ periodo: string; docs: DocFe[] } | null>(null);

  // ── Habilitación ───────────────────────────────────────────────────────────
  readonly pasos = computed<PasoHabilitacion[]>(() => this.calcularPasos());
  readonly avance = computed(() => {
    const aplican = this.pasos().filter(p => p.estado !== 'no_aplica');
    const hechos = aplican.filter(p => p.estado === 'hecho').length;
    return { hechos, total: aplican.length, pct: aplican.length ? (hechos / aplican.length) * 100 : 0 };
  });

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => { if (empresa) this.cargar(); });
    });
    // El período a facturar sigue al de la barra del módulo.
    effect(() => {
      const a = this.ctx.anio(), p = Math.min(this.ctx.periodo(), 12);
      untracked(() => this.periodoFacturar.set(`${a}-${String(p).padStart(2, '0')}`));
    });
    // La muestra de documentos (prueba punta a punta) se pide al abrir la pestaña de habilitación.
    effect(() => {
      const t = this.tab(), empresa = this.ctx.empresaId();
      untracked(() => {
        if (t === 'habilitacion' && empresa && this.docsMuestra() === null) {
          this.api.feDocumentos({ limite: 500 }).pipe(catchError(() => of({ total: 0, filas: [] }))).subscribe(r => this.docsMuestra.set(r.filas as DocFeFila[]));
        }
      });
    });
  }

  cargar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.docsMuestra.set(null);
    this.api.estado().pipe(catchError(() => of(null))).subscribe(e => {
      const u = (e?.['usuario'] ?? null) as { ref?: string; nombre?: string; es_admin?: boolean } | null;
      this.usuario.set(u ? { ref: u.ref ?? null, nombre: u.nombre ?? null, es_admin: !!u.es_admin } : null);
    });
    this.api.feConfig().subscribe({
      next: c => { this.config.set(c as ConfigFe); this.cargando.set(false); },
      error: e => { this.cargando.set(false); this.error.set(mensajeError(e, 'No se pudo cargar la configuración de facturación')); },
    });
    this.cargarResoluciones();
    this.cargarProductos();
    this.cargarContratos();
    this.api.dimensiones().subscribe({
      next: d => {
        this.ccs.set(d.valores.filter(v => v.dimension === 'CC' && v.activa !== false).map(v => ({ codigo: v.codigo, nombre: v.nombre })));
        this.usuariasConocidas.set(d.valores.filter(v => v.dimension === 'USUARIA' && v.activa !== false).map(v => ({ codigo: v.codigo, nombre: v.nombre })));
      },
      error: () => this.ccs.set([]),
    });
    this.api.parametro('facturacion.aiu.base_iva').pipe(catchError(() => of(null))).subscribe(p =>
      this.aiu.set(p ? { pendiente: !!p.efectivo?.pendiente || p.efectivo?.valor === null || p.efectivo?.valor === undefined, propuesto: p.efectivo?.valor_propuesto } : { pendiente: true, propuesto: null }));
    if (this.tab() === 'habilitacion') {
      this.api.feDocumentos({ limite: 500 }).pipe(catchError(() => of({ total: 0, filas: [] }))).subscribe(r => this.docsMuestra.set(r.filas as DocFeFila[]));
    }
  }

  private cargarResoluciones(): void {
    this.api.feResoluciones().subscribe({ next: r => this.resoluciones.set(r as ResolucionFe[]), error: () => this.resoluciones.set([]) });
  }

  private cargarProductos(): void {
    this.api.feProductos().subscribe({ next: p => this.productos.set(p as ProductoFe[]), error: () => this.productos.set([]) });
  }

  private cargarContratos(): void {
    this.api.feContratos().subscribe({ next: c => this.contratos.set(c as ContratoFe[]), error: () => this.contratos.set([]) });
  }

  irATab(t: Tab): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { tab: t === 'modo' ? null : t }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  cuenta(codigo: string | null | undefined): void {
    if (codigo) this.panel.abrir({ tipo: 'cuenta', codigo });
  }

  parametro(clave: string): void {
    this.panel.abrir({ tipo: 'parametro', clave });
  }

  tercero(id: string): void {
    this.panel.abrir({ tipo: 'tercero', id });
  }

  textoValor(k: string, v: unknown): string {
    if (v === null || v === undefined || v === '') return '—';
    if (k === 'modo') return MODOS_FE[String(v)]?.texto ?? String(v);
    if (k === 'ambiente') return textoAmbiente(String(v));
    if (k === 'activo_produccion') return v === true || v === 1 || v === '1' || v === 'true' ? 'Sí' : 'No';
    if (k === 'certificado_vence') return fechaCorta(String(v));
    return String(v);
  }

  // ── Modo y ambiente ────────────────────────────────────────────────────────
  abrirFormConfig(): void {
    const c = this.config();
    if (!c) return;
    const f: FormConfig = {};
    for (const campo of CAMPOS_CONFIG) {
      const k = campo.clave as string;
      const v = (c as unknown as Record<string, unknown>)[k];
      if (campo.secreto) f[k] = '';
      else if (k === 'activo_produccion') f[k] = !!v;
      else f[k] = v === null || v === undefined ? '' : String(v).substring(0, k === 'certificado_vence' ? 10 : undefined);
    }
    this.formConfig.set(f);
  }

  ponerConfig(k: string, v: string | boolean): void {
    this.formConfig.update(f => (f ? { ...f, [k]: v } : f));
  }

  valorForm(k: string): string {
    const v = this.formConfig()?.[k];
    return typeof v === 'string' ? v : '';
  }

  async solicitarCambio(): Promise<void> {
    const cambios = this.cambiosForm();
    const n = Object.keys(cambios).length;
    if (!n) { void Swal.fire({ icon: 'info', title: 'No hay cambios', text: 'Modifique al menos un campo.' }); return; }
    const lista = Object.entries(cambios).map(([k, v]) => {
      const def = CAMPOS_CONFIG.find(x => x.clave === k);
      return `<li><b>${escapar(def?.etiqueta ?? k)}:</b> ${escapar(def?.secreto ? '(referencia nueva)' : this.textoValor(k, v))}</li>`;
    }).join('');
    const r = await Swal.fire({
      icon: 'question', titleText: 'Solicitar el cambio',
      html: `<ul style="text-align:left;margin:0 0 10px;padding-left:18px;font-size:14px">${lista}</ul>
        <p style="font-size:13px;margin:0">Modo, ambiente, numeración y certificado exigen doble aprobación: el cambio queda pendiente hasta que <b>otra persona</b> lo apruebe.
        ${this.config()?.cambio_pendiente_json ? '<br><b>Reemplaza la solicitud pendiente actual.</b>' : ''}</p>`,
      showCancelButton: true, confirmButtonText: 'Solicitar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.ocupado.set(true);
    try {
      const c = await firstValueFrom(this.api.feSolicitarCambioConfig(cambios));
      this.config.set(c as ConfigFe);
      this.formConfig.set(null);
      void Swal.fire({ icon: 'success', title: 'Solicitud registrada', text: 'Otra persona con permiso de administración debe aprobarla.', timer: 2600, showConfirmButton: false });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo solicitar', text: mensajeError(e) });
    } finally {
      this.ocupado.set(false);
    }
  }

  async aprobarCambio(): Promise<void> {
    const p = this.pendiente();
    if (!p) return;
    const r = await Swal.fire({
      icon: 'warning', titleText: 'Aprobar el cambio de configuración',
      text: `Pedido por ${p.por ?? 'otra persona'}. Se aplica de inmediato y queda en la auditoría.`,
      showCancelButton: true, confirmButtonText: 'Aprobar y aplicar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.ocupado.set(true);
    try {
      const c = await firstValueFrom(this.api.feAprobarCambioConfig());
      this.config.set(c as ConfigFe);
      this.ctx.avisarCambios();
      void Swal.fire({ icon: 'success', title: 'Cambio aplicado', timer: 1800, showConfirmButton: false });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo aprobar', text: mensajeError(e) });
    } finally {
      this.ocupado.set(false);
    }
  }

  async rechazarCambio(): Promise<void> {
    const p = this.pendiente();
    if (!p) return;
    const propio = this.pidioElCambio();
    const r = await Swal.fire({
      icon: 'warning', titleText: propio ? 'Retirar su solicitud' : 'Rechazar el cambio de configuración',
      text: propio ? 'La solicitud se retira y la configuración queda como está.' : `Pedido por ${p.por ?? 'otra persona'}. La configuración queda como está y el rechazo queda en la auditoría.`,
      input: 'textarea', inputLabel: 'Motivo (opcional, queda en la auditoría)', inputPlaceholder: 'Ej.: falta confirmar la URL con el proveedor',
      showCancelButton: true, confirmButtonText: propio ? 'Retirar' : 'Rechazar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.ocupado.set(true);
    try {
      const c = await firstValueFrom(this.api.feRechazarCambioConfig((r.value as string)?.trim() || undefined));
      this.config.set(c as ConfigFe);
      this.ctx.avisarCambios();
      void Swal.fire({ icon: 'success', title: propio ? 'Solicitud retirada' : 'Cambio rechazado', timer: 1600, showConfirmButton: false });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo', text: mensajeError(e) });
    } finally {
      this.ocupado.set(false);
    }
  }

  // ── Resoluciones ───────────────────────────────────────────────────────────
  /** Motivo por el que no se puede activar (o null si se puede). */
  bloqueoActivar(r: ResolucionFe): string | null {
    if (!this.esAdmin()) return this.motivoNoAdmin;
    const u = this.usuario();
    if (u?.ref && r.creado_por_ref === u.ref) return 'Usted la registró: la activa otra persona (doble aprobación sobre la numeración)';
    return null;
  }

  async desactivarResolucion(r: ResolucionFe): Promise<void> {
    const ok = await Swal.fire({
      icon: 'warning', titleText: `Desactivar la resolución ${r.numero_resolucion ?? ''}`,
      html: `<p style="font-size:14px;margin:0">Prefijo <b>${escapar(r.prefijo || '(sin prefijo)')}</b>, del ${r.rango_desde} al ${r.rango_hasta}. Lo ya emitido la conserva;
        mientras no haya otra activa del mismo tipo y ambiente no se podrá emitir ${escapar(r.tipo_documento.toLowerCase().replace('_', ' '))}.</p>`,
      input: 'textarea', inputLabel: 'Motivo (obligatorio, queda en la auditoría)', inputPlaceholder: 'Ej.: reemplazada por la resolución 18764…',
      inputValidator: v => (!v?.trim() ? 'Indique el motivo' : null),
      showCancelButton: true, confirmButtonText: 'Desactivar', cancelButtonText: 'Cancelar',
    });
    if (!ok.isConfirmed) return;
    this.ocupado.set(true);
    try {
      const res = await firstValueFrom(this.api.feDesactivarResolucion(r.id, (ok.value as string).trim()));
      if (Array.isArray(res?.['resoluciones'])) this.resoluciones.set(res['resoluciones'] as ResolucionFe[]);
      else this.cargarResoluciones();
      this.ctx.avisarCambios();
      void Swal.fire({ icon: 'success', title: 'Resolución desactivada', timer: 1600, showConfirmButton: false });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo desactivar', text: mensajeError(e) });
    } finally {
      this.ocupado.set(false);
    }
  }

  nuevaResolucion(): void {
    const a = new Date().getFullYear();
    this.intentoRes.set(false);
    this.formRes.set({
      tipo_documento: 'FACTURA', numero_resolucion: '', fecha_resolucion: this.hoy, prefijo: '', rango_desde: '1', rango_hasta: '',
      vigencia_desde: this.hoy, vigencia_hasta: `${a + 1}-${this.hoy.slice(5)}`, clave_tecnica_ref: '', ambiente: this.config()?.ambiente ?? 'HABILITACION', sede: '',
    });
  }

  ponerRes(k: keyof FormResolucion, v: string): void {
    this.formRes.update(f => (f ? { ...f, [k]: v } : f));
  }

  async guardarResolucion(): Promise<void> {
    this.intentoRes.set(true);
    const f = this.formRes();
    if (!f || this.problemasRes().length || this.ocupado()) return;
    this.ocupado.set(true);
    try {
      await firstValueFrom(this.api.feCrearResolucion({
        tipo_documento: f.tipo_documento, numero_resolucion: f.numero_resolucion.trim(), fecha_resolucion: f.fecha_resolucion || null,
        prefijo: f.prefijo.trim().toUpperCase(), rango_desde: Number(f.rango_desde), rango_hasta: Number(f.rango_hasta),
        vigencia_desde: f.vigencia_desde, vigencia_hasta: f.vigencia_hasta, clave_tecnica_ref: f.clave_tecnica_ref.trim() || null,
        ambiente: f.ambiente, sede: f.sede.trim() || null,
      }));
      this.formRes.set(null);
      this.cargarResoluciones();
      void Swal.fire({ icon: 'success', title: 'Resolución registrada', text: 'Nace INACTIVA: otra persona con permiso de administración debe activarla.' });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo registrar', text: mensajeError(e) });
    } finally {
      this.ocupado.set(false);
    }
  }

  async activarResolucion(r: ResolucionFe): Promise<void> {
    const otras = this.resoluciones().filter(x => x.id !== r.id && x.activa && x.tipo_documento === r.tipo_documento && x.ambiente === r.ambiente);
    const ok = await Swal.fire({
      icon: 'warning', titleText: `Activar la resolución ${r.numero_resolucion ?? ''}`,
      html: `<p style="font-size:14px;margin:0">Prefijo <b>${escapar(r.prefijo || '(sin prefijo)')}</b>, del ${r.rango_desde} al ${r.rango_hasta}, vigente hasta el ${escapar(fechaCorta(r.vigencia_hasta))}.</p>
        ${otras.length ? `<p style="font-size:13px;margin:8px 0 0">Se desactiva la que hoy numera ${escapar(r.tipo_documento.toLowerCase().replace('_', ' '))} en ${escapar(textoAmbiente(r.ambiente).toLowerCase())}: <b>${escapar(otras.map(o => o.prefijo || o.numero_resolucion || '').join(', '))}</b>.</p>` : ''}
        <p style="font-size:12.5px;margin:8px 0 0;opacity:.8">La debe activar una persona distinta de quien la registró.</p>`,
      showCancelButton: true, confirmButtonText: 'Activar', cancelButtonText: 'Cancelar',
    });
    if (!ok.isConfirmed) return;
    this.ocupado.set(true);
    try {
      await firstValueFrom(this.api.feActivarResolucion(r.id));
      this.cargarResoluciones();
      this.ctx.avisarCambios();
      void Swal.fire({ icon: 'success', title: 'Resolución activa', timer: 1600, showConfirmButton: false });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo activar', text: mensajeError(e) });
    } finally {
      this.ocupado.set(false);
    }
  }

  consumo(r: ResolucionFe): number {
    if (r.consumo_pct !== undefined && r.consumo_pct !== null) return num(r.consumo_pct);
    const total = Math.max(1, num(r.rango_hasta) - num(r.rango_desde) + 1);
    return ((num(r.siguiente) - num(r.rango_desde)) * 100) / total;
  }

  // ── Productos ──────────────────────────────────────────────────────────────
  nuevoProducto(): void {
    this.intentoProd.set(false);
    this.formProd.set({ editando: false, codigo: '', nombre: '', descripcion: '', unspsc: '', unidad: '94', precio: '', impuesto: 'IVA_GENERAL',
      cuenta_ingreso: '', cc: '', activo: true });
  }

  editarProducto(p: ProductoFe): void {
    this.intentoProd.set(false);
    this.formProd.set({ editando: true, codigo: p.codigo, nombre: p.nombre, descripcion: p.descripcion ?? '', unspsc: p.unspsc ?? '', unidad: p.unidad ?? '94',
      precio: cifra(num(p.precio)), impuesto: p.impuesto, cuenta_ingreso: p.cuenta_ingreso ?? '', cc: p.cc ?? '', activo: p.activo !== false });
  }

  ponerProd<K extends keyof FormProducto>(k: K, v: FormProducto[K]): void {
    this.formProd.update(f => (f ? { ...f, [k]: v } : f));
  }

  async guardarProducto(): Promise<void> {
    this.intentoProd.set(true);
    const f = this.formProd();
    if (!f || this.problemasProd().length || this.ocupado()) return;
    this.ocupado.set(true);
    try {
      await firstValueFrom(this.api.feGuardarProducto({
        codigo: f.codigo.trim(), nombre: f.nombre.trim(), descripcion: f.descripcion.trim() || null, unspsc: f.unspsc.trim() || null,
        unidad: f.unidad.trim() || '94', precio: leerMonto(f.precio) ?? 0, impuesto: f.impuesto, cuenta_ingreso: f.cuenta_ingreso.trim(),
        cc: f.cc || null, activo: f.activo,
      }));
      this.formProd.set(null);
      this.cargarProductos();
      void Swal.fire({ icon: 'success', title: 'Producto guardado', timer: 1400, showConfirmButton: false });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo guardar', text: mensajeError(e) });
    } finally {
      this.ocupado.set(false);
    }
  }

  // ── Contratos ──────────────────────────────────────────────────────────────
  nuevoContrato(): void {
    this.intentoCont.set(false);
    this.reinicioCont.update(v => v + 1);
    this.formCont.set({ editando: false, cliente_id: null, cliente_etiqueta: null, codigo: '', descripcion: '', producto_id: '', cantidad: '1', tarifa: '',
      aiu_admin_pct: '', aiu_imprevistos_pct: '', aiu_utilidad_pct: '', dia_facturacion: '1', usuaria: '', vigente_desde: this.hoy, vigente_hasta: '', activo: true,
      modalidad: 'FIJA', cuenta_aiu: '' });
  }

  editarContrato(c: ContratoFe): void {
    this.intentoCont.set(false);
    this.reinicioCont.update(v => v + 1);
    const pct = (v: number | null) => (v === null || v === undefined ? '' : String(num(v)).replace('.', ','));
    this.formCont.set({
      editando: true, cliente_id: c.cliente_id, cliente_etiqueta: `${c.cliente_nombre} · ${nitCompleto(c.cliente_nit)}`, codigo: c.codigo,
      descripcion: c.descripcion ?? '', producto_id: c.producto_id ?? '', cantidad: String(num(c.cantidad)).replace('.', ','), tarifa: cifra(num(c.tarifa)),
      aiu_admin_pct: pct(c.aiu_admin_pct), aiu_imprevistos_pct: pct(c.aiu_imprevistos_pct), aiu_utilidad_pct: pct(c.aiu_utilidad_pct),
      dia_facturacion: String(c.dia_facturacion ?? 1), usuaria: c.usuaria ?? '', vigente_desde: c.vigente_desde?.substring(0, 10) ?? '',
      vigente_hasta: c.vigente_hasta?.substring(0, 10) ?? '', activo: c.activo !== false,
      modalidad: c.modalidad === 'NOMINA_EST' ? 'NOMINA_EST' : 'FIJA', cuenta_aiu: c.cuenta_aiu ?? '',
    });
    if (c.modalidad === 'NOMINA_EST') this.formCont.update(f => (f ? { ...f, tarifa: '', cantidad: '1' } : f));
  }

  ponerCont<K extends keyof FormContrato>(k: K, v: FormContrato[K]): void {
    this.formCont.update(f => (f ? { ...f, [k]: v } : f));
  }

  elegirClienteContrato(t: Tercero | null): void {
    this.formCont.update(f => (f ? { ...f, cliente_id: t?.id ?? null, cliente_etiqueta: t ? `${t.nombre} · ${nitCompleto(t.numero, t.dv)}` : null } : f));
  }

  elegirProductoContrato(id: string): void {
    const p = this.productosPorId().get(id);
    this.formCont.update(f => {
      if (!f) return f;
      const g = { ...f, producto_id: id };
      if (p && !f.tarifa.trim() && f.modalidad !== 'NOMINA_EST') g.tarifa = cifra(num(p.precio));
      if (p && !f.descripcion.trim()) g.descripcion = p.nombre;
      return g;
    });
  }

  async guardarContrato(): Promise<void> {
    this.intentoCont.set(true);
    const f = this.formCont();
    if (!f || this.problemasCont().length || this.ocupado()) return;
    const pct = (s: string) => (s.trim() ? leerMonto(s) : null);
    const nomina = f.modalidad === 'NOMINA_EST';
    this.ocupado.set(true);
    try {
      await firstValueFrom(this.api.feGuardarContrato({
        cliente_id: f.cliente_id, codigo: f.codigo.trim(), descripcion: f.descripcion.trim() || null, recurrencia: 'MENSUAL',
        dia_facturacion: Number(f.dia_facturacion || '1'), producto_id: f.producto_id || null, cantidad: nomina ? 1 : leerMonto(f.cantidad || '1'),
        tarifa: nomina ? null : leerMonto(f.tarifa), aiu_admin_pct: pct(f.aiu_admin_pct), aiu_imprevistos_pct: pct(f.aiu_imprevistos_pct), aiu_utilidad_pct: pct(f.aiu_utilidad_pct),
        usuaria: f.usuaria.trim().toUpperCase() || null, vigente_desde: f.vigente_desde || null, vigente_hasta: f.vigente_hasta || null, activo: f.activo,
        modalidad: f.modalidad, cuenta_aiu: nomina ? f.cuenta_aiu.trim() : null,
      }));
      this.formCont.set(null);
      this.cargarContratos();
      void Swal.fire({ icon: 'success', title: 'Contrato guardado', timer: 1400, showConfirmButton: false });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo guardar', text: mensajeError(e) });
    } finally {
      this.ocupado.set(false);
    }
  }

  async facturarPeriodo(): Promise<void> {
    const periodo = this.periodoFacturar();
    if (!/^\d{4}-\d{2}$/.test(periodo) || this.facturando()) return;
    const activos = this.contratosFijos();
    const r = await Swal.fire({
      icon: 'question', titleText: `Facturar ${periodo}`,
      html: `<p style="font-size:14px;margin:0">Se crean los <b>borradores</b> del período para los ${activos} contrato(s) de tarifa fija activos y vigentes. No se emite nada: revise cada uno y emítalo desde la lista.</p>
        ${this.contratosNomina() ? `<p style="font-size:13px;margin:8px 0 0">Los ${this.contratosNomina()} contrato(s) de nómina EST no se incluyen: se facturan desde cada liquidación de nómina.</p>` : ''}
        <p style="font-size:12.5px;margin:8px 0 0;opacity:.8">Es idempotente: si un contrato ya tiene documento de ese período, no se duplica.</p>`,
      showCancelButton: true, confirmButtonText: 'Generar borradores', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.facturando.set(true);
    try {
      const docs = (await firstValueFrom(this.api.feFacturarPeriodo(periodo))) as DocFe[];
      this.resultadoPeriodo.set({ periodo, docs });
      this.cargarContratos();
      this.ctx.avisarCambios();
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo facturar el período', text: mensajeError(e) });
    } finally {
      this.facturando.set(false);
    }
  }

  totalResultado(): number {
    return (this.resultadoPeriodo()?.docs ?? []).reduce((s, d) => s + num(d.total), 0);
  }

  editarBorrador(id: string): void {
    void this.router.navigate([RUTA_FE, 'documentos', id, 'editar']);
  }

  irNomina(): void {
    void this.router.navigate(['/dashboard/contabilidad/nomina']);
  }

  verBorradores(): void {
    void this.router.navigate([RUTA_FE, 'documentos'], { queryParams: { estado: 'BORRADOR' } });
  }

  // ── Habilitación (solo lectura) ────────────────────────────────────────────
  private calcularPasos(): PasoHabilitacion[] {
    const c = this.config();
    if (!c) return [];
    const modo = c.modo, amb = c.ambiente;
    const e = this.ctx.empresa();
    const secreto = (v: string | null) => !!v;
    const out: PasoHabilitacion[] = [];

    out.push({
      id: 'rut', titulo: 'RUT con la responsabilidad de facturador electrónico', estado: 'sin_dato',
      detalle: `Contabilidad no guarda el RUT: verifique en el RUT de ${e?.razon_social ?? 'la empresa'} que figure la responsabilidad de facturador electrónico.`
        + (e?.responsabilidades ? ` Responsabilidades registradas en la empresa: ${e.responsabilidades}.` : ' La empresa no tiene responsabilidades registradas en Contabilidad.'),
      accion: { etiqueta: 'Ver empresas', ruta: '/dashboard/contabilidad/empresas' },
    });

    if (modo === 'PROVEEDOR') {
      const faltan = [!c.proveedor_nombre && 'nombre', !c.proveedor_url && 'URL', !secreto(c.proveedor_credencial_ref) && 'credencial'].filter(Boolean);
      out.push({ id: 'registro', titulo: 'Registro ante la DIAN con el proveedor tecnológico (modo A)', estado: faltan.length ? 'pendiente' : 'hecho',
        detalle: faltan.length ? `Falta configurar del proveedor: ${faltan.join(', ')}.` : `Proveedor ${c.proveedor_nombre} configurado (${c.proveedor_url}).`,
        accion: { etiqueta: 'Modo y ambiente', tab: 'modo' } });
    } else if (modo === 'PROPIO') {
      const faltan = [!c.software_id && 'Software ID', !secreto(c.software_pin_ref) && 'PIN'].filter(Boolean);
      out.push({ id: 'registro', titulo: 'Registro del software propio ante la DIAN (modo B)', estado: faltan.length ? 'pendiente' : 'hecho',
        detalle: faltan.length ? `Falta: ${faltan.join(' y ')} que asigna la DIAN al registrar el software.` : `Software ID ${c.software_id} y PIN configurados.`,
        accion: { etiqueta: 'Modo y ambiente', tab: 'modo' } });
    } else {
      out.push({ id: 'registro', titulo: 'Registro ante la DIAN (proveedor o software propio)', estado: 'pendiente',
        detalle: 'En modo simulado no hay registro ante la DIAN. Elija el modo A (proveedor) o el modo B (software propio) y solicite el cambio.',
        accion: { etiqueta: 'Modo y ambiente', tab: 'modo' } });
    }

    const dias = diasHasta(c.certificado_vence);
    if (modo === 'SIMULADO' && !c.certificado_ref) {
      out.push({ id: 'certificado', titulo: 'Certificado de firma digital', estado: 'no_aplica',
        detalle: 'El modo simulado sella con una firma de prueba. Para el modo B se necesita un certificado de una entidad acreditada por la ONAC.' });
    } else if (modo === 'PROVEEDOR' && !c.certificado_ref) {
      out.push({ id: 'certificado', titulo: 'Certificado de firma digital', estado: 'no_aplica',
        detalle: 'En el modo A normalmente firma el proveedor tecnológico. Si la empresa firma con su propio certificado, regístrelo.' });
    } else if (!c.certificado_ref) {
      out.push({ id: 'certificado', titulo: 'Certificado de firma digital', estado: 'pendiente',
        detalle: 'Registre la referencia al certificado (.p12 en el almacén de secretos), su titular y su vencimiento.', accion: { etiqueta: 'Modo y ambiente', tab: 'modo' } });
    } else {
      out.push({ id: 'certificado', titulo: 'Certificado de firma digital', estado: dias !== null && dias < 0 ? 'pendiente' : 'hecho',
        detalle: dias === null ? `Configurado${c.certificado_titular ? ` a nombre de ${c.certificado_titular}` : ''}; sin fecha de vencimiento registrada.`
          : dias < 0 ? `Vencido desde el ${fechaCorta(c.certificado_vence)}: renuévelo.`
          : `Configurado${c.certificado_titular ? ` a nombre de ${c.certificado_titular}` : ''}; vence en ${dias} días (${fechaCorta(c.certificado_vence)})${dias <= 60 ? ' — programe la renovación' : ''}.`,
        accion: { etiqueta: 'Modo y ambiente', tab: 'modo' } });
    }

    const res = this.resoluciones().find(r => r.activa && r.tipo_documento === 'FACTURA' && r.ambiente === amb && r.vigencia_desde <= this.hoy && r.vigencia_hasta >= this.hoy);
    out.push({
      id: 'resolucion', titulo: 'Resolución de numeración (prefijo, rango, vigencia y clave técnica)',
      estado: res && (res.clave_tecnica_ref || modo === 'SIMULADO') ? 'hecho' : 'pendiente',
      detalle: !res ? `No hay resolución de facturas activa y vigente en ${textoAmbiente(amb).toLowerCase()}.`
        : !res.clave_tecnica_ref && modo !== 'SIMULADO' ? `La resolución ${res.numero_resolucion} está activa pero sin clave técnica.`
        : `Resolución ${res.numero_resolucion}, prefijo ${res.prefijo || '(sin prefijo)'} del ${res.rango_desde} al ${res.rango_hasta}, vigente hasta el ${fechaCorta(res.vigencia_hasta)}.`,
      accion: { etiqueta: 'Resoluciones', tab: 'resoluciones' },
    });

    out.push(modo === 'PROPIO'
      ? { id: 'set', titulo: 'Set de pruebas de habilitación (modo B)', estado: 'pendiente',
          detalle: c.test_set_id ? `TestSetId ${c.test_set_id} registrado. El envío automático del set llega con la fase F3; el sistema aún no registra su resultado.`
            : 'Registre el TestSetId que entrega la DIAN al registrar el software.', accion: { etiqueta: 'Modo y ambiente', tab: 'modo' } }
      : { id: 'set', titulo: 'Set de pruebas de habilitación (modo B)', estado: 'no_aplica', detalle: `Solo aplica al software propio; el modo actual es ${textoModo(modo).toLowerCase()}.` });

    out.push({
      id: 'grafica', titulo: 'Representación gráfica y correo de entrega', estado: c.correo_remitente ? 'hecho' : 'pendiente',
      detalle: `Contabilidad genera la representación gráfica (con CUFE, QR y resolución)${c.leyendas ? ' con las leyendas configuradas' : ''}. `
        + (c.correo_remitente ? `Correo remitente: ${c.correo_remitente}.` : 'Falta el correo remitente para la entrega al cliente.'),
      accion: { etiqueta: 'Modo y ambiente', tab: 'modo' },
    });

    const muestra = this.docsMuestra();
    const aceptados = (muestra ?? []).filter(d => d.modo === modo && d.ambiente === amb && ['ACEPTADO_DIAN', 'CONTABILIZADO', 'ENTREGADO_CLIENTE', 'ANULADO_NC'].includes(d.estado));
    out.push({
      id: 'e2e', titulo: 'Prueba punta a punta', estado: muestra === null ? 'sin_dato' : aceptados.length ? 'hecho' : 'pendiente',
      detalle: muestra === null ? 'Consultando los documentos emitidos…'
        : aceptados.length ? `${aceptados.length} documento(s) aceptado(s) en ${textoModo(modo).toLowerCase()} · ${textoAmbiente(amb).toLowerCase()}; el último: ${aceptados[0].numero}.`
        : `Aún no hay documentos aceptados en ${textoModo(modo).toLowerCase()} · ${textoAmbiente(amb).toLowerCase()}. Emita una factura de prueba.`,
      accion: aceptados.length ? { etiqueta: 'Ver documentos', ruta: `${RUTA_FE}/documentos` } : { etiqueta: 'Nueva factura', ruta: `${RUTA_FE}/nueva` },
    });

    out.push({
      id: 'produccion', titulo: 'Activación en producción', estado: amb === 'PRODUCCION' && c.activo_produccion ? 'hecho' : 'pendiente',
      detalle: amb === 'PRODUCCION' && c.activo_produccion ? 'La empresa factura en producción.'
        : 'Con todo lo anterior listo, solicite el cambio a ambiente de producción (doble aprobación) y registre la resolución de producción.',
      accion: { etiqueta: 'Modo y ambiente', tab: 'modo' },
    });
    return out;
  }

  accionPaso(p: PasoHabilitacion): void {
    if (p.accion?.tab) this.irATab(p.accion.tab);
    else if (p.accion?.ruta) void this.router.navigateByUrl(p.accion.ruta);
  }
}
