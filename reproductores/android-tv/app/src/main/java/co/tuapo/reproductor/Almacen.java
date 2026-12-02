package co.tuapo.reproductor;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.Properties;

/** Archivos privados de propiedades con escritura atómica: un apagón no deja uno a medias. */
final class Almacen {
    private Almacen() {}

    static Properties leer(File archivo) {
        Properties p = new Properties();
        if (!archivo.isFile()) return p;
        try (FileInputStream in = new FileInputStream(archivo)) {
            p.load(in);
        } catch (IOException | IllegalArgumentException e) {
            return new Properties();
        }
        return p;
    }

    static void escribir(File archivo, Properties p) throws IOException {
        File nuevo = new File(archivo.getParentFile(), archivo.getName() + ".nuevo");
        try (FileOutputStream out = new FileOutputStream(nuevo)) {
            p.store(out, null);
            out.getFD().sync();
        }
        if (!nuevo.renameTo(archivo)) {
            nuevo.delete();
            throw new IOException("no se pudo guardar " + archivo.getName());
        }
    }
}
