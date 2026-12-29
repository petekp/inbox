import QuickLook
import UIKit

/// Starts iOS's process for drawing PDFs before the person opens one. Without it, the first PDF stays empty for about
/// 2 seconds. iOS keeps the process once the hidden viewer here is gone, but may end it while the app is in the background.
final class PdfWarmUp: NSObject, QLPreviewControllerDataSource {
    /// Long enough for the row that asked to have finished opening, since showing a viewer blocks a few frames.
    private static let settleTime: TimeInterval = 1
    /// How long the hidden viewer stays, so that the process has started by then on a slow iPhone too.
    private static let startTime: TimeInterval = 10

    private let file: URL
    private weak var scene: UIWindowScene?
    private var window: UIWindow?
    private var hasRun = false

    init(folder: URL) {
        file = folder.appendingPathComponent("warm-up.pdf")
        super.init()
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(end), name: UIApplication.didEnterBackgroundNotification, object: nil)
        for name in [UITextView.textDidBeginEditingNotification, UITextField.textDidBeginEditingNotification] {
            center.addObserver(self, selector: #selector(typingBegan), name: name, object: nil)
        }
    }

    /// Does nothing when the process was started since the app last came to the front.
    func run(in scene: UIWindowScene?) {
        guard !hasRun, let scene else { return }
        hasRun = true
        self.scene = scene
        // The default mode leaves out scrolling, so this waits until the list stands still.
        perform(#selector(start), with: nil, afterDelay: PdfWarmUp.settleTime, inModes: [.default])
    }

    @objc private func start() {
        let isShowingFile = scene?.keyWindow?.rootViewController?.presentedViewController != nil
        let isTyping = scene?.keyWindow.map(hasTextFocus) ?? false
        guard let scene, !isShowingFile, !isTyping, writeFile() else {
            hasRun = false
            return
        }
        let viewer = QLPreviewController()
        viewer.dataSource = self
        let behind = QuietWindow(windowScene: scene)
        behind.windowLevel = .normal - 1
        behind.isUserInteractionEnabled = false
        behind.accessibilityElementsHidden = true
        behind.rootViewController = viewer
        behind.isHidden = false
        window = behind
        perform(#selector(stop), with: nil, afterDelay: PdfWarmUp.startTime)
    }

    @objc private func stop() {
        window?.isHidden = true
        window = nil
        try? FileManager.default.removeItem(at: file)
    }

    /// Quick Look takes the focus of the keyboard as it starts, and the text field then gets no more letters.
    @objc private func typingBegan() {
        if window != nil { end() }
    }

    private func hasTextFocus(_ view: UIView) -> Bool {
        (view.isFirstResponder && view is UITextInput) || view.subviews.contains(where: hasTextFocus)
    }

    /// Also runs when the app goes to the background, so that the next `run` starts the process again.
    @objc func end() {
        NSObject.cancelPreviousPerformRequests(withTarget: self)
        stop()
        hasRun = false
    }

    private func writeFile() -> Bool {
        let page = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 100, height: 100)).pdfData { $0.beginPage() }
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        return (try? page.write(to: file)) != nil
    }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }

    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem { file as NSURL }
}

/// Gives the focus of the keyboard back to the app's own window when Quick Look has taken it.
private final class QuietWindow: UIWindow {
    override var canBecomeKey: Bool { false }
}
