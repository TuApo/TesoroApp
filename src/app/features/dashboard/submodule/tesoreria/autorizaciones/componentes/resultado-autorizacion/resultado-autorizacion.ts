import {
  AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output, signal, viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

import { FirmasLibranza } from '../../../libranza-firmada/firmas-libranza';

import { AutorizacionCreada, PanelPersona, libranzaDesdeAutorizacion } from '../../servicios/autorizaciones-api';
import { ImagenesProductosEspeciales, ProductoEspecial } from '../../../condiciones/servicios/productos-especiales-api';
import { ImpresionLibranza } from '../../servicios/impresion-libranza';
import { ProductoMostrado, mostradoDesdeServidor } from '../../bono-mercado/carrito-especiales';
import { leerErrorApi } from '../../utiles/errores';
import { fechaCorta, pesos } from '../../utiles/formato';

/**
 * Lo que queda en pantalla justo después de autorizar: el código bien grande, el resumen y la
 * libranza a un clic. El foco cae en «Imprimir libranza» para que un Enter la saque, y «Atender
 * a otra persona» deja la pantalla limpia para la siguiente.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-autz-resultado-autorizacion',
  standalone: true,
  imports: [MatIconModule, FirmasLibranza],
  templateUrl: './resultado-autorizacion.html',
  styleUrls: [
    '../../../../treasury/styles/tesoreria-comun.css', '../../estilos/autorizaciones.css', './resultado-autorizacion.css',
  ],
})
export class ResultadoAutorizacion implements AfterViewInit {

  private readonly impresion = inject(ImpresionLibranza);

  readonly creada = input.required<AutorizacionCreada>();
  /** Panel de la persona tal como estaba al autorizar: respaldo si el servidor no da la libranza. */
  readonly panel = input<PanelPersona | null>(null);
  readonly sede = input<string | null>(null);
  /** Cómo se llama lo que se autorizó («Bono de mercado», «Préstamo por calamidad»). */
  readonly titulo = input('Autorización');
  /** T-A3 (reunión 24-nov): el producto especial que se autorizó con el bono, para verlo con su foto. */
  readonly producto = input<ProductoEspecial | null>(null);
  /** R4-T5 (reunión 27-nov): los productos del carrito tal como se enviaron (respaldo si la respuesta no los trae). */
  readonly productos = input<ProductoMostrado[] | null>(null);
  readonly imagenes = inject(ImagenesProductosEspeciales);

  /**
   * Lo que se llevó: los `productos` de la respuesta de autorizar; si no vienen, los del carrito; y si tampoco, el
   * producto único de la ronda 3.
   */
  readonly productosMostrados = computed<ProductoMostrado[]>(() => {
    const delServidor = this.creada().productos;
    if (Array.isArray(delServidor) && delServidor.length) return delServidor.map(mostradoDesdeServidor);
    const locales = this.productos();
    if (locales?.length) return locales;
    const pe = this.producto();
    return pe ? [{
      id: pe.id, nombre: pe.nombre, categoria: pe.categoria ?? null, tiene_imagen: pe.tiene_imagen,
      imagen_version: pe.imagen_version, cantidad: 1, unitario: pe.valor_referencia ?? null,
      subtotal: pe.valor_referencia ?? null, supera_tope: false,
    }] : [];
  });

  /** Con un solo producto de una unidad se muestra como en la ronda 3 (nombre, categoría y precio). */
  readonly unSoloProducto = computed(() => {
    const l = this.productosMostrados();
    return l.length === 1 && l[0].cantidad === 1;
  });

  /** La cajera terminó con esta persona. */
  readonly siguiente = output<void>();

  private readonly botonImprimir = viewChild<ElementRef<HTMLButtonElement>>('botonImprimir');

  /** Original y copia en la misma hoja (lo normal); desmarcado, una sola mitad. */
  readonly conCopia = signal(true);
  readonly generando = signal(false);
  readonly aviso = signal<{ tipo: 'aviso' | 'critica'; texto: string } | null>(null);
  /** T10 (modo prueba): el bloque de firma se monta solo al abrirlo; no cambia el flujo de siempre. */
  readonly firmaAbierta = signal(false);
  readonly conFirma = signal(false);

  readonly pesos = pesos;
  readonly fechaCorta = fechaCorta;

  ngAfterViewInit(): void {
    this.botonImprimir()?.nativeElement.focus();
  }

  /** `vista` (T-A2, 24-nov): la misma libranza en una vista previa, con «Imprimir» y «Descargar» adentro. */
  async libranza(salida: 'imprimir' | 'descargar' | 'vista'): Promise<void> {
    if (this.generando()) return;
    this.generando.set(true);
    this.aviso.set(null);
    const creada = this.creada();
    try {
      const respaldo = libranzaDesdeAutorizacion(this.panel(), creada, this.sede());
      const copias = this.conCopia() ? 'original-y-copia' : 'una';
      const resultado = salida === 'vista'
        ? await this.impresion.vistaPrevia(creada.id, { copias }, respaldo)
        : await this.impresion.imprimir(creada.id, { salida, copias }, respaldo);
      if (resultado.conDatosDePantalla) {
        this.aviso.set({
          tipo: 'aviso',
          texto: 'La libranza salió con los datos que había en pantalla porque el servidor no la entregó en ese momento. '
            + 'Revisa que estén bien; se puede reimprimir después desde el historial.',
        });
      }
    } catch (e) {
      this.aviso.set({
        tipo: 'critica',
        texto: 'La autorización quedó hecha, pero no se pudo generar la libranza: '
          + leerErrorApi(e, 'inténtalo otra vez o reimprímela desde el historial.').mensaje,
      });
    } finally {
      this.generando.set(false);
    }
  }
}
