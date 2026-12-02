import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';

import { ModoPruebaComer } from '../../../comercializadora/compartido/modo-prueba';
import { ErrorApi, leerErrorApi } from '../../autorizaciones/utiles/errores';
import { descargarBlob, fechaHora, pesos } from '../../autorizaciones/utiles/formato';
import {
  CargaExterna, CondicionesExternos, FeriaExternosApi, FilaRevisada, LineaExterna, Revision,
} from '../servicios/externos-api';

type Filtro = 'todas' | 'error' | 'excede' | 'ok';

function nuevaClave(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `ext-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** «2026-11-28» → «28/11/2026». */
export function diaMesAnio(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/**
 * Bono feria › Proveedores externos (R4-C4, reunión del 27-nov-2026, `…/feria/externos`).
 *
 * En la feria venden también proveedores que no son de la temporal (el de maletas) y no tienen catálogo. El proveedor
 * llena la plantilla, Tesorería la sube, revisa fila por fila (cédula en tesorería, persona retirada o bloqueada,
 * cupo, repetidas) y confirma: cada venta queda como descuento de feria con su código único (FER-…, ejecución -EJ),
 * cuenta en la deuda y sale en el historial. Abajo, las cargas hechas: descuentos para nómina, cuenta de cobro del
 * proveedor y deshacer mientras nada se haya descontado.
 *
 * Lo que pasa del cupo se carga marcado «Excede cupo» con observación (la venta ya ocurrió); quién lo decide y cómo se
 * cambia está en el servidor (`TESORERIA_V2_FERIA_EXTERNOS_EXCEDE_CUPO`).
 */
@Component({
  selector: 'app-tes-feria-externos',
  standalone: true,
  imports: [FormsModule, MatIconModule, ModoPruebaComer],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './externos-feria.html',
  styleUrls: [
    '../../../treasury/styles/tesoreria-comun.css',
    '../../autorizaciones/estilos/autorizaciones.css',
    './externos-feria.css',
  ],
})
export class ExternosFeria {
  private readonly api = inject(FeriaExternosApi);
  readonly pesos = pesos;
  readonly fechaHora = fechaHora;
  readonly diaMesAnio = diaMesAnio;

  /** Como pestaña de Bono feria el enrutador la deja en `undefined`: se muestra el letrero. */
  readonly modoPrueba = input(true);

  readonly condiciones = signal<CondicionesExternos | null>(null);
  readonly cargando = signal(true);
  readonly errorCarga = signal<ErrorApi | null>(null);

  // Plantilla
  readonly proveedor = signal('');
  readonly nit = signal('');
  readonly feria = signal('');

  // Revisión
  readonly archivo = signal<File | null>(null);
  readonly revision = signal<Revision | null>(null);
  readonly revisando = signal(false);
  readonly errorRevision = signal<string | null>(null);
  readonly filtro = signal<Filtro>('todas');
  readonly observaciones = signal<Record<number, string>>({});
  readonly confirmando = signal(false);
  readonly hecha = signal<CargaExterna | null>(null);
  private clave: string | null = null;

  // Cargas hechas
  readonly cargas = signal<CargaExterna[]>([]);
  readonly abierta = signal<CargaExterna | null>(null);
  readonly errorLista = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);
  readonly deshaciendo = signal<number | null>(null);
  readonly motivo = signal('');
  readonly anulandoLinea = signal<number | null>(null);
  readonly ocupado = signal(false);
  readonly feriaDescarga = signal('');

  readonly ferias = computed(() => [...new Set(this.cargas().filter(c => c.estado === 'ACTIVA').map(c => c.feria))]);

  readonly filasVisibles = computed<FilaRevisada[]>(() => {
    const r = this.revision();
    if (!r) return [];
    switch (this.filtro()) {
      case 'error': return r.filas.filter(f => f.estado === 'ERROR');
      case 'excede': return r.filas.filter(f => f.estado === 'EXCEDE_CUPO');
      case 'ok': return r.filas.filter(f => f.estado === 'OK');
      default: return r.filas;
    }
  });

  /** Filas que pasan el cupo y aún no tienen la observación mínima. */
  readonly faltanObservaciones = computed(() => {
    const r = this.revision();
    if (!r) return [];
    const min = r.observacion_minima || 5;
    return r.filas.filter(f => f.estado === 'EXCEDE_CUPO' && (this.observaciones()[f.fila] ?? '').trim().length < min).map(f => f.fila);
  });

  readonly puedeConfirmar = computed(() => {
    const r = this.revision();
    return !!r && r.puede_confirmar && !this.faltanObservaciones().length && !this.confirmando() && !!this.archivo();
  });

  constructor() {
    void this.iniciar();
  }

  async iniciar(): Promise<void> {
    this.cargando.set(true);
    this.errorCarga.set(null);
    try {
      const [c, l] = await Promise.all([firstValueFrom(this.api.condiciones()), firstValueFrom(this.api.cargas())]);
      this.condiciones.set(c);
      this.cargas.set(l.items);
    } catch (e) {
      this.errorCarga.set(leerErrorApi(e, 'No se pudo abrir el cargue de proveedores externos.'));
    } finally {
      this.cargando.set(false);
    }
  }

  elegirProveedor(nombre: string): void {
    this.proveedor.set(nombre);
    const conocido = this.condiciones()?.proveedores.find(p => p.nombre === nombre);
    if (conocido?.nit && !this.nit().trim()) this.nit.set(conocido.nit);
  }

  async descargarPlantilla(): Promise<void> {
    this.errorRevision.set(null);
    try {
      const b = await firstValueFrom(this.api.plantilla(this.proveedor(), this.nit(), this.feria()));
      descargarBlob(b, 'plantilla-proveedor-externo-feria.xlsx');
    } catch (e) {
      this.errorRevision.set(leerErrorApi(e, 'No se pudo descargar la plantilla.').mensaje);
    }
  }

  async elegirArchivo(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const archivo = input.files?.[0] ?? null;
    input.value = '';
    this.hecha.set(null);
    this.revision.set(null);
    this.errorRevision.set(null);
    this.observaciones.set({});
    this.filtro.set('todas');
    this.clave = null;
    this.archivo.set(archivo);
    if (!archivo) return;
    if (!/\.xlsx$/i.test(archivo.name)) {
      this.errorRevision.set('Sube el Excel (.xlsx) de la plantilla.');
      this.archivo.set(null);
      return;
    }
    await this.revisar();
  }

  async revisar(): Promise<void> {
    const a = this.archivo();
    if (!a || this.revisando()) return;
    this.revisando.set(true);
    this.errorRevision.set(null);
    try {
      const r = await firstValueFrom(this.api.revisar(a));
      this.revision.set(r);
      // Lo que el archivo ya traía en «Observación» sirve de punto de partida en las que pasan el cupo.
      const previas: Record<number, string> = { ...this.observaciones() };
      for (const f of r.filas) if (f.estado === 'EXCEDE_CUPO' && f.observacion && !previas[f.fila]) previas[f.fila] = f.observacion;
      this.observaciones.set(previas);
      if (r.resumen.errores > 0) this.filtro.set('error');
    } catch (e) {
      this.errorRevision.set(leerErrorApi(e, 'No se pudo revisar el archivo.').mensaje);
    } finally {
      this.revisando.set(false);
    }
  }

  observacionDe(fila: number): string {
    return this.observaciones()[fila] || '';
  }

  escribirObservacion(fila: number, texto: string): void {
    this.observaciones.update(o => ({ ...o, [fila]: texto }));
  }

  cancelar(): void {
    this.archivo.set(null);
    this.revision.set(null);
    this.observaciones.set({});
    this.errorRevision.set(null);
    this.clave = null;
  }

  async confirmar(): Promise<void> {
    const a = this.archivo();
    if (!a || !this.puedeConfirmar()) return;
    if (!this.clave) this.clave = nuevaClave();
    this.confirmando.set(true);
    this.errorRevision.set(null);
    try {
      const obs: Record<number, string> = {};
      for (const [k, v] of Object.entries(this.observaciones())) if (v?.trim()) obs[Number(k)] = v.trim();
      const c = await firstValueFrom(this.api.confirmar(a, this.clave, obs));
      this.clave = null;
      this.hecha.set(c);
      this.revision.set(null);
      this.archivo.set(null);
      this.observaciones.set({});
      await this.recargarCargas();
    } catch (e) {
      const err = leerErrorApi(e, 'No se pudo confirmar la carga.');
      // Si el servidor dice que algo cambió, se vuelve a revisar con lo de ahora (la clave se conserva: es la misma carga).
      this.errorRevision.set(err.mensaje);
      if (err.codigo === 'CUPO_CAMBIO' || err.codigo === 'CARGA_CON_ERRORES') await this.revisar();
    } finally {
      this.confirmando.set(false);
    }
  }

  // ── Cargas hechas ──────────────────────────────────────────────────────────────────────────

  async recargarCargas(): Promise<void> {
    this.errorLista.set(null);
    try {
      this.cargas.set((await firstValueFrom(this.api.cargas())).items);
    } catch (e) {
      this.errorLista.set(leerErrorApi(e, 'No se pudieron cargar las cargas hechas.').mensaje);
    }
  }

  async abrir(c: CargaExterna): Promise<void> {
    if (this.abierta()?.id === c.id) { this.abierta.set(null); return; }
    this.errorLista.set(null);
    try {
      this.abierta.set(await firstValueFrom(this.api.carga(c.id)));
    } catch (e) {
      this.errorLista.set(leerErrorApi(e, 'No se pudo abrir la carga.').mensaje);
    }
  }

  async descargar(c: CargaExterna, que: 'descuentos' | 'cobro'): Promise<void> {
    this.errorLista.set(null);
    try {
      const b = await firstValueFrom(que === 'descuentos' ? this.api.descuentos(c.id) : this.api.cuentaDeCobro(c.id));
      descargarBlob(b, que === 'descuentos' ? `descuentos-nomina-carga-${c.id}.xlsx` : `cuenta-de-cobro-carga-${c.id}.xlsx`);
    } catch (e) {
      this.errorLista.set(leerErrorApi(e, 'No se pudo descargar el archivo.').mensaje);
    }
  }

  async descargarFeria(): Promise<void> {
    const f = this.feriaDescarga() || this.ferias()[0];
    if (!f) return;
    this.errorLista.set(null);
    try {
      descargarBlob(await firstValueFrom(this.api.descuentosDeFeria(f)), 'descuentos-nomina-feria-proveedores-externos.xlsx');
    } catch (e) {
      this.errorLista.set(leerErrorApi(e, 'No se pudo descargar el archivo.').mensaje);
    }
  }

  pedirDeshacer(c: CargaExterna): void {
    this.anulandoLinea.set(null);
    this.deshaciendo.set(c.id);
    this.motivo.set('');
  }

  pedirAnular(l: LineaExterna): void {
    this.deshaciendo.set(null);
    this.anulandoLinea.set(l.id);
    this.motivo.set('');
  }

  cancelarMotivo(): void {
    this.deshaciendo.set(null);
    this.anulandoLinea.set(null);
    this.motivo.set('');
  }

  async deshacer(c: CargaExterna): Promise<void> {
    const m = this.motivo().trim();
    if (m.length < 5) { this.errorLista.set('Escribe por qué se deshace la carga (mínimo 5 letras).'); return; }
    if (this.ocupado()) return;
    this.ocupado.set(true);
    this.errorLista.set(null);
    try {
      const r = await firstValueFrom(this.api.deshacer(c.id, m));
      this.cancelarMotivo();
      if (this.abierta()?.id === c.id) this.abierta.set(r);
      this.aviso.set(`Carga #${c.id} deshecha: sus ${c.lineas_activas} ventas quedaron anuladas y ya no se descuentan.`);
      await this.recargarCargas();
    } catch (e) {
      this.errorLista.set(leerErrorApi(e, 'No se pudo deshacer la carga.').mensaje);
    } finally {
      this.ocupado.set(false);
    }
  }

  async anularLinea(l: LineaExterna): Promise<void> {
    const m = this.motivo().trim();
    if (m.length < 5) { this.errorLista.set('Escribe por qué se anula la venta (mínimo 5 letras).'); return; }
    if (this.ocupado()) return;
    this.ocupado.set(true);
    this.errorLista.set(null);
    try {
      this.abierta.set(await firstValueFrom(this.api.anularLinea(l.id, m)));
      this.cancelarMotivo();
      this.aviso.set(`Venta de ${l.nombre ?? l.numero_documento} (fila ${l.fila}) anulada.`);
      await this.recargarCargas();
    } catch (e) {
      this.errorLista.set(leerErrorApi(e, 'No se pudo anular la venta.').mensaje);
    } finally {
      this.ocupado.set(false);
    }
  }

  chip(estado: string): string {
    switch (estado) {
      case 'OK': case 'ACTIVA': return 'verde';
      case 'EXCEDE_CUPO': return 'ambar';
      case 'ERROR': return 'rojo';
      default: return 'gris';
    }
  }

  etiqueta(estado: string): string {
    switch (estado) {
      case 'OK': return 'Lista';
      case 'EXCEDE_CUPO': return 'Excede cupo';
      case 'ERROR': return 'Error';
      case 'ACTIVA': return 'Activa';
      case 'DESHECHA': return 'Deshecha';
      case 'ANULADA': return 'Anulada';
      default: return estado;
    }
  }
}
