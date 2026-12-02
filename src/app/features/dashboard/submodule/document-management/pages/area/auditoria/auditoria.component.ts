import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatTabsModule } from '@angular/material/tabs';

import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import { BadgeCelda, ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import {
  AuditoriaService, ColumnaExigida, EventoBitacora, FilaMatriz, FiltrosBitacora, FiltrosMatriz, Huerfano, OpcionesAuditoria, PorGrupo, PorTipo, Tablero,
} from './auditoria.service';
import { PersonaAuditoriaDialog } from './persona-auditoria.dialog';
import { AuditoriaSevenetComponent } from '../sevenet/auditoria-sevenet.component';
import { SevenetService } from '../sevenet/sevenet.service';
import { ClaveCelda, FiltroOrigen, badgeCelda, claveCelda, coberturaPorId, pctCubierto } from '../sevenet/sevenet.util';

const LIMITE = 50;
const CONSULTANDO: BadgeCelda = { texto: 'Consultando…', tono: 'neutro' };
const CELDA: Record<string, BadgeCelda> = {
  OK: { texto: 'Sí', tono: 'ok' }, SIN_ASIGNAR: { texto: 'Sin asignar', tono: 'warn' }, FALTA: { texto: 'Falta', tono: 'danger' },
};
const ACCIONES: Record<string, string> = {
  SUBIDA: 'Subió un documento', ASIGNACION: 'Asignó a un contrato', NOVEDAD_CREADA: 'Reportó una novedad', NOVEDAD_ESTADO: 'Cambió una novedad',
};
const MOTIVOS: Record<string, string> = { NO_EN_CONTRATACION: 'No está en contratación', NO_ES_CEDULA: 'El dueño no es una cédula' };

/** Auditoría de cumplimiento: quién tiene qué de lo exigido, por contrato. */
@Component({
  selector: 'app-area-auditoria',
  standalone: true,
  imports: [FormsModule, MatAutocompleteModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, MatTabsModule, TablaEstandarComponent,
    AuditoriaSevenetComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './auditoria.component.html',
  styleUrl: './auditoria.component.css',
})
export class AuditoriaComponent implements OnInit {
  private readonly api = inject(AuditoriaService);
  private readonly dialog = inject(MatDialog);
  private readonly sevenet = inject(SevenetService);

  filtros: FiltrosMatriz = { situacion: 'ACTIVOS' };
  filtroEmpresa = signal('');
  readonly opciones = signal<OpcionesAuditoria | null>(null);
  readonly empresasFiltradas = computed(() => {
    const t = this.filtroEmpresa().trim().toLowerCase();
    const todas = this.opciones()?.empresas ?? [];
    return (t ? todas.filter(e => e.toLowerCase().includes(t)) : todas).slice(0, 40);
  });

  // Matriz
  readonly exigidas = signal<ColumnaExigida[]>([]);
  readonly filas = signal<FilaMatriz[]>([]);
  readonly cargando = signal(false);
  readonly exportando = signal(false);
  readonly error = signal<string | null>(null);
  readonly siguiente = signal<number | null>(null);
  readonly total = signal<number | null>(null);
  readonly parcial = signal(false);
  readonly idFila = (f: FilaMatriz) => f.procesoId;

  // Origen: TuApo (ms-documents), Sevenet (cobertura de ms-sevenet por cédula) o los dos.
  readonly origen = signal<FiltroOrigen>('TUAPO');
  /** cédula → id de tipo de TuApo → documentos en Sevenet. Una cédula sin entrada aún no se ha consultado. */
  readonly coberturaSv = signal<Record<string, Record<number, number>>>({});
  /** «propuesto» mientras no haya mapeos de tipos aprobados: lo de Sevenet sale como provisional. */
  readonly mapeoSv = signal<'aprobado' | 'propuesto' | null>(null);
  readonly cargandoSv = signal(false);
  readonly errorSv = signal<string | null>(null);

  /** Claves de cada celda exigida de una fila con el origen elegido; null si Sevenet aún no respondió por esa cédula. */
  private clavesFila(f: FilaMatriz): ClaveCelda[] | null {
    const o = this.origen();
    const sv = o === 'TUAPO' ? {} : this.coberturaSv()[f.cedula];
    if (!sv) return null;
    return this.exigidas().map(c => claveCelda(o, f.celdas[c.id]?.estado, sv[c.id] ?? 0));
  }

  readonly columnas = computed<ColumnaTabla<FilaMatriz>[]>(() => {
    const o = this.origen();
    const sv = this.coberturaSv();
    const provisional = this.mapeoSv() === 'propuesto';
    const conSevenet = o !== 'TUAPO';
    const pct = (f: FilaMatriz): number | null => {
      if (!conSevenet) return f.pct;
      const k = this.clavesFila(f);
      return k ? pctCubierto(k) : null;
    };
    const faltan = (f: FilaMatriz): number | null => {
      if (!conSevenet) return f.faltan;
      const k = this.clavesFila(f);
      return k ? k.filter(x => x === 'FALTA').length : null;
    };
    return [
      { id: 'persona', header: 'Persona', valor: f => f.nombre || f.cedula, tarjeta: 'titulo', minAncho: '200px' },
      { id: 'cedula', header: 'Cédula', valor: f => f.cedula, tarjeta: 'subtitulo' },
      { id: 'pct', header: o === 'AMBOS' ? 'Cumple (con Sevenet)' : o === 'SEVENET' ? 'Cumple en Sevenet' : 'Cumple', valor: f => pct(f),
        formato: f => (pct(f) == null ? '…' : `${pct(f)} %`), align: 'right', tarjeta: 'badge',
        badge: f => { const p = pct(f); return p == null ? CONSULTANDO : { texto: `${p} %`, tono: p === 100 ? 'ok' : p >= 70 ? 'warn' : 'danger' }; } },
      { id: 'faltan', header: o === 'SEVENET' ? 'Faltan en Sevenet' : o === 'AMBOS' ? 'Faltan en ambos' : 'Faltan', valor: f => faltan(f), align: 'right' },
      ...(o === 'AMBOS' ? [{ id: 'cumpleTuapo', header: 'Cumple (solo TuApo)', valor: (f: FilaMatriz) => f.pct,
        formato: (f: FilaMatriz) => `${f.pct} %`, align: 'right' as const, prioridad: 2 as const }] : []),
      { id: 'sinAsignar', header: 'Sin asignar', valor: f => f.sinAsignar, align: 'right', prioridad: 2 },
      { id: 'contrato', header: 'Contrato', valor: f => f.codigoContrato ?? '', prioridad: 2 },
      { id: 'empresa', header: 'Empresa usuaria', valor: f => f.empresaUsuaria ?? '', prioridad: 3, minAncho: '220px' },
      { id: 'oficina', header: 'Oficina', valor: f => f.oficina ?? '', prioridad: 2 },
      { id: 'ingreso', header: 'Ingreso', valor: f => f.fechaIngreso ?? '', prioridad: 3 },
      ...this.exigidas().map((c): ColumnaTabla<FilaMatriz> => ({
        id: `t${c.id}`, header: c.nombre, prioridad: 3, tarjeta: 'oculto', minAncho: conSevenet ? '130px' : '110px',
        valor: f => this.badgeExigida(f, c.id, o, sv, provisional)?.texto ?? '',
        badge: f => this.badgeExigida(f, c.id, o, sv, provisional),
      })),
    ];
  });

  private badgeExigida(f: FilaMatriz, tipoId: number, o: FiltroOrigen, sv: Record<string, Record<number, number>>,
    provisional: boolean): BadgeCelda | null {
    const tuapo = f.celdas[tipoId]?.estado;
    if (o === 'TUAPO') return CELDA[tuapo] ?? null;
    const fila = sv[f.cedula];
    if (!fila) return tuapo === 'OK' && o === 'AMBOS' ? badgeCelda(o, 'OK_TUAPO', 0) : CONSULTANDO;
    const n = fila[tipoId] ?? 0;
    return badgeCelda(o, claveCelda(o, tuapo, n), n, provisional);
  }

  // Tablero
  readonly tablero = signal<Tablero | null>(null);
  readonly cargandoTablero = signal(false);
  readonly errorTablero = signal<string | null>(null);
  readonly columnasTipo: ColumnaTabla<PorTipo>[] = [
    { id: 'nombre', header: 'Tipo exigido', valor: t => t.nombre, tarjeta: 'titulo' },
    { id: 'pct', header: 'Cumple', valor: t => t.pct, formato: t => `${t.pct} %`, align: 'right' },
    { id: 'faltan', header: 'Faltan', valor: t => t.faltan, align: 'right' },
    { id: 'sinAsignar', header: 'Sin asignar', valor: t => t.sinAsignar, align: 'right' },
    { id: 'ok', header: 'Tienen', valor: t => t.ok, align: 'right', prioridad: 2 },
  ];
  readonly columnasGrupo: ColumnaTabla<PorGrupo>[] = [
    { id: 'nombre', header: 'Nombre', valor: g => g.nombre, tarjeta: 'titulo' },
    { id: 'contratos', header: 'Contratos', valor: g => g.contratos, align: 'right' },
    { id: 'completos', header: 'Completos', valor: g => g.completos, align: 'right' },
    { id: 'pct', header: 'Cumple', valor: g => g.pct, formato: g => `${g.pct} %`, align: 'right' },
  ];

  // Huérfanos: solo se detectan
  readonly huerfanos = signal<Huerfano[]>([]);
  readonly cargandoHuerfanos = signal(false);
  readonly errorHuerfanos = signal<string | null>(null);
  readonly siguienteHuerfano = signal<string | null>(null);
  readonly revisadosHuerfanos = signal(0);
  private huerfanosPedidos = false;
  readonly idHuerfano = (h: Huerfano) => h.owner;
  readonly columnasHuerfano: ColumnaTabla<Huerfano>[] = [
    { id: 'owner', header: 'Dueño registrado', valor: h => h.owner, tarjeta: 'titulo' },
    { id: 'motivo', header: 'Por qué', valor: h => MOTIVOS[h.motivo] ?? h.motivo, tarjeta: 'subtitulo' },
    { id: 'documentos', header: 'Documentos', valor: h => h.documentos, align: 'right' },
    { id: 'ultimo', header: 'Último documento', valor: h => h.ultimoDocumentoId, prioridad: 2 },
    { id: 'tipo', header: 'Tipo', valor: h => h.ultimoTipo ?? '', prioridad: 2 },
  ];

  // Bitácora
  filtrosBitacora: FiltrosBitacora = {};
  readonly acciones = Object.entries(ACCIONES);
  readonly eventos = signal<EventoBitacora[]>([]);
  readonly cargandoBitacora = signal(false);
  readonly errorBitacora = signal<string | null>(null);
  readonly siguienteEvento = signal<number | null>(null);
  private bitacoraPedida = false;
  readonly idEvento = (e: EventoBitacora) => e.id;
  readonly columnasEvento: ColumnaTabla<EventoBitacora>[] = [
    { id: 'en', header: 'Fecha', valor: e => new Date(e.en), formato: e => new Date(e.en).toLocaleString('es-CO') },
    { id: 'accion', header: 'Qué hizo', valor: e => ACCIONES[e.accion] ?? e.accion, tarjeta: 'titulo' },
    { id: 'actor', header: 'Quién', valor: e => e.actorNombre ?? e.actor, tarjeta: 'subtitulo' },
    { id: 'cedula', header: 'Persona', valor: e => e.cedula ?? '' },
    { id: 'tipo', header: 'Tipo', valor: e => e.tipo ?? '', prioridad: 2 },
    { id: 'detalle', header: 'Detalle', valor: e => e.detalle ?? '', prioridad: 3 },
  ];

  ngOnInit(): void {
    this.api.opciones().subscribe({ next: o => this.opciones.set(o), error: () => this.opciones.set(null) });
    this.consultar();
  }

  consultar(): void {
    this.filas.set([]);
    this.siguiente.set(null);
    this.total.set(null);
    this.tablero.set(null);
    this.cargarMatriz(null);
  }

  verMas(): void { this.cargarMatriz(this.siguiente()); }

  cambiarOrigen(o: FiltroOrigen): void {
    this.origen.set(o);
    if (o !== 'TUAPO') this.pedirCobertura(this.filas().map(f => f.cedula));
  }

  /** Cobertura de Sevenet para las cédulas que aún no se han consultado (de a 100 por petición). */
  pedirCobertura(cedulas: string[]): void {
    const ya = this.coberturaSv();
    const faltan = [...new Set(cedulas.filter(c => c && !(c in ya)))];
    if (!faltan.length) return;
    this.errorSv.set(null);
    for (let i = 0; i < faltan.length; i += 100) {
      const lote = faltan.slice(i, i + 100);
      this.cargandoSv.set(true);
      this.sevenet.cobertura(lote).subscribe({
        next: r => {
          const porId = coberturaPorId(r.porCedula, r.tipos);
          if (r.mapeo) this.mapeoSv.set(r.mapeo);
          this.coberturaSv.update(m => {
            const x = { ...m };
            for (const c of lote) x[c] = porId[c] ?? {};
            return x;
          });
          this.cargandoSv.set(false);
        },
        error: e => {
          this.errorSv.set(e?.status === 403 ? 'Tu rol no tiene acceso a Sevenet: la matriz muestra solo lo de TuApo.'
            : 'No se pudo consultar Sevenet para estas personas.');
          this.cargandoSv.set(false);
        },
      });
    }
  }

  reintentarSevenet(): void { this.pedirCobertura(this.filas().map(f => f.cedula)); }

  abrir(f: FilaMatriz): void {
    this.dialog.open(PersonaAuditoriaDialog, {
      data: { cedula: f.cedula, nombre: f.nombre, procesoId: f.procesoId }, width: '820px', maxWidth: '96vw',
    }).afterClosed().subscribe(cambio => { if (cambio) this.consultar(); });
  }

  exportar(): void {
    this.exportando.set(true);
    this.api.exportar(this.filtros).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const enlace = document.createElement('a');
        enlace.href = url;
        enlace.download = 'auditoria-documental.csv';
        enlace.click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        this.exportando.set(false);
      },
      error: () => { this.error.set('No se pudo exportar. Intenta de nuevo.'); this.exportando.set(false); },
    });
  }

  alCambiarPestana(i: number): void {
    if (i === 1 && !this.tablero() && !this.cargandoTablero()) this.cargarTablero();
    if (i === 2 && !this.huerfanosPedidos) { this.huerfanosPedidos = true; this.cargarHuerfanos(); }
    if (i === 3 && !this.bitacoraPedida) { this.bitacoraPedida = true; this.consultarBitacora(); }
  }

  cargarTablero(): void {
    this.cargandoTablero.set(true);
    this.errorTablero.set(null);
    this.api.tablero(this.filtros).subscribe({
      next: t => { this.tablero.set(t); this.cargandoTablero.set(false); },
      error: e => { this.errorTablero.set(e?.error?.message ?? 'No se pudo calcular el tablero.'); this.cargandoTablero.set(false); },
    });
  }

  cargarHuerfanos(): void {
    this.cargandoHuerfanos.set(true);
    this.errorHuerfanos.set(null);
    this.api.huerfanos(this.siguienteHuerfano(), 100).subscribe({
      next: p => {
        this.huerfanos.update(h => [...h, ...p.items]);
        this.siguienteHuerfano.set(p.siguiente);
        this.revisadosHuerfanos.update(n => n + p.revisados);
        this.cargandoHuerfanos.set(false);
      },
      error: e => { this.errorHuerfanos.set(e?.error?.message ?? 'No se pudieron revisar los dueños.'); this.cargandoHuerfanos.set(false); },
    });
  }

  consultarBitacora(): void {
    this.eventos.set([]);
    this.siguienteEvento.set(null);
    this.cargarBitacora(null);
  }

  cargarBitacora(cursor: number | null): void {
    this.cargandoBitacora.set(true);
    this.errorBitacora.set(null);
    this.api.bitacora(this.filtrosBitacora, cursor, 100).subscribe({
      next: p => {
        this.eventos.update(v => [...v, ...p.items]);
        this.siguienteEvento.set(p.siguiente);
        this.cargandoBitacora.set(false);
      },
      error: e => { this.errorBitacora.set(e?.error?.message ?? 'No se pudo cargar la bitácora.'); this.cargandoBitacora.set(false); },
    });
  }

  private cargarMatriz(cursor: number | null): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.matriz(this.filtros, cursor, LIMITE).subscribe({
      next: m => {
        this.exigidas.set(m.columnas);
        this.filas.update(f => [...f, ...m.items]);
        if (this.origen() !== 'TUAPO') this.pedirCobertura(m.items.map(x => x.cedula));
        this.siguiente.set(m.siguiente);
        this.parcial.set(m.parcial);
        if (m.total != null) this.total.set(m.total);
        this.cargando.set(false);
      },
      error: e => {
        this.error.set(e?.error?.message ?? 'No se pudo cargar la matriz. Intenta de nuevo.');
        this.cargando.set(false);
      },
    });
  }
}
