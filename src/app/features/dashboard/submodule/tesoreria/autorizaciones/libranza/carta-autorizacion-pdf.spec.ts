import { ejecucionCanonica, generarCartaAutorizacion, textoCarta } from './carta-autorizacion-pdf';

describe('Carta de autorización a un tercero (R4-T8)', () => {
  const datos = {
    trabajador: { nombre: 'MARIA PEREZ', numero_documento: '1099999001' },
    tercero: { nombre: 'JUAN RUIZ', numero_documento: '52123456' },
    bono: { tipo: 'Bono de mercado', codigo_autorizacion: 'M100045', codigo_ejecucion: 'CAHVHI6YCY', valor: 300000, cuotas: 2 },
  };

  it('lleva trabajador, tercero, cédulas, valor y el código único (autorización + «-EJ», nunca el del escritorio)', () => {
    const t = textoCarta(datos);
    expect(t).toContain('MARIA PEREZ');
    expect(t).toContain('1099999001');
    expect(t).toContain('JUAN RUIZ');
    expect(t).toContain('52123456');
    expect(t).toContain('código de autorización M100045');
    expect(t).toContain('código de ejecución M100045-EJ');
    expect(t).not.toContain('CAHVHI6YCY');
    expect(t).toContain('$300.000');
    expect(t).toContain('2 cuotas');
  });

  it('en blanco (para imprimir) deja las líneas del tercero para llenar a mano', () => {
    const t = textoCarta({ ...datos, tercero: null });
    expect(t).toContain('______');
    expect(t).toContain('M100045-EJ');
  });

  it('la ejecución canónica respeta una ya ligada y calcula la de una pendiente', () => {
    expect(ejecucionCanonica('MER-261124-0001', 'MER-261124-0001-EJ')).toBe('MER-261124-0001-EJ');
    expect(ejecucionCanonica('MER-261124-0001', null)).toBe('MER-261124-0001-EJ');
    expect(ejecucionCanonica('MER1QOCT26-0602', 'EJE1QOCT26-0602')).toBe('MER1QOCT26-0602-EJ');
  });

  it('genera un PDF', async () => {
    const pdf = generarCartaAutorizacion(datos, { comprimir: false });
    expect(pdf.type).toBe('application/pdf');
    const texto = await pdf.text();
    expect(texto.startsWith('%PDF-')).toBeTrue();
    expect(texto).toContain('CARTA DE AUTORIZACI');
  });
});
