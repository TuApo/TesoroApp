import { of, throwError } from 'rxjs';
import Swal from 'sweetalert2';

import {
  ExamenIdentidadApi, VeredictoIdentidad, chequearIdentidadExamenes, fraseRevision, hallazgoIdentidad,
  htmlChequeoIdentidad, htmlHallazgo, justificacionRevision, nivelIdentidad, validarRevision,
} from './examen-identidad';

const veredicto = (v: Partial<VeredictoIdentidad>): VeredictoIdentidad => ({
  resultado: 'COINCIDE', metodo: 'TEXTO', por_cedula: true,
  cedula_leida: null, nombre_leido: null, detalle: null, ...v,
});
const pdf = (nombre = 'examen.pdf') => new File([new Uint8Array([37, 80, 68, 70])], nombre, { type: 'application/pdf' });

describe('examen-identidad (chequeo al cargar el examen)', () => {
  describe('hallazgoIdentidad', () => {
    it('clasifica cada veredicto', () => {
      expect(hallazgoIdentidad(veredicto({}))).toBe('POR_CEDULA');
      expect(hallazgoIdentidad(veredicto({ por_cedula: false }))).toBe('SOLO_NOMBRE');
      expect(hallazgoIdentidad(veredicto({ resultado: 'NO_VERIFICABLE', por_cedula: false }))).toBe('ILEGIBLE');
      expect(hallazgoIdentidad(veredicto({ resultado: 'NO_COINCIDE', por_cedula: false }))).toBe('OTRA_PERSONA');
      expect(hallazgoIdentidad(veredicto({ por_cedula: true, nombre_encontrado: false }))).toBe('NOMBRE_NO_COINCIDE');
      expect(hallazgoIdentidad(veredicto({ por_cedula: false, bloquea: true, nombre_encontrado: true }))).toBe('OTRO_NUMERO');
      expect(hallazgoIdentidad(veredicto({ resultado: 'NO_COINCIDE', por_cedula: false, bloquea: true }))).toBe('OTRA_PERSONA');
      expect(hallazgoIdentidad(null)).toBe('SIN_VERIFICADOR');
    });
  });

  describe('nivelIdentidad', () => {
    it('verde solo si TODOS coinciden por cédula', () => {
      expect(nivelIdentidad(['POR_CEDULA', 'POR_CEDULA'])).toBe('VERDE');
      expect(nivelIdentidad(['POR_CEDULA', 'SOLO_NOMBRE'])).toBe('AMBAR');
      expect(nivelIdentidad(['ILEGIBLE'])).toBe('AMBAR');
      expect(nivelIdentidad(['SIN_VERIFICADOR'])).toBe('AMBAR');
    });

    it('uno de otra persona pone todo en rojo', () => {
      expect(nivelIdentidad(['POR_CEDULA', 'OTRA_PERSONA'])).toBe('BLOQUEO');
      expect(nivelIdentidad(['SIN_VERIFICADOR', 'OTRA_PERSONA'])).toBe('BLOQUEO');
    });

    it('sin archivos no hay nada verificado: ámbar', () => {
      expect(nivelIdentidad([])).toBe('AMBAR');
    });

    it('una alerta de los datos sube el verde a ámbar, nunca a bloqueo', () => {
      const alerta = { campo: 'VIGENCIA', etiqueta: 'Vigencia', nivel: 'ALERTA', texto: 'x' } as const;
      const ok = { campo: 'TEMPORAL', etiqueta: 'Temporal', nivel: 'OK', texto: 'y' } as const;
      expect(nivelIdentidad(['POR_CEDULA'], [ok])).toBe('VERDE');
      expect(nivelIdentidad(['POR_CEDULA'], [ok, alerta])).toBe('AMBAR');
      expect(nivelIdentidad(['NOMBRE_NO_COINCIDE'], [ok])).toBe('AMBAR');
    });
  });

  it('validarRevision exige la casilla y el motivo', () => {
    expect(validarRevision(false, 'un motivo bastante largo')).toContain('casilla');
    expect(validarRevision(true, 'corto')).toContain('mínimo 10');
    expect(validarRevision(true, '   ')).toContain('mínimo 10');
    expect(validarRevision(true, 'verifiqué la cédula a ojo')).toBeNull();
  });

  it('fraseRevision nombra a la persona y su cédula', () => {
    expect(fraseRevision('Leivis Pérez', '1082490391')).toBe('Revisé el PDF: el examen es de LEIVIS PÉREZ, CC 1082490391');
    expect(fraseRevision('', '1')).toBe('Revisé el PDF: el examen es de esta persona, CC 1');
  });

  it('justificacionRevision deja lo que dijo el verificador, la casilla y el motivo', () => {
    const j = justificacionRevision(['POR_CEDULA', 'SOLO_NOMBRE', 'SOLO_NOMBRE'], 'Ana Gómez', '123', ' escaneo borroso ');
    expect(j).toBe('[Verificador: solo coincidió por el nombre] Revisé el PDF: el examen es de ANA GÓMEZ, CC 123. escaneo borroso');
  });

  describe('htmlHallazgo', () => {
    it('solo por nombre lo dice y muestra la cédula leída', () => {
      const h = htmlHallazgo('SOLO_NOMBRE', veredicto({ por_cedula: false, cedula_leida: '999', metodo: 'OCR' }), '123');
      expect(h).toContain('SOLO por el nombre');
      expect(h).toContain('CC 123');
      expect(h).toContain('Cédula leída: <b>999</b>');
      expect(h).toContain('OCR del escaneo');
    });

    it('sin verificador lo dice sin inventar datos', () => {
      const h = htmlHallazgo('SIN_VERIFICADOR', null, '123');
      expect(h).toContain('no respondió');
      expect(h).not.toContain('Método');
    });

    it('escapa lo leído del PDF', () => {
      const h = htmlHallazgo('OTRA_PERSONA', veredicto({ resultado: 'NO_COINCIDE', nombre_leido: '<script>x</script>' }), '1');
      expect(h).not.toContain('<script>');
    });
  });

  describe('htmlChequeoIdentidad', () => {
    const archivos = [{ nombre: 'Audiometría', file: pdf('audio.pdf'), v: veredicto({}) }];

    it('dice en grande de quién debe ser el examen', () => {
      const html = htmlChequeoIdentidad({ nivel: 'VERDE', archivos, cedula: '1082490391', nombre: 'Leivis Pérez' });
      expect(html).toContain('El examen debe ser de');
      expect(html).toContain('LEIVIS PÉREZ');
      expect(html).toContain('CC 1082490391');
      expect(html).toContain('audio.pdf');
    });

    it('verde no pide casilla ni motivo; ámbar sí; bloqueo no deja ni la casilla', () => {
      expect(htmlChequeoIdentidad({ nivel: 'VERDE', archivos, cedula: '1', nombre: 'A' })).not.toContain('exid-revisado');
      const html = htmlChequeoIdentidad({ nivel: 'AMBAR', archivos, cedula: '1', nombre: 'A' });
      expect(html).toContain('id="exid-revisado"');
      expect(html).toContain('id="exid-motivo"');
      expect(html).toContain('Revisé el PDF: el examen es de A, CC 1');
      const bloqueo = htmlChequeoIdentidad({ nivel: 'BLOQUEO', archivos, cedula: '1', nombre: 'A', detalleCargaHtml: 'Se subirá' });
      expect(bloqueo).not.toContain('exid-revisado');
      expect(bloqueo).not.toContain('exid-motivo');
      expect(bloqueo).not.toContain('Se subirá');
      expect(bloqueo).toContain('bajo ningún concepto');
    });

    it('pinta los datos del examen con sus alertas', () => {
      const html = htmlChequeoIdentidad({
        nivel: 'AMBAR', archivos, cedula: '1', nombre: 'A',
        campos: [{ campo: 'TEMPORAL', etiqueta: 'Temporal', nivel: 'ALERTA', texto: 'El examen dice <TU ALIANZA>' }],
      });
      expect(html).toContain('Datos del examen');
      expect(html).toContain('&lt;TU ALIANZA&gt;');
      expect(html).toContain('revisé las alertas de los datos');
    });

    it('reserva las miniaturas pedidas y agrega el detalle de la carga', () => {
      const html = htmlChequeoIdentidad({
        nivel: 'VERDE', archivos, cedula: '1', nombre: 'A', miniaturas: 1, detalleCargaHtml: 'Se subirá el PDF.',
      });
      expect(html).toContain('data-exid-mini="0"');
      expect(html).toContain('Se subirá el PDF.');
      expect(htmlChequeoIdentidad({ nivel: 'VERDE', archivos, cedula: '1', nombre: 'A' })).not.toContain('data-exid-mini');
    });
  });

  describe('chequearIdentidadExamenes (flujo)', () => {
    let fire: jasmine.Spy;
    let respuesta: any;
    const api = (v: VeredictoIdentidad | 'error') => ({
      verificar: () => (v === 'error' ? throwError(() => new Error('502')) : of(v)),
    }) as unknown as ExamenIdentidadApi;
    const dialogo = () => fire.calls.all().map((c) => c.args[0]).find((a: any) => a?.showCancelButton);
    const sinMiniatura = { miniatura: () => Promise.resolve(null) };

    beforeEach(() => {
      respuesta = { isConfirmed: true };
      fire = spyOn(Swal, 'fire').and.callFake((() => Promise.resolve(respuesta)) as any);
      spyOn(Swal, 'close');
    });

    it('coincide por cédula: un solo confirmar, sin justificación, «Cambiar archivo» por defecto', async () => {
      const r = await chequearIdentidadExamenes(api(veredicto({})), [{ nombre: 'Ingreso', file: pdf() }], '123', 'Ana', sinMiniatura);
      expect(r).toEqual(jasmine.objectContaining({ continuar: true, justificacion: null }));
      const d = dialogo();
      expect(d.icon).toBe('success');
      expect(d.focusCancel).toBeTrue();
      expect(d.cancelButtonText).toBe('Cambiar archivo');
      expect(d.preConfirm).toBeUndefined();
    });

    it('cancelar («Cambiar archivo») no sube nada', async () => {
      respuesta = { isConfirmed: false, isDismissed: true };
      const r = await chequearIdentidadExamenes(api(veredicto({})), [{ nombre: 'Ingreso', file: pdf() }], '123', 'Ana', sinMiniatura);
      expect(r.continuar).toBeFalse();
    });

    it('solo por nombre: ámbar, exige casilla + motivo y lo registra', async () => {
      respuesta = { isConfirmed: true, value: 'verifiqué la cédula a ojo' };
      const r = await chequearIdentidadExamenes(
        api(veredicto({ por_cedula: false })), [{ nombre: 'Ingreso', file: pdf() }], '123', 'Ana', sinMiniatura);
      const d = dialogo();
      expect(d.icon).toBe('warning');
      expect(d.preConfirm).toEqual(jasmine.any(Function));
      expect(r.continuar).toBeTrue();
      expect(r.justificacion).toContain('solo coincidió por el nombre');
      expect(r.justificacion).toContain('verifiqué la cédula a ojo');
    });

    it('el verificador falla: ya no pasa en silencio (ámbar con revisión)', async () => {
      respuesta = { isConfirmed: true, value: 'el servicio no respondió, revisé' };
      const r = await chequearIdentidadExamenes(api('error'), [{ nombre: 'Ingreso', file: pdf() }], '123', 'Ana', sinMiniatura);
      expect(dialogo().icon).toBe('warning');
      expect(dialogo().html).toContain('no respondió');
      expect(r.justificacion).toContain('el verificador no respondió');
    });

    it('no es de la persona: bloqueo sin forma de cargarlo, aunque se confirme', async () => {
      respuesta = { isConfirmed: true, value: 'la IPS escribió mal el nombre' };
      const r = await chequearIdentidadExamenes(
        api(veredicto({ resultado: 'NO_COINCIDE', por_cedula: false, cedula_leida: '999', bloquea: true })),
        [{ nombre: 'Ingreso', file: pdf() }], '123', 'Ana', sinMiniatura);
      const d = fire.calls.all().map((c) => c.args[0]).find((a: any) => a?.icon === 'error');
      expect(d.title).toContain('NO se puede cargar');
      expect(d.showCancelButton).toBeFalsy();
      expect(d.preConfirm).toBeUndefined();
      expect(d.confirmButtonText).toBe('Cambiar archivo');
      expect(d.html).toContain('999');
      expect(d.html).not.toContain('exid-revisado');
      expect(r).toEqual(jasmine.objectContaining({ continuar: false, justificacion: null, bloqueado: true }));
    });

    it('el nombre con OTRO número también bloquea', async () => {
      const r = await chequearIdentidadExamenes(
        api(veredicto({ por_cedula: false, bloquea: true, nombre_encontrado: true, otra_cedula: '52123456' })),
        [{ nombre: 'Ingreso', file: pdf() }], '123', 'Ana', sinMiniatura);
      expect(r.continuar).toBeFalse();
      expect(r.bloqueado).toBeTrue();
    });

    it('un PDF de otra persona entre varios bloquea toda la carga', async () => {
      let n = 0;
      const mixto = { verificar: () => of(n++ === 0 ? veredicto({}) : veredicto({ resultado: 'NO_COINCIDE', por_cedula: false })) } as unknown as ExamenIdentidadApi;
      const r = await chequearIdentidadExamenes(mixto,
        [{ nombre: 'Ingreso', file: pdf() }, { nombre: 'Audio', file: pdf('b.pdf') }], '123', 'Ana', sinMiniatura);
      expect(r.continuar).toBeFalse();
    });

    it('vigencia fuera de los 14 días: ámbar con las alertas en la justificación y la fecha leída', async () => {
      respuesta = { isConfirmed: true, value: 'el ingreso se corrió una semana' };
      const r = await chequearIdentidadExamenes(
        api(veredicto({ nombre_encontrado: true, fecha_examen: '2026-10-01', fecha_origen: 'EXAMEN', temporales: ['APOYO_LABORAL'] })),
        [{ nombre: 'Ingreso', file: pdf() }], '123', 'Ana',
        { ...sinMiniatura, hoyIso: '2026-11-11', contexto: {
          temporalEsperada: { temporal: 'APOYO_LABORAL', origen: 'VACANTE' },
          ingreso: { fecha: '2026-11-20', origen: 'VACANTE' }, fechaExamenCampo: null } });
      const d = dialogo();
      expect(d.icon).toBe('warning');
      expect(d.html).toContain('ALARMA');
      expect(r.continuar).toBeTrue();
      expect(r.fechaLeida).toEqual({ fecha: '2026-10-01', origen: 'EXAMEN' });
      expect(r.justificacion).toContain('el ingreso se corrió una semana');
      expect(r.justificacion).toContain('[Alertas: Vigencia');
    });

    it('preConfirm frena sin la casilla y deja pasar con casilla + motivo', async () => {
      respuesta = { isConfirmed: true, value: 'x' };
      await chequearIdentidadExamenes(api(veredicto({ resultado: 'NO_VERIFICABLE', por_cedula: false })),
        [{ nombre: 'Ingreso', file: pdf() }], '123', 'Ana', sinMiniatura);
      const d = dialogo();
      const popup = document.createElement('div');
      popup.innerHTML = d.html;
      spyOn(Swal, 'getPopup').and.returnValue(popup);
      const validacion = spyOn(Swal, 'showValidationMessage');

      (popup.querySelector('#exid-motivo') as HTMLTextAreaElement).value = 'revisé la primera hoja';
      expect(d.preConfirm()).toBeFalse();
      expect(validacion).toHaveBeenCalledWith(jasmine.stringContaining('casilla'));

      (popup.querySelector('#exid-revisado') as HTMLInputElement).checked = true;
      expect(d.preConfirm()).toBe('revisé la primera hoja');
    });

    it('pinta la primera hoja en el diálogo al abrirse', async () => {
      const miniatura = jasmine.createSpy('miniatura').and.returnValue(Promise.resolve('data:image/jpeg;base64,AAA'));
      await chequearIdentidadExamenes(api(veredicto({})), [{ nombre: 'Ingreso', file: pdf() }], '123', 'Ana', { miniatura });
      const d = dialogo();
      const popup = document.createElement('div');
      popup.innerHTML = d.html;
      d.didOpen(popup);
      await Promise.resolve();
      await Promise.resolve();
      const img = popup.querySelector('img[data-exid-mini="0"]') as HTMLImageElement;
      expect(miniatura).toHaveBeenCalled();
      expect(img.src).toContain('data:image/jpeg');
      expect(img.style.display).toBe('block');
    });
  });
});
