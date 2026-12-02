import { Observable } from 'rxjs';

import {
  ActividadCatalogo, ComandoVr, EmparejarVisor, EstadoConexion, EventoStream, EventoVr, FiltroHistorial, NuevaPersonaInvitada,
  NuevaSesion, Pagina, PersonaVr, RecordJuego, ResumenCandidatoVr, SalaVr, SesionResumen, SesionVr, TipoComando,
  VisorVr,
} from '../models/vr.models';

/**
 * Lo que la tablet le pide a ms-vr (§10 del contrato). Dos implementaciones: `VrHttpFuente`
 * (la real) y `VrMockFuente` (modo simulado, sin backend). Las pantallas solo ven esta
 * interfaz a través de `VrService`.
 */
export abstract class VrFuente {
  abstract salas(): Observable<SalaVr[]>;
  abstract crearSala(nombre: string): Observable<SalaVr>;

  abstract visores(): Observable<VisorVr[]>;
  abstract emparejar(body: EmparejarVisor): Observable<VisorVr>;
  abstract editarVisor(id: number, cambios: Partial<Pick<VisorVr, 'nombre' | 'color' | 'sala_id'>>): Observable<VisorVr>;
  abstract revocarVisor(id: number): Observable<void>;
  /** `identify` y demás comandos sin sesión: POST /visores/{id}/comandos (hueco anotado en el contrato). */
  abstract comandoVisor(visorId: number, tipo: TipoComando, datos?: Record<string, unknown>): Observable<ComandoVr>;

  abstract buscarPersonas(q: string): Observable<PersonaVr[]>;
  abstract crearPersona(body: NuevaPersonaInvitada): Observable<PersonaVr>;

  abstract crearSesion(body: NuevaSesion): Observable<SesionVr>;
  abstract sesion(id: string): Observable<SesionVr>;
  abstract eventos(id: string, desde?: number | null): Observable<EventoVr[]>;
  abstract comando(sesionId: string, tipo: TipoComando, datos?: Record<string, unknown>): Observable<ComandoVr>;
  abstract vincular(sesionId: string, persona: { persona_id?: number | string; numero_documento?: string }): Observable<SesionVr>;
  abstract historial(f: FiltroHistorial): Observable<Pagina<SesionResumen>>;

  abstract informePdf(sesionId: string): Observable<Blob>;
  abstract certificadoPdf(certificadoId: number): Observable<Blob>;
  abstract anularCertificado(certificadoId: number, motivo: string): Observable<void>;

  abstract actividades(): Observable<ActividadCatalogo[]>;
  abstract informeCargosPdf(sesionId: string): Observable<Blob>;

  abstract records(juego?: string | null): Observable<RecordJuego[]>;
  abstract resumenCandidato(numeroDocumento: string): Observable<ResumenCandidatoVr>;

  /** SSE `/eventos/stream` (`visor`, `sesion`, `evento`, `alerta`). Reconecta solo. */
  abstract stream(onEvento: (e: EventoStream) => void, onEstado: (e: EstadoConexion) => void): { cerrar(): void };
}
