const { contextBridge, ipcRenderer } = require('electron');

// ─── Whitelist de canales IPC ────────────────────────────────────────────
// Mejor práctica Electron: NUNCA exponer send/invoke/on genéricos.
// Solo se permiten los canales que realmente usa el renderer.
const SEND_CHANNELS = new Set([
  'restart-app',
]);

const INVOKE_CHANNELS = new Set([
  'version:get',
  'env:get',
  'fingerprint:get',
  'pdf:edit-external',
  'pdf:read-file',
  'pdf:finish-edit',
  'pdf:open-in-window',
  'shell:open-external',
  'offline:save-upload',
  'offline:read-upload',
  'offline:delete-upload',
  'db:save-request-queue',
  'db:save-multipart-request',
  'db:get-request-files',
  'db:get-pending-requests',
  'db:get-failed-requests',
  'db:delete-request',
  'db:retry-request',
  'db:discard-request',
  'db:cache-save',
  'db:cache-get',
  'db:cache-get-all-urls',
  'db:cache-invalidate-prefix',
  'db:mark-request-status',
  'db:clear-cache',
  'db:clear-queue',
  'db:clear-user-data',
  // Agente de monitoreo de endpoints (solo estado y enrolamiento desde la app).
  'endpoint:status',
  'endpoint:enrol',
  'sync:llamar',
  'lan:llamar',
  'nodo:estado',
  'nodo:guardar-conexion',
  'nodo:activar-servidor',
  'nodo:abrir-pantalla',
  'nodo:recargar',
  'nodo:abrir-kiosco',
  'kiosco:imprimir',
  'kiosco:salir',
]);

const ON_CHANNELS = new Set([
  'update-available',
  'update-not-available',
  'update-progress',
  'update-downloaded',
  'update-error',
  'pdf:file-changed',
  'nodo:cambio',
  'lan:cambio',
]);

// API compatible con la ya usada por el renderer (window.electron.ipcRenderer.*)
// pero validando canales antes de cruzar el bridge.
const safeIpc = {
  send: (channel, data) => {
    if (SEND_CHANNELS.has(channel)) {
      ipcRenderer.send(channel, data);
    } else {
      console.warn(`[preload] send canal no permitido: ${channel}`);
    }
  },
  invoke: (channel, ...args) => {
    if (INVOKE_CHANNELS.has(channel)) {
      return ipcRenderer.invoke(channel, ...args);
    }
    return Promise.reject(new Error(`[preload] invoke canal no permitido: ${channel}`));
  },
  on: (channel, func) => {
    if (!ON_CHANNELS.has(channel)) {
      console.warn(`[preload] on canal no permitido: ${channel}`);
      return () => { /* noop */ };
    }
    const subscription = (_event, ...args) => func(...args);
    ipcRenderer.on(channel, subscription);
    return () => ipcRenderer.removeListener(channel, subscription);
  },
  removeAllListeners: (channel) => {
    if (ON_CHANNELS.has(channel)) ipcRenderer.removeAllListeners(channel);
  },
};

contextBridge.exposeInMainWorld('electron', {
  ipcRenderer: safeIpc,
  version: {
    get: () => ipcRenderer.invoke('version:get'),
  },
  env: {
    get: () => ipcRenderer.invoke('env:get'),
  },
  fingerprint: {
    get: () => ipcRenderer.invoke('fingerprint:get'),
  },
  pdf: {
    editExternal: (fileUrl) => ipcRenderer.invoke('pdf:edit-external', fileUrl),
    readFile: () => ipcRenderer.invoke('pdf:read-file'),
    finishEdit: () => ipcRenderer.invoke('pdf:finish-edit'),
    openInWindow: (payload) => ipcRenderer.invoke('pdf:open-in-window', payload),
    onFileChanged: (callback) => {
      const subscription = (_event, data) => callback(data);
      ipcRenderer.on('pdf:file-changed', subscription);
      return () => ipcRenderer.removeListener('pdf:file-changed', subscription);
    },
  },
  shell: {
    openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  },
  db: {
    // Cola de mutaciones offline.
    saveRequestQueue: (req) => ipcRenderer.invoke('db:save-request-queue', req),
    saveMultipartRequest: (payload) => ipcRenderer.invoke('db:save-multipart-request', payload),
    getRequestFiles: (requestId) => ipcRenderer.invoke('db:get-request-files', requestId),
    getPendingRequests: (opts) => ipcRenderer.invoke('db:get-pending-requests', opts),
    getFailedRequests: (opts) => ipcRenderer.invoke('db:get-failed-requests', opts),
    deleteRequest: (id) => ipcRenderer.invoke('db:delete-request', id),
    retryRequest: (id) => ipcRenderer.invoke('db:retry-request', id),
    discardRequest: (id) => ipcRenderer.invoke('db:discard-request', id),
    markRequestStatus: (data) => ipcRenderer.invoke('db:mark-request-status', data),

    // Cache de GETs.
    cacheSave: (cacheData) => ipcRenderer.invoke('db:cache-save', cacheData),
    cacheGet: (url) => ipcRenderer.invoke('db:cache-get', url),
    cacheGetAllUrls: () => ipcRenderer.invoke('db:cache-get-all-urls'),
    cacheInvalidatePrefix: (prefix) => ipcRenderer.invoke('db:cache-invalidate-prefix', prefix),

    // Limpieza.
    //   clearCache: en 401 (token expiró). NO toca cola pendiente.
    //   clearQueue: ya no borra nada; lo pendiente no se elimina (I1).
    //   clearUserData: alias retro de clearCache; conserva la cola.
    clearCache: () => ipcRenderer.invoke('db:clear-cache'),
    clearQueue: () => ipcRenderer.invoke('db:clear-queue'),
    clearUserData: () => ipcRenderer.invoke('db:clear-user-data'),
  },
  offline: {
    saveUpload: (payload) => ipcRenderer.invoke('offline:save-upload', payload),
    readUpload: (storedPath) => ipcRenderer.invoke('offline:read-upload', storedPath),
    deleteUpload: (storedPath) => ipcRenderer.invoke('offline:delete-upload', storedPath),
  },
  // Monitoreo de endpoints: la app muestra el estado y puede activar el equipo con un PIN del admin.
  endpoint: {
    status: () => ipcRenderer.invoke('endpoint:status'),
    enrol: (pin) => ipcRenderer.invoke('endpoint:enrol', pin),
  },
  // Nodo de Oficina: conexión, servidor local y modos pantalla/kiosco (PuenteNodo en turnos-api-base).
  nodo: {
    estado: () => ipcRenderer.invoke('nodo:estado'),
    guardarConexion: (datos) => ipcRenderer.invoke('nodo:guardar-conexion', datos),
    activarServidor: (activo) => ipcRenderer.invoke('nodo:activar-servidor', activo),
    abrirModoPantalla: () => ipcRenderer.invoke('nodo:abrir-pantalla'),
    abrirModoKiosco: (codigo) => ipcRenderer.invoke('nodo:abrir-kiosco', codigo),
    recargar: () => ipcRenderer.invoke('nodo:recargar'),
    onCambio: (callback) => {
      const subscription = (_event, estado) => callback(estado);
      ipcRenderer.on('nodo:cambio', subscription);
      return () => ipcRenderer.removeListener('nodo:cambio', subscription);
    },
  },
});
