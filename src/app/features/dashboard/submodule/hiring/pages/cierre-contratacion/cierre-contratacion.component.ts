import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';

import { SharedModule } from '@/app/shared/shared.module';
import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { SedeScopeService } from '@/app/shared/services/sede-scope/sede-scope.service';
import { SedesSeleccionService } from '@/app/shared/services/sedes-seleccion/sedes-seleccion.service';
import { DocViewerService } from '@/app/shared/services/doc-viewer/doc-viewer.service';
import { environment } from '@/environments/environment';
import {
  CierreContratacionService, DiaCierre, DocCierre, PersonaCierre, RequisitosCierre, fechaCorta, fechaHora, isoLocal,
} from '../../service/cierre-contratacion/cierre-contratacion.service';
import { CierrePaqueteService } from '../../service/cierre-contratacion/cierre-paquete.service';
import { EstadoCandidatosService } from '../../service/estado-candidatos/estado-candidatos.service';
import { FilaContratado } from '../../service/estado-candidatos/estado-candidatos.util';

/** Qué falta: filtra la tabla a las personas a las que les falta ESO. */
type Requisito = 'examen' | 'identidad' | 'arl' | 'antecedentes' | 'firmas';
type FiltroEstado = 'todos' | 'faltan' | 'completos';

/** Cómo se pinta una celda de requisito: lo mismo para los cinco (25-nov-2026). */
interface CeldaRequisito {
  ok: boolean;
  /** Texto corto del chip: «Sí», «Falta», «Faltan 2», «Sin verificar». */
  texto: string;
  icono: string;
  tono: 'ok' | 'mal' | 'aviso';
  /** Detalle al pasar el puntero (qué falta o qué hay). */
  ayuda: string;
  /** Documentos que se pueden abrir (nombre → id); vacío = no hay PDF para ver. */
  docs: Array<{ nombre: string; id: number }>;
}

/** Fila de la tabla: la persona del cierre + datos del contrato que da «Estado de candidatos». */
type FilaCierre = PersonaCierre & {
  temporal: string | null;
  empresa_usuaria: string | null;
  usuario_contrata: string | null;
};

/** Estado del día que se pinta arriba (lo primero que se lee). */
type Fase = 'sin-oficina' | 'cargando' | 'error' | 'sin-contratos' | 'cerrado' | 'listo' | 'faltan' | 'referencia';

const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Cierre de contratación (pedido 2026-11-24): pantalla propia, separada del Reporte de Contratación.
 *
 * Antes el botón «Cerrar contratación» del Proceso de Contratación llevaba al Reporte de Contratación
 * (subir Excel del cruce, validar y enviar), donde el cierre era un panel más. Aquí está solo el cierre:
 * elegir oficina y día → ver quién está completo y a quién le falta qué → completar desde el Proceso →
 * cerrar y descargar el paquete. Mismas reglas y mismos endpoints de ms-hr que el panel de antes
 * (`/gestion_contratacion/cierre/...`): con faltantes solo cierran ADMIN o GERENCIA, con justificación.
 *
 * Enlazable: `?oficina=SUBA&fecha=2026-11-24` (lo usan el Reporte de Contratación y la auditoría).
 */
@Component({
  selector: 'app-cierre-contratacion',
  standalone: true,
  imports: [SharedModule, ...TABLA_ESTANDAR],
  templateUrl: './cierre-contratacion.component.html',
  styleUrl: './cierre-contratacion.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CierreContratacionComponent implements OnInit {
  private readonly api = inject(CierreContratacionService);
  private readonly paqueteSvc = inject(CierrePaqueteService);
  private readonly estadoApi = inject(EstadoCandidatosService);
  private readonly sedeScope = inject(SedeScopeService);
  private readonly sedesSeleccion = inject(SedesSeleccionService);
  private readonly docViewer = inject(DocViewerService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly fechaCorta = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly hoy = isoLocal(new Date());
  readonly ayer = (() => { const h = new Date(); return isoLocal(new Date(h.getFullYear(), h.getMonth(), h.getDate() - 1)); })();
  readonly hoyDate = new Date();

  /**
   * Solo ADMIN, GERENCIA o quien trabaja desde una sede transversal eligen oficina (24-nov-2026). El
   * resto cierra la oficina a la que está asignado; ms-hr aplica la misma regla (oficina ajena → 403).
   */
  readonly puedeElegirOficina = signal(this.sedeScope.sinLimite());

  // ---------------------------------------------------------------- estado

  readonly oficinas = signal<string[]>([]);
  readonly oficina = signal<string>('');
  readonly fecha = signal<string>(this.hoy);

  readonly requisitos = signal<RequisitosCierre | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly pendientes = signal<DiaCierre[]>([]);

  /** ADMIN o GERENCIA: cierran con faltantes (ms-hr `puede_forzar`; respuestas viejas: `es_admin`). */
  readonly esAdmin = signal(false);
  readonly minJustificacion = signal(20);
  readonly maxEvidencias = signal(5);
  readonly forzar = signal(false);
  readonly justificacion = signal('');
  readonly evidencias = signal<File[]>([]);

  readonly cerrando = signal(false);
  readonly armandoPaquete = signal(false);

  readonly filtroEstado = signal<FiltroEstado>('todos');
  readonly filtroRequisito = signal<Requisito | null>(null);

  private carga?: Subscription;
  private cargaExtras?: Subscription;

  /**
   * Temporal, empresa usuaria y quién contrató, por proceso: salen de «Estado de candidatos ›
   * Contratados» (misma población y regla de día que el cierre). Si falla, la tabla sigue sin ellos.
   */
  readonly extras = signal<Map<number, FilaContratado>>(new Map());

  // ---------------------------------------------------------------- derivados

  /** El día elegido como Date para el calendario. */
  readonly fechaDate = computed(() => {
    const [a, m, d] = this.fecha().split('-').map(Number);
    return new Date(a, m - 1, d);
  });

  /** Días sin cerrar de la oficina elegida: se marcan en rojo en el calendario. */
  private readonly diasPendientes = computed(() => {
    const o = CierreContratacionComponent.norm(this.oficina());
    return new Set(this.pendientes().filter((d) => CierreContratacionComponent.norm(d.oficina) === o).map((d) => d.fecha));
  });

  readonly claseDiaCalendario = (d: Date): string =>
    this.diasPendientes().has(isoLocal(d)) ? 'cc-cal-pendiente' : '';

  readonly personas = computed(() => this.requisitos()?.personas ?? []);
  readonly incompletas = computed(() => this.personas().filter((p) => !p.completa));

  /** Personas a las que les falta cada requisito (para los chips y su filtro). */
  readonly faltanPor = computed<Record<Requisito, number>>(() => {
    const ps = this.personas();
    return {
      examen: ps.filter((p) => !p.examen.ok).length,
      identidad: ps.filter((p) => !p.identidad.ok).length,
      arl: ps.filter((p) => !p.arl.ok).length,
      antecedentes: ps.filter((p) => CierreContratacionComponent.faltaAntecedente(p)).length,
      firmas: ps.filter((p) => CierreContratacionComponent.faltaFirma(p)).length,
    };
  });

  readonly requisitosChips = computed(() => {
    const f = this.faltanPor();
    const total = this.personas().length;
    const hayFirmas = this.personas().some((p) => p.firmas != null);
    const lista: Array<{ id: Requisito; texto: string; icono: string; faltan: number; total: number }> = [
      { id: 'examen', texto: 'Examen médico', icono: 'medical_services', faltan: f.examen, total },
      { id: 'identidad', texto: 'Documento de identidad', icono: 'badge', faltan: f.identidad, total },
      { id: 'arl', texto: 'ARL', icono: 'health_and_safety', faltan: f.arl, total },
    ];
    if (this.personas().some((p) => p.antecedentes != null)) {
      lista.push({ id: 'antecedentes', texto: 'Antecedentes', icono: 'policy', faltan: f.antecedentes, total });
    }
    if (hayFirmas) lista.push({ id: 'firmas', texto: 'Firmas', icono: 'draw', faltan: f.firmas, total });
    return lista;
  });

  readonly filasVisibles = computed(() => {
    const est = this.filtroEstado();
    const req = this.filtroRequisito();
    const ex = this.extras();
    return this.personasOrdenadas().map((p): FilaCierre => {
      const e = ex.get(p.proceso_id);
      return { ...p, temporal: e?.temporal ?? null, empresa_usuaria: e?.empresa_usuaria ?? null, usuario_contrata: e?.usuario_contrata ?? null };
    }).filter((p) => {
      if (est === 'faltan' && p.completa) return false;
      if (est === 'completos' && !p.completa) return false;
      if (req === 'firmas') return CierreContratacionComponent.faltaFirma(p);
      if (req === 'antecedentes') return CierreContratacionComponent.faltaAntecedente(p);
      if (req) return !(p[req] as DocCierre).ok;
      return true;
    });
  });

  /** Primero a quienes les falta algo (más faltantes arriba); luego por nombre. */
  readonly personasOrdenadas = computed(() =>
    [...this.personas()].sort((a, b) =>
      Number(a.completa) - Number(b.completa)
      || CierreContratacionComponent.cuantosFaltan(b) - CierreContratacionComponent.cuantosFaltan(a)
      || a.nombre.localeCompare(b.nombre, 'es')));

  readonly avance = computed(() => {
    const r = this.requisitos();
    if (!r || !r.total) return 0;
    return Math.round((r.completos / r.total) * 100);
  });

  readonly fase = computed<Fase>(() => {
    if (!this.oficina()) return 'sin-oficina';
    if (this.cargando() && !this.requisitos()) return 'cargando';
    if (this.error()) return 'error';
    const r = this.requisitos();
    if (!r) return 'cargando';
    if (r.total === 0) return 'sin-contratos';
    if (r.cierre) return 'cerrado';
    if (!r.exigible) return 'referencia';
    return r.con_faltantes > 0 ? 'faltan' : 'listo';
  });

  /** Por qué no se puede cerrar ahora, o null si se puede (mismas reglas que el Reporte). */
  readonly motivoBloqueo = computed<string | null>(() => {
    if (!this.oficina()) return 'Elige la oficina.';
    if (this.cargando()) return 'Verificando los documentos de los contratados…';
    if (this.error()) return 'No se pudieron verificar los documentos. Reintenta.';
    const r = this.requisitos();
    if (!r) return 'Verificando los documentos de los contratados…';
    if (r.total === 0) return 'No hay personas contratadas ese día en esta oficina.';
    if (!r.exigible || r.con_faltantes === 0) return null;
    if (this.esAdmin() && this.forzar()) {
      return this.justificacion().trim().length >= this.minJustificacion()
        ? null
        : `Escribe por qué no se pudo completar la documentación (mínimo ${this.minJustificacion()} caracteres).`;
    }
    return r.con_faltantes === 1
      ? 'A 1 persona le falta documentación. Complétala para poder cerrar.'
      : `A ${r.con_faltantes} personas les falta documentación. Complétala para poder cerrar.`;
  });

  readonly puedeForzar = computed(() => {
    const r = this.requisitos();
    return this.esAdmin() && !!r?.exigible && r.con_faltantes > 0;
  });

  // ---------------------------------------------------------------- tabla

  private static faltaAntecedente(p: PersonaCierre): boolean {
    return !!p.antecedentes && !p.antecedentes.ok;
  }

  private static faltaFirma(p: PersonaCierre): boolean {
    const f = p.firmas;
    return !!f && (!f.verificado || !f.ok);
  }

  private static cuantosFaltan(p: PersonaCierre): number {
    return p.faltantes?.length ?? 0;
  }

  private static docs(d: DocCierre, nombre: string): Array<{ nombre: string; id: number }> {
    return d.ok && d.documento_id ? [{ nombre, id: d.documento_id }] : [];
  }

  /** Estado de un requisito de la persona, igual para los cinco: chip corto + detalle + PDF(s). */
  static celda(p: PersonaCierre, req: Requisito): CeldaRequisito {
    const ok = (ayuda: string, docs: CeldaRequisito['docs'] = []): CeldaRequisito =>
      ({ ok: true, texto: 'Sí', icono: 'check_circle', tono: 'ok', ayuda, docs });
    const falta = (ayuda: string, n = 1): CeldaRequisito =>
      ({ ok: false, texto: n > 1 ? `Faltan ${n}` : 'Falta', icono: 'cancel', tono: 'mal', ayuda, docs: [] });
    switch (req) {
      case 'examen':
        return p.examen.ok ? ok('Examen médico cargado', this.docs(p.examen, 'Examen médico')) : falta('Falta el examen médico');
      case 'identidad':
        return p.identidad.ok ? ok('Documento de identidad cargado', this.docs(p.identidad, 'Documento de identidad'))
          : falta('Falta el documento de identidad');
      case 'arl':
        return p.arl.ok ? ok('ARL cargada', this.docs(p.arl, 'ARL')) : falta('Falta la ARL');
      case 'antecedentes': {
        const a = p.antecedentes;
        if (!a) return { ok: true, texto: '—', icono: 'remove', tono: 'ok', ayuda: 'No se revisan este día', docs: [] };
        const docs = Object.entries(a.documentos ?? {}).map(([nombre, id]) => ({ nombre, id }));
        return a.ok ? ok(`Los ${a.requeridos} antecedentes están`, docs)
          : { ...falta(`Falta: ${a.faltan.join(', ')}`, a.faltan.length), docs };
      }
      case 'firmas': {
        const f = p.firmas;
        if (!f) return { ok: true, texto: '—', icono: 'remove', tono: 'ok', ayuda: 'No se revisan este día', docs: [] };
        if (!f.verificado) {
          return { ok: false, texto: 'Sin verificar', icono: 'help', tono: 'aviso', docs: [],
            ayuda: 'No se pudo consultar qué debe firmar. Vuelve a verificar con el botón de recargar.' };
        }
        if (f.ok) return ok(f.requeridas ? `Firmó los ${f.requeridas} documentos` : 'No tiene nada que firmar');
        return falta(`Falta firmar: ${f.faltan.join(', ')}`, f.faltan.length);
      }
    }
  }

  /** Columna de un requisito: chip ✓/✗ corto; el detalle va en «Qué le falta». */
  private static colRequisito(id: Requisito, header: string): ColumnaTabla<FilaCierre> {
    return {
      id, header, align: 'center', ancho: '108px', interactiva: true, prioridad: 1,
      valor: (p) => CierreContratacionComponent.celda(p, id).texto,
      copiaTexto: (p) => {
        const c = CierreContratacionComponent.celda(p, id);
        return c.ok ? c.texto : c.ayuda;
      },
    };
  }

  readonly columnas: ColumnaTabla<FilaCierre>[] = [
    { id: 'estado', header: 'Estado', align: 'center', tarjeta: 'badge', ancho: '116px',
      valor: (p) => (p.completa ? 'Completo' : 'Le falta'),
      badge: (p) => ({ texto: p.completa ? 'Completo' : 'Le falta', tono: p.completa ? 'ok' : 'danger', icono: p.completa ? 'task_alt' : 'error' }) },
    { id: 'nombre', header: 'Persona', valor: (p) => p.nombre, tarjeta: 'titulo', minAncho: '190px', interactiva: true },
    { id: 'cedula', header: 'Documento', valor: (p) => p.cedula, tarjeta: 'subtitulo' },
    { id: 'codigo', header: 'Código', valor: (p) => p.codigo_contrato, prioridad: 2, tarjeta: 'meta' },
    { id: 'temporal', header: 'Temporal', valor: (p) => p.temporal, formato: (p) => p.temporal || '—', prioridad: 2, tarjeta: 'meta' },
    { id: 'empresa', header: 'Empresa usuaria', valor: (p) => p.empresa_usuaria, formato: (p) => p.empresa_usuaria || '—',
      prioridad: 3, minAncho: '150px', tarjeta: 'meta' },
    { id: 'contrato_por', header: 'Contrató', valor: (p) => p.usuario_contrata, formato: (p) => p.usuario_contrata || '—',
      prioridad: 3, minAncho: '130px', tarjeta: 'meta' },
    CierreContratacionComponent.colRequisito('examen', 'Examen'),
    CierreContratacionComponent.colRequisito('identidad', 'Identidad'),
    CierreContratacionComponent.colRequisito('arl', 'ARL'),
    CierreContratacionComponent.colRequisito('antecedentes', 'Antecedentes'),
    CierreContratacionComponent.colRequisito('firmas', 'Firmas'),
    { id: 'falta', header: 'Qué le falta', tarjeta: 'cuerpo', minAncho: '240px',
      valor: (p) => (p.faltantes ?? []).join(' · '), formato: (p) => (p.faltantes ?? []).join(' · ') || '—' },
  ];
  readonly idPersona = (p: FilaCierre) => p.proceso_id;
  readonly clasePersona = (p: FilaCierre) => (p.completa ? '' : 'te-fila--alerta');

  // ---------------------------------------------------------------- ciclo de vida

  ngOnInit(): void {
    this.sedesSeleccion.nombres()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((nombres) => {
        const ops = this.sedeScope.opciones(nombres);
        this.oficinas.set(ops);
        const fija = !this.puedeElegirOficina();
        if (!this.oficina() || (fija && !ops.some((o) => CierreContratacionComponent.norm(o) === CierreContratacionComponent.norm(this.oficina())))) {
          const activa = this.sedeScope.activa();
          const sugerida = ops.find((o) => CierreContratacionComponent.norm(o) === CierreContratacionComponent.norm(activa))
            ?? (ops.length === 1 ? ops[0] : '');
          if (sugerida) this.elegir(sugerida, this.fecha());
        }
      });

    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((qp) => {
      const f = qp.get('fecha');
      const o = qp.get('oficina');
      const fecha = f && RE_FECHA.test(f) && f <= this.hoy ? f : this.fecha();
      const oficina = o ?? this.oficina();
      if (fecha !== this.fecha() || oficina !== this.oficina() || !this.requisitos()) {
        this.fecha.set(fecha);
        this.oficina.set(oficina);
        this.cargar();
      }
    });

    this.cargarConfigYPendientes();
  }

  // ---------------------------------------------------------------- acciones

  private static norm(s: unknown): string {
    return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  /** Cambia oficina/día dejando el enlace en la URL (se puede compartir o recargar). */
  elegir(oficina: string, fecha: string): void {
    if (!RE_FECHA.test(fecha) || fecha > this.hoy) return;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { oficina: oficina || null, fecha: fecha === this.hoy ? null : fecha },
      replaceUrl: true,
    });
    // Si la URL no cambia (mismo valor), el queryParamMap no emite: se carga aquí.
    if (oficina === this.oficina() && fecha === this.fecha()) this.cargar();
  }

  elegirFecha(d: Date | null): void {
    if (!d) return;
    this.elegir(this.oficina(), isoLocal(d));
  }

  irAPendiente(d: DiaCierre): void {
    const op = this.oficinas().find((o) => CierreContratacionComponent.norm(o) === CierreContratacionComponent.norm(d.oficina)) ?? d.oficina;
    this.elegir(op, d.fecha);
  }

  ponerEstado(f: FiltroEstado): void {
    this.filtroEstado.set(f);
    if (f === 'completos') this.filtroRequisito.set(null);
  }

  ponerRequisito(r: Requisito): void {
    if (this.filtroRequisito() === r) {
      this.filtroRequisito.set(null);
      return;
    }
    this.filtroRequisito.set(r);
    this.filtroEstado.set('faltan');
  }

  quitarFiltros(): void {
    this.filtroEstado.set('todos');
    this.filtroRequisito.set(null);
  }

  cargar(): void {
    this.carga?.unsubscribe();
    this.forzar.set(false);
    this.error.set(null);
    const oficina = this.oficina(), fecha = this.fecha();
    if (!oficina || !fecha) {
      this.requisitos.set(null);
      this.cargando.set(false);
      return;
    }
    // Al cambiar de día/oficina se limpia lo anterior para no mostrar datos de otro día.
    const r0 = this.requisitos();
    if (r0 && (r0.fecha !== fecha || CierreContratacionComponent.norm(r0.oficina) !== CierreContratacionComponent.norm(oficina))) {
      this.requisitos.set(null);
      this.quitarFiltros();
    }
    this.cargando.set(true);
    this.cargarExtras(fecha, oficina);
    this.carga = this.api.requisitos(fecha, oficina).subscribe({
      next: (r) => {
        this.requisitos.set(r);
        this.esAdmin.set(!!(r.puede_forzar ?? r.es_admin));
        this.cargando.set(false);
      },
      error: (e) => {
        this.requisitos.set(null);
        this.error.set(CierreContratacionComponent.detalle(e) || 'Sin conexión con el servidor.');
        this.cargando.set(false);
      },
    });
  }

  /** Temporal, empresa usuaria y quién contrató (opcional: si falla, esas columnas quedan en «—»). */
  private cargarExtras(fecha: string, oficina: string): void {
    this.cargaExtras?.unsubscribe();
    this.extras.set(new Map());
    this.cargaExtras = this.estadoApi
      .contratados({ desde: fecha, hasta: fecha, oficina, q: '' }, { page: 0, size: 500 })
      .subscribe({
        next: (l) => this.extras.set(new Map((l?.filas ?? []).map((f) => [f.proceso_id, f]))),
        error: () => this.extras.set(new Map()),
      });
  }

  /** Configuración (corte, límites, ADMIN) y días anteriores con contratos y sin cierre. */
  private cargarConfigYPendientes(): void {
    this.api.config().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (cfg) => {
        this.esAdmin.set(!!(cfg.puede_forzar ?? cfg.es_admin));
        this.minJustificacion.set(cfg.min_justificacion || 20);
        this.maxEvidencias.set(cfg.max_evidencias || 5);
        const h = new Date();
        const hace30 = isoLocal(new Date(h.getFullYear(), h.getMonth(), h.getDate() - 30));
        const desde = cfg.exigir_desde > hace30 ? cfg.exigir_desde : hace30;
        if (desde > this.ayer) {
          this.pendientes.set([]);
          return;
        }
        this.api.auditoriaDias(desde, this.ayer).subscribe({
          next: (a) => this.pendientes.set(a.dias.filter((d) => d.estado === 'PENDIENTE')),
          error: () => this.pendientes.set([]),
        });
      },
      error: () => this.pendientes.set([]),
    });
  }

  readonly celda = (p: PersonaCierre, req: Requisito) => CierreContratacionComponent.celda(p, req);

  /** Clic en un chip de requisito: si falta → al Proceso; si hay un PDF → lo abre (varios: menú). */
  tocarCelda(p: PersonaCierre, req: Requisito): void {
    const c = this.celda(p, req);
    if (!c.ok) { this.abrirEnProceso(p); return; }
    if (c.docs.length === 1) void this.abrirDoc(c.docs[0].id);
  }

  async abrirDoc(id: number): Promise<void> {
    await this.docViewer.openInNewTab(`${environment.apiUrl}/api/v1/documents/${id}/download`);
  }

  abrirEnProceso(p: PersonaCierre): void {
    void this.router.navigate(['/dashboard/hiring/recruitment-pipeline'], { queryParams: { cedula: p.cedula } });
  }


  onEvidencias(evt: Event): void {
    const input = evt.target as HTMLInputElement;
    const nuevos = Array.from(input.files ?? []);
    input.value = '';
    const todos = [...this.evidencias(), ...nuevos];
    if (todos.length > this.maxEvidencias()) {
      void Swal.fire({ icon: 'warning', title: 'Demasiadas evidencias', text: `Máximo ${this.maxEvidencias()} archivos por cierre.` });
    }
    const grandes = todos.filter((f) => f.size > 10 * 1024 * 1024);
    if (grandes.length) {
      void Swal.fire({ icon: 'warning', title: 'Archivo muy grande', text: `Cada evidencia puede pesar máximo 10 MB: ${grandes.map((f) => f.name).join(', ')}` });
    }
    this.evidencias.set(todos.filter((f) => f.size <= 10 * 1024 * 1024).slice(0, this.maxEvidencias()));
  }

  quitarEvidencia(i: number): void {
    this.evidencias.update((l) => l.filter((_, j) => j !== i));
  }

  /** Cierra el día de la oficina y descarga el paquete (reporte + un ZIP por persona). */
  async cerrar(): Promise<void> {
    if (this.cerrando()) return;
    const oficina = this.oficina(), fecha = this.fecha();
    if (!oficina) return;

    // Se vuelve a verificar contra el servidor justo antes de cerrar.
    this.cerrando.set(true);
    let r0: RequisitosCierre;
    try {
      r0 = await firstValueFrom(this.api.requisitos(fecha, oficina));
      this.requisitos.set(r0);
      this.esAdmin.set(!!(r0.puede_forzar ?? r0.es_admin));
      this.error.set(null);
    } catch (e: any) {
      this.cerrando.set(false);
      this.error.set(CierreContratacionComponent.detalle(e) || 'Sin conexión con el servidor.');
      return;
    }
    this.cerrando.set(false);

    const motivo = this.motivoBloqueo();
    if (motivo) {
      const inc = this.incompletas();
      await Swal.fire({
        icon: 'warning',
        title: 'Todavía no se puede cerrar',
        html: esc(motivo) + (inc.length
          ? '<ul style="text-align:left; max-height:260px; overflow:auto;">' +
            inc.slice(0, 12).map((p) => `<li><b>${esc(p.nombre)}</b> (${esc(p.cedula)}): ${esc(p.faltantes.join(', '))}</li>`).join('') +
            (inc.length > 12 ? `<li>… y ${inc.length - 12} más</li>` : '') + '</ul>'
          : ''),
        confirmButtonText: 'Entendido',
      });
      if (inc.length) this.ponerEstado('faltan');
      return;
    }

    const forzar = this.puedeForzar() && this.forzar();
    const conf = await Swal.fire({
      icon: forzar ? 'warning' : 'question',
      title: `${r0.cierre ? 'Volver a cerrar' : 'Cerrar'} la contratación del ${fechaCorta(fecha)}`,
      html: `<b>${esc(oficina)}</b>: ${r0.total} persona(s) contratada(s)` +
        (forzar ? `, <b>${r0.con_faltantes} con faltantes</b> (cierre forzado por ADMIN o GERENCIA).` : ', todas completas.') +
        '<br><br>Al cerrar se descarga el paquete: el reporte de contratación y un ZIP por persona con sus documentos para la finca.',
      showCancelButton: true,
      confirmButtonText: 'Cerrar y descargar',
      cancelButtonText: 'Cancelar',
      reverseButtons: true,
    });
    if (!conf.isConfirmed) return;

    this.cerrando.set(true);
    try {
      const evidencias = await this.subirEvidencias(forzar);
      if (evidencias === null) return;
      const r = await firstValueFrom(this.api.cerrar({
        fecha, oficina, reporte_id: null, forzar,
        justificacion: forzar ? this.justificacion().trim() : null,
        evidencias,
      }));
      this.requisitos.set(r);
      this.forzar.set(false);
      this.justificacion.set('');
      this.evidencias.set([]);
      this.cargarConfigYPendientes();
      await this.descargarPaquete(r);
    } catch (e: any) {
      await Swal.fire({ icon: 'error', title: 'No se pudo cerrar la contratación', text: CierreContratacionComponent.detalle(e) || 'Sin detalle.' });
      if (e?.status === 409) this.cargar();
    } finally {
      this.cerrando.set(false);
    }
  }

  private async subirEvidencias(forzar: boolean): Promise<number[] | null> {
    if (!forzar || !this.evidencias().length) return [];
    Swal.fire({ title: 'Subiendo evidencias…', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
    try {
      const res = await firstValueFrom(this.api.subirEvidencias(this.evidencias(), this.oficina(), this.fecha()));
      Swal.close();
      const fallidas = (res?.evidencias ?? []).filter((x) => !x.documento_id);
      if (fallidas.length) {
        await Swal.fire({
          icon: 'error',
          title: 'No se pudieron subir las evidencias',
          html: fallidas.map((f) => `${esc(f.nombre)}: ${esc(f.error)}`).join('<br>'),
        });
        return null;
      }
      return (res?.evidencias ?? []).map((x) => Number(x.documento_id));
    } catch (e: any) {
      Swal.close();
      await Swal.fire({ icon: 'error', title: 'No se pudieron subir las evidencias', text: CierreContratacionComponent.detalle(e) || 'Sin detalle.' });
      return null;
    }
  }

  async descargarPaquete(r: RequisitosCierre | null = this.requisitos()): Promise<void> {
    if (!r || this.armandoPaquete() || !r.personas.length) return;
    this.armandoPaquete.set(true);
    Swal.fire({
      title: 'Armando el paquete del cierre',
      html: 'Generando el reporte de contratación…',
      allowOutsideClick: false,
      allowEscapeKey: false,
      didOpen: () => Swal.showLoading(),
    });
    try {
      const filas = await this.paqueteSvc.descargar(r.fecha, r.oficina, r.personas, (t) => {
        const c = Swal.getHtmlContainer();
        if (c) c.textContent = t;
      });
      Swal.close();
      const conProblema = filas.filter((f) => f.error || f.faltan.length);
      await Swal.fire({
        icon: conProblema.length ? 'warning' : 'success',
        title: 'Paquete descargado',
        html: `Reporte de contratación y ${filas.length} ZIP por persona (documentos sueltos y el PDF único SEVENET).` +
          (filas.some((f) => f.noUnidos?.length)
            ? '<br><br>Algunos archivos no se pudieron unir al PDF SEVENET (van solo sueltos): ' +
              esc(filas.filter((f) => f.noUnidos?.length).slice(0, 5)
                .map((f) => `${f.nombre || f.cedula}: ${f.noUnidos!.join(', ')}`).join(' · '))
            : '') +
          (conProblema.length
            ? '<br><br>No todo estaba en el expediente (detalle en RESUMEN.csv):<ul style="text-align:left; max-height:220px; overflow:auto;">' +
              conProblema.slice(0, 10).map((f) => `<li><b>${esc(f.nombre || f.cedula)}</b>: ` +
                esc(f.error ?? `faltan ${f.faltan.join(', ')}`) + '</li>').join('') +
              (conProblema.length > 10 ? `<li>… y ${conProblema.length - 10} más</li>` : '') + '</ul>'
            : ''),
      });
    } catch (e: any) {
      Swal.close();
      await Swal.fire({ icon: 'error', title: 'No se pudo armar el paquete', text: e?.message ?? 'Sin detalle.' });
    } finally {
      this.armandoPaquete.set(false);
    }
  }

  private static detalle(e: any): string {
    const d = e?.error?.detail ?? e?.error?.message ?? (typeof e?.error === 'string' ? e.error : null);
    return d ? String(d) : '';
  }
}

function esc(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
