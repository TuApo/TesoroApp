import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';

/**
 * Parametrización de oficinas (ms-hr V80_5, pedido 2026-11-11; pestaña de Parametrización de vacantes): responsables por oficina.
 * Por ahora dos: líder de oficina (firma como testigo 1 del contrato) y líder de gestión humana.
 * Solo ADMIN o GERENCIA.
 */
export type CodigoRolOficina = 'LIDER_OFICINA' | 'LIDER_GESTION_HUMANA';

export interface RolOficina {
  codigo: CodigoRolOficina;
  /** Como va en la URL: lider-oficina | lider-gestion-humana. */
  ruta: string;
  nombre: string;
}

/** De dónde sale la firma que usa el contrato, en este orden; null = sin firma. */
export type OrigenFirma = 'CARGADA' | 'CUENTA' | 'BIOMETRIA' | null;

export interface ResponsableOficina {
  id: number;
  oficina: string;
  rol: CodigoRolOficina;
  /** Cuenta de la plataforma: la escogida o, si se escribió a mano, la de su misma cédula; null = no hay. */
  usuario_id: string | null;
  /** La cuenta se encontró por la cédula (no se escogió en el buscador). */
  vinculado_por_cedula?: boolean | number;
  tipo_documento: string;
  documento: string;
  nombre: string;
  /** Firma cargada en esta pantalla. */
  tiene_firma: boolean | number;
  /** Firma digital de su cuenta (Cuenta › Perfil). */
  tiene_firma_cuenta?: boolean | number;
  /** Firma capturada en Cédula y Huella. */
  tiene_firma_biometrica?: boolean | number;
  firma_origen?: OrigenFirma;
  activo: boolean | number;
  actualizado_por?: string | null;
  updated_at?: string | null;
}

export interface ResponsablesOficinas {
  roles: RolOficina[];
  responsables: ResponsableOficina[];
}

/** Cuenta de personal de la plataforma (sin aspirantes ni operarios). */
export interface UsuarioResponsable {
  usuario_id: string;
  tipo_documento: string | null;
  documento: string | null;
  correo: string | null;
  nombre: string | null;
  rol: string | null;
  sede: string | null;
  tiene_firma_cuenta?: boolean | number;
  tiene_firma_biometrica?: boolean | number;
}

export interface ResponsablePayload {
  usuario_id: string | null;
  nombre: string;
  documento: string;
  tipo_documento?: string;
  activo?: boolean;
  /** Ausente = conservar la firma actual; '' = quitarla; data URL PNG/JPEG = reemplazarla. */
  firma?: string;
}

@Injectable({ providedIn: 'root' })
export class OficinasService {
  private http = inject(HttpClient);
  private base = `${(environment.apiUrl || '').replace(/\/$/, '')}/gestion_contratacion/oficinas`;

  responsables(): Observable<ResponsablesOficinas> {
    return this.http.get<ResponsablesOficinas>(`${this.base}/responsables/`);
  }

  buscarUsuarios(q: string): Observable<UsuarioResponsable[]> {
    return this.http.get<UsuarioResponsable[]>(`${this.base}/usuarios/`, { params: { q } });
  }

  /** La firma que usa el contrato si es la cargada o la de la cuenta (la biométrica no se sirve aquí). */
  firma(oficina: string, rol: RolOficina): Observable<{ oficina: string; rol: string; firma: string; origen: OrigenFirma }> {
    return this.http.get<{ oficina: string; rol: string; firma: string; origen: OrigenFirma }>(this.url(oficina, rol) + '/firma');
  }

  guardar(oficina: string, rol: RolOficina, body: ResponsablePayload): Observable<ResponsableOficina> {
    return this.http.put<ResponsableOficina>(this.url(oficina, rol), body);
  }

  quitar(oficina: string, rol: RolOficina): Observable<void> {
    return this.http.delete<void>(this.url(oficina, rol));
  }

  private url(oficina: string, rol: RolOficina): string {
    return `${this.base}/${encodeURIComponent(oficina)}/responsables/${rol.ruta}`;
  }
}
