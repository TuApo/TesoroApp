import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { MiniTableroComercializadora } from '../mini-tablero/mini-tablero-comer';
import { ComercializadoraApi, FilaInventario, ResumenInventario, TarjetaOficina } from '../servicios/comercializadora-api';
import { ErrorApi, leerErrorApi, leerErrorApiDeDescarga } from '../utiles/errores';
import { claveSede, descargarBlob, fechaHora, pesos, unidades } from '../utiles/formato';

type Vista = 'reponer' | 'todo';

/**
 * Inventario por oficina: lo que la comercializadora mira para decidir qué reponer.
 *
 * Arriba, una tarjeta por oficina (existencias, lo que va en camino y cuántos productos están por
 * agotarse); al tocarla se filtran las tablas. Abajo, «Por reponer» (lo que tiene el mínimo o
 * menos, lo más urgente primero) y el inventario completo.
 *
 * Nada se calcula aquí: el servidor saca las existencias de los movimientos (recibido − vendido),
 * suma lo que va en camino de los envíos sin recibir y decide el mínimo. El Excel también es suyo.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-com-inventario',
  standalone: true,
  imports: [RouterLink, MatIconModule, MiniTableroComercializadora, ...TABLA_ESTANDAR],
  templateUrl: './inventario.html',
  styleUrls: ['../../treasury/styles/tesoreria-comun.css', '../estilos/comercializadora.css'],
})
export class InventarioPorOficina {

  private readonly api = inject(ComercializadoraApi);

  readonly pesos = pesos;
  readonly unidades = unidades;
  readonly fechaHora = fechaHora;

  readonly resumen = signal<ResumenInventario | null>(null);
  readonly filas = signal<FilaInventario[]>([]);
  readonly cargando = signal(false);
  readonly error = signal<ErrorApi | null>(null);
  readonly sinPermiso = computed(() => this.error()?.sinPermiso === true);

  /** Sede elegida en las tarjetas (clave sin tildes) o `null` = todas. */
  readonly sede = signal<string | null>(null);
  readonly vista = signal<Vista>('reponer');
  readonly soloConExistencias = signal(false);

  readonly descargando = signal(false);
  readonly errorDescarga = signal<ErrorApi | null>(null);
  private turno = 0;

  readonly tarjetas = computed<TarjetaOficina[]>(() => this.resumen()?.oficinas ?? []);
  readonly elegida = computed<TarjetaOficina | null>(() =>
    this.tarjetas().find(t => claveSede(t.destino) === this.sede()) ?? null);

  readonly porReponer = computed<FilaInventario[]>(() => this.deLaSede(this.resumen()?.por_reponer ?? []));

  readonly inventario = computed<FilaInventario[]>(() => {
    const filas = this.deLaSede(this.filas());
    return this.soloConExistencias() ? filas.filter(f => f.disponible > 0) : filas;
  });

  private readonly columnasBase: ColumnaTabla<FilaInventario>[] = [
    { id: 'oficina', header: 'Oficina', tarjeta: 'subtitulo', minAncho: '120px', valor: f => f.oficina },
    { id: 'producto', header: 'Producto', tarjeta: 'titulo', minAncho: '160px', valor: f => f.producto },
    { id: 'sku', header: 'Código', tarjeta: 'meta', prioridad: 2, valor: f => f.sku },
    { id: 'valor_unitario', header: 'Valor unitario', align: 'right', tarjeta: 'meta',
      valor: f => f.valor_unitario, formato: f => pesos(f.valor_unitario), copiaTexto: f => String(f.valor_unitario) },
    { id: 'recibido', header: 'Recibido', align: 'right', prioridad: 2, tarjeta: 'meta',
      valor: f => f.recibido, formato: f => unidades(f.recibido) },
    { id: 'vendido', header: 'Vendido', align: 'right', prioridad: 2, tarjeta: 'meta',
      valor: f => f.vendido, formato: f => unidades(f.vendido) },
    { id: 'disponible', header: 'Disponible', align: 'right', tarjeta: 'badge',
      valor: f => f.disponible,
      badge: f => ({
        texto: unidades(f.disponible),
        tono: f.disponible <= 0 ? 'danger' : (f.por_reponer ? 'warn' : 'ok'),
      }),
      copiaTexto: f => String(f.disponible) },
    { id: 'en_transito', header: 'En camino', align: 'right', tarjeta: 'meta',
      valor: f => f.en_transito, formato: f => (f.en_transito > 0 ? unidades(f.en_transito) : '—') },
    { id: 'valor_disponible', header: 'Valor disponible', align: 'right', prioridad: 3, tarjeta: 'meta',
      valor: f => f.valor_disponible, formato: f => pesos(f.valor_disponible), copiaTexto: f => String(f.valor_disponible) },
    { id: 'ultima_recepcion', header: 'Última recepción', prioridad: 3, tarjeta: 'meta',
      valor: f => f.ultima_recepcion ?? '', formato: f => fechaHora(f.ultima_recepcion) || '—' },
  ];

  /** Con una oficina elegida, su columna sobra. */
  readonly columnas = computed(() => (this.sede() ? this.columnasBase.slice(1) : this.columnasBase));

  readonly idFila = (f: FilaInventario) => `${f.destino}|${f.sku}|${f.valor_unitario}`;

  constructor() {
    this.cargar();
  }

  private deLaSede(filas: FilaInventario[]): FilaInventario[] {
    const sede = this.sede();
    return sede ? filas.filter(f => claveSede(f.destino) === sede) : filas;
  }

  async cargar(): Promise<void> {
    const turno = ++this.turno;
    this.cargando.set(true);
    this.error.set(null);
    try {
      const [resumen, filas] = await Promise.all([
        firstValueFrom(this.api.resumenInventario()),
        firstValueFrom(this.api.inventario()),
      ]);
      if (turno !== this.turno) return;
      this.resumen.set(resumen ?? null);
      this.filas.set(filas ?? []);
    } catch (e) {
      if (turno !== this.turno) return;
      this.resumen.set(null);
      this.filas.set([]);
      this.error.set(leerErrorApi(e, 'No se pudo cargar el inventario.'));
    } finally {
      if (turno === this.turno) this.cargando.set(false);
    }
  }

  elegir(tarjeta: TarjetaOficina | null): void {
    const clave = tarjeta ? claveSede(tarjeta.destino) : null;
    this.sede.set(clave !== null && clave === this.sede() ? null : clave);
  }

  esElegida(tarjeta: TarjetaOficina): boolean {
    return claveSede(tarjeta.destino) === this.sede();
  }

  async descargarExcel(): Promise<void> {
    if (this.descargando()) return;
    this.descargando.set(true);
    this.errorDescarga.set(null);
    const oficina = this.elegida();
    try {
      const blob = await firstValueFrom(this.api.excelInventario(oficina?.oficina_id ?? null));
      descargarBlob(blob, oficina ? `inventario_${oficina.oficina.replace(/\s+/g, '_')}.xlsx` : 'inventario_por_oficina.xlsx');
    } catch (e) {
      this.errorDescarga.set(await leerErrorApiDeDescarga(e, 'No se pudo descargar el Excel del inventario.'));
    } finally {
      this.descargando.set(false);
    }
  }
}
