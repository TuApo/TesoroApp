import type { DefinicionPlantilla } from './definicion';

/**
 * Las plantillas de carga de tesorería que ya usan el componente común (REQUISITOS §F8).
 * Cada título de columna es el que lee el destino: no se cambia sin cambiar también quien lo lee.
 * Otras pantallas (comercializadora, feria) declaran las suyas en su carpeta con la misma forma.
 */

const SINONIMOS_CEDULA = ['NUMERO DE DOCUMENTO', 'NUMERO DOCUMENTO', 'NUMERO_DOCUMENTO', 'DOCUMENTO', 'IDENTIFICACION', 'CC'];

/**
 * Actualización de saldos (T-CARGA-2). Destino: `POST /gestion_tesoreria/v2/saldos/previsualizar`
 * (multipart `file` o JSON `filas`), que lee `CEDULA, SALDO, DESCUENTO_FONDO, TEMPORAL, USUARIA`
 * (`LectorPlantillaSaldos`, ms-payroll) con los mismos sinónimos que se declaran aquí.
 */
export const PLANTILLA_SALDOS: DefinicionPlantilla = {
  id: 'saldos',
  titulo: 'Actualización de saldos',
  descripcion: 'Saldo que debe cada persona después del descuento de nómina. Primero se ve el cruce con tesorería '
    + '(saldo actual y nuevo de cada persona); nada cambia hasta aplicar.',
  archivo: 'plantilla_saldos',
  hoja: 'Saldos',
  unica: 'cedula',
  maxFilas: 20_000,
  columnas: [
    { clave: 'cedula', titulo: 'CEDULA', etiqueta: 'Cédula', tipo: 'cedula', obligatoria: true, sinonimos: SINONIMOS_CEDULA,
      ayuda: 'Número de documento sin puntos. Los documentos de extranjeros y PPT llevan una X delante (X1234567).',
      ejemplo: '1099999001', anchoExcel: 18, anchoWeb: 150 },
    { clave: 'saldo', titulo: 'SALDO', etiqueta: 'Saldo', tipo: 'dinero', obligatoria: true,
      sinonimos: ['SALDOS', 'SALDO PENDIENTE', 'SALDO_PENDIENTE'],
      ayuda: 'Saldo total que la persona debe después del descuento de nómina. Reemplaza el saldo que tiene tesorería.',
      ejemplo: '150000', anchoExcel: 16, anchoWeb: 140 },
    { clave: 'descuento_fondo', titulo: 'DESCUENTO_FONDO', etiqueta: 'Descuento de fondo', tipo: 'dinero',
      sinonimos: ['DESCUENTO FONDO', 'DESCUENTO DE FONDO', 'DESCUENTO DEL FONDO', 'FONDO', 'FONDOS'],
      ayuda: 'Descuento del fondo de empleados. Vacía = el que tiene tesorería no cambia (no se pone en cero a nadie).',
      ejemplo: '20000', anchoExcel: 20, anchoWeb: 160 },
    { clave: 'temporal', titulo: 'TEMPORAL', etiqueta: 'Temporal', tipo: 'texto', informativa: true, sinonimos: ['EMPRESA'], maximo: 120,
      ayuda: 'Informativa: no cambia nada.', ejemplo: 'APOYO LABORAL TS', anchoExcel: 24, anchoWeb: 170 },
    { clave: 'usuaria', titulo: 'USUARIA', etiqueta: 'Usuaria', tipo: 'texto', informativa: true,
      sinonimos: ['EMPRESA USUARIA', 'EMPRESA_USUARIA', 'FINCA'], maximo: 120,
      ayuda: 'Informativa: no cambia nada.', ejemplo: 'FLORES LA ESPERANZA', anchoExcel: 30, anchoWeb: 190 },
  ],
  instrucciones: [
    'Una cédula por fila con el SALDO que queda después del descuento de nómina (si descontó dos cuotas, el saldo debe bajar en esas dos).',
    'Las cédulas que no estén en tesorería se informan en el cruce y no se crean.',
    'Sube el archivo en Tesorería › Consulta › Cargas masivas › Actualizar saldos, o pega las filas en la tabla de la página.',
    'Primero se previsualiza: la pantalla muestra el saldo actual y el nuevo de cada persona antes de aplicar nada.',
  ],
  ejemplos: [
    { cedula: '1099999001', saldo: '150000', descuento_fondo: '20000', temporal: 'APOYO LABORAL TS', usuaria: 'FLORES LA ESPERANZA' },
    { cedula: 'X5551234', saldo: '0', descuento_fondo: '', temporal: 'TU ALIANZA', usuaria: 'JARDINES DE LOS ANDES' },
  ],
};

/**
 * Actualizar estados (T-CARGA-3): lista de cédulas a INACTIVAR en tesorería. La lee la página
 * (`cedulas-de-hoja.ts`), que busca a cada persona antes de confirmar.
 */
export const PLANTILLA_ESTADOS: DefinicionPlantilla = {
  id: 'estados',
  titulo: 'Personas a inactivar en tesorería',
  descripcion: 'Lista de cédulas que se marcarán como INACTIVAS en tesorería. Antes de confirmar, la página busca a cada '
    + 'persona y muestra su nombre.',
  archivo: 'plantilla_estados_inactivos',
  hoja: 'Estados',
  unica: 'cedula',
  maxFilas: 20_000,
  columnas: [
    { clave: 'cedula', titulo: 'CEDULA', etiqueta: 'Cédula', tipo: 'cedula', obligatoria: true, sinonimos: SINONIMOS_CEDULA,
      ayuda: 'Número de documento sin puntos. Extranjeros y PPT con una X delante (X1234567).', ejemplo: '1099999001',
      anchoExcel: 20, anchoWeb: 220 },
  ],
  instrucciones: [
    'Una cédula por fila: solo las personas que deben quedar INACTIVAS.',
    'Al subirla, la página busca a cada persona en tesorería y te muestra su nombre antes de confirmar.',
    'Las cédulas que no existen, las que ya están inactivas y las que tienen dos fichas (con y sin X) no se envían.',
  ],
  ejemplos: [{ cedula: '1099999001' }, { cedula: 'X5551234' }],
};

/**
 * Carga de retirados (pedido de Nathalia, 13-nov): las personas que se retiraron y el día. Destino:
 * `POST /gestion_tesoreria/v2/activos/retiros/simular` y `/aplicar` (ms-payroll), que reciben las filas
 * en JSON. La lee la página (`cargas-masivas/carga-retirados/filas-retiros.ts`): la cédula, estricta;
 * una fecha de Excel pasa a AAAA-MM-DD y un texto DD/MM/AAAA viaja tal cual (el servidor decide).
 */
export const PLANTILLA_RETIRADOS: DefinicionPlantilla = {
  id: 'retirados',
  titulo: 'Carga de retirados',
  descripcion: 'Personas que se retiraron y el día del retiro. Al cargarla quedan RETIRADAS en la web y en la Tienda; '
    + 'el programa calcula cuánto quedó debiendo cada una antes de confirmar.',
  archivo: 'plantilla_retirados',
  hoja: 'Retirados',
  unica: 'cedula',
  maxFilas: 2_000,
  columnas: [
    { clave: 'cedula', titulo: 'CEDULA', etiqueta: 'Cédula', tipo: 'cedula', obligatoria: true,
      sinonimos: [...SINONIMOS_CEDULA, 'CEDULA DE CIUDADANIA', 'NUMERO DE CEDULA'],
      ayuda: 'Número de documento sin puntos. Extranjeros y PPT con una X delante (X1234567).', ejemplo: '1099999001',
      anchoExcel: 18, anchoWeb: 160 },
    { clave: 'fecha_retiro', titulo: 'FECHA_RETIRO', etiqueta: 'Fecha de retiro', tipo: 'fecha', obligatoria: true,
      sinonimos: ['FECHA RETIRO', 'FECHA DE RETIRO', 'RETIRO', 'FECHA DEL RETIRO'],
      ayuda: 'Día en que la persona se retiró, DD/MM/AAAA. No puede ser un día que aún no llega.', ejemplo: '15/11/2026',
      anchoExcel: 16, anchoWeb: 150 },
    { clave: 'observacion', titulo: 'OBSERVACION', etiqueta: 'Observación', tipo: 'texto', maximo: 500,
      sinonimos: ['OBSERVACIONES', 'NOTA', 'NOTAS', 'MOTIVO RETIRO', 'MOTIVO DE RETIRO', 'MOTIVO DEL RETIRO'],
      ayuda: 'Opcional: algo que convenga recordar de este retiro.', ejemplo: 'Renuncia voluntaria',
      anchoExcel: 40, anchoWeb: 260 },
  ],
  instrucciones: [
    'Una fila por persona que se retiró, con el día del retiro.',
    'Al subirla, la página muestra a quién corresponde cada cédula y cuánto queda debiendo antes de confirmar nada.',
    'Solo se cargan las personas que hoy están activas. Las que ya estaban retiradas, las que no existen y las que reingresaron después de esa fecha no se cargan.',
    'Máximo 2.000 filas por carga.',
  ],
  ejemplos: [{ cedula: '1099999001', fecha_retiro: '15/11/2026', observacion: 'Renuncia voluntaria' }],
};

/**
 * Desprendibles de pago. Destino: `POST /Desprendibles/crear_desprendibles` (ms-payroll) con
 * `{ datos: [{ No, Cedula, Nombre, … }] }`: las claves de las columnas son las del servidor y los
 * títulos, los de la plantilla de siempre (los archivos viejos se siguen leyendo).
 */
export const PLANTILLA_DESPRENDIBLES: DefinicionPlantilla = {
  id: 'desprendibles',
  titulo: 'Desprendibles de pago',
  descripcion: 'Una fila por persona y quincena con los enlaces de sus documentos (desprendible, certificaciones, cartas…).',
  archivo: 'plantilla_desprendibles',
  hoja: 'Desprendibles',
  unica: 'Cedula',
  unicaJunto: ['CONCEPTO'],
  maxFilas: 20_000,
  columnas: [
    { clave: 'No', titulo: 'No', etiqueta: 'No.', tipo: 'texto', maximo: 255, sinonimos: ['NUMERO', 'NRO', 'N'],
      ayuda: 'Consecutivo de la hoja de nómina.', ejemplo: '779', anchoExcel: 8, anchoWeb: 70 },
    { clave: 'Cedula', titulo: 'Cedula', etiqueta: 'Cédula', tipo: 'cedula', obligatoria: true, sinonimos: SINONIMOS_CEDULA,
      ayuda: 'Número de documento sin puntos (X delante para extranjeros y PPT).', ejemplo: '1003741601', anchoExcel: 16, anchoWeb: 130 },
    { clave: 'Nombre', titulo: 'Nombre', etiqueta: 'Nombre', tipo: 'texto', obligatoria: true, maximo: 255, sinonimos: ['NOMBRES', 'NOMBRE COMPLETO'],
      ayuda: 'Apellidos y nombres.', ejemplo: 'PEREZ GALEANO BRANDON MAURICIO', anchoExcel: 34, anchoWeb: 240 },
    { clave: 'Ingreso', titulo: 'Ingreso', etiqueta: 'Ingreso', tipo: 'fecha', vacioComo: '-', sinonimos: ['FECHA INGRESO', 'FECHA DE INGRESO'],
      ayuda: 'Fecha de ingreso, DD/MM/AAAA.', ejemplo: '14/10/2026', anchoExcel: 12, anchoWeb: 110 },
    { clave: 'Retiro', titulo: 'Retiro', etiqueta: 'Retiro', tipo: 'fecha', vacioComo: '-', sinonimos: ['FECHA RETIRO', 'FECHA DE RETIRO'],
      ayuda: 'Fecha de retiro, DD/MM/AAAA. «-» si sigue activa.', ejemplo: '-', anchoExcel: 12, anchoWeb: 110 },
    { clave: 'Finca', titulo: 'Finca', etiqueta: 'Finca', tipo: 'texto', maximo: 255, sinonimos: ['EMPRESA USUARIA', 'USUARIA', 'CENTRO DE COSTO'],
      ayuda: 'Finca o centro de costo.', ejemplo: 'LA NENA', anchoExcel: 22, anchoWeb: 160 },
    { clave: 'Telefono', titulo: 'Telefono', etiqueta: 'Teléfono', tipo: 'texto', maximo: 255, sinonimos: ['CELULAR', 'TELEFONO CELULAR'],
      ayuda: 'Celular de contacto.', ejemplo: '3134288551', anchoExcel: 14, anchoWeb: 120 },
    { clave: 'CONCEPTO', titulo: 'CONCEPTO', etiqueta: 'Concepto', tipo: 'texto', obligatoria: true, maximo: 255,
      sinonimos: ['QUINCENA', 'PERIODO'],
      ayuda: 'La quincena o el concepto, igual para toda la carga (así se agrupan las quincenas).',
      ejemplo: 'NOMINA DEL 16 al 31 OCTUBRE 2026', anchoExcel: 34, anchoWeb: 230 },
    { clave: 'Desprendibles', titulo: 'Desprendibles', etiqueta: 'Desprendible', tipo: 'enlace', vacioComo: '-', maximo: 255,
      sinonimos: ['DESPRENDIBLE', 'LINK DESPRENDIBLE'],
      ayuda: 'Enlace https del desprendible (Drive). «-» si no hay.', ejemplo: 'https://drive.google.com/file/d/…/view',
      anchoExcel: 40, anchoWeb: 240 },
    { clave: 'Certificaciones', titulo: 'Certificaciones', etiqueta: 'Certificaciones', tipo: 'enlace', vacioComo: '-', maximo: 255,
      sinonimos: ['CERTIFICACION'], ayuda: 'Enlace https. «-» si no hay.', ejemplo: '-', anchoExcel: 30, anchoWeb: 200 },
    { clave: 'Cartas_Retiro', titulo: 'Cartas_Retiro', etiqueta: 'Cartas de retiro', tipo: 'enlace', vacioComo: '-', maximo: 255,
      sinonimos: ['CARTAS RETIRO', 'CARTA RETIRO', 'CARTA DE RETIRO'], ayuda: 'Enlace https. «-» si no hay.', ejemplo: '-',
      anchoExcel: 30, anchoWeb: 200 },
    { clave: 'Carta_Cesantias', titulo: 'Carta_Cesantias', etiqueta: 'Carta de cesantías', tipo: 'enlace', vacioComo: '-', maximo: 255,
      sinonimos: ['CARTA CESANTIAS', 'CARTA DE CESANTIAS', 'CESANTIAS'], ayuda: 'Enlace https. «-» si no hay.', ejemplo: '-',
      anchoExcel: 30, anchoWeb: 200 },
    { clave: 'Entrevista_Retiro', titulo: 'Entrevista_Retiro', etiqueta: 'Entrevista de retiro', tipo: 'enlace', vacioComo: '-', maximo: 255,
      sinonimos: ['ENTREVISTA RETIRO', 'ENTREVISTA DE RETIRO'], ayuda: 'Enlace https. «-» si no hay.', ejemplo: '-',
      anchoExcel: 30, anchoWeb: 200 },
    { clave: 'Correo', titulo: 'Correo', etiqueta: 'Correo', tipo: 'correo', vacioComo: '-', maximo: 255,
      sinonimos: ['EMAIL', 'E-MAIL', 'CORREO ELECTRONICO'], ayuda: 'Correo de la persona (a donde se envía el desprendible).',
      ejemplo: 'nombre@gmail.com', anchoExcel: 30, anchoWeb: 220 },
    { clave: 'Confirmacion_Envio', titulo: 'Confirmacion_Envio', etiqueta: 'Confirmación de envío', tipo: 'texto', maximo: 255,
      sinonimos: ['CONFIRMACION ENVIO', 'CONFIRMACION DE ENVIO'], ayuda: 'Constancia del envío por correo («ok» o vacío).',
      ejemplo: 'ok', anchoExcel: 14, anchoWeb: 140 },
  ],
  instrucciones: [
    'Una fila por persona y quincena. El CONCEPTO es la quincena, escrito igual en todas las filas de la carga.',
    'Los enlaces deben empezar por https:// (los de Drive se copian con «Compartir › Copiar enlace»). Si no hay documento, escribe «-».',
    'La cédula va sin puntos; con X delante para extranjeros y PPT.',
  ],
  ejemplos: [{
    No: '779', Cedula: '1003741601', Nombre: 'PEREZ GALEANO BRANDON MAURICIO', Ingreso: '14/10/2026', Retiro: '-', Finca: 'LA NENA',
    Telefono: '3134288551', CONCEPTO: 'NOMINA DEL 16 al 31 OCTUBRE 2026', Desprendibles: 'https://drive.google.com/file/d/EJEMPLO/view',
    Certificaciones: '-', Cartas_Retiro: '-', Carta_Cesantias: '-', Entrevista_Retiro: '-', Correo: 'nombre@gmail.com', Confirmacion_Envio: 'ok',
  }],
};

/*
 * La plantilla de «Cambio masivo de correos» NO está en este catálogo a propósito (coordinador, 12-nov):
 * ms-hr no tiene `POST /contratacion/candidatos/emails/bulk-update` y crearlo cambia correos de candidatos en
 * contratación; lo decide el usuario. Si se aprueba, se define aquí con las columnas `Cedula, Correo`.
 */
