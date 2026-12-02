import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, effect, inject, signal, untracked,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { Subscription } from 'rxjs';

import { ErrorApi, leerErrorApi, leerErrorDeEscritura } from '../autorizaciones/utiles/errores';
import { conMiles, fechaHora, pesos } from '../autorizaciones/utiles/formato';
import { ClaveDeEnvio } from '../autorizaciones/utiles/idempotencia';
import { textoDeError } from '../compartido/utiles/errores-de-consulta';
import { CampoCondicionComponente } from './componentes/campo-condicion/campo-condicion';
import { EscaleraTopes } from './componentes/escalera/escalera';
import { SimuladorCondiciones } from './componentes/simulador/simulador';
import {
  aplicarPropuesta, cambiarCampo, cambiarEscalera, clonar, contarCambios, propuestaDe, textoValor,
} from './edicion';
import {
  BonoTope, CambioHistorial, CampoCondicion, Condiciones, CondicionesApi, PestanaCondiciones, Propuesta, Revision,
  TramoTope, Validacion, ValorCampo,
} from './servicios/condiciones-api';

export type PestanaVista = 'MERCADO' | 'PRESTAMO' | 'DEUDA' | 'ESPECIALES' | 'HISTORIAL' | 'DECISIONES';

/** Pausa entre el último cambio y la revisión en el servidor (tarda ≈1 s: evalúa a todos los activos). */
const PAUSA_REVISION_MS = 700;
const MOTIVO_MINIMO = 10;
const MOTIVO_MAXIMO = 500;

interface ResumenPestana {
  clave: string;
  titulo: string;
  errores: Validacion[];
  avisos: Validacion[];
}

/**
 * «Condiciones de topes» (REQUISITOS §F3): cuánto puede sacar cada trabajador.
 *
 * Tres pasos: 1 Ajusta las reglas · 2 Mira qué pasaría (simulador y casos) · 3 Guarda con un motivo.
 * Pestañas Mercado · Préstamo · Qué cuenta como deuda · Historial.
 *
 * Todo viene del servidor (`/v2/condiciones`): los valores, los límites, quién puede editar
 * (`puede_editar`), las validaciones, el simulador y a quién afecta. Quien no puede editar la ve en
 * modo solo lectura: ve y prueba en el simulador, pero no guarda. El servidor vuelve a comprobar el
 * permiso al guardar, así que ocultar el botón no es la barrera.
 */
import { ProductosEspecialesComponente } from './componentes/productos-especiales/productos-especiales';
import { DecisionesReunion } from './decisiones/decisiones-reunion';
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-condiciones',
  standalone: true,
  imports: [MatIconModule, EscaleraTopes, CampoCondicionComponente, SimuladorCondiciones, ProductosEspecialesComponente, DecisionesReunion],
  templateUrl: './condiciones.html',
  styleUrls: [
    '../../treasury/styles/tesoreria-comun.css',
    '../compartido/estilos/estructura.css',
    './condiciones.css',
  ],
})
export class CondicionesTopes {

  private readonly api = inject(CondicionesApi);
  private readonly ruta = inject(ActivatedRoute);
  private readonly elemento = inject(ElementRef<HTMLElement>);

  readonly pesos = pesos;
  readonly conMiles = conMiles;
  readonly fechaHora = fechaHora;
  readonly textoDeError = textoDeError;
  readonly textoValor = textoValor;
  readonly motivoMinimo = MOTIVO_MINIMO;
  readonly motivoMaximo = MOTIVO_MAXIMO;

  // ── Estado ────────────────────────────────────────────────────────────────────────────────────
  readonly original = signal<Condiciones | null>(null);
  readonly borrador = signal<PestanaCondiciones[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<ErrorApi | null>(null);

  readonly pestana = signal<PestanaVista>('MERCADO');
  readonly rolSimulador = signal('');

  readonly angosto = signal(typeof window !== 'undefined' && window.innerWidth < 600);

  @HostListener('window:resize')
  alRedimensionar(): void {
    const angosto = window.innerWidth < 600;
    if (angosto !== this.angosto()) this.angosto.set(angosto);
  }

  readonly puedeEditar = computed(() => this.original()?.puede_editar === true);

  readonly propuesta = computed(() => {
    const o = this.original();
    return o ? propuestaDe(o.pestanas, this.borrador()) : null;
  });

  readonly nCambios = computed(() => {
    const o = this.original();
    return o ? contarCambios(o.pestanas, this.borrador()) : 0;
  });

  readonly pestanaActual = computed(() => this.borrador().find(p => p.clave === this.pestana()) ?? null);
  readonly pestanaOriginal = computed(() => this.original()?.pestanas.find(p => p.clave === this.pestana()) ?? null);

  /** El simulador prueba mercado o préstamo según la pestaña (deuda e historial: mercado). */
  readonly tipoSimulador = computed(() => (this.pestana() === 'PRESTAMO' ? 'PRESTAMO' : 'MERCADO'));

  readonly pestanas = computed(() => {
    const desdeServidor = (this.original()?.pestanas ?? []).map(p => ({ clave: p.clave as PestanaVista, titulo: p.titulo }));
    // «Productos especiales» (reunión del 20-nov) es un listado propio, no un campo de las condiciones.
    // «Decisiones de la reunión» (ronda 2, 24-nov): solo para quien puede cambiar las condiciones (ADMIN, GERENCIA,
    // Heidy, Nathalia); el servidor lo vuelve a comprobar.
    const decisiones = this.puedeEditar() ? [{ clave: 'DECISIONES' as PestanaVista, titulo: 'Decisiones de la reunión' }] : [];
    return [...decisiones, ...desdeServidor, { clave: 'ESPECIALES' as PestanaVista, titulo: 'Productos especiales' },
      { clave: 'HISTORIAL' as PestanaVista, titulo: 'Historial' }];
  });

  // ── Revisión (paso 2 y «Antes de guardar») ────────────────────────────────────────────────────
  readonly revision = signal<Revision | null>(null);
  readonly revisando = signal(false);
  readonly errorRevision = signal<ErrorApi | null>(null);
  /** Huella de la propuesta que se revisó: si cambió después, la revisión ya no vale para guardar. */
  private readonly huellaRevisada = signal<string | null>(null);

  readonly revisionAlDia = computed(() =>
    !!this.revision() && this.huellaRevisada() === huella(this.propuesta()) && !this.revisando());

  readonly porPestana = computed<ResumenPestana[]>(() => {
    const validaciones = this.revision()?.validaciones ?? [];
    return (this.original()?.pestanas ?? []).map(p => ({
      clave: p.clave,
      titulo: p.titulo,
      errores: validaciones.filter(v => v.pestana === p.clave && esError(v)),
      avisos: validaciones.filter(v => v.pestana === p.clave && !esError(v)),
    }));
  });

  readonly nErrores = computed(() => this.porPestana().reduce((s, p) => s + p.errores.length, 0));

  /** Avisos del servidor sobre la escalera de la pestaña visible. */
  readonly avisosEscalera = computed(() =>
    (this.revision()?.validaciones ?? [])
      .filter(v => v.pestana === this.pestana() && String(v.campo ?? '').startsWith('escalera'))
      .map(v => v.mensaje));

  // ── Guardado (paso 3) ─────────────────────────────────────────────────────────────────────────
  readonly motivo = signal('');
  readonly guardando = signal(false);
  readonly errorGuardado = signal<ErrorApi | null>(null);
  readonly guardadoOk = signal<string | null>(null);
  private readonly claveEnvio = new ClaveDeEnvio();

  readonly motivoValido = computed(() => {
    const n = this.motivo().trim().length;
    return n >= MOTIVO_MINIMO && n <= MOTIVO_MAXIMO;
  });

  /** Por qué no se puede guardar todavía (en palabras), o `null` si se puede. */
  readonly bloqueoGuardar = computed<string | null>(() => {
    if (!this.puedeEditar()) return 'Modo solo lectura: pídele a gerencia el permiso de edición.';
    if (!this.propuesta()) return 'Todavía no has cambiado nada.';
    if (this.revisando() || !this.revisionAlDia()) return 'Revisando los cambios…';
    if (this.errorRevision()) return 'No se pudieron revisar los cambios: reinténtalo antes de guardar.';
    if (this.nErrores() > 0) return this.nErrores() === 1 ? 'Corrige el error marcado antes de guardar.' : `Corrige los ${this.nErrores()} errores marcados antes de guardar.`;
    if (!this.motivoValido()) return `Escribe el motivo del cambio (mínimo ${MOTIVO_MINIMO} caracteres).`;
    return null;
  });

  readonly puedeGuardar = computed(() => !this.bloqueoGuardar() && !this.guardando());

  /** Paso en el que está la persona. */
  readonly paso = computed(() => (!this.propuesta() ? 1 : this.motivo().trim() ? 3 : 2));

  // ── Historial ─────────────────────────────────────────────────────────────────────────────────
  readonly historial = signal<CambioHistorial[]>([]);
  readonly historialTotal = signal(0);
  readonly historialPagina = signal(0);
  readonly cargandoHistorial = signal(false);
  readonly errorHistorial = signal<ErrorApi | null>(null);
  readonly abiertos = signal<string[]>([]);

  private consultaRevision: Subscription | null = null;
  private temporizadorRevision: ReturnType<typeof setTimeout> | null = null;
  private turnoRevision = 0;

  constructor() {
    const pedida = String(this.ruta.snapshot.queryParamMap.get('pestana') ?? '').toUpperCase();
    if (['MERCADO', 'PRESTAMO', 'DEUDA', 'ESPECIALES', 'HISTORIAL', 'DECISIONES'].includes(pedida)) this.pestana.set(pedida as PestanaVista);

    this.cargar();

    // Cada cambio en pantalla (y al cargar) se revisa en el servidor, con una pausa para no
    // preguntar en cada tecla.
    effect(() => {
      const propuesta = this.propuesta();
      const version = this.original()?.version;
      if (!version) return;
      untracked(() => this.programarRevision(version, propuesta));
    });

    effect(() => {
      if (this.pestana() === 'HISTORIAL') untracked(() => { if (!this.historial().length) this.cargarHistorial(0); });
    });

    inject(DestroyRef).onDestroy(() => {
      this.consultaRevision?.unsubscribe();
      if (this.temporizadorRevision) clearTimeout(this.temporizadorRevision);
    });
  }

  // ── Carga ─────────────────────────────────────────────────────────────────────────────────────

  cargar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.obtener().subscribe({
      next: c => {
        this.cargando.set(false);
        if (!c || !Array.isArray(c.pestanas)) {
          this.error.set(leerErrorApi(null, 'El servidor respondió sin las condiciones. Inténtalo de nuevo.'));
          return;
        }
        this.ponerCondiciones(c);
      },
      error: (e: unknown) => {
        this.cargando.set(false);
        this.error.set(leerErrorApi(e, 'No se pudieron cargar las condiciones. Inténtalo de nuevo.'));
      },
    });
  }

  private ponerCondiciones(c: Condiciones): void {
    this.versionEscritorioAdoptada.set(null);
    this.descartando.set(false);
    this.original.set(c);
    this.borrador.set(clonar(c.pestanas));
    this.revision.set(null);
    this.huellaRevisada.set(null);
    if (!this.pestanas().some(p => p.clave === this.pestana())) this.pestana.set('MERCADO');
  }

  // ── Edición ───────────────────────────────────────────────────────────────────────────────────

  elegirPestana(clave: PestanaVista): void {
    this.pestana.set(clave);
  }

  campoOriginal(codigo: string): CampoCondicion | undefined {
    return this.pestanaOriginal()?.campos.find(c => c.codigo === codigo);
  }

  avisoDeCampo(codigo: string): string | null {
    const v = (this.revision()?.validaciones ?? []).find(x => x.campo === codigo);
    return v ? v.mensaje : null;
  }

  cambiarCampo(codigo: string, valor: ValorCampo): void {
    if (!this.puedeEditar()) return;
    // Los códigos son únicos entre pestañas: se busca la del campo (no se asume la visible).
    const clave = this.borrador().find(p => p.campos.some(c => c.codigo === codigo))?.clave;
    if (!clave) return;
    this.limpiarResultado();
    this.borrador.update(p => cambiarCampo(p, clave, codigo, valor));
  }

  cambiarTramos(tramos: TramoTope[]): void {
    if (!this.puedeEditar()) return;
    this.limpiarResultado();
    this.borrador.update(p => cambiarEscalera(p, this.pestana(), { tramos }));
  }

  cambiarBonos(bonos: BonoTope[]): void {
    if (!this.puedeEditar()) return;
    this.limpiarResultado();
    this.borrador.update(p => cambiarEscalera(p, this.pestana(), { bonos }));
  }

  /** Vuelve a las condiciones guardadas (descarta lo de la pantalla). */
  deshacerTodo(): void {
    const o = this.original();
    if (!o) return;
    this.borrador.set(clonar(o.pestanas));
    this.motivo.set('');
    this.versionEscritorioAdoptada.set(null);
    this.limpiarResultado();
  }

  /** Carga en el editor la versión del escritorio; se guarda con el flujo normal (y su motivo). */
  usarEscritorio(): void {
    const o = this.original();
    const propuesta = o?.escritorio?.aviso?.propuesta;
    if (!o || !propuesta || !this.puedeEditar()) return;
    this.borrador.set(aplicarPropuesta(o.pestanas, propuesta));
    const aviso = o.escritorio!.aviso!;
    // Al guardar se le dice al servidor qué versión del escritorio se adoptó (queda en el historial como origen ESCRITORIO).
    const version = Number(aviso.version);
    this.versionEscritorioAdoptada.set(Number.isInteger(version) ? version : null);
    if (!this.motivo().trim()) this.motivo.set(`Se adopta la versión ${aviso.version} publicada en el escritorio${aviso.motivo ? ': ' + aviso.motivo : ''}`);
    this.limpiarResultado();
  }

  // ── Descartar la versión del escritorio (solo editores) ───────────────────────────────────────

  /** Versión del escritorio cargada con «Cargar lo del escritorio» (viaja al guardar). */
  readonly versionEscritorioAdoptada = signal<number | null>(null);
  readonly descartando = signal(false);
  readonly motivoDescarte = signal('');
  readonly enviandoDescarte = signal(false);
  readonly errorDescarte = signal<ErrorApi | null>(null);
  readonly descarteValido = computed(() => {
    const n = this.motivoDescarte().trim().length;
    return n >= MOTIVO_MINIMO && n <= MOTIVO_MAXIMO;
  });

  abrirDescarte(): void {
    this.descartando.set(true);
    this.errorDescarte.set(null);
  }

  cancelarDescarte(): void {
    this.descartando.set(false);
    this.motivoDescarte.set('');
    this.errorDescarte.set(null);
  }

  /** El aviso queda como visto, sin aplicar nada: las condiciones de la web siguen igual. */
  descartarEscritorio(): void {
    const aviso = this.original()?.escritorio?.aviso;
    if (!aviso || !this.puedeEditar() || !this.descarteValido() || this.enviandoDescarte()) return;
    this.enviandoDescarte.set(true);
    this.errorDescarte.set(null);
    this.api.descartarEscritorio(aviso.version, this.motivoDescarte().trim()).subscribe({
      next: () => {
        this.enviandoDescarte.set(false);
        this.motivoDescarte.set('');
        this.guardadoOk.set(`La versión ${aviso.version} del escritorio quedó descartada. Las condiciones de la web no cambiaron.`);
        this.cargar();
      },
      error: (e: unknown) => {
        this.enviandoDescarte.set(false);
        this.errorDescarte.set(leerErrorDeEscritura(e, 'No se pudo descartar la versión del escritorio.'));
      },
    });
  }

  // ── Pasos ─────────────────────────────────────────────────────────────────────────────────────

  irAPaso(paso: 1 | 2 | 3): void {
    const destino = paso === 1 ? '.cond-editor' : paso === 2 ? '.cond-lateral' : '.cond-guardar';
    this.desplazarA(destino);
    if (paso === 2) this.revisarYa();
  }

  /** «Ver» un aviso: abre su pestaña y lleva al campo. */
  verValidacion(v: Validacion): void {
    if (['MERCADO', 'PRESTAMO', 'DEUDA'].includes(v.pestana)) this.pestana.set(v.pestana as PestanaVista);
    const campo = String(v.campo ?? '');
    setTimeout(() => this.desplazarA(campo.startsWith('escalera') ? 'app-tes-escalera' : campo ? `[data-codigo="${cssSeguro(campo)}"]` : '.cond-editor'), 0);
  }

  verPrimero(resumen: ResumenPestana): void {
    const v = resumen.errores[0] ?? resumen.avisos[0];
    if (v) this.verValidacion(v);
  }

  revisarYa(): void {
    const o = this.original();
    if (o) this.programarRevision(o.version, this.propuesta(), 0);
  }

  // ── Guardar ───────────────────────────────────────────────────────────────────────────────────

  ponerMotivo(texto: string): void {
    this.motivo.set(texto.slice(0, MOTIVO_MAXIMO));
    this.guardadoOk.set(null);
  }

  guardar(): void {
    const o = this.original();
    const propuesta = this.propuesta();
    if (!o || !propuesta || !this.puedeGuardar()) return;
    const cuerpo = {
      version: o.version, motivo: this.motivo().trim(), propuesta,
      ...(this.versionEscritorioAdoptada() !== null ? { version_escritorio: this.versionEscritorioAdoptada() } : {}),
    };
    const clave = this.claveEnvio.para(cuerpo);
    this.guardando.set(true);
    this.errorGuardado.set(null);
    this.guardadoOk.set(null);
    this.api.guardar({ ...cuerpo, clave_idempotencia: clave }).subscribe({
      next: r => {
        this.guardando.set(false);
        if (!r?.ok) {
          this.errorGuardado.set(leerErrorDeEscritura(new Error('respuesta sin ok'), 'No se pudo confirmar el guardado.'));
          return;
        }
        this.claveEnvio.olvidar();
        const n = this.nCambios();
        this.motivo.set('');
        this.guardadoOk.set(`Guardado. ${n === 1 ? '1 cambio quedó' : `${n} cambios quedaron`} en el historial${r.historial_id ? ` (${r.historial_id})` : ''}.`);
        this.historial.set([]);
        if (r.condiciones?.pestanas) this.ponerCondiciones(r.condiciones);
        else this.cargar();
      },
      error: (e: unknown) => {
        this.guardando.set(false);
        const error = leerErrorDeEscritura(e, 'No se pudieron guardar las condiciones.');
        this.errorGuardado.set(error);
        // Lo que dijo el servidor sobre cada campo se pinta junto a él.
        const validaciones = error.datos?.['validaciones'];
        if (Array.isArray(validaciones)) {
          this.revision.update(r => ({ ...(r ?? { cambios: [], afectados: null, casos: [] }), validaciones } as Revision));
          this.huellaRevisada.set(huella(propuesta));
        }
      },
    });
  }

  /** Tras un 409 de versión: trae lo nuevo (se pierden los cambios de la pantalla). */
  cargarLoNuevo(): void {
    this.errorGuardado.set(null);
    this.motivo.set('');
    this.claveEnvio.olvidar();
    this.cargar();
  }

  /** La guarda de ruta pregunta antes de salir con cambios sin guardar. */
  enVuelo(): boolean {
    return this.guardando() || this.enviandoDescarte();
  }

  puedeSalir(): boolean {
    if (this.guardando()) return false;
    if (!this.propuesta() || !this.puedeEditar()) return true;
    return typeof window === 'undefined' || window.confirm('Tienes cambios sin guardar en las condiciones. ¿Salir sin guardarlos?');
  }

  // ── Historial ─────────────────────────────────────────────────────────────────────────────────

  cargarHistorial(pagina: number): void {
    this.cargandoHistorial.set(true);
    this.errorHistorial.set(null);
    this.api.historial(pagina, 20).subscribe({
      next: r => {
        this.cargandoHistorial.set(false);
        const items = r?.items ?? [];
        this.historial.update(lista => (pagina === 0 ? items : [...lista, ...items]));
        this.historialTotal.set(Number(r?.total) || 0);
        this.historialPagina.set(pagina);
      },
      error: (e: unknown) => {
        this.cargandoHistorial.set(false);
        this.errorHistorial.set(leerErrorApi(e, 'No se pudo cargar el historial de cambios.'));
      },
    });
  }

  alternarAbierto(id: string): void {
    this.abiertos.update(l => (l.includes(id) ? l.filter(x => x !== id) : [...l, id]));
  }

  origenTexto(origen: string): string {
    switch (String(origen ?? '').toUpperCase()) {
      case 'WEB': return 'Esta pantalla';
      case 'PANTALLA_ANTERIOR': return 'Pantalla anterior';
      case 'ESCRITORIO': return 'Escritorio';
      case 'MIGRACION': return 'Carga inicial';
      default: return origen || '—';
    }
  }

  // ── Internos ──────────────────────────────────────────────────────────────────────────────────

  private limpiarResultado(): void {
    this.guardadoOk.set(null);
    if (this.errorGuardado()?.codigo !== 'VERSION_DESACTUALIZADA') this.errorGuardado.set(null);
  }

  private programarRevision(version: string, propuesta: Propuesta | null, espera = PAUSA_REVISION_MS): void {
    if (this.temporizadorRevision) clearTimeout(this.temporizadorRevision);
    this.revisando.set(true);
    this.temporizadorRevision = setTimeout(() => this.revisar(version, propuesta), espera);
  }

  private revisar(version: string, propuesta: Propuesta | null): void {
    const turno = ++this.turnoRevision;
    this.consultaRevision?.unsubscribe();
    this.revisando.set(true);
    this.errorRevision.set(null);
    this.consultaRevision = this.api.revisar(version, propuesta).subscribe({
      next: r => {
        if (turno !== this.turnoRevision) return;
        this.revisando.set(false);
        this.revision.set({
          validaciones: r?.validaciones ?? [],
          cambios: r?.cambios ?? [],
          afectados: r?.afectados ?? null,
          casos: r?.casos ?? [],
        });
        this.huellaRevisada.set(huella(propuesta));
      },
      error: (e: unknown) => {
        if (turno !== this.turnoRevision) return;
        this.revisando.set(false);
        this.errorRevision.set(leerErrorApi(e, 'No se pudieron revisar los cambios.'));
      },
    });
  }

  private desplazarA(selector: string): void {
    const nodo = (this.elemento.nativeElement as HTMLElement).querySelector(selector) as HTMLElement | null;
    nodo?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }
}

function esError(v: Validacion): boolean {
  return String(v.nivel ?? '').toUpperCase() === 'ERROR';
}

function huella(valor: unknown): string {
  return JSON.stringify(valor ?? null);
}

function cssSeguro(texto: string): string {
  return texto.replace(/["\\]/g, '');
}
