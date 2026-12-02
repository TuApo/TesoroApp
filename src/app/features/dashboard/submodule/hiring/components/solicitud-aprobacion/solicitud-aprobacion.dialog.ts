import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';
import {
  DetalleSolicitud, EstadoSolicitud, SolicitudesAprobacionService, TipoSolicitud, VacanteSolicitud,
} from '../../service/solicitudes/solicitudes-aprobacion.service';

export interface SolicitudAprobacionData {
  tipo: TipoSolicitud;
  id: number;
}

/** 'cambio' = se aprobó, rechazó o retiró: quien abrió el panel relee. */
export type SolicitudAprobacionResultado = 'cambio' | undefined;

type Modo = 'ninguno' | 'aprobar' | 'rechazar';

const ESTADOS: Record<EstadoSolicitud, string> = {
  PENDIENTE: 'Pendiente',
  APROBADA: 'Aprobada',
  RECHAZADA: 'Rechazada',
  CANCELADA: 'Retirada',
  RESUELTA_ADMIN: 'Resuelta por Gerencia/ADMIN',
};

/**
 * Panel de una solicitud de aprobación (28-nov-2026): lo abre el aviso de la campana y el
 * pill «… en solicitud» del candidato. Muestra todo el detalle (quién pide, sobre quién, de qué
 * finca a qué finca o qué contrato, el motivo completo) y deja aprobar o rechazar; rechazar pide
 * el porqué, que queda en el histórico y le llega a quien pidió. Reemplaza el aviso con
 * Aprobar/Rechazar que salía arriba del pipeline.
 */
@Component({
  selector: 'app-solicitud-aprobacion-dialog',
  standalone: true,
  imports: [MatDialogModule, MatButtonModule, MatIconModule, MatProgressSpinnerModule],
  templateUrl: './solicitud-aprobacion.dialog.html',
  styleUrl: './solicitud-aprobacion.dialog.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SolicitudAprobacionDialogComponent implements OnInit {
  private api = inject(SolicitudesAprobacionService);
  private ref = inject<MatDialogRef<SolicitudAprobacionDialogComponent, SolicitudAprobacionResultado>>(MatDialogRef);
  private router = inject(Router);
  readonly data = inject<SolicitudAprobacionData>(MAT_DIALOG_DATA);

  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly d = signal<DetalleSolicitud | null>(null);
  readonly modo = signal<Modo>('ninguno');
  readonly comentario = signal('');
  readonly aviso = signal<string | null>(null);
  readonly ocupado = signal(false);
  /** El contrato resultó firmado al aprobar la baja: hay que escribir su código. */
  readonly pideCodigo = signal<string | null>(null);
  readonly codigoEscrito = signal('');

  ngOnInit(): void {
    void this.cargar();
  }

  private async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      this.d.set(await firstValueFrom(this.api.detalle(this.data.tipo, this.data.id)));
    } catch (e: any) {
      this.error.set(e?.error?.detail || 'No se pudo cargar la solicitud. Intenta de nuevo.');
    } finally {
      this.cargando.set(false);
    }
  }

  // ── Textos ────────────────────────────────────────────────────────────────

  etiquetaEstado(e: EstadoSolicitud): string {
    return ESTADOS[e] ?? e;
  }

  verbo(e: EstadoSolicitud): string {
    switch (e) {
      case 'APROBADA': return 'Aprobada';
      case 'RECHAZADA': return 'Rechazada';
      case 'CANCELADA': return 'Retirada';
      default: return 'Resuelta';
    }
  }

  nombres(l: { nombre: string }[]): string {
    const n = l.map((x) => x.nombre).filter(Boolean);
    if (n.length <= 1) return n[0] ?? '';
    return n.slice(0, -1).join(', ') + ' y ' + n[n.length - 1];
  }

  /** «hoy 10:42», «ayer 16:05» o «27/11/2026 09:10», en hora de Colombia. */
  cuando(iso: string | null | undefined): string {
    if (!iso) return '';
    const t = new Date(iso);
    if (Number.isNaN(t.getTime())) return '';
    const hora = t.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Bogota' });
    const dia = (x: Date) => x.toLocaleDateString('es-CO', { timeZone: 'America/Bogota' });
    const hoy = new Date();
    const ayer = new Date(hoy.getTime() - 86_400_000);
    if (dia(t) === dia(hoy)) return `hoy ${hora}`;
    if (dia(t) === dia(ayer)) return `ayer ${hora}`;
    return `el ${t.toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Bogota' })} ${hora}`;
  }

  /** aaaa-mm-dd → dd/mm/aaaa. */
  fecha(v: string | null | undefined): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? ''));
    return m ? `${m[3]}/${m[2]}/${m[1]}` : (v ?? '');
  }

  /** Icono y título de la cabecera según el tipo. */
  icono(t: TipoSolicitud): string {
    return t === 'baja' ? 'person_remove' : (t === 'no-aplica' ? 'gpp_maybe' : 'swap_horiz');
  }

  tituloTipo(t: TipoSolicitud): string {
    switch (t) {
      case 'baja': return 'Solicitud para dar de baja un contrato';
      case 'no-aplica': return 'Solicitud para levantar un NO APLICA';
      default: return 'Solicitud de cambio de remisión';
    }
  }

  tituloVacante(v: VacanteSolicitud | null | undefined): string {
    if (!v) return 'Sin remisión';
    return v.finca || `Vacante ${v.id}`;
  }

  // ── Acciones ──────────────────────────────────────────────────────────────

  elegir(m: Modo): void {
    this.modo.set(m);
    this.aviso.set(null);
    setTimeout(() => (document.getElementById('sa-comentario') as HTMLTextAreaElement | null)?.focus());
  }

  /** Mínimo del motivo para responder un NO APLICA (el mismo de ms-hr `NoAplicaReglas`). */
  readonly minNoAplica = 15;

  async aprobar(s: DetalleSolicitud): Promise<void> {
    const texto = this.comentario().trim();
    if (s.tipo === 'no-aplica' && texto.replace(/\s+/g, ' ').length < this.minNoAplica) {
      this.aviso.set(`Escribe por qué autorizas que siga (mínimo ${this.minNoAplica} caracteres). Queda en su historial.`);
      return;
    }
    if (s.requiere_constancia && texto.length < 5) {
      this.aviso.set('Como no eres quien hizo la remisión, escribe por qué la apruebas (mínimo 5 letras).');
      return;
    }
    const pide = this.pideCodigo();
    if (pide !== null && this.normal(this.codigoEscrito()) !== this.normal(pide || 'DAR DE BAJA')) {
      this.aviso.set(pide ? `Escribe el código ${pide} para confirmar.` : 'Escribe DAR DE BAJA para confirmar.');
      return;
    }
    await this.responder(
      () => this.api.aprobar(s.tipo, s.id, {
        comentario: texto || undefined,
        ...(pide !== null ? { confirmar_baja_firmado: true } : {}),
      }),
      s.tipo === 'baja' ? 'Contrato dado de baja' : (s.tipo === 'no-aplica' ? 'Restricción levantada' : 'Remisión cambiada'),
    );
  }

  async rechazar(s: DetalleSolicitud): Promise<void> {
    const texto = this.comentario().trim();
    if (s.tipo === 'no-aplica' && texto.replace(/\s+/g, ' ').length < this.minNoAplica) {
      this.aviso.set(`Escribe por qué rechazas la solicitud (mínimo ${this.minNoAplica} caracteres). Le llega a quien la pidió.`);
      return;
    }
    if (texto.length < 5) {
      this.aviso.set('Escribe por qué rechazas la solicitud (mínimo 5 letras). Le llega a quien la pidió.');
      return;
    }
    await this.responder(() => this.api.rechazar(s.tipo, s.id, { comentario: texto }), 'Solicitud rechazada');
  }

  async retirar(s: DetalleSolicitud): Promise<void> {
    const r = await Swal.fire({
      icon: 'question', title: '¿Retirar la solicitud?',
      text: s.tipo === 'no-aplica'
        ? 'Nadie tendrá que responderla y el candidato sigue bloqueado por el NO APLICA.'
        : 'El candidato se desbloquea y nadie tendrá que responderla.',
      showCancelButton: true, confirmButtonText: 'Retirar', cancelButtonText: 'No',
    });
    if (!r.isConfirmed) return;
    await this.responder(() => this.api.cancelar(s.tipo, s.id), 'Solicitud retirada');
  }

  abrirCandidato(s: DetalleSolicitud): void {
    this.ref.close();
    if (s.numero_documento) {
      void this.router.navigate(['/dashboard/hiring/recruitment-pipeline'], { queryParams: { cedula: s.numero_documento } });
    }
  }

  private async responder(llamada: () => ReturnType<SolicitudesAprobacionService['cancelar']>, ok: string): Promise<void> {
    this.ocupado.set(true);
    this.aviso.set(null);
    try {
      const r = await firstValueFrom(llamada());
      this.api.avisarCambio(true);
      this.ref.close('cambio');
      void Swal.fire({ icon: 'success', title: ok, text: r?.detail, timer: 2600, showConfirmButton: false });
    } catch (e: any) {
      const cuerpo = e?.error ?? {};
      if (e?.status === 409 && cuerpo.codigo === 'CONTRATO_FIRMADO') {
        // Se firmó después de pedir la baja: confirmar escribiendo el código, como en la baja directa.
        this.pideCodigo.set(String(cuerpo.codigo_contrato ?? ''));
        this.aviso.set(cuerpo.detail || 'El contrato ya está firmado: escribe su código para confirmar la baja.');
      } else {
        this.aviso.set(cuerpo.detail || cuerpo.error || 'No se pudo. Intenta de nuevo.');
        if (e?.status === 409) { this.api.avisarCambio(); void this.cargar(); this.modo.set('ninguno'); }
      }
    } finally {
      this.ocupado.set(false);
    }
  }

  private normal(v: string): string {
    return String(v ?? '').replace(/\s+/g, '').toUpperCase();
  }
}
