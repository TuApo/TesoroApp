import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';
import { environment } from '@/environments/environment';
import { RegistroProcesoContratacion } from '../../service/registro-proceso-contratacion/registro-proceso-contratacion';
import type { CameraDialogData } from '../../components/camera-dialog/camera-dialog.component';
import { limpiarNumero, nombreCandidato } from './escaner-documento.util';

type Estado = 'buscar' | 'subiendo' | 'listo';

/** Mismos tipos y etiquetas que la búsqueda de candidatos del pipeline. */
export const TIPOS_DOCUMENTO: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'CC', label: 'C.C - Cédula de ciudadanía' },
  { value: 'CE', label: 'C.E - Cédula de extranjería' },
  { value: 'TI', label: 'T.I - Tarjeta de identidad' },
  { value: 'PEP', label: 'PEP - Permiso especial de permanencia' },
  { value: 'PPT', label: 'PPT - Permiso por protección temporal' },
  { value: 'PT', label: 'PT - Permiso temporal' },
  { value: 'PA', label: 'PA - Pasaporte' },
];

/**
 * Pestaña "Foto de perfil" del Escáner de documento (pedido 2026-11-04): quien entrevista busca a
 * la persona por tipo y número de documento, ve su nombre completo para confirmar que es ella,
 * le toma la foto con el celular y queda guardada (o actualizada) en su ficha.
 *
 * Reutiliza lo del pipeline de Contratación: la cámara `CameraDialogComponent` (óvalo, recorte a
 * 3x4, fondo blanco y verificación por IA) y la subida a biometría de ms-hr
 * (`uploadFoto`, que responde 422 FOTO_NO_VALIDA si no es foto de carné).
 */
@Component({
  selector: 'app-foto-perfil-tab',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, MatIconModule],
  templateUrl: './foto-perfil-tab.component.html',
  styleUrls: ['./escaner-comun.css', './foto-perfil-tab.component.css'],
})
export class FotoPerfilTabComponent implements OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly dialog = inject(MatDialog);
  private readonly registro = inject(RegistroProcesoContratacion);
  private readonly api = environment.apiUrl;

  readonly tipos = TIPOS_DOCUMENTO;
  tipo = 'CC';
  numero = '';

  readonly estado = signal<Estado>('buscar');
  readonly buscando = signal(false);
  readonly buscado = signal<string | null>(null);
  readonly persona = signal<any | null>(null);
  readonly tieneFoto = signal<boolean | null>(null);
  readonly confirmado = signal(false);
  readonly error = signal('');
  readonly aviso = signal('');
  readonly vista = signal<string | null>(null);

  readonly nombre = computed(() => nombreCandidato(this.persona()));
  /** El tipo elegido no es con el que está inscrita (se avisa; manda el inscrito). */
  readonly tipoDistinto = computed(() => {
    const t = String(this.persona()?.tipo_doc ?? '').trim().toUpperCase();
    return !!t && t !== this.tipo.toUpperCase() ? t : '';
  });

  ngOnDestroy(): void {
    this.liberarVista();
  }

  async buscar(): Promise<void> {
    const n = limpiarNumero(this.numero);
    this.numero = n;
    if (!n) return;
    this.buscando.set(true);
    this.error.set('');
    this.aviso.set('');
    this.persona.set(null);
    this.tieneFoto.set(null);
    this.confirmado.set(false);
    try {
      const cand = await firstValueFrom(this.http.get<any>(`${this.api}/gestion_contratacion/candidatos/by-document/${encodeURIComponent(n)}/`));
      this.persona.set(cand && cand.numero_documento ? cand : null);
      if (this.persona()) {
        const bio: any = await firstValueFrom(this.registro.getBiometriaPorCedula(String(this.persona().numero_documento))).catch(() => null);
        const foto = Array.isArray(bio?.foto) ? bio.foto[0] : bio?.foto;
        this.tieneFoto.set(bio == null ? null : !!foto);
      }
    } catch (e) {
      if (!(e instanceof HttpErrorResponse && e.status === 404)) {
        this.error.set('No se pudo consultar a la persona. Intente de nuevo.');
      }
      this.persona.set(null);
    } finally {
      this.buscado.set(n);
      this.buscando.set(false);
    }
  }

  async tomarFoto(): Promise<void> {
    const p = this.persona();
    if (!p || !this.confirmado()) return;
    const numero = String(p.numero_documento).trim();
    const { CameraDialogComponent } = await import('../../components/camera-dialog/camera-dialog.component');
    const ref = this.dialog.open<InstanceType<typeof CameraDialogComponent>, CameraDialogData, { file: File; previewUrl: string } | undefined>(
      CameraDialogComponent, {
        width: '720px', maxWidth: '100vw', disableClose: true, autoFocus: false,
        // Como el formulario: se dispara a voluntad (sin parpadeo ni cuenta atrás); el recorte,
        // el fondo blanco y la verificación por IA siguen igual después de tomarla.
        data: { initialPreviewUrl: null, numeroDocumento: numero, disparoLibre: true },
      });
    const r = await firstValueFrom(ref.afterClosed());
    if (!r?.file) return;

    this.error.set('');
    this.estado.set('subiendo');
    try {
      await firstValueFrom(this.registro.uploadFoto(numero, r.file));
      this.liberarVista();
      this.vista.set(URL.createObjectURL(r.file));
      this.estado.set('listo');
    } catch (e: any) {
      this.estado.set('buscar');
      if (e?.status === 422 && e?.error?.codigo === 'FOTO_NO_VALIDA') {
        this.aviso.set(String(e.error.detail || 'La foto no cumple las condiciones de una foto de carné.') + ' Tómela de nuevo.');
      } else {
        this.error.set('No se pudo guardar la foto. Revise la conexión e intente de nuevo.');
      }
    }
  }

  otraPersona(): void {
    this.liberarVista();
    this.numero = '';
    this.persona.set(null);
    this.tieneFoto.set(null);
    this.buscado.set(null);
    this.confirmado.set(false);
    this.error.set('');
    this.aviso.set('');
    this.estado.set('buscar');
  }

  private liberarVista(): void {
    const u = this.vista();
    if (u) URL.revokeObjectURL(u);
    this.vista.set(null);
  }
}
