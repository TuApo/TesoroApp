import { NodoSevenet } from './sevenet.modelos';
import { AYUDA_PROVISIONAL, PaginadorCursor, Rama, aplanarArbol, badgeCelda, claveCelda, coberturaPorId, pctCubierto } from './sevenet.util';
import { mismaGeneracion } from './auditoria-sevenet.component';
import { contar, siguientePendiente } from './paquete-sevenet.dialog';
import { badgeConfianza, paresEvidencia } from './mapeo-tipos.component';
import { filasSimulacion } from './docling-sevenet.component';
import { filtrarTextos } from './mapeo-dependencias.component';

describe('Sevenet · celda de la matriz con filtro Origen', () => {
  it('TuApo solo mira lo de TuApo', () => {
    expect(claveCelda('TUAPO', 'OK', 0)).toBe('OK_TUAPO');
    expect(claveCelda('TUAPO', 'FALTA', 5)).toBe('FALTA');
    expect(badgeCelda('TUAPO', 'OK_TUAPO', 0).texto).toBe('Sí');
  });

  it('Sevenet solo mira la cobertura de Sevenet', () => {
    expect(claveCelda('SEVENET', 'OK', 0)).toBe('FALTA');
    expect(claveCelda('SEVENET', 'FALTA', 2)).toBe('OK_SEVENET');
    expect(badgeCelda('SEVENET', 'OK_SEVENET', 2)).toEqual(jasmine.objectContaining({ texto: 'Sevenet (2)', tono: 'violet' }));
    expect(badgeCelda('SEVENET', 'FALTA', 0).texto).toBe('No está en Sevenet');
  });

  it('Ambos: TuApo manda; si TuApo no lo tiene asignado y Sevenet sí, «Solo Sevenet»; si ninguno, falta en ambos', () => {
    expect(claveCelda('AMBOS', 'OK', 3)).toBe('OK_TUAPO');
    expect(claveCelda('AMBOS', 'SIN_ASIGNAR', 1)).toBe('OK_SEVENET');
    expect(claveCelda('AMBOS', 'SIN_ASIGNAR', 0)).toBe('SIN_ASIGNAR');
    expect(claveCelda('AMBOS', 'FALTA', 0)).toBe('FALTA');
    expect(badgeCelda('AMBOS', 'OK_TUAPO', 0)).toEqual(jasmine.objectContaining({ texto: 'Sí · TuApo', tono: 'info' }));
    expect(badgeCelda('AMBOS', 'OK_SEVENET', 1).texto).toBe('Solo Sevenet');
    expect(badgeCelda('AMBOS', 'FALTA', 0).texto).toBe('Falta en ambos');
  });

  it('sin mapeo aprobado, «Solo Sevenet» sale provisional (otro icono y tooltip); lo demás no cambia', () => {
    const b = badgeCelda('AMBOS', 'OK_SEVENET', 1, true);
    expect(b).toEqual(jasmine.objectContaining({ texto: 'Solo Sevenet', tono: 'violet', icono: 'pending', ayuda: AYUDA_PROVISIONAL }));
    expect(badgeCelda('SEVENET', 'OK_SEVENET', 3, true).ayuda).toBe(AYUDA_PROVISIONAL);
    expect(badgeCelda('AMBOS', 'OK_SEVENET', 1, false).ayuda).toBeUndefined();
    expect(badgeCelda('AMBOS', 'OK_TUAPO', 0, true).ayuda).toBeUndefined();
    expect(badgeCelda('AMBOS', 'FALTA', 0, true).ayuda).toBeUndefined();
  });

  it('pasa la cobertura de código a id de tipo y suma los códigos del mismo id', () => {
    const r = coberturaPorId({ '1': { CONTRATO: 2, CONTRATO_ALT: 1, RARO: 4, '33': 1 } }, { CONTRATO: 12, CONTRATO_ALT: 12 });
    expect(r).toEqual({ '1': { 12: 3, 33: 1 } });
  });

  it('el porcentaje cuenta lo cubierto en cualquiera de los dos orígenes', () => {
    expect(pctCubierto(['OK_TUAPO', 'OK_SEVENET', 'FALTA', 'SIN_ASIGNAR'])).toBe(50);
    expect(pctCubierto([])).toBe(100);
  });
});

describe('Sevenet · paginación por cursor', () => {
  it('ofrece solo hasta la página siguiente conocida y vuelve atrás con su cursor', () => {
    const p = new PaginadorCursor();
    expect(p.pedir(0)).toEqual({ pagina: 0, cursor: null });
    p.registrar(0, 50, 'c1');
    expect(p.totalAlcanzable(50)).toBe(51);
    expect(p.pedir(5)).toEqual({ pagina: 1, cursor: 'c1' });
    p.registrar(1, 50, 'c2');
    p.registrar(2, 7, null);
    expect(p.totalAlcanzable(50)).toBe(107);
    expect(p.haySiguiente).toBeFalse();
    expect(p.pedir(1)).toEqual({ pagina: 1, cursor: 'c1' });
    p.reiniciar();
    expect(p.pedir(3)).toEqual({ pagina: 0, cursor: null });
  });
});

describe('Sevenet · árbol perezoso', () => {
  const nodo = (id: number, doc = false): NodoSevenet => ({
    id, id_padre: null, nombre: `n${id}`, es_documento: doc, fase: null, cedula: null, persona_nombre: null, tipo_sevenet: null, tipo_tuapo: null,
    tipo_tuapo_nombre: null, mapeo_estado: null, n_hijos: 0, id_dependencia: null, dependencia: null, dependencia_nombre: null, empresa: null,
    fecha_documento: null, folios: null, imagenes: null, longitud: null, ext: null, fgraba: null, ruta_arbol: null, origen: 'SEVENET',
  });
  const rama = (items: NodoSevenet[], extra: Partial<Rama> = {}): Rama => ({ items, siguiente: null, total: null, cargando: false, error: null, ...extra });

  it('muestra hijos solo de las carpetas abiertas y «Cargar más» donde hay cursor', () => {
    const ramas = new Map<number | 'raiz', Rama>([
      ['raiz', rama([nodo(1), nodo(2)], { siguiente: 'c' })],
      [1, rama([nodo(10, true)])],
      [2, rama([nodo(20)])],
    ]);
    const filas = aplanarArbol(ramas, new Set([1]));
    expect(filas.map(f => f.tipo === 'nodo' ? `${f.nodo.id}@${f.nivel}` : f.tipo)).toEqual(['1@0', '10@1', '2@0', 'mas']);
    expect(filas[3]).toEqual(jasmine.objectContaining({ tipo: 'mas', cargados: 2, total: null }));
  });

  it('avisa raíz cargando, carpeta vacía y error', () => {
    expect(aplanarArbol(new Map([['raiz', rama([], { cargando: true })]]), new Set())[0]).toEqual(jasmine.objectContaining({ tipo: 'aviso' }));
    const filas = aplanarArbol(new Map<number | 'raiz', Rama>([['raiz', rama([nodo(1)])], [1, rama([])]]), new Set([1]));
    expect(filas[1]).toEqual(jasmine.objectContaining({ tipo: 'aviso', texto: 'Carpeta vacía' }));
    const err = aplanarArbol(new Map([['raiz', rama([], { error: 'x', siguiente: 'c' })]]), new Set());
    expect(err.map(f => f.tipo)).toEqual(['aviso']);
  });
});

describe('Sevenet · ayudas de las pantallas', () => {
  it('Aplicar solo vale con los mismos parámetros simulados', () => {
    const a = { tipo: 'PERSONA' as const, dependencia: 16, fase: null, anio: null, limite: 200 };
    expect(mismaGeneracion(a, { ...a })).toBeTrue();
    expect(mismaGeneracion(a, { ...a, limite: 100 })).toBeFalse();
    expect(mismaGeneracion(null, a)).toBeFalse();
  });

  it('cuenta revisados y salta al siguiente pendiente, dando la vuelta', () => {
    const d = (id: number, r: 'PENDIENTE' | 'OK' | 'OBSERVADO') => ({
      id_archivo: id, nombre: '', tipo_sevenet: null, tipo_tuapo: null, fase: null, fecha_documento: null, folios: null,
      estado_revision: r, tipo_confirmado: null, nota: null, revisado_por: null, revisado_en: null,
    });
    const docs = [d(1, 'PENDIENTE'), d(2, 'OK'), d(3, 'OBSERVADO'), d(4, 'PENDIENTE')];
    expect(contar(docs)).toEqual({ revisados: 2, observados: 1 });
    expect(siguientePendiente(docs, 1)).toBe(4);
    expect(siguientePendiente(docs, 4)).toBe(1);
    expect(siguientePendiente([d(1, 'OK')], 1)).toBeNull();
  });

  it('pinta confianza y evidencia del mapeo', () => {
    expect(badgeConfianza(0.91)).toEqual({ texto: '91 %', tono: 'ok' });
    expect(badgeConfianza(0.5)?.tono).toBe('danger');
    expect(badgeConfianza(null)).toBeNull();
    expect(paresEvidencia({ muestras: ['a', 'b'], nombre_igual: true })).toEqual([
      { clave: 'muestras', valor: 'a · b' }, { clave: 'nombre igual', valor: 'true' },
    ]);
    expect(paresEvidencia(null)).toEqual([]);
  });

  it('filtra empresas y oficinas por lo escrito, sin mayúsculas y con tope', () => {
    expect(filtrarTextos(['APOYO LABORAL', 'TU ALIANZA', 'Apoyo Suba'], 'apoyo')).toEqual(['APOYO LABORAL', 'Apoyo Suba']);
    expect(filtrarTextos(['a', 'b', 'c'], '', 2)).toEqual(['a', 'b']);
  });

  it('la simulación de Docling se lee en español y con miles', () => {
    const f = filasSimulacion({ documentos: 1880000, horas_estimadas: 312.46, gpu: 'RTX', vacio: null });
    expect(f).toEqual([
      { clave: 'Documentos a procesar', valor: (1880000).toLocaleString('es-CO', { maximumFractionDigits: 1 }) },
      { clave: 'Horas estimadas', valor: (312.46).toLocaleString('es-CO', { maximumFractionDigits: 1 }) },
      { clave: 'GPU', valor: 'RTX' },
    ]);
  });
});
