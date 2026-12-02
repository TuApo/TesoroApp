import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';

import {
  CompararTopeCon, ParametrosProductoEspecial, ProductosEspecialesApi, servidorConCondicionesDinamicas,
} from '../../servicios/productos-especiales-api';
import { ErrorApi, leerErrorApi } from '../../../autorizaciones/utiles/errores';
import { LetreroModoPrueba } from '../../../modo-prueba/letrero-modo-prueba';
import {
  BorradorCondiciones, ClaveCondicion, ClaveNumero, ClaveSiNo, borradorDesde, cambiosDelBorrador, clavesEditables,
  conAcordadas, leerBorrador, parametrosDelBorrador, pesosCortos, resumenCondiciones,
} from './condiciones-especiales';

export interface DatosCondicionesEspeciales {
  /** Los parámetros vigentes (como llegaron del servidor). */
  parametros: ParametrosProductoEspecial;
}

interface CampoNumero {
  tipo: 'numero';
  clave: ClaveNumero;
  etiqueta: string;
  /** «$» delante (dinero) o la unidad detrás (cuotas, meses, días). */
  dinero?: boolean;
  unidad?: string;
  ayuda: string;
}

interface CampoSiNo {
  tipo: 'si_no';
  clave: ClaveSiNo;
  etiqueta: string;
  ayuda: string;
}

interface CampoComparar {
  tipo: 'comparar';
  clave: 'comparar_con';
  etiqueta: string;
  ayuda: string;
}

type Campo = CampoNumero | CampoSiNo | CampoComparar;

interface Grupo {
  id: string;
  titulo: string;
  icono: string;
  campos: Campo[];
}

const GRUPOS: Grupo[] = [
  {
    id: 'tope', titulo: 'Tope y redondeo', icono: 'straighten',
    campos: [
      { tipo: 'numero', clave: 'tope_general', etiqueta: 'Tope general', dinero: true,
        ayuda: 'El tope para todo el mundo (800.000).' },
      { tipo: 'comparar', clave: 'comparar_con', etiqueta: '«Supera el tope» se mira contra',
        ayuda: 'Lo normal: el tope de la persona según su condición.' },
    ],
  },
  {
    id: 'supera', titulo: 'Productos que superan el tope', icono: 'trending_up',
    campos: [
      { tipo: 'numero', clave: 'tope', etiqueta: 'Tope especial', dinero: true,
        ayuda: 'El cupo de ese bono es el precio redondeado, sin pasar de aquí.' },
      { tipo: 'numero', clave: 'meses_minimos', etiqueta: 'Antigüedad: más de', unidad: 'meses',
        ayuda: 'Con 3: debe llevar MÁS de 3 meses. En 0 se usan los días mínimos.' },
      { tipo: 'numero', clave: 'dias_minimos', etiqueta: 'Días mínimos trabajados', unidad: 'días',
        ayuda: 'Solo cuenta con la antigüedad en meses en 0.' },
      { tipo: 'numero', clave: 'cuotas_maximas', etiqueta: 'Cuotas máximas', unidad: 'cuotas',
        ayuda: 'Quincenales: 12 cuotas = 6 meses.' },
      { tipo: 'si_no', clave: 'deuda_cero', etiqueta: 'Deuda en cero',
        ayuda: 'Sin deuda ni pendientes por ejecutar para llevarlo.' },
      { tipo: 'si_no', clave: 'observacion_supera', etiqueta: 'Observación obligatoria',
        ayuda: 'Quién lo autorizó y por qué.' },
      { tipo: 'si_no', clave: 'solo_uno_supera', etiqueta: 'Solo ese producto',
        ayuda: 'Uno por compra y nada más con él.' },
    ],
  },
  {
    id: 'dentro', titulo: 'Productos dentro del tope', icono: 'shopping_basket',
    campos: [
      { tipo: 'si_no', clave: 'carrito', etiqueta: 'Varios productos en un bono',
        ayuda: 'Mientras el total no pase el cupo de la persona.' },
      { tipo: 'numero', clave: 'dentro_cuotas_sin_observacion', etiqueta: 'Cuotas sin observación', unidad: 'cuotas',
        ayuda: 'Hasta aquí no se pide observación (como el mercado: 2).' },
      { tipo: 'numero', clave: 'dentro_cuotas_maximas', etiqueta: 'Cuotas máximas', unidad: 'cuotas',
        ayuda: 'Por encima de las de sin observación, con observación (6).' },
    ],
  },
];

/** Con un servidor viejo, los tres campos de siempre con sus textos de siempre. */
const AYUDA_VIEJA: Partial<Record<ClaveCondicion, string>> = {
  tope: 'Ningún producto especial pasa de este valor, aunque cueste más.',
  dias_minimos: 'Antes de estos días el producto se autoriza con el cupo normal de su tramo.',
};

/**
 * Ventana «Editar condiciones» de los productos especiales (R4-T4, reunión 27-nov: «que quede fácil y claro»).
 *
 * Todos los parámetros con su unidad y una línea de ayuda, interruptores para los sí/no y el selector
 * PERSONA/GENERAL. Guardar envía SOLO lo que cambió (el servidor acepta cualquier subconjunto) y, si el servidor
 * responde 400, su mensaje se queda aquí. Con un servidor viejo solo se ven (y se guardan) cuotas, tope y días.
 *
 * Al cerrar devuelve los parámetros vigentes si se guardó algo, o `null`.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-pe-condiciones-dialogo',
  standalone: true,
  imports: [MatDialogModule, MatIconModule, LetreroModoPrueba],
  templateUrl: './condiciones-especiales-dialogo.html',
  styleUrls: [
    '../../../../treasury/styles/tesoreria-comun.css',
    '../../../compartido/estilos/estructura.css',
    './condiciones-especiales-dialogo.css',
  ],
})
export class CondicionesEspecialesDialogo {

  private readonly api = inject(ProductosEspecialesApi);
  private readonly ref = inject<MatDialogRef<CondicionesEspecialesDialogo, ParametrosProductoEspecial | null>>(MatDialogRef);
  readonly datos = inject<DatosCondicionesEspeciales>(MAT_DIALOG_DATA);

  /** El servidor ya trae las condiciones de R4-T4. */
  readonly servidorNuevo = servidorConCondicionesDinamicas(this.datos.parametros);
  private readonly inicial = borradorDesde(this.datos.parametros);

  readonly borrador = signal<BorradorCondiciones>({ ...this.inicial });
  readonly guardando = signal(false);
  readonly error = signal<ErrorApi | null>(null);

  readonly claves = computed(() => clavesEditables(this.borrador(), this.servidorNuevo));
  readonly lectura = computed(() => leerBorrador(this.borrador(), this.claves()));
  readonly cambios = computed(() => cambiosDelBorrador(this.inicial, this.borrador(), this.claves()));
  readonly cuantosCambios = computed(() => Object.keys(this.cambios()).length);

  /** Los grupos con solo los campos que se pueden cambiar en este servidor. */
  readonly grupos = computed(() => {
    const claves = new Set(this.claves());
    return GRUPOS
      .map(g => ({
        ...g,
        titulo: this.servidorNuevo ? g.titulo : 'Condiciones de los productos especiales',
        campos: g.campos.filter(c => claves.has(c.clave)),
      }))
      .filter(g => g.campos.length > 0);
  });

  /** El redondeo lo fija el motor (10.000): se muestra, no se edita ni se envía. */
  readonly redondeoFijo = `Redondeo: hacia arriba al múltiplo de ${pesosCortos(conAcordadas(this.datos.parametros).multiplo_cupo)} (fijo)`;

  /** «Así queda»: las dos frases con lo que hay escrito. */
  readonly vistaPrevia = computed(() =>
    this.servidorNuevo ? resumenCondiciones(parametrosDelBorrador(this.datos.parametros, this.borrador())) : null);

  ayuda(c: Campo): string {
    return (!this.servidorNuevo && AYUDA_VIEJA[c.clave]) || c.ayuda;
  }

  comoNumero(c: Campo): CampoNumero | null {
    return c.tipo === 'numero' ? c : null;
  }

  comoSiNo(c: Campo): CampoSiNo | null {
    return c.tipo === 'si_no' ? c : null;
  }

  texto(clave: ClaveNumero): string {
    return this.borrador()[clave];
  }

  siNo(clave: ClaveSiNo): boolean {
    return this.borrador()[clave];
  }

  /** El error se ve en cuanto se escribe (con Guardar apagado, si no, no habría cómo verlo). */
  errorDe(clave: ClaveCondicion): string | null {
    return this.lectura().errores[clave] ?? null;
  }

  cambio(clave: ClaveCondicion): boolean {
    return clave in this.cambios();
  }

  escribir(clave: ClaveNumero, valor: string): void {
    this.poner({ [clave]: valor } as Partial<BorradorCondiciones>);
  }

  alternar(clave: ClaveSiNo): void {
    this.poner({ [clave]: !this.borrador()[clave] } as Partial<BorradorCondiciones>);
  }

  elegirComparar(v: CompararTopeCon): void {
    this.poner({ comparar_con: v });
  }

  private poner(parcial: Partial<BorradorCondiciones>): void {
    if (this.guardando()) return;
    this.borrador.set({ ...this.borrador(), ...parcial });
    this.error.set(null);
  }

  /** Deja todo como llegó del servidor. */
  deshacer(): void {
    if (this.guardando()) return;
    this.borrador.set({ ...this.inicial });
    this.error.set(null);
  }

  guardar(evento?: Event): void {
    evento?.preventDefault();
    if (this.guardando()) return;
    if (!this.lectura().valido || this.cuantosCambios() === 0) return;
    const cambios = this.cambios();
    this.guardando.set(true);
    this.ref.disableClose = true;
    this.error.set(null);
    this.api.guardarParametros(cambios).subscribe({
      next: vigentes => {
        this.guardando.set(false);
        this.ref.disableClose = false;
        this.ref.close(vigentes && typeof vigentes === 'object' ? vigentes : { ...this.datos.parametros, ...cambios });
      },
      error: (e: unknown) => {
        this.guardando.set(false);
        this.ref.disableClose = false;
        this.error.set(leerErrorApi(e, 'No se pudieron guardar las condiciones. Inténtalo de nuevo.'));
      },
    });
  }

  cancelar(): void {
    if (this.guardando()) return;
    this.ref.close(null);
  }
}
