import { avisoSemanasCotizadas, htmlAvisoSemanas, semanasDelProceso } from './semanas-cotizadas.aviso';

const HOY = new Date(2026, 10, 11); // 11/11/2026

const proceso = (id: number, semanas?: string | number | null) => ({
  id,
  antecedentes: [
    { nombre: 'EPS', observacion: 'SANITAS' },
    ...(semanas === undefined ? [] : [{ nombre: 'SEMANAS_COTIZADAS', observacion: semanas }]),
  ],
});

const persona = (fecha: string | null, ...procesos: any[]) => ({
  numero_documento: '123',
  fecha_nacimiento: fecha,
  entrevistas: procesos.map(p => ({ proceso: p })),
});

describe('semanas-cotizadas.aviso', () => {
  describe('avisoSemanasCotizadas', () => {
    it('avisa con 40 cumplidos y sin semanas en el proceso', () => {
      expect(avisoSemanasCotizadas(persona('1986-11-11', proceso(1)), HOY))
        .toEqual({ edad: 40, semanasAnteriores: null });
    });

    it('no avisa si le falta un día para los 40', () => {
      expect(avisoSemanasCotizadas(persona('1986-11-12', proceso(1)), HOY)).toBeNull();
    });

    it('avisa si la fila existe pero está vacía', () => {
      expect(avisoSemanasCotizadas(persona('1970-01-01', proceso(1, '  ')), HOY)?.edad).toBe(56);
      expect(avisoSemanasCotizadas(persona('1970-01-01', proceso(1, null)), HOY)).not.toBeNull();
    });

    it('0 es un dato: no avisa', () => {
      expect(avisoSemanasCotizadas(persona('1970-01-01', proceso(1, 0)), HOY)).toBeNull();
      expect(avisoSemanasCotizadas(persona('1970-01-01', proceso(1, '0')), HOY)).toBeNull();
    });

    it('con semanas en el proceso actual no avisa', () => {
      expect(avisoSemanasCotizadas(persona('1970-01-01', proceso(1, '350')), HOY)).toBeNull();
    });

    it('sin fecha de nacimiento o con basura no avisa', () => {
      expect(avisoSemanasCotizadas(persona(null, proceso(1)), HOY)).toBeNull();
      expect(avisoSemanasCotizadas(persona('0001-01-01', proceso(1)), HOY)).toBeNull();
      expect(avisoSemanasCotizadas(null, HOY)).toBeNull();
    });

    it('lee la fecha del sobre `candidato` si no viene aplanada', () => {
      const c = { candidato: { fecha_nacimiento: '1960-03-02' }, entrevistas: [{ proceso: proceso(1) }] };
      expect(avisoSemanasCotizadas(c, HOY)?.edad).toBe(66);
    });

    it('mide el proceso VIGENTE (proceso_vigente_id), no entrevistas[0]', () => {
      const c = { ...persona('1970-01-01', proceso(2), proceso(1, '500')), proceso_vigente_id: 1 };
      expect(avisoSemanasCotizadas(c, HOY)).toBeNull();
    });

    it('un turno nuevo sin semanas avisa y cita las del proceso anterior', () => {
      expect(avisoSemanasCotizadas(persona('1970-01-01', proceso(2), proceso(1, '820')), HOY))
        .toEqual({ edad: 56, semanasAnteriores: '820' });
    });
  });

  describe('htmlAvisoSemanas (cuerpo del modal)', () => {
    it('dice quién, la edad y dónde se escriben', () => {
      const h = htmlAvisoSemanas('JHOAN GUERRA', { edad: 40, semanasAnteriores: null });
      expect(h).toContain('<strong>JHOAN GUERRA</strong>');
      expect(h).toContain('40 años');
      expect(h).toContain('Antecedentes › Cantidad de semanas cotizadas');
      expect(h).not.toContain('proceso anterior');
    });

    it('cita las semanas de un proceso anterior y la cola de avisos', () => {
      const h = htmlAvisoSemanas('ANA', { edad: 56, semanasAnteriores: '820' }, 'Hay 1 aviso más: al cerrar este aparece el siguiente.');
      expect(h).toContain('<strong>820</strong> semanas');
      expect(h).toContain('Hay 1 aviso más');
    });

    it('escapa los datos y sin nombre dice «La persona»', () => {
      expect(htmlAvisoSemanas('<b>X</b>', { edad: 41, semanasAnteriores: '<i>' })).not.toContain('<b>X</b>');
      expect(htmlAvisoSemanas('<b>X</b>', { edad: 41, semanasAnteriores: '<i>' })).toContain('&lt;i&gt;');
      expect(htmlAvisoSemanas('  ', { edad: 41, semanasAnteriores: null })).toContain('<strong>La persona</strong>');
    });
  });

  describe('semanasDelProceso', () => {
    it('busca por nombre sin importar mayúsculas y recorta', () => {
      expect(semanasDelProceso({ antecedentes: [{ nombre: 'semanas_cotizadas', observacion: ' 12 ' }] })).toBe('12');
      expect(semanasDelProceso(null)).toBe('');
    });
  });
});
