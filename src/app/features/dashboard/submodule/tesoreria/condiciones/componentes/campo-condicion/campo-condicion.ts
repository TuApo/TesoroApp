import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

import { aNumero, conMiles, montoAlEntrar, montoAlSalir } from '../../../autorizaciones/utiles/formato';
import { MESES_CORTOS, campoCambiado, textoValor } from '../../edicion';
import type { CampoCondicion, OpcionLista, ValorCampo } from '../../servicios/condiciones-api';

let consecutivo = 0;

/**
 * Un campo de «Condiciones de topes», pintado según el tipo que manda el servidor:
 * `ENTERO`, `DINERO`, `SI_NO`, `MESES`, `TEXTO` o `LISTA_SI_NO`. Un tipo desconocido se muestra
 * como texto de solo lectura (nunca se envía algo que el servidor no describió).
 *
 * Solo emite el valor nuevo; el componente padre arma la propuesta. Si cambió, muestra el «antes».
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-campo-condicion',
  standalone: true,
  imports: [MatIconModule],
  templateUrl: './campo-condicion.html',
  styleUrl: './campo-condicion.css',
  host: { '[attr.data-codigo]': 'campo().codigo', '[class.cambiado]': 'cambiado()' },
})
export class CampoCondicionComponente {

  readonly campo = input.required<CampoCondicion>();
  /** El valor guardado (para marcar el cambio y decir «antes»). */
  readonly original = input<CampoCondicion | undefined>(undefined);
  /** La persona puede editar condiciones (lo dice el servidor con `puede_editar`). */
  readonly puedeEditar = input(false);
  /** Hay un aviso o error del servidor sobre este campo. */
  readonly aviso = input<string | null>(null);

  readonly cambio = output<ValorCampo>();

  readonly id = `cc-${++consecutivo}`;
  readonly meses = MESES_CORTOS;

  readonly editable = computed(() => this.puedeEditar() && this.campo().editable !== false && this.tipoConocido());
  readonly tipoConocido = computed(() => ['ENTERO', 'DINERO', 'SI_NO', 'MESES', 'TEXTO', 'LISTA_SI_NO'].includes(String(this.campo().tipo)));
  readonly cambiado = computed(() => !!this.original() && campoCambiado(this.original(), this.campo()));
  readonly antes = computed(() => textoValor(this.original()?.valor, String(this.campo().tipo)));
  readonly textoActual = computed(() => textoValor(this.campo().valor, String(this.campo().tipo)));

  readonly numero = computed(() => {
    const v = this.campo().valor;
    return typeof v === 'number' ? v : null;
  });

  readonly dineroTexto = computed(() => conMiles(this.numero()));

  readonly siNo = computed(() => this.campo().valor === true);

  readonly mesesMarcados = computed(() => {
    const v = this.campo().valor;
    return Array.isArray(v) ? (v as unknown[]).filter((m): m is number => typeof m === 'number') : [];
  });

  readonly opciones = computed<OpcionLista[]>(() => {
    const v = this.campo().valor;
    return Array.isArray(v) ? (v as unknown[]).filter((o): o is OpcionLista => !!o && typeof o === 'object' && 'clave' in (o as object)) : [];
  });

  readonly rango = computed(() => {
    const c = this.campo();
    const partes: string[] = [];
    if (c.min !== null && c.min !== undefined && c.max !== null && c.max !== undefined) partes.push(`de ${fmt(c, c.min)} a ${fmt(c, c.max)}`);
    else if (c.min !== null && c.min !== undefined) partes.push(`mínimo ${fmt(c, c.min)}`);
    else if (c.max !== null && c.max !== undefined) partes.push(`máximo ${fmt(c, c.max)}`);
    if (c.multiplo) partes.push(`múltiplos de $ ${conMiles(c.multiplo)}`);
    return partes.join(' · ');
  });

  // ── Edición ───────────────────────────────────────────────────────────────────────────────────

  alCambiarEntero(texto: string): void {
    const limpio = texto.trim();
    if (limpio === '') return;
    const n = Number(limpio);
    if (Number.isFinite(n)) this.cambio.emit(Math.trunc(n));
  }

  alEntrarDinero(campo: HTMLInputElement): void {
    campo.value = montoAlEntrar(campo.value);
  }

  alSalirDinero(campo: HTMLInputElement): void {
    const n = aNumero(campo.value);
    campo.value = montoAlSalir(campo.value);
    if (n !== null) this.cambio.emit(n);
    else campo.value = this.dineroTexto();
  }

  alternarSiNo(): void {
    if (this.editable()) this.cambio.emit(!this.siNo());
  }

  alternarMes(mes: number): void {
    if (!this.editable()) return;
    const actuales = this.mesesMarcados();
    const nuevos = actuales.includes(mes) ? actuales.filter(m => m !== mes) : [...actuales, mes].sort((a, b) => a - b);
    this.cambio.emit(nuevos);
  }

  alternarOpcion(clave: string): void {
    if (!this.editable()) return;
    this.cambio.emit(this.opciones().map(o => (o.clave === clave ? { ...o, cuenta: !o.cuenta } : { ...o })));
  }

  alCambiarTexto(texto: string): void {
    this.cambio.emit(texto);
  }
}

function fmt(c: CampoCondicion, v: number): string {
  return c.tipo === 'DINERO' ? `$ ${conMiles(v)}` : String(v);
}
