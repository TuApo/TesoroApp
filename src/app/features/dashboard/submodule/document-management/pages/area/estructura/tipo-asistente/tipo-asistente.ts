import { ChangeDetectionStrategy, Component, DestroyRef, WritableSignal, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpEventType } from '@angular/common/http';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatChipInputEvent, MatChipsModule } from '@angular/material/chips';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { COMMA, ENTER } from '@angular/cdk/keycodes';
import { firstValueFrom } from 'rxjs';
import { filter, last, startWith } from 'rxjs/operators';

import Swal from 'sweetalert2';

import { PermissionsService } from '@/app/core/services/permissions.service';
import { mensajeDeError } from '@/app/shared/utils/mensaje-error';
import { OfficeFormsService } from '@/app/features/dashboard/submodule/office-management/services/office-forms.service';
import { FormSummary } from '@/app/features/dashboard/submodule/office-management/models/office-forms.models';
import {
  AcceptanceConditions, DocumentTypeNode, EstructuraService, Ficha, FuenteTipo, RenewalConfig, RenewalMode, TipoFuente,
} from '../estructura.service';
import { ACCEPT_ARCHIVOS, TEXTO_FORMATOS, iconoArchivo, problemaDeArchivo, tamanoLegible } from '../referencias/formatos-archivo';
import {
  FRECUENCIAS, FUENTES, TODOS_LOS_FORMULARIOS, esCarpeta, filtrarPantallas, infoFuente, pantallasDelMenu, ubicaciones,
} from './tipo-asistente.modelo';

export interface TipoAsistenteData {
  /** El árbol del contexto, para elegir dónde va. */
  raices: DocumentTypeNode[];
  /** GERENCIA edita la estructura pero no sube muestras: ese paso queda como aviso. */
  puedeReferencias: boolean;
  contexto: string;
  /** Carpeta donde se abrió («Agregar dentro»). */
  padreId?: number | null;
  /** Abrir directo como carpeta o como tipo de documento. */
  clase?: Clase;
  editar?: DocumentTypeNode;
}

export type Clase = 'documento' | 'carpeta';
type Paso = 'que' | 'fuente' | 'reglas' | 'referencia';

const CARGUE = { modulo: 'Gestión Documental › Cargue Documentos', ruta: '/dashboard/document-management/upload-documents' };

const PASOS: Record<Paso, { titulo: string; ayuda: string }> = {
  que: { titulo: 'Qué es', ayuda: 'Nombre y dónde va' },
  fuente: { titulo: 'De dónde llega', ayuda: 'Dónde se registra en TuApo' },
  reglas: { titulo: 'Reglas', ayuda: 'Vencimiento y recepción' },
  referencia: { titulo: 'Ejemplo', ayuda: 'Documento de referencia' },
};

/**
 * Crear o editar un tipo documental en pasos. Una carpeta sólo pide nombre y ubicación. Un tipo de
 * documento pide además de dónde llega, sus reglas y un documento de referencia (lo usa el
 * clasificador de paquetes). El nombre cambia solo el nombre visible y el código no se toca.
 */
@Component({
  selector: 'app-tipo-asistente',
  standalone: true,
  imports: [
    CommonModule, ReactiveFormsModule, MatDialogModule, MatAutocompleteModule, MatButtonModule, MatChipsModule,
    MatExpansionModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressBarModule, MatSelectModule,
    MatSlideToggleModule, MatTooltipModule,
  ],
  templateUrl: './tipo-asistente.html',
  styleUrl: './tipo-asistente.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TipoAsistente {
  private readonly fb = inject(FormBuilder);
  private readonly ref = inject<MatDialogRef<TipoAsistente, boolean>>(MatDialogRef);
  readonly data = inject<TipoAsistenteData>(MAT_DIALOG_DATA);
  private readonly tipos = inject(EstructuraService);
  private readonly formularios = inject(OfficeFormsService);
  private readonly permisos = inject(PermissionsService);
  private readonly destroyRef = inject(DestroyRef);

  readonly PASOS = PASOS;
  readonly FUENTES = FUENTES;
  readonly FRECUENCIAS = FRECUENCIAS;
  readonly TODOS = TODOS_LOS_FORMULARIOS;
  readonly ACCEPT = ACCEPT_ARCHIVOS;
  readonly TEXTO_FORMATOS = TEXTO_FORMATOS;
  readonly infoFuente = infoFuente;
  readonly separadores = [ENTER, COMMA] as const;

  readonly editando = !!this.data.editar;
  readonly ubicaciones = ubicaciones(this.data.raices, this.data.contexto);
  readonly pantallas = pantallasDelMenu(this.permisos.listReadableModules());

  readonly form = this.fb.group({
    clase: [this.claseInicial()],
    padreId: [this.data.editar ? this.data.editar.parent_id : this.data.padreId ?? null],
    name: ['', [Validators.required, Validators.maxLength(200)]],
    fuenteTipo: [null as TipoFuente | null],
    pantalla: [''],
    ruta: [''],
    automatico: [false],
    formularioId: [null as string | null],
    formularioNombre: [''],
    frecuencia: [null as FuenteTipo['frecuencia']],
    sistema: [''],
    detalle: ['', Validators.maxLength(500)],
    renewal_mode: ['NONE' as RenewalMode],
    validity_days: [null as number | null],
    annual_expiry_date: [''],
    alert_before_days: [null as number | null],
    alert_dashboard: [true],
    alert_email: [false],
    is_required: [false],
    leer_texto: [true],
    requires_photo: [false],
    requires_signature: [false],
    min_pages: [null as number | null],
    max_pages: [null as number | null],
    block_on_failure: [false],
  });

  readonly camposObligatorios = signal<string[]>([]);
  readonly frases = signal<string[]>([]);
  readonly listaFormularios = signal<FormSummary[] | null>(null);
  /** ms-forms no respondió o no hay formularios: se escribe a mano. */
  readonly formularioLibre = signal(false);
  readonly archivos = signal<File[]>([]);
  readonly rechazados = signal<string[]>([]);
  readonly arrastrando = signal(false);

  readonly paso = signal<Paso>('que');
  readonly intentoSiguiente = signal(false);
  readonly guardando = signal(false);
  /** Avance de la subida de referencias (0-100) cuando ya se guardó el tipo. */
  readonly subiendo = signal<{ hecho: number; total: number; pct: number } | null>(null);
  readonly errorNombre = signal<string | null>(null);
  /** El tipo ya quedó creado pero alguna referencia no subió: se reintenta sin recrearlo. */
  private creadoId: number | null = null;

  private readonly valores = toSignal(this.form.valueChanges.pipe(startWith(this.form.getRawValue())), { initialValue: this.form.getRawValue() });
  readonly clase = computed<Clase>(() => (this.valores().clase as Clase) ?? 'documento');
  readonly pasos = computed<Paso[]>(() => this.clase() === 'carpeta' ? ['que'] : ['que', 'fuente', 'reglas', 'referencia']);
  readonly indice = computed(() => this.pasos().indexOf(this.paso()));
  readonly esUltimo = computed(() => this.indice() === this.pasos().length - 1);
  readonly pantallasFiltradas = computed(() => filtrarPantallas(this.pantallas, this.valores().pantalla ?? '').slice(0, 40));
  readonly ubicacionElegida = computed(() =>
    this.ubicaciones.find(u => u.id === (this.valores().padreId ?? null))?.etiqueta ?? this.data.contexto);
  /** Referencias que ya tiene (editando) más las que se van a subir. */
  readonly totalReferencias = computed(() => (this.data.editar?.referencias ?? 0) + this.archivos().length);
  constructor() {
    const e = this.data.editar;
    if (e) this.cargar(e);
    this.form.controls.name.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.errorNombre.set(null));
    this.form.controls.fuenteTipo.valueChanges.pipe(
      filter(t => t === 'FORMULARIO'), takeUntilDestroyed(this.destroyRef),
    ).subscribe(() => this.cargarFormularios());
  }

  private claseInicial(): Clase {
    if (this.data.editar) return esCarpeta(this.data.editar) ? 'carpeta' : 'documento';
    return this.data.clase ?? 'documento';
  }

  private cargar(e: DocumentTypeNode) {
    const f = e.fuente ?? null;
    const rc: RenewalConfig = e.renewal_config ?? { mode: 'NONE' };
    const ac: AcceptanceConditions = e.acceptance_conditions ?? {};
    this.form.patchValue({
      name: e.name,
      fuenteTipo: f && f.tipo !== 'CARPETA' ? f.tipo : null,
      pantalla: f?.modulo ?? '', ruta: f?.ruta ?? '', automatico: !!f?.automatico,
      formularioId: f?.formularioId ?? null, formularioNombre: f?.formularioNombre ?? '', frecuencia: f?.frecuencia ?? null, sistema: f?.sistema ?? '',
      detalle: f?.detalle ?? '',
      renewal_mode: rc.mode ?? 'NONE', validity_days: rc.validityDays ?? null,
      annual_expiry_date: rc.annualExpiryDate ?? '', alert_before_days: rc.alertBeforeDays ?? null,
      alert_dashboard: rc.alertDashboard !== false, alert_email: !!rc.alertEmail,
      is_required: !!e.is_required, leer_texto: !e.skip_ocr,
      requires_photo: !!ac.requiresPhoto, requires_signature: !!ac.requiresSignature,
      min_pages: ac.minPages ?? null, max_pages: ac.maxPages ?? null, block_on_failure: !!ac.blockOnFailure,
    }, { emitEvent: false });
    this.form.controls.clase.disable({ emitEvent: false });
    this.form.controls.padreId.disable({ emitEvent: false });
    // Con código lo comparte la parametrización: ReglasTipos solo le deja cambiar el nombre.
    if (e.codigo) this.form.controls.leer_texto.disable({ emitEvent: false });
    this.camposObligatorios.set([...(ac.requiredFields ?? [])]);
    this.frases.set([...(ac.mustContainPhrases ?? [])]);
    if (f?.tipo === 'FORMULARIO') this.cargarFormularios();
  }

  // ── Pasos ───────────────────────────────────────────────────────────

  /** Qué falta en un paso, en palabras (vacío = completo). */
  faltante(p: Paso): string | null {
    const v = this.form.getRawValue();
    switch (p) {
      case 'que':
        if (!(v.name ?? '').trim()) return 'Escribe el nombre.';
        if ((v.name ?? '').trim().length < 2) return 'El nombre debe tener al menos 2 letras.';
        return this.errorNombre();
      case 'fuente':
        if (!v.fuenteTipo) return 'Elige de dónde llega.';
        if (v.fuenteTipo === 'MODULO' && !(v.pantalla ?? '').trim()) return 'Elige o escribe el proceso de TuApo que lo guarda.';
        if (v.fuenteTipo === 'FORMULARIO' && !v.formularioId && !(v.formularioNombre ?? '').trim()) return 'Elige o escribe el formulario.';
        if (v.fuenteTipo === 'PERIODICO' && !v.frecuencia) return 'Elige cada cuánto se genera.';
        if (v.fuenteTipo === 'FORANEO' && !(v.sistema ?? '').trim()) return 'Escribe de qué sistema viene.';
        return null;
      case 'reglas':
        if (v.renewal_mode === 'FIXED_PERIOD' && !(Number(v.validity_days) >= 1)) return 'Escribe cuántos días dura vigente.';
        if (v.renewal_mode === 'ANNUAL' && !/^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/.test(v.annual_expiry_date ?? ''))
          return 'Escribe el día de vencimiento como MM-DD (por ejemplo 03-31).';
        return null;
      case 'referencia':
        // Sólo al crear y si el rol puede subirla: un tipo viejo sin referencia se puede guardar.
        if (this.editando || !this.data.puedeReferencias) return null;
        return this.totalReferencias() > 0 ? null : 'Sube al menos un documento de ejemplo.';
    }
  }

  completo(p: Paso): boolean {
    return this.faltante(p) === null;
  }

  ir(p: Paso) {
    // Se puede volver a cualquier paso y avanzar sólo si los de antes están completos.
    const destino = this.pasos().indexOf(p);
    if (destino < 0) return;
    if (this.pasos().slice(0, destino).every(x => this.completo(x))) {
      this.intentoSiguiente.set(false);
      this.paso.set(p);
    } else {
      this.intentoSiguiente.set(true);
    }
  }

  siguiente() {
    if (!this.completo(this.paso())) {
      this.intentoSiguiente.set(true);
      this.form.markAllAsTouched();
      return;
    }
    this.intentoSiguiente.set(false);
    if (this.esUltimo()) void this.guardar();
    else this.paso.set(this.pasos()[this.indice() + 1]);
  }

  atras() {
    this.intentoSiguiente.set(false);
    if (this.indice() > 0) this.paso.set(this.pasos()[this.indice() - 1]);
  }

  // ── Fuente ──────────────────────────────────────────────────────────

  elegirFuente(t: TipoFuente) {
    const antes = this.form.controls.fuenteTipo.value;
    this.form.controls.fuenteTipo.setValue(t);
    if (t === 'CARGUE') {
      this.form.patchValue({ pantalla: CARGUE.modulo, ruta: CARGUE.ruta });
    } else if (antes === 'CARGUE') {
      // La pantalla del cargue no sirve de proceso ni de generador: se elige de nuevo.
      this.form.patchValue({ pantalla: '', ruta: '' });
    }
  }

  elegirPantalla(etiqueta: string) {
    const p = this.pantallas.find(x => x.etiqueta === etiqueta);
    this.form.controls.ruta.setValue(p?.ruta ?? '');
  }

  /** Si se escribe a mano una pantalla que no está en el menú, no lleva enlace. */
  alEscribirPantalla() {
    const v = this.form.controls.pantalla.value ?? '';
    if (!this.pantallas.some(p => p.etiqueta === v)) this.form.controls.ruta.setValue('');
  }

  private cargarFormularios() {
    if (this.listaFormularios()) return;
    this.formularios.list().subscribe({
      next: l => {
        this.listaFormularios.set([...l].sort((a, b) => a.title.localeCompare(b.title, 'es')));
        if (!l.length) this.formularioLibre.set(true);
      },
      error: () => { this.listaFormularios.set([]); this.formularioLibre.set(true); },
    });
  }

  private armarFuente(): FuenteTipo {
    if (this.clase() === 'carpeta') return { tipo: 'CARPETA' };
    const v = this.form.getRawValue();
    const tipo = v.fuenteTipo as TipoFuente;
    const detalle = (v.detalle ?? '').trim() || null;
    const f: FuenteTipo = { tipo, detalle, automatico: !!v.automatico };
    if (tipo === 'MODULO' || tipo === 'PERIODICO' || tipo === 'CARGUE') {
      f.modulo = (v.pantalla ?? '').trim() || null;
      f.ruta = v.ruta || null;
    }
    if (tipo === 'FORMULARIO') {
      const id = this.formularioLibre() ? null : v.formularioId;
      f.formularioId = id;
      f.formularioNombre = id === TODOS_LOS_FORMULARIOS
        ? 'Todos los formularios'
        : id ? this.listaFormularios()?.find(x => String(x.id) === id)?.title ?? (v.formularioNombre || null) : (v.formularioNombre ?? '').trim() || null;
      f.modulo = 'Formularios';
      f.ruta = '/dashboard/office-management';
    }
    if (tipo === 'PERIODICO') f.frecuencia = v.frecuencia;
    if (tipo === 'FORANEO') f.sistema = (v.sistema ?? '').trim();
    if (tipo === 'CARGUE') f.automatico = false;
    return f;
  }

  // ── Reglas ──────────────────────────────────────────────────────────

  agregarCampo(e: MatChipInputEvent) { this.agregarChip(this.camposObligatorios, e); }
  quitarCampo(c: string) { this.camposObligatorios.update(l => l.filter(x => x !== c)); }
  agregarFrase(e: MatChipInputEvent) { this.agregarChip(this.frases, e); }
  quitarFrase(c: string) { this.frases.update(l => l.filter(x => x !== c)); }

  private agregarChip(lista: WritableSignal<string[]>, e: MatChipInputEvent) {
    const v = (e.value ?? '').trim();
    if (v && !lista().includes(v)) lista.update(l => [...l, v]);
    e.chipInput?.clear();
  }

  private armarRenovacion(): RenewalConfig | null {
    const v = this.form.getRawValue();
    const mode = (v.renewal_mode ?? 'NONE') as RenewalMode;
    if (mode === 'NONE') return null;
    const rc: RenewalConfig = { mode, alertDashboard: !!v.alert_dashboard, alertEmail: !!v.alert_email };
    if (mode === 'FIXED_PERIOD') rc.validityDays = Number(v.validity_days);
    if (mode === 'ANNUAL') rc.annualExpiryDate = v.annual_expiry_date;
    if (v.alert_before_days !== null && v.alert_before_days !== undefined && `${v.alert_before_days}` !== '') {
      rc.alertBeforeDays = Number(v.alert_before_days);
    }
    return rc;
  }

  private armarCondiciones(): AcceptanceConditions | null {
    const v = this.form.getRawValue();
    const ac: AcceptanceConditions = {};
    if (v.requires_photo) ac.requiresPhoto = true;
    if (v.requires_signature) ac.requiresSignature = true;
    if (this.camposObligatorios().length) ac.requiredFields = this.camposObligatorios();
    if (this.frases().length) ac.mustContainPhrases = this.frases();
    if (v.min_pages) ac.minPages = Number(v.min_pages);
    if (v.max_pages) ac.maxPages = Number(v.max_pages);
    if (v.block_on_failure) ac.blockOnFailure = true;
    return Object.keys(ac).length ? ac : null;
  }

  // ── Referencias ─────────────────────────────────────────────────────

  alSoltar(ev: DragEvent) {
    ev.preventDefault();
    this.arrastrando.set(false);
    this.agregarArchivos(Array.from(ev.dataTransfer?.files ?? []));
  }

  alElegir(input: HTMLInputElement) {
    this.agregarArchivos(Array.from(input.files ?? []));
    input.value = '';
  }

  private agregarArchivos(nuevos: File[]) {
    const malos: string[] = [];
    const buenos = nuevos.filter(f => {
      const p = problemaDeArchivo(f);
      if (p) malos.push(`${f.name}: ${p}`);
      return !p;
    });
    this.rechazados.set(malos);
    this.archivos.update(l => [...l, ...buenos.filter(b => !l.some(x => x.name === b.name && x.size === b.size))]);
  }

  icono(f: File): string {
    return iconoArchivo(f.name);
  }

  tamano(n: number): string {
    return tamanoLegible(n);
  }

  quitarArchivo(f: File) {
    this.archivos.update(l => l.filter(x => x !== f));
  }

  // ── Guardar ─────────────────────────────────────────────────────────

  async guardar() {
    if (this.guardando()) return;
    const faltan = this.pasos().find(p => !this.completo(p));
    if (faltan) {
      this.paso.set(faltan);
      this.intentoSiguiente.set(true);
      return;
    }
    this.guardando.set(true);
    try {
      const id = this.creadoId ?? await this.guardarTipo();
      if (id === null) return;
      this.creadoId = id;
      try {
        await this.subirReferencias(id);
      } catch {
        return;   // ya avisó; el diálogo sigue abierto para reintentar
      }
      this.ref.close(true);
    } finally {
      this.guardando.set(false);
      this.subiendo.set(null);
    }
  }

  /** Crea o actualiza; devuelve el id, o null si no se pudo (ya avisó). */
  private async guardarTipo(): Promise<number | null> {
    const v = this.form.getRawValue();
    const carpeta = this.clase() === 'carpeta';
    const nombre = (v.name ?? '').trim();
    const ficha: Ficha = {
      fuente: this.armarFuente(),
      renovacion: carpeta ? null : this.armarRenovacion(),
      condiciones: carpeta ? null : this.armarCondiciones(),
      exigido: carpeta ? false : !!v.is_required,
    };
    const skipOcr = carpeta ? false : !v.leer_texto;
    try {
      const e = this.data.editar;
      if (e) {
        const cambios: { nombre?: string; skipOcr?: boolean } = {};
        if (nombre !== e.name) cambios.nombre = nombre;
        if (!carpeta && !e.codigo && skipOcr !== !!e.skip_ocr) cambios.skipOcr = skipOcr;
        if (Object.keys(cambios).length) await firstValueFrom(this.tipos.editar(e.id, cambios));
        // A una carpeta no se le inventa ficha: solo se renombra.
        if (!carpeta) await firstValueFrom(this.tipos.guardarFicha(e.id, ficha));
        return e.id;
      }
      const creado = await firstValueFrom(this.tipos.crear({ nombre, padreId: v.padreId ?? null, modo: 'MULTI', skipOcr, ficha }));
      return Number(creado?.id);
    } catch (err) {
      const e = err as { status?: number };
      const msg = mensajeDeError(err, 'No se pudo guardar el tipo documental.');
      if ((e?.status === 409 || e?.status === 422) && !this.editando) {
        this.errorNombre.set(msg);
        this.paso.set('que');
        this.intentoSiguiente.set(true);
      } else {
        void Swal.fire('No se pudo guardar', msg, 'error');
      }
      return null;
    }
  }

  private async subirReferencias(id: number) {
    const lista = this.archivos();
    for (let i = 0; i < lista.length; i++) {
      const f = lista[i];
      this.subiendo.set({ hecho: i, total: lista.length, pct: 0 });
      try {
        await firstValueFrom(this.tipos.subirMuestra(id, f).pipe(
          filter(ev => {
            if (ev.type === HttpEventType.UploadProgress && ev.total) {
              this.subiendo.set({ hecho: i, total: lista.length, pct: Math.round(100 * ev.loaded / ev.total) });
            }
            return ev.type === HttpEventType.Response;
          }),
          last(),
        ));
        // Ya subió: si algo falla más adelante, al reintentar no se repite.
        this.archivos.update(l => l.filter(x => x !== f));
      } catch (err) {
        void Swal.fire('No se subió «' + f.name + '»', mensajeDeError(err, 'No se pudo subir.') + ' El tipo ya quedó guardado: puedes reintentar aquí o subirlo luego desde Referencias.', 'warning');
        throw err;
      }
    }
  }

  cancelar() {
    // Si el tipo ya se creó y sólo faltó una referencia, la página tiene que recargarse.
    this.ref.close(this.creadoId !== null);
  }
}
