import { ChangeDetectionStrategy, Component, Injector, computed, effect, inject, input, output, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';

import { EntregaBonoApi, ResumenFirmas } from '../../../libranza-firmada/entrega-bono-api';
import { abrirDialogoFirma } from '../../../libranza-firmada/dialogo-firma/dialogo-firma-libranza';
import { codigoEjecucionDe } from '../../utiles/codigos';

import { MovimientoReciente } from '../../servicios/autorizaciones-api';
import { claseEstado, etiquetaEstado, etiquetaSede, etiquetaTipo } from '../../utiles/etiquetas';
import { diaBogota, fechaHora, hoyBogota, pesos } from '../../utiles/formato';

/**
 * Los últimos movimientos de la persona, a la vista mientras se autoriza.
 *
 * Es la mitad del remedio al caso «dos puntos de venta el mismo día»: el aviso de arriba dice
 * que hoy ya hubo algo, y esta tabla dice qué, cuánto, dónde y quién. Lo de HOY va marcado.
 *
 * Tabla sencilla a propósito: son como mucho diez filas de consulta rápida, sin filtros ni
 * paginación. El historial completo, con búsqueda y Excel, está en su propia pantalla.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-autz-historial-reciente',
  standalone: true,
  imports: [MatIconModule],
  templateUrl: './historial-reciente.html',
  styleUrls: [
    '../../../../treasury/styles/tesoreria-comun.css',
    '../../estilos/autorizaciones.css',
    './historial-reciente.css',
  ],
})
export class HistorialRecienteAutz {

  readonly movimientos = input<MovimientoReciente[] | null | undefined>([]);
  /** Muestra en cada fila el botón para reimprimir su libranza (lo atiende la pantalla). */
  readonly conLibranza = input(false);
  /** Id del movimiento cuya libranza se está generando, para apagar su botón mientras tanto. */
  readonly generando = input<number | null>(null);

  /**
   * R4-T7 b / R4-T8 (r4-codigos, modo prueba): de quién es el historial, para la carta de autorización a un tercero.
   * Opcional: sin ella la carta sale con las líneas en blanco para llenar a mano.
   */
  readonly persona = input<{ nombre?: string | null; numero_documento?: string | null } | null>(null);
  /**
   * Pide al servidor cuáles libranzas ya tienen firma (`/libranza-firmas/resumen`) para rotular el botón «Firmar» /
   * «Ver / agregar firma». Apagado por defecto: sin él el botón dice «Firma» y abre lo mismo.
   */
  readonly resumenFirmas = input(false);

  readonly reimprimir = output<MovimientoReciente>();
  /** T-A2 (reunión 24-nov): ver la libranza antes de reimprimirla. */
  readonly verLibranza = output<MovimientoReciente>();

  readonly pesos = pesos;
  readonly fechaHora = fechaHora;
  readonly etiquetaTipo = etiquetaTipo;
  readonly etiquetaEstado = etiquetaEstado;
  readonly claseEstado = claseEstado;

  // ── R4-T7 b / R4-T8 (r4-codigos): «Firmar después» y quién recibió, desde el historial reciente ──
  private readonly injector = inject(Injector);
  /** Se pide al usarlo: quien pinta esta tabla sin servidor (pruebas, vistas) no necesita HttpClient. */
  private entregas(): EntregaBonoApi | null {
    try {
      return this.injector.get(EntregaBonoApi);
    } catch {
      return null;
    }
  }
  /** id → firmas y entrega vigente (rótulo del botón). Vacío si el servidor es anterior: el botón dice «Firmar». */
  readonly resumen = signal<Record<string, ResumenFirmas>>({});
  readonly tieneFirma = (id: number) => (this.resumen()[String(id)]?.firmas ?? 0) > 0;
  /** «Firmar», «Ver / agregar firma» o, sin resumen del servidor, «Firma». */
  readonly rotuloFirma = (id: number) => {
    if (!this.resumenCargado()) return 'Firma';
    return this.tieneFirma(id) ? 'Ver / agregar firma' : 'Firmar';
  };
  private readonly resumenCargado = signal(false);

  constructor() {
    effect(() => {
      if (!this.conLibranza() || !this.resumenFirmas()) return;
      const ids = (this.movimientos() ?? []).filter(m => String(m.estado ?? '').toUpperCase() !== 'ANULADA').map(m => m.id);
      if (!ids.length) { this.resumen.set({}); return; }
      const api = this.entregas();
      if (!api) return;
      void firstValueFrom(api.resumen(ids)).then(r => {
        this.resumen.set(r?.resumen ?? {});
        this.resumenCargado.set(true);
      }, () => this.resumen.set({}));
    });
  }

  firmar(m: MovimientoReciente): void {
    const p = this.persona();
    const ref = abrirDialogoFirma(this.injector.get(MatDialog), {
      transaccionId: m.id, estado: m.estado,
      bono: {
        codigo_autorizacion: m.codigo_autorizacion,
        // R4-T6: la ejecución de esta línea es siempre la autorización + «-EJ».
        codigo_ejecucion: codigoEjecucionDe(m.codigo_autorizacion),
        tipo: etiquetaTipo(m.tipo_operacion, m.concepto), valor: m.monto_ejecutado ?? m.monto_autorizado, cuotas: m.cuotas,
        trabajador_nombre: p?.nombre ?? null, trabajador_documento: p?.numero_documento ?? null,
      },
    });
    ref.afterClosed().subscribe(r => {
      if (!this.resumenFirmas() || (!r?.firmaGuardada && !r?.entregaGuardada)) return;
      const api = this.entregas();
      if (!api) return;
      void firstValueFrom(api.resumen([m.id])).then(
        x => this.resumen.update(a => ({ ...a, ...(x?.resumen ?? {}) })), () => undefined);
    });
  }

  readonly filas = computed(() => {
    const hoy = hoyBogota();
    return (this.movimientos() ?? []).map(m => ({
      ...m,
      esDeHoy: diaBogota(m.autorizado_en) === hoy || diaBogota(m.ejecutado_en) === hoy,
      // Una autorización anulada ya no tiene papel que firmar.
      tieneLibranza: String(m.estado ?? '').toUpperCase() !== 'ANULADA',
      sedes: [etiquetaSede(m.sede_autorizacion), etiquetaSede(m.sede_ejecucion)]
        .filter((s, i, todas) => s.length > 0 && todas.indexOf(s) === i)
        .join(' → '),
    }));
  });
}
