import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subject, of } from 'rxjs';
import { catchError, debounceTime, switchMap } from 'rxjs/operators';

import { FincoreApi } from '../../core/fincore-api.service';
import { mensajeError } from '../comprobantes/comprobante-util';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { Empresa } from '../../core/fincore.models';
import { nitCompleto } from '../../core/formato';

interface Paquete { codigo: string; version: string; sector: string; descripcion: string; cuentas: number; }
interface ItemCatalogo { codigo: string; nombre: string; }
interface InfoDv { numero: string; dv: string; formateado: string; existente: string; }

interface FormEmpresa {
  nit: string;
  razon_social: string;
  nombre_corto: string;
  codigo: string;
  sector: string;
  paquete_base: string;
  marco_niif: string;
  municipio_dane: string;
  direccion: string;
  email: string;
  telefono: string;
  responsabilidades: string[];
  vigilada_supersociedades: boolean;
  vigilada_supervigilancia: boolean;
  color: string;
  sandbox: boolean;
}

interface FormClon { codigo: string; nombre_corto: string; motivo: string; }

/** Lo que se muestra del clon: el contrato puede traer la empresa suelta o bajo `empresa`. */
interface ClonCreado { id: string | null; codigo: string; nombre_corto: string; }

interface ResultadoAlta { empresa: Empresa; paquete?: { cuentas?: number; estado?: string } | null; }

const SECTORES: { codigo: string; nombre: string; icono: string; ayuda: string }[] = [
  { codigo: 'VIGILANCIA', nombre: 'Vigilancia y seguridad privada', icono: 'shield', ayuda: 'Supervigilancia, puestos, AIU.' },
  { codigo: 'EST', nombre: 'Servicios temporales (EST)', icono: 'badge', ayuda: 'Usuarias, póliza EST, Ministerio del Trabajo.' },
  { codigo: 'SERVICIOS', nombre: 'Servicios generales', icono: 'cleaning_services', ayuda: 'Aseo, cafetería, mantenimiento.' },
  { codigo: 'OTRO', nombre: 'Otro sector', icono: 'domain', ayuda: 'Plan de cuentas genérico.' },
];

const MARCOS: { codigo: string; nombre: string; ayuda: string }[] = [
  { codigo: 'GRUPO_1', nombre: 'Grupo 1 · NIIF plenas', ayuda: 'Emisores de valores, entidades de interés público.' },
  { codigo: 'GRUPO_2', nombre: 'Grupo 2 · NIIF para las PYMES', ayuda: 'La mayoría de empresas medianas y pequeñas.' },
  { codigo: 'GRUPO_3', nombre: 'Grupo 3 · Microempresas', ayuda: 'Contabilidad simplificada.' },
];

/** Colores de identificación de la empresa (dato de la empresa, no del tema). */
const COLORES = ['#2B59F0', '#0E9F6E', '#D97706', '#DC2626', '#7C3AED', '#0891B2', '#DB2777', '#475569'];

const PASOS = ['Identificación', 'Sector y plan base', 'Marco y datos', 'Resumen'];

function formVacio(): FormEmpresa {
  return {
    nit: '', razon_social: '', nombre_corto: '', codigo: '', sector: 'VIGILANCIA', paquete_base: '', marco_niif: 'GRUPO_2',
    municipio_dane: '11001', direccion: '', email: '', telefono: '', responsabilidades: [], vigilada_supersociedades: false,
    vigilada_supervigilancia: true, color: COLORES[0], sandbox: false,
  };
}

/** "SEGURIDAD ANDINA S.A.S." → "Seguridad Andina": nombre corto sugerido. */
function sugerirCorto(razon: string): string {
  const limpio = razon.replace(/\b(S\.?\s?A\.?\s?S\.?|S\.?\s?A\.?|LTDA\.?|E\.?\s?U\.?|S\.?\s?EN\s?C\.?)\s*$/i, '').trim();
  return limpio.split(/\s+/).slice(0, 3).map(p => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()).join(' ').substring(0, 40);
}

/** Igual que el servidor: MAYÚSCULAS y todo lo que no sea A-Z/0-9 → "_". */
function codigoDe(nombreCorto: string): string {
  return nombreCorto.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
}

function mensaje(e: unknown, defecto = 'No se pudo completar la operación'): string {
  const x = e as { status?: number; error?: { message?: string } | string | null };
  if (x?.status === 0) return 'No hay conexión con el servicio de contabilidad';
  if (x?.status === 403 && !(x.error && typeof x.error === 'object' && x.error.message)) return 'Solo un administrador de Contabilidad puede hacer esto';
  if (x?.error && typeof x.error === 'object' && x.error.message) return x.error.message;
  if (typeof x?.error === 'string' && x.error) return x.error;
  return defecto;
}

/**
 * Empresas del grupo [P-05]: tarjetas de las empresas visibles para elegir con cuál trabajar,
 * asistente de empresa nueva [PAR-17] (NIT con DV en vivo → sector y paquete base → marco y datos
 * → resumen) y exportación de la configuración de la empresa actual como .fcpkg [PAR-15].
 */
@Component({
  selector: 'app-fin-empresas',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, MatIconModule, MatTooltipModule],
  templateUrl: './empresas.html',
  styleUrls: ['../../styles/fin-comun.css', './empresas.css'],
})
export class Empresas {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly sectores = SECTORES;
  readonly marcos = MARCOS;
  readonly colores = COLORES;
  readonly pasos = PASOS;
  readonly nit = nitCompleto;

  readonly exportando = signal(false);

  // Datos fiscales de la empresa actual: los declaran los documentos electrónicos.
  readonly fiscal = signal({ tipo_persona: '', matricula_mercantil: '', codigo_postal: '' });
  readonly guardandoFiscal = signal(false);
  readonly esAdmin = signal(false);
  readonly avisoFiscal = signal<string | null>(null);
  readonly errorFiscal = signal<string | null>(null);
  readonly errorExportar = signal<string | null>(null);

  // ── Clonar a sandbox (solo administradores) ──────────────────────────
  readonly clonAbierto = signal(false);
  readonly formClon = signal<FormClon>({ codigo: '', nombre_corto: '', motivo: '' });
  readonly clonando = signal(false);
  readonly errorClon = signal<string | null>(null);
  readonly clonCreado = signal<ClonCreado | null>(null);
  readonly clonValido = computed(() => {
    const f = this.formClon();
    return !!f.codigo.trim() && !!f.nombre_corto.trim() && !!f.motivo.trim();
  });
  /** La empresa clonada ya en la lista del contexto: sin ella no se puede pasar a trabajar con el clon. */
  readonly empresaClonada = computed(() => {
    const id = this.clonCreado()?.id;
    return id ? this.ctx.empresas().find(e => e.id === id) ?? null : null;
  });

  // ── Asistente ────────────────────────────────────────────────────────────
  readonly asistente = signal(false);
  readonly paso = signal(1);
  readonly form = signal<FormEmpresa>(formVacio());
  readonly paquetes = signal<Paquete[]>([]);
  readonly municipios = signal<ItemCatalogo[]>([]);
  readonly responsabilidadesRut = signal<ItemCatalogo[]>([]);
  readonly infoDv = signal<InfoDv | null>(null);
  readonly consultandoDv = signal(false);
  readonly creando = signal(false);
  readonly errorAlta = signal<string | null>(null);
  readonly resultado = signal<ResultadoAlta | null>(null);
  private cortoTocado = false;
  private nitCambia = new Subject<string>();

  readonly empresasOrdenadas = computed(() => {
    const actual = this.ctx.empresaId();
    return [...this.ctx.empresas()].sort((a, b) => Number(b.id === actual) - Number(a.id === actual) || Number(a.sandbox) - Number(b.sandbox)
      || a.nombre_corto.localeCompare(b.nombre_corto));
  });

  readonly nitPartes = computed(() => {
    const t = this.form().nit.trim();
    const m = /^(.*\d)[\s-](\d)$/.exec(t);
    return m ? { digitos: m[1].replace(/\D/g, ''), dvEscrito: m[2] as string | null } : { digitos: t.replace(/\D/g, ''), dvEscrito: null as string | null };
  });

  readonly dvNoCoincide = computed(() => {
    const p = this.nitPartes(), i = this.infoDv();
    return !!(p.dvEscrito && i && i.numero === p.digitos && i.dv !== p.dvEscrito);
  });

  /** Empresa del grupo que ya tiene ese NIT (entre las visibles). */
  readonly empresaExistente = computed(() => {
    const d = this.nitPartes().digitos;
    return d ? this.ctx.empresas().find(e => e.nit === d) ?? null : null;
  });

  readonly codigoVista = computed(() => this.form().codigo.trim().toUpperCase() || codigoDe(this.form().nombre_corto.trim()));

  readonly pasoValido = computed(() => {
    const f = this.form(), p = this.nitPartes();
    switch (this.paso()) {
      case 1: return p.digitos.length >= 6 && p.digitos.length <= 15 && !this.dvNoCoincide() && !this.empresaExistente()
        && !!f.razon_social.trim() && !!f.nombre_corto.trim();
      case 2: return !!f.sector;
      case 3: return !!f.marco_niif && (!f.email.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim()));
      default: return true;
    }
  });

  readonly paqueteElegido = computed(() => this.paquetes().find(p => p.codigo === this.form().paquete_base) ?? null);

  readonly nombreMunicipio = computed(() => this.municipios().find(m => m.codigo === this.form().municipio_dane)?.nombre ?? null);

  constructor() {
    this.api.estado().pipe(catchError(() => of(null))).subscribe(e => this.esAdmin.set(!!(e?.['usuario'] as { es_admin?: boolean } | undefined)?.es_admin));
    effect(() => {
      const e = this.ctx.empresa();
      untracked(() => {
        this.fiscal.set({ tipo_persona: e?.tipo_persona ?? '', matricula_mercantil: e?.matricula_mercantil ?? '', codigo_postal: e?.codigo_postal ?? '' });
        this.avisoFiscal.set(null);
        this.errorFiscal.set(null);
      });
    });
    this.nitCambia.pipe(
      debounceTime(300),
      switchMap(d => {
        if (d.length < 6 || d.length > 15) { this.consultandoDv.set(false); return of(null); }
        this.consultandoDv.set(true);
        return this.api.dv(d).pipe(catchError(() => of(null)));
      }),
      takeUntilDestroyed(),
    ).subscribe(r => { this.infoDv.set(r); this.consultandoDv.set(false); });

    // La lista de empresas vive en el contexto; al cambiar de empresa se limpia el aviso de exportación.
    effect(() => {
      this.ctx.empresaId();
      untracked(() => {
        this.errorExportar.set(null);
        // El formulario se prellena con la empresa actual: con otra empresa ya no vale.
        this.cerrarClon();
      });
    });

    if (this.route.snapshot.queryParamMap.get('nueva')) setTimeout(() => this.abrirAsistente());
  }

  // ── Tarjetas ─────────────────────────────────────────────────────────────

  nombreSector(c: string): string {
    return SECTORES.find(s => s.codigo === c)?.nombre ?? c;
  }

  nombreMarco(c: string): string {
    return MARCOS.find(m => m.codigo === c)?.nombre ?? c;
  }

  trabajarCon(e: Empresa): void {
    this.panel.cerrar();
    this.ctx.elegir(e.id);
    void this.router.navigate(['/dashboard/contabilidad/inicio']);
  }

  abrirClon(): void {
    const e = this.ctx.empresa();
    if (!e) return;
    this.formClon.set({ codigo: `${e.codigo}_SANDBOX`, nombre_corto: `${e.nombre_corto} pruebas`, motivo: '' });
    this.errorClon.set(null);
    this.clonCreado.set(null);
    this.clonAbierto.set(true);
  }

  cerrarClon(): void {
    this.clonAbierto.set(false);
    this.errorClon.set(null);
    this.clonCreado.set(null);
  }

  ponerClon(campo: keyof FormClon, valor: string): void {
    this.formClon.update(f => ({ ...f, [campo]: valor }));
  }

  clonar(): void {
    if (this.clonando() || !this.clonValido()) return;
    const f = this.formClon();
    const cuerpo = { codigo: f.codigo.trim().toUpperCase(), nombre_corto: f.nombre_corto.trim(), motivo: f.motivo.trim() };
    this.clonando.set(true);
    this.errorClon.set(null);
    this.api.post<Partial<Empresa> & { empresa?: Partial<Empresa> | null }>('/empresas/actual/clonar-sandbox', cuerpo).subscribe({
      next: r => {
        const e = r?.empresa ?? r;
        this.clonando.set(false);
        this.clonCreado.set({ id: e?.id ?? null, codigo: e?.codigo ?? cuerpo.codigo, nombre_corto: e?.nombre_corto ?? cuerpo.nombre_corto });
        void this.ctx.recargar();
      },
      error: err => { this.clonando.set(false); this.errorClon.set(mensajeError(err, 'No se pudo clonar la empresa')); },
    });
  }

  exportar(): void {
    const e = this.ctx.empresa();
    if (!e || this.exportando()) return;
    this.exportando.set(true);
    this.errorExportar.set(null);
    this.api.descargar('/empresas/actual/exportar').subscribe({
      next: blob => {
        this.exportando.set(false);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${e.codigo.toLowerCase()}.fcpkg`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      },
      error: async err => {
        this.exportando.set(false);
        // La descarga pide blob: el error del servidor también llega como blob con el JSON dentro.
        let texto = mensaje(err, 'No se pudo exportar la configuración');
        const cuerpo = (err as { error?: unknown })?.error;
        if (cuerpo instanceof Blob) {
          try { texto = (JSON.parse(await cuerpo.text()) as { message?: string }).message ?? texto; } catch { /* sin JSON */ }
        }
        this.errorExportar.set(texto);
      },
    });
  }

  // ── Asistente ────────────────────────────────────────────────────────────

  abrirAsistente(): void {
    this.form.set(formVacio());
    this.paso.set(1);
    this.infoDv.set(null);
    this.errorAlta.set(null);
    this.resultado.set(null);
    this.cortoTocado = false;
    this.asistente.set(true);
    if (!this.paquetes().length) {
      this.api.paquetesBase().subscribe({ next: p => { this.paquetes.set(p); this.sugerirPaquete(); }, error: () => {} });
    }
    if (!this.municipios().length) {
      this.api.catalogo('municipio').subscribe({ next: xs => this.municipios.set(xs), error: () => {} });
      this.api.catalogo('responsabilidad_rut').subscribe({ next: xs => this.responsabilidadesRut.set(xs), error: () => {} });
    }
    setTimeout(() => document.getElementById('emp-nit')?.focus(), 50);
  }

  cerrarAsistente(): void {
    this.asistente.set(false);
  }

  campo<K extends keyof FormEmpresa>(k: K, v: FormEmpresa[K]): void {
    this.form.update(f => ({ ...f, [k]: v }));
  }

  cambiarNit(v: string): void {
    this.campo('nit', v);
    this.nitCambia.next(this.nitPartes().digitos);
  }

  cambiarRazon(v: string): void {
    this.campo('razon_social', v);
    if (!this.cortoTocado) this.campo('nombre_corto', sugerirCorto(v));
  }

  cambiarCorto(v: string): void {
    this.cortoTocado = true;
    this.campo('nombre_corto', v);
  }

  elegirSector(s: string): void {
    this.campo('sector', s);
    this.campo('vigilada_supervigilancia', s === 'VIGILANCIA');
    this.sugerirPaquete();
  }

  /** El paquete base del mismo sector, si existe. */
  private sugerirPaquete(): void {
    const p = this.paquetes().find(x => x.sector === this.form().sector);
    this.campo('paquete_base', p?.codigo ?? '');
  }

  alternarResponsabilidad(c: string): void {
    const r = this.form().responsabilidades;
    this.campo('responsabilidades', r.includes(c) ? r.filter(x => x !== c) : [...r, c]);
  }

  siguiente(): void {
    if (this.pasoValido() && this.paso() < 4) this.paso.update(p => p + 1);
  }

  anterior(): void {
    if (this.paso() > 1) this.paso.update(p => p - 1);
  }

  irAPaso(n: number): void {
    // Solo hacia atrás o a pasos ya validados.
    if (n < this.paso()) this.paso.set(n);
  }

  ponerFiscal(campo: 'tipo_persona' | 'matricula_mercantil' | 'codigo_postal', valor: string): void {
    this.fiscal.update(f => ({ ...f, [campo]: valor }));
  }

  guardarFiscal(): void {
    this.guardandoFiscal.set(true);
    this.avisoFiscal.set(null);
    this.errorFiscal.set(null);
    this.api.put<unknown>('/empresas/actual/datos-fiscales', this.fiscal()).subscribe({
      next: async () => {
        await this.ctx.recargar();
        this.guardandoFiscal.set(false);
        this.avisoFiscal.set('Datos fiscales guardados');
      },
      error: e => { this.guardandoFiscal.set(false); this.errorFiscal.set(mensajeError(e, 'No se pudieron guardar los datos fiscales')); },
    });
  }

  crear(): void {
    if (this.creando()) return;
    const f = this.form(), p = this.nitPartes(), i = this.infoDv();
    const texto = (v: string) => v.trim() || null;
    this.creando.set(true);
    this.errorAlta.set(null);
    this.api.crearEmpresa({
      codigo: texto(f.codigo),
      nit: i && i.numero === p.digitos ? `${p.digitos}-${i.dv}` : f.nit.trim(),
      razon_social: f.razon_social.trim(),
      nombre_corto: f.nombre_corto.trim(),
      marco_niif: f.marco_niif,
      sector: f.sector,
      municipio_dane: texto(f.municipio_dane),
      direccion: texto(f.direccion),
      email: texto(f.email),
      telefono: texto(f.telefono),
      responsabilidades: f.responsabilidades.length ? f.responsabilidades.join(',') : null,
      vigilada_supersociedades: f.vigilada_supersociedades,
      vigilada_supervigilancia: f.vigilada_supervigilancia,
      paquete_base: f.paquete_base || null,
      sandbox: f.sandbox,
      color: f.color,
    }).subscribe({
      next: async r => {
        this.creando.set(false);
        this.resultado.set(r as ResultadoAlta);
        await this.ctx.recargar();
      },
      error: e => { this.creando.set(false); this.errorAlta.set(mensaje(e, 'No se pudo crear la empresa')); },
    });
  }

  cuentasAplicadas(r: ResultadoAlta): number | null {
    const c = r.paquete?.cuentas;
    return typeof c === 'number' ? c : null;
  }
}
