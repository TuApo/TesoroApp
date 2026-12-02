import { DestroyRef, Injectable, Signal, effect, inject, signal, untracked } from '@angular/core';
import { Subscription } from 'rxjs';

import { mensajeError } from '../pages/comprobantes/comprobante-util';
import { FincoreApi } from './fincore-api.service';
import { FincoreContexto } from './fincore-contexto.service';
import { PlantillasApi } from './plantillas-api.service';

/** Fila del servicio tal como llega (snake_case). */
export type Fila = Record<string, any>;

export const MOTIVO_SOLO_LECTURA = 'Su rol en esta empresa es de solo lectura: puede consultar, no registrar ni aprobar';

/** Error del servidor con su código de regla de negocio (PERIODO_CERRADO, SEGREGACION…) delante del mensaje. */
export function errorConCodigo(e: unknown, porDefecto?: string): string {
  const texto = mensajeError(e, porDefecto);
  const cuerpo = (e as { error?: unknown } | null)?.error;
  const codigo = cuerpo && typeof cuerpo === 'object' ? (cuerpo as { codigo?: unknown }).codigo : null;
  return typeof codigo === 'string' && codigo ? `${codigo}: ${texto}` : texto;
}

/**
 * Lo que dice /plantillas/sesion para la empresa activa: las pantallas deshabilitan lo que el servidor rechazaría.
 * Se llama desde el contexto de inyección de un componente.
 */
export function soloLecturaEmpresa(): Signal<boolean> {
  const plantillas = inject(PlantillasApi);
  const ctx = inject(FincoreContexto);
  const estado = signal(false);
  let pedido: Subscription | undefined;
  effect(() => {
    const empresa = ctx.empresaId();
    untracked(() => {
      estado.set(false);
      pedido?.unsubscribe();   // una respuesta tardía de la empresa anterior no pisa la de esta
      if (empresa) pedido = plantillas.usuario().subscribe({ next: u => estado.set(u?.solo_lectura === true), error: () => estado.set(false) });
    });
  });
  inject(DestroyRef).onDestroy(() => pedido?.unsubscribe());
  return estado;
}

/**
 * Cliente del frente i3-cierre de FinCore: cierre anual en período 13, recurrentes y reversas programadas, TRM y diferencia
 * en cambio, espejos e inversiones del grupo, libros oficiales, flujo/patrimonio/notas, indicadores e informe de aportes.
 * Archivo propio para no chocar en fincore-api.service.ts. Los cuerpos viajan en snake_case.
 */
@Injectable({ providedIn: 'root' })
export class CierreApi {
  private api = inject(FincoreApi);

  // ── Cierre anual ──
  cierreAnualPrevia(anio: number) { return this.api.get<Fila>(`/cierre/${anio}/anual/previa`); }
  cierreAnualGenerar(anio: number, constancia_sin_impuesto: boolean, motivo: string | null) {
    return this.api.post<Fila>(`/cierre/${anio}/anual`, { constancia_sin_impuesto, motivo });
  }

  // ── Recurrentes ──
  recurrentes() { return this.api.get<Fila[]>('/contabilidad/recurrentes'); }
  crearRecurrente(r: Fila) { return this.api.post<Fila>('/contabilidad/recurrentes', r); }
  nuevaVersionRecurrente(plantillaId: string, r: Fila) { return this.api.post<Fila>(`/contabilidad/recurrentes/${plantillaId}/versiones`, r); }
  aprobarRecurrente(versionId: string) { return this.api.post<Fila>(`/contabilidad/recurrentes/versiones/${versionId}/aprobar`, null); }
  rechazarRecurrente(versionId: string, motivo: string) { return this.api.post<Fila>(`/contabilidad/recurrentes/versiones/${versionId}/rechazar`, { motivo }); }
  bandejaRecurrentes() { return this.api.get<Fila[]>('/contabilidad/recurrentes/bandeja'); }
  descartarBandeja(id: string, motivo: string) { return this.api.post<Fila>(`/contabilidad/recurrentes/bandeja/${id}/descartar`, { motivo }); }
  reintentarBandeja(id: string) { return this.api.post<Fila>(`/contabilidad/recurrentes/bandeja/${id}/reintentar`, null); }
  programarReversa(entryId: string, fecha: string, motivo: string) { return this.api.post<Fila>(`/comprobantes/${entryId}/reversa-programada`, { fecha, motivo }); }
  reversasPendientes(entryId: string) { return this.api.get<Fila[]>(`/comprobantes/${entryId}/reversas-programadas`); }
  cancelarReversa(id: string) { return this.api.delete<Fila>(`/contabilidad/reversas-programadas/${id}`); }

  // ── TRM y diferencia en cambio ──
  trm(f: { moneda?: string; desde?: string; hasta?: string }) { return this.api.get<Fila[]>('/contabilidad/trm', f); }
  registrarTrm(t: Fila) { return this.api.post<Fila>('/contabilidad/trm', t); }
  difCambioPrevia(c: { anio: number; periodo: number; moneda: string }) { return this.api.post<Fila>('/contabilidad/diferencia-cambio/previa', c); }
  difCambioGenerar(c: { anio: number; periodo: number; moneda: string }) { return this.api.post<Fila>('/contabilidad/diferencia-cambio', c); }
  auxiliarFiscal(hasta: string) { return this.api.get<Fila>('/contabilidad/diferencia-cambio/auxiliar-fiscal', { hasta }); }

  // ── Grupo: espejos, inversiones, homologación ──
  espejos() { return this.api.get<Fila[]>('/intercompania/espejos'); }
  proponerEspejo(entry_id: string, empresa_destino: string) { return this.api.post<Fila>('/intercompania/espejos', { entry_id, empresa_destino }); }
  rechazarEspejo(id: string, motivo: string) { return this.api.post<Fila>(`/intercompania/espejos/${id}/rechazar`, { motivo }); }
  inversiones(grupoId: string) { return this.api.get<Fila[]>(`/consolidacion/grupos/${grupoId}/inversiones`); }
  agregarInversion(grupoId: string, i: Fila) { return this.api.post<Fila>(`/consolidacion/grupos/${grupoId}/inversiones`, i); }
  quitarInversion(grupoId: string, inversionId: string) { return this.api.delete<Fila>(`/consolidacion/grupos/${grupoId}/inversiones/${inversionId}`); }
  /** El grupo se guarda por nombre; `tabla_homologacion` vacía la quita (vuelve a sumar por código). */
  guardarGrupoConHomologacion(g: Fila) { return this.api.post<Fila>('/consolidacion/grupos', g); }

  // ── Libros oficiales ──
  librosOficiales(anio?: number) { return this.api.get<Fila[]>('/reportes/libros-oficiales', { anio }); }
  emitirLibro(tipo: string, anio: number, periodo: number) { return this.api.post<Fila>('/reportes/libros-oficiales', { tipo, anio, periodo }); }
  archivoLibro(id: string) { return this.api.descargar(`/reportes/libros-oficiales/${id}/archivo`); }
  verificarLibro(id: string) { return this.api.get<Fila>(`/reportes/libros-oficiales/${id}/verificacion`); }

  // ── Flujo de efectivo, patrimonio y notas ──
  flujoEfectivo(anio: number) { return this.api.get<Fila>(`/reportes/eeff/${anio}/flujo-efectivo`); }
  cambiosPatrimonio(anio: number) { return this.api.get<Fila>(`/reportes/eeff/${anio}/cambios-patrimonio`); }
  notasEeff(anio: number) { return this.api.get<Fila>(`/reportes/eeff/${anio}/notas`); }
  guardarNotaEeff(anio: number, codigo: string, texto: string) { return this.api.put<Fila>(`/reportes/eeff/${anio}/notas/${encodeURIComponent(codigo)}`, { texto }); }

  // ── Cumplimiento ──
  indicadores(anio: number) { return this.api.get<Fila>('/cumplimiento/indicadores', { anio }); }
  informeAportes(anio: number, mes: number) { return this.api.get<Fila>('/cumplimiento/informe-aportes', { anio, mes }); }
  informeAportesCsv(anio: number, mes: number, usuaria: string) { return this.api.descargar('/cumplimiento/informe-aportes.csv', { anio, mes, usuaria }); }
  sellarInformeAportes(anio: number, mes: number) { return this.api.post<Fila>('/cumplimiento/informe-aportes', null, { anio, mes }); }

  // ── Dimensiones libres ──
  crearDimensionLibre(d: { codigo: string; nombre: string; orden: number | null }) { return this.api.post<Fila>('/dimensiones', d); }
}
