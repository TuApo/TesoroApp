/**
 * Plazo máximo sin validar con el servidor (D2, PLAN-OFFLINE-ESCRITORIO-MOVIL.md): 14 días, en
 * escritorio y en móvil. Pasado ese plazo ya no se entra sin red ni se navega con una sesión abierta
 * sin red. Lo pendiente no se toca: sigue guardado y sube al volver a entrar con red, que es la
 * única forma real de «subir» (sin red no hay a dónde).
 *
 * La marca se guarda por usuario y sobrevive al logout (ver PREFIJOS_DE_DISPOSITIVO en
 * safe-storage): es solo una fecha, y sin ella quien renueva a diario pero cierra sesión contaría
 * desde su último login con contraseña.
 *
 * Límite conocido: el reloj es el del equipo. Retrasarlo más de un día se trata como vencido, pero
 * retrasarlo menos no se detecta; quien lo decide de verdad es el servidor (`max_offline_hasta`).
 */
export const DIAS_MAX_SIN_VALIDAR = 14;
const MS_DIA = 86_400_000;
export const PREFIJO_VALIDADO = 'offline.validado.';

export function idUsuario(user: any): string | null {
  return String(user?.numero_de_documento ?? user?.id ?? '') || null;
}

/** El usuario de la sesión actual, leído del storage. */
export function idUsuarioActual(): string | null {
  try {
    const raw = localStorage.getItem('user');
    return raw ? idUsuario(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/** El servidor acaba de aceptar a este usuario (login o renovación). */
export function marcarValidacion(usuario: string | null, ahora = Date.now()): void {
  if (!usuario) return;
  try { localStorage.setItem(PREFIJO_VALIDADO + usuario, String(ahora)); } catch { /* sin storage */ }
}

export function ultimaValidacion(usuario: string | null): number | null {
  if (!usuario) return null;
  try {
    const n = Number(localStorage.getItem(PREFIJO_VALIDADO + usuario));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

/** Sin fecha conocida no se bloquea (sesiones de antes de esta versión). */
export function plazoVencido(validadoEn: number | null | undefined, ahora = Date.now()): boolean {
  if (!validadoEn) return false;
  if (validadoEn > ahora + MS_DIA) return true; // reloj retrasado
  return ahora - validadoEn > DIAS_MAX_SIN_VALIDAR * MS_DIA;
}
