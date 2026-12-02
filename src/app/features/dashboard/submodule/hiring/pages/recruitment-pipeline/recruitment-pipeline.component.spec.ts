/**
 * Pipeline de contratación — pruebas de componente.
 *
 * Es la pantalla que orquesta todos los tabs. Se prueban las dos cosas que se
 * rompieron acá y que no se veían compilando:
 *
 *  1. La FOTO. `camera-dialog` devolvía una URL `blob:` y la revocaba en su
 *     propio `ngOnDestroy`, o sea justo al cerrarse. El pipeline guardaba esa
 *     URL muerta y el avatar mostraba el texto alternativo hasta que se volvía
 *     a consultar al candidato.
 *  2. El BORRADO de procesos desde el historial: tiene que mandar el id de ESA
 *     fila, no el del proceso más reciente.
 */
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { MatDialog } from '@angular/material/dialog';
import { NEVER, Subject, of, throwError } from 'rxjs';

import { RecruitmentPipelineComponent } from './recruitment-pipeline.component';
import { GestionDocumentalService } from '../../service/gestion-documental/gestion-documental.service';
import { RegistroProcesoContratacion } from '../../service/registro-proceso-contratacion/registro-proceso-contratacion';
import { HiringService } from '../../service/hiring.service';
import { UtilityServiceService } from '@/app/shared/services/utilityService/utility-service.service';
import { ElectronWindowService } from '@/app/core/services/electron-window.service';
import Swal from 'sweetalert2';

describe('RecruitmentPipelineComponent', () => {
  let fixture: ComponentFixture<RecruitmentPipelineComponent>;
  let comp: RecruitmentPipelineComponent;
  let registro: jasmine.SpyObj<RegistroProcesoContratacion>;
  let dialog: jasmine.SpyObj<MatDialog>;

  beforeEach(async () => {
    registro = jasmine.createSpyObj('RegistroProcesoContratacion', [
      'getCandidatoPorDocumento', 'eliminarProceso', 'listProcesosMiniByDocumento',
      'updateProcesoByDocumento', 'uploadFoto',
    ]);
    registro.getCandidatoPorDocumento.and.returnValue(of(null as any));
    registro.eliminarProceso.and.returnValue(of({
      message: 'deleted',
      eliminado: { entrevista_id: 10, proceso_id: 5, codigo_contrato: null, contrato_activo: false, antecedentes: 2 },
      candidato_conservado: { numero_documento: '1', formulario_paso: 5, formulario_completo: true },
    } as any));
    registro.listProcesosMiniByDocumento.and.returnValue(of([] as any));
    registro.updateProcesoByDocumento.and.returnValue(of({} as any));
    registro.uploadFoto.and.returnValue(of({} as any));

    dialog = jasmine.createSpyObj('MatDialog', ['open']);
    dialog.open.and.returnValue({ afterClosed: () => of(true), componentInstance: {} } as any);

    await TestBed.configureTestingModule({
      imports: [RecruitmentPipelineComponent, NoopAnimationsModule],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RegistroProcesoContratacion, useValue: registro },
        { provide: MatDialog, useValue: dialog },
        {
          provide: GestionDocumentalService,
          useValue: {
            getDocuments: () => of([]),
            guardarDocumento: () => of({}),
            getDocumentosDeCandidato: () => of([]),
            invalidarDocumentos: () => {},
          },
        },
        { provide: HiringService, useValue: {} },
        {
          provide: UtilityServiceService,
          useValue: {
            getUser: () => Promise.resolve({}),
            normalizeText: (v: any) => String(v ?? '').trim().toUpperCase(),
          },
        },
        {
          provide: ElectronWindowService,
          useValue: { openPdfFromBlob: () => Promise.resolve(), openExternal: () => { } },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(RecruitmentPipelineComponent);
    comp = fixture.componentInstance;

    // El componente es standalone e importa `MatDialogModule`, cuyo provider
    // de `MatDialog` gana sobre el de TestBed. Se reemplaza en la instancia
    // para poder controlar las confirmaciones.
    (comp as any).dialog = dialog;
  });

  it('se construye con sus dependencias', () => {
    // No se llama `detectChanges()` a propósito: los effects de esta pantalla
    // arrancan media docena de cargas (exámenes, ARL, documentos, tabla) y
    // montarla entera exigiría simular casi toda la app. Lo que se prueba acá
    // son los métodos, que es donde estaban los bugs.
    expect(comp).toBeTruthy();
    expect(comp.candidatoSeleccionado).toBeTruthy();
  });

  // ─────────────────────────────────────────────────────────────
  describe('vista previa de la foto', () => {

    it('crea una URL PROPIA a partir del archivo', () => {
      // No se reutiliza la del diálogo: esa la revoca él mismo al cerrarse.
      const file = new File([new Blob(['x'])], 'foto.jpg', { type: 'image/jpeg' });
      const spy = spyOn(URL, 'createObjectURL').and.returnValue('blob:propia');

      (comp as any).mostrarPreviewFoto(file);

      expect(spy).toHaveBeenCalledWith(file);
      expect(comp.fotoDataUrl()).toBe('blob:propia');
    });

    it('al tomar otra foto libera la anterior', () => {
      const revoke = spyOn(URL, 'revokeObjectURL');
      spyOn(URL, 'createObjectURL').and.returnValues('blob:1', 'blob:2');

      (comp as any).mostrarPreviewFoto(new File([''], 'a.jpg'));
      (comp as any).mostrarPreviewFoto(new File([''], 'b.jpg'));

      expect(revoke).toHaveBeenCalledWith('blob:1');
      expect(comp.fotoDataUrl()).toBe('blob:2');
    });

    it('liberar sin preview previa no revienta', () => {
      const revoke = spyOn(URL, 'revokeObjectURL');
      expect(() => (comp as any).liberarPreviewFoto()).not.toThrow();
      expect(revoke).not.toHaveBeenCalled();
    });

    it('la preview local manda sobre la URL del servidor', () => {
      spyOn(URL, 'createObjectURL').and.returnValue('blob:reciente');
      comp.fotoDoc.set({ file_url: 'https://servidor/vieja.jpg' } as any);

      (comp as any).mostrarPreviewFoto(new File([''], 'a.jpg'));

      expect(comp.avatarPhotoUrl()).toBe('blob:reciente');
    });

    it('sin preview local usa la URL del documento', () => {
      comp.fotoDoc.set({ file_url: 'https://servidor/foto.jpg' } as any);
      expect(comp.avatarPhotoUrl()).toBe('https://servidor/foto.jpg');
    });
  });

  // ─────────────────────────────────────────────────────────────
  // Un registro puede existir en la base y el archivo no estar en el servidor
  // (subida hecha contra otro disco, archivo movido, borrado a mano). Si la
  // imagen rota se queda en pantalla, se ve el texto alternativo sobre el
  // fondo azul y parece que la aplicación se dañó.
  describe('la foto existe en la base pero el archivo no carga', () => {

    const fallar = () => comp.onAvatarPhotoError(new Event('error'));

    it('deja de mostrar la imagen rota', () => {
      comp.fotoDoc.set({ file_url: 'https://servidor/no-existe.png' } as any);
      expect(comp.avatarPhotoUrl()).toBe('https://servidor/no-existe.png');

      fallar();

      expect(comp.avatarPhotoUrl())
        .withContext('con null el avatar cae en el ícono de persona')
        .toBeNull();
    });

    it('al subir una foto nueva vuelve a intentar', () => {
      comp.fotoDoc.set({ file_url: 'https://servidor/vieja.png' } as any);
      fallar();
      expect(comp.avatarPhotoUrl()).toBeNull();

      // Una subida nueva estrena URL: no puede quedar castigada por la anterior.
      comp.fotoDoc.set({ file_url: 'https://servidor/nueva.png' } as any);

      expect(comp.avatarPhotoUrl()).toBe('https://servidor/nueva.png');
    });

    it('la foto de otro candidato no queda marcada como rota', () => {
      comp.fotoDoc.set({ file_url: 'https://servidor/a.png' } as any);
      fallar();

      comp.fotoDoc.set({ file_url: 'https://servidor/b.png' } as any);

      expect(comp.avatarPhotoUrl()).toBe('https://servidor/b.png');
    });

    it('una preview local recién tomada manda sobre la URL rota', () => {
      comp.fotoDoc.set({ file_url: 'https://servidor/rota.png' } as any);
      fallar();
      spyOn(URL, 'createObjectURL').and.returnValue('blob:recien-tomada');

      (comp as any).mostrarPreviewFoto(new File([''], 'a.jpg'));

      expect(comp.avatarPhotoUrl()).toBe('blob:recien-tomada');
    });

    it('un error sin ninguna foto cargada no revienta', () => {
      comp.fotoDoc.set(null);
      comp.fotoDataUrl.set(null);
      expect(() => fallar()).not.toThrow();
      expect(comp.avatarPhotoUrl()).toBeNull();
    });

    it('fallar dos veces seguidas no deja el avatar en un estado raro', () => {
      comp.fotoDoc.set({ file_url: 'https://servidor/rota.png' } as any);
      fallar();
      fallar();
      expect(comp.avatarPhotoUrl()).toBeNull();
    });
  });

  // ─────────────────────────────────────────────────────────────
  describe('aviso de edición forzada', () => {
    it('arranca visible y se puede cerrar sin apagar el override', () => {
      comp.activarModificacionForzada();
      expect(comp.modificacionForzada()).toBeTrue();
      expect(comp.avisoForzadaOculto()).toBeFalse();

      comp.ocultarAvisoForzada();
      expect(comp.avisoForzadaOculto()).toBeTrue();
      // Cerrar el aviso NO devuelve el bloqueo: se sigue pudiendo editar.
      expect(comp.modificacionForzada()).toBeTrue();
    });

    it('vuelve a mostrarse al reactivar el override', () => {
      comp.activarModificacionForzada();
      comp.ocultarAvisoForzada();
      comp.activarModificacionForzada();
      expect(comp.avisoForzadaOculto()).toBeFalse();
    });

    it('se reinicia al cambiar de candidato', () => {
      comp.activarModificacionForzada();
      comp.ocultarAvisoForzada();
      comp.onCandidatoSeleccionado({ numero_documento: '2', entrevistas: [] });
      expect(comp.avisoForzadaOculto()).toBeFalse();
      expect(comp.modificacionForzada()).toBeFalse();
    });
  });

  // ─────────────────────────────────────────────────────────────
  describe('avisos de la persona de a uno (2026-11-11)', () => {
    const persona = (semanas?: string) => ({
      numero_documento: '300', tipo_doc: 'CC', fecha_nacimiento: '1960-05-10',
      no_aplica_previo: { proceso_id: 7, es_proceso_actual: false, motivo: 'X', evaluador: null, fecha: null },
      entrevistas: [{
        id: 1,
        proceso: { id: 70, antecedentes: semanas === undefined ? [] : [{ nombre: 'SEMANAS_COTIZADAS', observacion: semanas }] },
      }],
    });

    it('muestra uno y al cerrarlo aparece el siguiente', () => {
      comp.onCandidatoSeleccionado(persona());
      comp.regimenExcepcion.set({ regimen: 'EXCEPCION' } as any);

      expect(comp.colaAvisos()).toEqual(['noAplica', 'regimen', 'semanas']);
      expect(comp.avisoActual()).toBe('noAplica');
      expect(comp.textoColaAvisos()).toContain('Hay 2 avisos más');

      comp.avisoNoAplicaOculto.set(true);
      expect(comp.avisoActual()).toBe('regimen');
      expect(comp.textoColaAvisos()).toContain('Hay 1 aviso más');

      comp.avisoRegimenOculto.set(true);
      expect(comp.avisoActual()).toBe('semanas');
      expect(comp.textoColaAvisos()).toBe('');

      comp.avisoSemanasOculto.set(true);
      expect(comp.avisoActual()).toBeNull();
    });

    it('el de semanas se apaga solo cuando el proceso ya las tiene', () => {
      comp.onCandidatoSeleccionado(persona('0'));
      expect(comp.avisoSemanas()).toBeNull();
      expect(comp.colaAvisos()).toEqual(['noAplica']);
    });

    it('al cambiar de persona vuelven a salir los avisos cerrados', () => {
      comp.onCandidatoSeleccionado(persona());
      comp.avisoSemanasOculto.set(true);
      comp.onCandidatoSeleccionado({ ...persona(), numero_documento: '301' });
      expect(comp.avisoSemanasOculto()).toBeFalse();
      expect(comp.colaAvisos()).toContain('semanas');
    });

    describe('el de semanas sale como modal (2026-11-12)', () => {
      const semanasPrimero = () => {
        comp.onCandidatoSeleccionado(persona());
        comp.avisoNoAplicaOculto.set(true);
        expect(comp.avisoActual()).toBe('semanas');
      };

      it('no se abre mientras va otro aviso antes en la cola', () => {
        comp.onCandidatoSeleccionado(persona());
        comp.sincronizarDialogSemanas();
        expect(dialog.open).not.toHaveBeenCalled();
      });

      it('se abre una sola vez cuando le toca, con el botón a Antecedentes', () => {
        dialog.open.and.returnValue({ afterClosed: () => NEVER, close: () => { } } as any);
        semanasPrimero();
        comp.sincronizarDialogSemanas();
        comp.sincronizarDialogSemanas();
        expect(dialog.open).toHaveBeenCalledTimes(1);
        const data = dialog.open.calls.mostRecent().args[1]!.data as any;
        expect(data.titulo).toContain('semanas cotizadas');
        expect(data.html).toContain('años');
        expect(data.textoConfirmar).toBe('Ir a Antecedentes');
        expect(data.textoCancelar).toBe('Ahora no');
      });

      it('«Ir a Antecedentes» lo da por visto y abre Antecedentes', () => {
        dialog.open.and.returnValue({ afterClosed: () => of(true), close: () => { } } as any);
        const ir = spyOn(comp, 'irAAntecedentes');
        semanasPrimero();
        comp.sincronizarDialogSemanas();
        expect(comp.avisoSemanasOculto()).toBeTrue();
        expect(comp.avisoActual()).toBeNull();
        expect(ir).toHaveBeenCalled();
      });

      it('«Ahora no» (o Esc) solo lo da por visto', () => {
        dialog.open.and.returnValue({ afterClosed: () => of(undefined), close: () => { } } as any);
        const ir = spyOn(comp, 'irAAntecedentes');
        semanasPrimero();
        comp.sincronizarDialogSemanas();
        expect(comp.avisoSemanasOculto()).toBeTrue();
        expect(ir).not.toHaveBeenCalled();
      });

      it('si cambia la persona se cierra sin marcar a la nueva como vista', () => {
        const cerrado = new Subject<boolean | undefined>();
        const close = jasmine.createSpy('close').and.callFake(() => { cerrado.next(undefined); cerrado.complete(); });
        dialog.open.and.returnValue({ afterClosed: () => cerrado, close } as any);
        semanasPrimero();
        comp.sincronizarDialogSemanas();

        comp.onCandidatoSeleccionado({ ...persona(), numero_documento: '301' });
        comp.sincronizarDialogSemanas();
        expect(close).toHaveBeenCalled();
        expect(comp.avisoSemanasOculto()).toBeFalse();
      });
    });
  });

  // ─────────────────────────────────────────────────────────────
  describe('Entrevista cerrada sin la identidad completa', () => {
    const entrevista = () => comp.subSeleccion.find((x) => x.id === 'entrevista')!;
    const nav = () => (comp as any).nav;

    it('mientras se consulta no se cierra (sin parpadeo)', () => {
      nav().requisitosIdentidad.set({ resuelto: false, faltantes: ['Huella'] });
      expect(comp.entrevistaBloqueadaPorIdentidad()).toBeFalse();
      expect(comp.motivoSubCerrado(entrevista())).toBeNull();
    });

    it('resuelto con faltantes: candado, motivo y redirección a Cédula & Huella', () => {
      nav().requisitosIdentidad.set({ resuelto: true, faltantes: ['Correo comprobado', 'Foto'] });
      expect(comp.entrevistaBloqueadaPorIdentidad()).toBeTrue();
      expect(comp.subBloqueadoPorPrueba(entrevista())).toBeTrue();
      expect(comp.motivoSubCerrado(entrevista())).toContain('Correo comprobado, Foto');

      comp.abrirSubSeleccion(entrevista());
      expect(comp.tabIndex()).toBe(4);
      expect(nav().subContratacion()).toBe(comp.IDX_HUELLA);
    });

    it('con la identidad completa abre la Entrevista', () => {
      nav().requisitosIdentidad.set({ resuelto: true, faltantes: [] });
      comp.abrirSubSeleccion(entrevista());
      expect(comp.tabIndex()).toBe(2);
      expect(nav().panelSeleccion()).toBe('entrevista');
    });
  });

  // ─────────────────────────────────────────────────────────────
  // Pedido #10: la pestaña Contratación espera el examen médico (PDF de este
  // proceso + concepto apto), solo en procesos desde la fecha de corte.
  describe('examen médico requerido para contratar', () => {
    const conProceso = (proceso: any) => ({
      numero_documento: '100', tipo_doc: 'CC',
      entrevistas: [{ id: 1, proceso: { id: 55, created_at: '2026-09-29T15:00:00Z', ...proceso } }],
    });

    it('examen opcional (2026-11-11): sin PDF ni concepto Contratación y la ARL quedan abiertas', () => {
      comp.candidatoSeleccionado.set(conProceso({ examen_bloqueo: { aplica: true, salto: null } }));
      expect(comp.deshabilitarContratacion()).toBeFalse();
      expect(comp.estadoExamen().faltantes).toEqual([]);
      expect(comp.motivoArlPorExamen()).toBeNull();
    });

    it('con el PDF cargado y sin concepto Contratación se cierra', () => {
      comp.candidatoSeleccionado.set(conProceso({
        examen_bloqueo: { aplica: true, salto: null },
        examen_medico: { documento_id: 900 },
      }));
      expect(comp.deshabilitarContratacion()).toBeTrue();
      expect(comp.estadoExamen().faltantes.length).toBe(1);
    });

    it('con el PDF enlazado y el concepto APTO en pantalla se abre', () => {
      comp.candidatoSeleccionado.set(conProceso({
        examen_bloqueo: { aplica: true, salto: null },
        examen_medico: { documento_id: 900 },
      }));
      comp.formGroup3.get('concepto')!.setValue('APTO');
      expect(comp.conceptoForm()).toBe('APTO');
      expect(comp.deshabilitarContratacion()).toBeFalse();
    });

    it('APLAZADO deja el proceso en espera y cerrado para contratar', () => {
      comp.candidatoSeleccionado.set(conProceso({
        examen_bloqueo: { aplica: true, salto: null },
        examen_medico: { documento_id: 900 },
      }));
      comp.formGroup3.get('concepto')!.setValue('APLAZADO');
      expect(comp.examenAplazado()).toBeTrue();
      expect(comp.deshabilitarContratacion()).toBeTrue();
    });

    it('un proceso de antes del corte no se bloquea', () => {
      comp.candidatoSeleccionado.set(conProceso({ examen_bloqueo: { aplica: false } }));
      expect(comp.deshabilitarContratacion()).toBeFalse();
    });

    it('el salto de un ADMIN abre la pestaña', () => {
      comp.candidatoSeleccionado.set(conProceso({
        examen_bloqueo: { aplica: true, salto: { por: 'admin@x.co', motivo: 'IPS caída', at: null } },
      }));
      expect(comp.deshabilitarContratacion()).toBeFalse();
    });

    it('marcar un examen NO APTO a mano propone el concepto NO APTO (con el examen cargado)', () => {
      comp.candidatoSeleccionado.set(conProceso({ examen_medico: { documento_id: 900 } }));
      comp.formGroup3.get('ips')!.setValue('IPS X');
      comp.formGroup3.get('selectedExams')!.setValue(['Exámen Ingreso']);
      const fila = (comp.formGroup3.get('selectedExamsArray') as any).at(0);
      expect(fila.get('aptoStatus').value).toBeNull(); // sin APTO por defecto
      fila.get('aptoStatus').setValue('NO APTO');
      fila.markAsDirty();
      fila.get('aptoStatus').setValue('NO APTO');
      expect(comp.formGroup3.get('concepto')!.value).toBe('NO_APTO');
    });
  });

  // Orden estricto de Salud ocupacional: IPS + lista → «Cargar examen» → concepto.
  describe('orden: obligatorios → cargar examen → concepto', () => {
    const conProceso = (proceso: any) => ({
      numero_documento: '100', tipo_doc: 'CC',
      entrevistas: [{ id: 1, proceso: { id: 55, created_at: '2026-09-29T15:00:00Z', ...proceso } }],
    });
    const pdf = () => new File([new Uint8Array([37, 80, 68, 70])], 'audio.pdf', { type: 'application/pdf' });
    /**
     * Verificador de identidad del examen (ms-documents). Sin esto la verificación quedaba
     * esperando al HttpClient de pruebas y «Cargar examen» no terminaba nunca.
     */
    const identidad = (resultado: 'COINCIDE' | 'NO_COINCIDE' | 'NO_VERIFICABLE' = 'COINCIDE', extra: any = {}) => {
      const api = {
        verificar: jasmine.createSpy('verificar').and.returnValue(of({
          resultado, metodo: 'TEXTO', por_cedula: resultado === 'COINCIDE',
          cedula_leida: resultado === 'NO_COINCIDE' ? '999' : null, nombre_leido: null, detalle: null,
          bloquea: resultado === 'NO_COINCIDE', ...extra,
        })),
        registrar: jasmine.createSpy('registrar').and.returnValue(of({})),
        config: jasmine.createSpy('config').and.returnValue(of({ tipo_examen: 32, tipo_soporte_restricciones: 400 })),
      };
      (comp as any).identidadExamenApi = api;
      // Ingreso de referencia (paso ARL) y vacante: sin esto la validación de los datos
      // esperaría al HttpClient de pruebas.
      (comp as any).arlApi = { estado: () => of({ fecha_ingreso_referencia: '2026-11-20', fecha_ingreso_origen: 'VACANTE' }) };
      (comp as any).vacantesSvc = { obtenerVacante: () => of({ temporal: 'APOYO LABORAL SAS' }) };
      return api;
    };

    it('sin IPS ni lista de exámenes no se puede adjuntar y dice qué falta', () => {
      comp.candidatoSeleccionado.set(conProceso({}));
      expect(comp.puedeAdjuntarExamen()).toBeFalse();
      expect(comp.textoFaltantesCargaExamen()).toContain('IPS principal');
      expect(comp.textoFaltantesCargaExamen()).toContain('Lista de exámenes');
      comp.formGroup3.get('ips')!.setValue('IPS X');
      comp.formGroup3.get('selectedExams')!.setValue(['Audiometría']);
      expect(comp.puedeAdjuntarExamen()).toBeTrue();
    });

    it('el concepto está cerrado hasta que el PDF de ESTE proceso esté cargado', () => {
      comp.candidatoSeleccionado.set(conProceso({}));
      comp.formGroup3.get('ips')!.setValue('IPS X');
      comp.formGroup3.get('selectedExams')!.setValue(['Audiometría']);
      expect(comp.conceptoHabilitado()).toBeFalse();
      expect(comp.motivoConceptoBloqueado()).toContain('Primero carga el examen');

      comp.candidatoSeleccionado.set(conProceso({ examen_medico: { documento_id: 900 } }));
      expect(comp.conceptoHabilitado()).toBeTrue();
      expect(comp.motivoConceptoBloqueado()).toBeNull();
    });

    it('con PDF pero sin los obligatorios el concepto sigue cerrado', () => {
      comp.candidatoSeleccionado.set(conProceso({ examen_medico: { documento_id: 900 } }));
      comp.formGroup3.get('ips')!.setValue('');
      expect(comp.conceptoHabilitado()).toBeFalse();
    });

    it('sin el examen cargado, un NO APTO por examen no propone concepto', () => {
      comp.candidatoSeleccionado.set(conProceso({}));
      comp.formGroup3.get('ips')!.setValue('IPS X');
      comp.formGroup3.get('selectedExams')!.setValue(['Exámen Ingreso']);
      const fila = (comp.formGroup3.get('selectedExamsArray') as any).at(0);
      fila.markAsDirty();
      fila.get('aptoStatus').setValue('NO APTO');
      expect(comp.formGroup3.get('concepto')!.value).toBeNull();
    });

    it('adjuntar un PDF no sube nada ni toca el concepto', () => {
      const docs = TestBed.inject(GestionDocumentalService) as any;
      spyOn(docs, 'guardarDocumento').and.callThrough();
      comp.candidatoSeleccionado.set(conProceso({}));
      comp.formGroup3.get('ips')!.setValue('IPS X');
      comp.formGroup3.get('selectedExams')!.setValue(['Audiometría']);
      comp.onFileSelected({ target: { files: [pdf()], value: 'x' } }, 0);
      expect(comp.examFilesAdjuntos()).toBe(1);
      expect(docs.guardarDocumento).not.toHaveBeenCalled();
      expect(comp.formGroup3.get('concepto')!.value).toBeNull();
    });

    it('«Cargar examen» sube el PDF y lo enlaza al proceso sin mandar concepto', async () => {
      const docs = TestBed.inject(GestionDocumentalService) as any;
      spyOn(docs, 'guardarDocumento').and.returnValue(of({ id: 777 }));
      spyOn(Swal, 'fire').and.returnValue(Promise.resolve({ isConfirmed: true } as any));
      spyOn(Swal, 'update');
      spyOn(Swal, 'close');
      (comp as any).pdfSvc = {
        isPdf: () => true,
        mergePdfs: (fs: File[], name: string) => Promise.resolve(new File([fs[0]], name, { type: 'application/pdf' })),
      };
      (comp as any).nextFrame = () => Promise.resolve();
      (comp as any).yyyymmdd = () => '20261014';
      identidad();
      comp.candidatoSeleccionado.set(conProceso({}));
      (comp as any).cedulaAtendida = '100';
      comp.formGroup3.get('ips')!.setValue('IPS X');
      comp.formGroup3.get('selectedExams')!.setValue(['Audiometría']);
      (comp.formGroup3.get('selectedExamsArray') as any).at(0).get('aptoStatus').setValue('APTO');
      comp.formGroup3.markAsPristine();
      comp.onFileSelected({ target: { files: [pdf()], value: 'x' } }, 0);
      expect(comp.conceptoHabilitado()).toBeFalse();

      await comp.cargarExamen();

      expect(docs.guardarDocumento).toHaveBeenCalled();
      const args = docs.guardarDocumento.calls.mostRecent().args;
      expect(args[2]).toBe(32);
      expect(args[6]).toBe(55);
      const body: any = registro.updateProcesoByDocumento.calls.mostRecent().args[0];
      expect(body.proceso_id).toBe(55);
      expect(body.examen_medico).toEqual({ documento_id: 777 });
      expect(body.contratado).toBeUndefined();
      expect(comp.formGroup3.get('concepto')!.value).toBeNull();
      expect(comp.conceptoHabilitado()).toBeTrue();
      expect(comp.examFilesAdjuntos()).toBe(0);
    });

    const prepararCarga = () => {
      const docs = TestBed.inject(GestionDocumentalService) as any;
      spyOn(docs, 'guardarDocumento').and.returnValue(of({ id: 777 }));
      spyOn(Swal, 'fire').and.returnValue(Promise.resolve({ isConfirmed: true } as any));
      spyOn(Swal, 'update');
      spyOn(Swal, 'close');
      (comp as any).pdfSvc = {
        isPdf: () => true,
        mergePdfs: (fs: File[], name: string) => Promise.resolve(new File([fs[0]], name, { type: 'application/pdf' })),
      };
      (comp as any).nextFrame = () => Promise.resolve();
      (comp as any).yyyymmdd = () => '20261015';
      identidad();
      comp.candidatoSeleccionado.set(conProceso({}));
      (comp as any).cedulaAtendida = '100';
      comp.formGroup3.get('ips')!.setValue('IPS X');
      comp.formGroup3.get('selectedExams')!.setValue(['Audiometría', 'Optometría']);
      comp.onFileSelected({ target: { files: [pdf()], value: 'x' } }, 0);
      return docs;
    };

    it('el APTO / NO APTO de cada examen se puede marcar ANTES de cargar el PDF', () => {
      comp.candidatoSeleccionado.set(conProceso({}));
      comp.formGroup3.get('ips')!.setValue('IPS X');
      comp.formGroup3.get('selectedExams')!.setValue(['Audiometría']);
      expect(comp.conceptoHabilitado()).toBeFalse();
      expect(comp.puedeAdjuntarExamen()).toBeTrue();
      expect(comp.examenesSinResultadoMarcado()).toEqual(['Audiometría']);
      (comp.formGroup3.get('selectedExamsArray') as any).at(0).get('aptoStatus').setValue('APTO');
      expect(comp.examenesSinResultadoMarcado()).toEqual([]);
    });

    it('«Cargar examen» sin APTO / NO APTO en todos los exámenes no sube nada', async () => {
      const docs = prepararCarga();
      (comp.formGroup3.get('selectedExamsArray') as any).at(0).get('aptoStatus').setValue('APTO');
      await comp.cargarExamen();
      expect(docs.guardarDocumento).not.toHaveBeenCalled();
      expect((Swal.fire as any).calls.mostRecent().args[0].text).toContain('Optometría');
    });

    it('un examen NO APTO marcado antes de cargar propone el concepto NO APTO al cargar', async () => {
      const docs = prepararCarga();
      const arr = comp.formGroup3.get('selectedExamsArray') as any;
      arr.at(0).get('aptoStatus').setValue('APTO');
      arr.at(1).markAsDirty();
      arr.at(1).get('aptoStatus').setValue('NO APTO');
      expect(comp.formGroup3.get('concepto')!.value).toBeNull(); // aún sin PDF
      await comp.cargarExamen();
      expect(docs.guardarDocumento).toHaveBeenCalled();
      expect(comp.formGroup3.get('concepto')!.value).toBe('NO_APTO');
    });

    it('el soporte cargado queda con el resultado de cada examen y la tarjeta lo muestra', async () => {
      const docs = prepararCarga();
      const arr = comp.formGroup3.get('selectedExamsArray') as any;
      arr.at(0).get('aptoStatus').setValue('APTO');
      arr.at(1).get('aptoStatus').setValue('NO APTO');
      await comp.cargarExamen();
      const titulo: string = docs.guardarDocumento.calls.mostRecent().args[0];
      expect(titulo).toContain('[Audiometría=APTO; Optometría=NO APTO]');
      expect(titulo.endsWith('.pdf')).toBeTrue();
      const tarjeta = { id: 777, title: titulo } as any;
      expect(comp.resultadosDoc(tarjeta)).toEqual([
        { examen: 'Audiometría', resultado: 'APTO' },
        { examen: 'Optometría', resultado: 'NO APTO' },
      ]);
      expect(comp.nombreDoc(tarjeta)).toBe('EXAMENES_MEDICOS_100_20261015.pdf');
    });

    it('el diálogo de identidad ES la confirmación: dice de quién debe ser y qué va a pasar', async () => {
      prepararCarga();
      const arr = comp.formGroup3.get('selectedExamsArray') as any;
      arr.at(0).get('aptoStatus').setValue('APTO');
      arr.at(1).get('aptoStatus').setValue('APTO');
      comp.candidatoSeleccionado.set({ ...conProceso({}), primer_nombre: 'ANA', primer_apellido: 'GÓMEZ' });
      await comp.cargarExamen();
      const dialogos = (Swal.fire as any).calls.all().map((c: any) => c.args[0])
        .filter((a: any) => a?.cancelButtonText === 'Cambiar archivo');
      expect(dialogos.length).withContext('una sola confirmación antes de subir').toBe(1);
      expect(dialogos[0].html).toContain('ANA GÓMEZ');
      expect(dialogos[0].html).toContain('CC 100');
      expect(dialogos[0].html).toContain('quedan sin PDF');
      expect(dialogos[0].focusCancel).toBeTrue();
    });

    it('si el examen parece de otra persona y se elige «Cambiar archivo», no sube nada', async () => {
      const docs = prepararCarga();
      identidad('NO_COINCIDE');
      (Swal.fire as any).and.callFake((o: any) => Promise.resolve({ isConfirmed: o?.cancelButtonText !== 'Cambiar archivo' }));
      const arr = comp.formGroup3.get('selectedExamsArray') as any;
      arr.at(0).get('aptoStatus').setValue('APTO');
      arr.at(1).get('aptoStatus').setValue('APTO');
      await comp.cargarExamen();
      expect(docs.guardarDocumento).not.toHaveBeenCalled();
    });

    it('un examen de otra persona no se carga ni confirmando (bloqueo sin salida)', async () => {
      const docs = prepararCarga();
      identidad('NO_COINCIDE');
      const arr = comp.formGroup3.get('selectedExamsArray') as any;
      arr.at(0).get('aptoStatus').setValue('APTO');
      arr.at(1).get('aptoStatus').setValue('APTO');
      await comp.cargarExamen();
      expect(docs.guardarDocumento).not.toHaveBeenCalled();
      const bloqueo = (Swal.fire as any).calls.all().map((c: any) => c.args[0]).find((o: any) => o?.icon === 'error');
      expect(bloqueo.title).toContain('NO se puede cargar');
      expect(bloqueo.showCancelButton).toBeFalsy();
    });

    it('la fecha leída del certificado llena «Fecha realización» si estaba vacía', async () => {
      prepararCarga();
      identidad('COINCIDE', { nombre_encontrado: true, fecha_examen: '2026-11-10', fecha_origen: 'EXAMEN', temporales: ['APOYO_LABORAL'] });
      const arr = comp.formGroup3.get('selectedExamsArray') as any;
      arr.at(0).get('aptoStatus').setValue('APTO');
      arr.at(1).get('aptoStatus').setValue('APTO');
      await comp.cargarExamen();
      expect(comp.formGroup3.get('fechaExamen')!.value).toBe('2026-11-10');
      expect(comp.formGroup3.get('fechaExamen')!.dirty).toBeTrue();
      expect(comp.avisoFechaLeida()?.alerta).toBeFalse();
    });

    it('si ms-documents rechaza el examen al registrarlo (409) no se enlaza al proceso', async () => {
      prepararCarga();
      const api = identidad();
      api.registrar.and.returnValue(throwError(() => ({ status: 409,
        error: { codigo: 'EXAMEN_NO_ES_DE_LA_PERSONA', detail: 'Ni la cédula ni el nombre aparecen.' } })));
      const arr = comp.formGroup3.get('selectedExamsArray') as any;
      arr.at(0).get('aptoStatus').setValue('APTO');
      arr.at(1).get('aptoStatus').setValue('APTO');
      await comp.cargarExamen();
      const enlaces = registro.updateProcesoByDocumento.calls.all()
        .filter((c: any) => c.args[0]?.examen_medico?.documento_id === 777);
      expect(enlaces.length).toBe(0);
    });

    it('cargado pese a la alerta, la justificación queda registrada con el documento', async () => {
      prepararCarga();
      const api = identidad('NO_VERIFICABLE');
      (Swal.fire as any).and.callFake((o: any) => Promise.resolve(o?.cancelButtonText === 'Cambiar archivo'
        ? { isConfirmed: true, value: 'es un escaneo, revisé la cédula' } : { isConfirmed: true }));
      const arr = comp.formGroup3.get('selectedExamsArray') as any;
      arr.at(0).get('aptoStatus').setValue('APTO');
      arr.at(1).get('aptoStatus').setValue('APTO');
      await comp.cargarExamen();
      expect(api.registrar).toHaveBeenCalledWith(777, jasmine.stringContaining('es un escaneo, revisé la cédula'));
      expect(api.registrar.calls.mostRecent().args[1]).toContain('no se pudo leer');
    });

    it('un soporte viejo sin resultados en el título usa lo guardado si es el enlazado al proceso', () => {
      comp.candidatoSeleccionado.set(conProceso({ examen_medico: {
        documento_id: 50, examenes: '["Ingreso"]', resultados: '[{"aptoStatus":"APTO"}]' } }));
      expect(comp.resultadosDoc({ id: 50, title: 'EXAMENES.pdf' } as any))
        .toEqual([{ examen: 'Ingreso', resultado: 'APTO' }]);
      expect(comp.resultadosDoc({ id: 51, title: 'OTRO.pdf' } as any)).toEqual([]);
    });

    it('«Cargar examen» sin los obligatorios no sube nada', async () => {
      const docs = TestBed.inject(GestionDocumentalService) as any;
      spyOn(docs, 'guardarDocumento').and.callThrough();
      spyOn(Swal, 'fire').and.returnValue(Promise.resolve({ isConfirmed: true } as any));
      comp.candidatoSeleccionado.set(conProceso({}));
      await comp.cargarExamen();
      expect(docs.guardarDocumento).not.toHaveBeenCalled();
      expect(registro.updateProcesoByDocumento).not.toHaveBeenCalled();
    });

    it('el guardado del formulario no manda concepto si el examen no está cargado', async () => {
      comp.candidatoSeleccionado.set(conProceso({}));
      comp.formGroup3.get('ips')!.setValue('IPS X');
      comp.formGroup3.get('selectedExams')!.setValue(['Audiometría']);
      comp.formGroup3.get('concepto')!.markAsDirty();
      comp.formGroup3.get('concepto')!.setValue('APTO');
      await comp.imprimirSaludOcupacional({ silencioso: true });
      const body: any = registro.updateProcesoByDocumento.calls.mostRecent().args[0];
      expect('concepto' in body.examen_medico).toBeFalse();
    });

    it('con el examen cargado, elegir el concepto lo manda y no sube documentos', async () => {
      const docs = TestBed.inject(GestionDocumentalService) as any;
      spyOn(docs, 'guardarDocumento').and.callThrough();
      comp.candidatoSeleccionado.set(conProceso({ examen_medico: { documento_id: 900 } }));
      comp.formGroup3.get('ips')!.setValue('IPS X');
      comp.formGroup3.get('selectedExams')!.setValue(['Audiometría']);
      comp.onFileSelected({ target: { files: [pdf()], value: 'x' } }, 0);
      comp.formGroup3.get('concepto')!.markAsDirty();
      comp.formGroup3.get('concepto')!.setValue('APTO');
      await comp.imprimirSaludOcupacional({ silencioso: true });
      const body: any = registro.updateProcesoByDocumento.calls.mostRecent().args[0];
      expect(body.examen_medico.concepto).toBe('APTO');
      expect(docs.guardarDocumento).not.toHaveBeenCalled();
    });
  });

  describe('borrado de un proceso del historial', () => {

    it('manda el id de ESA fila, no el del más reciente', fakeAsync(() => {
      comp.candidatoSeleccionado.set({ numero_documento: '1082490391' } as any);

      comp.eliminarProcesoDelHistorial({ id: 39389 });
      tick();

      expect(registro.eliminarProceso).toHaveBeenCalled();
      const [doc, opts] = registro.eliminarProceso.calls.mostRecent().args as any[];
      expect(doc).toBe('1082490391');
      expect(opts.procesoId).toBe(39389);
    }));

    it('devuelve true cuando borró, para que la tabla quite la fila', fakeAsync(() => {
      comp.candidatoSeleccionado.set({ numero_documento: '1' } as any);

      let resultado: boolean | undefined;
      comp.eliminarProcesoDelHistorial({ id: 1 }).then(r => resultado = r);
      tick();

      expect(resultado).toBeTrue();
    }));

    it('sin confirmar no llama al backend', fakeAsync(() => {
      dialog.open.and.returnValue({ afterClosed: () => of(false) } as any);
      comp.candidatoSeleccionado.set({ numero_documento: '1' } as any);

      comp.eliminarProcesoDelHistorial({ id: 1 });
      tick();

      expect(registro.eliminarProceso).not.toHaveBeenCalled();
    }));

    it('sin cédula no hace nada', fakeAsync(() => {
      comp.candidatoSeleccionado.set(null as any);
      comp.numeroDocumento = '';

      let resultado: boolean | undefined;
      comp.eliminarProcesoDelHistorial({ id: 1 }).then(r => resultado = r);
      tick();

      expect(resultado).toBeFalse();
      expect(registro.eliminarProceso).not.toHaveBeenCalled();
    }));

    it('un error del backend devuelve false y no rompe la pantalla', fakeAsync(() => {
      registro.eliminarProceso.and.returnValue(
        throwError(() => ({ status: 500, error: { detail: 'falló' } })));
      comp.candidatoSeleccionado.set({ numero_documento: '1' } as any);

      let resultado: boolean | undefined;
      comp.eliminarProcesoDelHistorial({ id: 1 }).then(r => resultado = r);
      tick();

      expect(resultado).toBeFalse();
    }));
  });
  describe('contrato activo en detalle (banner y pill, novedad 2026-11-10)', () => {
    const conContrato = {
      numero_documento: '100', tipo_doc: 'CC',
      entrevistas: [{ id: 1, proceso: {
        id: 50000, contratado: true,
        contrato: {
          fecha_ingreso: '2025-03-01', ccentro_de_costos: 'TIKIYA', codigo_contrato: 'AL-55',
          temporal: 'AL', empresa_usuaria: 'FLORES X', contrato_activo: true,
        },
      } }],
    };

    it('el banner dice finca, ingreso, código, temporal y empresa', () => {
      comp.candidatoSeleccionado.set(conContrato as any);
      expect(comp.lineaContratoBanner())
        .toBe('Finca: TIKIYA · Ingreso: 01/03/2025 · Código: AL-55 · APOYO LABORAL · Empresa usuaria: FLORES X');
    });

    it('el tooltip del pill lo trae una cosa por línea y sigue ofreciendo la baja', () => {
      comp.candidatoSeleccionado.set(conContrato as any);
      const t = comp.tooltipContratoPill();
      expect(t).toContain('Finca: TIKIYA');
      expect(t).toContain('Fecha de ingreso: 01/03/2025');
      expect(t).toContain('Documentos: Firmados');
      expect(t).toContain('dar de baja');
    });

    it('sin contrato activo no hay detalle', () => {
      comp.candidatoSeleccionado.set({ numero_documento: '1', entrevistas: [] } as any);
      expect(comp.detalleContrato()).toBeNull();
      expect(comp.lineaContratoBanner()).toBe('');
    });
  });

  describe('Finalizar contratación: ARL del proceso contra el ingreso (novedad 2026-11-10)', () => {
    const conArl = (fechaArl: string | null) => ({
      numero_documento: '100', tipo_doc: 'CC',
      entrevistas: [{ id: 1, oficina: 'FACA', proceso: {
        id: 320500, contratado: true, created_at: '2026-11-03T13:00:00Z',
        arl: fechaArl ? { fecha_inicio_afiliacion: fechaArl, arl_nombre: 'SURA', documento_id: 9 } : null,
        arl_bloqueo: { aplica: true },
        contrato: { fecha_ingreso: '2026-11-05', contrato_activo: true },
      } }],
    });
    let finalizar: jasmine.Spy;
    let respuestaArl: boolean;

    beforeEach(() => {
      finalizar = jasmine.createSpy('finalizarContratacion').and.returnValue(of({ documentos: {}, totales: {} }));
      (comp as any).reportesSvc = { finalizarContratacion: finalizar };
      spyOn(comp, 'usuarioActual').and.returnValue('ANA');
      // Excel del portal con la cédula y la fecha de ingreso: ese cruce sale bien.
      comp.arlIndex.set({
        porCedula: new Map([['100', [new Date(2026, 10, 5)]]]),
        textoPorCedula: new Map([['100', ['05/11/2026']]]),
        nombreArchivo: 'arl.xlsx', totalFilas: 1,
      });
      respuestaArl = false;
      spyOn(Swal, 'fire').and.callFake(((o: any) => Promise.resolve({
        isConfirmed: o?.cancelButtonText === 'Corregir' ? respuestaArl : true,
      })) as any);
      spyOn(Swal, 'close');
    });

    const avisoArl = () => (Swal.fire as any).calls.all().map((c: any) => c.args[0])
      .find((a: any) => a?.cancelButtonText === 'Corregir');

    it('fecha distinta: aviso rojo con las dos fechas y «Corregir» por defecto; no finaliza', async () => {
      comp.candidatoSeleccionado.set(conArl('2026-11-03') as any);
      await comp.finalizarContratacion();
      const a = avisoArl();
      expect(a).toBeTruthy();
      expect(a.icon).toBe('error');
      expect(a.html).toContain('La ARL inicia el 03/11/2026 y el contrato ingresa el 05/11/2026.');
      expect(a.focusCancel).toBeTrue();
      expect(a.confirmButtonText).toBe('Finalizar de todas formas');
      expect(finalizar).not.toHaveBeenCalled();
    });

    it('«Finalizar de todas formas» sigue con la finalización', async () => {
      respuestaArl = true;
      comp.candidatoSeleccionado.set(conArl('2026-11-03') as any);
      await comp.finalizarContratacion();
      expect(finalizar).toHaveBeenCalled();
    });

    it('sin certificado de la ARL no avisa y finaliza (no es obligatorio desde 2026-11-11)', async () => {
      comp.candidatoSeleccionado.set(conArl(null) as any);
      await comp.finalizarContratacion();
      expect(avisoArl()).toBeUndefined();
      expect(finalizar).toHaveBeenCalled();
    });

    it('con la misma fecha no hay aviso y finaliza', async () => {
      comp.candidatoSeleccionado.set(conArl('2026-11-05') as any);
      await comp.finalizarContratacion();
      expect(avisoArl()).toBeUndefined();
      expect(finalizar).toHaveBeenCalled();
    });
  });
});
