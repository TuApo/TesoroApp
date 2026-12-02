package co.tuapo.reproductor;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;

/** Lee [inicio, inicio+longitud) de un archivo. */
final class FlujoAcotado extends InputStream {
    private final FileInputStream dentro;
    private long restante;

    FlujoAcotado(File archivo, long inicio, long longitud) throws IOException {
        dentro = new FileInputStream(archivo);
        try {
            long falta = inicio;
            while (falta > 0) {
                long saltado = dentro.skip(falta);
                if (saltado <= 0) throw new IOException("archivo más corto de lo esperado");
                falta -= saltado;
            }
        } catch (IOException e) {
            dentro.close();
            throw e;
        }
        restante = longitud;
    }

    @Override public int read() throws IOException {
        if (restante <= 0) return -1;
        int b = dentro.read();
        if (b >= 0) restante--;
        return b;
    }

    @Override public int read(byte[] d, int o, int l) throws IOException {
        if (restante <= 0) return -1;
        int n = dentro.read(d, o, (int) Math.min(l, restante));
        if (n > 0) restante -= n;
        return n;
    }

    @Override public int available() throws IOException {
        return (int) Math.min(dentro.available(), restante);
    }

    @Override public void close() throws IOException {
        dentro.close();
    }
}
