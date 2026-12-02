import { TestBed } from '@angular/core/testing';
import { Location } from '@angular/common';
import { signal } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { EMPTY, of, throwError } from 'rxjs';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { Tercero } from '../../core/fincore.models';
import { dvNit } from '../facturacion/fe-comun';
import { EditorFactura } from './editor-factura';

/** [FE-05] Validación local por campo y validación en servidor al guardar. Se prueba la lógica; el template queda fuera. */
describe('EditorFactura [FE-05]', () => {
  const NIT = '900123456';
  let c: EditorFactura;
  let api: jasmine.SpyObj<FincoreApi>;

  const clienteValido = (cambios: Partial<Tercero> = {}): Tercero => ({
    id: 't1', tipo_documento: '31', numero: NIT, dv: dvNit(NIT), nombre: 'Cliente SAS', estado: 'ACTIVO', municipio_dane: '11001', email: 'fe@cliente.co', ...cambios,
  } as unknown as Tercero);

  const linea = (parcial: Record<string, unknown> = {}) => (c as unknown as { lineaNueva(p: Record<string, unknown>): ReturnType<EditorFactura['lineas']>[number] }).lineaNueva({
    descripcion: 'Servicio', cantidad: 1, cantidadTxt: '1', precio: 100000, precioTxt: '100.000', cuenta: '413505', ...parcial,
  });

  const conCliente = () => { c.clienteId.set('t1'); c.cliente.set(clienteValido()); };
  const codigos = () => c.hallazgosLocales().map(h => h.codigo);
  const hallazgo = (codigo: string) => c.hallazgosLocales().find(h => h.codigo === codigo);

  beforeEach(() => {
    api = jasmine.createSpyObj<FincoreApi>('FincoreApi', [
      'feProductos', 'feConfig', 'feResoluciones', 'dimensiones', 'cuentas', 'parametro', 'periodos', 'feCrearDocumento', 'feActualizarDocumento', 'feValidar', 'feAsientoPrevio',
    ]);
    api.feProductos.and.returnValue(of([]));
    api.feConfig.and.returnValue(of({ modo: 'SIMULADO', ambiente: 'HABILITACION' }));
    api.feResoluciones.and.returnValue(of([]));
    api.dimensiones.and.returnValue(of({ valores: [] }) as never);
    api.cuentas.and.returnValue(of([{ codigo: '413505', movimiento: true }, { codigo: '41', movimiento: false }]) as never);
    api.parametro.and.returnValue(of({ efectivo: { valor: 19, pendiente: false } }) as never);
    api.periodos.and.returnValue(of([]));
    api.feValidar.and.returnValue(of([]));
    api.feAsientoPrevio.and.returnValue(of([]));

    TestBed.configureTestingModule({
      imports: [EditorFactura],
      providers: [
        { provide: FincoreApi, useValue: api },
        { provide: FincoreContexto, useValue: { empresaId: signal('e1'), anio: signal(new Date().getFullYear()), periodo: signal(1), periodos: signal([]), avisarCambios: jasmine.createSpy('avisarCambios') } },
        { provide: PanelLateral, useValue: jasmine.createSpyObj('PanelLateral', ['abrir']) },
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({})), queryParamMap: of(convertToParamMap({})) } },
        { provide: Router, useValue: { events: EMPTY, navigate: jasmine.createSpy('navigate'), navigateByUrl: jasmine.createSpy('navigateByUrl') } },
        { provide: Location, useValue: jasmine.createSpyObj('Location', ['replaceState', 'back']) },
      ],
    });
    TestBed.overrideComponent(EditorFactura, { set: { template: '', imports: [], styleUrls: [], styles: [] } });
    const fixture = TestBed.createComponent(EditorFactura);
    c = fixture.componentInstance;
    fixture.detectChanges();
    TestBed.flushEffects();
  });

  describe('hallazgos locales por campo', () => {
    it('sin cliente ni líneas acusa ambos a nivel de documento', () => {
      expect(codigos()).toContain('CLIENTE');
      expect(codigos()).toContain('LINEAS');
      expect(hallazgo('CLIENTE')?.nivel).toBe('ERROR');
      expect(hallazgo('CLIENTE')?.clave).toBeNull();
      expect(hallazgo('CLIENTE')?.origen).toBe('local');
    });

    it('acusa el DV del NIT y avisa si falta municipio o correo', () => {
      c.clienteId.set('t1');
      const malo = String((Number(dvNit(NIT)) + 1) % 10);
      c.cliente.set(clienteValido({ dv: malo, municipio_dane: null, email: null, email_facturacion: null } as Partial<Tercero>));
      expect(hallazgo('DV')?.nivel).toBe('ERROR');
      expect(hallazgo('DV')?.texto).toContain(`debería ser ${dvNit(NIT)}`);
      expect(hallazgo('MUNICIPIO')?.nivel).toBe('AVISO');
      expect(hallazgo('CORREO')?.nivel).toBe('AVISO');
      c.cliente.set(clienteValido({ dv: '' }));
      expect(hallazgo('DV')?.texto).toContain('no tiene dígito de verificación');
    });

    it('un cliente válido no deja hallazgos de cliente', () => {
      conCliente();
      for (const codigo of ['CLIENTE', 'DV', 'MUNICIPIO', 'CORREO']) expect(codigos()).not.toContain(codigo);
    });

    it('valida la fecha futura y el vencimiento anterior a la emisión', () => {
      c.fechaEmision.set('2099-01-01');
      expect(hallazgo('FECHA')?.texto).toContain('futura');
      c.fechaEmision.set('2026-06-10');
      c.vencimiento.set('2026-06-01');
      expect(hallazgo('VENCIMIENTO')?.nivel).toBe('ERROR');
      c.vencimiento.set('');
      expect(hallazgo('VENCIMIENTO')?.nivel).toBe('AVISO');
      c.formaPago.set('1');
      expect(codigos()).not.toContain('VENCIMIENTO');
    });

    it('señala cada error de línea con su clave y su posición', () => {
      conCliente();
      const buena = linea();
      const mala = linea({ cantidad: 0, cantidadTxt: '0', precio: -5, precioTxt: '-5' });
      c.lineas.set([buena, mala]);
      for (const codigo of ['CANTIDAD', 'PRECIO']) {
        expect(hallazgo(codigo)?.clave).toBe(mala.clave);
        expect(hallazgo(codigo)?.numero).toBe(2);
      }
      expect(c.nivelLinea(mala.clave)).toBe('ERROR');
      expect(c.nivelLinea(buena.clave)).toBeNull();
    });

    it('valida la cuenta contra el plan: inexistente, de título y faltante', () => {
      conCliente();
      c.lineas.set([linea({ cuenta: '999999' })]);
      expect(hallazgo('CUENTA')?.texto).toContain('no existe');
      c.lineas.set([linea({ cuenta: '41' })]);
      expect(hallazgo('CUENTA')?.texto).toContain('no es de movimiento');
      c.lineas.set([linea({ cuenta: ' ' })]);
      expect(hallazgo('CUENTA')?.texto).toContain('Falta la cuenta');
    });

    it('bloquea la tarifa de IVA pendiente y avisa la línea sin descripción', () => {
      conCliente();
      c.tarifas.set({ general: { valor: null, pendiente: true, norma: null }, reducido: { valor: 5, pendiente: false, norma: null } });
      c.lineas.set([linea({ descripcion: ' ', cuenta: '413505', productoId: null })]);
      expect(hallazgo('PARAMETRO_PENDIENTE')?.nivel).toBe('ERROR');
      expect(hallazgo('DESCRIPCION')?.nivel).toBe('AVISO');
    });

    it('acusa la falta de resolución solo cuando ya llegaron las resoluciones', () => {
      conCliente();
      c.resoluciones.set(null);
      expect(codigos()).not.toContain('RESOLUCION');
      c.resoluciones.set([]);
      expect(hallazgo('RESOLUCION')?.nivel).toBe('ERROR');
    });
  });

  describe('guardar dispara la validación', () => {
    beforeEach(() => {
      conCliente();
      c.lineas.set([linea()]);
    });

    it('crea el borrador y valida con el id que devuelve el servidor', async () => {
      api.feCrearDocumento.and.returnValue(of({ id: 'doc-1', total: 119000 }));
      api.feValidar.and.returnValue(of([{ nivel: 'ERROR', codigo: 'NIT_ADQ', linea: 1, mensaje: 'Línea 1: el NIT no existe' }]) as never);
      api.feAsientoPrevio.and.returnValue(of([{ cuenta: '130505', nombre: 'Clientes', descripcion: 'Factura', debito: '119000', credito: 0, cc: null, usuaria: null }]) as never);
      const clave = c.lineas()[0].clave;

      expect(await c.guardar()).toBeTrue();

      expect(api.feCrearDocumento).toHaveBeenCalledTimes(1);
      expect(api.feActualizarDocumento).not.toHaveBeenCalled();
      expect(api.feValidar).toHaveBeenCalledOnceWith('doc-1');
      expect(api.feAsientoPrevio).toHaveBeenCalledOnceWith('doc-1');
      expect(c.id()).toBe('doc-1');
      expect(c.sucio()).toBeFalse();
      expect(c.validandoServidor()).toBeFalse();
      expect(c.servidor()?.asiento[0].debito).toBe(119000);
      const [h] = c.hallazgosServidor();
      expect(h).toEqual(jasmine.objectContaining({ codigo: 'NIT_ADQ', clave, numero: 1, texto: 'el NIT no existe', origen: 'servidor' }));
      expect(c.hallazgos().some(x => x.codigo === 'NIT_ADQ')).toBeTrue();
    });

    it('un documento existente se actualiza y se vuelve a validar', async () => {
      c.id.set('doc-9');
      api.feActualizarDocumento.and.returnValue(of({ id: 'doc-9', total: 1 }));

      expect(await c.guardar()).toBeTrue();

      expect(api.feActualizarDocumento).toHaveBeenCalledTimes(1);
      expect(api.feActualizarDocumento.calls.mostRecent().args[0]).toBe('doc-9');
      expect(api.feCrearDocumento).not.toHaveBeenCalled();
      expect(api.feValidar).toHaveBeenCalledOnceWith('doc-9');
    });

    it('los hallazgos del servidor dejan de contar en cuanto hay cambios sin guardar', async () => {
      api.feCrearDocumento.and.returnValue(of({ id: 'doc-1', total: 1 }));
      api.feValidar.and.returnValue(of([{ nivel: 'ERROR', codigo: 'NIT_ADQ', linea: null, mensaje: 'Revisar' }]) as never);
      await c.guardar();
      expect(c.hallazgos().some(x => x.codigo === 'NIT_ADQ')).toBeTrue();
      c.sucio.set(true);
      expect(c.hallazgos().some(x => x.codigo === 'NIT_ADQ')).toBeFalse();
    });

    it('si la validación falla en el servidor, el guardado se conserva sin hallazgos', async () => {
      api.feCrearDocumento.and.returnValue(of({ id: 'doc-1', total: 1 }));
      api.feValidar.and.returnValue(throwError(() => new Error('500')));
      api.feAsientoPrevio.and.returnValue(throwError(() => new Error('500')));

      expect(await c.guardar()).toBeTrue();

      expect(c.servidor()).toBeNull();
      expect(c.validandoServidor()).toBeFalse();
    });

    it('sin cliente no llama al servidor', async () => {
      c.clienteId.set(null);

      expect(await c.guardar()).toBeFalse();

      expect(api.feCrearDocumento).not.toHaveBeenCalled();
      expect(api.feValidar).not.toHaveBeenCalled();
      expect(c.aviso()?.tono).toBe('error');
    });

    it('si guardar falla no se valida', async () => {
      api.feCrearDocumento.and.returnValue(throwError(() => new Error('400')));

      expect(await c.guardar()).toBeFalse();

      expect(api.feValidar).not.toHaveBeenCalled();
      expect(c.guardando()).toBeFalse();
      expect(c.aviso()?.tono).toBe('error');
    });
  });
});
