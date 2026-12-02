import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, LOCALE_ID, OnInit,
  afterNextRender, computed, effect, inject, signal, untracked, viewChild,
} from '@angular/core';
import { CommonModule, DOCUMENT, formatDate } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';

import { ColumnaTabla, TABLA_ESTANDAR } from '../../../../../../shared/components/tabla-estandar';
import {
  EstadoKiosco, Kiosco, KioscoIn, KioscosService, TipoImpresora,
} from '../../../../../publico-turnos/kiosco/kioscos.service';
import { SelectorOficina } from '../../components/selector-oficina/selector-oficina';
import { ContextoTurnosService } from '../../service/contexto-turnos.service';
import { Area, TipoArea, TurnosService } from '../../service/turnos.service';

const REFRESCO_MS = 30_000;
const PIN_VALIDO = /^\d{4,8}$/;
const LOGO_VALIDO = /^(https?:\/\/|\/)\S+$/i;
/** Lugares de paso del plano: nadie va a ellos a pedir un trámite. */
const AREAS_DE_PASO: readonly TipoArea[] = ['PASILLO', 'BANO', 'SALIDA', 'ENTRADA', 'ESCALERA', 'ASCENSOR'];

export const INACTIVIDAD_MIN = 15;
export const INACTIVIDAD_MAX = 120;

export interface FormatoVista { id: string; etiqueta: string; ancho: number; alto: number; }
export const FORMATOS_VISTA: readonly FormatoVista[] = [
  { id: 'vertical', etiqueta: 'Vertical 1080×1920', ancho: 1080, alto: 1920 },
  { id: 'horizontal', etiqueta: 'Horizontal 1920×1080', ancho: 1920, alto: 1080 },
  { id: 'tablet', etiqueta: 'Tablet 1280×800', ancho: 1280, alto: 800 },
];

const TEXTO_ESTADO: Record<EstadoKiosco, string> = {
  EN_LINEA: 'En línea', INESTABLE: 'Inestable', CAIDA: 'Sin señal', ERROR: 'Con error',
};
const TONO_ESTADO: Record<EstadoKiosco, string> = {
  EN_LINEA: 'tn-chip--ok', INESTABLE: 'tn-chip--warn', CAIDA: 'tn-chip--danger', ERROR: 'tn-chip--danger',
};
const ICONO_ESTADO: Record<EstadoKiosco, string> = {
  EN_LINEA: 'wifi', INESTABLE: 'network_check', CAIDA: 'wifi_off', ERROR: 'error',
};
const TEXTO_IMPRESORA: Record<TipoImpresora, string> = {
  NINGUNA: 'Ninguna', NAVEGADOR: 'Navegador', ELECTRON: 'Programa de escritorio', RED: 'Impresora de red',
};

export function textoEstado(e: EstadoKiosco): string { return TEXTO_ESTADO[e] ?? e; }

/** Lo que dice el estado en palabras: la columna, la búsqueda y el Excel salen de aquí. */
export function resumenEstado(k: Pick<Kiosco, 'estado' | 'ultimo_error' | 'impresora_ok'>): string {
  const partes = [textoEstado(k.estado)];
  if (k.estado === 'ERROR' && k.ultimo_error) partes[0] += `: ${k.ultimo_error}`;
  if (k.impresora_ok === false) partes.push('Sin impresora');
  return partes.join(' · ');
}

/**
 * Ruta del kiosco dentro de la app. Va por hash porque la app enruta con `withHashLocation`;
 * `kiosco.url` es el enlace limpio, para copiar y para el QR.
 */
export function rutaKiosco(pathname: string, codigo: string, previa = false): string {
  return `${pathname}#/kiosco/${encodeURIComponent(codigo)}${previa ? '?previa=1' : ''}`;
}

/** El lienzo conserva su tamaño real y se reduce para caber; nunca se amplía. */
export function escalaVista(anchoDisponible: number, altoDisponible: number, ancho: number, alto: number): number {
  if (anchoDisponible <= 0 || altoDisponible <= 0) return 0.1;
  return Math.min(1, anchoDisponible / ancho, altoDisponible / alto);
}

/** Corre un id dentro de la lista. En los extremos, o si no está, la deja igual. */
export function moverEnLista(lista: readonly string[], id: string, delta: -1 | 1): string[] {
  const copia = [...lista];
  const i = copia.indexOf(id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= copia.length) return copia;
  [copia[i], copia[j]] = [copia[j], copia[i]];
  return copia;
}

type ListaOrdenada = 'areas' | 'servicios';
interface OpcionOrden { id: string; nombre: string; }
export interface FilaOrden extends OpcionOrden { marcado: boolean; posicion: number; total: number; disponible: boolean; }

/** Los kioscos táctiles de la oficina: qué ofrecen, cómo se ven y si están funcionando. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-turnos-kioscos',
  imports: [CommonModule, FormsModule, MatIconModule, SelectorOficina, ...TABLA_ESTANDAR],
  templateUrl: './kioscos.html',
  styleUrls: ['../../styles/turnos-comun.css', './kioscos.css'],
})
export class Kioscos implements OnInit {
  readonly ctx = inject(ContextoTurnosService);
  private api = inject(KioscosService);
  private turnos = inject(TurnosService);
  private sanitizer = inject(DomSanitizer);
  private documento = inject(DOCUMENT);
  private locale = inject(LOCALE_ID);
  private injector = inject(Injector);
  private destroyRef = inject(DestroyRef);

  readonly formatos = FORMATOS_VISTA;
  readonly inactividadMin = INACTIVIDAD_MIN;
  readonly inactividadMax = INACTIVIDAD_MAX;

  readonly kioscos = signal<Kiosco[]>([]);
  readonly cargando = signal(false);
  /** El listado respondió 404/501: ms-turnos todavía no trae la administración de kioscos. */
  readonly sinBackend = signal(false);
  readonly errorListado = signal<string | null>(null);
  readonly areas = signal<OpcionOrden[]>([]);
  readonly servicios = signal<OpcionOrden[]>([]);
  readonly errorCatalogo = signal<string | null>(null);

  readonly formAbierto = signal(false);
  readonly editando = signal<Kiosco | null>(null);
  readonly ocupado = signal(false);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);
  readonly anuncioOrden = signal('');
  readonly qrGrande = signal<Kiosco | null>(null);

  form: KioscoIn = this.vacio();
  /** Vacío al editar = no cambiar el PIN. Vive aparte del formulario para no dejarlo en memoria. */
  pin = '';

  // ── Vista previa ──
  readonly previaId = signal<string | null>(null);
  readonly formatoId = signal(FORMATOS_VISTA[0].id);
  private readonly recargas = signal(0);
  private readonly anchoMarco = signal(640);
  private readonly marco = viewChild<ElementRef<HTMLElement>>('marcoPrevia');
  private readonly cerrarQr = viewChild<ElementRef<HTMLElement>>('cerrarQr');
  private readonly formulario = viewChild<ElementRef<HTMLElement>>('formulario');

  /** Sale de la lista: un refresco no recarga el iframe y una rotación lo lleva al código nuevo. */
  readonly kioscoPrevia = computed(() => this.kioscos().find(k => k.id === this.previaId()) ?? null);
  readonly formato = computed(() => FORMATOS_VISTA.find(f => f.id === this.formatoId()) ?? FORMATOS_VISTA[0]);
  private readonly codigoPrevia = computed(() => this.kioscoPrevia()?.codigo_publico ?? null);
  readonly rutaPrevia = computed(() => {
    const codigo = this.codigoPrevia();
    return codigo === null ? null : rutaKiosco(this.documento.location.pathname, codigo, true);
  });
  /** Es seguro confiar en ella: mismo origen y el único dato variable va escapado. */
  readonly urlPrevia = computed<SafeResourceUrl | null>(() => {
    const ruta = this.rutaPrevia();
    return ruta === null ? null : this.sanitizer.bypassSecurityTrustResourceUrl(ruta);
  });
  /**
   * Cambiar solo el hash de un iframe no recarga el documento: navega dentro de él. Por eso la
   * recarga y el cambio de kiosco crean un iframe nuevo: el `@for` lo rehace cuando cambia esta clave.
   */
  readonly clavesIframe = computed(() => [`${this.rutaPrevia()}|${this.recargas()}`]);
  readonly escala = computed(() => {
    const f = this.formato();
    const altoVentana = this.documento.defaultView?.innerHeight ?? 1000;
    return escalaVista(this.anchoMarco(), altoVentana * 0.75, f.ancho, f.alto);
  });

  readonly columnas: ColumnaTabla<Kiosco>[] = [
    { id: 'nombre', header: 'Nombre', valor: k => k.nombre, tarjeta: 'titulo' },
    { id: 'codigo', header: 'Código', valor: k => k.codigo_publico, tarjeta: 'subtitulo', prioridad: 2 },
    { id: 'estado', header: 'Estado', valor: k => resumenEstado(k), tarjeta: 'cuerpo', minAncho: '170px' },
    { id: 'latido', header: 'Último latido', tarjeta: 'meta', prioridad: 2,
      valor: k => (k.ultimo_latido ? new Date(k.ultimo_latido) : null),
      formato: k => this.fecha(k.ultimo_latido),
      copiaTexto: k => this.fecha(k.ultimo_latido) },
    { id: 'dispositivo', header: 'Dispositivo', tarjeta: 'meta', prioridad: 3,
      valor: k => [k.tipo_dispositivo, k.resolucion].filter(Boolean).join(' · '),
      formato: k => [k.tipo_dispositivo, k.resolucion].filter(Boolean).join(' · ') || '—' },
    { id: 'version', header: 'Versión', tarjeta: 'meta', prioridad: 3, valor: k => k.version ?? '', formato: k => k.version || '—' },
    { id: 'impresora', header: 'Impresora', tarjeta: 'meta', prioridad: 3, valor: k => this.textoImpresora(k) },
    { id: 'activo', header: 'Activo', align: 'center', tarjeta: 'badge', prioridad: 2,
      valor: k => (k.activo ? 'Sí' : 'No'),
      badge: k => (k.activo ? { texto: 'Activo', tono: 'ok' } : { texto: 'Inactivo', tono: 'neutro' }) },
  ];
  readonly idKiosco = (k: Kiosco) => k.id;

  private temporizadorAviso: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => {
      const id = this.ctx.oficinaId();
      untracked(() => this.cambiarOficina(id));
    });

    effect(onCleanup => {
      const el = this.marco()?.nativeElement;
      if (!el) return;
      if (el.clientWidth) this.anchoMarco.set(el.clientWidth);
      if (typeof ResizeObserver === 'undefined') return;
      const observador = new ResizeObserver(entradas => {
        const ancho = entradas[0]?.contentRect.width;
        if (ancho) this.anchoMarco.set(ancho);
      });
      observador.observe(el);
      onCleanup(() => observador.disconnect());
    });

    effect(() => this.cerrarQr()?.nativeElement.focus());

    const refresco = setInterval(() => this.refrescar(), REFRESCO_MS);
    this.destroyRef.onDestroy(() => {
      clearInterval(refresco);
      if (this.temporizadorAviso) clearTimeout(this.temporizadorAviso);
    });
  }

  ngOnInit(): void { this.ctx.cargar(); }

  // ── Listado ──

  /** Vuelve a preguntar sin vaciar la tabla. Si el backend aún no está, aparecerá solo al desplegarse. */
  refrescar(): void {
    const oficina = this.ctx.oficinaId();
    if (!oficina) return;
    this.api.listar(oficina).subscribe({
      next: lista => {
        if (this.ctx.oficinaId() !== oficina) return;
        this.kioscos.set(lista);
        this.sinBackend.set(false);
        this.errorListado.set(null);
        this.cargando.set(false);
      },
      error: (e: HttpErrorResponse) => {
        if (this.ctx.oficinaId() !== oficina) return;
        this.cargando.set(false);
        if (e?.status === 404 || e?.status === 501) {
          this.sinBackend.set(true);
          this.errorListado.set(null);
          this.kioscos.set([]);
        } else {
          this.errorListado.set('No se pudo actualizar la lista de kioscos. Se reintentará en unos segundos.');
        }
      },
    });
  }

  private cambiarOficina(id: string | null): void {
    this.kioscos.set([]);
    this.sinBackend.set(false);
    this.errorListado.set(null);
    this.formAbierto.set(false);
    this.previaId.set(null);
    this.qrGrande.set(null);
    this.pin = '';
    this.cargando.set(!!id);
    this.cargarCatalogos(id);
    this.refrescar();
  }

  private cargarCatalogos(id: string | null): void {
    this.areas.set([]);
    this.servicios.set([]);
    this.errorCatalogo.set(null);
    if (!id) return;
    const fallo = () => {
      if (this.ctx.oficinaId() === id) this.errorCatalogo.set('No se pudieron cargar todas las áreas y servicios. Lo ya elegido se conserva al guardar.');
    };
    this.turnos.croquis(id).subscribe({
      next: c => {
        if (this.ctx.oficinaId() !== id) return;
        this.areas.set((c?.areas ?? [])
          .filter((a: Area) => a.activa !== false && !AREAS_DE_PASO.includes(a.tipo))
          .map((a: Area) => ({ id: a.id, nombre: a.nombre })));
      },
      error: fallo,
    });
    this.turnos.servicios(id).subscribe({
      next: s => {
        if (this.ctx.oficinaId() !== id) return;
        this.servicios.set(s.filter(x => x.activo && x.publico).map(x => ({ id: x.id, nombre: `${x.prefijo} · ${x.nombre}` })));
      },
      error: fallo,
    });
  }

  fecha(iso: string | null): string {
    if (!iso || Number.isNaN(Date.parse(iso))) return 'Nunca';
    return formatDate(iso, 'dd/MM HH:mm', this.locale);
  }

  textoImpresora(k: Kiosco): string {
    const tipo = TEXTO_IMPRESORA[k.impresora_tipo] ?? k.impresora_tipo;
    return k.impresora_destino ? `${tipo} · ${k.impresora_destino}` : tipo;
  }

  textoEstado(e: EstadoKiosco): string { return textoEstado(e); }
  tonoEstado(e: EstadoKiosco): string { return TONO_ESTADO[e] ?? ''; }
  iconoEstado(e: EstadoKiosco): string { return ICONO_ESTADO[e] ?? 'help'; }

  // ── Formulario ──

  /** Se abre arriba de la vista previa y la tabla: desde abajo de la página quedaría fuera de la vista. */
  private abrirFormulario(): void {
    this.formAbierto.set(true);
    afterNextRender(() => this.formulario()?.nativeElement.scrollIntoView?.({ block: 'start' }), { injector: this.injector });
  }

  nuevo(): void {
    this.form = this.vacio();
    this.pin = '';
    this.error.set(null);
    this.editando.set(null);
    this.abrirFormulario();
  }

  editar(k: Kiosco): void {
    this.form = {
      nombre: k.nombre, activo: k.activo, areas: [...k.areas], servicios: [...k.servicios],
      tema: k.tema, logo_url: k.logo_url, mensaje_bienvenida: k.mensaje_bienvenida,
      pedir_documento: k.pedir_documento, preferencial: k.preferencial,
      impresora_tipo: k.impresora_tipo, impresora_destino: k.impresora_destino,
      inactividad_s: k.inactividad_s, pin_salida: null,
    };
    this.pin = '';
    this.error.set(null);
    this.editando.set(k);
    this.abrirFormulario();
  }

  cancelar(): void { this.pin = ''; this.error.set(null); this.formAbierto.set(false); }

  destinoAplica(): boolean { return this.form.impresora_tipo === 'ELECTRON' || this.form.impresora_tipo === 'RED'; }

  ayudaImpresora(): string {
    switch (this.form.impresora_tipo) {
      case 'NAVEGADOR': return 'Abre el cuadro de impresión del equipo. Es la opción para un kiosco en navegador; puede pedir confirmación.';
      case 'ELECTRON': return 'Para el programa de escritorio: imprime sin preguntar. En «Destino» escriba el nombre de la impresora tal como aparece en el equipo; si lo deja vacío, usa la predeterminada.';
      case 'RED': return 'Impresora de tiquetes conectada a la red de la oficina. Necesita el servidor de oficina. En «Destino» escriba su IP y puerto, por ejemplo 192.168.1.50:9100.';
      default: return 'El tiquete solo se muestra en pantalla, en grande, para que la persona lo lea.';
    }
  }

  /** Las filas de la lista: primero lo elegido, en su orden; después lo demás. */
  filas(lista: ListaOrdenada): FilaOrden[] {
    const catalogo = lista === 'areas' ? this.areas() : this.servicios();
    const elegidos = this.form[lista];
    const marcadas = elegidos.map((id, posicion): FilaOrden => {
      const o = catalogo.find(x => x.id === id);
      return { id, nombre: o?.nombre ?? 'Ya no disponible', marcado: true, posicion, total: elegidos.length, disponible: !!o };
    });
    const resto = catalogo.filter(o => !elegidos.includes(o.id))
      .map((o): FilaOrden => ({ ...o, marcado: false, posicion: -1, total: elegidos.length, disponible: true }));
    return [...marcadas, ...resto];
  }

  alternar(lista: ListaOrdenada, id: string): void {
    const l = this.form[lista];
    this.form[lista] = l.includes(id) ? l.filter(x => x !== id) : [...l, id];
  }

  /** El botón no se deshabilita en los extremos ni pierde el foco al moverse la fila: se sigue con el teclado. */
  mover(lista: ListaOrdenada, fila: FilaOrden, delta: -1 | 1, ev?: Event): void {
    const nueva = moverEnLista(this.form[lista], fila.id, delta);
    this.form[lista] = nueva;
    const posicion = nueva.indexOf(fila.id) + 1;
    this.anuncioOrden.set(`${fila.nombre}: posición ${posicion} de ${nueva.length}`);
    const boton = ev?.currentTarget as HTMLElement | null | undefined;
    if (boton) afterNextRender(() => boton.focus(), { injector: this.injector });
  }

  /** Lo que impide guardar, dicho en claro. */
  private problemaFormulario(): string | null {
    const f = this.form;
    if (!f.nombre?.trim()) return 'Escriba un nombre para el kiosco.';
    const logo = f.logo_url?.trim();
    if (logo && !LOGO_VALIDO.test(logo)) return 'El logo debe ser una dirección que empiece por https:// o /.';
    if (f.impresora_tipo === 'RED' && !f.impresora_destino?.trim()) return 'Escriba la IP y el puerto de la impresora de red.';
    const s = Number(f.inactividad_s);
    if (!Number.isInteger(s) || s < INACTIVIDAD_MIN || s > INACTIVIDAD_MAX) return `El tiempo de inactividad debe estar entre ${INACTIVIDAD_MIN} y ${INACTIVIDAD_MAX} segundos.`;
    if (this.pin ? !PIN_VALIDO.test(this.pin) : !this.editando()) return 'El PIN de salida debe tener de 4 a 8 dígitos.';
    return null;
  }

  guardar(): void {
    const oficina = this.ctx.oficinaId();
    if (!oficina || this.ocupado()) return;
    const problema = this.problemaFormulario();
    if (problema) { this.error.set(problema); return; }
    const f = this.form;
    const cuerpo: KioscoIn = {
      ...f,
      nombre: f.nombre.trim(),
      logo_url: f.logo_url?.trim() || null,
      mensaje_bienvenida: f.mensaje_bienvenida?.trim() || null,
      impresora_destino: this.destinoAplica() ? f.impresora_destino?.trim() || null : null,
      inactividad_s: Number(f.inactividad_s),
      pin_salida: this.pin || null,
    };
    const actual = this.editando();
    this.ocupado.set(true);
    this.error.set(null);
    (actual ? this.api.actualizar(actual.id, cuerpo) : this.api.crear(oficina, cuerpo)).subscribe({
      next: k => {
        this.ocupado.set(false);
        this.formAbierto.set(false);
        this.pin = '';
        this.avisar(actual ? 'Kiosco actualizado' : 'Kiosco creado. Ya puede abrir su vista previa.');
        if (this.previaId() === k.id) this.recargarPrevia();
        this.refrescar();
      },
      error: e => { this.ocupado.set(false); this.error.set(e?.error?.message || 'No se pudo guardar el kiosco.'); },
    });
  }

  // ── Acciones de la fila ──

  abrir(k: Kiosco): void {
    this.documento.defaultView?.open(rutaKiosco(this.documento.location.pathname, k.codigo_publico), '_blank', 'noopener');
  }

  copiar(k: Kiosco): void {
    const fallo = () => this.error.set(`No se pudo copiar. El enlace es: ${k.url}`);
    const portapapeles = this.documento.defaultView?.navigator.clipboard;
    if (!portapapeles) { fallo(); return; }
    portapapeles.writeText(k.url).then(() => this.avisar('Enlace copiado'), fallo);
  }

  rotar(k: Kiosco): void {
    if (!confirm(`Rotar el código de "${k.nombre}" invalida el enlace y el QR actuales: el kiosco dejará de funcionar hasta abrirlo con el enlace nuevo. ¿Continuar?`)) return;
    this.api.rotarCodigo(k.id).subscribe({
      next: () => { this.avisar('Código rotado. Abra el kiosco con el enlace nuevo.'); this.refrescar(); },
      error: e => this.error.set(e?.error?.message || 'No se pudo rotar el código.'),
    });
  }

  desactivar(k: Kiosco): void {
    if (!confirm(`¿Desactivar el kiosco "${k.nombre}"? Dejará de entregar turnos hasta que se active de nuevo.`)) return;
    this.api.desactivar(k.id).subscribe({
      next: () => { this.avisar('Kiosco desactivado'); this.refrescar(); },
      error: e => this.error.set(e?.error?.message || 'No se pudo desactivar el kiosco.'),
    });
  }

  verPrevia(k: Kiosco): void { this.previaId.set(k.id); }
  cerrarPrevia(): void { this.previaId.set(null); }
  recargarPrevia(): void { this.recargas.update(n => n + 1); }

  private avisar(texto: string): void {
    this.aviso.set(texto);
    if (this.temporizadorAviso) clearTimeout(this.temporizadorAviso);
    this.temporizadorAviso = setTimeout(() => this.aviso.set(null), 3000);
  }

  private vacio(): KioscoIn {
    return {
      nombre: '', activo: true, areas: [], servicios: [], tema: 'CLARO', logo_url: null, mensaje_bienvenida: null,
      pedir_documento: 'NO', preferencial: true, impresora_tipo: 'NINGUNA', impresora_destino: null,
      inactividad_s: 30, pin_salida: null,
    };
  }
}
