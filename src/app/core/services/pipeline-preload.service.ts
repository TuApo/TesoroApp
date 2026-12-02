import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '@/environments/environment';
import { NetworkStatusService } from './network-status.service';
import { PermissionsService } from './permissions.service';
import { tokenVigente } from '../utils/sesion-vigente';
import { puenteOffline } from '../offline/puente-offline';
import { detectarPlataforma } from '../security/plataforma.util';

const esMovil = () => ['android', 'ios'].includes(detectarPlataforma());

interface Pendiente {
  numero: string;
  tipo: string;
  /** Recién inscritos y primeras filas: además bajan el formulario completo de Consulta. */
  conFormulario: boolean;
}

/**
 * Precarga los datos del pipeline de contratación para uso offline.
 *
 * Solo corre para usuarios con permiso de lectura sobre el modulo SELECCION,
 * ya que la info precargada unicamente la consume esa vista.
 *
 * Flujo:
 * 1. Pasada completa de candidatos-tabla/: los que no están contratados, del más nuevo al más viejo.
 * 2. Cada 2 min, solo lo cambiado desde la última vez (`desde`), incluidos los contratados que
 *    volvieron a llenar el formulario. Entra DELANTE de la pasada completa, que puede tardar
 *    horas: quien se inscribió justo antes del corte de internet no puede esperar a que acabe.
 * 3. Cada respuesta se cachea automáticamente por el offlineInterceptor.
 */
@Injectable({ providedIn: 'root' })
export class PipelinePreloadService {
  private static readonly DELTA_MS = 2 * 60_000;
  private static readonly COMPLETA_MS = 6 * 60 * 60_000;
  /** Sin `desde` en el backend (versión anterior) la lista entera no se pide más que antes. */
  private static readonly SIN_DELTA_MS = 10 * 60_000;
  private static readonly CON_FORMULARIO = 200;

  private base = `${(environment.apiUrl || '').replace(/\/$/, '')}/gestion_contratacion`;
  private docBase = `${(environment.apiUrl || '').replace(/\/$/, '')}/gestion_documental`;
  private apiBase = (environment.apiUrl || '').replace(/\/$/, '');

  private cola: Pendiente[] = [];
  private vaciando = false;
  private consultando = false;
  private cursor: string | null = null;
  private ultimaConsulta = 0;
  private ultimaCompleta = 0;

  private readonly http = inject(HttpClient);
  private readonly networkService = inject(NetworkStatusService);
  private readonly permissions = inject(PermissionsService);

  constructor() {
    this.networkService.isOnline$.subscribe(isOnline => {
      if (isOnline) {
        // Esperar unos segundos para que el syncQueue() termine primero
        setTimeout(() => void this.preloadPipelineData(), 5000);
      }
    });
  }

  async preloadPipelineData(): Promise<void> {
    if (this.consultando || !this.networkService.isOnline) return;
    // Sin sesión o con el token vencido no se pide nada: un 401 borraría la caché offline.
    if (!tokenVigente()) return;
    if (!this.permissions.canUseSeleccionPipeline()) return;
    // Electron guarda en su SQLite; el APK en el puente IndexedDB, que ahí cifra la caché (I7). En el
    // navegador no se precarga: no hay sello y la caché quedaría en claro.
    if (!(window as any).electron?.db && !(esMovil() && puenteOffline()?.db)) return;

    const ahora = Date.now();
    const espera = this.cursor ? PipelinePreloadService.DELTA_MS : PipelinePreloadService.SIN_DELTA_MS;
    if (this.ultimaConsulta && ahora - this.ultimaConsulta < espera) return;

    const completa = !this.cursor || ahora - this.ultimaCompleta >= PipelinePreloadService.COMPLETA_MS;
    this.consultando = true;
    this.ultimaConsulta = ahora;

    try {
      const params: Record<string, string> = !completa && this.cursor ? { desde: this.cursor } : {};
      const filas = await firstValueFrom(
        this.http.get<any[]>(`${this.base}/contratacion/candidatos-tabla/`, { params })
      );
      if (!Array.isArray(filas)) return;

      if (completa) this.ultimaCompleta = ahora;
      for (const f of filas) {
        if (f?.actualizado && (!this.cursor || f.actualizado > this.cursor)) this.cursor = f.actualizado;
      }
      this.encolar(filas, completa);
      void this.vaciar();
    } catch (e) {
      console.warn('[Preload] Error en precarga del pipeline:', e);
    } finally {
      this.consultando = false;
    }
  }

  private encolar(filas: any[], completa: boolean): void {
    const vistos = new Set<string>();
    const nuevos: Pendiente[] = [];
    for (const f of filas) {
      const numero = String(f?.numero ?? '').trim();
      if (!numero || (completa && f.contratado)) continue;
      const tipo = String(f?.tipo_documento ?? '').trim();
      const llave = `${tipo}|${numero}`;
      if (vistos.has(llave)) continue;
      vistos.add(llave);
      nuevos.push({ numero, tipo, conFormulario: !completa || nuevos.length < PipelinePreloadService.CON_FORMULARIO });
    }
    if (completa) {
      // Un teléfono no baja la oficina entera (horas de datos y cientos de MB): los más recientes, que son
      // los que se atienden hoy. Los que entran después llegan por el delta.
      this.cola = esMovil() ? nuevos.slice(0, PipelinePreloadService.CON_FORMULARIO) : nuevos;
    } else {
      // Sale de donde estuviera: va delante y no se descarga dos veces.
      this.cola = [...nuevos, ...this.cola.filter(p => !vistos.has(`${p.tipo}|${p.numero}`))];
    }
  }

  private async vaciar(): Promise<void> {
    if (this.vaciando) return;
    this.vaciando = true;
    try {
      while (this.cola.length) {
        if (!this.networkService.isOnline || !tokenVigente()) {
          console.warn('[Preload] Conexión perdida. Precarga pausada.');
          return;
        }
        await Promise.allSettled(this.cola.splice(0, 2).flatMap(p => this.preloadCandidate(p)));
      }
    } finally {
      this.vaciando = false;
    }
  }

  /**
   * Precarga todos los datos que el recruitment-pipeline necesita para un candidato.
   * Cada GET pasa por el offlineInterceptor que cachea automáticamente la respuesta.
   */
  private preloadCandidate({ numero: cedula, tipo, conFormulario }: Pendiente): Promise<any>[] {
    const safe = encodeURIComponent(cedula);
    const pedir = (url: string, params: Record<string, string> = {}) =>
      firstValueFrom(this.http.get(url, { params })).catch(() => null);

    // Mismo orden de parámetros que getCandidatoPorDocumento: la caché se busca por URL exacta.
    const ficha: Record<string, string> = { full: '1', include_queue: '1' };
    if (tipo) ficha['tipo_doc'] = tipo;

    return [
      pedir(`${this.base}/candidatos/by-document/${safe}/`, ficha),
      pedir(`${this.base}/biometria/${safe}/`),
      pedir(`${this.docBase}/documentos/`, { cedula, type: '32' }),
      pedir(`${this.docBase}/documentos/`, { cedula, type: '30' }),
      pedir(`${this.base}/procesos/by-document-min/`, { numero_documento: cedula }),
      // Sin esto una persona reportada se atendería sin red sin ninguna alerta.
      pedir(`${this.apiBase}/vetados/vetados/${cedula}`),
      ...(conFormulario ? [pedir(`${this.base}/consulta-formularios/`, { cedula })] : []),
    ];
  }
}
