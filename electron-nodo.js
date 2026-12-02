// Conexión con el Nodo de Oficina (proceso principal). Contrato:
// microservices/PLAN-TURNOS-NODO-OFICINA.md §3, §5, §6.2, §7 y §8.1. El renderer lo consume por
// `window.electron.nodo` (ver PuenteNodo en core/turnos-api-base/turnos-api-base.service.ts).
//
// El servidor en sí vive en nodo-oficina/ y se carga perezoso: si no está o no arranca, la app abre
// igual y sólo falla la acción de activarlo.

const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');

const ARCHIVO = 'tuapo_nodo.json';
const PUERTO_NODO = 8787;
const URL_LOCAL = `http://127.0.0.1:${PUERTO_NODO}`;
const SONDEO_MS = 15_000;
const TOPE_SONDA_MS = 1_500;
const MAX_INFO_BYTES = 64 * 1024;
const TOPE_DETENER_MS = 3_000;
const MODOS = new Set(['pantalla', 'kiosco']);
const MAX_TIQUETE = 256 * 1024;
const TOPE_IMPRESION_MS = 30_000;
// El tiquete se pinta sin red ni scripts: lo que traiga no puede salir de la ventana oculta.
const CSP_TIQUETE = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:">';

// Sólo el origen: es lo que TurnosApiBase concatena con /api/v1/... y lo que recibe X-Token-Equipo.
function normalizarUrl(valor) {
  if (typeof valor !== 'string' || !valor.trim()) return null;
  try {
    const u = new URL(valor.trim());
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) return null;
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

// onNodo de nodo-oficina/electron.js entrega { ip, puerto, modo, nodo_id }, ya verificado por firma.
function urlDeBaliza(n) {
  if (!n || typeof n.ip !== 'string' || !n.ip) return null;
  return normalizarUrl(`http://${n.ip}:${n.puerto || PUERTO_NODO}`);
}

function escribirAtomico(ruta, texto) {
  const tmp = `${ruta}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, texto, { mode: 0o600 });
  fs.renameSync(tmp, ruta);
}

// Lo que sobrevive a un reinicio. El token y el secreto de la baliza nunca se escriben en claro: sin
// cifrado del sistema quedan en memoria hasta cerrar la app y habrá que volver a emparejar.
function crearAlmacen({ dir, safeStorage, logger }) {
  const ruta = path.join(dir, ARCHIVO);
  let datos = {};
  if (fs.existsSync(ruta)) {
    try {
      datos = JSON.parse(fs.readFileSync(ruta, 'utf8')) || {};
    } catch (e) {
      logger.warn(`[nodo] ${ARCHIVO} ilegible, se parte de cero: ${e.message}`);
    }
  }
  const abrir = (campo) => {
    if (!datos[campo]) return null;
    try {
      return safeStorage.decryptString(Buffer.from(datos[campo], 'base64'));
    } catch (e) {
      // Se conserva el sobre: la llave de Windows puede volver (perfil restaurado).
      logger.warn(`[nodo] No se pudo abrir ${campo}, hay que emparejar de nuevo: ${e.message}`);
      return null;
    }
  };
  const sellar = (campo, valor) => {
    datos[campo] = null;
    if (!valor) return;
    if (safeStorage.isEncryptionAvailable()) {
      datos[campo] = safeStorage.encryptString(valor).toString('base64');
    } else {
      logger.warn(`[nodo] Este equipo no ofrece cifrado del sistema: ${campo} queda sólo en memoria hasta cerrar la app`);
    }
  };
  let token = abrir('token_cifrado');
  let secretoBaliza = abrir('secreto_baliza_cifrado');
  const guardar = () => escribirAtomico(ruta, JSON.stringify(datos));
  return {
    get url() { return datos.url || null; },
    get esServidor() { return datos.es_servidor === true; },
    get modo() { return MODOS.has(datos.modo_ventana) ? datos.modo_ventana : 'normal'; },
    get codigoKiosco() { return datos.codigo_kiosco || null; },
    get impresora() { return datos.impresora_kiosco || null; },
    get token() { return token; },
    get secretoBaliza() { return secretoBaliza; },
    actualizar(cambios) {
      Object.assign(datos, cambios);
      guardar();
    },
    guardarToken(nuevo) {
      token = nuevo;
      sellar('token_cifrado', nuevo);
      guardar();
    },
    guardarSecretoBaliza(nuevo) {
      secretoBaliza = nuevo;
      sellar('secreto_baliza_cifrado', nuevo);
      guardar();
    },
  };
}

// ¿Hay un nodo contestando en este equipo? Puede ser la tarea programada o el arrancado aquí. Exige
// la forma de /nodo/info: otro programa en el 8787 no cuenta como servidor.
function sondaLocal() {
  return new Promise((resolve) => {
    const req = http.get(`${URL_LOCAL}/api/v1/nodo/info`, { timeout: TOPE_SONDA_MS }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        resolve(false);
        return;
      }
      let cuerpo = '';
      res.setEncoding('utf8');
      res.on('data', (t) => {
        cuerpo += t;
        if (cuerpo.length > MAX_INFO_BYTES) req.destroy();
      });
      res.on('end', () => {
        try {
          const d = JSON.parse(cuerpo);
          resolve(!!d && typeof d === 'object' && 'nodo_id' in d);
        } catch {
          resolve(false);
        }
      });
      res.on('error', () => resolve(false));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

function htmlDeTiquete(datos) {
  const { html, texto } = datos || {};
  if (typeof html === 'string' && html) return CSP_TIQUETE + html;
  if (typeof texto === 'string' && texto) {
    const limpio = texto.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return `${CSP_TIQUETE}<pre style="margin:0;font:12pt monospace;white-space:pre-wrap">${limpio}</pre>`;
  }
  return null;
}

function cargarModuloNodo() {
  return require('./nodo-oficina/electron');
}

function mensajeDeCarga(e) {
  if (e && e.code === 'MODULE_NOT_FOUND' && String(e.message).includes('nodo-oficina/electron')) {
    return 'Esta instalación no trae el servidor de oficina (falta nodo-oficina/electron.js).';
  }
  return (e && e.message) || String(e);
}

function registrarNodo(opciones) {
  const {
    app, ipcMain, logger, assertSender, isDev = false,
    mostrarVentana = () => {}, ventanaPrincipal = () => null,
    // Gancho de salida de los modos: turnos-kiosco pone aquí el PIN de §7. Hoy deja salir siempre.
    guardaSalida = async () => true,
    electron = require('electron'),
    cargarNodo = cargarModuloNodo,
    sondear = sondaLocal,
    dirApp = __dirname,
  } = opciones;
  const { BrowserWindow, Menu, safeStorage, powerSaveBlocker } = electron;
  const { openExternalIfSafe } = opciones.seguridad || require('./electron-security');

  const dirUsuario = app.getPath('userData');
  const almacen = crearAlmacen({ dir: dirUsuario, safeStorage, logger });
  const receptores = new Set();
  const modoDe = new WeakMap();
  let servidorActivo = false;
  let instancia = null;
  let urlPropia = null;
  let temporizador = null;
  let detenerBaliza = null;
  let ventanaModo = null;

  const estado = (wc) => ({
    url: almacen.url,
    token_equipo: almacen.token,
    es_servidor: almacen.esServidor,
    servidor_activo: servidorActivo,
    modo_ventana: (wc && modoDe.get(wc)) || 'normal',
    nombre_equipo: os.hostname(),
  });

  // Sólo a las ventanas que pidieron estado: las del visor de PDF no tienen por qué ver el token.
  function emitir() {
    for (const wc of receptores) {
      if (wc.isDestroyed()) receptores.delete(wc);
      else wc.send('nodo:cambio', estado(wc));
    }
  }

  // ─── Servidor de la oficina ────────────────────────────────────────────
  async function refrescarActivo() {
    const activo = await sondear();
    const sinUrl = activo && almacen.esServidor && !almacen.url;
    if (sinUrl) almacen.actualizar({ url: URL_LOCAL });
    if (activo !== servidorActivo || sinUrl) {
      servidorActivo = activo;
      emitir();
    }
    return activo;
  }

  function iniciarSondeo() {
    if (temporizador) return;
    temporizador = setInterval(() => { void refrescarActivo(); }, SONDEO_MS);
    if (temporizador.unref) temporizador.unref();
  }

  function pararSondeo() {
    if (temporizador) clearInterval(temporizador);
    temporizador = null;
  }

  async function detenerInstancia() {
    if (!instancia) return;
    const actual = instancia;
    instancia = null;
    let tope;
    try {
      await Promise.race([
        Promise.resolve().then(() => actual.detener()),
        new Promise((resolve) => { tope = setTimeout(resolve, TOPE_DETENER_MS); }),
      ]);
    } catch (e) {
      logger.warn(`[nodo] Al detener el servidor: ${e.message}`);
    } finally {
      clearTimeout(tope);
    }
  }

  async function encender() {
    // §3: el nodo definitivo es la tarea programada. Si ya contesta, no se arranca otro.
    if (await sondear()) {
      servidorActivo = true;
      const url = urlPropia && almacen.url === urlPropia ? almacen.url : URL_LOCAL;
      almacen.actualizar({ es_servidor: true, url });
      iniciarSondeo();
      emitir();
      return { ok: true, url };
    }
    await detenerInstancia();
    try {
      instancia = await cargarNodo().arrancarNodo({ dirDatos: path.join(dirUsuario, 'nodo-oficina'), logger });
    } catch (e) {
      const error = mensajeDeCarga(e);
      logger.error(`[nodo] No arrancó el servidor de oficina: ${error}`);
      servidorActivo = false;
      emitir();
      return { ok: false, error };
    }
    urlPropia = normalizarUrl(instancia.url) || URL_LOCAL;
    almacen.actualizar({ es_servidor: true, url: urlPropia });
    servidorActivo = await sondear();
    iniciarSondeo();
    emitir();
    return { ok: true, url: urlPropia };
  }

  async function apagar() {
    await detenerInstancia();
    pararSondeo();
    servidorActivo = await sondear();
    const cambios = { es_servidor: false };
    if (!servidorActivo && (almacen.url === urlPropia || almacen.url === URL_LOCAL)) cambios.url = null;
    almacen.actualizar(cambios);
    urlPropia = null;
    emitir();
    if (servidorActivo) {
      return {
        ok: false,
        url: almacen.url || URL_LOCAL,
        error: 'El servidor sigue encendido por la tarea programada de Windows: hay que quitarla para apagarlo.',
      };
    }
    return { ok: true };
  }

  // Encender y apagar no se pisan: el arranque al abrir la app puede coincidir con un clic.
  let cola = Promise.resolve();
  function enCola(tarea) {
    const r = cola.then(tarea, tarea);
    cola = r.catch(() => {});
    return r;
  }

  // ─── Baliza ────────────────────────────────────────────────────────────
  function onNodo(n) {
    // El servidor se conoce a sí mismo: otra baliza no puede redirigirlo.
    if (almacen.esServidor && servidorActivo) return;
    const url = urlDeBaliza(n);
    if (!url || url === almacen.url) return;
    almacen.actualizar({ url });
    emitir();
  }

  // Sin secreto no se escucha (equipo sin emparejar): vale la última IP guardada.
  function reiniciarBaliza() {
    if (detenerBaliza) {
      try { detenerBaliza(); } catch (e) { logger.warn(`[nodo] Al detener la baliza: ${e.message}`); }
      detenerBaliza = null;
    }
    if (!almacen.secretoBaliza) return;
    try {
      detenerBaliza = cargarNodo().escucharBaliza({ onNodo, secreto: almacen.secretoBaliza });
    } catch (e) {
      logger.warn(`[nodo] Sin baliza, queda la última IP guardada: ${mensajeDeCarga(e)}`);
    }
  }

  // ─── Ventanas de modo pantalla / kiosco ────────────────────────────────
  const rutaIndex = () => path.join(dirApp, 'dist/tesoreria/browser/index.html');
  const hashDe = (modo, codigo) => (modo === 'kiosco' ? `/kiosco/${encodeURIComponent(codigo)}` : '/pantalla');

  function crearVentanaModo(modo, codigo) {
    const win = new BrowserWindow({
      kiosk: true,
      show: false,
      autoHideMenuBar: true,
      icon: path.join(dirApp, 'public', 'logo.ico'),
      webPreferences: {
        preload: path.join(dirApp, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        spellcheck: false,
        // Una TV sin nadie enfrente nunca hace el gesto que Chromium pide para sonar.
        autoplayPolicy: 'no-user-gesture-required',
      },
    });
    const wc = win.webContents;
    modoDe.set(wc, modo);
    Menu.setApplicationMenu(null);
    win.setMenu(null);
    win.once('ready-to-show', () => win.show());

    if (isDev) win.loadURL(`http://localhost:4400/#${hashDe(modo, codigo)}`);
    else win.loadFile(rutaIndex(), { hash: hashDe(modo, codigo) });

    // Mismo endurecimiento que createWindow en app.js.
    wc.on('will-navigate', (event, targetUrl) => {
      try {
        if (new URL(wc.getURL()).origin !== new URL(targetUrl).origin) {
          event.preventDefault();
          openExternalIfSafe(targetUrl);
        }
      } catch {
        event.preventDefault();
      }
    });
    wc.setWindowOpenHandler(({ url }) => {
      openExternalIfSafe(url);
      return { action: 'deny' };
    });
    wc.on('will-attach-webview', (event, webPreferences) => {
      delete webPreferences.preload;
      webPreferences.nodeIntegration = false;
      webPreferences.contextIsolation = true;
      event.preventDefault();
    });
    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const key = (input.key || '').toLowerCase();
      if (input.control && input.shift && key === 'q') {
        event.preventDefault();
        void salirDeModo();
        return;
      }
      // Sin Alt+F4 ni DevTools: la tiene delante el público. Windows apagándose sí la cierra.
      if (input.alt && key === 'f4') {
        event.preventDefault();
        return;
      }
      const hard = (input.control && input.shift && key === 'r') || (input.control && key === 'f5');
      const soft = (input.control && key === 'r') || key === 'f5';
      if (hard || soft) {
        event.preventDefault();
        const recargar = () => {
          if (isDev) {
            if (hard) wc.reloadIgnoringCache();
            else wc.reload();
            return;
          }
          const actual = wc.getURL();
          const i = actual.indexOf('#');
          win.loadFile(rutaIndex(), { hash: i !== -1 ? actual.substring(i + 1) : hashDe(modo, codigo) });
        };
        if (hard) wc.session.clearCache().catch(() => {}).finally(recargar);
        else recargar();
        return;
      }
      if (isDev && (input.key === 'F12' || (input.control && input.shift && key === 'i'))) {
        event.preventDefault();
        wc.toggleDevTools();
      }
    });

    // Un mini PC sin nadie delante no puede quedarse en negro si el renderer se cae.
    win.webContents.on('render-process-gone', (_e, detalle) => {
      logger?.warn?.(`[nodo] renderer de ${modo} caído: ${detalle?.reason}`);
      setTimeout(() => { if (!win.isDestroyed()) win.loadFile(rutaIndex(), { hash: hashDe(modo, codigo) }); }, 2000);
    });

    // La pantalla de una sala no se apaga por inactividad: nadie mueve el ratón.
    const bloqueo = powerSaveBlocker.start('prevent-display-sleep');
    win.on('closed', () => {
      try { powerSaveBlocker.stop(bloqueo); } catch { /* ya liberado */ }
      if (ventanaModo === win) ventanaModo = null;
    });
    return win;
  }

  function abrirModo(modo, codigo) {
    const anterior = ventanaModo;
    ventanaModo = crearVentanaModo(modo, codigo);
    almacen.actualizar({ modo_ventana: modo, codigo_kiosco: modo === 'kiosco' ? codigo : almacen.codigoKiosco });
    if (anterior && !anterior.isDestroyed()) anterior.close();
    // Cerrar después de crear: si no, window-all-closed apagaría la app. Con agente activo se esconde.
    const principal = ventanaPrincipal();
    if (principal && !principal.isDestroyed()) principal.close();
    return { ok: true };
  }

  // Ctrl+Shift+Q y, cuando exista, el kiosco:salir de §7 tras validar el PIN.
  async function salirDeModo({ validada = false } = {}) {
    const win = ventanaModo;
    if (!win) return false;
    if (!validada && !(await guardaSalida({ modo: modoDe.get(win.webContents), codigo: almacen.codigoKiosco }))) return false;
    if (ventanaModo !== win) return false;
    almacen.actualizar({ modo_ventana: 'normal' });
    ventanaModo = null;
    mostrarVentana();
    if (!win.isDestroyed()) win.close();
    return true;
  }

  // ─── Tiquete ───────────────────────────────────────────────────────────
  async function imprimirTiquete(datos) {
    const html = htmlDeTiquete(datos);
    if (!html) return { ok: false, error: 'El tiquete viene vacío' };
    if (html.length > MAX_TIQUETE) return { ok: false, error: 'El tiquete es demasiado grande' };
    const impresora = datos.impresora;
    if (impresora !== undefined && impresora !== null && (typeof impresora !== 'string' || impresora.length > 256)) {
      return { ok: false, error: 'Impresora inválida' };
    }
    if (impresora && impresora !== almacen.impresora) almacen.actualizar({ impresora_kiosco: impresora });

    const win = new BrowserWindow({
      show: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, javascript: false },
    });
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    let tope;
    try {
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      const opciones = { silent: true, printBackground: true };
      if (almacen.impresora) opciones.deviceName = almacen.impresora;
      return await new Promise((resolve) => {
        tope = setTimeout(() => resolve({ ok: false, error: 'La impresora no respondió' }), TOPE_IMPRESION_MS);
        win.webContents.print(opciones, (exito, motivo) => {
          resolve(exito ? { ok: true } : { ok: false, error: motivo || 'No se pudo imprimir' });
        });
      });
    } catch (e) {
      return { ok: false, error: e.message };
    } finally {
      clearTimeout(tope);
      if (!win.isDestroyed()) win.close();
    }
  }

  // Mini PC por HDMI sin nadie: arranca directo en su modo. true = no hace falta la ventana principal.
  function abrirVentanaGuardada() {
    if (almacen.modo === 'normal') return false;
    if (almacen.modo === 'kiosco' && !almacen.codigoKiosco) return false;
    abrirModo(almacen.modo, almacen.codigoKiosco);
    return true;
  }

  // ─── IPC ───────────────────────────────────────────────────────────────
  ipcMain.handle('nodo:estado', (event) => {
    assertSender(event);
    const wc = event.sender;
    if (!receptores.has(wc)) {
      receptores.add(wc);
      wc.once('destroyed', () => receptores.delete(wc));
    }
    return estado(wc);
  });

  ipcMain.handle('nodo:guardar-conexion', (event, datos) => {
    assertSender(event);
    const url = normalizarUrl(datos && datos.url);
    if (!url) throw new Error('La dirección del servidor de la oficina no es válida');
    const token = datos.token_equipo;
    if (token !== null && token !== undefined && (typeof token !== 'string' || token.length > 1024)) {
      throw new Error('Token de equipo inválido');
    }
    const secreto = datos.secreto_baliza;
    if (secreto !== null && secreto !== undefined && (typeof secreto !== 'string' || secreto.length > 1024)) {
      throw new Error('Secreto de baliza inválido');
    }
    almacen.actualizar({ url });
    almacen.guardarToken(token || null);
    // Sin el campo se conserva el que hay; con null (nodo que no lo da) se olvida.
    if (secreto !== undefined && (secreto || null) !== almacen.secretoBaliza) {
      almacen.guardarSecretoBaliza(secreto || null);
      reiniciarBaliza();
    }
    emitir();
    return { ok: true };
  });

  ipcMain.handle('nodo:activar-servidor', (event, activo) => {
    assertSender(event);
    return enCola(() => (activo === true ? encender() : apagar()));
  });

  // location.reload() no sirve en file://: el router deja la URL en `browser/#/...`, sin index.html,
  // y recargar eso da una página en blanco. Es lo mismo que hace Ctrl+R.
  ipcMain.handle('nodo:recargar', (event) => {
    assertSender(event);
    const wc = event.sender;
    const win = BrowserWindow.fromWebContents(wc);
    if (!win || isDev) { wc.reload(); return; }
    const url = wc.getURL();
    const i = url.indexOf('#');
    win.loadFile(rutaIndex(), { hash: i !== -1 ? url.substring(i + 1) : '/' });
  });

  ipcMain.handle('nodo:abrir-pantalla', (event) => {
    assertSender(event);
    return abrirModo('pantalla', null);
  });

  ipcMain.handle('nodo:abrir-kiosco', (event, codigo) => {
    assertSender(event);
    const elegido = codigo === undefined || codigo === null || codigo === '' ? almacen.codigoKiosco : codigo;
    if (typeof elegido !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(elegido)) {
      return { ok: false, error: 'Falta un código de kiosco válido' };
    }
    return abrirModo('kiosco', elegido);
  });

  ipcMain.handle('kiosco:imprimir', (event, datos) => {
    assertSender(event);
    return imprimirTiquete(datos);
  });

  // El renderer ya validó el PIN contra /kiosco/{codigo}/salida. Sólo la propia ventana kiosco sale.
  ipcMain.handle('kiosco:salir', (event) => {
    assertSender(event);
    if (modoDe.get(event.sender) !== 'kiosco') return { ok: false, error: 'Esta ventana no está en modo kiosco' };
    return salirDeModo({ validada: true }).then((ok) => ({ ok }));
  });

  // ─── Arranque: nada de esto retiene la ventana ─────────────────────────
  setImmediate(() => {
    reiniciarBaliza();
    if (almacen.esServidor) {
      iniciarSondeo();
      enCola(encender).catch((e) => logger.error(`[nodo] Arranque del servidor: ${e.message}`));
    }
  });

  return {
    abrirVentanaGuardada,
    salirDeModo,
    ventanaModo: () => ventanaModo,
    async detener() {
      pararSondeo();
      if (detenerBaliza) {
        try { detenerBaliza(); } catch (e) { logger.warn(`[nodo] Al detener la baliza: ${e.message}`); }
        detenerBaliza = null;
      }
      await cola;
      await detenerInstancia();
    },
  };
}

module.exports = { registrarNodo, crearAlmacen, normalizarUrl, urlDeBaliza, sondaLocal };
