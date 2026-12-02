import { ArchivoLocal, CambioBajada, ErrorSinEspacio, FilaLectura, OperacionLocal, esErrorDeEspacio } from '../sync.modelos';
import { ColaSerial, sha256Hex } from '../sync.util';
import {
  AlmacenSync, CambioArchivo, FiltroOperaciones, InfoApertura, MetaArchivo, NuevaOperacion, OpcionesPurga,
  casoDeCambio, esBorradoServidor,
} from './almacen.interfaz';
import { CifradorSync } from './cifrado-sync';
import { SistemaArchivos, escribirAtomico, nombresBase, recuperarRuta } from './sistema-archivos';

const RAIZ = 'tuapo-sync';
const texto = new TextEncoder();
const lector = new TextDecoder();

type Fragmento = Map<string, FilaLectura>;

/**
 * Almacén del móvil: un archivo cifrado por operación, por archivo binario y por par conjunto-entidad,
 * cada uno con escritura atómica. Una fila corrupta no arrastra a las demás y queda como ilegible,
 * nunca como vacía. El índice en memoria se reconstruye al abrir.
 */
export class AlmacenCapacitor implements AlmacenSync {
  private readonly serial = new ColaSerial();
  private readonly ops = new Map<string, OperacionLocal>();
  private readonly archivos = new Map<string, ArchivoLocal>();
  private readonly fragmentos = new Map<string, Fragmento>();
  private contadorIlegibles = 0;
  /** Conjuntos con un fragmento de lectura ilegible: hay que volver a bajarlos desde cero. */
  private readonly lecturaDanada = new Map<string, Set<string>>();
  private maxSecuencia = 0;

  constructor(
    private readonly fs: SistemaArchivos,
    private readonly cifrador: CifradorSync,
    private readonly medirEspacio: () => Promise<number | null> = async () => null,
  ) {}

  private async sellar(ruta: string, valor: unknown): Promise<void> {
    await this.sellarBytes(ruta, texto.encode(JSON.stringify(valor)));
  }

  private async sellarBytes(ruta: string, bytes: Uint8Array): Promise<void> {
    const sello = await this.cifrador.cifrar(bytes, ruta);
    try {
      await escribirAtomico(this.fs, ruta, sello);
    } catch (e) {
      throw esErrorDeEspacio(e) ? new ErrorSinEspacio() : e;
    }
  }

  private async abrirSello<T>(ruta: string): Promise<T | null> {
    const b = await this.abrirBytes(ruta);
    return b === null ? null : JSON.parse(lector.decode(b)) as T;
  }

  private async abrirBytes(ruta: string): Promise<Uint8Array | null> {
    const s = await this.fs.leer(ruta);
    return s === null ? null : this.cifrador.descifrar(s, ruta);
  }

  private async esSelloValido(ruta: string, contenido: string): Promise<boolean> {
    try {
      await this.cifrador.descifrar(contenido, ruta);
      return true;
    } catch {
      return false;
    }
  }

  private async cargarDir(dir: string, alLeer: (ruta: string, base: string) => Promise<void>): Promise<void> {
    for (const base of nombresBase(await this.fs.listar(dir))) {
      const ruta = `${dir}/${base}`;
      await recuperarRuta(this.fs, ruta, c => this.esSelloValido(ruta, c));
      if (!(await this.fs.existe(ruta))) continue;
      await alLeer(ruta, base);
    }
  }

  abrir(): Promise<InfoApertura> {
    return this.serial.correr(async () => {
      this.ops.clear();
      this.archivos.clear();
      this.fragmentos.clear();
      this.contadorIlegibles = 0;
      let recuperadas = 0;

      await this.cargarDir(`${RAIZ}/ops`, async ruta => {
        try {
          const op = await this.abrirSello<OperacionLocal>(ruta);
          if (!op) return;
          if (op.estado === 'ENVIANDO') {
            op.estado = 'PENDIENTE';
            await this.sellar(ruta, op);
            recuperadas++;
          }
          this.ops.set(op.op_id, op);
          this.maxSecuencia = Math.max(this.maxSecuencia, op.secuencia);
        } catch {
          this.contadorIlegibles++;
        }
      });

      await this.cargarDir(`${RAIZ}/archivos-meta`, async ruta => {
        try {
          const m = await this.abrirSello<ArchivoLocal>(ruta);
          if (m) this.archivos.set(m.sha256, m);
        } catch { /* la copia binaria sigue en su sitio; no se toca */ }
      });
      await this.cargarDir(`${RAIZ}/archivos`, async () => undefined);

      const s = await this.fs.leer(`${RAIZ}/secuencia`).catch(() => null);
      if (s) this.maxSecuencia = Math.max(this.maxSecuencia, Number(s) || 0);
      return { recuperadas, ilegibles: this.contadorIlegibles };
    });
  }

  private rutaOp(id: string): string { return `${RAIZ}/ops/${encodeURIComponent(id)}`; }
  private rutaArchivo(sha: string): string { return `${RAIZ}/archivos/${sha}`; }
  private rutaMeta(sha: string): string { return `${RAIZ}/archivos-meta/${sha}`; }

  agregar(nueva: NuevaOperacion): Promise<OperacionLocal> {
    return this.serial.correr(async () => {
      if (this.ops.has(nueva.op_id)) throw new Error(`La operación ${nueva.op_id} ya existe`);
      const op: OperacionLocal = { ...nueva, secuencia: this.maxSecuencia + 1 };
      await this.sellar(this.rutaOp(op.op_id), op);
      this.maxSecuencia = op.secuencia;
      await escribirAtomico(this.fs, `${RAIZ}/secuencia`, String(this.maxSecuencia));
      this.ops.set(op.op_id, op);
      return structuredClone(op);
    });
  }

  async obtener(opId: string): Promise<OperacionLocal | null> {
    await this.serial.correr(async () => undefined);
    const op = this.ops.get(opId);
    return op ? structuredClone(op) : null;
  }

  async listar(f: FiltroOperaciones = {}): Promise<OperacionLocal[]> {
    await this.serial.correr(async () => undefined);
    return [...this.ops.values()]
      .filter(o => (!f.usuario_id || o.usuario_id === f.usuario_id)
        && (!f.caso_id || o.caso_id === f.caso_id)
        && (!f.estados || f.estados.includes(o.estado)))
      .sort((a, b) => a.secuencia - b.secuencia)
      .map(o => structuredClone(o));
  }

  actualizar(lista: OperacionLocal[]): Promise<void> {
    return this.serial.correr(async () => {
      for (const op of lista) {
        const previa = this.ops.get(op.op_id);
        if (!previa) throw new Error(`La operación ${op.op_id} no existe`);
        if (previa.estado === 'CONFIRMADA' && op.estado !== 'CONFIRMADA') continue;
        await this.sellar(this.rutaOp(op.op_id), op);
        this.ops.set(op.op_id, structuredClone(op));
      }
    });
  }

  borrarConfirmada(opId: string): Promise<boolean> {
    return this.serial.correr(async () => {
      const op = this.ops.get(opId);
      if (op?.estado !== 'CONFIRMADA') return false;
      await this.fs.borrar(this.rutaOp(opId));
      this.ops.delete(opId);
      return true;
    });
  }

  guardarArchivo(datos: Uint8Array, meta: MetaArchivo): Promise<ArchivoLocal> {
    return this.serial.correr(async () => {
      const sha256 = await sha256Hex(datos);
      const ya = this.archivos.get(sha256);
      if (ya && await this.fs.existe(this.rutaArchivo(sha256))) {
        // Una captura nueva de algo ya bajado debe volver a subirse como propia.
        if (meta.origen === 'CAPTURA' && ya.origen === 'BAJADA') {
          const m = { ...ya, origen: 'CAPTURA' as const, caso_id: meta.caso_id ?? ya.caso_id };
          await this.sellar(this.rutaMeta(sha256), m);
          this.archivos.set(sha256, m);
          return { ...m };
        }
        return { ...ya };
      }
      const m: ArchivoLocal = {
        sha256, bytes: datos.length, tipo: meta.tipo, origen: meta.origen, caso_id: meta.caso_id,
        creado_ms: Date.now(), subido_ms: null, visto_ms: null, ultimo_uso_ms: Date.now(), obsoleto: false,
      };
      await this.sellarBytes(this.rutaArchivo(sha256), datos);
      await this.sellar(this.rutaMeta(sha256), m);
      this.archivos.set(sha256, m);
      return { ...m };
    });
  }

  async leerArchivo(sha256: string): Promise<Uint8Array | null> {
    await this.serial.correr(async () => undefined);
    return this.abrirBytes(this.rutaArchivo(sha256));
  }

  async obtenerArchivo(sha256: string): Promise<ArchivoLocal | null> {
    await this.serial.correr(async () => undefined);
    const a = this.archivos.get(sha256);
    return a ? { ...a } : null;
  }

  async listarArchivos(): Promise<ArchivoLocal[]> {
    await this.serial.correr(async () => undefined);
    return [...this.archivos.values()].map(a => ({ ...a }));
  }

  marcarArchivo(sha256: string, cambio: CambioArchivo): Promise<void> {
    return this.serial.correr(async () => {
      const a = this.archivos.get(sha256);
      if (!a) return;
      const m = { ...a, ...cambio };
      await this.sellar(this.rutaMeta(sha256), m);
      this.archivos.set(sha256, m);
    });
  }

  borrarArchivo(sha256: string): Promise<boolean> {
    return this.serial.correr(async () => {
      const a = this.archivos.get(sha256);
      // Sin metadatos no hay forma de probar que está subido: se queda.
      if (!a) return false;
      const referenciado = [...this.ops.values()].some(o => o.estado !== 'CONFIRMADA' && o.archivos.some(r => r.sha256 === sha256));
      if (referenciado || this.contadorIlegibles > 0) return false;
      if (a.origen === 'CAPTURA' && !(a.subido_ms && a.visto_ms && a.visto_ms > a.subido_ms)) return false;
      await this.fs.borrar(this.rutaArchivo(sha256));
      await this.fs.borrar(this.rutaMeta(sha256));
      this.archivos.delete(sha256);
      return true;
    });
  }

  private rutaKv(clave: string): string { return `${RAIZ}/kv/${encodeURIComponent(clave)}`; }

  kvLeer<T>(clave: string): Promise<T | null> {
    return this.serial.correr(async () => {
      const ruta = this.rutaKv(clave);
      await recuperarRuta(this.fs, ruta, c => this.esSelloValido(ruta, c));
      return this.abrirSello<T>(ruta);
    });
  }

  kvEscribir(clave: string, valor: unknown): Promise<void> {
    return this.serial.correr(() => this.sellar(this.rutaKv(clave), valor));
  }

  espacioLibre(): Promise<number | null> { return this.medirEspacio(); }

  async ilegibles(): Promise<number> { return this.contadorIlegibles; }

  // ─── Lectura ───────────────────────────────────────────────────────────

  private dirLectura(usuario: string): string { return `${RAIZ}/lectura/${encodeURIComponent(usuario)}`; }

  private nombreFragmento(conjunto: string, entidad: string): string {
    return `${encodeURIComponent(conjunto)}__${encodeURIComponent(entidad)}`;
  }

  private async fragmento(usuario: string, nombre: string): Promise<Fragmento> {
    const clave = `${usuario}/${nombre}`;
    let f = this.fragmentos.get(clave);
    if (f) return f;
    const ruta = `${this.dirLectura(usuario)}/${nombre}`;
    await recuperarRuta(this.fs, ruta, c => this.esSelloValido(ruta, c));
    let filas: FilaLectura[] = [];
    // Es una copia del servidor: si no se puede abrir se vuelve a bajar entera (`conjuntosDanados`). Sin
    // eso el cursor seguiría adelante y la lista de vetados, por ejemplo, quedaría vacía sin avisar.
    try {
      filas = (await this.abrirSello<FilaLectura[]>(ruta)) ?? [];
    } catch {
      filas = [];
      const danados = this.lecturaDanada.get(usuario) ?? new Set<string>();
      danados.add(decodeURIComponent(nombre.split('__')[0]));
      this.lecturaDanada.set(usuario, danados);
    }
    f = new Map(filas.map(x => [`${x.entidad}|${x.id}`, x]));
    this.fragmentos.set(clave, f);
    return f;
  }

  private async guardarFragmento(usuario: string, nombre: string, f: Fragmento): Promise<void> {
    const ruta = `${this.dirLectura(usuario)}/${nombre}`;
    if (f.size) await this.sellar(ruta, [...f.values()]);
    else await this.fs.borrar(ruta).catch(() => undefined);
  }

  private async todosLosFragmentos(usuario: string): Promise<{ nombre: string; f: Fragmento }[]> {
    const nombres = nombresBase(await this.fs.listar(this.dirLectura(usuario)));
    return Promise.all(nombres.map(async nombre => ({ nombre, f: await this.fragmento(usuario, nombre) })));
  }

  lecturaAplicar(usuario: string, conjunto: string, cambios: CambioBajada[], generacion: number, ahoraMs: number): Promise<void> {
    return this.serial.correr(async () => {
      const porEntidad = new Map<string, CambioBajada[]>();
      for (const c of cambios) porEntidad.set(c.entidad, [...(porEntidad.get(c.entidad) ?? []), c]);
      for (const [entidad, lista] of porEntidad) {
        const nombre = this.nombreFragmento(conjunto, entidad);
        const f = await this.fragmento(usuario, nombre);
        for (const c of lista) {
          const clave = `${entidad}|${c.id}`;
          const previa = f.get(clave);
          if (esBorradoServidor(c.op)) { f.delete(clave); continue; }
          if (c.version !== null && previa && previa.version > c.version) continue;
          if (c.version !== null && previa && previa.version === c.version) { f.set(clave, { ...previa, generacion }); continue; }
          f.set(clave, {
            conjunto, entidad, id: c.id, version: c.version ?? previa?.version ?? 0, caso_id: casoDeCambio(c), datos: c.datos ?? {},
            generacion, recibido_ms: ahoraMs,
          });
        }
        await this.guardarFragmento(usuario, nombre, f);
      }
    });
  }

  lecturaConsultar(usuario: string, filtro: { conjunto?: string; entidad?: string; caso_id?: string } = {}): Promise<FilaLectura[]> {
    return this.serial.correr(async () => {
      const salida: FilaLectura[] = [];
      for (const { f } of await this.todosLosFragmentos(usuario)) {
        for (const x of f.values()) {
          if ((!filtro.conjunto || x.conjunto === filtro.conjunto) && (!filtro.entidad || x.entidad === filtro.entidad)
            && (!filtro.caso_id || x.caso_id === filtro.caso_id)) salida.push(structuredClone(x));
        }
      }
      return salida;
    });
  }

  conjuntosDanados(usuario: string): Promise<string[]> {
    return this.serial.correr(async () => {
      await this.todosLosFragmentos(usuario);
      const lista = [...(this.lecturaDanada.get(usuario) ?? [])];
      this.lecturaDanada.delete(usuario);
      return lista;
    });
  }

  lecturaObtener(usuario: string, entidad: string, id: string): Promise<FilaLectura | null> {
    return this.serial.correr(async () => {
      for (const { f } of await this.todosLosFragmentos(usuario)) {
        const x = f.get(`${entidad}|${id}`);
        if (x) return structuredClone(x);
      }
      return null;
    });
  }

  lecturaPurgar(usuario: string, o: OpcionesPurga): Promise<number> {
    return this.serial.correr(async () => {
      let n = 0;
      const excepto = new Set(o.excepto_casos ?? []);
      for (const { nombre, f } of await this.todosLosFragmentos(usuario)) {
        let toco = false;
        for (const [clave, x] of f) {
          if (o.conjunto && x.conjunto !== o.conjunto) continue;
          if (o.caso_id && x.caso_id !== o.caso_id) continue;
          if (o.generacion_menor_que !== undefined && x.generacion >= o.generacion_menor_que) continue;
          if (x.caso_id && excepto.has(x.caso_id)) continue;
          f.delete(clave);
          toco = true;
          n++;
        }
        if (toco) await this.guardarFragmento(usuario, nombre, f);
      }
      return n;
    });
  }
}
