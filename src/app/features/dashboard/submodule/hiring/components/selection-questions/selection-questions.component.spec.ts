/**
 * Pestaña "Antecedentes Judiciales" — pruebas de componente.
 *
 * Cubre las tres cosas que se rompieron de verdad en este componente:
 *
 *  1. La SUBIDA se perdía en silencio. `guardado.emit()` iba ANTES de subir los
 *     PDFs; el padre recargaba el candidato, el effect llamaba
 *     `resetUploadedFilesAsNew()` y borraba los File pendientes. La subida no
 *     encontraba nada y aun así decía "Todos los documentos se subieron
 *     correctamente".
 *  2. Los valores guardados no coincidían LETRA POR LETRA con el catálogo, y el
 *     `mat-select` los mostraba vacíos ('PROTECCIÓN ' con tilde, 'Sin Buscar'
 *     en minúsculas). Datos correctos en la base, campo en blanco en pantalla.
 *  3. El campo Barrio estaba duplicado acá y en la pestaña de Entrevista.
 */
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, flush, tick } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { of, throwError, NEVER } from 'rxjs';

import { SelectionQuestionsComponent } from './selection-questions.component';
import { GestionDocumentalService } from '../../service/gestion-documental/gestion-documental.service';
import { RegistroProcesoContratacion } from '../../service/registro-proceso-contratacion/registro-proceso-contratacion';
import { RobotsService } from '../../service/robots/robots.service';
import { UtilityServiceService } from '@/app/shared/services/utilityService/utility-service.service';
import { PipelineNavService } from '../../service/pipeline-nav/pipeline-nav.service';
import { ArchivosBackendService } from '../../service/archivos/archivos-backend.service';
import { GuardadoIncompleto } from '../../shared/auto-guardado';

/** Candidato mínimo con los antecedentes ya guardados que se quieran probar. */
function candidatoCon(antecedentes: Array<{ nombre: string; observacion: any }>) {
  return {
    numero_documento: '1082490391',
    tipo_documento: 'CC',
    entrevistas: [{ proceso: { id: 1, antecedentes } }],
  };
}

describe('SelectionQuestionsComponent', () => {
  let fixture: ComponentFixture<SelectionQuestionsComponent>;
  let comp: SelectionQuestionsComponent;
  let docsSrv: jasmine.SpyObj<GestionDocumentalService>;
  let rpc: jasmine.SpyObj<RegistroProcesoContratacion>;

  beforeEach(async () => {
    docsSrv = jasmine.createSpyObj('GestionDocumentalService',
      ['getDocuments', 'guardarDocumento', 'getDocumentosDeCandidato', 'invalidarDocumentos']);
    docsSrv.getDocuments.and.returnValue(of([]));
    docsSrv.getDocumentosDeCandidato.and.returnValue(of([]));
    docsSrv.guardarDocumento.and.returnValue(of({ id: 1 }));

    rpc = jasmine.createSpyObj('RegistroProcesoContratacion',
      ['upsertSeleccionByDocumento', 'upsertCandidatoByDocumento']);
    rpc.upsertSeleccionByDocumento.and.returnValue(
      of({ message: 'updated', proceso_id: 1, procesoSeleccion: {} as any }));
    rpc.upsertCandidatoByDocumento.and.returnValue(of({}));

    const robots = jasmine.createSpyObj('RobotsService',
      ['getResultadosAntecedentes', 'forzarConsultaFuente', 'getEstadoColaAntecedentes',
        'registrarForzado', 'fuentesForzadas', 'atenderForzado'],
      { forzadoCambio$: NEVER });
    robots.getResultadosAntecedentes.and.returnValue(of({ encontrado: false, campos: {} }));
    robots.fuentesForzadas.and.returnValue([]);

    await TestBed.configureTestingModule({
      imports: [SelectionQuestionsComponent, NoopAnimationsModule],
      providers: [
        // El rail de dos capas lo provee `RecruitmentPipelineComponent`; probando
        // el hijo suelto hay que darlo a mano.
        PipelineNavService,
        { provide: GestionDocumentalService, useValue: docsSrv },
        { provide: RegistroProcesoContratacion, useValue: rpc },
        { provide: RobotsService, useValue: robots },
        { provide: UtilityServiceService, useValue: {} },
        { provide: ArchivosBackendService, useValue: {} },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(SelectionQuestionsComponent);
    comp = fixture.componentInstance;
  });

  function abrirCandidato(cand: any) {
    fixture.componentRef.setInput('candidatoSeleccionado', cand);
    fixture.detectChanges();
  }

  // ─────────────────────────────────────────────────────────────
  describe('lectura de lo guardado', () => {

    it('llena los campos con los antecedentes del proceso', () => {
      abrirCandidato(candidatoCon([
        { nombre: 'EPS', observacion: 'SURA' },
        { nombre: 'AFP', observacion: 'PORVENIR' },
        { nombre: 'POLICIVOS', observacion: 'CUMPLE' },
      ]));

      expect(comp.antecedentes.get('eps')!.value).toBe('SURA');
      expect(comp.antecedentes.get('afp')!.value).toBe('PORVENIR');
      expect(comp.antecedentes.get('policivos')!.value).toBe('CUMPLE');
    });

    it('un AFP guardado CON TILDE se alinea con la opción sin tilde', () => {
      // 17 filas reales en producción tenían 'PROTECCIÓN ' y el select salía vacío.
      abrirCandidato(candidatoCon([{ nombre: 'AFP', observacion: 'PROTECCIÓN ' }]));

      expect(comp.antecedentes.get('afp')!.value).toBe('PROTECCION');
      expect(comp.afpList).toContain(comp.antecedentes.get('afp')!.value as any);
    });

    it('un valor guardado en minúsculas se alinea con la opción del catálogo', () => {
      abrirCandidato(candidatoCon([{ nombre: 'SISBEN', observacion: 'Cumple' }]));
      expect(comp.antecedentes.get('sisben')!.value).toBe('CUMPLE');
    });

    it('respeta la escritura mixta del catálogo (no lo pasa todo a MAYÚSCULAS)', () => {
      // 'Sin Buscar' existe así en el catálogo; convertirlo a 'SIN BUSCAR'
      // hacía que el mat-select no encontrara la opción.
      abrirCandidato(candidatoCon([{ nombre: 'AFP', observacion: 'sin buscar' }]));
      expect(comp.antecedentes.get('afp')!.value).toBe('Sin Buscar');
    });

    it('un valor que no existe en el catálogo se deja tal cual, sin inventar', () => {
      abrirCandidato(candidatoCon([{ nombre: 'AFP', observacion: 'COLFONDO' }]));
      expect(comp.antecedentes.get('afp')!.value).toBe('COLFONDO');
    });

    it('al cambiar de candidato no arrastra los valores del anterior', () => {
      abrirCandidato(candidatoCon([{ nombre: 'EPS', observacion: 'SURA' }]));
      expect(comp.antecedentes.get('eps')!.value).toBe('SURA');

      abrirCandidato({ ...candidatoCon([]), numero_documento: '999' });
      expect(comp.antecedentes.get('eps')!.value).toBe('');
    });
  });

  // ─────────────────────────────────────────────────────────────
  describe('avance publicado al rail del pipeline', () => {
    // Lo guardado y lo que trae el robot entran con `emitEvent: false`: el %
    // del rail se quedaba en 0 (o en el del candidato anterior) con las
    // tarjetas ya llenas, y solo se movía al tocar un campo a mano.

    it('cuenta los antecedentes GUARDADOS al abrir el candidato', () => {
      abrirCandidato(candidatoCon([
        { nombre: 'EPS', observacion: 'SURA' },
        { nombre: 'AFP', observacion: 'PORVENIR' },
        { nombre: 'POLICIVOS', observacion: 'CUMPLE' },
      ]));

      expect(TestBed.inject(PipelineNavService).avance('antecedentes'))
        .toEqual({ hechos: 3, total: 8 });
    });

    it('cuenta lo que PRELLENA el robot', fakeAsync(() => {
      const robots = TestBed.inject(RobotsService) as jasmine.SpyObj<RobotsService>;
      robots.getResultadosAntecedentes.and.returnValue(of({
        cedula: '1082490391', encontrado: true,
        campos: { ofac: { valor: 'CUMPLE' }, procuraduria: { valor: 'CUMPLE' } },
      } as any));

      abrirCandidato(candidatoCon([{ nombre: 'EPS', observacion: 'SURA' }]));
      tick();

      expect(TestBed.inject(PipelineNavService).avance('antecedentes'))
        .toEqual({ hechos: 3, total: 8 });
    }));

    it('una recarga de la MISMA persona no borra lo que llenó el robot', fakeAsync(() => {
      // Caso real: la tarjeta decía "Robot: NO REGISTRA SANCIONES — autocompletado"
      // con el campo vacío. La recarga re-aplicaba lo guardado (sin esos campos)
      // y la consulta al robot ya estaba sellada, así que nadie los volvía a poner.
      const robots = TestBed.inject(RobotsService) as jasmine.SpyObj<RobotsService>;
      robots.getResultadosAntecedentes.and.returnValue(of({
        cedula: '1082490391', encontrado: true,
        campos: {
          procuraduria: { valor: 'CUMPLE', crudo: 'NO REGISTRA SANCIONES' },
          policivos: { valor: 'CUMPLE', crudo: 'NO REGISTRA ANTECEDENTES' },
          eps: { valor: 'SURA', crudo: 'EPS SURAMERICANA S.A.' },
        },
      } as any));

      const guardado = candidatoCon([{ nombre: 'EPS', observacion: 'Sin Buscar' }]);
      abrirCandidato(guardado);
      tick();
      abrirCandidato({ ...guardado });   // recarga del padre: referencia nueva, misma persona
      tick();

      expect(comp.antecedentes.get('procuraduria')!.value).toBe('CUMPLE');
      expect(comp.antecedentes.get('policivos')!.value).toBe('CUMPLE');
      expect(comp.antecedentes.get('eps')!.value).toBe('SURA');
      expect(comp.vieneDelRobot(comp.fields.find(f => f.key === 'procuraduria')!)).toBeTrue();
      expect(TestBed.inject(PipelineNavService).avance('antecedentes'))
        .toEqual({ hechos: 3, total: 8 });
    }));

    it('lo guardado a mano distinto del robot se respeta y deja de decir autocompletado', fakeAsync(() => {
      const robots = TestBed.inject(RobotsService) as jasmine.SpyObj<RobotsService>;
      robots.getResultadosAntecedentes.and.returnValue(of({
        cedula: '1082490391', encontrado: true,
        campos: { procuraduria: { valor: 'CUMPLE', crudo: 'NO REGISTRA SANCIONES' } },
      } as any));

      abrirCandidato(candidatoCon([]));
      tick();
      abrirCandidato(candidatoCon([{ nombre: 'PROCURADURIA', observacion: 'NO CUMPLE' }]));
      tick();

      expect(comp.antecedentes.get('procuraduria')!.value).toBe('NO CUMPLE');
      expect(comp.vieneDelRobot(comp.fields.find(f => f.key === 'procuraduria')!)).toBeFalse();
    }));

    it('elegir un valor a mano NO dispara la recarga del form (no se borra)', () => {
      // Regresión: el effect del candidato quedaba suscrito a la señal de
      // avances; al moverse el % re-aplicaba lo guardado y borraba la selección.
      abrirCandidato(candidatoCon([{ nombre: 'EPS', observacion: 'SURA' }]));

      comp.antecedentes.get('procuraduria')!.setValue('CUMPLE');
      fixture.detectChanges();

      expect(comp.antecedentes.get('procuraduria')!.value).toBe('CUMPLE');
      expect(TestBed.inject(PipelineNavService).avance('antecedentes'))
        .toEqual({ hechos: 2, total: 8 });
    });

    it('al cambiar de candidato no arrastra el avance del anterior', () => {
      abrirCandidato(candidatoCon([{ nombre: 'EPS', observacion: 'SURA' }]));
      abrirCandidato({ ...candidatoCon([]), numero_documento: '999' });

      expect(TestBed.inject(PipelineNavService).avance('antecedentes'))
        .toEqual({ hechos: 0, total: 8 });
    });
  });

  // ─────────────────────────────────────────────────────────────
  describe('catálogo de AFP', () => {

    it('incluye No Tiene y Sin Buscar', () => {
      // Sin ellas no había forma de registrar que la persona no cotiza pensión.
      expect(comp.afpList).toContain('No Tiene' as any);
      expect(comp.afpList).toContain('Sin Buscar' as any);
    });

    it('conserva los cinco fondos', () => {
      for (const fondo of ['PORVENIR', 'COLFONDOS', 'PROTECCION', 'COLPENSIONES', 'SKANDIA']) {
        expect(comp.afpList).toContain(fondo as any);
      }
    });
  });

  // ─────────────────────────────────────────────────────────────
  describe('subida de documentos', () => {

    it('captura los PDF pendientes ANTES de cualquier await', () => {
      abrirCandidato(candidatoCon([]));
      const pdf = new File([new Blob(['x'])], 'sisben.pdf', { type: 'application/pdf' });
      comp.subirArchivo({ target: { files: [pdf] } } as any, 'sisben');

      const pendientes = comp.capturarPendientes(['sisben', 'afp'] as any);

      expect(pendientes.length).toBe(1);
      expect(pendientes[0].key).toBe('sisben');
      expect(pendientes[0].typeId).toBe(8, 'sisbén es el tipo documental 8');
    });

    it('un reset posterior NO invalida lo ya capturado', fakeAsync(() => {
      // Éste es exactamente el bug: el padre recargaba, el effect reseteaba, y
      // la subida se quedaba sin archivos aunque el usuario sí había adjuntado.
      abrirCandidato(candidatoCon([]));
      const pdf = new File([new Blob(['x'])], 'afp.pdf', { type: 'application/pdf' });
      comp.subirArchivo({ target: { files: [pdf] } } as any, 'afp');

      const pendientes = comp.capturarPendientes(['afp'] as any);
      abrirCandidato(candidatoCon([]));   // simula la recarga del padre

      comp.subirTodosLosArchivos(pendientes);
      tick();

      expect(docsSrv.guardarDocumento).toHaveBeenCalledTimes(1);
      expect(docsSrv.guardarDocumento.calls.mostRecent().args[2]).toBe(11, 'AFP es el tipo 11');
    }));

    it('sin archivos adjuntos no llama al backend', fakeAsync(() => {
      abrirCandidato(candidatoCon([]));
      comp.subirTodosLosArchivos(comp.capturarPendientes(['afp', 'sisben'] as any));
      tick();
      expect(docsSrv.guardarDocumento).not.toHaveBeenCalled();
    }));

    it('reporta el fallo de un documento sin tumbar los demás', fakeAsync(() => {
      abrirCandidato(candidatoCon([]));
      docsSrv.guardarDocumento.and.returnValue(throwError(() => ({ error: { error: 'PDF dañado' } })));

      const pdf = new File([new Blob(['x'])], 'a.pdf', { type: 'application/pdf' });
      comp.subirArchivo({ target: { files: [pdf] } } as any, 'sisben');

      let res: any;
      comp.subirTodosLosArchivos(comp.capturarPendientes(['sisben'] as any)).then(r => res = r);
      tick();

      expect(res.todosOk).toBeFalse();
      expect(res.fallidos[0].key).toBe('sisben');
      expect(res.fallidos[0].error).toContain('PDF dañado');
    }));

    it('rechaza archivos que no son PDF', () => {
      abrirCandidato(candidatoCon([]));
      const jpg = new File([new Blob(['x'])], 'foto.jpg', { type: 'image/jpeg' });
      comp.subirArchivo({ target: { files: [jpg] } } as any, 'sisben');

      expect(comp.capturarPendientes(['sisben'] as any).length)
        .toBe(0, 'solo se aceptan PDF');
    });
  });

  // ─────────────────────────────────────────────────────────────
  describe('el barrio ya no vive acá', () => {

    it('el formulario no tiene control de barrio', () => {
      // Se movió a la pestaña de Entrevista, donde está el resto de residencia
      // y ya tenía su validación.
      expect(comp.antecedentes.get('barrio')).toBeNull();
    });

    it('guardar no llama al endpoint de candidato para el barrio', fakeAsync(() => {
      abrirCandidato(candidatoCon([]));
      comp.antecedentes.get('eps')!.setValue('SURA');

      comp.imprimirVerificacionesAplicacion();
      tick();

      expect(rpc.upsertCandidatoByDocumento).not.toHaveBeenCalled();
    }));
  });

  // ─────────────────────────────────────────────────────────────
  describe('re-consulta forzada: PDF y dato de HOY', () => {

    it('muestra el PDF MÁS RECIENTE de cada tipo (el backend lista del más nuevo al más viejo)', fakeAsync(() => {
      docsSrv.getDocumentosDeCandidato.and.returnValue(of([
        { id: 20, type: 3, title: 'Procuraduria hoy', file_url: '/nuevo.pdf', uploaded_at: '2026-09-23T12:00:00Z' },
        { id: 10, type: 3, title: 'Procuraduria abril', file_url: '/viejo.pdf', uploaded_at: '2026-04-25T00:00:00Z' },
      ]));

      abrirCandidato(candidatoCon([]));
      tick();

      expect(comp.uploadedFiles.procuraduria.file).toBe('/nuevo.pdf');
      flush();
    }));

    it('cuando la fuente forzada vuelve FINALIZADO, el dato nuevo PISA el anterior y se recarga el PDF', fakeAsync(() => {
      const robots = TestBed.inject(RobotsService) as jasmine.SpyObj<RobotsService>;
      let pendientes = ['procuraduria'];
      robots.fuentesForzadas.and.callFake(() => [...pendientes]);
      robots.atenderForzado.and.callFake((_c: string, f: string[]) => {
        pendientes = pendientes.filter((x) => !f.includes(x));
      });
      robots.getEstadoColaAntecedentes.and.returnValue(of({ estado_procuraduria: 'FINALIZADO' } as any));
      let llamadas = 0;
      robots.getResultadosAntecedentes.and.callFake(() => of((++llamadas === 1
        ? { encontrado: false, campos: {} }
        : { cedula: '1082490391', encontrado: true, campos: { procuraduria: { valor: 'CUMPLE' } } }) as any));

      // Lo de la consulta anterior: NO CUMPLE guardado.
      abrirCandidato(candidatoCon([{ nombre: 'PROCURADURIA', observacion: 'NO CUMPLE' }]));
      tick();
      expect(comp.antecedentes.get('procuraduria')!.value).toBe('NO CUMPLE');
      docsSrv.getDocumentosDeCandidato.calls.reset();

      tick(10_000);   // una vuelta de la vigilancia

      expect(comp.antecedentes.get('procuraduria')!.value).toBe('CUMPLE');
      expect(docsSrv.invalidarDocumentos).toHaveBeenCalledWith('1082490391');
      expect(docsSrv.getDocumentosDeCandidato).toHaveBeenCalledWith(
        '1082490391', jasmine.objectContaining({ force: true }));
      expect(pendientes).toEqual([]);
      discardPeriodicTasks();
      flush();
    }));
  });
  // ─────────────────────────────────────────────────────────────
  describe('salud según ADRES en la tarjeta EPS (pedido #6)', () => {

    it('régimen de excepción: chip en la tarjeta EPS', fakeAsync(() => {
      const robots = TestBed.inject(RobotsService) as jasmine.SpyObj<RobotsService>;
      robots.getResultadosAntecedentes.and.returnValue(of({
        cedula: '1082490391', encontrado: true, campos: {},
        regimen_excepcion: { regimen: 'ESPECIAL', entidad: 'FOMAG', estado: null, fecha: null },
      } as any));

      abrirCandidato(candidatoCon([]));
      tick();
      fixture.detectChanges();

      const chips = fixture.nativeElement.querySelectorAll('.adres-salud--excepcion');
      expect(chips.length).withContext('solo en la tarjeta EPS').toBe(1);
      expect((chips[0] as HTMLElement).textContent).toContain('Régimen especial/excepción');
      expect((chips[0] as HTMLElement).textContent).toContain('FOMAG');
    }));

    it('ADRES sin registro: aviso de verificar la afiliación', fakeAsync(() => {
      const robots = TestBed.inject(RobotsService) as jasmine.SpyObj<RobotsService>;
      robots.getResultadosAntecedentes.and.returnValue(of({
        cedula: '1082490391', encontrado: true, campos: {}, regimen_excepcion: null, adres_sin_registro: true,
      } as any));

      abrirCandidato(candidatoCon([]));
      tick();
      fixture.detectChanges();

      const el = fixture.nativeElement.querySelector('.adres-salud--verificar') as HTMLElement;
      expect(el?.textContent).toContain('Verificar afiliación: ADRES sin registro');
    }));

    it('sin nada que avisar no pinta nada', fakeAsync(() => {
      abrirCandidato(candidatoCon([]));
      tick();
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.adres-salud')).toBeNull();
    }));
  });

  // ─────────────────────────────────────────────────────────────
  describe('semanas cotizadas obligatoria (novedad Apoyo 2026-11-10)', () => {
    // Alimenta la ficha técnica ({{NÚMERO DE SEMANAS COTIZADAS}}): en blanco no
    // se deja guardar; 0 (nunca ha cotizado) sí es una respuesta.

    it('la pregunta se llama "Cantidad de semanas cotizadas" y es obligatoria', () => {
      const fld = comp.fields.find(f => f.key === 'pensionSemanas')!;
      expect(fld.label).toBe('Cantidad de semanas cotizadas');
      expect(fld.required).toBeTrue();
    });

    it('vacía no cuenta como respondida; 0 sí', () => {
      abrirCandidato(candidatoCon([]));
      const c = comp.antecedentes.get('semanasCotizadas')!;
      expect(c.hasError('required')).toBeTrue();

      c.setValue(0);

      expect(c.valid).withContext('0 = nunca ha cotizado').toBeTrue();
      expect(TestBed.inject(PipelineNavService).avance('antecedentes'))
        .toEqual({ hechos: 1, total: 8 });
    });

    it('solo enteros desde 0: negativos y decimales no son válidos', () => {
      abrirCandidato(candidatoCon([]));
      const c = comp.antecedentes.get('semanasCotizadas')!;
      c.setValue(-3);
      expect(c.valid).toBeFalse();
      c.setValue(12.5);
      expect(c.valid).toBeFalse();
      c.setValue(350);
      expect(c.valid).toBeTrue();
    });

    it('un proceso viejo sin la respuesta se carga igual', () => {
      abrirCandidato(candidatoCon([{ nombre: 'EPS', observacion: 'SURA' }]));
      expect(comp.antecedentes.get('eps')!.value).toBe('SURA');
      expect(comp.antecedentes.get('semanasCotizadas')!.value).toBe('');
    });

    it('lo guardado como "0" se lee como 0 y cuenta como respondido', () => {
      abrirCandidato(candidatoCon([{ nombre: 'SEMANAS_COTIZADAS', observacion: '0' }]));
      const c = comp.antecedentes.get('semanasCotizadas')!;
      expect(c.value).toBe(0);
      expect(c.valid).toBeTrue();
    });

    it('un valor viejo no válido se carga, y la tarjeta lo avisa', () => {
      abrirCandidato(candidatoCon([{ nombre: 'SEMANAS_COTIZADAS', observacion: '-500' }]));
      const fld = comp.fields.find(f => f.key === 'pensionSemanas')!;
      expect(comp.antecedentes.get('semanasCotizadas')!.value).toBe(-500);
      expect(comp.advertenciasTarjeta(fld).join(' ')).toContain('Cantidad no válida');
    });

    it('el guardado automático NO borra las semanas guardadas al vaciar el campo, y dice qué falta', fakeAsync(() => {
      abrirCandidato(candidatoCon([{ nombre: 'SEMANAS_COTIZADAS', observacion: '120' }]));
      const semanas = comp.antecedentes.get('semanasCotizadas')!;
      const eps = comp.antecedentes.get('eps')!;
      semanas.setValue(null, { emitEvent: false });
      semanas.markAsDirty();
      eps.setValue('SURA', { emitEvent: false });
      eps.markAsDirty();

      let error: unknown = null;
      comp.imprimirVerificacionesAplicacion({ silencioso: true }).catch(e => (error = e));
      tick();

      const payload = rpc.upsertSeleccionByDocumento.calls.mostRecent().args[1] as any;
      expect(payload.eps).withContext('las demás tarjetas sí se guardan').toBe('SURA');
      expect('semanasCotizadas' in payload).withContext('vacía no viaja: borraría la guardada').toBeFalse();
      expect(error instanceof GuardadoIncompleto).toBeTrue();
      expect(semanas.dirty).withContext('sigue pendiente de responder').toBeTrue();
      flush();
    }));

    it('el guardado automático manda 0 como 0', fakeAsync(() => {
      abrirCandidato(candidatoCon([]));
      const semanas = comp.antecedentes.get('semanasCotizadas')!;
      semanas.setValue(0, { emitEvent: false });
      semanas.markAsDirty();

      let error: unknown = null;
      comp.imprimirVerificacionesAplicacion({ silencioso: true }).catch(e => (error = e));
      tick();

      expect((rpc.upsertSeleccionByDocumento.calls.mostRecent().args[1] as any).semanasCotizadas).toBe(0);
      expect(error).toBeNull();
      flush();
    }));
  });

  // ─────────────────────────────────────────────────────────────
  // Pedido 2026-11-28: lo firmado es inamovible. Firmado el 11-nov; los antecedentes se volvieron a
  // consultar el 26-nov y la pestaña mostraba esa consulta (al auditar parecía buscada después de firmar).
  describe('contrato firmado: antecedentes sellados a la firma', () => {
    const SELLO = '2026-11-11T21:13:03Z';
    function firmado(guardados: Array<{ nombre: string; observacion: any }>, puede_modificar = false) {
      return {
        ...candidatoCon(guardados),
        sello_firma: { vigente: { proceso_id: 1, sellado_en: SELLO }, procesos: [{ proceso_id: 1, sellado_en: SELLO }], puede_modificar },
      };
    }
    const DOCS = [
      { id: 30, type: 3, title: 'Procuraduria 26-nov', file_url: '/despues.pdf', uploaded_at: '2026-11-26T17:28:28Z', created_at: '2026-11-26T17:28:28Z' },
      { id: 20, type: 3, title: 'Procuraduria 10-nov', file_url: '/firma.pdf', uploaded_at: '2026-11-10T15:54:17Z', created_at: '2026-11-10T15:54:17Z' },
    ];

    it('muestra el PDF con el que se firmó, no la consulta posterior, y lo dice', fakeAsync(() => {
      docsSrv.getDocumentosDeCandidato.and.returnValue(of(DOCS));
      abrirCandidato(firmado([]));
      tick();

      expect(comp.sellado?.en).toBe(SELLO);
      expect(comp.uploadedFiles.procuraduria.file).toBe('/firma.pdf');
      expect(comp.posterioresALaFirma).toBe(1);
      flush();
    }));

    it('avisa en la pestaña que el contrato está firmado y quién puede cambiarlo', fakeAsync(() => {
      abrirCandidato(firmado([]));
      tick();
      fixture.detectChanges();
      const aviso = (fixture.nativeElement as HTMLElement).querySelector('.aviso-sello')?.textContent ?? '';
      expect(aviso).toContain('Contrato firmado');
      expect(aviso).toContain('Solo Jefe de Área');
      flush();
    }));

    it('no reconsulta sola ni deja que el robot escriba en las tarjetas', fakeAsync(() => {
      const robots = TestBed.inject(RobotsService) as jasmine.SpyObj<RobotsService>;
      abrirCandidato(firmado([{ nombre: 'AFP', observacion: 'PORVENIR' }]));
      tick();

      expect(robots.getEstadoColaAntecedentes).not.toHaveBeenCalled();
      expect(robots.getResultadosAntecedentes).not.toHaveBeenCalled();
      expect(comp.consultaVencida(comp.fields.find(f => f.key === 'procuraduria')!)).toBeFalse();
      expect(comp.puedeForzarFuente('procuraduria' as any)).toBeFalse();
      flush();
    }));

    it('sin rol de jefe un cambio no se guarda: vuelve lo guardado y se avisa', fakeAsync(() => {
      abrirCandidato(firmado([{ nombre: 'AFP', observacion: 'PORVENIR' }]));
      const afp = comp.antecedentes.get('afp')!;
      afp.setValue('PROTECCION', { emitEvent: false });
      afp.markAsDirty();

      let error: unknown = null;
      comp.imprimirVerificacionesAplicacion({ silencioso: true }).catch(e => (error = e));
      tick();

      expect(rpc.upsertSeleccionByDocumento).not.toHaveBeenCalled();
      expect(afp.value).toBe('PORVENIR');
      expect(error instanceof GuardadoIncompleto).toBeTrue();
      flush();
    }));

    it('Jefe de Área sí cambia los veredictos del contrato firmado', fakeAsync(() => {
      abrirCandidato(firmado([{ nombre: 'AFP', observacion: 'PORVENIR' }], true));
      const afp = comp.antecedentes.get('afp')!;
      afp.setValue('PROTECCION', { emitEvent: false });
      afp.markAsDirty();

      let error: unknown = null;
      comp.imprimirVerificacionesAplicacion({ silencioso: true }).catch(e => (error = e));
      tick();

      expect((rpc.upsertSeleccionByDocumento.calls.mostRecent().args[1] as any).afp).toBe('PROTECCION');
      expect(error).toBeNull();
      expect(comp.puedeForzarFuente('procuraduria' as any)).toBeTrue();
      flush();
    }));

    it('sin firma todo sigue igual: gana la consulta más nueva', fakeAsync(() => {
      docsSrv.getDocumentosDeCandidato.and.returnValue(of(DOCS));
      abrirCandidato(candidatoCon([]));
      tick();

      expect(comp.sellado).toBeNull();
      expect(comp.uploadedFiles.procuraduria.file).toBe('/despues.pdf');
      flush();
    }));
  });
});
