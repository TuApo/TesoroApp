import { rutaSinSonido } from './sonido.config';

describe('rutaSinSonido', () => {
  ['/pantalla/ABC', '/kiosco/1', '/parlante/SEDE', '/t/XYZ', '/agente-supervision', '/seguridad/r/tok', '/campo/qr', 'kiosco'].forEach((ruta) => {
    it(`silencia ${ruta}`, () => expect(rutaSinSonido(ruta)).toBeTrue());
  });

  ['/dashboard/home', '/dashboard/seguridad/monitoreo', '/login', '/economiapp/inicio', '/turnos', '/tienda', '/'].forEach((ruta) => {
    it(`deja sonar ${ruta}`, () => expect(rutaSinSonido(ruta)).toBeFalse());
  });
});
