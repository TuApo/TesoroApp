import { ChangeDetectionStrategy, Component, OnInit, ViewChild, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';

import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import { TablaAccionesDirective } from '@/app/shared/components/tabla-estandar/tabla-plantillas.directive';
import { ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import { Actividad, ClienteAlcance, EventoActividad, MisUsuariosService, PersonaUsuario } from './mis-usuarios.service';
import { SolicitudFormularioComponent } from '../solicitudes/solicitud-formulario.component';
import { ContextoSolicitudes, SolicitudesService } from '../solicitudes/solicitudes.service';

const CATEGORIAS: Record<string, string> = { DOCUMENTO: 'Documentos abiertos', SUBIDA: 'Documentos subidos', SOLICITUD: 'Solicitudes' };

/** Mis usuarios: las personas al alcance, sus solicitudes y, para quien puede, su actividad. */
@Component({
  selector: 'app-area-mis-usuarios',
  standalone: true,
  imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, MatTooltipModule,
    TablaEstandarComponent, TablaAccionesDirective, SolicitudFormularioComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './mis-usuarios.component.html',
  styleUrl: './mis-usuarios.component.css',
})
export class MisUsuariosComponent implements OnInit {
  private readonly api = inject(MisUsuariosService);
  private readonly solicitudes = inject(SolicitudesService);

  @ViewChild(SolicitudFormularioComponent) formulario?: SolicitudFormularioComponent;

  texto = '';
  cliente: string | null = null;
  desde = '';
  hasta = '';

  readonly contexto = signal<ContextoSolicitudes | null>(null);
  readonly clientes = signal<ClienteAlcance[]>([]);
  readonly personas = signal<PersonaUsuario[]>([]);
  readonly alcance = signal<string | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);
  readonly pidiendo = signal(false);
  readonly persona = signal<PersonaUsuario | null>(null);
  readonly actividad = signal<Actividad | null>(null);
  readonly cargandoActividad = signal(false);

  readonly columnas: ColumnaTabla<PersonaUsuario>[] = [
    { id: 'nombre', header: 'Persona', valor: p => p.nombre || p.cedula },
    { id: 'cedula', header: 'Cédula', valor: p => p.cedula },
    { id: 'roles', header: 'Roles', valor: p => p.roles.join(', '), prioridad: 2 },
    { id: 'sedes', header: 'Oficinas', valor: p => p.sedes.join(', '), prioridad: 3 },
    { id: 'clientes', header: 'Empresas usuarias', valor: p => p.clientes.length, prioridad: 3 },
    { id: 'reglas', header: 'Reglas', valor: p => p.reglasVigentes, align: 'right', prioridad: 3 },
    { id: 'abiertas', header: 'Solicitudes abiertas', valor: p => p.solicitudesAbiertas, align: 'right', prioridad: 2 },
  ];
  readonly idPersona = (p: PersonaUsuario) => p.cedula;

  readonly columnasEventos: ColumnaTabla<EventoActividad>[] = [
    { id: 'cuando', header: 'Cuándo', valor: e => e.cuando ? new Date(e.cuando) : null, formato: e => e.cuando ? new Date(e.cuando).toLocaleString('es-CO') : '' },
    { id: 'categoria', header: 'Qué', valor: e => CATEGORIAS[e.categoria] ?? e.categoria },
    { id: 'titulo', header: 'Sobre', valor: e => e.titulo },
    { id: 'detalle', header: 'Detalle', valor: e => e.detalle, prioridad: 3 },
    { id: 'fuente', header: 'Fuente', valor: e => e.fuente, prioridad: 3 },
  ];
  readonly idEvento = (_: EventoActividad, i: number) => i;

  ngOnInit(): void {
    this.solicitudes.contexto().subscribe({ next: c => this.contexto.set(c), error: () => this.contexto.set(null) });
    this.api.clientes('').subscribe({ next: c => this.clientes.set(c.items), error: () => this.clientes.set([]) });
    this.consultar();
  }

  consultar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.personas(this.texto, this.cliente).subscribe({
      next: r => { this.personas.set(r.items); this.alcance.set(r.alcance); this.cargando.set(false); },
      error: e => { this.error.set(e?.error?.message ?? 'No se pudieron cargar las personas. Intenta de nuevo.'); this.cargando.set(false); },
    });
  }

  pedir(tipo: string, p: PersonaUsuario): void {
    this.pidiendo.set(true);
    queueMicrotask(() => setTimeout(() => this.formulario?.precargar(tipo, p.cedula, p.nombre ?? '')));
  }

  nueva(): void { this.pidiendo.set(true); }

  creada(id: number): void {
    this.pidiendo.set(false);
    this.aviso.set(`Solicitud ${id} enviada.`);
    this.consultar();
  }

  verActividad(p: PersonaUsuario): void {
    this.persona.set(p);
    this.cargarActividad();
  }

  cargarActividad(): void {
    const p = this.persona();
    if (!p) return;
    this.cargandoActividad.set(true);
    this.actividad.set(null);
    this.error.set(null);
    this.api.actividad(p.cedula, this.desde, this.hasta).subscribe({
      next: a => { this.actividad.set(a); this.cargandoActividad.set(false); },
      error: e => { this.error.set(e?.error?.message ?? 'No se pudo cargar la actividad.'); this.cargandoActividad.set(false); },
    });
  }

  entradas(a: Actividad): { texto: string; total: number }[] {
    return Object.entries(a.porCategoria).map(([k, total]) => ({ texto: CATEGORIAS[k] ?? k, total }));
  }
}
