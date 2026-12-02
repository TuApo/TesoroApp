import {
  AlertaVr, AreaVr, EstadoComando, EstadoSesion, EstadoVisor, EventoVr, ModoVr, NivelVr, TipoAlerta, TipoComando,
} from './vr.models';

/**
 * Textos e íconos del submódulo. La tablet la usa personal de sala, no técnicos: nada de
 * códigos crudos del protocolo en pantalla, todo pasa por aquí.
 */

export interface Opcion<T extends string> { valor: T; texto: string; icono: string; ayuda: string; }

export const MODOS: Opcion<ModoVr>[] = [
  { valor: 'Train', texto: 'Practicar', icono: 'school', ayuda: 'Aprende con ayuda. No se califica.' },
  { valor: 'Exam', texto: 'Prueba', icono: 'assignment_turned_in', ayuda: 'Se califica y puede dar certificado.' },
  { valor: 'Mixed', texto: 'Práctica y prueba', icono: 'model_training', ayuda: 'Primero practica y luego se califica.' },
  { valor: 'Cargo', texto: 'Descubrir cargo', icono: 'work_outline', ayuda: 'Prueba varios puestos y sugiere el mejor.' },
];

export const AREAS: Opcion<AreaVr>[] = [
  { valor: 'Cultivo', texto: 'Cultivo', icono: 'grass', ayuda: 'Trabajo en invernadero.' },
  { valor: 'Poscosecha', texto: 'Poscosecha', icono: 'local_florist', ayuda: 'Clasificar y armar ramos.' },
  { valor: 'All', texto: 'Las dos', icono: 'all_inclusive', ayuda: 'Cultivo y poscosecha.' },
];

/**
 * Nombres de las actividades. PROVISIONALES: el contrato solo da los ids (m1–m7, c1–c3,
 * p1–p4) y sus dimensiones (§7); los nombres definitivos los tiene la app Unity
 * (ver hueco anotado en «Cambios» del contrato). Si ms-vr manda `nombre`, gana el suyo.
 */
export interface Actividad { id: string; nombre: string; area: 'Cultivo' | 'Poscosecha' | 'Cargo'; icono: string; }

export const ACTIVIDADES: Actividad[] = [
  { id: 'm1', nombre: 'Conocer la flor', area: 'Poscosecha', icono: 'menu_book' },
  { id: 'm2', nombre: 'Clasificar por calidad', area: 'Poscosecha', icono: 'visibility' },
  { id: 'm3', nombre: 'Preguntas de calidad', area: 'Poscosecha', icono: 'quiz' },
  { id: 'm4', nombre: 'Pasos de poscosecha', area: 'Poscosecha', icono: 'checklist' },
  { id: 'm5', nombre: 'Armar el ramo', area: 'Poscosecha', icono: 'local_florist' },
  { id: 'm6', nombre: 'Práctica libre', area: 'Poscosecha', icono: 'back_hand' },
  { id: 'm7', nombre: 'Riesgos en el trabajo', area: 'Poscosecha', icono: 'health_and_safety' },
  { id: 'c1', nombre: 'Pasos de cultivo (corte)', area: 'Cultivo', icono: 'content_cut' },
  { id: 'c2', nombre: 'Pasos de cultivo (cuidado)', area: 'Cultivo', icono: 'water_drop' },
  { id: 'c3', nombre: 'Saber de cultivo', area: 'Cultivo', icono: 'psychology' },
  { id: 'p1', nombre: 'Puesto 1', area: 'Cargo', icono: 'person' },
  { id: 'p2', nombre: 'Bouquetera', area: 'Cargo', icono: 'person' },
  { id: 'p3', nombre: 'Puesto 3', area: 'Cargo', icono: 'person' },
  { id: 'p4', nombre: 'Puesto 4', area: 'Cargo', icono: 'person' },
];

/**
 * Reemplaza nombres y áreas con lo que manda ms-vr (`GET /actividades`). Muta el arreglo
 * local a propósito: todas las pantallas leen de aquí.
 */
export function registrarActividades(lista: { id: string; nombre: string; area: string | null }[]): void {
  for (const a of lista || []) {
    const area = a.area === 'Cultivo' || a.area === 'Poscosecha' || a.area === 'Cargo' ? a.area : null;
    const local = ACTIVIDADES.find(x => x.id === a.id);
    if (local) { local.nombre = a.nombre || local.nombre; if (area) local.area = area; }
    else if (area) ACTIVIDADES.push({ id: a.id, nombre: a.nombre || a.id, area, icono: area === 'Cargo' ? 'person' : 'extension' });
  }
}

export function nombreActividad(id: string | null | undefined): string {
  if (!id) return '—';
  return ACTIVIDADES.find(a => a.id === id)?.nombre ?? `Actividad ${id.toUpperCase()}`;
}

export function actividadesDeArea(area: AreaVr | null): Actividad[] {
  if (area === 'All') return ACTIVIDADES.filter(a => a.area !== 'Cargo');
  return ACTIVIDADES.filter(a => a.area === area);
}

export const DIFICULTADES = [
  { valor: 1 as const, texto: 'Fácil' },
  { valor: 2 as const, texto: 'Media' },
  { valor: 3 as const, texto: 'Difícil' },
];

export const COLORES_VISOR = [
  { valor: '#22C55E', texto: 'Verde' }, { valor: '#2B59F0', texto: 'Azul' },
  { valor: '#F59E0B', texto: 'Naranja' }, { valor: '#8B5CF6', texto: 'Morado' },
  { valor: '#EF4444', texto: 'Rojo' }, { valor: '#EAB308', texto: 'Amarillo' },
  { valor: '#EC4899', texto: 'Rosado' }, { valor: '#14B8A6', texto: 'Turquesa' },
];

export function textoModo(m: ModoVr | null | undefined): string { return MODOS.find(x => x.valor === m)?.texto ?? (m || '—'); }
export function iconoModo(m: ModoVr | null | undefined): string { return MODOS.find(x => x.valor === m)?.icono ?? 'help'; }
export function textoArea(a: AreaVr | null | undefined): string { return AREAS.find(x => x.valor === a)?.texto ?? '—'; }

export const ESTADOS_VISOR: Record<EstadoVisor, { texto: string; icono: string; tono: Tono }> = {
  boot: { texto: 'Arrancando', icono: 'hourglass_top', tono: 'neutro' },
  pairing: { texto: 'Emparejando', icono: 'link', tono: 'info' },
  idle_ready: { texto: 'Listo, libre', icono: 'check_circle', tono: 'ok' },
  menu_mode: { texto: 'En el menú', icono: 'menu', tono: 'neutro' },
  menu_area: { texto: 'En el menú', icono: 'menu', tono: 'neutro' },
  pin: { texto: 'Marcando número', icono: 'dialpad', tono: 'neutro' },
  assigned: { texto: 'Esperando a la persona', icono: 'person_pin', tono: 'info' },
  consent: { texto: 'Pidiendo permiso', icono: 'record_voice_over', tono: 'info' },
  tutorial: { texto: 'Tutorial de manos', icono: 'back_hand', tono: 'violet' },
  activity: { texto: 'En actividad', icono: 'play_circle', tono: 'violet' },
  paused: { texto: 'En pausa', icono: 'pause_circle', tono: 'warn' },
  sickness_check: { texto: '¿Cómo se siente?', icono: 'sentiment_neutral', tono: 'info' },
  report: { texto: 'Mostrando resultado', icono: 'emoji_events', tono: 'ok' },
  game: { texto: 'Minijuegos', icono: 'sports_esports', tono: 'neutro' },
  error: { texto: 'Error en el visor', icono: 'error', tono: 'danger' },
};

export type Tono = 'ok' | 'warn' | 'danger' | 'info' | 'violet' | 'neutro';

export const ESTADOS_SESION: Record<EstadoSesion, { texto: string; tono: Tono; icono: string }> = {
  ASIGNADA: { texto: 'Esperando consentimiento', tono: 'info', icono: 'hourglass_top' },
  EN_CURSO: { texto: 'En curso', tono: 'violet', icono: 'play_circle' },
  COMPLETADA: { texto: 'Completada', tono: 'ok', icono: 'task_alt' },
  ABORTADA: { texto: 'Abortada', tono: 'danger', icono: 'cancel' },
  RECHAZADA: { texto: 'No aceptó', tono: 'warn', icono: 'do_not_disturb_on' },
  EXPIRADA: { texto: 'Expiró sin respuesta', tono: 'neutro', icono: 'timer_off' },
};

export const NIVELES: Record<NivelVr, { texto: string; tono: Tono }> = {
  NoAptoTodavia: { texto: 'No apto todavía', tono: 'danger' },
  Aprendiz: { texto: 'Aprendiz', tono: 'info' },
  Operario: { texto: 'Operario', tono: 'ok' },
  Experto: { texto: 'Experto', tono: 'violet' },
};
export function textoNivel(n: NivelVr | null | undefined): string { return n ? NIVELES[n]?.texto ?? n : '—'; }

export const ESTADOS_COMANDO: Record<EstadoComando, { texto: string; tono: Tono; icono: string }> = {
  ENVIADO: { texto: 'Enviado', tono: 'info', icono: 'schedule_send' },
  EJECUTADO: { texto: 'Confirmado', tono: 'ok', icono: 'done_all' },
  RECHAZADO: { texto: 'Rechazado', tono: 'danger', icono: 'block' },
  SIN_CONFIRMAR: { texto: 'Sin confirmar', tono: 'warn', icono: 'help' },
  VENCIDO: { texto: 'Vencido', tono: 'neutro', icono: 'timer_off' },
};

export const COMANDOS: Partial<Record<TipoComando, { texto: string; icono: string }>> = {
  start_session: { texto: 'Iniciar sesión', icono: 'play_arrow' },
  replay_instruction: { texto: 'Repetir instrucción', icono: 'hearing' },
  skip_activity: { texto: 'Saltar actividad', icono: 'skip_next' },
  pause: { texto: 'Pausar', icono: 'pause' },
  resume: { texto: 'Reanudar', icono: 'play_arrow' },
  end_session: { texto: 'Terminar', icono: 'flag' },
  abort_session: { texto: 'Abortar', icono: 'cancel' },
  reset_for_next: { texto: 'Reiniciar para la siguiente', icono: 'restart_alt' },
  identify: { texto: 'Identificar', icono: 'notifications_active' },
  set_config: { texto: 'Configurar', icono: 'settings' },
};

/**
 * §6 — en qué estados del visor es válido cada comando. La tablet deshabilita el botón
 * fuera de estos estados; igual el visor puede rechazar (`estado_invalido`).
 */
const CON_SESION: EstadoVisor[] = ['assigned', 'consent', 'tutorial', 'activity', 'paused', 'sickness_check', 'report'];
export const COMANDO_VALIDO_EN: Partial<Record<TipoComando, EstadoVisor[] | 'cualquiera'>> = {
  start_session: ['idle_ready', 'menu_mode', 'menu_area', 'pin'],
  replay_instruction: ['activity', 'tutorial'],
  skip_activity: ['activity'],
  pause: ['activity', 'tutorial'],
  resume: ['paused'],
  end_session: ['tutorial', 'activity', 'paused'],
  abort_session: CON_SESION,
  reset_for_next: ['report', 'idle_ready', 'error'],
  identify: 'cualquiera',
  set_config: ['idle_ready'],
};

export function comandoValido(tipo: TipoComando, estado: EstadoVisor | null | undefined): boolean {
  const v = COMANDO_VALIDO_EN[tipo];
  if (v === 'cualquiera') return true;
  return !!estado && !!v && v.includes(estado);
}

/** Visor libre para asignarle una sesión desde la tablet. */
export function visorLibre(estado: EstadoVisor | null | undefined): boolean {
  return comandoValido('start_session', estado);
}

export const ALERTAS: Record<TipoAlerta, { texto: string; icono: string }> = {
  sin_latido: { texto: 'Sin señal del visor', icono: 'wifi_off' },
  bateria_baja: { texto: 'Batería baja', icono: 'battery_alert' },
  visor_quitado: { texto: 'Se quitó el visor', icono: 'visibility_off' },
  quieta_repetido: { texto: 'Lleva rato quieta', icono: 'front_hand' },
  mareo: { texto: 'Reporta mareo', icono: 'sick' },
  error_critico: { texto: 'Error crítico', icono: 'dangerous' },
  comando_sin_confirmar: { texto: 'Comando sin confirmar', icono: 'help' },
  discrepancia: { texto: 'Nota visor ≠ servidor', icono: 'compare_arrows' },
};

export function textoAlerta(a: AlertaVr): string {
  return a.mensaje || ALERTAS[a.tipo]?.texto || a.tipo;
}

const MOTIVOS_ABORTO: Record<string, string> = {
  command: 'desde la tablet', consent_no: 'no aceptó', app_closed: 'se cerró la app', sickness: 'por mareo',
};
const MAREO: Record<string, string> = { bien: 'Bien', regular: 'Regular', mal: 'Mal' };

export interface EventoLegible { icono: string; texto: string; tono: Tono; }

/** Una línea de la línea de tiempo en español, nunca el código crudo. */
export function eventoLegible(e: EventoVr): EventoLegible {
  const d = e.datos || {};
  const act = d['activity_id'] ? nombreActividad(d['activity_id']) : '';
  switch (e.tipo) {
    case 'session_begin': return { icono: 'play_circle', tono: 'info', texto: `Empezó la sesión: ${textoModo(d['modo'])}${d['area'] ? ' · ' + textoArea(d['area']) : ''}` };
    case 'consent': return d['accepted']
      ? { icono: 'how_to_reg', tono: 'ok', texto: 'La persona aceptó participar' }
      : { icono: 'do_not_disturb_on', tono: 'warn', texto: 'La persona no aceptó participar' };
    case 'tutorial_end': return { icono: 'back_hand', tono: 'neutro', texto: `Terminó el tutorial de manos (${Math.round(d['seconds'] ?? 0)} s)` };
    case 'activity_start': return { icono: 'flag', tono: 'info', texto: `Empezó «${act}»` };
    case 'answer': return d['correct']
      ? { icono: 'check_circle', tono: 'ok', texto: `Acierto en «${act}»` }
      : { icono: 'cancel', tono: 'danger', texto: `Error en «${act}»` };
    case 'step': return { icono: 'checklist', tono: 'neutro', texto: `Paso hecho en «${act}»: ${pasoLegible(d['step'])}` };
    case 'drop': return { icono: 'south', tono: 'warn', texto: `Se le cayó ${d['object'] ? 'un objeto (' + d['object'] + ')' : 'un objeto'}` };
    case 'regrab': return { icono: 'pan_tool', tono: 'neutro', texto: 'Volvió a agarrar un objeto' };
    case 'idle_nudge': return { icono: 'front_hand', tono: 'warn', texto: `Lleva ${d['idle_s'] ?? 12} s quieta: se le dio una ayuda` };
    case 'replay': return { icono: 'hearing', tono: 'neutro', texto: d['source'] === 'command' ? 'Se repitió la instrucción (tablet)' : 'Pidió repetir la instrucción' };
    case 'skip_voice': return { icono: 'fast_forward', tono: 'neutro', texto: 'Saltó la explicación' };
    case 'critical': return { icono: 'dangerous', tono: 'danger', texto: `Error crítico en «${act}»: ${criticoLegible(d['code'])}` };
    case 'not_attempted': return { icono: 'remove_circle_outline', tono: 'warn', texto: `${d['count'] ?? 0} ítems sin alcanzar en «${act}»` };
    case 'activity_end': return {
      icono: d['skipped_by_command'] ? 'skip_next' : 'task_alt', tono: d['critical'] ? 'danger' : 'ok',
      texto: `Terminó «${act}»: ${d['correct'] ?? 0} de ${d['total'] ?? 0}${d['timed_out'] ? ' · se acabó el tiempo' : ''}${d['skipped_by_command'] ? ' · saltada desde la tablet' : ''}`,
    };
    case 'cargo_start': return { icono: 'work_outline', tono: 'info', texto: `Empezó el puesto «${nombreActividad(d['cargo_id'])}»` };
    case 'cargo_detail': return { icono: 'notes', tono: 'neutro', texto: `Detalle del puesto «${nombreActividad(d['cargo_id'])}»` };
    case 'cargo_end': return { icono: 'work', tono: 'ok', texto: `Terminó el puesto «${d['cargo'] || nombreActividad(d['cargo_id'])}» · nota ${d['nota'] ?? '—'}` };
    case 'sickness': return { icono: 'sick', tono: d['answer'] === 'bien' ? 'ok' : 'warn', texto: `¿Cómo se siente? ${MAREO[d['answer']] ?? d['answer']}` };
    case 'session_end': return { icono: 'emoji_events', tono: 'ok', texto: `Terminó la sesión · ${d['total'] ?? '—'} puntos` };
    case 'session_aborted': return { icono: 'cancel', tono: 'danger', texto: `Sesión cortada (${MOTIVOS_ABORTO[d['reason']] ?? d['reason'] ?? 'sin motivo'})` };
    case 'command_ack': return d['estado'] === 'EJECUTADO'
      ? { icono: 'done_all', tono: 'ok', texto: `El visor confirmó: ${COMANDOS[d['tipo'] as TipoComando]?.texto ?? 'comando'}` }
      : { icono: 'block', tono: 'danger', texto: `El visor rechazó: ${COMANDOS[d['tipo'] as TipoComando]?.texto ?? 'comando'}${d['motivo'] === 'estado_invalido' ? ' (no se puede en este momento)' : ''}` };
    case 'command_sent': return { icono: 'schedule_send', tono: 'info', texto: `Tablet envió: ${COMANDOS[d['tipo'] as TipoComando]?.texto ?? 'comando'}` };
    case 'state': return { icono: ESTADOS_VISOR[d['state'] as EstadoVisor]?.icono ?? 'info', tono: 'neutro', texto: `Visor: ${ESTADOS_VISOR[d['state'] as EstadoVisor]?.texto ?? d['state']}` };
    case 'log': return { icono: 'bug_report', tono: 'neutro', texto: 'Mensaje técnico del visor' };
    default: return { icono: 'info', tono: 'neutro', texto: 'Evento del visor' };
  }
}

function pasoLegible(p: string | undefined): string {
  const m: Record<string, string> = {
    stem_placed: 'tallo puesto', placed: 'pieza puesta', cut_done: 'corte hecho', envoltura: 'envoltura', banda: 'banda',
  };
  return p ? m[p] ?? p.replace(/_/g, ' ') : 'paso';
}

function criticoLegible(c: string | undefined): string {
  const m: Record<string, string> = { mano_en_cuchilla: 'mano en la cuchilla' };
  return c ? m[c] ?? c.replace(/_/g, ' ') : 'sin detalle';
}

export const DIMENSIONES: { clave: 'conocimiento' | 'visual' | 'procedimiento' | 'velocidad' | 'destreza'; texto: string; peso: number }[] = [
  { clave: 'conocimiento', texto: 'Conocimiento', peso: 20 },
  { clave: 'visual', texto: 'Visual', peso: 25 },
  { clave: 'procedimiento', texto: 'Procedimiento', peso: 30 },
  { clave: 'velocidad', texto: 'Velocidad', peso: 15 },
  { clave: 'destreza', texto: 'Destreza', peso: 10 },
];

export const ADVERTENCIA_PROVISIONAL = 'Puntajes y umbrales provisionales en piloto. No usar como único criterio de contratación.';

export const JUEGOS: Record<string, string> = {
  rosas_rapidas: 'Rosas rápidas', cuenta_tallos: 'Cuenta tallos', memoria_flores: 'Memoria de flores',
};
export function nombreJuego(j: string): string { return JUEGOS[j] ?? j.replace(/_/g, ' '); }

/** "1:05" a partir de segundos. */
export function reloj(seg: number | null | undefined): string {
  if (seg == null || !isFinite(seg)) return '—';
  const s = Math.max(0, Math.round(seg));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
