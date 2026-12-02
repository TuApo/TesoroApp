import {
  ChangeDetectionStrategy, Component, DestroyRef, Injector, OnInit, computed, inject, input, output, signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';

import { leerErrorApi } from '../autorizaciones/utiles/errores';
import { fechaHora } from '../autorizaciones/utiles/formato';
import { LetreroModoPrueba } from '../modo-prueba/letrero-modo-prueba';
import {
  CLASES_QUE_FIRMAN, ClaseFirma, FirmaGuardada, FirmasDeLibranza, FirmasLibranzaApi, MomentoFirma, reducirFoto, servidorSinFirmas,
} from './firmas-libranza-api';
import { LienzoFirma, TrazoFirma } from './lienzo-firma';

/** Cómo se llama cada cosa guardada en la lista. */
export function nombreDeFirma(f: Pick<FirmaGuardada, 'clase' | 'tipo'>): string {
  switch (f.clase) {
    case 'TRAZO': return 'Firma en pantalla';
    case 'CONTRATACION': return 'Firma registrada en contratación';
    case 'HUELLA': return 'Huella con el lector';
    default: return f.tipo === 'application/pdf' ? 'Escaneo (PDF)' : 'Foto de la libranza firmada';
  }
}

const MOMENTOS: Record<MomentoFirma, string> = {
  AUTORIZAR: 'al autorizar',
  EJECUTAR: 'al entregar',
  DESPUES: 'después',
};

/**
 * «Libranza firmada» (T10) en MODO PRUEBA: lo que ya se guardó para una autorización y las dos maneras de guardar
 * (firmar en pantalla / adjuntar foto o escaneo). Es opcional: nada del flujo de siempre depende de esto.
 *
 * Una firma guardada no se borra: no hay botón para eso (tampoco en el servidor). Si hace falta, se guarda otra y la
 * más reciente es la que sale en la libranza reimpresa.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-firmas-libranza',
  standalone: true,
  imports: [MatIconModule, LetreroModoPrueba, LienzoFirma],
  templateUrl: './firmas-libranza.html',
  styleUrls: ['../../treasury/styles/tesoreria-comun.css', './firmas-libranza.css'],
})
export class FirmasLibranza implements OnInit {

  private readonly api = inject(FirmasLibranzaApi);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);

  readonly transaccionId = input.required<number>();
  /** Cuándo se está firmando: queda guardado con la firma. */
  readonly momento = input<MomentoFirma>('DESPUES');
  /** Sin botones para guardar (p. ej. una autorización anulada): solo se ve lo que hay. */
  readonly soloLectura = input(false);
  /** Abre el lienzo de una vez (cuando quien llama ya pidió «Firmar en pantalla»). */
  readonly abrirFirma = input(false);

  /** Se guardó algo: quien llama puede ofrecer reimprimir la libranza con la firma. */
  readonly guardada = output<FirmaGuardada>();

  readonly datos = signal<FirmasDeLibranza | null>(null);
  readonly cargando = signal(true);
  readonly noDisponible = signal(false);
  readonly error = signal<string | null>(null);
  readonly firmando = signal(false);
  readonly guardando = signal(false);
  readonly aviso = signal<string | null>(null);
  /** id de la firma → URL local de su miniatura. */
  readonly miniaturas = signal<Record<number, string>>({});
  /**
   * T-A9: la firma de contratación (URL local), `NO_TIENE` si no registró, `ERROR` si no se pudo traer, o `null`
   * mientras se pide / si no hay cédula.
   */
  readonly firmaContratacion = signal<string | 'NO_TIENE' | 'ERROR' | null>(null);
  /**
   * La firma de esta libranza con la que se compara: la más reciente que sea imagen y la haya puesto la persona (la de
   * contratación no se compara consigo misma, y la huella no es una firma).
   */
  readonly firmaDeLaLibranza = computed(() => {
    const m = this.miniaturas();
    const f = this.firmas().find(x => x.tipo.startsWith('image/') && x.clase !== 'CONTRATACION' && x.clase !== 'HUELLA' && m[x.id]);
    return f ? { firma: f, url: m[f.id] } : null;
  });
  /** La que sale en la libranza: la más reciente entre la de pantalla y la de contratación (R4-T7). */
  readonly idQueSaleEnLaLibranza = computed(() =>
    this.firmas().find(f => CLASES_QUE_FIRMAN.includes(f.clase) && f.tipo.startsWith('image/'))?.id ?? null);
  /**
   * R4-T7 (a): «Usar la firma registrada en contratación» con un clic, solo si contratación la tiene (la que ya se ve
   * para comparar) y el servidor sabe traerla.
   */
  readonly puedeUsarContratacion = computed(() => {
    const c = this.firmaContratacion();
    return this.puedeGuardar() && !!c && c !== 'NO_TIENE' && c !== 'ERROR' && this.datos()?.contratacion_disponible === true;
  });
  /** R4-T7: huella con el lector, montada y APAGADA (parámetro `FIRMA_HUELLA`; gerencia decide). */
  readonly puedeTomarHuella = computed(() => this.puedeGuardar() && this.datos()?.huella_habilitada === true);
  readonly nombreDeFirma = nombreDeFirma;

  readonly firmas = computed(() => this.datos()?.firmas ?? []);
  readonly anulada = computed(() => String(this.datos()?.estado ?? '').toUpperCase() === 'ANULADA');
  readonly puedeGuardar = computed(() =>
    !this.soloLectura() && !this.anulada() && !this.noDisponible() && this.datos()?.disponible !== false);

  readonly fechaHora = fechaHora;
  readonly momentoTexto = (m: MomentoFirma) => MOMENTOS[m] ?? '';
  readonly idArchivo = `tlf-archivo-${Math.random().toString(36).slice(2, 8)}`;

  private readonly urls: string[] = [];

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => this.urls.forEach(u => URL.revokeObjectURL(u)));
    if (this.abrirFirma()) this.firmando.set(true);
    void this.cargar();
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const d = await firstValueFrom(this.api.listar(this.transaccionId()));
      this.datos.set(d);
      this.noDisponible.set(d.disponible === false);
      void this.cargarMiniaturas(d.firmas ?? []);
      void this.cargarFirmaContratacion(d.numero_documento ?? null);
    } catch (e) {
      if (servidorSinFirmas(e)) {
        this.noDisponible.set(true);
      } else {
        this.error.set(leerErrorApi(e, 'No se pudieron leer las firmas de esta libranza.').mensaje);
      }
    } finally {
      this.cargando.set(false);
    }
  }

  async guardarTrazo(trazo: TrazoFirma): Promise<void> {
    await this.subir(() => firstValueFrom(
      this.api.guardar(this.transaccionId(), 'TRAZO', this.momento(), trazo.png, 'firma.png')), 'Firma guardada.');
    if (!this.error()) this.firmando.set(false);
  }

  async adjuntar(evento: Event): Promise<void> {
    const campo = evento.target as HTMLInputElement;
    const archivo = campo.files?.[0];
    campo.value = '';
    if (!archivo) return;
    if (!/^image\//.test(archivo.type) && archivo.type !== 'application/pdf') {
      this.error.set('Elige una foto (JPG, PNG, WEBP) o un PDF escaneado.');
      return;
    }
    const { blob, nombre } = await reducirFoto(archivo);
    if (blob.size > 6 * 1024 * 1024) {
      this.error.set('El archivo pesa más de 6 MB. Usa una foto más liviana o escanea con menos resolución.');
      return;
    }
    await this.subir(() => firstValueFrom(
      this.api.guardar(this.transaccionId(), 'ADJUNTO', this.momento(), blob, nombre)), 'Foto o escaneo guardado.');
  }

  /** R4-T7 (a): firma la libranza con la registrada en contratación (la trae el servidor por la cédula del bono). */
  async usarFirmaDeContratacion(): Promise<void> {
    await this.subir(() => firstValueFrom(this.api.usarFirmaDeContratacion(this.transaccionId(), this.momento())),
      'Listo: la libranza quedó firmada con la firma registrada en contratación.');
  }

  /**
   * R4-T7 (huella, APAGADA por defecto): toma la huella con el lector de contratación (programa de escritorio o agente
   * local; ver `hiring/service/huella/`). Se carga solo al usarla, para no sumar el código del lector a Tesorería.
   */
  async tomarHuella(): Promise<void> {
    if (this.guardando()) return;
    this.error.set(null);
    try {
      const { HuellaCapturaService } = await import('../../hiring/service/huella/huella-captura.service');
      const captura = await this.injector.get(HuellaCapturaService).capturar();
      const blob = blobDeDataUrl(captura.dataUrl);
      await this.subir(() => firstValueFrom(
        this.api.guardar(this.transaccionId(), 'HUELLA', this.momento(), blob, 'huella.png')), 'Huella guardada.');
    } catch (e) {
      const mensaje = e instanceof Error && e.message ? e.message : '';
      this.error.set(`No se pudo tomar la huella${mensaje ? `: ${mensaje}` : ''}. Firma en pantalla o adjunta la libranza firmada.`);
    }
  }

  /** Abre el archivo guardado en otra pestaña (PDF o foto en grande). */
  async abrir(f: FirmaGuardada): Promise<void> {
    try {
      const blob = await firstValueFrom(this.api.archivo(this.transaccionId(), f.id));
      const url = URL.createObjectURL(blob);
      this.urls.push(url);
      const ventana = window.open(url, '_blank', 'noopener');
      if (!ventana) {
        const a = document.createElement('a');
        a.href = url;
        a.download = (['TRAZO', 'CONTRATACION', 'HUELLA'] as ClaseFirma[]).includes(f.clase) ? `firma-${f.id}.png` : `libranza-firmada-${f.id}`;
        a.click();
      }
    } catch (e) {
      this.error.set(leerErrorApi(e, 'No se pudo abrir el archivo.').mensaje);
    }
  }

  private async subir(enviar: () => Promise<FirmaGuardada>, ok: string): Promise<void> {
    if (this.guardando()) return;
    this.guardando.set(true);
    this.error.set(null);
    this.aviso.set(null);
    try {
      const f = await enviar();
      this.aviso.set(ok);
      this.guardada.emit(f);
      await this.cargar();
    } catch (e) {
      this.error.set(leerErrorApi(e, 'No se pudo guardar. Inténtalo de nuevo.').mensaje);
    } finally {
      this.guardando.set(false);
    }
  }

  /** T-A9: trae la firma de contratación una vez; si no la hay, se dice (se firma en pantalla o se adjunta el PDF). */
  private async cargarFirmaContratacion(cedula: string | null): Promise<void> {
    const c = String(cedula ?? '').trim();
    if (!c || this.firmaContratacion()) return;
    try {
      const blob = await firstValueFrom(this.api.firmaDeContratacion(c).pipe(timeout(8000)));
      if (!blob || !blob.size || !String(blob.type).startsWith('image/')) { this.firmaContratacion.set('NO_TIENE'); return; }
      const url = URL.createObjectURL(blob);
      this.urls.push(url);
      this.firmaContratacion.set(url);
    } catch (e) {
      this.firmaContratacion.set(e instanceof HttpErrorResponse && e.status === 404 ? 'NO_TIENE' : 'ERROR');
    }
  }

  private async cargarMiniaturas(firmas: FirmaGuardada[]): Promise<void> {
    const ya = this.miniaturas();
    for (const f of firmas.slice(0, 6)) {
      if (ya[f.id] || !f.tipo.startsWith('image/')) continue;
      try {
        const blob = await firstValueFrom(this.api.archivo(this.transaccionId(), f.id));
        const url = URL.createObjectURL(blob);
        this.urls.push(url);
        this.miniaturas.update(m => ({ ...m, [f.id]: url }));
      } catch {
        // Sin miniatura: queda el ícono y el botón para abrirla.
      }
    }
  }
}

/** `data:image/png;base64,…` → Blob, sin `fetch` (la CSP puede no dejar pedir `data:`). */
export function blobDeDataUrl(dataUrl: string): Blob {
  const [cabecera, datos = ''] = String(dataUrl).split(',', 2);
  const tipo = /^data:([^;,]+)/.exec(cabecera)?.[1] ?? 'application/octet-stream';
  const binario = atob(datos);
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
  return new Blob([bytes], { type: tipo });
}
