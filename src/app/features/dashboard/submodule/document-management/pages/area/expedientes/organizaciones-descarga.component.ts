import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { TablaAccionesDirective } from '@/app/shared/components/tabla-estandar/tabla-plantillas.directive';
import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import { ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import { ConfigOrganizacion, ExpedientesService, ListadoOrganizaciones, Organizacion, Seccion, TipoDoc, VistaPrevia } from './expedientes.service';
import { mensajeError } from './expedientes.util';

const ALCANCES: Record<string, string> = { AMBOS: 'Individual y masiva', INDIVIDUAL: 'Individual', MASIVA: 'Masiva' };

/** Cómo se arma el ZIP: carpetas, secciones y nombres, guardados para volver a usarlos. */
@Component({
  selector: 'app-exp-organizaciones',
  standalone: true,
  imports: [FormsModule, MatButtonModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, TablaEstandarComponent, TablaAccionesDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './expedientes.component.css',
  templateUrl: './organizaciones-descarga.component.html',
})
export class OrganizacionesDescargaComponent implements OnInit {
  private readonly api = inject(ExpedientesService);

  readonly listado = signal<ListadoOrganizaciones | null>(null);
  readonly filas = signal<Organizacion[]>([]);
  readonly tipos = signal<TipoDoc[]>([]);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);

  readonly editandoId = signal<string | null>(null);
  readonly abierto = signal(false);
  readonly nombre = signal('');
  readonly descripcion = signal('');
  readonly alcance = signal('AMBOS');
  readonly predeterminada = signal(false);
  readonly config = signal<ConfigOrganizacion | null>(null);
  readonly previa = signal<VistaPrevia | null>(null);
  readonly alcances = Object.entries(ALCANCES).map(([valor, texto]) => ({ valor, texto }));

  readonly idFila = (o: Organizacion) => o.id;
  readonly columnas: ColumnaTabla<Organizacion>[] = [
    { id: 'nombre', header: 'Organización', valor: o => o.nombre, tarjeta: 'titulo', minAncho: '180px' },
    { id: 'descripcion', header: 'Qué hace', valor: o => o.descripcion, formato: o => o.descripcion ?? '—', tarjeta: 'cuerpo', prioridad: 2 },
    { id: 'alcance', header: 'Para', valor: o => ALCANCES[o.alcance] ?? o.alcance, prioridad: 3 },
    { id: 'origen', header: 'Origen', valor: o => o.sistema ? 'Sistema' : 'Guardada', tarjeta: 'badge',
      badge: o => o.predeterminada ? { texto: 'Predeterminada', tono: 'ok' } : o.sistema ? { texto: 'Sistema', tono: 'neutro' } : { texto: 'Guardada', tono: 'info' } },
    { id: 'autor', header: 'De', valor: o => o.creadoPorNombre, formato: o => o.creadoPorNombre ?? '—', prioridad: 3 },
  ];

  ngOnInit(): void {
    this.cargar();
    this.api.tipos().subscribe({ next: t => this.tipos.set(t), error: () => this.tipos.set([]) });
  }

  cargar(): void {
    this.cargando.set(true);
    this.api.organizaciones().subscribe({
      next: l => { this.listado.set(l); this.filas.set([...l.guardadas, ...l.sistema]); this.cargando.set(false); },
      error: e => { this.error.set(mensajeError(e, 'No se pudieron cargar las organizaciones.')); this.cargando.set(false); },
    });
  }

  nueva(desde?: Organizacion): void {
    const base = desde ?? this.listado()?.sistema[0];
    if (!base) return;
    this.editandoId.set(null);
    this.nombre.set(desde ? `${desde.nombre} (copia)` : '');
    this.descripcion.set(desde?.descripcion ?? '');
    this.alcance.set('AMBOS');
    this.predeterminada.set(false);
    this.config.set(structuredClone(base.config));
    this.previa.set(null);
    this.error.set(null);
    this.abierto.set(true);
  }

  editar(o: Organizacion): void {
    this.editandoId.set(o.id);
    this.nombre.set(o.nombre);
    this.descripcion.set(o.descripcion ?? '');
    this.alcance.set(o.alcance);
    this.predeterminada.set(o.predeterminada);
    this.config.set(structuredClone(o.config));
    this.previa.set(null);
    this.error.set(null);
    this.abierto.set(true);
  }

  cambiar<K extends keyof ConfigOrganizacion>(campo: K, valor: ConfigOrganizacion[K]): void {
    this.config.update(c => c ? { ...c, [campo]: valor } : c);
    this.previa.set(null);
  }

  moverNivel(i: number, paso: number): void {
    const n = [...(this.config()?.niveles ?? [])];
    const j = i + paso;
    if (j < 0 || j >= n.length) return;
    [n[i], n[j]] = [n[j], n[i]];
    this.cambiar('niveles', n);
  }
  quitarNivel(i: number): void { this.cambiar('niveles', (this.config()?.niveles ?? []).filter((_, x) => x !== i)); }
  agregarNivel(code: string): void { this.cambiar('niveles', [...(this.config()?.niveles ?? []), code]); }
  nombreNivel(code: string): string { return this.listado()?.niveles.find(n => n.code === code)?.nombre.replace('Una carpeta por ', '') ?? code; }
  nivelesLibres() { return (this.listado()?.niveles ?? []).filter(n => !this.config()?.niveles.includes(n.code)); }

  agregarSeccion(): void { this.cambiar('secciones', [...(this.config()?.secciones ?? []), { nombre: '', tipos: [] }]); }
  quitarSeccion(i: number): void { this.cambiar('secciones', (this.config()?.secciones ?? []).filter((_, x) => x !== i)); }
  cambiarSeccion(i: number, parte: Partial<Seccion>): void {
    this.cambiar('secciones', (this.config()?.secciones ?? []).map((s, x) => x === i ? { ...s, ...parte } : s));
  }

  verEjemplo(): void {
    const c = this.config();
    if (!c) return;
    this.error.set(null);
    this.api.vistaPrevia(c).subscribe({ next: v => this.previa.set(v), error: e => this.error.set(mensajeError(e, 'Revisa la organización.')) });
  }

  guardar(): void {
    const config = this.config();
    if (!config) return;
    const cuerpo = { nombre: this.nombre().trim(), descripcion: this.descripcion().trim() || null, alcance: this.alcance(), predeterminada: this.predeterminada(), config };
    const id = this.editandoId();
    this.error.set(null);
    (id ? this.api.editarOrganizacion(id, cuerpo) : this.api.crearOrganizacion(cuerpo)).subscribe({
      next: () => { this.abierto.set(false); this.cargar(); },
      error: e => this.error.set(mensajeError(e, 'No se pudo guardar la organización.')),
    });
  }

  quitar(o: Organizacion): void {
    if (!confirm(`¿Quitar «${o.nombre}» de la lista? Los casos que ya la usan conservan su copia.`)) return;
    this.api.quitarOrganizacion(o.id).subscribe({ next: () => this.cargar(), error: e => this.error.set(mensajeError(e, 'No se pudo quitar.')) });
  }
}
