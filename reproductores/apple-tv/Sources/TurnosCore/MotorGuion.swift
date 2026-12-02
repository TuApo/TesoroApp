import Foundation

/// Lo que se debe mostrar: una vista, con la transición de entrada y una clave
/// que cambia en cada cambio de capa.
public struct CapaVista: Sendable, Equatable {
    public let clave: Int
    public let vista: Vista
    public let transicion: Transicion
    public let ms: Int
}

/// Guion por pasos, sin temporizadores propios: se le pasa la hora y decide.
/// Traduce reproductor-guion.ts; se prueba sin UI y sin esperar tiempo real.
public struct MotorGuion: Sendable {
    public private(set) var capa: CapaVista?
    public private(set) var paso = 0
    public private(set) var enLlamado = false

    private var pasos: [Paso] = []
    private var vistas: [String: Vista] = [:]
    private var guion: Guion?
    private var firmaActual: String?
    private var clave = 0
    private var cambioEn: Date?
    private var finLlamado: Date?

    public init() {}

    /// Un diseño nuevo (otra firma) arranca desde el primer paso; la misma firma no parpadea.
    public mutating func aplicar(_ d: DisenoResuelto?, ahora: Date, forzar: Bool = false) {
        let vs = d?.vistas ?? []
        let porId = Dictionary(vs.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let nuevos = (d?.guion?.pasos ?? []).filter { porId[$0.vistaId] != nil }
        let firma = "\(d?.firma ?? "")|\(nuevos.count)"
        if !forzar && firma == firmaActual { return }
        firmaActual = firma
        vistas = porId
        pasos = nuevos
        guion = d?.guion
        enLlamado = false
        finLlamado = nil
        paso = 0
        guard let p = pasos.first, let v = vistas[p.vistaId] else {
            capa = nil
            cambioEn = nil
            return
        }
        mostrar(v, .ninguna, 0)
        programar(ahora)
    }

    /// Avanza lo que corresponda a la hora dada; se llama cada segundo.
    public mutating func avanzar(ahora: Date) {
        if let fin = finLlamado {
            guard ahora >= fin else { return }
            finLlamado = nil
            enLlamado = false
            if pasos.indices.contains(paso), let v = vistas[pasos[paso].vistaId] {
                mostrar(v, .fundido, 400)
            }
            programar(ahora)
            return
        }
        guard let t = cambioEn, ahora >= t, !pasos.isEmpty else { return }
        paso = (paso + 1) % pasos.count
        let p = pasos[paso]
        if let v = vistas[p.vistaId] { mostrar(v, p.transicion, p.transicionMs) }
        programar(ahora)
    }

    /// Al cantar un turno salta a la vista de llamado, si el guion la tiene, y luego vuelve.
    public mutating func saltoDeLlamado(ahora: Date) {
        guard let g = guion, let id = g.alLlamarVistaId, let v = vistas[id] else { return }
        if !enLlamado { mostrar(v, .fundido, 400) }
        enLlamado = true
        cambioEn = nil
        finLlamado = ahora.addingTimeInterval(TimeInterval(max(3, g.alLlamarSeg != 0 ? g.alLlamarSeg : 12)))
    }

    public var hayDiseno: Bool { capa != nil }

    private mutating func programar(_ ahora: Date) {
        guard pasos.count >= 2, pasos.indices.contains(paso) else { cambioEn = nil; return }
        cambioEn = ahora.addingTimeInterval(TimeInterval(max(3, pasos[paso].duracionSeg)))
    }

    private mutating func mostrar(_ v: Vista, _ t: Transicion, _ ms: Int) {
        clave += 1
        capa = CapaVista(clave: clave, vista: v, transicion: t, ms: ms)
    }
}

/// Sin SSE, un llamado se deduce del sondeo: un turno en LLAMADO con una huella nueva.
/// `llamadas` y `llamado_en` hacen que volver a llamar al mismo turno también suene.
public struct DetectorLlamado: Sendable {
    private var vistos = Set<String>()
    private var sembrado = false

    public init() {}

    /// El primer sondeo solo siembra: al abrir la app no suena lo que ya estaba llamado.
    public mutating func procesar(_ enCurso: [Turno]) -> Turno? {
        let llamados = enCurso.filter { $0.estado == "LLAMADO" }
        let huella: (Turno) -> String = { "\($0.id)|\($0.llamadas)|\($0.llamadoEn ?? "")" }
        defer {
            sembrado = true
            vistos.formUnion(llamados.map(huella))
            if vistos.count > 500 { vistos = Set(llamados.map(huella)) }
        }
        guard sembrado else { return nil }
        return llamados.filter { !vistos.contains(huella($0)) }
            .max { ($0.llamadoEn ?? "") < ($1.llamadoEn ?? "") }
    }
}
