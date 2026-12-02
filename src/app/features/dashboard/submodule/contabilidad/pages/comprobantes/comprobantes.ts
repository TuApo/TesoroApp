import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Observable, forkJoin, of } from 'rxjs';
import { catchError, debounceTime, map, switchMap, tap } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { AccionMasiva, ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { Comprobante } from '../../core/fincore.models';
import { cifra, fechaCorta, pesos, sumar } from '../../core/formato';
import { SelectorTercero } from '../../components/selector-tercero/selector-tercero';
import {
  ESTADOS_COMPROBANTE, ORIGENES, TipoComprobante, mensajeError, pedirReversa, textoEstado, textoOrigen, tonoEstado,
} from './comprobante-util';

/** Filtros de negocio que viajan al servidor. */
interface Consulta {
  empresa: string | null;
  desde: string;
  hasta: string;
  tipo: string;
  estado: string;
  origen: string;
  q: string;
  cuenta: string;
  tercero: string | null;
  pagina: number;
  porPagina: number;
  version: number;
}

interface Conteo { total: number; borradores: number; contabilizados: number; reversados: number }

type CampoFiltro = 'desde' | 'hasta' | 'tipo' | 'estado' | 'origen' | 'texto' | 'cuenta';

/**
 * Listado de comprobantes: filtros de negocio arriba (fechas, tipo, estado, origen, texto, cuenta,
 * tercero), chips-resumen que también filtran y la tabla estándar paginada por el servidor.
 * Clic en el número (o «Ver» / doble clic) abre la vista previa en el panel lateral.
 */
@Component({
  selector: 'app-fin-comprobantes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [...TABLA_ESTANDAR, MatIconModule, MatTooltipModule, SelectorTercero],
  templateUrl: './comprobantes.html',
  styleUrls: ['../../styles/fin-comun.css', './comprobantes.css'],
})
export class Comprobantes {
  private api = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);
  private panel = inject(PanelLateral);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  readonly estados = ESTADOS_COMPROBANTE;
  readonly origenes = ORIGENES;
  readonly pesos = pesos;
  readonly textoEstado = textoEstado;

  // ── Filtros ────────────────────────────────────────────────────────────────
  readonly desde = signal('');
  readonly hasta = signal('');
  readonly tipo = signal('');
  readonly estado = signal('');
  readonly origen = signal('');
  readonly texto = signal('');
  readonly cuenta = signal('');
  readonly tercero = signal<string | null>(null);
  readonly pagina = signal(0);
  readonly porPagina = signal(50);
  private readonly version = signal(0);
  /** Cambia al limpiar filtros para recrear el selector de tercero (su texto es interno). */
  readonly reinicio = signal(0);

  // ── Datos ──────────────────────────────────────────────────────────────────
  readonly filas = signal<Comprobante[]>([]);
  readonly total = signal(0);
  readonly conteo = signal<Conteo | null>(null);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly tipos = signal<TipoComprobante[]>([]);
  /** Id del comprobante sobre el que corre una acción de fila (deshabilita sus botones). */
  readonly ocupado = signal<string | null>(null);

  readonly filtrosActivos = computed(() =>
    [this.tipo(), this.estado(), this.origen(), this.texto().trim(), this.cuenta().trim(), this.tercero()].filter(Boolean).length);
  readonly sumaDebitos = computed(() => sumar(this.filas().filter(f => f.estado !== 'ANULADO').map(f => f.total_debito)));
  /** La suma es solo de la página visible cuando hay más registros que filas cargadas. */
  readonly sumaParcial = computed(() => this.total() > this.filas().length);

  private readonly consulta = computed<Consulta>(() => ({
    empresa: this.ctx.empresaId(),
    desde: this.desde(),
    hasta: this.hasta(),
    tipo: this.tipo(),
    estado: this.estado(),
    origen: this.origen(),
    q: this.texto().trim(),
    cuenta: this.cuenta().trim(),
    tercero: this.tercero(),
    pagina: this.pagina(),
    porPagina: this.porPagina(),
    version: this.version(),
  }));

  private claveConteo = '';
  private fechasDeUrl = false;

  readonly columnas: ColumnaTabla<Comprobante>[] = [
    { id: 'numero', header: 'Número', valor: c => c.numero ?? 'Borrador', tarjeta: 'titulo', ordenable: false, minAncho: '150px', interactiva: true },
    { id: 'fecha', header: 'Fecha', valor: c => c.fecha, formato: c => fechaCorta(c.fecha), ordenable: false, tarjeta: 'meta', ancho: '104px' },
    { id: 'tipo', header: 'Tipo', valor: c => c.tipo, ordenable: false, prioridad: 2, tarjeta: 'meta', ancho: '72px' },
    { id: 'descripcion', header: 'Descripción', valor: c => c.descripcion, ordenable: false, tarjeta: 'subtitulo', minAncho: '220px' },
    { id: 'origen', header: 'Origen', valor: c => textoOrigen(c.origen), ordenable: false, prioridad: 3, tarjeta: 'meta' },
    {
      id: 'estado', header: 'Estado', valor: c => textoEstado(c.estado), ordenable: false, align: 'center', tarjeta: 'badge',
      badge: c => ({ texto: textoEstado(c.estado), tono: tonoEstado(c.estado) }),
    },
    {
      id: 'total', header: 'Total', align: 'right', ordenable: false, tarjeta: 'cuerpo', minAncho: '120px',
      valor: c => Number(c.total_debito), formato: c => cifra(c.total_debito), copiaTexto: c => String(c.total_debito),
    },
    { id: 'lineas', header: 'Líneas', align: 'right', ordenable: false, prioridad: 3, valor: c => c.lineas_count, tarjeta: 'oculto' },
    { id: 'registro', header: 'Registró', ordenable: false, prioridad: 3, valor: c => c.creado_por ?? '', tarjeta: 'oculto' },
  ];

  readonly tamanos = [25, 50, 100, 200];
  readonly idFila = (c: Comprobante) => c.id;
  readonly claseFila = (c: Comprobante) => (c.estado === 'ANULADO' || c.estado === 'REVERSADO' ? 'te-fila--atenuada' : '');

  readonly accionesMasivas: AccionMasiva<Comprobante>[] = [
    {
      id: 'contabilizar', etiqueta: 'Contabilizar', icono: 'task_alt', tono: 'primario',
      aplicaA: c => c.estado === 'BORRADOR',
      confirmar: {
        icono: 'question',
        titulo: cs => `Contabilizar ${cs.length} borrador(es)`,
        texto: 'Cada borrador se valida, recibe su número consecutivo y queda sellado. Los que no cuadren, tengan errores o caigan '
          + 'en un período cerrado siguen como borrador y se informan al final.',
      },
      ejecutar: c => this.api.contabilizar(c.id),
      etiquetaFila: c => `${c.tipo} · ${c.descripcion}`,
      verbo: 'contabilizado(s)',
      alTerminar: () => this.recargar(),
    },
  ];

  constructor() {
    // Filtros iniciales desde la URL (enlaces desde Inicio, el buscador global…).
    const qp = this.route.snapshot.queryParamMap;
    this.estado.set(qp.get('estado') ?? '');
    this.tipo.set(qp.get('tipo') ?? '');
    this.origen.set(qp.get('origen') ?? '');
    this.texto.set(qp.get('q') ?? '');
    this.cuenta.set(qp.get('cuenta') ?? '');
    this.tercero.set(qp.get('tercero'));
    if (qp.get('desde') || qp.get('hasta')) {
      this.desde.set(qp.get('desde') ?? '');
      this.hasta.set(qp.get('hasta') ?? '');
      this.fechasDeUrl = true;
    }

    // El rango de fechas sigue al período del contexto (barra superior del módulo).
    effect(() => {
      const r = this.ctx.rangoPeriodo();
      untracked(() => {
        if (this.fechasDeUrl) { this.fechasDeUrl = false; return; }
        this.desde.set(r.desde);
        this.hasta.set(r.hasta);
        this.pagina.set(0);
      });
    });

    // Tipos de comprobante de la empresa (para el filtro).
    effect(() => {
      const empresa = this.ctx.empresaId();
      if (!empresa) return;
      untracked(() => this.api.tiposComprobante().subscribe({ next: t => this.tipos.set(t), error: () => this.tipos.set([]) }));
    });

    toObservable(this.consulta).pipe(
      debounceTime(250),
      tap(() => { this.cargando.set(true); this.error.set(null); }),
      switchMap(q => forkJoin({
        pagina: this.api.comprobantes(this.params(q, q.estado, q.porPagina, q.pagina * q.porPagina)),
        conteo: this.contar(q),
      }).pipe(catchError(e => { this.error.set(mensajeError(e, 'No se pudieron cargar los comprobantes')); return of(null); }))),
      takeUntilDestroyed(),
    ).subscribe(r => {
      this.cargando.set(false);
      if (!r) { this.filas.set([]); this.total.set(0); return; }
      this.filas.set(r.pagina.filas);
      this.total.set(r.pagina.total);
      this.conteo.set(r.conteo);
    });
  }

  private params(q: Consulta, estado: string, limite: number, offset: number): Record<string, string | number | null> {
    return {
      desde: q.desde || null, hasta: q.hasta || null, tipo: q.tipo || null, estado: estado || null, origen: q.origen || null,
      q: q.q || null, cuenta: q.cuenta || null, tercero: q.tercero, limite, offset,
    };
  }

  /**
   * Conteos por estado con los mismos filtros (sin el de estado). El servidor no trae un resumen
   * agregado, así que se piden 4 conteos con limite=1; solo se repiten si cambian los filtros.
   */
  private contar(q: Consulta): Observable<Conteo | null> {
    const clave = JSON.stringify({ ...q, estado: '', pagina: 0, porPagina: 0 });
    const actual = this.conteo();
    if (clave === this.claveConteo && actual) return of(actual);
    const n = (estado: string) => this.api.comprobantes(this.params(q, estado, 1, 0)).pipe(map(r => r.total));
    return forkJoin({ total: n(''), borradores: n('BORRADOR'), contabilizados: n('CONTABILIZADO'), reversados: n('REVERSADO') }).pipe(
      tap(() => (this.claveConteo = clave)),
      catchError(() => of(null)),
    );
  }

  // ── Filtros ────────────────────────────────────────────────────────────────
  poner(campo: CampoFiltro, valor: string): void {
    this[campo].set(valor);
    this.pagina.set(0);
  }

  ponerTercero(id: string | null): void {
    this.tercero.set(id);
    this.pagina.set(0);
  }

  alternarEstado(e: string): void {
    this.poner('estado', this.estado() === e ? '' : e);
  }

  limpiar(): void {
    const r = this.ctx.rangoPeriodo();
    this.desde.set(r.desde);
    this.hasta.set(r.hasta);
    this.tipo.set('');
    this.estado.set('');
    this.origen.set('');
    this.texto.set('');
    this.cuenta.set('');
    this.tercero.set(null);
    this.reinicio.update(v => v + 1);
    this.pagina.set(0);
  }

  /** Amplía el rango a todo el año del contexto. */
  todoElAnio(): void {
    const a = this.ctx.anio();
    this.desde.set(`${a}-01-01`);
    this.hasta.set(`${a}-12-31`);
    this.pagina.set(0);
  }

  paginar(e: { pagina: number; porPagina: number }): void {
    this.porPagina.set(e.porPagina);
    this.pagina.set(e.pagina);
  }

  recargar(): void {
    this.claveConteo = '';
    this.version.update(v => v + 1);
  }

  // ── Acciones por fila ──────────────────────────────────────────────────────
  ver(c: Comprobante): void {
    this.panel.abrir({ tipo: 'comprobante', id: c.id, titulo: c.numero ?? 'Borrador' });
  }

  verLinaje(c: Comprobante): void {
    this.panel.abrir({ tipo: 'linaje', id: c.id, titulo: 'Linaje ' + (c.numero ?? 'borrador') });
  }

  abrirPagina(c: Comprobante): void {
    this.router.navigate(['/dashboard/contabilidad/comprobantes', c.id]);
  }

  editar(c: Comprobante): void {
    this.router.navigate(['/dashboard/contabilidad/comprobantes', c.id, 'editar']);
  }

  nuevo(): void {
    this.router.navigate(['/dashboard/contabilidad/comprobantes/nuevo']);
  }

  contabilizar(c: Comprobante): void {
    this.ocupado.set(c.id);
    this.api.contabilizar(c.id).subscribe({
      next: r => {
        this.ocupado.set(null);
        this.recargar();
        void Swal.fire({ icon: 'success', title: `Contabilizado ${r.numero ?? ''}`, timer: 1800, showConfirmButton: false });
      },
      error: e => {
        this.ocupado.set(null);
        void Swal.fire({ icon: 'error', title: 'No se pudo contabilizar', text: mensajeError(e) });
      },
    });
  }

  async reversar(c: Comprobante): Promise<void> {
    const datos = await pedirReversa(c);
    if (!datos) return;
    this.ocupado.set(c.id);
    this.api.reversar(c.id, datos.motivo, datos.fecha).subscribe({
      next: r => {
        this.ocupado.set(null);
        this.recargar();
        this.panel.abrir({ tipo: 'comprobante', id: r.id, titulo: r.numero ?? 'Reversión' });
      },
      error: e => {
        this.ocupado.set(null);
        void Swal.fire({ icon: 'error', title: 'No se pudo reversar', text: mensajeError(e) });
      },
    });
  }
}
