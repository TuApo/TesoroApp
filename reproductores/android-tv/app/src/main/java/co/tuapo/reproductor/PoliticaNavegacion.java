package co.tuapo.reproductor;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Qué puede cargar el WebView. Todo lo que no se permite expresamente queda bloqueado. */
final class PoliticaNavegacion {
    private static final Pattern RUTA_MEDIA = Pattern.compile(
            "^[^?#]*?://[^/?#]+/api/v1/public/turnos/media/([A-Za-z0-9_-]{1,64})/archivo(?:[?#].*)?$");

    /** Marcos embebibles: solo reproductores. */
    private static final String[] MARCOS = {"youtube.com", "youtube-nocookie.com", "player.vimeo.com"};

    /** Lo que esos reproductores piden por dentro (siempre https). */
    private static final String[] RECURSOS = {
            "youtube.com", "youtube-nocookie.com", "ytimg.com", "googlevideo.com", "ggpht.com",
            "gstatic.com", "googleusercontent.com", "jnn-pa.googleapis.com",
            "vimeo.com", "vimeocdn.com", "vod-progressive.akamaized.net", "vod-adaptive.akamaized.net"
    };

    private final Origen nodo;

    PoliticaNavegacion(Origen nodo) {
        this.nodo = nodo;
    }

    boolean esDelNodo(String url) {
        return nodo.igualA(Origen.de(url));
    }

    /** El marco principal nunca sale del nodo. */
    boolean permiteNavegacionPrincipal(String url) {
        return esDelNodo(url);
    }

    boolean permiteSubmarco(String url) {
        if (url == null) return false;
        String u = url.toLowerCase(Locale.ROOT);
        if (u.equals("about:blank") || u.equals("about:srcdoc")) return true;
        return esDelNodo(url) || httpsEnLista(url, MARCOS);
    }

    boolean permiteSubrecurso(String url) {
        if (url == null) return false;
        String u = url.toLowerCase(Locale.ROOT);
        if (u.startsWith("data:") || u.startsWith("blob:") || u.startsWith("about:")) return true;
        return esDelNodo(url) || httpsEnLista(url, RECURSOS);
    }

    private static boolean httpsEnLista(String url, String[] lista) {
        Origen o = Origen.de(url);
        if (o == null || !"https".equals(o.esquema)) return false;
        for (String d : lista) {
            if (o.host.equals(d) || o.host.endsWith("." + d)) return true;
        }
        return false;
    }

    /** @return el id de media si la URL es el archivo de una pieza servida por este nodo. */
    String idMedia(String url) {
        if (!esDelNodo(url)) return null;
        Matcher m = RUTA_MEDIA.matcher(url);
        return m.matches() ? m.group(1) : null;
    }
}
