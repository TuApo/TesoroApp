import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpEvent, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';

export type EstadoArchivo = 'COLA' | 'ANALIZANDO' | 'LISTO' | 'ERROR';
export type EstadoPiezaMesa = 'PROPUESTA' | 'CONFIRMADA' | 'PUBLICADA';

export interface LoteResumen {
  id: number; nombre: string | null; cedulaDefecto: string | null; estado: string; creadoPor: string | null; actualizadoEn: string;
  archivos: number; enCola: number; piezas: number; porRevisar: number; confirmadas: number; publicadas: number;
}
export interface OtroTipo { typeId: number; tipo: string; confianza: number; }
export interface CandidatoPersona { cedula: string; nombre: string | null; hojas: number; enArchivo: boolean; conocido: boolean; }
export interface PiezaMesa {
  id: number; archivoId: number; desde: number; hasta: number; motivoCorte: string | null;
  propTypeId: number | null; propTipo: string | null; propConfianza: number | null; propMotivo: string | null; propOtros: OtroTipo[];
  propCedula: string | null; propFuente: string | null; propCerteza: number | null; propCandidatos: CandidatoPersona[];
  typeId: number | null; tipo: string | null; cedula: string | null; nombrePersona: string | null; anio: number | null; contrato: string | null;
  estado: EstadoPiezaMesa; origen: string; confirmadaPor: string | null; confirmadaEn: string | null;
  documentId: number | null; vigente: boolean | null; nombreFinal: string | null; errorPublicar: string | null;
}
export interface ArchivoMesa {
  id: number; nombre: string; rutaOrigen: string | null; tamano: number; paginas: number; estado: EstadoArchivo;
  hojasTotal: number; hojasHechas: number; hojasConTexto: number; hojasIa: number; hojasSinLeer: number; degradado: boolean;
  aviso: string | null; error: string | null; intentos: number; piezas: PiezaMesa[]; fuentes: Record<number, string>;
}
export interface LoteDetalle { lote: LoteResumen; archivos: ArchivoMesa[]; iaDisponible: boolean; umbralPropuesta: number; umbralAlta: number; }
export interface ProgresoArchivo { id: number; estado: EstadoArchivo; hojasTotal: number; hojasHechas: number; degradado: boolean; aviso: string | null; error: string | null; }
export interface Progreso { archivos: ProgresoArchivo[]; trabajando: boolean; }
export interface SubidaArchivo { archivo: ArchivoMesa; repetido: boolean; }
export interface PiezaEntradaMesa { id: number | null; desde: number; hasta: number; typeId: number | null; cedula: string | null; anio: number | null; contrato: string | null; confirmada: boolean; }
export interface PiezaCambios { typeId?: number; quitarTipo?: boolean; cedula?: string; quitarCedula?: boolean; anio?: number; contrato?: string; confirmada?: boolean; }
export interface LineaActa {
  piezaId: number; archivo: string; desde: number; hasta: number; cedula: string; persona: string | null; tipo: string | null;
  documentId: number | null; vigente: boolean | null; ok: boolean; yaPublicada: boolean; nombreFinal: string | null; error: string | null;
}
export interface PublicarRespuesta { publicadas: number; fallidas: number; pendientes: number; acta: LineaActa[]; }

export interface PropuestaOcr { pendientes: number; aEncolar: number; tipoSaltaOcr: boolean; nota: string; }
export interface InformeTipo {
  typeId: number; tipo: string; documentos: number; ocrListo: number; candidatos: number; duenos: number; ilegibles: number; elegidas: number;
  estado: 'LISTO' | 'POCOS' | 'SIN_REFERENCIA'; motivo: string | null; palabras: number | null; frases: number | null; propuestaOcr: PropuestaOcr | null;
}
export interface InformeReferencias {
  porTipo: number; tiposAnalizados: number; listos: number; pocos: number; sinReferencia: number; documentosPropuestosOcr: number;
  horasEstimadasOcr: number; aplicado: boolean; tipos: InformeTipo[];
}
export interface Corrida { id: number; modo: 'SIMULAR' | 'APLICAR'; porTipo: number; estado: 'EN_CURSO' | 'LISTA' | 'ERROR'; error: string | null; informe: InformeReferencias | null; creadoEn: string; finEn: string | null; }

@Injectable({ providedIn: 'root' })
export class MesaService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_documental/area/mesa`;

  lotes(cerrados = false): Observable<LoteResumen[]> { return this.http.get<LoteResumen[]>(`${this.base}/lotes`, { params: { cerrados } }); }
  crearLote(nombre: string | null, cedulaDefecto: string | null): Observable<LoteDetalle> { return this.http.post<LoteDetalle>(`${this.base}/lotes`, { nombre, cedulaDefecto }); }
  lote(id: number): Observable<LoteDetalle> { return this.http.get<LoteDetalle>(`${this.base}/lotes/${id}`); }
  cambiarLote(id: number, c: { nombre?: string; cedulaDefecto?: string; cerrar?: boolean }): Observable<LoteResumen> { return this.http.patch<LoteResumen>(`${this.base}/lotes/${id}`, c); }
  progreso(id: number): Observable<Progreso> { return this.http.get<Progreso>(`${this.base}/lotes/${id}/progreso`); }

  subir(lote: number, archivo: File, ruta: string | null): Observable<HttpEvent<SubidaArchivo>> {
    const f = new FormData();
    f.append('archivo', archivo, archivo.name);
    if (ruta) f.append('ruta', ruta);
    return this.http.post<SubidaArchivo>(`${this.base}/lotes/${lote}/archivos`, f, { reportProgress: true, observe: 'events' });
  }

  hoja(archivo: number, n: number, dpi: number): Observable<Blob> {
    return this.http.get(`${this.base}/archivos/${archivo}/hojas/${n}`, { params: new HttpParams().set('dpi', dpi), responseType: 'blob' });
  }
  quitarArchivo(archivo: number): Observable<LoteResumen> { return this.http.delete<LoteResumen>(`${this.base}/archivos/${archivo}`); }
  reanalizar(archivo: number): Observable<ArchivoMesa> { return this.http.post<ArchivoMesa>(`${this.base}/archivos/${archivo}/reanalizar`, null); }
  guardarPiezas(archivo: number, piezas: PiezaEntradaMesa[]): Observable<LoteDetalle> { return this.http.put<LoteDetalle>(`${this.base}/archivos/${archivo}/piezas`, { piezas }); }
  cambiarPieza(id: number, c: PiezaCambios): Observable<PiezaMesa> { return this.http.patch<PiezaMesa>(`${this.base}/piezas/${id}`, c); }
  confirmarSeguras(lote: number): Observable<{ confirmadas: number; restantes: number }> { return this.http.post<{ confirmadas: number; restantes: number }>(`${this.base}/lotes/${lote}/confirmar-seguras`, null); }
  publicar(lote: number, piezaIds: number[] | null): Observable<PublicarRespuesta> { return this.http.post<PublicarRespuesta>(`${this.base}/lotes/${lote}/publicar`, { piezaIds }); }

  simular(porTipo: number): Observable<Corrida> { return this.http.post<Corrida>(`${this.base}/referencias/simular`, null, { params: { porTipo } }); }
  aplicar(porTipo: number): Observable<Corrida> { return this.http.post<Corrida>(`${this.base}/referencias/aplicar`, null, { params: { porTipo } }); }
  corrida(id: number): Observable<Corrida> { return this.http.get<Corrida>(`${this.base}/referencias/corridas/${id}`); }
  ultima(): Observable<Corrida | null> { return this.http.get<Corrida | null>(`${this.base}/referencias/ultima`); }
}
