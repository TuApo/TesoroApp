import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';
import { VacanteDeProceso } from './historial-laboral.reglas';

/** Datos de la vacante de cada proceso de la persona (ms-hr, 28-nov-2026). */
@Injectable({ providedIn: 'root' })
export class HistorialLaboralService {
  private readonly http = inject(HttpClient);
  private readonly base = `${(environment.apiUrl || '').replace(/\/$/, '')}/gestion_contratacion`;

  /** `GET /gestion_contratacion/historial-laboral/vacantes/?numero_documento=` */
  vacantes(numeroDocumento: string): Observable<VacanteDeProceso[]> {
    return this.http.get<VacanteDeProceso[]>(`${this.base}/historial-laboral/vacantes/`, {
      params: { numero_documento: String(numeroDocumento).trim() },
    });
  }
}
