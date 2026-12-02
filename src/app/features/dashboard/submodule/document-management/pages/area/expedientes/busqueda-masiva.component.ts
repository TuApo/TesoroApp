import { DatePipe, DecimalPipe } from '@angular/common';
import { SelectionModel } from '@angular/cdk/collections';
import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, effect, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { saveAs } from 'file-saver';
import { interval } from 'rxjs';

import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import { ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import { Caso, CasoIn, Criterios, DocCelda, EmpresaUsuaria, ExpedientesService, Exportacion, Organizacion, Permisos, PersonaMasiva, Plantilla, ResultadoMasivo, TipoDoc } from './expedientes.service';
import { FiltroPersonas, MAX_CEDULAS, cedulasDeFilas, contarCedulas, estimarArchivos, faltantes, fechaCorta, filtrarPersonas, mensajeError, nombreZip, porcentaje, textoExportacion, tamano } from './expedientes.util';

/** Pega cédulas → matriz persona × tipo → paquete ZIP. Un caso abierto llena y guarda estos mismos criterios. */
@Component({
  selector: 'app-exp-busqueda',
  standalone: true,
  imports: [DatePipe, DecimalPipe, FormsModule, MatButtonModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressBarModule, MatSelectModule, TablaEstandarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './busqueda-masiva.component.html',
  styleUrl: './expedientes.component.css',
})
export class BusquedaMasivaComponent implements OnInit {
  private readonly api = inject(ExpedientesService);
  private readonly destroyRef = inject(DestroyRef);

  readonly permisos = input.required<Permisos>();
  readonly caso = input<Caso | null>(null);
  readonly casoCerrado = output<void>();

  readonly texto = signal('');
  readonly conteo = computed(() => contarCedulas(this.texto()));
  readonly maxCedulas = MAX_CEDULAS;
  readonly tiposCatalogo = signal<TipoDoc[]>([]);
  readonly tiposPedidos = signal<number[]>([]);
  readonly plantillas = signal<Plantilla[]>([]);
  readonly nombrePlantilla = signal('');
  readonly empresas = signal<EmpresaUsuaria[]>([]);
  readonly porEmpresa = signal(false);
  readonly empresa = signal('');
  readonly oficina = signal('');
  readonly eleccion = signal<string | null>(null);

  readonly resultado = signal<ResultadoMasivo | null>(null);
  readonly buscando = signal(false);
  readonly error = signal<string | null>(null);
  readonly filtro = signal<FiltroPersonas>('TODAS');
  readonly detalle = signal<PersonaMasiva | null>(null);
  readonly aMano = signal<ReadonlySet<number>>(new Set());
  readonly seleccion = new SelectionModel<PersonaMasiva>(true, []);

  readonly organizaciones = signal<Organizacion[]>([]);
  readonly organizacionId = signal('');
  readonly organizacion = computed(() => this.organizaciones().find(o => o.id === this.organizacionId()) ?? null);
  readonly nombre = signal('');
  readonly armando = signal(false);
  readonly exportaciones = signal<Exportacion[]>([]);

  readonly guardando = signal(false);
  readonly formCaso = signal(false);
  readonly casoNombre = signal('');
  readonly casoSolicitante = signal('');
  readonly casoPara = signal('');
  readonly casoDescripcion = signal('');

  readonly filas = computed(() => {
    const r = this.resultado();
    return r ? filtrarPersonas(r.personas, r.tipos, this.filtro()) : [];
  });
  readonly conteos = computed(() => {
    const r = this.resultado();
    if (!r) return null;
    return {
      personas: r.personas.length,
      con: r.personas.filter(p => p.total > 0).length,
      sin: r.sinDocumentos.length,
      incompletas: r.personas.filter(p => p.total > 0 && faltantes(p, r.tipos) > 0).length,
      documentos: r.totalDocumentos,
    };
  });
  readonly columnas = computed<ColumnaTabla<PersonaMasiva>[]>(() => {
    const fijas: ColumnaTabla<PersonaMasiva>[] = [
      { id: 'nombre', header: 'Persona', valor: p => p.nombre || 'Sin nombre', tarjeta: 'titulo', minAncho: '180px' },
      { id: 'cedula', header: 'Cédula', valor: p => p.cedula, tarjeta: 'subtitulo' },
      { id: 'empresa', header: 'Trabaja en', valor: p => p.empresaUsuaria, formato: p => p.empresaUsuaria ?? '—', prioridad: 3 },
      { id: 'total', header: 'Documentos', valor: p => p.total, align: 'right' },
    ];
    return [...fijas, ...(this.resultado()?.tipos ?? []).map<ColumnaTabla<PersonaMasiva>>(t => ({
      id: 't' + t.id, header: t.nombre, align: 'center', prioridad: 2, minAncho: '110px',
      valor: p => p.tipos[String(t.id)]?.n ?? 0,
      badge: p => {
        const c = p.tipos[String(t.id)];
        return c ? { texto: `Sí (${c.n})`, tono: 'ok' } : { texto: 'No', tono: 'danger' };
      },
    }))];
  });
  readonly idFila = (p: PersonaMasiva) => p.cedula;

  readonly textoExportacion = textoExportacion;
  readonly porcentaje = porcentaje;
  readonly tamano = tamano;
  readonly fechaCorta = fechaCorta;

  constructor() {
    effect(() => {
      const c = this.caso();
      if (c) this.cargarCaso(c);
    });
  }

  ngOnInit(): void {
    this.api.tipos().subscribe({ next: t => this.tiposCatalogo.set(t), error: () => this.tiposCatalogo.set([]) });
    this.api.plantillas().subscribe({ next: p => this.plantillas.set(p), error: () => this.plantillas.set([]) });
    this.api.organizaciones().subscribe({
      next: l => {
        this.organizaciones.set([...l.sistema, ...l.guardadas]);
        if (!this.organizacionId()) this.organizacionId.set(l.predeterminadaMasiva);
      },
      error: () => this.error.set('No se pudieron cargar las organizaciones de descarga.'),
    });
    this.refrescarExportaciones();
    // Solo pregunta mientras hay un paquete armándose.
    interval(3000).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (this.exportaciones().some(e => e.puedeDetener)) this.refrescarExportaciones();
    });
  }

  elegirPorEmpresa(): void {
    this.porEmpresa.update(v => !v);
    if (this.porEmpresa() && !this.empresas().length) {
      this.api.empresas().subscribe({ next: e => this.empresas.set(e), error: () => this.empresas.set([]) });
    }
  }

  traerDeEmpresa(): void {
    const empresa = this.empresa().trim();
    if (!empresa) return;
    this.error.set(null);
    this.api.personasDe(empresa, this.oficina().trim() || undefined).subscribe({
      next: r => {
        if (!r.cedulas.length) { this.error.set('No hay personas con contrato activo en esa empresa y oficina.'); return; }
        this.texto.set(r.cedulas.join('\n'));
        this.eleccion.set(`Contrato activo en ${empresa}${this.oficina().trim() ? ' · ' + this.oficina().trim() : ''}`);
        if (r.truncado) this.error.set(`Son más de ${MAX_CEDULAS} personas: solo se tomaron las primeras ${MAX_CEDULAS}.`);
      },
      error: e => this.error.set(mensajeError(e, 'No se pudo consultar la empresa.')),
    });
  }

  async subirArchivo(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const archivo = input.files?.[0];
    input.value = '';
    if (!archivo) return;
    try {
      const XLSX = await import('xlsx');
      const libro = XLSX.read(await archivo.arrayBuffer(), { raw: true });
      const filas = libro.SheetNames.flatMap(h => XLSX.utils.sheet_to_json<unknown[]>(libro.Sheets[h], { header: 1 }));
      const leidas = cedulasDeFilas(filas);
      if (!leidas) { this.error.set('No se encontraron cédulas en el archivo.'); return; }
      this.texto.set(leidas);
      this.eleccion.set(`Lista del archivo ${archivo.name}`);
      this.error.set(null);
    } catch {
      this.error.set('No se pudo leer el archivo. Usa un Excel o un CSV.');
    }
  }

  usarPlantilla(id: number | null): void {
    const p = this.plantillas().find(x => x.id === id);
    if (p) this.tiposPedidos.set(p.tipos);
  }

  guardarPlantilla(): void {
    const nombre = this.nombrePlantilla().trim();
    if (!nombre || !this.tiposPedidos().length) return;
    this.api.guardarPlantilla(nombre, this.tiposPedidos()).subscribe({
      next: p => { this.plantillas.set(p); this.nombrePlantilla.set(''); },
      error: e => this.error.set(mensajeError(e, 'No se pudo guardar la plantilla.')),
    });
  }

  buscar(): void {
    this.buscando.set(true);
    this.error.set(null);
    this.api.masiva(this.texto(), this.tiposPedidos()).subscribe({
      next: r => {
        this.seleccion.clear();
        this.aMano.set(new Set());
        this.detalle.set(null);
        this.filtro.set('TODAS');
        this.resultado.set(r);
        this.buscando.set(false);
      },
      error: e => {
        this.error.set(mensajeError(e, 'No se pudo hacer la búsqueda. Intenta de nuevo.'));
        this.buscando.set(false);
      },
    });
  }

  limpiar(): void {
    this.texto.set('');
    this.eleccion.set(null);
    this.resultado.set(null);
    this.detalle.set(null);
    this.seleccion.clear();
    this.aMano.set(new Set());
  }

  /** Las marcadas o, si no hay ninguna, todas las que se ven. */
  private personasDelPaquete(): PersonaMasiva[] {
    return this.seleccion.selected.length ? this.seleccion.selected : this.filas();
  }

  estimado(): number {
    return estimarArchivos(this.personasDelPaquete(), this.tiposPedidos(), this.organizacion()?.config.soloVigentes ?? true, this.aMano().size);
  }
  cuantasPersonas(): number { return this.personasDelPaquete().length; }

  private criterios(cedulas: string[]): Criterios {
    const org = this.organizacion();
    return {
      cedulas, tipos: this.tiposPedidos(), documentos: [...this.aMano()],
      organizacion: org?.config ?? null, organizacionNombre: org?.nombre ?? null, eleccion: this.eleccion(),
    };
  }

  armar(): void {
    const nombre = this.nombre().trim();
    this.armando.set(true);
    this.error.set(null);
    this.api.pedirExportacion(nombre, this.caso()?.id ?? null, this.criterios(this.personasDelPaquete().map(p => p.cedula))).subscribe({
      next: () => { this.armando.set(false); this.refrescarExportaciones(); },
      error: e => {
        this.error.set(mensajeError(e, 'No se pudo pedir el paquete.'));
        this.armando.set(false);
      },
    });
  }

  refrescarExportaciones(): void {
    this.api.exportaciones().subscribe({ next: r => this.exportaciones.set(r.filas), error: () => undefined });
  }

  descargar(e: Exportacion): void {
    this.api.descargar(e.id).subscribe({
      next: b => saveAs(b, nombreZip(e.nombre, e.listaEn ? new Date(e.listaEn) : new Date())),
      error: () => this.error.set('No se pudo descargar el paquete. Si venció, vuelve a armarlo.'),
    });
  }

  detener(e: Exportacion): void {
    this.api.detener(e.id).subscribe({ next: () => this.refrescarExportaciones(), error: x => this.error.set(mensajeError(x, 'No se pudo detener.')) });
  }

  // ── detalle de la persona ──────────────────────────────────────────────

  celdas(p: PersonaMasiva): { tipo: string; docs: DocCelda[]; n: number }[] {
    const nombres = new Map((this.resultado()?.tipos ?? []).map(t => [String(t.id), t.nombre]));
    return Object.entries(p.tipos).map(([id, c]) => ({ tipo: nombres.get(id) ?? id, docs: c.docs, n: c.n }));
  }

  alternarDoc(id: number, marcado: boolean): void {
    this.aMano.update(s => {
      const n = new Set(s);
      if (marcado) n.add(id); else n.delete(id);
      return n;
    });
  }

  abrirDoc(d: DocCelda): void {
    this.api.contenido(d.id).subscribe({
      next: b => {
        // Solo se muestran PDF e imágenes; lo demás se descarga para no ejecutar contenido en este origen.
        const visible = d.mime === 'application/pdf' || !!d.mime?.startsWith('image/');
        if (!visible) { saveAs(b, d.archivo ?? `documento-${d.id}`); return; }
        const url = URL.createObjectURL(new Blob([b], { type: d.mime! }));
        window.open(url, '_blank', 'noopener');
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      },
      error: e => this.error.set(e?.status === 404 ? 'El archivo no está disponible.' : 'No se pudo abrir el documento.'),
    });
  }

  // ── casos ──────────────────────────────────────────────────────────────

  private cargarCaso(c: Caso): void {
    const crit = c.criterios;
    this.texto.set(crit.cedulas.join('\n'));
    this.tiposPedidos.set(crit.tipos);
    this.eleccion.set(crit.eleccion);
    this.aMano.set(new Set(crit.documentos));
    this.resultado.set(null);
    this.nombre.set(c.nombre);
    this.casoNombre.set(c.nombre);
    this.casoSolicitante.set(c.solicitante ?? '');
    this.casoPara.set(c.paraCuando ?? '');
    this.casoDescripcion.set(c.descripcion ?? '');
    this.formCaso.set(false);
  }

  quitarAMano(): void { this.aMano.set(new Set()); }

  cerrarCaso(): void { this.casoCerrado.emit(); }

  guardarCaso(): void {
    const c = this.caso();
    const cuerpo: CasoIn = {
      nombre: this.casoNombre().trim(), solicitante: this.casoSolicitante().trim() || null, paraCuando: this.casoPara() || null,
      descripcion: this.casoDescripcion().trim() || null,
      criterios: this.criterios(this.texto().split(/[\s,;|/]+/).filter(Boolean)),
    };
    this.guardando.set(true);
    this.error.set(null);
    // Quien no puede editar el caso de otro lo guarda como uno nuevo, suyo.
    const peticion = c?.puedeEditar ? this.api.editarCaso(c.id, cuerpo) : this.api.crearCaso(cuerpo);
    peticion.subscribe({
      next: () => { this.guardando.set(false); this.formCaso.set(false); },
      error: e => { this.error.set(mensajeError(e, 'No se pudo guardar el caso.')); this.guardando.set(false); },
    });
  }
}
