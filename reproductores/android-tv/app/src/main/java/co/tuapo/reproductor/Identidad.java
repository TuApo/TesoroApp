package co.tuapo.reproductor;

import java.io.File;
import java.io.IOException;
import java.util.Properties;
import java.util.UUID;
import java.util.regex.Pattern;

/** reproductor_id del plan §6.1: UUID en archivo. Si se borra, el TV vuelve a emparejar. */
final class Identidad {
    private static final Pattern UUID_VALIDO = Pattern.compile(
            "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$");

    private Identidad() {}

    static String obtener(File archivo) {
        String id = Almacen.leer(archivo).getProperty("reproductor_id");
        if (id != null && UUID_VALIDO.matcher(id).matches()) return id;
        String nuevo = UUID.randomUUID().toString();
        Properties p = new Properties();
        p.setProperty("reproductor_id", nuevo);
        try {
            Almacen.escribir(archivo, p);
        } catch (IOException e) {
            throw new IllegalStateException("no se pudo guardar la identidad", e);
        }
        return nuevo;
    }
}
