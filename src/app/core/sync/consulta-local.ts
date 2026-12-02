import { AlmacenSync } from './almacen/almacen.interfaz';
import { K_MAPA_IDS } from './coordinador';
import { FilaConsulta, OperacionLocal } from './sync.modelos';

export interface FiltroConsulta {
  conjunto?: string;
  entidad: string;
  caso_id?: string;
}

/**
 * Lo descargado más lo que este equipo aún no ve de vuelta: un caso capturado sin red aparece en los
 * listados. Una operación confirmada sigue en el overlay hasta que la bajada traiga su versión.
 */
export async function consultarConOverlay(almacen: AlmacenSync, usuario: string, f: FiltroConsulta): Promise<FilaConsulta[]> {
  const filas = await almacen.lecturaConsultar(usuario, f);
  const mapa = await almacen.kvLeer<Record<string, string>>(K_MAPA_IDS) ?? {};
  const salida = new Map<string, FilaConsulta>(filas.map(x => [x.id, { id: x.id, ...x.datos, _version: x.version }]));
  const version = new Map(filas.map(x => [x.id, x.version]));

  const ops = (await almacen.listar({ usuario_id: usuario })).filter(o => o.vista?.entidad === f.entidad);
  for (const op of ops) {
    const v = op.vista!;
    if (f.conjunto && v.conjunto !== f.conjunto) continue;
    if (f.caso_id && op.caso_id !== f.caso_id && mapa[op.caso_id ?? ''] !== f.caso_id) continue;
    const id = mapa[v.id] ?? v.id;
    if (yaVolvio(op, version.get(id))) continue;
    const local = { op_id: op.op_id, estado: op.estado };
    if (v.accion === 'borrar') {
      const previa = salida.get(id);
      if (previa) salida.set(id, { ...previa, _local: { ...local, borrado: true } });
      continue;
    }
    salida.set(id, { ...(salida.get(id) ?? {}), ...v.datos, id, _local: local });
  }
  return [...salida.values()];
}

function yaVolvio(op: OperacionLocal, versionServidor: number | undefined): boolean {
  if (op.estado !== 'CONFIRMADA' || versionServidor === undefined) return false;
  return versionServidor >= (op.respuesta?.version ?? 0);
}
