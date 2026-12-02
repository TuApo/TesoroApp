import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';

import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import { TablaAccionesDirective } from '@/app/shared/components/tabla-estandar/tabla-plantillas.directive';
import { ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import {
  AccesosService, CambioRegla, CatalogoAccesos, ModoRol, Opcion, Regla, SimulacionDocumento, SimulacionPersona, Vinculo,
} from './accesos.service';
import { ALCANCES, SUJETOS, armarAlcances, armarSujetos, cedulasDeTexto, textoError } from './accesos.util';

function formularioVacio() {
  return {
    sujetoTipo: 'ROL', sujetoValores: [] as string[], cedulas: '',
    alcanceTipo: 'TODO', alcanceValores: [] as string[],
    tipos: [] as number[], ver: true, descargar: true,
    vigenteDesde: '', vigenteHasta: '', nombre: '', motivo: '',
  };
}

/** Accesos: reglas, modos por rol, usuarios de cliente y simulador. Las reglas aún no cambian lo que nadie ve. */
@Component({
  selector: 'app-area-accesos',
  standalone: true,
  imports: [FormsModule, MatButtonModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule,
    MatTabsModule, MatTooltipModule, TablaEstandarComponent, TablaAccionesDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './accesos.component.html',
  styleUrl: './accesos.component.css',
})
export class AccesosComponent implements OnInit {
  private readonly api = inject(AccesosService);

  readonly textoSujetos = SUJETOS;
  readonly textoAlcances = ALCANCES;
  readonly sujetosLista = Object.entries(SUJETOS).map(([valor, texto]) => ({ valor, texto }));
  readonly alcancesLista = Object.entries(ALCANCES).map(([valor, texto]) => ({ valor, texto }));

  readonly catalogo = signal<CatalogoAccesos | null>(null);
  readonly reglas = signal<Regla[]>([]);
  readonly cargando = signal(false);
  readonly guardando = signal(false);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);

  readonly puedeEditar = computed(() => this.catalogo()?.puedeEditar === true);
  readonly mostrarFormulario = signal(false);
  readonly editandoId = signal<number | null>(null);
  form = formularioVacio();

  readonly historialDe = signal<Regla | null>(null);
  readonly historial = signal<CambioRegla[]>([]);

  readonly modos = signal<ModoRol[]>([]);
  readonly noAcotables = signal<string[]>([]);
  readonly siempreReglas = signal<string[]>([]);

  readonly vinculos = signal<Vinculo[]>([]);
  vinculo = { cedula: '', cliente: '' };

  simCedula = '';
  simDocumento: number | null = null;
  readonly simulandoPersona = signal(false);
  readonly simulandoDocumento = signal(false);
  readonly simPersona = signal<SimulacionPersona | null>(null);
  readonly simDoc = signal<SimulacionDocumento | null>(null);

  readonly columnas: ColumnaTabla<Regla>[] = [
    { id: 'nombre', header: 'Regla', valor: r => r.nombre || `Regla ${r.id}` },
    { id: 'sujeto', header: 'Quién', valor: r => this.quien(r) },
    { id: 'alcance', header: 'Dónde', valor: r => this.donde(r) },
    { id: 'tipos', header: 'Tipos', valor: r => r.tipos.length ? this.nombresTipos(r.tipos) : 'Todos', prioridad: 3 },
    { id: 'acciones', header: 'Puede', valor: r => r.acciones.includes('DESCARGAR') ? 'Ver y descargar' : 'Ver', prioridad: 2 },
    { id: 'vigencia', header: 'Vigencia', valor: r => this.vigencia(r), prioridad: 3 },
    { id: 'estado', header: 'Estado', valor: r => r.vigente ? 'Vigente' : r.activa ? 'Fuera de fechas' : 'Desactivada',
      badge: r => r.vigente ? { texto: 'Vigente', tono: 'ok' } : r.activa ? { texto: 'Fuera de fechas', tono: 'warn' } : { texto: 'Desactivada', tono: 'neutro' } },
  ];
  readonly idRegla = (r: Regla) => r.id;

  readonly columnasCambios: ColumnaTabla<CambioRegla>[] = [
    { id: 'en', header: 'Cuándo', valor: c => c.en ? new Date(c.en) : null, formato: c => c.en ? new Date(c.en).toLocaleString('es-CO') : '' },
    { id: 'accion', header: 'Qué pasó', valor: c => c.accion },
    { id: 'actor', header: 'Quién', valor: c => c.actorId },
    { id: 'motivo', header: 'Motivo', valor: c => c.motivo },
  ];
  readonly idCambio = (c: CambioRegla) => c.id;

  readonly columnasModos: ColumnaTabla<ModoRol>[] = [
    { id: 'rol', header: 'Rol', valor: m => m.rol },
    { id: 'modo', header: 'Modo', valor: m => m.modo,
      badge: m => m.modo === 'POR_REGLAS' ? { texto: 'Por reglas', tono: 'violet' } : { texto: 'Abierto', tono: 'neutro' } },
  ];
  readonly idModo = (m: ModoRol) => m.rol;

  readonly columnasVinculos: ColumnaTabla<Vinculo>[] = [
    { id: 'cedula', header: 'Cédula', valor: v => v.cedula },
    { id: 'cliente', header: 'Empresa usuaria', valor: v => v.clienteNombre || v.clienteClave },
    { id: 'estado', header: 'Estado', valor: v => v.activo ? 'Activo' : 'Inactivo',
      badge: v => v.activo ? { texto: 'Activo', tono: 'ok' } : { texto: 'Inactivo', tono: 'neutro' } },
  ];
  readonly idVinculo = (v: Vinculo) => v.id;

  ngOnInit(): void {
    this.api.catalogo().subscribe({
      next: c => this.catalogo.set(c),
      error: e => this.error.set(textoError(e, 'No se pudo cargar el catálogo. Intenta de nuevo.')),
    });
    this.cargarReglas();
    this.cargarModos();
    this.cargarVinculos();
  }

  opcionesSujeto(): Opcion[] {
    const c = this.catalogo();
    if (!c) return [];
    if (this.form.sujetoTipo === 'ROL') return c.roles;
    if (this.form.sujetoTipo === 'USUARIOS_DE_SEDE') return c.oficinas;
    if (this.form.sujetoTipo === 'USUARIOS_DEL_CLIENTE') return c.clientes;
    return [];
  }

  opcionesAlcance(): Opcion[] {
    const c = this.catalogo();
    if (!c) return [];
    if (this.form.alcanceTipo === 'EMPRESA') return c.empresas;
    if (this.form.alcanceTipo === 'EMPRESA_USUARIA') return c.clientes;
    if (this.form.alcanceTipo === 'OFICINA') return c.oficinas;
    if (this.form.alcanceTipo === 'FINCA') return c.fincas;
    return [];
  }

  nuevaRegla(): void {
    this.form = formularioVacio();
    this.editandoId.set(null);
    this.mostrarFormulario.set(true);
  }

  editar(r: Regla): void {
    this.form = {
      ...formularioVacio(),
      tipos: [...r.tipos], ver: r.acciones.includes('VER'), descargar: r.acciones.includes('DESCARGAR'),
      vigenteDesde: r.vigenteDesde ?? '', vigenteHasta: r.vigenteHasta ?? '', nombre: r.nombre ?? '',
    };
    this.editandoId.set(r.id);
    this.mostrarFormulario.set(true);
  }

  cancelarFormulario(): void { this.mostrarFormulario.set(false); this.editandoId.set(null); }

  guardar(): void {
    const f = this.form;
    const acciones = [...(f.ver ? ['VER'] : []), ...(f.descargar ? ['DESCARGAR'] : [])];
    const comun = { tipos: f.tipos, acciones, vigenteDesde: f.vigenteDesde || null, vigenteHasta: f.vigenteHasta || null,
      nombre: f.nombre.trim() || null, motivo: f.motivo.trim() || null };
    const id = this.editandoId();
    this.guardando.set(true);
    this.error.set(null);
    this.aviso.set(null);
    const fin = (texto: string) => {
      this.guardando.set(false);
      this.aviso.set(texto);
      this.cancelarFormulario();
      this.cargarReglas();
    };
    const mal = (e: unknown) => { this.guardando.set(false); this.error.set(textoError(e, 'No se pudo guardar. Intenta de nuevo.')); };
    if (id != null) {
      this.api.editarRegla(id, comun).subscribe({ next: () => fin('Regla actualizada.'), error: mal });
      return;
    }
    const sujetos = armarSujetos(f.sujetoTipo, f.sujetoValores, f.cedulas, this.opcionesSujeto());
    const alcances = armarAlcances(f.alcanceTipo, f.alcanceValores, this.opcionesAlcance());
    this.api.crearReglas({ ...comun, sujetos, alcances }).subscribe({
      next: r => fin(r.ids.length === 1 ? 'Regla creada. Aún no cambia lo que nadie ve.' : `${r.ids.length} reglas creadas. Aún no cambian lo que nadie ve.`),
      error: mal,
    });
  }

  alternar(r: Regla): void {
    this.error.set(null);
    this.api.activarRegla(r.id, !r.activa, null).subscribe({
      next: () => this.cargarReglas(),
      error: e => this.error.set(textoError(e, 'No se pudo cambiar la regla.')),
    });
  }

  verHistorial(r: Regla): void {
    this.historialDe.set(r);
    this.historial.set([]);
    this.api.historial(r.id).subscribe({
      next: h => this.historial.set(h.items),
      error: e => this.error.set(textoError(e, 'No se pudo cargar el historial.')),
    });
  }

  cambiarModo(m: ModoRol, modo: string): void {
    this.error.set(null);
    this.api.cambiarModo(m.rol, modo).subscribe({
      next: () => this.cargarModos(),
      error: e => this.error.set(textoError(e, 'No se pudo cambiar el modo.')),
    });
  }

  /** Todos los roles del catálogo: los que no tienen fila están en Abierto. */
  filasModos = computed<ModoRol[]>(() => {
    const guardados = new Map(this.modos().map(m => [m.rol, m]));
    return (this.catalogo()?.roles ?? []).map(r => guardados.get(r.valor) ?? { rol: r.valor, modo: 'ABIERTO', actualizadoEn: null });
  });

  rolFijo(rol: string): string | null {
    if (this.noAcotables().includes(rol)) return 'Administra documentos: no se acota.';
    if (this.siempreReglas().includes(rol)) return 'Rol de cliente: siempre por reglas.';
    return null;
  }

  vincular(): void {
    const cedula = cedulasDeTexto(this.vinculo.cedula)[0];
    const cliente = this.catalogo()?.clientes.find(c => c.valor === this.vinculo.cliente);
    if (!cedula || !cliente) { this.error.set('Escribe la cédula y elige la empresa usuaria.'); return; }
    this.error.set(null);
    this.api.vincular(cedula, cliente.valor, cliente.texto).subscribe({
      next: () => { this.vinculo = { cedula: '', cliente: '' }; this.cargarVinculos(); },
      error: e => this.error.set(textoError(e, 'No se pudo vincular.')),
    });
  }

  alternarVinculo(v: Vinculo): void {
    this.api.activarVinculo(v.id, !v.activo).subscribe({
      next: () => this.cargarVinculos(),
      error: e => this.error.set(textoError(e, 'No se pudo cambiar el vínculo.')),
    });
  }

  simularPersona(): void {
    const cedula = cedulasDeTexto(this.simCedula)[0];
    if (!cedula) { this.error.set('Escribe una cédula.'); return; }
    this.error.set(null);
    this.simPersona.set(null);
    this.simulandoPersona.set(true);
    this.api.simularPersona(cedula).subscribe({
      next: s => { this.simPersona.set(s); this.simulandoPersona.set(false); },
      error: e => { this.error.set(textoError(e, 'No se pudo simular.')); this.simulandoPersona.set(false); },
    });
  }

  simularDocumento(): void {
    if (this.simDocumento == null) { this.error.set('Escribe el número del documento.'); return; }
    this.error.set(null);
    this.simDoc.set(null);
    this.simulandoDocumento.set(true);
    this.api.simularDocumento(this.simDocumento).subscribe({
      next: s => { this.simDoc.set(s); this.simulandoDocumento.set(false); },
      error: e => { this.error.set(textoError(e, 'No se pudo simular.')); this.simulandoDocumento.set(false); },
    });
  }

  quien(r: Regla): string {
    const base = SUJETOS[r.sujetoTipo] ?? r.sujetoTipo;
    return r.sujetoTipo === 'USUARIOS_CLIENTE' ? base : `${base}: ${r.sujetoEtiqueta || r.sujetoValor}`;
  }

  donde(r: Regla): string {
    const base = ALCANCES[r.alcanceTipo] ?? r.alcanceTipo;
    return r.alcanceTipo === 'TODO' || r.alcanceTipo === 'SU_CLIENTE' ? base : `${base}: ${r.alcanceEtiqueta || r.alcanceValor}`;
  }

  vigencia(r: Regla): string {
    if (!r.vigenteDesde && !r.vigenteHasta) return 'Sin fechas';
    return `${r.vigenteDesde ?? 'Desde siempre'} a ${r.vigenteHasta ?? 'sin fin'}`;
  }

  nombresTipos(ids: number[]): string {
    const t = this.catalogo()?.tipos ?? [];
    return ids.map(id => t.find(x => x.id === id)?.nombre ?? `Tipo ${id}`).join(', ');
  }

  numero(n: number | null): string { return n == null ? 'Sin cifra' : n.toLocaleString('es-CO'); }

  private cargarReglas(): void {
    this.cargando.set(true);
    this.api.reglas().subscribe({
      next: r => { this.reglas.set(r.items); this.cargando.set(false); },
      error: e => { this.error.set(textoError(e, 'No se pudieron cargar las reglas.')); this.cargando.set(false); },
    });
  }

  private cargarModos(): void {
    this.api.modos().subscribe({
      next: m => { this.modos.set(m.items); this.noAcotables.set(m.noAcotables); this.siempreReglas.set(m.siempreReglas); },
      error: e => this.error.set(textoError(e, 'No se pudieron cargar los modos.')),
    });
  }

  private cargarVinculos(): void {
    this.api.vinculos().subscribe({
      next: v => this.vinculos.set(v.items),
      error: e => this.error.set(textoError(e, 'No se pudieron cargar los usuarios de cliente.')),
    });
  }
}
