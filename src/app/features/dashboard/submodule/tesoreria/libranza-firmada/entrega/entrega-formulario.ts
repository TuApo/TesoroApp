import {
  ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

import { LetreroModoPrueba } from '../../modo-prueba/letrero-modo-prueba';
import { LienzoFirma, TrazoFirma } from '../lienzo-firma';
import { comoDataUrl, reducirFoto } from '../firmas-libranza-api';
import { EntregaPendiente, QuienRecibe, faltaEnEntrega, soloDigitos } from '../entrega-bono-api';
import { generarCartaAutorizacion } from '../../autorizaciones/libranza/carta-autorizacion-pdf';

/** Lo que la carta necesita saber del bono. */
export interface BonoParaCarta {
  codigo_autorizacion: string | null;
  /** El de la misma línea; si no viene, la carta usa la canónica (autorización + «-EJ»). */
  codigo_ejecucion?: string | null;
  tipo?: string | null;
  valor?: number | null;
  cuotas?: number | null;
  trabajador_nombre: string | null;
  trabajador_documento: string | null;
}

let consecutivo = 0;

/**
 * «¿Quién recibe el bono?» (R4-T7 d y R4-T8, MODO PRUEBA): lo recibe el titular (con «Revisé el carné») o lo reclama otra
 * persona, con su nombre, su cédula y la carta de autorización del trabajador, llenada en pantalla (PDF con la firma del
 * trabajador en el recuadro) o escaneada (foto o PDF de la carta física).
 *
 * No habla con el servidor: emite lo llenado (`cambio`) y quien lo usa lo registra cuando el bono queda ejecutado.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-entrega-formulario',
  standalone: true,
  imports: [MatIconModule, LetreroModoPrueba, LienzoFirma],
  templateUrl: './entrega-formulario.html',
  styleUrls: ['../../../treasury/styles/tesoreria-comun.css', './entrega.css'],
})
export class EntregaFormulario {

  private readonly destroyRef = inject(DestroyRef);

  readonly bono = input<BonoParaCarta | null>(null);
  /** El servidor exige la carta para un tercero (por defecto, sí). */
  readonly cartaObligatoria = input(true);
  readonly ocupado = input(false);
  /** Sin el letrero (cuando quien lo contiene ya lo pone). */
  readonly sinLetrero = input(false);

  readonly cambio = output<EntregaPendiente>();

  readonly id = `teb-${++consecutivo}`;
  readonly recibe = signal<QuienRecibe>('TITULAR');
  readonly carne = signal(false);
  readonly nombre = signal('');
  readonly documento = signal('');
  readonly carta = signal<{ clase: 'PANTALLA' | 'ESCANEO'; archivo: Blob; nombre: string; url: string } | null>(null);
  readonly firmando = signal(false);
  readonly error = signal<string | null>(null);

  readonly valor = computed<EntregaPendiente>(() => {
    const c = this.carta();
    return {
      recibe: this.recibe(),
      carne_revisado: this.carne(),
      tercero_nombre: this.recibe() === 'TERCERO' ? this.nombre().trim() : null,
      tercero_documento: this.recibe() === 'TERCERO' ? soloDigitos(this.documento()) : null,
      carta: this.recibe() === 'TERCERO' && c ? { clase: c.clase, archivo: c.archivo, nombre: c.nombre } : null,
    };
  });
  readonly falta = computed(() => faltaEnEntrega(this.valor(), this.cartaObligatoria(), this.bono()?.trabajador_documento ?? null));
  /** La carta en pantalla lleva los datos del tercero: primero se escriben. */
  readonly puedeLlenarCarta = computed(() =>
    this.nombre().trim().length >= 3 && soloDigitos(this.documento()).length >= 5 && !this.ocupado());

  private readonly urls: string[] = [];

  constructor() {
    this.destroyRef.onDestroy(() => this.urls.forEach(u => URL.revokeObjectURL(u)));
    effect(() => this.cambio.emit(this.valor()));
  }

  elegir(r: QuienRecibe): void {
    this.recibe.set(r);
    this.error.set(null);
    if (r === 'TITULAR') this.firmando.set(false);
  }

  /** Cambiar al tercero invalida la carta ya hecha (llevaría otro nombre). */
  escribirNombre(v: string): void {
    if (v !== this.nombre() && this.carta()?.clase === 'PANTALLA') this.quitarCarta();
    this.nombre.set(v);
  }

  escribirDocumento(v: string): void {
    if (v !== this.documento() && this.carta()?.clase === 'PANTALLA') this.quitarCarta();
    this.documento.set(v);
  }

  /** La firma del trabajador en el recuadro → la carta en PDF con todo. */
  async cartaEnPantalla(trazo: TrazoFirma): Promise<void> {
    try {
      const imagen = await comoDataUrl(trazo.png);
      const archivo = generarCartaAutorizacion(this.datosCarta({ imagen, ancho: trazo.ancho, alto: trazo.alto }));
      this.ponerCarta('PANTALLA', archivo, `carta-autorizacion-${this.codigoLimpio()}.pdf`);
      this.firmando.set(false);
    } catch {
      this.error.set('No se pudo armar la carta. Inténtalo de nuevo o carga el escaneo de la carta firmada.');
    }
  }

  async cargarEscaneo(evento: Event): Promise<void> {
    const campo = evento.target as HTMLInputElement;
    const archivo = campo.files?.[0];
    campo.value = '';
    if (!archivo) return;
    if (!/^image\//.test(archivo.type) && archivo.type !== 'application/pdf') {
      this.error.set('Elige una foto (JPG, PNG, WEBP) o un PDF de la carta firmada.');
      return;
    }
    const { blob, nombre } = await reducirFoto(archivo);
    if (blob.size > 6 * 1024 * 1024) {
      this.error.set('La carta pesa más de 6 MB. Usa una foto más liviana o escanea con menos resolución.');
      return;
    }
    this.ponerCarta('ESCANEO', blob, nombre || `carta-autorizacion-${this.codigoLimpio()}`);
  }

  /** La carta para imprimir y firmar en papel (con los datos del tercero si ya están escritos). */
  imprimirEnBlanco(): void {
    const archivo = generarCartaAutorizacion(this.datosCarta(null));
    abrirPdf(archivo, `carta-autorizacion-${this.codigoLimpio()}.pdf`, this.urls);
  }

  verCarta(): void {
    const c = this.carta();
    if (c) abrirPdf(c.archivo, c.nombre, this.urls);
  }

  quitarCarta(): void {
    this.carta.set(null);
  }

  private ponerCarta(clase: 'PANTALLA' | 'ESCANEO', archivo: Blob, nombre: string): void {
    const url = URL.createObjectURL(archivo);
    this.urls.push(url);
    this.error.set(null);
    this.carta.set({ clase, archivo, nombre, url });
  }

  private datosCarta(firma: { imagen: string; ancho: number; alto: number } | null) {
    const b = this.bono();
    return {
      trabajador: { nombre: b?.trabajador_nombre ?? null, numero_documento: b?.trabajador_documento ?? null },
      tercero: { nombre: this.nombre().trim().toUpperCase() || null, numero_documento: soloDigitos(this.documento()) || null },
      bono: {
        tipo: b?.tipo ?? 'Bono de mercado', codigo_autorizacion: b?.codigo_autorizacion ?? null,
        codigo_ejecucion: b?.codigo_ejecucion ?? null, valor: b?.valor ?? null, cuotas: b?.cuotas ?? null,
      },
      firmaTrabajador: firma,
    };
  }

  private codigoLimpio(): string {
    return String(this.bono()?.codigo_autorizacion ?? 'bono').replace(/[^A-Za-z0-9-]/g, '') || 'bono';
  }
}

/** Abre el PDF en otra pestaña; si el navegador lo bloquea, lo descarga. */
export function abrirPdf(archivo: Blob, nombre: string, urls: string[]): void {
  const url = URL.createObjectURL(archivo);
  urls.push(url);
  const ventana = typeof window !== 'undefined' ? window.open(url, '_blank', 'noopener') : null;
  if (!ventana && typeof document !== 'undefined') {
    const a = document.createElement('a');
    a.href = url;
    a.download = nombre;
    a.click();
  }
}
