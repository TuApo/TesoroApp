import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';

export interface Opcion { valor: string; texto: string; total: number | null; }
export interface TipoDoc { id: number; nombre: string; padreId: number | null; }
export interface CatalogoAccesos {
  empresas: Opcion[]; clientes: Opcion[]; oficinas: Opcion[]; fincas: Opcion[]; roles: Opcion[];
  tipos: TipoDoc[]; sujetos: string[]; alcances: string[]; puedeEditar: boolean;
}
export interface Regla {
  id: number; nombre: string | null;
  sujetoTipo: string; sujetoValor: string | null; sujetoEtiqueta: string | null;
  alcanceTipo: string; alcanceValor: string | null; alcanceEtiqueta: string | null;
  tipos: number[]; acciones: string[]; vigenteDesde: string | null; vigenteHasta: string | null;
  activa: boolean; vigente: boolean; motivo: string | null;
  creadaPor: string | null; creadaEn: string | null; actualizadaPor: string | null; actualizadaEn: string | null;
}
export interface Etiquetado { tipo: string; valor: string | null; etiqueta: string | null; }
export interface LoteReglas {
  sujetos: Etiquetado[]; alcances: Etiquetado[]; tipos: number[]; acciones: string[];
  vigenteDesde: string | null; vigenteHasta: string | null; nombre: string | null; motivo: string | null;
}
export interface EdicionRegla {
  nombre: string | null; tipos: number[]; acciones: string[];
  vigenteDesde: string | null; vigenteHasta: string | null; motivo: string | null;
}
export interface CambioRegla { id: number; accion: string; antes: string | null; despues: string | null; motivo: string | null; actorId: string | null; en: string | null; }
export interface ModoRol { rol: string; modo: string; actualizadoEn: string | null; }
export interface ModosRespuesta { items: ModoRol[]; noAcotables: string[]; siempreReglas: string[]; }
export interface Vinculo { id: number; cedula: string; clienteClave: string; clienteNombre: string | null; activo: boolean; creadoEn: string | null; }

export interface CuentaTipo { tipoId: number; nombre: string; total: number; }
export interface ReglaSimulada { regla: Regla; contado: boolean; documentos: number | null; porTipo: CuentaTipo[]; }
export interface ComparaTipo { tipoId: number; nombre: string; enPermisoVigente: boolean; enReglasSimuladas: boolean; }
export interface SimulacionPersona {
  persona: { cedula: string; nombre: string; correo: string; empresa: string };
  roles: string[]; sedes: string[]; clientes: string[]; esCliente: boolean; administra: boolean;
  documentosPropios: number | null;
  vigente: { tipos: { id: number; nombre: string }[]; filasEnTabla: number; filtraEndpoints: boolean; aviso: string };
  simulado: { aplicado: boolean; aviso: string; resumen: string; acotadoPorReglas: boolean; reglas: ReglaSimulada[]; conteoSinUnir: string };
  comparacion: ComparaTipo[];
  avisos: string[];
}
export interface SimulacionDocumento {
  documento: { id: number; titulo: string; cedula: string; tipoId: number; tipo: string; procesoId: number | null; activo: boolean };
  contratos: { procesoId: number; empresa: string | null; clienteClave: string | null; oficina: string | null; finca: string | null }[];
  contratosDisponibles: boolean;
  vigente: { cedulasConPermisoDelTipo: string[]; filtraEndpoints: boolean; aviso: string };
  simulado: { aplicado: boolean; aviso: string; reglas: Regla[] };
  avisos: string[];
}

@Injectable({ providedIn: 'root' })
export class AccesosService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_documental/area/accesos`;

  catalogo(): Observable<CatalogoAccesos> { return this.http.get<CatalogoAccesos>(`${this.base}/catalogo`); }

  reglas(): Observable<{ items: Regla[] }> { return this.http.get<{ items: Regla[] }>(`${this.base}/reglas`); }
  crearReglas(l: LoteReglas): Observable<{ ids: number[] }> { return this.http.post<{ ids: number[] }>(`${this.base}/reglas`, l); }
  editarRegla(id: number, e: EdicionRegla): Observable<Regla> { return this.http.put<Regla>(`${this.base}/reglas/${id}`, e); }
  activarRegla(id: number, activa: boolean, motivo: string | null): Observable<Regla> {
    return this.http.post<Regla>(`${this.base}/reglas/${id}/${activa ? 'reactivar' : 'desactivar'}`, { motivo });
  }
  historial(id: number): Observable<{ items: CambioRegla[] }> { return this.http.get<{ items: CambioRegla[] }>(`${this.base}/reglas/${id}/historial`); }

  modos(): Observable<ModosRespuesta> { return this.http.get<ModosRespuesta>(`${this.base}/modos`); }
  cambiarModo(rol: string, modo: string): Observable<unknown> { return this.http.put(`${this.base}/modos/${encodeURIComponent(rol)}`, { modo }); }

  vinculos(): Observable<{ items: Vinculo[] }> { return this.http.get<{ items: Vinculo[] }>(`${this.base}/vinculos`); }
  vincular(cedula: string, clienteClave: string, clienteNombre: string): Observable<unknown> {
    return this.http.post(`${this.base}/vinculos`, { cedula, clienteClave, clienteNombre });
  }
  activarVinculo(id: number, activo: boolean): Observable<unknown> {
    return this.http.post(`${this.base}/vinculos/${id}/${activo ? 'reactivar' : 'desactivar'}`, {});
  }

  simularPersona(cedula: string): Observable<SimulacionPersona> {
    return this.http.get<SimulacionPersona>(`${this.base}/simular/persona`, { params: new HttpParams().set('cedula', cedula.trim()) });
  }
  simularDocumento(id: number): Observable<SimulacionDocumento> {
    return this.http.get<SimulacionDocumento>(`${this.base}/simular/documento/${id}`);
  }
}
