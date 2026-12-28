import Foundation
import WebKit

let exactModule: ExactModule.Type = InboxModule.self

/// Keeps a page an agent wrote off the network. Its frame's web view runs in Lockdown Mode, which has no WebRTC, and
/// loads nothing outside the helper's own address. Until the rules that say so are ready, no script runs there.
final class InboxModule: ExactModule {
    private var helper = ""
    private var rules: WKContentRuleList?

    override func app(_ app: ExactApp) {
        let origin = app.data[.helper] ?? ""
        guard origin != "", origin != helper else { return }
        helper = origin
        rules = nil
        guard let text = InboxModule.rulesText(origin) else { return }
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "previews", encodedContentRuleList: text) { [weak self] list, _ in
            guard let self, self.helper == origin else { return }
            self.rules = list
        }
    }

    override func elementConfiguration(_ element: ExactElement, _ configuration: AnyObject) {
        guard element.hatch == .preview, let configuration = configuration as? WKWebViewConfiguration else { return }
        configuration.defaultWebpagePreferences.isLockdownModeEnabled = true
        if let rules {
            configuration.userContentController.add(rules)
        } else {
            configuration.defaultWebpagePreferences.allowsContentJavaScript = false
        }
    }

    /// Blocks every address but the helper's, the frame Exact puts around a page, and data a page holds itself.
    private static func rulesText(_ origin: String) -> String? {
        let allowed = [
            "^\(NSRegularExpression.escapedPattern(for: origin))/api/previews/",
            "^https?://exact\\.invalid/",
            "^data:",
            "^blob:",
        ]
        let block: [String: Any] = ["trigger": ["url-filter": ".*"], "action": ["type": "block"]]
        let rules = [block] + allowed.map { ["trigger": ["url-filter": $0], "action": ["type": "ignore-previous-rules"]] }
        return (try? JSONSerialization.data(withJSONObject: rules)).map { String(decoding: $0, as: UTF8.self) }
    }
}
