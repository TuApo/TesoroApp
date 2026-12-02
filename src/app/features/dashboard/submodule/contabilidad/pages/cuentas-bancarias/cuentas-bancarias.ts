import { ChangeDetectionStrategy, Component, HostListener, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription, firstValueFrom, forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { fechaCorta, fechaHora } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';

// ── Contrato del backend (CuentasMasivasService / TercerosService, JSON snake_case) ─

interface Lote {
  id: string;
  numero: string;
  fuente: 'ARCHIVO' | 'NOMINA' | 'API' | string;
  descripcion: string | null;
  estado: 'EN_APROBACION' | 'APROBADO' | 'RECHAZADO' | string;
  filas: number;
  validas: number;
  con_error: number;
  cambios: number;
  sin_cambio: number;
  aprobaciones: number;
  aprobaciones_requeridas: number;
  puedo_aprobar: boolean;
  archivo_nombre: string | null;
  creado_por: string | null;
  creado_por_ref?: string | null;
  creado_en: string | null;
  /** Cuándo se completó la doble aprobación (null en lotes aprobados antes de que existiera el campo). */
  aprobado_en?: string | null;
  motivo?: string | null;
}

interface ErrorFila { fila: number; documento: string | null; motivo: string }
interface Aprobacion { ref: string; nombre: string | null; en: string | null }

interface CuentaLote {
  id: string;
  party_id: string;
  tercero: string | null;
  tipo_documento: string | null;
  documento: string | null;
  banco_codigo: string | null;
  banco_nombre: string | null;
  tipo: string | null;
  numero: string;
  titular: string | null;
  estado: 'PENDIENTE_APROBACION' | 'ACTIVA' | 'RECHAZADA' | 'INACTIVA' | string;
  bloqueada_hasta: string | null;
  reemplaza_id: string | null;
  anterior_banco: string | null;
  anterior_numero: string | null;
}

interface DetalleLote extends Omit<Lote, 'aprobaciones'> {
  errores: ErrorFila[];
  aprobaciones: Aprobacion[];
  cuentas: CuentaLote[];
}

/** Cuenta registrada una por una esperando su doble aprobación (GET /terceros/cuentas-bancarias/pendientes). */
interface CuentaPendiente {
  id: string;
  party_id: string;
  banco_codigo: string | null;
  banco_nombre: string | null;
  tipo: string | null;
  numero: string;
  titular: string | null;
  estado: string;
  batch_id: string | null;
  creado_por: string | null;
  creado_por_ref: string | null;
  creado_en: string | null;
  aprobado_por: string | null;
  aprobado_por_ref: string | null;
  tercero_nombre: string | null;
  tercero_numero: string | null;
}

/** Fila leída del CSV en el navegador (previsualización antes de enviar). */
interface FilaPrevia {
  n: number;
  tipo_documento: string;
  documento: string;
  banco: string;
  banco_nombre: string;
  tipo_cuenta: string;
  tipo_normalizado: string | null;
  numero_cuenta: string;
  titular: string;
  avisos: string[];
}

type Tono = 'ok' | 'warn' | 'danger' | 'info' | 'violet' | 'neutro';

const ESTADOS_LOTE: Record<string, { texto: string; tono: Tono }> = {
  EN_APROBACION: { texto: 'En aprobación', tono: 'warn' },
  APROBADO: { texto: 'Aprobado', tono: 'ok' },
  RECHAZADO: { texto: 'Rechazado', tono: 'danger' },
};
const ESTADOS_CUENTA: Record<string, { texto: string; tono: Tono }> = {
  PENDIENTE_APROBACION: { texto: 'Por aprobar', tono: 'warn' },
  ACTIVA: { texto: 'Activa', tono: 'ok' },
  RECHAZADA: { texto: 'Rechazada', tono: 'danger' },
  INACTIVA: { texto: 'Inactiva', tono: 'neutro' },
};
const TIPOS_CUENTA: Record<string, string> = { AHORROS: 'Ahorros', CORRIENTE: 'Corriente', DEPOSITO_ELECTRONICO: 'Depósito electrónico' };
const FUENTES: Record<string, string> = { ARCHIVO: 'Archivo', NOMINA: 'Nómina', API: 'API' };

/** Mismas claves y alias de columna que el servidor (CuentasMasivasService). */
const ALIAS: Record<string, string[]> = {
  tipo_documento: ['tipo_documento', 'tipo_doc', 'tipo_identificacion', 'td'],
  documento: ['documento', 'numero_documento', 'cedula', 'identificacion', 'nit', 'numero'],
  banco: ['banco', 'banco_codigo', 'codigo_banco'],
  banco_nombre: ['banco_nombre', 'nombre_banco', 'entidad'],
  tipo_cuenta: ['tipo_cuenta', 'tipo'],
  numero_cuenta: ['numero_cuenta', 'cuenta', 'no_cuenta', 'nro_cuenta'],
  titular: ['titular', 'nombre_titular', 'nombre'],
};
const REQUERIDAS = ['documento', 'banco', 'tipo_cuenta', 'numero_cuenta'];

function clave(s: string): string {
  return s.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

/** Igual que CuentasMasivasService.tipoCuenta: acepta «Ahorros», «AHO», «Depósito electrónico»… */
function tipoCuenta(t: string): string | null {
  if (!t) return null;
  const k = clave(t).toUpperCase();
  if (k.startsWith('AHO') || k === 'CA' || k === 'S') return 'AHORROS';
  if (k.startsWith('COR') || k === 'CC' || k === 'D') return 'CORRIENTE';
  if (k.startsWith('DEP') || k.includes('ELECTRONIC') || k === 'DE') return 'DEPOSITO_ELECTRONICO';
  return TIPOS_CUENTA[k] ? k : null;
}

function tonoChip(t: Tono): string {
  switch (t) {
    case 'ok': return 'fin-chip fin-chip--ok';
    case 'warn': return 'fin-chip fin-chip--warn';
    case 'danger': return 'fin-chip fin-chip--danger';
    case 'info': return 'fin-chip fin-chip--info';
    case 'violet': return 'fin-chip fin-chip--violeta';
    default: return 'fin-chip';
  }
}

function descargar(nombre: string, contenido: string): void {
  const blob = new Blob(['﻿' + contenido], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Cuentas de beneficiarios [TER]: registro EN LOTE de las cuentas bancarias de trabajadores y
 * proveedores (CSV), con previsualización en el navegador, resumen del servidor (válidas,
 * cambios, ya registradas, errores) y doble aprobación del lote por personas distintas de quien lo
 * cargó. Al aprobarse, las cuentas nuevas quedan activas; en un CAMBIO de cuenta la nueva queda
 * bloqueada para pagos (parámetro de horas) y la anterior inactiva. También lista las cuentas
 * registradas una por una que esperan su aprobación.
 */
@Component({
  selector: 'app-fin-cuentas-bancarias',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [...TABLA_ESTANDAR, MatIconModule, MatTooltipModule],
  templateUrl: './cuentas-bancarias.html',
  styleUrls: ['../../styles/fin-comun.css', './cuentas-bancarias.css'],
})
export class CuentasBancarias {
  private api = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly tiposCuenta: Record<string, string | undefined> = TIPOS_CUENTA;
  readonly fuentes: Record<string, string | undefined> = FUENTES;

  readonly pestana = signal<'lotes' | 'individuales'>('lotes');
  /** Catálogo de bancos (código ACH → nombre): el CSV puede traer solo el código. */
  readonly bancos = signal<Map<string, string>>(new Map());
  readonly usuario = signal<{ ref: string | null; nombre: string | null } | null>(null);

  // ── Lotes ──────────────────────────────────────────────────────────────────
  readonly lotes = signal<Lote[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly enBloqueo = signal<number | null>(null);

  // ── Carga de un lote ───────────────────────────────────────────────────────
  readonly cargaAbierta = signal(false);
  readonly archivo = signal<File | null>(null);
  readonly descripcion = signal('');
  readonly arrastrando = signal(false);
  readonly previa = signal<{ separador: string; columnas: Record<string, number>; faltan: string[]; filas: FilaPrevia[]; total: number; encabezado: string[] } | null>(null);
  readonly errorLectura = signal<string | null>(null);
  readonly enviando = signal(false);
  readonly resultado = signal<DetalleLote | null>(null);

  // ── Detalle ────────────────────────────────────────────────────────────────
  readonly selId = signal<string | null>(null);
  readonly detalle = signal<DetalleLote | null>(null);
  readonly cargandoDetalle = signal(false);
  readonly errorDetalle = signal<string | null>(null);
  readonly tabDetalle = signal<'cuentas' | 'errores' | 'aprobaciones'>('cuentas');
  readonly filtroEstado = signal('');
  readonly ocupado = signal<string | null>(null);
  private pedidoDetalle?: Subscription;

  // ── Individuales ───────────────────────────────────────────────────────────
  readonly pendientes = signal<CuentaPendiente[]>([]);
  readonly cargandoPendientes = signal(false);

  // ── KPI ────────────────────────────────────────────────────────────────────
  readonly porAprobar = computed(() => this.lotes().filter(l => l.estado === 'EN_APROBACION'));
  readonly puedoAprobar = computed(() => this.porAprobar().filter(l => l.puedo_aprobar).length);
  /** Cuentas de los lotes cuya doble aprobación se completó este mes (por aprobado_en; los lotes viejos sin él, por la carga). */
  readonly activadasMes = computed(() => {
    const hoy = new Date();
    const delMes = (iso: string | null | undefined) => {
      if (!iso) return false;
      const d = new Date(iso);
      return d.getFullYear() === hoy.getFullYear() && d.getMonth() === hoy.getMonth();
    };
    return this.lotes().filter(l => l.estado === 'APROBADO' && delMes(l.aprobado_en ?? l.creado_en)).reduce((s, l) => s + Number(l.validas ?? 0), 0);
  });
  /** Las pendientes que no vienen de un lote (las del lote se aprueban con el lote). */
  readonly individuales = computed(() => this.pendientes().filter(p => !p.batch_id));

  readonly cuentasFiltradas = computed(() => {
    const e = this.filtroEstado();
    return (this.detalle()?.cuentas ?? []).filter(c => !e || (e === 'CAMBIO' ? !!c.reemplaza_id : c.estado === e));
  });
  readonly conteoCuentas = computed(() => {
    const m = new Map<string, number>();
    for (const c of this.detalle()?.cuentas ?? []) m.set(c.estado, (m.get(c.estado) ?? 0) + 1);
    return m;
  });
  readonly cambiosDetalle = computed(() => (this.detalle()?.cuentas ?? []).filter(c => !!c.reemplaza_id).length);

  readonly faltanAprobaciones = computed(() => {
    const d = this.detalle();
    const n = d && d.estado === 'EN_APROBACION' ? Math.max(0, Number(d.aprobaciones_requeridas ?? 2) - d.aprobaciones.length) : 0;
    return Array.from({ length: n }, (_, i) => i);
  });

  /** Por qué no puede aprobar (o null si puede). */
  readonly motivoNoAprobar = computed(() => {
    const d = this.detalle();
    if (!d || d.estado !== 'EN_APROBACION' || d.puedo_aprobar) return null;
    const yo = this.usuario()?.ref;
    if (yo && yo === d.creado_por_ref) return 'Usted cargó este lote: lo aprueban otras personas (segregación de funciones)';
    if (yo && d.aprobaciones.some(a => a.ref === yo)) return 'Usted ya lo aprobó: falta la aprobación de otra persona';
    return 'No puede aprobar este lote';
  });

  /** Stepper del lote: Cargado → Aprobaciones → Activo / Rechazado. */
  readonly pasos = computed(() => {
    const d = this.detalle();
    if (!d) return [];
    const req = Number(d.aprobaciones_requeridas ?? 2);
    return [
      { clave: 'CARGADO', titulo: 'Cargado', hecho: true, detalle: `${d.creado_por ?? '—'} · ${fechaHora(d.creado_en)}`,
        extra: d.archivo_nombre ? `${d.archivo_nombre} · ${d.filas} fila(s)` : `${d.filas} fila(s) · ${FUENTES[d.fuente] ?? d.fuente}` },
      { clave: 'APROBACIONES', titulo: `Aprobaciones ${d.aprobaciones.length}/${req}`, hecho: d.aprobaciones.length >= req, detalle: null, extra: null },
      d.estado === 'RECHAZADO'
        ? { clave: 'RECHAZADO', titulo: 'Rechazado', hecho: true, detalle: d.motivo ?? null, extra: null }
        : { clave: 'ACTIVO', titulo: 'Cuentas activas', hecho: d.estado === 'APROBADO',
            detalle: d.estado === 'APROBADO' ? `${d.validas} cuenta(s)${d.aprobado_en ? ' · ' + fechaHora(d.aprobado_en) : ''}` : 'al completar las aprobaciones',
            extra: d.estado === 'APROBADO' && d.cambios ? `${d.cambios} cambio(s) en bloqueo desde la aprobación` : null },
    ];
  });

  // ── Tablas ─────────────────────────────────────────────────────────────────
  readonly columnasLotes: ColumnaTabla<Lote>[] = [
    { id: 'numero', header: 'Lote', valor: l => l.numero, tarjeta: 'titulo', ancho: '150px', interactiva: true },
    { id: 'fecha', header: 'Cargado', valor: l => `${fechaHora(l.creado_en)} ${l.creado_por ?? ''}`, tarjeta: 'meta', minAncho: '170px' },
    { id: 'descripcion', header: 'Descripción', valor: l => `${l.descripcion ?? ''} ${l.archivo_nombre ?? ''}`, tarjeta: 'subtitulo', minAncho: '220px' },
    { id: 'estado', header: 'Estado', align: 'center', valor: l => ESTADOS_LOTE[l.estado]?.texto ?? l.estado, tarjeta: 'badge', ancho: '130px',
      badge: l => ({ texto: ESTADOS_LOTE[l.estado]?.texto ?? l.estado, tono: ESTADOS_LOTE[l.estado]?.tono ?? 'neutro' }) },
    { id: 'aprobaciones', header: 'Aprobaciones', valor: l => Number(l.aprobaciones ?? 0), minAncho: '150px', tarjeta: 'cuerpo', interactiva: true },
    // Conteos en una sola columna: válidas, cambios (ámbar), ya registradas y errores (rojo).
    { id: 'conteos', header: 'Cuentas', valor: l => Number(l.validas ?? 0), minAncho: '220px', tarjeta: 'cuerpo',
      copiaTexto: l => `${l.validas} válidas; ${l.cambios} cambios; ${l.sin_cambio} ya registradas; ${l.con_error} errores` },
  ];
  readonly idLote = (l: Lote) => l.id;
  readonly claseLote = (l: Lote) => (l.id === this.selId() ? 'te-fila--destacada' : l.estado === 'RECHAZADO' ? 'te-fila--atenuada' : '');

  // Va dentro del cajón (≤960 px): pocas columnas, el documento y el tipo de cuenta van debajo.
  readonly columnasCuentas: ColumnaTabla<CuentaLote>[] = [
    { id: 'tercero', header: 'Beneficiario', valor: c => `${c.tercero ?? ''} ${c.documento ?? ''}`, tarjeta: 'titulo', minAncho: '200px', interactiva: true },
    { id: 'banco', header: 'Banco', valor: c => `${c.banco_codigo ?? ''} ${this.nombreBanco(c.banco_codigo, c.banco_nombre)}`.trim(), minAncho: '150px', tarjeta: 'meta' },
    { id: 'numero', header: 'Cuenta', valor: c => c.numero, ancho: '130px', tarjeta: 'cuerpo' },
    { id: 'estado', header: 'Estado', align: 'center', valor: c => ESTADOS_CUENTA[c.estado]?.texto ?? c.estado, tarjeta: 'badge', ancho: '110px',
      badge: c => ({ texto: ESTADOS_CUENTA[c.estado]?.texto ?? c.estado, tono: ESTADOS_CUENTA[c.estado]?.tono ?? 'neutro' }) },
    { id: 'cambio', header: 'Cambio', valor: c => (c.reemplaza_id ? `${c.anterior_banco ?? ''} ${c.anterior_numero ?? ''} → ${c.banco_codigo ?? ''} ${c.numero}` : 'Nueva'),
      minAncho: '190px', tarjeta: 'meta', interactiva: true },
  ];
  readonly idCuenta = (c: CuentaLote) => c.id;

  readonly columnasErrores: ColumnaTabla<ErrorFila>[] = [
    { id: 'fila', header: 'Fila', align: 'right', valor: e => e.fila, ancho: '70px', tarjeta: 'meta' },
    { id: 'documento', header: 'Documento', valor: e => e.documento ?? '', ancho: '140px', tarjeta: 'titulo' },
    { id: 'motivo', header: 'Motivo', valor: e => e.motivo, tarjeta: 'subtitulo', minAncho: '260px' },
  ];
  readonly idError = (e: ErrorFila) => `${e.fila}:${e.documento}`;

  readonly columnasPendientes: ColumnaTabla<CuentaPendiente>[] = [
    { id: 'tercero', header: 'Beneficiario', valor: c => c.tercero_nombre ?? '', tarjeta: 'titulo', minAncho: '190px', interactiva: true },
    { id: 'documento', header: 'Documento', valor: c => c.tercero_numero ?? '', tarjeta: 'subtitulo', ancho: '120px' },
    { id: 'banco', header: 'Banco', valor: c => `${c.banco_codigo ?? ''} ${this.nombreBanco(c.banco_codigo, c.banco_nombre)}`.trim(), minAncho: '150px', tarjeta: 'meta' },
    { id: 'tipo', header: 'Tipo', valor: c => TIPOS_CUENTA[c.tipo ?? ''] ?? c.tipo ?? '', prioridad: 2, tarjeta: 'meta' },
    { id: 'numero', header: 'Cuenta', valor: c => c.numero, tarjeta: 'cuerpo' },
    { id: 'registro', header: 'Registró', valor: c => c.creado_por ?? '', formato: c => `${c.creado_por ?? '—'} · ${fechaCorta(c.creado_en)}`, prioridad: 2, tarjeta: 'meta' },
    { id: 'aprobaciones', header: 'Aprobaciones', valor: c => (c.aprobado_por_ref ? 1 : 0), formato: c => (c.aprobado_por ? `1/2 · ${c.aprobado_por}` : '0/2'), tarjeta: 'meta' },
  ];
  readonly idPendiente = (c: CuentaPendiente) => c.id;

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(qp => {
      const lote = qp.get('lote');
      if (lote && lote !== this.selId()) this.abrir(lote);
      else if (!lote && this.selId()) { this.selId.set(null); this.detalle.set(null); }
      if (qp.get('tab') === 'individuales') this.pestana.set('individuales');
    });
    this.api.catalogo('banco').pipe(catchError(() => of([]))).subscribe(items => this.bancos.set(new Map(items.map(i => [i.codigo, i.nombre]))));
    this.api.estado().pipe(catchError(() => of(null))).subscribe(e => {
      const u = (e?.['usuario'] ?? null) as { ref?: string; nombre?: string } | null;
      this.usuario.set(u ? { ref: u.ref ?? null, nombre: u.nombre ?? null } : null);
    });
    // Al cambiar de empresa se cierra el lote abierto (es de la otra); la primera vez no, que puede venir en la URL.
    let empresaPrevia: string | null = null;
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        if (!empresa) return;
        if (empresaPrevia && empresaPrevia !== empresa) this.cerrar();
        empresaPrevia = empresa;
        this.cargar();
      });
    });
  }

  @HostListener('document:keydown.escape')
  escape(): void {
    if (this.selId() && !this.panel.abierto()) this.cerrar();
  }

  // ── Carga de datos ─────────────────────────────────────────────────────────
  cargar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.cuentasLotes().subscribe({
      next: ls => { this.lotes.set(ls as Lote[]); this.cargando.set(false); this.contarBloqueos(); },
      error: e => { this.cargando.set(false); this.lotes.set([]); this.error.set(mensajeError(e, 'No se pudieron cargar los lotes')); },
    });
    this.cargarPendientes();
  }

  cargarPendientes(): void {
    this.cargandoPendientes.set(true);
    this.api.cuentasBancariasPendientes().pipe(catchError(() => of([]))).subscribe(p => { this.pendientes.set(p as CuentaPendiente[]); this.cargandoPendientes.set(false); });
  }

  /** Cambios de cuenta en bloqueo ahora: se miran los lotes aprobados recientes que traen cambios. */
  private contarBloqueos(): void {
    const candidatos = this.lotes().filter(l => l.estado === 'APROBADO' && Number(l.cambios) > 0).slice(0, 10);
    if (!candidatos.length) { this.enBloqueo.set(0); return; }
    forkJoin(candidatos.map(l => this.api.cuentasLote(l.id).pipe(catchError(() => of(null))))).subscribe(ds => {
      const ahora = Date.now();
      let n = 0;
      for (const d of ds as (DetalleLote | null)[]) {
        for (const c of d?.cuentas ?? []) if (c.bloqueada_hasta && new Date(c.bloqueada_hasta).getTime() > ahora && c.estado === 'ACTIVA') n++;
      }
      this.enBloqueo.set(n);
    });
  }

  // ── Detalle ────────────────────────────────────────────────────────────────
  abrir(id: string): void {
    this.selId.set(id);
    this.tabDetalle.set('cuentas');
    this.filtroEstado.set('');
    this.pedidoDetalle?.unsubscribe();
    this.cargandoDetalle.set(true);
    this.errorDetalle.set(null);
    if (this.detalle()?.id !== id) this.detalle.set(null);
    this.pedidoDetalle = this.api.cuentasLote(id).subscribe({
      next: d => { this.detalle.set(d as DetalleLote); this.cargandoDetalle.set(false); },
      error: e => { this.cargandoDetalle.set(false); this.errorDetalle.set(mensajeError(e, 'No se pudo abrir el lote')); },
    });
    void this.router.navigate([], { relativeTo: this.route, queryParams: { lote: id }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  cerrar(): void {
    if (!this.selId()) return;
    this.selId.set(null);
    this.detalle.set(null);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { lote: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  async aprobar(): Promise<void> {
    const d = this.detalle();
    if (!d || this.ocupado()) return;
    const faltan = Number(d.aprobaciones_requeridas ?? 2) - d.aprobaciones.length;
    const r = await Swal.fire({
      icon: 'question', titleText: `Aprobar el lote ${d.numero}`,
      html: `<p style="font-size:14px;margin:0;text-align:left">${d.validas} cuenta(s)${d.cambios ? `, de ellas <b>${d.cambios} cambio(s) de cuenta</b>` : ''}.
        ${faltan <= 1 ? 'Con esta aprobación las cuentas quedan <b>activas</b>' + (d.cambios ? '; en los cambios la cuenta nueva queda bloqueada para pagos durante el plazo del parámetro y la anterior pasa a inactiva.' : '.')
          : `Faltan ${faltan} aprobaciones: esta es una de ellas.`}</p>`,
      showCancelButton: true, confirmButtonText: 'Aprobar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    await this.accion('aprobar', async () => (await firstValueFrom(this.api.cuentasLoteAprobar(d.id))) as DetalleLote, 'Aprobación registrada');
  }

  async rechazar(): Promise<void> {
    const d = this.detalle();
    if (!d || this.ocupado()) return;
    const r = await Swal.fire({
      icon: 'warning', titleText: `Rechazar el lote ${d.numero}`,
      text: 'Ninguna de sus cuentas queda activa. Para corregir, cargue un lote nuevo.',
      input: 'textarea', inputLabel: 'Motivo (obligatorio, queda en la auditoría)', inputPlaceholder: 'Ej.: el archivo del banco trae cuentas de otra empresa',
      inputValidator: v => (!v?.trim() ? 'Indique el motivo' : null),
      showCancelButton: true, confirmButtonText: 'Rechazar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    await this.accion('rechazar', async () => (await firstValueFrom(this.api.cuentasLoteRechazar(d.id, (r.value as string).trim()))) as DetalleLote, 'Lote rechazado');
  }

  private async accion(nombre: string, fn: () => Promise<DetalleLote>, exito: string): Promise<void> {
    this.ocupado.set(nombre);
    try {
      const d = await fn();
      this.detalle.set(d);
      this.cargar();
      this.ctx.avisarCambios();
      void Swal.fire({ icon: 'success', title: exito, text: d.estado === 'APROBADO' ? `${d.validas} cuenta(s) activas.` : undefined, timer: 1800, showConfirmButton: false });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo', text: mensajeError(e) });
    } finally {
      this.ocupado.set(null);
    }
  }

  descargarErrores(): void {
    const d = this.detalle() ?? this.resultado();
    if (!d?.errores?.length) return;
    const lineas = ['fila;documento;motivo', ...d.errores.map(e => `${e.fila};${e.documento ?? ''};${(e.motivo ?? '').replace(/;/g, ',')}`)];
    descargar(`errores-${d.numero}.csv`, lineas.join('\n') + '\n');
  }

  tercero(id: string): void {
    this.panel.abrir({ tipo: 'tercero', id });
  }

  // ── Carga de un lote (CSV) ─────────────────────────────────────────────────
  plantilla(): void {
    descargar('plantilla-cuentas-beneficiarios.csv',
      'tipo_documento;documento;banco;banco_nombre;tipo_cuenta;numero_cuenta;titular\n'
      + '13;1020000007;001;Banco de Bogotá;AHORROS;4179000001;Nombre del titular\n'
      + '31;900123456;007;Bancolombia;CORRIENTE;01234567890;Proveedor SAS\n');
  }

  alternarCarga(): void {
    this.cargaAbierta.update(v => !v);
    if (!this.cargaAbierta()) this.limpiarCarga();
  }

  limpiarCarga(): void {
    this.archivo.set(null);
    this.previa.set(null);
    this.errorLectura.set(null);
    this.resultado.set(null);
    this.descripcion.set('');
  }

  soltar(ev: DragEvent): void {
    ev.preventDefault();
    this.arrastrando.set(false);
    const f = ev.dataTransfer?.files?.[0];
    if (f) void this.leer(f);
  }

  elegir(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0];
    if (f) void this.leer(f);
    input.value = '';
  }

  /** Lee el CSV en el navegador con las mismas reglas del servidor para mostrarlo antes de enviar. */
  async leer(f: File): Promise<void> {
    this.resultado.set(null);
    this.errorLectura.set(null);
    this.previa.set(null);
    if (!/\.(csv|txt)$/i.test(f.name)) { this.errorLectura.set('El archivo debe ser CSV (separado por «;» o «,»).'); return; }
    this.archivo.set(f);
    if (!this.descripcion()) this.descripcion.set(`Archivo ${f.name}`);
    const texto = (await f.text()).replace(/^﻿/, '');
    const lineas = texto.split(/\r?\n/).filter(l => l.trim());
    if (lineas.length < 2) { this.errorLectura.set('El archivo no trae filas: se espera un encabezado y al menos una fila.'); return; }
    const cab = lineas[0];
    const sep = (cab.match(/;/g)?.length ?? 0) >= (cab.match(/,/g)?.length ?? 0) ? ';' : ',';
    const encabezado = cab.split(sep).map(clave);
    const columnas: Record<string, number> = {};
    for (const [campo, alias] of Object.entries(ALIAS)) {
      const i = alias.map(a => encabezado.indexOf(a)).find(x => x >= 0);
      columnas[campo] = i ?? -1;
    }
    const faltan = REQUERIDAS.filter(c => columnas[c] < 0);
    const val = (c: string[], campo: string) => {
      const i = columnas[campo];
      return i >= 0 && i < c.length ? c[i].trim().replace(/^"|"$/g, '') : '';
    };
    const filas: FilaPrevia[] = lineas.slice(1).map((l, k) => {
      const c = l.split(sep);
      const fila: FilaPrevia = {
        n: k + 1, tipo_documento: val(c, 'tipo_documento') || '13', documento: val(c, 'documento'), banco: val(c, 'banco'), banco_nombre: val(c, 'banco_nombre'),
        tipo_cuenta: val(c, 'tipo_cuenta'), tipo_normalizado: tipoCuenta(val(c, 'tipo_cuenta')), numero_cuenta: val(c, 'numero_cuenta').replace(/[\s-]/g, ''),
        titular: val(c, 'titular'), avisos: [],
      };
      if (!fila.documento.replace(/\D/g, '')) fila.avisos.push('Sin documento');
      if (!fila.banco) fila.avisos.push('Sin código de banco');
      else if (this.bancos().size && !this.bancos().has(fila.banco)) fila.avisos.push(`Banco ${fila.banco} no está en el catálogo`);
      if (!fila.banco_nombre) fila.banco_nombre = this.bancos().get(fila.banco) ?? '';
      if (!fila.tipo_normalizado) fila.avisos.push(`Tipo de cuenta no reconocido: ${fila.tipo_cuenta || '(vacío)'}`);
      if (!/^\d{4,20}$/.test(fila.numero_cuenta)) fila.avisos.push(`Número de cuenta inválido: ${fila.numero_cuenta || '(vacío)'}`);
      return fila;
    });
    // Las primeras filas y, además, las que ya se ven mal (para no esconder el error al final del archivo).
    this.previa.set({ separador: sep, columnas, faltan, filas: [...filas.slice(0, 12), ...filas.slice(12).filter(x => x.avisos.length).slice(0, 20)], total: filas.length, encabezado });
    this.contarAvisos.set(filas.filter(x => x.avisos.length).length);
  }

  readonly contarAvisos = signal(0);

  async enviar(): Promise<void> {
    const f = this.archivo(), p = this.previa();
    if (!f || !p || p.faltan.length || this.enviando()) return;
    this.enviando.set(true);
    try {
      const d = (await firstValueFrom(this.api.cuentasLoteArchivo(f, this.descripcion().trim() || null))) as DetalleLote;
      this.resultado.set(d);
      this.archivo.set(null);
      this.previa.set(null);
      this.cargar();
      this.ctx.avisarCambios();
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se creó el lote', text: mensajeError(e) });
    } finally {
      this.enviando.set(false);
    }
  }

  verResultado(): void {
    const r = this.resultado();
    if (!r) return;
    this.cargaAbierta.set(false);
    this.limpiarCarga();
    this.abrir(r.id);
  }

  // ── Individuales ───────────────────────────────────────────────────────────
  motivoNoAprobarCuenta(c: CuentaPendiente): string | null {
    const yo = this.usuario()?.ref;
    if (yo && yo === c.creado_por_ref) return 'Usted la registró: la aprueban otras personas';
    if (yo && yo === c.aprobado_por_ref) return 'Usted dio la primera aprobación: falta otra persona';
    return null;
  }

  async aprobarCuenta(c: CuentaPendiente): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(c.id);
    try {
      const r = await firstValueFrom(this.api.aprobarCuentaBancaria(c.id));
      void Swal.fire({ icon: 'success', title: r['estado'] === 'ACTIVA' ? 'Cuenta activa' : 'Primera aprobación registrada',
        text: r['estado'] === 'ACTIVA' ? undefined : 'Falta la aprobación de otra persona.', timer: 1800, showConfirmButton: false });
      this.cargarPendientes();
      this.ctx.avisarCambios();
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo aprobar', text: mensajeError(e) });
    } finally {
      this.ocupado.set(null);
    }
  }

  // ── Presentación ───────────────────────────────────────────────────────────
  estadoLote(e: string | null | undefined) {
    return ESTADOS_LOTE[e ?? ''] ?? { texto: e ?? '—', tono: 'neutro' as Tono };
  }

  chipLote(e: string | null | undefined): string {
    return tonoChip(this.estadoLote(e).tono);
  }

  pct(l: { aprobaciones: number | Aprobacion[]; aprobaciones_requeridas: number }): number {
    const n = Array.isArray(l.aprobaciones) ? l.aprobaciones.length : Number(l.aprobaciones ?? 0);
    return Math.min(100, (n / Math.max(1, Number(l.aprobaciones_requeridas ?? 2))) * 100);
  }

  nAprobaciones(l: { aprobaciones: number | Aprobacion[] }): number {
    return Array.isArray(l.aprobaciones) ? l.aprobaciones.length : Number(l.aprobaciones ?? 0);
  }

  enBloqueoAhora(c: CuentaLote): boolean {
    return !!c.bloqueada_hasta && new Date(c.bloqueada_hasta).getTime() > Date.now();
  }

  textoEstadoCuenta(e: string): string {
    return ESTADOS_CUENTA[e]?.texto ?? e;
  }

  /** «29 sept, 07:03 p. m.»: fecha y hora sin año para celdas angostas. */
  corta(iso: string | null | undefined): string {
    return iso ? new Date(iso).toLocaleString('es-CO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
  }

  nombreBanco(codigo: string | null | undefined, nombre: string | null | undefined): string {
    return nombre || this.bancos().get(codigo ?? '') || '';
  }

  tipoDoc(t: string | null | undefined): string {
    return ({ '13': 'CC', '31': 'NIT', '22': 'CE', '41': 'PA', '12': 'TI', '47': 'PEP', '48': 'PPT' } as Record<string, string>)[t ?? ''] ?? (t || '');
  }

  nombreColumna(campo: string): string {
    return ({ tipo_documento: 'Tipo doc.', documento: 'Documento', banco: 'Banco', banco_nombre: 'Nombre del banco', tipo_cuenta: 'Tipo de cuenta',
      numero_cuenta: 'Número de cuenta', titular: 'Titular' } as Record<string, string>)[campo] ?? campo;
  }

  readonly camposPrevia = Object.keys(ALIAS);
}
