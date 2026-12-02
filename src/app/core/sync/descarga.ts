import { AlmacenSync, ENTIDADES_CASO, casoDeCambio } from './almacen/almacen.interfaz';
import { ClienteServidorSync } from './cliente-sync';
import {
  CambioBajada, ESTADOS_NO_CONFIRMADOS, ErrorSync, EstadoConjunto, Lapida, Manifiesto, esErrorDeEspacio,
} from './sync.modelos';
import { K_MAPA_IDS } from './coordinador';
import { sha256Hex } from './sync.util';

export const ESPACIO_MINIMO_BYTES = 300 * 1024 * 1024;
const LIMITE_PAGINA = 200;

export const kConjuntos = (u: string) => `conjuntos:${u}`;
export const kAlcance = (u: string) => `alcance:${u}`;
export const kManifiesto = (u: string) => `manifiesto:${u}`;
export const kLapidas = (u: string) => `lapidas:${u}`;

export type ParadaDescarga = null | 'sin-red' | 'sin-sesion' | 'sin-espacio' | 'servidor';

export interface ResumenDescarga {
  parada: ParadaDescarga;
  conjuntos: EstadoConjunto[];
  /** Cambió el alcance y se purgó lo descargado. */
  purgado: boolean;
  max_offline_hasta: string | null;
}

export interface DepsDescarga {
  almacen: AlmacenSync;
  cliente: ClienteServidorSync;
  usuario: () => string | null;
  ahora?: () => number;
  espacioMinimo?: number;
}

/** Casos con trabajo sin confirmar: sus filas no se purgan (I6), hagan lo que hagan alcance o snapshot. */
export async function casosConPendientes(almacen: AlmacenSync, usuario: string): Promise<string[]> {
  const ops = await almacen.listar({ usuario_id: usuario, estados: [...ESTADOS_NO_CONFIRMADOS] });
  const mapa = await almacen.kvLeer<Record<string, string>>(K_MAPA_IDS) ?? {};
  const casos = new Set<string>();
  for (const o of ops) {
    if (!o.caso_id) continue;
    casos.add(o.caso_id);
    if (mapa[o.caso_id]) casos.add(mapa[o.caso_id]);
  }
  return [...casos];
}

/** Bajada activa (§4): manifiesto, cursores por conjunto, cambios incrementales y snapshot con 410. */
export class Descarga {
  private readonly ahora: () => number;
  private readonly minimo: number;

  constructor(private readonly d: DepsDescarga) {
    this.ahora = d.ahora ?? (() => Date.now());
    this.minimo = d.espacioMinimo ?? ESPACIO_MINIMO_BYTES;
  }

  private async hayPocoEspacio(): Promise<boolean> {
    const libres = await this.d.almacen.espacioLibre();
    return libres !== null && libres < this.minimo;
  }

  async descargar(): Promise<ResumenDescarga> {
    const usuario = this.d.usuario();
    if (!usuario) return { parada: 'sin-sesion', conjuntos: [], purgado: false, max_offline_hasta: null };

    const estados = await this.d.almacen.kvLeer<Record<string, EstadoConjunto>>(kConjuntos(usuario)) ?? {};
    const resumen = (parada: ParadaDescarga, purgado: boolean, m: Manifiesto | null): ResumenDescarga =>
      ({ parada, conjuntos: Object.values(estados), purgado, max_offline_hasta: m?.max_offline_hasta ?? null });

    if (await this.hayPocoEspacio()) return resumen('sin-espacio', false, null);

    let manifiesto: Manifiesto;
    try {
      manifiesto = await this.d.cliente.manifiesto();
    } catch (e) {
      return resumen(paradaDeError(e), false, null);
    }
    await this.d.almacen.kvEscribir(kManifiesto(usuario), manifiesto);

    const purgado = await this.aplicarAlcance(usuario, manifiesto, estados);
    for (const nombre of await this.d.almacen.conjuntosDanados?.(usuario) ?? []) {
      if (!estados[nombre]) continue;
      // Foto nueva: lo ilegible ya no está y el barrido final quita lo que sobre.
      estados[nombre] = { ...estados[nombre], cursor: null, en_snapshot: true, generacion: estados[nombre].generacion + 1, completo: false };
    }
    await this.d.almacen.kvEscribir(kConjuntos(usuario), estados);

    let parcial = false;
    for (const { nombre, disponible } of manifiesto.conjuntos) {
      estados[nombre] ??= estadoNuevo(nombre);
      estados[nombre].no_disponible = disponible === false;
      if (disponible === false) {
        estados[nombre].completo = false;
        await this.d.almacen.kvEscribir(kConjuntos(usuario), estados);
        continue;
      }
      const parada = await this.bajarConjunto(usuario, estados[nombre], estados);
      if (parada === 'servidor') {
        // Un conjunto que falla (501, 403, 5xx) no deja a los demás sin bajar.
        estados[nombre].no_disponible = true;
        await this.d.almacen.kvEscribir(kConjuntos(usuario), estados);
        parcial = true;
      } else if (parada) {
        return resumen(parada, purgado, manifiesto);
      }
    }
    return resumen(parcial ? 'servidor' : null, purgado, manifiesto);
  }

  /** Alcance distinto: fuera lo descargado (I6). Lo capturado no vive aquí, así que no se puede tocar. */
  private async aplicarAlcance(usuario: string, m: Manifiesto, estados: Record<string, EstadoConjunto>): Promise<boolean> {
    const previo = await this.d.almacen.kvLeer<string>(kAlcance(usuario));
    let purgado = false;
    if (previo && previo !== m.hash_alcance) {
      await this.d.almacen.lecturaPurgar(usuario, { excepto_casos: await casosConPendientes(this.d.almacen, usuario) });
      for (const a of await this.d.almacen.listarArchivos()) {
        if (a.origen === 'BAJADA') await this.d.almacen.borrarArchivo(a.sha256);
      }
      for (const k of Object.keys(estados)) delete estados[k];
      await this.d.almacen.kvEscribir(kLapidas(usuario), []);
      purgado = true;
    }
    if (previo !== m.hash_alcance) await this.d.almacen.kvEscribir(kAlcance(usuario), m.hash_alcance);
    // Un conjunto que el rol ya no tiene también se va.
    const vigentes = new Set(m.conjuntos.map(c => c.nombre));
    for (const nombre of Object.keys(estados)) {
      if (vigentes.has(nombre)) continue;
      await this.d.almacen.lecturaPurgar(usuario, { conjunto: nombre, excepto_casos: await casosConPendientes(this.d.almacen, usuario) });
      delete estados[nombre];
      purgado = true;
    }
    return purgado;
  }

  private async bajarConjunto(usuario: string, est: EstadoConjunto, estados: Record<string, EstadoConjunto>): Promise<ParadaDescarga> {
    est.completo = false;
    for (;;) {
      if (await this.hayPocoEspacio()) return 'sin-espacio';
      let pagina;
      try {
        pagina = await this.d.cliente.cambios(est.nombre, est.cursor, LIMITE_PAGINA);
      } catch (e) {
        if ((e as ErrorSync).status === 410) {
          est.cursor = null;
          est.en_snapshot = true;
          est.generacion++;
          await this.d.almacen.kvEscribir(kConjuntos(usuario), estados);
          continue;
        }
        // Sobre un conjunto, 403 es «tu rol no lo baja», no una sesión caída.
        return (e as ErrorSync).status === 403 ? 'servidor' : paradaDeError(e);
      }
      try {
        await this.aplicarPagina(usuario, est.nombre, pagina.cambios, est.generacion);
      } catch (e) {
        if (esErrorDeEspacio(e)) return 'sin-espacio';
        throw e;
      }
      // Después de aplicar: si se corta entre ambos, la página se reaplica y la versión la filtra.
      est.cursor = pagina.cursor;
      est.filas = (await this.d.almacen.lecturaConsultar(usuario, { conjunto: est.nombre })).length;
      await this.d.almacen.kvEscribir(kConjuntos(usuario), estados);
      if (!pagina.hay_mas) break;
    }

    if (est.en_snapshot) {
      await this.d.almacen.lecturaPurgar(usuario, {
        conjunto: est.nombre, generacion_menor_que: est.generacion,
        excepto_casos: await casosConPendientes(this.d.almacen, usuario),
      });
      est.en_snapshot = false;
    }
    const parada = await this.bajarArchivosFaltantes(usuario, est);
    est.filas = (await this.d.almacen.lecturaConsultar(usuario, { conjunto: est.nombre })).length;
    est.descargado_ms = this.ahora();
    est.completo = est.archivos_faltantes === 0 && !parada;
    await this.d.almacen.kvEscribir(kConjuntos(usuario), estados);
    return parada;
  }

  private async aplicarPagina(usuario: string, conjunto: string, cambios: CambioBajada[], generacion: number): Promise<void> {
    const lapidas = await this.d.almacen.kvLeer<Lapida[]>(kLapidas(usuario)) ?? [];
    let lapidasCambiaron = false;
    const aplicables: CambioBajada[] = [];
    for (const crudo of cambios) {
      const c: CambioBajada = { ...crudo, id: String(crudo.id), version: crudo.version ?? null };
      if (c.entidad === 'sync_validacion') {
        await this.aplicarValidacion(c);
        continue;
      }
      const caso = casoDeCambio(c);
      const lap = caso ? lapidas.find(l => l.caso_id === caso) : undefined;
      if (lap) {
        // Lo reciclado no se vuelve a bajar, salvo que el caso se haya reabierto.
        if (!ENTIDADES_CASO.includes(c.entidad) || c.version === null || c.version <= lap.version) continue;
        lapidas.splice(lapidas.indexOf(lap), 1);
        lapidasCambiaron = true;
      }
      aplicables.push(c);
      if (c.entidad === 'archivo' && c.datos?.['sha256']) await this.verArchivo(String(c.datos['sha256']));
    }
    if (aplicables.length) await this.d.almacen.lecturaAplicar(usuario, conjunto, aplicables, generacion, this.ahora());
    if (lapidasCambiaron) await this.d.almacen.kvEscribir(kLapidas(usuario), lapidas);
  }

  /** Condición 3 del reciclaje: sólo cuenta si el archivo ya estaba subido cuando volvió a aparecer. */
  private async verArchivo(sha256: string): Promise<void> {
    const a = await this.d.almacen.obtenerArchivo(sha256);
    if (a?.subido_ms) await this.d.almacen.marcarArchivo(sha256, { visto_ms: this.ahora() });
  }

  private async aplicarValidacion(c: CambioBajada): Promise<void> {
    const id = String(c.datos?.['op_id'] ?? c.id);
    const op = await this.d.almacen.obtener(id)
      ?? (await this.d.almacen.listar({ estados: ['PENDIENTE_VALIDACION'] })).find(o => o.op_id_envio === id);
    if (op?.estado !== 'PENDIENTE_VALIDACION') return;
    const rechazada = c.datos?.['estado'] === 'RECHAZADA';
    op.estado = rechazada ? 'RECHAZADA' : 'CONFIRMADA';
    op.error = rechazada
      ? { codigo: String(c.datos?.['codigo'] ?? 'VALIDACION'), mensaje: String(c.datos?.['mensaje'] ?? 'No pasó la validación del servidor') }
      : null;
    op.actualizado_ms = this.ahora();
    await this.d.almacen.actualizar([op]);
  }

  private async bajarArchivosFaltantes(usuario: string, est: EstadoConjunto): Promise<ParadaDescarga> {
    const filas = await this.d.almacen.lecturaConsultar(usuario, { conjunto: est.nombre, entidad: 'archivo' });
    const presentes = new Set((await this.d.almacen.listarArchivos()).map(a => a.sha256));
    const faltan = filas.filter(f => f.datos['sha256'] && !f.datos['obsoleto'] && !presentes.has(String(f.datos['sha256'])));
    est.archivos_faltantes = faltan.length;
    for (const f of faltan) {
      if (await this.hayPocoEspacio()) return 'sin-espacio';
      const sha = String(f.datos['sha256']);
      try {
        const datos = await this.d.cliente.bajarArchivo(sha);
        if ((await sha256Hex(datos)) !== sha) continue;
        await this.d.almacen.guardarArchivo(datos, { tipo: String(f.datos['tipo'] ?? 'DOCUMENTO'), origen: 'BAJADA', caso_id: f.caso_id });
        est.archivos_faltantes--;
      } catch (e) {
        if (esErrorDeEspacio(e)) return 'sin-espacio';
        const st = (e as ErrorSync).status ?? 0;
        if (st === 0 || st === 401 || st === 403) return paradaDeError(e);
      }
    }
    return null;
  }
}

function estadoNuevo(nombre: string): EstadoConjunto {
  return { nombre, cursor: null, descargado_ms: null, completo: false, filas: 0, generacion: 1, en_snapshot: false, archivos_faltantes: 0 };
}

function paradaDeError(e: unknown): ParadaDescarga {
  const st = (e as ErrorSync).status ?? 0;
  if (st === 0) return 'sin-red';
  if (st === 401 || st === 403) return 'sin-sesion';
  return 'servidor';
}
