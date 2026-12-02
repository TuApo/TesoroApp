#!/usr/bin/env python3
"""Nodo de oficina simulado para la prueba en emulador. Solo sirve lo que la APK pide del nodo:
/tv/, /kiosco/<codigo> y el archivo de media con Range. Registra todo en salida/nodo.log."""
import http.server, json, os, re, sys, threading, time

SALIDA = sys.argv[1]
MP4 = sys.argv[2]
ID = "11111111-2222-3333-4444-555555555555"
estado = {"media_caida": False, "recargar": 0, "saltar": 0}
candado = threading.Lock()

PAGINA = """<!doctype html><html><head><meta charset=utf-8><title>nodo falso</title></head>
<body style="background:#123;color:#fff;font-size:40px">
<h1 id=t>PAGINA DEL NODO</h1><video id=v width=640 autoplay playsinline src="/api/v1/public/turnos/media/%(id)s/archivo"></video>
<img src="http://10.0.2.2:8788/fuera-img" width=1 height=1>
<script>
function inf(o){o.href=location.href;o.t=Date.now();var x=new XMLHttpRequest();x.open('POST','/informe');x.send(JSON.stringify(o));}
var n=window.ReproductorNativo;
inf({ev:'carga',nativo:!!n,id:n&&n.reproductorId(),version:n&&n.version(),tipo:n&&n.tipo(),ua:navigator.userAgent});
var v=document.getElementById('v'),ultima=0,rec=0,sal=0;
['playing','error','stalled','ended'].forEach(function(e){v.addEventListener(e,function(){
  inf({ev:'video_'+e,src:v.currentSrc.slice(-30),muted:v.muted,paused:v.paused,codigo:v.error&&v.error.code,dur:v.duration});});});
setInterval(function(){
  inf({ev:'pulso',tiempo:v.currentTime,paused:v.paused,muted:v.muted,listo:v.readyState});
  var x=new XMLHttpRequest();x.open('GET','/orden');x.onload=function(){var o=JSON.parse(x.responseText);
    if(o.recargar>rec){rec=o.recargar;v.src='/api/v1/public/turnos/media/%(id)s/archivo?t='+Date.now();v.play();}
    if(o.saltar>sal){sal=o.saltar;v.currentTime=25;}
    if(o.salir){location.href='http://10.0.2.2:8788/fuera-nav';}
  };x.send();
},2000);
</script></body></html>""" % {"id": ID}

def log(linea):
    with candado:
        with open(os.path.join(SALIDA, "nodo.log"), "a") as f:
            f.write("%.1f %s\n" % (time.time(), linea))

class H(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass
    def _resp(self, cod, cuerpo=b"", tipo="text/plain", extra=None):
        self.send_response(cod)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(cuerpo)))
        for k, v in (extra or {}).items(): self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD": self.wfile.write(cuerpo)
    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0))
        cuerpo = self.rfile.read(n).decode("utf-8", "replace")
        if self.path == "/informe": log("INFORME " + cuerpo)
        self._resp(204)
    def do_HEAD(self): self.do_GET()
    def do_GET(self):
        p = self.path
        if self.server.server_port == 8788:
            log("ESCAPE " + p); return self._resp(200, b"fuera")
        if p.startswith("/control/"):
            if p == "/control/media_caida": estado["media_caida"] = True
            if p == "/control/recargar": estado["recargar"] += 1
            if p == "/control/saltar": estado["saltar"] += 1
            if p == "/control/salir": estado["salir"] = True
            if p == "/control/no_salir": estado.pop("salir", None)
            return self._resp(200, b"ok")
        if p == "/orden": return self._resp(200, json.dumps(estado).encode(), "application/json")
        if p.startswith("/tv/") or p.startswith("/kiosco/"):
            log("PAGINA " + p); return self._resp(200, PAGINA.encode(), "text/html; charset=utf-8")
        if "/media/" in p and "/archivo" in p:
            rango = self.headers.get("Range")
            log("MEDIA %s %s rango=%s caida=%s" % (self.command, p, rango, estado["media_caida"]))
            if estado["media_caida"]: return self._resp(503)
            datos = open(MP4, "rb").read()
            m = re.match(r"bytes=(\d+)-(\d*)", rango or "")
            base = {"Accept-Ranges": "bytes", "Last-Modified": "Mon, 02 Nov 2026 10:00:00 GMT"}
            if m:
                a = int(m.group(1)); b = int(m.group(2)) if m.group(2) else len(datos) - 1
                b = min(b, len(datos) - 1)
                base["Content-Range"] = "bytes %d-%d/%d" % (a, b, len(datos))
                return self._resp(206, datos[a:b + 1], "video/mp4", base)
            return self._resp(200, datos, "video/mp4", base)
        self._resp(404)

class S(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

for puerto in (8787, 8788):
    threading.Thread(target=S(("127.0.0.1", puerto), H).serve_forever, daemon=True).start()
log("ARRANQUE")
while True: time.sleep(3600)
