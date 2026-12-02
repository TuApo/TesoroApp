/*
 * Reproductor ligero de televisor (/tv). Vanilla ES5 estricto, sin build ni APIs modernas.
 * Contrato: PLAN-TURNOS-NODO-OFICINA.md §6.1, §6.4 y §6.5. Referencia de fidelidad: vista-render.ts,
 * reproductor-guion.ts y pantalla-sala.ts. Lee el mismo JSON que la pantalla Angular, por sondeo.
 *
 * Tres bucles: sondeo (cola o emparejamiento, 3 s), comandos (3 s), latido (20 s); y un reloj
 * interno de 500 ms que mueve guion, publicidad y llamado sin depender de la red.
 */
(function () {
  'use strict';

  var VERSION = '1.0.0';
  var BASE = '/api/v1/public/turnos';
  var CADA_SONDEO = 3000, CADA_COMANDOS = 3000, CADA_LATIDO = 20000, TIEMPO_XHR = 8000;
  var FALLOS_PARA_SIN_RED = 2, SEG_LLAMADO = 12, SEG_IDENTIFICAR = 10, MS_REINTENTO_PIEZA = 60000;
  var K_ID = 'tuapo_tv_reproductor_id', K_CODIGO = 'tuapo_tv_codigo_pantalla', K_COPIA = 'tuapo_tv_copia_', K_SILENCIO = 'tuapo_tv_silenciado';
  var SOPORTADOS = { TURNO_LLAMADO: 1, LISTA_ESPERA: 1, LISTA_ATENCION: 1, RELOJ: 1, TEXTO: 1, LOGO: 1, IMAGEN: 1, OFICINA: 1, PUBLICIDAD: 1 };
  var DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  var MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  // Vista sin diseño: turno + listas. Mismos tipos de bloque, mismo pintor.
  var PLANTILLA = { id: null, marca: 'plantilla', fondo: { tipo: 'COLOR', color: '#0B1020' }, bloques: [
    { id: 'p-oficina', tipo: 'OFICINA', x: 3, y: 2, w: 60, h: 8, z: 1, estilo: { color: '#94A3B8', tamano: 2.6, negrita: true }, props: {} },
    { id: 'p-reloj', tipo: 'RELOJ', x: 72, y: 2, w: 25, h: 10, z: 1, estilo: { color: '#F8FAFC', tamano: 4.2, alinear: 'derecha' }, props: {} },
    { id: 'p-turno', tipo: 'TURNO_LLAMADO', x: 3, y: 13, w: 56, h: 83, z: 1, estilo: { fondo: '#2B59F0', color: '#FFFFFF', radio: 2.4, relleno: 2, tamano: 22 }, props: {} },
    { id: 'p-atencion', tipo: 'LISTA_ATENCION', x: 61, y: 13, w: 36, h: 40, z: 1, estilo: { fondo: '#121A33', color: '#F8FAFC', radio: 2, relleno: 1.4 }, props: {} },
    { id: 'p-espera', tipo: 'LISTA_ESPERA', x: 61, y: 55, w: 36, h: 41, z: 1, estilo: { fondo: '#121A33', color: '#F8FAFC', radio: 2, relleno: 1.4 }, props: {} }
  ] };
  // Llamado cuando ni el guion ni la vista actual tienen dónde mostrarlo.
  var VISTA_LLAMADO = { id: null, marca: 'llamado', fondo: { tipo: 'COLOR', color: '#2B59F0' }, bloques: [
    { id: 'l-turno', tipo: 'TURNO_LLAMADO', x: 0, y: 0, w: 100, h: 100, z: 1, estilo: { color: '#FFFFFF', relleno: 2, tamano: 30 }, props: {} }
  ] };

  // ── Estado ────────────────────────────────────────────────────────────────
  var memoria = {};            // Respaldo del almacén cuando el TV no tiene localStorage.
  var params = leerParametros();
  var tipo = params.tipo || 'TV_VIEJO';
  var reproductorId = obtenerReproductorId();
  var codigo = params.pantalla || leer(K_CODIGO) || null;
  var codigoEmparejamiento = null;
  var nombrePantalla = null;
  var oficinaNombre = '';
  var sonido = true;
  var enCurso = [], enEspera = [], piezas = [];
  var diseno = null, firmaActual = '';
  var pasos = [], vistasPorId = {};
  var paso = 0, pasoHasta = 0;
  var llamado = null, llamadoHasta = 0, llamadoVista = null;
  var cantados = {};
  var primerSondeo = true;     // El primer sondeo con datos no canta lo que ya estaba en curso.
  var sinRed = false, fallos = 0, cuatrocientos = 0, huboRespuesta = false;
  var sondeando = false, sondearOtraVez = false;
  var u = 0, ancho = 0, alto = 0;
  var vistaPintada = null, celdas = [];
  var estadoPub = {};          // Por bloque de publicidad: índice e inicio de la pieza.
  var piezasFallidas = {};     // id de pieza → hora del fallo; se reintenta pasado un rato.
  var imagenes = {};           // url → 'cargando' | 'ok' | 'mal'.
  var faltantes = {};          // url → 1. Es lo que el latido reporta como media_faltante.
  var marquesinas = [], tempMarquesina = null;
  var silenciado = leer(K_SILENCIO) === '1';
  var volumen = 100;
  var audioDesbloqueado = false;
  var acusesPendientes = [], comandosVistos = {};
  var recargaPendiente = false;
  var identificarHasta = 0;
  var errorEjecucion = null;
  var ultimaCopia = '';
  var firmaLatida = '', latidoPronto = false;
  var ultimoSegundo = 0, sucio = true;
  var intentoCompleto = false;
  var campana = crearAudio('/tv/campana.wav');
  var silencio = crearAudio('/tv/silencio.wav');

  var lienzo = document.getElementById('tv-lienzo');
  var capaEmparejar = document.getElementById('tv-emparejar');
  var capaIdentificar = document.getElementById('tv-identificar');
  var capaAviso = document.getElementById('tv-aviso');

  // ── Utilidades ────────────────────────────────────────────────────────────
  function leerParametros() {
    var r = {}, q = String(window.location.search || '').replace(/^\?/, '').split('&'), i, par;
    for (i = 0; i < q.length; i++) {
      if (!q[i]) { continue; }
      par = q[i].split('=');
      try { r[decodeURIComponent(par[0])] = decodeURIComponent((par[1] || '').replace(/\+/g, ' ')); } catch (e) { /* parámetro mal formado */ }
    }
    return r;
  }

  // Un TV sin localStorage (o que lanza al tocarlo) sigue en memoria.
  function leer(k) {
    try { var v = window.localStorage.getItem(k); if (v !== null && v !== undefined) { return v; } } catch (e) { /* sin almacén */ }
    return memoria.hasOwnProperty(k) ? memoria[k] : null;
  }
  function escribir(k, v) {
    memoria[k] = v;
    try { window.localStorage.setItem(k, v); } catch (e) { /* sin almacén o lleno */ }
  }
  function borrar(k) {
    delete memoria[k];
    try { window.localStorage.removeItem(k); } catch (e) { /* sin almacén */ }
  }

  function nuevoId() {
    var plantilla = 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx', r = '', i, c;
    for (i = 0; i < plantilla.length; i++) {
      c = plantilla.charAt(i);
      r += c === 'x' ? Math.floor(Math.random() * 16).toString(16) : c;
    }
    return r;
  }

  function obtenerReproductorId() {
    var id = null;
    try {
      if (window.ReproductorNativo && window.ReproductorNativo.reproductorId) { id = window.ReproductorNativo.reproductorId(); }
    } catch (e) { id = null; }
    if (id) { return String(id); }
    id = leer(K_ID);
    if (!id) { id = nuevoId(); escribir(K_ID, id); }
    return id;
  }

  function ahora() { return new Date().getTime(); }

  function on(el, evento, fn) {
    if (el.addEventListener) { el.addEventListener(evento, fn, false); } else if (el.attachEvent) { el.attachEvent('on' + evento, fn); }
  }

  function anotarError(e) {
    errorEjecucion = String(e && e.message ? e.message : e).substring(0, 200);
  }

  function esc(s) {
    if (s === null || s === undefined) { return ''; }
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function px(n) { return (Math.round(n * 100) / 100) + 'px'; }
  function dos(n) { return (n < 10 ? '0' : '') + n; }

  function xhr(metodo, url, cuerpo, cb) {
    var x, terminado = false, temporizador;
    function fin(estado, texto) {
      if (terminado) { return; }
      terminado = true;
      clearTimeout(temporizador);
      if (cb) { cb(estado, texto); }
    }
    try {
      x = new XMLHttpRequest();
      x.open(metodo, url, true);
      if (cuerpo !== null) { x.setRequestHeader('Content-Type', 'application/json'); }
      x.onreadystatechange = function () {
        if (x.readyState === 4) { fin(x.status, x.responseText); }
      };
      // abort() a mano: xhr.timeout no existe en todos los televisores.
      temporizador = setTimeout(function () {
        try { x.abort(); } catch (e) { /* ya cerrada */ }
        fin(0, '');
      }, TIEMPO_XHR);
      x.send(cuerpo === null ? null : JSON.stringify(cuerpo));
    } catch (e) {
      fin(0, '');
    }
  }

  function parsear(texto) {
    try { return JSON.parse(texto); } catch (e) { return null; }
  }

  function lista(v) { return Object.prototype.toString.call(v) === '[object Array]' ? v : []; }

  // Solo http(s), rutas locales e imágenes en línea. Rutas relativas del editor (logos/x.svg) → absolutas.
  function urlSegura(url) {
    var s;
    if (!url) { return ''; }
    s = String(url).replace(/[\r\n]/g, '');
    if (/^https?:\/\//i.test(s) || /^data:image\//i.test(s)) { return s; }
    if (/^[a-z][a-z0-9+.\-]*:/i.test(s) || s.indexOf('//') === 0) { return ''; }
    return s.charAt(0) === '/' ? s : '/' + s;
  }

  function cssUrl(url) {
    return 'url("' + url.replace(/\\/g, '%5C').replace(/"/g, '%22') + '")';
  }

  // ── Audio: campana en wav, sin WebAudio ───────────────────────────────────
  function crearAudio(src) {
    var a = null;
    try {
      a = document.createElement('audio');
      if (!a || !a.play) { return null; }
      a.preload = 'auto';
      a.src = src;
      on(a, 'playing', function () {
        if (!audioDesbloqueado) { audioDesbloqueado = true; }
      });
    } catch (e) { return null; }
    return a;
  }

  function reproducir(a) {
    var r;
    if (!a) { audioDesbloqueado = false; return; }
    try {
      try { a.currentTime = 0; } catch (e1) { /* aún sin datos */ }
      a.volume = volumen / 100;
      r = a.play();
      // Corchetes: "catch" es palabra reservada para los motores más viejos.
      if (r && r.then) { r['catch'](function () { audioDesbloqueado = false; }); }
    } catch (e2) {
      audioDesbloqueado = false;
    }
  }

  // Suena un wav silencioso: el navegador lo trata como audio audible, así que dice la verdad sobre el bloqueo.
  function probarAudio() {
    reproducir(silencio);
  }

  function sonarCampana() {
    if (silenciado || !sonido) { return; }
    reproducir(campana);
  }

  // ── Medidas ───────────────────────────────────────────────────────────────
  function medir() {
    var d = document.documentElement;
    var w = window.innerWidth || d.clientWidth || lienzo.offsetWidth;
    var h = window.innerHeight || d.clientHeight || lienzo.offsetHeight;
    if (w === ancho && h === alto) { return false; }
    ancho = w; alto = h;
    u = h / 100;            // El --u del editor: 1 % de la altura del lienzo.
    return true;
  }

  function tam(b, n) {
    var t = b.estilo && b.estilo.tamano;
    return u * (t || n);
  }

  function prop(b, clave, defecto) {
    var v = b.props ? b.props[clave] : undefined;
    return v === undefined || v === null || v === '' ? defecto : v;
  }

  // ── Diseño y guion ────────────────────────────────────────────────────────
  function aplicarDiseno(d, forzar) {
    var vistas, gp, i, firma, mapa = {}, buenos = [];
    if (!d || !d.guion || !lista(d.guion.pasos).length || !lista(d.vistas).length) {
      d = null;
    }
    firma = d ? String(d.firma || JSON.stringify(d)) + '|' + d.guion.pasos.length : '';
    if (firma === firmaActual && !forzar) { return; }
    firmaActual = firma;
    diseno = d;
    if (d) {
      vistas = d.vistas;
      for (i = 0; i < vistas.length; i++) { if (vistas[i] && vistas[i].bloques) { mapa[vistas[i].id] = vistas[i]; } }
      gp = d.guion.pasos;
      for (i = 0; i < gp.length; i++) { if (mapa[gp[i].vista_id]) { buenos.push(gp[i]); } }
    }
    vistasPorId = mapa;
    pasos = buenos;
    paso = 0;
    pasoHasta = pasos.length > 1 ? ahora() + segundosPaso(0) * 1000 : 0;
    vistaPintada = null;
    sucio = true;
  }

  function segundosPaso(i) {
    return Math.max(3, Number(pasos[i].duracion_seg) || 0);
  }

  function vistaDelPaso() {
    return pasos.length ? vistasPorId[pasos[paso].vista_id] : PLANTILLA;
  }

  function tieneTurno(v) {
    var i, b = v.bloques;
    for (i = 0; i < b.length; i++) { if (b[i].tipo === 'TURNO_LLAMADO') { return true; } }
    return false;
  }

  function vistaActiva() {
    if (llamado && llamadoVista) { return llamadoVista; }
    return vistaDelPaso();
  }

  // ── Llamado ───────────────────────────────────────────────────────────────
  // id + número de llamadas: «volver a llamar» al mismo turno también suena.
  function claveTurno(t) { return String(t.id) + '|' + (t.llamadas === undefined || t.llamadas === null ? '' : t.llamadas); }

  function revisarLlamado() {
    var nuevo = null, mapa = {}, i, primero = enCurso[0];
    if (!primerSondeo && primero && primero.estado === 'LLAMADO' && !cantados[claveTurno(primero)]) { nuevo = primero; }
    for (i = 0; i < enCurso.length; i++) { mapa[claveTurno(enCurso[i])] = 1; }
    cantados = mapa;
    primerSondeo = false;
    if (nuevo) { cantar(nuevo); }
  }

  function cantar(t) {
    var g = diseno ? diseno.guion : null, seg = SEG_LLAMADO, v = null;
    if (g) {
      if (g.al_llamar_seg) { seg = Math.max(3, Number(g.al_llamar_seg) || SEG_LLAMADO); }
      if (g.al_llamar_vista_id && vistasPorId[g.al_llamar_vista_id]) { v = vistasPorId[g.al_llamar_vista_id]; }
    }
    if (!v) { v = tieneTurno(vistaDelPaso()) ? vistaDelPaso() : VISTA_LLAMADO; }
    llamado = t;
    llamadoVista = v;
    llamadoHasta = ahora() + seg * 1000;
    sucio = true;
    sonarCampana();
  }

  function terminarLlamado() {
    llamado = null;
    llamadoVista = null;
    if (pasos.length > 1) { pasoHasta = ahora() + segundosPaso(paso) * 1000; }
    sucio = true;
  }

  // ── Publicidad ────────────────────────────────────────────────────────────
  function puedeVideo(p) {
    var v;
    try {
      v = document.createElement('video');
      return !!(v.canPlayType && v.canPlayType(p.mime || 'video/mp4'));
    } catch (e) { return false; }
  }

  function urlPieza(p) {
    if (p.url) { return urlSegura(p.url); }
    return p.archivo_nombre ? BASE + '/media/' + encodeURIComponent(p.id) + '/archivo' : '';
  }

  function soportaPieza(p) {
    if (p.tipo === 'TEXTO') { return true; }
    if (p.tipo === 'IMAGEN') { return !!urlPieza(p); }
    if (p.tipo === 'VIDEO') { return !!urlPieza(p) && puedeVideo(p); }
    return false;
  }

  function crudasDe(b) {
    var pid = b.props ? b.props.playlist_id : null, pl = diseno ? diseno.playlists : null;
    return pid ? lista(pl ? pl[pid] : null) : piezas;
  }

  function piezasDe(b) {
    var l = crudasDe(b), r = [], i, p, t = ahora();
    for (i = 0; i < l.length; i++) {
      p = l[i];
      if (!p || p.es_cama || p.intervalo_min || !soportaPieza(p)) { continue; }
      if (piezasFallidas[p.id] && t - piezasFallidas[p.id] < MS_REINTENTO_PIEZA) { continue; }
      r.push(p);
    }
    return r;
  }

  function duracionPieza(p) {
    var d = Number(p.duracion_seg) || 0;
    // Un video avisa al terminar; este plazo es solo el seguro por si no lo hace.
    return (p.tipo === 'VIDEO' ? Math.max(5, d) + 15 : Math.max(3, d)) * 1000;
  }

  function estadoDe(b) {
    if (!estadoPub[b.id]) { estadoPub[b.id] = { i: 0, inicio: 0, espera: 0, id: null }; }
    return estadoPub[b.id];
  }

  function emitir(p, inicio) {
    if (!codigo) { return; }
    xhr('POST', BASE + '/pantalla/' + encodeURIComponent(codigo) + '/emision',
      { media_id: p.id, segundos: Math.round((ahora() - inicio) / 1000) }, null);
  }

  function marcarFallo(p, url) {
    if (p) { piezasFallidas[p.id] = ahora(); }
    if (url) { faltantes[url] = 1; }
    sucio = true;
  }

  function siguientePieza(celda, huboError) {
    var b = celda.b, st = estadoDe(b), l, p;
    p = celda.pieza;
    if (p && !huboError && !piezasFallidas[p.id]) { emitir(p, st.inicio); }
    l = piezasDe(b);
    st.i = l.length ? (st.i + 1) % l.length : 0;
    st.inicio = 0;     // El pintor la arranca.
    celda.html = null; // Fuerza repintar, también al repetir un único video.
    liberarVideo(celda);
    sucio = true;
  }

  function moverPublicidad() {
    var i, c, st;
    for (i = 0; i < celdas.length; i++) {
      c = celdas[i];
      if (c.b.tipo !== 'PUBLICIDAD' || !c.pieza) { continue; }
      st = estadoDe(c.b);
      if (st.inicio && ahora() - st.inicio >= st.espera) { siguientePieza(c, false); }
    }
  }

  function vigilarImagen(url, pieza) {
    var img;
    if (imagenes[url]) {
      if (imagenes[url] === 'mal') { marcarFallo(pieza, url); }
      return;
    }
    imagenes[url] = 'cargando';
    img = new Image();
    img.onload = function () { imagenes[url] = 'ok'; delete faltantes[url]; };
    img.onerror = function () { imagenes[url] = 'mal'; marcarFallo(pieza, url); };
    img.src = url;
  }

  function divImagen(url, ajuste) {
    var tam = ajuste === 'CUBRIR' ? 'cover' : (ajuste === 'ESTIRAR' ? '100% 100%' : 'contain');
    return '<div class="imagen" style="background-image:' + esc(cssUrl(url)) + ';-webkit-background-size:' + tam + ';background-size:' + tam + '"></div>';
  }

  function htmlPublicidad(celda) {
    var b = celda.b, l = piezasDe(b), st = estadoDe(b), p, h = '', i, url, lado;
    if (!l.length) { celda.pieza = null; return ''; }
    if (st.i >= l.length) { st.i = 0; }
    p = l[st.i];
    celda.pieza = p;
    if (!st.inicio || st.id !== p.id) { st.inicio = ahora(); st.espera = duracionPieza(p); st.id = p.id; }
    url = urlPieza(p);
    if (p.tipo === 'IMAGEN') {
      h = divImagen(url, p.ajuste);
      vigilarImagen(url, p);
    } else if (p.tipo === 'VIDEO') {
      h = '<video class="video" src="' + esc(url) + '" autoplay playsinline webkit-playsinline></video>';
    } else {
      h = '<div class="aviso"><div class="tabla"><div class="celda" style="padding:' + px(u * 4) + '">' +
        '<span class="aviso__titulo" style="font-size:' + px(u * 6) + '">' + esc(p.titulo) + '</span>' +
        '<span class="aviso__texto" style="font-size:' + px(u * 3.6) + ';margin-top:' + px(u * 1.4) + '">' + esc(p.descripcion) + '</span>' +
        '</div></div></div>';
    }
    if (l.length > 1) {
      lado = px(u);
      h += '<div class="puntos" style="bottom:' + px(u * 1.2) + '">';
      for (i = 0; i < l.length; i++) {
        h += '<i' + (i === st.i ? ' class="on"' : '') + ' style="width:' + lado + ';height:' + lado + ';margin:0 ' + px(u * 0.3) + ';border-radius:' + lado + '"></i>';
      }
      h += '</div>';
    }
    // La pieza va en la firma: dos piezas con el mismo aspecto igual cambian de elemento.
    return h + '<!--' + esc(p.id) + '-->';
  }

  function liberarVideo(celda) {
    var v = celda.video;
    celda.video = null;
    if (!v) { return; }
    try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) { /* ya no importa */ }
  }

  function prepararVideo(celda) {
    var v = celda.el.getElementsByTagName('video')[0], p = celda.pieza, url, r;
    celda.video = v || null;
    if (!v || !p) { return; }
    url = urlPieza(p);
    v.muted = silenciado || !!p.silenciado || !audioDesbloqueado;
    v.volume = volumen / 100;
    on(v, 'ended', function () { if (celda.video === v) { delete faltantes[url]; siguientePieza(celda, false); } });
    on(v, 'error', function () {
      if (celda.video !== v) { return; }
      marcarFallo(p, url);
      siguientePieza(celda, true);
    });
    try {
      r = v.play();
      if (r && r.then) {
        r['catch'](function () {
          // Con audio bloqueado se intenta en silencio; la pantalla no se queda quieta.
          if (celda.video !== v) { return; }
          v.muted = true;
          try { v.play(); } catch (e2) { /* lo cubre el seguro de duración */ }
        });
      }
    } catch (e) { /* lo cubre el seguro de duración */ }
  }

  // ── Bloques ───────────────────────────────────────────────────────────────
  function centrado(interior, clases) {
    return '<div class="tabla"><div class="celda' + (clases ? ' ' + clases : '') + '">' + interior + '</div></div>';
  }

  function textoFs(clase, fs, texto, extra) {
    return '<span class="' + clase + '" style="font-size:' + px(fs) + (extra ? ';' + extra : '') + '">' + esc(texto) + '</span>';
  }

  function htmlReloj(b) {
    var d = new Date(), t = tam(b, 4.2), h = d.getHours(), hora, r;
    if (String(prop(b, 'formato', '24h')) === '12h') {
      hora = (h % 12 || 12) + ':' + dos(d.getMinutes()) + (h < 12 ? ' a. m.' : ' p. m.');
    } else {
      hora = dos(h) + ':' + dos(d.getMinutes());
    }
    r = textoFs('reloj__hora', t, hora);
    if (prop(b, 'mostrar_fecha', true)) {
      r += textoFs('reloj__fecha', t * 0.45, DIAS[d.getDay()] + ' ' + d.getDate() + ' ' + MESES[d.getMonth()], 'margin-top:' + px(u * 0.4));
    }
    return centrado(r);
  }

  function htmlTurno(b) {
    var t = llamado || enCurso[0] || null, fs = tam(b, 15), r;
    if (!t) { return centrado(textoFs('llamado__eti vacio', fs * 0.16, prop(b, 'vacio', 'Tome su turno y espere a ser llamado')), 'centro'); }
    r = textoFs('llamado__eti', fs * 0.16, llamado ? prop(b, 'etiqueta', 'Turno') : 'Atendiendo');
    r += textoFs('llamado__codigo', fs, t.codigo, 'margin-top:' + px(u * 0.5));
    r += '<span class="llamado__punto" style="font-size:' + px(fs * 0.34) + ';margin-top:' + px(u * 0.5) + '">&rarr; ' + esc(t.punto_nombre || t.area_nombre || '') + '</span>';
    if (prop(b, 'mostrar_area', true) && t.area_nombre && t.punto_nombre) {
      r += textoFs('llamado__sub', fs * 0.18, t.area_nombre + (t.area_referencia ? ' · ' + t.area_referencia : ''), 'margin-top:' + px(u * 0.5));
    }
    if (prop(b, 'mostrar_nombre', true) && t.nombre) {
      r += textoFs('llamado__sub llamado__nombre', fs * 0.18, t.nombre, 'margin-top:' + px(u * 0.5));
    }
    return centrado(r, 'centro');
  }

  function htmlLista(b, turnos, tituloDefecto, vacio) {
    var fs = tam(b, 3.6), max = Math.max(1, Number(prop(b, 'max', 6)) || 6), i, t, der;
    var filaEst = 'padding:' + px(u * 0.8) + ' ' + px(u * 1.1) + ';margin-bottom:' + px(u * 0.7) + ';border-radius:' + px(u * 1.2);
    var r = textoFs('lista__titulo', fs * 0.55, prop(b, 'titulo', tituloDefecto), 'margin-bottom:' + px(u * 0.6));
    for (i = 0; i < turnos.length && i < max; i++) {
      t = turnos[i];
      der = '';
      if (b.tipo === 'LISTA_ATENCION') {
        der = '<span class="fila__der fila__punto">' + esc(t.punto_nombre) + '</span>';
      } else if (prop(b, 'mostrar_servicio', true)) {
        der = '<span class="fila__der fila__srv">' + esc(t.servicio_nombre) + '</span>';
      }
      r += '<div class="fila' + (b.tipo === 'LISTA_ATENCION' && t.estado === 'LLAMADO' ? ' fila--llamado' : '') + '" style="font-size:' + px(fs) + ';' + filaEst + '">' +
        der + '<span class="fila__codigo">' + esc(t.codigo) + '</span></div>';
    }
    if (!turnos.length) {
      r += '<div class="fila fila--nada" style="font-size:' + px(fs * 0.55) + ';' + filaEst + '">' + esc(vacio) + '</div>';
    }
    return r;
  }

  function htmlBloque(celda) {
    var b = celda.b;
    switch (b.tipo) {
      case 'OFICINA': return centrado('<div class="linea" style="font-size:' + px(tam(b, 2.6)) + '">' + esc(prop(b, 'texto', '') || oficinaNombre) + '</div>');
      case 'RELOJ': return htmlReloj(b);
      case 'TURNO_LLAMADO': return htmlTurno(b);
      case 'LISTA_ATENCION': return htmlLista(b, enCurso, 'En atención', '—');
      case 'LISTA_ESPERA': return htmlLista(b, enEspera, 'Siguientes', 'Nadie en espera');
      case 'PUBLICIDAD': return htmlPublicidad(celda);
      case 'TEXTO':
        if (prop(b, 'marquesina', false)) {
          return centrado('<div class="marquesina" style="font-size:' + px(tam(b, 3.2)) + '"><span>' + esc(prop(b, 'texto', '')) + '</span></div>');
        }
        return centrado('<div class="texto" style="font-size:' + px(tam(b, 3.2)) + '">' + esc(prop(b, 'texto', '')) + '</div>');
      case 'IMAGEN': return htmlImagen(b, '');
      case 'LOGO': return htmlImagen(b, 'logos/logo_alianza.svg');
      default: return ''; // CROQUIS, QR, NOTIFICACIONES…: en blanco; el latido lo reporta.
    }
  }

  function htmlImagen(b, defecto) {
    var url = urlSegura(prop(b, 'url', defecto));
    if (!url) { return ''; }
    vigilarImagen(url, null);
    return divImagen(url, b.props ? b.props.ajuste : null);
  }

  function aplicarEstilo(el, b) {
    var e = b.estilo || {}, s = el.style;
    s.left = (Number(b.x) || 0) + '%';
    s.top = (Number(b.y) || 0) + '%';
    s.width = (Number(b.w) || 0) + '%';
    s.height = (Number(b.h) || 0) + '%';
    s.zIndex = String(b.z === undefined || b.z === null ? 1 : b.z);
    if (e.fondo) { s.background = e.fondo; }
    if (e.color) { s.color = e.color; }
    if (e.radio) { s.borderRadius = px(u * e.radio); }
    if (e.relleno) { s.padding = px(u * e.relleno); }
    if (e.opacidad !== undefined && e.opacidad !== null && e.opacidad !== 1) { s.opacity = String(e.opacidad); }
    if (e.sombra) { s.boxShadow = '0 ' + px(u * 0.6) + ' ' + px(u * 2.4) + ' rgba(0,0,0,.35)'; }
    if (e.borde) { s.border = px(u * 0.25) + ' solid ' + e.borde; }
    if (e.alinear) {
      s.textAlign = e.alinear === 'centro' || e.alinear === 'center' ? 'center' : (e.alinear === 'derecha' || e.alinear === 'right' ? 'right' : 'left');
    }
    if (e.negrita !== undefined && e.negrita !== null) { s.fontWeight = e.negrita ? '800' : '500'; }
  }

  function aplicarFondo(v) {
    var f = v.fondo, s = lienzo.style, a, c1, c2, url;
    s.background = '#0B1020';
    if (!f) { return; }
    if (f.tipo === 'DEGRADADO') {
      a = f.angulo === undefined || f.angulo === null ? 135 : Number(f.angulo);
      c1 = f.color || '#0B1020';
      c2 = f.color2 || '#1E293B';
      s.background = c1; // Si el TV no entiende ningún degradado, queda el color.
      s.background = '-webkit-linear-gradient(' + (90 - a) + 'deg, ' + c1 + ', ' + c2 + ')';
      s.background = 'linear-gradient(' + a + 'deg, ' + c1 + ', ' + c2 + ')';
    } else if (f.tipo === 'IMAGEN' && urlSegura(f.url)) {
      url = urlSegura(f.url);
      s.background = f.color || '#000';
      s.backgroundImage = cssUrl(url);
      s.backgroundPosition = 'center center';
      s.backgroundRepeat = 'no-repeat';
      s.backgroundSize = f.ajuste === 'CONTENER' ? 'contain' : 'cover';
      vigilarImagen(url, null);
    } else if (f.color) {
      s.background = f.color;
    }
  }

  function pararMarquesinas() {
    marquesinas = [];
    if (tempMarquesina) { clearInterval(tempMarquesina); tempMarquesina = null; }
  }

  function moverMarquesinas() {
    var i, m;
    for (i = 0; i < marquesinas.length; i++) {
      m = marquesinas[i];
      m.x -= m.paso;
      if (m.x < -m.span.offsetWidth) { m.x = m.caja.offsetWidth; }
      m.span.style.left = Math.round(m.x) + 'px';
    }
  }

  // Misma velocidad que el editor: cruza caja + texto en la duración de vr-marquesina.
  function prepararMarquesina(celda) {
    var cajas = celda.el.getElementsByTagName('div'), caja = null, i, span, v, seg;
    for (i = 0; i < cajas.length; i++) { if (cajas[i].className === 'marquesina') { caja = cajas[i]; } }
    for (i = marquesinas.length - 1; i >= 0; i--) { if (marquesinas[i].celda === celda) { marquesinas.splice(i, 1); } }
    if (!caja) { return; }
    span = caja.getElementsByTagName('span')[0];
    v = Number(prop(celda.b, 'velocidad', 20)) || 20;
    seg = Math.max(4, 60 - Math.min(55, v));
    marquesinas.push({ celda: celda, caja: caja, span: span, x: caja.offsetWidth, paso: (caja.offsetWidth + span.offsetWidth) / (seg * 20) });
    if (!tempMarquesina) { tempMarquesina = setInterval(moverMarquesinas, 50); }
  }

  function reconstruir(v) {
    var ordenados = [], i, el, b, c;
    for (i = 0; i < celdas.length; i++) { liberarVideo(celdas[i]); }
    pararMarquesinas();
    celdas = [];
    lienzo.innerHTML = '';
    aplicarFondo(v);
    lienzo.setAttribute('data-vista', v.marca || String(v.id));
    for (i = 0; i < v.bloques.length; i++) { ordenados.push(v.bloques[i]); }
    ordenados.sort(function (x, y) { return (Number(x.z) || 0) - (Number(y.z) || 0); });
    for (i = 0; i < ordenados.length; i++) {
      b = ordenados[i];
      el = document.createElement('div');
      el.className = 'bq';
      el.setAttribute('data-bloque', String(b.id));
      el.setAttribute('data-tipo', String(b.tipo));
      c = { b: b, el: el, html: null, pieza: null, video: null };
      try {
        aplicarEstilo(el, b);
      } catch (e) { anotarError(e); }
      if (b.tipo === 'PUBLICIDAD') { estadoDe(b).inicio = 0; }
      lienzo.appendChild(el);
      celdas.push(c);
    }
    vistaPintada = v;
  }

  function pintarCelda(c) {
    var h = htmlBloque(c);
    if (h === c.html) { return; }
    c.html = h;
    if (c.b.tipo === 'PUBLICIDAD') { liberarVideo(c); }
    c.el.innerHTML = h;
    if (c.b.tipo === 'PUBLICIDAD') { prepararVideo(c); }
    if (c.b.tipo === 'TEXTO') { prepararMarquesina(c); }
  }

  function pintar() {
    var v = vistaActiva(), i;
    if (v !== vistaPintada) { reconstruir(v); }
    for (i = 0; i < celdas.length; i++) {
      try { pintarCelda(celdas[i]); } catch (e) { anotarError(e); } // Un bloque malo no tumba a los demás.
    }
  }

  // ── Reloj interno ─────────────────────────────────────────────────────────
  function tic() {
    var t = ahora(), seg = Math.floor(t / 1000);
    try {
      if (medir()) {
        vistaPintada = null;
        sucio = true;
        if (!codigo) { mostrarEmparejamiento(); }
      }
      if (llamado && t >= llamadoHasta) { terminarLlamado(); }
      if (!llamado && pasos.length > 1 && pasoHasta && t >= pasoHasta) {
        paso = (paso + 1) % pasos.length;
        pasoHasta = t + segundosPaso(paso) * 1000;
        sucio = true;
      }
      if (identificarHasta && t >= identificarHasta) {
        identificarHasta = 0;
        capaIdentificar.style.display = 'none';
      }
      moverPublicidad();
      if (sucio || seg !== ultimoSegundo) {
        ultimoSegundo = seg;
        sucio = false;
        if (codigo) { pintar(); }
      }
    } catch (e) { anotarError(e); }
  }

  // ── Copia local: nunca guarda la cola, que puede traer nombres de personas ─
  function guardarCopia(d) {
    var s = JSON.stringify({ oficina_nombre: d.oficina_nombre, nombre: d.nombre, sonido: d.sonido, avisos: d.avisos, piezas: d.piezas, diseno: d.diseno });
    if (s !== ultimaCopia) {
      ultimaCopia = s;
      escribir(K_COPIA + codigo, s);
    }
  }

  function cargarCopia() {
    var t = leer(K_COPIA + codigo), d = t ? parsear(t) : null;
    if (!d) { return; }
    ultimaCopia = t;
    tomarContenido(d);
  }

  function tomarContenido(d) {
    oficinaNombre = d.oficina_nombre || '';
    if (d.nombre) { nombrePantalla = d.nombre; }
    sonido = d.sonido !== false;
    piezas = lista(d.piezas);
    aplicarDiseno(d.diseno || null, false);
  }

  function mostrarSinRed(si) {
    if (si === sinRed) { return; }
    sinRed = si;
    capaAviso.style.display = si ? 'block' : 'none';
    if (si) {
      // §6.4: conserva diseño y media; la cola se muestra vacía.
      enCurso = [];
      enEspera = [];
      llamado = null;
      llamadoVista = null;
    } else {
      // Volvió la red: lo que faltaba se reintenta.
      imagenes = {};
      faltantes = {};
      piezasFallidas = {};
    }
    sucio = true;
  }

  // ── Sondeo de la pantalla ─────────────────────────────────────────────────
  function sondearPantalla(fin) {
    var c = codigo;
    xhr('GET', BASE + '/pantalla/' + encodeURIComponent(c), null, function (estado, texto) {
      var d;
      if (c !== codigo) { fin(); return; }
      if (estado === 404) {
        // 3 × 404: desasignada o borrada. Solo se olvida la asignación.
        cuatrocientos++;
        fallos = 0;
        huboRespuesta = true;
        mostrarSinRed(false);
        if (cuatrocientos >= 3) { volverAEmparejar(); }
        fin();
        return;
      }
      d = estado >= 200 && estado < 300 ? parsear(texto) : null;
      if (!d) {
        fallos++;
        if (fallos >= FALLOS_PARA_SIN_RED || !huboRespuesta) { mostrarSinRed(true); }
        fin();
        return;
      }
      fallos = 0;
      cuatrocientos = 0;
      huboRespuesta = true;
      mostrarSinRed(false);
      tomarContenido(d);
      // Diseño nuevo: el monitor lo sabe ya, sin esperar el latido de 20 s (firma, bloques no soportados).
      if (firmaActual !== firmaLatida) { firmaLatida = firmaActual; latidoPronto = true; }
      enCurso = lista(d.en_curso);
      enEspera = lista(d.en_espera);
      guardarCopia(d);
      revisarLlamado();
      sucio = true;
      if (latidoPronto) { latidoPronto = false; setTimeout(function () { enviarLatido(null); }, 600); } // Tras pintar.
      fin();
    });
  }

  function volverAEmparejar() {
    borrar(K_CODIGO);
    codigo = null;
    cuatrocientos = 0;
    fallos = 0;
    huboRespuesta = false;
    primerSondeo = true;
    llamado = null;
    llamadoVista = null;
    enCurso = [];
    enEspera = [];
    mostrarSinRed(false);
    mostrarEmparejamiento();
  }

  // ── Emparejamiento ────────────────────────────────────────────────────────
  function mostrarEmparejamiento() {
    var host = window.location.host || window.location.hostname || '';
    var c = codigoEmparejamiento;
    capaEmparejar.innerHTML = centrado(
      (c ? textoFs('emp__codigo', u * 24, c) : textoFs('emp__eti', u * 5, 'Conectando con el nodo…')) +
      textoFs('emp__eti', u * 4, 'En Control Oficina › Pantallas, escriba este código', 'margin-top:' + px(u * 3)) +
      textoFs('emp__nodo', u * 3, 'Nodo: ' + host, 'margin-top:' + px(u * 2)), 'centro');
    capaEmparejar.style.display = 'block';
  }

  function sondearEmparejamiento(fin) {
    xhr('POST', BASE + '/reproductores/emparejar',
      { reproductor_id: reproductorId, tipo: tipo, version: VERSION, resolucion: ancho + 'x' + alto },
      function (estado, texto) {
        var d = estado >= 200 && estado < 300 ? parsear(texto) : null;
        if (codigo) { fin(); return; }
        if (!d) {
          capaAviso.style.display = 'block';
          sinRed = true;
          mostrarEmparejamiento();
          fin();
          return;
        }
        sinRed = false;
        capaAviso.style.display = 'none';
        if (d.estado === 'ASIGNADO' && d.codigo_pantalla) {
          nombrePantalla = d.nombre_pantalla || null;
          asignar(String(d.codigo_pantalla));
        } else {
          if (d.codigo_emparejamiento !== codigoEmparejamiento || capaEmparejar.style.display !== 'block') {
            codigoEmparejamiento = d.codigo_emparejamiento || null;
            mostrarEmparejamiento();
          }
        }
        fin();
      });
  }

  function asignar(c) {
    codigo = c;
    escribir(K_CODIGO, c);
    capaEmparejar.style.display = 'none';
    capaEmparejar.innerHTML = '';
    firmaActual = '';
    aplicarDiseno(null, true);
    ultimaCopia = '';
    cargarCopia();
    sucio = true;
    intentarCompleto();
    enviarLatido(null);
    sondearOtraVez = true; // Se llama desde el sondeo en curso: al terminar, pide la pantalla sin esperar 3 s.
  }

  // ?completo=1: la ruta Angular solo si responde; si no, se sigue en ES5.
  function intentarCompleto() {
    var ruta, c = codigo;
    if (params.completo !== '1' || intentoCompleto || !c) { return; }
    intentoCompleto = true;
    ruta = '/pantalla/' + encodeURIComponent(c);
    xhr('GET', ruta, null, function (estado, texto) {
      if (estado >= 200 && estado < 300 && texto) { window.location.replace(ruta); }
    });
  }

  // ── Bucles ────────────────────────────────────────────────────────────────
  function sondear() {
    if (sondeando) { sondearOtraVez = true; return; }
    sondeando = true;
    function fin() {
      sondeando = false;
      if (sondearOtraVez) { sondearOtraVez = false; sondear(); }
    }
    try {
      if (codigo) { sondearPantalla(fin); } else { sondearEmparejamiento(fin); }
    } catch (e) { anotarError(e); fin(); }
  }

  function erroresContenido() {
    var tipos = {}, omit = {}, r = [], nombres = [], k, i, j, vs, bs, l;
    vs = diseno ? lista(diseno.vistas) : [];
    for (i = 0; i < vs.length; i++) {
      bs = lista(vs[i] && vs[i].bloques);
      for (j = 0; j < bs.length; j++) {
        if (!SOPORTADOS[bs[j].tipo]) { tipos[bs[j].tipo] = 1; }
        if (bs[j].tipo === 'PUBLICIDAD') {
          l = crudasDe(bs[j]);
          for (k = 0; k < l.length; k++) {
            if (l[k] && !l[k].es_cama && !l[k].intervalo_min && !soportaPieza(l[k])) { omit[l[k].tipo] = 1; }
          }
        }
      }
    }
    for (k in tipos) { if (tipos.hasOwnProperty(k)) { nombres.push(k); } }
    if (nombres.length) { r.push('Bloques no soportados: ' + nombres.sort().join(', ')); }
    nombres = [];
    for (k in omit) { if (omit.hasOwnProperty(k)) { nombres.push(k); } }
    if (nombres.length) { r.push('Piezas omitidas: ' + nombres.sort().join(', ')); }
    return r;
  }

  function contar(o) {
    var n = 0, k;
    for (k in o) { if (o.hasOwnProperty(k)) { n++; } }
    return n;
  }

  function cuerpoLatido(acuses) {
    var v = vistaPintada, errores = erroresContenido(), p = null, i;
    for (i = 0; i < celdas.length; i++) { if (celdas[i].b.tipo === 'PUBLICIDAD' && celdas[i].pieza) { p = celdas[i].pieza; break; } }
    if (errorEjecucion) { errores.unshift(errorEjecucion); }
    return {
      reproductor_id: reproductorId,
      tipo: tipo,
      version: VERSION,
      resolucion: ancho + 'x' + alto,
      vista_id: v && v.id ? v.id : null,
      guion_id: diseno && diseno.guion && diseno.guion.id ? diseno.guion.id : null,
      paso: pasos.length ? paso : null,
      pieza_id: p ? p.id : null,
      pieza_nombre: p ? (p.titulo || null) : null,
      volumen: silenciado ? 0 : volumen,
      audio_desbloqueado: audioDesbloqueado,
      modo: 'NODO',
      firma_diseno: diseno ? (diseno.firma || null) : null,
      media_faltante: contar(faltantes),
      ultimo_error: errores.length ? errores.join(' | ').substring(0, 500) : null,
      comandos_ok: acuses
    };
  }

  function enviarLatido(cb) {
    var acuses, c = codigo;
    if (!c) { if (cb) { cb(false); } return; }
    acuses = acusesPendientes.slice(0);
    if (!audioDesbloqueado) { probarAudio(); }
    xhr('POST', BASE + '/pantalla/' + encodeURIComponent(c) + '/latido', cuerpoLatido(acuses), function (estado) {
      var ok = estado >= 200 && estado < 300, i, j;
      if (ok) {
        // Solo se quitan los que ya se enviaron: otro pudo llegar mientras tanto.
        for (i = 0; i < acuses.length; i++) {
          for (j = acusesPendientes.length - 1; j >= 0; j--) {
            if (acusesPendientes[j] === acuses[i]) { acusesPendientes.splice(j, 1); }
          }
        }
        errorEjecucion = null;
        if (recargaPendiente) { window.location.reload(); }
      }
      if (cb) { cb(ok); }
    });
  }

  function identificar(args) {
    capaIdentificar.innerHTML = centrado(textoFs('', u * 16, (args && args.nombre) || nombrePantalla || codigo), 'centro');
    capaIdentificar.style.display = 'block';
    identificarHasta = ahora() + SEG_IDENTIFICAR * 1000;
  }

  function aplicarVolumen() {
    var i;
    for (i = 0; i < celdas.length; i++) {
      if (celdas[i].video) { try { celdas[i].video.muted = silenciado || !!(celdas[i].pieza && celdas[i].pieza.silenciado) || !audioDesbloqueado; } catch (e) { /* sin control */ } }
    }
  }

  function ejecutarComando(c) {
    var a = c.args || {};
    switch (c.tipo) {
      case 'identificar': identificar(a); break;
      case 'recargar': recargaPendiente = true; break; // Recarga tras entregar el acuse; si no, se repetiría sin fin.
      case 'silenciar':
        silenciado = true;
        escribir(K_SILENCIO, '1');
        aplicarVolumen();
        break;
      case 'activar_audio':
        silenciado = false;
        borrar(K_SILENCIO);
        if (a.volumen !== undefined && a.volumen !== null) { volumen = Math.max(0, Math.min(100, Number(a.volumen) || 0)); }
        probarAudio();
        aplicarVolumen();
        break;
      case 'aplicar_diseno':
        firmaActual = '';
        sondear();
        break;
      default:
        errorEjecucion = 'Comando desconocido: ' + c.tipo;
    }
  }

  function sondearComandos(fin) {
    var c = codigo;
    if (!c) { fin(); return; }
    xhr('GET', BASE + '/pantalla/' + encodeURIComponent(c) + '/comandos?reproductor_id=' + encodeURIComponent(reproductorId), null, function (estado, texto) {
      var d = estado >= 200 && estado < 300 ? parsear(texto) : null, l, i, hubo = false;
      if (d && c === codigo) {
        l = lista(d.comandos);
        for (i = 0; i < l.length; i++) {
          if (!l[i] || !l[i].id) { continue; }
          if (!comandosVistos[l[i].id]) { // Se entrega hasta el acuse: no se ejecuta dos veces.
            comandosVistos[l[i].id] = 1;
            acusesPendientes.push(l[i].id);
            hubo = true;
            try { ejecutarComando(l[i]); } catch (e) { anotarError(e); }
          }
        }
      }
      if (hubo) { enviarLatido(null); } // El acuse no espera 20 s.
      fin();
    });
  }

  function bucle(fn, cada) {
    function otra() { setTimeout(function () { try { fn(otra); } catch (e) { anotarError(e); otra(); } }, cada); }
    otra();
  }

  // ── Arranque ──────────────────────────────────────────────────────────────
  window.onerror = function (m) { errorEjecucion = String(m).substring(0, 200); return false; };
  on(document, 'click', probarAudio);
  on(document, 'keydown', probarAudio);
  on(window, 'resize', function () { tic(); });

  medir();
  if (codigo) {
    cargarCopia();
    intentarCompleto();
  } else {
    mostrarEmparejamiento();
  }
  tic();
  sondear();
  probarAudio();
  setInterval(tic, 500);
  setInterval(sondear, CADA_SONDEO);
  bucle(sondearComandos, CADA_COMANDOS);
  setInterval(function () { enviarLatido(null); }, CADA_LATIDO);
  if (codigo) { enviarLatido(null); }
}());
