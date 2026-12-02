/**
 * Tablero de AFILIACIONES (GET /gestion_afiliaciones/tablero, ms-hr). Solo lectura.
 * Los nombres van en camelCase porque la respuesta pasa por `conAliasCamel`.
 */

export type BaseTablero = 'ingreso' | 'firma';

export interface FiltroTablero {
  desde: string;          // YYYY-MM-DD
  hasta: string;          // YYYY-MM-DD
  base: BaseTablero;
  empresa: string;        // '' | APOYO_LABORAL | TU_ALIANZA
  empresaUsuaria: string; // clave normalizada
  empresaUsuariaEtiqueta?: string;
  oficina: string;
}

export interface TableroAfiliaciones {
  rango: { desde: string; hasta: string; base: BaseTablero; hoy: string; gran: 'dia' | 'semana' };
  kpis: {
    total: number;
    porConfirmar: number;
    porIngresar: number;
    confirmados: number;
    validacionCompleta: number;
    afiliados: number;
    avanceAfiliacion: number;
  };
  validadores: { clave: ValidadorClave; etiqueta: string; confirmados: number; pendientes: number }[];
  /** SIN_TRAMITE | POR_ENVIAR | RADICADA | CON_RESPUESTA | CONFIRMADA | RECHAZADA → contratos. */
  etapas: Record<string, number>;
  adres: { activo: number; noActivo: number; sinConsultar: number; subsidiado: number; epsDistinta: number };
  eps: {
    sinEps: number;
    sinPlantilla: number;
    epsSinPlantilla: ConteoTablero[];
    sinCanal: number;
    epsSinCanal: ConteoTablero[];
  };
  envios: { porEnviar: number; lotes: number; lotesFallidos: number; personasEnviadas: number };
  tendencia: PuntoTablero[];
  porEps: GrupoTablero[];
  porEmpresaUsuaria: GrupoTablero[];
  porOficina: GrupoTablero[];
  pendientes: PendienteTablero[];
  avisos: string[];
}

export type ValidadorClave = 'AFILIACIONES' | 'COORDINADOR' | 'NOMINA' | 'PAGO_SEGURIDAD';

export interface ConteoTablero { clave: string; etiqueta: string; total: number; }

export interface PuntoTablero {
  fecha: string;
  total: number;
  confirmados: number;
  afiliados: number;
  rechazados: number;
}

export interface GrupoTablero {
  clave: string;
  etiqueta: string;
  total: number;
  porConfirmar: number;
  confirmados: number;
  sinTramite: number;
  porEnviar: number;
  /** Remitidos (RADICADA) + con respuesta: esperando a la EPS. */
  enEps: number;
  afiliados: number;
  rechazados: number;
  adresNoActivo: number;
  conPlantilla?: boolean | null;
  /** CORREO | PLATAFORMA | MANUAL | INACTIVA | null (sin canal). */
  canal?: string | null;
}

export interface PendienteTablero {
  clave: string;
  titulo: string;
  detalle: string;
  total: number;
  d0a2: number;
  d3a7: number;
  d8a15: number;
  d16mas: number;
  masAntiguoDias: number;
  medidoDesde: string;
}
