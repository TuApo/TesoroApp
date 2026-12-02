import { avisoFinal } from './general.util';

describe('Aspirante · General: aviso tras «Guardar» en el último paso', () => {
  const grupos = [
    { slug: 'residencia' as const, menu: 'Residencia', faltan: 3 },
    { slug: 'pareja' as const, menu: 'Estado civil', faltan: 0 },
    { slug: 'hijos' as const, menu: 'Hijos', faltan: 1 },
    { slug: 'billetera' as const, menu: 'Billetera', faltan: null },
  ];

  it('completo: dice que terminó y no lista pasos', () => {
    const a = avisoFinal(false, { faltan: 0 }, grupos);
    expect(a.tono).toBe('ok');
    expect(a.titulo).toBe('Terminó: su formulario de inscripción está completo.');
    expect(a.pasos).toEqual([]);
  });

  it('con faltantes: cuántas respuestas faltan y en qué pasos (en orden)', () => {
    const a = avisoFinal(false, { faltan: 4 }, grupos);
    expect(a.tono).toBe('falta');
    expect(a.titulo).toBe('Guardó el último paso, pero todavía faltan 4 respuestas.');
    expect(a.detalle).toBe('Faltan en estos pasos:');
    expect(a.pasos).toEqual([
      { slug: 'residencia', menu: 'Residencia', faltan: 3 },
      { slug: 'hijos', menu: 'Hijos', faltan: 1 },
    ]);
    expect(avisoFinal(false, { faltan: 1 }, []).titulo).toBe('Guardó el último paso, pero todavía falta 1 respuesta.');
    expect(avisoFinal(false, { faltan: 1 }, []).detalle).toBe('Con «Continuar» va a lo que falta.');
  });

  it('en revisión: lo dice en ámbar (no es «falta»)', () => {
    const completo = avisoFinal(true, { faltan: 0 }, grupos);
    expect(completo.tono).toBe('pendiente');
    expect(completo.detalle).toContain('revisión de la oficina');
    const conFaltantes = avisoFinal(true, { faltan: 4 }, grupos);
    expect(conFaltantes.tono).toBe('pendiente');
    expect(conFaltantes.titulo).toContain('Envió el último paso');
  });

  it('sin el avance del backend no inventa números', () => {
    const a = avisoFinal(false, null, grupos);
    expect(a.tono).toBe('info');
    expect(a.titulo).toBe('Guardó el último paso.');
    expect(a.titulo + a.detalle).not.toMatch(/\d/);
    expect(a.pasos).toEqual([]);
  });
});
