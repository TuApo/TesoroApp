package co.tuapo.reproductor;

/** Lo que se ve con el nodo caído. El kiosco nunca sugiere que puede dar un tiquete (plan §7). */
final class PaginaLocal {
    private PaginaLocal() {}

    static String html(boolean kiosco, String origen) {
        String titulo = kiosco ? "Pida su turno en recepción" : "Conectando con el nodo de oficina";
        String detalle = kiosco
                ? "Este equipo no está disponible en este momento."
                : "Reintentando automáticamente. Dirección: " + escapar(origen);
        return "<!doctype html><html><head><meta charset=\"utf-8\">"
                + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
                + "<title>Reproductor</title><style>"
                + "html,body{height:100%;margin:0;background:#101418;color:#fff;font-family:sans-serif}"
                + "body{display:table;width:100%}main{display:table-cell;vertical-align:middle;text-align:center;padding:5%}"
                + "h1{font-size:2.6em;font-weight:500;margin:0 0 .5em}p{font-size:1.3em;color:#9AA5B1;margin:0}"
                + "</style></head><body><main><h1>" + titulo + "</h1><p>" + detalle + "</p></main></body></html>";
    }

    static String escapar(String t) {
        return t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
                .replace("\"", "&quot;").replace("'", "&#39;");
    }
}
