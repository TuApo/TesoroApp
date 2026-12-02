import { cedulasDeFilas, contarCedulas, estimarArchivos, faltantes, filtrarPersonas, nombreZip, paraCuandoCaso, porcentaje, tamano, textoExportacion } from './expedientes.util';
import type { Exportacion, PersonaMasiva, TipoMasivo } from './expedientes.service';

const celda = (n: number) => ({ n, ultimo: null, docs: [] });
const persona = (cedula: string, tipos: PersonaMasiva['tipos']): PersonaMasiva => ({
  cedula, nombre: null, empresaUsuaria: null, oficina: null, tipos,
  total: Object.values(tipos).reduce((s, c) => s + c.n, 0),
});
const tipo = (id: number): TipoMasivo => ({ id, nombre: 'T' + id, codigo: null, personas: 0, documentos: 0 });

describe('expedientes.util', () => {
  it('cuenta cédulas sin convertir decimales de Excel en otro número', () => {
    expect(contarCedulas('1.020.300.400, 1020300400.0\nCC79888777 123456A')).toEqual({ validas: 2, repetidas: 1 });
  });

  it('saca las cédulas de las filas de un Excel', () => {
    expect(cedulasDeFilas([['Nombre', 'Cédula'], ['Ana', 1020300400], ['Luis', '79.888.777'], ['Ana', '1020300400']]))
      .toEqual('1020300400\n79888777');
  });

  it('filtra por lo que tiene y lo que le falta', () => {
    const tipos = [tipo(1), tipo(2)];
    const completa = persona('1', { 1: celda(1), 2: celda(2) });
    const incompleta = persona('2', { 1: celda(1) });
    const sin = persona('3', {});
    expect(faltantes(incompleta, tipos)).toEqual(1);
    const cedulas = (f: 'CON' | 'SIN' | 'INCOMPLETAS') => filtrarPersonas([completa, incompleta, sin], tipos, f).map(p => p.cedula);
    expect(cedulas('CON')).toEqual(['1', '2']);
    expect(cedulas('SIN')).toEqual(['3']);
    expect(cedulas('INCOMPLETAS')).toEqual(['2']);
  });

  it('estima los archivos del paquete', () => {
    const p = [persona('1', { 1: celda(3), 2: celda(2) })];
    expect(estimarArchivos(p, [], true, 0)).toEqual(2);
    expect(estimarArchivos(p, [], false, 0)).toEqual(5);
    expect(estimarArchivos(p, [2], false, 0)).toEqual(2);
    expect(estimarArchivos(p, [], true, 7)).toEqual(7);
  });

  it('describe la exportación', () => {
    const e = { estado: 'ARMANDO', total: 4, avance: 1, incluidos: 3, omitidos: 1, bytes: 2048, error: null } as unknown as Exportacion;
    expect(textoExportacion(e)).toEqual('Armando 1 de 4…');
    expect(porcentaje(e)).toEqual(25);
    expect(textoExportacion({ ...e, estado: 'LISTA' })).toEqual('3 documento(s) · 2 KB · 1 sin incluir');
    expect(tamano(5 * 1024 ** 3)).toEqual('5.00 GB');
  });

  it('nombra el ZIP y avisa de la fecha del caso', () => {
    expect(nombreZip('a/b', new Date(2026, 0, 5))).toEqual('a_b 2026-01-05.zip');
    const hoy = new Date(2026, 10, 10);
    expect(paraCuandoCaso('2026-11-08', hoy)).toEqual({ texto: 'Venció hace 2 días', tarde: true });
    expect(paraCuandoCaso('2026-11-11', hoy)).toEqual({ texto: 'Para mañana', tarde: false });
    expect(paraCuandoCaso(null, hoy)).toBeNull();
  });
});
