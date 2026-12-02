import { conMiles, leerPesos, plano } from './editor-combo';
import { correoInvalido, correosDe } from './avisos-correo';
import { documentoLimpio } from '../oficina/venta-libranza';
import { htmlComprobante } from '../enviar/comprobante-envio';
import { EnvioMercado, Remision } from '../servicios/mercados-api';

function envio(cambios: Partial<EnvioMercado> = {}): EnvioMercado {
  return {
    id: 9, numero: 'ENV-261125-0001', oficina_id: 1, oficina: 'Soacha', estado: 'EN_CAMINO', observacion: null,
    total_unidades: 10, total_valor: 750000, enviado_por: 'comer@tuapo.co', enviado_en: '2026-11-25T15:00:00Z',
    acta_numero: null, recibido_por: null, recibido_en: null, observacion_recepcion: null, anulado_por: null, anulado_en: null,
    motivo_anulacion: null,
    items: [{ linea: 1, articulo_tipo: 'COMBO', articulo_id: 5, nombre: 'Combo 75', cantidad: 10, precio: 75000, subtotal: 750000,
      recibidas: null, averias: null, faltantes: null, observacion: null }],
    ...cambios,
  };
}

function remision(e: EnvioMercado, cambios: Partial<Remision> = {}): Remision {
  return {
    envio: e, oficina: { id: 1, nombre: 'Soacha', encargado_nombre: 'Ana Pérez', encargado_correo: null },
    empresa: { razon_social: 'COMERCIALIZADORA TS', nit: '901602948' }, devolucion: null, firmas: [], ...cambios,
  };
}

describe('Ronda 3 · utilidades de la comercializadora', () => {
  it('la cédula de la libranza se limpia como la valida el servidor', () => {
    expect(documentoLimpio(' 1.070.982-591 ')).toBe('1070982591');
    expect(documentoLimpio('x1234567')).toBe('X1234567');
    expect(documentoLimpio('12')).toBeNull();
    expect(documentoLimpio('12$45')).toBeNull();
  });

  it('los correos se separan por comas o espacios y se detecta el mal escrito', () => {
    expect(correosDe('a@b.co, c@d.co;e@f.co\n')).toEqual(['a@b.co', 'c@d.co', 'e@f.co']);
    expect(correoInvalido(['a@b.co', 'malo@'])).toBe('malo@');
    expect(correoInvalido(['a@b.co'])).toBeNull();
  });

  it('el precio del combo se lee con o sin puntos y se muestra con miles', () => {
    expect(leerPesos('$ 75.000')).toBe(75000);
    expect(leerPesos('0')).toBeNull();
    expect(leerPesos('abc')).toBeNull();
    expect(conMiles(1099999)).toBe('1.099.999');
    expect(plano('Jabón ÁRIEL')).toBe('jabon ariel');
  });

  it('el memorando en camino lleva el oficio, la encargada, la tabla y el espacio para firmar a mano', () => {
    const html = htmlComprobante(envio(), 'data:image/png;base64,QR', remision(envio()));
    expect(html).toContain('Memorando de remisión');
    expect(html).toContain('Ana Pérez');
    expect(html).toContain('COMERCIALIZADORA TS');
    expect(html).toContain('NIT 901.602.948');
    expect(html).toContain('Combo 75');
    expect(html).toContain('Constancia de recibido');
    expect(html).toContain('data:image/png;base64,QR');
  });

  it('recibido con aprobación: dice quién aprobó y no lleva QR', () => {
    const e = envio({ estado: 'RECIBIDO', acta_numero: 'ACT-1', recibido_por: 'ana@tuapo.co', recibido_en: '2026-11-25T16:00:00Z' });
    const html = htmlComprobante(e, 'data:image/png;base64,QR', remision(e, { firmas: [
      { momento: 'RECEPCION', clase: 'APROBACION', nombre_firmante: null, firmado_por: 'ana@tuapo.co', firmado_en: '2026-11-25T16:00:00Z', imagen: null },
    ] }));
    expect(html).toContain('acta ACT-1');
    expect(html).toContain('Aprobado en el sistema con el usuario');
    expect(html).not.toContain('data:image/png;base64,QR');
  });

  it('devuelto: la constancia de devolución con el motivo y la firma en pantalla', () => {
    const e = envio({ estado: 'DEVUELTO' });
    const html = htmlComprobante(e, null, remision(e, {
      devolucion: { por: 'ana@tuapo.co', en: '2026-11-25T16:00:00Z', motivo: 'Bolsas de arroz rotas' },
      firmas: [{ momento: 'DEVOLUCION', clase: 'TRAZO', nombre_firmante: 'Ana', firmado_por: 'ana@tuapo.co',
        firmado_en: '2026-11-25T16:00:00Z', imagen: 'data:image/png;base64,FIRMA' }],
    }));
    expect(html).toContain('Constancia de devolución');
    expect(html).toContain('Bolsas de arroz rotas');
    expect(html).toContain('data:image/png;base64,FIRMA');
  });

  it('lo escrito por personas sale escapado en el memorando', () => {
    const e = envio({ observacion: '<script>x</script>' });
    expect(htmlComprobante(e, null, null)).not.toContain('<script>x</script>');
  });
});
