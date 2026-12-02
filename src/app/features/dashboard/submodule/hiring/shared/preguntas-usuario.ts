import { DestroyRef, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AbstractControl, FormBuilder, FormGroup, Validators } from '@angular/forms';
import { Observable, firstValueFrom, of } from 'rxjs';
import { catchError, debounceTime, switchMap } from 'rxjs/operators';

import { ResolucionTarjeta } from '../service/tarjetas.service';
import { tieneValor } from './progreso.util';

/**
 * "Preguntas al usuario" de la Remisión: cómo se le paga a la persona (forma de pago y
 * cuenta o tarjeta) y si toma el seguro funerario.
 *
 * Hasta el 29-oct-2026 vivían en Contratación › Pago y Transporte. Se movieron a la
 * Remisión (pedido del 29-oct) para que sean obligatorias ANTES de los Exámenes de
 * ingreso: cuentan en el avance de la Remisión, que es el que cierra ese paso. Se
 * guardan en las MISMAS columnas del contrato (`forma_de_pago`, `numero_para_pagos`,
 * `identification_number_tarjeta`, `seguro_funerario*`), así que la ficha técnica, el
 * contrato y los demás documentos las siguen leyendo igual.
 *
 * Una clase y no un componente, como `AutoGuardado`: la Remisión necesita cargarla,
 * contarla en el avance y meterla en su guardado aunque la sección no esté pintada.
 */

/** Texto EXACTO de la forma de pago que va por el pool de tarjetas (identificación → cuenta). */
export const FORMA_DAVIVIENDA = 'Davivienda cta ahorros';

/** Las que ofrece la lista. Cualquier otro texto guardado es el que se escribió en "Otra". */
export const FORMAS_DE_PAGO = ['Daviplata', FORMA_DAVIVIENDA, 'Colpatria cta ahorros', 'Bancolombia', 'Otra'];

export interface SeguroDelCentro {
  id: number;
  nombre: string;
  valor: number;
  periodicidad: string;
}

/** Vacante de la remisión: de su finca y empresa sale el centro de costo y sus seguros. */
export interface VacanteDeLaRemision {
  id: number | string;
  finca?: string | null;
  empresa_usuaria_solicita?: string | null;
}

/** Lo que se consulta fuera. En la pantalla son los servicios reales; en las pruebas, dobles. */
export interface FuentesPreguntasUsuario {
  /** Cruce vacante → maestro de centros de costo (`FarmsService.resolverPorVacante`). */
  resolverCentro(finca: string, empresa: string): Observable<any>;
  /** Seguros funerarios del centro (`ParametrizacionVacantesService.segurosDeCentro`). */
  segurosDeCentro(centroId: number): Observable<any[]>;
  /** Veredicto del pool de tarjetas (`TarjetasService.resolverAsignacion`). */
  resolverTarjeta(identificacion: string, documento: string | null): Observable<ResolucionTarjeta>;
  /** Cédula de la persona que se remite: la tarjeta que ya es suya no cuenta como ocupada. */
  documento(): string | null;
}

/** Lo guardado en el contrato que importa para decidir si hay que volver a escribir el seguro. */
interface SeguroGuardado {
  id: number | null;
  valor: number | null;
  /** Vacante con la que se guardó: el importe es del centro de ESA vacante. */
  vacante: number | null;
}

const ERRORES_TARJETA = ['identificacionNoExiste', 'tarjetaAsignada', 'variasTarjetas', 'poolNoDisponible'];

export class PreguntasUsuario {
  readonly form: FormGroup;

  /** Último veredicto del servidor para la identificación escrita (Davivienda). */
  readonly resolucionTarjeta = signal<ResolucionTarjeta | null>(null);
  readonly verificandoTarjeta = signal(false);

  /**
   * Seguros que aplican al centro de costo de la vacante, ya filtrados por `asignada`.
   *
   * `db_admin` los parametriza por centro: casi todos tienen uno y unos pocos dos, con
   * importes muy distintos (ordinario $4.750 · especial $13.169). Con uno se resuelve
   * solo; con dos lo decide quien remite, porque es plata que se le descuenta a la persona.
   */
  readonly segurosDelCentro = signal<SeguroDelCentro[]>([]);

  /** Vacante cuyos seguros ya se resolvieron. Distinta de la actual = todavía no se sabe. */
  private readonly segurosDeVacante = signal<number | null>(null);

  private vacanteActual: number | null = null;
  /** Hay una consulta de seguros en vuelo para `vacanteActual`. */
  private cargandoSeguros = false;
  private guardado: SeguroGuardado = { id: null, valor: null, vacante: null };
  private contratado = false;
  /** Para descartar la respuesta de una vacante que ya no es la elegida. */
  private pedidoSeguros = 0;

  constructor(
    fb: FormBuilder,
    private readonly fuentes: FuentesPreguntasUsuario,
    destroyRef: DestroyRef,
  ) {
    this.form = fb.group({
      formaPago: ['', Validators.required],
      otraFormaPago: [''],
      numeroIdentificacion: [''],
      numeroPagos: [''],
      // `null` y no `false`: es obligatoria y un NO puesto de antemano la daría por respondida.
      seguroFunerario: [null as boolean | null, Validators.required],
      // Cuál de los seguros del centro. Obligatorio SOLO con el seguro en SI y más de uno.
      seguroFunerarioId: [null as number | null],
    });

    this.form.get('formaPago')!.valueChanges
      .pipe(takeUntilDestroyed(destroyRef))
      .subscribe(() => {
        this.aplicarReglasDePago();
        // Una identificación ya escrita se comprueba al pasar a Davivienda.
        const idCtrl = this.form.get('numeroIdentificacion')!;
        if (this.esDavivienda() && String(idCtrl.value ?? '').trim()) idCtrl.updateValueAndValidity();
      });
    this.form.get('seguroFunerario')!.valueChanges
      .pipe(takeUntilDestroyed(destroyRef))
      .subscribe(() => this.sincronizarSeguro());

    // Davivienda: cada identificación se comprueba CONTRA EL SERVIDOR. Que la tarjeta
    // exista lo sabe el maestro, pero que esté libre depende de los contratos de todos
    // los demás, y eso solo lo sabe ms-hr. Sin `distinctUntilChanged`: la misma
    // identificación escrita para otra persona también hay que comprobarla.
    this.form.get('numeroIdentificacion')!.valueChanges.pipe(
      debounceTime(400),
      switchMap((valor) => {
        if (!this.esDavivienda()) return of(null);
        const id = String(valor ?? '').trim();
        if (!id) {
          this.resolucionTarjeta.set(null);
          this.aplicarResolucion(null);
          return of(null);
        }
        this.verificandoTarjeta.set(true);
        return this.fuentes.resolverTarjeta(id, this.fuentes.documento()).pipe(
          catchError(() => of({
            estado: 'POOL_NO_DISPONIBLE',
            identificacion: id, numero_cuenta: null, cuentas_disponibles: [], ocupadas: [],
            mensaje: 'No se pudo comprobar la identificación. Inténtalo de nuevo.',
            valido: false,
          } as ResolucionTarjeta)),
        );
      }),
      takeUntilDestroyed(destroyRef),
    ).subscribe((r) => {
      this.verificandoTarjeta.set(false);
      if (!r) return;
      this.resolucionTarjeta.set(r);
      this.aplicarResolucion(r);
    });

    this.aplicarReglasDePago();
  }

  // ───────── Cargar ─────────

  /**
   * Pinta lo guardado en el contrato. Solo al abrir a otra persona (o un proceso nuevo):
   * en las recargas tras guardar no se toca lo que se esté escribiendo, ver `actualizarGuardado`.
   */
  cargar(contrato: any, opts: { vacante: number | null; contratado: boolean }): void {
    const forma = String(contrato?.forma_de_pago ?? '').trim();
    const libre = !!forma && !FORMAS_DE_PAGO.includes(forma);
    this.form.reset({
      formaPago: libre ? 'Otra' : forma,
      otraFormaPago: libre ? forma : '',
      numeroIdentificacion: contrato?.identification_number_tarjeta ?? '',
      numeroPagos: contrato?.numero_para_pagos ?? '',
      seguroFunerario: typeof contrato?.seguro_funerario === 'boolean' ? contrato.seguro_funerario : null,
      seguroFunerarioId: contrato?.seguro_funerario_id != null ? Number(contrato.seguro_funerario_id) : null,
    }, { emitEvent: false });
    this.resolucionTarjeta.set(null);
    this.verificandoTarjeta.set(false);
    this.aplicarReglasDePago();
    this.actualizarGuardado(contrato, opts);
    // Los seguros a la vista son de la vacante de la persona anterior: con ellos,
    // `sincronizarSeguro` cambiaría el seguro elegido por uno de otro centro.
    if (opts.vacante !== this.vacanteActual) this.usarVacante(null);
    this.sincronizarSeguro();
    // Misma vacante que la persona anterior: sus seguros ya están y no se van a recargar.
    if (this.segurosListos()) this.guardarSeguroSiCambio();
  }

  /** Lo que dice el servidor del seguro, tras cualquier recarga. No toca el formulario. */
  actualizarGuardado(contrato: any, opts: { vacante: number | null; contratado: boolean }): void {
    const num = (x: unknown) => (x === null || x === undefined || x === '' ? null : Number(x));
    this.guardado = {
      id: num(contrato?.seguro_funerario_id),
      valor: num(contrato?.seguro_funerario_valor),
      vacante: opts.vacante,
    };
    this.contratado = opts.contratado;
  }

  /**
   * La vacante elegida en la Remisión. Los seguros son del CENTRO DE COSTO, que sale de
   * cruzar su finca y empresa con el maestro, igual que lo propone Contratación.
   */
  usarVacante(v: VacanteDeLaRemision | null): void {
    const id = v?.id != null && Number.isFinite(Number(v.id)) ? Number(v.id) : null;
    // La misma vacante (la lista se refresca con objetos nuevos): solo se reintenta si
    // la consulta anterior falló.
    if (id === this.vacanteActual && (id == null || this.segurosListos() || this.cargandoSeguros)) return;
    this.vacanteActual = id;
    const pedido = ++this.pedidoSeguros;
    this.segurosDelCentro.set([]);
    this.segurosDeVacante.set(null);
    this.cargandoSeguros = id != null;
    this.sincronizarSeguro();
    if (id == null) return;
    void this.cargarSeguros(v!, id, pedido);
  }

  private async cargarSeguros(v: VacanteDeLaRemision, id: number, pedido: number): Promise<void> {
    try {
      const finca = String(v.finca ?? '').trim();
      const empresa = String(v.empresa_usuaria_solicita ?? '').trim();
      const cruce: any = finca || empresa
        ? await firstValueFrom(this.fuentes.resolverCentro(finca, empresa))
        : null;
      // Con varias filas (una finca con varios subcentros) todas comparten centro.
      const centro = Array.isArray(cruce?.opciones) ? Number(cruce.opciones[0]?.id) : NaN;
      const filas = Number.isFinite(centro) && centro > 0
        ? await firstValueFrom(this.fuentes.segurosDeCentro(centro))
        : [];
      if (pedido !== this.pedidoSeguros) return;   // ya se eligió otra vacante
      // El endpoint devuelve TODOS los activos marcando cuáles tiene el centro.
      this.segurosDelCentro.set((filas || [])
        .filter((f: any) => f?.asignada === true)
        .map((f: any) => ({
          id: Number(f.seguro_funerario_id),
          nombre: String(f.nombre ?? ''),
          valor: Number(f.valor ?? 0),
          periodicidad: String(f.periodicidad ?? ''),
        })));
      this.segurosDeVacante.set(id);
      this.sincronizarSeguro();
      this.guardarSeguroSiCambio();
    } catch (e) {
      // Sin respuesta no se sabe qué seguros tiene el centro: el importe no se manda
      // (ver `detalleContrato`) en vez de mandar uno que podría ser de otro centro.
      console.warn('[preguntas al usuario] no se pudieron cargar los seguros del centro', e);
    } finally {
      if (pedido === this.pedidoSeguros) this.cargandoSeguros = false;
    }
  }

  // ───────── Forma de pago ─────────

  esDavivienda(): boolean {
    return this.form.get('formaPago')?.value === FORMA_DAVIVIENDA;
  }

  /** Rótulo del número según la forma de pago (el mismo que tenía Contratación). */
  etiquetaNumero(): string {
    const forma = this.form.get('formaPago')?.value;
    return forma === 'Daviplata' || forma === FORMA_DAVIVIENDA ? 'Número de cuenta' : 'Número de tarjeta';
  }

  /**
   * Obligatorios según la forma de pago. El número es texto libre (hay bancos que no
   * usan 16-18 dígitos); en Davivienda no se teclea: lo rellena la tarjeta.
   */
  private aplicarReglasDePago(): void {
    const forma = this.form.get('formaPago')!.value;
    const reglas: Array<[string, boolean]> = [
      ['otraFormaPago', forma === 'Otra'],
      ['numeroIdentificacion', forma === FORMA_DAVIVIENDA],
      ['numeroPagos', !!forma],
    ];
    for (const [nombre, exige] of reglas) {
      const c = this.form.get(nombre)!;
      c.setValidators(exige ? [Validators.required] : []);
      c.updateValueAndValidity({ emitEvent: false });
    }
  }

  /** Pasa el veredicto del servidor al formulario: error en la identificación o cuenta rellena. */
  private aplicarResolucion(r: ResolucionTarjeta | null): void {
    const idCtrl = this.form.get('numeroIdentificacion')!;
    const numCtrl = this.form.get('numeroPagos')!;
    for (const e of ERRORES_TARJETA) quitarError(idCtrl, e);
    if (!r) return;
    switch (r.estado) {
      case 'NO_EXISTE':
        ponerError(idCtrl, 'identificacionNoExiste');
        numCtrl.setValue('');
        break;
      case 'ASIGNADA_A_OTRO':
        ponerError(idCtrl, 'tarjetaAsignada');
        numCtrl.setValue('');
        break;
      case 'POOL_NO_DISPONIBLE':
        ponerError(idCtrl, 'poolNoDisponible');
        break;
      case 'VARIAS_DISPONIBLES':
        // No es un dato malo: hay que elegir cuál de las tarjetas físicas es.
        ponerError(idCtrl, 'variasTarjetas');
        numCtrl.setValue('');
        break;
      default:
        numCtrl.setValue(r.numero_cuenta ?? '');
    }
  }

  /** La identificación tiene varias tarjetas libres y se elige una. */
  elegirCuentaTarjeta(cuenta: string): void {
    // Antes del valor: el guardado automático solo escucha formularios tocados.
    this.form.markAsDirty();
    quitarError(this.form.get('numeroIdentificacion')!, 'variasTarjetas');
    this.form.get('numeroPagos')!.setValue(cuenta);
  }

  /**
   * Motivo por el que la tarjeta NO se puede guardar, o null. Se mira el veredicto del
   * servidor y no el control, para que valga igual en el guardado automático.
   */
  errorAsignacionTarjeta(): string | null {
    if (!this.esDavivienda()) return null;
    const id = String(this.form.get('numeroIdentificacion')?.value ?? '').trim();
    if (!id) return null;                       // vacío lo gobierna el `required`
    const r = this.resolucionTarjeta();
    if (!r || r.identificacion !== id) return null;
    if (r.estado === 'VARIAS_DISPONIBLES') {
      const cuenta = String(this.form.get('numeroPagos')?.value ?? '').trim();
      return cuenta && r.cuentas_disponibles.includes(cuenta) ? null : r.mensaje;
    }
    return r.valido ? null : r.mensaje;
  }

  mensajeTarjeta(): string {
    return this.resolucionTarjeta()?.mensaje ?? '';
  }

  // ───────── Seguro funerario ─────────

  /** Los seguros que se ven son los de la vacante elegida (y no los de la anterior). */
  segurosListos(): boolean {
    return this.vacanteActual != null && this.segurosDeVacante() === this.vacanteActual;
  }

  get mostrarValorSeguro(): boolean {
    return this.form.get('seguroFunerario')?.value === true;
  }

  get seguroRequiereEleccion(): boolean {
    return this.segurosDelCentro().length > 1;
  }

  /** El seguro elegido (o el único que hay). `null` si aún no se resolvió. */
  get seguroSeleccionado(): SeguroDelCentro | null {
    const lista = this.segurosDelCentro();
    if (!lista.length) return null;
    if (lista.length === 1) return lista[0];
    const id = this.form.get('seguroFunerarioId')?.value;
    return lista.find(s => s.id === id) ?? null;
  }

  /**
   * Importe a mostrar y guardar: el del catálogo del centro. Si el centro no tiene uno
   * resuelto, el que ya trae el contrato, solo si es de esta misma vacante (el de otra
   * sería el de otro centro de costo).
   */
  get valorSeguro(): number | null {
    const sel = this.seguroSeleccionado;
    if (sel) return sel.valor;
    return this.guardado.vacante === this.vacanteActual ? this.guardado.valor : null;
  }

  /**
   * Deja `seguroFunerarioId` coherente con los seguros del centro: con uno se fija solo;
   * con varios se respeta el elegido salvo que este centro no lo tenga (cambio de finca).
   */
  private sincronizarSeguro(): void {
    const ctrl = this.form.get('seguroFunerarioId')!;
    const lista = this.segurosDelCentro();
    if (lista.length === 1) {
      ctrl.setValue(lista[0].id, { emitEvent: false });
    } else if (lista.length > 1 && ctrl.value != null && !lista.some(s => s.id === ctrl.value)) {
      ctrl.setValue(null, { emitEvent: false });
    }
    // Un obligatorio que no se ve —seguro en NO, o un único seguro— no puede exigirse.
    const exige = this.mostrarValorSeguro && this.seguroRequiereEleccion;
    ctrl.setValidators(exige ? [Validators.required] : []);
    ctrl.updateValueAndValidity({ emitEvent: false });
  }

  /**
   * El centro de la vacante ya respondió y el seguro del contrato no es el que toca
   * (al cambiar de vacante ms-hr suelta el importe del contrato sin firmar, o el
   * catálogo cambió antes de firmar): se marca para que el guardado automático lo
   * escriba. Un contrato firmado no se toca: su importe es el que se firmó.
   */
  private guardarSeguroSiCambio(): void {
    if (this.contratado) return;
    const si = this.form.get('seguroFunerario')?.value;
    if (si !== true && si !== false) return;
    const mismaVacante = this.guardado.vacante === this.vacanteActual;
    const idGuardado = mismaVacante ? this.guardado.id : null;
    const valorGuardado = mismaVacante ? this.guardado.valor : null;
    const id = si ? (this.seguroSeleccionado?.id ?? null) : null;
    const valor = si ? this.valorSeguro : null;
    if (id === idGuardado && valor === valorGuardado) return;
    if (si && id == null && valor == null) return;   // falta elegir: lo guarda la elección
    this.form.markAsDirty();
    this.form.updateValueAndValidity();
  }

  // ───────── Guardar y contar ─────────

  /**
   * Lo que va en `contrato_detalle` del guardado de la Remisión, o null si no hay nada
   * respondido (sin esto, remitir crearía una fila de contrato vacía).
   *
   * - Sin forma de pago no van los datos de pago; con ella van siempre los tres, también
   *   vacíos, para que borrar un número quede guardado.
   * - Una tarjeta que el servidor rechaza no viaja: ms-hr rechazaría la remisión entera.
   *   La Remisión lo avisa (ver `errorAsignacionTarjeta`).
   * - Con el seguro en NO van id e importe en null: dejar el de un SI anterior sería
   *   seguir descontando algo que ya no aplica. Con SI, el importe solo cuando se
   *   conocen los seguros de ESTA vacante.
   */
  detalleContrato(): Record<string, unknown> | null {
    const v = this.form.getRawValue();
    const d: Record<string, unknown> = {};

    const forma = String(v.formaPago ?? '').trim();
    if (forma && !this.errorAsignacionTarjeta()) {
      const otra = String(v.otraFormaPago ?? '').trim();
      d['forma_de_pago'] = forma === 'Otra' && otra ? otra : forma;
      d['numero_para_pagos'] = String(v.numeroPagos ?? '').trim();
      d['identification_number_tarjeta'] = String(v.numeroIdentificacion ?? '').trim();
    }

    if (v.seguroFunerario === true || v.seguroFunerario === false) {
      d['seguro_funerario'] = v.seguroFunerario;
      if (!v.seguroFunerario) {
        d['seguro_funerario_id'] = null;
        d['seguro_funerario_valor'] = null;
      } else if (this.segurosListos()) {
        d['seguro_funerario_id'] = this.seguroSeleccionado?.id ?? null;
        d['seguro_funerario_valor'] = this.valorSeguro;
      }
    }

    return Object.keys(d).length ? d : null;
  }

  /**
   * Casillas para el avance de la Remisión, que es el que abre los Exámenes de ingreso.
   * Siempre las tres preguntas (forma de pago, número, seguro) más las que abren sus
   * respuestas: el texto de "Otra" y cuál seguro, si el centro tiene varios.
   */
  casillas(): boolean[] {
    const v = this.form.getRawValue();
    const lleno = (x: unknown) => tieneValor(x);
    const forma = String(v.formaPago ?? '').trim();
    const numero = this.esDavivienda()
      ? lleno(v.numeroIdentificacion) && lleno(v.numeroPagos) && !this.errorAsignacionTarjeta()
      : lleno(v.numeroPagos);
    const casillas = [lleno(forma), !!forma && numero, v.seguroFunerario === true || v.seguroFunerario === false];
    if (forma === 'Otra') casillas.push(lleno(v.otraFormaPago));
    if (v.seguroFunerario === true && this.seguroRequiereEleccion) casillas.push(v.seguroFunerarioId != null);
    return casillas;
  }

  /** Respuestas que faltan, con su nombre en pantalla. */
  faltantes(): string[] {
    const v = this.form.getRawValue();
    const faltan: string[] = [];
    const forma = String(v.formaPago ?? '').trim();
    if (!forma) faltan.push('Forma de pago');
    else if (forma === 'Otra' && !tieneValor(v.otraFormaPago)) faltan.push('Otra forma de pago');
    if (forma && !this.casillas()[1]) faltan.push(this.etiquetaNumero());
    if (v.seguroFunerario !== true && v.seguroFunerario !== false) faltan.push('Seguro funerario');
    else if (v.seguroFunerario && this.seguroRequiereEleccion && v.seguroFunerarioId == null) {
      faltan.push('Valor del seguro funerario');
    }
    return faltan;
  }
}

/** Errores propios sin borrar los de los `Validators` (required). */
function ponerError(ctrl: AbstractControl, clave: string): void {
  ctrl.setErrors({ ...(ctrl.errors || {}), [clave]: true });
}

function quitarError(ctrl: AbstractControl, clave: string): void {
  if (!ctrl.errors?.[clave]) return;
  const { [clave]: _, ...resto } = ctrl.errors;
  ctrl.setErrors(Object.keys(resto).length ? resto : null);
}
