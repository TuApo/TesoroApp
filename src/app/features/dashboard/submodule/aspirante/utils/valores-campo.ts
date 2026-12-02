/**
 * Conversión de un valor entre su forma FICHA (lo que devuelve la proyección y lo que se
 * envía en el PATCH) y su forma CONTROL (lo que maneja el FormControl de la vista).
 *
 *   tipo                ficha                          control
 *   texto/area/...      'JUAN' | null                  'JUAN' | ''
 *   numero              3 | '3' | null                 3 | null
 *   fecha               '2001-05-30' | null            '2001-05-30' | ''
 *   seleccion           'CC' | 3 | null                'CC' | '3' | ''
 *   seleccion-multiple  'A, B' | ['A','B'] | null      ['A','B']
 *   si-no               true | false | 'SI' | null     'SI' | 'NO' | ''
 */
import { CampoFicha } from '../models/seccion.model';
import { normalizarComparable, siNoDe, textoALista } from './ruta-ficha';

const SEPARADOR_DEFECTO = ', ';

export function valorParaControl(campo: CampoFicha, valorFicha: unknown): unknown {
  switch (campo.tipo) {
    case 'numero': {
      if (valorFicha === null || valorFicha === undefined || valorFicha === '') return null;
      const n = Number(valorFicha);
      return Number.isFinite(n) ? n : null;
    }
    case 'fecha':
      return typeof valorFicha === 'string' && valorFicha.length >= 10 ? valorFicha.slice(0, 10) : '';
    case 'seleccion-multiple':
      return textoALista(valorFicha, ',');
    case 'si-no': {
      const b = siNoDe(valorFicha);
      return b === true ? 'SI' : b === false ? 'NO' : '';
    }
    default:
      if (valorFicha === null || valorFicha === undefined) return '';
      return typeof valorFicha === 'object' ? '' : String(valorFicha);
  }
}

export function valorParaFicha(campo: CampoFicha, valorControl: unknown): unknown {
  switch (campo.tipo) {
    case 'numero': {
      if (valorControl === null || valorControl === undefined || valorControl === '') return null;
      const n = Number(valorControl);
      return Number.isFinite(n) ? n : null;
    }
    case 'fecha': {
      const t = String(valorControl ?? '').trim();
      return t ? t.slice(0, 10) : null;
    }
    case 'seleccion-multiple': {
      const lista = Array.isArray(valorControl) ? valorControl.map((v) => String(v ?? '').trim()).filter(Boolean) : [];
      return lista.join(campo.formato?.separador ?? SEPARADOR_DEFECTO);
    }
    case 'si-no': {
      const b = siNoDe(valorControl);
      if (campo.formato?.siNo === 'texto') return b === true ? 'SI' : b === false ? 'NO' : '';
      return b;
    }
    case 'seleccion': {
      const t = String(valorControl ?? '').trim();
      if (campo.formato?.numero) {
        if (!t) return null;
        const n = Number(t);
        return Number.isFinite(n) ? n : null;
      }
      return t;
    }
    case 'texto':
    case 'direccion': {
      const t = String(valorControl ?? '').replace(/\s+/g, ' ').trim();
      return campo.mayusculas === false ? t : t.toUpperCase();
    }
    case 'correo': {
      const t = String(valorControl ?? '').trim();
      return campo.mayusculas ? t.toUpperCase() : t;
    }
    case 'telefono':
      return String(valorControl ?? '').replace(/\D+/g, '');
    default: {
      const t = String(valorControl ?? '').trim();
      return campo.mayusculas ? t.toUpperCase() : t;
    }
  }
}

/**
 * Dos valores en forma CONTROL son el mismo dato. Se compara normalizado (tildes, mayúsculas,
 * espacios) para que 'Cundinamarca' del servidor y 'CUNDINAMARCA' de un catálogo no cuenten
 * como un cambio; las listas se comparan sin importar el orden.
 */
export function mismoValorControl(campo: CampoFicha, a: unknown, b: unknown): boolean {
  if (campo.tipo === 'seleccion-multiple') {
    const la = (Array.isArray(a) ? a : []).map(normalizarComparable).sort();
    const lb = (Array.isArray(b) ? b : []).map(normalizarComparable).sort();
    return la.length === lb.length && la.every((v, i) => v === lb[i]);
  }
  if (campo.tipo === 'numero') {
    const na = a === null || a === undefined || a === '' ? null : Number(a);
    const nb = b === null || b === undefined || b === '' ? null : Number(b);
    return na === nb;
  }
  if (campo.tipo === 'telefono') {
    return String(a ?? '').replace(/\D+/g, '') === String(b ?? '').replace(/\D+/g, '');
  }
  return normalizarComparable(a) === normalizarComparable(b);
}

/** Dos valores en forma FICHA son el mismo dato (convierte ambos a forma control y compara). */
export function mismoValorFicha(campo: CampoFicha, a: unknown, b: unknown): boolean {
  return mismoValorControl(campo, valorParaControl(campo, a), valorParaControl(campo, b));
}

/** Valor inicial vacío de un control según el tipo. */
export function valorVacioControl(campo: CampoFicha): unknown {
  if (campo.tipo === 'seleccion-multiple') return [];
  if (campo.tipo === 'numero') return null;
  return '';
}

/** El campo nunca se envía (solo se muestra). */
export function esSoloLectura(campo: CampoFicha): boolean {
  return campo.tipo === 'solo-lectura';
}
