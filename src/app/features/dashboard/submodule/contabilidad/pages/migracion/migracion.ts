import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription, firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { cifra, fechaCorta, fechaHora, pesos } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';

/** Escenario de datos sintéticos; `nombre` y `descripcion` son opcionales: sin ellos se muestra el código. */
interface EscenarioSintetico { codigo: string; nombre?: string | null; descripcion?: string | null; }

interface Campo { campo: string; nombre: string; obligatorio: boolean; tipo: string; ejemplo: string }
interface Entidad { codigo: string; nombre: string; icono: string; clave: string | null; descripcion: string; campos: Campo[] }
interface Sistema { codigo: string; nombre: string; nota: string }
interface Plantillas { version: string; nota: string; orden: string[]; sistemas: Sistema[]; entidades: Entidad[] }

interface LoteResumen {
  id: string; nombre: string; sistema_origen: string; fecha_corte: string; anonimizar: boolean | number; estado: string;
  creado_por: string; creado_en: string; archivos: number; filas: number; errores: number; checks_rojos: number;
}

interface ColumnaPerfil { indice: number; nombre: string; tipo: string; vacios: number; distintos: number; max_largo: number; ejemplos: string[] }

interface Archivo {
  id: string; entidad: string; entidad_nombre: string; nombre: string; filas: number; estado: string; validas: number; advertencias: number;
  errores: number; existentes: number; columnas: string[]; mapeo: Record<string, number>; sin_mapear: string[];
  perfil: { fila_encabezados: number; columnas: ColumnaPerfil[] } | null; cargado_por: string; cargado_en: string; sha256: string;
  muestra?: { fila: number; celdas: string[] }[];
}

interface Control {
  id?: string; codigo: string; nombre: string; esperado: number | null; obtenido: number | null; diferencia: number | null; estado: string;
  detalle: Record<string, any> | null; justificacion?: string | null; justificado_por?: string | null;
}

interface Mensaje { nivel: string; campo: string; texto: string }

interface Lote extends LoteResumen {
  descripcion: string | null; huella: string | null; validado_en: string | null; simulado_en: string | null; ejecutado_por: string | null;
  ejecutado_en: string | null; aprobado_por: string | null; aprobado_en: string | null; revertido_por: string | null; revertido_en: string | null;
  motivo_reversion: string | null; simulacion: Record<string, any> | null; resumen: Record<string, any> | null; archivos_det: Archivo[];
  conciliacion: Control[]; semaforo: string | null; bitacora: { en: string; usuario: string; evento: string; detalle: string | null }[];
  referencias: { tipo: string; accion: string; n: number }[]; comprobantes: Record<string, any>[]; puede_aprobar: boolean;
}

interface Fila { fila: number; celdas: string[]; plata: Record<string, any> | null; estado: string; mensajes: Mensaje[] | null; oro_tipo: string | null; oro_id: string | null }

const ESTADOS: Record<string, { texto: string; chip: string; icono: string }> = {
  BORRADOR: { texto: 'Borrador', chip: '', icono: 'edit_note' },
  CON_ERRORES: { texto: 'Con errores', chip: 'fin-chip--danger', icono: 'error' },
  VALIDADO: { texto: 'Validado', chip: 'fin-chip--info', icono: 'fact_check' },
  SIMULADO: { texto: 'Simulado', chip: 'fin-chip--violeta', icono: 'science' },
  EJECUTADO: { texto: 'Ejecutado', chip: 'fin-chip--warn', icono: 'play_circle' },
  APROBADO: { texto: 'Aprobado', chip: 'fin-chip--ok', icono: 'verified' },
  REVERTIDO: { texto: 'Revertido', chip: '', icono: 'undo' },
  DESCARTADO: { texto: 'Descartado', chip: '', icono: 'block' },
};

const ESTADOS_FILA: Record<string, { texto: string; chip: string }> = {
  PENDIENTE: { texto: 'Sin validar', chip: '' },
  VALIDA: { texto: 'Válida', chip: 'fin-chip--ok' },
  ADVERTENCIA: { texto: 'Advertencia', chip: 'fin-chip--warn' },
  ERROR: { texto: 'Error', chip: 'fin-chip--danger' },
  EXISTENTE: { texto: 'Ya existe', chip: 'fin-chip--info' },
  OMITIDA: { texto: 'Omitida', chip: '' },
};

const EVENTOS: Record<string, string> = {
  LOTE_CREADO: 'add_circle', ARCHIVO_CARGADO: 'upload_file', ARCHIVO_QUITADO: 'delete', MAPEO_CAMBIADO: 'swap_horiz', LOTE_VALIDADO: 'fact_check',
  LOTE_SIMULADO: 'science', LOTE_EJECUTADO: 'play_circle', DIFERENCIA_JUSTIFICADA: 'comment', LOTE_APROBADO: 'verified', LOTE_REVERTIDO: 'undo',
  LOTE_DESCARTADO: 'block', CONCILIACION_RECALCULADA: 'sync',
};

const EDITABLES = new Set(['BORRADOR', 'CON_ERRORES', 'VALIDADO', 'SIMULADO']);
const ORDEN_ESTADO = ['BORRADOR', 'CON_ERRORES', 'VALIDADO', 'SIMULADO', 'EJECUTADO', 'APROBADO'];

/**
 * Migración y pruebas [MIG-*]: lotes que llevan los datos del sistema anterior a FinCore por capas
 * (bronce → plata → oro) con validación, simulación sin rastro (dry-run), ejecución todo-o-nada,
 * conciliación con tolerancia cero, aprobación por otra persona y reversión. En empresas de
 * PRUEBAS, además, genera datos sintéticos para ensayar.
 */
@Component({
  selector: 'app-fin-migracion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, MatIconModule, MatTooltipModule],
  templateUrl: './migracion.html',
  styleUrls: ['../../styles/fin-comun.css', './migracion.css'],
})
export class Migracion {
  private api = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly estados = ESTADOS;
  readonly estadosFila = ESTADOS_FILA;
  readonly eventos = EVENTOS;

  readonly plantillas = signal<Plantillas | null>(null);
  readonly lotes = signal<LoteResumen[]>([]);
  readonly loteId = signal<string | null>(null);
  readonly lote = signal<Lote | null>(null);
  readonly cargando = signal(true);
  readonly cargandoLote = signal(false);
  readonly error = signal<string | null>(null);
  /** Acción en curso («validar», «subir:TERCEROS»…) para deshabilitar botones y mostrar progreso. */
  readonly trabajando = signal<string | null>(null);
  /** Plan de cuentas de origen con su destino [HOM-10]. */
  readonly planCuentas = signal<Record<string, any> | null>(null);
  readonly cargandoPlan = signal(false);
  readonly soloSinDestino = signal(false);
  readonly arrastrando = signal<string | null>(null);

  // Nuevo lote
  readonly creando = signal(false);
  readonly nNombre = signal('');
  readonly nSistema = signal('SIIGO');
  readonly nCorte = signal(`${new Date().getFullYear() - 1}-12-31`);
  readonly nAnon = signal(false);
  readonly nDesc = signal('');

  // Ventana de mapeo / filas
  readonly modal = signal<'mapeo' | 'filas' | null>(null);
  readonly archivo = signal<Archivo | null>(null);
  readonly mapeoEdit = signal<Record<string, number | null>>({});
  readonly proponiendo = signal(false);
  readonly notaIa = signal<string | null>(null);
  readonly filas = signal<Fila[]>([]);
  readonly filasTotal = signal(0);
  readonly filasPorEstado = signal<{ estado: string; n: number }[]>([]);
  readonly filtroFila = signal<string>('PROBLEMAS');
  readonly textoFila = signal('');
  readonly paginaFila = signal(0);
  readonly filaAbierta = signal<number | null>(null);
  readonly tamanoFila = 50;

  readonly abiertos = signal<Set<string>>(new Set());

  // Datos sintéticos (solo sandbox)
  readonly sMeses = signal(9);
  readonly sSemilla = signal<number | null>(null);
  readonly trabajo = signal<Record<string, any> | null>(null);

  // Escenarios sintéticos. Campos propios: vacíos, cada escenario usa sus valores por defecto
  // (compartir «Meses» con la tarjeta de arriba mandaría 9 meses a un escenario de estrés de 1).
  readonly escenarios = signal<EscenarioSintetico[]>([]);
  readonly errorEscenarios = signal<string | null>(null);
  readonly escCodigo = signal('');
  readonly escMeses = signal<number | null>(null);
  readonly escSemilla = signal<number | null>(null);
  readonly escHasta = signal('');
  readonly escLanzando = signal(false);
  readonly escenarioElegido = computed(() => this.escenarios().find(e => e.codigo === this.escCodigo()) ?? null);
  private peticionEscenarios?: Subscription;

  readonly empresaSandbox = computed(() => !!this.ctx.empresa()?.sandbox);

  readonly entidades = computed(() => {
    const p = this.plantillas();
    if (!p) return [];
    const l = this.lote();
    const porEntidad = new Map((l?.archivos_det ?? []).map(a => [a.entidad, a]));
    return p.orden.map(c => ({ ent: p.entidades.find(e => e.codigo === c)!, archivo: porEntidad.get(c) ?? null })).filter(x => !!x.ent);
  });

  readonly editable = computed(() => EDITABLES.has(this.lote()?.estado ?? ''));

  readonly pasos = computed(() => {
    const l = this.lote();
    if (!l) return [];
    const i = ORDEN_ESTADO.indexOf(l.estado);
    const revertido = l.estado === 'REVERTIDO';
    const n = l.archivos_det.length;
    return [
      { titulo: 'Archivos', detalle: n ? `${n} cargado${n === 1 ? '' : 's'}` : 'Suba los archivos', estado: n ? 'hecho' : 'actual' },
      { titulo: 'Validación', detalle: l.estado === 'CON_ERRORES' ? 'Hay errores' : l.validado_en ? 'Sin errores' : 'Bronce → plata',
        estado: l.estado === 'CON_ERRORES' ? 'error' : i >= 2 || revertido ? 'hecho' : n ? 'actual' : 'pendiente' },
      { titulo: 'Simulación', detalle: l.simulacion ? (l.simulacion['ok'] ? 'Sin rastro, conciliada' : 'Falló') : 'Dry-run',
        estado: i >= 3 || revertido ? 'hecho' : l.simulacion && !l.simulacion['ok'] ? 'error' : i === 2 ? 'actual' : 'pendiente' },
      { titulo: 'Ejecución', detalle: l.ejecutado_en ? fechaHora(l.ejecutado_en) : 'Todo o nada', estado: i >= 4 || revertido ? 'hecho' : i === 3 ? 'actual' : 'pendiente' },
      { titulo: 'Aprobación', detalle: l.aprobado_en ? (l.aprobado_por ?? '') : 'Otra persona', estado: i >= 5 ? 'hecho' : i === 4 ? 'actual' : 'pendiente' },
    ];
  });

  readonly totales = computed(() => (this.lote()?.resumen?.['validacion']?.['totales'] ?? null) as Record<string, any> | null);
  readonly mensajesLote = computed(() => (this.lote()?.resumen?.['validacion']?.['mensajes_lote'] ?? []) as Mensaje[]);
  readonly controlesSimulacion = computed(() => (this.lote()?.simulacion?.['conciliacion'] ?? []) as Control[]);

  /** Controles a mostrar: los guardados tras ejecutar o, antes, los de la simulación. */
  readonly controles = computed(() => {
    const l = this.lote();
    if (!l) return { lista: [] as Control[], deSimulacion: false };
    if (l.conciliacion.length) return { lista: l.conciliacion, deSimulacion: false };
    return { lista: this.controlesSimulacion(), deSimulacion: true };
  });

  readonly semaforo = computed(() => {
    const c = this.controles().lista;
    if (!c.length) return null;
    if (c.some(x => x.estado === 'ROJO')) return 'ROJO';
    if (c.some(x => x.estado === 'JUSTIFICADO')) return 'AMARILLO';
    return 'VERDE';
  });

  readonly creadosTexto = computed(() => {
    const s = this.lote()?.simulacion;
    const l = this.lote();
    const refs = l?.referencias ?? [];
    const partes: { etiqueta: string; creados: number; existentes: number }[] = [];
    const nombres: Record<string, string> = { CUENTA: 'Cuentas', TERCERO: 'Terceros', CUENTA_BANCARIA: 'Cuentas bancarias', COMPROBANTE: 'Comprobantes' };
    const clave: Record<string, string> = { CUENTA: 'cuentas', TERCERO: 'terceros', CUENTA_BANCARIA: 'cuentas_bancarias', COMPROBANTE: 'comprobantes' };
    for (const t of Object.keys(nombres)) {
      let c = refs.filter(r => r.tipo === t && r.accion === 'CREADO').reduce((a, r) => a + Number(r.n), 0);
      let e = refs.filter(r => r.tipo === t && r.accion === 'EXISTENTE').reduce((a, r) => a + Number(r.n), 0);
      if (!refs.length && s?.['ok']) {
        c = Number(s['creados']?.[clave[t]] ?? 0);
        e = Number(s['existentes']?.[clave[t]] ?? 0);
      }
      if (c || e) partes.push({ etiqueta: nombres[t], creados: c, existentes: e });
    }
    return partes;
  });

  readonly paginas = computed(() => Math.max(1, Math.ceil(this.filasTotal() / this.tamanoFila)));

  constructor() {
    const destroy = inject(DestroyRef);
    this.api.migPlantillas().subscribe({ next: p => this.plantillas.set(p as Plantillas), error: e => this.error.set(mensajeError(e)) });
    const sub = this.route.queryParamMap.subscribe(q => this.loteId.set(q.get('lote')));
    destroy.onDestroy(() => { sub.unsubscribe(); this.peticionEscenarios?.unsubscribe(); });

    effect(() => {
      const empresa = this.ctx.empresaId();
      if (!empresa) return;
      untracked(() => this.cargarLotes());
    });
    effect(() => {
      const id = this.loteId();
      this.ctx.empresaId();
      untracked(() => {
        if (id) this.cargarLote(id);
        else this.lote.set(null);
      });
    });
    effect(() => {
      const sandbox = this.empresaSandbox();
      this.ctx.empresaId();
      untracked(() => this.cargarEscenarios(sandbox));
    });
  }

  // ── Carga ──

  /** Las cuentas del lote con su destino; las que tienen saldo y no lo tienen salen en rojo [HOM-10]. */
  verPlanCuentas(soloSinDestino = this.soloSinDestino()): void {
    const id = this.loteId();
    if (!id) return;
    this.soloSinDestino.set(soloSinDestino);
    this.cargandoPlan.set(true);
    this.api.migPlanCuentas(id, soloSinDestino).subscribe({
      next: p => { this.planCuentas.set(p); this.cargandoPlan.set(false); },
      error: e => { this.cargandoPlan.set(false); this.planCuentas.set(null); this.aviso(mensajeError(e)); },
    });
  }

  cargarLotes(): void {
    this.cargando.set(true);
    this.api.migLotes().subscribe({
      next: l => { this.lotes.set(l as LoteResumen[]); this.cargando.set(false); this.error.set(null); },
      error: e => { this.error.set(mensajeError(e)); this.cargando.set(false); },
    });
  }

  cargarLote(id: string): void {
    this.cargandoLote.set(true);
    this.api.migLote(id).subscribe({
      next: l => { this.poner(l); this.cargandoLote.set(false); },
      error: e => { this.cargandoLote.set(false); this.lote.set(null); this.aviso(mensajeError(e)); },
    });
  }

  /** El backend devuelve `archivos` (detalle); aquí se guarda como `archivos_det` para no chocar con el conteo del resumen. */
  private poner(l: Record<string, any>): void {
    const det = { ...l, archivos_det: l['archivos'] ?? [], archivos: (l['archivos'] ?? []).length } as unknown as Lote;
    this.lote.set(det);
    this.lotes.update(ls => ls.map(x => x.id === det.id ? { ...x, estado: det.estado, archivos: det.archivos_det.length,
      filas: det.archivos_det.reduce((a, f) => a + f.filas, 0), errores: det.archivos_det.reduce((a, f) => a + f.errores, 0),
      checks_rojos: det.conciliacion.filter(c => c.estado === 'ROJO').length } : x));
  }

  elegir(id: string | null): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: { lote: id }, queryParamsHandling: 'merge' });
  }

  // ── Nuevo lote ──

  abrirNuevo(): void {
    this.creando.set(true);
    this.nNombre.set(`Migración ${this.ctx.empresa()?.nombre_corto ?? ''} · corte ${this.nCorte()}`.trim());
    this.nAnon.set(false);
  }

  crear(): void {
    if (!this.nNombre().trim() || !this.nCorte()) return;
    this.trabajando.set('crear');
    this.api.migCrearLote({ nombre: this.nNombre().trim(), sistema_origen: this.nSistema(), fecha_corte: this.nCorte(), anonimizar: this.nAnon(),
      descripcion: this.nDesc().trim() || null }).subscribe({
      next: l => {
        this.trabajando.set(null);
        this.creando.set(false);
        this.cargarLotes();
        this.elegir(l['id']);
      },
      error: e => { this.trabajando.set(null); this.aviso(mensajeError(e)); },
    });
  }

  notaSistema(codigo: string): string {
    return this.plantillas()?.sistemas.find(s => s.codigo === codigo)?.nota ?? '';
  }

  nombreSistema(codigo: string): string {
    return this.plantillas()?.sistemas.find(s => s.codigo === codigo)?.nombre ?? codigo;
  }

  // ── Archivos ──

  elegirArchivo(entidad: string, input: HTMLInputElement): void {
    const f = input.files?.[0];
    input.value = '';
    if (f) this.subir(entidad, f);
  }

  soltar(entidad: string, ev: DragEvent): void {
    ev.preventDefault();
    this.arrastrando.set(null);
    if (!this.editable()) return;
    const f = ev.dataTransfer?.files?.[0];
    if (f) this.subir(entidad, f);
  }

  sobre(entidad: string, ev: DragEvent): void {
    if (!this.editable()) return;
    ev.preventDefault();
    this.arrastrando.set(entidad);
  }

  subir(entidad: string, f: File): void {
    const l = this.lote();
    if (!l) return;
    this.trabajando.set('subir:' + entidad);
    this.api.migCargar(l.id, entidad, f).subscribe({
      next: a => {
        this.trabajando.set(null);
        this.cargarLote(l.id);
        const falta = (a['sin_mapear'] ?? []) as string[];
        if (falta.length) this.abrirMapeo(a as Archivo);
      },
      error: e => { this.trabajando.set(null); this.aviso(mensajeError(e)); },
    });
  }

  quitar(a: Archivo): void {
    const l = this.lote();
    if (!l) return;
    Swal.fire({ icon: 'question', title: `¿Quitar «${a.nombre}»?`, text: 'Se borran sus filas del lote; el archivo original queda guardado.',
      showCancelButton: true, confirmButtonText: 'Quitar', cancelButtonText: 'Cancelar', confirmButtonColor: '#DC2626' }).then(r => {
      if (!r.isConfirmed) return;
      this.api.migQuitar(l.id, a.id).subscribe({ next: x => this.poner(x), error: e => this.aviso(mensajeError(e)) });
    });
  }

  async plantillaCsv(entidad: string): Promise<void> {
    try {
      const b = await firstValueFrom(this.api.migPlantillaCsv(entidad));
      const url = URL.createObjectURL(b);
      const a = document.createElement('a');
      a.href = url;
      a.download = `plantilla-${entidad.toLowerCase()}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) {
      this.aviso(mensajeError(e));
    }
  }

  // ── Mapeo ──

  abrirMapeo(a: Archivo): void {
    const l = this.lote();
    if (!l) return;
    this.api.migArchivo(l.id, a.id).subscribe({
      next: x => {
        const arch = x as Archivo;
        this.archivo.set(arch);
        const ent = this.entidad(arch.entidad);
        const m: Record<string, number | null> = {};
        for (const c of ent?.campos ?? []) m[c.campo] = arch.mapeo?.[c.campo] ?? null;
        this.mapeoEdit.set(m);
        this.modal.set('mapeo');
      },
      error: e => this.aviso(mensajeError(e)),
    });
  }

  asignar(campo: string, valor: string): void {
    const v = valor === '' ? null : Number(valor);
    this.mapeoEdit.update(m => {
      const n = { ...m };
      // Una columna solo alimenta un campo: si ya estaba asignada, se libera.
      if (v !== null) for (const k of Object.keys(n)) if (n[k] === v) n[k] = null;
      n[campo] = v;
      return n;
    });
  }

  campoDeColumna(i: number): string | null {
    const m = this.mapeoEdit();
    const k = Object.keys(m).find(x => m[x] === i);
    return k ? (this.entidad(this.archivo()?.entidad ?? '')?.campos.find(c => c.campo === k)?.nombre ?? k) : null;
  }

  faltanObligatorios(): string[] {
    const ent = this.entidad(this.archivo()?.entidad ?? '');
    const m = this.mapeoEdit();
    return (ent?.campos ?? []).filter(c => c.obligatorio && (m[c.campo] === null || m[c.campo] === undefined)).map(c => c.nombre);
  }

  /** Solo llena el formulario: el mapeo no cambia hasta que la persona lo guarda. Las columnas que ya asignó no se tocan. */
  proponerConIa(a: Archivo): void {
    const lote = this.loteId();
    if (!lote) return;
    this.proponiendo.set(true);
    this.notaIa.set(null);
    this.api.post<{ propuesta: { campo: string; columna: number; origen: string }[]; nota: string }>(`/ia/mapeo/${lote}/${a.id}`, {}).subscribe({
      next: r => {
        this.proponiendo.set(false);
        this.mapeoEdit.update(m => {
          const n = { ...m };
          for (const p of r.propuesta) if (n[p.campo] === null || n[p.campo] === undefined) n[p.campo] = p.columna;
          return n;
        });
        this.notaIa.set(r.nota);
      },
      error: e => { this.proponiendo.set(false); this.notaIa.set(mensajeError(e)); },
    });
  }

  guardarMapeo(validar: boolean): void {
    const l = this.lote(), a = this.archivo();
    if (!l || !a) return;
    const limpio: Record<string, number> = {};
    for (const [k, v] of Object.entries(this.mapeoEdit())) if (v !== null && v !== undefined) limpio[k] = v;
    this.trabajando.set('mapeo');
    this.api.migMapear(l.id, a.id, limpio).subscribe({
      next: () => {
        this.trabajando.set(null);
        this.modal.set(null);
        if (validar) this.validar();
        else this.cargarLote(l.id);
      },
      error: e => { this.trabajando.set(null); this.aviso(mensajeError(e)); },
    });
  }

  // ── Filas ──

  abrirFilas(a: Archivo, filtro = 'PROBLEMAS'): void {
    this.archivo.set(a);
    this.filtroFila.set(a.errores + a.advertencias > 0 ? filtro : '');
    this.textoFila.set('');
    this.paginaFila.set(0);
    this.filaAbierta.set(null);
    this.modal.set('filas');
    this.cargarFilas();
  }

  cargarFilas(): void {
    const l = this.lote(), a = this.archivo();
    if (!l || !a) return;
    this.api.migFilas(l.id, a.id, { estado: this.filtroFila() || null, q: this.textoFila() || null, pagina: this.paginaFila(), tamano: this.tamanoFila }).subscribe({
      next: r => {
        this.filas.set(r['filas'] as Fila[]);
        this.filasTotal.set(Number(r['total']));
        this.filasPorEstado.set(r['por_estado'] ?? []);
      },
      error: e => this.aviso(mensajeError(e)),
    });
  }

  filtrar(estado: string): void {
    this.filtroFila.set(estado);
    this.paginaFila.set(0);
    this.cargarFilas();
  }

  pagina(delta: number): void {
    const p = Math.min(Math.max(0, this.paginaFila() + delta), this.paginas() - 1);
    if (p === this.paginaFila()) return;
    this.paginaFila.set(p);
    this.cargarFilas();
  }

  conteoEstado(estado: string): number {
    const pe = this.filasPorEstado();
    if (estado === '') return pe.reduce((a, x) => a + Number(x.n), 0);
    if (estado === 'PROBLEMAS') return pe.filter(x => x.estado === 'ERROR' || x.estado === 'ADVERTENCIA').reduce((a, x) => a + Number(x.n), 0);
    return Number(pe.find(x => x.estado === estado)?.n ?? 0);
  }

  mensajeDeColumna(f: Fila, i: number): Mensaje | null {
    const a = this.archivo();
    if (!a || !f.mensajes) return null;
    const campo = Object.keys(a.mapeo ?? {}).find(k => a.mapeo[k] === i);
    if (!campo) return null;
    return f.mensajes.find(m => m.campo === campo && m.nivel === 'ERROR') ?? f.mensajes.find(m => m.campo === campo) ?? null;
  }

  plataLista(p: Record<string, any> | null): { k: string; v: string }[] {
    if (!p) return [];
    return Object.entries(p).filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => ({ k: k.replace(/_/g, ' '), v: String(v) }));
  }

  abrirOro(f: Fila): void {
    if (!f.oro_id) return;
    if (f.oro_tipo === 'COMPROBANTE') this.panel.abrir({ tipo: 'comprobante', id: f.oro_id });
    else if (f.oro_tipo === 'TERCERO') this.panel.abrir({ tipo: 'tercero', id: f.oro_id });
    else if (f.oro_tipo === 'CUENTA' && f.plata?.['codigo']) this.panel.abrir({ tipo: 'cuenta', codigo: String(f.plata['codigo']) });
  }

  // ── Ciclo del lote ──

  validar(): void { this.accion('validar', id => this.api.migValidar(id), l => {
    if (l['estado'] === 'CON_ERRORES') this.aviso('El lote tiene errores: revise las filas marcadas en rojo y corrija el archivo o el mapeo.', 'warning');
  }); }

  simular(): void { this.accion('simular', id => this.api.migSimular(id), l => {
    const s = l['simulacion'];
    if (s && !s['ok']) this.aviso(`La simulación no pasó: ${s['error']}`, 'error');
  }); }

  async ejecutar(): Promise<void> {
    const l = this.lote();
    if (!l) return;
    const r = await Swal.fire({
      icon: 'warning', title: 'Ejecutar la migración',
      html: `Se crearán en <b>${this.ctx.empresa()?.nombre_corto ?? 'la empresa'}</b> las cuentas, terceros y comprobantes que mostró la simulación.<br>`
        + 'Es todo o nada. Después solo se deshace con <b>Revertir</b> (reversión contable, nada se borra).',
      showCancelButton: true, confirmButtonText: 'Ejecutar', cancelButtonText: 'Cancelar', confirmButtonColor: '#2B59F0',
    });
    if (r.isConfirmed) this.accion('ejecutar', id => this.api.migEjecutar(id));
  }

  aprobar(): void { this.accion('aprobar', id => this.api.migAprobar(id), () => this.aviso('Lote aprobado. Los datos migrados quedan como definitivos.', 'success')); }

  reconciliar(): void { this.accion('conciliar', id => this.api.migConciliar(id)); }

  async justificar(c: Control): Promise<void> {
    const l = this.lote();
    if (!l || !c.id) return;
    const r = await Swal.fire({
      title: 'Justificar diferencia', input: 'textarea', inputLabel: c.nombre,
      inputPlaceholder: 'Explique por qué la diferencia es aceptable (queda en la bitácora del lote)…', showCancelButton: true,
      confirmButtonText: 'Justificar', cancelButtonText: 'Cancelar',
      inputValidator: v => (!v || v.trim().length < 15) ? 'Mínimo 15 caracteres' : null,
    });
    if (r.isConfirmed && r.value) this.accion('justificar', id => this.api.migJustificar(id, c.id!, r.value));
  }

  async revertir(): Promise<void> {
    const r = await Swal.fire({
      icon: 'warning', title: 'Revertir la migración', input: 'textarea', inputLabel: 'Motivo',
      html: 'Cada comprobante del lote se <b>reversa</b> (nada se borra) y lo que el lote creó y nadie más usa queda <b>inactivo</b>.',
      showCancelButton: true, confirmButtonText: 'Revertir', cancelButtonText: 'Cancelar', confirmButtonColor: '#DC2626',
      inputValidator: v => (!v || v.trim().length < 10) ? 'Mínimo 10 caracteres' : null,
    });
    if (r.isConfirmed && r.value) this.accion('revertir', id => this.api.migRevertir(id, r.value));
  }

  async descartar(): Promise<void> {
    const r = await Swal.fire({ icon: 'question', title: '¿Descartar este lote?', text: 'No se habrá migrado nada; el lote queda en el historial.',
      showCancelButton: true, confirmButtonText: 'Descartar', cancelButtonText: 'Cancelar' });
    if (r.isConfirmed) this.accion('descartar', id => this.api.migDescartar(id));
  }

  private accion(nombre: string, fn: (id: string) => ReturnType<FincoreApi['migLote']>, despues?: (l: Record<string, any>) => void): void {
    const l = this.lote();
    if (!l || this.trabajando()) return;
    this.trabajando.set(nombre);
    fn(l.id).subscribe({
      next: x => {
        this.trabajando.set(null);
        this.poner(x);
        if (['ejecutar', 'revertir'].includes(nombre)) this.ctx.avisarCambios();
        despues?.(x);
      },
      error: e => { this.trabajando.set(null); this.aviso(mensajeError(e)); },
    });
  }

  // ── Conciliación ──

  alternar(codigo: string): void {
    this.abiertos.update(s => {
      const n = new Set(s);
      if (n.has(codigo)) n.delete(codigo); else n.add(codigo);
      return n;
    });
  }

  filasDetalle(c: Control): { titulo: string; columnas: string[]; filas: Record<string, any>[] } | null {
    const d = c.detalle;
    if (!d) return null;
    if (Array.isArray(d['cuentas'])) return { titulo: 'Cuentas con diferencia', columnas: Object.keys(d['cuentas'][0] ?? {}), filas: d['cuentas'] };
    if (Array.isArray(d['documentos_sin_detalle'])) return { titulo: 'Documentos que no detallan el saldo', columnas: ['tercero', 'documento', 'saldo'], filas: d['documentos_sin_detalle'] };
    return null;
  }

  esMonto(col: string): boolean {
    return ['archivo', 'libro', 'diferencia', 'saldo', 'subcuentas'].includes(col);
  }

  abrirComprobante(id: string): void {
    this.panel.abrir({ tipo: 'comprobante', id });
  }

  abrirCuenta(codigo: string): void {
    this.panel.abrir({ tipo: 'cuenta', codigo });
  }

  // ── Datos sintéticos ──

  async generarSinteticos(): Promise<void> {
    const r = await Swal.fire({ icon: 'question', title: 'Generar datos sintéticos',
      html: `Se crean ${this.sMeses()} meses de movimientos de ejemplo en <b>${this.ctx.empresa()?.nombre_corto}</b> (empresa de PRUEBAS). Nunca toca una empresa real.`,
      showCancelButton: true, confirmButtonText: 'Generar', cancelButtonText: 'Cancelar' });
    if (!r.isConfirmed) return;
    this.api.generarSinteticos(this.sMeses(), undefined, this.sSemilla() ?? undefined).subscribe({
      next: t => this.seguirTrabajo(t.trabajo_id),
      error: e => this.aviso(mensajeError(e)),
    });
  }

  private cargarEscenarios(sandbox: boolean): void {
    this.peticionEscenarios?.unsubscribe();
    this.escenarios.set([]);
    this.errorEscenarios.set(null);
    this.escCodigo.set('');
    if (!sandbox) return;
    this.peticionEscenarios = this.api.get<unknown>('/sintetico/escenarios').subscribe({
      next: r => {
        const lista = (Array.isArray(r) ? r : (r as { escenarios?: unknown[] } | null)?.escenarios ?? []) as (string | EscenarioSintetico)[];
        const escenarios = lista.map(x => (typeof x === 'string' ? { codigo: x } : x)).filter(x => !!x?.codigo);
        this.escenarios.set(escenarios);
        this.escCodigo.set(escenarios[0]?.codigo ?? '');
      },
      error: e => this.errorEscenarios.set(mensajeError(e, 'Los escenarios no están disponibles')),
    });
  }

  async generarEscenario(): Promise<void> {
    const esc = this.escenarioElegido();
    if (!esc || this.escLanzando()) return;
    const r = await Swal.fire({ icon: 'question', title: 'Generar escenario',
      text: `Se genera «${esc.nombre || esc.codigo}» en ${this.ctx.empresa()?.nombre_corto} (empresa de PRUEBAS). Nunca toca una empresa real.`,
      showCancelButton: true, confirmButtonText: 'Generar', cancelButtonText: 'Cancelar' });
    if (!r.isConfirmed) return;
    this.escLanzando.set(true);
    this.api.post<{ trabajo_id: string }>(`/sintetico/escenarios/${encodeURIComponent(esc.codigo)}/generar`,
      { semilla: this.escSemilla(), meses: this.escMeses(), hasta: this.escHasta() || null }).subscribe({
      next: t => { this.escLanzando.set(false); this.seguirTrabajo(t.trabajo_id); },
      error: e => { this.escLanzando.set(false); this.aviso(mensajeError(e)); },
    });
  }

  /** Un número opcional del formulario: vacío es null, para que decida el servidor. */
  numeroOpcional(v: unknown): number | null {
    return v === '' || v === null || v === undefined ? null : +v;
  }

  private seguirTrabajo(id: string): void {
    this.api.trabajo(id).subscribe({
      next: t => {
        this.trabajo.set(t);
        if (t['estado'] === 'EN_CURSO') setTimeout(() => this.seguirTrabajo(id), 1500);
        else if (t['estado'] === 'TERMINADO') this.ctx.avisarCambios();
      },
      error: e => this.aviso(mensajeError(e)),
    });
  }

  avance(t: Record<string, any>): number {
    const tot = Number(t['total'] ?? 0);
    return tot ? Math.round((Number(t['avance'] ?? 0) / tot) * 100) : 0;
  }

  // ── Apoyos ──

  entidad(codigo: string): Entidad | undefined {
    return this.plantillas()?.entidades.find(e => e.codigo === codigo);
  }

  omitidas(a: Archivo): number {
    return Math.max(0, a.filas - a.validas - a.errores - a.existentes);
  }

  pct(a: Archivo, n: number): number {
    return a.filas ? (n / a.filas) * 100 : 0;
  }

  num(v: unknown): number {
    return Number(v ?? 0);
  }

  private aviso(texto: string, icono: 'error' | 'warning' | 'success' = 'error'): void {
    Swal.fire({ icon: icono, text: texto, confirmButtonText: 'Entendido' });
  }
}
