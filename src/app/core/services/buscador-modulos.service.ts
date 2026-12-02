import { Injectable, signal } from '@angular/core';
import { Observable } from 'rxjs';

/** Una fila que un módulo aporta al buscador de la plataforma. */
export interface ResultadoDeModulo {
  /** Cabecera del bloque («Cuentas», «Terceros»…). */
  grupo: string;
  titulo: string;
  detalle?: string;
  /** Nombre de icono de Material. */
  icono: string;
  accion: () => void;
}

/** Lo que un módulo sabe buscar mientras está abierto. */
export interface BuscadorDeModulo {
  id: string;
  /** Texto de la caja mientras el módulo está abierto. */
  placeholder: string;
  /** Resultados inmediatos, sin red (pantallas del módulo). Se llama también con texto vacío. */
  locales: (texto: string) => ResultadoDeModulo[];
  /** Resultados del servidor. Solo se llama con texto suficiente y con antirrebote. */
  remotos: (texto: string) => Observable<ResultadoDeModulo[]>;
}

/**
 * Punto de extensión del buscador del top bar (Ctrl K). Hay uno a la vez: el del módulo abierto.
 * Sin ninguno registrado el buscador se comporta exactamente como siempre.
 */
@Injectable({ providedIn: 'root' })
export class BuscadorModulosService {
  private readonly _activo = signal<BuscadorDeModulo | null>(null);
  readonly activo = this._activo.asReadonly();

  registrar(buscador: BuscadorDeModulo): () => void {
    this._activo.set(buscador);
    return () => { if (this._activo() === buscador) this._activo.set(null); };
  }
}
