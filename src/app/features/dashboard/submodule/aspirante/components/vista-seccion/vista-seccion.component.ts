import {
  ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked,
} from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';

import { esModoAspirante } from '../../../../../../core/utils/modo-aspirante';

import { ConCambiosSinGuardar } from '../../guards/cambios-sin-guardar.guard';
import { FichaAspirante, FichaRespuesta, ResultadoGuardado, SLUG_CREA_FICHA } from '../../models/ficha.model';
import { AdjuntoSeccion, SeccionAspirante } from '../../models/seccion.model';
import { AspiranteStore } from '../../services/aspirante-store.service';
import { CatalogosAspiranteService } from '../../services/catalogos-aspirante.service';
import { SECCION_POR_SLUG } from '../../secciones/secciones.registry';
import { textoFaltan } from '../../utils/avance';
import { faltantesQueBloquean } from '../../utils/bloqueo-avance';
import { adjuntoFaltante } from '../../utils/completitud';
import { aErrorAspirante } from '../../utils/errores-api';
import { crearFormularioSeccion, FormularioSeccion } from '../../utils/formulario-seccion';
import { idAdjuntosSeccion, idTituloSeccion } from '../../utils/ids-dom';
import { AYUDA_ADJUNTO_FALTA } from '../../utils/validadores-ficha';
import { EstadoAdjuntoComponent } from '../estado-adjunto/estado-adjunto.component';
import { GrupoCamposComponent } from '../grupo-campos/grupo-campos.component';

export interface MensajeVista {
  tono: 'ok' | 'pendiente' | 'error' | 'info';
  texto: string;
  detalles?: string[];
}

/**
 * Estado del autoguardado, como la píldora del v2 (.pill.servidor):
 *   al-dia      nada que guardar (no se muestra nada)
 *   pendiente   hay cambios; se guardan en ~800 ms
 *   guardando   «Guardando…»
 *   guardado    «Guardado»
 *   enviado     «Enviado a revisión» (la ficha ya pasó por contratación: CambioPendiente)
 *   sin-conexion «Sin conexión — no cierre esta página» (se reintenta solo)
 *   error       el servidor rechazó algo (422 u otro): mensaje bajo el campo o arriba
 *   invalido    hay datos mal escritos (en rojo): no se guarda hasta corregirlos
 *   sin-ficha   la ficha aún no existe y esta vista no la crea
 */
export type EstadoGuardado =
  | 'al-dia' | 'pendiente' | 'guardando' | 'guardado' | 'enviado' | 'sin-conexion' | 'error' | 'invalido' | 'sin-ficha';

/** Espera tras el último cambio antes de guardar (la misma del v2). */
export const ESPERA_AUTOGUARDADO_MS = 800;
/** Reintento sin conexión. */
export const REINTENTO_SIN_CONEXION_MS = 10_000;

/** Lo que dice la cabecera de la vista: cuántas preguntas faltan y si es con lo escrito sin guardar. */
export interface AvanceVista {
  faltan: number;
  /** true: estimado con lo escrito sin guardar; false: lo que dice el backend de lo guardado. */
  local: boolean;
}

/**
 * Vista COMPLETA de una sección a partir de su config: encabezado con avance y estado del guardado,
 * un bloque por subsección (grupo-campos) y los adjuntos de la sección (solo estado). Construye y
 * mantiene su FormularioSeccion, guarda con el store, pinta los 422 en cada campo y le avisa al store
 * si hay cambios sin guardar.
 *
 * AUTOGUARDADO (24-nov-2026, como el formulario público v2): no hay botón «Guardar». Cada cambio se
 * guarda solo con el mismo PATCH de siempre (mi-ficha o fichas/{id}, sección = seccionApi ?? slug):
 *   · ESPERA_AUTOGUARDADO_MS después del último cambio; YA al salir de un campo (focusout), al ocultar
 *     la página (cambiar de pestaña, cerrar o bloquear el celular: visibilitychange/pagehide) y antes
 *     de cambiar de paso (el guard de la ruta llama a `guardarAntesDeSalir`);
 *   · un dato mal escrito (en rojo) NO se manda hasta corregirlo; un 422 se pinta bajo su campo;
 *   · sin conexión: «Sin conexión — no cierre esta página», reintento cada REINTENTO_SIN_CONEXION_MS
 *     y al volver la red (evento `online`); lo escrito sigue en pantalla y el aviso del navegador al
 *     cerrar (beforeunload del shell) salta mientras quede algo sin guardar;
 *   · ficha que ya pasó por contratación: el backend deja el cambio en la cola de revisión
 *     (CambioPendiente, `pendiente: true`). Se respeta: la píldora dice «Enviado a revisión» y lo
 *     enviado queda encima de la ficha (store.fichaVista) para que no se borre de la pantalla.
 * Si mientras viaja un guardado la persona sigue escribiendo, al volver se programa otro.
 *
 * Avance de la cabecera: el «Faltan N» del BACKEND para las seccionesIC de la vista; mientras hay
 * cambios sin guardar se ajusta con lo escrito, marcado «sin guardar».
 *
 * «Siguiente» (pasos-seccion) llama a `prepararSiguiente()`: guarda lo pendiente y, en modo aspirante,
 * no deja seguir si faltan preguntas de esta sección (las marca, resume arriba y lleva a la primera).
 * El personal sigue sin bloqueo: solo ve lo que falta en rojo.
 *
 *   <app-aspirante-vista-seccion [seccion]="seccion" />
 *
 * Huecos para contenido propio de la página:
 *   <div aspirante-antes>…</div>    antes de las subsecciones
 *   <div aspirante-despues>…</div>  después de los adjuntos
 */
@Component({
  selector: 'app-aspirante-vista-seccion',
  standalone: true,
  imports: [ReactiveFormsModule, MatButtonModule, MatIconModule, MatProgressSpinnerModule, GrupoCamposComponent, EstadoAdjuntoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './vista-seccion.component.html',
  styleUrl: './vista-seccion.component.css',
})
export class VistaSeccionComponent implements ConCambiosSinGuardar {
  readonly store = inject(AspiranteStore);
  private readonly catalogos = inject(CatalogosAspiranteService);
  private readonly destroyRef = inject(DestroyRef);

  readonly seccion = input.required<SeccionAspirante>();
  /** Solo consulta: no se guarda nada. */
  readonly soloLectura = input(false);
  /** Pinta el título y la descripción de la sección. */
  readonly conEncabezado = input(true);
  /** Se emite tras cada guardado correcto (también cuando quedó pendiente de revisión). */
  readonly guardado = output<ResultadoGuardado>();

  readonly formulario = signal<FormularioSeccion | null>(null);
  readonly mensaje = signal<MensajeVista | null>(null);
  readonly estadoGuardado = signal<EstadoGuardado>('al-dia');

  readonly idTitulo = computed(() => idTituloSeccion(this.seccion().slug));
  readonly idAdjuntos = computed(() => idAdjuntosSeccion(this.seccion().slug));
  readonly sinCampos = computed(() => this.seccion().campos.length === 0);
  readonly sucio = computed(() => this.formulario()?.sucio() ?? false);
  readonly textoFaltan = textoFaltan;
  readonly ayudaAdjuntoFalta = AYUDA_ADJUNTO_FALTA;
  /** Esta vista crea la ficha cuando aún no hay (SLUG_CREA_FICHA); `menuQueCrea`, su nombre para los avisos. */
  readonly esLaQueCrea = computed(() => this.seccion().slug === SLUG_CREA_FICHA);
  readonly menuQueCrea = SECCION_POR_SLUG[SLUG_CREA_FICHA]?.menu ?? 'Datos personales';

  /** «Faltan N» de la cabecera (ver la descripción del componente). null = sin número. */
  readonly avance = computed<AvanceVista | null>(() => {
    const formulario = this.store.formulario();
    if (!formulario) return null;
    const grupo = this.store.avanceDe(this.seccion().slug);
    if (!grupo || grupo.faltan === null) return null;
    const f = this.formulario();
    if (!f || !f.sucio()) return { faltan: grupo.faltan, local: false };
    const adjuntos = this.store.adjuntos();
    const antes = this.seccion().completitud(this.store.fichaVista(), adjuntos, formulario).faltantes.length;
    const ahora = f.faltantesVivos(adjuntos, formulario).length;
    return { faltan: Math.max(0, grupo.faltan - antes + ahora), local: true };
  });

  /** Texto de la píldora del guardado ('' = no se muestra). */
  readonly textoEstado = computed(() => {
    switch (this.estadoGuardado()) {
      case 'pendiente':
      case 'guardando': return 'Guardando…';
      case 'guardado': return 'Guardado';
      case 'enviado': return 'Enviado a revisión';
      case 'sin-conexion': return 'Sin conexión — no cierre esta página';
      case 'error': return 'No se pudo guardar';
      case 'invalido': return 'Corrija lo marcado en rojo para guardar';
      case 'sin-ficha': return `Primero llene «${this.menuQueCrea}»`;
      default: return '';
    }
  });

  /** Se puede guardar en esta vista (no es solo consulta y la ficha existe o esta vista la crea). */
  readonly puedeAutoguardar = computed(() => {
    const f = this.formulario();
    if (!f || f.soloLectura) return false;
    // Sin ficha, el backend solo la crea desde «Datos personales» (las demás responden 409 FICHA_NO_EXISTE).
    return this.store.existe() || this.esLaQueCrea();
  });

  private candidatoDelFormulario: number | null | undefined = undefined;
  /** La respuesta del store que trajo NUESTRO último PATCH: el sincronizador no la vuelve a cargar encima. */
  private respuestaPropia: FichaRespuesta | null = null;
  private temporizador: ReturnType<typeof setTimeout> | null = null;
  private reintento: ReturnType<typeof setTimeout> | null = null;
  private enVuelo: Promise<boolean> | null = null;
  private destruida = false;

  constructor() {
    void this.catalogos.cargar();

    effect(() => {
      const seccion = this.seccion();
      const respuesta = this.store.respuesta();
      const soloLectura = this.soloLectura();
      untracked(() => this.sincronizar(seccion, respuesta, soloLectura));
    });

    effect(() => {
      const slug = this.seccion().slug;
      const sucio = this.sucio();
      untracked(() => this.store.marcarCambios(slug, sucio));
    });

    // Autoguardado: cada cambio de lo escrito programa un guardado.
    effect(() => {
      const f = this.formulario();
      if (!f) return;
      f.version();
      const sucio = f.sucio();
      untracked(() => this.alCambiarFormulario(sucio));
    });

    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      const alOcultar = () => {
        if (document.visibilityState === 'hidden') void this.guardarAhora();
      };
      const alSalir = () => void this.guardarAhora();
      const alVolverLaRed = () => {
        if (this.estadoGuardado() === 'sin-conexion') void this.guardarAhora();
      };
      document.addEventListener('visibilitychange', alOcultar);
      window.addEventListener('pagehide', alSalir);
      window.addEventListener('online', alVolverLaRed);
      this.destroyRef.onDestroy(() => {
        document.removeEventListener('visibilitychange', alOcultar);
        window.removeEventListener('pagehide', alSalir);
        window.removeEventListener('online', alVolverLaRed);
      });
    }

    this.destroyRef.onDestroy(() => {
      // Lo que quedó programado se manda igual (el store sigue vivo: es del shell).
      if (this.temporizador) void this.guardarAhora();
      this.destruida = true;
      this.limpiarTemporizadores();
      this.formulario()?.destruir();
      this.store.marcarCambios(this.seccion().slug, false);
    });
  }

  tieneCambiosSinGuardar(): boolean {
    return this.formulario()?.sucio() ?? false;
  }

  /** Guard de la ruta: guarda lo pendiente antes de salir. true = no queda nada sin guardar. */
  async guardarAntesDeSalir(): Promise<boolean> {
    if (!this.tieneCambiosSinGuardar()) return true;
    let ok = await this.guardarAhora();
    // Siguió escribiendo mientras viajaba el primero: uno más.
    if (ok && this.tieneCambiosSinGuardar()) ok = await this.guardarAhora();
    return ok && !this.tieneCambiosSinGuardar();
  }

  /**
   * «Siguiente» (pasos-seccion): guarda lo pendiente y dice si se puede pasar al paso siguiente.
   * Modo aspirante: no, si faltan preguntas de esta sección (se marcan, se resumen arriba y se lleva
   * a la primera) o si no se pudo guardar. Personal: siempre (lo que falta ya se ve en rojo).
   */
  async prepararSiguiente(): Promise<boolean> {
    const f = this.formulario();
    if (!f) return true;
    if (!esModoAspirante()) {
      await this.guardarAntesDeSalir();
      return true;
    }
    // Sin ficha y en una vista que no la crea, aquí no se puede guardar ni exigir nada: se sigue
    // hacia la que la crea (store.primeraIncompleta deja llegar hasta ella).
    if (!this.store.existe() && !this.esLaQueCrea()) return true;
    const guardo = await this.guardarAntesDeSalir();
    if (!guardo) {
      f.marcarTodo();
      if (!this.mensaje()) {
        this.mensaje.set({ tono: 'error', texto: 'Todavía no se guardó lo que escribió. Revise lo marcado en rojo o su conexión.' });
      }
      this.enfocar(f.primerInvalido(true));
      return false;
    }
    const faltan = faltantesQueBloquean(this.seccion(), f.faltantesVivos(null, this.store.formulario()));
    if (!faltan.length) {
      this.mensaje.set(null);
      return true;
    }
    f.marcarTodo();
    const n = faltan.length;
    this.mensaje.set({
      tono: 'error',
      texto: n === 1
        ? 'Para seguir, responda esta pregunta:'
        : `Para seguir, responda estas ${n} preguntas:`,
      detalles: faltan.map((x) => x.etiqueta),
    });
    this.irAFaltante();
    return false;
  }

  /** El adjunto cuenta (tiene pregunta) y falta: se pinta en rojo. */
  adjuntoFalta(a: AdjuntoSeccion): boolean {
    return adjuntoFaltante(a, this.store.adjuntos(), this.store.formulario());
  }

  /** Lleva la vista y el foco a la primera pregunta que falta. */
  irAFaltante(): void {
    const f = this.formulario();
    const id = f?.primerFaltante() ?? (this.seccion().adjuntos?.some((a) => this.adjuntoFalta(a)) ? this.idAdjuntos() : null);
    this.enfocar(id);
  }

  /** Al salir de un campo, lo que estaba esperando se guarda ya (como el v2). */
  alSalirDeCampo(): void {
    if (this.temporizador) void this.guardarAhora();
  }

  /**
   * Guarda YA lo pendiente. true = quedó guardado (o no había nada); false = no se pudo (sin
   * conexión, error del servidor, datos mal escritos o ficha inexistente).
   */
  async guardarAhora(): Promise<boolean> {
    this.limpiarTemporizadores();
    if (this.enVuelo) await this.enVuelo;
    const f = this.formulario();
    if (!f || f.soloLectura || !f.sucio()) return this.nadaQueGuardar();
    if (!this.puedeAutoguardar()) {
      this.estadoGuardado.set('sin-ficha');
      return false;
    }
    if (!f.esGuardable()) {
      f.marcarTodo();
      this.estadoGuardado.set('invalido');
      return false;
    }
    const datos = f.datos();
    if (!Object.keys(datos).length) return this.nadaQueGuardar();
    const valores = f.valoresCambiados();
    const version = f.version();
    this.estadoGuardado.set('guardando');
    const vuelo = this.mandar(f, datos, valores, version);
    this.enVuelo = vuelo;
    try {
      return await vuelo;
    } finally {
      if (this.enVuelo === vuelo) this.enVuelo = null;
    }
  }

  private async mandar(
    f: FormularioSeccion, datos: ReturnType<FormularioSeccion['datos']>, valores: Record<string, unknown>, version: number,
  ): Promise<boolean> {
    try {
      const r = await this.store.guardar(this.seccion().seccionApi ?? this.seccion().slug, datos);
      if (r.pendiente) this.store.recordarEnviadoARevision(valores);
      this.respuestaPropia = this.store.respuesta();
      this.candidatoDelFormulario = this.store.respuesta()?.candidato_id ?? this.candidatoDelFormulario;
      const siguioEscribiendo = f.version() !== version;
      if (f === this.formulario() && !siguioEscribiendo) f.rebasar(this.store.fichaVista() as FichaAspirante | null);
      this.estadoGuardado.set(r.pendiente ? 'enviado' : 'guardado');
      // El resumen de «lo que falta» se va solo cuando ya no falta nada.
      const m = this.mensaje();
      if (m && m.tono === 'error' && !m.detalles?.length) this.mensaje.set(null);
      this.guardado.emit(r);
      if (siguioEscribiendo && !this.destruida) this.programar();
      return true;
    } catch (e) {
      const err = aErrorAspirante(e);
      if (err.status === 0) {
        this.estadoGuardado.set('sin-conexion');
        if (!this.destruida) this.reintento = setTimeout(() => void this.guardarAhora(), REINTENTO_SIN_CONEXION_MS);
        return false;
      }
      const sueltos = err.status === 422 ? f.aplicarErroresServidor(err.errores) : [];
      this.estadoGuardado.set('error');
      this.mensaje.set({ tono: 'error', texto: err.mensaje, detalles: sueltos });
      if (err.status === 422) this.enfocar(f.primerInvalido(true) ?? f.primerInvalido());
      return false;
    }
  }

  private nadaQueGuardar(): true {
    if (this.estadoGuardado() === 'pendiente' || this.estadoGuardado() === 'guardando') this.estadoGuardado.set('al-dia');
    return true;
  }

  private alCambiarFormulario(sucio: boolean): void {
    if (!sucio) {
      this.limpiarTemporizadores();
      const e = this.estadoGuardado();
      if (e === 'pendiente' || e === 'invalido' || e === 'sin-ficha') this.estadoGuardado.set('al-dia');
      return;
    }
    if (this.enVuelo) return; // al volver, `mandar` programa otro si hace falta
    this.programar();
  }

  private programar(): void {
    const f = this.formulario();
    if (!f || f.soloLectura) return;
    if (!this.puedeAutoguardar()) {
      this.estadoGuardado.set('sin-ficha');
      return;
    }
    // Con un dato mal escrito no se manda nada (el rojo ya lo dice); se espera a que lo corrija.
    if (!f.esGuardable()) {
      this.limpiarTemporizadores();
      this.estadoGuardado.set('invalido');
      return;
    }
    if (this.estadoGuardado() !== 'sin-conexion') this.estadoGuardado.set('pendiente');
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = setTimeout(() => {
      this.temporizador = null;
      void this.guardarAhora();
    }, ESPERA_AUTOGUARDADO_MS);
  }

  private limpiarTemporizadores(): void {
    if (this.temporizador) clearTimeout(this.temporizador);
    if (this.reintento) clearTimeout(this.reintento);
    this.temporizador = null;
    this.reintento = null;
  }

  private sincronizar(seccion: SeccionAspirante, respuesta: FichaRespuesta | null, soloLectura: boolean): void {
    // Sin respuesta (cargando o cambiando de aspirante) se deja todo como está: la plantilla oculta el formulario.
    if (!respuesta) return;
    const actual = this.formulario();
    const candidato = respuesta.candidato_id;
    const ficha = this.store.fichaVista();
    if (
      !actual ||
      actual.seccion !== seccion ||
      actual.soloLectura !== soloLectura ||
      this.candidatoDelFormulario !== candidato
    ) {
      actual?.destruir();
      this.limpiarTemporizadores();
      this.formulario.set(
        crearFormularioSeccion(seccion, ficha, { semilla: this.store.semilla(), soloLectura, destroyRef: this.destroyRef }),
      );
      this.candidatoDelFormulario = candidato;
      this.mensaje.set(null);
      this.estadoGuardado.set('al-dia');
      return;
    }
    // La respuesta de nuestro propio guardado ya quedó como base (rebasar): no se recarga encima.
    if (respuesta === this.respuestaPropia) return;
    // Llegó otra versión de la misma ficha: si no hay nada escrito se refresca; si hay cambios, se conservan.
    if (!actual.sucio()) actual.reiniciar(ficha, this.store.semilla());
  }

  private enfocar(id: string | null): void {
    if (!id || typeof document === 'undefined') return;
    setTimeout(() => {
      const el = document.getElementById(id);
      el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      (el as HTMLElement | null)?.focus?.({ preventScroll: true });
    }, 0);
  }
}
