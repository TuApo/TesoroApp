import { InjectionToken, inject } from '@angular/core';
import { SyncService } from '../sync/sync.service';
import { EntradaOperacion, FilaConsulta, ManejadorOperacion, OperacionLocal } from '../sync/sync.modelos';
import { FiltroConsulta } from '../sync/consulta-local';

/** Tipos de comando que el servidor ya ejecuta (`ComandoSubirDocumento`, `ComandosContratacion`). */
export const TIPO_DOCUMENTO = 'docs.documento.subir';
export const TIPO_BIOMETRIA = 'hr.biometria.subir';

/** Lo único que este módulo necesita del motor de `core/sync`. Un token para poder probarlo sin él. */
export interface PuertoSyncDocumentos {
  /** Al resolver está en disco. Lanza si el motor no está disponible en este entorno. */
  encolar(op: EntradaOperacion): Promise<OperacionLocal>;
  registrarManejador(m: ManejadorOperacion): void;
  iniciar(): Promise<void>;
  /** Lo descargado por los conjuntos, ya descifrado. */
  consultar(filtro: FiltroConsulta): Promise<FilaConsulta[]>;
}

export const SYNC_DOCUMENTOS = new InjectionToken<PuertoSyncDocumentos>('SYNC_DOCUMENTOS', {
  providedIn: 'root',
  factory: () => inject(SyncService),
});
