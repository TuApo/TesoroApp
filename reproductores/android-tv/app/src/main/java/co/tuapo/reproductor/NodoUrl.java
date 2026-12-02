package co.tuapo.reproductor;

import java.io.UnsupportedEncodingException;
import java.net.URLEncoder;
import java.util.Locale;
import java.util.regex.Pattern;

/** Dirección validada del nodo de oficina: siempre http(s)://host:puerto, sin ruta. */
final class NodoUrl {
    /** Texto de ejemplo; a propósito no valida, para obligar a escribir la IP real. */
    static final String POR_DEFECTO = "http://<ip>:8787";

    private static final Pattern FORMA = Pattern.compile(
            "^(https?)://(\\[[0-9a-fA-F:.]+\\]|[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?):(\\d{1,5})/?$");
    private static final Pattern CODIGO_KIOSCO = Pattern.compile("^[A-Za-z0-9_-]{1,64}$");
    private static final Pattern ETIQUETA_NUMERICA = Pattern.compile("^(0[xX][0-9a-fA-F]*|[0-9]+)$");
    private static final String[] SUFIJOS_LAN = {".local", ".lan", ".home.arpa", ".internal", ".intranet"};

    final String esquema;
    final String host;
    final int puerto;

    private NodoUrl(String esquema, String host, int puerto) {
        this.esquema = esquema;
        this.host = host;
        this.puerto = puerto;
    }

    /** @return la dirección, o null si no pasa la validación ({@link #errorDe} dice por qué). */
    static NodoUrl validar(String texto) {
        return errorDe(texto) == null ? construir(texto.trim()) : null;
    }

    /** @return mensaje para el instalador, o null si la dirección es válida. */
    static String errorDe(String texto) {
        if (texto == null || texto.trim().isEmpty()) return "Escriba la dirección del nodo.";
        String t = texto.trim();
        if (!FORMA.matcher(t).matches()) return "Use el formato http://ip:puerto, por ejemplo http://192.168.1.20:8787";
        if (Origen.de(t) == null) return "El puerto debe estar entre 1 y 65535."; // lo único que queda por rechazar
        NodoUrl n = construir(t);
        if (!hostBienFormado(n.host)) return "La dirección IP o el nombre del equipo no es válido.";
        if ("http".equals(n.esquema) && !esHostLan(n.host)) {
            return "http:// solo se permite en la red local. Para un host público use https://";
        }
        return null;
    }

    private static NodoUrl construir(String t) {
        Origen o = Origen.de(t);
        return new NodoUrl(o.esquema, o.host, o.puerto);
    }

    /** Chromium interpreta como IPv4 todo host cuya última etiqueta sea numérica (3232235777,
     *  0x7f.1): se exige el dotted-quad para que la validación y el WebView vean el mismo host. */
    private static boolean hostBienFormado(String host) {
        if (host.startsWith("[")) return true;
        String[] etiquetas = host.split("\\.", -1);
        for (String e : etiquetas) if (e.isEmpty()) return false;
        if (ETIQUETA_NUMERICA.matcher(etiquetas[etiquetas.length - 1]).matches()) return ipv4(host) != null;
        return true;
    }

    private static int[] ipv4(String host) {
        String[] p = host.split("\\.", -1);
        if (p.length != 4) return null;
        int[] r = new int[4];
        for (int i = 0; i < 4; i++) {
            if (!p[i].matches("[0-9]{1,3}") || (p[i].length() > 1 && p[i].charAt(0) == '0')) return null;
            r[i] = Integer.parseInt(p[i]);
            if (r[i] > 255) return null;
        }
        return r;
    }

    /** RFC 1918, enlace local, loopback, IPv6 ULA/enlace local y nombres que no resuelven en público. */
    static boolean esHostLan(String hostCrudo) {
        String host = hostCrudo.toLowerCase(Locale.ROOT);
        if (host.startsWith("[")) {
            String v6 = host.substring(1, host.length() - 1);
            return v6.equals("::1") || v6.startsWith("fc") || v6.startsWith("fd")
                    || v6.startsWith("fe8") || v6.startsWith("fe9") || v6.startsWith("fea") || v6.startsWith("feb");
        }
        int[] ip = ipv4(host);
        if (ip != null) {
            return ip[0] == 10 || ip[0] == 127
                    || (ip[0] == 172 && ip[1] >= 16 && ip[1] <= 31)
                    || (ip[0] == 192 && ip[1] == 168)
                    || (ip[0] == 169 && ip[1] == 254);
        }
        if (host.indexOf('.') < 0) return !ETIQUETA_NUMERICA.matcher(host).matches();
        for (String s : SUFIJOS_LAN) if (host.endsWith(s)) return !ETIQUETA_NUMERICA.matcher(host).matches();
        return false;
    }

    static boolean codigoKioscoValido(String codigo) {
        return codigo != null && CODIGO_KIOSCO.matcher(codigo).matches();
    }

    String origen() {
        return esquema + "://" + host + ":" + puerto;
    }

    Origen comoOrigen() {
        return new Origen(esquema, host, puerto);
    }

    String urlTv() {
        return origen() + "/tv/?tipo=ANDROID_TV&completo=1";
    }

    String urlKiosco(String codigo) {
        try {
            return origen() + "/kiosco/" + URLEncoder.encode(codigo, "UTF-8");
        } catch (UnsupportedEncodingException e) {
            throw new IllegalStateException(e);
        }
    }
}
