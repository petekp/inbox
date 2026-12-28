import Foundation
import UIKit
import WebKit

let exactModule: ExactModule.Type = InboxModule.self

/// Keeps a page an agent wrote off the network. Its frame's web view runs in Lockdown Mode, which has no WebRTC, and
/// loads nothing outside the helper's own address. Until the rules that say so are ready, no script runs there.
/// A picture or a PDF opens in iOS's own viewer instead, as `FilePreview` shows it.
final class InboxModule: ExactModule {
    private var helper = ""
    private var rules: WKContentRuleList?
    private var filePreviews: [FilePreview] = []

    required init(context: ExactModuleContext) {
        super.init(context: context)
        FilePreview.deleteLeftovers(in: context.temporary)
    }

    /// Shows the file `app.ts` downloaded, and answers once the person has closed it.
    override func later(_ request: [String: Any], reply: ExactReply) {
        guard let download = request["download"] as? String, let name = request["name"] as? String,
              let button = request["button"] as? String else { return reply.fail("The file could not be read.") }
        let window = (context.sessionView as? UIView)?.window
        filePreviews.forEach { $0.finish() }
        let isShowingOne = filePreviews.contains(where: \.isShowing)
        guard !isShowingOne, let window, let top = FilePreview.top(of: window), top.presentedViewController == nil else {
            return reply.fail("Inbox can’t show this file now. Try again.")
        }
        do {
            let preview = try FilePreview(
                download: context.temporary.appendingPathComponent(download), name: name, buttonId: button,
                window: window, temporary: context.temporary)
            preview.closed = { reply.send(["ok": true]) }
            preview.deleted = { [weak self, weak preview] in self?.filePreviews.removeAll { $0 === preview } }
            filePreviews.append(preview)
            try preview.present(from: top)
        } catch {
            reply.fail((error as? ExactNativeRefusal)?.description ?? "The file could not be opened.")
        }
    }

    override func destroy() {
        filePreviews.forEach { $0.end() }
    }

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
