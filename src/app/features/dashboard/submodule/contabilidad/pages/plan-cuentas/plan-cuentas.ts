import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription, firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { Cuenta } from '../../core/fincore.models';
import { normalizar } from '../balance/exportar-excel';
import { CierreApi, MOTIVO_SOLO_LECTURA, errorConCodigo, soloLecturaEmpresa } from '../../core/cierre-api.service';

/** Nodo del árbol del plan (jerarquía por padre_codigo o, si falta, por el prefijo existente más largo). */
interface Nodo { c: Cuenta; hijos: Nodo[]; profundidad: number; ancestros: string[]; }

interface FilaPlan { nodo: Nodo; expandido: boolean; coincide: boolean; ruta: string; }

type Corriente = '' | 'si' | 'no';

interface FormCuenta {
  modo: 'crear' | 'editar';
  codigo: string;
  nombre: string;
  naturaleza: 'DEBITO' | 'CREDITO';
  clase: string;
  movimiento: boolean;
  exige_tercero: boolean;
  exige_cc: boolean;
  exige_documento: boolean;
  exige_base: boolean;
  dimensiones: string[];
  corriente: Corriente;
  puc_codigo: string;
  rubro_niif: string;
  renglon2516: string;
  concepto_exogena: string;
  impuesto_codigo: string;
  /** Código del padre con que se abrió «Agregar subcuenta» (el código arranca con él). */
  prefijo: string;
  /** El usuario cambió a mano la clase / naturaleza (deja de heredarse del padre). */
  claseTocada: boolean;
  naturalezaTocada: boolean;
}

export const CLASES: { valor: string; etiqueta: string }[] = [
  { valor: 'ACTIVO', etiqueta: 'Activo' }, { valor: 'PASIVO', etiqueta: 'Pasivo' }, { valor: 'PATRIMONIO', etiqueta: 'Patrimonio' },
  { valor: 'INGRESO', etiqueta: 'Ingreso' }, { valor: 'GASTO', etiqueta: 'Gasto' }, { valor: 'COSTO', etiqueta: 'Costo de ventas' },
  { valor: 'COSTO_PRODUCCION', etiqueta: 'Costo de producción' }, { valor: 'ORDEN_DEUDORA', etiqueta: 'Orden deudora' },
  { valor: 'ORDEN_ACREEDORA', etiqueta: 'Orden acreedora' },
];

/**
 * Plan de cuentas [CON-*]: árbol expandible clase → grupo → cuenta → subcuenta → auxiliar, con
 * búsqueda que abre las ramas donde hay coincidencias, filtros y las exigencias de cada cuenta.
 * Crear/editar en una ficha al lado del árbol, mostrando el padre calculado mientras se escribe el código.
 */
@Component({
  selector: 'app-fin-plan-cuentas',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  templateUrl: './plan-cuentas.html',
  styleUrls: ['../../styles/fin-comun.css', './plan-cuentas.css'],
})
export class PlanCuentas {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private destroyRef = inject(DestroyRef);

  readonly clases = CLASES;

  readonly cuentas = signal<Cuenta[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  private peticion?: Subscription;

  private qp = this.route.snapshot.queryParamMap;
  readonly texto = signal(this.qp.get('q') ?? '');
  readonly soloMovimiento = signal(false);
  readonly verInactivas = signal(false);
  readonly clase = signal('');
  readonly expandidos = signal<ReadonlySet<string>>(new Set());
  /** Ramas que el usuario cerró aunque la búsqueda las abriría. */
  readonly cerrados = signal<ReadonlySet<string>>(new Set());
  readonly seleccion = signal<string | null>(this.qp.get('codigo'));

  readonly form = signal<FormCuenta | null>(null);
  readonly guardando = signal(false);
  readonly formError = signal<string | null>(null);
  readonly dimensiones = signal<{ codigo: string; nombre: string }[]>([]);
  private dimsCargadas = false;

  private buscador = viewChild<ElementRef<HTMLInputElement>>('buscador');
  private campoCodigo = viewChild<ElementRef<HTMLInputElement>>('campoCodigo');
  private campoNombre = viewChild<ElementRef<HTMLInputElement>>('campoNombre');

  readonly mapa = computed(() => new Map(this.cuentas().map(c => [c.codigo, c])));

  /** Árbol completo (se recalcula solo cuando cambia el plan). */
  readonly arbol = computed(() => {
    const mapa = this.mapa();
    const nodos = new Map<string, Nodo>();
    for (const c of this.cuentas()) nodos.set(c.codigo, { c, hijos: [], profundidad: 0, ancestros: [] });
    const raices: Nodo[] = [];
    for (const n of nodos.values()) {
      const p = padreDe(n.c, mapa);
      const padre = p ? nodos.get(p) : undefined;
      if (padre) padre.hijos.push(n); else raices.push(n);
    }
    const ordenar = (ls: Nodo[], prof: number, anc: string[]) => {
      ls.sort((a, b) => (a.c.codigo < b.c.codigo ? -1 : a.c.codigo > b.c.codigo ? 1 : 0));
      for (const n of ls) { n.profundidad = prof; n.ancestros = anc; ordenar(n.hijos, prof + 1, [...anc, n.c.codigo]); }
    };
    ordenar(raices, 0, []);
    return { raices, nodos };
  });

  readonly buscando = computed(() => normalizar(this.texto()).length > 0);

  /** Filas visibles según búsqueda, filtros y ramas abiertas. */
  readonly filas = computed<FilaPlan[]>(() => {
    const { raices, nodos } = this.arbol();
    const q = normalizar(this.texto());
    const porCodigo = /^\d+$/.test(q);
    const inactivas = this.verInactivas(), clase = this.clase(), exp = this.expandidos(), cerr = this.cerrados();
    const pasa = (c: Cuenta) => (inactivas || c.activa) && (!clase || c.clase === clase);
    const coincide = (c: Cuenta) => !q || (porCodigo
      ? c.codigo.startsWith(q)
      : normalizar(`${c.codigo} ${c.nombre} ${c.puc_codigo ?? ''} ${c.rubro_niif ?? ''}`).includes(q));
    const ruta = (n: Nodo) => n.ancestros.map(a => nodos.get(a)?.c.nombre ?? a).join(' › ');

    // Modo lista: solo cuentas de movimiento, con su ruta.
    if (this.soloMovimiento()) {
      const out: FilaPlan[] = [];
      for (const n of nodos.values()) {
        if (n.c.movimiento && pasa(n.c) && coincide(n.c)) out.push({ nodo: n, expandido: false, coincide: !!q, ruta: ruta(n) });
      }
      return out.sort((a, b) => (a.nodo.c.codigo < b.nodo.c.codigo ? -1 : 1));
    }

    // Modo árbol. Con búsqueda: se ven las ramas con coincidencias y se abren sus ancestros.
    const memo = new Map<string, boolean>();
    const rama = (n: Nodo): boolean => {
      const k = n.c.codigo;
      const m = memo.get(k);
      if (m !== undefined) return m;
      const r = pasa(n.c) && (coincide(n.c) || n.hijos.some(rama));
      memo.set(k, r);
      return r;
    };
    const out: FilaPlan[] = [];
    const visitar = (n: Nodo, padreCoincide: boolean) => {
      if (!pasa(n.c)) return;
      const propia = !!q && coincide(n.c);
      if (q && !padreCoincide && !rama(n)) return;
      // La búsqueda abre las ramas con coincidencias debajo (por código, la cuenta encontrada queda cerrada).
      const auto = !!q && !(porCodigo && propia) && n.hijos.some(rama);
      const expandido = !!n.hijos.length && !cerr.has(n.c.codigo) && (exp.has(n.c.codigo) || auto);
      out.push({ nodo: n, expandido, coincide: propia, ruta: '' });
      if (expandido) for (const h of n.hijos) visitar(h, padreCoincide || propia);
    };
    for (const r of raices) visitar(r, false);
    return out;
  });

  readonly resumen = computed(() => {
    const cs = this.cuentas();
    return { total: cs.length, movimiento: cs.filter(c => c.movimiento).length, inactivas: cs.filter(c => !c.activa).length };
  });

  // ── Ficha (crear / editar) ────────────────────────────────────────────────
  readonly codigoForm = computed(() => normalizarCodigo(this.form()?.codigo ?? ''));

  /** Padre calculado: la cuenta existente de código más largo que sea prefijo propio (como el servidor). */
  readonly padreCalculado = computed<Cuenta | null>(() => {
    const f = this.form();
    const cod = this.codigoForm();
    if (!f || !cod) return null;
    const m = this.mapa();
    for (let l = cod.length - 1; l >= 1; l--) {
      const c = m.get(cod.slice(0, l));
      if (c) return c;
    }
    return null;
  });

  readonly duplicada = computed(() => this.form()?.modo === 'crear' && !!this.codigoForm() && this.mapa().has(this.codigoForm()));
  /** Recién abierta desde «Agregar subcuenta»: el código aún es el del padre (falta completarlo). */
  readonly soloPrefijo = computed(() => {
    const f = this.form();
    return !!f && f.modo === 'crear' && !!f.prefijo && this.codigoForm() === f.prefijo;
  });
  readonly nivelForm = computed(() => {
    const p = this.padreCalculado();
    return p ? p.nivel + 1 : 1;
  });
  /** En edición: la cuenta tiene subcuentas (entonces debe seguir siendo de agrupación). */
  readonly tieneHijos = computed(() => {
    const f = this.form();
    return !!f && f.modo === 'editar' && (this.arbol().nodos.get(f.codigo)?.hijos.length ?? 0) > 0;
  });
  readonly formValido = computed(() => {
    const f = this.form();
    return !!f && !!this.codigoForm() && !!f.nombre.trim() && !this.duplicada();
  });

  private cierreApi = inject(CierreApi);
  readonly soloLectura = soloLecturaEmpresa();
  readonly motivoSoloLectura = MOTIVO_SOLO_LECTURA;

  constructor() {
    // Recarga al cambiar de empresa.
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => { if (empresa) this.cargar(); });
    });
    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());
  }

  cargar(revelar?: string): void {
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.peticion = this.api.cuentas().subscribe({
      next: cs => {
        const primera = !this.cuentas().length;
        this.cuentas.set(cs);
        this.cargando.set(false);
        if (primera) {
          // De entrada se ven las clases abiertas (con sus grupos).
          this.expandidos.set(new Set(this.arbol().raices.map(r => r.c.codigo)));
        }
        const objetivo = revelar ?? (primera ? this.seleccion() : null);
        if (objetivo) this.revelar(objetivo);
      },
      error: e => { this.error.set(e?.error?.message ?? 'No se pudo cargar el plan de cuentas'); this.cargando.set(false); },
    });
  }

  // ── Árbol ─────────────────────────────────────────────────────────────────

  alternar(n: Nodo, ev?: Event): void {
    ev?.stopPropagation();
    if (!n.hijos.length) return;
    const k = n.c.codigo;
    const abierto = this.filas().find(f => f.nodo === n)?.expandido ?? false;
    this.expandidos.update(s => { const x = new Set(s); if (abierto) x.delete(k); else x.add(k); return x; });
    this.cerrados.update(s => { const x = new Set(s); if (abierto) x.add(k); else x.delete(k); return x; });
  }

  buscar(v: string): void {
    this.texto.set(v);
    this.cerrados.set(new Set());
  }

  expandirNivel(profundidad: number): void {
    const set = new Set<string>();
    for (const n of this.arbol().nodos.values()) if (n.profundidad < profundidad && n.hijos.length) set.add(n.c.codigo);
    this.expandidos.set(set);
    this.cerrados.set(new Set());
  }

  plegarTodo(): void {
    this.expandidos.set(new Set());
    this.cerrados.set(new Set(this.buscando() ? [...this.arbol().nodos.keys()] : []));
  }

  /** Abre los ancestros de una cuenta, la selecciona y la trae a la vista. */
  revelar(codigo: string): void {
    const n = this.arbol().nodos.get(codigo);
    if (!n) return;
    this.expandidos.update(s => new Set([...s, ...n.ancestros]));
    this.cerrados.update(s => new Set([...s].filter(k => !n.ancestros.includes(k))));
    this.seleccion.set(codigo);
    setTimeout(() => document.getElementById(`pc-${codigo}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60);
  }

  abrir(c: Cuenta): void {
    this.seleccion.set(c.codigo);
    this.panel.abrir({ tipo: 'cuenta', codigo: c.codigo, titulo: `${c.codigo} ${c.nombre}` });
  }

  teclaFila(ev: KeyboardEvent, f: FilaPlan): void {
    if (ev.key === 'Enter') { ev.preventDefault(); this.abrir(f.nodo.c); }
    else if (ev.key === 'ArrowRight' && f.nodo.hijos.length && !f.expandido) { ev.preventDefault(); this.alternar(f.nodo); }
    else if (ev.key === 'ArrowLeft' && f.expandido) { ev.preventDefault(); this.alternar(f.nodo); }
  }

  @HostListener('document:keydown', ['$event'])
  atajos(ev: KeyboardEvent): void {
    const t = ev.target as HTMLElement | null;
    const escribiendo = !!t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    if (ev.key === '/' && !escribiendo) {
      ev.preventDefault();
      this.buscador()?.nativeElement.focus();
    } else if (this.form() && (ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
      ev.preventDefault();
      this.guardar();
    }
  }

  // ── Ficha ────────────────────────────────────────────────────────────────

  /** Alta de una dimensión libre de la empresa (máximo 10; se exige por cuenta en su ficha). */
  async nuevaDimension(): Promise<void> {
    if (this.soloLectura()) return;
    await Swal.fire({
      titleText: 'Nueva dimensión libre',
      html: `<p style="margin:0 0 12px;font-size:13.5px;text-align:left">Queda disponible para exigirla por cuenta y registrar valores en los comprobantes. Máximo 10 por empresa.</p>
        <label for="fin-dl-codigo" style="display:block;text-align:left;font-weight:700;font-size:12px;margin:0 0 4px">Código (letras, números o guion bajo)</label>
        <input id="fin-dl-codigo" class="swal2-input" maxlength="20" style="margin:0 0 12px;width:100%;box-sizing:border-box">
        <label for="fin-dl-nombre" style="display:block;text-align:left;font-weight:700;font-size:12px;margin:0 0 4px">Nombre</label>
        <input id="fin-dl-nombre" class="swal2-input" style="margin:0 0 12px;width:100%;box-sizing:border-box">
        <label for="fin-dl-orden" style="display:block;text-align:left;font-weight:700;font-size:12px;margin:0 0 4px">Orden (opcional)</label>
        <input id="fin-dl-orden" type="number" min="0" class="swal2-input" style="margin:0;width:100%;box-sizing:border-box">`,
      focusConfirm: false, showCancelButton: true, confirmButtonText: 'Crear', cancelButtonText: 'Cancelar', showLoaderOnConfirm: true,
      preConfirm: async () => {
        const pop = Swal.getPopup();
        const leer = (id: string) => (pop?.querySelector(id) as HTMLInputElement | null)?.value.trim() ?? '';
        const orden = leer('#fin-dl-orden');
        try {
          return await firstValueFrom(this.cierreApi.crearDimensionLibre({ codigo: leer('#fin-dl-codigo'), nombre: leer('#fin-dl-nombre'), orden: orden ? Number(orden) : null }));
        } catch (e) {
          Swal.showValidationMessage(errorConCodigo(e, 'No se pudo crear la dimensión'));
          return false;
        }
      },
    }).then(r => {
      if (!r.isConfirmed) return;
      this.cargarDimensiones();
      void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2400, showConfirmButton: false, titleText: 'Dimensión creada' });
    });
  }

  nueva(padre?: Cuenta, ev?: Event): void {
    ev?.stopPropagation();
    this.cargarDimensiones();
    const base = padre ? `${padre.codigo}` : '';
    const clase = padre?.clase ?? 'ACTIVO';
    this.form.set({
      modo: 'crear', codigo: base, nombre: '', clase, naturaleza: padre?.naturaleza ?? naturalezaDe(clase), movimiento: true,
      exige_tercero: padre?.exige_tercero ?? false, exige_cc: padre?.exige_cc ?? false, exige_documento: padre?.exige_documento ?? false,
      exige_base: padre?.exige_base ?? false, dimensiones: listaDims(padre?.dimensiones_obligatorias ?? null),
      corriente: padre?.corriente === true ? 'si' : padre?.corriente === false ? 'no' : '',
      puc_codigo: '', rubro_niif: padre?.rubro_niif ?? '', renglon2516: '', concepto_exogena: '', impuesto_codigo: '',
      prefijo: base, claseTocada: false, naturalezaTocada: false,
    });
    this.formError.set(null);
    setTimeout(() => {
      const el = this.campoCodigo()?.nativeElement;
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    }, 30);
  }

  editar(c: Cuenta, ev?: Event): void {
    ev?.stopPropagation();
    this.cargarDimensiones();
    this.seleccion.set(c.codigo);
    this.form.set({
      modo: 'editar', codigo: c.codigo, nombre: c.nombre, clase: c.clase, naturaleza: c.naturaleza, movimiento: c.movimiento,
      exige_tercero: c.exige_tercero, exige_cc: c.exige_cc, exige_documento: c.exige_documento, exige_base: c.exige_base,
      dimensiones: listaDims(c.dimensiones_obligatorias), corriente: c.corriente === true ? 'si' : c.corriente === false ? 'no' : '',
      puc_codigo: c.puc_codigo ?? '', rubro_niif: c.rubro_niif ?? '', renglon2516: c.renglon2516 ?? '',
      concepto_exogena: c.concepto_exogena ?? '', impuesto_codigo: c.impuesto_codigo ?? '',
      prefijo: '', claseTocada: true, naturalezaTocada: true,
    });
    this.formError.set(null);
    setTimeout(() => this.campoNombre()?.nativeElement.focus(), 30);
  }

  cerrarFicha(): void {
    this.form.set(null);
    this.formError.set(null);
  }

  poner<K extends keyof FormCuenta>(k: K, v: FormCuenta[K]): void {
    this.form.update(f => (f ? { ...f, [k]: v } : f));
  }

  /** Al escribir el código se hereda del padre calculado la clase y la naturaleza (si no se tocaron). */
  cambiarCodigo(v: string): void {
    this.poner('codigo', v);
    const f = this.form();
    if (!f || f.modo !== 'crear') return;
    const p = this.padreCalculado();
    const cod = this.codigoForm();
    const clase = f.claseTocada ? f.clase : p?.clase ?? claseDe(cod);
    const naturaleza = f.naturalezaTocada ? f.naturaleza : p?.naturaleza ?? naturalezaDe(clase);
    this.form.update(x => (x ? { ...x, clase, naturaleza } : x));
  }

  cambiarClase(v: string): void {
    const f = this.form();
    if (!f) return;
    this.form.set({ ...f, clase: v, claseTocada: true, naturaleza: f.naturalezaTocada ? f.naturaleza : naturalezaDe(v) });
  }

  cambiarNaturaleza(v: string): void {
    this.form.update(f => (f ? { ...f, naturaleza: v === 'CREDITO' ? 'CREDITO' : 'DEBITO', naturalezaTocada: true } : f));
  }

  alternarDim(codigo: string): void {
    this.form.update(f => {
      if (!f) return f;
      const ds = f.dimensiones.includes(codigo) ? f.dimensiones.filter(d => d !== codigo) : [...f.dimensiones, codigo];
      return { ...f, dimensiones: ds };
    });
  }

  private cargarDimensiones(): void {
    if (this.dimsCargadas) return;
    this.dimsCargadas = true;
    this.api.dimensiones().subscribe({
      next: d => this.dimensiones.set((d.dimensiones ?? []).filter(x => x.activa !== false && x.codigo !== 'CC').map(x => ({ codigo: x.codigo, nombre: x.nombre }))),
      error: () => { this.dimsCargadas = false; },
    });
  }

  guardar(): void {
    const f = this.form();
    if (!f || this.guardando()) return;
    if (!this.formValido()) {
      this.formError.set(this.soloPrefijo() ? `Complete el código de la subcuenta de ${this.codigoForm()}.`
        : this.duplicada() ? `Ya existe la cuenta ${this.codigoForm()}.` : 'Indique el código y el nombre de la cuenta.');
      return;
    }
    const txt = (v: string) => (v.trim() ? v.trim() : null);
    const codigo = this.codigoForm();
    const cuerpo: Record<string, unknown> = {
      codigo, nombre: f.nombre.trim(),
      // Al crear sin tocarlas, el servidor hereda clase y naturaleza del padre (misma regla que se muestra aquí).
      clase: f.modo === 'crear' && !f.claseTocada ? null : f.clase,
      naturaleza: f.modo === 'crear' && !f.naturalezaTocada ? null : f.naturaleza,
      movimiento: f.movimiento,
      exige_tercero: f.exige_tercero, exige_cc: f.exige_cc, exige_documento: f.exige_documento, exige_base: f.exige_base,
      dimensiones_obligatorias: f.dimensiones.length ? f.dimensiones.join(',') : null,
      corriente: f.corriente === '' ? null : f.corriente === 'si',
      puc_codigo: txt(f.puc_codigo), rubro_niif: txt(f.rubro_niif), renglon2516: txt(f.renglon2516),
      concepto_exogena: txt(f.concepto_exogena), impuesto_codigo: txt(f.impuesto_codigo),
    };
    this.guardando.set(true);
    this.formError.set(null);
    const peticion = f.modo === 'crear' ? this.api.crearCuenta(cuerpo) : this.api.actualizarCuenta(f.codigo, cuerpo);
    peticion.subscribe({
      next: c => {
        this.guardando.set(false);
        this.form.set(null);
        void Swal.fire({ icon: 'success', title: f.modo === 'crear' ? `Cuenta ${c.codigo} creada` : `Cuenta ${c.codigo} actualizada`, timer: 1500, showConfirmButton: false });
        this.cargar(c.codigo);
      },
      error: e => { this.guardando.set(false); this.formError.set(e?.error?.message ?? 'No se pudo guardar la cuenta'); },
    });
  }

  async alternarActiva(c: Cuenta, ev?: Event): Promise<void> {
    ev?.stopPropagation();
    if (c.activa) {
      const r = await Swal.fire({
        icon: 'warning', title: `Inactivar ${c.codigo}`,
        html: `<b>${escapar(c.nombre)}</b> dejará de aceptar movimientos nuevos. Sus saldos y su histórico se conservan y puede reactivarla cuando quiera.`,
        showCancelButton: true, confirmButtonText: 'Inactivar', cancelButtonText: 'Cancelar',
      });
      if (!r.isConfirmed) return;
    }
    this.api.activarCuenta(c.codigo, !c.activa).subscribe({
      next: () => {
        this.cuentas.update(cs => cs.map(x => (x.codigo === c.codigo ? { ...x, activa: !c.activa } : x)));
        void Swal.fire({ icon: 'success', title: c.activa ? `${c.codigo} inactivada` : `${c.codigo} activada`, timer: 1200, showConfirmButton: false });
      },
      error: e => void Swal.fire({ icon: 'error', title: 'No se pudo cambiar el estado', text: e?.error?.message ?? '' }),
    });
  }

  // ── Presentación ─────────────────────────────────────────────────────────

  etiquetaClase(v: string): string {
    return CLASES.find(c => c.valor === v)?.etiqueta ?? v;
  }

  nivelTexto(n: number): string {
    return ['Clase', 'Grupo', 'Cuenta', 'Subcuenta', 'Auxiliar'][n - 1] ?? `Nivel ${n}`;
  }

  dims(c: Cuenta): string[] {
    return listaDims(c.dimensiones_obligatorias);
  }
}

function padreDe(c: Cuenta, mapa: Map<string, Cuenta>): string | null {
  if (c.padre_codigo && mapa.has(c.padre_codigo) && c.padre_codigo !== c.codigo) return c.padre_codigo;
  for (let l = c.codigo.length - 1; l >= 1; l--) {
    const p = c.codigo.slice(0, l);
    if (mapa.has(p)) return p;
  }
  return null;
}

function normalizarCodigo(v: string): string {
  return (v ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
}

function listaDims(v: string | null): string[] {
  return (v ?? '').split(',').map(d => d.trim()).filter(Boolean);
}

/** Clase por el primer dígito del PUC (Decreto 2650 de 1993), igual que el servidor. */
function claseDe(codigo: string): string {
  switch (codigo.charAt(0)) {
    case '2': return 'PASIVO';
    case '3': return 'PATRIMONIO';
    case '4': return 'INGRESO';
    case '5': return 'GASTO';
    case '6': return 'COSTO';
    case '7': return 'COSTO_PRODUCCION';
    case '8': return 'ORDEN_DEUDORA';
    case '9': return 'ORDEN_ACREEDORA';
    default: return 'ACTIVO';
  }
}

function naturalezaDe(clase: string): 'DEBITO' | 'CREDITO' {
  return ['PASIVO', 'PATRIMONIO', 'INGRESO', 'ORDEN_ACREEDORA'].includes(clase) ? 'CREDITO' : 'DEBITO';
}

function escapar(t: string): string {
  return t.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch] ?? ch);
}
