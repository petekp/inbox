import UIKit

/// The `picture-stack` tag: up to three of a question's pictures as fanned cards, in the place of the button that opens them.
final class PictureStack: ExactNativeInstance {
    private let stack: PictureStackView

    init(_ pages: PicturePages, _ props: [String: String], _ events: ExactNativeEvents) {
        stack = PictureStackView(pages)
        super.init(events: events)
        stack.opened = { events.message("open") }
        stack.resized = { events.intrinsicSize($0) }
        try? setProps(props)
    }

    override var view: ExactNativeView { stack }

    override func setProps(_ props: [String: String]) {
        let names = pictureNames(props["pictures"])
        let count = Int(props["cards"] ?? "") ?? names.count
        // A single picture still on its way gives no line at all.
        stack.show(names + Array(repeating: "", count: max(0, count - names.count)), row: props["row"] ?? "")
    }

    override func destroy() { stack.end() }
}

/// The names of the files that a prop lists by their addresses, one on each line. A picture still on its way has none.
func pictureNames(_ lines: String?) -> [String] {
    guard let lines, lines != "" else { return [] }
    return lines.components(separatedBy: "\n").map { $0.components(separatedBy: "/").last ?? "" }
}

final class PictureStackView: UIView {
    var opened: () -> Void = {}
    var resized: (CGSize) -> Void = { _ in }
    private(set) var row = ""

    private let pages: PicturePages
    /// The front card first.
    private var cards: [PictureCard] = []
    private var isTouched = false
    private var began = CGPoint.zero
    /// Whether the front card is in the page's hands.
    private(set) var isFrontOut = false

    private static let tall: CGFloat = 176
    private static let reach: CGFloat = 84

    init(_ pages: PicturePages) {
        self.pages = pages
        super.init(frame: .zero)
        pages.stacks.add(self)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    var front: PictureCard? { cards.first }
    var names: [String] { cards.map(\.name) }

    func show(_ names: [String], row: String) {
        self.row = row
        let shown = Array(names.prefix(3))
        if shown.count != cards.count { deal(shown.count) }
        for (card, name) in zip(cards, shown) where card.name != name || !card.hasImage { draw(name, on: card) }
    }

    private func deal(_ count: Int) {
        cards.forEach { $0.removeFromSuperview() }
        cards = (0 ..< count).map { _ in PictureCard() }
        for card in cards.reversed() { addSubview(card) }
        place()
        resized(CGSize(width: Self.width(of: count), height: Self.tall))
    }

    private func draw(_ name: String, on card: PictureCard) {
        let isNew = !card.hasImage
        card.show(name, pages.store.image(name, .card))
        guard !card.hasImage else { return }
        pages.store.load(name, .card, then: { [weak card] image in
            guard let card, card.name == name else { return }
            guard isNew, card.window != nil else { return card.show(name, image) }
            UIView.transition(with: card, duration: 0.18, options: [.transitionCrossDissolve, .allowUserInteraction]) { card.show(name, image) }
        }, failed: { [weak card] in
            if let card, card.name == name { card.showBroken() }
        })
    }

    private static func width(of count: Int) -> CGFloat {
        switch count {
        case 1: PictureCard.size.width + 8
        case 2: PictureCard.size.width + 88
        default: 300
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        place()
    }

    private func place() {
        let wide = Self.width(of: cards.count)
        let middle = CGPoint(x: cards.count == 2 ? PictureCard.size.width / 2 + 4 : wide / 2, y: Self.tall / 2)
        for (i, card) in cards.enumerated() {
            guard i > 0 else {
                card.take(PictureShape(middle: middle, size: PictureCard.size, round: PictureCard.round, isCard: 1))
                continue
            }
            // The second picture is the next page, so it stands on the right.
            let side: CGFloat = i == 1 ? 1 : -1
            let reach = Self.reach + (isTouched ? 12 : 0)
            card.take(PictureShape(
                middle: CGPoint(x: middle.x + side * reach, y: middle.y), size: PictureCard.size, round: PictureCard.round, isCard: 1,
                turn: side * (isTouched ? 9 : 7) * .pi / 180, scale: isTouched ? 0.92 : 0.9
            ))
        }
    }

    // MARK: Touch

    private func setTouched(_ isTouched: Bool) {
        guard self.isTouched != isTouched else { return }
        self.isTouched = isTouched
        // The page that opens as the finger leaves needs what the touch made ready.
        if !isTouched { DispatchQueue.main.async { [pages] in pages.dropUnused() } }
        guard !UIAccessibility.isReduceMotionEnabled else { return place() }
        UIView.animate(withDuration: 0.42, delay: 0, usingSpringWithDamping: 0.62, initialSpringVelocity: 0, options: [.allowUserInteraction, .beginFromCurrentState]) { self.place() }
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        began = touches.first?.location(in: nil) ?? .zero
        setTouched(true)
        pages.ticks.ready()
        if let front { pages.store.expect(front.name) }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard let now = touches.first?.location(in: nil) else { return }
        if hypot(now.x - began.x, now.y - began.y) > 14 { setTouched(false) }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        let isPress = isTouched
        setTouched(false)
        if isPress { open() }
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) { setTouched(false) }

    override func accessibilityActivate() -> Bool {
        open()
        return true
    }

    private func open() {
        pages.open(from: self)
        opened()
    }

    // MARK: The front card

    /// The front card's place in `view`, or nil when the list does not show it.
    func frontShape(in view: UIView) -> PictureShape? {
        guard let front, let window, view.window === window else { return nil }
        let onScreen = convert(front.center, to: window)
        guard window.bounds.insetBy(dx: 0, dy: 40).contains(onScreen) else { return nil }
        return PictureShape(middle: convert(front.center, to: view), size: PictureCard.size, round: PictureCard.round, isCard: 1)
    }

    func takeFront(out isOut: Bool) {
        isFrontOut = isOut
        front?.alpha = isOut ? 0 : 1
    }

    func end() {
        pages.stacks.remove(self)
    }
}
