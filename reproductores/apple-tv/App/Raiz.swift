import SwiftUI
import TurnosCore

struct Raiz: View {
    @EnvironmentObject private var modelo: ModeloApp

    var body: some View {
        Group {
            switch modelo.estado.fase {
            case .configurar:
                PantallaConfiguracion(obligatoria: true)
            case let .emparejando(codigo, sinConexion):
                PantallaEmparejar(codigo: codigo, sinConexion: sinConexion)
            case .reproduciendo:
                Reproduccion()
            }
        }
        .ignoresSafeArea()
        // El botón Play/Pausa del control abre los ajustes para el técnico.
        .onPlayPauseCommand { modelo.configAbierta = true }
        .sheet(isPresented: $modelo.configAbierta) { PantallaConfiguracion(obligatoria: false) }
    }
}

struct Reproduccion: View {
    @EnvironmentObject private var modelo: ModeloApp

    var body: some View {
        let e = modelo.estado
        ZStack {
            Color(red: 0.043, green: 0.063, blue: 0.125)
            if let capa = e.capa {
                LienzoVista(vista: capa.vista)
                    .id(capa.clave)
                    .transition(transicion(capa.transicion))
            }
        }
        .animation(animacion(e.capa), value: e.capa?.clave)
        .overlay(alignment: .bottomTrailing) {
            if e.sinRed {
                Label("Sin conexión con el nodo", systemImage: "wifi.slash")
                    .font(.system(size: 22, weight: .semibold))
                    .foregroundColor(.white.opacity(0.75))
                    .padding(.horizontal, 18).padding(.vertical, 10)
                    .background(Color.black.opacity(0.45))
                    .cornerRadius(10)
                    .padding(32)
            }
        }
        .overlay {
            if let nombre = e.identificando {
                Text(nombre)
                    .font(.system(size: 140, weight: .heavy))
                    .minimumScaleFactor(0.3)
                    .foregroundColor(.white)
                    .multilineTextAlignment(.center)
                    .padding(80)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Color(red: 0.169, green: 0.349, blue: 0.941))
            }
        }
        .focusable()
    }

    private func animacion(_ capa: CapaVista?) -> Animation? {
        guard let capa, capa.ms > 0 else { return nil }
        return .easeInOut(duration: Double(capa.ms) / 1000)
    }

    private func transicion(_ t: Transicion) -> AnyTransition {
        switch t {
        case .ninguna: return .identity
        case .fundido: return .opacity
        case .deslizarIzquierda: return .asymmetric(insertion: .move(edge: .trailing), removal: .move(edge: .leading))
        case .deslizarArriba: return .asymmetric(insertion: .move(edge: .bottom), removal: .move(edge: .top))
        case .zoom: return .scale(scale: 0.92).combined(with: .opacity)
        }
    }
}

struct PantallaEmparejar: View {
    let codigo: String?
    let sinConexion: Bool
    @EnvironmentObject private var modelo: ModeloApp

    var body: some View {
        VStack(spacing: 36) {
            Text("Empareje esta pantalla").font(.system(size: 56, weight: .bold))
            Text(codigo ?? "······")
                .font(.system(size: 180, weight: .heavy, design: .monospaced))
                .foregroundColor(Color(red: 0.608, green: 0.831, blue: 0.255))
            Text("En Control Oficina → Pantallas, escriba este código y elija la pantalla.")
                .font(.system(size: 34))
            Text(sinConexion ? "Sin conexión con el nodo: \(modelo.urlGuardada)" : "Nodo: \(modelo.urlGuardada)")
                .font(.system(size: 26))
                .foregroundColor(sinConexion ? .orange : .white.opacity(0.6))
            Text("Botón Play/Pausa: ajustes").font(.system(size: 22)).foregroundColor(.white.opacity(0.45))
        }
        .foregroundColor(.white)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(red: 0.043, green: 0.063, blue: 0.125))
        .focusable()
    }
}

struct PantallaConfiguracion: View {
    let obligatoria: Bool
    @EnvironmentObject private var modelo: ModeloApp
    @Environment(\.dismiss) private var cerrar
    @State private var url = ""
    @State private var codigo = ""
    @State private var error = false

    var body: some View {
        VStack(alignment: .leading, spacing: 32) {
            Text("Ajustes del reproductor").font(.system(size: 52, weight: .bold))
            Text("URL del Nodo de Oficina (ej. http://192.168.1.20:8787)").font(.system(size: 28))
            TextField("http://192.168.1.20:8787", text: $url)
            Text("Código de pantalla (opcional; si se deja vacío, se empareja con un código)").font(.system(size: 28))
            TextField("Código de pantalla", text: $codigo)
            if error { Text("La URL no es válida").foregroundColor(.orange) }
            HStack(spacing: 32) {
                Button("Guardar") {
                    Task {
                        if await modelo.guardar(url: url, codigo: codigo) {
                            error = false
                            if !obligatoria { cerrar() }
                        } else {
                            error = true
                        }
                    }
                }
                if !obligatoria {
                    Button("Olvidar pantalla", role: .destructive) { modelo.desemparejar(); cerrar() }
                    Button("Cancelar", role: .cancel) { cerrar() }
                }
            }
        }
        .padding(120)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .onAppear {
            url = modelo.urlGuardada
            codigo = modelo.codigoGuardado
        }
    }
}
