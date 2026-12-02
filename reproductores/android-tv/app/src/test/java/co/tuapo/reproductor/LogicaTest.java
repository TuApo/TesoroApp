package co.tuapo.reproductor;

import static org.junit.Assert.*;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.nio.file.Files;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class LogicaTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    // ---- URL del nodo ----

    @Test public void aceptaLan() {
        for (String u : new String[]{"http://192.168.1.20:8787", "http://192.168.1.20:8787/", "  http://10.0.0.5:8787 ",
                "http://172.16.0.1:8787", "http://172.31.255.1:80", "http://169.254.1.1:8787", "http://nodo:8787",
                "http://nodo.local:8787", "http://nodo.oficina.lan:8787", "http://[fd00::1]:8787",
                "https://nodo.tuapo.co:8443", "https://8.8.8.8:443", "HTTP://192.168.1.20:8787".toLowerCase()}) {
            assertNull(u, NodoUrl.errorDe(u));
            assertNotNull(u, NodoUrl.validar(u));
        }
    }

    @Test public void rechazaFormasInvalidas() {
        for (String u : new String[]{null, "", "http://<ip>:8787", "192.168.1.20:8787", "http://192.168.1.20",
                "ftp://192.168.1.20:21", "http://192.168.1.20:0", "http://192.168.1.20:70000",
                "http://192.168.1.20:8787/ruta", "http://192.168.1.20:8787?x=1", "http://u:p@192.168.1.20:8787",
                "javascript:alert(1)", "file:///etc/passwd", "http://192.168.1.20:8787#f", "http://:8787",
                "http://a..b:8787"}) {
            assertNotNull(String.valueOf(u), NodoUrl.errorDe(u));
            assertNull(String.valueOf(u), NodoUrl.validar(u));
        }
    }

    @Test public void httpSoloEnLan() {
        for (String u : new String[]{"http://8.8.8.8:8787", "http://172.32.0.1:8787", "http://192.169.0.1:8787",
                "http://nodo.tuapo.co:8787", "http://10.0.0.1.evil.com:8787", "http://[2001:db8::1]:8787"}) {
            assertNotNull(u, NodoUrl.errorDe(u));
        }
    }

    @Test public void noAceptaFormasDeIpQueChromiumReinterpreta() {
        for (String u : new String[]{"http://3232235777:8787", "http://0x7f.1:8787", "http://0xc0a80101:8787",
                "http://192.168.1:8787", "http://010.0.0.1:8787", "http://nodo.local.1:8787", "https://134744072:443"}) {
            assertNotNull(u, NodoUrl.errorDe(u));
        }
    }

    @Test public void construyeUrls() {
        NodoUrl n = NodoUrl.validar("http://192.168.1.20:8787/");
        assertEquals("http://192.168.1.20:8787", n.origen());
        assertEquals("http://192.168.1.20:8787/tv/?tipo=ANDROID_TV&completo=1", n.urlTv());
        assertEquals("http://192.168.1.20:8787/kiosco/ABC-1", n.urlKiosco("ABC-1"));
        assertTrue(NodoUrl.codigoKioscoValido("ABC_1-x"));
        assertFalse(NodoUrl.codigoKioscoValido("../admin"));
        assertFalse(NodoUrl.codigoKioscoValido(""));
    }

    // ---- Política de navegación ----

    private final PoliticaNavegacion pol =
            new PoliticaNavegacion(NodoUrl.validar("http://192.168.1.20:8787").comoOrigen());

    @Test public void marcoPrincipalSoloEnElNodo() {
        assertTrue(pol.permiteNavegacionPrincipal("http://192.168.1.20:8787/tv/?a=|b"));
        for (String u : new String[]{"http://192.168.1.20:8788/", "https://192.168.1.20:8787/", "http://192.168.1.21:8787/",
                "https://www.youtube.com/watch?v=1", "http://192.168.1.20:8787@evil.com/", "file:///x", "intent://x",
                "about:blank", "content://x", null}) {
            assertFalse(String.valueOf(u), pol.permiteNavegacionPrincipal(u));
        }
    }

    @Test public void soloYoutubeYVimeoEmbebidos() {
        assertTrue(pol.permiteSubmarco("https://www.youtube.com/embed/abc"));
        assertTrue(pol.permiteSubmarco("https://www.youtube-nocookie.com/embed/abc"));
        assertTrue(pol.permiteSubmarco("https://player.vimeo.com/video/1"));
        assertTrue(pol.permiteSubmarco("about:blank"));
        assertFalse(pol.permiteSubmarco("http://www.youtube.com/embed/abc"));
        assertFalse(pol.permiteSubmarco("https://youtube.com.evil.com/embed"));
        assertFalse(pol.permiteSubmarco("https://evilyoutube.com/"));
        assertFalse(pol.permiteSubmarco("https://vimeo.com/1"));
        assertFalse(pol.permiteSubmarco("https://ejemplo.com/"));
    }

    @Test public void subrecursosFiltrados() {
        assertTrue(pol.permiteSubrecurso("http://192.168.1.20:8787/main.js"));
        assertTrue(pol.permiteSubrecurso("data:image/png;base64,AA"));
        assertTrue(pol.permiteSubrecurso("blob:http://192.168.1.20:8787/uuid"));
        assertTrue(pol.permiteSubrecurso("https://r1.googlevideo.com/videoplayback"));
        assertFalse(pol.permiteSubrecurso("http://r1.googlevideo.com/videoplayback"));
        assertFalse(pol.permiteSubrecurso("https://www.google-analytics.com/collect"));
        assertFalse(pol.permiteSubrecurso("http://192.168.1.99:8787/x"));
    }

    @Test public void reconoceRutaDeMedia() {
        String base = "http://192.168.1.20:8787/api/v1/public/turnos/media/";
        assertEquals("abc-1", pol.idMedia(base + "abc-1/archivo"));
        assertEquals("abc-1", pol.idMedia(base + "abc-1/archivo?t=1"));
        assertNull(pol.idMedia(base + "abc-1/otra"));
        assertNull(pol.idMedia(base + "../../x/archivo"));
        assertNull(pol.idMedia("http://192.168.1.21:8787/api/v1/public/turnos/media/abc/archivo"));
    }

    // ---- PIN ----

    @Test public void pinGuardaSoloHashConSal() {
        String h1 = Pin.crearHash("4321");
        String h2 = Pin.crearHash("4321");
        assertNotEquals(h1, h2);
        assertFalse(h1.contains("4321$"));
        assertTrue(Pin.verificar("4321", h1));
        assertFalse(Pin.verificar("4322", h1));
        assertFalse(Pin.verificar("", h1));
        assertFalse(Pin.verificar("4321", null));
        assertFalse(Pin.verificar("4321", "basura"));
        assertFalse(Pin.verificar("4321", "pbkdf2-sha1$no$aa$bb"));
    }

    @Test public void pinFormato() {
        assertTrue(Pin.formatoValido("1234"));
        assertTrue(Pin.formatoValido("12345678"));
        assertFalse(Pin.formatoValido("123"));
        assertFalse(Pin.formatoValido("123456789"));
        assertFalse(Pin.formatoValido("12a4"));
        assertFalse(Pin.formatoValido(null));
    }

    @Test public void pinEsperaCreceConTope() {
        assertEquals(0, Pin.esperaTrasFallosMs(4));
        assertEquals(30_000, Pin.esperaTrasFallosMs(5));
        assertEquals(60_000, Pin.esperaTrasFallosMs(6));
        assertEquals(1_920_000, Pin.esperaTrasFallosMs(Integer.MAX_VALUE));
    }

    // ---- Range ----

    @Test public void rangos() {
        RangoHttp r = RangoHttp.resolver("bytes=0-99", 1000);
        assertEquals(206, r.estado);
        assertEquals(100, r.longitud());
        assertEquals("bytes 0-99/1000", r.contentRange());

        r = RangoHttp.resolver("bytes=500-", 1000);
        assertEquals("bytes 500-999/1000", r.contentRange());

        r = RangoHttp.resolver("bytes=-100", 1000);
        assertEquals("bytes 900-999/1000", r.contentRange());

        r = RangoHttp.resolver("bytes=-5000", 1000);
        assertEquals("bytes 0-999/1000", r.contentRange());

        r = RangoHttp.resolver("bytes=900-5000", 1000);
        assertEquals("bytes 900-999/1000", r.contentRange());

        r = RangoHttp.resolver("bytes=999-999", 1000);
        assertEquals(1, r.longitud());
    }

    @Test public void rangoFueraDeLimites416() {
        RangoHttp r = RangoHttp.resolver("bytes=1000-", 1000);
        assertEquals(416, r.estado);
        assertEquals("bytes */1000", r.contentRange());
        assertEquals(0, r.longitud());
        assertEquals(416, RangoHttp.resolver("bytes=-0", 1000).estado);
    }

    @Test public void rangoInvalidoSirveCompleto() {
        for (String c : new String[]{null, "", "bytes=", "bytes=-", "bytes=5-2", "items=0-1", "bytes=0-1,5-6",
                "bytes=99999999999999999999-"}) {
            RangoHttp r = RangoHttp.resolver(c, 1000);
            assertEquals(String.valueOf(c), 200, r.estado);
            assertEquals(1000, r.longitud());
            assertNull(r.contentRange());
        }
    }

    @Test public void flujoAcotadoEntregaExactoElRango() throws Exception {
        File f = tmp.newFile();
        byte[] datos = new byte[256 * 1024];
        for (int i = 0; i < datos.length; i++) datos[i] = (byte) (i % 251);
        Files.write(f.toPath(), datos);
        RangoHttp r = RangoHttp.resolver("bytes=100000-100999", datos.length);
        try (InputStream in = new FlujoAcotado(f, r.inicio, r.longitud())) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
            byte[] leido = out.toByteArray();
            assertEquals(1000, leido.length);
            for (int i = 0; i < 1000; i++) assertEquals(datos[100000 + i], leido[i]);
        }
    }

    // ---- Identidad, almacén, gestos, página local ----

    @Test public void identidadPersisteYSeRepara() throws Exception {
        File f = new File(tmp.getRoot(), "id.properties");
        String a = Identidad.obtener(f);
        assertEquals(a, Identidad.obtener(f));
        Files.write(f.toPath(), "reproductor_id=../../malo\n".getBytes());
        assertNotEquals(a, Identidad.obtener(f));
    }

    @Test public void gestoOcultoRespetaVentana() {
        GestoOculto g = new GestoOculto(5, 4000);
        for (long t = 0; t < 4; t++) assertFalse(g.toque(t * 100));
        assertTrue(g.toque(400));
        assertFalse(g.toque(500)); // vuelve a empezar
        GestoOculto lento = new GestoOculto(3, 1000);
        assertFalse(lento.toque(0));
        assertFalse(lento.toque(900));
        assertFalse(lento.toque(2000));
        assertFalse(lento.toque(2100));
        assertTrue(lento.toque(2200));
    }

    @Test public void paginaLocalEscapaYNoPrometeTiquete() {
        String tv = PaginaLocal.html(false, "http://<x>:1");
        assertTrue(tv.contains("&lt;x&gt;"));
        assertFalse(tv.contains("<x>"));
        String k = PaginaLocal.html(true, "http://a:1");
        assertTrue(k.contains("Pida su turno en recepción"));
        assertFalse(k.contains("http://a:1"));
    }
}
