import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import { ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import { DetalleResultado, FilaResultado, Regla, ReglaEntrada, TipoDoc, Validador, ValidadoresService } from './validadores.service';

const TIPOS_REGLA = [
  { valor: 'CONTIENE', texto: 'Contiene alguna palabra', ayuda: 'Palabras separadas por coma' },
  { valor: 'CONTIENE_TODAS', texto: 'Contiene todas las palabras', ayuda: 'Palabras separadas por coma' },
  { valor: 'NO_CONTIENE', texto: 'No contiene', ayuda: 'Palabras separadas por coma' },
  { valor: 'REGEX', texto: 'Coincide con una expresión', ayuda: 'Expresión regular' },
  { valor: 'LONGITUD_MINIMA', texto: 'Texto mínimo', ayuda: 'Número de caracteres' },
  { valor: 'CEDULA_TITULAR', texto: 'Aparece la cédula del titular', ayuda: 'No necesita valor' },
  { valor: 'FECHA_RECIENTE', texto: 'Tiene una fecha reciente', ayuda: 'Máximo de días de antigüedad' },
];
const ESTADOS: Record<string, { texto: string; tono: 'ok' | 'warn' | 'danger' | 'neutro' }> = {
  OK: { texto: 'Cumple', tono: 'ok' }, ADVERTENCIA: { texto: 'Advertencia', tono: 'warn' },
  ERROR: { texto: 'No cumple', tono: 'danger' }, SIN_TEXTO: { texto: 'Sin texto', tono: 'neutro' },
};

function reglaVacia(): ReglaEntrada { return { nombre: '', tipo: 'CONTIENE', valor: '', severidad: 'ERROR' }; }

/** Reglas por tipo documental sobre el texto ya leído. Solo informan: ninguna carga se detiene por ellas. */
@Component({
  selector: 'app-area-validadores',
  standalone: true,
  imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, TablaEstandarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './validadores.component.html',
  styleUrl: './validadores.component.css',
})
export class ValidadoresComponent implements OnInit {
  private readonly api = inject(ValidadoresService);

  readonly tiposRegla = TIPOS_REGLA;
  readonly estadosFiltro = Object.entries(ESTADOS).map(([valor, e]) => ({ valor, texto: e.texto }));
  readonly validadores = signal<Validador[]>([]);
  readonly tipos = signal<TipoDoc[]>([]);
  readonly elegidoId = signal<number | null>(null);
  readonly elegido = computed(() => this.validadores().find(v => v.id === this.elegidoId()) ?? null);
  readonly libres = computed(() => {
    const usados = new Set(this.validadores().map(v => v.tipoId));
    return this.tipos().filter(t => !usados.has(t.id));
  });
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);
  readonly ejecutando = signal(false);
  readonly continuar = signal<number | null>(null);

  nuevoTipo: number | null = null;
  regla: ReglaEntrada = reglaVacia();
  readonly editandoId = signal<number | null>(null);

  filtroEstado: string | null = null;
  readonly resultados = signal<FilaResultado[]>([]);
  readonly siguiente = signal<number | null>(null);
  readonly cargando = signal(false);
  readonly detalle = signal<DetalleResultado[] | null>(null);

  readonly columnas: ColumnaTabla<FilaResultado>[] = [
    { id: 'documento', header: 'Documento', valor: f => f.documentoId },
    { id: 'cedula', header: 'Cédula', valor: f => f.cedula },
    { id: 'tipo', header: 'Tipo', valor: f => f.tipo, prioridad: 2 },
    { id: 'estado', header: 'Resultado', valor: f => ESTADOS[f.estado]?.texto ?? f.estado,
      badge: f => ESTADOS[f.estado] ?? { texto: f.estado, tono: 'neutro' } },
    { id: 'fecha', header: 'Validado', valor: f => new Date(f.ejecutadoEn), formato: f => new Date(f.ejecutadoEn).toLocaleString('es-CO'), prioridad: 3 },
  ];
  readonly idFila = (f: FilaResultado) => f.id;

  ngOnInit(): void {
    this.cargarValidadores();
    this.api.tipos().subscribe({ next: t => this.tipos.set(t), error: () => this.tipos.set([]) });
    this.consultarResultados();
  }

  textoTipoRegla(t: string): string { return TIPOS_REGLA.find(x => x.valor === t)?.texto ?? t; }
  ayudaTipo(): string { return TIPOS_REGLA.find(x => x.valor === this.regla.tipo)?.ayuda ?? ''; }

  elegir(id: number | null): void {
    this.elegidoId.set(id);
    this.continuar.set(null);
    this.aviso.set(null);
    this.cancelarEdicion();
  }

  crear(): void {
    if (this.nuevoTipo == null) return;
    this.api.crear(this.nuevoTipo).subscribe({
      next: r => { this.nuevoTipo = null; this.cargarValidadores(r.id); },
      error: e => this.fallo(e),
    });
  }

  activar(v: Validador, activo: boolean): void {
    this.api.activar(v.id, activo).subscribe({ next: () => this.cargarValidadores(v.id), error: e => this.fallo(e) });
  }

  editar(r: Regla): void {
    this.editandoId.set(r.id);
    this.regla = { nombre: r.nombre, tipo: r.tipo, valor: r.valor, severidad: r.severidad, activo: r.activo, orden: r.orden };
  }

  cancelarEdicion(): void { this.editandoId.set(null); this.regla = reglaVacia(); }

  guardarRegla(v: Validador): void {
    this.error.set(null);
    const id = this.editandoId();
    const op = id == null ? this.api.crearRegla(v.id, this.regla) : this.api.actualizarRegla(v.id, id, this.regla);
    op.subscribe({ next: () => { this.cancelarEdicion(); this.cargarValidadores(v.id); }, error: e => this.fallo(e) });
  }

  cambiarRegla(v: Validador, r: Regla, activo: boolean): void {
    this.api.actualizarRegla(v.id, r.id, { nombre: r.nombre, tipo: r.tipo, valor: r.valor, severidad: r.severidad, activo, orden: r.orden })
      .subscribe({ next: () => this.cargarValidadores(v.id), error: e => this.fallo(e) });
  }

  ejecutar(v: Validador, cursor: number | null): void {
    this.ejecutando.set(true);
    this.error.set(null);
    this.api.ejecutar(v.id, cursor).subscribe({
      next: r => {
        this.ejecutando.set(false);
        this.continuar.set(r.siguiente === '' ? null : r.siguiente);
        const partes = Object.entries(r.porEstado).map(([k, n]) => `${ESTADOS[k]?.texto ?? k}: ${n}`).join(' · ');
        this.aviso.set(r.procesados ? `${r.procesados} documentos validados. ${partes}` : 'No hay documentos leídos de este tipo por validar.');
        this.consultarResultados();
      },
      error: e => { this.ejecutando.set(false); this.fallo(e); },
    });
  }

  consultarResultados(): void {
    this.resultados.set([]);
    this.siguiente.set(null);
    this.cargarResultados(null);
  }

  verMas(): void { this.cargarResultados(this.siguiente()); }

  verDetalle(documentoId: number | string): void {
    const id = Number(String(documentoId).trim());
    if (!Number.isFinite(id) || id <= 0) return;
    this.api.detalle(id).subscribe({ next: d => this.detalle.set(d), error: e => this.fallo(e) });
  }

  private cargarResultados(cursor: number | null): void {
    this.cargando.set(true);
    this.api.resultados(this.filtroEstado, null, cursor).subscribe({
      next: p => {
        this.resultados.update(f => [...f, ...p.items]);
        this.siguiente.set(p.siguiente === '' ? null : p.siguiente);
        this.cargando.set(false);
      },
      error: e => { this.cargando.set(false); this.fallo(e); },
    });
  }

  private cargarValidadores(elegir?: number): void {
    this.api.listar().subscribe({
      next: v => { this.validadores.set(v); if (elegir != null) this.elegidoId.set(elegir); },
      error: e => this.fallo(e),
    });
  }

  private fallo(e: any): void {
    this.error.set(e?.status === 403 ? 'Tu rol no puede hacer este cambio.' : (e?.error?.message ?? 'No se pudo completar la acción. Intenta de nuevo.'));
  }
}
