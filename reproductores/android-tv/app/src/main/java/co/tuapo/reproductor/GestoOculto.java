package co.tuapo.reproductor;

/** N toques seguidos dentro de una ventana de tiempo. Lo usan la esquina oculta y el mando. */
final class GestoOculto {
    private final int necesarios;
    private final long ventanaMs;
    private int cuenta;
    private long primero;

    GestoOculto(int necesarios, long ventanaMs) {
        this.necesarios = necesarios;
        this.ventanaMs = ventanaMs;
    }

    /** @return true cuando se completa el gesto; la cuenta vuelve a cero. */
    boolean toque(long ahoraMs) {
        if (cuenta == 0 || ahoraMs - primero > ventanaMs) {
            cuenta = 0;
            primero = ahoraMs;
        }
        cuenta++;
        if (cuenta >= necesarios) {
            cuenta = 0;
            return true;
        }
        return false;
    }

    void reiniciar() {
        cuenta = 0;
    }
}
