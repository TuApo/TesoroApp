import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

import { LineaEnvio } from '../compartido/linea-envio';
import { NivelComer } from '../compartido/nivel-stock';
import { CeldaStock, EnvioMercado, FilaTablero, MercadosApi, MovimientoKardex } from '../servicios/mercados-api';
import { fechaHora } from '../utiles/formato';
import { haceCuanto, quienCorto, textoDias } from '../utiles/tiempo';
import {
  TEXTO_SEMAFORO, conMovimiento, diasOficina, kardexPorDia, semaforo, seguimientoEnvio, vendidas7d, vendidasHoy,
} from './estado-oficina';

const MOVIMIENTO: Record<MovimientoKardex['movimiento'], string> = {
  RECEPCION: 'Recibido', VENTA: 'Vendido', VENTA_ANULADA: 'Venta deshecha', AJUSTE: 'Ajuste',
};

/**
 * Ficha de una oficina (panel lateral del tablero): su semáforo, lo que tiene de cada artículo, la línea de tiempo de
 * sus últimos envíos (enviado → acta → vendiendo → existencias) y su kardex de dos semanas en barras (lo que entra
 * arriba, lo que sale abajo). Lee el kardex de la oficina al abrirse; lo demás llega del tablero.
 */
@Component({
  selector: 'app-comer-ficha-oficina',
  standalone: true,
  imports: [MatIconModule, LineaEnvio, NivelComer],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mc-velo" (click)="cerrar.emit()" aria-hidden="true"></div>
    <aside class="mc-panel fo" role="dialog" aria-modal="true" [attr.aria-label]="'Oficina ' + fila().nombre">
      <div class="mc-panel-cab">
        <div>
          <span class="fo-semaforo" [class]="'fo-semaforo ' + estado()"><span class="fo-luz" aria-hidden="true"></span>{{ textoEstado() }}</span>
          <h2>{{ fila().nombre }}</h2>
          <div class="sub">{{ fila().encargado_nombre ? 'Encargada(o): ' + fila().encargado_nombre : 'Sin encargado registrado' }}</div>
        </div>
        <button type="button" class="mc-cerrar" (click)="cerrar.emit()" aria-label="Cerrar"><mat-icon>close</mat-icon></button>
      </div>

      <dl class="fo-cifras">
        <div><dt>En la oficina</dt><dd>{{ fila().stock_total }}<small> und</small></dd></div>
        <div><dt>En camino</dt><dd>{{ fila().en_camino }}<small> und</small></dd></div>
        <div><dt>Vendidas hoy</dt><dd>{{ hoy() }}</dd></div>
        <div><dt>Alcanza para</dt><dd class="fo-dias">{{ dias() ?? 'sin ventas en 7 días' }}</dd></div>
      </dl>

      @if (esComercializadora()) {
        <div class="fo-acciones">
          <button type="button" class="tsr-boton principal" (click)="reponer.emit(fila())">
            <mat-icon aria-hidden="true">local_shipping</mat-icon> {{ fila().por_reponer ? 'Reponer lo que falta' : 'Preparar envío' }}</button>
        </div>
      }

      <section>
        <h3 class="fo-sub">Existencias</h3>
        @if (!articulos().length) {
          <p class="mc-nota">Esta oficina todavía no ha recibido mercados. Cuando reciba su primer envío, aquí se ve qué tiene de cada combo o producto.</p>
        }
        <ul class="fo-arts">
          @for (a of articulos(); track a.articulo_tipo + a.articulo_id) {
            <li>
              <button type="button" (click)="articulo.emit(a)" [attr.aria-label]="a.nombre + ': ' + a.stock + ' unidades, mínimo ' + a.minimo">
                <span class="fo-art-nombre">{{ a.nombre }}@if (a.en_camino) { <small> · +{{ a.en_camino }} en camino</small> }</span>
                <app-comer-nivel [stock]="a.stock" [minimo]="a.minimo" [nivel]="a.nivel" />
                <b>{{ a.stock }}</b>
              </button>
            </li>
          }
        </ul>
      </section>

      <section>
        <h3 class="fo-sub">Últimos envíos</h3>
        @if (!envios().length) {
          <p class="mc-nota">Aún no hay envíos a esta oficina.</p>
        }
        @for (e of envios().slice(0, 4); track e.id) {
          <article class="fo-envio">
            <header><span class="com-mono">{{ e.numero }}</span><span class="mc-nota" [title]="fechaHora(e.enviado_en)">{{ haceCuanto(e.enviado_en) }} · {{ e.total_unidades }} und</span></header>
            <app-comer-linea-envio [envio]="e" [seguimiento]="seguimientos().get(e.id) ?? null" />
          </article>
        }
      </section>

      <section>
        <h3 class="fo-sub">Kardex · últimos 14 días</h3>
        @if (kardex() === null) {
          <p class="tsr-cargando">Cargando movimientos…</p>
        } @else {
          <div class="fo-kardex" role="img" [attr.aria-label]="resumenKardex()">
            @for (d of dias14(); track d.dia) {
              <div class="fo-dia" [title]="d.dia + ': entraron ' + d.entradas + ', salieron ' + d.salidas">
                <span class="fo-barra entra" [style.height.%]="alto(d.entradas)"></span>
                <span class="fo-eje"></span>
                <span class="fo-barra sale" [style.height.%]="alto(d.salidas)"></span>
                <span class="fo-etq">{{ d.etiqueta }}</span>
              </div>
            }
          </div>
          <p class="fo-leyenda"><span class="entra"></span> entra (envíos recibidos, ajustes) <span class="sale"></span> sale (ventas)</p>
          @if (kardex()!.length) {
            <ul class="mc-kardex">
              @for (m of kardex()!.slice(0, 10); track m.id) {
                <li>
                  <span class="cant" [class.mas]="m.cantidad > 0" [class.menos]="m.cantidad < 0">{{ m.cantidad > 0 ? '+' : '' }}{{ m.cantidad }}</span>
                  <span>{{ MOVIMIENTO[m.movimiento] }} · {{ m.articulo }}@if (m.referencia) { · <span class="com-mono">{{ m.referencia }}</span> }</span>
                  <span class="cuando" [title]="fechaHora(m.en)">{{ haceCuanto(m.en) }}</span>
                  <span class="detalle">{{ quienCorto(m.por) }}@if (m.observacion) { · {{ m.observacion }} }</span>
                </li>
              }
            </ul>
          } @else {
            <p class="mc-nota">Sin movimientos todavía.</p>
          }
        }
      </section>
    </aside>
  `,
  styleUrls: ['../../treasury/styles/tesoreria-comun.css', '../estilos/comercializadora.css', '../estilos/mercados.css', './ficha-oficina.css'],
})
export class FichaOficina {
  private readonly api = inject(MercadosApi);
  readonly fila = input.required<FilaTablero>();
  /** Envíos de esta oficina, del más nuevo al más viejo. */
  readonly envios = input<EnvioMercado[]>([]);
  readonly esComercializadora = input(false);
  readonly cerrar = output<void>();
  readonly reponer = output<FilaTablero>();
  readonly articulo = output<CeldaStock>();

  readonly fechaHora = fechaHora;
  readonly haceCuanto = haceCuanto;
  readonly quienCorto = quienCorto;
  readonly MOVIMIENTO = MOVIMIENTO;

  readonly kardex = signal<MovimientoKardex[] | null>(null);

  readonly estado = computed(() => semaforo(this.fila()));
  readonly textoEstado = computed(() => TEXTO_SEMAFORO[this.estado()]);
  readonly articulos = computed(() => conMovimiento(this.fila()));
  readonly hoy = computed(() => vendidasHoy(this.fila()));
  readonly dias = computed(() => textoDias(diasOficina(this.fila())) || null);
  readonly dias14 = computed(() => kardexPorDia(this.kardex() ?? []));
  private readonly maximo = computed(() => Math.max(1, ...this.dias14().map(d => Math.max(d.entradas, d.salidas))));
  readonly seguimientos = computed(() => {
    const k = this.kardex() ?? [];
    const m = new Map<number, ReturnType<typeof seguimientoEnvio>>();
    for (const e of this.envios()) m.set(e.id, this.kardex() === null ? null : seguimientoEnvio(e, k, this.fila()));
    return m;
  });
  readonly resumenKardex = computed(() => {
    const d = this.dias14();
    const entra = d.reduce((s, x) => s + x.entradas, 0);
    const sale = d.reduce((s, x) => s + x.salidas, 0);
    return `En 14 días entraron ${entra} unidades y salieron ${sale}. Ventas de la semana: ${vendidas7d(this.fila())}.`;
  });

  constructor() {
    effect(onCleanup => {
      const id = this.fila().id;
      this.kardex.set(null);
      const sub = this.api.kardex(id, undefined, undefined, 300).subscribe({
        next: k => this.kardex.set(k),
        error: () => this.kardex.set([]),
      });
      onCleanup(() => sub.unsubscribe());
    });
  }

  alto(n: number): number {
    return n > 0 ? Math.max(6, Math.round((n / this.maximo()) * 100)) : 0;
  }
}
