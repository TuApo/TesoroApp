import { HttpEventType } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { firstValueFrom, lastValueFrom } from 'rxjs';
import { tap } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { PermissionsService } from '@/app/core/services/permissions.service';
import { isOfflineQueued } from '@/app/core/utils/offline-response';
import { getLocalStorageItem, removeLocalStorageItem, setLocalStorageItem } from '@/app/core/utils/safe-storage';
import { DocumentScanDialogComponent } from '../../../components/document-scan-dialog/document-scan-dialog.component';
import { ContextoPersona } from '../../ingesta/ingesta.model';
import { IngestaService } from '../../ingesta/ingesta.service';
import { tamanoLegible, vigenteDelTipo } from '../../ingesta/ingesta.util';
import { ArbolService, TipoNodo } from '../arbol/arbol.service';
import { MesaHojaComponent } from './mesa-hoja.component';
import { MesaReferenciasComponent } from './mesa-referencias.component';
import { ArchivoMesa, LineaActa, LoteDetalle, LoteResumen, MesaService, PiezaCambios, PiezaEntradaMesa, PiezaMesa } from './mesa.service';
import {
  ES_ZIP, FORMATOS, FUENTE_PERSONA, FiltroPieza, PiezaEnArchivo, abrirZip, agruparPorPersona, conLimite, nivelConfianza, partirEn, pasaFiltro, piezaDeHoja, piezasDe,
  porcentaje, siguientePorRevisar, unirConAnterior,
} from './mesa.util';

const CONCURRENCIA = 3;
const MAX_BYTES = 300 * 1024 * 1024;
const POR_PUBLICAR_VUELTAS = 200;

/** Un archivo camino al servidor. Esto sí vive solo en el navegador: lo que ya subió vive en el lote. */
interface Subida { id: number; archivo: File; ruta: string | null; estado: 'espera' | 'subiendo' | 'error'; avance: number; error: string | null; }

/**
 * Mesa de ingesta por lotes: suelta paquetes sin decir de quién son, revisa hoja por hoja lo que propuso el
 * análisis y publica lo confirmado. Todo lo que ya subió está en el servidor, así que recargar no pierde nada.
 */
@Component({
  selector: 'app-mesa-ingesta',
  standalone: true,
  imports: [FormsModule, RouterLink, MatButtonModule, MatIconModule, MatProgressBarModule, MesaHojaComponent, MesaReferenciasComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './mesa.component.html',
  styleUrl: './mesa.component.css',
})
export class MesaComponent implements OnInit {
  private readonly api = inject(MesaService);
  private readonly arbol = inject(ArbolService);
  private readonly ingesta = inject(IngestaService);
  private readonly permisos = inject(PermissionsService);
  private readonly dialog = inject(MatDialog);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destruir = inject(DestroyRef);

  @ViewChild('selectorTipo') selectorTipo?: ElementRef<HTMLSelectElement>;
  @ViewChild('campoCedula') campoCedula?: ElementRef<HTMLInputElement>;
  @ViewChild('entrada') entrada?: ElementRef<HTMLInputElement>;

  readonly esAdmin = signal(false);
  readonly lotes = signal<LoteResumen[]>([]);
  readonly detalle = signal<LoteDetalle | null>(null);
  readonly tipos = signal<TipoNodo[]>([]);
  readonly subidas = signal<Subida[]>([]);
  readonly sinSubir = signal<string[]>([]);
  readonly abriendo = signal('');
  readonly arrastrando = signal(false);
  readonly ocupado = signal(false);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);
  readonly vista = signal<'persona' | 'archivo'>('persona');
  readonly filtro = signal<FiltroPieza>('revisar');
  readonly archivoId = signal<number | null>(null);
  readonly piezaId = signal<number | null>(null);
  readonly hoja = signal(1);
  readonly contextos = signal<Record<string, ContextoPersona>>({});
  readonly acta = signal<LineaActa[] | null>(null);
  readonly verReferencias = signal(false);
  readonly verAyuda = signal(false);

  readonly fuentePersona = FUENTE_PERSONA;
  readonly porcentaje = porcentaje;
  readonly tamano = tamanoLegible;
  private siguienteSubida = 1;
  private espera?: ReturnType<typeof setTimeout>;
  private pidiendoContexto = new Set<string>();

  readonly lote = computed(() => this.detalle()?.lote ?? null);
  readonly archivos = computed(() => this.detalle()?.archivos ?? []);
  readonly archivo = computed<ArchivoMesa | null>(() => this.archivos().find(a => a.id === this.archivoId()) ?? null);
  readonly pieza = computed<PiezaMesa | null>(() => this.archivo()?.piezas.find(p => p.id === this.piezaId()) ?? null);
  readonly grupos = computed(() => agruparPorPersona(this.archivos(), this.filtro()));
  /** La lista que recorre el teclado: mismo orden de la bandeja. */
  readonly recorrido = computed<PiezaEnArchivo[]>(() => {
    if (this.vista() === 'persona') return this.grupos().flatMap(g => g.piezas);
    return piezasDe(this.archivos()).filter(x => pasaFiltro(x.pieza, this.filtro()));
  });
  readonly todasPiezas = computed(() => piezasDe(this.archivos()));
  readonly conteos = computed(() => {
    const l = this.todasPiezas();
    const c = (e: string) => l.filter(x => x.pieza.estado === e).length;
    return { revisar: c('PROPUESTA'), confirmadas: c('CONFIRMADA'), publicadas: c('PUBLICADA'), total: l.length };
  });
  readonly analizando = computed(() => this.archivos().filter(a => a.estado === 'COLA' || a.estado === 'ANALIZANDO').length);
  readonly seguras = computed(() => {
    const d = this.detalle();
    if (!d) return 0;
    return this.todasPiezas().filter(({ pieza: p }) => p.estado === 'PROPUESTA' && p.typeId != null && p.typeId === p.propTypeId && (p.propConfianza ?? 0) >= d.umbralAlta
      && p.cedula != null && p.cedula === p.propCedula && (p.propCerteza ?? 0) >= 0.85 && p.propFuente !== 'defecto').length;
  });
  readonly hojas = computed(() => { const a = this.archivo(); return a ? Array.from({ length: a.paginas }, (_, i) => i + 1) : []; });
  readonly tiposAgrupados = computed(() => {
    const todos = this.tipos();
    const padres = new Map(todos.map(t => [t.id, t.nombre]));
    const hijos = new Set(todos.map(t => t.padreId).filter((x): x is number => x != null));
    const g = new Map<string, TipoNodo[]>();
    for (const t of todos) {
      if (hijos.has(t.id) && t.documentos < 100) continue; // contenedor: no recibe archivos
      const k = t.padreId != null ? padres.get(t.padreId) ?? 'Otros' : 'Sin grupo';
      g.set(k, [...(g.get(k) ?? []), t]);
    }
    return [...g.entries()].map(([padre, hs]) => ({ padre, hijos: hs })).sort((a, b) => a.padre.localeCompare(b.padre));
  });
  readonly contexto = computed<ContextoPersona | null>(() => { const c = this.pieza()?.cedula; return c ? this.contextos()[c] ?? null : null; });
  /** El vigente de ese tipo que esta pieza desplazaría: se avisa antes de publicar, como en la mesa anterior. */
  readonly reemplazaA = computed(() => { const p = this.pieza(); return p ? vigenteDelTipo(this.contexto(), p.typeId, p.contrato ?? '') : null; });
  readonly nivel = computed(() => { const p = this.pieza(), d = this.detalle(); return d ? nivelConfianza(p?.propConfianza ?? null, d.umbralAlta, d.umbralPropuesta) : 'baja'; });

  ngOnInit(): void {
    this.esAdmin.set(this.permisos.isAdmin());
    this.destruir.onDestroy(() => clearTimeout(this.espera));
    this.arbol.arbol(false).subscribe({ next: a => this.tipos.set(a.tipos), error: () => this.error.set('No se pudieron cargar los tipos documentales.') });
    const pedido = Number(this.ruta.snapshot.queryParamMap.get('lote')) || null;
    this.api.lotes().subscribe({
      next: l => {
        this.lotes.set(l);
        const id = pedido ?? l[0]?.id ?? null;
        if (id != null) this.abrirLote(id);
      },
      error: e => this.mostrarError(e, 'No se pudieron cargar los lotes.'),
    });
  }

  // ---- Lotes ----

  abrirLote(id: number): void {
    this.api.lote(id).subscribe({
      next: d => {
        this.poner(d);
        this.acta.set(null);
        this.leerNoSubidos(id);
        void this.router.navigate([], { relativeTo: this.ruta, queryParams: { lote: id }, queryParamsHandling: 'merge', replaceUrl: true });
      },
      error: e => this.mostrarError(e, 'No se pudo abrir el lote.'),
    });
  }

  async nuevoLote(): Promise<void> {
    const r = await Swal.fire({ title: 'Nuevo lote', input: 'text', inputLabel: 'Nombre (opcional)', showCancelButton: true, confirmButtonText: 'Crear', cancelButtonText: 'Cancelar' });
    if (!r.isConfirmed) return;
    await this.crearLote(String(r.value || '') || null);
  }

  private async crearLote(nombre: string | null): Promise<LoteDetalle> {
    const d = await firstValueFrom(this.api.crearLote(nombre, null));
    this.lotes.update(l => [d.lote, ...l]);
    this.poner(d);
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { lote: d.lote.id }, queryParamsHandling: 'merge', replaceUrl: true });
    return d;
  }

  cambiarCedulaDefecto(valor: string): void {
    const l = this.lote();
    if (!l || (valor.trim() || null) === l.cedulaDefecto) return;
    this.correr(this.api.cambiarLote(l.id, { cedulaDefecto: valor.trim() }), () => { this.recargar(); this.aviso.set(valor.trim() ? 'Cédula por defecto aplicada a lo que no traía persona.' : 'Cédula por defecto quitada.'); });
  }

  async cerrarLote(): Promise<void> {
    const l = this.lote();
    if (!l) return;
    const r = await Swal.fire({ icon: 'question', title: '¿Cerrar este lote?', text: 'Sale de la lista de abiertos. Nada se borra.', showCancelButton: true, confirmButtonText: 'Cerrar', cancelButtonText: 'Cancelar' });
    if (!r.isConfirmed) return;
    this.correr(this.api.cambiarLote(l.id, { cerrar: true }), () => {
      this.lotes.update(x => x.filter(y => y.id !== l.id));
      this.detalle.set(null);
      this.archivoId.set(null);
      this.piezaId.set(null);
      const otro = this.lotes()[0];
      if (otro) this.abrirLote(otro.id);
    });
  }

  private poner(d: LoteDetalle): void {
    this.detalle.set(d);
    const actual = d.archivos.find(a => a.id === this.archivoId()) ?? null;
    if (!actual || !actual.piezas.some(p => p.id === this.piezaId())) {
      const primera = agruparPorPersona(d.archivos, this.filtro()).flatMap(g => g.piezas)[0] ?? piezasDe(d.archivos)[0];
      if (primera) this.elegir(primera.pieza, primera.archivo);
      else { this.archivoId.set(d.archivos[0]?.id ?? null); this.piezaId.set(null); }
    } else if (this.pieza()) {
      this.pedirContexto(this.pieza()!.cedula);
    }
    this.vigilar();
  }

  recargar(): void {
    const l = this.lote();
    if (l) this.api.lote(l.id).subscribe({ next: d => this.poner(d), error: e => this.mostrarError(e, 'No se pudo actualizar.') });
  }

  /** El trabajo sigue en el servidor aunque se cierre esto: aquí solo se mira cómo va. */
  private vigilar(): void {
    clearTimeout(this.espera);
    if (!this.analizando()) return;
    const id = this.lote()!.id;
    this.espera = setTimeout(() => {
      this.api.progreso(id).subscribe({
        next: p => {
          const antes = this.archivos();
          const cambio = p.archivos.some(x => antes.find(a => a.id === x.id)?.estado !== x.estado);
          if (cambio) { this.recargar(); return; }
          this.detalle.update(d => d && ({ ...d, archivos: d.archivos.map(a => { const x = p.archivos.find(y => y.id === a.id); return x ? { ...a, hojasTotal: x.hojasTotal, hojasHechas: x.hojasHechas, degradado: x.degradado } : a; }) }));
          this.vigilar();
        },
        error: () => this.vigilar(),
      });
    }, 3000);
  }

  // ---- Recibir archivos ----

  soltar(ev: DragEvent): void {
    ev.preventDefault();
    this.arrastrando.set(false);
    void this.recibir(Array.from(ev.dataTransfer?.files ?? []));
  }

  sobre(ev: DragEvent, dentro: boolean): void { ev.preventDefault(); this.arrastrando.set(dentro); }

  elegirArchivos(ev: Event): void {
    const i = ev.target as HTMLInputElement;
    void this.recibir(Array.from(i.files ?? []));
    i.value = '';
  }

  abrirEscaner(): void {
    this.dialog.open(DocumentScanDialogComponent, { maxWidth: '100vw', maxHeight: '100vh', height: '100%', width: '100%', panelClass: 'full-screen-dialog', disableClose: true })
      .afterClosed().subscribe((r: File[] | undefined) => { if (Array.isArray(r) && r.length) void this.recibir(r); });
  }

  async recibir(files: File[]): Promise<void> {
    if (!files.length) return;
    this.error.set(null);
    const entradas: { archivo: File; ruta: string | null }[] = [];
    const fuera: string[] = [];
    for (const f of files) {
      if (ES_ZIP.test(f.name)) {
        this.abriendo.set(`Abriendo ${f.name}…`);
        try {
          const dentro = await abrirZip(f);
          if (!dentro.length) fuera.push(`${f.name}: no trae PDF ni imágenes`);
          entradas.push(...dentro);
        } catch {
          fuera.push(`${f.name}: no se pudo abrir (dañado o con clave)`);
        }
      } else if (!FORMATOS.test(f.name)) {
        fuera.push(`${f.name}: usa PDF, JPG, PNG o ZIP`);
      } else {
        entradas.push({ archivo: f, ruta: (f as File & { webkitRelativePath?: string }).webkitRelativePath || null });
      }
    }
    this.abriendo.set('');
    const validas = entradas.filter(e => { if (e.archivo.size > MAX_BYTES) { fuera.push(`${e.archivo.name}: pesa más de 300 MB`); return false; } return true; });
    if (fuera.length) this.error.set(fuera.join(' · '));
    if (!validas.length) return;
    const lote = this.lote() ?? (await this.crearLote(null).catch(() => null))?.lote;
    if (!lote) { this.error.set('No se pudo crear el lote.'); return; }
    const nuevas: Subida[] = validas.map(e => ({ id: this.siguienteSubida++, archivo: e.archivo, ruta: e.ruta, estado: 'espera', avance: 0, error: null }));
    this.subidas.update(l => [...l, ...nuevas]);
    this.anotarNoSubidos(lote.id);
    void this.subirTodas(nuevas, lote.id);
  }

  private async subirTodas(l: Subida[], lote: number): Promise<void> {
    await conLimite(l, CONCURRENCIA, s => this.subirUna(s, lote));
    this.recargar();
  }

  private subirUna(s: Subida, lote: number): Promise<void> {
    this.tocarSubida(s.id, { estado: 'subiendo', avance: 0, error: null });
    return lastValueFrom(this.api.subir(lote, s.archivo, s.ruta).pipe(tap(e => {
      if (e.type === HttpEventType.UploadProgress && e.total) this.tocarSubida(s.id, { avance: Math.round(100 * e.loaded / e.total) });
    }))).then(e => {
      const cuerpo = e.type === HttpEventType.Response ? e.body : null;
      if (isOfflineQueued(cuerpo)) throw new Error('offline');
      this.subidas.update(x => x.filter(y => y.id !== s.id));
      this.anotarNoSubidos(lote);
      if (this.detalle()?.lote.id === lote) this.vigilarPronto();
    }).catch(err => {
      const m = err?.message === 'offline' ? 'Sin conexión.' : err?.error?.message ?? (err?.status === 0 ? 'Sin conexión.' : 'No se pudo subir.');
      this.tocarSubida(s.id, { estado: 'error', error: m });
      throw err;
    });
  }

  /** Que lo recién subido aparezca sin esperar a toda la tanda, sin pedir el lote una vez por archivo. */
  private vigilarPronto(): void {
    const ahora = Date.now();
    if (ahora - this.ultimaRecarga > 2500) { this.ultimaRecarga = ahora; this.recargar(); }
  }
  private ultimaRecarga = 0;

  reintentar(s: Subida): void {
    const l = this.lote();
    if (l) void conLimite([s], 1, x => this.subirUna(x, l.id)).then(() => this.recargar());
  }

  reintentarTodas(): void {
    const l = this.lote();
    if (l) void this.subirTodas(this.subidas().filter(s => s.estado === 'error'), l.id);
  }

  descartarSubida(s: Subida): void {
    this.subidas.update(x => x.filter(y => y.id !== s.id));
    const l = this.lote();
    if (l) this.anotarNoSubidos(l.id);
  }

  /** Un archivo que no llegó al servidor no sobrevive a recargar. Al menos queda el nombre, para volver a soltarlo. */
  private anotarNoSubidos(lote: number): void {
    const nombres = this.subidas().map(s => s.archivo.name);
    if (nombres.length) setLocalStorageItem(`mesa-sin-subir-${lote}`, JSON.stringify(nombres));
    else removeLocalStorageItem(`mesa-sin-subir-${lote}`);
  }

  private leerNoSubidos(lote: number): void {
    if (this.subidas().length) return;
    try { this.sinSubir.set(JSON.parse(getLocalStorageItem(`mesa-sin-subir-${lote}`) ?? '[]')); } catch { this.sinSubir.set([]); }
  }

  olvidarNoSubidos(): void {
    const l = this.lote();
    if (l) removeLocalStorageItem(`mesa-sin-subir-${l.id}`);
    this.sinSubir.set([]);
  }

  private tocarSubida(id: number, c: Partial<Subida>): void { this.subidas.update(l => l.map(s => s.id === id ? { ...s, ...c } : s)); }

  // ---- Elegir ----

  elegir(p: PiezaMesa, a: ArchivoMesa): void {
    this.archivoId.set(a.id);
    this.piezaId.set(p.id);
    this.hoja.set(p.desde);
    this.pedirContexto(p.cedula);
  }

  elegirArchivo(a: ArchivoMesa): void {
    this.archivoId.set(a.id);
    const p = a.piezas[0] ?? null;
    this.piezaId.set(p?.id ?? null);
    this.hoja.set(p?.desde ?? 1);
    if (p) this.pedirContexto(p.cedula);
  }

  irAHoja(n: number): void {
    const a = this.archivo();
    if (!a) return;
    const h = Math.min(Math.max(n, 1), a.paginas);
    this.hoja.set(h);
    const p = piezaDeHoja(a.piezas, h);
    if (p && p.id !== this.piezaId()) { this.piezaId.set(p.id); this.pedirContexto(p.cedula); }
  }

  moverPieza(delta: number): void {
    const l = this.recorrido();
    if (!l.length) return;
    const i = l.findIndex(x => x.pieza.id === this.piezaId());
    const x = l[i < 0 ? 0 : Math.min(Math.max(i + delta, 0), l.length - 1)];
    this.elegir(x.pieza, x.archivo);
  }

  private pedirContexto(cedula: string | null): void {
    if (!cedula || this.contextos()[cedula] || this.pidiendoContexto.has(cedula)) return;
    this.pidiendoContexto.add(cedula);
    this.ingesta.contextoDe(cedula).subscribe({
      next: c => { this.contextos.update(m => ({ ...m, [cedula]: c })); this.pidiendoContexto.delete(cedula); },
      error: () => this.pidiendoContexto.delete(cedula),
    });
  }

  // ---- Decidir ----

  cambiarTipo(valor: string): void {
    const p = this.pieza();
    if (p) this.parchar(p, valor ? { typeId: Number(valor) } : { quitarTipo: true, confirmada: false });
  }

  cambiarCedula(valor: string): void {
    const p = this.pieza();
    const v = valor.trim();
    if (!p || v === (p.cedula ?? '')) return;
    this.parchar(p, v ? { cedula: v } : { quitarCedula: true, confirmada: false });
  }

  usarCandidato(cedula: string): void { const p = this.pieza(); if (p) this.parchar(p, { cedula }); }
  usarTipo(typeId: number): void { const p = this.pieza(); if (p) this.parchar(p, { typeId }); }

  cambiarDato(campo: 'anio' | 'contrato', valor: string): void {
    const p = this.pieza();
    if (!p) return;
    if (campo === 'anio') { const n = Number(valor); if (valor && Number.isFinite(n) && n !== p.anio) this.parchar(p, { anio: n }); }
    else if (valor !== (p.contrato ?? '')) this.parchar(p, { contrato: valor });
  }

  /** Confirma y salta a la siguiente por revisar: es lo que hace rápido el recorrido con teclado. */
  confirmar(): void {
    const p = this.pieza();
    if (!p || p.estado === 'PUBLICADA') return;
    if (p.typeId == null || !p.cedula) { this.aviso.set('Falta ' + (p.typeId == null ? 'el tipo' : 'la persona') + ' para confirmar.'); (p.typeId == null ? this.selectorTipo : this.campoCedula)?.nativeElement.focus(); return; }
    this.parchar(p, { confirmada: true }, () => {
      const lista = this.recorrido().map(x => x.pieza);
      const sig = siguientePorRevisar(lista, p.id);
      if (sig) { const ar = this.archivos().find(a => a.id === sig.archivoId); if (ar) this.elegir(sig, ar); }
    });
  }

  desconfirmar(): void { const p = this.pieza(); if (p) this.parchar(p, { confirmada: false }); }

  private parchar(p: PiezaMesa, c: PiezaCambios, luego?: () => void): void {
    this.correr(this.api.cambiarPieza(p.id, c), n => {
      this.detalle.update(d => d && ({ ...d, archivos: d.archivos.map(a => a.id === n.archivoId ? { ...a, piezas: a.piezas.map(x => x.id === n.id ? n : x) } : a) }));
      this.pedirContexto(n.cedula);
      luego?.();
    });
  }

  partir(): void {
    const a = this.archivo();
    if (!a) return;
    const n = this.hoja();
    const r = partirEn(a.piezas, n);
    if (!r) { this.aviso.set(`La hoja ${n} ya empieza un documento o está publicada.`); return; }
    this.guardarEstructura(a, r, () => this.irAHoja(n));
  }

  unir(): void {
    const a = this.archivo(), p = this.pieza();
    if (!a || !p) return;
    const r = unirConAnterior(a.piezas, p.id);
    if (!r) { this.aviso.set('Solo se une con la pieza anterior si van seguidas y ninguna está publicada.'); return; }
    const n = p.desde;
    this.guardarEstructura(a, r, () => this.irAHoja(n));
  }

  private guardarEstructura(a: ArchivoMesa, piezas: PiezaEntradaMesa[], luego: () => void): void {
    this.correr(this.api.guardarPiezas(a.id, piezas), d => { this.detalle.set(d); this.piezaId.set(null); luego(); });
  }

  reanalizar(a: ArchivoMesa): void {
    this.correr(this.api.reanalizar(a.id), () => { this.aviso.set('Volvió a la cola de análisis.'); this.recargar(); });
  }

  async quitar(a: ArchivoMesa): Promise<void> {
    const r = await Swal.fire({ icon: 'warning', title: '¿Quitar este archivo del lote?', text: 'Sale de la mesa; no se borra. Si lo sueltas de nuevo, vuelve.', showCancelButton: true, confirmButtonText: 'Quitar', cancelButtonText: 'Cancelar' });
    if (r.isConfirmed) this.correr(this.api.quitarArchivo(a.id), () => { this.archivoId.set(null); this.recargar(); });
  }

  confirmarSeguras(): void {
    const l = this.lote();
    if (l) this.correr(this.api.confirmarSeguras(l.id), r => { this.aviso.set(`${r.confirmadas} confirmada(s). Quedan ${r.restantes} por revisar.`); this.recargar(); });
  }

  async publicar(): Promise<void> {
    const l = this.lote();
    const n = this.conteos().confirmadas;
    if (!l || !n) return;
    const ok = await Swal.fire({ icon: 'question', title: `¿Publicar ${n} documento(s)?`, text: 'Pasan al expediente de cada persona. Después se corrigen desde su paquete.', showCancelButton: true, confirmButtonText: 'Publicar', cancelButtonText: 'Cancelar' });
    if (!ok.isConfirmed) return;
    this.ocupado.set(true);
    this.error.set(null);
    const acta: LineaActa[] = [];
    try {
      for (let v = 0; v < POR_PUBLICAR_VUELTAS; v++) {
        const r = await firstValueFrom(this.api.publicar(l.id, null));
        acta.push(...r.acta);
        this.aviso.set(`Publicando… ${acta.filter(x => x.ok).length} de ${n}`);
        if (!r.pendientes || (r.publicadas === 0 && r.fallidas >= 0 && r.acta.every(x => !x.ok))) break;
      }
      this.acta.set(acta);
      const malas = acta.filter(x => !x.ok).length;
      this.aviso.set(`${acta.length - malas} publicado(s)` + (malas ? `; ${malas} con error: siguen confirmados, puedes reintentar.` : '.'));
    } catch (e) {
      this.mostrarError(e, 'Se cortó la publicación. Lo publicado queda; publica otra vez para seguir.');
      if (acta.length) this.acta.set(acta);
    } finally {
      this.ocupado.set(false);
      this.recargar();
    }
  }

  async copiarActa(): Promise<void> {
    const filas = (this.acta() ?? []).map(a => [a.archivo, `${a.desde}-${a.hasta}`, a.cedula, a.persona ?? '', a.tipo ?? '', a.documentId ?? '', a.ok ? (a.vigente === false ? 'Histórico' : 'Registrado') : `Error: ${a.error ?? ''}`].join('\t'));
    await navigator.clipboard?.writeText(['Archivo\tHojas\tCédula\tPersona\tTipo\tDocumento\tResultado', ...filas].join('\n'));
    this.aviso.set('Acta copiada.');
  }

  // ---- Teclado ----

  @HostListener('document:keydown', ['$event'])
  teclado(ev: KeyboardEvent): void {
    if (ev.ctrlKey || ev.metaKey || ev.altKey || !this.detalle()) return;
    const t = ev.target as HTMLElement | null;
    if (t && (['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName) || t.isContentEditable)) {
      if (ev.key === 'Escape') (t as HTMLElement).blur();
      return;
    }
    if (document.querySelector('.cdk-overlay-container .cdk-overlay-backdrop, .swal2-container')) return;
    const acciones: Record<string, () => void> = {
      ArrowRight: () => this.irAHoja(this.hoja() + 1),
      ArrowLeft: () => this.irAHoja(this.hoja() - 1),
      ArrowDown: () => this.moverPieza(1),
      ArrowUp: () => this.moverPieza(-1),
      Enter: () => this.confirmar(),
      c: () => this.partir(),
      u: () => this.unir(),
      t: () => this.selectorTipo?.nativeElement.focus(),
      p: () => this.campoCedula?.nativeElement.focus(),
      '?': () => this.verAyuda.update(v => !v),
    };
    const uno = /^[1-3]$/.test(ev.key) ? this.pieza()?.propOtros[Number(ev.key) - 1] : null;
    if (uno) { ev.preventDefault(); this.usarTipo(uno.typeId); return; }
    const f = acciones[ev.key];
    if (!f || (ev.key === 'Enter' && t?.tagName === 'BUTTON')) return;
    ev.preventDefault();
    f();
  }

  // ---- Apoyo ----

  claseHoja(n: number): string {
    const a = this.archivo();
    if (!a) return '';
    const i = a.piezas.findIndex(p => p.desde <= n && n <= p.hasta);
    return i < 0 ? 'mh--suelta' : i % 2 ? 'mh--b' : 'mh--a';
  }

  empiezaPieza(n: number): boolean { return !!this.archivo()?.piezas.some(p => p.desde === n && n > 1); }

  etiquetaEstado(p: PiezaMesa): string { return p.estado === 'PUBLICADA' ? 'Publicada' : p.estado === 'CONFIRMADA' ? 'Confirmada' : 'Por revisar'; }
  rango(p: PiezaMesa): string { return p.desde === p.hasta ? `Hoja ${p.desde}` : `Hojas ${p.desde}-${p.hasta}`; }

  avance(a: ArchivoMesa): number { return a.hojasTotal ? Math.round(100 * a.hojasHechas / a.hojasTotal) : 0; }

  private correr<T>(obs: import('rxjs').Observable<T>, ok: (r: T) => void): void {
    this.ocupado.set(true);
    this.error.set(null);
    obs.subscribe({
      next: r => { this.ocupado.set(false); ok(r); },
      error: e => { this.ocupado.set(false); this.mostrarError(e, 'No se pudo completar. Intenta de nuevo.'); },
    });
  }

  private mostrarError(e: unknown, defecto: string): void {
    this.error.set((e as { error?: { message?: string } })?.error?.message ?? defecto);
  }
}
