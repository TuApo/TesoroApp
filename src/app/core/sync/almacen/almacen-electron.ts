import { ArchivoLocal, CambioBajada, ErrorSinEspacio, FilaLectura, OperacionLocal, esErrorDeEspacio } from '../sync.modelos';
import {
  AlmacenSync, CambioArchivo, FiltroOperaciones, InfoApertura, MetaArchivo, NuevaOperacion, OpcionesPurga,
} from './almacen.interfaz';

export type LlamarIpc = (metodo: string, ...args: unknown[]) => Promise<any>;

export function ipcElectron(): LlamarIpc {
  return (metodo, ...args) => (window as any).electron.ipcRenderer.invoke('sync:llamar', metodo, ...args);
}

/**
 * Almacén de escritorio: SQLite propia y cifrado en el proceso principal (`electron-sync.js`), que
 * es donde se hacen cumplir las reglas del I1. Aquí sólo se cruza el IPC.
 */
export class AlmacenElectron implements AlmacenSync {
  constructor(private readonly ipc: LlamarIpc = ipcElectron()) {}

  private async llamar<T>(metodo: string, ...args: unknown[]): Promise<T> {
    try {
      return await this.ipc(metodo, ...args);
    } catch (e) {
      throw esErrorDeEspacio(e) ? new ErrorSinEspacio() : e;
    }
  }

  abrir(): Promise<InfoApertura> { return this.llamar('abrir'); }
  agregar(op: NuevaOperacion): Promise<OperacionLocal> { return this.llamar('agregar', op); }
  obtener(opId: string): Promise<OperacionLocal | null> { return this.llamar('obtener', opId); }
  listar(filtro?: FiltroOperaciones): Promise<OperacionLocal[]> { return this.llamar('listar', filtro ?? {}); }
  actualizar(ops: OperacionLocal[]): Promise<void> { return this.llamar('actualizar', ops); }
  borrarConfirmada(opId: string): Promise<boolean> { return this.llamar('borrarConfirmada', opId); }
  guardarArchivo(datos: Uint8Array, meta: MetaArchivo): Promise<ArchivoLocal> { return this.llamar('guardarArchivo', datos, meta); }
  async leerArchivo(sha256: string): Promise<Uint8Array | null> {
    const b = await this.llamar<Uint8Array | null>('leerArchivo', sha256);
    return b ? new Uint8Array(b) : null;
  }
  obtenerArchivo(sha256: string): Promise<ArchivoLocal | null> { return this.llamar('obtenerArchivo', sha256); }
  listarArchivos(): Promise<ArchivoLocal[]> { return this.llamar('listarArchivos'); }
  marcarArchivo(sha256: string, cambio: CambioArchivo): Promise<void> { return this.llamar('marcarArchivo', sha256, cambio); }
  borrarArchivo(sha256: string): Promise<boolean> { return this.llamar('borrarArchivo', sha256); }
  kvLeer<T>(clave: string): Promise<T | null> { return this.llamar('kvLeer', clave); }
  kvEscribir(clave: string, valor: unknown): Promise<void> { return this.llamar('kvEscribir', clave, valor); }
  espacioLibre(): Promise<number | null> { return this.llamar('espacioLibre'); }
  ilegibles(): Promise<number> { return this.llamar('ilegibles'); }
  lecturaAplicar(usuario: string, conjunto: string, cambios: CambioBajada[], generacion: number, ahoraMs: number): Promise<void> {
    return this.llamar('lecturaAplicar', usuario, conjunto, cambios, generacion, ahoraMs);
  }
  lecturaConsultar(usuario: string, filtro?: { conjunto?: string; entidad?: string; caso_id?: string }): Promise<FilaLectura[]> {
    return this.llamar('lecturaConsultar', usuario, filtro ?? {});
  }
  lecturaObtener(usuario: string, entidad: string, id: string): Promise<FilaLectura | null> {
    return this.llamar('lecturaObtener', usuario, entidad, id);
  }
  lecturaPurgar(usuario: string, opciones: OpcionesPurga): Promise<number> {
    return this.llamar('lecturaPurgar', usuario, opciones);
  }
}
