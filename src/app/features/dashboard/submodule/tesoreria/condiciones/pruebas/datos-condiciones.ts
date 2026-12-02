import type { Condiciones, Revision, ResultadoPrueba } from '../servicios/condiciones-api';

/**
 * Datos de ejemplo de «Condiciones de topes» con la forma acordada con el backend
 * (`PACTO-INICIO-CONDICIONES.md`, «Acordado»). Los valores son los vigentes el 12-nov-2026
 * (versión 1 del escritorio). Solo para pruebas y el arnés visual: no los importa ninguna pantalla.
 */

const COLUMNAS_DEUDA = [
  ['saldos', 'Saldos'], ['fondos', 'Fondo de empleados (aporte)'], ['mercados', 'Mercados'],
  ['prestamo_para_descontar', 'Préstamo por descontar'], ['casino', 'Casino'], ['valor_anchetas', 'Anchetas'],
  ['fondo', 'Fondo'], ['carnet', 'Carné'], ['seguro_funerario', 'Seguro funerario'],
  ['prestamo_para_hacer', 'Préstamo para hacer'], ['anticipo_liquidacion', 'Anticipo de liquidación'], ['cuentas', 'Cuentas'],
];

export function condicionesDeEjemplo(cambios: Partial<Condiciones> = {}): Condiciones {
  return {
    puede_editar: true,
    motivo_solo_lectura: null,
    version: '3f9a1c0b7e2d4a51',
    actualizado_en: '2026-10-14T20:00:00Z',
    actualizado_por: 'Carga inicial desde el escritorio',
    escritorio: { candado: true, version_pendiente: null, aviso: null },
    limites: { multiplo: 10000, monto_maximo_absoluto: 5000000, cuotas_minimas: 1, cuotas_maximas_permitidas: 6, dias_maximos: 3650 },
    pestanas: [
      {
        clave: 'MERCADO', titulo: 'Mercado',
        escalera: {
          regla: 'MERCADO_TOPE_ANTIGUEDAD',
          tramos: [
            { desde_dias: 0, hasta_dias: 0, tope: 0 },
            { desde_dias: 1, hasta_dias: 7, tope: 100000 },
            { desde_dias: 8, hasta_dias: 15, tope: 200000 },
            { desde_dias: 16, hasta_dias: 30, tope: 350000 },
            { desde_dias: 31, hasta_dias: 45, tope: 400000 },
            { desde_dias: 46, hasta_dias: 60, tope: 600000 },
            { desde_dias: 61, hasta_dias: null, tope: 800000 },
          ],
          bonos: [
            { id: 4, nombre: 'Bono rol TIENDA', tipo_sujeto: 'ROL', sujeto: 'TIENDA', valor: 50000, min_dias: null, max_dias: null, activo: true, excluye: 'Bono antiguedad 60 dias' },
            { id: 6, nombre: 'Bono antiguedad 60 dias', tipo_sujeto: 'TODOS', sujeto: null, valor: 150000, min_dias: 61, max_dias: null, activo: false, excluye: null },
          ],
        },
        campos: [
          { codigo: 'MERCADO_CUOTAS_MAXIMAS', etiqueta: 'Máximo de cuotas', tipo: 'ENTERO', valor: 2, min: 1, max: 6,
            ayuda: 'Quincenas en que se puede diferir. Con más de 2 la observación es obligatoria.', editable: true },
          { codigo: 'MERCADO_VENTANA_INGRESO', etiqueta: 'Ventana de espera según la fecha de ingreso', tipo: 'SI_NO', valor: false,
            ayuda: 'Quien ingresa del 11 al 15 espera hasta el 20; del 26 al 31, hasta el 5 del mes siguiente.', editable: true },
          { codigo: 'AUTORIZACION_DIAS_VIGENCIA', etiqueta: 'Un bono no reclamado vence a los (días)', tipo: 'ENTERO', valor: 15, min: 1, max: 90,
            ayuda: 'Si nadie lo marca como ejecutado en estos días, el bono vence y deja de restar cupo.', editable: true },
          { codigo: 'MERCADO_ESTADO_PERSONA', etiqueta: 'Solo personas activas y sin bloqueo', tipo: 'SI_NO', valor: true, ayuda: null, editable: false },
        ],
      },
      {
        clave: 'PRESTAMO', titulo: 'Préstamo', escalera: null,
        campos: [
          { codigo: 'PRESTAMO_TOPE_ACUMULADO', etiqueta: 'Tope acumulado', tipo: 'DINERO', valor: 250000, min: 0, max: 5000000, multiplo: 10000, ayuda: 'Lo máximo que puede deber en préstamos.', editable: true },
          { codigo: 'PRESTAMO_MONTO_MAXIMO', etiqueta: 'Monto máximo por préstamo', tipo: 'DINERO', valor: 250000, min: 0, max: 5000000, multiplo: 10000, ayuda: null, editable: true },
          { codigo: 'PRESTAMO_CUOTAS_MAXIMAS', etiqueta: 'Máximo de cuotas', tipo: 'ENTERO', valor: 4, min: 1, max: 6, ayuda: null, editable: true },
          { codigo: 'PRESTAMO_ANTIGUEDAD_MINIMA', etiqueta: 'Antigüedad mínima (meses)', tipo: 'ENTERO', valor: 2, min: 0, max: 60, ayuda: null, editable: true },
          { codigo: 'PRESTAMO_BLOQUEO_ESTACIONAL', etiqueta: 'Meses sin préstamos', tipo: 'MESES', valor: [12, 1, 6, 7], ayuda: 'Ningún mes marcado = se presta todo el año.', editable: true },
          { codigo: 'PRESTAMO_NO_FONDO', etiqueta: 'No se presta a quien ahorra en el fondo', tipo: 'SI_NO', valor: true, ayuda: null, editable: true },
          { codigo: 'PRESTAMO_SIN_DEUDA_MERCADO', etiqueta: 'Deudas que bloquean el préstamo', tipo: 'LISTA_SI_NO',
            valor: COLUMNAS_DEUDA.map(([clave, etiqueta]) => ({ clave, etiqueta, cuenta: clave === 'mercados' || clave === 'valor_anchetas' })),
            ayuda: 'Ninguna marcada = esta regla se apaga.', editable: true },
          { codigo: 'PRESTAMO_ESTADO_PERSONA', etiqueta: 'Solo personas activas y sin bloqueo', tipo: 'SI_NO', valor: true, ayuda: null, editable: false },
        ],
      },
      {
        clave: 'DEUDA', titulo: 'Qué cuenta como deuda', escalera: null,
        campos: [
          { codigo: 'CONTAR_PENDIENTES', etiqueta: 'Lo autorizado y no recogido resta cupo', tipo: 'SI_NO', valor: true, ayuda: null, editable: true },
          { codigo: 'ROLES_EXCEPCION', etiqueta: 'Roles sin tope', tipo: 'LISTA_SI_NO',
            valor: [{ clave: 'GERENCIA', etiqueta: 'GERENCIA', cuenta: true }, { clave: 'ADMIN', etiqueta: 'ADMIN', cuenta: false }, { clave: 'TESORERIA', etiqueta: 'TESORERIA', cuenta: false }],
            ayuda: 'Sus autorizaciones quedan marcadas como excepción.', editable: true },
          { codigo: 'DEUDA_COLUMNAS', etiqueta: 'Columnas que suman deuda', tipo: 'LISTA_SI_NO',
            valor: COLUMNAS_DEUDA.map(([clave, etiqueta]) => ({ clave, etiqueta, cuenta: true })),
            ayuda: 'El motor suma siempre las 12 columnas.', editable: false },
          { codigo: 'MONTO_MAXIMO_ABSOLUTO', etiqueta: 'Tope duro de seguridad', tipo: 'DINERO', valor: 5000000, ayuda: 'Ninguna autorización lo supera, ni con excepción de rol.', editable: false },
        ],
      },
    ],
    roles_atencion: [{ clave: '', etiqueta: 'Rol sin bono' }, { clave: 'TIENDA', etiqueta: 'TIENDA' }, { clave: 'ESPECIAL', etiqueta: 'ESPECIAL' }],
    indicadores: {
      cambios_30_dias: 0, ultimo_cambio: { en: '2026-10-14T20:00:00Z', por: 'Carga inicial', motivo: null },
      activos_evaluados: 6801, activos_sin_cupo_mercado: 131, corte_fecha: '2026-11-12T20:00:00Z', avisos_escritorio: 0,
    },
    ...cambios,
  };
}

export function revisionDeEjemplo(cambios: Partial<Revision> = {}): Revision {
  return {
    validaciones: [
      { pestana: 'DEUDA', nivel: 'AVISO', codigo: 'PENDIENTES_VIEJAS_RESTAN', mensaje: '4.123 autorizaciones pendientes de más de 15 días siguen restando cupo.', campo: 'CONTAR_PENDIENTES' },
      { pestana: 'PRESTAMO', nivel: 'AVISO', codigo: 'TOPE_IGUAL_MONTO', mensaje: 'El tope acumulado es igual al monto máximo: quien deba algo no podrá pedir el máximo.', campo: 'PRESTAMO_TOPE_ACUMULADO' },
    ],
    cambios: [],
    afectados: { activos: 6801, suben: 0, bajan: 0, quedan_en_cero: 131, cupo_total_antes: 3120450000, cupo_total_despues: 3120450000, ejemplos: [] },
    casos: [
      { nombre: 'Recién ingresado (5 días)', caso: { tipo_operacion: 'MERCADO', fecha_ingreso: '2026-11-07', ya_debe: 0, pide: 100000, rol: '' },
        hoy: { puede: true, le_quedan: 0 }, con_cambio: { puede: true, le_quedan: 0 } },
      { nombre: '20 días, debe $ 150.000', caso: { tipo_operacion: 'MERCADO', fecha_ingreso: '2026-10-23', ya_debe: 150000, pide: 100000, rol: '' },
        hoy: { puede: true, le_quedan: 100000 }, con_cambio: { puede: true, le_quedan: 100000 } },
      { nombre: 'Antiguo con rol TIENDA', caso: { tipo_operacion: 'MERCADO', fecha_ingreso: '2025-01-10', ya_debe: 0, pide: 300000, rol: 'TIENDA' },
        hoy: { puede: true, le_quedan: 550000 }, con_cambio: { puede: true, le_quedan: 550000 } },
      { nombre: 'Préstamo en diciembre', caso: { tipo_operacion: 'PRESTAMO', fecha_ingreso: '2025-06-01', ya_debe: 0, pide: 200000, rol: '', fecha: '2026-12-10' },
        hoy: { puede: false, le_quedan: 0 }, con_cambio: { puede: false, le_quedan: 0 } },
      { nombre: 'Préstamo con 1 mes', caso: { tipo_operacion: 'PRESTAMO', fecha_ingreso: '2026-10-12', ya_debe: 0, pide: 100000, rol: '' },
        hoy: { puede: false, le_quedan: 0 }, con_cambio: { puede: false, le_quedan: 0 } },
    ],
    ...cambios,
  };
}

export function pruebaDeEjemplo(cambios: Partial<ResultadoPrueba> = {}): ResultadoPrueba {
  return {
    dias_trabajados: 20,
    ingreso_texto: '22 oct 2026',
    hoy: { puede: true, tope: 350000, bono: 0, usado: 0, disponible: 350000, le_quedan: 350000, motivo: null, reglas: [] },
    con_cambio: { puede: true, tope: 350000, bono: 0, usado: 0, disponible: 350000, le_quedan: 350000, motivo: null, reglas: [] },
    frase: 'Ingresó el 22 oct 2026 y lleva 20 días: su tope es $350.000. Le quedan $350.000 disponibles.',
    ...cambios,
  };
}
