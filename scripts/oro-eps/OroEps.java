import co.tsservicios.mshr.afiliaciones.entity.AfiliacionFuente;
import co.tsservicios.mshr.afiliaciones.entity.AfiliacionPlantillaCampo;
import co.tsservicios.mshr.afiliaciones.entity.AfiliacionPlantillaPagina;
import co.tsservicios.mshr.afiliaciones.repository.FuenteRepository;
import co.tsservicios.mshr.afiliaciones.service.PdfCanvasService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.lang.reflect.Proxy;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Optional;

/**
 * Corre el PdfCanvasService REAL de ms-hr sobre una plantilla sintética, en este proceso: no
 * toca la BD ni el contenedor. Uso: java OroEps fixture.json salida.pdf
 */
public class OroEps {
    public static void main(String[] a) throws Exception {
        JsonNode f = new ObjectMapper().readTree(Files.readAllBytes(Path.of(a[0])));
        List<AfiliacionPlantillaPagina> paginas = new ArrayList<>();
        for (JsonNode p : f.get("paginas")) {
            paginas.add(AfiliacionPlantillaPagina.builder().numero(p.get("numero").asInt()).tamano(p.path("tamano").asText("CARTA"))
                    .imagenFondo(p.hasNonNull("fondo") ? p.get("fondo").asText() : null).build());
        }
        List<PdfCanvasService.CampoRender> render = new ArrayList<>();
        for (JsonNode c : f.get("campos")) {
            AfiliacionPlantillaCampo e = new AfiliacionPlantillaCampo();
            e.setPlaceholder(c.path("placeholder").asText());
            e.setTipoRender(c.path("tipoRender").asText("TEXTO"));
            e.setPagina(c.path("pagina").asInt(1));
            e.setPosX(new BigDecimal(c.get("posX").asText()));
            e.setPosY(new BigDecimal(c.get("posY").asText()));
            e.setAncho(new BigDecimal(c.get("ancho").asText()));
            e.setAlto(new BigDecimal(c.get("alto").asText()));
            e.setFontSize(new BigDecimal(c.path("fontSize").asText("10")));
            if (c.hasNonNull("fontFamily")) e.setFontFamily(c.get("fontFamily").asText());
            if (c.hasNonNull("fontColor")) e.setFontColor(c.get("fontColor").asText());
            e.setFontBold(c.path("fontBold").asBoolean(false));
            e.setFontItalic(c.path("fontItalic").asBoolean(false));
            e.setTextAlign(c.path("textAlign").asText("LEFT"));
            if (c.hasNonNull("pasoCasilla")) e.setPasoCasilla(new BigDecimal(c.get("pasoCasilla").asText()));
            byte[] img = c.hasNonNull("imagen") ? Base64.getDecoder().decode(c.get("imagen").asText()) : null;
            render.add(new PdfCanvasService.CampoRender(e, c.hasNonNull("texto") ? c.get("texto").asText() : null, img));
        }
        // Solo findById: lo único que el servicio pide del repositorio para `custom:ID`.
        FuenteRepository repo = (FuenteRepository) Proxy.newProxyInstance(OroEps.class.getClassLoader(),
                new Class<?>[]{FuenteRepository.class}, (o, m, args) -> {
                    if (!m.getName().equals("findById")) throw new UnsupportedOperationException(m.getName());
                    JsonNode fu = f.path("fuentes").get(String.valueOf(args[0]));
                    if (fu == null) return Optional.empty();
                    return Optional.of(AfiliacionFuente.builder().nombre("custom").cssFamilia("custom").archivoB64(fu.asText()).build());
                });
        Files.write(Path.of(a[1]), new PdfCanvasService(repo).generar(paginas, render));
    }
}
