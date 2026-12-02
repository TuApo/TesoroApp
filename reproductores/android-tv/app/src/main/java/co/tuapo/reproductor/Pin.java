package co.tuapo.reproductor;

import java.security.MessageDigest;
import java.security.SecureRandom;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

/** PIN de salida del kiosco. Guarda solo un PBKDF2 con sal; HMAC-SHA1 porque es el único PRF
 *  disponible en todas las versiones desde Android 5 (SHA256 llega en la 8). */
final class Pin {
    private static final String ALG = "PBKDF2WithHmacSHA1";
    private static final int ITERACIONES = 60_000;
    private static final int BITS = 256;

    private Pin() {}

    static boolean formatoValido(String pin) {
        return pin != null && pin.matches("[0-9]{4,8}");
    }

    static String crearHash(String pin) {
        byte[] sal = new byte[16];
        new SecureRandom().nextBytes(sal);
        return "pbkdf2-sha1$" + ITERACIONES + "$" + hex(sal) + "$" + hex(derivar(pin, sal, ITERACIONES));
    }

    static boolean verificar(String pin, String guardado) {
        if (pin == null || guardado == null) return false;
        String[] p = guardado.split("\\$");
        if (p.length != 4 || !"pbkdf2-sha1".equals(p[0])) return false;
        try {
            int iter = Integer.parseInt(p[1]);
            return MessageDigest.isEqual(derivar(pin, deHex(p[2]), iter), deHex(p[3]));
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    /** Espera antes del siguiente intento según los fallos acumulados. Los 4 primeros no esperan. */
    static long esperaTrasFallosMs(int fallos) {
        if (fallos < 5) return 0;
        int exceso = Math.min(fallos - 5, 6);
        return 30_000L << exceso; // 30 s, 1 min, ... 32 min
    }

    private static byte[] derivar(String pin, byte[] sal, int iter) {
        try {
            PBEKeySpec spec = new PBEKeySpec(pin.toCharArray(), sal, iter, BITS);
            return SecretKeyFactory.getInstance(ALG).generateSecret(spec).getEncoded();
        } catch (java.security.GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String hex(byte[] b) {
        StringBuilder s = new StringBuilder(b.length * 2);
        for (byte x : b) s.append(String.format("%02x", x & 0xff));
        return s.toString();
    }

    private static byte[] deHex(String h) {
        if (h.length() % 2 != 0) throw new IllegalArgumentException("hex");
        byte[] r = new byte[h.length() / 2];
        for (int i = 0; i < r.length; i++) r[i] = (byte) Integer.parseInt(h.substring(i * 2, i * 2 + 2), 16);
        return r;
    }
}
