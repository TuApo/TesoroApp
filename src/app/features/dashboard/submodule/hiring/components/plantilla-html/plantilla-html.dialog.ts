import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, PLATFORM_ID, ViewChild, computed, inject, signal,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { take } from 'rxjs';

import {
  DocumentosParametrizadosService,
  type CambioDatoDocumento,
  type RevisionDatosPlantilla,
  type UsuarioDocumento,
} from '../../service/documentos-parametrizados/documentos-parametrizados.service';
import {
  type ControlPlantilla, type PreguntaSiNo, type RespuestaSiNo,
  SELECTOR_SI_NO, leerPreguntas, marcarRespuesta, normalizarSiNo, pintarPendientes, sinResponder,
} from './si-no-plantilla';
import {
  CLAVE_FICHA_TECNICA, conDatosDeReferencias, correccionesParentesco, esFichaTecnica, nombresParaGenero,
  type DatosPersonaReferencias, type SugerenciaReferencia, sugerenciasReferencias,
} from './sugerencia-referencias';
import { GeneroNombresService } from './genero-nombres';
import { ReferenciasPersonaService } from './referencias-persona';

export interface PlantillaHtmlData {
  /** Clave de la plantilla en ms-templates (p. ej. `ficha-tecnica-trabajador`). */
  clave: string;
  titulo: string;
  cedula: string;
  centroCostoId: number;
  /**
   * Quien genera: "Persona que hace Contratación" cuando el contrato no lo trae, testigo 1 del
   * contrato con su documento, y la sede de la que sale el municipio donde se firma.
   */
  usuario?: UsuarioDocumento | null;
  /**
   * Proceso abierto tras dar de baja un contrato. Separa el borrador: lo que se
   * diligenció para el contrato anterior no se reaplica en la contratación nueva.
   */
  turno?: string | null;
  /**
   * El documento requiere la firma del trabajador (lo dice ms-templates en el estado de firma): no
   * se consolida aquí, solo al firmarlo (por correo o en el equipo). Se guarda lo diligenciado
   * —el borrador y, si toca, los datos de la persona— y viaja en la solicitud de firma.
   */
  requiereFirma?: boolean;
  /**
   * Documento YA FIRMADO que se sigue editando (ficha y contrato de foráneos: primero la firma, después
   * los datos). Al guardar, ms-templates lo regenera con la misma firma del trabajador y lo consolida
   * como versión nueva; queda quién cambió qué, con el motivo que se escriba aquí.
   */
  editarFirmado?: boolean;
}

/** Llave del borrador en localStorage. Sin turno tras baja, la de siempre. */
function llaveBorrador(clave: string, cedula: string, centroCostoId: number, turno?: string | null): string {
  return `${BORRADOR_PREFIJO}${clave}:${cedula}:${centroCostoId}${turno ? ':p' + turno : ''}`;
}

/**
 * `guardado`: el PDF quedó en el expediente. `soloDiligenciado`: requiere firma, así que se guardó lo
 * escrito (borrador y datos de la persona) sin consolidar. `undefined` = se canceló.
 */
export type PlantillaHtmlResultado = { guardado: true } | { soloDiligenciado: true }
  | { reconsolidado: true; version: number; cambios: number } | undefined;

/** Código de ms-templates al consolidar un documento que solo entra al expediente al firmarlo. */
export const SE_CONSOLIDA_AL_FIRMAR = 'SE_CONSOLIDA_AL_FIRMAR';

/** Estilos de edición que se inyectan en el documento (solo pantalla; el PDF no los lleva). */
const ESTILOS_EDICION = `
  html, body { background: #e5e7eb; }
  .ph { background: none !important; outline: none !important; }
  .ph-edit { cursor: text; border-radius: 2px; }
  .ph-edit:hover { outline: 1px solid #93c5fd !important; }
  .ph-vacio { background: #fef3c7 !important; outline: 1px dashed #d97706 !important;
              display: inline-block; min-width: 22px; min-height: 1em; }
  .ph-editado { background: #dcfce7 !important; outline: 1px solid #16a34a !important; }
  .ph-edit.chk { cursor: pointer; }
  td.ph-casilla { cursor: pointer; }
  td.ph-casilla:hover { background: #eff6ff !important; }
  /* Preguntas SI/NO: el paréntesis es el radio; la X es la elección (igual que en el PDF). */
  /* Un paréntesis vacío no mide nada de alto: sin tamaño mínimo el clic caía fuera. */
  .ph-radio { cursor: pointer; border-radius: 50%; transition: background .12s;
              display: inline-block; min-width: 1.2em; min-height: 1.2em; vertical-align: middle; text-align: center; }
  .ph-radio .ph-edit { outline: none !important; background: none !important; }
  .ph-radio:hover { background: #dbeafe !important; }
  .ph-radio-falta { background: #fef3c7 !important; outline: 1px dashed #d97706; }
  .ph-radio-elegido { background: #dcfce7 !important; outline: 1px solid #16a34a; font-weight: 700; }
  .ph-radio.ph-radio-fijo { cursor: not-allowed; background: none !important; outline: none; }
  .ph-radio.ph-radio-fijo:hover { background: none !important; }
  .ph-edit:focus { outline: 2px solid #2563eb !important; background: #eff6ff !important; }
  /* Comentario de referencia sugerido: se ve en gris y NO viaja hasta confirmarlo con el ✓. */
  .ph-sug.ph-vacio::before { content: attr(data-sugerencia); color: #6b7280; font-style: italic; }
  .ph-sug.ph-vacio { background: #ede9fe !important; outline: 1px dashed #7c3aed !important; }
  .ph-sug-ok { position: absolute; z-index: 10; font: 700 11px/16px sans-serif; padding: 0 5px;
               border: 0; border-radius: 8px; background: #7c3aed; color: #fff; cursor: pointer; }
  .ph-sug-ok:hover { background: #5b21b6; }
  /* Dato de la persona: lo que se escriba aquí vuelve también a su registro al consolidar. */
  .ph-bd { box-shadow: inset 0 -2px 0 rgba(37, 99, 235, .55); }
  /* Dato que trae la base (ficha técnica): solo lectura. */
  .ph-edit.ph-fijo, .ph-edit.chk.ph-fijo { cursor: default; }
  .ph-edit.ph-fijo:hover { outline: none !important; }
`;

/**
 * Documentos en los que lo que trae la base es solo lectura: solo se escribe en lo que llega
 * vacío (pedido 2026-11-10: "los campos que vengan desde la base de datos no pueden ser
 * editables"). ms-templates dice cuáles son en `bloqueados`.
 */
export const CLAVES_DATO_BASE_FIJO: ReadonlySet<string> = new Set([CLAVE_FICHA_TECNICA]);

const TITULO_FIJO = 'Dato de la base: no se edita en el documento. Si está mal, corrígelo en el registro de la persona y vuelve a abrir el documento.';

/**
 * Borrador de lo diligenciado, por documento y persona, en el navegador: al salir y volver a
 * abrir el documento aparece como se dejó. No genera ni sube nada; eso lo hace "Consolidar".
 */
interface BorradorPlantilla {
  valores: Record<string, string>;
  respuestas: Record<string, RespuestaSiNo>;
  ts: number;
}
const BORRADOR_PREFIJO = 'plantilla-html-borrador:';
/** Un borrador más viejo que esto se descarta (y se limpia al abrir cualquier documento). */
const BORRADOR_VIGENCIA_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Lo diligenciado en el borrador de un documento, tal como viaja a ms-templates al generar:
 * expresión -> texto y, para las preguntas SI/NO, campo -> respuesta. Vacío si no hay borrador.
 * Lo usa "Solicitar firma" para mandar a firmar los documentos como se dejaron.
 */
export function valoresDelBorrador(clave: string, cedula: string, centroCostoId: number, turno?: string | null): Record<string, string> {
  try {
    const raw = localStorage.getItem(llaveBorrador(clave, cedula, centroCostoId, turno));
    if (!raw) return {};
    const b = JSON.parse(raw) as BorradorPlantilla;
    if (Date.now() - (b.ts ?? 0) > BORRADOR_VIGENCIA_MS) return {};
    return { ...(b.valores ?? {}), ...(b.respuestas ?? {}) };
  } catch {
    return {};
  }
}

/**
 * Agrega valores (expresión -> texto) al borrador de un documento, como si se hubieran escrito
 * en él. Lo usa el envío a firma para dejar los comentarios de referencias confirmados ahí.
 */
export function agregarAlBorrador(clave: string, cedula: string, centroCostoId: number, turno: string | null | undefined,
                                  valores: Record<string, string>): void {
  const llave = llaveBorrador(clave, cedula, centroCostoId, turno);
  try {
    const raw = localStorage.getItem(llave);
    const b = raw ? JSON.parse(raw) as BorradorPlantilla : null;
    const vigente = b && Date.now() - (b.ts ?? 0) <= BORRADOR_VIGENCIA_MS ? b : null;
    const nuevo: BorradorPlantilla = {
      valores: { ...(vigente?.valores ?? {}), ...valores },
      respuestas: vigente?.respuestas ?? {},
      ts: Date.now(),
    };
    localStorage.setItem(llave, JSON.stringify(nuevo));
  } catch { /* sin almacenamiento no se recuerda; el envío usa los valores que se le pasan */ }
}

/**
 * Quita del borrador de un documento las expresiones dadas. El envío a firma de la ficha técnica
 * lo usa con los `bloqueados` de la vista: un borrador de antes del 2026-11-10 puede traer
 * escrito encima de un dato de la base, y ya no se deja cambiar.
 */
export function quitarDelBorrador(clave: string, cedula: string, centroCostoId: number, turno: string | null | undefined,
                                  exprs: Iterable<string>): void {
  const llave = llaveBorrador(clave, cedula, centroCostoId, turno);
  try {
    const raw = localStorage.getItem(llave);
    if (!raw) return;
    const b = JSON.parse(raw) as BorradorPlantilla;
    const valores = { ...(b.valores ?? {}) };
    let quitados = 0;
    for (const e of exprs) {
      if (e in valores) {
        delete valores[e];
        quitados++;
      }
    }
    if (quitados) localStorage.setItem(llave, JSON.stringify({ ...b, valores }));
  } catch { /* sin almacenamiento no hay borrador que limpiar */ }
}

/** Cómo se llama en pantalla cada dato de la temporal que puede faltar (`faltan_temporal`). */
const DATO_TEMPORAL: Readonly<Record<string, string>> = {
  nit: 'NIT',
  representante_legal_nombre: 'nombre del representante legal',
  representante_legal_tipo_doc: 'tipo de documento del representante legal',
  representante_legal_documento: 'número de documento del representante legal',
  direccion_coordinador: 'dirección del coordinador',
};

/**
 * Documento HTML de la plantilla (ficha técnica, contrato…) pintado con los datos de la
 * persona, para COMPLETAR A MANO lo que falta.
 *
 * ms-templates devuelve el documento con cada campo marcado (`span.ph-edit[data-expr]`,
 * los que no tienen dato con `ph-vacio`). Aquí se vuelven editables: los de texto se
 * escriben, las casillas se marcan con un clic. Una expresión que aparece varias veces se
 * actualiza en todas. Al guardar, ms-templates genera el PDF con Chromium usando lo escrito
 * y lo deja en gestión documental.
 */
@Component({
  selector: 'app-plantilla-html-dialog',
  standalone: true,
  imports: [MatDialogModule, MatButtonModule, MatIconModule],
  templateUrl: './plantilla-html.dialog.html',
  styleUrls: ['./plantilla-html.dialog.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlantillaHtmlDialogComponent {
  readonly data = inject<PlantillaHtmlData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<PlantillaHtmlDialogComponent, PlantillaHtmlResultado>>(MatDialogRef);
  private readonly docs = inject(DocumentosParametrizadosService);
  private readonly generos = inject(GeneroNombresService);
  private readonly referenciasPersona = inject(ReferenciasPersonaService);
  /** Referencias y experiencias de la persona en ms-hr: lo que la frase de cada comentario necesita. */
  private refsPersona: DatosPersonaReferencias = {};
  private readonly destroyRef = inject(DestroyRef);
  readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  @ViewChild('marco') set marco(el: ElementRef<HTMLIFrameElement> | undefined) {
    this.iframe = el?.nativeElement;
    this.pintar();
  }
  private iframe?: HTMLIFrameElement;
  private html: string | null = null;

  readonly cargando = signal(true);
  readonly guardando = signal(false);
  /**
   * Requiere la firma del trabajador: «Consolidar» pasa a «Guardar» y no deja el PDF en el expediente
   * (pedido del usuario 2026-11-11: solo se consolidan los predeterminados y lo que se firma). Si la
   * pantalla no lo sabía, el 409 SE_CONSOLIDA_AL_FIRMAR de ms-templates lo enciende.
   */
  readonly requiereFirma = signal(false);
  /** Motivo del cambio de un documento ya firmado (queda en el historial y en la hoja de cambios del PDF). */
  readonly motivo = signal('');
  readonly error = signal<string | null>(null);
  readonly campos = signal(0);
  readonly vacios = signal(0);
  readonly editados = signal(0);
  /**
   * Datos de la temporal que el documento necesita y no están cargados (NIT, representante
   * legal…). Se ve el documento, pero no se guarda: ms-templates respondería 409.
   */
  readonly faltanTemporal = signal<string[]>([]);
  readonly faltanTemporalTexto = computed(() => this.faltanTemporal().map((c) => DATO_TEMPORAL[c] ?? c.replace(/_/g, ' ')).join(', '));

  /** Preguntas SI/NO (radio obligatorio): sin responderlas todas no se guarda. */
  readonly preguntas = signal<PreguntaSiNo[]>([]);
  readonly sinResponder = computed(() => sinResponder(this.preguntas()));
  private controles: ControlPlantilla[] = [];
  private docIframe?: Document;

  /** Expresiones cuyo dato vive en el registro de la persona (llenado bilateral). */
  private guardables = new Set<string>();
  readonly hayGuardables = signal(false);

  /** Expresiones con dato de la base que no se dejan editar (solo en CLAVES_DATO_BASE_FIJO). */
  private bloqueados = new Set<string>();
  readonly hayBloqueados = signal(false);

  /**
   * Confirmación antes de consolidar cuando lo escrito toca los datos de la persona: qué se
   * guarda, qué dato existente se reemplaza y qué no se puede guardar (solo queda en el PDF).
   */
  readonly revision = signal<RevisionDatosPlantilla | null>(null);
  readonly aGuardar = computed(() => (this.revision()?.cambios ?? []).filter((c) => c.estado === 'GUARDAR'));
  readonly noSeGuardan = computed(() => [
    ...(this.revision()?.cambios ?? []).filter((c) => c.estado === 'NO_SE_GUARDA')
      .map((c) => ({ etiqueta: this.etiqueta(c), motivo: c.motivo ?? '' })),
    ...(this.revision()?.solo_documento ?? []),
  ]);

  /**
   * Comentarios de referencias sugeridos y sin confirmar (ver sugerencia-referencias.ts). Quien
   * llama a la referencia confirma con el ✓ (o escribe lo que le dijeron); sin confirmar no salen.
   */
  private sugerencias = new Map<string, { texto: string; boton: HTMLButtonElement }>();
  readonly sugeridas = signal(0);
  /** Comentarios obligatorios vacíos (sugeridos o borrados a mano): sin ellos no se consolida. */
  readonly faltanComentarios = signal(0);

  /** Lo escrito a mano: expresión -> texto. Es lo que viaja al generar. */
  private readonly valores = new Map<string, string>();
  /** Valor con el que llegó cada expresión: volver a él deshace el cambio. */
  private readonly originales = new Map<string, string>();

  private readonly claveBorrador =
    llaveBorrador(this.data.clave, this.data.cedula, this.data.centroCostoId, this.data.turno);
  /** Mientras se reaplica el borrador no se vuelve a escribir en él. */
  private restaurando = false;

  /** Texto comparable: sin espacios duros ni espacios a los lados. */
  private normalizar(t: string | null | undefined): string {
    return (t ?? '').replace(/ /g, ' ').trim();
  }

  constructor() {
    this.requiereFirma.set(!!this.data.requiereFirma);
    this.docs.vistaPlantilla(this.data.clave, this.data.cedula, this.data.centroCostoId, this.data.usuario)
      .pipe(take(1))
      .subscribe({
        next: (v) => {
          this.html = v.html;
          this.campos.set(v.campos);
          this.vacios.set(v.vacios);
          this.faltanTemporal.set(v.faltan_temporal ?? []);
          this.controles = v.controles ?? [];
          this.guardables = new Set(v.guardables ?? []);
          this.hayGuardables.set(this.guardables.size > 0);
          this.bloqueados = new Set(CLAVES_DATO_BASE_FIJO.has(this.data.clave) ? (v.bloqueados ?? []) : []);
          this.hayBloqueados.set(this.bloqueados.size > 0);
          this.cargando.set(false);
          this.pintar();
        },
        error: (e) => {
          this.cargando.set(false);
          this.error.set(e?.error?.error || e?.error?.mensaje || 'No se pudo cargar la plantilla con los datos de la persona.');
        },
      });
  }

  /** Mete el documento en el iframe cuando ya están los dos: el HTML y el iframe. */
  private pintar(): void {
    const f = this.iframe;
    if (!f || this.html == null || f.dataset['pintado'] === '1') return;
    f.dataset['pintado'] = '1';
    f.addEventListener('load', () => this.preparar(), { once: true });
    // Propiedad del DOM y no binding: Angular sanearía `srcdoc` y se llevaría los estilos.
    f.srcdoc = this.html;
  }

  private preparar(): void {
    const doc = this.iframe?.contentDocument;
    if (!doc) return;
    const estilo = doc.createElement('style');
    estilo.textContent = ESTILOS_EDICION;
    doc.head.appendChild(estilo);
    this.docIframe = doc;

    // Preguntas SI/NO: un clic en su casilla la contesta y desmarca la otra (radio).
    this.preguntas.set(leerPreguntas(doc, this.controles));
    for (const p of this.preguntas()) if (p.valor) marcarRespuesta(doc, p.campo, p.valor);
    for (const s of Array.from(doc.querySelectorAll<HTMLElement>(SELECTOR_SI_NO))) {
      const campo = s.dataset['campo'] ?? '';
      const opcion = normalizarSiNo(s.dataset['opcion']);
      const blanco = (s.closest('.mk') as HTMLElement | null) ?? s;
      // Las fijas las contesta la base (p. ej. plan funeral = lo elegido en Contratación).
      if (this.preguntas().some((p) => p.campo === campo && p.fijo)) {
        blanco.title = 'Lo trae Contratación: se cambia allí, no en el documento';
        continue;
      }
      blanco.title = `Marcar ${opcion ?? ''}`;
      if (opcion) blanco.addEventListener('click', () => this.responder(campo, opcion));
    }
    pintarPendientes(doc, this.preguntas());

    for (const s of Array.from(doc.querySelectorAll<HTMLElement>('span.ph-edit[data-expr]'))) {
      const expr = s.dataset['expr'] ?? '';
      if (s.dataset['control'] === 'si_no') continue;
      if (!this.originales.has(expr)) this.originales.set(expr, this.normalizar(s.textContent));
      if (this.bloqueados.has(expr)) {
        // Dato de la base: se ve, pero no se escribe ni se marca (las casillas de un campo con
        // dato tampoco, para no marcar la opción contraria a la de la base).
        s.classList.add('ph-fijo');
        s.title = TITULO_FIJO;
        continue;
      }
      if (this.guardables.has(expr)) s.classList.add('ph-bd');
      if (s.classList.contains('chk')) {
        // Una casilla vacía no ocupa nada: el clic vale en toda su celda si es lo único que tiene.
        const td = s.closest('td');
        const blanco = td && td.querySelectorAll('span.ph-edit').length === 1 ? td : s;
        blanco.classList.add('ph-casilla');
        blanco.title = 'Clic para marcar o desmarcar';
        blanco.addEventListener('click', () => this.cambiar(doc, expr, (s.textContent ?? '').trim() ? '' : 'X'));
        continue;
      }
      s.setAttribute('contenteditable', 'plaintext-only');
      if (s.contentEditable !== 'plaintext-only') s.setAttribute('contenteditable', 'true');
      s.spellcheck = false;
      s.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') ev.preventDefault(); });
      s.addEventListener('input', () => this.cambiar(doc, expr, s.textContent ?? '', s));
    }
    this.restaurarBorrador(doc);
    // Los estilos de edición (recuadro de los vacíos) cambian anchos: se vuelve a medir.
    this.ajustar(doc);
    void this.ajustarGeneros(doc);
  }

  /**
   * Género de las referencias (ver genero-nombres.ts): pregunta a la IA y, con eso, (1) corrige
   * los parentescos con "@" del Excel viejo ("HERMAN@" -> "HERMANA"), que quedan como editados y
   * al consolidar se proponen para guardar en ms-hr, y (2) en la ficha técnica pinta las
   * sugerencias de comentarios. Sin respuesta de la IA, el género sale por la terminación del nombre.
   */
  private async ajustarGeneros(doc: Document): Promise<void> {
    const dato = (p: string) => this.valores.get(p) ?? this.originales.get(p) ?? '';
    const esFicha = esFichaTecnica(this.data.clave);
    // Mientras responde la IA, los comentarios vacíos ya cuentan como faltantes (no se consolida).
    if (esFicha) this.contarComentarios();
    const hayArroba = Object.keys(correccionesParentesco(dato)).length > 0;
    if (!esFicha && !hayArroba) return;
    const [, refs] = await Promise.all([
      this.generos.resolver(nombresParaGenero(dato)),
      esFicha ? this.referenciasPersona.cargar(this.data.cedula) : Promise.resolve({}),
    ]);
    this.refsPersona = refs;
    if (this.docIframe !== doc) return;
    for (const [expr, valor] of Object.entries(correccionesParentesco(dato))) {
      if (!this.valores.has(expr)) this.cambiar(doc, expr, valor);
    }
    if (esFicha) this.sugerirReferencias(doc);
  }

  /** Pinta la sugerencia en los comentarios de referencias vacíos, con su ✓ para confirmarla. */
  private sugerirReferencias(doc: Document): void {
    const dato = conDatosDeReferencias((p: string) => this.valores.get(p) ?? this.originales.get(p) ?? '', this.refsPersona);
    const vacios = [...this.originales].filter(([e, v]) => !v && !this.valores.get(e)).map(([e]) => e);
    const lista: SugerenciaReferencia[] = sugerenciasReferencias(vacios, dato, this.data.cedula);
    const win = doc.defaultView;
    for (const { expr, texto } of lista) {
      const spans = Array.from(doc.querySelectorAll<HTMLElement>('span.ph-edit[data-expr]'))
        .filter((s) => s.dataset['expr'] === expr);
      if (!spans.length) continue;
      for (const s of spans) {
        s.classList.add('ph-sug');
        s.dataset['sugerencia'] = texto;
        s.title = 'Sugerencia: confírmala con ✓ después de llamar a la referencia, o escribe lo que te dijo';
        // La sugerencia se pinta con ::before y el ajuste de la carga ya pasó: sin volver a ajustar,
        // un comentario largo se salía de la celda aunque al confirmarlo sí se achicaba (2026-11-12).
        this.ajustar(doc, s);
      }
      const r = spans[0].getBoundingClientRect();
      const boton = doc.createElement('button');
      boton.type = 'button';
      boton.className = 'ph-sug-ok';
      boton.textContent = '✓';
      boton.title = 'Confirmar: la referencia dijo esto';
      boton.style.left = `${r.right + (win?.scrollX ?? 0) + 3}px`;
      boton.style.top = `${r.top + (win?.scrollY ?? 0) + (r.height - 16) / 2}px`;
      boton.addEventListener('click', () => this.cambiar(doc, expr, texto));
      doc.body.appendChild(boton);
      this.sugerencias.set(expr, { texto, boton });
    }
    this.sugeridas.set(this.sugerencias.size);
    this.contarComentarios();
  }

  private contarComentarios(): void {
    if (!esFichaTecnica(this.data.clave)) return;
    const dato = (p: string) => this.valores.get(p) ?? this.originales.get(p) ?? '';
    const vacios = [...this.originales.keys()].filter((e) => !dato(e).trim());
    this.faltanComentarios.set(sugerenciasReferencias(vacios, dato, this.data.cedula).length);
  }

  /** Confirma de una vez todos los comentarios sugeridos que siguen pendientes. */
  confirmarSugeridas(): void {
    const doc = this.docIframe;
    if (!doc) return;
    for (const [expr, { texto }] of [...this.sugerencias]) this.cambiar(doc, expr, texto);
  }

  /** Lo confirmado o escrito a mano reemplaza la sugerencia: se quita el ✓. */
  private quitarSugerencia(doc: Document, expr: string): void {
    const sug = this.sugerencias.get(expr);
    if (!sug) return;
    sug.boton.remove();
    this.sugerencias.delete(expr);
    for (const s of Array.from(doc.querySelectorAll<HTMLElement>('span.ph-sug'))) {
      if (s.dataset['expr'] !== expr) continue;
      s.classList.remove('ph-sug');
      delete s.dataset['sugerencia'];
      s.removeAttribute('title');
    }
    this.sugeridas.set(this.sugerencias.size);
  }

  /** Reaplica lo que se diligenció la última vez (solo campos que siguen en el documento). */
  private restaurarBorrador(doc: Document): void {
    const b = this.leerBorrador();
    if (!b) return;
    // Lo bloqueado tampoco: un borrador viejo puede traer algo escrito encima del dato de la base.
    const exprs = new Set([...this.originales.keys()].filter((e) => !this.bloqueados.has(e)));
    // Una pregunta fija no se reaplica: el borrador puede traer una respuesta vieja.
    const campos = new Set(this.preguntas().filter((p) => !p.fijo).map((p) => p.campo));
    this.restaurando = true;
    try {
      for (const [expr, v] of Object.entries(b.valores ?? {})) if (exprs.has(expr)) this.cambiar(doc, expr, v);
      for (const [campo, v] of Object.entries(b.respuestas ?? {})) {
        const r = normalizarSiNo(v);
        if (r && campos.has(campo)) this.responder(campo, r);
      }
    } finally {
      this.restaurando = false;
    }
  }

  private leerBorrador(): BorradorPlantilla | null {
    try {
      const ahora = Date.now();
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (!k?.startsWith(BORRADOR_PREFIJO) || k === this.claveBorrador) continue;
        const ts = (JSON.parse(localStorage.getItem(k) ?? '{}') as Partial<BorradorPlantilla>).ts ?? 0;
        if (ahora - ts > BORRADOR_VIGENCIA_MS) localStorage.removeItem(k);
      }
      const raw = localStorage.getItem(this.claveBorrador);
      if (!raw) return null;
      const b = JSON.parse(raw) as BorradorPlantilla;
      return ahora - (b.ts ?? 0) > BORRADOR_VIGENCIA_MS ? null : b;
    } catch {
      return null;
    }
  }

  private guardarBorrador(): void {
    if (this.restaurando || !this.isBrowser) return;
    const respuestas: Record<string, RespuestaSiNo> = {};
    for (const p of this.preguntas()) if (p.valor) respuestas[p.campo] = p.valor;
    const b: BorradorPlantilla = { valores: Object.fromEntries(this.valores), respuestas, ts: Date.now() };
    try {
      localStorage.setItem(this.claveBorrador, JSON.stringify(b));
    } catch { /* sin almacenamiento el documento funciona igual, solo no se recuerda */ }
  }

  /** Letra del dato que no cabe en su celda, igual que en el PDF (script de ms-templates). */
  private ajustar(doc: Document, el?: HTMLElement): void {
    const win = doc.defaultView as (Window & { ajustarDatosExcel?: (el?: HTMLElement) => unknown }) | null;
    try { win?.ajustarDatosExcel?.(el); } catch { /* sin ajuste se ve igual que antes */ }
  }

  /**
   * Aplica el valor a todas las apariciones de la expresión y recuenta.
   *
   * Si el valor vuelve a ser el original, el cambio se deshace: deja de viajar al generar
   * y se quita el verde. Antes quedaba marcado aunque se borrara lo escrito.
   */
  private cambiar(doc: Document, expr: string, valor: string, origen?: HTMLElement): void {
    const limpio = valor.replace(/\u00a0/g, ' ');
    const esOriginal = this.normalizar(limpio) === (this.originales.get(expr) ?? '');
    if (esOriginal) this.valores.delete(expr);
    else this.valores.set(expr, limpio.trim());
    if (limpio.trim()) this.quitarSugerencia(doc, expr);
    const todas = Array.from(doc.querySelectorAll<HTMLElement>('span.ph-edit[data-expr]'));
    for (const s of todas) {
      if (s.dataset['expr'] !== expr) continue;
      if (s !== origen) s.textContent = limpio;
      // Una casilla sin marcar no es un dato que falte.
      s.classList.toggle('ph-vacio', !limpio.trim() && !s.classList.contains('chk'));
      s.classList.toggle('ph-editado', !esOriginal);
      this.ajustar(doc, s);
    }
    this.vacios.set(todas.filter((s) => !s.classList.contains('chk') && !(s.textContent ?? '').trim()).length);
    this.editados.set(this.valores.size);
    this.contarComentarios();
    this.guardarBorrador();
  }

  /** Contesta una pregunta SI/NO con un clic en su paréntesis: X en el elegido, el otro vacío. */
  responder(campo: string, valor: RespuestaSiNo): void {
    if (this.preguntas().some((p) => p.campo === campo && p.fijo)) return;
    this.preguntas.update((ps) => ps.map((p) => (p.campo === campo ? { ...p, valor } : p)));
    if (this.docIframe) {
      marcarRespuesta(this.docIframe, campo, valor);
      pintarPendientes(this.docIframe, this.preguntas());
    }
    this.guardarBorrador();
  }

  /**
   * Consolidar. Si lo escrito toca los datos de la persona, primero se revisa (sin escribir) y
   * se pide confirmación con la lista de lo que se guarda y lo que se reemplaza.
   */
  guardar(): void {
    if (this.guardando() || this.cargando() || this.faltanTemporal().length || this.sinResponder().length || this.faltanComentarios()) return;
    const valores = this.valoresAEnviar();
    const tocaDatos = Object.keys(valores).some((k) => this.guardables.has(k));
    if (!tocaDatos) {
      // Requiere firma y no toca datos de la persona: lo diligenciado ya está en el borrador (se
      // guarda en cada cambio) y de ahí lo toma la solicitud de firma. No hay nada que enviar.
      if (this.requiereFirma()) {
        this.guardarBorrador();
        this.ref.close({ soloDiligenciado: true });
        return;
      }
      this.consolidar(valores, false);
      return;
    }
    this.guardando.set(true);
    this.error.set(null);
    this.docs.revisarDatosPlantilla(this.data.clave, this.data.cedula, this.data.centroCostoId, valores, this.data.usuario)
      .pipe(take(1))
      .subscribe({
        next: (r) => {
          this.guardando.set(false);
          if (r.guardar > 0 || r.no_se_guarda > 0) this.revision.set(r);
          else this.consolidar(valores, false);
        },
        error: (e) => {
          this.guardando.set(false);
          this.error.set(e?.error?.error || 'No se pudieron revisar los datos de la persona. No se guardó nada.');
        },
      });
  }

  /** Desde la confirmación: guarda los datos (reemplazando lo que se mostró) y el documento. */
  confirmarDatos(): void {
    const r = this.revision();
    this.revision.set(null);
    this.consolidar(this.valoresAEnviar(), (r?.sobrescribe ?? 0) > 0);
  }

  volverDeRevision(): void {
    this.revision.set(null);
  }

  /** Nombre del campo para la pantalla: el del documento o, si no, la columna. */
  etiqueta(c: CambioDatoDocumento): string {
    return c.etiqueta || c.campo.replace(/_/g, ' ');
  }

  private valoresAEnviar(): Record<string, string> {
    // Las respuestas SI/NO viajan con el campo como clave; ms-templates pone la X.
    const valores: Record<string, string> = Object.fromEntries(this.valores);
    for (const p of this.preguntas()) if (p.valor) valores[p.campo] = p.valor;
    return valores;
  }

  private consolidar(valores: Record<string, string>, confirmarSobrescritura: boolean): void {
    if (this.data.editarFirmado) {
      this.reconsolidarFirmado(valores, confirmarSobrescritura);
      return;
    }
    this.guardando.set(true);
    this.error.set(null);
    // Con firma requerida solo se guardan los datos de la persona: el PDF no va al expediente.
    const persistir = !this.requiereFirma();
    this.docs.generarPlantilla(this.data.clave, this.data.cedula, this.data.centroCostoId,
      valores, persistir, this.data.usuario, { guardar: true, confirmarSobrescritura })
      .pipe(take(1))
      .subscribe({
        next: () => {
          if (!persistir) this.guardarBorrador();
          this.ref.close(persistir ? { guardado: true } : { soloDiligenciado: true });
        },
        error: async (e) => {
          this.guardando.set(false);
          // La respuesta es un Blob (se pidió PDF): el error JSON viene dentro.
          let msg = 'No se pudo generar ni guardar el documento.';
          try {
            const txt = e?.error instanceof Blob ? await e.error.text() : '';
            const cuerpo = txt ? JSON.parse(txt) : null;
            // Otro cambio entró entre la revisión y el guardado: se vuelve a pedir confirmación.
            if (cuerpo?.codigo === 'DATOS_SOBRESCRIBEN' && cuerpo.revision) {
              this.revision.set(cuerpo.revision as RevisionDatosPlantilla);
              return;
            }
            // Solo entra al expediente al firmarlo: el botón pasa a «Guardar» y se explica.
            if (cuerpo?.codigo === SE_CONSOLIDA_AL_FIRMAR) this.requiereFirma.set(true);
            msg = cuerpo?.error || msg;
          } catch { /* se deja el mensaje genérico */ }
          this.error.set(msg);
        },
      });
  }

  /**
   * Documento ya firmado: se regenera con lo de ahora, se le vuelve a poner la misma firma y queda como
   * versión nueva en el expediente, con quién cambió qué. Si no cambió nada, el servidor lo dice.
   */
  private reconsolidarFirmado(valores: Record<string, string>, confirmarSobrescritura: boolean): void {
    this.guardando.set(true);
    this.error.set(null);
    const tocaDatos = Object.keys(valores).some((k) => this.guardables.has(k));
    this.docs.editarFirmado(this.data.clave, this.data.cedula, this.data.centroCostoId, valores, this.data.usuario,
      { motivo: this.motivo(), guardar: tocaDatos, confirmarSobrescritura })
      .pipe(take(1))
      .subscribe({
        next: (r) => {
          this.guardarBorrador();
          this.ref.close({ reconsolidado: true, version: r.version, cambios: r.cambios?.length ?? 0 });
        },
        error: (e) => {
          this.guardando.set(false);
          const cuerpo = e?.error;
          if (cuerpo?.codigo === 'DATOS_SOBRESCRIBEN' && cuerpo.revision) {
            this.revision.set(cuerpo.revision as RevisionDatosPlantilla);
            return;
          }
          this.error.set(cuerpo?.error || cuerpo?.message || 'No se pudo re-consolidar el documento firmado.');
        },
      });
  }

  cancelar(): void {
    this.ref.close();
  }
}
