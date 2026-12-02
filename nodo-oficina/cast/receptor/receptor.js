/*
 * EXPERIMENTAL. Requiere internet: sin confirmar. Nunca ejecutado en un Chromecast real.
 *
 * Recibe {type:'CARGAR_URL', requestId, url} por urn:x-cast:co.tuapo.turnos y abre /tv.
 * Responde URL_ABIERTA {modo}, URL_RECHAZADA {motivo} o URL_ERROR {motivo}.
 *
 * Cualquier emisor de la LAN puede lanzar una app Cast, así que solo se abre /tv en IP privada.
 */
(function () {
  'use strict';

  var NS = 'urn:x-cast:co.tuapo.turnos';
  var CLAVE_ULTIMA = 'tuapo.cast.ultimaUrl';
  var LIMITE_IFRAME_MS = 10000;

  function esIpPrivada(host) {
    var m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
    if (!m) return false;
    for (var i = 1; i <= 4; i++) if (Number(m[i]) > 255) return false;
    var a = Number(m[1]), b = Number(m[2]);
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }

  /** Devuelve el motivo del rechazo, o null si la URL se puede abrir. */
  function motivoRechazo(url) {
    var u;
    try { u = new URL(url); } catch (e) { return 'URL inválida'; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'solo http o https';
    if (u.username || u.password) return 'no admite credenciales';
    if (!esIpPrivada(u.hostname)) return 'el host debe ser una IP privada';
    if (!/^\/tv(\/|$)/.test(u.pathname)) return 'la ruta debe ser /tv';
    return null;
  }

  /**
   * IFRAME conserva el SDK y el canal con el nodo. Un iframe http dentro de una página https
   * es contenido mixto bloqueable (W3C Mixed Content), así que ese caso usa NAVEGACION: la
   * navegación de nivel superior no cuenta como contenido mixto, pero deja atrás el SDK.
   * Si el equipo tolera eso está sin confirmar: lo decide el piloto.
   */
  function decidirApertura(protocoloReceptor, url) {
    return protocoloReceptor === 'https:' && /^http:/i.test(url) ? 'NAVEGACION' : 'IFRAME';
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { motivoRechazo: motivoRechazo, decidirApertura: decidirApertura, NS: NS };
    return;
  }

  var iframe = document.getElementById('pantalla');
  var mensaje = document.getElementById('mensaje');
  var urlAbierta = null;

  function mostrar(texto) {
    mensaje.textContent = texto;
    mensaje.style.display = 'block';
    iframe.style.display = 'none';
  }

  function recordar(url) {
    try { localStorage.setItem(CLAVE_ULTIMA, url); } catch (e) { /* almacenamiento no disponible */ }
  }

  function ultimaUrl() {
    try { return localStorage.getItem(CLAVE_ULTIMA); } catch (e) { return null; }
  }

  function abrirEnIframe(url, listo) {
    var terminado = false;
    var limite = setTimeout(function () {
      if (terminado) return;
      terminado = true;
      listo('el iframe no cargó en ' + LIMITE_IFRAME_MS + ' ms');
    }, LIMITE_IFRAME_MS);
    // onload también dispara con páginas de error: el acuse no prueba que /tv funcione.
    // La prueba real es el latido de /tv en el Monitor.
    iframe.onload = function () {
      if (terminado) return;
      terminado = true;
      clearTimeout(limite);
      iframe.style.display = 'block';
      mensaje.style.display = 'none';
      urlAbierta = url;
      listo(null);
    };
    iframe.src = url;
  }

  function atender(url, modo, responder) {
    var motivo = motivoRechazo(url);
    if (motivo) {
      responder({ type: 'URL_RECHAZADA', motivo: motivo });
      return;
    }
    recordar(url);
    if (modo === 'NAVEGACION') {
      responder({ type: 'URL_ABIERTA', modo: 'NAVEGACION' });
      setTimeout(function () { window.location.replace(url); }, 500);
      return;
    }
    // Idempotente: al reconectar el nodo reenvía la URL y no debe recargar la pantalla.
    if (url === urlAbierta) {
      responder({ type: 'URL_ABIERTA', modo: 'IFRAME' });
      return;
    }
    abrirEnIframe(url, function (error) {
      responder(error ? { type: 'URL_ERROR', motivo: error } : { type: 'URL_ABIERTA', modo: 'IFRAME' });
    });
  }

  function sinSdk() {
    var url = ultimaUrl();
    if (url && !motivoRechazo(url) && decidirApertura(location.protocol, url) === 'IFRAME') {
      mostrar('Sin SDK de Cast. Abriendo la última pantalla…');
      abrirEnIframe(url, function (error) { if (error) mostrar('No se pudo abrir la pantalla: ' + error); });
      return;
    }
    mostrar('No cargó el SDK de Cast. Revise la conexión a internet del equipo.');
  }

  if (typeof cast === 'undefined' || !cast.framework) {
    sinSdk();
    return;
  }

  var contexto = cast.framework.CastReceiverContext.getInstance();
  contexto.addCustomMessageListener(NS, function (evento) {
    var datos = evento.data || {};
    if (datos.type !== 'CARGAR_URL') return;
    var url = String(datos.url);
    atender(url, decidirApertura(location.protocol, url), function (r) {
      r.requestId = datos.requestId;
      contexto.sendCustomMessage(NS, evento.senderId, r);
    });
  });

  var opciones = new cast.framework.CastReceiverOptions();
  opciones.customNamespaces = {};
  opciones.customNamespaces[NS] = cast.framework.system.MessageType.JSON;
  // La documentación lo describe para «después de que para la reproducción»; si basta para
  // una app sin medios está sin confirmar. Se mide en la prueba de 24 h del piloto.
  opciones.disableIdleTimeout = true;
  opciones.skipPlayersLoad = true;
  opciones.statusText = 'Turnos';
  contexto.start(opciones);
})();
