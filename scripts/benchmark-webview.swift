// Run only through benchmark-workbench.mjs. Like the desktop shell this uses
// the macOS system WKWebView. No app binding, keychain or user profile is used.
import AppKit
import WebKit

@main
@MainActor final class WebViewBenchmark: NSObject, WKScriptMessageHandler {
    private var panel: NSPanel!
    private var view: WKWebView!
    private var scripts: [String] = []
    private var destination: URL!
    private var samples: [Any] = []

    static func main() throws {
        let session = WebViewBenchmark()
        let arguments = CommandLine.arguments
        guard arguments.count == 3, let url = URL(string: arguments[1]),
              url.host == "127.0.0.1", url.scheme == "http" else { exit(2) }
        session.destination = url
        session.scripts = try JSONDecoder().decode([String].self, from: Data(contentsOf: URL(fileURLWithPath: arguments[2])))
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let rect = NSRect(x: 0, y: 0, width: 1280, height: 820)
        session.panel = NSPanel(contentRect: rect, styleMask: [.nonactivatingPanel, .borderless], backing: .buffered, defer: false)
        session.panel.ignoresMouseEvents = true
        session.panel.hidesOnDeactivate = false
        session.panel.alphaValue = 0.01
        session.panel.hasShadow = false
        session.panel.orderFront(nil)
        session.next()
        app.run()
    }
    private func next() {
        guard samples.count < scripts.count else {
            do {
                let json = try JSONSerialization.data(withJSONObject: samples)
                FileHandle.standardOutput.write(json)
                exit(0)
            } catch { fail(error.localizedDescription) }
        }
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent()
        cfg.preferences.inactiveSchedulingPolicy = .none
        cfg.userContentController.add(self, name: "results")
        cfg.userContentController.addUserScript(WKUserScript(source: scripts[samples.count], injectionTime: .atDocumentStart, forMainFrameOnly: true))
        view = WKWebView(frame: panel.contentRect(forFrameRect: panel.frame), configuration: cfg)
        panel.contentView = view
        view.load(URLRequest(url: destination))
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.host == "127.0.0.1" else {return}
        if let reason = message.body as? String { fail(reason) }
        samples.append(message.body)
        controller.removeScriptMessageHandler(forName: "results")
        DispatchQueue.main.async { self.next() }
    }
    private func fail(_ message: String) -> Never {
        FileHandle.standardError.write(Data((message + "\n").utf8))
        exit(1)
    }
}
