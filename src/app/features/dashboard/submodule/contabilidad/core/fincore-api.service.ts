import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Observable, defer, from, switchMap } from 'rxjs';

import { FincoreContexto } from './fincore-contexto.service';
import {
  Comprobante, ComprobanteIn, Cuenta, Empresa, FilaBalance, Hallazgo, Inicio, Linaje, Movimiento, ParamEfectivo,
  ParamFila, ParamVersion, ParamDefinicion, Periodo, ResultadoImpuestos, Tercero,
} from './fincore.models';
import {
  Aprendizaje, ArchivoInscripcion, CanalLote, CargaExtracto, ConectorCuenta, ConectorIn, Consentimiento, ConsentimientoIn, EstadoBreB, EstadoEntrega, GrupoSugerencias,
  Inscripcion, InscripcionIn, LecturaRespuesta, LoteBanco, MetricasConciliacion, NivelSugerencia, PlantillaBancaria, PreviaExtracto, Proveedores, ResultadoBreB,
  ResultadoConfirmarVarias, ResultadoEntrega, ResultadoResolucion, ResumenSugerencias, TipoLlave, ValidacionLote,
} from './bancos.models';
import {
  Anticipo, AnticipoIn, AplicacionAnticipo, AplicacionIn, BitacoraCobranza, CargaListaIn, ComunicacionCobranza, ComunicacionIn, DecisionListaIn, GestionCobranza, GestionIn, LecturaRut,
  OrdenCompra, OrdenCompraIn, Recepcion, RecepcionIn, ResultadoCargaLista, ResultadoCotejo, ResultadoDecisionLista, ResultadoLiberacionLista, ResultadoTareasCobranza, TresVias,
} from './cartera-operacion.models';

type Params = Record<string, string | number | boolean | null | undefined>;

/**
 * Cliente HTTP de ms-fincore. Toda llamada lleva la empresa del contexto en X-Fincore-Empresa:
 * el servidor valida que quien llama opere en ella (no hay forma de "pedir" otra por la URL).
 */
@Injectable({ providedIn: 'root' })
export class FincoreApi {
  private http = inject(HttpClient);
  private ctx = inject(FincoreContexto);

  private get base(): string { return this.ctx.base; }

  private opciones(params?: Params): { headers: HttpHeaders; params: HttpParams } {
    let headers = new HttpHeaders();
    const id = this.ctx.empresaId();
    if (id) headers = headers.set('X-Fincore-Empresa', id);
    let p = new HttpParams();
    for (const [k, v] of Object.entries(params ?? {})) {
      if (v !== null && v !== undefined && v !== '') p = p.set(k, String(v));
    }
    return { headers, params: p };
  }

  /**
   * Toda petición lleva la empresa (X-Fincore-Empresa). Si una pantalla pide datos antes de que el contexto
   * haya elegido empresa (navegador nuevo, recarga en frío), la petición espera a que cargue en lugar de
   * salir sin cabecera y recibir un 400 «Elija la empresa». Las cabeceras se arman al suscribirse.
   */
  private conEmpresa<T>(f: () => Observable<T>): Observable<T> {
    if (this.ctx.empresaId()) return f();
    return defer(() => from(this.ctx.asegurar())).pipe(switchMap(() => f()));
  }

  get<T>(ruta: string, params?: Params): Observable<T> {
    return this.conEmpresa(() => this.http.get<T>(`${this.base}${ruta}`, this.opciones(params)));
  }

  post<T>(ruta: string, cuerpo: unknown, params?: Params, extra?: Record<string, string>): Observable<T> {
    return this.conEmpresa(() => {
      const o = this.opciones(params);
      let headers = o.headers;
      for (const [k, v] of Object.entries(extra ?? {})) headers = headers.set(k, v);
      return this.http.post<T>(`${this.base}${ruta}`, cuerpo, { ...o, headers });
    });
  }

  put<T>(ruta: string, cuerpo: unknown): Observable<T> {
    return this.conEmpresa(() => this.http.put<T>(`${this.base}${ruta}`, cuerpo, this.opciones()));
  }

  delete<T>(ruta: string): Observable<T> {
    return this.conEmpresa(() => this.http.delete<T>(`${this.base}${ruta}`, this.opciones()));
  }

  descargar(ruta: string, params?: Params): Observable<Blob> {
    return this.conEmpresa(() => this.http.get(`${this.base}${ruta}`, { ...this.opciones(params), responseType: 'blob' }));
  }

  // ── Inicio / estado ──────────────────────────────────────────────────────
  inicio(anio: number, periodo: number) { return this.get<Inicio>('/inicio', { anio, periodo }); }
  estado() { return this.get<Record<string, any>>('/estado'); }

  // ── Empresas ─────────────────────────────────────────────────────────────
  empresas() { return this.get<Empresa[]>('/empresas'); }
  paquetesBase() { return this.get<{ codigo: string; version: string; sector: string; descripcion: string; cuentas: number }[]>('/empresas/paquetes-base'); }
  crearEmpresa(e: Record<string, unknown>) { return this.post<{ empresa: Empresa; paquete?: unknown }>('/empresas', e); }

  // ── Plan de cuentas, dimensiones, tipos, períodos ─────────────────────────
  cuentas() { return this.get<Cuenta[]>('/cuentas'); }
  buscarCuentas(q: string, movimiento = true, limite = 20) { return this.get<Cuenta[]>('/cuentas/buscar', { q, movimiento, limite }); }
  crearCuenta(c: Record<string, unknown>) { return this.post<Cuenta>('/cuentas', c); }
  actualizarCuenta(codigo: string, c: Record<string, unknown>) { return this.put<Cuenta>(`/cuentas/${codigo}`, c); }
  activarCuenta(codigo: string, valor: boolean) { return this.post<unknown>(`/cuentas/${codigo}/activa`, null, { valor }); }
  dimensiones() { return this.get<{ dimensiones: { codigo: string; nombre: string; activa: boolean }[]; valores: { dimension: string; codigo: string; nombre: string; activa: boolean }[] }>('/dimensiones'); }
  crearValorDimension(v: Record<string, unknown>) { return this.post<unknown>('/dimensiones/valores', v); }
  tiposComprobante() { return this.get<{ codigo: string; nombre: string; prefijo: string; clase: string; subledger: string; activo: boolean }[]>('/tipos-comprobante'); }
  periodos(anio: number) { return this.get<Periodo[]>(`/periodos/${anio}`); }
  cambiarPeriodo(anio: number, periodo: number, subledger: string, estado: string, motivo?: string) {
    return this.post<Periodo>(`/periodos/${anio}/${periodo}`, { subledger, estado, motivo });
  }

  // ── Comprobantes ─────────────────────────────────────────────────────────
  comprobantes(f: Params) { return this.get<{ total: number; filas: Comprobante[] }>('/comprobantes', f); }
  comprobante(id: string) { return this.get<Comprobante>(`/comprobantes/${id}`); }
  validar(c: ComprobanteIn) { return this.post<Hallazgo[]>('/comprobantes/validar', c); }
  crearComprobante(c: ComprobanteIn) { return this.post<Comprobante>('/comprobantes', c); }
  actualizarComprobante(id: string, c: ComprobanteIn) { return this.put<Comprobante>(`/comprobantes/${id}`, c); }
  contabilizar(id: string) { return this.post<Comprobante>(`/comprobantes/${id}/contabilizar`, null); }
  reversar(id: string, motivo: string, fecha?: string) { return this.post<Comprobante>(`/comprobantes/${id}/reversar`, { motivo, fecha }); }
  descartar(id: string) { return this.delete<unknown>(`/comprobantes/${id}`); }
  linaje(id: string) { return this.get<Linaje>(`/comprobantes/${id}/linaje`); }

  // ── Reportes ─────────────────────────────────────────────────────────────
  balancePrueba(p: Params) { return this.get<{ filas: FilaBalance[]; totales: Record<string, any> }>('/reportes/balance-prueba', p); }
  situacionFinanciera(anio: number, hasta: number) { return this.get<Record<string, any>>('/reportes/situacion-financiera', { anio, hasta }); }
  resultados(anio: number, desde: number, hasta: number) { return this.get<Record<string, any>>('/reportes/resultados', { anio, desde, hasta }); }
  auxiliar(p: Params) { return this.get<{ cuenta: string; saldo_inicial: number; movimientos: Movimiento[]; total_debitos: number; total_creditos: number; saldo_final: number }>('/reportes/auxiliar', p); }
  movimientos(p: Params) { return this.get<Movimiento[]>('/reportes/movimientos', p); }
  movimientosPagina(p: Params) { return this.get<{ filas: Movimiento[]; total: number; truncado: boolean; totales: { debito: number; credito: number } }>('/reportes/movimientos/pagina', p); }
  flujoEfectivo(anio: number, desde: number, hasta: number) { return this.get<Record<string, any>>('/reportes/flujo-efectivo', { anio, desde, hasta }); }
  cambiosPatrimonio(anio: number, desde: number, hasta: number) { return this.get<Record<string, any>>('/reportes/cambios-patrimonio', { anio, desde, hasta }); }
  indicadoresFinancieros(anio: number, hasta: number) { return this.get<Record<string, any>>('/reportes/indicadores', { anio, hasta }); }
  clasificacionFlujo() { return this.get<Record<string, any>>('/reportes/clasificacion-flujo'); }
  clasificarCuentaFlujo(prefijo: string, rubro: string, motivo: string) { return this.put<Record<string, any>>(`/reportes/clasificacion-flujo/${prefijo}`, { rubro, motivo }); }
  buscarDocumentos(q: string) { return this.get<{ tipo: 'FACTURA_VENTA' | 'FACTURA_COMPRA' | 'COMPROBANTE'; id: string; numero: string | null; monto: number; fecha: string; tercero: string | null; cufe?: string | null; entry_id?: string | null }[]>('/busqueda/documentos', { q }); }
  vistasGuardadas(pantalla: string) { return this.get<Record<string, any>[]>('/vistas-guardadas', { pantalla }); }
  guardarVista(pantalla: string, nombre: string, config: unknown) { return this.post<Record<string, any>>('/vistas-guardadas', { pantalla, nombre, config }); }
  borrarVista(id: string) { return this.delete<void>(`/vistas-guardadas/${id}`); }
  verificarSaldos() { return this.get<{ integro: boolean; diferencias: unknown[] }>('/reportes/verificar-saldos'); }

  // ── Terceros ─────────────────────────────────────────────────────────────
  terceros(q: string, rol?: string, limite = 50) { return this.get<Tercero[]>('/terceros', { q, rol, limite }); }
  tercero(id: string) { return this.get<{ tercero: Tercero; cuentas_bancarias: Record<string, any>[] }>(`/terceros/${id}`); }
  dv(numero: string) { return this.get<{ numero: string; dv: string; formateado: string; existente: string }>(`/terceros/dv/${numero}`); }
  crearTercero(t: Record<string, unknown>) { return this.post<Tercero>('/terceros', t); }
  actualizarTercero(id: string, t: Record<string, unknown>) { return this.put<Tercero>(`/terceros/${id}`, t); }
  duplicados() { return this.get<Record<string, any>[]>('/terceros/duplicados'); }
  fusionar(doradoId: string, duplicadoId: string, motivo: string) { return this.post<Tercero>('/terceros/fusionar', { dorado_id: doradoId, duplicado_id: duplicadoId, motivo }); }
  agregarCuentaBancaria(id: string, c: Record<string, unknown>) { return this.post<Record<string, any>>(`/terceros/${id}/cuentas-bancarias`, c); }
  aprobarCuentaBancaria(cuentaId: string) { return this.post<Record<string, any>>(`/terceros/cuentas-bancarias/${cuentaId}/aprobar`, null); }

  // ── Parámetros ───────────────────────────────────────────────────────────
  parametros(modulo?: string, asOf?: string) { return this.get<ParamFila[]>('/parametros', { modulo, as_of: asOf }); }
  parametro(clave: string, asOf?: string, knownAt?: string) {
    return this.get<{ definicion: ParamDefinicion; efectivo: ParamEfectivo; origen: string }>(`/parametros/${clave}`, { as_of: asOf, known_at: knownAt });
  }
  versiones(clave: string) { return this.get<ParamVersion[]>(`/parametros/${clave}/versiones`); }
  crearVersion(clave: string, v: Record<string, unknown>) { return this.post<ParamVersion>(`/parametros/${clave}/versiones`, v); }
  bandejaParametros() { return this.get<ParamVersion[]>('/parametros/bandeja'); }
  enviarVersion(id: string) { return this.post<ParamVersion>(`/parametros/versiones/${id}/enviar`, null); }
  aprobarVersion(id: string) { return this.post<ParamVersion>(`/parametros/versiones/${id}/aprobar`, null); }
  rechazarVersion(id: string, motivo: string) { return this.post<ParamVersion>(`/parametros/versiones/${id}/rechazar`, { motivo }); }
  /** Con otro valor que el propuesto, `url` y `fechaConsulta` son la fuente de quien valida: la del paquete no lo respalda. */
  validarVersion(id: string, valor?: unknown, norma?: string, motivo?: string, url?: string, fechaConsulta?: string) {
    return this.post<ParamVersion>(`/parametros/versiones/${id}/validar`, { valor, norma, motivo, url, fecha_consulta: fechaConsulta });
  }
  restaurarVersion(id: string) { return this.post<ParamVersion>(`/parametros/versiones/${id}/restaurar`, null); }
  diffVersiones(a: string, b: string) { return this.get<Record<string, any>>(`/parametros/versiones/${a}/diff/${b}`); }

  // ── Impuestos, reglas, catálogos, calendario, auditoría ───────────────────
  conceptosImpuesto() { return this.get<Record<string, any>[]>('/impuestos/conceptos'); }
  simularImpuestos(s: Record<string, unknown>) { return this.post<ResultadoImpuestos>('/impuestos/simular', s); }
  probarRegla(regla: unknown, datos: unknown) { return this.post<{ resultado: unknown; verdadero: boolean; traza: string[] }>('/reglas/probar', { regla, datos }); }
  funcionesRegla() { return this.get<Record<string, string>>('/reglas/funciones'); }
  catalogos() { return this.get<{ catalogo: string; items: number; pendientes: number; version: string }[]>('/catalogos'); }
  catalogo(c: string) { return this.get<{ catalogo: string; codigo: string; nombre: string; padre: string | null; extra: unknown; estado: string; fuente: string | null }[]>(`/catalogos/${c}`); }
  festivos(anio: number) { return this.get<{ fecha: string; nombre: string; trasladado_desde: string | null; fuente: string }[]>(`/calendario/festivos/${anio}`); }
  auditoria(p: Params) { return this.get<Record<string, any>[]>('/auditoria', p); }
  verificarAuditoria() { return this.get<{ company_id: string; integra: boolean; registros_revisados: number; seq_rota: number | null; motivo: string | null; hash_final: string | null }>('/auditoria/verificar'); }
  sellos() { return this.get<Record<string, any>[]>('/auditoria/sellos'); }
  // ── Facturación electrónica [FE-*] ───────────────────────────────────────
  feTablero() { return this.get<Record<string, any>>('/facturacion/tablero'); }
  feConfig() { return this.get<Record<string, any>>('/facturacion/config'); }
  feSolicitarCambioConfig(cambios: Record<string, unknown>) { return this.post<Record<string, any>>('/facturacion/config/solicitud', cambios); }
  feAprobarCambioConfig() { return this.post<Record<string, any>>('/facturacion/config/aprobar', null); }
  feRechazarCambioConfig(motivo?: string) { return this.post<Record<string, any>>('/facturacion/config/rechazar', { motivo }); }
  feProductos() { return this.get<Record<string, any>[]>('/facturacion/productos'); }
  feGuardarProducto(p: Record<string, unknown>) { return this.post<Record<string, any>>('/facturacion/productos', p); }
  feResoluciones() { return this.get<Record<string, any>[]>('/facturacion/resoluciones'); }
  /** Camino de habilitación [FE-HAB]: pasos con el estado derivado y lo guardado por la empresa. */
  feHabilitacionPasos() { return this.get<Record<string, any>>('/facturacion/habilitacion/pasos'); }
  feGuardarPasoHabilitacion(paso: string, cambios: Record<string, unknown>) { return this.put<Record<string, any>>(`/facturacion/habilitacion/pasos/${paso}`, cambios); }
  feCrearResolucion(r: Record<string, unknown>) { return this.post<Record<string, any>>('/facturacion/resoluciones', r); }
  feActivarResolucion(id: string) { return this.post<Record<string, any>>(`/facturacion/resoluciones/${id}/activar`, null); }
  feDesactivarResolucion(id: string, motivo: string) { return this.post<Record<string, any>>(`/facturacion/resoluciones/${id}/desactivar`, { motivo }); }
  /** Filtros: tipo, estado, radian, cliente (id), q, desde, hasta, limite, offset. Trae conteos por estado y por RADIAN con los demás filtros. */
  feDocumentos(f: Params) {
    return this.get<{ total: number; filas: Record<string, any>[]; por_estado: { estado: string; n: number }[]; por_radian: { radian_estado: string; n: number }[] }>(
      '/facturacion/documentos', f);
  }
  feDescartarBorrador(id: string) { return this.delete<{ ok: boolean }>(`/facturacion/documentos/${id}`); }
  /** [FE-07] Facturación masiva EST desde una liquidación de nómina: vista previa por usuaria (costo, AIU, IVA, contrato, problemas). */
  feEstPrevia(runPk: string) { return this.get<Record<string, any>>(`/facturacion/est/nomina/${runPk}`); }
  /** Genera los BORRADORES por usuaria (idempotente); `usuarias` vacío = todas las que tengan contrato NOMINA_EST. */
  feEstGenerar(runPk: string, usuarias?: string[]) { return this.post<{ creadas: Record<string, any>[]; omitidas: Record<string, any>[]; iva_pendiente: boolean }>(`/facturacion/est/nomina/${runPk}/generar`, { usuarias: usuarias ?? [] }); }
  /** Anexo por trabajador de una factura masiva EST (costo y parte del AIU de cada uno). */
  feAnexo(id: string) { return this.get<Record<string, any>>(`/facturacion/documentos/${id}/anexo`); }
  feAnexoCsv(id: string) { return this.descargar(`/facturacion/documentos/${id}/anexo.csv`); }
  feDocumento(id: string) { return this.get<Record<string, any>>(`/facturacion/documentos/${id}`); }
  feCrearDocumento(d: Record<string, unknown>) { return this.post<Record<string, any>>('/facturacion/documentos', d); }
  feActualizarDocumento(id: string, d: Record<string, unknown>) { return this.put<Record<string, any>>(`/facturacion/documentos/${id}`, d); }
  feValidar(id: string) { return this.get<Hallazgo[]>(`/facturacion/documentos/${id}/validar`); }
  feAsientoPrevio(id: string) { return this.get<{ cuenta: string; nombre: string; descripcion: string; debito: number; credito: number; cc: string | null; usuaria: string | null }[]>(`/facturacion/documentos/${id}/asiento-previo`); }
  feEmitir(id: string) { return this.post<Record<string, any>>(`/facturacion/documentos/${id}/emitir`, null); }
  feNotaCredito(id: string, concepto: string, motivo: string, lineas?: unknown[]) { return this.post<Record<string, any>>(`/facturacion/documentos/${id}/nota-credito`, { concepto, motivo, lineas }); }
  feEntregar(id: string, destinatario: string) { return this.post<Record<string, any>>(`/facturacion/documentos/${id}/entregar`, { destinatario }); }
  feRadian(id: string, codigo: string, detalle?: string) { return this.post<Record<string, any>>(`/facturacion/documentos/${id}/radian`, { codigo, detalle }); }
  feXml(id: string) { return this.descargar(`/facturacion/documentos/${id}/xml`); }
  feContratos() { return this.get<Record<string, any>[]>('/facturacion/contratos'); }
  feGuardarContrato(c: Record<string, unknown>) { return this.post<Record<string, any>>('/facturacion/contratos', c); }
  feFacturarPeriodo(periodo: string) { return this.post<Record<string, any>[]>('/facturacion/contratos/facturar', null, { periodo }); }

  // ── Interoperabilidad, homologación [INT-*][HOM-*] ───────────────────────
  /** canal 'SOPORTE' = adjunto de un registro (recibo, avalúo, contrato): no pasa a la bandeja de lectura asistida. */
  subirArchivos(archivos: File[], canal = 'WEB') {
    const fd = new FormData();
    archivos.forEach(a => fd.append('archivos', a, a.name));
    return this.post<Record<string, any>[]>('/ingesta/archivos', fd, { canal });
  }
  archivos(limite = 200) { return this.get<Record<string, any>[]>('/ingesta/archivos', { limite }); }
  vistaPrevia(id: string, filas = 20) { return this.get<Record<string, any>>(`/ingesta/archivos/${id}/vista-previa`, { filas }); }
  documentosDeArchivo(id: string) { return this.get<Record<string, any>[]>(`/ingesta/archivos/${id}/documentos`); }
  archivoOriginal(id: string) { return this.descargar(`/ingesta/archivos/${id}/original`); }
  /** Tablero de calidad [HOM-15]; `desde`/`hasta` (AAAA-MM-DD, opcionales) recortan por día de recepción. */
  calidadDatos(desde?: string, hasta?: string) { return this.get<Record<string, any>>('/ingesta/calidad', { desde: desde || undefined, hasta: hasta || undefined }); }
  homologaciones() { return this.get<Record<string, any>[]>('/homologacion'); }
  homologacionEntradas(tabla: string) { return this.get<Record<string, any>[]>(`/homologacion/${tabla}/entradas`); }
  homologacionPendientes(tabla?: string) { return this.get<Record<string, any>[]>('/homologacion/pendientes', { tabla }); }
  homologacionCrear(tabla: string, e: Record<string, unknown>) { return this.post<Record<string, any>>(`/homologacion/${tabla}/entradas`, e); }
  homologacionVigencia(id: string, validFrom: string | null, validTo: string | null) { return this.put<Record<string, any>>(`/homologacion/entradas/${id}/vigencia`, { valid_from: validFrom, valid_to: validTo }); }
  homologacionRetirar(id: string) { return this.delete<unknown>(`/homologacion/entradas/${id}`); }
  homologacionAprobarPendiente(id: string, destino?: string) { return this.post<Record<string, any>>(`/homologacion/pendientes/${id}/aprobar`, { destino }); }
  homologacionDescartarPendiente(id: string, motivo?: string) { return this.post<{ ok: boolean }>(`/homologacion/pendientes/${id}/descartar`, { motivo }); }
  homologacionAprobarMasivo(minimo: number, tabla?: string) { return this.post<{ aprobadas: number }>('/homologacion/pendientes/aprobar-masivo', null, { minimo, tabla }); }
  homologacionProbar(tabla: string, valores: string[]) { return this.post<Record<string, any>[]>(`/homologacion/${tabla}/probar`, valores); }

  // ── Compras (CxP), cartera y tesorería [CXP-*][CXC-*][TES-*] ─────────────
  comprasBandeja(estado?: string) { return this.get<Record<string, any>[]>('/cxp/bandeja', { estado }); }
  compra(id: string) { return this.get<Record<string, any>>(`/cxp/${id}`); }
  compraPrevia(id: string, c: Record<string, unknown> | null) { return this.post<Record<string, any>>(`/cxp/${id}/previa`, c); }
  compraCausar(id: string, c: Record<string, unknown> | null) { return this.post<Record<string, any>>(`/cxp/${id}/causar`, c); }
  comprasCausarAltaConfianza() { return this.post<Record<string, any>>('/cxp/causar-alta-confianza', null); }
  /** RADIAN como receptor; el reclamo 031 lleva concepto 01–04 del anexo. */
  compraRadian(id: string, codigo: string, motivo?: string, concepto?: string) { return this.post<Record<string, any>>(`/cxp/${id}/radian`, { codigo, motivo, concepto }); }
  compraDescartar(id: string, motivo: string) { return this.post<Record<string, any>>(`/cxp/${id}/descartar`, { motivo }); }
  carteraEdades(tipo: 'CXC' | 'CXP', corte?: string) { return this.get<Record<string, any>>('/cartera/edades', { tipo, corte }); }
  bancos() { return this.get<Record<string, any>[]>('/tesoreria/cuentas'); }
  guardarBanco(c: Record<string, unknown>) { return this.post<Record<string, any>>('/tesoreria/cuentas', c); }
  importarExtracto(cuentaId: string, archivo: File) {
    const fd = new FormData();
    fd.append('archivo', archivo, archivo.name);
    return this.post<Record<string, any>>(`/tesoreria/cuentas/${cuentaId}/extractos`, fd);
  }
  extracto(cuentaId: string, f: Params) { return this.get<Record<string, any>[]>(`/tesoreria/cuentas/${cuentaId}/extracto`, f); }
  libroBanco(cuentaId: string, f: Params) { return this.get<Record<string, any>[]>(`/tesoreria/cuentas/${cuentaId}/libro`, f); }
  conciliarAuto(cuentaId: string, tolerancia = 3) { return this.post<Record<string, any>>(`/tesoreria/cuentas/${cuentaId}/conciliar`, null, { tolerancia }); }
  conciliarManual(cuentaId: string, extracto: string[], libro: string[], explicacion?: string) { return this.post<Record<string, any>>(`/tesoreria/cuentas/${cuentaId}/conciliar-manual`, { extracto, libro, explicacion }); }
  deshacerConciliacion(matchId: string) { return this.delete<unknown>(`/tesoreria/conciliaciones/${matchId}`); }
  /** `desde` por defecto = primer extracto importado de la cuenta (el servidor lo devuelve en la respuesta). */
  estadoConciliacion(cuentaId: string, corte?: string, desde?: string) { return this.get<Record<string, any>>(`/tesoreria/cuentas/${cuentaId}/estado`, { corte, desde }); }
  extractosImportados(cuentaId: string) { return this.get<Record<string, any>[]>(`/tesoreria/cuentas/${cuentaId}/extractos`); }
  proponerCargos(cuentaId: string) { return this.post<Record<string, any>>(`/tesoreria/cuentas/${cuentaId}/proponer-cargos`, null); }

  // ── Calendario de obligaciones y tareas [CAL-*] ──────────────────────────
  obligaciones() { return this.get<Record<string, any>[]>('/calendario/obligaciones'); }
  generarCalendario(anio: number) { return this.post<Record<string, any>>(`/calendario/generar/${anio}`, null); }
  calendarioVista(desde: string, hasta: string) { return this.get<{ instancias: Record<string, any>[]; tareas: Record<string, any>[]; hoy: string }>('/calendario/vista', { desde, hasta }); }
  /** Filtros: estado, rol, desde, hasta, mias, sin_fecha (solo vence NULL; con anio), instancia (id de la obligación-período). */
  tareas(f: Params) { return this.get<Record<string, any>[]>('/calendario/tareas', f); }
  tarea(id: string) { return this.get<Record<string, any>>(`/calendario/tareas/${id}`); }
  iniciarTarea(id: string) { return this.post<Record<string, any>>(`/calendario/tareas/${id}/iniciar`, null); }
  completarTarea(id: string, evidencia?: Record<string, unknown>) { return this.post<Record<string, any>>(`/calendario/tareas/${id}/completar`, evidencia ?? null); }
  /** [CAL-08] Solo tareas «Pagar»: contabiliza el egreso (CE); la tarea se cierra sola cuando ese pago se concilia con el extracto. */
  pagarTarea(id: string, p: { cuenta_bancaria_id: string; cuenta_debito: string; tercero_id?: string | null; valor: number; fecha?: string; referencia?: string | null }) {
    return this.post<Record<string, any>>(`/calendario/tareas/${id}/pagar`, p);
  }
  asignarTarea(id: string, usuarioRef: string, usuarioNombre: string) { return this.post<Record<string, any>>(`/calendario/tareas/${id}/asignar`, { usuario_ref: usuarioRef, usuario_nombre: usuarioNombre }); }
  comentarTarea(id: string, texto: string) { return this.post<Record<string, any>>(`/calendario/tareas/${id}/comentarios`, { texto }); }
  cargarFechasObligacion(c: Record<string, unknown>) { return this.post<Record<string, any>>('/calendario/fechas', c); }
  /** Propuestas de tabla de vencimientos sin confirmar: `filas_json` trae las filas. */
  propuestasFechas() { return this.get<Record<string, any>[]>('/calendario/fechas/propuestas'); }
  confirmarFechas(id: string) { return this.post<Record<string, any>>(`/calendario/fechas/propuestas/${id}/confirmar`, null); }
  rechazarFechas(id: string, motivo: string) { return this.post<Record<string, any>>(`/calendario/fechas/propuestas/${id}/rechazar`, { motivo }); }
  /** Solo carga si la tabla DIAN del año ya está firmada; si no, 422 PARAMETRO_PENDIENTE. */
  fechasDesdeNormativa(anio: number) { return this.post<Record<string, any>>(`/calendario/fechas/desde-normativa/${anio}`, null); }
  diasCivicos(anio: number) { return this.get<Record<string, any>>(`/calendario/dias-civicos/${anio}`); }
  proponerDiaCivico(p: { fecha: string; accion: 'ALTA' | 'BAJA'; fuente: string; url: string; sha256: string }) { return this.post<Record<string, any>>('/calendario/dias-civicos/propuestas', p); }
  confirmarDiaCivico(id: string) { return this.post<Record<string, any>>(`/calendario/dias-civicos/propuestas/${id}/confirmar`, null); }
  rechazarDiaCivico(id: string, motivo: string) { return this.post<Record<string, any>>(`/calendario/dias-civicos/propuestas/${id}/rechazar`, { motivo }); }
  asignablesCalendario() { return this.get<Record<string, any>[]>('/calendario/asignables'); }
  definirSuplente(usuarioRef: string, suplenteDe: string | null) { return this.put<Record<string, any>[]>('/calendario/suplentes', { usuario_ref: usuarioRef, suplente_de: suplenteDe }); }
  suscripcionIcs() { return this.get<Record<string, any>>('/calendario/suscripcion'); }
  crearSuscripcionIcs() { return this.post<{ token: string; ruta: string; aviso: string }>('/calendario/suscripcion', null); }
  revocarSuscripcionIcs() { return this.delete<Record<string, any>>('/calendario/suscripcion'); }
  escalamientoCalendario() { return this.get<Record<string, any>>('/calendario/escalamiento'); }
  /** Con `jefeRef` vacío quita el jefe del rol. Devuelve la vista de escalamiento. */
  definirJefeRol(rol: string, jefeRef: string, jefeNombre: string) { return this.put<Record<string, any>>(`/calendario/escalamiento/${rol}`, { jefe_ref: jefeRef, jefe_nombre: jefeNombre }); }
  sancionEstimada(id: string) { return this.get<Record<string, any>>(`/calendario/tareas/${id}/sancion-estimada`); }
  metricasCalendario(anio: number) { return this.get<Record<string, any>>(`/calendario/metricas/${anio}`); }
  icsCalendario(anio: number) { return this.descargar(`/calendario/ics/${anio}`); }

  // ── Nómina → contabilidad [INT-12] ───────────────────────────────────────
  /** Recibe un PayrollRun canónico; con contabilizar=true lo contabiliza de una vez si no tiene pendientes. */
  nominaRecibir(run: unknown, contabilizar = false) { return this.post<Record<string, any>>('/nomina/liquidaciones', run, { contabilizar }); }
  nominaLiquidaciones(limite = 100) { return this.get<Record<string, any>[]>('/nomina/liquidaciones', { limite }); }
  nominaLiquidacion(id: string) { return this.get<Record<string, any>>(`/nomina/liquidaciones/${id}`); }
  nominaEmpleado(id: string, numero: string) { return this.get<{ lineas: Record<string, any>[] }>(`/nomina/liquidaciones/${id}/empleados/${numero}`); }
  nominaAnalizar(id: string) { return this.post<Record<string, any>>(`/nomina/liquidaciones/${id}/analizar`, null); }
  nominaPrevia(id: string) { return this.get<Record<string, any>>(`/nomina/liquidaciones/${id}/previa`); }
  nominaContabilizar(id: string) { return this.post<Record<string, any>>(`/nomina/liquidaciones/${id}/contabilizar`, null); }
  nominaReversar(id: string, motivo: string) { return this.post<Record<string, any>>(`/nomina/liquidaciones/${id}/reversar`, { motivo }); }
  nominaReglas() { return this.get<Record<string, any>[]>('/nomina/reglas'); }
  /** Regla propia de la empresa: concepto, tipo, personal (MISION|PROPIO|TODOS), cuentas y tercero de cada lado (EMPLEADO|ENTIDAD|NINGUNO), desde. */
  nominaCrearRegla(r: Record<string, unknown>) { return this.post<Record<string, any>>('/nomina/reglas', r); }

  // ── Migración [MIG-*] ────────────────────────────────────────────────────
  simularImpactoVersion(id: string) { return this.post<Record<string, any>>(`/parametros/versiones/${id}/simular-impacto`, null); }
  migPlanCuentas(id: string, soloSinDestino: boolean) { return this.get<Record<string, any>>(`/migracion/lotes/${id}/plan-cuentas`, { solo_sin_destino: soloSinDestino, tamano: 500 }); }
  migPlantillas() { return this.get<Record<string, any>>('/migracion/plantillas'); }
  migPlantillaCsv(entidad: string) { return this.descargar(`/migracion/plantillas/${entidad}.csv`); }
  migLotes() { return this.get<Record<string, any>[]>('/migracion/lotes'); }
  migLote(id: string) { return this.get<Record<string, any>>(`/migracion/lotes/${id}`); }
  migCrearLote(l: { nombre: string; sistema_origen: string; fecha_corte: string; anonimizar: boolean; descripcion?: string | null }) {
    return this.post<Record<string, any>>('/migracion/lotes', l);
  }
  migDescartar(id: string) { return this.delete<Record<string, any>>(`/migracion/lotes/${id}`); }
  migCargar(id: string, entidad: string, archivo: File) {
    const fd = new FormData();
    fd.append('archivo', archivo, archivo.name);
    return this.post<Record<string, any>>(`/migracion/lotes/${id}/archivos`, fd, { entidad });
  }
  migArchivo(id: string, archivoId: string) { return this.get<Record<string, any>>(`/migracion/lotes/${id}/archivos/${archivoId}`); }
  migMapear(id: string, archivoId: string, mapeo: Record<string, number>) { return this.put<Record<string, any>>(`/migracion/lotes/${id}/archivos/${archivoId}/mapeo`, mapeo); }
  migQuitar(id: string, archivoId: string) { return this.delete<Record<string, any>>(`/migracion/lotes/${id}/archivos/${archivoId}`); }
  migFilas(id: string, archivoId: string, f: Params) { return this.get<Record<string, any>>(`/migracion/lotes/${id}/archivos/${archivoId}/filas`, f); }
  migValidar(id: string) { return this.post<Record<string, any>>(`/migracion/lotes/${id}/validar`, null); }
  migSimular(id: string) { return this.post<Record<string, any>>(`/migracion/lotes/${id}/simular`, null); }
  migEjecutar(id: string) { return this.post<Record<string, any>>(`/migracion/lotes/${id}/ejecutar`, null); }
  migConciliar(id: string) { return this.post<Record<string, any>>(`/migracion/lotes/${id}/conciliar`, null); }
  migJustificar(id: string, controlId: string, justificacion: string) {
    return this.post<Record<string, any>>(`/migracion/lotes/${id}/controles/${controlId}/justificar`, { justificacion });
  }
  migAprobar(id: string) { return this.post<Record<string, any>>(`/migracion/lotes/${id}/aprobar`, null); }
  migRevertir(id: string, motivo: string) { return this.post<Record<string, any>>(`/migracion/lotes/${id}/revertir`, { motivo }); }

  // ── Datos de prueba (solo empresas sandbox) ──────────────────────────────
  generarSinteticos(meses?: number, escenario?: string, semilla?: number) {
    return this.post<{ trabajo_id: string }>('/sintetico/generar', { escenario: escenario ?? 'vigilancia-demo', meses, semilla });
  }
  trabajo(id: string) { return this.get<Record<string, any>>(`/trabajos/${id}`); }
  cuentasBancariasPendientes() { return this.get<Record<string, any>[]>('/terceros/cuentas-bancarias/pendientes'); }

  // ── Declaraciones desde el libro (formulario 350) [IMP] ─────────────────
  /** Versiones guardadas: estado BORRADOR|REVISADO|APROBADO|PRESENTADO|REEMPLAZADO|ANULADO. */
  declaraciones(f: { formulario?: string; anio?: number } = {}) { return this.get<Record<string, any>[]>('/impuestos/declaraciones', f as Params); }
  /** Hoja de trabajo sin guardar: hoja (por concepto), renglones (null si el parámetro está pendiente), controles, hallazgos, obligacion. */
  declaracionPrevia(anio: number, periodo: number, formulario = '350', as_of?: string | null) {
    return this.get<Record<string, any>>('/impuestos/declaraciones/previa', { formulario, anio, periodo, ...(as_of ? { as_of } : {}) });
  }
  /** Guarda una versión (si algo cambió; si no, devuelve la vigente). Trae `tarea`: el paso PREPARAR del calendario. */
  declaracionGenerar(anio: number, periodo: number, formulario = '350', as_of?: string | null) {
    return this.post<Record<string, any>>('/impuestos/declaraciones/generar', { formulario, anio, periodo, as_of: as_of ?? null });
  }
  declaracion(id: string) { return this.get<Record<string, any>>(`/impuestos/declaraciones/${id}`); }
  /** Líneas del libro de un grupo de la hoja (`grupo` = código del concepto, `CUENTA:<cuenta>` o `PAGOS`). */
  declaracionLineas(id: string, grupo: string, limite = 500, offset = 0) {
    return this.get<Record<string, any>[]>(`/impuestos/declaraciones/${id}/lineas`, { grupo, limite, offset });
  }
  declaracionHojaCsv(id: string) { return this.descargar(`/impuestos/declaraciones/${id}/hoja.csv`); }
  /** Con la respuesta entera: el nombre del archivo (puede traer VISTA-PREVIA-) viene en Content-Disposition. */
  declaracionPaquete(id: string) { return this.conEmpresa(() => this.http.get(`${this.base}/impuestos/declaraciones/${id}/paquete.zip`, { ...this.opciones(), responseType: 'blob', observe: 'response' })); }
  declaracionComparacion(id: string) { return this.get<Record<string, any>>(`/impuestos/declaraciones/${id}/comparacion`); }
  declaracionRevisar(id: string) { return this.post<Record<string, any>>(`/impuestos/declaraciones/${id}/revisar`, null); }
  declaracionAprobar(id: string) { return this.post<Record<string, any>>(`/impuestos/declaraciones/${id}/aprobar`, null); }
  declaracionPresentar(id: string, numero_formulario: string, acuse?: string | null) {
    return this.post<Record<string, any>>(`/impuestos/declaraciones/${id}/presentar`, { numero_formulario, acuse: acuse ?? null });
  }
  /** Reintenta los pasos del calendario que la declaración ya cumplió (p. ej. estaban bloqueados por el cierre); trae `sincronizacion` [{paso, estado, mensaje}]. */
  declaracionSincronizarTareas(id: string) { return this.post<Record<string, any>>(`/impuestos/declaraciones/${id}/sincronizar-tareas`, null); }
  declaracionAnular(id: string, motivo: string) { return this.post<Record<string, any>>(`/impuestos/declaraciones/${id}/anular`, { motivo }); }

  // ── Flujo de caja proyectado [TES-06] ──────────────────────────────────
  /** {saldo_inicial, saldo_final, semana_minima, semanas [{semana, desde, hasta, saldo_inicial, entradas, salidas, neto, saldo_final, deficit}], categorias [{categoria, tipo, por_semana, total}], partidas [{categoria, tipo, fecha, semana, valor, descripcion, referencia, ruta, vencida, cuenta_en_flujo}], supuestos[]}. */
  flujoCaja(semanas = 13, incluir_cartera_vencida = false, desde?: string | null) {
    return this.get<Record<string, any>>('/tesoreria/flujo-caja', { semanas, incluir_cartera_vencida, ...(desde ? { desde } : {}) });
  }

  // ── Presupuesto y ejecución [ACT-03] ────────────────────────────────────
  presupuestos(anio?: number | null) { return this.get<Record<string, any>[]>('/presupuestos', anio ? { anio } : {}); }
  presupuestoCrear(p: { anio: number; nombre: string; dimension?: string | null; notas?: string | null }) { return this.post<Record<string, any>>('/presupuestos', p); }
  /** Cabecera + lineas [{cuenta, nombre, clave, meses[12], total}] + puedo_aprobar. */
  presupuesto(id: string) { return this.get<Record<string, any>>(`/presupuestos/${id}`); }
  presupuestoLineas(id: string, lineas: { cuenta: string; clave?: string | null; meses: number[] }[], reemplazar = false) {
    return this.post<Record<string, any>>(`/presupuestos/${id}/lineas`, { lineas, reemplazar });
  }
  /** CSV: cuenta;[clave;]ene;…;dic. Devuelve el detalle más `errores` [{fila, motivo}]. */
  presupuestoArchivo(id: string, archivo: File, reemplazar = true) {
    const f = new FormData();
    f.append('archivo', archivo);
    return this.http.post<Record<string, any>>(`${this.base}/presupuestos/${id}/archivo`, f, { headers: this.opciones().headers, params: { reemplazar } });
  }
  presupuestoDesdeReal(id: string, anio_base: number, ajuste_pct: number) { return this.post<Record<string, any>>(`/presupuestos/${id}/desde-real`, { anio_base, ajuste_pct }); }
  presupuestoAprobar(id: string) { return this.post<Record<string, any>>(`/presupuestos/${id}/aprobar`, null); }
  presupuestoNuevaVersion(id: string) { return this.post<Record<string, any>>(`/presupuestos/${id}/version`, null); }
  /** filas [{cuenta, nombre, clave, tipo, presupuesto_acumulado, real_acumulado, variacion, ejecucion_pct, presupuesto_anual, alerta SOBREEJECUCION|SUBEJECUCION|SIN_PRESUPUESTO}], totales, umbral_alerta_pct. */
  presupuestoEjecucion(id: string, hasta: number) { return this.get<Record<string, any>>(`/presupuestos/${id}/ejecucion`, { hasta }); }

  // ── Rentabilidad por dimensión [ACT-04] ────────────────────────────────
  /** dimension: usuaria|puesto|cc|sede|proyecto|unidad → filas [{clave, ingresos, costos, gastos, margen_bruto, resultado, *_pct, participacion_ingresos_pct, sin_asignar}], totales, cobertura_pct. */
  rentabilidad(dimension: string, desde: string, hasta: string) { return this.get<Record<string, any>>('/reportes/rentabilidad', { dimension, desde, hasta }); }
  /** clave «*» = toda la empresa; null = «(sin asignar)». */
  rentabilidadTendencia(dimension: string, clave: string | null, desde: string, hasta: string) {
    return this.get<Record<string, any>[]>('/reportes/rentabilidad/tendencia', { dimension, desde, hasta, ...(clave ? { clave } : {}) });
  }
  /** Por cuenta dentro de un valor (y con `cuenta`, sus líneas con enlace al comprobante). clave null = «(sin asignar)». */
  rentabilidadDetalle(dimension: string, clave: string | null, desde: string, hasta: string, cuenta?: string | null, limite = 500, offset = 0) {
    return this.get<Record<string, any>>('/reportes/rentabilidad/detalle',
      { dimension, desde, hasta, limite, offset, ...(clave ? { clave } : {}), ...(cuenta ? { cuenta } : {}) });
  }

  // ── Mis pendientes (bandeja transversal) ───────────────────────────────
  /** {total, para_mi, por_modulo, items [{id, modulo, titulo, detalle, cantidad, valor, ruta, query, severidad ALTA|MEDIA|BAJA, puedo_actuar}]}; ruta es relativa a /dashboard/contabilidad. */
  pendientes() { return this.get<Record<string, any>>('/pendientes'); }

  // ── Cajas menores (fondo fijo) [TES-01] ────────────────────────────────
  /** [{id, nombre, fondo, tope_gasto, sede, cc, estado, cuenta_contable, custodio, disponible, usado_pct, gastos_sin_reembolso, sin_soporte, reembolso_en_curso}]. */
  cajasMenores() { return this.get<Record<string, any>[]>('/tesoreria/cajas-menores'); }
  /** Crea la caja; con cuenta_bancaria_constitucion contabiliza la constitución (CE banco → caja). */
  cajaMenorCrear(caja: { nombre: string; custodio_id: string; custodio_ref?: string | null; cuenta_contable: string; fondo: number; tope_gasto?: number | null;
    sede?: string | null; cc?: string | null }, cuenta_bancaria_constitucion?: string | null, fecha?: string | null) {
    return this.post<Record<string, any>>('/tesoreria/cajas-menores', { caja, cuenta_bancaria_constitucion: cuenta_bancaria_constitucion ?? null, fecha: fecha ?? null });
  }
  /** Detalle: resumen + gastos [{…, estado REGISTRADO|INCLUIDO|REEMBOLSADO|RECHAZADO, archivo_id, soporte_ref, tercero}] + reembolsos + arqueos. */
  cajaMenor(id: string) { return this.get<Record<string, any>>(`/tesoreria/cajas-menores/${id}`); }
  /** Gasto con soporte: archivo_id de un archivo subido por la ingesta (foto o PDF). 422 TOPE / SIN_SALDO / CUENTA / CC. */
  cajaMenorGasto(id: string, g: { fecha?: string | null; tercero_id?: string | null; concepto: string; cuenta_gasto: string; cc?: string | null; valor: number;
    soporte_ref?: string | null; archivo_id?: string | null }) {
    return this.post<Record<string, any>>(`/tesoreria/cajas-menores/${id}/gastos`, g);
  }
  cajaMenorRechazarGasto(gastoId: string, motivo: string) { return this.post<Record<string, any>>(`/tesoreria/cajas-menores/gastos/${gastoId}/rechazar`, { motivo }); }
  cajaMenorSolicitarReembolso(id: string) { return this.post<Record<string, any>>(`/tesoreria/cajas-menores/${id}/reembolsos`, null); }
  /** Reembolso: {numero RM-…, estado EN_APROBACION|APROBADO|CONTABILIZADO|RECHAZADO, total, gastos, detalle_gastos, puedo_aprobar, entry_id}. */
  cajaMenorReembolso(rid: string) { return this.get<Record<string, any>>(`/tesoreria/cajas-menores/reembolsos/${rid}`); }
  /** El custodio devolvió el efectivo de un gasto RECHAZADO (el rechazado baja el disponible hasta el reintegro; ver `por_reintegrar`). */
  cajaMenorReintegrarGasto(gastoId: string, nota?: string | null) { return this.post<Record<string, any>>(`/tesoreria/cajas-menores/gastos/${gastoId}/reintegro`, { nota }); }
  /** Rechaza un reembolso EN_APROBACION completo: sus gastos vuelven a REGISTRADO. */
  cajaMenorRechazarReembolso(rid: string, motivo: string) { return this.post<Record<string, any>>(`/tesoreria/cajas-menores/reembolsos/${rid}/rechazar`, { motivo }); }
  cajaMenorAprobarReembolso(rid: string) { return this.post<Record<string, any>>(`/tesoreria/cajas-menores/reembolsos/${rid}/aprobar`, null); }
  cajaMenorContabilizarReembolso(rid: string, cuenta_bancaria_id: string, fecha?: string | null) {
    return this.post<Record<string, any>>(`/tesoreria/cajas-menores/reembolsos/${rid}/contabilizar`, { cuenta_bancaria_id, fecha: fecha ?? null });
  }
  cajaMenorArqueo(id: string, contado: number, observacion?: string | null) { return this.post<Record<string, any>>(`/tesoreria/cajas-menores/${id}/arqueos`, { contado, observacion }); }

  // ── Cierre del mes ──────────────────────────────────────────────────────
  /** {anio, periodo, desde, hasta, verificaciones [{subledger NOM|ACT|CXC|CXP|TES|FACT|GL, codigo, titulo, estado OK|PENDIENTE|BLOQUEA|INFO, detalle, cantidad, ruta, query}], subledgers {S: {estado, bloqueos, pendientes, listo}}, bloqueos, listo_para_cerrar, avance_pct}. */
  cierreMes(anio: number, periodo: number) { return this.get<Record<string, any>>(`/cierre/${anio}/${periodo}`); }

  // ── Diseñador de reportes [§13.3] ───────────────────────────────────────
  /** Reportes visibles (de la empresa y del grupo): {id, del_grupo, codigo, nombre, descripcion, version, fuente, actualizado_en}. */
  reportesDisenados() { return this.get<Record<string, any>[]>('/reportes/disenados'); }
  /** Detalle con `definicion` {filas [{codigo, etiqueta, tipo CUENTAS|FORMULA|TITULO, cuentas[], signo, formula, nivel, negrita}], columnas [{codigo, etiqueta, tipo MES|ACUMULADO|SALDO|PRESUPUESTO|FORMULA, anio_offset, periodo_offset, presupuesto, acumulado, formula, formato MONEDA|PORCENTAJE}], filtros {dim: valor}}. */
  reporteDisenado(id: string) { return this.get<Record<string, any>>(`/reportes/disenados/${id}`); }
  /** Crea (sin id) o guarda nueva versión (con id). del_grupo solo para administradores. */
  reporteGuardar(r: { id?: string | null; codigo?: string | null; nombre: string; descripcion?: string | null; definicion: unknown; del_grupo?: boolean }) {
    return this.post<Record<string, any>>('/reportes/disenados', r);
  }
  reporteArchivar(id: string) { return this.delete<Record<string, any>>(`/reportes/disenados/${id}`); }
  /** Vista previa en vivo de una definición sin guardarla: {columnas [{codigo, etiqueta, tipo, formato, rango}], filas [{codigo, etiqueta, tipo, nivel, negrita, valores {col: v|null}, drill {col: {cuentas, desde, hasta, filtros}}}]}. */
  reportePrevia(definicion: unknown, anio: number, periodo: number) { return this.post<Record<string, any>>('/reportes/disenados/previa', { definicion, anio, periodo }); }
  reporteEjecutar(id: string, anio: number, periodo: number) { return this.get<Record<string, any>>(`/reportes/disenados/${id}/ejecutar`, { anio, periodo }); }
  reporteCsv(id: string, anio: number, periodo: number) { return this.descargar(`/reportes/disenados/${id}/csv`, { anio, periodo }); }

  // ── Consolidación del grupo [CNS] ──────────────────────────────────────
  /** Solo para quien opera todo el grupo (403 si no). Grupo: {id, nombre, descripcion, miembros [{company_id, nombre_corto, razon_social, nit, participacion, metodo GLOBAL|PROPORCIONAL|PATRIMONIAL, es_matriz}], corridas}. */
  consolidacionGrupos() { return this.get<Record<string, any>[]>('/consolidacion/grupos'); }
  consolidacionGuardarGrupo(g: { nombre: string; descripcion?: string | null; miembros: { company_id: string; participacion: number; metodo: string; es_matriz: boolean }[] }) {
    return this.post<Record<string, any>>('/consolidacion/grupos', g);
  }
  consolidacionGrupo(id: string) { return this.get<Record<string, any>>(`/consolidacion/grupos/${id}`); }
  /** {cuentas [{cuenta, nombre, por_empresa {company_id: v}, suma, eliminacion, consolidado}], por_clase, situacion_financiera {activo, pasivo, patrimonio_controladora, interes_no_controlante, resultado_del_periodo, cuadra}, resultados, intercompania, no_controlante, eliminado, diferencias, diferencias_detalle {balance, resultados}, hallazgos}. Saldos con signo débito (+) / crédito (−). */
  consolidado(id: string, anio: number, periodo: number) { return this.get<Record<string, any>>(`/consolidacion/grupos/${id}/consolidado`, { anio, periodo }); }
  consolidacionGuardarCorrida(id: string, anio: number, periodo: number) { return this.post<Record<string, any>>(`/consolidacion/grupos/${id}/corridas`, { anio, periodo }); }
  consolidacionCorrida(id: string) { return this.get<Record<string, any>>(`/consolidacion/corridas/${id}`); }

  // ── Deterioro de cartera NIIF 9 [CXC] ──────────────────────────────────
  /** 422 POLITICA_PENDIENTE si la empresa no ha definido cartera.deterioro.matriz. {corte, cartera, esperada, existente, ajuste, porcentaje_cobertura, por_rango, matriz, cuentas, terceros [{tercero_id, nombre, cartera, esperada, existente, ajuste, individual, documentos [{documento, rango, dias_mora, saldo, pct, esperada}]}], hallazgos}. */
  deterioroPrevia(corte?: string | null) { return this.get<Record<string, any>>('/cartera/deterioro/previa', corte ? { corte } : {}); }
  /** Contabiliza el ajuste (AJ): gasto si sube, recuperación si baja. 422 SIN_AJUSTE si ya coincide. */
  deterioroContabilizar(corte: string) { return this.post<Record<string, any>>('/cartera/deterioro', { corte }); }
  deterioroCorridas() { return this.get<Record<string, any>[]>('/cartera/deterioro/corridas'); }
  deterioroReversar(id: string, motivo: string) { return this.post<Record<string, any>>(`/cartera/deterioro/corridas/${id}/reversar`, { motivo }); }

  // ── Información exógena [IMP-05] ────────────────────────────────────────
  /** Formatos del año gravable: {formato, nombre, definido, estado, norma, version_formato, ultima {id, version, estado, filas, total}}. */
  exogenaFormatos(anio: number) { return this.get<Record<string, any>[]>('/impuestos/exogena/formatos', { anio }); }
  /** 422 DEFINICION_PENDIENTE si el formato del año no está cargado. Devuelve columnas, filas [{concepto, concepto_nombre, cuantia_menor, tercero{…}, valores{col: v}}], resumen, total, hallazgos, xml. */
  exogenaPrevia(formato: string, anio: number) { return this.get<Record<string, any>>('/impuestos/exogena/previa', { formato, anio }); }
  exogenaGenerar(formato: string, anio: number) { return this.post<Record<string, any>>('/impuestos/exogena/generar', { formato, anio }); }
  exogenaLista(anio?: number | null) { return this.get<Record<string, any>[]>('/impuestos/exogena', anio ? { anio } : {}); }
  /** Versión guardada: cabecera + detalle (filas) + hallazgos + parametros. */
  exogena(id: string) { return this.get<Record<string, any>>(`/impuestos/exogena/${id}`); }
  exogenaPresentar(id: string, numero_envio: string) { return this.post<Record<string, any>>(`/impuestos/exogena/${id}/presentar`, { numero_envio }); }

  // ── Certificados de retención por tercero [IMP-04] ─────────────────────
  /** Por tercero del año: base, retenido, lineas, ultimo_emitido {id, numero, hash, emitido_en, total_retenido}, cambio_desde_emision. */
  certificadosResumen(tipo: 'RETEFUENTE' | 'RETEIVA', anio: number, q?: string | null) {
    return this.get<Record<string, any>[]>('/impuestos/certificados', { tipo, anio, ...(q ? { q } : {}) });
  }
  /** Contenido calculado ahora: titulo, agente, retenido_a, conceptos [{concepto, nombre, base, retenido, tarifa}], meses, totales, norma. */
  certificadoContenido(partyId: string, tipo: 'RETEFUENTE' | 'RETEIVA', anio: number, desde?: string | null, hasta?: string | null) {
    return this.get<Record<string, any>>(`/impuestos/certificados/tercero/${partyId}`, { tipo, anio, ...(desde ? { desde } : {}), ...(hasta ? { hasta } : {}) });
  }
  /** Emite (con hash y consecutivo CRF-/CRI-) a los terceros pedidos o a todos; devuelve emitidos, sin_cambio y sin_retenciones. */
  certificadosEmitir(p: { tipo: 'RETEFUENTE' | 'RETEIVA'; anio: number; desde?: string | null; hasta?: string | null; party_ids?: string[]; todos?: boolean }) {
    return this.post<Record<string, any>>('/impuestos/certificados/emitir', { ...p, todos: !!p.todos });
  }
  certificadosEmitidos(f: { tipo?: string; anio?: number; tercero?: string } = {}) { return this.get<Record<string, any>[]>('/impuestos/certificados/emitidos', f as Params); }
  certificadoEmitido(id: string) { return this.get<Record<string, any>>(`/impuestos/certificados/emitidos/${id}`); }

  // ── Cuentas bancarias de terceros en lote (trabajadores, proveedores) [TER] ─
  /** Lotes: numero CB-AAAA-00001, fuente ARCHIVO|NOMINA|API, estado EN_APROBACION|APROBADO|RECHAZADO, filas, validas, con_error, cambios, sin_cambio, aprobaciones, puedo_aprobar. */
  cuentasLotes() { return this.get<Record<string, any>[]>('/terceros/cuentas-bancarias/lotes'); }
  /** Detalle: errores [{fila, documento, motivo}], aprobaciones, cuentas [{tercero, documento, banco_codigo, banco_nombre, tipo, numero, estado, bloqueada_hasta, anterior_banco, anterior_numero}]. */
  cuentasLote(id: string) { return this.get<Record<string, any>>(`/terceros/cuentas-bancarias/lotes/${id}`); }
  /** CSV con encabezado (tipo_documento, documento, banco, banco_nombre, tipo_cuenta, numero_cuenta, titular; «;» o «,»). */
  cuentasLoteArchivo(archivo: File, descripcion?: string | null) {
    const f = new FormData();
    f.append('archivo', archivo);
    if (descripcion) f.append('descripcion', descripcion);
    return this.http.post<Record<string, any>>(`${this.base}/terceros/cuentas-bancarias/lotes/archivo`, f, { headers: this.opciones().headers });
  }
  cuentasLoteJson(fuente: 'NOMINA' | 'API', descripcion: string, filas: { tipo_documento?: string; numero: string; banco: string; banco_nombre?: string | null;
    tipo: string; numero_cuenta: string; titular?: string | null }[]) {
    return this.post<Record<string, any>>('/terceros/cuentas-bancarias/lotes', { fuente, descripcion, filas });
  }
  cuentasLoteAprobar(id: string) { return this.post<Record<string, any>>(`/terceros/cuentas-bancarias/lotes/${id}/aprobar`, null); }
  cuentasLoteRechazar(id: string, motivo: string) { return this.post<Record<string, any>>(`/terceros/cuentas-bancarias/lotes/${id}/rechazar`, { motivo }); }

  // ── Activos fijos NIIF / fiscal [ACT] ──────────────────────────────────
  /** Clases efectivas (la de la empresa si existe, si no la del grupo): cuentas, vida NIIF, residual %, clase fiscal, crítico, alcance. */
  activosClases() { return this.get<Record<string, any>[]>('/activos/clases'); }
  activosGuardarClase(c: { codigo: string; nombre: string; cuenta_activo: string; cuenta_depreciacion?: string | null; cuenta_gasto?: string | null;
    metodo?: 'LINEA_RECTA' | 'NO_DEPRECIA'; vida_niif_meses?: number | null; residual_pct?: number | null; clase_fiscal?: string | null; critico?: boolean;
    cuenta_deterioro?: string | null; cuenta_gasto_deterioro?: string | null; cuenta_recuperacion_deterioro?: string | null }) {
    return this.post<Record<string, any>>('/activos/clases', c);
  }
  /** Registro con valor en libros NIIF, valor fiscal y diferencia por activo. */
  activos(f: { q?: string; clase?: string; estado?: string; critico?: boolean } = {}) { return this.get<Record<string, any>[]>('/activos', f as Params); }
  activosResumen() { return this.get<Record<string, any>[]>('/activos/resumen'); }
  /** Alta: `alta` con cuenta_contrapartida contabiliza (CC); sin ella el activo ya está en libros (compra causada o migración con dep. acumulada y corte). */
  activoRegistrar(activo: Record<string, unknown>, alta?: { cuenta_contrapartida: string; tercero_id?: string | null; documento_ref?: string | null } | null) {
    return this.post<Record<string, any>>('/activos', { activo, alta: alta ?? null });
  }
  /** Hoja de vida: clase_detalle, eventos (ALTA, DEPRECIACION, TRASLADO, BAJA…), depreciaciones por mes, proveedor. */
  activo(id: string) { return this.get<Record<string, any>>(`/activos/${id}`); }
  activoTrasladar(id: string, t: { cc?: string | null; sede?: string | null; proyecto?: string | null; usuaria?: string | null; puesto?: string | null; responsable?: string | null; motivo?: string | null }) {
    return this.post<Record<string, any>>(`/activos/${id}/traslado`, t);
  }
  activoBaja(id: string, b: { fecha?: string | null; motivo: string; valor_venta?: number | null; tercero_id?: string | null; cuenta_venta?: string | null;
    cuenta_perdida?: string | null; cuenta_utilidad?: string | null }) {
    return this.post<Record<string, any>>(`/activos/${id}/baja`, b);
  }
  activosDepreciacionPrevia(anio: number, periodo: number) { return this.get<Record<string, any>>('/activos/depreciacion/previa', { anio, periodo }); }
  activosDepreciar(anio: number, periodo: number) { return this.post<Record<string, any>>('/activos/depreciacion', { anio, periodo }); }
  activosCorridas() { return this.get<Record<string, any>[]>('/activos/depreciacion/corridas'); }
  activosCorrida(id: string) { return this.get<Record<string, any>>(`/activos/depreciacion/corridas/${id}`); }
  activosReversarCorrida(id: string, motivo: string) { return this.post<Record<string, any>>(`/activos/depreciacion/corridas/${id}/reversar`, { motivo }); }
  /** Registro vs contabilidad por cuenta (costo y depreciación acumulada) a una fecha. */
  activosConciliacion(fecha?: string | null) { return this.get<Record<string, any>>('/activos/conciliacion', fecha ? { fecha } : {}); }
  /** Diferencias temporarias (NIIF vs fiscal) e impuesto diferido con la tarifa de renta vigente. */
  activosDiferencias(fecha?: string | null) { return this.get<Record<string, any>>('/activos/diferencias', fecha ? { fecha } : {}); }

  // ── Pagos masivos y dispersión de nómina [TES] ──────────────────────────
  /** Formatos de archivo plano (datos): VIGENTE genera; PENDIENTE_VALIDACION espera la especificación del banco. */
  pagosPlantillas() { return this.get<Record<string, any>[]>('/tesoreria/pagos/plantillas'); }
  pagosLotes() { return this.get<Record<string, any>[]>('/tesoreria/pagos/lotes'); }
  /** Detalle: cabecera + `pagos` (una fila por beneficiario) + `excluidos` (quién no entró y por qué) + `aprobaciones` + `puedo_aprobar`. */
  pagosLote(id: string) { return this.get<Record<string, any>>(`/tesoreria/pagos/lotes/${id}`); }
  /**
   * Dispersión de una liquidación CONTABILIZADA: neto por trabajador a su destino activo y doble aprobado del canal
   * (`canal` ARCHIVO, por defecto, paga a la cuenta; BRE_B, a la llave). Quien no lo tenga queda excluido.
   */
  pagosLoteNomina(p: { run_pk: string; cuenta_bancaria_id: string; fecha_pago?: string | null; cuenta_neto?: string | null; canal?: CanalLote }) {
    return this.post<Record<string, any>>('/tesoreria/pagos/lotes/nomina', p);
  }
  pagosLoteLibre(p: { tipo: 'PROVEEDORES' | 'OTRO'; descripcion: string; cuenta_bancaria_id: string; fecha_pago?: string | null; canal?: CanalLote;
    ordenes: { tercero_id: string; valor: number; cuenta_debito: string; documento_ref?: string | null; concepto?: string | null }[] }) {
    return this.post<Record<string, any>>('/tesoreria/pagos/lotes', p);
  }
  pagosAprobar(id: string) { return this.post<Record<string, any>>(`/tesoreria/pagos/lotes/${id}/aprobar`, null); }
  pagosAnular(id: string, motivo: string) { return this.post<Record<string, any>>(`/tesoreria/pagos/lotes/${id}/anular`, { motivo }); }
  /**
   * Genera el archivo por el conector ARCHIVO de la cuenta, con la validación previa del lote. Con advertencias el servidor
   * responde 422 (codigo ADVERTENCIAS) salvo que la persona las acepte explícitamente (`aceptar_advertencias`).
   */
  /** Sin `plantilla` decide el conector de la cuenta. */
  pagosGenerarArchivo(id: string, plantilla: string | null, aceptarAdvertencias = false) {
    return this.post<Record<string, any>>(`/tesoreria/pagos/lotes/${id}/archivo`, aceptarAdvertencias ? { plantilla, aceptar_advertencias: true } : { plantilla });
  }
  pagosArchivo(id: string) { return this.descargar(`/tesoreria/pagos/lotes/${id}/archivo`); }
  /** Respuesta del banco: las referencias listadas se marcan como dice cada una; el resto como pagado si `resto_pagado`. Contabiliza un CE. */
  pagosRespuesta(id: string, respuestas: { referencia: string; pagada: boolean; motivo?: string | null }[], resto_pagado: boolean) {
    return this.post<Record<string, any>>(`/tesoreria/pagos/lotes/${id}/respuesta`, { respuestas, resto_pagado });
  }

  // ── Préstamos a empleados, viáticos y GMF [TES-07] ──────────────────────
  prestamos(estado?: string | null) { return this.get<Record<string, any>[]>('/tesoreria/prestamos', estado ? { estado } : {}); }
  /** Solicitud: cuota = monto / cuotas; lo aprueba alguien distinto de quien lo registra. */
  prestamoSolicitar(p: { party_id: string; monto: number; cuotas: number; frecuencia: 'QUINCENAL' | 'MENSUAL'; primera_cuota: string;
    cuenta_prestamo?: string | null; motivo?: string | null }) {
    return this.post<Record<string, any>>('/tesoreria/prestamos', p);
  }
  /** Detalle: `saldo` (del libro, abonos aplicados a los préstamos más antiguos) y `plan` de cuotas con su estado. */
  prestamo(id: string) { return this.get<Record<string, any>>(`/tesoreria/prestamos/${id}`); }
  prestamoAprobar(id: string) { return this.post<Record<string, any>>(`/tesoreria/prestamos/${id}/aprobar`, null); }
  /** Anula o rechaza un préstamo sin desembolsar (queda `motivo_anulacion`). */
  prestamoAnular(id: string, motivo: string) { return this.post<Record<string, any>>(`/tesoreria/prestamos/${id}/anular`, { motivo }); }
  prestamoDesembolsar(id: string, cuenta_bancaria_id: string, fecha?: string | null) {
    return this.post<Record<string, any>>(`/tesoreria/prestamos/${id}/desembolsar`, { cuenta_bancaria_id, fecha });
  }
  /** Cuotas pendientes que caen en el rango: lo que el motor de nómina debe descontar. */
  prestamosNovedades(desde: string, hasta: string) { return this.get<Record<string, any>[]>('/tesoreria/prestamos/novedades', { desde, hasta }); }
  viaticos() { return this.get<Record<string, any>[]>('/tesoreria/viaticos'); }
  viaticoSolicitar(v: { party_id: string; motivo: string; destino?: string | null; fecha_salida?: string | null; fecha_regreso?: string | null;
    monto: number; cc?: string | null; cuenta_anticipo?: string | null }) {
    return this.post<Record<string, any>>('/tesoreria/viaticos', v);
  }
  /** Detalle con `gastos`, `gastado` y `saldo` (+ reintegro a favor de la empresa; − por pagar al trabajador). */
  viatico(id: string) { return this.get<Record<string, any>>(`/tesoreria/viaticos/${id}`); }
  viaticoAprobar(id: string) { return this.post<Record<string, any>>(`/tesoreria/viaticos/${id}/aprobar`, null); }
  /** Anula o rechaza un anticipo sin girar. */
  viaticoAnular(id: string, motivo: string) { return this.post<Record<string, any>>(`/tesoreria/viaticos/${id}/anular`, { motivo }); }
  /** RC: el trabajador devuelve el saldo a favor (legalizado con saldo > 0); queda `reintegrado` y `reintegro_entry_id`. */
  viaticoReintegro(id: string, cuenta_bancaria_id: string, fecha?: string | null) {
    return this.post<Record<string, any>>(`/tesoreria/viaticos/${id}/reintegro`, { cuenta_bancaria_id, fecha });
  }
  viaticoGirar(id: string, cuenta_bancaria_id: string, fecha?: string | null) {
    return this.post<Record<string, any>>(`/tesoreria/viaticos/${id}/girar`, { cuenta_bancaria_id, fecha });
  }
  viaticoGasto(id: string, g: { fecha: string; concepto: string; cuenta_gasto: string; cc?: string | null; tercero_id?: string | null; valor: number;
    soporte_ref?: string | null; archivo_id?: string | null }) {
    return this.post<Record<string, any>>(`/tesoreria/viaticos/${id}/gastos`, g);
  }
  /** Legaliza: gastos contra el anticipo; el mayor valor queda por pagar al trabajador (cuenta_por_pagar, por defecto 233595). */
  viaticoLegalizar(id: string, cuenta_por_pagar?: string | null, fecha?: string | null) {
    return this.post<Record<string, any>>(`/tesoreria/viaticos/${id}/legalizar`, { cuenta_por_pagar, fecha });
  }
  /** GMF del mes por cuenta bancaria: salidas × tarifa vigente vs GMF causado, exención y hallazgos. */
  gmf(anio: number, periodo: number) { return this.get<Record<string, any>>(`/tesoreria/gmf/${anio}/${periodo}`); }

  // ── Deterioro de activos (NIC 36) y arrendamientos (NIIF 16) [ACT-01] ────
  /** Vista previa de la prueba: libros, recuperable (el mayor de los dos valores), tipo PERDIDA/REVERSION/SIN_CAMBIO, valor, tope y explicación. */
  activoDeterioroPrevia(id: string, p: ActivoPruebaDeterioro) { return this.post<Record<string, any>>(`/activos/${id}/deterioro/previa`, p); }
  activoDeterioro(id: string, p: ActivoPruebaDeterioro) { return this.post<Record<string, any>>(`/activos/${id}/deterioro`, p); }
  activosDeterioros(tipo?: string | null) { return this.get<Record<string, any>[]>('/activos/deterioros', tipo ? { tipo } : {}); }
  arrendamientos(estado?: string | null) { return this.get<Record<string, any>[]>('/arrendamientos', estado ? { estado } : {}); }
  /** Pasivo, derecho de uso, tasa mensual, tabla completa y avisos, sin guardar. */
  arrendamientoPrevia(c: ArrendamientoIn) { return this.post<Record<string, any>>('/arrendamientos/previa', c); }
  arrendamientoRegistrar(c: ArrendamientoIn) { return this.post<Record<string, any>>('/arrendamientos', c); }
  /** Detalle con `tabla` (mes a mes, `causado`), `pasivo_corriente`/`pasivo_no_corriente`, `derecho_uso_neto` y `eventos`. */
  arrendamiento(id: string) { return this.get<Record<string, any>>(`/arrendamientos/${id}`); }
  /** Aprueba (otra persona) y reconoce el derecho de uso contra el pasivo; un exento solo queda VIGENTE. */
  arrendamientoAprobar(id: string) { return this.post<Record<string, any>>(`/arrendamientos/${id}/aprobar`, null); }
  arrendamientoAnular(id: string, motivo: string) { return this.post<Record<string, any>>(`/arrendamientos/${id}/anular`, { motivo }); }
  arrendamientoRemedicionPrevia(id: string, r: { desde: string; canon_nuevo: number }) {
    return this.post<Record<string, any>>(`/arrendamientos/${id}/remedicion/previa`, r);
  }
  arrendamientoRemedir(id: string, r: { desde: string; canon_nuevo: number; motivo: string }) { return this.post<Record<string, any>>(`/arrendamientos/${id}/remedicion`, r); }
  arrendamientosCausacionPrevia(anio: number, periodo: number) { return this.get<Record<string, any>>('/arrendamientos/causacion/previa', { anio, periodo }); }
  arrendamientosCausar(anio: number, periodo: number) { return this.post<Record<string, any>>('/arrendamientos/causacion', { anio, periodo }); }
  arrendamientosCorridas() { return this.get<Record<string, any>[]>('/arrendamientos/corridas'); }
  arrendamientosReversarCorrida(id: string, motivo: string) { return this.post<Record<string, any>>(`/arrendamientos/corridas/${id}/reversar`, { motivo }); }
  /** Revelaciones: por tipo de bien, derecho de uso neto, pasivo corriente/no corriente, gasto del año y exentos. */
  arrendamientosResumen(anio?: number | null) { return this.get<Record<string, any>>('/arrendamientos/resumen', anio ? { anio } : {}); }

  // ── Inventario simple por promedio ponderado [ACT-02] ─────────────────────
  /** Ítems con existencias, valor, costo promedio y `bajo_minimo`. */
  inventarioItems(f: { q?: string; categoria?: string } = {}) { return this.get<Record<string, any>[]>('/inventario/items', f as Params); }
  inventarioGuardarItem(i: { codigo: string; nombre: string; unidad?: string; categoria?: 'DOTACION' | 'SEGURIDAD' | 'INSUMO' | 'REPUESTO' | 'OTRO';
    variante?: string | null; cuenta_inventario: string; cuenta_consumo: string; stock_minimo?: number | null; activo?: boolean }) {
    return this.post<Record<string, any>>('/inventario/items', i);
  }
  inventarioBodegas() { return this.get<Record<string, any>[]>('/inventario/bodegas'); }
  inventarioGuardarBodega(b: { codigo: string; nombre: string; sede?: string | null; responsable?: string | null; activa?: boolean }) {
    return this.post<Record<string, any>>('/inventario/bodegas', b);
  }
  inventarioExistencias(f: { bodega?: string; categoria?: string; bajoMinimo?: boolean } = {}) { return this.get<Record<string, any>[]>('/inventario/existencias', f as Params); }
  inventarioMovimientos(f: { tipo?: string; desde?: string; hasta?: string } = {}) { return this.get<Record<string, any>[]>('/inventario/movimientos', f as Params); }
  /** Previa: `lineas` con saldos antes/después y promedio, `asiento` (cuenta, débito, crédito) y `avisos`. En AJUSTE, `cantidad` = lo contado. */
  inventarioPrevia(m: InventarioMovimientoIn) { return this.post<Record<string, any>>('/inventario/movimientos/previa', m); }
  inventarioRegistrar(m: InventarioMovimientoIn) { return this.post<Record<string, any>>('/inventario/movimientos', m); }
  inventarioMovimiento(id: string) { return this.get<Record<string, any>>(`/inventario/movimientos/${id}`); }
  /** Solo el último movimiento de cada ítem y bodega. */
  inventarioReversar(id: string, motivo: string) { return this.post<Record<string, any>>(`/inventario/movimientos/${id}/reversar`, { motivo }); }
  inventarioKardex(itemId: string, f: { bodega?: string; desde?: string; hasta?: string } = {}) { return this.get<Record<string, any>>(`/inventario/kardex/${itemId}`, f as Params); }
  /** Entregas de dotación y elementos de seguridad por trabajador (evidencia de las entregas de ley). */
  inventarioEntregas(desde: string, hasta: string, tercero?: string | null) {
    return this.get<Record<string, any>[]>('/inventario/entregas', tercero ? { desde, hasta, tercero } : { desde, hasta });
  }
  inventarioConciliacion() { return this.get<Record<string, any>>('/inventario/conciliacion'); }

  // ── Analítica forense determinística [IA-10] ──────────────────────────────
  /** Tablero del rango: conformidad Benford (MAD), duplicados y anomalías por severidad, total de hallazgos. */
  analiticaResumen(desde: string, hasta: string) { return this.get<Record<string, any>>('/analitica/resumen', { desde, hasta }); }
  /** Primer dígito: `digitos` (observado vs esperado), `mad`, `chi_cuadrado`, `conformidad`, `explicacion` y `muestra` del dígito a revisar. */
  analiticaBenford(f: { desde: string; hasta: string; cuenta?: string; origen?: string }) { return this.get<Record<string, any>>('/analitica/benford', f as Params); }
  /** `hallazgos` (codigo, severidad, mensaje, valor, comprobantes[]), `por_severidad`, `por_codigo`, `umbrales`. */
  analiticaDuplicados(desde: string, hasta: string) { return this.get<Record<string, any>>('/analitica/duplicados', { desde, hasta }); }
  analiticaAnomalias(desde: string, hasta: string) { return this.get<Record<string, any>>('/analitica/anomalias', { desde, hasta }); }

  // ── Lectura asistida de soportes con IA [IA-04, IA-07, IA-08, P-08] ───────
  /** `disponible` (hay canal al LLMGateway) y `politica` (auto, bandeja, monto_doble, auto_enviar). */
  iaEstado() { return this.get<Record<string, any>>('/ia/estado'); }
  /** Fotos y PDF recibidos que aún no pasan por la IA. */
  iaPendientes() { return this.get<Record<string, any>[]>('/ia/pendientes'); }
  iaProcesarPendientes(limite = 10) { return this.post<Record<string, any>>('/ia/pendientes/procesar', null, { limite }); }
  iaExtraer(archivo_id: string, reintentar = false) { return this.post<Record<string, any>>('/ia/extracciones', { archivo_id, reintentar }); }
  /** Bandeja (por defecto EXTRAIDA, APROBADA_1 y ERROR), ordenada DOBLE → BANDEJA → AUTO; cada fila trae `puedo_aprobar`. */
  iaBandeja(f: { estado?: string; franja?: string } = {}) { return this.get<Record<string, any>[]>('/ia/extracciones', f as Params); }
  /** Detalle: `campos` (IA), `confianza` por campo, `hallazgos`, `propuesta` (tercero, cuenta, regla), `finales`, `correcciones`, `archivo.descarga`, `llamada`. */
  iaExtraccion(id: string) { return this.get<Record<string, any>>(`/ia/extracciones/${id}`); }
  /** Aprueba con las correcciones (solo lo que cambia: emisor_nit, emisor_nombre, numero, fecha, subtotal, iva, total, tipo_documento…). */
  iaAprobar(id: string, campos?: Record<string, any> | null) { return this.post<Record<string, any>>(`/ia/extracciones/${id}/aprobar`, { campos: campos ?? null }); }
  iaRechazar(id: string, motivo: string) { return this.post<Record<string, any>>(`/ia/extracciones/${id}/rechazar`, { motivo }); }
  /** Precisión por campo (meta 0,95), franjas, estados y llamadas. */
  iaMetricas() { return this.get<Record<string, any>>('/ia/metricas'); }
  iaLlamadas(limite = 100) { return this.get<Record<string, any>[]>('/ia/llamadas', { limite }); }

  // ── Asistente de consultas de solo lectura [IA-11] ─────────────────────────
  /** Pregunta → `consulta` interpretada (JSON sobre lista blanca), `columnas`, `filas`, `resumen`, `truncado`; o `no_aplica`. */
  iaPreguntar(pregunta: string) { return this.post<Record<string, any>>('/ia/consultas', { pregunta }); }
  /** Re-ejecuta una consulta interpretada (editada por la persona) sin llamar al modelo. */
  iaEjecutarConsulta(consulta: Record<string, any>) { return this.post<Record<string, any>>('/ia/consultas/ejecutar', { consulta }); }
  /** Conjuntos de datos, campos (tipo y descripción), operadores, agregaciones y preguntas de ejemplo. */
  iaCatalogoConsultas() { return this.get<Record<string, any>>('/ia/consultas/catalogo'); }

  // ── Aprendizaje de reglas [IA-09] ──────────────────────────────────────────
  /** Evalúa las causaciones y encola reglas proveedor → cuenta (se aprueban en Homologación, tabla proveedor_cuenta). */
  iaProponerReglas() { return this.post<Record<string, any>[]>('/ia/aprendizaje/proponer', null); }
  iaPropuestasReglas() { return this.get<Record<string, any>[]>('/ia/aprendizaje'); }

  /** Tareas que vencen en los próximos `dias` con los recordatorios ya enviados (`avisos`: "10,5"). */
  calendarioRecordatorios(dias = 15, mias = false) { return this.get<Record<string, any>[]>('/calendario/recordatorios', { dias, mias }); }

  // ── Cheques [TES-07] ───────────────────────────────────────────────────────
  chequeras() { return this.get<Record<string, any>[]>('/tesoreria/chequeras'); }
  chequeraCrear(cuenta_bancaria_id: string, desde: number, hasta: number) { return this.post<Record<string, any>>('/tesoreria/chequeras', { cuenta_bancaria_id, desde, hasta }); }
  /** Solo el siguiente número de la chequera, sin asiento. */
  chequeraAnularNumero(id: string, numero: number, motivo: string) { return this.post<Record<string, any>>(`/tesoreria/chequeras/${id}/anular-numero`, { numero, motivo }); }
  cheques(f: { cuenta?: string; estado?: string } = {}) { return this.get<Record<string, any>[]>('/tesoreria/cheques', f as Params); }
  /** Gira el siguiente número de la chequera activa; desde el monto de la política queda POR_APROBAR. */
  chequeGirar(c: { cuenta_bancaria_id: string; beneficiario_id: string; valor: number; fecha?: string | null; cuenta_debito: string; cc?: string | null;
    concepto?: string | null; documento_ref?: string | null }) { return this.post<Record<string, any>>('/tesoreria/cheques', c); }
  cheque(id: string) { return this.get<Record<string, any>>(`/tesoreria/cheques/${id}`); }
  chequeAprobar(id: string) { return this.post<Record<string, any>>(`/tesoreria/cheques/${id}/aprobar`, null); }
  chequeEntregar(id: string, recibe: string) { return this.post<Record<string, any>>(`/tesoreria/cheques/${id}/entregar`, { recibe }); }
  chequeCobrar(id: string, fecha?: string | null) { return this.post<Record<string, any>>(`/tesoreria/cheques/${id}/cobrar`, { fecha }); }
  chequeAnular(id: string, motivo: string, fecha?: string | null) { return this.post<Record<string, any>>(`/tesoreria/cheques/${id}/anular`, { motivo, fecha }); }
  /** Partidas en circulación a una fecha: `cheques` (con `dias` y `antiguo`), `total`, `antiguos`. */
  chequesEnCirculacion(f: { cuenta?: string; fecha?: string } = {}) { return this.get<Record<string, any>>('/tesoreria/cheques/en-circulacion', f as Params); }

  /** Conciliación asistida [IA-10]: por línea del extracto sin pareja, 2 a 4 movimientos del libro que suman su valor (`libro`, `explicacion`). */
  conciliacionSugerencias(cuentaId: string, tolerancia = 3) { return this.get<Record<string, any>[]>(`/tesoreria/cuentas/${cuentaId}/conciliacion/sugerencias`, { tolerancia }); }

  // ── Bancos: conector por cuenta, lotes en el banco, extractos y conciliación sugerida [TES · informe §6] ──
  /** Cada cuenta propia con su conector (modo, proveedor, plantilla…), capacidades, plantillas de su banco y lotes en curso. */
  bancosConectores() { return this.get<ConectorCuenta[]>('/tesoreria/bancos/conectores'); }
  /** Proveedores de API bancaria registrados y de pagos inmediatos. */
  bancosProveedores() { return this.get<Proveedores>('/tesoreria/bancos/proveedores'); }
  /** Reemplaza la configuración del conector de la cuenta. Solo administrador (403 si no). */
  bancosConfigurarConector(cuentaId: string, c: ConectorIn) { return this.put<Record<string, any>>(`/tesoreria/bancos/conectores/${cuentaId}`, registro(c)); }
  /** Lotes de pago con su estado común frente al banco, modo, proveedor e intentos. */
  bancosLotes() { return this.get<LoteBanco[]>('/tesoreria/bancos/lotes'); }
  /** Validación previa (cuentas inscritas, tipos de documento, totales, repetidos, cuentas cambiadas): errores bloquean; advertencias se aceptan. */
  bancosLoteValidacion(id: string) { return this.get<ValidacionLote>(`/tesoreria/bancos/lotes/${id}/validacion`); }
  bancosLoteEstado(id: string) { return this.get<EstadoEntrega>(`/tesoreria/bancos/lotes/${id}/estado`); }
  /** Entrega el lote por el conector de su cuenta (archivo o API). Con advertencias, solo si `aceptarAdvertencias`. */
  bancosLoteEntregar(id: string, plantilla?: string | null, aceptarAdvertencias = false) {
    return this.post<ResultadoEntrega>(`/tesoreria/bancos/lotes/${id}/entregar`, registro({ plantilla: plantilla || null, aceptarAdvertencias }));
  }
  bancosLoteConsultar(id: string) { return this.post<EstadoEntrega>(`/tesoreria/bancos/lotes/${id}/consultar`, null); }
  /** Registra en libros lo que el canal ya respondió (contabiliza el CE de lo pagado). */
  bancosLoteAplicarRespuesta(id: string) { return this.post<ResultadoEntrega>(`/tesoreria/bancos/lotes/${id}/aplicar-respuesta`, null); }
  /** Resuelve una entrega que el canal no aclara, con la constancia del banco (administrador distinto de quien entregó). Nunca contabiliza. */
  bancosLoteResolverEntrega(id: string, resultado: ResultadoResolucion, constancia: string, motivo: string) {
    return this.post<EstadoEntrega>(`/tesoreria/bancos/lotes/${id}/resolver-entrega`, { resultado, constancia, motivo });
  }
  /** Solo LEE el archivo de respuesta del banco y lo cruza con el lote: no aplica nada, una persona decide y registra. 422 PLANTILLA_PENDIENTE si la plantilla no está validada. */
  bancosLoteLeerRespuesta(id: string, archivo: File, plantilla?: string | null) {
    const fd = new FormData();
    fd.append('archivo', archivo, archivo.name);
    return this.post<LecturaRespuesta>(`/tesoreria/bancos/lotes/${id}/respuesta/leer`, fd, { plantilla });
  }
  bancosInscripciones(cuentaId: string, estado?: string | null) { return this.get<Inscripcion[]>(`/tesoreria/bancos/cuentas/${cuentaId}/inscripciones`, { estado }); }
  /** Registra lo que respondió el banco sobre la inscripción de cuentas destino (ids de cuentas bancarias de terceros). */
  bancosInscribir(cuentaId: string, i: InscripcionIn) {
    return this.post<{ registradas: number; estado: string }>(`/tesoreria/bancos/cuentas/${cuentaId}/inscripciones`, registro(i));
  }
  /**
   * Genera el archivo de inscripción con la plantilla del banco. Las cuentas quedan PENDIENTE; las ya INSCRITA no cambian.
   * 422 PLANTILLA_PENDIENTE (plantilla sin validar) o SIN_PLANTILLA (el banco no tiene). El archivo llega en base64, ver `bytesDeBase64`.
   */
  bancosArchivoInscripcion(cuentaId: string, cuentas: string[]) {
    return this.post<ArchivoInscripcion>(`/tesoreria/bancos/cuentas/${cuentaId}/inscripciones/archivo`, { cuentas });
  }
  /** Vista previa del extracto: lee y compara con lo ya cargado, sin guardar nada. */
  bancosExtractoPrevia(cuentaId: string, archivo: File, plantilla?: string | null) {
    const fd = new FormData();
    fd.append('archivo', archivo, archivo.name);
    return this.post<PreviaExtracto>(`/tesoreria/bancos/cuentas/${cuentaId}/extractos/previa`, fd, { plantilla });
  }
  /** Carga idempotente del extracto; después genera las sugerencias de conciliación (no concilia nada sola). */
  bancosExtractoCargar(cuentaId: string, archivo: File, plantilla?: string | null) {
    const fd = new FormData();
    fd.append('archivo', archivo, archivo.name);
    return this.post<CargaExtracto>(`/tesoreria/bancos/cuentas/${cuentaId}/extractos`, fd, { plantilla });
  }
  /** Cuentas en modo API: trae los movimientos del rango (AAAA-MM-DD) y genera sugerencias. */
  bancosSincronizarMovimientos(cuentaId: string, desde: string, hasta: string) {
    return this.post<CargaExtracto>(`/tesoreria/bancos/cuentas/${cuentaId}/movimientos/sincronizar`, null, { desde, hasta });
  }
  bancosGenerarSugerencias(cuentaId: string) { return this.post<ResumenSugerencias>(`/tesoreria/bancos/cuentas/${cuentaId}/conciliacion/generar`, null); }
  /** Etapa IA: lo que las reglas no sugirieron; solo deja sugerencias de nivel bajo que confirma una persona. */
  bancosSugerirConIa(cuentaId: string) { return this.post<{ casos: number; sugeridas: number; descartadas: number }>(`/tesoreria/bancos/cuentas/${cuentaId}/conciliacion/sugerir-ia`, null); }
  bancosSugerencias(cuentaId: string, nivel?: NivelSugerencia | null) {
    return this.get<GrupoSugerencias[]>(`/tesoreria/bancos/cuentas/${cuentaId}/conciliacion/sugerencias`, { nivel });
  }
  bancosMetricasConciliacion(cuentaId: string) { return this.get<MetricasConciliacion>(`/tesoreria/bancos/cuentas/${cuentaId}/conciliacion/metricas`); }
  bancosAprendizaje(limite = 200) { return this.get<Aprendizaje[]>('/tesoreria/bancos/conciliacion/aprendizaje', { limite }); }
  /** Con diferencia ≠ 0 la explicación es obligatoria. */
  bancosConfirmarSugerencia(id: string, explicacion?: string | null) {
    return this.post<Record<string, any>>(`/tesoreria/bancos/conciliacion/sugerencias/${id}/confirmar`, explicacion ? { explicacion } : {});
  }
  bancosRechazarSugerencia(id: string, motivo: string) { return this.post<Record<string, any>>(`/tesoreria/bancos/conciliacion/sugerencias/${id}/rechazar`, { motivo }); }
  /** Confirma las que la persona marcó; cada una por su cuenta (una que ya no aplique no frena las demás). */
  bancosConfirmarVarias(ids: string[]) { return this.post<ResultadoConfirmarVarias>('/tesoreria/bancos/conciliacion/sugerencias/confirmar-varias', { ids }); }
  bancosConsentimientos() { return this.get<Consentimiento[]>('/tesoreria/bancos/consentimientos'); }
  bancosSolicitarConsentimiento(c: ConsentimientoIn) { return this.post<Consentimiento>('/tesoreria/bancos/consentimientos', registro(c)); }
  /** Solo administrador. `venceEn` en ISO (instante). */
  bancosOtorgarConsentimiento(id: string, venceEn: string, evidenciaRef: string, referenciaExterna?: string | null) {
    return this.post<Consentimiento>(`/tesoreria/bancos/consentimientos/${id}/otorgar`, registro({ venceEn, evidenciaRef, referenciaExterna: referenciaExterna || null }));
  }
  bancosRevocarConsentimiento(id: string, motivo: string) { return this.post<Consentimiento>(`/tesoreria/bancos/consentimientos/${id}/revocar`, { motivo }); }
  /** Registro de plantillas bancarias (pagos, inscripción, respuesta, extracto, recaudo) con su estado y lo que falta pedir a cada banco. */
  bancosPlantillas() { return this.get<PlantillaBancaria[]>('/tesoreria/bancos/plantillas'); }

  // ── Bre-B: llave como destino del tercero y lote por pagos inmediatos ──
  /** Registra la llave como destino del tercero: queda pendiente de doble aprobación. 422 LLAVE si la forma no es válida. La respuesta trae la llave enmascarada. */
  bancosRegistrarLlave(partyId: string, tipo: TipoLlave, valor: string) {
    return this.post<Record<string, any>>(`/tesoreria/bancos/terceros/${partyId}/llaves`, { tipo, valor });
  }
  /** Entrega un lote BRE_B aprobado al proveedor, orden por orden. Con advertencias de la validación previa, solo si `aceptarAdvertencias`. */
  bancosEnviarBreB(id: string, proveedor: string, aceptarAdvertencias = false, huellaAdvertencias?: string) {
    return this.post<ResultadoBreB>(`/tesoreria/bancos/lotes/${id}/bre-b/enviar`, registro({ proveedor, aceptarAdvertencias, huellaAdvertencias }));
  }
  /** Pregunta al proveedor por lo pendiente o incierto y reenvía, con la misma clave, lo que nunca salió. Si `bre_b.requiere_aceptar`, repetir aceptando. */
  bancosActualizarBreB(id: string, aceptarAdvertencias = false, huellaAdvertencias?: string) {
    return this.post<ResultadoBreB>(`/tesoreria/bancos/lotes/${id}/bre-b/actualizar`, registro({ aceptarAdvertencias, huellaAdvertencias }));
  }
  /** Estado del lote Bre-B por orden, con la llave enmascarada, y los proveedores de pagos inmediatos disponibles. */
  bancosEstadoBreB(id: string) { return this.get<EstadoBreB>(`/tesoreria/bancos/lotes/${id}/bre-b`); }

  // ── Módulos, campos y maestros por metadatos [PAR-18..20] ──────────────────
  modulos() { return this.get<ModuloFincore[]>('/modulos'); }
  cambiarModulo(codigo: string, activo: boolean) { return this.put<ModuloFincore>(`/modulos/${encodeURIComponent(codigo)}`, { activo }); }
  metadatosRecursos() { return this.get<RecursoMaestro[]>('/metadatos'); }
  metadatosDescriptor(recurso: string) { return this.get<DescriptorMaestro>(`/metadatos/${encodeURIComponent(recurso)}`); }
  metadatosFilas(recurso: string, limite: number) { return this.get<PaginaMaestro>(`/metadatos/${encodeURIComponent(recurso)}/filas`, { limite }); }
  metadatosCrearFila(recurso: string, fila: Record<string, unknown>) { return this.post<FilaMaestro>(`/metadatos/${encodeURIComponent(recurso)}/filas`, fila); }
  metadatosActualizarFila(recurso: string, id: string, fila: Record<string, unknown>) { return this.put<FilaMaestro>(`/metadatos/${encodeURIComponent(recurso)}/filas/${encodeURIComponent(id)}`, fila); }
  metadatosBorrarFila(recurso: string, id: string) { return this.delete<{ ok: boolean }>(`/metadatos/${encodeURIComponent(recurso)}/filas/${encodeURIComponent(id)}`); }

  // ── Operación de cartera: anticipos, tres vías, cobranza, listas restrictivas y RUT ─────
  anticipos() { return this.get<Anticipo[]>('/cartera/anticipos'); }
  anticipoCrear(a: AnticipoIn) { return this.post<Anticipo>('/cartera/anticipos', a); }
  /** El servidor lee un Map por nombre literal: la clave va en camelCase. */
  anticipoEnlazarPago(id: string, comprobanteId: string) { return this.post<Anticipo>(`/cartera/anticipos/${id}/pago`, { comprobanteId }); }
  /** La clave se genera una vez por intento: repetirla devuelve el cruce ya hecho en vez de cruzar otra vez. */
  anticipoAplicar(id: string, a: AplicacionIn) { return this.post<AplicacionAnticipo>(`/cartera/anticipos/${id}/aplicaciones`, a); }
  anticipoAplicaciones(id: string) { return this.get<AplicacionAnticipo[]>(`/cartera/anticipos/${id}/aplicaciones`); }
  anticipoReversarCruce(aplicacionId: string, motivo: string) { return this.post<AplicacionAnticipo>(`/cartera/aplicaciones/${aplicacionId}/reversa`, { motivo }); }

  cxpOrdenesCompra(proveedorId?: string | null) { return this.get<OrdenCompra[]>('/cxp/ordenes-compra', { proveedorId }); }
  cxpCrearOrdenCompra(o: OrdenCompraIn) { return this.post<OrdenCompra>('/cxp/ordenes-compra', o); }
  cxpRegistrarRecepcion(r: RecepcionIn) { return this.post<Recepcion>('/cxp/recepciones', r); }
  /** Solo lee: a diferencia de evaluar, no cambia quién evaluó. 404 si la factura no tiene cruce. */
  cxpResultadoTresVias(facturaId: string) { return this.get<TresVias>(`/cxp/facturas/${facturaId}/tres-vias`); }
  /** Con `ordenId` liga antes la factura a esa orden (Map literal: camelCase). Evaluar deja a quien llama como evaluador, y ese ya no puede liberar. */
  cxpEvaluarTresVias(facturaId: string, ordenId?: string | null) { return this.post<TresVias>(`/cxp/facturas/${facturaId}/tres-vias`, ordenId ? { ordenId } : {}); }
  cxpLiberarTresVias(facturaId: string, motivo: string) { return this.post<TresVias>(`/cxp/facturas/${facturaId}/tres-vias/liberar`, { motivo }); }

  cobranzaGenerarTareas(corte?: string | null) { return this.post<ResultadoTareasCobranza>('/cartera/cobranza/tareas', null, { corte }); }
  cobranzaRegistrarGestion(g: GestionIn) { return this.post<GestionCobranza>('/cartera/cobranza/gestiones', g); }
  cobranzaRegistrarComunicacion(c: ComunicacionIn) { return this.post<ComunicacionCobranza>('/cartera/cobranza/comunicaciones', c); }
  cobranzaBitacora(terceroId: string, documento: string) { return this.get<BitacoraCobranza>('/cartera/cobranza/bitacora', { terceroId, documento }); }

  /** Las de listas exigen al oficial de cumplimiento (403 para cualquier otro, también un administrador). */
  listasCargar(c: CargaListaIn) { return this.post<ResultadoCargaLista>('/terceros/listas/cargas', c); }
  listasCotejar(terceroId: string) { return this.post<ResultadoCotejo>(`/terceros/${terceroId}/listas/cotejo`, null); }
  listasDecidir(terceroId: string, d: DecisionListaIn) { return this.post<ResultadoDecisionLista>(`/terceros/${terceroId}/listas/decisiones`, d); }

  /** Levanta la retención activa del tercero. */
  listasLiberar(terceroId: string, motivo: string) { return this.post<ResultadoLiberacionLista>(`/terceros/${terceroId}/listas/liberar`, { motivo }); }

  rutDetalle(lecturaId: string) { return this.get<LecturaRut>(`/terceros/rut/${lecturaId}`); }
  rutLeer(terceroId: string, archivoId: string) { return this.post<LecturaRut>(`/terceros/${terceroId}/rut`, { archivo_id: archivoId }); }
  /** Primera llamada: APROBADA_1. La segunda, de otra persona, aplica el cambio al tercero. */
  rutAprobar(lecturaId: string) { return this.post<LecturaRut>(`/terceros/rut/${lecturaId}/aprobar`, null); }
  rutRechazar(lecturaId: string, motivo: string) { return this.post<LecturaRut>(`/terceros/rut/${lecturaId}/rechazar`, { motivo }); }
}

/**
 * Cuerpo para un `record` Java de BancosController (ConfigIn, EntregaIn, InscripcionIn, ConsentimientoIn, OtorgarIn). ms-fincore corre
 * con `tuapo.json.snake-case` (commons/JacksonConfig): sus records se leen en snake_case, y una clave en camelCase se perdería sin error.
 */
function registro(o: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k.replace(/[A-Z]/g, m => `_${m.toLowerCase()}`), v]));
}

export interface ActivoPruebaDeterioro {
  fecha?: string | null; valor_razonable_neto?: number | null; valor_en_uso?: number | null; evidencia: string; archivo_id?: string | null;
  cuenta_deterioro?: string | null; cuenta_gasto?: string | null; cuenta_recuperacion?: string | null;
}

export interface ArrendamientoIn {
  arrendador_id: string; descripcion: string; tipo_bien?: 'INMUEBLE' | 'VEHICULO' | 'EQUIPO' | 'OTRO'; fecha_inicio: string; plazo_meses: number; canon: number;
  pago?: 'VENCIDO' | 'ANTICIPADO'; tasa_anual?: number | null; costos_directos?: number | null; incentivos?: number | null;
  exencion?: 'NINGUNA' | 'CORTO_PLAZO' | 'BAJO_VALOR'; cc?: string | null; sede?: string | null; documento_ref?: string | null; archivo_id?: string | null;
  /** activo, depreciacion, gasto_depreciacion, pasivo, intereses, pago, contrapartida_inicial (si faltan, la política arrendamientos.cuentas). */
  cuentas?: Record<string, string> | null;
}

export interface InventarioMovimientoIn {
  tipo: 'ENTRADA' | 'SALIDA' | 'TRASLADO' | 'AJUSTE'; fecha?: string | null; bodega_id: string; bodega_destino_id?: string | null; tercero_id?: string | null;
  documento_ref?: string | null; cuenta_contrapartida?: string | null; cc?: string | null; motivo?: string | null;
  lineas: { item_id: string; cantidad: number; costo_unitario?: number | null; tercero_id?: string | null; cc?: string | null; cuenta_consumo?: string | null }[];
}

export interface ModuloFincore {
  codigo: string; nombre: string; descripcion: string; depende_de: string[]; prefijos_api: string[]; opcional: boolean; activo: boolean;
}

export interface RecursoMaestro { recurso: string; nombre: string; descripcion: string | null; }

export interface ColumnaMetadato {
  nombre: string; tipo: 'TEXTO' | 'ENTERO' | 'BOOLEANO' | 'JSON'; etiqueta: string; editable: boolean; solo_al_crear: boolean; obligatoria: boolean; llave: boolean;
  longitud: number | null; opciones: string[] | null; defecto: unknown;
}

export interface DescriptorMaestro extends RecursoMaestro { permite_borrar: boolean; llave: string; columnas: ColumnaMetadato[]; }

export type FilaMaestro = Record<string, unknown>;

export interface PaginaMaestro { filas: FilaMaestro[]; total: number; pagina: number; limite: number; }
