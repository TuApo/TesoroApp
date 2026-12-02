import { ArchivosNativos } from '../nativo/archivos-nativos';
import { leerColaFormularios } from './adaptadores';

describe('Conteo de la cola de formularios', () => {
  const USUARIO = `form-${Date.now()}`;
  const RUTA = `tuapo/${USUARIO}/formularios/pendientes.json`;

  async function escribirCrudo(clave: string, valor: unknown): Promise<void> {
    const bd: IDBDatabase = await new Promise((ok, mal) => { const r = indexedDB.open('tuapo-archivos', 1); r.onupgradeneeded = () => r.result.createObjectStore('archivos'); r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error); });
    await new Promise((ok, mal) => { const t = bd.transaction('archivos', 'readwrite'); t.objectStore('archivos').put(valor, clave); t.oncomplete = ok; t.onerror = mal; });
  }

  it('cuenta las filas legibles', async () => {
    await ArchivosNativos.guardarJson(USUARIO, 'formularios/pendientes.json', [{ id: 'a' }, { id: 'b' }]);
    expect((await leerColaFormularios(USUARIO)).length).toBe(2);
  });

  it('ilegible no es vacío: cuenta como pendiente rechazado', async () => {
    await escribirCrudo(RUTA, '{"roto":');
    const filas = await leerColaFormularios(USUARIO);
    expect(filas.length).toBe(1);
    expect(filas[0].error).toContain('dañado');
  });

  it('lo apartado sigue contando mientras exista', async () => {
    await escribirCrudo(RUTA, '{"roto":');
    await ArchivosNativos.apartarCorrupto(USUARIO, 'formularios/pendientes.json');
    await ArchivosNativos.guardarJson(USUARIO, 'formularios/pendientes.json', [{ id: 'nuevo' }]);
    const filas = await leerColaFormularios(USUARIO);
    expect(filas.map(f => f.id)).toContain('nuevo');
    expect(filas.length).toBe(2);
  });
});
