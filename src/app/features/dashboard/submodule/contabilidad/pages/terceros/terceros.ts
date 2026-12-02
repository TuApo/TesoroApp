import { ChangeDetectionStrategy, Component, HostListener, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subject, of } from 'rxjs';
import { catchError, debounceTime, switchMap } from 'rxjs/operators';
import Swal from 'sweetalert2';
import { FinEscrituraDirective } from '../../components/escritura/fin-escritura.directive';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { FincoreSesionRol } from '../../core/sesion-rol.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { Tercero } from '../../core/fincore.models';
import { TIPOS_LLAVE, TipoLlave, tipoLlaveTexto, validarLlave } from '../../core/bancos.models';
import { fechaHora, nitCompleto } from '../../core/formato';

/** Ítem de un catálogo oficial (tipo de documento, municipio, banco…). */
interface ItemCatalogo { codigo: string; nombre: string; estado: string; }

/** Fila de GET /terceros/duplicados (pares a/b). */
interface ParDuplicado { a_id: string; a_nombre: string; a_numero: string; b_id: string; b_nombre: string; b_numero: string; puntaje?: number; motivos?: string[]; }

/** Fila de fc_party_bank_account tal como la devuelve el servidor. */
interface CuentaBancaria {
  id: string;
  banco_codigo: string;
  banco_nombre: string | null;
  tipo: string;
  numero: string;
  titular: string | null;
  titular_documento: string | null;
  estado: string;
  bloqueada_hasta: string | number | null;
  creado_por: string | null;
  aprobado_por: string | null;
  aprobado2_por: string | null;
  creado_en: string | number | null;
}

interface FormTercero {
  tipo_documento: string;
  numero: string;
  tipo_persona: 'NATURAL' | 'JURIDICA';
  razon_social: string;
  nombre_comercial: string;
  nombres: string;
  apellidos: string;
  email: string;
  email_facturacion: string;
  telefono: string;
  direccion: string;
  municipio_dane: string;
  codigo_postal: string;
  regimen: string;
  ciiu: string;
  declarante: boolean;
  autorretenedor: boolean;
  gran_contribuyente: boolean;
  responsable_iva: boolean;
  obligado_facturar: boolean;
  responsabilidades: string[];
  roles: string[];
}

interface FormCuenta { banco: string; tipo: string; numero: string; titular: string; titular_documento: string; }

/** La llave solo vive aquí mientras se escribe: al registrarla (o al cerrar el diálogo) se borra. */
interface FormLlave { tipo: TipoLlave; valor: string; }

function llaveVacia(): FormLlave {
  return { tipo: 'CELULAR', valor: '' };
}

interface InfoDv { numero: string; dv: string; formateado: string; existente: string; }

const ROLES_TERCERO: { codigo: string; nombre: string }[] = [
  { codigo: 'CLIENTE', nombre: 'Cliente' },
  { codigo: 'PROVEEDOR', nombre: 'Proveedor' },
  { codigo: 'EMPLEADO', nombre: 'Empleado' },
  { codigo: 'ENTIDAD_SS', nombre: 'Entidad de seguridad social' },
  { codigo: 'USUARIA', nombre: 'Usuaria (EST)' },
  { codigo: 'BANCO', nombre: 'Banco' },
  { codigo: 'SOCIO', nombre: 'Socio' },
];

/** Roles por los que se puede filtrar el directorio (el backend filtra con FIND_IN_SET). */
const ROLES_FILTRO = ['CLIENTE', 'PROVEEDOR', 'EMPLEADO', 'ENTIDAD_SS', 'USUARIA', 'BANCO'];

const REGIMENES: { codigo: string; nombre: string }[] = [
  { codigo: 'ORDINARIO', nombre: 'Ordinario' },
  { codigo: 'SIMPLE', nombre: 'Simple de tributación (RST)' },
  { codigo: 'ESPECIAL', nombre: 'Tributario especial (ESAL)' },
  { codigo: 'NO_RESPONSABLE_IVA', nombre: 'No responsable de IVA' },
];

/** Sigla corta del tipo de documento DIAN para la columna "Documento". */
const SIGLA_DOC: Record<string, string> = {
  '11': 'RC', '12': 'TI', '13': 'CC', '21': 'TE', '22': 'CE', '31': 'NIT', '41': 'PA', '42': 'DIE', '47': 'PEP', '48': 'PPT', '50': 'NIT ext.', '91': 'NUIP',
};

const TIPOS_CUENTA = [
  { codigo: 'AHORROS', nombre: 'Ahorros' },
  { codigo: 'CORRIENTE', nombre: 'Corriente' },
  { codigo: 'DEPOSITO_ELECTRONICO', nombre: 'Depósito electrónico' },
];

function formVacio(): FormTercero {
  return {
    tipo_documento: '31', numero: '', tipo_persona: 'JURIDICA', razon_social: '', nombre_comercial: '', nombres: '', apellidos: '',
    email: '', email_facturacion: '', telefono: '', direccion: '', municipio_dane: '', codigo_postal: '', regimen: 'ORDINARIO', ciiu: '',
    declarante: true, autorretenedor: false, gran_contribuyente: false, responsable_iva: true, obligado_facturar: true,
    responsabilidades: [], roles: [],
  };
}

function lista(csv: string | null | undefined): string[] {
  return (csv ?? '').split(',').map(s => s.trim()).filter(Boolean);
}

function texto(v: string): string | null {
  const t = v.trim();
  return t ? t : null;
}

function mensaje(e: unknown, defecto = 'No se pudo completar la operación'): string {
  const x = e as { status?: number; error?: { message?: string } | string | null };
  if (x?.status === 0) return 'No hay conexión con el servicio de contabilidad';
  if (x?.error && typeof x.error === 'object' && x.error.message) return x.error.message;
  if (typeof x?.error === 'string' && x.error) return x.error;
  return defecto;
}

/**
 * Terceros del grupo (registro dorado [TER-*][HOM-11/12]): un NIT = un tercero para todas las
 * empresas. Directorio con la tabla estándar, alta/edición con DV en vivo, posibles duplicados con
 * fusión supervisada y cuentas bancarias con bloqueo ante cambio y doble aprobación.
 */
@Component({
  selector: 'app-fin-terceros',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FinEscrituraDirective, FormsModule, MatIconModule, MatTooltipModule, ...TABLA_ESTANDAR],
  templateUrl: './terceros.html',
  styleUrls: ['../../styles/fin-comun.css', './terceros.css'],
})
export class Terceros {
  private api = inject(FincoreApi);
  private ctx = inject(FincoreContexto);
  private readonly sesionRol = inject(FincoreSesionRol);
  private route = inject(ActivatedRoute);
  readonly panel = inject(PanelLateral);

  readonly roles = ROLES_TERCERO;
  readonly rolesFiltro = ROLES_FILTRO;
  readonly regimenes = REGIMENES;
  readonly tiposCuenta = TIPOS_CUENTA;
  readonly tiposLlave = TIPOS_LLAVE;
  readonly nit = nitCompleto;
  readonly fechaHora = fechaHora;

  // ── Directorio ───────────────────────────────────────────────────────────
  readonly vista = signal<'directorio' | 'duplicados'>('directorio');
  readonly q = signal('');
  readonly rol = signal('');
  readonly filas = signal<Tercero[]>([]);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  private busqueda = new Subject<void>();

  // ── Catálogos ────────────────────────────────────────────────────────────
  readonly tiposDoc = signal<ItemCatalogo[]>([]);
  readonly municipios = signal<ItemCatalogo[]>([]);
  readonly responsabilidadesRut = signal<ItemCatalogo[]>([]);
  readonly bancos = signal<ItemCatalogo[]>([]);
  private readonly mapaMunicipios = computed(() => new Map(this.municipios().map(m => [m.codigo, m.nombre])));

  // ── Duplicados ───────────────────────────────────────────────────────────
  readonly duplicados = signal<ParDuplicado[] | null>(null);
  readonly cargandoDup = signal(false);
  readonly errorDup = signal<string | null>(null);
  readonly fusion = signal<{ par: ParDuplicado; dorado: 'a' | 'b'; motivo: string } | null>(null);
  readonly fusionando = signal(false);

  // ── Editor de tercero ────────────────────────────────────────────────────
  readonly editorAbierto = signal(false);
  readonly editando = signal<Tercero | null>(null);
  readonly form = signal<FormTercero>(formVacio());
  readonly infoDv = signal<InfoDv | null>(null);
  readonly consultandoDv = signal(false);
  readonly guardando = signal(false);
  readonly errorForm = signal<string | null>(null);
  private personaTocada = false;
  private numeroCambia = new Subject<string>();

  // ── Cuentas bancarias ────────────────────────────────────────────────────
  readonly cuentasDe = signal<Tercero | null>(null);
  readonly cuentas = signal<CuentaBancaria[]>([]);
  readonly cargandoCuentas = signal(false);
  readonly formCuenta = signal<FormCuenta>({ banco: '', tipo: 'AHORROS', numero: '', titular: '', titular_documento: '' });
  readonly agregandoCuenta = signal(false);
  readonly errorCuenta = signal<string | null>(null);
  readonly horasBloqueo = signal(48);

  // ── Llave Bre-B como destino ─────────────────────────────────────────────
  readonly formLlave = signal<FormLlave>(llaveVacia());
  readonly registrandoLlave = signal(false);
  readonly errorLlave = signal<string | null>(null);
  /** Error de forma mientras se escribe (la misma regla del servidor); nada si el campo está vacío. */
  readonly formaLlave = computed(() => {
    const f = this.formLlave();
    return f.valor.trim() ? validarLlave(f.tipo, f.valor) : null;
  });
  readonly llaveValida = computed(() => !!this.formLlave().valor.trim() && !this.formaLlave());
  /** Destino con el que hoy se le paga (cuenta o llave): aprobar otro es un cambio de destino. */
  readonly destinoActivo = computed(() => this.cuentas().find(c => c.estado === 'ACTIVA') ?? null);

  /** Solo dígitos del número escrito y DV tecleado a mano ("900814587-1"). */
  readonly numeroPartes = computed(() => {
    const t = this.form().numero.trim();
    const m = /^(.*\d)[\s-](\d)$/.exec(t);
    if (m && this.form().tipo_documento === '31') return { digitos: m[1].replace(/\D/g, ''), dvEscrito: m[2] as string | null };
    return { digitos: t.replace(/\D/g, ''), dvEscrito: null as string | null };
  });

  readonly dvNoCoincide = computed(() => {
    const p = this.numeroPartes(), i = this.infoDv();
    return !!(p.dvEscrito && i && i.numero === p.digitos && i.dv !== p.dvEscrito);
  });

  /** Existe OTRO tercero vivo con este número (al crear, o si al editar apunta a otro id). */
  readonly existente = computed(() => {
    const i = this.infoDv();
    if (!i?.existente || i.numero !== this.numeroPartes().digitos) return null;
    return i.existente !== this.editando()?.id ? i.existente : null;
  });

  readonly nombreVista = computed(() => {
    const f = this.form();
    return f.tipo_persona === 'JURIDICA' ? f.razon_social.trim() : `${f.nombres.trim()} ${f.apellidos.trim()}`.trim();
  });

  readonly formValido = computed(() => {
    if (!this.editando() && (!this.numeroPartes().digitos || this.dvNoCoincide() || this.existente())) return false;
    return !!this.nombreVista();
  });

  readonly cuentaValida = computed(() => {
    const c = this.formCuenta();
    return !!c.banco && !!c.tipo && c.numero.replace(/\D/g, '').length >= 5;
  });

  readonly columnas = computed<ColumnaTabla<Tercero>[]>(() => {
    const mun = this.mapaMunicipios();
    return [
      { id: 'nombre', header: 'Nombre o razón social', valor: t => t.nombre, tarjeta: 'titulo', minAncho: '220px', interactiva: true },
      {
        id: 'documento', header: 'Documento', valor: t => t.numero, tarjeta: 'subtitulo', minAncho: '150px',
        formato: t => `${SIGLA_DOC[t.tipo_documento] ?? t.tipo_documento} ${nitCompleto(t.numero, t.dv)}`,
        copiaTexto: t => t.numero + (t.dv ? `-${t.dv}` : ''),
      },
      { id: 'persona', header: 'Persona', valor: t => (t.tipo_persona === 'JURIDICA' ? 'Jurídica' : 'Natural'), prioridad: 3 },
      { id: 'roles', header: 'Roles', valor: t => lista(t.roles).map(r => this.nombreRol(r)).join(', '), prioridad: 2, minAncho: '140px' },
      { id: 'perfil', header: 'Perfil tributario', valor: t => this.perfilTributario(t), prioridad: 2, minAncho: '170px' },
      { id: 'email', header: 'Correo', valor: t => t.email ?? '', prioridad: 3 },
      { id: 'telefono', header: 'Teléfono', valor: t => t.telefono ?? '', prioridad: 3 },
      { id: 'municipio', header: 'Municipio', valor: t => (t.municipio_dane ? mun.get(t.municipio_dane) ?? t.municipio_dane : ''), prioridad: 3 },
      {
        id: 'listas', header: 'Listas restrictivas', valor: t => t.listas_estado, prioridad: 3, tarjeta: 'meta',
        badge: t => ({
          texto: t.listas_estado === 'SIN_REVISAR' ? 'Sin revisar' : t.listas_estado === 'LIMPIO' ? 'Limpio' : t.listas_estado,
          tono: t.listas_estado === 'LIMPIO' ? 'ok' : t.listas_estado === 'SIN_REVISAR' ? 'neutro' : 'danger',
        }),
      },
      {
        id: 'estado', header: 'Estado', valor: t => t.estado, align: 'center', tarjeta: 'badge',
        badge: t => ({ texto: t.estado === 'ACTIVO' ? 'Activo' : t.estado, tono: t.estado === 'ACTIVO' ? 'ok' : 'warn' }),
      },
    ];
  });

  readonly idFila = (t: Tercero) => t.id;
  readonly claseFila = (t: Tercero) => (t.estado !== 'ACTIVO' ? 'te-fila--atenuada' : '');

  constructor() {
    // Búsqueda con espera: cada tecla reinicia; switchMap descarta respuestas viejas.
    this.busqueda.pipe(
      debounceTime(250),
      switchMap(() => {
        this.cargando.set(true);
        this.error.set(null);
        return this.api.terceros(this.q().trim(), this.rol() || undefined, 500).pipe(
          catchError(e => { this.error.set(mensaje(e, 'No se pudo consultar los terceros')); return of<Tercero[]>([]); }),
        );
      }),
      takeUntilDestroyed(),
    ).subscribe(ts => { this.filas.set(ts); this.cargando.set(false); });

    // DV en vivo y aviso de tercero existente mientras se escribe el número.
    this.numeroCambia.pipe(
      debounceTime(300),
      switchMap(d => {
        if (!d || d.length > 15) { this.consultandoDv.set(false); return of(null); }
        this.consultandoDv.set(true);
        return this.api.dv(d).pipe(catchError(() => of(null)));
      }),
      takeUntilDestroyed(),
    ).subscribe(r => { this.infoDv.set(r); this.consultandoDv.set(false); });

    // Recargar al cambiar de empresa (el servidor exige la cabecera aunque el tercero sea del grupo).
    effect(() => {
      const id = this.ctx.empresaId();
      untracked(() => {
        if (!id) return;
        this.busqueda.next();
        this.duplicados.set(null);
        if (this.vista() === 'duplicados') this.cargarDuplicados();
      });
    });

    this.cargarCatalogos();

    const qp = this.route.snapshot.queryParamMap;
    if (qp.get('q')) this.q.set(qp.get('q') ?? '');
    if (qp.get('rol')) this.rol.set(qp.get('rol') ?? '');
    if (qp.get('vista') === 'duplicados') this.verDuplicados();
    if (qp.get('nuevo')) setTimeout(() => this.nuevo());
    const id = qp.get('id');
    if (id) this.panel.abrir({ tipo: 'tercero', id });
  }

  // ── Directorio ───────────────────────────────────────────────────────────

  buscar(v: string): void {
    this.q.set(v);
    this.busqueda.next();
  }

  filtrarRol(r: string): void {
    this.rol.set(this.rol() === r ? '' : r);
    this.busqueda.next();
  }

  recargar(): void {
    this.busqueda.next();
  }

  ver(t: Tercero): void {
    this.panel.abrir({ tipo: 'tercero', id: t.id, titulo: t.nombre });
  }

  nombreRol(codigo: string): string {
    return ROLES_TERCERO.find(r => r.codigo === codigo)?.nombre ?? codigo;
  }

  perfilTributario(t: Tercero): string {
    const p = [t.declarante ? 'Declarante' : 'No declarante'];
    if (t.autorretenedor) p.push('Autorretenedor');
    if (t.gran_contribuyente) p.push('Gran contribuyente');
    if (t.responsable_iva) p.push('Resp. IVA');
    return p.join(' · ');
  }

  private cargarCatalogos(): void {
    const cargar = (c: string, destino: (x: ItemCatalogo[]) => void) =>
      this.api.catalogo(c).subscribe({ next: xs => destino(xs.map(x => ({ codigo: x.codigo, nombre: x.nombre, estado: x.estado }))), error: () => {} });
    // Los vigentes primero; los PENDIENTE_VALIDACION se pueden usar pero se marcan.
    cargar('tipo_documento', xs => this.tiposDoc.set(xs.sort((a, b) => Number(b.estado === 'VIGENTE') - Number(a.estado === 'VIGENTE'))));
    cargar('municipio', xs => this.municipios.set(xs));
    cargar('responsabilidad_rut', xs => this.responsabilidadesRut.set(xs));
    cargar('banco', xs => this.bancos.set(xs.sort((a, b) => a.nombre.localeCompare(b.nombre))));
    this.api.parametro('terceros.bloqueo_cambio_cuenta_horas').subscribe({
      next: p => { const v = Number(p.efectivo.valor); if (v > 0) this.horasBloqueo.set(v); },
      error: () => {},
    });
  }

  // ── Duplicados ───────────────────────────────────────────────────────────

  verDirectorio(): void {
    this.vista.set('directorio');
  }

  verDuplicados(): void {
    this.vista.set('duplicados');
    if (this.duplicados() === null) this.cargarDuplicados();
  }

  cargarDuplicados(): void {
    this.cargandoDup.set(true);
    this.errorDup.set(null);
    this.api.duplicados().subscribe({
      next: d => { this.duplicados.set(d as unknown as ParDuplicado[]); this.cargandoDup.set(false); },
      error: e => { this.errorDup.set(mensaje(e, 'No se pudo buscar duplicados')); this.duplicados.set([]); this.cargandoDup.set(false); },
    });
  }

  /** Por qué el servidor los considera el mismo tercero. */
  motivoDuplicado(p: ParDuplicado): string {
    if (p.motivos?.length) return p.motivos.join(' · ');
    const a = p.a_numero ?? '', b = p.b_numero ?? '';
    if (a.length !== b.length && (a.startsWith(b) || b.startsWith(a))) return 'Mismo número con un dígito de más (¿DV pegado al NIT?)';
    return 'Mismo nombre (sin S.A.S. / LTDA)';
  }

  puntajeDuplicado(p: ParDuplicado): string {
    return p.puntaje === undefined ? '' : `${Math.round(p.puntaje * 100)} %`;
  }

  verTercero(id: string, nombre: string): void {
    this.panel.abrir({ tipo: 'tercero', id, titulo: nombre });
  }

  abrirFusion(p: ParDuplicado): void {
    // Sugerencia: el dorado es el número sin el dígito extra (el DV pegado es el error típico).
    const dorado: 'a' | 'b' = (p.b_numero ?? '').length < (p.a_numero ?? '').length ? 'b' : 'a';
    this.fusion.set({ par: p, dorado, motivo: '' });
  }

  cambiarFusion(cambio: Partial<{ dorado: 'a' | 'b'; motivo: string }>): void {
    const f = this.fusion();
    if (f) this.fusion.set({ ...f, ...cambio });
  }

  confirmarFusion(): void {
    const f = this.fusion();
    if (!f || !f.motivo.trim() || this.fusionando()) return;
    const dorado = f.dorado === 'a' ? f.par.a_id : f.par.b_id;
    const duplicado = f.dorado === 'a' ? f.par.b_id : f.par.a_id;
    this.fusionando.set(true);
    this.api.fusionar(dorado, duplicado, f.motivo.trim()).subscribe({
      next: t => {
        this.fusionando.set(false);
        this.fusion.set(null);
        this.cargarDuplicados();
        this.busqueda.next();
        void Swal.fire({
          icon: 'success', title: 'Terceros fusionados',
          html: `Los movimientos nuevos irán a <b>${escapar(t.nombre)}</b>. El duplicado queda marcado FUSIONADO (no se borra) y la fusión queda en la bitácora.`,
          confirmButtonText: 'Entendido',
        });
      },
      error: e => { this.fusionando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo fusionar', text: mensaje(e) }); },
    });
  }

  // ── Editor ───────────────────────────────────────────────────────────────

  nuevo(): void {
    this.editando.set(null);
    this.form.set(formVacio());
    this.infoDv.set(null);
    this.errorForm.set(null);
    this.personaTocada = false;
    this.editorAbierto.set(true);
    setTimeout(() => document.getElementById('ter-numero')?.focus(), 50);
  }

  editar(t: Tercero): void {
    this.editando.set(t);
    this.form.set({
      tipo_documento: t.tipo_documento, numero: nitCompleto(t.numero, t.dv), tipo_persona: t.tipo_persona === 'JURIDICA' ? 'JURIDICA' : 'NATURAL',
      razon_social: t.razon_social ?? '', nombre_comercial: t.nombre_comercial ?? '', nombres: t.nombres ?? '', apellidos: t.apellidos ?? '',
      email: t.email ?? '', email_facturacion: t.email_facturacion ?? '', telefono: t.telefono ?? '', direccion: t.direccion ?? '',
      municipio_dane: t.municipio_dane ?? '', codigo_postal: t.codigo_postal ?? '', regimen: t.regimen ?? '', ciiu: t.ciiu ?? '',
      declarante: t.declarante, autorretenedor: t.autorretenedor, gran_contribuyente: t.gran_contribuyente, responsable_iva: t.responsable_iva,
      obligado_facturar: t.obligado_facturar, responsabilidades: lista(t.responsabilidades), roles: lista(t.roles),
    });
    // Terceros cargados sin razón social ni nombres (cargas viejas): el nombre visible va al campo que corresponde.
    if (!t.razon_social && !t.nombres && !t.apellidos) this.campo(t.tipo_persona === 'JURIDICA' ? 'razon_social' : 'nombres', t.nombre);
    this.infoDv.set(null);
    this.errorForm.set(null);
    this.personaTocada = true;
    this.editorAbierto.set(true);
  }

  /** Abre el editor con el tercero ya existente (desde el aviso de "ya existe"). */
  editarExistente(id: string): void {
    this.api.tercero(id).subscribe({ next: r => this.editar(r.tercero), error: e => this.errorForm.set(mensaje(e)) });
  }

  cerrarEditor(): void {
    this.editorAbierto.set(false);
  }

  campo<K extends keyof FormTercero>(k: K, v: FormTercero[K]): void {
    this.form.update(f => ({ ...f, [k]: v }));
  }

  cambiarTipoDoc(v: string): void {
    this.campo('tipo_documento', v);
    // El tipo de persona sigue al documento mientras el usuario no lo haya elegido a mano.
    if (!this.personaTocada) this.campo('tipo_persona', v === '31' || v === '50' ? 'JURIDICA' : 'NATURAL');
    this.numeroCambia.next(this.numeroPartes().digitos);
  }

  cambiarPersona(v: 'NATURAL' | 'JURIDICA'): void {
    this.personaTocada = true;
    this.campo('tipo_persona', v);
  }

  cambiarNumero(v: string): void {
    this.campo('numero', v);
    this.numeroCambia.next(this.numeroPartes().digitos);
  }

  alternarLista(k: 'roles' | 'responsabilidades', codigo: string): void {
    const actual = this.form()[k];
    const activo = actual.includes(codigo);
    this.campo(k, activo ? actual.filter(x => x !== codigo) : [...actual, codigo]);
    // Las responsabilidades del RUT marcan las casillas equivalentes (no al revés: el RUT manda).
    if (!activo && k === 'responsabilidades') {
      if (codigo === 'O-13') this.campo('gran_contribuyente', true);
      if (codigo === 'O-15') this.campo('autorretenedor', true);
    }
  }

  nombreMunicipio(codigo: string): string | null {
    return codigo ? this.mapaMunicipios().get(codigo) ?? null : null;
  }

  guardar(): void {
    if (!this.formValido() || this.guardando()) return;
    const f = this.form();
    const actual = this.editando();
    const juridica = f.tipo_persona === 'JURIDICA';
    const cuerpo: Record<string, unknown> = {
      tipo_documento: f.tipo_documento,
      // Solo el NIT lleva DV (el servidor lo valida si viene "900814587-1"); los demás, solo dígitos.
      numero: f.tipo_documento === '31' ? f.numero.trim() : this.numeroPartes().digitos,
      tipo_persona: f.tipo_persona,
      razon_social: juridica ? texto(f.razon_social) : null,
      nombre_comercial: juridica ? texto(f.nombre_comercial) : null,
      nombres: juridica ? null : texto(f.nombres),
      apellidos: juridica ? null : texto(f.apellidos),
      email: texto(f.email),
      email_facturacion: texto(f.email_facturacion),
      telefono: texto(f.telefono),
      direccion: texto(f.direccion),
      municipio_dane: texto(f.municipio_dane),
      // Vacío lo borra; null lo conservaría.
      codigo_postal: f.codigo_postal.trim(),
      regimen: texto(f.regimen),
      ciiu: texto(f.ciiu),
      declarante: f.declarante,
      autorretenedor: f.autorretenedor,
      gran_contribuyente: f.gran_contribuyente,
      responsable_iva: f.responsable_iva,
      obligado_facturar: f.obligado_facturar,
      responsabilidades: f.responsabilidades.length ? f.responsabilidades.join(',') : null,
      roles: f.roles.length ? f.roles.join(',') : null,
      // El formulario no edita los municipios de ICA: se conservan.
      municipios_ica: actual?.municipios_ica ?? null,
    };
    this.guardando.set(true);
    this.errorForm.set(null);
    const peticion = actual ? this.api.actualizarTercero(actual.id, cuerpo) : this.api.crearTercero(cuerpo);
    peticion.subscribe({
      next: t => {
        this.guardando.set(false);
        this.editorAbierto.set(false);
        this.busqueda.next();
        this.panel.abrir({ tipo: 'tercero', id: t.id, titulo: t.nombre });
        void Swal.fire({
          icon: 'success', title: actual ? 'Tercero actualizado' : 'Tercero creado', text: `${t.nombre} · ${nitCompleto(t.numero, t.dv)}`,
          timer: 1800, showConfirmButton: false,
        });
      },
      error: e => { this.guardando.set(false); this.errorForm.set(mensaje(e, 'No se pudo guardar el tercero')); },
    });
  }

  // ── Cuentas bancarias ────────────────────────────────────────────────────

  abrirCuentas(t: Tercero): void {
    this.cuentasDe.set(t);
    this.errorCuenta.set(null);
    this.cuentas.set([]);
    this.formCuenta.set({ banco: '', tipo: 'AHORROS', numero: '', titular: t.nombre, titular_documento: t.numero });
    this.formLlave.set(llaveVacia());
    this.errorLlave.set(null);
    this.cargarCuentas();
  }

  cerrarCuentas(): void {
    this.cuentasDe.set(null);
    // La llave a medio escribir no se queda en memoria de la página.
    this.formLlave.set(llaveVacia());
    this.errorLlave.set(null);
  }

  private cargarCuentas(): void {
    const t = this.cuentasDe();
    if (!t) return;
    this.cargandoCuentas.set(true);
    this.api.tercero(t.id).subscribe({
      next: r => { this.cuentas.set(r.cuentas_bancarias as unknown as CuentaBancaria[]); this.cargandoCuentas.set(false); },
      error: e => { this.errorCuenta.set(mensaje(e)); this.cargandoCuentas.set(false); },
    });
  }

  campoCuenta<K extends keyof FormCuenta>(k: K, v: FormCuenta[K]): void {
    this.formCuenta.update(c => ({ ...c, [k]: v }));
  }

  agregarCuenta(): void {
    const t = this.cuentasDe();
    if (!t || !this.cuentaValida() || this.agregandoCuenta()) return;
    const c = this.formCuenta();
    const banco = this.bancos().find(b => b.codigo === c.banco);
    this.agregandoCuenta.set(true);
    this.errorCuenta.set(null);
    this.api.agregarCuentaBancaria(t.id, {
      banco: c.banco, banco_nombre: banco?.nombre ?? null, tipo: c.tipo, numero: c.numero.replace(/\s/g, ''),
      titular: texto(c.titular), titular_documento: texto(c.titular_documento),
    }).subscribe({
      next: () => {
        this.agregandoCuenta.set(false);
        this.formCuenta.set({ banco: '', tipo: 'AHORROS', numero: '', titular: t.nombre, titular_documento: t.numero });
        this.cargarCuentas();
      },
      error: e => { this.agregandoCuenta.set(false); this.errorCuenta.set(mensaje(e, 'No se pudo registrar la cuenta')); },
    });
  }

  aprobarCuenta(c: CuentaBancaria): void {
    this.errorCuenta.set(null);
    const llave = this.esLlave(c);
    this.api.aprobarCuentaBancaria(c.id).subscribe({
      // Solo se lee el estado: la lista se vuelve a pedir, enmascarada.
      next: r => {
        this.cargarCuentas();
        const activa = r['estado'] === 'ACTIVA';
        void Swal.fire({
          icon: 'success', title: activa ? (llave ? 'Llave Bre-B activa' : 'Cuenta activa') : 'Primera aprobación registrada',
          text: activa
            ? 'Tiene las dos aprobaciones. Se le podrá pagar cuando termine el bloqueo.'
            : 'Falta la aprobación de otra persona (distinta de usted y de quien la registró).',
          timer: 2800, showConfirmButton: false,
        });
      },
      error: e => this.errorCuenta.set(mensaje(e, 'No se pudo aprobar')),
    });
  }

  campoLlave<K extends keyof FormLlave>(k: K, v: FormLlave[K]): void {
    this.formLlave.update(f => ({ ...f, [k]: v }));
    this.errorLlave.set(null);
  }

  registrarLlave(): void {
    if (this.sesionRol.soloLectura()) return; // el Enter del campo no pasa por el botón
    const t = this.cuentasDe();
    if (!t || !this.llaveValida() || this.registrandoLlave()) return;
    const f = this.formLlave();
    this.registrandoLlave.set(true);
    this.errorLlave.set(null);
    this.api.bancosRegistrarLlave(t.id, f.tipo, f.valor.trim()).subscribe({
      next: () => {
        this.registrandoLlave.set(false);
        // Registrada: la llave completa no se vuelve a mostrar, tampoco en el formulario.
        this.formLlave.set(llaveVacia());
        this.cargarCuentas();
        void Swal.fire({
          icon: 'success', title: 'Llave Bre-B registrada',
          text: 'Queda pendiente de doble aprobación: dos personas distintas entre sí y de quien la registró.',
          timer: 2800, showConfirmButton: false,
        });
      },
      error: e => { this.registrandoLlave.set(false); this.errorLlave.set(mensaje(e, 'No se pudo registrar la llave')); },
    });
  }

  /** Destino de pago inmediato (tipo LLAVE_CELULAR, LLAVE_DOCUMENTO o LLAVE_CORREO), no una cuenta. */
  esLlave(c: CuentaBancaria): boolean {
    return c.tipo.startsWith('LLAVE_');
  }

  tipoLlave(c: CuentaBancaria): string {
    return tipoLlaveTexto(c.tipo);
  }

  /** El servidor ya la entrega enmascarada; aquí solo se deja ver el final, como una cuenta. */
  finalDestino(c: CuentaBancaria): string {
    return `****${(c.numero ?? '').slice(-4)}`;
  }

  aprobaciones(c: CuentaBancaria): number {
    return (c.aprobado_por ? 1 : 0) + (c.aprobado2_por ? 1 : 0);
  }

  /** Horas que faltan del bloqueo ante cambio de cuenta (0 = ya se puede pagar). */
  horasRestantes(c: CuentaBancaria): number {
    if (!c.bloqueada_hasta) return 0;
    const fin = new Date(c.bloqueada_hasta).getTime();
    return Math.max(0, Math.ceil((fin - Date.now()) / 3_600_000));
  }

  nombreBanco(c: CuentaBancaria): string {
    return c.banco_nombre ?? this.bancos().find(b => b.codigo === c.banco_codigo)?.nombre ?? c.banco_codigo;
  }

  nombreTipoCuenta(t: string): string {
    return TIPOS_CUENTA.find(x => x.codigo === t)?.nombre ?? t;
  }

  fechaIso(v: string | number | null): string | null {
    return v === null ? null : new Date(v).toISOString();
  }

  // ── Teclado ──────────────────────────────────────────────────────────────

  @HostListener('document:keydown', ['$event'])
  teclas(ev: KeyboardEvent): void {
    const hayDialogo = this.editorAbierto() || !!this.cuentasDe() || !!this.fusion();
    if (ev.key === 'Escape' && hayDialogo && !this.panel.abierto()) {
      ev.preventDefault();
      if (this.fusion()) this.fusion.set(null);
      else if (this.cuentasDe()) this.cerrarCuentas();
      else this.cerrarEditor();
    } else if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter' && this.editorAbierto()) {
      ev.preventDefault();
      this.guardar();
    } else if (ev.key === '/' && !hayDialogo && !esCampo(ev.target)) {
      ev.preventDefault();
      document.getElementById('ter-buscar')?.focus();
    }
  }
}

function esCampo(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
}

function escapar(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}
