import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { KeyValuePipe } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Observable, Subscription } from 'rxjs';

import { FincoreContexto } from '../../core/fincore-contexto.service';
import {
  Alcance, DetalleAdaptada, DetalleNativa, Diff, Familia, FamiliaResumen, HallazgoPlantilla, NuevaVersion, PlantillasApi,
  ResultadoImportacion, ResumenPlantilla, UsuarioFincore, VersionPlantilla, VistaPrevia,
} from '../../core/plantillas-api.service';

type ModoEditor = 'crear' | 'version' | 'editar';
type AccionMotivo = 'rechazar' | 'retirar';

interface Editor {
  modo: ModoEditor;
  plantillaId: string | null;
  versionId: string | null;
  familia: Familia;
  codigo: string;
  nombre: string;
  descripcion: string;
  alcance: Alcance;
  validFrom: string;
  validTo: string;
  fuente: string;
  fuenteUrl: string;
  fuenteConsultadaEn: string;
  motivo: string;
  contenido: string;
  muestra: string;
  oroSalida: string;
}

const ETIQUETA_ESTADO: Record<string, string | undefined> = {
  BORRADOR: 'Borrador', PENDIENTE_VALIDACION: 'Pendiente de validación', VIGENTE: 'Vigente', RETIRADA: 'Retirada',
};

const ETIQUETA_ACCION: Record<string, string | undefined> = {
  CREAR_PLANTILLA: 'Crea la plantilla', AGREGAR_VERSION: 'Agrega una versión', YA_EXISTE: 'Ya existe (se omite)',
};

function hoy(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const FAMILIAS: readonly string[] = ['ARCHIVO_PLANO', 'XML_ELECTRONICO', 'CORREO', 'DOCUMENTO_PDF', 'ASIENTO', 'HOMOLOGACION', 'DECLARACION',
  'IMPORTACION', 'PROVEEDOR', 'REPORTE', 'EMPRESA', 'PROMPT_IA'];
const MAX_ANIDADO_SANGRIA = 200;
/** Del archivo tal como viene: el servidor aplica sus topes de 2 MB y 256 KB sobre el texto compacto, y admite hasta 4 veces eso sangrado. */
const MAX_ARCHIVO = { contenido: 8 * 1024 * 1024, muestra: 1024 * 1024, oroSalida: 8 * 1024 * 1024 };

/**
 * Reindenta JSON sin interpretarlo. Pasarlo por JSON.parse cambiaría lo que la plantilla declara (1.10 → 1.1, enteros
 * largos, claves numéricas reordenadas o repetidas) y con eso su hash y su prueba de oro. Si no es JSON válido, no lo toca.
 */
function bonito(texto: string | null | undefined): string {
  if (!texto) return '';
  if (errorJson(texto, false)) return texto;
  const salto = (n: number) => '\n' + '  '.repeat(n);
  let out = '', nivel = 0, maximo = 0;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (c === '"') {
      const ini = i;
      for (i++; texto[i] !== '"'; i++) if (texto[i] === '\\') i++;
      out += texto.slice(ini, i + 1);
    } else if (c === '{' || c === '[') {
      let j = i + 1;
      while (/\s/.test(texto[j])) j++;
      if (texto[j] === '}' || texto[j] === ']') {
        out += c + texto[j];
        i = j;
      } else {
        out += c + salto(++nivel);
        maximo = Math.max(maximo, nivel);
        if (maximo > MAX_ANIDADO_SANGRIA) return texto;
      }
    } else if (c === '}' || c === ']') {
      out += salto(--nivel) + c;
    } else if (c === ',') {
      out += c + salto(nivel);
    } else if (c === ':') {
      out += ': ';
    } else if (!/\s/.test(c)) {
      out += c;
    }
  }
  return out;
}

/** Codificación que declara la definición; la salida esperada se compara como texto ya decodificado. */
function codificacionDe(contenido: string): string {
  try {
    const d = JSON.parse(contenido) as { codificacion?: string; encoding?: string };
    return d.codificacion ?? d.encoding ?? 'utf-8';
  } catch {
    return 'utf-8';
  }
}

/** null si el texto es JSON válido (o está vacío y no es obligatorio); si no, el error en español. */
function errorJson(texto: string, obligatorio: boolean, objeto = false): string | null {
  if (!texto.trim()) return obligatorio ? 'Obligatorio' : null;
  try {
    const v = JSON.parse(texto);
    if (objeto && (v === null || typeof v !== 'object' || Array.isArray(v))) return 'Debe ser un objeto: {"contexto": {…}, "colecciones": {…}}';
    return null;
  } catch (e) {
    const pos = /position (\d+)/.exec((e as Error).message);
    if (!pos) return 'JSON inválido';
    const hasta = texto.substring(0, Number(pos[1]));
    return `JSON inválido en la línea ${hasta.split('\n').length}, columna ${hasta.length - hasta.lastIndexOf('\n')}`;
  }
}

function mensaje(e: unknown, defecto: string): string {
  const x = e as { status?: number; error?: { message?: string } | string | null };
  if (x?.status === 0) return 'No hay conexión con el servicio de contabilidad';
  if (x?.status === 404) return 'No existe en la empresa actual';
  if (x?.error && typeof x.error === 'object' && x.error.message) return x.error.message;
  if (typeof x?.error === 'string' && x.error) return x.error;
  if (x?.status === 403) return 'No tiene permiso para hacer esto';
  return defecto;
}

function guardarArchivo(blob: Blob, nombre: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function base64ABytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Registro de plantillas (ADR-018): todas las familias en un solo lugar. Las nativas se crean, versionan, comparan,
 * aprueban y retiran aquí; las adaptadas (pagos, reportes, exógena, homologación, migración, nómina, paquetes,
 * prompts) se ven en solo lectura y se editan en su pantalla. Toda vista previa sale MARCADA y con datos sintéticos:
 * esta pantalla nunca entrega un archivo operativo.
 */
@Component({
  selector: 'app-fin-plantillas',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, KeyValuePipe],
  templateUrl: './plantillas.html',
  styleUrls: ['../../styles/fin-comun.css', './plantillas.css'],
})
export class Plantillas {
  private api = inject(PlantillasApi);
  private ctx = inject(FincoreContexto);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private sanitizer = inject(DomSanitizer);

  readonly etiquetaEstado = ETIQUETA_ESTADO;
  /** keyvalue sin reordenar: las columnas en el orden en que las manda el servidor. */
  readonly sinOrden = (): number => 0;
  readonly etiquetaAccion = ETIQUETA_ACCION;

  readonly familias = signal<FamiliaResumen[]>([]);
  readonly familia = signal<Familia | null>(null);
  readonly filas = signal<ResumenPlantilla[]>([]);
  readonly filtro = signal('');
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);
  readonly ocupado = signal<string | null>(null);
  readonly revisandoPaquete = signal(false);

  readonly seleccion = signal<ReadonlySet<string>>(new Set());
  readonly sel = signal<ResumenPlantilla | null>(null);
  readonly nativa = signal<DetalleNativa | null>(null);
  readonly adaptada = signal<DetalleAdaptada | null>(null);
  readonly errorDetalle = signal<string | null>(null);

  readonly previa = signal<VistaPrevia | null>(null);
  readonly previaTitulo = signal('');
  readonly previaPdf = signal<SafeResourceUrl | null>(null);
  private previaUrl: string | null = null;

  /** Toda petición de lectura se cancela al pedir otra: una respuesta atrasada no pinta datos de otra plantilla o empresa. */
  private subFamilias?: Subscription;
  private subLista?: Subscription;
  private subDetalle?: Subscription;
  private subPrevia?: Subscription;
  private subImport?: Subscription;
  private subAccion?: Subscription;
  private subUsuario?: Subscription;
  private avisoTemporizador?: ReturnType<typeof setTimeout>;

  readonly usuario = signal<UsuarioFincore | null>(null);
  readonly esAdmin = computed(() => this.usuario()?.es_admin === true);
  readonly motivoNoAdmin = 'Solo un administrador de Contabilidad (roles ADMIN o GERENCIA) puede hacerlo';
  readonly soloLectura = computed(() => this.usuario()?.solo_lectura === true);
  readonly motivoSoloLectura = 'Su rol en esta empresa es de solo lectura: puede consultar, no registrar ni aprobar';
  /** Para lo que exige administrador: por qué no puede, o '' si puede. */
  readonly motivoAdmin = computed(() => (this.soloLectura() ? this.motivoSoloLectura : this.esAdmin() ? '' : this.motivoNoAdmin));

  private campoMotivo = viewChild<ElementRef<HTMLInputElement>>('campoMotivo');
  private panelImportar = viewChild<ElementRef<HTMLElement>>('panelImportar');
  private panelEditor = viewChild<ElementRef<HTMLElement>>('panelEditor');
  private panelDetalle = viewChild<ElementRef<HTMLElement>>('panelDetalle');
  private panelPrevia = viewChild<ElementRef<HTMLElement>>('panelPrevia');

  readonly requisitos = signal<{ versionId: string; lista: HallazgoPlantilla[] } | null>(null);
  readonly paraComparar = signal<string[]>([]);
  readonly diff = signal<Diff | null>(null);
  readonly motivo = signal<{ accion: AccionMotivo; version: VersionPlantilla; texto: string } | null>(null);
  readonly versionAbierta = signal<string | null>(null);

  readonly editor = signal<Editor | null>(null);
  readonly importacion = signal<{ archivo: File; alcance: Alcance; resultado: ResultadoImportacion | null; error: string | null } | null>(null);

  readonly familiaActual = computed(() => this.familias().find(f => f.familia === this.familia()) ?? null);
  readonly totales = computed(() => this.familias().reduce((t, f) => ({
    todas: t.todas + f.nativas + f.adaptadas, pendientes: t.pendientes + f.pendientes,
  }), { todas: 0, pendientes: 0 }));
  readonly visibles = computed(() => {
    const q = this.filtro().trim().toLowerCase();
    const fs = this.filas();
    if (!q) return fs;
    return fs.filter(r => `${r.codigo} ${r.nombre} ${r.origen} ${r.alcance} ${r.estado}`.toLowerCase().includes(q));
  });
  readonly exportables = computed(() => [...this.seleccion()]);
  /** Marcadas que no aportan versiones al paquete (solo se exportan vigentes y pendientes). */
  readonly exportablesVacias = computed(() => this.filas().filter(r => this.seleccion().has(r.ref) && !['VIGENTE', 'PENDIENTE_VALIDACION'].includes(r.estado) && !r.pendientes));
  readonly errorContenido = computed(() => { const e = this.editor(); return e ? errorJson(e.contenido, true) : null; });
  readonly errorMuestra = computed(() => { const e = this.editor(); return e ? errorJson(e.muestra, false, true) : null; });
  /** Con CRLF el cuadro de texto la cambiaría a LF al primer tecleo: queda de solo lectura y se reemplaza con otro archivo. */
  readonly oroConCrlf = computed(() => this.editor()?.oroSalida.includes('\r') ?? false);
  readonly familiaEditor = computed(() => { const e = this.editor(); return e ? this.familias().find(f => f.familia === e.familia) ?? null : null; });
  readonly versionesOrdenadas = computed(() => this.nativa()?.versiones ?? []);

  constructor() {
    const qp = this.route.snapshot.queryParamMap.get('familia');
    if (qp && FAMILIAS.includes(qp)) this.familia.set(qp as Familia);
    // Todo es de la empresa actual: al cambiarla se recarga y se cierra lo abierto.
    effect(() => {
      const id = this.ctx.empresaId();
      untracked(() => {
        if (!id) return;
        this.cancelarTodo();
        this.aviso.set(null);
        this.cerrarDetalle();
        this.editor.set(null);
        this.importacion.set(null);
        this.seleccion.set(new Set());
        this.filas.set([]);
        // Los permisos dependen de la empresa: no se arrastran los de la anterior mientras llegan los nuevos.
        this.usuario.set(null);
        this.cargar();
      });
    });
    effect(() => this.campoMotivo()?.nativeElement.focus());
    // El aviso de éxito flota sobre la lista: se va solo. Un error se queda hasta que alguien lo cierre.
    effect(() => {
      clearTimeout(this.avisoTemporizador);
      if (this.aviso()) this.avisoTemporizador = setTimeout(() => this.aviso.set(null), 10_000);
    });
    inject(DestroyRef).onDestroy(() => { this.cancelarTodo(); this.soltarPdf(); clearTimeout(this.avisoTemporizador); });
    // Cada panel abre lejos de donde se hizo clic: se lleva a la vista al aparecer.
    for (const panel of [this.panelImportar, this.panelEditor, this.panelDetalle, this.panelPrevia]) {
      effect(() => panel()?.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    }
  }

  // ═══════════════════════════════ Catálogo

  private cancelarTodo(): void {
    for (const s of [this.subFamilias, this.subLista, this.subDetalle, this.subPrevia, this.subImport, this.subAccion, this.subUsuario]) s?.unsubscribe();
    this.ocupado.set(null);
    this.revisandoPaquete.set(false);
  }

  cargar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.subUsuario?.unsubscribe();
    this.subUsuario = this.api.usuario().subscribe({ next: u => this.usuario.set(u), error: () => this.usuario.set(null) });
    this.subFamilias?.unsubscribe();
    this.subLista?.unsubscribe();
    this.subFamilias = this.api.familias().subscribe({
      next: f => this.familias.set(f),
      error: e => this.error.set(mensaje(e, 'No se pudieron cargar las familias')),
    });
    this.subLista = this.api.listar(this.familia()).subscribe({
      next: f => { this.filas.set(f); this.cargando.set(false); },
      error: e => { this.filas.set([]); this.cargando.set(false); this.error.set(mensaje(e, 'No se pudieron cargar las plantillas')); },
    });
  }

  elegirFamilia(f: Familia | null): void {
    if (this.familia() === f) return;
    this.familia.set(f);
    this.cerrarDetalle();
    this.router.navigate([], { relativeTo: this.route, queryParams: { familia: f }, replaceUrl: true });
    this.cargar();
  }

  alternarSeleccion(r: ResumenPlantilla, ev: Event): void {
    ev.stopPropagation();
    const s = new Set(this.seleccion());
    if (s.has(r.ref)) s.delete(r.ref); else s.add(r.ref);
    this.seleccion.set(s);
  }

  claseEstado(estado: string | null | undefined): string {
    switch (estado) {
      case 'VIGENTE': case 'ACTIVO': return 'fin-chip--ok';
      case 'PENDIENTE_VALIDACION': return 'fin-chip--warn';
      case 'BORRADOR': return 'fin-chip--info';
      default: return '';
    }
  }

  // ═══════════════════════════════ Detalle

  abrir(r: ResumenPlantilla): void {
    this.sel.set(r);
    this.nativa.set(null);
    this.adaptada.set(null);
    this.errorDetalle.set(null);
    this.error.set(null);
    this.limpiarPaneles();
    this.pedirDetalle(r, 'No se pudo abrir la plantilla');
  }

  /** Lo que se pinta es siempre de la fila elegida: de esto depende a qué versión apunta «Aprobar». */
  private pedirDetalle(r: ResumenPlantilla, fallo: string): void {
    this.subDetalle?.unsubscribe();
    this.subDetalle = this.api.detalle(r.ref).subscribe({
      next: d => {
        if (this.sel()?.ref !== r.ref) return;
        if (r.editable) this.nativa.set(d as DetalleNativa); else this.adaptada.set(d as DetalleAdaptada);
      },
      error: e => { if (this.sel()?.ref === r.ref) this.errorDetalle.set(mensaje(e, fallo)); },
    });
  }

  private refrescarDetalle(): void {
    const r = this.sel();
    if (r) this.pedirDetalle(r, 'No se pudo actualizar la plantilla');
    this.cargar();
  }

  cerrarDetalle(): void {
    this.subDetalle?.unsubscribe();
    this.sel.set(null);
    this.nativa.set(null);
    this.adaptada.set(null);
    this.errorDetalle.set(null);
    this.limpiarPaneles();
  }

  private limpiarPaneles(): void {
    this.cerrarPrevia();
    this.requisitos.set(null);
    this.paraComparar.set([]);
    this.diff.set(null);
    this.motivo.set(null);
    this.versionAbierta.set(null);
  }

  irAPantalla(pantalla: string): void {
    this.router.navigate(['..', pantalla], { relativeTo: this.route });
  }

  alternarVersion(id: string): void {
    this.versionAbierta.set(this.versionAbierta() === id ? null : id);
  }

  bonito(t: string | null | undefined): string {
    return bonito(t);
  }

  json(v: unknown): string {
    return v === null || v === undefined ? '' : JSON.stringify(v, null, 2);
  }

  corto(sha: string | null | undefined): string {
    return sha ? sha.substring(0, 10) : '—';
  }

  fecha(instante: string | null | undefined): string {
    if (!instante) return '—';
    const d = new Date(instante);
    return isNaN(d.getTime()) ? instante : d.toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' });
  }

  esViva(v: VersionPlantilla): boolean {
    return v.estado === 'VIGENTE' && !v.superseded_at;
  }

  /** Por qué esta persona no puede aprobar la versión; null si puede. */
  motivoAprobar(v: VersionPlantilla, critica: boolean): string | null {
    if (this.motivoAdmin()) return this.motivoAdmin();
    const yo = this.usuario()?.ref;
    if (yo && (yo === v.autor_ref || yo === v.editor_ref)) return 'Quien escribe o edita una plantilla no puede aprobarla';
    if (yo && critica && yo === v.aprobador_ref) return 'La segunda aprobación debe darla otra persona';
    return null;
  }

  /** Un borrador propio se descarta sin ser administrador; lo demás lo rechaza un administrador. */
  puedeRechazar(v: VersionPlantilla): boolean {
    if (this.soloLectura()) return false;
    return this.esAdmin() || (v.estado === 'BORRADOR' && !!v.autor_ref && v.autor_ref === this.usuario()?.ref);
  }

  // ═══════════════════════════════ Vista previa (siempre marcada)

  verPreviaVersion(v: VersionPlantilla): void {
    const p = this.nativa()?.plantilla;
    this.pedirPrevia(this.api.previaVersion(v.id), `${p?.codigo ?? ''} v${v.version_num}`);
  }

  verPreviaAdaptada(): void {
    const r = this.sel();
    if (r) this.pedirPrevia(this.api.previaAdaptada(r.ref), `${r.codigo} ${r.version_txt ?? ''}`);
  }

  private pedirPrevia(o: Observable<VistaPrevia>, titulo: string): void {
    if (this.ocupado()) return;
    const ref = this.sel()?.ref;
    this.cerrarPrevia();
    this.ocupado.set('previa');
    this.subPrevia = o.subscribe({
      next: vp => {
        this.ocupado.set(null);
        if (this.sel()?.ref !== ref) return;
        // El servidor siempre la marca; si algún día no fuera así, esta pantalla no la muestra ni la ofrece.
        if (vp.marcada !== true) { this.error.set('La vista previa llegó sin marca: no se muestra'); return; }
        this.previaTitulo.set(titulo);
        this.previa.set(vp);
        if (vp.base64 && (vp.mime ?? '').includes('pdf')) {
          this.previaUrl = URL.createObjectURL(new Blob([base64ABytes(vp.base64) as BlobPart], { type: 'application/pdf' }));
          this.previaPdf.set(this.sanitizer.bypassSecurityTrustResourceUrl(this.previaUrl));
        }
      },
      error: e => { this.ocupado.set(null); this.aviso.set(null); this.error.set(mensaje(e, 'No se pudo generar la vista previa')); },
    });
  }

  descargarPrevia(): void {
    const vp = this.previa();
    if (!vp || (!vp.texto && !vp.base64)) return;
    const blob = vp.base64 ? new Blob([base64ABytes(vp.base64) as BlobPart], { type: vp.mime ?? 'application/octet-stream' })
      : new Blob([vp.texto ?? ''], { type: vp.mime ?? 'text/plain' });
    guardarArchivo(blob, vp.nombre_sugerido ?? 'VISTA-PREVIA.txt');
  }

  cerrarPrevia(): void {
    this.subPrevia?.unsubscribe();
    if (this.ocupado() === 'previa') this.ocupado.set(null);
    this.previa.set(null);
    this.soltarPdf();
  }

  private soltarPdf(): void {
    if (this.previaUrl) URL.revokeObjectURL(this.previaUrl);
    this.previaUrl = null;
    this.previaPdf.set(null);
  }

  partes(vp: VistaPrevia): { nombre: string; valor: string }[] {
    return Object.entries(vp.partes ?? {}).map(([nombre, valor]) => ({ nombre, valor }));
  }

  // ═══════════════════════════════ Gobierno de versiones

  private accion<T>(clave: string, o: Observable<T>, ok: (x: T) => void): void {
    if (this.ocupado()) return;
    this.ocupado.set(clave);
    this.error.set(null);
    this.aviso.set(null);
    this.subAccion = o.subscribe({
      next: x => { this.ocupado.set(null); ok(x); },
      error: e => { this.ocupado.set(null); void this.informarFallo(e); },
    });
  }

  /** En una descarga el cuerpo del error llega como Blob: se lee para no perder lo que dijo el servidor. */
  private async informarFallo(e: unknown): Promise<void> {
    const cuerpo = (e as { error?: unknown })?.error;
    if (cuerpo instanceof Blob) {
      try {
        const m = (JSON.parse(await cuerpo.text()) as { message?: string }).message;
        if (m) { this.error.set(m); return; }
      } catch { /* cuerpo sin JSON: mensaje general */ }
    }
    this.error.set(mensaje(e, 'No se pudo completar la acción'));
  }

  private esDeLaAbierta(v: VersionPlantilla): boolean {
    return this.nativa()?.plantilla.id === v.plantilla_id;
  }

  verRequisitos(v: VersionPlantilla): void {
    this.accion('req-' + v.id, this.api.requisitos(v.id), lista => { if (this.esDeLaAbierta(v)) this.requisitos.set({ versionId: v.id, lista }); });
  }

  errores(lista: HallazgoPlantilla[]): number {
    return lista.filter(h => h.nivel === 'ERROR').length;
  }

  /** El aviso puede llegar con otra plantilla abierta: siempre dice de cuál es. */
  private nombre(v: VersionPlantilla): string {
    return `${this.nativa()?.plantilla.codigo ?? 'la plantilla'} v${v.version_num}`;
  }

  enviar(v: VersionPlantilla): void {
    const nombre = this.nombre(v);
    this.accion('enviar-' + v.id, this.api.enviar(v.id), r => {
      if (this.esDeLaAbierta(v)) this.requisitos.set({ versionId: v.id, lista: r.requisitos });
      const n = this.errores(r.requisitos);
      this.aviso.set(n ? `${nombre} enviada a validación. Le faltan ${n} requisito(s) para poder aprobarla.`
        : `${nombre} enviada a validación: cumple los requisitos; la aprueba otra persona.`);
      this.refrescarDetalle();
    });
  }

  aprobar(v: VersionPlantilla): void {
    const nombre = this.nombre(v);
    this.accion('aprobar-' + v.id, this.api.aprobar(v.id), r => {
      // Publicada, los requisitos dejan de ser una pregunta: el panel se cierra para no leerse como pendiente.
      if (this.esDeLaAbierta(v)) this.requisitos.set(r.falta ? { versionId: v.id, lista: r.requisitos } : null);
      this.aviso.set(r.falta ? `Primera aprobación de ${nombre} registrada. Falta la ${r.falta}.` : `${nombre} publicada: ya produce archivos desde ${v.valid_from}.`);
      this.refrescarDetalle();
    });
  }

  pedirMotivo(accion: AccionMotivo, v: VersionPlantilla): void {
    this.motivo.set({ accion, version: v, texto: '' });
  }

  escribirMotivo(texto: string): void {
    const m = this.motivo();
    if (m) this.motivo.set({ ...m, texto });
  }

  confirmarMotivo(): void {
    const m = this.motivo();
    if (!m || !m.texto.trim()) return;
    const o = m.accion === 'retirar' ? this.api.retirar(m.version.id, m.texto.trim()) : this.api.rechazar(m.version.id, m.texto.trim());
    const nombre = this.nombre(m.version);
    this.accion(m.accion + '-' + m.version.id, o, () => {
      if (this.motivo()?.version.id === m.version.id) this.motivo.set(null);
      this.aviso.set(m.accion === 'retirar' ? `${nombre} retirada: deja de producir archivos desde ya.` : `${nombre} rechazada.`);
      this.refrescarDetalle();
    });
  }

  alternarComparar(id: string): void {
    const actual = this.paraComparar();
    this.diff.set(null);
    if (actual.includes(id)) this.paraComparar.set(actual.filter(x => x !== id));
    else this.paraComparar.set([...actual, id].slice(-2));
  }

  comparar(): void {
    const [a, b] = this.paraComparar();
    if (!a || !b) return;
    const vs = this.versionesOrdenadas();
    const na = vs.find(v => v.id === a)?.version_num ?? 0, nb = vs.find(v => v.id === b)?.version_num ?? 0;
    const [x, y] = na <= nb ? [a, b] : [b, a];
    const plantilla = this.nativa()?.plantilla.id;
    this.accion('diff', this.api.diff(x, y), d => { if (this.nativa()?.plantilla.id === plantilla) this.diff.set(d); });
  }

  // ═══════════════════════════════ Editor

  nuevaPlantilla(): void {
    const f = this.familia() ?? 'CORREO';
    this.cerrarDetalle();
    this.editor.set({
      modo: 'crear', plantillaId: null, versionId: null, familia: f, codigo: '', nombre: '', descripcion: '', alcance: 'EMPRESA',
      validFrom: hoy(), validTo: '', fuente: '', fuenteUrl: '', fuenteConsultadaEn: '', motivo: '', contenido: '', muestra: '', oroSalida: '',
    });
  }

  nuevaVersionDesde(v: VersionPlantilla): void {
    const p = this.nativa()?.plantilla;
    if (!p) return;
    this.editor.set(this.desdeVersion('version', p.id, null, v));
  }

  editarBorrador(v: VersionPlantilla): void {
    const p = this.nativa()?.plantilla;
    if (!p) return;
    this.editor.set(this.desdeVersion('editar', p.id, v.id, v));
  }

  private desdeVersion(modo: ModoEditor, plantillaId: string, versionId: string | null, v: VersionPlantilla): Editor {
    const p = this.nativa()!.plantilla;
    return {
      modo, plantillaId, versionId, familia: p.familia, codigo: p.codigo, nombre: p.nombre, descripcion: p.descripcion ?? '', alcance: p.alcance,
      validFrom: modo === 'editar' ? v.valid_from : hoy(), validTo: v.valid_to ?? '', fuente: v.fuente ?? '', fuenteUrl: v.fuente_url ?? '',
      fuenteConsultadaEn: v.fuente_consultada_en ?? '', motivo: modo === 'editar' ? v.motivo ?? '' : '', contenido: bonito(v.contenido),
      muestra: bonito(v.muestra), oroSalida: v.oro_salida ?? '',
    };
  }

  campo<K extends keyof Editor>(k: K, valor: Editor[K]): void {
    const e = this.editor();
    if (e) this.editor.set({ ...e, [k]: valor });
  }

  /** Carga un campo desde un archivo: conserva los saltos de línea tal cual (CRLF incluidos), cosa que un textarea no hace. */
  async cargarArchivo(k: 'contenido' | 'muestra' | 'oroSalida', ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    if (f.size > MAX_ARCHIVO[k]) { this.error.set(`El archivo supera ${Math.round(MAX_ARCHIVO[k] / 1024)} KB`); return; }
    if (k !== 'oroSalida') { this.campo(k, bonito(await f.text())); return; }
    // La salida esperada no siempre es UTF-8: un banco pide ISO-8859-1. Se decodifica con lo que declara la definición.
    const cod = codificacionDe(this.editor()?.contenido ?? '');
    try {
      const fatal = /^utf-?8$/i.test(cod);
      this.campo(k, new TextDecoder(cod, { fatal, ignoreBOM: true }).decode(await f.arrayBuffer()));
    } catch {
      this.error.set(`El archivo no está en ${cod}. Cargue primero la definición con su codificación y vuelva a cargar la salida esperada.`);
    }
  }

  formatearEditor(): void {
    const e = this.editor();
    if (e) this.editor.set({ ...e, contenido: bonito(e.contenido), muestra: bonito(e.muestra) });
  }

  guardar(): void {
    const e = this.editor();
    if (!e || this.errorContenido() || this.errorMuestra()) return;
    const v: NuevaVersion = {
      contenido: e.contenido, muestra: e.muestra.trim() ? e.muestra : null, oro_salida: e.oroSalida === '' ? null : e.oroSalida,
      valid_from: e.validFrom || null, valid_to: e.validTo || null, fuente: e.fuente.trim() || null, fuente_url: e.fuenteUrl.trim() || null,
      fuente_consultada_en: e.fuenteConsultadaEn || null, motivo: e.motivo.trim() || null,
    };
    if (e.modo === 'crear') {
      if (!e.codigo.trim() || !e.nombre.trim()) { this.error.set('Ponga el código y el nombre de la plantilla'); return; }
      this.accion('guardar', this.api.crear({
        familia: e.familia, codigo: e.codigo.trim().toUpperCase(), nombre: e.nombre.trim(), descripcion: e.descripcion.trim() || null, alcance: e.alcance, version: v,
      }), r => {
        this.editor.set(null);
        this.aviso.set(`Plantilla ${r.plantilla.codigo} creada en borrador (v${r.version.version_num}). Revise la vista previa y envíela a validación.`);
        if (this.familia() !== r.plantilla.familia) this.familia.set(r.plantilla.familia);
        this.cargar();
        this.abrirNativa(r.plantilla.id, r.plantilla.familia, r.plantilla.codigo);
      });
    } else if (e.modo === 'version') {
      this.accion('guardar', this.api.nuevaVersion(e.plantillaId!, v), r => {
        this.editor.set(null);
        this.aviso.set(`Versión ${r.version_num} creada en borrador.`);
        this.refrescarDetalle();
      });
    } else {
      this.accion('guardar', this.api.editar(e.versionId!, v), r => {
        this.editor.set(null);
        this.aviso.set(`Borrador v${r.version_num} guardado.`);
        this.refrescarDetalle();
      });
    }
  }

  private abrirNativa(id: string, familia: Familia, codigo: string): void {
    this.abrir({
      ref: id, origen: 'REGISTRO', familia, codigo, nombre: codigo, alcance: '', estado: 'BORRADOR', version: 1, version_txt: 'v1', sha256: null,
      valid_from: null, valid_to: null, fuente: null, editable: true, pantalla: 'plantillas', critica: false, normativa: false, motor: '', pendientes: 0,
    });
  }

  cancelarEditor(): void {
    this.editor.set(null);
  }

  // ═══════════════════════════════ Paquetes .fcpkg

  exportar(): void {
    const ids = this.exportables();
    if (!ids.length) return;
    const vacias = this.exportablesVacias();
    if (vacias.length) {
      this.error.set(`${vacias.map(r => r.codigo).join(', ')}: sin versión vigente ni pendiente; no hay nada que exportar. Quite la marca o envíe una versión a validación.`);
      return;
    }
    this.accion('exportar', this.api.exportar(ids), blob => {
      guardarArchivo(blob, `plantillas-${this.ctx.empresa()?.codigo?.toLowerCase() ?? 'empresa'}.fcpkg`);
      this.aviso.set(`Paquete exportado con ${ids.length} plantilla(s): sus versiones vigentes y pendientes, sin datos de usuarios.`);
    });
  }

  elegirPaquete(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    this.importacion.set({ archivo: f, alcance: 'EMPRESA', resultado: null, error: null });
    this.revisarPaquete();
  }

  alcanceImportacion(a: Alcance): void {
    const i = this.importacion();
    if (!i) return;
    this.importacion.set({ ...i, alcance: a, resultado: null, error: null });
    this.revisarPaquete();
  }

  private revisarPaquete(): void {
    const i = this.importacion();
    if (!i) return;
    this.revisandoPaquete.set(true);
    this.subImport?.unsubscribe();
    this.subImport = this.api.importar(i.archivo, i.alcance, false).subscribe({
      next: r => { this.revisandoPaquete.set(false); this.importacion.set({ ...i, resultado: r, error: null }); },
      error: e => { this.revisandoPaquete.set(false); this.importacion.set({ ...i, resultado: null, error: mensaje(e, 'No se pudo leer el paquete') }); },
    });
  }

  aplicarPaquete(): void {
    const i = this.importacion();
    if (!i?.resultado || i.resultado.errores.length || i.resultado.ya_aplicado) return;
    this.accion('aplicar', this.api.importar(i.archivo, i.alcance, true), r => {
      this.importacion.set(null);
      this.aviso.set(`Paquete ${r.paquete}@${r.version} importado: ${r.plantillas_creadas ?? 0} plantilla(s) nueva(s) y ${r.versiones_pendientes ?? 0} versión(es) `
        + 'en PENDIENTE DE VALIDACIÓN. Nada importado produce archivos hasta que se apruebe aquí.');
      this.cargar();
    });
  }

  cerrarImportacion(): void {
    this.subImport?.unsubscribe();
    this.revisandoPaquete.set(false);
    this.importacion.set(null);
  }

  accionesNuevas(r: ResultadoImportacion): number {
    return r.acciones.filter(a => a.accion !== 'YA_EXISTE').length;
  }
}
