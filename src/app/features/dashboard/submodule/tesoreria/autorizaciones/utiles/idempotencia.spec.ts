import { ClaveDeEnvio, nuevoUuid } from './idempotencia';

describe('utiles/idempotencia', () => {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  it('genera UUID v4 distintos', () => {
    const a = nuevoUuid();
    const b = nuevoUuid();
    expect(a).toMatch(UUID);
    expect(b).toMatch(UUID);
    expect(a).not.toBe(b);
  });

  it('reintentar el MISMO envío repite la clave; cambiar un dato da otra', () => {
    const clave = new ClaveDeEnvio();
    const primera = clave.para({ documento: '100', monto: 150000, cuotas: 2 });
    expect(primera).toMatch(UUID);
    expect(clave.para({ documento: '100', monto: 150000, cuotas: 2 })).toBe(primera);
    expect(clave.para({ documento: '100', monto: 160000, cuotas: 2 })).not.toBe(primera);
  });

  it('tras un envío terminado, lo mismo es otra operación', () => {
    const clave = new ClaveDeEnvio();
    const primera = clave.para({ documento: '100', monto: 150000 });
    clave.olvidar();
    expect(clave.para({ documento: '100', monto: 150000 })).not.toBe(primera);
  });

  describe('lo guardado en la sesión del navegador (sobrevive a un F5)', () => {
    const NOMBRE = 'tuapo.autz.prueba-idempotencia';
    afterEach(() => sessionStorage.removeItem(NOMBRE));

    it('guarda el intento en duda con su clave y lo enviado; otra instancia (tras recargar) lo retoma con la MISMA clave', () => {
      const antes = new ClaveDeEnvio(NOMBRE);
      const clave = antes.para({ monto: 150000 });
      antes.guardarIntento({ solicitud: { monto: 150000, clave_idempotencia: clave } });

      const despues = new ClaveDeEnvio(NOMBRE);                 // la página se recargó
      const intento = despues.retomarIntento<{ solicitud: { monto: number } }>();
      expect(intento?.clave).toBe(clave);
      expect(intento?.enviado.solicitud.monto).toBe(150000);
      expect(despues.actual()).toBe(clave);
    });

    it('olvidar (envío terminado) borra lo guardado; sin nombre no se guarda nada', () => {
      const clave = new ClaveDeEnvio(NOMBRE);
      clave.para({ monto: 1 });
      clave.guardarIntento({ x: 1 });
      expect(sessionStorage.getItem(NOMBRE)).not.toBeNull();
      clave.olvidar();
      expect(sessionStorage.getItem(NOMBRE)).toBeNull();
      expect(new ClaveDeEnvio(NOMBRE).retomarIntento()).toBeNull();

      const sinNombre = new ClaveDeEnvio();
      sinNombre.para({ monto: 1 });
      sinNombre.guardarIntento({ x: 1 });
      expect(sinNombre.retomarIntento()).toBeNull();
    });

    it('algo roto en la sesión no se toma como intento', () => {
      sessionStorage.setItem(NOMBRE, '{no es json');
      expect(new ClaveDeEnvio(NOMBRE).retomarIntento()).toBeNull();
      sessionStorage.setItem(NOMBRE, JSON.stringify({ enviado: {} }));
      expect(new ClaveDeEnvio(NOMBRE).retomarIntento()).toBeNull();
    });
  });
});
