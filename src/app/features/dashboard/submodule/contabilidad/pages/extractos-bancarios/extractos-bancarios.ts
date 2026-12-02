import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription } from 'rxjs';
import Swal from 'sweetalert2';
import { FinEscrituraDirective } from '../../components/escritura/fin-escritura.directive';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { cifra, hoyIso, pesos } from '../../core/formato';
import {
  CargaExtracto, ConectorCuenta, MovimientoPrevio, PlantillaBancaria, PreviaExtracto, ResumenSugerencias, dia, leerCapacidades, num, si,
  textoCuenta, tipoCuentaTexto,
} from '../../core/bancos.models';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';

interface Resultado { origen: 'ARCHIVO' | 'API'; nombre: string | null; r: CargaExtracto; sugerencias: ResumenSugerencias | null; errorSugerencias: string | null }

const POR_PAGINA = 100;

/**
 * Carga de extractos [TES · informe §6.2]: el archivo del banco se lee primero en vista previa (no guarda nada) para ver qué
 * movimientos son nuevos y cuáles ya estaban; luego se carga (idempotente: repetir el mismo archivo no duplica) y el servidor
 * genera las sugerencias de conciliación, que una persona revisa en «Conciliación con sugerencias». Las cuentas con conector
 * de API traen los movimientos directamente del banco por rango de fechas.
 */
@Component({
  selector: 'app-fin-extractos-bancarios',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FinEscrituraDirective, RouterLink, MatIconModule, MatTooltipModule],
  templateUrl: './extractos-bancarios.html',
  styleUrls: ['../../styles/fin-comun.css', '../../styles/bancos-comun.css', './extractos-bancarios.css'],
})
export class ExtractosBancarios {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private archivoInput = viewChild<ElementRef<HTMLInputElement>>('archivoInput');

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly dia = dia;
  readonly tipoCuenta = tipoCuentaTexto;
  readonly textoCuenta = textoCuenta;
  readonly rutaConciliacion = '/dashboard/contabilidad/conciliacion-sugerida';

  // ── Cuenta ─────────────────────────────────────────────────────────────────
  readonly cuentas = signal<ConectorCuenta[]>([]);
  readonly cargandoCuentas = signal(true);
  readonly errorCuentas = signal<string | null>(null);
  readonly cuentaId = signal('');
  readonly cuenta = computed(() => this.cuentas().find(c => c.id === this.cuentaId()) ?? null);
  readonly capacidades = computed(() => leerCapacidades(this.cuenta()?.capacidades));
  private cuentaPedida: string | null = null;

  // ── Plantillas de importación (opcional) ───────────────────────────────────
  readonly plantillas = signal<PlantillaBancaria[]>([]);
  /** Plantillas de importación usables para extractos y recaudos de este banco, una por código; si no hay, el selector no aparece. */
  readonly plantillasExtracto = computed(() => {
    const banco = this.cuenta()?.banco_codigo ?? null;
    const usables = this.plantillas().filter(p => !!p.codigo && (p.familia ?? '').toUpperCase() === 'IMPORTACION' && ['EXTRACTO', 'RECAUDO'].includes((p.uso ?? '').toUpperCase())
      // Asobancaria es un estándar: el recaudo no depende del banco de la cuenta.
      && si(p.usable) && ((p.uso ?? '').toUpperCase() === 'RECAUDO' || !p.banco_codigo || !banco || p.banco_codigo === banco));
    return usables.filter((p, i) => usables.findIndex(x => x.codigo === p.codigo) === i);
  });
  readonly plantillaSel = signal('');

  // ── Archivo y vista previa ─────────────────────────────────────────────────
  readonly archivo = signal<File | null>(null);
  readonly arrastrando = signal(false);
  readonly leyendo = signal(false);
  readonly previa = signal<PreviaExtracto | null>(null);
  readonly errorPrevia = signal<string | null>(null);
  readonly soloNuevas = signal(false);
  readonly pagina = signal(0);
  readonly cargandoArchivo = signal(false);
  readonly resultado = signal<Resultado | null>(null);
  private lectura?: Subscription;

  // ── Movimientos por API ────────────────────────────────────────────────────
  readonly desde = signal(primeroDelMes());
  readonly hasta = signal(hoyIso());
  readonly sincronizando = signal(false);

  readonly movimientos = computed<MovimientoPrevio[]>(() => {
    const p = this.previa();
    if (!p) return [];
    return this.soloNuevas() ? p.movimientos.filter(m => m.nueva) : p.movimientos;
  });
  readonly paginas = computed(() => Math.max(1, Math.ceil(this.movimientos().length / POR_PAGINA)));
  readonly movimientosPagina = computed(() => {
    const i = Math.min(this.pagina(), this.paginas() - 1) * POR_PAGINA;
    return this.movimientos().slice(i, i + POR_PAGINA);
  });
  /** De todo el archivo: el servidor calcula los totales porque la vista solo trae las primeras filas. */
  readonly totalesPrevia = computed(() => ({ entradas: this.previa()?.entradas ?? 0, salidas: this.previa()?.salidas ?? 0 }));

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const c = q.get('cuenta');
      if (c && c !== this.cuentaId()) {
        if (this.cuentas().some(x => x.id === c)) this.elegirCuenta(c, false);
        else this.cuentaPedida = c;
      }
    });

    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        if (!empresa) return;
        this.cuentaId.set('');
        this.limpiarArchivo();
        this.resultado.set(null);
        this.cargarCuentas();
        // El registro de plantillas es opcional: si no responde, el selector no aparece.
        this.api.bancosPlantillas().subscribe({ next: ps => this.plantillas.set(ps ?? []), error: () => this.plantillas.set([]) });
      });
    });

    this.destroyRef.onDestroy(() => this.lectura?.unsubscribe());
  }

  // ── Cuenta ─────────────────────────────────────────────────────────────────

  cargarCuentas(): void {
    this.cargandoCuentas.set(true);
    this.errorCuentas.set(null);
    this.api.bancosConectores().subscribe({
      next: cs => {
        const lista = (cs ?? []).filter(c => si(c.activa) || c.id === this.cuentaPedida);
        this.cuentas.set(lista);
        this.cargandoCuentas.set(false);
        const pedida = this.cuentaPedida ?? this.cuentaId();
        this.cuentaPedida = null;
        const elegida = lista.find(c => c.id === pedida) ?? lista[0] ?? null;
        if (elegida) this.elegirCuenta(elegida.id, elegida.id !== pedida);
      },
      error: e => { this.errorCuentas.set(mensajeError(e, 'No se pudieron cargar las cuentas bancarias')); this.cargandoCuentas.set(false); },
    });
  }

  elegirCuenta(id: string, actualizarUrl = true): void {
    if (!id) return;
    if (id !== this.cuentaId()) {
      this.cuentaId.set(id);
      this.plantillaSel.set('');
      this.limpiarArchivo();
      this.resultado.set(null);
    }
    if (actualizarUrl) {
      void this.router.navigate([], { relativeTo: this.route, queryParams: { cuenta: id }, queryParamsHandling: 'merge', replaceUrl: true });
    }
  }

  elegirPlantilla(codigo: string): void {
    this.plantillaSel.set(codigo);
    if (this.archivo()) this.leerPrevia();
  }

  // ── Archivo ────────────────────────────────────────────────────────────────

  abrirSelector(): void {
    this.archivoInput()?.nativeElement.click();
  }

  alElegir(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0] ?? null;
    input.value = '';
    if (f) this.usarArchivo(f);
  }

  alArrastrar(ev: DragEvent): void {
    if (!this.cuentaId() || !ev.dataTransfer?.types.includes('Files')) return;
    ev.preventDefault();
    this.arrastrando.set(true);
  }

  alSalirArrastre(ev: DragEvent): void {
    const rel = ev.relatedTarget as Node | null;
    if (!rel || !(ev.currentTarget as HTMLElement).contains(rel)) this.arrastrando.set(false);
  }

  alSoltar(ev: DragEvent): void {
    ev.preventDefault();
    this.arrastrando.set(false);
    const f = ev.dataTransfer?.files?.[0];
    if (f && this.cuentaId()) this.usarArchivo(f);
  }

  private usarArchivo(f: File): void {
    this.archivo.set(f);
    this.resultado.set(null);
    this.leerPrevia();
  }

  limpiarArchivo(): void {
    this.lectura?.unsubscribe();
    this.archivo.set(null);
    this.previa.set(null);
    this.errorPrevia.set(null);
    this.leyendo.set(false);
    this.soloNuevas.set(false);
    this.pagina.set(0);
  }

  /** Vista previa: lee el archivo y lo compara con lo ya cargado. No guarda nada. */
  leerPrevia(): void {
    const id = this.cuentaId(), f = this.archivo();
    if (!id || !f) return;
    this.lectura?.unsubscribe();
    this.leyendo.set(true);
    this.previa.set(null);
    this.errorPrevia.set(null);
    this.pagina.set(0);
    this.lectura = this.api.bancosExtractoPrevia(id, f, this.plantillaSel() || null).subscribe({
      next: p => { this.leyendo.set(false); this.previa.set(normalizarPrevia(p)); },
      error: e => { this.leyendo.set(false); this.errorPrevia.set(mensajeError(e, 'No se pudo leer el archivo')); },
    });
  }

  async cargar(): Promise<void> {
    const id = this.cuentaId(), f = this.archivo(), p = this.previa(), c = this.cuenta();
    if (!id || !f || !p || this.cargandoArchivo()) return;
    const r = await Swal.fire({
      title: 'Cargar el extracto',
      html: `<div style="text-align:left;font-size:14px;line-height:1.6">
        <div>${escapar(c ? textoCuenta(c) : '')}</div>
        <div><b>${p.nuevas}</b> movimiento(s) nuevo(s) se guardan${p.repetidas ? `; <b>${p.repetidas}</b> ya estaban y no se repiten` : ''}.</div>
        ${p.errores.length ? `<div style="color:#B91C1C">${p.errores.length} línea(s) con error no se cargan.</div>` : ''}
        <div style="margin-top:8px;opacity:.85;font-size:12.5px">Después se generan sugerencias de conciliación. Nada queda conciliado: usted las revisa y confirma.</div></div>`,
      icon: 'question', showCancelButton: true, confirmButtonText: 'Cargar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.cargandoArchivo.set(true);
    this.api.bancosExtractoCargar(id, f, this.plantillaSel() || null).subscribe({
      next: res => {
        this.cargandoArchivo.set(false);
        this.resultado.set(armarResultado('ARCHIVO', f.name, res));
        this.limpiarArchivo();
        this.ctx.avisarCambios();
      },
      error: e => { this.cargandoArchivo.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo cargar el extracto', text: mensajeError(e) }); },
    });
  }

  // ── Movimientos por API ────────────────────────────────────────────────────

  async traerMovimientos(): Promise<void> {
    const id = this.cuentaId(), c = this.cuenta();
    const desde = this.desde(), hasta = this.hasta();
    if (!id || !c || this.sincronizando()) return;
    if (!desde || !hasta || desde > hasta) {
      void Swal.fire({ icon: 'info', title: 'Revise el rango', text: 'La fecha inicial debe ser anterior o igual a la final.' });
      return;
    }
    const r = await Swal.fire({
      title: 'Traer movimientos del banco',
      html: `<div style="text-align:left;font-size:14px;line-height:1.6"><div>${escapar(textoCuenta(c))} · ${escapar(c.proveedor ?? 'API')}</div>
        <div>Del <b>${dia(desde)}</b> al <b>${dia(hasta)}</b>. Lo que ya estaba cargado no se repite; después se generan sugerencias.</div></div>`,
      icon: 'question', showCancelButton: true, confirmButtonText: 'Traer movimientos', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.sincronizando.set(true);
    this.resultado.set(null);
    this.api.bancosSincronizarMovimientos(id, desde, hasta).subscribe({
      next: res => {
        this.sincronizando.set(false);
        this.resultado.set(armarResultado('API', null, res));
        this.ctx.avisarCambios();
      },
      error: e => { this.sincronizando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudieron traer los movimientos', text: mensajeError(e) }); },
    });
  }

  // ── Presentación ───────────────────────────────────────────────────────────

  irPagina(delta: number): void {
    this.pagina.update(p => Math.max(0, Math.min(this.paginas() - 1, p + delta)));
  }

  tamano(f: File): string {
    return f.size >= 1048576 ? `${(f.size / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(f.size / 1024))} KB`;
  }
}

function primeroDelMes(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

function lista(v: unknown): string[] {
  return Array.isArray(v) ? v.map(x => (typeof x === 'string' ? x : String((x as { mensaje?: unknown })?.mensaje ?? JSON.stringify(x)))) : [];
}

function normalizarPrevia(p: PreviaExtracto): PreviaExtracto {
  return {
    ...p, leidas: num(p.leidas), nuevas: num(p.nuevas), repetidas: num(p.repetidas), entradas: num(p.entradas), salidas: num(p.salidas), errores: lista(p.errores), advertencias: lista(p.advertencias),
    movimientos: (p.movimientos ?? []).map(m => ({ ...m, valor: num(m.valor), saldo: m.saldo === null || m.saldo === undefined ? null : num(m.saldo), nueva: si(m.nueva) })),
  };
}

function armarResultado(origen: 'ARCHIVO' | 'API', nombre: string | null, r: CargaExtracto): Resultado {
  const s = r.sugerencias as (ResumenSugerencias & { error?: string }) | null;
  const conError = !!s && typeof s.error === 'string';
  return {
    origen, nombre,
    r: { ...r, leidas: num(r.leidas), nuevas: num(r.nuevas), repetidas: num(r.repetidas), errores: lista(r.errores), advertencias: lista(r.advertencias) },
    sugerencias: s && !conError ? { pendientes: num(s.pendientes), con_sugerencia: num(s.con_sugerencia), alta: num(s.alta), media: num(s.media), baja: num(s.baja),
      combinaciones: num(s.combinaciones) } : null,
    errorSugerencias: conError ? (s!.error as string) : null,
  };
}
