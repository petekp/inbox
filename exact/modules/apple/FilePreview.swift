import QuickLook
import UIKit
import UniformTypeIdentifiers

/// Shows one picture or PDF in iOS's own viewer, over the whole screen. It grows out of the button at the tap, before the
/// file has loaded, and shrinks back into it. The person draws on a copy of the file, which is deleted once the viewer has
/// closed.
final class FilePreview: NSObject {
    static let allFolder = "preview"
    /// Where the app saved a file before it could load one into the open viewer.
    private static let oldDownload = "preview.download"
    /// How long iOS may take to write a drawing after its viewer has closed.
    private static let drawingWait: TimeInterval = 30

    enum Outcome {
        case shown
        case closed
        case failed(String)
    }

    private let name: String
    private let folder: URL
    /// The copy the viewer shows, or the drawing iOS saved beside it when it could not draw on that copy.
    private var file: URL
    private var load: FileLoad?
    private let buttonId: String
    private weak var window: UIWindow?
    private let viewer = QLPreviewController()
    private lazy var screen: FileScreen = FileScreen(title: file.deletingPathExtension().lastPathComponent, close: closeItem)
    private var isMarkupOn = false
    private var hasDrawing = false
    /// The question about the drawing or its share sheet, from when it is due until the person has answered it.
    private var question: UIViewController?
    private(set) var isClosed = false
    private var isDeleted = false
    /// Called once, when the file shows, when it did not load, or when the person closed the viewer before either.
    private var settled: ((Outcome) -> Void)?
    /// Called once, when the file is deleted.
    var deleted: () -> Void = {}

    /// Keeps the file in a folder of its own under `temporary`. Throws when iOS's viewer may not show a file of this name.
    init(name: String, buttonId: String, window: UIWindow, temporary: URL) throws {
        let safeName = name.replacingOccurrences(of: "/", with: "-")
        let type = UTType(filenameExtension: (safeName as NSString).pathExtension)
        let isPdf = type?.conforms(to: .pdf) ?? false
        let isPicture = (type?.conforms(to: .image) ?? false) && type?.conforms(to: .svg) == false
        guard isPdf || isPicture else { throw ExactNativeRefusal("Inbox can’t show this file.") }
        let own = temporary.appendingPathComponent(FilePreview.allFolder).appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: own, withIntermediateDirectories: true)
        folder = own
        file = own.appendingPathComponent(safeName)
        self.name = name
        self.buttonId = buttonId
        self.window = window
        super.init()
        viewer.dataSource = self
        viewer.delegate = self
        let canDraw = type?.conforms(to: .gif) == false
        viewer.navigationItem.leftBarButtonItems = canDraw ? [closeItem, markupItem] : [closeItem]
        if isPdf { keepPagesBelowBar() }
        screen.modalPresentationStyle = .fullScreen
        if #available(iOS 18.0, *) { growFromButton() }
        screen.presentationController?.delegate = self
    }

    /// Deletes what an earlier run of the app left behind: its previews, and the copies iOS made of them in the app's own
    /// temporary folder.
    static func deleteLeftovers(in temporary: URL) {
        let files = FileManager.default
        for name in [allFolder, oldDownload] { try? files.removeItem(at: temporary.appendingPathComponent(name)) }
        let system = files.temporaryDirectory
        let names = (try? files.contentsOfDirectory(atPath: system.path)) ?? []
        for name in names where name.hasPrefix("NSIRD_") || name == "com.apple.coherence" {
            try? files.removeItem(at: system.appendingPathComponent(name))
        }
    }

    /// Closes the keyboard first, since iOS would bring it back over the viewer when a drag to close is let go.
    /// Throws when iOS did not show the viewer.
    func present(from top: UIViewController) throws {
        window?.endEditing(true)
        top.present(screen, animated: true)
        guard screen.presentingViewController == nil else { return }
        end()
        throw ExactNativeRefusal("Inbox can’t show this file now. Try again.")
    }

    /// Loads the file into the open viewer, and says how that ended.
    func show(_ request: FileRequest, settled: @escaping (Outcome) -> Void) {
        self.settled = settled
        load = FileLoad(request) { [weak self] in self?.loadEnded($0) }
    }

    private func loadEnded(_ outcome: FileLoad.Outcome) {
        load = nil
        switch outcome {
        case .failed(let words): fail(words)
        case .loaded(let data):
            guard (try? data.write(to: file)) != nil else {
                return fail("This iPhone could not save the file.")
            }
            screen.uncover(viewer)
            settle(.shown)
        }
    }

    private func fail(_ words: String) {
        screen.say("Couldn’t open \(name)", words)
        settle(.failed(words))
    }

    private func settle(_ outcome: Outcome) {
        settled?(outcome)
        settled = nil
    }

    private func stopLoading() {
        load?.cancel()
        load = nil
        settle(.closed)
    }

    var isShowing: Bool { screen.presentingViewController != nil }

    /// Whether a drawing waits for the person to share or delete it. No other file opens until then.
    var isAsking: Bool { isClosed && hasDrawing && !isDeleted }

    /// Closes the viewer at once and asks nothing, since the app's session is ending.
    func end() {
        screen.presentingViewController?.dismiss(animated: false)
        isClosed = true
        stopLoading()
        window = nil
        deleteFile()
    }

    private lazy var closeItem: UIBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in
        self?.stopLoading()
        self?.screen.dismiss(animated: true) { self?.finish() }
    })

    private lazy var markupItem = UIBarButtonItem(
        title: "Markup", image: UIImage(systemName: "pencil.tip.crop.circle"),
        primaryAction: UIAction { [weak self] _ in self?.turnMarkupOn() })

    /// Adds Quick Look's own Markup button, which opens the drawing tools. Quick Look has no call that opens them.
    private func turnMarkupOn() {
        isMarkupOn = true
        markupItem.isHidden = true
        viewer.reloadData()
    }

    private func keepPagesBelowBar() {
        viewer.edgesForExtendedLayout = [.bottom]
        screen.hidesBarInDrag = false
        let bar = UINavigationBarAppearance()
        bar.configureWithDefaultBackground()
        bar.backgroundColor = .systemBackground
        screen.navigationBar.standardAppearance = bar
        screen.navigationBar.scrollEdgeAppearance = bar
    }

    /// The zoom belongs to the screen around Quick Look. Quick Look's own drag to close, inside another screen, closes on
    /// the shortest drag, and giving it a zoom that refuses drags turns it off.
    @available(iOS 18.0, *)
    private func growFromButton() {
        let refusesDrags = UIViewController.Transition.ZoomOptions()
        refusesDrags.interactiveDismissShouldBegin = { _ in false }
        viewer.preferredTransition = .zoom(options: refusesDrags) { [weak self] _ in self?.button }
        let options = UIViewController.Transition.ZoomOptions()
        options.interactiveDismissShouldBegin = { [weak self] drag in drag.willBegin && self?.isMarkupOn == false }
        screen.preferredTransition = .zoom(options: options) { [weak self] _ in self?.button }
    }

    /// The button that opened the file, while it is on screen.
    private var button: UIView? {
        guard let window else { return nil }
        var waiting: [UIView] = [window]
        while let view = waiting.popLast() {
            if view.isHidden || view.alpha == 0 { continue }
            let isOnScreen = view.convert(view.bounds, to: window).intersects(window.bounds)
            if view.accessibilityIdentifier == buttonId, isOnScreen { return view }
            waiting.append(contentsOf: view.subviews)
        }
        return nil
    }

    /// Does nothing until the viewer has closed, and nothing the second time.
    func finish() {
        guard !isClosed, screen.presentingViewController == nil else { return }
        isClosed = true
        stopLoading()
        if hasDrawing { return askAboutDrawing() }
        guard isMarkupOn else { return deleteFile() }
        DispatchQueue.main.asyncAfter(deadline: .now() + FilePreview.drawingWait) { [self] in
            if !hasDrawing { deleteFile() }
        }
    }

    private func askAboutDrawing() {
        guard isAsking, question == nil else { return }
        let ask = UIAlertController(
            title: "Share your drawing?",
            message: "Inbox doesn’t keep it, and the file on your Mac stays as it was.", preferredStyle: .alert)
        ask.addAction(UIAlertAction(title: "Delete", style: .destructive) { [self] _ in deleteFile() })
        let share = UIAlertAction(title: "Share", style: .default) { [self] _ in shareDrawing() }
        ask.addAction(share)
        ask.preferredAction = share
        show(ask)
    }

    private func shareDrawing() {
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = button ?? window
        sheet.completionWithItemsHandler = { [self] _, isShared, _, _ in
            if isShared { return deleteFile() }
            question = nil
            askAboutDrawing()
        }
        show(sheet)
    }

    /// Tries until `next` is on screen. iOS shows nothing, and does not say so, while another screen opens or closes.
    private func show(_ next: UIViewController) {
        question = next
        FilePreview.freeTop(of: window)?.present(next, animated: true)
        guard next.presentingViewController == nil else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [self] in
            if question === next { show(next) }
        }
    }

    private func deleteFile() {
        isDeleted = true
        question = nil
        try? FileManager.default.removeItem(at: folder)
        deleted()
        deleted = {}
    }

    /// The screen that can show another one now, or nil while one opens or closes, or a question or share sheet shows.
    static func freeTop(of window: UIWindow?) -> UIViewController? {
        var top = window?.rootViewController
        while let next = top?.presentedViewController { top = next }
        guard let top, !top.isBeingPresented, !top.isBeingDismissed else { return nil }
        return top is UIAlertController || top is UIActivityViewController ? nil : top
    }
}

extension FilePreview: QLPreviewControllerDataSource, QLPreviewControllerDelegate {
    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }

    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem { file as NSURL }

    func previewController(_ controller: QLPreviewController, editingModeFor item: QLPreviewItem) -> QLPreviewItemEditingMode {
        isMarkupOn ? .updateContents : .disabled
    }

    /// Quick Look says the file changed only as it closes, sometimes twice, and for a PDF not on the main thread.
    func previewController(_ controller: QLPreviewController, didUpdateContentsOf item: QLPreviewItem) {
        DispatchQueue.main.async { [self] in keepDrawing(in: nil) }
    }

    /// Quick Look saves a drawing as another file when it cannot write the picture's own type. That file sits in a folder
    /// of its own, in the app's temporary folder.
    func previewController(_ controller: QLPreviewController, didSaveEditedCopyOf item: QLPreviewItem, at copy: URL) {
        let drawing = folder.appendingPathComponent("drawing-" + UUID().uuidString)
        let isKept = (try? FileManager.default.moveItem(at: copy, to: drawing)) != nil
        let copyFolder = copy.deletingLastPathComponent()
        let isOwnFolder = copyFolder.lastPathComponent.hasPrefix("NSIRD_")
        try? FileManager.default.removeItem(at: isOwnFolder ? copyFolder : copy)
        guard isKept else { return }
        DispatchQueue.main.async { [self] in
            let named = file.deletingPathExtension().appendingPathExtension(copy.pathExtension)
            try? FileManager.default.removeItem(at: named)
            keepDrawing(in: (try? FileManager.default.moveItem(at: drawing, to: named)) == nil ? drawing : named)
        }
    }

    private func keepDrawing(in saved: URL?) {
        guard !isDeleted else { return }
        if let saved { file = saved }
        hasDrawing = true
        if isClosed { askAboutDrawing() }
    }

    /// Quick Look asks before it opens a web address, and shows the address.
    func previewController(_ controller: QLPreviewController, shouldOpen url: URL, for item: QLPreviewItem) -> Bool {
        ["http", "https"].contains(url.scheme?.lowercased())
    }

    func previewControllerDidDismiss(_ controller: QLPreviewController) { finish() }
}

extension FilePreview: UIAdaptivePresentationControllerDelegate {
    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) { finish() }
}
