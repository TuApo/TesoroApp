import { AlmacenOperaciones } from './almacen/almacen.interfaz';
import { ClienteServidorSync } from './cliente-sync';
import {
  EntradaOperacion, ErrorSync, ManejadorOperacion, OperacionEnvio, OperacionLocal, ResultadoOperacion,
} from './sync.modelos';
import { ColaSerial, esperaBackoff, hashPayload, reescribirIds, sha256Hex } from './sync.util';

export const K_MAPA_IDS = 'mapa_ids';
export const K_OPS_RECICLADAS = 'ops_recicladas';

const TOPE_LOTE = 25;
const TOPE_BYTES_LOTE = 4 * 1024 * 1024;
const TRAMO = 1024 * 1024;

const RESUELTA = new Set(['CONFIRMADA', 'PENDIENTE_VALIDACION']);
const FALLIDA = new Set(['RECHAZADA', 'CONFLICTO', 'BLOQUEADA']);

export type MotivoParada = null | 'sin-red' | 'sin-sesion' | 'servidor';

export interface ResumenEnvio {
  enviadas: number;
  parada: MotivoParada;
}

export interface DepsCoordinador {
  almacen: AlmacenOperaciones;
  cliente: ClienteServidorSync;
  usuario: () => string | null;
  dispositivo: () => string;
  ahora?: () => number;
  azar?: () => number;
  alCambiar?: () => void;
}

/**
 * Sube las operaciones. Reglas de §3: un caso va en orden y de a una por lote (las dependientes
 * necesitan el id real de la anterior antes de salir), una fila que falla bloquea lo que sigue en su
 * caso y a sus dependientes, pero no a otros casos, y nada sale del almacén por un error de red.
 */
export class Coordinador {
  private readonly manejadores = new Map<string, ManejadorOperacion>();
  private readonly serial = new ColaSerial();
  private readonly ahora: () => number;
  private readonly azar: () => number;
  private topeLote = TOPE_LOTE;
  private enCurso: Promise<ResumenEnvio> | null = null;
  /** Hasta cuándo no se insiste si el servidor entero está fallando. */
  private pausaGlobalHasta = 0;
  private fallosGlobales = 0;

  constructor(private readonly d: DepsCoordinador) {
    this.ahora = d.ahora ?? (() => Date.now());
    this.azar = d.azar ?? Math.random;
  }

  registrar(m: ManejadorOperacion): void {
    this.manejadores.set(m.tipo, m);
  }

  /**
   * Serializa captura y reciclaje: nada se recicla a mitad de una captura. El envío va aparte a
   * propósito: con una red lenta, retener este cerrojo dejaría a la persona sin poder guardar.
   */
  exclusivo<T>(trabajo: () => Promise<T>): Promise<T> {
    return this.serial.correr(trabajo);
  }

  encolar(e: EntradaOperacion): Promise<OperacionLocal> {
    return this.exclusivo(async () => {
      const usuario = this.d.usuario();
      if (!usuario) throw new Error('No hay usuario en sesión: no se puede guardar la operación');
      const op_id = e.op_id ?? crypto.randomUUID();
      const caso_id = e.caso_id ?? null;
      for (const dep of e.depende_de ?? []) {
        if (!(await this.d.almacen.obtener(dep)) && !(await this.fueReciclada(dep))) {
          throw new Error(`La operación depende de ${dep}, que no existe en este equipo`);
        }
      }
      // Primero los archivos: si se corta aquí queda un archivo suelto, nunca una operación sin su archivo.
      const archivos = [];
      for (const a of e.archivos ?? []) {
        const g = await this.d.almacen.guardarArchivo(a.datos, { tipo: a.tipo, origen: 'CAPTURA', caso_id });
        archivos.push({ sha256: g.sha256, tipo: a.tipo, bytes: g.bytes, nombre: a.nombre, mime: a.mime });
      }
      const ms = this.ahora();
      const op = await this.d.almacen.agregar({
        op_id, tipo: e.tipo, caso_id, depende_de: e.depende_de ?? [], base_version: e.base_version ?? null,
        capturado_en: e.capturado_en ?? new Date(ms).toISOString(), usuario_id: usuario,
        dispositivo_id: this.d.dispositivo(), hash_payload: await hashPayload(e.payload), payload: e.payload, archivos,
        estado: e.borrador ? 'BORRADOR' : 'PENDIENTE', creado_ms: ms, actualizado_ms: ms, intentos: 0, proximo_intento_ms: 0,
        op_id_envio: null, enviada: false, confirmado_ms: null, error: null, respuesta: null, vista: e.vista ?? null,
      });
      this.d.alCambiar?.();
      return op;
    });
  }

  /** Pasa un BORRADOR a la cola, con el payload final si cambió. */
  confirmarBorrador(opId: string, payload?: unknown): Promise<OperacionLocal> {
    return this.exclusivo(async () => {
      const op = await this.d.almacen.obtener(opId);
      if (op?.estado !== 'BORRADOR') throw new Error('La operación no es un borrador');
      if (payload !== undefined) {
        op.payload = payload;
        op.hash_payload = await hashPayload(payload);
      }
      op.estado = 'PENDIENTE';
      op.actualizado_ms = this.ahora();
      await this.d.almacen.actualizar([op]);
      this.d.alCambiar?.();
      return op;
    });
  }

  /** Devuelve a la cola una rechazada o en conflicto. `usarVersionActual` acepta sobrescribir lo que hay en el servidor. */
  reintentar(opId: string, opciones: { usarVersionActual?: boolean } = {}): Promise<void> {
    return this.exclusivo(async () => {
      const op = await this.d.almacen.obtener(opId);
      if (!op || !['RECHAZADA', 'CONFLICTO'].includes(op.estado)) return;
      if (opciones.usarVersionActual && op.respuesta?.actual?.version !== undefined) {
        op.base_version = op.respuesta.actual.version;
      }
      op.estado = 'PENDIENTE';
      op.error = null;
      op.intentos = 0;
      op.proximo_intento_ms = 0;
      op.actualizado_ms = this.ahora();
      // El anterior ya tiene respuesta definitiva en el servidor, así que no hay riesgo de aplicar dos veces.
      op.op_id_envio = crypto.randomUUID();
      op.enviada = false;
      await this.d.almacen.actualizar([op]);
      this.pausaGlobalHasta = 0;
      this.d.alCambiar?.();
    });
  }

  /** Una sola pasada a la vez: si ya hay una en curso, se comparte. */
  enviarPendientes(): Promise<ResumenEnvio> {
    this.enCurso ??= this.pasadaEnvio().finally(() => { this.enCurso = null; });
    return this.enCurso;
  }

  private async pasadaEnvio(): Promise<ResumenEnvio> {
    const usuario = this.d.usuario();
    let enviadas = 0;
    if (!usuario) return { enviadas, parada: 'sin-sesion' };
    if (this.ahora() < this.pausaGlobalHasta) return { enviadas, parada: 'servidor' };
    for (;;) {
      await this.recalcularBloqueos();
      const lote = await this.seleccionarLote(usuario);
      if (!lote.length) return { enviadas, parada: null };
      const { listas, parada: paradaArchivos } = await this.subirArchivosDe(lote);
      if (paradaArchivos) return { enviadas, parada: paradaArchivos };
      if (!listas.length) continue;
      const parada = await this.enviarLote(listas);
      if (parada) return { enviadas, parada };
      enviadas += listas.length;
    }
  }

  /** Marca o libera BLOQUEADA según sus predecesoras. Sólo corre dentro de la pasada de envío. */
  private async recalcularBloqueos(): Promise<void> {
    const todas = await this.d.almacen.listar();
    const porId = new Map(todas.map(o => [o.op_id, o]));
    const recicladas = new Set(await this.d.almacen.kvLeer<string[]>(K_OPS_RECICLADAS) ?? []);
    const casoFallido = new Map<string, string>();
    const cambios: OperacionLocal[] = [];
    for (const op of todas) {
      if (op.estado === 'PENDIENTE' || op.estado === 'BLOQUEADA') {
        const culpable = this.culpableDeBloqueo(op, porId, recicladas, casoFallido);
        const nuevo = culpable ? 'BLOQUEADA' : 'PENDIENTE';
        if (nuevo !== op.estado) {
          op.estado = nuevo;
          op.error = culpable ? { codigo: 'DEPENDENCIA', mensaje: `Espera a que se resuelva ${culpable}` } : null;
          op.actualizado_ms = this.ahora();
          cambios.push(op);
        }
      }
      if (op.caso_id && FALLIDA.has(op.estado) && !casoFallido.has(op.caso_id)) casoFallido.set(op.caso_id, op.op_id);
    }
    if (cambios.length) {
      await this.d.almacen.actualizar(cambios);
      this.d.alCambiar?.();
    }
  }

  private culpableDeBloqueo(
    op: OperacionLocal, porId: Map<string, OperacionLocal>, recicladas: Set<string>, casoFallido: Map<string, string>,
  ): string | null {
    for (const dep of op.depende_de) {
      const padre = porId.get(dep);
      if (!padre) {
        if (!recicladas.has(dep)) return dep;
      } else if (FALLIDA.has(padre.estado)) {
        return dep;
      }
    }
    return op.caso_id ? casoFallido.get(op.caso_id) ?? null : null;
  }

  private async fueReciclada(opId: string): Promise<boolean> {
    return (await this.d.almacen.kvLeer<string[]>(K_OPS_RECICLADAS) ?? []).includes(opId);
  }

  /** La primera sin resolver de cada caso, si ya le toca y sus dependencias están resueltas. */
  private async seleccionarLote(usuario: string): Promise<OperacionLocal[]> {
    const todas = await this.d.almacen.listar();
    const porId = new Map(todas.map(o => [o.op_id, o]));
    const recicladas = new Set(await this.d.almacen.kvLeer<string[]>(K_OPS_RECICLADAS) ?? []);
    const casosVistos = new Set<string>();
    const ahora = this.ahora();
    const lote: OperacionLocal[] = [];
    let bytes = 0;
    for (const op of todas) {
      if (op.usuario_id !== usuario || RESUELTA.has(op.estado)) continue;
      if (op.caso_id) {
        if (casosVistos.has(op.caso_id)) continue;
        casosVistos.add(op.caso_id);
      }
      if (op.estado !== 'PENDIENTE' || op.proximo_intento_ms > ahora) continue;
      const depsListas = op.depende_de.every(d => {
        const p = porId.get(d);
        return p ? RESUELTA.has(p.estado) : recicladas.has(d);
      });
      if (!depsListas) continue;
      const tam = JSON.stringify(op.payload ?? null).length;
      if (lote.length && bytes + tam > TOPE_BYTES_LOTE) break;
      lote.push(op);
      bytes += tam;
      if (lote.length >= this.topeLote) break;
    }
    return lote;
  }

  /** Antes de marcar ENVIANDO: si se corta subiendo un archivo, la operación sigue PENDIENTE. */
  private async subirArchivosDe(lote: OperacionLocal[]): Promise<{ listas: OperacionLocal[]; parada: MotivoParada }> {
    const listas: OperacionLocal[] = [];
    for (const op of lote) {
      let lista = true;
      for (const ref of op.archivos) {
        const r = await this.subirArchivo(op, ref.sha256);
        if (r === 'ok') continue;
        if (r === 'sin-red' || r === 'sin-sesion') return { listas: [], parada: r };
        lista = false;
        break;
      }
      if (lista) listas.push(op);
    }
    return { listas, parada: null };
  }

  private async subirArchivo(op: OperacionLocal, sha256: string): Promise<'ok' | 'fallo' | 'sin-red' | 'sin-sesion'> {
    const meta = await this.d.almacen.obtenerArchivo(sha256);
    if (meta?.subido_ms) return 'ok';
    let datos: Uint8Array | null = null;
    try {
      datos = await this.d.almacen.leerArchivo(sha256);
    } catch { /* ilegible: se informa abajo */ }
    if (!datos || (await sha256Hex(datos)) !== sha256) {
      await this.marcarFallo(op, {
        op_id: op.op_id, estado: 'RECHAZADA', codigo: 'ARCHIVO_LOCAL_DANADO',
        mensaje: `No se pudo leer íntegro el archivo ${sha256.slice(0, 12)}…: hay que volver a capturarlo`,
      });
      return 'fallo';
    }
    try {
      let { completo, recibidos } = await this.d.cliente.estadoArchivo(sha256);
      while (!completo) {
        const tramo = datos.subarray(recibidos, recibidos + TRAMO);
        try {
          completo = await this.d.cliente.subirTramo(sha256, tramo, recibidos, datos.length);
        } catch (e) {
          // El servidor tiene otra cantidad de bytes (un tramo anterior llegó sin que supiéramos): se sigue desde ahí.
          const donde = (e as ErrorSync).cuerpo?.bytes_recibidos;
          if ((e as ErrorSync).status !== 409 || typeof donde !== 'number' || donde === recibidos) throw e;
          recibidos = donde;
          continue;
        }
        recibidos += tramo.length;
        if (!completo && recibidos >= datos.length) throw new ErrorSync(500, 'El servidor no confirmó el archivo completo');
      }
      await this.d.almacen.marcarArchivo(sha256, { subido_ms: this.ahora() });
      return 'ok';
    } catch (e) {
      const st = (e as ErrorSync).status ?? 0;
      if (st === 0) return 'sin-red';
      if (st === 401 || st === 403) return 'sin-sesion';
      if (st === 422) {
        await this.marcarFallo(op, {
          op_id: op.op_id, estado: 'RECHAZADA', codigo: 'ARCHIVO_SHA_DISTINTO',
          mensaje: `El servidor no pudo verificar el archivo ${sha256.slice(0, 12)}…`,
        });
        return 'fallo';
      }
      await this.posponer(op, (e as Error).message);
      return 'fallo';
    }
  }

  private async enviarLote(lote: OperacionLocal[]): Promise<MotivoParada> {
    const mapa = await this.d.almacen.kvLeer<Record<string, string>>(K_MAPA_IDS) ?? {};
    for (const op of lote) await this.prepararPayload(op, mapa);

    const ms = this.ahora();
    for (const op of lote) {
      op.estado = 'ENVIANDO';
      op.enviada = true;
      op.actualizado_ms = ms;
    }
    await this.d.almacen.actualizar(lote);
    this.d.alCambiar?.();

    let resultados: ResultadoOperacion[];
    try {
      const todas = new Map((await this.d.almacen.listar()).map(o => [o.op_id, o]));
      resultados = await this.d.cliente.enviarOperaciones(lote.map(o => aEnvio(o, todas)));
    } catch (e) {
      return this.resolverFalloDeLote(lote, e as ErrorSync);
    }
    this.fallosGlobales = 0;
    this.pausaGlobalHasta = 0;
    this.topeLote = Math.min(TOPE_LOTE, this.topeLote * 2);

    const porOp = new Map(resultados.map(r => [r.op_id, r]));
    for (const op of lote) {
      const r = porOp.get(op.op_id_envio ?? op.op_id);
      // Sin respuesta para esta fila es lo mismo que no saber: se reintenta con el mismo op_id.
      if (!r) await this.posponer(op, 'El servidor no respondió por esta operación');
      else await this.aplicarResultado(op, r);
    }
    this.d.alCambiar?.();
    return null;
  }

  private async prepararPayload(op: OperacionLocal, mapa: Record<string, string>): Promise<void> {
    if (op.enviada) return;
    const manejador = this.manejadores.get(op.tipo);
    let payload = op.payload;
    if (manejador?.antesDeEnviar) {
      const p = await manejador.antesDeEnviar(op);
      if (p !== undefined) payload = p;
    }
    payload = reescribirIds(payload, mapa);
    if (payload !== op.payload) {
      op.payload = payload;
      op.hash_payload = await hashPayload(payload);
    }
  }

  private async resolverFalloDeLote(lote: OperacionLocal[], e: ErrorSync): Promise<MotivoParada> {
    const st = e.status ?? 0;
    if (st === 413 && lote.length > 1) {
      // No es culpa de ninguna fila: se reintenta con lotes más pequeños.
      this.topeLote = Math.max(1, Math.floor(lote.length / 2));
      await this.devolverAPendiente(lote, false);
      return null;
    }
    if (st === 0) {
      await this.devolverAPendiente(lote, true);
      return 'sin-red';
    }
    if (st === 401 || st === 403) {
      await this.devolverAPendiente(lote, false);
      return 'sin-sesion';
    }
    await this.devolverAPendiente(lote, true);
    this.fallosGlobales++;
    this.pausaGlobalHasta = this.ahora() + esperaBackoff(this.fallosGlobales, this.azar());
    return 'servidor';
  }

  private async devolverAPendiente(lote: OperacionLocal[], contarIntento: boolean): Promise<void> {
    const ms = this.ahora();
    for (const op of lote) {
      op.estado = 'PENDIENTE';
      op.actualizado_ms = ms;
      if (contarIntento) {
        op.intentos++;
        op.proximo_intento_ms = ms + esperaBackoff(op.intentos, this.azar());
      }
    }
    await this.d.almacen.actualizar(lote);
    this.d.alCambiar?.();
  }

  private async posponer(op: OperacionLocal, mensaje: string): Promise<void> {
    await this.devolverAPendiente([op], true);
    op.error = { codigo: 'REINTENTAR', mensaje };
    await this.d.almacen.actualizar([op]);
  }

  private async aplicarResultado(op: OperacionLocal, r: ResultadoOperacion): Promise<void> {
    switch (r.estado) {
      case 'APLICADA':
      case 'DUPLICADA':
      case 'PENDIENTE_VALIDACION':
        await this.confirmar(op, r);
        return;
      case 'CONFLICTO':
      case 'RECHAZADA':
        await this.marcarFallo(op, r);
        return;
      default:
        await this.posponer(op, r.mensaje ?? 'El servidor pidió reintentar');
    }
  }

  private async confirmar(op: OperacionLocal, r: ResultadoOperacion): Promise<void> {
    if (r.ids && Object.keys(r.ids).length) {
      // Primero el mapa: si se corta entre ambos, reenviar da DUPLICADA con los mismos ids.
      const mapa = await this.d.almacen.kvLeer<Record<string, string>>(K_MAPA_IDS) ?? {};
      await this.d.almacen.kvEscribir(K_MAPA_IDS, { ...mapa, ...r.ids });
    }
    const ms = this.ahora();
    op.estado = r.estado === 'PENDIENTE_VALIDACION' ? 'PENDIENTE_VALIDACION' : 'CONFIRMADA';
    op.confirmado_ms = ms;
    op.actualizado_ms = ms;
    op.error = null;
    op.respuesta = r;
    await this.d.almacen.actualizar([op]);
    await this.avisarManejador(() => this.manejadores.get(op.tipo)?.alConfirmar?.(op, r));
  }

  private async marcarFallo(op: OperacionLocal, r: ResultadoOperacion): Promise<void> {
    op.estado = r.estado === 'CONFLICTO' ? 'CONFLICTO' : 'RECHAZADA';
    op.error = { codigo: r.codigo ?? r.estado, mensaje: r.mensaje ?? 'El servidor no aceptó esta operación' };
    op.respuesta = r;
    op.actualizado_ms = this.ahora();
    await this.d.almacen.actualizar([op]);
    await this.avisarManejador(() => this.manejadores.get(op.tipo)?.alFallar?.(op, r));
  }

  /** Lo que haga una pantalla con el aviso no puede alterar el estado ya guardado. */
  private async avisarManejador(aviso: () => Promise<void> | void | undefined): Promise<void> {
    try {
      await aviso();
    } catch (e) {
      console.warn('[sync] manejador con error', e);
    }
  }
}

function aEnvio(op: OperacionLocal, todas: Map<string, OperacionLocal>): OperacionEnvio {
  return {
    op_id: op.op_id_envio ?? op.op_id, tipo: op.tipo, caso_id: op.caso_id,
    depende_de: op.depende_de.map(d => todas.get(d)?.op_id_envio ?? d), base_version: op.base_version,
    capturado_en: op.capturado_en, usuario_id: op.usuario_id, dispositivo_id: op.dispositivo_id,
    hash_payload: op.hash_payload, payload: op.payload, archivos: op.archivos,
  };
}
