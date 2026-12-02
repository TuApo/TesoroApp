import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription, of } from 'rxjs';
import { catchError } from 'rxjs/operators';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { cifra, fechaCorta, fechaHora, nitCompleto, pesos, sumar } from '../../core/formato';
import { Hallazgo } from '../../core/fincore.models';
import { mensajeError } from '../comprobantes/comprobante-util';
import {
  AnexoFe, DocFe, EVENTOS_RADIAN, EventoRadian, FilaAnexo, descargarAnexoCsv, liquidacionDe, ORIGENES_FE, RECHAZOS, RUTA_FE, TIPOS_DOC_ID, admiteNotaCredito, admiteRadian, chipEstadoFe, chipRadian,
  codigosRechazo, confirmarYEmitir, descargarXml, descartable, editable, emitible, entregable, esBorrador, leerRespuesta, mostrarResultadoEmision, nombreDoc,
  pedirDescarte, pedirEntrega, pedirRadian, siguientesRadian, textoAmbiente, textoConcepto, textoEstadoFe, textoFormaPago, textoMedioPago, textoModo, textoRadian, tipoFe,
} from '../facturacion/fe-comun';
import { RepresentacionGrafica, vistaDesdeDoc } from '../facturacion/representacion-grafica/representacion-grafica';
import { NotaCreditoDialogo } from '../facturacion/nota-credito/nota-credito';

type EstadoPaso = 'hecho' | 'fallo' | 'aviso' | 'pendiente';

interface Paso {
  clave: string;
  titulo: string;
  icono: string;
  estado: EstadoPaso;
  fecha: string | null;
  actor: string | null;
  detalle: string | null;
  veces?: number;
  asiento?: boolean;
}

const PASOS: Record<string, { titulo: string; icono: string; estado: EstadoPaso }> = {
  BORRADOR: { titulo: 'Borrador guardado', icono: 'edit_note', estado: 'hecho' },
  VALIDADO: { titulo: 'Validado', icono: 'rule', estado: 'hecho' },
  NUMERADO: { titulo: 'Numerado', icono: 'pin', estado: 'hecho' },
  FIRMADO: { titulo: 'Firmado · CUFE calculado', icono: 'draw', estado: 'hecho' },
  ENVIADO: { titulo: 'Transmitido', icono: 'send', estado: 'hecho' },
  ACEPTADO: { titulo: 'Aceptado', icono: 'verified', estado: 'hecho' },
  RECHAZADO: { titulo: 'Rechazado', icono: 'gpp_bad', estado: 'fallo' },
  CONTINGENCIA: { titulo: 'En contingencia', icono: 'cloud_off', estado: 'aviso' },
  CONTABILIZADO: { titulo: 'Contabilizado', icono: 'task_alt', estado: 'hecho' },
  ENTREGADO: { titulo: 'Entregado al cliente', icono: 'forward_to_inbox', estado: 'hecho' },
  ANULADO_NC: { titulo: 'Anulado con nota crédito', icono: 'block', estado: 'aviso' },
  CORREGIDO: { titulo: 'Corregido tras el rechazo', icono: 'build', estado: 'aviso' },
  DESCARTADO: { titulo: 'Borrador descartado', icono: 'delete', estado: 'aviso' },
};


/** Orden canónico del ciclo [FE]: lo que falta se pinta como pendiente al final de la línea de tiempo. */
const CICLO = ['BORRADOR', 'NUMERADO', 'FIRMADO', 'ENVIADO', 'ACEPTADO', 'CONTABILIZADO', 'ENTREGADO'];

/**
 * Página del documento electrónico: representación gráfica, línea de tiempo (ciclo + RADIAN),
 * estado RADIAN con los siguientes pasos posibles, CUFE, respuesta del canal, XML, asiento,
 * notas asociadas o factura referenciada, y las acciones de su estado (emitir, entregar, nota
 * crédito, eventos RADIAN).
 */
@Component({
  selector: 'app-fin-factura-detalle',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [...TABLA_ESTANDAR, MatIconModule, MatTooltipModule, RouterLink, RepresentacionGrafica, NotaCreditoDialogo],
  templateUrl: './factura-detalle.html',
  styleUrls: ['../../styles/fin-comun.css', './factura-detalle.css'],
})
export class FacturaDetalle {
  private api = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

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
  readonly textoFormaPago = textoFormaPago;
  readonly textoMedioPago = textoMedioPago;
  readonly textoConcepto = textoConcepto;
  readonly editable = editable;
  readonly esBorrador = esBorrador;
  readonly descartable = descartable;
  readonly emitible = emitible;
  readonly entregable = entregable;
  readonly admiteNotaCredito = admiteNotaCredito;
  readonly admiteRadian = admiteRadian;
  readonly nombreDoc = nombreDoc;
  readonly eventosRadian = EVENTOS_RADIAN;

  readonly id = signal<string | null>(null);
  readonly doc = signal<DocFe | null>(null);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly ocupado = signal(false);
  readonly copiado = signal(false);
  readonly ncAbierta = signal(false);
  readonly asientoPrevio = signal<{ cuenta: string; nombre: string; descripcion: string; debito: number; credito: number; cc: string | null }[] | null>(null);
  readonly diasTacita = signal<number | null>(null);
  /** Hallazgos del servidor para un borrador (qué impide emitirlo). */
  readonly hallazgos = signal<Hallazgo[] | null>(null);
  readonly esError = (h: Hallazgo) => h.nivel === 'ERROR';

  // ── Anexo por trabajador (facturas de nómina EST) [FE-07] ──────────────────
  readonly anexo = signal<AnexoFe | null>(null);
  readonly cargandoAnexo = signal(false);
  readonly errorAnexo = signal<string | null>(null);
  readonly esNomina = computed(() => this.doc()?.origen === 'NOMINA');
  readonly liquidacion = computed(() => {
    const d = this.doc();
    return d ? liquidacionDe(d) : null;
  });
  /** Totales del anexo tal como los calcula el servidor (el pie de la tabla suma solo lo filtrado). */
  readonly totalesAnexo = computed(() => {
    const t = this.anexo()?.totales;
    if (!t) return null;
    const v = (x: number | undefined) => (x === null || x === undefined ? null : Number(x));
    return { devengado: v(t.devengado), aportes: v(t.aportes), prestaciones: v(t.prestaciones), costo: v(t.costo), aiu: v(t.aiu), total: v(t.total) };
  });
  readonly columnasAnexo: ColumnaTabla<FilaAnexo>[] = [
    { id: 'documento', header: 'Documento', valor: f => f.documento, tarjeta: 'subtitulo', ancho: '112px' },
    { id: 'nombre', header: 'Trabajador', valor: f => f.nombre, tarjeta: 'titulo', minAncho: '170px' },
    { id: 'ubicacion', header: 'CC · sede', valor: f => [f.cc, f.sede].filter(Boolean).join(' · '), prioridad: 3, ancho: '88px', tarjeta: 'meta', filtrable: false, ordenable: false },
    ...(['devengado', 'aportes', 'prestaciones', 'costo', 'aiu', 'total'] as const).map((k, i): ColumnaTabla<FilaAnexo> => ({
      id: k, header: { devengado: 'Devengado', aportes: 'Seg. social', prestaciones: 'Prestaciones', costo: 'Costo', aiu: 'AIU', total: 'Total' }[k],
      align: 'right', valor: f => Number(f[k] ?? 0), formato: f => cifra(Number(f[k] ?? 0)), copiaTexto: f => String(f[k] ?? 0),
      prioridad: k === 'total' || k === 'costo' ? 1 : i < 3 ? 3 : 2, tarjeta: k === 'total' ? 'cuerpo' : 'oculto',
      // Sin menú de orden/filtro en los componentes del costo: a 1440 px la fila completa cabe sin desplazamiento.
      filtrable: false, ordenable: k === 'costo' || k === 'total',
    })),
  ];
  readonly idAnexo = (f: FilaAnexo) => f.documento;
  readonly pieAnexo = (fs: FilaAnexo[]) => {
    const out: Record<string, string> = {};
    for (const k of ['devengado', 'aportes', 'prestaciones', 'costo', 'aiu', 'total'] as const) out[k] = cifra(sumar(fs.map(f => Number(f[k] ?? 0))));
    return out;
  };
  private peticion?: Subscription;

  readonly vista = computed(() => {
    const d = this.doc();
    return d ? vistaDesdeDoc(d) : null;
  });
  readonly tipo = computed(() => tipoFe(this.doc()?.tipo));
  readonly respuesta = computed(() => leerRespuesta(this.doc()?.respuesta_json));
  readonly siguientes = computed(() => siguientesRadian(this.doc()?.radian_estado));
  readonly rechazo = computed(() => {
    const d = this.doc();
    if (!d || d.estado !== 'RECHAZADO_DIAN') return [];
    const r = this.respuesta();
    const codigos = r?.codigos?.length ? r.codigos : codigosRechazo(d);
    return codigos.map((c, i) => ({ codigo: c, texto: r?.mensajes?.[i] ?? RECHAZOS[c]?.texto ?? '', accion: RECHAZOS[c]?.accion ?? null }));
  });
  readonly parametrosUsados = computed(() => Object.entries(this.respuesta()?.parametros ?? {}).map(([clave, v]) => ({ clave, valor: v?.valor ?? '', norma: v?.norma ?? '' })));
  readonly ultimaContingencia = computed(() => [...(this.doc()?.eventos ?? [])].reverse().find(e => e.tipo === 'CONTINGENCIA') ?? null);
  readonly acreditado = computed(() => (this.doc()?.notas ?? [])
    .filter(n => n.tipo === 'NOTA_CREDITO' && ['ACEPTADO_DIAN', 'CONTABILIZADO', 'ENTREGADO_CLIENTE'].includes(n.estado))
    .reduce((s, n) => s + Number(n.total), 0));
  readonly clienteDoc = computed(() => {
    const c = this.doc()?.cliente;
    return c ? `${TIPOS_DOC_ID[c.tipo_documento] ?? 'Doc.'} ${nitCompleto(c.numero, c.tipo_documento === '31' ? c.dv : null)}` : '';
  });
  readonly origenTexto = computed(() => ORIGENES_FE[this.doc()?.origen ?? ''] ?? this.doc()?.origen ?? '—');

  /** Cadena RADIAN: 030 → 032 → 033 (o 034 tácita), y el 031 si hubo reclamo, con la fecha de cada evento registrado. */
  readonly radianPasos = computed(() => {
    const d = this.doc();
    const fechaDe = (c: string) => (d?.eventos ?? []).filter(e => e.tipo === 'RADIAN' && e.codigo_radian === c).at(-1)?.fecha ?? null;
    const codigos = ['030', '032', fechaDe('034') ? '034' : '033'];
    if (fechaDe('031')) codigos.push('031');
    return codigos.map(c => {
      const ev = EVENTOS_RADIAN.find(x => x.codigo === c) as EventoRadian;
      return { codigo: c, nombre: this.nombreEventoCorto(ev), fecha: fechaDe(c) };
    });
  });

  /** Línea de tiempo: eventos reales (guardados repetidos se agrupan) + lo que falta del ciclo y de RADIAN. */
  readonly linea = computed<Paso[]>(() => {
    const d = this.doc();
    if (!d) return [];
    const out: Paso[] = [];
    // El servidor los entrega en orden de registro (fecha, id).
    for (const e of d.eventos ?? []) {
      if (e.tipo === 'RADIAN') {
        const ev = EVENTOS_RADIAN.find(x => x.codigo === e.codigo_radian);
        out.push({ clave: `R${e.codigo_radian}`, titulo: `${e.codigo_radian} · ${ev?.nombre ?? 'Evento RADIAN'}`, icono: ev?.icono ?? 'verified_user',
          estado: e.codigo_radian === '031' ? 'fallo' : 'hecho', fecha: e.fecha, actor: e.actor, detalle: e.detalle === ev?.resultado ? null : e.detalle });
        continue;
      }
      const ult = out.at(-1);
      if (e.tipo === 'BORRADOR' && ult?.clave === 'BORRADOR') {
        ult.veces = (ult.veces ?? 1) + 1;
        ult.fecha = e.fecha;
        ult.actor = e.actor;
        continue;
      }
      const p = PASOS[e.tipo] ?? { titulo: e.tipo, icono: 'radio_button_checked', estado: 'hecho' as EstadoPaso };
      out.push({ clave: e.tipo, titulo: p.titulo, icono: p.icono, estado: p.estado, fecha: e.fecha, actor: e.actor, detalle: e.detalle === p.titulo ? null : e.detalle,
        asiento: e.tipo === 'CONTABILIZADO' && !!d.entry_id });
    }
    if (d.estado === 'ANULADO_NC' || d.estado === 'DESCARTADO') return out;
    // Lo que falta del ciclo (tras un rechazo o una contingencia sigue pendiente la aceptación).
    const hechos = new Set(out.map(p => p.clave));
    for (const c of CICLO) {
      if (hechos.has(c)) continue;
      const p = PASOS[c];
      out.push({ clave: `P-${c}`, titulo: p.titulo, icono: p.icono, estado: 'pendiente', fecha: null, actor: null, detalle: this.ayudaPendiente(c, d) });
    }
    if (d.tipo === 'FACTURA' && d.cufe_cude) {
      const cadena: Record<string, string[]> = { SIN_EVENTOS: ['030', '032', '033'], ACUSE: ['032', '033'], RECIBO: ['033'] };
      for (const c of cadena[d.radian_estado ?? 'SIN_EVENTOS'] ?? []) {
        const ev = EVENTOS_RADIAN.find(x => x.codigo === c) as EventoRadian;
        out.push({ clave: `P-R${c}`, titulo: `${c} · ${ev.nombre}`, icono: ev.icono, estado: 'pendiente', fecha: null, actor: null,
          detalle: c === '033' ? `O aceptación tácita (034) si pasan los días hábiles sin reclamo${this.diasTacita() ? ` (${this.diasTacita()} según el parámetro)` : ''}.` : ev.ayuda });
      }
    }
    return out;
  });

  constructor() {
    this.route.paramMap.pipe(takeUntilDestroyed()).subscribe(p => {
      this.id.set(p.get('id'));
      this.cargar();
    });
    // Otra empresa: el documento deja de ser visible (el servidor responde 404).
    let primera = true;
    effect(() => {
      this.ctx.empresaId();
      untracked(() => { if (primera) { primera = false; return; } this.cargar(); });
    });
    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());
    this.api.parametro('radian.aceptacion_tacita_dias_habiles').pipe(catchError(() => of(null))).subscribe(p => {
      const v = p?.efectivo?.valor;
      this.diasTacita.set(typeof v === 'number' && !p?.efectivo?.pendiente ? v : null);
    });
  }

  cargar(): void {
    const id = this.id();
    if (!id) return;
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.peticion = this.api.feDocumento(id).subscribe({
      next: d => this.poner(d as DocFe),
      error: e => { this.cargando.set(false); this.doc.set(null); this.error.set(mensajeError(e, 'No se pudo abrir el documento')); },
    });
  }

  private poner(d: DocFe): void {
    const otro = this.doc()?.id !== d.id;
    this.doc.set(d);
    this.cargando.set(false);
    this.asientoPrevio.set(null);
    this.hallazgos.set(null);
    if (esBorrador(d.estado)) {
      this.api.feValidar(d.id).pipe(catchError(() => of(null))).subscribe(h => this.hallazgos.set(h));
    }
    if (d.origen === 'NOMINA' && (otro || !this.anexo())) this.cargarAnexo(d.id);
    else if (d.origen !== 'NOMINA') this.anexo.set(null);
    if (editable(d.estado)) {
      this.api.feAsientoPrevio(d.id).pipe(catchError(() => of(null))).subscribe(a =>
        this.asientoPrevio.set(a ? a.map(l => ({ ...l, debito: Number(l.debito), credito: Number(l.credito) })) : null));
    }
  }

  cargarAnexo(id = this.doc()?.id): void {
    if (!id) return;
    this.cargandoAnexo.set(true);
    this.errorAnexo.set(null);
    this.api.feAnexo(id).subscribe({
      next: a => {
        const x = a as AnexoFe;
        this.anexo.set({ ...x, filas: (x.filas ?? []).map(f => ({ ...f, devengado: Number(f.devengado), aportes: Number(f.aportes),
          prestaciones: Number(f.prestaciones), costo: Number(f.costo), aiu: Number(f.aiu), total: Number(f.total) })) });
        this.cargandoAnexo.set(false);
      },
      error: e => { this.cargandoAnexo.set(false); this.anexo.set(null); this.errorAnexo.set(mensajeError(e, 'No se pudo cargar el anexo')); },
    });
  }

  verAnexo(): void {
    document.getElementById('fx-anexo')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  descargarAnexo(): void {
    const d = this.doc();
    if (d) descargarAnexoCsv(this.api, d);
  }

  irLiquidacion(): void {
    const l = this.liquidacion();
    void this.router.navigate(['/dashboard/contabilidad/nomina'], l ? { queryParams: { liquidacion: l } } : {});
  }

  irParametroAiu(): void {
    this.panel.abrir({ tipo: 'parametro', clave: 'facturacion.aiu.base_iva' });
  }

  private tras(d: DocFe | null): void {
    if (!d) return;
    this.poner(d);
    this.ctx.avisarCambios();
  }

  private ayudaPendiente(paso: string, d: DocFe): string {
    switch (paso) {
      case 'NUMERADO': return 'Al emitir se toma el siguiente consecutivo de la resolución activa.';
      case 'FIRMADO': return 'Se calcula el CUFE/CUDE y se firma el XML.';
      case 'ENVIADO': return `Se transmite por ${textoModo(d.modo)}.`;
      case 'ACEPTADO': return 'Respuesta del canal (DIAN o proveedor).';
      case 'CONTABILIZADO': return 'Se registra el asiento al ser aceptado.';
      case 'ENTREGADO': return 'Registre la entrega al cliente (correo).';
      default: return '';
    }
  }

  // ── Acciones ───────────────────────────────────────────────────────────────
  async emitir(): Promise<void> {
    const d = this.doc();
    if (!d || this.ocupado()) return;
    this.ocupado.set(true);
    const r = await confirmarYEmitir(this.api, d, d.cliente?.nombre);
    this.ocupado.set(false);
    this.tras(r);
  }

  /** Factura (03) o POS (07) expedido en papel durante un inconveniente tecnológico del facturador: se transcribe con su número de contingencia. */
  transcribible(d: DocFe): boolean {
    const tipo: string = d.tipo;
    return this.esBorrador(d.estado) && !d.numero && (tipo === 'FACTURA' || tipo === 'DEE_POS');
  }

  transcribir(): void {
    const d = this.doc();
    if (!d || this.ocupado()) return;
    const numero = prompt('Número del documento en papel (prefijo y número de la numeración de contingencia):', '');
    if (!numero?.trim()) return;
    // Hora de Bogotá (UTC-5, sin horario de verano): la del navegador puede ser otra y correría el inicio de las 48 horas.
    const ahoraBogota = new Date(Date.now() - 5 * 3600e3).toISOString();
    const fecha = prompt('Fecha del documento en papel (AAAA-MM-DD):', ahoraBogota.slice(0, 10));
    if (!fecha?.trim()) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha.trim())) { this.error.set('La fecha del documento en papel debe ser AAAA-MM-DD'); return; }
    const superado = prompt('¿Cuándo se superó el inconveniente? (AAAA-MM-DD HH:MM, hora de Colombia). Desde ahí corren las 48 horas para transmitirlo.',
        ahoraBogota.slice(0, 16).replace('T', ' '));
    if (!superado?.trim()) return;
    const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/.exec(superado.trim());
    if (!m) { this.error.set('La hora en que se superó el inconveniente debe ser AAAA-MM-DD HH:MM'); return; }
    const superadoEn = `${m[1]}T${m[2]}:00-05:00`;
    if (!confirm(`Se transcribirá como ${(d.tipo as string) === 'FACTURA' ? 'factura tipo 03' : 'POS tipo 07'} el documento en papel ${numero.trim()} y se transmitirá a la DIAN. ¿Continuar?`)) return;
    this.ocupado.set(true);
    this.api.post<DocFe>(`/facturacion/documentos/${d.id}/transcribir-contingencia`,
        { numero_papel: numero.trim(), fecha_papel: fecha.trim(), superado_en: superadoEn }).subscribe({
      next: r => { this.ocupado.set(false); this.tras(r); },
      // La transcripción y la emisión van en una transacción: si falla, el documento sigue como estaba y no hace falta releerlo.
      error: e => { this.ocupado.set(false); this.error.set(mensajeError(e, 'No se pudo transcribir el documento')); },
    });
  }

  editar(): void {
    const d = this.doc();
    if (d) void this.router.navigate([RUTA_FE, 'documentos', d.id, 'editar']);
  }

  async descartar(): Promise<void> {
    const d = this.doc();
    if (!d || !(await pedirDescarte(this.api, d, d.cliente?.nombre))) return;
    this.ctx.avisarCambios();
    void this.router.navigate([RUTA_FE, 'documentos'], { replaceUrl: true });
  }

  duplicar(): void {
    const d = this.doc();
    if (d) void this.router.navigate([RUTA_FE, 'nueva'], { queryParams: { desde: d.id } });
  }

  async entregar(): Promise<void> {
    const d = this.doc();
    if (d) this.tras(await pedirEntrega(this.api, d, d.cliente?.email_facturacion ?? d.cliente?.email ?? null));
  }

  async radian(ev: EventoRadian): Promise<void> {
    const d = this.doc();
    if (d) this.tras(await pedirRadian(this.api, d, ev));
  }

  async notaEmitida(nc: DocFe): Promise<void> {
    this.ncAbierta.set(false);
    await mostrarResultadoEmision(nc);
    this.ctx.avisarCambios();
    this.cargar();
  }

  xml(): void {
    const d = this.doc();
    if (d) descargarXml(this.api, d);
  }

  asiento(): void {
    const d = this.doc();
    if (d?.entry_id) this.panel.abrir({ tipo: 'comprobante', id: d.entry_id, titulo: `Asiento ${d.numero ?? ''}`.trim() });
  }

  tercero(): void {
    const d = this.doc();
    if (d) this.panel.abrir({ tipo: 'tercero', id: d.cliente_id });
  }

  cuenta(codigo: string): void {
    if (codigo) this.panel.abrir({ tipo: 'cuenta', codigo });
  }

  parametro(clave: string): void {
    this.panel.abrir({ tipo: 'parametro', clave });
  }

  irA(id: string): void {
    void this.router.navigate([RUTA_FE, 'documentos', id]);
  }

  async copiarCufe(): Promise<void> {
    const c = this.doc()?.cufe_cude;
    if (!c) return;
    try {
      await navigator.clipboard.writeText(c);
      this.copiado.set(true);
      setTimeout(() => this.copiado.set(false), 1800);
    } catch { /* sin permiso de portapapeles */ }
  }

  imprimir(): void {
    this.panel.cerrar();
    setTimeout(() => window.print(), 60);
  }

  sumaPrevio(campo: 'debito' | 'credito'): number {
    return Math.round((this.asientoPrevio() ?? []).reduce((s, l) => s + Math.round(l[campo] * 100), 0)) / 100;
  }

  nombreEventoCorto(ev: EventoRadian): string {
    switch (ev.codigo) {
      case '030': return 'Acuse de recibo';
      case '032': return 'Recibo del servicio';
      case '033': return 'Aceptación expresa';
      case '034': return 'Aceptación tácita';
      case '031': return 'Reclamo';
      default: return ev.nombre;
    }
  }
}
