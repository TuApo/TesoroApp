import {
  Component, ChangeDetectionStrategy, ElementRef, DestroyRef, inject, input, output, signal, computed, effect,
  afterNextRender, untracked,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

import { DocumentTypeNode } from '../estructura.service';
import { esCarpeta } from '../tipo-asistente/tipo-asistente.modelo';
import {
  ALTO_PISO, AparienciaNodo, Camara, ID_CONTEXTO, Nodo3D, Proyeccion, camino, disponer, distanciaParaEncuadrar, distanciaParaVer, GIROS_VUELTA, margenes, mezclar,
  proyectar,
} from './jerarquia-3d.layout';

/** Inclinación de la cámara al abrir: se ve el árbol un poco desde arriba. */
const INCLINACION_INICIAL = -0.5;
/**
 * Una rama abierta se mira casi desde arriba, apuntando al centro de su círculo: la carpeta queda en
 * medio y sus subtipos alrededor, como un mapa radial, así los nombres no se montan.
 */
const INCLINACION_RAMA = -1.15;
const DURACION_VUELO_MS = 650;
/** Píxeles que hay que mover el dedo o el ratón para que cuente como girar y no como clic. */
const UMBRAL_ARRASTRE = 5;
/** El giro solo es una invitación a explorar: se apaga solo para no gastar CPU ni batería. */
const GIRO_AUTOMATICO_MS = 25_000;

interface Punto {
  n: Nodo3D;
  /** Carpeta: tiene subtipos o se creó como carpeta (aún vacía). */
  carpeta: boolean;
  p: Proyeccion;
  /** Pintura propia de quien usa el visor; null = colores por fuente. */
  ap: AparienciaNodo | null;
  rol: 'seleccionado' | 'camino' | 'hijo' | 'resaltado' | 'normal' | 'atenuado';
  etiqueta: boolean;
  z: number;
}

interface Linea {
  key: string;
  x1: number; y1: number; x2: number; y2: number;
  fuerte: boolean;
  opacidad: number;
}

/**
 * Visor 3D de la jerarquía documental: el árbol como conos que se pueden girar, acercar y recorrer.
 * No guarda nada: avisa qué tipo se eligió (`seleccionar`) y la página hace el resto (panel de
 * detalle con todas las acciones).
 */
@Component({
  selector: 'app-jerarquia-3d',
  standalone: true,
  imports: [MatIconModule, MatTooltipModule],
  templateUrl: './jerarquia-3d.html',
  styleUrl: './jerarquia-3d.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Jerarquia3d {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroyRef = inject(DestroyRef);

  readonly raices = input.required<DocumentTypeNode[]>();
  readonly contexto = input<string>('Jerarquía');
  readonly seleccionadoId = input<number | null>(null);
  /** Ids que coinciden con la búsqueda: se iluminan y el resto se apaga. Vacío = sin búsqueda. */
  readonly resaltados = input<ReadonlySet<number>>(new Set());
  /** Pintura por id (color, aro, marca, tamaño). Con ella la leyenda de fuentes se oculta. */
  readonly apariencia = input<ReadonlyMap<number, AparienciaNodo> | null>(null);
  /**
   * Al elegir un tipo sin subtipos: 'cerca' se acerca a él; 'rama' encuadra la rama de su padre
   * (el tipo y sus hermanos), para no perder de vista dónde está.
   */
  readonly enfoqueHoja = input<'cerca' | 'rama'>('cerca');

  readonly seleccionar = output<number | null>();

  readonly ancho = signal(800);
  readonly alto = signal(520);
  readonly camara = signal<Camara>({ objetivo: { x: 0, y: 0, z: 0 }, giro: 0.35, inclinacion: INCLINACION_INICIAL, distancia: 30 });
  readonly girando = signal(false);
  readonly arrastrando = signal(false);
  /** Tipo bajo el ratón: muestra su nombre aunque esté lejos. */
  readonly encima = signal<number | null>(null);

  readonly disposicion = computed(() => disponer(this.raices(), this.contexto()));

  /** Ids de la rama elegida: su camino desde la raíz y sus hijos directos llevan nombre siempre. */
  private readonly enfoque = computed(() => {
    const d = this.disposicion();
    const sel = this.seleccionadoId();
    const n = sel == null ? undefined : d.nodos.get(sel);
    // En modo «rama», una hoja elegida deja a la vista a sus hermanos (como si se abriera su padre).
    const padre = n && !n.hijos.length && this.enfoqueHoja() === 'rama' && n.padreId != null ? d.nodos.get(n.padreId) : undefined;
    return {
      camino: new Set(n ? camino(d.nodos, n.id) : []),
      hijos: new Set(padre ? padre.hijos : n ? n.hijos : d.nodos.get(ID_CONTEXTO)!.hijos),
    };
  });

  /** Cada nodo se proyecta una sola vez por cuadro; puntos y ramas leen de aquí. */
  private readonly proyecciones = computed(() => {
    const cam = this.camara();
    const w = this.ancho(), h = this.alto();
    const m = new Map<number, Proyeccion>();
    for (const n of this.disposicion().nodos.values()) m.set(n.id, proyectar(n, cam, w, h));
    return m;
  });

  readonly puntos = computed<Punto[]>(() => {
    const d = this.disposicion();
    const proy = this.proyecciones();
    const sel = this.seleccionadoId();
    const { camino: ruta, hijos } = this.enfoque();
    const busca = this.resaltados();
    const pinta = this.apariencia();
    const hayBusqueda = busca.size > 0;
    const lista: Punto[] = [];
    for (const n of d.nodos.values()) {
      const p = proy.get(n.id)!;
      if (!p.visible) continue;
      let rol: Punto['rol'] = 'normal';
      if (n.id === sel) rol = 'seleccionado';
      else if (hayBusqueda) rol = busca.has(n.id) ? 'resaltado' : 'atenuado';
      else if (ruta.has(n.id)) rol = 'camino';
      else if (sel != null && hijos.has(n.id)) rol = 'hijo';
      else if (sel != null) rol = 'atenuado';
      const etiqueta = rol === 'seleccionado' || rol === 'camino' || rol === 'hijo' || rol === 'resaltado'
        || n.nivel <= 1 || (rol === 'normal' && p.escala > 1.05);
      lista.push({ n, p, rol, etiqueta, ap: pinta?.get(n.id) ?? null, carpeta: !!n.nodo && esCarpeta(n.nodo), z: Math.round(5000 - p.prof * 20) });
    }
    return lista;
  });

  readonly seleccionadoPunto = computed(() => this.puntos().find(p => p.rol === 'seleccionado') ?? null);

  readonly lineas = computed<Linea[]>(() => {
    const d = this.disposicion();
    const proy = this.proyecciones();
    const ruta = this.enfoque().camino;
    const sel = this.seleccionadoId();
    const out: Linea[] = [];
    for (const [a, b] of d.aristas) {
      const pa = proy.get(a)!, pb = proy.get(b)!;
      if (!pa.visible || !pb.visible) continue;
      const fuerte = ruta.has(b) || (sel != null && a === sel) || (sel == null && a === ID_CONTEXTO);
      const prof = Math.min(pa.escala, pb.escala);
      out.push({
        key: `${a}-${b}`, x1: pa.x, y1: pa.y, x2: pb.x, y2: pb.y, fuerte,
        opacidad: fuerte ? 0.95 : Math.max(0.12, Math.min(0.55, prof * 0.45)),
      });
    }
    return out;
  });

  /** Aros de cada carpeta: dan la sensación de profundidad (dónde abre cada rama). */
  readonly aros = computed(() => {
    const d = this.disposicion();
    const cam = this.camara();
    const w = this.ancho(), h = this.alto();
    const sel = this.seleccionadoId();
    const out: { key: string; puntos: string; fuerte: boolean }[] = [];
    for (const n of d.nodos.values()) {
      if (n.hijos.length < 2) continue;
      const hijo = d.nodos.get(n.hijos[0])!;
      const r = Math.hypot(hijo.x - n.x, hijo.z - n.z);
      if (r < 0.5) continue;
      const pts: string[] = [];
      for (let i = 0; i <= 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const p = proyectar({ x: n.x + r * Math.cos(a), y: n.y - ALTO_PISO, z: n.z + r * Math.sin(a) }, cam, w, h);
        if (!p.visible) { pts.length = 0; break; }
        pts.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
      }
      if (pts.length) out.push({ key: String(n.id), puntos: pts.join(' '), fuerte: n.id === sel });
    }
    return out;
  });

  readonly seleccionado = computed(() => {
    const id = this.seleccionadoId();
    return id == null ? null : this.disposicion().nodos.get(id) ?? null;
  });

  private vuelo: { desde: Camara; hasta: Camara; inicio: number } | null = null;
  private raf = 0;
  private ultimoCuadro = 0;
  private readonly punteros = new Map<number, { x: number; y: number }>();
  private arrastre: { x: number; y: number; giro: number; inclinacion: number; movido: boolean } | null = null;
  private pellizco: { d: number; distancia: number } | null = null;
  private clicAnulado = false;
  private encuadrado = false;
  private ultimoEnfocado: number | null | undefined = undefined;
  private giroHasta = 0;
  private enPantalla = true;

  constructor() {
    // Al cambiar la selección desde fuera (lista, buscador, panel) la cámara vuela hasta esa rama.
    effect(() => {
      const id = this.seleccionadoId();
      const d = this.disposicion();
      untracked(() => {
        if (!this.encuadrado) return;
        if (id === this.ultimoEnfocado) return;
        if (id != null && !d.nodos.has(id)) return;
        this.ultimoEnfocado = id;
        this.volarA(id == null ? this.vistaGeneral() : this.vistaDe(d.nodos.get(id)!));
      });
    });

    afterNextRender(() => {
      const el = this.host.nativeElement.querySelector<HTMLElement>('.escena');
      if (!el) return;
      const medir = () => {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          this.ancho.set(r.width);
          this.alto.set(r.height);
        }
      };
      medir();
      const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(medir) : null;
      ro?.observe(el);
      // Fuera de la pantalla (página desplazada) no se anima nada.
      const io = typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(([e]) => {
          this.enPantalla = e.isIntersecting;
          if (this.enPantalla && (this.girando() || this.vuelo)) this.animar();
        })
        : null;
      io?.observe(el);
      // La rueda tiene que poder cancelar el desplazamiento de la página: se registra no pasiva.
      const rueda = (e: WheelEvent) => this.alRodar(e);
      el.addEventListener('wheel', rueda, { passive: false });
      this.destroyRef.onDestroy(() => {
        ro?.disconnect();
        io?.disconnect();
        el.removeEventListener('wheel', rueda);
        cancelAnimationFrame(this.raf);
      });

      const sel = this.seleccionadoId();
      const nodo = sel == null ? undefined : this.disposicion().nodos.get(sel);
      this.camara.set(nodo ? this.vistaDe(nodo) : this.vistaGeneral());
      this.ultimoEnfocado = nodo ? sel : null;
      this.encuadrado = true;
      if (!this.prefiereQuieto()) {
        this.alternarGiro(true);
        this.giroHasta = performance.now() + GIRO_AUTOMATICO_MS;
      }
    });
  }

  // ── Cámara ─────────────────────────────────────────────────────────────

  private vistaGeneral(): Camara {
    const d = this.disposicion();
    const objetivo = { ...d.centro };
    return {
      objetivo, giro: this.camara().giro, inclinacion: INCLINACION_INICIAL,
      distancia: distanciaParaVer([...d.nodos.values()], objetivo, INCLINACION_INICIAL, GIROS_VUELTA, this.ancho(), this.alto()),
    };
  }

  /** Encuadra la rama: el tipo y sus subtipos directos, todos dentro de la pantalla. */
  private vistaDe(n: Nodo3D): Camara {
    if (n.id === ID_CONTEXTO) return this.vistaGeneral();
    const d = this.disposicion();
    const conHijos = n.hijos.length > 0;
    if (!conHijos && this.enfoqueHoja() === 'rama' && n.padreId != null) {
      const padre = d.nodos.get(n.padreId);
      if (padre) return this.vistaDe(padre);
    }
    const inclinacion = conHijos ? INCLINACION_RAMA : -0.35;
    const objetivo = { x: n.x, y: conHijos ? n.y - ALTO_PISO : n.y, z: n.z };
    const giro = this.camara().giro;
    const puntos = [n, ...n.hijos.map(h => d.nodos.get(h)!)];
    return {
      objetivo, giro, inclinacion,
      distancia: conHijos
        // Más aire a los lados: los nombres de los subtipos salen a la derecha de su punto.
        ? distanciaParaVer(puntos, objetivo, inclinacion, [giro], this.ancho(), this.alto(), margenes(this.ancho(), this.alto(), 150))
        : distanciaParaEncuadrar(4),
    };
  }

  private volarA(hasta: Camara) {
    if (this.prefiereQuieto()) {
      this.camara.set(hasta);
      return;
    }
    this.vuelo = { desde: this.camara(), hasta, inicio: performance.now() };
    this.animar();
  }

  private animar() {
    if (this.raf) return;
    this.ultimoCuadro = performance.now();
    const paso = (t: number) => {
      this.raf = 0;
      const dt = Math.min(64, t - this.ultimoCuadro);
      this.ultimoCuadro = t;
      let sigue = false;
      if (this.vuelo) {
        const k = Math.min(1, (t - this.vuelo.inicio) / DURACION_VUELO_MS);
        const cam = mezclar(this.vuelo.desde, this.vuelo.hasta, k);
        this.camara.set(cam);
        if (k >= 1) this.vuelo = null; else sigue = true;
      }
      if (this.giroHasta && t > this.giroHasta) {
        this.giroHasta = 0;
        this.girando.set(false);
      }
      if (this.girando() && !this.arrastre) {
        // El vuelo también gira: se suma al giro de su destino para que no se pelee con él.
        if (this.vuelo) this.vuelo.hasta = { ...this.vuelo.hasta, giro: this.vuelo.hasta.giro + dt * 0.00012 };
        else this.camara.update(c => ({ ...c, giro: c.giro + dt * 0.00012 }));
        sigue = true;
      }
      if (sigue && this.enPantalla) this.raf = requestAnimationFrame(paso);
    };
    this.raf = requestAnimationFrame(paso);
  }

  private detenerVuelo() {
    this.vuelo = null;
  }

  alternarGiro(valor = !this.girando()) {
    // Encendido a mano, gira hasta que lo apaguen.
    this.giroHasta = 0;
    this.girando.set(valor);
    if (valor) this.animar();
  }

  acercar(factor: number) {
    this.detenerVuelo();
    const max = distanciaParaEncuadrar(this.disposicion().radio) * 2.5;
    this.camara.update(c => ({ ...c, distancia: Math.min(max, Math.max(3, c.distancia * factor)) }));
  }

  verTodo() {
    this.seleccionar.emit(null);
    this.ultimoEnfocado = null;
    this.volarA(this.vistaGeneral());
  }

  girar(delta: number) {
    this.detenerVuelo();
    this.camara.update(c => ({ ...c, giro: c.giro + delta }));
  }

  private prefiereQuieto(): boolean {
    return typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // ── Ratón, dedos y teclado ─────────────────────────────────────────────

  alPresionar(e: PointerEvent) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.punteros.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.clicAnulado = false;
    if (this.punteros.size === 1) {
      const c = this.camara();
      this.arrastre = { x: e.clientX, y: e.clientY, giro: c.giro, inclinacion: c.inclinacion, movido: false };
    } else if (this.punteros.size === 2) {
      this.pellizco = { d: this.separacion(), distancia: this.camara().distancia };
      this.arrastre = null;
    }
  }

  alMover(e: PointerEvent) {
    if (!this.punteros.has(e.pointerId)) return;
    this.punteros.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pellizco && this.punteros.size >= 2) {
      const d = this.separacion();
      if (d > 0) {
        const max = distanciaParaEncuadrar(this.disposicion().radio) * 2.5;
        const dist = Math.min(max, Math.max(3, this.pellizco.distancia * (this.pellizco.d / d)));
        this.camara.update(c => ({ ...c, distancia: dist }));
      }
      this.clicAnulado = true;
      return;
    }
    const a = this.arrastre;
    if (!a) return;
    const dx = e.clientX - a.x, dy = e.clientY - a.y;
    if (!a.movido && Math.hypot(dx, dy) < UMBRAL_ARRASTRE) return;
    if (!a.movido) {
      a.movido = true;
      this.clicAnulado = true;
      this.arrastrando.set(true);
      this.detenerVuelo();
      this.alternarGiro(false);
      // Se captura solo al empezar a girar: capturar antes le roba el clic a los nodos.
      (e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId);
    }
    const lim = Math.PI / 2 - 0.08;
    this.camara.update(c => ({
      ...c,
      giro: a.giro + dx * 0.006,
      inclinacion: Math.max(-lim, Math.min(lim, a.inclinacion - dy * 0.005)),
    }));
  }

  alSoltar(e: PointerEvent) {
    this.punteros.delete(e.pointerId);
    if (this.punteros.size < 2) this.pellizco = null;
    if (this.punteros.size === 0) {
      this.arrastre = null;
      this.arrastrando.set(false);
    }
  }

  private separacion(): number {
    const [a, b] = [...this.punteros.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  private alRodar(e: WheelEvent) {
    e.preventDefault();
    this.alternarGiro(false);
    this.acercar(Math.exp(e.deltaY * 0.0012));
  }

  elegir(n: Nodo3D, e?: Event) {
    e?.stopPropagation();
    if (this.clicAnulado) {
      this.clicAnulado = false;
      return;
    }
    this.alternarGiro(false);
    if (n.id === ID_CONTEXTO) {
      this.verTodo();
      return;
    }
    this.seleccionar.emit(n.id);
  }

  /** Flechas: ↑ al padre, ↓ al primer subtipo, ←/→ entre hermanos. +/- acercan, 0 ve todo, Esc suelta. */
  alTeclear(e: KeyboardEvent) {
    const d = this.disposicion();
    const actual = d.nodos.get(this.seleccionadoId() ?? ID_CONTEXTO) ?? d.nodos.get(ID_CONTEXTO)!;
    let destino: number | null | undefined;
    switch (e.key) {
      case 'ArrowUp':
        destino = actual.padreId === ID_CONTEXTO ? null : actual.padreId ?? undefined;
        break;
      case 'ArrowDown':
        destino = actual.hijos[0];
        break;
      case 'ArrowLeft':
      case 'ArrowRight': {
        const hermanos = actual.id === ID_CONTEXTO ? actual.hijos : d.nodos.get(actual.padreId ?? ID_CONTEXTO)!.hijos;
        if (actual.id === ID_CONTEXTO) { destino = hermanos[0]; break; }
        const i = hermanos.indexOf(actual.id);
        const paso = e.key === 'ArrowRight' ? 1 : -1;
        destino = hermanos[(i + paso + hermanos.length) % hermanos.length];
        break;
      }
      case '+': case '=': this.acercar(0.85); e.preventDefault(); return;
      case '-': case '_': this.acercar(1.18); e.preventDefault(); return;
      case '0': case 'Home': this.verTodo(); e.preventDefault(); return;
      case 'Escape':
        if (this.seleccionadoId() == null) return;
        destino = actual.padreId === ID_CONTEXTO ? null : actual.padreId ?? null;
        break;
      default:
        return;
    }
    e.preventDefault();
    if (destino === undefined) return;
    this.alternarGiro(false);
    if (destino === null) this.verTodo(); else this.seleccionar.emit(destino);
  }

  /** El centro del punto cae justo en la proyección; lo lejano se ve más chico (con tope). */
  transformar(p: Proyeccion): string {
    const s = Math.max(0.55, Math.min(1.5, p.escala));
    return `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) scale(${s.toFixed(3)}) translate(-50%, -50%)`;
  }

  /** El nombre arranca a la derecha del punto y se escala igual que él. */
  transformarEtiqueta(p: Proyeccion): string {
    // Los nombres se achican menos que los puntos: lejos tienen que seguir leyéndose. En un
    // lienzo angosto no crecen, o se salen por la derecha.
    const s = Math.max(0.85, Math.min(this.ancho() < 600 ? 1 : 1.3, p.escala));
    return `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) scale(${s.toFixed(3)}) translate(22px, -50%)`;
  }

  etiquetaAria(n: Nodo3D): string {
    if (n.id === ID_CONTEXTO) return `${n.nombre}: ver todo el árbol`;
    const partes = [n.nombre, n.activo ? 'activo' : 'inactivo'];
    if (n.hijos.length) partes.push(`${n.hijos.length} subtipos`);
    const ap = this.apariencia()?.get(n.id);
    if (ap?.descripcion) partes.push(ap.descripcion);
    return partes.join(', ');
  }
}
