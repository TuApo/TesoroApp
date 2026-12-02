import { Injectable, PLATFORM_ID, Signal, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';

import { RELIGIOSO_POR_DEFECTO, TEMPORADAS, Temporada, temporadaEn } from '../../../theme/temporadas/temporadas';

const CLAVE_FORZAR = 'tuapo.temporada.forzar';
/** Clave única de cuando solo existía Halloween. Se lee para migrar y se deja como está. */
const CLAVE_ADORNOS_ANTIGUA = 'tuapo.temporada.adornos';
const claveAdornos = (temporada: string) => `${CLAVE_ADORNOS_ANTIGUA}.${temporada}`;
/** Dato sensible (creencias): vive solo en este navegador, nunca va al servidor ni a reportes. */
const CLAVE_RELIGIOSO = 'tuapo.temporada.religioso';

/**
 * Decide la temporada vigente y la marca en `<html data-temporada="…">`: las hojas de
 * `src/theme/temporadas/` cuelgan de ese atributo, así que la paleta cambia en toda la
 * plataforma sin tocar las pantallas. Los adornos animados se pueden apagar por persona y
 * por temporada (quien ocultó los de Halloween ve los de Navidad); la paleta se queda.
 */
@Injectable({ providedIn: 'root' })
export class TemporadaService {
  private readonly navegador = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly preferenciaReligiosa = signal(RELIGIOSO_POR_DEFECTO);

  readonly activa = signal<Temporada | null>(null);
  readonly adornos = signal(true);
  readonly clave = computed(() => this.activa()?.clave ?? null);
  /** ¿Esta persona quiere ver contenido religioso? */
  readonly religioso: Signal<boolean> = this.preferenciaReligiosa.asReadonly();

  iniciar(): void {
    if (!this.navegador) return;
    let forzada: string | null = null;
    try {
      const q = new URLSearchParams(location.search).get('temporada')
        ?? new URLSearchParams(location.hash.split('?')[1] ?? '').get('temporada');
      if (q) localStorage.setItem(CLAVE_FORZAR, q);
      forzada = localStorage.getItem(CLAVE_FORZAR);
      const religioso = localStorage.getItem(CLAVE_RELIGIOSO);
      if (religioso !== null) this.preferenciaReligiosa.set(religioso !== 'off');
    } catch { /* sin storage: por fecha */ }
    let t: Temporada | null;
    if (forzada === 'off') t = null;
    else if (forzada && forzada !== 'auto') t = TEMPORADAS.find(x => x.clave === forzada) ?? temporadaEn(new Date());
    else t = temporadaEn(new Date());
    this.activa.set(t);
    this.adornos.set(t ? this.leerAdornos(t.clave) : true);
    const html = document.documentElement;
    if (t) html.setAttribute('data-temporada', t.clave);
    else html.removeAttribute('data-temporada');
    this.marcarAdornos();
    this.marcarReligioso();
  }

  /** La preferencia antigua era de Halloween: solo esa temporada la hereda. */
  private leerAdornos(clave: string): boolean {
    try {
      const propia = localStorage.getItem(claveAdornos(clave));
      if (propia !== null) return propia !== 'off';
      if (clave === 'halloween') {
        const antigua = localStorage.getItem(CLAVE_ADORNOS_ANTIGUA);
        if (antigua !== null) {
          localStorage.setItem(claveAdornos(clave), antigua);
          return antigua !== 'off';
        }
      }
    } catch { /* sin storage: encendidos */ }
    return true;
  }

  /** `<html data-adornos="off">`: los adornos que viven en las pantallas (banderines…) también se apagan. */
  private marcarAdornos(): void {
    if (!this.navegador) return;
    if (this.adornos()) document.documentElement.removeAttribute('data-adornos');
    else document.documentElement.setAttribute('data-adornos', 'off');
  }

  /** `<html data-religioso="off">`: el contenido religioso de las pantallas se oculta por CSS o con la señal. */
  private marcarReligioso(): void {
    if (!this.navegador) return;
    if (this.preferenciaReligiosa()) document.documentElement.removeAttribute('data-religioso');
    else document.documentElement.setAttribute('data-religioso', 'off');
  }

  ponerAdornos(si: boolean): void {
    this.adornos.set(si);
    const clave = this.clave();
    if (clave) {
      try { localStorage.setItem(claveAdornos(clave), si ? 'on' : 'off'); } catch { /* opcional */ }
    }
    this.marcarAdornos();
  }

  ponerReligioso(si: boolean): void {
    this.preferenciaReligiosa.set(si);
    try { localStorage.setItem(CLAVE_RELIGIOSO, si ? 'on' : 'off'); } catch { /* opcional */ }
    this.marcarReligioso();
  }
}
