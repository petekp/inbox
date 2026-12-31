import UIKit

/// The picture's way from the row's stack to the page and back, which a finger can stop at any time.
extension DeckView {
    /// Shares are kept on the scale of the places, so that one spring moves both.
    private static let unit = 300.0
    private var isStill: Bool { UIAccessibility.isReduceMotionEnabled }

    var shape: PictureShape {
        let x = flight.x
        let isCard = CGFloat(min(1, max(0, x[4] / Self.unit)))
        return PictureShape(middle: CGPoint(x: x[0], y: x[1]), size: CGSize(width: max(1, x[2]), height: max(1, x[3])), round: isCard * PictureCard.round, isCard: isCard)
    }

    private func values(_ shape: PictureShape, shade: Double, calm: Double, seen: Double) -> [Double] {
        [shape.middle.x, shape.middle.y, shape.size.width, shape.size.height, shape.isCard * Self.unit, shade * Self.unit, calm * Self.unit, seen * Self.unit].map { Double($0) }
    }

    // MARK: Opening

    /// Starts on the frame of the tap, before Exact has made the page.
    func open(from stack: PictureStackView) {
        guard let front = stack.front, let from = stack.frontShape(in: self) else { return }
        row = stack.row
        pages.store.expect(front.name)
        pages.store.load(front.name, .glow) { [weak self] _ in self?.shade() }
        lift(front.name, from)
        flight.rest(at: values(from, shade: 0, calm: 0, seen: 1))
        layoutIfNeeded()
        aimAtPage()
        shade()
        drawFlight()
        flightClock.start()
    }

    /// Exact has made the page. One that no tap on a stack opened comes in here.
    func arrive() {
        if card == nil {
            let whole = PictureShape.whole(CGRect(origin: .zero, size: bounds.size))
            flight.rest(at: values(whole, shade: isStill ? 1 : 0, calm: isStill ? 1 : 0, seen: 1))
            if isStill {
                alpha = 0
                UIView.animate(withDuration: 0.2) { self.alpha = 1 }
            }
            aimAtPage()
            // Exact draws the words first, which takes longer than a frame and would hold the dimming half way.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self] in self?.flightClock.start() }
        }
        UIAccessibility.post(notification: .screenChanged, argument: self)
    }

    /// Where the whole picture goes on the page. The words may still be on their way, and move it once more.
    func aimAtPage() {
        let image = leaf?.hasPicture == true ? nil : card.flatMap { pages.store.best($0.name) }?.size
        let rest: CGRect
        if let leaf, leaf.rest.width > 0 {
            rest = leaf.rest
        } else {
            let room = room(for: here)
            let scale = image.map { min(room.width / $0.width, room.height / $0.height) } ?? 1
            let size = image.map { CGSize(width: $0.width * scale, height: $0.height * scale) } ?? room.size
            rest = CGRect(x: room.midX - size.width / 2, y: room.midY - size.height / 2, width: size.width, height: size.height)
        }
        flight.stiffness = 270
        flight.damping = 31
        flight.pull = [1, 1, 1, 1, 1.6, 1.4, hasChrome ? 1 : 0.0001, 2]
        flight.target = values(.whole(rest), shade: 1, calm: hasChrome ? 1 : 0, seen: 1)
    }

    private var hasChrome: Bool { pages.parts.chrome?.superview === calm }

    // MARK: Closing

    /// Takes the picture off its page, as a card that can go anywhere on the screen.
    func liftLeaf() {
        guard card == nil, let leaf, leaf.hasPicture else { return }
        let from = leaf.convert(leaf.shownRect, to: self)
        lift(leaf.shownName, .whole(from))
        if let pin = leaf.pinCopy() {
            pin.center = leaf.convert(pin.center, to: still)
            still.insertSubview(pin, belowSubview: calm)
            UIView.animate(withDuration: 0.14) { pin.alpha = 0 } completion: { _ in pin.removeFromSuperview() }
        }
        leaf.alpha = 0
        flight.rest(at: values(.whole(from), shade: shadeShare, calm: calmShare, seen: 1))
    }

    private func lift(_ name: String, _ shape: PictureShape) {
        let card = PictureCard()
        card.show(name, pages.store.best(name))
        if pages.store.image(name, .screen) == nil {
            pages.store.load(name, .screen) { [weak card] in card?.show(name, $0) }
        }
        card.take(shape)
        still.insertSubview(card, belowSubview: calm)
        self.card = card
        leaf?.alpha = 0
    }

    /// Closes the page into the stack. After a send the row has no stack, and the picture gets smaller and fades where it was.
    func leave(isSent: Bool = false) {
        guard phase != .leaving, phase != .gone else { return }
        let isFromPage = phase == .open
        phase = .leaving
        dueTurn?.cancel()
        dueTurn = nil
        turnClock.stop()
        freeList()
        if isSent { pages.ticks.sent() }
        guard !isStill else {
            UIView.animate(withDuration: 0.2) { self.alpha = 0 } completion: { _ in
                if self.phase == .leaving { self.finish() }
            }
            return
        }
        if isFromPage {
            flight.rest(at: values(.whole(leaf?.rest ?? bounds), shade: shadeShare, calm: calmShare, seen: 1))
            liftLeaf()
        }
        flight.stiffness = 300
        flight.damping = 33
        flight.pull = [1, 1, 1, 1, 1, 1, 1.3, 1]
        aimAtStack()
        flightClock.start()
    }

    private func aimAtStack() {
        let stack = pages.stack(for: row, in: self)
        if stack !== outStack {
            outStack?.takeFront(out: false)
            outStack = card == nil ? nil : stack
            outStack?.takeFront(out: true)
        }
        if let place = stack?.frontShape(in: self), let front = stack?.front {
            lastStack = place
            flight.target = values(place, shade: 0, calm: 0, seen: 1)
            coverCard(with: front)
            return
        }
        let near = lastStack ?? PictureShape(middle: CGPoint(x: bounds.midX, y: bounds.height * 0.4), size: PictureCard.size, round: PictureCard.round, isCard: 1)
        flight.target = values(near, shade: 0, calm: 0, seen: 0)
        flight.pull[7] = 1.8
    }

    /// The stack may show another picture than the one that lands on it, which then turns into it on the way.
    private func coverCard(with front: PictureCard) {
        guard let card, front.name != card.name, cover?.name != front.name else { return }
        cover?.removeFromSuperview()
        let cover = PictureCard()
        cover.show(front.name, pages.store.best(front.name))
        cover.alpha = 0
        cover.layer.shadowOpacity = 0
        still.insertSubview(cover, aboveSubview: card)
        self.cover = cover
    }

    /// The page opens again on its way out, as when a send is cancelled.
    func comeBack() {
        phase = .opening
        alpha = 1
        hasLanded = false
        cover?.removeFromSuperview()
        cover = nil
        aimAtPage()
        flightClock.start()
        setNeedsLayout()
    }

    // MARK: Frames

    /// The words and buttons come when the list under them has nearly gone, and leave before it is back, so that no two lines of words are read as one.
    private static let calmStarts: CGFloat = 0.7
    private static let veilEnds: CGFloat = 0.8

    private var shadeShare: Double { veil.alpha < 1 ? Double(veil.alpha * Self.veilEnds) : 1 }
    private var calmShare: Double { calm.alpha > 0 ? Double(Self.calmStarts + (1 - Self.calmStarts) * calm.alpha) : 0 }

    /// The longest step a flight takes in one frame. A late frame then holds the picture for a moment, and it never jumps.
    static let longestStep = 0.02

    func fly(_ passed: Double) {
        guard phase == .opening || phase == .leaving else { return flightClock.stop() }
        if phase == .leaving { aimAtStack() }
        if phase == .opening, card != nil, let stack = pages.stack(for: row, in: self), outStack !== stack {
            outStack?.takeFront(out: false)
            outStack = stack
            stack.takeFront(out: true)
        }
        let isDone = flight.step(min(Self.longestStep, passed))
        drawFlight()
        guard isDone else { return }
        if phase == .leaving { finish() } else { settleOnPage() }
    }

    func drawFlight() {
        let x = flight.x
        let share = { (i: Int) in CGFloat(min(1, max(0, x[i] / Self.unit))) }
        var shape = shape
        if phase == .opening { shape.middle.x += pageX(here) - pager.contentOffset.x }
        card?.take(shape)
        card?.alpha = share(7)
        if let cover {
            cover.take(shape)
            cover.alpha = share(4) * share(7)
            cover.layer.shadowOpacity = 0
        }
        veil.alpha = min(1, share(5) / Self.veilEnds)
        calm.alpha = isBare ? 0 : max(0, (share(6) - Self.calmStarts) / (1 - Self.calmStarts))
        moveWords(shape)
    }

    /// A page with no picture has only its words to move.
    private func moveWords(_ shape: PictureShape) {
        guard card == nil, phase != .opening, let words = wordHolders[here] else { return }
        let scale = bounds.width > 0 ? shape.size.width / bounds.width : 1
        words.transform = CGAffineTransform(translationX: shape.middle.x - bounds.midX, y: shape.middle.y - bounds.midY).scaledBy(x: scale, y: scale)
    }

    private func settleOnPage() {
        guard hasChrome else { return }
        flightClock.stop()
        phase = .open
        leaf?.alpha = 1
        card?.removeFromSuperview()
        card = nil
        outStack?.takeFront(out: false)
        outStack = nil
        scrolled()
        turnOwed()
    }

    private func finish() {
        flightClock.stop()
        phase = .gone
        outStack?.takeFront(out: false)
        outStack = nil
        isHidden = true
        empty()
        UIAccessibility.post(notification: .screenChanged, argument: nil)
        say("gone")
        if superview is UIWindow { removeFromSuperview() }
    }
}
