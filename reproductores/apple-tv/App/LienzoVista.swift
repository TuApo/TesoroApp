import SwiftUI
import TurnosCore
import UIKit

extension ColorRGBA {
    var swiftUI: Color { Color(.sRGB, red: r, green: g, blue: b, opacity: a) }
}

extension Ajuste {
    var modoContenido: ContentMode { self == .contener ? .fit : .fill }
}

/// Pinta una vista: cada bloque en sus % del lienzo, y todo tamaño en 1 % del alto.
struct LienzoVista: View {
    let vista: Vista
    @EnvironmentObject private var modelo: ModeloApp

    var body: some View {
        GeometryReader { g in
            let lienzo = Lienzo(ancho: g.size.width, alto: g.size.height)
            ZStack(alignment: .topLeading) {
                FondoLienzo(fondo: FondoResuelto.de(vista.fondo))
                ForEach(vista.bloquesOrdenados, id: \.id) { b in
                    let m = lienzo.marco(b)
                    MarcoBloque(bloque: b, lienzo: lienzo)
                        .frame(width: max(0, m.ancho), height: max(0, m.alto))
                        .offset(x: m.x, y: m.y)
                }
            }
            .frame(width: g.size.width, height: g.size.height, alignment: .topLeading)
            .clipped()
        }
    }
}

struct FondoLienzo: View {
    let fondo: FondoResuelto

    var body: some View {
        switch fondo {
        case .color(let c):
            c.swiftUI
        case let .degradado(a, b, i, f):
            LinearGradient(colors: [a.swiftUI, b.swiftUI], startPoint: UnitPoint(x: i.x, y: i.y), endPoint: UnitPoint(x: f.x, y: f.y))
        case let .imagen(url, respaldo, cubrir):
            ZStack {
                respaldo.swiftUI
                ImagenMedia(ruta: url, ajuste: cubrir ? .cubrir : .contener)
            }
        }
    }
}

/// Lo común a todo bloque: fondo, radio, relleno, borde, sombra y opacidad (`estilo()` en la web).
struct MarcoBloque: View {
    let bloque: Bloque
    let lienzo: Lienzo

    private var alineacion: Alignment {
        switch bloque.estilo.alinear {
        case .centro: return .center
        case .derecha: return .trailing
        default: return .leading
        }
    }

    var body: some View {
        let e = bloque.estilo
        let radio = lienzo.radio(bloque)
        ContenidoBloque(bloque: bloque, lienzo: lienzo)
            .foregroundColor(ColorRGBA(css: e.color)?.swiftUI ?? Color(red: 0.973, green: 0.98, blue: 0.988))
            .padding(lienzo.relleno(bloque))
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: alineacion)
            .background(ColorRGBA(css: e.fondo)?.swiftUI ?? Color.clear)
            .clipShape(RoundedRectangle(cornerRadius: radio))
            .overlay {
                if let borde = ColorRGBA(css: e.borde) {
                    RoundedRectangle(cornerRadius: radio).stroke(borde.swiftUI, lineWidth: lienzo.u * 0.25)
                }
            }
            .shadow(color: e.sombra ? .black.opacity(0.35) : .clear, radius: e.sombra ? lienzo.u * 1.2 : 0, y: e.sombra ? lienzo.u * 0.6 : 0)
            .opacity(e.opacidad)
    }
}

struct ContenidoBloque: View {
    let bloque: Bloque
    let lienzo: Lienzo
    @EnvironmentObject private var modelo: ModeloApp

    private var datos: DatosVista { modelo.estado.datos }
    private var peso: Font.Weight { bloque.estilo.negrita == false ? .medium : .heavy }
    private var alineacionTexto: TextAlignment {
        switch bloque.estilo.alinear {
        case .centro: return .center
        case .derecha: return .trailing
        default: return .leading
        }
    }

    var body: some View {
        switch bloque.tipo {
        case .oficina:
            Text((bloque.texto("texto", datos.oficinaNombre)).uppercased())
                .font(.system(size: lienzo.letra(bloque, defecto: 2.6), weight: peso))
                .kerning(lienzo.letra(bloque, defecto: 2.6) * 0.08)
                .lineLimit(1)
        case .reloj:
            reloj
        case .turnoLlamado:
            BloqueTurno(bloque: bloque, lienzo: lienzo, datos: datos)
        case .listaAtencion:
            BloqueLista(bloque: bloque, lienzo: lienzo, titulo: bloque.texto("titulo", "En atención"), filas: datos.enCurso,
                        vacio: "—", detalle: { $0.puntoNombre ?? "" }, resaltar: { $0.estado == "LLAMADO" })
        case .listaEspera:
            BloqueLista(bloque: bloque, lienzo: lienzo, titulo: bloque.texto("titulo", "Siguientes"), filas: datos.enEspera,
                        vacio: "Nadie en espera",
                        detalle: { bloque.bandera("mostrar_servicio", true) ? ($0.servicioNombre ?? "") : "" }, resaltar: { _ in false })
        case .publicidad:
            BloquePublicidad(bloque: bloque)
        case .texto:
            texto
        case .imagen:
            ImagenMedia(ruta: bloque.prop("url")?.cadena, ajuste: Ajuste(bloque.prop("ajuste")?.cadena))
        case .logo:
            ImagenMedia(ruta: bloque.texto("url", "logos/logo_alianza.svg"), ajuste: Ajuste(bloque.prop("ajuste")?.cadena))
        case .noSoportado:
            // CROQUIS, QR, NOTIFICACIONES y tipos futuros: en blanco; el núcleo los reporta en ultimo_error.
            Color.clear
        }
    }

    private var reloj: some View {
        let t = lienzo.letra(bloque, defecto: 4.2)
        return VStack(alignment: bloque.estilo.alinear == .derecha ? .trailing : bloque.estilo.alinear == .centro ? .center : .leading,
                      spacing: lienzo.u * 0.4) {
            Text(LogicaVista.hora(datos.ahora, formato: bloque.texto("formato", "24h")))
                .font(.system(size: t, weight: .heavy).monospacedDigit())
                .lineLimit(1)
            if bloque.bandera("mostrar_fecha", true) {
                Text(LogicaVista.fecha(datos.ahora))
                    .font(.system(size: t * 0.45, weight: .semibold))
                    .opacity(0.75)
                    .lineLimit(1)
            }
        }
    }

    @ViewBuilder private var texto: some View {
        let contenido = bloque.texto("texto", "")
        let t = lienzo.letra(bloque, defecto: 3.2)
        if bloque.bandera("marquesina", false) {
            Marquesina(texto: contenido, tamano: t, peso: peso, segundos: LogicaVista.marquesinaSeg(bloque))
        } else {
            Text(contenido)
                .font(.system(size: t, weight: bloque.estilo.negrita == true ? .heavy : .medium))
                .multilineTextAlignment(alineacionTexto)
        }
    }
}

struct BloqueTurno: View {
    let bloque: Bloque
    let lienzo: Lienzo
    let datos: DatosVista
    @State private var pulso = false

    var body: some View {
        let t = lienzo.letra(bloque, defecto: 15)
        Group {
            if let turno = datos.turnoGrande {
                VStack(spacing: lienzo.u * 0.5) {
                    Text((datos.llamado != nil ? bloque.texto("etiqueta", "Turno") : "Atendiendo").uppercased())
                        .font(.system(size: t * 0.16, weight: .heavy)).kerning(t * 0.02).opacity(0.85)
                    Text(turno.codigo)
                        .font(.system(size: t, weight: .heavy, design: .monospaced))
                        .minimumScaleFactor(0.4).lineLimit(1)
                    let destino = turno.puntoNombre ?? turno.areaNombre ?? ""
                    HStack(spacing: lienzo.u * 0.6) {
                        Image(systemName: "arrow.right")
                        Text(destino).lineLimit(1).minimumScaleFactor(0.5)
                    }
                    .font(.system(size: t * 0.34, weight: .heavy))
                    if bloque.bandera("mostrar_area", true), let area = turno.areaNombre, turno.puntoNombre != nil {
                        Text(area + (turno.areaReferencia.map { " · " + $0 } ?? "")).font(.system(size: t * 0.18))
                            .opacity(0.9).lineLimit(1)
                    }
                    if bloque.bandera("mostrar_nombre", true), let nombre = turno.nombre {
                        Text(nombre).font(.system(size: t * 0.18, weight: .bold)).opacity(0.9).lineLimit(1)
                    }
                }
                .brightness(datos.llamado != nil && pulso ? 0.12 : 0)
                .animation(.easeInOut(duration: 0.6).repeatForever(autoreverses: true), value: pulso)
                .onAppear { pulso = true }
            } else {
                VStack(spacing: lienzo.u * 1.4) {
                    Image(systemName: "ticket").font(.system(size: t * 0.6))
                    Text(bloque.texto("vacio", "Tome su turno y espere a ser llamado"))
                        .font(.system(size: t * 0.16, weight: .heavy))
                        .multilineTextAlignment(.center)
                }
                .opacity(0.8)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

struct BloqueLista: View {
    let bloque: Bloque
    let lienzo: Lienzo
    let titulo: String
    let filas: [Turno]
    let vacio: String
    let detalle: (Turno) -> String
    let resaltar: (Turno) -> Bool

    var body: some View {
        let t = lienzo.letra(bloque, defecto: 3.6)
        VStack(alignment: .leading, spacing: lienzo.u * 0.7) {
            Text(titulo.uppercased())
                .font(.system(size: t * 0.55, weight: .heavy)).kerning(t * 0.05).opacity(0.7).lineLimit(1)
            ForEach(LogicaVista.filas(bloque, filas), id: \.id) { f in
                HStack(spacing: lienzo.ancho * 0.01) {
                    Text(f.codigo).font(.system(size: t, weight: .heavy, design: .monospaced)).lineLimit(1)
                    Spacer(minLength: 0)
                    Text(detalle(f)).font(.system(size: t * 0.6, weight: .bold)).opacity(0.8).lineLimit(1)
                }
                .padding(.vertical, lienzo.u * 0.8).padding(.horizontal, lienzo.u * 1.1)
                .background(resaltar(f) ? Color(red: 0.608, green: 0.831, blue: 0.255).opacity(0.22) : Color.white.opacity(0.06))
                .cornerRadius(lienzo.u)
            }
            if filas.isEmpty {
                Text(vacio).font(.system(size: t * 0.55)).opacity(0.6).frame(maxWidth: .infinity)
            }
            Spacer(minLength: 0)
        }
    }
}

struct BloquePublicidad: View {
    let bloque: Bloque
    @EnvironmentObject private var modelo: ModeloApp

    var body: some View {
        if let actual = modelo.estado.rotacion[bloque.id] {
            let p = actual.pieza
            if p.tipo == "VIDEO" {
                let o = modelo.origen(p.url)
                if let u = o.local ?? o.remota {
                    ReproductorVideo(url: u, silenciado: p.silenciado || modelo.estado.silenciado, ajuste: Ajuste(p.ajuste)) {
                        modelo.videoTermino(bloqueId: bloque.id)
                    }
                    .id("\(p.id)-\(actual.generacion)")
                }
            } else {
                ImagenMedia(ruta: p.url, ajuste: Ajuste(p.ajuste)).id(p.id)
            }
        } else {
            Color.clear
        }
    }
}

/// Imagen desde la caché de disco; si todavía no bajó, reintenta hasta que aparezca.
/// La lectura va por datos: el nombre local puede terminar en `.mp4` (ver CacheMedia).
struct ImagenMedia: View {
    let ruta: String?
    let ajuste: Ajuste
    @EnvironmentObject private var modelo: ModeloApp
    @State private var imagen: UIImage?

    var body: some View {
        Group {
            if let imagen {
                if ajuste == .estirar {
                    Image(uiImage: imagen).resizable()
                } else {
                    Image(uiImage: imagen).resizable().aspectRatio(contentMode: ajuste.modoContenido)
                }
            } else {
                Color.clear
            }
        }
        .clipped()
        .task(id: ruta) { await cargar() }
    }

    private func cargar() async {
        imagen = nil
        while !Task.isCancelled {
            if let local = modelo.origen(ruta).local {
                let cargada = await Task.detached(priority: .utility) { () -> UIImage? in
                    guard let d = try? Data(contentsOf: local) else { return nil }
                    return UIImage(data: d)
                }.value
                if let cargada { imagen = cargada; return }
            }
            try? await Task.sleep(nanoseconds: 2_000_000_000)
        }
    }
}

/// Mismo recorrido que la marquesina CSS: entra por la derecha y sale por la izquierda.
struct Marquesina: View {
    let texto: String
    let tamano: Double
    let peso: Font.Weight
    let segundos: Double
    @State private var anchoTexto: CGFloat = 0

    var body: some View {
        GeometryReader { g in
            TimelineView(.animation) { contexto in
                let total = g.size.width + anchoTexto
                let avance = contexto.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: segundos) / segundos
                Text(texto)
                    .font(.system(size: tamano, weight: peso))
                    .fixedSize()
                    .background(GeometryReader { t in
                        Color.clear.preference(key: AnchoTexto.self, value: t.size.width)
                    })
                    .offset(x: g.size.width - CGFloat(avance) * total)
            }
            .frame(height: g.size.height, alignment: .leading)
            .onPreferenceChange(AnchoTexto.self) { anchoTexto = $0 }
        }
        .clipped()
    }
}

private struct AnchoTexto: PreferenceKey {
    static var defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}
