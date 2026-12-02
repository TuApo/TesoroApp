/**
 * Datos de prueba del módulo Aspirante (solo los usan los specs). Una ficha ficticia con el bloque
 * `formulario` del backend (InscripcionCampos) y un doble de CatalogosAspiranteService que no hace
 * peticiones (los specs no prueban los catálogos).
 */
import { signal } from '@angular/core';

import { ClaveSeccionIC, FichaAspirante, FichaRespuesta, FormularioInscripcion, SECCIONES_IC } from '../models/ficha.model';

/** Faltan por sección de InscripcionCampos; lo que no se nombra va completo. */
export function formularioDePrueba(faltan: Partial<Record<ClaveSeccionIC, number>> = { RESIDENCIA: 3 }): FormularioInscripcion {
  const secciones = SECCIONES_IC.map((s) => ({ clave: s.clave, etiqueta: s.etiqueta, porcentaje: null, faltan: faltan[s.clave] ?? 0 }));
  const total = secciones.reduce((n, s) => n + s.faltan, 0);
  const aplican = 100;
  const llenos = aplican - total;
  return {
    porcentaje: total ? Math.min(99, llenos) : 100,
    tramo: total ? '76-99' : '100',
    aplican,
    llenos,
    secciones,
    faltantes: [],
  };
}

/** Ficha ficticia (documento de pruebas, no es de nadie). */
export function fichaDePrueba(extra: Partial<FichaAspirante> = {}): FichaAspirante {
  return {
    tipo_doc: 'CC',
    numero_documento: '999000111',
    primer_nombre: 'ANA',
    primer_apellido: 'PRUEBA',
    residencia: { barrio: 'CENTRO' },
    ...extra,
  };
}

export function respuestaDePrueba(extra: Partial<FichaRespuesta> = {}): FichaRespuesta {
  return {
    existe: true,
    candidato_id: 7,
    pendiente_revision: false,
    ficha: fichaDePrueba(),
    adjuntos: { hoja_de_vida: null, foto: null, cedula_frente: null, cedula_reverso: null, soportes_hijos: [] },
    base: { tipo_doc: 'CC', numero_documento: '999000111', correo: null, nombres: 'ANA', apellidos: 'PRUEBA', celular: null },
    requiere_vinculo: false,
    vinculo_por_fecha: true,
    vinculo: null,
    formulario: formularioDePrueba(),
    ...extra,
  };
}

/** Doble de CatalogosAspiranteService: listo y sin opciones (no pide nada al backend). */
export function catalogosDePrueba() {
  return {
    estado: signal<'inicial' | 'cargando' | 'listo' | 'error'>('listo').asReadonly(),
    cargar: () => Promise.resolve(),
    opcionesPara: () => [],
    etiquetaDe: (_clave: unknown, valor: unknown) => String(valor ?? ''),
  };
}

/** Guarda el `user` de localStorage y deja uno con ese rol; devuelve cómo restaurarlo. */
export function sesionDePrueba(rol: string): () => void {
  let antes: string | null = null;
  try {
    antes = localStorage.getItem('user');
    localStorage.setItem('user', JSON.stringify({ id: 'prueba-aspirante', rol, roles: [rol] }));
  } catch {
    /* sin storage: el modo cae en «propio» */
  }
  return () => {
    try {
      if (antes === null) localStorage.removeItem('user');
      else localStorage.setItem('user', antes);
    } catch {
      /* nada */
    }
  };
}
