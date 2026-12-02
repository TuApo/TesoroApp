import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription } from 'rxjs';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { Cuenta, MESES, Movimiento } from '../../core/fincore.models';
import { cifra, fechaCorta, nitCompleto, pesos, sumar } from '../../core/formato';
import { ColumnaGrilla, GrillaVirtual } from '../../components/grilla-virtual/grilla-virtual';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';
import { SelectorTercero } from '../../components/selector-tercero/selector-tercero';
import { exportarExcel, FilaExcel, normalizar } from '../balance/exportar-excel';

/** El auxiliar trae también el id del tercero (el modelo común no lo declara). */
interface MovAux extends Movimiento { tercero_id?: string | null; }

interface RespAux { cuenta: string; saldo_inicial: number; movimientos: MovAux[]; total_debitos: number; total_creditos: number; saldo_final: number; }

type FilaAux =
  | { tipo: 'mov'; clave: string; m: MovAux }
  | { tipo: 'mes'; clave: string; etiqueta: string; debitos: number; creditos: number; saldo: number | null };

/** Lo que pinta la grilla: además de las filas del libro, el saldo inicial arriba. */
type FilaGrilla = FilaAux | { tipo: 'inicial'; clave: 'inicial'; saldo: number };

const LIMITE = 5000;

/** Cuentas frecuentes para empezar (son prefijos: sirven aunque el plan tenga más niveles). */
const SUGERIDAS = [
  { codigo: '1105', nombre: 'Caja' }, { codigo: '1110', nombre: 'Bancos' }, { codigo: '1305', nombre: 'Clientes' },
  { codigo: '2205', nombre: 'Proveedores' }, { codigo: '2365', nombre: 'Retención en la fuente' }, { codigo: '2505', nombre: 'Salarios por pagar' },
];

/** Con un tercero elegido sirve también la clase completa (todo lo que se le debe o nos debe). */
const CLASES_TERCERO = [
  { codigo: '1', nombre: 'Todo el activo' }, { codigo: '2', nombre: 'Todo el pasivo' },
  { codigo: '4', nombre: 'Todos los ingresos' }, { codigo: '5', nombre: 'Todos los gastos' },
];

/**
 * Libro auxiliar / mayor de una cuenta (o de una agrupación: el servidor filtra por prefijo) en un
 * rango de fechas, opcionalmente de un tercero: saldo inicial, movimientos con saldo corrido y
 * totales. Cada fila abre su comprobante en el panel lateral. Lee `?cuenta=` y `?tercero=` al entrar.
 */
@Component({
  selector: 'app-fin-auxiliar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, SelectorCuenta, SelectorTercero, GrillaVirtual],
  templateUrl: './auxiliar.html',
  styleUrls: ['../../styles/fin-comun.css', './auxiliar.css'],
})
export class Auxiliar {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private destroyRef = inject(DestroyRef);

  readonly cifra = cifra;
  readonly pesos = pesos;
  readonly fecha = fechaCorta;
  readonly sugeridas = SUGERIDAS;
  readonly clasesTercero = CLASES_TERCERO;
  readonly limite = LIMITE;

  private qp = this.route.snapshot.queryParamMap;
  readonly cuenta = signal(this.qp.get('cuenta') ?? '');
  readonly desde = signal(this.qp.get('desde') ?? `${this.ctx.anio()}-01-01`);
  readonly hasta = signal(this.qp.get('hasta') ?? this.ctx.rangoPeriodo().hasta);
  readonly tercero = signal<string | null>(this.qp.get('tercero'));
  readonly terceroEtiqueta = signal<string | null>(null);
  readonly cuentaInfo = signal<Cuenta | null>(null);
  readonly texto = signal('');
  readonly porMes = signal(false);
  readonly versionTercero = signal(0);

  readonly datos = signal<RespAux | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly exportando = signal(false);
  readonly seleccion = signal<string | null>(null);
  private peticion?: Subscription;

  private filtroInput = viewChild<ElementRef<HTMLInputElement>>('filtro');
  private selectorCuenta = viewChild(SelectorCuenta);

  readonly rangoValido = computed(() => !!this.desde() && !!this.hasta() && this.desde() <= this.hasta());

  readonly movimientos = computed(() => {
    const ms = this.datos()?.movimientos ?? [];
    const q = normalizar(this.texto());
    if (!q) return ms;
    return ms.filter(m => normalizar(`${m.numero} ${m.comprobante} ${m.descripcion ?? ''} ${m.tercero ?? ''} ${m.documento_ref ?? ''} ${m.cc ?? ''} ${m.cuenta} ${m.tipo}`).includes(q));
  });

  /** ¿Se muestran varias cuentas? (se eligió una agrupación): entonces va la columna Cuenta. */
  readonly variasCuentas = computed(() => {
    const ms = this.datos()?.movimientos ?? [];
    return this.cuentaInfo()?.movimiento === false || new Set(ms.map(m => m.cuenta)).size > 1;
  });

  readonly filas = computed<FilaAux[]>(() => {
    const ms = this.movimientos();
    if (!this.porMes()) return ms.map((m): FilaAux => ({ tipo: 'mov', clave: `${m.entry_id}|${m.linea}`, m }));
    const out: FilaAux[] = [];
    let mesActual = '';
    let grupo: MovAux[] = [];
    const cerrar = () => {
      if (!grupo.length) return;
      const [a, mm] = mesActual.split('-').map(Number);
      const ultimo = grupo[grupo.length - 1];
      out.push({
        tipo: 'mes', clave: `mes|${mesActual}`, etiqueta: `Total ${MESES[mm - 1].toLowerCase()} ${a}`,
        debitos: sumar(grupo.map(g => g.debito)), creditos: sumar(grupo.map(g => g.credito)),
        saldo: this.texto().trim() ? null : Number(ultimo.saldo ?? 0),
      });
    };
    for (const m of ms) {
      const mes = String(m.fecha).substring(0, 7);
      if (mes !== mesActual) { cerrar(); mesActual = mes; grupo = []; }
      grupo.push(m);
      out.push({ tipo: 'mov', clave: `${m.entry_id}|${m.linea}`, m });
    }
    cerrar();
    return out;
  });

  readonly filasGrilla = computed<FilaGrilla[]>(() => {
    const d = this.datos();
    return d ? [{ tipo: 'inicial', clave: 'inicial', saldo: d.saldo_inicial }, ...this.filas()] : [];
  });
  readonly claveFila = (f: FilaGrilla): string => f.clave;
  readonly esMovimiento = (f: FilaGrilla): boolean => f.tipo === 'mov';
  readonly claseFila = (f: FilaGrilla): string => (f.tipo === 'mov' ? '' : 'gv-fila--grupo');
  /** Filtro y totales por mes viajan con la vista guardada. */
  readonly extraVista = computed(() => ({ texto: this.texto(), porMes: this.porMes() }));

  readonly columnas = computed<ColumnaGrilla<FilaGrilla>[]>(() => {
    const mov = (f: FilaGrilla) => (f.tipo === 'mov' ? f.m : null);
    const importe = (c: 'debito' | 'credito') => (f: FilaGrilla) => (f.tipo === 'mov' ? f.m[c] : f.tipo === 'mes' ? (c === 'debito' ? f.debitos : f.creditos) : null);
    const textoImporte = (c: 'debito' | 'credito') => (f: FilaGrilla) => (f.tipo === 'mes' ? cifra(importe(c)(f)) : f.tipo === 'mov' ? cifra(f.m[c], true) : '');
    const saldo = (f: FilaGrilla) => (f.tipo === 'mov' ? f.m.saldo ?? null : f.saldo);
    return [
      { id: 'fecha', titulo: 'Fecha', ancho: 96, mono: true, valor: f => (f.tipo === 'mov' ? f.m.fecha : f.tipo === 'inicial' ? this.desde() : ''), texto: f => (f.tipo === 'mov' ? fechaCorta(f.m.fecha) : f.tipo === 'inicial' ? fechaCorta(this.desde()) : '') },
      { id: 'comprobante', titulo: 'Comprobante', ancho: 170, valor: f => (f.tipo === 'mov' ? `${f.m.numero} · ${f.m.tipo}` : f.tipo === 'mes' ? f.etiqueta : 'Saldo inicial') },
      ...(this.variasCuentas() ? [{ id: 'cuenta', titulo: 'Cuenta', ancho: 100, mono: true, valor: (f: FilaGrilla) => mov(f)?.cuenta, alClic: (f: FilaGrilla) => this.verCuenta(mov(f)!.cuenta), enlace: this.esMovimiento }] : []),
      { id: 'tercero', titulo: 'Tercero', ancho: 170, flexible: true, valor: f => mov(f)?.tercero, texto: f => (f.tipo === 'mov' ? f.m.tercero_id ? f.m.tercero ?? '' : '—' : ''),
        alClic: f => this.verTercero(mov(f)!), enlace: f => !!mov(f)?.tercero_id },
      { id: 'detalle', titulo: 'Detalle', ancho: 220, flexible: true, valor: f => { const m = mov(f); return m ? m.descripcion || m.comprobante : ''; } },
      { id: 'documento', titulo: 'Documento', ancho: 120, mono: true, valor: f => mov(f)?.documento_ref },
      { id: 'cc', titulo: 'CC', ancho: 80, mono: true, valor: f => mov(f)?.cc },
      { id: 'debito', titulo: 'Débito', ancho: 124, cifra: true, total: true, valor: importe('debito'), texto: textoImporte('debito') },
      { id: 'credito', titulo: 'Crédito', ancho: 124, cifra: true, total: true, valor: importe('credito'), texto: textoImporte('credito') },
      { id: 'saldo', titulo: 'Saldo', ancho: 132, cifra: true, valor: saldo, texto: f => cifra(saldo(f)), clase: f => ((saldo(f) ?? 0) < 0 ? 'fin-neg' : '') },
    ];
  });

  readonly tituloCuenta = computed(() => {
    const c = this.cuentaInfo();
    const cod = this.cuenta();
    if (!cod) return '';
    return c && c.codigo === cod ? `${c.codigo} · ${c.nombre}` : cod;
  });

  constructor() {
    // Datos para mostrar lo que vino por URL (nombre de la cuenta y del tercero).
    const cod = this.cuenta();
    if (cod) this.buscarInfoCuenta(cod);
    const ter = this.tercero();
    if (ter) {
      this.api.tercero(ter).subscribe({
        next: t => this.terceroEtiqueta.set(`${t.tercero.nombre} · ${nitCompleto(t.tercero.numero, t.tercero.dv)}`),
        error: () => this.terceroEtiqueta.set('Tercero'),
      });
    }

    // Cambio de período en la barra del módulo → del 1 de enero al fin del período.
    let primera = true;
    effect(() => {
      const a = this.ctx.anio();
      const r = this.ctx.rangoPeriodo();
      untracked(() => {
        if (primera) { primera = false; return; }
        this.desde.set(`${a}-01-01`);
        this.hasta.set(r.hasta);
      });
    });

    // Consulta al servidor + URL compartible.
    effect(() => {
      const cuenta = this.cuenta().trim(), desde = this.desde(), hasta = this.hasta(), tercero = this.tercero();
      const empresa = this.ctx.empresaId();
      untracked(() => {
        void this.router.navigate([], {
          relativeTo: this.route, replaceUrl: true,
          queryParams: { cuenta: cuenta || null, desde, hasta, tercero: tercero || null },
        });
        if (empresa && cuenta && this.rangoValido()) this.cargar();
        else if (!cuenta) { this.peticion?.unsubscribe(); this.datos.set(null); this.cargando.set(false); }
      });
    });
    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());
  }

  cargar(): void {
    const cuenta = this.cuenta().trim();
    if (!cuenta || !this.rangoValido()) return;
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.peticion = this.api.auxiliar({ cuenta, desde: this.desde(), hasta: this.hasta(), tercero: this.tercero(), limite: LIMITE }).subscribe({
      next: r => {
        const d = r as unknown as RespAux;
        this.datos.set({
          ...d, saldo_inicial: Number(d.saldo_inicial ?? 0), total_debitos: Number(d.total_debitos ?? 0),
          total_creditos: Number(d.total_creditos ?? 0), saldo_final: Number(d.saldo_final ?? 0),
          movimientos: (d.movimientos ?? []).map(m => ({ ...m, debito: Number(m.debito ?? 0), credito: Number(m.credito ?? 0), saldo: Number(m.saldo ?? 0) })),
        });
        this.cargando.set(false);
      },
      error: e => { this.error.set(e?.error?.message ?? 'No se pudo consultar el auxiliar'); this.cargando.set(false); },
    });
  }

  // ── Controles ────────────────────────────────────────────────────────────

  alElegirCuenta(c: Cuenta | null): void {
    this.cuentaInfo.set(c);
    if (!c && this.cuenta()) this.buscarInfoCuenta(this.cuenta());
  }

  private buscarInfoCuenta(codigo: string): void {
    this.api.buscarCuentas(codigo, false, 5).subscribe({
      next: cs => this.cuentaInfo.set(cs.find(c => c.codigo === codigo) ?? null),
      error: () => {},
    });
  }

  elegirSugerida(codigo: string): void {
    this.cuenta.set(codigo);
    this.buscarInfoCuenta(codigo);
  }

  limpiarTercero(): void {
    this.tercero.set(null);
    this.terceroEtiqueta.set(null);
    // El selector guarda su propio texto: se vuelve a crear para dejarlo en blanco.
    this.versionTercero.update(v => v + 1);
  }

  anioCorrido(): void {
    this.desde.set(`${this.ctx.anio()}-01-01`);
    this.hasta.set(this.ctx.rangoPeriodo().hasta);
  }

  soloPeriodo(): void {
    const r = this.ctx.rangoPeriodo();
    this.desde.set(r.desde);
    this.hasta.set(r.hasta);
  }

  @HostListener('document:keydown', ['$event'])
  atajos(ev: KeyboardEvent): void {
    const t = ev.target as HTMLElement | null;
    const escribiendo = !!t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    if (ev.key === '/' && !escribiendo) {
      ev.preventDefault();
      if (this.datos()) this.filtroInput()?.nativeElement.focus();
      else this.selectorCuenta()?.enfocar();
    }
  }

  // ── Drill-down ───────────────────────────────────────────────────────────

  abrirComprobante(m: MovAux): void {
    this.seleccion.set(`${m.entry_id}|${m.linea}`);
    this.panel.abrir({ tipo: 'comprobante', id: m.entry_id, titulo: m.numero ?? 'Comprobante' });
  }

  aplicarExtraVista(e: Record<string, unknown>): void {
    this.texto.set(String(e['texto'] ?? ''));
    this.porMes.set(e['porMes'] === true);
  }

  abrirFila(f: FilaGrilla): void {
    if (f.tipo === 'mov') this.abrirComprobante(f.m);
  }

  verTercero(m: MovAux): void {
    if (m.tercero_id) this.panel.abrir({ tipo: 'tercero', id: m.tercero_id, titulo: m.tercero ?? 'Tercero' });
  }

  verCuenta(codigo: string, ev?: Event): void {
    ev?.stopPropagation();
    this.panel.abrir({ tipo: 'cuenta', codigo });
  }

  // ── Exportar ─────────────────────────────────────────────────────────────

  async exportar(): Promise<void> {
    const d = this.datos();
    if (!d || this.exportando()) return;
    this.exportando.set(true);
    try {
      const varias = this.variasCuentas();
      const columnas = [
        { titulo: 'Fecha', ancho: 12 }, { titulo: 'Comprobante', ancho: 16 }, { titulo: 'Tipo', ancho: 8 },
        ...(varias ? [{ titulo: 'Cuenta', ancho: 12 }] : []),
        { titulo: 'Tercero' }, { titulo: 'Detalle' }, { titulo: 'Documento', ancho: 14 }, { titulo: 'CC', ancho: 10 },
        { titulo: 'Débito', cifra: true, ancho: 17 }, { titulo: 'Crédito', cifra: true, ancho: 17 }, { titulo: 'Saldo', cifra: true, ancho: 18 },
      ];
      const vacias = (n: number) => Array.from({ length: n }, () => '');
      const antesCifras = columnas.length - 3;
      const filas: FilaExcel[] = [
        { celdas: [fechaCorta(this.desde()), '', '', ...(varias ? [''] : []), '', 'Saldo inicial', '', '', null, null, d.saldo_inicial], estilo: 'grupo' },
      ];
      for (const f of this.filas()) {
        if (f.tipo === 'mov') {
          const m = f.m;
          filas.push({ celdas: [fechaCorta(m.fecha), m.numero, m.tipo, ...(varias ? [m.cuenta] : []), m.tercero ?? '', m.descripcion || m.comprobante,
            m.documento_ref ?? '', m.cc ?? '', m.debito, m.credito, m.saldo ?? null] });
        } else {
          filas.push({ celdas: [...vacias(antesCifras - 1), f.etiqueta, f.debitos, f.creditos, f.saldo], estilo: 'grupo' });
        }
      }
      filas.push({ celdas: [...vacias(antesCifras - 1), 'Totales y saldo final', d.total_debitos, d.total_creditos, d.saldo_final], estilo: 'total' });
      const empresa = this.ctx.empresa();
      await exportarExcel({
        archivo: `Auxiliar ${this.cuenta()} ${this.desde()} a ${this.hasta()}`,
        hoja: `Auxiliar ${this.cuenta()}`,
        titulo: `Libro auxiliar · ${this.tituloCuenta()}`,
        subtitulos: [
          `${empresa?.razon_social ?? empresa?.nombre_corto ?? ''} · NIT ${empresa ? nitCompleto(empresa.nit, empresa.dv) : ''}`,
          `Del ${fechaCorta(this.desde())} al ${fechaCorta(this.hasta())}${this.terceroEtiqueta() ? ' · Tercero: ' + this.terceroEtiqueta() : ''}${this.texto().trim() ? ' · Filtro: «' + this.texto().trim() + '»' : ''}`,
        ],
        columnas,
        filas,
      });
    } catch (e: any) {
      void Swal.fire({ icon: 'error', title: 'No se pudo exportar', text: e?.message ?? '' });
    } finally {
      this.exportando.set(false);
    }
  }
}
