import XCTest
@testable import TurnosCore

func cargarFixture() throws -> Data {
    let url = try XCTUnwrap(Bundle.module.url(forResource: "pantalla", withExtension: "json", subdirectory: "Fixtures"))
    return try Data(contentsOf: url)
}

final class DecodificacionTests: XCTestCase {
    func testFixtureCompleto() throws {
        let v = try VistaPantalla.decodificar(cargarFixture())
        XCTAssertEqual(v.nombre, "Sala principal")
        XCTAssertEqual(v.oficinaNombre, "Oficina Madrid")
        XCTAssertEqual(v.enCurso.first?.codigo, "C-012")
        XCTAssertEqual(v.enCurso.first?.puntoNombre, "Módulo 3")
        XCTAssertEqual(v.enCurso.first?.llamadas, 1)
        XCTAssertEqual(v.enEspera.count, 2)
        XCTAssertEqual(v.piezas.count, 4)
        let d = try XCTUnwrap(v.diseno)
        XCTAssertEqual(d.firma, "firma-1")
        XCTAssertEqual(d.guion?.alLlamarSeg, 8)
        XCTAssertEqual(d.guion?.pasos[1].transicion, .deslizarIzquierda)
        XCTAssertEqual(d.playlists["pl-1"]?.first?.id, "m-pl")
    }

    func testBloquesRarosNoRompen() throws {
        let v = try VistaPantalla.decodificar(cargarFixture())
        let bloques = try XCTUnwrap(v.diseno?.vistas.first?.bloques)
        XCTAssertEqual(bloques.count, 6, "el elemento que no es objeto se descarta")
        let raro = try XCTUnwrap(bloques.first { $0.id == "b-futuro" })
        XCTAssertEqual(raro.tipo, .noSoportado("HOLOGRAMA"))
        XCTAssertEqual(raro.x, 10, "número en texto se acepta")
        XCTAssertEqual(raro.y, 0, "nulo vale cero")
        XCTAssertEqual(raro.estilo.opacidad, 1)
    }

    func testObjetoVacioYTiposCambiados() throws {
        let vacio = try VistaPantalla.decodificar(Data("{}".utf8))
        XCTAssertEqual(vacio.enCurso, [])
        XCTAssertNil(vacio.diseno)
        XCTAssertTrue(vacio.sonido)

        let raro = try VistaPantalla.decodificar(Data(#"{"en_curso":"x","piezas":{"a":1},"diseno":3,"sonido":0,"oficina_nombre":44,"en_espera":[{"codigo":101,"llamadas":"2"},9]}"#.utf8))
        XCTAssertEqual(raro.enCurso, [])
        XCTAssertEqual(raro.piezas, [])
        XCTAssertNil(raro.diseno)
        XCTAssertFalse(raro.sonido)
        XCTAssertEqual(raro.oficinaNombre, "44")
        XCTAssertEqual(raro.enEspera.first?.codigo, "101")
        XCTAssertEqual(raro.enEspera.first?.llamadas, 2)
    }

    func testCuerpoQueNoEsObjetoEsError() {
        XCTAssertThrowsError(try VistaPantalla.decodificar(Data("<html>".utf8)))
        XCTAssertThrowsError(try VistaPantalla.decodificar(Data("[1,2]".utf8)))
    }

    func testPropVaciaUsaDefecto() throws {
        let b = Bloque(json: .objeto(["props": .objeto(["a": .texto(""), "b": .nulo, "c": .bool(false)])]))
        XCTAssertEqual(b.texto("a", "d"), "d")
        XCTAssertEqual(b.texto("b", "d"), "d")
        XCTAssertFalse(b.bandera("c", true), "false es un valor, no un vacío")
    }

    func testBloqueSinIdTieneIdEstable() {
        let j: JSONValor = .objeto(["tipo": .texto("RELOJ"), "x": .numero(1), "y": .numero(2)])
        XCTAssertEqual(Bloque(json: j).id, Bloque(json: j).id)
    }
}

final class GeometriaTests: XCTestCase {
    private let lienzo = Lienzo(ancho: 1920, alto: 1080)

    func testPorcentajes() {
        let b = Bloque(json: .objeto(["x": .numero(25), "y": .numero(50), "w": .numero(50), "h": .numero(10)]))
        XCTAssertEqual(lienzo.marco(b), Rectangulo(x: 480, y: 540, ancho: 960, alto: 108))
    }

    func testUnidadEsUnoPorCientoDelAlto() {
        let b = Bloque(json: .objeto(["estilo": .objeto(["radio": .numero(2), "relleno": .numero(1.5), "tamano": .numero(4)])]))
        XCTAssertEqual(lienzo.u, 10.8, accuracy: 1e-9)
        XCTAssertEqual(lienzo.radio(b), 21.6, accuracy: 1e-9)
        XCTAssertEqual(lienzo.relleno(b), 16.2, accuracy: 1e-9)
        XCTAssertEqual(lienzo.letra(b, defecto: 15), 43.2, accuracy: 1e-9)
        XCTAssertEqual(Lienzo(ancho: 3840, alto: 2160).letra(b, defecto: 15), 86.4, accuracy: 1e-9)
    }

    func testLetraUsaDefectoYFactor() {
        let b = Bloque(json: .objeto([:]))
        XCTAssertEqual(lienzo.letra(b, defecto: 15, factor: 0.16), 25.92, accuracy: 1e-9)
    }

    func testColores() {
        XCTAssertEqual(ColorRGBA(css: "#FFF"), ColorRGBA(r: 1, g: 1, b: 1))
        XCTAssertEqual(ColorRGBA(css: "#00000080")?.a ?? 0, 128.0 / 255, accuracy: 1e-9)
        XCTAssertEqual(ColorRGBA(css: "rgba(255, 0, 0, .5)"), ColorRGBA(r: 1, g: 0, b: 0, a: 0.5))
        XCTAssertNil(ColorRGBA(css: "morado"))
        XCTAssertNil(ColorRGBA(css: nil))
    }

    func testFondos() {
        XCTAssertEqual(FondoResuelto.de(nil), .color(ColorRGBA(css: "#0B1020")!))
        guard case let .degradado(_, _, inicio, fin) = FondoResuelto.de(FondoVista(json: .objeto(["tipo": .texto("DEGRADADO"), "angulo": .numero(90)]))) else {
            return XCTFail("no es degradado")
        }
        XCTAssertEqual(inicio.x, 0, accuracy: 1e-9)
        XCTAssertEqual(fin.x, 1, accuracy: 1e-9)
        XCTAssertEqual(fin.y, 0.5, accuracy: 1e-9)
    }

    func testResolverURL() {
        let base = URL(string: "http://10.0.0.5:8787")!
        XCTAssertEqual(resolverURL("/api/x", base: base)?.absoluteString, "http://10.0.0.5:8787/api/x")
        XCTAssertEqual(resolverURL("logos/a.png", base: base)?.absoluteString, "http://10.0.0.5:8787/logos/a.png")
        XCTAssertEqual(resolverURL("https://cdn.co/a.mp4", base: base)?.absoluteString, "https://cdn.co/a.mp4")
        XCTAssertNil(resolverURL("", base: base))
        XCTAssertNil(resolverURL("data:image/png;base64,AA", base: base))
    }

    func testNormalizarURLNodo() {
        XCTAssertEqual(normalizarURLNodo(" 10.0.0.5:8787/ ")?.absoluteString, "http://10.0.0.5:8787")
        XCTAssertEqual(normalizarURLNodo("https://x.co")?.absoluteString, "https://x.co")
        XCTAssertNil(normalizarURLNodo("   "))
    }
}

final class LogicaVistaTests: XCTestCase {
    private func datos() throws -> (VistaPantalla, DatosVista) {
        let v = try VistaPantalla.decodificar(cargarFixture())
        return (v, DatosVista(enCurso: v.enCurso, enEspera: v.enEspera, piezas: v.piezas, playlists: v.diseno?.playlists ?? [:]))
    }

    func testOrdenPorZEstable() throws {
        let (v, _) = try datos()
        let orden = try XCTUnwrap(v.diseno?.vistas.first).bloquesOrdenados.map(\.id)
        XCTAssertEqual(orden.first, "b-futuro", "sin z vale 0")
        XCTAssertEqual(orden.last, "b-reloj")
        XCTAssertEqual(Array(orden[1...3]), ["b-turno", "b-espera", "b-pub"])
    }

    func testPiezasSinCamaNiNoSoportadas() throws {
        let (v, d) = try datos()
        let pub = try XCTUnwrap(v.diseno?.vistas.first?.bloques.first { $0.tipo == .publicidad })
        XCTAssertEqual(LogicaVista.piezasDe(pub, d).map(\.id), ["m-img", "m-vid"])
        let pl = try XCTUnwrap(v.diseno?.vistas[1].bloques.first)
        XCTAssertEqual(LogicaVista.piezasDe(pl, d).map(\.id), ["m-pl"])
    }

    func testNoSoportadoSeReporta() throws {
        let (v, d) = try datos()
        let fuera = LogicaVista.noSoportado(try XCTUnwrap(v.diseno?.vistas.first), d)
        XCTAssertTrue(fuera.contains("bloque QR"))
        XCTAssertTrue(fuera.contains("bloque HOLOGRAMA"))
        XCTAssertTrue(fuera.contains("pieza YOUTUBE m-yt"))
        XCTAssertFalse(fuera.contains { $0.contains("m-cama") }, "una cama musical no se muestra: no es error")
    }

    func testSvgNoSoportado() {
        let p = Media(json: .objeto(["tipo": .texto("IMAGEN"), "url": .texto("/logos/a.SVG")]))
        XCTAssertFalse(LogicaVista.piezaSoportada(p))
        let logo = Bloque(json: .objeto(["id": .texto("l"), "tipo": .texto("LOGO")]))
        XCTAssertEqual(LogicaVista.noSoportado(Vista(id: "v", nombre: "", fondo: nil, bloques: [logo]), DatosVista()).count, 1)
    }

    func testFilasRespetaMax() throws {
        let (v, d) = try datos()
        let b = try XCTUnwrap(v.diseno?.vistas.first?.bloques.first { $0.id == "b-espera" })
        XCTAssertEqual(LogicaVista.filas(b, d.enEspera).map(\.codigo), ["C-013"])
    }

    func testReloj() {
        let bogota = TimeZone(identifier: "America/Bogota")!
        // 2026-11-02 13:05 en Bogotá (lunes).
        let d = Date(timeIntervalSince1970: 1_793_642_700)
        XCTAssertEqual(LogicaVista.hora(d, formato: "24h", zona: bogota), "13:05")
        XCTAssertEqual(LogicaVista.hora(d, formato: "12h", zona: bogota), "1:05 p. m.")
        XCTAssertEqual(LogicaVista.fecha(d, zona: bogota), "Lunes 2 Noviembre")
    }

    func testVistasPredeterminadas() {
        for l in ["TURNOS_MEDIA", "SOLO_TURNOS", "SOLO_MEDIA", "MEDIA_DESTACADO", "RARO"] {
            let v = LogicaVista.vistaPredeterminada(layout: l, mostrarReloj: false)
            XCTAssertFalse(v.bloques.contains { $0.tipo == .reloj })
            XCTAssertTrue(v.bloques.allSatisfy { $0.x + $0.w <= 100 && $0.y + $0.h <= 100 }, l)
        }
    }

    func testRotacion() throws {
        let (v, d) = try datos()
        let pub = try XCTUnwrap(v.diseno?.vistas.first?.bloques.first { $0.tipo == .publicidad })
        let piezas = LogicaVista.piezasDe(pub, d)
        var r = RotacionPublicidad()
        let t0 = Date(timeIntervalSince1970: 1000)
        r.avanzar(pub, piezas, ahora: t0)
        XCTAssertEqual(r.pieza(pub.id, piezas)?.id, "m-img")
        r.avanzar(pub, piezas, ahora: t0.addingTimeInterval(9))
        XCTAssertEqual(r.pieza(pub.id, piezas)?.id, "m-img")
        r.avanzar(pub, piezas, ahora: t0.addingTimeInterval(10))
        XCTAssertEqual(r.pieza(pub.id, piezas)?.id, "m-vid")
        // Video de 30 s: su red de seguridad es 45 s, pero avisar el fin adelanta el cambio.
        r.avanzar(pub, piezas, ahora: t0.addingTimeInterval(50))
        XCTAssertEqual(r.pieza(pub.id, piezas)?.id, "m-vid")
        r.videoTermino(pub.id, piezas, ahora: t0.addingTimeInterval(51))
        XCTAssertEqual(r.pieza(pub.id, piezas)?.id, "m-img")
    }

    func testVideoUnicoCambiaGeneracion() {
        let b = Bloque(json: .objeto(["id": .texto("b")]))
        let p = [Media(json: .objeto(["id": .texto("v"), "tipo": .texto("VIDEO"), "url": .texto("/a.mp4")]))]
        var r = RotacionPublicidad()
        r.avanzar(b, p, ahora: Date())
        let g = r.generacion("b")
        r.videoTermino("b", p, ahora: Date())
        XCTAssertEqual(r.pieza("b", p)?.id, "v")
        XCTAssertNotEqual(r.generacion("b"), g)
    }
}

final class GuionTests: XCTestCase {
    private let t0 = Date(timeIntervalSince1970: 1000)
    private func diseno() throws -> DisenoResuelto {
        try XCTUnwrap(VistaPantalla.decodificar(cargarFixture()).diseno)
    }

    func testPasosConVistaBorradaSeFiltranYRota() throws {
        var g = MotorGuion()
        g.aplicar(try diseno(), ahora: t0)
        XCTAssertEqual(g.capa?.vista.id, "v-1")
        XCTAssertEqual(g.capa?.transicion, .ninguna)
        g.avanzar(ahora: t0.addingTimeInterval(19))
        XCTAssertEqual(g.capa?.vista.id, "v-1")
        g.avanzar(ahora: t0.addingTimeInterval(20))
        XCTAssertEqual(g.capa?.vista.id, "v-2")
        XCTAssertEqual(g.capa?.transicion, .deslizarIzquierda)
        XCTAssertEqual(g.capa?.ms, 500)
        // duracion_seg 1 se sube al mínimo de 3 s; la vista borrada no cuenta como paso.
        g.avanzar(ahora: t0.addingTimeInterval(22))
        XCTAssertEqual(g.capa?.vista.id, "v-2")
        g.avanzar(ahora: t0.addingTimeInterval(23))
        XCTAssertEqual(g.capa?.vista.id, "v-1")
        XCTAssertEqual(g.paso, 0)
    }

    func testMismaFirmaNoReinicia() throws {
        var g = MotorGuion()
        let d = try diseno()
        g.aplicar(d, ahora: t0)
        g.avanzar(ahora: t0.addingTimeInterval(20))
        g.aplicar(d, ahora: t0.addingTimeInterval(21))
        XCTAssertEqual(g.capa?.vista.id, "v-2")
        g.aplicar(d, ahora: t0.addingTimeInterval(21), forzar: true)
        XCTAssertEqual(g.capa?.vista.id, "v-1")
    }

    func testSaltoDeLlamadoYVuelta() throws {
        var g = MotorGuion()
        g.aplicar(try diseno(), ahora: t0)
        g.saltoDeLlamado(ahora: t0.addingTimeInterval(5))
        XCTAssertEqual(g.capa?.vista.id, "v-llamado")
        XCTAssertEqual(g.capa?.ms, 400)
        // El guion queda detenido durante el llamado, aunque ya tocara cambiar.
        g.avanzar(ahora: t0.addingTimeInterval(12))
        XCTAssertEqual(g.capa?.vista.id, "v-llamado")
        g.avanzar(ahora: t0.addingTimeInterval(13))
        XCTAssertEqual(g.capa?.vista.id, "v-1")
        XCTAssertFalse(g.enLlamado)
        // Vuelve con la duración completa del paso.
        g.avanzar(ahora: t0.addingTimeInterval(32))
        XCTAssertEqual(g.capa?.vista.id, "v-1")
        g.avanzar(ahora: t0.addingTimeInterval(33))
        XCTAssertEqual(g.capa?.vista.id, "v-2")
    }

    func testOtroLlamadoAlargaSinParpadear() throws {
        var g = MotorGuion()
        g.aplicar(try diseno(), ahora: t0)
        g.saltoDeLlamado(ahora: t0)
        let clave = g.capa?.clave
        g.saltoDeLlamado(ahora: t0.addingTimeInterval(6))
        XCTAssertEqual(g.capa?.clave, clave)
        g.avanzar(ahora: t0.addingTimeInterval(8))
        XCTAssertEqual(g.capa?.vista.id, "v-llamado")
        g.avanzar(ahora: t0.addingTimeInterval(14))
        XCTAssertEqual(g.capa?.vista.id, "v-1")
    }

    func testDisenoNuloDejaSinCapa() throws {
        var g = MotorGuion()
        g.aplicar(try diseno(), ahora: t0)
        g.aplicar(nil, ahora: t0)
        XCTAssertNil(g.capa)
    }

    func testDetectorDeLlamado() {
        func t(_ id: String, _ estado: String = "LLAMADO", llamadas: Int = 1, en: String = "2026-11-02T08:00:00") -> Turno {
            Turno(json: .objeto(["id": .texto(id), "estado": .texto(estado), "llamadas": .numero(Double(llamadas)), "llamado_en": .texto(en)]))
        }
        var d = DetectorLlamado()
        XCTAssertNil(d.procesar([t("a")]), "el primer sondeo no suena")
        XCTAssertNil(d.procesar([t("a")]), "el mismo llamado no vuelve a sonar")
        XCTAssertEqual(d.procesar([t("a"), t("b", en: "2026-11-02T08:01:00")])?.id, "b")
        XCTAssertEqual(d.procesar([t("a", llamadas: 2), t("b", en: "2026-11-02T08:01:00")])?.id, "a", "rellamar suena")
        XCTAssertNil(d.procesar([t("c", "EN_ATENCION")]))
    }
}
