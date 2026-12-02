import { EnvironmentInjector } from '@angular/core';
import { ArchivosNativos } from '../nativo/archivos-nativos';
import { puenteOffline } from '../offline/puente-offline';
import { obtenerUsuarioActual } from '../utils/usuario-actual';
import { AdaptadorCola, ElementoExterno } from './sync.modelos';

/**
 * Las tres colas de antes siguen siendo dueñas de sus filas y las envían por su camino: estos
 * adaptadores las LEEN para la bandeja y el conteo, y les piden sincronizar. No copian ni borran
 * nada, así que no hay migración que pueda perder datos. Pasar sus filas a este almacén requiere que
 * ms-sync tenga sus comandos (`/sync/ops/{tipo}`); hasta entonces duplicaría envíos.
 */

interface FilaFormulario { id: string; form_nombre?: string; creado_ms?: number; error?: string | null }

/**
 * La cola de formularios tal como hay que contarla. `leerJson` devuelve null tanto si no hay archivo como
 * si está ilegible, y lo ilegible se contaba como «nada pendiente»: el aviso de logout decía 0 con envíos
 * guardados. Lo ilegible, y cada copia apartada, cuenta como una fila rechazada que no se puede descartar.
 */
export async function leerColaFormularios(usuario: string): Promise<FilaFormulario[]> {
  const RUTA = 'formularios/pendientes.json';
  const r = await ArchivosNativos.leerJsonEstado<FilaFormulario[]>(usuario, RUTA);
  const filas = [...(r.valor ?? [])];
  const ilegible = (id: string): FilaFormulario => ({
    id, form_nombre: 'Formularios guardados que no se pudieron leer',
    error: 'El archivo de envíos pendientes está dañado. Se conserva en el equipo; pide soporte antes de borrar la app.',
  });
  if (r.estado === 'corrupto') filas.push(ilegible('ilegible'));
  for (const nombre of await ArchivosNativos.listarApartados(usuario, RUTA)) filas.push(ilegible(nombre));
  return filas;
}

export function adaptadorFormularios(deps: {
  leer: (usuario: string) => Promise<FilaFormulario[] | null>;
  sincronizar: () => Promise<void>;
  reintentar?: (id: string) => Promise<void>;
}): AdaptadorCola {
  return {
    origen: 'formularios',
    nombre: 'Formularios',
    async listar(usuario) {
      return ((await deps.leer(usuario)) ?? []).map((f): ElementoExterno => ({
        origen: 'formularios', id: f.id, titulo: f.form_nombre ?? 'Formulario', estado: f.error ? 'RECHAZADA' : 'PENDIENTE',
        error: f.error ?? null, creado_ms: f.creado_ms ?? null,
      }));
    },
    sincronizar: deps.sincronizar,
    reintentar: deps.reintentar,
  };
}

interface FilaCampo { id: string; tipo?: string; creado_ms?: number; error?: string }

export function adaptadorCampo(deps: {
  leer: (usuario: string) => Promise<FilaCampo[]>;
  contarPuntos: (usuario: string) => Promise<number>;
  sincronizar: () => Promise<void>;
  reintentar?: (id: string) => Promise<void>;
}): AdaptadorCola {
  const titulos: Record<string, string> = { marcacion: 'Marcación', tarea: 'Tarea de campo', radio: 'Mensaje de radio' };
  return {
    origen: 'campo',
    nombre: 'Trabajo de campo',
    async listar(usuario) {
      const filas = (await deps.leer(usuario)).map((f): ElementoExterno => ({
        origen: 'campo', id: f.id, titulo: titulos[f.tipo ?? ''] ?? 'Registro de campo', estado: f.error ? 'RECHAZADA' : 'PENDIENTE',
        error: f.error ?? null, creado_ms: f.creado_ms ?? null,
      }));
      const puntos = await deps.contarPuntos(usuario);
      if (puntos) {
        filas.push({ origen: 'campo', id: 'puntos', titulo: `${puntos} posición(es) guardadas`, estado: 'PENDIENTE', error: null, creado_ms: null });
      }
      return filas;
    },
    sincronizar: deps.sincronizar,
    reintentar: deps.reintentar,
  };
}

interface FilaGenerica { id: number; method?: string; url?: string; last_error?: string | null; timestamp?: string }

export function adaptadorGenerico(deps: {
  pendientes: (usuario: string) => Promise<FilaGenerica[]>;
  fallidas: (usuario: string) => Promise<FilaGenerica[]>;
  reintentar?: (id: string) => Promise<void>;
}): AdaptadorCola {
  const elemento = (f: FilaGenerica, estado: ElementoExterno['estado']): ElementoExterno => ({
    origen: 'generica', id: String(f.id), titulo: `${f.method ?? 'Envío'} ${rutaLegible(f.url)}`.trim(), estado,
    error: f.last_error ?? null, creado_ms: f.timestamp ? Date.parse(f.timestamp) || null : null,
  });
  return {
    origen: 'generica',
    nombre: 'Envíos pendientes',
    async listar(usuario) {
      const [p, r] = await Promise.all([deps.pendientes(usuario), deps.fallidas(usuario)]);
      return [...p.map(f => elemento(f, 'PENDIENTE')), ...r.map(f => elemento(f, 'RECHAZADA'))];
    },
    // Su dueño (OfflineSyncService) arranca solo con la app.
    sincronizar: async () => undefined,
    reintentar: deps.reintentar,
  };
}

function rutaLegible(url?: string): string {
  if (!url) return '';
  try { return new URL(url, 'https://x').pathname; } catch { return url; }
}

/** Los servicios se cargan al necesitarlos: viven en módulos perezosos de cada pantalla. */
export function adaptadoresReales(injector: EnvironmentInjector): AdaptadorCola[] {
  // Estas colas guardan por `user.id`, que no siempre coincide con el `sub` del token que usa el motor.
  const idCola = () => obtenerUsuarioActual().id || 'anonimo';
  return [
    adaptadorFormularios({
      leer: () => leerColaFormularios(idCola()),
      // Antes sólo salían si se abría su pantalla: aquí se inicia desde el arranque de la app.
      sincronizar: async () => {
        const { FormulariosOfflineService } = await import('../../features/dashboard/submodule/dynamic-forms/services/formularios-offline.service');
        const s = injector.get(FormulariosOfflineService);
        s.iniciar();
        await s.sincronizar();
      },
      reintentar: async id => {
        const { FormulariosOfflineService } = await import('../../features/dashboard/submodule/dynamic-forms/services/formularios-offline.service');
        await injector.get(FormulariosOfflineService).reintentar(id);
      },
    }),
    adaptadorCampo({
      leer: async () => {
        const { CampoLocal } = await import('../../features/dashboard/submodule/campo/services/campo-local');
        return CampoLocal.cola(idCola());
      },
      contarPuntos: async () => {
        const { CampoLocal } = await import('../../features/dashboard/submodule/campo/services/campo-local');
        return CampoLocal.contarPuntos(idCola());
      },
      sincronizar: async () => {
        const { CampoService } = await import('../../features/dashboard/submodule/campo/services/campo.service');
        // Sin `iniciar()`: arrancaría chat y GPS. `sincronizar` sólo manda la cola y las posiciones guardadas.
        await injector.get(CampoService).sincronizar();
      },
      reintentar: async id => {
        const { CampoService } = await import('../../features/dashboard/submodule/campo/services/campo.service');
        await injector.get(CampoService).reintentar(id);
      },
    }),
    adaptadorGenerico({
      pendientes: async () => (await puenteOffline()?.db?.getPendingRequests({ userId: idCola() })) ?? [],
      fallidas: async () => (await puenteOffline()?.db?.getFailedRequests({ userId: idCola() })) ?? [],
      reintentar: async id => {
        const { OfflineSyncService } = await import('../services/offline-sync.service');
        await injector.get(OfflineSyncService).retryFailed(Number(id));
      },
    }),
  ];
}
