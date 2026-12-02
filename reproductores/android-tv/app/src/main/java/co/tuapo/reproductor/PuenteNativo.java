package co.tuapo.reproductor;

import android.webkit.JavascriptInterface;

/**
 * window.ReproductorNativo. Responde solo mientras el marco principal es del nodo.
 *
 * <p>Límite conocido: addJavascriptInterface se inyecta en todos los marcos y no informa quién
 * llama, así que un iframe de YouTube/Vimeo embebido en una página del nodo también podría leer
 * estos tres valores. No hay forma de cerrarlo con esta API; por eso nada de aquí es un secreto.
 */
final class PuenteNativo {
    static final String NOMBRE = "ReproductorNativo";

    private final String id;
    private final String version;
    private volatile String tipo;
    private volatile boolean enNodo;

    PuenteNativo(String id, String version, String tipo) {
        this.id = id;
        this.version = version;
        this.tipo = tipo;
    }

    void marcoPrincipalEnNodo(boolean enNodo) { this.enNodo = enNodo; }
    void cambiarTipo(String tipo) { this.tipo = tipo; }

    @JavascriptInterface public String reproductorId() { return enNodo ? id : ""; }
    @JavascriptInterface public String version() { return enNodo ? version : ""; }
    @JavascriptInterface public String tipo() { return enNodo ? tipo : ""; }
}
