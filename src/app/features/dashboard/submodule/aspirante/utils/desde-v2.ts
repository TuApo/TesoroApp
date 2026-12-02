/**
 * Declarar campos del módulo DESDE el esquema del formulario general v2 (utils/esquema-v2.ts).
 *
 *   desdeV2('pApellido', { subseccion: 'personales' })
 *     → { clave: 'primer_apellido', etiqueta: 'Primer apellido', tipo: 'texto', pregunta: 'Primer apellido',
 *         validaciones: { validar: <regla «nombre» del v2> }, subseccion: 'personales' }
 *
 * De la definición del v2 salen: etiqueta, tipo, catálogo u opciones fijas, cascada del municipio,
 * ayuda, ancho, validaciones (regla y maxlength) y la condición de visibilidad (siCampo/siValor…)
 * traducida a la ficha. De ENLACES_V2 (abajo) salen: la ruta en la ficha (`clave`), la pregunta de
 * InscripcionCampos y las reglas finas (`cuentaSi`, `estaLleno`, `llenoComo`, `formato`) que hacen
 * que el rojo de la vista sea el del pipeline. TODO se puede sobreescribir con el segundo argumento
 * (lo que se pase gana; `pregunta: undefined` la quita).
 *
 *   camposDePasoV2('nacimiento', 'nacimiento')                         → todos los campos del paso
 *   camposDePasoV2('residencia', 'domicilio', { zonasConocidas: null }) → sin ese campo
 *   camposHijoV2('hijos')                                             → el bloque repetible de hijos
 *
 * Campos SIN ruta en ENLACES_V2 (el v2 los compone o no los guarda): numeroCedula2, correoUsuario,
 * correoDominio, correoDominioOtro, whatsappIgualCelular, indicativoWha, otraExperiencia. desdeV2
 * los acepta solo si se le da `clave`; camposDePasoV2/camposHijoV2 los omiten si no se da.
 * Los que dependen de ellos en el v2 (numWha, la experiencia 2) traen aquí su propia visibilidad.
 */
import { FichaAspirante } from '../models/ficha.model';
import { CampoFicha, ContextoItem, PredicadoFicha, PreguntaCampo, TipoCampo, TipoLleno, ValidacionesCampo } from '../models/seccion.model';
import { OpcionCatalogo } from '../models/catalogo.model';
import { CAMPOS_HIJO_V2, CampoV2, PASOS_V2 } from './esquema-v2';
import {
  PREGUNTAS_IC, algunoCon, aplicaResidenciaAnterior, billeteraConNumero, bloquesExperiencia, conPareja, conTitulo,
  expectativasConOtro, hijoEstudia, hijosDeclarados, llenoApellidos, llenoApellidosJefe, llenoNombres, llenoNombresJefe,
  llenoTexto, nivelEscolar, normIC, preguntaHijo, preguntasExperiencia, preguntasPadre, preguntasReferencia, siNoIC,
  sinEstudios, viveIC,
} from './inscripcion-campos';
import { leerRuta, textoALista } from './ruta-ficha';
import { gradoPideTitulo } from '../../hiring/components/form-entrevista/grado-escolaridad.util';

/** Cómo se une un campo del v2 con la ficha y con InscripcionCampos. */
export interface EnlaceV2 {
  /**
   * Ruta en la ficha (absoluta; RELATIVA al ítem para los campos de hijos). null = el v2 lo
   * compone o no lo guarda: la vista debe dar `clave`.
   */
  ruta: string | null;
  pregunta?: PreguntaCampo;
  llenoComo?: TipoLleno;
  estaLleno?: CampoFicha['estaLleno'];
  cuentaSi?: PredicadoFicha;
  /** Visibilidad exacta de InscripcionCampos (gana a la traducción de siCampo del v2). */
  visible?: PredicadoFicha;
  formato?: CampoFicha['formato'];
  /** Tipo del módulo, cuando no basta la traducción del tipo del v2. */
  tipo?: TipoCampo;
  claveDatos?: string;
  /** Advertencia para quien declara la vista. */
  nota?: string;
}

/** Lo que la vista puede sobreescribir (todo). `subseccion` es obligatoria. */
export type AjustesCampoV2 = Partial<CampoFicha> & { subseccion?: string };

// ───────────────────────────── Piezas para ENLACES_V2 ─────────────────────────────

const en = (ruta: string) => (f: FichaAspirante | null | undefined): Record<string, unknown> | undefined =>
  leerRuta(f, ruta) as Record<string, unknown> | undefined;
const esSi = (ruta: string): PredicadoFicha => (f) => siNoIC(leerRuta(f, ruta)) === true;
const esNo = (ruta: string): PredicadoFicha => (f) => siNoIC(leerRuta(f, ruta)) === false;
const nombresDe = (ruta: string): CampoFicha['estaLleno'] => (_v, f) => llenoNombres(en(ruta)(f));
const apellidosDe = (ruta: string): CampoFicha['estaLleno'] => (_v, f) => llenoApellidos(en(ruta)(f));
const conAlgunaFormacion = (campo: string): CampoFicha['estaLleno'] => (_v, f) => algunoCon(leerRuta(f, 'formaciones'), campo);

const pareja: PredicadoFicha = (f) => conPareja(leerRuta(f, 'estado_civil'));
const vive = (quien: 'padre' | 'madre'): PredicadoFicha => (f) => viveIC(leerRuta(f, `${quien}.vive_con`)) === true;
const conExperiencia = esSi('experiencia_resumen.tiene_experiencia');

const AUT = PREGUNTAS_IC.AUTORIZACION;
const PER = PREGUNTAS_IC.PERSONALES;
const NAC = PREGUNTAS_IC.NACIMIENTO;
const RES = PREGUNTAS_IC.RESIDENCIA;
const PAR = PREGUNTAS_IC.PAREJA;
const HIJ = PREGUNTAS_IC.HIJOS;
const EST = PREGUNTAS_IC.ESTUDIOS;
const EXP = PREGUNTAS_IC.EXPERIENCIA;
const EME = PREGUNTAS_IC.EMERGENCIA;
const EVA = PREGUNTAS_IC.EVALUACION;
const TAL = PREGUNTAS_IC.TALLAS;
const HOG = PREGUNTAS_IC.HOGAR;
const BIL = PREGUNTAS_IC.BILLETERA;

const NOTA_CORREO = 'El correo (contacto.email) es de solo lectura en el módulo: declárelo a mano (tipo solo-lectura, pregunta PREGUNTAS_IC.PERSONALES.correo).';
const NOTA_NOMBRES = 'El v2 pide nombres (o apellidos) en un solo campo. Aquí la ruta es la del primer nombre (o primer apellido); el segundo va aparte y sin pregunta. InscripcionCampos lo da por lleno también con el `nombre` completo viejo (ver estaLleno).';
const NOTA_FORMACION = 'Misma columna para las dos ramas (estudia / ya no estudia): no declare dos campos con la misma clave en una vista; use uno con etiqueta y pregunta según la rama, o `claveDatos`.';

function bloqueExperiencia(n: 1 | 2): Record<string, EnlaceV2> {
  const i = n - 1;
  const base = `experiencias.${i}`;
  const q = preguntasExperiencia(n);
  // Experiencia 1: cuenta si tiene experiencia. Experiencia 2: solo con dos experiencias con empresa
  // (InscripcionCampos: bloques = max(1, min(2, con empresa))). Su «sí» del v2 no se guarda: aquí se
  // ve con experiencia y la vista puede ponerle su propia condición.
  const comun: Partial<EnlaceV2> = n === 1 ? {} : { visible: conExperiencia, cuentaSi: (f) => bloquesExperiencia(f) >= 2 };
  const e = (campo: string, pregunta: string, extra: Partial<EnlaceV2> = {}): EnlaceV2 => ({ ruta: `${base}.${campo}`, pregunta, ...comun, ...extra });
  return {
    [`nombreEmpresa${n}`]: e('empresa', q.empresa),
    [`telefonosEmpresa${n}`]: e('telefonos', q.telefono),
    [`departamentoEmpresa${n}`]: e('departamento', q.departamento),
    [`municipioEmpresa${n}`]: e('municipio', q.municipio),
    [`barrioEmpresa${n}`]: e('barrio', q.barrio),
    [`direccionEmpresa${n}`]: e('direccion', q.direccion),
    [`cargoEmpresa${n}`]: e('cargo', q.cargo),
    [`fechaRetiro${n}`]: e('fecha_retiro', q.fechaRetiro),
    [`motivoRetiro${n}`]: e('motivo_retiro', q.motivoRetiro),
    [`tiempoTrabajado${n}`]: e('tiempo_trabajado', q.tiempoTrabajado),
    [`nombreJefe${n}`]: e('jefe_primer_nombre', q.nombresJefe, {
      estaLleno: (_v, f) => llenoNombresJefe(en(base)(f)),
      nota: 'El v2 guarda además nombre_jefe = nombres + apellidos del jefe: compóngalo en aDatos.',
    }),
    [`apellidoJefe${n}`]: e('jefe_primer_apellido', q.apellidosJefe, { estaLleno: (_v, f) => llenoApellidosJefe(en(base)(f)) }),
    [`cargoJefe${n}`]: e('cargo_jefe', q.cargoJefe),
    [`telefonoJefe${n}`]: e('telefono_jefe', q.telefonoJefe),
  };
}

function bloqueReferencia(tipo: 'personal' | 'familiar', n: 1 | 2): Record<string, EnlaceV2> {
  const lista = tipo === 'personal' ? 'referencias_personales' : 'referencias_familiares';
  const base = `${lista}.${n - 1}`;
  const q = preguntasReferencia(tipo, n);
  const e = (campo: string, pregunta: string, extra: Partial<EnlaceV2> = {}): EnlaceV2 => ({ ruta: `${base}.${campo}`, pregunta, ...extra });
  const T = tipo === 'personal' ? 'Personal' : 'Familiar';
  return {
    [`nombresReferencia${T}${n}`]: e('primer_nombre', q.nombres, { estaLleno: nombresDe(base), nota: NOTA_NOMBRES }),
    [`apellidosReferencia${T}${n}`]: e('primer_apellido', q.apellidos, { estaLleno: apellidosDe(base), nota: NOTA_NOMBRES }),
    [tipo === 'personal' ? `telefonoReferencia${n}` : `telefonoReferenciaFamiliar${n}`]: e('telefono', q.telefono),
    [`tiempoConoceReferencia${T}${n}`]: e('tiempo_conoce', q.tiempoConoce),
    [`parentescoReferencia${T}${n}`]: e('parentesco', q.parentesco),
    [tipo === 'personal' ? `ocupacionReferencia${n}` : `ocupacionReferenciaFamiliar${n}`]: e('ocupacion', q.ocupacion),
    [`departamentoReferencia${T}${n}`]: e('departamento', q.departamento),
    [`municipioReferencia${T}${n}`]: e('municipio', q.municipio),
    [`direccionReferencia${T}${n}`]: e('direccion', q.direccion),
  };
}

function bloquePadre(quien: 'padre' | 'madre'): Record<string, EnlaceV2> {
  const q = preguntasPadre(quien);
  const S = quien === 'padre' ? 'Padre' : 'Madre';
  const visible = vive(quien);
  const e = (campo: string, pregunta: string, extra: Partial<EnlaceV2> = {}): EnlaceV2 => ({ ruta: `${quien}.${campo}`, pregunta, visible, ...extra });
  return {
    [quien === 'padre' ? 'elPadreVive' : 'madreVive']: {
      ruta: `${quien}.vive_con`, pregunta: q.conoceOVive, llenoComo: 'vive', formato: { siNo: 'texto' },
    },
    [`nombres${S}`]: e('primer_nombre', q.nombres, { estaLleno: nombresDe(quien), nota: NOTA_NOMBRES }),
    [`apellidos${S}`]: e('primer_apellido', q.apellidos, { estaLleno: apellidosDe(quien), nota: NOTA_NOMBRES }),
    [`telefono${S}`]: e('telefono', q.telefono),
    [`ocupacion${S}`]: e('ocupacion', q.ocupacion),
    [`departamento${S}`]: e('departamento', q.departamento),
    [`municipio${S}`]: e('municipio', q.municipio),
    [`barrio${S}`]: e('barrio', q.barrio),
    [`direccion${S}`]: e('direccion', q.direccion),
  };
}

const parejaE = (ruta: string, pregunta: string, extra: Partial<EnlaceV2> = {}): EnlaceV2 => ({ ruta, pregunta, visible: pareja, ...extra });
const residenciaAnterior = (ruta: string, pregunta: string, extra: Partial<EnlaceV2> = {}): EnlaceV2 => ({
  ruta, pregunta, visible: (f) => aplicaResidenciaAnterior(f), ...extra,
});
const lugarAnterior: CampoFicha['estaLleno'] = (v, f) => llenoTexto(v) || llenoTexto(leerRuta(f, 'residencia.lugar_anterior'));

const estudiaSi = esSi('vivienda.estudia_actualmente');
const estudiaNo = esNo('vivienda.estudia_actualmente');
const gradoConEstudios = (f: FichaAspirante) => {
  const n = nivelEscolar(f);
  return n !== '' && !sinEstudios(n);
};

/**
 * Cada campo del v2 (PASOS_V2 y CAMPOS_HIJO_V2) → su ruta en la ficha del módulo (la de la
 * proyección / el prefill: `aplicarPrefill` del v2) y su pregunta de InscripcionCampos.
 */
export const ENLACES_V2: Readonly<Record<string, EnlaceV2>> = Object.freeze({
  // ① Autorización de datos
  fuenteVacante: { ruta: 'entrevista.como_se_entero', pregunta: AUT.comoSeEntero },
  oficina: { ruta: 'entrevista.oficina', pregunta: AUT.oficina },

  // Su número de documento: la llave de la ficha, solo lectura y sin pregunta.
  tipoDoc: { ruta: 'tipo_doc', tipo: 'solo-lectura' },
  numeroCedula: { ruta: 'numero_documento', tipo: 'solo-lectura' },
  numeroCedula2: { ruta: null, nota: 'Confirmación del documento: no aplica en el módulo.' },

  // ② Sus datos personales (segundo nombre y segundo apellido sin pregunta: vacíos si no tiene)
  pApellido: { ruta: 'primer_apellido', pregunta: PER.primerApellido },
  sApellido: { ruta: 'segundo_apellido' },
  pNombre: { ruta: 'primer_nombre', pregunta: PER.primerNombre },
  sNombre: { ruta: 'segundo_nombre' },
  genero: { ruta: 'sexo', pregunta: PER.sexo },
  rh: { ruta: 'rh', pregunta: PER.rh },
  lateralidad: { ruta: 'zurdo_diestro', pregunta: PER.lateralidad },
  correoUsuario: { ruta: null, nota: NOTA_CORREO },
  correoDominio: { ruta: null, nota: NOTA_CORREO },
  correoDominioOtro: { ruta: null, nota: NOTA_CORREO },

  // ④ Dónde nació y dónde sacó el documento
  departamentoNacimiento: { ruta: 'info_cc.depto_nacimiento', pregunta: NAC.departamento },
  municipioNacimiento: { ruta: 'info_cc.mpio_nacimiento', pregunta: NAC.municipio },
  fechaNacimiento: { ruta: 'fecha_nacimiento', pregunta: NAC.fecha },
  departamentoExpedicionCC: { ruta: 'info_cc.depto_expedicion', pregunta: NAC.departamentoExpedicion },
  municipioExpedicionCC: { ruta: 'info_cc.mpio_expedicion', pregunta: NAC.municipioExpedicion },
  fechaExpedicionCC: { ruta: 'info_cc.fecha_expedicion', pregunta: NAC.fechaExpedicion },

  // ⑤ Dónde vive y cómo lo ubicamos
  departamento: { ruta: 'departamento', pregunta: RES.departamento },
  ciudad: { ruta: 'municipio', pregunta: RES.municipio },
  direccionResidencia: { ruta: 'residencia.direccion', pregunta: RES.direccion },
  zonaResidencia: { ruta: 'residencia.barrio', pregunta: RES.barrio },
  tiempoResidenciaZona: { ruta: 'residencia.hace_cuanto_vive', pregunta: RES.tiempoEnZona },
  departamentoAnterior: residenciaAnterior('residencia.residencia_anterior_departamento', RES.departamentoAnterior, {
    estaLleno: lugarAnterior,
    nota: 'El v2 manda también residencia.lugar_anterior = «MUNICIPIO, DEPARTAMENTO» (texto viejo): compóngalo en aDatos.',
  }),
  municipioAnterior: residenciaAnterior('residencia.residencia_anterior_municipio', RES.municipioAnterior, { estaLleno: lugarAnterior }),
  barrioAnterior: residenciaAnterior('residencia.residencia_anterior_barrio', RES.barrioAnterior),
  direccionAnterior: residenciaAnterior('residencia.residencia_anterior_direccion', RES.direccionAnterior),
  razonCambioResidencia: residenciaAnterior('residencia.razon_mudanza', RES.razonMudanza),
  zonasConocidas: { ruta: 'residencia.zonas_del_pais', pregunta: RES.zonasDelPais },
  preferenciaResidencia: { ruta: 'residencia.donde_le_gustaria_vivir', pregunta: RES.dondeLeGustariaVivir },
  numCelular: { ruta: 'contacto.celular', pregunta: RES.celular },
  whatsappIgualCelular: { ruta: null, nota: 'Control del v2 que no se guarda (si dice SI, el WhatsApp es el celular).' },
  indicativoWha: { ruta: null, nota: 'El v2 lo antepone al número (contacto.whatsapp) cuando no es Colombia (+57).' },
  numWha: {
    ruta: 'contacto.whatsapp', pregunta: RES.whatsapp, visible: () => true,
    nota: 'En el v2 cuelga de «¿Su WhatsApp es ese mismo número?» (no se guarda). InscripcionCampos lo cuenta siempre.',
  },
  planDatos: { ruta: 'vivienda.plan_datos', pregunta: RES.planDatos },

  // ⑥ Estado civil y pareja (la pareja solo con estado civil CON_PAREJA)
  estadoCivil: { ruta: 'estado_civil', pregunta: PAR.estadoCivil },
  viveConyuge: parejaE('conyuge.vive_con', PAR.viveCon, { llenoComo: 'vive', formato: { siNo: 'texto' } }),
  nombresConyuge: parejaE('conyuge.nombre', PAR.nombres, { estaLleno: nombresDe('conyuge') }),
  apellidosConyuge: parejaE('conyuge.apellido', PAR.apellidos, { estaLleno: apellidosDe('conyuge') }),
  documentoIdentidadConyuge: parejaE('conyuge.numero_de_documento', PAR.documento),
  telefonoConyuge: parejaE('conyuge.telefono', PAR.telefono),
  ocupacionConyuge: parejaE('conyuge.ocupacion', PAR.ocupacion),
  departamentoConyuge: parejaE('conyuge.departamento', PAR.departamento),
  municipioConyuge: parejaE('conyuge.municipio', PAR.municipio),
  barrioConyuge: parejaE('conyuge.barrio', PAR.barrio),
  direccionConyuge: parejaE('conyuge.direccion', PAR.direccion),

  // ⑦ Hijos (los campos de cada hijo están abajo, en CAMPOS_HIJO_V2)
  numHijosDependientes: {
    ruta: 'vivienda.num_hijos_dependen_economicamente', pregunta: HIJ.numero, llenoComo: 'dato', formato: { numero: true },
  },
  cuidadorHijos: { ruta: 'vivienda.responsable_hijos', pregunta: HIJ.cuidador, visible: (f) => hijosDeclarados(f) > 0 },

  // ⑧ Estudios (la formación es una sola fila: formaciones.0)
  escolaridad: { ruta: 'formaciones.0.nivel', pregunta: EST.grado, estaLleno: (_v, f) => nivelEscolar(f) !== '' },
  nivelEducacionSuperior: {
    ruta: 'formaciones.0.estudios_extra', pregunta: EST.nivelSuperior, visible: (f) => nivelEscolar(f) === 'OTROS',
    estaLleno: conAlgunaFormacion('estudios_extra'),
  },
  estudiaActualmente: { ruta: 'vivienda.estudia_actualmente', pregunta: EST.estudiaActualmente },
  queEstudiaActualmente: {
    ruta: 'formaciones.0.titulo_obtenido', pregunta: EST.queEstudia, visible: estudiaSi,
    estaLleno: conAlgunaFormacion('titulo_obtenido'), nota: NOTA_FORMACION,
  },
  institucionActual: {
    ruta: 'formaciones.0.institucion', pregunta: EST.institucionActual, visible: estudiaSi,
    estaLleno: conAlgunaFormacion('institucion'), nota: NOTA_FORMACION,
  },
  anoFinalizacionPrevisto: {
    ruta: 'formaciones.0.anio_finalizacion', pregunta: EST.anioTermina, visible: estudiaSi,
    estaLleno: conAlgunaFormacion('anio_finalizacion'), nota: NOTA_FORMACION,
  },
  tituloObtenido: {
    // 11-28: con «Sin estudio» (o sin grado) no se pregunta; con un grado de colegio sale fijo.
    ruta: 'formaciones.0.titulo_obtenido', pregunta: EST.titulo,
    visible: (f) => estudiaNo(f) && gradoPideTitulo(leerRuta(f, 'formaciones.0.nivel')),
    cuentaSi: (f) => gradoConEstudios(f) && conTitulo(nivelEscolar(f)),
    estaLleno: conAlgunaFormacion('titulo_obtenido'), nota: NOTA_FORMACION,
  },
  nombreInstitucion: {
    ruta: 'formaciones.0.institucion', pregunta: EST.institucion, visible: estudiaNo, cuentaSi: gradoConEstudios,
    estaLleno: conAlgunaFormacion('institucion'), nota: NOTA_FORMACION,
  },
  anoFinalizacion: {
    ruta: 'formaciones.0.anio_finalizacion', pregunta: EST.anioTermino, visible: estudiaNo, cuentaSi: gradoConEstudios,
    estaLleno: conAlgunaFormacion('anio_finalizacion'), nota: NOTA_FORMACION,
  },

  // ⑨ Experiencia laboral (sin las listas de labores ni «otras empresas»: no tienen «ninguna»)
  experienciaLaboral: { ruta: 'experiencia_resumen.tiene_experiencia', pregunta: EXP.tieneExperiencia },
  ...bloqueExperiencia(1),
  otraExperiencia: { ruta: null, nota: 'Control del v2 que no se guarda (se precarga SI cuando hay una segunda experiencia con empresa).' },
  ...bloqueExperiencia(2),
  areaExperiencia: { ruta: 'experiencia_resumen.area_experiencia', pregunta: EXP.area, visible: conExperiencia },
  laboresCultivo: { ruta: 'experiencia_resumen.labores_cultivo' },
  laboresPoscosecha: { ruta: 'experiencia_resumen.labores_poscosecha' },
  laboresMantenimiento: { ruta: 'experiencia_resumen.labores_mantenimiento' },
  laboresSupervision: { ruta: 'experiencia_resumen.labores_supervision' },
  tiempoExperiencia: { ruta: 'experiencia_resumen.tiempo_experiencia_texto', pregunta: EXP.tiempoTotal, visible: conExperiencia },
  empresas_laborado: { ruta: 'experiencia_resumen.empresas_laborado' },
  estaTrabajando: { ruta: 'experiencia_resumen.esta_trabajando', pregunta: EXP.estaTrabajando },
  empresaActual: { ruta: 'experiencia_resumen.empresa_actual', pregunta: EXP.empresaActual },
  tipoTrabajo: { ruta: 'experiencia_resumen.tipo_trabajo', pregunta: EXP.tipoTrabajo },
  tipoContrato: { ruta: 'experiencia_resumen.tipo_contrato', pregunta: EXP.tipoContrato },
  trabajoAntes: { ruta: 'experiencia_resumen.trabajo_antes', pregunta: EXP.trabajoAntes },
  solicitoAntes: { ruta: 'experiencia_resumen.solicito_antes', pregunta: EXP.solicitoAntes },
  tieneVehiculo: { ruta: 'experiencia_resumen.tiene_vehiculo', pregunta: EXP.tieneVehiculo },
  licenciaConduccion: { ruta: 'experiencia_resumen.licencia_conduccion', pregunta: EXP.licencia },
  categoriaLicencia: { ruta: 'experiencia_resumen.categoria_licencia', pregunta: EXP.categoriaLicencia },

  // ⑩ Contacto de emergencia
  nombresFamiliarEmergencia: { ruta: 'emergencia.primer_nombre', pregunta: EME.nombres, estaLleno: nombresDe('emergencia'), nota: NOTA_NOMBRES },
  apellidosFamiliarEmergencia: { ruta: 'emergencia.primer_apellido', pregunta: EME.apellidos, estaLleno: apellidosDe('emergencia'), nota: NOTA_NOMBRES },
  parentescoFamiliarEmergencia: { ruta: 'emergencia.parentesco', pregunta: EME.parentesco },
  telefonoFamiliarEmergencia: { ruta: 'emergencia.telefono', pregunta: EME.telefono },
  ocupacionFamiliar_Emergencia: { ruta: 'emergencia.ocupacion', pregunta: EME.ocupacion },
  departamentoFamiliarEmergencia: { ruta: 'emergencia.departamento', pregunta: EME.departamento },
  municipioFamiliarEmergencia: { ruta: 'emergencia.municipio', pregunta: EME.municipio },
  barrioFamiliarEmergencia: { ruta: 'emergencia.barrio', pregunta: EME.barrio },
  direccionFamiliarEmergencia: { ruta: 'emergencia.direccion', pregunta: EME.direccion },

  // ⑪ Padres: «¿conoce o vive?» siempre; el resto solo si vive (InscripcionCampos.vive)
  ...bloquePadre('padre'),
  ...bloquePadre('madre'),

  // ⑫ Evaluación ocupacional
  relacionFamiliar: { ruta: 'evaluacion.relacion_familiar', pregunta: EVA.relacionFamiliar },
  rendimiento: { ruta: 'evaluacion.rendimiento_laboral', pregunta: EVA.desempeno },
  porqueRendimiento: { ruta: 'evaluacion.porque_rendimiento', pregunta: EVA.porqueDesempeno },
  porqueLofelicitarian: { ruta: 'evaluacion.porque_lo_felicitarian', pregunta: EVA.felicitaciones },
  malentendido: { ruta: 'evaluacion.malentendido', pregunta: EVA.conflicto },
  actividadesDi: { ruta: 'evaluacion.actividades_diarias', pregunta: EVA.actividadesDiferentes, llenoComo: 'texto', formato: { siNo: 'texto' } },
  motivacion: {
    ruta: 'evaluacion.motivacion', pregunta: EVA.motivacion,
    estaLleno: (v, f) => llenoTexto(v) || llenoTexto(leerRuta(f, 'entrevista.como_se_proyecta')),
    nota: 'El v2 la manda también en entrevistas[0].como_se_proyecta (de ahí la leen TesoroApp y los reportes): cópiela en aDatos.',
  },
  experienciaSignificativa: { ruta: 'evaluacion.experiencia_significativa', pregunta: EVA.experienciaSignificativa },
  expectativasVidaChecks: { ruta: 'vivienda.expectativas_de_vida', pregunta: EVA.expectativas },
  expectativasOtro: {
    ruta: 'vivienda.expectativas_otro', pregunta: EVA.expectativasOtro,
    visible: (f) => expectativasConOtro(leerRuta(f, 'vivienda.expectativas_de_vida')),
  },
  practicaDeportes: { ruta: 'vivienda.practica_deportes', pregunta: EVA.deporte },
  cualDeporte: { ruta: 'vivienda.cual_deporte', pregunta: EVA.cualDeporte },
  aficiones: { ruta: 'vivienda.aficiones', pregunta: EVA.aficiones },

  // ⑬ Tallas (el upsert guarda 0 cuando no entiende la talla: cuenta si es > 0)
  tallaChaqueta: { ruta: 'dotacion.chaqueta', pregunta: TAL.chaqueta, llenoComo: 'positivo' },
  tallaPantalon: { ruta: 'dotacion.pantalon', pregunta: TAL.pantalon, llenoComo: 'positivo' },
  tallaCamisa: { ruta: 'dotacion.camisa', pregunta: TAL.camisa, llenoComo: 'positivo' },
  tallaCalzado: { ruta: 'dotacion.calzado', pregunta: TAL.calzado, llenoComo: 'positivo' },

  // ⑭ y ⑮ Referencias: dos y dos
  ...bloqueReferencia('personal', 1),
  ...bloqueReferencia('personal', 2),
  ...bloqueReferencia('familiar', 1),
  ...bloqueReferencia('familiar', 2),

  // ⑯ Su hogar
  conQuienViveChecks: { ruta: 'vivienda.personas_con_quien_convive', pregunta: HOG.conQuienVive },
  familiaSolo: { ruta: 'vivienda.familia_un_solo_ingreso', pregunta: HOG.unSoloIngreso },
  personas_a_cargo: { ruta: 'evaluacion.personas_a_cargo', pregunta: HOG.personasACargo },
  tipoVivienda2: { ruta: 'vivienda.tipo_vivienda_alt', pregunta: HOG.tenencia },
  tiposViviendaChecks: { ruta: 'vivienda.tipo_vivienda', pregunta: HOG.tipoVivienda },
  caracteristicasVivienda: { ruta: 'vivienda.caracteristicas_vivienda', pregunta: HOG.caracteristicas },
  comodidadesChecks: { ruta: 'vivienda.servicios', pregunta: HOG.servicios },
  numeroHabitaciones: { ruta: 'vivienda.num_habitaciones', pregunta: HOG.habitaciones, llenoComo: 'positivo' },
  personasPorHabitacion: { ruta: 'vivienda.personas_por_habitacion', pregunta: HOG.personasPorHabitacion, llenoComo: 'positivo' },
  tieneHermanos: { ruta: 'vivienda.tiene_hermanos', pregunta: HOG.tieneHermanos },
  numeroHermanos: { ruta: 'vivienda.numero_hermanos', pregunta: HOG.cuantosHermanos, llenoComo: 'positivo' },
  tieneParientes: { ruta: 'vivienda.tiene_parientes_empresa', pregunta: HOG.tieneParientes },
  nombrePariente: { ruta: 'vivienda.nombre_pariente', pregunta: HOG.cualPariente },

  // ⑰ Revise y envíe: solo la billetera digital
  billeteraTipo: { ruta: 'contacto.billetera_tipo', pregunta: BIL.tipo },
  billeteraNumero: { ruta: 'contacto.billetera_numero', pregunta: BIL.numero, visible: (f) => billeteraConNumero(leerRuta(f, 'contacto.billetera_tipo')) },

  // Bloque repetible de hijos (CAMPOS_HIJO_V2): rutas RELATIVAS al ítem, pregunta por índice.
  nombresHijo: { ruta: 'primer_nombre', pregunta: preguntaHijo('nombres'), estaLleno: (_v, _f, c) => llenoNombres(c?.item), nota: NOTA_NOMBRES },
  apellidosHijo: { ruta: 'primer_apellido', pregunta: preguntaHijo('apellidos'), estaLleno: (_v, _f, c) => llenoApellidos(c?.item), nota: NOTA_NOMBRES },
  sexoHijo: { ruta: 'sexo', pregunta: preguntaHijo('sexo') },
  fechaNacimientoHijo: { ruta: 'fecha_nac', pregunta: preguntaHijo('fechaNacimiento') },
  tipoDocHijo: { ruta: 'tipo_documento', pregunta: preguntaHijo('tipoDocumento') },
  docIdentidadHijo: { ruta: 'numero_de_documento', pregunta: preguntaHijo('numeroDocumento') },
  ocupacionHijo: { ruta: 'ocupacion', pregunta: preguntaHijo('ocupacion') },
  cursoHijo: { ruta: 'curso', pregunta: preguntaHijo('curso'), cuentaSi: (_f, c) => hijoEstudia(c?.item) },
  nivelEducativoHijo: { ruta: 'nivel_educativo', pregunta: preguntaHijo('nivelEducativo') },
  estudiaFundacionHijo: { ruta: 'estudia_fundacion', pregunta: preguntaHijo('estudiaFundacion') },
  viveConHijo: { ruta: 'vive_con_trabajador', pregunta: preguntaHijo('viveConUsted') },
  discapacidadHijo: { ruta: 'tiene_discapacidad', pregunta: preguntaHijo('discapacidad') },
  cualDiscapacidadHijo: { ruta: 'cual_discapacidad', pregunta: preguntaHijo('cualDiscapacidad') },
  hijastroHijo: { ruta: 'es_hijastro', pregunta: preguntaHijo('hijastro') },
  custodiaHijo: { ruta: 'custodia_legal', pregunta: preguntaHijo('custodia') },
  otroPadreNombre: { ruta: 'otro_padre_nombre', pregunta: preguntaHijo('otroPadreNombre') },
  otroPadreDocumento: { ruta: 'otro_padre_documento', pregunta: preguntaHijo('otroPadreDocumento') },
  otroPadreEnCompania: { ruta: 'otro_padre_en_compania', pregunta: preguntaHijo('otroPadreEnCompania') },
} satisfies Record<string, EnlaceV2>);

// ───────────────────────────── Traducción de la definición del v2 ─────────────────────────────

/** Copia de `REGLAS` del v2 (form-vacancies-v2.ts): misma prueba y mismo mensaje. */
const REGLAS_V2: Readonly<Record<NonNullable<CampoV2['regla']>, { prueba: (v: string) => boolean; mensaje: string }>> = {
  documento: {
    prueba: (v) => /^[Xx]?\d{5,15}$/.test(v.trim()),
    mensaje: 'El documento debe tener entre 5 y 15 números, sin puntos ni letras.',
  },
  cedula: {
    prueba: (v) => /^[Xx]?\d{5,15}$/.test(v.trim()),
    mensaje: 'El documento debe tener entre 5 y 15 números, sin puntos ni letras.',
  },
  celular: {
    prueba: (v) => /^3\d{9}$/.test(v.replace(/\D/g, '')),
    mensaje: 'El celular debe tener 10 números y empezar por 3. Ejemplo: 3001234567.',
  },
  empresa: {
    prueba: (v) => {
      const d = v.replace(/\D/g, '');
      return /^3\d{9}$/.test(d) || /^60\d{8}$/.test(d);
    },
    mensaje: 'Escriba un celular que empiece por 3, o un fijo de 10 números que empiece por 60.',
  },
  nombre: {
    prueba: (v) => /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ' -]+$/.test(v.trim()),
    mensaje: 'Escriba solo letras. No use números ni símbolos.',
  },
  email: {
    prueba: (v) => /^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(v.trim()),
    mensaje: 'Al correo le falta algo. Debe verse así: nombre@gmail.com.',
  },
  usuarioCorreo: {
    prueba: (v) => /^[A-Za-z0-9._%+-]{1,64}$/.test(v.trim()),
    mensaje: 'Acá va solo lo de antes de la @, sin espacios. Ejemplo: juan.perez',
  },
  dominioCorreo: {
    prueba: (v) => /^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(v.trim().replace(/^@/, '')),
    mensaje: 'Escriba el dominio sin la @. Ejemplo: miempresa.com.co',
  },
  telefonoInternacional: {
    prueba: (v) => /^\d{6,14}$/.test(v.replace(/\D/g, '')),
    mensaje: 'Escriba solo los números del teléfono, sin el indicativo del país.',
  },
};

/** El v2 en una lista: el paso de cada campo y si es del bloque de hijos. */
interface UbicacionV2 {
  def: CampoV2;
  /** Hermanos (los campos del mismo paso, o los del hijo). */
  hermanos: readonly CampoV2[];
  enHijo: boolean;
}

let indiceV2: Map<string, UbicacionV2> | null = null;

function ubicacionV2(nombre: string): UbicacionV2 | undefined {
  if (!indiceV2) {
    indiceV2 = new Map();
    for (const paso of PASOS_V2) for (const def of paso.campos) indiceV2.set(def.name, { def, hermanos: paso.campos, enHijo: false });
    for (const def of CAMPOS_HIJO_V2) indiceV2.set(def.name, { def, hermanos: CAMPOS_HIJO_V2, enHijo: true });
  }
  return indiceV2.get(nombre);
}

/** La definición del v2 de un campo (por su `name`), o undefined. */
export function campoV2(nombre: string): CampoV2 | undefined {
  return ubicacionV2(nombre)?.def;
}

/** El enlace v2 → ficha/InscripcionCampos de un campo, o undefined. */
export function enlaceV2(nombre: string): EnlaceV2 | undefined {
  return (ENLACES_V2 as Record<string, EnlaceV2>)[nombre];
}

function esListaSiNo(fijas: CampoV2['fijas']): boolean {
  if (!fijas || fijas.length !== 2) return false;
  const c = fijas.map((o) => o.codigo.toUpperCase()).sort();
  return c[0] === 'NO' && c[1] === 'SI';
}

/** Tipo del módulo para un campo del v2. */
export function tipoDesdeV2(def: CampoV2): TipoCampo {
  switch (def.tipo) {
    case 'textarea': return 'area';
    case 'email': return 'correo';
    case 'numero': return 'numero';
    case 'multi': return 'seleccion-multiple';
    case 'si_no': return 'si-no';
    case 'fecha3': return 'fecha';
    case 'depto':
    case 'municipio': return 'seleccion';
    case 'select': return esListaSiNo(def.fijas) ? 'si-no' : 'seleccion';
    case 'tel': return def.regla === 'celular' || def.regla === 'empresa' ? 'telefono' : 'texto';
    case 'direccion': return 'direccion'; // se llena igual que en el v2 (direccion-guiada)
    default: return 'texto';
  }
}

function validacionesDesdeV2(def: CampoV2): ValidacionesCampo | undefined {
  const v: ValidacionesCampo = {};
  if (def.maxlength) v.maximo = def.maxlength;
  if (def.tipo === 'tel' && !def.regla) v.soloDigitos = true;
  const regla = def.regla ? REGLAS_V2[def.regla] : undefined;
  if (regla) v.validar = (valor) => (regla.prueba(String(valor ?? '')) ? null : regla.mensaje);
  return Object.keys(v).length ? v : undefined;
}

/** Valor de una ficha visto como lo compara el v2 (`String(valor).toUpperCase()`), tolerante a booleanos. */
function valorCondicion(valor: unknown, siNo: boolean): string {
  if (siNo) {
    const b = viveIC(valor);
    return b === true ? 'SI' : b === false ? 'NO' : '';
  }
  if (valor === null || valor === undefined) return '';
  return normIC(valor);
}

/** La condición siCampo/siValor/siContiene/siNoValor del v2 como predicado sobre la ficha (o el ítem). */
function condicionV2(def: CampoV2, rutaDisparador: string, enHijo: boolean): PredicadoFicha {
  const valores = (def.siValor ?? []).map(normIC);
  const contiene = (def.siContiene ?? []).map(normIC);
  const noValores = (def.siNoValor ?? []).map(normIC);
  const siNo = valores.length > 0 && valores.every((x) => x === 'SI' || x === 'NO');
  return (ficha: FichaAspirante, contexto?: ContextoItem) => {
    const base = enHijo ? contexto?.item : ficha;
    const valor = leerRuta(base, rutaDisparador);
    if (contiene.length) return textoALista(valor, ',').map(normIC).some((x) => contiene.includes(x));
    const t = valorCondicion(valor, siNo);
    if (def.siNoValor) return !!t && !noValores.includes(t);
    if (valores.includes('@MAYOR_QUE_CERO')) return !!t && t !== '0';
    return valores.includes(t);
  };
}

function sinIndefinidos<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}

/**
 * Un CampoFicha a partir del campo `nombre` del esquema v2 (PASOS_V2 o CAMPOS_HIJO_V2) y de su
 * enlace (ENLACES_V2). `ajustes` gana sobre todo; `subseccion` es obligatoria.
 * Lanza un error si `nombre` no existe en el v2 (es un error de quien declara la vista).
 */
export function desdeV2(nombre: string, ajustes: AjustesCampoV2 & { subseccion: string }): CampoFicha {
  const u = ubicacionV2(nombre);
  if (!u) throw new Error(`[aspirante] desdeV2: «${nombre}» no es un campo del formulario v2.`);
  const { def, hermanos, enHijo } = u;
  const enlace = enlaceV2(nombre);
  const clave = ajustes.clave ?? enlace?.ruta ?? null;
  if (clave === null) {
    // Error de declaración: el v2 compone o no guarda este campo. No se rompe la página por esto.
    console.error(`[aspirante] desdeV2: «${nombre}» no tiene ruta en la ficha; pase \`clave\`. ${enlace?.nota ?? ''}`);
  }

  let catalogo: CampoFicha['catalogo'];
  let dependeDe: CampoFicha['dependeDe'];
  let opciones: readonly OpcionCatalogo[] | undefined;
  if (def.tipo === 'depto') catalogo = 'departamentos';
  else if (def.tipo === 'municipio') {
    catalogo = 'municipios';
    const depto = hermanos.find((h) => h.alimenta === def.name);
    const rutaDepto = depto ? enlaceV2(depto.name)?.ruta : null;
    if (rutaDepto) dependeDe = rutaDepto;
  } else if (def.cat) {
    catalogo = def.cat as CampoFicha['catalogo'];
    if (def.cat.startsWith('@TALLA_')) dependeDe = 'sexo';
    if (def.cat === '@OCUPACION_HIJO') dependeDe = enlaceV2('fechaNacimientoHijo')?.ruta ?? 'fecha_nac';
    // Título obtenido (11-28): las opciones salen del grado.
    if (def.cat === '@TITULOS') dependeDe = enlaceV2('escolaridad')?.ruta ?? 'formaciones.0.nivel';
  }
  const tipo = enlace?.tipo ?? tipoDesdeV2(def);
  if (def.fijas && tipo !== 'si-no') opciones = def.fijas.map((o) => ({ valor: o.codigo, etiqueta: o.descripcion }));

  let visible = enlace?.visible;
  if (!visible && def.siCampo) {
    const rutaDisparador = enlaceV2(def.siCampo)?.ruta;
    if (rutaDisparador) visible = condicionV2(def, rutaDisparador, enHijo);
  }

  const mayusculas = tipo === 'texto' && (def.tipo === 'tel' || def.regla === 'documento') ? false : undefined;

  const base: CampoFicha = sinIndefinidos({
    clave: clave ?? nombre,
    etiqueta: def.label,
    tipo,
    subseccion: ajustes.subseccion,
    pregunta: enlace?.pregunta,
    cuentaSi: enlace?.cuentaSi,
    llenoComo: enlace?.llenoComo,
    estaLleno: enlace?.estaLleno,
    catalogo,
    opciones,
    dependeDe,
    visible,
    validaciones: validacionesDesdeV2(def),
    ayuda: def.ayuda,
    ancho: def.ancho === 'completo' ? 'completo' : undefined,
    formato: enlace?.formato,
    claveDatos: enlace?.claveDatos,
    mayusculas,
  } as CampoFicha);
  return { ...base, ...ajustes } as CampoFicha;
}

/** Ajustes por nombre del v2 para camposDePasoV2 / camposHijoV2: `null` quita el campo. */
export type AjustesPorCampoV2 = Readonly<Record<string, AjustesCampoV2 | null>>;

function variosDesdeV2(defs: readonly CampoV2[], subseccion: string, ajustes: AjustesPorCampoV2): CampoFicha[] {
  const out: CampoFicha[] = [];
  for (const def of defs) {
    const a = ajustes[def.name];
    if (a === null) continue;
    if (!a?.clave && !enlaceV2(def.name)?.ruta) continue; // sin ruta y sin clave: no aplica en el módulo
    out.push(desdeV2(def.name, { subseccion, ...(a ?? {}) }));
  }
  return out;
}

/**
 * Todos los campos de un paso del v2 (por su `clave`: 'personales', 'nacimiento', 'residencia',
 * 'pareja', 'hijos', 'estudios', 'experiencia', 'emergencia', 'padres', 'evaluacion', 'tallas',
 * 'ref_personales', 'ref_familiares', 'hogar', 'revisar', 'autorizacion', 'documento'), en su orden.
 * Se omiten los que no tienen ruta (y no traen `clave` en `ajustes`) y los que se ajustan a null.
 */
export function camposDePasoV2(clavePaso: string, subseccion: string, ajustes: AjustesPorCampoV2 = {}): CampoFicha[] {
  const paso = PASOS_V2.find((p) => p.clave === clavePaso);
  if (!paso) throw new Error(`[aspirante] camposDePasoV2: «${clavePaso}» no es un paso del formulario v2.`);
  return variosDesdeV2(paso.campos, subseccion, ajustes);
}

/** Los campos del bloque repetible de hijos (CAMPOS_HIJO_V2), con rutas relativas al ítem. */
export function camposHijoV2(subseccion: string, ajustes: AjustesPorCampoV2 = {}): CampoFicha[] {
  return variosDesdeV2(CAMPOS_HIJO_V2, subseccion, ajustes);
}
