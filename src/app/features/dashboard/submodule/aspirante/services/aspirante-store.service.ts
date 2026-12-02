import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Params, Router } from '@angular/router';
import { Observable, firstValueFrom } from 'rxjs';

import { tipoDocLabel } from '../../../../../shared/utils/tipo-doc.util';
import { esPersonal, rolesDelUsuarioActual } from '../aspirante-acceso';
import {
  ADJUNTOS_VACIOS, AdjuntosFicha, BaseCuenta, DatosPatch, ErrorAspirante, FichaAspirante, FichaRespuesta,
  FormularioInscripcion, ModoAspirante, ResultadoGuardado, SLUG_CREA_FICHA, SlugSeccion,
} from '../models/ficha.model';
import { SECCIONES_ASPIRANTE } from '../secciones/secciones.registry';
import { AvanceGlobal, AvanceGrupo, avanceDeGrupos, avanceGlobal } from '../utils/avance';
import { aErrorAspirante } from '../utils/errores-api';
import { indicePrimeraIncompleta } from '../utils/bloqueo-avance';
import { clonarProfundo, escribirRuta } from '../utils/ruta-ficha';
import { esModoAspirante } from '../../../../../core/utils/modo-aspirante';
import { AspiranteApiService, LecturaFicha, ResultadoPatch } from './aspirante-api.service';

/** Parámetro de consulta con el candidato abierto por el personal. */
export const PARAM_CANDIDATO = 'candidato';

const MSG_GUARDADO = 'Cambios guardados.';
const MSG_PENDIENTE = 'Sus cambios quedaron enviados a la oficina para revisión. Se verán en la ficha cuando los aprueben.';

export interface IdentidadFicha {
  nombre: string;
  tipoDoc: string;
  numeroDocumento: string;
  /** 'CC 1012345678' (vacío si no hay documento). */
  documento: string;
}

/** Avance de una vista según el backend (ver utils/avance.ts). */
export type ProgresoSeccion = AvanceGrupo;

/**
 * «Guardar y seguir» (modo propio): lo que deja la vista que se guardó para la vista a la que se
 * pasa. El mensaje del guardado se pintaba en la barra de la vista que se cierra; sin esto la
 * persona llegaba al paso siguiente sin saber si lo anterior quedó guardado o en revisión.
 */
export interface AvisoGuardado {
  /** Vista que lo muestra: el slug del paso siguiente, o 'general' tras el último paso. */
  para: string;
  /** Vista que se guardó. */
  desde: SlugSeccion;
  /** Su nombre en el menú («Residencia»). */
  menu: string;
  /** El cambio quedó en la cola de revisión de la oficina. */
  pendiente: boolean;
  /** Mensaje del guardado (el del backend o el de siempre). */
  mensaje: string;
  /** Preguntas que quedaron sin contestar en la vista guardada (0 si está completa o quedó en revisión). */
  faltan: number;
}

function idValido(v: unknown): number | null {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function limpio(v: unknown): string {
  return String(v ?? '').replace(/\s+/g, ' ').trim();
}

/** Ficha mínima a partir de la cuenta, para arrancar cuando aún no hay ficha. */
export function fichaDesdeBase(base: BaseCuenta | null | undefined): FichaAspirante | null {
  if (!base) return null;
  const nombres = limpio(base.nombres).split(' ').filter(Boolean);
  const apellidos = limpio(base.apellidos).split(' ').filter(Boolean);
  const f: FichaAspirante = {
    tipo_doc: base.tipo_doc,
    numero_documento: base.numero_documento,
    primer_nombre: nombres[0] ?? null,
    segundo_nombre: nombres.slice(1).join(' ') || null,
    primer_apellido: apellidos[0] ?? null,
    segundo_apellido: apellidos.slice(1).join(' ') || null,
    contacto: { email: base.correo, celular: base.celular },
  };
  return f;
}

/**
 * Estado del módulo Aspirante (una instancia por visita: lo provee el shell en `providers`).
 *
 * Modo:
 *   · 'propio'   — ASPIRANTE (o cualquier cuenta sin roles de personal): GET/PATCH mi-ficha.
 *   · 'personal' — algún rol fuera de ASPIRANTE, SIN-ASIGNAR, OPERARIO: GET/PATCH fichas/{id},
 *                  con el id en ?candidato= (se conserva al navegar entre secciones). Sin id,
 *                  el shell muestra solo el buscador.
 *
 * Las cargas se disparan por el cambio de ?candidato= (suscripción, no effect) y por `recargar()`.
 */
@Injectable()
export class AspiranteStore {
  private readonly api = inject(AspiranteApiService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  readonly modo = signal<ModoAspirante>(esPersonal(rolesDelUsuarioActual()) ? 'personal' : 'propio').asReadonly();

  private readonly _candidatoParam = signal<number | null>(null);
  /** Candidato abierto por el personal (?candidato=). Siempre null en modo propio. */
  readonly candidatoId = computed(() => (this.modo() === 'personal' ? this._candidatoParam() : null));

  private readonly _respuesta = signal<FichaRespuesta | null>(null);
  readonly respuesta = this._respuesta.asReadonly();
  readonly ficha = computed<FichaAspirante | null>(() => this._respuesta()?.ficha ?? null);
  readonly existe = computed(() => !!this._respuesta()?.existe && !!this.ficha());
  readonly adjuntos = computed<AdjuntosFicha>(() => this._respuesta()?.adjuntos ?? ADJUNTOS_VACIOS);
  readonly base = computed<BaseCuenta | null>(() => this._respuesta()?.base ?? null);
  /** Valores de arranque cuando la ficha aún no existe (lo que se sabe de la cuenta). */
  readonly semilla = computed<FichaAspirante | null>(() => (this.existe() ? null : fichaDesdeBase(this.base())));
  readonly pendienteRevision = computed(() => !!this._respuesta()?.pendiente_revision);

  /**
   * Lo que se mandó y quedó en la cola de revisión de la oficina (PATCH con `pendiente: true`), por
   * ruta de la ficha. El backend no lo devuelve en la ficha hasta que la oficina lo aprueba; aquí se
   * pone encima para que la persona siga viendo lo que escribió y pueda avanzar (autoguardado,
   * 24-nov-2026). Se olvida al cambiar de aspirante.
   */
  private readonly _enviadoARevision = signal<Readonly<Record<string, unknown>>>({});

  /** La ficha del servidor con lo enviado a revisión encima: la que pintan las vistas. */
  readonly fichaVista = computed<FichaAspirante | null>(() => {
    const ficha = this.ficha();
    const enviados = Object.entries(this._enviadoARevision());
    if (!ficha || !enviados.length) return ficha;
    const copia = clonarProfundo(ficha) as FichaAspirante;
    for (const [ruta, valor] of enviados) escribirRuta(copia as never, ruta, valor);
    return copia;
  });

  /** Anota valores (forma ficha, por ruta de lectura) que quedaron en revisión. */
  recordarEnviadoARevision(valores: Readonly<Record<string, unknown>>): void {
    if (!Object.keys(valores).length) return;
    this._enviadoARevision.update((v) => ({ ...v, ...clonarProfundo(valores) }));
  }

  /**
   * Bloqueo de avance (24-nov-2026): solo en modo aspirante. Índice en SECCIONES_ASPIRANTE de la
   * primera vista con preguntas sin responder (-1 = ninguna, o sin bloqueo). Más allá de ella no se
   * puede saltar con las pestañas, el selector de paso ni «Siguiente».
   */
  readonly bloqueaAvance = esModoAspirante();
  readonly primeraIncompleta = computed<number>(() => {
    if (!this.bloqueaAvance || !this._respuesta()) return -1;
    const primera = indicePrimeraIncompleta(SECCIONES_ASPIRANTE, this.fichaVista(), this.formulario());
    // Sin ficha, solo la vista que la crea puede guardar: hasta ella se llega siempre (si no, las
    // anteriores —que todavía no pueden guardar— dejarían a la persona atascada).
    if (!this.existe() && primera >= 0) return Math.max(primera, SECCIONES_ASPIRANTE.findIndex((s) => s.slug === SLUG_CREA_FICHA));
    return primera;
  });
  /**
   * Modo propio: hay ficha con su documento, pero la cuenta todavía no probó ser la dueña (fecha de
   * expedición). Mientras tanto no se muestra ninguna sección: el shell pide la fecha.
   */
  readonly requiereVinculo = computed(() => this.modo() === 'propio' && !!this._respuesta()?.requiere_vinculo);
  /** false: la ficha agotó los intentos de hoy (o no tiene fecha): la resuelve la oficina. */
  readonly vinculoPorFecha = computed(() => this._respuesta()?.vinculo_por_fecha !== false);
  private readonly _vinculando = signal(false);
  readonly vinculando = this._vinculando.asReadonly();

  private readonly _cargando = signal(false);
  readonly cargando = this._cargando.asReadonly();
  private readonly _guardando = signal(false);
  readonly guardando = this._guardando.asReadonly();
  private readonly _error = signal<ErrorAspirante | null>(null);
  /** Error de la ÚLTIMA CARGA (los de guardado los recibe quien llama a `guardar`). */
  readonly error = this._error.asReadonly();
  private readonly _desdeCache = signal(false);
  /** La ficha vino de la caché del equipo (sin conexión). */
  readonly desdeCache = this._desdeCache.asReadonly();

  /** Personal sin candidato elegido: solo se muestra el buscador. */
  readonly requiereSeleccion = computed(() => this.modo() === 'personal' && this.candidatoId() === null);

  /** Query params que deben llevar los enlaces internos del módulo. */
  readonly queryParams = computed<Params>(() => {
    const id = this.candidatoId();
    return id ? { [PARAM_CANDIDATO]: id } : {};
  });

  readonly identidad = computed<IdentidadFicha>(() => {
    const f = this.ficha();
    const b = this.base();
    const nombre =
      limpio([f?.primer_nombre, f?.segundo_nombre, f?.primer_apellido, f?.segundo_apellido].filter(Boolean).join(' ')) ||
      limpio([b?.nombres, b?.apellidos].filter(Boolean).join(' '));
    const tipoDoc = limpio(f?.tipo_doc ?? b?.tipo_doc);
    const numeroDocumento = limpio(f?.numero_documento ?? b?.numero_documento);
    const documento = numeroDocumento ? limpio(`${tipoDoc ? tipoDocLabel(tipoDoc) : ''} ${numeroDocumento}`) : '';
    return { nombre, tipoDoc, numeroDocumento, documento };
  });

  /**
   * Avance de la ficha GUARDADA según ms-hr (InscripcionCampos.evaluar): el «Formulario %» del
   * pipeline. null = el backend no lo mandó; entonces no se muestra ningún número.
   */
  readonly formulario = computed<FormularioInscripcion | null>(() => this._respuesta()?.formulario ?? null);
  /** Porcentaje, tramo, aplican, llenos y faltan de toda la ficha (null sin `formulario`). */
  readonly avanceGlobal = computed<AvanceGlobal | null>(() => avanceGlobal(this.formulario()));
  /** Avance de cada vista, en orden: «Faltan N» = suma de `faltan` de sus seccionesIC (null sin `formulario`). */
  readonly progreso = computed<AvanceGrupo[]>(() => avanceDeGrupos(SECCIONES_ASPIRANTE, this.formulario()));

  /** Avance de una vista (lee señales). */
  avanceDe(slug: SlugSeccion): AvanceGrupo | null {
    return this.progreso().find((p) => p.slug === slug) ?? null;
  }

  private readonly _cambios = signal<ReadonlySet<string>>(new Set());
  /** Alguna vista abierta tiene cambios sin guardar (lo informan las vistas con `marcarCambios`). */
  readonly hayCambiosSinGuardar = computed(() => this._cambios().size > 0);

  private readonly _aviso = signal<AvisoGuardado | null>(null);
  /** Aviso de «Guardar y seguir» pendiente de mostrar (ver AvisoGuardado). */
  readonly aviso = this._aviso.asReadonly();

  /**
   * Vista a la que se pidió llegar «desde arriba» (selector de paso, Guardar y seguir): la página
   * que la pinta lo consume con `tomarLlegada` y lleva pantalla y foco a su comienzo. No es señal:
   * nada se repinta por esto.
   */
  private llegada: string | null = null;

  private turno = 0;
  private primeraLectura = true;

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((qp) => {
      const id = idValido(qp.get(PARAM_CANDIDATO));
      if (this.modo() === 'propio') {
        // La identidad del aspirante sale del token: ?candidato= no cambia nada.
        if (this.primeraLectura) void this.cargar(false);
      } else if (this.primeraLectura || id !== this._candidatoParam()) {
        this._candidatoParam.set(id);
        this._cambios.set(new Set());
        this._aviso.set(null);
        this._enviadoARevision.set({});
        void this.cargar(true);
      }
      this.primeraLectura = false;
    });
  }

  /** Vuelve a pedir la ficha abierta. Nunca lanza: el fallo queda en `error()`. */
  recargar(): Promise<void> {
    return this.cargar(false);
  }

  /**
   * Guarda `datos` de una sección. Refresca la ficha con la respuesta y devuelve
   * { pendiente, mensaje }. Lanza ErrorAspirante (409 con `codigo`, 422 con `errores`...).
   * El tipo y el número de documento nunca se envían: los fija el backend.
   */
  async guardar(seccion: SlugSeccion, datos: DatosPatch): Promise<ResultadoGuardado> {
    const cuerpo = { ...(datos ?? {}) };
    delete cuerpo['tipo_doc'];
    delete cuerpo['numero_documento'];
    if (!Object.keys(cuerpo).length) return { pendiente: false, mensaje: 'No hay cambios para guardar.' };

    let peticion: Observable<ResultadoPatch>;
    if (this.modo() === 'personal') {
      const id = this.candidatoId();
      if (!id) {
        const sinAspirante: ErrorAspirante = { status: 0, codigo: null, mensaje: 'Elija primero un aspirante.', errores: {} };
        throw sinAspirante;
      }
      peticion = this.api.guardarFicha(id, { seccion, datos: cuerpo });
    } else {
      peticion = this.api.guardarMiFicha({ seccion, datos: cuerpo });
    }

    this._guardando.set(true);
    const turno = this.turno;
    try {
      const r = await firstValueFrom(peticion);
      if (turno === this.turno) {
        if (r.respuesta) {
          this._respuesta.set(r.respuesta);
          this._desdeCache.set(false);
          this._error.set(null);
        } else {
          await this.cargar(false);
        }
      }
      return { pendiente: r.pendiente, mensaje: r.mensaje || (r.pendiente ? MSG_PENDIENTE : MSG_GUARDADO) };
    } catch (e) {
      const err = aErrorAspirante(e);
      // El vínculo venció o es de otra cuenta: se vuelve a pedir la fecha (sin perder la sesión).
      if (err.status === 403 && err.codigo === 'VINCULO_REQUERIDO') void this.cargar(false);
      throw err;
    } finally {
      this._guardando.set(false);
    }
  }

  /**
   * Prueba de titularidad (modo propio) con la fecha de expedición del documento (AAAA-MM-DD). Si
   * coincide, el backend devuelve la ficha y el vínculo (lo guarda el ApiService). Lanza
   * ErrorAspirante (422 si no coincide, 429 si se agotaron los intentos).
   */
  async vincular(fechaExpedicion: string): Promise<void> {
    if (this.modo() !== 'propio') return;
    this._vinculando.set(true);
    const turno = ++this.turno;
    try {
      const r = await firstValueFrom(this.api.vincularMiFicha(fechaExpedicion));
      if (turno !== this.turno) return;
      this._respuesta.set(r);
      this._desdeCache.set(false);
      this._error.set(null);
    } catch (e) {
      throw aErrorAspirante(e);
    } finally {
      this._vinculando.set(false);
    }
  }

  /**
   * Abre otro aspirante (solo personal): cambia ?candidato= en la URL actual. `null` vuelve al
   * buscador. No pregunta por cambios sin guardar: eso lo hace quien llama.
   */
  seleccionarCandidato(id: number | null): Promise<boolean> {
    if (this.modo() !== 'personal') return Promise.resolve(false);
    return this.router.navigate([], {
      queryParams: { [PARAM_CANDIDATO]: idValido(id) },
      queryParamsHandling: 'merge',
    });
  }

  /** Deja (o quita, con null) el aviso de «Guardar y seguir» para la vista `aviso.para`. */
  dejarAviso(aviso: AvisoGuardado | null): void {
    this._aviso.set(aviso);
  }

  /** Quita el aviso solo si es de esa vista (al salir de ella): el de otra vista no se toca. */
  descartarAviso(para: string): void {
    if (this._aviso()?.para === para) this._aviso.set(null);
  }

  /** Pide que, al pintarse la vista `slug`, la pantalla y el foco vayan a su comienzo. */
  pedirLlegada(slug: string): void {
    this.llegada = slug;
  }

  /** true (una sola vez) si se pidió llegar a `slug`. */
  tomarLlegada(slug: string): boolean {
    if (this.llegada !== slug) return false;
    this.llegada = null;
    return true;
  }

  /** Las vistas avisan si tienen cambios sin guardar (clave = slug de la sección o la que quieran). */
  marcarCambios(clave: string, sucio: boolean): void {
    const actual = this._cambios();
    if (actual.has(clave) === sucio) return;
    const n = new Set(actual);
    if (sucio) n.add(clave);
    else n.delete(clave);
    this._cambios.set(n);
  }

  private async cargar(limpiar: boolean): Promise<void> {
    const turno = ++this.turno;
    if (this.requiereSeleccion()) {
      this._respuesta.set(null);
      this._error.set(null);
      this._cargando.set(false);
      return;
    }
    if (limpiar) this._respuesta.set(null);
    this._cargando.set(true);
    this._error.set(null);
    try {
      const id = this.candidatoId();
      const lectura: LecturaFicha = await firstValueFrom(
        this.modo() === 'personal' && id ? this.api.leerFicha(id) : this.api.leerMiFicha(),
      );
      if (turno !== this.turno) return;
      this._respuesta.set(lectura.respuesta);
      this._desdeCache.set(lectura.desdeCache);
    } catch (e) {
      if (turno !== this.turno) return;
      this._error.set(aErrorAspirante(e));
    } finally {
      if (turno === this.turno) this._cargando.set(false);
    }
  }
}
