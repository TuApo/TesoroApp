import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import Swal from 'sweetalert2';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { CierreApi, Fila, MOTIVO_SOLO_LECTURA, errorConCodigo, soloLecturaEmpresa } from '../../core/cierre-api.service';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { cifra, fechaCorta, hoyIso, leerMonto, pesos } from '../../core/formato';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';
import { SelectorTercero } from '../../components/selector-tercero/selector-tercero';

interface LineaForm { cuenta: string; tercero_id: string | null; cc: string; descripcion: string; debito: string; credito: string }
interface FormRecurrente {
  plantilla_id: string | null; codigo: string; nombre: string; tipo: string; dia_mes: string; descripcion: string; vigente_desde: string; vigente_hasta: string;
  con_reversa: boolean; reversa_dias: string; reversa_motivo: string; lineas: LineaForm[];
}

const lineaVacia = (): LineaForm => ({ cuenta: '', tercero_id: null, cc: '', descripcion: '', debito: '', credito: '' });

const CHIP_ESTADO: Record<string, string> = { VIGENTE: 'fin-chip--ok', PENDIENTE: 'fin-chip--warn', RECHAZADA: 'fin-chip--danger', REEMPLAZADA: 'fin-chip--info' };

/**
 * Comprobantes recurrentes [CON-04]: plantillas versionadas con doble firma (quien crea no aprueba), bandeja de lo que el
 * trabajo diario no pudo contabilizar con reintento, y reversas programadas en bandeja. La ruta es `recurrentes` y no
 * `comprobantes/recurrentes`, que la capturaría `comprobantes/:id`.
 */
@Component({
  selector: 'app-fin-recurrentes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, RouterLink, SelectorCuenta, SelectorTercero, ...TABLA_ESTANDAR],
  templateUrl: './recurrentes.html',
  styleUrls: ['../../styles/fin-comun.css', '../estado-comun.css'],
})
export class Recurrentes {
  private api = inject(CierreApi);
  private fincore = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);

  readonly soloLectura = soloLecturaEmpresa();
  readonly motivoSoloLectura = MOTIVO_SOLO_LECTURA;
  readonly pesos = pesos;
  readonly fecha = fechaCorta;

  readonly pestana = signal<'plantillas' | 'bandeja'>('plantillas');
  readonly versiones = signal<Fila[]>([]);
  readonly bandeja = signal<Fila[]>([]);
  readonly tipos = signal<{ codigo: string; nombre: string }[]>([]);
  readonly cargando = signal(false);
  readonly ocupado = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly errorForm = signal<string | null>(null);
  readonly form = signal<FormRecurrente | null>(null);

  /** La versión más alta de cada plantilla: desde ahí se saca la siguiente. */
  private readonly ultimas = computed(() => {
    const m = new Map<string, number>();
    for (const v of this.versiones()) m.set(v['id'], Math.max(m.get(v['id']) ?? 0, Number(v['version'])));
    return m;
  });

  readonly columnas: ColumnaTabla<Fila>[] = [
    { id: 'codigo', header: 'Código', valor: v => v['codigo'] },
    { id: 'nombre', header: 'Nombre', valor: v => v['nombre'] },
    { id: 'version', header: 'Versión', valor: v => Number(v['version']), align: 'center' },
    { id: 'estado', header: 'Estado', valor: v => v['estado'], interactiva: true },
    { id: 'tipo', header: 'Tipo', valor: v => v['tipo'] },
    { id: 'dia', header: 'Día del mes', valor: v => Number(v['dia_mes']), align: 'center' },
    { id: 'vigencia', header: 'Vigencia', valor: v => `${fechaCorta(v['vigente_desde'])} a ${v['vigente_hasta'] ? fechaCorta(v['vigente_hasta']) : 'sin fin'}` },
    { id: 'creo', header: 'Creó', valor: v => v['creado_por_ref'] ?? '' },
    { id: 'firma1', header: 'Primera firma', valor: v => v['aprobador1_ref'] ?? '' },
    { id: 'firma2', header: 'Segunda firma', valor: v => v['aprobador2_ref'] ?? '' },
    { id: 'acciones', header: '', valor: () => '', interactiva: true, ordenable: false, filtrable: false, copiable: false },
  ];
  readonly idVersion = (v: Fila) => v['version_id'];

  readonly chip = (e: string) => CHIP_ESTADO[e] ?? 'fin-chip--info';
  esUltima(v: Fila): boolean { return Number(v['version']) === this.ultimas().get(v['id']); }

  readonly sumas = computed(() => {
    const ls = this.form()?.lineas ?? [];
    return { debito: ls.reduce((s, l) => s + (leerMonto(l.debito) ?? 0), 0), credito: ls.reduce((s, l) => s + (leerMonto(l.credito) ?? 0), 0) };
  });
  readonly cuadra = computed(() => this.sumas().debito > 0 && Math.abs(this.sumas().debito - this.sumas().credito) < 0.005);
  readonly cifra = cifra;

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        this.form.set(null);
        if (empresa) { this.cargar(); this.cargarTipos(); }
      });
    });
  }

  cargar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.recurrentes().subscribe({
      next: r => { this.versiones.set(r); this.cargando.set(false); },
      error: e => { this.error.set(errorConCodigo(e, 'No se pudieron leer las plantillas')); this.cargando.set(false); },
    });
    this.cargarBandeja();
  }

  private cargarBandeja(): void {
    this.api.bandejaRecurrentes().subscribe({
      next: r => this.bandeja.set(r),
      error: e => this.error.set(errorConCodigo(e, 'No se pudo leer la bandeja')),
    });
  }

  private cargarTipos(): void {
    // Un recurrente nunca es de clase CIERRE: el servidor lo rechaza porque iría al período 13.
    this.fincore.tiposComprobante().subscribe({ next: t => this.tipos.set(t.filter(x => x.activo && x.clase !== 'CIERRE')), error: () => this.tipos.set([]) });
  }

  // ── Formulario ──
  nueva(): void {
    this.errorForm.set(null);
    this.form.set({ plantilla_id: null, codigo: '', nombre: '', tipo: this.tipos()[0]?.codigo ?? '', dia_mes: '1', descripcion: '', vigente_desde: hoyIso(), vigente_hasta: '',
      con_reversa: false, reversa_dias: '', reversa_motivo: '', lineas: [lineaVacia(), lineaVacia()] });
  }

  nuevaVersion(v: Fila): void {
    this.errorForm.set(null);
    const definicion = v['definicion'] as Fila | null | undefined;
    const reversa = v['reversa'] as Fila | null | undefined;
    const previas = ((definicion?.['lineas'] ?? []) as Fila[]).map(l => this.lineaDe(l));
    this.form.set({ plantilla_id: v['id'], codigo: v['codigo'], nombre: v['nombre'], tipo: v['tipo'], dia_mes: String(v['dia_mes']), descripcion: definicion?.['descripcion'] ?? '', vigente_desde: hoyIso(), vigente_hasta: '',
      con_reversa: !!reversa, reversa_dias: reversa?.['dias'] != null ? String(reversa['dias']) : '', reversa_motivo: reversa?.['motivo'] ?? '',
      lineas: previas.length >= 2 ? previas : [lineaVacia(), lineaVacia()] });
  }

  /** La definición guarda cada línea tal como se envió al crear la versión. */
  private lineaDe(l: Fila): LineaForm {
    const monto = (x: unknown) => (x === null || x === undefined || Number(x) === 0 ? '' : String(x));
    return { cuenta: l['cuenta'] ?? '', tercero_id: l['tercero_id'] ?? l['terceroId'] ?? null, cc: l['cc'] ?? '', descripcion: l['descripcion'] ?? '', debito: monto(l['debito']), credito: monto(l['credito']) };
  }

  cambiar(c: Partial<FormRecurrente>): void { this.form.update(f => (f ? { ...f, ...c } : f)); }
  cambiarLinea(i: number, c: Partial<LineaForm>): void { this.form.update(f => (f ? { ...f, lineas: f.lineas.map((l, j) => (j === i ? { ...l, ...c } : l)) } : f)); }
  agregarLinea(): void { this.form.update(f => (f ? { ...f, lineas: [...f.lineas, lineaVacia()] } : f)); }
  quitarLinea(i: number): void { this.form.update(f => (f && f.lineas.length > 2 ? { ...f, lineas: f.lineas.filter((_, j) => j !== i) } : f)); }

  guardar(): void {
    const f = this.form();
    if (!f || this.ocupado()) return;
    const cuerpo: Fila = {
      codigo: f.codigo.trim(), nombre: f.nombre.trim(), tipo: f.tipo, dia_mes: Number(f.dia_mes), descripcion: f.descripcion.trim(),
      vigente_desde: f.vigente_desde, vigente_hasta: f.vigente_hasta || null,
      reversa_dias: f.con_reversa && f.reversa_dias ? Number(f.reversa_dias) : null, reversa_motivo: f.con_reversa ? f.reversa_motivo.trim() || null : null,
      lineas: f.lineas.filter(l => l.cuenta).map(l => ({ cuenta: l.cuenta, tercero_id: l.tercero_id, cc: l.cc.trim() || null, descripcion: l.descripcion.trim() || null,
        debito: leerMonto(l.debito) ?? 0, credito: leerMonto(l.credito) ?? 0 })),
    };
    this.ocupado.set('guardar');
    this.errorForm.set(null);
    (f.plantilla_id ? this.api.nuevaVersionRecurrente(f.plantilla_id, cuerpo) : this.api.crearRecurrente(cuerpo)).subscribe({
      next: r => { this.ocupado.set(null); this.form.set(null); this.cargar(); this.avisar(`Versión ${r['version']} creada: falta la firma de dos personas distintas a quien la creó`); },
      error: e => { this.ocupado.set(null); this.errorForm.set(errorConCodigo(e, 'No se pudo guardar la plantilla')); },
    });
  }

  // ── Firmas ──
  async aprobar(v: Fila): Promise<void> {
    if (this.ocupado()) return;
    const r = await Swal.fire({ icon: 'question', titleText: `Firmar ${v['codigo']} v${v['version']}`, text: v['aprobador1_ref'] ? 'Con esta segunda firma la versión queda vigente.' : 'Es la primera de dos firmas.',
      showCancelButton: true, confirmButtonText: 'Firmar', cancelButtonText: 'Cancelar' });
    if (!r.isConfirmed) return;
    this.ejecutar(`firma-${v['version_id']}`, this.api.aprobarRecurrente(v['version_id']), 'Firma registrada', 'No se pudo firmar');
  }

  async rechazar(v: Fila): Promise<void> {
    if (this.ocupado()) return;
    const r = await Swal.fire({ icon: 'warning', titleText: `Rechazar ${v['codigo']} v${v['version']}`, input: 'text', inputLabel: 'Motivo (queda en la bitácora)',
      inputValidator: x => (!x?.trim() ? 'Escriba el motivo' : null), showCancelButton: true, confirmButtonText: 'Rechazar', cancelButtonText: 'Cancelar' });
    if (!r.isConfirmed) return;
    this.ejecutar(`rechazo-${v['version_id']}`, this.api.rechazarRecurrente(v['version_id'], String(r.value).trim()), 'Versión rechazada', 'No se pudo rechazar');
  }

  // ── Bandeja ──
  reintentar(b: Fila): void {
    if (this.ocupado()) return;
    this.ocupado.set(`bandeja-${b['id']}`);
    this.api.reintentarBandeja(b['id']).subscribe({
      next: r => {
        this.ocupado.set(null);
        this.cargar();
        // Reintentar también puede volver a la bandeja: un período que siga cerrado no es un error de la petición.
        if (r['estado'] === 'BANDEJA') void Swal.fire({ icon: 'warning', titleText: 'Sigue en la bandeja', text: r['error'] ?? '' });
        else this.avisar(`Reintento: ${r['estado']}`);
      },
      error: e => { this.ocupado.set(null); void Swal.fire({ icon: 'warning', titleText: 'No se pudo reintentar', text: errorConCodigo(e) }); },
    });
  }

  async descartar(b: Fila): Promise<void> {
    if (this.ocupado()) return;
    const r = await Swal.fire({ icon: 'warning', titleText: `Descartar la corrida de ${b['codigo']}`, input: 'textarea', inputLabel: 'Motivo',
      inputValidator: v => (v?.trim() ? null : 'Indique el motivo'), showCancelButton: true, confirmButtonText: 'Descartar', cancelButtonText: 'Volver' });
    if (!r.isConfirmed) return;
    this.ejecutar(`bandeja-${b['id']}`, this.api.descartarBandeja(b['id'], String(r.value).trim()), 'Corrida descartada', 'No se pudo descartar');
  }

  async cancelarReversa(b: Fila): Promise<void> {
    if (this.ocupado()) return;
    const r = await Swal.fire({ icon: 'warning', titleText: `Cancelar la reversa de ${b['codigo']}`, text: 'Queda omitida y se puede volver a programar desde el comprobante.',
      showCancelButton: true, confirmButtonText: 'Cancelar la reversa', cancelButtonText: 'Volver' });
    if (!r.isConfirmed) return;
    this.ejecutar(`bandeja-${b['id']}`, this.api.cancelarReversa(b['id']), 'Reversa cancelada', 'No se pudo cancelar');
  }

  private ejecutar(clave: string, o: import('rxjs').Observable<unknown>, exito: string, fallo: string): void {
    this.ocupado.set(clave);
    o.subscribe({
      next: () => { this.ocupado.set(null); this.cargar(); this.avisar(exito); },
      error: e => { this.ocupado.set(null); void Swal.fire({ icon: 'warning', titleText: fallo, text: errorConCodigo(e) }); },
    });
  }

  private avisar(titleText: string): void {
    void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 3000, showConfirmButton: false, titleText });
  }
}
