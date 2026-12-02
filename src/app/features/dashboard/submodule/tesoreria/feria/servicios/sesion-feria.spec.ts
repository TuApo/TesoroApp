import { SesionFeria } from './sesion-feria';

describe('SesionFeria (lo que se fija una vez por feria)', () => {

  beforeEach(() => sessionStorage.removeItem(SesionFeria.CLAVE));
  afterEach(() => sessionStorage.removeItem(SesionFeria.CLAVE));

  it('nace vacía y recuerda el nombre de la feria y la oficina mientras dure la sesión', () => {
    const sesion = new SesionFeria();
    expect(sesion.feria()).toBe('');
    expect(sesion.oficina()).toBeNull();

    sesion.fijarFeria('  Feria   de Madrid ');
    sesion.fijarOficina(' FUNZA ');
    expect(sesion.feria()).toBe('Feria de Madrid');
    expect(sesion.oficina()).toBe('FUNZA');

    // Otra instancia (la página recargada) lee lo mismo.
    const recargada = new SesionFeria();
    expect(recargada.feria()).toBe('Feria de Madrid');
    expect(recargada.oficina()).toBe('FUNZA');

    recargada.fijarFeria('');
    recargada.fijarOficina(null);
    expect(new SesionFeria().feria()).toBe('');
    expect(new SesionFeria().oficina()).toBeNull();
  });

  it('con el almacenamiento dañado o bloqueado sigue funcionando en memoria', () => {
    sessionStorage.setItem(SesionFeria.CLAVE, '{esto no es json');
    const sesion = new SesionFeria();
    expect(sesion.feria()).toBe('');

    spyOn(Storage.prototype, 'setItem').and.throwError('almacenamiento bloqueado');
    sesion.fijarFeria('Feria Funza');
    expect(sesion.feria()).toBe('Feria Funza');
  });

  it('ignora lo guardado con otra forma', () => {
    sessionStorage.setItem(SesionFeria.CLAVE, JSON.stringify({ feria: 123, oficina: '' }));
    const sesion = new SesionFeria();
    expect(sesion.feria()).toBe('');
    expect(sesion.oficina()).toBeNull();
  });

  it('L-T-C2c: recuerda la oficina del inventario (null = automática, 0 = sin descontar, id = esa oficina)', () => {
    const sesion = new SesionFeria();
    expect(sesion.oficinaInventario()).toBeNull();
    sesion.fijarOficinaInventario(3);
    expect(new SesionFeria().oficinaInventario()).toBe(3);
    sesion.fijarOficinaInventario(0);
    expect(new SesionFeria().oficinaInventario()).toBe(0);
    sesion.fijarOficinaInventario(null);
    expect(new SesionFeria().oficinaInventario()).toBeNull();
    sessionStorage.setItem(SesionFeria.CLAVE, JSON.stringify({ feria: 'x', oficina: null, oficinaInventario: 'tres' }));
    expect(new SesionFeria().oficinaInventario()).toBeNull();
  });
});
