import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute, Router } from '@angular/router';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { ESTADOS_SESION, MODOS, NIVELES, textoArea, textoModo } from '../../models/vr.catalogo';
import { EstadoSesion, FiltroHistorial, PersonaVr, SesionResumen } from '../../models/vr.models';
import { VrBuscarPersona } from '../../components/buscar-persona';
import { VrEncabezado } from '../../components/vr-encabezado';
import { VrService, mensajeError } from '../../services/vr.service';

const POR_PAGINA = 50;

/** Historial de sesiones (paginado en ms-vr) y vinculación de sesiones offline. */
@Component({
  selector: 'app-vr-historial',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, MatIconModule, VrEncabezado, VrBuscarPersona, ...TABLA_ESTANDAR],
  template: `
    <div class="vr-pagina">
      <app-vr-encabezado subtitulo="Todas las sesiones, de contratación y offline" />

      <form class="vr-panel hs-filtros" (ngSubmit)="aplicar()">
        <label class="vr-campo"><span>Desde</span><input class="vr-input" type="date" name="desde" [(ngModel)]="f.desde" /></label>
        <label class="vr-campo"><span>Hasta</span><input class="vr-input" type="date" name="hasta" [(ngModel)]="f.hasta" /></label>
        <label class="vr-campo hs-ancho"><span>Persona (nombre o cédula)</span><input class="vr-input" type="search" name="persona" [(ngModel)]="f.persona" /></label>
        <label class="vr-campo"><span>Visor</span>
          <select class="vr-select" name="visor" [(ngModel)]="f.visor">
            <option [ngValue]="null">Todos</option>
            @for (v of vr.visores(); track v.id) { <option [ngValue]="v.id">{{ v.nombre }}</option> }
          </select></label>
        <label class="vr-campo"><span>Modo</span>
          <select class="vr-select" name="modo" [(ngModel)]="f.modo">
            <option value="">Todos</option>
            @for (m of modos; track m.valor) { <option [value]="m.valor">{{ m.texto }}</option> }
          </select></label>
        <label class="vr-campo"><span>Estado</span>
          <select class="vr-select" name="estado" [(ngModel)]="f.estado">
            <option value="">Todos</option>
            @for (e of estados; track e) { <option [value]="e">{{ textoEstado(e) }}</option> }
          </select></label>
        <label class="vr-campo"><span>Aprobado</span>
          <select class="vr-select" name="aprobado" [(ngModel)]="f.aprobado">
            <option value="">Todos</option><option value="true">Sí</option><option value="false">No</option>
          </select></label>
        <div class="hs-botones">
          <button type="button" class="vr-btn" (click)="limpiar()"><mat-icon>filter_alt_off</mat-icon>Limpiar</button>
          <button type="submit" class="vr-btn vr-btn--primario"><mat-icon>search</mat-icon>Buscar</button>
        </div>
      </form>

      @if (vinculando(); as s) {
        <section class="vr-panel hs-vincular" aria-label="Vincular sesión">
          <h2><mat-icon>link</mat-icon>Vincular sesión offline del {{ fecha(s.creada_en) }} ({{ s.visor_nombre || 'visor' }}, código {{ s.codigo_candidato || '—' }})</h2>
          <app-vr-buscar-persona [permitirInvitado]="true" (elegida)="vincular(s, $event)" />
          <button type="button" class="vr-btn vr-btn--chico" (click)="vinculando.set(null)"><mat-icon>close</mat-icon>Cancelar</button>
        </section>
      }

      @if (error(); as e) { <div class="vr-aviso vr-tono-danger" role="alert"><mat-icon>error</mat-icon>{{ e }}</div> }

      <app-tabla-estandar id="vr-historial" titulo="Historial de sesiones VR" modulo="Realidad Virtual" entidad="sesión VR"
        [datos]="filas()" [columnas]="columnas" [filaId]="idFila" [cargando]="cargando()"
        [totalServidor]="total()" [paginaServidor]="pagina()" [filasPorPagina]="porPagina()" [opcionesPorPagina]="[25, 50, 100, 200]"
        [busqueda]="false" [seleccionable]="false" vacio="No hay sesiones con esos filtros."
        (paginaCambio)="cambiarPagina($event)" (filaClick)="abrir($event)">
        <ng-template tablaAcciones let-s>
          @if (!s.persona_id && s.estado === 'COMPLETADA' && vr.puedeOperar()) {
            <button type="button" class="vr-btn vr-btn--chico vr-btn--warn" (click)="vinculando.set(s); $event.stopPropagation()"><mat-icon>link</mat-icon>Vincular</button>
          }
        </ng-template>
      </app-tabla-estandar>
    </div>
  `,
  styleUrls: ['../../vr-comun.css'],
  styles: [`
    .hs-filtros { display: grid; gap: 12px; grid-template-columns: repeat(auto-fill, minmax(min(170px, 100%), 1fr)); align-items: end; }
    .hs-ancho { grid-column: span 2; }
    @media (max-width: 560px) { .hs-ancho { grid-column: auto; } }
    .hs-botones { display: flex; gap: 8px; grid-column: 1 / -1; justify-content: flex-end; flex-wrap: wrap; }
    .hs-vincular { display: flex; flex-direction: column; gap: 12px; border: 2px solid var(--warn-border); }
  `],
})
export class VrHistorial implements OnInit, OnDestroy {
  readonly vr = inject(VrService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private snack = inject(MatSnackBar);

  readonly modos = MODOS;
  readonly estados = Object.keys(ESTADOS_SESION) as EstadoSesion[];
  f: Omit<FiltroHistorial, 'page' | 'size'> = { desde: '', hasta: '', persona: '', visor: null, modo: '', estado: '', aprobado: '' };

  readonly filas = signal<SesionResumen[]>([]);
  readonly total = signal(0);
  readonly pagina = signal(0);
  readonly porPagina = signal(POR_PAGINA);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly vinculando = signal<SesionResumen | null>(null);

  readonly idFila = (s: SesionResumen) => s.id;
  readonly columnas: ColumnaTabla<SesionResumen>[] = [
    { id: 'fecha', header: 'Fecha', valor: s => new Date(s.creada_en), formato: s => this.fecha(s.creada_en), tarjeta: 'meta', minAncho: '140px' },
    { id: 'persona', header: 'Persona', tarjeta: 'titulo', minAncho: '180px',
      valor: s => s.persona_nombre ?? `Sin vincular (código ${s.codigo_candidato ?? '—'})`,
      formato: s => s.persona_nombre ?? `Sin vincular · código ${s.codigo_candidato ?? '—'}` },
    { id: 'documento', header: 'Documento', valor: s => s.numero_documento, formato: s => s.numero_documento ?? '—', prioridad: 2, tarjeta: 'subtitulo' },
    { id: 'visor', header: 'Visor', valor: s => s.visor_nombre, formato: s => s.visor_nombre ?? '—', prioridad: 3 },
    { id: 'modo', header: 'Modo', valor: s => textoModo(s.modo), formato: s => `${textoModo(s.modo)}${s.area ? ' · ' + textoArea(s.area) : ''}`, prioridad: 2 },
    { id: 'origen', header: 'Origen', valor: s => s.origen === 'VISOR' ? 'Offline (visor)' : 'Tablet', prioridad: 3 },
    { id: 'estado', header: 'Estado', align: 'center', tarjeta: 'badge', valor: s => this.textoEstado(s.estado),
      badge: s => ({ texto: this.textoEstado(s.estado), tono: ESTADOS_SESION[s.estado]?.tono ?? 'neutro' }) },
    { id: 'total', header: 'Puntaje', align: 'right', valor: s => s.total,
      formato: s => s.total == null || s.modo === 'Cargo' ? '—' : `${s.total.toFixed(1)}${s.discrepancia ? ' ⚠' : ''}` },
    { id: 'nivel', header: 'Nivel', align: 'center', prioridad: 2, valor: s => s.nivel ? NIVELES[s.nivel].texto : null,
      badge: s => s.nivel && s.modo !== 'Cargo' ? { texto: NIVELES[s.nivel].texto, tono: NIVELES[s.nivel].tono } : null, formato: () => '—' },
    { id: 'aprobado', header: 'Aprobado', align: 'center', valor: s => s.aprobado == null ? null : s.aprobado ? 'Sí' : 'No',
      badge: s => s.aprobado ? { texto: 'Sí', tono: 'ok', icono: 'verified' } : null, formato: s => s.aprobado === false ? 'No' : '—' },
  ];

  ngOnInit(): void {
    // El chip de contratación llega con ?persona=<documento>.
    this.f.persona = this.route.snapshot.queryParamMap.get('persona') ?? '';
    this.vr.usar();
    this.cargar();
  }
  ngOnDestroy(): void { this.vr.soltar(); }

  aplicar(): void { this.pagina.set(0); this.cargar(); }
  limpiar(): void { this.f = { desde: '', hasta: '', persona: '', visor: null, modo: '', estado: '', aprobado: '' }; this.aplicar(); }

  cambiarPagina(e: { pagina: number; porPagina: number }): void {
    this.pagina.set(e.pagina);
    this.porPagina.set(e.porPagina || POR_PAGINA);
    this.cargar();
  }

  cargar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.vr.api.historial({ ...this.f, page: this.pagina(), size: this.porPagina() }).subscribe({
      next: p => { this.filas.set(p.filas); this.total.set(p.total); this.cargando.set(false); },
      error: e => { this.cargando.set(false); this.error.set(mensajeError(e, 'No se pudo cargar el historial.')); },
    });
  }

  abrir(s: SesionResumen): void {
    const vivo = s.estado === 'ASIGNADA' || s.estado === 'EN_CURSO';
    this.router.navigate(['/dashboard/realidad-virtual/sesiones', s.id, ...(vivo ? [] : ['resultado'])]);
  }

  vincular(s: SesionResumen, p: PersonaVr): void {
    this.vr.api.vincular(s.id, p.numero_documento && !p.invitado ? { persona_id: p.id, numero_documento: p.numero_documento } : { persona_id: p.id }).subscribe({
      next: () => { this.vinculando.set(null); this.snack.open(`Sesión vinculada a ${p.nombres} ${p.apellidos ?? ''}`, 'OK', { duration: 4000 }); this.cargar(); },
      error: e => this.snack.open(mensajeError(e, 'No se pudo vincular.'), 'OK', { duration: 5000 }),
    });
  }

  textoEstado(e: EstadoSesion): string { return ESTADOS_SESION[e]?.texto ?? e; }
  fecha(t: string): string {
    return new Date(t).toLocaleString('es-CO', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
}
