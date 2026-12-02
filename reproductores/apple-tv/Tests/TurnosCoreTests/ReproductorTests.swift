import XCTest
@testable import TurnosCore
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Nodo de mentira: responde según la ruta y guarda lo que recibió.
final class NodoFalso: Transporte, @unchecked Sendable {
    private let cerrojo = NSLock()
    var pantallaEstado = 200
    var pantallaCuerpo = Data()
    var caido = false
    var comandos = #"{"comandos":[]}"#
    var comandosEstado = 200
    var emparejar = #"{"estado":"PENDIENTE","codigo_emparejamiento":"K7P2QX","codigo_pantalla":null,"nombre_pantalla":null}"#
    var latidoEstado = 200
    private(set) var latidos: [JSONValor] = []
    private(set) var peticiones: [URLRequest] = []
    private(set) var descargas: [URL] = []

    func enviar(_ p: URLRequest) async throws -> RespuestaHTTP {
        cerrojo.lock(); defer { cerrojo.unlock() }
        peticiones.append(p)
        if caido { throw URLError(.notConnectedToInternet) }
        let ruta = p.url?.path ?? ""
        if ruta.hasSuffix("/reproductores/emparejar") { return RespuestaHTTP(estado: 200, cuerpo: Data(emparejar.utf8)) }
        if ruta.hasSuffix("/comandos") { return RespuestaHTTP(estado: comandosEstado, cuerpo: Data(comandos.utf8)) }
        if ruta.hasSuffix("/latido") {
            if let b = p.httpBody, let j = try? JSONDecoder().decode(JSONValor.self, from: b) { latidos.append(j) }
            return RespuestaHTTP(estado: latidoEstado, cuerpo: Data(#"{"ok":true}"#.utf8))
        }
        return RespuestaHTTP(estado: pantallaEstado, cuerpo: pantallaCuerpo)
    }

    func descargar(_ url: URL) async throws -> URL {
        cerrojo.lock(); defer { cerrojo.unlock() }
        descargas.append(url)
        let t = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data(repeating: 7, count: 100).write(to: t)
        return t
    }
}

final class ContadorCampana: @unchecked Sendable {
    private let c = NSLock(); private var n = 0
    func sumar() { c.lock(); n += 1; c.unlock() }
    var valor: Int { c.lock(); defer { c.unlock() }; return n }
}

final class Reloj: @unchecked Sendable {
    private let c = NSLock(); private var t = Date(timeIntervalSince1970: 5000)
    func ahora() -> Date { c.lock(); defer { c.unlock() }; return t }
    func sumar(_ s: TimeInterval) { c.lock(); t += s; c.unlock() }
}

final class ReproductorTests: XCTestCase {
    private var dir: URL!
    private let nodo = NodoFalso()
    private let almacen = AlmacenMemoria()
    private let campana = ContadorCampana()
    private let reloj = Reloj()

    override func setUpWithError() throws {
        dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        nodo.pantallaCuerpo = try cargarFixture()
        almacen.guardar(Claves.nodoURL, "http://10.0.0.5:8787")
    }
    override func tearDownWithError() throws { try? FileManager.default.removeItem(at: dir) }

    private func crear() -> Reproductor {
        let r = reloj, c = campana
        return Reproductor(config: ConfigReproductor(resolucion: "1920x1080", directorioCache: dir), almacen: almacen,
                           transporte: nodo, reproductorId: "rid-1", ahora: { r.ahora() }, alLlamar: { c.sumar() })
    }

    private func asignado() async -> Reproductor {
        almacen.guardar(Claves.codigoPantalla, "ABC123")
        let r = crear()
        await r.preparar()
        return r
    }

    private func cuerpoConLlamado(_ id: String, llamadas: Int = 1) throws -> Data {
        var o = try XCTUnwrap(JSONSerialization.jsonObject(with: cargarFixture()) as? [String: Any])
        o["en_curso"] = [["id": id, "codigo": id, "estado": "LLAMADO", "llamadas": llamadas, "llamado_en": "2026-11-02T08:20:00"]]
        return try JSONSerialization.data(withJSONObject: o)
    }

    func testSinURLPideConfiguracion() async {
        almacen.guardar(Claves.nodoURL, nil)
        let r = crear()
        await r.preparar()
        let f = await r.foto().fase
        XCTAssertEqual(f, .configurar)
    }

    func testEmparejarMuestraCodigoYLuegoAsigna() async throws {
        let r = crear()
        await r.preparar()
        await r.sondear()
        var f = await r.foto().fase
        XCTAssertEqual(f, .emparejando(codigo: "K7P2QX", sinConexion: false))
        let cuerpo = try XCTUnwrap(nodo.peticiones.last?.httpBody)
        let j = try JSONDecoder().decode(JSONValor.self, from: cuerpo)
        XCTAssertEqual(j["tipo"].cadena, "APPLE_TV")
        XCTAssertEqual(j["reproductor_id"].cadena, "rid-1")

        nodo.emparejar = #"{"estado":"ASIGNADO","codigo_emparejamiento":"K7P2QX","codigo_pantalla":"ABC123","nombre_pantalla":"Sala"}"#
        await r.sondear()
        f = await r.foto().fase
        XCTAssertEqual(f, .reproduciendo)
        XCTAssertEqual(almacen.leer(Claves.codigoPantalla), "ABC123")
        let capa = await r.foto().capa
        XCTAssertEqual(capa?.vista.id, "v-1")
    }

    func testEmparejarSinRedConservaCodigo() async {
        let r = crear()
        await r.preparar()
        await r.sondear()
        nodo.caido = true
        await r.sondear()
        let f = await r.foto().fase
        XCTAssertEqual(f, .emparejando(codigo: "K7P2QX", sinConexion: true))
    }

    func testSondeoUsaRutasDelContrato() async {
        let r = await asignado()
        await r.sondear()
        let urls = nodo.peticiones.compactMap { $0.url?.absoluteString }
        XCTAssertTrue(urls.contains("http://10.0.0.5:8787/api/v1/public/turnos/pantalla/ABC123"))
        XCTAssertTrue(urls.contains("http://10.0.0.5:8787/api/v1/public/turnos/pantalla/ABC123/comandos?reproductor_id=rid-1"))
    }

    func testCampanaSoloEnLlamadoNuevo() async throws {
        let r = await asignado()
        await r.sondear()
        XCTAssertEqual(campana.valor, 0, "lo que ya estaba llamado al arrancar no suena")
        nodo.pantallaCuerpo = try cuerpoConLlamado("t-9")
        await r.sondear()
        XCTAssertEqual(campana.valor, 1)
        var foto = await r.foto()
        XCTAssertEqual(foto.datos.llamado?.id, "t-9")
        XCTAssertEqual(foto.capa?.vista.id, "v-llamado")
        await r.sondear()
        XCTAssertEqual(campana.valor, 1, "el sondeo siguiente no repite")
        reloj.sumar(12)
        await r.tick()
        foto = await r.foto()
        XCTAssertNil(foto.datos.llamado)
    }

    func testSilenciadoNoSuenaPeroSaltaYReportaVolumen() async throws {
        let r = await asignado()
        await r.sondear()
        nodo.comandos = #"{"comandos":[{"id":"c1","tipo":"silenciar","args":{}}]}"#
        nodo.pantallaCuerpo = try cuerpoConLlamado("t-9")
        await r.sondear()
        await r.sondear() // El comando pudo llegar junto con el primer llamado.
        nodo.pantallaCuerpo = try cuerpoConLlamado("t-10")
        await r.sondear()
        let c = campana.valor
        nodo.pantallaCuerpo = try cuerpoConLlamado("t-11")
        await r.sondear()
        XCTAssertEqual(campana.valor, c)
        let l = await r.latidoActual()
        XCTAssertEqual(l.volumen, 0)
        XCTAssertFalse(l.audioDesbloqueado)
        XCTAssertEqual(almacen.leer(Claves.silenciado), "1")
    }

    func testComandoCorreUnaVezYAcuseSeBorraTrasLatidoOk() async throws {
        let r = await asignado()
        nodo.comandos = #"{"comandos":[{"id":"c1","tipo":"identificar","args":{}}]}"#
        await r.sondear()
        var foto = await r.foto()
        XCTAssertEqual(foto.identificando, "Sala principal")
        reloj.sumar(10)
        await r.tick()
        foto = await r.foto()
        XCTAssertNil(foto.identificando)
        // El nodo lo repite hasta recibir el acuse: no debe volver a mostrarse.
        await r.sondear()
        foto = await r.foto()
        XCTAssertNil(foto.identificando)

        nodo.latidoEstado = 500
        await r.latir()
        nodo.latidoEstado = 200
        await r.latir()
        XCTAssertEqual(nodo.latidos.count, 2)
        XCTAssertEqual(nodo.latidos[1]["comandos_ok"].elementos.compactMap(\.cadena), ["c1"], "un latido fallido no pierde el acuse")
        await r.latir()
        XCTAssertEqual(nodo.latidos[2]["comandos_ok"].elementos.count, 0)
    }

    func testComandoDesconocidoSeAcusaYSeReporta() async {
        let r = await asignado()
        nodo.comandos = #"{"comandos":[{"id":"c2","tipo":"bailar","args":{}}]}"#
        await r.sondear()
        await r.latir()
        XCTAssertEqual(nodo.latidos.last?["comandos_ok"].elementos.compactMap(\.cadena), ["c2"])
        XCTAssertTrue(nodo.latidos.last?["ultimo_error"].cadena?.contains("bailar") ?? false)
    }

    func testAplicarDisenoReiniciaGuion() async {
        let r = await asignado()
        await r.sondear()
        reloj.sumar(20)
        await r.tick()
        var capa = await r.foto().capa
        XCTAssertEqual(capa?.vista.id, "v-2")
        nodo.comandos = #"{"comandos":[{"id":"c3","tipo":"aplicar_diseno","args":{}}]}"#
        await r.sondear()
        capa = await r.foto().capa
        XCTAssertEqual(capa?.vista.id, "v-1")
    }

    func testLatidoCompleto() async throws {
        let r = await asignado()
        await r.sondear()
        await r.latir()
        let j = try XCTUnwrap(nodo.latidos.last)
        XCTAssertEqual(j["tipo"].cadena, "APPLE_TV")
        XCTAssertEqual(j["reproductor_id"].cadena, "rid-1")
        XCTAssertEqual(j["resolucion"].cadena, "1920x1080")
        XCTAssertEqual(j["vista_id"].cadena, "v-1")
        XCTAssertEqual(j["guion_id"].cadena, "g-1")
        XCTAssertEqual(j["paso"].entero, 0)
        XCTAssertEqual(j["pieza_id"].cadena, "m-img")
        XCTAssertEqual(j["firma_diseno"].cadena, "firma-1")
        XCTAssertEqual(j["modo"].cadena, "NODO")
        XCTAssertEqual(j["volumen"].entero, 100)
        XCTAssertTrue(j["ultimo_error"].cadena?.contains("bloque QR") ?? false)
        // Las claves nulas viajan explícitas.
        let cuerpo = String(decoding: try XCTUnwrap(nodo.peticiones.last?.httpBody), as: UTF8.self)
        XCTAssertTrue(cuerpo.contains("comandos_ok"))
    }

    func testTres404VuelvenAEmparejar() async {
        let r = await asignado()
        await r.sondear()
        nodo.pantallaEstado = 404
        await r.sondear(); await r.sondear()
        var f = await r.foto().fase
        XCTAssertEqual(f, .reproduciendo)
        await r.sondear()
        f = await r.foto().fase
        XCTAssertEqual(f, .emparejando(codigo: nil, sinConexion: false))
        XCTAssertNil(almacen.leer(Claves.codigoPantalla))
        XCTAssertNil(CopiaPantalla(directorio: dir).cargar(), "la copia de una pantalla ajena se borra")
    }

    func test404SaltadoNoAcumula() async {
        let r = await asignado()
        await r.sondear()
        nodo.pantallaEstado = 404
        await r.sondear(); await r.sondear()
        nodo.pantallaEstado = 200
        await r.sondear()
        nodo.pantallaEstado = 404
        await r.sondear(); await r.sondear()
        let f = await r.foto().fase
        XCTAssertEqual(f, .reproduciendo)
    }

    func test404DeComandosNoDesempareja() async {
        let r = await asignado()
        nodo.comandosEstado = 404
        for _ in 0..<4 { await r.sondear() }
        let f = await r.foto().fase
        XCTAssertEqual(f, .reproduciendo)
    }

    func testCaidaBreveConservaColaYCaidaLargaLaVacia() async {
        let r = await asignado()
        await r.sondear()
        nodo.caido = true
        await r.sondear(); await r.sondear()
        var foto = await r.foto()
        XCTAssertFalse(foto.sinRed)
        XCTAssertEqual(foto.datos.enEspera.count, 2)
        await r.sondear()
        foto = await r.foto()
        XCTAssertTrue(foto.sinRed)
        XCTAssertEqual(foto.datos.enEspera, [])
        XCTAssertEqual(foto.datos.enCurso, [])
        XCTAssertEqual(foto.capa?.vista.id, "v-1", "el diseño sigue")
        nodo.caido = false
        await r.sondear()
        foto = await r.foto()
        XCTAssertFalse(foto.sinRed)
        XCTAssertEqual(foto.datos.enEspera.count, 2)
    }

    func testArranqueSinRedUsaCopiaSinCola() async throws {
        let primero = await asignado()
        await primero.sondear()
        let crudo = try Data(contentsOf: dir.appendingPathComponent("ultima-pantalla.json"))
        XCTAssertFalse(String(decoding: crudo, as: UTF8.self).contains("Ana P."), "la copia no guarda nombres")

        nodo.caido = true
        let r = crear()
        await r.preparar()
        var foto = await r.foto()
        XCTAssertTrue(foto.sinRed)
        XCTAssertEqual(foto.capa?.vista.id, "v-1")
        XCTAssertEqual(foto.datos.enCurso, [])
        await r.sondear()
        foto = await r.foto()
        XCTAssertTrue(foto.sinRed)
    }

    func testJSONInvalidoNoBorraLoQueHay() async {
        let r = await asignado()
        await r.sondear()
        nodo.pantallaCuerpo = Data("<html>error</html>".utf8)
        await r.sondear()
        let foto = await r.foto()
        XCTAssertEqual(foto.capa?.vista.id, "v-1")
        XCTAssertEqual(foto.datos.enEspera.count, 2)
    }

    func testSinGuionUsaVistaPredeterminada() async throws {
        var o = try XCTUnwrap(JSONSerialization.jsonObject(with: cargarFixture()) as? [String: Any])
        o["diseno"] = NSNull()
        nodo.pantallaCuerpo = try JSONSerialization.data(withJSONObject: o)
        let r = await asignado()
        await r.sondear()
        let capa = await r.foto().capa
        XCTAssertEqual(capa?.vista.id, "predeterminada-TURNOS_MEDIA")
        let l = await r.latidoActual()
        XCTAssertNil(l.vistaId)
    }

    func testConfigurarConCodigoManual() async {
        let r = crear()
        let ok = await r.configurar(urlNodo: "10.0.0.9:8787", codigoManual: " XYZ ")
        XCTAssertTrue(ok)
        XCTAssertEqual(almacen.leer(Claves.codigoPantalla), "XYZ")
        let mala = await r.configurar(urlNodo: "  ", codigoManual: nil)
        XCTAssertFalse(mala)
    }
}

final class AlmacenTests: XCTestCase {
    func testIdentidadEstableYRestaurable() {
        let p = AlmacenMemoria(), c = AlmacenMemoria()
        let id = identidadReproductor(principal: p, copia: c)
        XCTAssertNotNil(UUID(uuidString: id))
        XCTAssertEqual(identidadReproductor(principal: p, copia: c), id)
        // tvOS purgó el principal: la copia lo devuelve.
        p.guardar(Claves.reproductorId, nil)
        XCTAssertEqual(identidadReproductor(principal: p, copia: c), id)
        XCTAssertEqual(p.leer(Claves.reproductorId), id)
        // Sin ninguno, identidad nueva: el TV vuelve a emparejarse.
        p.guardar(Claves.reproductorId, nil); c.guardar(Claves.reproductorId, nil)
        XCTAssertNotEqual(identidadReproductor(principal: p, copia: c), id)
    }

    func testEspejoRestaura() {
        let p = AlmacenMemoria(), c = AlmacenMemoria()
        let e = AlmacenEspejado(principal: p, copia: c)
        e.guardar("k", "v")
        p.guardar("k", nil)
        XCTAssertEqual(e.leer("k"), "v")
        XCTAssertEqual(p.leer("k"), "v")
        e.guardar("k", nil)
        XCTAssertNil(e.leer("k"))
    }

    func testCacheDescargaUnaVezYRespetaLimite() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let nodo = NodoFalso()
        let u1 = URL(string: "http://n/api/media/1/archivo")!, u2 = URL(string: "http://n/a.png")!
        let c = CacheMedia(directorio: dir, limiteBytes: 150, transporte: nodo)
        await c.actualizarRequeridas([u1])
        var faltan = await c.faltantes([u1])
        XCTAssertEqual(faltan, 0)
        XCTAssertTrue(try XCTUnwrap(CacheMedia.existente(u1, directorio: dir)).lastPathComponent.hasSuffix(".mp4"))
        await c.actualizarRequeridas([u1])
        XCTAssertEqual(nodo.descargas.count, 1)
        // Al pedir otro, se expulsa el que ya no se necesita.
        await c.actualizarRequeridas([u2])
        XCTAssertNotNil(CacheMedia.existente(u2, directorio: dir))
        XCTAssertNil(CacheMedia.existente(u1, directorio: dir))
        // Más grande que el tope: no se guarda y se avisa.
        let chica = CacheMedia(directorio: dir.appendingPathComponent("x"), limiteBytes: 50, transporte: nodo)
        await chica.actualizarRequeridas([u1])
        faltan = await chica.faltantes([u1])
        XCTAssertEqual(faltan, 1)
        let exc = await chica.nombresExcedidos().count
        XCTAssertEqual(exc, 1)
    }

    func testURLsDeCacheSinDuplicadosNiSvg() throws {
        let v = try VistaPantalla.decodificar(cargarFixture())
        let urls = CacheMedia.urlsDe(v, base: URL(string: "http://n:8787")!).map(\.absoluteString)
        XCTAssertEqual(urls.filter { $0.hasSuffix("m-img/archivo") }.count, 1)
        XCTAssertTrue(urls.contains("https://cdn.ejemplo.co/a.mp4"))
        XCTAssertFalse(urls.contains { $0.contains("youtu") })
    }
}
