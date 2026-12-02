'use strict';
/**
 * Registro de operaciones y su subida (§4.4, PLAN-OFFLINE §3).
 *
 * Máquina: PENDIENTE → ENVIANDO → CONFIRMADA, con ramas CONFLICTO, RECHAZADA y BLOQUEADA.
 * Al arrancar, ENVIANDO vuelve a PENDIENTE y sale con el MISMO op_id: la nube responde DUPLICADA si
 * ya la tenía. No hay código que borre una fila (I1); CONFIRMADA es el único final con éxito.
 */
const crypto = require('node:crypto');
const { sha256, canonico, ahoraConZona } = require('../lib/util');

const VIVAS = "('PENDIENTE','ENVIANDO','BLOQUEADA')";
const CONFIRMAN = new Set(['APLICADA', 'DUPLICADA', 'PENDIENTE_VALIDACION']);

class OpLog {
  constructor({ db, cifrador, tamLote = 50 }) {
    this.db = db;
    this.cifrador = cifrador;
    this.tamLote = tamLote;
  }

  async recuperar() {
    await this.db.run("UPDATE op_log SET estado='PENDIENTE' WHERE estado='ENVIANDO'");
  }

  /** Se llama dentro de la transacción del negocio. Devuelve el op_id. */
  async agregar(tipo, casoId, payload, ctx = {}, depende = null) {
    const opId = crypto.randomUUID();
    const previa = await this.db.get(
      'SELECT op_id FROM op_log WHERE caso_id=? ORDER BY seq DESC LIMIT 1', [casoId],
    );
    let dependeDe = depende ?? (previa ? [previa.op_id] : []);
    if (!previa && !depende) {
      // Primer movimiento de un turno nacido de una transferencia: espera a esa transferencia.
      const t = await this.db.get('SELECT datos FROM turno WHERE id=?', [casoId]);
      const origen = t ? JSON.parse(t.datos).op_origen : null;
      if (origen) dependeDe = [origen];
    }
    const hash = sha256(canonico(payload));
    await this.db.run(
      `INSERT INTO op_log(op_id,tipo,caso_id,depende_de,capturado_en,usuario_id,usuario_nombre,dispositivo_id,hash_payload,payload,estado)
       VALUES(?,?,?,?,?,?,?,?,?,?,'PENDIENTE')`,
      [opId, tipo, casoId, JSON.stringify(dependeDe), ahoraConZona(), ctx.usuario_id ?? null, ctx.usuario_nombre ?? null, ctx.equipo_id ?? null, hash,
        this.cifrador.cifrar(JSON.stringify(payload))],
    );
    return opId;
  }

  async pendientes() {
    const r = await this.db.get(`SELECT COUNT(*) n FROM op_log WHERE estado IN ${VIVAS}`);
    return r.n;
  }

  /** ¿Queda algo que pueda subir? Las bloqueadas esperan a una persona, igual que los conflictos. */
  async porEnviar() {
    const r = await this.db.get("SELECT COUNT(*) n FROM op_log WHERE estado IN ('PENDIENTE','ENVIANDO')");
    return r.n;
  }

  async bandeja() {
    const f = await this.db.all("SELECT * FROM op_log WHERE estado IN ('CONFLICTO','RECHAZADA','BLOQUEADA') ORDER BY seq");
    return f.map((o) => ({
      op_id: o.op_id, tipo: o.tipo, caso_id: o.caso_id, estado: o.estado, capturado_en: o.capturado_en,
      usuario_id: o.usuario_id, dispositivo_id: o.dispositivo_id, respuesta: o.respuesta ? JSON.parse(o.respuesta) : null,
    }));
  }

  async contarPorEstado() {
    const f = await this.db.all('SELECT estado, COUNT(*) n FROM op_log GROUP BY estado');
    return Object.fromEntries(f.map((x) => [x.estado, x.n]));
  }

  /**
   * Un lote en orden de seq, con lo que ya puede salir: todas sus dependencias confirmadas. Así cada caso manda
   * de a una operación por lote (PLAN-OFFLINE §3), y si una va a bandeja, las que dependen de ella se bloquean
   * sin salir (I4). Las dependencias siempre tienen seq menor, de modo que el primero de la ventana avanza.
   */
  async tomarLote() {
    return this.db.transaccion(async () => {
      const filas = await this.db.all("SELECT * FROM op_log WHERE estado='PENDIENTE' ORDER BY seq LIMIT ?", [this.tamLote]);
      const lote = [];
      for (const f of filas) {
        const deps = JSON.parse(f.depende_de);
        let estados = [];
        if (deps.length) {
          const marcas = deps.map(() => '?').join(',');
          estados = (await this.db.all(`SELECT estado FROM op_log WHERE op_id IN (${marcas})`, deps)).map((e) => e.estado);
        }
        if (estados.some((e) => ['CONFLICTO', 'RECHAZADA', 'BLOQUEADA'].includes(e))) {
          await this.db.run("UPDATE op_log SET estado='BLOQUEADA' WHERE seq=?", [f.seq]);
          continue;
        }
        if (estados.some((e) => e !== 'CONFIRMADA')) continue; // su dependencia sale antes: va en otro lote
        await this.db.run("UPDATE op_log SET estado='ENVIANDO', intentos=intentos+1 WHERE seq=?", [f.seq]);
        lote.push({
          op_id: f.op_id, tipo: f.tipo, caso_id: f.caso_id, depende_de: deps, capturado_en: f.capturado_en,
          usuario_id: f.usuario_id, usuario_nombre: f.usuario_nombre, dispositivo_id: f.dispositivo_id, hash_payload: f.hash_payload,
          payload: JSON.parse(this.cifrador.descifrar(f.payload)),
        });
      }
      return lote;
    });
  }

  /** Una ida y vuelta. Devuelve cuántas salieron; lanza si la red o la nube fallan (todo vuelve a PENDIENTE). */
  async subirLote(nube) {
    const lote = await this.tomarLote();
    if (!lote.length) return { enviadas: 0, reintentar: 0 };
    let resp;
    try {
      resp = await nube.operaciones(lote);
    } catch (e) {
      await this.recuperar();
      throw e;
    }
    const porId = new Map((resp.resultados || []).map((r) => [r.op_id, r]));
    let reintentar = 0;
    await this.db.transaccion(async () => {
      for (const op of lote) {
        const r = porId.get(op.op_id);
        if (!r || r.estado === 'REINTENTAR') {
          reintentar += 1;
          await this.db.run("UPDATE op_log SET estado='PENDIENTE' WHERE op_id=?", [op.op_id]);
        } else if (CONFIRMAN.has(r.estado)) {
          await this.reescribirIds(r.ids);
          await this.db.run("UPDATE op_log SET estado='CONFIRMADA', respuesta=?, confirmada_en=? WHERE op_id=?",
            [JSON.stringify(r), ahoraConZona(), op.op_id]);
        } else {
          // CONFLICTO, RECHAZADA o un estado desconocido: a la bandeja, nunca se descarta (I4).
          const estado = r.estado === 'CONFLICTO' ? 'CONFLICTO' : 'RECHAZADA';
          await this.db.run('UPDATE op_log SET estado=?, respuesta=? WHERE op_id=?', [estado, JSON.stringify(r), op.op_id]);
        }
      }
    });
    return { enviadas: lote.length, reintentar };
  }

  /**
   * La nube ya tenía ese turno con otro id (el kiosco reenvió, se perdió la respuesta, y se emitió aquí).
   * Lo que aún no sube pasa al id real; el hash se recalcula porque cambió el payload (PLAN-OFFLINE §3).
   */
  async reescribirIds(ids) {
    for (const [local, real] of Object.entries(ids || {})) {
      if (!real || local === String(real)) continue;
      const ops = await this.db.all("SELECT seq, payload FROM op_log WHERE caso_id=? AND estado IN ('PENDIENTE','BLOQUEADA')", [local]);
      for (const o of ops) {
        const p = JSON.parse(this.cifrador.descifrar(o.payload));
        if (p.turno_id === local) p.turno_id = real;
        await this.db.run('UPDATE op_log SET caso_id=?, payload=?, hash_payload=? WHERE seq=?',
          [real, this.cifrador.cifrar(JSON.stringify(p)), sha256(canonico(p)), o.seq]);
      }
      await this.db.run('UPDATE idempotencia SET respuesta=? WHERE respuesta=?', [real, local]);
      await this.db.run('UPDATE turno_evento SET turno_id=? WHERE turno_id=?', [real, local]);
      const f = await this.db.get('SELECT datos FROM turno WHERE id=?', [local]);
      if (!f) continue;
      if (await this.db.get('SELECT 1 x FROM turno WHERE id=?', [real])) {
        await this.db.run('DELETE FROM turno WHERE id=?', [local]);
      } else {
        await this.db.run('UPDATE turno SET id=?, datos=? WHERE id=?', [real, JSON.stringify({ ...JSON.parse(f.datos), id: real }), local]);
      }
    }
  }

  /** Sube hasta vaciar la cola. Con REINTENTAR se detiene: el siguiente ciclo vuelve a probar. */
  async subirTodo(nube) {
    for (;;) {
      const { enviadas, reintentar } = await this.subirLote(nube);
      if (reintentar) return false;
      if (!enviadas && !(await this.porEnviar())) return true;
    }
  }
}

module.exports = { OpLog };
