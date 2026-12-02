import { armarDatos, estaVencida, formularioVacio } from './solicitudes.util';

describe('solicitudes.util', () => {
  it('solo envía los datos del tipo elegido', () => {
    const f = { ...formularioVacio(), tipo: 'PEDIR_DOCUMENTO', documentoPedido: 'Contrato', nombres: 'Ana' };
    expect(armarDatos(f)).toEqual({ documentoPedido: 'Contrato' });
  });

  it('una solicitud cerrada nunca está vencida', () => {
    expect(estaVencida('APROBADA', '2020-01-01T00:00:00Z')).toBeFalse();
  });

  it('una abierta vence al pasar la fecha', () => {
    const ahora = new Date('2026-11-02T00:00:00Z').getTime();
    expect(estaVencida('PENDIENTE', '2026-11-01T00:00:00Z', ahora)).toBeTrue();
    expect(estaVencida('EN_REVISION', '2026-11-03T00:00:00Z', ahora)).toBeFalse();
    expect(estaVencida('PENDIENTE', null, ahora)).toBeFalse();
  });
});
