import AVFoundation
import SwiftUI
import TurnosCore
import UIKit

/// Puente entre el núcleo (actor, sin UI) y SwiftUI.
@MainActor
final class ModeloApp: ObservableObject {
    @Published private(set) var estado = EstadoReproductor()
    @Published var configAbierta = false

    let directorioMedia: URL
    private let almacen: AlmacenClaves
    private let reproductor: Reproductor
    private let campana = Campana()

    init() {
        let copia = AlmacenKeychain()
        let principal = AlmacenUserDefaults()
        let espejo = AlmacenEspejado(principal: principal, copia: copia)
        let id = identidadReproductor(principal: principal, copia: copia)
        // tvOS no ofrece Documents ni Application Support persistentes: solo Caches, purgable.
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("turnos", isDirectory: true)
        let nativo = UIScreen.main.nativeBounds.size
        let config = ConfigReproductor(resolucion: "\(Int(nativo.width))x\(Int(nativo.height))", directorioCache: caches)
        directorioMedia = config.directorioMedia
        almacen = espejo
        let caja = CajaCallbacks()
        reproductor = Reproductor(config: config, almacen: espejo, transporte: TransporteURLSession(),
                                  reproductorId: id, alCambiar: { caja.estado?($0) }, alLlamar: { caja.campana?() })
        caja.estado = { [weak self] e in Task { @MainActor in self?.recibir(e) } }
        caja.campana = { [weak self] in Task { @MainActor in self?.campana.sonar() } }
        try? AVAudioSession.sharedInstance().setCategory(.playback)
        try? AVAudioSession.sharedInstance().setActive(true)
    }

    private func recibir(_ e: EstadoReproductor) {
        if e != estado { estado = e }
    }

    func cambioDeFase(_ fase: ScenePhase) {
        switch fase {
        case .active:
            // El sistema no atenúa ni bloquea la pantalla mientras la app esté al frente.
            UIApplication.shared.isIdleTimerDisabled = true
            Task { await reproductor.iniciarBucles() }
        case .background:
            UIApplication.shared.isIdleTimerDisabled = false
            Task { await reproductor.detenerBucles() }
        default:
            break
        }
    }

    var urlGuardada: String { almacen.leer(Claves.nodoURL) ?? "" }
    var codigoGuardado: String { almacen.leer(Claves.codigoPantalla) ?? "" }

    func guardar(url: String, codigo: String) async -> Bool {
        await reproductor.configurar(urlNodo: url, codigoManual: codigo)
    }

    func desemparejar() { Task { await reproductor.desemparejar() } }

    func videoTermino(bloqueId: String) { Task { await reproductor.videoTermino(bloqueId: bloqueId) } }

    /// Archivo local si ya bajó; si no, la URL remota para no dejar el bloque vacío.
    func origen(_ ruta: String?) -> (local: URL?, remota: URL?) {
        guard let base = estado.base, let u = resolverURL(ruta, base: base) else { return (nil, nil) }
        return (CacheMedia.existente(u, directorio: directorioMedia), u)
    }
}

private final class CajaCallbacks: @unchecked Sendable {
    var estado: (@Sendable (EstadoReproductor) -> Void)?
    var campana: (@Sendable () -> Void)?
}

/// Campana incluida en la app (880 y 1175 Hz, igual a la web).
@MainActor
final class Campana {
    private var jugador: AVAudioPlayer?

    func sonar() {
        if jugador == nil, let u = Bundle.main.url(forResource: "campana", withExtension: "wav") {
            jugador = try? AVAudioPlayer(contentsOf: u)
            jugador?.prepareToPlay()
        }
        jugador?.currentTime = 0
        jugador?.play()
    }
}
