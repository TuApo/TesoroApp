import {
  componerDireccion, errorNumerosDir, normalizarNumeroDir, partesVacias, repartirDireccion,
} from './direccion-guiada';
import { normalizarDireccionV2 } from '../secciones/residencia/residencia.reglas';

describe('direccion-guiada (igual que el v2)', () => {
  it('compone vía + placa + complemento en mayúsculas', () => {
    expect(componerDireccion({ ...partesVacias(), via: 'CALLE', num1: '5', num2: '12', num3: '30', comp: 'casa  2' }))
      .toBe('CALLE 5 # 12-30 CASA 2');
    expect(componerDireccion({ ...partesVacias(), via: 'CARRERA', num1: '35b', num2: '25', num3: '53' }))
      .toBe('CARRERA 35B # 25-53');
  });

  it('a medias no compone nada (el campo sigue vacío)', () => {
    expect(componerDireccion(partesVacias())).toBe('');
    expect(componerDireccion({ ...partesVacias(), via: 'CALLE' })).toBe('');
    expect(componerDireccion({ ...partesVacias(), via: 'CALLE', num1: '5', num2: '12' })).toBe('');
  });

  it('vereda, kilómetro y otra llevan una sola descripción', () => {
    expect(componerDireccion({ ...partesVacias(), via: 'VEREDA', libre: 'el rosal finca la esperanza' }))
      .toBe('VEREDA EL ROSAL FINCA LA ESPERANZA');
    expect(componerDireccion({ ...partesVacias(), via: 'KILÓMETRO', libre: '5 vía funza' })).toBe('KILÓMETRO 5 VÍA FUNZA');
    expect(componerDireccion({ ...partesVacias(), via: 'OTRA' })).toBe('OTRA');
  });

  it('reparte lo guardado en sus partes', () => {
    expect(repartirDireccion('CALLE 5 # 12-30 CASA 2')).toEqual({ via: 'CALLE', num1: '5', num2: '12', num3: '30', comp: 'CASA 2', libre: '' });
    expect(repartirDireccion('avenida calle 26 # 69-76')).toEqual({ via: 'AVENIDA CALLE', num1: '26', num2: '69', num3: '76', comp: '', libre: '' });
    expect(repartirDireccion('VEREDA EL ROSAL')).toEqual({ ...partesVacias(), via: 'VEREDA', libre: 'EL ROSAL' });
    expect(repartirDireccion('FINCA LA ESPERANZA')).toEqual({ ...partesVacias(), via: 'OTRA', libre: 'FINCA LA ESPERANZA' });
    expect(repartirDireccion('CALLE 5 SUR')).toEqual({ ...partesVacias(), via: 'CALLE', libre: '5 SUR' });
    expect(repartirDireccion(null)).toEqual(partesVacias());
  });

  it('ida y vuelta: repartir(componer(p)) = p y componer(repartir(t)) = t', () => {
    for (const t of ['CALLE 5 # 12-30 CASA 2', 'DIAGONAL 45A # 3-10', 'MANZANA 4 # 2-1 LOTE 7', 'VEREDA EL ROSAL']) {
      expect(componerDireccion(repartirDireccion(t))).toBe(t);
    }
  });

  it('lo compuesto pasa intacto por normalizarDireccionV2 (aDatos de residencia)', () => {
    for (const t of ['CALLE 5 # 12-30 CASA 2', 'AVENIDA CARRERA 68 # 13-45', 'KILÓMETRO 5 VIA FUNZA']) {
      expect(normalizarDireccionV2(t)).toBe(t);
    }
  });

  // ───────── 24-nov: letras y BIS en los números (misma regla que el v2 direccion-numero.ts) ─────────

  it('N1: número, letra, BIS, letra tras BIS y cuadrante, en forma canónica', () => {
    const casos: [string, string][] = [
      ['12', '12'], ['12a', '12A'], ['12 a', '12A'], ['12bis', '12 BIS'], ['12BISA', '12 BIS A'],
      ['12 bis a', '12 BIS A'], ['7abis', '7A BIS'], ['7 a bis b', '7A BIS B'], ['50 sur', '50 SUR'],
      ['1 Éste', '1 ESTE'], ['12 BIS SUR', '12 BIS SUR'], ['12A BIS C ESTE', '12A BIS C ESTE'], ['05', '5'], [' ', ''],
    ];
    for (const [entra, sale] of casos) expect(normalizarNumeroDir(entra, 'via')).withContext(entra).toBe(sale);
    expect(normalizarNumeroDir('5 bis a', 'placa')).toBe('5 BIS A');
    expect(normalizarNumeroDir('2 SUR', 'placa')).toBeNull();
    expect(normalizarNumeroDir('30a', 'final')).toBe('30A');
    expect(normalizarNumeroDir('30 BIS', 'final')).toBeNull();
  });

  it('rechaza basura: solo letras, símbolos, dos letras sin BIS, más de 3 cifras', () => {
    for (const malo of ['abc', 'A', 'BIS', 'SUR', '#', '12-', '12.5', '12/3', '12AB', '1234', 'A12', '12 BIS AB', '12ñ', '-5']) {
      for (const q of ['via', 'placa', 'final'] as const) expect(normalizarNumeroDir(malo, q)).withContext(`${malo} ${q}`).toBeNull();
    }
  });

  it('compone los casos del pedido; con un número que no vale no compone y avisa', () => {
    const p = (via: string, num1: string, num2: string, num3: string, comp = '') => ({ ...partesVacias(), via, num1, num2, num3, comp });
    expect(componerDireccion(p('CALLE', '12bis', '5', '30'))).toBe('CALLE 12 BIS # 5-30');
    expect(componerDireccion(p('CALLE', '12a', '5b', '30'))).toBe('CALLE 12A # 5B-30');
    expect(componerDireccion(p('CARRERA', '7a bis', '12c', '45'))).toBe('CARRERA 7A BIS # 12C-45');
    expect(componerDireccion(p('CALLE', '12 BISA', '3', '4'))).toBe('CALLE 12 BIS A # 3-4');
    expect(componerDireccion(p('DIAGONAL', '50 sur', '2a', '15'))).toBe('DIAGONAL 50 SUR # 2A-15');
    expect(componerDireccion(p('CALLE', '20', '1', '30', 'este'))).toBe('CALLE 20 # 1-30 ESTE');
    expect(componerDireccion(p('CALLE', 'abc', '5', '30'))).toBe('');
    expect(errorNumerosDir(p('CALLE', 'abc', '5', '30'))).toContain('BIS');
    expect(errorNumerosDir(p('CALLE', '12', '', ''))).toBe('');
    expect(errorNumerosDir({ ...partesVacias(), via: 'VEREDA', libre: '#$%' })).toBe('');
  });

  it('reparte lo guardado con letras y BIS, canónico o como se guardaba antes', () => {
    const r = (via: string, num1: string, num2: string, num3: string, comp = '') => ({ via, num1, num2, num3, comp, libre: '' });
    expect(repartirDireccion('CALLE 12 BIS A # 3-4')).toEqual(r('CALLE', '12 BIS A', '3', '4'));
    expect(repartirDireccion('CALLE 12BIS # 5-30')).toEqual(r('CALLE', '12 BIS', '5', '30'));
    expect(repartirDireccion('CALLE 12BISA # 3-4')).toEqual(r('CALLE', '12 BIS A', '3', '4'));
    expect(repartirDireccion('CARRERA 7A BIS # 12C-45 APTO 301')).toEqual(r('CARRERA', '7A BIS', '12C', '45', 'APTO 301'));
    expect(repartirDireccion('DIAGONAL 50 SUR # 2A-15')).toEqual(r('DIAGONAL', '50 SUR', '2A', '15'));
    expect(repartirDireccion('CALLE 20 # 1-30 ESTE')).toEqual(r('CALLE', '20', '1', '30', 'ESTE'));
    expect(repartirDireccion('CARRERA 35 B # 25 C-53')).toEqual(r('CARRERA', '35B', '25C', '53'));
    expect(repartirDireccion('CALLE ABC # 12-30')).toEqual({ ...partesVacias(), via: 'CALLE', libre: 'ABC # 12-30' });
    for (const t of ['CALLE 12 BIS # 5-30', 'CALLE 12A # 5B-30', 'CARRERA 7A BIS # 12C-45', 'CALLE 12 BIS A # 3-4', 'DIAGONAL 50 SUR # 2A-15']) {
      expect(componerDireccion(repartirDireccion(t))).withContext(t).toBe(t);
    }
  });

  it('lo compuesto con letras y BIS pasa intacto por normalizarDireccionV2', () => {
    for (const t of ['CALLE 12 BIS # 5-30', 'CALLE 12A # 5B-30', 'CARRERA 7A BIS # 12C-45', 'CALLE 12 BIS A # 3-4',
      'DIAGONAL 50 SUR # 2A-15', 'CALLE 12A BIS C ESTE # 5 BIS A-30 CASA 2']) {
      expect(normalizarDireccionV2(t)).withContext(t).toBe(t);
    }
  });
});
