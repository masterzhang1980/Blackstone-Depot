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
    }
}
