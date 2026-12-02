import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';
import { SelectorTercero } from '../../components/selector-tercero/selector-tercero';

/** Editores guiados por clave; `json` es el genérico (texto con validación de sintaxis). */
export type TipoEditor = 'r350' | 'r300' | 'a350' | 'a300' | 'exogena' | 'tasas' | 'aprobaciones' | 'baja' | 'deterioro' | 'json';

export function editorPara(clave: string | null | undefined): TipoEditor {
  switch (clave) {
    case 'declaraciones.350.renglones': return 'r350';
    case 'declaraciones.300.renglones': return 'r300';
    case 'declaraciones.350.alcance': return 'a350';
    case 'declaraciones.300.alcance': return 'a300';
    case 'activos.fiscal.tasas_depreciacion': return 'tasas';
    case 'tesoreria.pagos.aprobaciones': return 'aprobaciones';
    case 'activos.cuentas.baja': return 'baja';
    case 'cartera.deterioro.matriz': return 'deterioro';
    default: return /^exogena\.[^.]+\.definicion$/.test(clave ?? '') ? 'exogena' : 'json';
  }
}

// ── Modelos de edición (texto en los campos; se convierten al serializar) ─────
export interface FilaR350 { concepto: string; base: string; ret: string }
export interface R350 { conceptos: FilaR350[]; retenciones: string; total: string; extra: Record<string, unknown> }
export interface FilaR300 { seccion: string; concepto: string; base: string; imp: string }
export interface R300 { conceptos: FilaR300[]; pagar: string; favor: string; extra: Record<string, unknown> }
export interface A350 { periodicidad: string; tipos: string[]; cuentas: string[]; extra: Record<string, unknown> }
export interface Seccion { codigo: string; nombre: string; cuentas: string[]; lado: 'CREDITO' | 'DEBITO'; signo: number; tipos: string[] }
export interface A300 { periodicidad: string; secciones: Seccion[]; cuentas: string[]; extra: Record<string, unknown> }
export interface ColExo { codigo: string; nombre: string }
export interface ColConcepto { cuentas: string[]; lado: 'DEBITO' | 'CREDITO'; solo_lado: boolean }
export interface ConceptoExo { codigo: string; nombre: string; columnas: Record<string, ColConcepto> }
export interface Par { nombre: string; expr: string }
export interface Exo {
  version: string; medida: 'MOVIMIENTO' | 'SALDO'; columnas: ColExo[]; conceptos: ConceptoExo[];
  cm: { umbral: string; umbral_uvt: string; alcance: string; identificar_si: string; sin_tercero: boolean; tipo_documento: string; numero: string; nombre: string };
  xml: { raiz: string; fila: string; cabElemento: string; cab: Par[]; atr: Par[] };
  extra: Record<string, unknown>;
}
export interface Tasas { filas: { clase: string; tasa: string }[] }
export interface Aprob { filas: { hasta: string; aprob: string }[] }
export interface Baja { perdida: string; utilidad: string; extra: Record<string, unknown> }
export interface TerceroDet { tercero_id: string | null; pct: string; motivo: string }
export interface Deterioro { rangos: Record<string, string>; terceros: TerceroDet[]; cuentas: { deterioro: string; gasto: string; recuperacion: string }; extra: Record<string, unknown> }
export type Modelo = R350 | R300 | A350 | A300 | Exo | Tasas | Aprob | Baja | Deterioro | null;

export interface ConceptoCat { codigo: string; nombre: string; tipo: string }
export interface Revision { errores: string[]; avisos: string[] }

const PERIODICIDADES = ['MENSUAL', 'BIMESTRAL', 'CUATRIMESTRAL', 'ANUAL'];
const TIPOS_350 = ['RETEFUENTE', 'RETEIVA', 'AUTORRETENCION'];
const TIPOS_300 = ['IVA', 'RETEIVA'];
const SECCIONES_300 = ['GENERADO', 'DESCONTABLE', 'RETENIDO'];
export const CAMPOS_TERCERO = ['tipo_documento', 'numero', 'dv', 'nombre', 'razon_social', 'primer_apellido', 'segundo_apellido', 'primer_nombre',
  'otros_nombres', 'direccion', 'departamento', 'municipio', 'pais'];
const GLOBALES_XML = ['anio', 'formato', 'version', 'total', 'filas', 'hoy'];
const NOMBRE_XML = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
export const RANGOS_DETERIORO = [
  { clave: 'CORRIENTE', nombre: 'Corriente (sin vencer)' }, { clave: '1_30', nombre: '1 a 30 días' }, { clave: '31_60', nombre: '31 a 60 días' },
  { clave: '61_90', nombre: '61 a 90 días' }, { clave: '91_180', nombre: '91 a 180 días' }, { clave: '181_360', nombre: '181 a 360 días' },
  { clave: 'MAS_360', nombre: 'Más de 360 días' },
];
const CUENTAS_DETERIORO_SUGERIDAS = { deterioro: '139905', gasto: '519910', recuperacion: '425050' };

const TITULOS: Record<TipoEditor, string> = {
  r350: 'Renglones del formulario 350', r300: 'Renglones del formulario 300', a350: 'Alcance del formulario 350', a300: 'Alcance del formulario 300',
  exogena: 'Definición del formato de exógena', tasas: 'Tasas de depreciación fiscal por clase', aprobaciones: 'Aprobaciones por monto del lote',
  baja: 'Cuentas de la baja de activos', deterioro: 'Matriz de deterioro de cartera (pérdida esperada)', json: 'Valor JSON',
};

/**
 * Editor guiado de parámetros JSON [PAR-*]: formulario por clave (renglones del 350/300, alcance, exógena,
 * tasas fiscales, aprobaciones de pagos, cuentas de baja) con validación en vivo y vista previa del JSON;
 * para las demás claves, editor JSON con validación de sintaxis y formateo. Emite el texto JSON que la
 * pantalla de parámetros ya sabe guardar como borrador: no toca el flujo de aprobación.
 */
@Component({
  selector: 'app-fin-editor-parametro',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, MatIconModule, MatTooltipModule, SelectorCuenta, SelectorTercero],
  templateUrl: './editor-parametro.html',
  styleUrls: ['../../styles/fin-comun.css', './editor-parametro.css'],
})
export class EditorParametro {
  private api = inject(FincoreApi);

  /** Clave del parámetro (elige el editor). */
  readonly clave = input.required<string>();
  /** Valor de partida en texto JSON ('' = vacío). Se lee al abrir y al cambiar de clave. */
  readonly texto = input<string>('');
  /** Valor propuesto por la semilla (sin validar): se ofrece, nunca se carga solo. */
  readonly propuesto = input<unknown>(null);
  readonly textoChange = output<string>();
  /** Errores que impiden guardar (la pantalla deshabilita «Crear borrador»). */
  readonly erroresChange = output<string[]>();

  readonly tipo = computed(() => editorPara(this.clave()));
  readonly titulo = computed(() => TITULOS[this.tipo()]);
  readonly formatoExo = computed(() => /^exogena\.([^.]+)\.definicion$/.exec(this.clave())?.[1] ?? '');

  readonly periodicidades = PERIODICIDADES;
  readonly rangosDet = RANGOS_DETERIORO;
  /** Cuentas sugeridas para el deterioro que sí existen en el plan de la empresa. */
  readonly sugeridasDet = signal<{ deterioro: string | null; gasto: string | null; recuperacion: string | null }>({ deterioro: null, gasto: null, recuperacion: null });
  readonly camposTercero = CAMPOS_TERCERO;
  readonly globalesXml = GLOBALES_XML;

  /** Modelo en edición (mutable) y su revisión: cada cambio sube `rev`. */
  m: Modelo = null;
  readonly rev = signal(0);
  readonly modo = signal<'form' | 'json'>('form');
  readonly textoJson = signal('');
  readonly errorJson = signal<string | null>(null);
  readonly verPrevia = signal(false);
  readonly pestanaExo = signal<'columnas' | 'conceptos' | 'cuantia' | 'xml'>('columnas');
  readonly chipMalo = signal<string | null>(null);

  // Datos de apoyo
  readonly catalogo = signal<ConceptoCat[]>([]);
  readonly seccionesVigentes = signal<{ codigo: string; nombre: string; tipos: string[] }[]>([]);
  readonly clasesActivo = signal<{ clase_fiscal: string; nombres: string[] }[]>([]);

  readonly hayPropuesto = computed(() => { const p = this.propuesto(); return p !== null && p !== undefined; });

  readonly conceptos350 = computed(() => this.catalogo().filter(c => TIPOS_350.includes(c.tipo)));
  readonly tiposCatalogo = computed(() => [...new Set(this.catalogo().map(c => c.tipo))].sort());
  readonly tipos350 = computed(() => [...new Set([...TIPOS_350, ...this.tiposCatalogo().filter(t => t !== 'IVA' && t !== 'GMF')])]);
  readonly tipos300 = computed(() => [...new Set([...TIPOS_300, ...this.tiposCatalogo().filter(t => t !== 'GMF')])]);
  readonly secciones300 = computed(() => {
    const vs = this.seccionesVigentes();
    return vs.length ? vs : SECCIONES_300.map(codigo => ({ codigo, nombre: codigo, tipos: [] as string[] }));
  });

  /** Valor resultante (objeto) y su revisión; `rev` fuerza el recálculo tras cada edición del modelo mutable. */
  readonly valor = computed<unknown>(() => { this.rev(); return this.modo() === 'json' ? this.parseado() : this.aJson(); });
  readonly revision = computed<Revision>(() => {
    this.rev();
    this.catalogo(); this.seccionesVigentes(); this.clasesActivo();
    if (this.modo() === 'json') {
      const err = this.errorJson();
      if (err) return { errores: [err], avisos: [] };
      if (this.tipo() === 'json') return { errores: [], avisos: [] };
      const m = this.desdeJson(this.tipo(), this.parseado());
      return this.revisar(m);
    }
    return this.revisar(this.m);
  });
  readonly jsonPrevia = computed(() => { const v = this.valor(); return v === undefined ? '' : JSON.stringify(v, null, 2); });

  /** Sugerencias para las expresiones del XML (datalist). */
  readonly sugerenciasXml = computed(() => {
    this.rev();
    const m = this.m as Exo | null;
    const cols = this.tipo() === 'exogena' && m ? m.columnas.map(c => `valor.${c.codigo}`).filter(x => x !== 'valor.') : [];
    return ['concepto', ...CAMPOS_TERCERO.map(c => `tercero.${c}`), ...cols, ...GLOBALES_XML, '=texto fijo'];
  });

  /** Ejemplo del XML con datos de muestra (dos filas) para ver la estructura. */
  readonly xmlEjemplo = computed(() => {
    this.rev();
    if (this.tipo() !== 'exogena' || !this.m) return '';
    return ejemploXml(this.m as Exo, this.formatoExo());
  });

  private claveIniciada: string | null = null;

  constructor() {
    effect(() => {
      const clave = this.clave();
      untracked(() => {
        if (clave === this.claveIniciada) return;
        this.claveIniciada = clave;
        this.iniciar(this.texto());
        this.cargarApoyo();
      });
    });
    // Los errores viajan a la pantalla (bloquean «Crear borrador»).
    effect(() => {
      const r = this.revision();
      untracked(() => this.erroresChange.emit(r.errores));
    });
  }

  // ── Arranque y datos de apoyo ────────────────────────────────────────────
  private iniciar(texto: string): void {
    const t = (texto ?? '').trim();
    const tipo = this.tipo();
    if (tipo === 'json') {
      this.modo.set('json');
      this.textoJson.set(t);
      this.errorJson.set(t ? errorDeJson(t) : null);
      this.rev.update(n => n + 1);
      return;
    }
    let valor: unknown = null;
    if (t) {
      try { valor = JSON.parse(t); } catch {
        // Texto que no es JSON: se abre en modo JSON para corregirlo.
        this.modo.set('json');
        this.textoJson.set(t);
        this.errorJson.set(errorDeJson(t));
        this.rev.update(n => n + 1);
        return;
      }
    }
    this.modo.set('form');
    this.m = this.desdeJson(tipo, valor);
    this.cambio();
  }

  private cargarApoyo(): void {
    const t = this.tipo();
    if (t === 'r350' || t === 'r300' || t === 'a350' || t === 'a300') {
      this.api.catalogo('concepto_impuesto').pipe(catchError(() => of([]))).subscribe(cs => this.catalogo.set(cs.map(c => ({
        codigo: c.codigo, nombre: c.nombre, tipo: String((c.extra as { tipo?: string } | null)?.tipo ?? ''),
      }))));
    }
    if (t === 'r300') {
      this.api.parametro('declaraciones.300.alcance').pipe(catchError(() => of(null))).subscribe(p => {
        const v = (p?.efectivo?.valor ?? p?.efectivo?.valor_propuesto) as { secciones?: { codigo: string; nombre?: string; tipos?: string[] }[] } | null;
        this.seccionesVigentes.set((v?.secciones ?? []).map(s => ({ codigo: s.codigo, nombre: s.nombre ?? s.codigo, tipos: s.tipos ?? [] })));
      });
    }
    if (t === 'deterioro') {
      const cod = CUENTAS_DETERIORO_SUGERIDAS;
      forkJoin({
        deterioro: this.api.buscarCuentas(cod.deterioro, false, 3).pipe(catchError(() => of([]))),
        gasto: this.api.buscarCuentas(cod.gasto, false, 3).pipe(catchError(() => of([]))),
        recuperacion: this.api.buscarCuentas(cod.recuperacion, false, 3).pipe(catchError(() => of([]))),
      }).subscribe(r => this.sugeridasDet.set({
        deterioro: r.deterioro.some(c => c.codigo === cod.deterioro) ? cod.deterioro : null,
        gasto: r.gasto.some(c => c.codigo === cod.gasto) ? cod.gasto : null,
        recuperacion: r.recuperacion.some(c => c.codigo === cod.recuperacion) ? cod.recuperacion : null,
      }));
    }
    if (t === 'tasas') {
      this.api.activosClases().pipe(catchError(() => of([]))).subscribe(cs => {
        const m = new Map<string, string[]>();
        for (const c of cs) { const f = String(c['clase_fiscal'] ?? '').trim(); if (f) m.set(f, [...(m.get(f) ?? []), String(c['nombre'] ?? c['codigo'])]); }
        this.clasesActivo.set([...m.entries()].map(([clase_fiscal, nombres]) => ({ clase_fiscal, nombres })).sort((a, b) => a.clase_fiscal.localeCompare(b.clase_fiscal)));
      });
    }
  }

  // ── Cambios ──────────────────────────────────────────────────────────────
  /** Tras cada edición del modelo: recalcula y emite el JSON. */
  cambio(): void {
    this.rev.update(n => n + 1);
    const v = this.aJson();
    this.textoChange.emit(v === undefined ? '' : JSON.stringify(v, null, 2));
  }

  /** Setter genérico para las plantillas: `set(obj, 'campo', valor)`. */
  set<T extends object, K extends keyof T>(obj: T, campo: K, valor: T[K]): void {
    obj[campo] = valor;
    this.cambio();
  }

  agregar<T>(lista: T[], item: T): void { lista.push(item); this.cambio(); }
  quitar<T>(lista: T[], i: number): void { lista.splice(i, 1); this.cambio(); }
  mover<T>(lista: T[], i: number, d: number): void {
    const j = i + d;
    if (j < 0 || j >= lista.length) return;
    [lista[i], lista[j]] = [lista[j], lista[i]];
    this.cambio();
  }

  /** Chips de prefijos de cuenta: «2365, 2367» + Enter. */
  agregarChips(lista: string[], ev: Event): void {
    const el = ev.target as HTMLInputElement;
    const partes = el.value.split(/[\s,;]+/).map(x => x.trim()).filter(Boolean);
    if (!partes.length) return;
    if (ev instanceof KeyboardEvent) ev.preventDefault();
    const malas = partes.filter(p => !/^\d{1,10}$/.test(p));
    for (const p of partes.filter(x => /^\d{1,10}$/.test(x))) if (!lista.includes(p)) lista.push(p);
    el.value = malas.join(' ');
    this.chipMalo.set(malas.length ? `«${malas.join(', ')}» no es un prefijo de cuenta (solo dígitos)` : null);
    this.cambio();
  }

  alternarTipo(lista: string[], t: string): void {
    const i = lista.indexOf(t);
    if (i >= 0) lista.splice(i, 1); else lista.push(t);
    this.cambio();
  }

  // ── Modelos tipados para la plantilla ────────────────────────────────────
  r350(): R350 { return this.m as R350; }
  r300(): R300 { return this.m as R300; }
  a350(): A350 { return this.m as A350; }
  a300(): A300 { return this.m as A300; }
  tasas(): Tasas { return this.m as Tasas; }
  aprob(): Aprob { return this.m as Aprob; }
  baja(): Baja { return this.m as Baja; }
  det(): Deterioro { return this.m as Deterioro; }

  /** Rango de la matriz: se escribe como texto y se guarda como número. */
  rangoTxt(clave: string): string { return (this.m as Deterioro | null)?.rangos[clave] ?? ''; }
  setRango(clave: string, v: string): void { (this.m as Deterioro).rangos[clave] = v; this.cambio(); }
  haySugeridas(): boolean { const s = this.sugeridasDet(); return !!(s.deterioro || s.gasto || s.recuperacion); }
  usarSugeridas(): void {
    const s = this.sugeridasDet(), c = (this.m as Deterioro).cuentas;
    if (s.deterioro) c.deterioro = s.deterioro;
    if (s.gasto) c.gasto = s.gasto;
    if (s.recuperacion) c.recuperacion = s.recuperacion;
    this.cambio();
  }

  // ── Exógena ──────────────────────────────────────────────────────────────
  exo(): Exo { return this.m as Exo; }

  agregarColumna(): void {
    const m = this.exo();
    m.columnas.push({ codigo: '', nombre: '' });
    this.cambio();
  }

  renombrarColumna(i: number, codigo: string): void {
    const m = this.exo();
    const viejo = m.columnas[i].codigo;
    const nuevo = codigo.trim();
    m.columnas[i].codigo = nuevo;
    if (viejo && viejo !== nuevo) {
      for (const c of m.conceptos) {
        if (c.columnas[viejo]) { if (nuevo) c.columnas[nuevo] = c.columnas[viejo]; delete c.columnas[viejo]; }
      }
      for (const p of [...m.xml.atr, ...m.xml.cab]) if (p.expr === `valor.${viejo}` && nuevo) p.expr = `valor.${nuevo}`;
    }
    this.cambio();
  }

  quitarColumna(i: number): void {
    const m = this.exo();
    const cod = m.columnas[i].codigo;
    m.columnas.splice(i, 1);
    if (cod) for (const c of m.conceptos) delete c.columnas[cod];
    this.cambio();
  }

  agregarConcepto(): void {
    this.exo().conceptos.push({ codigo: '', nombre: '', columnas: {} });
    this.cambio();
  }

  /** Configuración de una columna dentro de un concepto (se crea al primer uso). */
  colDe(c: ConceptoExo, col: string): ColConcepto {
    return c.columnas[col] ?? { cuentas: [], lado: 'DEBITO', solo_lado: false };
  }

  asegurarCol(c: ConceptoExo, col: string): ColConcepto {
    if (!c.columnas[col]) c.columnas[col] = { cuentas: [], lado: 'DEBITO', solo_lado: false };
    return c.columnas[col];
  }

  chipsCol(c: ConceptoExo, col: string, ev: Event): void { this.agregarChips(this.asegurarCol(c, col).cuentas, ev); }
  quitarChipCol(c: ConceptoExo, col: string, i: number): void {
    const cc = c.columnas[col];
    if (!cc) return;
    cc.cuentas.splice(i, 1);
    if (!cc.cuentas.length && !cc.solo_lado && cc.lado === 'DEBITO') delete c.columnas[col];
    this.cambio();
  }
  ladoCol(c: ConceptoExo, col: string, lado: 'DEBITO' | 'CREDITO'): void { this.asegurarCol(c, col).lado = lado; this.cambio(); }
  soloLadoCol(c: ConceptoExo, col: string, v: boolean): void { this.asegurarCol(c, col).solo_lado = v; this.cambio(); }

  /** Expresión de XML: ¿válida? (para marcar el campo). */
  exprMala(expr: string, cabecera: boolean): string | null {
    return validarExpr(expr, cabecera, (this.m as Exo | null)?.columnas.map(c => c.codigo) ?? []);
  }

  // ── Tasas ────────────────────────────────────────────────────────────────
  readonly clasesSinTasa = computed(() => {
    this.rev();
    if (this.tipo() !== 'tasas' || !this.m) return [];
    const puestas = new Set((this.m as Tasas).filas.map(f => f.clase.trim().toUpperCase()));
    return this.clasesActivo().filter(c => !puestas.has(c.clase_fiscal.toUpperCase()));
  });

  agregarClasesFaltantes(): void {
    const m = this.m as Tasas;
    for (const c of this.clasesSinTasa()) m.filas.push({ clase: c.clase_fiscal, tasa: '' });
    this.cambio();
  }

  usosDeClase(clase: string): string {
    return this.clasesActivo().find(c => c.clase_fiscal.toUpperCase() === clase.trim().toUpperCase())?.nombres.join(', ') ?? '';
  }

  // ── Aprobaciones ─────────────────────────────────────────────────────────
  ordenarAprob(): void {
    const m = this.m as Aprob;
    m.filas.sort((a, b) => ordenHasta(a.hasta) - ordenHasta(b.hasta));
    this.cambio();
  }

  // ── Modo JSON ────────────────────────────────────────────────────────────
  aModoJson(): void {
    this.textoJson.set(this.jsonPrevia());
    this.errorJson.set(null);
    this.modo.set('json');
    this.rev.update(n => n + 1);
  }

  escribirJson(t: string): void {
    this.textoJson.set(t);
    this.errorJson.set(t.trim() ? errorDeJson(t) : (this.tipo() === 'json' ? 'Escriba el valor JSON' : null));
    this.rev.update(n => n + 1);
    this.textoChange.emit(t);
  }

  formatear(): void {
    try {
      const v = JSON.parse(this.textoJson());
      this.escribirJson(JSON.stringify(v, null, 2));
    } catch { /* el error ya se muestra */ }
  }

  compactar(): void {
    try { this.escribirJson(JSON.stringify(JSON.parse(this.textoJson()))); } catch { /* idem */ }
  }

  aModoForm(): void {
    const t = this.textoJson().trim();
    let v: unknown = null;
    if (t) {
      try { v = JSON.parse(t); } catch { this.errorJson.set(errorDeJson(t)); return; }
    }
    this.m = this.desdeJson(this.tipo(), v);
    this.modo.set('form');
    this.cambio();
  }

  private parseado(): unknown {
    const t = this.textoJson().trim();
    if (!t) return undefined;
    try { return JSON.parse(t); } catch { return undefined; }
  }

  // ── Valor propuesto ──────────────────────────────────────────────────────
  async usarPropuesto(): Promise<void> {
    const p = this.propuesto();
    if (p === null || p === undefined) return;
    const txt = JSON.stringify(p, null, 2);
    const r = await Swal.fire({
      icon: 'question', title: 'Usar el valor propuesto',
      html: `<div style="text-align:left;font-size:13.5px;line-height:1.5">Es el valor que trajo la semilla y <b>no está validado</b> contra la norma.
        Revíselo antes de enviarlo: reemplaza lo que haya en el editor.<pre style="max-height:260px;overflow:auto;background:rgba(127,127,127,.12);padding:8px;border-radius:8px;font-size:12px;margin-top:8px">${escaparHtml(txt.length > 4000 ? txt.slice(0, 4000) + '\n…' : txt)}</pre></div>`,
      showCancelButton: true, confirmButtonText: 'Sí, cargarlo para revisar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    if (this.tipo() === 'json' || this.modo() === 'json') {
      this.escribirJson(txt);
      return;
    }
    this.m = this.desdeJson(this.tipo(), p);
    this.cambio();
  }

  // ── Conversión JSON ↔ modelo ─────────────────────────────────────────────
  private desdeJson(tipo: TipoEditor, v: unknown): Modelo {
    const o = (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, any>;
    const resto = (claves: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !claves.includes(k)));
    switch (tipo) {
      case 'r350': return {
        conceptos: arr(o['conceptos']).map((c: any) => ({ concepto: txt(c?.concepto), base: txt(c?.renglon_base), ret: txt(c?.renglon_retencion) })),
        retenciones: txt(o['totales']?.retenciones), total: txt(o['totales']?.total_a_pagar), extra: resto(['conceptos', 'totales']),
      };
      case 'r300': return {
        conceptos: arr(o['conceptos']).map((c: any) => ({ seccion: txt(c?.seccion), concepto: txt(c?.concepto), base: txt(c?.renglon_base), imp: txt(c?.renglon_impuesto) })),
        pagar: txt(o['totales']?.saldo_a_pagar), favor: txt(o['totales']?.saldo_a_favor), extra: resto(['conceptos', 'totales']),
      };
      case 'a350': return {
        periodicidad: txt(o['periodicidad']) || 'MENSUAL', tipos: arr(o['tipos']).map(txt), cuentas: arr(o['cuentas_control']).map(txt),
        extra: resto(['periodicidad', 'tipos', 'cuentas_control']),
      };
      case 'a300': return {
        periodicidad: txt(o['periodicidad']) || 'BIMESTRAL', cuentas: arr(o['cuentas_control']).map(txt),
        secciones: arr(o['secciones']).map((s: any) => ({
          codigo: txt(s?.codigo), nombre: txt(s?.nombre), cuentas: arr(s?.cuentas).map(txt),
          lado: s?.lado === 'DEBITO' ? 'DEBITO' : 'CREDITO', signo: Number(s?.signo) === -1 ? -1 : 1, tipos: arr(s?.tipos).map(txt),
        })),
        extra: resto(['periodicidad', 'secciones', 'cuentas_control']),
      };
      case 'exogena': {
        const cm = o['cuantia_menor'] ?? {}, x = o['xml'] ?? {}, cab = x.cabecera ?? {};
        return {
          version: txt(o['version']), medida: o['medida'] === 'SALDO' ? 'SALDO' : 'MOVIMIENTO',
          columnas: arr(o['columnas']).map((c: any) => ({ codigo: txt(c?.codigo), nombre: txt(c?.nombre) })),
          conceptos: arr(o['conceptos']).map((c: any) => ({
            codigo: txt(c?.codigo), nombre: txt(c?.nombre),
            columnas: Object.fromEntries(Object.entries(c?.columnas && typeof c.columnas === 'object' ? c.columnas : {}).map(([k, cc]: [string, any]) =>
              [k, { cuentas: arr(cc?.cuentas).map(txt), lado: cc?.lado === 'CREDITO' ? 'CREDITO' : 'DEBITO', solo_lado: !!cc?.solo_lado } as ColConcepto])),
          })),
          cm: { umbral: txt(cm.umbral), umbral_uvt: txt(cm.umbral_uvt), alcance: txt(cm.alcance), identificar_si: arr(cm.identificar_si).map(txt).join(', '),
            sin_tercero: !!cm.sin_tercero, tipo_documento: txt(cm.tipo_documento), numero: txt(cm.numero), nombre: txt(cm.nombre) },
          xml: { raiz: txt(x.raiz), fila: txt(x.fila), cabElemento: txt(cab.elemento), cab: pares(cab.atributos), atr: pares(x.atributos) },
          extra: resto(['version', 'medida', 'columnas', 'conceptos', 'cuantia_menor', 'xml']),
        };
      }
      case 'tasas': return { filas: Object.entries(o).map(([clase, tasa]) => ({ clase, tasa: txt(tasa).replace('.', ',') })) };
      case 'aprobaciones': return { filas: arr(v).map((f: any) => ({ hasta: f?.hasta === null || f?.hasta === undefined ? '' : txt(f.hasta), aprob: txt(f?.aprobaciones) })) };
      case 'baja': return { perdida: txt(o['perdida']), utilidad: txt(o['utilidad']), extra: resto(['perdida', 'utilidad']) };
      case 'deterioro': {
        const r = o['rangos'] && typeof o['rangos'] === 'object' ? o['rangos'] : {}, cu = o['cuentas'] ?? {};
        return {
          rangos: Object.fromEntries(RANGOS_DETERIORO.map(x => [x.clave, txt(r[x.clave]).replace('.', ',')])),
          terceros: arr(o['terceros']).map((t: any) => ({ tercero_id: t?.tercero_id ? String(t.tercero_id) : null, pct: txt(t?.pct).replace('.', ','), motivo: txt(t?.motivo) })),
          cuentas: { deterioro: txt(cu.deterioro), gasto: txt(cu.gasto), recuperacion: txt(cu.recuperacion) },
          extra: resto(['rangos', 'terceros', 'cuentas']),
        };
      }
      default: return null;
    }
  }

  private aJson(): unknown {
    const m = this.m;
    switch (this.tipo()) {
      case 'r350': {
        const x = m as R350;
        return { ...x.extra, conceptos: x.conceptos.map(c => limpio({ concepto: c.concepto.trim(), renglon_base: renglon(c.base), renglon_retencion: renglon(c.ret) })),
          totales: limpio({ retenciones: renglon(x.retenciones), total_a_pagar: renglon(x.total) }) };
      }
      case 'r300': {
        const x = m as R300;
        return { ...x.extra, conceptos: x.conceptos.map(c => limpio({ seccion: c.seccion.trim(), concepto: c.concepto.trim(), renglon_base: renglon(c.base), renglon_impuesto: renglon(c.imp) })),
          totales: limpio({ saldo_a_pagar: renglon(x.pagar), saldo_a_favor: renglon(x.favor) }) };
      }
      case 'a350': {
        const x = m as A350;
        return { ...x.extra, periodicidad: x.periodicidad, tipos: [...x.tipos], cuentas_control: [...x.cuentas] };
      }
      case 'a300': {
        const x = m as A300;
        return { ...x.extra, periodicidad: x.periodicidad, cuentas_control: [...x.cuentas],
          secciones: x.secciones.map(s => ({ codigo: s.codigo.trim().toUpperCase(), nombre: s.nombre.trim(), cuentas: [...s.cuentas], lado: s.lado, signo: s.signo, tipos: [...s.tipos] })) };
      }
      case 'exogena': {
        const x = m as Exo;
        const out: Record<string, unknown> = { ...x.extra, version: x.version.trim(), medida: x.medida,
          columnas: x.columnas.map(c => ({ codigo: c.codigo.trim(), nombre: c.nombre.trim() })),
          conceptos: x.conceptos.map(c => ({ codigo: c.codigo.trim(), nombre: c.nombre.trim(),
            columnas: Object.fromEntries(Object.entries(c.columnas).filter(([, cc]) => cc.cuentas.length).map(([k, cc]) =>
              [k, cc.solo_lado ? { cuentas: [...cc.cuentas], lado: cc.lado, solo_lado: true } : { cuentas: [...cc.cuentas], lado: cc.lado }])) })) };
        const cm = x.cm;
        if (cm.umbral.trim() || cm.umbral_uvt.trim() || cm.tipo_documento.trim() || cm.numero.trim() || cm.nombre.trim() || cm.sin_tercero) {
          const identificar = cm.identificar_si.split(',').map(t => t.trim()).filter(t => t);
          out['cuantia_menor'] = limpio({ umbral: numero(cm.umbral, true), umbral_uvt: numero(cm.umbral_uvt, true), alcance: cm.alcance.trim() || null,
            identificar_si: identificar.length ? identificar : null, sin_tercero: cm.sin_tercero || null,
            tipo_documento: cm.tipo_documento.trim() || null, numero: cm.numero.trim() || null, nombre: cm.nombre.trim() || null });
        }
        const xm = x.xml;
        if (xm.raiz.trim() || xm.fila.trim() || xm.atr.length || xm.cab.length || xm.cabElemento.trim()) {
          const xml: Record<string, unknown> = { raiz: xm.raiz.trim(), fila: xm.fila.trim() };
          if (xm.cabElemento.trim() || xm.cab.length) xml['cabecera'] = { elemento: xm.cabElemento.trim(), atributos: objetoPares(xm.cab) };
          xml['atributos'] = objetoPares(xm.atr);
          out['xml'] = xml;
        }
        return out;
      }
      case 'tasas': {
        const x = m as Tasas;
        return Object.fromEntries(x.filas.filter(f => f.clase.trim()).map(f => [f.clase.trim().toUpperCase(), numero(f.tasa, false) ?? f.tasa]));
      }
      case 'aprobaciones': {
        const x = m as Aprob;
        return [...x.filas].sort((a, b) => ordenHasta(a.hasta) - ordenHasta(b.hasta))
          .map(f => ({ hasta: f.hasta.trim() ? numero(f.hasta, true) : null, aprobaciones: entero(f.aprob) }));
      }
      case 'baja': {
        const x = m as Baja;
        return { ...x.extra, perdida: x.perdida.trim() || null, utilidad: x.utilidad.trim() || null };
      }
      case 'deterioro': {
        const x = m as Deterioro;
        return { ...x.extra,
          rangos: Object.fromEntries(RANGOS_DETERIORO.filter(r => (x.rangos[r.clave] ?? '').trim()).map(r => [r.clave, numero(x.rangos[r.clave], false) ?? x.rangos[r.clave]])),
          terceros: x.terceros.map(t => ({ tercero_id: t.tercero_id, pct: numero(t.pct, false) ?? t.pct, motivo: t.motivo.trim() })),
          cuentas: limpio({ deterioro: x.cuentas.deterioro.trim() || null, gasto: x.cuentas.gasto.trim() || null, recuperacion: x.cuentas.recuperacion.trim() || null }) };
      }
      default: return this.parseado();
    }
  }

  // ── Validación ───────────────────────────────────────────────────────────
  private revisar(m: Modelo): Revision {
    const e: string[] = [], a: string[] = [];
    const cat = new Map(this.catalogo().map(c => [c.codigo, c]));
    switch (this.tipo()) {
      case 'r350': {
        const x = m as R350;
        if (!x.conceptos.length) e.push('Agregue al menos un concepto con su renglón');
        const vistos = new Set<string>();
        x.conceptos.forEach((c, i) => {
          const f = `Fila ${i + 1}`;
          if (!c.concepto.trim()) e.push(`${f}: elija el concepto`);
          else {
            if (vistos.has(c.concepto)) e.push(`${f}: el concepto ${c.concepto} está repetido`);
            vistos.add(c.concepto);
            if (cat.size && !cat.has(c.concepto)) a.push(`${f}: «${c.concepto}» no está en el catálogo concepto_impuesto`);
            else if (cat.size && !TIPOS_350.includes(cat.get(c.concepto)!.tipo)) a.push(`${f}: ${c.concepto} es de tipo ${cat.get(c.concepto)!.tipo}, no de retención`);
          }
          if (!c.base.trim() && !c.ret.trim()) e.push(`${f}: indique al menos el renglón de la base o el de la retención`);
          revisarRenglon(c.base, `${f}: renglón de la base`, e);
          revisarRenglon(c.ret, `${f}: renglón de la retención`, e);
        });
        if (!x.retenciones.trim()) e.push('Indique el renglón del total de retenciones');
        if (!x.total.trim()) e.push('Indique el renglón del total a pagar');
        revisarRenglon(x.retenciones, 'Total de retenciones', e);
        revisarRenglon(x.total, 'Total a pagar', e);
        repetidos([...x.conceptos.flatMap(c => [c.base, c.ret]), x.retenciones, x.total], e);
        break;
      }
      case 'r300': {
        const x = m as R300;
        if (!x.conceptos.length) e.push('Agregue al menos una fila (sección y concepto) con su renglón');
        const secs = new Set(this.secciones300().map(s => s.codigo));
        const vistos = new Set<string>();
        x.conceptos.forEach((c, i) => {
          const f = `Fila ${i + 1}`;
          if (!c.seccion.trim()) e.push(`${f}: elija la sección`);
          else if (!secs.has(c.seccion)) a.push(`${f}: la sección ${c.seccion} no está en el alcance vigente del 300`);
          if (!c.concepto.trim()) e.push(`${f}: elija el concepto`);
          else if (cat.size && !cat.has(c.concepto)) a.push(`${f}: «${c.concepto}» no está en el catálogo concepto_impuesto`);
          const falta = c.seccion ? this.sinConceptosDeTipo(c.seccion) : null;
          if (falta) a.push(`${f}: el catálogo no tiene conceptos de tipo ${falta} (sección ${c.seccion}); se ofrecen todos`);
          const k = `${c.seccion}:${c.concepto}`;
          if (c.seccion && c.concepto && vistos.has(k)) e.push(`${f}: ${k} está repetido`);
          vistos.add(k);
          if (!c.base.trim() && !c.imp.trim()) e.push(`${f}: indique al menos el renglón de la base o el del impuesto`);
          revisarRenglon(c.base, `${f}: renglón de la base`, e);
          revisarRenglon(c.imp, `${f}: renglón del impuesto`, e);
        });
        if (!x.pagar.trim()) e.push('Indique el renglón del saldo a pagar');
        if (!x.favor.trim()) e.push('Indique el renglón del saldo a favor');
        revisarRenglon(x.pagar, 'Saldo a pagar', e);
        revisarRenglon(x.favor, 'Saldo a favor', e);
        repetidos([...x.conceptos.flatMap(c => [c.base, c.imp]), x.pagar, x.favor], e);
        break;
      }
      case 'a350': {
        const x = m as A350;
        if (!PERIODICIDADES.includes(x.periodicidad)) e.push('Elija la periodicidad');
        if (x.periodicidad !== 'MENSUAL') a.push('La retención en la fuente se declara mensualmente');
        if (!x.tipos.length) e.push('Elija al menos un tipo de concepto que se declara');
        if (!x.cuentas.length) e.push('Agregue al menos una cuenta de control (prefijo de retenciones por pagar)');
        if (x.cuentas.some(c => !c.startsWith('23'))) a.push('Hay cuentas de control fuera del grupo 23 (cuentas por pagar): revise');
        break;
      }
      case 'a300': {
        const x = m as A300;
        if (!PERIODICIDADES.includes(x.periodicidad)) e.push('Elija la periodicidad');
        else if (x.periodicidad !== 'BIMESTRAL' && x.periodicidad !== 'CUATRIMESTRAL') a.push('El IVA se declara bimestral o cuatrimestralmente');
        if (!x.cuentas.length) e.push('Agregue al menos una cuenta de control (p. ej. 2408)');
        if (!x.secciones.length) e.push('Agregue al menos una sección');
        const cods = new Set<string>();
        x.secciones.forEach((s, i) => {
          const f = `Sección ${s.codigo.trim() || i + 1}`;
          const cod = s.codigo.trim().toUpperCase();
          if (!cod) e.push(`Sección ${i + 1}: falta el código`);
          else if (!/^[A-Z0-9_]+$/.test(cod)) e.push(`${f}: el código solo lleva letras, números y _`);
          else if (cods.has(cod)) e.push(`${f}: el código está repetido`);
          cods.add(cod);
          if (!s.nombre.trim()) e.push(`${f}: falta el nombre`);
          if (!s.cuentas.length) e.push(`${f}: agregue al menos una cuenta`);
          if (!s.tipos.length) e.push(`${f}: elija al menos un tipo`);
          if ((s.lado === 'CREDITO' && s.signo === -1) || (s.lado === 'DEBITO' && s.signo === 1)) a.push(`${f}: lado ${s.lado === 'CREDITO' ? 'crédito' : 'débito'} con signo ${s.signo > 0 ? '+1' : '−1'} (lo usual es crédito +1, débito −1)`);
        });
        break;
      }
      case 'exogena': {
        const x = m as Exo;
        if (!x.version.trim()) e.push('Indique la versión del formato (p. ej. 10)');
        if (!x.columnas.length) e.push('Agregue al menos una columna (pestaña Columnas)');
        const cols = new Set<string>();
        x.columnas.forEach((c, i) => {
          const cod = c.codigo.trim();
          if (!cod) e.push(`Columna ${i + 1}: falta el código`);
          else if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(cod)) e.push(`Columna ${cod}: el código empieza por letra y solo lleva letras, números y _`);
          else if (cols.has(cod)) e.push(`Columna ${cod}: código repetido`);
          cols.add(cod);
          if (!c.nombre.trim()) e.push(`Columna ${cod || i + 1}: falta el nombre`);
        });
        if (!x.conceptos.length) e.push('Agregue al menos un concepto (pestaña Conceptos)');
        const cons = new Set<string>();
        x.conceptos.forEach((c, i) => {
          const cod = c.codigo.trim();
          const f = `Concepto ${cod || i + 1}`;
          if (!cod) e.push(`Concepto ${i + 1}: falta el código`);
          else if (cons.has(cod)) e.push(`${f}: código repetido`);
          cons.add(cod);
          if (!c.nombre.trim()) e.push(`${f}: falta el nombre`);
          const usadas = Object.entries(c.columnas).filter(([, cc]) => cc.cuentas.length);
          if (!usadas.length) e.push(`${f}: asigne cuentas al menos a una columna`);
          for (const [k] of usadas) if (!cols.has(k)) a.push(`${f}: la columna ${k} ya no existe`);
        });
        const cm = x.cm;
        const conUmbral = cm.umbral.trim() || cm.umbral_uvt.trim();
        if (cm.umbral.trim()) {
          const u = numero(cm.umbral, true);
          if (u === null || u < 0) e.push('Cuantía menor: el umbral debe ser un valor en pesos');
        }
        if (cm.umbral_uvt.trim()) {
          const u = numero(cm.umbral_uvt, true);
          if (u === null || u < 0) e.push('Cuantía menor: el umbral en UVT debe ser un número');
        }
        if (conUmbral || cm.sin_tercero) {
          if (!cm.tipo_documento.trim() || !cm.numero.trim() || !cm.nombre.trim()) e.push('Cuantía menor: indique tipo de documento, número y nombre del tercero genérico');
          if (conUmbral && !cm.alcance) e.push('Cuantía menor: diga si el umbral se mira por concepto o por beneficiario');
          if (cm.alcance === 'BENEFICIARIO' && !cm.identificar_si.trim()) e.push('Cuantía menor: por beneficiario, indique las columnas que obligan a identificar (retenciones)');
        } else if (cm.tipo_documento.trim() || cm.numero.trim() || cm.nombre.trim()) a.push('Cuantía menor: sin umbral no se agrupa nada (los datos del tercero genérico no se usan)');
        break;
      }
      case 'tasas': {
        const x = m as Tasas;
        if (!x.filas.length) e.push('Agregue al menos una clase fiscal con su tasa');
        const vistas = new Set<string>();
        x.filas.forEach((f, i) => {
          const c = f.clase.trim().toUpperCase();
          if (!c) e.push(`Fila ${i + 1}: falta la clase fiscal`);
          else if (!/^[A-Z0-9_]+$/.test(c)) e.push(`${c}: la clase fiscal solo lleva letras, números y _`);
          else if (vistas.has(c)) e.push(`${c}: está repetida`);
          vistas.add(c);
          const t = numero(f.tasa, false);
          if (t === null) e.push(`${c || 'Fila ' + (i + 1)}: la tasa debe ser un número (porcentaje anual)`);
          else if (t <= 0 || t > 100) e.push(`${c || 'Fila ' + (i + 1)}: la tasa debe estar entre 0 y 100 %`);
        });
        for (const c of this.clasesSinTasa()) a.push(`La clase fiscal ${c.clase_fiscal} (${c.nombres.join(', ')}) no tiene tasa: su libro fiscal no se calculará`);
        break;
      }
      case 'aprobaciones': {
        const x = m as Aprob;
        if (!x.filas.length) e.push('Agregue al menos una fila');
        const sinTope = x.filas.filter(f => !f.hasta.trim()).length;
        if (sinTope > 1) e.push('Solo una fila puede ir sin tope (hasta vacío)');
        if (x.filas.length && !sinTope) e.push('Falta la fila sin tope (hasta vacío): los lotes por encima del último monto no tendrían regla');
        const topes = new Set<number>();
        x.filas.forEach((f, i) => {
          const fl = `Fila ${i + 1}`;
          if (f.hasta.trim()) {
            const h = numero(f.hasta, true);
            if (h === null || h <= 0) e.push(`${fl}: «hasta» debe ser un monto en pesos mayor que cero`);
            else if (topes.has(h)) e.push(`${fl}: el monto ${f.hasta} está repetido`);
            else topes.add(h);
          }
          const n = entero(f.aprob);
          if (n === null || n < 0 || n > 9) e.push(`${fl}: las aprobaciones son un número entero entre 0 y 9`);
          else if (n === 0) a.push(`${fl}: los lotes de ese tramo no piden aprobación`);
        });
        const orden = [...x.filas].sort((p, q) => ordenHasta(p.hasta) - ordenHasta(q.hasta)).map(f => entero(f.aprob) ?? 0);
        if (orden.some((n, i) => i > 0 && n < orden[i - 1])) a.push('Un tramo mayor pide menos aprobaciones que uno menor: revise');
        break;
      }
      case 'deterioro': {
        const x = m as Deterioro;
        const vals: (number | null)[] = [];
        for (const r of RANGOS_DETERIORO) {
          const t = (x.rangos[r.clave] ?? '').trim();
          if (!t) { e.push(`${r.nombre}: indique el % de pérdida esperada (0 si no aplica)`); vals.push(null); continue; }
          const n = numero(t, false);
          if (n === null || n < 0 || n > 100) { e.push(`${r.nombre}: el % debe estar entre 0 y 100`); vals.push(null); }
          else vals.push(n);
        }
        const ok = vals.filter((v): v is number => v !== null);
        if (ok.length === vals.length && ok.some((v, i) => i > 0 && v < ok[i - 1])) a.push('El % baja con la edad en algún rango: lo usual es que crezca con los días de mora');
        const vistos = new Set<string>();
        x.terceros.forEach((t, i) => {
          const f = `Tercero ${i + 1}`;
          if (!t.tercero_id) e.push(`${f}: elija el tercero`);
          else if (vistos.has(t.tercero_id)) e.push(`${f}: el tercero está repetido`);
          if (t.tercero_id) vistos.add(t.tercero_id);
          const n = numero(t.pct, false);
          if (!t.pct.trim() || n === null || n < 0 || n > 100) e.push(`${f}: el % debe estar entre 0 y 100`);
          if (!t.motivo.trim()) e.push(`${f}: escriba el motivo de la evaluación individual`);
        });
        const c = x.cuentas;
        if (!c.deterioro.trim()) e.push('Elija la cuenta del deterioro acumulado (p. ej. 139905)');
        else if (!c.deterioro.startsWith('1399')) a.push('La cuenta del deterioro suele ser la 1399 (contra-activo de deudores)');
        if (!c.gasto.trim()) e.push('Elija la cuenta del gasto por deterioro (p. ej. 519910)');
        else if (!c.gasto.startsWith('5')) a.push('La cuenta del gasto por deterioro suele ser de gasto (5…)');
        if (!c.recuperacion.trim()) e.push('Elija la cuenta de la recuperación (p. ej. 425050)');
        else if (!c.recuperacion.startsWith('4')) a.push('La recuperación suele ir a un ingreso (4…)');
        break;
      }
      case 'baja': {
        const x = m as Baja;
        if (!x.perdida.trim()) e.push('Elija la cuenta de pérdida en baja');
        else if (!x.perdida.startsWith('5')) a.push('La cuenta de pérdida suele ser de gasto (5…, p. ej. 5310 o 5195)');
        if (!x.utilidad.trim()) e.push('Elija la cuenta de utilidad en venta');
        else if (!x.utilidad.startsWith('4')) a.push('La cuenta de utilidad suele ser de ingreso (4…, p. ej. 4245)');
        break;
      }
    }
    return { errores: e, avisos: a };
  }

  // ── Ayudas de presentación ───────────────────────────────────────────────
  nombreConcepto(cod: string): string { return this.catalogo().find(c => c.codigo === cod)?.nombre ?? ''; }
  enCatalogo(cod: string, lista: ConceptoCat[]): boolean { return !cod || lista.some(c => c.codigo === cod); }
  /** Conceptos del catálogo de los tipos de la sección; si el catálogo no trae ninguno de esos tipos, todos (menos GMF). */
  conceptosSeccion(sec: string): ConceptoCat[] {
    const tipos = this.secciones300().find(s => s.codigo === sec)?.tipos ?? [];
    const cs = this.catalogo();
    const deTipo = tipos.length ? cs.filter(c => tipos.includes(c.tipo)) : [];
    return deTipo.length ? deTipo : cs.filter(c => c.tipo !== 'GMF');
  }
  sinConceptosDeTipo(sec: string): string | null {
    const tipos = this.secciones300().find(s => s.codigo === sec)?.tipos ?? [];
    return tipos.length && this.catalogo().length && !this.catalogo().some(c => tipos.includes(c.tipo)) ? tipos.join(', ') : null;
  }
  renglonMalo(t: string): boolean { return !!t.trim() && renglon(t) === null; }
  numeroMalo(t: string, miles: boolean): boolean { return !!t.trim() && numero(t, miles) === null; }
  tieneTipo(lista: string[], t: string): boolean { return lista.includes(t); }
  cuentasDe(c: ConceptoExo, col: string): string[] { return c.columnas[col]?.cuentas ?? []; }
  columnasUsadas(c: ConceptoExo): number { return Object.values(c.columnas).filter(cc => cc.cuentas.length).length; }
}

// ── Utilidades ───────────────────────────────────────────────────────────────

function arr(v: unknown): any[] { return Array.isArray(v) ? v : []; }
function txt(v: unknown): string { return v === null || v === undefined ? '' : String(v); }

function pares(o: unknown): Par[] {
  return o && typeof o === 'object' && !Array.isArray(o) ? Object.entries(o as Record<string, unknown>).map(([nombre, expr]) => ({ nombre, expr: txt(expr) })) : [];
}
function objetoPares(ps: Par[]): Record<string, string> {
  return Object.fromEntries(ps.filter(p => p.nombre.trim()).map(p => [p.nombre.trim(), p.expr.trim()]));
}

/** Quita las claves nulas (el servidor lee `hasNonNull`). */
function limpio<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '')) as Partial<T>;
}

/** Renglón del formulario: entero positivo; si no es número se conserva el texto (el servidor lo lee como texto). */
function renglon(t: string): number | null {
  const s = (t ?? '').trim();
  if (!s) return null;
  return /^\d{1,4}$/.test(s) && Number(s) > 0 ? Number(s) : null;
}

function revisarRenglon(t: string, que: string, e: string[]): void {
  if (t.trim() && renglon(t) === null) e.push(`${que}: debe ser un número de renglón (entero de 1 a 9999)`);
}

function repetidos(ts: string[], e: string[]): void {
  const vistos = new Map<number, number>();
  for (const t of ts) { const r = renglon(t); if (r !== null) vistos.set(r, (vistos.get(r) ?? 0) + 1); }
  for (const [r, n] of vistos) if (n > 1) e.push(`El renglón ${r} se usa ${n} veces`);
}

/** Número escrito por una persona: "2,5", "10", "1.000.000" (miles con punto si `miles`). */
function numero(t: string, miles: boolean): number | null {
  let s = (t ?? '').trim().replace(/[\s$%]/g, '');
  if (!s) return null;
  const neg = s.startsWith('-');
  if (neg) s = s.slice(1);
  const coma = s.lastIndexOf(','), punto = s.lastIndexOf('.');
  if (coma >= 0 && punto >= 0) s = coma > punto ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (coma >= 0) s = s.split(',').length > 2 ? s.replace(/,/g, '') : s.replace(',', '.');
  else if (punto >= 0 && (s.split('.').length > 2 || (miles && /^\d{1,3}(\.\d{3})+$/.test(s)))) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return neg ? -n : n;
}

function entero(t: string): number | null {
  const s = (t ?? '').trim();
  return /^\d{1,3}$/.test(s) ? Number(s) : null;
}

function ordenHasta(h: string): number { const n = numero(h, true); return h.trim() && n !== null ? n : Number.MAX_SAFE_INTEGER; }

/** Expresión del XML según ExogenaService: null si es válida; si no, el motivo. */
export function validarExpr(expr: string, cabecera: boolean, columnas: string[]): string | null {
  const x = (expr ?? '').trim();
  if (!x) return 'falta la expresión';
  if (x.startsWith('=')) return null;
  if (GLOBALES_XML.includes(x)) return null;
  const deFila = x === 'concepto' || x.startsWith('tercero.') || x.startsWith('valor.');
  if (deFila && cabecera) return 'en la cabecera solo sirven anio, formato, version, total, filas, hoy o =texto';
  if (x === 'concepto') return null;
  if (x.startsWith('tercero.')) return CAMPOS_TERCERO.includes(x.slice(8)) ? null : `«${x.slice(8)}» no es un campo del tercero`;
  if (x.startsWith('valor.')) return columnas.includes(x.slice(6)) ? null : `la columna «${x.slice(6)}» no existe`;
  return `«${x}» no es una expresión válida (use concepto, tercero.<campo>, valor.<columna>, =texto, anio, formato, version, total, filas u hoy)`;
}

/** Posición del error de JSON.parse → «línea L, columna C». */
function errorDeJson(t: string): string | null {
  try { JSON.parse(t); return null; } catch (err) {
    const msg = (err as Error).message;
    const m = /position (\d+)/.exec(msg);
    let donde = '';
    if (m) {
      const pos = Number(m[1]);
      const antes = t.slice(0, pos).split('\n');
      donde = ` (línea ${antes.length}, columna ${antes[antes.length - 1].length + 1})`;
    }
    const sinPos = msg.replace(/\s*in JSON at position \d+.*$/, '').replace(/\s*\(line \d+ column \d+\)/, '');
    return `JSON inválido${donde}: ${traducirJson(sinPos)}`;
  }
}

function traducirJson(m: string): string {
  if (/Unexpected end of JSON input/i.test(m)) return 'el texto termina antes de tiempo (falta cerrar una llave o un corchete)';
  if (/Expected ',' or '}'/i.test(m)) return 'falta una coma o la llave de cierre';
  if (/Expected ',' or '\]'/i.test(m)) return 'falta una coma o el corchete de cierre';
  if (/Expected double-quoted property name/i.test(m)) return 'los nombres de campo van entre comillas dobles (¿sobra una coma?)';
  if (/Unexpected token/i.test(m)) return m.replace(/Unexpected token/i, 'carácter inesperado');
  return m;
}

function escaparHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

/** XML de muestra con dos filas ficticias (solo para ver la estructura). */
function ejemploXml(m: Exo, formato: string): string {
  const xm = m.xml;
  if (!xm.raiz.trim()) return '';
  const muestra = (i: number): Record<string, string> => ({
    tipo_documento: '31', numero: i ? '800234567' : '900123456', dv: i ? '1' : '7', nombre: i ? 'Proveedora Ejemplo SAS' : 'Cliente Ejemplo SAS',
    razon_social: i ? 'Proveedora Ejemplo SAS' : 'Cliente Ejemplo SAS', primer_apellido: '', segundo_apellido: '', primer_nombre: '', otros_nombres: '',
    direccion: 'Cra 7 # 10-20', departamento: '11', municipio: '001', pais: '169',
  });
  const evaluar = (expr: string, fila: number | null): string => {
    const x = expr.trim();
    if (x.startsWith('=')) return x.slice(1);
    switch (x) {
      case 'anio': return String(new Date().getFullYear() - 1);
      case 'formato': return formato;
      case 'version': return m.version;
      case 'total': return '12500000';
      case 'filas': return '2';
      case 'hoy': return new Date().toISOString().slice(0, 10);
    }
    if (fila === null) return '';
    if (x === 'concepto') return m.conceptos[0]?.codigo || '5001';
    if (x.startsWith('tercero.')) return muestra(fila)[x.slice(8)] ?? '';
    if (x.startsWith('valor.')) return fila ? '4500000' : '8000000';
    return '';
  };
  const attrs = (ps: Par[], fila: number | null) => ps.filter(p => p.nombre.trim()).map(p => {
    const v = evaluar(p.expr, fila);
    return v ? ` ${p.nombre.trim()}="${v.replace(/"/g, '&quot;')}"` : '';
  }).join('');
  let s = `<?xml version="1.0" encoding="UTF-8"?>\n<${xm.raiz.trim()}>\n`;
  if (xm.cabElemento.trim()) s += `  <${xm.cabElemento.trim()}${attrs(xm.cab, null)}/>\n`;
  for (const i of [0, 1]) s += `  <${xm.fila.trim() || 'fila'}${attrs(xm.atr, i)}/>\n`;
  return s + `</${xm.raiz.trim()}>`;
}
