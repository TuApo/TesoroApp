import SwiftUI

@main
struct TurnosTVApp: App {
    @StateObject private var modelo = ModeloApp()
    @Environment(\.scenePhase) private var fase

    var body: some Scene {
        WindowGroup {
            Raiz()
                .environmentObject(modelo)
                .onChange(of: fase) { nueva in modelo.cambioDeFase(nueva) }
                .onAppear { modelo.cambioDeFase(.active) }
        }
    }
}
