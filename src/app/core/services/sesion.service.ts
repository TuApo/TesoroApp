import { obtenerUsuarioActual } from '../utils/usuario-actual';
import { ArchivosNativos } from '../nativo/archivos-nativos';
import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { firstValueFrom, timeout } from 'rxjs';
import Swal from 'sweetalert2';

import { environment } from '../../../environments/environment';

import { leerRefresh } from '../security/renovacion-token';
import { clearLocalStorage } from '../utils/safe-storage';
import { puenteOffline } from '../offline/puente-offline';
import { CampoLocal } from '../../features/dashboard/submodule/campo/services/campo-local';
import { SyncService } from '../sync/sync.service';
import { leerColaFormularios } from '../sync/adaptadores';
import { SonidoService } from '../sonido/sonido.service';

/**
 * Cierre de sesión. Vivía en el menú lateral; se movió aquí para poder salir
 * desde el menú del perfil (arriba a la derecha) sin duplicar la lógica.
 */
@Injectable({ providedIn: 'root' })
export class SesionService {
  private readonly router = inject(Router);
  private readonly http = inject(HttpClient);
  private readonly sync = inject(SyncService);
  private readonly sonido = inject(SonidoService);

  /**
   * Cierra la sesión sin borrar nunca lo que falta por subir (I1, PLAN-OFFLINE-ESCRITORIO-MOVIL.md):
   * ya no existe «Borrar y salir», que vaciaba la cola de todos los usuarios del equipo. Si hay
   * pendientes solo se avisa; siguen ahí y salen cuando su dueño vuelva a entrar con red.
   *
   * `colaGenerica` es lo que trae el menú; aquí se suman formularios y campo, que tienen cola propia
   * y antes salían sin aviso.
   */
  async cerrarSesion(colaGenerica: number): Promise<void> {
    // Puente al almacén local: SQLite en Electron, IndexedDB en navegador/APK.
    const electronApi = puenteOffline();
    const usuario = obtenerUsuarioActual().id;
    const pendientes = colaGenerica + (usuario ? await this.pendientesPropios(usuario) : 0);

    if (pendientes > 0) {
      const result = await Swal.fire({
        icon: 'warning',
        title: `Tienes ${pendientes} envío(s) pendiente(s)`,
        html:
          'Hay datos / archivos esperando subir cuando vuelvas a tener red.<br><br>' +
          'No se borran: quedan guardados en este equipo y se enviarán cuando vuelvas a entrar con tu usuario.',
        showCancelButton: true,
        confirmButtonText: 'Salir y conservarlos',
        cancelButtonText: 'Cancelar',
        reverseButtons: true,
      });

      if (result.isDismissed) return;
    }

    // La lista de su personal (datos de terceros) sale al cerrar sesión; ya se confirmó la salida.
    if (usuario) await ArchivosNativos.borrar(usuario, 'personal/mi-personal.json').catch(() => null);

    // Aquí la salida ya es voluntaria y confirmada; la expulsión por 401 no pasa por este método.
    this.sonido.tocar('salida');
    await this.revocarEnServidor();
    clearLocalStorage();
    // Solo el caché de lecturas: la cola y la credencial para entrar sin red se conservan.
    const cache: Promise<any> = electronApi?.db?.clearCache
      ? electronApi.db.clearCache().catch(() => null)
      : Promise.resolve();
    cache.finally(() => this.router.navigate(['']));
  }

  private async pendientesPropios(usuario: string): Promise<number> {
    const [formularios, campo, puntos, motor] = await Promise.all([
      leerColaFormularios(usuario).catch(() => [{ id: 'ilegible' }]),
      CampoLocal.contarCola(usuario),
      CampoLocal.contarPuntos(usuario),
      this.sync.contarOperacionesSinConfirmar().catch(() => 0),
    ]);
    return (formularios?.length ?? 0) + campo + puntos + motor;
  }

  /**
   * Avisa al backend para que revoque el JWT (su jti queda en Redis hasta que venza). Sin esto el
   * token seguía sirviendo las 8 h completas después de salir: cualquiera que lo hubiera copiado
   * del equipo lo podía seguir usando. Va ANTES de clearLocalStorage porque el interceptor lee el
   * token en el momento de enviar. Nunca bloquea la salida: sin red, con el servidor caído o con el
   * token ya vencido, la sesión se cierra igual en el equipo (tope de 3 s).
   */
  private async revocarEnServidor(): Promise<void> {
    // El refresh también se revoca: si no, quien lo copiara podría sacar access tokens nuevos 7 días.
    const refresh = leerRefresh();
    try {
      await firstValueFrom(
        this.http.post(`${environment.apiUrl}/gestion_admin/auth/logout/`, refresh ? { refresh_token: refresh } : null)
          .pipe(timeout(3000)),
      );
    } catch {
      // Sin revocar en servidor: el token vence solo. No hay nada que hacer en el front.
    }
  }
}
