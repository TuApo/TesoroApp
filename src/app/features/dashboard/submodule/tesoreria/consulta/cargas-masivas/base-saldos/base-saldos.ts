import { ChangeDetectionStrategy, Component, inject, output, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

import { ErrorApi } from '../../../autorizaciones/utiles/errores';
import { descargarBlob } from '../../../autorizaciones/utiles/formato';
import { bajarArchivo } from '../../../compartido/utiles/descargas';
import { textoDeError } from '../../../compartido/utiles/errores-de-consulta';
import { marcaDeArchivo } from '../../../compartido/utiles/rangos';
import { HistorialApi } from '../../../historial/servicios/historial-api';
import { SaldosApi } from '../../servicios/saldos-api';

/**
 * «Descargar base de saldos» (requisito T-SALDOS-EXPORT): el Excel con lo que el programa tiene
 * hoy de cada persona —las doce columnas de deuda, cuotas, total, pendiente por recoger y lo
 * ejecutado en la web sin reflejar— para cruzarlo con nómina. Solo lee.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-base-saldos',
  standalone: true,
  imports: [MatIconModule],
  templateUrl: './base-saldos.html',
  styleUrls: [
    '../../../../treasury/styles/tesoreria-comun.css',
    '../../../compartido/estilos/estructura.css',
  ],
  styles: [`
    :host { display: block; }
    .bs-opciones { margin-top: 0; align-self: end; min-height: 38px; }
    .bs-nota { margin: 12px 0 0; }
    .bs-boton { margin-top: 16px; }
  `],
})
export class BaseSaldos {

  private readonly api = inject(SaldosApi);
  private readonly historial = inject(HistorialApi);

  readonly sinPermiso = output<void>();
  readonly textoDeError = textoDeError;

  readonly soloActivos = signal(true);
  readonly conSaldo = signal(false);
  readonly temporal = signal('');
  /** Temporales que aparecen en los datos; si la lista no carga, se descarga de todas. */
  readonly temporales = signal<string[]>([]);

  readonly descargando = signal(false);
  readonly error = signal<ErrorApi | null>(null);
  readonly hecha = signal(false);

  constructor() {
    this.historial.opcionesDeFiltro().subscribe({
      next: o => this.temporales.set(o?.temporales ?? []),
      error: () => this.temporales.set([]),
    });
  }

  async descargar(): Promise<void> {
    if (this.descargando()) return;
    this.descargando.set(true);
    this.error.set(null);
    this.hecha.set(false);
    const error = await bajarArchivo(
      this.api.baseExcel({ solo_activos: this.soloActivos(), con_saldo: this.conSaldo(), temporal: this.temporal() || null }),
      `base_saldos_tesoreria_${marcaDeArchivo()}.xlsx`,
      (a, n) => this.guardarArchivo(a, n),
      'No se pudo descargar la base de saldos. Inténtalo de nuevo.');
    this.descargando.set(false);
    this.error.set(error);
    this.hecha.set(!error);
    if (error?.sinPermiso) this.sinPermiso.emit();
  }

  /** Envoltura de la descarga del navegador (se espía en las pruebas). */
  guardarArchivo(archivo: Blob, nombre: string): void {
    descargarBlob(archivo, nombre);
  }
}
