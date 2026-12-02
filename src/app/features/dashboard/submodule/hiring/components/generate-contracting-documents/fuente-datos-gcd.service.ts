import { Injectable, inject } from '@angular/core';
import { Observable, of } from 'rxjs';
import { CasoLocalService } from '@/app/core/documentos-offline/caso-local.service';
import { GestionDocumentalService } from '../../service/gestion-documental/gestion-documental.service';
import { HiringService } from '../../service/hiring.service';
import { RegistroProcesoContratacion } from '../../service/registro-proceso-contratacion/registro-proceso-contratacion';
import { SalarioMinimoService } from '../../service/salario-minimo/salario-minimo.service';
import { VacantesService } from '../../service/vacantes/vacantes.service';

/** Lo que leen los generadores. Una sola interfaz, venga de la red o del caso en el equipo. */
export interface FuenteDatosDocumentos {
  candidato(documento: string, tipoDoc?: string): Observable<any>;
  contratacion(documento: string): Observable<any>;
  vacante(id: string | number): Observable<any>;
  expediente(documento: string, tipoDoc?: string | null): Observable<any[]>;
  vigenciasSalario(): Observable<any[]>;
}

/**
 * Con red responde exactamente lo que responden los servicios de siempre y deja copia cifrada;
 * sin red responde la copia. El manejo de errores de cada generador no cambia.
 */
@Injectable({ providedIn: 'root' })
export class FuenteDatosGcdService implements FuenteDatosDocumentos {
  private readonly casos = inject(CasoLocalService);
  private readonly registro = inject(RegistroProcesoContratacion);
  private readonly contratacionSrv = inject(HiringService);
  private readonly vacantes = inject(VacantesService);
  private readonly gestion = inject(GestionDocumentalService);
  private readonly salario = inject(SalarioMinimoService);

  candidato(documento: string, tipoDoc?: string): Observable<any> {
    return this.casos.conRespaldo(`candidato:${documento}:${tipoDoc ?? ''}`,
      () => this.registro.getCandidatoPorDocumento(documento, true, tipoDoc));
  }

  contratacion(documento: string): Observable<any> {
    return this.casos.conRespaldo(`contratacion:${documento}`, () => this.contratacionSrv.buscarEncontratacion(documento));
  }

  vacante(id: string | number): Observable<any> {
    return this.casos.conRespaldo(`vacante:${id}`, () => this.vacantes.obtenerVacante(id as any));
  }

  expediente(documento: string, tipoDoc?: string | null): Observable<any[]> {
    if (!documento) return of([]);
    return this.casos.conRespaldo(`expediente:${documento}`, () => this.gestion.getDocumentosDeCandidato(documento, { tipoDoc }));
  }

  vigenciasSalario(): Observable<any[]> {
    return this.casos.conRespaldo('catalogo:vigencias-salario', () => this.salario.vigencias() as Observable<any[]>);
  }
}
