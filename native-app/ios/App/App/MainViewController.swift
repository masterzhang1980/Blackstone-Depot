import Foundation
import Security
import Capacitor

// With the local SPM package, import its module. When the parent copies
// the four plugin .swift files directly into the App target, no import is needed.
#if canImport(BlackstonePlayerPlugin)
import BlackstonePlayerPlugin
#endif

@objc(MainViewController)
class MainViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(BlackstonePlayerPlugin())
        bridge?.registerPluginInstance(BlackstoneSessionPlugin())
    }
}

@objc(BlackstoneSessionPlugin)
public class BlackstoneSessionPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BlackstoneSessionPlugin"
    public let jsName = "BlackstoneSession"
    public let pluginMethods: [CAPPluginMethod] = ["read", "save", "clear"].map {
        CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise)
    }
    private var item: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "net.blkstone.radio.listener.v1",
         kSecAttrAccount as String: "current"]
    }
    @objc func read(_ call: CAPPluginCall) {
        var query = item
        query[kSecReturnData as String] = true
        var value: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &value)
        if status == errSecItemNotFound { call.resolve(); return }
        guard status == errSecSuccess, let bytes = value as? Data,
              let token = String(data: bytes, encoding: .utf8) else {
            call.reject("SESSION_STORAGE_UNAVAILABLE"); return
        }
        call.resolve(["token": token])
    }
    @objc func save(_ call: CAPPluginCall) {
        guard let value = call.getString("token"), value.utf8.count == 64,
              value.allSatisfy({ $0.isHexDigit }) else { call.reject("INVALID_SESSION"); return }
        let attrs: [String: Any] = [kSecValueData as String: Data(value.utf8),
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        var status = SecItemUpdate(item as CFDictionary, attrs as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(item.merging(attrs) { _, new in new } as CFDictionary, nil)
        }
        if status == errSecSuccess { call.resolve() } else { call.reject("SESSION_STORAGE_UNAVAILABLE") }
    }
    @objc func clear(_ call: CAPPluginCall) {
        let status = SecItemDelete(item as CFDictionary)
        if status == errSecSuccess || status == errSecItemNotFound { call.resolve() }
        else { call.reject("SESSION_STORAGE_UNAVAILABLE") }
    }
}
