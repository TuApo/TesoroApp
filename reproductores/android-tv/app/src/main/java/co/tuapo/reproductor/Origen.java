package co.tuapo.reproductor;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Esquema, host y puerto de una URL ya normalizada por el WebView. No usa java.net.URI porque
 *  rechaza caracteres que Chromium sí deja pasar en la query (se bloquearía media legítima). */
final class Origen {
    private static final Pattern FORMA = Pattern.compile(
            "^([a-zA-Z][a-zA-Z0-9+.-]*)://(?:[^/?#@]*@)?(\\[[^\\]/?#]+\\]|[^/?#:]*)(?::(\\d{1,5}))?(?:[/?#].*)?$",
            Pattern.DOTALL);

    final String esquema;
    final String host;
    final int puerto;

    Origen(String esquema, String host, int puerto) {
        this.esquema = esquema;
        this.host = host;
        this.puerto = puerto;
    }

    /** @return null si la URL no es jerárquica o no se entiende: quien pregunta debe bloquear. */
    static Origen de(String url) {
        if (url == null) return null;
        Matcher m = FORMA.matcher(url);
        if (!m.matches()) return null;
        String esquema = m.group(1).toLowerCase(Locale.ROOT);
        String host = m.group(2).toLowerCase(Locale.ROOT);
        if (host.isEmpty()) return null;
        int puerto;
        if (m.group(3) != null) {
            puerto = Integer.parseInt(m.group(3));
            if (puerto < 1 || puerto > 65535) return null;
        } else if ("http".equals(esquema)) {
            puerto = 80;
        } else if ("https".equals(esquema)) {
            puerto = 443;
        } else {
            return null;
        }
        return new Origen(esquema, host, puerto);
    }

    boolean igualA(Origen o) {
        return o != null && esquema.equals(o.esquema) && host.equals(o.host) && puerto == o.puerto;
    }
}
