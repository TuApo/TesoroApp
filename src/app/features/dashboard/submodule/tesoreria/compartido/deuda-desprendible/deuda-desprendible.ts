import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { Observable, Subscription } from 'rxjs';

import { environment } from '@/environments/environment';
import type { DesprendibleDeuda, OperacionPosterior } from '../../autorizaciones/servicios/autorizaciones-api';
import { leerErrorApi } from '../../autorizaciones/utiles/errores';
import { etiquetaTipo } from '../../autorizaciones/utiles/etiquetas';
import { fechaCorta, fechaHora, pesos } from '../../autorizaciones/utiles/formato';
import { LetreroModoPrueba } from '../../modo-prueba/letrero-modo-prueba';

/** Una operación ejecutada después del corte del desprendible (cuenta en la deuda por su valor EJECUTADO). */
export interface BonoPosterior {
  id: number;
  codigo_autorizacion: string | null;
  codigo_ejecucion: string | null;
  origen: string;
  tipo: string | null;
  valor_ejecutado: number | null;
  ejecutado_en: string | null;
}

/**
 * `GET /gestion_tesoreria/v2/saldos/desprendibles/{cedula}/deuda` (T-A7, reunión 24-nov). Desde R4-T1 (27-nov) trae
 * además, en la raíz, las claves de la deuda vigente (contrato `r4-motor-contrato.md` §1b): todas opcionales, un
 * servidor anterior no las manda.
 */
export interface DeudaDesprendible {
  cedula: string;
  modo_prueba: boolean;
  estado: string | null;
  mensaje: string | null;
  en_tesoreria: boolean;
  escritorio: { numero_documento: string; activo: boolean; columnas: Record<string, number>; deuda_total: number } | null;
  desprendible: (DesprendibleDeuda & { fecha_subida: string | null }) | null;
  corte: string | null;
  corte_texto: string | null;
  bonos_posteriores?: BonoPosterior[] | null;
  total_bonos_posteriores?: number | null;
  deuda: number | null;
  diferencia_con_escritorio: number | null;
  explicacion?: string[] | null;
  // ── R4-T1 (27-nov) ──
  fuente?: 'DESPRENDIBLE' | 'DESDE_INGRESO' | 'ESCRITORIO' | string | null;
  respaldo_escritorio?: boolean | null;
  motivo_respaldo?: string | null;
  posteriores?: OperacionPosterior[] | null;
  total_posteriores?: number | null;
  deuda_liquidacion_anterior?: number | null;
  deuda_escritorio?: number | null;
  resumen?: string | null;
  ingreso_contrato?: string | null;
  /** Para MERCADO: el tope, lo autorizado sin recoger y el cupo que salen de ESTA deuda. */
  tope?: number | null;
  cupo?: number | null;
  comprometido_pendiente?: number | null;
}

export function deudaSegunDesprendible(http: HttpClient, cedula: string): Observable<DeudaDesprendible> {
  return http.get<DeudaDesprendible>(
    `${environment.apiUrl}/gestion_tesoreria/v2/saldos/desprendibles/${encodeURIComponent(cedula)}/deuda`);
}

/** Una fila de «lo sacado después», venga en la forma nueva (`posteriores`) o en la de T-A7 (`bonos_posteriores`). */
interface FilaPosterior {
  id: number;
  fecha: string;
  codigo: string;
  ejecucion: string | null;
  tipo: string;
  origen: string;
  valor: number | null;
}

/** `WEB`/`MOSTRADOR` → Web, etc. */
function origenLegible(o: string | null | undefined): string {
  const v = String(o ?? '').toUpperCase();
  if (v === 'ESCRITORIO') return 'Escritorio';
  if (v === 'MOSTRADOR' || v === 'WEB') return 'Web';
  if (v === 'FERIA') return 'Feria';
  if (v === 'TIENDA_ALIADA' || v === 'TIENDA') return 'Tienda';
  return o || '—';
}

/**
 * La deuda como la cuenta tesorería — saldo del último desprendible de nómina + lo EJECUTADO después — junto a la que
 * suma el escritorio, con la explicación de la diferencia (T-A7, 24-nov). Va en el Bono mercado (también cuando la
 * persona no está en tesorería) y en Consulta › Desprendibles. Solo lee.
 *
 * R4-T1 (27-nov): cuando el servidor dice `fuente` ≠ `ESCRITORIO`, ESTA es la deuda con la que se calcula el cupo
 * (ya no es solo informativa). Con `plegada` (el panel del Bono mercado ya pinta la deuda) queda como detalle cerrado
 * y no consulta nada hasta que se abre.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-deuda-desprendible',
  standalone: true,
  imports: [MatIconModule, LetreroModoPrueba, NgTemplateOutlet],
  template: `
    @if (cedula()) {
      @if (plegada()) {
        <details class="tsr-tarjeta dd dd-plegada" (toggle)="abierta.set($any($event.target).open)">
          <summary class="dd-resumen-plegado">
            <mat-icon>receipt_long</mat-icon> Detalle de la deuda según el último desprendible
          </summary>
          @if (abierta()) { <ng-container [ngTemplateOutlet]="contenido" /> }
        </details>
      } @else {
        <section class="tsr-tarjeta dd" aria-labelledby="dd-titulo" [attr.aria-busy]="cargando()">
          <header class="dd-cabecera">
            <h2 id="dd-titulo"><mat-icon>receipt_long</mat-icon> Deuda según el último desprendible</h2>
            @if (d(); as x) {
              @if (x.deuda !== null) {
                <span class="dd-cifra" aria-label="Deuda según el desprendible">{{ pesos(x.deuda) }}</span>
              }
            }
          </header>
          <ng-container [ngTemplateOutlet]="contenido" />
        </section>
      }
    }

    <ng-template #contenido>
      <app-tes-modo-prueba [compacto]="true" [detalle]="textoModoPrueba()" />

      @if (cargando()) {
        <p class="dd-nota" role="status">Leyendo el último desprendible…</p>
      } @else if (error(); as e) {
        <p class="dd-nota dd-nota--error" role="alert">{{ e }}
          <button type="button" class="tsr-boton pequeno" (click)="reintentar()"><mat-icon>refresh</mat-icon> Reintentar</button></p>
      } @else if (d(); as x) {
        @if (x.respaldo_escritorio) {
          <div class="tsr-alerta aviso dd-respaldo" role="alert">
            <mat-icon>sync_problem</mat-icon>
            <div><span class="titulo">Se usó el saldo del escritorio porque {{ minuscula(x.motivo_respaldo) || 'no se pudo leer el último desprendible.' }}</span></div>
          </div>
        }
        @if (x.resumen) {
          <p class="dd-resumen">{{ x.resumen }}@if (x.cupo !== null && x.cupo !== undefined) { <strong> → cupo {{ pesos(x.cupo) }}</strong> }</p>
        }
        @if (x.desprendible; as dp) {
          <dl class="dd-cuenta">
            <div><dt>Saldo del desprendible</dt>
              <dd>{{ pesos(dp.saldo_total_final) }} <small>{{ textoDesprendible() }}</small></dd></div>
            <div><dt>Ejecutado después</dt>
              <dd>{{ pesos(totalPosteriores()) }} <small>{{ filas().length }}
                {{ filas().length === 1 ? 'operación' : 'operaciones' }} desde el {{ x.corte_texto }}</small></dd></div>
            @if (liquidacionAnterior(); as liq) {
              <div class="dd-liquidacion"><dt>Liquidación anterior</dt>
                <dd>{{ pesos(liq) }} <small>saldo negativo de una liquidación anterior</small></dd></div>
            }
            <div class="dd-total"><dt>{{ calculaElCupo() ? 'Deuda con la que se calcula el cupo' : 'Deuda según el desprendible' }}</dt><dd>{{ pesos(x.deuda) }}</dd></div>
            @if (deudaEscritorio() !== null) {
              <div class="dd-escritorio" [class.dd-difiere]="difiereDelEscritorio()">
                <dt>Deuda en el escritorio</dt><dd>{{ pesos(deudaEscritorio()) }}</dd></div>
            }
          </dl>
        } @else if (x.fuente === 'DESDE_INGRESO') {
          <dl class="dd-cuenta">
            <div><dt>Sin desprendible del contrato vigente</dt>
              <dd>{{ pesos(totalPosteriores()) }} <small>sacado desde el ingreso{{ x.ingreso_contrato ? ' (' + fechaCorta(x.ingreso_contrato) + ')' : '' }}</small></dd></div>
            @if (liquidacionAnterior(); as liq) {
              <div class="dd-liquidacion"><dt>Liquidación anterior</dt><dd>{{ pesos(liq) }}</dd></div>
            }
            <div class="dd-total"><dt>Deuda con la que se calcula el cupo</dt><dd>{{ pesos(x.deuda) }}</dd></div>
            @if (deudaEscritorio() !== null) {
              <div class="dd-escritorio" [class.dd-difiere]="difiereDelEscritorio()">
                <dt>Deuda en el escritorio</dt><dd>{{ pesos(deudaEscritorio()) }}</dd></div>
            }
          </dl>
        }
        @if (cupoDelMercado(); as cm) {
          <p class="dd-cupo">Tope {{ pesos(cm.tope) }} − deuda {{ pesos(x.deuda) }}
            @if (cm.pendiente) { − autorizado sin recoger {{ pesos(cm.pendiente) }} } = <strong>cupo {{ pesos(cm.cupo) }}</strong></p>
        }
        @if (x.explicacion?.length) {
          <ul class="dd-explica">
            @for (t of x.explicacion; track $index) { <li>{{ t }}</li> }
          </ul>
        }
        @if (filas().length) {
          <details class="dd-bonos">
            <summary>Ver lo ejecutado después del desprendible ({{ pesos(totalPosteriores()) }})</summary>
            <div class="tsr-scroll">
              <table class="tsr-tabla dd-tabla">
                <thead><tr><th>Fecha</th><th>Código</th><th>Tipo</th><th>Origen</th><th class="num">Valor ejecutado</th></tr></thead>
                <tbody>
                  @for (b of filas(); track b.id) {
                    <tr>
                      <td>{{ b.fecha || '—' }}</td>
                      <td class="dd-mono">{{ b.codigo || '—' }}@if (b.ejecucion) { <small class="dd-ejecucion">{{ b.ejecucion }}</small> }</td>
                      <td>{{ b.tipo }}</td>
                      <td>{{ b.origen }}</td>
                      <td class="num">{{ pesos(b.valor) }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </details>
        }
        @if (x.desprendible?.enlace) {
          <a class="dd-enlace" [href]="x.desprendible!.enlace" target="_blank" rel="noopener">
            <mat-icon>open_in_new</mat-icon> Abrir el desprendible</a>
        }
      }
    </ng-template>
  `,
  styleUrls: ['../../../treasury/styles/tesoreria-comun.css'],
  styles: [`
    :host { display: block; }
    .dd { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
    .dd-plegada { gap: 0; }
    .dd-plegada[open] { gap: 10px; }
    .dd-resumen-plegado { cursor: pointer; font-weight: 600; font-size: 14px; display: flex; align-items: center; gap: 8px; color: var(--text-2); }
    .dd-plegada[open] .dd-resumen-plegado { margin-bottom: 10px; }
    .dd-cabecera { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
    .dd-cabecera h2 { margin: 0; font-size: 15px; display: flex; align-items: center; gap: 8px; }
    .dd-cifra { font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--text); }
    .dd-nota { margin: 0; color: var(--muted); font-size: 13.5px; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .dd-nota--error { color: var(--danger-fg); }
    .dd-resumen { margin: 0; font-size: 14px; line-height: 1.45; color: var(--text-2); overflow-wrap: anywhere; }
    .dd-resumen strong { color: var(--text); white-space: nowrap; }
    .dd-respaldo { margin: 0; }
    .dd-cuenta { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(190px, 100%), 1fr)); gap: 1px; margin: 0;
      background: var(--border); border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
    .dd-cuenta > div { background: var(--surface); padding: 10px 12px; min-width: 0; }
    .dd-cuenta dt { font-size: 11.5px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); font-weight: 600; }
    .dd-cuenta dd { margin: 4px 0 0; font-size: 17px; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--text); overflow-wrap: anywhere; }
    .dd-cuenta dd small { display: block; font-size: 12px; font-weight: 400; color: var(--muted); margin-top: 2px; }
    .dd-total { background: var(--info-bg) !important; }
    .dd-total dd { color: var(--info-fg); }
    .dd-liquidacion { background: var(--warn-bg) !important; }
    .dd-liquidacion dd { color: var(--warn-fg); }
    .dd-escritorio.dd-difiere { background: var(--warn-bg) !important; }
    .dd-escritorio.dd-difiere dd { color: var(--warn-fg); }
    /* Sobre los fondos de color, el rótulo va en --text-2: --muted queda en 3,3:1 en oscuro (auditor T-A10). */
    .dd-total dt, .dd-difiere dt, .dd-liquidacion dt, .dd-total dd small, .dd-difiere dd small, .dd-liquidacion dd small { color: var(--text-2); }
    .dd-cupo { margin: 0; font-size: 13.5px; color: var(--text-2); overflow-wrap: anywhere; }
    .dd-cupo strong { color: var(--text); }
    .dd-explica { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; font-size: 13.5px; color: var(--text-2); line-height: 1.45; }
    .dd-bonos summary { cursor: pointer; font-weight: 600; font-size: 13.5px; color: var(--text-2); }
    .dd-tabla { min-width: 520px; margin-top: 8px; }
    .dd-mono { font-family: var(--font-mono, ui-monospace, monospace); font-size: 12.5px; }
    .dd-ejecucion { display: block; color: var(--muted); font-size: 11.5px; }
    .dd-enlace { display: inline-flex; align-items: center; gap: 4px; font-size: 13px; color: var(--link, var(--info-fg)); font-weight: 600; }
    .dd-enlace mat-icon { font-size: 16px; width: 16px; height: 16px; }
  `],
})
export class DeudaDesprendibleTes {
  /** «No se pudo…» → «no se pudo…» (sigue a «… porque»). */
  minuscula(t: string | null | undefined): string {
    const s = (t ?? '').trim();
    return /^(No|Ingresó|Los|Las|El|La|Se)(?=\s)/.test(s) ? s.charAt(0).toLocaleLowerCase('es') + s.slice(1) : s;
  }

  private readonly http = inject(HttpClient);

  /** Cédula a consultar (con o sin la X). Cambiarla vuelve a consultar. */
  readonly cedula = input<string | null>(null);
  /**
   * R4-T1: la pantalla ya pinta la deuda (panel de la persona): la tarjeta queda como detalle cerrado y solo
   * consulta al abrirla (cada consulta lee el PDF del desprendible).
   */
  readonly plegada = input(false);

  readonly abierta = signal(false);
  readonly cargando = signal(false);
  readonly d = signal<DeudaDesprendible | null>(null);
  readonly error = signal<string | null>(null);
  readonly pesos = pesos;
  readonly fechaHora = fechaHora;
  readonly fechaCorta = fechaCorta;
  readonly hay = computed(() => !!this.d());

  /** R4-T1: con `fuente` ≠ ESCRITORIO (y sin respaldo) ESTA deuda calcula el cupo. Servidor anterior: no. */
  readonly calculaElCupo = computed(() => {
    const x = this.d();
    const fuente = String(x?.fuente ?? '').toUpperCase();
    return !!x && !!fuente && fuente !== 'ESCRITORIO' && x.respaldo_escritorio !== true;
  });

  /** El letrero dice si esta deuda es la del cupo o solo informativa (antes decía siempre lo segundo). */
  readonly textoModoPrueba = computed(() => {
    const x = this.d();
    const fuente = String(x?.fuente ?? '').toUpperCase();
    if (!x || !fuente) {
      return 'Regla de la reunión del 24-nov: saldo del último desprendible + lo ejecutado después. Se muestra para validarla; '
        + 'el cupo sigue saliendo del escritorio.';
    }
    if (x.respaldo_escritorio) {
      return 'No se pudo usar el desprendible: el cupo se calculó con el saldo del escritorio (ver el aviso).';
    }
    if (fuente === 'ESCRITORIO') {
      return 'Por parámetro (DEUDA_FUENTE = ESCRITORIO) el cupo se calcula con el saldo del escritorio; esta cuenta queda para comparar.';
    }
    return 'Regla de la reunión del 27-nov: esta es la deuda con la que se calcula el cupo del Bono mercado '
      + '(saldo del último desprendible + lo sacado después de su generación).';
  });

  /** «Nom. 01 al 15 de noviembre · periodo 1–15 nov 2026 · generado el 13/11/2026». */
  readonly textoDesprendible = computed(() => {
    const x = this.d();
    const dp = x?.desprendible;
    if (!x || !dp) return '';
    const partes = [dp.concepto || ''];
    if (dp.periodo) partes.push(`periodo ${dp.periodo}`);
    if (String(dp.corte_origen ?? '').toUpperCase() === 'SUBIDA') {
      const subida = fechaCorta(dp.fecha_subida ?? null) || x.corte_texto || '';
      partes.push(`subido el ${subida} (el PDF no trae fecha de generación: se usó la de cargue)`);
    } else if (dp.generado_texto) {
      partes.push(`generado el ${dp.generado_texto}`);
    } else if (x.corte_texto) {
      partes.push(`subido el ${x.corte_texto}`);
    }
    return partes.filter(Boolean).join(' · ');
  });

  /** Lo sacado después: la lista nueva (`posteriores`) o, con un servidor anterior, `bonos_posteriores`. */
  readonly filas = computed<FilaPosterior[]>(() => {
    const x = this.d();
    if (!x) return [];
    if (Array.isArray(x.posteriores)) {
      return x.posteriores.map(o => ({
        id: o.id, fecha: o.fecha_texto || fechaCorta(o.fecha) || '', codigo: o.codigo || '', ejecucion: null,
        tipo: etiquetaTipo(o.tipo, o.tipo), origen: origenLegible(o.origen), valor: o.valor,
      }));
    }
    return (x.bonos_posteriores ?? []).map(b => ({
      id: b.id, fecha: fechaHora(b.ejecutado_en) || '', codigo: b.codigo_autorizacion || '', ejecucion: b.codigo_ejecucion,
      tipo: etiquetaTipo(b.tipo, b.tipo), origen: origenLegible(b.origen), valor: b.valor_ejecutado,
    }));
  });

  readonly totalPosteriores = computed(() => {
    const x = this.d();
    return x ? (x.total_posteriores ?? x.total_bonos_posteriores ?? 0) : 0;
  });

  readonly liquidacionAnterior = computed(() => {
    const v = Number(this.d()?.deuda_liquidacion_anterior ?? 0);
    return Number.isFinite(v) && v > 0 ? v : null;
  });

  readonly deudaEscritorio = computed(() => {
    const x = this.d();
    const v = x?.deuda_escritorio ?? x?.escritorio?.deuda_total;
    return v === null || v === undefined ? null : v;
  });

  readonly difiereDelEscritorio = computed(() => {
    const x = this.d();
    const esc = this.deudaEscritorio();
    if (!x || esc === null) return false;
    if (x.diferencia_con_escritorio !== null && x.diferencia_con_escritorio !== undefined) return x.diferencia_con_escritorio !== 0;
    return x.deuda !== null && esc !== x.deuda;
  });

  /** Para MERCADO el servidor manda tope, pendientes y cupo con ESTA deuda. */
  readonly cupoDelMercado = computed(() => {
    const x = this.d();
    if (!x || x.tope === null || x.tope === undefined || x.cupo === null || x.cupo === undefined) return null;
    return { tope: x.tope, cupo: x.cupo, pendiente: Number(x.comprometido_pendiente ?? 0) > 0 ? x.comprometido_pendiente! : 0 };
  });

  private consulta: Subscription | null = null;
  /** La cédula cuya deuda está en pantalla (o pedida): no se vuelve a pedir lo mismo. */
  private consultada: string | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.consulta?.unsubscribe());
    effect(() => {
      const c = (this.cedula() ?? '').trim();
      const visible = !this.plegada() || this.abierta();
      untracked(() => {
        if (!visible) {
          // Plegada y cerrada: no se consulta; si cambió la persona, se olvida lo de la anterior.
          if (c !== this.consultada) this.limpiar();
          return;
        }
        if (c === this.consultada) return;
        this.consultar(c);
      });
    });
  }

  reintentar(): void {
    this.consultar((this.cedula() ?? '').trim());
  }

  origen(o: string | null): string {
    return origenLegible(o);
  }

  private limpiar(): void {
    this.consulta?.unsubscribe();
    this.consulta = null;
    this.consultada = null;
    this.d.set(null);
    this.error.set(null);
    this.cargando.set(false);
  }

  private consultar(cedula: string): void {
    this.limpiar();
    if (!cedula) return;
    this.consultada = cedula;
    this.cargando.set(true);
    this.consulta = deudaSegunDesprendible(this.http, cedula).subscribe({
      next: r => { this.d.set(r); this.cargando.set(false); },
      error: e => {
        const err = leerErrorApi(e, 'No se pudo leer el último desprendible.');
        this.error.set(err.estado === 404 && !err.codigo
          ? 'Esta consulta se activa con la próxima actualización del servidor.'
          : err.mensaje);
        this.cargando.set(false);
      },
    });
  }
}
