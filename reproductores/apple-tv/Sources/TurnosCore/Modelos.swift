import Foundation

// Espejo de lo que entrega GET /api/v1/public/turnos/pantalla/{codigo}
// (VistaPantallaOut en ms-turnos; `VistaPantalla` en turnos.service.ts).
// Solo se leen los campos que este reproductor usa.

public struct Turno: DesdeJSON, Sendable, Equatable {
    public let id: String
    public let codigo: String
    public let estado: String
    public let servicioNombre: String?
    public let nombre: String?
    public let puntoNombre: String?
    public let areaId: String?
    public let areaNombre: String?
    public let areaReferencia: String?
    public let llamadoEn: String?
    public let llamadas: Int

    public init(json j: JSONValor) {
        id = j["id"].cadena ?? ""
        codigo = j["codigo"].cadena ?? ""
        estado = j["estado"].cadena ?? ""
        servicioNombre = j["servicio_nombre"].cadena
        nombre = j["nombre"].cadena
        puntoNombre = j["punto_nombre"].cadena
        areaId = j["area_id"].cadena
        areaNombre = j["area_nombre"].cadena
        areaReferencia = j["area_referencia"].cadena
        llamadoEn = j["llamado_en"].cadena
        llamadas = j["llamadas"].entero ?? 0
    }
}

public struct Media: DesdeJSON, Sendable, Equatable {
    public let id: String
    public let tipo: String
    public let titulo: String
    public let url: String?
    public let mime: String?
    public let archivoNombre: String?
    public let duracionSeg: Int
    public let ajuste: String
    public let silenciado: Bool
    public let esCama: Bool
    public let intervaloMin: Int?

    public init(json j: JSONValor) {
        id = j["id"].cadena ?? ""
        tipo = j["tipo"].cadena ?? ""
        titulo = j["titulo"].cadena ?? ""
        url = j["url"].cadena
        mime = j["mime"].cadena
        archivoNombre = j["archivo_nombre"].cadena
        duracionSeg = j["duracion_seg"].entero ?? 0
        ajuste = j["ajuste"].cadena ?? "CONTENER"
        silenciado = j["silenciado"].booleano ?? false
        esCama = j["es_cama"].booleano ?? false
        intervaloMin = j["intervalo_min"].entero
    }
}

public enum TipoBloque: Sendable, Equatable {
    case turnoLlamado, listaAtencion, listaEspera, publicidad, reloj, texto, imagen, logo, oficina
    /// CROQUIS, QR, NOTIFICACIONES o un tipo futuro: se deja en blanco y se reporta.
    case noSoportado(String)

    public init(_ crudo: String) {
        switch crudo {
        case "TURNO_LLAMADO": self = .turnoLlamado
        case "LISTA_ATENCION": self = .listaAtencion
        case "LISTA_ESPERA": self = .listaEspera
        case "PUBLICIDAD": self = .publicidad
        case "RELOJ": self = .reloj
        case "TEXTO": self = .texto
        case "IMAGEN": self = .imagen
        case "LOGO": self = .logo
        case "OFICINA": self = .oficina
        default: self = .noSoportado(crudo)
        }
    }
}

public enum Alineacion: String, Sendable { case izquierda, centro, derecha }

/// Las claves de bloques y fondo no pasan por snake_case: viajan tal cual se diseñaron.
public struct EstiloBloque: DesdeJSON, Sendable, Equatable {
    public let fondo: String?
    public let color: String?
    public let radio: Double
    public let relleno: Double
    public let opacidad: Double
    public let tamano: Double
    public let alinear: Alineacion?
    public let sombra: Bool
    public let borde: String?
    public let negrita: Bool?

    public init(json j: JSONValor) {
        fondo = j["fondo"].cadena
        color = j["color"].cadena
        radio = j["radio"].doble ?? 0
        relleno = j["relleno"].doble ?? 0
        opacidad = j["opacidad"].doble ?? 1
        tamano = j["tamano"].doble ?? 0
        alinear = j["alinear"].cadena.flatMap(Alineacion.init(rawValue:))
        sombra = j["sombra"].booleano ?? false
        borde = j["borde"].cadena
        negrita = j["negrita"].booleano
    }
}

public struct Bloque: DesdeJSON, Sendable, Equatable {
    public let id: String
    public let tipo: TipoBloque
    public let x: Double
    public let y: Double
    public let w: Double
    public let h: Double
    public let z: Double
    public let estilo: EstiloBloque
    public let props: JSONValor

    public init(json j: JSONValor) {
        tipo = TipoBloque(j["tipo"].cadena ?? "")
        x = j["x"].doble ?? 0
        y = j["y"].doble ?? 0
        // Sin id se deriva uno estable: un id al azar reiniciaría el video en cada sondeo.
        id = j["id"].cadena ?? "\(j["tipo"].cadena ?? "bloque")-\(x)-\(y)"
        w = j["w"].doble ?? 0
        h = j["h"].doble ?? 0
        z = j["z"].doble ?? 0
        estilo = EstiloBloque(json: j["estilo"])
        props = j["props"]
    }

    /// Como `prop()` de la web: nulo o cadena vacía valen por el defecto.
    public func prop(_ clave: String) -> JSONValor? {
        let v = props[clave]
        if v.esNulo { return nil }
        if case .texto("") = v { return nil }
        return v
    }
    public func texto(_ clave: String, _ defecto: String) -> String { prop(clave)?.cadena ?? defecto }
    public func bandera(_ clave: String, _ defecto: Bool) -> Bool { prop(clave)?.booleano ?? defecto }
    public func numero(_ clave: String, _ defecto: Double) -> Double { prop(clave)?.doble ?? defecto }
}

public struct FondoVista: DesdeJSON, Sendable, Equatable {
    public let tipo: String
    public let color: String?
    public let color2: String?
    public let angulo: Double?
    public let url: String?
    public let ajuste: String?

    public init(json j: JSONValor) {
        tipo = j["tipo"].cadena ?? "COLOR"
        color = j["color"].cadena
        color2 = j["color2"].cadena
        angulo = j["angulo"].doble
        url = j["url"].cadena
        ajuste = j["ajuste"].cadena
    }
}

public struct Vista: DesdeJSON, Sendable, Equatable {
    public let id: String
    public let nombre: String
    public let fondo: FondoVista?
    public let bloques: [Bloque]

    public init(json j: JSONValor) {
        id = j["id"].cadena ?? ""
        nombre = j["nombre"].cadena ?? ""
        fondo = j["fondo"].modelo(FondoVista.self)
        bloques = j["bloques"].modelos(Bloque.self)
    }

    public init(id: String, nombre: String, fondo: FondoVista?, bloques: [Bloque]) {
        self.id = id; self.nombre = nombre; self.fondo = fondo; self.bloques = bloques
    }

    /// Bloques de atrás hacia adelante. El orden es estable, como `sort` en JavaScript.
    public var bloquesOrdenados: [Bloque] {
        bloques.enumerated()
            .sorted { $0.element.z != $1.element.z ? $0.element.z < $1.element.z : $0.offset < $1.offset }
            .map(\.element)
    }
}

public enum Transicion: Sendable, Equatable {
    case ninguna, fundido, deslizarIzquierda, deslizarArriba, zoom

    public init(_ crudo: String?) {
        switch crudo {
        case "NINGUNA": self = .ninguna
        case "DESLIZAR_IZQUIERDA": self = .deslizarIzquierda
        case "DESLIZAR_ARRIBA": self = .deslizarArriba
        case "ZOOM": self = .zoom
        default: self = .fundido
        }
    }
}

public struct Paso: DesdeJSON, Sendable, Equatable {
    public let vistaId: String
    public let duracionSeg: Int
    public let transicion: Transicion
    public let transicionMs: Int

    public init(json j: JSONValor) {
        vistaId = j["vista_id"].cadena ?? ""
        duracionSeg = j["duracion_seg"].entero ?? 0
        transicion = Transicion(j["transicion"].cadena)
        transicionMs = j["transicion_ms"].entero ?? 600
    }
}

public struct Guion: DesdeJSON, Sendable, Equatable {
    public let id: String
    public let pasos: [Paso]
    public let alLlamarVistaId: String?
    public let alLlamarSeg: Int

    public init(json j: JSONValor) {
        id = j["id"].cadena ?? ""
        pasos = j["pasos"].modelos(Paso.self)
        alLlamarVistaId = j["al_llamar_vista_id"].cadena
        alLlamarSeg = j["al_llamar_seg"].entero ?? 0
    }
}

public struct DisenoResuelto: DesdeJSON, Sendable, Equatable {
    public let guion: Guion?
    public let vistas: [Vista]
    public let playlists: [String: [Media]]
    public let firma: String

    public init(json j: JSONValor) {
        guion = j["guion"].modelo(Guion.self)
        vistas = j["vistas"].modelos(Vista.self)
        playlists = j["playlists"].diccionario.mapValues { $0.modelos(Media.self) }
        firma = j["firma"].cadena ?? ""
    }
}

public struct VistaPantalla: DesdeJSON, Sendable, Equatable {
    public let pantallaId: String
    public let nombre: String
    public let layout: String
    public let mostrarReloj: Bool
    public let sonido: Bool
    public let oficinaNombre: String
    public var enCurso: [Turno]
    public var enEspera: [Turno]
    public let piezas: [Media]
    public let diseno: DisenoResuelto?

    public init(json j: JSONValor) {
        pantallaId = j["pantalla_id"].cadena ?? ""
        nombre = j["nombre"].cadena ?? ""
        layout = j["layout"].cadena ?? "TURNOS_MEDIA"
        mostrarReloj = j["mostrar_reloj"].booleano ?? true
        sonido = j["sonido"].booleano ?? true
        oficinaNombre = j["oficina_nombre"].cadena ?? ""
        enCurso = j["en_curso"].modelos(Turno.self)
        enEspera = j["en_espera"].modelos(Turno.self)
        piezas = j["piezas"].modelos(Media.self)
        diseno = j["diseno"].modelo(DisenoResuelto.self)
    }

    /// Decodifica la respuesta. Solo un cuerpo que no sea un objeto JSON es error.
    public static func decodificar(_ datos: Data) throws -> VistaPantalla {
        let arbol = try JSONDecoder().decode(JSONValor.self, from: datos)
        guard case .objeto = arbol else { throw ErrorNucleo.respuestaInvalida }
        return VistaPantalla(json: arbol)
    }
}

public enum ErrorNucleo: Error, Equatable {
    case respuestaInvalida
    case urlInvalida
    case http(Int)
}
