import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';

import { ErrorApi, esResultadoIncierto, leerErrorApi, leerErrorDeEscritura } from '../../../autorizaciones/utiles/errores';
import { conMiles } from '../../../autorizaciones/utiles/formato';
import { AccionLote, RespuestaLote, SolicitudLote, TrabajadoresApi } from '../../servicios/trabajadores-api';
import {
  MAXIMO_LOTE, MOTIVO_MAXIMO, MOTIVO_MINIMO, leerListaCedulas, personas, problemaDeMotivo, textoResultadoLote,
} from '../etiquetas';

export interface DatosBloqueoMasivo {
  /** Lo que dijo la lista: apagado, lo decidido aquí todavía no se aplica al autorizar. */
  motorUsaDecisionesWeb: boolean | null;
}

/** Orden en que se muestran los resultados del lote. */
const ORDEN_RESULTADOS = ['CAMBIA', 'SIN_CAMBIO', 'NO_EXISTE', 'YA_APLICADA', 'CAMBIO_CONCURRENTE'];
/** Cédulas que se listan por resultado (el resto se cuenta). */
const VISIBLES = 60;

interface GrupoResultado {
  codigo: string;
  texto: string;
  cantidad: number;
  /** Las cédulas, solo para los resultados que hay que mirar (no existen, cambio a la vez). */
  cedulas: string[];
}

/**
 * Bloquear o desbloquear en lote: se pegan cédulas desde Excel, se REVISA (el servidor cuenta cuántas
 * cambian, cuántas ya estaban así y cuáles no existen, sin tocar nada) y solo después se APLICA. Si
 * se cambia la lista, la acción o el motivo después de revisar, hay que revisar de nuevo.
 *
 * Al cerrar devuelve `true` si se aplicó algo (la pantalla recarga la lista).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-bloqueo-masivo',
  standalone: true,
  imports: [MatDialogModule, MatIconModule],
  templateUrl: './bloqueo-masivo.html',
  styleUrls: [
    '../../../../treasury/styles/tesoreria-comun.css',
    '../../../compartido/estilos/estructura.css',
    './bloqueo-masivo.css',
  ],
})
export class BloqueoMasivo {

  private readonly api = inject(TrabajadoresApi);
  private readonly ref = inject<MatDialogRef<BloqueoMasivo, boolean>>(MatDialogRef);
  readonly datos = inject<DatosBloqueoMasivo>(MAT_DIALOG_DATA);

  readonly conMiles = conMiles;
  readonly personas = personas;
  readonly maximo = MAXIMO_LOTE;
  readonly motivoMinimo = MOTIVO_MINIMO;
  readonly motivoMaximo = MOTIVO_MAXIMO;
  readonly visibles = VISIBLES;

  readonly accion = signal<AccionLote>('BLOQUEAR');
  readonly texto = signal('');
  readonly motivo = signal('');
  readonly intentado = signal(false);

  readonly enviando = signal(false);
  readonly error = signal<ErrorApi | null>(null);
  /** La revisión (simulación) vigente: corresponde exactamente a lo que hay en el formulario. */
  readonly revision = signal<RespuestaLote | null>(null);
  /** Lo aplicado: el lote terminó. */
  readonly aplicado = signal<RespuestaLote | null>(null);
  /** Se aplicó algún lote en este diálogo (aunque luego se empezara otro). */
  private huboCambios = false;

  readonly lectura = computed(() => leerListaCedulas(this.texto()));
  readonly cuantas = computed(() => this.lectura().cedulas.length);
  readonly problemaMotivo = computed(() => problemaDeMotivo(this.motivo()));
  readonly problemaLista = computed<string | null>(() => {
    const n = this.cuantas();
    if (n === 0) return 'Pega al menos una cédula.';
    if (n > MAXIMO_LOTE) return `Hasta ${conMiles(MAXIMO_LOTE)} cédulas por vez (pegaste ${conMiles(n)}). Pártelas en varios lotes.`;
    return null;
  });
  readonly puedeRevisar = computed(() => !this.enviando() && !this.aplicado());

  readonly verbo = computed(() => (this.accion() === 'BLOQUEAR' ? 'bloquear' : 'desbloquear'));

  readonly gruposRevision = computed(() => agrupar(this.revision(), true));
  readonly gruposAplicado = computed(() => agrupar(this.aplicado(), false));
  readonly cambianEnRevision = computed(() => Number(this.revision()?.conteo?.['CAMBIA'] ?? 0));

  ponerAccion(accion: AccionLote): void {
    if (this.enviando() || this.aplicado() || accion === this.accion()) return;
    this.accion.set(accion);
    this.invalidarRevision();
  }

  ponerTexto(texto: string): void {
    this.texto.set(texto);
    this.invalidarRevision();
  }

  ponerMotivo(texto: string): void {
    this.motivo.set(texto.slice(0, MOTIVO_MAXIMO));
    this.invalidarRevision();
  }

  private invalidarRevision(): void {
    if (this.revision()) this.revision.set(null);
    this.error.set(null);
  }

  private solicitud(simular: boolean): SolicitudLote {
    return { accion: this.accion(), documentos: this.lectura().cedulas, motivo: this.motivo().trim(), simular };
  }

  /** Paso 1: el servidor cuenta qué pasaría. No cambia nada. */
  revisar(evento?: Event): void {
    evento?.preventDefault();
    if (!this.puedeRevisar()) return;
    this.intentado.set(true);
    if (this.problemaLista() || this.problemaMotivo()) return;
    this.enviando.set(true);
    this.error.set(null);
    this.api.lote(this.solicitud(true)).subscribe({
      next: r => {
        this.enviando.set(false);
        this.revision.set(r ?? null);
      },
      error: (e: unknown) => {
        this.enviando.set(false);
        this.error.set(leerErrorApi(e, 'No se pudo revisar la lista. Inténtalo de nuevo.'));
      },
    });
  }

  /** Paso 2: lo mismo que se revisó, de verdad. */
  aplicar(): void {
    if (this.enviando() || !this.revision() || this.aplicado() || this.cambianEnRevision() <= 0) return;
    this.enviando.set(true);
    this.ref.disableClose = true;
    this.error.set(null);
    this.api.lote(this.solicitud(false)).subscribe({
      next: r => {
        this.enviando.set(false);
        this.ref.disableClose = false;
        this.aplicado.set(r ?? { ...this.revision()!, simular: false });
      },
      error: (e: unknown) => {
        this.enviando.set(false);
        this.ref.disableClose = false;
        const error = leerErrorDeEscritura(e, 'No se pudo aplicar el lote. Inténtalo de nuevo.');
        this.error.set(error);
        // Sin respuesta clara pudo quedar hecho: se pide revisar de nuevo antes de repetir.
        if (esResultadoIncierto(error)) this.revision.set(null);
      },
    });
  }

  /** Empezar otro lote desde cero, después de aplicar uno. */
  otroLote(): void {
    if (this.enviando()) return;
    // Lo aplicado ya cuenta para la lista aunque se empiece otro: al cerrar se recarga.
    this.huboCambios = this.huboCambios || !!this.aplicado();
    this.aplicado.set(null);
    this.revision.set(null);
    this.texto.set('');
    this.motivo.set('');
    this.intentado.set(false);
    this.error.set(null);
  }

  cerrar(): void {
    if (this.enviando()) return;
    this.ref.close(this.huboCambios || !!this.aplicado());
  }
}

function agrupar(r: RespuestaLote | null, simulado: boolean): GrupoResultado[] {
  if (!r) return [];
  const conteo = r.conteo ?? {};
  const codigos = [...ORDEN_RESULTADOS, ...Object.keys(conteo).filter(c => !ORDEN_RESULTADOS.includes(c))];
  const filas = r.filas ?? [];
  return codigos
    .map(codigo => {
      const cantidad = Number(conteo[codigo] ?? 0);
      const conLista = codigo === 'NO_EXISTE' || codigo === 'CAMBIO_CONCURRENTE';
      return {
        codigo,
        texto: textoResultadoLote(codigo, simulado),
        cantidad,
        cedulas: conLista ? filas.filter(f => f.resultado === codigo).map(f => f.documento) : [],
      };
    })
    .filter(g => g.cantidad > 0);
}
