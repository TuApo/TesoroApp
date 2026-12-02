import { ChangeDetectionStrategy, Component, OnInit, computed, inject, output, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';

import { leerErrorApi } from '../../autorizaciones/utiles/errores';
import { conMiles, fechaCorta, fechaHora, pesos } from '../../autorizaciones/utiles/formato';
import { LetreroModoPrueba } from '../../modo-prueba/letrero-modo-prueba';
import { Decision, DecisionesApi, DecisionesReunion as RespuestaDecisiones } from './decisiones-api';

/** Lo que se va a cambiar, esperando que alguien lo confirme con un motivo. */
interface CambioPendiente {
  clave: string;
  titulo: string;
  antes: string;
  despues: string;
  impacto: string;
  /** D3 va por el endpoint de productos especiales, que no guarda motivo (queda en la auditoría). */
  pideMotivo: boolean;
  ejecutar: (motivo: string) => Promise<unknown>;
}

export const OPCIONES_FONDO = [
  {
    valor: 'SUMAR', titulo: 'Sumar las dos columnas (como hoy)',
    explica: 'La deuda cuenta el fondo de empleados de las dos columnas, igual que el programa de escritorio. No cambia ningún cupo.',
  },
  {
    valor: 'UNA_VEZ', titulo: 'Contar el fondo una sola vez',
    explica: 'Si la persona tiene fondo en las dos columnas, se cuenta solo la mayor. Corrige el doble conteo.',
  },
  {
    valor: 'NO_CONTAR', titulo: 'No contar el fondo',
    explica: 'El fondo de empleados no resta cupo de tesorería. Es lo que coincide con el desprendible.',
  },
] as const;

/**
 * «Decisiones pendientes de la reunión» (ronda 2, 24-nov), dentro de Condiciones de topes. Para Nathalia, gerencia y
 * administración: cada decisión abierta del 20-nov con su valor de hoy, las opciones en lenguaje sencillo y lo que se
 * midió. Nada cambia solo: elegir una opción pide confirmar con un motivo y usa el endpoint de parámetros de siempre.
 *
 * D1 («Aplicar saldos») no se enciende desde aquí: sin el parche del ETL la sincronización con el escritorio deja de
 * traerles cambios a esas personas, y la plataforma no puede comprobar si el parche está instalado.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-decisiones-reunion',
  standalone: true,
  imports: [MatIconModule, LetreroModoPrueba],
  templateUrl: './decisiones-reunion.html',
  styleUrls: ['../../../treasury/styles/tesoreria-comun.css', './decisiones-reunion.css'],
})
export class DecisionesReunion implements OnInit {

  private readonly api = inject(DecisionesApi);

  /** Pide ir a la pestaña «Productos especiales» (listado y fotos). */
  readonly irAEspeciales = output<void>();

  readonly datos = signal<RespuestaDecisiones | null>(null);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly sinPermiso = signal(false);

  readonly pendiente = signal<CambioPendiente | null>(null);
  readonly motivo = signal('');
  readonly enviando = signal(false);
  readonly errorCambio = signal<string | null>(null);
  readonly hecho = signal<string | null>(null);

  /** Lo escrito en los campos de D3 (texto tal cual; vacío = sin cambio). */
  readonly propuestaTope = signal('');
  readonly propuestaCuotas = signal('');
  readonly propuestaDias = signal('');

  readonly d1 = computed(() => this.decision('D1'));
  readonly d2 = computed(() => this.decision('D2'));
  readonly d3 = computed(() => this.decision('D3'));
  readonly t10 = computed(() => this.decision('T10'));

  readonly aplicarEncendido = computed(() => this.esSi(this.d1()?.valor_actual));
  readonly modoFondo = computed(() => String(this.d2()?.valor_actual ?? 'SUMAR').toUpperCase());
  readonly escritorioPorDia = computed(() => {
    const dias = (this.d1()?.medicion?.autorizaciones_por_dia ?? []) as Array<{ escritorio: number; web: number }>;
    const habiles = dias.filter(d => Number(d.escritorio) + Number(d.web) > 0);
    if (!habiles.length) return null;
    const total = habiles.reduce((s, d) => s + Number(d.escritorio || 0), 0);
    const web = habiles.reduce((s, d) => s + Number(d.web || 0), 0);
    return { dias: habiles.length, promedio: Math.round(total / habiles.length), web, maximo: Math.max(...habiles.map(d => Number(d.escritorio || 0))) };
  });

  readonly opcionesFondo = OPCIONES_FONDO;
  readonly pesos = pesos;
  readonly conMiles = conMiles;
  readonly fechaHora = fechaHora;
  readonly fechaCorta = fechaCorta;

  ngOnInit(): void {
    void this.cargar();
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const d = await firstValueFrom(this.api.todas());
      this.datos.set(d);
      this.sinPermiso.set(false);
      this.reiniciarPropuestas();
    } catch (e) {
      if (e instanceof HttpErrorResponse && e.status === 403) {
        this.sinPermiso.set(true);
      } else {
        this.error.set(leerErrorApi(e, 'No se pudieron leer las decisiones. Inténtalo de nuevo.').mensaje);
      }
    } finally {
      this.cargando.set(false);
    }
  }

  parametro(d: Decision | null, codigo: string) {
    return d?.parametros.find(p => p.codigo === codigo) ?? null;
  }

  valorNumero(d: Decision | null, codigo: string): number | null {
    const v = this.parametro(d, codigo)?.valor;
    const n = v === null || v === undefined || v === '' ? NaN : Number(v);
    return Number.isFinite(n) ? n : null;
  }

  // ── D1 ────────────────────────────────────────────────────────────────────────────────────────

  /** Solo apagar: encender va con el parche del ETL, en el servidor. */
  pedirApagarD1(): void {
    if (!this.aplicarEncendido()) return;
    this.abrir({
      clave: 'D1', titulo: '«Aplicar saldos» desde la web', antes: 'Encendido', despues: 'Apagado', pideMotivo: true,
      impacto: 'La carga de saldos de la web vuelve a solo cruzar y mostrar: no cambia el saldo de nadie. Lo ya aplicado se queda como está.',
      ejecutar: motivo => firstValueFrom(this.api.cambiarParametro('SALDOS_APLICAR_WEB', 'no', motivo)),
    });
  }

  // ── D2 ────────────────────────────────────────────────────────────────────────────────────────

  impactoFondo(valor: string): string {
    const d = this.d2();
    const m = d?.medicion;
    const c = d?.medicion_cupo;
    if (valor === 'SUMAR') return 'Nada cambia: es como funciona hoy la web y el escritorio.';
    const cupo = valor === 'UNA_VEZ' ? c?.UNA_VEZ : c?.NO_CONTAR;
    const baja = valor === 'UNA_VEZ' ? m?.deuda_baja_con_una_vez : m?.deuda_baja_con_no_contar;
    const partes: string[] = [];
    if (baja !== null && baja !== undefined) partes.push(`La deuda de los activos baja ${pesos(baja)} en total.`);
    if (cupo) {
      partes.push(`${conMiles(cupo.cupos_que_suben)} personas suben de cupo (${pesos(cupo.total_que_sube)} en total, `
        + `${pesos(cupo.promedio_que_sube)} en promedio) y ${conMiles(cupo.pasan_de_cero_a_tener_cupo)} pasan de no tener cupo a tenerlo.`);
    }
    return partes.join(' ');
  }

  deudaDelCaso(valor: string): number | null {
    const c = this.d2()?.caso;
    if (!c) return null;
    return valor === 'UNA_VEZ' ? c.deuda_UNA_VEZ : valor === 'NO_CONTAR' ? c.deuda_NO_CONTAR : c.deuda_SUMAR;
  }

  pedirModoFondo(valor: string): void {
    if (valor === this.modoFondo()) return;
    const antes = OPCIONES_FONDO.find(o => o.valor === this.modoFondo())?.titulo ?? this.modoFondo();
    const despues = OPCIONES_FONDO.find(o => o.valor === valor)?.titulo ?? valor;
    this.abrir({
      clave: 'D2', titulo: 'Fondo de empleados en la deuda del cupo', antes, despues, pideMotivo: true,
      impacto: 'Cambia el cupo del bono desde la siguiente consulta, sin redesplegar. ' + this.impactoFondo(valor),
      ejecutar: motivo => firstValueFrom(this.api.cambiarParametro('DEUDA_FONDO_MODO', valor, motivo)),
    });
  }

  // ── D3 ────────────────────────────────────────────────────────────────────────────────────────

  readonly cambiosD3 = computed(() => {
    const d = this.d3();
    const leer = (t: string) => {
      const limpio = t.replace(/[.\s$]/g, '').replace(',', '.');
      if (!limpio) return null;
      const n = Number(limpio);
      return Number.isFinite(n) ? n : NaN;
    };
    const tope = leer(this.propuestaTope());
    const cuotas = leer(this.propuestaCuotas());
    const dias = leer(this.propuestaDias());
    const actual = {
      tope: this.valorNumero(d, 'PRODUCTO_ESPECIAL_TOPE'),
      cuotas: this.valorNumero(d, 'PRODUCTO_ESPECIAL_CUOTAS_MAXIMAS'),
      dias: this.valorNumero(d, 'PRODUCTO_ESPECIAL_DIAS_MINIMOS'),
    };
    const errores: string[] = [];
    if (tope !== null && (Number.isNaN(tope) || tope < 0 || tope % 10000 !== 0)) errores.push('El tope va en pesos, en múltiplos de 10.000.');
    if (cuotas !== null && (Number.isNaN(cuotas) || !Number.isInteger(cuotas) || cuotas < 2 || cuotas > 24)) errores.push('Las cuotas van de 2 a 24.');
    if (dias !== null && (Number.isNaN(dias) || !Number.isInteger(dias) || dias < 0 || dias > 3650)) errores.push('Los días van de 0 a 3650.');
    const cambio: { tope?: number; cuotas_maximas?: number; dias_minimos?: number } = {};
    if (tope !== null && !Number.isNaN(tope) && tope !== actual.tope) cambio.tope = tope;
    if (cuotas !== null && !Number.isNaN(cuotas) && cuotas !== actual.cuotas) cambio.cuotas_maximas = cuotas;
    if (dias !== null && !Number.isNaN(dias) && dias !== actual.dias) cambio.dias_minimos = dias;
    return { errores, cambio, hay: Object.keys(cambio).length > 0, actual };
  });

  pedirCambioD3(): void {
    const c = this.cambiosD3();
    if (!c.hay || c.errores.length) return;
    const antes: string[] = [];
    const despues: string[] = [];
    if (c.cambio.tope !== undefined) { antes.push(`tope ${pesos(c.actual.tope)}`); despues.push(`tope ${pesos(c.cambio.tope)}`); }
    if (c.cambio.cuotas_maximas !== undefined) { antes.push(`${c.actual.cuotas} cuotas`); despues.push(`${c.cambio.cuotas_maximas} cuotas`); }
    if (c.cambio.dias_minimos !== undefined) { antes.push(`${c.actual.dias} días`); despues.push(`${c.cambio.dias_minimos} días`); }
    this.abrir({
      clave: 'D3', titulo: 'Producto especial', antes: antes.join(' · '), despues: despues.join(' · '), pideMotivo: false,
      impacto: 'Aplica a los bonos de producto especial que se autoricen desde ahora. Queda en la auditoría con tu usuario.',
      ejecutar: () => firstValueFrom(this.api.cambiarProductoEspecial(c.cambio)),
    });
  }

  // ── Confirmación ──────────────────────────────────────────────────────────────────────────────

  readonly motivoValido = computed(() => !this.pendiente()?.pideMotivo || this.motivo().trim().length >= 10);

  cancelar(): void {
    this.pendiente.set(null);
    this.motivo.set('');
    this.errorCambio.set(null);
  }

  async confirmar(): Promise<void> {
    const p = this.pendiente();
    if (!p || this.enviando() || !this.motivoValido()) return;
    this.enviando.set(true);
    this.errorCambio.set(null);
    try {
      const motivo = `Decisión ${p.clave} de la reunión: ${this.motivo().trim() || 'cambio confirmado en la reunión'}`;
      await p.ejecutar(motivo);
      // Constancia con el motivo (si falla, el cambio ya quedó: no se repite ni se avisa como error).
      await firstValueFrom(this.api.registrar({ clave: p.clave, antes: p.antes, despues: p.despues, motivo })).catch(() => null);
      this.hecho.set(`${p.clave} · ${p.titulo}: quedó en «${p.despues}».`);
      this.pendiente.set(null);
      this.motivo.set('');
      await this.cargar();
    } catch (e) {
      this.errorCambio.set(leerErrorApi(e, 'No se pudo guardar el cambio. No cambió nada.').mensaje);
    } finally {
      this.enviando.set(false);
    }
  }

  private abrir(c: CambioPendiente): void {
    this.hecho.set(null);
    this.errorCambio.set(null);
    this.motivo.set('');
    this.pendiente.set(c);
  }

  private reiniciarPropuestas(): void {
    this.propuestaTope.set('');
    this.propuestaCuotas.set('');
    this.propuestaDias.set('');
  }

  private decision(clave: string): Decision | null {
    return this.datos()?.decisiones.find(d => d.clave === clave) ?? null;
  }

  private esSi(v: string | null | undefined): boolean {
    return ['si', 'sí', 'true', '1', 'on'].includes(String(v ?? '').trim().toLowerCase());
  }
}
