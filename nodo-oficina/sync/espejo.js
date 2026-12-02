'use strict';
/**
 * Espejo de la nube: foto completa + cambios incrementales + archivos de media por sha256.
 * Un turno con operaciones sin subir no se pisa con lo que traiga la nube: lo local aún no llegó allá.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { hoy } = require('../lib/util');

// Nombre del arreglo en la foto → entidad en catálogo.
const COLECCIONES = {
  areas: 'area', servicios: 'servicio', puntos: 'punto', clasificaciones: 'clasificacion', roster: 'roster',
};
const ABIERTOS = ['EN_ESPERA', 'LLAMADO', 'EN_ATENCION'];

function idDe(entidad, d) {
  if (entidad === 'roster') return d.usuario_id;
  return d.id ?? d.clave;
}

class Espejo {
  constructor({ db, motor, hub, dirMedia, limiteBytes = 20 * 1024 ** 3, log = () => {} }) {
    this.db = db;
    this.motor = motor;
    this.hub = hub;
    this.dirMedia = dirMedia;
    this.limiteBytes = limiteBytes;
    this.log = log;
    this.bajando = null;
    fs.mkdirSync(dirMedia, { recursive: true });
  }

  async turnoConPendientes(id) {
    const r = await this.db.get("SELECT 1 x FROM op_log WHERE caso_id=? AND estado IN ('PENDIENTE','ENVIANDO','BLOQUEADA') LIMIT 1", [id]);
    return !!r;
  }

  /**
   * Reemplaza el catálogo y refresca la cola de hoy. Atómica: o queda la foto entera o la anterior.
   * La foto solo trae turnos abiertos. Un cerrado local se conserva como histórico; un abierto
   * que ya no viene y no tiene nada por subir se cerró en la nube, y deja de mostrarse.
   */
  async aplicarFoto(foto) {
    if (!foto?.oficina?.id) throw new Error('La foto de la nube no trae oficina');
    const of = foto.oficina;
    const turnos = [...(foto.cola?.en_espera || []), ...(foto.cola?.en_curso || [])];
    const omitidos = [];
    await this.db.transaccion(async () => {
      const dia = hoy();
      await this.db.run("DELETE FROM catalogo WHERE entidad<>'media'");
      for (const j of foto.jornadas || []) {
        // La foto dice usuario_id; el motor, como la entidad de Java, usuario_ref.
        const d = { ...j, oficina_id: j.oficina_id ?? of.id, usuario_ref: j.usuario_ref ?? j.usuario_id, estado: 'ACTIVA' };
        await this.motor.guardarCat('jornada', d.id, d, d.usuario_ref);
      }
      await this.motor.guardarCat('oficina', of.id, of);
      for (const [col, entidad] of Object.entries(COLECCIONES)) {
        for (const d of foto[col] || []) await this.motor.guardarCat(entidad, idDe(entidad, d), d);
      }
      for (const { pantalla, vista } of foto.pantallas || []) {
        const datos = { id: pantalla.id, codigo_publico: pantalla.codigo_publico, nombre: pantalla.nombre, servicios: pantalla.servicios || [], pantalla, vista };
        await this.motor.guardarCat('pantalla', pantalla.id, datos, String(pantalla.codigo_publico).toUpperCase());
      }
      for (const k of foto.kioscos || []) {
        const codigo = k.codigo_publico ?? k.codigo;
        await this.motor.guardarCat('kiosco', k.kiosco_id ?? k.id, k, codigo == null ? null : String(codigo).toUpperCase());
      }
      const vienen = new Set(turnos.map((t) => t.id));
      for (const t of turnos) {
        if (await this.turnoConPendientes(t.id)) { omitidos.push(t.id); continue; }
        await this.motor.guardarTurno(t);
      }
      const marcas = ABIERTOS.map(() => '?').join(',');
      const locales = await this.db.all(`SELECT id FROM turno WHERE fecha=? AND estado IN (${marcas})`, [dia, ...ABIERTOS]);
      for (const { id } of locales) {
        if (!vienen.has(id) && !(await this.turnoConPendientes(id))) await this.db.run('DELETE FROM turno WHERE id=?', [id]);
      }
      await this.db.kvSet('cursor', foto.cursor ?? '');
      await this.db.kvSet('firma_config', foto.firma_config ?? '');
      await this.db.kvSet('foto_en', foto.generado_en ?? '');
      if (foto.url_publica) await this.db.kvSet('url_publica', foto.url_publica);
      if (foto.nodo_numero_base) {
        await this.db.kvSet('nodo_numero_base', foto.nodo_numero_base);
      }
    });
    // Configurable en el nodo (§4.2): lo guardado por el operador gana sobre la sugerencia de la nube.
    if (foto.nodo_numero_base && !this.motor.numeroBaseFijo) this.motor.numeroBase = foto.nodo_numero_base;
    this.hub.aOficina(of.id, 'diseno-cambiado', { origen: 'foto' });
    this.hub.aOficina(of.id, 'avisos-cambiados', { origen: 'foto' });
    this.refrescarMedia().catch((e) => this.log('media', e.message));
    return { omitidos };
  }

  /** Pide el listado de piezas (§9.2) y baja lo que falte. */
  async refrescarMedia() {
    if (!this.nube) return;
    const r = await this.nube.media();
    await this.db.transaccion(async () => {
      await this.db.run("DELETE FROM catalogo WHERE entidad='media'");
      for (const m of r?.piezas || []) await this.motor.guardarCat('media', m.id, m);
    });
    await this.sincronizarMedia();
  }

  eventoDeTurno(antes, ahora) {
    if (!antes) return 'turno-creado';
    if (antes.estado === ahora.estado) {
      if (ahora.estado === 'LLAMADO' && (ahora.llamadas ?? 0) !== (antes.llamadas ?? 0)) return 'turno-llamado';
      return 'turno-asignado';
    }
    switch (ahora.estado) {
      case 'LLAMADO': return 'turno-llamado';
      case 'EN_ATENCION': return 'turno-iniciado';
      case 'EN_ESPERA': return 'turno-devuelto';
      default: return 'turno-cerrado';
    }
  }

  /**
   * `turno` (datos = TurnoOut) o `config` (cambió la configuración: toca foto).
   * La nube puede repetir filas (§9.2): `version` evita aplicarlas o cantarlas dos veces.
   */
  async aplicarCambio(c) {
    if (c.entidad === 'config') {
      if (c.datos?.firma_config !== (await this.db.kvGet('firma_config'))) return 'foto';
      return null;
    }
    if (c.entidad !== 'turno' || !c.datos) return null;
    if (await this.turnoConPendientes(c.id)) return null;
    const antes = await this.motor.turno(c.datos.id);
    const versionAntes = antes?.version_nube ?? null;
    if (versionAntes != null && c.version != null && c.version <= versionAntes) return null;
    const t = { ...c.datos, version_nube: c.version ?? null };
    await this.motor.guardarTurno(t);
    const evento = this.eventoDeTurno(antes, t);
    if (evento === 'turno-creado') await this.motor.anunciarEnCola(t, await this.motor.mapas());
    else await this.motor.publicar(t, evento);
    return null;
  }

  /** Trae hasta agotar. Devuelve false si el cursor caducó (410) y hubo que rehacer la foto. */
  async traerCambios(nube) {
    for (;;) {
      let r;
      try {
        r = await nube.cambios(await this.db.kvGet('cursor'));
      } catch (e) {
        if (e.status === 410) {
          await this.aplicarFoto(await nube.foto());
          return false;
        }
        throw e;
      }
      let pedirFoto = false;
      for (const c of r.cambios || []) {
        if ((await this.aplicarCambio(c)) === 'foto') pedirFoto = true;
      }
      await this.db.kvSet('cursor', r.cursor ?? '');
      if (pedirFoto) {
        await this.aplicarFoto(await nube.foto());
        return false;
      }
      if (!r.hay_mas) return true;
    }
  }

  // ── Media (§6.6) ────────────────────────────────────────────────────────

  rutaDe(sha) { return path.join(this.dirMedia, sha); }

  /** Lo que ya está verificado en disco. */
  async archivoDe(mediaId) {
    const r = await this.db.get("SELECT sha256, mime, bytes FROM media_archivo WHERE media_id=? AND estado='LISTO'", [String(mediaId)]);
    if (!r || !fs.existsSync(this.rutaDe(r.sha256))) return null;
    return { ruta: this.rutaDe(r.sha256), mime: r.mime, bytes: r.bytes };
  }

  /** Baja lo que falta. Nunca se pasa del límite: lo que no cabe queda marcado y lo muestra el panel. */
  sincronizarMedia() {
    if (this.bajando) return this.bajando;
    this.bajando = this.correrMedia().finally(() => { this.bajando = null; });
    return this.bajando;
  }

  async correrMedia() {
    const nube = this.nube;
    if (!nube) return;
    // Lo externo (YouTube, Vimeo) no se baja: el panel lo muestra como «requiere internet» (§6.6).
    const piezas = (await this.motor.lista('media')).filter((m) => m.sha256 && !m.requiere_internet);
    let usados = 0;
    for (const m of piezas) {
      if (fs.existsSync(this.rutaDe(m.sha256))) usados += m.bytes ?? fs.statSync(this.rutaDe(m.sha256)).size;
    }
    for (const m of piezas) {
      const ruta = this.rutaDe(m.sha256);
      const marcar = (estado, error = null) => this.db.run(
        `INSERT INTO media_archivo(media_id,sha256,bytes,mime,estado,error) VALUES(?,?,?,?,?,?)
         ON CONFLICT(media_id) DO UPDATE SET sha256=excluded.sha256, bytes=excluded.bytes, mime=excluded.mime, estado=excluded.estado, error=excluded.error`,
        [m.id, m.sha256, m.bytes ?? null, m.mime ?? null, estado, error],
      );
      if (fs.existsSync(ruta)) { await marcar('LISTO'); continue; }
      if (usados + (m.bytes ?? 0) > this.limiteBytes) { await marcar('EXCEDE_LIMITE', 'No cabe en el límite de disco configurado'); continue; }
      const parcial = `${ruta}.part`;
      try {
        await nube.bajarMedia(m.id, parcial);
        const hash = await sha256Archivo(parcial);
        if (hash !== m.sha256) {
          fs.rmSync(parcial, { force: true });
          await marcar('ERROR', 'El archivo no coincide con su sha256');
          continue;
        }
        fs.renameSync(parcial, ruta);
        usados += m.bytes ?? fs.statSync(ruta).size;
        await marcar('LISTO');
      } catch (e) {
        await marcar('PENDIENTE', e.message); // el .part se conserva para reanudar
      }
    }
  }

  async resumenMedia() {
    const f = await this.db.all('SELECT estado, COUNT(*) n, COALESCE(SUM(bytes),0) b FROM media_archivo GROUP BY estado');
    const faltantes = await this.db.all("SELECT media_id, estado, error FROM media_archivo WHERE estado<>'LISTO'");
    const por = Object.fromEntries(f.map((x) => [x.estado, x.n]));
    const usados = f.filter((x) => x.estado === 'LISTO').reduce((s, x) => s + x.b, 0);
    return { por_estado: por, bytes_usados: usados, limite_bytes: this.limiteBytes, faltantes };
  }
}

function sha256Archivo(ruta) {
  return new Promise((ok, mal) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(ruta).on('data', (d) => h.update(d)).on('error', mal).on('end', () => ok(h.digest('hex')));
  });
}

module.exports = { Espejo };
