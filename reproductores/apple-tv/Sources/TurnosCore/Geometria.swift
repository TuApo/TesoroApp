import Foundation

public struct Rectangulo: Sendable, Equatable {
    public let x: Double, y: Double, ancho: Double, alto: Double
    public init(x: Double, y: Double, ancho: Double, alto: Double) {
        self.x = x; self.y = y; self.ancho = ancho; self.alto = alto
    }
}

/// El lienzo del diseñador: posiciones en % del lienzo y tamaños en unidades de
/// 1 % de la ALTURA (`--u` en la web). Un diseño se ve igual a cualquier resolución.
public struct Lienzo: Sendable, Equatable {
    public let ancho: Double
    public let alto: Double
    public init(ancho: Double, alto: Double) { self.ancho = ancho; self.alto = alto }

    public var u: Double { alto / 100 }

    public func marco(_ b: Bloque) -> Rectangulo {
        Rectangulo(x: b.x / 100 * ancho, y: b.y / 100 * alto, ancho: b.w / 100 * ancho, alto: b.h / 100 * alto)
    }

    /// `tam()` de la web: `estilo.tamano` o, si es 0 o falta, el defecto del tipo.
    public func letra(_ b: Bloque, defecto: Double, factor: Double = 1) -> Double {
        (b.estilo.tamano != 0 ? b.estilo.tamano : defecto) * u * factor
    }

    public func radio(_ b: Bloque) -> Double { b.estilo.radio * u }
    public func relleno(_ b: Bloque) -> Double { b.estilo.relleno * u }
}

public struct ColorRGBA: Sendable, Equatable {
    public let r: Double, g: Double, b: Double, a: Double
    public init(r: Double, g: Double, b: Double, a: Double = 1) { self.r = r; self.g = g; self.b = b; self.a = a }

    /// Acepta #RGB, #RRGGBB, #RRGGBBAA, rgb() y rgba(). Lo demás devuelve nil.
    public init?(css: String?) {
        guard let s = css?.trimmingCharacters(in: .whitespaces).lowercased(), !s.isEmpty else { return nil }
        if s.hasPrefix("#") {
            var h = String(s.dropFirst())
            if h.count == 3 { h = h.map { "\($0)\($0)" }.joined() }
            guard h.count == 6 || h.count == 8, let n = UInt64(h, radix: 16) else { return nil }
            let v = h.count == 6 ? n << 8 | 0xFF : n
            self.init(r: Double(v >> 24 & 0xFF) / 255, g: Double(v >> 16 & 0xFF) / 255,
                      b: Double(v >> 8 & 0xFF) / 255, a: Double(v & 0xFF) / 255)
            return
        }
        guard s.hasPrefix("rgb"), let i = s.firstIndex(of: "("), let f = s.firstIndex(of: ")"), i < f else { return nil }
        let p = s[s.index(after: i)..<f].split(whereSeparator: { $0 == "," || $0 == " " || $0 == "/" })
            .compactMap { Double($0) }
        guard p.count >= 3 else { return nil }
        self.init(r: p[0] / 255, g: p[1] / 255, b: p[2] / 255, a: p.count > 3 ? p[3] : 1)
    }
}

public enum FondoResuelto: Sendable, Equatable {
    case color(ColorRGBA)
    /// Puntos de inicio y fin en coordenadas 0…1 del lienzo.
    case degradado(ColorRGBA, ColorRGBA, inicio: (x: Double, y: Double), fin: (x: Double, y: Double))
    case imagen(url: String, respaldo: ColorRGBA, cubrir: Bool)

    public static func == (a: FondoResuelto, b: FondoResuelto) -> Bool {
        switch (a, b) {
        case let (.color(x), .color(y)): return x == y
        case let (.degradado(c1, c2, i, f), .degradado(d1, d2, j, g)):
            return c1 == d1 && c2 == d2 && i == j && f == g
        case let (.imagen(u, r, c), .imagen(v, s, d)): return u == v && r == s && c == d
        default: return false
        }
    }

    /// Mismos defectos que `fondo()` en vista-render.ts.
    public static func de(_ f: FondoVista?) -> FondoResuelto {
        let base = ColorRGBA(css: "#0B1020")!
        guard let f else { return .color(base) }
        switch f.tipo {
        case "DEGRADADO":
            let rad = (f.angulo ?? 135) * .pi / 180
            let dx = sin(rad) / 2, dy = -cos(rad) / 2
            return .degradado(ColorRGBA(css: f.color) ?? base, ColorRGBA(css: f.color2) ?? ColorRGBA(css: "#1E293B")!,
                              inicio: (0.5 - dx, 0.5 - dy), fin: (0.5 + dx, 0.5 + dy))
        case "IMAGEN":
            if let u = f.url, !u.isEmpty {
                return .imagen(url: u, respaldo: ColorRGBA(css: f.color) ?? ColorRGBA(r: 0, g: 0, b: 0), cubrir: f.ajuste != "CONTENER")
            }
            return .color(ColorRGBA(css: f.color) ?? base)
        default:
            return .color(ColorRGBA(css: f.color) ?? base)
        }
    }
}

public enum Ajuste: Sendable, Equatable {
    case contener, cubrir, estirar
    public init(_ crudo: String?) {
        switch crudo {
        case "CUBRIR": self = .cubrir
        case "ESTIRAR": self = .estirar
        default: self = .contener
        }
    }
}

/// Une una ruta del JSON con la URL del nodo: las rutas propias vienen relativas.
public func resolverURL(_ ruta: String?, base: URL) -> URL? {
    guard let r = ruta?.trimmingCharacters(in: .whitespaces), !r.isEmpty else { return nil }
    let minuscula = r.lowercased()
    if minuscula.hasPrefix("http://") || minuscula.hasPrefix("https://") { return URL(string: r) }
    if minuscula.hasPrefix("data:") { return nil }
    let raiz = base.absoluteString.hasSuffix("/") ? String(base.absoluteString.dropLast()) : base.absoluteString
    return URL(string: raiz + (r.hasPrefix("/") ? r : "/" + r))
}

/// Normaliza lo que escribe el técnico: quita espacios y barra final; `10.0.0.5:8787` → http.
public func normalizarURLNodo(_ texto: String) -> URL? {
    var t = texto.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !t.isEmpty else { return nil }
    if !t.lowercased().hasPrefix("http://") && !t.lowercased().hasPrefix("https://") { t = "http://" + t }
    while t.hasSuffix("/") { t.removeLast() }
    guard let u = URL(string: t), u.host?.isEmpty == false else { return nil }
    return u
}
