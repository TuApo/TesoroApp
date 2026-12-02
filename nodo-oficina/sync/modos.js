'use strict';
/**
 * Quién manda (§4): NUBE, ISLA o RECONCILIANDO.
 *
 * Cada 15 s un latido. Tres fallos seguidos (45 s) → ISLA. El primer latido bueno → RECONCILIANDO:
 * se sube op_log, y solo con la cola en cero se cede (POST /ceder) y se vuelve a NUBE con una foto nueva.
 * El modo se guarda en disco: un reinicio en ISLA no devuelve el mando a una nube que no se ve.
 */
const { EventEmitter } = require('node:events');
const { ahoraLocal, ipLan } = require('../lib/util');

const MODOS = { NUBE: 'NUBE', ISLA: 'ISLA', RECONCILIANDO: 'RECONCILIANDO' };
const FALLOS_PARA_ISLA = 3;

class ControlModos extends EventEmitter {
  constructor({ db, nube, oplog, espejo, hub, version = '0', latidoMs = 15000, cambiosMs = 2000, datosLatido = async () => ({}), log = () => {} }) {
    super();
    Object.assign(this, { db, nube, oplog, espejo, hub, version, latidoMs, cambiosMs, datosLatido, log });
    this.modo = MODOS.NUBE;
    this.fallos = 0;
    this.ultimaConexion = null;
    this.ultimoError = null;
    this.revocado = false;
    this.reconciliando = null;
    this.trayendo = false;
    this.timers = [];
  }

  async cargar() {
    this.modo = (await this.db.kvGet('modo')) || MODOS.NUBE;
    this.ultimaConexion = await this.db.kvGet('ultima_conexion');
    this.revocado = (await this.db.kvGet('revocado')) === '1';
  }

  async cambiarModo(nuevo, motivo) {
    if (nuevo === this.modo) return;
    const anterior = this.modo;
    this.modo = nuevo;
    await this.db.kvSet('modo', nuevo);
    this.log('modo', `${anterior} → ${nuevo} (${motivo})`);
    this.hub.aTodos('modo-cambiado', { modo: nuevo, anterior, desde: ahoraLocal(), motivo });
    this.emit('modo', nuevo, anterior);
  }

  /** Un latido. Se expone para que las pruebas avancen sin esperar el reloj. */
  async latir() {
    try {
      const r = await this.nube.latido({
        modo: this.modo, version: this.version, ip_lan: ipLan(), pendientes: await this.oplog.pendientes(), ...(await this.datosLatido()),
      });
      await this.conExito(r);
    } catch (e) {
      if (e.status === 403 && e.cuerpo?.codigo === 'NODO_REVOCADO') await this.alRevocar();
      else await this.conFallo(e);
    }
  }

  async conExito(r) {
    this.fallos = 0;
    this.ultimoError = null;
    this.ultimaConexion = ahoraLocal();
    await this.db.kvSet('ultima_conexion', this.ultimaConexion);
    if (r?.comandos?.length) this.emit('comandos', r.comandos);
    if (r?.asignaciones?.length) this.emit('asignaciones', r.asignaciones);
    if (this.modo === MODOS.ISLA) {
      await this.cambiarModo(MODOS.RECONCILIANDO, 'volvió la nube');
    } else if (this.modo === MODOS.NUBE && (await this.oplog.porEnviar()) > 0) {
      // Un kiosco emitió aquí porque el reenvío falló antes de que tocaran los 3 latidos.
      await this.cambiarModo(MODOS.RECONCILIANDO, 'operaciones por subir');
    }
    if (this.modo === MODOS.RECONCILIANDO) await this.reconciliar();
    else if (this.modo === MODOS.NUBE && r?.firma_config && r.firma_config !== (await this.db.kvGet('firma_config'))) {
      await this.fotoInicial();
    }
  }

  /** Deja de hablar con la nube, pero la oficina sigue funcionando y nada pendiente se borra (I1). */
  async alRevocar() {
    this.revocado = true;
    this.ultimoError = 'Nodo revocado desde la nube';
    this.detenerTimers();
    await this.db.kvSet('revocado', '1');
    await this.cambiarModo(MODOS.ISLA, 'nodo revocado');
  }

  async conFallo(e) {
    this.fallos += 1;
    this.ultimoError = e.message;
    if (this.fallos >= FALLOS_PARA_ISLA && this.modo !== MODOS.ISLA) {
      await this.cambiarModo(MODOS.ISLA, `${this.fallos} latidos fallidos`);
    }
  }

  /** No se solapa: si ya corre, devuelve la misma promesa. */
  reconciliar() {
    if (!this.reconciliando) {
      this.reconciliando = this.correrReconciliacion()
        .catch((e) => { this.ultimoError = e.message; this.log('reconciliar', e.message); })
        .finally(() => { this.reconciliando = null; });
    }
    return this.reconciliando;
  }

  async correrReconciliacion() {
    const vacia = await this.oplog.subirTodo(this.nube);
    if (!vacia || (await this.oplog.porEnviar()) > 0) return;
    // Lo que quede es bandeja: una persona lo revisa, y no impide devolver el mando.
    await this.nube.ceder(0);
    await this.espejo.aplicarFoto(await this.nube.foto());
    // Entre la foto y aquí pudo entrar otra operación: se queda hasta subirla.
    if ((await this.oplog.porEnviar()) > 0) return;
    await this.cambiarModo(MODOS.NUBE, 'cola en cero');
  }

  async traerCambios() {
    if (this.trayendo || this.modo !== MODOS.NUBE) return;
    this.trayendo = true;
    try {
      await this.espejo.traerCambios(this.nube);
    } catch (e) {
      if (!e.red) this.log('cambios', e.message);
    } finally {
      this.trayendo = false;
    }
  }

  /** Al arrancar en NUBE se pide foto; sin ella no hay qué servir. Falla en silencio si no hay red: el latido lo resuelve. */
  async fotoInicial() {
    if (this.modo !== MODOS.NUBE) return false;
    try {
      await this.espejo.aplicarFoto(await this.nube.foto());
      return true;
    } catch (e) {
      this.ultimoError = e.message;
      return false;
    }
  }

  iniciarTimers() {
    const cada = (ms, fn) => {
      const t = setInterval(() => { fn().catch((e) => this.log('timer', e.message)); }, ms);
      t.unref?.();
      this.timers.push(t);
    };
    cada(this.latidoMs, () => this.latir());
    cada(this.cambiosMs, () => this.traerCambios());
    this.seguirEventos();
  }

  /**
   * SSE de la nube: baja la latencia del espejo. Los turnos entran solo por `cambios` (ahí está la versión
   * que evita cantarlos dos veces); este canal los dispara ya, y reenvía los demás eventos tal cual.
   */
  seguirEventos() {
    if (this.sse) return;
    this.sse = new AbortController();
    const senal = this.sse.signal;
    const vuelta = async () => {
      while (!senal.aborted) {
        if (this.modo === MODOS.NUBE && !this.revocado) {
          try {
            await this.nube.escucharEventos((nombre, datos) => {
              if (nombre === 'conectado' || nombre === 'latido') return;
              if (nombre.startsWith('turno-') || nombre === 'nodo-sincronizado') this.traerCambios();
              else if (nombre === 'comando') this.emit('comandos', [datos]);
              else this.emit('evento-nube', nombre, datos);
            }, senal);
          } catch { /* el poll de cambios sigue trabajando */ }
        }
        await new Promise((ok) => { const t = setTimeout(ok, 5000); t.unref?.(); });
      }
    };
    vuelta();
  }

  detenerTimers() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.sse?.abort();
    this.sse = null;
  }

  async esperarInactivo() {
    this.detenerTimers();
    if (this.reconciliando) await this.reconciliando;
  }
}

module.exports = { ControlModos, MODOS, FALLOS_PARA_ISLA };
