import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '@/environments/environment';
import { conAliasCamel } from './claves-api';
import { FiltroTablero, TableroAfiliaciones } from '../models/afiliaciones-tablero.models';

/**
 * Fuente del tablero de AFILIACIONES (bloque superior del dashboard del módulo).
 * Un solo GET agregado en ms-hr: no trae filas, solo cifras.
 */
@Injectable({ providedIn: 'root' })
export class AfiliacionesTableroService {
  private http = inject(HttpClient);
  private url = `${environment.apiUrl}/gestion_afiliaciones/tablero`;

  tablero(f: FiltroTablero): Observable<TableroAfiliaciones> {
    let p = new HttpParams()
      .set('desde', f.desde)
      .set('hasta', f.hasta)
      .set('base', f.base);
    if (f.empresa) p = p.set('empresa', f.empresa);
    if (f.empresaUsuaria) p = p.set('empresa_usuaria', f.empresaUsuaria);
    if (f.oficina) p = p.set('oficina', f.oficina);
    return this.http.get<any>(this.url, { params: p }).pipe(map(v => conAliasCamel(v) as TableroAfiliaciones));
  }
}
