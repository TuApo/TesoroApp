import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import { ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import { ContextoSolicitudes, DetalleSolicitud, FiltrosSolicitudes, Solicitud, SolicitudesService } from './solicitudes.service';
import { SolicitudFormularioComponent } from './solicitud-formulario.component';
import { TEXTO_ESTADO, TEXTO_EVENTO, TEXTO_TIPO, estaVencida } from './solicitudes.util';

const LIMITE = 100;

/** Bandeja de solicitudes de usuarios, accesos y documentos. Aprobar no crea cuentas: solo registra. */
@Component({
  selector: 'app-area-solicitudes',
  standalone: true,
  imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule,
    TablaEstandarComponent, SolicitudFormularioComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './solicitudes.component.html',
  styleUrl: './solicitudes.component.css',
})
export class SolicitudesComponent implements OnInit {
  private readonly api = inject(SolicitudesService);

  readonly textoTipo = TEXTO_TIPO;
  readonly textoEstado = TEXTO_ESTADO;
  readonly textoEvento = TEXTO_EVENTO;
  readonly tipos = Object.entries(TEXTO_TIPO).map(([valor, texto]) => ({ valor, texto }));
  readonly estados = Object.entries(TEXTO_ESTADO).map(([valor, texto]) => ({ valor, texto }));

  filtros: FiltrosSolicitudes = { abiertas: false };
  texto = '';

  readonly contexto = signal<ContextoSolicitudes | null>(null);
  readonly filas = signal<Solicitud[]>([]);
  readonly siguiente = signal<number | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);
  readonly creando = signal(false);
  readonly detalle = signal<DetalleSolicitud | null>(null);
  readonly ocupado = signal(false);

  readonly columnas: ColumnaTabla<Solicitud>[] = [
    { id: 'id', header: 'N.º', valor: s => s.id, prioridad: 2 },
    { id: 'titulo', header: 'Solicitud', valor: s => s.titulo },
    { id: 'estado', header: 'Estado', valor: s => TEXTO_ESTADO[s.estado] ?? s.estado,
      badge: s => ({ texto: TEXTO_ESTADO[s.estado] ?? s.estado, tono: s.estado === 'APROBADA' ? 'ok' : s.estado === 'RECHAZADA' ? 'danger'
        : s.estado === 'CANCELADA' ? 'neutro' : s.estado === 'EN_REVISION' ? 'info' : 'warn' }) },
    { id: 'solicitante', header: 'Pidió', valor: s => s.solicitanteNombre || s.solicitanteId, prioridad: 2 },
    { id: 'cliente', header: 'Empresa usuaria', valor: s => s.clienteNombre, prioridad: 3 },
    { id: 'prioridad', header: 'Prioridad', valor: s => s.prioridad, prioridad: 3 },
    { id: 'vence', header: 'Vence', valor: s => s.venceEn ? new Date(s.venceEn) : null, prioridad: 2,
      formato: s => s.venceEn ? new Date(s.venceEn).toLocaleDateString('es-CO') : '',
      badge: s => estaVencida(s.estado, s.venceEn) ? { texto: 'Vencida', tono: 'danger' } : null },
    { id: 'administracion', header: 'Administración', valor: s => s.administracionEstado, prioridad: 3,
      badge: s => s.administracionEstado === 'PENDIENTE' ? { texto: 'Falta hacerlo', tono: 'warn' }
        : s.administracionEstado === 'HECHA' ? { texto: 'Hecho', tono: 'ok' } : null },
  ];
  readonly idFila = (s: Solicitud) => s.id;

  comentario = '';
  resolucion = '';

  ngOnInit(): void {
    this.api.contexto().subscribe({
      next: c => this.contexto.set(c),
      error: e => this.error.set(e?.error?.message ?? 'No se pudo cargar la bandeja.'),
    });
    this.consultar();
  }

  consultar(): void {
    this.filas.set([]);
    this.siguiente.set(null);
    this.cargar(null);
  }

  verMas(): void { this.cargar(this.siguiente()); }

  abrir(s: Solicitud): void {
    this.aviso.set(null);
    this.api.detalle(s.id).subscribe({
      next: d => { this.detalle.set(d); this.comentario = ''; this.resolucion = ''; },
      error: e => this.error.set(e?.error?.message ?? 'No se pudo abrir la solicitud.'),
    });
  }

  creada(id: number): void {
    this.creando.set(false);
    this.aviso.set(`Solicitud ${id} enviada.`);
    this.consultar();
  }

  esMia(s: Solicitud): boolean {
    const yo = this.contexto()?.usuarioId?.replace(/-/g, '').toLowerCase();
    return !!yo && s.solicitanteId.replace(/-/g, '').toLowerCase() === yo;
  }

  abierta(s: Solicitud): boolean { return s.estado === 'PENDIENTE' || s.estado === 'EN_REVISION'; }

  comentar(id: number): void {
    if (!this.comentario.trim()) return;
    this.ejecutar(this.api.comentar(id, this.comentario.trim()));
  }
  tomar(id: number): void { this.ejecutar(this.api.tomar(id)); }
  aprobar(id: number): void { this.ejecutar(this.api.aprobar(id, this.resolucion.trim() || null)); }
  rechazar(id: number): void {
    if (!this.resolucion.trim()) { this.error.set('Escribe por qué no se aprueba.'); return; }
    this.ejecutar(this.api.rechazar(id, this.resolucion.trim()));
  }
  cancelar(id: number): void { this.ejecutar(this.api.cancelar(id, this.resolucion.trim() || null)); }
  administracionHecha(id: number): void { this.ejecutar(this.api.administracionHecha(id, this.resolucion.trim() || null)); }

  /** Lo pedido, ya en palabras. */
  datosVisibles(s: Solicitud): { etiqueta: string; valor: string }[] {
    const salida: { etiqueta: string; valor: string }[] = [];
    const p = s.datos['persona'];
    if (p) {
      salida.push({ etiqueta: 'Documento', valor: `${p.documentoTipo} ${p.documento}` });
      salida.push({ etiqueta: 'Nombre', valor: `${p.nombres} ${p.apellidos}` });
      if (p.correo) salida.push({ etiqueta: 'Correo', valor: p.correo });
      if (p.telefono) salida.push({ etiqueta: 'Teléfono', valor: p.telefono });
      if (p.cargo) salida.push({ etiqueta: 'Cargo', valor: p.cargo });
    }
    const u = s.datos['usuarioObjetivo'];
    if (u) salida.push({ etiqueta: 'Persona', valor: `${u.nombre || ''} ${u.cedula}`.trim() });
    if (s.datos['documentoPedido']) salida.push({ etiqueta: 'Documento pedido', valor: s.datos['documentoPedido'] });
    return salida;
  }

  fecha(iso: string | null): string { return iso ? new Date(iso).toLocaleString('es-CO') : ''; }

  private ejecutar(o: import('rxjs').Observable<DetalleSolicitud>): void {
    this.ocupado.set(true);
    this.error.set(null);
    o.subscribe({
      next: d => {
        this.ocupado.set(false);
        this.detalle.set(d);
        this.comentario = '';
        this.resolucion = '';
        this.aviso.set(d.aviso ?? null);
        this.consultar();
      },
      error: e => { this.ocupado.set(false); this.error.set(e?.error?.message ?? 'No se pudo completar. Intenta de nuevo.'); },
    });
  }

  private cargar(cursor: number | null): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.listar({ ...this.filtros, q: this.texto }, cursor, LIMITE).subscribe({
      next: p => {
        this.filas.update(f => [...f, ...p.items]);
        this.siguiente.set(p.siguiente === '' ? null : p.siguiente);
        this.cargando.set(false);
      },
      error: e => {
        this.error.set(e?.error?.message ?? 'No se pudieron cargar las solicitudes. Intenta de nuevo.');
        this.cargando.set(false);
      },
    });
  }
}
