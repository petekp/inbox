import UIKit

/// The page of a question's pictures: its parts as Exact makes and changes them, and the stacks in the list that open it.
final class PicturePages {
    let store: PictureStore
    let ticks = PictureTicks()
    let stacks = NSHashTable<PictureStackView>.weakObjects()
    let parts = PageParts()
    private weak var pressed: PictureStackView?
    /// The deck that opened at a tap, before Exact has made the page that holds it.
    private var early: DeckView?
    private weak var deck: DeckView?
    private let dock = PointsDock()
    private var caret: NSObjectProtocol?

    init(folder: URL) {
        store = PictureStore(folder: folder)
        // A comment opened again goes on from its end.
        caret = NotificationCenter.default.addObserver(forName: UITextView.textDidBeginEditingNotification, object: nil, queue: .main) { [weak parts] note in
            guard let field = note.object as? UITextView, let dock = parts?.dock, field.isDescendant(of: dock) else { return }
            field.selectedTextRange = field.textRange(from: field.endOfDocument, to: field.endOfDocument)
        }
    }

    deinit { caret.map(NotificationCenter.default.removeObserver) }

    func changed(_ element: ExactElement) {
        guard let view = element.view else { return }
        switch element.hatch {
        case .stage:
            parts.stage = view
            view.accessibilityContainerType = .semanticGroup
            view.accessibilityLabel = element.data[.label] ?? ""
        case .chrome: parts.chrome = view
        case .words: parts.keep(view, at: Int(element.data[.at] ?? "") ?? 0)
        case .dock:
            parts.dock = view
            dock.changed(view, isTyping: element.data[.typing] == "true")
        default: return
        }
        deck?.partsChanged()
    }

    func ended(_ element: ExactElement) {
        if element.hatch == .words, let view = element.view { parts.drop(view) }
    }

    // MARK: Opening

    /// Shows the page at once, over everything, while Exact makes its words.
    func open(from stack: PictureStackView) {
        pressed = stack
        guard early == nil, deck == nil, !UIAccessibility.isReduceMotionEnabled, let window = stack.window, let front = stack.front, front.hasImage else { return }
        let deck = DeckView(self)
        early = deck
        deck.frame = window.bounds
        window.addSubview(deck)
        deck.open(from: stack)
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self, weak deck] in
            guard let self, let deck, self.early === deck else { return }
            self.early = nil
            deck.leave()
        }
    }

    /// The deck for a page that Exact has made: the one that a tap opened, else a new one.
    func deckForPage() -> DeckView {
        let deck = early ?? DeckView(self)
        early = nil
        self.deck = deck
        return deck
    }

    /// The stack that the page closes into: the one that opened it, else one of the same row that the list shows.
    func stack(for row: String, in view: UIView) -> PictureStackView? {
        let shown = stacks.allObjects.filter { $0.row == row && $0.frontShape(in: view) != nil }
        return shown.first { $0 === pressed } ?? shown.first
    }

    func end() {
        early?.removeFromSuperview()
        early = nil
        deck?.end()
    }
}

/// The views of the page that Exact draws.
final class PageParts {
    weak var stage: UIView?
    weak var chrome: UIView?
    weak var dock: UIView?
    private struct Words {
        weak var view: UIView?
        var watches: [NSKeyValueObservation]
    }

    private var words: [Int: Words] = [:]
    var resized: () -> Void = {}

    func keep(_ view: UIView, at i: Int) {
        guard words[i]?.view !== view else { return }
        drop(view)
        words[i] = Words(view: view, watches: [
            view.observe(\.bounds) { [weak self] _, _ in self?.resized() },
            view.observe(\.center) { [weak self] _, _ in self?.resized() },
        ])
    }

    func drop(_ view: UIView) {
        words = words.filter { $0.value.view != nil && $0.value.view !== view }
    }

    func words(at i: Int) -> UIView? { words[i]?.view }
    var allWords: [(Int, UIView)] { words.compactMap { i, kept in kept.view.map { (i, $0) } } }
}

/// A place on a picture, as shares of its width and height.
struct PictureSpot: Equatable {
    var x: Double, y: Double
    var isOnBefore: Bool

    init(x: Double, y: Double, isOnBefore: Bool) {
        self.x = min(1, max(0, x))
        self.y = min(1, max(0, y))
        self.isOnBefore = isOnBefore
    }

    init?(_ text: String) {
        let parts = text.components(separatedBy: ",")
        guard parts.count >= 2, let x = Double(parts[0]), let y = Double(parts[1]) else { return nil }
        self.init(x: x, y: y, isOnBefore: parts.count > 2)
    }

    var text: String { String(format: "%.4f,%.4f", x, y) + (isOnBefore ? ",before" : "") }
}

/// What the Contract says of the page, one line of each list for each point.
struct DeckFacts {
    struct Point: Equatable {
        var name = "", picture = "", before = "", mark = "", canOk = false
        var spot: PictureSpot?
        var isAnswered: Bool { mark == "ok" || mark == "comment" }
        var hasPicture: Bool { picture != "" || before != "" }
    }

    var points: [Point] = []
    var at = 0
    var showsBefore = false
    var isTyping = false
    var isSideways = false
    /// Empty while the page is open, "sent" when an answer closes it, and "back" when nothing was sent.
    var leaving = ""
    var row = ""

    init() {}

    init(_ props: [String: String]) {
        func lines(_ name: String) -> [String] { (props[name] ?? "").components(separatedBy: "\n") }
        let (pictures, befores) = (pictureNames(props["pictures"]), pictureNames(props["befores"]))
        let (marks, spots, okays) = (lines("marks"), lines("spots"), lines("okays"))
        points = lines("names").enumerated().map { i, name in
            func at(_ list: [String]) -> String { i < list.count ? list[i] : "" }
            return Point(name: name, picture: at(pictures), before: at(befores), mark: at(marks), canOk: at(okays) == "true", spot: PictureSpot(at(spots)))
        }
        at = min(max(0, Int(props["at"] ?? "") ?? 0), points.count - 1)
        showsBefore = props["side"] == "before"
        isTyping = props["typing"] == "true"
        isSideways = props["sideways"] == "true"
        leaving = props["leaving"] ?? ""
        row = props["row"] ?? ""
    }
}

/// The `picture-deck` tag, which fills the page under its words and buttons.
final class PictureDeck: ExactNativeInstance {
    private let deck: DeckView

    init(_ pages: PicturePages, _ props: [String: String], _ events: ExactNativeEvents) {
        deck = pages.deckForPage()
        super.init(events: events)
        deck.say = { events.message($0) }
        try? setProps(props)
    }

    override var view: ExactNativeView { deck }
    override func setProps(_ props: [String: String]) { deck.changed(to: DeckFacts(props)) }
    override func destroy() { deck.end() }
}
