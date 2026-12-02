import { MAX_DIAS_REGISTRO, motivoDe, motivoFechasPorRevisar } from './fechas-por-revisar';

describe('Fechas por revisar (S-8, 24-nov) · mismo criterio que ms-hr', () => {
  const hoy = new Date(2026, 10, 25);

  it('más de 180 días sin ser licencia; 180 justos no; licencias nunca', () => {
    expect(MAX_DIAS_REGISTRO).toBe(180);
    expect(motivoFechasPorRevisar('ENFERMEDAD_GENERAL', '2026-01-01', '2026-07-19', 200, hoy))
      .toBe('Dura 200 días en un solo registro (más de 180). Revisa las fechas y edita la incapacidad.');
    expect(motivoFechasPorRevisar('ENFERMEDAD_GENERAL', '2026-01-01', '2026-06-29', 180, hoy)).toBeNull();
    expect(motivoFechasPorRevisar('ACCIDENTE_TRABAJO', '2026-01-01', '2026-06-30', null, hoy)).toContain('181 días');
    expect(motivoFechasPorRevisar('LICENCIA_MATERNIDAD', '2026-01-01', '2029-01-01', 1097, hoy)).toBeNull();
  });

  it('fecha final más de un año después de hoy (Tocancipá 25-jun-2026 → 29-jun-2029): los dos motivos, igual que el servidor', () => {
    expect(motivoFechasPorRevisar('ENFERMEDAD_GENERAL', '2026-06-25', '2029-06-29', 1101, hoy)).toBe(
      'Dura 1101 días en un solo registro (más de 180) y la fecha final (29/06/2029) es más de un año después de hoy. ' +
        'Revisa las fechas y edita la incapacidad.',
    );
    expect(motivoFechasPorRevisar('ENFERMEDAD_GENERAL', '2027-11-24', '2027-11-25', 2, hoy)).toBeNull();
    expect(motivoFechasPorRevisar('ENFERMEDAD_GENERAL', '2027-11-25', '2027-11-26', 2, hoy)).toContain('26/11/2027');
  });

  it('manda la marca del servidor; sin ella se calcula aquí', () => {
    expect(motivoDe({ fechasPorRevisar: true, motivoFechas: 'Dura 400 días…' })).toBe('Dura 400 días…');
    expect(motivoDe({ fechasPorRevisar: false, dias: 900, tipoIncapacidad: 'ENFERMEDAD_GENERAL' })).toBeNull();
    expect(motivoDe({ dias: 900, tipoIncapacidad: 'ENFERMEDAD_GENERAL' })).toContain('900 días');
  });
});
