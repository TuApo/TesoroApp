import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';
import { ConsoleLoggerService } from '../console-logger/console-logger.service';
import html2canvas from 'html2canvas';
import { getLocalStorageItem } from '../../../core/utils/safe-storage';
import { NavegacionService } from '../../../core/services/navegacion.service';

export interface BugReportPayload {
  titulo: string;
  descripcion: string;
  categoria: string;
  prioridad: string;
  screenshot_base64: string | null;
  console_logs: string;
  url_actual: string;
  navegador: string;
  resolucion: string;
  usuario: string;
  documento: string;
  rol: string;
  sede: string;
  version_app: string;
  fecha_reporte: string;
  /** JSON con la ruta y el módulo del menú: ms-tools enruta el ticket con él y ms-ai lo usa de contexto. */
  contexto_app: string;
  datos_adicionales: Record<string, any>;
}

const COLOR_MODERNO = /\b(?:color|oklch|oklab|lab|lch)\(/i;
const COLORES_MODERNOS = /\b(?:color|oklch|oklab|lab|lch)\([^()]*\)/gi;
/** «linear-gradient(in oklab, …)»: html2canvas tampoco entiende el espacio de interpolación. */
const ESPACIO_INTERPOLACION = /\bin\s+(?:oklab|oklch|lab|lch|srgb(?:-linear)?|display-p3|hsl|hwb|xyz(?:-d50|-d65)?)\b\s*,?/gi;

/**
 * Envuelve `window.getComputedStyle` (lo que lee html2canvas, también para ::before/::after) para
 * que todo color moderno salga como rgba(). Devuelve la función que deja todo como estaba.
 */
function estilosCompatiblesConHtml2canvas(): () => void {
  const original = window.getComputedStyle;
  const lienzo = document.createElement('canvas');
  lienzo.width = lienzo.height = 1;
  const ctx = lienzo.getContext('2d', { willReadFrequently: true });
  if (!ctx) return () => undefined;
  const cache = new Map<string, string>();
  const aRgba = (c: string): string => {
    let v = cache.get(c);
    if (v === undefined) {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = c;            // el canvas sí entiende CSS Color 4
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      v = `rgba(${r}, ${g}, ${b}, ${+(a / 255).toFixed(3)})`;
      cache.set(c, v);
    }
    return v;
  };
  const limpiar = (v: unknown): unknown =>
    typeof v === 'string' && COLOR_MODERNO.test(v)
      ? v.replace(COLORES_MODERNOS, aRgba).replace(ESPACIO_INTERPOLACION, '')
      : v;
  window.getComputedStyle = function (el: Element, pseudo?: string | null): CSSStyleDeclaration {
    const estilo = original.call(window, el, pseudo);
    return new Proxy(estilo, {
      get(t, p) {
        if (p === 'getPropertyValue') return (nombre: string) => limpiar(t.getPropertyValue(nombre));
        const v = Reflect.get(t, p, t);
        return typeof v === 'function' ? v.bind(t) : limpiar(v);
      },
    });
  } as typeof window.getComputedStyle;
  return () => { window.getComputedStyle = original; };
}

@Injectable({ providedIn: 'root' })
export class BugReportService {
  private apiUrl = environment.apiUrl;
  private readonly navegacion = inject(NavegacionService);

  constructor(
    private http: HttpClient,
    private consoleLogger: ConsoleLoggerService
  ) {}

  async captureScreenshot(): Promise<string | null> {
    // html2canvas 1.4 no entiende los colores de CSS Color 4 (color(), oklab(), oklch()…) que
    // Chrome devuelve para color-mix() y los degradados del tema: lanzaba «unsupported color
    // function» y TODOS los tickets llegaban sin captura (dic-2026). Mientras captura, lee los
    // estilos ya convertidos a rgba().
    const restaurar = estilosCompatiblesConHtml2canvas();
    try {
      const canvas = await html2canvas(document.body, {
        scale: 0.7,
        useCORS: true,
        logging: false,
        allowTaint: true,
      });
      return canvas.toDataURL('image/jpeg', 0.6);
    } catch {
      return null;
    } finally {
      restaurar();
    }
  }

  getBrowserInfo(): string {
    const ua = navigator.userAgent;
    if (ua.includes('Chrome')) return 'Chrome';
    if (ua.includes('Firefox')) return 'Firefox';
    if (ua.includes('Safari')) return 'Safari';
    if (ua.includes('Edge')) return 'Edge';
    return ua.substring(0, 80);
  }

  getResolution(): string {
    return `${window.innerWidth}x${window.innerHeight}`;
  }

  getUserData(): { usuario: string; documento: string; rol: string; sede: string } {
    try {
      const user = JSON.parse(getLocalStorageItem('user') || '{}');
      return {
        usuario: [user?.datos_basicos?.nombres, user?.datos_basicos?.apellidos].filter(Boolean).join(' ') || 'N/A',
        documento: user?.numero_de_documento || 'N/A',
        rol: user?.rol?.nombre || 'N/A',
        sede: user?.sede?.nombre || 'N/A',
      };
    } catch {
      return { usuario: 'N/A', documento: 'N/A', rol: 'N/A', sede: 'N/A' };
    }
  }

  getAppVersion(): string {
    try {
      const w = window as any;
      return w._appVersion || environment.production ? 'web' : 'dev';
    } catch {
      return 'desconocida';
    }
  }

  getConsoleLogs(): string {
    return this.consoleLogger.getLogsAsText();
  }

  /**
   * Dónde estaba la persona: la ruta y el módulo raíz del menú (el mismo que pinta la barra
   * superior, p. ej. «Selección y Contratación» › «Proceso de Contratación»). Con el módulo,
   * ms-tools manda el ticket a quien responde por él.
   */
  getContextoApp(): string {
    const hash = window.location.hash.replace(/^#/, '');
    const ruta = (hash || window.location.pathname).split('?')[0];
    const pantalla = this.navegacion.titulo();
    const modulo = this.navegacion.modulo() ?? pantalla;
    return JSON.stringify({
      generado_por: 'TesoroApp/BugReportService',
      ruta_actual: ruta,
      modulo_raiz: modulo,
      modulo_activo: { nombre: pantalla, ruta, jerarquia: modulo === pantalla ? pantalla : `${modulo} > ${pantalla}` },
    });
  }

  async buildReportPayload(): Promise<Partial<BugReportPayload>> {
    const screenshot = await this.captureScreenshot();
    const userData = this.getUserData();

    return {
      screenshot_base64: screenshot,
      console_logs: this.getConsoleLogs(),
      url_actual: window.location.href,
      navegador: this.getBrowserInfo(),
      resolucion: this.getResolution(),
      ...userData,
      version_app: this.getAppVersion(),
      fecha_reporte: new Date().toISOString(),
      contexto_app: this.getContextoApp(),
    };
  }

  getFallbackData(): Partial<BugReportPayload> {
    const userData = this.getUserData();
    return {
      screenshot_base64: null,
      console_logs: this.getConsoleLogs(),
      url_actual: window.location.href,
      navegador: this.getBrowserInfo(),
      resolucion: this.getResolution(),
      ...userData,
      version_app: this.getAppVersion(),
      fecha_reporte: new Date().toISOString(),
      contexto_app: this.getContextoApp(),
    };
  }

  enviarReporte(payload: BugReportPayload): Observable<any> {
    return this.http.post(`${this.apiUrl}/bug_tickets/reportar/`, payload);
  }
}
