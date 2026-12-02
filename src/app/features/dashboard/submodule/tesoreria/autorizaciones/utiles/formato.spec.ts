import {
  aNumero, conMiles, diaBogota, errorDeMonto, fechaCorta, fechaHora, hoyBogota, inicioDeMes, leerCuotas, montoAlEntrar,
  montoAlSalir, pesos, reescribirConMiles, sumarDias, tieneCentavos,
} from './formato';

/** Teclea carácter a carácter, como lo hace la cajera: el campo NO se reescribe entre pulsaciones. */
function teclear(texto: string): string {
  let campo = '';
  for (const tecla of texto) campo += tecla;
  return campo;
}

describe('utiles/formato (autorizaciones de tesorería)', () => {

  it('pone los puntos de miles sin depender del navegador', () => {
    expect(conMiles(150000)).toBe('150.000');
    expect(conMiles(1250000)).toBe('1.250.000');
    expect(conMiles(999)).toBe('999');
    expect(conMiles(0)).toBe('0');
    expect(conMiles(null)).toBe('');
    expect(conMiles('abc')).toBe('');
  });

  it('pinta pesos y deja una raya cuando no hay valor', () => {
    expect(pesos(800000)).toBe('$ 800.000');
    expect(pesos(0)).toBe('$ 0');
    expect(pesos(null)).toBe('—');
    expect(pesos(undefined)).toBe('—');
  });

  it('lee lo que teclea la cajera, con puntos, espacios o el signo de pesos', () => {
    expect(aNumero('150.000')).toBe(150000);
    expect(aNumero('$ 1.250.000')).toBe(1250000);
    expect(aNumero(' 20 000 ')).toBe(20000);
    expect(aNumero('')).toBeNull();
    expect(aNumero('abc')).toBeNull();
    // Lo que no se entiende no se «arregla» adivinando: se deja tal cual y la pantalla lo marca.
    expect(reescribirConMiles('150000a')).toBe('150000a');
    // Decimales a la colombiana: se descartan, no se pegan a la cifra (antes «4.800,00» entraba como 480.000).
    expect(aNumero('4.800,00')).toBe(4800);
    expect(aNumero('$ 83.450,5')).toBe(83450);
    expect(aNumero('150.000,')).toBe(150000);
    expect(reescribirConMiles('')).toBe('');
  });

  it('un día de calendario se pinta tal cual, sin correrse por la zona horaria', () => {
    expect(fechaCorta('2026-11-11')).toBe('11/11/2026');
    expect(fechaCorta('2026-01-01')).toBe('01/01/2026');
    expect(fechaCorta(null)).toBe('');
  });

  it('un instante en UTC se pinta en hora de Bogotá', () => {
    // 03:30 UTC del 12 son las 22:30 del 11 en Bogotá.
    expect(fechaCorta('2026-11-12T03:30:00Z')).toBe('11/11/2026');
    expect(diaBogota('2026-11-12T03:30:00Z')).toBe('2026-11-11');
    expect(fechaHora('2026-11-12T03:30:00Z')).toMatch(/^11\/11\/2026 10:30/);
    expect(fechaHora('2026-11-11')).toBe('11/11/2026');
  });

  it('el día de hoy sale en la fecha de Bogotá aunque en UTC ya sea mañana', () => {
    expect(hoyBogota(new Date('2026-11-12T02:00:00Z'))).toBe('2026-11-11');
    expect(hoyBogota(new Date('2026-11-12T15:00:00Z'))).toBe('2026-11-12');
  });

  it('suma días y encuentra el inicio del mes sobre días de calendario', () => {
    expect(sumarDias('2026-11-11', -30)).toBe('2026-10-12');
    expect(sumarDias('2026-12-31', 1)).toBe('2027-01-01');
    expect(inicioDeMes('2026-11-11')).toBe('2026-11-01');
  });

  describe('regla única de montos (pesos enteros, sin centavos)', () => {
    it('TECLEADOS carácter a carácter, los decimales no entran multiplicados por cien', () => {
      // Cada paso intermedio también se lee bien: nunca hay un momento en que la coma se pierda.
      const pasos = ['4', '48', '480', '4800', '4800,', '4800,0', '4800,00'];
      expect(pasos.map(aNumero)).toEqual([4, 48, 480, 4800, 4800, 4800, 4800]);
      expect(aNumero(teclear('4800,00'))).toBe(4800);
      expect(aNumero(teclear('83450,00'))).toBe(83450);
      expect(aNumero(teclear('120.000,00'))).toBe(120000);
      expect(aNumero(teclear('100000.00'))).toBe(100000);
      expect(aNumero(teclear('100000.5'))).toBe(100000);
      expect(aNumero(teclear('150000'))).toBe(150000);
      expect(aNumero(teclear('150.000'))).toBe(150000);
      expect(aNumero(teclear('1.250.000'))).toBe(1250000);
    });

    it('PEGADOS, con cualquiera de los formatos de una factura', () => {
      expect(aNumero('4.800,00')).toBe(4800);
      expect(aNumero('$ 4.800,00')).toBe(4800);
      expect(aNumero('100000.00')).toBe(100000);
      expect(aNumero('1.250.000,50')).toBe(1250000);
      expect(aNumero(' 83.450 ')).toBe(83450);
    });

    it('los centavos se ignoran (no se redondea) y se sabe que los había, para decirlo en pantalla', () => {
      expect(aNumero('4.800,99')).toBe(4800);
      expect(tieneCentavos('4.800,99')).toBeTrue();
      expect(tieneCentavos('4800,')).toBeFalse();               // coma sin cifras: no hay centavos que avisar
      expect(tieneCentavos('100000.00')).toBeTrue();
      expect(tieneCentavos('150.')).toBeFalse();
      expect(tieneCentavos('150.000')).toBeFalse();
      expect(tieneCentavos('150000')).toBeFalse();
    });

    it('un punto con 1 o 2 dígitos al final es decimal; con 3, miles', () => {
      expect(aNumero('1.50')).toBe(1);
      expect(aNumero('1.5')).toBe(1);
      expect(aNumero('1.500')).toBe(1500);
      expect(aNumero('150.')).toBe(150);
    });

    it('al salir del campo queda el entero con puntos (lo que se envía) y al entrar, solo los dígitos', () => {
      expect(montoAlSalir('4800,00')).toBe('4.800');
      expect(montoAlSalir('100000.00')).toBe('100.000');
      expect(montoAlSalir('')).toBe('');
      expect(montoAlEntrar('4.800')).toBe('4800');
      expect(montoAlEntrar('1.250.000')).toBe('1250000');
      // Ida y vuelta: borrar una cifra del valor en crudo no cambia el sentido de ningún punto.
      const crudo = montoAlEntrar(montoAlSalir('1500'));
      expect(aNumero(crudo.slice(0, -1))).toBe(150);
      expect(aNumero(montoAlSalir(crudo))).toBe(1500);
    });
  });

  describe('lo que NO se adivina: error visible y nada que enviar', () => {
    it('signo, letras, notación científica y formato gringo', () => {
      for (const malo of ['-5000', '+5000', '1e5', '5.000a', '1,500.00', '1.000,50,00']) {
        expect(aNumero(malo)).withContext(malo).toBeNull();
        expect(errorDeMonto(malo)).withContext(malo).not.toBeNull();
      }
      expect(errorDeMonto('-5000')).toContain('sin signo');
      expect(errorDeMonto('1e5')).toContain('solo números');
      expect(errorDeMonto('1,500.00')).toContain('puntos para los miles y coma para los centavos');
    });

    it('grupos de miles mal formados y tres decimales', () => {
      expect(aNumero('4800.000')).toBeNull();                   // antes daba 4.800.000
      expect(errorDeMonto('4800.000')).not.toBeNull();
      expect(aNumero('1.25.000')).toBeNull();
      expect(aNumero('4800,000')).toBeNull();
      expect(errorDeMonto('4800,000')).toContain('dos cifras');
    });

    it('lo que sí está bien no tiene error', () => {
      for (const bueno of ['', '150000', '150.000', '1.250.000', '4.800,00', '4800,5', '100000.00', '150.', '4800,', '$ 4.800']) {
        expect(errorDeMonto(bueno)).withContext(bueno).toBeNull();
      }
    });

    it('al salir y al entrar, lo que no se entiende se deja tal cual (no se borra ni se cambia)', () => {
      expect(montoAlSalir('-5000')).toBe('-5000');
      expect(montoAlEntrar('1e5')).toBe('1e5');
    });
  });

  it('cuotas a mano: solo enteros positivos escritos con cifras; nunca otro número que el que se ve', () => {
    expect(leerCuotas('3')).toBe(3);
    expect(leerCuotas(' 4 ')).toBe(4);
    for (const malo of ['', '0', '2.5', '1e1', '-2', 'dos', '1,0']) {
      expect(leerCuotas(malo)).withContext(malo).toBeNull();
    }
  });
});
