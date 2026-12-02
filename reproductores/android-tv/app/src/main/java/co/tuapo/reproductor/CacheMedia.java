package co.tuapo.reproductor;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Caché LRU de media en disco, una entrada por archivo completo.
 *
 * <p>Un fallo de caché NO retiene la reproducción: esa petición sigue directa al nodo (que ya
 * soporta Range) y en paralelo se baja el archivo entero, de uno en uno. Solo se sirve lo que
 * terminó de bajar y cuadra con su Content-Length, nunca un archivo a medias.
 *
 * <p>Sin clases de Android para poder probarla en la JVM contra un servidor HTTP real.
 */
final class CacheMedia {
    private static final long INTERVALO_REVALIDAR_MS = 60L * 60 * 1000;
    private static final long ESPERA_TRAS_FALLO_MS = 60L * 1000;
    private static final long MARGEN_DISCO_BYTES = 200L * 1024 * 1024;
    private static final int TIEMPO_CONEXION_MS = 5_000;
    private static final int TIEMPO_LECTURA_MS = 30_000;

    /** Lo que el servidor puede devolver como archivo; un proxy con text/html no se guarda. */
    private static boolean tipoAceptable(String mime) {
        if (mime == null) return false;
        String m = mime.toLowerCase(Locale.ROOT);
        return m.startsWith("video/") || m.startsWith("audio/") || m.startsWith("image/")
                || m.startsWith("application/octet-stream") || m.startsWith("application/ogg");
    }

    static final class Entrada {
        final File archivo;
        final long longitud;
        final String mime;

        Entrada(File archivo, long longitud, String mime) {
            this.archivo = archivo;
            this.longitud = longitud;
            this.mime = mime;
        }
    }

    private final File dir;
    private volatile long topeBytes;
    private final ExecutorService trabajador;
    private final Set<String> enCurso = Collections.newSetFromMap(new ConcurrentHashMap<>());
    private final Map<String, Long> fallidos = new ConcurrentHashMap<>();
    /** Respaldo del último acceso: setLastModified falla en algunos sistemas de archivos. */
    private final Map<String, Long> accesos = new ConcurrentHashMap<>();
    private final Map<String, Long> validados = new ConcurrentHashMap<>();
    private final Object candado = new Object();

    CacheMedia(File dir, long topeBytes) {
        this(dir, topeBytes, Executors.newSingleThreadExecutor());
    }

    CacheMedia(File dir, long topeBytes, ExecutorService trabajador) {
        this.dir = dir;
        this.topeBytes = topeBytes;
        this.trabajador = trabajador;
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IllegalStateException("sin directorio de caché");
        limpiarRestos();
    }

    void cambiarTope(long bytes) {
        topeBytes = bytes;
        synchronized (candado) { recortar(0); }
    }

    void cerrar() {
        trabajador.shutdownNow();
    }

    /** @return la entrada completa o null. Marca el acceso para el LRU. */
    Entrada buscar(String id) {
        File bin = bin(id);
        Properties meta = leerMeta(id);
        if (meta == null || !bin.isFile()) return null;
        long largo = largoDe(meta);
        if (largo != bin.length()) {
            synchronized (candado) { borrar(id); }
            return null;
        }
        long ahora = System.currentTimeMillis();
        accesos.put(id, ahora);
        bin.setLastModified(ahora);
        return new Entrada(bin, largo, meta.getProperty("mime", "application/octet-stream"));
    }

    /** Pide bajar la pieza en segundo plano. Sin efecto si ya está, ya va o falló hace poco. */
    void solicitarDescarga(String urlArchivo, String id) {
        Long fallo = fallidos.get(id);
        if (fallo != null && System.currentTimeMillis() - fallo < ESPERA_TRAS_FALLO_MS) return;
        if (!enCurso.add(id)) return;
        trabajador.execute(() -> {
            try {
                if (leerMeta(id) == null || !bin(id).isFile()) descargar(urlArchivo, id);
                fallidos.remove(id);
            } catch (IOException | RuntimeException e) {
                fallidos.put(id, System.currentTimeMillis());
            } finally {
                enCurso.remove(id);
            }
        });
    }

    /** Comprueba en segundo plano si la pieza cambió en el nodo (re-subida con el mismo id). Sin
     *  respuesta o con error se conserva lo guardado: la caché existe para ese caso. */
    void revalidarSiToca(String urlArchivo, String id) {
        long ahora = System.currentTimeMillis();
        Long ultima = validados.get(id);
        if (ultima != null && ahora - ultima < INTERVALO_REVALIDAR_MS) return;
        validados.put(id, ahora);
        if (!enCurso.add(id)) return;
        trabajador.execute(() -> {
            try {
                if (cambioEnNodo(urlArchivo, id)) {
                    synchronized (candado) { borrar(id); }
                    descargar(urlArchivo, id);
                }
            } catch (IOException | RuntimeException ignorado) {
                // nodo caído: seguimos con lo guardado
            } finally {
                enCurso.remove(id);
            }
        });
    }

    private boolean cambioEnNodo(String urlArchivo, String id) throws IOException {
        Properties meta = leerMeta(id);
        if (meta == null) return false;
        HttpURLConnection c = abrir(urlArchivo, "HEAD");
        try {
            if (c.getResponseCode() != 200) return false;
            String etag = c.getHeaderField("ETag");
            String guardadoEtag = meta.getProperty("etag");
            if (etag != null && guardadoEtag != null) return !etag.equals(guardadoEtag);
            String mod = c.getHeaderField("Last-Modified");
            String guardadoMod = meta.getProperty("modificado");
            if (mod != null && guardadoMod != null) return !mod.equals(guardadoMod);
            long largo = largoAnunciado(c);
            return largo >= 0 && largo != largoDe(meta);
        } finally {
            c.disconnect();
        }
    }

    private void descargar(String urlArchivo, String id) throws IOException {
        HttpURLConnection c = abrir(urlArchivo, "GET");
        File tmp = new File(dir, id + ".tmp");
        try {
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
            String mime = c.getContentType();
            if (!tipoAceptable(mime)) throw new IOException("tipo no admitido");
            long anunciado = largoAnunciado(c);
            long tope = topeBytes;
            if (anunciado > tope) return; // no cabe: seguirá sirviéndose directo del nodo
            if (anunciado > 0 && dir.getUsableSpace() < anunciado + MARGEN_DISCO_BYTES) return;

            long escritos = 0;
            try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(tmp)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) >= 0) {
                    escritos += n;
                    if (escritos > tope) throw new IOException("mayor que el tope");
                    out.write(buf, 0, n);
                }
            }
            if (anunciado >= 0 && escritos != anunciado) throw new IOException("descarga incompleta");

            Properties meta = new Properties();
            meta.setProperty("mime", mime);
            meta.setProperty("largo", Long.toString(escritos));
            String etag = c.getHeaderField("ETag");
            if (etag != null) meta.setProperty("etag", etag);
            String mod = c.getHeaderField("Last-Modified");
            if (mod != null) meta.setProperty("modificado", mod);

            synchronized (candado) {
                recortar(escritos);
                File binario = bin(id);
                if (binario.exists() && !binario.delete()) throw new IOException("no se pudo reemplazar");
                if (!tmp.renameTo(binario)) throw new IOException("no se pudo confirmar");
                // La meta va al final: sin ella la entrada no existe, así un corte no deja media falsa.
                Almacen.escribir(metaDe(id), meta);
                long ahora = System.currentTimeMillis();
                accesos.put(id, ahora);
                validados.put(id, ahora);
            }
        } finally {
            c.disconnect();
            tmp.delete();
        }
    }

    /** getHeaderFieldLong no existe antes de Android 7 y getContentLength se desborda a 2 GB. */
    private static long largoAnunciado(HttpURLConnection c) {
        try {
            String v = c.getHeaderField("Content-Length");
            return v == null ? -1 : Long.parseLong(v.trim());
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    private HttpURLConnection abrir(String url, String metodo) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestMethod(metodo);
        c.setConnectTimeout(TIEMPO_CONEXION_MS);
        c.setReadTimeout(TIEMPO_LECTURA_MS);
        c.setInstanceFollowRedirects(false); // un 30x podría sacarnos del origen del nodo
        c.setRequestProperty("Accept-Encoding", "identity");
        return c;
    }

    /** Deja sitio para {@code necesarios} bytes borrando lo menos usado. Llamar con el candado. */
    private void recortar(long necesarios) {
        List<String> ids = idsGuardados();
        long usados = 0;
        for (String id : ids) usados += bin(id).length();
        if (usados + necesarios <= topeBytes) return;
        Collections.sort(ids, (a, b) -> Long.compare(ultimoAcceso(a), ultimoAcceso(b)));
        for (String id : ids) {
            if (usados + necesarios <= topeBytes) break;
            usados -= bin(id).length();
            borrar(id);
        }
    }

    private long ultimoAcceso(String id) {
        Long memoria = accesos.get(id);
        long disco = bin(id).lastModified();
        return memoria == null ? disco : Math.max(memoria, disco);
    }

    List<String> idsGuardados() {
        List<String> ids = new ArrayList<>();
        File[] archivos = dir.listFiles();
        if (archivos == null) return ids;
        for (File f : archivos) {
            String n = f.getName();
            if (n.endsWith(".bin")) ids.add(n.substring(0, n.length() - 4));
        }
        return ids;
    }

    /** Un cierre brusco puede dejar .tmp o binarios sin meta: nunca se sirven, se limpian aquí. */
    private void limpiarRestos() {
        File[] archivos = dir.listFiles();
        if (archivos == null) return;
        for (File f : archivos) {
            String n = f.getName();
            if (n.endsWith(".tmp") || n.endsWith(".nuevo")) {
                f.delete();
            } else if (n.endsWith(".bin") && leerMeta(n.substring(0, n.length() - 4)) == null) {
                f.delete();
            }
        }
    }

    private void borrar(String id) {
        metaDe(id).delete();
        bin(id).delete();
        accesos.remove(id);
        validados.remove(id);
    }

    private File bin(String id) {
        return new File(dir, id + ".bin");
    }

    private File metaDe(String id) {
        return new File(dir, id + ".meta");
    }

    private Properties leerMeta(String id) {
        File f = metaDe(id);
        if (!f.isFile()) return null;
        Properties p = new Properties();
        try (FileInputStream in = new FileInputStream(f)) {
            p.load(in);
            return p.getProperty("largo") == null ? null : p;
        } catch (IOException | IllegalArgumentException e) {
            return null;
        }
    }

    private static long largoDe(Properties meta) {
        try {
            return Long.parseLong(meta.getProperty("largo", "-1"));
        } catch (NumberFormatException e) {
            return -1;
        }
    }
}
