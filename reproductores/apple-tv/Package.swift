// swift-tools-version:5.9
import PackageDescription

// Solo el núcleo, sin UI: compila y se prueba en Linux y en Mac.
// La app (carpeta App/) se genera con project.yml y exige Mac con Xcode.
let package = Package(
    name: "TurnosCore",
    platforms: [.tvOS(.v16), .macOS(.v12)],
    products: [.library(name: "TurnosCore", targets: ["TurnosCore"])],
    targets: [
        .target(name: "TurnosCore"),
        .testTarget(
            name: "TurnosCoreTests",
            dependencies: ["TurnosCore"],
            resources: [.copy("Fixtures")]
        ),
    ]
)
