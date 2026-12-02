import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar } from '@angular/material/snack-bar';
import { BandejaApiService } from '../bandeja-api.service';
import { BandejaEstadoService } from '../bandeja-estado.service';
import {
  CatalogosPeticion, CategoriaPeticion, Cuenta, EstadoPeticion, FiltrosPeticiones, PaginaPeticiones, PeticionResumen, PropositoCuenta, Semaforo,
} from '../bandeja.models';
import { mensajeError } from '../../utils/tareas-ui';
import {
  ESTADOS_PETICION, FUENTES_FECHA, PROPOSITOS, SEMAFOROS, TARJETAS_SEMAFORO, diaTexto, fechaLarga, fechasDifieren, textoRestantes, tonoRestantes,
} from './peticiones-ui';

type Orden = 'vence' | 'recibido';

/** Los filtros que viajan en la URL (así «volver» desde el detalle los conserva y se puede compartir el enlace). */
interface Filtros {
  cuenta: string;
  tipo: string;
  categoria: string;
  estado: string;
  semaforo: string;
  q: string;
  requiere: boolean;
  orden: Orden;
}

const VACIOS: Filtros = { cuenta: '', tipo: '', categoria: '', estado: '', semaforo: '', q: '', requiere: false, orden: 'vence' };
const TAMANO = 50;

/** Cómo salió (o no) la respuesta de una petición, para el chip de la lista. */
interface ChipRespuesta { texto: string; tono: string; icono: string; ayuda: string | null }

/**
 * Peticiones (derechos de petición / PQR) de los buzones de área: tarjetas por semáforo, filtros,
 * la tabla con la fecha que cuenta para el término (la de la PRIMERA recepción, aunque haya llegado
 * reenviada) y si la respuesta salió del mismo correo. En el celular la tabla se vuelve tarjetas.
 * Contrato: ms-seguimiento/PETICIONES.md §3–§4.
 */
@Component({
  selector: 'app-bandeja-peticiones',
  standalone: true,
  imports: [FormsModule, RouterLink, MatIconModule, MatButtonModule, MatMenuModule, MatProgressSpinnerModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './peticiones.component.html',
  styleUrls: ['../bandeja-comun.css', './peticiones.component.css'],
})
export class PeticionesComponent implements OnInit {
  private readonly api = inject(BandejaApiService);
  readonly estado = inject(BandejaEstadoService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly snack = inject(MatSnackBar);
  private readonly destroy = inject(DestroyRef);

  readonly SEMAFOROS = SEMAFOROS;
  readonly TARJETAS = TARJETAS_SEMAFORO;
  readonly fechaLarga = fechaLarga;
  readonly diaTexto = diaTexto;
  readonly fechasDifieren = fechasDifieren;
  readonly textoRestantes = textoRestantes;
  readonly tonoRestantes = tonoRestantes;

  readonly listaEstados = Object.entries(ESTADOS_PETICION).map(([clave, v]) => ({ clave, texto: v.texto }));
  readonly listaSemaforos: { clave: Semaforo; texto: string }[] = [
    { clave: 'VENCIDA', texto: 'Vencidas' },
    { clave: 'VENCE_HOY', texto: 'Vencen hoy' },
    { clave: 'POR_VENCER', texto: 'Por vencer' },
    { clave: 'A_TIEMPO', texto: 'A tiempo' },
    { clave: 'CERRADO', texto: 'Respondidas o cerradas' },
    { clave: 'SIN_TERMINO', texto: 'Sin término (informativas)' },
  ];

  /** Filtros aplicados (los de la URL). */
  readonly f = signal<Filtros>({ ...VACIOS });
  /** Lo que se está escribiendo en el buscador (se aplica tras 350 ms). */
  readonly texto = signal('');

  readonly items = signal<PeticionResumen[]>([]);
  readonly total = signal(0);
  readonly pagina = signal(0);
  readonly resumen = signal<PaginaPeticiones['resumen'] | null>(null);
  readonly cargando = signal(false);
  readonly cargandoMas = signal(false);
  readonly error = signal<string | null>(null);
  readonly exportando = signal(false);
  readonly reprocesando = signal(false);

  readonly catalogos = signal<CatalogosPeticion | null>(null);
  /** Mis cuentas de correo + las de correo que me compartieron. */
  readonly cuentas = signal<Cuenta[]>([]);
  readonly cuentasOk = signal(false);

  /** Cuenta compartida que se mira (fija el buzón); se lee de la URL. */
  readonly compartida = signal<string | null>(null);

  readonly hayMas = computed(() => this.items().length < this.total());
  readonly cuentaFiltrada = computed(() => this.compartida() ?? (this.f().cuenta || null));
  /** Filtros distintos del buzón. */
  readonly hayOtrosFiltros = computed(() => {
    const f = this.f();
    return !!(f.tipo || f.categoria || f.estado || f.semaforo || f.q.trim() || f.requiere);
  });
  readonly hayFiltros = computed(() => this.hayOtrosFiltros() || (!this.compartida() && !!this.f().cuenta));
  readonly cuentaEnLista = computed(() => !this.f().cuenta || this.cuentas().some(c => c.id === this.f().cuenta));

  /** El buzón elegido (o el compartido), si se conoce. */
  readonly cuentaElegida = computed(() => {
    const id = this.cuentaFiltrada();
    if (!id) return null;
    return this.cuentas().find(c => c.id === id) ?? (this.estado.cuentaCompartida()?.id === id ? this.estado.cuentaCompartida() : null);
  });

  /** Ningún buzón (o el elegido) radica peticiones: se explica en vez de mostrar una tabla vacía. */
  readonly sinBuzones = computed(() => {
    if (this.cuentaFiltrada()) return this.cuentaElegida()?.radicar_peticiones === false;
    return this.cuentasOk() && !this.cuentas().some(c => c.radicar_peticiones);
  });

  /** Conteo por semáforo para las tarjetas (ver `basePorSemaforo`). */
  readonly conteos = computed(() => {
    const r = this.resumen()?.por_semaforo ?? {};
    const base = this.f().semaforo ? this.basePorSemaforo()[this.firma()] : null;
    return (base ?? r) as Partial<Record<Semaforo, number>>;
  });

  /** Categorías agrupadas por área; primero el área del buzón elegido. */
  readonly gruposCategoria = computed(() => {
    const cats = this.catalogos()?.categorias ?? [];
    const cuenta = this.cuentas().find(c => c.id === this.cuentaFiltrada());
    const primero = cuenta?.proposito ?? null;
    const areas: (PropositoCuenta | null)[] = ['CARTERA', 'JURIDICO', 'GENERAL', null];
    if (primero) areas.sort((a, b) => (a === primero ? -1 : b === primero ? 1 : 0));
    return areas
      .map(area => ({
        area,
        texto: area ? PROPOSITOS[area].texto : 'Otras',
        // «Otras» recoge también un área que el front aún no conozca.
        items: cats.filter((c: CategoriaPeticion) => area ? c.area === area : !c.area || !(c.area in PROPOSITOS)),
      }))
      .filter(g => g.items.length > 0);
  });

  private buscarTimer: ReturnType<typeof setTimeout> | null = null;
  private iniciado = false;
  /** Para no pintar la respuesta de una consulta vieja si los filtros cambiaron mientras tanto. */
  private consulta = 0;
  /**
   * Conteos por semáforo de la última consulta SIN filtro de semáforo, por firma de los demás filtros:
   * así, al elegir «Vencidas», las otras tarjetas no caen a 0 aunque el servidor calcule el resumen ya filtrado.
   */
  private readonly basePorSemaforo = signal<Record<string, Partial<Record<Semaforo, number>>>>({});

  ngOnInit(): void {
    void this.cargarCuentas();
    void this.api.catalogosPeticion().then(c => this.catalogos.set(c)).catch(() => this.catalogos.set(null));

    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroy)).subscribe(qp => {
      const compartida = qp.get('usuario') ? null : qp.get('compartida');
      const nuevos = this.leerUrl(qp);
      const cambio = !this.iniciado || compartida !== this.compartida() || JSON.stringify(nuevos) !== JSON.stringify(this.f());
      this.iniciado = true;
      if (compartida !== this.compartida()) this.basePorSemaforo.set({});
      this.compartida.set(compartida);
      this.f.set(nuevos);
      if (!this.buscarTimer) this.texto.set(nuevos.q);
      if (cambio) void this.cargar(true);
    });
  }

  private leerUrl(qp: ParamMap): Filtros {
    const orden = qp.get('orden') === 'recibido' ? 'recibido' : 'vence';
    return {
      cuenta: qp.get('cuenta') ?? '',
      tipo: qp.get('tipo') ?? '',
      categoria: qp.get('categoria') ?? '',
      estado: qp.get('estado') ?? '',
      semaforo: qp.get('semaforo') ?? '',
      q: qp.get('q') ?? '',
      requiere: qp.get('requiere') === '1',
      orden,
    };
  }

  /** Cambia filtros escribiéndolos en la URL (sin llenar el historial); la suscripción recarga. */
  private aplicar(cambios: Partial<Filtros>): void {
    const f = { ...this.f(), ...cambios };
    void this.router.navigate([], {
      relativeTo: this.route,
      replaceUrl: true,
      queryParamsHandling: 'merge',
      queryParams: {
        cuenta: f.cuenta || null,
        tipo: f.tipo || null,
        categoria: f.categoria || null,
        estado: f.estado || null,
        semaforo: f.semaforo || null,
        q: f.q.trim() || null,
        requiere: f.requiere ? '1' : null,
        orden: f.orden === 'recibido' ? 'recibido' : null,
      },
    });
  }

  private filtrosApi(pagina: number): FiltrosPeticiones {
    const f = this.f();
    return {
      cuenta: this.cuentaFiltrada(),
      tipo: f.tipo || null,
      categoria: f.categoria || null,
      estado: f.estado || null,
      semaforo: f.semaforo || null,
      q: f.q.trim() || null,
      requiereRespuesta: f.requiere ? true : null,
      orden: f.orden,
      pagina,
      tamano: TAMANO,
    };
  }

  /** Firma de los filtros salvo el semáforo, la página y el orden (lo que no cambia los conteos por semáforo). */
  private firma(): string {
    const a = this.filtrosApi(0);
    return JSON.stringify([a.cuenta, a.tipo, a.categoria, a.estado, a.q, a.requiereRespuesta]);
  }

  async cargarCuentas(): Promise<void> {
    try {
      const [mias, compartidas] = await Promise.all([this.api.cuentas(), this.api.compartidas().catch(() => [] as Cuenta[])]);
      const vistas = new Set<string>();
      const lista = [...mias, ...compartidas].filter(c => c.canal === 'CORREO' && !vistas.has(c.id) && !!vistas.add(c.id));
      // Primero los buzones que radican peticiones.
      lista.sort((a, b) => Number(!!b.radicar_peticiones) - Number(!!a.radicar_peticiones));
      this.cuentas.set(lista);
      this.cuentasOk.set(true);
    } catch {
      this.cuentas.set([]);
      this.cuentasOk.set(false);
    }
  }

  async cargar(desdeCero: boolean): Promise<void> {
    // «Cargar más» mientras se recarga desde cero mezclaría páginas de filtros distintos.
    if (!desdeCero && (this.cargando() || this.cargandoMas())) return;
    const n = ++this.consulta;
    const pg = desdeCero ? 0 : this.pagina() + 1;
    (desdeCero ? this.cargando : this.cargandoMas).set(true);
    this.error.set(null);
    try {
      const r = await this.api.peticiones(this.filtrosApi(pg));
      if (n !== this.consulta) return;
      this.items.set(desdeCero ? r.items ?? [] : [...this.items(), ...(r.items ?? [])]);
      this.total.set(r.total ?? 0);
      this.pagina.set(pg);
      if (desdeCero) {
        this.resumen.set(r.resumen ?? null);
        const porSemaforo = r.resumen?.por_semaforo;
        if (!this.f().semaforo && porSemaforo) this.basePorSemaforo.update(b => ({ ...b, [this.firma()]: porSemaforo }));
      }
    } catch (e) {
      if (n !== this.consulta) return;
      if (desdeCero) { this.items.set([]); this.total.set(0); }
      this.error.set(mensajeError(e, 'No se pudieron cargar las peticiones.'));
    } finally {
      if (n === this.consulta) { this.cargando.set(false); this.cargandoMas.set(false); }
    }
  }

  // ───────── Filtros ─────────

  /** Clic en una tarjeta: filtra por ese semáforo; otra vez, lo quita. */
  tarjeta(s: Semaforo): void {
    this.aplicar({ semaforo: this.f().semaforo === s ? '' : s });
  }

  elegir(campo: 'cuenta' | 'tipo' | 'categoria' | 'estado' | 'semaforo', valor: string): void {
    this.aplicar({ [campo]: valor } as Partial<Filtros>);
  }

  ordenar(valor: string): void {
    this.aplicar({ orden: valor === 'recibido' ? 'recibido' : 'vence' });
  }

  requiere(v: boolean): void {
    this.aplicar({ requiere: v });
  }

  buscar(v: string): void {
    this.texto.set(v);
    if (this.buscarTimer) clearTimeout(this.buscarTimer);
    this.buscarTimer = setTimeout(() => {
      this.buscarTimer = null;
      this.aplicar({ q: this.texto() });
    }, 350);
  }

  limpiar(): void {
    if (this.buscarTimer) { clearTimeout(this.buscarTimer); this.buscarTimer = null; }
    this.texto.set('');
    this.aplicar({ ...VACIOS, orden: this.f().orden });
  }

  // ───────── Filas ─────────

  abrir(p: PeticionResumen, ev?: Event): void {
    // El radicado ya es un enlace: si el clic fue sobre un enlace, que lo maneje él.
    if (ev && (ev.target as HTMLElement | null)?.closest('a')) return;
    // Seleccionar texto de la fila (para copiar el radicado o la cédula) no la abre.
    if (ev && (window.getSelection?.()?.toString() ?? '').trim()) return;
    void this.router.navigate([p.id], { relativeTo: this.route, queryParamsHandling: 'preserve' });
  }

  etiquetaCuenta(c: Cuenta): string {
    const base = c.direccion || c.etiqueta || c.nombre_mostrado || 'Correo';
    const prop = c.proposito ? ` · ${this.textoProposito(c.proposito)}` : '';
    const comp = c.por_rol ? ' (admin)' : c.nivel ? ' (compartida)' : '';
    return base + prop + comp;
  }

  documentoEmpresa(p: PeticionResumen): string {
    return [p.peticionario_documento, p.empresa_origen].filter(Boolean).join(' · ');
  }

  respuesta(p: PeticionResumen): ChipRespuesta {
    if (p.respuesta_misma_cuenta === true) {
      return {
        texto: 'Mismo correo' + (p.respuesta_estado === 'DETECTADA' ? ' · por confirmar' : ''),
        tono: 'ok', icono: 'mark_email_read',
        ayuda: [p.respondida_desde ? `Desde ${p.respondida_desde}` : '', p.respondida_en ? fechaLarga(p.respondida_en) : '',
                p.respuesta_estado === 'DETECTADA' ? 'Detectada automáticamente: falta confirmarla' : ''].filter(Boolean).join(' · ') || null,
      };
    }
    if (p.respuesta_misma_cuenta === false) {
      return {
        texto: 'Otro correo', tono: 'aviso', icono: 'alternate_email',
        ayuda: [p.respondida_desde ? `Respondida desde ${p.respondida_desde}` : 'Respondida desde otro correo', p.respondida_en ? fechaLarga(p.respondida_en) : '']
          .filter(Boolean).join(' · '),
      };
    }
    if (p.reenviada_en) {
      const a = destinos(p.reenviada_a);
      return {
        texto: 'Reenviada al asesor', tono: 'violeta', icono: 'forward',
        ayuda: [a ? `A ${a}` : '', fechaLarga(p.reenviada_en)].filter(Boolean).join(' · '),
      };
    }
    if (p.requiere_respuesta === false) return { texto: 'No requiere respuesta', tono: 'neutro', icono: 'info', ayuda: null };
    return { texto: 'Sin respuesta', tono: 'neutro', icono: 'schedule', ayuda: null };
  }

  /** Semáforo de la fila (tolera un valor que el front aún no conozca). */
  sem(p: PeticionResumen): { texto: string; tono: string; icono: string } {
    return SEMAFOROS[p.semaforo] ?? SEMAFOROS.SIN_TERMINO;
  }

  est(p: PeticionResumen): { texto: string; tono: string; icono: string } {
    return ESTADOS_PETICION[p.estado as EstadoPeticion] ?? { texto: String(p.estado ?? '—'), tono: 'neutro', icono: 'help' };
  }

  /** Vencidas y Vencen hoy en rojo solo si hay alguna; las demás, con su color. */
  tonoTarjeta(s: Semaforo, n: number): string {
    if ((s === 'VENCIDA' || s === 'VENCE_HOY') && !n) return 'neutro';
    return SEMAFOROS[s]?.tono ?? 'neutro';
  }

  textoProposito(v: PropositoCuenta | string | null | undefined): string {
    return v ? PROPOSITOS[v as PropositoCuenta]?.texto ?? String(v) : '';
  }

  fuente(p: PeticionResumen): string {
    return FUENTES_FECHA[p.fuente_fecha] ?? 'Fecha tomada del correo original';
  }

  // ───────── Acciones ─────────

  async exportar(): Promise<void> {
    if (this.exportando()) return;
    this.exportando.set(true);
    try {
      const blob = await this.api.exportarPeticiones(this.filtrosApi(0));
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `peticiones-${hoyBogota()}.csv`;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) {
      this.snack.open(await errorDeBlob(e, 'No se pudo exportar el CSV.'), 'Cerrar', { duration: 5000 });
    } finally {
      this.exportando.set(false);
    }
  }

  async reprocesar(): Promise<void> {
    if (this.reprocesando() || !this.estado.puedeGestionar()) return;
    this.reprocesando.set(true);
    try {
      const r = await this.api.reprocesarPeticiones(this.cuentaFiltrada());
      const rad = r?.radicadas ?? 0;
      const vin = r?.vinculadas ?? 0;
      this.snack.open(`${rad} ${rad === 1 ? 'radicada' : 'radicadas'}, ${vin} ${vin === 1 ? 'vinculada' : 'vinculadas'}`, undefined, { duration: 4000 });
      this.basePorSemaforo.set({});
      await this.cargar(true);
    } catch (e) {
      this.snack.open(mensajeError(e, 'No se pudo radicar lo sincronizado.'), 'Cerrar', { duration: 5000 });
    } finally {
      this.reprocesando.set(false);
    }
  }
}

/** «AAAA-MM-DD» de hoy en Bogotá. */
function hoyBogota(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
}

/** `reenviada_a` puede venir como JSON de destinatarios (como en la bandeja) o como texto plano. */
function destinos(v: string | null | undefined): string {
  if (!v) return '';
  const s = v.trim();
  if (s.startsWith('[') || s.startsWith('{')) {
    try {
      const d = JSON.parse(s) as unknown;
      const lista = (Array.isArray(d) ? d : [d]) as ({ nombre?: string | null; direccion?: string | null } | string)[];
      return lista.map(x => typeof x === 'string' ? x : (x?.nombre || x?.direccion || '')).filter(Boolean).join(', ');
    } catch { /* texto plano */ }
  }
  return s;
}

/** Con `responseType: 'blob'` el cuerpo del error también es un Blob: se lee para mostrar el mensaje del servidor. */
async function errorDeBlob(e: unknown, porDefecto: string): Promise<string> {
  const err = e as { error?: unknown; status?: number };
  if (err?.error instanceof Blob) {
    try {
      const txt = await err.error.text();
      return mensajeError({ ...err, error: JSON.parse(txt) }, porDefecto);
    } catch { /* no era JSON */ }
    return mensajeError({ status: err.status }, porDefecto);
  }
  return mensajeError(e, porDefecto);
}
