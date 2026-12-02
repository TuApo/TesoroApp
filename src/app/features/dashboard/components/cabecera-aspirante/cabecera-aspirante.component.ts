import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatDialog } from '@angular/material/dialog';

import { ThemeService } from '../../../../core/services/theme.service';
import { SesionService } from '../../../../core/services/sesion.service';
import { NetworkStatusService } from '../../../../core/services/network-status.service';
import { OfflineSyncService } from '../../../../core/services/offline-sync.service';
import { RUTA_ASPIRANTE } from '../../../../core/utils/modo-aspirante';
import { RUTA_CAMBIO_PASSWORD } from '../../../../core/guards/cambio-password.guard';
import { leerUsuarioCrudo, obtenerUsuarioActual } from '../../../../core/utils/usuario-actual';
import { AyudaAspiranteDialogComponent, DatosAyudaAspirante } from './ayuda-aspirante-dialog.component';

/**
 * Cabecera del «modo aspirante» (18-nov-2026): lo único que ve arriba una cuenta de aspirante,
 * en lugar de la barra de empleado (buscador IA, versión, reportar bug, campana, carné…).
 *
 * Por qué tan poca cosa: quien la usa es una persona que está terminando su formulario de
 * contratación, casi siempre desde el celular. Cada botón de más es una puerta a pantallas que
 * no son suyas (y que el gateway igual le niega) y alto que se le quita al formulario. Se queda
 * con lo que de verdad necesita: volver a su formulario, pedir ayuda, cambiar su contraseña,
 * el tema y salir.
 *
 * El alto lo publica styles.css como `--cabecera-aspirante-h` (el módulo Aspirante lo usa para
 * sus elementos fijos): si cambia aquí, cambiarlo allí.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-cabecera-aspirante',
  imports: [RouterLink, MatButtonModule, MatIconModule, MatMenuModule],
  templateUrl: './cabecera-aspirante.component.html',
  styleUrl: './cabecera-aspirante.component.css',
})
export class CabeceraAspiranteComponent {
  /** Tema claro/oscuro: el mismo servicio que usa el menú de perfil del personal. */
  readonly theme = inject(ThemeService);
  private readonly sesion = inject(SesionService);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);

  readonly rutaFormulario = RUTA_ASPIRANTE;

  /**
   * El nombre se lee una vez: la cabecera vive lo que dura la sesión (al salir se destruye el
   * marco entero) y el aspirante no cambia su nombre desde aquí.
   */
  readonly nombre = obtenerUsuarioActual().nombreCompleto;
  private readonly documento = documentoDeSesion();

  readonly iniciales = (() => {
    const partes = this.nombre.split(/\s+/).filter(Boolean);
    if (!partes.length) return '·';
    const ultima = partes.length > 1 ? partes[partes.length - 1][0] : '';
    return (partes[0][0] + ultima).toUpperCase();
  })();

  /**
   * Estado de red con la misma regla que la barra del personal (eventos del sistema + latido a
   * /health/ con tolerancia a fallos sueltos), para que las dos digan lo mismo en el mismo equipo.
   */
  readonly enLinea = inject(NetworkStatusService).onlineStatus;

  /**
   * Envíos en cola sin subir. Solo se usa al cerrar sesión: SesionService avisa antes de salir
   * si quedan pendientes (como hace el menú del personal), así nadie se va creyendo que su
   * formulario ya llegó.
   */
  private readonly pendientes = toSignal(inject(OfflineSyncService).pendingCount$, { initialValue: 0 });

  /** Etiqueta del botón de cuenta: el lector de pantalla oye de quién es la sesión. */
  readonly etiquetaCuenta = this.nombre ? `Mi cuenta: ${this.nombre}` : 'Mi cuenta';

  abrirAyuda(): void {
    const data: DatosAyudaAspirante = { documento: this.documento };
    this.dialog.open(AyudaAspiranteDialogComponent, {
      data,
      width: '440px',
      maxWidth: '92vw',
      // El foco va al diálogo y no al botón: así el lector de pantalla lee el texto desde el
      // título en vez de saltar directo a «Entendido». Al cerrar vuelve al botón de ayuda.
      autoFocus: 'dialog',
      restoreFocus: true,
    });
  }

  irACambiarContrasena(): void {
    void this.router.navigateByUrl(RUTA_CAMBIO_PASSWORD);
  }

  cerrarSesion(): void {
    void this.sesion.cerrarSesion(this.pendientes() || 0);
  }
}

/**
 * Número de documento de la sesión, para que el aspirante lo tenga a mano al llamar a la
 * oficina. La sesión trae dos formas según el momento (ver usuario-actual.ts): se miran ambas.
 */
function documentoDeSesion(): string {
  const user = leerUsuarioCrudo();
  if (!user) return '';
  const basicos = (user['datos_basicos'] ?? null) as Record<string, unknown> | null;
  const crudo = user['numero_de_documento'] ?? basicos?.['numero_de_documento'] ?? user['documento'] ?? '';
  return typeof crudo === 'string' || typeof crudo === 'number' ? String(crudo).trim() : '';
}
