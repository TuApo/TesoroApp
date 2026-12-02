import {
  agregarTramo, aplicarPropuesta, bonoEnDia, cambiarCampo, cambiarEscalera, cambiarHasta, cambiarTope, clonar,
  contarCambios, etiquetaTramo, problemasDeTramos, propuestaDe, quitarTramo, rederivar, textoValor, topeEnDia,
} from './edicion';
import { condicionesDeEjemplo } from './pruebas/datos-condiciones';
import type { BonoTope, TramoTope } from './servicios/condiciones-api';

const ESCALERA: TramoTope[] = [
  { desde_dias: 0, hasta_dias: 0, tope: 0 },
  { desde_dias: 1, hasta_dias: 7, tope: 100000 },
  { desde_dias: 8, hasta_dias: 15, tope: 200000 },
  { desde_dias: 16, hasta_dias: 30, tope: 350000 },
  { desde_dias: 31, hasta_dias: 45, tope: 400000 },
  { desde_dias: 46, hasta_dias: 60, tope: 600000 },
  { desde_dias: 61, hasta_dias: null, tope: 800000 },
];

const LIMITES = { multiplo: 10000, monto_maximo_absoluto: 5000000, cuotas_minimas: 1, cuotas_maximas_permitidas: 6, dias_maximos: 3650 };

describe('Condiciones de topes · edición en pantalla', () => {

  describe('escalera', () => {
    it('al cambiar el «hasta» de un tramo, el siguiente empieza el día después (sin huecos ni solapes)', () => {
      const t = cambiarHasta(ESCALERA, 1, 10);
      expect(t[1]).toEqual({ desde_dias: 1, hasta_dias: 10, tope: 100000 });
      expect(t[2].desde_dias).toBe(11);
      expect(t[3].desde_dias).toBe(16);
      expect(t.at(-1)!.hasta_dias).toBeNull();
      expect(ESCALERA[1].hasta_dias).toBe(7); // no muta el original
    });

    it('el último tramo siempre queda abierto («en adelante») y no se le pone «hasta»', () => {
      expect(cambiarHasta(ESCALERA, 6, 90)).toBe(ESCALERA);
      expect(rederivar([{ desde_dias: 0, hasta_dias: 5, tope: 0 }])[0].hasta_dias).toBeNull();
    });

    it('agregar parte el último tramo en uno de 15 días con el mismo tope', () => {
      const t = agregarTramo(ESCALERA);
      expect(t.length).toBe(8);
      expect(t[6]).toEqual({ desde_dias: 61, hasta_dias: 75, tope: 800000 });
      expect(t[7]).toEqual({ desde_dias: 76, hasta_dias: null, tope: 800000 });
    });

    it('quitar un tramo deja al siguiente empezando donde empezaba el quitado; quitar el último abre el anterior', () => {
      const sinSegundo = quitarTramo(ESCALERA, 2);
      expect(sinSegundo.length).toBe(6);
      expect(sinSegundo[2]).toEqual({ desde_dias: 8, hasta_dias: 30, tope: 350000 });
      const sinUltimo = quitarTramo(ESCALERA, 6);
      expect(sinUltimo.at(-1)).toEqual({ desde_dias: 46, hasta_dias: null, tope: 600000 });
      const sinPrimero = quitarTramo(ESCALERA, 0);
      expect(sinPrimero[0].desde_dias).toBe(0);
      expect(quitarTramo([{ desde_dias: 0, hasta_dias: null, tope: 0 }], 0).length).toBe(1);
    });

    it('cambiar el tope solo toca esa fila', () => {
      const t = cambiarTope(ESCALERA, 3, 400000);
      expect(t[3].tope).toBe(400000);
      expect(t[2].tope).toBe(200000);
    });

    it('etiquetas de tramo como en la pantalla del escritorio', () => {
      expect(ESCALERA.map(etiquetaTramo)).toEqual(['0 días', '1–7 días', '8–15 días', '16–30 días', '31–45 días', '46–60 días', '61+ días']);
    });

    it('tope en un día cualquiera (para la barra «Antes»)', () => {
      expect(topeEnDia(ESCALERA, 0)).toBe(0);
      expect(topeEnDia(ESCALERA, 20)).toBe(350000);
      expect(topeEnDia(ESCALERA, 500)).toBe(800000);
      expect(topeEnDia(null, 5)).toBeNull();
    });

    it('ayudas junto a la fila: múltiplo, tope duro, negativos y «hasta» antes del «desde»', () => {
      const malos: TramoTope[] = [
        { desde_dias: 0, hasta_dias: 0, tope: 0 },
        { desde_dias: 1, hasta_dias: 0, tope: 105000 },
        { desde_dias: 1, hasta_dias: 9, tope: 6000000 },
        { desde_dias: 10, hasta_dias: null, tope: -10000 },
      ];
      const p = problemasDeTramos(malos, LIMITES);
      expect(p.find(x => x.indice === 1 && x.campo === 'hasta')?.mensaje).toContain('día 1 o después');
      expect(p.find(x => x.indice === 1 && x.campo === 'tope')?.mensaje).toContain('múltiplo');
      expect(p.find(x => x.indice === 2 && x.campo === 'tope')?.mensaje).toContain('tope duro');
      expect(p.find(x => x.indice === 3 && x.campo === 'tope')?.mensaje).toContain('negativo');
      expect(problemasDeTramos(ESCALERA, LIMITES)).toEqual([]);
    });
  });

  describe('bonos', () => {
    const BONOS: BonoTope[] = [
      { id: 4, nombre: 'Bono rol TIENDA', tipo_sujeto: 'ROL', sujeto: 'TIENDA', valor: 50000, min_dias: null, max_dias: null, activo: true, excluye: 'Bono antiguedad 60 dias' },
      { id: 6, nombre: 'Bono antiguedad 60 dias', tipo_sujeto: 'TODOS', sujeto: null, valor: 150000, min_dias: 61, max_dias: null, activo: true, excluye: null },
    ];

    it('el bono de rol suma solo si lo atiende ese rol, y anula el de antigüedad', () => {
      expect(bonoEnDia(BONOS, '', 10)).toBe(0);
      expect(bonoEnDia(BONOS, 'TIENDA', 10)).toBe(50000);
      expect(bonoEnDia(BONOS, '', 61)).toBe(150000);
      expect(bonoEnDia(BONOS, 'TIENDA', 61)).toBe(50000);
    });

    it('un bono apagado no suma', () => {
      expect(bonoEnDia(BONOS.map(b => ({ ...b, activo: false })), 'TIENDA', 61)).toBe(0);
    });
  });

  describe('propuesta (lo que viaja al servidor)', () => {
    it('sin cambios no hay propuesta', () => {
      const c = condicionesDeEjemplo();
      expect(propuestaDe(c.pestanas, clonar(c.pestanas))).toBeNull();
      expect(contarCambios(c.pestanas, clonar(c.pestanas))).toBe(0);
    });

    it('lleva solo codigo+valor de los campos tocados y la escalera completa si se tocó', () => {
      const c = condicionesDeEjemplo();
      let b = cambiarCampo(c.pestanas, 'MERCADO', 'MERCADO_CUOTAS_MAXIMAS', 6);
      b = cambiarEscalera(b, 'MERCADO', { tramos: cambiarTope(b[0].escalera!.tramos, 3, 400000) });
      const p = propuestaDe(c.pestanas, b)!;
      expect(p.pestanas.length).toBe(1);
      expect(p.pestanas[0].clave).toBe('MERCADO');
      expect(p.pestanas[0].campos).toEqual([{ codigo: 'MERCADO_CUOTAS_MAXIMAS', valor: 6 }]);
      expect(p.pestanas[0].escalera!.tramos.length).toBe(7);
      expect(p.pestanas[0].escalera!.bonos.length).toBe(2);
      expect(contarCambios(c.pestanas, b)).toBe(2);
    });

    it('volver al valor guardado quita el cambio', () => {
      const c = condicionesDeEjemplo();
      const b = cambiarCampo(cambiarCampo(c.pestanas, 'PRESTAMO', 'PRESTAMO_CUOTAS_MAXIMAS', 5), 'PRESTAMO', 'PRESTAMO_CUOTAS_MAXIMAS', 4);
      expect(propuestaDe(c.pestanas, b)).toBeNull();
    });

    it('aplicar la propuesta del escritorio carga sus valores en el editor', () => {
      const c = condicionesDeEjemplo();
      const b = aplicarPropuesta(c.pestanas, { pestanas: [{ clave: 'PRESTAMO', campos: [{ codigo: 'PRESTAMO_MONTO_MAXIMO', valor: 300000 }] }] });
      expect(b.find(p => p.clave === 'PRESTAMO')!.campos.find(x => x.codigo === 'PRESTAMO_MONTO_MAXIMO')!.valor).toBe(300000);
      expect(contarCambios(c.pestanas, b)).toBe(1);
    });
  });

  it('textos legibles de los valores', () => {
    expect(textoValor(true)).toBe('Sí');
    expect(textoValor(250000, 'DINERO')).toBe('$ 250.000');
    expect(textoValor(4, 'ENTERO')).toBe('4');
    expect(textoValor([12, 1, 6, 7], 'MESES')).toBe('Dic, Ene, Jun, Jul');
    expect(textoValor([{ clave: 'a', etiqueta: 'Saldos', cuenta: true }, { clave: 'b', etiqueta: 'Fondo', cuenta: false }])).toBe('Saldos');
    expect(textoValor(null)).toBe('—');
  });
});
