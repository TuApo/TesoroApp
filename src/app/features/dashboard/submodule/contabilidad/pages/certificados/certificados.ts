import { ChangeDetectionStrategy, Component, ElementRef, HostListener, OnDestroy, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SelectionModel } from '@angular/cdk/collections';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription, firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { cifra, fechaCorta, fechaHora, nitCompleto, pesos, sumar } from '../../core/formato';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';

// ── Contrato del backend (CertificadosService, JSON snake_case) ──────────────

type TipoCert = 'RETEFUENTE' | 'RETEIVA';

interface UltimoEmitido { id: string; numero: string; hash: string; emitido_en: string; total_retenido: number }

/** Fila de GET /impuestos/certificados: un tercero con retenciones en el año. */
interface FilaCert {
  party_id: string;
  tipo_documento: string | null;
  documento: string | null;
  nombre: string;
  email: string | null;
  base: number;
  retenido: number;
  lineas: number;
  ultimo_emitido: UltimoEmitido | null;
  cambio_desde_emision: boolean;
}

/** Fila de GET /impuestos/certificados/emitidos. */
interface Emitido {
  id: string;
  numero: string;
  tipo: TipoCert;
  anio: number;
  desde: string;
  hasta: string;
  party_id: string;
  nombre: string;
  documento: string | null;
  estado: 'VIGENTE' | 'REEMPLAZADO' | string;
  total_base: number;
  total_retenido: number;
  hash: string;
  emitido_por: string | null;
  emitido_en: string;
}

interface Contenido {
  titulo: string;
  tipo: TipoCert;
  anio: number;
  desde: string;
  hasta: string;
  agente: { nit: string; dv: string | null; razon_social: string; direccion: string | null; municipio_dane: string | null };
  retenido_a: { tipo_documento: string | null; numero: string; dv: string | null; nombre: string; direccion: string | null; municipio_dane: string | null; email: string | null };
  conceptos: { concepto: string; nombre: string; base: number; retenido: number; tarifa: number | null }[];
  meses: { mes: number; nombre: string; base: number; retenido: number }[];
  total_base: number;
  total_retenido: number;
  ciudad_consignacion: string | null;
  norma: string | null;
}

/** Lo que el certificado muestra de la emisión (si la hay). */
interface Emision { id: string; numero: string; emitido_en: string; hash: string; estado: string; emitido_por: string | null }

const TIPOS: Record<TipoCert, { titulo: string; corto: string; icono: string }> = {
  RETEFUENTE: { titulo: 'Retención en la fuente', corto: 'Renta', icono: 'percent' },
  RETEIVA: { titulo: 'Retención de IVA', corto: 'IVA', icono: 'receipt_long' },
};
const TIPOS_DOC: Record<string, string> = { '13': 'C.C.', '31': 'NIT', '22': 'C.E.', '41': 'Pasaporte', '12': 'T.I.', '42': 'Doc. extranjero', '47': 'PEP', '48': 'PPT' };
/** Nombre de los municipios más comunes (código DANE); el resto se muestra con su código. */
const MUNICIPIOS: Record<string, string> = {
  '11001': 'Bogotá, D.C.', '05001': 'Medellín', '76001': 'Cali', '08001': 'Barranquilla', '13001': 'Cartagena', '68001': 'Bucaramanga',
  '54001': 'Cúcuta', '66001': 'Pereira', '17001': 'Manizales', '73001': 'Ibagué', '25754': 'Soacha', '50001': 'Villavicencio',
};

/**
 * Certificados de retención [IMP-04]: por tercero y año, lo retenido según el libro (renta o IVA), con
 * emisión numerada (CRF-/CRI-), sellada con hash y que no se repite si nada cambió; el historial conserva lo
 * que se certificó (los reemplazados quedan en gris). Vista imprimible con window.print.
 */
@Component({
  selector: 'app-fin-certificados',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [...TABLA_ESTANDAR, MatIconModule, MatTooltipModule],
  templateUrl: './certificados.html',
  styleUrls: ['../../styles/fin-comun.css', './certificados.css'],
})
export class Certificados implements OnDestroy {
  private api = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly tipos = TIPOS;
  readonly listaTipos: TipoCert[] = ['RETEFUENTE', 'RETEIVA'];
  /** Fecha de expedición de la vista previa (la de un emitido es su emitido_en). */
  readonly ahora = new Date().toISOString();
  readonly anios = (() => { const a = new Date().getFullYear(); return [a, a - 1, a - 2, a - 3]; })();

  readonly tipo = signal<TipoCert>('RETEFUENTE');
  readonly anio = signal(new Date().getFullYear());
  readonly pestana = signal<'terceros' | 'emitidos'>('terceros');

  // ── Terceros del año ──────────────────────────────────────────────────────
  readonly filas = signal<FilaCert[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly seleccion = new SelectionModel<FilaCert>(true, [], true, (a, b) => a.party_id === b.party_id);
  readonly nSeleccion = signal(0);
  readonly ocupado = signal<string | null>(null);

  // ── Emitidos ──────────────────────────────────────────────────────────────
  readonly emitidos = signal<Emitido[]>([]);
  readonly cargandoEmitidos = signal(false);

  // ── Vista del certificado ─────────────────────────────────────────────────
  readonly vista = signal<{ modo: 'actual'; fila: FilaCert } | { modo: 'emitido'; id: string } | null>(null);
  readonly contenido = signal<Contenido | null>(null);
  readonly emision = signal<Emision | null>(null);
  readonly cargandoVista = signal(false);
  readonly errorVista = signal<string | null>(null);
  private pedidoVista?: Subscription;
  private pedidoFilas?: Subscription;
  private pedidoEmitidos?: Subscription;
  private readonly hoja = viewChild<ElementRef<HTMLElement>>('hoja');

  // ── KPI ───────────────────────────────────────────────────────────────────
  readonly totalRetenido = computed(() => sumar(this.filas().map(f => Number(f.retenido))));
  readonly conEmision = computed(() => this.filas().filter(f => !!f.ultimo_emitido).length);
  readonly cambiaron = computed(() => this.filas().filter(f => f.cambio_desde_emision).length);
  readonly sinEmitir = computed(() => this.filas().filter(f => !f.ultimo_emitido).length);
  readonly vigentesEmitidos = computed(() => this.emitidos().filter(e => e.estado === 'VIGENTE').length);

  /** El certificado abierto cambió desde su emisión (solo en la vista «actual»). */
  readonly cambioAbierto = computed(() => {
    const v = this.vista();
    return v?.modo === 'actual' && v.fila.cambio_desde_emision ? v.fila.ultimo_emitido : null;
  });

  /** La emisión que la hoja puede citar: la del emitido abierto, o la del tercero si lo de hoy no cambió desde entonces. */
  readonly emisionHoja = computed(() => {
    const v = this.vista();
    if (!v) return null;
    return v.modo === 'emitido' || !v.fila.cambio_desde_emision ? this.emision() : null;
  });

  readonly columnas: ColumnaTabla<FilaCert>[] = [
    { id: 'nombre', header: 'Tercero', valor: f => `${f.nombre} ${f.documento ?? ''}`, tarjeta: 'titulo', minAncho: '240px', interactiva: true },
    { id: 'base', header: 'Base', align: 'right', valor: f => Number(f.base), formato: f => cifra(Number(f.base)), prioridad: 2, tarjeta: 'meta', ancho: '130px' },
    { id: 'retenido', header: 'Retenido', align: 'right', valor: f => Number(f.retenido), formato: f => cifra(Number(f.retenido)), tarjeta: 'cuerpo', ancho: '120px' },
    { id: 'lineas', header: 'Líneas', align: 'right', valor: f => Number(f.lineas ?? 0), prioridad: 3, tarjeta: 'oculto', ancho: '80px' },
    { id: 'emitido', header: 'Último emitido', valor: f => f.ultimo_emitido?.numero ?? '', minAncho: '220px', tarjeta: 'meta', interactiva: true,
      copiaTexto: f => (f.ultimo_emitido ? `${f.ultimo_emitido.numero} ${fechaCorta(f.ultimo_emitido.emitido_en)}` : 'Sin emitir') },
  ];
  readonly idFila = (f: FilaCert) => f.party_id;
  readonly claseFila = (f: FilaCert) => (this.vista()?.modo === 'actual' && (this.vista() as { fila: FilaCert }).fila.party_id === f.party_id ? 'te-fila--destacada' : '');

  readonly columnasEmitidos: ColumnaTabla<Emitido>[] = [
    { id: 'numero', header: 'Número', valor: e => e.numero, tarjeta: 'titulo', ancho: '150px', interactiva: true },
    { id: 'tercero', header: 'Tercero', valor: e => `${e.nombre} ${e.documento ?? ''}`, tarjeta: 'subtitulo', minAncho: '220px', interactiva: true },
    { id: 'periodo', header: 'Período', valor: e => `${e.desde} ${e.hasta}`, formato: e => `${fechaCorta(e.desde)} – ${fechaCorta(e.hasta)}`, prioridad: 2, tarjeta: 'meta', minAncho: '170px' },
    { id: 'retenido', header: 'Retenido', align: 'right', valor: e => Number(e.total_retenido), formato: e => cifra(Number(e.total_retenido)), tarjeta: 'cuerpo', ancho: '120px' },
    { id: 'estado', header: 'Estado', align: 'center', valor: e => (e.estado === 'VIGENTE' ? 'Vigente' : 'Reemplazado'), tarjeta: 'badge', ancho: '120px',
      badge: e => ({ texto: e.estado === 'VIGENTE' ? 'Vigente' : 'Reemplazado', tono: e.estado === 'VIGENTE' ? 'ok' : 'neutro' }) },
    { id: 'emitido', header: 'Emitido', valor: e => e.emitido_en, formato: e => `${fechaHora(e.emitido_en)}${e.emitido_por ? ' · ' + e.emitido_por : ''}`, prioridad: 2, tarjeta: 'meta', minAncho: '190px' },
    { id: 'hash', header: 'Sello', valor: e => e.hash, formato: e => `${(e.hash ?? '').slice(0, 10)}…`, prioridad: 3, tarjeta: 'oculto', ancho: '120px' },
  ];
  readonly idEmitido = (e: Emitido) => e.id;
  readonly claseEmitido = (e: Emitido) => (e.estado === 'REEMPLAZADO' ? 'te-fila--atenuada' : this.vista()?.modo === 'emitido' && (this.vista() as { id: string }).id === e.id ? 'te-fila--destacada' : '');

  private quitarImpresion?: () => void;

  constructor() {
    this.seleccion.changed.pipe(takeUntilDestroyed()).subscribe(() => this.nSeleccion.set(this.seleccion.selected.length));

    // ?tipo=&anio=&tab= (enlace compartido o «atrás»).
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(qp => {
      const t = qp.get('tipo');
      if (t === 'RETEFUENTE' || t === 'RETEIVA') this.tipo.set(t);
      const a = Number(qp.get('anio'));
      if (a >= 2000 && a <= 2100) this.anio.set(a);
      if (qp.get('tab') === 'emitidos') this.pestana.set('emitidos');
    });

    effect(() => {
      const empresa = this.ctx.empresaId(), tipo = this.tipo(), anio = this.anio();
      untracked(() => {
        if (!empresa) return;
        this.cerrar();
        this.seleccion.clear();
        this.cargar(tipo, anio);
      });
    });

    effect(() => {
      const tipo = this.tipo(), anio = this.anio(), tab = this.pestana();
      untracked(() => void this.router.navigate([], { relativeTo: this.route, queryParams: { tipo, anio, tab: tab === 'emitidos' ? 'emitidos' : null }, replaceUrl: true }));
    });
  }

  ngOnDestroy(): void {
    this.quitarImpresion?.();
  }

  @HostListener('document:keydown.escape')
  escape(): void {
    if (this.vista() && !this.panel.abierto()) this.cerrar();
  }

  // ── Carga ─────────────────────────────────────────────────────────────────
  cargar(tipo = this.tipo(), anio = this.anio()): void {
    this.pedidoFilas?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.pedidoFilas = this.api.certificadosResumen(tipo, anio).subscribe({
      next: fs => { this.filas.set(fs as FilaCert[]); this.cargando.set(false); },
      error: e => { this.filas.set([]); this.cargando.set(false); this.error.set(mensajeError(e, 'No se pudieron calcular las retenciones del año')); },
    });
    this.cargarEmitidos(tipo, anio);
  }

  cargarEmitidos(tipo = this.tipo(), anio = this.anio()): void {
    this.pedidoEmitidos?.unsubscribe();
    this.cargandoEmitidos.set(true);
    this.pedidoEmitidos = this.api.certificadosEmitidos({ tipo, anio }).subscribe({
      next: es => { this.emitidos.set(es as Emitido[]); this.cargandoEmitidos.set(false); },
      error: () => { this.emitidos.set([]); this.cargandoEmitidos.set(false); },
    });
  }

  ponerTipo(t: TipoCert): void {
    this.tipo.set(t);
  }

  ponerAnio(v: string): void {
    this.anio.set(Number(v));
  }

  // ── Emisión ───────────────────────────────────────────────────────────────
  async emitirSeleccionados(): Promise<void> {
    const sel = this.seleccion.selected;
    if (!sel.length) return;
    const total = sumar(sel.map(f => Number(f.retenido)));
    await this.emitir({ party_ids: sel.map(f => f.party_id) },
      `Emitir ${sel.length} certificado(s)`,
      `<p style="margin:0">${sel.length} tercero(s) · ${escapar(pesos(total))} retenidos en ${this.anio()}.</p>`);
  }

  async emitirTodos(): Promise<void> {
    const n = this.filas().length;
    if (!n) return;
    await this.emitir({ todos: true }, `Emitir a todos (${n})`,
      `<p style="margin:0">Todos los terceros con ${escapar(TIPOS[this.tipo()].titulo.toLowerCase())} en ${this.anio()} (${escapar(pesos(this.totalRetenido()))}).</p>`);
  }

  /** Emite solo el tercero del certificado abierto. */
  async emitirAbierto(): Promise<void> {
    const v = this.vista();
    if (v?.modo !== 'actual') return;
    await this.emitir({ party_ids: [v.fila.party_id] }, `Emitir el certificado de ${v.fila.nombre}`,
      `<p style="margin:0">${escapar(pesos(Number(v.fila.retenido)))} retenidos en ${this.anio()}.</p>`);
  }

  private async emitir(sobre: { party_ids?: string[]; todos?: boolean }, titulo: string, detalle: string): Promise<void> {
    if (this.ocupado()) return;
    const r = await Swal.fire({
      icon: 'question', titleText: titulo,
      html: `<div style="text-align:left;font-size:14px;line-height:1.5">${detalle}
        <p style="margin:8px 0 0">Cada certificado queda numerado (${this.tipo() === 'RETEFUENTE' ? 'CRF-' : 'CRI-'}${this.anio()}-…) y sellado con hash. Si el contenido
          de un tercero no cambió desde su última emisión, no se vuelve a emitir; si cambió, el nuevo reemplaza al anterior.</p></div>`,
      showCancelButton: true, confirmButtonText: 'Emitir', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.ocupado.set('emitir');
    try {
      const res = await firstValueFrom(this.api.certificadosEmitir({ tipo: this.tipo(), anio: this.anio(), ...sobre }));
      const emitidos = (res['emitidos'] ?? []) as { numero: string; party_id: string; total_retenido: number; reemplaza: string }[];
      const sinCambio = (res['sin_cambio'] ?? []) as { party_id: string; numero: string }[];
      const vacios = (res['sin_retenciones'] ?? []) as { party_id: string }[];
      const nombre = (id: string) => this.filas().find(f => f.party_id === id)?.nombre ?? id;
      const lista = emitidos.slice(0, 12).map(e => `<li><b>${escapar(e.numero)}</b> · ${escapar(nombre(e.party_id))} · ${escapar(pesos(Number(e.total_retenido)))}${e.reemplaza
        ? ` <span style="opacity:.75">(reemplaza ${escapar(e.reemplaza)})</span>` : ''}</li>`).join('');
      await Swal.fire({
        icon: emitidos.length ? 'success' : 'info',
        titleText: emitidos.length ? `${emitidos.length} certificado(s) emitido(s)` : 'Nada nuevo que emitir',
        html: `<div style="text-align:left;font-size:13.5px;line-height:1.5">
          ${lista ? `<ul style="margin:0 0 8px;padding-left:18px">${lista}</ul>` : ''}
          ${emitidos.length > 12 ? `<p style="margin:0 0 8px">… y ${emitidos.length - 12} más.</p>` : ''}
          <p style="margin:0"><b>Emitidos:</b> ${emitidos.length} · <b>Sin cambio:</b> ${sinCambio.length}${sinCambio.length
            ? ` (${escapar(sinCambio.slice(0, 5).map(s => s.numero).join(', '))}${sinCambio.length > 5 ? '…' : ''})` : ''} · <b>Sin retenciones:</b> ${vacios.length}</p></div>`,
      });
      this.seleccion.clear();
      this.cargar();
      this.ctx.avisarCambios();
      // El certificado abierto pasa a mostrar su emisión nueva.
      const v = this.vista();
      if (v?.modo === 'actual') {
        const e = emitidos.find(x => x.party_id === v.fila.party_id);
        if (e) this.refrescarAbierto(v.fila.party_id);
      }
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo emitir', text: mensajeError(e) });
    } finally {
      this.ocupado.set(null);
    }
  }

  /** Tras emitir, vuelve a leer la fila del tercero abierto (trae su último emitido). */
  private refrescarAbierto(partyId: string): void {
    const intento = (n: number) => {
      const f = this.filas().find(x => x.party_id === partyId);
      if (f?.ultimo_emitido && !this.cargando()) this.abrir(f);
      else if (n < 40) setTimeout(() => intento(n + 1), 100);
    };
    intento(0);
  }

  // ── Vista del certificado ─────────────────────────────────────────────────
  abrir(f: FilaCert): void {
    this.vista.set({ modo: 'actual', fila: f });
    this.pedirContenido(f);
  }

  private pedirContenido(f: FilaCert): void {
    this.pedidoVista?.unsubscribe();
    this.cargandoVista.set(true);
    this.errorVista.set(null);
    this.contenido.set(null);
    const u = f.ultimo_emitido;
    this.emision.set(u ? { id: u.id, numero: u.numero, emitido_en: u.emitido_en, hash: u.hash, estado: 'VIGENTE', emitido_por: null } : null);
    this.pedidoVista = this.api.certificadoContenido(f.party_id, this.tipo(), this.anio()).subscribe({
      next: c => { this.contenido.set(c as Contenido); this.cargandoVista.set(false); },
      error: e => { this.cargandoVista.set(false); this.errorVista.set(mensajeError(e, 'No se pudo armar el certificado')); },
    });
  }

  /** Un certificado emitido: se muestra lo que se certificó (`datos`), no lo recalculado. */
  abrirEmitido(id: string): void {
    this.vista.set({ modo: 'emitido', id });
    this.pedidoVista?.unsubscribe();
    this.cargandoVista.set(true);
    this.errorVista.set(null);
    this.contenido.set(null);
    this.emision.set(null);
    this.pedidoVista = this.api.certificadoEmitido(id).subscribe({
      next: r => {
        this.emision.set({ id: r['id'], numero: r['numero'], emitido_en: r['emitido_en'], hash: r['hash'], estado: r['estado'], emitido_por: r['emitido_por'] ?? null });
        this.contenido.set((r['datos'] ?? null) as Contenido | null);
        if (!r['datos']) this.errorVista.set('El certificado no trae su contenido guardado.');
        this.cargandoVista.set(false);
      },
      error: e => { this.cargandoVista.set(false); this.errorVista.set(mensajeError(e, 'No se pudo abrir el certificado emitido')); },
    });
  }

  verEmitidoDeAbierto(): void {
    const id = this.emision()?.id;
    if (id) this.abrirEmitido(id);
  }

  verActualDeEmitido(): void {
    const v = this.vista(), c = this.contenido();
    if (v?.modo !== 'emitido') return;
    const partyId = this.emitidos().find(e => e.id === v.id)?.party_id;
    const f = this.filas().find(x => x.party_id === partyId);
    if (f) this.abrir(f);
    else if (c) void Swal.fire({ icon: 'info', title: 'Sin retenciones hoy', text: `${c.retenido_a.nombre} ya no tiene retenciones de ${c.anio} en el libro.` });
  }

  cerrar(): void {
    this.pedidoVista?.unsubscribe();
    this.vista.set(null);
    this.contenido.set(null);
    this.emision.set(null);
  }

  tercero(id: string): void {
    this.panel.abrir({ tipo: 'tercero', id });
  }

  /**
   * Imprimir / PDF: se copia la hoja del certificado directo en <body> y la regla @media print oculta todo lo
   * demás (así no la recortan los contenedores con scroll ni el cajón fijo). Se quita al terminar de imprimir.
   */
  imprimir(): void {
    const hoja = this.hoja()?.nativeElement;
    if (!hoja) return;
    this.quitarImpresion?.();
    const copia = hoja.cloneNode(true) as HTMLElement;
    copia.classList.add('cert-impresion');
    document.body.appendChild(copia);
    document.body.classList.add('cert-imprimiendo');
    const titulo = document.title;
    const c = this.contenido(), e = this.emision();
    if (c) document.title = `${e && this.vista()?.modo === 'emitido' ? e.numero : 'certificado'} ${c.retenido_a.numero} ${c.anio}`;
    const quitar = () => {
      copia.remove();
      document.body.classList.remove('cert-imprimiendo');
      document.title = titulo;
      window.removeEventListener('afterprint', quitar);
      this.quitarImpresion = undefined;
    };
    this.quitarImpresion = quitar;
    window.addEventListener('afterprint', quitar);
    window.print();
    // Navegadores sin afterprint: se limpia igual al volver.
    setTimeout(() => { if (this.quitarImpresion === quitar && !window.matchMedia('print').matches) quitar(); }, 1500);
  }

  // ── Presentación ──────────────────────────────────────────────────────────
  documento(tipo: string | null | undefined, numero: string | null | undefined, dv?: string | null): string {
    if (!numero) return '—';
    return tipo === '31' ? `NIT ${nitCompleto(numero, dv)}` : `${TIPOS_DOC[tipo ?? ''] ?? 'Doc.'} ${nitCompleto(numero)}`;
  }

  municipio(dane: string | null | undefined): string {
    if (!dane) return '—';
    const n = MUNICIPIOS[dane];
    return n ? `${n} (${dane})` : `Municipio DANE ${dane}`;
  }

  tarifa(t: number | null | undefined): string {
    return t === null || t === undefined ? '—' : `${String(Math.round(Number(t) * 100) / 100).replace('.', ',')} %`;
  }

  hashCorto(h: string | null | undefined): string {
    return h ? `${h.slice(0, 12)}…${h.slice(-6)}` : '—';
  }

  mesCapital(n: string): string {
    return n ? n.charAt(0).toUpperCase() + n.slice(1) : n;
  }

}
