import Foundation

public enum Fase: Sendable, Equatable {
    case configurar
    case emparejando(codigo: String?, sinConexion: Bool)
    case reproduciendo
}

/// Foto del estado que la UI pinta. No contiene lógica.
public struct EstadoReproductor: Sendable, Equatable {
    public var fase: Fase = .configurar
    public var capa: CapaVista?
    public var datos = DatosVista()
    public var sinRed = false
    public var identificando: String?
    public var silenciado = false
    public var base: URL?
    public var codigoPantalla: String?
    public var rotacion: [String: PiezaEnBloque] = [:]
    public init() {}
}

public struct PiezaEnBloque: Sendable, Equatable {
    public let pieza: Media
    /// Cambia al pasar de pieza; la UI la usa para reiniciar el video.
    public let generacion: Int
}

public struct ConfigReproductor: Sendable {
    public var version = "1.0.0"
    public var resolucion: String
    public var directorioCache: URL
    public var limiteMediaBytes: Int64 = 2 * 1024 * 1024 * 1024
    public var directorioMedia: URL { directorioCache.appendingPathComponent("media", isDirectory: true) }
    public var intervaloSondeo: UInt64 = 3
    public var intervaloLatido: UInt64 = 20
    public init(resolucion: String, directorioCache: URL) {
        self.resolucion = resolucion; self.directorioCache = directorioCache
    }
}

/// El reproductor sin interfaz: sondeo, latido, comandos, guion, llamado y copia en disco.
/// Los bucles solo llaman a `sondear`, `latir` y `tick`, que los tests invocan directamente.
public actor Reproductor {
    public static let fallosParaSinRed = 3
    public static let segundosLlamado: TimeInterval = 12
    public static let segundosIdentificar: TimeInterval = 10

    private let config: ConfigReproductor
    private let almacen: AlmacenClaves
    private let transporte: Transporte
    private let reproductorId: String
    private let ahora: @Sendable () -> Date
    private let alCambiar: @Sendable (EstadoReproductor) -> Void
    private let alLlamar: @Sendable () -> Void

    private var estado = EstadoReproductor()
    private var cliente: ClienteNodo?
    private var cache: CacheMedia?
    private var copia: CopiaPantalla
    private var vista: VistaPantalla?
    private var guion = MotorGuion()
    private var detector = DetectorLlamado()
    private var rotacion = RotacionPublicidad()
    private var finLlamado: Date?
    private var finIdentificar: Date?
    private var fallos = 0
    private var veces404 = 0
    private var acusesPendientes: [String] = []
    private var ejecutados: [String] = []
    private var errorRed: String?
    private var mediaFaltante = 0
    private var excedidas = 0
    private var bucles: [Task<Void, Never>] = []

    public init(config: ConfigReproductor, almacen: AlmacenClaves, transporte: Transporte, reproductorId: String,
                ahora: @escaping @Sendable () -> Date = { Date() },
                alCambiar: @escaping @Sendable (EstadoReproductor) -> Void = { _ in },
                alLlamar: @escaping @Sendable () -> Void = {}) {
        self.config = config; self.almacen = almacen; self.transporte = transporte
        self.reproductorId = reproductorId; self.ahora = ahora
        self.alCambiar = alCambiar; self.alLlamar = alLlamar
        copia = CopiaPantalla(directorio: config.directorioCache)
    }

    // MARK: Ciclo de vida

    /// Lee ajustes y deja la fase correcta. Con pantalla asignada y copia en disco
    /// pinta de inmediato, sin esperar a la red.
    public func preparar() {
        estado.silenciado = almacen.leer(Claves.silenciado) == "1"
        guard let texto = almacen.leer(Claves.nodoURL), let base = normalizarURLNodo(texto) else {
            cliente = nil
            estado.base = nil
            estado.fase = .configurar
            publicar()
            return
        }
        cliente = ClienteNodo(base: base, transporte: transporte)
        cache = CacheMedia(directorio: config.directorioMedia,
                           limiteBytes: config.limiteMediaBytes, transporte: transporte)
        estado.base = base
        if let codigo = almacen.leer(Claves.codigoPantalla) {
            estado.codigoPantalla = codigo
            estado.fase = .reproduciendo
            if vista == nil, let c = copia.cargar() { aplicar(c, sinRed: true) }
        } else {
            estado.fase = .emparejando(codigo: nil, sinConexion: false)
        }
        publicar()
    }

    public func iniciarBucles() {
        detenerBucles()
        preparar()
        let s = config.intervaloSondeo, l = config.intervaloLatido
        bucles = [
            Task { [weak self] in
                while !Task.isCancelled { await self?.sondear(); try? await Task.sleep(nanoseconds: s * 1_000_000_000) }
            },
            Task { [weak self] in
                while !Task.isCancelled { await self?.latir(); try? await Task.sleep(nanoseconds: l * 1_000_000_000) }
            },
            Task { [weak self] in
                while !Task.isCancelled { await self?.tick(); try? await Task.sleep(nanoseconds: 1_000_000_000) }
            },
        ]
    }

    public func detenerBucles() {
        bucles.forEach { $0.cancel() }
        bucles = []
    }

    /// Guarda la configuración del técnico y reinicia. Un código manual (`codigo_publico`) evita emparejar.
    public func configurar(urlNodo: String, codigoManual: String?) -> Bool {
        guard let u = normalizarURLNodo(urlNodo) else { return false }
        almacen.guardar(Claves.nodoURL, u.absoluteString)
        let c = codigoManual?.trimmingCharacters(in: .whitespacesAndNewlines)
        olvidarPantalla()
        if let c, !c.isEmpty { almacen.guardar(Claves.codigoPantalla, c) }
        preparar()
        return true
    }

    public func desemparejar() {
        olvidarPantalla()
        preparar()
    }

    private func olvidarPantalla() {
        almacen.guardar(Claves.codigoPantalla, nil)
        almacen.guardar(Claves.nombrePantalla, nil)
        copia.borrar()
        vista = nil
        guion = MotorGuion()
        detector = DetectorLlamado()
        rotacion.reiniciar()
        estado.capa = nil
        estado.datos = DatosVista()
        estado.codigoPantalla = nil
        estado.sinRed = false
        finLlamado = nil
        fallos = 0
        veces404 = 0
    }

    // MARK: Sondeo

    public func sondear() async {
        guard let cliente else { return }
        guard let codigo = estado.codigoPantalla else {
            await emparejar(cliente)
            return
        }
        async let pantalla: Void = sondearPantalla(cliente, codigo)
        async let comandos = traerComandos(cliente, codigo)
        _ = await pantalla
        await ejecutar(await comandos)
    }

    private func emparejar(_ c: ClienteNodo) async {
        do {
            let r = try await c.emparejar(reproductorId: reproductorId, version: config.version, resolucion: config.resolucion)
            if r.estado == "ASIGNADO", let codigo = r.codigoPantalla, !codigo.isEmpty {
                almacen.guardar(Claves.codigoPantalla, codigo)
                almacen.guardar(Claves.nombrePantalla, r.nombrePantalla)
                estado.codigoPantalla = codigo
                estado.fase = .reproduciendo
                veces404 = 0
                publicar()
                await sondearPantalla(c, codigo)
                return
            }
            estado.fase = .emparejando(codigo: r.codigoEmparejamiento, sinConexion: false)
        } catch {
            var previo: String?
            if case .emparejando(let cod, _) = estado.fase { previo = cod }
            estado.fase = .emparejando(codigo: previo, sinConexion: true)
        }
        publicar()
    }

    private func sondearPantalla(_ c: ClienteNodo, _ codigo: String) async {
        do {
            let r = try await c.pantalla(codigo: codigo)
            if r.estado == 404 {
                veces404 += 1
                if veces404 >= 3 { desemparejar() }
                return
            }
            guard (200..<300).contains(r.estado) else { throw ErrorNucleo.http(r.estado) }
            let v = try VistaPantalla.decodificar(r.cuerpo)
            veces404 = 0
            fallos = 0
            errorRed = nil
            copia.guardar(r.cuerpo)
            aplicar(v, sinRed: false)
            publicar()
        } catch {
            veces404 = 0
            fallos += 1
            errorRed = "Sin respuesta del nodo: \(error)"
            if fallos >= Self.fallosParaSinRed || vista == nil { pasarASinRed() }
            publicar()
        }
    }

    /// Sin red: última copia, cola vacía y aviso discreto. El diseño y la media siguen.
    private func pasarASinRed() {
        if vista == nil, let c = copia.cargar() {
            aplicar(c, sinRed: true)
        } else if var v = vista {
            v.enCurso = []
            v.enEspera = []
            aplicar(v, sinRed: true)
        }
        estado.sinRed = true
    }

    private func aplicar(_ v: VistaPantalla, sinRed: Bool) {
        let t = ahora()
        vista = v
        estado.sinRed = sinRed
        guion.aplicar(v.diseno, ahora: t)
        if !sinRed, let nuevo = detector.procesar(v.enCurso) {
            finLlamado = t.addingTimeInterval(Self.segundosLlamado)
            estado.datos.llamado = nuevo
            guion.saltoDeLlamado(ahora: t)
            if v.sonido && !estado.silenciado { alLlamar() }
        }
        if sinRed { estado.datos.llamado = nil; finLlamado = nil }
        estado.datos.oficinaNombre = v.oficinaNombre
        estado.datos.ahora = t
        estado.datos.enCurso = v.enCurso
        estado.datos.enEspera = v.enEspera
        estado.datos.piezas = v.piezas
        estado.datos.playlists = v.diseno?.playlists ?? [:]
        estado.capa = capaActual(v)
        refrescarRotacion(t)
        if !sinRed, let base = estado.base, let cache {
            let urls = CacheMedia.urlsDe(v, base: base)
            Task { [weak self] in
                await cache.actualizarRequeridas(urls)
                let f = await cache.faltantes(urls)
                let e = await cache.nombresExcedidos().count
                await self?.anotarMedia(faltante: f, excedidas: e)
            }
        }
    }

    private func anotarMedia(faltante: Int, excedidas e: Int) {
        mediaFaltante = faltante
        excedidas = e
    }

    /// Sin guion se usa una vista armada desde el layout de la pantalla.
    private func capaActual(_ v: VistaPantalla) -> CapaVista? {
        if let c = guion.capa { return c }
        let p = LogicaVista.vistaPredeterminada(layout: v.layout, mostrarReloj: v.mostrarReloj)
        return CapaVista(clave: 0, vista: p, transicion: .ninguna, ms: 0)
    }

    // MARK: Reloj

    public func tick() {
        let t = ahora()
        if let fin = finLlamado, t >= fin {
            finLlamado = nil
            estado.datos.llamado = nil
        }
        if let fin = finIdentificar, t >= fin {
            finIdentificar = nil
            estado.identificando = nil
        }
        guard let v = vista else { publicar(); return }
        guion.avanzar(ahora: t)
        estado.capa = capaActual(v)
        estado.datos.ahora = t
        refrescarRotacion(t)
        publicar()
    }

    private func refrescarRotacion(_ t: Date) {
        var mapa: [String: PiezaEnBloque] = [:]
        for b in estado.capa?.vista.bloques ?? [] where b.tipo == .publicidad {
            let piezas = LogicaVista.piezasDe(b, estado.datos)
            rotacion.avanzar(b, piezas, ahora: t)
            if let p = rotacion.pieza(b.id, piezas) {
                mapa[b.id] = PiezaEnBloque(pieza: p, generacion: rotacion.generacion(b.id))
            }
        }
        estado.rotacion = mapa
    }

    public func videoTermino(bloqueId: String) {
        guard let b = estado.capa?.vista.bloques.first(where: { $0.id == bloqueId }) else { return }
        rotacion.videoTermino(bloqueId, LogicaVista.piezasDe(b, estado.datos), ahora: ahora())
        refrescarRotacion(ahora())
        publicar()
    }

    // MARK: Comandos

    /// Un 404 aquí es un nodo que aún no tiene comandos: no cuenta como pantalla borrada.
    private func traerComandos(_ c: ClienteNodo, _ codigo: String) async -> [Comando] {
        (try? await c.comandos(codigo: codigo, reproductorId: reproductorId)) ?? []
    }

    /// El nodo repite un comando hasta recibir el acuse del latido (cada 20 s), mientras
    /// se sondea cada 3 s: por eso se recuerda lo ejecutado y cada id corre una sola vez.
    private func ejecutar(_ comandos: [Comando]) async {
        for c in comandos where !c.id.isEmpty && !ejecutados.contains(c.id) {
            ejecutados.append(c.id)
            if ejecutados.count > 200 { ejecutados.removeFirst(ejecutados.count - 200) }
            acusesPendientes.append(c.id)
            switch c.tipo {
            case "identificar":
                estado.identificando = almacen.leer(Claves.nombrePantalla) ?? vista?.nombre ?? "Pantalla"
                finIdentificar = ahora().addingTimeInterval(Self.segundosIdentificar)
            case "silenciar":
                estado.silenciado = true
                almacen.guardar(Claves.silenciado, "1")
            case "activar_audio":
                estado.silenciado = false
                almacen.guardar(Claves.silenciado, "0")
            case "recargar":
                await recargar(reiniciarRotacion: true)
            case "aplicar_diseno":
                await recargar(reiniciarRotacion: false)
            default:
                errorRed = "Comando desconocido: \(c.tipo)"
            }
            publicar()
        }
    }

    /// Vuelve a pedir la pantalla y rearma el guion aunque la firma no haya cambiado.
    private func recargar(reiniciarRotacion: Bool) async {
        guard let cliente, let codigo = estado.codigoPantalla else { return }
        if reiniciarRotacion { rotacion.reiniciar() }
        await sondearPantalla(cliente, codigo)
        if let v = vista, !estado.sinRed {
            guion.aplicar(v.diseno, ahora: ahora(), forzar: true)
            estado.capa = capaActual(v)
        }
    }

    // MARK: Latido

    public func latir() async {
        guard let cliente, let codigo = estado.codigoPantalla else { return }
        let l = latidoActual()
        do {
            try await cliente.latido(codigo: codigo, l)
            // Solo se olvidan los acuses que el nodo recibió de verdad.
            acusesPendientes.removeAll { l.comandosOk.contains($0) }
        } catch {
            errorRed = "Latido sin respuesta: \(error)"
        }
    }

    public func latidoActual() -> Latido {
        let bloquePieza = estado.capa?.vista.bloques.first { estado.rotacion[$0.id] != nil }
        let pieza = bloquePieza.flatMap { estado.rotacion[$0.id]?.pieza }
        let enGuion = vista?.diseno?.guion != nil && guion.hayDiseno
        return Latido(reproductorId: reproductorId, version: config.version, resolucion: config.resolucion,
                      vistaId: enGuion ? estado.capa?.vista.id : nil,
                      guionId: vista?.diseno?.guion?.id,
                      paso: enGuion ? guion.paso : nil,
                      piezaId: pieza?.id, piezaNombre: pieza?.titulo,
                      volumen: estado.silenciado ? 0 : 100,
                      audioDesbloqueado: !estado.silenciado,
                      modo: "NODO",
                      firmaDiseno: vista?.diseno?.firma,
                      mediaFaltante: mediaFaltante,
                      ultimoError: ultimoError(),
                      comandosOk: acusesPendientes)
    }

    private func ultimoError() -> String? {
        var partes: [String] = []
        if let c = estado.capa {
            var vistos = Set<String>()
            partes += LogicaVista.noSoportado(c.vista, estado.datos).filter { vistos.insert($0).inserted }.map { "No soportado: \($0)" }
        }
        if excedidas > 0 { partes.append("Media sobre el límite de disco: \(excedidas)") }
        if let errorRed { partes.append(errorRed) }
        guard !partes.isEmpty else { return nil }
        return String(partes.joined(separator: "; ").prefix(500))
    }

    private func publicar() { alCambiar(estado) }

    public func foto() -> EstadoReproductor { estado }
}
