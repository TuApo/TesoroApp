import { esErrorDeEspacio, ErrorSinEspacio } from '../sync.modelos';

/** Lo poco que el almacén necesita de un sistema de archivos. Contenido siempre como texto. */
export interface SistemaArchivos {
  escribir(ruta: string, contenido: string): Promise<void>;
  /** null si no existe. Cualquier otro fallo de lectura LANZA: «no pude leer» no es «está vacío». */
  leer(ruta: string): Promise<string | null>;
  renombrar(de: string, a: string): Promise<void>;
  borrar(ruta: string): Promise<void>;
  /** Nombres (no rutas) dentro de un directorio; vacío si no existe. */
  listar(dir: string): Promise<string[]>;
  existe(ruta: string): Promise<boolean>;
}

const TMP = '.tmp';
const BAK = '.bak';

/**
 * Escritura atómica: tmp + rename. Si la plataforma no deja renombrar sobre un archivo existente
 * (depende de la versión de Filesystem), el anterior pasa a `.bak` hasta que el nuevo esté en su sitio:
 * en cualquier punto de corte hay una copia completa recuperable con `recuperarRuta`.
 */
export async function escribirAtomico(fs: SistemaArchivos, ruta: string, contenido: string): Promise<void> {
  const tmp = ruta + TMP;
  await fs.escribir(tmp, contenido);
  try {
    await fs.renombrar(tmp, ruta);
    return;
  } catch (e) {
    if (!(await fs.existe(ruta))) throw e;
  }
  const bak = ruta + BAK;
  if (await fs.existe(bak)) await fs.borrar(bak);
  await fs.renombrar(ruta, bak);
  await fs.renombrar(tmp, ruta);
  await fs.borrar(bak);
}

/**
 * Tras un corte deja `ruta` en su mejor estado y devuelve su contenido. Un `.tmp` sólo se descarta si
 * ya existe la ruta definitiva; si no, se promueve siempre que `valido` lo dé por completo.
 */
export async function recuperarRuta(
  fs: SistemaArchivos, ruta: string, valido: (contenido: string) => Promise<boolean>,
): Promise<void> {
  const [hayFinal, hayBak, hayTmp] = await Promise.all([fs.existe(ruta), fs.existe(ruta + BAK), fs.existe(ruta + TMP)]);
  if (hayFinal) {
    if (hayBak) await fs.borrar(ruta + BAK);
    if (hayTmp) await fs.borrar(ruta + TMP);
    return;
  }
  if (hayTmp) {
    const t = await fs.leer(ruta + TMP);
    if (t !== null && await valido(t)) {
      await fs.renombrar(ruta + TMP, ruta);
      if (hayBak) await fs.borrar(ruta + BAK);
      return;
    }
  }
  if (hayBak) await fs.renombrar(ruta + BAK, ruta);
}

/** Nombre base de cada entrada de un directorio, sin los sufijos de escritura atómica. */
export function nombresBase(nombres: string[]): string[] {
  return [...new Set(nombres.map(n => n.replace(/\.(tmp|bak)$/, '')))];
}

/** Filesystem de Capacitor en la carpeta privada de la app. Sin plugins con `.so` (regla de 16 KB de Play). */
export class SistemaArchivosCapacitor implements SistemaArchivos {
  private async fsMod() {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
    return { Filesystem, directory: Directory.Data, encoding: Encoding.UTF8 };
  }

  private normalizarError(e: unknown): unknown {
    return esErrorDeEspacio(e) ? new ErrorSinEspacio() : e;
  }

  async escribir(ruta: string, contenido: string): Promise<void> {
    const { Filesystem, directory, encoding } = await this.fsMod();
    try {
      await Filesystem.writeFile({ path: ruta, data: contenido, directory, encoding, recursive: true });
    } catch (e) {
      throw this.normalizarError(e);
    }
  }

  async leer(ruta: string): Promise<string | null> {
    if (!(await this.existe(ruta))) return null;
    const { Filesystem, directory, encoding } = await this.fsMod();
    return String((await Filesystem.readFile({ path: ruta, directory, encoding })).data);
  }

  async renombrar(de: string, a: string): Promise<void> {
    const { Filesystem, directory } = await this.fsMod();
    await Filesystem.rename({ from: de, to: a, directory, toDirectory: directory });
  }

  async borrar(ruta: string): Promise<void> {
    const { Filesystem, directory } = await this.fsMod();
    await Filesystem.deleteFile({ path: ruta, directory });
  }

  async listar(dir: string): Promise<string[]> {
    const { Filesystem, directory } = await this.fsMod();
    try {
      return (await Filesystem.readdir({ path: dir, directory })).files.map(f => f.name);
    } catch {
      return [];
    }
  }

  async existe(ruta: string): Promise<boolean> {
    const { Filesystem, directory } = await this.fsMod();
    try {
      await Filesystem.stat({ path: ruta, directory });
      return true;
    } catch {
      return false;
    }
  }
}
