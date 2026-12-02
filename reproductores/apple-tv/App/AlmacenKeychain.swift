import Foundation
import Security
import TurnosCore

/// Copia de seguridad en Keychain. UserDefaults sobrevive normalmente, pero tvOS no
/// garantiza almacenamiento local; Keychain es lo más estable disponible sin iCloud.
final class AlmacenKeychain: AlmacenClaves, @unchecked Sendable {
    private let servicio = "co.tuapo.turnostv"

    private func base(_ clave: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: servicio,
         kSecAttrAccount as String: clave]
    }

    func leer(_ clave: String) -> String? {
        var q = base(clave)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var r: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &r) == errSecSuccess, let d = r as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }

    func guardar(_ clave: String, _ valor: String?) {
        SecItemDelete(base(clave) as CFDictionary)
        guard let valor else { return }
        var q = base(clave)
        q[kSecValueData as String] = Data(valor.utf8)
        // Tras un reinicio sin intervención debe poder leerse: el TV arranca solo.
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(q as CFDictionary, nil)
    }
}
