import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

import { PanelPersona, TipoOperacion, cupoDescontandoEjecutado } from '../../servicios/autorizaciones-api';
import { etiquetaSede, etiquetaTipo } from '../../utiles/etiquetas';
import { fechaCorta, pesos } from '../../utiles/formato';
import { LetreroModoPrueba } from '../../../modo-prueba/letrero-modo-prueba';

/** Cómo se dice el origen de una operación sacada después del desprendible. */
export function etiquetaOrigen(origen: string | null | undefined): string {
  const v = String(origen ?? '').toUpperCase();
  if (v === 'WEB' || v === 'MOSTRADOR') return 'Web';
  if (v === 'ESCRITORIO') return 'Escritorio';
  if (v === 'FERIA') return 'Feria';
  if (v === 'TIENDA' || v === 'TIENDA_ALIADA') return 'Tienda';
  return origen || '—';
}

/**
 * Lo que la cajera mira antes de autorizar: quién es la persona, cuánto cupo tiene AHORA y por
 * qué (tope, deuda, lo que tiene sin recoger, lo ejecutado que aún no baja del escritorio), qué
 * reglas no cumple y si hoy ya tuvo movimientos en otra sede.
 *
 * Es solo presentación: todo viene calculado del servidor en `GET /v2/personas/{doc}/panel`.
 * Aquí no se suma un tope ni se decide nada; la única resta es «con este valor le quedarían»,
 * que es una ayuda visual sobre el cupo que el servidor ya dio.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-autz-panel-persona',
  standalone: true,
  imports: [MatIconModule, LetreroModoPrueba],
  templateUrl: './panel-persona.html',
  styleUrls: [
    '../../../../treasury/styles/tesoreria-comun.css',
    '../../estilos/autorizaciones.css',
    './panel-persona.css',
  ],
})
export class PanelPersonaAutz {

  readonly panel = input.required<PanelPersona>();
  /** Tipo de operación de la pantalla: cambia el rótulo del cupo y la nota del fondo. */
  readonly tipo = input<TipoOperacion>('MERCADO');
  /** Hay un cambio de valor o cuotas esperando respuesta: el cupo que se ve es el anterior. */
  readonly recalculando = input(false);
  /** Valor que se está digitando, para mostrar cuánto le quedaría. */
  readonly montoSolicitado = input<number | null>(null);
  /** Aviso cuando no se pudo actualizar el panel (se sigue viendo el último que llegó). */
  readonly errorActualizacion = input<string | null>(null);

  readonly pesos = pesos;
  readonly fechaCorta = fechaCorta;
  readonly etiquetaTipo = etiquetaTipo;
  readonly etiquetaOrigen = etiquetaOrigen;

  readonly persona = computed(() => this.panel().persona ?? null);
  readonly cupo = computed(() => this.panel().cupo ?? null);
  readonly fondo = computed(() => this.panel().fondo ?? null);

  readonly esPrestamo = computed(() => this.tipo() === 'CALAMIDAD' || this.tipo() === 'PROGRAMADO');

  /**
   * Préstamo para alguien que ahorra en el fondo de empleados y el servidor dijo «no»: se dice en
   * rojo y arriba, con el motivo del servidor. Quién puede y quién no lo decide el motor, no la pantalla.
   */
  readonly fondoSinPrestamo = computed(() =>
    this.esPrestamo() && !!this.fondo()?.pertenece && this.cupo()?.aprobado === false);

  readonly rotuloCupo = computed(() =>
    this.esPrestamo() ? 'Cupo disponible para préstamo' : 'Cupo disponible para mercado');

  readonly cupoDisponible = computed(() => this.cupo()?.cupo_disponible ?? null);

  /**
   * Extensión manual del cupo de mercado (la ordenó gerencia) que el cupo ya incluye: se dice junto al
   * cupo, porque se gasta con esta autorización. `null` si el servidor no la manda.
   */
  readonly extension = computed(() => {
    const e = this.cupo()?.extension;
    if (!e || !(Number(e.monto) > 0)) return null;
    const detalles = [
      e.ordenado_por ? `ordenada por ${e.ordenado_por}` : '',
      e.vence_en ? `vence el ${fechaCorta(e.vence_en)}` : '',
    ].filter(Boolean).join(', ');
    return {
      titulo: `Incluye extensión de cupo de ${pesos(e.monto)}${detalles ? ` (${detalles})` : ''}. Se gasta con esta autorización.`,
      sinExtension: e.cupo_sin_extension ?? null,
    };
  });

  /**
   * Cómo se dice que las reglas no se cumplen. En bono y calamidad es un «no se puede»; en el
   * préstamo programado la solicitud se radica igual y esto queda como dictamen para quien estudia.
   */
  readonly rotuloNoAprobado = computed(() =>
    this.tipo() === 'PROGRAMADO' ? 'No cumple las condiciones de préstamo' : 'No se le puede autorizar');

  /**
   * Compras hechas en la web que aún no están en el saldo y que, por ahora, NO restan del cupo:
   * cuánto se llevó y cuánto le quedaría descontándolas. `null` si no aplica.
   */
  readonly sinReflejar = computed(() => {
    const c = this.cupo();
    const quedarian = cupoDescontandoEjecutado(c);
    return !c || quedarian === null ? null : { monto: c.ejecutado_sin_reflejar ?? 0, quedarian };
  });

  /** Compras web sin reflejar que YA están descontadas del cupo (opción «sí resta» encendida en el servidor). */
  readonly sinReflejarRestado = computed(() => {
    const c = this.cupo();
    const monto = Number(c?.ejecutado_sin_reflejar ?? 0);
    return c?.ejecutado_sin_reflejar_resta_cupo === true && monto > 0 ? monto : null;
  });

  readonly sinCupo = computed(() => {
    const c = this.cupo();
    if (!c) return false;
    return !c.aprobado || (c.cupo_disponible !== null && c.cupo_disponible <= 0);
  });

  /** Cuánto le quedaría si se autoriza lo digitado. `null` si no hay valor o no hay cupo conocido. */
  readonly leQuedaria = computed(() => {
    const cupo = this.cupoDisponible();
    const monto = this.montoSolicitado();
    if (cupo === null || !monto || monto <= 0) return null;
    return cupo - monto;
  });

  /** Reglas que la persona no cumple: primero las que bloquean. */
  readonly reglasIncumplidas = computed(() => {
    const reglas = (this.cupo()?.reglas ?? []).filter(r => r.bloquea || r.estado === 'NO_CUMPLE');
    return [...reglas].sort((a, b) => Number(b.bloquea) - Number(a.bloquea));
  });

  readonly advertencias = computed(() => this.cupo()?.advertencias ?? []);

  /**
   * R4-T1 (reunión 27-nov): de dónde sale la deuda que usa el cupo. `null` con un servidor anterior (la deuda es la
   * del escritorio y la pantalla se ve como antes).
   */
  readonly deudaVigente = computed(() => {
    const dv = this.cupo()?.deuda_vigente;
    if (!dv || typeof dv !== 'object') return null;
    const fuente = String(dv.fuente ?? '').toUpperCase();
    const posteriores = Array.isArray(dv.posteriores) ? dv.posteriores : [];
    const totalPosteriores = dv.total_posteriores ?? posteriores.reduce((t, o) => t + (Number(o.valor) || 0), 0);
    const liquidacion = Number(dv.deuda_liquidacion_anterior ?? 0);
    let resumen: string;
    if (fuente === 'DESDE_INGRESO') {
      const ingreso = fechaCorta(dv.ingreso_contrato ?? null);
      resumen = `Sin desprendible del contrato vigente${ingreso ? ` (ingreso ${ingreso})` : ''}: `
        + `sacado desde el ingreso ${pesos(totalPosteriores)} = deuda ${pesos(dv.deuda)}`;
    } else if (dv.resumen) {
      resumen = dv.resumen;
    } else if (dv.desprendible) {
      const d = dv.desprendible;
      const de = [d.periodo || d.concepto, d.generado_texto ? `generado ${d.generado_texto}` : ''].filter(Boolean).join(', ');
      resumen = `Saldo del desprendible${de ? ` ${de}` : ''}: ${pesos(d.saldo_total_final)} + sacado después: `
        + `${pesos(totalPosteriores)} = deuda ${pesos(dv.deuda)}`;
    } else {
      resumen = `Deuda ${pesos(dv.deuda)}`;
    }
    const cupo = this.cupo()?.cupo_disponible;
    return {
      fuente,
      respaldo: dv.respaldo_escritorio === true,
      motivoRespaldo: minusculaInicial(dv.motivo_respaldo) || 'no se pudo leer el último desprendible.',
      resumen,
      conCupo: cupo !== null && cupo !== undefined ? ` → cupo ${pesos(cupo)}` : '',
      liquidacionAnterior: Number.isFinite(liquidacion) && liquidacion > 0 ? liquidacion : null,
      posteriores,
      totalPosteriores,
      corte: dv.corte_texto ?? null,
      enlace: dv.desprendible?.enlace ?? null,
    };
  });

  /** Rótulo pequeño bajo la cifra de la deuda: de dónde sale. */
  readonly notaDeuda = computed(() => {
    const dv = this.deudaVigente();
    if (!dv) return '';
    if (dv.respaldo) return 'Del escritorio (respaldo)';
    return dv.fuente === 'DESPRENDIBLE' ? 'Desprendible + lo sacado después'
      : dv.fuente === 'DESDE_INGRESO' ? 'Sacado desde el ingreso' : 'Del escritorio';
  });

  /** Con la deuda del desprendible lo comprado sin reflejar ya está dentro (llega en 0): la cifra sobra. */
  readonly ocultarSinReflejar = computed(() => {
    const dv = this.deudaVigente();
    return !!dv && dv.fuente !== 'ESCRITORIO' && !dv.respaldo && !(Number(this.cupo()?.ejecutado_sin_reflejar ?? 0) > 0);
  });

  /** Movimientos de HOY: el caso de las dos compras el mismo día en puntos de venta distintos. */
  readonly hoy = computed(() => {
    const h = this.panel().hoy;
    if (!h || !h.cantidad) return null;
    return {
      cantidad: h.cantidad,
      monto: h.monto ?? null,
      sedes: (h.sedes ?? []).map(etiquetaSede).filter(s => s.length > 0),
    };
  });

  readonly ingreso = computed(() => {
    const p = this.persona();
    if (!p) return '';
    return fechaCorta(p.ingreso) || p.ingreso_texto || '';
  });
}

/** «No se pudo…» → «no se pudo…» para que siga la frase «Se usó el saldo del escritorio porque …». */
function minusculaInicial(t: string | null | undefined): string {
  const s = (t ?? '').trim();
  // Solo las palabras con que empiezan los motivos del servidor; un nombre propio («Drive») se deja como viene.
  return /^(No|Ingresó|Los|Las|El|La|Se)(?=\s)/.test(s) ? s.charAt(0).toLocaleLowerCase('es') + s.slice(1) : s;
}
