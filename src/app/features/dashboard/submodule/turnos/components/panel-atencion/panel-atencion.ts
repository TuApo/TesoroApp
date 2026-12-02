import {
  HostListener,
  ElementRef,
  ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, effect, inject, input, signal, untracked,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { NavigationEnd, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs';
import { MatIconModule } from '@angular/material/icon';
import { Observable } from 'rxjs';

import { ContextoTurnosService, leerVista } from '../../service/contexto-turnos.service';
import { TurnosApiBase } from '@/app/core/turnos-api-base/turnos-api-base.service';
import { Apoyo, Caso, Clasificacion, Croquis, Franja, LecturaFormulario, MisAreas, PersonaContratacion, Punto, Servicio, Tiquete, Turno, TurnosService } from '../../service/turnos.service';
import { CierreTurno } from '../cierre-turno/cierre-turno';
import { CroquisSvg } from '../croquis-svg/croquis-svg';
import { VistaCaso, VistaCasoService } from '../../service/vista-caso.service';
import { PermissionsService } from '../../../../../../core/services/permissions.service';
import { obtenerUsuarioActual } from '../../../../../../core/utils/usuario-actual';

/**
 * La pestaña de atención: cuelga de la barra superior en cualquier pantalla.
 *
 * <p>Plegada es una PESTAÑA PEQUEÑA con un semáforo (verde/amarillo/rojo según cómo va
 * la sala) y lo mínimo: el puesto, el turno en curso y cuántos casos hay. Al pulsarla se
 * abre todo.
 *
 * <p>Abierta tiene dos mitades. La IZQUIERDA es el control del turno: el puesto, a quién
 * se atiende, quién sigue, y los botones de llamar, iniciar, finalizar, transferir y
 * aplazar. La DERECHA son los CASOS como pestañas de navegador: cada persona que se está
 * atendiendo es una pestaña que guarda la pantalla donde se iba y lo que se llevaba escrito;
 * volver a ella restaura esa vista, y se puede abrir en otra pestaña del navegador con la
 * misma sesión. Los datos del caso se leen solos de la pantalla (cédula, nombre, trámite).
 *
 * <p>`modo="pagina"` es la misma cosa a pantalla completa (ruta /turnos/atencion).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Colgante: el host no ocupa altura (el panel flota sobre la página, como el dock del chat).
  host: { '[class.tn-colapsador]': "modo() === 'colapsador'" },
  selector: 'app-panel-atencion',
  imports: [CommonModule, FormsModule, MatIconModule, CierreTurno, CroquisSvg],
  templateUrl: './panel-atencion.html',
  styleUrls: ['../../styles/turnos-comun.css', './panel-atencion.css'],
})
export class PanelAtencion implements OnInit {
  readonly modo = input<'colapsador' | 'pagina'>('colapsador');

  readonly ctx = inject(ContextoTurnosService);
  private api = inject(TurnosService);
  readonly apiBase = inject(TurnosApiBase);
  private vista = inject(VistaCasoService);
  private router = inject(Router);
  private permisos = inject(PermissionsService);
  private destroyRef = inject(DestroyRef);
  private host = inject(ElementRef) as ElementRef<HTMLElement>;

  readonly permitido = signal(false);
  readonly abierto = signal(false);
  readonly alto = signal(280);
  readonly ocupado = signal(false);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);

  readonly puntos = signal<Punto[]>([]);
  readonly servicios = signal<Servicio[]>([]);
  readonly puntoElegido = signal<string>('');
  /** Dónde puedo iniciar turno (áreas de mi rol o de las que soy miembro), mi jornada y mi horario. */
  readonly misAreas = signal<MisAreas | null>(null);
  readonly areaElegida = signal<string>('');
  /** Recepción: las citas de hoy, dar turno para ahora o agendar, y el formulario de la persona. */
  readonly citasHoy = signal<Turno[]>([]);
  readonly modoRecepcion = signal<'hoy' | 'cita'>('hoy');
  readonly lecturaFormulario = signal<LecturaFormulario | null>(null);
  readonly franjas = signal<Franja[]>([]);
  readonly cargandoFranjas = signal(false);
  cita = { fecha: new Date().toISOString().slice(0, 10), fecha_hora: '' };
  readonly avisoArea = this.ctx.avisoArea;
  readonly avisoEscalado = this.ctx.avisoEscalado;
  readonly cargandoPredeterminados = signal(false);
  /** Atención remota: cuántos esperan en otras oficinas por videollamada (si tengo el permiso). */
  readonly puedeRemoto = signal(false);
  readonly colaRemotaN = signal(0);
  /** Catálogo de cómo terminó la atención (obligatorio, con nota, para finalizar). */
  readonly clasificaciones = signal<Clasificacion[]>([]);
  /** Plano de la oficina para elegir el puesto "donde estoy" señalando el área. */
  readonly croquis = signal<Croquis | null>(null);
  readonly mapaAbierto = signal(false);
  readonly cargandoMapa = signal(false);
  /** Pedido de apoyo de mi oficina: motivo que se escribe antes de pedirlo. */
  readonly pidiendoApoyo = signal(false);
  readonly motivoApoyo = signal('');
  /** Terminar el turno / soltar el puesto con un turno delante: se confirma en línea (el turno vuelve a la cola). */
  readonly confirmando = signal<'terminar' | 'soltar' | null>(null);
  /** Móvil: el cuerpo ocupa la pantalla y se ve una mitad a la vez (mi puesto / por atender). */
  readonly mitadMovil = signal<'turno' | 'cola'>('turno');
  /** Móvil: el cuerpo se fija bajo la cabecera; su alto real se mide (cambia con la ruta y el ancho). */
  private readonly medirCabecera = effect(() => {
    if (!this.abierto() || typeof window === 'undefined') return;
    const el = this.host.nativeElement;
    const medir = () => el.style.setProperty('--tn-cab', Math.max(0, Math.round(el.getBoundingClientRect().top)) + 'px');
    medir();
    window.addEventListener('resize', medir, { passive: true });
    setTimeout(medir, 350);
    return () => window.removeEventListener('resize', medir);
  });
  readonly transfiriendo = signal(false);
  readonly servicioDestino = signal<string>('');
  readonly cerrandoCon = signal<'ATENDIDO' | 'NO_SE_PRESENTO' | 'CANCELADO' | null>(null);
  readonly motivoCierre = signal('');

  readonly nuevoCasoAbierto = signal(false);
  nuevoCaso = { nombre: '', documento: '', persona_nombre: '', motivo: '' };
  readonly renombrando = signal<string | null>(null);
  nombreTemporal = '';
  readonly notaTexto = signal('');
  readonly cerrandoCaso = signal<string | null>(null);
  resultadoCaso = '';

  /** Pestaña de caso con el menú desplegado. */
  readonly menuCaso = signal<string | null>(null);
  /** Nombre y descripción que se editan en el menú de la pestaña. */
  edicionCaso = { nombre: '', motivo: '' };
  /** El menú muestra solo lo esencial (nombre e ir a la pantalla); esto abre el resto. */
  readonly menuMas = signal(false);
  /** El cuerpo ya se pintó una vez: se deja en el DOM para que plegar/desplegar anime. */
  readonly montado = signal(false);
  /** Mientras se arrastra el asa no se anima la altura (iría a saltos). */
  readonly arrastrando = signal(false);

  // ── Recepción: registrar a la persona que llega y decir quién la atiende ──
  /** Qué muestra la mitad izquierda: mi puesto o el mostrador de recepción. */
  readonly mostrador = signal<'atender' | 'recepcion'>('atender');
  readonly puedeRecepcion = signal(false);
  readonly busqueda = signal('');
  readonly buscando = signal(false);
  readonly resultados = signal<PersonaContratacion[]>([]);
  readonly sinResultados = signal(false);
  readonly personaElegida = signal<PersonaContratacion | null>(null);
  readonly tiquete = signal<Tiquete | null>(null);
  readonly reasignando = signal<string | null>(null);
  recepcion = { documento: '', nombre: '', telefono: '', correo: '', empresa_usuaria_nombre: '', servicio_id: '', prioridad: 'NORMAL', asignado_punto_id: '', observaciones: '' };
  private temporizadorBusqueda: ReturnType<typeof setTimeout> | null = null;

  readonly ahora = this.ctx.ahora;
  readonly cola = this.ctx.cola;
  readonly enEspera = computed<Turno[]>(() => this.cola()?.en_espera ?? []);
  readonly enCurso = computed<Turno[]>(() => this.cola()?.en_curso ?? []);
  readonly turno = this.ctx.turnoActual;
  readonly siguiente = this.ctx.siguiente;
  readonly atencion = this.ctx.atencion;
  readonly casos = this.ctx.casosVivos;
  readonly casoActivo = this.ctx.casoActivo;
  readonly semaforo = this.ctx.semaforo;

  readonly puedeAbrirMas = computed(() => this.casos().length < this.ctx.maxCasos());
  /** ¿Hay algo en curso o pendiente? Si no, la pestaña cerrada se atenúa para no estorbar en la página. */
  readonly activo = computed(() => !!this.turno() || this.semaforo() === 'amarillo' || this.semaforo() === 'rojo'
    || !!this.ctx.avisoArea() || !!this.ctx.avisoEscalado() || !!this.ctx.avisoDevuelto() || this.apoyosAjenos().length > 0
    || !!this.casoRestaurando());
  /** Oficinas pidiendo apoyo hoy: la mía aparte de las demás (las demás se resaltan con animación). */
  readonly apoyos = computed<Apoyo[]>(() => this.atencion()?.apoyos ?? []);
  readonly apoyosAjenos = computed(() => this.apoyos().filter(a => a.oficina_id !== this.ctx.oficinaId()));
  readonly miApoyo = computed(() => this.apoyos().find(a => a.oficina_id === this.ctx.oficinaId()) ?? null);
  readonly apoyosTexto = computed(() => this.apoyosAjenos().map(a => a.oficina_nombre).join(', '));
  /** Áreas del plano que son puestos (capacidad > 0): las que se pueden señalar. */
  readonly areasDelMapa = computed(() => (this.croquis()?.areas ?? []).filter(a => a.activa && (a.capacidad ?? 0) > 0));

  /** Los puntos agrupados por área del plano: "Contratación" → sus 4 puestos; manuales aparte. */
  readonly gruposDePuntos = computed(() => {
    const grupos = new Map<string, { nombre: string; puntos: Punto[] }>();
    for (const p of this.puntos()) {
      const clave = p.area_id ?? (p.origen === 'MANUAL' ? '_manual' : '_sin');
      const nombre = p.area_nombre ? `${p.area_nombre}${p.area_piso ? ' · ' + p.area_piso : ''}` : (p.origen === 'MANUAL' ? 'Otros puestos' : 'Sin área');
      if (!grupos.has(clave)) grupos.set(clave, { nombre, puntos: [] });
      grupos.get(clave)!.puntos.push(p);
    }
    return [...grupos.values()];
  });
  readonly puntoElegidoInfo = computed<Punto | null>(() => this.puntos().find(p => p.id === this.puntoElegido()) ?? null);
  readonly jornada = computed(() => this.atencion()?.jornada ?? null);
  /** Puestos del área elegida para iniciar turno (o todos si no se eligió área). */
  readonly puntosDeArea = computed(() => {
    const a = this.misAreas()?.areas.find(x => x.id === this.areaElegida());
    const yo = this.miId();
    const lista = a ? a.puntos : (this.misAreas()?.areas.flatMap(x => x.puntos) ?? []);
    return lista.filter(p => !p.usuario_ref || p.usuario_ref === yo);
  });
  readonly citasPendientes = computed(() => this.citasHoy().filter(c => c.estado === 'AGENDADO'));
  readonly franjasLibres = computed(() => this.franjas().filter(f => f.disponible));
  /** Servicios que atiende mi puesto (vacío = todos): marca en la lista quién es "para mí". */
  readonly misServicios = computed<Set<string>>(() => new Set(this.puntoActualInfo()?.servicios ?? []));
  readonly puedoLlamar = computed(() => this.ctx.puestoAbierto() && !this.turno() && !this.ocupado());
  readonly puntoActualInfo = computed<Punto | null>(() => this.puntos().find(p => p.id === this.atencion()?.punto_id) ?? null);
  miId(): string { return obtenerUsuarioActual().id; }
  /** La ruta actual como señal: el "+" y "Guardar esta pantalla" reaccionan al instante. */
  readonly urlActual = signal(this.router.url);
  readonly enVistaDeTrabajo = computed(() => this.vista.esVistaDeTrabajo(this.urlActual()));
  /** Avance 0–100 de la restauración de un caso (barra bajo las pestañas). */
  readonly progresoRestaurar = this.vista.progreso;
  /** Caso que se está restaurando ahora mismo (para marcar su pestaña). */
  readonly casoRestaurando = signal<string | null>(null);

  /** Texto corto de la pestaña plegada. */
  readonly resumen = computed(() => {
    const a = this.atencion();
    const t = this.turno();
    if (!a?.punto_id) return a?.en_espera ? `Sin puesto · ${a.en_espera} esperando` : 'Sin puesto abierto';
    if (t) return `${a.punto_nombre} · ${t.codigo} ${etiquetaEstado(t.estado).toLowerCase()}`;
    return `${a.punto_nombre} · ${a.en_espera} en espera`;
  });

  readonly tituloSemaforo = computed(() => ({
    verde: 'Todo al día: nadie esperando',
    amarillo: 'Hay personas esperando o un turno llamado',
    rojo: 'La sala se desborda: muchos esperando o alguien lleva demasiado',
    neutro: 'Sin puesto abierto',
  } as Record<string, string>)[this.semaforo()]);

  private guardadoPref: ReturnType<typeof setTimeout> | null = null;
  private arrastre: { y0: number; alto0: number } | null = null;

  constructor() {
    this.router.events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd), takeUntilDestroyed())
      .subscribe(e => this.urlActual.set(e.urlAfterRedirects));
    effect(() => {
      const p = this.ctx.preferencia();
      if (!p) return;
      untracked(() => {
        this.abierto.set(!!p.panel_abierto);
        if (p.panel_abierto) this.montado.set(true);
        this.alto.set(Math.max(180, Math.min(720, p.panel_alto || 280)));
      });
    });
    effect(() => {
      const oficinaId = this.ctx.oficinaId();
      if (!oficinaId) { this.puntos.set([]); this.servicios.set([]); this.misAreas.set(null); return; }
      untracked(() => { this.cargarCatalogos(oficinaId); this.cargarMisAreas(oficinaId); });
    });
    // Cada vez que la cola se refresca (entró o salió alguien) la lista de citas de recepción también.
    effect(() => {
      this.ctx.cola();
      untracked(() => { if (this.mostrador() === 'recepcion') this.cargarCitas(); });
    });
  }

  ngOnInit(): void {
    this.permitido.set(this.modo() === 'pagina' || this.permisos.canReadRoute('/dashboard/turnos/atencion'));
    // Recepción = quien puede ver la cola: registra a la gente que llega y dice quién la atiende.
    this.puedeRecepcion.set(this.permisos.canReadRoute('/dashboard/turnos/cola'));
    this.puedeRemoto.set(this.permisos.canReadRoute('/dashboard/turnos/remoto'));
    if (this.permitido()) this.ctx.cargar();
    if (this.permitido() && this.puedeRemoto()) {
      const contar = () => this.api.colaRemota().subscribe({ next: c => this.colaRemotaN.set(c.filter(x => !x.es_mi_oficina).length), error: () => {} });
      contar();
      const cada = setInterval(contar, 45_000);
      this.destroyRef.onDestroy(() => clearInterval(cada));
    }
  }

  /** Puestos que se pueden asignar (del plano y manuales), con quien los ocupa. */
  readonly puntosAsignables = computed(() => this.puntos().filter(p => p.activo));
  readonly servicioElegido = computed(() => this.servicios().find(s => s.id === this.recepcion.servicio_id) ?? null);

  cambiarModo(m: 'atender' | 'recepcion'): void {
    this.mostrador.set(m);
    // Recepción es un formulario: en el colapsador se le da alto para que no quede apachurrado.
    if (m === 'recepcion' && this.modo() === 'colapsador' && this.alto() < 540) { this.alto.set(540); this.guardarPref({ panel_alto: 540 }); }
    if (m === 'recepcion' && !this.recepcion.servicio_id && this.servicios().length) this.recepcion.servicio_id = this.servicios()[0].id;
    if (m === 'recepcion') { this.cargarCitas(); if (this.modoRecepcion() === 'cita') this.cargarFranjas(); }
  }

  /** Búsqueda amplia en contratación (documento, nombre, correo o teléfono), con espera corta. */
  alEscribirBusqueda(q: string): void {
    this.busqueda.set(q);
    this.sinResultados.set(false);
    if (this.temporizadorBusqueda) clearTimeout(this.temporizadorBusqueda);
    const texto = q.trim();
    if (texto.length < 3) { this.resultados.set([]); return; }
    this.temporizadorBusqueda = setTimeout(() => this.buscarPersona(texto), 350);
  }

  buscarPersona(q = this.busqueda().trim()): void {
    if (q.length < 3) return;
    this.buscando.set(true);
    this.api.buscarPersonas(q).subscribe({
      next: lista => { this.resultados.set(lista.slice(0, 8)); this.sinResultados.set(!lista.length); this.buscando.set(false); },
      error: () => { this.resultados.set([]); this.sinResultados.set(true); this.buscando.set(false); },
    });
  }

  elegirPersona(p: PersonaContratacion): void {
    this.personaElegida.set(p);
    this.resultados.set([]);
    this.recepcion.documento = p.numero_documento ?? '';
    this.recepcion.nombre = this.nombreDe(p);
    this.recepcion.telefono = p.celular || p.whatsapp || '';
    this.recepcion.correo = p.email || '';
    this.recepcion.empresa_usuaria_nombre = p.vacante_empresa || '';
    this.busqueda.set(this.recepcion.nombre || this.recepcion.documento);
    this.consultarFormulario(this.recepcion.documento);
  }

  /** No está registrada: se registra con lo mínimo; lo escrito en la búsqueda sirve de arranque. */
  registrarNueva(): void {
    this.personaElegida.set(null);
    this.resultados.set([]);
    this.sinResultados.set(false);
    this.lecturaFormulario.set(null);
    const q = this.busqueda().trim();
    if (/^[\dxX][\d.]{4,}$/.test(q)) this.recepcion.documento = q.replace(/\./g, '');
    else if (q) this.recepcion.nombre = q;
  }

  limpiarRecepcion(): void {
    this.personaElegida.set(null);
    this.resultados.set([]);
    this.sinResultados.set(false);
    this.busqueda.set('');
    this.tiquete.set(null);
    this.lecturaFormulario.set(null);
    this.recepcion = { ...this.recepcion, documento: '', nombre: '', telefono: '', correo: '', empresa_usuaria_nombre: '', prioridad: 'NORMAL', observaciones: '' };
  }

  estadoPersona(p: PersonaContratacion): string {
    if (p.contrato_activo) return 'Contrato activo' + (p.codigo_contrato ? ' · ' + p.codigo_contrato : '');
    if (p.contratado) return 'Contratado';
    if (p.proceso_id) return 'En proceso de contratación';
    return 'Registrado';
  }

  nombreDe(p: PersonaContratacion): string {
    return (p.nombre || [p.primer_nombre, p.segundo_nombre, p.primer_apellido, p.segundo_apellido].filter(Boolean).join(' ')).trim() || 'Sin nombre';
  }

  /** Emite el turno desde el mostrador: persona + trámite + quién la atiende. */
  emitirDesdeRecepcion(): void {
    const of = this.ctx.oficinaId();
    const f = this.recepcion;
    if (!of || !f.servicio_id) return;
    const srv = this.servicioElegido();
    if (srv?.requiere_documento && !f.documento.trim()) { this.error.set('Este trámite exige la cédula'); setTimeout(() => this.error.set(null), 3000); return; }
    const p = this.personaElegida();
    this.correr(this.api.emitirTurno(of, {
      servicio_id: f.servicio_id, prioridad: f.prioridad, canal: 'RECEPCION',
      documento: f.documento.trim() || null, nombre: f.nombre.trim() || null, telefono: f.telefono.trim() || null,
      correo: f.correo.trim() || null, empresa_usuaria_nombre: f.empresa_usuaria_nombre.trim() || null,
      observaciones: f.observaciones.trim() || null,
      asignado_punto_id: f.asignado_punto_id || null,
      persona_ref: p ? String(p.id) : null, persona_origen: p ? (p.contrato_activo ? 'TRABAJADOR' : 'CANDIDATO') : null,
    }), t => {
      this.tiquete.set(t);
      this.ctx.recargarCola();
      this.ctx.refrescarEstado();
      const asignado = this.puntosAsignables().find(x => x.id === f.asignado_punto_id);
      this.aviso.set(`Turno ${t.turno.codigo} emitido${asignado ? ' · lo atiende ' + (asignado.usuario_nombre || asignado.nombre) : ''}`);
      this.recepcion = { ...this.recepcion, documento: '', nombre: '', telefono: '', correo: '', empresa_usuaria_nombre: '', prioridad: 'NORMAL', observaciones: '', asignado_punto_id: '' };
      this.personaElegida.set(null);
      this.busqueda.set('');
    });
  }

  /** Cambiar desde la lista quién atiende a alguien que ya está en espera. */
  reasignar(t: Turno, puntoId: string): void {
    this.reasignando.set(null);
    this.correr(this.api.asignarTurno(t.id, puntoId || null), () => this.ctx.recargarCola());
  }

  asignadoAMi(t: Turno): boolean {
    const yo = this.miId();
    return (!!t.asignado_usuario_ref && t.asignado_usuario_ref === yo) || (!!t.asignado_punto_id && t.asignado_punto_id === this.atencion()?.punto_id);
  }
  asignadoAOtro(t: Turno): boolean { return !!(t.asignado_punto_id || t.asignado_usuario_ref) && !this.asignadoAMi(t); }
  etiquetaAsignado(t: Turno): string { return t.asignado_usuario_nombre || t.asignado_punto_nombre || 'reservado'; }

  /** Abre el registro de la persona en contratación (el pipeline) con su cédula. */
  abrirFicha(documento: string | null): void {
    if (!documento) return;
    this.router.navigate(['/dashboard/hiring/recruitment-pipeline'], { queryParams: { cedula: documento } });
  }

  // ── Jornada: iniciar turno en un área (y en un puesto) ────────────────

  private cargarMisAreas(oficinaId: string): void {
    this.api.misAreas(oficinaId).subscribe({
      next: m => {
        this.misAreas.set(m);
        const actual = this.areaElegida();
        if (!m.areas.some(a => a.id === actual)) this.areaElegida.set(m.jornada?.area_id ?? m.horario_vigente?.area_id ?? m.areas[0]?.id ?? '');
        const pref = m.horario_vigente?.punto_id ?? this.ctx.preferencia()?.punto_id ?? null;
        if (pref && this.puntosDeArea().some(p => p.id === pref)) this.puntoElegido.set(pref);
        else if (!this.puntosDeArea().some(p => p.id === this.puntoElegido())) this.puntoElegido.set(this.puntosDeArea()[0]?.id ?? '');
      },
      error: () => this.misAreas.set(null),
    });
  }

  alElegirArea(id: string): void {
    this.areaElegida.set(id);
    if (!this.puntosDeArea().some(p => p.id === this.puntoElegido())) this.puntoElegido.set(this.puntosDeArea()[0]?.id ?? '');
  }

  /** "Iniciar turno": quedo en turno en el área (y con el puesto abierto, si elegí uno). */
  iniciarTurno(): void {
    const of = this.ctx.oficinaId();
    if (!of) return;
    const area = this.areaElegida() || null;
    const punto = this.puntoElegido() || null;
    this.correr(this.api.iniciarJornada(of, area, punto), e => {
      this.ctx.aplicarAtencion(e);
      if (punto) this.guardarPref({ punto_id: punto, oficina_id: of });
      const j = e.jornada;
      this.aviso.set(j ? `En turno en ${j.area_nombre || 'la oficina'}${e.punto_nombre ? ' · puesto ' + e.punto_nombre : ''}` : 'Turno iniciado');
      this.cargarMisAreas(of);
    });
  }

  /** Con un turno delante se confirma en línea: ese turno vuelve a la cola con prioridad (no queda colgado). */
  terminarTurno(confirmado = false): void {
    if (this.turno() && !confirmado) { this.confirmando.set('terminar'); return; }
    this.confirmando.set(null);
    this.correr(this.api.terminarJornada(), e => {
      this.ctx.aplicarAtencion(e);
      this.aviso.set('Turno terminado');
      const of = this.ctx.oficinaId();
      if (of) this.cargarMisAreas(of);
    });
  }

  // ── Plano de la oficina: elegir el puesto señalando el área ──────────────

  abrirMapa(): void {
    const of = this.ctx.oficinaId();
    if (!of) return;
    if (this.mapaAbierto()) { this.mapaAbierto.set(false); return; }
    this.mapaAbierto.set(true);
    if (this.croquis()) return;
    this.cargandoMapa.set(true);
    this.api.croquis(of).subscribe({
      next: c => { this.croquis.set(c); this.cargandoMapa.set(false); if (!c) { this.error.set('Esta oficina no tiene plano publicado'); setTimeout(() => this.error.set(null), 3000); } },
      error: () => { this.cargandoMapa.set(false); this.error.set('No se pudo cargar el plano'); setTimeout(() => this.error.set(null), 3000); },
    });
  }

  /** Clic en un área del plano: queda como área elegida y su primer puesto libre como puesto. */
  elegirEnMapa(e: { tipo: 'area' | 'elemento'; id: string }): void {
    if (e.tipo !== 'area') return;
    const area = this.croquis()?.areas.find(a => a.id === e.id);
    if (!area || (area.capacidad ?? 0) <= 0) { this.aviso.set('Esa área no es un puesto de atención'); setTimeout(() => this.aviso.set(null), 2500); return; }
    const mia = this.misAreas()?.areas.find(a => a.id === e.id);
    if (!mia) { this.error.set(`Su rol no atiende en ${area.nombre}`); setTimeout(() => this.error.set(null), 3000); return; }
    this.alElegirArea(e.id);
    this.mapaAbierto.set(false);
    this.aviso.set(`${area.nombre}${this.puntoElegidoInfo() ? ' · puesto ' + this.puntoElegidoInfo()!.nombre : ''}`);
    setTimeout(() => this.aviso.set(null), 2500);
  }

  // ── Apoyo entre oficinas ──────────────────────────────────────────────────

  /** Pide (o retira) apoyo a las demás oficinas: se resalta en todos los paneles hasta que se apague o cambie el día. */
  alternarApoyo(): void {
    const of = this.ctx.oficinaId();
    if (!of) return;
    if (this.miApoyo()) {
      this.correr(this.api.pedirApoyo(of, false), () => { this.pidiendoApoyo.set(false); this.aviso.set('Pedido de apoyo retirado'); this.ctx.refrescarEstado(); });
      return;
    }
    if (!this.pidiendoApoyo()) { this.pidiendoApoyo.set(true); return; }
    this.correr(this.api.pedirApoyo(of, true, this.motivoApoyo() || null), () => {
      this.pidiendoApoyo.set(false); this.motivoApoyo.set('');
      this.aviso.set('Apoyo pedido: las demás oficinas lo ven resaltado'); this.ctx.refrescarEstado();
    });
  }

  readonly DIAS = ['', 'L', 'M', 'X', 'J', 'V', 'S', 'D'];
  /** "L-V 8:00–17:00" / "L, X, V 14:00–22:00". */
  horarioTexto(h: { dias: string; hora_inicio: string; hora_fin: string } | null | undefined): string {
    if (!h) return '';
    const d = (h.dias || '').split('').map(Number).filter(n => n >= 1 && n <= 7);
    const seguidos = d.length >= 3 && d.every((v, i) => i === 0 || v === d[i - 1] + 1);
    const dias = seguidos ? `${this.DIAS[d[0]]}-${this.DIAS[d[d.length - 1]]}` : d.map(n => this.DIAS[n]).join(', ');
    return `${dias} ${h.hora_inicio.slice(0, 5)}–${h.hora_fin.slice(0, 5)}`;
  }

  horaDe(iso: string | null | undefined): string {
    if (!iso) return '';
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '' : d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
  }

  descartarAvisoArea(): void { this.ctx.avisoArea.set(null); }
  descartarAvisoEscalado(): void { this.ctx.avisoEscalado.set(null); }
  irARemoto(): void { this.router.navigate(['/dashboard/turnos/remoto']); }

  /** La oficina no tiene procesos: un administrador carga el catálogo de predeterminados desde aquí. */
  cargarPredeterminados(): void {
    const of = this.ctx.oficinaId();
    if (!of || !this.ctx.esAdmin()) return;
    this.cargandoPredeterminados.set(true);
    this.api.cargarPredeterminados(of).subscribe({
      next: creados => {
        this.cargandoPredeterminados.set(false);
        this.aviso.set(creados.length ? `${creados.length} procesos cargados; ajústelos en Control Oficina → Servicios` : 'La oficina ya tenía los procesos predeterminados');
        this.cargarCatalogos(of);
        setTimeout(() => { if (!this.recepcion.servicio_id && this.servicios().length) this.recepcion.servicio_id = this.servicios()[0].id; }, 400);
        setTimeout(() => this.aviso.set(null), 4000);
      },
      error: e => { this.cargandoPredeterminados.set(false); this.error.set(e?.error?.message || 'No se pudieron cargar los procesos'); setTimeout(() => this.error.set(null), 4000); },
    });
  }

  // ── Recepción: formulario del aspirante y citas ───────────────────────

  /** Al encontrar (o teclear) la cédula: ¿ya llenó el formulario de vacantes? */
  consultarFormulario(documento: string): void {
    const doc = (documento || '').replace(/\./g, '').trim();
    if (!/^[xX]?\d{4,}$/.test(doc)) { this.lecturaFormulario.set(null); return; }
    this.api.formularioEstado(doc).subscribe({
      next: l => {
        this.lecturaFormulario.set(l);
        // Si contratación la conoce, se completan solos los datos que falten.
        if (!this.recepcion.nombre && l.nombre) this.recepcion.nombre = l.nombre;
        if (!this.recepcion.telefono && l.telefono) this.recepcion.telefono = l.telefono;
        if (!this.recepcion.correo && l.correo) this.recepcion.correo = l.correo;
      },
      error: () => this.lecturaFormulario.set(null),
    });
  }

  /** ¿El trámite elegido exige mirar el formulario? Solo entonces se muestra el aviso. */
  readonly servicioVerificaFormulario = computed(() => !!this.servicioElegido()?.verificar_formulario);

  claseFormulario(estado: string | null | undefined, listo: boolean | null | undefined): string {
    if (!estado || estado === 'NO_APLICA' || estado === 'DESCONOCIDO') return '';
    if (listo) return 'tn-chip--ok';
    return estado === 'PARCIAL' ? 'tn-chip--warn' : 'tn-chip--danger';
  }

  cargarCitas(): void {
    const of = this.ctx.oficinaId();
    if (!of) { this.citasHoy.set([]); return; }
    this.api.citas(of).subscribe({ next: c => this.citasHoy.set(c), error: () => this.citasHoy.set([]) });
  }

  cambiarModoRecepcion(m: 'hoy' | 'cita'): void {
    this.modoRecepcion.set(m);
    if (m === 'cita') this.cargarFranjas();
  }

  cargarFranjas(): void {
    const of = this.ctx.oficinaId();
    const srv = this.recepcion.servicio_id;
    if (!of || !srv || !this.cita.fecha) { this.franjas.set([]); return; }
    this.cargandoFranjas.set(true);
    this.api.disponibilidad(of, srv, this.cita.fecha).subscribe({
      next: d => { this.franjas.set(d.franjas); this.cargandoFranjas.set(false); if (!d.franjas.some(f => f.inicio === this.cita.fecha_hora)) this.cita.fecha_hora = ''; },
      error: () => { this.franjas.set([]); this.cargandoFranjas.set(false); },
    });
  }

  /** Recepción agenda por la persona (empleado o aspirante que no lo hizo por la web). */
  agendarDesdeRecepcion(): void {
    const of = this.ctx.oficinaId();
    const f = this.recepcion;
    if (!of || !f.servicio_id || !this.cita.fecha_hora) return;
    const p = this.personaElegida();
    this.correr(this.api.agendar(of, {
      servicio_id: f.servicio_id, fecha_hora: this.cita.fecha_hora,
      documento: f.documento.trim() || null, nombre: f.nombre.trim() || null, telefono: f.telefono.trim() || null,
      correo: f.correo.trim() || null, empresa_usuaria_nombre: f.empresa_usuaria_nombre.trim() || null,
      observaciones: f.observaciones.trim() || null,
      persona_ref: p ? String(p.id) : null, persona_origen: p ? (p.contrato_activo ? 'TRABAJADOR' : 'CANDIDATO') : null,
    }), c => {
      this.aviso.set(`Cita ${c.turno.codigo} para el ${new Date(c.agendado_para).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`);
      this.recepcion = { ...this.recepcion, documento: '', nombre: '', telefono: '', correo: '', empresa_usuaria_nombre: '', prioridad: 'NORMAL', observaciones: '' };
      this.personaElegida.set(null);
      this.lecturaFormulario.set(null);
      this.busqueda.set('');
      this.cita.fecha_hora = '';
      this.cargarCitas();
      this.cargarFranjas();
    });
  }

  llegoCita(t: Turno): void {
    this.correr(this.api.citaLlego(t.id), r => { this.aviso.set(`${r.codigo} entró a la cola con prioridad de cita`); this.ctx.recargarCola(); this.ctx.refrescarEstado(); this.cargarCitas(); });
  }

  cancelarCita(t: Turno): void {
    if (!confirm(`¿Cancelar la cita ${t.codigo}${t.nombre ? ' de ' + t.nombre : ''}?`)) return;
    this.correr(this.api.citaCancelar(t.id), () => { this.aviso.set('Cita cancelada'); this.cargarCitas(); });
  }

  // ── Pestaña ───────────────────────────────────────────────────────────

  /**
   * Pulsar fuera del panel lo pliega solo (como el menú lateral): no hay que buscar
   * la pestaña para recuperar el área de trabajo. Se ignoran los clics dentro de los
   * desplegables y diálogos que el propio panel abre en el body (CDK / SweetAlert).
   */
  @HostListener('document:pointerdown', ['$event'])
  alPulsarFuera(evento: Event): void {
    if (this.modo() !== 'colapsador' || !this.abierto()) return;
    const destino = evento.target as Node | null;
    if (!destino || !destino.isConnected) return;
    if (this.host.nativeElement.contains(destino)) return;
    if ((destino as Element).closest?.('.cdk-overlay-container, .swal2-container')) return;
    this.abierto.set(false);
    this.menuCaso.set(null);
    this.guardarPref({ panel_abierto: false });
  }

  alternar(): void {
    this.abierto.update(v => !v);
    if (this.abierto()) this.montado.set(true);
    this.menuCaso.set(null);
    this.guardarPref({ panel_abierto: this.abierto() });
  }

  iniciarArrastre(e: PointerEvent): void {
    this.arrastre = { y0: e.clientY, alto0: this.alto() };
    this.arrastrando.set(true);
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }
  moverArrastre(e: PointerEvent): void {
    if (!this.arrastre) return;
    this.alto.set(Math.max(180, Math.min(720, this.arrastre.alto0 + (e.clientY - this.arrastre.y0))));
  }
  terminarArrastre(): void {
    this.arrastrando.set(false);
    if (!this.arrastre) return;
    this.arrastre = null;
    this.guardarPref({ panel_alto: this.alto() });
  }

  private guardarPref(cambio: Record<string, unknown>): void {
    if (this.guardadoPref) clearTimeout(this.guardadoPref);
    this.guardadoPref = setTimeout(() => {
      this.api.guardarPreferencias(cambio).subscribe({ next: p => this.ctx.aplicarPreferencia(p), error: () => {} });
    }, 400);
  }

  // ── Puesto ────────────────────────────────────────────────────────────

  private cargarCatalogos(oficinaId: string): void {
    if (!this.clasificaciones().length) this.api.clasificaciones().subscribe({ next: l => this.clasificaciones.set(l), error: () => {} });
    this.croquis.set(null);
    this.api.puntos(oficinaId).subscribe({
      next: lista => {
        this.puntos.set(lista.filter(p => p.activo));
        const pref = this.ctx.preferencia()?.punto_id;
        if (pref && lista.some(p => p.id === pref)) this.puntoElegido.set(pref);
        else if (!this.puntoElegido() && lista.length) this.puntoElegido.set(lista[0].id);
      },
      error: () => this.puntos.set([]),
    });
    this.api.servicios(oficinaId).subscribe({ next: s => this.servicios.set(s.filter(x => x.activo)), error: () => this.servicios.set([]) });
  }

  abrirPuesto(): void {
    const punto = this.puntoElegido();
    if (!punto) return;
    this.correr(this.api.abrirPuesto(punto), e => {
      this.ctx.aplicarAtencion(e);
      this.guardarPref({ punto_id: punto, oficina_id: this.ctx.oficinaId() });
      this.aviso.set(`Puesto ${e.punto_nombre} abierto`);
    });
  }

  cerrarPuesto(confirmado = false): void {
    if (this.turno() && !confirmado) { this.confirmando.set('soltar'); return; }
    this.confirmando.set(null);
    this.correr(this.api.cerrarPuesto(), e => { this.ctx.aplicarAtencion(e); this.aviso.set('Puesto cerrado'); });
  }

  // ── Turno ─────────────────────────────────────────────────────────────

  llamar(turnoId?: string): void {
    const a = this.atencion();
    if (!a?.punto_id) return;
    this.correr(this.api.llamar(a.punto_id, turnoId ?? null), t => {
      this.ctx.aplicarTurno(t);
      this.ctx.refrescarEstado();
      this.sonar();
    });
  }

  rellamar(): void { const t = this.turno(); if (t) this.llamar(t.id); }

  iniciar(): void {
    const t = this.turno();
    if (!t) return;
    this.correr(this.api.iniciar(t.id), r => { this.ctx.aplicarTurno(r); this.ctx.refrescarEstado(); });
  }

  /** Finalizar abre el cierre con clasificación y nota (obligatorias); "no llegó" y "cancelar" piden solo un motivo opcional. */
  pedirCierre(resultado: 'ATENDIDO' | 'NO_SE_PRESENTO' | 'CANCELADO'): void {
    if (resultado === 'ATENDIDO' && !this.clasificaciones().length) this.api.clasificaciones().subscribe({ next: l => this.clasificaciones.set(l), error: () => {} });
    this.cerrandoCon.set(resultado);
    this.motivoCierre.set('');
  }

  cerrar(resultado: 'ATENDIDO' | 'NO_SE_PRESENTO' | 'CANCELADO', cierre?: { clasificacion: string; nota: string }): void {
    const t = this.turno();
    if (!t) return;
    this.correr(this.api.cerrarTurno(t.id, resultado, this.motivoCierre() || null, cierre?.nota ?? null, cierre?.clasificacion ?? null), r => {
      this.ctx.aplicarTurno(r);
      this.cerrandoCon.set(null);
      this.ctx.refrescarEstado();
      if (this.ctx.preferencia()?.auto_llamar && resultado === 'ATENDIDO') setTimeout(() => this.llamar(), 400);
    });
  }

  transferir(): void {
    const t = this.turno();
    const destino = this.servicioDestino();
    if (!t || !destino) return;
    this.correr(this.api.transferir(t.id, destino, null, true), () => {
      this.transfiriendo.set(false);
      this.servicioDestino.set('');
      this.ctx.refrescarEstado();
      this.aviso.set('Turno transferido; nace con prioridad en el otro servicio');
    });
  }

  aplazar(): void {
    const t = this.turno();
    if (!t) return;
    this.correr(this.api.aplazar(t.id, 'La persona pidió un momento'), () => this.ctx.refrescarEstado());
  }

  alternarAutoLlamar(): void {
    const v = !this.ctx.preferencia()?.auto_llamar;
    this.guardarPref({ auto_llamar: v });
    this.ctx.preferencia.update(p => (p ? { ...p, auto_llamar: v } : p));
  }

  // ── Casos (pestañas) ──────────────────────────────────────────────────

  /**
   * "+" : guarda la VISTA ACTUAL como un caso nuevo. Los datos se leen solos de la
   * pantalla (cédula, nombre, trámite); si no hay nada que leer, el caso se llama como
   * la pantalla. Si hay un turno en curso, el caso nace de él.
   */
  guardarVistaComoCaso(): void {
    const t = this.turno();
    const datos = this.vista.datosDeLaVista();
    const foto = this.vista.esVistaDeTrabajo() ? this.vista.capturar() : null;
    // El nombre de la pestaña resume lo que había en la pantalla (título, persona o lo
    // buscado, fechas, filtros). Si hay persona, el servidor arma el suyo con cédula y nombre;
    // y si la pantalla sabe describirse (su resumen va en el motivo) el nombre queda
    // automático, para que siga a la persona y al paso cuando cambien.
    const conPersona = !!(datos.documento || datos.persona_nombre);
    const seDescribe = !!foto?.resumen;
    const cuerpo = {
      turno_id: t?.id ?? null, oficina_id: this.ctx.oficinaId(),
      nombre: conPersona || seDescribe || !foto ? null : this.vista.resumenDeLaVista(),
      documento: datos.documento, persona_nombre: datos.persona_nombre, telefono: datos.telefono, correo: datos.correo,
      motivo: datos.motivo, activar: true,
    };
    this.correr(this.api.abrirCaso(cuerpo), c => {
      this.ctx.aplicarCaso(c);
      this.ctx.preferencia.update(p => (p ? { ...p, caso_activo_id: c.id } : p));
      this.pausarOtros(c.id);
      if (foto) {
        this.api.actualizarCaso(c.id, { contexto_json: JSON.stringify(foto) }).subscribe({ next: r => this.ctx.aplicarCaso(r), error: () => {} });
      }
      this.aviso.set(foto ? `Caso guardado con la pantalla "${foto.titulo ?? ''}"` : 'Caso abierto');
    });
  }

  abrirCasoDelTurno(): void { this.guardarVistaComoCaso(); }

  crearCasoManual(): void {
    const f = this.nuevoCaso;
    if (!f.nombre.trim() && !f.documento.trim() && !f.persona_nombre.trim()) return;
    this.correr(this.api.abrirCaso({
      oficina_id: this.ctx.oficinaId(), nombre: f.nombre.trim() || null,
      documento: f.documento.trim() || null, persona_nombre: f.persona_nombre.trim() || null,
      motivo: f.motivo.trim() || null, activar: true,
    }), c => {
      this.ctx.aplicarCaso(c);
      this.ctx.preferencia.update(p => (p ? { ...p, caso_activo_id: c.id } : p));
      this.pausarOtros(c.id);
      this.nuevoCaso = { nombre: '', documento: '', persona_nombre: '', motivo: '' };
      this.nuevoCasoAbierto.set(false);
    });
  }

  /** Clic en una pestaña: activa el caso y vuelve a la pantalla donde se iba, con sus datos. */
  irACaso(c: Caso): void {
    this.menuCaso.set(null);
    if (this.casoActivo()?.id === c.id) { this.volverAlCaso(c); return; }
    // Antes de soltar el caso actual se le guarda su foto: es lo que se va a restaurar después.
    this.ctx.guardarVistaDelCasoActivo();
    this.correr(this.api.activarCaso(c.id), r => {
      this.ctx.aplicarCaso(r);
      this.ctx.preferencia.update(p => (p ? { ...p, caso_activo_id: r.id } : p));
      this.pausarOtros(r.id);
      this.volverAlCaso(r);
    });
  }

  volverAlCaso(c: Caso): void {
    const v = leerVista(c.contexto_json);
    if (!v.ruta) {
      this.aviso.set('Este caso aún no tiene pantalla guardada: navegue a una y la recordará');
      setTimeout(() => this.aviso.set(null), 3500);
      return;
    }
    this.ctx.restaurando.set(true);
    this.casoRestaurando.set(c.id);
    this.vista.restaurar(v).finally(() => setTimeout(() => { this.ctx.restaurando.set(false); this.casoRestaurando.set(null); }, 700));
  }

  abrirEnPestanaNueva(c: Caso): void {
    this.ctx.guardarVistaDelCasoActivo();
    window.open(this.vista.enlaceDeCaso(c.id), '_blank', 'noopener');
  }

  copiarEnlace(c: Caso): void {
    navigator.clipboard?.writeText(this.vista.enlaceDeCaso(c.id)).then(() => { this.aviso.set('Enlace del caso copiado'); setTimeout(() => this.aviso.set(null), 2000); });
  }

  pausarCaso(c: Caso): void {
    if (this.casoActivo()?.id === c.id) this.ctx.guardarVistaDelCasoActivo();
    this.correr(this.api.pausarCaso(c.id), r => this.ctx.aplicarCaso(r));
  }

  fijarCaso(c: Caso): void {
    this.correr(this.api.actualizarCaso(c.id, { fijado: !c.fijado }), r => this.ctx.aplicarCaso(r));
  }

  empezarRenombrar(c: Caso): void { this.renombrando.set(c.id); this.nombreTemporal = c.nombre; }

  guardarNombre(c: Caso): void {
    const nombre = this.nombreTemporal.trim();
    this.renombrando.set(null);
    if (!nombre || nombre === c.nombre) return;
    this.correr(this.api.actualizarCaso(c.id, { nombre }), r => this.ctx.aplicarCaso(r));
  }

  nombreAutomatico(c: Caso): void {
    this.correr(this.api.actualizarCaso(c.id, { nombre_automatico: true }), r => this.ctx.aplicarCaso(r));
  }

  /** Vuelve a leer la pantalla actual y completa los datos vacíos del caso. */
  releerDatos(c: Caso): void {
    const d = this.vista.datosDeLaVista();
    const cambio: Record<string, string | null> = {};
    if (!c.documento && d.documento) cambio['documento'] = d.documento;
    if (!c.persona_nombre && d.persona_nombre) cambio['persona_nombre'] = d.persona_nombre;
    if (!c.telefono && d.telefono) cambio['telefono'] = d.telefono;
    if (!c.correo && d.correo) cambio['correo'] = d.correo;
    if (!c.motivo && d.motivo) cambio['motivo'] = d.motivo;
    if (!Object.keys(cambio).length) { this.aviso.set('No encontré datos nuevos en esta pantalla'); setTimeout(() => this.aviso.set(null), 2500); return; }
    this.correr(this.api.actualizarCaso(c.id, cambio), r => { this.ctx.aplicarCaso(r); this.ctx.guardarVistaDelCasoActivo(); });
  }

  pedirCerrarCaso(c: Caso): void { this.cerrandoCaso.set(c.id); this.resultadoCaso = ''; }

  cerrarCasoPorId(id: string): void {
    const c = this.casos().find(x => x.id === id);
    if (c) this.cerrarCaso(c);
  }

  cerrarCaso(c: Caso): void {
    this.correr(this.api.cerrarCaso(c.id, this.resultadoCaso || null), () => {
      this.ctx.casos.update(l => l.filter(x => x.id !== c.id));
      this.cerrandoCaso.set(null);
      if (this.ctx.preferencia()?.caso_activo_id === c.id) {
        this.ctx.preferencia.update(p => (p ? { ...p, caso_activo_id: null } : p));
      }
    });
  }

  agregarNota(): void {
    const c = this.casoActivo();
    const texto = this.notaTexto().trim();
    if (!c || !texto) return;
    this.correr(this.api.agregarNota(c.id, texto), () => {
      this.notaTexto.set('');
      this.ctx.aplicarCaso({ ...c, notas: (c.notas ?? 0) + 1 });
      this.aviso.set('Nota guardada');
    });
  }

  private pausarOtros(activoId: string): void {
    this.ctx.casos.update(l => l.map(x => (x.id !== activoId && x.estado === 'ABIERTO' ? { ...x, estado: 'PAUSADO' as const, activado_en: null } : x)));
  }

  // ── Presentación ──────────────────────────────────────────────────────

  estado(t: Turno): string { return etiquetaEstado(t.estado); }
  vistaDe(c: Caso): VistaCaso { return leerVista(c.contexto_json); }
  tienePantalla(c: Caso): boolean { return !!leerVista(c.contexto_json).ruta; }
  camposGuardados(c: Caso): number { return Object.keys(leerVista(c.contexto_json).campos ?? {}).length; }

  tiempoCaso(c: Caso): string {
    let seg = c.segundos_activo ?? 0;
    if (c.estado === 'ABIERTO' && c.activado_en) {
      const desde = new Date(c.actualizado_en ?? c.activado_en).getTime();
      seg += Math.max(0, Math.floor((this.ahora() - desde) / 1000));
    }
    return formatearDuracion(seg);
  }

  tiempoTurno(t: Turno): string {
    const inicio = t.estado === 'EN_ATENCION' ? t.iniciado_en : (t.llamado_en ?? t.creado_en);
    if (!inicio) return '';
    return formatearDuracion(Math.max(0, Math.floor((this.ahora() - new Date(inicio).getTime()) / 1000)));
  }

  esperaMaxima(): string {
    const s = this.atencion()?.espera_max_seg;
    return s ? formatearDuracion(s) : '';
  }

  colorCaso(c: Caso): string { return c.color || '#2B59F0'; }

  // ── Lista de personas por atender ─────────────────────────────────────

  minutosEspera(t: Turno): number { return Math.max(0, Math.floor((this.ahora() - new Date(t.creado_en).getTime()) / 60000)); }
  esperaTexto(t: Turno): string {
    const m = this.minutosEspera(t);
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60}`;
  }
  /** Verde hasta 5 min, ámbar hasta 15, rojo después. */
  nivelEspera(t: Turno): 'ok' | 'warn' | 'danger' {
    const m = this.minutosEspera(t);
    return m >= 15 ? 'danger' : m >= 5 ? 'warn' : 'ok';
  }
  paraMi(t: Turno): boolean {
    if (this.asignadoAMi(t)) return true;
    if (this.asignadoAOtro(t)) return false;
    // Estoy en turno en su área: es de los míos aunque el puesto filtre por servicio.
    const j = this.jornada();
    if (j?.area_id && t.area_id === j.area_id) return true;
    const s = this.misServicios();
    return s.size === 0 || s.has(t.servicio_id);
  }
  iconoCanal(canal: string): string {
    return ({ QR: 'qr_code_2', KIOSCO: 'touch_app', RECEPCION: 'support_agent', WEB: 'language', AGENDADO: 'event' } as Record<string, string>)[canal] ?? 'confirmation_number';
  }
  llamarEste(t: Turno): void { if (this.puedoLlamar()) this.llamar(t.id); }

  // ── Menú de una pestaña de caso ───────────────────────────────────────

  alternarMenuCaso(c: Caso, e: Event): void {
    e.stopPropagation();
    const abrir = this.menuCaso() !== c.id;
    this.menuCaso.set(abrir ? c.id : null);
    this.menuMas.set(false);
    if (abrir) this.edicionCaso = { nombre: c.nombre, motivo: c.motivo ?? '' };
  }

  /** Guarda nombre y descripción desde el menú de la pestaña. */
  guardarDatosCaso(c: Caso): void {
    const nombre = this.edicionCaso.nombre.trim();
    const motivo = this.edicionCaso.motivo.trim();
    const cambio: { nombre?: string; motivo?: string | null } = {};
    if (nombre && nombre !== c.nombre) cambio.nombre = nombre;
    if (motivo !== (c.motivo ?? '')) cambio.motivo = motivo || null;
    if (!Object.keys(cambio).length) { this.menuCaso.set(null); return; }
    this.correr(this.api.actualizarCaso(c.id, cambio), r => { this.ctx.aplicarCaso(r); this.menuCaso.set(null); this.aviso.set('Caso actualizado'); });
  }
  cerrarMenuCaso(): void { this.menuCaso.set(null); }
  casoDelMenu(): Caso | null { const id = this.menuCaso(); return this.casos().find(c => c.id === id) ?? null; }

  /** El "+" de la fila de pestañas: guarda la pantalla actual, o abre el caso a mano si no hay pantalla de trabajo. */
  nuevoCasoDesdeMas(): void {
    if (!this.puedeAbrirMas()) return;
    if (this.enVistaDeTrabajo() || this.turno()) this.guardarVistaComoCaso();
    else this.nuevoCasoAbierto.set(true);
  }

  private correr<T>(obs: Observable<T>, ok: (v: T) => void): void {
    this.ocupado.set(true);
    this.error.set(null);
    obs.subscribe({
      next: v => { this.ocupado.set(false); ok(v); setTimeout(() => this.aviso.set(null), 2500); },
      error: e => {
        this.ocupado.set(false);
        const msg = (e as { error?: { message?: string; error?: string } })?.error;
        this.error.set(msg?.message || msg?.error || 'No se pudo completar la acción');
        setTimeout(() => this.error.set(null), 4000);
      },
    });
  }

  private sonar(): void {
    if (!this.ctx.preferencia()?.sonido) return;
    try {
      const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.value = 0.08;
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.18);
    } catch { /* sin audio */ }
  }
}

export function etiquetaEstado(e: string): string {
  return ({
    EN_ESPERA: 'En espera', LLAMADO: 'Llamado', EN_ATENCION: 'En atención', ATENDIDO: 'Atendido',
    NO_SE_PRESENTO: 'No se presentó', CANCELADO: 'Cancelado', TRANSFERIDO: 'Transferido', APLAZADO: 'Aplazado',
  } as Record<string, string>)[e] ?? e;
}

export function formatearDuracion(seg: number): string {
  const h = Math.floor(seg / 3600);
  const m = Math.floor((seg % 3600) / 60);
  const s = seg % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** Compatibilidad con quien importaba el lector del contexto desde aquí. */
export const leerContexto = leerVista;
