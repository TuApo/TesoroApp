import { actaDeEjemplo, comprobanteDeEjemplo } from '../pruebas/datos-de-prueba';
import { CARTA, fechaConHora, generarActa, generarComprobante, quienFirma, valorEnLetras } from './documentos-pdf';

/** Los PDF se generan sin descargar (`salida: 'ninguna'`) y se revisa cada texto escrito. */
describe('documentos PDF de comercializadora (comprobante de egreso y acta de recibido)', () => {

  const textosDe = (r: { textos: { texto: string }[] }) => r.textos.map(t => t.texto).join(' | ');

  it('el comprobante trae empresa, número, oficina, renglones y totales, en una hoja carta', () => {
    const r = generarComprobante(comprobanteDeEjemplo(), { salida: 'ninguna', comprimir: false });
    const t = textosDe(r);

    expect(r.paginas).toBe(1);
    expect(r.nombreArchivo).toBe('Comprobante_egreso_ENV-261112-0003.pdf');
    expect(r.doc.internal.pageSize.getWidth()).toBeCloseTo(CARTA.ancho, 0);
    expect(r.doc.internal.pageSize.getHeight()).toBeCloseTo(CARTA.alto, 0);
    expect(t).toContain('COMERCIALIZADORA TS');
    expect(t).toContain('NIT 901602948');
    expect(t).toContain('COMPROBANTE DE EGRESO DE INVENTARIO');
    expect(t).toContain('ENV-261112-0003');
    expect(t).toContain('Soacha · sede SOACHA');
    expect(t).toContain('Karen Vargas');
    expect(t).toContain('soacha.encargada@tuapo.co');
    expect(t).toContain('Mercado');
    expect(t).toContain('PRD-261112-0001');
    expect(t).toContain('$ 230.000');
    expect(t).toContain('$ 11.500.000');
    expect(t).toContain('$ 11.980.000');
    expect(t).toContain('Va en el camión de las 2');
    expect(t).toContain('Entrega (comercializadora)');
    expect(t).not.toContain('ANULADO');
  });

  it('un envío anulado sale sellado como ANULADO', () => {
    const r = generarComprobante(comprobanteDeEjemplo({ estado: 'ANULADO' }), { salida: 'ninguna' });
    expect(textosDe(r)).toContain('ANULADO');
  });

  it('un envío con muchos renglones pasa a otra hoja y ningún texto se sale del papel', () => {
    const items = Array.from({ length: 90 }, (_, i) => ({
      linea: i + 1, sku: `PRD-261112-${String(i + 1).padStart(4, '0')}`,
      nombre: `Producto de prueba número ${i + 1} con un nombre bastante largo para que se parta en dos líneas`,
      cantidad: 10, valor_unitario: 12500, subtotal: 125000,
    }));
    const r = generarComprobante(comprobanteDeEjemplo({ items, total_unidades: 900, total: 11250000 }), { salida: 'ninguna' });

    expect(r.paginas).toBeGreaterThan(1);
    for (const t of r.textos) {
      expect(t.y).toBeGreaterThan(0);
      expect(t.y).toBeLessThan(CARTA.alto);
      expect(t.x).toBeGreaterThanOrEqual(CARTA.margen - 0.01);
      expect(t.x).toBeLessThanOrEqual(CARTA.ancho - CARTA.margen + 0.01);
    }
    // Las firmas van al final, en la última hoja.
    const firma = r.textos.find(t => t.texto === 'Entrega (comercializadora)');
    expect(firma?.pagina).toBe(r.paginas);
  });

  it('el acta dice CON NOVEDAD y trae recibidas, averías, faltantes y lo que entra al inventario', () => {
    const r = generarActa(actaDeEjemplo(), { salida: 'ninguna', comprimir: false });
    const t = textosDe(r);

    expect(r.nombreArchivo).toBe('Acta_recibido_ACT-261113-0001.pdf');
    expect(t).toContain('ACTA DE RECIBIDO DE MERCANCÍA');
    expect(t).toContain('ACT-261113-0001');
    expect(t).toContain('CON NOVEDAD');
    expect(t).toContain('ENV-261112-0003 del 12/11/2026');
    expect(t).toContain('Nombre: soacha');                 // sin nombre: el usuario sin el dominio (V-31f)
    expect(t).not.toContain('soacha@tuapo.co');
    expect(t).toContain('Una caja rota');
    expect(t).toContain('Llegó una caja rota');
    expect(t).toContain('$ 11.290.000');
    // Fila de totales: 60 enviadas, 58 recibidas, 1 avería, 2 faltantes, 57 en buen estado.
    const total = r.textos.filter(x => x.texto === 'TOTAL')[0];
    const filaTotal = r.textos.filter(x => x.pagina === total.pagina && Math.abs(x.y - total.y) < 0.01).map(x => x.texto);
    expect(filaTotal).toEqual(['TOTAL', '60', '58', '1', '2', '57']);
    expect(t).toContain('Recibe (oficina)');
  });

  it('un acta sin novedad lo dice', () => {
    const r = generarActa(actaDeEjemplo({ con_novedad: false, estado: 'RECIBIDO', observacion: null }), { salida: 'ninguna' });
    const t = textosDe(r);
    expect(t).toContain('SIN NOVEDAD');
    expect(t).not.toContain('CON NOVEDAD');
  });

  it('con datos incompletos (sin encargado, sin observación) el documento sale igual', () => {
    const r = generarComprobante(comprobanteDeEjemplo({
      observacion: null, enviado_por: null,
      destino: { id: 3, nombre: 'Suba', destino: 'SUBA', encargado_nombre: null, encargado_correo: null },
    }), { salida: 'ninguna' });
    expect(textosDe(r)).toContain('Sin encargado registrado');
  });

  // ── §F7: documentos formales ──

  it('el comprobante es un egreso de INVENTARIO (no de dinero), con el valor en letras y firmas con cédula y fecha', () => {
    const r = generarComprobante(comprobanteDeEjemplo(), { salida: 'ninguna', comprimir: false, emitido: new Date('2026-11-12T20:00:00Z') });
    const t = textosDe(r);
    expect(t).toContain('EGRESO DE INVENTARIO');
    expect(t).toContain('no es un comprobante de dinero');
    expect(t).toContain('ONCE MILLONES NOVECIENTOS OCHENTA MIL PESOS M/CTE.');
    expect(t).toContain('C.C.: ______________________');
    expect(t).toContain('Fecha: ____ / ____ / ________');
    expect(t).toContain('Recibe para transporte / oficina');
    expect(valorEnLetras(1630000)).toBe('UN MILLON SEISCIENTOS TREINTA MIL PESOS M/CTE.');
    expect(valorEnLetras(1000000)).toBe('UN MILLON DE PESOS M/CTE.');
  });

  it('el comprobante anulado lleva el sello y la marca de agua en cada hoja (con transparencia: no tapa lo escrito)', () => {
    const items = Array.from({ length: 70 }, (_, i) => ({
      linea: i + 1, sku: `PRD-${i}`, nombre: `Producto ${i}`, cantidad: 1, valor_unitario: 1000, subtotal: 1000,
    }));
    const r = generarComprobante(comprobanteDeEjemplo({ estado: 'ANULADO', items }), { salida: 'ninguna', comprimir: false });
    expect(r.paginas).toBeGreaterThan(1);
    const crudo = String(r.doc.output());
    expect((crudo.match(/\(ANULADO\) Tj/g) ?? []).length).toBeGreaterThanOrEqual(r.paginas);
    expect(crudo).toContain('/ca 0.1');
  });

  it('el acta resume enviadas, recibidas, averías, faltantes y lo que va al inventario, y dice a quién se remite', () => {
    const r = generarActa(actaDeEjemplo({ correo: { enviado: true, estado: 'ENVIADO', destinatario: 'comercializadora.cs96@gmail.com',
      error: null, enviado_en: '2026-11-13T15:00:00Z', intentos: 1 } }), { salida: 'ninguna', comprimir: false });
    const t = textosDe(r);
    for (const rotulo of ['ENVIADAS', 'RECIBIDAS', 'AVERÍAS', 'FALTANTES', 'AL INVENTARIO']) expect(t).toContain(rotulo);
    expect(t).toContain('comercializadora.cs96@gmail.com');
    expect(t).toContain('Recepción en la oficina del envío ENV-261112-0003');
  });

  it('un título de columna que no cabe se parte en dos líneas y no pisa al vecino («BUEN ESTADO» del acta)', () => {
    const r = generarActa(actaDeEjemplo(), { salida: 'ninguna', comprimir: false });
    const buen = r.textos.find(t => t.texto === 'BUEN');
    const estado = r.textos.find(t => t.texto === 'ESTADO');
    expect(buen).toBeDefined();
    expect(estado).toBeDefined();
    expect(estado!.y).toBeGreaterThan(buen!.y);
    expect(estado!.x).toBeCloseTo(buen!.x, 5);
  });

  it('las firmas llevan SOLO el nombre cuando el servidor lo trae (L-T-C1b) y, si no, el usuario sin el dominio del correo (V-31f)', () => {
    const conNombre = generarComprobante(comprobanteDeEjemplo({ enviado_por_nombre: 'Laura Gómez' }), { salida: 'ninguna' });
    expect(textosDe(conNombre)).toContain('Nombre: Laura Gómez');
    expect(textosDe(conNombre)).toContain('REGISTRÓ EL ENVÍO | Laura Gómez |');     // la ficha: solo el nombre
    expect(textosDe(conNombre)).not.toContain('comercializadora@tuapo.co');
    expect(textosDe(conNombre)).not.toContain('Laura Gómez (');
    const acta = generarActa(actaDeEjemplo({ recibido_por_nombre: 'Karen Vargas', envio: { ...actaDeEjemplo().envio, enviado_por_nombre: null } }),
      { salida: 'ninguna' });
    expect(textosDe(acta)).toContain('Nombre: Karen Vargas');
    expect(textosDe(acta)).not.toContain('Karen Vargas (');
    expect(textosDe(acta)).not.toContain('soacha@tuapo.co');
    expect(textosDe(acta)).toContain('RECIBIÓ | Karen Vargas |');
    expect(textosDe(acta)).toContain('ENVIADO POR | comercializadora |');           // sin nombre: el usuario sin el dominio
    expect(textosDe(acta)).toContain('Nombre: comercializadora');
    expect(textosDe(acta)).not.toContain('comercializadora@tuapo.co');
    expect(quienFirma(null, null)).toBe('');
    expect(quienFirma(' Ana ', 'ana@tuapo.co')).toBe('Ana');
    expect(quienFirma('', ' soacha@tuapo.co ')).toBe('soacha');
    expect(quienFirma(null, 'cajera1')).toBe('cajera1');
  });

  it('la fecha del envío y la de recepción salen UNA vez, con la hora de Bogotá (V-31f: antes «13/11/2026 (13/11/2026 …)»)', () => {
    const acta = textosDe(generarActa(actaDeEjemplo(), { salida: 'ninguna' }));
    expect(acta).toContain('FECHA DE RECEPCIÓN | 13/11/2026 9:00');           // recibido_en 14:00Z = 9:00 a. m. en Bogotá
    expect(acta).not.toContain('(13/11/2026');
    const comprobante = textosDe(generarComprobante(comprobanteDeEjemplo(), { salida: 'ninguna' }));
    expect(comprobante).toContain('FECHA DEL ENVÍO | 12/11/2026 10:00');      // enviado_en 15:00Z
    expect(comprobante).not.toContain('(12/11/2026');
    expect(fechaConHora('2026-11-13', null)).toBe('13/11/2026');
    expect(fechaConHora(null, null)).toBe('');
    // Día del documento distinto del día del registro (no debería pasar): se dejan los dos.
    expect(fechaConHora('2026-11-12', '2026-11-13T14:00:00Z')).toMatch(/^12\/11\/2026 {2}\(registrado el 13\/11\/2026 9:00/);
    // 03:00Z del 13 es aún el 12 en Bogotá: es el mismo día, va una sola vez.
    expect(fechaConHora('2026-11-12', '2026-11-13T03:00:00Z')).toMatch(/^12\/11\/2026 10:00/);
  });
});
