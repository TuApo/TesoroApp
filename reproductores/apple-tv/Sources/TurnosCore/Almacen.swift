import Foundation

/// Identidad y ajustes. En la app: UserDefaults con copia en Keychain.
public protocol AlmacenClaves: Sendable {
    func leer(_ clave: String) -> String?
    func guardar(_ clave: String, _ valor: String?)
}

public final class AlmacenUserDefaults: AlmacenClaves, @unchecked Sendable {
    private let d: UserDefaults
    public init(_ d: UserDefaults = .standard) { self.d = d }
    public func leer(_ clave: String) -> String? { d.string(forKey: clave) }
    public func guardar(_ clave: String, _ valor: String?) {
        if let valor { d.set(valor, forKey: clave) } else { d.removeObject(forKey: clave) }
    }
}

public final class AlmacenMemoria: AlmacenClaves, @unchecked Sendable {
    private var m: [String: String] = [:]
    private let cerrojo = NSLock()
    public init() {}
    public func leer(_ clave: String) -> String? { cerrojo.lock(); defer { cerrojo.unlock() }; return m[clave] }
    public func guardar(_ clave: String, _ valor: String?) { cerrojo.lock(); defer { cerrojo.unlock() }; m[clave] = valor }
}

/// Escribe en los dos y lee del principal; si el principal se purgó, restaura desde la copia.
public struct AlmacenEspejado: AlmacenClaves {
    private let principal: AlmacenClaves
    private let copia: AlmacenClaves
    public init(principal: AlmacenClaves, copia: AlmacenClaves) { self.principal = principal; self.copia = copia }

    public func leer(_ clave: String) -> String? {
        if let v = principal.leer(clave) { return v }
        guard let v = copia.leer(clave) else { return nil }
        principal.guardar(clave, v)
        return v
    }

    public func guardar(_ clave: String, _ valor: String?) {
        principal.guardar(clave, valor)
        copia.guardar(clave, valor)
    }
}

public enum Claves {
    public static let reproductorId = "reproductor_id"
    public static let nodoURL = "nodo_url"
    public static let codigoPantalla = "codigo_pantalla"
    public static let nombrePantalla = "nombre_pantalla"
    public static let silenciado = "silenciado"
}

/// Si el almacén principal se borró pero la copia sobrevive, se restaura: el TV no
/// vuelve a pedir emparejamiento. Sin ninguno de los dos se genera un UUID nuevo.
public func identidadReproductor(principal: AlmacenClaves, copia: AlmacenClaves?) -> String {
    let valido: (String?) -> String? = { s in s.flatMap { UUID(uuidString: $0) != nil ? $0 : nil } }
    let id = valido(principal.leer(Claves.reproductorId)) ?? valido(copia?.leer(Claves.reproductorId))
        ?? UUID().uuidString.lowercased()
    principal.guardar(Claves.reproductorId, id)
    copia?.guardar(Claves.reproductorId, id)
    return id
}

/// Última copia de la pantalla en disco. Se guarda SIN la cola: al arrancar sin
/// red el diseño sigue, la cola queda vacía y no quedan nombres en el disco.
public struct CopiaPantalla: Sendable {
    public let archivo: URL
    public init(directorio: URL) { archivo = directorio.appendingPathComponent("ultima-pantalla.json") }

    public func guardar(_ datos: Data) {
        guard var o = (try? JSONSerialization.jsonObject(with: datos)) as? [String: Any] else { return }
        o["en_curso"] = [Any]()
        o["en_espera"] = [Any]()
        guard let limpio = try? JSONSerialization.data(withJSONObject: o) else { return }
        try? FileManager.default.createDirectory(at: archivo.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? limpio.write(to: archivo, options: .atomic)
    }

    public func cargar() -> VistaPantalla? {
        guard let d = try? Data(contentsOf: archivo) else { return nil }
        return try? VistaPantalla.decodificar(d)
    }

    public func borrar() { try? FileManager.default.removeItem(at: archivo) }
}

/// Caché de media en disco, con tope: expulsa lo descargado hace más tiempo y
/// nunca lo que la pantalla necesita. tvOS puede vaciar Caches: entonces se vuelve a bajar.
public actor CacheMedia {
    public let directorio: URL
    public let limiteBytes: Int64
    private let transporte: Transporte
    private var enCurso = false
    private var pendientes: [URL] = []
    private var requeridas: Set<String> = []
    private var excedidas: Set<String> = []

    public init(directorio: URL, limiteBytes: Int64, transporte: Transporte) {
        self.directorio = directorio; self.limiteBytes = limiteBytes; self.transporte = transporte
    }

    /// Nombre estable por URL (FNV-1a de 64 bits): sin criptografía ni dependencias.
    /// Las rutas `/media/{id}/archivo` no traen extensión y AVPlayer la necesita para
    /// abrir un archivo local: se les pone `.mp4`. Las imágenes se leen por contenido,
    /// así que la extensión no las afecta.
    public static func nombreLocal(_ url: URL) -> String {
        var h: UInt64 = 0xcbf29ce484222325
        for b in url.absoluteString.utf8 { h = (h ^ UInt64(b)) &* 0x100000001b3 }
        let ext = url.pathExtension.lowercased()
        return String(h, radix: 16) + "." + (ext.isEmpty || ext.count > 5 ? "mp4" : ext)
    }

    /// Archivo en disco o nil. No toca el estado del actor: la UI lo llama directamente.
    public static func existente(_ url: URL, directorio: URL) -> URL? {
        let r = directorio.appendingPathComponent(nombreLocal(url))
        return FileManager.default.fileExists(atPath: r.path) ? r : nil
    }

    private func existente(_ url: URL) -> URL? { Self.existente(url, directorio: directorio) }

    public func actualizarRequeridas(_ urls: [URL]) async {
        requeridas = Set(urls.map(Self.nombreLocal))
        pendientes = urls.filter { existente($0) == nil && !excedidas.contains(Self.nombreLocal($0)) }
        await procesarCola()
    }

    public func faltantes(_ urls: [URL]) -> Int { urls.filter { existente($0) == nil }.count }

    public func nombresExcedidos() -> Set<String> { excedidas }

    private func procesarCola() async {
        guard !enCurso else { return }
        enCurso = true
        defer { enCurso = false }
        while !pendientes.isEmpty {
            let u = pendientes.removeFirst()
            guard existente(u) == nil else { continue }
            do {
                let tmp = try await transporte.descargar(u)
                try instalar(tmp, en: directorio.appendingPathComponent(Self.nombreLocal(u)))
            } catch {
                continue // Se reintenta en la siguiente actualización.
            }
        }
    }

    private func instalar(_ tmp: URL, en destino: URL) throws {
        let fm = FileManager.default
        try fm.createDirectory(at: directorio, withIntermediateDirectories: true)
        let tam = (try? fm.attributesOfItem(atPath: tmp.path)[.size] as? NSNumber)?.int64Value ?? 0
        if tam > limiteBytes {
            excedidas.insert(destino.lastPathComponent)
            try? fm.removeItem(at: tmp)
            return
        }
        try? fm.removeItem(at: destino)
        try fm.moveItem(at: tmp, to: destino)
        expulsar()
    }

    private func expulsar() {
        let fm = FileManager.default
        guard let nombres = try? fm.contentsOfDirectory(atPath: directorio.path) else { return }
        var items: [(nombre: String, tam: Int64, fecha: Date)] = nombres.compactMap { n in
            guard let a = try? fm.attributesOfItem(atPath: directorio.appendingPathComponent(n).path) else { return nil }
            return (n, (a[.size] as? NSNumber)?.int64Value ?? 0, a[.modificationDate] as? Date ?? .distantPast)
        }
        var total = items.reduce(Int64(0)) { $0 + $1.tam }
        items.sort { $0.fecha < $1.fecha }
        for i in items where total > limiteBytes && !requeridas.contains(i.nombre) {
            try? fm.removeItem(at: directorio.appendingPathComponent(i.nombre))
            total -= i.tam
        }
    }

    /// Rutas a tener en disco para este diseño: imágenes y videos de las vistas y sus fondos.
    public nonisolated static func urlsDe(_ v: VistaPantalla, base: URL) -> [URL] {
        var rutas: [String?] = v.piezas.filter(LogicaVista.piezaSoportada).map(\.url)
        for lista in (v.diseno?.playlists ?? [:]).values { rutas += lista.filter(LogicaVista.piezaSoportada).map(\.url) }
        for vista in v.diseno?.vistas ?? [] {
            if vista.fondo?.tipo == "IMAGEN" { rutas.append(vista.fondo?.url) }
            for b in vista.bloques where b.tipo == .imagen || b.tipo == .logo { rutas.append(b.prop("url")?.cadena) }
        }
        var vistos = Set<String>()
        return rutas.compactMap { resolverURL($0, base: base) }
            .filter { !$0.path.lowercased().hasSuffix(".svg") && vistos.insert($0.absoluteString).inserted }
    }
}
