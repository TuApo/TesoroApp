import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';

interface Ejemplo { nombre: string; descripcion: string; regla: unknown; datos: unknown; }

type Analisis = { ok: true; valor: unknown } | { ok: false; error: string };

interface ResultadoPrueba { resultado: unknown; verdadero: boolean; traza: string[]; }

const EJEMPLOS: Ejemplo[] = [
  {
    nombre: 'No es autorretenedor',
    descripcion: 'Condición de los conceptos de retención: solo se retiene si el tercero NO es autorretenedor.',
    regla: { '!': { var: 'tercero.autorretenedor' } },
    datos: { tercero: { autorretenedor: false, declarante: true }, operacion: { tipo: 'COMPRA', base: 600000 } },
  },
  {
    nombre: 'Base ≥ 10 UVT',
    descripcion: 'Compara la base con 10 UVT vigentes en la fecha (función uvt).',
    regla: { '>=': [{ var: 'operacion.base' }, { '*': [10, { uvt: ['2026-07-15'] }] }] },
    datos: { operacion: { base: 600000 } },
  },
  {
    nombre: 'Tarifa según declarante',
    descripcion: 'Toma la tarifa de la parametrización según el perfil del tercero (función param).',
    regla: { if: [{ var: 'tercero.declarante' }, { param: ['retencion.compras.tarifa_declarante', '2026-07-15'] }, { param: ['retencion.compras.tarifa_no_declarante', '2026-07-15'] }] },
    datos: { tercero: { declarante: true } },
  },
  {
    nombre: 'Valor de la retención',
    descripcion: 'Base × tarifa ÷ 100, redondeado al peso.',
    regla: { redondear_dian: [{ '/': [{ '*': [{ var: 'operacion.base' }, { var: 'tarifa' }] }, 100] }] },
    datos: { operacion: { base: 600000 }, tarifa: 2.5 },
  },
  {
    nombre: 'Responsabilidad O-15 en el RUT',
    descripcion: 'Lee la lista de responsabilidades del RUT (función tiene_responsabilidad).',
    regla: { tiene_responsabilidad: [{ var: 'tercero.responsabilidades' }, 'O-15'] },
    datos: { tercero: { responsabilidades: 'O-13,O-15' } },
  },
  {
    nombre: 'Vencimiento a 3 días hábiles',
    descripcion: 'Suma días hábiles con el calendario de festivos de Colombia.',
    regla: { sumar_habiles: ['2026-09-25', 3] },
    datos: {},
  },
];

/** Plantilla que se inserta al hacer clic en una función de dominio. */
const PLANTILLAS: Record<string, string> = {
  uvt: '{"uvt": ["2026-07-15"]}',
  smmlv: '{"smmlv": ["2026-07-15"]}',
  param: '{"param": ["general.uvt", "2026-07-15"]}',
  redondear_dian: '{"redondear_dian": [{"var": "valor"}]}',
  dias_habiles: '{"dias_habiles": ["2026-09-01", "2026-09-30"]}',
  sumar_habiles: '{"sumar_habiles": ["2026-09-25", 3]}',
  homologar: '{"homologar": ["tabla", {"var": "valor"}]}',
  tiene_responsabilidad: '{"tiene_responsabilidad": [{"var": "tercero.responsabilidades"}, "O-15"]}',
};

const OPERADORES: { op: string; ayuda: string }[] = [
  { op: 'var', ayuda: 'Lee un dato: {"var": "tercero.declarante"}' },
  { op: 'if', ayuda: 'Si / entonces / si no: {"if": [cond, a, b]}' },
  { op: 'and · or · !', ayuda: 'Lógica booleana' },
  { op: '== · != · > · >= · < · <=', ayuda: 'Comparaciones (<, <= admiten rango de 3)' },
  { op: '+ · - · * · / · %', ayuda: 'Aritmética exacta (decimal, sin redondeo binario)' },
  { op: 'max · min', ayuda: 'Mayor / menor de una lista' },
  { op: 'in · cat · substr', ayuda: 'Pertenencia y texto' },
  { op: 'map · filter · all · some · none · reduce', ayuda: 'Listas' },
  { op: 'missing · missing_some', ayuda: 'Qué datos faltan' },
];

function analizar(texto: string): Analisis {
  if (!texto.trim()) return { ok: false, error: 'Vacío' };
  try {
    return { ok: true, valor: JSON.parse(texto) };
  } catch (e) {
    const msg = (e as Error).message;
    const pos = /position (\d+)/.exec(msg);
    if (pos) {
      const hasta = texto.substring(0, Number(pos[1]));
      const linea = hasta.split('\n').length, col = hasta.length - hasta.lastIndexOf('\n');
      return { ok: false, error: `JSON inválido en la línea ${linea}, columna ${col}` };
    }
    return { ok: false, error: `JSON inválido: ${msg}` };
  }
}

/** Rutas "a.b.c" de las hojas de los datos de prueba, para insertar {"var": …} con un clic. */
function hojas(v: unknown, prefijo = ''): { ruta: string; valor: string }[] {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return prefijo ? [{ ruta: prefijo, valor: JSON.stringify(v) }] : [];
  return Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => hojas(x, prefijo ? `${prefijo}.${k}` : k));
}

function mensaje(e: unknown, defecto = 'No se pudo evaluar la regla'): string {
  const x = e as { status?: number; error?: { message?: string } | string | null };
  if (x?.status === 0) return 'No hay conexión con el servicio de contabilidad';
  if (x?.error && typeof x.error === 'object' && x.error.message) return x.error.message;
  if (typeof x?.error === 'string' && x.error) return x.error;
  return defecto;
}

/**
 * Sandbox de reglas JSONLogic [PAR-11]: evalúa una regla con datos de prueba en el servidor (con
 * las funciones de dominio de la empresa actual: uvt, param, días hábiles…) y muestra el resultado
 * y la traza paso a paso. No guarda ni modifica nada.
 */
@Component({
  selector: 'app-fin-reglas',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  templateUrl: './reglas.html',
  styleUrls: ['../../styles/fin-comun.css', './reglas.css'],
})
export class Reglas {
  private api = inject(FincoreApi);
  private ctx = inject(FincoreContexto);
  private route = inject(ActivatedRoute);
  private editorRegla = viewChild<ElementRef<HTMLTextAreaElement>>('editorRegla');

  readonly ejemplos = EJEMPLOS;
  readonly operadores = OPERADORES;

  readonly reglaTexto = signal(JSON.stringify(EJEMPLOS[0].regla, null, 2));
  readonly datosTexto = signal(JSON.stringify(EJEMPLOS[0].datos, null, 2));
  readonly ejemploActivo = signal<string | null>(EJEMPLOS[0].nombre);
  readonly origen = signal<string | null>(null);

  readonly regla = computed(() => analizar(this.reglaTexto()));
  readonly datos = computed(() => analizar(this.datosTexto()));
  readonly errorRegla = computed(() => { const r = this.regla(); return r.ok ? null : r.error; });
  readonly errorDatos = computed(() => { const d = this.datos(); return d.ok ? null : d.error; });
  readonly variables = computed(() => { const d = this.datos(); return d.ok ? hojas(d.valor).slice(0, 40) : []; });

  readonly funciones = signal<{ nombre: string; ayuda: string }[]>([]);
  /** null = cargando · '' = cargadas · texto = no se pudieron traer (antes quedaba un esqueleto para siempre). */
  readonly errorFunciones = signal<string | null>(null);
  readonly resultado = signal<ResultadoPrueba | null>(null);
  readonly probando = signal(false);
  readonly error = signal<string | null>(null);

  readonly resultadoTexto = computed(() => {
    const r = this.resultado();
    if (!r) return '';
    return typeof r.resultado === 'string' ? r.resultado : JSON.stringify(r.resultado, null, 2);
  });

  constructor() {
    const qp = this.route.snapshot.queryParamMap;
    const r = qp.get('regla'), d = qp.get('datos');
    if (r) { this.reglaTexto.set(bonito(r)); this.ejemploActivo.set(null); }
    if (d) this.datosTexto.set(bonito(d));
    if (qp.get('origen')) this.origen.set(qp.get('origen'));

    // Las funciones (param, homologar…) resuelven con la empresa actual: al cambiarla se vuelve a probar.
    effect(() => {
      const id = this.ctx.empresaId();
      untracked(() => {
        if (!id) return;
        if (!this.funciones().length) this.cargarFunciones();
        this.probar();
      });
    });
  }

  cargarFunciones(): void {
    this.errorFunciones.set(null);
    this.api.funcionesRegla().subscribe({
      next: f => this.funciones.set(Object.entries(f).map(([nombre, ayuda]) => ({ nombre, ayuda })).sort((a, b) => a.nombre.localeCompare(b.nombre))),
      error: e => this.errorFunciones.set(e?.status === 0 ? 'Sin conexión con el servicio de contabilidad.' : 'No se pudieron cargar las funciones de dominio.'),
    });
  }

  usarEjemplo(e: Ejemplo): void {
    this.reglaTexto.set(JSON.stringify(e.regla, null, 2));
    this.datosTexto.set(JSON.stringify(e.datos, null, 2));
    this.ejemploActivo.set(e.nombre);
    this.origen.set(null);
    this.resultado.set(null);
    this.error.set(null);
    this.probar();
  }

  formatear(): void {
    const r = this.regla(), d = this.datos();
    if (r.ok) this.reglaTexto.set(JSON.stringify(r.valor, null, 2));
    if (d.ok) this.datosTexto.set(JSON.stringify(d.valor, null, 2));
  }

  probar(): void {
    const r = this.regla(), d = this.datos();
    if (!r.ok || !d.ok || this.probando()) return;
    if (d.valor === null || typeof d.valor !== 'object' || Array.isArray(d.valor)) {
      this.error.set('Los datos de prueba deben ser un objeto JSON: { "tercero": { … } }');
      return;
    }
    this.probando.set(true);
    this.error.set(null);
    this.api.probarRegla(r.valor, d.valor).subscribe({
      next: x => { this.resultado.set(x); this.probando.set(false); },
      error: e => { this.resultado.set(null); this.error.set(mensaje(e)); this.probando.set(false); },
    });
  }

  /** Inserta texto en la posición del cursor del editor de la regla. */
  insertar(texto: string): void {
    const el = this.editorRegla()?.nativeElement;
    const actual = this.reglaTexto();
    const ini = el?.selectionStart ?? actual.length, fin = el?.selectionEnd ?? actual.length;
    this.reglaTexto.set(actual.substring(0, ini) + texto + actual.substring(fin));
    this.ejemploActivo.set(null);
    setTimeout(() => {
      if (!el) return;
      el.focus();
      el.setSelectionRange(ini, ini + texto.length);
    });
  }

  insertarFuncion(nombre: string): void {
    this.insertar(PLANTILLAS[nombre] ?? `{"${nombre}": []}`);
  }

  insertarVariable(ruta: string): void {
    this.insertar(`{"var": "${ruta}"}`);
  }

  escribirRegla(v: string): void {
    this.reglaTexto.set(v);
    this.ejemploActivo.set(null);
  }

  @HostListener('document:keydown', ['$event'])
  teclas(ev: KeyboardEvent): void {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
      ev.preventDefault();
      this.probar();
    } else if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && ev.key.toLowerCase() === 'f') {
      ev.preventDefault();
      this.formatear();
    }
  }
}

function bonito(texto: string): string {
  try { return JSON.stringify(JSON.parse(texto), null, 2); } catch { return texto; }
}
