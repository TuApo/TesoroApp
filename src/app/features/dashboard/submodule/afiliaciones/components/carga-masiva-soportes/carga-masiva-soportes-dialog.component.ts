import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';

import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';

import { BadgeCelda, ColumnaTabla, TABLA_ESTANDAR } from '../../../../../../shared/components/tabla-estandar';
import { AfiliacionesPegadoService, PegadoItem } from '../../services/afiliaciones-pegado.service';
import { PlantillaEpsService } from '../../services/plantilla-eps.service';
import { TramiteEpsService } from '../../services/tramite-eps.service';
import {
  TipoSoporte, cedulasCandidatas, esBasuraDeZip, esZip, mimeSoporte, nombreBase, nombreConCedula,
  nombreUnico, tandasPorPersona, tipoPorNombre,
} from './carga-masiva-soportes.util';

/** Tope de ms-hr por archivo (TramiteDocumentosService.MAX_ARCHIVO). */
const MAX_ARCHIVO = 10 * 1024 * 1024;
/** Tope de ms-hr por petición: 15 MB de request y 60 archivos; se deja margen. */
const TANDA_BYTES = 12 * 1024 * 1024;
const TANDA_ARCHIVOS = 60;
/** Lotes de consulta (mismo tamaño que el pegado masivo). */
const LOTE_CONSULTA = 150;

type Modo = TipoSoporte | 'NOMBRE';

const TIPOS: { v: TipoSoporte; label: string; corto: string; icono: string; ayuda: string }[] = [
  { v: 'REMISION', label: 'Remisiones', corto: 'Remisión', icono: 'outgoing_mail',
    ayuda: 'Lo que se le envió a la EPS. Marca el trámite como remitido.' },
  { v: 'RESPUESTA', label: 'Respuestas de la EPS', corto: 'Respuesta EPS', icono: 'mark_email_unread',
    ayuda: 'Lo que contestó la EPS. Marca el trámite con respuesta.' },
  { v: 'AFILIACION', label: 'Afiliaciones', corto: 'Afiliación', icono: 'verified',
    ayuda: 'El certificado o la confirmación de afiliación. Marca el trámite como afiliado.' },
];

const ETIQUETA_TRAMITE: Record<string, string> = {
  POR_ENVIAR: 'Por remitir', RADICADA: 'Remitido', CON_RESPUESTA: 'Respuesta EPS',
  CONFIRMADA: 'Afiliado', RECHAZADA: 'Rechazado',
};

/** Un documento de la carga (suelto o sacado del zip). */
interface FilaSoporte {
  id: number;
  /** Ruta tal como venía: «carpeta/del/zip/archivo.pdf» o el nombre del archivo suelto. */
  ruta: string;
  /** De qué zip salió (null = archivo suelto). */
  zip: string | null;
  original: Blob;
  tamano: number;
  mime: string | null;
  candidatas: string[];
  tipoDetectado: TipoSoporte | null;
  // ── Resuelto contra la base ──
  cedula: string | null;
  persona: PegadoItem | null;
  tramiteId: number | null;
  tramiteEstado: string | null;
  // ── Resultado de la subida ──
  enviadoComo?: string;
  resultado?: 'ok' | 'error';
  detalle?: string;
}

type Efecto = 'listo' | 'sin-cedula' | 'no-encontrada' | 'sin-tramite' | 'sin-tipo' | 'no-admitido'
  | 'muy-grande' | 'vacio' | 'cargado' | 'error';

const CHIP: Record<Efecto, BadgeCelda> = {
  'listo':         { texto: 'Listo para cargar', tono: 'info', icono: 'upload' },
  'cargado':       { texto: 'Cargado', tono: 'ok', icono: 'check' },
  'error':         { texto: 'No se cargó', tono: 'danger', icono: 'error_outline' },
  'sin-cedula':    { texto: 'El nombre no trae cédula', tono: 'danger' },
  'no-encontrada': { texto: 'Cédula no encontrada', tono: 'danger' },
  'sin-tramite':   { texto: 'Sin trámite EPS', tono: 'warn' },
  'sin-tipo':      { texto: 'Tipo no reconocido', tono: 'warn' },
  'no-admitido':   { texto: 'Tipo de archivo no admitido', tono: 'neutro' },
  'muy-grande':    { texto: 'Pasa de 10 MB', tono: 'danger' },
  'vacio':         { texto: 'Archivo vacío', tono: 'neutro' },
};

/**
 * CARGA MASIVA DE SOPORTES EPS — Confirmación de ingresos.
 *
 * Sube de una vez los soportes de los 3 tipos del trámite EPS (remisión, respuesta de la EPS,
 * afiliación) para muchas personas. Se elige un .zip (o varios archivos sueltos) y cada
 * documento se asigna a la persona por el NÚMERO DE CÉDULA que trae en el nombre
 * («1067599188_respuesta.pdf»; dentro del zip también vale la carpeta «1067599188/…»).
 *
 * A diferencia de «Soportes EPS en lote» (barra de selección) no hace falta marcar filas: la
 * lista de personas sale de los mismos nombres de los archivos. Antes de subir se muestra quién
 * es cada cédula y en qué estado está su trámite; lo que no se puede cargar se dice por qué.
 *
 * El tipo puede ser uno solo para toda la carga o «según el nombre» (zip con los 3 tipos
 * mezclados: «…_remision.pdf», «…_respuesta.pdf», «…_afiliacion.pdf», o carpetas con esos nombres).
 *
 * Sube por el endpoint de lote que ya existe (`envios-eps/documentos/lote`), en tandas que
 * respetan los topes de ms-hr y que mantienen juntos los documentos de una persona.
 */
@Component({
  selector: 'app-carga-masiva-soportes-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CommonModule, FormsModule, MatDialogModule, MatButtonModule, MatButtonToggleModule, MatIconModule,
    MatFormFieldModule, MatInputModule, MatTooltipModule, MatProgressBarModule, MatSlideToggleModule,
    MatSnackBarModule, ...TABLA_ESTANDAR,
  ],
  templateUrl: './carga-masiva-soportes-dialog.component.html',
  styleUrl: './carga-masiva-soportes-dialog.component.css',
})
export class CargaMasivaSoportesDialogComponent {
  private ref = inject(MatDialogRef<CargaMasivaSoportesDialogComponent, { cargados: number; procesos: number[] }>);
  private pegado = inject(AfiliacionesPegadoService);
  private plantillas = inject(PlantillaEpsService);
  private tramites = inject(TramiteEpsService);
  private snack = inject(MatSnackBar);
  private cdr = inject(ChangeDetectorRef);

  readonly tipos = TIPOS;
  modo: Modo = 'RESPUESTA';
  avanzar = true;
  nota = '';

  paso: 'elegir' | 'preview' = 'elegir';
  filas: FilaSoporte[] = [];
  private seq = 0;
  /** Zips leídos, para el resumen. */
  zips: string[] = [];
  /** Avisos de la lectura (zip dañado, zip dentro de zip…). */
  avisos: string[] = [];

  leyendo = false;
  consultando = false;
  subiendo = false;
  terminado = false;
  avance = { hechas: 0, total: 0 };
  arrastrando = false;

  // ── Tabla del preview ──────────────────────────────────────────────

  readonly columnas: ColumnaTabla<FilaSoporte>[] = [
    { id: 'archivo', header: 'Documento', tarjeta: 'titulo', minAncho: '220px',
      valor: f => f.ruta },
    { id: 'cedula', header: 'Cédula', tarjeta: 'subtitulo',
      valor: f => f.cedula ?? (f.candidatas.join(' · ') || '') },
    { id: 'nombre', header: 'Persona', tarjeta: 'cuerpo',
      valor: f => f.persona?.nombreCompleto ?? '', formato: f => f.persona?.nombreCompleto || '—' },
    { id: 'tipo', header: 'Tipo', tarjeta: 'meta',
      valor: f => this.etiquetaTipo(this.tipoDe(f)) },
    { id: 'tramite', header: 'Trámite EPS', prioridad: 2, tarjeta: 'meta',
      valor: f => f.tramiteEstado ? (ETIQUETA_TRAMITE[f.tramiteEstado] ?? f.tramiteEstado) : '' ,
      formato: f => f.tramiteEstado ? (ETIQUETA_TRAMITE[f.tramiteEstado] ?? f.tramiteEstado) : '—' },
    { id: 'resultado', header: 'Resultado', tarjeta: 'badge',
      valor: f => this.chip(f).texto, badge: f => this.chip(f) },
  ];
  readonly idFila = (f: FilaSoporte) => f.id;
  readonly claseFila = (f: FilaSoporte) => {
    const e = this.efecto(f);
    return e === 'cargado' ? '' : e === 'listo' ? '' : e === 'error' || e === 'no-encontrada' || e === 'sin-cedula' || e === 'muy-grande'
      ? 'te-fila--peligro' : 'te-fila--atenuada';
  };

  // ── Paso 1: elegir archivos ────────────────────────────────────────

  async alElegir(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const archivos = Array.from(input.files ?? []);
    input.value = '';
    await this.agregar(archivos);
  }

  alArrastrar(ev: DragEvent, dentro: boolean) {
    ev.preventDefault();
    if (this.arrastrando !== dentro) { this.arrastrando = dentro; this.cdr.markForCheck(); }
  }

  async alSoltar(ev: DragEvent) {
    ev.preventDefault();
    this.arrastrando = false;
    await this.agregar(Array.from(ev.dataTransfer?.files ?? []));
  }

  private async agregar(archivos: File[]) {
    if (!archivos.length || this.leyendo) return;
    this.leyendo = true;
    this.cdr.markForCheck();
    try {
      for (const f of archivos) {
        if (esZip(f.name, f.type)) await this.abrirZip(f, f.name, 0);
        else this.nuevaFila(f.name, null, f);
      }
    } finally {
      this.leyendo = false;
      this.cdr.markForCheck();
    }
  }

  private async abrirZip(blob: Blob, nombre: string, nivel: number) {
    let zip: any;
    try {
      const JSZip = (await import('jszip')).default;
      zip = await JSZip.loadAsync(blob);
    } catch {
      this.avisos.push(`${nombre}: no se pudo abrir el zip (¿está dañado o protegido con clave?).`);
      return;
    }
    if (nivel === 0) this.zips.push(nombre);
    const entradas = Object.values(zip.files as Record<string, any>).filter((e: any) => !e.dir && !esBasuraDeZip(e.name));
    for (const e of entradas as any[]) {
      const contenido: Blob = await e.async('blob');
      if (esZip(e.name)) {
        if (nivel < 1) await this.abrirZip(contenido, `${nombre} › ${e.name}`, nivel + 1);
        else this.avisos.push(`${e.name}: zip dentro de zip dentro de zip, no se abre.`);
        continue;
      }
      this.nuevaFila(e.name, nombre, contenido);
    }
  }

  private nuevaFila(ruta: string, zip: string | null, contenido: Blob) {
    this.filas = [...this.filas, {
      id: ++this.seq, ruta, zip, original: contenido, tamano: contenido.size,
      mime: mimeSoporte(ruta), candidatas: cedulasCandidatas(ruta), tipoDetectado: tipoPorNombre(ruta),
      cedula: null, persona: null, tramiteId: null, tramiteEstado: null,
    }];
  }

  quitarTodo() {
    this.filas = [];
    this.zips = [];
    this.avisos = [];
    this.terminado = false;
    this.paso = 'elegir';
  }

  get totalDocumentos(): number { return this.filas.length; }
  get totalConCedula(): number { return this.filas.filter(f => f.candidatas.length).length; }
  get cedulasDistintas(): number {
    return new Set(this.filas.flatMap(f => f.candidatas.slice(0, 1))).size;
  }

  // ── Paso 2: identificar a cada persona ─────────────────────────────

  async identificar() {
    const cedulas = [...new Set(this.filas.flatMap(f => f.candidatas))];
    this.consultando = true;
    this.avance = { hechas: 0, total: cedulas.length };
    this.cdr.markForCheck();
    try {
      const porCedula = new Map<string, PegadoItem>();
      for (let i = 0; i < cedulas.length; i += LOTE_CONSULTA) {
        const lote = cedulas.slice(i, i + LOTE_CONSULTA);
        const r = await firstValueFrom(this.pegado.lookup(lote));
        for (const it of r.items) if (it.encontrado) porCedula.set(String(it.entrada).trim(), it);
        this.avance = { hechas: Math.min(i + lote.length, cedulas.length), total: cedulas.length };
        this.cdr.markForCheck();
      }
      // La primera candidata que existe es la persona (el nombre puede traer también fechas u otros números).
      for (const f of this.filas) {
        const c = f.candidatas.find(x => porCedula.has(x)) ?? null;
        f.cedula = c ?? f.candidatas[0] ?? null;
        f.persona = c ? porCedula.get(c)! : null;
      }
      // Estado del trámite EPS de cada contrato encontrado.
      const procesos = [...new Set(this.filas.map(f => f.persona?.procesoId).filter((p): p is number => p != null))];
      const tramitePorProceso = new Map<number, { id: number | null; estado: string | null }>();
      for (let i = 0; i < procesos.length; i += LOTE_CONSULTA) {
        const estados = await firstValueFrom(this.plantillas.estadoDocumentos(procesos.slice(i, i + LOTE_CONSULTA)));
        for (const e of estados) tramitePorProceso.set(e.procesoId, { id: e.tramiteId, estado: e.tramiteEstado });
      }
      for (const f of this.filas) {
        const t = f.persona?.procesoId != null ? tramitePorProceso.get(f.persona.procesoId) : undefined;
        f.tramiteId = t?.id ?? null;
        f.tramiteEstado = t?.estado ?? null;
      }
      this.filas = [...this.filas];
      this.paso = 'preview';
    } catch (err) {
      const e = (err as { error?: { error?: string } })?.error?.error;
      this.snack.open(e || 'No se pudieron consultar las cédulas', 'Cerrar', { duration: 6000 });
    } finally {
      this.consultando = false;
      this.cdr.markForCheck();
    }
  }

  // ── Qué pasa con cada documento ────────────────────────────────────

  tipoDe(f: FilaSoporte): TipoSoporte | null {
    return this.modo === 'NOMBRE' ? f.tipoDetectado : this.modo;
  }

  etiquetaTipo(t: TipoSoporte | null): string {
    return t ? TIPOS.find(x => x.v === t)!.corto : 'Sin tipo';
  }

  efecto(f: FilaSoporte): Efecto {
    if (f.resultado === 'ok') return 'cargado';
    if (f.resultado === 'error') return 'error';
    if (!f.mime) return 'no-admitido';
    if (!f.tamano) return 'vacio';
    if (f.tamano > MAX_ARCHIVO) return 'muy-grande';
    if (!f.candidatas.length) return 'sin-cedula';
    if (!f.persona) return 'no-encontrada';
    if (!f.tramiteId) return 'sin-tramite';
    if (!this.tipoDe(f)) return 'sin-tipo';
    return 'listo';
  }

  chip(f: FilaSoporte): BadgeCelda {
    const e = this.efecto(f);
    const base = CHIP[e];
    const ayuda = e === 'error' || (e === 'cargado' && f.detalle) ? f.detalle
      : e === 'sin-tramite' ? 'El contrato no tiene trámite EPS abierto: ábrelo con «Confirmar datos» en Envíos a EPS.'
      : e === 'sin-tipo' ? 'El nombre no dice si es remisión, respuesta o afiliación (o dice dos a la vez).'
      : e === 'no-encontrada' ? 'Ninguna persona con contrato tiene esa cédula.'
      : e === 'sin-cedula' ? 'Ponle la cédula al nombre del documento, p. ej. 1067599188_respuesta.pdf.'
      : undefined;
    return { ...base, ayuda, texto: e === 'cargado' && f.detalle ? 'Cargado (con aviso)' : base.texto };
  }

  get listos(): FilaSoporte[] { return this.filas.filter(f => this.efecto(f) === 'listo'); }

  conteo(e: Efecto): number { return this.filas.filter(f => this.efecto(f) === e).length; }

  get personasListas(): number { return new Set(this.listos.map(f => f.cedula)).size; }

  conteoTipo(t: TipoSoporte): number { return this.listos.filter(f => this.tipoDe(f) === t).length; }

  /** Cédulas que no se pudieron identificar, para copiarlas a Excel. */
  copiarProblemas() {
    const lineas = this.filas.filter(f => ['sin-cedula', 'no-encontrada', 'sin-tramite', 'sin-tipo', 'error', 'muy-grande']
      .includes(this.efecto(f))).map(f => `${f.ruta}\t${f.cedula ?? ''}\t${this.chip(f).texto}`);
    navigator.clipboard?.writeText(lineas.join('\n')).then(
      () => this.snack.open(`${lineas.length} fila(s) copiadas`, 'Cerrar', { duration: 2500 }),
      () => this.snack.open('No se pudo copiar al portapapeles', 'Cerrar', { duration: 3000 }));
  }

  // ── Paso 3: subir ──────────────────────────────────────────────────

  async cargar() {
    const listos = this.listos;
    if (!listos.length || this.subiendo) return;
    this.subiendo = true;
    this.avance = { hechas: 0, total: listos.length };
    this.cdr.markForCheck();

    // Nombre con el que viaja cada documento: con la cédula al frente y único en la carga
    // (ms-hr responde los problemas por nombre de archivo).
    const usados = new Set<string>();
    const porNombre = new Map<string, FilaSoporte>();
    const preparados: { fila: FilaSoporte; archivo: File; tipo: TipoSoporte }[] = [];
    for (const f of listos) {
      const nombre = nombreUnico(nombreConCedula(f.ruta, f.cedula!), usados);
      f.enviadoComo = nombre;
      f.resultado = undefined;
      f.detalle = undefined;
      porNombre.set(nombre, f);
      preparados.push({ fila: f, archivo: new File([f.original], nombre, { type: f.mime! }), tipo: this.tipoDe(f)! });
    }

    let cargados = 0;
    try {
      for (const tipo of TIPOS.map(t => t.v)) {
        const delTipo = preparados.filter(p => p.tipo === tipo);
        if (!delTipo.length) continue;
        const tandas = tandasPorPersona(
          delTipo.map(p => ({ clave: p.fila.cedula!, tamano: p.archivo.size, item: p })), TANDA_BYTES, TANDA_ARCHIVOS);
        for (const tanda of tandas) {
          const procesos = [...new Set(tanda.map(p => p.fila.persona!.procesoId!))];
          try {
            const r = await firstValueFrom(this.tramites.subirLote(procesos, tipo, tanda.map(p => p.archivo),
              this.nota.trim() || null, this.avanzar));
            cargados += r.cargados;
            this.aplicarDetalles(tanda.map(p => p.fila), r.detalles, porNombre);
          } catch (err) {
            const e = (err as { error?: { error?: string }; status?: number });
            const msg = e?.error?.error || (e?.status === 0 ? 'Sin conexión con el servidor' : `Error del servidor (HTTP ${e?.status ?? '?'})`);
            for (const p of tanda) { p.fila.resultado = 'error'; p.fila.detalle = msg; }
          }
          this.avance = { hechas: this.avance.hechas + tanda.length, total: listos.length };
          this.filas = [...this.filas];
          this.cdr.markForCheck();
        }
      }
    } finally {
      this.subiendo = false;
      this.terminado = true;
      this.filas = [...this.filas];
      this.cdr.markForCheck();
    }
    const fallidos = listos.filter(f => f.resultado === 'error').length;
    this.snack.open(`${cargados} de ${listos.length} soporte(s) cargado(s)` + (fallidos ? ` · ${fallidos} con problema` : ''),
      'Cerrar', { duration: fallidos ? 9000 : 4000 });
  }

  /**
   * ms-hr responde los problemas como texto: «<archivo>: <motivo>» si el archivo no entró y
   * «<cédula>: no se movió el estado: …» si entró pero el trámite no avanzó.
   */
  private aplicarDetalles(tanda: FilaSoporte[], detalles: string[], porNombre: Map<string, FilaSoporte>) {
    const errores = new Map<FilaSoporte, string>();
    const avisosCedula = new Map<string, string>();
    for (const d of detalles || []) {
      const i = d.indexOf(': ');
      const clave = i < 0 ? d : d.slice(0, i);
      const motivo = i < 0 ? d : d.slice(i + 2);
      const fila = porNombre.get(clave);
      if (fila) errores.set(fila, motivo);
      else avisosCedula.set(clave, motivo);
    }
    for (const f of tanda) {
      const e = errores.get(f);
      if (e) { f.resultado = 'error'; f.detalle = e; continue; }
      f.resultado = 'ok';
      const aviso = avisosCedula.get(f.cedula ?? '') ?? avisosCedula.get((f.persona?.cedula ?? '').trim());
      if (aviso) f.detalle = aviso.replace(/^no se movió el estado: /, 'Cargado, pero el trámite no cambió de estado: ');
    }
  }

  cerrar() {
    const cargadas = this.filas.filter(f => f.resultado === 'ok');
    this.ref.close({
      cargados: cargadas.length,
      procesos: [...new Set(cargadas.map(f => f.persona?.procesoId).filter((p): p is number => p != null))],
    });
  }

  nombreBase = nombreBase;
}
