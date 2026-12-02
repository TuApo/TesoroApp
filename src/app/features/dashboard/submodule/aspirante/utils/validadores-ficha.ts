/**
 * Validación de un CampoFicha y sus mensajes en español claro.
 *
 * El validador es UNO por control y mira el contexto vivo (la visibilidad depende de lo que el
 * usuario lleva escrito): un campo oculto nunca falla y un campo VACÍO tampoco. Que falte una
 * respuesta no es un error de validación: lo decide la regla de InscripcionCampos
 * (utils/inscripcion-campos.ts → faltanteEn) y se pinta en rojo aparte, sin bloquear el guardado.
 * Claves de error (todas de formato, salvo `servidor`):
 *   maximo · minimo · soloDigitos · soloLetras · celular · telefono · correo · fechaInvalida ·
 *   fechaFutura · fechaMinima · edadMinima · edadMaxima · patron · regla · servidor
 */
import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';
import { FichaAspirante } from '../models/ficha.model';
import { CampoFicha, ContextoItem, PredicadoFicha } from '../models/seccion.model';
import { edadCumplida, estaVacio, fechaDeIso, hoyIso } from './ruta-ficha';
import { valorParaFicha } from './valores-campo';

const REGEX_LETRAS = /^[a-zA-ZñÑáéíóúüÁÉÍÓÚÜ'’\-.\s]+$/;
const REGEX_DIGITOS = /^\d+$/;
const REGEX_CELULAR = /^3\d{9}$/;
const REGEX_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Contexto que el validador consulta en cada pasada. */
export interface ContextoValidacion {
  ficha: FichaAspirante;
  item?: ContextoItem;
}

export function evaluarPredicado(
  predicado: boolean | PredicadoFicha | undefined,
  ficha: FichaAspirante,
  item: ContextoItem | undefined,
  porDefecto: boolean,
): boolean {
  if (predicado === undefined) return porDefecto;
  if (typeof predicado === 'boolean') return predicado;
  try {
    return !!predicado(ficha, item);
  } catch {
    // Un predicado que revienta (ruta inexistente) no debe tumbar la vista.
    return porDefecto;
  }
}

export function campoVisibleEn(campo: CampoFicha, ficha: FichaAspirante, item?: ContextoItem): boolean {
  return evaluarPredicado(campo.visible, ficha, item, true);
}

/** Mensaje de un campo que falta (regla de InscripcionCampos), igual en todo el módulo y con el texto del v2. */
export const MENSAJE_FALTA = 'Falta responder esta pregunta.';

/** Ayuda de un adjunto que falta (foto, documento): esta versión del módulo no sube archivos. */
export const AYUDA_ADJUNTO_FALTA = 'Se cargan en la oficina o desde el formulario de inscripción.';

/**
 * Errores del valor (en forma CONTROL) de un campo visible. Pura: la usan el validador del
 * control y quien quiera validar fuera de un formulario.
 */
export function erroresDeCampo(
  campo: CampoFicha,
  valorControl: unknown,
  ficha: FichaAspirante,
  item?: ContextoItem,
): ValidationErrors | null {
  if (campo.tipo === 'solo-lectura') return null;
  if (!campoVisibleEn(campo, ficha, item)) return null;
  const valorFicha = valorParaFicha(campo, valorControl);
  const vacio = campo.tipo === 'si-no' ? valorControl === '' || valorControl === null || valorControl === undefined : estaVacio(valorFicha);
  if (vacio) return null;

  const v = campo.validaciones ?? {};
  const errores: ValidationErrors = {};
  const texto = typeof valorFicha === 'string' ? valorFicha : String(valorFicha ?? '');

  if (campo.tipo === 'numero') {
    const n = Number(valorFicha);
    if (v.maximo !== undefined && n > v.maximo) errores['maximo'] = { maximo: v.maximo };
    if (v.minimo !== undefined && n < v.minimo) errores['minimo'] = { minimo: v.minimo };
  } else if (campo.tipo !== 'seleccion' && campo.tipo !== 'seleccion-multiple' && campo.tipo !== 'si-no' && campo.tipo !== 'fecha') {
    if (v.maximo !== undefined && texto.length > v.maximo) errores['maximo'] = { maximo: v.maximo };
    if (v.minimo !== undefined && texto.length < v.minimo) errores['minimo'] = { minimo: v.minimo };
  }

  if (v.soloDigitos && !REGEX_DIGITOS.test(texto)) errores['soloDigitos'] = true;
  if (v.soloLetras && !REGEX_LETRAS.test(texto)) errores['soloLetras'] = true;
  if (campo.tipo === 'telefono' || v.celular) {
    const digitos = texto.replace(/\D+/g, '');
    if (v.celular) {
      if (!REGEX_CELULAR.test(digitos)) errores['celular'] = true;
    } else if (digitos.length < 7 || digitos.length > 10) {
      errores['telefono'] = true;
    }
  }
  if (campo.tipo === 'correo' && !REGEX_CORREO.test(texto)) errores['correo'] = true;

  if (campo.tipo === 'fecha') {
    const f = fechaDeIso(texto);
    if (!f) {
      errores['fechaInvalida'] = true;
    } else {
      if (v.fechaNoFutura && texto.slice(0, 10) > hoyIso()) errores['fechaFutura'] = true;
      if (v.fechaMinima && texto.slice(0, 10) < v.fechaMinima) errores['fechaMinima'] = { fechaMinima: v.fechaMinima };
      const edad = edadCumplida(texto);
      if (edad !== null && v.edadMinima !== undefined && edad < v.edadMinima) errores['edadMinima'] = { edadMinima: v.edadMinima };
      if (edad !== null && v.edadMaxima !== undefined && edad > v.edadMaxima) errores['edadMaxima'] = { edadMaxima: v.edadMaxima };
    }
  }

  if (v.patron && !v.patron.test(texto)) errores['patron'] = { mensaje: v.mensajePatron ?? null };
  if (v.validar) {
    let mensaje: string | null = null;
    try {
      mensaje = v.validar(valorFicha, ficha, item);
    } catch {
      mensaje = null;
    }
    if (mensaje) errores['regla'] = { mensaje };
  }
  return Object.keys(errores).length ? errores : null;
}

/**
 * Validador de un control: lee el contexto vivo en cada pasada. `errorServidor` devuelve el
 * mensaje de un 422 para ese control mientras su valor siga siendo el que el servidor rechazó.
 */
export function validadorCampo(
  campo: CampoFicha,
  contexto: () => ContextoValidacion,
  errorServidor?: (control: AbstractControl) => string | null,
): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const ctx = contexto();
    const propios = erroresDeCampo(campo, control.value, ctx.ficha, ctx.item);
    const servidor = errorServidor?.(control) ?? null;
    if (servidor) return { ...(propios ?? {}), servidor };
    return propios;
  };
}

/** Mensaje del primer error del control, en español. '' si no hay error. */
export function mensajeError(campo: CampoFicha, errores: ValidationErrors | null | undefined): string {
  if (!errores) return '';
  const v = campo.validaciones ?? {};
  if (errores['servidor']) return String(errores['servidor']);
  if (errores['required']) return MENSAJE_FALTA;
  if (errores['maximo']) return campo.tipo === 'numero'
    ? `No puede ser mayor que ${v.maximo}.`
    : `Máximo ${v.maximo} caracteres.`;
  if (errores['minimo']) return campo.tipo === 'numero'
    ? `No puede ser menor que ${v.minimo}.`
    : `Mínimo ${v.minimo} caracteres.`;
  if (errores['soloDigitos']) return 'Use solo números, sin puntos ni espacios.';
  if (errores['soloLetras']) return 'Use solo letras (sin números ni símbolos).';
  if (errores['celular']) return 'Celular de 10 dígitos que empiece por 3. Ej: 3101234567.';
  if (errores['telefono']) return 'Teléfono de 7 a 10 dígitos.';
  if (errores['correo']) return 'Escriba un correo válido. Ej: nombre@gmail.com.';
  if (errores['fechaInvalida']) return 'Fecha no válida.';
  if (errores['fechaFutura']) return 'La fecha no puede ser posterior a hoy.';
  if (errores['fechaMinima']) return `La fecha no puede ser anterior a ${v.fechaMinima}.`;
  if (errores['edadMinima']) return `Debe tener al menos ${v.edadMinima} años cumplidos.`;
  if (errores['edadMaxima']) return `La edad no puede pasar de ${v.edadMaxima} años.`;
  if (errores['patron']) return (errores['patron'] as { mensaje?: string | null })?.mensaje || 'El formato no es válido.';
  if (errores['regla']) return String((errores['regla'] as { mensaje?: string })?.mensaje ?? 'Revise este dato.');
  return 'Revise este dato.';
}
