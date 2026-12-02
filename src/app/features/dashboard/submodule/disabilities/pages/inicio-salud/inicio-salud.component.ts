import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';

import { PermissionsService } from '@/app/core/services/permissions.service';
import { gruposSalud } from './inicio-salud.accesos';

/**
 * Salud › Inicio (reunion funcional 2026-11-24, S-6). Basico, de accesos: lo que el usuario tiene en su
 * menu de Salud, agrupado. Las estadisticas siguen en «Inicio de incapacidades» y en Informes.
 */
@Component({
  selector: 'app-inicio-salud',
  standalone: true,
  imports: [RouterLink, MatIconModule],
  templateUrl: './inicio-salud.component.html',
  styleUrls: ['../gestion-incapacidades.comun.css', './inicio-salud.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InicioSaludComponent {
  private readonly permisos = inject(PermissionsService);

  readonly grupos = gruposSalud(this.permisos.listReadableModules(), (r) => this.permisos.canReadRoute(r));
}
