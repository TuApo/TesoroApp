import { Injectable, signal } from '@angular/core';
import { Avance, pctDe, sumarAvances } from '../../shared/progreso.util';

/** URLs de la biometría; `null` cuando esa pieza aún no existe. */
export interface BiometriaResumen {
  foto: string | null;
  firma: string | null;
  huella: string | null;
}

/**
 * Lo mínimo para abrir la Entrevista: cédula cargada, correo comprobado, huella
 * y foto. Es el 100 % del paso Cédula & Huella; firma y WhatsApp son opcionales.
 *
 * `resuelto` es falso mientras se pregunta al servidor si la cédula y la huella
 * ya están en el expediente: sin eso, cada persona nueva parpadeaba bloqueada.
 */
export interface RequisitosIdentidad {
  resuelto: boolean;
  faltantes: readonly string[];
}

/** Lo que la ficha muestra de la vacante remitida. */
export interface VacanteAsignadaResumen {
  id: number;
  cargo: string;
  empresa: string;
  finca: string;
  codigo: string | null;
}

/** Sub-pestañas que viven dentro del área de trabajo de Selección. */
export type PanelSeleccion =
  | 'entrevista'
  | 'remision'
  /** IA · resumen del perfil. */
  | 'ia'
  /** IA · chat sobre esta persona. */
  | 'iaChat';

/** Cada bloque que reporta cuánto lleva llenado. */
export type ClaveAvance =
  | 'entrevista'
  | 'antecedentes'
  | 'remision'
  | 'examenes'
  /** ARL · certificado de afiliación (paso de Selección tras Exámenes). */
  | 'arl'
  | 'pago'
  | 'obra'
  | 'referencias'
  | 'traslados'
  | 'huella'
  | 'documentos';

/**
 * Estado compartido de los dos railes del pipeline.
 *
 * El pipeline pinta la navegación completa —capa 1 (Selección / Contratación)
 * y capa 2 (los sub-pasos de la que esté abierta)—, pero quien SABE en qué
 * sub-paso va y cuánto lleva llenado cada uno son los hijos, que están dentro
 * de los `mat-tab` y no pueden hablar con el rail por `@Input`/`@Output` sin
 * atravesar tres componentes.
 *
 * Este servicio es ese canal. Se provee en `RecruitmentPipelineComponent`, no
 * en root: es estado de UNA pantalla y tiene que morir con ella.
 */
@Injectable()
export class PipelineNavService {
  /** Sub-pestaña abierta dentro de Selección. La escribe el rail o el hijo. */
  readonly panelSeleccion = signal<PanelSeleccion>('entrevista');

  /** Sub-paso abierto dentro de Contratación (índice del mat-tab-group hijo). */
  readonly subContratacion = signal<number>(0);

  /**
   * Cuánto lleva llenado cada bloque de la ficha.
   *
   * Lo publica `form-entrevista`, que es el dueño del formulario, y lo pinta la
   * ficha del pipeline. Se mide con LAS MISMAS reglas que el formulario de la
   * vacante —los obligatorios habilitados, vía `avanceDeForm`— para que el
   * porcentaje de la ficha y el del rail no puedan discrepar: si un campo
   * bloquea el guardado, cuenta como pendiente en los dos sitios.
   *
   * Va aparte de `ClaveAvance` a propósito: son los datos de la PERSONA, no un
   * paso del proceso, y meterlos en el agregado de Selección movería un número
   * que ya se está usando para otra cosa.
   */
  readonly avanceFicha = signal<Readonly<Record<string, Avance>>>({});

  /**
   * «Formulario %» de la persona según ms-hr (InscripcionCampos: llenos / aplican), el MISMO número
   * del módulo Aspirante y del chip de la cabecera (17-nov-2026). Lo publica `app-avance-inscripcion`
   * y con él se mide el paso Entrevista del rail. `null` = la ficha no tiene formulario o no respondió.
   */
  readonly formularioInscripcion = signal<Avance | null>(null);

  /** Se incrementa tras guardar la entrevista: el chip vuelve a pedir el «Formulario %» a ms-hr. */
  readonly recargaInscripcion = signal(0);

  /**
   * Bloque de la ficha que se pidió editar, o `null` cuando no hay nada pedido.
   *
   * La ficha la pinta el pipeline, pero los CAMPOS viven en el formulario de
   * `form-entrevista`, tres componentes más abajo. El lápiz publica aquí qué
   * quiere editar y el dueño del formulario abre el diálogo: es el mismo
   * camino que ya usan el rail y los avances.
   *
   * `'todos'` = la ficha entera; si no, el id del bloque.
   */
  readonly edicionFicha = signal<string | null>(null);

  pedirEdicion(bloque: string): void {
    this.edicionFicha.set(bloque);
  }

  /**
   * La vacante a la que se remite, resumida para la ficha.
   *
   * La publica `help-information`, que es quien la tiene; la ficha del pipeline
   * solo la pinta. Sin este canal habría que subir toda la lista de vacantes al
   * pipeline para mostrar dos líneas.
   */
  readonly vacanteAsignada = signal<VacanteAsignadaResumen | null>(null);

  /**
   * Contador de "quiero cambiar la vacante". Es un número y no un booleano
   * porque pedirlo dos veces seguidas tiene que abrir el diálogo dos veces.
   */
  readonly pedidoVacante = signal<number>(0);

  pedirAsignarVacante(): void {
    this.pedidoVacante.update((n) => n + 1);
  }

  /**
   * Biometría de la persona, resuelta por el pipeline (documento subido o
   * biometría embebida) y consumida por el paso Cédula & Huella, que es donde
   * se captura. Sin este canal habría que repetir en Contratación toda la
   * resolución de URLs que el pipeline ya hace.
   */
  readonly biometria = signal<BiometriaResumen>({ foto: null, firma: null, huella: null });

  /**
   * Qué falta de la identidad para abrir la Entrevista. Lo publica el paso
   * Cédula & Huella, que es quien sabe si la cédula y la huella están guardadas;
   * el rail del pipeline lo usa para cerrar el paso.
   */
  readonly requisitosIdentidad = signal<RequisitosIdentidad>({ resuelto: false, faltantes: [] });

  /**
   * ¿Se puede generar la documentación, y si no, por qué?
   *
   * La puerta de la generación es la MISMA de siempre —hay candidato y "Pago y
   * Transporte" está guardado y completo (`faltantesDePagoTransporte`)— y quien
   * la evalúa es el pipeline, que tiene el proceso y el contrato. El módulo
   * Documentos solo la pinta: sin este canal, su botón "Generar y subir"
   * llevaba a una pantalla que iba a rechazar el trabajo, y el motivo estaba a
   * dos módulos de distancia.
   */
  readonly generacion = signal<{ puede: boolean; motivo: string }>({ puede: false, motivo: '' });

  /** "Ábreme la cámara": la cámara y la subida viven en el pipeline. */
  readonly pedidoFoto = signal<number>(0);

  pedirFoto(): void {
    this.pedidoFoto.update((n) => n + 1);
  }

  /**
   * "Acabo de guardar biometría, vuelve a leerla".
   *
   * La firma y la huella se capturan en Cédula & Huella, pero quien lee la
   * biometría del servidor es el pipeline. Al guardar, el pipeline solo hacía
   * un refresco silencioso del candidato —que a propósito NO relee la
   * biometría— así que la tarjeta seguía diciendo "Sin registrar" con la firma
   * ya guardada, hasta volver a buscar a la persona.
   */
  readonly pedidoBiometria = signal<number>(0);

  pedirRefrescoBiometria(): void {
    this.pedidoBiometria.update((n) => n + 1);
  }

  /**
   * Comprobar que el correo y el WhatsApp existen de verdad.
   *
   * Los dos flujos —mandar el mensaje de bienvenida y marcar el contacto como
   * comprobado— viven en el pipeline. La ficha y el paso Cédula & Huella solo
   * los piden desde donde el dato está a la vista.
   */
  readonly pedidoCorreo = signal<number>(0);
  readonly pedidoWhatsapp = signal<number>(0);

  pedirComprobarCorreo(): void {
    this.pedidoCorreo.update((n) => n + 1);
  }

  pedirComprobarWhatsapp(): void {
    this.pedidoWhatsapp.update((n) => n + 1);
  }

  private readonly _avances = signal<Readonly<Partial<Record<ClaveAvance, Avance>>>>({});
  readonly avances = this._avances.asReadonly();

  /**
   * Publica cuánto lleva llenado un bloque.
   *
   * Ignora la republicación idéntica: los formularios emiten `valueChanges` en
   * ráfagas (prellenado desde la vacante, `patchValue` por campo) y sin este
   * corte cada tecleo repintaría los dos railes enteros.
   */
  publicar(clave: ClaveAvance, avance: Avance): void {
    const actual = this._avances()[clave];
    if (actual && actual.hechos === avance.hechos && actual.total === avance.total) return;
    this._avances.update((m) => ({ ...m, [clave]: avance }));
  }

  avance(clave: ClaveAvance): Avance | null {
    return this._avances()[clave] ?? null;
  }

  pct(clave: ClaveAvance): number {
    return pctDe(this._avances()[clave]);
  }

  /** Avance de un paso entero = suma del de sus sub-pasos. */
  agregado(claves: readonly ClaveAvance[]): Avance {
    const m = this._avances();
    return sumarAvances(claves.map((k) => m[k]));
  }

  /** Persona nueva: los contadores del anterior no sirven para nada. */
  reiniciar(): void {
    this._avances.set({});
    this.panelSeleccion.set('entrevista');
    this.subContratacion.set(0);
    this.edicionFicha.set(null);
    this.vacanteAsignada.set(null);
    this.biometria.set({ foto: null, firma: null, huella: null });
    this.requisitosIdentidad.set({ resuelto: false, faltantes: [] });
    this.avanceFicha.set({});
    this.formularioInscripcion.set(null);
    this.generacion.set({ puede: false, motivo: '' });
  }
}
