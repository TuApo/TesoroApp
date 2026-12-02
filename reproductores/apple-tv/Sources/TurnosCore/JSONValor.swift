import Foundation

/// Cualquier JSON. Es la base de la decodificación tolerante: primero se lee el
/// árbol y luego cada modelo saca lo que entiende, sin que un campo faltante o
/// de otro tipo tumbe la pantalla.
public enum JSONValor: Sendable, Equatable, Codable {
    case nulo
    case bool(Bool)
    case numero(Double)
    case texto(String)
    case lista([JSONValor])
    case objeto([String: JSONValor])

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .nulo }
        else if let v = try? c.decode(Bool.self) { self = .bool(v) }
        else if let v = try? c.decode(Double.self) { self = .numero(v) }
        else if let v = try? c.decode(String.self) { self = .texto(v) }
        else if let v = try? c.decode([JSONValor].self) { self = .lista(v) }
        else if let v = try? c.decode([String: JSONValor].self) { self = .objeto(v) }
        else { self = .nulo }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .nulo: try c.encodeNil()
        case .bool(let v): try c.encode(v)
        case .numero(let v): try c.encode(v)
        case .texto(let v): try c.encode(v)
        case .lista(let v): try c.encode(v)
        case .objeto(let v): try c.encode(v)
        }
    }

    public subscript(_ clave: String) -> JSONValor {
        if case .objeto(let o) = self { return o[clave] ?? .nulo }
        return .nulo
    }

    /// Texto; un número o booleano se convierte (un `codigo` numérico no rompe).
    public var cadena: String? {
        switch self {
        case .texto(let v): return v
        case .numero(let v):
            return v.isFinite && v == v.rounded() && abs(v) < 1e15 ? String(Int64(v)) : String(v)
        case .bool(let v): return v ? "true" : "false"
        default: return nil
        }
    }

    public var doble: Double? {
        switch self {
        case .numero(let v): return v.isFinite ? v : nil
        case .texto(let v):
            guard let d = Double(v.trimmingCharacters(in: .whitespaces)), d.isFinite else { return nil }
            return d
        default: return nil
        }
    }

    public var entero: Int? {
        guard let d = doble, abs(d) < 1e15 else { return nil }
        return Int(d)
    }

    public var booleano: Bool? {
        switch self {
        case .bool(let v): return v
        case .numero(let v): return v != 0
        case .texto(let v):
            switch v.lowercased() {
            case "true", "1": return true
            case "false", "0": return false
            default: return nil
            }
        default: return nil
        }
    }

    public var elementos: [JSONValor] {
        if case .lista(let l) = self { return l }
        return []
    }

    public var diccionario: [String: JSONValor] {
        if case .objeto(let o) = self { return o }
        return [:]
    }

    public var esNulo: Bool {
        if case .nulo = self { return true }
        return false
    }
}

/// Modelo que se construye desde el árbol JSON y por tanto nunca lanza por un
/// campo mal formado.
public protocol DesdeJSON: Decodable {
    init(json: JSONValor)
}

extension DesdeJSON {
    public init(from decoder: Decoder) throws {
        self.init(json: try JSONValor(from: decoder))
    }
}

extension JSONValor {
    /// Lista de modelos: los elementos que no son objetos se descartan.
    func modelos<T: DesdeJSON>(_: T.Type) -> [T] {
        elementos.compactMap { e in
            if case .objeto = e { return T(json: e) }
            return nil
        }
    }

    func modelo<T: DesdeJSON>(_: T.Type) -> T? {
        if case .objeto = self { return T(json: self) }
        return nil
    }
}
