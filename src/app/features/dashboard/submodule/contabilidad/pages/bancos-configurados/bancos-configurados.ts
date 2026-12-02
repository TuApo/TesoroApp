import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subject, of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { hoyIso } from '../../core/formato';
import { Tercero } from '../../core/fincore.models';
import {
  ALCANCES, Alcance, ArchivoInscripcion, ConectorCuenta, Consentimiento, ESTADOS_CONSENTIMIENTO, ESTADOS_INSCRIPCION, EstadoInscripcion, Inscripcion, ModoConector,
  PlantillaBancaria, ProveedorCanal, Proveedores, USOS_PLANTILLA, bytesDeBase64, descargarBytes, dia, leerCapacidades, momento, num, si, textoCuenta,
  tipoCuentaTexto,
} from '../../core/bancos.models';
import { SelectorTercero } from '../../components/selector-tercero/selector-tercero';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';
import { normalizar } from '../balance/exportar-excel';

type Pestana = 'cuentas' | 'inscripciones' | 'consentimientos' | 'plantillas';

interface FormConector {
  cuentaId: string;
  titulo: string;
  modoInicial: ModoConector;
  lotesEnCurso: number;
  plantillas: ConectorCuenta['plantillas'];
  modo: ModoConector;
  proveedor: string;
  plantillaCodigo: string;
  formatoAsignado: string;
  exigeInscripcion: boolean;
  tiposDocumento: string[];
  requiereConsentimiento: boolean;
  secretoRef: string;
  notas: string;
}

interface CuentaTercero { id: string; banco_codigo: string; banco_nombre: string | null; tipo: string; numero: string; estado: string }

interface FormInscripcion {
  /** ARCHIVO: se genera el archivo para el banco. REGISTRAR: se anota lo que el banco respondió. */
  modo: 'ARCHIVO' | 'REGISTRAR';
  estado: EstadoInscripcion;
  constancia: string;
  motivo: string;
  terceroId: string | null;
  etiqueta: string | null;
  cuentasTercero: CuentaTercero[];
  buscandoCuentas: boolean;
  extra: string[];
}

interface FormConsentimiento { cuentaId: string; entidadCodigo: string; entidadNombre: string; receptor: string; alcances: Alcance[]; finalidad: string; normaRef: string }
interface FormOtorgar { c: Consentimiento; vence: string; evidencia: string; referencia: string }

interface PedidoBanco { banco: string; nombre: string; items: string[]; plantillas: number; sinInstructivo: boolean }

interface ArchivoGenerado { nombre: string; cuentas: number; sha256: string | null }

const NOMBRE_CAPACIDADES: { clave: 'entregaLotes' | 'consultaEstado' | 'movimientos' | 'pagoALlave'; nombre: string; icono: string }[] = [
  { clave: 'entregaLotes', nombre: 'Recibe lotes de pago', icono: 'outbox' },
  { clave: 'consultaEstado', nombre: 'Consulta de estado', icono: 'sync' },
  { clave: 'movimientos', nombre: 'Trae movimientos', icono: 'cloud_download' },
  { clave: 'pagoALlave', nombre: 'Paga a llaves', icono: 'key' },
];

/**
 * Bancos configurados [TES · informe §6]: el conector de cada cuenta propia (archivo o API, proveedor, plantilla, formato que
 * asignó el banco, si exige inscripción o consentimiento), las inscripciones de cuentas destino, los consentimientos del
 * titular (finanzas abiertas) y el registro de plantillas bancarias con lo que falta pedir a cada banco. Cambiar el conector
 * es solo para administradores: el 403 del servidor se muestra tal cual. De la credencial solo se ve la referencia, nunca el secreto.
 */
@Component({
  selector: 'app-fin-bancos-configurados',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatIconModule, MatTooltipModule, SelectorTercero],
  templateUrl: './bancos-configurados.html',
  styleUrls: ['../../styles/fin-comun.css', '../../styles/bancos-comun.css', './bancos-configurados.css'],
})
export class BancosConfigurados {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private destroyRef = inject(DestroyRef);

  readonly dia = dia;
  readonly momento = momento;
  readonly tipoCuenta = tipoCuentaTexto;
  readonly textoCuenta = textoCuenta;
  readonly capacidadesInfo = NOMBRE_CAPACIDADES;
  readonly leerCapacidades = leerCapacidades;
  readonly si = si;
  readonly estadosInscripcion = ESTADOS_INSCRIPCION;
  readonly codigosInscripcion: EstadoInscripcion[] = ['PENDIENTE', 'INSCRITA', 'RECHAZADA'];
  readonly alcances = ALCANCES;
  readonly usos = USOS_PLANTILLA;
  readonly hoy = hoyIso();

  readonly pestana = signal<Pestana>('cuentas');

  // ── Cuentas y conectores ───────────────────────────────────────────────────
  readonly cuentas = signal<ConectorCuenta[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly proveedores = signal<Proveedores>({ api: [], inmediatos: [] });
  readonly tiposDocumento = signal<{ codigo: string; nombre: string }[]>([]);
  readonly form = signal<FormConector | null>(null);
  readonly guardando = signal(false);
  readonly errorForm = signal<string | null>(null);

  // ── Inscripciones ──────────────────────────────────────────────────────────
  readonly cuentaIns = signal('');
  readonly cuentaInsActual = computed(() => this.cuentas().find(c => c.id === this.cuentaIns()) ?? null);
  readonly inscripciones = signal<Inscripcion[]>([]);
  readonly cargandoIns = signal(false);
  readonly errorIns = signal<string | null>(null);
  readonly filtroIns = signal<EstadoInscripcion | ''>('');
  readonly textoIns = signal('');
  readonly marcadasIns = signal<ReadonlySet<string>>(new Set());
  readonly formIns = signal<FormInscripcion | null>(null);
  readonly errorFormIns = signal<string | null>(null);
  readonly archivoIns = signal<ArchivoGenerado | null>(null);
  private inscripciones$ = new Subject<string>();

  // ── Consentimientos ────────────────────────────────────────────────────────
  readonly consentimientos = signal<Consentimiento[] | null>(null);
  readonly cargandoCons = signal(false);
  readonly errorCons = signal<string | null>(null);
  readonly formCons = signal<FormConsentimiento | null>(null);
  readonly errorFormCons = signal<string | null>(null);
  readonly formOtorgar = signal<FormOtorgar | null>(null);
  readonly errorOtorgar = signal<string | null>(null);

  // ── Plantillas ─────────────────────────────────────────────────────────────
  readonly plantillas = signal<PlantillaBancaria[] | null>(null);
  readonly cargandoPlant = signal(false);
  readonly errorPlant = signal<string | null>(null);
  readonly textoPlant = signal('');

  // ── Derivados ──────────────────────────────────────────────────────────────
  readonly inscripcionesVisibles = computed(() => {
    const q = normalizar(this.textoIns());
    const e = this.filtroIns();
    return this.inscripciones().filter(i => (!e || i.estado === e)
      && (!q || normalizar(`${i.tercero ?? ''} ${i.documento ?? ''} ${i.numero ?? ''} ${i.banco_nombre ?? ''} ${i.lote_ref ?? ''}`).includes(q)));
  });

  readonly conteoIns = computed(() => {
    const c: Record<EstadoInscripcion, number> = { PENDIENTE: 0, INSCRITA: 0, RECHAZADA: 0 };
    for (const i of this.inscripciones()) if (c[i.estado] !== undefined) c[i.estado]++;
    return c;
  });

  readonly exigenInscripcion = computed(() => this.cuentas().filter(c => si(c.exige_inscripcion)).length);

  readonly seleccionIns = computed(() => {
    const f = this.formIns();
    return [...new Set([...this.marcadasIns(), ...(f?.extra ?? [])])];
  });

  readonly faltanIns = computed(() => {
    const f = this.formIns();
    if (!f) return '';
    if (!this.seleccionIns().length) return 'Elija al menos una cuenta destino.';
    if (f.modo === 'ARCHIVO') return '';
    if (f.estado !== 'PENDIENTE' && !f.constancia.trim()) return 'Falta la constancia del banco.';
    if (f.estado === 'RECHAZADA' && !f.motivo.trim()) return 'Falta el motivo que dio el banco.';
    return '';
  });

  readonly faltanCons = computed(() => {
    const f = this.formCons();
    if (!f) return '';
    if (!f.entidadCodigo.trim()) return 'Indique la entidad que tiene los datos.';
    if (!f.receptor.trim()) return 'Indique el proveedor que recibe los datos.';
    if (!f.alcances.length) return 'Elija al menos un alcance.';
    if (!f.finalidad.trim()) return 'Indique para qué se autoriza.';
    return '';
  });

  readonly faltanOtorgar = computed(() => {
    const f = this.formOtorgar();
    if (!f) return '';
    if (!f.vence) return 'Indique hasta cuándo vale la autorización.';
    if (f.vence <= this.hoy) return 'La fecha de vencimiento debe ser futura.';
    if (!f.evidencia.trim()) return 'Falta la evidencia de la autorización del titular.';
    return '';
  });

  /** Proveedores que pueden recibir datos o iniciar pagos: los de API y los de pagos inmediatos. */
  readonly receptores = computed<ProveedorCanal[]>(() => {
    const p = this.proveedores();
    const vistos = new Set<string>();
    return [...p.api, ...p.inmediatos].filter(x => (vistos.has(x.codigo) ? false : (vistos.add(x.codigo), true)));
  });

  readonly proveedorForm = computed(() => {
    const f = this.form();
    return f ? this.proveedores().api.find(p => p.codigo === f.proveedor) ?? null : null;
  });

  readonly bancosPropios = computed(() => {
    const m = new Map<string, string>();
    for (const c of this.cuentas()) if (c.banco_codigo) m.set(c.banco_codigo, c.banco_nombre ?? c.banco_codigo);
    return [...m.entries()].map(([codigo, nombre]) => ({ codigo, nombre }));
  });

  readonly plantillasVisibles = computed(() => {
    const q = normalizar(this.textoPlant());
    return (this.plantillas() ?? []).filter(p => !q
      || normalizar(`${p.codigo ?? ''} ${p.nombre} ${p.banco_codigo ?? ''} ${p.banco_nombre ?? ''} ${p.familia ?? ''} ${p.uso ?? ''} ${p.estado}`).includes(q));
  });

  /** Lo que falta pedir, agrupado por banco: los puntos repetidos entre plantillas se muestran una vez. */
  readonly pedidos = computed<PedidoBanco[]>(() => {
    const grupos = new Map<string, { nombre: string; items: Set<string>; plantillas: number; sinInstructivo: boolean }>();
    for (const p of this.plantillas() ?? []) {
      const lista = p.pedir_al_banco ?? [];
      // Un banco sin instructivo cuenta aunque no traiga lista: lo que falta es justamente el instructivo.
      if (!lista.length && p.codigo) continue;
      const k = p.banco_codigo ?? '';
      const g = grupos.get(k) ?? { nombre: this.nombreBanco(p), items: new Set<string>(), plantillas: 0, sinInstructivo: false };
      lista.forEach(x => g.items.add(x));
      if (!p.codigo) g.sinInstructivo = true;
      else if (!si(p.usable)) g.plantillas++;
      grupos.set(k, g);
    }
    return [...grupos.entries()].map(([banco, g]) => ({ ...g, banco, items: [...g.items] })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  });

  readonly conteoPlant = computed(() => {
    const ps = this.plantillas() ?? [];
    const conPlantilla = ps.filter(p => p.codigo);
    return { total: conPlantilla.length, usables: conPlantilla.filter(p => si(p.usable)).length, pendientes: ps.filter(p => !si(p.usable)).length };
  });

  constructor() {
    this.inscripciones$.pipe(
      switchMap(id => {
        this.cargandoIns.set(true);
        this.errorIns.set(null);
        return this.api.bancosInscripciones(id).pipe(
          map(lista => ({ lista: lista ?? [], error: null as string | null })),
          catchError(e => of({ lista: [] as Inscripcion[], error: mensajeError(e, 'No se pudieron cargar las inscripciones') })),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(({ lista, error }) => {
      this.cargandoIns.set(false);
      this.inscripciones.set(lista);
      this.errorIns.set(error);
      const vivas = new Set(lista.map(i => i.party_bank_account_id));
      this.marcadasIns.update(s => new Set([...s].filter(x => vivas.has(x))));
    });

    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const p = q.get('pestana');
      if (p === 'inscripciones' || p === 'consentimientos' || p === 'plantillas' || p === 'cuentas') this.irA(p);
    });

    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        if (!empresa) return;
        this.cuentaIns.set('');
        this.inscripciones.set([]);
        this.consentimientos.set(null);
        this.plantillas.set(null);
        this.cargar();
        this.api.bancosProveedores().subscribe({
          next: p => this.proveedores.set({ api: p?.api ?? [], inmediatos: p?.inmediatos ?? [] }),
          error: () => this.proveedores.set({ api: [], inmediatos: [] }),
        });
        this.api.catalogo('tipo_documento').subscribe({
          next: ts => this.tiposDocumento.set(ts.map(t => ({ codigo: t.codigo, nombre: t.nombre }))),
          error: () => this.tiposDocumento.set([]),
        });
        // Siempre: la pestaña muestra cuántas plantillas siguen pendientes.
        this.cargarPlantillas();
        if (this.pestana() === 'consentimientos') this.cargarConsentimientos();
      });
    });
  }

  // ── Pestañas ───────────────────────────────────────────────────────────────

  irA(p: Pestana): void {
    this.pestana.set(p);
    if (p === 'inscripciones' && this.cuentaIns()) this.inscripciones$.next(this.cuentaIns());
    if (p === 'consentimientos' && this.consentimientos() === null) this.cargarConsentimientos();
    if (p === 'plantillas' && this.plantillas() === null) this.cargarPlantillas();
  }

  // ── Cuentas ────────────────────────────────────────────────────────────────

  cargar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.bancosConectores().subscribe({
      next: cs => {
        const lista = (cs ?? []).map(c => ({ ...c, lotes_en_curso: num(c.lotes_en_curso), plantillas: c.plantillas ?? [], tipos_documento: c.tipos_documento ?? [] }));
        this.cuentas.set(lista);
        this.cargando.set(false);
        if (!lista.some(c => c.id === this.cuentaIns())) {
          const pref = lista.find(c => si(c.exige_inscripcion)) ?? lista[0];
          this.cuentaIns.set(pref?.id ?? '');
          if (pref && this.pestana() === 'inscripciones') this.inscripciones$.next(pref.id);
        }
      },
      error: e => { this.error.set(mensajeError(e, 'No se pudieron cargar las cuentas bancarias')); this.cargando.set(false); },
    });
  }

  abrirForm(c: ConectorCuenta): void {
    this.errorForm.set(null);
    this.form.set({
      cuentaId: c.id, titulo: textoCuenta(c), modoInicial: c.modo, lotesEnCurso: c.lotes_en_curso, plantillas: c.plantillas,
      modo: c.modo === 'API' ? 'API' : 'ARCHIVO', proveedor: c.proveedor ?? '', plantillaCodigo: c.plantilla_codigo ?? '', formatoAsignado: c.formato_asignado ?? '',
      exigeInscripcion: si(c.exige_inscripcion), tiposDocumento: [...(c.tipos_documento ?? [])], requiereConsentimiento: si(c.requiere_consentimiento),
      secretoRef: c.secreto_ref ?? '', notas: c.notas ?? '',
    });
  }

  cambiarForm(c: Partial<FormConector>): void {
    this.form.update(f => (f ? { ...f, ...c } : f));
  }

  alternarTipo(codigo: string, activo: boolean): void {
    this.form.update(f => (f ? { ...f, tiposDocumento: activo ? [...new Set([...f.tiposDocumento, codigo])] : f.tiposDocumento.filter(t => t !== codigo) } : f));
  }

  async guardarConector(): Promise<void> {
    const f = this.form();
    if (!f || this.guardando()) return;
    // Un token pegado aquí por error no debe salir del navegador.
    const secreto = f.secretoRef.trim();
    if (secreto && !/^env:FINCORE_BANCO_[A-Z0-9_]+$/.test(secreto)) {
      this.errorForm.set('Escriba la referencia env:FINCORE_BANCO_NOMBRE, en mayúsculas: nunca el token ni la clave.');
      return;
    }
    if (f.modo !== f.modoInicial) {
      const r = await Swal.fire({
        title: f.modo === 'API' ? 'Pasar la cuenta a API' : 'Pasar la cuenta a archivo',
        html: `<div style="text-align:left;font-size:14px;line-height:1.6"><div>${escapar(f.titulo)}</div>
          ${f.lotesEnCurso ? `<div style="color:#B45309;margin-top:6px"><b>${f.lotesEnCurso}</b> lote(s) siguen en curso: se terminan por el canal con el que salieron.</div>` : ''}
          <div style="margin-top:6px;font-size:12.5px;opacity:.85">Los lotes nuevos saldrán por ${f.modo === 'API' ? 'API' : 'archivo'}. El cambio queda en la auditoría.</div></div>`,
        icon: 'question', showCancelButton: true, confirmButtonText: 'Cambiar el canal', cancelButtonText: 'Cancelar',
      });
      if (!r.isConfirmed) return;
    }
    this.guardando.set(true);
    this.errorForm.set(null);
    this.api.bancosConfigurarConector(f.cuentaId, {
      modo: f.modo, proveedor: f.modo === 'API' ? f.proveedor.trim() || null : null, plantillaCodigo: f.plantillaCodigo || null,
      formatoAsignado: f.formatoAsignado.trim() || null, exigeInscripcion: f.exigeInscripcion, tiposDocumento: f.tiposDocumento,
      requiereConsentimiento: f.requiereConsentimiento, secretoRef: f.secretoRef.trim() || null, notas: f.notas.trim() || null,
    }).subscribe({
      next: () => {
        this.guardando.set(false);
        this.form.set(null);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2400, showConfirmButton: false, title: 'Conector guardado' });
        this.cargar();
        this.ctx.avisarCambios();
      },
      error: e => { this.guardando.set(false); this.errorForm.set(mensajeError(e, 'No se pudo guardar el conector')); },
    });
  }

  /** Un valor guardado que ya no está en la lista se sigue mostrando: si no, se perdería al guardar sin que nadie lo note. */
  /** Una plantilla guardada que no está en la lista del banco se muestra tal cual, no como «La genérica». */
  plantillaFueraDeLista(f: FormConector): boolean {
    return !!f.plantillaCodigo && !f.plantillas.some(p => p.codigo === f.plantillaCodigo);
  }

  proveedorDesconocido(codigo: string): boolean {
    return !!codigo && !this.proveedores().api.some(p => p.codigo === codigo);
  }

  receptorDesconocido(codigo: string): boolean {
    return !!codigo && !this.receptores().some(p => p.codigo === codigo);
  }

  verCuentaContable(codigo: string | null | undefined): void {
    if (codigo) this.panel.abrir({ tipo: 'cuenta', codigo });
  }

  verInscripciones(c: ConectorCuenta): void {
    this.cuentaIns.set(c.id);
    this.marcadasIns.set(new Set());
    this.irA('inscripciones');
  }

  // ── Inscripciones ──────────────────────────────────────────────────────────

  elegirCuentaIns(id: string): void {
    this.cuentaIns.set(id);
    this.marcadasIns.set(new Set());
    this.inscripciones.set([]);
    this.archivoIns.set(null);
    if (id) this.inscripciones$.next(id);
  }

  recargarIns(): void {
    if (this.cuentaIns()) this.inscripciones$.next(this.cuentaIns());
  }

  marcarIns(id: string, valor: boolean): void {
    this.marcadasIns.update(s => { const n = new Set(s); if (valor) n.add(id); else n.delete(id); return n; });
  }

  marcarTodasIns(valor: boolean): void {
    this.marcadasIns.set(valor ? new Set(this.inscripcionesVisibles().map(i => i.party_bank_account_id)) : new Set());
  }

  abrirFormIns(modo: FormInscripcion['modo']): void {
    this.errorFormIns.set(null);
    this.formIns.set({ modo, estado: 'INSCRITA', constancia: '', motivo: '', terceroId: null, etiqueta: null, cuentasTercero: [], buscandoCuentas: false, extra: [] });
  }

  cambiarFormIns(c: Partial<FormInscripcion>): void {
    this.formIns.update(f => (f ? { ...f, ...c } : f));
  }

  /** Cuentas del tercero elegido: las que marque se suman a las de la tabla. */
  alElegirTercero(t: Tercero | null): void {
    this.cambiarFormIns({ terceroId: t?.id ?? null, etiqueta: t?.nombre ?? null, cuentasTercero: [], buscandoCuentas: !!t });
    if (!t) return;
    this.api.tercero(t.id).subscribe({
      next: r => this.cambiarFormIns({ cuentasTercero: (r.cuentas_bancarias as unknown as CuentaTercero[]) ?? [], buscandoCuentas: false }),
      error: e => { this.cambiarFormIns({ buscandoCuentas: false }); this.errorFormIns.set(mensajeError(e, 'No se pudieron traer las cuentas del tercero')); },
    });
  }

  alternarExtra(id: string, valor: boolean): void {
    this.formIns.update(f => (f ? { ...f, extra: valor ? [...new Set([...f.extra, id])] : f.extra.filter(x => x !== id) } : f));
  }

  guardarInscripcion(): void {
    const f = this.formIns(), cuenta = this.cuentaIns();
    if (!f || !cuenta || this.faltanIns() || this.guardando()) return;
    this.guardando.set(true);
    this.errorFormIns.set(null);
    this.api.bancosInscribir(cuenta, { cuentas: this.seleccionIns(), estado: f.estado, loteRef: f.constancia.trim() || null, motivo: f.motivo.trim() || null }).subscribe({
      next: r => {
        this.guardando.set(false);
        this.formIns.set(null);
        this.marcadasIns.set(new Set());
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2600, showConfirmButton: false,
          title: `${num(r.registradas)} cuenta(s) registrada(s) como ${ESTADOS_INSCRIPCION[f.estado].nombre.toLowerCase()}` });
        this.recargarIns();
      },
      error: e => { this.guardando.set(false); this.errorFormIns.set(mensajeError(e, 'No se pudo registrar la inscripción')); },
    });
  }

  /** Pide el archivo al servidor; el 422 (PLANTILLA_PENDIENTE, SIN_PLANTILLA…) se muestra tal cual en el diálogo. */
  generarArchivoIns(): void {
    const cuenta = this.cuentaIns();
    if (!this.formIns() || !cuenta || this.faltanIns() || this.guardando()) return;
    this.guardando.set(true);
    this.errorFormIns.set(null);
    this.api.bancosArchivoInscripcion(cuenta, this.seleccionIns()).subscribe({
      next: a => this.entregarArchivoIns(a),
      error: e => { this.guardando.set(false); this.errorFormIns.set(mensajeError(e, 'No se pudo generar el archivo de inscripción')); },
    });
  }

  /** Descarga los bytes que generó el servidor, con el nombre que llega. Las cuentas ya quedaron PENDIENTE: la tabla se refresca. */
  private entregarArchivoIns(a: ArchivoInscripcion): void {
    this.guardando.set(false);
    this.formIns.set(null);
    this.marcadasIns.set(new Set());
    this.recargarIns();
    descargarBytes(bytesDeBase64(a.contenido_base64), a.archivo_nombre, a.mime);
    this.archivoIns.set({ nombre: a.archivo_nombre, cuentas: num(a.cuentas), sha256: a.sha256 });
  }

  chipInscripcion(e: string): string {
    return ESTADOS_INSCRIPCION[e as EstadoInscripcion]?.chip ?? 'fin-chip';
  }

  textoInscripcion(e: string): string {
    return ESTADOS_INSCRIPCION[e as EstadoInscripcion]?.nombre ?? e;
  }

  // ── Consentimientos ────────────────────────────────────────────────────────

  cargarConsentimientos(): void {
    this.cargandoCons.set(true);
    this.errorCons.set(null);
    this.api.bancosConsentimientos().subscribe({
      next: cs => { this.consentimientos.set(cs ?? []); this.cargandoCons.set(false); },
      error: e => { this.consentimientos.set([]); this.errorCons.set(mensajeError(e, 'No se pudieron cargar los consentimientos')); this.cargandoCons.set(false); },
    });
  }

  abrirFormCons(): void {
    this.errorFormCons.set(null);
    const c = this.cuentas().find(x => x.modo === 'API') ?? this.cuentas()[0];
    this.formCons.set({ cuentaId: c?.id ?? '', entidadCodigo: c?.banco_codigo ?? '', entidadNombre: c?.banco_nombre ?? '', receptor: c?.proveedor ?? '', alcances: ['MOVIMIENTOS'], finalidad: '', normaRef: '' });
  }

  cambiarFormCons(c: Partial<FormConsentimiento>): void {
    this.formCons.update(f => (f ? { ...f, ...c } : f));
  }

  /** La entidad sigue a la cuenta: un consentimiento por cuenta es siempre de su banco. */
  elegirCuentaCons(id: string): void {
    const c = this.cuentas().find(x => x.id === id);
    this.cambiarFormCons(c ? { cuentaId: id, entidadCodigo: c.banco_codigo ?? '', entidadNombre: c.banco_nombre ?? '' } : { cuentaId: '' });
  }

  elegirEntidadCons(codigo: string): void {
    const b = this.bancosPropios().find(x => x.codigo === codigo);
    this.cambiarFormCons({ entidadCodigo: codigo, entidadNombre: b?.nombre ?? '' });
  }

  alternarAlcance(a: Alcance, valor: boolean): void {
    this.formCons.update(f => (f ? { ...f, alcances: valor ? [...new Set([...f.alcances, a])] : f.alcances.filter(x => x !== a) } : f));
  }

  solicitarConsentimiento(): void {
    const f = this.formCons();
    if (!f || this.faltanCons() || this.guardando()) return;
    this.guardando.set(true);
    this.errorFormCons.set(null);
    this.api.bancosSolicitarConsentimiento({
      bankAccountId: f.cuentaId || null, entidadCodigo: f.entidadCodigo.trim(), entidadNombre: f.entidadNombre.trim() || null, receptor: f.receptor.trim(),
      alcances: f.alcances, finalidad: f.finalidad.trim(), normaRef: f.normaRef.trim() || null,
    }).subscribe({
      next: () => {
        this.guardando.set(false);
        this.formCons.set(null);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2400, showConfirmButton: false, title: 'Consentimiento solicitado' });
        this.cargarConsentimientos();
      },
      error: e => { this.guardando.set(false); this.errorFormCons.set(mensajeError(e, 'No se pudo solicitar el consentimiento')); },
    });
  }

  abrirOtorgar(c: Consentimiento): void {
    this.errorOtorgar.set(null);
    this.formOtorgar.set({ c, vence: '', evidencia: '', referencia: '' });
  }

  cambiarOtorgar(c: Partial<FormOtorgar>): void {
    this.formOtorgar.update(f => (f ? { ...f, ...c } : f));
  }

  otorgar(): void {
    const f = this.formOtorgar();
    if (!f || this.faltanOtorgar() || this.guardando()) return;
    this.guardando.set(true);
    this.errorOtorgar.set(null);
    // Vale hasta el final del día elegido, hora de Colombia.
    const venceEn = new Date(`${f.vence}T23:59:59-05:00`).toISOString();
    this.api.bancosOtorgarConsentimiento(f.c.id, venceEn, f.evidencia.trim(), f.referencia.trim() || null).subscribe({
      next: () => {
        this.guardando.set(false);
        this.formOtorgar.set(null);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2400, showConfirmButton: false, title: 'Consentimiento otorgado' });
        this.cargarConsentimientos();
      },
      error: e => { this.guardando.set(false); this.errorOtorgar.set(mensajeError(e, 'No se pudo otorgar el consentimiento')); },
    });
  }

  async revocar(c: Consentimiento): Promise<void> {
    const r = await Swal.fire({
      title: c.estado === 'SOLICITADO' ? 'Rechazar la solicitud' : 'Revocar el consentimiento',
      html: `<span style="font-size:14px">${escapar(c.entidad_nombre ?? c.entidad_codigo)} → ${escapar(c.receptor)}.<br>Tiene efecto inmediato: el canal deja de operar con esta autorización.</span>`,
      input: 'textarea', inputLabel: 'Motivo (queda en la bitácora)', inputPlaceholder: 'Ej.: el titular retiró la autorización',
      inputValidator: v => (!v?.trim() ? 'Indique el motivo' : null),
      showCancelButton: true, confirmButtonText: c.estado === 'SOLICITADO' ? 'Rechazar' : 'Revocar', cancelButtonText: 'Cancelar', confirmButtonColor: '#DC2626',
    });
    if (!r.isConfirmed) return;
    this.api.bancosRevocarConsentimiento(c.id, String(r.value).trim()).subscribe({
      next: () => {
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2400, showConfirmButton: false, title: c.estado === 'SOLICITADO' ? 'Solicitud rechazada' : 'Consentimiento revocado' });
        this.cargarConsentimientos();
      },
      error: e => void Swal.fire({ icon: 'warning', title: 'No se pudo revocar', text: mensajeError(e) }),
    });
  }

  chipConsentimiento(e: string): string {
    return ESTADOS_CONSENTIMIENTO[e]?.chip ?? 'fin-chip';
  }

  textoConsentimiento(e: string): string {
    return ESTADOS_CONSENTIMIENTO[e]?.nombre ?? e;
  }

  nombreAlcance(a: string): string {
    return ALCANCES.find(x => x.codigo === a)?.nombre ?? a;
  }

  // ── Plantillas ─────────────────────────────────────────────────────────────

  cargarPlantillas(): void {
    this.cargandoPlant.set(true);
    this.errorPlant.set(null);
    this.api.bancosPlantillas().subscribe({
      next: ps => { this.plantillas.set(ps ?? []); this.cargandoPlant.set(false); },
      error: e => { this.plantillas.set([]); this.errorPlant.set(mensajeError(e, 'No se pudo cargar el registro de plantillas')); this.cargandoPlant.set(false); },
    });
  }

  /** Estado de una plantilla (VIGENTE, PENDIENTE_VALIDACION…) en palabras. */
  estadoPlantilla(e: string | null | undefined): string {
    if (e === 'VIGENTE') return 'Vigente';
    if (e === 'PENDIENTE_VALIDACION' || e === 'PLANTILLA_PENDIENTE') return 'Pendiente de validar';
    if (e === 'SIN_ESPECIFICACION') return 'Sin instructivo del banco';
    const t = (e ?? '').replace(/_/g, ' ').toLowerCase();
    return t ? t[0].toUpperCase() + t.slice(1) : '—';
  }

  chipPlantilla(estado: string | null | undefined, definida = true): string {
    if (estado === 'VIGENTE' && definida) return 'fin-chip fin-chip--ok';
    if (estado === 'RETIRADA') return 'fin-chip';
    return 'fin-chip fin-chip--warn';
  }

  nombreBanco(p: PlantillaBancaria): string {
    return p.banco_nombre ?? p.banco_codigo ?? 'Contabilidad';
  }
}
