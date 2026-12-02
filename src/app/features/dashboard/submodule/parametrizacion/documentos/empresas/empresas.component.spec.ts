import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Observable, of } from 'rxjs';

import { cambiosSinGuardarGuard } from '../../compartido/cambios-sin-guardar.guard';

import {
  EmpresaDocumentos, ParametrizacionVacantesService,
} from '../../../users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { TemporalesService } from '../../../users/services/parametrizacion-vacantes/temporales.service';
import { EmpresasComponent } from './empresas.component';

describe('EmpresasComponent (documentos/empresas)', () => {
  const temporales = [{ id: 1, temporal_key: 'APOYO', nombre_display: 'Apoyo Laboral' }];
  const resumen = [
    { empresa_vacante_id: 10, empresa_usuaria_ref: 100, temporal_config_ref: 1, nombre_excel: 'Flores A',
      activo: true, documentos: 2, sin_parametrizacion: false, modo_temporal: 'OFF' },
    { empresa_vacante_id: 11, empresa_usuaria_ref: 101, temporal_config_ref: 1, nombre_excel: null,
      activo: true, documentos: 0, sin_parametrizacion: true, modo_temporal: 'OFF' },
    { empresa_vacante_id: 12, empresa_usuaria_ref: 102, temporal_config_ref: 1, nombre_excel: 'Rosas C',
      activo: true, documentos: 5, sin_parametrizacion: false, modo_temporal: 'OFF' },
  ];
  const tipo = (id: number, codigo: string) => ({
    id, codigo, nombre: codigo, naturaleza: 'CONSULTA', plantilla_codigo: null, etapa: 'INGRESO',
    vigencia_dias: null, condicion: null, observacion: null, tipo_documento_ref: null,
  });
  const detalle = (): EmpresaDocumentos => ({
    empresa_vacante_id: 10, empresa_usuaria_ref: 100, temporal_config_ref: 1, nombre_excel: 'Flores A',
    codigo_compania: 'C1', representante_legal_documento: null, correo_datos_personales: null,
    telefono_datos_personales: null, sin_parametrizacion: false,
    documentos: [
      { id: 1, tipo: tipo(1, 'B_DOC') as any, obligatorio: true, requiere_firma_empleado: false, orden_archivo: 1,
        bloque_archivo: null, version_listado: null, origen: 'EMPRESA', copias_fisicas: 1, copias_digitales: 0,
        destinos: [{ destino: 'ARCHIVO_TEMPORAL', forma: 'ORIGINAL', copias: 1, orden: 1 }] },
      { id: 2, tipo: tipo(2, 'A_DOC') as any, obligatorio: true, requiere_firma_empleado: true, orden_archivo: 2,
        bloque_archivo: 1, version_listado: 'v1', origen: 'EMPRESA', copias_fisicas: 2, copias_digitales: 1,
        destinos: [
          { destino: 'ARCHIVO_TEMPORAL', forma: 'COPIA', copias: 2, orden: 2 },
          { destino: 'ESCANER_USUARIA', forma: 'DIGITAL', copias: null, orden: null },
        ] },
    ],
    totales: { documentos: 2, copias_fisicas: 3, copias_digitales: 1, fisicas_por_destino: {}, digitales_por_destino: {} },
  });

  let svc: jasmine.SpyObj<ParametrizacionVacantesService>;
  let temporalesSvc: jasmine.SpyObj<TemporalesService>;
  let dialog: { open: jasmine.Spy };
  let snack: { open: jasmine.Spy };
  let respuestas: any[];
  let query: Record<string, string>;

  beforeEach(() => {
    svc = jasmine.createSpyObj<ParametrizacionVacantesService>('ParametrizacionVacantesService', [
      'listarEmpresas', 'resumenDocumentosEmpresas', 'modoDocumentos', 'listarTiposDocumentales', 'documentosDeEmpresa',
      'fijarDocumentosDeEmpresa', 'aplicarPerfilDocumental', 'copiarDocumentosDesde', 'listarPerfilesDocumentales',
      'actualizarDatosDocumentales',
    ]);
    svc.listarEmpresas.and.returnValue(of([{ id: 11, nombre: 'Claveles B' }] as any));
    svc.resumenDocumentosEmpresas.and.returnValue(of(resumen as any));
    svc.modoDocumentos.and.returnValue(of({ temporal_config_ref: 1, modo: 'ON', observacion: null, updated_at: null }));
    svc.listarTiposDocumentales.and.returnValue(of([
      { ...tipo(1, 'B_DOC'), activo: true }, { ...tipo(2, 'A_DOC'), activo: true },
      { ...tipo(3, 'C_DOC'), activo: true }, { ...tipo(4, 'D_DOC'), activo: false },
    ] as any));
    svc.documentosDeEmpresa.and.callFake(() => of(detalle()));
    svc.fijarDocumentosDeEmpresa.and.callFake(() => of(detalle()));
    svc.copiarDocumentosDesde.and.callFake(() => of(detalle()));
    svc.aplicarPerfilDocumental.and.callFake(() => of(detalle()));
    svc.listarPerfilesDocumentales.and.returnValue(of([
      { id: 1, codigo: 'ELITE', nombre: 'Élite', temporal_config_ref: 1, version_listado: null, descripcion: null, documentos: 9 },
    ]));
    svc.actualizarDatosDocumentales.and.callFake(() => of(detalle()));
    temporalesSvc = jasmine.createSpyObj<TemporalesService>('TemporalesService', ['listar']);
    temporalesSvc.listar.and.returnValue(of(temporales as any));
    respuestas = [];
    dialog = { open: jasmine.createSpy('open').and.callFake(() => ({ afterClosed: () => of(respuestas.shift()) })) };
    snack = { open: jasmine.createSpy('open') };
    query = {};

    TestBed.configureTestingModule({
      imports: [EmpresasComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: ActivatedRoute, useFactory: () => ({ snapshot: { queryParamMap: convertToParamMap(query) } }) },
        { provide: ParametrizacionVacantesService, useValue: svc },
        { provide: TemporalesService, useValue: temporalesSvc },
      ],
    });
    TestBed.overrideProvider(MatDialog, { useValue: dialog });
    TestBed.overrideProvider(MatSnackBar, { useValue: snack });
  });

  async function montar() {
    const fixture = TestBed.createComponent(EmpresasComponent);
    await fixture.whenStable();
    return fixture;
  }

  async function abrir10() {
    const fixture = await montar();
    const c = fixture.componentInstance;
    c.seleccionarEmpresaDocs(c.empresasDocs()[0]);
    await fixture.whenStable();
    return fixture;
  }

  it('hace las cargas iniciales de la temporal por defecto y deriva nombre y estado', async () => {
    const fixture = await montar();
    expect(temporalesSvc.listar).toHaveBeenCalledOnceWith(false);
    expect(svc.listarEmpresas).toHaveBeenCalledTimes(1);
    expect(svc.resumenDocumentosEmpresas).toHaveBeenCalledOnceWith(1);
    expect(svc.modoDocumentos).toHaveBeenCalledOnceWith(1);
    expect(svc.listarTiposDocumentales).toHaveBeenCalledTimes(1);
    expect(svc.documentosDeEmpresa).not.toHaveBeenCalled();
    const c = fixture.componentInstance;
    expect(c.empresasDocs()[1].empresaTxt).toBe('Claveles B');
    expect(c.empresasDocs()[1].estadoTxt).toBe('Sin parametrizar');
    expect(c.empresasDocsSinParametrizar().length).toBe(1);
  });

  it('pinta el marco común, sus dos pestañas y el aviso de ON', async () => {
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.pp-titulo')?.textContent?.trim()).toBe('Documentos por empresa');
    const pestanas = Array.from(el.querySelectorAll('[role="tab"]')).map(t => t.textContent?.trim());
    expect(pestanas).toEqual(['Documentos por empresa (matriz)', 'Copiar de otra empresa']);
    expect(el.textContent).toContain('Con el modo ON, su contratación da error hasta que se parametricen.');
  });

  it('con ?temporal y ?empresa abre directamente esa empresa', async () => {
    query = { temporal: '2', empresa: '10' };
    await montar();
    expect(svc.resumenDocumentosEmpresas).toHaveBeenCalledOnceWith(2);
    expect(svc.documentosDeEmpresa).toHaveBeenCalledOnceWith(10);
  });

  it('abre el detalle, pinta la matriz y calcula totales sin quedar «sucio»', async () => {
    const fixture = await abrir10();
    const c = fixture.componentInstance;
    expect(svc.documentosDeEmpresa).toHaveBeenCalledOnceWith(10);
    expect(c.docsSucio()).toBeFalse();
    expect(c.totalesDocs()).toEqual(jasmine.objectContaining({ documentos: 2, fisicas: 3, digitales: 1 }));
    expect(c.filasDocsOrdenadas().map(f => f.tipo.codigo)).toEqual(['B_DOC', 'A_DOC']);
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('table.docs-matriz tbody tr').length).toBe(2);
  });

  it('editar ensucia; deshacer a mano lo deja limpio; las validaciones bloquean el guardado', async () => {
    const fixture = await abrir10();
    const c = fixture.componentInstance;
    const fila = c.filasDocs()[0];
    c.cambiarObligatorioDoc(fila, false);
    expect(c.docsSucio()).toBeTrue();
    c.cambiarObligatorioDoc(c.filasDocs()[0], true);
    expect(c.docsSucio()).toBeFalse();

    c.cambiarNumeroDoc(c.filasDocs()[0], 'bloque_archivo', '9');
    c.alternarDestinoDoc(c.filasDocs()[0], 'ARCHIVO_TEMPORAL', false);
    c.cambiarFormaDoc(c.filasDocs()[1], 'ARCHIVO_TEMPORAL', 'DIGITAL');
    const mensajes = c.erroresDocs().map(e => e.mensaje);
    expect(mensajes).toContain('«B_DOC»: el bloque de archivo va de 1 a 5.');
    expect(mensajes).toContain('«B_DOC» no tiene destinos: marca al menos uno.');
    expect(mensajes).toContain('«A_DOC» · Archivo temporal: la forma digital solo aplica al escáner de la usuaria.');
    c.guardarDocs();
    expect(svc.fijarDocumentosDeEmpresa).not.toHaveBeenCalled();
    expect(snack.open).toHaveBeenCalled();

    c.descartarDocs();
    expect(c.docsSucio()).toBeFalse();
  });

  it('canDeactivate: sin cambios deja salir; con cambios pregunta y respeta la respuesta', async () => {
    const fixture = await abrir10();
    const c = fixture.componentInstance;
    expect(c.puedeSalir()).toBeTrue();
    expect(cambiosSinGuardarGuard(c, null as any, null as any, null as any)).toBeTrue();

    c.cambiarObligatorioDoc(c.filasDocs()[0], false);
    const abiertos = dialog.open.calls.count();
    respuestas.push(false);
    let salio: boolean | undefined;
    (c.puedeSalir() as Observable<boolean>).subscribe(v => salio = v);
    expect(dialog.open.calls.count()).toBe(abiertos + 1);
    expect(salio).toBeFalse();
    expect(c.docsSucio()).withContext('cancelar no descarta').toBeTrue();

    respuestas.push(true);
    (cambiosSinGuardarGuard(c, null as any, null as any, null as any) as Observable<boolean>).subscribe(v => salio = v);
    expect(salio).toBeTrue();
  });

  it('guardar manda el reemplazo exacto ordenado por tipo y recarga conteos', async () => {
    const fixture = await abrir10();
    const c = fixture.componentInstance;
    c.cambiarNumeroDestinoDoc(c.filasDocs()[0], 'ARCHIVO_TEMPORAL', 'copias', '3');
    c.guardarDocs();
    const [id, docs] = svc.fijarDocumentosDeEmpresa.calls.mostRecent().args;
    expect(id).toBe(10);
    expect(docs.map(d => d.tipo_documental_id)).toEqual([1, 2]);
    expect(docs[0].destinos).toEqual([{ destino: 'ARCHIVO_TEMPORAL', forma: 'ORIGINAL', copias: 3, orden: 1 }]);
    expect(docs[1].version_listado).toBe('v1');
    expect(svc.resumenDocumentosEmpresas).toHaveBeenCalledTimes(2);
    expect(svc.listarTiposDocumentales).toHaveBeenCalledTimes(2);
  });

  it('arrastrar en la vista general renumera el orden de archivo 1..N', async () => {
    const fixture = await abrir10();
    const c = fixture.componentInstance;
    c.soltarDoc({ previousIndex: 1, currentIndex: 0 } as any);
    expect(c.filasDocsOrdenadas().map(f => [f.tipo.codigo, f.orden_archivo])).toEqual([['A_DOC', 1], ['B_DOC', 2]]);
    expect(c.docsSucio()).toBeTrue();
  });

  it('en la vista de un destino solo se arrastran los que van a él', async () => {
    const fixture = await abrir10();
    const c = fixture.componentInstance;
    c.ordenDocsVista.set('ESCANER_USUARIA');
    expect(c.arrastrablesDocs()).toBe(1);
    expect(c.puedeSoltarDoc(0)).toBeTrue();
    expect(c.puedeSoltarDoc(1)).toBeFalse();
  });

  it('«Agregar documento» ofrece solo tipos activos que no tiene y agrega la fila al final', async () => {
    const fixture = await abrir10();
    const c = fixture.componentInstance;
    expect(c.tiposDocsDisponibles().map(t => t.id)).toEqual([3]);
    respuestas = [{ tipo_documental_id: 3, destinos: ['ARCHIVO_TEMPORAL', 'TRABAJADOR'], obligatorio: true }];
    c.agregarDocumento();
    const nueva = c.filasDocs().find(f => f.tipo.id === 3)!;
    expect(nueva.orden_archivo).toBe(3);
    expect(nueva.destinos.ARCHIVO_TEMPORAL).toEqual({ incluido: true, forma: 'ORIGINAL', copias: 1, orden: 3 });
    expect(nueva.destinos.TRABAJADOR.orden).toBe(1);
    expect(nueva.destinos.ESCANER_USUARIA.incluido).toBeFalse();
    expect(c.docsSucio()).toBeTrue();
  });

  it('aplicar perfil: lista los de su temporal, confirma y aplica', async () => {
    const fixture = await abrir10();
    respuestas = [{ perfil: 'ELITE' }, true];
    fixture.componentInstance.aplicarPerfilDocs();
    expect(svc.listarPerfilesDocumentales).toHaveBeenCalledOnceWith(1);
    expect(svc.aplicarPerfilDocumental).toHaveBeenCalledOnceWith(10, 'ELITE');
  });

  it('copiar desde el detalle ofrece solo empresas de la misma temporal con documentos', async () => {
    const fixture = await abrir10();
    respuestas = [{ origen: 12 }, true];
    fixture.componentInstance.copiarDocsDesde();
    const campos = dialog.open.calls.first().args[1].data.fields;
    expect(campos[0].options.map((o: any) => o.value)).toEqual([12]);
    expect(svc.copiarDocumentosDesde).toHaveBeenCalledOnceWith(10, 12);
  });

  it('pestaña «Copiar de otra empresa»: elige destino y origen y copia con confirmación', async () => {
    const fixture = await montar();
    const c = fixture.componentInstance;
    c.elegirCopiaDestino(11);
    expect(c.copiaCandidatas().map(e => e.empresa_vacante_id)).toEqual([10, 12]);
    c.copiaOrigen.set(12);
    respuestas = [true];
    c.copiarEntreEmpresas();
    const html = dialog.open.calls.mostRecent().args[1].data.html as string;
    expect(html).toContain('<strong>0</strong> documento(s) actuales de <strong>Claveles B</strong>');
    expect(svc.copiarDocumentosDesde).toHaveBeenCalledOnceWith(11, 12);
  });

  it('datos para plantillas: vacío = borrar, nunca tocado = null', async () => {
    const fixture = await abrir10();
    respuestas = [{ codigo_compania: ' ', representante_legal_documento: null,
      correo_datos_personales: 'a@b.co', telefono_datos_personales: undefined }];
    fixture.componentInstance.datosPlantillasDocs();
    expect(svc.actualizarDatosDocumentales).toHaveBeenCalledOnceWith(10, {
      codigo_compania: '', representante_legal_documento: null,
      correo_datos_personales: 'a@b.co', telefono_datos_personales: null,
    });
  });

  it('con cambios sin guardar, cambiar de empresa pide confirmación; si se cancela no cambia', async () => {
    const fixture = await abrir10();
    const c = fixture.componentInstance;
    c.quitarDocumento(c.filasDocs()[0]);
    respuestas = [false];
    c.seleccionarEmpresaDocs(c.empresasDocs()[2]);
    expect(dialog.open.calls.mostRecent().args[1].data.titulo).toBe('Hay cambios sin guardar');
    expect(c.empresaDocsSel()).toBe(10);
    expect(svc.documentosDeEmpresa).toHaveBeenCalledTimes(1);
  });
});
