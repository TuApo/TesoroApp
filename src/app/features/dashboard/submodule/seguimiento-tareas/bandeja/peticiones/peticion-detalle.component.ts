import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { BandejaApiService } from '../bandeja-api.service';
import { BandejaEstadoService } from '../bandeja-estado.service';
import {
  CambiosPeticion, CatalogosPeticion, CategoriaPeticion, EstadoPeticion, EventoPeticion, FuenteFecha, MensajePeticion,
  PersonaCompartir, PeticionDetalle, PeticionResumen, TipoPeticion,
} from '../bandeja.models';
import { escapar, fecha } from '../bandeja-ui';
import { mensajeError } from '../../utils/tareas-ui';
import { AvisoDialogComponent, AvisoDialogData } from '@/app/shared/components/confirm-dialog/confirm-dialog.component';
import {
  ESTADOS_PETICION, EVENTOS_PETICION, FUENTES_FECHA, PROPOSITOS, ROLES_MENSAJE, SEMAFOROS,
  diaTexto, fechaLarga, fechasDifieren, soloDigitos, textoRestantes, tonoRestantes,
} from './peticiones-ui';
import { FechaPrimeraDialogComponent, FechaPrimeraData } from './dialogos/fecha-primera-dialog.component';
import { RespuestaManualDialogComponent, RespuestaManualData } from './dialogos/respuesta-manual-dialog.component';
import { FusionarPeticionDialogComponent, FusionarData } from './dialogos/fusionar-dialog.component';

/** Copia editable de los datos de la petición (el formulario «Datos»). */
interface DatosPeticion {
  tipo_codigo: string;
  categoria_codigo: string;
  requiere_respuesta: boolean;
  /** Término en días hábiles como texto del input; vacío = no se toca. */
  dias_habiles: string;
  estado: EstadoPeticion;
  peticionario_nombre: string;
  peticionario_documento: string;
  peticionario_correo: string;
  empresa_origen: string;
  asesor_id: string | null;
  asesor_nombre: string | null;
}

const CAMPOS_TEXTO = ['peticionario_nombre', 'peticionario_documento', 'peticionario_correo', 'empresa_origen'] as const;
const CORREO = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function datosDe(p: PeticionResumen): DatosPeticion {
  return {
    tipo_codigo: p.tipo_codigo ?? '',
    categoria_codigo: p.categoria_codigo ?? '',
    requiere_respuesta: !!p.requiere_respuesta,
    dias_habiles: p.dias_habiles == null ? '' : String(p.dias_habiles),
    estado: p.estado,
    peticionario_nombre: p.peticionario_nombre ?? '',
    peticionario_documento: p.peticionario_documento ?? '',
    peticionario_correo: p.peticionario_correo ?? '',
    empresa_origen: p.empresa_origen ?? '',
    asesor_id: p.asesor_id ?? null,
    asesor_nombre: p.asesor_nombre ?? null,
  };
}

/** Solo lo que cambió, en snake_case (PATCH /peticiones/{id}). */
function diferencias(f: DatosPeticion, b: DatosPeticion): CambiosPeticion {
  const c: CambiosPeticion = {};
  if (f.tipo_codigo !== b.tipo_codigo) c.tipo_codigo = f.tipo_codigo || null;
  if (f.categoria_codigo !== b.categoria_codigo) c.categoria_codigo = f.categoria_codigo || null;
  if (f.requiere_respuesta !== b.requiere_respuesta) c.requiere_respuesta = f.requiere_respuesta;
  // Término a mano: solo si escribieron un número distinto (vacío = se queda el del tipo).
  const dias = String(f.dias_habiles ?? '').trim();
  if (dias && dias !== String(b.dias_habiles ?? '').trim() && /^\d{1,3}$/.test(dias) && +dias > 0) c.dias_habiles = +dias;
  if (f.estado !== b.estado) c.estado = f.estado;
  for (const k of CAMPOS_TEXTO) if (f[k].trim() !== b[k].trim()) c[k] = f[k].trim() || null;
  if (f.asesor_id !== b.asesor_id || f.asesor_nombre !== b.asesor_nombre) {
    c.asesor_id = f.asesor_id;
    c.asesor_nombre = f.asesor_nombre;
  }
  return c;
}

/** Un renglón de la línea de tiempo: un correo vinculado o un evento. */
interface ItemLinea { k: string; t: number; m?: MensajePeticion; e?: EventoPeticion }

/**
 * Detalle de una petición (derecho de petición / PQR) de un buzón de área: radicado, semáforo del
 * término (Ley 1755/2015, días hábiles desde la PRIMERA recepción), fecha que cuenta y de dónde salió,
 * respuesta (detectada en el mismo buzón o marcada desde otro correo), datos editables y la línea de
 * tiempo con los correos y los eventos. La bandeja nunca envía: la respuesta sale desde el correo.
 * Sin permiso de gestión (o mirando una cuenta compartida para ver) todo es de solo lectura.
 */
@Component({
  selector: 'app-peticion-detalle',
  standalone: true,
  imports: [FormsModule, RouterLink, MatIconModule, MatButtonModule, MatMenuModule, MatTooltipModule, MatProgressSpinnerModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './peticion-detalle.component.html',
  styleUrls: ['../bandeja-comun.css', './peticion-detalle.component.css'],
})
export class PeticionDetalleComponent {
  private readonly api = inject(BandejaApiService);
  readonly bandeja = inject(BandejaEstadoService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly snack = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);

  readonly id = signal<string | null>(null);
  readonly d = signal<PeticionDetalle | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly ocupado = signal<string | null>(null);
  readonly catalogos = signal<CatalogosPeticion | null>(null);
  readonly form = signal<DatosPeticion | null>(null);
  readonly nota = signal('');

  readonly asesorQ = signal('');
  readonly asesores = signal<PersonaCompartir[]>([]);
  readonly buscandoAsesor = signal(false);
  readonly asesorSinResultados = signal(false);
  private timerAsesor: ReturnType<typeof setTimeout> | null = null;
  private seqAsesor = 0;
  private seq = 0;

  private readonly notaEl = viewChild<ElementRef<HTMLTextAreaElement>>('notaEl');

  readonly SEMAFOROS = SEMAFOROS;
  readonly ESTADOS = ESTADOS_PETICION;
  readonly ROLES = ROLES_MENSAJE;
  readonly PROPOSITOS = PROPOSITOS;
  readonly FUENTES_FECHA = FUENTES_FECHA;
  readonly estados: EstadoPeticion[] = ['RECIBIDA', 'EN_TRAMITE', 'RESPONDIDA', 'CERRADA', 'DESCARTADA'];
  readonly fechaLarga = fechaLarga;
  readonly diaTexto = diaTexto;
  readonly fechasDifieren = fechasDifieren;

  /** Puede gestionar: lo dice el backend para esta petición y la bandeja que se mira (no supervisión, no compartida para ver). */
  readonly puede = computed(() => !!this.d()?.puede_gestionar && this.bandeja.puedeGestionar());

  readonly base = computed(() => {
    const d = this.d();
    return d ? datosDe(d) : null;
  });
  readonly cambios = computed<CambiosPeticion>(() => {
    const f = this.form();
    const b = this.base();
    return f && b ? diferencias(f, b) : {};
  });
  readonly hayCambios = computed(() => Object.keys(this.cambios()).length > 0);
  readonly cambiaTipo = computed(() => 'tipo_codigo' in this.cambios());
  readonly correoInvalido = computed(() => {
    const c = this.form()?.peticionario_correo.trim();
    return !!c && !CORREO.test(c);
  });

  /** Tipos del catálogo; si el actual ya no está (o el catálogo no cargó), se agrega para no perderlo. */
  readonly tipos = computed<TipoPeticion[]>(() => {
    const lista = [...(this.catalogos()?.tipos ?? [])];
    const d = this.d();
    if (d?.tipo_codigo && !lista.some(t => t.codigo === d.tipo_codigo)) {
      lista.push({ codigo: d.tipo_codigo, nombre: d.tipo_nombre ?? d.tipo_codigo, descripcion: null, dias_habiles: d.dias_habiles });
    }
    return lista;
  });
  readonly tipoElegido = computed(() => this.tipos().find(t => t.codigo === this.form()?.tipo_codigo) ?? null);

  /** Categorías agrupadas por área; la del buzón primero. */
  readonly gruposCategoria = computed(() => {
    const lista = [...(this.catalogos()?.categorias ?? [])];
    const d = this.d();
    if (d?.categoria_codigo && !lista.some(c => c.codigo === d.categoria_codigo)) {
      lista.push({ codigo: d.categoria_codigo, nombre: d.categoria_nombre ?? d.categoria_codigo, area: null });
    }
    const grupos = new Map<string, { clave: string; titulo: string; items: CategoriaPeticion[] }>();
    for (const c of lista) {
      const clave = c.area ?? 'OTRAS';
      if (!grupos.has(clave)) grupos.set(clave, { clave, titulo: c.area ? (PROPOSITOS[c.area]?.texto ?? c.area) : 'Otras', items: [] });
      grupos.get(clave)!.items.push(c);
    }
    const propio = d?.cuenta_proposito ?? null;
    return [...grupos.values()].sort((a, b) => (a.clave === propio ? -1 : b.clave === propio ? 1 : a.clave === 'OTRAS' ? 1 : b.clave === 'OTRAS' ? -1 : 0));
  });

  /** Posible duplicado: con radicado si el backend lo resolvió, o solo con el id. */
  readonly duplicado = computed(() => {
    const d = this.d();
    if (!d) return null;
    if (d.duplicado?.id && d.duplicado.id !== d.id) return { id: d.duplicado.id, radicado: d.duplicado.radicado as string | null };
    if (d.posible_duplicado_de && d.posible_duplicado_de !== d.id) return { id: d.posible_duplicado_de, radicado: null as string | null };
    return null;
  });

  /** Correos y eventos mezclados, del más antiguo al más reciente. */
  readonly linea = computed<ItemLinea[]>(() => {
    const d = this.d();
    if (!d) return [];
    const items: ItemLinea[] = [
      ...(d.mensajes ?? []).map((m, i) => ({ k: `m${m.mensaje_id ?? i}-${i}`, t: fecha(m.fecha).getTime() || 0, m })),
      ...(d.eventos ?? []).map((e, i) => ({ k: `e${i}-${e.tipo}`, t: fecha(e.creado_en).getTime() || 0, e })),
    ];
    // Orden estable: a la misma hora va primero el correo y luego lo que provocó.
    return items.sort((a, b) => a.t - b.t || (a.m ? 0 : 1) - (b.m ? 0 : 1));
  });

  constructor() {
    this.route.paramMap.pipe(takeUntilDestroyed()).subscribe(pm => {
      const id = pm.get('id');
      if (!id || id === this.id()) return;
      this.id.set(id);
      this.d.set(null);
      this.form.set(null);
      this.nota.set('');
      this.limpiarAsesor();
      void this.cargar(true);
    });
    void this.cargarCatalogos();
    inject(DestroyRef).onDestroy(() => { if (this.timerAsesor) clearTimeout(this.timerAsesor); });
  }

  private async cargarCatalogos(): Promise<void> {
    try { this.catalogos.set(await this.api.catalogosPeticion()); } catch { this.catalogos.set(null); }
  }

  /** `primera`: con spinner. `reiniciar`: el formulario vuelve a lo guardado (si no, se conservan los campos que la persona tocó). */
  async cargar(primera = false, reiniciar = false): Promise<void> {
    const id = this.id();
    if (!id) return;
    const n = ++this.seq;
    if (primera) {
      this.cargando.set(true);
      this.error.set(null);
    }
    try {
      const d = await this.api.peticion(id);
      if (n !== this.seq) return;
      this.aplicar(d, primera || reiniciar);
      this.error.set(null);
    } catch (e) {
      if (n !== this.seq) return;
      if (!this.d()) this.error.set(mensajeError(e, 'No se pudo abrir la petición.'));
      else this.snack.open(mensajeError(e, 'No se pudo recargar la petición.'), 'Cerrar', { duration: 4500 });
    } finally {
      if (n === this.seq) this.cargando.set(false);
    }
  }

  private aplicar(d: PeticionDetalle, reiniciar: boolean): void {
    const nueva = datosDe(d);
    const vieja = this.base();
    const f = this.form();
    if (reiniciar || !f || !vieja || this.d()?.id !== d.id) {
      this.form.set(nueva);
    } else {
      // Lo que la persona cambió y no ha guardado se conserva; lo demás toma el valor nuevo.
      const mezcla: DatosPeticion = { ...nueva };
      for (const k of Object.keys(nueva) as (keyof DatosPeticion)[]) {
        if (f[k] !== vieja[k]) (mezcla as unknown as Record<string, unknown>)[k] = f[k];
      }
      this.form.set(mezcla);
    }
    this.d.set(d);
  }

  private async hacer(clave: string, f: () => Promise<unknown>, ok?: string, reiniciar = false): Promise<boolean> {
    this.ocupado.set(clave);
    try {
      await f();
      if (ok) this.snack.open(ok, undefined, { duration: 2500 });
      await this.cargar(false, reiniciar);
      return true;
    } catch (e) {
      this.snack.open(mensajeError(e), 'Cerrar', { duration: 4500 });
      return false;
    } finally {
      this.ocupado.set(null);
    }
  }

  private async confirmar(data: AvisoDialogData): Promise<boolean> {
    const ref = this.dialog.open(AvisoDialogComponent, { data, autoFocus: false });
    return !!(await firstValueFrom(ref.afterClosed()));
  }

  // ───────── textos ─────────

  semaforo(p: PeticionResumen): { texto: string; tono: string; icono: string } {
    return SEMAFOROS[p.semaforo] ?? { texto: p.semaforo || 'Sin término', tono: 'neutro', icono: 'info' };
  }

  estadoDe(p: PeticionResumen): { texto: string; tono: string; icono: string } {
    return ESTADOS_PETICION[p.estado] ?? { texto: p.estado || '—', tono: 'neutro', icono: 'help' };
  }

  /** «Clasificó: IA 92 % / reglas / persona». */
  clasifico(p: PeticionResumen): string | null {
    switch (p.clasificado_por) {
      case 'IA': {
        if (p.confianza == null) return 'IA';
        const pct = Math.round(p.confianza <= 1 ? p.confianza * 100 : p.confianza);
        return `IA ${pct} %`;
      }
      case 'REGLAS': return 'reglas';
      case 'PERSONA': return 'persona';
      default: return null;
    }
  }

  /** El plazo grande de la cabecera: días hábiles restantes, o cómo terminó. */
  plazo(p: PeticionResumen): { texto: string; tono: string } {
    if (p.semaforo !== 'CERRADO') return { texto: textoRestantes(p), tono: tonoRestantes(p) };
    if (p.respondida_en && p.respuesta_estado !== 'DETECTADA') {
      if (p.respondida_a_tiempo === true) return { texto: 'Respondida a tiempo', tono: 'ok' };
      if (p.respondida_a_tiempo === false) return { texto: 'Respondida fuera de término', tono: 'peligro' };
      return { texto: 'Respondida', tono: 'ok' };
    }
    return { texto: ESTADOS_PETICION[p.estado]?.texto ?? 'Cerrada', tono: 'neutro' };
  }

  diasTipo(t: Pick<TipoPeticion, 'dias_habiles'> | null | undefined): string {
    if (!t) return 'Sin tipo: sin término';
    return t.dias_habiles ? `${t.dias_habiles} ${t.dias_habiles === 1 ? 'día hábil' : 'días hábiles'}` : 'Sin término';
  }

  iconoFuente(f: FuenteFecha): string {
    return f === 'REENVIO_ORIGINAL' ? 'history' : f === 'MANUAL' ? 'edit_calendar' : 'inbox';
  }

  rol(m: MensajePeticion): { texto: string; tono: string; icono: string } {
    return ROLES_MENSAJE[m.rol] ?? { texto: m.rol || 'Correo', tono: 'neutro', icono: 'mail' };
  }

  evento(e: EventoPeticion): { texto: string; icono: string } {
    return EVENTOS_PETICION[e.tipo] ?? { texto: e.tipo || 'Movimiento', icono: 'history' };
  }

  /** Destinatarios: JSON `[{nombre, direccion, tipo}]` como en la bandeja, o texto plano tal cual. */
  correos(s: string | null | undefined): string {
    const t = (s ?? '').trim();
    if (!t) return '';
    if (!t.startsWith('[') && !t.startsWith('{')) return t;
    try {
      const v = JSON.parse(t) as unknown;
      const lista = Array.isArray(v) ? v : [v];
      return lista
        .map(x => {
          if (typeof x === 'string') return x;
          const o = (x ?? {}) as { nombre?: string | null; direccion?: string | null; tipo?: string | null };
          const quien = o.nombre && o.direccion && o.nombre !== o.direccion ? `${o.nombre} <${o.direccion}>` : (o.nombre || o.direccion || '');
          return quien ? (o.tipo?.toLowerCase() === 'cc' ? 'cc: ' : '') + quien : '';
        })
        .filter(Boolean)
        .join(', ');
    } catch {
      return t;
    }
  }

  /** Tono del bloque «Respuesta». */
  tonoRespuesta(p: PeticionResumen): string | null {
    if (p.respuesta_estado === 'DETECTADA') return 'info';
    if (p.respuesta_estado === 'CONFIRMADA' || p.respuesta_estado === 'MANUAL') return p.respondida_a_tiempo === false ? 'aviso' : 'ok';
    if (!p.requiere_respuesta || p.estado === 'DESCARTADA' || p.estado === 'CERRADA') return null;
    if (p.semaforo === 'VENCIDA' || p.semaforo === 'VENCE_HOY') return 'peligro';
    if (p.semaforo === 'POR_VENCER') return 'aviso';
    return null;
  }

  /** Query params para abrir la conversación en la bandeja (con la cuenta compartida si se está mirando una). */
  qpHilo(hiloId: string | null | undefined): Record<string, string> {
    const q: Record<string, string> = { vista: 'todos' };
    if (hiloId) q['hilo'] = hiloId;
    const c = this.bandeja.compartida();
    if (c) q['compartida'] = c;
    return q;
  }

  // ───────── formulario «Datos» ─────────

  campo<K extends keyof DatosPeticion>(k: K, v: DatosPeticion[K]): void {
    this.form.update(f => {
      if (!f) return f;
      const n = { ...f, [k]: v };
      // Otro tipo = otro término: si el término no se había tocado, se vacía y se ve el del tipo nuevo como sugerencia.
      const d = this.d();
      if (k === 'tipo_codigo' && d && f.dias_habiles === (d.dias_habiles == null ? '' : String(d.dias_habiles))) n.dias_habiles = '';
      return n;
    });
  }

  documento(el: HTMLInputElement): void {
    const v = soloDigitos(el.value);
    if (el.value !== v) el.value = v;
    this.campo('peticionario_documento', v);
  }

  descartarCambios(): void {
    this.form.set(this.base());
    this.limpiarAsesor();
  }

  async guardar(): Promise<void> {
    const id = this.id();
    const c = this.cambios();
    if (!id || !Object.keys(c).length || this.correoInvalido()) return;
    const tipo = 'tipo_codigo' in c;
    await this.hacer('guardar', () => this.api.cambiarPeticion(id, c), tipo ? 'Datos guardados: el vencimiento se recalculó' : 'Datos guardados', true);
  }

  // asesor

  buscarAsesor(q: string): void {
    this.asesorQ.set(q);
    this.asesorSinResultados.set(false);
    if (this.timerAsesor) clearTimeout(this.timerAsesor);
    if (q.trim().length < 2) {
      ++this.seqAsesor;
      this.asesores.set([]);
      this.buscandoAsesor.set(false);
      return;
    }
    this.timerAsesor = setTimeout(async () => {
      const n = ++this.seqAsesor;
      this.buscandoAsesor.set(true);
      try {
        const r = await this.api.personasPeticion(q.trim());
        if (n !== this.seqAsesor) return;
        this.asesores.set(r ?? []);
        this.asesorSinResultados.set(!(r ?? []).length);
      } catch (e) {
        if (n !== this.seqAsesor) return;
        this.asesores.set([]);
        this.snack.open(mensajeError(e, 'No se pudo buscar.'), 'Cerrar', { duration: 4500 });
      } finally {
        if (n === this.seqAsesor) this.buscandoAsesor.set(false);
      }
    }, 300);
  }

  elegirAsesor(p: PersonaCompartir): void {
    this.form.update(f => (f ? { ...f, asesor_id: p.id, asesor_nombre: p.nombre } : f));
    this.limpiarAsesor();
  }

  quitarAsesor(): void {
    this.form.update(f => (f ? { ...f, asesor_id: null, asesor_nombre: null } : f));
  }

  private limpiarAsesor(): void {
    if (this.timerAsesor) clearTimeout(this.timerAsesor);
    ++this.seqAsesor;
    this.asesorQ.set('');
    this.asesores.set([]);
    this.buscandoAsesor.set(false);
    this.asesorSinResultados.set(false);
  }

  // ───────── acciones ─────────

  async cambiarEstado(estado: EstadoPeticion): Promise<void> {
    const p = this.d();
    if (!p) return;
    if (estado === 'DESCARTADA') {
      const ok = await this.confirmar({
        icono: 'warning', titulo: `Descartar ${p.radicado}`,
        html: `<b>${escapar(p.radicado)}</b> queda descartada: no corre término ni genera avisos. Úsalo para lo que no es una petición
          (publicidad, copias, respuestas automáticas). Puedes reabrirla después.`,
        textoConfirmar: 'Descartar', textoCancelar: 'Cancelar',
      });
      if (!ok) return;
    }
    const textos: Record<EstadoPeticion, string> = {
      RECIBIDA: 'Petición marcada como recibida', EN_TRAMITE: 'Petición en trámite', RESPONDIDA: 'Petición marcada como respondida',
      CERRADA: 'Petición cerrada', DESCARTADA: 'Petición descartada',
    };
    const hecho = await this.hacer('estado', () => this.api.cambiarPeticion(p.id, { estado }), textos[estado]);
    // El estado del formulario sigue al de la petición (no queda como «cambio sin guardar»).
    const d = this.d();
    if (hecho && d) this.form.update(f => (f ? { ...f, estado: d.estado } : f));
  }

  /** Reabrir: vuelve a RESPONDIDA si ya tenía respuesta, si no a EN_TRAMITE. */
  reabrir(): void {
    const p = this.d();
    if (!p) return;
    const conRespuesta = !!p.respondida_en && (p.respuesta_estado === 'CONFIRMADA' || p.respuesta_estado === 'MANUAL');
    void this.cambiarEstado(conRespuesta ? 'RESPONDIDA' : 'EN_TRAMITE');
  }

  confirmarRespuesta(): void {
    const id = this.id();
    if (id) void this.hacer('respuesta', () => this.api.responderPeticion(id, { accion: 'CONFIRMAR' }), 'Respuesta confirmada');
  }

  async descartarRespuesta(): Promise<void> {
    const p = this.d();
    if (!p) return;
    const ok = await this.confirmar({
      icono: 'question', titulo: 'No era la respuesta',
      html: `El correo del <b>${escapar(fechaLarga(p.respondida_en))}</b> queda como <b>acuse de recibo</b> y la petición vuelve a
        «En trámite»: el término sigue corriendo.`,
      textoConfirmar: 'Era un acuse', textoCancelar: 'Cancelar',
    });
    if (ok) void this.hacer('respuesta', () => this.api.responderPeticion(p.id, { accion: 'DESCARTAR' }), 'Quedó como acuse: la petición sigue en trámite');
  }

  /** Una respuesta marcada a mano por error: DESCARTAR la quita y la petición vuelve a correr término. */
  async quitarRespuestaManual(): Promise<void> {
    const p = this.d();
    if (!p) return;
    const ok = await this.confirmar({
      icono: 'question', titulo: 'Quitar la respuesta',
      html: `Se borra la respuesta marcada a mano (<b>${escapar(p.respondida_desde || 'otro correo')}</b>, ${escapar(fechaLarga(p.respondida_en))})
        y la petición vuelve a «En trámite»: el término sigue corriendo.`,
      textoConfirmar: 'Quitar respuesta', textoCancelar: 'Cancelar',
    });
    if (ok) void this.hacer('respuesta', () => this.api.responderPeticion(p.id, { accion: 'DESCARTAR' }), 'Respuesta quitada: la petición sigue en trámite');
  }

  async marcarRespondida(): Promise<void> {
    const p = this.d();
    if (!p) return;
    const data: RespuestaManualData = { peticion: p };
    const ref = this.dialog.open(RespuestaManualDialogComponent, { data, width: 'min(560px, 96vw)', autoFocus: false });
    if (await firstValueFrom(ref.afterClosed())) {
      this.snack.open('Petición marcada como respondida', undefined, { duration: 2500 });
      await this.cargar();
    }
  }

  async corregirFecha(): Promise<void> {
    const p = this.d();
    if (!p) return;
    const data: FechaPrimeraData = { peticion: p };
    const ref = this.dialog.open(FechaPrimeraDialogComponent, { data, width: 'min(560px, 96vw)', autoFocus: false });
    if (await firstValueFrom(ref.afterClosed())) {
      this.snack.open('Fecha corregida: el término se recalculó', undefined, { duration: 3000 });
      await this.cargar();
    }
  }

  async fusionar(): Promise<void> {
    const p = this.d();
    if (!p) return;
    const data: FusionarData = { peticion: p };
    const ref = this.dialog.open(FusionarPeticionDialogComponent, { data, width: 'min(560px, 96vw)', autoFocus: false });
    if (await firstValueFrom(ref.afterClosed())) {
      this.snack.open('Peticiones unidas', undefined, { duration: 2500 });
      await this.cargar();
    }
  }

  /** «Unir a esa»: ESTA petición se une al posible duplicado (que se queda con todo) y se abre esa. */
  async unirADuplicado(): Promise<void> {
    const p = this.d();
    const dup = this.duplicado();
    if (!p || !dup) return;
    const otra = dup.radicado ?? 'la otra petición';
    const ok = await this.confirmar({
      icono: 'question', titulo: `Unir ${p.radicado} a ${otra}`,
      html: `Los correos de <b>${escapar(p.radicado)}</b> pasan a <b>${escapar(otra)}</b>, que se queda con la fecha más antigua.
        ${escapar(p.radicado)} queda descartada.`,
      textoConfirmar: 'Unir', textoCancelar: 'Cancelar',
    });
    if (!ok) return;
    this.ocupado.set('unir');
    try {
      await this.api.fusionarPeticion(dup.id, p.id);
      this.snack.open(`Unida a ${otra}`, undefined, { duration: 2500 });
      await this.router.navigate(['..', dup.id], { relativeTo: this.route, queryParamsHandling: 'preserve' });
    } catch (e) {
      this.snack.open(mensajeError(e), 'Cerrar', { duration: 4500 });
    } finally {
      this.ocupado.set(null);
    }
  }

  async notar(): Promise<void> {
    const id = this.id();
    const texto = this.nota().trim();
    if (!id || !texto) return;
    if (await this.hacer('nota', () => this.api.notaPeticion(id, texto), 'Nota agregada')) this.nota.set('');
  }

  /** Desde el menú ⋮: lleva al campo de la nota (al final de la línea de tiempo). */
  irANota(): void {
    const el = this.notaEl()?.nativeElement;
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    // Después de que el menú devuelva el foco a su botón.
    setTimeout(() => el.focus({ preventScroll: true }), 300);
  }
}
