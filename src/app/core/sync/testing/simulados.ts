import { CifradorSync } from '../almacen/cifrado-sync';
import { SistemaArchivos } from '../almacen/sistema-archivos';
import { ClienteServidorSync, EstadoArchivoServidor } from '../cliente-sync';
import {
  CambioBajada, ErrorSinEspacio, ErrorSync, Manifiesto, OperacionEnvio, PaginaCambios, ResultadoOperacion,
} from '../sync.modelos';
import { aBase64, deBase64, sha256Hex } from '../sync.util';

/** Disco en memoria con fallos a pedido. El mapa sobrevive a un «reinicio» si se reutiliza la instancia. */
export class DiscoSimulado implements SistemaArchivos {
  readonly archivos = new Map<string, string>();
  sinEspacio = false;
  /** Falla la N-ésima llamada a renombrar a partir de ahora (corte a mitad de escritura atómica). */
  fallarRenombrarEn: number | null = null;
  /** Como algunas versiones de Filesystem: renombrar sobre un destino existente falla. */
  renombreNoSobrescribe = false;
  readonly borrados: string[] = [];

  async escribir(ruta: string, contenido: string): Promise<void> {
    if (this.sinEspacio) throw new ErrorSinEspacio();
    this.archivos.set(ruta, contenido);
  }

  async leer(ruta: string): Promise<string | null> {
    return this.archivos.get(ruta) ?? null;
  }

  async renombrar(de: string, a: string): Promise<void> {
    if (this.fallarRenombrarEn !== null) {
      if (this.fallarRenombrarEn === 0) { this.fallarRenombrarEn = null; throw new Error('corte simulado'); }
      this.fallarRenombrarEn--;
    }
    if (this.renombreNoSobrescribe && this.archivos.has(a)) throw new Error('El destino existe');
    const v = this.archivos.get(de);
    if (v === undefined) throw new Error('No existe el origen');
    this.archivos.set(a, v);
    this.archivos.delete(de);
  }

  async borrar(ruta: string): Promise<void> {
    this.borrados.push(ruta);
    this.archivos.delete(ruta);
  }

  async listar(dir: string): Promise<string[]> {
    const pref = `${dir}/`;
    return [...new Set([...this.archivos.keys()].filter(k => k.startsWith(pref)).map(k => k.slice(pref.length).split('/')[0]))];
  }

  async existe(ruta: string): Promise<boolean> {
    return this.archivos.has(ruta);
  }
}

/** Sella de verdad (XOR + marca de ruta): basta para probar `aad`, llave ausente y que no quede texto claro. */
export class CifradorSimulado implements CifradorSync {
  fallar = false;

  async cifrar(claro: Uint8Array, aad: string): Promise<string> {
    const x = claro.map((b, i) => b ^ (0x5a + (i % 7)));
    return `sim.${await sha256Hex(new TextEncoder().encode(aad))}.${aBase64(x)}`;
  }

  async descifrar(sello: string, aad: string): Promise<Uint8Array> {
    if (this.fallar) throw new Error('Falta la llave');
    const [m, h, ct] = sello.split('.');
    if (m !== 'sim' || h !== await sha256Hex(new TextEncoder().encode(aad))) throw new Error('Sello alterado');
    return deBase64(ct).map((b, i) => b ^ (0x5a + (i % 7)));
  }
}

export type GuionOperacion = (op: OperacionEnvio) => ResultadoOperacion | undefined;

/**
 * El servidor de §3 como lo implementa ms-sync: mismo op_id y mismo hash devuelve la respuesta guardada;
 * con otro hash, rechazo por fila. Rechazos y conflictos TAMBIÉN se guardan: reenviar el mismo id los repite.
 */
export class ServidorSimulado implements ClienteServidorSync {
  readonly aplicadas = new Map<string, { op: OperacionEnvio; respuesta: ResultadoOperacion }>();
  readonly lotes: OperacionEnvio[][] = [];
  readonly efectos: string[] = [];
  readonly archivos = new Map<string, Uint8Array>();
  readonly recibidos = new Map<string, number>();
  readonly conjuntos = new Map<string, CambioBajada[]>();
  readonly dispositivos: unknown[] = [];

  manifiestoActual: Manifiesto = { hash_alcance: 'A1', conjuntos: [{ nombre: 'casos' }] };
  guion: GuionOperacion = () => undefined;
  sinRed = false;
  /** Aplica la siguiente subida y pierde la respuesta. */
  perderRespuesta = false;
  /** Corta tras aplicar N operaciones del lote siguiente. */
  cortarTrasAplicar: number | null = null;
  statusLote: number | null = null;
  statusManifiesto: number | null = null;
  /** Cursores que el servidor ya no reconoce: responde 410. */
  cursoresVencidos = new Set<string>();
  tamPagina = 2;
  corromperSubidas = false;

  private comprobarRed(): void {
    if (this.sinRed) throw new ErrorSync(0, 'Sin red');
  }

  async registrarDispositivo(d: unknown): Promise<void> {
    this.comprobarRed();
    this.dispositivos.push(d);
  }

  async manifiesto(): Promise<Manifiesto> {
    this.comprobarRed();
    if (this.statusManifiesto) throw new ErrorSync(this.statusManifiesto);
    return this.manifiestoActual;
  }

  publicar(conjunto: string, ...cambios: CambioBajada[]): void {
    this.conjuntos.set(conjunto, [...(this.conjuntos.get(conjunto) ?? []), ...cambios]);
  }

  async cambios(conjunto: string, cursor: string | null, _limite: number): Promise<PaginaCambios> {
    this.comprobarRed();
    if (cursor && this.cursoresVencidos.has(cursor)) throw new ErrorSync(410);
    const todos = this.conjuntos.get(conjunto) ?? [];
    const inicio = cursor ? Number(cursor) : 0;
    const fin = inicio + this.tamPagina;
    return { cambios: todos.slice(inicio, fin), cursor: String(Math.min(fin, todos.length)), hay_mas: fin < todos.length };
  }

  private aplicar(op: OperacionEnvio): ResultadoOperacion {
    const previa = this.aplicadas.get(op.op_id);
    if (previa) {
      if (previa.op.hash_payload !== op.hash_payload) {
        return { op_id: op.op_id, estado: 'RECHAZADA', codigo: 'HASH_DISTINTO', mensaje: 'Mismo op_id con otro contenido' };
      }
      const definitiva = previa.respuesta.estado === 'CONFLICTO' || previa.respuesta.estado === 'RECHAZADA';
      return definitiva ? { ...previa.respuesta } : { ...previa.respuesta, estado: 'DUPLICADA' };
    }
    for (const a of op.archivos) {
      if (!this.archivos.has(a.sha256)) return { op_id: op.op_id, estado: 'RECHAZADA', codigo: 'ARCHIVO_FALTANTE', mensaje: 'Falta el archivo' };
    }
    const r = this.guion(op) ?? { op_id: op.op_id, estado: 'APLICADA' as const, version: 1 };
    if (r.estado !== 'REINTENTAR') this.aplicadas.set(op.op_id, { op: structuredClone(op), respuesta: r });
    if (r.estado === 'APLICADA' || r.estado === 'PENDIENTE_VALIDACION') this.efectos.push(op.op_id);
    return r;
  }

  async enviarOperaciones(ops: OperacionEnvio[]): Promise<ResultadoOperacion[]> {
    this.comprobarRed();
    this.lotes.push(structuredClone(ops));
    if (this.statusLote) {
      const s = this.statusLote;
      this.statusLote = null;
      throw new ErrorSync(s);
    }
    if (this.cortarTrasAplicar !== null) {
      ops.slice(0, this.cortarTrasAplicar).forEach(o => this.aplicar(o));
      this.cortarTrasAplicar = null;
      this.sinRed = true;
      throw new ErrorSync(0, 'Corte a mitad de lote');
    }
    const r = ops.map(o => this.aplicar(o));
    if (this.perderRespuesta) {
      this.perderRespuesta = false;
      throw new ErrorSync(0, 'Respuesta perdida');
    }
    return r;
  }

  async estadoArchivo(sha256: string): Promise<EstadoArchivoServidor> {
    this.comprobarRed();
    if (this.archivos.has(sha256)) return { completo: true, recibidos: this.archivos.get(sha256)!.length };
    return { completo: false, recibidos: this.recibidos.get(sha256) ?? 0 };
  }

  private parciales = new Map<string, Uint8Array[]>();

  async subirTramo(sha256: string, tramo: Uint8Array, inicio: number, total: number): Promise<boolean> {
    this.comprobarRed();
    const ya = this.recibidos.get(sha256) ?? 0;
    if (inicio !== ya) throw new ErrorSync(409, 'OFFSET_INCORRECTO', { codigo: 'OFFSET_INCORRECTO', bytes_recibidos: ya });
    const p = this.parciales.get(sha256) ?? [];
    p.push(tramo.slice());
    this.parciales.set(sha256, p);
    this.recibidos.set(sha256, inicio + tramo.length);
    if (inicio + tramo.length < total) return false;
    const unidos = new Uint8Array(total);
    let off = 0;
    for (const t of p) { unidos.set(t, off); off += t.length; }
    if (this.corromperSubidas || (await sha256Hex(unidos)) !== sha256) throw new ErrorSync(422, 'sha256 distinto');
    this.archivos.set(sha256, unidos);
    return true;
  }

  async bajarArchivo(sha256: string): Promise<Uint8Array> {
    this.comprobarRed();
    const a = this.archivos.get(sha256);
    if (!a) throw new ErrorSync(404);
    return a;
  }
}
