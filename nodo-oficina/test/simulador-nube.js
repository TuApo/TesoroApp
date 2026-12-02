#!/usr/bin/env node
'use strict';
/**
 * Simulador de la nube (§9 del plan): lo que necesita un nodo para operar, sin Java ni MySQL.
 * Lo usan estas pruebas y las otras sesiones. Línea de comandos y control: ver README.md.
 *
 *   node nodo-oficina/test/simulador-nube.js [puerto]        # 8199 por defecto
 *
 * Implementa la firma de §9.1 y las reglas de §9.3 de verdad: una firma mala da 401, y reenviar
 * una operación da DUPLICADA. Lo que NO hace: validar contra MySQL ni Flyway, ni lanzar Kafka.
 * Pasar contra esto no prueba contra ms-turnos; solo que el nodo cumple el contrato escrito.
 */
const crypto = require('node:crypto');
const http = require('node:http');
const express = require('express');
const { sha256, hmac, ahoraLocal, hoy, canonico } = require('../lib/util');

const IDS = {
  oficina: '11111111-1111-4111-8111-111111111111',
  areaA: '22222222-2222-4222-8222-222222222221',
  servicioA: '33333333-3333-4333-8333-333333333331',
  servicioB: '33333333-3333-4333-8333-333333333332',
  punto1: '44444444-4444-4444-8444-444444444441',
  punto2: '44444444-4444-4444-8444-444444444442',
  pantalla: '55555555-5555-4555-8555-555555555551',
  kiosco: '66666666-6666-4666-8666-666666666661',
  mediaImagen: '77777777-7777-4777-8777-777777777771',
  asesor: '88888888-8888-4888-8888-888888888881',
  asesor2: '88888888-8888-4888-8888-888888888882',
  jefe: '88888888-8888-4888-8888-888888888889',
};
const CODIGO_REGISTRO = 'REGISTRO1';
const CODIGO_PANTALLA = 'TV-SALA';
const CODIGO_KIOSCO = 'KIOSCO-1';
const CODIGO_CARTEL = 'CARTEL-1';

const RANGO = { EN_ESPERA: 0, LLAMADO: 1, EN_ATENCION: 2 };
const rango = (e) => RANGO[e] ?? 3; // cualquier cierre

function semilla() {
  const servicio = (id, nombre, prefijo, prioridad) => ({
    id, oficina_id: IDS.oficina, area_id: IDS.areaA, area_nombre: 'Atención', area_referencia: 'Piso 1', nombre, descripcion: null, prefijo, color: '#1565c0',
    icono: null, prioridad, tiempo_estimado_min: 10, requiere_documento: false, requiere_cita: false, cupo_diario: null, hora_apertura: null, hora_cierre: null,
    dias_habiles: null, publico: true, orden: prioridad, activo: true, en_espera: 0, espera_estimada_min: 0, agendable: false, verificar_formulario: false,
    plantilla_clave: null, remoto: false,
  });
  const punto = (id, nombre, orden) => ({
    id, oficina_id: IDS.oficina, area_id: IDS.areaA, area_nombre: 'Atención', area_tipo: 'ATENCION', area_piso: '1', nombre, codigo: nombre, orden, activo: true,
    tipo: 'FIJO', indice: orden, origen: 'MANUAL', usuario_ref: null, usuario_nombre: null, ocupado_desde: null, servicios: [],
  });
  return {
    oficina: {
      id: IDS.oficina, sede_ref: null, sede_nombre: null, nombre: 'Oficina Prueba', codigo: 'OFP', direccion: null, ciudad: 'Bogotá', telefono: null, activa: true,
      jefe_usuario_ref: IDS.jefe, jefe_usuario_nombre: 'Jefa Prueba', acepta_remoto: false, cartel_codigo: CODIGO_CARTEL,
    },
    areas: [{ id: IDS.areaA, nombre: 'Atención', codigo: 'ATE', tipo: 'ATENCION', referencia: 'Piso 1', piso: '1', orden: 1, activa: true, movil: false, oficina_id: IDS.oficina }],
    servicios: [servicio(IDS.servicioA, 'Trámites', 'A', 1), servicio(IDS.servicioB, 'Contratación', 'B', 2)],
    puntos: [punto(IDS.punto1, 'Módulo 1', 1), punto(IDS.punto2, 'Módulo 2', 2)],
    clasificaciones: [
      { id: 'c1', clave: 'RESUELTO', nombre: 'Resuelto', activo: true, orden: 1 },
      { id: 'c2', clave: 'PENDIENTE_DOC', nombre: 'Falta documento', activo: true, orden: 2 },
    ],
    roster: [
      { usuario_id: IDS.asesor, nombre: 'Asesora Uno', areas: [IDS.areaA] },
      { usuario_id: IDS.asesor2, nombre: 'Asesor Dos', areas: [IDS.areaA] },
    ],
  };
}

class SimuladorNube {
  constructor({ puerto = 0, ventanaFechaSeg = 300, limiteSinLatidoSeg = 90, relojSeg = () => Math.floor(Date.now() / 1000) } = {}) {
    Object.assign(this, { puertoPedido: puerto, ventanaFechaSeg, limiteSinLatidoSeg, relojSeg });
    this.reiniciarDatos();
    this.sockets = new Set();
    this.sse = new Set();
  }

  reiniciarDatos() {
    this.datos = semilla();
    this.codigos = new Set([CODIGO_REGISTRO]);
    this.nodo = null;
    this.turnos = new Map();
    this.eventosTurno = [];
    this.contador = new Map();
    this.ops = new Map();
    this.opsRecibidas = [];
    this.cambios = [];
    this.seq = 0;
    this.latidos = [];
    this.emisiones = [];
    this.ceder = 0;
    this.kioscoClaves = new Map();
    this.comandosPendientes = [];
    this.asignaciones = [];
    this.jornadas = [];
    this.cortarKiosco = false;
    this.secretoOficina = crypto.randomBytes(32).toString('base64url');
    this.firmaConfig = 'cfg-1';
    this.media = new Map();
    this.agregarMedia(IDS.mediaImagen, Buffer.alloc(50000, 7), 'image/png', 'Campaña');
    // Fallos a demanda
    this.cortado = false;
    this.cursorVencido = false;
    this.cortarTrasAplicar = null;
    this.cortarEnTipo = null;
    this.demoraOpMs = 0;
    this.fallarOps5xx = false;
    this.revocado = false;
    this.ignorarRange = false;
  }

  agregarMedia(id, buffer, mime, titulo) {
    this.media.set(id, { id, buffer, mime, titulo, tipo: 'IMAGEN', bytes: buffer.length, sha256: sha256(buffer), requiere_internet: false, url_externa: null });
  }

  // ── Reloj y forma de los datos ──────────────────────────────────────────

  vista() {
    const pieza = (m) => ({
      id: m.id, tipo: m.tipo, titulo: m.titulo, url: null, archivo_nombre: 'pieza', mime: m.mime, bytes: m.bytes, duracion_seg: 10, activo: true, vigente: true,
      vigente_desde: null, vigente_hasta: null,
    });
    return {
      pantalla_id: IDS.pantalla, nombre: 'Sala', layout: 'ESTANDAR', orientacion: 'HORIZONTAL', tema: 'claro', estilo_json: null, mostrar_reloj: true,
      mostrar_croquis: false, sonido: true, voz: true, voz_plantilla: null, turnos_visibles: 5, oficina_id: IDS.oficina, oficina_nombre: this.datos.oficina.nombre,
      en_curso: [], en_espera: [], piezas: [...this.media.values()].map(pieza),
      croquis: null, diseno: { origen: 'NINGUNO' }, voz_marca: null, avisos: [], generado_en: ahoraLocal(),
    };
  }

  kioscoPublico() {
    return {
      kiosco_id: IDS.kiosco, nombre: 'Kiosco Entrada', codigo_publico: CODIGO_KIOSCO, oficina_id: IDS.oficina, oficina_nombre: this.datos.oficina.nombre, oficina_codigo: 'OFP',
      tema: null, logo_url: null, mensaje_bienvenida: 'Bienvenido', pide_documento: 'OPCIONAL', preferencial: true, inactividad_seg: 30, impresora: null, estilo_json: null,
      pin_salida_hash: null,
      areas: [{ id: IDS.areaA, nombre: 'Atención', referencia: 'Piso 1', servicios: this.datos.servicios }],
      cola: { en_espera: 0 }, generado_en: ahoraLocal(),
    };
  }

  foto() {
    const abiertos = [...this.turnos.values()];
    return {
      firma_config: this.firmaConfig, generado_en: ahoraLocal(), cursor: String(this.seq), nodo_numero_base: 501,
      ...this.datos, kioscos: [this.kioscoPublico()], jornadas: this.jornadas, url_publica: 'https://tesoro.simulador.test',
      pantallas: [{
        pantalla: { id: IDS.pantalla, oficina_id: IDS.oficina, nombre: 'Sala', codigo_publico: CODIGO_PANTALLA, servicios: [], activa: true, url: `/pantalla/${CODIGO_PANTALLA}` },
        vista: this.vista(),
      }],
      cola: {
        en_espera: abiertos.filter((t) => t.estado === 'EN_ESPERA'),
        en_curso: abiertos.filter((t) => t.estado === 'LLAMADO' || t.estado === 'EN_ATENCION'),
      },
    };
  }

  nuevoTurno(datos) {
    return {
      oficina_id: IDS.oficina, fecha: hoy(), estado: 'EN_ESPERA', prioridad: 'NORMAL', canal: 'KIOSCO', documento: null, nombre: null, telefono: null, correo: null,
      punto_id: null, punto_nombre: null, atendido_por: null, atendido_por_nombre: null, area_id: IDS.areaA, creado_en: ahoraLocal(), llamado_en: null, iniciado_en: null,
      finalizado_en: null, espera_seg: null, atencion_seg: null, llamadas: 0, motivo: null, observaciones: null, clasificacion: null, devoluciones: 0,
      formulario_estado: 'NO_APLICA', remoto: false, origen_nodo: 0, ...datos,
    };
  }

  /** Emite en la nube, como lo haría ms-turnos: numera desde 1. */
  emitirEnNube({ servicio_id = IDS.servicioA, canal = 'KIOSCO', documento = null } = {}) {
    const s = this.datos.servicios.find((x) => x.id === servicio_id);
    const clave = `${servicio_id}|${hoy()}`;
    const numero = (this.contador.get(clave) ?? 0) + 1;
    this.contador.set(clave, numero);
    const t = this.nuevoTurno({ id: crypto.randomUUID(), servicio_id, numero, codigo: `${s.prefijo}-${String(numero).padStart(3, '0')}`, canal, documento });
    this.turnos.set(t.id, t);
    this.anotarCambio(t);
    return t;
  }

  /** Mueve un turno en la nube como si un asesor conectado a la nube lo atendiera. */
  moverEnNube(id, cambios) {
    const t = Object.assign(this.turnos.get(id), cambios);
    this.anotarCambio(t);
    return t;
  }

  anotarCambio(t) {
    this.seq += 1;
    this.cambios.push({ seq: this.seq, entidad: 'turno', id: t.id, op: 'upsert', version: Date.now() * 1000 + this.seq, datos: { ...t } });
    for (const r of this.sse) r.write(`event:turno-actualizado\ndata:{"id":"${t.id}"}\n\n`);
  }

  cambiarConfig() {
    this.firmaConfig = `cfg-${this.seq + 2}`;
    this.seq += 1;
    this.cambios.push({ seq: this.seq, entidad: 'config', id: 'config', op: 'upsert', version: Date.now(), datos: { firma_config: this.firmaConfig } });
  }

  // ── Operaciones (§9.3) ──────────────────────────────────────────────────

  aplicar(op) {
    const p = op.payload || {};
    const cuando = String(op.capturado_en || '').slice(0, 19);
    if (!op.capturado_en) return { estado: 'RECHAZADA', codigo: 'DATOS_INVALIDOS', mensaje: 'Falta capturado_en' };
    const conflicto = (t, codigo = 'ESTADO_MAS_AVANZADO') => ({ estado: 'CONFLICTO', codigo, actual: { estado: t.estado, codigo: t.codigo } });
    const ok = (t) => ({ estado: 'APLICADA', ids: {}, version: 1, turno_id: t?.id });

    if (op.tipo === 'turno.crear') {
      if (this.turnos.has(p.turno_id)) return ok(this.turnos.get(p.turno_id));
      const previo = p.idempotency_key ? this.kioscoClaves.get(p.idempotency_key) : null;
      if (previo) return { estado: 'APLICADA', ids: { [p.turno_id]: previo.id }, version: 1 };
      const ocupado = [...this.turnos.values()].some((t) => t.servicio_id === p.servicio_id && t.fecha === (p.fecha ?? hoy()) && t.numero === p.numero);
      if (ocupado) return { estado: 'CONFLICTO', codigo: 'NUMERO_OCUPADO', actual: { codigo: p.codigo } };
      const t = this.nuevoTurno({
        id: p.turno_id, servicio_id: p.servicio_id, numero: p.numero, codigo: p.codigo, fecha: p.fecha ?? hoy(), prioridad: p.prioridad ?? 'NORMAL', canal: p.canal ?? 'KIOSCO',
        documento: p.documento ?? null, nombre: p.nombre ?? null, telefono: p.telefono ?? null, correo: p.correo ?? null, area_id: p.area_id ?? null, creado_en: cuando, origen_nodo: 1,
      });
      this.turnos.set(t.id, t);
      this.eventosTurno.push({ turno_id: t.id, tipo: 'CREADO', en: cuando });
      this.anotarCambio(t);
      return ok(t);
    }
    if (op.tipo === 'emision.sumar') { this.emisiones.push({ op_id: op.op_id, ...p }); return { estado: 'APLICADA' }; }
    if (op.tipo.startsWith('puesto.') || op.tipo.startsWith('jornada.')) {
      this.eventosTurno.push({ tipo: op.tipo, en: cuando, ...p });
      return { estado: 'APLICADA' };
    }
    if (!op.tipo.startsWith('turno.')) return { estado: 'RECHAZADA', codigo: 'TIPO_DESCONOCIDO', mensaje: `Tipo desconocido: ${op.tipo}` };

    const t = this.turnos.get(p.turno_id);
    if (!t) return { estado: 'RECHAZADA', codigo: 'TURNO_NO_EXISTE', mensaje: 'Turno no encontrado' };
    if (op.tipo === 'turno.asignar') {
      if (t.estado === 'EN_ESPERA') { t.asignado_punto_id = p.punto_id ?? null; this.anotarCambio(t); }
      return ok(t);
    }
    const avance = (destino, efecto) => {
      if (rango(t.estado) > rango(destino)) return conflicto(t);
      if (rango(t.estado) === rango(destino) && rango(destino) === 3 && t.estado !== destino) return conflicto(t);
      efecto();
      t.origen_nodo = 1;
      this.eventosTurno.push({ turno_id: t.id, tipo: op.tipo, en: cuando });
      this.anotarCambio(t);
      return ok(t);
    };
    const seg = (a, b) => Math.trunc((Date.parse(`${b}Z`) - Date.parse(`${a}Z`)) / 1000);
    switch (op.tipo) {
      case 'turno.llamar': return avance('LLAMADO', () => Object.assign(t, {
        estado: 'LLAMADO', llamado_en: cuando, llamadas: t.llamadas + 1, punto_id: p.punto_id, punto_nombre: p.punto_nombre ?? null, atendido_por: op.usuario_id, atendido_por_nombre: op.usuario_nombre,
      }));
      case 'turno.iniciar': return avance('EN_ATENCION', () => Object.assign(t, { estado: 'EN_ATENCION', iniciado_en: cuando, espera_seg: seg(t.creado_en, cuando) }));
      case 'turno.cerrar':
        if (!p.clasificacion || !p.observaciones) return { estado: 'RECHAZADA', codigo: 'CIERRE_INCOMPLETO', mensaje: 'Faltan clasificación y nota' };
        return avance('ATENDIDO', () => Object.assign(t, {
          estado: 'ATENDIDO', finalizado_en: cuando, clasificacion: p.clasificacion, observaciones: p.observaciones, atencion_seg: t.iniciado_en ? seg(t.iniciado_en, cuando) : null,
        }));
      case 'turno.no_presento': return avance('NO_SE_PRESENTO', () => Object.assign(t, { estado: 'NO_SE_PRESENTO', finalizado_en: cuando, motivo: p.motivo ?? null }));
      case 'turno.cancelar': return avance('CANCELADO', () => Object.assign(t, { estado: 'CANCELADO', finalizado_en: cuando, motivo: p.motivo ?? null }));
      case 'turno.aplazar':
        if (rango(t.estado) === 3) return conflicto(t);
        Object.assign(t, { estado: 'EN_ESPERA', prioridad: 'PREFERENCIAL', punto_id: null, atendido_por: null, llamado_en: null, iniciado_en: null, devoluciones: t.devoluciones + 1 });
        this.anotarCambio(t);
        return ok(t);
      case 'turno.transferir': {
        if (rango(t.estado) === 3) return conflicto(t);
        const nuevo = this.nuevoTurno({
          id: p.nuevo_turno_id, servicio_id: p.servicio_destino_id, numero: p.nuevo_numero, codigo: p.nuevo_codigo, creado_en: cuando, canal: 'RECEPCION', origen_nodo: 1,
        });
        this.turnos.set(nuevo.id, nuevo);
        Object.assign(t, { estado: 'TRANSFERIDO', finalizado_en: cuando, transferido_a: nuevo.id });
        this.anotarCambio(t);
        this.anotarCambio(nuevo);
        return ok(t);
      }
      default: return { estado: 'RECHAZADA', codigo: 'TIPO_DESCONOCIDO', mensaje: `Tipo desconocido: ${op.tipo}` };
    }
  }

  procesarOp(op) {
    this.opsRecibidas.push(op.op_id);
    const previa = this.ops.get(op.op_id);
    if (previa) {
      if (previa.hash !== op.hash_payload) return { op_id: op.op_id, estado: 'RECHAZADA', http_status: 409, codigo: 'OP_ID_HASH_DISTINTO', mensaje: 'Mismo op_id con otro hash' };
      const r = { ...previa.resultado, op_id: op.op_id, duplicada: true };
      if (r.estado === 'APLICADA') r.estado = 'DUPLICADA';
      return r;
    }
    if (!op.hash_payload) return { op_id: op.op_id, estado: 'RECHAZADA', codigo: 'DATOS_INVALIDOS', mensaje: 'Falta hash_payload' };
    if (sha256(canonico(op.payload)) !== op.hash_payload) throw new Error(`hash mal calculado por el nodo en ${op.op_id}`);
    const faltante = (op.depende_de || []).find((d) => !this.ops.has(d));
    if (faltante) return { op_id: op.op_id, estado: 'REINTENTAR', codigo: 'DEPENDENCIA_PENDIENTE' };
    const resultado = this.aplicar(op);
    this.ops.set(op.op_id, { hash: op.hash_payload, resultado, tipo: op.tipo, payload: op.payload, capturado_en: op.capturado_en });
    return { ...resultado, op_id: op.op_id };
  }

  // ── Consultas para las pruebas ──────────────────────────────────────────

  turnoPorCodigo(codigo) { return [...this.turnos.values()].filter((t) => t.codigo === codigo); }

  estado() {
    return {
      nodo: this.nodo && { id: this.nodo.id, modo: this.nodo.modo, ultimo_latido_seg: this.nodo.ultimoLatido, pendientes: this.nodo.pendientes },
      cortado: this.cortado, turnos: [...this.turnos.values()], operaciones: this.ops.size, cesiones: this.ceder, latidos: this.latidos.length,
      emisiones: this.emisiones, codigos: { registro: [...this.codigos], pantalla: CODIGO_PANTALLA, kiosco: CODIGO_KIOSCO, cartel: CODIGO_CARTEL }, ids: IDS,
    };
  }

  // ── Servidor ────────────────────────────────────────────────────────────

  crearApp() {
    const app = express();
    const base = '/api/v1/turnos/nodos';

    app.use((req, res, next) => {
      if (this.cortado && !req.path.startsWith('/__sim')) { req.socket.destroy(); return; }
      next();
    });

    const crudo = express.raw({ type: () => true, limit: '16mb' });
    app.use(crudo);
    app.use((req, res, next) => {
      req.cuerpoCrudo = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      try { req.body = req.cuerpoCrudo.length ? JSON.parse(req.cuerpoCrudo.toString('utf8')) : {}; } catch { req.body = {}; }
      next();
    });

    app.post(`${base}/registrar`, (req, res) => {
      const { codigo } = req.body;
      if (!this.codigos.has(codigo)) return res.status(400).json({ codigo: 'CODIGO_INVALIDO', mensaje: 'Código no válido' });
      if (this.nodo && !this.revocado) return res.status(409).json({ codigo: 'NODO_YA_ACTIVO', mensaje: 'Ya hay un nodo activo' });
      this.codigos.delete(codigo);
      const secreto = crypto.randomBytes(32).toString('base64url');
      this.nodo = { id: crypto.randomUUID(), secreto, modo: 'NUBE', ultimoLatido: null, pendientes: 0, nombre: req.body.nombre ?? null };
      this.revocado = false;
      res.status(201).json({
        nodo_id: this.nodo.id, secreto_nodo: secreto, secreto_oficina: this.secretoOficina, oficina_id: IDS.oficina, oficina_nombre: this.datos.oficina.nombre, oficina_codigo: 'OFP', nodo_numero_base: 501, hora_servidor: this.relojSeg(),
      });
    });

    // §9.1
    app.use(`${base}/:id`, (req, res, next) => {
      const ahora = this.relojSeg();
      if (!this.nodo || this.nodo.id !== req.params.id) return res.status(401).json({ codigo: 'FIRMA_INVALIDA', mensaje: 'Firma inválida' });
      const fecha = req.get('x-nodo-fecha');
      if (Math.abs(ahora - Number(fecha)) > this.ventanaFechaSeg) return res.status(401).json({ codigo: 'FECHA_FUERA_DE_VENTANA', mensaje: 'Reloj desfasado', hora_servidor: ahora });
      const [camino, query = ''] = req.originalUrl.split('?');
      const esperada = hmac(sha256(this.nodo.secreto), `${req.method}\n${camino}\n${query}\n${fecha}\n${sha256(req.cuerpoCrudo)}`);
      if (esperada !== req.get('x-nodo-firma')) return res.status(401).json({ codigo: 'FIRMA_INVALIDA', mensaje: 'Firma inválida' });
      if (this.revocado) return res.status(403).json({ codigo: 'NODO_REVOCADO', mensaje: 'Nodo revocado' });
      next();
    });

    app.post(`${base}/:id/latido`, (req, res) => {
      Object.assign(this.nodo, { modo: req.body.modo, ultimoLatido: this.relojSeg(), pendientes: req.body.pendientes ?? 0 });
      this.latidos.push(req.body);
      const comandos = this.comandosPendientes;
      this.comandosPendientes = [];
      res.json({ ok: true, hora_servidor: this.relojSeg(), modo_nube: this.nodo.modo, firma_config: this.firmaConfig, comandos, asignaciones: this.asignaciones });
    });

    app.get(`${base}/:id/foto`, (req, res) => res.json(this.foto()));

    app.get(`${base}/:id/cambios`, (req, res) => {
      if (this.cursorVencido) {
        this.cursorVencido = false;
        return res.status(410).json({ codigo: 'CURSOR_VENCIDO', mensaje: 'Pida la foto' });
      }
      const desde = Number(req.query.cursor ?? 0) || 0;
      const lista = this.cambios.filter((c) => c.seq > desde);
      const pagina = lista.slice(0, Number(req.query.limite) || 200);
      // Repite la última fila anterior, como la ventana de 5 s de la nube real (§9.2).
      const repetida = this.cambios.filter((c) => c.seq === desde);
      res.json({
        cambios: [...repetida, ...pagina].map(({ seq, ...c }) => c),
        cursor: String(pagina.length ? pagina[pagina.length - 1].seq : desde),
        hay_mas: lista.length > pagina.length,
      });
    });

    app.post(`${base}/:id/operaciones`, async (req, res) => {
      if (this.fallarOps5xx) return res.status(503).json({ mensaje: 'caído' });
      const resultados = [];
      let aplicadas = 0;
      for (const op of req.body.operaciones || []) {
        if (this.demoraOpMs) await new Promise((ok) => setTimeout(ok, this.demoraOpMs));
        resultados.push(this.procesarOp(op));
        aplicadas += 1;
        // Aplicó y se cae antes de contestar: es el caso que hace falsa la idempotencia si no existe.
        const pasoTipo = this.cortarEnTipo === op.tipo;
        if (pasoTipo || (this.cortarTrasAplicar != null && aplicadas >= this.cortarTrasAplicar)) {
          this.cortarTrasAplicar = null;
          this.cortarEnTipo = null;
          req.socket.destroy();
          return;
        }
      }
      res.json({ resultados });
    });

    app.post(`${base}/:id/ceder`, (req, res) => {
      if ((req.body.pendientes ?? 0) > 0) return res.status(409).json({ codigo: 'COLA_PENDIENTE', mensaje: 'Aún hay operaciones' });
      this.ceder += 1;
      this.nodo.modo = 'NUBE';
      res.json({ modo: 'NUBE', cursor: String(this.seq), conflictos_abiertos: 0 });
    });

    app.get(`${base}/:id/media`, (req, res) => {
      const piezas = [...this.media.values()].map(({ buffer, ...m }) => ({ ...m, url_descarga: `${base}/${this.nodo.id}/media/${m.id}/archivo` }));
      res.json({ limite_sugerido_bytes: null, total_bytes: piezas.reduce((s, p) => s + p.bytes, 0), piezas });
    });

    app.get(`${base}/:id/media/:mediaId/archivo`, (req, res) => {
      const m = this.media.get(req.params.mediaId);
      if (!m) return res.status(404).end();
      const r = /^bytes=(\d+)-$/.exec(req.get('range') || '');
      if (r && !this.ignorarRange) {
        const desde = Number(r[1]);
        if (desde >= m.bytes) return res.status(416).end();
        res.status(206).set('Content-Range', `bytes ${desde}-${m.bytes - 1}/${m.bytes}`).type(m.mime).send(m.buffer.subarray(desde));
        return;
      }
      res.type(m.mime).send(m.buffer);
    });

    app.get(`${base}/:id/eventos`, (req, res) => {
      res.set('Content-Type', 'text/event-stream').flushHeaders();
      res.write('event:conectado\ndata:{"ok":true}\n\n');
      this.sse.add(res);
      req.on('close', () => this.sse.delete(res));
    });

    // ── Públicas (§9.5, §9.7) ─────────────────────────────────────────────
    const pub = '/api/v1/public/turnos';
    const sinConexion = () => this.nodo && (this.nodo.ultimoLatido == null || this.relojSeg() - this.nodo.ultimoLatido > this.limiteSinLatidoSeg);
    const sinConexionJson = (res) => res.status(409).json({ codigo: 'OFICINA_SIN_CONEXION', mensaje: 'Tome su turno en el kiosco de la oficina' });

    app.post(`${pub}/cartel/:codigo/turno`, (req, res) => {
      if (sinConexion()) return sinConexionJson(res);
      const t = this.emitirEnNube({ servicio_id: req.body.servicio_id, canal: 'QR' });
      res.status(201).json({ turno: t, mensaje: 'ok' });
    });

    app.post(`${pub}/kiosco/:codigo/turno`, (req, res) => {
      if (sinConexion()) return sinConexionJson(res);
      const clave = req.get('idempotency-key');
      if (!clave) return res.status(400).json({ mensaje: 'Falta Idempotency-Key' });
      let t = this.kioscoClaves.get(clave);
      const nuevo = !t;
      if (!t) {
        t = this.emitirEnNube({ servicio_id: req.body.servicio_id, canal: 'KIOSCO', documento: req.body.documento ?? null });
        this.kioscoClaves.set(clave, t);
      }
      if (this.cortarKiosco) { // creó el tiquete y se perdió la respuesta
        this.cortarKiosco = false;
        req.socket.destroy();
        return;
      }
      res.status(nuevo ? 201 : 200).json({
        turno_id: t.id, codigo: t.codigo, servicio_nombre: 'Trámites', area_nombre: 'Atención', area_referencia: 'Piso 1', oficina_nombre: this.datos.oficina.nombre,
        delante: 0, espera_estimada_min: 0, mensaje: 'Es usted el siguiente', creado_en: t.creado_en,
      });
    });

    app.post(`${pub}/pantalla/:codigo/emision`, (req, res) => {
      this.emisiones.push({ directa: true, ...req.body });
      res.json({ ok: true });
    });

    app.get('/api/v1/turnos/soy-admin', (req, res) => {
      if ((req.get('authorization') || '') === 'Bearer admin-de-prueba') return res.json({ admin: true });
      res.status(401).json({ mensaje: 'Sin sesión' });
    });

    // ── Control de las pruebas ────────────────────────────────────────────
    app.get('/__sim/estado', (req, res) => res.json(this.estado()));
    app.post('/__sim/cortar', (req, res) => { res.json({ ok: true }); this.cortar(); });
    app.post('/__sim/restaurar', (req, res) => { this.restaurar(); res.json({ ok: true }); });
    app.post('/__sim/turno', (req, res) => res.status(201).json(this.emitirEnNube(req.body)));
    app.post('/__sim/turno/:id', (req, res) => res.json(this.moverEnNube(req.params.id, req.body)));
    app.post('/__sim/config', (req, res) => { this.cambiarConfig(); res.json({ firma_config: this.firmaConfig }); });
    app.post('/__sim/asignar', (req, res) => {
      this.asignaciones.push({ codigo_emparejamiento: req.body.codigo_emparejamiento, reproductor_id: req.body.reproductor_id ?? null, pantalla_id: IDS.pantalla, codigo_pantalla: CODIGO_PANTALLA, nombre_pantalla: 'Sala' });
      res.json({ ok: true });
    });
    app.post('/__sim/codigo', (req, res) => {
      const c = req.body.codigo || crypto.randomBytes(4).toString('hex').toUpperCase();
      this.codigos.add(c);
      res.status(201).json({ codigo: c });
    });
    app.post('/__sim/fallos', (req, res) => {
      for (const k of ['cortarTrasAplicar', 'cortarEnTipo', 'demoraOpMs', 'fallarOps5xx', 'revocado', 'cursorVencido', 'ignorarRange', 'cortarKiosco']) {
        if (k in req.body) this[k] = req.body[k];
      }
      res.json({ ok: true });
    });
    app.post('/__sim/comando', (req, res) => {
      this.comandosPendientes.push({ id: crypto.randomUUID(), tipo: req.body.comando || 'identificar', args: {}, pantalla_id: IDS.pantalla, codigo_publico: CODIGO_PANTALLA });
      res.json({ ok: true });
    });
    return app;
  }

  /** Internet caído: toda conexión nueva se corta y las abiertas se destruyen. */
  cortar() {
    this.cortado = true;
    for (const s of this.sse) { try { s.destroy(); } catch { /* ya cerrada */ } }
    for (const s of this.sockets) { if (!s.esControl) s.destroy(); }
  }

  restaurar() { this.cortado = false; }

  async iniciar() {
    this.servidor = http.createServer(this.crearApp());
    this.servidor.on('connection', (s) => {
      this.sockets.add(s);
      s.on('close', () => this.sockets.delete(s));
    });
    await new Promise((ok) => this.servidor.listen(this.puertoPedido, '127.0.0.1', ok));
    this.puerto = this.servidor.address().port;
    this.url = `http://127.0.0.1:${this.puerto}`;
    return this;
  }

  async detener() {
    for (const s of this.sockets) s.destroy();
    await new Promise((ok) => this.servidor.close(ok));
  }
}

if (require.main === module) {
  const sim = new SimuladorNube({ puerto: Number(process.argv[2]) || 8199 });
  sim.iniciar().then(() => {
    console.log(`Simulador de nube en ${sim.url}`);
    console.log(`Código de registro: ${CODIGO_REGISTRO} · pantalla: ${CODIGO_PANTALLA} · kiosco: ${CODIGO_KIOSCO}`);
    console.log(`Control: POST ${sim.url}/__sim/cortar | /__sim/restaurar | GET /__sim/estado`);
  });
}

module.exports = { SimuladorNube, IDS, CODIGO_REGISTRO, CODIGO_PANTALLA, CODIGO_KIOSCO, CODIGO_CARTEL };
