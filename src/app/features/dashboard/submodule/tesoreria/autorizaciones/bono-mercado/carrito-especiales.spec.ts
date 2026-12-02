import {
  carritoCoincide, conReglasNuevas, precioRedondeado, superaElTope, textoDeProductos, topeDeReferencia, valorUnitario,
} from './carrito-especiales';

describe('carrito-especiales (reglas R4-T4 que la pantalla mira antes que el servidor)', () => {
  const PARAMETROS = { cuotas_maximas: 12, tope: 1500000, dias_minimos: 61, multiplo_cupo: 10000 };

  it('redondea el precio al múltiplo hacia arriba (899.990 → 900.000) y sin precio da null', () => {
    expect(precioRedondeado(899990, PARAMETROS)).toBe(900000);
    expect(precioRedondeado(78900, PARAMETROS)).toBe(80000);
    expect(precioRedondeado(80000, PARAMETROS)).toBe(80000);
    expect(precioRedondeado(null, PARAMETROS)).toBeNull();
    expect(precioRedondeado(0, null)).toBeNull();
  });

  it('«supera el tope» compara el precio redondeado con el tope de referencia', () => {
    expect(superaElTope({ valor_referencia: 899990 }, PARAMETROS, 800000)).toBeTrue();
    expect(superaElTope({ valor_referencia: 795000 }, PARAMETROS, 800000)).toBeFalse();   // 800.000 no pasa 800.000
    expect(superaElTope({ valor_referencia: 795001 }, PARAMETROS, 800000)).toBeFalse();   // 795.001 → 800.000: no pasa
    expect(superaElTope({ valor_referencia: 800001 }, PARAMETROS, 800000)).toBeTrue();    // 800.001 → 810.000
    expect(superaElTope({ valor_referencia: 899990 }, PARAMETROS, null)).toBeFalse();
  });

  it('el tope de referencia: el del servidor; si no, el general con GENERAL; si no, el de la persona', () => {
    expect(topeDeReferencia(700000, { ...PARAMETROS, comparar_con: 'GENERAL', tope_general: 800000 }, 400000)).toBe(700000);
    expect(topeDeReferencia(null, { ...PARAMETROS, comparar_con: 'GENERAL', tope_general: 800000 }, 400000)).toBe(800000);
    expect(topeDeReferencia(null, { ...PARAMETROS, comparar_con: 'PERSONA', tope_general: 800000 }, 400000)).toBe(400000);
    expect(topeDeReferencia(undefined, PARAMETROS, null)).toBeNull();
  });

  it('el valor unitario del que supera el tope no pasa el tope especial', () => {
    expect(valorUnitario({ valor_referencia: 1890000 }, PARAMETROS, true)).toBe(1500000);
    expect(valorUnitario({ valor_referencia: 1890000 }, PARAMETROS, false)).toBe(1890000);
  });

  it('sabe si el servidor ya trae las reglas nuevas y si su carrito es el de la pantalla', () => {
    expect(conReglasNuevas(PARAMETROS)).toBeFalse();
    expect(conReglasNuevas({ ...PARAMETROS, carrito: true })).toBeTrue();
    expect(conReglasNuevas(null)).toBeFalse();

    const p = (id: number) => ({ id, nombre: `P${id}`, categoria: null, valor_referencia: 1, descripcion: null, activo: true,
      tiene_imagen: false, imagen_version: 0 });
    const carrito = { lineas: [{ id: 12, cantidad: 1 }, { id: 15, cantidad: 2 }] } as any;
    expect(carritoCoincide(carrito, [{ producto: p(12), cantidad: 1 }, { producto: p(15), cantidad: 2 }])).toBeTrue();
    expect(carritoCoincide(carrito, [{ producto: p(12), cantidad: 1 }, { producto: p(15), cantidad: 1 }])).toBeFalse();
    expect(carritoCoincide(carrito, [{ producto: p(12), cantidad: 1 }])).toBeFalse();
    expect(carritoCoincide(null, [])).toBeFalse();
    expect(textoDeProductos([{ nombre: 'Kit spa', cantidad: 1 }, { nombre: 'Brochas', cantidad: 2 }])).toBe('Kit spa ×1 · Brochas ×2');
  });
});
