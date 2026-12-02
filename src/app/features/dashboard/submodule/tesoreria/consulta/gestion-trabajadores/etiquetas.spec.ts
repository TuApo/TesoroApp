import {
  chipBloqueo, filaDesde, leerListaCedulas, leerMontoExtension, problemaDeMotivo, textoAccion, textoExtension,
} from './etiquetas';
import type { BloqueoTrabajador, Trabajador } from '../servicios/trabajadores-api';

const bloqueo = (origen: string, efectivo: boolean): BloqueoTrabajador => ({
  efectivo, origen, escritorio: null, web: null, nota: null, version: 1,
});

describe('Gestión de trabajadores: textos y reglas pequeñas', () => {
  it('nombra el bloqueo por su origen', () => {
    expect(chipBloqueo(bloqueo('ESCRITORIO', true)).texto).toBe('Bloqueado (escritorio)');
    expect(chipBloqueo(bloqueo('WEB', true)).texto).toBe('Bloqueado (web)');
    expect(chipBloqueo(bloqueo('DESBLOQUEADO_WEB', false)).texto).toBe('Desbloqueado (web)');
    expect(chipBloqueo(bloqueo('NINGUNO', false)).texto).toBe('Sin bloqueo');
    expect(chipBloqueo(null).texto).toBe('Sin bloqueo');
  });

  it('dice cada acción del historial en palabras', () => {
    expect(textoAccion('BLOQUEAR')).toBe('Bloqueó');
    expect(textoAccion('DESBLOQUEAR')).toBe('Desbloqueó');
    expect(textoAccion('EXTENSION_REGISTRAR')).toBe('Extendió el cupo');
    expect(textoAccion('EXTENSION_ANULAR')).toBe('Anuló la extensión');
    expect(textoAccion('EXTENSION_USAR')).toBe('Se usó la extensión');
    expect(textoAccion('EXTENSION_VENCER')).toBe('La extensión venció sin usarse');
  });

  it('el motivo va de 10 a 500 letras', () => {
    expect(problemaDeMotivo('corto')).toContain('mínimo 10');
    expect(problemaDeMotivo('Orden de gerencia')).toBeNull();
    expect(problemaDeMotivo('x'.repeat(501))).toContain('500');
  });

  it('la extensión va en múltiplos de 10.000, mayor que cero y hasta el máximo', () => {
    expect(leerMontoExtension('50.000', 200000)).toEqual({ monto: 50000, problema: null });
    expect(leerMontoExtension('55.000', 200000).problema).toContain('múltiplos');
    expect(leerMontoExtension('0', 200000).problema).toContain('mayor que cero');
    expect(leerMontoExtension('300.000', 200000).problema).toContain('máximo');
    expect(leerMontoExtension('', 200000).problema).toContain('Escribe');
    expect(leerMontoExtension('50.000,50', 200000).problema).toContain('centavos');
  });

  it('lee cédulas pegadas de Excel: sin repetidas, sin títulos y sin lo que no se entiende', () => {
    const l = leerListaCedulas('CEDULA\n1099999001\n1099999002\t1099999001, x123456 ; 1.099.999 PEREZ\r\n');
    expect(l.cedulas).toEqual(['1099999001', '1099999002', 'X123456']);
    expect(l.repetidas).toBe(1);
    expect(l.invalidas).toEqual(['1.099.999', 'PEREZ']);
  });

  it('la fila se rehace desde el detalle con la extensión resumida', () => {
    const anterior = {
      numero_documento: '1', nombre: 'ANA', temporal: 'TU ALIANZA', finca: null, activo: true, deuda_total: 10,
      bloqueo: bloqueo('NINGUNO', false), cupo: null, extension_vigente: null,
    } as Trabajador;
    const fila = filaDesde({
      ...anterior, bloqueo: bloqueo('WEB', true),
      extension_vigente: { id: 7, monto: 50000, vence_en: null, ordenado_por: 'Señora Heidy' },
    }, anterior);
    expect(fila.bloqueo.origen).toBe('WEB');
    expect(fila.extension_vigente).toEqual({ id: 7, monto: 50000, vence_en: null, ordenado_por: 'Señora Heidy' });
    expect(textoExtension(fila.extension_vigente)).toBe('+ $ 50.000 ext.');
  });
});
