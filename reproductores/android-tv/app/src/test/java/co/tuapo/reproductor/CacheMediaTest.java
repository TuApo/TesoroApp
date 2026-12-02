package co.tuapo.reproductor;

import static org.junit.Assert.*;

import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** Contra un servidor HTTP real en loopback: descarga, fallo, LRU, cambio y nodo caído. */
public class CacheMediaTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    /** A mano: com.sun.net.httpserver no compila contra el android.jar de los tests. */
    private ServerSocket servidor;
    private String base;
    private final Map<String, byte[]> cuerpos = new ConcurrentHashMap<>();
    private final Map<String, String> tipos = new ConcurrentHashMap<>();
    private final AtomicInteger gets = new AtomicInteger();
    private volatile boolean truncar;
    private ExecutorService ejecutor;
    private CacheMedia cache;

    @Before public void arrancar() throws IOException {
        servidor = new ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"));
        base = "http://127.0.0.1:" + servidor.getLocalPort() + "/";
        Thread t = new Thread(() -> {
            while (!servidor.isClosed()) {
                try (Socket c = servidor.accept()) {
                    atender(c);
                } catch (IOException e) {
                    // conexión cerrada o servidor parado
                }
            }
        });
        t.setDaemon(true);
        t.start();
    }

    private void atender(Socket c) throws IOException {
        BufferedReader in = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.ISO_8859_1));
        String[] linea = in.readLine().split(" ");
        String l;
        while ((l = in.readLine()) != null && !l.isEmpty()) { /* cabeceras */ }
        String id = linea[1].substring(1);
        byte[] b = cuerpos.get(id);
        OutputStream o = c.getOutputStream();
        if (b == null) {
            o.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1));
            return;
        }
        String cab = "HTTP/1.1 200 OK\r\nContent-Type: " + tipos.getOrDefault(id, "video/mp4")
                + "\r\nContent-Length: " + b.length + "\r\nConnection: close\r\n\r\n";
        o.write(cab.getBytes(StandardCharsets.ISO_8859_1));
        if ("HEAD".equals(linea[0])) return;
        gets.incrementAndGet();
        o.write(b, 0, truncar ? b.length / 2 : b.length); // cortar anuncia más de lo que entrega
        o.flush();
    }

    @After public void parar() throws IOException {
        servidor.close();
        if (cache != null) cache.cerrar();
    }

    private CacheMedia nueva(long tope) throws IOException {
        ejecutor = Executors.newSingleThreadExecutor();
        return new CacheMedia(new File(tmp.getRoot(), "media"), tope, ejecutor);
    }

    /** Vacía la cola del trabajador: lo encolado ya terminó. */
    private void esperar() throws Exception {
        ejecutor.submit(() -> { }).get(10, TimeUnit.SECONDS);
    }

    @Test public void bajaYSirveTrasCaerElNodo() throws Exception {
        cuerpos.put("a", new byte[1000]);
        cache = nueva(10_000);
        assertNull(cache.buscar("a"));
        cache.solicitarDescarga(base + "a", "a");
        esperar();
        CacheMedia.Entrada e = cache.buscar("a");
        assertNotNull(e);
        assertEquals(1000, e.longitud);
        assertEquals("video/mp4", e.mime);

        servidor.close();
        cache.revalidarSiToca(base + "a", "a"); // recién validada: no hace nada
        esperar();
        assertNotNull("sigue sirviendo sin nodo", cache.buscar("a"));
    }

    @Test public void lruEchaLoMenosUsadoYRespetaElTope() throws Exception {
        for (String id : new String[]{"a", "b", "c"}) cuerpos.put(id, new byte[400]);
        cache = nueva(1000);
        cache.solicitarDescarga(base + "a", "a"); esperar();
        Thread.sleep(15);
        cache.solicitarDescarga(base + "b", "b"); esperar();
        Thread.sleep(15);
        assertNotNull(cache.buscar("a")); // a pasa a ser la más reciente
        Thread.sleep(15);
        cache.solicitarDescarga(base + "c", "c"); esperar();
        assertNotNull(cache.buscar("a"));
        assertNull("b era la menos usada", cache.buscar("b"));
        assertNotNull(cache.buscar("c"));
    }

    @Test public void bajarElTopeRecorta() throws Exception {
        cuerpos.put("a", new byte[400]);
        cuerpos.put("b", new byte[400]);
        cache = nueva(1000);
        cache.solicitarDescarga(base + "a", "a"); esperar();
        Thread.sleep(15);
        cache.solicitarDescarga(base + "b", "b"); esperar();
        cache.cambiarTope(500);
        assertNull(cache.buscar("a"));
        assertNotNull(cache.buscar("b"));
    }

    @Test public void mayorQueElTopeNoSeGuarda() throws Exception {
        cuerpos.put("g", new byte[2000]);
        cache = nueva(1000);
        cache.solicitarDescarga(base + "g", "g");
        esperar();
        assertNull(cache.buscar("g"));
        assertTrue(cache.idsGuardados().isEmpty());
    }

    @Test public void descargaCortadaNoDejaEntrada() throws Exception {
        cuerpos.put("a", new byte[100_000]);
        truncar = true;
        cache = nueva(1_000_000);
        cache.solicitarDescarga(base + "a", "a");
        esperar();
        assertNull(cache.buscar("a"));
        assertEquals(0, new File(tmp.getRoot(), "media").listFiles().length);

        // Tras un fallo no insiste en bucle hasta pasar la espera.
        truncar = false;
        int antes = gets.get();
        cache.solicitarDescarga(base + "a", "a");
        esperar();
        assertEquals(antes, gets.get());
    }

    @Test public void noGuardaHtmlDeErrorNi404() throws Exception {
        cuerpos.put("h", new byte[10]);
        tipos.put("h", "text/html");
        cache = nueva(1000);
        cache.solicitarDescarga(base + "h", "h");
        cache.solicitarDescarga(base + "nada", "nada");
        esperar();
        assertNull(cache.buscar("h"));
        assertNull(cache.buscar("nada"));
    }

    @Test public void archivoAlteradoSeDescarta() throws Exception {
        cuerpos.put("a", new byte[100]);
        cache = nueva(1000);
        cache.solicitarDescarga(base + "a", "a");
        esperar();
        Files.write(new File(tmp.getRoot(), "media/a.bin").toPath(), new byte[50]);
        assertNull(cache.buscar("a"));
    }

    @Test public void reiniciarLimpiaRestosYConservaLoCompleto() throws Exception {
        cuerpos.put("a", new byte[100]);
        cache = nueva(1000);
        cache.solicitarDescarga(base + "a", "a");
        esperar();
        cache.cerrar();
        File dir = new File(tmp.getRoot(), "media");
        Files.write(new File(dir, "x.tmp").toPath(), new byte[5]);
        Files.write(new File(dir, "huerfano.bin").toPath(), new byte[5]);
        cache = nueva(1000);
        assertNotNull(cache.buscar("a"));
        assertFalse(new File(dir, "x.tmp").exists());
        assertFalse(new File(dir, "huerfano.bin").exists());
    }

    @Test public void piezaReemplazadaEnElNodoSeRenueva() throws Exception {
        cuerpos.put("a", new byte[100]);
        cache = nueva(1000);
        // Primera revalidación forzada: sin 'validados' previo (instancia nueva tras reinicio).
        cache.solicitarDescarga(base + "a", "a");
        esperar();
        cache.cerrar();
        cache = nueva(1000);
        cuerpos.put("a", new byte[150]);
        cache.revalidarSiToca(base + "a", "a");
        esperar();
        assertEquals(150, cache.buscar("a").longitud);
    }
}
