import { AlmacenSync, ENTIDADES_CASO } from './almacen/almacen.interfaz';
import { K_MAPA_IDS, K_OPS_RECICLADAS } from './coordinador';
import { ESPACIO_MINIMO_BYTES, casosConPendientes, kConjuntos, kLapidas } from './descarga';
import { ArchivoLocal, EstadoConjunto, FilaLectura, Lapida, OperacionLocal, RegistroReciclaje } from './sync.modelos';

export const DIA_MS = 24 * 3_600_000;
export const GRACIA_DATOS_MS = 7 * DIA_MS;
export const GRACIA_BIOMETRIA_MS = DIA_MS;
const ASSET_VIEJO_MS = 30 * DIA_MS;
const TOPE_REGISTRO = 2000;

export const K_REGISTRO = 'reciclaje_registro';
/** Archivos ya borrados con prueba completa: no cuentan como desconocidos al llegar los 7 días. */
export const K_ARCHIVOS_RECICLADOS = 'archivos_reciclados';

/** §4.1. `EN_ESPERA` no está a propósito, y un estado desconocido tampoco se recicla. */
export const ESTADOS_TERMINALES = new Set(['CONTRATADO', 'RECHAZADO', 'NO_PASO', 'NO_PASÓ', 'NO_SE_PRESENTO', 'NO_SE_PRESENTÓ']);
export const TIPOS_BIOMETRIA = new Set(['HUELLA', 'FOTO', 'FIRMA']);
/**
 * Re-descargables sin coste para la operación. `base`, `casos` y `documentos` quedan para el final.
 * `vetados` no está: pesa ~0,5 MB y sin él una persona reportada se atendería sin aviso hasta tener red.
 */
const CONJUNTOS_CACHE = ['area', 'formularios', 'vacantes'];

/** Terminal según el servidor; un estado que no se conoce no se recicla. */
export function esTerminal(datos: Record<string, any>): boolean {
  const estado = String(datos['estado'] ?? '').toUpperCase();
  // Con estado explícito decide él (ABIERTO, EN_ESPERA…); las banderas son para filas que no lo traen.
  if (estado) return ESTADOS_TERMINALES.has(estado);
  return [datos['contratado'], datos['rechazado']].some(v => v === true || v === 1 || v === '1');
}

export type MotivoNoReciclable =
  | 'NO_TERMINAL' | 'OPERACIONES_SIN_CONFIRMAR' | 'ARCHIVO_SIN_CONFIRMAR' | 'ARCHIVO_NO_VISTO' | 'ARCHIVO_DESCONOCIDO'
  | 'CONFLICTO_ABIERTO' | 'GRACIA_DATOS' | 'GRACIA_BIOMETRIA';

export interface EvaluacionCaso {
  /** Los cuatro primeros requisitos del §4: base para cualquier borrado. */
  condiciones: boolean;
  biometriaBorrable: boolean;
  casoBorrable: boolean;
  motivos: MotivoNoReciclable[];
  /** Desde aquí corre la gracia: lo último que se supo del caso. */
  base_gracia_ms: number;
}

/** Evalúa las condiciones del §4. Pura, para poder probar cada una por separado. */
export function evaluarCaso(
  caso: FilaLectura, ops: OperacionLocal[], archivos: Map<string, ArchivoLocal>, ahora: number,
  yaReciclados: ReadonlySet<string> = new Set(),
): EvaluacionCaso {
  const motivos: MotivoNoReciclable[] = [];

  if (!esTerminal(caso.datos)) motivos.push('NO_TERMINAL');

  const sinConfirmar = ops.filter(o => o.estado !== 'CONFIRMADA');
  if (sinConfirmar.some(o => o.estado === 'CONFLICTO') || caso.datos['conflicto_abierto']) motivos.push('CONFLICTO_ABIERTO');
  if (sinConfirmar.length) motivos.push('OPERACIONES_SIN_CONFIRMAR');

  let base = caso.recibido_ms;
  for (const o of ops) base = Math.max(base, o.confirmado_ms ?? 0);
  for (const sha of new Set(ops.flatMap(o => o.archivos.map(a => a.sha256)))) {
    const a = archivos.get(sha);
    if (!a) {
      if (!yaReciclados.has(sha)) motivos.push('ARCHIVO_DESCONOCIDO');
      continue;
    }
    if (!a.subido_ms) { motivos.push('ARCHIVO_SIN_CONFIRMAR'); continue; }
    if (!a.visto_ms || a.visto_ms <= a.subido_ms) { motivos.push('ARCHIVO_NO_VISTO'); continue; }
    base = Math.max(base, a.visto_ms);
  }

  const condiciones = motivos.length === 0;
  const transcurrido = ahora - base;
  const biometriaBorrable = condiciones && transcurrido >= GRACIA_BIOMETRIA_MS;
  const casoBorrable = condiciones && transcurrido >= GRACIA_DATOS_MS;
  if (condiciones && !biometriaBorrable) motivos.push('GRACIA_BIOMETRIA');
  if (condiciones && !casoBorrable) motivos.push('GRACIA_DATOS');
  return { condiciones, biometriaBorrable, casoBorrable, motivos, base_gracia_ms: base };
}

export interface ResumenReciclaje {
  casos: number;
  operaciones: number;
  archivos: number;
  filas_cache: number;
  libres_final: number | null;
}

export class Reciclador {
  private readonly ahora: () => number;
  private readonly objetivoLibre: number;

  constructor(
    private readonly almacen: AlmacenSync,
    private readonly opciones: { ahora?: () => number; objetivoLibre?: number } = {},
  ) {
    this.ahora = opciones.ahora ?? (() => Date.now());
    this.objetivoLibre = opciones.objetivoLibre ?? ESPACIO_MINIMO_BYTES * 2;
  }

  /**
   * Sin presión sólo recicla casos y operaciones vencidos. Con presión va en el orden del §4: caché de
   * lecturas, assets viejos y casos terminales. La presión NO acorta la gracia ni relaja una condición;
   * si aun así no alcanza, la descarga queda en pausa y nada pendiente se toca.
   */
  async ejecutar(usuario: string, { presion = false }: { presion?: boolean } = {}): Promise<ResumenReciclaje> {
    const r: ResumenReciclaje = { casos: 0, operaciones: 0, archivos: 0, filas_cache: 0, libres_final: null };
    if (await this.almacen.ilegibles() > 0) {
      // Una fila ilegible podría ser una operación de cualquier caso: no se puede probar que estén confirmados.
      r.libres_final = await this.almacen.espacioLibre();
      return r;
    }
    if (presion) {
      await this.purgarCache(usuario, r);
      if (!(await this.basta())) await this.purgarAssets(usuario, r);
    }
    if (!presion || !(await this.basta())) {
      await this.reciclarCasos(usuario, r, presion);
      await this.reciclarSueltas(usuario, r);
    }
    r.libres_final = await this.almacen.espacioLibre();
    return r;
  }

  private async basta(): Promise<boolean> {
    const libres = await this.almacen.espacioLibre();
    return libres !== null && libres >= this.objetivoLibre;
  }

  private async purgarCache(usuario: string, r: ResumenReciclaje): Promise<void> {
    const estados = await this.almacen.kvLeer<Record<string, EstadoConjunto>>(kConjuntos(usuario)) ?? {};
    const excepto = await casosConPendientes(this.almacen, usuario);
    for (const conjunto of CONJUNTOS_CACHE) {
      const n = await this.almacen.lecturaPurgar(usuario, { conjunto, excepto_casos: excepto });
      if (!n) continue;
      r.filas_cache += n;
      // Sin esto el cursor seguiría adelante y lo purgado no volvería nunca.
      if (estados[conjunto]) {
        estados[conjunto] = { ...estados[conjunto], cursor: null, completo: false, filas: 0 };
      }
      await this.anotar({ ms: this.ahora(), usuario_id: usuario, motivo: 'presion', caso_id: null, operaciones: [], archivos: [], bytes: 0, filas: n });
      if (await this.basta()) break;
    }
    await this.almacen.kvEscribir(kConjuntos(usuario), estados);
  }

  private async purgarAssets(usuario: string, r: ResumenReciclaje): Promise<void> {
    const limite = this.ahora() - ASSET_VIEJO_MS;
    const viejos = (await this.almacen.listarArchivos())
      .filter(a => a.origen === 'BAJADA' && (a.obsoleto || a.ultimo_uso_ms < limite))
      .sort((a, b) => a.ultimo_uso_ms - b.ultimo_uso_ms);
    for (const a of viejos) {
      if (!(await this.almacen.borrarArchivo(a.sha256))) continue;
      r.archivos++;
      await this.anotar({ ms: this.ahora(), usuario_id: usuario, motivo: 'presion', caso_id: a.caso_id, operaciones: [], archivos: [a.sha256], bytes: a.bytes, filas: 0 });
      if (await this.basta()) return;
    }
  }

  private async reciclarCasos(usuario: string, r: ResumenReciclaje, presion: boolean): Promise<void> {
    const mapa = await this.almacen.kvLeer<Record<string, string>>(K_MAPA_IDS) ?? {};
    const casos = (await Promise.all(ENTIDADES_CASO.map(entidad => this.almacen.lecturaConsultar(usuario, { entidad })))).flat();
    for (const caso of casos) {
      const locales = Object.keys(mapa).filter(k => mapa[k] === caso.id);
      const ids = [...new Set([caso.id, ...(caso.caso_id ? [caso.caso_id] : []), ...locales])];
      const ops = (await Promise.all(ids.map(id => this.almacen.listar({ caso_id: id })))).flat();
      const archivosPorSha = new Map((await this.almacen.listarArchivos()).map(a => [a.sha256, a]));
      const yaReciclados = new Set(await this.almacen.kvLeer<string[]>(K_ARCHIVOS_RECICLADOS) ?? []);
      const ev = evaluarCaso(caso, ops, archivosPorSha, this.ahora(), yaReciclados);
      if (ev.casoBorrable) await this.borrarCaso(usuario, caso, ids, ops, archivosPorSha, r, presion);
      else if (ev.biometriaBorrable) await this.borrarBiometria(usuario, caso, ids, ops, archivosPorSha, r);
      if (presion && await this.basta()) return;
    }
  }

  private async borrarBiometria(usuario: string, caso: FilaLectura, ids: string[], ops: OperacionLocal[], archivos: Map<string, ArchivoLocal>, r: ResumenReciclaje): Promise<void> {
    const borrados: ArchivoLocal[] = [];
    const candidatos = new Map<string, string>();
    for (const o of ops) for (const a of o.archivos) candidatos.set(a.sha256, a.tipo);
    for (const a of archivos.values()) if (a.caso_id && ids.includes(a.caso_id)) candidatos.set(a.sha256, a.tipo);
    for (const [sha, tipo] of candidatos) {
      const a = archivos.get(sha);
      if (a && TIPOS_BIOMETRIA.has(tipo.toUpperCase()) && await this.almacen.borrarArchivo(sha)) borrados.push(a);
    }
    if (!borrados.length) return;
    const previos = await this.almacen.kvLeer<string[]>(K_ARCHIVOS_RECICLADOS) ?? [];
    await this.almacen.kvEscribir(K_ARCHIVOS_RECICLADOS, [...new Set([...previos, ...borrados.map(a => a.sha256)])]);
    r.archivos += borrados.length;
    await this.anotar({
      ms: this.ahora(), usuario_id: usuario, motivo: 'biometria', caso_id: caso.id, operaciones: [],
      archivos: borrados.map(a => a.sha256), bytes: borrados.reduce((s, a) => s + a.bytes, 0), filas: 0,
    });
  }

  private async borrarCaso(usuario: string, caso: FilaLectura, ids: string[], ops: OperacionLocal[], archivos: Map<string, ArchivoLocal>, r: ResumenReciclaje, presion: boolean): Promise<void> {
    // Lápida y registro antes de borrar: si se corta a medias, la siguiente pasada termina el trabajo.
    const lapidas = await this.almacen.kvLeer<Lapida[]>(kLapidas(usuario)) ?? [];
    const idLapida = caso.caso_id ?? caso.id;
    if (!lapidas.some(l => l.caso_id === idLapida)) {
      lapidas.push({
        caso_id: idLapida, cedula: textoONulo(caso.datos['cedula'] ?? caso.datos['numero_documento']),
        proceso_id: textoONulo(caso.datos['proceso_id']), version: caso.version, reciclado_ms: this.ahora(),
      });
      await this.almacen.kvEscribir(kLapidas(usuario), lapidas);
    }
    const recicladas = await this.almacen.kvLeer<string[]>(K_OPS_RECICLADAS) ?? [];
    await this.almacen.kvEscribir(K_OPS_RECICLADAS, [...new Set([...recicladas, ...ops.map(o => o.op_id)])]);

    const borradas: string[] = [];
    for (const o of ops) if (await this.almacen.borrarConfirmada(o.op_id)) borradas.push(o.op_id);

    const shas = new Set(ops.flatMap(o => o.archivos.map(a => a.sha256)));
    for (const a of archivos.values()) if (a.caso_id && ids.includes(a.caso_id)) shas.add(a.sha256);
    const archivosBorrados: string[] = [];
    let bytes = 0;
    for (const sha of shas) {
      if (await this.almacen.borrarArchivo(sha)) {
        archivosBorrados.push(sha);
        bytes += archivos.get(sha)?.bytes ?? 0;
      }
    }
    let filas = 0;
    for (const id of ids) filas += await this.almacen.lecturaPurgar(usuario, { caso_id: id });
    r.casos++;
    r.operaciones += borradas.length;
    r.archivos += archivosBorrados.length;
    await this.anotar({
      ms: this.ahora(), usuario_id: usuario, motivo: presion ? 'presion' : 'normal', caso_id: caso.id,
      operaciones: borradas, archivos: archivosBorrados, bytes, filas,
    });
  }

  /** Operaciones sin caso (marcaciones sueltas): mismas pruebas de archivos y gracia de datos. */
  private async reciclarSueltas(usuario: string, r: ResumenReciclaje): Promise<void> {
    const ops = (await this.almacen.listar({ usuario_id: usuario, estados: ['CONFIRMADA'] })).filter(o => !o.caso_id);
    if (!ops.length) return;
    const archivos = new Map((await this.almacen.listarArchivos()).map(a => [a.sha256, a]));
    const ahora = this.ahora();
    const recicladas = new Set(await this.almacen.kvLeer<string[]>(K_OPS_RECICLADAS) ?? []);
    for (const o of ops) {
      if (ahora - (o.confirmado_ms ?? ahora) < GRACIA_DATOS_MS) continue;
      const listos = o.archivos.every(ref => {
        const a = archivos.get(ref.sha256);
        return a?.subido_ms && a.visto_ms && a.visto_ms > a.subido_ms;
      });
      if (!listos) continue;
      recicladas.add(o.op_id);
      await this.almacen.kvEscribir(K_OPS_RECICLADAS, [...recicladas]);
      if (!(await this.almacen.borrarConfirmada(o.op_id))) continue;
      const borrados: string[] = [];
      for (const ref of o.archivos) if (await this.almacen.borrarArchivo(ref.sha256)) borrados.push(ref.sha256);
      r.operaciones++;
      r.archivos += borrados.length;
      await this.anotar({
        ms: ahora, usuario_id: usuario, motivo: 'operacion', caso_id: null, operaciones: [o.op_id], archivos: borrados,
        bytes: o.archivos.reduce((s, x) => s + x.bytes, 0), filas: 0,
      });
    }
  }

  private async anotar(e: RegistroReciclaje): Promise<void> {
    const registro = await this.almacen.kvLeer<RegistroReciclaje[]>(K_REGISTRO) ?? [];
    registro.push(e);
    await this.almacen.kvEscribir(K_REGISTRO, registro.slice(-TOPE_REGISTRO));
  }
}

function textoONulo(v: unknown): string | null {
  return v === null || v === undefined ? null : String(v);
}
