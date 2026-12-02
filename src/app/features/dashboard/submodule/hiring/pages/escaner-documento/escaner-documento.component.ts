import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { FotoPerfilTabComponent } from './foto-perfil-tab.component';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';
import { environment } from '@/environments/environment';
import type { CarasCedula } from '../../../document-management/components/document-scan-dialog/caras-cedula.util';
import { esCarasCedula } from '../../../document-management/components/document-scan-dialog/caras-cedula.util';
import { GestionDocumentalService } from '../../service/gestion-documental/gestion-documental.service';
import { CedulaCamaraService, FalloCedulaCamara } from '../../components/cedula-camara/cedula-camara.service';
import { PasoCedula, etiquetaPaso, motivosNoValido } from '../../components/cedula-camara/cedula-camara.util';
import { compararDatos, limpiarNumero, nombreCandidato, nombreCoincide } from './escaner-documento.util';

/** Lo que devuelve ms-documents `POST /gestion_documental/cedula/escaner/leer`. */
interface Lectura {
  ok: boolean;
  numero: string | null;
  numero_frente: string | null;
  numero_mrz: string | null;
  numeros_distintos: boolean;
  apellidos: string | null;
  nombres: string | null;
  tipo: string | null;
  frente: { ok: boolean; motivos: string[]; revisada_por_ia: boolean };
  reverso: { ok: boolean; motivos: string[]; revisada_por_ia: boolean };
}

type Estado = 'inicio' | 'leyendo' | 'resultado' | 'subiendo' | 'listo';

const TIPO_CEDULA = 29;

/**
 * "Escáner de documento" (pedido 2026-11-04): quien entrevista escanea desde el celular la
 * cédula FÍSICA de otra persona con la misma cámara y criterio del formulario; la IA lee el número
 * y el nombre; se busca a la persona inscrita y, tras CONFIRMAR, se le enlaza el documento: si no
 * tenía, se carga; si tenía, se pregunta si se reemplaza. Nada se guarda antes de confirmar.
 *
 * Link propio (fuera del dashboard, como el formulario): https://tesoro.tuapo.co/escaner-documento.
 */
@Component({
  selector: 'app-escaner-documento',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, MatIconModule, RouterLink, FotoPerfilTabComponent],
  templateUrl: './escaner-documento.component.html',
  styleUrls: ['./escaner-comun.css', './escaner-documento.component.css'],
})
export class EscanerDocumentoComponent implements OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly dialog = inject(MatDialog);
  private readonly docs = inject(GestionDocumentalService);
  private readonly camara = inject(CedulaCamaraService);
  private readonly api = environment.apiUrl;

  /** Pestaña: escanear la cédula o tomar la foto de perfil. `?pestana=foto` abre la segunda. */
  readonly pestana = signal<'cedula' | 'foto'>(
    inject(ActivatedRoute).snapshot.queryParamMap.get('pestana') === 'foto' ? 'foto' : 'cedula');
  readonly descripcion = computed(() => this.pestana() === 'foto'
    ? 'Busque a la persona por su documento, confirme su nombre y tómele la foto de perfil con el celular.'
    : 'Escanee la cédula física de la persona. La IA lee el número y el nombre, usted confirma y se carga en su expediente.');

  readonly estado = signal<Estado>('inicio');
  readonly error = signal('');
  private caras: CarasCedula | null = null;
  readonly vistaFrente = signal<string | null>(null);
  readonly vistaReverso = signal<string | null>(null);
  readonly lectura = signal<Lectura | null>(null);
  /** Número a buscar: el que leyó la IA, corregible a mano. */
  numero = '';
  readonly buscando = signal(false);
  readonly buscado = signal<string | null>(null);
  readonly persona = signal<any | null>(null);
  readonly tieneDocumento = signal<boolean | null>(null);
  readonly paso = signal<PasoCedula>('inactivo');
  /** Quien escanea confirma que comparó con la cédula física (obligatorio para cargar). */
  readonly verificado = signal(false);

  readonly etiquetaPaso = computed(() => etiquetaPaso(this.paso()));
  readonly nombreLeido = computed(() => {
    const l = this.lectura();
    return [l?.nombres, l?.apellidos].filter(Boolean).join(' ');
  });
  readonly nombreInscrito = computed(() => nombreCandidato(this.persona()));
  readonly coincide = computed(() => nombreCoincide(this.nombreLeido(), this.nombreInscrito()));
  /** "En la cédula" vs "Inscrito", fila por fila, para confirmar antes de cargar. */
  readonly filas = computed(() => {
    const l = this.lectura(), p = this.persona();
    if (!l || !p) return [];
    return compararDatos({ nombres: l.nombres, apellidos: l.apellidos, numero: this.buscado() }, p);
  });
  readonly algoNoCoincide = computed(() => this.filas().some(f => f.coincide === false));
  readonly motivos = computed(() => {
    const l = this.lectura();
    if (!l) return [] as string[];
    return [
      ...l.frente.motivos.map(m => `Frente: ${m}`),
      ...l.reverso.motivos.map(m => `Reverso: ${m}`),
    ];
  });

  ngOnDestroy(): void {
    this.liberarVistas();
  }

  // ─────────────────────────── 1. escanear ───────────────────────────

  async escanear(): Promise<void> {
    this.reiniciar();
    const { CapturaCedulaDialogComponent } = await import('../../components/cedula-camara/captura-cedula-dialog.component');
    const ref = this.dialog.open(CapturaCedulaDialogComponent, {
      maxWidth: '100vw', maxHeight: '100vh', height: '100%', width: '100%',
      panelClass: 'full-screen-dialog', disableClose: true, autoFocus: false,
      data: { nombreDocumento: 'Documento de identidad' },
    });
    const caras = await firstValueFrom(ref.afterClosed());
    if (!esCarasCedula(caras)) return;
    this.caras = caras;
    this.vistaFrente.set(URL.createObjectURL(caras.frente));
    this.vistaReverso.set(URL.createObjectURL(caras.reverso));
    await this.leer();
  }

  // ─────────────────────────── 2. leer con IA ───────────────────────────

  private async leer(): Promise<void> {
    if (!this.caras) return;
    this.estado.set('leyendo');
    const fd = new FormData();
    fd.append('frente', this.caras.frente);
    fd.append('reverso', this.caras.reverso);
    try {
      const l = await firstValueFrom(this.http.post<Lectura>(`${this.api}/gestion_documental/cedula/escaner/leer`, fd));
      this.lectura.set(l);
      this.numero = l.numero ?? '';
      this.estado.set('resultado');
      if (l.ok && this.numero) await this.buscar();
    } catch {
      this.error.set('No se pudo leer el documento. Revise la conexión e intente de nuevo.');
      this.estado.set('inicio');
    }
  }

  // ─────────────────────────── 3. buscar a la persona ───────────────────────────

  async buscar(): Promise<void> {
    const n = limpiarNumero(this.numero);
    this.numero = n;
    if (!n) return;
    this.buscando.set(true);
    this.verificado.set(false);
    this.persona.set(null);
    this.tieneDocumento.set(null);
    try {
      const cand = await firstValueFrom(this.http.get<any>(`${this.api}/gestion_contratacion/candidatos/by-document/${encodeURIComponent(n)}/`));
      this.persona.set(cand && cand.numero_documento ? cand : null);
      if (this.persona()) {
        const owner = String(this.persona().numero_documento).trim();
        // Pareja (tipo, número) de la ficha (ADR-010).
        const r: any = await firstValueFrom(this.docs.getDocuments(
          owner, TIPO_CEDULA, undefined, undefined, this.persona().tipo_doc ?? null)).catch(() => null);
        const lista = Array.isArray(r) ? r : (r?.results ?? []);
        this.tieneDocumento.set(r == null ? null : lista.length > 0);
      }
    } catch (e) {
      // 404 = no está inscrita; otro error = no se pudo saber.
      if (!(e instanceof HttpErrorResponse && e.status === 404)) {
        this.error.set('No se pudo consultar a la persona. Intente de nuevo.');
      }
      this.persona.set(null);
    } finally {
      this.buscado.set(n);
      this.buscando.set(false);
    }
  }

  // ─────────────────────────── 4. confirmar y enlazar ───────────────────────────

  async enlazar(): Promise<void> {
    const p = this.persona();
    if (!p || !this.caras || !this.verificado()) return;
    const owner = String(p.numero_documento).trim();
    const nombre = this.nombreInscrito();
    const reemplaza = this.tieneDocumento() === true;
    const avisoNombre = this.algoNoCoincide()
      ? '<p style="color:#b45309;margin-top:8px"><b>Ojo:</b> hay datos de la cédula que NO coinciden con los de la persona inscrita.</p>' : '';
    const r = await Swal.fire({
      icon: reemplaza ? 'warning' : 'question',
      title: reemplaza ? '¿Reemplazar el documento?' : '¿Cargar el documento?',
      html: `${reemplaza ? 'Esta persona <b>ya tiene</b> documento de identidad cargado. Se reemplazará por el que acaba de escanear.<br><br>' : ''}`
        + `<b>${esc(nombre)}</b><br>Documento ${esc(owner)}${avisoNombre}`,
      showCancelButton: true,
      confirmButtonText: reemplaza ? 'Sí, reemplazar' : 'Sí, cargar',
      cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;

    this.estado.set('subiendo');
    try {
      await this.camara.subirYArmar(owner, this.caras, (paso) => this.paso.set(paso), p.tipo_doc ?? null);
      this.docs.invalidarDocumentos(owner);
      this.estado.set('listo');
    } catch (e) {
      this.estado.set('resultado');
      const causa = e instanceof FalloCedulaCamara ? (e.causa ?? e) : e;
      const motivos = motivosNoValido(causa);
      const cara = e instanceof FalloCedulaCamara && e.paso === 'reverso' ? 'El REVERSO' : 'El FRENTE';
      void Swal.fire({
        icon: motivos ? 'warning' : 'error',
        title: motivos ? `${cara} no sirve` : 'No se pudo cargar',
        html: motivos
          ? `<ul style="text-align:left;margin:0;padding-left:20px">${motivos.map(m => `<li>${esc(m)}</li>`).join('')}</ul>`
          : 'Intente de nuevo en un momento.',
        confirmButtonText: 'Entendido',
      });
    } finally {
      this.paso.set('inactivo');
    }
  }

  // ─────────────────────────── utilidades ───────────────────────────

  reiniciar(): void {
    this.liberarVistas();
    this.caras = null;
    this.lectura.set(null);
    this.numero = '';
    this.persona.set(null);
    this.tieneDocumento.set(null);
    this.buscado.set(null);
    this.verificado.set(false);
    this.error.set('');
    this.estado.set('inicio');
  }

  private liberarVistas(): void {
    for (const u of [this.vistaFrente(), this.vistaReverso()]) if (u) URL.revokeObjectURL(u);
    this.vistaFrente.set(null);
    this.vistaReverso.set(null);
  }
}

function esc(t: string): string {
  return String(t ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
}
