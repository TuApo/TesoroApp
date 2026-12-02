import { Injectable } from '@angular/core';
import { environment } from '@/environments/environment';

/**
 * Qué alcanza este equipo cuando un ingreso no llega al servidor.
 *
 * Caso de la reunión del 20-nov-2026: a Daniel le entraba la cuenta de una usuaria y a ella, con la
 * misma cédula y clave, no. Su intento nunca llegó a ms-auth-admin (ni auditoría ni gateway): el
 * equipo no alcanzaba api.tuapo.co y la pantalla no decía por qué. Este diagnóstico separa
 * «el equipo no tiene internet» de «abre la página pero no llega al API» (archivo hosts del
 * activador de red interna, antivirus, firewall o proxy) y de «fue un bache y ya responde».
 */
export interface DiagnosticoRed {
  /** El sistema operativo reporta la red desconectada (navigator.onLine === false). */
  equipoSinRed: boolean;
  /** api.tuapo.co/health/ respondió 2xx ahora mismo. */
  apiResponde: boolean;
  /** tesoro.tuapo.co respondió algo (cualquier status). null = no aplica (app de escritorio/celular). */
  paginaResponde: boolean | null;
}

const ESPERA_MS = 5000;

@Injectable({ providedIn: 'root' })
export class DiagnosticoConexionService {
  async diagnosticar(): Promise<DiagnosticoRed> {
    const equipoSinRed = typeof navigator !== 'undefined' && navigator.onLine === false;
    const enWeb = typeof location !== 'undefined' && /^https?:$/.test(location.protocol);
    const [apiResponde, paginaResponde] = await Promise.all([
      // ngsw-bypass: que conteste la red y no el service worker (su 504 sintético confunde).
      this.responde(`${environment.apiUrl}/health/?ngsw-bypass=true`, true),
      enWeb ? this.responde(`/ngsw.json?ngsw-bypass=true&t=${Date.now()}`, false) : Promise.resolve(null),
    ]);
    return { equipoSinRed, apiResponde, paginaResponde };
  }

  /** `exigirOk`: el API debe dar 2xx; para la página basta con que llegue cualquier respuesta. */
  private async responde(url: string, exigirOk: boolean): Promise<boolean> {
    if (typeof fetch !== 'function') return false;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), ESPERA_MS);
    try {
      const r = await fetch(url, { method: 'GET', cache: 'no-store', signal: ctrl.signal });
      return exigirOk ? r.ok : true;
    } catch {
      return false;
    } finally {
      clearTimeout(t);
    }
  }
}

const NO_ES_LA_CLAVE = 'No es un problema de su usuario ni de su contraseña.';

/** Texto para la persona según lo que alcanzó el equipo. `appInstalada`: escritorio o celular. */
export function mensajeSinComunicacion(d: DiagnosticoRed, appInstalada: boolean): string {
  let texto: string;
  if (d.apiResponde) {
    texto = 'La conexión con el servidor falló por un momento, pero ya está respondiendo. '
      + `Vuelva a intentar. ${NO_ES_LA_CLAVE}`;
  } else if (d.equipoSinRed) {
    texto = 'Este equipo está sin internet (la red aparece desconectada), así que el ingreso no se envió. '
      + `Conéctelo a la red o al wifi y vuelva a intentar. ${NO_ES_LA_CLAVE}`;
  } else if (d.paginaResponde === true) {
    texto = 'Este equipo abre tesoro.tuapo.co pero no logra llegar a api.tuapo.co, que es donde se revisan '
      + `el usuario y la contraseña; por eso el ingreso no se envió. ${NO_ES_LA_CLAVE} `
      + 'Casi siempre es algo de este equipo: el «activador de red interna» (archivo hosts), el antivirus, '
      + 'el firewall o un proxy. Si en otros equipos sí entra, pida a sistemas revisar este, '
      + 'o pruebe con los datos del celular.';
  } else {
    texto = 'Este equipo no logra comunicarse con el servidor (api.tuapo.co), así que el ingreso no se envió. '
      + `${NO_ES_LA_CLAVE} Revise la conexión a internet. Si en otros equipos de la oficina sí entra, `
      + 'el problema es de este equipo (activador de red interna, antivirus, firewall o proxy): avise a sistemas.';
  }
  if (appInstalada) {
    texto += ' Sin red solo se puede entrar con una cuenta que ya haya entrado con red en este equipo.';
  }
  return texto;
}
