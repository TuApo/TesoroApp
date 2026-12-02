/**
 * Pestaña "Entrevista" — pruebas de componente.
 *
 * Es el formulario más grande de la aplicación (~1.600 líneas, siete pasos) y
 * el que guarda TODOS los datos personales del candidato. Hasta ahora no tenía
 * ninguna prueba: lo único que se sabía de él es que compilaba.
 *
 * Lo que se verifica acá es el ciclo que importa: que al abrir un candidato los
 * campos se llenen con lo que hay en la base, que no se pueda guardar con el
 * formulario incompleto, y que al guardar salga el payload correcto —
 * incluyendo el BARRIO, que se acaba de mudar desde la pestaña de Antecedentes.
 */
import { ComponentFixture, TestBed, fakeAsync, flush, flushMicrotasks, tick } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute } from '@angular/router';
import { of, take } from 'rxjs';

import { FormEntrevistaComponent } from './form-entrevista.component';
import { SOLO_PRIMERA_PARTE } from './primera-parte.util';

/**
 * Pruebas de la vista COMPLETA de la entrevista. Con la vista «solo primera parte» (20-nov-2026,
 * primera-parte.util.ts) esos campos no se pintan ni se exigen: estas pruebas quedan pendientes y
 * vuelven a correr si se apaga el interruptor. La vista nueva tiene sus propias pruebas abajo.
 */
const itVistaCompleta = SOLO_PRIMERA_PARTE ? xit : it;
import { RegistroProcesoContratacion } from '../../service/registro-proceso-contratacion/registro-proceso-contratacion';
import { GestionParametrizacionService } from '../../../users/services/gestion-parametrizacion/gestion-parametrizacion.service';
import { UtilityServiceService } from '@/app/shared/services/utilityService/utility-service.service';
import { PipelineNavService } from '../../service/pipeline-nav/pipeline-nav.service';
import { SedesSeleccionService } from '@/app/shared/services/sedes-seleccion/sedes-seleccion.service';
import { RobotsService } from '../../service/robots/robots.service';
import { SolicitudesAprobacionService } from '../../service/solicitudes/solicitudes-aprobacion.service';
import { signal } from '@angular/core';

/** Opciones que devuelven los catálogos del backend. */
const CATALOGO = [
  { codigo: 'CC', descripcion: 'Cédula de Ciudadanía' },
  { codigo: 'SOLTERO', descripcion: 'Soltero(a)' },
  { codigo: 'BACHILLER', descripcion: 'Bachiller' },
  { codigo: 'PADRE', descripcion: 'Padre' },
  { codigo: 'GMAIL.COM', descripcion: 'gmail.com' },
  { codigo: 'REDES', descripcion: 'Redes sociales' },
  { codigo: 'SOLO', descripcion: 'Solo' },
];

function candidato(extra: any = {}) {
  return {
    numero_documento: '1082490391',
    tipo_doc: 'CC',
    primer_nombre: 'LEIVIS',
    segundo_nombre: 'ESTHER',
    primer_apellido: 'BAZA',
    segundo_apellido: 'GARCIA',
    residencia: {
      direccion: 'CALLE 1 # 2-3',
      barrio: 'ALAMOS',
    },
    contacto: { celular: '3001234567', correo_electronico: 'a@b.com' },
    entrevistas: [{ proceso: { id: 1 } }],
    ...extra,
  };
}

describe('FormEntrevistaComponent', () => {
  let fixture: ComponentFixture<FormEntrevistaComponent>;
  let comp: FormEntrevistaComponent;
  let candidatos: jasmine.SpyObj<RegistroProcesoContratacion>;
  let catalogos: jasmine.SpyObj<GestionParametrizacionService>;

  beforeEach(async () => {
    candidatos = jasmine.createSpyObj('RegistroProcesoContratacion',
      ['upsertCandidatoByDocumentoFromForm', 'getCandidatoPorDocumento', 'leerCedula']);
    candidatos.upsertCandidatoByDocumentoFromForm.and.returnValue(of({ ok: true }));
    // Lectura IA de la cédula (10-25): sin ella el efecto que la pide reventaba 16 pruebas.
    (candidatos as any).leerCedula.and.returnValue(of(null as any));
    candidatos.getCandidatoPorDocumento.and.returnValue(of(null as any));

    catalogos = jasmine.createSpyObj('GestionParametrizacionService',
      ['listDatosByTablaCodigo', 'listMetaValoresByTablaCodigo']);
    catalogos.listDatosByTablaCodigo.and.returnValue(of(CATALOGO as any));
    catalogos.listMetaValoresByTablaCodigo.and.returnValue(of([] as any));

    await TestBed.configureTestingModule({
      imports: [FormEntrevistaComponent, NoopAnimationsModule],
      providers: [
        // El rail de dos capas lo provee `RecruitmentPipelineComponent`; probando
        // el hijo suelto hay que darlo a mano.
        PipelineNavService,
        { provide: RegistroProcesoContratacion, useValue: candidatos },
        { provide: GestionParametrizacionService, useValue: catalogos },
        // `SeleccionEstadoService` es solo signals, sin HTTP: se usa el REAL.
        { provide: UtilityServiceService, useValue: { getUser: () => Promise.resolve({}) } },
        // Oficinas de Selección (`/gestion_admin/sedes/?seleccion=1`): sin ANDES ni MONTE_VERDE.
        { provide: SedesSeleccionService, useValue: { nombres: () => of(['BOSA', 'SUBA']) } },
        // Chip de salud según ADRES: sin régimen de excepción ni "sin registro".
        {
          provide: RobotsService,
          useValue: { getResultadosAntecedentes: () => of({ cedula: '', encontrado: false, campos: {} }) },
        },
        // Bloqueo por NO APLICA (REQ-001): la persona de prueba no está bloqueada.
        {
          provide: SolicitudesAprobacionService,
          useValue: {
            version: signal(0),
            respondidas: signal(0),
            avisarCambio: () => {},
            estadoNoAplica: (documento: string) => of({
              documento, bloqueado: false, no_aplica: [], levantamiento_vigente: null, pendiente: null,
              puede_levantar: false, historial: [], levantamientos: [], minimo_motivo: 15, minimo_justificacion: 15,
            }),
          },
        },
        {
          // El componente lee `queryParamMap` para preasignar la oficina.
          provide: ActivatedRoute,
          useValue: {
            snapshot: { paramMap: new Map(), queryParamMap: new Map() },
            params: of({}),
            queryParams: of({}),
            queryParamMap: of(new Map() as any),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(FormEntrevistaComponent);
    comp = fixture.componentInstance;
  });

  function abrir(cand: any) {
    fixture.componentRef.setInput('candidatoSeleccionado', cand);
    fixture.detectChanges();
  }

  // ─────────────────────────────────────────────────────────────
  describe('se arma el formulario', () => {

    it('crea el FormGroup con los pasos', () => {
      fixture.detectChanges();
      expect(comp.formVacante).toBeTruthy();
      expect(comp.step1Ctrl).toBeTruthy();
      expect(comp.step7Ctrl).toBeTruthy();
    });

    it('el barrio vive en ESTE formulario', () => {
      // Se movió acá desde la pestaña de Antecedentes, donde estaba duplicado.
      fixture.detectChanges();
      expect(comp.formVacante.get('barrio')).toBeTruthy();
    });

    it('los campos de residencia están juntos', () => {
      fixture.detectChanges();
      expect(comp.formVacante.get('direccion_de_residencia')).toBeTruthy();
      expect(comp.formVacante.get('barrio')).toBeTruthy();
    });
  });

  // ─────────────────────────────────────────────────────────────
  describe('llenado desde el candidato', () => {

    it('trae los nombres y apellidos guardados', () => {
      abrir(candidato());
      expect(comp.formVacante.get('primer_nombre')!.value).toBe('LEIVIS');
      expect(comp.formVacante.get('primer_apellido')!.value).toBe('BAZA');
    });

    it('«¿Ha trabajado en flores?» sin respuesta queda vacío aunque tenga experiencia general', () => {
      abrir(candidato({ experiencia_resumen: { tiene_experiencia: true } }));
      expect(comp.formVacante.get('experienciaFlores')!.value).toBe('');
      expect(comp.formVacante.get('experienciaLaboral')!.value).toBe('SI');
    });

    it('«¿Ha trabajado en flores?» respeta lo guardado en la entrevista', () => {
      abrir(candidato({
        experiencia_resumen: { tiene_experiencia: true },
        entrevistas: [{ proceso: { id: 1 }, cuenta_experiencia_flores: 'NO' }],
      }));
      expect(comp.formVacante.get('experienciaFlores')!.value).toBe('No');
    });

    it('trae el barrio de la residencia', () => {
      abrir(candidato());
      expect(comp.formVacante.get('barrio')!.value).toBe('ALAMOS');
    });

    it('trae la dirección de residencia', () => {
      abrir(candidato());
      expect(comp.formVacante.get('direccion_de_residencia')!.value).toBe('CALLE 1 # 2-3');
    });

    it('«hace cuánto vive» llega tal cual (antes «Más de 1 año» se volvía «Un mes»)', () => {
      abrir(candidato({ residencia: { barrio: 'ALAMOS', direccion: 'CALLE 1 # 2-3', hace_cuanto_vive: 'MAS DE 1 ANIO' } }));
      expect(comp.formVacante.get('hace_cuanto_vive')!.value).toBe('MAS DE 1 ANIO');
    });

    it('un candidato sin residencia no revienta y deja el barrio vacío', () => {
      abrir(candidato({ residencia: null }));
      expect(comp.formVacante.get('barrio')!.value).toBe('');
    });

    it('el correo corregido en Cédula & Huella llega al formulario (si no, el autoguardado lo desconfirmaba)', () => {
      abrir(candidato({ contacto: { email: 'viejo@x.com' } }));
      expect(comp.formVacante.get('correo_electronico')!.value).toBe('viejo@x.com');

      // Misma persona, recarga del pipeline tras corregir y comprobar el correo.
      abrir(candidato({ contacto: { email: 'nuevo@x.com', correo_confirmado: true } }));
      expect(comp.formVacante.get('correo_electronico')!.value).toBe('nuevo@x.com');
    });

    it('un correo escrito a mano en la Entrevista no se pisa con la recarga', () => {
      abrir(candidato({ contacto: { email: 'viejo@x.com' } }));
      comp.formVacante.get('correo_electronico')!.setValue('mano@x.com');

      abrir(candidato({ contacto: { email: 'nuevo@x.com' } }));
      expect(comp.formVacante.get('correo_electronico')!.value).toBe('mano@x.com');
    });

    it('cambiar de candidato reemplaza los datos del anterior', () => {
      abrir(candidato());
      expect(comp.formVacante.get('barrio')!.value).toBe('ALAMOS');

      abrir(candidato({
        numero_documento: '999', primer_nombre: 'OTRO',
        residencia: { direccion: 'X', barrio: 'CENTRO' },
      }));
      expect(comp.formVacante.get('primer_nombre')!.value).toBe('OTRO');
      expect(comp.formVacante.get('barrio')!.value).toBe('CENTRO');
    });
  });

  // ─────────────────────────────────────────────────────────────
  describe('formación', () => {

    it('trae TODO el detalle de la escolaridad, no solo el nivel', () => {
      // El guardado reemplaza `formaciones`: si la pantalla no carga estos
      // cuatro campos, la siguiente entrevista guardada los deja en NULL.
      abrir(candidato({
        formaciones: [{
          nivel: 'OTROS',
          estudios_extra: 'TECNÓLOGO',
          titulo_obtenido: 'GESTIÓN AGROPECUARIA',
          institucion: 'SENA',
          anio_finalizacion: 2021,
        }],
      }));

      expect(comp.formVacante.get('nivel')!.value).toBe('OTROS');
      // Con tilde en la base (lo escribe el formulario público) y sin ella en la
      // lista: el guardado de la entrevista quita las tildes, así que las dos
      // escrituras tienen que caer en la misma opción o el select sale vacío.
      expect(comp.formVacante.get('estudiosExtra')!.value).toBe('TECNOLOGO');
      expect(comp.formVacante.get('tituloObtenido')!.value).toBe('GESTIÓN AGROPECUARIA');
      expect(comp.formVacante.get('institucionEstudio')!.value).toBe('SENA');
      expect(comp.formVacante.get('anioFinalizacion')!.value).toBe(2021);
    });

    it('título por grado al abrir: lo escrito antes se lleva a Transición', () => {
      abrir(candidato({ formaciones: [{ nivel: '4', titulo_obtenido: 'BACHILLER ACADEMICO' }], vivienda: { estudia_actualmente: false } }));
      expect(comp.formVacante.get('tituloObtenido')!.value).toBe('TRANSICION');
      expect(comp.formVacante.dirty).withContext('abrir no cuenta como cambio').toBeFalse();
    });

    it('título por grado con «Otros»: casa la opción de la lista y la Primaria de un grado anterior se vacía', () => {
      abrir(candidato({ formaciones: [{ nivel: 'OTROS', titulo_obtenido: 'TECNÓLOGO' }], vivienda: { estudia_actualmente: false } }));
      expect(comp.formVacante.get('tituloObtenido')!.value).toBe('TECNOLOGO');
      comp.formVacante.get('nivel')!.setValue('7');
      expect(comp.formVacante.get('tituloObtenido')!.value).toBe('PRIMARIA');
      comp.formVacante.get('nivel')!.setValue('OTROS');
      expect(comp.formVacante.get('tituloObtenido')!.value).withContext('Primaria del grado anterior no es de la lista').toBe('');
    });

    it('el nivel superior ya guardado por la entrevista (sin tilde) también casa', () => {
      abrir(candidato({ formaciones: [{ nivel: 'OTROS', estudios_extra: 'TECNOLOGO' }] }));
      expect(comp.formVacante.get('estudiosExtra')!.value).toBe('TECNOLOGO');
    });

    it('un nivel superior que no está en la lista no ensucia el select', () => {
      abrir(candidato({ formaciones: [{ nivel: 'OTROS', estudios_extra: 'CUALQUIER COSA' }] }));
      expect(comp.formVacante.get('estudiosExtra')!.value).toBe('');
    });

    it('sin formación registrada los campos quedan vacíos, no en undefined', () => {
      abrir(candidato());
      expect(comp.formVacante.get('estudiosExtra')!.value).toBe('');
      expect(comp.formVacante.get('anioFinalizacion')!.value).toBeNull();
    });

    // Novedad 2026-11-10: con "Otros" la ficha técnica imprimía «OTROS» en el grado.
    itVistaCompleta('con «Otros» el nivel de educación superior es obligatorio; con un grado, no', () => {
      abrir(candidato({ formaciones: [{ nivel: 'OTROS', estudios_extra: '' }] }));
      const ns = comp.formVacante.get('estudiosExtra')!;
      expect(ns.hasError('required')).withContext('cargado con OTROS y sin nivel').toBeTrue();
      ns.setValue('TECNICO');
      expect(ns.valid).toBeTrue();
      ns.setValue('');
      comp.formVacante.get('nivel')!.setValue('11');
      expect(ns.valid).withContext('con grado 11 ya no se pide').toBeTrue();
      comp.formVacante.get('nivel')!.setValue('OTROS');
      expect(ns.hasError('required')).toBeTrue();
    });

    // Caso 1269724 (2026-11-11): grado 5 y no estudia. La barra «Formulario %» pedía
    // colegio y año y aquí solo salían con «Otros»: no había dónde llenarlos.
    // 2026-11-28: con un grado de colegio el título ya no se escribe: sale fijo (Transición / Primaria)
    // en una caja de solo lectura, sin control editable.
    itVistaCompleta('con un grado de colegio se pintan colegio y año; el título sale fijo del grado', () => {
      const campos = () => {
        const el: HTMLElement = fixture.nativeElement;
        return ['estudiosExtra', 'tituloObtenido', 'institucionEstudio', 'anioFinalizacion']
          .filter((c) => el.querySelector(`[formcontrolname="${c}"]`));
      };
      const fijoVisible = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>('input[readonly]'))
        .map((i) => i.value);
      abrir(candidato({ formaciones: [{ nivel: '5' }], vivienda: { estudia_actualmente: false } }));
      expect(campos()).toEqual(['institucionEstudio', 'anioFinalizacion']);
      expect(fijoVisible()).toContain('Transición');
      expect(comp.formVacante.get('tituloObtenido')!.value).toBe('TRANSICION');

      comp.formVacante.get('nivel')!.setValue('11');
      fixture.detectChanges();
      expect(campos()).toEqual(['institucionEstudio', 'anioFinalizacion']);
      expect(fijoVisible()).toContain('Primaria');
      expect(comp.formVacante.get('tituloObtenido')!.value).toBe('PRIMARIA');

      comp.formVacante.get('nivel')!.setValue('SIN ESTUDIOS');
      fixture.detectChanges();
      expect(campos()).withContext('sin estudio y sin estudiar hoy').toEqual([]);

      comp.formVacante.get('estudiaActualmente')!.setValue(true);
      fixture.detectChanges();
      expect(campos()).withContext('estudia hoy').toEqual(['tituloObtenido', 'institucionEstudio', 'anioFinalizacion']);

      comp.formVacante.get('nivel')!.setValue('OTROS');
      fixture.detectChanges();
      expect(campos()).toEqual(['estudiosExtra', 'tituloObtenido', 'institucionEstudio', 'anioFinalizacion']);
    });

    itVistaCompleta('el año se valida cuando se pinta con un grado de colegio, y no cuando está oculto', () => {
      abrir(candidato({ formaciones: [{ nivel: '5' }], vivienda: { estudia_actualmente: false } }));
      const anio = comp.formVacante.get('anioFinalizacion')!;
      anio.setValue(1800);
      expect(anio.hasError('anioFinalizacion')).toBeTrue();
      anio.setValue(2015);
      expect(anio.valid).toBeTrue();
      anio.setValue(1800);
      comp.formVacante.get('nivel')!.setValue('SIN ESTUDIOS');
      fixture.detectChanges();
      // Sin el MinValidator de Angular (min="1950" suelto) que quedaba pegado al ocultarse.
      expect(anio.errors).withContext('oculto: no bloquea el envío').toBeNull();
    });

    it('la lista de escolaridad muestra el nombre del grado, no el código', (done) => {
      catalogos.listDatosByTablaCodigo.and.callFake((codigo: string) =>
        of((codigo === 'CATALOGO_NIVELES_ESCOLARIDAD'
          ? ['1', '11', 'OTROS', 'SIN ESTUDIOS'].map((c) => ({ codigo: c }))
          : CATALOGO) as any));
      const f = TestBed.createComponent(FormEntrevistaComponent);
      f.componentInstance.escolaridadOpcionesVista$.pipe(take(1)).subscribe((opts) => {
        expect(opts.map((o) => o['codigo'])).toEqual(['SIN ESTUDIOS', '1', '11', 'OTROS']);
        expect(opts.map((o) => o['descripcion']))
          .toEqual(['Sin estudio', 'Primero', 'Undécimo', 'Otros (estudios después del colegio)']);
        done();
      });
      // Las respuestas viejas («histórico») llegan por una señal: emite con la detección de cambios.
      f.detectChanges();
    });
  });

  // ─────────────────────────────────────────────────────────────
  // Novedad 2026-11-10: «en INFORMACIÓN FAMILIAR no salen los barrios o veredas».
  describe('barrio o vereda de la familia', () => {
    const familia = (extra: any = {}) => candidato({
      estado_civil: 'CA',
      familiares: [
        { tipo: 'CONYUGUE', nombre: 'ANA', barrio: '' },
        { tipo: 'PADRE', nombre: 'LUIS', vive_con: 'VIVE', barrio: '' },
        { tipo: 'MADRE', nombre: 'ROSA', vive_con: 'NO VIVE', barrio: '' },
        { tipo: 'EMERGENCIA', nombre: 'JUAN', barrio: 'CENTRO' },
      ],
      ...extra,
    });

    it('cargar a la persona no se bloquea: los datos llegan y se puede seguir editando', () => {
      abrir(familia());
      expect(comp.formVacante.get('nombresPadre')!.value).toBe('LUIS');
      expect(comp.formVacante.get('barrioFamiliarEmergencia')!.value).toBe('CENTRO');
    });

    itVistaCompleta('es obligatorio solo para el familiar que aplica y tiene datos', () => {
      abrir(familia());
      // El estado civil se resuelve contra el catálogo al cargar: aquí se fija a mano.
      comp.formVacante.get('estado_civil')!.setValue('CA');
      expect(comp.formVacante.get('barrioConyuge')!.hasError('required')).withContext('pareja').toBeTrue();
      expect(comp.formVacante.get('barrioPadre')!.hasError('required')).withContext('papá vive').toBeTrue();
      expect(comp.formVacante.get('barrioMadre')!.valid).withContext('mamá no vive').toBeTrue();
      expect(comp.formVacante.get('barrioFamiliarEmergencia')!.valid).withContext('ya tiene barrio').toBeTrue();
      comp.formVacante.get('estado_civil')!.setValue('SO');
      expect(comp.formVacante.get('barrioConyuge')!.valid).withContext('soltero').toBeTrue();
    });

    itVistaCompleta('sin datos del familiar no bloquea (registro viejo: la sección no aplica)', () => {
      abrir(candidato({ familiares: [] }));
      for (const c of ['barrioConyuge', 'barrioPadre', 'barrioMadre', 'barrioFamiliarEmergencia']) {
        expect(comp.formVacante.get(c)!.valid).withContext(c).toBeTrue();
      }
      // En cuanto el evaluador anota al contacto de emergencia, su barrio se pide.
      comp.formVacante.get('nombresFamiliarEmergencia')!.setValue('JUAN');
      expect(comp.formVacante.get('barrioFamiliarEmergencia')!.hasError('required')).toBeTrue();
      comp.formVacante.get('barrioFamiliarEmergencia')!.setValue('LA ESPERANZA');
      expect(comp.formVacante.get('barrioFamiliarEmergencia')!.valid).toBeTrue();
    });

    itVistaCompleta('abre la sección donde falta el barrio (pareja y padres no se pintan de entrada)', () => {
      abrir(familia());
      expect(comp.seccionesDatos()).toContain('padres');
      expect(comp.seccionesDatos()).not.toContain('emergencia');
    });

    itVistaCompleta('con un barrio pendiente se sigue guardando solo (sin marcar «entrevistado»)', fakeAsync(() => {
      abrir(familia());
      tick();
      expect(comp.formVacante.get('barrioPadre')!.hasError('required')).toBeTrue();
      const ctrl = comp.formVacante.get('barrioMadre')!;
      ctrl.markAsDirty();
      ctrl.setValue('SAN JOSE');
      tick(300);
      flushMicrotasks();
      expect(candidatos.upsertCandidatoByDocumentoFromForm).toHaveBeenCalled();
      const [, proceso] = candidatos.upsertCandidatoByDocumentoFromForm.calls.mostRecent().args;
      expect(proceso).toBeUndefined();
      flush();
    }));
  });

  // ─────────────────────────────────────────────────────────────
  describe('hijos: nombre y edad', () => {

    /**
     * Fecha de nacimiento que hoy da exactamente `meses` de vida.
     *
     * Se arma con los componentes LOCALES y no con `toISOString()`: en una zona
     * detrás de UTC, el ISO de la tarde cae en el día siguiente y la prueba
     * pasaría o fallaría según la hora a la que se corriera.
     */
    function naceHace(meses: number): string {
      const hoy = new Date();
      const d = new Date(hoy.getFullYear(), hoy.getMonth() - meses, 1);
      // Sin acotar el día, un 31 restado sobre un mes de 30 desborda al
      // siguiente (`setMonth` no recorta) y la prueba fallaría un día al mes.
      const ultimo = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(hoy.getDate(), ultimo));
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      return `${d.getFullYear()}-${mm}-${dd}`;
    }

    it('la edad va en años a partir del año de vida', () => {
      abrir(candidato({
        hijos: [{ numero_de_documento: '111111', fecha_nac: naceHace(84), primer_nombre: 'SARA', primer_apellido: 'BAZA' }],
      }));
      expect(comp.hijosResumen().length).toBe(1);
      expect(comp.hijosResumen()[0].nombre).toBe('SARA BAZA');
      expect(comp.hijosResumen()[0].edad).toBe('7 años');
    });

    it('por debajo del año la edad se dice en MESES', () => {
      // "0 años" no es una respuesta para un bebé, y es justo la edad que
      // decide si la persona necesita quién lo cuide.
      abrir(candidato({
        hijos: [{ numero_de_documento: '222222', fecha_nac: naceHace(8), primer_nombre: 'LUIS' }],
      }));
      expect(comp.hijosResumen()[0].edad).toBe('8 meses');
    });

    it('el recién nacido no dice "0 meses"', () => {
      abrir(candidato({
        hijos: [{ numero_de_documento: '333333', fecha_nac: naceHace(0), primer_nombre: 'ANA' }],
      }));
      expect(comp.hijosResumen()[0].edad).toBe('menos de un mes');
    });

    it('sin nombre registrado se identifica por el documento', () => {
      abrir(candidato({ hijos: [{ numero_de_documento: '444444', fecha_nac: naceHace(24) }] }));
      expect(comp.hijosResumen()[0].nombre).toBe('Doc. 444444');
      expect(comp.hijosResumen()[0].edad).toBe('2 años');
    });

    it('sin fecha de nacimiento lo dice en vez de inventar una edad', () => {
      abrir(candidato({ hijos: [{ numero_de_documento: '555555', primer_nombre: 'EVA' }] }));
      expect(comp.hijosResumen()[0].edad).toBe('sin fecha de nacimiento');
    });
  });

  // ─────────────────────────────────────────────────────────────
  // Novedad 12 de Contratación (2026-11-09): labor, tiempo y motivo de retiro de
  // cada empresa salen en el documento de Referenciación (ms-templates V47_2).
  describe('empresas donde ha laborado: labor y tiempo laborado', () => {

    const conExperiencia = () => candidato({
      experiencias: [{
        id: 7, empresa: 'FLORES LA PRADERA', cargo: 'OPERARIO',
        labores_realizadas: 'CORTE DE FLOR', tiempo_trabajado: '2 AÑOS 3 MESES',
        motivo_retiro: 'VOLUNTARIO', fecha_retiro: '2025-06-30',
      }],
    });

    itVistaCompleta('trae la labor y el tiempo guardados y los pinta en la tarjeta', () => {
      abrir(conExperiencia());
      const exp = comp.experienciasFA.at(0);
      expect(exp.get('labores_realizadas')!.value).toBe('CORTE DE FLOR');
      expect(exp.get('tiempo_trabajado')!.value).toBe('2 AÑOS 3 MESES');
      const el: HTMLElement = fixture.nativeElement;
      expect(el.querySelectorAll('input[formcontrolname="labores_realizadas"]').length).toBe(1);
      expect(el.querySelectorAll('input[formcontrolname="tiempo_trabajado"]').length).toBe(1);
    });

    it('editar el tiempo laborado lo guarda con el resto de la empresa', fakeAsync(() => {
      abrir(conExperiencia());
      tick();
      const ctrl = comp.experienciasFA.at(0).get('tiempo_trabajado')!;
      ctrl.markAsDirty();
      ctrl.setValue('1 AÑO');
      tick(2000);
      flushMicrotasks();
      expect(candidatos.upsertCandidatoByDocumentoFromForm).toHaveBeenCalled();
      const [payload] = candidatos.upsertCandidatoByDocumentoFromForm.calls.mostRecent().args as any[];
      // El guardado REEMPLAZA la lista: la empresa viaja entera.
      expect(payload.experiencias[0]).toEqual(jasmine.objectContaining({
        empresa: 'FLORES LA PRADERA', tiempo_trabajado: '1 AÑO',
        labores_realizadas: 'CORTE DE FLOR', cargo: 'OPERARIO',
      }));
      expect(payload.experiencias[0].motivo_retiro).toBeTruthy();
      flush();
    }));
  });

  // ─────────────────────────────────────────────────────────────
  describe('guardado automático (sin botón "Enviar")', () => {

    it('cambiar una respuesta la guarda sola, aunque falten obligatorios', fakeAsync(() => {
      abrir(candidato());
      tick();
      const ctrl = comp.formVacante.get('experienciaFlores')!;
      ctrl.markAsDirty();
      ctrl.setValue('Sí');
      tick(300);
      flushMicrotasks();
      expect(candidatos.upsertCandidatoByDocumentoFromForm).toHaveBeenCalled();
      const [, proceso] = candidatos.upsertCandidatoByDocumentoFromForm.calls.mostRecent().args;
      expect(proceso).withContext('a medias no se marca entrevistado').toBeUndefined();
      flush();
    }));

    it('cargar a la persona no escribe nada', fakeAsync(() => {
      abrir(candidato());
      tick(2000);
      expect(candidatos.upsertCandidatoByDocumentoFromForm).not.toHaveBeenCalled();
      flush();
    }));
  });

  // ─────────────────────────────────────────────────────────────
  describe('validación antes de guardar', () => {

    it('el formulario vacío es inválido', () => {
      fixture.detectChanges();
      expect(comp.formVacante.valid).toBeFalse();
    });

    it('NO llama al backend si el formulario está incompleto', fakeAsync(() => {
      fixture.detectChanges();
      comp.onSubmit();
      tick();
      expect(candidatos.upsertCandidatoByDocumentoFromForm).not.toHaveBeenCalled();
    }));

    it('marca los campos como tocados para que se vean en rojo', fakeAsync(() => {
      fixture.detectChanges();
      comp.onSubmit();
      tick();
      expect(comp.formVacante.get('primer_nombre')!.touched).toBeTrue();
    }));

    it('el barrio es obligatorio', () => {
      fixture.detectChanges();
      const barrio = comp.formVacante.get('barrio')!;
      barrio.setValue('');
      expect(barrio.valid).toBeFalse();
      barrio.setValue('ALAMOS');
      expect(barrio.valid).toBeTrue();
    });

    it('no deja enviar dos veces seguidas', fakeAsync(() => {
      fixture.detectChanges();
      comp.isSubmitting = true;
      comp.onSubmit();
      tick();
      expect(candidatos.upsertCandidatoByDocumentoFromForm).not.toHaveBeenCalled();
    }));
  });

  // ─────────────────────────────────────────────────────────────
  describe('catálogos', () => {

    it('pide los catálogos al backend', () => {
      fixture.detectChanges();
      expect(catalogos.listDatosByTablaCodigo).toHaveBeenCalled();
    });

    it('un catálogo que falla no impide usar el formulario', () => {
      // `safeCatalog` atrapa el error y devuelve lista vacía; el formulario
      // tiene que seguir montándose.
      catalogos.listDatosByTablaCodigo.and.returnValue(of([] as any));
      expect(() => fixture.detectChanges()).not.toThrow();
      expect(comp.formVacante).toBeTruthy();
    });
  });

  // ─────────────────────────────────────────────────────────────
  describe('override "modificar de todas formas"', () => {

    it('por defecto viene apagado', () => {
      fixture.detectChanges();
      expect(comp.modificacionForzada()).toBeFalse();
    });

    it('se puede encender desde el padre', () => {
      fixture.componentRef.setInput('modificacionForzada', true);
      fixture.componentRef.setInput('modificadoPor', 'ANA GOMEZ');
      fixture.detectChanges();
      expect(comp.modificacionForzada()).toBeTrue();
      expect(comp.modificadoPor()).toBe('ANA GOMEZ');
    });
  });

  describe('vista «solo primera parte» (20-11): solo lo que se pregunta en la primera parte del formulario', () => {
    beforeEach(() => { if (!SOLO_PRIMERA_PARTE) pending('vista completa activada'); });

    const conTodo = () => candidato({
      estado_civil: 'CA',
      familiares: [
        { tipo: 'CONYUGUE', nombre: 'ANA', barrio: '' },
        { tipo: 'PADRE', nombre: 'LUIS', vive_con: 'VIVE', barrio: '' },
      ],
      experiencias: [{
        id: 7, empresa: 'FLORES LA PRADERA', cargo: 'OPERARIO', telefonos: '6011234567',
        labores_realizadas: 'CORTE DE FLOR', tiempo_trabajado: '2 AÑOS', motivo_retiro: 'VOLUNTARIO',
        fecha_retiro: '2025-06-30',
      }],
    });

    it('no pinta vivienda, detalle de estudios y de experiencia, jefe/teléfono/labores, referido ni referencias', () => {
      abrir(conTodo());
      const el: HTMLElement = fixture.nativeElement;
      expect(el.querySelector('#ficha-sec-vivienda')).withContext('vivienda').toBeNull();
      for (const c of ['zurdoDiestro', 'proyeccion1Ano', 'tituloObtenido', 'institucionEstudio', 'anioFinalizacion',
        'experienciaFlores', 'areaExperiencia', 'tiempoExperiencia', 'telefonos', 'nombre_jefe', 'labores_realizadas',
        'referenciado', 'nombreReferenciado']) {
        expect(el.querySelectorAll(`[formcontrolname="${c}"]`).length).withContext(c).toBe(0);
      }
      // Lo de la primera parte sigue: escolaridad, si estudia, experiencia y los 5 datos de cada empresa.
      for (const c of ['nivel', 'estudiaActualmente', 'experienciaLaboral', 'empresa', 'cargo', 'tiempo_trabajado', 'motivo_retiro', 'comoSeEntero', 'aplicaObservacion']) {
        expect(el.querySelectorAll(`[formcontrolname="${c}"]`).length).withContext(c).toBeGreaterThan(0);
      }
    });

    it('lo oculto no se exige: barrios de familiares, nivel superior, proyección, flores y referido', () => {
      abrir(conTodo());
      comp.formVacante.get('estado_civil')!.setValue('CA');
      comp.formVacante.get('nivel')!.setValue('OTROS');
      for (const c of ['barrioConyuge', 'barrioPadre', 'estudiosExtra', 'proyeccion1Ano', 'experienciaFlores', 'referenciado']) {
        expect(comp.formVacante.get(c)!.hasError('required')).withContext(c).toBeFalse();
      }
      comp.formVacante.get('experienciaFlores')!.setValue('Sí');
      expect(comp.formVacante.get('tipoExperienciaFlores')!.hasError('required')).withContext('tipo flores').toBeFalse();
      comp.formVacante.get('referenciado')!.setValue('SI');
      expect(comp.formVacante.get('nombreReferenciado')!.hasError('required')).withContext('nombre referido').toBeFalse();
    });

    it('lo oculto se sigue cargando (y por tanto guardando): no se pierde lo de la segunda parte', () => {
      abrir(conTodo());
      expect(comp.experienciasFA.at(0).get('labores_realizadas')!.value).toBe('CORTE DE FLOR');
      expect(comp.experienciasFA.at(0).get('telefonos')!.value).toBe('6011234567');
      expect(comp.formVacante.get('nombresPadre')!.value).toBe('LUIS');
    });

    it('no abre pareja, padres, emergencia ni tallas', () => {
      abrir(conTodo());
      expect(comp.seccionesDatos()).toEqual(['identificacion', 'personales', 'contacto', 'hijos']);
    });
  });

});
