import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

import { FincoreContexto } from '../../core/fincore-contexto.service';
import { EstadoApi, UltimaPeticion, aniosRecientes, descargarComo } from '../../core/estado-api.service';
import { cifra, fechaCorta, fechaHora, hoyIso, pesos } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';
import { LibrosOficiales } from './libros-oficiales';

const TAXONOMIAS: [string, string][] = [['G1-IND', 'NIIF plenas · individuales (10)'], ['G1-SEP', 'NIIF plenas · separados (20)'], ['G1-CON', 'NIIF plenas · consolidados (30)'],
  ['G1-COM', 'NIIF plenas · combinados (35)'], ['G2-IND', 'NIIF Pymes · individuales (40)'], ['G2-SEP', 'NIIF Pymes · separados (50)'], ['G2-CON', 'NIIF Pymes · consolidados (60)'],
  ['G2-COM', 'NIIF Pymes · combinados (65)'], ['G3', 'Contabilidad simplificada · Grupo 3 (70)']];

/** Exportes de auditoría (libro diario, mayor, SAF-T) y mapeo a la taxonomía XBRL de la Supersociedades. */
@Component({
  selector: 'app-fin-exportes-auditoria',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, LibrosOficiales],
  templateUrl: './exportes-auditoria.html',
  styleUrls: ['../../styles/fin-comun.css', '../estado-comun.css'],
})
export class ExportesAuditoria {
  private api = inject(EstadoApi);
  private route = inject(ActivatedRoute);
  readonly ctx = inject(FincoreContexto);
  readonly anios = aniosRecientes(4);
  readonly taxonomias = TAXONOMIAS;
  readonly cifra = cifra;
  readonly pesos = pesos;
  readonly fechaHora = fechaHora;
  readonly fecha = fechaCorta;

  readonly desde = signal(`${new Date().getFullYear()}-01-01`);
  readonly hasta = signal(hoyIso());
  readonly anio = signal(+(this.route.snapshot.queryParamMap.get('anio') ?? new Date().getFullYear()));
  readonly perDesde = signal(1);
  readonly perHasta = signal(12);
  readonly taxonomia = signal('G2-IND');
  readonly xbrl = signal<Record<string, any> | null>(null);
  readonly registro = signal<Record<string, any>[]>([]);
  readonly ocupado = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly vacioRegistro = signal('Cargando…');
  private turnoXbrl = new UltimaPeticion();

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => { if (empresa) this.cargarRegistro(); });
    });
  }

  cargarRegistro(): void {
    this.api.registroExportes().subscribe({
      next: r => { this.registro.set(r); this.vacioRegistro.set('Sin exportes todavía.'); },
      error: e => { this.registro.set([]); this.vacioRegistro.set(mensajeError(e, 'No se pudo leer el registro de exportes')); },
    });
  }

  private async bajar(clave: string, f: () => Promise<void>): Promise<void> {
    this.ocupado.set(clave);
    this.error.set(null);
    try { await f(); this.cargarRegistro(); } catch (e) { this.error.set(mensajeError(e)); } finally { this.ocupado.set(null); }
  }

  diario(): void { void this.bajar('diario', () => descargarComo(this.api.libroDiario(this.desde(), this.hasta()), `libro-diario-${this.desde()}-${this.hasta()}.csv`)); }
  mayor(): void { void this.bajar('mayor', () => descargarComo(this.api.libroMayor(this.anio(), this.perDesde(), this.perHasta()), `libro-mayor-${this.anio()}.csv`)); }
  saft(): void { void this.bajar('saft', () => descargarComo(this.api.saft(this.desde(), this.hasta()), `saf-t-${this.desde()}-${this.hasta()}.xml`)); }

  cambiarTaxonomia(t: string): void { this.taxonomia.set(t); this.olvidarXbrl(); }
  cambiarAnio(a: number): void { this.anio.set(a); this.olvidarXbrl(); }
  /** Los períodos del mayor van de 1 a 13 (el 13 es el de cierre). */
  periodoValido(v: number): number { return Math.min(13, Math.max(1, Math.trunc(v) || 1)); }

  /** El mapeo mostrado (y su botón de descarga) es de una taxonomía y un año: al cambiarlos deja de valer. */
  private olvidarXbrl(): void {
    this.turnoXbrl.nueva();
    this.xbrl.set(null);
    if (this.ocupado() === 'xbrl') this.ocupado.set(null);
  }

  verXbrl(): void {
    const vale = this.turnoXbrl.nueva();
    this.ocupado.set('xbrl');
    this.error.set(null);
    this.api.xbrl(this.taxonomia(), this.anio()).subscribe({
      next: x => { if (vale()) { this.xbrl.set(x); this.ocupado.set(null); } },
      error: e => { if (vale()) { this.error.set(mensajeError(e)); this.ocupado.set(null); } },
    });
  }

  csvXbrl(vistaPrevia: boolean): void {
    void this.bajar('xbrl-csv', () => descargarComo(this.api.xbrlCsv(this.taxonomia(), this.anio(), vistaPrevia),
      `${vistaPrevia ? 'VISTA-PREVIA-' : ''}xbrl-${this.taxonomia()}-${this.anio()}.csv`));
  }
}
