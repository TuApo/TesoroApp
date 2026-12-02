import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

// Contrato reproductor ↔ nodo, PLAN-TURNOS-NODO-OFICINA.md §6.4 y §6.5.

public struct RespuestaEmparejar: DesdeJSON, Sendable, Equatable {
    public let estado: String
    public let codigoEmparejamiento: String?
    public let codigoPantalla: String?
    public let nombrePantalla: String?

    public init(json j: JSONValor) {
        estado = j["estado"].cadena ?? ""
        codigoEmparejamiento = j["codigo_emparejamiento"].cadena
        codigoPantalla = j["codigo_pantalla"].cadena
        nombrePantalla = j["nombre_pantalla"].cadena
    }
}

public struct Comando: DesdeJSON, Sendable, Equatable {
    public let id: String
    public let tipo: String
    public let args: JSONValor

    public init(json j: JSONValor) {
        id = j["id"].cadena ?? ""
        tipo = j["tipo"].cadena ?? ""
        args = j["args"]
    }
}

/// Cuerpo del latido. Los nulos se envían explícitos, como en el ejemplo del contrato.
public struct Latido: Sendable, Equatable {
    public var reproductorId: String
    public var tipo = "APPLE_TV"
    public var version: String
    public var resolucion: String
    public var vistaId: String?
    public var guionId: String?
    public var paso: Int?
    public var piezaId: String?
    public var piezaNombre: String?
    public var volumen: Int
    public var audioDesbloqueado: Bool
    public var modo: String
    public var firmaDiseno: String?
    public var mediaFaltante: Int
    public var ultimoError: String?
    public var comandosOk: [String]

    public func aJSON() -> JSONValor {
        func t(_ s: String?) -> JSONValor { s.map(JSONValor.texto) ?? .nulo }
        return .objeto([
            "reproductor_id": .texto(reproductorId), "tipo": .texto(tipo), "version": .texto(version),
            "resolucion": .texto(resolucion), "vista_id": t(vistaId), "guion_id": t(guionId),
            "paso": paso.map { .numero(Double($0)) } ?? .nulo, "pieza_id": t(piezaId), "pieza_nombre": t(piezaNombre),
            "volumen": .numero(Double(volumen)), "audio_desbloqueado": .bool(audioDesbloqueado),
            "modo": .texto(modo), "firma_diseno": t(firmaDiseno), "media_faltante": .numero(Double(mediaFaltante)),
            "ultimo_error": t(ultimoError), "comandos_ok": .lista(comandosOk.map(JSONValor.texto)),
        ])
    }
}

public struct RespuestaHTTP: Sendable {
    public let estado: Int
    public let cuerpo: Data
    public init(estado: Int, cuerpo: Data) { self.estado = estado; self.cuerpo = cuerpo }
}

/// La red, detrás de un protocolo: los tests la reemplazan por un doble.
public protocol Transporte: Sendable {
    func enviar(_ peticion: URLRequest) async throws -> RespuestaHTTP
    /// Descarga a un archivo temporal que pasa a ser de quien llama.
    func descargar(_ url: URL) async throws -> URL
}

public final class TransporteURLSession: Transporte, @unchecked Sendable {
    private let sesion: URLSession

    public init(tiempoLimite: TimeInterval = 8) {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = tiempoLimite
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        sesion = URLSession(configuration: c)
    }

    public func enviar(_ p: URLRequest) async throws -> RespuestaHTTP {
        try await withCheckedThrowingContinuation { (k: CheckedContinuation<RespuestaHTTP, Error>) in
            sesion.dataTask(with: p) { datos, resp, error in
                if let error { k.resume(throwing: error); return }
                k.resume(returning: RespuestaHTTP(estado: (resp as? HTTPURLResponse)?.statusCode ?? 0, cuerpo: datos ?? Data()))
            }.resume()
        }
    }

    public func descargar(_ url: URL) async throws -> URL {
        try await withCheckedThrowingContinuation { (k: CheckedContinuation<URL, Error>) in
            var p = URLRequest(url: url)
            p.timeoutInterval = 120
            sesion.downloadTask(with: p) { temporal, resp, error in
                if let error { k.resume(throwing: error); return }
                let estado = (resp as? HTTPURLResponse)?.statusCode ?? 0
                guard let temporal, (200..<300).contains(estado) else { k.resume(throwing: ErrorNucleo.http(estado)); return }
                // El temporal de URLSession se borra al salir de este bloque.
                let destino = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
                do {
                    try FileManager.default.moveItem(at: temporal, to: destino)
                    k.resume(returning: destino)
                } catch { k.resume(throwing: error) }
            }.resume()
        }
    }
}

/// Las rutas del contrato. El código y el id se escapan para que no alteren la URL.
public struct ClienteNodo: Sendable {
    public let base: URL
    public let transporte: Transporte

    public init(base: URL, transporte: Transporte) { self.base = base; self.transporte = transporte }

    private func url(_ ruta: String, consulta: [(String, String)] = []) throws -> URL {
        var c = URLComponents(url: base, resolvingAgainstBaseURL: false)
        c?.percentEncodedPath = (base.path.hasSuffix("/") ? String(base.path.dropLast()) : base.path) + ruta
        if !consulta.isEmpty { c?.queryItems = consulta.map { URLQueryItem(name: $0.0, value: $0.1) } }
        guard let u = c?.url else { throw ErrorNucleo.urlInvalida }
        return u
    }

    private func segmento(_ s: String) -> String {
        s.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_.~"))) ?? s
    }

    private func post(_ u: URL, _ cuerpo: JSONValor) throws -> URLRequest {
        var p = URLRequest(url: u)
        p.httpMethod = "POST"
        p.setValue("application/json", forHTTPHeaderField: "Content-Type")
        p.httpBody = try JSONEncoder().encode(cuerpo)
        return p
    }

    public func emparejar(reproductorId: String, version: String, resolucion: String) async throws -> RespuestaEmparejar {
        let cuerpo: JSONValor = .objeto(["reproductor_id": .texto(reproductorId), "tipo": .texto("APPLE_TV"),
                                         "version": .texto(version), "resolucion": .texto(resolucion)])
        let r = try await transporte.enviar(post(url("/api/v1/public/turnos/reproductores/emparejar"), cuerpo))
        guard (200..<300).contains(r.estado) else { throw ErrorNucleo.http(r.estado) }
        return try JSONDecoder().decode(RespuestaEmparejar.self, from: r.cuerpo)
    }

    public func pantalla(codigo: String) async throws -> RespuestaHTTP {
        try await transporte.enviar(URLRequest(url: url("/api/v1/public/turnos/pantalla/\(segmento(codigo))")))
    }

    public func comandos(codigo: String, reproductorId: String) async throws -> [Comando] {
        let u = try url("/api/v1/public/turnos/pantalla/\(segmento(codigo))/comandos", consulta: [("reproductor_id", reproductorId)])
        let r = try await transporte.enviar(URLRequest(url: u))
        guard (200..<300).contains(r.estado) else { throw ErrorNucleo.http(r.estado) }
        return try JSONDecoder().decode(JSONValor.self, from: r.cuerpo)["comandos"].modelos(Comando.self)
    }

    public func latido(codigo: String, _ l: Latido) async throws {
        let r = try await transporte.enviar(post(url("/api/v1/public/turnos/pantalla/\(segmento(codigo))/latido"), l.aJSON()))
        guard (200..<300).contains(r.estado) else { throw ErrorNucleo.http(r.estado) }
    }
}
