/**
 * REGISTRO DE FALLAS DE LA HUELLA EN EL SERVIDOR (punto 8, 2026-11-04)
 *
 * Cuando la pantalla de huella falla, se avisa a ms-hr
 * (`POST /gestion_contratacion/huella/fallas`) para que Soporte vea qué
 * equipos fallan sin esperar la llamada, y para que lleguen las alertas por
 * WhatsApp (mismo equipo 3 veces en 30 min, o varias sedes en la mañana).
 *
 * NUNCA viaja nada biométrico: causa, texto del error, equipo, navegador,
 * versión del agente y sede. El usuario lo saca el servidor del JWT.
 *
 * El nombre del equipo solo lo sabe el agente (en `/ping`). Si el agente está
 * apagado justo cuando falla, se usa el último que contestó en este navegador
 * (localStorage), y si nunca contestó, un id aleatorio propio del navegador.
 */

import { MotivoNoDisponible } from './huella.model';

const CLAVE_ID = 'tuapo-huella-equipo-id';
const CLAVE_AGENTE = 'tuapo-huella-agente';

export type CausaFalla = 'sin-permiso' | 'sin-agente' | 'sin-lector' | 'otro';

export interface DatosAgente {
  equipo?: string;
  usuario?: string;
  paquete?: string;
}

export interface FallaHuella {
  causa: CausaFalla;
  detalle?: string;
  equipo?: string;
  equipo_id: string;
  usuario_windows?: string;
  navegador: string;
  version_agente?: string;
  sede?: string;
}

function leer(clave: string): string | null {
  try { return localStorage.getItem(clave); } catch { return null; }
}

function escribir(clave: string, valor: string): void {
  try { localStorage.setItem(clave, valor); } catch { /* modo privado: se sigue sin recordar */ }
}

/** Id estable de este navegador, para agrupar fallas aunque el agente nunca haya contestado. */
export function idEquipoNavegador(): string {
  let id = leer(CLAVE_ID);
  if (!id) {
    id = (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
    escribir(CLAVE_ID, id);
  }
  return id;
}

/** Guarda lo que el agente dijo de sí mismo en `/ping` (equipo, usuario de Windows, paquete). */
export function recordarAgente(cuerpo: any): void {
  if (!cuerpo || typeof cuerpo !== 'object') return;
  const datos: DatosAgente = {
    equipo: typeof cuerpo.equipo === 'string' ? cuerpo.equipo : undefined,
    usuario: typeof cuerpo.usuario === 'string' ? cuerpo.usuario : undefined,
    paquete: typeof cuerpo.paquete === 'string' ? cuerpo.paquete : undefined,
  };
  if (datos.equipo || datos.paquete) escribir(CLAVE_AGENTE, JSON.stringify(datos));
}

export function ultimoAgente(): DatosAgente {
  try { return JSON.parse(leer(CLAVE_AGENTE) || '{}') ?? {}; } catch { return {}; }
}

/** Sede del usuario de la plataforma (`user.sede.nombre` en localStorage), si la hay. */
function sedeUsuario(): string | undefined {
  try {
    const u = JSON.parse(leer('user') || '{}');
    const s = u?.sede?.nombre ?? u?.sede;
    return typeof s === 'string' && s.trim() ? s.trim() : undefined;
  } catch {
    return undefined;
  }
}

export function causaDeMotivo(motivo?: MotivoNoDisponible): CausaFalla {
  return motivo === 'sin-permiso' || motivo === 'sin-agente' || motivo === 'sin-lector' ? motivo : 'otro';
}

/** Arma el cuerpo de la falla con todo lo que se sabe en este navegador. */
export function armarFalla(causa: CausaFalla, detalle?: string): FallaHuella {
  const agente = ultimoAgente();
  return {
    causa,
    detalle: detalle?.slice(0, 300),
    equipo: agente.equipo,
    equipo_id: idEquipoNavegador(),
    usuario_windows: agente.usuario,
    navegador: (typeof navigator !== 'undefined' ? navigator.userAgent : '').slice(0, 200),
    // Con el agente caído esto es la versión de la última vez que contestó: se
    // deja igual, porque lo que interesa es qué paquete tiene instalado el equipo.
    version_agente: agente.paquete,
    sede: sedeUsuario(),
  };
}
