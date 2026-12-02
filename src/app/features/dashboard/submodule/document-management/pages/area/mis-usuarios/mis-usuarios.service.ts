import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';

export interface ClienteAlcance { clave: string; nombre: string; usuarios: number; contratos: number; }
export interface PersonaUsuario {
  id: string; cedula: string; nombre: string | null; correo: string | null; roles: string[]; sedes: string[];
  clientes: string[]; reglasVigentes: number; solicitudesAbiertas: number;
}
export interface EventoActividad { cuando: string | null; categoria: string; accion: string; titulo: string | null; detalle: string | null; referencia: number | null; fuente: string; }
export interface Actividad {
  persona: { cedula: string; nombre: string }; desde: string; hasta: string; items: EventoActividad[];
  porCategoria: Record<string, number>; filasLogAccesos: number | null; recortado: boolean; avisos: string[];
}

@Injectable({ providedIn: 'root' })
export class MisUsuariosService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_documental/area/mis-usuarios`;

  clientes(q: string): Observable<{ items: ClienteAlcance[] }> {
    return this.http.get<{ items: ClienteAlcance[] }>(`${this.base}/clientes`, { params: q.trim() ? new HttpParams().set('q', q.trim()) : undefined });
  }

  personas(q: string, cliente: string | null): Observable<{ items: PersonaUsuario[]; alcance: string }> {
    let p = new HttpParams();
    if (q.trim()) p = p.set('q', q.trim());
    if (cliente) p = p.set('cliente', cliente);
    return this.http.get<{ items: PersonaUsuario[]; alcance: string }>(`${this.base}/personas`, { params: p });
  }

  actividad(cedula: string, desde: string, hasta: string): Observable<Actividad> {
    let p = new HttpParams().set('cedula', cedula);
    if (desde) p = p.set('desde', desde);
    if (hasta) p = p.set('hasta', hasta);
    return this.http.get<Actividad>(`${this.base}/actividad`, { params: p });
  }
}
