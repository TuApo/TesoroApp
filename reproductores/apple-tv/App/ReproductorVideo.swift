import AVFoundation
import SwiftUI
import TurnosCore
import UIKit

/// AVPlayer directo sobre una capa, sin controles ni foco.
struct ReproductorVideo: UIViewRepresentable {
    let url: URL
    let silenciado: Bool
    let ajuste: Ajuste
    let alTerminar: () -> Void

    func makeCoordinator() -> Coordinador { Coordinador(alTerminar: alTerminar) }

    func makeUIView(context: Context) -> VistaCapa {
        let vista = VistaCapa()
        let item = AVPlayerItem(url: url)
        let jugador = AVPlayer(playerItem: item)
        jugador.isMuted = silenciado
        jugador.allowsExternalPlayback = false
        vista.capa.player = jugador
        vista.capa.videoGravity = gravedad
        context.coordinator.observar(item)
        jugador.play()
        return vista
    }

    func updateUIView(_ vista: VistaCapa, context: Context) {
        vista.capa.player?.isMuted = silenciado
        vista.capa.videoGravity = gravedad
        context.coordinator.alTerminar = alTerminar
    }

    static func dismantleUIView(_ vista: VistaCapa, coordinator: Coordinador) {
        vista.capa.player?.pause()
        vista.capa.player = nil
        coordinator.dejar()
    }

    private var gravedad: AVLayerVideoGravity {
        switch ajuste {
        case .contener: return .resizeAspect
        case .cubrir: return .resizeAspectFill
        case .estirar: return .resize
        }
    }

    final class Coordinador: NSObject {
        var alTerminar: () -> Void
        private var observadores: [NSObjectProtocol] = []
        private var estado: NSKeyValueObservation?

        init(alTerminar: @escaping () -> Void) { self.alTerminar = alTerminar }

        func observar(_ item: AVPlayerItem) {
            let centro = NotificationCenter.default
            observadores.append(centro.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
                self?.alTerminar()
            })
            observadores.append(centro.addObserver(forName: .AVPlayerItemFailedToPlayToEndTime, object: item, queue: .main) { [weak self] _ in
                self?.falloConEspera()
            })
            estado = item.observe(\.status) { [weak self] i, _ in
                if i.status == .failed { DispatchQueue.main.async { self?.falloConEspera() } }
            }
        }

        /// Sin red y sin copia, un video falla al instante: la espera evita girar sin parar.
        private func falloConEspera() {
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in self?.alTerminar() }
        }

        func dejar() {
            observadores.forEach(NotificationCenter.default.removeObserver)
            observadores = []
            estado = nil
        }
    }
}

final class VistaCapa: UIView {
    override class var layerClass: AnyClass { AVPlayerLayer.self }
    var capa: AVPlayerLayer { layer as! AVPlayerLayer }
}
