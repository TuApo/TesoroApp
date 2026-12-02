import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription, forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { AccionMasiva, ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { fechaCorta, fechaHora } from '../../core/formato';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';

/** Tabla de homologación (fc_mapping_table + conteos). */
interface TablaHom {
  codigo: string;
  nombre: string;
  dominio: string;
  source_system: string | null;
  descripcion: string | null;
  entradas: number;
  pendientes: number;
}

/** Entrada aprobada (fc_mapping_entry): EXACTO (valor normalizado) o PATRON (comodín * o regex ^…). */
interface Entrada {
  id: string;
  mapping_table: string;
  company_id: string | null;
  tipo: 'EXACTO' | 'PATRON';
  source_value: string;
  target_value: string;
  prioridad: number;
  estado: string;
  confianza: number | null;
  explicacion: string | null;
  creado_por: string | null;
  aprobado_por: string | null;
  aprobado_en: string | null;
  creado_en: string;
  valid_from: string | null;
  valid_to: string | null;
}

/** Valor que llegó y no se pudo homologar (fc_mapping_pending) con su sugerencia explicada [HOM-08]. */
interface Pendiente {
  id: string;
  mapping_table: string;
  source_value: string;
  veces: number;
  ejemplo: string | null;
  sugerencia: string | null;
  confianza: number | null;
  explicacion: string | null;
  primera_vez: string;
}

interface Prueba {
  valor: string;
  destino: string | null;
  explicacion: string;
}

type Pestana = 'entradas' | 'pendientes' | 'probador';
const TODAS = '__todas__';

const DOMINIOS: Record<string, string> = {
  BANCOS: 'Bancos', CUENTAS: 'Cuentas', MONEDAS: 'Monedas', MUNICIPIOS: 'Municipios', NOMINA: 'Nómina',
  TIPOS_DOCUMENTO: 'Tipos de documento', UNIDADES: 'Unidades', TERCEROS: 'Terceros', IMPUESTOS: 'Impuestos',
};

/**
 * Homologación [HOM-*]: las tablas que traducen lo que llega de otros sistemas a los códigos de
 * FinCore. Por tabla: sus entradas (exactas o por patrón, del grupo o de la empresa), la cola de
 * NO homologados con la sugerencia, su confianza y su porqué (aprobar una, elegir otro destino o
 * aprobar en bloque ≥ X %) y un probador de regresión [HOM-07].
 */
@Component({
  selector: 'app-fin-homologacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [...TABLA_ESTANDAR, MatIconModule, MatTooltipModule, SelectorCuenta],
  templateUrl: './homologacion.html',
  styleUrls: ['../../styles/fin-comun.css', './homologacion.css'],
  host: { '(document:keydown.escape)': 'dialogo.set(null)' },
})
export class Homologacion {
  private api = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);
  private route = inject(ActivatedRoute);

  readonly TODAS = TODAS;
  readonly fechaCorta = fechaCorta;

  // ── Tablas ─────────────────────────────────────────────────────────────────
  readonly tablas = signal<TablaHom[]>([]);
  readonly cargandoTablas = signal(true);
  readonly errorTablas = signal<string | null>(null);
  readonly sel = signal<string | null>(null);
  readonly pestana = signal<Pestana>('entradas');

  readonly tabla = computed(() => this.tablas().find(t => t.codigo === this.sel()) ?? null);
  readonly esTodas = computed(() => this.sel() === TODAS);
  readonly totalPendientes = computed(() => this.tablas().reduce((s, t) => s + Number(t.pendientes ?? 0), 0));
  readonly grupos = computed(() => {
    const m = new Map<string, TablaHom[]>();
    for (const t of this.tablas()) m.set(t.dominio, [...(m.get(t.dominio) ?? []), t]);
    return [...m.entries()].map(([dominio, tablas]) => ({ dominio, nombre: DOMINIOS[dominio] ?? titulo(dominio), tablas }));
  });
  /** El destino de esta tabla es una cuenta contable: se ofrece el selector de cuentas. */
  readonly destinoEsCuenta = computed(() => ['CUENTAS', 'NOMINA'].includes(this.tabla()?.dominio ?? ''));

  // ── Entradas y pendientes de la tabla elegida ──────────────────────────────
  readonly entradas = signal<Entrada[]>([]);
  readonly pendientes = signal<Pendiente[]>([]);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly destinosConocidos = computed(() => [...new Set(this.entradas().map(e => e.target_value))].sort());

  // ── Nueva entrada ──────────────────────────────────────────────────────────
  readonly formAbierto = signal(false);
  readonly fTipo = signal<'EXACTO' | 'PATRON'>('EXACTO');
  readonly fOrigen = signal('');
  readonly fDestino = signal('');
  readonly fPrioridad = signal(100);
  readonly fGrupo = signal(false);
  readonly fDesde = signal('');
  readonly fHasta = signal('');
  readonly fPrueba = signal('');
  readonly guardando = signal(false);

  readonly errorPatron = computed(() => {
    if (this.fTipo() !== 'PATRON' || !this.fOrigen().trim()) return null;
    try { new RegExp(patronRegex(this.fOrigen()), 'i'); return null; } catch (e) { return (e as Error).message; }
  });
  readonly regexEfectiva = computed(() => (this.fTipo() === 'PATRON' && this.fOrigen().trim() ? patronRegex(this.fOrigen()) : ''));
  /** ¿El texto de prueba casa con lo escrito? (null = no hay texto o el patrón no compila). */
  readonly coincidePrueba = computed<boolean | null>(() => {
    const p = this.fPrueba().trim(), o = this.fOrigen().trim();
    if (!p || !o || this.errorPatron()) return null;
    return this.fTipo() === 'EXACTO' ? normalizar(p) === normalizar(o) : new RegExp(patronRegex(o), 'i').test(p);
  });
  /** Una entrada exacta con el mismo valor normalizado ya existe (la nueva quedaría duplicada). */
  readonly conflicto = computed(() => {
    const o = normalizar(this.fOrigen());
    if (!o || this.fTipo() !== 'EXACTO') return null;
    return this.entradas().find(e => e.tipo === 'EXACTO' && normalizar(e.source_value) === o) ?? null;
  });
  readonly puedeGuardar = computed(() => !!this.fOrigen().trim() && !!this.fDestino().trim() && !this.errorPatron() && !this.guardando()
    && Number.isFinite(this.fPrioridad()));

  // ── Cola ───────────────────────────────────────────────────────────────────
  readonly umbral = signal(90);
  readonly aprobables = computed(() => this.pendientes().filter(p => p.sugerencia && Number(p.confianza ?? 0) * 100 >= this.umbral()).length);
  readonly aprobandoMasivo = signal(false);
  readonly ocupado = signal<string | null>(null);
  /** Diálogo «homologar a otro destino». */
  readonly dialogo = signal<Pendiente | null>(null);
  readonly dDestino = signal('');

  // ── Probador ───────────────────────────────────────────────────────────────
  readonly pruebaTexto = signal('');
  readonly pruebas = signal<Prueba[] | null>(null);
  readonly probando = signal(false);
  readonly resumenPruebas = computed(() => {
    const p = this.pruebas() ?? [];
    const ok = p.filter(x => x.destino).length;
    return { ok, sin: p.length - ok, total: p.length };
  });

  // ── Columnas ───────────────────────────────────────────────────────────────
  readonly colsEntradas: ColumnaTabla<Entrada>[] = [
    {
      id: 'tipo', header: 'Tipo', valor: e => (e.tipo === 'PATRON' ? 'Patrón' : 'Exacto'), align: 'center', tarjeta: 'badge', ancho: '96px',
      badge: e => ({ texto: e.tipo === 'PATRON' ? 'Patrón' : 'Exacto', tono: e.tipo === 'PATRON' ? 'violet' : 'info' }),
    },
    { id: 'origen', header: 'Valor de origen', valor: e => e.source_value, tarjeta: 'titulo', minAncho: '180px' },
    { id: 'destino', header: 'Se homologa a', valor: e => e.target_value, tarjeta: 'subtitulo', minAncho: '150px' },
    { id: 'vigencia', header: 'Vigencia', valor: e => this.vigencia(e), prioridad: 2, tarjeta: 'meta', minAncho: '150px' },
    { id: 'prioridad', header: 'Prioridad', valor: e => Number(e.prioridad), align: 'right', tarjeta: 'meta', ancho: '90px' },
    {
      id: 'alcance', header: 'Alcance', valor: e => (e.company_id ? 'Esta empresa' : 'Grupo'), align: 'center', prioridad: 2, tarjeta: 'meta',
      badge: e => ({ texto: e.company_id ? 'Esta empresa' : 'Grupo', tono: e.company_id ? 'ok' : 'neutro' }),
    },
    { id: 'aprobado_por', header: 'Aprobó', valor: e => e.aprobado_por ?? '', prioridad: 3, tarjeta: 'oculto' },
    {
      id: 'aprobado_en', header: 'Aprobada', valor: e => (e.aprobado_en ? new Date(e.aprobado_en) : null), formato: e => fechaCorta(e.aprobado_en),
      prioridad: 3, tarjeta: 'oculto', ancho: '104px',
    },
  ];

  readonly colsPendientes = computed<ColumnaTabla<Pendiente>[]>(() => [
    ...(this.esTodas() ? [{ id: 'tabla', header: 'Tabla', valor: (p: Pendiente) => this.nombreTabla(p.mapping_table), tarjeta: 'meta' as const, minAncho: '140px' }] : []),
    { id: 'valor', header: 'Valor recibido', valor: p => p.source_value, tarjeta: 'titulo', minAncho: '180px', interactiva: true },
    { id: 'veces', header: 'Veces', valor: p => Number(p.veces), align: 'right', tarjeta: 'meta', ancho: '72px' },
    { id: 'sugerencia', header: 'Sugerencia', valor: p => p.sugerencia ?? '', tarjeta: 'subtitulo', minAncho: '130px' },
    {
      id: 'confianza', header: 'Confianza', valor: p => Math.round(Number(p.confianza ?? 0) * 100), align: 'right', tarjeta: 'cuerpo', minAncho: '140px',
      copiaTexto: p => String(p.confianza ?? ''),
    },
    { id: 'explicacion', header: 'Por qué', valor: p => p.explicacion ?? '', prioridad: 2, tarjeta: 'cuerpo', minAncho: '240px' },
    { id: 'ejemplo', header: 'Ejemplo', valor: p => p.ejemplo ?? '', prioridad: 3, tarjeta: 'oculto', minAncho: '160px' },
    {
      id: 'primera', header: 'Primera vez', valor: p => (p.primera_vez ? new Date(p.primera_vez) : null), formato: p => fechaCorta(p.primera_vez),
      prioridad: 3, tarjeta: 'oculto', ancho: '104px',
    },
  ]);

  readonly idEntrada = (e: Entrada) => e.id;
  readonly idPendiente = (p: Pendiente) => p.id;
  readonly clasePendiente = (p: Pendiente) => (!p.sugerencia ? 'te-fila--alerta' : '');

  readonly masivasEntradas: AccionMasiva<Entrada>[] = [
    {
      id: 'retirar', etiqueta: 'Retirar', icono: 'remove_circle', tono: 'peligro',
      confirmar: {
        icono: 'warning',
        titulo: es => `Retirar ${es.length} entrada(s)`,
        texto: 'Dejan de aplicarse desde ya: lo que llegue con esos valores irá a la cola de no homologados. Queda en la auditoría.',
      },
      ejecutar: e => this.api.homologacionRetirar(e.id),
      etiquetaFila: e => `${e.source_value} → ${e.target_value}`,
      verbo: 'retirada(s)',
      alTerminar: () => this.recargar(),
    },
  ];

  readonly masivasPendientes: AccionMasiva<Pendiente>[] = [
    {
      id: 'aprobar', etiqueta: 'Aprobar sugerencia', icono: 'done_all', tono: 'primario',
      aplicaA: p => !!p.sugerencia,
      confirmar: {
        icono: 'question',
        titulo: ps => `Aprobar ${ps.length} sugerencia(s)`,
        texto: 'Cada valor queda homologado (EXACTO, de esta empresa) a su sugerencia y sale de la cola.',
      },
      ejecutar: p => this.api.homologacionAprobarPendiente(p.id),
      etiquetaFila: p => `${p.source_value} → ${p.sugerencia}`,
      verbo: 'aprobada(s)',
      alTerminar: () => { this.recargar(); this.ctx.avisarCambios(); },
    },
    {
      id: 'descartar', etiqueta: 'Descartar', icono: 'block', tono: 'peligro',
      confirmar: {
        icono: 'warning',
        titulo: ps => `Descartar ${ps.length} valor(es) de la cola`,
        texto: 'Salen de la cola sin homologarse (queda en la auditoría). Si alguno vuelve a llegar, vuelve a la cola.',
        nota: 'Motivo (opcional)',
      },
      ejecutar: (p, ctx) => this.api.homologacionDescartarPendiente(p.id, ctx.nota.trim() || undefined),
      etiquetaFila: p => p.source_value,
      verbo: 'descartado(s)',
      alTerminar: () => { this.recargar(); this.ctx.avisarCambios(); },
    },
  ];

  private peticion?: Subscription;

  constructor() {
    const deUrl = this.route.snapshot.queryParamMap.get('tabla');
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => { if (empresa) this.cargarTablas(deUrl); });
    });
    effect(() => {
      const t = this.sel();
      untracked(() => { if (t) this.cargarTabla(t); });
    });
    inject(DestroyRef).onDestroy(() => this.peticion?.unsubscribe());
  }

  // ── Carga ──────────────────────────────────────────────────────────────────
  cargarTablas(preferida?: string | null): void {
    this.cargandoTablas.set(true);
    this.errorTablas.set(null);
    this.api.homologaciones().subscribe({
      next: ts => {
        const lista = ts as unknown as TablaHom[];
        this.tablas.set(lista);
        this.cargandoTablas.set(false);
        const actual = this.sel();
        if (actual && (actual === TODAS || lista.some(t => t.codigo === actual))) return;
        const inicial = preferida && lista.some(t => t.codigo === preferida) ? preferida
          : lista.find(t => Number(t.pendientes) > 0)?.codigo ?? lista[0]?.codigo ?? null;
        this.elegir(inicial, Number(lista.find(t => t.codigo === inicial)?.pendientes ?? 0) > 0 ? 'pendientes' : 'entradas');
      },
      error: e => { this.errorTablas.set(mensajeError(e, 'No se pudieron cargar las tablas de homologación')); this.cargandoTablas.set(false); },
    });
  }

  private cargarTabla(t: string): void {
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    const todas = t === TODAS;
    this.peticion = forkJoin({
      entradas: todas ? of([]) : this.api.homologacionEntradas(t),
      pendientes: this.api.homologacionPendientes(todas ? undefined : t),
    }).pipe(catchError(e => { this.error.set(mensajeError(e, 'No se pudo cargar la tabla')); return of(null); }))
      .subscribe(r => {
        this.cargando.set(false);
        if (!r) return;
        this.entradas.set(r.entradas as unknown as Entrada[]);
        this.pendientes.set(r.pendientes as unknown as Pendiente[]);
      });
  }

  recargar(): void {
    const t = this.sel();
    if (t) this.cargarTabla(t);
    this.api.homologaciones().subscribe({ next: ts => this.tablas.set(ts as unknown as TablaHom[]), error: () => { /* conserva los conteos */ } });
  }

  elegir(codigo: string | null, pestana?: Pestana): void {
    if (codigo !== this.sel()) {
      this.sel.set(codigo);
      this.pruebas.set(null);
      this.formAbierto.set(false);
    }
    if (codigo === TODAS) this.pestana.set('pendientes');
    else if (pestana) this.pestana.set(pestana);
  }

  // ── Nueva entrada ──────────────────────────────────────────────────────────
  abrirForm(prefill?: { tipo?: 'EXACTO' | 'PATRON'; origen?: string; destino?: string }): void {
    this.fTipo.set(prefill?.tipo ?? 'EXACTO');
    this.fOrigen.set(prefill?.origen ?? '');
    this.fDestino.set(prefill?.destino ?? '');
    this.fPrioridad.set(prefill?.tipo === 'PATRON' ? 50 : 100);
    this.fGrupo.set(false);
    this.fDesde.set('');
    this.fHasta.set('');
    this.fPrueba.set(prefill?.origen ?? '');
    this.formAbierto.set(true);
    if (this.pestana() !== 'entradas') this.pestana.set('entradas');
    setTimeout(() => (document.getElementById('ho-origen') as HTMLInputElement | null)?.focus(), 30);
  }

  guardar(): void {
    const t = this.tabla();
    if (!t || !this.puedeGuardar()) return;
    this.guardando.set(true);
    this.api.homologacionCrear(t.codigo, {
      tipo: this.fTipo(), origen: this.fOrigen().trim(), destino: this.fDestino().trim(), prioridad: Number(this.fPrioridad()), de_grupo: this.fGrupo(),
      valid_from: this.fDesde() || null, valid_to: this.fHasta() || null,
    }).subscribe({
      next: () => {
        this.guardando.set(false);
        this.formAbierto.set(false);
        this.recargar();
        this.ctx.avisarCambios();
        void Swal.fire({ icon: 'success', title: 'Entrada creada', text: `${this.fOrigen().trim()} → ${this.fDestino().trim()}`, timer: 1600, showConfirmButton: false });
      },
      error: e => { this.guardando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo crear la entrada', text: mensajeError(e) }); },
    });
  }

  /** La vigencia que muestra la tabla; sin fechas, rige siempre. */
  vigencia(e: Entrada): string {
    const d = e.valid_from?.substring(0, 10), h = e.valid_to?.substring(0, 10);
    if (!d && !h) return 'Siempre';
    return `${d ?? '…'} a ${h ?? 'hoy en adelante'}`;
  }

  /** Cambia o cierra la vigencia sin retirar la entrada del historial [HOM-01]. */
  async editarVigencia(e: Entrada): Promise<void> {
    const r = await Swal.fire({
      title: 'Vigencia de la entrada',
      html: `<p style="margin:0 0 8px;font-size:14px"><b>${escapar(e.source_value)}</b> → <b>${escapar(e.target_value)}</b></p>
             <label style="display:block;text-align:left;font-size:13px">Desde <input id="ho-vig-desde" type="date" class="swal2-input" value="${e.valid_from?.substring(0, 10) ?? ''}"></label>
             <label style="display:block;text-align:left;font-size:13px">Hasta <input id="ho-vig-hasta" type="date" class="swal2-input" value="${e.valid_to?.substring(0, 10) ?? ''}"></label>
             <p style="font-size:12px;opacity:.8">Sin fecha inicial rige desde siempre; sin fecha final, de ahí en adelante.</p>`,
      showCancelButton: true,
      confirmButtonText: 'Guardar',
      cancelButtonText: 'Cancelar',
      preConfirm: () => ({
        desde: (document.getElementById('ho-vig-desde') as HTMLInputElement).value || null,
        hasta: (document.getElementById('ho-vig-hasta') as HTMLInputElement).value || null,
      }),
    });
    if (!r.isConfirmed || !r.value) return;
    this.ocupado.set(e.id);
    this.api.homologacionVigencia(e.id, r.value.desde, r.value.hasta).subscribe({
      next: () => { this.ocupado.set(null); this.recargar(); this.ctx.avisarCambios(); },
      error: er => { this.ocupado.set(null); void Swal.fire({ icon: 'error', title: 'No se pudo cambiar la vigencia', text: mensajeError(er) }); },
    });
  }

  async retirar(e: Entrada): Promise<void> {
    const r = await Swal.fire({
      icon: 'warning',
      title: 'Retirar entrada',
      html: `<p style="margin:0;font-size:14px"><b>${escapar(e.source_value)}</b> → <b>${escapar(e.target_value)}</b></p>
             <p style="font-size:13px;opacity:.8">Deja de aplicarse desde ya${e.company_id ? '' : ' <b>en todas las empresas del grupo</b>'}.
             Lo que llegue con ese valor irá a la cola de no homologados.</p>`,
      showCancelButton: true,
      confirmButtonText: 'Retirar',
      cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.ocupado.set(e.id);
    this.api.homologacionRetirar(e.id).subscribe({
      next: () => { this.ocupado.set(null); this.recargar(); },
      error: err => { this.ocupado.set(null); void Swal.fire({ icon: 'error', title: 'No se pudo retirar', text: mensajeError(err) }); },
    });
  }

  // ── Cola de no homologados ─────────────────────────────────────────────────
  aprobar(p: Pendiente, destino?: string): void {
    this.ocupado.set(p.id);
    this.api.homologacionAprobarPendiente(p.id, destino).subscribe({
      next: () => {
        this.ocupado.set(null);
        this.dialogo.set(null);
        this.recargar();
        this.ctx.avisarCambios();
      },
      error: e => { this.ocupado.set(null); void Swal.fire({ icon: 'error', title: 'No se pudo homologar', text: mensajeError(e) }); },
    });
  }

  /** Saca un valor de la cola sin homologarlo; si vuelve a llegar, vuelve a la cola. */
  async descartar(p: Pendiente): Promise<void> {
    const r = await Swal.fire({
      icon: 'warning',
      title: 'Descartar de la cola',
      html: `<p style="margin:0 0 10px;font-size:14px"><b>${escapar(p.source_value)}</b> sale de la cola sin homologarse.
             Si vuelve a llegar, volverá a la cola. Queda en la auditoría.</p>`,
      input: 'text',
      inputLabel: 'Motivo (opcional)',
      inputPlaceholder: 'Ej.: valor de prueba, error de digitación en el origen',
      showCancelButton: true,
      confirmButtonText: 'Descartar',
      cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.ocupado.set(p.id);
    this.api.homologacionDescartarPendiente(p.id, String(r.value ?? '').trim() || undefined).subscribe({
      next: () => {
        this.ocupado.set(null);
        this.dialogo.set(null);
        this.recargar();
        this.ctx.avisarCambios();
      },
      error: e => { this.ocupado.set(null); void Swal.fire({ icon: 'error', title: 'No se pudo descartar', text: mensajeError(e) }); },
    });
  }

  otroDestino(p: Pendiente): void {
    this.dDestino.set(p.sugerencia ?? '');
    this.dialogo.set(p);
  }

  comoPatron(p: Pendiente): void {
    this.dialogo.set(null);
    if (this.esTodas()) this.elegir(p.mapping_table);
    const base = p.source_value.trim().split(/\s+/).slice(0, 2).join(' ');
    this.abrirForm({ tipo: 'PATRON', origen: `${base} *`, destino: p.sugerencia ?? '' });
  }

  async aprobarMasivo(): Promise<void> {
    const n = this.aprobables();
    if (!n) return;
    const r = await Swal.fire({
      icon: 'question',
      title: `Aprobar ${n} sugerencia(s)`,
      text: `Se homologan a su sugerencia los valores con confianza ≥ ${this.umbral()} %${this.esTodas() ? ' en todas las tablas' : ''}. Queda en la auditoría.`,
      showCancelButton: true,
      confirmButtonText: `Aprobar ${n}`,
      cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.aprobandoMasivo.set(true);
    this.api.homologacionAprobarMasivo(this.umbral() / 100, this.esTodas() ? undefined : this.sel() ?? undefined).subscribe({
      next: res => {
        this.aprobandoMasivo.set(false);
        this.recargar();
        this.ctx.avisarCambios();
        void Swal.fire({ icon: 'success', title: `${res.aprobadas} homologación(es) aprobadas`, timer: 1800, showConfirmButton: false });
      },
      error: e => { this.aprobandoMasivo.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo aprobar', text: mensajeError(e) }); },
    });
  }

  // ── Probador [HOM-07] ──────────────────────────────────────────────────────
  probar(): void {
    const t = this.tabla();
    const valores = this.pruebaTexto().split(/\r?\n/).map(v => v.trim()).filter(Boolean);
    if (!t || !valores.length) return;
    this.probando.set(true);
    this.api.homologacionProbar(t.codigo, valores.slice(0, 500)).subscribe({
      next: r => { this.probando.set(false); this.pruebas.set(r as unknown as Prueba[]); },
      error: e => { this.probando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo probar', text: mensajeError(e) }); },
    });
  }

  teclaProbador(ev: KeyboardEvent): void {
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); this.probar(); }
  }

  async copiarPruebas(): Promise<void> {
    const tsv = ['Valor\tDestino\tExplicación', ...(this.pruebas() ?? []).map(p => `${p.valor}\t${p.destino ?? ''}\t${p.explicacion}`)].join('\n');
    try { await navigator.clipboard.writeText(tsv); } catch { /* sin permiso */ }
  }

  // ── Presentación ───────────────────────────────────────────────────────────
  nombreTabla(codigo: string): string {
    return this.tablas().find(t => t.codigo === codigo)?.nombre ?? codigo;
  }

  pct(c: number | null | undefined): number {
    return Math.round(Number(c ?? 0) * 100);
  }

  tonoConfianza(c: number | null | undefined): 'ok' | 'warn' | 'danger' {
    const p = this.pct(c);
    return p >= 90 ? 'ok' : p >= 60 ? 'warn' : 'danger';
  }

  fechaHora(v: string | null): string { return fechaHora(v); }

  textoDominio(d: string): string { return DOMINIOS[d] ?? titulo(d); }

  /** El destino de esa tabla es una cuenta contable (se ofrece el selector de cuentas). */
  esCuentaTabla(codigo: string): boolean {
    return ['CUENTAS', 'NOMINA'].includes(this.tablas().find(t => t.codigo === codigo)?.dominio ?? '');
  }

  /** Clave normalizada tal como compara el servidor las entradas EXACTAS. */
  normalizado(v: string): string { return normalizar(v); }
}

/** Réplica de TercerosService.normalizar: sin tildes, mayúsculas, solo letras/dígitos/espacios. */
function normalizar(s: string | null | undefined): string {
  return (s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Réplica de HomologacionService.patronRegex: "PAGO PSE *" → ^PAGO PSE .*; si empieza por ^ es regex. */
function patronRegex(p: string): string {
  if (p.startsWith('^')) return p;
  let out = '^';
  for (const c of p.trim()) {
    if (c === '*') out += '.*';
    else if ('\\.[]{}()+-?^$|'.includes(c)) out += '\\' + c;
    else out += c;
  }
  return out;
}

function titulo(t: string): string {
  const s = (t ?? '').toLowerCase().replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
