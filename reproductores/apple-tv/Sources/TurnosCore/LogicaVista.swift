import Foundation

/// Datos vivos con los que se pinta una vista (`DatosVista` en vista-render.ts).
public struct DatosVista: Sendable, Equatable {
    public var oficinaNombre: String
    public var ahora: Date
    public var llamado: Turno?
    public var enCurso: [Turno]
    public var enEspera: [Turno]
    public var piezas: [Media]
    public var playlists: [String: [Media]]

    public init(oficinaNombre: String = "", ahora: Date = Date(), llamado: Turno? = nil, enCurso: [Turno] = [],
                enEspera: [Turno] = [], piezas: [Media] = [], playlists: [String: [Media]] = [:]) {
        self.oficinaNombre = oficinaNombre; self.ahora = ahora; self.llamado = llamado
        self.enCurso = enCurso; self.enEspera = enEspera; self.piezas = piezas; self.playlists = playlists
    }

    /// El turno que ocupa el bloque grande: el que se canta o el primero en curso.
    public var turnoGrande: Turno? { llamado ?? enCurso.first }
}

public enum LogicaVista {
    public static func filas(_ b: Bloque, _ lista: [Turno]) -> [Turno] {
        Array(lista.prefix(max(1, Int(b.numero("max", 6)))))
    }

    /// Solo imagen y video MP4 se reproducen aquí; YouTube, Vimeo, HTML, audio,
    /// curso y texto exigen otro motor y se saltan (se reportan en `ultimo_error`).
    public static func piezaSoportada(_ p: Media) -> Bool {
        guard let u = p.url, !u.isEmpty else { return false }
        let nombre = (p.archivoNombre ?? u).lowercased()
        let mime = p.mime?.lowercased() ?? ""
        switch p.tipo {
        case "IMAGEN": return mime != "image/svg+xml" && !nombre.hasSuffix(".svg")
        case "VIDEO":
            if !mime.isEmpty { return mime == "video/mp4" || mime == "video/quicktime" || mime == "video/x-m4v" }
            return !nombre.hasSuffix(".webm")
        default: return false
        }
    }

    /// Las piezas del bloque sin camas ni perifoneos, como `piezasDe()` de la web.
    public static func piezasCrudas(_ b: Bloque, _ d: DatosVista) -> [Media] {
        let lista: [Media]
        if let pid = b.prop("playlist_id")?.cadena { lista = d.playlists[pid] ?? [] } else { lista = d.piezas }
        return lista.filter { !$0.esCama && $0.intervaloMin == nil }
    }

    public static func piezasDe(_ b: Bloque, _ d: DatosVista) -> [Media] {
        piezasCrudas(b, d).filter(piezaSoportada)
    }

    /// Lo que no se puede pintar en esta vista; termina en `ultimo_error`.
    public static func noSoportado(_ v: Vista, _ d: DatosVista) -> [String] {
        var fuera: [String] = []
        for b in v.bloques {
            switch b.tipo {
            case .noSoportado(let t):
                fuera.append("bloque \(t)")
            case .publicidad:
                fuera += piezasCrudas(b, d).filter { !piezaSoportada($0) }.map { "pieza \($0.tipo) \($0.id)" }
            case .imagen, .logo:
                let u = b.prop("url")?.cadena?.lowercased() ?? (b.tipo == .logo ? "logos/logo_alianza.svg" : "")
                if u.hasSuffix(".svg") || u.hasPrefix("data:") { fuera.append("imagen SVG o data: en bloque \(b.id)") }
            default:
                break
            }
        }
        return fuera
    }

    public static func hora(_ d: Date, formato: String, zona: TimeZone = .current) -> String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = zona
        let c = cal.dateComponents([.hour, .minute], from: d)
        let h = c.hour ?? 0, m = c.minute ?? 0
        let min = m < 10 ? "0\(m)" : "\(m)"
        if formato == "12h" {
            let h12 = h % 12 == 0 ? 12 : h % 12
            return "\(h12):\(min) \(h < 12 ? "a. m." : "p. m.")"
        }
        return (h < 10 ? "0\(h)" : "\(h)") + ":" + min
    }

    /// `EEEE d MMMM` en es-CO, con cada palabra en mayúscula inicial (el CSS usa `capitalize`).
    public static func fecha(_ d: Date, zona: TimeZone = .current) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "es_CO")
        f.timeZone = zona
        f.dateFormat = "EEEE d MMMM"
        return f.string(from: d).capitalized(with: Locale(identifier: "es_CO"))
    }

    /// Velocidad de la marquesina en segundos por recorrido, igual a `marquesinaSeg()`.
    public static func marquesinaSeg(_ b: Bloque) -> Double {
        max(4, 60 - min(55, b.numero("velocidad", 20)))
    }

    /// Vista de reemplazo cuando la pantalla no tiene guion. La web tiene aquí un
    /// layout clásico propio; esto es una aproximación con los bloques por defecto del editor.
    public static func vistaPredeterminada(layout: String, mostrarReloj: Bool) -> Vista {
        func bloque(_ id: String, _ tipo: String, _ x: Double, _ y: Double, _ w: Double, _ h: Double,
                    estilo: [String: JSONValor] = [:], props: [String: JSONValor] = [:]) -> Bloque {
            Bloque(json: .objeto(["id": .texto(id), "tipo": .texto(tipo), "x": .numero(x), "y": .numero(y),
                                  "w": .numero(w), "h": .numero(h), "z": .numero(1),
                                  "estilo": .objeto(estilo), "props": .objeto(props)]))
        }
        let panel: [String: JSONValor] = ["fondo": .texto("#121A33"), "color": .texto("#F8FAFC"), "radio": .numero(2), "relleno": .numero(1.4)]
        let grande: [String: JSONValor] = ["fondo": .texto("#2B59F0"), "color": .texto("#FFFFFF"), "radio": .numero(2.4), "relleno": .numero(2)]
        let mediaEstilo: [String: JSONValor] = ["fondo": .texto("#000000"), "radio": .numero(2)]
        var bloques = [bloque("oficina", "OFICINA", 4, 2, 50, 8, estilo: ["color": .texto("#94A3B8"), "tamano": .numero(2.6), "negrita": .bool(true)])]
        if mostrarReloj {
            bloques.append(bloque("reloj", "RELOJ", 78, 2, 18, 10, estilo: ["color": .texto("#F8FAFC"), "tamano": .numero(4.2), "alinear": .texto("derecha")]))
        }
        switch layout {
        case "SOLO_MEDIA":
            bloques.append(bloque("media", "PUBLICIDAD", 4, 13, 92, 83, estilo: mediaEstilo))
        case "SOLO_TURNOS":
            bloques.append(bloque("turno", "TURNO_LLAMADO", 4, 13, 60, 83, estilo: grande))
            bloques.append(bloque("espera", "LISTA_ESPERA", 66, 13, 30, 83, estilo: panel))
        case "MEDIA_DESTACADO":
            bloques.append(bloque("media", "PUBLICIDAD", 4, 13, 68, 83, estilo: mediaEstilo))
            bloques.append(bloque("turno", "TURNO_LLAMADO", 74, 13, 22, 40, estilo: grande.merging(["tamano": .numero(9)]) { $1 }))
            bloques.append(bloque("espera", "LISTA_ESPERA", 74, 55, 22, 41, estilo: panel))
        default:
            bloques.append(bloque("turno", "TURNO_LLAMADO", 4, 13, 40, 40, estilo: grande))
            bloques.append(bloque("atencion", "LISTA_ATENCION", 4, 55, 19, 41, estilo: panel))
            bloques.append(bloque("espera", "LISTA_ESPERA", 25, 55, 19, 41, estilo: panel))
            bloques.append(bloque("media", "PUBLICIDAD", 46, 13, 50, 83, estilo: mediaEstilo))
        }
        return Vista(id: "predeterminada-\(layout)", nombre: "Predeterminada", fondo: nil, bloques: bloques)
    }
}

/// Rotación de publicidad por bloque, en la misma lógica de `tick()` de vista-render.ts.
public struct RotacionPublicidad: Sendable {
    private struct Estado: Sendable { var indice = 0; var inicio: Date; var espera: TimeInterval; var generacion = 0 }
    private var estados: [String: Estado] = [:]

    public init() {}

    /// Un video propio avisa al terminar; su duración más 15 s es solo la red de seguridad.
    public static func duracion(_ p: Media) -> TimeInterval {
        p.tipo == "VIDEO" ? TimeInterval(max(5, p.duracionSeg) + 15) : TimeInterval(max(3, p.duracionSeg))
    }

    public mutating func avanzar(_ bloque: Bloque, _ piezas: [Media], ahora: Date) {
        guard !piezas.isEmpty else { estados[bloque.id] = nil; return }
        guard var e = estados[bloque.id] else {
            estados[bloque.id] = Estado(inicio: ahora, espera: Self.duracion(piezas[0]))
            return
        }
        let i = e.indice % piezas.count
        if ahora.timeIntervalSince(e.inicio) >= e.espera {
            e.indice = (i + 1) % piezas.count
            e.inicio = ahora
            e.espera = Self.duracion(piezas[e.indice])
            e.generacion += 1
        }
        estados[bloque.id] = e
    }

    /// El video terminó (o falló): pasa a la siguiente pieza sin esperar la red de seguridad.
    public mutating func videoTermino(_ bloqueId: String, _ piezas: [Media], ahora: Date) {
        guard !piezas.isEmpty, var e = estados[bloqueId] else { return }
        e.indice = (e.indice + 1) % piezas.count
        e.inicio = ahora
        e.espera = Self.duracion(piezas[e.indice])
        e.generacion += 1
        estados[bloqueId] = e
    }

    public func pieza(_ bloqueId: String, _ piezas: [Media]) -> Media? {
        guard !piezas.isEmpty else { return nil }
        return piezas[(estados[bloqueId]?.indice ?? 0) % piezas.count]
    }

    /// Cambia al pasar de pieza, incluso si solo hay una: así un video único vuelve a empezar.
    public func generacion(_ bloqueId: String) -> Int { estados[bloqueId]?.generacion ?? 0 }

    public mutating func reiniciar() { estados = [:] }
}
