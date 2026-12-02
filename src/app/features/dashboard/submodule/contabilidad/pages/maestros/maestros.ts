import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import Swal from 'sweetalert2';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { ColumnaMetadato, DescriptorMaestro, FilaMaestro, FincoreApi, RecursoMaestro } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';

/** Tope que pide la pantalla; la tabla filtra y ordena en el navegador. */
const LIMITE_FILAS = 1000;

type ValorFormulario = string | boolean | null;
interface Formulario { fila: FilaMaestro | null; valores: Record<string, ValorFormulario>; }

function mensaje(e: unknown, defecto: string): string {
  const x = e as { status?: number; error?: { message?: string } | string | null };
  if (x?.status === 0) return 'No hay conexión con el servicio de contabilidad';
  if (x?.error && typeof x.error === 'object' && x.error.message) return x.error.message;
  return defecto;
}

/**
 * Maestros simples armados desde metadatos [PAR-20]: tabla y formulario salen del descriptor de
 * GET /metadatos/{recurso}. Las reglas (columnas editables, obligatorias, por empresa) las impone el servidor.
 */
@Component({
  selector: 'app-fin-maestros',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, ...TABLA_ESTANDAR],
  templateUrl: './maestros.html',
  styleUrls: ['../../styles/fin-comun.css', './maestros.css'],
})
export class Maestros {
  private api = inject(FincoreApi);
  private ctx = inject(FincoreContexto);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  private qp = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });

  readonly recursos = signal<RecursoMaestro[]>([]);
  readonly elegido = computed(() => this.qp().get('r') ?? this.recursos()[0]?.recurso ?? null);
  readonly descriptor = signal<DescriptorMaestro | null>(null);
  readonly filas = signal<FilaMaestro[]>([]);
  readonly total = signal(0);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly formulario = signal<Formulario | null>(null);
  readonly guardando = signal(false);

  readonly camposFormulario = computed(() => {
    const d = this.descriptor();
    const f = this.formulario();
    if (!d || !f) return [];
    return d.columnas.filter(c => c.editable);
  });

  readonly columnas = computed<ColumnaTabla<FilaMaestro>[]>(() => {
    const d = this.descriptor();
    if (!d) return [];
    return d.columnas.filter(c => !c.llave).map(c => this.columnaTabla(c));
  });

  readonly idFila = (f: FilaMaestro) => String(f[this.descriptor()?.llave ?? 'id']);

  constructor() {
    effect(() => {
      const id = this.ctx.empresaId();
      untracked(() => { if (id) this.cargarRecursos(); });
    });
    effect(() => {
      const r = this.elegido();
      const id = this.ctx.empresaId();
      untracked(() => { if (r && id) this.cargarRecurso(r); });
    });
  }

  private columnaTabla(c: ColumnaMetadato): ColumnaTabla<FilaMaestro> {
    if (c.tipo === 'BOOLEANO') {
      return {
        id: c.nombre, header: c.etiqueta, align: 'center', valor: f => (f[c.nombre] ? 'Sí' : 'No'),
        badge: f => (f[c.nombre] ? { texto: 'Sí', tono: 'ok' } : { texto: 'No', tono: 'neutro' }),
      };
    }
    if (c.tipo === 'JSON') return { id: c.nombre, header: c.etiqueta, prioridad: 2, valor: f => (f[c.nombre] == null ? '' : JSON.stringify(f[c.nombre])) };
    if (c.tipo === 'ENTERO') return { id: c.nombre, header: c.etiqueta, align: 'right', valor: f => f[c.nombre] as number | null };
    return { id: c.nombre, header: c.etiqueta, minAncho: '120px', valor: f => (f[c.nombre] as string | null) ?? '' };
  }

  private cargarRecursos(): void {
    this.api.metadatosRecursos().subscribe({
      next: r => this.recursos.set(r),
      error: e => this.error.set(mensaje(e, 'No se pudieron cargar los maestros')),
    });
  }

  private cargarRecurso(r: string): void {
    this.descriptor.set(null);
    this.filas.set([]);
    this.formulario.set(null);
    this.cargando.set(true);
    this.error.set(null);
    this.api.metadatosDescriptor(r).subscribe({
      next: d => { this.descriptor.set(d); this.cargarFilas(); },
      error: e => { this.error.set(mensaje(e, 'No se pudo describir el maestro')); this.cargando.set(false); },
    });
  }

  private cargarFilas(): void {
    const d = this.descriptor();
    if (!d) return;
    this.cargando.set(true);
    this.api.metadatosFilas(d.recurso, LIMITE_FILAS).subscribe({
      next: r => { this.filas.set(r.filas); this.total.set(r.total); this.cargando.set(false); },
      error: e => { this.error.set(mensaje(e, 'No se pudieron cargar las filas')); this.cargando.set(false); },
    });
  }

  elegir(r: string): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { r }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  nueva(): void {
    const d = this.descriptor();
    if (!d) return;
    const valores: Record<string, ValorFormulario> = {};
    for (const c of d.columnas.filter(x => x.editable)) valores[c.nombre] = this.inicial(c, c.defecto);
    this.formulario.set({ fila: null, valores });
  }

  editar(f: FilaMaestro): void {
    const d = this.descriptor();
    if (!d) return;
    const valores: Record<string, ValorFormulario> = {};
    for (const c of d.columnas.filter(x => x.editable)) valores[c.nombre] = this.inicial(c, f[c.nombre]);
    this.formulario.set({ fila: f, valores });
  }

  private inicial(c: ColumnaMetadato, v: unknown): ValorFormulario {
    if (c.tipo === 'BOOLEANO') return v === true;
    if (v === null || v === undefined) return '';
    return c.tipo === 'JSON' ? JSON.stringify(v) : String(v);
  }

  cancelar(): void { this.formulario.set(null); }

  bloqueado(c: ColumnaMetadato): boolean { return !!this.formulario()?.fila && c.solo_al_crear; }

  valor(c: ColumnaMetadato): string { return String(this.formulario()?.valores[c.nombre] ?? ''); }

  marcado(c: ColumnaMetadato): boolean { return this.formulario()?.valores[c.nombre] === true; }

  poner(c: ColumnaMetadato, v: ValorFormulario): void {
    this.formulario.update(f => (f ? { ...f, valores: { ...f.valores, [c.nombre]: v } } : f));
  }

  texto(ev: Event): string { return (ev.target as HTMLInputElement).value; }

  casilla(ev: Event): boolean { return (ev.target as HTMLInputElement).checked; }

  /** Convierte el formulario al tipo de cada columna. Al editar solo viaja lo que cambió. */
  private cuerpo(d: DescriptorMaestro, f: Formulario): Record<string, unknown> | string {
    const out: Record<string, unknown> = {};
    for (const c of d.columnas.filter(x => x.editable && !(f.fila && x.solo_al_crear))) {
      const crudo = f.valores[c.nombre];
      let v: unknown = crudo;
      if (c.tipo === 'ENTERO') {
        v = crudo === '' ? null : Number(crudo);
        if (v !== null && !Number.isInteger(v)) return `«${c.etiqueta}» debe ser un número entero`;
      } else if (c.tipo === 'JSON') {
        if (crudo === '') v = null;
        else {
          try { v = JSON.parse(String(crudo)); } catch { return `«${c.etiqueta}» no es un JSON válido`; }
        }
      } else if (c.tipo === 'TEXTO' && crudo === '') {
        v = null;
      }
      if (f.fila && this.igual(v, f.fila[c.nombre])) continue;
      if (!f.fila && v === null) continue;   // al crear, lo vacío lo resuelve el servidor (por defecto u obligatoria)
      out[c.nombre] = v;
    }
    return out;
  }

  private igual(a: unknown, b: unknown): boolean {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  }

  guardar(): void {
    const d = this.descriptor();
    const f = this.formulario();
    if (!d || !f) return;
    const cuerpo = this.cuerpo(d, f);
    if (typeof cuerpo === 'string') { void Swal.fire({ icon: 'warning', title: 'Revise el formulario', text: cuerpo }); return; }
    if (f.fila && !Object.keys(cuerpo).length) { this.cancelar(); return; }
    this.guardando.set(true);
    const peticion = f.fila
      ? this.api.metadatosActualizarFila(d.recurso, String(f.fila[d.llave]), cuerpo)
      : this.api.metadatosCrearFila(d.recurso, cuerpo);
    peticion.subscribe({
      next: () => {
        this.guardando.set(false);
        this.formulario.set(null);
        this.cargarFilas();
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2200, showConfirmButton: false, title: 'Guardado' });
      },
      error: e => { this.guardando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo guardar', text: mensaje(e, 'Inténtelo de nuevo') }); },
    });
  }

  async borrar(f: FilaMaestro): Promise<void> {
    const d = this.descriptor();
    if (!d) return;
    const r = await Swal.fire({ icon: 'warning', title: '¿Borrar esta fila?', text: 'No se puede deshacer.', showCancelButton: true, confirmButtonText: 'Borrar', cancelButtonText: 'Cancelar' });
    if (!r.isConfirmed) return;
    this.api.metadatosBorrarFila(d.recurso, String(f[d.llave])).subscribe({
      next: () => this.cargarFilas(),
      error: e => void Swal.fire({ icon: 'warning', title: 'No se pudo borrar', text: mensaje(e, 'Inténtelo de nuevo') }),
    });
  }
}
