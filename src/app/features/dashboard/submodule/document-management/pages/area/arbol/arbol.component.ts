import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatTabsModule } from '@angular/material/tabs';
import Swal from 'sweetalert2';

import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import { TablaAccionesDirective } from '@/app/shared/components/tabla-estandar/tabla-plantillas.directive';
import { ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import { ArbolService, Ejemplo, Muestra, Sugerencia, TipoFicha, TipoNodo } from './arbol.service';
import { aplanar } from './arbol.util';

/** Id reservado por la API: las piezas que aún no tienen tipo. */
const SIN_CLASIFICAR = 0;

/** Árbol documental: los tipos con lo que tienen, cómo reconocerlos y qué piezas parecen mal clasificadas. */
@Component({
  selector: 'app-area-arbol',
  standalone: true,
  imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, MatTabsModule, TablaEstandarComponent, TablaAccionesDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './arbol.component.html',
  styleUrl: './arbol.component.css',
})
export class ArbolComponent implements OnInit {
  private readonly api = inject(ArbolService);

  readonly SIN_CLASIFICAR = SIN_CLASIFICAR;
  readonly tipos = signal<TipoNodo[]>([]);
  readonly sinClasificar = signal(0);
  readonly plegados = signal<ReadonlySet<number>>(new Set());
  readonly filtro = signal('');
  readonly inactivos = signal(false);
  readonly elegido = signal<number | null>(null);
  readonly ficha = signal<TipoFicha | null>(null);
  readonly ejemplos = signal<Ejemplo[]>([]);
  readonly dudosos = signal<Sugerencia[]>([]);
  readonly muestras = signal<Muestra[]>([]);
  readonly ocupado = signal(false);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);

  readonly filas = computed(() => aplanar(this.tipos(), this.plegados(), this.filtro()));
  readonly tipoActual = computed(() => this.tipos().find(t => t.id === this.elegido()) ?? null);

  nombreEdit = '';
  claves = '';
  descripcion = '';
  hojasMin: number | null = null;
  hojasMax: number | null = null;
  nuevoNombre = '';

  readonly colEjemplos: ColumnaTabla<Ejemplo>[] = [
    { id: 'cedula', header: 'Cédula', valor: e => e.cedula },
    { id: 'archivo', header: 'Archivo', valor: e => e.archivo, prioridad: 2 },
    { id: 'hojas', header: 'Hojas', valor: e => `${e.desde}-${e.hasta}` },
    { id: 'etiqueta', header: 'Origen', valor: e => e.etiqueta, badge: e => ({ texto: e.etiqueta, tono: e.etiqueta === 'Revisado' ? 'ok' : 'neutro' }) },
  ];
  readonly colDudosos: ColumnaTabla<Sugerencia>[] = [
    { id: 'cedula', header: 'Cédula', valor: s => s.cedula },
    { id: 'archivo', header: 'Archivo', valor: s => `${s.archivo} (${s.desde}-${s.hasta})`, prioridad: 2 },
    { id: 'sugerido', header: 'Parece', valor: s => s.sugerido },
    { id: 'conf', header: 'Confianza', valor: s => s.confianza, formato: s => s.confianza == null ? '' : `${Math.round(s.confianza * 100)} %`, align: 'right', prioridad: 3 },
    { id: 'motivo', header: 'Por qué', valor: s => s.motivo ?? '', prioridad: 3 },
  ];
  readonly idEjemplo = (e: Ejemplo) => e.piezaId;
  readonly idSug = (s: Sugerencia) => s.id;

  ngOnInit(): void { this.cargar(); }

  cargar(): void {
    this.api.arbol(this.inactivos()).subscribe({
      next: a => { this.tipos.set(a.tipos); this.sinClasificar.set(a.piezasSinClasificar); },
      error: e => this.error.set(e?.error?.message ?? 'No se pudo cargar el árbol.'),
    });
  }

  alternar(id: number): void {
    this.plegados.update(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }

  verInactivos(v: boolean): void { this.inactivos.set(v); this.cargar(); }

  elegir(id: number): void {
    this.elegido.set(id);
    this.aviso.set(null);
    this.error.set(null);
    this.ficha.set(null);
    this.ejemplos.set([]);
    this.muestras.set([]);
    this.cargarDudosos();
    if (id === SIN_CLASIFICAR) return;
    this.api.ficha(id).subscribe({ next: f => this.ponerFicha(f), error: () => this.ficha.set(null) });
    this.api.ejemplos(id).subscribe({ next: e => this.ejemplos.set(e), error: () => this.ejemplos.set([]) });
    this.cargarMuestras();
  }

  private ponerFicha(f: TipoFicha): void {
    this.ficha.set(f);
    this.nombreEdit = f.nombre;
    this.claves = f.palabrasClave.join('\n');
    this.descripcion = f.descripcion ?? '';
    this.hojasMin = f.hojasMin;
    this.hojasMax = f.hojasMax;
  }

  private cargarDudosos(): void {
    const id = this.elegido();
    if (id == null) return;
    this.api.dudosos(id).subscribe({ next: d => this.dudosos.set(d), error: () => this.dudosos.set([]) });
  }

  private cargarMuestras(): void {
    const id = this.elegido();
    if (id == null || id === SIN_CLASIFICAR) return;
    this.api.muestras(id).subscribe({ next: m => this.muestras.set(m), error: () => this.muestras.set([]) });
  }

  crear(padreId: number | null): void {
    const n = this.nuevoNombre.trim();
    if (!n) return;
    this.correr(this.api.crear(n, padreId, 'MULTI'), () => { this.nuevoNombre = ''; this.aviso.set('Tipo creado.'); this.cargar(); });
  }

  renombrar(): void {
    const id = this.elegido();
    if (id == null || !this.nombreEdit.trim()) return;
    this.correr(this.api.cambiar(id, { nombre: this.nombreEdit.trim() }), () => { this.aviso.set('Nombre actualizado.'); this.cargar(); });
  }

  cambiarPadre(padreId: number | null): void {
    const id = this.elegido();
    if (id == null) return;
    this.correr(this.api.cambiar(id, padreId == null ? { quitarPadre: true } : { padreId }), () => { this.aviso.set('Movido.'); this.cargar(); });
  }

  cambiarActivo(activo: boolean): void {
    const id = this.elegido();
    if (id == null) return;
    this.correr(this.api.cambiar(id, { activo }), () => { this.aviso.set(activo ? 'Activado.' : 'Desactivado.'); this.cargar(); });
  }

  guardarReglas(): void {
    const id = this.elegido();
    if (id == null) return;
    const palabrasClave = this.claves.split('\n').map(x => x.trim()).filter(Boolean);
    this.correr(this.api.guardarReglas(id, { descripcion: this.descripcion.trim() || null, palabrasClave, hojasMin: this.hojasMin, hojasMax: this.hojasMax }), f => {
      this.ponerFicha(f);
      this.aviso.set('Reglas guardadas.');
    });
  }

  armarPerfil(): void {
    const id = this.elegido();
    if (id == null) return;
    this.correr(this.api.perfil(id), f => { this.ponerFicha(f); this.aviso.set('Perfil actualizado.'); this.cargar(); });
  }

  reconfirmar(cursor: number | null = null, acumulado = { revisadas: 0, dudosas: 0, sugeridas: 0, sinTexto: 0 }): void {
    const id = this.elegido();
    if (id == null) return;
    this.correr(this.api.reconfirmar(id, cursor), r => {
      const t = { revisadas: acumulado.revisadas + r.revisadas, dudosas: acumulado.dudosas + r.dudosas,
        sugeridas: acumulado.sugeridas + r.sugeridas, sinTexto: acumulado.sinTexto + r.sinTexto };
      if (r.siguiente != null) { this.reconfirmar(r.siguiente, t); return; }
      this.aviso.set(`Revisadas ${t.revisadas}: ${t.dudosas} dudosas, ${t.sugeridas} con sugerencia, ${t.sinTexto} sin texto. Nada cambió todavía.`);
      this.cargarDudosos();
      this.cargar();
    });
  }

  aplicar(s: Sugerencia): void { this.correr(this.api.aplicar([s.id]), () => { this.cargarDudosos(); this.cargar(); }); }
  descartar(s: Sugerencia): void { this.correr(this.api.descartar([s.id]), () => { this.cargarDudosos(); this.cargar(); }); }

  subirMuestra(ev: Event): void {
    const i = ev.target as HTMLInputElement;
    const id = this.elegido();
    const f = i.files?.[0];
    if (id == null || !f) return;
    this.correr(this.api.subirMuestra(id, f, null), () => { i.value = ''; this.aviso.set('Muestra guardada.'); this.cargarMuestras(); this.cargar(); });
  }

  quitarMuestra(m: Muestra): void {
    this.correr(this.api.quitarMuestra(m.id), () => { this.cargarMuestras(); this.cargar(); });
  }

  async fusionar(destinoId: number): Promise<void> {
    const t = this.tipoActual();
    const d = this.tipos().find(x => x.id === destinoId);
    if (!t || !d) return;
    const r = await Swal.fire({ icon: 'warning', title: `¿Fusionar en «${d.nombre}»?`,
      text: `Los ${t.documentos} documentos de «${t.nombre}» pasan a «${d.nombre}» y este tipo queda inactivo. Nada se borra.`,
      showCancelButton: true, confirmButtonText: 'Fusionar', cancelButtonText: 'Cancelar' });
    if (r.isConfirmed) this.lotes(t.id, destinoId);
  }

  private lotes(origen: number, destino: number): void {
    this.correr(this.api.fusionar(origen, destino), a => {
      if (!a.terminada) { this.aviso.set(`Fusionando: ${a.movidos} movidos, faltan ${a.pendientes}.`); this.lotes(origen, destino); return; }
      this.aviso.set(`Fusión terminada: ${a.movidos} documentos movidos.`);
      this.elegido.set(null);
      this.cargar();
    });
  }

  private correr<T>(obs: Observable<T>, ok: (r: T) => void): void {
    this.ocupado.set(true);
    this.error.set(null);
    obs.subscribe({
      next: r => { this.ocupado.set(false); ok(r); },
      error: e => { this.ocupado.set(false); this.error.set(e?.error?.message ?? 'No se pudo completar. Intenta de nuevo.'); },
    });
  }
}
