import {
  arlAlContratar, exencionArl, htmlArlAlContratar, htmlArlTrasCambioIngreso, llaveAvisoArl, textoExencionArl,
} from './arl-fecha-ingreso.util';

/** Proceso como llega en `by-document?full=1`. */
function proc(arl: any, bloqueo: any = { aplica: true, excepcional: false, desde: '2026-10-21', salto: null }) {
  return { id: 7, arl, arl_bloqueo: bloqueo };
}

describe('arl-fecha-ingreso.util', () => {

  describe('exencionArl', () => {
    it('la regla aplica y nadie la saltó', () => {
      expect(exencionArl(proc(null))).toBe('ninguna');
    });
    it('contratación excepcional (ms-hr la manda con aplica=false)', () => {
      expect(exencionArl(proc(null, { aplica: false, excepcional: true, salto: null }))).toBe('excepcional');
    });
    it('proceso anterior al corte', () => {
      expect(exencionArl(proc(null, { aplica: false, excepcional: false, salto: null }))).toBe('anterior');
    });
    it('salto de un ADMIN', () => {
      expect(exencionArl(proc(null, { aplica: true, excepcional: false, salto: { por: 'ANA', motivo: 'xx' } })))
        .toBe('salto');
    });
    it('sin arl_bloqueo no se sabe: decide ms-hr', () => {
      expect(exencionArl({ id: 1 })).toBeNull();
      expect(exencionArl(null)).toBeNull();
      expect(exencionArl({ arl_bloqueo: {} })).toBeNull();
    });
  });

  describe('arlAlContratar', () => {
    const ARL = { fecha_inicio_afiliacion: '2026-11-10', arl_nombre: 'SURA', documento_id: 5 };

    it('misma fecha en formatos distintos coincide (ISO, con hora, Date, DD/MM/AAAA)', () => {
      for (const ingreso of ['2026-11-10', '2026-11-10T00:00:00.000Z', new Date(2026, 10, 10), '10/11/2026']) {
        const a = arlAlContratar(proc(ARL), ingreso);
        expect(a.estado).withContext(String(ingreso)).toBe('coincide');
        expect(a.bloquea).toBeFalse();
        expect(a.ingreso).toBe('10/11/2026');
        expect(a.inicioArl).toBe('10/11/2026');
      }
    });

    it('fechas distintas en un proceso con la regla: bloquea (ms-hr daría 409)', () => {
      const a = arlAlContratar(proc(ARL), '2026-11-12');
      expect(a.estado).toBe('no_coincide');
      expect(a.bloquea).toBeTrue();
      expect(a.ingreso).toBe('12/11/2026');
      expect(a.inicioArl).toBe('10/11/2026');
    });

    it('fechas distintas pero exento: avisa sin bloquear', () => {
      for (const b of [
        { aplica: false, excepcional: true, salto: null },
        { aplica: false, excepcional: false, salto: null },
        { aplica: true, excepcional: false, salto: { por: 'ANA' } },
      ]) {
        const a = arlAlContratar(proc(ARL, b), '2026-11-12');
        expect(a.estado).toBe('no_coincide');
        expect(a.bloquea).withContext(JSON.stringify(b)).toBeFalse();
      }
    });

    it('fechas distintas sin saber si aplica: no bloquea aquí (decide ms-hr)', () => {
      const a = arlAlContratar({ arl: ARL }, '2026-11-12');
      expect(a.estado).toBe('no_coincide');
      expect(a.bloquea).toBeFalse();
    });

    it('sin ARL, sin su fecha de inicio o sin certificado, no bloquea aquí', () => {
      for (const arl of [null, undefined, { arl_nombre: 'SURA', fecha_inicio_afiliacion: null, documento_id: 5 },
        // Certificado quitado: la fecha que quedó en la fila no se compara.
        { arl_nombre: 'SURA', fecha_inicio_afiliacion: '2026-11-10', documento_id: null }]) {
        const a = arlAlContratar(proc(arl), '2026-11-12');
        expect(a.estado).toBe('sin_arl');
        expect(a.bloquea).toBeFalse();
        expect(a.inicioArl).toBe('—');
      }
    });

    it('sin fecha de ingreso no compara', () => {
      const a = arlAlContratar(proc(ARL), '');
      expect(a.estado).toBe('sin_ingreso');
      expect(a.bloquea).toBeFalse();
    });
  });

  describe('htmlArlAlContratar', () => {
    const ARL = { fecha_inicio_afiliacion: '2026-11-10', documento_id: 5 };

    it('pone las dos fechas lado a lado', () => {
      const p = proc(ARL);
      const html = htmlArlAlContratar(arlAlContratar(p, '2026-11-10'), p);
      expect(html).toContain('Fecha de ingreso');
      expect(html).toContain('ARL inicia');
      expect(html.match(/10\/11\/2026/g)?.length).toBe(2);
      expect(html).not.toContain('no coincide');
    });

    it('distintas: bloque rojo con el texto pedido y dónde corregir', () => {
      const p = proc(ARL);
      const html = htmlArlAlContratar(arlAlContratar(p, '2026-11-12'), p);
      expect(html).toContain('La ARL no coincide con la fecha de ingreso');
      expect(html).toContain('No se puede contratar así');
      expect(html).toContain('Selección → ARL');
      expect(html).toContain('var(--danger-bg');
    });

    it('distintas y exenta: dice por qué deja seguir', () => {
      const p = proc(ARL, { aplica: false, excepcional: true, salto: null });
      const html = htmlArlAlContratar(arlAlContratar(p, '2026-11-12'), p);
      expect(html).toContain('La ARL no coincide con la fecha de ingreso');
      expect(html).toContain('contratación excepcional');
      expect(html).not.toContain('No se puede contratar así');
    });

    it('sin ARL: aviso ámbar, sin inventar un bloqueo', () => {
      const p = proc(null, { aplica: false, excepcional: false, desde: '2026-10-21', salto: null });
      const html = htmlArlAlContratar(arlAlContratar(p, '2026-11-12'), p);
      expect(html).toContain('No hay certificado de la ARL');
      expect(html).toContain('var(--warn-bg');
      expect(html).toContain('anterior al 21/10/2026');
      expect(html).not.toContain('No se puede contratar así');
    });

    it('sin certificado en un proceso con la regla: dice que se puede contratar', () => {
      const p = proc(null);
      const a = arlAlContratar(p, '2026-11-12');
      expect(a.bloquea).toBeFalse();
      const html = htmlArlAlContratar(a, p);
      expect(html).toContain('Se puede contratar sin el certificado');
      expect(html).not.toContain('no deja contratar');
    });

    it('el nombre de quien saltó se escapa', () => {
      const p = proc(ARL, { aplica: true, salto: { por: '<img src=x onerror=alert(1)>' } });
      const html = htmlArlAlContratar(arlAlContratar(p, '2026-11-12'), p);
      expect(html).not.toContain('<img');
      expect(html).toContain('&lt;img');
    });
  });

  describe('textoExencionArl', () => {
    it('anterior sin fecha de corte no revienta', () => {
      expect(textoExencionArl('anterior', { arl_bloqueo: { aplica: false } })).toContain('anterior a la regla');
    });
    it('salto sin nombre', () => {
      expect(textoExencionArl('salto', { arl_bloqueo: { salto: {} } }))
        .toBe('Un administrador autorizó contratar sin cumplir la ARL.');
    });
  });

  describe('llaveAvisoArl (ya contratado, corregir la fecha)', () => {
    it('coinciden o falta alguna: no se avisa', () => {
      expect(llaveAvisoArl(7, '2026-11-10', new Date(2026, 10, 10))).toBeNull();
      expect(llaveAvisoArl(7, null, '2026-11-12')).toBeNull();
      expect(llaveAvisoArl(7, '2026-11-10', null)).toBeNull();
    });
    it('la misma fecha en otro formato da la misma llave (no repite el aviso)', () => {
      const a = llaveAvisoArl(7, '2026-11-10', '2026-11-12');
      expect(a).toBe('7|2026-11-10|2026-11-12');
      expect(llaveAvisoArl(7, '2026-11-10', new Date(2026, 10, 12))).toBe(a);
      expect(llaveAvisoArl(7, '2026-11-10', '12/11/2026')).toBe(a);
    });
    it('otra fecha u otro proceso, otra llave', () => {
      expect(llaveAvisoArl(7, '2026-11-10', '2026-11-13')).not.toBe(llaveAvisoArl(7, '2026-11-10', '2026-11-12'));
      expect(llaveAvisoArl(8, '2026-11-10', '2026-11-12')).not.toBe(llaveAvisoArl(7, '2026-11-10', '2026-11-12'));
    });
  });

  it('htmlArlTrasCambioIngreso muestra las dos fechas y pide recargar la ARL', () => {
    const html = htmlArlTrasCambioIngreso(new Date(2026, 10, 12), '2026-11-10');
    expect(html).toContain('Fecha de ingreso');
    expect(html).toContain('ARL inicia');
    expect(html).toContain('12/11/2026');
    expect(html).toContain('10/11/2026');
    expect(html).toContain('Vuelve a cargar en <b>Selección → ARL</b>');
  });
});
