import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import Swal from 'sweetalert2';

import { ArbolService, TipoNodo } from '../arbol/arbol.service';
import { CorreccionService } from '../correccion/correccion.service';
import { Analisis, ArchivoPaquete, PaqueteDetalle, PaquetesService } from './paquetes.service';
import { PiezaEdit, aEdit, aEntrada, cortarEn, hayCambios, unirConAnterior } from './piezas.util';
import { VisorHojasComponent } from './visor-hojas.component';

/** Un paquete: ver cada archivo hoja por hoja, partirlo en documentos, clasificarlos y publicarlos. */
@Component({
  selector: 'app-area-paquete-detalle',
  standalone: true,
  imports: [FormsModule, RouterLink, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, VisorHojasComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './paquete-detalle.component.html',
  styleUrl: './paquete-detalle.component.css',
})
export class PaqueteDetalleComponent implements OnInit {
  private readonly api = inject(PaquetesService);
  private readonly arbol = inject(ArbolService);
  private readonly correccion = inject(CorreccionService);
  private readonly ruta = inject(ActivatedRoute);

  private id = 0;
  readonly detalle = signal<PaqueteDetalle | null>(null);
  readonly tipos = signal<TipoNodo[]>([]);
  readonly archivoId = signal<number | null>(null);
  readonly edicion = signal<PiezaEdit[]>([]);
  readonly irA = signal<number | null>(null);
  readonly analisis = signal<Analisis | null>(null);
  readonly ocupado = signal(false);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);

  readonly archivo = computed<ArchivoPaquete | null>(() =>
    this.detalle()?.archivos.find(a => a.id === this.archivoId()) ?? null);
  readonly cambios = computed(() => { const a = this.archivo(); return a ? hayCambios(a.piezas, this.edicion()) : false; });
  readonly publicables = computed(() =>
    (this.detalle()?.archivos ?? []).flatMap(a => a.piezas).filter(p => p.estado === 'REVISADA').length);

  ngOnInit(): void {
    this.id = Number(this.ruta.snapshot.paramMap.get('id'));
    this.cargar();
    this.arbol.arbol(false).subscribe({ next: a => this.tipos.set(a.tipos), error: () => this.tipos.set([]) });
  }

  cargar(): void {
    this.api.ver(this.id).subscribe({
      next: d => this.poner(d),
      error: e => this.error.set(e?.error?.message ?? 'No se pudo abrir el paquete.'),
    });
  }

  private poner(d: PaqueteDetalle): void {
    this.detalle.set(d);
    const actual = d.archivos.find(a => a.id === this.archivoId()) ?? d.archivos[0] ?? null;
    this.archivoId.set(actual?.id ?? null);
    this.edicion.set((actual?.piezas ?? []).map(aEdit));
  }

  elegir(a: ArchivoPaquete): void {
    this.archivoId.set(a.id);
    this.edicion.set(a.piezas.map(aEdit));
    this.analisis.set(null);
    this.irA.set(1);
  }

  publicada(p: PiezaEdit): boolean { return p.estado === 'PUBLICADA'; }
  textoEstado(e: string): string { return e === 'PUBLICADA' ? 'Publicada' : e === 'REVISADA' ? 'Revisada' : 'Propuesta'; }
  hueco(h: [number, number]): string { return h[0] === h[1] ? `${h[0]}` : `${h[0]}-${h[1]}`; }

  cortar(n: number): void {
    const r = cortarEn(this.edicion(), n);
    if (r) { this.edicion.set(r); this.aviso.set(null); }
    else this.aviso.set(`La hoja ${n} no se puede cortar: ya empieza un documento o está publicada.`);
  }

  unir(i: number): void { const r = unirConAnterior(this.edicion(), i); if (r) this.edicion.set(r); }
  tocar(): void { this.edicion.update(l => [...l]); }

  guardar(revisadas: boolean): void {
    const a = this.archivo();
    if (!a) return;
    const editables = this.edicion().filter(p => !this.publicada(p));
    this.correr(this.api.guardarPiezas(a.id, editables.map(aEntrada), revisadas), d => {
      this.poner(d);
      this.aviso.set(revisadas ? 'Piezas revisadas: ya se pueden publicar.' : 'Cambios guardados.');
    });
  }

  analizar(aplicar: boolean): void {
    const a = this.archivo();
    if (!a) return;
    this.correr(this.api.analizar(a.id, aplicar), r => {
      this.analisis.set(r);
      if (aplicar) this.cargar();
    });
  }

  leerIa(): void {
    const a = this.archivo();
    if (!a) return;
    this.correr(this.api.leerIa(a.id), () => { this.aviso.set('La lectura con IA quedó en curso. Vuelve a analizar en unos minutos.'); this.cargar(); });
  }

  async publicar(): Promise<void> {
    const n = this.publicables();
    const ok = await Swal.fire({
      icon: 'question', title: `¿Publicar ${n} documento(s)?`,
      text: 'Pasan al expediente de la persona. Para corregirlos después hay que partirlos o reclasificarlos.',
      showCancelButton: true, confirmButtonText: 'Publicar', cancelButtonText: 'Cancelar',
    });
    if (!ok.isConfirmed) return;
    this.correr(this.api.publicar(this.id, null, false), r => {
      const malas = r.items.filter(i => !i.ok);
      const historicos = r.items.filter(i => i.ok && i.vigente === false).length;
      this.error.set(malas.length ? malas.map(m => m.error).filter(Boolean).join(' · ') : null);
      this.aviso.set(`${r.publicadas} publicado(s)` + (historicos ? `, ${historicos} como histórico (no desplazan al vigente)` : '')
        + (r.pendientes ? `. Faltan ${r.pendientes}: publica otra vez.` : '.'));
      this.cargar();
    });
  }

  async mover(): Promise<void> {
    const a = this.archivo();
    if (!a) return;
    const r = await Swal.fire({ title: 'Mover a otra cédula', input: 'text', inputLabel: 'Cédula correcta', showCancelButton: true,
      confirmButtonText: 'Mover', cancelButtonText: 'Cancelar' });
    if (!r.isConfirmed || !r.value) return;
    this.correr(this.api.mover(a.id, String(r.value)), () => { this.archivoId.set(null); this.cargar(); });
  }

  async quitar(): Promise<void> {
    const a = this.archivo();
    if (!a) return;
    const r = await Swal.fire({ icon: 'warning', title: '¿Quitar este archivo del paquete?',
      text: 'Sale de la vista, pero no se borra: al volver a subirlo regresa.', showCancelButton: true,
      confirmButtonText: 'Quitar', cancelButtonText: 'Cancelar' });
    if (!r.isConfirmed) return;
    this.correr(this.api.quitarArchivo(a.id), () => { this.archivoId.set(null); this.cargar(); });
  }

  /** Reclasifica una pieza ya publicada: también cambia el tipo de su documento. */
  reclasificar(p: PiezaEdit, typeId: number): void {
    if (p.id == null || typeId === p.typeId) return;
    this.correr(this.api.reclasificar(p.id, typeId), () => { this.aviso.set('Reclasificada.'); this.cargar(); });
  }

  enviarACorreccion(p: PiezaEdit): void {
    if (p.id == null) return;
    this.correr(this.correccion.crear({ piezaId: p.id, motivo: 'Enviada desde el paquete' }), () => this.aviso.set('Enviada a Corrección.'));
  }

  private correr<T>(obs: import('rxjs').Observable<T>, ok: (r: T) => void): void {
    this.ocupado.set(true);
    this.error.set(null);
    obs.subscribe({
      next: r => { this.ocupado.set(false); ok(r); },
      error: e => {
        this.ocupado.set(false);
        this.error.set(e?.error?.message ?? 'No se pudo completar. Intenta de nuevo.');
      },
    });
  }

}
