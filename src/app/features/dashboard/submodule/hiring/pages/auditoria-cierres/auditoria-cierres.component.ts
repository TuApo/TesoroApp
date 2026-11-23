import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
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
  AuditoriaDias, AuditoriaPersonas, CierreContratacionService, DiaCierre, ESTADOS_CIERRE, EstadoDiaCierre,
  PersonaAuditoria, fechaCorta, fechaHora, isoLocal,
} from '../../service/cierre-contratacion/cierre-contratacion.service';
import { CierrePaqueteService } from '../../service/cierre-contratacion/cierre-paquete.service';

type Vista = 'dias' | 'personas';

/** Rangos de un clic sobre el día de hoy (hora del navegador = Bogotá). */
const RANGOS: Array<{ id: string; texto: string; calcular: (h: Date) => { desde: string; hasta: string } }> = [
  { id: 'hoy', texto: 'Hoy', calcular: (h) => ({ desde: isoLocal(h), hasta: isoLocal(h) }) },
  { id: 'ayer', texto: 'Ayer', calcular: (h) => { const a = isoLocal(new Date(h.getFullYear(), h.getMonth(), h.getDate() - 1)); return { desde: a, hasta: a }; } },
  { id: '7d', texto: 'Últimos 7 días', calcular: (h) => ({ desde: isoLocal(new Date(h.getFullYear(), h.getMonth(), h.getDate() - 6)), hasta: isoLocal(h) }) },
  { id: 'mes', texto: 'Este mes', calcular: (h) => ({ desde: isoLocal(new Date(h.getFullYear(), h.getMonth(), 1)), hasta: isoLocal(h) }) },
  { id: '30d', texto: 'Últimos 30 días', calcular: (h) => ({ desde: isoLocal(new Date(h.getFullYear(), h.getMonth(), h.getDate() - 29)), hasta: isoLocal(h) }) },
];

const ORDEN_ESTADOS: EstadoDiaCierre[] = ['PENDIENTE', 'ABIERTO', 'CERRADO_CON_FALTANTES', 'CERRADO', 'SIN_CONTRATOS', 'HISTORICO', 'NO_APLICA'];

/**
 * Auditoría del cierre diario de contratación (pedido 2026-11-18). Dos vistas sobre los mismos
 * filtros (rango, oficina):
 *  - «Auditoría de cierres» (/dashboard/hiring/auditoria-cierres): un renglón por día y oficina,
 *    si se cerró, quién, cuándo, con cuántos contratados y cuántos con faltantes.
 *  - «Cierres por persona» (/dashboard/hiring/cierres-por-persona): cada contratado del día y qué
 *    documento le faltó (examen médico, identidad, ARL), hoy y al momento del cierre.
 * Los datos salen de ms-hr y cada quien ve solo las oficinas de su alcance.
 */
@Component({
  selector: 'app-auditoria-cierres',
  standalone: true,
  imports: [SharedModule, RouterLink, ...TABLA_ESTANDAR],
  templateUrl: './auditoria-cierres.component.html',
  styleUrl: './auditoria-cierres.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AuditoriaCierresComponent implements OnInit {
  private readonly api = inject(CierreContratacionService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly sedeScope = inject(SedeScopeService);
  private readonly sedesSeleccion = inject(SedesSeleccionService);
  private readonly docViewer = inject(DocViewerService);
  private readonly paqueteSvc = inject(CierrePaqueteService);
  /** Día (fecha|oficina) cuyo paquete se está armando. */
  readonly armando = signal<string | null>(null);
  private carga?: Subscription;

  readonly fechaCorta = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly estados = ESTADOS_CIERRE;
  readonly rangos = RANGOS;

  readonly vista = signal<Vista>('dias');
  readonly desde = signal(RANGOS[2].calcular(new Date()).desde);
  readonly hasta = signal(RANGOS[2].calcular(new Date()).hasta);
  readonly oficina = signal('');
  readonly q = signal('');
  readonly soloFaltantes = signal(false);
  readonly oficinas = signal<string[]>([]);
  readonly hoy = isoLocal(new Date());

  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly dias = signal<AuditoriaDias | null>(null);
  readonly personas = signal<AuditoriaPersonas | null>(null);

  readonly rangoActivo = computed(() => {
    const d = this.desde(), h = this.hasta();
    return RANGOS.find((r) => { const x = r.calcular(new Date()); return x.desde === d && x.hasta === h; })?.id ?? '';
  });

  /** Chips del resumen por estado, en un orden útil (lo urgente primero). */
  readonly resumen = computed(() => {
    const p = this.dias()?.por_estado ?? {};
    return ORDEN_ESTADOS.filter((e) => (p[e] ?? 0) > 0).map((e) => ({ estado: e, n: p[e] ?? 0, ...ESTADOS_CIERRE[e] }));
  });

  readonly exigirDesde = computed(() => this.dias()?.exigir_desde ?? this.personas()?.exigir_desde ?? null);

  // ---------------------------------------------------------------- columnas

  private static docBadge(ok: boolean) {
    return { texto: ok ? 'Cargado' : 'Falta', tono: ok ? 'ok' : 'danger', icono: ok ? 'check_circle' : 'cancel' } as const;
  }

  readonly columnasDias: ColumnaTabla<DiaCierre>[] = [
    { id: 'fecha', header: 'Día', valor: (d) => d.fecha, formato: (d) => fechaCorta(d.fecha), tarjeta: 'titulo', ancho: '110px' },
    { id: 'oficina', header: 'Oficina', valor: (d) => d.oficina, tarjeta: 'subtitulo' },
    { id: 'estado', header: 'Estado', align: 'center', tarjeta: 'badge', valor: (d) => ESTADOS_CIERRE[d.estado]?.texto ?? d.estado,
      badge: (d) => ({ texto: ESTADOS_CIERRE[d.estado]?.texto ?? d.estado, tono: ESTADOS_CIERRE[d.estado]?.tono ?? 'neutro' }) },
    { id: 'contratados', header: 'Contratados', align: 'right', valor: (d) => d.contratados },
    { id: 'completos', header: 'Completos', align: 'right', valor: (d) => d.completos, prioridad: 2 },
    { id: 'con_faltantes', header: 'Con faltantes', align: 'right', valor: (d) => d.con_faltantes,
      clase: (d) => (d.con_faltantes > 0 && d.exigible ? 'ac-num-mal' : '') },
    { id: 'faltan', header: 'Faltan (examen · identidad · ARL)', valor: (d) => `${d.faltan.examen} · ${d.faltan.identidad} · ${d.faltan.arl}`, prioridad: 3 },
    { id: 'cerrado_por', header: 'Cerró', valor: (d) => d.cierre?.cerrado_por ?? '', formato: (d) => d.cierre?.cerrado_por ?? '—', prioridad: 2 },
    { id: 'cerrado_at', header: 'Cerrado el', valor: (d) => d.cierre?.cerrado_at ?? '', formato: (d) => (d.cierre ? fechaHora(d.cierre.cerrado_at) : '—'), prioridad: 2 },
    { id: 'justificacion', header: 'Justificación (forzado)', valor: (d) => d.cierre?.justificacion ?? '', formato: (d) => d.cierre?.justificacion || '—', prioridad: 3, minAncho: '200px' },
    { id: 'evidencias', header: 'Evidencias', align: 'center', valor: (d) => d.cierre?.evidencias?.length ?? 0, copiable: false, interactiva: true, prioridad: 3 },
    { id: 'paquete', header: 'Paquete', align: 'center', valor: (d) => (d.cierre ? 'Descargar' : ''), copiable: false, interactiva: true, prioridad: 2 },
    { id: 'reportes', header: 'Reporte enviado', valor: (d) => (d.reportes_enviados ? `Sí (${d.reportado_por.join(', ') || d.reportes_enviados})` : 'No'), prioridad: 3 },
  ];
  readonly idDia = (d: DiaCierre) => `${d.fecha}|${d.oficina}`;
  readonly claseDia = (d: DiaCierre) => (d.estado === 'PENDIENTE' ? 'ac-fila-pendiente' : '');

  readonly columnasPersonas: ColumnaTabla<PersonaAuditoria>[] = [
    { id: 'fecha', header: 'Día', valor: (p) => p.fecha, formato: (p) => fechaCorta(p.fecha), ancho: '110px' },
    { id: 'oficina', header: 'Oficina', valor: (p) => p.oficina, prioridad: 2 },
    { id: 'nombre', header: 'Persona', valor: (p) => p.nombre, tarjeta: 'titulo', minAncho: '180px', interactiva: true },
    { id: 'cedula', header: 'Documento', valor: (p) => p.cedula, tarjeta: 'subtitulo' },
    { id: 'codigo', header: 'Código', valor: (p) => p.codigo_contrato, prioridad: 3 },
    { id: 'examen', header: 'Examen médico', align: 'center', valor: (p) => (p.examen.ok ? 'Cargado' : 'Falta'), badge: (p) => AuditoriaCierresComponent.docBadge(p.examen.ok) },
    { id: 'identidad', header: 'Identidad', align: 'center', valor: (p) => (p.identidad.ok ? 'Cargado' : 'Falta'), badge: (p) => AuditoriaCierresComponent.docBadge(p.identidad.ok) },
    { id: 'arl', header: 'ARL', align: 'center', valor: (p) => (p.arl.ok ? 'Cargado' : 'Falta'), badge: (p) => AuditoriaCierresComponent.docBadge(p.arl.ok) },
    { id: 'faltantes', header: 'Le falta hoy', valor: (p) => p.faltantes.join(', '), formato: (p) => p.faltantes.join(', ') || '—', tarjeta: 'cuerpo' },
    { id: 'al_cierre', header: 'Le faltaba al cerrar', prioridad: 2,
      valor: (p) => (p.al_cierre ? p.al_cierre.faltantes || 'Nada' : ''),
      formato: (p) => (p.al_cierre ? p.al_cierre.faltantes || 'Nada' : 'Sin cierre') },
    { id: 'estado_dia', header: 'Cierre del día', align: 'center', valor: (p) => ESTADOS_CIERRE[p.estado_dia]?.texto ?? p.estado_dia,
      badge: (p) => ({ texto: ESTADOS_CIERRE[p.estado_dia]?.texto ?? p.estado_dia, tono: ESTADOS_CIERRE[p.estado_dia]?.tono ?? 'neutro' }) },
  ];
  readonly idPersona = (p: PersonaAuditoria) => `${p.fecha}|${p.proceso_id}`;

  // ---------------------------------------------------------------- ciclo de vida

  ngOnInit(): void {
    this.vista.set(this.route.snapshot.data?.['vista'] === 'personas' ? 'personas' : 'dias');
    this.sedesSeleccion.nombres()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((nombres) => this.oficinas.set(this.sedeScope.opciones(nombres)));
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((qp) => {
      const d = qp.get('desde'), h = qp.get('hasta');
      if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) this.desde.set(d);
      if (h && /^\d{4}-\d{2}-\d{2}$/.test(h)) this.hasta.set(h);
      this.oficina.set(qp.get('oficina') ?? this.oficina());
      this.q.set(qp.get('q') ?? this.q());
      if (qp.has('solo_faltantes')) this.soloFaltantes.set(qp.get('solo_faltantes') === 'true');
      this.consultar();
    });
  }

  // ---------------------------------------------------------------- acciones

  ponerRango(id: string): void {
    const r = RANGOS.find((x) => x.id === id);
    if (!r) return;
    const x = r.calcular(new Date());
    this.desde.set(x.desde);
    this.hasta.set(x.hasta);
    this.consultar();
  }

  ponerFecha(cual: 'desde' | 'hasta', valor: string): void {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return;
    (cual === 'desde' ? this.desde : this.hasta).set(valor);
    this.consultar();
  }

  consultar(): void {
    this.carga?.unsubscribe();
    this.error.set(null);
    if (this.desde() > this.hasta()) {
      this.error.set('La fecha «Desde» no puede ser posterior a «Hasta».');
      return;
    }
    this.cargando.set(true);
    const fin = () => this.cargando.set(false);
    const fallo = (e: any) => {
      this.error.set(e?.error?.detail || 'No se pudo consultar la auditoría de cierres.');
      fin();
    };
    if (this.vista() === 'dias') {
      this.carga = this.api.auditoriaDias(this.desde(), this.hasta(), this.oficina() || null).subscribe({
        next: (r) => { this.dias.set(r); fin(); },
        error: fallo,
      });
    } else {
      this.carga = this.api.auditoriaPersonas(this.desde(), this.hasta(), {
        oficina: this.oficina() || null, soloFaltantes: this.soloFaltantes(), q: this.q().trim() || null,
      }).subscribe({
        next: (r) => { this.personas.set(r); fin(); },
        error: fallo,
      });
    }
  }

  /** De un día de una oficina a sus personas. */
  verPersonasDelDia(d: DiaCierre): void {
    this.router.navigate(['/dashboard/hiring/cierres-por-persona'], {
      queryParams: { desde: d.fecha, hasta: d.fecha, oficina: d.oficina, solo_faltantes: d.con_faltantes > 0 ? 'true' : 'false' },
    });
  }

  /** Abre a la persona en el Proceso de Contratación para cargarle lo que falta. */
  abrirEnPipeline(p: PersonaAuditoria): void {
    this.router.navigate(['/dashboard/hiring/recruitment-pipeline'], { queryParams: { cedula: p.cedula } });
  }

  /**
   * Vuelve a descargar el paquete de un día cerrado (pedido 2026-11-23): el reporte de contratación
   * (Excel de Contratados) y un ZIP por persona con sus documentos para la finca, en el orden del
   * parametrizador. Las personas salen de los requisitos del día, como en el Reporte de contratación.
   */
  async descargarPaquete(d: DiaCierre): Promise<void> {
    if (!d.cierre || this.armando()) return;
    this.armando.set(this.idDia(d));
    Swal.fire({
      title: `Paquete del ${fechaCorta(d.fecha)} · ${d.oficina}`,
      html: 'Leyendo los contratados del día...',
      allowOutsideClick: false,
      allowEscapeKey: false,
      didOpen: () => Swal.showLoading(),
    });
    try {
      const r = await firstValueFrom(this.api.requisitos(d.fecha, d.oficina));
      const filas = await this.paqueteSvc.descargar(r.fecha, d.oficina, r.personas, (t) => {
        const c = Swal.getHtmlContainer();
        if (c) c.textContent = t;
      });
      Swal.close();
      const conProblema = filas.filter((f) => f.error || f.faltan.length).length;
      await Swal.fire({
        icon: conProblema ? 'warning' : 'success',
        title: 'Paquete descargado',
        text: `Reporte de contratación y ${filas.length} ZIP por persona.` +
          (conProblema ? ` A ${conProblema} persona(s) les falta algo en el expediente: mira RESUMEN.csv.` : ''),
      });
    } catch (e: any) {
      Swal.close();
      await Swal.fire({ icon: 'error', title: 'No se pudo armar el paquete', text: e?.error?.detail || e?.message || 'Sin detalle.' });
    } finally {
      this.armando.set(null);
    }
  }

  async abrirEvidencia(id: number): Promise<void> {
    await this.docViewer.openInNewTab(`${environment.apiUrl}/api/v1/documents/${id}/download`);
  }

  /** Mismos filtros en la otra vista. */
  readonly paramsOtraVista = computed(() => ({
    desde: this.desde(), hasta: this.hasta(), oficina: this.oficina() || null,
  }));
}
