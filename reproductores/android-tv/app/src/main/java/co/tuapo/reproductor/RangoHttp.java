package co.tuapo.reproductor;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Traduce la cabecera Range a qué devolver. Rangos múltiples o mal formados se ignoran
 *  (RFC 9110 lo permite): se responde 200 con el archivo completo. */
final class RangoHttp {
    private static final Pattern UNO = Pattern.compile("^\\s*bytes\\s*=\\s*(\\d*)\\s*-\\s*(\\d*)\\s*$");

    final int estado;
    final long inicio;
    final long fin;      // inclusivo; -1 si no hay cuerpo
    final long total;

    private RangoHttp(int estado, long inicio, long fin, long total) {
        this.estado = estado;
        this.inicio = inicio;
        this.fin = fin;
        this.total = total;
    }

    static RangoHttp resolver(String cabecera, long total) {
        RangoHttp completo = total > 0 ? new RangoHttp(200, 0, total - 1, total) : new RangoHttp(200, 0, -1, 0);
        if (cabecera == null) return completo;
        Matcher m = UNO.matcher(cabecera);
        if (!m.matches()) return completo;
        String a = m.group(1);
        String b = m.group(2);
        if (a.isEmpty() && b.isEmpty()) return completo;
        try {
            if (a.isEmpty()) { // sufijo: los últimos N bytes
                long n = Long.parseLong(b);
                if (n == 0 || total == 0) return new RangoHttp(416, 0, -1, total);
                return new RangoHttp(206, Math.max(0, total - n), total - 1, total);
            }
            long ini = Long.parseLong(a);
            if (ini >= total) return new RangoHttp(416, 0, -1, total);
            long fin = b.isEmpty() ? total - 1 : Long.parseLong(b);
            if (fin < ini) return completo;
            return new RangoHttp(206, ini, Math.min(fin, total - 1), total);
        } catch (NumberFormatException e) {
            return completo;
        }
    }

    long longitud() {
        return fin < 0 ? 0 : fin - inicio + 1;
    }

    String contentRange() {
        if (estado == 206) return "bytes " + inicio + "-" + fin + "/" + total;
        if (estado == 416) return "bytes */" + total;
        return null;
    }

    String razon() {
        return estado == 206 ? "Partial Content" : estado == 416 ? "Range Not Satisfiable" : "OK";
    }
}
