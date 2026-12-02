import { clasificarCola, firmaCola, progresoForzadoHtml, resumenForzado } from './antecedentes-forzado.rules';

/** Cola recién forzada: las 8 en SIN_CONSULTAR. */
const recienForzada = () => ({
  estado_adress: 'SIN_CONSULTAR',
  estado_policivo: 'SIN_CONSULTAR',
  estado_procuraduria: 'SIN_CONSULTAR',
  estado_contraloria: 'SIN_CONSULTAR',
  estado_ofac: 'SIN_CONSULTAR',
  estado_sisben: 'SIN_CONSULTAR',
  estado_fondo_pension: 'SIN_CONSULTAR',
  estado_medidas_correctivas: 'SIN_CONSULTAR',
});

describe('antecedentes-forzado.rules', () => {
  describe('clasificarCola', () => {
    it('recién forzada: las 6 obligatorias en fila y las 2 opcionales aparte', () => {
      const c = clasificarCola(recienForzada());
      expect(c.enFila.length).toBe(6);
      expect(c.opcionalesPendientes).toEqual(['Fondo de pensión', 'Medidas correctivas']);
      expect(c.consultadas).toEqual([]);
      expect(c.obligatoriasResueltas).toBe(0);
      expect(c.obligatoriasTotal).toBe(6);
      expect(c.obligatoriasCerradas).toBeFalse();
    });

    it('caso CC 1122415324 a los 2 min: 5 consultadas y procuraduría tomada por un robot', () => {
      const c = clasificarCola({
        ...recienForzada(),
        estado_adress: 'FINALIZADO',
        estado_policivo: 'FINALIZADO',
        estado_contraloria: 'FINALIZADO',
        estado_ofac: 'FINALIZADO',
        estado_sisben: 'FINALIZADO',
        estado_procuraduria: 'EN_PROGRESO',
      });
      expect(c.consultadas.length).toBe(5);
      expect(c.consultando).toEqual(['Procuraduría']);
      expect(c.enFila).toEqual([]);
      expect(c.obligatoriasResueltas).toBe(5);
      expect(c.obligatoriasCerradas).toBeFalse();
    });

    it('las obligatorias se cierran con FINALIZADO o BLOQUEADO aunque falten las opcionales', () => {
      const c = clasificarCola({
        ...recienForzada(),
        estado_adress: 'FINALIZADO',
        estado_policivo: 'BLOQUEADO',
        estado_procuraduria: 'finalizado',
        estado_contraloria: 'FINALIZADO',
        estado_ofac: 'FINALIZADO',
        estado_sisben: 'FINALIZADO',
      });
      expect(c.obligatoriasCerradas).toBeTrue();
      expect(c.bloqueadas).toEqual(['Policivos / Rama']);
      expect(c.opcionalesPendientes.length).toBe(2);
    });

    it('una opcional consultada cuenta como consultada, no como pendiente', () => {
      const c = clasificarCola({ ...recienForzada(), estado_fondo_pension: 'FINALIZADO' });
      expect(c.consultadas).toEqual(['Fondo de pensión']);
      expect(c.opcionalesPendientes).toEqual(['Medidas correctivas']);
    });

    it('sin cola (null) todo queda en fila y nada cerrado', () => {
      const c = clasificarCola(null);
      expect(c.enFila.length).toBe(6);
      expect(c.obligatoriasCerradas).toBeFalse();
    });
  });

  describe('resumenForzado', () => {
    it('nada respondido todavía: NO dice que ninguna fuente se pudo consultar', () => {
      const r = resumenForzado(clasificarCola(recienForzada()));
      expect(r.title).toBe('Pedido a los robots');
      expect(r.icon).toBe('info');
      expect(r.html).not.toContain('Ninguna fuente');
      expect(r.html).not.toContain('ningún robot');
      expect(r.html).toContain('ya está pedido');
      expect(r.html).toContain('En fila para los robots');
    });

    it('a medio camino: «en camino» con lo consultado y lo que se está consultando', () => {
      const r = resumenForzado(clasificarCola({
        ...recienForzada(),
        estado_adress: 'FINALIZADO',
        estado_procuraduria: 'EN_PROGRESO',
      }));
      expect(r.title).toBe('Antecedentes en camino');
      expect(r.html).toContain('Consultando ahora');
      expect(r.html).toContain('Procuraduría');
    });

    it('las 6 consultadas: éxito aunque las opcionales sigan pendientes', () => {
      const r = resumenForzado(clasificarCola({
        ...recienForzada(),
        estado_adress: 'FINALIZADO',
        estado_policivo: 'FINALIZADO',
        estado_procuraduria: 'FINALIZADO',
        estado_contraloria: 'FINALIZADO',
        estado_ofac: 'FINALIZADO',
        estado_sisben: 'FINALIZADO',
      }));
      expect(r.title).toBe('Antecedentes consultados');
      expect(r.icon).toBe('success');
      expect(r.html).toContain('Opcionales');
      expect(r.html).not.toContain('ya está pedido');
    });

    it('con una bloqueada avisa que hay que verificarla a mano', () => {
      const r = resumenForzado(clasificarCola({ ...recienForzada(), estado_ofac: 'BLOQUEADO' }));
      expect(r.icon).toBe('warning');
      expect(r.html).toContain('consultarlas manualmente');
    });
  });

  describe('progresoForzadoHtml', () => {
    it('muestra el avance de las obligatorias y el tiempo', () => {
      const html = progresoForzadoHtml('1122415324', clasificarCola({
        ...recienForzada(), estado_adress: 'FINALIZADO', estado_ofac: 'FINALIZADO',
      }), 65_000);
      expect(html).toContain('<b>2 de 6</b>');
      expect(html).toContain('1 min 05 s');
      expect(html).toContain('1122415324');
    });

    it('escapa la cédula', () => {
      expect(progresoForzadoHtml('<b>x</b>', clasificarCola(null), 0)).toContain('&lt;b&gt;x&lt;/b&gt;');
    });
  });

  it('firmaCola cambia solo si cambia algún estado', () => {
    const a = recienForzada();
    expect(firmaCola(a)).toBe(firmaCola({ ...a }));
    expect(firmaCola(a)).not.toBe(firmaCola({ ...a, estado_sisben: 'EN_PROGRESO' }));
  });
});
