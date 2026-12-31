import UIKit

/// The row of the list that the page grows out of and closes back into.
struct PointsRow {
    weak var view: UIView?
    /// A picture of the row's words, which stay in their own place and at their own size while they fade.
    let words: UIView
    var box: CGRect
    /// The row's own color, or nil when it shows the page's.
    private(set) var tone: UIColor?

    /// `name` is the row's id: "content-", its screen, and the row. The views of a screen carry their part of it as `testId`.
    static func find(_ name: String, in window: UIWindow) -> UIView? {
        let parts = name.split(separator: "-", maxSplits: 2).map(String.init)
        guard parts.count == 3, let view = window.named("screen-\(parts[1])")?.named(parts[2]), view.window != nil else { return nil }
        return view
    }

    /// The row as the screen shows it now. The update that opens the page can change the row's words and height too.
    init?(shown name: String, in window: UIWindow) {
        guard let view = Self.find(name, in: window) else { return nil }
        let layer = view.layer.presentation() ?? view.layer
        let box = layer.convert(layer.bounds, to: window.layer.presentation() ?? window.layer)
        guard box.height > 1, let words = window.resizableSnapshotView(from: box, afterScreenUpdates: false, withCapInsets: .zero) else { return nil }
        self.init(view: view, words: words, box: box, tone: Self.tone(of: view))
    }

    /// The row as its list has it, for a page on its way back.
    init?(listed name: String, in stage: UIView) {
        guard let window = stage.window, let view = Self.find(name, in: window), view.bounds.height > 1 else { return nil }
        self.init(view: view, words: UIImageView(image: Self.picture(of: view)), box: view.convert(view.bounds, to: stage), tone: Self.tone(of: view))
    }

    private init(view: UIView, words: UIView, box: CGRect, tone: UIColor?) {
        self.view = view
        self.words = words
        self.box = box
        self.tone = tone
        words.frame = box
        words.layer.zPosition = 1
    }

    /// Whether the row is still in the list. If it is, this takes the box it has now, and its words once they are due.
    mutating func follow(in stage: UIView, showsWords: Bool) -> Bool {
        guard let view, view.window != nil, view.bounds.height > 1 else { return false }
        box = view.convert(view.bounds, to: stage)
        if showsWords {
            (words as? UIImageView)?.image = Self.picture(of: view)
            words.frame = box
            tone = Self.tone(of: view)
        }
        return true
    }

    func hide() {
        // Exact paints no words in a view at 0, and the row may be about to change its words.
        view?.alpha = 0.011
    }

    func end() {
        view?.alpha = 1
        words.removeFromSuperview()
    }

    private static func picture(of view: UIView) -> UIImage {
        // The row is hidden while the page is over it, and a layer draws itself as faint as it is.
        let alpha = view.alpha
        view.alpha = 1
        defer { view.alpha = alpha }
        return UIGraphicsImageRenderer(bounds: view.bounds).image { view.layer.render(in: $0.cgContext) }
    }

    static func tone(of view: UIView) -> UIColor? {
        let color = view.backgroundColor ?? view.layer.backgroundColor.map(UIColor.init(cgColor:))
        guard let color else { return nil }
        let shown = color.resolvedColor(with: view.traitCollection)
        return shown.cgColor.alpha > 0 ? shown : nil
    }
}
