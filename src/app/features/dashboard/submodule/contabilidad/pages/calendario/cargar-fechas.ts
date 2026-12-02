import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, OnInit } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

import { FincoreApi } from '../../core/fincore-api.service';
import { fechaCorta, fechaHora } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';
import { DiaCivico, FechaIn, Identidad, Obligacion, PropuestaFechas, diaSemana, fechaDia, leerTablaFechas, textoAutoridad } from './calendario-util';

interface Regla { tipo: string; digitos?: number }

/** Resultado de POST /calendario/fechas: la tabla queda propuesta y no cambia ningún plazo todavía. */
interface ResultadoCarga {
  id: string;
  estado: 'PROPUESTA';
  fechas: number;
  mensaje: string;
}

/** `resultado` de confirmar una propuesta: cuántas fechas quedaron y el recálculo por empresa. */
interface ResultadoConfirmacion {
  fechas: number;
  recalculo: Record<string, { anio: number; creadas: number; recalculadas: number; sin_fecha: number; obligaciones_que_no_aplican: number }>;
}

const PERIODOS: Record<string, [number, number]> = {
  MENSUAL: [1, 12], BIMESTRAL: [1, 6], CUATRIMESTRAL: [1, 3], TRIMESTRAL: [1, 4], SEMESTRAL: [1, 2], ANUAL: [0, 0],
};

/**
 * Carga de la tabla oficial de vencimientos de una obligación (o de un plazo EXTRAORDINARIO que
 * gana sobre ella) [CAL-03]: se pega desde Excel, se revisa fila por fila y queda propuesta; otra
 * persona la confirma y solo entonces el servidor recalcula todas las empresas. Solo administradores
 * (el servidor responde 403 si no).
 */
@Component({
  selector: 'app-fin-cargar-fechas',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, NgTemplateOutlet],
  templateUrl: './cargar-fechas.html',
  styleUrls: ['../../styles/fin-comun.css', './cargar-fechas.css'],
  host: { '(document:keydown.escape)': 'cerrar.emit()' },
})
export class CargarFechas implements OnInit {
  private api = inject(FincoreApi);

  readonly obligaciones = input<Obligacion[]>([]);
  readonly anioInicial = input.required<number>();
  readonly obligacionInicial = input<string | null>(null);
  readonly festivos = input<Map<string, string>>(new Map());
  /** Solo para avisar: un día cívico no es festivo ni invalida la fecha. */
  readonly civicos = input<Map<string, DiaCivico>>(new Map());
  readonly identidad = input<Identidad | null>(null);
  /** Obligaciones con instancias SIN_FECHA (se ofrecen primero). */
  readonly pendientes = input<string[]>([]);

  readonly cerrar = output<void>();
  /** Cambian los plazos (se confirmó una propuesta) o hay una propuesta nueva: la pantalla recarga. */
  readonly cargado = output<void>();
  /** Año del formulario, para que la pantalla traiga sus días cívicos. */
  readonly anioElegido = output<number>();

  readonly obligacion = signal('');
  readonly anio = signal(new Date().getFullYear());
  readonly tipo = signal<'NORMAL' | 'EXTRAORDINARIO'>('NORMAL');
  readonly fuente = signal('');
  readonly validar = signal(false);
  readonly texto = signal('');
  readonly enviando = signal(false);
  readonly error = signal<string | null>(null);
  readonly resultado = signal<ResultadoCarga | null>(null);

  readonly propuestas = signal<PropuestaFechas[]>([]);
  readonly errorPropuestas = signal<string | null>(null);
  readonly ocupadaPropuesta = signal<string | null>(null);
  readonly filasAbiertas = signal<string | null>(null);
  readonly rechazando = signal<string | null>(null);
  readonly motivo = signal('');
  readonly confirmacion = signal<{ nombre: string; anio: number; resultado: ResultadoConfirmacion } | null>(null);

  readonly textoAutoridad = textoAutoridad;
  readonly fechaCorta = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly fechaDia = fechaDia;

  /** Solo las que tienen fechas que cargar (no las de «por evento»). */
  readonly opciones = computed(() => {
    const pend = new Set(this.pendientes());
    const lista = this.obligaciones().filter(o => o.periodicidad !== 'EVENTO');
    return {
      pendientes: lista.filter(o => pend.has(o.codigo)),
      otras: lista.filter(o => !pend.has(o.codigo)),
    };
  });
  readonly elegida = computed(() => this.obligaciones().find(o => o.codigo === this.obligacion()) ?? null);
  readonly regla = computed<Regla>(() => {
    try { return JSON.parse(this.elegida()?.regla_json ?? '{}') as Regla; } catch { return { tipo: '' }; }
  });
  readonly textoRegla = computed(() => {
    const r = this.regla();
    switch (r.tipo) {
      case 'TABLA_NIT': return r.digitos === 2 ? 'por los DOS últimos dígitos del NIT' : 'por el ÚLTIMO dígito del NIT';
      case 'FECHAS_EXPLICITAS': return 'con fechas explícitas (la misma para todos los NIT; municipio opcional)';
      case 'FECHA_FIJA': return 'con fecha fija por norma (solo tiene sentido cargar un plazo extraordinario)';
      case 'DIA_HABIL_MES_SIGUIENTE': return 'por día hábil del mes siguiente (parámetro; solo plazo extraordinario)';
      default: return '';
    }
  });
  readonly rangoPeriodos = computed(() => PERIODOS[this.elegida()?.periodicidad ?? ''] ?? [0, 12]);
  readonly ejemplo = computed(() => {
    const r = this.regla(), [p0] = this.rangoPeriodos(), a = this.anio();
    const mes = (n: number) => String(Math.min(12, n + 1)).padStart(2, '0');
    if (r.tipo === 'TABLA_NIT' && r.digitos === 2) return `${p0}\t01-02\t08/${mes(p0)}/${a}\n${p0}\t03-04\t09/${mes(p0)}/${a}\n${p0}\t05 a 06\t10/${mes(p0)}/${a}`;
    if (r.tipo === 'TABLA_NIT') return `${p0}\t1\t08/${mes(p0)}/${a}\n${p0}\t2\t09/${mes(p0)}/${a}\n${p0}\t3\t10/${mes(p0)}/${a}`;
    return `${p0}\t\t15/${mes(p0)}/${a}\n${p0 + 1}\t\t15/${mes(p0 + 1)}/${a}`;
  });

  readonly lineas = computed(() => leerTablaFechas(this.texto()));
  /** Revisión de cada fila contra la obligación elegida: período en rango, largo de los dígitos, día hábil. */
  readonly revision = computed(() => {
    const [pMin, pMax] = this.rangoPeriodos();
    const r = this.regla();
    const fest = this.festivos();
    const civ = this.civicos();
    return this.lineas().map(l => {
      let error = l.error;
      const avisos: string[] = [];
      for (const f of l.filas) {
        if (!error && (f.periodo < pMin || f.periodo > pMax)) error = `Periodo ${f.periodo} fuera de rango (${pMin}–${pMax} para ${this.elegida()?.periodicidad?.toLowerCase() ?? 'esta obligación'})`;
        // Una tabla puede mezclar uno y dos dígitos: al calcular manda la fila que case con el NIT.
        if (!error && r.tipo === 'TABLA_NIT' && this.tipo() === 'NORMAL' && f.digitos && f.digitos.length !== (r.digitos ?? 1)) {
          avisos.push(`la regla va por ${r.digitos === 2 ? 'dos dígitos' : 'un dígito'} y aquí hay filas con ${f.digitos.length === 2 ? 'dos' : 'uno'}: manda la fila que case con el NIT`);
        }
        if (!error && r.tipo === 'TABLA_NIT' && this.tipo() === 'NORMAL' && !f.digitos) error = 'Falta el dígito del NIT';
        if (!error && !f.fecha.startsWith(String(this.anio())) && !f.fecha.startsWith(String(this.anio() + 1))) avisos.push(`fecha fuera de ${this.anio()}–${this.anio() + 1}`);
        if (diaSemana(f.fecha) >= 5) avisos.push(`${fechaDia(f.fecha)} es fin de semana`);
        else if (fest.has(f.fecha)) avisos.push(`${fechaDia(f.fecha)} es festivo (${fest.get(f.fecha)})`);
        const dc = civ.get(f.fecha);
        if (dc) avisos.push(`${fechaDia(f.fecha)}: ${dc.confirmado ? 'día cívico, no hábil ante la DIAN' : 'posible día cívico, sin confirmar por la DIAN'}`);
      }
      return { ...l, error, avisos: [...new Set(avisos)] };
    });
  });
  readonly fechas = computed<FechaIn[]>(() => this.revision().filter(l => !l.error).flatMap(l => l.filas));
  readonly errores = computed(() => this.revision().filter(l => l.error).length);
  readonly puedeEnviar = computed(() => !!this.obligacion() && !!this.fuente().trim() && this.fechas().length > 0 && !this.errores() && !this.enviando());
  readonly resumenRecalculo = computed(() => Object.entries(this.confirmacion()?.resultado.recalculo ?? {}).map(([empresa, r]) => ({ empresa, ...r })));

  constructor() {
    effect(() => {
      const a = this.anio();
      if (a >= 2020 && a <= 2100) this.anioElegido.emit(a);
    });
  }

  ngOnInit(): void {
    this.anio.set(this.anioInicial());
    this.cargarPropuestas();
    const ini = this.obligacionInicial();
    const o = this.obligaciones().find(x => x.codigo === ini);
    if (o) {
      this.obligacion.set(o.codigo);
      if (o.norma) this.fuente.set(o.norma.replace(/\s*\((fechas|tabla)[^)]*\)\s*$/i, '').replace(/\s*\[VALIDAR[^\]]*\]\s*/gi, ' ').trim());
    }
  }

  elegir(codigo: string): void {
    this.obligacion.set(codigo);
    const o = this.elegida();
    if (o?.norma && !this.fuente().trim()) this.fuente.set(o.norma.replace(/\s*\((fechas|tabla)[^)]*\)\s*$/i, '').replace(/\s*\[VALIDAR[^\]]*\]\s*/gi, ' ').trim());
  }

  usarEjemplo(): void {
    this.texto.set(this.ejemplo());
  }

  enviar(): void {
    if (!this.puedeEnviar()) return;
    this.enviando.set(true);
    this.error.set(null);
    this.api.cargarFechasObligacion({
      obligacion: this.obligacion(), anio: this.anio(), tipo: this.tipo(), fechas: this.fechas(), fuente: this.fuente().trim(), validar: this.validar(),
    }).subscribe({
      next: r => { this.enviando.set(false); this.resultado.set(r as unknown as ResultadoCarga); this.cargarPropuestas(); },
      error: e => {
        this.enviando.set(false);
        this.error.set(e?.status === 403 ? mensajeError(e, 'Solo un administrador de Contabilidad puede cargar tablas de vencimientos') : mensajeError(e, 'No se pudieron cargar las fechas'));
      },
    });
  }

  // ── Propuestas por confirmar ───────────────────────────────────────────────
  private cargarPropuestas(): void {
    this.api.propuestasFechas().subscribe({
      next: ps => this.propuestas.set(ps as unknown as PropuestaFechas[]),
      error: e => this.errorPropuestas.set(mensajeError(e, 'No se pudieron cargar las propuestas')),
    });
  }

  nombreObligacion(codigo: string): string {
    return this.obligaciones().find(o => o.codigo === codigo)?.nombre ?? codigo;
  }

  filas(p: PropuestaFechas): FechaIn[] {
    if (Array.isArray(p.filas_json)) return p.filas_json;
    try { return JSON.parse(p.filas_json) as FechaIn[]; } catch { return []; }
  }

  /** Quien propone no confirma; el servidor lo exige igual. */
  esMia(p: PropuestaFechas): boolean {
    return !!p.propuesto_ref && p.propuesto_ref === this.identidad()?.ref;
  }

  confirmar(p: PropuestaFechas): void {
    this.ocupadaPropuesta.set(p.id);
    this.errorPropuestas.set(null);
    this.api.confirmarFechas(p.id).subscribe({
      next: r => {
        this.ocupadaPropuesta.set(null);
        this.confirmacion.set({ nombre: this.nombreObligacion(p.obligacion), anio: p.anio, resultado: r['resultado'] as ResultadoConfirmacion });
        this.cargarPropuestas();
        this.cargado.emit();
      },
      error: e => { this.ocupadaPropuesta.set(null); this.errorPropuestas.set(mensajeError(e, 'No se pudo confirmar la propuesta')); },
    });
  }

  pedirRechazo(p: PropuestaFechas): void {
    this.rechazando.set(p.id);
    this.motivo.set('');
  }

  rechazar(p: PropuestaFechas): void {
    const motivo = this.motivo().trim();
    if (!motivo) return;
    this.ocupadaPropuesta.set(p.id);
    this.errorPropuestas.set(null);
    this.api.rechazarFechas(p.id, motivo).subscribe({
      next: () => { this.ocupadaPropuesta.set(null); this.rechazando.set(null); this.cargarPropuestas(); },
      error: e => { this.ocupadaPropuesta.set(null); this.errorPropuestas.set(mensajeError(e, 'No se pudo rechazar la propuesta')); },
    });
  }
}
