import { Etiquetado, Opcion } from './accesos.service';

export const SUJETOS: Record<string, string> = {
  ROL: 'Un rol',
  USUARIO: 'Una persona',
  USUARIOS_DE_SEDE: 'Usuarios de una oficina',
  USUARIOS_DEL_CLIENTE: 'Usuarios de una empresa usuaria',
  USUARIOS_CLIENTE: 'Todos los usuarios de cliente',
};

export const ALCANCES: Record<string, string> = {
  TODO: 'Todos los documentos',
  EMPRESA: 'Empresa temporal',
  EMPRESA_USUARIA: 'Empresa usuaria',
  OFICINA: 'Oficina',
  FINCA: 'Finca',
  SU_CLIENTE: 'Su propia empresa usuaria',
};

/** Separa una lista pegada de cédulas y deja solo dígitos, sin repetir. */
export function cedulasDeTexto(texto: string): string[] {
  const salida = (texto ?? '').split(/[\s,;]+/).map(c => c.replace(/\D/g, '')).filter(Boolean);
  return [...new Set(salida)];
}

/** Arma los sujetos de un lote a partir de lo elegido en el formulario. */
export function armarSujetos(tipo: string, valores: string[], cedulas: string, opciones: Opcion[]): Etiquetado[] {
  if (tipo === 'USUARIOS_CLIENTE') return [{ tipo, valor: null, etiqueta: SUJETOS[tipo] }];
  if (tipo === 'USUARIO') return cedulasDeTexto(cedulas).map(c => ({ tipo, valor: c, etiqueta: c }));
  return valores.map(v => ({ tipo, valor: v, etiqueta: opciones.find(o => o.valor === v)?.texto ?? v }));
}

export function armarAlcances(tipo: string, valores: string[], opciones: Opcion[]): Etiquetado[] {
  if (tipo === 'TODO' || tipo === 'SU_CLIENTE') return [{ tipo, valor: null, etiqueta: ALCANCES[tipo] }];
  return valores.map(v => ({ tipo, valor: v, etiqueta: opciones.find(o => o.valor === v)?.texto ?? v }));
}

export function textoError(e: unknown, respaldo: string): string {
  const err = e as { error?: { message?: string } };
  return err?.error?.message ?? respaldo;
}
