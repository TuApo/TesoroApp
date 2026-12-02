import { ChangeDetectionStrategy, Component, HostListener, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom, of } from 'rxjs';
import { catchError, debounceTime, map, skip, switchMap, tap } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { AccionMasiva, ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { cifra, fechaCorta, fechaHora, nitCompleto, pesos, sumar } from '../../core/formato';
import { Tercero } from '../../core/fincore.models';
import { SelectorTercero } from '../../components/selector-tercero/selector-tercero';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';
import {
  DocFe, DocFeFila, ESTADOS_FE, EventoRadian, ORIGENES_FE, RADIAN_ESTADOS, RECHAZOS, RUTA_FE, TIPOS_FE, admiteNotaCredito, admiteRadian, chipEstadoFe,
  chipRadian, codigosRechazo, confirmarYEmitir, descargarAnexoCsv, descargarXml, descartable, editable, emitible, entregable, esBorrador, leerRespuesta,
  mostrarResultadoEmision, nombreDoc, num, pedirDescarte, pedirEntrega, pedirRadian, siguientesRadian, textoEstadoFe, textoModo, textoAmbiente, textoRadian,
  tipoFe, tonoEstadoFe,
} from '../facturacion/fe-comun';
import { RepresentacionGrafica, vistaDesdeDoc } from '../facturacion/representacion-grafica/representacion-grafica';
import { NotaCreditoDialogo } from '../facturacion/nota-credito/nota-credito';

interface Consulta {
  empresa: string | null; tipo: string; estado: string; radian: string; cliente: string | null; desde: string; hasta: string; q: string;
  pagina: number; porPagina: number; version: number;
}

const CLAVES_URL = ['estado', 'tipo', 'q', 'radian', 'cliente', 'desde', 'hasta', 'doc'] as const;

/** Forma canónica de los filtros de la URL (para reconocer la que escribió la propia pantalla). */
function claveUrl(v: Record<string, string | null>): string {
  return JSON.stringify(CLAVES_URL.map(k => v[k] ?? null));
}

interface RespuestaLista { total: number; filas: DocFeFila[]; por_estado?: { estado: string; n: number }[]; por_radian?: { radian_estado: string; n: number }[] }

/**
 * Documentos electrónicos: filtros de negocio (tipo, estado, RADIAN, cliente, fechas y
 * número/cliente/NIT/CUFE) que van al servidor, chips con los conteos por estado que devuelve el
 * servidor y la tabla estándar paginada por él. Clic en un documento abre su vista previa AL LADO
 * (representación gráfica + acciones por estado) sin salir de la lista.
 * Acciones masivas: emitir los borradores marcados y descartar los que nunca tuvieron número.
 */
@Component({
  selector: 'app-fin-facturacion-documentos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [...TABLA_ESTANDAR, MatIconModule, MatTooltipModule, RepresentacionGrafica, NotaCreditoDialogo, SelectorTercero],
  templateUrl: './facturacion-documentos.html',
  styleUrls: ['../../styles/fin-comun.css', './facturacion-documentos.css'],
})
export class FacturacionDocumentos {
  private api = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);
  private panel = inject(PanelLateral);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  readonly tipos = TIPOS_FE;
  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly chipEstado = chipEstadoFe;
  readonly chipRadian = chipRadian;
  readonly textoEstado = textoEstadoFe;
  readonly textoRadian = textoRadian;
  readonly textoModo = textoModo;
  readonly textoAmbiente = textoAmbiente;
  readonly nombreDoc = nombreDoc;
  readonly editable = editable;
  readonly esBorrador = esBorrador;
  readonly descartable = descartable;
  readonly emitible = emitible;
  readonly entregable = entregable;
  readonly admiteNotaCredito = admiteNotaCredito;
  readonly admiteRadian = admiteRadian;
  readonly siguientesRadian = siguientesRadian;
  readonly radianOpciones = Object.entries(RADIAN_ESTADOS).map(([valor, v]) => ({ valor, texto: v.texto }));

  // ── Filtros ────────────────────────────────────────────────────────────────
  readonly tipo = signal('');
  readonly desde = signal('');
  readonly hasta = signal('');
  readonly texto = signal('');
  readonly estado = signal('');
  readonly radian = signal('');
  readonly cliente = signal<string | null>(null);
  readonly clienteEtiqueta = signal<string | null>(null);
  /** Remonta el selector de cliente al limpiar (su texto es interno). */
  readonly reinicio = signal(0);
  readonly pagina = signal(0);
  readonly porPagina = signal(50);
  readonly tamanos = [25, 50, 100, 200];
  private readonly version = signal(0);
  private fechasDeUrl = false;

  // ── Datos ──────────────────────────────────────────────────────────────────
  readonly filas = signal<DocFeFila[]>([]);
  readonly total = signal(0);
  readonly porEstado = signal<{ estado: string; n: number }[]>([]);
  readonly porRadian = signal<{ radian_estado: string; n: number }[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly ocupado = signal<string | null>(null);

  // ── Vista previa lateral ───────────────────────────────────────────────────
  readonly selId = signal<string | null>(null);
  readonly previa = signal<DocFe | null>(null);
  readonly cargandoPrevia = signal(false);
  readonly errorPrevia = signal<string | null>(null);
  private readonly versionPrevia = signal(0);
  readonly ncDoc = signal<DocFe | null>(null);
  readonly vistaPrevia = computed(() => {
    const d = this.previa();
    return d ? vistaDesdeDoc(d) : null;
  });

  /** Chips: conteos del servidor con los demás filtros (el de estado no cuenta para ellos). */
  readonly chipsEstado = computed(() => {
    const c = new Map(this.porEstado().map(e => [e.estado, num(e.n)]));
    return ESTADOS_FE.filter(e => (c.get(e.valor) ?? 0) > 0 || e.valor === this.estado()).map(e => ({ ...e, n: c.get(e.valor) ?? 0 }));
  });
  readonly totalConteo = computed(() => this.porEstado().reduce((s, e) => s + num(e.n), 0));
  readonly radianOpcionesConteo = computed(() => {
    const c = new Map(this.porRadian().map(r => [r.radian_estado, num(r.n)]));
    return this.radianOpciones.map(o => ({ ...o, n: c.get(o.valor) ?? 0 }));
  });
  readonly sumaTotal = computed(() => sumar(this.filas().filter(f => f.estado !== 'ANULADO_NC').map(f => (f.tipo === 'NOTA_CREDITO' ? -f.total : f.total))));
  readonly sumaParcial = computed(() => this.total() > this.filas().length);
  readonly filtrosActivos = computed(() => [this.tipo(), this.estado(), this.radian(), this.cliente(), this.texto().trim()].filter(Boolean).length);
  readonly borradoresVisibles = computed(() => this.filas().filter(f => esBorrador(f.estado)).length);
  readonly indiceSel = computed(() => this.filas().findIndex(f => f.id === this.selId()));

  private readonly consulta = computed<Consulta>(() => ({
    empresa: this.ctx.empresaId(), tipo: this.tipo(), estado: this.estado(), radian: this.radian(), cliente: this.cliente(), desde: this.desde(),
    hasta: this.hasta(), q: this.texto().trim(), pagina: this.pagina(), porPagina: this.porPagina(), version: this.version(),
  }));

  readonly columnas: ColumnaTabla<DocFeFila>[] = [
    { id: 'numero', header: 'Número', valor: d => d.numero ?? 'Borrador', tarjeta: 'titulo', minAncho: '120px', interactiva: true, ordenable: false },
    { ordenable: false, id: 'fecha', header: 'Fecha', valor: d => d.fecha_emision, formato: d => fechaCorta(d.fecha_emision), tarjeta: 'meta', ancho: '100px' },
    { ordenable: false, id: 'cliente', header: 'Cliente', valor: d => d.cliente_nombre, tarjeta: 'subtitulo', minAncho: '220px' },
    {
      ordenable: false, id: 'total', header: 'Total', align: 'right', tarjeta: 'cuerpo', minAncho: '120px',
      valor: d => Number(d.total), formato: d => cifra(d.total), copiaTexto: d => String(d.total),
    },
    {
      ordenable: false, id: 'estado', header: 'Estado', valor: d => textoEstadoFe(d.estado), align: 'center', tarjeta: 'badge',
      badge: d => ({ texto: textoEstadoFe(d.estado), tono: tonoEstadoFe(d.estado) }),
    },
    { ordenable: false, id: 'radian', header: 'RADIAN', valor: d => (d.cufe_cude && d.tipo === 'FACTURA' ? textoRadian(d.radian_estado) : ''), prioridad: 2, tarjeta: 'oculto' },
    { ordenable: false, id: 'tipo', header: 'Tipo', valor: d => tipoFe(d.tipo).texto, prioridad: 3, tarjeta: 'meta', ancho: '110px' },
    { ordenable: false, id: 'vence', header: 'Vence', valor: d => d.vencimiento ?? '', formato: d => fechaCorta(d.vencimiento), prioridad: 3, tarjeta: 'oculto', ancho: '100px' },
    { ordenable: false, id: 'origen', header: 'Origen', valor: d => ORIGENES_FE[d.origen ?? ''] ?? d.origen ?? '', prioridad: 3, tarjeta: 'oculto' },
    { ordenable: false, id: 'nit', header: 'NIT / documento', valor: d => d.cliente_documento, prioridad: 3, tarjeta: 'oculto' },
    { ordenable: false, id: 'cufe', header: 'CUFE/CUDE', valor: d => d.cufe_cude ?? '', formato: d => (d.cufe_cude ? d.cufe_cude.substring(0, 12) + '…' : ''), prioridad: 3, tarjeta: 'oculto' },
  ];

  readonly idFila = (d: DocFeFila) => d.id;
  readonly claseFila = (d: DocFeFila) => {
    if (d.id === this.selId()) return 'te-fila--destacada';
    if (d.estado === 'ANULADO_NC') return 'te-fila--atenuada';
    if (d.estado === 'RECHAZADO_DIAN') return 'te-fila--peligro';
    if (d.estado === 'EN_CONTINGENCIA') return 'te-fila--alerta';
    return '';
  };
  readonly pie = (fs: DocFeFila[]) => ({ total: cifra(sumar(fs.filter(f => f.estado !== 'ANULADO_NC').map(f => (f.tipo === 'NOTA_CREDITO' ? -f.total : f.total)))) });

  /** Motivo de cada fallo de la emisión masiva (el diálogo de la tabla solo cuenta cuáles). */
  private fallos = new Map<string, string>();

  readonly accionesMasivas: AccionMasiva<DocFeFila>[] = [
    {
      id: 'emitir', etiqueta: 'Emitir', icono: 'send', tono: 'primario',
      aplicaA: d => esBorrador(d.estado),
      preparar: ds => { this.fallos.clear(); return ds.length; },
      confirmar: {
        icono: 'question',
        titulo: ds => `Emitir ${ds.length} borrador(es)`,
        texto: ds => `Total ${pesos(sumar(ds.map(d => d.total)))}. Cada borrador se valida, toma el siguiente consecutivo (o conserva el suyo si es una `
          + `corrección), se firma y se transmite${ds[0]?.modo ? ` (${textoModo(ds[0].modo)})` : ''}. Los que tengan errores siguen como borrador; `
          + 'los rechazados o en contingencia conservan su número. Al final verá el motivo de cada uno que no quedó aceptado.',
      },
      ejecutar: d => this.emitirUno(d),
      etiquetaFila: d => `${d.cliente_nombre} · ${pesos(d.total)}${this.fallos.has(d.id) ? ` — ${this.fallos.get(d.id)}` : ''}`,
      verbo: 'emitido(s) y aceptado(s)',
      alTerminar: () => { this.recargar(); this.ctx.avisarCambios(); void this.informarFallos(); },
    },
    {
      id: 'descartar', etiqueta: 'Descartar', icono: 'delete', tono: 'peligro',
      aplicaA: d => descartable(d),
      confirmar: {
        icono: 'warning',
        titulo: ds => `Descartar ${ds.length} borrador(es)`,
        texto: ds => `Total ${pesos(sumar(ds.map(d => d.total)))}. Salen de la lista y quedan en la bitácora. Los que no tienen número no consumen consecutivo; los que tienen uno ya no podían salir: otro documento usó el número, venció la numeración o el documento soporte quedó fuera de fecha.`,
      },
      ejecutar: d => this.api.feDescartarBorrador(d.id),
      etiquetaFila: d => `${d.cliente_nombre} · ${pesos(d.total)}`,
      verbo: 'descartado(s)',
      alTerminar: () => { if (this.selId()) this.cerrarPrevia(); this.recargar(); this.ctx.avisarCambios(); },
    },
  ];

  constructor() {
    // Filtros iniciales desde la URL (enlaces del tablero): sin fechas en la URL = todas las fechas.
    this.aplicarUrl(this.route.snapshot.queryParamMap, true);
    // Enlaces que llegan con la pantalla ya abierta (buscador, tablero en otra pestaña del navegador,
    // «atrás»): el componente se reutiliza, así que se aplican aquí. Se ignora la URL que escribe ella misma.
    this.route.queryParamMap.pipe(skip(1), takeUntilDestroyed()).subscribe(m => {
      const v: Record<string, string | null> = {};
      for (const k of CLAVES_URL) v[k] = m.get(k);
      if (claveUrl(v) !== this.ultimaUrl) this.aplicarUrl(m, false);
    });

    // Sin filtros en la URL, el rango sigue al período del contexto.
    effect(() => {
      const r = this.ctx.rangoPeriodo();
      untracked(() => {
        if (this.fechasDeUrl) { this.fechasDeUrl = false; return; }
        this.desde.set(r.desde);
        this.hasta.set(r.hasta);
        this.pagina.set(0);
      });
    });

    // Cambiar de empresa cierra la vista previa (el documento es de la otra).
    let empresaAnterior = this.ctx.empresaId();
    effect(() => {
      const e = this.ctx.empresaId();
      untracked(() => { if (e !== empresaAnterior) { empresaAnterior = e; this.cerrarPrevia(); } });
    });

    toObservable(this.consulta).pipe(
      debounceTime(250),
      tap(() => { this.cargando.set(true); this.error.set(null); }),
      switchMap(q => this.api.feDocumentos({
        tipo: q.tipo || null, estado: q.estado || null, radian: q.radian || null, cliente: q.cliente, desde: q.desde || null, hasta: q.hasta || null,
        q: q.q || null, limite: q.porPagina, offset: q.pagina * q.porPagina,
      }).pipe(
        map(r => r as RespuestaLista),
        catchError(e => { this.error.set(mensajeError(e, 'No se pudieron cargar los documentos')); return of(null); }))),
      takeUntilDestroyed(),
    ).subscribe(r => {
      this.cargando.set(false);
      this.filas.set(r?.filas ?? []);
      this.total.set(r?.total ?? 0);
      this.porEstado.set(r?.por_estado ?? []);
      this.porRadian.set(r?.por_radian ?? []);
    });

    // Vista previa: se carga al elegir un documento (y al pedir recarga tras una acción).
    toObservable(computed(() => ({ id: this.selId(), v: this.versionPrevia() }))).pipe(
      tap(s => { this.errorPrevia.set(null); if (!s.id) this.previa.set(null); }),
      switchMap(s => {
        if (!s.id) return of(null);
        this.cargandoPrevia.set(true);
        return this.api.feDocumento(s.id).pipe(
          map(d => d as DocFe),
          catchError(e => { this.errorPrevia.set(mensajeError(e, 'No se pudo abrir el documento')); return of(null); }));
      }),
      takeUntilDestroyed(),
    ).subscribe(d => { this.cargandoPrevia.set(false); if (d || this.errorPrevia()) this.previa.set(d); });

    // La URL refleja filtros y documento abierto (se puede compartir y volver con «atrás»).
    toObservable(computed(() => ({
      estado: this.estado() || null, tipo: this.tipo() || null, q: this.texto().trim() || null, radian: this.radian() || null,
      cliente: this.cliente(), desde: this.desde() || null, hasta: this.hasta() || null, doc: this.selId(),
    }))).pipe(debounceTime(400), takeUntilDestroyed()).subscribe(qp => {
      this.ultimaUrl = claveUrl(qp);
      void this.router.navigate([], { relativeTo: this.route, queryParams: qp, replaceUrl: true });
    });
  }

  private ultimaUrl = '';

  /** Pone los filtros que trae la URL. Sin ningún filtro, el rango es el período del contexto. */
  private aplicarUrl(qp: ParamMap, inicial: boolean): void {
    const conFiltros = CLAVES_URL.some(k => qp.has(k));
    if (conFiltros) {
      if (inicial) this.fechasDeUrl = true;
      this.desde.set(qp.get('desde') ?? '');
      this.hasta.set(qp.get('hasta') ?? '');
    } else if (!inicial) {
      this.periodo();
    }
    this.estado.set(qp.get('estado') ?? '');
    this.tipo.set(qp.get('tipo') ?? '');
    this.texto.set(qp.get('q') ?? '');
    this.radian.set(qp.get('radian') ?? '');
    this.selId.set(qp.get('doc'));
    this.pagina.set(0);
    const cliente = qp.get('cliente');
    if (cliente === this.cliente()) return;
    this.cliente.set(cliente);
    this.clienteEtiqueta.set(null);
    this.reinicio.update(v => v + 1);
    if (cliente) {
      // Nombre del cliente para el selector (el enlace solo trae el id).
      this.api.tercero(cliente).subscribe({
        next: r => {
          if (this.cliente() !== cliente) return;
          this.clienteEtiqueta.set(`${r.tercero.nombre} · ${nitCompleto(r.tercero.numero, r.tercero.dv)}`);
          this.reinicio.update(v => v + 1);
        },
        error: () => {},
      });
    }
  }

  // ── Teclado ────────────────────────────────────────────────────────────────
  @HostListener('document:keydown', ['$event'])
  tecla(ev: KeyboardEvent): void {
    if (this.ncDoc()) return;
    if (ev.key === 'Escape' && this.selId() && !this.panel.abierto()) { this.cerrarPrevia(); return; }
    if (ev.altKey && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && this.selId()) {
      ev.preventDefault();
      this.mover(ev.key === 'ArrowDown' ? 1 : -1);
    }
  }

  // ── Filtros ────────────────────────────────────────────────────────────────
  poner(campo: 'tipo' | 'desde' | 'hasta' | 'texto' | 'estado' | 'radian', valor: string): void {
    this[campo].set(valor);
    this.pagina.set(0);
  }

  alternarEstado(e: string): void {
    this.poner('estado', this.estado() === e ? '' : e);
  }

  ponerCliente(t: Tercero | null): void {
    this.cliente.set(t?.id ?? null);
    this.clienteEtiqueta.set(t ? `${t.nombre} · ${nitCompleto(t.numero, t.dv)}` : null);
    this.pagina.set(0);
  }

  todasLasFechas(): void {
    this.desde.set('');
    this.hasta.set('');
    this.pagina.set(0);
  }

  periodo(): void {
    const r = this.ctx.rangoPeriodo();
    this.desde.set(r.desde);
    this.hasta.set(r.hasta);
    this.pagina.set(0);
  }

  limpiar(): void {
    this.tipo.set('');
    this.estado.set('');
    this.radian.set('');
    this.texto.set('');
    this.cliente.set(null);
    this.clienteEtiqueta.set(null);
    this.reinicio.update(v => v + 1);
    this.periodo();
  }

  paginar(e: { pagina: number; porPagina: number }): void {
    this.porPagina.set(e.porPagina);
    this.pagina.set(e.pagina);
  }

  recargar(): void {
    this.version.update(v => v + 1);
    if (this.selId()) this.versionPrevia.update(v => v + 1);
  }

  // ── Vista previa ───────────────────────────────────────────────────────────
  ver(d: DocFeFila): void {
    this.selId.set(d.id);
  }

  cerrarPrevia(): void {
    this.selId.set(null);
  }

  mover(delta: number): void {
    const fs = this.filas();
    if (!fs.length) return;
    const i = this.indiceSel();
    const j = Math.min(fs.length - 1, Math.max(0, (i < 0 ? 0 : i + delta)));
    this.selId.set(fs[j].id);
  }

  private actualizarPrevia(d: DocFe | null): void {
    if (!d) return;
    if (d.id === this.selId()) this.previa.set(d);
    this.version.update(v => v + 1);
    this.ctx.avisarCambios();
  }

  // ── Acciones ───────────────────────────────────────────────────────────────
  irTablero(): void {
    void this.router.navigate([RUTA_FE]);
  }

  facturarPeriodo(): void {
    void this.router.navigate([RUTA_FE, 'configuracion'], { queryParams: { tab: 'contratos' } });
  }

  nueva(): void {
    void this.router.navigate([RUTA_FE, 'nueva']);
  }

  abrirPagina(d: { id: string }): void {
    void this.router.navigate([RUTA_FE, 'documentos', d.id]);
  }

  editar(d: { id: string }): void {
    void this.router.navigate([RUTA_FE, 'documentos', d.id, 'editar']);
  }

  async descartar(d: DocFeFila | DocFe): Promise<void> {
    const cliente = 'cliente_nombre' in d ? d.cliente_nombre : d.cliente?.nombre;
    if (!(await pedirDescarte(this.api, d, cliente))) return;
    if (this.selId() === d.id) this.cerrarPrevia();
    this.recargar();
    this.ctx.avisarCambios();
  }

  async emitir(d: DocFeFila | DocFe): Promise<void> {
    this.ocupado.set(d.id);
    const cliente = 'cliente_nombre' in d ? d.cliente_nombre : d.cliente?.nombre;
    const r = await confirmarYEmitir(this.api, d, cliente);
    this.ocupado.set(null);
    if (r) { this.selId.set(r.id); this.actualizarPrevia(r); }
  }

  async entregar(d: DocFe): Promise<void> {
    this.actualizarPrevia(await pedirEntrega(this.api, d, d.cliente?.email_facturacion ?? d.cliente?.email ?? null));
  }

  async registrarRadian(d: DocFe, ev: EventoRadian): Promise<void> {
    this.actualizarPrevia(await pedirRadian(this.api, d, ev));
  }

  notaCredito(d: DocFe): void {
    this.ncDoc.set(d);
  }

  async notaEmitida(nc: DocFe): Promise<void> {
    this.ncDoc.set(null);
    await mostrarResultadoEmision(nc);
    this.recargar();
    this.ctx.avisarCambios();
  }

  anexoCsv(d: DocFe): void {
    descargarAnexoCsv(this.api, d);
  }

  xml(d: { id: string; numero: string | null }): void {
    descargarXml(this.api, d);
  }

  asiento(d: { entry_id: string | null; numero: string | null }): void {
    if (d.entry_id) this.panel.abrir({ tipo: 'comprobante', id: d.entry_id, titulo: `Asiento ${d.numero ?? ''}`.trim() });
  }

  tercero(id: string): void {
    this.panel.abrir({ tipo: 'tercero', id });
  }

  rechazo(d: DocFe): { codigo: string; texto: string; accion: string | null }[] {
    const resp = leerRespuesta(d.respuesta_json);
    const codigos = resp?.codigos?.length ? resp.codigos : codigosRechazo(d);
    return codigos.map((c, i) => ({ codigo: c, texto: resp?.mensajes?.[i] ?? RECHAZOS[c]?.texto ?? '', accion: RECHAZOS[c]?.accion ?? null }));
  }

  ultimoEvento(d: DocFe): { tipo: string; fecha: string; detalle: string | null } | null {
    return d.eventos?.length ? d.eventos[d.eventos.length - 1] : null;
  }

  /** Una emisión de la acción masiva. Rechazo y contingencia cuentan como «no se pudo», con su motivo. */
  private async emitirUno(d: DocFeFila): Promise<void> {
    try {
      const r = await firstValueFrom(this.api.feEmitir(d.id)) as DocFe;
      if (r.estado === 'RECHAZADO_DIAN') {
        this.fallos.set(d.id, `${r.numero ?? ''} rechazado: ${codigosRechazo(r).join(', ') || 'ver documento'}`);
        throw new Error('rechazado');
      }
      if (r.estado === 'EN_CONTINGENCIA') {
        this.fallos.set(d.id, `${r.numero ?? ''} quedó en contingencia`);
        throw new Error('contingencia');
      }
    } catch (e) {
      if (!this.fallos.has(d.id)) this.fallos.set(d.id, mensajeError(e, 'no se pudo emitir'));
      throw e;
    }
  }

  private async informarFallos(): Promise<void> {
    if (!this.fallos.size) return;
    const porId = new Map(this.filas().map(f => [f.id, f]));
    const items = [...this.fallos.entries()].map(([id, motivo]) => {
      const f = porId.get(id);
      return `<li style="margin:0 0 6px"><b>${escapar(f?.cliente_nombre ?? id)}</b> · ${escapar(pesos(f?.total ?? 0))}<br><small>${escapar(motivo)}</small></li>`;
    }).join('');
    await Swal.fire({
      icon: 'warning',
      titleText: `${this.fallos.size} documento(s) no quedaron aceptados`,
      html: `<ul style="text-align:left;margin:0;padding-left:18px;font-size:13.5px;max-height:320px;overflow:auto">${items}</ul>`,
      confirmButtonText: 'Entendido',
    });
    this.fallos.clear();
  }
}
