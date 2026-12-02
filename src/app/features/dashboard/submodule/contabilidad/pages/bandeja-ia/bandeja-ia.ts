import { ChangeDetectionStrategy, Component, DestroyRef, HostListener, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom, forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { cifra, compacto, fechaCorta, fechaHora, leerMonto, pesos } from '../../core/formato';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';

// ── Contrato del backend (ExtraccionIaService) [IA-04, IA-07, IA-08, P-08] ───

type Vista = 'bandeja' | 'metricas' | 'bitacora';
type Franja = 'AUTO' | 'BANDEJA' | 'DOBLE';
interface Hallazgo { codigo: string; mensaje: string; severidad: 'ALTA' | 'MEDIA' | 'BAJA' | string }
interface Propuesta {
  cc?: string | null; regla?: string | null; cuenta?: string | null; tercero_id?: string | null; tercero_nuevo?: boolean; tercero_nombre?: string | null;
  cuenta_confianza?: number | null; cuenta_explicacion?: string | null;
}
interface Fila {
  id: string; archivo_id: string; archivo: string; clasificacion: string; tipo_documento: string | null; estado: string; franja: Franja; confianza_min: number;
  aprobado1_por: string | null; error: string | null; creado_en: string | null; emisor: string | null; emisor_nit: string | null; numero: string | null; fecha: string | null;
  total: number | null; hallazgos: Hallazgo[]; propuesta: Propuesta | null; puedo_aprobar: boolean;
}
interface Detalle {
  id: string; archivo_id: string; estado: string; franja: Franja; confianza_min: number; tipo_documento: string | null; aprobado1_por: string | null; aprobado1_en: string | null;
  aprobado2_por: string | null; motivo_rechazo: string | null; factura_compra_id: string | null; documento_soporte_id: string | null; error: string | null;
  campos: Record<string, unknown>; confianza: Record<string, number>; campos_en_texto?: Record<string, boolean>; hallazgos: Hallazgo[]; propuesta: Propuesta | null; finales: Record<string, unknown> | null;
  correcciones: Record<string, { ia: string; final: string }> | null; archivo: { id: string; nombre: string; clasificacion: string; descarga: string; sha256: string } | null;
  llamada: { modelo: string; prompt_version: string; prompt_sha256: string; duracion_ms: number; ok: boolean; canal: string; error: string | null } | null; puedo_aprobar: boolean;
}
interface Llamada {
  id: string; proposito: string; canal: string; modelo: string; prompt_version: string; prompt_sha256: string; entrada_sha256: string; duracion_ms: number; ok: boolean;
  error: string | null; usuario: string | null; creado_en: string | null; salida_inicio: string | null;
}
interface Metricas {
  por_estado: { estado: string; n: number }[]; por_franja: { franja: string; n: number; confianza_media: number }[];
  precision_por_campo: { campo: string; revisadas: number; corregidas: number; precision: number }[]; meta_por_campo: number;
  llamadas: { total: number; ok: number; ms_promedio: number };
}
interface Campo { clave: string; nombre: string; tipo: 'texto' | 'fecha' | 'monto' | 'select' | 'area'; opciones?: string[] }

const CAMPOS: Campo[] = [
  { clave: 'tipo_documento', nombre: 'Tipo de documento', tipo: 'select', opciones: ['FACTURA', 'CUENTA_DE_COBRO', 'DOCUMENTO_SOPORTE', 'RECIBO', 'EXTRACTO', 'OTRO'] },
  { clave: 'emisor_tipo_id', nombre: 'Tipo de identificación', tipo: 'select', opciones: ['NIT', 'CC', 'CE', 'PP', 'NIT_EXTRANJERO'] },
  { clave: 'emisor_nit', nombre: 'NIT / documento del emisor', tipo: 'texto' },
  { clave: 'emisor_nombre', nombre: 'Emisor', tipo: 'texto' },
  { clave: 'adquiriente_nit', nombre: 'NIT del adquiriente', tipo: 'texto' },
  { clave: 'numero', nombre: 'Número', tipo: 'texto' },
  { clave: 'fecha', nombre: 'Fecha', tipo: 'fecha' },
  { clave: 'vencimiento', nombre: 'Vencimiento', tipo: 'fecha' },
  { clave: 'subtotal', nombre: 'Subtotal', tipo: 'monto' },
  { clave: 'iva', nombre: 'IVA', tipo: 'monto' },
  { clave: 'retenciones', nombre: 'Retenciones', tipo: 'monto' },
  { clave: 'total', nombre: 'Total', tipo: 'monto' },
  { clave: 'concepto', nombre: 'Concepto', tipo: 'area' },
];
const ORDEN_FRANJA: Record<string, number> = { DOBLE: 0, BANDEJA: 1, AUTO: 2 };
const ESTADOS: Record<string, string> = { EXTRAIDA: 'Por revisar', APROBADA_1: 'Primera aprobación', ENVIADA: 'Enviada a Compras', ARCHIVADA: 'Archivada', RECHAZADA: 'Rechazada', ERROR: 'Error' };
const TIPOS_DOC: Record<string, string> = { FACTURA: 'Factura', CUENTA_DE_COBRO: 'Cuenta de cobro', DOCUMENTO_SOPORTE: 'Documento soporte', RECIBO: 'Recibo', EXTRACTO: 'Extracto', OTRO: 'Otro' };
const DE_COMPRA = ['FACTURA', 'CUENTA_DE_COBRO', 'DOCUMENTO_SOPORTE'];

/**
 * Bandeja de lectura con IA [IA-04/07/08]: los soportes (fotos y PDF) que la IA leyó, por franja de confianza
 * (DOBLE → BANDEJA → AUTO). La revisión muestra el original al lado de los campos con su confianza, los hallazgos y
 * la propuesta contable; se aprueba enviando solo lo corregido (DOBLE pide dos personas) y la compra llega a Compras.
 * Incluye métricas de precisión por campo y la bitácora de llamadas al modelo [P-08].
 */
@Component({
  selector: 'app-fin-bandeja-ia',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  templateUrl: './bandeja-ia.html',
  styleUrls: ['../../styles/fin-comun.css', './bandeja-ia.css'],
})
export class BandejaIa {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private sanitizer = inject(DomSanitizer);

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly compacto = compacto;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly campos = CAMPOS;
  readonly Math = Math;

  readonly vista = signal<Vista>('bandeja');
  readonly estado = signal<{ disponible: boolean; auto: number; bandeja: number; monto_doble: number | null; auto_enviar: boolean; habilitada: boolean } | null>(null);
  readonly pendientes = signal<Record<string, any>[]>([]);
  readonly filas = signal<Fila[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly fFranja = signal('');
  readonly fEstado = signal('');
  readonly seleccion = signal<Set<string>>(new Set());
  readonly progreso = signal<{ titulo: string; hecho: number; total: number } | null>(null);

  // ── Revisión ─────────────────────────────────────────────────────────────
  readonly detalle = signal<Detalle | null>(null);
  readonly cargandoDetalle = signal(false);
  readonly valores = signal<Record<string, string>>({});
  readonly original = signal<Record<string, string>>({});
  readonly archivoUrl = signal<{ url: string; pdf: boolean } | null>(null);
  /** El PDF va en un iframe: la URL blob local se marca como recurso confiable. */
  readonly pdfSeguro = computed<SafeResourceUrl | null>(() => { const a = this.archivoUrl(); return a?.pdf ? this.sanitizer.bypassSecurityTrustResourceUrl(a.url + '#toolbar=1&zoom=page-width') : null; });
  readonly zoom = signal(1);
  readonly giro = signal(0);
  readonly trabajando = signal(false);

  // ── Métricas y bitácora ──────────────────────────────────────────────────
  readonly metricas = signal<Metricas | null>(null);
  readonly llamadas = signal<Llamada[] | null>(null);

  readonly ordenadas = computed(() => [...this.filas()].sort((a, b) => (ORDEN_FRANJA[a.franja] ?? 3) - (ORDEN_FRANJA[b.franja] ?? 3)
    || (a.estado === 'ERROR' ? -1 : 0) - (b.estado === 'ERROR' ? -1 : 0) || String(b.creado_en).localeCompare(String(a.creado_en))));
  readonly conteoFranja = computed(() => {
    const m: Record<string, number> = { DOBLE: 0, BANDEJA: 0, AUTO: 0 };
    for (const f of this.filas()) if (['EXTRAIDA', 'APROBADA_1'].includes(f.estado)) m[f.franja] = (m[f.franja] ?? 0) + 1;
    return m;
  });
  readonly errores = computed(() => this.filas().filter(f => f.estado === 'ERROR').length);
  /** Aprobación en lote: solo AUTO/BANDEJA por revisar, sin hallazgos ALTA y que el usuario pueda aprobar. */
  aprobableEnLote(f: Fila): boolean {
    return f.estado === 'EXTRAIDA' && (f.franja === 'AUTO' || f.franja === 'BANDEJA') && f.puedo_aprobar && !f.hallazgos.some(h => h.severidad === 'ALTA');
  }
  readonly elegibles = computed(() => this.ordenadas().filter(f => this.aprobableEnLote(f)));
  readonly seleccionadas = computed(() => this.elegibles().filter(f => this.seleccion().has(f.id)));
  readonly indiceActual = computed(() => this.ordenadas().findIndex(f => f.id === this.detalle()?.id));
  readonly editados = computed(() => {
    const v = this.valores(), o = this.original(), out: Record<string, unknown> = {};
    for (const c of CAMPOS) if ((v[c.clave] ?? '') !== (o[c.clave] ?? '')) out[c.clave] = c.tipo === 'monto' ? leerMonto(v[c.clave]) : (v[c.clave]?.trim() || null);
    return out;
  });
  readonly nEditados = computed(() => Object.keys(this.editados()).length);
  readonly accionAprobar = computed(() => {
    const d = this.detalle();
    if (!d) return '';
    const tipo = String(this.valores()['tipo_documento'] || d.tipo_documento || '');
    if (d.franja === 'DOBLE' && d.estado === 'EXTRAIDA') return 'Primera aprobación';
    const destino = DE_COMPRA.includes(tipo) ? 'enviar a Compras' : 'archivar';
    return d.estado === 'APROBADA_1' ? `Segunda aprobación y ${destino}` : `Aprobar y ${destino}`;
  });
  readonly motivoNoAprobar = computed(() => {
    const d = this.detalle();
    if (!d || !['EXTRAIDA', 'APROBADA_1'].includes(d.estado)) return null;
    if (!d.puedo_aprobar) return d.estado === 'APROBADA_1' ? `Usted hizo la primera aprobación${d.aprobado1_por ? ` (${d.aprobado1_por})` : ''}: la segunda la hace otra persona` : 'No puede aprobar esta lectura';
    return null;
  });

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const v = q.get('vista') as Vista | null;
      if (v && ['bandeja', 'metricas', 'bitacora'].includes(v) && v !== this.vista()) this.elegirVista(v, false);
      const id = q.get('lectura');
      if (id && id !== this.detalle()?.id) this.abrir(id);
      else if (!id && this.detalle()) { this.detalle.set(null); this.liberarArchivo(); }   // «atrás» del navegador cierra la revisión
    });
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => { if (empresa) this.cargar(); });
    });
    this.destroyRef.onDestroy(() => this.liberarArchivo());
  }

  // ── Carga ────────────────────────────────────────────────────────────────
  cargar(): void {
    this.cargando.set(true);
    this.error.set(null);
    forkJoin({
      e: this.api.iaEstado().pipe(catchError(() => of(null))), p: this.api.iaPendientes().pipe(catchError(() => of([]))),
      b: this.api.iaBandeja({ estado: this.fEstado() || undefined, franja: this.fFranja() || undefined }),
    }).subscribe({
      next: ({ e, p, b }) => {
        const pol = (e?.['politica'] ?? {}) as Record<string, any>;
        this.estado.set(e ? { disponible: !!e['disponible'], auto: num(pol['auto']), bandeja: num(pol['bandeja']), monto_doble: pol['monto_doble'] === null || pol['monto_doble'] === undefined ? null : num(pol['monto_doble']),
          auto_enviar: !!pol['auto_enviar'], habilitada: pol['habilitada'] !== false } : null);
        this.pendientes.set(p);
        this.filas.set(b.map(normFila));
        this.seleccion.update(s => new Set([...s].filter(id => this.filas().some(f => f.id === id))));
        this.cargando.set(false);
        if (this.vista() === 'metricas') this.cargarMetricas();
        if (this.vista() === 'bitacora') this.cargarLlamadas();
      },
      error: e => { this.cargando.set(false); this.error.set(mensajeError(e, 'No se pudo cargar la bandeja')); },
    });
  }
  filtrar(c: { franja?: string; estado?: string }): void {
    if (c.franja !== undefined) this.fFranja.set(c.franja);
    if (c.estado !== undefined) this.fEstado.set(c.estado);
    this.cargar();
  }
  elegirVista(v: Vista, navegar = true): void {
    this.vista.set(v);
    if (v === 'metricas') this.cargarMetricas();
    if (v === 'bitacora') this.cargarLlamadas();
    if (navegar) void this.router.navigate([], { relativeTo: this.route, queryParams: { vista: v === 'bandeja' ? null : v }, queryParamsHandling: 'merge', replaceUrl: true });
  }
  cargarMetricas(): void {
    this.api.iaMetricas().pipe(catchError(() => of(null))).subscribe(m => this.metricas.set(m ? {
      por_estado: ((m['por_estado'] ?? []) as Record<string, any>[]).map(x => ({ estado: String(x['estado']), n: num(x['n']) })),
      por_franja: ((m['por_franja'] ?? []) as Record<string, any>[]).map(x => ({ franja: String(x['franja']), n: num(x['n']), confianza_media: num(x['confianza_media']) })),
      precision_por_campo: ((m['precision_por_campo'] ?? []) as Record<string, any>[]).map(x => ({ campo: String(x['campo']), revisadas: num(x['revisadas']), corregidas: num(x['corregidas']), precision: num(x['precision']) })),
      meta_por_campo: num(m['meta_por_campo'] ?? 0.95),
      llamadas: { total: num(m['llamadas']?.['total']), ok: num(m['llamadas']?.['ok']), ms_promedio: num(m['llamadas']?.['ms_promedio']) },
    } : null));
  }
  cargarLlamadas(): void {
    this.api.iaLlamadas(100).pipe(catchError(() => of([]))).subscribe(ls => this.llamadas.set(ls.map(l => ({
      id: String(l['id']), proposito: String(l['proposito'] ?? ''), canal: String(l['canal'] ?? ''), modelo: String(l['modelo'] ?? ''), prompt_version: String(l['prompt_version'] ?? ''),
      prompt_sha256: String(l['prompt_sha256'] ?? ''), entrada_sha256: String(l['entrada_sha256'] ?? ''), duracion_ms: num(l['duracion_ms']), ok: !!l['ok'], error: l['error'] ?? null,
      usuario: l['usuario'] ?? null, creado_en: l['creado_en'] ?? null, salida_inicio: l['salida_inicio'] ?? null,
    }))));
  }

  // ── Leer pendientes (uno por llamada para mostrar el progreso) ───────────
  async leerPendientes(): Promise<void> {
    const n = this.pendientes().length;
    if (!n || this.progreso()) return;
    this.progreso.set({ titulo: 'Leyendo con IA', hecho: 0, total: n });
    let fallos = 0;
    for (let i = 0; i < n; i++) {
      try { const r = await firstValueFrom(this.api.iaProcesarPendientes(1)); fallos += num(r?.['errores'] ?? 0); }
      catch { fallos++; }
      this.progreso.set({ titulo: 'Leyendo con IA', hecho: i + 1, total: n });
    }
    this.progreso.set(null);
    this.cargar();
    this.aviso(`${n} soporte(s) leído(s)${fallos ? ` · ${fallos} con error` : ''}`, fallos ? 'warning' : 'success');
  }

  /** Sube fotos o PDF y los lee con la IA de una vez. */
  async subirYLeer(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const archivos = [...(input.files ?? [])];
    input.value = '';
    if (!archivos.length || this.progreso()) return;
    this.progreso.set({ titulo: 'Subiendo', hecho: 0, total: archivos.length });
    try {
      const subidos = await firstValueFrom(this.api.subirArchivos(archivos));
      let hecho = 0;
      for (const s of subidos) {
        const id = (s['archivo_id'] ?? s['archivoId'] ?? s['id']) as string | undefined;
        this.progreso.set({ titulo: 'Leyendo con IA', hecho, total: subidos.length });
        if (id) await firstValueFrom(this.api.iaExtraer(id)).catch(() => null);
        hecho++;
      }
      this.aviso(`${subidos.length} soporte(s) subido(s) y leído(s)`);
    } catch (e) {
      void Swal.fire({ icon: 'warning', title: 'No se pudo subir o leer', text: mensajeError(e) });
    }
    this.progreso.set(null);
    this.cargar();
  }

  // ── Selección y aprobación en lote ───────────────────────────────────────
  alternar(f: Fila, ev?: Event): void {
    ev?.stopPropagation();
    if (!this.aprobableEnLote(f)) return;
    this.seleccion.update(s => { const n = new Set(s); if (n.has(f.id)) n.delete(f.id); else n.add(f.id); return n; });
  }
  alternarTodas(): void {
    const e = this.elegibles();
    this.seleccion.set(this.seleccionadas().length === e.length ? new Set() : new Set(e.map(f => f.id)));
  }
  async aprobarSeleccionadas(): Promise<void> {
    const fs = this.seleccionadas();
    if (!fs.length || this.progreso()) return;
    const r = await Swal.fire({
      icon: 'question', title: `Aprobar ${fs.length} lectura(s)`,
      html: `<div style="text-align:left;font-size:13.5px;line-height:1.6">${fs.map(f => `<div>${escapar(f.emisor ?? f.archivo)} · ${escapar(f.numero ?? '')} · <b>${f.total === null ? '—' : pesos(f.total)}</b></div>`).join('')}
        <div style="margin-top:8px;opacity:.8;font-size:12.5px">Se aprueban tal como las leyó la IA (sin correcciones). Las facturas y cuentas de cobro llegan a Compras; los recibos y otros se archivan.</div></div>`,
      showCancelButton: true, confirmButtonText: 'Aprobar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.progreso.set({ titulo: 'Aprobando', hecho: 0, total: fs.length });
    const malas: string[] = [];
    for (let i = 0; i < fs.length; i++) {
      try { await firstValueFrom(this.api.iaAprobar(fs[i].id, null)); } catch (e) { malas.push(`${fs[i].emisor ?? fs[i].archivo}: ${mensajeError(e)}`); }
      this.progreso.set({ titulo: 'Aprobando', hecho: i + 1, total: fs.length });
    }
    this.progreso.set(null);
    this.seleccion.set(new Set());
    this.cargar();
    if (malas.length) void Swal.fire({ icon: 'warning', title: `${fs.length - malas.length} aprobada(s), ${malas.length} con problema`, html: malas.map(m => `<div style="text-align:left;font-size:13px">${escapar(m)}</div>`).join('') });
    else this.aviso(`${fs.length} lectura(s) aprobada(s)`);
  }

  // ── Revisión ─────────────────────────────────────────────────────────────
  abrir(id: string): void {
    this.cargandoDetalle.set(true);
    this.api.iaExtraccion(id).subscribe({
      next: d => {
        const det = normDetalle(d);
        const cambiaArchivo = det.archivo?.id !== this.detalle()?.archivo?.id;
        this.detalle.set(det);
        const base = det.finales ?? det.campos;
        const vals: Record<string, string> = {};
        for (const c of CAMPOS) vals[c.clave] = texto(base[c.clave], c.tipo);
        this.valores.set({ ...vals });
        this.original.set(vals);
        this.cargandoDetalle.set(false);
        if (cambiaArchivo) this.cargarArchivo(det);
      },
      error: e => { this.cargandoDetalle.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo abrir la lectura', text: mensajeError(e) }); },
    });
    void this.router.navigate([], { relativeTo: this.route, queryParams: { lectura: id }, queryParamsHandling: 'merge', replaceUrl: true });
  }
  private cargarArchivo(d: Detalle): void {
    this.liberarArchivo();
    this.zoom.set(1);
    this.giro.set(0);
    if (!d.archivo) return;
    this.api.archivoOriginal(d.archivo.id).pipe(catchError(() => of(null))).subscribe(b => {
      if (!b || this.detalle()?.id !== d.id) return;
      const pdf = /pdf/i.test(b.type) || d.archivo?.clasificacion === 'PDF';
      this.archivoUrl.set({ url: URL.createObjectURL(pdf ? new Blob([b], { type: 'application/pdf' }) : b), pdf });
    });
  }
  private liberarArchivo(): void { const a = this.archivoUrl(); if (a) URL.revokeObjectURL(a.url); this.archivoUrl.set(null); }
  cerrar(): void {
    this.detalle.set(null);
    this.liberarArchivo();
    void this.router.navigate([], { relativeTo: this.route, queryParams: { lectura: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }
  mover(paso: number): void {
    const fs = this.ordenadas(), i = this.indiceActual();
    const sig = fs[i + paso];
    if (sig) this.abrir(sig.id);
  }
  val(clave: string): string { return this.valores()[clave] || ''; }
  cambiar(clave: string, v: string): void { this.valores.update(x => ({ ...x, [clave]: v })); }
  deshacer(clave: string): void { this.valores.update(x => ({ ...x, [clave]: this.original()[clave] ?? '' })); }
  ajustarZoom(d: number): void { this.zoom.set(Math.min(4, Math.max(0.25, Math.round((this.zoom() + d) * 100) / 100))); }

  async aprobar(): Promise<void> {
    const d = this.detalle();
    if (!d || this.motivoNoAprobar() || this.trabajando() || !['EXTRAIDA', 'APROBADA_1'].includes(d.estado)) return;
    const ed = this.editados();
    this.trabajando.set(true);
    this.api.iaAprobar(d.id, Object.keys(ed).length ? ed : null).subscribe({
      next: r => {
        this.trabajando.set(false);
        const n = normDetalle(r);
        this.cargar();
        if (n.estado === 'APROBADA_1') this.aviso('Primera aprobación: falta la de otra persona');
        else if (n.estado === 'ENVIADA') {
          void Swal.fire({ icon: 'success', title: 'Enviada a Compras', html: `${escapar(String(n.campos['emisor_nombre'] ?? ''))} · ${escapar(String(n.campos['numero'] ?? ''))}`,
            showCancelButton: !!n.factura_compra_id, confirmButtonText: n.factura_compra_id ? 'Ver la factura de compra' : 'Listo', cancelButtonText: 'Seguir revisando' })
            .then(x => { if (x.isConfirmed && n.factura_compra_id) this.irACompras(n.factura_compra_id); });
        } else this.aviso(`Lectura ${ESTADOS[n.estado]?.toLowerCase() ?? n.estado}`);
        this.siguientePendiente(d.id, n);
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo aprobar', text: mensajeError(e) }); },
    });
  }
  /** Tras aprobar o rechazar, pasa a la siguiente por revisar (o se queda con el resultado si no hay más). */
  private siguientePendiente(id: string, actual: Detalle): void {
    const fs = this.ordenadas(), i = fs.findIndex(f => f.id === id);
    const sig = [...fs.slice(i + 1), ...fs.slice(0, Math.max(0, i))].find(f => f.id !== id && ['EXTRAIDA', 'APROBADA_1', 'ERROR'].includes(f.estado) && f.puedo_aprobar);
    if (sig && actual.estado !== 'ENVIADA') this.abrir(sig.id); else this.abrir(id);
  }

  async rechazar(): Promise<void> {
    const d = this.detalle();
    if (!d || !['EXTRAIDA', 'APROBADA_1', 'ERROR'].includes(d.estado) || this.trabajando()) return;
    const r = await Swal.fire({
      icon: 'warning', title: 'Rechazar la lectura', input: 'text', inputLabel: 'Motivo', inputPlaceholder: 'No es un soporte de compra, está ilegible, duplicado…',
      inputValidator: v => (!v?.trim() ? 'Escriba el motivo' : null), showCancelButton: true, confirmButtonText: 'Rechazar', cancelButtonText: 'Cancelar', confirmButtonColor: '#DC2626',
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(true);
    this.api.iaRechazar(d.id, String(r.value).trim()).subscribe({
      next: x => { this.trabajando.set(false); this.cargar(); this.aviso('Lectura rechazada'); this.siguientePendiente(d.id, normDetalle(x)); },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo rechazar', text: mensajeError(e) }); },
    });
  }

  reintentar(): void {
    const d = this.detalle();
    if (!d || this.trabajando()) return;
    this.trabajando.set(true);
    this.api.iaExtraer(d.archivo_id, true).subscribe({
      next: r => { this.trabajando.set(false); this.cargar(); const id = (r['id'] as string) ?? d.id; this.abrir(id); this.aviso('Soporte leído de nuevo'); },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'La IA no pudo leerlo', text: mensajeError(e) }); },
    });
  }

  /** Atajos en la revisión: Alt+→ / Alt+← (siguiente/anterior), Ctrl+Enter (aprobar), Alt+R (rechazar), Esc (cerrar). */
  @HostListener('document:keydown', ['$event'])
  atajo(ev: KeyboardEvent): void {
    if (!this.detalle() || Swal.isVisible()) return;
    if (ev.altKey && ev.key === 'ArrowRight') { ev.preventDefault(); this.mover(1); }
    else if (ev.altKey && ev.key === 'ArrowLeft') { ev.preventDefault(); this.mover(-1); }
    else if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') { ev.preventDefault(); void this.aprobar(); }
    else if (ev.altKey && (ev.key === 'r' || ev.key === 'R')) { ev.preventDefault(); void this.rechazar(); }
    else if (ev.altKey && (ev.key === 'j' || ev.key === 'J')) { ev.preventDefault(); this.siguientePorRevisar(); }
    else if (ev.key === 'Escape' && !this.panel.abierto()) { this.cerrar(); }
  }

  // ── Presentación ─────────────────────────────────────────────────────────
  irACompras(id: string): void { void this.router.navigate(['/dashboard/contabilidad/compras'], { queryParams: { id } }); }
  verTercero(id: string | null | undefined, nombre: string | null | undefined): void { if (id) this.panel.abrir({ tipo: 'tercero', id, titulo: nombre ?? 'Tercero' }); }
  verCuenta(c: string | null | undefined): void { if (c) this.panel.abrir({ tipo: 'cuenta', codigo: c }); }
  private aviso(t: string, icon: 'success' | 'warning' = 'success'): void { void Swal.fire({ toast: true, position: 'bottom-end', icon, timer: 2600, showConfirmButton: false, title: t }); }
  pct(v: number | null | undefined, dec = 0): string { return v === null || v === undefined ? '—' : `${(Math.round(v * 100 * 10 ** dec) / 10 ** dec).toString().replace('.', ',')} %`; }
  claseConfianza(v: number | null | undefined): string { return v === null || v === undefined ? 'bi-conf bi-conf--nd' : v >= 0.95 ? 'bi-conf bi-conf--ok' : v >= 0.7 ? 'bi-conf bi-conf--media' : 'bi-conf bi-conf--baja'; }
  claseFranja(f: string): string { return f === 'DOBLE' ? 'fin-chip fin-chip--danger' : f === 'BANDEJA' ? 'fin-chip fin-chip--warn' : 'fin-chip fin-chip--ok'; }
  textoFranja(f: string): string { return f === 'DOBLE' ? 'Doble revisión' : f === 'BANDEJA' ? 'Bandeja' : f === 'AUTO' ? 'Automática' : f; }
  claseSeveridad(s: string): string { return s === 'ALTA' ? 'fin-chip fin-chip--danger' : s === 'MEDIA' ? 'fin-chip fin-chip--warn' : 'fin-chip'; }
  claseEstado(e: string): string {
    return e === 'ENVIADA' || e === 'ARCHIVADA' ? 'fin-chip fin-chip--ok' : e === 'APROBADA_1' ? 'fin-chip fin-chip--violeta' : e === 'ERROR' || e === 'RECHAZADA' ? 'fin-chip fin-chip--danger' : 'fin-chip fin-chip--info';
  }
  textoEstado(e: string): string { return ESTADOS[e] ?? e; }
  textoTipoDoc(t: string | null): string { return t ? TIPOS_DOC[t] ?? t : '—'; }
  textoCampo(c: string): string { return CAMPOS.find(x => x.clave === c)?.nombre ?? c.replace(/_/g, ' '); }
  /** Bajo el umbral de bandeja, o con un valor que no aparece en el texto del PDF: lo primero que debe mirar quien revisa. */
  porRevisar(clave: string): boolean {
    const c = this.conf(clave);
    return (c !== null && c < 0.7) || this.enTexto(clave) === 'no';
  }

  enTexto(clave: string): 'si' | 'no' | null {
    const v = this.detalle()?.campos_en_texto?.[clave];
    return v === undefined ? null : v ? 'si' : 'no';
  }

  /** Lleva el foco al siguiente campo por revisar, en orden y dando la vuelta. */
  siguientePorRevisar(): void {
    const claves = this.campos.map(c => c.clave).filter(k => this.porRevisar(k));
    if (!claves.length) return;
    const actual = (document.activeElement as HTMLElement | null)?.closest('[data-campo]')?.getAttribute('data-campo');
    const i = actual ? claves.indexOf(actual) : -1;
    const destino = claves[(i + 1) % claves.length];
    document.querySelector<HTMLElement>(`[data-campo="${destino}"] input, [data-campo="${destino}"] select, [data-campo="${destino}"] textarea`)?.focus();
  }

  conf(clave: string): number | null { const v = this.detalle()?.confianza?.[clave]; return v === undefined ? null : v; }
  editado(clave: string): boolean { return (this.valores()[clave] ?? '') !== (this.original()[clave] ?? ''); }
  corregido(clave: string): { ia: string; final: string } | null { return this.detalle()?.correcciones?.[clave] ?? null; }
  corto(h: string | null | undefined, n = 10): string { return h ? h.slice(0, n) : '—'; }
  lineas(): { descripcion: string; cantidad: number | null; valor: number | null }[] {
    const ls = (this.detalle()?.finales?.['lineas'] ?? this.detalle()?.campos?.['lineas']) as Record<string, any>[] | undefined;
    return (ls ?? []).map(l => ({ descripcion: String(l['descripcion'] ?? ''), cantidad: l['cantidad'] === null || l['cantidad'] === undefined ? null : num(l['cantidad']),
      valor: l['valor'] === null || l['valor'] === undefined ? null : num(l['valor']) }));
  }
  anchoPrecision(p: number): number { return Math.max(0, Math.min(100, p * 100)); }
}

// ── Utilidades ───────────────────────────────────────────────────────────────

function num(v: unknown): number { const n = typeof v === 'number' ? v : Number(v ?? 0); return Number.isFinite(n) ? n : 0; }
function texto(v: unknown, tipo: Campo['tipo']): string {
  if (v === null || v === undefined) return '';
  if (tipo === 'monto') { const n = Number(v); return Number.isFinite(n) ? cifra(n) : String(v); }
  if (tipo === 'fecha') return String(v).slice(0, 10);
  return String(v);
}
function normFila(r: Record<string, any>): Fila {
  return {
    id: String(r['id']), archivo_id: String(r['archivo_id']), archivo: String(r['archivo'] ?? ''), clasificacion: String(r['clasificacion'] ?? ''), tipo_documento: r['tipo_documento'] ?? null,
    estado: String(r['estado']), franja: (r['franja'] ?? 'BANDEJA') as Franja, confianza_min: num(r['confianza_min']), aprobado1_por: r['aprobado1_por'] ?? null, error: r['error'] ?? null,
    creado_en: r['creado_en'] ?? null, emisor: r['emisor'] ?? null, emisor_nit: r['emisor_nit'] ?? null, numero: r['numero'] ?? null, fecha: r['fecha'] ?? null,
    total: r['total'] === null || r['total'] === undefined ? null : num(r['total']), hallazgos: (r['hallazgos'] ?? []) as Hallazgo[], propuesta: (r['propuesta'] ?? null) as Propuesta | null,
    puedo_aprobar: !!r['puedo_aprobar'],
  };
}
function normDetalle(r: Record<string, any>): Detalle {
  return {
    id: String(r['id']), archivo_id: String(r['archivo_id']), estado: String(r['estado']), franja: (r['franja'] ?? 'BANDEJA') as Franja, confianza_min: num(r['confianza_min']),
    tipo_documento: r['tipo_documento'] ?? null, aprobado1_por: r['aprobado1_por'] ?? null, aprobado1_en: r['aprobado1_en'] ?? null, aprobado2_por: r['aprobado2_por'] ?? null,
    motivo_rechazo: r['motivo_rechazo'] ?? null, factura_compra_id: r['factura_compra_id'] ?? null, documento_soporte_id: r['documento_soporte_id'] ?? null, error: r['error'] ?? null,
    campos: (r['campos'] ?? {}) as Record<string, unknown>, confianza: (r['confianza'] ?? {}) as Record<string, number>, hallazgos: (r['hallazgos'] ?? []) as Hallazgo[],
    propuesta: (r['propuesta'] ?? null) as Propuesta | null, finales: (r['finales'] ?? null) as Record<string, unknown> | null,
    correcciones: (r['correcciones'] ?? null) as Record<string, { ia: string; final: string }> | null, archivo: r['archivo'] ?? null, llamada: r['llamada'] ?? null,
    puedo_aprobar: !!r['puedo_aprobar'],
  };
}
