import { AlmacenCapacitor } from '../almacen/almacen-capacitor';
import { Coordinador } from '../coordinador';
import { Descarga } from '../descarga';
import { Reciclador } from '../reciclaje';
import { CifradorSimulado, DiscoSimulado, ServidorSimulado } from './simulados';

export const USUARIO = 'u1';
export const T0 = Date.UTC(2026, 10, 2, 12);

export function crearEntorno(opciones: { libres?: number | null } = {}) {
  const e = {
    disco: new DiscoSimulado(),
    cifrador: new CifradorSimulado(),
    servidor: new ServidorSimulado(),
    reloj: { ms: T0 },
    usuario: USUARIO as string | null,
    libres: opciones.libres ?? null,
    almacen: null as unknown as AlmacenCapacitor,
    coordinador: null as unknown as Coordinador,
    descarga: null as unknown as Descarga,
    reciclador: null as unknown as Reciclador,
    /** Lo mismo que un arranque de la app sobre el mismo disco. */
    async reiniciar() {
      e.almacen = new AlmacenCapacitor(e.disco, e.cifrador, async () => e.libres);
      const info = await e.almacen.abrir();
      const base = { almacen: e.almacen, cliente: e.servidor, usuario: () => e.usuario, ahora: () => e.reloj.ms };
      e.coordinador = new Coordinador({ ...base, dispositivo: () => 'disp-1', azar: () => 0.5 });
      e.descarga = new Descarga({ ...base, espacioMinimo: 1000 });
      e.reciclador = new Reciclador(e.almacen, { ahora: () => e.reloj.ms, objetivoLibre: 5000 });
      return info;
    },
    /** Pasa el tiempo de los reintentos. */
    avanzar(ms: number) { e.reloj.ms += ms; },
    async estados() {
      return Object.fromEntries((await e.almacen.listar()).map(o => [o.op_id, o.estado]));
    },
  };
  return e;
}

export type Entorno = ReturnType<typeof crearEntorno>;

export const bytes = (t: string) => new TextEncoder().encode(t);
