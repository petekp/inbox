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
    /// How the last file ended, until `later` asks, or who asked before it ended.
    private var outcome: [String: Any]?
    private var asker: ExactReply?
    /// Opens the file the person tapped while a drawing still waited for an answer.
    private var whenAnswered: (() -> Void)?
    private let points = PointsScreen()
    private lazy var pdfWarmUp = PdfWarmUp(folder: context.temporary.appendingPathComponent(FilePreview.allFolder))

    required init(context: ExactModuleContext) {
        super.init(context: context)
        FilePreview.deleteLeftovers(in: context.temporary)
    }

    /// Gets ready for a PDF, or opens the viewer for a row's file and starts to load it. `later` says how that ended. Exact holds a `later` back
    /// while another request runs, and never a `call`, so the viewer opens at the tap.
    override func call(_ request: [String: Any]) throws -> [String: Any] {
        if request["expect"] as? String == "pdf" {
            DispatchQueue.main.async { [self] in pdfWarmUp.run(in: (context.sessionView as? UIView)?.window?.windowScene) }
            return [:]
        }
        guard let name = request["name"] as? String, let button = request["button"] as? String,
              let file = FileRequest(request, origin: helper) else { throw ExactNativeRefusal("The file could not be read.") }
        outcome = nil
        asker?.send(["state": "closed"])
        asker = nil
        DispatchQueue.main.async { [weak self] in self?.open(file, name: name, button: button) }
        return [:]
    }

    /// Answers with the color of a picture's edge, or once the file shows or did not load, or the person closed the viewer first.
    override func later(_ request: [String: Any], reply: ExactReply) {
        if let picture = request["edgeOf"] as? String { return tellEdge(of: picture, to: reply) }
        if let outcome { reply.send(outcome) } else { asker = reply }
    }

    /// `picture` is the name of a file in the folder of the points' pictures.
    private func tellEdge(of picture: String, to reply: ExactReply) {
        guard !picture.contains("/") else { return reply.send(["edge": ""]) }
        let file = context.cache.appendingPathComponent("point-pictures").appendingPathComponent(picture)
        DispatchQueue.global(qos: .userInitiated).async {
            let edge = PictureEdge.color(of: file)
            DispatchQueue.main.async { reply.send(["edge": edge]) }
        }
    }

    override func element(_ element: ExactElement) {
        points.changed(element, in: (context.sessionView as? UIView)?.window)
    }

    override func elementEnded(_ element: ExactElement) {
        points.ended(element)
    }

    private func settle(_ outcome: FilePreview.Outcome) {
        let answer: [String: Any] = switch outcome {
        case .shown: ["state": "shown"]
        case .closed: ["state": "closed"]
        case .failed(let words): ["state": "failed", "error": words]
        }
        self.outcome = answer
        asker?.send(answer)
        asker = nil
    }

    /// Waits up to 2 seconds for a viewer that is still closing, and as long as it takes for an answer about a drawing.
    private func open(_ file: FileRequest, name: String, button: String, triesLeft: Int = 20) {
        filePreviews.forEach { $0.finish() }
        if filePreviews.contains(where: \.isAsking) {
            whenAnswered = { [weak self] in self?.open(file, name: name, button: button) }
            return
        }
        let window = (context.sessionView as? UIView)?.window
        let isShowingOne = filePreviews.contains(where: \.isShowing)
        guard !isShowingOne, let window, let top = FilePreview.freeTop(of: window) else {
            guard triesLeft > 0 else { return settle(.failed("Inbox can’t show this file now. Try again.")) }
            return DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in
                self?.open(file, name: name, button: button, triesLeft: triesLeft - 1)
            }
        }
        do {
            let preview = try FilePreview(name: name, buttonId: button, window: window, temporary: context.temporary)
            preview.deleted = { [weak self, weak preview] in
                self?.filePreviews.removeAll { $0 === preview }
                self?.openNext()
            }
            filePreviews.append(preview)
            try preview.present(from: top)
            preview.show(file) { [weak self] in self?.settle($0) }
        } catch {
            settle(.failed((error as? ExactNativeRefusal)?.description ?? "The file could not be opened."))
        }
    }

    private func openNext() {
        guard let next = whenAnswered, !filePreviews.contains(where: \.isAsking) else { return }
        whenAnswered = nil
        DispatchQueue.main.async(execute: next)
    }

    override func destroy() {
        whenAnswered = nil
        pdfWarmUp.end()
        points.end()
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
