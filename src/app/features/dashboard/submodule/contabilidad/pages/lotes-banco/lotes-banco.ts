import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subject, Subscription, firstValueFrom, forkJoin, of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { cifra, compacto, pesos, sumar } from '../../core/formato';
import {
  ESTADOS_COMUNES, EstadoComun, EstadoEntrega, LecturaRespuesta, LoteBanco, ORDEN_ESTADOS, ResultadoResolucion, ValidacionLote, codigoError, dia,
  estadoComun, listaHallazgos, momento, num, pideAceptarAdvertencias, si,
} from '../../core/bancos.models';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';
import { normalizar } from '../balance/exportar-excel';

interface Grupo { clave: string; nombre: string; icono: string; tono: string; estados: EstadoComun[]; ayuda: string }

const GRUPOS: Grupo[] = [
  { clave: 'EN_APROBACION', nombre: 'En aprobación', icono: 'how_to_reg', tono: 'warn', estados: ['EN_APROBACION'], ayuda: 'esperan aprobaciones' },
  { clave: 'APROBADO', nombre: 'Por entregar', icono: 'verified', tono: 'info', estados: ['APROBADO'], ayuda: 'aprobados, sin salir al banco' },
  { clave: 'EN_BANCO', nombre: 'En el banco', icono: 'outbox', tono: 'violeta', estados: ['ENTREGADO', 'EN_PROCESO'], ayuda: 'entregados, sin respuesta' },
  { clave: 'INCIERTO', nombre: 'Inciertos', icono: 'help', tono: 'peligro', estados: ['INCIERTO'], ayuda: 'consulte antes de cualquier cosa' },
  { clave: 'NO_RECIBIDO', nombre: 'No recibidos', icono: 'cancel_schedule_send', tono: 'warn', estados: ['NO_RECIBIDO'], ayuda: 'se pueden volver a entregar' },
  { clave: 'PAGADOS', nombre: 'Pagados', icono: 'task_alt', tono: 'ok', estados: ['PAGADO', 'PAGADO_PARCIAL'], ayuda: 'con respuesta del banco' },
  { clave: 'CERRADOS', nombre: 'Rechazados o anulados', icono: 'block', tono: '', estados: ['RECHAZADO', 'ANULADO'], ayuda: 'no se pagaron' },
];

const RESULTADOS: { codigo: ResultadoResolucion; titulo: string; ayuda: string }[] = [
  { codigo: 'NO_RECIBIDO', titulo: 'El banco NO recibió el lote (o no lo ejecutó)',
    ayuda: 'Queda como no recibido: se puede volver a entregar si sigue aprobado, o anular. Solo si el canal no ha reportado pagos.' },
  { codigo: 'RECIBIDO', titulo: 'El banco SÍ tiene el lote',
    ayuda: 'Queda en proceso en el banco; su respuesta se registra después. Solo para entregas inciertas.' },
  { codigo: 'NO_PAGADO', titulo: 'El canal dijo «pagado», pero el banco confirma que NO se pagó',
    ayuda: 'Cierra la diferencia entre el canal y los libros para esos pagos. Si sí se pagó, lo que falta es corregir el libro, no volver a pagar.' },
];

interface FormResolver { resultado: ResultadoResolucion | ''; constancia: string; motivo: string }

/**
 * Estado de los lotes frente al banco [TES · informe §6.4]: un mismo estado común para archivo y API, la validación previa,
 * la historia de la entrega y las acciones que el servidor permite en cada momento (entregar, consultar, aplicar la
 * respuesta, resolver una entrega incierta). Un conflicto o una discrepancia entre el canal y los libros se muestra en rojo.
 */
@Component({
  selector: 'app-fin-lotes-banco',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatIconModule, MatTooltipModule],
  templateUrl: './lotes-banco.html',
  styleUrls: ['../../styles/fin-comun.css', '../../styles/bancos-comun.css', './lotes-banco.css'],
})
export class LotesBanco {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private route = inject(ActivatedRoute);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private respuestaInput = viewChild<ElementRef<HTMLInputElement>>('respuestaInput');

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly compacto = compacto;
  readonly dia = dia;
  readonly momento = momento;
  readonly grupos = GRUPOS;
  readonly ordenEstados = ORDEN_ESTADOS;
  readonly estados = ESTADOS_COMUNES;
  readonly resultados = RESULTADOS;
  readonly info = estadoComun;
  readonly rutaPagos = '/dashboard/contabilidad/pagos-masivos';

  // ── Lista ──────────────────────────────────────────────────────────────────
  readonly lotes = signal<LoteBanco[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly filtro = signal('');
  /** El filtro que puso un KPI: un grupo de estados que no está en la lista. */
  readonly grupoFiltro = computed(() => (this.ordenEstados as string[]).includes(this.filtro()) ? [] : GRUPOS.filter(g => g.clave === this.filtro()));
  readonly texto = signal('');
  private peticion?: Subscription;
  private pedido: string | null = null;

  // ── Lote elegido ───────────────────────────────────────────────────────────
  readonly selId = signal<string | null>(null);
  readonly estado = signal<EstadoEntrega | null>(null);
  readonly validacion = signal<ValidacionLote | null>(null);
  readonly errorValidacion = signal<string | null>(null);
  readonly cargandoDetalle = signal(false);
  readonly errorDetalle = signal<string | null>(null);
  readonly trabajando = signal<string | null>(null);
  readonly resolver = signal<FormResolver | null>(null);
  readonly lectura = signal<LecturaRespuesta | null>(null);
  readonly errorLectura = signal<string | null>(null);
  readonly archivoLeido = signal<string | null>(null);
  private detalle$ = new Subject<string | null>();

  readonly lote = computed(() => this.lotes().find(l => l.id === this.selId()) ?? null);

  readonly conteo = computed(() => {
    const out = new Map<string, { n: number; total: number }>();
    for (const g of GRUPOS) {
      const ls = this.lotes().filter(l => g.estados.includes(l.estado_comun));
      out.set(g.clave, { n: ls.length, total: sumar(ls.map(l => l.total)) });
    }
    return out;
  });

  readonly visibles = computed(() => {
    const f = this.filtro(), q = normalizar(this.texto());
    const g = GRUPOS.find(x => x.clave === f);
    return this.lotes().filter(l => (!f || (g ? g.estados.includes(l.estado_comun) : l.estado_comun === f))
      && (!q || normalizar(`${l.numero} ${l.descripcion} ${l.banco_nombre ?? ''} ${l.cuenta_numero ?? ''} ${l.proveedor ?? ''}`).includes(q)));
  });

  readonly totalVisibles = computed(() => sumar(this.visibles().map(l => l.total)));

  /** Lote que paga a llaves Bre-B (la validación previa lo dice): no sale al banco, se envía desde Pagos masivos. */
  readonly esBreB = computed(() => this.validacion()?.canal === 'BRE_B' || this.lote()?.canal === 'BRE_B');

  /** Entregar: primera vez con el lote aprobado, o reintento cuando el banco confirmó que no lo recibió. */
  readonly puedeEntregar = computed(() => {
    const l = this.lote(), e = this.estado();
    if (!l || !e || this.esBreB()) return false;
    return (e.estado_lote === 'APROBADO' && !l.estado_entrega) || si(e.puede_reintentar);
  });

  /** Por archivo: el banco devuelve un archivo de respuesta que se puede leer para revisarlo. */
  readonly puedeLeerRespuesta = computed(() => {
    const e = this.estado();
    return !!e && !this.esBreB() && e.modo === 'ARCHIVO' && ['ENVIADO', 'PAGADO_PARCIAL'].includes(e.estado_lote);
  });

  readonly referenciasEnDiscrepancia = computed(() => new Set((this.estado()?.discrepancias ?? []).map(d => d.referencia)));

  readonly resumenRespuestas = computed(() => {
    const rs = this.estado()?.respuestas ?? [];
    return { pagadas: rs.filter(r => r.estado === 'PAGADA').length, rechazadas: rs.filter(r => r.estado === 'RECHAZADA').length, total: rs.length };
  });

  readonly resumenLectura = computed(() => {
    const l = this.lectura();
    if (!l) return null;
    const rs = l.registros;
    return { total: rs.length, coinciden: rs.filter(r => si(r.coincide)).length, valorDistinto: rs.filter(r => !!r.orden_id && !si(r.coincide)).length,
      sinOrden: num(l.sin_orden), valor: sumar(rs.map(r => num(r.valor))) };
  });

  readonly erroresLectura = computed(() => (this.lectura()?.errores ?? []).filter(h => h.nivel === 'ERROR'));
  readonly avisosLectura = computed(() => (this.lectura()?.errores ?? []).filter(h => h.nivel !== 'ERROR'));

  constructor() {
    this.detalle$.pipe(
      switchMap(id => {
        if (!id) return of(null);
        this.cargandoDetalle.set(true);
        return forkJoin({
          e: this.api.bancosLoteEstado(id),
          v: this.api.bancosLoteValidacion(id).pipe(map(v => ({ v, err: null as string | null })),
            catchError(err => of({ v: null as ValidacionLote | null, err: mensajeError(err, 'No se pudo hacer la validación previa') }))),
        }).pipe(
          map(r => ({ id, ...r, error: null as string | null })),
          catchError(err => of({ id, e: null as EstadoEntrega | null, v: { v: null as ValidacionLote | null, err: null as string | null }, error: mensajeError(err, 'No se pudo cargar el estado del lote') })),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(r => {
      this.cargandoDetalle.set(false);
      if (!r) { this.estado.set(null); this.validacion.set(null); return; }
      this.errorDetalle.set(r.error);
      this.estado.set(r.e ? normalizarEstado(r.e) : null);
      this.validacion.set(r.v.v ? normalizarValidacion(r.v.v) : null);
      this.errorValidacion.set(r.v.err);
    });

    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const id = q.get('lote');
      if (!id || id === this.selId()) return;
      if (this.lotes().some(l => l.id === id)) this.abrir(id, false);
      else this.pedido = id;
    });

    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        if (!empresa) return;
        this.selId.set(null);
        this.estado.set(null);
        this.cargar();
      });
    });

    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());
  }

  // ── Carga ──────────────────────────────────────────────────────────────────

  cargar(): void {
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.peticion = this.api.bancosLotes().subscribe({
      next: ls => {
        const lista = (ls ?? []).map(normalizarLote);
        this.lotes.set(lista);
        this.cargando.set(false);
        const pedido = this.pedido;
        this.pedido = null;
        if (pedido && lista.some(l => l.id === pedido)) this.abrir(pedido, false);
        else if (this.selId() && lista.some(l => l.id === this.selId())) this.detalle$.next(this.selId());
      },
      error: e => { this.error.set(mensajeError(e, 'No se pudieron cargar los lotes')); this.cargando.set(false); },
    });
  }

  abrir(id: string, actualizarUrl = true): void {
    if (id !== this.selId()) {
      this.lectura.set(null);
      this.errorLectura.set(null);
      this.archivoLeido.set(null);
      this.resolver.set(null);
    }
    this.selId.set(id);
    this.detalle$.next(id);
    if (actualizarUrl) void this.router.navigate([], { relativeTo: this.route, queryParams: { lote: id }, queryParamsHandling: 'merge', replaceUrl: true });
    setTimeout(() => this.host.nativeElement.querySelector('.lb-detalle')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 80);
  }

  teclaLote(ev: KeyboardEvent, id: string): void {
    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); this.abrir(id); }
  }

  filtrar(clave: string): void {
    this.filtro.set(this.filtro() === clave ? '' : clave);
  }

  private refrescar(): void {
    this.cargar();
    this.ctx.avisarCambios();
  }

  // ── Acciones ───────────────────────────────────────────────────────────────

  async entregar(): Promise<void> {
    const l = this.lote(), e = this.estado();
    if (!l || !e || !this.puedeEntregar() || this.trabajando()) return;
    this.trabajando.set('entregar');
    let v: ValidacionLote;
    try {
      v = normalizarValidacion(await firstValueFrom(this.api.bancosLoteValidacion(l.id)));
      this.validacion.set(v);
      this.errorValidacion.set(null);
    } catch (err) {
      this.trabajando.set(null);
      void Swal.fire({ icon: 'warning', title: 'No se pudo hacer la validación previa', text: mensajeError(err) });
      return;
    }
    this.trabajando.set(null);
    const api = e.modo === 'API';
    if (v.errores.length) {
      void Swal.fire({
        icon: 'error', title: 'El lote no se puede entregar',
        html: `<div style="text-align:left;font-size:13.5px">Corrija primero:${listaHallazgos(v.errores, escapar)}</div>`,
      });
      return;
    }
    const cuerpo = `<div style="text-align:left;font-size:14px;line-height:1.6">
      <div><b>${num(v.ordenes)}</b> pago(s) por <b>${pesos(num(v.total))}</b> desde ${escapar(l.banco_nombre ?? '')} ${escapar(l.cuenta_numero ?? '')}</div>
      <div style="margin-top:6px;font-size:12.5px;opacity:.85">${api
        ? `Se entrega por API (${escapar(e.proveedor ?? l.proveedor ?? 'el proveedor de la cuenta')}): el banco recibe la orden de pago. Si la respuesta no llega, el lote queda «incierto» y se consulta; nunca se reenvía a ciegas.`
        : 'Se genera el archivo con la plantilla de la cuenta: descárguelo en Pagos masivos y súbalo al portal del banco.'}</div>
      ${v.advertencias.length ? `<div style="margin-top:10px;color:#B45309"><b>${v.advertencias.length} advertencia(s)</b>${listaHallazgos(v.advertencias, escapar)}</div>` : ''}</div>`;
    const r = await Swal.fire({
      title: `${api ? 'Entregar al banco' : 'Generar el archivo'} · ${escapar(l.numero)}`, html: cuerpo, icon: v.advertencias.length ? 'warning' : 'question',
      ...(v.advertencias.length ? {
        input: 'checkbox' as const, inputValue: 0, inputPlaceholder: 'Revisé las advertencias y acepto entregar el lote así',
        inputValidator: (x: unknown) => (!x ? 'Para continuar debe aceptar las advertencias' : null),
      } : {}),
      showCancelButton: true, confirmButtonText: api ? 'Entregar' : 'Generar archivo', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.enviarEntrega(l.id, v.advertencias.length > 0);
  }

  private enviarEntrega(id: string, aceptar: boolean): void {
    this.trabajando.set('entregar');
    this.api.bancosLoteEntregar(id, null, aceptar).subscribe({
      next: res => {
        this.trabajando.set(null);
        if (res.entrega) this.estado.set(normalizarEstado(res.entrega));
        if (res.validacion) this.validacion.set(normalizarValidacion(res.validacion));
        const ent = res.entrega;
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 3000, showConfirmButton: false,
          title: `${res.numero}: ${ent ? estadoComun(ent.estado_comun).nombre.toLowerCase() : 'entregado'}${res.archivo_nombre ? ' · ' + res.archivo_nombre : ''}` });
        this.refrescar();
      },
      error: async err => {
        this.trabajando.set(null);
        if (pideAceptarAdvertencias(err) && !aceptar) {
          // La validación cambió entre la vista y el envío: se muestran y se pide aceptación explícita.
          const c = await Swal.fire({
            icon: 'warning', title: 'El lote tiene advertencias', text: mensajeError(err),
            input: 'checkbox', inputValue: 0, inputPlaceholder: 'Revisé las advertencias y acepto entregar el lote así',
            inputValidator: x => (!x ? 'Para continuar debe aceptar las advertencias' : null),
            showCancelButton: true, confirmButtonText: 'Entregar de todas formas', cancelButtonText: 'Cancelar',
          });
          if (c.isConfirmed) this.enviarEntrega(id, true);
          else this.detalle$.next(id);
          return;
        }
        void Swal.fire({ icon: 'warning', title: 'No se pudo entregar', text: mensajeError(err) });
        // El lote pudo cambiar de estado: la lista alimenta lo que se ofrece hacer con él.
        this.cargar();
        this.detalle$.next(id);
      },
    });
  }

  consultar(): void {
    const l = this.lote();
    if (!l || this.trabajando()) return;
    this.trabajando.set('consultar');
    this.api.bancosLoteConsultar(l.id).subscribe({
      next: e => {
        this.trabajando.set(null);
        const n = normalizarEstado(e);
        this.estado.set(n);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: n.conflicto ? 'warning' : 'success', timer: 2800, showConfirmButton: false,
          title: `Estado en el banco: ${estadoComun(n.estado_comun).nombre.toLowerCase()}` });
        this.cargar();
      },
      error: err => { this.trabajando.set(null); void Swal.fire({ icon: 'warning', title: 'No se pudo consultar', text: mensajeError(err) }); },
    });
  }

  async aplicarRespuesta(): Promise<void> {
    const l = this.lote(), e = this.estado();
    if (!l || !e || !si(e.puede_aplicar) || this.trabajando()) return;
    const rs = this.resumenRespuestas();
    const r = await Swal.fire({
      title: `Aplicar la respuesta del banco · ${escapar(l.numero)}`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.6">
        <div>El canal reporta <b>${rs.pagadas}</b> pagada(s) y <b>${rs.rechazadas}</b> rechazada(s).</div>
        <div style="margin-top:6px;font-size:12.5px;opacity:.85">Se registran en libros: lo pagado contabiliza un comprobante de egreso (CE) contra el banco.
        Los pagos en discrepancia con el libro no se aplican.</div></div>`,
      icon: 'question', showCancelButton: true, confirmButtonText: 'Aplicar y contabilizar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.trabajando.set('aplicar');
    this.api.bancosLoteAplicarRespuesta(l.id).subscribe({
      next: res => {
        this.trabajando.set(null);
        if (res.entrega) this.estado.set(normalizarEstado(res.entrega));
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2800, showConfirmButton: false, title: `${res.numero}: respuesta aplicada` });
        this.refrescar();
      },
      error: err => { this.trabajando.set(null); void Swal.fire({ icon: 'warning', title: 'No se pudo aplicar la respuesta', text: mensajeError(err) }); },
    });
  }

  abrirResolver(): void {
    const e = this.estado();
    if (!e || !si(e.puede_resolver)) return;
    this.resolver.set({ resultado: '', constancia: '', motivo: '' });
  }

  cambiarResolver(c: Partial<FormResolver>): void {
    this.resolver.update(f => (f ? { ...f, ...c } : f));
  }

  /** Qué resultados tienen sentido con el estado actual (el servidor vuelve a validar). */
  resultadoAplica(r: ResultadoResolucion): boolean {
    const e = this.estado();
    if (!e) return false;
    if (r === 'NO_RECIBIDO') return ['INCIERTO', 'ENTREGADO', 'EN_PROCESO'].includes(e.estado_comun);
    if (r === 'RECIBIDO') return e.estado_comun === 'INCIERTO';
    return e.discrepancias.some(d => d.canal === 'PAGADA');
  }

  enviarResolucion(): void {
    const l = this.lote(), f = this.resolver();
    if (!l || !f || !f.resultado || !f.constancia.trim() || !f.motivo.trim() || this.trabajando()) return;
    this.trabajando.set('resolver');
    this.api.bancosLoteResolverEntrega(l.id, f.resultado, f.constancia.trim(), f.motivo.trim()).subscribe({
      next: e => {
        this.trabajando.set(null);
        this.resolver.set(null);
        this.estado.set(normalizarEstado(e));
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2800, showConfirmButton: false, title: 'Entrega resuelta y auditada' });
        this.refrescar();
      },
      error: err => { this.trabajando.set(null); void Swal.fire({ icon: 'warning', title: 'No se pudo resolver la entrega', text: mensajeError(err) }); },
    });
  }

  // ── Leer la respuesta del banco (archivo) ──────────────────────────────────

  elegirRespuesta(): void {
    this.respuestaInput()?.nativeElement.click();
  }

  alElegirRespuesta(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0] ?? null;
    input.value = '';
    const l = this.lote();
    if (!f || !l) return;
    this.trabajando.set('leer');
    this.lectura.set(null);
    this.errorLectura.set(null);
    this.archivoLeido.set(f.name);
    this.api.bancosLoteLeerRespuesta(l.id, f).subscribe({
      next: r => {
        this.trabajando.set(null);
        this.lectura.set({ ...r, ok: si(r.ok), sin_orden: num(r.sin_orden), errores: r.errores ?? [], ordenes_no_mencionadas: r.ordenes_no_mencionadas ?? [],
          registros: (r.registros ?? []).map(x => ({ ...x, valor: x.valor === null || x.valor === undefined ? null : num(x.valor) })) });
      },
      error: err => {
        this.trabajando.set(null);
        this.errorLectura.set(codigoError(err) === 'PLANTILLA_PENDIENTE'
          ? `La plantilla del banco está pendiente de validar: todavía no se pueden leer sus respuestas. ${mensajeError(err, '')}`.trim()
          : mensajeError(err, 'No se pudo leer el archivo de respuesta'));
      },
    });
  }

  // ── Presentación ───────────────────────────────────────────────────────────

  textoOrigen(o: string): string {
    return ({ ENTREGA: 'Entrega', REINTENTO: 'Reintento', CONSULTA: 'Consulta', APLICACION: 'Respuesta aplicada', RESOLUCION: 'Resolución con el banco',
      ANULACION: 'Anulación', CONFLICTO: 'Conflicto', CANAL: 'Canal' } as Record<string, string>)[o] ?? o;
  }

  iconoOrigen(o: string): string {
    return ({ ENTREGA: 'outbox', REINTENTO: 'replay', CONSULTA: 'sync', APLICACION: 'receipt_long', RESOLUCION: 'gavel', ANULACION: 'block', CONFLICTO: 'report' } as Record<string, string>)[o] ?? 'history';
  }

  /** Cruce de una fila leída con el lote. */
  cruce(r: { orden_id: string | null; coincide: boolean | number }): { texto: string; chip: string } {
    if (!r.orden_id) return { texto: 'No es de este lote', chip: 'fin-chip fin-chip--danger' };
    return si(r.coincide) ? { texto: 'Coincide', chip: 'fin-chip fin-chip--ok' } : { texto: 'Valor distinto', chip: 'fin-chip fin-chip--danger' };
  }

  estadoRespuestaChip(e: string): string {
    return e === 'PAGADA' ? 'fin-chip fin-chip--ok' : e === 'RECHAZADA' ? 'fin-chip fin-chip--danger' : 'fin-chip fin-chip--warn';
  }
}

function normalizarLote(l: LoteBanco): LoteBanco {
  return { ...l, total: num(l.total), pagado: num(l.pagado), ordenes: num(l.ordenes), pagadas: num(l.pagadas), rechazadas: num(l.rechazadas),
    pendientes: num(l.pendientes), intentos: l.intentos === null || l.intentos === undefined ? null : num(l.intentos), modo: l.modo === 'API' ? 'API' : 'ARCHIVO' };
}

function normalizarEstado(e: EstadoEntrega): EstadoEntrega {
  return {
    ...e, total: num(e.total), pagado: num(e.pagado), pendientes: num(e.pendientes), modo: e.modo === 'API' ? 'API' : 'ARCHIVO',
    eventos: e.eventos ?? [], respuestas: (e.respuestas ?? []).map(r => ({ ...r, valor: r.valor === null || r.valor === undefined ? null : num(r.valor) })),
    discrepancias: e.discrepancias ?? [], conflicto: e.conflicto || null,
    puede_consultar: si(e.puede_consultar), puede_reintentar: si(e.puede_reintentar), puede_resolver: si(e.puede_resolver), puede_aplicar: si(e.puede_aplicar),
  };
}

function normalizarValidacion(v: ValidacionLote): ValidacionLote {
  return { ...v, ordenes: num(v.ordenes), total: num(v.total), puede_entregar: si(v.puede_entregar), errores: v.errores ?? [], advertencias: v.advertencias ?? [] };
}
