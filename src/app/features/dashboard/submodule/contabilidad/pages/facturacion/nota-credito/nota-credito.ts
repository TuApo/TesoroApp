import {
  ChangeDetectionStrategy, Component, ElementRef, HostListener, afterNextRender, computed, effect, inject, input, output, signal, untracked,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

import { FincoreApi } from '../../../core/fincore-api.service';
import { cifra, leerMonto, pesos } from '../../../core/formato';
import { mensajeError } from '../../comprobantes/comprobante-util';
import { CONCEPTOS_NC, DocFe, LineaFe, num, r0, r2 } from '../fe-comun';

interface LineaNc {
  orig: LineaFe;
  sel: boolean;
  cantidad: number | null;
  cantidadTxt: string;
  precio: number | null;
  precioTxt: string;
}

/**
 * Nota crédito referenciada [FE-18]: anula la factura completa (el servidor copia sus líneas) o
 * corrige por líneas (cantidad y/o valor unitario a acreditar). La nota se emite en el acto y,
 * si la acepta el canal, se contabiliza; si cubre el total, la factura queda «Anulado con NC».
 */
@Component({
  selector: 'app-fin-fe-nota-credito',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule],
  templateUrl: './nota-credito.html',
  styleUrls: ['../../../styles/fin-comun.css', './nota-credito.css'],
})
export class NotaCreditoDialogo {
  private api = inject(FincoreApi);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly doc = input.required<DocFe>();
  readonly cerrar = output<void>();
  readonly emitida = output<DocFe>();

  readonly conceptos = CONCEPTOS_NC;
  readonly pesos = pesos;
  readonly cifra = cifra;

  readonly concepto = signal('2');
  readonly motivo = signal('');
  readonly alcance = signal<'total' | 'lineas'>('total');
  readonly lineas = signal<LineaNc[]>([]);
  readonly ocupado = signal(false);
  readonly error = signal<string | null>(null);
  readonly intento = signal(false);

  /** Notas crédito ya emitidas sobre esta factura (restan del saldo acreditable). */
  readonly previas = computed(() => r2((this.doc().notas ?? [])
    .filter(n => n.tipo === 'NOTA_CREDITO' && ['ACEPTADO_DIAN', 'CONTABILIZADO', 'ENTREGADO_CLIENTE'].includes(n.estado))
    .reduce((s, n) => s + num(n.total), 0)));
  readonly saldo = computed(() => r2(num(this.doc().total) - this.previas()));

  /** Cálculo por línea igual al del servidor: subtotal a centavos, IVA a pesos. */
  readonly calculo = computed(() => {
    if (this.alcance() === 'total') {
      const d = this.doc();
      return { subtotal: num(d.subtotal), iva: num(d.iva), total: num(d.total), lineas: d.lineas.length };
    }
    let subtotal = 0, iva = 0, n = 0;
    for (const l of this.lineas()) {
      if (!l.sel) continue;
      const c = this.subLinea(l);
      subtotal = r2(subtotal + c.sub);
      iva = r2(iva + c.iva);
      n++;
    }
    return { subtotal, iva, total: r2(subtotal + iva), lineas: n };
  });

  readonly problemas = computed<string[]>(() => {
    const out: string[] = [];
    if (!this.motivo().trim()) out.push('Escriba el motivo de la nota crédito.');
    if (this.alcance() === 'lineas') {
      const sel = this.lineas().filter(l => l.sel);
      if (!sel.length) out.push('Marque al menos una línea a acreditar.');
      for (const l of sel) {
        if (l.cantidad === null || l.cantidad <= 0) out.push(`Línea ${l.orig.linea}: la cantidad debe ser mayor que cero.`);
        else if (l.cantidad > num(l.orig.cantidad)) out.push(`Línea ${l.orig.linea}: no puede acreditar más de ${num(l.orig.cantidad)} unidades.`);
        if (l.precio === null || l.precio <= 0) out.push(`Línea ${l.orig.linea}: el valor unitario debe ser mayor que cero.`);
        else if (l.precio > num(l.orig.precio_unitario)) out.push(`Línea ${l.orig.linea}: el valor unitario no puede superar el facturado.`);
      }
    }
    if (this.calculo().total > num(this.doc().total)) out.push('La nota crédito no puede superar el valor de la factura.');
    return out;
  });
  readonly superaSaldo = computed(() => this.previas() > 0 && this.calculo().total > this.saldo());

  constructor() {
    effect(() => {
      const d = this.doc();
      untracked(() => this.lineas.set(d.lineas.map(l => ({
        orig: l, sel: true, cantidad: num(l.cantidad), cantidadTxt: String(num(l.cantidad)).replace('.', ','),
        precio: num(l.precio_unitario), precioTxt: cifra(num(l.precio_unitario)),
      }))));
    });
    afterNextRender(() => (this.host.nativeElement.querySelector('#nc-concepto') as HTMLSelectElement | null)?.focus());
  }

  @HostListener('document:keydown.escape', ['$event'])
  escape(ev: Event): void {
    ev.stopPropagation();
    if (!this.ocupado()) this.cerrar.emit();
  }

  subLinea(l: LineaNc): { sub: number; iva: number; total: number } {
    const cant = l.cantidad ?? 0, precio = l.precio ?? 0;
    const ocant = num(l.orig.cantidad);
    const desc = ocant > 0 && cant < ocant ? r2(num(l.orig.descuento) * cant / ocant) : num(l.orig.descuento);
    const sub = r2(r2(cant * precio) - desc);
    const tarifa = l.orig.tarifa;
    const iva = (l.orig.impuesto ?? '').startsWith('IVA_') && tarifa !== null ? r0(sub * num(tarifa) / 100) : 0;
    return { sub, iva, total: r2(sub + iva) };
  }

  ponerAlcance(a: 'total' | 'lineas'): void {
    this.alcance.set(a);
    if (a === 'lineas' && this.concepto() === '2') this.concepto.set('1');
    if (a === 'total') this.concepto.set('2');
  }

  marcar(i: number, sel: boolean): void {
    this.lineas.update(ls => ls.map((l, k) => (k === i ? { ...l, sel } : l)));
  }

  escribir(i: number, campo: 'cantidad' | 'precio', texto: string): void {
    const n = leerMonto(texto);
    this.lineas.update(ls => ls.map((l, k) => (k === i ? { ...l, [campo]: n, [`${campo}Txt`]: texto } : l)));
  }

  salir(i: number, campo: 'cantidad' | 'precio'): void {
    this.lineas.update(ls => ls.map((l, k) => {
      if (k !== i || l[campo] === null) return l;
      const v = l[campo] as number;
      return { ...l, [`${campo}Txt`]: campo === 'precio' ? cifra(v) : String(v).replace('.', ',') };
    }));
  }

  emitir(): void {
    this.intento.set(true);
    if (this.problemas().length || this.ocupado()) return;
    const d = this.doc();
    const lineas = this.alcance() === 'total' ? undefined : this.lineas().filter(l => l.sel).map(l => {
      const ocant = num(l.orig.cantidad), cant = l.cantidad ?? 0;
      return {
        producto_id: l.orig.producto_id, codigo: l.orig.codigo, descripcion: l.orig.descripcion, cantidad: cant, unidad: l.orig.unidad,
        precio_unitario: l.precio, descuento: ocant > 0 && cant < ocant ? r2(num(l.orig.descuento) * cant / ocant) : num(l.orig.descuento),
        impuesto: l.orig.impuesto, cuenta_ingreso: l.orig.cuenta_ingreso, cc: l.orig.cc, usuaria: l.orig.usuaria, puesto: l.orig.puesto,
      };
    });
    this.ocupado.set(true);
    this.error.set(null);
    this.api.feNotaCredito(d.id, this.concepto(), this.motivo().trim(), lineas).subscribe({
      next: nc => { this.ocupado.set(false); this.emitida.emit(nc as DocFe); },
      error: e => { this.ocupado.set(false); this.error.set(mensajeError(e, 'No se pudo emitir la nota crédito')); },
    });
  }
}
