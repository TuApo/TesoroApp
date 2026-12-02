import { Injectable, inject } from '@angular/core';

import { FincoreApi } from './fincore-api.service';

/**
 * Registro de plantillas de FinCore (ADR-018), `/api/v1/fincore/plantillas`. Archivo propio del frente `plantillas`
 * para no tocar el cliente común. Todo viaja en snake_case, en ambos sentidos (JacksonConfig de commons).
 */

export type Familia =
  | 'ARCHIVO_PLANO' | 'XML_ELECTRONICO' | 'CORREO' | 'DOCUMENTO_PDF' | 'ASIENTO' | 'HOMOLOGACION'
  | 'DECLARACION' | 'IMPORTACION' | 'PROVEEDOR' | 'REPORTE' | 'EMPRESA' | 'PROMPT_IA';
export type EstadoPlantilla = 'BORRADOR' | 'PENDIENTE_VALIDACION' | 'VIGENTE' | 'RETIRADA';
export type Alcance = 'GLOBAL' | 'GRUPO' | 'EMPRESA';

export interface HallazgoPlantilla { nivel: 'ERROR' | 'AVISO'; codigo: string; mensaje: string; ruta: string | null; }

export interface FamiliaResumen {
  familia: Familia; titulo: string; cubre: string; motor: string; critica: boolean; normativa: boolean;
  nativas: number; adaptadas: number; vigentes: number; pendientes: number;
}

/** Fila del catálogo: igual para una plantilla nativa (ref = id) y una adaptada (ref = ORIGEN:clave). */
export interface ResumenPlantilla {
  ref: string; origen: string; familia: Familia; codigo: string; nombre: string; alcance: string; estado: string;
  version: number | null; version_txt: string | null; sha256: string | null; valid_from: string | null; valid_to: string | null;
  fuente: string | null; editable: boolean; pantalla: string; critica: boolean; normativa: boolean; motor: string; pendientes: number;
}

export interface Plantilla {
  id: string; familia: Familia; codigo: string; nombre: string; descripcion: string | null; alcance: Alcance; alcance_ref: string;
  motor: string; critica: boolean; normativa: boolean; creado_por: string | null; creado_en: string;
}

export interface VersionPlantilla {
  id: string; plantilla_id: string; version_num: number; estado: string; valid_from: string; valid_to: string | null;
  recorded_at: string; publicada_en: string | null; superseded_at: string | null; contenido: string; sha256: string;
  muestra: string | null; oro_salida: string | null; oro_sha256: string | null; fuente: string | null; fuente_url: string | null;
  fuente_consultada_en: string | null; motivo: string | null; autor: string | null; autor_ref: string | null; editor: string | null;
  editor_ref: string | null; aprobador: string | null; aprobador_ref: string | null; aprobado_en: string | null; aprobador2: string | null;
  aprobador2_ref: string | null; aprobado2_en: string | null; origen_paquete: string | null; recorte_de: string | null;
}

export interface EstadoOperativo {
  usable: boolean; codigo: string; motivo: string; plantilla_id: string | null; version_id: string | null; version_num: number | null; alcance: string | null;
}

export interface DetalleNativa { plantilla: Plantilla; versiones: VersionPlantilla[]; operativo_hoy: EstadoOperativo; editable: boolean; }

export interface DetalleAdaptada { resumen: ResumenPlantilla; definicion: unknown; versiones: Record<string, unknown>[]; nota: string; }

/** Vista previa: SIEMPRE marcada. Texto o base64 (PDF); sin contenido si la definición no se pudo rendir. */
export interface VistaPrevia {
  marcada: boolean; leyenda: string; estado: string; texto: string | null; base64: string | null; mime: string | null;
  nombre_sugerido: string | null; partes: Record<string, string>; hallazgos: HallazgoPlantilla[];
}

export interface NuevaVersion {
  contenido?: string | null; muestra?: string | null; oro_salida?: string | null; valid_from?: string | null; valid_to?: string | null;
  fuente?: string | null; fuente_url?: string | null; fuente_consultada_en?: string | null; motivo?: string | null; desde_version_id?: string | null;
}

export interface NuevaPlantilla {
  familia: Familia; codigo: string; nombre: string; descripcion?: string | null; alcance: Alcance;
  critica?: boolean | null; normativa?: boolean | null; version: NuevaVersion;
}

/** Quien opera: la pantalla deshabilita con su explicación lo que el servidor no le va a permitir. */
export interface UsuarioFincore {
  ref: string | null; nombre: string | null; es_admin: boolean;
  /** Rol CONSULTA o REVISOR_FISCAL en la empresa actual: el servidor rechaza toda escritura con 403. */
  solo_lectura?: boolean;
}

export interface CambioDiff { campo: string; antes: string | null; despues: string | null; }
export interface Diff {
  a: { id: string; version: number; estado: string; sha256: string }; b: { id: string; version: number; estado: string; sha256: string }; cambios: CambioDiff[];
}

export interface ResultadoImportacion {
  paquete: string; version: string; alcance: string; ya_aplicado?: boolean; aplicado: boolean;
  acciones: { plantilla: string; familia: string; accion: string; sha256: string; estado_al_importar?: string }[];
  errores: HallazgoPlantilla[]; plantillas_creadas?: number; versiones_pendientes?: number;
}

@Injectable({ providedIn: 'root' })
export class PlantillasApi {
  private api = inject(FincoreApi);
  private readonly r = '/plantillas';

  usuario() { return this.api.get<UsuarioFincore>(`${this.r}/sesion`); }
  familias() { return this.api.get<FamiliaResumen[]>(`${this.r}/familias`); }
  listar(familia?: Familia | null) { return this.api.get<ResumenPlantilla[]>(this.r, { familia: familia ?? null }); }
  detalle(ref: string) { return this.api.get<DetalleNativa | DetalleAdaptada>(`${this.r}/${encodeURIComponent(ref)}`); }
  calculos() { return this.api.get<string[]>(`${this.r}/calculos`); }

  crear(n: NuevaPlantilla) { return this.api.post<{ plantilla: Plantilla; version: VersionPlantilla }>(this.r, n); }
  nuevaVersion(plantillaId: string, n: NuevaVersion) { return this.api.post<VersionPlantilla>(`${this.r}/${plantillaId}/versiones`, n); }
  editar(versionId: string, n: NuevaVersion) { return this.api.put<VersionPlantilla>(`${this.r}/versiones/${versionId}`, n); }
  enviar(versionId: string) { return this.api.post<{ version: VersionPlantilla; requisitos: HallazgoPlantilla[] }>(`${this.r}/versiones/${versionId}/enviar`, null); }
  requisitos(versionId: string) { return this.api.get<HallazgoPlantilla[]>(`${this.r}/versiones/${versionId}/requisitos`); }
  aprobar(versionId: string) {
    return this.api.post<{ version: VersionPlantilla; requisitos: HallazgoPlantilla[]; falta?: string }>(`${this.r}/versiones/${versionId}/aprobar`, null);
  }
  rechazar(versionId: string, motivo: string) { return this.api.post<VersionPlantilla>(`${this.r}/versiones/${versionId}/rechazar`, { motivo }); }
  retirar(versionId: string, motivo: string) { return this.api.post<VersionPlantilla>(`${this.r}/versiones/${versionId}/retirar`, { motivo }); }

  /** Vista previa marcada de una versión nativa (con su muestra o la sintética de la familia). */
  previaVersion(versionId: string) { return this.api.post<VistaPrevia>(`${this.r}/versiones/${versionId}/previa`, null); }
  /** Vista previa marcada de una plantilla adaptada (ref = ORIGEN:clave). */
  previaAdaptada(ref: string) { return this.api.post<VistaPrevia>(`${this.r}/${encodeURIComponent(ref)}/previa`, null); }
  diff(a: string, b: string) { return this.api.get<Diff>(`${this.r}/versiones/${a}/diff/${b}`); }

  exportar(ids: string[]) { return this.api.descargar(`${this.r}/exportar`, { ids: ids.join(',') }); }
  importar(archivo: File, alcance: Alcance, aplicar: boolean) {
    const fd = new FormData();
    fd.append('archivo', archivo, archivo.name);
    return this.api.post<ResultadoImportacion>(`${this.r}/importar${aplicar ? '' : '/previa'}`, fd, { alcance });
  }
}
