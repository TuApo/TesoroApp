// Proceso Electron real para la prueba de LAN: registra electron-lan.js y preload.js tal cual van en la
// app, y cada orden del orquestador cruza el IPC desde una ventana file://. Órdenes por stdin, una por línea.
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const readline = require('readline');
const { registrarLan } = require('../../electron-lan');
const { assertAllowedIpcSender } = require('../../electron-security');

app.commandLine.appendSwitch('password-store', 'basic');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
app.setPath('userData', process.env.LAN_DIR);

const logger = { error: (m) => process.stderr.write(`${m}\n`), warn: () => {}, info: () => {} };

app.whenReady().then(async () => {
  // En el contenedor no hay llavero: el cifrado en claro solo existe en Linux. En Windows es DPAPI.
  require('electron').safeStorage.setUsePlainTextEncryption?.(true);
  registrarLan({ app, ipcMain, logger, assertSender: assertAllowedIpcSender, puertoTls: Number(process.env.LAN_PUERTO) });
  const win = new BrowserWindow({
    show: false,
    webPreferences: { preload: path.join(__dirname, '../../preload.js'), contextIsolation: true, sandbox: false },
  });
  let cambios = 0;
  await win.loadFile(path.join(__dirname, 'pagina.html'));
  await win.webContents.executeJavaScript(`window.electron.ipcRenderer.on('lan:cambio', () => { window.__cambios = (window.__cambios || 0) + 1; }); 0`);
  const llamar = (metodo, args) => win.webContents.executeJavaScript(
    `window.electron.ipcRenderer.invoke('lan:llamar', ${JSON.stringify(metodo)}, ...${JSON.stringify(args)})`);

  readline.createInterface({ input: process.stdin }).on('line', async (linea) => {
    const { id, metodo, args } = JSON.parse(linea);
    let salida;
    try {
      if (metodo === '__cambios') cambios = await win.webContents.executeJavaScript('window.__cambios || 0');
      salida = { id, ok: metodo === '__cambios' ? cambios : await llamar(metodo, args || []) };
    } catch (e) {
      salida = { id, error: e.message };
    }
    process.stdout.write(`@@${JSON.stringify(salida)}\n`);
  });
  process.stdout.write('@@{"listo":true}\n');
});
