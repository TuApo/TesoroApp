import jsQR from 'jsqr';

import {
  DatosLibranza, HOJA_CARTA, LibranzaIncompleta, asuntoDeLibranza, conceptoDeLibranza, faltantesDeLibranza, generarLibranza,
  montoEnLetras, qrDelCodigo, responsableVisible, rutaDelLogo, textoLegal,
} from './libranza-pdf';

/** Lee de vuelta un QR (imagen PNG en data URL) como lo haría un lector, con la zona blanca alrededor que da el papel. */
async function leerQr(dataUrl: string): Promise<string | null> {
  const imagen = new Image();
  await new Promise((ok, mal) => { imagen.onload = ok; imagen.onerror = mal; imagen.src = dataUrl; });
  const margen = 40;
  const lienzo = document.createElement('canvas');
  lienzo.width = imagen.width + 2 * margen;
  lienzo.height = imagen.height + 2 * margen;
  const ctx = lienzo.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, lienzo.width, lienzo.height);
  ctx.drawImage(imagen, margen, margen);
  const pixeles = ctx.getImageData(0, 0, lienzo.width, lienzo.height);
  return jsQR(pixeles.data, lienzo.width, lienzo.height)?.data ?? null;
}

function datos(cambios: Partial<DatosLibranza> = {}): DatosLibranza {
  return {
    codigo: 'MER-261111-0007',
    fecha_solicitud: '2026-11-11T15:30:00Z',
    tipo_operacion: 'MERCADO',
    asunto: 'Crédito mercado',
    empresa: { clave: 'APOYO', razon_social: 'Apoyo Laboral TS SAS', nit: '900814587' },
    persona: { nombre: 'ANA MARIA PEREZ GOMEZ', numero_documento: '1099999001', fecha_ingreso: '2026-03-02', centro_costo: 'FLORES LA ESPERANZA' },
    monto: 150000,
    monto_letras: 'CIENTO CINCUENTA MIL PESOS',
    cuotas: 3,
    forma_pago: null,
    autorizado_por: 'Laura Gómez',
    sede: 'SOACHA',
    observacion: 'Bicicleta',
    ...cambios,
  };
}

/** Todo lo escrito en una mitad, en una sola cadena. */
function textoDe(textos: { texto: string; mitad: number }[], mitad: number): string {
  return textos.filter(t => t.mitad === mitad).map(t => t.texto).join(' ');
}

describe('Libranza en media hoja (libranza-pdf)', () => {

  it('sale en hoja carta, una sola página, con original y copia en la misma hoja', async () => {
    const r = await generarLibranza(datos(), { salida: 'ninguna', logo: null });
    const pagina = r.doc.internal.pageSize;
    expect(pagina.getWidth()).toBeCloseTo(HOJA_CARTA.ancho, 1);
    expect(pagina.getHeight()).toBeCloseTo(HOJA_CARTA.alto, 1);
    expect(r.doc.getNumberOfPages()).toBe(1);
    expect(r.mitades).toBe(2);
    expect(textoDe(r.textos, 0)).toContain('ORIGINAL');
    expect(textoDe(r.textos, 1)).toContain('COPIA');
  });

  it('cada mitad lleva todos los datos clave', async () => {
    const r = await generarLibranza(datos(), { salida: 'ninguna', logo: null });
    for (const mitad of [0, 1]) {
      const texto = textoDe(r.textos, mitad);
      expect(texto).toContain('AUTORIZACIÓN DE LIBRANZA');
      expect(texto).toContain('APOYO LABORAL TS SAS');
      expect(texto).toContain('NIT 900814587');
      expect(texto).toContain('MER-261111-0007');
      expect(texto).toContain('11/11/2026');                 // fecha de solicitud (día de Bogotá)
      expect(texto).toContain('Crédito mercado');            // asunto según el concepto
      expect(texto).not.toContain('Crédito (préstamo)');     // ya no es el asunto fijo
      expect(texto).toContain('02/03/2026');                 // fecha de ingreso
      expect(texto).toContain('FLORES LA ESPERANZA');        // centro de costo
      expect(texto).toContain('FIRMA DE AUTORIZACIÓN');
      expect(texto).toContain('HUELLA ÍNDICE');
      expect(texto).toContain('Laura Gómez');                // quién autoriza
      expect(texto).toContain('Bicicleta');                  // observación
      expect(texto).toContain('C.C. 1099999001');
    }
  });

  it('conserva el texto legal de descuento irrevocable, con monto en cifra y letras y cuotas variables', () => {
    const legal = textoLegal(datos());
    expect(legal).toContain('Yo, ANA MARIA PEREZ GOMEZ, mayor de edad, identificado con la cédula de ciudadanía No. 1099999001');
    expect(legal).toContain('autorizo expresa e irrevocablemente para que del sueldo, salario, prestaciones sociales');
    expect(legal).toContain('$150.000 (CIENTO CINCUENTA MIL PESOS)');
    expect(legal).toContain('por concepto de Mercado, en 3 cuotas quincenales del crédito del que soy deudor');
    expect(legal).not.toContain('cuota(s)');
    expect(legal).toContain('ante APOYO LABORAL TS SAS');
    expect(legal).toContain('aún en el evento de encontrarme disfrutando de mis licencias o incapacidades.');
  });

  it('con «una» sale solo la mitad de arriba, en la misma hoja carta', async () => {
    const r = await generarLibranza(datos(), { salida: 'ninguna', logo: null, copias: 'una' });
    expect(r.mitades).toBe(1);
    expect(r.textos.every(t => t.mitad === 0)).toBeTrue();
    expect(r.doc.internal.pageSize.getHeight()).toBeCloseTo(HOJA_CARTA.alto, 1);
    expect(r.textos.every(t => t.y < HOJA_CARTA.altoMitad)).toBeTrue();
  });

  it('nada se sale de su mitad ni de los márgenes, ni con nombres y observaciones muy largos', async () => {
    const largo = datos({
      persona: {
        nombre: 'MARIA DE LOS ANGELES FERNANDA GUADALUPE RODRIGUEZ DE LA CONCEPCION VILLAMIZAR SANTOS DEL CASTILLO Y MONTENEGRO',
        numero_documento: '1099999001', fecha_ingreso: '2026-03-02',
        centro_costo: 'FLORES Y PLANTAS ORNAMENTALES DE LA SABANA DE BOGOTA SAS - SEDE PRINCIPAL EL ROSAL CUNDINAMARCA',
      },
      monto: 987654321,
      monto_letras: null,
      observacion: 'Televisor de 55 pulgadas y nevera de dos puertas para la casa nueva, más un juego de comedor de seis puestos, '
        + 'una estufa de cuatro quemadores, un colchón doble y los útiles escolares de los tres hijos para todo el año entrante; '
        + 'la persona pidió además que quedara anotado que el televisor es para el cumpleaños de la mamá.',
      autorizado_por: 'Coordinadora de Tesorería y Bienestar Laboral de la Regional Sabana Occidente',
      sede: 'FACATATIVA_CENTRO_ADMINISTRATIVO',
    });
    const r = await generarLibranza(largo, { salida: 'ninguna', logo: null });
    expect(r.doc.getNumberOfPages()).toBe(1);
    for (const t of r.textos) {
      const inicio = t.mitad * HOJA_CARTA.altoMitad;
      expect(t.y).withContext(`«${t.texto}» empieza antes de su mitad`).toBeGreaterThan(inicio + 5);
      expect(t.y).withContext(`«${t.texto}» se sale de su mitad`).toBeLessThan(inicio + HOJA_CARTA.altoMitad - 2);
      expect(t.x).withContext(`«${t.texto}» se sale por la izquierda`).toBeGreaterThanOrEqual(12);
      expect(t.x).withContext(`«${t.texto}» se sale por la derecha`).toBeLessThanOrEqual(HOJA_CARTA.ancho - 12);
    }
    // La firma (lo último de cada mitad) queda por encima del pie.
    const responsable = r.textos.filter(t => t.texto.startsWith('Responsable administrativo'));
    expect(responsable.length).toBe(2);
    expect(responsable[0].y).toBeLessThan(HOJA_CARTA.altoMitad - 6);
    // El nombre completo va en el cuerpo legal aunque en la firma se achique o recorte.
    expect(textoLegal(largo)).toContain('VILLAMIZAR SANTOS DEL CASTILLO Y MONTENEGRO');
  });

  it('un centro de costo largo se lee ENTERO en dos renglones (no se recorta con «…») y sin salirse de su celda', async () => {
    const cc = 'AGROINDUSTRIAL FLORES DEL CAMPO ZIPAQUIRA';
    const r = await generarLibranza(datos({ persona: { ...datos().persona, centro_costo: cc } }), { salida: 'ninguna', logo: null });
    for (const mitad of [0, 1]) {
      const textos = r.textos.filter(t => t.mitad === mitad);
      const i = textos.findIndex(t => t.texto === 'CENTRO DE COSTO');
      const renglones = textos.slice(i + 1, i + 3).map(t => t.texto);
      expect(renglones.join(' ')).toBe(cc);
      expect(renglones.join(' ')).not.toContain('…');
      const x = textos[i].x;
      expect(textos.slice(i + 1, i + 3).every(t => t.x === x)).toBeTrue();
    }
    // Uno corto sigue en un solo renglón.
    const corto = await generarLibranza(datos(), { salida: 'ninguna', logo: null });
    const t0 = corto.textos.filter(t => t.mitad === 0);
    expect(t0[t0.findIndex(t => t.texto === 'CENTRO DE COSTO') + 1].texto).toBe('FLORES LA ESPERANZA');
  });

  it('mercado no tiene forma de pago: dice «No aplica»; calamidad dice la suya', async () => {
    const mercado = await generarLibranza(datos({ forma_pago: null }), { salida: 'ninguna', logo: null });
    expect(textoDe(mercado.textos, 0)).toContain('No aplica');
    const cal = await generarLibranza(datos({ tipo_operacion: 'CALAMIDAD', forma_pago: 'EFECTIVO' }), { salida: 'ninguna', logo: null });
    expect(textoDe(cal.textos, 0)).toContain('Efectivo / caja menor');
  });

  it('el asunto y el concepto cambian con el tipo de operación', async () => {
    expect(asuntoDeLibranza('MERCADO')).toBe('Crédito mercado');
    expect(asuntoDeLibranza('CALAMIDAD')).toBe('Préstamo por calamidad');
    expect(asuntoDeLibranza('PROGRAMADO')).toBe('Préstamo programado');
    expect(asuntoDeLibranza('FERIA')).toBe('Bono feria');
    expect(asuntoDeLibranza('MERCADO', 'Asunto del servidor')).toBe('Asunto del servidor');
    expect(conceptoDeLibranza('CALAMIDAD')).toBe('Préstamo por calamidad');

    const r = await generarLibranza(
      datos({ tipo_operacion: 'CALAMIDAD', asunto: null, codigo: 'CAL-261111-0002', forma_pago: 'TRANSFERENCIA' }),
      { salida: 'ninguna', logo: null, copias: 'una' });
    const texto = textoDe(r.textos, 0);
    expect(texto).toContain('Préstamo por calamidad');
    expect(texto).toContain('Transferencia');
    expect(textoLegal(datos({ tipo_operacion: 'CALAMIDAD' }))).toContain('por concepto de Préstamo por calamidad, en 3 cuotas quincenales');
  });

  it('si el servidor no manda las letras, salen del mismo número que la cifra', () => {
    expect(montoEnLetras(150000)).toBe('CIENTO CINCUENTA MIL PESOS');
    expect(montoEnLetras(50000)).toBe('CINCUENTA MIL PESOS');
    expect(montoEnLetras(100000)).toBe('CIEN MIL PESOS');
    expect(montoEnLetras(1000)).toBe('MIL PESOS');
    expect(montoEnLetras(21000)).toBe('VEINTIUN MIL PESOS');
    expect(montoEnLetras(1000000)).toBe('UN MILLON DE PESOS');
    expect(montoEnLetras(1250000)).toBe('UN MILLON DOSCIENTOS CINCUENTA MIL PESOS');
    expect(montoEnLetras(2000000)).toBe('DOS MILLONES DE PESOS');
    expect(montoEnLetras(800000)).toBe('OCHOCIENTOS MIL PESOS');
    expect(montoEnLetras(375500)).toBe('TRESCIENTOS SETENTA Y CINCO MIL QUINIENTOS PESOS');
    expect(montoEnLetras(1)).toBe('UN PESO');
    expect(montoEnLetras(0)).toBe('CERO PESOS');
    expect(textoLegal(datos({ monto: 240000, monto_letras: null }))).toContain('$240.000 (DOSCIENTOS CUARENTA MIL PESOS)');
  });

  it('si la fecha de ingreso no se pudo interpretar usa el texto guardado, y respeta las letras del servidor', async () => {
    const r = await generarLibranza(
      datos({
        id: 10000700, estado: 'PENDIENTE', autorizado_en: '2026-11-11T15:30:00Z', fecha_solicitud: '2026-11-11',
        persona: { nombre: 'ANA PEREZ', numero_documento: '1099999001', fecha_ingreso: null, ingreso_texto: '2/03/2026', centro_costo: 'FINCA UNO' },
        monto: 100000, monto_letras: 'CIEN MIL PESOS M/CTE',
      }),
      { salida: 'ninguna', logo: null, copias: 'una' });
    const texto = textoDe(r.textos, 0);
    expect(texto).toContain('2/03/2026');
    expect(texto).toContain('11/11/2026');
    expect(textoLegal(datos({ monto: 100000, monto_letras: 'CIEN MIL PESOS M/CTE' }))).toContain('$100.000 (CIEN MIL PESOS M/CTE)');
  });

  it('elige el logo por empresa y arma un nombre de archivo limpio', async () => {
    expect(rutaDelLogo('APOYO')).toBe('logos/Logo_AL.png');
    expect(rutaDelLogo('ALIANZA')).toBe('logos/Logo_TA.png');
    expect(rutaDelLogo('COMERCIALIZADORA')).toBe('logos/Logo_TA.png');
    const r = await generarLibranza(datos(), { salida: 'ninguna', logo: null });
    expect(r.nombreArchivo).toBe('Libranza_ANA_MARIA_PEREZ_GOMEZ_MER-261111-0007.pdf');
  });

  it('el PDF generado es un PDF de verdad y contiene el código (sin comprimir se puede leer)', async () => {
    const r = await generarLibranza(datos(), { salida: 'ninguna', logo: null, comprimir: false });
    const crudo = r.doc.output();
    expect(crudo.startsWith('%PDF-')).toBeTrue();
    expect(crudo).toContain('MER-261111-0007');
    // Hoja carta en puntos: 612 × 792.
    expect(crudo).toMatch(/\/MediaBox \[0 0 612\.?0* 792\.?0*\]/);
  });

  it('no se imprime una libranza incompleta: ni «$0», ni sin cuotas, ni sin nombre, ni sin empresa', async () => {
    expect(faltantesDeLibranza(datos())).toEqual([]);
    expect(faltantesDeLibranza(datos({ monto: 0 }))).toEqual(['el valor']);
    expect(faltantesDeLibranza(datos({ cuotas: undefined as unknown as number }))).toEqual(['las cuotas']);
    expect(faltantesDeLibranza(datos({ empresa: { clave: '', razon_social: '', nit: '' } }))).toEqual(['la empresa']);
    expect(faltantesDeLibranza(datos({ persona: { nombre: ' ', numero_documento: '', fecha_ingreso: null, centro_costo: null } })))
      .toEqual(['el nombre', 'la cédula']);
    expect(faltantesDeLibranza(null)).toEqual(['los datos de la autorización']);

    await expectAsync(generarLibranza(datos({ monto: 0, cuotas: 0 }), { salida: 'ninguna', logo: null }))
      .toBeRejectedWithError(LibranzaIncompleta, /falta el valor, las cuotas/);
  });

  it('una empresa sin dirección conocida no hereda la de otra', async () => {
    const r = await generarLibranza(
      datos({ empresa: { clave: 'OTRA', razon_social: 'Empresa Nueva SAS', nit: '900000001' } }),
      { salida: 'ninguna', logo: null, copias: 'una' });
    const texto = textoDe(r.textos, 0);
    expect(texto).toContain('EMPRESA NUEVA SAS');
    expect(texto).not.toContain('MADRID');
    expect(texto).not.toContain('FACATATIVA');
  });

  // ── Acabado pedido por el usuario (13-nov): «que se vea más bonito y mejor que el que había» ──

  it('concuerda las cuotas: «1 cuota quincenal» / «2 cuotas quincenales», en el texto legal y en la rejilla', async () => {
    expect(textoLegal(datos({ cuotas: 1 }))).toContain('en 1 cuota quincenal del crédito');
    expect(textoLegal(datos({ cuotas: 2 }))).toContain('en 2 cuotas quincenales del crédito');
    const r = await generarLibranza(datos({ cuotas: 1 }), { salida: 'ninguna', logo: null });
    const t = textoDe(r.textos, 0);
    expect(t).toContain('1 cuota quincenal');
    expect(t).toContain('$150.000');
    expect(t).not.toContain('cuota(s)');
  });

  it('el valor en letras va destacado en su propia fila y «Cordialmente,» queda después de los datos, junto a la firma', async () => {
    const r = await generarLibranza(datos(), { salida: 'ninguna', logo: null });
    const t0 = r.textos.filter(t => t.mitad === 0);
    const y = (texto: string) => t0.find(t => t.texto.startsWith(texto))!.y;
    expect(t0.some(t => t.texto === 'CIENTO CINCUENTA MIL PESOS M/CTE')).toBeTrue();
    expect(y('VALOR AUTORIZADO')).toBeGreaterThan(y('FECHA DE INGRESO'));
    expect(y('Cordialmente,')).toBeGreaterThan(y('VALOR AUTORIZADO'));
    expect(y('FIRMA DE AUTORIZACIÓN')).toBeGreaterThan(y('Cordialmente,'));
  });

  it('la media hoja queda llena: lo último de la firma cerca del pie (sin un quinto de hoja en blanco)', async () => {
    const r = await generarLibranza(datos({ observacion: null }), { salida: 'ninguna', logo: null });
    const t0 = r.textos.filter(t => t.mitad === 0);
    const responsable = t0.find(t => t.texto.startsWith('Responsable administrativo'))!;
    const pie = t0.find(t => t.texto === 'ORIGINAL · Para la empresa')!;
    expect(pie.y - responsable.y).toBeLessThan(14);
    expect(pie.y - responsable.y).toBeGreaterThan(3);
  });

  it('responsable: solo el nombre si el servidor lo da; si no, el usuario sin el dominio del correo', () => {
    expect(responsableVisible(datos({ autorizado_por: 'laura.gomez@tuapo.co', autorizado_por_nombre: 'Laura Gómez', sede: 'SOACHA' })))
      .toBe('Laura Gómez  ·  Oficina SOACHA');
    expect(responsableVisible(datos({ autorizado_por: 'laura.gomez@tuapo.co', autorizado_por_nombre: null, sede: null })))
      .toBe('laura.gomez');
    expect(responsableVisible(datos({ autorizado_por: 'laura.gomez', autorizado_por_nombre: '  ', sede: null }))).toBe('laura.gomez');
  });

  it('transferencia con datos del servidor: «Transferencia · banco cuenta»', async () => {
    const r = await generarLibranza(datos({
      tipo_operacion: 'CALAMIDAD', forma_pago: 'TRANSFERENCIA',
      datos_pago: { banco: 'Bancolombia', numero_cuenta: '••••4521', celular: null, resumen: 'Bancolombia ••••4521', completo: false },
    }), { salida: 'ninguna', logo: null });
    expect(textoDe(r.textos, 0)).toContain('Transferencia · Bancolombia ••••4521');

    // Del escritorio solo llega el resumen enmascarado.
    const escritorio = await generarLibranza(datos({
      tipo_operacion: 'CALAMIDAD', forma_pago: 'TRANSFERENCIA',
      datos_pago: { banco: null, numero_cuenta: null, celular: null, resumen: '••••6789', completo: false },
    }), { salida: 'ninguna', logo: null });
    expect(textoDe(escritorio.textos, 0)).toContain('Transferencia · ••••6789');
  });

  it('banda en color de ORIGINAL y COPIA, fila de cierre con fecha de firma, y valor por cuota solo si lo da el servidor', async () => {
    const r = await generarLibranza(datos({ cuotas: 2, monto: 150000 }), { salida: 'ninguna', logo: null });
    expect(textoDe(r.textos, 0)).toContain('ORIGINAL  ·  PARA LA EMPRESA');
    expect(textoDe(r.textos, 1)).toContain('COPIA  ·  PARA EL TRABAJADOR');
    expect(textoDe(r.textos, 0)).toContain('FECHA DE FIRMA');
    expect(textoDe(r.textos, 0)).toContain('En 2 cuotas quincenales, descontadas por nómina');
    expect(textoDe(r.textos, 0)).not.toContain('quincenales de $');         // sin `valor_cuota` aquí no se divide nada
    const conCuota = await generarLibranza(datos({ cuotas: 2, monto: 150000, valor_cuota: 75000 }), { salida: 'ninguna', logo: null });
    expect(textoDe(conCuota.textos, 0)).toContain('En 2 cuotas quincenales de $75.000');
    const unaCuota = await generarLibranza(datos({ cuotas: 1 }), { salida: 'ninguna', logo: null });
    expect(textoDe(unaCuota.textos, 0)).toContain('En 1 cuota quincenal, descontada por nómina');
  });

  it('«M/CTE» una sola vez: si las letras del servidor ya lo traen, no se repite', async () => {
    const r = await generarLibranza(datos({ monto: 100000, monto_letras: 'CIEN MIL PESOS M/CTE' }), { salida: 'ninguna', logo: null });
    const t = textoDe(r.textos, 0);
    expect(t).toContain('CIEN MIL PESOS M/CTE');
    expect(t).not.toContain('M/CTE M/CTE');
    const sinMcte = await generarLibranza(datos({ monto: 100000, monto_letras: 'CIEN MIL PESOS' }), { salida: 'ninguna', logo: null });
    expect(textoDe(sinMcte.textos, 0)).toContain('CIEN MIL PESOS M/CTE');
  });

  it('el texto legal no se achica por la franja y el cierre: calamidad con nombre largo y observación va a ≥ 8,2 pt', async () => {
    const r = await generarLibranza(datos({
      tipo_operacion: 'CALAMIDAD', forma_pago: 'TRANSFERENCIA', monto: 250000, cuotas: 4,
      monto_letras: 'DOSCIENTOS CINCUENTA MIL PESOS M/CTE',
      observacion: 'Calamidad doméstica: arreglo del techo después del aguacero',
      persona: { nombre: 'MARIA DE LOS ANGELES RODRIGUEZ DE LA HOZ VILLAMIZAR', numero_documento: '1099999001',
        fecha_ingreso: '2026-03-02', centro_costo: 'AGROINDUSTRIAL FLORES DEL CAMPO ZIPAQUIRA' },
      datos_pago: { banco: 'Bancolombia', numero_cuenta: '••••4521', celular: null, resumen: null, completo: false },
    }), { salida: 'ninguna', logo: null });
    const t0 = r.textos.filter(t => t.mitad === 0);
    const i = t0.findIndex(t => t.texto.startsWith('Yo, '));
    const interlineado = t0[i + 1].y - t0[i].y;               // = tamaño × 1,42 × 0,3528
    expect(interlineado / (1.42 * 0.352778)).toBeGreaterThanOrEqual(8.2);
    // Y todo sigue dentro de la mitad, por encima del pie.
    const responsable = t0.find(t => t.texto.startsWith('Responsable administrativo'))!;
    const pie = t0.find(t => t.texto === 'ORIGINAL · Para la empresa')!;
    expect(pie.y - responsable.y).toBeGreaterThan(3);
  });

  it('el QR lleva el enlace a «Validar comprobante» con el número (D4); sin QR la libranza sale igual', async () => {
    const imagen = await qrDelCodigo('MER-261111-0007');
    expect(imagen).toMatch(/^data:image\/png;base64,/);
    // Se lee de vuelta: la cámara del celular abre la pantalla de validación con ese número.
    expect(await leerQr(imagen!)).toBe('https://tesoro.tuapo.co/#/dashboard/tesoreria/autorizaciones/validar/MER-261111-0007');
    expect(await leerQr((await qrDelCodigo('MER1QOCT26-0042'))!))
      .toBe('https://tesoro.tuapo.co/#/dashboard/tesoreria/autorizaciones/validar/MER1QOCT26-0042');
    // Un número con otra forma (no debería existir) va tal cual, como en las libranzas de antes.
    expect(await leerQr((await qrDelCodigo('MER 0001'))!)).toBe('MER 0001');
    expect(await qrDelCodigo('')).toBeNull();
    const sinQr = await generarLibranza(datos(), { salida: 'ninguna', logo: null, qr: false });
    expect(sinQr.doc.getNumberOfPages()).toBe(1);
    expect(textoDe(sinQr.textos, 0)).toContain('MER-261111-0007');
  });

  // ── Reunión del 24-nov ─────────────────────────────────────────────────────────────────────────

  it('T-A3: con producto especial sale su franja (nombre, categoría sin «· prueba», precio) en las dos mitades, sin salirse', async () => {
    const r = await generarLibranza(datos({
      monto: 900000, cuotas: 10, observacion: 'Producto especial: Bicicleta rin 26, 21 cambios · autorizó gerencia',
      producto_especial: { id: 79, nombre: 'Bicicleta rin 26, 21 cambios', categoria: 'Bicicletas · prueba', valor_referencia: 899990,
        cuotas: 10, tiene_imagen: false, imagen_version: 1 },
    }), { salida: 'ninguna', logo: null });
    for (const mitad of [0, 1]) {
      const t = textoDe(r.textos, mitad);
      expect(t).toContain('PRODUCTO ESPECIAL');
      expect(t).toContain('Bicicleta rin 26, 21 cambios');
      expect(t).toContain('Bicicletas  ·  precio de referencia $899.990');
      expect(t).not.toContain('prueba');
    }
    // Nada se sale de su media hoja.
    for (const x of r.textos) {
      expect(x.y).toBeLessThan((x.mitad + 1) * HOJA_CARTA.altoMitad);
      expect(x.y).toBeGreaterThan(x.mitad * HOJA_CARTA.altoMitad);
    }
    expect(r.doc.getNumberOfPages()).toBe(1);
  });

  it('T-A3: la foto del producto entra en el PDF; sin producto no hay franja', async () => {
    const lienzo = document.createElement('canvas'); lienzo.width = 20; lienzo.height = 20;
    const ctx = lienzo.getContext('2d')!; ctx.fillStyle = '#c33'; ctx.fillRect(0, 0, 20, 20);
    const foto = lienzo.toDataURL('image/jpeg');
    const con = await generarLibranza(datos({ producto_especial: { id: 1, nombre: 'Televisor 43"', categoria: 'Tecnología' } }),
      { salida: 'ninguna', logo: null, productoImagen: foto, qr: false });
    expect(textoDe(con.textos, 0)).toContain('Televisor 43"');
    const sin = await generarLibranza(datos(), { salida: 'ninguna', logo: null, qr: false });
    expect(textoDe(sin.textos, 0)).not.toContain('PRODUCTO ESPECIAL');
    expect(con.doc.output('arraybuffer').byteLength).toBeGreaterThan(sin.doc.output('arraybuffer').byteLength);
  });

  it('T-A1: reimpresa después de entregar, la libranza lleva el código de ejecución junto al de autorización', async () => {
    const r = await generarLibranza(datos({ codigo_ejecucion: 'MER-261111-0007-EJ', estado: 'EJECUTADA' }),
      { salida: 'ninguna', logo: null });
    expect(textoDe(r.textos, 0)).toContain('MER-261111-0007  ·  ejecución MER-261111-0007-EJ');
    const sin = await generarLibranza(datos(), { salida: 'ninguna', logo: null });
    expect(textoDe(sin.textos, 0)).not.toContain('ejecución');
  });

  // ── Reunión del 27-nov (ronda 4) ───────────────────────────────────────────────────────────────

  it('R4-T5: con varios productos especiales sale una fila por producto (nombre ×cantidad, categoría, valor) sin salirse', async () => {
    const lineas = [
      { linea: 1, id: 7, nombre: 'Kit spa 20 piezas', categoria: 'Belleza · prueba', precio: 89990, precio_redondeado: 90000, cantidad: 1, valor: 90000 },
      { linea: 2, id: 8, nombre: 'Set de 5 brochas', categoria: 'Belleza', precio: 19990, precio_redondeado: 20000, cantidad: 2, valor: 40000 },
    ];
    const r = await generarLibranza(datos({
      monto: 130000, cuotas: 2,
      producto_especial: { id: 7, nombre: 'Kit spa 20 piezas ×1 · Set de 5 brochas ×2', categoria: 'Belleza', lineas },
    }), { salida: 'ninguna', logo: null });
    for (const mitad of [0, 1]) {
      const t = textoDe(r.textos, mitad);
      expect(t).toContain('PRODUCTOS ESPECIALES (2)');
      expect(t).toContain('Kit spa 20 piezas ×1  ·  Belleza  ·  $90.000');
      expect(t).toContain('Set de 5 brochas ×2  ·  Belleza  ·  $40.000');
      expect(t).not.toContain('prueba');
    }
    for (const x of r.textos) {
      expect(x.y).toBeLessThan((x.mitad + 1) * HOJA_CARTA.altoMitad);
      expect(x.y).toBeGreaterThan(x.mitad * HOJA_CARTA.altoMitad);
    }
    expect(r.doc.getNumberOfPages()).toBe(1);
  });

  it('R4-T5: con más de tres productos la última fila dice «y N más»; con una sola línea, la franja de siempre', async () => {
    const lineas = [1, 2, 3, 4, 5].map(i => ({ linea: i, nombre: `Producto ${i}`, cantidad: 1, valor: 10000 * i }));
    const muchos = await generarLibranza(datos({ producto_especial: { id: 1, nombre: 'Varios', lineas } }),
      { salida: 'ninguna', logo: null, qr: false });
    const t = textoDe(muchos.textos, 0);
    expect(t).toContain('PRODUCTOS ESPECIALES (5)');
    expect(t).toContain('Producto 2 ×1');
    expect(t).not.toContain('Producto 3 ×1');
    expect(t).toContain('y 3 productos más');
    const una = await generarLibranza(datos({ producto_especial: { id: 1, nombre: 'Televisor 43"', categoria: 'Tecnología',
      lineas: [{ nombre: 'Televisor 43"', cantidad: 1, valor: 900000 }] } }), { salida: 'ninguna', logo: null, qr: false });
    expect(textoDe(una.textos, 0)).toContain('PRODUCTO ESPECIAL');
    expect(textoDe(una.textos, 0)).not.toContain('PRODUCTOS ESPECIALES');
  });

  it('R4-T7/T8: la firma de contratación se rotula y «Recibió: …» sale en la reimpresión', async () => {
    const lienzo = document.createElement('canvas'); lienzo.width = 120; lienzo.height = 40;
    const ctx = lienzo.getContext('2d')!; ctx.fillStyle = '#123'; ctx.fillRect(10, 15, 100, 6);
    const r = await generarLibranza(datos({ codigo_ejecucion: 'CAHVHI6YCY', estado: 'EJECUTADA' }), {
      salida: 'ninguna', logo: null, qr: false,
      firma: { imagen: lienzo.toDataURL('image/png'), fecha: '2026-11-30T12:00:00Z', origen: 'CONTRATACION',
        recibio: 'Recibió: JUAN RUIZ, C.C. 52123456, con carta (escaneada)' },
    });
    const t = textoDe(r.textos, 0);
    expect(t).toContain('firma registrada en contratación');
    expect(t).toContain('Recibió: JUAN RUIZ, C.C. 52123456, con carta (escaneada)');
    // R4-T6: la ejecución de la línea es la autorización + «-EJ», nunca el código aleatorio del escritorio.
    expect(t).toContain('ejecución MER-261111-0007-EJ');
    expect(t).not.toContain('CAHVHI6YCY');
  });
});
