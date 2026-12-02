import { Injectable, Signal, signal } from '@angular/core';

export type SeveridadAviso = 'ALTA' | 'MEDIA' | 'BAJA';

/** Un aviso propio de un módulo, ya listo para pintar en el panel de la campana. */
export interface AvisoDeModulo {
  clave: string;
  titulo: string;
  detalle?: string | null;
  /** Nombre de icono de Material. */
  icono: string;
  severidad: SeveridadAviso;
}

/**
 * Bloque que un módulo aporta a la campana de la plataforma mientras está abierto.
 * Son señales porque el módulo refresca sus datos sin que la campana lo sepa.
 */
export interface SeccionCampana {
  id: string;
  titulo: string;
  /** Línea corta bajo el título; vacía si no hay nada que decir. */
  resumen: Signal<string>;
  /** Cuántos cuentan para el globo de la campana. */
  total: Signal<number>;
  /** Cuántos de ellos son urgentes (pintan el globo en rojo). */
  altas: Signal<number>;
  avisos: Signal<AvisoDeModulo[]>;
  cargando: Signal<boolean>;
  error: Signal<string | null>;
  textoVacio: string;
  /** Se llama al abrir el panel, para refrescar si hace falta. */
  alAbrir?: () => void;
  abrirAviso: (aviso: AvisoDeModulo) => void;
  verTodos?: { etiqueta: Signal<string>; abrir: () => void };
}

/**
 * Punto de extensión de la campana del top bar. Un módulo registra su bloque al montarse y lo
 * retira al desmontarse (usa la función que devuelve `registrar`); sin bloques registrados la
 * campana se comporta exactamente como siempre.
 */
@Injectable({ providedIn: 'root' })
export class CampanaModulosService {
  private readonly _secciones = signal<SeccionCampana[]>([]);
  readonly secciones = this._secciones.asReadonly();

  registrar(seccion: SeccionCampana): () => void {
    this._secciones.update(lista => [...lista.filter(s => s.id !== seccion.id), seccion]);
    return () => this._secciones.update(lista => lista.filter(s => s !== seccion));
  }
}
