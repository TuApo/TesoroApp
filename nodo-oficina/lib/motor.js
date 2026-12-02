'use strict';
/**
 * Port de TurnoService, TurnoMapper y ReglasCierre (ms-turnos): la máquina de estados del turno.
 *
 *   EN_ESPERA ──llamar──▶ LLAMADO ──iniciar──▶ EN_ATENCION ──cerrar──▶ ATENDIDO
 *        │                   │                      │
 *        │                   └──ausente──▶ NO_SE_PRESENTO
 *        ├──cancelar──▶ CANCELADO
 *        └──transferir──▶ TRANSFERIDO (y nace otro turno en el servicio destino)
 *
 * Cada cambio se guarda junto con su operación en op_log, en la misma transacción. Publicar por SSE
 * va después del COMMIT: un televisor no debe cantar un turno que no quedó guardado.
 * Los mensajes de error son los de Java, tal cual: la UI los muestra.
 */
const crypto = require('node:crypto');
const {
  ErrorHttp, ahoraLocal, hoy, segundosEntre, limpiar, normalizar,
} = require('./util');

const CAMPOS_PII = ['documento', 'nombre', 'telefono', 'correo', 'observaciones'];
// §10: el roster va cifrado en reposo, como el secreto.
const CIFRADAS = new Set(['roster']);
const NOTA_MINIMA = 3;
const ABIERTOS = ['EN_ESPERA', 'LLAMADO', 'EN_ATENCION'];
const ETIQUETA_FORMULARIO = {
  NO_REGISTRADO: () => 'Sin registro en contratación',
  SIN_LLENAR: () => 'Formulario sin llenar',
  PARCIAL: (p) => (p == null || p <= 1 ? 'Llenó la primera parte' : `Formulario a medias (paso ${p})`),
  COMPLETO: () => 'Formulario completo',
  NO_APLICA: () => 'No aplica',
  DESCONOCIDO: () => 'Formulario sin verificar',
};

/** Idéntico a ReglasCierre.faltaParaFinalizar. */
function faltaParaFinalizar(resultado, clasificacion, nota, activas) {
  if (resultado !== 'ATENDIDO') return null;
  const sinClasificacion = clasificacion == null || String(clasificacion).trim() === '';
  const sinNota = nota == null || String(nota).trim().length < NOTA_MINIMA;
  if (sinClasificacion && sinNota) return 'Para finalizar hay que elegir una clasificación y dejar una nota de lo que se hizo';
  if (sinClasificacion) return 'Para finalizar hay que elegir una clasificación';
  if (sinNota) return 'Para finalizar hay que dejar una nota de lo que se hizo';
  if (!activas || !activas.has(String(clasificacion).trim().toUpperCase())) {
    return `La clasificación "${String(clasificacion).trim()}" no está en el catálogo`;
  }
  return null;
}

/** "CAMILO ANDRES HERRERA GOMEZ" → "CAMILO H." (TurnoMapper.recortarNombre) */
function recortarNombre(nombre) {
  if (nombre == null || String(nombre).trim() === '') return null;
  const p = String(nombre).trim().split(/\s+/);
  if (p.length === 1) return p[0];
  const apellido = p.length >= 3 ? p[2] : p[1];
  return `${p[0]} ${apellido[0]}.`;
}

const rangoPrioridad = (p) => (p === 'CITA' ? 0 : p === 'PREFERENCIAL' ? 1 : 2);

class Motor {
  /** @param oplog sync/oplog.js; numeroBase §4.2. */
  constructor({ db, hub, cifrador, oplog, numeroBase = 501, urlPublica = () => '' }) {
    this.db = db;
    this.hub = hub;
    this.cifrador = cifrador;
    this.oplog = oplog;
    this.numeroBase = numeroBase;
    this.urlPublica = urlPublica;
  }

  // ── Catálogo (espejo) ───────────────────────────────────────────────────

  async uno(entidad, id) {
    if (id == null) return null;
    const r = await this.db.get('SELECT datos FROM catalogo WHERE entidad=? AND id=?', [entidad, String(id)]);
    return r ? this.leerCat(entidad, r.datos) : null;
  }

  async lista(entidad) {
    const f = await this.db.all('SELECT datos FROM catalogo WHERE entidad=?', [entidad]);
    return f.map((r) => this.leerCat(entidad, r.datos));
  }

  leerCat(entidad, datos) {
    return JSON.parse(CIFRADAS.has(entidad) ? this.cifrador.descifrar(datos) : datos);
  }

  async porClave(entidad, clave) {
    const r = await this.db.get('SELECT datos FROM catalogo WHERE entidad=? AND clave=?', [entidad, String(clave)]);
    return r ? this.leerCat(entidad, r.datos) : null;
  }

  guardarCat(entidad, id, datos, clave = null) {
    return this.db.run(
      `INSERT INTO catalogo(entidad,id,clave,datos) VALUES(?,?,?,?)
       ON CONFLICT(entidad,id) DO UPDATE SET clave=excluded.clave, datos=excluded.datos`,
      [entidad, String(id), clave == null ? null : String(clave), CIFRADAS.has(entidad) ? this.cifrador.cifrar(JSON.stringify(datos)) : JSON.stringify(datos)],
    );
  }

  borrarCat(entidad, id) {
    return this.db.run('DELETE FROM catalogo WHERE entidad=? AND id=?', [entidad, String(id)]);
  }

  async oficina() {
    const o = (await this.lista('oficina'))[0];
    if (!o) throw new ErrorHttp(404, 'Oficina no encontrada');
    return o;
  }

  async exigirOficina(id) {
    const o = await this.oficina();
    if (id != null && String(id) !== String(o.id)) throw new ErrorHttp(404, 'Oficina no encontrada');
    return o;
  }

  async mapas() {
    const [servicios, areas, puntos] = await Promise.all([this.lista('servicio'), this.lista('area'), this.lista('punto')]);
    const idx = (l) => new Map(l.map((x) => [String(x.id), x]));
    return { servicios: idx(servicios), areas: idx(areas), puntos: idx(puntos), clasif: await this.nombresClasificacion() };
  }

  async nombresClasificacion() {
    const m = new Map();
    for (const c of await this.lista('clasificacion')) m.set(String(c.clave).toUpperCase(), c.nombre);
    return m;
  }

  // ── Turnos en disco ─────────────────────────────────────────────────────

  aFila(fila) {
    const t = JSON.parse(fila.datos);
    const pii = fila.pii ? JSON.parse(this.cifrador.descifrar(fila.pii)) : {};
    for (const c of CAMPOS_PII) t[c] = pii[c] ?? null;
    return t;
  }

  async turno(id) {
    const f = await this.db.get('SELECT datos,pii FROM turno WHERE id=?', [String(id)]);
    return f ? this.aFila(f) : null;
  }

  async guardarTurno(t, origen) {
    const pii = {};
    const datos = {};
    for (const [k, v] of Object.entries(t)) {
      if (CAMPOS_PII.includes(k)) pii[k] = v;
      else datos[k] = v;
    }
    await this.db.run(
      `INSERT INTO turno(id,oficina_id,servicio_id,fecha,estado,numero,creado_en,llamado_en,atendido_por,origen,datos,pii)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET estado=excluded.estado, servicio_id=excluded.servicio_id, llamado_en=excluded.llamado_en,
         atendido_por=excluded.atendido_por, datos=excluded.datos, pii=excluded.pii, creado_en=excluded.creado_en,
         origen=COALESCE(?, turno.origen)`,
      [t.id, t.oficina_id, t.servicio_id, t.fecha, t.estado, t.numero ?? null, t.creado_en ?? null, t.llamado_en ?? null,
        t.atendido_por ?? null, origen || 'NUBE', JSON.stringify(datos), this.cifrador.cifrar(JSON.stringify(pii)), origen || null],
    );
  }

  async turnosDe(oficinaId, fecha, estados) {
    const marcas = estados ? ` AND estado IN (${estados.map(() => '?').join(',')})` : '';
    const f = await this.db.all(`SELECT datos,pii FROM turno WHERE oficina_id=? AND fecha=?${marcas}`,
      [String(oficinaId), fecha, ...(estados || [])]);
    return f.map((x) => this.aFila(x));
  }

  /** colaDeEspera: CITA, PREFERENCIAL, NORMAL; prioridad del servicio; llegada (§4.2: por creado_en, no por número). */
  ordenarCola(lista, m) {
    const prio = (t) => m.servicios.get(String(t.servicio_id))?.prioridad ?? 5;
    return lista.sort((a, b) => rangoPrioridad(a.prioridad) - rangoPrioridad(b.prioridad)
      || prio(a) - prio(b)
      || String(a.creado_en).localeCompare(String(b.creado_en))
      || (a.numero ?? 0) - (b.numero ?? 0));
  }

  async colaDeEspera(oficinaId, fecha, m) {
    return this.ordenarCola(await this.turnosDe(oficinaId, fecha, ['EN_ESPERA']), m);
  }

  async enCurso(oficinaId, fecha) {
    const l = await this.turnosDe(oficinaId, fecha, ['LLAMADO', 'EN_ATENCION']);
    return l.sort((a, b) => String(b.llamado_en).localeCompare(String(a.llamado_en)));
  }

  async abiertosDeUsuario(usuarioId) {
    const f = await this.db.all(
      "SELECT datos,pii FROM turno WHERE atendido_por=? AND estado IN ('LLAMADO','EN_ATENCION') ORDER BY llamado_en DESC",
      [String(usuarioId)],
    );
    return f.map((x) => this.aFila(x));
  }

  // ── DTOs (TurnoMapper) ──────────────────────────────────────────────────

  aDto(t, m, delante = null, esperaEstimadaMin = null) {
    const s = m.servicios.get(String(t.servicio_id));
    const areaId = t.area_id ?? s?.area_id ?? null;
    const a = areaId == null ? null : m.areas.get(String(areaId));
    const asignado = t.asignado_punto_id == null ? null : m.puntos.get(String(t.asignado_punto_id));
    const ef = t.formulario_estado ?? null;
    const etiqueta = ETIQUETA_FORMULARIO[ef];
    const clasif = t.clasificacion ?? null;
    const listo = ef === 'COMPLETO' || ef === 'NO_APLICA';
    return {
      id: t.id, oficina_id: t.oficina_id, servicio_id: t.servicio_id,
      servicio_nombre: s?.nombre ?? t.servicio_nombre ?? null, servicio_color: s?.color ?? t.servicio_color ?? null,
      fecha: t.fecha, numero: t.numero, codigo: t.codigo, estado: t.estado, prioridad: t.prioridad, canal: t.canal,
      documento: t.documento ?? null, nombre: t.nombre ?? null, telefono: t.telefono ?? null, correo: t.correo ?? null,
      empresa_usuaria_ref: t.empresa_usuaria_ref ?? null, empresa_usuaria_nombre: t.empresa_usuaria_nombre ?? null,
      punto_id: t.punto_id ?? null, punto_nombre: t.punto_nombre ?? null, punto_tipo: t.punto_tipo ?? null,
      asignado_punto_id: t.asignado_punto_id ?? null, asignado_punto_nombre: asignado?.nombre ?? null,
      asignado_usuario_ref: t.asignado_usuario_ref ?? null, asignado_usuario_nombre: t.asignado_usuario_nombre ?? null,
      persona_ref: t.persona_ref ?? null, persona_origen: t.persona_origen ?? null,
      atendido_por: t.atendido_por ?? null, atendido_por_nombre: t.atendido_por_nombre ?? null,
      area_id: a?.id ?? null, area_nombre: a?.nombre ?? null, area_referencia: a?.referencia ?? null,
      creado_en: t.creado_en ?? null, llamado_en: t.llamado_en ?? null, iniciado_en: t.iniciado_en ?? null, finalizado_en: t.finalizado_en ?? null,
      espera_seg: t.espera_seg ?? null, atencion_seg: t.atencion_seg ?? null, llamadas: t.llamadas ?? 0,
      motivo: t.motivo ?? null, observaciones: t.observaciones ?? null,
      clasificacion: clasif, clasificacion_nombre: clasif == null ? null : (m.clasif.get(String(clasif).toUpperCase()) ?? clasif),
      devuelto_en: t.devuelto_en ?? null, devuelto_motivo: t.devuelto_motivo ?? null, devoluciones: t.devoluciones ?? 0,
      agendado_para: t.agendado_para ?? null, confirmado_en: t.confirmado_en ?? null,
      formulario_estado: etiqueta ? ef : null, formulario_paso: t.formulario_paso ?? null,
      formulario_etiqueta: etiqueta ? etiqueta(t.formulario_paso) : null,
      formulario_url: !etiqueta || listo || ef === 'DESCONOCIDO' ? null : (t.formulario_url ?? null),
      formulario_listo: etiqueta ? listo : null,
      escalado_en: t.escalado_en ?? null, escalado_motivo: t.escalado_motivo ?? null,
      remoto: t.remoto ?? false, atendido_desde_oficina_id: t.atendido_desde_oficina_id ?? null,
      atendido_desde_oficina_nombre: t.atendido_desde_oficina_nombre ?? null, video_estado: t.video_estado ?? null,
      delante, espera_estimada_min: esperaEstimadaMin,
    };
  }

  /** aDtoPublico: lo que puede salir en un televisor. */
  aDtoPublico(t, m) {
    const b = this.aDto(t, m);
    return {
      ...b,
      documento: null, nombre: recortarNombre(b.nombre), telefono: null, correo: null,
      asignado_usuario_ref: null, asignado_usuario_nombre: null,
      persona_ref: null, persona_origen: null, atendido_por: null,
      motivo: null, observaciones: null, clasificacion: null, clasificacion_nombre: null,
      devuelto_en: null, devuelto_motivo: null,
      formulario_estado: null, formulario_paso: null, formulario_etiqueta: null, formulario_url: null, formulario_listo: null,
      escalado_en: null, escalado_motivo: null, atendido_desde_oficina_id: null, delante: null, espera_estimada_min: null,
    };
  }

  async publicar(t, evento) {
    const m = await this.mapas();
    const dto = this.aDto(t, m);
    this.hub.aOficina(t.oficina_id, evento, this.aDtoPublico(t, m));
    if (t.atendido_por != null) this.hub.aUsuario(t.atendido_por, evento, dto);
    if (t.asignado_usuario_ref != null && t.asignado_usuario_ref !== t.atendido_por) {
      this.hub.aUsuario(t.asignado_usuario_ref, evento, dto);
    }
    return dto;
  }

  async registrar(t, tipo, de, a, ctx, puntoId, detalle, cuando) {
    await this.db.run(
      'INSERT INTO turno_evento(turno_id,tipo,de_estado,a_estado,usuario_ref,usuario_nombre,punto_id,detalle,creado_en) VALUES(?,?,?,?,?,?,?,?,?)',
      [t.id, tipo, de, a, ctx?.usuario_id ?? null, ctx?.usuario_nombre ?? null, puntoId ?? null, detalle ?? null, cuando],
    );
  }

  // ── Emisión ─────────────────────────────────────────────────────────────

  /** §4.2: desde 501, nunca baja, y salta lo que el espejo ya trae por si la nube llegó tan alto. */
  async siguienteNumero(servicioId, fecha) {
    const c = await this.db.get('SELECT ultimo FROM contador_nodo WHERE servicio_id=? AND fecha=?', [servicioId, fecha]);
    const espejo = await this.db.get('SELECT MAX(numero) n FROM turno WHERE servicio_id=? AND fecha=?', [servicioId, fecha]);
    const n = Math.max(this.numeroBase, (c?.ultimo ?? this.numeroBase - 1) + 1, (espejo?.n ?? 0) + 1);
    await this.db.run(
      `INSERT INTO contador_nodo(servicio_id,fecha,ultimo) VALUES(?,?,?)
       ON CONFLICT(servicio_id,fecha) DO UPDATE SET ultimo=excluded.ultimo`, [servicioId, fecha, n],
    );
    return n;
  }

  /**
   * `entrada` = TomarTurnoIn en snake_case. Devuelve TiqueteOut. `publico` recorta la persona (kiosco, §7).
   * Con `idempotencyKey`, la clave y el turno se guardan juntos: un doble toque devuelve el mismo tiquete.
   */
  async tomarTurno(oficinaId, entrada, ctx = {}, { publico = false, idempotencyKey = null, claveNube = null } = {}) {
    const dia = hoy();
    const creado = await this.db.transaccion(async () => {
      if (idempotencyKey) {
        const previo = await this.db.get('SELECT respuesta FROM idempotencia WHERE clave=?', [idempotencyKey]);
        if (previo) return { repetido: previo.respuesta };
      }
      const of = await this.exigirOficina(oficinaId);
      const srv = await this.uno('servicio', entrada.servicio_id);
      if (!srv) throw new ErrorHttp(404, 'Servicio no encontrado');
      if (String(srv.oficina_id) !== String(of.id)) throw new ErrorHttp(400, 'El servicio no es de esta oficina');
      if (srv.activo === false) throw new ErrorHttp(409, 'El servicio no esta disponible');
      if (srv.requiere_documento === true && limpiar(entrada.documento) == null) {
        throw new ErrorHttp(400, `El servicio '${srv.nombre}' requiere documento de identidad`);
      }
      if (srv.cupo_diario > 0) {
        const r = await this.db.get('SELECT COUNT(*) n FROM turno WHERE oficina_id=? AND servicio_id=? AND fecha=?', [of.id, srv.id, dia]);
        if (r.n >= srv.cupo_diario) throw new ErrorHttp(409, `Se agotaron los turnos de hoy para ${srv.nombre}`);
      }
      const numero = await this.siguienteNumero(srv.id, dia);
      const ahora = ahoraLocal();
      const t = {
        id: crypto.randomUUID(), oficina_id: of.id, servicio_id: srv.id, fecha: dia, numero,
        codigo: `${String(srv.prefijo).toUpperCase()}-${String(numero).padStart(3, '0')}`,
        estado: 'EN_ESPERA',
        prioridad: normalizar(entrada.prioridad, 'NORMAL', ['NORMAL', 'PREFERENCIAL', 'CITA']),
        canal: normalizar(entrada.canal, 'KIOSCO', ['KIOSCO', 'QR', 'WEB', 'RECEPCION', 'AGENDADO']),
        documento: limpiar(entrada.documento), nombre: limpiar(entrada.nombre),
        telefono: limpiar(entrada.telefono), correo: limpiar(entrada.correo),
        empresa_usuaria_ref: entrada.empresa_usuaria_ref ?? null, empresa_usuaria_nombre: limpiar(entrada.empresa_usuaria_nombre),
        observaciones: limpiar(entrada.observaciones),
        persona_ref: limpiar(entrada.persona_ref), persona_origen: limpiar(entrada.persona_origen),
        area_id: entrada.area_id ?? srv.area_id ?? null,
        // §4.5: sin contratación no hay verificación, y nunca bloquea.
        formulario_estado: srv.verificar_formulario === true ? 'DESCONOCIDO' : 'NO_APLICA',
        creado_en: ahora, llamadas: 0, devoluciones: 0, remoto: false, origen_nodo: 1,
      };
      if (entrada.asignado_punto_id != null) await this.aplicarReserva(t, entrada.asignado_punto_id);
      await this.escalar(t, srv, of, await this.hayQuienAtienda(t), ahora);
      await this.registrar(t, 'CREADO', null, 'EN_ESPERA', null, null, `Canal ${t.canal}`, ahora);
      await this.guardarTurno(t, 'NODO');
      await this.oplog.agregar('turno.crear', t.id, {
        turno_id: t.id, servicio_id: t.servicio_id, numero: t.numero, codigo: t.codigo, fecha: t.fecha, prioridad: t.prioridad,
        canal: t.canal, documento: t.documento, nombre: t.nombre, telefono: t.telefono, correo: t.correo, area_id: t.area_id,
        asignado_punto_id: t.asignado_punto_id ?? null, observaciones: t.observaciones, escalado_motivo: t.escalado_motivo ?? null, idempotency_key: claveNube,
      }, ctx, []);
      if (idempotencyKey) {
        await this.db.run('INSERT INTO idempotencia(clave,respuesta,creado) VALUES(?,?,?)', [idempotencyKey, t.id, Date.now()]);
      }
      return { t };
    });

    if (creado.repetido) return { ...(await this.armarTiquete(await this.turno(creado.repetido), publico)), repetido: true };
    await this.anunciarEnCola(creado.t, await this.mapas());
    return this.armarTiquete(creado.t, publico);
  }

  mensajeDelante(delante) {
    return delante === 0 ? 'Es usted el siguiente' : `Hay ${delante}${delante === 1 ? ' turno' : ' turnos'} antes que el suyo`;
  }

  async armarTiquete(t, publico) {
    const of = await this.oficina();
    const m = await this.mapas();
    const srv = m.servicios.get(String(t.servicio_id));
    const cola = await this.colaDeEspera(of.id, t.fecha, m);
    const pos = cola.findIndex((x) => x.id === t.id);
    const delante = pos < 0 ? cola.length : pos;
    const area = t.area_id == null ? null : m.areas.get(String(t.area_id));
    let mensaje = this.mensajeDelante(delante);
    if (t.escalado_en) mensaje = `${mensaje}. ${t.escalado_motivo}`;
    const estimada = await this.estimarEspera(of.id, srv, delante);
    const dto = publico ? { ...this.aDtoPublico(t, m), delante, espera_estimada_min: estimada } : this.aDto(t, m, delante, estimada);
    return {
      turno: dto, oficina_nombre: of.nombre, oficina_codigo: of.codigo ?? null, servicio_nombre: srv?.nombre ?? null,
      area_nombre: area?.nombre ?? null, area_referencia: area?.referencia ?? null, mensaje,
      url_seguimiento: `${this.urlPublica()}/t/seguimiento/${t.id}`,
      escalado_a: t.escalado_en ? (t.asignado_usuario_nombre ?? null) : null,
      escalado_motivo: t.escalado_motivo ?? null,
    };
  }

  async hayQuienAtienda(t) {
    if (t.area_id != null) {
      const j = (await this.lista('jornada')).filter((x) => (x.estado ?? 'ACTIVA') === 'ACTIVA'
        && String(x.oficina_id) === String(t.oficina_id) && String(x.area_id) === String(t.area_id));
      if (j.length) return true;
    }
    for (const p of await this.lista('punto')) {
      if (p.usuario_ref == null) continue;
      const srv = p.servicios || [];
      if (!srv.length || srv.map(String).includes(String(t.servicio_id))) return true;
    }
    return false;
  }

  async escalar(t, srv, of, hayAtencion, ahora) {
    if (t.escalado_en || t.asignado_usuario_ref || t.asignado_punto_id || hayAtencion) return;
    const area = t.area_id == null ? null : await this.uno('area', t.area_id);
    const donde = area?.nombre ?? srv?.nombre ?? 'la oficina';
    t.escalado_en = ahora;
    if (of.jefe_usuario_ref != null) {
      const jefe = of.jefe_usuario_nombre ?? 'el jefe de la oficina';
      t.asignado_usuario_ref = of.jefe_usuario_ref;
      t.asignado_usuario_nombre = of.jefe_usuario_nombre ?? null;
      t.escalado_motivo = `Nadie disponible en ${donde}: quedó a cargo de ${jefe}`;
      await this.registrar(t, 'ESCALADO', t.estado, t.estado, null, null, `Sin nadie disponible en ${donde}; a cargo de ${jefe}`, ahora);
    } else {
      t.escalado_motivo = `Nadie disponible en ${donde} y la oficina no tiene jefe configurado`;
      await this.registrar(t, 'ESCALADO', t.estado, t.estado, null, null, `Sin nadie disponible en ${donde}; la oficina no tiene jefe`, ahora);
    }
  }

  /** Avisa a la sala, a la reserva y a quien está en turno en el área (anunciarEnCola). */
  async anunciarEnCola(t, m) {
    const dto = this.aDto(t, m);
    if (t.escalado_en && t.asignado_usuario_ref) this.hub.aUsuario(t.asignado_usuario_ref, 'turno-escalado', dto);
    this.hub.aOficina(t.oficina_id, 'turno-creado', this.aDtoPublico(t, m));
    const avisados = new Set();
    if (t.asignado_usuario_ref) {
      this.hub.aUsuario(t.asignado_usuario_ref, 'turno-creado', dto);
      avisados.add(String(t.asignado_usuario_ref));
    }
    if (t.area_id) {
      for (const j of await this.lista('jornada')) {
        if ((j.estado ?? 'ACTIVA') !== 'ACTIVA' || String(j.area_id) !== String(t.area_id)) continue;
        if (!avisados.has(String(j.usuario_ref))) {
          avisados.add(String(j.usuario_ref));
          this.hub.aUsuario(j.usuario_ref, 'turno-area', dto);
        }
      }
    }
    return dto;
  }

  async aplicarReserva(t, puntoId) {
    const p = await this.uno('punto', puntoId);
    if (!p) throw new ErrorHttp(404, 'Punto de atencion no encontrado');
    if (String(p.oficina_id) !== String(t.oficina_id)) throw new ErrorHttp(400, 'El puesto es de otra oficina');
    t.asignado_punto_id = p.id;
    t.asignado_usuario_ref = p.usuario_ref ?? null;
    t.asignado_usuario_nombre = p.usuario_nombre ?? null;
  }

  async estimarEspera(oficinaId, srv, delante) {
    const abiertos = Math.max(1, (await this.lista('punto')).filter((p) => p.usuario_ref != null).length);
    return Math.ceil((delante * (srv.tiempo_estimado_min ?? 10)) / abiertos);
  }

  // ── Acciones del asesor ─────────────────────────────────────────────────

  /** Punto con la cola que le toca (colaParaPuesto): primero su reserva, lo de otros no aparece. */
  async siguienteDeLaCola(punto, m) {
    const usuario = punto.usuario_ref == null ? null : String(punto.usuario_ref);
    const permitidos = (punto.servicios || []).map(String);
    const propio = (t) => String(t.asignado_punto_id) === String(punto.id) || (usuario != null && String(t.asignado_usuario_ref) === usuario);
    const lista = (await this.colaDeEspera(punto.oficina_id, hoy(), m))
      .filter((t) => (t.asignado_punto_id == null && t.asignado_usuario_ref == null) || propio(t))
      .filter((t) => !permitidos.length || permitidos.includes(String(t.servicio_id)));
    // sort es estable: conserva el orden de la cola dentro de cada grupo.
    lista.sort((a, b) => (propio(a) ? 0 : 1) - (propio(b) ? 0 : 1));
    return lista[0] ?? null;
  }

  async miTurno(turnoId, usuarioId) {
    const t = await this.turno(turnoId);
    if (!t) throw new ErrorHttp(404, 'Turno no encontrado');
    if (t.atendido_por != null && String(t.atendido_por) !== String(usuarioId)) {
      throw new ErrorHttp(403, `El turno lo esta atendiendo ${t.atendido_por_nombre ?? 'otra persona'}`);
    }
    return t;
  }

  async llamar(ctx, entrada) {
    const t = await this.db.transaccion(async () => {
      if (entrada?.punto_id == null) throw new ErrorHttp(400, 'punto_id es obligatorio');
      const punto = await this.uno('punto', entrada.punto_id);
      if (!punto) throw new ErrorHttp(404, 'Punto de atencion no encontrado');
      if (punto.usuario_ref != null && String(punto.usuario_ref) !== String(ctx.usuario_id)) {
        throw new ErrorHttp(409, `El puesto lo tiene abierto ${punto.usuario_nombre ?? 'otra persona'}`);
      }
      const abiertos = await this.abiertosDeUsuario(ctx.usuario_id);
      if (abiertos.length && (entrada.turno_id == null || abiertos[0].id !== entrada.turno_id)) {
        throw new ErrorHttp(409, `Ya tiene el turno ${abiertos[0].codigo} sin cerrar`);
      }
      const m = await this.mapas();
      let x;
      if (entrada.turno_id != null) {
        x = await this.turno(entrada.turno_id);
        if (!x) throw new ErrorHttp(404, 'Turno no encontrado');
      } else {
        x = await this.siguienteDeLaCola(punto, m);
        if (!x) throw new ErrorHttp(404, 'No hay turnos en espera');
      }
      if (x.estado !== 'EN_ESPERA' && x.estado !== 'LLAMADO') {
        throw new ErrorHttp(409, `El turno ${x.codigo} ya esta ${x.estado}`);
      }
      const rellamado = x.estado === 'LLAMADO';
      const de = x.estado;
      const ahora = ahoraLocal();
      Object.assign(x, {
        estado: 'LLAMADO', llamado_en: ahora, llamadas: (x.llamadas ?? 0) + 1,
        punto_id: punto.id, punto_nombre: punto.nombre, punto_tipo: punto.tipo ?? null,
        atendido_por: ctx.usuario_id, atendido_por_nombre: ctx.usuario_nombre,
      });
      await this.guardarTurno(x);
      await this.registrar(x, rellamado ? 'RELLAMADO' : 'LLAMADO', de, 'LLAMADO', ctx, punto.id, `Llamada ${x.llamadas}`, ahora);
      await this.oplog.agregar('turno.llamar', x.id, { turno_id: x.id, punto_id: punto.id, punto_nombre: punto.nombre, punto_tipo: punto.tipo ?? null }, ctx);
      return x;
    });
    return this.publicar(t, 'turno-llamado');
  }

  async iniciar(ctx, turnoId) {
    const t = await this.db.transaccion(async () => {
      const x = await this.miTurno(turnoId, ctx.usuario_id);
      if (x.estado !== 'LLAMADO') throw new ErrorHttp(409, 'El turno no esta llamado');
      const ahora = ahoraLocal();
      x.estado = 'EN_ATENCION';
      x.iniciado_en = ahora;
      x.espera_seg = segundosEntre(x.creado_en, ahora);
      await this.guardarTurno(x);
      await this.registrar(x, 'INICIADO', 'LLAMADO', 'EN_ATENCION', ctx, x.punto_id, null, ahora);
      await this.oplog.agregar('turno.iniciar', x.id, { turno_id: x.id }, ctx);
      return x;
    });
    return this.publicar(t, 'turno-iniciado');
  }

  async cerrar(ctx, entrada) {
    const t = await this.db.transaccion(async () => {
      const x = await this.miTurno(entrada?.turno_id, ctx.usuario_id);
      if (!ABIERTOS.includes(x.estado)) throw new ErrorHttp(409, 'El turno ya esta cerrado');
      const resultado = normalizar(entrada.resultado, null, ['ATENDIDO', 'NO_SE_PRESENTO', 'CANCELADO']);
      if (resultado == null) throw new ErrorHttp(400, 'Resultado no valido');
      const clasificacion = limpiar(entrada.clasificacion) == null ? null : entrada.clasificacion.trim().toUpperCase();
      // §4.4: en ISLA se exige igual; el catálogo está en el nodo.
      const activas = new Set((await this.lista('clasificacion')).filter((c) => c.activo !== false).map((c) => String(c.clave).toUpperCase()));
      const falta = faltaParaFinalizar(resultado, clasificacion, entrada.observaciones, activas);
      if (falta) throw new ErrorHttp(400, falta);
      const ahora = ahoraLocal();
      const de = x.estado;
      x.estado = resultado;
      x.finalizado_en = ahora;
      if (x.iniciado_en) x.atencion_seg = segundosEntre(x.iniciado_en, ahora);
      else x.espera_seg = segundosEntre(x.creado_en, ahora);
      x.motivo = limpiar(entrada.motivo);
      if (entrada.observaciones != null) x.observaciones = limpiar(entrada.observaciones);
      x.clasificacion = resultado === 'ATENDIDO' ? clasificacion : null;
      await this.guardarTurno(x);
      await this.registrar(x, resultado === 'ATENDIDO' ? 'FINALIZADO' : resultado, de, resultado, ctx, x.punto_id, x.motivo, ahora);
      const tipo = { ATENDIDO: 'turno.cerrar', NO_SE_PRESENTO: 'turno.no_presento', CANCELADO: 'turno.cancelar' }[resultado];
      const carga = resultado === 'ATENDIDO'
        ? { turno_id: x.id, clasificacion: x.clasificacion, observaciones: x.observaciones ?? null, motivo: x.motivo }
        : { turno_id: x.id, motivo: x.motivo };
      await this.oplog.agregar(tipo, x.id, carga, ctx);
      return x;
    });
    return this.publicar(t, 'turno-cerrado');
  }

  /** Nace otro turno en el servicio destino: el código impreso ya está en la mano de la persona. */
  async transferir(ctx, entrada) {
    const r = await this.db.transaccion(async () => {
      const origen = await this.miTurno(entrada?.turno_id, ctx.usuario_id);
      if (!ABIERTOS.includes(origen.estado)) throw new ErrorHttp(409, 'El turno ya esta cerrado');
      const destino = await this.uno('servicio', entrada.servicio_destino_id);
      if (!destino) throw new ErrorHttp(404, 'Servicio destino no encontrado');
      if (String(destino.oficina_id) !== String(origen.oficina_id)) throw new ErrorHttp(400, 'El servicio destino es de otra oficina');
      const numero = await this.siguienteNumero(destino.id, origen.fecha);
      const ahora = ahoraLocal();
      const nuevo = {
        id: crypto.randomUUID(), oficina_id: origen.oficina_id, servicio_id: destino.id, fecha: origen.fecha, numero,
        codigo: `${String(destino.prefijo).toUpperCase()}-${String(numero).padStart(3, '0')}`,
        estado: 'EN_ESPERA', prioridad: entrada.mantener_prioridad === true ? 'PREFERENCIAL' : origen.prioridad, canal: 'RECEPCION',
        documento: origen.documento, nombre: origen.nombre, telefono: origen.telefono, correo: origen.correo,
        empresa_usuaria_ref: origen.empresa_usuaria_ref ?? null, empresa_usuaria_nombre: origen.empresa_usuaria_nombre ?? null,
        motivo: `Transferido desde ${origen.codigo}`, area_id: destino.area_id ?? null,
        persona_ref: origen.persona_ref ?? null, persona_origen: origen.persona_origen ?? null,
        formulario_estado: origen.formulario_estado ?? null, formulario_paso: origen.formulario_paso ?? null,
        creado_en: ahora, llamadas: 0, devoluciones: 0, remoto: false, origen_nodo: 1,
      };
      const de = origen.estado;
      origen.estado = 'TRANSFERIDO';
      origen.finalizado_en = ahora;
      origen.transferido_a = nuevo.id;
      origen.motivo = limpiar(entrada.motivo);
      if (origen.iniciado_en) origen.atencion_seg = segundosEntre(origen.iniciado_en, ahora);
      await this.registrar(origen, 'TRANSFERIDO', de, 'TRANSFERIDO', ctx, origen.punto_id, `A ${destino.nombre} (${nuevo.codigo})`, ahora);
      await this.registrar(nuevo, 'CREADO', null, 'EN_ESPERA', ctx, null, `Transferido desde ${origen.codigo}`, ahora);
      const opId = await this.oplog.agregar('turno.transferir', origen.id, {
        turno_id: origen.id, servicio_destino_id: destino.id, nuevo_turno_id: nuevo.id, nuevo_numero: nuevo.numero,
        nuevo_codigo: nuevo.codigo, motivo: origen.motivo, mantener_prioridad: entrada.mantener_prioridad === true,
      }, ctx);
      // Lo que se le haga al turno nuevo depende de que la transferencia haya subido.
      nuevo.op_origen = opId;
      await this.guardarTurno(origen);
      await this.guardarTurno(nuevo, 'NODO');
      return { origen, nuevo };
    });
    await this.publicar(r.origen, 'turno-cerrado');
    return this.anunciarEnCola(r.nuevo, await this.mapas());
  }

  /** devolverALaCola: vuelve PREFERENCIAL; ya esperó una vez. */
  async devolver(x, ctx, tipoEvento, motivo) {
    const de = x.estado;
    const ahora = ahoraLocal();
    Object.assign(x, {
      estado: 'EN_ESPERA', punto_id: null, punto_nombre: null, punto_tipo: null, atendido_por: null, atendido_por_nombre: null,
      llamado_en: null, iniciado_en: null, remoto: false, atendido_desde_oficina_id: null, atendido_desde_oficina_nombre: null,
      video_estado: null, prioridad: 'PREFERENCIAL', motivo: limpiar(motivo), devuelto_en: ahora, devuelto_motivo: limpiar(motivo),
      devoluciones: (x.devoluciones ?? 0) + 1,
    });
    await this.guardarTurno(x);
    await this.registrar(x, tipoEvento, de, 'EN_ESPERA', ctx, null, limpiar(motivo), ahora);
    await this.oplog.agregar('turno.aplazar', x.id, { turno_id: x.id, motivo: limpiar(motivo) }, ctx);
    return x;
  }

  async aplazar(ctx, turnoId, motivo) {
    const t = await this.db.transaccion(async () => {
      const x = await this.miTurno(turnoId, ctx.usuario_id);
      if (!ABIERTOS.includes(x.estado)) throw new ErrorHttp(409, 'El turno ya esta cerrado');
      return this.devolver(x, ctx, 'APLAZADO', motivo);
    });
    return this.publicar(t, 'turno-aplazado');
  }

  async cancelarEnEspera(ctx, turnoId, motivo) {
    const t = await this.db.transaccion(async () => {
      const x = await this.turno(turnoId);
      if (!x) throw new ErrorHttp(404, 'Turno no encontrado');
      if (x.estado !== 'EN_ESPERA') throw new ErrorHttp(409, 'El turno ya no esta en espera');
      const ahora = ahoraLocal();
      x.estado = 'CANCELADO';
      x.finalizado_en = ahora;
      if (x.creado_en) x.espera_seg = segundosEntre(x.creado_en, ahora);
      x.motivo = limpiar(motivo);
      await this.guardarTurno(x);
      await this.registrar(x, 'CANCELADO', 'EN_ESPERA', 'CANCELADO', ctx, null, x.motivo, ahora);
      await this.oplog.agregar('turno.cancelar', x.id, { turno_id: x.id, motivo: x.motivo }, ctx);
      return x;
    });
    return this.publicar(t, 'turno-cerrado');
  }

  async asignar(ctx, turnoId, puntoId) {
    const t = await this.db.transaccion(async () => {
      const x = await this.turno(turnoId);
      if (!x) throw new ErrorHttp(404, 'Turno no encontrado');
      if (x.estado !== 'EN_ESPERA') throw new ErrorHttp(409, 'Solo se asigna un turno que sigue en espera');
      if (puntoId == null) Object.assign(x, { asignado_punto_id: null, asignado_usuario_ref: null, asignado_usuario_nombre: null });
      else await this.aplicarReserva(x, puntoId);
      await this.guardarTurno(x);
      await this.oplog.agregar('turno.asignar', x.id, { turno_id: x.id, punto_id: puntoId ?? null }, ctx);
      return x;
    });
    return this.publicar(t, 'turno-asignado');
  }

  // ── Puesto y jornada ────────────────────────────────────────────────────

  async jornadaActiva(usuarioId) {
    const l = (await this.lista('jornada')).filter((j) => String(j.usuario_ref) === String(usuarioId) && (j.estado ?? 'ACTIVA') === 'ACTIVA');
    return l.sort((a, b) => String(b.inicio).localeCompare(String(a.inicio)))[0] ?? null;
  }

  async puntoDeUsuario(usuarioId) {
    return (await this.lista('punto')).find((p) => String(p.usuario_ref) === String(usuarioId)) ?? null;
  }

  async abrirPuesto(ctx, entrada) {
    const punto = await this.db.transaccion(async () => {
      const p = await this.uno('punto', entrada?.punto_id);
      if (!p) throw new ErrorHttp(404, 'Punto no encontrado');
      if (p.activo === false) throw new ErrorHttp(409, 'El punto esta inactivo');
      if (p.usuario_ref != null && String(p.usuario_ref) !== String(ctx.usuario_id)) {
        throw new ErrorHttp(409, `El puesto lo tiene abierto ${p.usuario_nombre ?? 'otra persona'}`);
      }
      const anterior = await this.puntoDeUsuario(ctx.usuario_id);
      if (anterior && anterior.id !== p.id) {
        Object.assign(anterior, { usuario_ref: null, usuario_nombre: null, ocupado_desde: null });
        await this.guardarCat('punto', anterior.id, anterior);
      }
      const ahora = ahoraLocal();
      Object.assign(p, { usuario_ref: ctx.usuario_id, usuario_nombre: ctx.usuario_nombre, ocupado_desde: ahora });
      if (Array.isArray(entrada.servicios)) p.servicios = entrada.servicios;
      await this.guardarCat('punto', p.id, p);
      let j = await this.jornadaActiva(ctx.usuario_id);
      if (!j) {
        j = {
          id: crypto.randomUUID(), oficina_id: p.oficina_id, usuario_ref: ctx.usuario_id, usuario_nombre: ctx.usuario_nombre,
          origen: 'MANUAL', inicio: ahora, estado: 'ACTIVA', area_id: null, fin_programado: null,
        };
      }
      j.punto_id = p.id;
      if (p.area_id != null) j.area_id = p.area_id;
      await this.guardarCat('jornada', j.id, j, j.usuario_ref);
      await this.oplog.agregar('puesto.abrir', `puesto:${p.id}:${hoy()}`, { punto_id: p.id, servicios: entrada.servicios ?? null }, ctx);
      return p;
    });
    this.hub.aOficina(punto.oficina_id, 'puesto-abierto', { punto_id: punto.id, punto: punto.nombre, usuario: ctx.usuario_nombre });
    return this.estadoAtencion(ctx.usuario_id);
  }

  async cerrarPuesto(ctx) {
    const r = await this.db.transaccion(async () => {
      const devueltos = [];
      for (const t of await this.abiertosDeUsuario(ctx.usuario_id)) {
        devueltos.push(await this.devolver(t, ctx, 'DEVUELTO', 'Su asesor terminó el turno: vuelve a la cola con prioridad'));
      }
      const p = await this.puntoDeUsuario(ctx.usuario_id);
      if (p) {
        Object.assign(p, { usuario_ref: null, usuario_nombre: null, ocupado_desde: null });
        await this.guardarCat('punto', p.id, p);
        const j = await this.jornadaActiva(ctx.usuario_id);
        if (j && String(j.punto_id) === String(p.id)) {
          j.punto_id = null;
          await this.guardarCat('jornada', j.id, j, j.usuario_ref);
        }
        await this.oplog.agregar('puesto.cerrar', `puesto:${p.id}:${hoy()}`, { punto_id: p.id }, ctx);
      }
      return { devueltos, p };
    });
    for (const t of r.devueltos) await this.publicar(t, 'turno-devuelto');
    if (r.p) this.hub.aOficina(r.p.oficina_id, 'puesto-cerrado', { punto_id: r.p.id, punto: r.p.nombre });
  }

  async iniciarJornada(ctx, entrada) {
    const of = await this.exigirOficina(entrada?.oficina_id);
    const j = await this.db.transaccion(async () => {
      let areaId = entrada.area_id ?? null;
      let punto = null;
      if (entrada.punto_id != null) {
        punto = await this.uno('punto', entrada.punto_id);
        if (!punto) throw new ErrorHttp(404, 'Puesto no encontrado');
        if (String(punto.oficina_id) !== String(of.id)) throw new ErrorHttp(400, 'El puesto es de otra oficina');
        if (areaId == null) areaId = punto.area_id ?? null;
      }
      if (areaId != null) {
        const a = await this.uno('area', areaId);
        if (!a) throw new ErrorHttp(404, 'Area no encontrada');
        if (String(a.oficina_id) !== String(of.id)) throw new ErrorHttp(400, 'El area es de otra oficina');
        // La foto no trae los roles del área ni los del usuario: aquí no se puede aplicar esa regla (§9.2).
      }
      const previa = await this.jornadaActiva(ctx.usuario_id);
      const ahora = ahoraLocal();
      if (previa) {
        Object.assign(previa, { fin: ahora, estado: 'CERRADA' });
        await this.guardarCat('jornada', previa.id, previa, previa.usuario_ref);
      }
      const nueva = {
        id: crypto.randomUUID(), oficina_id: of.id, area_id: areaId, punto_id: null, usuario_ref: ctx.usuario_id,
        usuario_nombre: ctx.usuario_nombre, origen: 'MANUAL', inicio: ahora, fin_programado: null, estado: 'ACTIVA',
      };
      await this.guardarCat('jornada', nueva.id, nueva, nueva.usuario_ref);
      await this.oplog.agregar('jornada.iniciar', `jornada:${ctx.usuario_id}:${hoy()}`, { area_id: areaId, punto_id: entrada.punto_id ?? null }, ctx);
      return nueva;
    });
    if (entrada.punto_id != null) await this.abrirPuesto(ctx, { punto_id: entrada.punto_id });
    this.hub.aOficina(of.id, 'jornada-iniciada', { usuario: ctx.usuario_nombre ?? '', area_id: j.area_id ?? '' });
    return this.estadoAtencion(ctx.usuario_id);
  }

  async terminarJornada(ctx) {
    const j = await this.jornadaActiva(ctx.usuario_id);
    await this.db.transaccion(async () => {
      if (j) {
        Object.assign(j, { fin: ahoraLocal(), estado: 'CERRADA' });
        await this.guardarCat('jornada', j.id, j, j.usuario_ref);
        await this.oplog.agregar('jornada.terminar', `jornada:${ctx.usuario_id}:${hoy()}`, {}, ctx);
      }
    });
    await this.cerrarPuesto(ctx);
    if (j) this.hub.aOficina(j.oficina_id, 'jornada-terminada', { usuario: j.usuario_nombre ?? '', area_id: j.area_id ?? '' });
    return this.estadoAtencion(ctx.usuario_id);
  }

  async jornadaDto(j, m) {
    if (!j) return null;
    return {
      id: j.id, oficina_id: j.oficina_id, area_id: j.area_id ?? null,
      area_nombre: j.area_id == null ? null : (m.areas.get(String(j.area_id))?.nombre ?? null),
      punto_id: j.punto_id ?? null, punto_nombre: j.punto_id == null ? null : (m.puntos.get(String(j.punto_id))?.nombre ?? null),
      origen: j.origen ?? null, inicio: j.inicio ?? null, fin_programado: j.fin_programado ?? null,
    };
  }

  // ── Consultas ───────────────────────────────────────────────────────────

  static esperaMaxima(cola) {
    const ahora = ahoraLocal();
    let max = null;
    for (const t of cola) {
      if (!t.creado_en) continue;
      const s = Math.max(0, segundosEntre(t.creado_en, ahora));
      if (max == null || s > max) max = s;
    }
    return max;
  }

  async estadoAtencion(usuarioId) {
    const dia = hoy();
    const m = await this.mapas();
    const of = await this.oficina();
    const jornada = await this.jornadaDto(await this.jornadaActiva(usuarioId), m);
    const cola = await this.colaDeEspera(of.id, dia, m);
    const abiertos = await this.abiertosDeUsuario(usuarioId);
    const enAtencion = (await this.turnosDe(of.id, dia, ['LLAMADO', 'EN_ATENCION'])).length;
    const asesores = (await this.lista('jornada')).filter((j) => (j.estado ?? 'ACTIVA') === 'ACTIVA').length;
    const p = await this.puntoDeUsuario(usuarioId);
    const comunes = { en_atencion: enAtencion, asesores_en_turno: asesores, cola_remota: 0, apoyos: [] };
    if (!p) {
      return {
        oficina_id: of.id, oficina_nombre: of.nombre, punto_id: null, punto_nombre: null,
        turno_actual: abiertos[0] ? this.aDto(abiertos[0], m) : null, siguiente: null,
        en_espera: cola.length, atendidos_hoy: 0, atencion_prom_seg: null, espera_max_seg: Motor.esperaMaxima(cola),
        sin_puesto: true, jornada, ...comunes,
      };
    }
    const sig = await this.siguienteDeLaCola(p, m);
    const mios = (await this.turnosDe(of.id, dia, ['ATENDIDO'])).filter((t) => String(t.atendido_por) === String(usuarioId));
    const con = mios.filter((t) => t.atencion_seg != null);
    return {
      oficina_id: p.oficina_id, oficina_nombre: of.nombre, punto_id: p.id, punto_nombre: p.nombre,
      turno_actual: abiertos[0] ? this.aDto(abiertos[0], m) : null, siguiente: sig ? this.aDto(sig, m) : null,
      en_espera: cola.length, atendidos_hoy: mios.length,
      atencion_prom_seg: con.length ? Math.round(con.reduce((s, t) => s + t.atencion_seg, 0) / con.length) : null,
      espera_max_seg: Motor.esperaMaxima(cola), sin_puesto: false, jornada, ...comunes,
    };
  }

  async resumenServicios(oficinaId, desde, hasta) {
    const m = await this.mapas();
    const f = await this.db.all('SELECT datos,pii FROM turno WHERE oficina_id=? AND fecha>=? AND fecha<=?', [String(oficinaId), desde, hasta]);
    const turnos = f.map((x) => JSON.parse(x.datos));
    const prom = (l) => (l.length ? Math.round(l.reduce((a, b) => a + b, 0) / l.length) : null);
    return [...m.servicios.values()]
      .filter((s) => turnos.some((t) => t.servicio_id === s.id))
      .map((s) => {
        const d = turnos.filter((t) => t.servicio_id === s.id);
        const contar = (e) => d.filter((t) => t.estado === e).length;
        const esperas = d.map((t) => t.espera_seg).filter((n) => n != null);
        const at = d.map((t) => t.atencion_seg).filter((n) => n != null);
        return {
          servicio_id: s.id, servicio: s.nombre, prefijo: s.prefijo, emitidos: d.length, atendidos: contar('ATENDIDO'),
          ausentes: contar('NO_SE_PRESENTO'), cancelados: contar('CANCELADO'), en_espera: contar('EN_ESPERA'),
          espera_prom_seg: prom(esperas), atencion_prom_seg: prom(at), espera_max_seg: esperas.length ? Math.max(...esperas) : null,
        };
      });
  }

  async cola(oficinaId, fecha) {
    const of = await this.exigirOficina(oficinaId);
    const dia = fecha || hoy();
    const m = await this.mapas();
    return {
      oficina_id: of.id, oficina_nombre: of.nombre, fecha: dia,
      en_espera: (await this.colaDeEspera(of.id, dia, m)).map((t) => this.aDto(t, m)),
      en_curso: (await this.enCurso(of.id, dia)).map((t) => this.aDto(t, m)),
      por_servicio: await this.resumenServicios(of.id, dia, dia),
      puestos_abiertos: [...m.puntos.values()].filter((p) => p.usuario_ref != null).length,
      generado_en: ahoraLocal(),
    };
  }

  async seguimiento(turnoId, { publico = false } = {}) {
    const t = await this.turno(turnoId);
    if (!t) throw new ErrorHttp(404, 'Turno no encontrado');
    const m = await this.mapas();
    let delante = null;
    let estimada = null;
    const s = m.servicios.get(String(t.servicio_id));
    if (t.estado === 'EN_ESPERA' && s) {
      const cola = await this.colaDeEspera(t.oficina_id, t.fecha, m);
      const pos = cola.findIndex((x) => x.id === t.id);
      delante = pos < 0 ? cola.length : pos;
      estimada = await this.estimarEspera(t.oficina_id, s, delante);
    }
    if (publico) return { ...this.aDtoPublico(t, m), delante, espera_estimada_min: estimada };
    return this.aDto(t, m, delante, estimada);
  }

  async eventosDe(turnoId) {
    const f = await this.db.all('SELECT * FROM turno_evento WHERE turno_id=? ORDER BY creado_en, id', [String(turnoId)]);
    return f.map((e) => ({
      id: e.id, tipo: e.tipo, de_estado: e.de_estado, a_estado: e.a_estado, usuario_nombre: e.usuario_nombre,
      punto_id: e.punto_id, detalle: e.detalle, creado_en: e.creado_en,
    }));
  }

  async tablero(oficinaId, desde, hasta) {
    const f = await this.db.all('SELECT datos FROM turno WHERE oficina_id=? AND fecha>=? AND fecha<=?', [String(oficinaId), desde, hasta]);
    const turnos = f.map((x) => JSON.parse(x.datos));
    const asesores = new Map();
    for (const t of turnos) {
      if (t.estado !== 'ATENDIDO' || t.atendido_por == null) continue;
      const a = asesores.get(t.atendido_por) ?? { usuario_ref: t.atendido_por, usuario: t.atendido_por_nombre ?? null, atendidos: 0, total: 0, con: 0 };
      a.atendidos += 1;
      if (t.atencion_seg != null) { a.total += t.atencion_seg; a.con += 1; }
      asesores.set(t.atendido_por, a);
    }
    const horas = new Map();
    for (const t of turnos) {
      const h = Number(String(t.creado_en ?? '').slice(11, 13));
      const x = horas.get(h) ?? { hora: h, emitidos: 0, suma: 0, con: 0 };
      x.emitidos += 1;
      if (t.espera_seg != null) { x.suma += t.espera_seg; x.con += 1; }
      horas.set(h, x);
    }
    return {
      oficina_id: oficinaId, desde, hasta, por_servicio: await this.resumenServicios(oficinaId, desde, hasta),
      por_asesor: [...asesores.values()].map((a) => ({
        usuario_ref: a.usuario_ref, usuario: a.usuario, atendidos: a.atendidos,
        atencion_prom_seg: a.con ? Math.round(a.total / a.con) : null, atencion_total_seg: a.total,
      })),
      por_hora: [...horas.values()].sort((a, b) => a.hora - b.hora).map((x) => ({
        hora: x.hora, emitidos: x.emitidos, espera_prom_seg: x.con ? Math.round(x.suma / x.con) : null,
      })),
    };
  }

  async historial(oficinaId, desde, hasta, pagina, tam) {
    const m = await this.mapas();
    const t = await this.db.get('SELECT COUNT(*) n FROM turno WHERE oficina_id=? AND fecha>=? AND fecha<=?', [String(oficinaId), desde, hasta]);
    const f = await this.db.all(
      'SELECT datos,pii FROM turno WHERE oficina_id=? AND fecha>=? AND fecha<=? ORDER BY creado_en DESC, numero DESC LIMIT ? OFFSET ?',
      [String(oficinaId), desde, hasta, tam, pagina * tam],
    );
    const total = t.n;
    const paginas = Math.ceil(total / tam);
    return {
      content: f.map((x) => this.aDto(this.aFila(x), m)), total_elements: total, total_pages: paginas, size: tam, number: pagina,
      number_of_elements: f.length, first: pagina === 0, last: pagina + 1 >= paginas, empty: f.length === 0,
    };
  }

  async enTurno() {
    const m = await this.mapas();
    const activas = (await this.lista('jornada')).filter((j) => (j.estado ?? 'ACTIVA') === 'ACTIVA');
    return activas.map((j) => ({
      usuario_ref: j.usuario_ref, usuario_nombre: j.usuario_nombre ?? null, area_id: j.area_id ?? null,
      area_nombre: j.area_id == null ? null : (m.areas.get(String(j.area_id))?.nombre ?? null),
      punto_id: j.punto_id ?? null, punto_nombre: j.punto_id == null ? null : (m.puntos.get(String(j.punto_id))?.nombre ?? null),
      origen: j.origen ?? null, inicio: j.inicio ?? null, fin_programado: j.fin_programado ?? null,
    }));
  }

  /** Sin roles en la foto, toda área activa aparece como ABIERTA. Horarios: no bajan al nodo. */
  async misAreas(usuarioId) {
    const m = await this.mapas();
    const areas = [...m.areas.values()].filter((a) => a.activa !== false && a.tipo !== 'SALA_ESPERA')
      .sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0));
    return {
      areas: areas.map((a) => ({
        id: a.id, nombre: a.nombre, tipo: a.tipo ?? null, piso: a.piso ?? null, movil: a.movil ?? null, por: 'ABIERTA',
        puntos: [...m.puntos.values()].filter((p) => String(p.area_id) === String(a.id)).map((p) => ({
          id: p.id, nombre: p.nombre, tipo: p.tipo ?? null, usuario_ref: p.usuario_ref ?? null, usuario_nombre: p.usuario_nombre ?? null,
        })),
      })),
      jornada: await this.jornadaDto(await this.jornadaActiva(usuarioId), m),
      horario_vigente: null, proximo_horario: null,
    };
  }

  // ── Pantallas ───────────────────────────────────────────────────────────

  async pantalla(codigo) {
    const c = limpiar(codigo);
    const p = c == null ? null : await this.porClave('pantalla', c.toUpperCase());
    if (!p) throw new ErrorHttp(404, 'Pantalla no encontrada');
    return p;
  }

  /** VistaPantallaOut: la configuración es la de la foto; las colas salen de aquí, en vivo. */
  async vistaPantalla(codigo, modo) {
    const p = await this.pantalla(codigo);
    const v = p.vista || {};
    const dia = hoy();
    const m = await this.mapas();
    const filtro = (p.servicios || []).map(String);
    const pasa = (t) => !filtro.length || filtro.includes(String(t.servicio_id));
    const of = await this.oficina();
    const visibles = Math.max(0, v.turnos_visibles ?? 10);
    return {
      ...v,
      pantalla_id: p.id, oficina_id: of.id, oficina_nombre: of.nombre,
      en_curso: (await this.enCurso(of.id, dia)).filter(pasa).map((t) => this.aDtoPublico(t, m)),
      en_espera: (await this.colaDeEspera(of.id, dia, m)).filter(pasa).slice(0, visibles).map((t) => this.aDtoPublico(t, m)),
      piezas: this.piezasVigentes(v.piezas, modo),
      avisos: this.vigentes(v.avisos),
      generado_en: ahoraLocal(),
    };
  }

  vigentes(lista) {
    const ahora = ahoraLocal();
    return (lista || []).filter((x) => x.activo !== false
      && (!x.vigente_desde || x.vigente_desde <= ahora) && (!x.vigente_hasta || x.vigente_hasta >= ahora));
  }

  /** §6.6: YouTube y Vimeo no funcionan sin internet; se saltan. */
  piezasVigentes(piezas, modo) {
    const sinRed = modo !== 'NUBE';
    return this.vigentes(piezas).filter((x) => !(sinRed && /youtu\.?be|vimeo/i.test(`${x.tipo ?? ''} ${x.url ?? ''}`)));
  }
}

module.exports = { Motor, faltaParaFinalizar, recortarNombre };
