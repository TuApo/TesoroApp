import { HttpErrorResponse } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable, delay, of, throwError } from 'rxjs';

import {
  AlertaVr, AreaVr, ComandoVr, Dimensiones, EmparejarVisor, EstadoConexion, EstadoSesion, EventoStream, EventoVr,
  FiltroHistorial, ModoVr, NivelVr, NuevaPersonaInvitada, NuevaSesion, Pagina, PersonaVr, ProgresoActividad,
  RecordJuego, ResultadoCargo, ResultadoModulo, ResultadoSesion, ResumenCandidatoVr, SalaVr, SesionResumen, SesionVr,
  TipoComando, VisorVr,
} from '../models/vr.models';
import { ACTIVIDADES, actividadesDeArea, comandoValido, nombreActividad } from '../models/vr.catalogo';
import { VrFuente } from './vr-fuente';

/**
 * MODO SIMULADO: ms-vr en memoria para ver y probar el submódulo sin backend
 * (`?vr_mock=1` o `environment.vrMock`). Arranca con 4 visores en estados distintos
 * (libre, en actividad con alertas, esperando consentimiento, desconectado con resultado)
 * y un motor que avanza las actividades, confirma comandos con retraso y emite los
 * mismos eventos que el SSE real. Todo se pierde al recargar.
 */

const LATENCIA = 220;
const MAX_SEG = 120;

function iso(msAtras = 0): string { return new Date(Date.now() - msAtras).toISOString(); }
function uuid(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}
/** Pseudoaleatorio con semilla: el historial sale igual en cada carga (capturas comparables). */
function lcg(semilla: number) { let s = semilla; return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296; }
function error(status: number, codigo: string, mensaje: string): Observable<never> {
  return throwError(() => new HttpErrorResponse({ status, error: { error: codigo, mensaje } }));
}

const PERSONAS: PersonaVr[] = [
  { id: 101, tipo_doc: 'CC', numero_documento: '1032454821', nombres: 'María Fernanda', apellidos: 'López Ruiz', oficina: 'Madrid', vacante: 'Operaria poscosecha · Flores La Esmeralda', invitado: false },
  { id: 102, tipo_doc: 'CC', numero_documento: '80120193', nombres: 'José Antonio', apellidos: 'Ramírez Peña', oficina: 'Madrid', vacante: 'Operario de cultivo · Rosas del Campo', invitado: false },
  { id: 103, tipo_doc: 'CC', numero_documento: '39770412', nombres: 'Luz Dary', apellidos: 'Gómez Torres', oficina: 'Facatativá', vacante: 'Clasificadora · Flores Sabana', invitado: false },
  { id: 104, tipo_doc: 'CC', numero_documento: '1070998812', nombres: 'Yeison', apellidos: 'Castro Mora', oficina: 'Funza', vacante: 'Bouquetero · Flores La Esmeralda', invitado: false },
  { id: 105, tipo_doc: 'CC', numero_documento: '52887341', nombres: 'Ana Milena', apellidos: 'Rojas Díaz', oficina: 'Madrid', vacante: null, invitado: false },
  { id: 106, tipo_doc: 'PPT', numero_documento: '5512309', nombres: 'Daniela', apellidos: 'Pérez Linares', oficina: 'Facatativá', vacante: 'Operaria poscosecha · Flores Sabana', invitado: false },
  { id: 107, tipo_doc: 'CC', numero_documento: '1013665420', nombres: 'Brayan Stiven', apellidos: 'Suárez Gil', oficina: 'Funza', vacante: 'Operario de cultivo · Rosas del Campo', invitado: false },
  { id: 108, tipo_doc: 'CC', numero_documento: '20456778', nombres: 'Blanca Nieves', apellidos: 'Cárdenas', oficina: 'Madrid', vacante: 'Empacadora · Flores La Esmeralda', invitado: false },
  { id: 'inv-1', tipo_doc: 'CC', numero_documento: '1001234567', nombres: 'Carolina', apellidos: 'Méndez', oficina: null, vacante: null, invitado: true },
];

function etiqueta(p: PersonaVr): string {
  const nombre = (p.nombres || '').split(' ')[0];
  const ini = (p.apellidos || '').trim().charAt(0);
  return `${nombre}${ini ? ' ' + ini + '.' : ''} · ${(p.numero_documento || '').slice(-4)}`;
}
function nombreCompleto(p: PersonaVr | null): string | null { return p ? `${p.nombres} ${p.apellidos ?? ''}`.trim() : null; }

/** Igual que el §7 del contrato (versión resumida para el simulador). */
function calificar(modulos: ResultadoModulo[], modo: ModoVr): Omit<ResultadoSesion, 'total_visor' | 'discrepancia' | 'aprobado' | 'cargos' | 'duracion_s' | 'reglas_version'> {
  const grupo = (ids: string[]) => {
    const ms = modulos.filter(m => ids.includes(m.activity_id) && m.total > 0);
    return ms.length ? ms.reduce((s, m) => s + m.correct / m.total, 0) / ms.length : -1;
  };
  const ref: Record<string, number> = { m2: 150, m3: 120, m4: 240, m5: 300, c1: 120, c2: 90, c3: 90 };
  const vel = modulos.filter(m => ref[m.activity_id] && m.seconds > 0);
  const items = modulos.reduce((s, m) => s + m.total, 0);
  const dim: Dimensiones = {
    conocimiento: grupo(['m1', 'm3', 'm7', 'c3']),
    visual: grupo(['m2']),
    procedimiento: grupo(['m4', 'm5', 'c1', 'c2']),
    velocidad: vel.length ? vel.reduce((s, m) => s + Math.min(1, ref[m.activity_id] / m.seconds), 0) / vel.length : -1,
    destreza: items ? Math.max(0, 1 - modulos.reduce((s, m) => s + m.drops + m.regrabs, 0) / items) : -1,
  };
  const pesos: Record<keyof Dimensiones, number> = { conocimiento: 20, visual: 25, procedimiento: 30, velocidad: 15, destreza: 10 };
  let suma = 0, pesoTotal = 0;
  (Object.keys(pesos) as (keyof Dimensiones)[]).forEach(k => { if (dim[k] >= 0) { suma += dim[k] * pesos[k]; pesoTotal += pesos[k]; } });
  const total = pesoTotal ? Math.round((suma / pesoTotal) * 1000) / 10 : 0;
  const critico = modulos.some(m => m.critical);
  let nivel: NivelVr = 'NoAptoTodavia';
  if (!critico && total >= 90) nivel = dim.velocidad >= 0.75 ? 'Experto' : 'Operario';
  else if (!critico && total >= 75) nivel = 'Operario';
  else if (!critico && total >= 60) nivel = 'Aprendiz';
  const estrellas = total >= 90 ? 5 : total >= 75 ? 4 : total >= 60 ? 3 : total >= 40 ? 2 : 1;
  return { total, nivel, estrellas, error_critico: critico, dimensiones: dim, modulos };
}

function moduloAzar(id: string, r: () => number, critico = false): ResultadoModulo {
  const total = 8 + Math.floor(r() * 6);
  const correct = Math.min(total, Math.round(total * (0.5 + r() * 0.5)));
  return {
    activity_id: id, graded: true, correct, total, errors: total - correct, drops: Math.floor(r() * 3),
    regrabs: Math.floor(r() * 2), seconds: Math.round((60 + r() * 200) * 10) / 10, max_seconds: id === 'm5' ? 300 : 240,
    not_attempted: 0, critical: critico,
  };
}

function cargosAzar(r: () => number): ResultadoCargo[] {
  const base: [string, string, string[]][] = [
    ['p1', 'clasificadora', ['visual', 'fina']], ['p2', 'bouquetera', ['fina', 'visual', 'agarre']],
    ['p3', 'cortadora', ['agarre', 'fuerza']], ['p4', 'empacadora', ['orden', 'agarre']],
  ];
  return base.map(([cargo_id, cargo, habilidades]) => {
    const nt = [1, 3, 5][Math.floor(r() * 3)], nc = [1, 3, 5][Math.floor(r() * 3)];
    return { cargo_id, cargo, seconds: Math.round(20 + r() * 40), calidad: Math.round(r() * 100) / 100, errores: Math.floor(r() * 4),
      fin_tiempo: r() < 0.2, nota_tiempo: nt, nota_calidad: nc, nota: (nt + nc) / 2, habilidades };
  }).sort((a, b) => b.nota - a.nota);
}

@Injectable({ providedIn: 'root' })
export class VrMockFuente extends VrFuente {
  private salasLista: SalaVr[] = [{ id: 1, nombre: 'Sala Madrid' }, { id: 2, nombre: 'Sala Facatativá' }];
  private visoresLista: VisorVr[] = [];
  private sesiones = new Map<string, SesionVr>();
  private eventosPorSesion = new Map<string, EventoVr[]>();
  private personas = [...PERSONAS];
  private oyentes = new Set<(e: EventoStream) => void>();
  private idEvento = 1;
  private idComando = 900;
  private seq = 5000;
  private reloj: ReturnType<typeof setInterval> | null = null;
  private tick = 0;
  /** session_id → ms en que la persona "acepta" en el visor (simulado). */
  private consentimientoEn = new Map<string, number>();
  private proximoEvento = new Map<string, number>();

  constructor() {
    super();
    this.sembrar();
    if (typeof window !== 'undefined') this.reloj = setInterval(() => this.avanzar(), 1000);
  }

  // ───────────────────────── API (§10) ─────────────────────────

  salas() { return this.ok([...this.salasLista]); }
  crearSala(nombre: string) {
    const s = { id: Math.max(0, ...this.salasLista.map(x => x.id)) + 1, nombre };
    this.salasLista.push(s);
    return this.ok(s);
  }

  visores() { return this.ok(this.visoresLista.map(v => this.copia(v))); }

  emparejar(b: EmparejarVisor) {
    if (!/^\d{6}$/.test(b.codigo)) return error(400, 'codigo_invalido', 'El código debe tener 6 dígitos.');
    if (b.codigo === '000000') return error(404, 'codigo_no_encontrado', 'Ese código no existe o ya venció. Pida uno nuevo en el visor.');
    const id = Math.max(0, ...this.visoresLista.map(v => v.id)) + 1;
    const v: VisorVr = {
      id, device_id: uuid(), nombre: b.nombre, color: b.color, sala_id: b.sala_id,
      sala_nombre: this.salasLista.find(s => s.id === b.sala_id)?.nombre ?? null, estado_registro: 'ACTIVO',
      modelo: 'Quest 3S', app_version: '0.2.0', ultimo_latido: iso(), battery: 1, charging: true, headset_on: false,
      state: 'idle_ready', session_id: null, activity_id: null, time_left_s: null, sesion: null, alertas: [],
    };
    this.visoresLista.push(v);
    this.emitirVisor(v);
    return this.ok(this.copia(v));
  }

  editarVisor(id: number, cambios: Partial<Pick<VisorVr, 'nombre' | 'color' | 'sala_id'>>) {
    const v = this.visoresLista.find(x => x.id === id);
    if (!v) return error(404, 'visor_no_encontrado', 'No existe ese visor.');
    Object.assign(v, cambios);
    v.sala_nombre = this.salasLista.find(s => s.id === v.sala_id)?.nombre ?? null;
    this.emitirVisor(v);
    return this.ok(this.copia(v));
  }

  revocarVisor(id: number) {
    const v = this.visoresLista.find(x => x.id === id);
    if (!v) return error(404, 'visor_no_encontrado', 'No existe ese visor.');
    v.estado_registro = 'REVOCADO';
    v.state = 'pairing';
    v.sesion = null; v.session_id = null;
    this.emitirVisor(v);
    return this.ok(undefined as void);
  }

  comandoVisor(visorId: number, tipo: TipoComando, datos: Record<string, unknown> = {}) {
    const v = this.visoresLista.find(x => x.id === visorId);
    if (!v) return error(404, 'visor_no_encontrado', 'No existe ese visor.');
    const c: ComandoVr = { comando_id: ++this.idComando, tipo, estado: 'ENVIADO', creado_en: iso() };
    setTimeout(() => {
      if (this.sinSenal(v)) return; // desconectado: se queda sin confirmar
      c.estado = comandoValido(tipo, v.state) ? 'EJECUTADO' : 'RECHAZADO';
      c.confirmado_en = iso();
      if (c.estado === 'RECHAZADO') c.motivo = 'estado_invalido';
      if (c.estado === 'EJECUTADO' && tipo === 'reset_for_next') this.liberar(v);
      this.emitir({ nombre: 'evento', datos: this.evento(v.session_id, v.id, 'command_ack', { comando_id: c.comando_id, tipo, estado: c.estado, motivo: c.motivo }) });
    }, 1200);
    void datos;
    return this.ok({ ...c });
  }

  buscarPersonas(q: string) {
    const t = normal(q);
    if (t.length < 2) return this.ok([]);
    return this.ok(this.personas.filter(p => normal(`${p.nombres} ${p.apellidos} ${p.numero_documento}`).includes(t)).slice(0, 12));
  }

  crearPersona(b: NuevaPersonaInvitada) {
    if (this.personas.some(p => p.numero_documento === b.numero_documento)) {
      return error(409, 'persona_existe', 'Ya hay una persona con ese documento: búsquela.');
    }
    const p: PersonaVr = { id: `inv-${Date.now()}`, ...b, oficina: null, vacante: null, invitado: true };
    this.personas.push(p);
    return this.ok(p);
  }

  crearSesion(b: NuevaSesion) {
    const v = this.visoresLista.find(x => x.id === b.visor_id);
    if (!v) return error(404, 'visor_no_encontrado', 'No existe ese visor.');
    if (v.sesion && ['ASIGNADA', 'EN_CURSO'].includes(v.sesion.estado)) return error(409, 'sesion_ocupada', 'Ese visor ya tiene una sesión activa.');
    if (this.sinSenal(v)) return error(409, 'visor_desconectado', 'El visor no responde. Revise que esté prendido y con wifi.');
    const persona = this.personas.find(p => String(p.id) === String(b.persona_id) || p.numero_documento === b.numero_documento) ?? null;
    if (!persona) return error(404, 'persona_no_encontrada', 'No se encontró a la persona.');
    const acts = b.actividades?.length ? b.actividades
      : b.modo === 'Cargo' ? ['p1', 'p2', 'p3', 'p4'] : actividadesDeArea(b.area).map(a => a.id).filter(id => id !== 'm6');
    const s = this.nuevaSesion(v, persona, b.modo, b.area, acts, 'ASIGNADA', b.cultivo_difficulty ?? null);
    v.state = 'assigned';
    this.consentimientoEn.set(s.id, Date.now() + 9000);
    this.evento(s.id, v.id, 'command_sent', { tipo: 'start_session' });
    this.sincronizarVisor(v, s);
    return this.ok(this.copia(s));
  }

  sesion(id: string) {
    const s = this.sesiones.get(id);
    return s ? this.ok(this.copia(s)) : error(404, 'sesion_no_encontrada', 'No existe esa sesión.');
  }

  eventos(id: string, desde?: number | null) {
    const lista = this.eventosPorSesion.get(id) ?? [];
    return this.ok(lista.filter(e => desde == null || e.id > desde).map(e => ({ ...e })));
  }

  comando(sesionId: string, tipo: TipoComando, datos: Record<string, unknown> = {}) {
    const s = this.sesiones.get(sesionId);
    if (!s) return error(404, 'sesion_no_encontrada', 'No existe esa sesión.');
    const v = this.visoresLista.find(x => x.id === s.visor_id);
    const c: ComandoVr = { comando_id: ++this.idComando, tipo, estado: 'ENVIADO', creado_en: iso() };
    s.comandos.unshift(c);
    this.evento(s.id, s.visor_id, 'command_sent', { tipo, comando_id: c.comando_id });
    this.emitirSesion(s);
    setTimeout(() => this.ejecutar(s, v ?? null, c, datos), 1400);
    return this.ok({ ...c });
  }

  vincular(sesionId: string, p: { persona_id?: number | string; numero_documento?: string }) {
    const s = this.sesiones.get(sesionId);
    if (!s) return error(404, 'sesion_no_encontrada', 'No existe esa sesión.');
    const persona = this.personas.find(x => String(x.id) === String(p.persona_id) || x.numero_documento === p.numero_documento);
    if (!persona) return error(404, 'persona_no_encontrada', 'No se encontró a la persona.');
    s.persona = persona;
    s.persona_etiqueta = etiqueta(persona);
    if (s.resultado) s.resultado.aprobado = this.aprobado(s);
    this.emitirSesion(s);
    return this.ok(this.copia(s));
  }

  historial(f: FiltroHistorial): Observable<Pagina<SesionResumen>> {
    const persona = normal(f.persona || '');
    const desde = f.desde ? new Date(f.desde + 'T00:00:00').getTime() : -Infinity;
    const hasta = f.hasta ? new Date(f.hasta + 'T23:59:59').getTime() : Infinity;
    const filas = [...this.sesiones.values()]
      .filter(s => {
        const t = new Date(s.creada_en).getTime();
        if (t < desde || t > hasta) return false;
        if (persona && !normal(`${nombreCompleto(s.persona) ?? ''} ${s.persona?.numero_documento ?? ''}`).includes(persona)) return false;
        if (f.visor && s.visor_id !== Number(f.visor)) return false;
        if (f.modo && s.modo !== f.modo) return false;
        if (f.estado && s.estado !== f.estado) return false;
        if (f.aprobado === 'true' && !s.resultado?.aprobado) return false;
        if (f.aprobado === 'false' && s.resultado?.aprobado) return false;
        return true;
      })
      .sort((a, b) => b.creada_en.localeCompare(a.creada_en))
      .map(s => this.resumen(s));
    return this.ok({ filas: filas.slice(f.page * f.size, (f.page + 1) * f.size), total: filas.length });
  }

  informePdf(sesionId: string) {
    const s = this.sesiones.get(sesionId);
    if (!s) return error(404, 'sesion_no_encontrada', 'No existe esa sesión.');
    return this.ok(pdfSimple([
      'Informe de sesion VR (SIMULADO)', `Sesion ${s.id}`, `Persona: ${nombreCompleto(s.persona) ?? 'sin vincular'}`,
      `Modo: ${s.modo}  Area: ${s.area ?? '-'}`, `Puntaje: ${s.resultado?.total ?? '-'}  Nivel: ${s.resultado?.nivel ?? '-'}`,
      'Puntajes y umbrales provisionales en piloto.', 'No usar como unico criterio de contratacion.',
    ]));
  }

  certificadoPdf(certificadoId: number) {
    const s = [...this.sesiones.values()].find(x => x.certificado?.id === certificadoId);
    if (!s?.certificado) return error(404, 'certificado_no_encontrado', 'No existe ese certificado.');
    return this.ok(pdfSimple([
      'CERTIFICADO DE COMPETENCIA VR (SIMULADO)', nombreCompleto(s.persona) ?? '', `Documento ${s.persona?.numero_documento ?? ''}`,
      `${s.area} - ${s.resultado?.nivel}`, `Codigo ${s.certificado.codigo}`, s.certificado.vigente ? 'VIGENTE' : 'ANULADO',
    ]));
  }

  anularCertificado(certificadoId: number, motivo: string) {
    const s = [...this.sesiones.values()].find(x => x.certificado?.id === certificadoId);
    if (!s?.certificado) return error(404, 'certificado_no_encontrado', 'No existe ese certificado.');
    if (!motivo.trim()) return error(400, 'motivo_requerido', 'Escriba el motivo.');
    s.certificado.vigente = false;
    s.certificado.anulado_motivo = motivo.trim();
    this.emitirSesion(s);
    return this.ok(undefined as void);
  }

  actividades() {
    return this.ok(ACTIVIDADES.map(a => ({ id: a.id, nombre: a.nombre, area: a.area, graded: true })));
  }

  informeCargosPdf(sesionId: string) {
    const s = this.sesiones.get(sesionId);
    if (!s?.resultado?.cargos.length) return error(404, 'sin_cargos', 'Esta sesión no tiene ranking de cargos.');
    return this.ok(pdfSimple(['Informe de cargos VR (SIMULADO)', ...s.resultado.cargos.map((c, i) => `${i + 1}. ${c.cargo}  nota ${c.nota}`)]));
  }

  records(juego?: string | null) {
    const r = lcg(77);
    const nombres = ['Mafe', 'Yeison', 'Luz', 'Brayan', 'Dani', 'Ana', 'Blanca', 'Jose', 'Caro', 'Stiven'];
    const juegos = ['rosas_rapidas', 'cuenta_tallos', 'memoria_flores'];
    const lista: RecordJuego[] = [];
    for (const j of juegos) for (let i = 0; i < 9; i++) {
      lista.push({ juego: j, player_name: nombres[Math.floor(r() * nombres.length)], score: Math.round(300 + r() * 2700),
        correct: Math.round(10 + r() * 40), errors: Math.floor(r() * 8), best_streak: Math.round(2 + r() * 18),
        seconds: Math.round(40 + r() * 140), visor_nombre: `Visor ${1 + Math.floor(r() * 4)}`, t: iso(Math.floor(r() * 20 * 864e5)) });
    }
    return this.ok(lista.filter(x => !juego || x.juego === juego).sort((a, b) => b.score - a.score));
  }

  resumenCandidato(doc: string) {
    const sesiones = [...this.sesiones.values()].filter(s => s.persona?.numero_documento === doc);
    const aprobada = sesiones.filter(s => s.certificado?.vigente).sort((a, b) => b.creada_en.localeCompare(a.creada_en))[0];
    const ultima = sesiones.filter(s => s.resultado).sort((a, b) => b.creada_en.localeCompare(a.creada_en))[0];
    const r: ResumenCandidatoVr = {
      certificado_vigente: !!aprobada, nivel: (aprobada ?? ultima)?.resultado?.nivel ?? null,
      total: (aprobada ?? ultima)?.resultado?.total ?? null, fecha: (aprobada ?? ultima)?.terminada_en ?? null,
      sesiones: sesiones.length, ultimo_informe_url: ultima ? `/sesiones/${ultima.id}/informe.pdf` : null,
      certificado_url: aprobada?.certificado ? `/certificados/${aprobada.certificado.id}.pdf` : null,
    };
    return this.ok(r);
  }

  stream(onEvento: (e: EventoStream) => void, onEstado: (e: EstadoConexion) => void) {
    onEstado('conectando');
    const t = setTimeout(() => onEstado('conectado'), 300);
    this.oyentes.add(onEvento);
    return { cerrar: () => { clearTimeout(t); this.oyentes.delete(onEvento); onEstado('cerrado'); } };
  }

  // ───────────────────────── Motor de la simulación ─────────────────────────

  private ejecutar(s: SesionVr, v: VisorVr | null, c: ComandoVr, datos: Record<string, unknown>) {
    if (!v || this.sinSenal(v)) return; // sin latido: se queda "sin confirmar"
    if (!comandoValido(c.tipo, v.state)) {
      c.estado = 'RECHAZADO'; c.motivo = 'estado_invalido'; c.confirmado_en = iso();
      this.evento(s.id, v.id, 'command_ack', { comando_id: c.comando_id, tipo: c.tipo, estado: 'RECHAZADO', motivo: 'estado_invalido' });
      this.emitirSesion(s);
      return;
    }
    c.estado = 'EJECUTADO'; c.confirmado_en = iso();
    this.evento(s.id, v.id, 'command_ack', { comando_id: c.comando_id, tipo: c.tipo, estado: 'EJECUTADO' });
    switch (c.tipo) {
      case 'replay_instruction': this.evento(s.id, v.id, 'replay', { activity_id: s.actividad_actual, source: 'command' }); break;
      case 'skip_activity': this.terminarActividad(s, v, true); break;
      case 'pause': v.state = 'paused'; s.pausada = true; this.evento(s.id, v.id, 'state', { state: 'paused' }); break;
      case 'resume': v.state = s.actividad_actual ? 'activity' : 'tutorial'; s.pausada = false; this.evento(s.id, v.id, 'state', { state: v.state }); break;
      case 'end_session': this.cerrarSesion(s, v); break;
      case 'abort_session':
        s.estado = 'ABORTADA'; s.terminada_en = iso();
        s.comandos.forEach(x => { if (x.estado === 'ENVIADO') x.estado = 'VENCIDO'; });
        this.evento(s.id, v.id, 'session_aborted', { reason: 'command', detalle: datos['reason'] ?? null });
        this.liberar(v);
        break;
      case 'reset_for_next': this.liberar(v); break;
    }
    this.sincronizarVisor(v, s);
  }

  private avanzar() {
    this.tick++;
    const ahora = Date.now();
    for (const v of this.visoresLista) {
      if (v.estado_registro !== 'ACTIVO' || v.id === 4) continue; // el 4 está "sin wifi"
      const s = v.session_id ? this.sesiones.get(v.session_id) : null;
      let cambio = this.tick % 5 === 0;
      if (s?.estado === 'ASIGNADA' && (this.consentimientoEn.get(s.id) ?? Infinity) <= ahora) {
        this.consentimientoEn.delete(s.id);
        s.estado = 'EN_CURSO'; s.iniciada_en = iso(); v.state = 'tutorial'; v.headset_on = true;
        this.evento(s.id, v.id, 'consent', { accepted: true });
        this.evento(s.id, v.id, 'session_begin', { origen: 'TABLET', modo: s.modo, area: s.area, actividades: s.actividades });
        this.proximoEvento.set(s.id, ahora + 4000);
        cambio = true;
      } else if (s?.estado === 'EN_CURSO' && v.state === 'tutorial' && (this.proximoEvento.get(s.id) ?? 0) <= ahora) {
        this.evento(s.id, v.id, 'tutorial_end', { seconds: 41 });
        this.empezarActividad(s, v, s.actividades[0]);
        cambio = true;
      } else if (s?.estado === 'EN_CURSO' && v.state === 'activity') {
        v.time_left_s = Math.max(0, (v.time_left_s ?? MAX_SEG) - 1);
        s.time_left_s = v.time_left_s;
        if ((this.proximoEvento.get(s.id) ?? 0) <= ahora) {
          this.eventoDeActividad(s, v);
          this.proximoEvento.set(s.id, ahora + 2500 + Math.random() * 2500);
        }
        if (v.time_left_s === 0) this.terminarActividad(s, v, false);
        cambio = true;
      }
      if (v.battery != null && !v.charging && this.tick % 30 === 0) { v.battery = Math.max(0.03, v.battery - 0.01); cambio = true; }
      if (cambio) { v.ultimo_latido = iso(); this.sincronizarVisor(v, s ?? null); }
    }
  }

  private empezarActividad(s: SesionVr, v: VisorVr, id: string | undefined) {
    if (!id) { this.cerrarSesion(s, v); return; }
    s.actividad_actual = id; v.activity_id = id; v.state = 'activity';
    v.time_left_s = MAX_SEG; s.time_left_s = MAX_SEG;
    const p = s.progreso.find(x => x.activity_id === id);
    if (p) { p.estado = 'en_curso'; p.planned_items = 10; p.max_seconds = MAX_SEG; }
    this.evento(s.id, v.id, 'activity_start', { activity_id: id, graded: s.modo !== 'Train', planned_items: 10, max_seconds: MAX_SEG });
  }

  private eventoDeActividad(s: SesionVr, v: VisorVr) {
    const id = s.actividad_actual!;
    const p = s.progreso.find(x => x.activity_id === id);
    if (!p) return;
    const r = Math.random();
    if (r < 0.62) { p.correct++; this.evento(s.id, v.id, 'answer', { activity_id: id, item: `rosa_${p.correct + p.errors}`, correct: true }); }
    else if (r < 0.82) { p.errors++; this.evento(s.id, v.id, 'answer', { activity_id: id, item: `rosa_${p.correct + p.errors}`, correct: false }); }
    else if (r < 0.92) { p.drops++; this.evento(s.id, v.id, 'drop', { activity_id: id, object: 'tallo' }); }
    else { p.idle_nudges++; this.evento(s.id, v.id, 'idle_nudge', { activity_id: id, idle_s: 12 }); }
    if (p.correct + p.errors >= (p.planned_items ?? 10)) this.terminarActividad(s, v, false);
  }

  private terminarActividad(s: SesionVr, v: VisorVr, saltada: boolean) {
    const id = s.actividad_actual;
    const p = s.progreso.find(x => x.activity_id === id);
    if (!id || !p) return;
    p.estado = saltada ? 'saltada' : 'terminada';
    p.seconds = MAX_SEG - (v.time_left_s ?? 0);
    this.evento(s.id, v.id, 'activity_end', {
      activity_id: id, correct: p.correct, total: p.planned_items ?? p.correct + p.errors, errors: p.errors, drops: p.drops,
      timed_out: !saltada && v.time_left_s === 0, skipped_by_command: saltada, critical: p.critical,
    });
    const idx = s.actividades.indexOf(id);
    this.empezarActividad(s, v, s.actividades[idx + 1]);
  }

  private cerrarSesion(s: SesionVr, v: VisorVr) {
    if (s.estado !== 'EN_CURSO') return;
    for (const p of s.progreso) if (p.estado === 'en_curso') p.estado = 'terminada';
    s.sickness = 'bien';
    this.evento(s.id, v.id, 'sickness', { answer: 'bien' });
    const modulos: ResultadoModulo[] = s.progreso.filter(p => p.estado !== 'pendiente').map(p => ({
      activity_id: p.activity_id, graded: s.modo !== 'Train', correct: p.correct, total: Math.max(p.planned_items ?? 0, p.correct + p.errors),
      errors: p.errors, drops: p.drops, regrabs: p.regrabs, seconds: p.seconds ?? 60, max_seconds: p.max_seconds ?? MAX_SEG,
      not_attempted: Math.max(0, (p.planned_items ?? 0) - p.correct - p.errors), critical: p.critical, skipped_by_command: p.estado === 'saltada',
    }));
    this.finalizar(s, modulos, s.modo === 'Cargo' ? cargosAzar(Math.random) : []);
    v.state = 'report'; v.activity_id = null; v.time_left_s = null;
    this.evento(s.id, v.id, 'session_end', { total: s.resultado?.total, nivel: s.resultado?.nivel });
  }

  private finalizar(s: SesionVr, modulos: ResultadoModulo[], cargos: ResultadoCargo[], totalVisor?: number) {
    const base = calificar(modulos, s.modo);
    s.estado = 'COMPLETADA';
    s.terminada_en = s.terminada_en ?? iso();
    s.actividad_actual = null;
    s.resultado = {
      ...base, cargos, total_visor: totalVisor ?? base.total, discrepancia: Math.abs((totalVisor ?? base.total) - base.total) > 0.5,
      duracion_s: 600 + Math.round(Math.random() * 400), reglas_version: 'servidor-1 · visor-0.2.0', aprobado: false,
    };
    s.resultado.aprobado = this.aprobado(s);
    if (s.resultado.aprobado) {
      s.certificado = { id: 400 + this.sesiones.size, codigo: `VR-2026-${String(400 + this.sesiones.size).padStart(6, '0')}`, vigente: true, emitido_en: s.terminada_en };
    }
  }

  private aprobado(s: SesionVr): boolean {
    const r = s.resultado;
    return !!r && (s.modo === 'Exam' || s.modo === 'Mixed') && s.estado === 'COMPLETADA' && r.nivel !== 'NoAptoTodavia'
      && !r.error_critico && !!s.persona?.numero_documento;
  }

  private liberar(v: VisorVr) {
    v.state = 'idle_ready'; v.session_id = null; v.activity_id = null; v.time_left_s = null; v.sesion = null; v.headset_on = false;
    v.alertas = [];
    this.emitirVisor(v);
  }

  private sinSenal(v: VisorVr): boolean {
    return !v.ultimo_latido || Date.now() - new Date(v.ultimo_latido).getTime() > 15_000;
  }

  /** Copia el estado de la sesión a la tarjeta del visor y emite ambos. */
  private sincronizarVisor(v: VisorVr, s: SesionVr | null) {
    if (s && ['ASIGNADA', 'EN_CURSO', 'COMPLETADA'].includes(s.estado) && v.session_id === s.id) {
      v.sesion = {
        id: s.id, estado: s.estado, modo: s.modo, area: s.area, persona_nombre: nombreCompleto(s.persona), persona_etiqueta: s.persona_etiqueta,
        actividades_total: s.actividades.length, actividades_hechas: s.progreso.filter(p => p.estado === 'terminada' || p.estado === 'saltada').length,
        iniciada_en: s.iniciada_en,
      };
      s.alertas = this.alertasDeSesion(s);
      v.alertas = s.alertas;
    }
    if (s) this.emitirSesion(s);
    this.emitirVisor(v);
  }

  private alertasDeSesion(s: SesionVr): AlertaVr[] {
    const a: AlertaVr[] = [];
    const p = s.progreso.find(x => x.activity_id === s.actividad_actual);
    if (p && p.idle_nudges >= 2) a.push({ tipo: 'quieta_repetido', activity_id: p.activity_id, mensaje: `Quieta ${p.idle_nudges} veces en «${nombreActividad(p.activity_id)}»` });
    if (s.sickness === 'mal' || s.sickness === 'regular') a.push({ tipo: 'mareo', mensaje: `Dice que se siente ${s.sickness}` });
    if (s.progreso.some(x => x.critical)) a.push({ tipo: 'error_critico' });
    if (s.comandos.some(c => c.estado === 'ENVIADO' && Date.now() - new Date(c.creado_en).getTime() > 30_000)) a.push({ tipo: 'comando_sin_confirmar' });
    if (s.resultado?.discrepancia) a.push({ tipo: 'discrepancia' });
    return a;
  }

  private nuevaSesion(v: VisorVr | null, persona: PersonaVr | null, modo: ModoVr, area: AreaVr | null, actividades: string[],
                      estado: EstadoSesion, dificultad: number | null, creadaMsAtras = 0): SesionVr {
    const s: SesionVr = {
      id: uuid(), visor_id: v?.id ?? null, visor_nombre: v?.nombre ?? null, persona, persona_etiqueta: persona ? etiqueta(persona) : null,
      origen: persona ? 'TABLET' : 'VISOR', modo, area: modo === 'Cargo' ? null : area, actividades, cultivo_difficulty: dificultad,
      estado, creada_en: iso(creadaMsAtras), iniciada_en: estado === 'ASIGNADA' ? null : iso(creadaMsAtras - 60_000), terminada_en: null,
      iniciada_por: persona ? 'Carolina (Tablet sala)' : null, actividad_actual: null, time_left_s: null, pausada: false, sickness: null,
      progreso: actividades.map(id => ({ activity_id: id, estado: 'pendiente', correct: 0, errors: 0, drops: 0, regrabs: 0, idle_nudges: 0,
        planned_items: null, seconds: null, max_seconds: null, critical: false })),
      comandos: [], alertas: [], resultado: null, certificado: null,
    };
    this.sesiones.set(s.id, s);
    this.eventosPorSesion.set(s.id, []);
    if (v && (estado === 'ASIGNADA' || estado === 'EN_CURSO')) { v.session_id = s.id; }
    return s;
  }

  private evento(sessionId: string | null, visorId: number | null, tipo: string, datos: Record<string, any>): EventoVr {
    const e: EventoVr = { id: this.idEvento++, seq: ++this.seq, t: iso(), session_id: sessionId, visor_id: visorId, tipo, datos };
    if (sessionId) this.eventosPorSesion.get(sessionId)?.push(e);
    this.emitir({ nombre: 'evento', datos: e });
    return e;
  }

  private emitirVisor(v: VisorVr) { this.emitir({ nombre: 'visor', datos: this.copia(v) }); }
  private emitirSesion(s: SesionVr) { this.emitir({ nombre: 'sesion', datos: this.copia(s) }); }
  private emitir(e: EventoStream) { for (const o of [...this.oyentes]) { try { o(e); } catch { /* pantalla cerrada */ } } }

  private resumen(s: SesionVr): SesionResumen {
    return {
      id: s.id, creada_en: s.creada_en, visor_id: s.visor_id, visor_nombre: s.visor_nombre, persona_id: s.persona?.id ?? null,
      persona_nombre: nombreCompleto(s.persona), numero_documento: s.persona?.numero_documento ?? null, origen: s.origen, modo: s.modo,
      area: s.area, estado: s.estado, total: s.resultado?.total ?? null, nivel: s.resultado?.nivel ?? null,
      aprobado: s.resultado ? s.resultado.aprobado : null, discrepancia: !!s.resultado?.discrepancia,
      codigo_candidato: s.persona?.numero_documento?.slice(-8) ?? String(1000 + (s.id.charCodeAt(0) % 900)),
    };
  }

  private ok<T>(v: T): Observable<T> { return of(v).pipe(delay(LATENCIA)); }
  private copia<T>(v: T): T { return JSON.parse(JSON.stringify(v)); }

  // ───────────────────────── Datos iniciales ─────────────────────────

  private sembrar() {
    const visor = (id: number, nombre: string, color: string, sala: number, extra: Partial<VisorVr>): VisorVr => ({
      id, device_id: uuid(), nombre, color, sala_id: sala, sala_nombre: this.salasLista.find(s => s.id === sala)!.nombre,
      estado_registro: 'ACTIVO', modelo: 'Quest 3', app_version: '0.2.0', ultimo_latido: iso(1000), battery: 0.9, charging: false,
      headset_on: false, state: 'idle_ready', session_id: null, activity_id: null, time_left_s: null, wifi_rssi: -55,
      pending_messages: 0, sesion: null, alertas: [], ...extra,
    });
    const v1 = visor(1, 'Visor 1', '#22C55E', 1, { battery: 0.92, charging: true });
    const v2 = visor(2, 'Visor 2', '#2B59F0', 1, { battery: 0.17, headset_on: true, state: 'activity', wifi_rssi: -71 });
    const v3 = visor(3, 'Visor 3', '#F59E0B', 1, { battery: 0.64, state: 'assigned' });
    const v4 = visor(4, 'Visor 4', '#8B5CF6', 2, { battery: 0.41, state: 'report', ultimo_latido: iso(47_000), pending_messages: 12, wifi_rssi: -88 });
    this.visoresLista = [v1, v2, v3, v4];

    // Visor 2: prueba en curso, con 2 ayudas por quietud y un comando viejo sin confirmar.
    const s2 = this.nuevaSesion(v2, PERSONAS[0], 'Exam', 'Poscosecha', ['m1', 'm2', 'm3', 'm5'], 'EN_CURSO', null, 6 * 60_000);
    Object.assign(s2.progreso[0], { estado: 'terminada', correct: 8, errors: 2, drops: 1, planned_items: 10, seconds: 96, max_seconds: MAX_SEG });
    Object.assign(s2.progreso[1], { estado: 'en_curso', correct: 4, errors: 1, drops: 0, idle_nudges: 2, planned_items: 12, max_seconds: MAX_SEG });
    s2.actividad_actual = 'm2'; v2.activity_id = 'm2'; v2.time_left_s = 63; s2.time_left_s = 63;
    s2.comandos.push({ comando_id: 880, tipo: 'replay_instruction', estado: 'ENVIADO', creado_en: iso(42_000) });
    const ev = (tipo: string, datos: Record<string, any>, msAtras: number) => {
      const e = this.evento(s2.id, 2, tipo, datos); e.t = iso(msAtras);
    };
    ev('consent', { accepted: true }, 330_000);
    ev('session_begin', { origen: 'TABLET', modo: 'Exam', area: 'Poscosecha' }, 328_000);
    ev('tutorial_end', { seconds: 44 }, 280_000);
    ev('activity_start', { activity_id: 'm1' }, 279_000);
    ev('answer', { activity_id: 'm1', correct: true }, 260_000);
    ev('drop', { activity_id: 'm1', object: 'tallo' }, 230_000);
    ev('activity_end', { activity_id: 'm1', correct: 8, total: 10 }, 183_000);
    ev('activity_start', { activity_id: 'm2' }, 180_000);
    ev('answer', { activity_id: 'm2', correct: false }, 150_000);
    ev('idle_nudge', { activity_id: 'm2', idle_s: 12 }, 120_000);
    ev('answer', { activity_id: 'm2', correct: true }, 90_000);
    ev('idle_nudge', { activity_id: 'm2', idle_s: 12 }, 50_000);
    ev('command_sent', { tipo: 'replay_instruction', comando_id: 880 }, 42_000);
    this.proximoEvento.set(s2.id, Date.now() + 3000);

    // Visor 3: asignado, esperando que la persona acepte en el visor.
    const s3 = this.nuevaSesion(v3, PERSONAS[1], 'Mixed', 'Cultivo', ['c1', 'c2', 'c3'], 'ASIGNADA', 2, 50_000);
    this.evento(s3.id, 3, 'command_sent', { tipo: 'start_session' }).t = iso(50_000);
    this.consentimientoEn.set(s3.id, Date.now() + 40_000);

    // Visor 4: terminó una prueba (resultado con discrepancia y certificado) y perdió el wifi.
    const s4 = this.nuevaSesion(v4, PERSONAS[2], 'Exam', 'Poscosecha', ['m1', 'm2', 'm3', 'm4', 'm5', 'm7'], 'EN_CURSO', null, 25 * 60_000);
    v4.session_id = s4.id;
    const mods4: ResultadoModulo[] = [
      { activity_id: 'm1', graded: true, correct: 9, total: 10, errors: 1, drops: 0, regrabs: 0, seconds: 88, max_seconds: 120, not_attempted: 0, critical: false },
      { activity_id: 'm2', graded: true, correct: 10, total: 12, errors: 2, drops: 1, regrabs: 0, seconds: 98.2, max_seconds: 120, not_attempted: 0, critical: false },
      { activity_id: 'm3', graded: true, correct: 7, total: 10, errors: 3, drops: 0, regrabs: 0, seconds: 140, max_seconds: 180, not_attempted: 0, critical: false },
      { activity_id: 'm4', graded: true, correct: 6, total: 8, errors: 2, drops: 2, regrabs: 1, seconds: 230, max_seconds: 240, not_attempted: 0, critical: false },
      { activity_id: 'm5', graded: true, correct: 7, total: 9, errors: 2, drops: 1, regrabs: 1, seconds: 310, max_seconds: 300, not_attempted: 1, critical: false, timed_out: true },
      { activity_id: 'm7', graded: true, correct: 9, total: 10, errors: 1, drops: 0, regrabs: 0, seconds: 75, max_seconds: 120, not_attempted: 0, critical: false },
    ];
    s4.progreso.forEach((p, i) => Object.assign(p, { estado: 'terminada', correct: mods4[i].correct, errors: mods4[i].errors, drops: mods4[i].drops,
      planned_items: mods4[i].total, seconds: mods4[i].seconds, max_seconds: mods4[i].max_seconds }));
    s4.terminada_en = iso(4 * 60_000);
    s4.sickness = 'regular';
    this.finalizar(s4, mods4, [], 0);
    s4.resultado!.total_visor = Math.round((s4.resultado!.total + 0.8) * 10) / 10;
    s4.resultado!.discrepancia = true;
    this.evento(s4.id, 4, 'session_end', { total: s4.resultado!.total_visor }).t = iso(4 * 60_000);
    this.sincronizarVisor(v2, s2); this.sincronizarVisor(v3, s3); this.sincronizarVisor(v4, s4);
    v4.ultimo_latido = iso(47_000);

    // Historial de 30 días (con semilla: igual en cada carga).
    const r = lcg(2026);
    const modos: ModoVr[] = ['Exam', 'Exam', 'Mixed', 'Train', 'Cargo'];
    for (let i = 0; i < 42; i++) {
      const offline = r() < 0.15;
      const persona = offline ? null : PERSONAS[Math.floor(r() * (PERSONAS.length - 1))];
      const modo = modos[Math.floor(r() * modos.length)];
      const area: AreaVr = r() < 0.5 ? 'Poscosecha' : r() < 0.7 ? 'Cultivo' : 'All';
      const acts = modo === 'Cargo' ? ['p1', 'p2', 'p3', 'p4'] : actividadesDeArea(area).map(a => a.id).filter(x => x !== 'm6').slice(0, 4);
      const v = this.visoresLista[Math.floor(r() * 4)];
      const atras = Math.floor((1 + r() * 29) * 864e5);
      const final = r();
      const estado: EstadoSesion = final < 0.72 ? 'COMPLETADA' : final < 0.82 ? 'ABORTADA' : final < 0.92 ? 'RECHAZADA' : 'EXPIRADA';
      const s = this.nuevaSesion(null, persona, modo, area, acts, 'EN_CURSO', area !== 'Poscosecha' ? 2 : null, atras);
      s.visor_id = v.id; s.visor_nombre = v.nombre; s.origen = offline ? 'VISOR' : 'TABLET';
      s.terminada_en = iso(atras - 15 * 60_000);
      if (estado === 'COMPLETADA') {
        const mods = modo === 'Cargo' ? [] : acts.map(id => moduloAzar(id, r, r() < 0.06));
        this.finalizar(s, mods, modo === 'Cargo' ? cargosAzar(r) : [], undefined);
        s.progreso.forEach(p => { p.estado = 'terminada'; });
        if (modo === 'Cargo') { s.resultado!.total = 0; s.resultado!.dimensiones = { conocimiento: -1, visual: -1, procedimiento: -1, velocidad: -1, destreza: -1 }; }
        if (r() < 0.12 && s.resultado) { s.resultado.total_visor = s.resultado.total + 1.4; s.resultado.discrepancia = true; }
      } else {
        s.estado = estado;
        if (estado === 'RECHAZADA') this.evento(s.id, v.id, 'consent', { accepted: false });
        if (estado === 'ABORTADA') this.evento(s.id, v.id, 'session_aborted', { reason: r() < 0.5 ? 'command' : 'sickness' });
      }
    }
  }
}

let compartida: VrMockFuente | null = null;
/** Para el chip de contratación en modo simulado: una sola instancia, sin DI. */
export function resumenCandidatoSimulado(doc: string): Observable<ResumenCandidatoVr> {
  compartida ??= new VrMockFuente();
  return compartida.resumenCandidato(doc);
}

function normal(t: string): string {
  return (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[.\s]+/g, ' ').trim();
}

/** PDF de una página con líneas de texto (solo ASCII): basta para probar la descarga. */
function pdfSimple(lineas: string[]): Blob {
  const limpio = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E]/g, '').replace(/([()\\])/g, '\\$1');
  const texto = lineas.map((l, i) => `BT /F1 ${i === 0 ? 18 : 12} Tf 60 ${760 - i * 26} Td (${limpio(l)}) Tj ET`).join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${texto.length} >>\nstream\n${texto}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([pdf], { type: 'application/pdf' });
}
