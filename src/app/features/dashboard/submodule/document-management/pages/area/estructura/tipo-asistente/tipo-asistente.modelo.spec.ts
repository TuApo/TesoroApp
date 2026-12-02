import { DocumentTypeNode } from '../estructura.service';
import {
  TODOS_LOS_FORMULARIOS, describirFuente, esCarpeta, filtrarPantallas, fuentesDeCarpeta, pantallasDelMenu, ubicaciones,
} from './tipo-asistente.modelo';

const t = (id: number, name: string, subtypes: DocumentTypeNode[] = [], extra: Partial<DocumentTypeNode> = {}): DocumentTypeNode =>
  ({ id, code: `C${id}`, name, parent_id: null, estado: true, subtypes, ...extra });

describe('tipo-asistente.modelo', () => {
  it('una carpeta es la que tiene tipos dentro o la que se creó como carpeta', () => {
    expect(esCarpeta(t(1, 'A', [t(2, 'B')]))).toBeTrue();
    expect(esCarpeta(t(1, 'A', [], { fuente: { tipo: 'CARPETA' } }))).toBeTrue();
    expect(esCarpeta(t(1, 'A'))).toBeFalse();
  });

  it('las ubicaciones son la raíz y las carpetas, con su camino', () => {
    const u = ubicaciones([t(1, 'Nómina', [t(2, 'Primas', [t(3, 'Junio')]), t(4, 'Comprobante')]), t(5, 'Suelto')], 'TuApo');
    expect(u.map(x => [x.id, x.etiqueta, x.nivel])).toEqual([
      [null, 'TuApo (raíz)', 0], [1, 'Nómina', 1], [2, 'Nómina › Primas', 2],
    ]);
  });

  it('las pantallas salen del menú del usuario, con su camino', () => {
    const p = pantallasDelMenu([
      { nombre: 'Tickets', ruta: '/dashboard/tickets', padres: [] },
      { nombre: 'Minutas', ruta: '/dashboard/ops/minutas', padres: ['Operaciones'] },
      { nombre: 'Afuera', ruta: 'https://x.co', padres: [] },
    ]);
    expect(p).toEqual([
      { etiqueta: 'Operaciones › Minutas', ruta: '/dashboard/ops/minutas' },
      { etiqueta: 'Tickets', ruta: '/dashboard/tickets' },
    ]);
    expect(filtrarPantallas(p, 'minuta')).toEqual([p[0]]);
    expect(filtrarPantallas(p, 'TICKETS')).toEqual([p[1]]);
  });

  it('describe cada fuente en una frase', () => {
    expect(describirFuente({ tipo: 'MODULO', modulo: 'Comunicaciones › Chat' })).toBe('Comunicaciones › Chat');
    expect(describirFuente({ tipo: 'FORMULARIO', formularioId: TODOS_LOS_FORMULARIOS, formularioNombre: 'Todos' })).toBe('Formularios');
    expect(describirFuente({ tipo: 'FORMULARIO', formularioId: 'f1', formularioNombre: 'Inspección' })).toBe('Formulario «Inspección»');
    expect(describirFuente({ tipo: 'PERIODICO', modulo: 'Visión', frecuencia: 'MENSUAL' })).toBe('Visión · cada mes');
    expect(describirFuente({ tipo: 'FORANEO', sistema: 'Avancys' })).toBe('Desde Avancys');
    expect(describirFuente(null)).toBe('');
  });

  it('una carpeta resume de dónde llega lo que guarda (también lo que no tiene fuente)', () => {
    const chat = { tipo: 'MODULO' as const, modulo: 'Comunicaciones › Chat' };
    const c = t(1, 'Chat', [t(2, 'Imagen', [], { fuente: chat }), t(3, 'Video', [], { fuente: chat }), t(4, 'Otro'),
      t(5, 'Sub', [t(6, 'Audio', [], { fuente: chat })]), t(7, 'Vacía', [], { fuente: { tipo: 'CARPETA' } })]);
    expect(fuentesDeCarpeta(c)).toEqual([
      { texto: 'Comunicaciones › Chat', tipo: 'MODULO', cuantos: 3 },
      { texto: 'Sin fuente definida', tipo: null, cuantos: 1 },
    ]);
  });
});
