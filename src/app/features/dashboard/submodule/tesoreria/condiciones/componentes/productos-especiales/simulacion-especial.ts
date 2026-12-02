import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

import {
  LineaSimulacionEspecial, ParametrosProductoEspecial, ProductoEspecial, ProductosEspecialesApi,
  ResultadoSimulacionEspecial, cupoDelProducto, servidorSinProductosEspeciales,
} from '../../servicios/productos-especiales-api';
import { leerErrorApi } from '../../../autorizaciones/utiles/errores';
import { conMiles } from '../../../autorizaciones/utiles/formato';
import { LetreroModoPrueba } from '../../../modo-prueba/letrero-modo-prueba';
import { conAcordadas, enteroDeTexto, pesosCortos, pesosDeTexto } from './condiciones-especiales';

/** Una línea del ejemplo, como se ve en pantalla. */
interface LineaEjemplo {
  clave: number;
  /** Del listado; `null` = precio libre. */
  id: number | null;
  nombre: string;
  precio: number | null;
  cantidad: number;
}

export const TEXTO_SIMULACION_NO_DISPONIBLE = 'La simulación se activa con la próxima actualización del servidor.';

/**
 * «Probar con un ejemplo» (R4-T4): se escribe el tope de la persona, su deuda, pendientes y antigüedad, se eligen uno
 * o varios productos del listado (o un precio libre) y el servidor dice qué pasaría: si supera el tope, el valor, las
 * cuotas permitidas, si la observación es obligatoria y si se permite (y por qué no). No guarda nada.
 *
 * Con un servidor que aún no tiene `simular` (404/405) lo dice y no se rompe.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-pe-simulacion',
  standalone: true,
  imports: [MatIconModule, LetreroModoPrueba],
  templateUrl: './simulacion-especial.html',
  styleUrls: [
    '../../../../treasury/styles/tesoreria-comun.css',
    '../../../compartido/estilos/estructura.css',
    './simulacion-especial.css',
  ],
})
export class SimulacionEspecial {

  private readonly api = inject(ProductosEspecialesApi);

  /** El listado (solo se ofrecen los activos con precio). */
  readonly productos = input<ReadonlyArray<ProductoEspecial>>([]);
  readonly parametros = input<ParametrosProductoEspecial | null>(null);

  readonly pesos = pesosCortos;
  readonly textoNoDisponible = TEXTO_SIMULACION_NO_DISPONIBLE;

  readonly ofrecidos = computed(() =>
    this.productos().filter(p => p.activo && p.valor_referencia !== null && Number(p.valor_referencia) > 0));

  /** Arranca en el tope general (lo de casi todos); se puede cambiar. */
  readonly topePersona = linkedSignal(() => conMiles(conAcordadas(this.parametros()).tope_general));
  readonly deuda = signal('0');
  readonly pendientes = signal('0');
  readonly meses = signal('4');
  readonly cuotas = signal('2');

  readonly lineas = signal<LineaEjemplo[]>([]);
  readonly elegido = signal('');
  readonly cantidad = signal('1');
  readonly nombreLibre = signal('');
  readonly precioLibre = signal('');
  readonly errorLinea = signal<string | null>(null);

  readonly simulando = signal(false);
  readonly resultado = signal<ResultadoSimulacionEspecial | null>(null);
  readonly error = signal<string | null>(null);
  /** El servidor aún no tiene la simulación. */
  readonly sinServicio = signal(false);
  private siguienteClave = 1;

  /** Lo que hay escrito, leído; `problema` = por qué no se puede simular todavía. */
  readonly lectura = computed(() => {
    const tope = pesosDeTexto(this.topePersona());
    const deuda = pesosDeTexto(this.deuda());
    const pendientes = pesosDeTexto(this.pendientes());
    const meses = enteroDeTexto(this.meses());
    const cuotasTexto = this.cuotas().trim();
    const cuotas = cuotasTexto ? enteroDeTexto(cuotasTexto) : null;
    let problema: string | null = null;
    if (tope === null) problema = 'Escribe el tope de la persona en pesos.';
    else if (deuda === null) problema = 'Escribe la deuda en pesos (0 si no debe).';
    else if (pendientes === null) problema = 'Escribe los pendientes en pesos (0 si no tiene).';
    else if (meses === null || meses > 600) problema = 'Escribe los meses de antigüedad (un número entero).';
    else if (cuotasTexto && (cuotas === null || cuotas < 1 || cuotas > 24)) problema = 'Las cuotas van de 1 a 24.';
    else if (!this.lineas().length) problema = 'Agrega al menos un producto o un precio.';
    return { tope, deuda, pendientes, meses, cuotas, problema };
  });

  redondeado(precio: number | null): number | null {
    const multiplo = conAcordadas(this.parametros()).multiplo_cupo;
    return cupoDelProducto(precio, { tope: 0, multiplo_cupo: multiplo });
  }

  escribir(campo: 'topePersona' | 'deuda' | 'pendientes' | 'meses' | 'cuotas', valor: string): void {
    this[campo].set(valor);
    this.olvidarResultado();
  }

  agregarDelListado(): void {
    const id = Number(this.elegido());
    const p = this.ofrecidos().find(x => x.id === id);
    const cantidad = enteroDeTexto(this.cantidad());
    if (!p) { this.errorLinea.set('Elige un producto del listado.'); return; }
    if (cantidad === null || cantidad < 1 || cantidad > 20) { this.errorLinea.set('La cantidad va de 1 a 20.'); return; }
    this.sumar({ id: p.id, nombre: p.nombre, precio: p.valor_referencia, cantidad });
    this.elegido.set('');
    this.cantidad.set('1');
  }

  agregarLibre(): void {
    const nombre = this.nombreLibre().trim() || 'Producto de ejemplo';
    const precio = pesosDeTexto(this.precioLibre());
    if (precio === null || precio <= 0) { this.errorLinea.set('Escribe el precio en pesos.'); return; }
    this.sumar({ id: null, nombre, precio, cantidad: 1 });
    this.nombreLibre.set('');
    this.precioLibre.set('');
  }

  private sumar(l: Omit<LineaEjemplo, 'clave'>): void {
    this.errorLinea.set(null);
    const existente = l.id !== null ? this.lineas().find(x => x.id === l.id) : undefined;
    if (existente) {
      this.lineas.set(this.lineas().map(x => (x === existente ? { ...x, cantidad: Math.min(20, x.cantidad + l.cantidad) } : x)));
    } else {
      this.lineas.set([...this.lineas(), { ...l, clave: this.siguienteClave++ }]);
    }
    this.olvidarResultado();
  }

  quitar(clave: number): void {
    this.lineas.set(this.lineas().filter(l => l.clave !== clave));
    this.olvidarResultado();
  }

  limpiar(): void {
    this.lineas.set([]);
    this.olvidarResultado();
  }

  private olvidarResultado(): void {
    this.resultado.set(null);
    this.error.set(null);
  }

  simular(evento?: Event): void {
    evento?.preventDefault();
    const l = this.lectura();
    if (this.simulando() || l.problema) return;
    const lineas: LineaSimulacionEspecial[] = this.lineas().map(x =>
      x.id !== null ? { id: x.id, cantidad: x.cantidad } : { nombre: x.nombre, precio: x.precio ?? 0, cantidad: x.cantidad });
    this.simulando.set(true);
    this.error.set(null);
    this.resultado.set(null);
    this.api.simular({
      tope_persona: l.tope!, deuda: l.deuda!, pendientes: l.pendientes!, meses: l.meses!, lineas,
      ...(l.cuotas !== null ? { cuotas: l.cuotas } : {}),
    }).subscribe({
      next: r => {
        this.simulando.set(false);
        this.sinServicio.set(false);
        this.resultado.set(r && typeof r === 'object' ? conListas(r) : null);
        if (!r || typeof r !== 'object') this.error.set('El servidor no devolvió el resultado. Inténtalo de nuevo.');
      },
      error: (e: unknown) => {
        this.simulando.set(false);
        if (servidorSinProductosEspeciales(e)) {
          this.sinServicio.set(true);
        } else {
          this.error.set(leerErrorApi(e, 'No se pudo simular el ejemplo. Inténtalo de nuevo.').mensaje);
        }
      },
    });
  }

  cuotasTexto(n: number | null | undefined): string {
    const v = Number(n ?? 0);
    return v === 1 ? '1 cuota' : `${conMiles(v)} cuotas`;
  }
}

/** Las listas pueden faltar en la respuesta: se dejan vacías para pintar sin tropiezos. */
function conListas(r: ResultadoSimulacionEspecial): ResultadoSimulacionEspecial {
  return {
    ...r,
    lineas: Array.isArray(r.lineas) ? r.lineas : [],
    motivos: Array.isArray(r.motivos) ? r.motivos : [],
    explicacion: Array.isArray(r.explicacion) ? r.explicacion : [],
  };
}
