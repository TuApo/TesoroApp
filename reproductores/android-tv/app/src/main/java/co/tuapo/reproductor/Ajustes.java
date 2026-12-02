package co.tuapo.reproductor;

import android.content.Context;
import java.io.File;
import java.io.IOException;
import java.util.Properties;

/** Configuración del equipo, en archivo privado de la app (allowBackup=false). */
final class Ajustes {
    static final String MODO_TV = "TV";
    static final String MODO_KIOSCO = "KIOSCO";
    static final String ORI_AUTO = "AUTO";
    static final String ORI_HORIZONTAL = "HORIZONTAL";
    static final String ORI_VERTICAL = "VERTICAL";
    static final int CACHE_MB_DEFECTO = 1024;
    static final int CACHE_MB_MINIMO = 50;

    private final File archivo;
    private final Properties p;

    private Ajustes(File archivo) {
        this.archivo = archivo;
        this.p = Almacen.leer(archivo);
    }

    static Ajustes cargar(Context c) {
        return new Ajustes(new File(c.getFilesDir(), "ajustes.properties"));
    }

    String texto(String k, String defecto) { return p.getProperty(k, defecto); }
    void poner(String k, String v) { p.setProperty(k, v); }

    String urlNodo() { return p.getProperty("url_nodo", ""); }
    String modo() { return p.getProperty("modo", MODO_TV); }
    boolean esKiosco() { return MODO_KIOSCO.equals(modo()); }
    String codigoKiosco() { return p.getProperty("codigo_kiosco", ""); }
    String orientacion() { return p.getProperty("orientacion", ORI_AUTO); }
    String pinHash() { return p.getProperty("pin_hash"); }
    boolean arranqueAutomatico() { return !"false".equals(p.getProperty("arranque", "true")); }
    int fallosPin() { return entero("pin_fallos", 0); }
    long pinBloqueadoHasta() { return largo("pin_hasta", 0L); }

    int cacheMb() {
        return Math.max(CACHE_MB_MINIMO, entero("cache_mb", CACHE_MB_DEFECTO));
    }

    NodoUrl nodo() { return NodoUrl.validar(urlNodo()); }

    /** Sin esto se muestra la configuración en vez de una pantalla inútil. */
    boolean completa() {
        if (nodo() == null) return false;
        return !esKiosco() || (NodoUrl.codigoKioscoValido(codigoKiosco()) && pinHash() != null);
    }

    /** @return la URL a abrir; solo tras {@link #completa()}. */
    String urlInicial() {
        NodoUrl n = nodo();
        return esKiosco() ? n.urlKiosco(codigoKiosco()) : n.urlTv();
    }

    String tipo() { return esKiosco() ? "ANDROID_KIOSCO" : "ANDROID_TV"; }

    void guardar() throws IOException { Almacen.escribir(archivo, p); }

    private int entero(String k, int d) {
        try { return Integer.parseInt(p.getProperty(k, "")); } catch (NumberFormatException e) { return d; }
    }

    private long largo(String k, long d) {
        try { return Long.parseLong(p.getProperty(k, "")); } catch (NumberFormatException e) { return d; }
    }
}
